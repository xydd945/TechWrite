//! Remote-SSH 客户端：连接与 bootstrap（平台探测 → 上传并启动 `digwriter-server`
//! → hello 校验）、NDJSON JSON-RPC 客户端、远端文件命令（`fs.*`）与一次性 `exec`。
//!
//! 连接复用 `ssh::establish`（与 `ssh_connect` 同一份认证 / host key / SFTP 逻辑），
//! 因此 SFTP 子系统在 Remote-SSH 会话里依然可用（浏览/上传/下载），bootstrap 的
//! server 上传也走这条连接。RPC 走同一条 SSH 连接上的一条 exec 通道，NDJSON 分帧，
//! 单行上限 [`MAX_LINE_BYTES`]。
//!
//! 终端（`term.*`）与端口转发由后续任务接入；[`RpcClient`] 已按「一条通道多路复用 +
//! 通知分发」设计，接终端时只需在 [`RpcClient::dispatch_line`] 里增加通知分支。
//!
//! 设计契约：`docs/reports/2026-12-04-remote-ssh-design.md` §2/§4/§5。
//! 安全约定：密码/口令只活在 `remote_connect` 的入参里，本模块不记录、不落盘。
//!
//! # 手工联调
//!
//! 1）协议层（不经 SSH）：`cargo test --manifest-path src-tauri/Cargo.toml remote_stdio`
//!    直接 spawn `src-tauri/target/release/digwriter-server.exe --stdio` 跑完整链路。
//! 2）SSH/SFTP 层：先起本机 ssh2 测试服务（`.tmp-build/ssh-server`，见 `ssh.rs` 注释），
//!    再 `DIGWRITER_SSH_TEST=1 cargo test --manifest-path src-tauri/Cargo.toml local_sftp_stack`。
//!    该测试服务只实现 SFTP 子系统、没有 exec，所以 `remote_connect` 的「上传并启动
//!    server」这一步无法在它上面跑；这一半需要真实 OpenSSH（本机 Windows OpenSSH
//!    Server 或 Linux 主机），在应用里填 `127.0.0.1:22`（tester/密码）连接即可。

pub mod devices;
pub mod traces;
use remote_proto::{
    encode_line, Empty, ErrorKind, ExecParams, ExecResult, FsListParams, FsListResult,
    FsMkdirParams, FsReadParams, FsReadResult, FsRemoveParams, FsRenameParams, FsStatParams,
    FsStatResult, FsWriteParams, FsWriteResult, HelloParams, Message, Request, RequestId,
    RpcError, TermCloseParams, TermDataParams, TermExitParams, TermOpenParams, TermOpenResult,
    TermResizeParams, TermWriteParams, MAX_LINE_BYTES, METHOD_EXEC, METHOD_FS_LIST,
    METHOD_FS_MKDIR, METHOD_FS_READ, METHOD_FS_REMOVE, METHOD_FS_RENAME, METHOD_FS_STAT,
    METHOD_FS_WRITE, METHOD_SERVER_HELLO, METHOD_TERM_CLOSE, METHOD_TERM_OPEN,
    METHOD_TERM_RESIZE, METHOD_TERM_WRITE, NOTIFICATION_TERM_DATA, NOTIFICATION_TERM_EXIT,
    PROTOCOL_VERSION,
};
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};

use crate::ssh::{self, ExecCapture, SshConnectRequest, SshState};

/// 与 `remote-server` 的包版本保持一致（设计契约 v1.29.0）。
///
/// 同时用于两处：远端安装目录 `~/.digwriter-server/<version>/`，以及 hello 的
/// `version` 校验。发布时随 `remote-server/Cargo.toml` 一起改。
pub(crate) const SERVER_VERSION: &str = "1.29.0";

/// 普通 `fs.*` 请求超时。
const RPC_TIMEOUT_SECS: u64 = 60;
/// `exec` 请求超时：server 侧同步执行且无超时（会阻塞后续请求），客户端必须自己兜住。
const EXEC_TIMEOUT_SECS: u64 = 30;
/// 等待 `server/hello` 首行的超时。
const HELLO_TIMEOUT_SECS: u64 = 30;

/// `remote-status` 事件名（设计契约 §4）。
const EVENT_REMOTE_STATUS: &str = "remote-status";
/// `remote-term` 事件名（设计契约 §4）。
pub(crate) const EVENT_REMOTE_TERM: &str = "remote-term";
/// 端口转发的单次读写缓冲。
const FORWARD_BUF_BYTES: usize = 32 * 1024;

// ---------------------------------------------------------------------------
// 终端事件（server 通知 → Tauri 事件的归一化形态）
// ---------------------------------------------------------------------------

/// 终端事件种类。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TermEventKind {
    Data,
    Exit,
}

/// 一条终端事件；`data` 是 base64（原样透传，不解码），`code` 只用于 exit。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct TermEvent {
    pub term_id: String,
    pub kind: TermEventKind,
    pub data: Option<String>,
    pub code: Option<i32>,
}

/// 终端事件出口：生产环境发 `remote-term` 事件，测试里可以换成 channel。
pub(crate) type TermSink = Arc<dyn Fn(TermEvent) -> Option<Arc<crate::term_flow::Stream>> + Send + Sync>;

// ---------------------------------------------------------------------------
// 纯函数：平台探测 / 路径 / 启动命令 / hello 校验 / 错误映射
// ---------------------------------------------------------------------------

/// 远端平台信息；只有 windows/x86_64 与 linux/x86_64 受支持（设计契约 §5.2）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PlatformInfo {
    pub platform: String,
    pub arch: String,
}

/// 合并一次 exec 采集的 stdout+stderr（大小写不敏感匹配用）。
fn capture_text(capture: &ExecCapture) -> String {
    format!("{}\n{}", capture.stdout, capture.stderr).to_lowercase()
}

/// 按 `cmd /c ver`（Windows）与 `uname -s -m`（Unix）的探测结果判定远端平台。
///
/// 规则见设计契约 §5.2：`cmd /c ver` 成功且输出含 `Windows` → windows/x86_64；
/// 否则看 `uname -s -m`：`Linux` + `x86_64` → linux/x86_64；其它平台明确报「暂不支持」。
pub(crate) fn detect_platform(
    windows_probe: Option<&ExecCapture>,
    uname_probe: Option<&ExecCapture>,
) -> Result<PlatformInfo, String> {
    if let Some(capture) = windows_probe {
        if capture.code == 0 && capture_text(capture).contains("windows") {
            return Ok(PlatformInfo {
                platform: "windows".to_string(),
                arch: "x86_64".to_string(),
            });
        }
    }

    if let Some(capture) = uname_probe {
        if capture.code == 0 {
            let text = capture.stdout.trim();
            let mut parts = text.split_whitespace();
            let system = parts.next().unwrap_or("");
            let machine = parts.next().unwrap_or("");
            let system_lower = system.to_lowercase();
            let machine_lower = machine.to_lowercase();
            if system_lower == "linux" {
                if matches!(machine_lower.as_str(), "x86_64" | "amd64") {
                    return Ok(PlatformInfo {
                        platform: "linux".to_string(),
                        arch: "x86_64".to_string(),
                    });
                }
                return Err(format!(
                    "暂不支持该 CPU 架构：{machine}（只提供 Windows x64 与 Linux x64 的 server）"
                ));
            }
            if system_lower == "darwin" {
                return Err("暂不支持 macOS 远端（只提供 Windows x64 与 Linux x64 的 server）"
                    .to_string());
            }
            return Err(format!(
                "暂不支持该远端平台：{system} {machine}（只提供 Windows x64 与 Linux x64 的 server）"
            ));
        }
    }

    let mut detail = Vec::new();
    if let Some(capture) = windows_probe {
        detail.push(format!(
            "`cmd /c ver` 退出码 {}：{}",
            capture.code,
            first_line(&capture.stderr, &capture.stdout)
        ));
    }
    if let Some(capture) = uname_probe {
        detail.push(format!(
            "`uname -s -m` 退出码 {}：{}",
            capture.code,
            first_line(&capture.stderr, &capture.stdout)
        ));
    }
    Err(format!(
        "无法探测远端平台（{}）",
        if detail.is_empty() {
            "两条探测命令都没有返回".to_string()
        } else {
            detail.join("；")
        }
    ))
}

/// 取 stderr（没有则 stdout）的第一行，供错误信息使用。
fn first_line(stderr: &str, stdout: &str) -> String {
    let text = if stderr.trim().is_empty() {
        stdout
    } else {
        stderr
    };
    let line = text.lines().next().unwrap_or("").trim();
    if line.is_empty() {
        "无输出".to_string()
    } else if line.chars().count() > 200 {
        let clipped: String = line.chars().take(200).collect();
        format!("{clipped}…")
    } else {
        line.to_string()
    }
}

/// 平台 → 随安装包分发的 server 二进制名（设计契约 §8）。
pub(crate) fn server_binary_name(platform: &str) -> Result<&'static str, String> {
    match platform {
        "windows" => Ok("digwriter-server-windows-x64.exe"),
        "linux" => Ok("digwriter-server-linux-x64"),
        other => Err(format!("暂不支持的远端平台：{other}")),
    }
}

/// 远端路径拼接：`home` 去掉尾部分隔符后与各段用 `/` 连接。
///
/// 远端路径必须是绝对路径（协议要求）；Windows 远端（`C:/Users/u`）同样用 `/`，
/// OpenSSH 与 `CreateProcess` 都接受正斜杠。
pub(crate) fn remote_join(home: &str, parts: &[&str]) -> String {
    let mut out = home.trim_end_matches(['/', '\\']).to_string();
    for part in parts {
        let part = part.trim_matches('/');
        if part.is_empty() {
            continue;
        }
        out.push('/');
        out.push_str(part);
    }
    if out.is_empty() {
        "/".to_string()
    } else {
        out
    }
}

/// 远端 server 安装目录：`~/.digwriter-server/<version>/`（设计契约 §5.3）。
pub(crate) fn server_install_dir(home: &str, version: &str) -> String {
    remote_join(home, &[".digwriter-server", version])
}

/// 远端 server 可执行文件路径。
pub(crate) fn server_remote_path(home: &str, platform: &str) -> Result<String, String> {
    let name = server_binary_name(platform)?;
    Ok(remote_join(
        home,
        &[".digwriter-server", SERVER_VERSION, name],
    ))
}

/// 启动 server 的命令行（设计契约 §5.4）：`"<path>" --stdio`。
///
/// 路径只由远端 home 与固定片段拼成，不含用户输入；这里再拒绝引号以防注入。
pub(crate) fn server_start_command(
    remote_path: &str,
    display: Option<&str>,
) -> Result<String, String> {
    if remote_path.chars().any(|c| c.is_control() || matches!(c, '"' | '\x60' | '$' | '%')) {
        return Err("远端 server 路径包含非法字符，已取消启动".to_string());
    }
    match display {
        // 反向隧道给的 DISPLAY 只可能是 `localhost:<n>.0`；白名单校验防注入。
        Some(value) => {
            let legal = !value.is_empty()
                && value
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '-' | '_'));
            if !legal {
                return Err(format!("DISPLAY 取值非法：{value}"));
            }
            Ok(format!("/usr/bin/env DISPLAY='{value}' \"{remote_path}\" --stdio --x11-session"))
        }
        None => Ok(format!("\"{remote_path}\" --stdio")),
    }
}

/// 校验 hello（设计契约 §3/§5.5）：protocol 必须为 1，version 必须与本机一致。
pub(crate) fn validate_hello(hello: &HelloParams) -> Result<(), String> {
    if hello.protocol != PROTOCOL_VERSION {
        return Err(format!(
            "协议版本不匹配：远端 protocol={}，本机要求 protocol={}；请升级 DigWriter 或重新安装远端 server",
            hello.protocol, PROTOCOL_VERSION
        ));
    }
    if hello.version.trim() != SERVER_VERSION {
        return Err(format!(
            "远端 server 版本不匹配：远端 v{}，本机需要 v{}；请断开后重新连接以重新安装 server",
            hello.version, SERVER_VERSION
        ));
    }
    if hello.platform != "windows" && hello.platform != "linux" {
        return Err(format!("远端 server 平台不受支持：{}", hello.platform));
    }
    Ok(())
}

/// 把协议错误映射成可读的中文错误（设计契约 §3 错误码）。
pub(crate) fn map_rpc_error(error: &RpcError) -> String {
    let kind = error.kind();
    let prefix = match kind {
        ErrorKind::InvalidRequest => "远端拒绝了请求",
        ErrorKind::MethodNotFound => "远端 server 不支持该方法（版本可能过旧）",
        ErrorKind::InvalidParams => "参数错误",
        ErrorKind::Internal => "远端 server 内部错误",
        ErrorKind::Io => "远端 IO 操作失败",
        ErrorKind::NotFound => "远端文件或目录不存在",
        ErrorKind::TooLarge => "内容超出大小上限",
        ErrorKind::Unsupported => "远端不支持该操作",
        ErrorKind::Permission => "远端权限不足",
        ErrorKind::Conflict => "远端冲突",
        ErrorKind::Unknown => "远端错误",
    };
    let message = error.message.trim();
    let message = if message.is_empty() {
        kind.default_message()
    } else {
        message
    };
    match error.data.as_ref().and_then(|data| data.detail.as_deref()) {
        Some(detail) if !detail.trim().is_empty() => {
            format!("{prefix}：{message}（{}）", detail.trim())
        }
        _ => format!("{prefix}：{message}"),
    }
}

// ---------------------------------------------------------------------------
// NDJSON 行分帧
// ---------------------------------------------------------------------------

/// 把 exec 通道的字节流切成 NDJSON 行（单行 ≤ [`MAX_LINE_BYTES`]）。
///
/// 行超限即报错并让调用方关闭通道（流已失去同步，无法继续，见 remote-proto codec）。
#[derive(Debug)]
struct LineFramer {
    buffer: Vec<u8>,
    limit: usize,
}

impl Default for LineFramer {
    fn default() -> Self {
        Self {
            buffer: Vec::new(),
            limit: MAX_LINE_BYTES,
        }
    }
}

impl LineFramer {
    /// 追加一段字节，返回其中完整的行（已去掉 `\n` 与结尾 `\r`）。
    fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>, String> {
        let mut lines = Vec::new();
        let mut start = 0usize;
        while let Some(offset) = chunk[start..].iter().position(|byte| *byte == b'\n') {
            let end = start + offset;
            self.buffer.extend_from_slice(&chunk[start..end]);
            if self.buffer.len() > self.limit {
                return Err(format!(
                    "远端协议行超过上限：已读 {} 字节，上限 {} 字节",
                    self.buffer.len(),
                    self.limit
                ));
            }
            let mut line = std::mem::take(&mut self.buffer);
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            lines.push(String::from_utf8_lossy(&line).to_string());
            start = end + 1;
        }
        self.buffer.extend_from_slice(&chunk[start..]);
        if self.buffer.len() > self.limit {
            return Err(format!(
                "远端协议行超过上限：已读 {} 字节，上限 {} 字节",
                self.buffer.len(),
                self.limit
            ));
        }
        Ok(lines)
    }

    /// 通道结束时残留的一行（没有换行结尾）。
    fn finish(&mut self) -> Option<String> {
        if self.buffer.is_empty() {
            return None;
        }
        let mut line = std::mem::take(&mut self.buffer);
        if line.last() == Some(&b'\r') {
            line.pop();
        }
        Some(String::from_utf8_lossy(&line).to_string())
    }
}

// ---------------------------------------------------------------------------
// RPC 客户端
// ---------------------------------------------------------------------------

/// 发给传输层写任务的内容。
enum Outgoing {
    /// 一整行 NDJSON（含结尾 `\n`）。
    Line(Vec<u8>),
    /// 停止写出并关闭通道。
    Close,
}

/// 一条 exec 通道上的 NDJSON JSON-RPC 客户端。
///
/// - 请求 id 由 [`AtomicU64`] 递增生成（请求可并发，`pending` 用互斥表登记）；
/// - 每个请求自带超时；超时后撤销登记，迟到的响应按未知 id 丢弃；
/// - 通道关闭（server 退出 / SSH 断开）时失败掉全部未完成请求。
struct RpcClient {
    outgoing: mpsc::UnboundedSender<Outgoing>,
    pending: Mutex<HashMap<String, oneshot::Sender<Result<Value, RpcError>>>>,
    hello: Mutex<Option<oneshot::Sender<Result<HelloParams, String>>>>,
    /// 终端事件出口（生产环境发 `remote-term`；测试可换成 channel）。
    term_sink: Mutex<Option<TermSink>>,
    next_id: AtomicU64,
    closed: AtomicBool,
}

impl RpcClient {
    fn new() -> (Arc<Self>, mpsc::UnboundedReceiver<Outgoing>) {
        let (outgoing, receiver) = mpsc::unbounded_channel();
        (
            Arc::new(Self {
                outgoing,
                pending: Mutex::new(HashMap::new()),
                hello: Mutex::new(None),
                term_sink: Mutex::new(None),
                next_id: AtomicU64::new(1),
                closed: AtomicBool::new(false),
            }),
            receiver,
        )
    }

    fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst)
    }

    /// 注册终端事件出口（必须在启动读取任务之前调用，否则首批 term/data 会丢）。
    fn set_term_sink(&self, sink: TermSink) {
        if let Ok(mut slot) = self.term_sink.lock() {
            *slot = Some(sink);
        }
    }

    /// 把一条终端事件交给出口；没有出口时丢弃（stdio 测试之外的场景都会有）。
    fn deliver_term(&self, event: TermEvent) -> Option<Arc<crate::term_flow::Stream>> {
        let sink = self
            .term_sink
            .lock()
            .ok()
            .and_then(|slot| slot.as_ref().cloned());
        sink.and_then(|emit| emit(event))
    }

    /// 在启动读取任务之前登记 hello 等待者（避免首行到达时没有接收方）。
    fn arm_hello(&self) -> oneshot::Receiver<Result<HelloParams, String>> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut slot) = self.hello.lock() {
            *slot = Some(tx);
        }
        rx
    }

    /// 等待 server 启动后首行的 hello（已校验 protocol/version）。
    async fn wait_hello(
        &self,
        receiver: oneshot::Receiver<Result<HelloParams, String>>,
    ) -> Result<HelloParams, String> {
        match tokio::time::timeout(Duration::from_secs(HELLO_TIMEOUT_SECS), receiver).await {
            Err(_) => Err(format!(
                "等待远端 server 就绪超时（{HELLO_TIMEOUT_SECS}s）：未收到 server/hello"
            )),
            Ok(Err(_)) => Err("远端 server 通道在握手前关闭".to_string()),
            Ok(Ok(result)) => result,
        }
    }

    /// 发一个请求并等待结果（`Value` 形态）。
    async fn request_value(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        if self.is_closed() {
            return Err("远端 server 通道已关闭，请重新连接".to_string());
        }
        let id = format!("r{}", self.next_id.fetch_add(1, Ordering::SeqCst));
        let line = build_request_line(&id, method, params)?;
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = self
                .pending
                .lock()
                .map_err(|_| "远端请求状态锁不可用".to_string())?;
            pending.insert(id.clone(), tx);
        }
        if self.outgoing.send(Outgoing::Line(line)).is_err() {
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(&id);
            }
            return Err("远端 server 通道已关闭，请重新连接".to_string());
        }
        let result = tokio::time::timeout(timeout, rx).await;
        match result {
            Err(_) => {
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&id);
                }
                Err(format!(
                    "远端请求超时（{}s）：{method}",
                    timeout.as_secs()
                ))
            }
            Ok(Err(_)) => Err("远端 server 通道已关闭，请重新连接".to_string()),
            Ok(Ok(Ok(value))) => Ok(value),
            Ok(Ok(Err(error))) => Err(map_rpc_error(&error)),
        }
    }

    /// 发一个请求并把结果反序列化成具体类型。
    async fn request<T: serde::de::DeserializeOwned>(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<T, String> {
        let value = self.request_value(method, params, timeout).await?;
        serde_json::from_value(value)
            .map_err(|err| format!("远端返回的数据无法解析（{method}）：{err}"))
    }

    /// 处理通道上到来的一行（响应 / 错误 / 通知）。
    fn dispatch_line(&self, line: &str) -> Option<Arc<crate::term_flow::Stream>> {
        let line = line.trim();
        if line.is_empty() {
            return None;
        }
        let value: Value = match serde_json::from_str(line) {
            Ok(value) => value,
            Err(err) => {
                crate::log_line(&format!("remote: 无法解析的协议行（{err}）"));
                return None;
            }
        };
        let message = match Message::from_value(value) {
            Ok(message) => message,
            Err(err) => {
                crate::log_line(&format!("remote: 非法的协议消息（{err}）"));
                return None;
            }
        };
        match message {
            Message::Response(response) => {
                self.resolve(response.id.as_string(), Ok(response.result));
            }
            Message::Error(error) => {
                self.resolve(error.id.as_string(), Err(error.error));
            }
            Message::Notification(notification) => {
                if notification.method == METHOD_SERVER_HELLO {
                    let parsed: Result<HelloParams, String> = notification
                        .params_as::<HelloParams>()
                        .map_err(|err| format!("server/hello 参数无法解析：{err}"))
                        .and_then(|hello| {
                            validate_hello(&hello)?;
                            Ok(hello)
                        });
                    if let Ok(mut slot) = self.hello.lock() {
                        if let Some(tx) = slot.take() {
                            let _ = tx.send(parsed);
                        }
                    }
                } else if notification.method == NOTIFICATION_TERM_DATA {
                    // data 原样是 base64：不解码、不过滤（含 ESC[6n 等控制序列）。
                    match notification.params_as::<TermDataParams>() {
                        Ok(params) => return self.deliver_term(TermEvent {
                            term_id: params.term_id,
                            kind: TermEventKind::Data,
                            data: Some(params.data),
                            code: None,
                        }),
                        Err(err) => crate::log_line(&format!("remote: term/data 参数无效：{err}")),
                    }
                } else if notification.method == NOTIFICATION_TERM_EXIT {
                    match notification.params_as::<TermExitParams>() {
                        Ok(params) => return self.deliver_term(TermEvent {
                            term_id: params.term_id,
                            kind: TermEventKind::Exit,
                            data: None,
                            code: Some(params.code),
                        }),
                        Err(err) => crate::log_line(&format!("remote: term/exit 参数无效：{err}")),
                    }
                }
            }
            Message::Request(_) => {
                crate::log_line("remote: 忽略来自远端的请求消息");
            }
        }
        None
    }

    fn resolve(&self, id: String, result: Result<Value, RpcError>) {
        let sender = match self.pending.lock() {
            Ok(mut pending) => pending.remove(&id),
            Err(_) => None,
        };
        if let Some(sender) = sender {
            let _ = sender.send(result);
        }
    }

    /// 失败掉全部未完成请求（通道关闭或主动断开时调用）。
    fn fail_all(&self, reason: &str) {
        self.closed.store(true, Ordering::SeqCst);
        let drained: Vec<_> = match self.pending.lock() {
            Ok(mut pending) => pending.drain().map(|(_, tx)| tx).collect(),
            Err(_) => Vec::new(),
        };
        for sender in drained {
            let _ = sender.send(Err(RpcError::io(reason)));
        }
        if let Ok(mut slot) = self.hello.lock() {
            if let Some(tx) = slot.take() {
                let _ = tx.send(Err(reason.to_string()));
            }
        }
    }

    /// 请求写任务停止（通道关闭）。
    fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        let _ = self.outgoing.send(Outgoing::Close);
    }
}

/// 拼一条请求行（不含 `\n` 之外的任何加工）；抽出来便于单测命令拼装。
fn build_request_line(id: &str, method: &str, params: Value) -> Result<Vec<u8>, String> {
    let request = Request::new(RequestId::Str(id.to_string()), method.to_string(), params)
        .map_err(|err| format!("请求序列化失败：{err}"))?;
    let mut line = encode_line(&request).map_err(|err| format!("请求编码失败：{err}"))?;
    if !line.ends_with('\n') {
        line.push('\n');
    }
    Ok(line.into_bytes())
}

/// 一条通道的读写任务句柄（断开时 abort）。
struct RemoteIo {
    reader: tokio::task::JoinHandle<()>,
    writer: tokio::task::JoinHandle<()>,
}

impl RemoteIo {
    // An orderly close first stops the writer, then drains the peer's final
    // reply. Never hold the session's std::sync::Mutex across an await.
    async fn finish(mut self, limit: Duration) -> Result<(), &'static str> {
        let mut phase="writer stop";
        let result=tokio::time::timeout(limit,async {
            (&mut self.writer).await.map_err(|_|"writer failed")?;
            phase="reader stop";
            (&mut self.reader).await.map_err(|_|"reader failed")
        }).await;
        match result {
            Ok(Ok(()))=>Ok(()),
            other=>{
                self.abort();
                other.unwrap_or(Err(phase))
            }
        }
    }

    fn abort(self) {
        self.reader.abort();
        self.writer.abort();
    }
}

/// 在 SSH exec 通道上启动 NDJSON 读写任务。
///
/// 读任务按 [`LineFramer`] 切行并交给 [`RpcClient::dispatch_line`]；stderr 只做有界
/// 记账（server 的日志走 stderr），通道结束/协议出错时失败全部未完成请求，并回调
/// `on_close`（用于清理会话状态与发送 `remote-status`）。
fn spawn_channel_io(
    channel: russh::Channel<russh::client::Msg>,
    client: Arc<RpcClient>,
    mut outgoing: mpsc::UnboundedReceiver<Outgoing>,
    _session_label: String,
    on_close: Arc<dyn Fn(String) + Send + Sync>,
) -> RemoteIo {
    let (mut read_half, write_half) = channel.split();

    let writer = tokio::spawn(async move {
        while let Some(item) = outgoing.recv().await {
            match item {
                Outgoing::Line(bytes) => {
                    if let Err(err) = write_half.data_bytes(bytes).await {
                        crate::log_line(&format!("remote: 写入远端失败：{err}"));
                        break;
                    }
                }
                Outgoing::Close => break,
            }
        }
        // A full channel close here can discard SSH's remote EOF/status.
        // The server shuts down when stdin ends and then closes its side.
        if write_half.eof().await.is_err() {
            let _ = write_half.close().await;
        }
    });

    let reader = tokio::spawn(async move {
        let mut framer = LineFramer::default();
        let mut reason = "远端 server 通道已关闭，请重新连接".to_string();
        let mut stderr_bytes = 0usize;
        let mut after_eof = None;
        loop {
            // Permit a final exit status after end of output. Keep a bounded
            // shutdown if a peer sends EOF but never closes its channel.
            let event = match after_eof {
                None => read_half.wait().await,
                Some(end) => tokio::time::timeout_at(end,read_half.wait()).await.unwrap_or(None),
            };
            match event {
                None => break,
                Some(russh::ChannelMsg::Data { data }) => match framer.push(&data) {
                    Ok(lines) => {
                        for line in lines {
                            if let Some(stream) = client.dispatch_line(&line) {
                                stream.capacity().await;
                            }
                        }
                    }
                    Err(err) => {
                        reason = format!("远端协议异常：{err}");
                        break;
                    }
                },
                Some(russh::ChannelMsg::ExtendedData { data, .. }) => {
                    // Keep draining the SSH window. Do not write server logs,
                    // home paths, shell output or device names to local logs.
                    stderr_bytes = stderr_bytes.saturating_add(data.len());
                }
                Some(russh::ChannelMsg::ExitStatus { exit_status }) => {
                    reason = format!("远端 server 已退出（code {exit_status}）");
                }
                Some(russh::ChannelMsg::Eof) => {
                    after_eof.get_or_insert_with(||tokio::time::Instant::now()+Duration::from_secs(2));
                }
                Some(russh::ChannelMsg::Close) => break,
                Some(_) => {}
            }
        }
        if let Some(tail) = framer.finish() {
            client.dispatch_line(&tail);
        }
        if stderr_bytes != 0 {
            crate::log_line(&format!("remote: 标准错误输出共 {stderr_bytes} 字节"));
        }
        client.fail_all(&reason);
        on_close(reason);
    });

    RemoteIo { reader, writer }
}

// ---------------------------------------------------------------------------
// 会话状态
// ---------------------------------------------------------------------------

/// 一条端口转发规则（本地监听 → 远端 host:port）。
struct ForwardRule {
    rule_id: String,
    local_port: u16,
    remote_host: String,
    remote_port: u16,
    /// 置 `true` 让接受循环与在途连接退出（drop 时接收端也会收到 Err）。
    stop: tokio::sync::watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

/// 一条已建立的 Remote-SSH 会话。
struct RemoteSession {
    session_id: String,
    trace_peer: String,
    /// 路径解析基准（来自 SFTP `canonicalize(".")`，与 `ssh_*` 命令一致）。
    home: String,
    server: HelloParams,
    rpc: Arc<RpcClient>,
    /// 同一条 SSH 连接（端口转发用它开 direct-tcpip 通道）。
    conn: Arc<ssh::SshConn>,
    /// 本会话已打开的终端 id（服务端分配；断开时清空）。
    terms: Arc<Mutex<HashSet<String>>>,
    /// 本会话的端口转发规则（断开时全部停止并释放本地端口）。
    forwards: Mutex<HashMap<String, ForwardRule>>,
    app: AppHandle,
    io: Mutex<Option<RemoteIo>>,
    closed: AtomicBool,
}

impl RemoteSession {
    fn rpc(&self) -> &Arc<RpcClient> {
        &self.rpc
    }

    /// 关闭会话：失败未完成请求、停掉通道与端口转发、清空终端登记、发一次
    /// `remote-status: disconnected`。
    ///
    /// 幂等——重复调用（用户断开 + 通道 EOF 回调）只生效一次。
    fn shutdown(&self, reason: &str) {
        if self.closed.swap(true, Ordering::SeqCst) {
            return;
        }
        self.rpc.fail_all(reason);
        if let Ok(mut slot) = self.io.lock() {
            if let Some(io) = slot.take() {
                io.abort();
            }
        }
        // 端口转发：先让接受循环与在途连接退出，再释放本地监听端口。
        if let Ok(mut forwards) = self.forwards.lock() {
            for (_, rule) in forwards.drain() {
                let _ = rule.stop.send(true);
                rule.task.abort();
            }
        }
        if let Some(streams) = self.app.try_state::<crate::term_flow::Streams>() {
            streams.clear(&self.session_id, None);
        }
        // 终端随 server 进程（通道）一起消失；这里只清本地登记，避免泄漏。
        if let Ok(mut terms) = self.terms.lock() {
            terms.clear();
        }
        emit_status(
            &self.app,
            RemoteStatusEvent {
                session_id: self.session_id.clone(),
                state: "disconnected",
                reason: Some(reason.to_string()),
            },
        );
    }
}

/// Remote-SSH 会话表（`Tauri` managed state）。
#[derive(Default)]
pub struct RemoteState {
    sessions: Mutex<HashMap<String, Arc<RemoteSession>>>,
}

impl RemoteState {
    fn insert(&self, session: Arc<RemoteSession>) -> Result<(), String> {
        self.sessions
            .lock()
            .map_err(|_| "Remote-SSH 状态锁不可用".to_string())?
            .insert(session.session_id.clone(), session);
        Ok(())
    }

    fn remove(&self, session_id: &str) -> Option<Arc<RemoteSession>> {
        self.sessions
            .lock()
            .ok()
            .and_then(|mut sessions| sessions.remove(session_id))
    }

    fn get(&self, session_id: &str) -> Result<Arc<RemoteSession>, String> {
        self.sessions
            .lock()
            .map_err(|_| "Remote-SSH 状态锁不可用".to_string())?
            .get(session_id)
            .cloned()
            .ok_or_else(|| "远程连接已断开，请重新连接".to_string())
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RemoteStatusEvent {
    session_id: String,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

pub(crate) fn watch_sftp(app:AppHandle,session_id:String,closed:Arc<tokio::sync::Notify>) {
    tauri::async_runtime::spawn(async move {
        closed.notified().await;
        app.state::<crate::term_flow::Streams>().clear(&session_id,None);
        let ssh=app.state::<SshState>();
        // An explicit disconnect removes its handle before signalling.
        if ssh::conn_for(&ssh,&session_id).await.is_ok() {
            emit_status(&app,RemoteStatusEvent{
                session_id:session_id.clone(),state:"disconnected",reason:Some("SSH 连接已关闭".into()),
            });
            ssh::disconnect_session(&ssh,&session_id).await;
        }
    });
}

fn emit_status(app: &AppHandle, event: RemoteStatusEvent) {
    if let Err(err) = app.emit(EVENT_REMOTE_STATUS, event) {
        crate::log_line(&format!("remote: 发送 {EVENT_REMOTE_STATUS} 事件失败：{err}"));
    }
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

/// `remote_connect` 的返回（设计契约 §4）。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteConnectResult {
    pub fallback_reason: Option<String>,
    pub host_key_new: bool,
    pub credential_warning: Option<String>,
    pub session_id: String,
    pub home: String,
    pub server_version: String,
    pub platform: String,
    pub arch: String,
    pub host_fingerprint: String,
    /// X11 转发状态：ok / denied / off / error（前端据此提示「远端 DISPLAY 是否可用」）
    pub x11: ssh::X11ForwardInfo,
}

/// bootstrap 阶段产出的东西。
struct Bootstrap {
    rpc: Arc<RpcClient>,
    io: RemoteIo,
    server: HelloParams,
    #[cfg(test)]
    binary_path: String,
    x11: ssh::X11ForwardInfo,
}

/// 本机可用的 server 二进制候选：安装包资源目录优先，其次开发目录与构建产物。
///
/// `app` 为 `None` 时只查开发目录与构建产物（E2E 测试就是这么用的）。
fn local_server_candidates(
    app: Option<&AppHandle>,
    platform: &str,
) -> Result<Vec<PathBuf>, String> {
    let name = server_binary_name(platform)?;
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(app) = app {
        if let Ok(dir) = app.path().resource_dir() {
            candidates.push(dir.join("digwriter-server").join(name));
            candidates.push(dir.join("resources").join("digwriter-server").join(name));
        }
    }
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    candidates.push(manifest.join("resources").join("digwriter-server").join(name));
    if platform == "windows" {
        candidates.push(
            manifest
                .join("target")
                .join("release")
                .join("digwriter-server.exe"),
        );
    } else {
        candidates.push(
            manifest
                .join("target")
                .join("x86_64-unknown-linux-musl")
                .join("release")
                .join("digwriter-server"),
        );
        candidates.push(
            manifest
                .join("target")
                .join("release")
                .join("digwriter-server"),
        );
    }
    Ok(candidates)
}

/// 选一个存在的 server 二进制；都不存在时给出可读错误（含搜索路径）。
fn pick_local_server(app: Option<&AppHandle>, platform: &str) -> Result<PathBuf, String> {
    let candidates = local_server_candidates(app, platform)?;
    for candidate in &candidates {
        if candidate.is_file() {
            return Ok(candidate.clone());
        }
    }
    let listed = candidates
        .iter()
        .map(|path| path.display().to_string())
        .collect::<Vec<_>>()
        .join("\n  ");
    Err(format!(
        "本机缺少远端 server 二进制（{}），请确认安装包完整。已查找：\n  {listed}",
        server_binary_name(platform)?
    ))
}

/// 平台探测：先 `cmd /c ver`，再 `uname -s -m`。
async fn probe_platform(conn: &ssh::SshConn) -> Result<PlatformInfo, String> {
    let windows = conn.exec_capture("cmd /c ver").await.ok();
    if let Some(capture) = windows.as_ref() {
        if capture.code == 0 && capture_text(capture).contains("windows") {
            return detect_platform(windows.as_ref(), None);
        }
    }
    let uname = conn.exec_capture("uname -s -m").await.ok();
    detect_platform(windows.as_ref(), uname.as_ref())
}

fn temporary_cleanup(generated_path: &str) -> String {
    let folder = generated_path.trim_end_matches("/digwriter-server");
    format!("rm -f -- {generated_path} && rmdir -- {folder}")
}

/// 上传并启动远端 server，校验 hello，返回可用的 RPC 客户端。
async fn bootstrap(
    app: Option<&AppHandle>,
    conn: &ssh::SshConn,
    home: &str,
    session_label: String,
    term_sink: Option<TermSink>,
    on_close: Arc<dyn Fn(String) + Send + Sync>,
    x11_tunnel_port: Option<u32>,
    x11_forward: bool,
    temporary: bool,
) -> Result<Bootstrap, String> {
    let platform = probe_platform(conn).await?;

    let local = pick_local_server(app, &platform.platform)?;
    let bytes = tokio::fs::read(&local)
        .await
        .map_err(|err| format!("读取本机 server 二进制失败（{}）：{err}", local.display()))?;

    let remote_path = if temporary {
        if platform.platform!="linux" {return Err("临时工作区服务需要 Linux，已保留 SFTP".into())}
        let dir=format!("/tmp/digwriter-agent-{}",uuid::Uuid::new_v4().simple());
        let create=conn.exec_capture(&format!("umask 077; mkdir -m 700 -- {dir}")).await?;
        if create.code!=0{return Err("无法创建临时工作区服务目录".into())}
        format!("{dir}/digwriter-server")
    }else{
        let install_dir = server_install_dir(home, SERVER_VERSION);
        let base_dir = remote_join(home, &[".digwriter-server"]);
        conn.ensure_dir(&base_dir).await?;
        conn.ensure_dir(&install_dir).await?;
        server_remote_path(home, &platform.platform)?
    };
    server_start_command(&remote_path, None)?;
    if let Err(e)=conn.write_bytes(&remote_path,&bytes).await{
        if temporary {let _=conn.exec_capture(&temporary_cleanup(&remote_path)).await;}
        return Err(e)
    }
    if platform.platform != "windows" {
        // 设计契约 §5.3：Unix 置 0o755；SFTP 不支持时回退 exec chmod。
        if conn.set_permissions(&remote_path, if temporary{0o700}else{0o755}).await.is_err() {
            let command = format!("chmod +x \"{remote_path}\"");
            let capture = conn.exec_capture(&command).await?;
            if capture.code != 0 {
                if temporary {let _=conn.exec_capture(&temporary_cleanup(&remote_path)).await;}
                return Err(format!(
                    "远端 server 无法设为可执行（chmod 退出码 {}）：{}",
                    capture.code,
                    first_line(&capture.stderr, &capture.stdout)
                ));
            }
        }
    }

    // 隧道在跑时直接给 server 进程注入 DISPLAY，PTY 子进程全部继承；
    // 未建隧道时留空，退回 sshd 的 x11-req（由 sshd 注入 DISPLAY）。
    // Windows 远端没有 `env` 命令也没有 X11，跳过注入。
    let tunnel_display = x11_tunnel_port
        .filter(|_| platform.platform != "windows")
        .map(|port| {
            format!(
                "localhost:{}.0",
                port.saturating_sub(crate::xserver::X_PORT as u32)
            )
        });
    // Open the private executable first and unlink the directory before
    // starting the RPC loop. No service binary is left behind on disconnect.
    let command = if temporary {
        let run=server_start_command("/proc/self/fd/9",tunnel_display.as_deref())?;
        format!("exec 9< {remote_path} && {} && exec {run}",temporary_cleanup(&remote_path))
    }else{server_start_command(&remote_path, tunnel_display.as_deref())?};
    // 两套机制并存只会让 DISPLAY 出现两个候选值，所以隧道成功就不再发 x11-req。
    let (channel, x11) = conn
        .open_exec_channel_x11(&command, x11_forward && tunnel_display.is_none())
        .await?;
    if tunnel_display.is_some() {
        let grant = conn.display_grant()?;
        tokio::time::timeout(Duration::from_secs(5),
            channel.data_bytes(grant.session_key().to_vec()))
            .await.map_err(|_|"等待 X11 授权超时")?
            .map_err(|_|"无法发送本次 X11 会话授权")?;
    }
    let x11 = match (&tunnel_display, x11_tunnel_port) {
        (Some(display), Some(port)) => ssh::X11ForwardInfo::tunnel(display, port),
        _ => x11,
    };
    if x11.state != "ok" {
        crate::log_line(&format!(
            "remote: X11 未启用（{}）：{}",
            x11.state, x11.detail
        ));
    }

    let (client, outgoing) = RpcClient::new();
    if let Some(sink) = term_sink {
        client.set_term_sink(sink);
    }
    let hello_rx = client.arm_hello();
    let io = spawn_channel_io(
        channel,
        client.clone(),
        outgoing,
        session_label,
        on_close.clone(),
    );

    let hello = match client.wait_hello(hello_rx).await {
        Ok(hello) => hello,
        Err(err) => {
            io.abort();
            return Err(format!("远端 server 握手失败：{err}"));
        }
    };
    crate::log_line(&format!(
        "remote: server hello version={} platform={}/{}",
        hello.version, hello.platform, hello.arch
    ));

    Ok(Bootstrap {
        rpc: client,
        io,
        server: hello,
        #[cfg(test)]
        binary_path: remote_path,
        x11,
    })
}

// ---------------------------------------------------------------------------
// Tauri 命令
// ---------------------------------------------------------------------------

/// 终端 GUI（Vivado 等）依赖远端 DISPLAY：连接前确保内置 X Server 在监听。
/// 按需启动：应用启动时不拉起 X Server，在 Remote-SSH 连接前自动启动一次，
/// 端口冲突、复用残留 VcXsrv、GLX 回退都在 `xserver::start` 内处理。失败只记日志并按 off 继续连接。
fn ensure_x11_forward(app: &AppHandle) -> bool {
    match crate::xserver::ensure_running(app) {
        Ok(st) => {
            crate::log_line(&format!(
                "remote: 连接前确认 X Server（{}）{}",
                st.detail,
                if st.running { "，X11 转发已开启" } else { "，但端口未监听" }
            ));
            st.running
        }
        Err(err) => {
            crate::log_line(&format!("remote: 自动启动 X Server 失败，X11 关闭：{err}"));
            false
        }
    }
}

/// 建立 Remote-SSH 会话：复用既有 SSH 认证与 host key 校验，随后自动安装/启动远端
/// `digwriter-server` 并校验 hello。
#[tauri::command]
pub async fn remote_connect(
    app: AppHandle,
    ssh_state: State<'_, SshState>,
    remote_state: State<'_, RemoteState>,
    request: SshConnectRequest,
) -> Result<RemoteConnectResult, String> {
    let established = ssh::establish(&ssh_state, &request).await?;
    let session_id = established.session_id.clone();

    let conn = match ssh::conn_for(&ssh_state, &session_id).await {
        Ok(conn) => conn,
        Err(err) => {
            ssh::disconnect_session(&ssh_state, &session_id).await;
            return Err(err);
        }
    };

    let close_app = app.clone();
    let close_session_id = session_id.clone();
    let on_close: Arc<dyn Fn(String) + Send + Sync> = Arc::new(move |reason: String| {
        let Some(remote) = close_app.try_state::<RemoteState>() else {
            return;
        };
        if let Some(session) = remote.remove(&close_session_id) {
            session.shutdown(&reason);
            let app=close_app.clone();
            let id=close_session_id.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(state)=app.try_state::<SshState>() {
                    ssh::disconnect_session(&state, &id).await;
                }
            });
        }
    });

    // 终端通知出口：转成 remote-term 事件；term/exit 顺手把 id 从登记表摘掉。
    let terms: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let sink_terms = terms.clone();
    let sink_app = app.clone();
    let sink_session = session_id.clone();
    let term_sink: TermSink = Arc::new(move |event: TermEvent| {
        if event.kind == TermEventKind::Exit {
            if let Ok(mut set) = sink_terms.lock() {
                set.remove(&event.term_id);
            }
        }
        crate::term_flow::deliver(&sink_app, &sink_session, event.term_id, event.data, event.code)
    });

    // Reuse the authenticated SFTP session on a bootstrap failure. Never
    // try the password a second time or change transports after a trust error.
    let fallback=|reason:String|{
        watch_sftp(app.clone(),session_id.clone(),conn.closed());
        RemoteConnectResult {
        session_id:session_id.clone(),
        home:established.home.clone(),
        server_version:String::new(),platform:String::new(),arch:String::new(),
        host_fingerprint:established.host_fingerprint.clone(),host_key_new:established.host_key_new,
        credential_warning:established.credential_warning.clone(),
        fallback_reason:Some(reason),
        x11:ssh::X11ForwardInfo::off("仅 SFTP"),
    }};
    if request.policy.sftp_only {
        return Ok(fallback(String::new()));
    }
    let x11_forward = if request.policy.x11 {
        let host=app.clone();
        tauri::async_runtime::spawn_blocking(move||ensure_x11_forward(&host)).await.unwrap_or(false)
    } else {false};
    let x11_forward=if x11_forward {
        let port=crate::xserver::local_port();
        match app.state::<crate::xserver::XServerState>().grant(port) {
            Ok(grant)=>{conn.allow_display(port,grant);true}
            Err(_) => {crate::log_line("remote: 本次 X11 授权准备失败");false}
        }
    } else {false};
    // 优先走反向隧道：远端 `127.0.0.1:<port>` 直接连回本机 X Server，
    // 不再依赖 sshd 的 X11Forwarding/xauth/display 编号——用户侧只需要「连上就能开 GUI」。
    let x11_tunnel_port = if x11_forward {
        match conn.forward_x11_tunnel().await {
            Ok(port) => Some(port),
            Err(err) => {
                crate::log_line(&format!("remote: X11 反向隧道未建立，回退 sshd x11-req：{err}"));
                None
            }
        }
    } else {
        None
    };
    let boot = match bootstrap(
        Some(&app),
        &conn,
        &established.home,
        session_id.clone(),
        Some(term_sink),
        on_close,
        x11_tunnel_port,
        x11_forward,
        request.policy.temporary_server,
    )
    .await
    {
        Ok(boot) => boot,
        Err(err) => {
            conn.release_display().await;
            if conn.alive().await {
                return Ok(fallback(err));
            }
            ssh::disconnect_session(&ssh_state, &session_id).await;
            return Err(err);
        }
    };

    let session = Arc::new(RemoteSession {
        trace_peer:format!("{}\0{}\0{}\0{}",established.host_fingerprint,request.host,request.port,request.user),
        session_id: session_id.clone(),
        home: established.home.clone(),
        server: boot.server.clone(),
        rpc: boot.rpc.clone(),
        conn: conn.clone(),
        terms,
        forwards: Mutex::new(HashMap::new()),
        app: app.clone(),
        io: Mutex::new(Some(boot.io)),
        closed: AtomicBool::new(false),
    });
    if let Err(err) = remote_state.insert(session.clone()) {
        session.rpc().close();
        session.shutdown("内部状态错误");
        ssh::disconnect_session(&ssh_state, &session_id).await;
        return Err(err);
    }
    crate::log_line("remote: 工作区会话已建立");

    // 极端情况下通道可能在 insert 与返回之间就关了：此时按失败处理，别留死会话。
    if boot.rpc.is_closed() {
        remote_state.remove(&session_id);
        session.shutdown("远端 server 通道已关闭");
        ssh::disconnect_session(&ssh_state, &session_id).await;
        return Err("远端 server 已在握手后立即退出，请检查远端日志".to_string());
    }

    emit_status(
        &app,
        RemoteStatusEvent {
            session_id: session_id.clone(),
            state: "connected",
            reason: None,
        },
    );

    Ok(RemoteConnectResult {
        host_key_new:established.host_key_new,
        credential_warning:established.credential_warning,
        fallback_reason:None,
        session_id,
        home: established.home,
        server_version: session.server.version.clone(),
        platform: session.server.platform.clone(),
        arch: session.server.arch.clone(),
        host_fingerprint: established.host_fingerprint,
        x11: boot.x11.clone(),
    })
}

/// 断开 Remote-SSH 会话（幂等）：清理 RPC 通道、SSH 会话与状态。
#[tauri::command]
pub async fn remote_disconnect(
    ssh_state: State<'_, SshState>,
    remote_state: State<'_, RemoteState>,
    session_id: String,
) -> Result<(), String> {
    if let Some(session) = remote_state.remove(&session_id) {
        let io = session.io.lock().ok().and_then(|mut guard|guard.take());
        session.rpc().close();
        session.shutdown("用户断开连接");
        if let Some(io)=io {
            if let Err(phase)=io.finish(Duration::from_secs(3)).await {
                crate::log_line(&format!("remote: shutdown deadline ({phase})"));
            }
        }
        session.conn.release_display().await;
    }
    ssh::disconnect_session(&ssh_state, &session_id).await;
    Ok(())
}

async fn session_for(
    state: &RemoteState,
    session_id: &str,
) -> Result<Arc<RemoteSession>, String> {
    state.get(session_id)
}

fn fs_timeout() -> Duration {
    Duration::from_secs(RPC_TIMEOUT_SECS)
}

fn exec_timeout() -> Duration {
    Duration::from_secs(EXEC_TIMEOUT_SECS)
}

/// 把命令入参的路径按 home 解析成远端绝对路径（协议要求绝对路径）。
fn resolve_path(session: &RemoteSession, path: &str) -> String {
    ssh::remote_abs(path, &session.home)
}

#[tauri::command]
pub async fn remote_fs_list(
    state: State<'_, RemoteState>,
    session_id: String,
    path: String,
) -> Result<FsListResult, String> {
    let session = session_for(&state, &session_id).await?;
    let params = FsListParams {
        path: resolve_path(&session, &path),
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_FS_LIST, value, fs_timeout())
        .await
}

#[tauri::command]
pub async fn remote_fs_stat(
    state: State<'_, RemoteState>,
    session_id: String,
    path: String,
) -> Result<FsStatResult, String> {
    let session = session_for(&state, &session_id).await?;
    let params = FsStatParams {
        path: resolve_path(&session, &path),
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_FS_STAT, value, fs_timeout())
        .await
}

/// 读远端文件；`content` 为 base64（协议形态，前端自行按 UTF-8 解码）。
#[tauri::command]
pub async fn remote_fs_read(
    state: State<'_, RemoteState>,
    session_id: String,
    path: String,
) -> Result<FsReadResult, String> {
    let session = session_for(&state, &session_id).await?;
    let params = FsReadParams {
        path: resolve_path(&session, &path),
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_FS_READ, value, fs_timeout())
        .await
}

/// 写远端文件；`content` 为 base64。冲突（baseMtime/baseSize 不匹配且未 force）时
/// 返回 `conflict: true` 且不写盘（由 server 侧保证）。
#[tauri::command]
pub async fn remote_fs_write(
    state: State<'_, RemoteState>,
    session_id: String,
    path: String,
    content: String,
    base_mtime: Option<u64>,
    base_size: Option<u64>,
    force: Option<bool>,
) -> Result<FsWriteResult, String> {
    let session = session_for(&state, &session_id).await?;
    let params = FsWriteParams {
        path: resolve_path(&session, &path),
        content,
        base_mtime,
        base_size,
        force,
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_FS_WRITE, value, fs_timeout())
        .await
}

#[tauri::command]
pub async fn remote_fs_mkdir(
    state: State<'_, RemoteState>,
    session_id: String,
    path: String,
) -> Result<remote_proto::Empty, String> {
    let session = session_for(&state, &session_id).await?;
    let params = FsMkdirParams {
        path: resolve_path(&session, &path),
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_FS_MKDIR, value, fs_timeout())
        .await
}

#[tauri::command]
pub async fn remote_fs_rename(
    state: State<'_, RemoteState>,
    session_id: String,
    from: String,
    to: String,
) -> Result<remote_proto::Empty, String> {
    let session = session_for(&state, &session_id).await?;
    let params = FsRenameParams {
        from: resolve_path(&session, &from),
        to: resolve_path(&session, &to),
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_FS_RENAME, value, fs_timeout())
        .await
}

#[tauri::command]
pub async fn remote_fs_remove(
    state: State<'_, RemoteState>,
    session_id: String,
    path: String,
    recursive: Option<bool>,
) -> Result<remote_proto::Empty, String> {
    let session = session_for(&state, &session_id).await?;
    let params = FsRemoveParams {
        path: resolve_path(&session, &path),
        recursive,
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_FS_REMOVE, value, fs_timeout())
        .await
}

/// 一次性 exec（git 等）；客户端带 30s 超时（server 侧同步执行且无超时）。
#[tauri::command]
pub async fn remote_exec(
    state: State<'_, RemoteState>,
    session_id: String,
    command: String,
    max_bytes: Option<u64>,
) -> Result<ExecResult, String> {
    let session = session_for(&state, &session_id).await?;
    let params = ExecParams {
        command,
        max_bytes,
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    let result = session
        .rpc()
        .request(METHOD_EXEC, value, exec_timeout())
        .await;
    // server 侧 exec 同步执行且无超时，超时后后续请求还会排队；这里明确指路终端。
    result.map_err(|err| {
        if err.contains("超时") {
            format!("{err}；exec 为同步执行，长命令请改用终端")
        } else {
            err
        }
    })
}

// ---------------------------------------------------------------------------
// 终端（term.*）
// ---------------------------------------------------------------------------

/// 打开一个远端终端（PTY）；`termId` 由远端 server 分配（多终端并存）。
#[tauri::command]
pub async fn remote_term_open(
    app:AppHandle,
    ssh_state:State<'_, SshState>,
    direct: Option<bool>,
    x11: Option<bool>,
    state: State<'_, RemoteState>,
    session_id: String,
    cols: u16,
    rows: u16,
    shell: Option<String>,
) -> Result<TermOpenResult, String> {
    if direct.unwrap_or(false) {
        let conn=ssh::conn_for(&ssh_state,&session_id).await?;
        let display = if x11 == Some(true) {
            let host = app.clone();
            let (port, grant) = tauri::async_runtime::spawn_blocking(move || {
                let status = crate::xserver::ensure_running(&host)?;
                if !status.running {
                    return Err(format!("本机 X Server 未启动。{}", status.detail));
                }
                let port = crate::xserver::local_port();
                let grant = host.state::<crate::xserver::XServerState>().grant(port)?;
                Ok::<_, String>((port, grant))
            }).await.map_err(|_| "X11_UNAVAILABLE|启动本机显示服务任务异常退出")?
                .map_err(|reason|format!("X11_UNAVAILABLE|{reason}"))?;
            Some(conn.direct_display(port, grant).map_err(|reason|format!("X11_UNAVAILABLE|{reason}"))?)
        } else {
            None
        };
        let term_id=ssh::pty::open(app,conn,session_id,cols,rows,display).await?;
        return Ok(TermOpenResult{term_id});
    }
    let session = session_for(&state, &session_id).await?;
    let params = TermOpenParams {
        cols: if cols == 0 { 80 } else { cols },
        rows: if rows == 0 { 24 } else { rows },
        // 空字符串等价于「用远端默认 shell」。
        shell: shell
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty()),
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    let opened: TermOpenResult = session
        .rpc()
        .request(METHOD_TERM_OPEN, value, fs_timeout())
        .await?;
    if opened.term_id.trim().is_empty() {
        return Err("远端返回了空的终端 id".to_string());
    }
    if let Ok(mut terms) = session.terms.lock() {
        terms.insert(opened.term_id.clone());
    }
    Ok(opened)
}

/// 向终端写输入。`data` 是 base64，原样透传：控制序列（包括对 ESC[6n 的应答）不加工。
#[tauri::command]
pub async fn remote_term_write(
    ssh_state:State<'_, SshState>,
    state: State<'_, RemoteState>,
    session_id: String,
    term_id: String,
    data: String,
) -> Result<Empty, String> {
    if term_id.starts_with("direct-") {
        let conn=ssh::conn_for(&ssh_state,&session_id).await?;
        ssh::pty::write(conn,&term_id,data).await?;
        return Ok(Empty{});
    }
    let session = session_for(&state, &session_id).await?;
    let params = TermWriteParams { term_id, data };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_TERM_WRITE, value, fs_timeout())
        .await
}

/// 调整终端尺寸（由前端 xterm.js 的 resize 驱动）。
#[tauri::command]
pub async fn remote_term_resize(
    ssh_state:State<'_, SshState>,
    state: State<'_, RemoteState>,
    session_id: String,
    term_id: String,
    cols: u16,
    rows: u16,
) -> Result<Empty, String> {
    if term_id.starts_with("direct-") {
        let conn=ssh::conn_for(&ssh_state,&session_id).await?;
        ssh::pty::resize(conn,&term_id,cols,rows).await?;
        return Ok(Empty{});
    }
    let session = session_for(&state, &session_id).await?;
    let params = TermResizeParams {
        term_id,
        cols,
        rows,
    };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    session
        .rpc()
        .request(METHOD_TERM_RESIZE, value, fs_timeout())
        .await
}

/// 关闭终端（幂等）：无论远端是否报错都从本地登记表移除。
#[tauri::command]
pub async fn remote_term_close(
    app:AppHandle,
    ssh_state:State<'_, SshState>,
    state: State<'_, RemoteState>,
    session_id: String,
    term_id: String,
) -> Result<Empty, String> {
    if term_id.starts_with("direct-") {
        app.state::<crate::term_flow::Streams>().clear(&session_id,Some(&term_id));
        let conn=ssh::conn_for(&ssh_state,&session_id).await?;
        ssh::pty::close(conn,&term_id).await;
        return Ok(Empty{});
    }
    let session = session_for(&state, &session_id).await?;
    session.app.state::<crate::term_flow::Streams>().clear(&session_id, Some(&term_id));
    let closing = term_id.clone();
    let params = TermCloseParams { term_id };
    let value = serde_json::to_value(params).map_err(|err| format!("参数序列化失败：{err}"))?;
    let result = session
        .rpc()
        .request(METHOD_TERM_CLOSE, value, fs_timeout())
        .await;
    if let Ok(mut terms) = session.terms.lock() {
        terms.remove(&closing);
    }
    result
}

// ---------------------------------------------------------------------------
// 端口转发（本地监听 → 远端 host:port，经 SSH direct-tcpip）
// ---------------------------------------------------------------------------

/// `remote_forward_add` 的返回（设计契约 §4：`{ruleId}`，这里额外回传实际端口）。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForwardAddResult {
    pub rule_id: String,
    pub local_port: u16,
}

/// `remote_forward_list` 的一项。
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ForwardRuleInfo {
    pub rule_id: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
}

/// 绑定本地监听（`local_port=0` 时由系统分配），错误转成可读中文。
async fn bind_local_listener(local_port: u16) -> Result<(TcpListener, u16), String> {
    let listener = TcpListener::bind(("127.0.0.1", local_port))
        .await
        .map_err(|err| format!("本地端口 {local_port} 无法监听（可能已被占用）：{err}"))?;
    let bound = listener
        .local_addr()
        .map_err(|err| format!("读取本地监听端口失败：{err}"))?
        .port();
    Ok((listener, bound))
}

/// 停止信号：`stop` 置位、或发送端已掉线，都视为需要停止。
async fn stop_requested(stop: &mut tokio::sync::watch::Receiver<bool>) {
    loop {
        if *stop.borrow_and_update() {
            return;
        }
        if stop.changed().await.is_err() {
            return;
        }
    }
}

/// 接受循环：每个本地连接交给 `handler`；停止后离开作用域即 drop listener 释放端口。
fn spawn_forward_accept(
    listener: TcpListener,
    mut stop: tokio::sync::watch::Receiver<bool>,
    handler: Arc<dyn Fn(TcpStream) + Send + Sync>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = stop_requested(&mut stop) => break,
                accepted = listener.accept() => match accepted {
                    Ok((stream, _peer)) => handler(stream),
                    Err(err) => {
                        crate::log_line(&format!("remote: 端口转发接受连接失败：{err}"));
                        break;
                    }
                },
            }
        }
    })
}

/// 一条转发连接：本地 TCP ↔ SSH direct-tcpip 通道，双向搬运，任一侧结束即收尾。
///
/// 手动循环（而不是 `copy_bidirectional`）是为了同时处理 SSH 通道的消息语义：
/// 本地读到 EOF 时先给对方 `eof`，继续把远端残留数据送回本地（半关闭）。
async fn bridge_forward(
    mut local: TcpStream,
    mut channel: russh::Channel<russh::client::Msg>,
    label: String,
) {
    let (mut local_read, mut local_write) = local.split();
    let mut buffer = vec![0u8; FORWARD_BUF_BYTES];
    let mut local_eof = false;
    loop {
        tokio::select! {
            message = channel.wait() => match message {
                None => break,
                Some(russh::ChannelMsg::Data { data }) => {
                    if local_write.write_all(&data).await.is_err() {
                        break;
                    }
                }
                Some(russh::ChannelMsg::Eof) | Some(russh::ChannelMsg::Close) => break,
                Some(_) => {}
            },
            read = local_read.read(&mut buffer), if !local_eof => match read {
                Ok(0) => {
                    local_eof = true;
                    let _ = channel.eof().await;
                }
                Ok(read) => {
                    if channel.data_bytes(buffer[..read].to_vec()).await.is_err() {
                        break;
                    }
                }
                Err(_) => break,
            },
        }
    }
    let _ = channel.close().await;
    let _ = local_write.shutdown().await;
    crate::log_line(&format!("remote: 端口转发连接结束（{label}）"));
}

/// 添加端口转发：本地监听 `127.0.0.1:localPort` → 远端 `remoteHost:remotePort`。
///
/// 顺序上先探一次远端可达性（direct-tcpip 探针），再绑本地端口：任何一步失败都
/// 不会留下「半个」规则（既没有监听也没有登记）。
#[tauri::command]
pub async fn remote_forward_add(
    state: State<'_, RemoteState>,
    session_id: String,
    local_port: u16,
    remote_host: String,
    remote_port: u16,
) -> Result<ForwardAddResult, String> {
    let session = session_for(&state, &session_id).await?;
    let remote_host = remote_host.trim().to_string();
    if remote_host.is_empty() {
        return Err("远端主机不能为空".to_string());
    }
    if remote_port == 0 {
        return Err("远端端口不能为 0".to_string());
    }

    // 1) 探针：远端拒绝时立刻报可读错误（此时还没有本地监听）。
    let probe = session
        .conn
        .open_direct_tcpip(&remote_host, remote_port, "127.0.0.1", local_port)
        .await?;
    let _ = probe.close().await;

    // 2) 本地监听：端口被占用时立刻报错，同样不留半开状态。
    let (listener, bound) = bind_local_listener(local_port).await?;

    let rule_id = uuid::Uuid::new_v4().to_string();
    let (stop, stop_rx) = tokio::sync::watch::channel(false);
    let conn = session.conn.clone();
    let host = remote_host.clone();
    let label = format!("127.0.0.1:{bound} → {host}:{remote_port}");
    let label_for_conn = label.clone();
    let handler: Arc<dyn Fn(TcpStream) + Send + Sync> = Arc::new(move |stream: TcpStream| {
        let conn = conn.clone();
        let host = host.clone();
        let label = label_for_conn.clone();
        tokio::spawn(async move {
            match conn
                .open_direct_tcpip(&host, remote_port, "127.0.0.1", bound)
                .await
            {
                Ok(channel) => bridge_forward(stream, channel, label).await,
                Err(err) => {
                    crate::log_line(&format!("remote: 端口转发连接失败（{label}）：{err}"));
                    drop(stream);
                }
            }
        });
    });
    let task = spawn_forward_accept(listener, stop_rx, handler);

    session
        .forwards
        .lock()
        .map_err(|_| "端口转发状态锁不可用".to_string())?
        .insert(
            rule_id.clone(),
            ForwardRule {
                rule_id: rule_id.clone(),
                local_port: bound,
                remote_host,
                remote_port,
                stop,
                task,
            },
        );

    Ok(ForwardAddResult {
        rule_id,
        local_port: bound,
    })
}

/// 删除端口转发（幂等）：停止接受循环与在途连接，本地端口随之释放。
#[tauri::command]
pub async fn remote_forward_remove(
    state: State<'_, RemoteState>,
    session_id: String,
    rule_id: String,
) -> Result<Empty, String> {
    let session = session_for(&state, &session_id).await?;
    let rule = session
        .forwards
        .lock()
        .map_err(|_| "端口转发状态锁不可用".to_string())?
        .remove(&rule_id);
    if let Some(rule) = rule {
        let _ = rule.stop.send(true);
        rule.task.abort();
        crate::log_line(&format!(
            "remote: 已删除端口转发 {}（本地 {} → {}:{}）",
            rule.rule_id, rule.local_port, rule.remote_host, rule.remote_port
        ));
    }
    Ok(Empty {})
}

/// 列出本会话的端口转发规则（按本地端口排序）。
#[tauri::command]
pub async fn remote_forward_list(
    state: State<'_, RemoteState>,
    session_id: String,
) -> Result<Vec<ForwardRuleInfo>, String> {
    let session = session_for(&state, &session_id).await?;
    let mut items: Vec<ForwardRuleInfo> = session
        .forwards
        .lock()
        .map_err(|_| "端口转发状态锁不可用".to_string())?
        .values()
        .map(|rule| ForwardRuleInfo {
            rule_id: rule.rule_id.clone(),
            local_port: rule.local_port,
            remote_host: rule.remote_host.clone(),
            remote_port: rule.remote_port,
        })
        .collect();
    items.sort_by_key(|item| item.local_port);
    Ok(items)
}

// ---------------------------------------------------------------------------
// 单元测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use remote_proto::{b64_decode, b64_encode, ServerInfo, METHOD_SERVER_INFO};

    fn capture(code: i32, stdout: &str, stderr: &str) -> ExecCapture {
        ExecCapture {
            code,
            stdout: stdout.to_string(),
            stderr: stderr.to_string(),
        }
    }

    #[test]
    fn remote_detect_platform_prefers_windows_probe() {
        let windows = capture(0, "Microsoft Windows [Version 10.0.22631.4460]", "");
        let platform = detect_platform(Some(&windows), None).expect("windows");
        assert_eq!(platform.platform, "windows");
        assert_eq!(platform.arch, "x86_64");
    }

    #[test]
    fn remote_detect_platform_falls_back_to_uname() {
        let windows = capture(127, "", "sh: 1: cmd: not found");
        let uname = capture(0, "Linux x86_64\n", "");
        let platform = detect_platform(Some(&windows), Some(&uname)).expect("linux");
        assert_eq!(platform.platform, "linux");
        assert_eq!(platform.arch, "x86_64");
    }

    #[test]
    fn remote_detect_platform_rejects_unsupported() {
        let uname = capture(0, "Darwin arm64\n", "");
        let err = detect_platform(None, Some(&uname)).expect_err("macOS 不支持");
        assert!(err.contains("macOS"), "错误应说明平台：{err}");

        let uname = capture(0, "Linux aarch64\n", "");
        let err = detect_platform(None, Some(&uname)).expect_err("arm64 不支持");
        assert!(err.contains("aarch64"), "错误应带上架构：{err}");

        let err = detect_platform(None, None).expect_err("无探测结果");
        assert!(err.contains("无法探测"), "错误应可读：{err}");
    }

    #[test]
    fn remote_binary_names_follow_platform() {
        assert_eq!(
            server_binary_name("windows").expect("windows"),
            "digwriter-server-windows-x64.exe"
        );
        assert_eq!(
            server_binary_name("linux").expect("linux"),
            "digwriter-server-linux-x64"
        );
        assert!(server_binary_name("macos").is_err());
    }

    #[test]
    fn remote_paths_are_absolute_and_versioned() {
        assert_eq!(
            server_install_dir("/home/u", SERVER_VERSION),
            "/home/u/.digwriter-server/1.29.0"
        );
        assert_eq!(
            server_remote_path("/home/u/", "linux").expect("linux"),
            "/home/u/.digwriter-server/1.29.0/digwriter-server-linux-x64"
        );
        assert_eq!(
            server_remote_path("C:/Users/u", "windows").expect("windows"),
            "C:/Users/u/.digwriter-server/1.29.0/digwriter-server-windows-x64.exe"
        );
        assert_eq!(remote_join("C:\\Users\\u\\", &["docs", "a.md"]), "C:\\Users\\u/docs/a.md");
    }

    #[test]
    fn remote_start_command_quotes_path() {
        assert_eq!(
            server_start_command("/home/u/.digwriter-server/1.29.0/digwriter-server", None)
                .expect("ok"),
            "\"/home/u/.digwriter-server/1.29.0/digwriter-server\" --stdio"
        );
        assert!(server_start_command("/home/u/\"evil\" --stdio", None).is_err());
        assert!(server_start_command("/home/u/x\nrm -rf /", None).is_err());
    }

    #[test]
    fn remote_start_command_injects_tunnel_display() {
        assert_eq!(
            server_start_command("/opt/tw/digwriter-server", Some("localhost:0.0")).expect("ok"),
            "/usr/bin/env DISPLAY='localhost:0.0' \"/opt/tw/digwriter-server\" --stdio --x11-session"
        );
        // 白名单：只放行 host:display.screen 这类字符，别的一律拒绝。
        assert!(server_start_command("/opt/tw/tw", Some("localhost:0.0; id")).is_err());
        assert!(server_start_command("/opt/tw/tw", Some("$(id)")).is_err());
        assert!(server_start_command("/opt/tw/tw", Some("")).is_err());
    }

    #[test]
    fn remote_validate_hello_checks_protocol_and_version() {
        let good = HelloParams {
            protocol: PROTOCOL_VERSION,
            version: SERVER_VERSION.to_string(),
            platform: "linux".to_string(),
            arch: "x86_64".to_string(),
            home: "/home/u".to_string(),
        };
        assert!(validate_hello(&good).is_ok());

        let mut bad_protocol = good.clone();
        bad_protocol.protocol = 2;
        let err = validate_hello(&bad_protocol).expect_err("protocol 不匹配");
        assert!(err.contains("协议版本不匹配"), "{err}");

        let mut bad_version = good.clone();
        bad_version.version = "1.24.0".to_string();
        let err = validate_hello(&bad_version).expect_err("version 不匹配");
        assert!(err.contains("版本不匹配"), "{err}");

        let mut bad_platform = good;
        bad_platform.platform = "macos".to_string();
        assert!(validate_hello(&bad_platform).is_err());
    }

    #[test]
    fn remote_error_mapping_is_readable() {
        let io = map_rpc_error(&RpcError::io("读取失败"));
        assert!(io.contains("远端 IO 操作失败"), "{io}");
        assert!(io.contains("读取失败"), "{io}");

        let not_found = map_rpc_error(&RpcError::not_found("没有这个文件"));
        assert!(not_found.contains("不存在"), "{not_found}");

        let conflict = map_rpc_error(&RpcError::conflict("内容已变化"));
        assert!(conflict.contains("冲突"), "{conflict}");

        let permission = map_rpc_error(&RpcError::permission("EACCES"));
        assert!(permission.contains("权限不足"), "{permission}");

        let method = map_rpc_error(&RpcError::method_not_found("fs.watch"));
        assert!(method.contains("不支持该方法"), "{method}");

        let with_detail = map_rpc_error(&RpcError::io("失败").with_detail("/home/u/a.md"));
        assert!(with_detail.contains("/home/u/a.md"), "{with_detail}");

        let no_data = map_rpc_error(&RpcError {
            code: remote_proto::CODE_IO,
            message: String::new(),
            data: None,
        });
        assert!(no_data.contains("IO"), "{no_data}");
    }

    #[test]
    fn remote_request_line_is_ndjson_with_string_id() {
        let line = build_request_line("r7", METHOD_FS_STAT, serde_json::json!({"path": "/a"})).expect("ok");
        let text = String::from_utf8(line).expect("utf8");
        assert!(text.ends_with('\n'), "必须是一行 NDJSON：{text}");
        assert_eq!(text.matches('\n').count(), 1, "只能有一个换行：{text}");
        let value: Value = serde_json::from_str(text.trim()).expect("json");
        assert_eq!(value["jsonrpc"], "2.0");
        assert_eq!(value["id"], "r7");
        assert_eq!(value["method"], "fs.stat");
        assert_eq!(value["params"]["path"], "/a");
    }

    #[test]
    fn remote_fs_write_params_use_camel_case_and_omit_none() {
        let minimal = FsWriteParams {
            path: "/home/u/a.md".to_string(),
            content: b64_encode("你好".as_bytes()),
            base_mtime: None,
            base_size: None,
            force: None,
        };
        let value = serde_json::to_value(&minimal).expect("json");
        assert_eq!(value["path"], "/home/u/a.md");
        assert_eq!(value["content"], b64_encode("你好".as_bytes()));
        assert!(value.get("baseMtime").is_none(), "None 字段应省略：{value}");
        assert!(value.get("force").is_none(), "None 字段应省略：{value}");

        let full = FsWriteParams {
            path: "/home/u/a.md".to_string(),
            content: "eA==".to_string(),
            base_mtime: Some(1_700_000_000),
            base_size: Some(12),
            force: Some(true),
        };
        let value = serde_json::to_value(&full).expect("json");
        assert_eq!(value["baseMtime"], 1_700_000_000u64);
        assert_eq!(value["baseSize"], 12);
        assert_eq!(value["force"], true);
    }

    #[test]
    fn remote_line_framer_splits_across_chunks() {
        let mut framer = LineFramer::default();
        assert!(framer.push(b"{\"a\":1").expect("chunk1").is_empty());
        let lines = framer.push(b"}\n{\"b\":2}\n").expect("chunk2");
        assert_eq!(lines, vec!["{\"a\":1}".to_string(), "{\"b\":2}".to_string()]);
        assert!(framer.push(b"tail").expect("chunk3").is_empty());
        assert_eq!(framer.finish(), Some("tail".to_string()));
        assert_eq!(framer.finish(), None);
    }

    #[test]
    fn remote_line_framer_trims_crlf_and_keeps_empty_lines() {
        let mut framer = LineFramer::default();
        let lines = framer.push(b"{\"a\":1}\r\n\n").expect("push");
        assert_eq!(lines, vec!["{\"a\":1}".to_string(), String::new()]);
    }

    #[test]
    fn remote_line_framer_rejects_oversize() {
        let mut framer = LineFramer {
            buffer: Vec::new(),
            limit: 8,
        };
        let err = framer.push(b"0123456789\n").expect_err("超过上限");
        assert!(err.contains("上限"), "{err}");
    }

    #[test]
    fn remote_rpc_client_resolves_pending_requests() {
        let (client, mut outgoing) = RpcClient::new();
        let hello_rx = client.arm_hello();
        // hello 通知
        client.dispatch_line(
            r#"{"jsonrpc":"2.0","method":"server/hello","params":{"protocol":1,"version":"1.29.0","platform":"linux","arch":"x86_64","home":"/home/u"}}"#,
        );
        let hello = futures_lite_block_on(client.wait_hello(hello_rx)).expect("hello");
        assert_eq!(hello.version, SERVER_VERSION);

        // 请求 → 响应
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");
        runtime.block_on(async {
            let worker_client = client.clone();
            let task = tokio::spawn(async move {
                worker_client
                    .request::<FsStatResult>(
                        METHOD_FS_STAT,
                        serde_json::json!({"path": "/home/u/a.md"}),
                        Duration::from_secs(5),
                    )
                    .await
            });
            let line = match outgoing.recv().await.expect("outgoing") {
                Outgoing::Line(line) => String::from_utf8(line).expect("utf8"),
                Outgoing::Close => panic!("不应关闭"),
            };
            let request: Value = serde_json::from_str(line.trim()).expect("json");
            let id = request["id"].clone();
            client.dispatch_line(&format!(
                r#"{{"jsonrpc":"2.0","id":{},"result":{{"path":"/home/u/a.md","isDir":false,"size":3,"mtime":0}}}}"#,
                serde_json::to_string(&id).expect("id")
            ));
            let stat = task.await.expect("join").expect("stat");
            assert_eq!(stat.path, "/home/u/a.md");
            assert!(!stat.is_dir);
        });
    }

    #[test]
    fn remote_rpc_client_maps_error_responses() {
        let (client, mut outgoing) = RpcClient::new();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");
        runtime.block_on(async {
            let client2 = client.clone();
            let task = tokio::spawn(async move {
                client2
                    .request_value(
                        METHOD_FS_READ,
                        serde_json::json!({"path": "/home/u/missing.md"}),
                        Duration::from_secs(5),
                    )
                    .await
            });
            let line = match outgoing.recv().await.expect("outgoing") {
                Outgoing::Line(line) => String::from_utf8(line).expect("utf8"),
                Outgoing::Close => panic!("不应关闭"),
            };
            let request: Value = serde_json::from_str(line.trim()).expect("json");
            let id = request["id"].clone();
            client.dispatch_line(&format!(
                r#"{{"jsonrpc":"2.0","id":{},"error":{{"code":-32000,"message":"文件不存在","data":{{"kind":"not_found"}}}}}}"#,
                serde_json::to_string(&id).expect("id")
            ));
            let err = task.await.expect("join").expect_err("应失败");
            assert!(err.contains("不存在"), "{err}");
        });
    }

    #[test]
    fn remote_rpc_fail_all_rejects_waiting_requests() {
        let (client, mut outgoing) = RpcClient::new();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");
        runtime.block_on(async {
            let client2 = client.clone();
            let task = tokio::spawn(async move {
                client2
                    .request_value(
                        METHOD_FS_LIST,
                        serde_json::json!({"path": "/"}),
                        Duration::from_secs(30),
                    )
                    .await
            });
            let _ = outgoing.recv().await.expect("outgoing");
            client.fail_all("远端 server 已退出");
            let err = task.await.expect("join").expect_err("应失败");
            assert!(err.contains("已退出"), "{err}");
        });
    }

    #[test]
    fn remote_state_remove_is_idempotent_and_errors_are_readable() {
        let state = RemoteState::default();
        // 重复 disconnect（会话不存在）不得 panic。
        assert!(state.remove("missing").is_none());
        assert!(state.remove("missing").is_none());
        let err = match state.get("missing") {
            Ok(_) => panic!("不存在的会话应报错"),
            Err(err) => err,
        };
        assert!(err.contains("重新连接"), "错误应可读：{err}");
    }

    #[test]
    fn remote_term_notifications_forward_base64_and_exit_code() {
        let (client, _outgoing) = RpcClient::new();
        let events: Arc<Mutex<Vec<TermEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink_events = events.clone();
        client.set_term_sink(Arc::new(move |event: TermEvent| {
            if let Ok(mut items) = sink_events.lock() {
                items.push(event);
            }
            None
        }));

        // 两个终端并存：事件按 termId 分发，data 是 base64 原样透传（含 ESC 序列）。
        client.dispatch_line(
            r#"{"jsonrpc":"2.0","method":"term/data","params":{"termId":"t1","data":"G1s2bg=="}}"#,
        );
        client.dispatch_line(
            r#"{"jsonrpc":"2.0","method":"term/data","params":{"termId":"t2","data":"aGVsbG8="}}"#,
        );
        client.dispatch_line(
            r#"{"jsonrpc":"2.0","method":"term/exit","params":{"termId":"t1","code":3}}"#,
        );

        let items = events.lock().expect("终端事件表").clone();
        assert_eq!(items.len(), 3, "三条通知都应转发：{items:?}");
        assert_eq!(items[0].term_id, "t1");
        assert_eq!(items[0].kind, TermEventKind::Data);
        assert_eq!(items[0].data.as_deref(), Some("G1s2bg=="), "base64 应原样透传");
        assert_eq!(items[1].term_id, "t2");
        assert_eq!(items[1].data.as_deref(), Some("aGVsbG8="));
        assert_eq!(items[2].term_id, "t1");
        assert_eq!(items[2].kind, TermEventKind::Exit);
        assert_eq!(items[2].code, Some(3), "term/exit 必须带 code");
        assert!(items[2].data.is_none(), "exit 事件不携带 data");
    }

    #[test]
    fn remote_term_event_payload_matches_spec() {
        let data = crate::term_flow::Frame {
            session_id: "s1".to_string(),
            term_id: "t1".to_string(),
            kind: "data",
            offset: Some(2),
            data: Some("aGk=".to_string()),
            code: None,
        };
        let value = serde_json::to_value(&data).expect("json");
        assert_eq!(value["sessionId"], "s1");
        assert_eq!(value["termId"], "t1");
        assert_eq!(value["kind"], "data");
        assert_eq!(value["data"], "aGk=");
        assert!(value.get("code").is_none(), "data 事件不带 code：{value}");

        let exit = crate::term_flow::Frame {
            session_id: "s1".to_string(),
            term_id: "t1".to_string(),
            kind: "exit",
            offset: None,
            data: None,
            code: Some(7),
        };
        let value = serde_json::to_value(&exit).expect("json");
        assert_eq!(value["kind"], "exit");
        assert_eq!(value["code"], 7);
        assert!(value.get("data").is_none(), "exit 事件不带 data：{value}");
    }

    #[test]
    fn remote_term_params_use_camel_case() {
        let write = TermWriteParams {
            term_id: "t1".to_string(),
            data: "aGk=".to_string(),
        };
        let value = serde_json::to_value(&write).expect("json");
        assert_eq!(value["termId"], "t1");
        assert_eq!(value["data"], "aGk=");

        let open = TermOpenParams {
            cols: 120,
            rows: 40,
            shell: None,
        };
        let value = serde_json::to_value(&open).expect("json");
        assert_eq!(value["cols"], 120);
        assert_eq!(value["rows"], 40);
        assert!(value.get("shell").is_none(), "未指定 shell 时应省略：{value}");

        let resize = TermResizeParams {
            term_id: "t1".to_string(),
            cols: 100,
            rows: 30,
        };
        let value = serde_json::to_value(&resize).expect("json");
        assert_eq!(value["termId"], "t1");
        assert_eq!(value["cols"], 100);
        assert_eq!(value["rows"], 30);

        let close = TermCloseParams {
            term_id: "t1".to_string(),
        };
        let value = serde_json::to_value(&close).expect("json");
        assert_eq!(value["termId"], "t1");
    }

    #[test]
    fn remote_forward_rule_payloads_use_camel_case() {
        let info = ForwardRuleInfo {
            rule_id: "r1".to_string(),
            local_port: 8080,
            remote_host: "127.0.0.1".to_string(),
            remote_port: 3000,
        };
        let value = serde_json::to_value(&info).expect("json");
        assert_eq!(value["ruleId"], "r1");
        assert_eq!(value["localPort"], 8080);
        assert_eq!(value["remoteHost"], "127.0.0.1");
        assert_eq!(value["remotePort"], 3000);

        let added = ForwardAddResult {
            rule_id: "r1".to_string(),
            local_port: 8080,
        };
        let value = serde_json::to_value(&added).expect("json");
        assert_eq!(value["ruleId"], "r1");
        assert_eq!(value["localPort"], 8080);
    }

    /* 端口转发的本地监听生命周期（不依赖 SSH）：能接受本地连接，删规则后可重新绑定。 */
    #[tokio::test(flavor = "multi_thread")]
    async fn remote_forward_accept_loop_serves_and_releases_port() {
        let (listener, port) = bind_local_listener(0).await.expect("绑定随机端口");
        assert!(port > 0, "local_port=0 时应由系统分配实际端口");

        let (stop, stop_rx) = tokio::sync::watch::channel(false);
        let accepted = Arc::new(AtomicU64::new(0));
        let counter = accepted.clone();
        let handler: Arc<dyn Fn(TcpStream) + Send + Sync> =
            Arc::new(move |_stream: TcpStream| {
                counter.fetch_add(1, Ordering::SeqCst);
            });
        let task = spawn_forward_accept(listener, stop_rx, handler);

        let stream = TcpStream::connect(("127.0.0.1", port))
            .await
            .expect("连接本地转发端口");
        drop(stream);

        let mut served = false;
        for _ in 0..100 {
            if accepted.load(Ordering::SeqCst) >= 1 {
                served = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(served, "本地监听应接受连接并交给连接处理");

        let _ = stop.send(true);
        tokio::time::timeout(Duration::from_secs(5), task)
            .await
            .expect("接受循环应在停止后退出")
            .expect("接受循环任务");

        let mut released = false;
        for _ in 0..100 {
            match TcpListener::bind(("127.0.0.1", port)).await {
                Ok(listener) => {
                    drop(listener);
                    released = true;
                    break;
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(20)).await,
            }
        }
        assert!(released, "删除转发规则后本地端口应释放（监听已关闭）");
    }

    /* 端口被占用时的可读错误，且失败路径不残留监听。 */
    #[tokio::test(flavor = "multi_thread")]
    async fn remote_forward_bind_error_is_readable_and_leaves_nothing() {
        let (first, port) = bind_local_listener(0).await.expect("先占用一个端口");
        let err = bind_local_listener(port)
            .await
            .expect_err("端口已占用应报错");
        assert!(err.contains("无法监听"), "错误应说明无法监听：{err}");
        assert!(
            err.contains(&port.to_string()),
            "错误应带上端口号：{err}"
        );
        drop(first);

        // 失败路径没有留下监听：释放后可以重新绑定同一端口。
        let (_again, bound) = bind_local_listener(port).await.expect("释放后应能重新绑定");
        assert_eq!(bound, port);
    }


    /* 真实 server 的终端链路（不经 SSH）：term.open → 写命令 → term/data（回显）→
       term.close → term/exit。ConPTY 启动会发 ESC[6n，这里像 xterm.js 一样应答。 */
    #[tokio::test(flavor = "multi_thread")]
    async fn remote_stdio_term_roundtrip_with_real_server() {
        let Some(binary) = test_server_binary() else {
            eprintln!("跳过 remote_stdio_term_roundtrip_with_real_server：未找到 digwriter-server 二进制");
            return;
        };

        let mut child = tokio::process::Command::new(&binary)
            .arg("--stdio")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("spawn digwriter-server");
        let mut stdin = child.stdin.take().expect("stdin");
        let stdout = child.stdout.take().expect("stdout");
        let (client, mut outgoing) = RpcClient::new();

        // 终端事件收集（生产环境这里会 emit remote-term）。
        let events: Arc<Mutex<Vec<TermEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink_events = events.clone();
        client.set_term_sink(Arc::new(move |event: TermEvent| {
            if let Ok(mut items) = sink_events.lock() {
                items.push(event);
            }
            None
        }));

        let writer = tokio::spawn(async move {
            use tokio::io::AsyncWriteExt;
            while let Some(item) = outgoing.recv().await {
                match item {
                    Outgoing::Line(bytes) => {
                        if stdin.write_all(&bytes).await.is_err() {
                            break;
                        }
                        let _ = stdin.flush().await;
                    }
                    Outgoing::Close => break,
                }
            }
        });
        let hello_rx = client.arm_hello();
        let reader_client = client.clone();
        let reader = tokio::spawn(async move {
            use tokio::io::AsyncReadExt;
            let mut stdout = stdout;
            let mut framer = LineFramer::default();
            let mut chunk = [0u8; 8192];
            loop {
                match stdout.read(&mut chunk).await {
                    Ok(0) | Err(_) => break,
                    Ok(read) => match framer.push(&chunk[..read]) {
                        Ok(lines) => {
                            for line in lines {
                                reader_client.dispatch_line(&line);
                            }
                        }
                        Err(_) => break,
                    },
                }
            }
        });

        let hello = client.wait_hello(hello_rx).await.expect("hello");
        assert_eq!(hello.protocol, 1);

        let opened: TermOpenResult = client
            .request(
                METHOD_TERM_OPEN,
                serde_json::json!({"cols": 80, "rows": 24}),
                Duration::from_secs(20),
            )
            .await
            .expect("term.open");
        assert!(!opened.term_id.trim().is_empty(), "termId 应由服务端返回");
        let term_id = opened.term_id.clone();

        // 写一条命令；即使命令没执行，PTY 也会回显输入，足以证明输入路径通。
        client
            .request::<Empty>(
                METHOD_TERM_WRITE,
                serde_json::json!({
                    "termId": term_id,
                    "data": b64_encode("echo DIGWRITER_TERM_TEST\r".as_bytes())
                }),
                Duration::from_secs(20),
            )
            .await
            .expect("term.write");

        let mut seen = String::new();
        let mut answered_cursor_report = false;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(40);
        while tokio::time::Instant::now() < deadline {
            let pending: Vec<TermEvent> = {
                let mut items = events.lock().expect("终端事件表");
                std::mem::take(&mut *items)
            };
            for event in pending {
                if event.kind != TermEventKind::Data {
                    continue;
                }
                let Some(data) = event.data else { continue };
                let Ok(bytes) = b64_decode(&data) else {
                    panic!("term/data 必须是 base64");
                };
                let text = String::from_utf8_lossy(&bytes).to_string();
                // ConPTY 光标握手：像真实终端一样回 ESC[row;colR。
                if text.contains("\u{1b}[6n") && !answered_cursor_report {
                    answered_cursor_report = true;
                    let _ = client
                        .request::<Empty>(
                            METHOD_TERM_WRITE,
                            serde_json::json!({
                                "termId": term_id,
                                "data": b64_encode(b"\x1b[1;1R")
                            }),
                            Duration::from_secs(10),
                        )
                        .await;
                }
                seen.push_str(&text);
            }
            if seen.contains("DIGWRITER_TERM_TEST") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(
            seen.contains("DIGWRITER_TERM_TEST"),
            "终端应回显输入（收到的输出：{seen:?}）"
        );

        // 关闭终端 → 必须收到 term/exit（带 code）。
        client
            .request::<Empty>(
                METHOD_TERM_CLOSE,
                serde_json::json!({"termId": term_id}),
                Duration::from_secs(20),
            )
            .await
            .expect("term.close");
        let mut exit_code: Option<i32> = None;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
        while tokio::time::Instant::now() < deadline && exit_code.is_none() {
            let pending: Vec<TermEvent> = {
                let mut items = events.lock().expect("终端事件表");
                std::mem::take(&mut *items)
            };
            for event in pending {
                if event.kind == TermEventKind::Exit && event.term_id == term_id {
                    exit_code = event.code;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(exit_code.is_some(), "term.close 后应收到 term/exit 通知");

        client.close();
        let _ = tokio::time::timeout(Duration::from_secs(5), writer).await;
        reader.abort();
        let _ = child.kill().await;
        let _ = child.wait().await;
    }

    /* 真实协议栈端到端：直接 spawn 本机的 digwriter-server --stdio（不经 SSH），
       验证 NDJSON 分帧、请求 id、fs.*、冲突检测与 exec 的完整链路。
       需要先构建 server（release 任务会把它拷进 resources），否则跳过。 */
    #[tokio::test(flavor = "multi_thread")]
    async fn remote_stdio_end_to_end_with_real_server() {
        let Some(binary) = test_server_binary() else {
            eprintln!("跳过 remote_stdio_end_to_end_with_real_server：未找到 digwriter-server 二进制");
            return;
        };
        eprintln!("remote_stdio_end_to_end_with_real_server 使用 {}", binary.display());

        let mut child = tokio::process::Command::new(&binary)
            .arg("--stdio")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("spawn digwriter-server");
        let mut stdin = child.stdin.take().expect("stdin");
        let stdout = child.stdout.take().expect("stdout");
        let (client, mut outgoing) = RpcClient::new();

        let writer = tokio::spawn(async move {
            use tokio::io::AsyncWriteExt;
            while let Some(item) = outgoing.recv().await {
                match item {
                    Outgoing::Line(bytes) => {
                        if stdin.write_all(&bytes).await.is_err() {
                            break;
                        }
                        let _ = stdin.flush().await;
                    }
                    Outgoing::Close => break,
                }
            }
        });
        let hello_rx = client.arm_hello();
        let reader_client = client.clone();
        let reader = tokio::spawn(async move {
            use tokio::io::AsyncReadExt;
            let mut stdout = stdout;
            let mut framer = LineFramer::default();
            let mut chunk = [0u8; 8192];
            loop {
                match stdout.read(&mut chunk).await {
                    Ok(0) | Err(_) => break,
                    Ok(read) => match framer.push(&chunk[..read]) {
                        Ok(lines) => {
                            for line in lines {
                                reader_client.dispatch_line(&line);
                            }
                        }
                        Err(_) => break,
                    },
                }
            }
        });

        let hello = client.wait_hello(hello_rx).await.expect("hello");
        assert_eq!(hello.protocol, 1);
        assert_eq!(hello.version, SERVER_VERSION);

        let info: ServerInfo = client
            .request(METHOD_SERVER_INFO, serde_json::json!({}), Duration::from_secs(20))
            .await
            .expect("server/info");
        assert_eq!(info.protocol, 1);

        let dir = std::env::temp_dir().join(format!(
            "digwriter-remote-e2e-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_millis())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let file = dir.join("note.md");
        let file_path = file.to_string_lossy().to_string();
        let body = "# 远端\n\nhello 世界\n";
        let b64 = b64_encode(body.as_bytes());

        // fs.write（新建）
        let written: FsWriteResult = client
            .request(
                METHOD_FS_WRITE,
                serde_json::json!({"path": file_path, "content": b64}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.write");
        assert!(!written.conflict, "新建不应冲突");
        assert_eq!(written.size, body.as_bytes().len() as u64);

        // fs.read 回读
        let read: FsReadResult = client
            .request(
                METHOD_FS_READ,
                serde_json::json!({"path": file_path}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.read");
        assert_eq!(b64_decode(&read.content).expect("b64"), body.as_bytes());

        // fs.write 冲突：baseMtime/baseSize 与现状不符且未 force → conflict 且不写盘
        let conflict: FsWriteResult = client
            .request(
                METHOD_FS_WRITE,
                serde_json::json!({
                    "path": file_path,
                    "content": b64_encode("覆盖".as_bytes()),
                    "baseMtime": 1,
                    "baseSize": 1
                }),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.write conflict");
        assert!(conflict.conflict, "应检测到冲突");
        let after: FsReadResult = client
            .request(
                METHOD_FS_READ,
                serde_json::json!({"path": file_path}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.read after conflict");
        assert_eq!(b64_decode(&after.content).expect("b64"), body.as_bytes(), "冲突时不应写盘");

        // force=true 覆盖
        let forced: FsWriteResult = client
            .request(
                METHOD_FS_WRITE,
                serde_json::json!({
                    "path": file_path,
                    "content": b64_encode("覆盖".as_bytes()),
                    "baseMtime": 1,
                    "baseSize": 1,
                    "force": true
                }),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.write force");
        assert!(!forced.conflict, "force 应直接覆盖");

        // fs.list / fs.mkdir / fs.rename / fs.remove
        let entries: FsListResult = client
            .request(
                METHOD_FS_LIST,
                serde_json::json!({"path": dir.to_string_lossy()}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.list");
        assert!(entries.iter().any(|entry| entry.name == "note.md"), "目录应含 note.md");

        let sub = dir.join("sub");
        client
            .request::<remote_proto::Empty>(
                METHOD_FS_MKDIR,
                serde_json::json!({"path": sub.to_string_lossy()}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.mkdir");

        let moved = dir.join("moved.md");
        client
            .request::<remote_proto::Empty>(
                METHOD_FS_RENAME,
                serde_json::json!({
                    "from": file_path,
                    "to": moved.to_string_lossy()
                }),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.rename");

        client
            .request::<remote_proto::Empty>(
                METHOD_FS_REMOVE,
                serde_json::json!({"path": moved.to_string_lossy()}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.remove");
        assert!(!moved.exists(), "删除后文件应不存在");

        // exec：Windows 走 cmd /C，Unix 走 $SHELL -c
        let echo: ExecResult = client
            .request(
                METHOD_EXEC,
                serde_json::json!({"command": "echo digwriter-remote"}),
                Duration::from_secs(30),
            )
            .await
            .expect("exec");
        assert_eq!(echo.code, 0, "exec 退出码应为 0（stderr={}）", echo.stderr);
        assert!(
            echo.stdout.to_lowercase().contains("digwriter-remote"),
            "exec 应回显：{}",
            echo.stdout
        );

        let _ = std::fs::remove_dir_all(&dir);
        client.close();
        let _ = tokio::time::timeout(Duration::from_secs(5), writer).await;
        reader.abort();
        let _ = child.kill().await;
        let _ = child.wait().await;
    }

    /* SSH 真实链路（env 门控）：本机 `.tmp-build/ssh-server`（node ssh2）+ 真实
       digwriter-server，覆盖 A1：SSH 认证/host key → 平台探测 → SFTP 上传 server →
       exec 启动 → hello 校验 → fs.write/read（冲突不写盘） → term.open/write 回显 → 断开清理。
       沙箱说明：DSH 沙箱禁止 Node 的 child_process 捕获管道（spawn EPERM），所以测试
       脚手架不 spawn 子进程——`--stdio` 命令经 TCP 桥接到测试进程里跑起来的「已上传」
       server 二进制，上传完整性因此也被覆盖；真实 OpenSSH 的 spawn 语义需非沙箱复核。
       跑法：$env:DIGWRITER_REMOTE_SSH_TEST="1"; cargo test --manifest-path src-tauri/Cargo.toml remote_ssh_e2e -- --nocapture */
    #[tokio::test(flavor = "multi_thread")]
    async fn remote_ssh_e2e_bootstrap_fs_term_disconnect() {
        if std::env::var("DIGWRITER_REMOTE_SSH_TEST").is_err() {
            eprintln!(
                "跳过 remote_ssh_e2e_bootstrap_fs_term_disconnect：未设置 DIGWRITER_REMOTE_SSH_TEST"
            );
            return;
        }

        let node_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.tmp-build/ssh-server");
        if !node_dir.join("server.js").is_file() {
            eprintln!("跳过：缺少测试脚手架 {}（先执行 npm i ssh2）", node_dir.display());
            return;
        }

        // 1) exec 桥接端点：脚手架把 `--stdio` 命令桥到这里，由本测试 spawn 已上传的二进制。
        let bridge = TcpListener::bind(("127.0.0.1", 0))
            .await
            .expect("桥接监听");
        let bridge_port = bridge.local_addr().expect("桥接端口").port();
        let uploaded = node_dir
            .join("root")
            .join(".digwriter-server")
            .join(SERVER_VERSION)
            .join(if cfg!(windows) {
                "digwriter-server-windows-x64.exe"
            } else {
                "digwriter-server-linux-x64"
            });
        let bridge_task = spawn_exec_bridge(bridge, uploaded.clone());

        // 2) 起测试 SSH 服务（node），端口随机，exec 桥接到 bridge_port。
        let ssh_port = {
            let probe = TcpListener::bind(("127.0.0.1", 0))
                .await
                .expect("探测空闲端口");
            probe.local_addr().expect("端口").port()
        };
        let mut node = tokio::process::Command::new("node")
            .arg("server.js")
            .current_dir(&node_dir)
            .env("SSH_TEST_PORT", ssh_port.to_string())
            .env("SSH_EXEC_BRIDGE_PORT", bridge_port.to_string())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::inherit())
            .spawn()
            .expect("启动测试 SSH 服务（需要 node 与 .tmp-build/ssh-server/node_modules）");
        let mut node_stdout = node.stdout.take().expect("node stdout");
        let ready = tokio::time::timeout(Duration::from_secs(20), async {
            let mut seen = Vec::new();
            let mut chunk = [0u8; 512];
            loop {
                match node_stdout.read(&mut chunk).await {
                    Ok(0) | Err(_) => return false,
                    Ok(read) => {
                        seen.extend_from_slice(&chunk[..read]);
                        if String::from_utf8_lossy(&seen).contains("ssh test server on") {
                            return true;
                        }
                    }
                }
            }
        })
        .await
        .unwrap_or(false);
        assert!(ready, "测试 SSH 服务未在 20s 内就绪");

        let state_dir = std::env::temp_dir().join(format!(
            "digwriter-ssh-e2e-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_millis())
                .unwrap_or(0)
        ));
        let ssh_state = SshState::with_dir(state_dir.clone()).expect("SSH 状态目录");

        let mut request = SshConnectRequest {
            host: "127.0.0.1".to_string(),
            port: ssh_port,
            user: "tester".to_string(),
            auth: "password".to_string(),
            key_path: String::new(),
            password: "secret".to_string(),
            key_passphrase: String::new(),
            policy:Default::default(),
        };
        // This generated, loopback-only server has a fresh key for each test.
        let first=ssh::establish(&ssh_state,&request).await.err().expect("unknown test host");
        assert!(first.starts_with("HOST_KEY_UNKNOWN|"));
        request.policy.approved_host_key=first.split('|').nth(1).unwrap().into();
        let established = match ssh::establish(&ssh_state, &request).await {
            Ok(value) => value,
            Err(err) => panic!("SSH 连接失败（测试 SSH 服务在 127.0.0.1:{ssh_port}）：{err}"),
        };
        assert!(!established.host_fingerprint.is_empty(), "应记录主机指纹");
        let conn = ssh::conn_for(&ssh_state, &established.session_id)
            .await
            .expect("SSH 会话");

        let events: Arc<Mutex<Vec<TermEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink_events = events.clone();
        let term_sink: TermSink = Arc::new(move |event: TermEvent| {
            if let Ok(mut items) = sink_events.lock() {
                items.push(event);
            }
            None
        });

        // bootstrap：平台探测（windows）→ 上传 → exec 启动 → hello 校验。
        let boot = bootstrap(
            None,
            &conn,
            &established.home,
            "ssh-e2e".to_string(),
            Some(term_sink),
            Arc::new(|_reason| {}),
            None,
            false,
            false,
        )
        .await
        .expect("bootstrap（上传并启动远端 server）");
        assert_eq!(boot.server.version, SERVER_VERSION, "hello 版本应匹配");
        assert_eq!(boot.server.protocol, PROTOCOL_VERSION);
        eprintln!(
            "SSH E2E: server {} {}/{}，home={}，二进制={}",
            boot.server.version, boot.server.platform, boot.server.arch, boot.server.home,
            boot.binary_path
        );

        let info: ServerInfo = boot
            .rpc
            .request(
                METHOD_SERVER_INFO,
                serde_json::json!({}),
                Duration::from_secs(20),
            )
            .await
            .expect("server/info");
        assert_eq!(info.protocol, PROTOCOL_VERSION);

        // fs.write / fs.read / 冲突不写盘（走同一条 SSH 连接上的 exec 通道）。
        // 路径必须是 server 所在机器的真实绝对路径：server 在本地跑，SFTP 的
        // `/home/tester` 只是测试脚手架的虚拟映射（Windows 上不算绝对路径）。
        let fs_dir = std::env::temp_dir().join(format!(
            "digwriter-ssh-e2e-fs-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_millis())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&fs_dir).expect("创建 fs 测试目录");
        let file_path = fs_dir.join("e2e-remote.md").to_string_lossy().to_string();
        let body = "# SSH e2e\n\n远端写入\n";
        let written: FsWriteResult = boot
            .rpc
            .request(
                METHOD_FS_WRITE,
                serde_json::json!({"path": file_path, "content": b64_encode(body.as_bytes())}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.write");
        assert!(!written.conflict);
        let read: FsReadResult = boot
            .rpc
            .request(
                METHOD_FS_READ,
                serde_json::json!({"path": file_path}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.read");
        assert_eq!(b64_decode(&read.content).expect("b64"), body.as_bytes());

        let conflict: FsWriteResult = boot
            .rpc
            .request(
                METHOD_FS_WRITE,
                serde_json::json!({
                    "path": file_path,
                    "content": b64_encode("覆盖".as_bytes()),
                    "baseMtime": 1,
                    "baseSize": 1
                }),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.write conflict");
        assert!(conflict.conflict, "基线不匹配时应报冲突");
        let after: FsReadResult = boot
            .rpc
            .request(
                METHOD_FS_READ,
                serde_json::json!({"path": file_path}),
                Duration::from_secs(20),
            )
            .await
            .expect("fs.read after conflict");
        assert_eq!(
            b64_decode(&after.content).expect("b64"),
            body.as_bytes(),
            "冲突时不应写盘"
        );

        // 终端：远端 server 在本机建 PTY，回显输入；ConPTY 的 ESC[6n 要像 xterm.js 一样应答。
        let opened: TermOpenResult = boot
            .rpc
            .request(
                METHOD_TERM_OPEN,
                serde_json::json!({"cols": 80, "rows": 24}),
                Duration::from_secs(20),
            )
            .await
            .expect("term.open");
        let term_id = opened.term_id.clone();
        boot.rpc
            .request::<Empty>(
                METHOD_TERM_WRITE,
                serde_json::json!({
                    "termId": term_id,
                    "data": b64_encode("echo DIGWRITER_SSH_TERM\r".as_bytes())
                }),
                Duration::from_secs(20),
            )
            .await
            .expect("term.write");

        let mut seen = String::new();
        let mut answered_cursor_report = false;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(40);
        while tokio::time::Instant::now() < deadline {
            let pending: Vec<TermEvent> = {
                let mut items = events.lock().expect("终端事件表");
                std::mem::take(&mut *items)
            };
            for event in pending {
                if event.kind != TermEventKind::Data {
                    continue;
                }
                let Some(data) = event.data else { continue };
                let Ok(bytes) = b64_decode(&data) else {
                    panic!("term/data 必须是 base64");
                };
                let text = String::from_utf8_lossy(&bytes).to_string();
                if text.contains("\u{1b}[6n") && !answered_cursor_report {
                    answered_cursor_report = true;
                    let _ = boot
                        .rpc
                        .request::<Empty>(
                            METHOD_TERM_WRITE,
                            serde_json::json!({
                                "termId": term_id,
                                "data": b64_encode(b"\x1b[1;1R")
                            }),
                            Duration::from_secs(10),
                        )
                        .await;
                }
                seen.push_str(&text);
            }
            if seen.contains("DIGWRITER_SSH_TERM") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(
            seen.contains("DIGWRITER_SSH_TERM"),
            "SSH 会话里的终端应回显输入（收到：{seen:?}）"
        );
        boot.rpc
            .request::<Empty>(
                METHOD_TERM_CLOSE,
                serde_json::json!({"termId": term_id}),
                Duration::from_secs(20),
            )
            .await
            .expect("term.close");

        // 端口转发：本地监听 → SSH direct-tcpip → 远端 host:port（这里放一个本机 echo 服务）。
        // 用与命令相同的一批构件（bind_local_listener / spawn_forward_accept / bridge_forward）。
        let echo = TcpListener::bind(("127.0.0.1", 0))
            .await
            .expect("echo 服务监听");
        let echo_port = echo.local_addr().expect("echo 端口").port();
        let echo_task = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = echo.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buffer = vec![0u8; 4096];
                    loop {
                        match socket.read(&mut buffer).await {
                            Ok(0) | Err(_) => break,
                            Ok(read) => {
                                if socket.write_all(&buffer[..read]).await.is_err() {
                                    break;
                                }
                            }
                        }
                    }
                });
            }
        });

        let (forward_listener, forward_port) =
            bind_local_listener(0).await.expect("转发本地监听");
        let (forward_stop, forward_stop_rx) = tokio::sync::watch::channel(false);
        let forward_conn = conn.clone();
        let forward_handler: Arc<dyn Fn(TcpStream) + Send + Sync> = Arc::new(move |stream| {
            let conn = forward_conn.clone();
            tokio::spawn(async move {
                match conn
                    .open_direct_tcpip("127.0.0.1", echo_port, "127.0.0.1", forward_port)
                    .await
                {
                    Ok(channel) => bridge_forward(stream, channel, "ssh-e2e".to_string()).await,
                    Err(err) => {
                        crate::log_line(&format!("ssh-e2e: direct-tcpip 失败：{err}"));
                        drop(stream);
                    }
                }
            });
        });
        let forward_task = spawn_forward_accept(forward_listener, forward_stop_rx, forward_handler);

        let mut forwarded = TcpStream::connect(("127.0.0.1", forward_port))
            .await
            .expect("连接本地转发端口");
        forwarded
            .write_all(b"ping-through-forward\n")
            .await
            .expect("写入转发");
        let mut echo_buffer = vec![0u8; 64];
        let read = tokio::time::timeout(Duration::from_secs(15), forwarded.read(&mut echo_buffer))
            .await
            .expect("转发回显超时")
            .expect("读取转发回显");
        assert_eq!(
            &echo_buffer[..read],
            b"ping-through-forward\n",
            "经 SSH direct-tcpip 的数据应原样回显"
        );
        drop(forwarded);

        // 删除（停止接受循环）后本地监听端口应释放。
        let _ = forward_stop.send(true);
        let _ = tokio::time::timeout(Duration::from_secs(5), forward_task).await;
        let mut released = false;
        for _ in 0..100 {
            match TcpListener::bind(("127.0.0.1", forward_port)).await {
                Ok(listener) => {
                    drop(listener);
                    released = true;
                    break;
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(20)).await,
            }
        }
        assert!(released, "停止转发后本地端口应释放");
        echo_task.abort();

        // 断开：通道关闭 → RPC 标记关闭、后续请求立刻报可读错误。
        ssh::disconnect_session(&ssh_state, &established.session_id).await;
        let mut closed = false;
        for _ in 0..100 {
            if boot.rpc.is_closed() {
                closed = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(closed, "断开后 RPC 通道应标记为关闭");
        let err = boot
            .rpc
            .request_value(
                METHOD_SERVER_INFO,
                serde_json::json!({}),
                Duration::from_secs(5),
            )
            .await
            .expect_err("断开后请求应失败");
        assert!(err.contains("已关闭") || err.contains("重新连接"), "{err}");

        // 收尾：停测试 SSH 服务与 exec 桥接。
        let _ = node.kill().await;
        let _ = node.wait().await;
        bridge_task.abort();
        let _ = std::fs::remove_dir_all(&fs_dir);
        let _ = std::fs::remove_dir_all(&state_dir);
    }

    /// 测试用 exec 桥接：脚手架把启动 server 的 exec 通道桥到这里的 TCP，
    /// 本函数对每个连接 spawn 一次「已上传」的 server 二进制（stdio 直通）。
    fn spawn_exec_bridge(listener: TcpListener, uploaded: PathBuf) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move {
            loop {
                let Ok((socket, _peer)) = listener.accept().await else {
                    break;
                };
                let uploaded = uploaded.clone();
                tokio::spawn(async move {
                    if !uploaded.is_file() {
                        crate::log_line(&format!(
                            "ssh-e2e: 已上传的 server 不存在：{}",
                            uploaded.display()
                        ));
                        return;
                    }
                    let mut child = match tokio::process::Command::new(&uploaded)
                        .arg("--stdio")
                        .stdin(std::process::Stdio::piped())
                        .stdout(std::process::Stdio::piped())
                        .stderr(std::process::Stdio::null())
                        .spawn()
                    {
                        Ok(child) => child,
                        Err(err) => {
                            crate::log_line(&format!("ssh-e2e: 启动已上传 server 失败：{err}"));
                            return;
                        }
                    };
                    let mut stdin = child.stdin.take().expect("stdin");
                    let mut stdout = child.stdout.take().expect("stdout");
                    let (mut sock_read, mut sock_write) = socket.into_split();

                    let upstream = async {
                        let mut buffer = vec![0u8; 16 * 1024];
                        loop {
                            match sock_read.read(&mut buffer).await {
                                Ok(0) | Err(_) => {
                                    let _ = stdin.shutdown().await;
                                    break;
                                }
                                Ok(read) => {
                                    if stdin.write_all(&buffer[..read]).await.is_err() {
                                        break;
                                    }
                                    let _ = stdin.flush().await;
                                }
                            }
                        }
                    };
                    let downstream = async {
                        let mut buffer = vec![0u8; 16 * 1024];
                        loop {
                            match stdout.read(&mut buffer).await {
                                Ok(0) | Err(_) => break,
                                Ok(read) => {
                                    if sock_write.write_all(&buffer[..read]).await.is_err() {
                                        break;
                                    }
                                }
                            }
                        }
                    };
                    tokio::join!(upstream, downstream);
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                });
            }
        })
    }

    /// 测试用：本机已构建的 server 二进制（release 任务会把它拷进 resources）。
    fn test_server_binary() -> Option<PathBuf> {
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let resources = manifest.join("resources").join("digwriter-server");
        let mut candidates = Vec::new();
        if cfg!(windows) {
            candidates.push(resources.join("digwriter-server-windows-x64.exe"));
            candidates.push(
                manifest
                    .join("target")
                    .join("release")
                    .join("digwriter-server.exe"),
            );
        } else {
            candidates.push(resources.join("digwriter-server-linux-x64"));
            candidates.push(
                manifest
                    .join("target")
                    .join("x86_64-unknown-linux-musl")
                    .join("release")
                    .join("digwriter-server"),
            );
            candidates.push(
                manifest
                    .join("target")
                    .join("release")
                    .join("digwriter-server"),
            );
        }
        candidates.into_iter().find(|path| path.is_file())
    }

    /// 单线程 runtime 里 block_on（避免在 sync 测试里手工构造 future 的额外依赖）。
    fn futures_lite_block_on<F: std::future::Future>(future: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime")
            .block_on(future)
    }
}

#[cfg(test)]
#[path = "remote_live.rs"]
pub(crate) mod live;
