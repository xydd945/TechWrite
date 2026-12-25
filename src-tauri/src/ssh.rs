//! SSH/SFTP remote workspace: connect, browse, open/edit remote markdown,
//! download and upload files. Connection profiles and host-key fingerprints are
//! stored under the app data directory; remembered passwords / passphrases are
//! optional and encrypted at rest with Windows DPAPI (current user only).

use base64::Engine as _;
use russh::client::{self, ChannelOpenHandle, Handle};
use russh::keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{Channel, ChannelMsg, ChannelOpenFailure};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicU32, AtomicU16, Ordering};
use zeroize::{Zeroize, Zeroizing};
#[path = "ssh_trust.rs"]
pub(crate) mod trust;
#[cfg(test)]
#[path="ssh_lab.rs"]
pub(crate) mod lab;
#[path="ssh_pty.rs"]
pub(crate) mod pty;
use std::time::Duration;
use tauri::{Manager, State};
use tokio::io::AsyncWriteExt;
#[cfg(test)]
use tokio::io::AsyncReadExt;

const CONNECT_TIMEOUT_SECS: u64 = 20;
const OP_TIMEOUT_SECS: u64 = 60;
/// 一次性 exec（平台探测、chmod 等）的超时。
const EXEC_TIMEOUT_SECS: u64 = 30;
/// 一次性 exec 采集的 stdout/stderr 上限（每路）。
const MAX_EXEC_CAPTURE_BYTES: usize = 64 * 1024;
#[path = "ssh_transfer.rs"]
mod transfer;
const MAX_WALK_ENTRIES: usize = 20_000;
const MAX_WALK_DEPTH: usize = 32;

/// X11 通道桥接目标端口的兜底值（display `:0`）。真实端口由 `xserver::local_port()`
/// 动态给出：6000 被别的进程占用时，内置 VcXsrv 会顺延到 6001..6019。
/// 保留常量只给测试构造 ClientHandler 用（生产路径必须走 `local_port()`）。
#[cfg(test)]
pub(crate) const X11_LOCAL_PORT: u16 = crate::xserver::X_PORT;
/// RFC 4254 §6.3.1：OpenSSH 走 `MIT-MAGIC-COOKIE-1`，cookie 由 sshd 生成后下发，
/// 客户端这里给空串即可（本地 VcXsrv 以 `-ac` 关闭访问控制）。
const X11_AUTH_PROTOCOL: &str = "MIT-MAGIC-COOKIE-1";
const X11_AUTH_COOKIE: &str = "";
const X11_SCREEN_NUMBER: u32 = 0;
/// 等 sshd 对 x11-req 回 CHANNEL_SUCCESS/CHANNEL_FAILURE 的上限。
const X11_REQ_TIMEOUT_SECS: u64 = 6;
/// 反向隧道在远端 loopback 上申请的端口（= display `:0`，最干净的 DISPLAY 值）。
/// 被占用时退化为 `0`，让 sshd 随机分配，DISPLAY 随之变成 `localhost:<port-6000>.0`。
const X11_TUNNEL_BIND: &str = "127.0.0.1";
const X11_TUNNEL_PORT: u32 = crate::xserver::X_PORT as u32;

/// 远端会话的 X11 转发状态（随 Remote-SSH 连接结果返回给前端，也写进日志）。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct X11ForwardInfo {
    /// ok = sshd 已接受 x11-req；denied = sshd 拒绝；off = 本机 X Server 未运行；error = 请求/应答异常
    pub state: String,
    pub detail: String,
}

impl X11ForwardInfo {
    pub(crate) fn off(detail: impl Into<String>) -> Self {
        Self {
            state: "off".to_string(),
            detail: detail.into(),
        }
    }

    fn new(state: &str, detail: impl Into<String>) -> Self {
        Self {
            state: state.to_string(),
            detail: detail.into(),
        }
    }

    /// 反向隧道建立成功：DISPLAY 由本机固定给出（`localhost:<n>.0`），
    /// 不随 sshd 的会话编号漂移，也不受 `X11Forwarding`/`xauth` 影响。
    pub(crate) fn tunnel(display: &str, remote_port: u32) -> Self {
        Self::new(
            "ok",
            format!(
                "X11 反向隧道 远端 127.0.0.1:{remote_port} ↔ 本机 X Server（DISPLAY={display}）"
            ),
        )
    }
}

/// X11 通道 ↔ 本地 X Server 的双向桥接。抽成泛型，单测用 `tokio::io::duplex` 假通道。
async fn bridge_x11_stream<A, B>(mut channel_side: A, mut x11_side: B) -> std::io::Result<()>
where
    A: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
    B: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    tokio::io::copy_bidirectional(&mut channel_side, &mut x11_side)
        .await
        .map(|_| ())
}

/// 在已打开的远端会话通道上请求 X11 转发（客户端 → 服务端 `x11-req`）。
///
/// 必须在 `exec`/`shell` 之前调用：sshd 只对请求成功的会话注入 `DISPLAY`/`XAUTHORITY`，
/// 远端 terminal 里启动的 GUI 程序才会把 X11 协议回连到我们（`x11` 通道 → 本地 VcXsrv）。
pub(crate) async fn request_x11_forward(channel: &mut Channel<client::Msg>) -> X11ForwardInfo {
    if let Err(err) = channel
        .request_x11(
            true,
            false,
            X11_AUTH_PROTOCOL,
            X11_AUTH_COOKIE,
            X11_SCREEN_NUMBER,
        )
        .await
    {
        return X11ForwardInfo::new("error", format!("发送 x11-req 失败：{err}"));
    }
    let reply = tokio::time::timeout(Duration::from_secs(X11_REQ_TIMEOUT_SECS), async {
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Success) => return Ok(()),
                Some(ChannelMsg::Failure) => {
                    return Err(
                        "sshd 拒绝 X11 转发（请确认远端 sshd_config: X11Forwarding yes）".to_string(),
                    )
                }
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                    return Err("会话在 x11-req 应答前关闭".to_string())
                }
                // 同一通道上此时不会有别的业务消息（exec 还没发），忽略其余即可。
                Some(_) => continue,
            }
        }
    })
    .await;
    match reply {
        Err(_) => X11ForwardInfo::new(
            "error",
            format!("等待 x11-req 应答超时（{X11_REQ_TIMEOUT_SECS}s）"),
        ),
        Ok(Ok(())) => {
            X11ForwardInfo::new("ok", "sshd 已接受 X11 转发（DISPLAY 由 sshd 注入远端会话）")
        }
        Ok(Err(detail)) => X11ForwardInfo::new("denied", detail),
    }
}

/// Shared handler: verifies the server key against the stored fingerprint.
struct ClientHandler {
    expected: Option<String>,
    approved: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
    /// 远端 x11 通道要桥接到的本机端口（生产恒为内置 VcXsrv 的 6000；测试可注入临时端口）。
    x11: Arc<ForwardPolicy>,
}

#[derive(Default)]
struct ForwardPolicy {
    port: AtomicU16,
    tunnel: AtomicU32,
    closed: Arc<tokio::sync::Notify>,
}

/// A previous pin always takes priority. A first-use confirmation applies
/// exclusively to the key displayed in the prompt, even if DNS changed.
fn host_key_trusted(expected: Option<&str>, actual: &str, approved: Option<&str>) -> bool {
    !actual.is_empty() && expected.or(approved) == Some(actual)
}

/// 把一条远端通道（`x11` 或我们请求的 `forwarded-tcpip`）接到本机 X Server。
///
/// 本机 X Server 没起（或端口连不上）时直接拒绝该通道（CHANNEL_OPEN_FAILURE），
/// 远端 X 客户端会立刻看到「Connection refused」，而不是卡在等待里。
async fn accept_x11_channel(
    channel: Channel<client::Msg>,
    reply: ChannelOpenHandle,
    x11_port: u16,
    label: String,
) {
    match tokio::net::TcpStream::connect(("127.0.0.1", x11_port)).await {
        Ok(x11_stream) => {
            reply.accept().await;
            tokio::spawn(async move {
                let channel_stream = channel.into_stream();
                match bridge_x11_stream(channel_stream, x11_stream).await {
                    Ok(()) => crate::log_line(&format!("ssh: X11 通道结束（远端 {label}）")),
                    Err(err) => {
                        crate::log_line(&format!("ssh: X11 通道异常断开（远端 {label}）：{err}"))
                    }
                }
            });
        }
        Err(err) => {
            crate::log_line(&format!(
                "ssh: 拒绝 X11 通道（本地 X Server 未就绪，127.0.0.1:{x11_port} 连接失败）：{err}"
            ));
            reply
                .reject(ChannelOpenFailure::AdministrativelyProhibited)
                .await;
        }
    }
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn disconnected(&mut self, reason:client::DisconnectReason<Self::Error>) -> Result<(),Self::Error> {
        self.x11.closed.notify_one();
        match reason {
            client::DisconnectReason::ReceivedDisconnect(_)=>Ok(()),
            client::DisconnectReason::Error(e)=>Err(e),
        }
    }

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = server_public_key.public_key();
        let fp = key.fingerprint(HashAlg::Sha256).to_string();
        if let Ok(mut slot) = self.seen.lock() {
            *slot = Some(fp.clone());
        }
        Ok(host_key_trusted(
            self.expected.as_deref(),
            &fp,
            self.approved.as_deref(),
        ))
    }

    /// 服务端打开 X11 通道（sshd 收到远端 X 客户端回连后）：
    /// 桥接到本机内置 X Server（`127.0.0.1:6000`）。
    ///
    /// 本机 X Server 没起（或端口连不上）时直接拒绝该通道（CHANNEL_OPEN_FAILURE），
    /// 远端 X 客户端会立刻看到「Connection refused」，而不是卡在等待里。
    async fn server_channel_open_x11(
        &mut self,
        channel: Channel<client::Msg>,
        originator_address: &str,
        originator_port: u32,
        reply: ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let x11_port = self.x11.port.load(Ordering::Acquire);
        if x11_port == 0 || self.x11.tunnel.load(Ordering::Acquire) != 0 {
            reply.reject(ChannelOpenFailure::AdministrativelyProhibited).await;
            return Ok(());
        }
        let label = format!("{originator_address}:{originator_port}");
        accept_x11_channel(channel, reply, x11_port, label).await;
        Ok(())
    }

    /// 服务端打开反向 TCP 转发通道（正是我们请求的 `tcpip-forward 127.0.0.1:<port>`）：
    /// 远端进程连 `127.0.0.1:<port>`，这里桥接到本机 X Server。
    ///
    /// 这条路不经过 sshd 的 X11 子系统，所以 `X11Forwarding no`、缺 `xauth`、
    /// 会话数超限都不影响——「无感 DISPLAY」就落在这里。
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<client::Msg>,
        connected_address: &str,
        connected_port: u32,
        originator_address: &str,
        originator_port: u32,
        reply: ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let label = format!(
            "{originator_address}:{originator_port} → {connected_address}:{connected_port}"
        );
        let x11_port = self.x11.port.load(Ordering::Acquire);
        let expected = self.x11.tunnel.load(Ordering::Acquire);
        if x11_port==0 || expected==0 || expected!=connected_port || connected_address!=X11_TUNNEL_BIND {
            reply.reject(ChannelOpenFailure::AdministrativelyProhibited).await;
            return Ok(());
        }
        accept_x11_channel(channel, reply, x11_port, label).await;
        Ok(())
    }
}

struct SshInner {
    handle: Handle<ClientHandler>,
    sftp: SftpSession,
    home: String,
}

pub(crate) struct SshConn {
    writes: tokio::sync::Mutex<()>,
    shells: pty::Shells,
    x11: Arc<ForwardPolicy>,
    inner: tokio::sync::RwLock<SshInner>,
}

/// 一次性 exec 的采集结果（bootstrap 的平台探测、Unix chmod 回退等使用）。
pub(crate) struct ExecCapture {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

impl SshConn {
    pub(crate) fn closed(&self)->Arc<tokio::sync::Notify> {
        self.x11.closed.clone()
    }

    pub(crate) fn allow_display(&self, port: u16) {
        self.x11.port.store(port,Ordering::Release);
    }

    pub(crate) async fn alive(&self) -> bool {
        !self.inner.read().await.handle.is_closed()
    }

    /// 在远端 loopback 上开一条反向 TCP 转发：远端 `127.0.0.1:<port>` ↔ 本机 X Server。
    ///
    /// 这是「无感 DISPLAY」的地基，取代对 sshd X11 子系统的依赖：
    /// 不要求 `X11Forwarding yes`，不依赖 `xauth`，也不受 display 编号随会话漂移、
    /// `MaxSessions` 上限的影响。先申请 6000（得到干净的 `DISPLAY=localhost:0.0`），
    /// 被占用时退化为让 sshd 随机分配端口。
    ///
    /// 返回远端实际监听的端口，调用方据此换算 DISPLAY（`6000 + n` ↔ `:n`）。
    pub(crate) async fn forward_x11_tunnel(&self) -> Result<u32, String> {
        let inner = self.inner.read().await;
        if inner.handle.is_closed() {
            return Err("SSH 连接已断开，请重新连接".to_string());
        }
        let mut last = String::from("未知原因");
        for port in [X11_TUNNEL_PORT, 0u32] {
            match inner.handle.tcpip_forward(X11_TUNNEL_BIND, port).await {
                Ok(bound) => {
                    let bound = if bound==0 {port} else {bound};
                    if bound==0 { continue; }
                    self.x11.tunnel.store(bound,Ordering::Release);
                    crate::log_line(&format!(
                        "ssh: X11 反向隧道已建立：远端 127.0.0.1:{bound} → 本机 127.0.0.1:{}",
                        crate::xserver::local_port()
                    ));
                    return Ok(bound);
                }
                Err(err) => last = err.to_string(),
            }
        }
        drop(inner);
        Err(format!(
            "远端拒绝 TCP 反向转发（检查 sshd 的 AllowTcpForwarding / DisableForwarding）：{last}"
        ))
    }

    /// 在同一个 SSH 连接上打开一条 exec 通道（bootstrap 启动 remote server 用），
    /// 可选在 exec 之前请求 X11 转发。
    ///
    /// 正常路径已改走 [`SshConn::forward_x11_tunnel`]（反向 TCP 转发 + 显式 DISPLAY），
    /// 这里的 `x11-req` 只作为 sshd 禁止 TCP 转发时的兜底：`x11_forward = true` 时先在会话
    /// 通道上发 `x11-req`，sshd 接受后会为该会话注入
    /// `DISPLAY`/`XAUTHORITY`，随后 exec 的进程（remote server）及其 PTY shell 继承这套环境，
    /// 远端 terminal 里的 xclock 之类就会回连到本机 VcXsrv。
    ///
    /// 返回后不再持有连接锁，调用方可以直接读写通道。
    pub(crate) async fn open_exec_channel_x11(
        &self,
        command: &str,
        x11_forward: bool,
    ) -> Result<(Channel<client::Msg>, X11ForwardInfo), String> {
        let inner = self.inner.read().await;
        if inner.handle.is_closed() {
            return Err("SSH 连接已断开，请重新连接".to_string());
        }
        let mut channel = inner
            .handle
            .channel_open_session()
            .await
            .map_err(|e| format!("打开远端会话通道失败：{e}"))?;
        let x11 = if x11_forward {
            let info = request_x11_forward(&mut channel).await;
            crate::log_line(&format!("ssh: X11 转发 {}", info.detail));
            info
        } else {
            X11ForwardInfo::off("内置 X Server 未运行：先点终端面板 X11 启动，再重连本会话")
        };
        channel
            .exec(true, command.as_bytes().to_vec())
            .await
            .map_err(|e| format!("启动远端命令失败：{e}"))?;
        Ok((channel, x11))
    }

    /// 执行一条命令，采集 stdout/stderr（各自有界）并等待退出码。
    ///
    /// 只用于短小的探测类命令；业务命令走 remote.rs 的 NDJSON RPC 通道。
    pub(crate) async fn exec_capture(&self, command: &str) -> Result<ExecCapture, String> {
        let inner = self.inner.read().await;
        if inner.handle.is_closed() {
            return Err("SSH 连接已断开，请重新连接".to_string());
        }
        let mut channel = inner
            .handle
            .channel_open_session()
            .await
            .map_err(|e| format!("打开远端会话通道失败：{e}"))?;
        channel
            .exec(true, command.as_bytes().to_vec())
            .await
            .map_err(|e| format!("启动远端命令失败：{e}"))?;

        let mut stdout: Vec<u8> = Vec::new();
        let mut stderr: Vec<u8> = Vec::new();
        let mut code: i32 = -1;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(EXEC_TIMEOUT_SECS);
        loop {
            match tokio::time::timeout_at(deadline, channel.wait()).await {
                Err(_) => {
                    let _ = channel.close().await;
                    return Err(format!("远端命令超时（{EXEC_TIMEOUT_SECS}s）：{command}"));
                }
                Ok(None) => break,
                Ok(Some(message)) => match message {
                    ChannelMsg::Data { data } => {
                        if stdout.len() < MAX_EXEC_CAPTURE_BYTES {
                            let room = MAX_EXEC_CAPTURE_BYTES - stdout.len();
                            stdout.extend_from_slice(&data[..data.len().min(room)]);
                        }
                    }
                    ChannelMsg::ExtendedData { data, .. } => {
                        if stderr.len() < MAX_EXEC_CAPTURE_BYTES {
                            let room = MAX_EXEC_CAPTURE_BYTES - stderr.len();
                            stderr.extend_from_slice(&data[..data.len().min(room)]);
                        }
                    }
                    ChannelMsg::ExitStatus { exit_status } => code = exit_status as i32,
                    ChannelMsg::ExitSignal { .. } => code = -1,
                    ChannelMsg::Eof | ChannelMsg::Close => break,
                    _ => {}
                },
            }
        }
        let _ = channel.close().await;
        Ok(ExecCapture {
            code,
            stdout: String::from_utf8_lossy(&stdout).to_string(),
            stderr: String::from_utf8_lossy(&stderr).to_string(),
        })
    }

    /// 确保远端目录存在（单层，已存在且是目录视为成功）。
    pub(crate) async fn ensure_dir(&self, remote_dir: &str) -> Result<(), String> {
        let inner = self.inner.read().await;
        op_timeout(async {
            match inner.sftp.create_dir(remote_dir).await {
                Ok(()) => Ok(()),
                Err(err) => match inner.sftp.try_exists(remote_dir).await {
                    Ok(true) => Ok(()),
                    _ => Err(format!("创建远端目录失败（{remote_dir}）：{err}")),
                },
            }
        })
        .await
    }

    /// Publish the agent only after the upload has been acknowledged. A running
    /// Windows executable cannot be replaced. Reuse it only after verifying bytes.
    pub(crate) async fn write_bytes(&self, remote_path: &str, bytes: &[u8]) -> Result<(), String> {
        let _guard = self.writes.lock().await;
        let inner = self.inner.read().await;
        let sftp = &inner.sftp;
        let same_size = sftp.symlink_metadata(remote_path).await.is_ok_and(|m|
            !m.is_symlink() && m.size == Some(bytes.len() as u64));
        if same_size && transfer::revision(sftp, remote_path).await? == transfer::hash(bytes) {
            return Ok(());
        }
        let saved = transfer::replace(sftp, remote_path, bytes, bytes.len() as u64, Default::default()).await?;
        if saved.conflict { return Err("远端服务文件已变化，请重试".into()); }
        Ok(())
    }

    /// 设置远端文件权限位（Unix）；Windows 远端通常会忽略或返回错误，调用方按需回退。
    pub(crate) async fn set_permissions(&self, remote_path: &str, mode: u32) -> Result<(), String> {
        let inner = self.inner.read().await;
        let attrs = russh_sftp::protocol::FileAttributes {
            permissions: Some(mode),
            ..Default::default()
        };
        op_timeout(async {
            inner
                .sftp
                .set_metadata(remote_path, attrs)
                .await
                .map_err(|e| format!("设置远端文件权限失败：{e}"))
        })
        .await
    }

    /// 在同一个 SSH 连接上开一条 `direct-tcpip` 通道（端口转发用，RFC 4254 §7.2）。
    ///
    /// `host`/`port` 是**远端**要连接的目标，`origin`/`origin_port` 是本地这一侧的原地址
    /// （写 `127.0.0.1` 与本地监听端口），仅用于远端日志/ACL。返回的通道由调用方
    /// 读写并负责关闭；远端拒绝连接时这里返回可读错误。
    pub(crate) async fn open_direct_tcpip(
        &self,
        host: &str,
        port: u16,
        origin: &str,
        origin_port: u16,
    ) -> Result<Channel<client::Msg>, String> {
        let inner = self.inner.read().await;
        if inner.handle.is_closed() {
            return Err("SSH 连接已断开，请重新连接".to_string());
        }
        op_timeout(async {
            inner
                .handle
                .channel_open_direct_tcpip(host, u32::from(port), origin, u32::from(origin_port))
                .await
                .map_err(|e| format!("远端拒绝连接 {host}:{port}：{e}"))
        })
        .await
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshProfile {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    pub user: String,
    #[serde(default = "default_auth")]
    pub auth: String,
    #[serde(default)]
    pub key_path: String,
    #[serde(default)]
    pub x11: bool,
    #[serde(default)]
    pub sftp_only: bool,
    #[serde(default="default_open_shell")]
    pub open_shell: bool,
}

fn default_open_shell()->bool {true}

fn default_port() -> u16 {
    22
}

fn default_auth() -> String {
    "password".to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectRequest {
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    pub user: String,
    #[serde(default = "default_auth")]
    pub auth: String,
    #[serde(default)]
    pub key_path: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub key_passphrase: String,
    #[serde(flatten)]
    pub policy: trust::Policy,
}

impl Drop for SshConnectRequest {
    fn drop(&mut self) {
        self.password.zeroize();
        self.key_passphrase.zeroize();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectResult {
    pub credential_warning: Option<String>,
    pub session_id: String,
    pub home: String,
    pub host_fingerprint: String,
    pub host_key_new: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub mtime: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDoc {
    pub revision: String,
    pub content: String,
    pub mtime: u64,
    pub size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWriteResult {
    pub revision: Option<String>,
    pub conflict: bool,
    pub mtime: u64,
    pub size: u64,
}

pub struct SshState {
    storage_issue: Option<String>,
    dir: PathBuf,
    sessions: Mutex<HashMap<String, Arc<SshConn>>>,
    profiles: Mutex<Vec<SshProfile>>,
    known_hosts: Mutex<HashMap<String, String>>,
    secrets: Mutex<HashMap<String, String>>,
}

impl SshState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("无法定位应用数据目录: {e}"))?;
        Self::with_dir(dir)
    }

    /// 用显式目录构造（测试与其他入口共用）；凭据经 DPAPI 封装后写入同目录的 ssh-secrets.json。
    pub(crate) fn with_dir(dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&dir).map_err(|e| format!("无法创建应用数据目录: {e}"))?;
        let mut storage_issue=None;
        let profiles = read_json(&dir.join("ssh-profiles.json"),&mut storage_issue);
        let known_hosts = read_json(&dir.join("ssh-known-hosts.json"),&mut storage_issue);
        let secrets = read_json(&dir.join("ssh-secrets.json"),&mut storage_issue);
        Ok(Self {
            storage_issue,
            dir,
            sessions: Mutex::new(HashMap::new()),
            profiles: Mutex::new(profiles),
            known_hosts: Mutex::new(known_hosts),
            secrets: Mutex::new(secrets),
        })
    }

    fn persist_profiles(&self, items: &[SshProfile]) -> Result<(), String> {
        write_json(&self.dir.join("ssh-profiles.json"), items)
    }

    fn persist_known_hosts(&self, items: &HashMap<String, String>) -> Result<(), String> {
        write_json(&self.dir.join("ssh-known-hosts.json"), items)
    }

    fn persist_secrets(&self, items: &HashMap<String, String>) -> Result<(), String> {
        write_json(&self.dir.join("ssh-secrets.json"), items)
    }
}

const SECRET_ENTROPY: &[u8] = b"DigWriter SSH Secret v1";

#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            p_data_in: *const DataBlob,
            sz_data_descr: *const u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *const c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
    }
    let mut input = DataBlob {
        cb_data: data.len() as u32,
        pb_data: data.as_ptr() as *mut u8,
    };
    let mut entropy = DataBlob {
        cb_data: SECRET_ENTROPY.len() as u32,
        pb_data: SECRET_ENTROPY.as_ptr() as *mut u8,
    };
    let mut out = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &mut input,
            std::ptr::null(),
            &mut entropy,
            std::ptr::null_mut(),
            std::ptr::null(),
            0x1, // CRYPTPROTECT_UI_FORBIDDEN
            &mut out,
        )
    };
    if ok == 0 {
        return Err("DPAPI 加密失败".to_string());
    }
    let result = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) }.to_vec();
    unsafe {
        LocalFree(out.pb_data as *mut c_void);
    }
    Ok(result)
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptUnprotectData(
            p_data_in: *const DataBlob,
            ppsz_data_descr: *mut *mut u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *const c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
    }
    let mut input = DataBlob {
        cb_data: data.len() as u32,
        pb_data: data.as_ptr() as *mut u8,
    };
    let mut entropy = DataBlob {
        cb_data: SECRET_ENTROPY.len() as u32,
        pb_data: SECRET_ENTROPY.as_ptr() as *mut u8,
    };
    let mut out = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &mut input,
            std::ptr::null_mut(),
            &mut entropy,
            std::ptr::null_mut(),
            std::ptr::null(),
            0x1,
            &mut out,
        )
    };
    if ok == 0 {
        return Err("DPAPI 解密失败（凭据可能来自其他用户或机器）".to_string());
    }
    let decrypted = unsafe { std::slice::from_raw_parts_mut(out.pb_data,out.cb_data as usize) };
    let result = decrypted.to_vec();
    decrypted.zeroize();
    unsafe { LocalFree(out.pb_data as *mut c_void); }
    Ok(result)
}

fn seal_secret(plain: &str) -> Result<String, String> {
    #[cfg(windows)]
    {
        let raw = dpapi_protect(plain.as_bytes())?;
        Ok(format!(
            "dpapi:{}",
            base64::engine::general_purpose::STANDARD.encode(raw)
        ))
    }
    #[cfg(not(windows))]
    {
        let _ = plain;
        Err("本平台没有可用的系统凭据保护，本次仅用于认证".into())
    }
}

fn unseal_secret(stored: &str) -> Result<String, String> {
    if let Some(encoded) = stored.strip_prefix("dpapi:") {
        let raw = base64::engine::general_purpose::STANDARD
            .decode(encoded.as_bytes())
            .map_err(|e| format!("凭据数据损坏：{e}"))?;
        #[cfg(windows)]
        {
            let bytes = dpapi_unprotect(&raw)?;
            return String::from_utf8(bytes).map_err(|_| "凭据不是有效的 UTF-8".to_string());
        }
        #[cfg(not(windows))]
        {
            return Err("当前平台无法解密 DPAPI 凭据".to_string());
        }
    }
    Err("旧版凭据没有绑定主机指纹，请重新输入".into())
}

// Broken host records must not turn a known host into a silently new one.
fn read_json<T: for<'de> Deserialize<'de> + Default>(path:&Path,issue:&mut Option<String>) -> T {
    let error=match fs::read(path) {
        Ok(bytes)=>match serde_json::from_slice(&bytes) {
            Ok(value)=>return value,
            Err(_)=>"格式损坏",
        },
        Err(err) if err.kind()==std::io::ErrorKind::NotFound =>return T::default(),
        Err(_)=>"文件不可读",
    };
    issue.get_or_insert_with(||format!("{}（{error}）",path.file_name().unwrap_or_default().to_string_lossy()));
    T::default()
}

fn write_json<T: Serialize + ?Sized>(path: &Path, value: &T) -> Result<(), String> {
    let body = serde_json::to_vec_pretty(value).map_err(|e| format!("序列化失败: {e}"))?;
    crate::document_io::atomic(path, &body)
}

fn host_key_id(host: &str, port: u16) -> String {
    format!("{}:{}", host.trim().to_lowercase(), port)
}

/// Windows 远端风格的绝对路径：`C:/x`、`C:\x`（盘符）或 `\\server\share`（UNC）。
///
/// Windows 远端的 home 是 `C:/Users/...`，`fs.list` 之类的返回路径也是这种形态；
/// 若按 POSIX 规则把它当相对路径拼上 home，路径就会被拼坏。
fn is_windows_abs_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    if bytes.len() >= 2 && bytes[0] == b'\\' && bytes[1] == b'\\' {
        return true;
    }
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

pub(crate) fn remote_abs(path: &str, home: &str) -> String {
    let p = path.trim();
    if p.is_empty() || p == "~" {
        return home.to_string();
    }
    if let Some(rest) = p.strip_prefix("~/") {
        return format!("{}/{}", home.trim_end_matches('/'), rest);
    }
    if p.starts_with('/') || is_windows_abs_path(p) {
        return p.to_string();
    }
    format!("{}/{}", home.trim_end_matches('/'), p)
}

fn remote_join(dir: &str, name: &str) -> String {
    format!("{}/{}", dir.trim_end_matches('/'), name)
}

fn safe_component(name: &str) -> String {
    let cleaned = name.replace(['\\', '/', ':'], "_");
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "_".to_string()
    } else {
        cleaned
    }
}

fn meta_mtime(meta: &russh_sftp::protocol::FileAttributes) -> u64 {
    meta.mtime.unwrap_or(0) as u64
}

pub(crate) async fn conn_for(state: &SshState, session_id: &str) -> Result<Arc<SshConn>, String> {
    let sessions = state
        .sessions
        .lock()
        .map_err(|_| "SSH 状态锁不可用".to_string())?;
    sessions
        .get(session_id)
        .cloned()
        .ok_or_else(|| "连接已断开，请重新连接".to_string())
}

async fn op_timeout<T>(
    fut: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    match tokio::time::timeout(Duration::from_secs(OP_TIMEOUT_SECS), fut).await {
        Ok(result) => result,
        Err(_) => Err("远端操作超时".to_string()),
    }
}

#[tauri::command]
pub fn ssh_profile_list(state: State<'_, SshState>) -> Result<Vec<SshProfile>, String> {
    state.intact()?;
    let items = state
        .profiles
        .lock()
        .map_err(|_| "SSH 状态锁不可用".to_string())?;
    Ok(items.clone())
}

#[tauri::command]
pub fn ssh_profile_save(
    state: State<'_, SshState>,
    mut profile: SshProfile,
) -> Result<SshProfile, String> {
    state.intact()?;
    profile.host = profile.host.trim().to_string();
    profile.user = profile.user.trim().to_string();
    profile.key_path = profile.key_path.trim().to_string();
    if profile.name.trim().is_empty() {
        profile.name = if profile.host.is_empty() {
            "远端".to_string()
        } else {
            format!("{}@{}", profile.user, profile.host)
        };
    }
    if profile.host.is_empty() {
        return Err("主机地址不能为空".to_string());
    }
    if profile.user.is_empty() {
        return Err("用户名不能为空".to_string());
    }
    if profile.port == 0 {
        profile.port = 22;
    }
    if profile.auth != "key" {
        profile.auth = "password".to_string();
    }
    let mut items = state
        .profiles
        .lock()
        .map_err(|_| "SSH 状态锁不可用".to_string())?;
    let mut next=items.clone();
    if profile.id.is_empty() {
        profile.id = uuid::Uuid::new_v4().to_string();
        next.push(profile.clone());
    } else if let Some(slot) = next.iter_mut().find(|item| item.id == profile.id) {
        if !profile.host.eq_ignore_ascii_case(&slot.host) || profile.port!=slot.port ||
            profile.user!=slot.user || profile.auth!=slot.auth || profile.key_path!=slot.key_path {
            state.forget_profile(slot)?;
        }
        *slot = profile.clone();
    } else {
        next.push(profile.clone());
    }
    state.persist_profiles(&next)?;
    *items=next;
    Ok(profile)
}

#[tauri::command]
pub fn ssh_profile_delete(state: State<'_, SshState>, id: String) -> Result<(), String> {
    state.intact()?;
    let mut items = state
        .profiles
        .lock()
        .map_err(|_| "SSH 状态锁不可用".to_string())?;
    let mut next=items.clone();
    if let Some(profile) = next.iter().find(|item|item.id==id) {state.forget_profile(profile)?;}
    next.retain(|item| item.id != id);
    state.persist_profiles(&next)?;
    *items=next;
    Ok(())
}

#[tauri::command]
pub async fn ssh_connect(
    app:tauri::AppHandle,
    state: State<'_, SshState>,
    request: SshConnectRequest,
) -> Result<SshConnectResult, String> {
    let result=establish(&state, &request).await?;
    let conn=conn_for(&state,&result.session_id).await?;
    crate::remote::watch_sftp(app,result.session_id.clone(),conn.closed());
    Ok(result)
}

/// 建立一条 SSH 连接（TCP/握手/认证/SFTP 子系统/home/known_hosts），并把会话登记进
/// [`SshState`]（`SshState::sessions`），返回会话 id。
///
/// `ssh_connect` 与 Remote-SSH 的 `remote_connect` 共用这一份实现，因此认证方式、
/// 主机指纹校验与凭据使用（默认限本次，显式选择后绑定本地账户）
/// 的策略对两条路径完全一致。成功后 SFTP 子系统立即可用，供浏览/上传/下载与
/// bootstrap 的 server 上传复用同一条连接。
pub(crate) async fn establish(
    state: &SshState,
    request: &SshConnectRequest,
) -> Result<SshConnectResult, String> {
    tokio::time::timeout(Duration::from_secs(45), authenticate(state,request))
        .await.map_err(|_|"连接超时，SSH 认证或 SFTP 初始化没有响应".to_string())?
}

async fn authenticate(
    state: &SshState,
    request: &SshConnectRequest,
) -> Result<SshConnectResult, String> {
    state.intact()?;
    let host = request.host.trim().to_string();
    let user = request.user.trim().to_string();
    if host.is_empty() {
        return Err("主机地址不能为空".to_string());
    }
    if user.is_empty() {
        return Err("用户名不能为空".to_string());
    }
    let port = if request.port == 0 { 22 } else { request.port };
    let key_id = host_key_id(&host, port);
    let expected = state
        .known_hosts
        .lock()
        .map_err(|_| "SSH 状态锁不可用".to_string())?
        .get(&key_id)
        .cloned();
    let seen = Arc::new(Mutex::new(None::<String>));
    let x11=Arc::new(ForwardPolicy::default());
    let approved=request.policy.approved_host_key.trim();
    if let Some(known)=&expected {
        if !approved.is_empty() && known!=approved {
            return Err(format!("HOST_KEY_MISMATCH|{approved}|{known}|主机确认已失效"));
        }
    }
    let handler = ClientHandler {
        expected: expected.clone(),
        approved: (!approved.is_empty()).then(||approved.to_owned()),
        seen: seen.clone(),
        x11:x11.clone(),
    };

    let mut config = client::Config::default();
    config.inactivity_timeout = Some(Duration::from_secs(30 * 60));
    config.keepalive_interval = Some(Duration::from_secs(30));
    config.keepalive_max = 3;

    let addr = (host.as_str(), port);
    let connected = tokio::time::timeout(
        Duration::from_secs(CONNECT_TIMEOUT_SECS),
        client::connect(Arc::new(config), addr, handler),
    )
    .await;

    let mut handle = match connected {
        Err(_) => return Err("连接超时：请检查主机、端口与网络".to_string()),
        Ok(Err(err)) => {
            let actual = seen
                .lock()
                .ok()
                .and_then(|slot| slot.clone())
                .unwrap_or_default();
            if actual.is_empty() {
                return Err(format!("连接失败：{err}"));
            }
            match &expected {
                Some(known) if known != &actual => {
                    return Err(format!(
                        "HOST_KEY_MISMATCH|{known}|{actual}|服务器主机密钥已变化，可能存在中间人风险"
                    ))
                }
                Some(_) => return Err(format!("连接失败：{err}")),
                None if !approved.is_empty() && approved!=actual => {
                    return Err(format!("HOST_KEY_MISMATCH|{approved}|{actual}|确认后服务器主机指纹发生变化"))
                }
                None if !approved.is_empty() => return Err(format!("连接失败：{err}")),
                None => {
                    return Err(format!(
                        "HOST_KEY_UNKNOWN|{actual}|首次连接该主机，请确认服务器指纹"
                    ))
                }
            }
        }
        Ok(Ok(handle)) => handle,
    };

    let host_fingerprint = seen
        .lock()
        .ok()
        .and_then(|slot| slot.clone())
        .unwrap_or_default();

    if host_fingerprint.is_empty() {return Err("服务器没有提供主机指纹".into());}
    let secret = if request.policy.use_saved {
        state.stored_value(request,&host_fingerprint)?
    } else if request.auth=="key" {
        Zeroizing::new(request.key_passphrase.clone())
    } else {
        Zeroizing::new(request.password.clone())
    };
    let auth_result = if request.auth == "key" {
        if request.key_path.trim().is_empty() {
            return Err("请选择私钥文件".to_string());
        }
        let key_path=request.key_path.trim().to_owned();
        let passphrase=(!secret.is_empty()).then(||secret.clone());
        let key = tokio::task::spawn_blocking(move ||{
            load_secret_key(&key_path,passphrase.as_ref().map(|s|s.as_str()))
        }).await.map_err(|_|"读取私钥任务中断")?
            .map_err(|e| format!("读取私钥失败：{e}"))?;
        let hash_alg = if key.algorithm().is_rsa() {
            handle
                .best_supported_rsa_hash()
                .await
                .map_err(|e| format!("协商 RSA 签名算法失败：{e}"))?
                .flatten()
        } else {
            None
        };
        let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg);
        handle
            .authenticate_publickey(user.clone(), key)
            .await
            .map_err(|e| format!("认证失败：{e}"))?
    } else {
        if secret.is_empty() {
            return Err("请输入密码".to_string());
        }
        handle
            .authenticate_password(user.clone(), secret.to_string())
            .await
            .map_err(|e| format!("认证失败：{e}"))?
    };

    if !auth_result.success() {
        return Err("认证失败：用户名、密码或私钥不正确".to_string());
    }

    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("打开会话失败：{e}"))?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("启动 SFTP 子系统失败：{e}"))?;
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("SFTP 初始化失败：{e}"))?;
    let home = sftp
        .canonicalize(".")
        .await
        .map_err(|e| format!("读取远端主目录失败：{e}"))?;

    let host_key_new = expected.is_none();
    state.verify_pin(&key_id,&host_fingerprint)?;
    let credential_warning=if request.policy.remember && !request.policy.use_saved && !secret.is_empty() {
        state.replace_credential(request,Some((&host_fingerprint,&secret))).err()
    } else {None};
    let session_id = uuid::Uuid::new_v4().to_string();
    let conn = Arc::new(SshConn {
        writes: Default::default(),
        shells:Default::default(),
        x11,
        inner: tokio::sync::RwLock::new(SshInner {
            handle,
            sftp,
            home: home.clone(),
        }),
    });
    state
        .sessions
        .lock()
        .map_err(|_| "SSH 状态锁不可用".to_string())?
        .insert(session_id.clone(), conn);

    Ok(SshConnectResult {
        credential_warning,
        session_id,
        home,
        host_fingerprint,
        host_key_new,
    })
}

#[tauri::command]
pub async fn ssh_disconnect(state: State<'_, SshState>, streams:State<'_,crate::term_flow::Streams>, session_id: String) -> Result<(), String> {
    streams.clear(&session_id,None);
    disconnect_session(&state, &session_id).await;
    Ok(())
}

/// 移除并关闭一条会话（幂等：会话不存在时直接返回）。
///
/// 移出 `sessions` 会丢掉 `Handle`，SSH 连接随之关闭；因此 Remote-SSH 的 exec 通道
/// 也会一并结束（`remote.rs` 的读取任务会收到 EOF 并清理自身状态）。
pub(crate) async fn disconnect_session(state: &SshState, session_id: &str) {
    let conn = match state.sessions.lock() {
        Ok(mut sessions) => sessions.remove(session_id),
        Err(_) => None,
    };
    if let Some(conn) = conn {
        conn.shells.stop_all();
        conn.x11.closed.notify_one();
        let _ = tokio::time::timeout(Duration::from_secs(4),async {
            let inner = conn.inner.read().await;
            let _ = inner.sftp.close().await;
            let _ = inner.handle.disconnect(russh::Disconnect::ByApplication, "", "").await;
        }).await;
    }
}

#[tauri::command]
pub async fn ssh_list_dir(
    state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<Vec<RemoteEntry>, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.read().await;
    let target = remote_abs(&path, &inner.home);
    op_timeout(async {
        let entries = inner
            .sftp
            .read_dir(target.as_str())
            .await
            .map_err(|e| format!("读取目录失败：{e}"))?;
        let mut out: Vec<RemoteEntry> = entries
            .map(|entry| {
                let meta = entry.metadata();
                RemoteEntry {
                    name: entry.file_name().to_string(),
                    path: entry.path().to_string(),
                    is_dir: meta.is_dir(),
                    size: meta.len(),
                    mtime: meta_mtime(&meta),
                }
            })
            .collect();
        out.sort_by(|a, b| match (a.is_dir, b.is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
        });
        Ok(out)
    })
    .await
}

#[tauri::command]
pub async fn ssh_read_file(
    state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<RemoteDoc, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.read().await;
    let target = remote_abs(&path, &inner.home);
    transfer::read(&inner.sftp, &target).await
}

#[tauri::command]
pub async fn ssh_write_file(
    state: State<'_, SshState>,
    session_id: String,
    path: String,
    content: String,
    base_mtime: Option<u64>,
    base_size: Option<u64>,
    revision: Option<String>,
    force: bool,
) -> Result<RemoteWriteResult, String> {
    let conn = conn_for(&state, &session_id).await?;
    let _guard = conn.writes.lock().await;
    let inner = conn.inner.read().await;
    let target = remote_abs(&path, &inner.home);
    let base = if force {
        transfer::Base::default()
    } else {
        transfer::Base {mtime: base_mtime, size: base_size, revision}
    };
    let mut saved = transfer::replace(&inner.sftp, &target, content.as_bytes(), content.len() as u64, base).await?;
    if !saved.conflict {
        saved.revision = Some(transfer::hash(content.as_bytes()));
    }
    Ok(saved)
}

#[tauri::command]
pub async fn ssh_download(
    state: State<'_, SshState>,
    session_id: String,
    remote_path: String,
    local_dir: String,
) -> Result<String, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.read().await;
    let remote = remote_abs(&remote_path, &inner.home);
    let base = PathBuf::from(local_dir.trim());
    if base.as_os_str().is_empty() {
        return Err("请选择下载目录".to_string());
    }
    tokio::fs::create_dir_all(&base)
        .await
        .map_err(|e| format!("创建本地目录失败：{e}"))?;
    let name = remote
        .rsplit('/')
        .next()
        .filter(|item| !item.is_empty())
        .map(safe_component)
        .unwrap_or_else(|| "remote".to_string());
    let dest_root = base.join(name);

    op_timeout(async {
        let meta = inner
            .sftp
            .metadata(remote.as_str())
            .await
            .map_err(|e| format!("读取远端属性失败：{e}"))?;
        if !meta.is_dir() {
            download_file(&inner.sftp, &remote, &dest_root).await?;
            return Ok(dest_root.to_string_lossy().to_string());
        }
        tokio::fs::create_dir_all(&dest_root)
            .await
            .map_err(|e| format!("创建本地目录失败：{e}"))?;
        let mut stack: Vec<(String, PathBuf, usize)> = vec![(remote.clone(), dest_root.clone(), 0)];
        let mut seen_count = 0usize;
        while let Some((dir, local_dir_path, depth)) = stack.pop() {
            if depth > MAX_WALK_DEPTH {
                return Err("远端目录层级过深，已停止下载".to_string());
            }
            let entries = inner
                .sftp
                .read_dir(dir.as_str())
                .await
                .map_err(|e| format!("读取远端目录失败：{e}"))?;
            for entry in entries {
                seen_count += 1;
                if seen_count > MAX_WALK_ENTRIES {
                    return Err("远端目录文件过多，已停止下载".to_string());
                }
                let child_remote = entry.path().to_string();
                let child_local = local_dir_path.join(safe_component(&entry.file_name().to_string()));
                let child_meta = entry.metadata();
                if child_meta.is_dir() {
                    tokio::fs::create_dir_all(&child_local)
                        .await
                        .map_err(|e| format!("创建本地目录失败：{e}"))?;
                    stack.push((child_remote, child_local, depth + 1));
                } else {
                    download_file(&inner.sftp, &child_remote, &child_local).await?;
                }
            }
        }
        Ok(dest_root.to_string_lossy().to_string())
    })
    .await
}

async fn download_file(sftp: &SftpSession, remote: &str, local: &Path) -> Result<(), String> {
    if let Some(parent) = local.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("创建本地目录失败：{e}"))?;
    }
    let mut source = sftp
        .open(remote)
        .await
        .map_err(|e| format!("打开远端文件失败：{e}"))?;
    // A failed or interrupted transfer must never truncate an existing download.
    let temp = local.with_file_name(format!(".dw-download-{}.tmp", uuid::Uuid::new_v4().simple()));
    struct Staging(PathBuf);
    impl Drop for Staging {
        fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); }
    }
    let mut options = tokio::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    options.mode(0o600);
    let mut target = options.open(&temp).await.map_err(|e| format!("创建本地临时文件失败：{e}"))?;
    let stage = Staging(temp);
    let expected = sftp.metadata(remote).await.map_err(|e| format!("读取远端属性失败：{e}"))?;
    let written = tokio::io::copy(&mut source, &mut target).await.map_err(|e| format!("下载失败：{e}"))?;
    if expected.size.is_some_and(|v| v != written) {
        return Err("远端长度已变化，请重新下载".into());
    }
    target.flush().await.map_err(|e| format!("写入本地文件失败：{e}"))?;
    target.sync_all().await.map_err(|e| format!("同步本地文件失败：{e}"))?;
    drop(target);
    tokio::fs::rename(&stage.0, local).await.map_err(|e| format!("替换本地文件失败：{e}"))
}

#[tauri::command]
pub async fn ssh_upload(
    state: State<'_, SshState>,
    session_id: String,
    local_path: String,
    remote_path: String,
) -> Result<String, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.read().await;
    let local = PathBuf::from(local_path.trim());
    let meta = tokio::fs::metadata(&local)
        .await
        .map_err(|e| format!("读取本地文件失败：{e}"))?;
    if meta.is_dir() {
        return Err("暂不支持上传整个目录，请选择单个文件".to_string());
    }
    let mut target = remote_abs(&remote_path, &inner.home);
    if let Ok(remote_meta) = inner.sftp.metadata(target.as_str()).await {
        if remote_meta.is_dir() {
            let name = local
                .file_name()
                .map(|item| item.to_string_lossy().to_string())
                .unwrap_or_else(|| "upload.bin".to_string());
            target = remote_join(&target, &safe_component(&name));
        }
    }
    let file = tokio::fs::File::open(&local).await.map_err(|e| format!("打开本地文件失败：{e}"))?;
    let _guard = conn.writes.lock().await;
    let saved = transfer::replace(&inner.sftp, &target, file, meta.len(), Default::default()).await?;
    if saved.conflict { return Err("远端目标已变化，请重试".into()); }
    Ok(target)
}

/// 按字节上传（拖拽 / 粘贴文件用）：SFTP 模式下没有本地路径，前端把文件读成 base64 传入。
#[tauri::command]
pub async fn ssh_upload_bytes(
    state: State<'_, SshState>,
    session_id: String,
    file_name: String,
    data: String,
    remote_path: String,
) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|e| format!("上传数据无效：{e}"))?;
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.read().await;
    let mut target = remote_abs(&remote_path, &inner.home);
    if let Ok(remote_meta) = inner.sftp.metadata(target.as_str()).await {
        if remote_meta.is_dir() {
            let name = if file_name.trim().is_empty() {
                "upload.bin".to_string()
            } else {
                safe_component(file_name.trim())
            };
            target = remote_join(&target, &name);
        }
    }
    let _guard = conn.writes.lock().await;
    let saved = transfer::replace(&inner.sftp, &target, bytes.as_slice(), bytes.len() as u64, Default::default()).await?;
    if saved.conflict { return Err("远端目标已变化，请重试".into()); }
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_paths_resolve_against_home() {
        assert_eq!(remote_abs("", "/home/u"), "/home/u");
        assert_eq!(remote_abs("~/docs", "/home/u"), "/home/u/docs");
        assert_eq!(remote_abs("/etc", "/home/u"), "/etc");
        assert_eq!(remote_abs("notes/a.md", "/home/u"), "/home/u/notes/a.md");
        // Windows 远端的绝对路径不能被拼上 home。
        assert_eq!(remote_abs("C:/Users/u/a.md", "/home/u"), "C:/Users/u/a.md");
        assert_eq!(remote_abs("D:\\docs\\a.md", "/home/u"), "D:\\docs\\a.md");
        assert_eq!(remote_abs("\\\\srv\\share\\a.md", "/home/u"), "\\\\srv\\share\\a.md");
        // 相对路径仍拼 home（含单字母文件名，不误判成盘符）。
        assert_eq!(remote_abs("a.md", "/home/u"), "/home/u/a.md");
    }

    #[cfg(windows)]
    #[test]
    fn secrets_are_sealed_and_roundtrip() {
        let sealed = seal_secret("p@ss wörd").unwrap();
        assert!(!sealed.contains("p@ss"));
        assert_eq!(unseal_secret(&sealed).unwrap(), "p@ss wörd");
        assert!(unseal_secret("plain:YQ==").is_err());
        assert!(unseal_secret("unknown:abc").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn secret_store_persists_sealed_values() {
        let dir = std::env::temp_dir().join(format!(
            "dw-ssh-secret-test-{}",
            uuid::Uuid::new_v4()
        ));
        let state = SshState::with_dir(dir.clone()).unwrap();
        let sealed = seal_secret("hunter2").unwrap();
        {
            let mut items = state.secrets.lock().unwrap();
            items.insert("profile:p1:password".to_string(), sealed);
            state.persist_secrets(&items).unwrap();
        }
        let raw = std::fs::read_to_string(dir.join("ssh-secrets.json")).unwrap();
        assert!(!raw.contains("hunter2"));
        let again = SshState::with_dir(dir.clone()).unwrap();
        {
            let items = again.secrets.lock().unwrap();
            assert_eq!(
                unseal_secret(items.get("profile:p1:password").unwrap()).unwrap(),
                "hunter2"
            );
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn safe_component_blocks_traversal() {
        assert_eq!(safe_component(".."), "_");
        assert_eq!(safe_component("a/b"), "a_b");
        assert_eq!(safe_component("C:\\x"), "C__x");
    }

    #[test]
    fn host_key_id_normalizes() {
        assert_eq!(host_key_id(" Example.COM ", 22), "example.com:22");
    }

    #[test]
    fn first_use_requires_the_displayed_key_and_reconnect_requires_the_pin() {
        let known = Some("SHA256:aaaa");
        assert!(host_key_trusted(known, "SHA256:aaaa", None));
        assert!(!host_key_trusted(known, "SHA256:bbbb", Some("SHA256:bbbb")));
        assert!(!host_key_trusted(None, "SHA256:bbbb", known));
        assert!(host_key_trusted(None, "SHA256:aaaa", known));
        assert!(!host_key_trusted(None, "SHA256:aaaa", None));
        assert!(!host_key_trusted(None, "", Some("")));
    }

    #[test]
    fn x11_forward_info_serializes_camel_case() {
        let info = X11ForwardInfo::off("内置 X Server 未运行");
        let text = serde_json::to_string(&info).expect("serialize");
        assert_eq!(
            text,
            r#"{"state":"off","detail":"内置 X Server 未运行"}"#
        );
    }

    /// X11 通道 ↔ 本地 X Server 的桥接：两个方向都要通（远端 X 请求 → 本地、X 回包 → 远端）。
    #[tokio::test]
    async fn bridge_x11_stream_pipes_both_directions() {
        let (mut ssh_peer, channel_side) = tokio::io::duplex(4096);
        let (x11_side, mut x_proc_side) = tokio::io::duplex(4096);
        let task = tokio::spawn(async move { bridge_x11_stream(channel_side, x11_side).await });

        // 远端 X 客户端 → 本地 X Server（X11 建链字节）
        ssh_peer.write_all(b"X11-setup-packet").await.expect("write setup");
        let mut buf = [0u8; 32];
        let read = tokio::time::timeout(Duration::from_secs(2), x_proc_side.read(&mut buf))
            .await
            .expect("等待远端字节超时")
            .expect("读取远端字节失败");
        assert_eq!(&buf[..read], b"X11-setup-packet");

        // 本地 X Server 回包 → 远端 X 客户端
        x_proc_side.write_all(b"x11-reply").await.expect("write reply");
        let mut back = [0u8; 32];
        let read = tokio::time::timeout(Duration::from_secs(2), ssh_peer.read(&mut back))
            .await
            .expect("等待 X 回包超时")
            .expect("读取 X 回包失败");
        assert_eq!(&back[..read], b"x11-reply");

        // 任意一侧断开，桥接任务应自行结束（不会悬挂）。
        drop(ssh_peer);
        drop(x_proc_side);
        let _ = tokio::time::timeout(Duration::from_secs(2), task)
            .await
            .expect("桥接任务未退出");
    }

    #[test]
    fn profile_json_roundtrip() {
        let profile = SshProfile {
            id: "x".to_string(),
            name: "构建机".to_string(),
            host: "h".to_string(),
            port: 2222,
            user: "u".to_string(),
            auth: "key".to_string(),
            key_path: "C:/k".to_string(),
            x11:false,sftp_only:false,open_shell:true,
        };
        let text = serde_json::to_string(&profile).expect("serialize");
        assert!(text.contains("\"keyPath\""));
        let back: SshProfile = serde_json::from_str(&text).expect("deserialize");
        assert_eq!(back.port, 2222);
        assert_eq!(back.key_path, "C:/k");
    }

    /* 真实协议栈端到端：需要本地测试 SSH/SFTP 服务（.tmp-build/ssh-server）。
       DIGWRITER_SSH_TEST=1 cargo test local_sftp_stack -- --nocapture */
    #[tokio::test(flavor = "multi_thread")]
    async fn local_sftp_stack_works() {
        if std::env::var("DIGWRITER_SSH_TEST").is_err() {
            return;
        }
        let handler = ClientHandler {
            expected: None,
            approved: Some(std::env::var("DIGWRITER_SSH_TEST_FINGERPRINT").expect("设置测试主机指纹")),
            seen: Arc::new(Mutex::new(None)),
            x11: Arc::new(ForwardPolicy {port:AtomicU16::new(X11_LOCAL_PORT),..Default::default()}),
        };
        let mut config = client::Config::default();
        config.inactivity_timeout = Some(Duration::from_secs(60));
        let mut handle = client::connect(Arc::new(config), ("127.0.0.1", 2222), handler)
            .await
            .expect("ssh connect");
        let auth = handle
            .authenticate_password("tester", "secret")
            .await
            .expect("password auth");
        assert!(auth.success(), "password auth rejected");
        let channel = handle.channel_open_session().await.expect("session channel");
        channel
            .request_subsystem(true, "sftp")
            .await
            .expect("sftp subsystem");
        let sftp = SftpSession::new(channel.into_stream())
            .await
            .expect("sftp init");
        let home = sftp.canonicalize(".").await.expect("canonicalize");
        assert_eq!(home, "/home/tester");

        let mut names: Vec<String> = sftp
            .read_dir("/home/tester")
            .await
            .expect("read_dir")
            .map(|entry| entry.file_name().to_string())
            .collect();
        names.sort();
        assert!(names.contains(&"docs".to_string()), "missing docs: {names:?}");
        assert!(names.contains(&"readme.txt".to_string()), "missing readme: {names:?}");

        let mut file = sftp
            .open("/home/tester/docs/guide.md")
            .await
            .expect("open guide");
        let mut body = Vec::new();
        file.read_to_end(&mut body).await.expect("read guide");
        assert!(String::from_utf8_lossy(&body).contains("远程指南"));

        let mut created = sftp
            .create("/home/tester/e2e-check.txt")
            .await
            .expect("create file");
        created.write_all(b"e2e ok").await.expect("write file");
        created.close().await.expect("close file");
        let mut check = sftp
            .open("/home/tester/e2e-check.txt")
            .await
            .expect("reopen file");
        let mut got = Vec::new();
        check.read_to_end(&mut got).await.expect("read back");
        assert_eq!(got, b"e2e ok");
        sftp.remove_file("/home/tester/e2e-check.txt")
            .await
            .expect("cleanup");
    }

    // ------------------------------------------------------------------
    // X11 自动转发：协议级端到端（进程内 sshd ↔ 客户端 ↔ 假 X Server）
    // ------------------------------------------------------------------

    /// 测试用 sshd 行为：密码全接受；x11-req 回 CHANNEL_SUCCESS，并主动向客户端打开 x11 通道，
    /// 发 "x11-probe" 后把回显结果交给测试。
    struct X11StubHandler {
        done: Arc<tokio::sync::Mutex<Option<tokio::sync::oneshot::Sender<Result<String, String>>>>>,
        requests: Arc<tokio::sync::Mutex<Vec<String>>>,
    }

    impl russh::server::Handler for X11StubHandler {
        type Error = russh::Error;

        async fn auth_password(
            &mut self,
            _user: &str,
            _password: &str,
        ) -> Result<russh::server::Auth, Self::Error> {
            Ok(russh::server::Auth::Accept)
        }

        async fn channel_open_session(
            &mut self,
            _channel: Channel<russh::server::Msg>,
            reply: russh::server::ChannelOpenHandle,
            _session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            reply.accept().await;
            Ok(())
        }

        async fn x11_request(
            &mut self,
            channel: russh::ChannelId,
            single_connection: bool,
            x11_auth_protocol: &str,
            x11_auth_cookie: &str,
            x11_screen_number: u32,
            session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            self.requests.lock().await.push(format!(
                "{x11_auth_protocol}|{x11_auth_cookie}|{x11_screen_number}|{single_connection}"
            ));
            session.channel_success(channel)?;
            let handle = session.handle();
            let done = self.done.clone();
            tokio::spawn(async move {
                let outcome = probe_x11_channel(handle).await;
                if let Some(tx) = done.lock().await.take() {
                    let _ = tx.send(outcome);
                }
            });
            Ok(())
        }
    }

    /// 服务端按 sshd 的方式向客户端打开 x11 通道，发 probe 并等回显（经客户端桥接到假 X Server）。
    async fn probe_x11_channel(handle: russh::server::Handle) -> Result<String, String> {
        let mut channel = handle
            .channel_open_x11("127.0.0.1", 6000)
            .await
            .map_err(|err| format!("打开 x11 通道失败：{err}"))?;
        channel
            .data(&b"x11-probe"[..])
            .await
            .map_err(|err| format!("写 probe 失败：{err}"))?;
        let mut got: Vec<u8> = Vec::new();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        while got.len() < b"x11-probe".len() {
            match tokio::time::timeout_at(deadline, channel.wait()).await {
                Err(_) => return Err("等待 X11 回显超时".to_string()),
                Ok(None) => return Err("X11 通道提前关闭（未收到回显）".to_string()),
                Ok(Some(ChannelMsg::Data { data })) => got.extend_from_slice(&data),
                Ok(Some(_)) => {}
            }
        }
        Ok(String::from_utf8_lossy(&got).to_string())
    }

    async fn spawn_fake_x_server() -> (u16, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .expect("绑定假 X Server 失败");
        let port = listener.local_addr().expect("取假 X Server 端口失败").port();
        let task = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let (mut read, mut write) = socket.split();
                    let _ = tokio::io::copy(&mut read, &mut write).await;
                });
            }
        });
        (port, task)
    }

    /// 走真实 SSH 协议栈的 X11 转发：client 发 x11-req → 假 sshd 接受并打开 x11 通道 →
    /// client 桥接到（假）本地 X Server → probe 回显完整往返。
    #[tokio::test(flavor = "multi_thread")]
    async fn x11_forwarding_end_to_end_over_real_ssh() {
        let (x_port, x_task) = spawn_fake_x_server().await;

        let ssh_listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .expect("绑定测试 sshd 失败");
        let ssh_addr = ssh_listener.local_addr().expect("取测试 sshd 地址失败");
        let (done_tx, done_rx) = tokio::sync::oneshot::channel();
        let requests = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
        let handler = X11StubHandler {
            done: Arc::new(tokio::sync::Mutex::new(Some(done_tx))),
            requests: requests.clone(),
        };
        let host_key = russh::keys::PrivateKey::random(
            &mut rand::rng(),
            russh::keys::Algorithm::Ed25519,
        )
        .expect("生成测试主机密钥失败");
        let fingerprint=host_key.public_key().fingerprint(HashAlg::Sha256).to_string();
        let server_config = Arc::new(russh::server::Config {
            keys: vec![host_key],
            auth_rejection_time: Duration::from_secs(0),
            auth_rejection_time_initial: Some(Duration::from_secs(0)),
            inactivity_timeout: Some(Duration::from_secs(30)),
            ..Default::default()
        });
        let server_task = tokio::spawn(async move {
            let (stream, _) = ssh_listener.accept().await.expect("接受客户端连接失败");
            let session = russh::server::run_stream(server_config, stream, handler)
                .await
                .expect("建立测试 sshd 会话失败");
            let _ = session.await;
        });

        let client_handler = ClientHandler {
            expected: None,
            approved: Some(fingerprint),
            seen: Arc::new(Mutex::new(None)),
            x11: Arc::new(ForwardPolicy {port:AtomicU16::new(x_port),..Default::default()}),
        };
        let mut config = client::Config::default();
        config.inactivity_timeout = Some(Duration::from_secs(30));
        let mut handle = client::connect(Arc::new(config), ssh_addr, client_handler)
            .await
            .expect("客户端连接测试 sshd 失败");
        let auth = handle
            .authenticate_password("tester", "secret")
            .await
            .expect("密码认证调用失败");
        assert!(auth.success(), "测试 sshd 未通过认证");

        let mut channel = handle
            .channel_open_session()
            .await
            .expect("打开会话通道失败");
        let info = request_x11_forward(&mut channel).await;
        assert_eq!(info.state, "ok", "x11-req 未被 sshd 接受：{}", info.detail);

        let echoed = tokio::time::timeout(Duration::from_secs(10), done_rx)
            .await
            .expect("等待 X11 回显超时")
            .expect("测试 sshd 任务丢失");
        assert_eq!(
            echoed.expect("X11 通道未完成回显"),
            "x11-probe",
            "客户端桥接没有把 x11 通道数据搬到本地 X Server 再搬回来"
        );
        let seen = requests.lock().await.clone();
        assert_eq!(seen.len(), 1, "x11-req 次数异常：{seen:?}");
        assert!(
            seen[0].starts_with("MIT-MAGIC-COOKIE-1|"),
            "x11-req 协议字段不符：{}",
            seen[0]
        );
        assert!(
            seen[0].ends_with("|false"),
            "x11-req 的 single_connection 必须为 false：{}",
            seen[0]
        );

        let _ = channel.eof().await;
        let _ = handle
            .disconnect(russh::Disconnect::ByApplication, "", "")
            .await;
        server_task.abort();
        x_task.abort();
    }

    /// 真机 X11 端到端（默认忽略；缺环境变量时静默跳过）：
    /// 连真实 sshd → 请求 X11 转发 → 在同一条会话通道 exec `xdpyinfo`。
    /// 只有 x11 通道真的把 X11 协议桥接到本机 X Server（6000）时，xdpyinfo 才能输出 display 信息。
    ///
    /// 运行（本机需先启动内置 X Server）：
    /// ```powershell
    /// $env:DIGWRITER_X11_E2E_HOST="192.168.125.131"
    /// $env:DIGWRITER_X11_E2E_USER="<user>"
    /// $env:DIGWRITER_X11_E2E_PASS="<password>"
    /// cargo test --bin dig-writer real_host_x11_forwarding_e2e -- --ignored --nocapture
    /// ```
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "真机联调：需要 DIGWRITER_X11_E2E_* 环境变量，且本地 X Server 在 6000 监听"]
    async fn real_host_x11_forwarding_e2e() {
        let Ok(host) = std::env::var("DIGWRITER_X11_E2E_HOST") else {
            return;
        };
        let user = std::env::var("DIGWRITER_X11_E2E_USER").expect("缺少 DIGWRITER_X11_E2E_USER");
        let password =
            std::env::var("DIGWRITER_X11_E2E_PASS").expect("缺少 DIGWRITER_X11_E2E_PASS");
        let port = std::env::var("DIGWRITER_X11_E2E_PORT")
            .ok()
            .and_then(|value| value.trim().parse::<u16>().ok())
            .unwrap_or(22);
        assert!(
            crate::xserver::port_listening(),
            "本机 X Server 未在 127.0.0.1:6000 监听，先启动内置 X Server 再跑真机用例"
        );

        let handler = ClientHandler {
            expected: None,
            approved: Some(std::env::var("DIGWRITER_X11_E2E_FINGERPRINT").expect("设置测试主机指纹")),
            seen: Arc::new(Mutex::new(None)),
            x11: Arc::new(ForwardPolicy {port:AtomicU16::new(X11_LOCAL_PORT),..Default::default()}),
        };
        let mut config = client::Config::default();
        config.inactivity_timeout = Some(Duration::from_secs(60));
        let mut handle = tokio::time::timeout(
            Duration::from_secs(20),
            client::connect(Arc::new(config), (host.as_str(), port), handler),
        )
        .await
        .expect("连接真机超时")
        .expect("连接真机失败");
        let auth = handle
            .authenticate_password(user.clone(), password)
            .await
            .expect("密码认证调用失败");
        assert!(auth.success(), "认证失败：{user}@{host}");

        let mut channel = handle
            .channel_open_session()
            .await
            .expect("打开会话通道失败");
        let info = request_x11_forward(&mut channel).await;
        eprintln!("x11 状态：{} · {}", info.state, info.detail);
        assert_eq!(info.state, "ok", "远端未接受 X11 转发：{}", info.detail);

        channel
            .exec(true, "xdpyinfo")
            .await
            .expect("启动远端 xdpyinfo 失败");
        let mut stdout: Vec<u8> = Vec::new();
        let mut exit = None;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
        loop {
            match tokio::time::timeout_at(deadline, channel.wait()).await {
                Err(_) => panic!("等待远端 xdpyinfo 输出超时"),
                Ok(None) => break,
                Ok(Some(ChannelMsg::Data { data })) => stdout.extend_from_slice(&data),
                Ok(Some(ChannelMsg::ExtendedData { data, ext: 1 })) => {
                    stdout.extend_from_slice(&data)
                }
                Ok(Some(ChannelMsg::ExitStatus { exit_status })) => exit = Some(exit_status),
                Ok(Some(ChannelMsg::Eof)) | Ok(Some(ChannelMsg::Close)) => break,
                Ok(Some(_)) => {}
            }
        }
        let text = String::from_utf8_lossy(&stdout);
        eprintln!("xdpyinfo exit={exit:?}\n{text}");
        assert!(
            text.contains("name of display"),
            "xdpyinfo 未成功连上本机 X Server（X11 转发链路未打通）：{text}"
        );
        assert!(
            text.contains("version number"),
            "xdpyinfo 输出不完整（可能只完成部分协议）：{text}"
        );
        let _ = handle
            .disconnect(russh::Disconnect::ByApplication, "", "")
            .await;
    }
}
