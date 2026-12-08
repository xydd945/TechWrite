//! 内置 X Server 服务（终端 X11 支持，v1.29.3）。
//!
//! 随盘携带 VcXsrv 1.20.14（GPLv3，见 `resources/xserver/LICENCE.txt`），
//! 启动后监听本机 TCP 6000（DISPLAY `:0`），供 Remote-SSH 反向端口转发
//! （远端 `127.0.0.1:6000` → 本地 `127.0.0.1:6000`）后远程 GUI 程序使用：
//! 远端 `DISPLAY=127.0.0.1:0`。
//!
//! 两个真机踩过的坑（2026-12-08 实测）：
//! 1) XKB 会往 `%TEMP%` 写编译中间文件，沙箱/受限环境下会失败并触发
//!    “Failed to activate virtual core keyboard”→ 进程自杀；必须把子进程的
//!    TEMP/TMP 指到一个可写目录（这里用应用数据目录下的 `xserver/tmp`）。
//! 2) 日志默认写到 `%TEMP%\VCXSrv.0.log`，同样会失败，必须显式 `-logfile`。
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::Manager;

/// 本地 X 监听端口（display :0 → 6000）
pub const X_PORT: u16 = 6000;

#[derive(Default)]
pub struct XServerState {
    child: Mutex<Option<Child>>,
}

#[derive(serde::Serialize, Clone)]
pub struct XServerStatus {
    pub running: bool,
    pub display: String,
    pub port: u16,
    pub binary: Option<String>,
    pub detail: String,
}

impl XServerState {
    fn lock(&self) -> std::sync::MutexGuard<'_, Option<Child>> {
        self.child.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 进程是否仍活着（顺带回收僵尸）
    fn alive(&self) -> bool {
        let mut guard = self.lock();
        match guard.as_mut() {
            Some(child) => match child.try_wait() {
                Ok(None) => true,
                _ => {
                    *guard = None;
                    false
                }
            },
            None => false,
        }
    }

    /// 退出/停止：先温和终止，再强杀，确保不与应用一起残留
    pub fn stop(&self) {
        let mut guard = self.lock();
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

pub fn port_listening() -> bool {
    TcpStream::connect(("127.0.0.1", X_PORT)).is_ok()
}

fn resource_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(dir) = app.path().resource_dir() {
        let p = dir.join("xserver");
        if p.join("vcxsrv.exe").exists() {
            return Ok(p);
        }
    }
    /* 开发态回退：仓库内资源目录 */
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("xserver");
    if dev.join("vcxsrv.exe").exists() {
        return Ok(dev);
    }
    Err("未找到内置 X Server（resources/xserver/vcxsrv.exe）".to_string())
}

fn data_dir(app: &tauri::AppHandle) -> PathBuf {
    /* 优先应用数据目录；不可写（受限账户 / 沙箱）时回退系统 TEMP，两者都不行再用前者兜底 */
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(base) = app.path().app_local_data_dir() {
        candidates.push(base.join("xserver"));
    }
    candidates.push(std::env::temp_dir().join("techwriter-xserver"));
    for dir in &candidates {
        if std::fs::create_dir_all(dir.join("tmp")).is_ok() {
            return dir.clone();
        }
    }
    candidates.remove(0)
}

pub fn status(state: &XServerState) -> XServerStatus {
    let alive = state.alive();
    let listening = port_listening();
    XServerStatus {
        running: alive && listening,
        display: ":0".to_string(),
        port: X_PORT,
        binary: None,
        detail: if listening {
            "X Server 已监听 127.0.0.1:6000（DISPLAY=:0）".to_string()
        } else if alive {
            "X Server 进程在，但 6000 端口未就绪".to_string()
        } else {
            "X Server 未运行".to_string()
        },
    }
}

pub fn start(app: &tauri::AppHandle, state: &XServerState) -> Result<XServerStatus, String> {
    if state.alive() && port_listening() {
        return Ok(status(state));
    }
    if state.alive() {
        state.stop();
    }
    let dir = resource_dir(app)?;
    let exe = dir.join("vcxsrv.exe");
    let work = data_dir(app);
    let log = work.join("vcxsrv.log");
    let tmp = work.join("tmp");

    let child = Command::new(&exe)
        .args([
            ":0",
            "-multiwindow",
            "-ac",
            "-listen",
            "tcp",
            "-logfile",
        ])
        .arg(&log)
        .arg("-nowgl")
        .env("TEMP", &tmp)
        .env("TMP", &tmp)
        .current_dir(&dir)
        .spawn()
        .map_err(|e| format!("启动 X Server 失败：{e}"))?;
    *state.lock() = Some(child);

    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline {
        if port_listening() {
            let mut st = status(state);
            st.binary = Some(exe.display().to_string());
            return Ok(st);
        }
        if !state.alive() {
            break;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    let mut st = status(state);
    st.binary = Some(exe.display().to_string());
    st.detail = format!(
        "X Server 未能监听 6000（日志：{}）",
        log.display()
    );
    Err(st.detail)
}

#[tauri::command]
pub fn xserver_status(state: tauri::State<'_, XServerState>) -> XServerStatus {
    status(&state)
}

#[tauri::command]
pub fn xserver_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, XServerState>,
) -> Result<XServerStatus, String> {
    let out = start(&app, &state);
    let detail = match &out {
        Ok(st) => format!("xserver start ok: {}", st.display),
        Err(err) => format!("xserver start failed: {err}"),
    };
    crate::log_line(&detail);
    out
}

#[tauri::command]
pub fn xserver_stop(state: tauri::State<'_, XServerState>) -> XServerStatus {
    state.stop();
    let mut st = status(&state);
    st.running = false;
    st.detail = "X Server 已停止".to_string();
    crate::log_line("xserver stopped");
    st
}
