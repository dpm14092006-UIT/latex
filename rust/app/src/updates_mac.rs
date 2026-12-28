//! Replaces the app on macOS. The local builds have no signature the usual
//! updaters accept, so the new app is copied beside the old one, checked, and
//! put in its place by a script once this process is gone.

use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

use tokio::time::timeout;
use vietlatex_net::release::Version;

use crate::{Result, log};

/// Paths come as arguments, so the shell never reads them as code.
const SCRIPT: &str = r#"#!/bin/sh
set -u
PID="$1"; TARGET="$2"; STAGED="$3"; BACKUP="$4"; LOG="$5"
exec >>"$LOG" 2>&1
echo "$(date) chờ tiến trình $PID thoát"
i=0
while kill -0 "$PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 600 ]; then echo "app chưa thoát; hủy cài đặt"; rm -rf "$STAGED"; exit 1; fi
  sleep 0.2
done
mkdir -p "$(dirname "$BACKUP")"
if mv "$TARGET" "$BACKUP"; then
  if mv "$STAGED" "$TARGET"; then echo "đã cài bản mới"; else echo "không thay được app; khôi phục bản cũ"; mv "$BACKUP" "$TARGET"; fi
else
  echo "không di chuyển được app cũ; giữ nguyên"; rm -rf "$STAGED"
fi
/usr/bin/open "$TARGET"
"#;

/// The copy beside the installed app. It is removed unless the script gets it.
struct Staged(PathBuf);

impl Drop for Staged {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub struct LastStep {
    script: PathBuf,
    target: PathBuf,
    staged: Staged,
    backup: PathBuf,
    log: PathBuf,
}

impl LastStep {
    pub fn start(self) -> io::Result<()> {
        Command::new("/bin/sh")
            .arg(&self.script)
            .arg(std::process::id().to_string())
            .args([&self.target, &self.staged.0, &self.backup, &self.log])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            // Outlives the app, also when it was started from a terminal.
            .process_group(0)
            .spawn()?;
        std::mem::forget(self.staged);
        Ok(())
    }
}

/// The app this runs from. macOS runs a downloaded app from a read-only copy
/// until it is moved; that one cannot be replaced.
pub fn installed() -> Option<PathBuf> {
    let program = std::env::current_exe().ok()?;
    let bundle = program.ancestors().nth(3)?;
    let is_bundle = bundle.extension().is_some_and(|ending| ending == "app")
        && program.parent()?.ends_with("Contents/MacOS");
    let is_moved = !bundle.to_string_lossy().contains("/AppTranslocation/");
    (is_bundle && is_moved).then(|| bundle.into())
}

pub async fn prepare(
    folder: &Path,
    installer: &Path,
    target: &Path,
    version: &str,
    current: Version,
) -> Result<LastStep> {
    let parent = target.parent().ok_or("Không tìm thấy thư mục cài đặt.")?;
    let stamp = log::now().replace([':', '.'], "-");
    let name = target.file_name().unwrap_or_default();
    // On the same disk, so that the last step only renames.
    let stem = target.file_stem().unwrap_or_default().to_string_lossy();
    let staged = Staged(parent.join(format!(".{stem}-update-{stamp}.app")));
    fs::create_dir(&staged.0).map_err(|_| {
        let parent = parent.display();
        format!("Không có quyền ghi vào {parent}. Hãy mở bộ cài và kéo app vào Applications.")
    })?;
    copy(folder, installer, target, version, &staged.0).await?;

    let backups = dirs::config_dir().ok_or("Không tìm thấy thư mục dữ liệu của người dùng.")?;
    let backups = backups.join("VietLatex Upgrade Backups");
    remove_old_backups(&backups);
    let script = folder.join("install-update.sh");
    fs::write(&script, SCRIPT)
        .and_then(|()| fs::set_permissions(&script, fs::Permissions::from_mode(0o700)))
        .map_err(|error| error.to_string())?;
    Ok(LastStep {
        script,
        target: target.into(),
        staged,
        backup: backups.join(format!("{stamp}-auto-{current}")).join(name),
        log: folder.join("install.log"),
    })
}

/// The mounted installer. It is let go also when the install is cancelled.
struct Mounted(PathBuf);

impl Drop for Mounted {
    fn drop(&mut self) {
        let detach = Command::new("/usr/bin/hdiutil")
            .arg("detach")
            .arg(&self.0)
            .arg("-force")
            .output();
        if let Err(error) = detach {
            log::error(format!("Không tháo được ảnh đĩa cập nhật: {error}"));
        }
    }
}

/// Copies the app out of the installer after checking that it is this app, the
/// announced version, whole, and signed by the same team.
async fn copy(
    folder: &Path,
    installer: &Path,
    target: &Path,
    version: &str,
    staged: &Path,
) -> Result<()> {
    let mount = folder.join("mount");
    let _ = fs::remove_dir(&mount);
    fs::create_dir_all(&mount).map_err(|error| error.to_string())?;
    let mounted = Mounted(mount.clone());
    let mut attach = tool("/usr/bin/hdiutil");
    attach.arg("attach").arg(installer);
    attach
        .args(["-nobrowse", "-readonly", "-noautoopen", "-mountpoint"])
        .arg(&mount);
    run(attach, 120).await?;
    let source = mount.join(target.file_name().unwrap_or_default());
    verify(&source).await?;
    if entry(&source, "CFBundleShortVersionString").await? != version {
        return Err("Phiên bản trong bộ cài không khớp bản phát hành.".into());
    }
    let identifier = "CFBundleIdentifier";
    if entry(&source, identifier).await? != entry(target, identifier).await? {
        return Err("Bộ cài không phải Viet Latex Studio.".into());
    }
    let current = team(target).await;
    if current.is_some() && team(&source).await != current {
        return Err("Chữ ký Developer ID của bộ cài khác bản đang cài.".into());
    }
    let mut copy = tool("/usr/bin/ditto");
    copy.arg(&source).arg(staged);
    run(copy, 600).await?;
    drop(mounted);
    // Otherwise macOS may ask once more; the check below still decides.
    let mut trust = tool("/usr/bin/xattr");
    trust.args(["-dr", "com.apple.quarantine"]).arg(staged);
    if let Err(error) = run(trust, 30).await {
        log::error(format!(
            "Không gỡ được cờ cách ly của bản cập nhật: {error}"
        ));
    }
    verify(staged).await
}

fn tool(program: &str) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(program);
    command.kill_on_drop(true).stdin(Stdio::null());
    command
}

async fn run(mut command: tokio::process::Command, seconds: u64) -> Result<Output> {
    let name = command
        .as_std()
        .get_program()
        .to_string_lossy()
        .into_owned();
    let output = timeout(Duration::from_secs(seconds), command.output())
        .await
        .map_err(|_| format!("{name} không xong kịp."))?
        .map_err(|error| format!("{name}: {error}"))?;
    if output.status.success() {
        return Ok(output);
    }
    let said = String::from_utf8_lossy(&output.stderr);
    Err(format!("{name} ({}): {}", output.status, said.trim()))
}

async fn verify(bundle: &Path) -> Result<()> {
    let mut check = tool("/usr/bin/codesign");
    check.args(["--verify", "--deep", "--strict"]).arg(bundle);
    run(check, 300).await.map(|_| ())
}

async fn entry(bundle: &Path, name: &str) -> Result<String> {
    let mut read = tool("/usr/libexec/PlistBuddy");
    read.arg("-c")
        .arg(format!("Print :{name}"))
        .arg(bundle.join("Contents/Info.plist"));
    let output = run(read, 30).await?;
    Ok(String::from_utf8_lossy(&output.stdout).trim().into())
}

/// Who signed the app; none for a local build.
async fn team(bundle: &Path) -> Option<String> {
    let mut read = tool("/usr/bin/codesign");
    read.arg("-dv").arg(bundle);
    let output = run(read, 30).await.ok()?;
    let said = String::from_utf8_lossy(&output.stderr);
    let team = said
        .lines()
        .find_map(|line| line.strip_prefix("TeamIdentifier="))?;
    Some(team.trim().to_owned()).filter(|team| team != "not set")
}

/// Each holds a whole TeX system, so with the next one two stay.
fn remove_old_backups(folder: &Path) {
    let entries = fs::read_dir(folder).into_iter().flatten().flatten();
    let is_automatic = |path: &PathBuf| {
        path.file_name()
            .is_some_and(|name| name.to_string_lossy().contains("-auto-"))
    };
    let mut backups: Vec<_> = entries
        .map(|entry| entry.path())
        .filter(is_automatic)
        .collect();
    backups.sort();
    backups.pop();
    for backup in backups {
        let _ = fs::remove_dir_all(backup);
    }
}
