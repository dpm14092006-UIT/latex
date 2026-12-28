//! Alone in its program, because it counts what the whole process holds open.

use std::time::Duration;

use vietlatex_platform::process::run;

#[cfg(windows)]
fn open_handles() -> usize {
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, GetProcessHandleCount};
    let mut count = 0;
    // SAFETY: the pseudo handle is always valid and `count` is writable.
    assert_ne!(
        unsafe { GetProcessHandleCount(GetCurrentProcess(), &raw mut count) },
        0
    );
    count as usize
}

#[cfg(unix)]
fn open_handles() -> usize {
    std::fs::read_dir("/dev/fd").unwrap().count()
}

async fn commands(rounds: usize) {
    for _ in 0..rounds {
        let batch: Vec<_> = (0..10)
            .map(|index| {
                tokio::spawn(async move {
                    // A third finish, a third are stopped, a third abandoned.
                    let (mode, limit) = if index % 3 == 0 {
                        ("0", 60_000)
                    } else {
                        ("60000", 30)
                    };
                    let arguments = ["sleep".into(), mode.into()];
                    let command = run(
                        std::future::pending(),
                        env!("CARGO_BIN_EXE_process-helper").as_ref(),
                        &arguments,
                        None,
                        &[],
                        Duration::from_millis(limit),
                        1024,
                    );
                    if index % 3 == 2 {
                        let _ = tokio::time::timeout(Duration::from_millis(20), command).await;
                    } else {
                        assert_eq!(command.await.is_ok(), index % 3 == 0);
                    }
                })
            })
            .collect();
        for command in batch {
            command.await.unwrap();
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_thousand_commands_leave_nothing_open() {
    commands(5).await;
    let before = open_handles();
    commands(100).await;
    // Threads that serve pipes and exits come and go.
    let mut after = open_handles();
    for _ in 0..50 {
        if after <= before + 20 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
        after = open_handles();
    }
    panic!("{before} handles became {after}");
}
