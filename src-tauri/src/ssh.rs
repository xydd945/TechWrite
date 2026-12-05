//! SSH/SFTP remote workspace: connect, browse, open/edit remote markdown,
//! download and upload files. Credentials are never persisted; only the
//! non-secret connection profile and the server host-key fingerprint are
//! stored under the app data directory.

use russh::client::{self, Handle};
use russh::keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{Channel, ChannelMsg};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const CONNECT_TIMEOUT_SECS: u64 = 20;
const OP_TIMEOUT_SECS: u64 = 60;
/// 一次性 exec（平台探测、chmod 等）的超时。
const EXEC_TIMEOUT_SECS: u64 = 30;
/// 一次性 exec 采集的 stdout/stderr 上限（每路）。
const MAX_EXEC_CAPTURE_BYTES: usize = 64 * 1024;
const MAX_READ_BYTES: u64 = 8 * 1024 * 1024;
const MAX_WALK_ENTRIES: usize = 20_000;
const MAX_WALK_DEPTH: usize = 32;

/// Shared handler: verifies the server key against the stored fingerprint.
struct ClientHandler {
    expected: Option<String>,
    accept_unknown: bool,
    seen: Arc<Mutex<Option<String>>>,
}

/// 主机密钥信任判定：已记录指纹时必须完全一致（变化即拒绝，防止中间人）；
/// 没有记录时按 `accept_unknown` 走 TOFU 首次确认。
///
/// 抽成纯函数便于单测（`remote_connect` 与 `ssh_connect` 共用同一条判定）。
fn host_key_trusted(expected: Option<&str>, actual: &str, accept_unknown: bool) -> bool {
    match expected {
        Some(known) => known == actual,
        None => accept_unknown,
    }
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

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
            self.accept_unknown,
        ))
    }
}

struct SshInner {
    handle: Handle<ClientHandler>,
    sftp: SftpSession,
    home: String,
}

pub(crate) struct SshConn {
    inner: tokio::sync::Mutex<SshInner>,
}

/// 一次性 exec 的采集结果（bootstrap 的平台探测、Unix chmod 回退等使用）。
pub(crate) struct ExecCapture {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

impl SshConn {
    /// 在同一个 SSH 连接上打开一条 exec 通道（bootstrap 启动 server 用）。
    ///
    /// 返回后不再持有连接锁，调用方可以直接读写通道。
    pub(crate) async fn open_exec_channel(&self, command: &str) -> Result<Channel<client::Msg>, String> {
        let inner = self.inner.lock().await;
        if inner.handle.is_closed() {
            return Err("SSH 连接已断开，请重新连接".to_string());
        }
        let channel = inner
            .handle
            .channel_open_session()
            .await
            .map_err(|e| format!("打开远端会话通道失败：{e}"))?;
        channel
            .exec(true, command.as_bytes().to_vec())
            .await
            .map_err(|e| format!("启动远端命令失败：{e}"))?;
        Ok(channel)
    }

    /// 执行一条命令，采集 stdout/stderr（各自有界）并等待退出码。
    ///
    /// 只用于短小的探测类命令；业务命令走 remote.rs 的 NDJSON RPC 通道。
    pub(crate) async fn exec_capture(&self, command: &str) -> Result<ExecCapture, String> {
        let inner = self.inner.lock().await;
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
        let inner = self.inner.lock().await;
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

    /// 写一个远端文件（覆盖写）。
    pub(crate) async fn write_bytes(&self, remote_path: &str, bytes: &[u8]) -> Result<(), String> {
        let inner = self.inner.lock().await;
        op_timeout(async {
            let mut file = inner
                .sftp
                .create(remote_path)
                .await
                .map_err(|e| format!("创建远端文件失败（{remote_path}）：{e}"))?;
            file.write_all(bytes)
                .await
                .map_err(|e| format!("写入远端文件失败（{remote_path}）：{e}"))?;
            file.flush()
                .await
                .map_err(|e| format!("刷写远端文件失败：{e}"))?;
            let _ = file.sync_all().await;
            file.close()
                .await
                .map_err(|e| format!("关闭远端文件失败：{e}"))?;
            Ok(())
        })
        .await
    }

    /// 设置远端文件权限位（Unix）；Windows 远端通常会忽略或返回错误，调用方按需回退。
    pub(crate) async fn set_permissions(&self, remote_path: &str, mode: u32) -> Result<(), String> {
        let inner = self.inner.lock().await;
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
        let inner = self.inner.lock().await;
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
}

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
    #[serde(default)]
    pub accept_unknown_host_key: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectResult {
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
    pub content: String,
    pub mtime: u64,
    pub size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWriteResult {
    pub conflict: bool,
    pub mtime: u64,
    pub size: u64,
}

pub struct SshState {
    dir: PathBuf,
    sessions: Mutex<HashMap<String, Arc<SshConn>>>,
    profiles: Mutex<Vec<SshProfile>>,
    known_hosts: Mutex<HashMap<String, String>>,
}

impl SshState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("无法定位应用数据目录: {e}"))?;
        Self::with_dir(dir)
    }

    /// 用显式目录构造（测试与其他入口共用；密码等凭据从不写入这里）。
    pub(crate) fn with_dir(dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&dir).map_err(|e| format!("无法创建应用数据目录: {e}"))?;
        let profiles: Vec<SshProfile> =
            read_json(&dir.join("ssh-profiles.json")).unwrap_or_default();
        let known_hosts: HashMap<String, String> =
            read_json(&dir.join("ssh-known-hosts.json")).unwrap_or_default();
        Ok(Self {
            dir,
            sessions: Mutex::new(HashMap::new()),
            profiles: Mutex::new(profiles),
            known_hosts: Mutex::new(known_hosts),
        })
    }

    fn persist_profiles(&self, items: &[SshProfile]) -> Result<(), String> {
        write_json(&self.dir.join("ssh-profiles.json"), items)
    }

    fn persist_known_hosts(&self, items: &HashMap<String, String>) -> Result<(), String> {
        write_json(&self.dir.join("ssh-known-hosts.json"), items)
    }
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_json<T: Serialize + ?Sized>(path: &Path, value: &T) -> Result<(), String> {
    let body = serde_json::to_vec_pretty(value).map_err(|e| format!("序列化失败: {e}"))?;
    fs::write(path, body).map_err(|e| format!("写入失败: {e}"))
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
    if profile.id.is_empty() {
        profile.id = uuid::Uuid::new_v4().to_string();
        items.push(profile.clone());
    } else if let Some(slot) = items.iter_mut().find(|item| item.id == profile.id) {
        *slot = profile.clone();
    } else {
        items.push(profile.clone());
    }
    state.persist_profiles(&items)?;
    Ok(profile)
}

#[tauri::command]
pub fn ssh_profile_delete(state: State<'_, SshState>, id: String) -> Result<(), String> {
    let mut items = state
        .profiles
        .lock()
        .map_err(|_| "SSH 状态锁不可用".to_string())?;
    items.retain(|item| item.id != id);
    state.persist_profiles(&items)
}

#[tauri::command]
pub async fn ssh_connect(
    state: State<'_, SshState>,
    request: SshConnectRequest,
) -> Result<SshConnectResult, String> {
    establish(&state, &request).await
}

/// 建立一条 SSH 连接（TCP/握手/认证/SFTP 子系统/home/known_hosts），并把会话登记进
/// [`SshState`]（`SshState::sessions`），返回会话 id。
///
/// `ssh_connect` 与 Remote-SSH 的 `remote_connect` 共用这一份实现，因此认证方式、
/// host key 校验（TOFU 首连确认 + 变化阻止）与「凭据只活在本次调用里、绝不落盘」
/// 的策略对两条路径完全一致。成功后 SFTP 子系统立即可用，供浏览/上传/下载与
/// bootstrap 的 server 上传复用同一条连接。
pub(crate) async fn establish(
    state: &SshState,
    request: &SshConnectRequest,
) -> Result<SshConnectResult, String> {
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
    let handler = ClientHandler {
        expected: expected.clone(),
        accept_unknown: request.accept_unknown_host_key,
        seen: seen.clone(),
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

    let auth_result = if request.auth == "key" {
        if request.key_path.trim().is_empty() {
            return Err("请选择私钥文件".to_string());
        }
        let passphrase = if request.key_passphrase.is_empty() {
            None
        } else {
            Some(request.key_passphrase.as_str())
        };
        let key = load_secret_key(request.key_path.trim(), passphrase)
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
        if request.password.is_empty() {
            return Err("请输入密码".to_string());
        }
        handle
            .authenticate_password(user.clone(), request.password.clone())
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
    if host_key_new && !host_fingerprint.is_empty() {
        if let Ok(mut known) = state.known_hosts.lock() {
            known.insert(key_id, host_fingerprint.clone());
            let snapshot = known.clone();
            drop(known);
            let _ = state.persist_known_hosts(&snapshot);
        }
    }

    let session_id = uuid::Uuid::new_v4().to_string();
    let conn = Arc::new(SshConn {
        inner: tokio::sync::Mutex::new(SshInner {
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
        session_id,
        home,
        host_fingerprint,
        host_key_new,
    })
}

#[tauri::command]
pub async fn ssh_disconnect(state: State<'_, SshState>, session_id: String) -> Result<(), String> {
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
        let inner = conn.inner.lock().await;
        let _ = inner.sftp.close().await;
        let _ = inner.handle.disconnect(russh::Disconnect::ByApplication, "", "").await;
    }
}

#[tauri::command]
pub async fn ssh_list_dir(
    state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<Vec<RemoteEntry>, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.lock().await;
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
    let inner = conn.inner.lock().await;
    let target = remote_abs(&path, &inner.home);
    op_timeout(async {
        let meta = inner
            .sftp
            .metadata(target.as_str())
            .await
            .map_err(|e| format!("读取属性失败：{e}"))?;
        if meta.is_dir() {
            return Err("目标是一个目录".to_string());
        }
        let size = meta.len();
        if size > MAX_READ_BYTES {
            return Err(format!(
                "文件过大（{} MiB），请下载后在本地打开",
                size / 1024 / 1024
            ));
        }
        let file = inner
            .sftp
            .open(target.as_str())
            .await
            .map_err(|e| format!("打开文件失败：{e}"))?;
        let mut buf = Vec::with_capacity(size as usize);
        file.take(MAX_READ_BYTES + 1)
            .read_to_end(&mut buf)
            .await
            .map_err(|e| format!("读取文件失败：{e}"))?;
        if buf.len() as u64 > MAX_READ_BYTES {
            return Err("文件过大，请下载后在本地打开".to_string());
        }
        let content = String::from_utf8(buf)
            .map_err(|_| "不是 UTF-8 文本文件，暂不支持在线编辑".to_string())?;
        Ok(RemoteDoc {
            content,
            mtime: meta_mtime(&meta),
            size,
        })
    })
    .await
}

#[tauri::command]
pub async fn ssh_write_file(
    state: State<'_, SshState>,
    session_id: String,
    path: String,
    content: String,
    base_mtime: Option<u64>,
    base_size: Option<u64>,
    force: bool,
) -> Result<RemoteWriteResult, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.lock().await;
    let target = remote_abs(&path, &inner.home);
    op_timeout(async {
        if !force {
            if let (Some(bm), Some(bs)) = (base_mtime, base_size) {
                if let Ok(meta) = inner.sftp.metadata(target.as_str()).await {
                    let mtime = meta_mtime(&meta);
                    let size = meta.len();
                    if mtime != bm || size != bs {
                        return Ok(RemoteWriteResult {
                            conflict: true,
                            mtime,
                            size,
                        });
                    }
                }
            }
        }
        let mut file = inner
            .sftp
            .create(target.as_str())
            .await
            .map_err(|e| format!("写入远端文件失败：{e}"))?;
        file.write_all(content.as_bytes())
            .await
            .map_err(|e| format!("写入远端文件失败：{e}"))?;
        file.flush().await.map_err(|e| format!("刷写远端文件失败：{e}"))?;
        let _ = file.sync_all().await;
        file.close().await.map_err(|e| format!("关闭远端文件失败：{e}"))?;
        let meta = inner
            .sftp
            .metadata(target.as_str())
            .await
            .map_err(|e| format!("回读远端属性失败：{e}"))?;
        Ok(RemoteWriteResult {
            conflict: false,
            mtime: meta_mtime(&meta),
            size: meta.len(),
        })
    })
    .await
}

#[tauri::command]
pub async fn ssh_download(
    state: State<'_, SshState>,
    session_id: String,
    remote_path: String,
    local_dir: String,
) -> Result<String, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.lock().await;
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
    let mut target = tokio::fs::File::create(local)
        .await
        .map_err(|e| format!("创建本地文件失败：{e}"))?;
    tokio::io::copy(&mut source, &mut target)
        .await
        .map_err(|e| format!("下载失败：{e}"))?;
    target
        .flush()
        .await
        .map_err(|e| format!("写入本地文件失败：{e}"))?;
    let _ = target.sync_all().await;
    Ok(())
}

#[tauri::command]
pub async fn ssh_upload(
    state: State<'_, SshState>,
    session_id: String,
    local_path: String,
    remote_path: String,
) -> Result<String, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.lock().await;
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
    op_timeout(async {
        let mut source = tokio::fs::File::open(&local)
            .await
            .map_err(|e| format!("打开本地文件失败：{e}"))?;
        let mut dest = inner
            .sftp
            .create(target.as_str())
            .await
            .map_err(|e| format!("创建远端文件失败：{e}"))?;
        tokio::io::copy(&mut source, &mut dest)
            .await
            .map_err(|e| format!("上传失败：{e}"))?;
        dest.flush().await.map_err(|e| format!("刷写远端文件失败：{e}"))?;
        let _ = dest.sync_all().await;
        dest.close().await.map_err(|e| format!("关闭远端文件失败：{e}"))?;
        Ok(target)
    })
    .await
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
    fn host_key_change_is_blocked_even_with_accept_unknown() {
        let known = Some("SHA256:aaaa");
        assert!(host_key_trusted(known, "SHA256:aaaa", false));
        // 指纹已记录但变了：即使请求里 acceptUnknownHostKey=true 也必须拒绝。
        assert!(!host_key_trusted(known, "SHA256:bbbb", true));
        assert!(!host_key_trusted(known, "SHA256:bbbb", false));
        // 首次连接（无记录）：只有显式接受未知主机时才通过。
        assert!(host_key_trusted(None, "SHA256:cccc", true));
        assert!(!host_key_trusted(None, "SHA256:cccc", false));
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
        };
        let text = serde_json::to_string(&profile).expect("serialize");
        assert!(text.contains("\"keyPath\""));
        let back: SshProfile = serde_json::from_str(&text).expect("deserialize");
        assert_eq!(back.port, 2222);
        assert_eq!(back.key_path, "C:/k");
    }

    /* 真实协议栈端到端：需要本地测试 SSH/SFTP 服务（.tmp-build/ssh-server）。
       TECHWRITER_SSH_TEST=1 cargo test local_sftp_stack -- --nocapture */
    #[tokio::test(flavor = "multi_thread")]
    async fn local_sftp_stack_works() {
        if std::env::var("TECHWRITER_SSH_TEST").is_err() {
            return;
        }
        let handler = ClientHandler {
            expected: None,
            accept_unknown: true,
            seen: Arc::new(Mutex::new(None)),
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
}
