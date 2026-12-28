//! Keeps a few XeLaTeX processes that have loaded their format and wait for a
//! file name. Starting up is a large part of a small compile.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tokio_util::task::TaskTracker;
use vietlatex_platform::process::Running;

use crate::tex::Tex;
use crate::typeset::WorkDirectory;

const MAX_IDLE: usize = 2;
/// An idle process is not used any more after this long.
const MAX_AGE: Duration = Duration::from_secs(10 * 60);
/// Without a compile for this long, the memory is given back.
const RELEASE_AFTER: Duration = Duration::from_secs(10 * 60);
const MIN_FREE_MEMORY: u64 = 1 << 30;

/// From `VIETLATEX_WARM_TEX`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// `off` or `0`, and always with Docker.
    Off,
    /// From the first compile on, until nobody compiles any more. `1` keeps
    /// one process, anything else two.
    Auto(usize),
    /// `eager`: from the start of the backend to its end.
    Eager,
}

impl Mode {
    pub fn parse(setting: &str) -> Self {
        match setting.trim().to_lowercase().as_str() {
            "0" | "off" => Self::Off,
            "1" => Self::Auto(1),
            "eager" => Self::Eager,
            _ => Self::Auto(MAX_IDLE),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Auto(_) => "auto",
            Self::Eager => "eager",
        }
    }

    fn size(self) -> usize {
        match self {
            Self::Off => 0,
            Self::Auto(size) => size,
            Self::Eager => MAX_IDLE,
        }
    }
}

/// An XeLaTeX that waits in an empty work directory of its own.
pub struct Idle {
    /// Before the directory: Windows keeps the folder of a running process.
    pub process: Running,
    pub directory: WorkDirectory,
    program: PathBuf,
    started: Instant,
}

#[derive(Clone)]
pub struct Warm(Arc<Inner>);

struct Inner {
    tex: Arc<Tex>,
    starting: TaskTracker,
    state: Mutex<State>,
}

struct State {
    mode: Mode,
    idle: Vec<Idle>,
    workers: usize,
    active: bool,
    low_memory: bool,
    closed: bool,
    last_use: Instant,
    spawning: usize,
    hits: u64,
    misses: u64,
    released: u64,
}

impl State {
    /// How many processes should wait now.
    fn target(&self) -> usize {
        if self.closed || !self.active || self.low_memory {
            return 0;
        }
        self.mode.size().min(self.workers)
    }

    /// Takes out what is dead, too old or too much.
    fn trim(&mut self, now: Instant) -> Vec<Idle> {
        let target = self.target();
        let mut kept = 0;
        self.idle
            .extract_if(.., |idle| {
                let keep = kept < target && idle.usable(now);
                kept += usize::from(keep);
                !keep
            })
            .collect()
    }
}

impl Idle {
    fn usable(&self, now: Instant) -> bool {
        !self.process.has_exited() && now.saturating_duration_since(self.started) <= MAX_AGE
    }
}

impl Warm {
    pub fn new(tex: Arc<Tex>, workers: usize) -> Self {
        let mode = tex.warm_mode();
        Self(Arc::new(Inner {
            tex,
            starting: TaskTracker::new(),
            state: Mutex::new(State {
                mode,
                idle: Vec::new(),
                workers,
                active: mode == Mode::Eager,
                low_memory: false,
                closed: false,
                last_use: Instant::now(),
                spawning: 0,
                hits: 0,
                misses: 0,
                released: 0,
            }),
        }))
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.0.state.lock().unwrap()
    }

    pub fn is_off(&self) -> bool {
        self.state().mode == Mode::Off
    }

    /// Whether there is anything to look after.
    pub fn is_active(&self) -> bool {
        self.state().active
    }

    /// A process that waits, the newest first, and starts others in its place.
    /// The caller may block.
    pub fn take(&self) -> Option<Idle> {
        let mut unusable = Vec::new();
        let found = {
            let mut state = self.state();
            if state.mode == Mode::Off {
                return None;
            }
            let now = Instant::now();
            state.active = true;
            state.last_use = now;
            // TeX may have been updated or replaced since.
            let program = self.0.tex.xelatex().ok();
            let mut found = None;
            while let Some(idle) = state.idle.pop() {
                if idle.usable(now) && Some(&idle.program) == program.as_ref() {
                    found = Some(idle);
                    break;
                }
                unusable.push(idle);
            }
            if found.is_some() {
                state.hits += 1;
            } else {
                state.misses += 1;
            }
            found
        };
        drop(unusable);
        self.refill();
        found
    }

    /// Starts what is missing, in the background.
    pub fn refill(&self) {
        let missing = {
            let mut state = self.state();
            let present = state.idle.len() + state.spawning;
            let missing = state.target().saturating_sub(present);
            state.spawning += missing;
            missing
        };
        for _ in 0..missing {
            let warm = self.clone();
            self.0.starting.spawn_blocking(move || {
                let started = warm.start();
                let mut state = warm.state();
                state.spawning -= 1;
                if state.idle.len() < state.target() {
                    state.idle.extend(started);
                    return;
                }
                // Not wanted any more; stopping it takes a moment.
                drop(state);
                drop(started);
            });
        }
    }

    fn start(&self) -> Option<Idle> {
        let directory = WorkDirectory::new().ok()?;
        let program = self.0.tex.xelatex().ok()?;
        let process = self.0.tex.start(&directory).ok()?;
        Some(Idle {
            process,
            directory,
            program,
            started: Instant::now(),
        })
    }

    pub fn set_workers(&self, workers: usize) {
        self.state().workers = workers;
        self.drop_unwanted(Instant::now());
    }

    /// Looks after the processes; call it every few seconds.
    pub fn maintain(&self, now: Instant, available: Option<u64>) {
        {
            let mut state = self.state();
            state.low_memory = available.is_some_and(|bytes| bytes < MIN_FREE_MEMORY);
            let unused = now.saturating_duration_since(state.last_use) > RELEASE_AFTER;
            if matches!(state.mode, Mode::Auto(_)) && state.active && unused {
                state.active = false;
                state.released += 1;
            }
        }
        self.drop_unwanted(now);
    }

    fn drop_unwanted(&self, now: Instant) {
        let unwanted = self.state().trim(now);
        if !unwanted.is_empty() {
            self.0.starting.spawn_blocking(move || drop(unwanted));
        }
        self.refill();
    }

    /// Stops all processes; `stopped` resolves once they are gone.
    pub fn stop(&self) {
        self.state().closed = true;
        self.drop_unwanted(Instant::now());
        self.0.starting.close();
    }

    pub async fn stopped(&self) {
        self.0.starting.wait().await;
    }

    pub fn report(&self, into: &mut Value) {
        let state = self.state();
        into["warmIdle"] = state.idle.len().into();
        into["warmHits"] = state.hits.into();
        into["warmMisses"] = state.misses.into();
        into["warm"] = json!({
            "mode": state.mode.name(),
            "target": state.target(),
            "active": state.active,
            "spawning": state.spawning,
            "released": state.released,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_setting() {
        for (setting, mode) in [
            ("", Mode::Auto(2)),
            ("auto", Mode::Auto(2)),
            ("2", Mode::Auto(2)),
            ("9", Mode::Auto(2)),
            ("nonsense", Mode::Auto(2)),
            (" 1 ", Mode::Auto(1)),
            ("0", Mode::Off),
            ("OFF", Mode::Off),
            ("Eager", Mode::Eager),
        ] {
            assert_eq!(Mode::parse(setting), mode, "{setting:?}");
        }
    }
}
