//! A first-in, first-out semaphore whose limit can change while work runs.
//!
//! Lowering the limit never interrupts active work; new work waits until
//! enough of it has finished. Dropping a waiting `acquire` or a held `Permit`
//! gives its place back, so an abandoned request cannot leak one.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use hyper::StatusCode;
use serde_json::{Value, json};
use tokio::sync::oneshot;

use crate::error::ServiceError;

#[derive(Clone)]
pub struct Queue(Arc<Mutex<State>>);

struct State {
    limit: usize,
    max_queue: usize,
    active: usize,
    closed: bool,
    next_id: u64,
    waiters: VecDeque<(u64, oneshot::Sender<()>)>,
    admitted: usize,
    completed: u64,
    rejected_queue: u64,
    rejected_admission: u64,
    waits: Durations,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stats {
    pub active: usize,
    pub queued: usize,
    pub concurrency: usize,
    pub max_queue: usize,
    pub admitted: usize,
    pub completed: u64,
    pub rejected_queue: u64,
    pub rejected_admission: u64,
}

/// One running slot.
#[must_use]
pub struct Permit(Queue);

/// One request that may read its body, wait or run.
#[must_use]
pub struct Admission(Queue);

/// Removes the waiter, or returns a slot granted to it that nobody took.
struct Waiting {
    queue: Queue,
    id: u64,
    ready: oneshot::Receiver<()>,
}

impl State {
    fn dispatch(&mut self) {
        while !self.closed && self.active < self.limit {
            let Some((_, ready)) = self.waiters.pop_front() else {
                return;
            };
            self.active += 1;
            // A waiter that gives up now finds this in its receiver and
            // returns the slot, because both happen under the same lock.
            let _ = ready.send(());
        }
    }
}

impl Queue {
    pub fn new(concurrency: usize, max_queue: usize) -> Self {
        Self(Arc::new(Mutex::new(State {
            limit: concurrency.max(1),
            max_queue,
            active: 0,
            closed: false,
            next_id: 0,
            waiters: VecDeque::new(),
            admitted: 0,
            completed: 0,
            rejected_queue: 0,
            rejected_admission: 0,
            waits: Durations::default(),
        })))
    }

    pub async fn acquire(&self) -> Result<Permit, ServiceError> {
        let started = Instant::now();
        let mut waiting = {
            let mut state = self.0.lock().unwrap();
            if state.closed {
                return Err(ServiceError::stopping());
            }
            if state.active < state.limit && state.waiters.is_empty() {
                state.active += 1;
                state.waits.add(Duration::ZERO);
                return Ok(Permit(self.clone()));
            }
            if state.waiters.len() >= state.max_queue {
                state.rejected_queue += 1;
                return Err(ServiceError::new(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Máy biên dịch đang bận. Vui lòng thử lại sau vài giây.",
                ));
            }
            let (grant, ready) = oneshot::channel();
            let id = state.next_id;
            state.next_id += 1;
            state.waiters.push_back((id, grant));
            Waiting {
                queue: self.clone(),
                id,
                ready,
            }
        };
        // Awaiting takes the grant out of the receiver, so `Waiting` has
        // nothing left to return.
        if (&mut waiting.ready).await.is_err() {
            return Err(ServiceError::stopping());
        }
        self.0.lock().unwrap().waits.add(started.elapsed());
        Ok(Permit(self.clone()))
    }

    /// Bounds the heavy requests in flight before their bodies are read.
    pub fn admit(&self) -> Option<Admission> {
        let mut state = self.0.lock().unwrap();
        if state.closed || state.admitted >= state.limit + state.max_queue {
            state.rejected_admission += 1;
            return None;
        }
        state.admitted += 1;
        Some(Admission(self.clone()))
    }

    pub fn set_limit(&self, limit: usize) {
        let mut state = self.0.lock().unwrap();
        state.limit = limit.max(1);
        state.dispatch();
    }

    /// Refuses new work and wakes waiters; active work is not interrupted.
    pub fn close(&self) {
        let mut state = self.0.lock().unwrap();
        state.closed = true;
        state.waiters.clear();
    }

    pub fn stats(&self) -> Stats {
        let state = self.0.lock().unwrap();
        Stats {
            active: state.active,
            queued: state.waiters.len(),
            concurrency: state.limit,
            max_queue: state.max_queue,
            admitted: state.admitted,
            completed: state.completed,
            rejected_queue: state.rejected_queue,
            rejected_admission: state.rejected_admission,
        }
    }

    pub fn report(&self) -> Value {
        let stats = self.stats();
        json!({
            "active": stats.active,
            "queued": stats.queued,
            "concurrency": stats.concurrency,
            "maxQueue": stats.max_queue,
            "admitted": stats.admitted,
            "completed": stats.completed,
            "rejected": stats.rejected_queue + stats.rejected_admission,
            "rejectedQueue": stats.rejected_queue,
            "rejectedAdmission": stats.rejected_admission,
        })
    }

    pub fn waits(&self) -> Value {
        self.0.lock().unwrap().waits.report()
    }
}

impl Drop for Waiting {
    fn drop(&mut self) {
        let mut state = self.queue.0.lock().unwrap();
        if let Some(index) = state.waiters.iter().position(|(id, _)| *id == self.id) {
            state.waiters.remove(index);
        } else if self.ready.try_recv().is_ok() {
            state.active -= 1;
            state.dispatch();
        }
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        let mut state = self.0.0.lock().unwrap();
        state.active -= 1;
        state.completed += 1;
        state.dispatch();
    }
}

impl Drop for Admission {
    fn drop(&mut self) {
        self.0.0.lock().unwrap().admitted -= 1;
    }
}

const WINDOW: usize = 256;

/// Keeps the most recent samples, so percentiles describe the current load.
#[derive(Default)]
pub struct Durations {
    samples: VecDeque<Duration>,
    count: u64,
}

impl Durations {
    pub fn add(&mut self, value: Duration) {
        if self.samples.len() == WINDOW {
            self.samples.pop_front();
        }
        self.samples.push_back(value);
        self.count += 1;
    }

    pub fn report(&self) -> Value {
        let mut sorted: Vec<_> = self.samples.iter().copied().collect();
        sorted.sort_unstable();
        let at = |percent: usize| match sorted.len() {
            0 => 0.0,
            length => milliseconds(sorted[(length - 1) * percent / 100]),
        };
        let average = match sorted.len() {
            0 => Duration::ZERO,
            length => sorted.iter().sum::<Duration>() / length as u32,
        };
        json!({
            "count": self.count,
            "lastMs": milliseconds(self.samples.back().copied().unwrap_or_default()),
            "avgMs": milliseconds(average),
            "p50Ms": at(50),
            "p95Ms": at(95),
            "maxMs": at(100),
        })
    }
}

fn milliseconds(value: Duration) -> f64 {
    value.as_micros() as f64 / 1000.0
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tokio::task::JoinHandle;

    use super::*;

    async fn until(queue: &Queue, reached: impl Fn(Stats) -> bool) {
        let limit = Instant::now() + Duration::from_secs(5);
        while !reached(queue.stats()) {
            assert!(Instant::now() < limit, "{:?}", queue.stats());
            tokio::task::yield_now().await;
        }
    }

    async fn wait_in_line(queue: &Queue) -> JoinHandle<Result<Permit, ServiceError>> {
        let queued = queue.stats().queued;
        let waiting = tokio::spawn({
            let queue = queue.clone();
            async move { queue.acquire().await }
        });
        until(queue, |stats| stats.queued == queued + 1).await;
        waiting
    }

    #[tokio::test]
    async fn serves_waiters_in_order_as_the_limit_changes() {
        let queue = Queue::new(0, 3);
        let first = queue.acquire().await.unwrap();
        let mut waiting = Vec::new();
        for _ in 0..3 {
            waiting.push(wait_in_line(&queue).await);
        }
        let refused = queue.acquire().await.err().unwrap();
        assert_eq!(refused.status, StatusCode::SERVICE_UNAVAILABLE);
        queue.set_limit(3);
        let third = waiting.pop().unwrap();
        let mut running = vec![first];
        for waiter in waiting {
            running.push(waiter.await.unwrap().unwrap());
        }
        queue.set_limit(0);
        assert_eq!(queue.stats().concurrency, 1);
        running.truncate(1);
        assert_eq!((queue.stats().active, queue.stats().queued), (1, 1));
        assert!(!third.is_finished());
        running.clear();
        drop(third.await.unwrap().unwrap());
        let stats = queue.stats();
        assert_eq!(
            (
                stats.active,
                stats.queued,
                stats.completed,
                stats.rejected_queue
            ),
            (0, 0, 4, 1)
        );
        assert_eq!(queue.waits()["count"], 4);
    }

    #[tokio::test]
    async fn closing_wakes_waiters_and_refuses_new_work() {
        let queue = Queue::new(1, 2);
        let running = queue.acquire().await.unwrap();
        let waiting = [wait_in_line(&queue).await, wait_in_line(&queue).await];
        queue.close();
        queue.close();
        for waiter in waiting {
            assert_eq!(
                waiter.await.unwrap().err().unwrap(),
                ServiceError::stopping()
            );
        }
        assert!(queue.admit().is_none());
        assert_eq!(
            queue.acquire().await.err().unwrap(),
            ServiceError::stopping()
        );
        queue.set_limit(8);
        assert_eq!((queue.stats().active, queue.stats().queued), (1, 0));
        drop(running);
        assert_eq!(queue.stats().active, 0);
    }

    #[test]
    fn admission_follows_the_limit() {
        let queue = Queue::new(1, 1);
        let mut admitted = vec![queue.admit().unwrap(), queue.admit().unwrap()];
        assert!(queue.admit().is_none());
        queue.set_limit(2);
        admitted.push(queue.admit().unwrap());
        assert!(queue.admit().is_none());
        drop(admitted);
        assert_eq!(
            (queue.stats().admitted, queue.stats().rejected_admission),
            (0, 2)
        );
    }

    // The slot is granted before the waiter runs again, and then it leaves.
    #[tokio::test]
    async fn a_grant_nobody_took_goes_to_the_next_waiter() {
        let queue = Queue::new(1, 2);
        let running = queue.acquire().await.unwrap();
        let mut leaving = Box::pin(queue.acquire());
        assert!(futures_poll(leaving.as_mut()).await.is_none());
        let next = wait_in_line(&queue).await;
        drop(running);
        assert_eq!((queue.stats().active, queue.stats().queued), (1, 1));
        drop(leaving);
        drop(next.await.unwrap().unwrap());
        let stats = queue.stats();
        assert_eq!((stats.active, stats.queued, stats.completed), (0, 0, 2));
    }

    #[tokio::test]
    async fn a_grant_dropped_after_closing_is_returned_too() {
        let queue = Queue::new(1, 1);
        let running = queue.acquire().await.unwrap();
        let mut leaving = Box::pin(queue.acquire());
        assert!(futures_poll(leaving.as_mut()).await.is_none());
        drop(running);
        queue.close();
        drop(leaving);
        assert_eq!(queue.stats().active, 0);
    }

    async fn futures_poll<F: Future>(mut future: std::pin::Pin<&mut F>) -> Option<F::Output> {
        std::future::poll_fn(|context| {
            std::task::Poll::Ready(match future.as_mut().poll(context) {
                std::task::Poll::Ready(output) => Some(output),
                std::task::Poll::Pending => None,
            })
        })
        .await
    }

    struct Inside(Arc<AtomicUsize>);

    impl Inside {
        fn enter(running: Arc<AtomicUsize>) -> Self {
            assert!(running.fetch_add(1, Ordering::SeqCst) < 4);
            Self(running)
        }
    }

    impl Drop for Inside {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::SeqCst);
        }
    }

    // Cancellation races with grants on several threads; no slot may be lost.
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn abandoned_requests_never_lose_a_slot() {
        let queue = Queue::new(3, 64);
        let running = Arc::new(AtomicUsize::new(0));
        for round in 0..300 {
            let tasks: Vec<_> = (0..40)
                .map(|_| {
                    let (queue, running) = (queue.clone(), running.clone());
                    tokio::spawn(async move {
                        if let Ok(_permit) = queue.acquire().await {
                            // Leaves before the permit, also when aborted.
                            let _inside = Inside::enter(running);
                            tokio::task::yield_now().await;
                        }
                    })
                })
                .collect();
            queue.set_limit(1 + round % 4);
            for task in tasks.iter().skip(round % 3).step_by(3) {
                task.abort();
            }
            for task in tasks {
                if let Err(error) = task.await {
                    assert!(error.is_cancelled(), "{error}");
                }
            }
            assert_eq!((queue.stats().active, queue.stats().queued), (0, 0));
        }
    }

    #[test]
    fn percentiles_cover_the_last_samples_only() {
        let report = |count: u64| {
            let mut durations = Durations::default();
            for value in 1..=count {
                durations.add(Duration::from_millis(value));
            }
            durations.report()
        };
        assert_eq!(
            report(0),
            json!({"count": 0, "lastMs": 0.0, "avgMs": 0.0, "p50Ms": 0.0, "p95Ms": 0.0, "maxMs": 0.0})
        );
        assert_eq!(
            report(1),
            json!({"count": 1, "lastMs": 1.0, "avgMs": 1.0, "p50Ms": 1.0, "p95Ms": 1.0, "maxMs": 1.0})
        );
        assert_eq!(report(256)["p50Ms"], 128.0);
        assert_eq!(report(256)["p95Ms"], 243.0);
        let after = report(257);
        assert_eq!(
            (&after["count"], &after["p50Ms"], &after["maxMs"]),
            (&json!(257), &json!(129.0), &json!(257.0))
        );
    }
}
