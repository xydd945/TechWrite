//! 协议 v1 的方法名、通知名，以及各方法的参数/结果类型。
//!
//! 字段命名统一 camelCase（与前端及 `src-tauri` 现有 SSH 命令保持一致），
//! 例如 `baseMtime`、`baseSize`、`termId`、`maxBytes`。
//!
//! 关于 `mtime`：单位是 **Unix 秒（u64）**，与现有 SFTP 层（`ssh.rs`）一致；
//! 无法取得时用 `0`。`fs.write` 的 `baseMtime`/`baseSize` 原样回传即可。

use serde::{Deserialize, Serialize};

use crate::PROTOCOL_VERSION;

// ---------------------------------------------------------------------------
// 方法名
// ---------------------------------------------------------------------------

pub const METHOD_SERVER_HELLO: &str = "server/hello";
pub const METHOD_DEVICE:&str="device";
pub const METHOD_TRACE:&str="waveform";
pub const METHOD_SERVER_INFO: &str = "server/info";

pub const METHOD_FS_STAT: &str = "fs.stat";
pub const METHOD_FS_LIST: &str = "fs.list";
pub const METHOD_FS_READ: &str = "fs.read";
pub const METHOD_FS_WRITE: &str = "fs.write";
pub const METHOD_FS_MKDIR: &str = "fs.mkdir";
pub const METHOD_FS_RENAME: &str = "fs.rename";
pub const METHOD_FS_REMOVE: &str = "fs.remove";

pub const METHOD_EXEC: &str = "exec";

pub const METHOD_TERM_OPEN: &str = "term.open";
pub const METHOD_TERM_WRITE: &str = "term.write";
pub const METHOD_TERM_RESIZE: &str = "term.resize";
pub const METHOD_TERM_CLOSE: &str = "term.close";

// ---------------------------------------------------------------------------
// 通知名
// ---------------------------------------------------------------------------

pub const NOTIFICATION_TERM_DATA: &str = "term/data";
pub const NOTIFICATION_TERM_EXIT: &str = "term/exit";

// ---------------------------------------------------------------------------
// 通用类型
// ---------------------------------------------------------------------------

/// 空结果（序列化为 `{}`）。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Empty {}

/// `server/info` 的结果。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServerInfo {
    pub version: String,
    pub protocol: u32,
    pub platform: String,
    pub arch: String,
    pub home: String,
}

impl ServerInfo {
    pub fn current(home: impl Into<String>) -> Self {
        Self {
            version: env!("CARGO_PKG_VERSION").to_string(),
            protocol: PROTOCOL_VERSION,
            platform: crate::current_platform().to_string(),
            arch: crate::current_arch().to_string(),
            home: home.into(),
        }
    }
}

// ---------------------------------------------------------------------------
// fs.*
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsStatParams {
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsStatResult {
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub mtime: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsListParams {
    pub path: String,
}

/// `fs.list` 的目录项。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub mtime: u64,
}

pub type FsListResult = Vec<FsEntry>;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsReadParams {
    pub path: String,
}

/// `fs.read` 的结果，`content` 是 base64 编码的文件内容。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsReadResult {
    pub content: String,
    pub size: u64,
    pub mtime: u64,
}

/// `fs.write` 的参数，`content` 是 base64 编码的文件内容。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsWriteParams {
    pub path: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_mtime: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub force: Option<bool>,
}

/// `fs.write` 的结果；`conflict=true` 表示探测到冲突且未写盘，
/// 此时 `mtime`/`size` 是远端现状，客户端可提示用户后带 `force` 重试。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsWriteResult {
    pub conflict: bool,
    pub mtime: u64,
    pub size: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsMkdirParams {
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsRenameParams {
    pub from: String,
    pub to: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsRemoveParams {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recursive: Option<bool>,
}

// ---------------------------------------------------------------------------
// exec
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecParams {
    pub command: String,
    /// 输出上限（字节）；服务端会夹在 `[1, MAX_EXEC_BYTES]`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_bytes: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecResult {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
    /// stdout/stderr 任一被截断时为 true。
    #[serde(default)]
    pub truncated: bool,
}

// ---------------------------------------------------------------------------
// term.*
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermOpenParams {
    pub cols: u16,
    pub rows: u16,
    /// 指定 shell；缺省时 Windows 用 `powershell.exe -NoLogo`，
    /// Unix 用 `$SHELL`（回退 `/bin/bash`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shell: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermOpenResult {
    pub term_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermWriteParams {
    pub term_id: String,
    /// base64 编码的输入字节。
    pub data: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermResizeParams {
    pub term_id: String,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermCloseParams {
    pub term_id: String,
}

/// `term/data` 通知的参数，`data` 是 base64 编码的输出字节。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermDataParams {
    pub term_id: String,
    pub data: String,
}

/// `term/exit` 通知的参数。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermExitParams {
    pub term_id: String,
    pub code: i32,
}
