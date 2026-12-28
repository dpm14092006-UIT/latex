//! Where the app keeps its data, and where its own files are.

use std::env;
use std::ffi::OsString;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf, absolute};

use serde_json::Value;

use crate::Result;

/// The name of the folder since the first version of the app.
const PROFILE: &str = "latex-word-studio";

/// Whether this run has a data folder of its own, as tests do.
pub fn is_separate() -> bool {
    env::var_os("VIETLATEX_USER_DATA").is_some_and(|folder| !folder.is_empty())
}

/// The data folder: the usual one, or the one the user moved it to.
pub fn profile() -> Result<PathBuf> {
    let folder = if is_separate() {
        absolute(env::var_os("VIETLATEX_USER_DATA").unwrap_or_default())
            .map_err(|error| error.to_string())?
    } else {
        let usual = dirs::config_dir().ok_or("Không tìm thấy thư mục dữ liệu của người dùng.")?;
        moved(&usual.join(PROFILE))?
    };
    fs::create_dir_all(&folder)
        .map_err(|error| format!("Không tạo được {}: {error}", folder.display()))?;
    Ok(folder)
}

fn moved(usual: &Path) -> Result<PathBuf> {
    let file = usual.join("user-data-location.json");
    let text = match fs::read(&file) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(usual.into()),
        Err(error) => {
            let file = file.display();
            return Err(format!(
                "Không đọc được cấu hình vị trí dữ liệu {file}: {error}"
            ));
        }
    };
    let location: Value = serde_json::from_slice(&text).unwrap_or_default();
    let folder = location["path"].as_str().map(PathBuf::from);
    folder
        .filter(|folder| location["version"] == 1 && folder.is_absolute())
        .ok_or_else(|| format!("Cấu hình vị trí dữ liệu không hợp lệ: {}", file.display()))
}

/// The files installed with the app; none when it runs from the source tree.
pub fn resources() -> Option<PathBuf> {
    let program = env::current_exe().ok()?;
    let folder = program.parent()?;
    let resources = if cfg!(target_os = "macos") {
        folder.parent()?.join("Resources")
    } else {
        folder.join("resources")
    };
    resources
        .join("dist/index.html")
        .is_file()
        .then_some(resources)
}

/// The built page.
pub fn page() -> PathBuf {
    resources().unwrap_or_else(source).join("dist")
}

/// The source tree, for a run from it.
fn source() -> PathBuf {
    env::var_os("VIETLATEX_APP_PATH").map_or_else(PathBuf::new, PathBuf::from)
}

/// Tells the compile service where TeX and Pandoc may be. Programs started from
/// the desktop do not see what the shell of the user adds to `PATH`.
///
/// # Safety
/// No other thread may run yet.
pub unsafe fn prepare_environment() {
    let set = |name: &str, value: OsString| unsafe { env::set_var(name, value) };
    let resources = resources();
    if let Some(resources) = &resources {
        set("VIETLATEX_RESOURCES_PATH", resources.into());
        set("VIETLATEX_APP_PATH", resources.into());
    }
    let first = env::var_os("XELATEX_PATH").filter(|path| !path.is_empty());
    let first = first.and_then(|path| Path::new(&path).parent().map(PathBuf::from));
    let current = env::var_os("PATH").unwrap_or_default();
    let current: Vec<_> = env::split_paths(&current).collect();
    #[cfg(windows)]
    let (before, after) = {
        let below = |name: &str, rest: &str| Some(PathBuf::from(env::var_os(name)?).join(rest));
        let after = [
            below("LOCALAPPDATA", r"Programs\MiKTeX\miktex\bin\x64"),
            below("ProgramFiles", r"MiKTeX\miktex\bin\x64"),
            below("APPDATA", r"TinyTeX\bin\windows"),
        ];
        (Vec::new(), after.into_iter().flatten().collect::<Vec<_>>())
    };
    #[cfg(not(windows))]
    let (before, after) = {
        let home = dirs::home_dir().unwrap_or_default();
        let bundled = resources.map_or_else(|| source().join("tools/tex"), |path| path.join("tex"));
        let tex = "vn.vietlatex.studio";
        for (name, folder) in [
            // Generated fonts and settings stay out of the signed app.
            (
                "TEXMFVAR",
                home.join("Library/Caches").join(tex).join("texmf-var"),
            ),
            (
                "TEXMFCONFIG",
                home.join("Library/Application Support")
                    .join(tex)
                    .join("texmf-config"),
            ),
        ] {
            if env::var_os(name).is_none_or(|value| value.is_empty()) {
                set(name, folder.into());
            }
        }
        let before = vec![
            bundled.join("bin/universal-darwin"),
            "/Library/TeX/texbin".into(),
            "/opt/homebrew/bin".into(),
            "/usr/local/bin".into(),
            "/opt/local/bin".into(),
            home.join("Library/TinyTeX/bin/universal-darwin"),
            home.join("bin"),
        ];
        (before, Vec::new())
    };
    let paths = first.into_iter().chain(before).chain(current).chain(after);
    if let Ok(paths) = env::join_paths(unique(paths)) {
        set("PATH", paths);
    }
}

fn unique(paths: impl Iterator<Item = PathBuf>) -> Vec<PathBuf> {
    let mut seen = Vec::new();
    let is_new = |path: &PathBuf| {
        let mut name = path.to_string_lossy().into_owned();
        if cfg!(windows) {
            name = name
                .replace('/', "\\")
                .trim_end_matches('\\')
                .to_lowercase();
        }
        let is_new = !name.is_empty() && !seen.contains(&name);
        seen.push(name);
        is_new
    };
    paths.filter(is_new).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_data_folder_can_be_moved() {
        let usual = tempfile::tempdir().unwrap();
        let usual = usual.path();
        assert_eq!(moved(usual).unwrap(), usual);
        let elsewhere = usual.join("nơi khác");
        let write =
            |value: Value| fs::write(usual.join("user-data-location.json"), value.to_string());
        write(serde_json::json!({"version": 1, "path": elsewhere})).unwrap();
        assert_eq!(moved(usual).unwrap(), elsewhere);
        for wrong in [
            serde_json::json!({"version": 2, "path": elsewhere}),
            serde_json::json!({"version": 1, "path": "relative"}),
            serde_json::json!([]),
        ] {
            write(wrong).unwrap();
            assert!(moved(usual).is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn each_folder_is_searched_once() {
        let paths = [r"C:\Tex", r"c:/tex/", "", r"D:\Bin", r"C:\TEX\"];
        let paths = unique(paths.into_iter().map(PathBuf::from));
        assert_eq!(paths, [r"C:\Tex", r"D:\Bin"].map(PathBuf::from));
    }
}
