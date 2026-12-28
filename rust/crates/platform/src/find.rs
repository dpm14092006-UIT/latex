//! Finds programs, and lists where TeX and Pandoc are usually installed.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

/// Reads environment variables; tests pass their own.
pub type Environment<'a> = &'a dyn Fn(&str) -> Option<OsString>;

pub fn environment(name: &str) -> Option<OsString> {
    std::env::var_os(name)
}

fn folder(environment: Environment, name: &str) -> Option<PathBuf> {
    environment(name)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// `name` as this system names its programs.
pub fn executable_name(name: &str) -> String {
    format!("{name}{}", std::env::consts::EXE_SUFFIX)
}

pub fn is_executable(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|file| !file.is_dir() && system::may_run(&file))
}

/// What to start for `program`: a path as it is, a bare name from PATH.
pub fn resolve(program: &OsStr) -> Option<PathBuf> {
    if system::has_separator(program) {
        Some(program.into())
    } else {
        look_up(&environment, program)
    }
}

/// Finds a bare name in PATH. Relative folders are skipped, so a file next to
/// a document is never taken for a compiler.
pub fn look_up(environment: Environment, name: &OsStr) -> Option<PathBuf> {
    if name.is_empty() {
        return None;
    }
    let names = system::names(environment, name);
    std::env::split_paths(&environment("PATH")?)
        .filter(|folder| folder.is_absolute())
        .find_map(|folder| {
            names
                .iter()
                .map(|name| folder.join(name))
                .find(|path| is_executable(path))
        })
}

pub use system::{pandoc_candidates, xelatex_candidates};

#[cfg(windows)]
mod system {
    use std::ffi::{OsStr, OsString};
    use std::fs::{self, Metadata};
    use std::path::{Path, PathBuf};

    use super::{Environment, folder};

    /// Windows has no execute bit; the name is what makes a file runnable.
    pub fn may_run(_file: &Metadata) -> bool {
        true
    }

    pub fn has_separator(program: &OsStr) -> bool {
        program
            .as_encoded_bytes()
            .iter()
            .any(|byte| matches!(byte, b':' | b'\\' | b'/'))
    }

    /// The name itself if it has an extension, then with each of PATHEXT.
    pub fn names(environment: Environment, name: &OsStr) -> Vec<OsString> {
        let extensions = environment("PATHEXT")
            .filter(|value| !value.is_empty())
            .map_or(".com;.exe;.bat;.cmd".into(), |value| {
                value.to_string_lossy().to_lowercase()
            });
        let itself = Path::new(name).extension().map(|_| name.to_owned());
        itself
            .into_iter()
            .chain(
                extensions
                    .split(';')
                    .filter(|extension| !extension.is_empty())
                    .map(|extension| {
                        let mut full = name.to_owned();
                        if !extension.starts_with('.') {
                            full.push(".");
                        }
                        full.push(extension);
                        full
                    }),
            )
            .collect()
    }

    pub fn xelatex_candidates(environment: Environment) -> Vec<PathBuf> {
        const MIKTEX: &str = r"MiKTeX\miktex\bin\x64\xelatex.exe";
        let mut candidates = Vec::new();
        if let Some(local) = folder(environment, "LOCALAPPDATA") {
            candidates.push(local.join("Programs").join(MIKTEX));
        }
        if let Some(programs) = folder(environment, "ProgramFiles") {
            candidates.push(programs.join(MIKTEX));
        }
        // TeX Live and TinyTeX add themselves to PATH, but a backend started
        // right after installation still has the old PATH, like MiKTeX above.
        let mut drive = folder(environment, "SystemDrive")
            .unwrap_or("C:".into())
            .into_os_string();
        drive.push(r"\");
        candidates.extend(tex_live(Path::new(&drive)));
        if let Some(roaming) = folder(environment, "APPDATA") {
            candidates.push(roaming.join(r"TinyTeX\bin\windows\xelatex.exe"));
        }
        candidates
    }

    /// TeX Live under `drive`, newest year first. TeX Live 2023 renamed
    /// bin\win32 to bin\windows.
    fn tex_live(drive: &Path) -> Vec<PathBuf> {
        let root = drive.join("texlive");
        let mut years: Vec<OsString> = fs::read_dir(&root)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.file_name())
            .filter(|name| {
                name.len() == 4 && name.as_encoded_bytes().iter().all(u8::is_ascii_digit)
            })
            .collect();
        years.sort_unstable_by(|a, b| b.cmp(a));
        years
            .iter()
            .flat_map(|year| {
                ["windows", "win32"].map(|system| {
                    let mut path = root.join(year);
                    path.extend(["bin", system, "xelatex.exe"]);
                    path
                })
            })
            .collect()
    }

    pub fn pandoc_candidates(environment: Environment) -> Vec<PathBuf> {
        ["LOCALAPPDATA", "ProgramFiles"]
            .iter()
            .filter_map(|name| folder(environment, name))
            .map(|folder| folder.join(r"Pandoc\pandoc.exe"))
            .collect()
    }
}

#[cfg(unix)]
mod system {
    use std::ffi::{OsStr, OsString};
    use std::fs::Metadata;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    use super::{Environment, folder};

    pub fn may_run(file: &Metadata) -> bool {
        file.permissions().mode() & 0o111 != 0
    }

    pub fn has_separator(program: &OsStr) -> bool {
        program.as_encoded_bytes().contains(&b'/')
    }

    pub fn names(_environment: Environment, name: &OsStr) -> Vec<OsString> {
        vec![name.to_owned()]
    }

    /// MacTeX and the package managers. An app started from Finder does not
    /// have their folders in PATH.
    pub fn xelatex_candidates(environment: Environment) -> Vec<PathBuf> {
        if cfg!(not(target_os = "macos")) {
            return ["/usr/bin/xelatex", "/usr/local/bin/xelatex"]
                .map(PathBuf::from)
                .into();
        }
        let mut candidates: Vec<PathBuf> = [
            "/Library/TeX/texbin/xelatex",
            "/opt/homebrew/bin/xelatex",
            "/usr/local/bin/xelatex",
            "/opt/local/bin/xelatex",
        ]
        .map(PathBuf::from)
        .into();
        if let Some(home) = folder(environment, "HOME") {
            candidates.push(home.join("bin/xelatex"));
        }
        candidates
    }

    pub fn pandoc_candidates(_environment: Environment) -> Vec<PathBuf> {
        [
            "/opt/homebrew/bin/pandoc",
            "/usr/local/bin/pandoc",
            "/opt/local/bin/pandoc",
        ]
        .map(PathBuf::from)
        .into()
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn program(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "x").unwrap();
        #[cfg(unix)]
        fs::set_permissions(path, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }

    #[test]
    fn only_files_that_can_run_are_programs() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("thư mục").join(executable_name("xelatex"));
        assert!(!is_executable(&path));
        program(&path);
        assert!(is_executable(&path));
        assert!(!is_executable(path.parent().unwrap()));
        #[cfg(unix)]
        {
            fs::set_permissions(&path, std::os::unix::fs::PermissionsExt::from_mode(0o644))
                .unwrap();
            assert!(!is_executable(&path));
        }
    }

    #[test]
    fn looks_through_path_in_order() {
        let root = tempfile::tempdir().unwrap();
        let folders = ["không có", "một folder", "thư mục", "b"].map(|name| root.path().join(name));
        let name = executable_name("pandoc");
        // A folder with the program's name is not the program.
        fs::create_dir_all(folders[1].join(&name)).unwrap();
        program(&folders[2].join(&name));
        program(&folders[3].join(&name));
        let path = std::env::join_paths(&folders).unwrap();
        let environment = |name: &str| (name == "PATH").then(|| path.clone());
        let found = Some(folders[2].join(&name));
        assert_eq!(look_up(&environment, "pandoc".as_ref()), found);
        assert_eq!(look_up(&environment, "missing".as_ref()), None);
        assert_eq!(look_up(&environment, "".as_ref()), None);
        assert_eq!(look_up(&|_| None, "pandoc".as_ref()), None);
        if cfg!(windows) {
            assert_eq!(look_up(&environment, name.as_ref()), found);
        }
    }

    #[test]
    fn folders_relative_to_the_document_are_not_searched() {
        // Cargo runs tests in the folder of this package.
        assert!(Path::new("src").is_dir());
        let environment = |name: &str| match name {
            "PATH" => Some("src".into()),
            "PATHEXT" => Some(".rs".into()),
            _ => None,
        };
        assert_eq!(look_up(&environment, "find.rs".as_ref()), None);
    }

    #[test]
    fn a_path_is_used_as_it_is() {
        let path = std::env::temp_dir().join("anywhere").join("tool");
        assert_eq!(resolve(path.as_os_str()), Some(path));
        assert_eq!(resolve("no-such-program-here".as_ref()), None);
    }

    #[cfg(windows)]
    #[test]
    fn lists_windows_installations() {
        let root = tempfile::tempdir().unwrap();
        for name in ["2024", "2026", "texmf-local", "20261", "２０２６"] {
            fs::create_dir_all(root.path().join("texlive").join(name)).unwrap();
        }
        let environment = |name: &str| match name {
            "SystemDrive" => Some(root.path().into()),
            "LOCALAPPDATA" => Some(r"C:\Người dùng\Local".into()),
            "ProgramFiles" => Some("".into()),
            _ => None,
        };
        let live = root.path().join("texlive");
        assert_eq!(
            xelatex_candidates(&environment),
            [
                PathBuf::from(r"C:\Người dùng\Local\Programs\MiKTeX\miktex\bin\x64\xelatex.exe"),
                live.join(r"2026\bin\windows\xelatex.exe"),
                live.join(r"2026\bin\win32\xelatex.exe"),
                live.join(r"2024\bin\windows\xelatex.exe"),
                live.join(r"2024\bin\win32\xelatex.exe"),
            ]
        );
        assert_eq!(
            pandoc_candidates(&environment),
            [PathBuf::from(r"C:\Người dùng\Local\Pandoc\pandoc.exe")]
        );
        assert!(pandoc_candidates(&|_| None).is_empty());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn lists_mac_installations() {
        let environment = |name: &str| (name == "HOME").then(|| "/Users/ế".into());
        let candidates = xelatex_candidates(&environment);
        assert_eq!(candidates[0], Path::new("/Library/TeX/texbin/xelatex"));
        assert_eq!(candidates[4], Path::new("/Users/ế/bin/xelatex"));
        assert_eq!(xelatex_candidates(&|_| None).len(), 4);
        assert_eq!(pandoc_candidates(&|_| None).len(), 3);
    }
}
