//! Keeps compiled PDFs on the disk and prepares them for their own window.
//! Everything here but `engine` blocks, so call it from a thread that may.

pub mod cache;
pub mod engine;
pub mod file;
pub mod temporary;
pub mod window;

const MAGIC: &[u8] = b"%PDF-";
