//! Stands in for compilers and their helpers, so the tests need no program of
//! the system. The first argument says how to behave.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

const LONG: Duration = Duration::from_secs(60);

fn main() {
    let arguments: Vec<_> = std::env::args_os().skip(1).collect();
    let text = |index: usize| arguments[index].to_str().unwrap();
    let number = |index: usize| text(index).parse::<usize>().unwrap();
    match text(0) {
        "exit" => std::process::exit(text(1).parse().unwrap()),
        "sleep" => std::thread::sleep(Duration::from_millis(number(1) as u64)),
        // Writes this much to stdout and stderr, then ends with a code.
        "print" => {
            let _ = std::io::stdout().write_all(&vec![b'o'; number(1)]);
            let _ = std::io::stderr().write_all(&vec![b'e'; number(2)]);
            std::process::exit(number(3) as i32);
        }
        // Says something, then never ends.
        "stuck" => {
            print!("started");
            std::io::stdout().flush().unwrap();
            std::thread::sleep(LONG);
        }
        "arguments" => {
            let mut output = std::io::stdout();
            for argument in &arguments[1..] {
                output.write_all(argument.as_encoded_bytes()).unwrap();
                output.write_all(&[0]).unwrap();
            }
        }
        "variable" => print!("{}", std::env::var(text(1)).unwrap_or_default()),
        "directory" => print!("{}", std::env::current_dir().unwrap().display()),
        "stdin" => {
            let mut input = Vec::new();
            std::io::stdin().read_to_end(&mut input).unwrap();
            print!("{}", input.len());
        }
        "console" => print!("{}", console()),
        // Starts a chain of helpers. Each leaves its id in the directory; the
        // last one waits, the others wait or exit, and all may hold stdout.
        "tree" => {
            let depth = number(1);
            announce(depth);
            if depth == 0 {
                std::thread::sleep(LONG);
                return;
            }
            if text(3) == "quiet" {
                keep_output_to_itself();
            }
            let output = || {
                if text(3) == "hold" {
                    Stdio::inherit()
                } else {
                    Stdio::null()
                }
            };
            #[allow(clippy::zombie_processes, reason = "leaving it behind is the test")]
            let _child = Command::new(std::env::current_exe().unwrap())
                .args(["tree", &(depth - 1).to_string(), text(2), text(3)])
                .stdout(output())
                .stderr(output())
                .spawn()
                .unwrap();
            if text(2) == "wait" {
                std::thread::sleep(LONG);
            } else {
                // Exits only once the last one runs.
                while !std::path::Path::new("0.pid").exists() {
                    std::thread::sleep(Duration::from_millis(5));
                }
            }
        }
        // Runs a tree inside the group of its own caller.
        "nested" => {
            let program = std::env::current_exe().unwrap();
            let tree = ["tree", "1", "wait", "quiet"].map(Into::into);
            let run = vietlatex_platform::process::run(
                std::future::pending(),
                program.as_os_str(),
                &tree,
                None,
                &[],
                LONG,
                0,
            );
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let _ = runtime.block_on(run);
        }
        mode => panic!("unknown mode {mode}"),
    }
}

fn announce(depth: usize) {
    let temporary = format!("{depth}.tmp");
    std::fs::write(&temporary, std::process::id().to_string()).unwrap();
    std::fs::rename(temporary, format!("{depth}.pid")).unwrap();
}

/// Windows hands inheritable handles to every child, also those with an output
/// of their own.
#[cfg(windows)]
fn keep_output_to_itself() {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation};
    for handle in [
        std::io::stdout().as_raw_handle(),
        std::io::stderr().as_raw_handle(),
    ] {
        // SAFETY: the standard handles stay open for the whole program.
        unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) };
    }
}

#[cfg(unix)]
fn keep_output_to_itself() {}

#[cfg(windows)]
fn console() -> &'static str {
    // SAFETY: a plain call without arguments.
    let window = unsafe { windows_sys::Win32::System::Console::GetConsoleWindow() };
    if window.is_null() { "none" } else { "window" }
}

#[cfg(unix)]
fn console() -> &'static str {
    "none"
}
