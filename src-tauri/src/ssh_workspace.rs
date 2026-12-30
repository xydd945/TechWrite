//! Operations owned by an authenticated SSH session. Never route an SSH
//! address to the local workspace's filesystem commands.
use super::{conn_for, op_timeout, SftpSession, SshProfile, SshState};
use serde::{Deserialize, Serialize};
use std::io::SeekFrom;
use tauri::{ipc::Response, State};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

#[derive(Serialize, Deserialize, Clone)]
pub struct WindowIntent {
    pub profile: SshProfile,
    pub directory: String,
}
pub struct PendingWindow(pub std::sync::Mutex<Option<WindowIntent>>);

pub fn take_intent() -> Option<WindowIntent> {
    let json = std::env::var("DIGWRITER_WINDOW_REQUEST").ok()?;
    std::env::remove_var("DIGWRITER_WINDOW_REQUEST");
    serde_json::from_str(&json).ok()
}
#[tauri::command]
pub fn workspace_intent(state: State<'_, PendingWindow>) -> Option<WindowIntent> {
    state.0.lock().ok()?.take()
}
#[tauri::command]
pub fn open_workspace_window(
    intent: WindowIntent,
    window: tauri::WebviewWindow,
    state: State<'_, crate::AppState>,
) -> Result<u32, String> {
    if window.label() != "main" {
        return Err("只能从主窗口打开工作区".into());
    }
    let mut process = std::process::Command::new(std::env::current_exe().map_err(show)?);
    // Typed profile contains neither a password nor an approval for a new host
    // key. Authentication and host validation take place in the new window.
    let data = serde_json::to_string(&intent).map_err(show)?;
    if data.contains('\0') || data.len() > 24000 {
        return Err("窗口请求无效".into());
    }
    process
        .env("DIGWRITER_WINDOW_REQUEST", data)
        .env_remove("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")
        .current_dir(crate::canonical_workspace(&state)?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        process.creation_flags(0x08000000);
    }
    Ok(process.spawn().map_err(show)?.id())
}
fn show(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn path_ok(s: &str) -> bool {
    s.starts_with('/')
        && !s.contains(['\0', '\r', '\n'])
        && !s.split('/').any(|p| p == "." || p == "..")
}
pub(super) fn within(base: &str, path: &str) -> bool {
    path_ok(base)
        && path_ok(path)
        && (path == base || path.starts_with(&(base.trim_end_matches('/').to_owned() + "/")))
}
async fn check_parent(sftp: &SftpSession, base: &str, name: &str) -> Result<(), String> {
    if !within(base, name)
        || name.trim_end_matches('/') == base.trim_end_matches('/')
        || name.ends_with('/')
    {
        return Err("只能操作已打开目录下的项目".into());
    }
    let parent = name.rsplit_once('/').unwrap().0;
    let root = sftp.canonicalize(base).await.map_err(show)?;
    let dir = sftp
        .canonicalize(if parent.is_empty() { "/" } else { parent })
        .await
        .map_err(show)?;
    if !within(&root, &dir) {
        return Err("符号链接指向工作区之外".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn ssh_workspace_edit(
    state: State<'_, SshState>,
    session_id: String,
    root: String,
    path: String,
    operation: String,
    dest: Option<String>,
) -> Result<(), String> {
    use russh_sftp::protocol::{FileAttributes, OpenFlags};
    let conn = conn_for(&state, &session_id).await?;
    let _guard = conn.writes.lock().await;
    let inner = conn.inner.read().await;
    let s = &inner.sftp;
    op_timeout(async {
        check_parent(s, &root, &path).await?;
        match operation.as_str() {
            "mkdir" => s.create_dir(path).await.map_err(show),
            "new" => {
                let flags = OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE;
                let file = s
                    .open_with_flags_and_attributes(
                        path,
                        flags,
                        FileAttributes {
                            permissions: Some(0o600),
                            ..Default::default()
                        },
                    )
                    .await
                    .map_err(show)?;
                file.close().await.map_err(show)
            }
            "rename" => {
                let next = dest.ok_or("未指定新路径")?;
                check_parent(s, &root, &next).await?;
                if s.symlink_metadata(next.as_str()).await.is_ok() {
                    return Err("目标名称已存在".into());
                }
                s.rename(path, next).await.map_err(show)
            }
            // Deliberately use rmdir: a non-empty folder must never be
            // recursively removed because a row was stale or a link changed.
            "remove" => {
                let meta = s.symlink_metadata(path.as_str()).await.map_err(show)?;
                if meta.is_dir() {
                    s.remove_dir(path).await.map_err(show)
                } else {
                    s.remove_file(path).await.map_err(show)
                }
            }
            _ => Err("未知文件操作".into()),
        }
    })
    .await
}
#[tauri::command]
pub async fn ssh_workspace_range(
    state: State<'_, SshState>,
    session_id: String,
    path: String,
    offset: u64,
    length: usize,
    size: u64,
    mtime: u64,
) -> Result<Response, String> {
    if !path_ok(&path)
        || length > 4 * 1024 * 1024
        || offset.checked_add(length as u64).is_none_or(|n| n > size)
    {
        return Err("无效的文件片段".into());
    }
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.read().await;
    op_timeout(async {
        let mut file = inner.sftp.open(path).await.map_err(show)?;
        let meta = file.metadata().await.map_err(show)?;
        if !meta.file_type().is_file() || meta.len() != size || super::meta_mtime(&meta) != mtime {
            return Err("远端文件已变化，请刷新后重新打开".into());
        }
        file.seek(SeekFrom::Start(offset)).await.map_err(show)?;
        let mut bytes = vec![0; length];
        file.read_exact(&mut bytes).await.map_err(show)?;
        Ok(Response::new(bytes))
    })
    .await
}

fn q(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}
pub(super) fn task_dir(id: &str) -> Result<String, String> {
    let uuid = uuid::Uuid::parse_str(id).map_err(|_| "无效的远端任务标识")?;
    Ok(format!("/tmp/digwriter-run-{}", uuid.simple()))
}
/// Tie an opt-out Make invocation to its SSH channel. The monitor has
/// its own copy of stdin, while Make cannot consume terminal input.
pub(crate) fn foreground(cmd: &str) -> String {
    let script = format!(
        r#"exec 8<&0
trap 'exit 143' TERM HUP
( if ! IFS= read -r <&8; then kill -TERM -- "-$$"; fi ) &
monitor=$!
( {cmd} ) </dev/null 8<&-
result=$?
kill "$monitor" 2>/dev/null || :
wait "$monitor" 2>/dev/null || :
exit "$result""#
    );
    format!("exec setsid --wait bash -c {}", q(&script))
}
pub(crate) async fn start_job(conn: &super::SshConn, id: &str, cmd: &str) -> Result<(), String> {
    let dir = task_dir(id)?;
    // The supervisor owns its process group and accepts only a stop marker.
    // No PID from a user file is ever sent to kill. The final status is atomic.
    let supervise = format!(
        r#"cd "$1" || exit 1
finish() {{ printf '%s\n' "$1" >.status && mv .status status; }}
trap 'finish 143; exit 143' TERM INT
( {cmd} ) </dev/null >>output 2>&1 &
child=$!
while kill -0 "$child" 2>/dev/null; do
  if test -f stop; then kill -TERM -- "-$$"; break; fi
  sleep 1
done
wait "$child"
finish $?"#
    );
    let start = format!(
        r#"set -e
command -v setsid >/dev/null
command -v nohup >/dev/null
umask 077
mkdir -m 700 -- {dir}
cd {dir}
: >output
nohup setsid bash -c {} bash {dir} </dev/null >>output 2>&1 &
echo DW_STARTED"#,
        q(&supervise)
    );
    let result = conn.exec_capture(&format!("bash -c {}", q(&start))).await?;
    if result.code != 0 || !result.stdout.lines().any(|l| l == "DW_STARTED") {
        return Err("无法启动后台任务，检查远端的 bash、setsid、nohup 和 /tmp 权限".into());
    }
    Ok(())
}
#[derive(Serialize)]
pub struct JobRead {
    pub next: u64,
    pub data: String,
    pub code: Option<i32>,
    pub more: bool,
}
pub(crate) async fn job_read(
    conn: &super::SshConn,
    id: &str,
    offset: u64,
    action: &str,
) -> Result<JobRead, String> {
    let dir = task_dir(id)?;
    let guard=format!("test -d {dir} && test ! -L {dir} && test -O {dir} && test \"$(stat -c %a {dir})\" = 700 && cd {dir}");
    if action != "read" {
        let instruction = match action {
            "stop" => "test -f status || (set -C; : >stop)",
            "clear" => {
                "test -f status && rm -f -- output status stop && cd / && rmdir -- \"$OLDPWD\""
            }
            _ => return Err("无效任务操作".into()),
        };
        let script = format!("{guard} && ( {instruction} )");
        let reply = conn
            .exec_capture(&format!("bash -c {}", q(&script)))
            .await?;
        if reply.code != 0 {
            return Err("任务不可用，仍在执行或目录权限已变化".into());
        }
        return Ok(JobRead {
            next: offset,
            data: String::new(),
            code: None,
            more: false,
        });
    }
    let inner = conn.inner.read().await;
    let s = &inner.sftp;
    op_timeout(async {
        let home = s.symlink_metadata(dir.as_str()).await.map_err(show)?;
        if !home.is_dir() || home.permissions.is_none_or(|m| m & 0o777 != 0o700) {
            return Err("任务目录权限无效".into());
        }
        let code_file = format!("{dir}/status");
        let code = if s.try_exists(code_file.as_str()).await.map_err(show)? {
            let mut f = s.open(code_file).await.map_err(show)?;
            let mut buf = String::new();
            (&mut f)
                .take(32)
                .read_to_string(&mut buf)
                .await
                .map_err(show)?;
            Some(buf.trim().parse::<i32>().map_err(|_| "无效任务退出状态")?)
        } else {
            None
        };
        let mut file = s.open(format!("{dir}/output")).await.map_err(show)?;
        let total = file.metadata().await.map_err(show)?.len();
        if total < offset {
            return Err("任务日志已被替换".into());
        }
        let n = (total - offset).min(256 * 1024) as usize;
        file.seek(SeekFrom::Start(offset)).await.map_err(show)?;
        let mut buf = vec![0; n];
        file.read_exact(&mut buf).await.map_err(show)?;
        let len = match std::str::from_utf8(&buf) {
            Err(e) if e.error_len().is_none() && (code.is_none() || total > offset + n as u64) => {
                e.valid_up_to()
            }
            _ => buf.len(),
        };
        let next = offset + len as u64;
        Ok(JobRead {
            next,
            data: String::from_utf8_lossy(&buf[..len]).into_owned(),
            code: code.filter(|_| next == total),
            more: next < total && len > 0,
        })
    })
    .await
}
#[tauri::command]
pub async fn ssh_workspace_job(
    state: State<'_, SshState>,
    session_id: String,
    id: String,
    offset: u64,
    action: String,
) -> Result<JobRead, String> {
    let conn = conn_for(&state, &session_id).await?;
    job_read(&conn, &id, offset, &action).await
}

#[tauri::command]
pub async fn ssh_workspace_query(
    state: State<'_, SshState>,
    session_id: String,
    directory: String,
    operation: String,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    use russh::ChannelMsg;
    if !path_ok(&directory) {
        return Err("请使用远端 Linux 目录".into());
    }
    let conn = conn_for(&state, &session_id).await?;
    let request = serde_json::to_vec(
        &serde_json::json!({"directory":directory,"operation":operation,"args":args}),
    )
    .map_err(show)?;
    let command = format!("exec python3 -I -B -c {}", q(include_str!("ssh_query.py")));
    let (mut channel, _) = conn.open_exec_channel_x11(&command, false).await?;
    channel.data(request.as_slice()).await.map_err(show)?;
    channel.eof().await.map_err(show)?;
    let mut bytes = Vec::new();
    let mut errors = Vec::new();
    let mut exit = None;
    let read = async {
        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { data } => bytes.extend_from_slice(&data),
                ChannelMsg::ExtendedData { data, .. } if errors.len() < 4096 => {
                    errors.extend_from_slice(&data)
                }
                ChannelMsg::ExitStatus { exit_status } => exit = Some(exit_status),
                ChannelMsg::Close => break,
                _ => {}
            }
        }
    };
    if tokio::time::timeout(std::time::Duration::from_secs(90), read)
        .await
        .is_err()
    {
        let _ = channel.close().await;
        return Err("远端操作超时，请缩小范围或在终端中核实".into());
    }
    if exit != Some(0) {
        return Err(format!(
            "远端操作需要 Python 3：{}",
            String::from_utf8_lossy(&errors)
        ));
    }
    let mut reply: serde_json::Value = serde_json::from_slice(&bytes).map_err(show)?;
    if let Some(e) = reply.get("error").and_then(|v| v.as_str()) {
        return Err(e.into());
    }
    Ok(reply["result"].take())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workspace_scope() {
        for outside in [
            "/work-other/file",
            "/work/../a",
            "relative",
            "/work/dir/./a",
        ] {
            assert!(!within("/work", outside));
        }
        assert!(within("/work", "/work/中文/a.sv"));
        assert!(task_dir("../name").is_err());
        assert!(task_dir("9b03d70b-ed76-4400-8a3c-51f489cc02a3")
            .unwrap()
            .starts_with("/tmp/digwriter-run-"));
    }
}
