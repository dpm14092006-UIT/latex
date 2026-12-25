//! Limits the combined request bodies held by heavy handlers.

use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct BodyBudget {
    limit: u64,
    used: Arc<Mutex<u64>>,
}

/// Gives its bytes back when dropped, however the handler ends.
pub struct Reservation {
    amount: u64,
    used: Arc<Mutex<u64>>,
}

impl BodyBudget {
    pub fn new(limit: u64) -> Self {
        Self {
            limit,
            used: Arc::default(),
        }
    }

    pub fn reserve(&self, amount: u64) -> Option<Reservation> {
        let mut used = self.used.lock().unwrap();
        if amount > self.limit - *used {
            return None;
        }
        *used += amount;
        Some(Reservation {
            amount,
            used: self.used.clone(),
        })
    }

    pub fn used(&self) -> u64 {
        *self.used.lock().unwrap()
    }

    pub fn limit(&self) -> u64 {
        self.limit
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        *self.used.lock().unwrap() -= self.amount;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts_for_every_reservation() {
        let budget = BodyBudget::new(10);
        let first = budget.reserve(7).unwrap();
        assert!(budget.reserve(4).is_none());
        assert!(budget.reserve(u64::MAX).is_none());
        let second = budget.reserve(3).unwrap();
        assert!(budget.reserve(1).is_none());
        assert!(budget.reserve(0).is_some());
        assert_eq!((budget.used(), budget.limit()), (10, 10));
        drop(first);
        assert_eq!(budget.used(), 3);
        drop(second);
        assert_eq!(budget.used(), 0);
    }

    #[test]
    fn returns_to_zero_after_concurrent_use() {
        let budget = BodyBudget::new(100);
        std::thread::scope(|scope| {
            for worker in 0..8u64 {
                let budget = &budget;
                scope.spawn(move || {
                    for round in 0..5_000 {
                        let held = budget.reserve((worker * 7 + round) % 60);
                        assert!(budget.used() <= 100);
                        drop(held);
                    }
                });
            }
        });
        assert_eq!(budget.used(), 0);
    }
}
