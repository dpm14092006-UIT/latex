//! What the app fetches for the user: references from Zotero, answers from
//! Gemini, and new versions of itself.

pub mod formula;
pub mod gemini;
pub mod release;
mod script;
pub mod update;
pub mod zotero;

#[cfg(test)]
mod test_server;

/// A message for the user.
pub type Result<T> = std::result::Result<T, String>;
