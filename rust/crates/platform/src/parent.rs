//! Notices when the app that started the backend is gone, so a crash does not
//! leave an orphan behind.

use tokio::sync::oneshot;

/// Watches the process named by `VIETLATEX_PARENT_PID`. The receiver resolves
/// once it has exited; `None` means there is nothing to watch.
pub fn watch(value: &str) -> Option<oneshot::Receiver<()>> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    match value.parse::<i32>() {
        Ok(pid) if pid > 0 => system::watch(pid as u32),
        _ => {
            eprintln!("ignoring invalid VIETLATEX_PARENT_PID {value:?}");
            None
        }
    }
}

#[cfg(windows)]
mod system {
    use std::io;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

    use tokio::sync::oneshot;
    use windows_sys::Win32::Foundation::ERROR_INVALID_PARAMETER;
    use windows_sys::Win32::System::Threading::{
        INFINITE, OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject,
    };

    /// Holds a handle from the start, so a later process with the same id
    /// cannot be taken for the parent.
    pub fn watch(pid: u32) -> Option<oneshot::Receiver<()>> {
        let (exited, receiver) = oneshot::channel();
        // SAFETY: a plain call; the result is checked before use.
        let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        if handle.is_null() {
            let error = io::Error::last_os_error();
            if error.raw_os_error() == Some(ERROR_INVALID_PARAMETER as i32) {
                // No process has this id: the parent is already gone.
                let _ = exited.send(());
                return Some(receiver);
            }
            eprintln!("cannot watch parent process {pid}: {error}");
            return None;
        }
        // SAFETY: OpenProcess returned this handle and nothing else owns it.
        let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
        std::thread::spawn(move || {
            // SAFETY: the handle stays open until this call returns.
            unsafe { WaitForSingleObject(handle.as_raw_handle(), INFINITE) };
            let _ = exited.send(());
        });
        Some(receiver)
    }
}

#[cfg(unix)]
mod system {
    use std::io;
    use std::time::Duration;

    use tokio::sync::oneshot;

    const INTERVAL: Duration = Duration::from_secs(2);

    /// A direct child gets a new parent when its own dies; any other process
    /// is asked for with signal 0.
    pub fn watch(pid: u32) -> Option<oneshot::Receiver<()>> {
        let (exited, receiver) = oneshot::channel();
        let pid = pid as libc::pid_t;
        // SAFETY: getppid cannot fail.
        let direct_child = unsafe { libc::getppid() } == pid;
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(INTERVAL);
                // SAFETY: signal 0 only checks that the process exists.
                let gone = unsafe {
                    (direct_child && libc::getppid() != pid)
                        || (libc::kill(pid, 0) != 0
                            && io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH))
                };
                if gone {
                    let _ = exited.send(());
                    return;
                }
            }
        });
        Some(receiver)
    }
}

#[cfg(test)]
mod tests {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    use super::*;

    fn stand_in() -> std::process::Child {
        let mut command = if cfg!(windows) {
            let mut command = Command::new("ping");
            command.args(["-n", "30", "127.0.0.1"]);
            command
        } else {
            let mut command = Command::new("sleep");
            command.arg("30");
            command
        };
        command.stdout(Stdio::null()).spawn().unwrap()
    }

    #[test]
    fn ignores_a_missing_or_invalid_id() {
        for value in ["", "  ", "abc", "0", "-4", "1.5", "99999999999"] {
            assert!(watch(value).is_none(), "{value:?}");
        }
    }

    #[test]
    fn fires_when_the_parent_exits_and_not_before() {
        let mut parent = stand_in();
        let mut exited = watch(&format!(" {} ", parent.id())).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        assert!(exited.try_recv().is_err());
        parent.kill().unwrap();
        parent.wait().unwrap();
        let limit = Instant::now() + Duration::from_secs(6);
        while exited.try_recv().is_err() {
            assert!(Instant::now() < limit, "the exit went unnoticed");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn fires_for_a_parent_that_is_already_gone() {
        let mut parent = stand_in();
        let id = parent.id();
        parent.kill().unwrap();
        parent.wait().unwrap();
        drop(parent);
        let exited = watch(&id.to_string()).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        runtime
            .block_on(async { tokio::time::timeout(Duration::from_secs(6), exited).await })
            .expect("the exit went unnoticed")
            .unwrap();
    }
}
