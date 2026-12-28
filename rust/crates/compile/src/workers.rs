//! How many compilers may run at once, following the free memory.

use std::sync::Mutex;

use serde_json::{Value, json};

const MIB: u64 = 1 << 20;
/// What one running XeLaTeX holds. Active workers are added back to the free
/// memory, so the backend does not shrink because of its own compiles.
const WORKER_MEMORY: u64 = 250 * MIB;
const CRITICAL_MEMORY: u64 = 256 * MIB;
/// Samples in a row before the limit changes. It shrinks to the target at
/// once, but grows one worker at a time.
const SHRINK_AFTER: u32 = 2;
const GROW_AFTER: u32 = 3;
const MOST_WORKERS: usize = 8;

pub struct Workers {
    cpus: usize,
    initial: usize,
    adaptive: bool,
    state: Mutex<State>,
}

struct State {
    shrink_seen: u32,
    grow_seen: u32,
    target: usize,
    changes: u64,
}

impl Workers {
    /// `VIETLATEX_COMPILE_WORKERS` fixes the limit, `VIETLATEX_ADAPTIVE_WORKERS=0`
    /// keeps the first one. `available` is `None` when it cannot be told.
    pub fn new(
        variable: impl Fn(&str) -> Option<String>,
        cpus: usize,
        available: Option<u64>,
    ) -> Self {
        let fixed = variable("VIETLATEX_COMPILE_WORKERS")
            .and_then(|value| value.trim().parse::<i64>().ok())
            .filter(|count| *count >= 1)
            .map(|count| count.min(MOST_WORKERS as i64) as usize);
        let initial = fixed.unwrap_or_else(|| worker_count(cpus, available));
        Self {
            cpus,
            initial,
            adaptive: fixed.is_none()
                && variable("VIETLATEX_ADAPTIVE_WORKERS").as_deref() != Some("0"),
            state: Mutex::new(State {
                shrink_seen: 0,
                grow_seen: 0,
                target: initial,
                changes: 0,
            }),
        }
    }

    pub fn initial(&self) -> usize {
        self.initial
    }

    /// The limit to use from now on, if it is not `current`.
    pub fn observe(&self, current: usize, active: usize, available: Option<u64>) -> Option<usize> {
        let available = available.filter(|_| self.adaptive)?;
        // Under severe pressure, adding active workers back must not hide the
        // lack of memory for the next process.
        let target = if available < CRITICAL_MEMORY {
            1
        } else {
            let own = (active as u64).saturating_mul(WORKER_MEMORY);
            worker_count(self.cpus, Some(available.saturating_add(own)))
        };
        let mut state = self.state.lock().unwrap();
        state.target = target;
        let next = state.step(current, target)?;
        state.changes += 1;
        Some(next)
    }

    pub fn report(&self, limit: usize) -> Value {
        let state = self.state.lock().unwrap();
        json!({
            "limit": limit,
            "initial": self.initial,
            "max": cpu_limit(self.cpus),
            "adaptive": self.adaptive,
            "target": state.target,
            "changes": state.changes,
        })
    }
}

impl State {
    fn step(&mut self, current: usize, target: usize) -> Option<usize> {
        let (shrink, grow) = (self.shrink_seen + 1, self.grow_seen + 1);
        (self.shrink_seen, self.grow_seen) = (0, 0);
        if target < current {
            if shrink >= SHRINK_AFTER {
                return Some(target);
            }
            self.shrink_seen = shrink;
        } else if target > current {
            if grow >= GROW_AFTER {
                return Some(current + 1);
            }
            self.grow_seen = grow;
        }
        None
    }
}

/// One XeLaTeX per two logical CPUs keeps the computer responsive.
fn cpu_limit(cpus: usize) -> usize {
    (cpus / 2).clamp(1, MOST_WORKERS)
}

/// The tiers leave memory for the other programs on the desktop.
pub fn worker_count(cpus: usize, available: Option<u64>) -> usize {
    let by_memory = match available.map(|bytes| bytes / MIB) {
        None => 4,
        Some(..1000) => 1,
        Some(..1500) => 2,
        Some(..2500) => 4,
        Some(..4000) => 6,
        Some(_) => MOST_WORKERS,
    };
    by_memory.min(cpu_limit(cpus))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workers(cpus: usize, available: u64) -> Workers {
        Workers::new(|_| None, cpus, Some(available))
    }

    #[test]
    fn counts_workers_by_memory_and_processors() {
        for (mib, count) in [
            (0, 1),
            (999, 1),
            (1000, 2),
            (1499, 2),
            (1500, 4),
            (2499, 4),
            (2500, 6),
            (3999, 6),
            (4000, 8),
            (u64::MAX / MIB, 8),
        ] {
            assert_eq!(worker_count(64, Some(mib * MIB)), count, "{mib} MiB");
        }
        assert_eq!(worker_count(64, Some(1000 * MIB - 1)), 1);
        assert_eq!(worker_count(64, None), 4);
        for (cpus, count) in [(0, 1), (1, 1), (3, 1), (4, 2), (15, 7), (16, 8), (99, 8)] {
            assert_eq!(worker_count(cpus, Some(u64::MAX)), count, "{cpus} CPUs");
        }
    }

    #[test]
    fn shrinks_after_two_samples_and_grows_after_three() {
        let workers = workers(16, 8000 * MIB);
        assert_eq!(workers.initial(), 8);
        let low = Some(900 * MIB);
        assert_eq!(workers.observe(8, 0, low), None);
        assert_eq!(workers.observe(8, 0, low), Some(1));
        // Memory of the own active worker counts as free.
        let own = Some(800 * MIB);
        assert_eq!(workers.observe(1, 1, own), None);
        assert_eq!(workers.observe(1, 1, own), None);
        assert_eq!(workers.observe(1, 1, own), Some(2));
        let high = Some(8000 * MIB);
        for _ in 0..2 {
            assert_eq!(workers.observe(2, 0, high), None);
        }
        assert_eq!(workers.observe(2, 0, high), Some(3));
        assert_eq!(
            workers.report(3),
            json!({"limit": 3, "initial": 8, "max": 8, "adaptive": true, "target": 8, "changes": 3})
        );
    }

    #[test]
    fn memory_that_goes_up_and_down_changes_nothing() {
        let workers = workers(16, 8000 * MIB);
        for _ in 0..50 {
            for free in [900, 8000, 8000, 900, 2000, 8000] {
                assert_eq!(workers.observe(4, 0, Some(free * MIB)), None);
            }
        }
        // A sample at the target forgets the ones before it.
        for free in [900, 2000, 900, 2000] {
            assert_eq!(workers.observe(4, 0, Some(free * MIB)), None);
        }
    }

    #[test]
    fn own_compiles_do_not_hide_that_memory_ran_out() {
        let workers = workers(16, 8000 * MIB);
        let edge = Some(CRITICAL_MEMORY);
        assert_eq!(workers.observe(6, 8, edge), None);
        assert_eq!(workers.report(6)["target"], 4);
        let below = Some(CRITICAL_MEMORY - 1);
        assert_eq!(workers.observe(6, 8, below), Some(1));
        assert_eq!(workers.observe(1, usize::MAX, Some(u64::MAX)), None);
    }

    #[test]
    fn unknown_memory_keeps_the_limit_and_the_samples() {
        let workers = workers(16, 8000 * MIB);
        assert_eq!(workers.observe(8, 0, Some(0)), None);
        for _ in 0..5 {
            assert_eq!(workers.observe(8, 0, None), None);
        }
        assert_eq!(workers.observe(8, 0, Some(0)), Some(1));
    }

    #[test]
    fn settings_fix_the_limit() {
        let started = |count: &str, adaptive: &str| {
            let variable = |name: &str| match name {
                "VIETLATEX_COMPILE_WORKERS" => Some(count.to_string()),
                "VIETLATEX_ADAPTIVE_WORKERS" => Some(adaptive.to_string()),
                _ => None,
            };
            let workers = Workers::new(variable, 16, Some(8000 * MIB));
            for _ in 0..5 {
                assert!(workers.adaptive || workers.observe(8, 0, Some(0)).is_none());
            }
            (workers.initial, workers.adaptive)
        };
        for (count, initial) in [("3", 3), (" 1\n", 1), ("+2", 2), ("8", 8), ("9", 8)] {
            assert_eq!(started(count, ""), (initial, false), "{count:?}");
        }
        for count in ["", "0", "-1", "x", "2.5", "99999999999999999999"] {
            assert_eq!(started(count, "1"), (8, true), "{count:?}");
        }
        assert_eq!(started("", "0"), (8, false));
    }
}
