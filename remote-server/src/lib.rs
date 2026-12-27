//! DigWriter Remote-SSH 远端 server 库。
//!
//! 通过 SSH exec 通道的 stdio 提供 NDJSON 协议 v1 服务：
//! `fs.*`、`exec`、`term.*`。**不依赖 tauri**，可交叉编译到
//! `x86_64-unknown-linux-musl`。
//!
//! 入口见 [`run_stdio`]；协议类型在 `remote-proto`。

pub mod devices;
pub mod dispatch;
pub mod exec;
pub mod fs_ops;
pub mod paths;
pub mod term;
pub mod wire;
pub mod waves;

pub use wire::{log_err, run_stdio, Output};

use std::path::PathBuf;

/// 远端用户 home 目录。
pub fn home_dir() -> Option<PathBuf> {
    let candidate = if cfg!(windows) {
        std::env::var_os("USERPROFILE").or_else(|| {
            let drive = std::env::var_os("HOMEDRIVE")?;
            let path = std::env::var_os("HOMEPATH")?;
            let mut joined = PathBuf::from(drive);
            joined.push(path);
            Some(joined.into_os_string())
        })
    } else {
        std::env::var_os("HOME")
    };
    candidate
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
}

/// home 目录字符串；无法确定时返回空串。
pub fn home_dir_string() -> String {
    home_dir()
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_default()
}
