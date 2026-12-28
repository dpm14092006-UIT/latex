//! PDFs of recent documents, so an unchanged one is not typeset again.

use std::sync::Mutex;

use bytes::Bytes;

use crate::recent::Recent;

pub const MAX_ENTRIES: usize = 32;
pub const MAX_BYTES: usize = 32 << 20;

/// The digest of everything the PDF was made from.
pub type Key = [u8; 32];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Compiled {
    pub pdf: Bytes,
    /// What `layout::warnings` found in the log.
    pub layout: String,
}

pub struct PdfCache(Mutex<State>);

struct State {
    recent: Recent<Key, Compiled>,
    hits: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stats {
    pub bytes: usize,
    pub entries: usize,
    pub hits: u64,
}

impl Default for PdfCache {
    fn default() -> Self {
        Self(Mutex::new(State {
            recent: Recent::new(MAX_ENTRIES, MAX_BYTES),
            hits: 0,
        }))
    }
}

impl PdfCache {
    pub fn get(&self, key: &Key) -> Option<Compiled> {
        self.0.lock().unwrap().recent.get(key)
    }

    pub fn put(&self, key: Key, compiled: Compiled) {
        let size = compiled.pdf.len();
        self.0.lock().unwrap().recent.put(key, compiled, size);
    }

    /// Counts a request answered from here. A look-up alone is not one: the
    /// caller may have left meanwhile.
    pub fn hit(&self) {
        self.0.lock().unwrap().hits += 1;
    }

    pub fn stats(&self) -> Stats {
        let state = self.0.lock().unwrap();
        Stats {
            bytes: state.recent.bytes(),
            entries: state.recent.len(),
            hits: state.hits,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn compiled(size: usize) -> Compiled {
        Compiled {
            pdf: vec![7; size].into(),
            layout: format!("table:h:{size}:1"),
        }
    }

    fn key(index: usize) -> Key {
        [index as u8; 32]
    }

    #[test]
    fn keeps_32_documents() {
        let cache = PdfCache::default();
        for index in 0..=MAX_ENTRIES {
            cache.put(key(index), compiled(index));
        }
        assert_eq!(cache.get(&key(0)), None);
        assert_eq!(cache.get(&key(1)), Some(compiled(1)));
        assert_eq!(cache.stats().entries, MAX_ENTRIES);
        cache.hit();
        assert_eq!(cache.stats().hits, 1);
    }

    #[test]
    fn keeps_32_mebibytes() {
        let cache = PdfCache::default();
        cache.put(key(1), compiled(1));
        cache.put(key(2), compiled(MAX_BYTES - 1));
        assert_eq!((cache.stats().entries, cache.stats().bytes), (2, MAX_BYTES));
        cache.put(key(3), compiled(MAX_BYTES));
        assert_eq!((cache.stats().entries, cache.stats().bytes), (1, MAX_BYTES));
        cache.put(key(4), compiled(MAX_BYTES + 1));
        assert_eq!(cache.get(&key(4)), None);
        assert_eq!(cache.get(&key(3)).unwrap().pdf.len(), MAX_BYTES);
    }

    #[test]
    fn a_pdf_in_use_outlives_its_entry() {
        let cache = PdfCache::default();
        cache.put(key(1), compiled(3));
        let held = cache.get(&key(1)).unwrap();
        cache.put(key(1), compiled(MAX_BYTES));
        assert_eq!(held, compiled(3));
        assert_eq!(cache.stats().bytes, MAX_BYTES);
    }
}
