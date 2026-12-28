//! Runs compilers and other tools. Whatever way a command ends, also when the
//! caller stops waiting for it, everything it started is stopped with it:
//! MiKTeX's biber.exe, for example, only launches the real biber, and a helper
//! left behind keeps the work directory busy.

use std::ffi::{OsStr, OsString};
use std::fmt;
use std::io;
use std::path::Path;
use std::process::{Command, ExitStatus, Stdio};
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::{ChildStderr, ChildStdin, ChildStdout};
use tokio::task::{JoinHandle, spawn_blocking};
use tokio::time::{sleep, timeout};

use crate::find;

/// How much output is kept unless the caller needs more.
pub const OUTPUT_LIMIT: usize = 4 << 20;
/// How long helpers may hold the output open once the command has ended.
const WAIT_DELAY: Duration = Duration::from_secs(2);
/// How much `Running::follow` keeps for the report of a failure.
const LAST_OUTPUT: usize = 4000;

#[derive(Debug)]
pub enum Failure {
    Cancelled,
    Timeout {
        output: Vec<u8>,
    },
    /// The program is not there.
    Missing,
    Failed {
        output: Vec<u8>,
        cause: String,
    },
}

impl fmt::Display for Failure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (output, cause) = match self {
            Self::Cancelled => return formatter.write_str("request cancelled"),
            Self::Timeout { output } => (output.as_slice(), ""),
            Self::Missing => (&[][..], ""),
            Self::Failed { output, cause } => (output.as_slice(), cause.as_str()),
        };
        let output = String::from_utf8_lossy(output);
        formatter.write_str(match (output.trim(), cause) {
            ("", "") => "external command failed",
            ("", cause) => cause,
            (output, _) => output,
        })
    }
}

impl std::error::Error for Failure {}

/// Returns what the command wrote to stdout, up to `output_limit` bytes. A
/// bare name is looked up in PATH. `variables` are set for the command only.
/// Failures carry stdout and stderr.
pub async fn run(
    cancelled: impl Future<Output = ()>,
    executable: &OsStr,
    arguments: &[OsString],
    directory: Option<&Path>,
    variables: &[(&str, OsString)],
    time_limit: Duration,
    output_limit: usize,
) -> Result<Vec<u8>, Failure> {
    let input = Stdio::null();
    Running::start(executable, arguments, directory, variables, input)?
        .finish(cancelled, time_limit, output_limit)
        .await
}

/// A command that was started. Dropping it stops the command and everything
/// it started.
pub struct Running {
    exited: JoinHandle<io::Result<ExitStatus>>,
    tree: system::Tree,
    stdin: Option<ChildStdin>,
    stdout: Option<ChildStdout>,
    stderr: Option<ChildStderr>,
}

impl Running {
    /// Needs a tokio runtime, like the rest.
    pub fn start(
        executable: &OsStr,
        arguments: &[OsString],
        directory: Option<&Path>,
        variables: &[(&str, OsString)],
        input: Stdio,
    ) -> Result<Self, Failure> {
        let Some(executable) = find::resolve(executable) else {
            return Err(Failure::Missing);
        };
        let mut command = Command::new(executable);
        command
            .args(arguments)
            .envs(variables.iter().map(|(name, value)| (name, value)))
            .stdin(input);
        if let Some(directory) = directory {
            command.current_dir(directory);
        }
        Self::start_command(command)
    }

    /// For commands that need more than `start` offers. The output goes to
    /// this program.
    pub fn start_command(mut command: Command) -> Result<Self, Failure> {
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
        let (mut child, tree) = match system::spawn(&mut command) {
            Ok(started) => started,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(Failure::Missing),
            Err(error) => return Err(failed(error)),
        };
        let stdin = child.stdin.take().map(ChildStdin::from_std);
        let stdout = child.stdout.take().map(ChildStdout::from_std);
        let stderr = child.stderr.take().map(ChildStderr::from_std);
        Ok(Self {
            // Dropping `tree` stops the command, so this thread always ends.
            exited: spawn_blocking(move || child.wait()),
            tree,
            stdin: stdin.transpose().map_err(failed)?,
            stdout: stdout.transpose().map_err(failed)?,
            stderr: stderr.transpose().map_err(failed)?,
        })
    }

    pub fn has_exited(&self) -> bool {
        self.exited.is_finished()
    }

    /// Writes to a command that was started with a pipe, then closes it.
    pub async fn write(&mut self, input: &[u8]) -> io::Result<()> {
        match self.stdin.take() {
            Some(mut stdin) => stdin.write_all(input).await,
            None => Err(io::ErrorKind::BrokenPipe.into()),
        }
    }

    /// Stops the command and waits until it is gone.
    pub async fn stop(self) {
        if self.has_exited() {
            // Its id may belong to another program by now.
            self.tree.forget();
            return;
        }
        self.tree.kill();
        let _ = timeout(WAIT_DELAY, self.exited).await;
    }

    /// Waits for a command that may take hours, as long as it keeps writing.
    /// `heard` gets each piece of its output. A failure carries the last of it.
    pub async fn follow(
        mut self,
        cancelled: impl Future<Output = ()>,
        idle_limit: Duration,
        mut heard: impl FnMut(&[u8]),
    ) -> Result<(), Failure> {
        let (mut stdout, mut stderr) = (self.stdout.take(), self.stderr.take());
        let (mut first, mut second) = (vec![0; 64 << 10], vec![0; 64 << 10]);
        let mut last = Vec::new();
        let mut hear = |piece: &[u8]| {
            heard(piece);
            last.extend_from_slice(piece);
            last.drain(..last.len().saturating_sub(LAST_OUTPUT));
        };
        tokio::pin!(cancelled);
        let mut status = None;
        let end = loop {
            if stdout.is_none() && stderr.is_none() && status.is_some() {
                break status.take();
            }
            // What helpers still hold open after the end is not waited for.
            let limit = if status.is_some() {
                WAIT_DELAY
            } else {
                idle_limit
            };
            tokio::select! {
                biased;
                () = &mut cancelled => {
                    self.stop().await;
                    return Err(Failure::Cancelled);
                }
                length = read(&mut stdout, &mut first), if stdout.is_some() => match length {
                    0 => stdout = None,
                    length => hear(&first[..length]),
                },
                length = read(&mut stderr, &mut second), if stderr.is_some() => match length {
                    0 => stderr = None,
                    length => hear(&second[..length]),
                },
                ended = &mut self.exited, if status.is_none() => {
                    status = Some(ended.unwrap_or_else(|error| Err(error.into())));
                }
                () = sleep(limit) => {
                    if status.is_none() {
                        self.stop().await;
                        return Err(Failure::Timeout { output: last });
                    }
                    (stdout, stderr) = (None, None);
                }
            }
        };
        match end {
            Some(Ok(status)) if status.success() => Ok(()),
            end => Err(Failure::Failed {
                output: last,
                cause: match end {
                    Some(Ok(status)) => describe(status),
                    Some(Err(error)) => error.to_string(),
                    None => String::new(),
                },
            }),
        }
    }

    pub async fn finish(
        self,
        cancelled: impl Future<Output = ()>,
        time_limit: Duration,
        output_limit: usize,
    ) -> Result<Vec<u8>, Failure> {
        let Self {
            mut exited,
            tree,
            stdin: _stdin,
            stdout: stdout_pipe,
            stderr: stderr_pipe,
        } = self;
        let (mut stdout, mut stderr) = (Vec::new(), Vec::new());
        let end = {
            let copied = async {
                tokio::join!(
                    copy(stdout_pipe, &mut stdout, output_limit),
                    copy(stderr_pipe, &mut stderr, output_limit)
                );
            };
            let finished = async {
                tokio::pin!(copied);
                tokio::select! {
                    status = &mut exited => (status, timeout(WAIT_DELAY, copied).await.is_ok()),
                    () = &mut copied => (exited.await, true),
                }
            };
            tokio::pin!(finished);
            let end = tokio::select! {
                (status, closed) = &mut finished => {
                    End::Finished(status.unwrap_or_else(|error| Err(error.into())), closed)
                }
                () = cancelled => End::Cancelled,
                () = sleep(time_limit) => End::Timeout,
            };
            if !matches!(end, End::Finished(..)) {
                tree.kill();
                // The caller removes the work directory next, so the command must
                // be gone first.
                let _ = timeout(WAIT_DELAY, finished).await;
            }
            end
        };
        drop(tree);

        let cause = match end {
            End::Cancelled => return Err(Failure::Cancelled),
            End::Timeout => {
                return Err(Failure::Timeout {
                    output: join_output(stdout, &stderr),
                });
            }
            End::Finished(Ok(status), true) if status.success() => return Ok(stdout),
            End::Finished(Ok(status), _) if !status.success() => describe(status),
            End::Finished(Ok(_), _) => "a helper kept the output open".into(),
            End::Finished(Err(error), _) => error.to_string(),
        };
        Err(Failure::Failed {
            output: join_output(stdout, &stderr),
            cause,
        })
    }
}

async fn read(pipe: &mut Option<impl AsyncRead + Unpin>, buffer: &mut [u8]) -> usize {
    match pipe {
        Some(pipe) => pipe.read(buffer).await.unwrap_or(0),
        None => 0,
    }
}

enum End {
    /// The status, and whether the output was read to its end.
    Finished(io::Result<ExitStatus>, bool),
    Cancelled,
    Timeout,
}

fn failed(error: io::Error) -> Failure {
    Failure::Failed {
        output: Vec::new(),
        cause: error.to_string(),
    }
}

/// Keeps the first `limit` bytes and reads on, so the command never blocks on
/// a full pipe.
async fn copy(pipe: Option<impl AsyncRead + Unpin>, kept: &mut Vec<u8>, limit: usize) {
    let Some(mut pipe) = pipe else { return };
    let mut buffer = vec![0; 64 << 10];
    while let Ok(length @ 1..) = pipe.read(&mut buffer).await {
        kept.extend_from_slice(&buffer[..length.min(limit - kept.len())]);
    }
}

fn join_output(mut stdout: Vec<u8>, stderr: &[u8]) -> Vec<u8> {
    if !stdout.is_empty() && !stderr.is_empty() {
        stdout.push(b'\n');
    }
    stdout.extend_from_slice(stderr);
    stdout
}

fn describe(status: ExitStatus) -> String {
    match status.code() {
        // Windows reports crashes as large codes that people know in hex.
        Some(code) if code as u32 >= 1 << 16 => format!("exit status {:#x}", code as u32),
        Some(code) => format!("exit status {code}"),
        None => status.to_string(),
    }
}

#[cfg(windows)]
mod system {
    use std::io;
    use std::os::windows::io::{AsHandle, AsRawHandle, FromRawHandle, OwnedHandle};
    use std::os::windows::process::{ChildExt, CommandExt};
    use std::path::Path;
    use std::process::{Child, Command, Stdio};
    use std::ptr::null;

    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject,
    };
    use windows_sys::Win32::System::Threading::{
        CREATE_NO_WINDOW, CREATE_SUSPENDED, ResumeThread, TerminateProcess, WaitForSingleObject,
    };

    /// SW_HIDE, for programs that open a window of their own.
    const HIDE: u16 = 0;

    /// A command and everything it started. Descendants join its job by
    /// themselves; closing the job, also by a crash of this program, stops
    /// whatever is left in it.
    pub enum Tree {
        Job(OwnedHandle),
        /// A job around this app can forbid jobs of its own.
        Process(OwnedHandle, u32),
    }

    /// The command starts suspended and runs only once it is in its job, so
    /// nothing it starts can escape.
    pub fn spawn(command: &mut Command) -> io::Result<(Child, Tree)> {
        let mut child = command
            .creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED)
            .show_window(HIDE)
            .spawn()?;
        let tree = match new_job(&child) {
            Ok(job) => Tree::Job(job),
            Err(_) => Tree::process(&child)?,
        };
        // SAFETY: the child owns this handle and is still borrowed.
        if unsafe { ResumeThread(child.main_thread_handle().as_raw_handle()) } == u32::MAX {
            let error = io::Error::last_os_error();
            let _ = child.kill();
            return Err(error);
        }
        Ok((child, tree))
    }

    fn new_job(child: &Child) -> io::Result<OwnedHandle> {
        // SAFETY: a plain call; the result is checked before use.
        let job = unsafe { CreateJobObjectW(null(), null()) };
        if job.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: CreateJobObjectW returned this handle and nothing else owns it.
        let job = unsafe { OwnedHandle::from_raw_handle(job) };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: both handles are open, and the pointer and size describe
        // `limits`, which outlives the call.
        let assigned = unsafe {
            SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast(),
                size_of_val(&limits) as u32,
            ) != 0
                && AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) != 0
        };
        if assigned {
            Ok(job)
        } else {
            Err(io::Error::last_os_error())
        }
    }

    impl Tree {
        pub(super) fn process(child: &Child) -> io::Result<Self> {
            let handle = child.as_handle().try_clone_to_owned()?;
            Ok(Self::Process(handle, child.id()))
        }

        pub fn kill(&self) {
            match self {
                // SAFETY: the job handle is open.
                Self::Job(job) => unsafe {
                    TerminateJobObject(job.as_raw_handle(), 1);
                },
                // SAFETY: the process handle is open.
                Self::Process(process, _)
                    if unsafe { WaitForSingleObject(process.as_raw_handle(), 0) }
                        == WAIT_OBJECT_0 => {}
                // The open handle keeps this id from being reused.
                Self::Process(process, id) => {
                    if let Some(root) = std::env::var_os("SystemRoot") {
                        let _ = Command::new(Path::new(&root).join(r"System32\taskkill.exe"))
                            .args(["/T", "/F", "/PID", &id.to_string()])
                            .creation_flags(CREATE_NO_WINDOW)
                            .stdin(Stdio::null())
                            .stdout(Stdio::null())
                            .stderr(Stdio::null())
                            .status();
                    }
                    // SAFETY: the process handle is open.
                    unsafe { TerminateProcess(process.as_raw_handle(), 1) };
                }
            }
        }

        /// For a command that is gone. The handle still means this command,
        /// so dropping it can stop no other program.
        pub fn forget(self) {}
    }

    impl Drop for Tree {
        fn drop(&mut self) {
            // Closing a job stops what is left in it.
            if let Self::Process(..) = self {
                self.kill();
            }
        }
    }
}

#[cfg(unix)]
mod system {
    use std::io;
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command};

    /// A command and everything it started: they share a process group.
    pub struct Tree {
        id: u32,
    }

    pub fn spawn(command: &mut Command) -> io::Result<(Child, Tree)> {
        let child = command.process_group(0).spawn()?;
        let id = child.id();
        Ok((child, Tree { id }))
    }

    impl Tree {
        pub fn kill(&self) {
            // SAFETY: a plain call; an empty group is reported, not touched.
            unsafe { libc::kill(-(self.id as libc::pid_t), libc::SIGKILL) };
        }

        /// For a command that is gone, whose id may be used again.
        pub fn forget(self) {
            std::mem::forget(self);
        }
    }

    // A group id is not reused while a member is alive, so this only reaches
    // what the command left behind.
    impl Drop for Tree {
        fn drop(&mut self) {
            self.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn keeps_the_first_bytes_and_reads_the_rest() {
        for (length, limit) in [(0, 4), (3, 4), (4, 4), (5, 4), (100_000, 40_000), (9, 0)] {
            let input: Vec<u8> = (0..length).map(|index| index as u8).collect();
            let mut kept = Vec::new();
            let mut pipe = input.as_slice();
            copy(Some(&mut pipe), &mut kept, limit).await;
            assert!(pipe.is_empty());
            assert_eq!(kept, input[..length.min(limit)]);
        }
    }

    #[test]
    fn output_is_joined_and_described() {
        let joined = |stdout: &str, stderr: &str| {
            String::from_utf8(join_output(stdout.into(), stderr.as_bytes())).unwrap()
        };
        assert_eq!(joined("", ""), "");
        assert_eq!(joined("a", ""), "a");
        assert_eq!(joined("", "b"), "b");
        assert_eq!(joined("a", "b"), "a\nb");

        let failed = |output: &str, cause: &str| {
            Failure::Failed {
                output: output.into(),
                cause: cause.into(),
            }
            .to_string()
        };
        assert_eq!(failed(" lỗi \n", "exit status 1"), "lỗi");
        assert_eq!(failed(" \n", "exit status 1"), "exit status 1");
        assert_eq!(failed("", ""), "external command failed");
        let output = Vec::new();
        assert_eq!(
            Failure::Timeout { output }.to_string(),
            "external command failed"
        );
        assert_eq!(Failure::Missing.to_string(), "external command failed");
    }

    /// The way out when Windows refuses a job.
    #[cfg(windows)]
    #[test]
    fn stops_a_tree_without_a_job() {
        use std::time::Instant;

        let start = || {
            // cmd waits for ping, its child.
            Command::new("cmd")
                .args(["/d", "/c", "ping -n 60 127.0.0.1"])
                .stdout(Stdio::piped())
                .spawn()
                .unwrap()
        };
        for by_drop in [false, true] {
            let mut child = start();
            let mut output = child.stdout.take().unwrap();
            // Its first words show that ping runs.
            io::Read::read_exact(&mut output, &mut [0; 8]).unwrap();
            let tree = system::Tree::process(&child).unwrap();
            let started = Instant::now();
            if !by_drop {
                tree.kill();
                tree.kill();
            }
            drop(tree);
            assert!(!child.wait().unwrap().success());
            // The output ends only when ping is gone too.
            io::Read::read_to_end(&mut output, &mut Vec::new()).unwrap();
            assert!(started.elapsed() < Duration::from_secs(10));
        }
    }
}
