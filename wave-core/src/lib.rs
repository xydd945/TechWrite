//! Progressive read-only digital traces. No Tauri or UI runtime dependency.
mod cache;
mod column;
mod derived;
mod edits;
mod fst;
pub mod logic;
pub mod memory;
mod preview;
mod query;
mod sampling;
mod segments;
mod source;
mod wire;
pub use segments::Segments;
pub mod spectrum;
mod vcd;

pub use cache::{cache_usage, clear_cache, CacheMode, Policy};
pub use column::{Catalog, Signal, SignalId, Tick, Word};
pub use edits::{Action, Edit};
pub use query::{Batch, Fetch, ReadKind, RequestId, Snapshot, WireFrame};
pub use sampling::{Edge, Sampled, Sampling, Span};
pub use source::{Progress, Stage, Trace, TraceSource};
pub type Result<T> = std::result::Result<T, String>;
pub const CANCELLED: &str = "波形任务已取消";
pub const CHANGED: &str = "波形文件已变化，需要重新打开";
pub const STALE: &str = "视口已更新";
