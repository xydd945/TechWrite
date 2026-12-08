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

/// VcXsrv 启动参数。默认开启 GLX（Vivado/Qt 等 GUI 需要）；`disable_glx` 仅用于
/// GLX 初始化失败机器的兜底重试（纯软件 X 转发仍可用，但 Qt/OpenGL 程序可能受限）。
fn vcxsrv_args(log: &std::path::Path, disable_glx: bool) -> Vec<std::ffi::OsString> {
    let mut args: Vec<std::ffi::OsString> = [":0", "-multiwindow", "-ac", "-listen", "tcp", "-logfile"]
        .iter()
        .map(std::ffi::OsString::from)
        .collect();
    args.push(log.as_os_str().to_os_string());
    if disable_glx {
        args.push("-nowgl".into());
    }
    args
}

/// 等 X Server 监听 6000（最多 8 秒）；进程提前退出视为失败。
fn wait_listening(state: &XServerState) -> bool {
    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline {
        if port_listening() {
            return true;
        }
        if !state.alive() {
            break;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    false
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

    /* 先按默认（GLX 开启）启动；某些显卡驱动下 GLX 初始化会失败，再退回 `-nowgl`。
       Vivado/Qt 一类程序需要 GLX，之前的 `-nowgl` 是“能连上但打不开窗口”的根因。 */
    let mut last_detail = String::new();
    for disable_glx in [false, true] {
        let child = Command::new(&exe)
            .args(vcxsrv_args(&log, disable_glx))
            .env("TEMP", &tmp)
            .env("TMP", &tmp)
            .current_dir(&dir)
            .spawn();
        let child = match child {
            Ok(child) => child,
            Err(err) => {
                last_detail = format!("启动 X Server 失败：{err}");
                continue;
            }
        };
        *state.lock() = Some(child);
        if wait_listening(state) {
            let mut st = status(state);
            st.binary = Some(exe.display().to_string());
            return Ok(st);
        }
        last_detail = format!(
            "X Server 未能监听 6000（{}，日志：{}）",
            if disable_glx { "GLX 回退模式" } else { "GLX 模式" },
            log.display()
        );
        state.stop();
    }
    Err(last_detail)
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

#[cfg(test)]
mod tests {
    use super::vcxsrv_args;

    fn args_text(disable_glx: bool) -> Vec<String> {
        vcxsrv_args(std::path::Path::new("logs/vcxsrv.log"), disable_glx)
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn default_args_enable_glx_and_keep_logfile() {
        let args = args_text(false);
        assert!(!args.iter().any(|arg| arg == "-nowgl"), "默认必须启用 GLX（Vivado/Qt 需要）");
        assert!(args.iter().any(|arg| arg == "-ac"), "必须关闭 X 访问控制");
        assert!(args.iter().any(|arg| arg == "-logfile"), "必须显式指定日志文件");
        assert!(args.iter().any(|arg| arg.ends_with("vcxsrv.log")), "日志路径应追加在 -logfile 之后");
    }

    #[test]
    fn fallback_args_disable_glx() {
        let args = args_text(true);
        assert!(args.iter().any(|arg| arg == "-nowgl"), "回退模式应加 -nowgl");
        assert!(args.iter().any(|arg| arg == "-ac"), "回退模式仍锁定访问控制");
    }
}
