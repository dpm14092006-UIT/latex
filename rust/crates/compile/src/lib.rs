//! The local compile service: the HTTP protocol, the queues, and what they
//! remember between compiles. Routes not ported yet answer 501.

pub mod assets;
pub mod budget;
pub mod diagnosis;
pub mod error;
pub mod http;
pub mod json;
pub mod latex;
pub mod layout;
pub mod pandoc;
pub mod pdf_cache;
pub mod positions;
pub mod queue;
pub mod recent;
pub mod request;
pub mod seeds;
mod server;
pub mod tex;
pub mod typeset;
pub mod warm;
pub mod workers;

pub use http::Service;
pub use server::serve;
