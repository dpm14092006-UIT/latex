//! Runs real programs that start helpers, fail, hang and talk too much.

use std::ffi::OsString;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use tokio::sync::oneshot;
use tokio::time::{sleep, timeout};
use vietlatex_platform::process::{Failure, OUTPUT_LIMIT, Running, run};
use vietlatex_platform::{directory, parent};

const HELPER: &str = env!("CARGO_BIN_EXE_process-helper");
const MINUTE: Duration = Duration::from_secs(60);

async fn helper(
    cancelled: impl Future<Output = ()>,
    arguments: &[&str],
    folder: Option<&Path>,
    time_limit: Duration,
) -> Result<Vec<u8>, Failure> {
    let arguments: Vec<OsString> = arguments.iter().map(Into::into).collect();
    run(
        cancelled,
        HELPER.as_ref(),
        &arguments,
        folder,
        &[],
        time_limit,
        OUTPUT_LIMIT,
    )
    .await
}

async fn simple(arguments: &[&str]) -> Result<Vec<u8>, Failure> {
    helper(std::future::pending(), arguments, None, MINUTE).await
}

/// Notices the exit of helper `depth`. The process is watched from now on, so
/// a later one with the same id is not mistaken for it.
async fn watch(folder: &Path, depth: usize) -> oneshot::Receiver<()> {
    let path = folder.join(format!("{depth}.pid"));
    for _ in 0..1000 {
        if let Ok(id) = std::fs::read_to_string(&path) {
            return parent::watch(&id).unwrap();
        }
        sleep(Duration::from_millis(10)).await;
    }
    panic!("helper {depth} did not start");
}

async fn all_gone(helpers: Vec<oneshot::Receiver<()>>) {
    for helper in helpers {
        timeout(Duration::from_secs(6), helper)
            .await
            .expect("a helper outlived its command")
            .unwrap();
    }
}

#[tokio::test]
async fn returns_what_the_command_printed() {
    assert_eq!(simple(&["print", "3", "2", "0"]).await.unwrap(), b"ooo");
    assert_eq!(simple(&["exit", "0"]).await.unwrap(), b"");
    assert_eq!(simple(&["stdin"]).await.unwrap(), b"0");
    assert_eq!(simple(&["console"]).await.unwrap(), b"none");
}

#[tokio::test]
async fn passes_arguments_and_directory_unchanged() {
    let arguments = [
        "",
        " ",
        "a b",
        "\"",
        "\\",
        "a\\\" b\\",
        "%PATH%",
        "$HOME",
        "*",
        "Tiếng Việt ế",
        "~&|<>^",
    ];
    let mut call = vec!["arguments"];
    call.extend(arguments);
    let output = simple(&call).await.unwrap();
    let expected: String = arguments
        .iter()
        .flat_map(|argument| [argument, "\0"])
        .collect();
    assert_eq!(String::from_utf8(output).unwrap(), expected);

    let root = tempfile::tempdir().unwrap();
    let folder = root.path().join("bài ~1 100%");
    std::fs::create_dir(&folder).unwrap();
    let output = helper(
        std::future::pending(),
        &["directory"],
        Some(&folder),
        MINUTE,
    );
    let output = String::from_utf8(output.await.unwrap()).unwrap();
    let same = |path: &Path| path.canonicalize().unwrap();
    assert_eq!(same(Path::new(&output)), same(&folder));
}

#[tokio::test]
async fn output_past_the_limit_is_dropped_without_blocking() {
    // Far more than a pipe holds, on both at once.
    let size = 1 << 20;
    let arguments = ["print", "1048576", "1048576", "3"].map(OsString::from);
    let command = |limit| {
        run(
            std::future::pending(),
            HELPER.as_ref(),
            &arguments,
            None,
            &[],
            MINUTE,
            limit,
        )
    };
    for (limit, kept) in [
        (0, 0),
        (10, 21),
        (size - 1, 2 * size - 1),
        (size, 2 * size + 1),
    ] {
        let Err(Failure::Failed { output, cause }) = command(limit).await else {
            panic!("the exit code was lost");
        };
        assert_eq!((output.len(), cause.as_str()), (kept, "exit status 3"));
    }
}

#[tokio::test]
async fn failures_say_what_went_wrong() {
    let error = simple(&["exit", "7"]).await.unwrap_err();
    assert_eq!(error.to_string(), "exit status 7");
    let error = simple(&["print", "2", "3", "1"]).await.unwrap_err();
    assert_eq!(error.to_string(), "oo\neee");

    for program in ["no-such-program-here", "./no-such-program-here", ""] {
        let result = run(
            std::future::pending(),
            program.as_ref(),
            &[],
            None,
            &[],
            MINUTE,
            0,
        )
        .await;
        assert!(
            matches!(result, Err(Failure::Missing)),
            "{program:?} {result:?}"
        );
    }
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("not a program.exe");
    std::fs::write(&file, "text").unwrap();
    let result = run(
        std::future::pending(),
        file.as_ref(),
        &[],
        None,
        &[],
        MINUTE,
        0,
    )
    .await;
    assert!(matches!(result, Err(Failure::Failed { .. })), "{result:?}");
}

#[tokio::test]
async fn a_command_that_hangs_is_stopped_at_its_time_limit() {
    let started = Instant::now();
    let limit = Duration::from_millis(1500);
    let result = helper(std::future::pending(), &["stuck"], None, limit).await;
    let Err(Failure::Timeout { output }) = result else {
        panic!("{result:?}");
    };
    assert_eq!(output, b"started");
    let waited = started.elapsed();
    assert!(
        waited >= limit && waited < limit + Duration::from_secs(1),
        "{waited:?}"
    );
}

#[tokio::test]
async fn cancelling_stops_three_generations_and_nothing_else() {
    let mut outsider = Command::new(HELPER)
        .args(["sleep", "60000"])
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let root = tempfile::tempdir().unwrap();
    let work = root.path().join("work");
    std::fs::create_dir(&work).unwrap();
    let (cancel, cancelled) = oneshot::channel::<()>();
    let command = helper(
        async { drop(cancelled.await) },
        &["tree", "2", "wait", "quiet"],
        Some(&work),
        MINUTE,
    );
    let cancel = async {
        let helpers = vec![
            watch(&work, 2).await,
            watch(&work, 1).await,
            watch(&work, 0).await,
        ];
        cancel.send(()).unwrap();
        (helpers, Instant::now())
    };
    let (result, (helpers, asked)) = tokio::join!(command, cancel);
    assert!(matches!(result, Err(Failure::Cancelled)), "{result:?}");
    assert!(asked.elapsed() < Duration::from_secs(1));
    // Their directory can be removed at once.
    directory::remove(&work).unwrap();
    all_gone(helpers).await;
    assert!(outsider.try_wait().unwrap().is_none());
    outsider.kill().unwrap();
    outsider.wait().unwrap();
}

/// Also while the command starts, and while its helpers start.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn cancelling_at_any_moment_leaves_nothing() {
    let root = tempfile::tempdir().unwrap();
    for batch in 0..12 {
        let commands = (0..8).map(|index| {
            let work = root.path().join(format!("{batch}-{index}"));
            std::fs::create_dir(&work).unwrap();
            tokio::spawn(async move {
                let moment = sleep(Duration::from_millis(batch * 8 + index));
                let arguments = ["tree", "2", "wait", "quiet"];
                if index % 2 == 0 {
                    let result = helper(moment, &arguments, Some(&work), MINUTE).await;
                    assert!(matches!(result, Err(Failure::Cancelled)), "{result:?}");
                } else {
                    let never = std::future::pending();
                    tokio::select! {
                        _ = helper(never, &arguments, Some(&work), MINUTE) => panic!("ended"),
                        () = moment => {}
                    }
                }
                let ids: Vec<_> = (0..3)
                    .filter_map(|depth| {
                        std::fs::read_to_string(work.join(format!("{depth}.pid"))).ok()
                    })
                    .collect();
                all_gone(ids.iter().map(|id| parent::watch(id).unwrap()).collect()).await;
                tokio::task::spawn_blocking(move || directory::remove(&work).unwrap())
                    .await
                    .unwrap();
            })
        });
        for command in commands.collect::<Vec<_>>() {
            command.await.unwrap();
        }
    }
}

#[tokio::test]
async fn a_caller_that_leaves_stops_the_command() {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().to_owned();
    let command = tokio::spawn(async move {
        helper(
            std::future::pending(),
            &["tree", "2", "wait", "quiet"],
            Some(&folder),
            MINUTE,
        )
        .await
    });
    let mut helpers = Vec::new();
    for depth in 0..3 {
        helpers.push(watch(root.path(), depth).await);
    }
    command.abort();
    all_gone(helpers).await;
}

#[tokio::test]
async fn a_finished_command_leaves_no_helper_behind() {
    // The parents of the last helper have exited, so only the group holds it.
    let root = tempfile::tempdir().unwrap();
    let arguments = ["tree", "2", "exit", "quiet"];
    helper(
        std::future::pending(),
        &arguments,
        Some(root.path()),
        MINUTE,
    )
    .await
    .unwrap();
    all_gone(vec![watch(root.path(), 0).await]).await;
}

#[tokio::test]
async fn a_helper_that_holds_the_output_is_not_waited_for() {
    let root = tempfile::tempdir().unwrap();
    let started = Instant::now();
    let arguments = ["tree", "1", "exit", "hold"];
    let result = helper(
        std::future::pending(),
        &arguments,
        Some(root.path()),
        MINUTE,
    )
    .await;
    assert!(matches!(result, Err(Failure::Failed { .. })), "{result:?}");
    let waited = started.elapsed();
    assert!(
        waited >= Duration::from_secs(2) && waited < Duration::from_secs(4),
        "{waited:?}"
    );
    all_gone(vec![watch(root.path(), 0).await]).await;
}

#[tokio::test]
async fn groups_work_inside_other_groups() {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().to_owned();
    let command = tokio::spawn(async move {
        helper(std::future::pending(), &["nested"], Some(&folder), MINUTE).await
    });
    let helpers = vec![watch(root.path(), 1).await, watch(root.path(), 0).await];
    command.abort();
    // Unix has no groups within groups: there the inner caller would have to
    // stop its own, and it was killed. The backend never nests them.
    if cfg!(windows) {
        all_gone(helpers).await;
    } else {
        for depth in 0..2 {
            let id = std::fs::read_to_string(root.path().join(format!("{depth}.pid"))).unwrap();
            Command::new("kill").args(["-9", &id]).status().unwrap();
        }
    }
}

#[tokio::test]
async fn variables_reach_only_the_command() {
    let variables = [("VIETLATEX_TEST", OsString::from("ế p"))];
    let arguments = ["variable", "VIETLATEX_TEST"].map(OsString::from);
    let command = run(
        std::future::pending(),
        HELPER.as_ref(),
        &arguments,
        None,
        &variables,
        MINUTE,
        OUTPUT_LIMIT,
    );
    assert_eq!(command.await.unwrap(), "ế p".as_bytes());
    assert_eq!(std::env::var_os("VIETLATEX_TEST"), None);
    assert_eq!(simple(&["variable", "VIETLATEX_TEST"]).await.unwrap(), b"");
}

fn started(arguments: &[&str]) -> Running {
    let arguments: Vec<OsString> = arguments.iter().map(Into::into).collect();
    Running::start(HELPER.as_ref(), &arguments, None, &[], Stdio::piped()).unwrap()
}

#[tokio::test]
async fn a_started_command_waits_for_its_input() {
    let mut command = started(&["stdin"]);
    sleep(Duration::from_millis(100)).await;
    assert!(!command.has_exited());
    command.write(b"document.tex\n").await.unwrap();
    // The input ends after the first time.
    assert!(command.write(b"more").await.is_err());
    let output = command.finish(std::future::pending(), MINUTE, OUTPUT_LIMIT);
    assert_eq!(output.await.unwrap(), b"13");
}

#[tokio::test]
async fn a_started_command_can_be_stopped_or_dropped() {
    let folder = tempfile::tempdir().unwrap();
    for by_drop in [false, true] {
        let tree = ["tree", "1", "wait", "quiet"].map(OsString::from);
        let path = Some(folder.path());
        let command = Running::start(HELPER.as_ref(), &tree, path, &[], Stdio::piped()).unwrap();
        let helpers = vec![watch(folder.path(), 1).await, watch(folder.path(), 0).await];
        if by_drop {
            drop(command);
        } else {
            command.stop().await;
        }
        all_gone(helpers).await;
        std::fs::remove_file(folder.path().join("0.pid")).unwrap();
        std::fs::remove_file(folder.path().join("1.pid")).unwrap();
    }
    let command = started(&["exit", "0"]);
    timeout(Duration::from_secs(10), async {
        while !command.has_exited() {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    command.stop().await;
}

#[tokio::test]
async fn a_followed_command_is_heard_as_it_writes() {
    let never = std::future::pending::<()>;
    let mut heard = 0;
    let running = started(&["print", "200000", "100000", "0"]);
    let result = running.follow(never(), MINUTE, |piece| heard += piece.len());
    result.await.unwrap();
    assert_eq!(heard, 300_000);

    // A failure carries only the last of the output.
    let failed = started(&["print", "0", "9000", "3"]).follow(never(), MINUTE, |_| {});
    match failed.await {
        Err(Failure::Failed { output, cause }) => {
            assert_eq!(output, vec![b'e'; 4000]);
            assert_eq!(cause, "exit status 3");
        }
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn a_followed_command_ends_when_silent_or_cancelled() {
    let short = Duration::from_millis(300);
    // A busy computer needs a while before the command says its first word.
    let silence = Duration::from_secs(3);
    let begin = Instant::now();
    let silent = started(&["stuck"]).follow(std::future::pending(), silence, |_| {});
    match silent.await {
        Err(Failure::Timeout { output }) => assert_eq!(output, b"started"),
        other => panic!("{other:?}"),
    }
    let cancelled = started(&["stuck"]).follow(sleep(short), MINUTE, |_| {});
    assert!(matches!(cancelled.await, Err(Failure::Cancelled)));
    assert!(begin.elapsed() < Duration::from_secs(20));
}

#[tokio::test]
async fn helpers_do_not_outlive_a_followed_command() {
    let folder = tempfile::tempdir().unwrap();
    let tree = ["tree", "2", "exit", "hold"].map(OsString::from);
    let path = Some(folder.path());
    let running = Running::start(HELPER.as_ref(), &tree, path, &[], Stdio::null()).unwrap();
    let begin = Instant::now();
    let follow = running.follow(std::future::pending(), MINUTE, |_| {});
    let (result, helpers) = tokio::join!(follow, async { vec![watch(folder.path(), 0).await] });
    result.unwrap();
    all_gone(helpers).await;
    assert!(begin.elapsed() < Duration::from_secs(20));
}
