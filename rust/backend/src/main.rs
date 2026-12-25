//! Drop-in stand-in for the Go backend while its parts are being ported.

use std::io::Write;
use std::net::{SocketAddr, ToSocketAddrs};
use std::process::ExitCode;
use std::time::SystemTime;

use serde_json::json;
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use vietlatex_compile::tex::Tex;
use vietlatex_compile::workers::Workers;
use vietlatex_compile::{Service, latex, serve};
use vietlatex_platform::{memory, parent};

const TOKEN: &str = "VIETLATEX_API_TOKEN";

fn main() -> ExitCode {
    let token = std::env::var(TOKEN).unwrap_or_default();
    // XeLaTeX, Biber and Pandoc inherit the environment and must not learn it.
    // SAFETY: no other thread exists yet.
    unsafe { std::env::remove_var(TOKEN) };
    match run(token) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

fn run(token: String) -> Result<(), String> {
    let address = loopback_address(std::env::args().skip(1))?;
    if token.len() < 32 {
        return Err(format!("{TOKEN} must contain at least 32 characters"));
    }
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|error| format!("cannot start: {error}"))?;
    runtime.block_on(async {
        let parent = parent::watch(&std::env::var("VIETLATEX_PARENT_PID").unwrap_or_default());
        let listener = TcpListener::bind(address)
            .await
            .map_err(|error| format!("cannot listen on {address}: {error}"))?;
        let address = listener.local_addr().map_err(|error| error.to_string())?;
        let cpus = std::thread::available_parallelism().map_or(1, usize::from);
        let setting = |name: &str| std::env::var(name).ok();
        let workers = Workers::new(setting, cpus, memory::available().await);
        let service = Service::new(token, workers, Tex::new(|name| std::env::var_os(name)));
        tokio::task::spawn_blocking(|| latex::sweep(&std::env::temp_dir(), SystemTime::now()));
        let stop = CancellationToken::new();
        let server = tokio::spawn(serve(listener, service.clone(), stop.clone()));
        tokio::spawn(service.clone().maintain(memory::available));
        let mut stdout = std::io::stdout();
        writeln!(
            stdout,
            "{}",
            json!({"event": "ready", "address": address.to_string()})
        )
        .and_then(|()| stdout.flush())
        .map_err(|error| format!("cannot announce readiness: {error}"))?;

        tokio::select! {
            () = signalled() => eprintln!("received a stop signal; stopping backend"),
            () = service.shutdown_requested() => eprintln!("received local shutdown request"),
            () = parent_gone(parent) => eprintln!("parent process exited; stopping backend"),
        }
        service.stop();
        stop.cancel();
        if !server.await.unwrap_or(false) {
            eprintln!("graceful shutdown timed out");
        }
        service.stopped().await;
        eprintln!("Rust backend stopped");
        Ok(())
    })
}

/// Reads `--listen` and accepts only addresses of this machine.
fn loopback_address(mut arguments: impl Iterator<Item = String>) -> Result<SocketAddr, String> {
    let mut listen = "127.0.0.1:4317".to_string();
    while let Some(argument) = arguments.next() {
        let name = argument.trim_start_matches('-');
        if name.len() == argument.len() {
            return Err(format!("unexpected argument {argument:?}"));
        }
        listen = match name.split_once('=') {
            Some(("listen", value)) => value.to_string(),
            None if name == "listen" => arguments.next().ok_or("--listen needs an address")?,
            _ => return Err(format!("unknown option {argument:?}")),
        };
    }
    let address = listen
        .to_socket_addrs()
        .map_err(|error| format!("cannot listen on {listen}: {error}"))?
        .next()
        .ok_or_else(|| format!("cannot listen on {listen}: no address"))?;
    if !address.ip().is_loopback() {
        return Err("the backend only accepts loopback addresses".to_string());
    }
    Ok(address)
}

async fn parent_gone(parent: Option<tokio::sync::oneshot::Receiver<()>>) {
    match parent {
        Some(exited) => _ = exited.await,
        None => std::future::pending().await,
    }
}

#[cfg(windows)]
async fn signalled() {
    use tokio::signal::windows;
    let (Ok(mut c), Ok(mut pause), Ok(mut close), Ok(mut logoff), Ok(mut shutdown)) = (
        windows::ctrl_c(),
        windows::ctrl_break(),
        windows::ctrl_close(),
        windows::ctrl_logoff(),
        windows::ctrl_shutdown(),
    ) else {
        return std::future::pending().await;
    };
    tokio::select! {
        _ = c.recv() => {}
        _ = pause.recv() => {}
        _ = close.recv() => {}
        _ = logoff.recv() => {}
        _ = shutdown.recv() => {}
    }
}

#[cfg(unix)]
async fn signalled() {
    use tokio::signal::unix::{SignalKind, signal};
    let (Ok(mut interrupt), Ok(mut terminate)) = (
        signal(SignalKind::interrupt()),
        signal(SignalKind::terminate()),
    ) else {
        return std::future::pending().await;
    };
    tokio::select! {
        _ = interrupt.recv() => {}
        _ = terminate.recv() => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn address(arguments: &[&str]) -> Result<SocketAddr, String> {
        loopback_address(arguments.iter().map(ToString::to_string))
    }

    #[test]
    fn listens_only_on_this_machine() {
        assert_eq!(address(&[]).unwrap().to_string(), "127.0.0.1:4317");
        for arguments in [
            &["--listen=127.0.0.1:0"][..],
            &["-listen", "127.0.0.1:0"],
            &["--listen=[::1]:0"],
        ] {
            assert!(address(arguments).unwrap().ip().is_loopback());
        }
        for arguments in [
            &["--listen=0.0.0.0:0"][..],
            &["--listen=192.168.1.1:80"],
            &["--listen=[::]:0"],
            &["--listen=:0"],
            &["--listen=127.0.0.1"],
            &["--listen=127.0.0.1:70000"],
            &["--listen"],
            &["--listen="],
            &["--other=1"],
            &["127.0.0.1:0"],
        ] {
            assert!(address(arguments).is_err(), "{arguments:?}");
        }
    }
}
