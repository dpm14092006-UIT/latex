//! The local compile service. Part 1 covers the HTTP protocol and the queue;
//! routes whose work is not ported yet answer 501.

pub mod budget;
pub mod error;
pub mod http;
pub mod json;
pub mod queue;
pub mod request;
mod server;

pub use http::Service;
pub use server::serve;
