//! Keeps the most recently used values, bounded by count and by bytes.

use std::collections::VecDeque;

pub struct Recent<K, V> {
    max_entries: usize,
    max_bytes: usize,
    bytes: usize,
    /// Oldest first. The stores hold a few dozen entries, so a search through
    /// all of them costs less than a second index would.
    entries: VecDeque<Entry<K, V>>,
}

struct Entry<K, V> {
    key: K,
    value: V,
    size: usize,
}

impl<K: PartialEq, V: Clone> Recent<K, V> {
    pub fn new(max_entries: usize, max_bytes: usize) -> Self {
        Self {
            max_entries,
            max_bytes,
            bytes: 0,
            entries: VecDeque::new(),
        }
    }

    pub fn get<Q: PartialEq<K> + ?Sized>(&mut self, key: &Q) -> Option<V> {
        let index = self.entries.iter().position(|entry| *key == entry.key)?;
        let entry = self.entries.remove(index)?;
        let value = entry.value.clone();
        self.entries.push_back(entry);
        Some(value)
    }

    /// Replaces the value of `key` and drops the oldest ones to make room.
    /// A value larger than the whole store is not kept.
    pub fn put(&mut self, key: K, value: V, size: usize) {
        self.remove(&key);
        if size > self.max_bytes {
            return;
        }
        self.bytes += size;
        self.entries.push_back(Entry { key, value, size });
        while self.bytes > self.max_bytes || self.entries.len() > self.max_entries {
            let Some(oldest) = self.entries.pop_front() else {
                return;
            };
            self.bytes -= oldest.size;
        }
    }

    pub fn remove(&mut self, key: &K) {
        if let Some(index) = self.entries.iter().position(|entry| entry.key == *key)
            && let Some(entry) = self.entries.remove(index)
        {
            self.bytes -= entry.size;
        }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn bytes(&self) -> usize {
        self.bytes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(store: &Recent<u32, u32>) -> Vec<u32> {
        store.entries.iter().map(|entry| entry.key).collect()
    }

    #[test]
    fn drops_the_entry_unused_for_longest() {
        let mut store = Recent::new(3, 100);
        for key in 1..=3 {
            store.put(key, key * 10, 1);
        }
        assert_eq!(store.get(&1), Some(10));
        assert_eq!(store.get(&9), None);
        store.put(4, 40, 1);
        assert_eq!(keys(&store), [3, 1, 4]);
        assert_eq!((store.len(), store.bytes()), (3, 3));
    }

    #[test]
    fn replacing_a_value_counts_it_once() {
        let mut store = Recent::new(3, 10);
        store.put(1, 1, 4);
        store.put(2, 2, 6);
        store.put(1, 3, 3);
        assert_eq!((keys(&store), store.bytes()), (vec![2, 1], 9));
        assert_eq!(store.get(&1), Some(3));
        store.remove(&2);
        store.remove(&2);
        assert_eq!((keys(&store), store.bytes()), (vec![1], 3));
    }

    #[test]
    fn never_holds_more_than_its_bytes() {
        let mut store = Recent::new(9, 10);
        store.put(1, 1, 9);
        store.put(2, 2, 1);
        assert_eq!((store.len(), store.bytes()), (2, 10));
        store.put(3, 3, 1);
        assert_eq!((keys(&store), store.bytes()), (vec![2, 3], 2));
        store.put(4, 4, 10);
        assert_eq!((keys(&store), store.bytes()), (vec![4], 10));
        // Too large for the store: the others stay, an outdated value does not.
        store.put(5, 5, 11);
        assert_eq!(keys(&store), [4]);
        store.put(4, 6, 11);
        assert!(store.is_empty() && store.bytes() == 0);
    }

    #[test]
    fn random_use_keeps_the_newest_that_fit() {
        let mut store = Recent::new(5, 40);
        let mut seed = 7_u32;
        for _ in 0..50_000 {
            seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12345);
            let (key, size) = (seed >> 8 & 15, seed >> 16 & 31);
            if seed >> 24 & 1 == 0 {
                store.put(key, size, size as usize);
                assert_eq!(keys(&store).last(), Some(&key));
            } else {
                let found = store.get(&key).is_some();
                assert_eq!(found, keys(&store).last() == Some(&key));
            }
            let total: usize = store.entries.iter().map(|entry| entry.size).sum();
            assert_eq!(total, store.bytes());
            assert!(total <= 40 && store.len() <= 5);
            let mut unique = keys(&store);
            unique.sort_unstable();
            unique.dedup();
            assert_eq!(unique.len(), store.len());
        }
    }
}
