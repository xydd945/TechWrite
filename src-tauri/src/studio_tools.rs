//! Explicit opt-in stdio for a local language server or debug adapter.
//! The workspace supplies neither the executable nor launch arguments.
//! Frames are JSON with a byte-counted Content-Length, not terminal lines.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
};
use tauri::{ipc::Channel, State};
use tokio::{
    io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    process::Command,
    sync::{mpsc, oneshot},
};
use uuid::Uuid;

struct Pipe {
    root: PathBuf,
    background: bool,
    tx: mpsc::Sender<Value>,
    _stop: oneshot::Sender<()>,
}
#[derive(Clone, Default)]
pub struct Services(Arc<Mutex<HashMap<String, Pipe>>>);
impl Services {
    pub fn shutdown(&self) {
        if let Ok(mut pipes) = self.0.lock() {
            pipes.clear();
        }
    }
}

async fn read_frame(reader: &mut (impl AsyncBufRead + Unpin)) -> Result<Option<Value>, String> {
    let mut length = None;
    let mut budget = 8192;
    let mut line = Vec::new();
    loop {
        line.clear();
        let n = (&mut *reader)
            .take(budget)
            .read_until(b'\n', &mut line)
            .await
            .map_err(|e| e.to_string())?;
        if n == 0 && budget == 8192 {
            return Ok(None);
        }
        if n == 0 || line.last() != Some(&b'\n') {
            return Err("语言工具返回的帧头无效".into());
        }
        budget -= n as u64;
        if line == b"\r\n" || line == b"\n" {
            break;
        }
        let text = std::str::from_utf8(&line).map_err(|_| "工具返回的帧头不是文本")?;
        let (name, value) = text.split_once(':').ok_or("工具返回的帧头缺少字段")?;
        if name.eq_ignore_ascii_case("Content-Length") {
            let n = value
                .trim()
                .parse::<usize>()
                .map_err(|_| "工具返回的帧长度无效")?;
            if length.replace(n).is_some() || n == 0 || n > 128 * 1024 * 1024 {
                return Err("工具消息的帧长度异常".into());
            }
        }
    }
    let mut payload = vec![0u8; length.ok_or("工具消息缺少 Content-Length")?];
    reader
        .read_exact(&mut payload)
        .await
        .map_err(|_| "语义工具连接中断，消息不完整")?;
    let value: Value =
        serde_json::from_slice(&payload).map_err(|e| format!("工具消息格式错误 {e}"))?;
    if !value.is_object() {
        return Err("工具消息必须是对象".into());
    }
    Ok(Some(value))
}

async fn write_frame(writer: &mut (impl AsyncWrite + Unpin), message: Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(&message).map_err(|e| e.to_string())?;
    let header = format!("Content-Length: {}\r\n\r\n", bytes.len());
    writer
        .write_all(header.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    writer.write_all(&bytes).await.map_err(|e| e.to_string())?;
    writer.flush().await.map_err(|e| e.to_string())
}

pub(crate) fn executable(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || !path.is_file() {
        return Err("请选择本机可执行文件的完整路径".into());
    }
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
            || path
                .to_string_lossy()
                .to_ascii_lowercase()
                .starts_with(r"\\?\unc\")
        {
            return Err("请选择本机 .exe 文件，不支持网络路径和批处理".into());
        }
    }
    Ok(path)
}

#[tauri::command]
pub async fn studio_tool_open(
    program: String,
    local_port: Option<u16>,
    arguments: Vec<String>,
    protocol: String,
    workspace: String,
    events: Channel<Value>,
    state: State<'_, crate::AppState>,
    services: State<'_, Services>,
) -> Result<String, String> {
    if !matches!(
        protocol.as_str(),
        "lsp" | "dap" | "trace" | "device" | "verilator"
    ) {
        return Err("未识别的工具协议".into());
    }
    let root = crate::canonical_workspace(&state)?;
    if Path::new(&workspace).canonicalize().ok().as_ref() != Some(&root) {
        return Err("打开的工作区已变更".into());
    }
    type Reader = Box<dyn tokio::io::AsyncRead + Send + Unpin>;
    type Writer = Box<dyn tokio::io::AsyncWrite + Send + Unpin>;
    let mut process = None;
    #[cfg(windows)]
    let mut process_guard = None;
    let (mut input, output, mut errors): (Writer, Reader, Reader) = if let Some(port) = local_port {
        if !matches!(protocol.as_str(), "dap" | "trace" | "device")
            || port == 0
            || !program.is_empty()
            || !arguments.is_empty()
        {
            return Err("仅可附加到用户指定的本机调试端口".into());
        }
        let socket = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port)),
        )
        .await
        .map_err(|_| "本地 DAP 连接超时")?
        .map_err(|e| format!("无法连接本机调试适配器 {e}"))?;
        let _ = socket.set_nodelay(true);
        let (reader, writer) = socket.into_split();
        (
            Box::new(writer),
            Box::new(reader),
            Box::new(tokio::io::empty()),
        )
    } else {
        let path = executable(Path::new(&program))?;
        let mut cmd = if protocol == "verilator" {
            if !arguments.is_empty() {
                return Err("内置仿真桥只接受编译模型的路径".into());
            }
            let mut tool = Command::new(crate::hdl_tasks::simulation_python()?);
            tool.args(["-I", "-B", "-c", crate::hdl_tasks::SIMULATION_DRIVER])
                .arg(&path);
            tool
        } else {
            Command::new(&path)
        };
        cmd.args(arguments)
            .current_dir(crate::display_path(&root))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        let mut child = cmd.spawn().map_err(|e| format!("工具启动失败 {e}"))?;
        #[cfg(windows)]
        let guard =
            crate::process_group::attach(&child).map_err(|e| format!("无法跟踪工具进程组 {e}"))?;
        let input = child.stdin.take().ok_or("工具输入流不可用")?;
        let output = child.stdout.take().ok_or("工具输出流不可用")?;
        let errors = child.stderr.take().ok_or("工具错误流不可用")?;
        process = Some(child);
        #[cfg(windows)]
        {
            process_guard = Some(guard);
        }
        (Box::new(input), Box::new(output), Box::new(errors))
    };
    let mut output = BufReader::new(output);
    let id = Uuid::new_v4().to_string();
    let (tx, mut rx) = mpsc::channel::<Value>(24);
    let (stop, closed) = oneshot::channel();
    services.0.lock().map_err(|e| e.to_string())?.insert(
        id.clone(),
        Pipe {
            root,
            background: matches!(protocol.as_str(), "trace" | "verilator" | "device"),
            tx,
            _stop: stop,
        },
    );
    let key = id.clone();
    let pool = services.0.clone();
    tauri::async_runtime::spawn(async move {
        let read = async {
            while let Some(body) = read_frame(&mut output).await? {
                events
                    .send(json!({"kind":"packet","body":body}))
                    .map_err(|_| "界面已关闭")?;
            }
            Ok::<_, String>(())
        };
        let write = async {
            while let Some(msg) = rx.recv().await {
                write_frame(&mut input, msg).await?;
            }
            Ok::<_, String>(())
        };
        // Drain stderr even during shutdown. Keep only a small tail in
        // memory for a failed start, never persist it in application logs.
        let mut tail = Vec::new();
        let drain = async {
            let mut buffer = [0u8; 2048];
            while let Ok(n) = errors.read(&mut buffer).await {
                if n == 0 {
                    break;
                }
                if tail.len() + n > 4096 {
                    tail.drain(..tail.len() + n - 4096);
                }
                tail.extend_from_slice(&buffer[..n]);
            }
            std::future::pending::<()>().await
        };
        let result = tokio::select! {
            _=closed=>Ok(()),
            read=read=>read,
            write=write=>write,
            _=drain=>Ok(()),
        };
        #[cfg(windows)]
        drop(process_guard);
        if let Some(mut child) = process {
            let _ = child.kill().await;
        }
        if let Ok(mut all) = pool.lock() {
            all.remove(&key);
        }
        let _ = events.send(
            json!({"kind":"closed","error":result.err(),"detail":String::from_utf8_lossy(&tail)}),
        );
    });
    Ok(id)
}

#[tauri::command]
pub async fn studio_tool_send(
    id: String,
    owner: Option<String>,
    message: Value,
    services: State<'_, Services>,
    state: State<'_, crate::AppState>,
) -> Result<(), String> {
    if !message.is_object() {
        return Err("消息不是对象".into());
    }
    let (root, tx, background) = services
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .get(&id)
        .map(|p| (p.root.clone(), p.tx.clone(), p.background))
        .ok_or("工具已断开")?;
    if root != crate::canonical_workspace(&state)?
        && !(background && owner.as_deref().is_some_and(|s| Path::new(s) == Path::new(&crate::display_path(&root))))
    {
        return Err("工具未连接到此工程".into());
    }
    tokio::time::timeout(std::time::Duration::from_secs(5), tx.send(message))
        .await
        .map_err(|_| "工具长时间未接收输入")?
        .map_err(|_| "工具已断开".to_string())
}

#[tauri::command]
pub fn studio_tool_close(id: String, services: State<'_, Services>) -> Result<(), String> {
    services.0.lock().map_err(|e| e.to_string())?.remove(&id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn fragmented_frames_use_utf8_bytes_and_leave_next_header_intact() {
        let (mut tx, rx) = tokio::io::duplex(5);
        let writer = tokio::spawn(async move {
            write_frame(&mut tx, json!({"id":12,"symbol":"μ采样"}))
                .await
                .unwrap();
            tx.write_all(b"content-length: 2\r\nContent-Type: application/json\r\n\r\n{}")
                .await
                .unwrap();
        });
        let mut reader = BufReader::new(rx);
        assert_eq!(
            read_frame(&mut reader).await.unwrap().unwrap()["symbol"],
            "μ采样"
        );
        assert_eq!(read_frame(&mut reader).await.unwrap(), Some(json!({})));
        writer.await.unwrap();
        assert_eq!(read_frame(&mut reader).await.unwrap(), None);
    }
    #[tokio::test]
    async fn truncated_invalid_and_duplicate_frames_end_the_session() {
        for text in [
            "L: 2\r\n\r\n{}",
            "Content-Length: -2\r\n\r\n{}",
            "Content-Length: 2\r\nContent-Length: 2\r\n\r\n{}",
            "Content-Length: 3\r\n\r\n{}",
            "Content-Length: 9999999999\r\n\r\n",
            "Content-Length: 2\r\n\r\n[]",
            "{}",
        ] {
            assert!(read_frame(&mut text.as_bytes()).await.is_err(), "{text}");
        }
        assert!(read_frame(&mut "x".repeat(9999).as_bytes()).await.is_err());
    }
    #[test]
    fn a_workspace_relative_executable_is_rejected() {
        assert!(executable(Path::new("server.exe")).is_err());
    }
}
