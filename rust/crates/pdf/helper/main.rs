//! Stands in for uv and MinerU. The file `behave` beside the reader's folders
//! says how; every call is written to `calls`.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::Duration;

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let home = PathBuf::from(std::env::var_os("MINERU_HOME").unwrap());
    let root = home.parent().unwrap();
    let behave = fs::read_to_string(root.join("behave")).unwrap_or_default();
    let mut calls = OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("calls"))
        .unwrap();
    let step = arguments[0].as_str();
    writeln!(calls, "{}", arguments[..2].join(" ")).unwrap();

    let is_clean = std::env::var_os("MINERU_API_KEY").is_none()
        && std::env::var_os("PYTHONPATH").is_none()
        && std::env::var("MINERU_TELEMETRY_DISABLED").is_ok_and(|value| value == "1");
    assert!(is_clean, "environment");
    if behave == format!("fail {step}") {
        eprintln!("something went wrong in {step}");
        std::process::exit(3);
    }
    if behave == format!("wait {step}") {
        std::thread::sleep(Duration::from_secs(60));
    }
    match step {
        "venv" => {
            assert_eq!(std::env::var("UV_NO_CONFIG").as_deref(), Ok("1"));
            let scripts = root.join(if cfg!(windows) {
                "venv/Scripts"
            } else {
                "venv/bin"
            });
            fs::create_dir_all(&scripts).unwrap();
            let kit = scripts.join(format!("mineru-kit{}", std::env::consts::EXE_SUFFIX));
            fs::copy(std::env::current_exe().unwrap(), kit).unwrap();
        }
        "pip" => {
            assert!(
                arguments
                    .iter()
                    .any(|argument| argument == "--require-hashes")
            );
            let list = fs::read_to_string(arguments.last().unwrap()).unwrap();
            assert!(list.contains("--hash=sha256:"));
        }
        "models" => {
            fs::create_dir_all(home.join("deep")).unwrap();
            fs::write(home.join("deep/model"), "x").unwrap();
        }
        "parse" => {
            assert_eq!(std::env::var("HF_HUB_OFFLINE").as_deref(), Ok("1"));
            assert!(fs::read(&arguments[1]).unwrap().starts_with(b"%PDF-"));
            // The comparison with the app says what to print.
            if let Ok(bars) = fs::read(root.join("bars")) {
                std::io::stderr().write_all(&bars).unwrap();
                fs::write(&arguments[3], behave).unwrap();
                return;
            }
            eprint!("MFR Predict:  50%|#####     | 4/8 [00:02<00:02,  2.0it/s]");
            // Slow, but never silent for long.
            for _ in 0..5 {
                std::thread::sleep(Duration::from_millis(150));
                print!(".");
                std::io::stdout().flush().unwrap();
            }
            fs::write(&arguments[3], behave).unwrap();
        }
        other => panic!("unknown step {other}"),
    }
}
