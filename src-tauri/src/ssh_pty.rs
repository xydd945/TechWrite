//! An interactive shell on the already verified SSH connection. It does not
//! need the remote workspace agent, a local command line or a password prompt.
use super::*;
use base64::engine::general_purpose::STANDARD;
use russh::{ChannelMsg, ChannelWriteHalf};
use tauri::AppHandle;
use tokio::time::timeout;

type Writer = Arc<ChannelWriteHalf<client::Msg>>;

#[derive(Default, Clone)]
pub(super) struct Shells(Arc<Mutex<HashMap<String, Writer>>>);

impl Shells {
    fn writer(&self, id: &str) -> Result<Writer, String> {
        self.0
            .lock()
            .map_err(|_| "终端状态不可用")?
            .get(id)
            .cloned()
            .ok_or("SSH 终端已关闭".into())
    }

    pub(super) fn stop_all(&self) {
        if let Ok(mut shells) = self.0.lock() {
            shells.clear();
        }
    }

    fn remove(&self, id: &str) -> Option<Writer> {
        self.0.lock().ok()?.remove(id)
    }
}

async fn reply(channel: &mut Channel<client::Msg>, early: &mut Vec<Vec<u8>>) -> Result<(), String> {
    let mut pending = 0;
    loop {
        match channel.wait().await {
            Some(ChannelMsg::Success) => return Ok(()),
            Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                pending += data.len();
                if pending > 512 * 1024 {
                    return Err("SSH 服务未按协议确认终端请求".into());
                }
                early.push(data.to_vec());
            }
            Some(ChannelMsg::Failure | ChannelMsg::Close | ChannelMsg::Eof) | None => {
                return Err("此服务器未允许交互终端，文件访问仍然可用".into())
            }
            _ => {}
        }
    }
}

pub(super) async fn shell(
    conn: &SshConn,
    cols: u16,
    rows: u16,
    display: Option<&Grant>,
) -> Result<(Channel<client::Msg>, Vec<Vec<u8>>), String> {
    let mut early = vec![];
    let mut channel = conn
        .inner
        .read()
        .await
        .handle
        .channel_open_session()
        .await
        .map_err(|e| format!("打开 SSH 终端失败：{e}"))?;
    channel
        .request_pty(
            true,
            "xterm-256color",
            cols.max(1) as u32,
            rows.max(1) as u32,
            0,
            0,
            &[],
        )
        .await
        .map_err(|e| e.to_string())?;
    reply(&mut channel, &mut early).await?;
    // X11 is a request on this specific session channel. An exec request
    // on a different channel or starting an X server locally cannot set the
    // environment of a shell that is already running.
    if let Some(grant) = display {
        let info = request_x11_forward(&mut channel, grant).await;
        if info.state != "ok" {
            let _ = channel.close().await;
            return Err(format!("X11 转发未建立。{}。可在连接详情中打开普通终端。", info.detail));
        }
    }
    channel
        .request_shell(true)
        .await
        .map_err(|e| e.to_string())?;
    reply(&mut channel, &mut early).await?;
    Ok((channel, early))
}

pub(crate) async fn open(
    app: AppHandle,
    conn: Arc<SshConn>,
    session: String,
    cols: u16,
    rows: u16,
    display: Option<Arc<Grant>>,
) -> Result<String, String> {
    let (channel, early) = timeout(Duration::from_secs(15), shell(&conn, cols, rows, display.as_deref()))
        .await
        .map_err(|_| "等待 SSH 终端超时")??;
    let (mut read, write) = channel.split();
    let id = format!("direct-{}", uuid::Uuid::new_v4());
    let shells = conn.shells.clone();
    shells
        .0
        .lock()
        .map_err(|_| "终端状态不可用")?
        .insert(id.clone(), Arc::new(write));
    let key = id.clone();
    tokio::spawn(async move {
        let mut code = None;
        let mut peer_close = false;
        let send = |bytes: &[u8]| {
            crate::term_flow::deliver_raw(&app, &session, key.clone(), Some(bytes), None)
        };
        for bytes in early {
            if let Some(stream) = send(&bytes) {
                stream.capacity().await;
            }
        }
        while let Some(msg) = read.wait().await {
            if shells.writer(&key).is_err() {
                break;
            }
            match msg {
                ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                    if let Some(stream) = send(&data) {
                        stream.capacity().await;
                    }
                }
                ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status as i32),
                ChannelMsg::Close => {
                    peer_close = true;
                    break;
                }
                _ => {}
            }
        }
        if let Some(writer) = shells.remove(&key) {
            // russh closes every reader on transport loss. Only an explicit
            // channel close / status means that the shell itself has exited.
            // A lost connection is handled once via remote-status instead.
            if peer_close || code.is_some() {
                crate::term_flow::deliver_raw(&app, &session, key, None, code);
            }
            let _ = writer.close().await;
        }
    });
    Ok(id)
}

pub(crate) async fn write(conn: Arc<SshConn>, term: &str, data: String) -> Result<(), String> {
    let writer = conn.shells.writer(term)?;
    let bytes = STANDARD.decode(data).map_err(|_| "终端输入格式不正确")?;
    timeout(Duration::from_secs(15), writer.data_bytes(bytes))
        .await
        .map_err(|_| "SSH 输入超时")?
        .map_err(|e| e.to_string())
}

pub(crate) async fn resize(
    conn: Arc<SshConn>,
    term: &str,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let writer = conn.shells.writer(term)?;
    timeout(
        Duration::from_secs(8),
        writer.window_change(cols as u32, rows as u32, 0, 0),
    )
    .await
    .map_err(|_| "SSH 终端调整超时")?
    .map_err(|e| e.to_string())
}

pub(crate) async fn close(conn: Arc<SshConn>, term: &str) {
    if let Some(writer) = conn.shells.remove(term) {
        let _ = timeout(Duration::from_secs(3), writer.close()).await;
    }
}
