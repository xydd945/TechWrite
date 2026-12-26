//! DigWriter Remote-SSH 协议 v1（本地客户端与远端 `digwriter-server` 共用）。
//!
//! 传输：SSH exec 通道的 stdio，NDJSON（每行一条 JSON，UTF-8）。
//! 语义：JSON-RPC 2.0 的子集。
//!
//! * 服务端启动后首行必须输出 hello 通知（`server/hello`），见 [`HelloParams`]；
//! * 客户端发 [`Request`]（带 `id`），服务端回 [`Response`] 或 [`ErrorResponse`]；
//! * 服务端主动发 [`Notification`]（`term/data`、`term/exit`）。
//!
//! 设计契约：`docs/reports/2026-12-04-remote-ssh-design.md` §3。
//!
//! # 示例
//!
//! ```no_run
//! use remote_proto::{read_hello, Request, METHOD_SERVER_INFO, RequestId};
//!
//! # fn main() -> Result<(), Box<dyn std::error::Error>> {
//! let stdin = std::io::stdin();
//! let mut reader = std::io::BufReader::new(stdin.lock());
//! let hello = read_hello(&mut reader)?;
//! println!("远端 server {}（protocol {}）", hello.version, hello.protocol);
//!
//! let request = Request::new(RequestId::from("1"), METHOD_SERVER_INFO, serde_json::json!({}))?;
//! println!("{}", remote_proto::encode_line(&request)?);
//! # Ok(())
//! # }
//! ```

mod codec;
mod error;
mod message;
mod methods;

pub use codec::{
    decode, decode_hello, decode_message, encode, encode_hello, encode_line, read_hello, read_line,
    read_line_limited, read_message, write_line, CodecError,
};
pub use error::{
    ErrorData, ErrorKind, RpcError, CODE_CONFLICT, CODE_INTERNAL, CODE_INVALID_PARAMS,
    CODE_INVALID_REQUEST, CODE_IO, CODE_METHOD_NOT_FOUND,
};
pub use message::{
    ErrorResponse, HelloParams, Message, Notification, Request, RequestId, Response,
};
pub use methods::*;

/// JSON-RPC 版本字符串。
pub const JSONRPC_VERSION: &str = "2.0";

/// 协议版本（hello 里的 `protocol`）。
pub const PROTOCOL_VERSION: u32 = 1;

/// 单行上限：16 MiB（设计契约 §2）。
pub const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;

/// `fs.read` 的文件大小上限：8 MiB。
pub const MAX_READ_BYTES: u64 = 8 * 1024 * 1024;

/// `fs.write` 的文件内容上限：8 MiB。
pub const MAX_WRITE_BYTES: usize = 8 * 1024 * 1024;

/// `exec` 的 stdout/stderr 各自上限：1 MiB。
pub const MAX_EXEC_BYTES: usize = 1024 * 1024;

/// 当前平台标识（`windows` / `linux` / `macos`）。
pub fn current_platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "unknown"
    }
}

/// 当前 CPU 架构标识（如 `x86_64`、`aarch64`）。
pub fn current_arch() -> &'static str {
    std::env::consts::ARCH
}

/// base64 编码（标准字母表、带 padding）。
pub fn b64_encode(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// base64 解码（标准字母表；失败时返回可读错误）。
pub fn b64_decode(text: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(text)
        .map_err(|err| format!("base64 解码失败：{err}"))
}

/// Shared by the desktop and agent. Windows ConPTY can send one write per
/// console update. Let the pipe accumulate bytes after a burst of short reads.
/// Isolated echoes and sustained large reads are never delayed or discarded.
#[cfg(windows)]
#[derive(Default)]
pub struct ConsolePacer {
    last: Option<std::time::Instant>,
    short: u8,
}
#[cfg(windows)]
impl ConsolePacer {
    pub fn after_read(&mut self, bytes: usize) {
        use std::time::{Duration, Instant};
        if bytes < 512 && self.last.is_some_and(|t|t.elapsed() < Duration::from_micros(500)) {
            self.short+=1;
            if self.short == 4 {
                std::thread::sleep(Duration::from_micros(50));
                self.short=0;
            }
        } else {
            self.short=0;
        }
        self.last=Some(Instant::now());
    }
}

pub const X11_AUTH_NAME: &[u8; 18] = b"MIT-MAGIC-COOKIE-1";

/// Write one display-specific Xauthority record. This private record is never
/// merged into the user's own database, nor part of an RPC trace.
pub fn write_xauthority(
    out: &mut impl std::io::Write,
    display: u16,
    token: &[u8;16],
) -> std::io::Result<()> {
    out.write_all(&u16::MAX.to_be_bytes())?; // FamilyWild, dedicated authority file
    let number = display.to_string();
    for field in [&[] as &[u8], number.as_bytes(), X11_AUTH_NAME, token] {
        out.write_all(&(field.len() as u16).to_be_bytes())?;
        out.write_all(field)?;
    }
    Ok(())
}
