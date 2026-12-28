//! Finds, downloads and installs new versions. A download is installed only
//! while the app ends, after the documents are saved: a save that fails also
//! ends the install.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde_json::{Map, Value, json};
use tauri::AppHandle;
use tauri::async_runtime::spawn;
use tokio_util::sync::CancellationToken;
use vietlatex_net::release::{FEED, Platform, Release, Version};
use vietlatex_net::update::{Updates, is_unchanged};
use vietlatex_pdf::file;

use crate::{Result, app, links, log, paths, window};

const FIRST_CHECK: Duration = Duration::from_secs(15);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
const RELEASES: &str = "https://github.com/dpm14092006-UIT/latex/releases";
const PLATFORM: Platform = if cfg!(windows) {
    Platform::Windows
} else {
    Platform::Mac
};

pub struct Updater {
    handle: AppHandle,
    folder: PathBuf,
    feed: String,
    current: Version,
    updates: Updates,
    /// Held by one check or download at a time.
    turn: tokio::sync::Mutex<()>,
    state: Mutex<State>,
}

struct State {
    settings: Settings,
    status: &'static str,
    /// What else the page is told.
    about: Map<String, Value>,
    release: Option<Release>,
    /// The checked installer and its SHA-256.
    installer: Option<(PathBuf, String)>,
    install: Option<Install>,
    /// Ends the checks on time.
    timer: CancellationToken,
}

struct Install {
    cancel: CancellationToken,
    /// Set when only the end of the app is missing.
    step: Option<system::LastStep>,
}

#[derive(Clone, Debug, PartialEq)]
struct Settings {
    auto_check: bool,
    skipped: Option<String>,
}

impl Settings {
    fn read(folder: &Path) -> Self {
        let text = fs::read(folder.join("settings.json")).unwrap_or_else(|error| {
            if error.kind() != ErrorKind::NotFound {
                log::error(format!("Không đọc được thiết lập cập nhật: {error}"));
            }
            Vec::new()
        });
        let saved: Value = serde_json::from_slice(&text).unwrap_or_default();
        let skipped = saved["skippedVersion"].as_str();
        Self {
            auto_check: saved["autoCheck"] != false,
            skipped: skipped
                .filter(|text| Version::parse(text).is_some())
                .map(Into::into),
        }
    }

    fn write(&self, folder: &Path) -> Result<()> {
        fs::create_dir_all(folder).map_err(|error| error.to_string())?;
        let text = json!({"autoCheck": self.auto_check, "skippedVersion": self.skipped});
        file::write(
            &folder.join("settings.json"),
            format!("{text:#}\n").as_bytes(),
        )
    }
}

impl Updater {
    pub fn new(handle: &AppHandle, profile: &Path) -> Self {
        let folder = profile.join("updates");
        let current = handle.package_info().version.to_string();
        let current = Version::parse(&current).expect("the version of the app has three numbers");
        remove_installed(&folder.join("downloads"), current);
        let feed = std::env::var("VIETLATEX_UPDATE_FEED").ok();
        let feed = feed.filter(|feed| feed.starts_with("https://"));
        Self {
            handle: handle.clone(),
            feed: feed.unwrap_or_else(|| FEED.into()),
            current,
            updates: Updates::new(current),
            turn: tokio::sync::Mutex::default(),
            state: Mutex::new(State {
                settings: Settings::read(&folder),
                status: "idle",
                about: Map::new(),
                release: None,
                installer: None,
                install: None,
                timer: CancellationToken::new(),
            }),
            folder,
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub fn status(&self) -> Value {
        let state = self.state();
        let mut status = Value::Object(state.about.clone());
        status["status"] = state.status.into();
        status["currentVersion"] = self.current.to_string().into();
        status["autoCheck"] = state.settings.auto_check.into();
        status["skippedVersion"] = state.settings.skipped.clone().into();
        status["canInstall"] = system::installed().is_some().into();
        status
    }

    fn set(&self, status: Option<&'static str>, about: Value) {
        {
            let mut state = self.state();
            if let Some(status) = status {
                state.status = status;
            }
            if let Value::Object(about) = about {
                state.about.extend(about);
            }
        }
        self.tell();
    }

    fn tell(&self) {
        window::tell(&self.handle, "update", &self.status());
    }

    /// Checks on time, unless the user turned that off.
    pub fn schedule(&self) {
        let is_packaged = paths::resources().is_some();
        let is_off = std::env::var("VIETLATEX_DISABLE_UPDATE_CHECK").is_ok_and(|off| off == "true");
        self.stop();
        if !is_packaged || is_off {
            return;
        }
        let timer = {
            let mut state = self.state();
            if !state.settings.auto_check {
                return;
            }
            state.timer = CancellationToken::new();
            state.timer.clone()
        };
        let handle = self.handle.clone();
        spawn(async move {
            let mut wait = FIRST_CHECK;
            while timer
                .run_until_cancelled(tokio::time::sleep(wait))
                .await
                .is_some()
            {
                app(&handle).updates.check(false).await;
                wait = CHECK_EVERY;
            }
        });
    }

    pub fn stop(&self) {
        self.state().timer.cancel();
    }

    pub async fn check(&self, is_manual: bool) -> Value {
        let Ok(_turn) = self.turn.try_lock() else {
            // Another check, or a download, is under way and tells its result.
            return self.status();
        };
        let was_ready = {
            let state = self.state();
            // What is being installed stays the release that was chosen.
            if state.install.is_some() || state.status == "ready" && !is_manual {
                drop(state);
                return self.status();
            }
            state.status == "ready" && state.installer.is_some()
        };
        self.set(Some("checking"), json!({"error": null}));
        match self.updates.check(&self.feed, self.current, PLATFORM).await {
            Ok(found) => self.keep(found, is_manual, was_ready),
            Err(error) => {
                let error = format!("Không kiểm tra được bản cập nhật: {error}");
                let status = if was_ready { "ready" } else { "error" };
                self.set(Some(status), json!({"error": error}));
            }
        }
        self.status()
    }

    fn keep(&self, found: Option<Release>, is_manual: bool, was_ready: bool) {
        let checked = log::now();
        let mut state = self.state();
        let is_skipped = |release: &Release| {
            !is_manual && state.settings.skipped.as_ref() == Some(&release.version.to_string())
        };
        let Some(found) = found.filter(|release| !is_skipped(release)) else {
            state.release = None;
            state.installer = None;
            drop(state);
            let about = json!({"checkedAt": checked, "version": null, "notes": "", "pageUrl": null, "downloadable": false});
            return self.set(Some("up-to-date"), about);
        };
        let is_same = state
            .release
            .as_ref()
            .is_some_and(|old| old.version == found.version);
        let is_ready = was_ready && is_same;
        if !is_ready {
            state.installer = None;
        }
        let mut about = json!({"checkedAt": checked});
        if !is_ready {
            about = json!({
                "checkedAt": checked,
                "version": found.version.to_string(),
                "name": found.name,
                "notes": found.notes,
                "publishedAt": found.published_at,
                "pageUrl": found.page,
                "downloadable": found.installer.is_some(),
                "progress": 0,
            });
        }
        state.release = Some(found);
        drop(state);
        self.set(Some(if is_ready { "ready" } else { "available" }), about);
    }

    pub async fn download(&self) -> Result<Value> {
        let _turn = self.turn.lock().await;
        let installer = {
            let state = self.state();
            if state.install.is_some() {
                return Err("Đang cài bản cập nhật.".into());
            }
            if state.status == "ready" {
                drop(state);
                return Ok(self.status());
            }
            state
                .release
                .as_ref()
                .and_then(|release| release.installer.clone())
        };
        let system = if cfg!(windows) { "Windows" } else { "macOS" };
        let installer =
            installer.ok_or(format!("Chưa có bộ cài {system} cho bản cập nhật này."))?;
        self.set(Some("downloading"), json!({"progress": 0, "error": null}));
        let folder = self.folder.join("downloads");
        let progress = |part| self.set(None, json!({"progress": part}));
        match self.updates.download(&installer, &folder, progress).await {
            Ok(downloaded) => {
                self.state().installer = Some(downloaded);
                self.set(Some("ready"), json!({"progress": 1}));
                Ok(self.status())
            }
            Err(error) => {
                let message = format!("Không tải được bản cập nhật: {error}");
                self.set(Some("error"), json!({"error": message}));
                Err(error)
            }
        }
    }

    pub async fn install(&self) -> Result<Value> {
        let _turn = self.turn.try_lock().map_err(|_| "Đang cài bản cập nhật.")?;
        let (installer, version) = self.checked().await?;
        let Some(target) = system::installed() else {
            // This copy cannot replace itself, so the user runs the installer.
            links::file(&installer)?;
            let mut status = self.status();
            status["manual"] = true.into();
            return Ok(status);
        };
        let cancel = CancellationToken::new();
        self.state().install = Some(Install {
            cancel: cancel.clone(),
            step: None,
        });
        self.set(Some("installing"), json!({"error": null}));
        let prepare = async {
            // To return to, should the new version do harm.
            app(&self.handle).workspace.back_up("before_update").await?;
            system::prepare(&self.folder, &installer, &target, &version, self.current).await
        };
        let prepared = cancel.run_until_cancelled(prepare).await;
        // Under one lock, so that a cancel comes either before or after.
        let error = {
            let mut state = self.state();
            match (prepared, state.install.as_mut()) {
                (Some(Ok(step)), Some(install)) => {
                    install.step = Some(step);
                    None
                }
                (Some(Err(error)), Some(_)) => {
                    state.install = None;
                    Some(error)
                }
                // Cancelled, which was told already.
                _ => {
                    state.install = None;
                    drop(state);
                    return Ok(self.status());
                }
            }
        };
        if let Some(error) = error {
            let message = format!("Không cài được bản cập nhật: {error}");
            self.set(Some("ready"), json!({"error": message}));
            return Err(error);
        }
        window::quit(&self.handle);
        Ok(self.status())
    }

    /// The installer, if it is still what was downloaded: it may have waited
    /// on the disk for days.
    async fn checked(&self) -> Result<(PathBuf, String)> {
        let (installer, version) = {
            let state = self.state();
            if state.install.is_some() {
                return Err("Đang cài bản cập nhật.".into());
            }
            let ready = state.installer.clone().zip(state.release.as_ref());
            let ready = ready.filter(|_| state.status == "ready");
            let (installer, release) = ready.ok_or("Hãy tải bản cập nhật trước.")?;
            (installer, release.version.to_string())
        };
        let (path, hash) = installer;
        if is_unchanged(&path, &hash).await {
            return Ok((path, version));
        }
        self.state().installer = None;
        let error = "Bộ cài trên máy đã bị thay đổi hoặc bị xóa. Hãy tải lại bản cập nhật.";
        self.set(Some("available"), json!({"progress": 0, "error": error}));
        Err(error.into())
    }

    /// The documents could not be saved, so the app stays open.
    pub fn cancel_install(&self) {
        let install = self.state().install.take();
        if let Some(install) = install {
            install.cancel.cancel();
            let error = "Chưa lưu xong tài liệu; đã hủy cài đặt. Hãy lưu rồi thử lại.";
            self.set(Some("ready"), json!({"error": error}));
        }
    }

    /// Ends an install that is still being prepared, and waits until what it
    /// made is gone. One that is ready goes on.
    pub async fn idle(&self) {
        let is_preparing = {
            let state = self.state();
            let install = state.install.as_ref();
            let unready = install.filter(|install| install.step.is_none());
            unready.inspect(|install| install.cancel.cancel()).is_some()
        };
        if is_preparing {
            drop(self.turn.lock().await);
        }
    }

    /// Starts what replaces the app. The last thing the app does.
    pub fn finish_install(&self) {
        let install = self.state().install.take();
        if let Some(step) = install.and_then(|install| install.step)
            && let Err(error) = step.start()
        {
            log::error(format!("Không khởi động được bộ cài: {error}"));
        }
    }

    pub fn skip(&self) -> Result<Value> {
        let is_available = {
            let mut state = self.state();
            if let Some(release) = &state.release {
                let mut settings = state.settings.clone();
                settings.skipped = Some(release.version.to_string());
                settings.write(&self.folder)?;
                state.settings = settings;
            }
            state.release.is_some() && state.status == "available"
        };
        if is_available {
            self.set(Some("up-to-date"), json!({"version": null}));
        } else {
            self.tell();
        }
        Ok(self.status())
    }

    pub fn set_auto_check(&self, is_on: bool) -> Result<Value> {
        {
            let mut state = self.state();
            let mut settings = state.settings.clone();
            settings.auto_check = is_on;
            settings.write(&self.folder)?;
            state.settings = settings;
        }
        self.tell();
        self.schedule();
        Ok(self.status())
    }

    pub fn open_page(&self) -> Result<()> {
        let page = self
            .state()
            .about
            .get("pageUrl")
            .and_then(Value::as_str)
            .map(String::from);
        links::page_in_browser(page.as_deref().unwrap_or(RELEASES))
    }
}

/// Removes installers of this version and older: nothing uses them again, and
/// each is as large as the app.
fn remove_installed(folder: &Path, current: Version) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let version = name.to_str().and_then(|name| {
            let (version, _) = name.strip_prefix("Viet-Latex-Studio-")?.split_once('-')?;
            Version::parse(version)
        });
        if version.is_some_and(|version| version <= current) {
            // One that is locked goes on a later start.
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[cfg(windows)]
mod system {
    use std::io;
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    use vietlatex_net::release::Version;

    use crate::Result;

    /// Runs the installer without questions into the same folder. It waits for
    /// the app to end, and starts the new version.
    pub struct LastStep(PathBuf);

    impl LastStep {
        pub fn start(self) -> io::Result<()> {
            const DETACHED_PROCESS: u32 = 0x0000_0008;
            let mut installer = Command::new(self.0);
            installer.args(["/S", "--updated", "--force-run"]);
            installer
                .creation_flags(DETACHED_PROCESS)
                .spawn()
                .map(|_| ())
        }
    }

    /// The folder of an app that was installed: only then is its uninstaller
    /// beside it, named after the program.
    pub fn installed() -> Option<PathBuf> {
        let program = std::env::current_exe().ok()?;
        let name = program.file_stem()?.to_str()?;
        let folder = program.parent()?;
        let uninstaller = folder.join(format!("Uninstall {name}.exe"));
        uninstaller.is_file().then(|| folder.into())
    }

    pub async fn prepare(
        _: &Path,
        installer: &Path,
        _: &Path,
        _: &str,
        _: Version,
    ) -> Result<LastStep> {
        Ok(LastStep(installer.into()))
    }
}

#[cfg(target_os = "macos")]
#[path = "updates_mac.rs"]
mod system;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_are_kept() {
        let folder = tempfile::tempdir().unwrap();
        let folder = folder.path().join("updates");
        let mut settings = Settings::read(&folder);
        assert_eq!((settings.auto_check, &settings.skipped), (true, &None));
        settings = Settings {
            auto_check: false,
            skipped: Some("1.2.3".into()),
        };
        settings.write(&folder).unwrap();
        assert_eq!(Settings::read(&folder), settings);
        fs::write(folder.join("settings.json"), r#"{"skippedVersion": "x"}"#).unwrap();
        assert_eq!(
            Settings::read(&folder),
            Settings {
                auto_check: true,
                skipped: None
            }
        );
    }

    #[test]
    fn only_used_installers_are_removed() {
        let folder = tempfile::tempdir().unwrap();
        let names = [
            "Viet-Latex-Studio-0.9.0-Setup.exe",
            "Viet-Latex-Studio-0.10.0-Setup.exe",
            "Viet-Latex-Studio-0.11.0-Setup.exe",
            "note.txt",
        ];
        for name in names {
            fs::write(folder.path().join(name), "").unwrap();
        }
        remove_installed(folder.path(), Version::parse("0.10.0").unwrap());
        assert_eq!(
            names.map(|name| folder.path().join(name).exists()),
            [false, false, true, true]
        );
    }
}
