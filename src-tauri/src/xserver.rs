//! 内置 X Server 服务（终端 X11 支持，v1.29.3；端口冲突/字体随盘）。
//!
//! 随盘携带 VcXsrv 1.20.14（GPLv3，见 `resources/xserver/LICENCE.txt`），启动后监听
//! 127.0.0.1 的 TCP 6000（DISPLAY `:0`）。端口被占用时顺延 6001..6019（`:1`..`:19`），
//! 实际端口由 [`local_port`] 动态给出，Remote-SSH 的 x11 通道桥接到该端口。
//!
//! 启动策略：
//! 1. 仅在用户选择可信主机并启用图形转发或手动点击 X11 时启动。
//! 2. 内置服务使用短期认证文件。启动时核对监听者、授权握手和匿名拒绝。
//!    仅显式启用 DIGWRITER_XSERVER_ADOPT=1 时允许复用外部显示。
//!    外部进程不由应用终止。展示给界面的状态不含认证数据。
//! 3. **字体随盘**：精简包曾把 `fonts/` 删掉，xterm 报
//! `cannot load font "-Misc-Fixed-medium-R-*-*-13-120-75-75-C-120-ISO10646-1"`。
//! 现在补回 `fonts/misc`（含 fonts.dir/fonts.alias）、`fonts/TTF`、`fonts/encodings`
//! 与 `bitmaps/`，并显式 `-fp`，X 核心字体（xterm/xcalc/Qt 对话框）可用。
//!
//! 默认后端是随盘 VcXsrv（运行时协商 XInput2 版本）；内置 Xorg（`resources/xorg`，
//! Xming）仅作 VcXsrv 被策略拦截时的回退，实测只支持 XInput 1.x（不支持 XInput2），
//! 启动日志与诊断里会明确标注，需要 XI2 的程序请用 VcXsrv 或自定义 X410/WSLg。
//!
//! 内置 Xorg 包内**不带** `fonts/`，只靠默认 font path
//! （`<exe 目录>\fonts\{misc,TTF,75dpi,100dpi}`，实际不存在）→ 同样报
//! `cannot load font "-Misc-Fixed..."`。所以 [`xorg_args`] 也显式给 `-fp`，
//! 目录借同盘 `xserver/fonts`（两套后端共用一份字体，安装包不重复带 400+ 个 pcf）。
//!
//! VcXsrv 另外两个真机踩过的坑（2026-12-08 实测）：
//! 1) XKB 会往 `%TEMP%` 写编译中间文件，沙箱/受限环境下会失败并触发
//!    “Failed to activate virtual core keyboard”→ 进程自杀；必须把子进程的
//!    TEMP/TMP 指到一个可写目录（这里用应用数据目录下的 `xserver/tmp`）。
//! 2) 日志默认写到 `%TEMP%\VCXSrv.0.log`，同样会失败，必须显式 `-logfile`。
use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use crate::x11_auth::{Grant, Local};
use std::time::{Duration, Instant};

use tauri::Manager;

#[path = "x11_caps.rs"]
mod caps;

#[path = "x11_profile.rs"]
mod profile;
use profile::Profile;


/// 首选监听端口（display :0 → 6000）。
pub const X_PORT: u16 = 6000;
/// 冲突顺延上限（display :19 → 6019）；再往后就不再尝试，避免扫全端口。
pub const X_PORT_MAX: u16 = X_PORT + 19;

/// 当前实际使用的端口（桥接与状态查询都读它）。0 表示还没确定，按 [`X_PORT`] 处理。
static ACTIVE_PORT: AtomicU16 = AtomicU16::new(0);

/// 单次启动等待监听的时长；GLX/nowgl 两次尝试 × 最多 3 个端口。
const START_TIMEOUT: Duration = Duration::from_secs(6);
const PROBE_TIMEOUT: Duration = Duration::from_millis(400);

/// 当前桥接端口。未启动/未探测时回落到 6000。
pub fn local_port() -> u16 {
    let port = ACTIVE_PORT.load(Ordering::SeqCst);
    if port == 0 { X_PORT } else { port }
}

#[derive(Default)]
struct Inner {
    // Preserve the policy of this process when the next launch is configured.
    profile: Option<Profile>,
    software: bool,
    child: Option<Child>,
    authority: Option<Arc<Local>>,
    /// Only a process launched by this application can be stopped by us.
    adopted_pid: Option<u32>,
    port: u16,
    binary: Option<String>,
    /// 最近一次启动失败的详细原因（状态/胶囊/诊断面板直接展示）。
    last_error: Option<String>,
}

#[derive(Default, Clone)]
struct BackendConfig {
    cmd: String,
    /// 支持 {display} {port} {log} {fonts} {auth} 参数。
    args: Option<String>,
}

#[derive(Default, Clone)]
struct Launch {
    custom: Option<BackendConfig>,
    profile: Profile,
}
static CONFIG: Mutex<Option<Launch>> = Mutex::new(None);

fn custom_backend() -> Launch {
    CONFIG
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .unwrap_or_default()
}

#[derive(Default)]
pub struct XServerState {
    inner: Mutex<Inner>,
    /// 串行化 start：应用启动的自动开启与「连接前 ensure」可能同时到达，
    /// 两个线程各自 spawn 会互相把对方刚起的 VcXsrv 当成残留而 stop 掉。
    start_guard: Mutex<()>,
}

#[derive(serde::Serialize, Clone)]
pub struct XServerStatus {
    pub profile: Option<Profile>,
    pub software: bool,
    pub running: bool,
    pub instance: Option<u32>,
    pub display: String,
    pub port: u16,
    pub binary: Option<String>,
    pub detail: String,
}

impl XServerState {
    fn probe<T>(&self,port:u16,read:impl FnOnce(&[u8])->std::io::Result<T>)->Result<T,String> {
        let (pid,auth) = {
            let state = self.lock();
            if state.port != port || port == 0 { return Err("显示服务已变化，请重新检查".into()); }
            (state.child.as_ref().map(Child::id).or(state.adopted_pid),state.authority.clone())
        };
        // Check ownership again before sending the managed display token.
        #[cfg(windows)]
        if pid.is_none() || port_owner_pid(port)!=pid {
            return Err("无法确认本机显示服务归属，未发送授权信息".into());
        }
        #[cfg(not(windows))]
        let _ = pid;
        let probe = auth.map(|a|a.probe());
        let empty = [b'l',0,11,0,0,0,0,0,0,0,0,0];
        let packet=probe.as_ref().map(|p|p.as_slice()).unwrap_or(&empty);
        read(packet).map_err(|e|e.to_string())
    }

    fn xi2(&self,port:u16)->Result<Option<(u16,u16)>,String> {
        self.probe(port,|packet|caps::version(port,packet))
    }

    /// A normal terminal needs no network round trip. Propagate only an
    /// explicitly started display, with its file name for local X clients.
    pub(crate) fn terminal_display(&self) -> Option<(u16, Option<PathBuf>)> {
        let mut inner = self.lock();
        if inner.port == 0 || inner.port != ACTIVE_PORT.load(Ordering::SeqCst) {
            return None;
        }
        if let Some(child) = inner.child.as_mut() {
            if !matches!(child.try_wait(), Ok(None)) {
                inner.child = None;
                inner.authority = None;
                inner.port = 0;
                return None;
            }
        } else if !adopt_external_enabled() {
            return None;
        }
        Some((inner.port, inner.authority.as_ref().map(|a|a.path().to_owned())))
    }


    pub(crate) fn grant(&self, port: u16) -> Result<Arc<Grant>,String> {
        let inner = self.lock();
        if port==0 || inner.port!=port || ACTIVE_PORT.load(Ordering::SeqCst)!=port {
            return Err("本机显示服务已变化，请重新连接".into());
        }
        Grant::new(inner.authority.as_ref()).map_err(|e|format!("无法准备 X11 会话授权: {e}"))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 本进程拉起的 VcXsrv 是否仍活着（顺带回收僵尸）。
    fn child_alive(&self) -> bool {
        let mut inner = self.lock();
        match inner.child.as_mut() {
            Some(child) => match child.try_wait() {
                Ok(None) => true,
                _ => {
                    inner.child = None;
                    inner.authority = None;
                    inner.port = 0;
                    false
                }
            },
            None => false,
        }
    }

    /// Only a child we started belongs to this application. Borrowed X servers
    /// can be in use by other GUI applications, even if they use VcXsrv too.
    pub fn stop(&self) {
        let _guard = self.start_guard.lock().unwrap_or_else(|e| e.into_inner());
        self.stop_locked();
    }

    fn stop_locked(&self) {
        ACTIVE_PORT.store(0, Ordering::SeqCst);
        let child = {
            let mut inner = self.lock();
            inner.adopted_pid = None;
            inner.profile = None;
            inner.software = false;
            inner.child.take()
        };
        if let Some(mut child) = child {
            let _ = child.kill();
            let _ = child.wait();
        }
        {
            let mut inner = self.lock();
            inner.port = 0;
            inner.authority = None;
            inner.binary = None;
            inner.last_error = None;
        }
        ACTIVE_PORT.store(0, Ordering::SeqCst);
    }
}

fn connect_ok(port: u16, timeout: Duration) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    // A wildcard listener can coexist with a loopback bind on Windows.
    // This path checks only the selected port. An unselected status never connects.
    TcpStream::connect_timeout(&addr, timeout).is_ok()
}

/// 当前端口是否在监听（只看 [`local_port`]，不扫端口，供状态轮询用）。
pub fn port_listening() -> bool {
    let port = ACTIVE_PORT.load(Ordering::SeqCst);
    port != 0 && connect_ok(port, Duration::from_millis(300))
}

/// 端口上跑的是不是 X Server：发一个最小的 X11 连接建立包（小端、协议 11.0、无 auth），
/// 服务器会回 1 字节（1=成功，0=需要认证/失败）。非 X 协议的服务要么不应答、要么回垃圾。
fn probe_x11_setup(port: u16, timeout: Duration) -> Option<u8> {
    let empty = [b'l',0,11,0,0,0,0,0,0,0,0,0];
    check_setup(port,timeout,&empty)
}

fn check_setup(port:u16,timeout:Duration, packet:&[u8]) -> Option<u8> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, timeout).ok()?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    stream.write_all(packet).ok()?;
    let mut head = [0u8; 1];
    match stream.read_exact(&mut head) {
        Ok(()) if head[0] == 0 || head[0] == 1 => Some(head[0]),
        _ => None,
    }
}

#[cfg(test)]
fn probe_x11(port: u16, timeout: Duration) -> bool {
    probe_x11_setup(port, timeout).is_some()
}

/// External display reuse is an explicit decision. An unrelated service
/// accepting the same port is never sufficient proof of a running backend.
fn adopt_external_enabled() -> bool {
    matches!(std::env::var("DIGWRITER_XSERVER_ADOPT"), Ok(v) if v.trim() == "1")
}

/// GUI 进程拉控制台子程序会新分配黑窗，统一带 CREATE_NO_WINDOW。
#[cfg(not(windows))]
fn quiet(cmd: Command) -> Command {cmd}

#[cfg(windows)]
fn quiet(mut cmd: Command) -> Command {
    use std::os::windows::process::CommandExt as _;
    cmd.creation_flags(0x0800_0000);
    cmd
}

/// 事件循环里读端口占用进程：`netstat -ano -p tcp`。
#[cfg(windows)]
fn port_owner_pid(port: u16) -> Option<u32> {
    let out = quiet(Command::new("netstat")).args(["-ano", "-p", "tcp"]).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 5 {
            continue;
        }
        if !cols[0].eq_ignore_ascii_case("TCP") || !cols[3].eq_ignore_ascii_case("LISTENING") {
            continue;
        }
        let local_port = cols[1].rsplit(':').next().and_then(|n| n.parse::<u16>().ok());
        if local_port == Some(port) {
            if let Ok(pid) = cols[4].parse::<u32>() {
                return Some(pid);
            }
        }
    }
    None
}

#[cfg(not(windows))]
fn port_owner_pid(_port: u16) -> Option<u32> {
    None
}

/// 端口占用进程的镜像名（`tasklist` CSV 的第一列）。
#[cfg(windows)]
fn image_name(pid: u32) -> Option<String> {
    let out = quiet(Command::new("tasklist"))
        .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first = text.lines().next()?.trim();
    let name = first.trim_start_matches('"').split('"').next()?.trim();
    if name.is_empty() { None } else { Some(name.to_string()) }
}

#[cfg(not(windows))]
fn image_name(_pid: u32) -> Option<String> {
    None
}

fn is_vcxsrv(pid: u32) -> bool {
    image_name(pid)
        .map(|name| name.eq_ignore_ascii_case("vcxsrv.exe"))
        .unwrap_or(false)
}

/// 仅在用户主动指定时复用允许本地访问的外部 X Server。
fn find_adoptable(profile:Profile) -> Option<(u16, Option<u32>)> {
    if !adopt_external_enabled() || !profile.legacy_ok(){return None;}
    for port in profile.ports() {
        /* 空闲端口直接跳过：Windows 上对没人监听的 loopback 端口 connect_timeout
           会等满超时，扫 20 个端口可白等 8 秒（公司电脑连接 X11 时明显变慢）。
           端口被占用（bind 失败）才值得发 X11 探测包。 */
        if TcpListener::bind(("127.0.0.1", port)).is_ok() {
            continue;
        }
        let Some(status) = probe_x11_setup(port, PROBE_TIMEOUT) else {
            continue;
        };
        let pid = port_owner_pid(port);
        if status == 1 && pid.map(is_vcxsrv).unwrap_or(false) {
            return Some((port, pid));
        }
        /* setup 回 1 = 服务器不需要认证，X11 转发可直接接上；回 0 需要 cookie，
           复用也连不通，跳过。外部 X Server 不归本进程所有，停止时不会 kill。 */
        if status == 1 && pid.is_some() && adopt_external_enabled() {
            crate::log_line(&format!(
                "xserver: 复用外部 X Server 127.0.0.1:{port}（非 VcXsrv；停止时不会结束它）"
            ));
            return Some((port, pid));
        }
        crate::log_line(&format!(
            "xserver: 127.0.0.1:{port} 上的 X Server 不可复用（auth={status}，非 VcXsrv）"
        ));
    }
    None
}

fn resource_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(dir) = app.path().resource_dir() {
        for p in [dir.join("xserver"), dir.join("resources").join("xserver")] {
            if p.join("vcxsrv.exe").is_file() {
                return Ok(p);
            }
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

// The bundled X servers validate individual command-line arguments before
// parsing options. Keep authentication and log files inside a user-writable
// directory, with room for the full random authorization filename.
fn service_paths_fit(base: &Path) -> bool {
    ["tmp/dwx-000000000000.auth", "vcxsrv.log"].iter().all(|file| {
        let path=base.join(file);
        let name=path.to_string_lossy();
        name.is_ascii() && name.len()<=128 && !name.chars().any(char::is_control)
    })
}

#[cfg(windows)]
fn short_directory(path: &Path) -> Option<PathBuf> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;
    let input:Vec<u16>=path.as_os_str().encode_wide().chain([0]).collect();
    let mut output=[0u16;260];
    // Both buffers are live, input is NUL-terminated, output size is in WCHARs.
    let n=unsafe{GetShortPathNameW(input.as_ptr(),output.as_mut_ptr(),output.len() as u32)} as usize;
    (n>0 && n<output.len()).then(||PathBuf::from(OsString::from_wide(&output[..n])))
}

fn location_file(app:&tauri::AppHandle)->Result<PathBuf,String>{
    app.path().app_local_data_dir().map(|p|p.join("x11-preferences.json")).map_err(|e|e.to_string())
}
fn check_writable(folder:&Path)->bool{
    use std::fs::OpenOptions;
    let path=folder.join(format!(".probe-{}",uuid::Uuid::new_v4().simple()));
    let Ok(mut handle)=OpenOptions::new().write(true).create_new(true).open(&path) else{return false;};
    let success=handle.write_all(b"ok").is_ok();
    drop(handle);
    std::fs::remove_file(path).is_ok() && success
}
fn selected_location(app:&tauri::AppHandle)->Option<PathBuf>{
    let raw=std::fs::read(location_file(app).ok()?).ok()?;
    serde_json::from_slice::<PathBuf>(&raw).ok().filter(|p|p.is_absolute()&&p.ends_with("DigWriterX11"))
}
fn prepare_directory(folder:&Path)->Result<PathBuf,String>{
    let tmp=folder.join("tmp");
    for path in [folder,tmp.as_path()]{
        match std::fs::create_dir(path){
            Ok(())=>{},
            Err(error) if error.kind()==std::io::ErrorKind::AlreadyExists=>{},
            Err(_)=>return Err("X11 工作目录不可用，请检查磁盘和写入权限".into()),
        }
        let meta=std::fs::symlink_metadata(path).map_err(|_|"无法读取目录")?;
        if meta.is_symlink()||!meta.is_dir(){return Err("请选择普通文件夹，不要使用链接".into());}
        #[cfg(windows)]{
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes()&0x400!=0{return Err("工作目录不能为重解析点".into());}
        }
        if !check_writable(path){return Err("X11 目录不可写，请选择另一个本机私有目录".into());}
    }
    if service_paths_fit(folder){return Ok(folder.to_path_buf());}
    #[cfg(windows)]
    if let Some(p)=short_directory(folder).filter(|p|service_paths_fit(p)){return Ok(p);}
    Err("请使用较短的本机 ASCII 目录，方便 X11 后端读取".into())
}
#[tauri::command(async)]
pub fn xserver_location(window:tauri::WebviewWindow,action:String)->Result<Option<String>,String>{
    use tauri_plugin_dialog::DialogExt;
    if window.label()!="main"{return Err("请从工作台设置中选择工作目录".into());}
    let app=window.app_handle();
    let file=location_file(app)?;
    match action.as_str(){
        "choose"=>{
            if let Some(value)=app.dialog().file().blocking_pick_folder(){
                let chosen=value.into_path().map_err(|_|"请选择本机目录")?;
                let parent=chosen.canonicalize().map_err(|_|"目录不可用")?;
                let local=PathBuf::from(crate::display_path(&parent));
                #[cfg(windows)]{
                    use std::os::windows::ffi::OsStrExt;
                    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
                    let drive=local.ancestors().last().ok_or("缺少盘符")?;
                    let root:Vec<u16>=drive.as_os_str().encode_wide().chain([0]).collect();
                    // SAFETY: a live null-terminated root path, no writable pointers.
                    if !matches!(unsafe{GetDriveTypeW(root.as_ptr())},2|3|6){
                        return Err("请选择本机私有文件夹，不使用网络目录".into());
                    }
                }
                let base=local.join("DigWriterX11");
                prepare_directory(&base)?;
                std::fs::create_dir_all(file.parent().unwrap()).map_err(|e|e.to_string())?;
                crate::document_io::atomic(&file,&serde_json::to_vec(&base).map_err(|e|e.to_string())?)?;
            }
        }
        "default"=>{
            if file.is_file(){std::fs::remove_file(&file).map_err(|e|e.to_string())?;}
        }
        "get"=>{},
        _=>return Err("未知的显示目录操作".into())
    }
    Ok(selected_location(app).map(|p|crate::display_path(&p)))
}

fn data_dir(app:&tauri::AppHandle)->PathBuf {
    let temp=std::env::temp_dir();
    let mut candidates=Vec::new();
    if let Ok(base)=app.path().app_local_data_dir(){
        candidates.push(base.join("xserver"));
    }
    candidates.push(temp.join("dwx"));
    if let Some(local)=std::env::var_os("LOCALAPPDATA"){candidates.push(PathBuf::from(local).join("DWX11"));}
    let mut fallback=None;
    for dir in &candidates {
        if std::fs::create_dir_all(dir.join("tmp")).is_err(){continue;}
        if service_paths_fit(dir){return dir.clone();}
        #[cfg(windows)]
        if let Some(short)=short_directory(dir).filter(|p|service_paths_fit(p)){return short;}
        fallback.get_or_insert_with(||dir.clone());
    }
    fallback.unwrap_or_else(||candidates.remove(0))
}

// Do not give a bundled GUI helper the IDE's project, toolchain, model or
// credential environment. Its own tools live alongside it. External backends
// keep their user-configured environment.
fn bundled_command(exe:&Path,dir:&Path)->Command {
    let mut command=quiet(Command::new(exe));
    #[cfg(windows)]
    {
        command.env_clear();
        for name in ["SystemRoot","WINDIR","SystemDrive","ComSpec","USERPROFILE",
                     "USERNAME","USERDOMAIN","LOCALAPPDATA","APPDATA","LANG","LC_ALL"] {
            if let Some(value)=std::env::var_os(name){
                if value.len()<1950 {command.env(name,value);}
            }
        }
        if let Some(root)=std::env::var_os("SystemRoot").map(PathBuf::from) {
            if let Ok(path)=std::env::join_paths([dir.to_path_buf(),root.join("System32"),root]){
                command.env("PATH",path);
            }
        }
    }
    command.current_dir(dir);
    command
}

/// X 核心字体路径：misc（fixed/6x13 等）、TTF（Luxi/Vera）、以及 XWin 内置字体。
/// 精简包缺 `fonts/` 是 xterm 报 `cannot load font` 的根因。
fn font_path(dir: &Path) -> String {
    let misc = dir.join("fonts").join("misc");
    let ttf = dir.join("fonts").join("TTF");
    format!("{},{},built-ins", misc.display(), ttf.display())
}

pub fn status(state: &XServerState) -> XServerStatus {
    let alive=state.child_alive();
    let (stored_port, binary, adopted, last_error, instance, profile, software) = {
        let inner = state.lock();
        (
            inner.port,
            inner.binary.clone(),
            inner.adopted_pid.is_some(),
            inner.last_error.clone(),
            inner.child.as_ref().map(Child::id).or(inner.adopted_pid),
            inner.profile,
            inner.software,
        )
    };
    let port = if stored_port == 0 { local_port() } else { stored_port };
    let listening = stored_port != 0 && stored_port == ACTIVE_PORT.load(Ordering::SeqCst)
        && (alive || (adopted && instance==port_owner_pid(port))) && port_listening();
    let display = format!(":{}", port.saturating_sub(X_PORT));
    XServerStatus {
        profile: profile.filter(|_|listening),
        software,
        running: listening,
        instance,
        display: display.clone(),
        port,
        binary,
        detail: if listening {
            if adopted {
                format!("X Server 已监听 127.0.0.1:{port}（DISPLAY={display}，复用已有 VcXsrv）")
            } else {
                format!("X Server 已监听 127.0.0.1:{port}（DISPLAY={display}）")
            }
        } else if alive {
            format!("X Server 进程在，但 {port} 端口未就绪")
        } else if let Some(err) = last_error {
            format!("X Server 未运行（最近失败：{err}）")
        } else {
            "X Server 未运行".to_string()
        },
    }
}

/// WGL controls native acceleration. Software rendering and disabling GLX
/// are distinct policies, even if both disable WGL.
fn vcxsrv_args(log: &Path, software: bool, display: u16, fonts: &str, auth: &Path, profile:Profile) -> Vec<OsString> {
    let mut args: Vec<OsString> = [
        OsString::from(format!(":{display}")),
        OsString::from("-auth"),
        auth.as_os_str().to_os_string(),
        OsString::from("-listen"),
        OsString::from("tcp"),
        OsString::from("-fp"),
        OsString::from(fonts),
        OsString::from("-logfile"),
        log.as_os_str().to_os_string(),
    ]
    .into_iter()
    .collect();
    args.extend(profile.options(software));
    args
}

/// 等指定端口进入监听（最多 [`START_TIMEOUT`]）；进程提前退出视为失败。
fn wait_listening(state: &XServerState, port: u16) -> bool {
    let deadline = Instant::now() + START_TIMEOUT;
    while Instant::now() < deadline {
        if connect_ok(port, Duration::from_millis(200)) {
            let local=state.lock().authority.clone();
            if let Some(authority)=local {
                #[cfg(windows)]
                if port_owner_pid(port) != state.lock().child.as_ref().map(Child::id) {
                    std::thread::sleep(Duration::from_millis(100));
                    continue;
                }
                if check_setup(port,PROBE_TIMEOUT,&authority.probe())==Some(1) {
                    // Failure to enforce authentication is a start failure,
                    // even when the server also accepted our authorization.
                    // Local X servers can reset between the last probe client
                    // closing and the next setup. A timeout is inconclusive.
                    // Require a positive rejection before declaring readiness.
                    match probe_x11_setup(port,PROBE_TIMEOUT) {
                        Some(0) => return true,
                        Some(_) => return false,
                        None => {}
                    }
                }
            } else if probe_x11_setup(port,PROBE_TIMEOUT)==Some(1) {return true;}
        }
        if !state.child_alive() {
            break;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    false
}

/// 启动用户配置的外部 X Server（X410 / Xming / WSLg 等）。参数支持
/// {display} {port} {log} {fonts} {auth} 占位符。
fn spawn_custom(
    state: &XServerState,
    cfg: &BackendConfig,
    log: &Path,
    port: u16,
    fonts: &str,
) -> Result<(), String> {
    let display = port.saturating_sub(X_PORT).to_string();
    let template = cfg
        .args
        .clone()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| format!(":{display} -multiwindow -auth {{auth}} -listen tcp -logfile {{log}}"));
    let local = if template.contains("{auth}") {
        Some(Local::create(log.parent().ok_or("无可用的临时目录")?, port-X_PORT)
            .map_err(|e|format!("X11 认证文件创建失败: {e}"))?)
    } else { None };
    // Substitute after tokenization to keep paths containing spaces intact.
    let parts: Vec<String> = template.split_whitespace().map(|arg| {
        let arg = arg.replace("{display}",&display).replace("{port}",&port.to_string())
            .replace("{log}",&log.display().to_string()).replace("{fonts}",fonts);
        match &local {
            Some(auth)=>arg.replace("{auth}",&auth.path().display().to_string()),
            None=>arg,
        }
    }).collect();
    if parts.is_empty() {
        return Err("自定义 X Server 参数为空".to_string());
    }
    let child = Command::new(&cfg.cmd)
        .args(&parts)
        .spawn()
        .map_err(|err| format!("自定义 X Server 启动失败（{}）：{err}", cfg.cmd))?;
    {
        let mut inner = state.lock();
        inner.child = Some(child);
        inner.authority = local;
        inner.adopted_pid = None;
        inner.port = port;
        inner.binary = Some(cfg.cmd.clone());
        inner.last_error = None;
    }
    Ok(())
}

/// 内置 Xorg（随盘 Xming 6.9，Xorg 1.20）：VcXsrv 被策略拦截时的第二套实现。
fn xorg_dir(dir: &Path) -> PathBuf {
    dir.parent().map(|p| p.join("xorg")).unwrap_or_else(|| dir.join("xorg"))
}

/// 内置 Xorg 的核心字体目录：优先 `xorg/fonts/<sub>`（将来若把字体补进 Xorg 包），
/// 没有就用同盘 `xserver/fonts/<sub>`。Xming 包本身只有 exe + dll + xkb/locale。
fn xorg_font_dir(xorg: &Path, xserver: &Path, sub: &str) -> PathBuf {
    let own = xorg.join("fonts").join(sub);
    if own.is_dir() { own } else { xserver.join("fonts").join(sub) }
}

/// 内置 Xorg 的 `-fp` 值。末尾 `built-ins` 是 XWin/Xming 自带字体，必须保留。
fn xorg_font_path(xorg: &Path, xserver: &Path) -> String {
    format!(
        "{},{},built-ins",
        xorg_font_dir(xorg, xserver, "misc").display(),
        xorg_font_dir(xorg, xserver, "TTF").display()
    )
}

/// Xming 启动参数。`-fp` 不能省：Xming 默认 font path 指向不存在的
/// `<exe 目录>/fonts/*`，远端 xterm 会退化成 `cannot load font "-Misc-Fixed-..."`。
fn xorg_args(display: u16, fonts: &str, auth: &Path) -> Vec<OsString> {
    [
        OsString::from(format!(":{display}")),
        OsString::from("-multiwindow"),
        OsString::from("-auth"),
        auth.as_os_str().to_os_string(),
        /* Xming 需要显式 screen；它不接受 -logfile，日志走 %TEMP%/Xming.N.log */
        OsString::from("-screen"),
        OsString::from("0"),
        OsString::from("1920x1080x24"),
        OsString::from("-fp"),
        OsString::from(fonts),
    ]
    .into_iter()
    .collect()
}

fn spawn_xorg(
    state: &XServerState,
    exe: &Path,
    dir: &Path,
    tmp: &Path,
    fonts: &str,
    port: u16,
) -> Result<(), String> {
    let display = port.saturating_sub(X_PORT);
    let authority = Local::create(tmp,display).map_err(|e|format!("X11 认证文件创建失败: {e}"))?;
    let child = bundled_command(exe,dir)
        .args(xorg_args(display, fonts,authority.path()))
        .env("XAUTHORITY", authority.path())
        .env("TEMP", tmp)
        .env("TMP", tmp)
        .current_dir(dir)
        .spawn()
        .map_err(|err| format!("内置 Xorg 启动失败：{err}"))?;
    {
        let mut inner = state.lock();
        inner.child = Some(child);
        inner.authority = Some(authority);
        inner.adopted_pid = None;
        inner.port = port;
        inner.binary = Some(exe.display().to_string());
        inner.last_error = None;
    }
    Ok(())
}

fn spawn_vcxsrv(
    state: &XServerState,
    exe: &Path,
    dir: &Path,
    log: &Path,
    tmp: &Path,
    fonts: &str,
    port: u16,
    software: bool,
    profile: Profile,
) -> Result<(), String> {
    let authority = Local::create(tmp,port-X_PORT).map_err(|e|format!("X11 认证文件创建失败: {e}"))?;
    // VcXsrv resolves the -auth argument independently of the process CWD.
    // Use a short absolute file name. Its random suffix is not the credential.
    let child = bundled_command(exe,dir)
        .args(vcxsrv_args(log, software, port - X_PORT, fonts,authority.path(),profile))
        .args(if cfg!(test) { &["-noclipboard", "-notrayicon"][..] } else { &[][..] })
        .env("XAUTHORITY", authority.path())
        .env("TEMP", tmp)
        .env("TMP", tmp)
        .current_dir(dir)
        .spawn()
        .map_err(|err| format!("启动 X Server 失败：{err}"))?;
    {
        let mut inner = state.lock();
        inner.child = Some(child);
        inner.authority = Some(authority);
        inner.adopted_pid = None;
        inner.port = port;
        inner.binary = Some(exe.display().to_string());
        inner.profile = Some(profile);
        inner.software = software;
        inner.last_error = None;
    }
    Ok(())
}

pub fn start(app: &tauri::AppHandle, state: &XServerState) -> Result<XServerStatus, String> {
    /* 自动开启线程与连接前 ensure 可能并发；串行化，避免两个 start 互相 stop。
       锁只覆盖 start 本身（最长约 3 个端口 × 2 次 GLX 回退），不覆盖状态查询。 */
    let _start_guard = state.start_guard.lock().unwrap_or_else(|e| e.into_inner());
    if state.child_alive() {
        let port = state.lock().port;
        if port != 0 && connect_ok(port, Duration::from_millis(300)) {
            ACTIVE_PORT.store(port, Ordering::SeqCst);
            return Ok(status(state));
        }
        state.stop_locked();
    }
    let launch=custom_backend();
    let profile=launch.profile;

    /* 复用上次残留 / 另一个实例的 VcXsrv：先确认端口上是 X Server 再接手。 */
    if let Some((port, pid)) = find_adoptable(profile) {
        {
            let mut inner = state.lock();
            inner.adopted_pid = pid;
            inner.port = port;
            inner.child = None;
            inner.binary = None;
        }
        ACTIVE_PORT.store(port, Ordering::SeqCst);
        crate::log_line(&format!(
            "xserver: 复用已监听的 X Server（127.0.0.1:{port}，DISPLAY=:{}）",
            port - X_PORT
        ));
        return Ok(status(state));
    }

    let dir = resource_dir(app)?;
    let exe = dir.join("vcxsrv.exe");
    let work = match selected_location(app){
        Some(base)=>prepare_directory(&base)?,
        None=>data_dir(app),
    };
    let log = work.join("vcxsrv.log");
    let tmp = work.join("tmp");
    let fonts = font_path(&dir);

    /* 自定义后端优先：公司云桌面拦截随盘 VcXsrv 时，可直接指向 X410/Xming/WSLg。 */
    if let Some(cfg) = launch.custom {
        let port = profile.ports()
            .find(|port| TcpListener::bind(("127.0.0.1", *port)).is_ok());
        if let Some(port) = port {
            match spawn_custom(state, &cfg, &log, port, &fonts) {
                Ok(()) if wait_listening(state, port) && (!profile.require_xi2 || matches!(state.xi2(port),Ok(Some(_)))) => {
                    ACTIVE_PORT.store(port, Ordering::SeqCst);
                    state.lock().last_error = None;
                    let mut st = status(state);
                    st.detail = format!("{}（自定义后端：{}）", st.detail, cfg.cmd);
                    crate::log_line(&format!("xserver: 自定义后端启动成功 {}", st.detail));
                    return Ok(st);
                }
                Ok(()) => {
                    state.stop_locked();
                    state.lock().last_error = Some(format!(
                        "自定义 X Server 未监听 127.0.0.1:{port}"
                    ));
                }
                Err(err) => {
                    state.stop_locked();
                    state.lock().last_error = Some(err);
                }
            }
        }
    }

    if !service_paths_fit(&work) {
        return Err("内置 X Server 的认证目录过长或含有后端不支持的字符，请为当前账户设置较短的本机临时目录。".into());
    }
    let ports: Vec<u16> = profile.ports()
        .filter(|port| TcpListener::bind(("127.0.0.1", *port)).is_ok())
        .take(3)
        .collect();
    if ports.is_empty() {
        return Err(format!(
            "127.0.0.1:{}–{} 全部被占用，无法启动内置 X Server",profile.ports().start(),profile.ports().end()
        ));
    }

    let mut last_detail = String::new();
    'ports: for port in ports {
        for &software in profile.attempts() {
            if let Err(err) = spawn_vcxsrv(state, &exe, &dir, &log, &tmp, &fonts, port, software, profile) {
                last_detail = err;
                continue;
            }
            if wait_listening(state, port) {
                if profile.require_xi2 && !matches!(state.xi2(port),Ok(Some(_))) {
                    last_detail="当前显示服务未能协商 XInput2，已按设置停止启动。".to_owned();
                    state.stop_locked();
                    break 'ports;
                }
                ACTIVE_PORT.store(port, Ordering::SeqCst);
                let mut st = status(state);
                st.binary = Some(exe.display().to_string());
                crate::log_line(&format!(
                    "xserver: 启动成功 {}（WGL={}，字体 {fonts}）",
                    st.detail,
                    if software { "off" } else { "auto/on" }
                ));
                return Ok(st);
            }
            if !log.exists(){
                last_detail = format!("内置 X Server 未能创建日志 {}，请在设置中选择可写的 X11 工作目录后重启",log.display());
                state.stop_locked();
                break 'ports;
            }
            last_detail = format!(
                "X Server 未能监听 127.0.0.1:{port}（{}，日志：{}）",
                if software { "软件渲染模式" } else { "默认渲染模式" },
                log.display()
            );
            state.stop_locked();
        }
    }
    /* 内置 Xorg（Xming）：只在 VcXsrv 被公司策略拦截/启动失败时回退。
       注意：Xming 只支持 XInput 1.x，不支持 XInput2（实测 XIQueryVersion 失败）。 */
    {
        let xorg_dir = xorg_dir(&dir);
        let xorg_exe = xorg_dir.join("Xming.exe");
        if profile.legacy_ok() && xorg_exe.is_file() {
            let port = profile.ports()
                .find(|port| TcpListener::bind(("127.0.0.1", *port)).is_ok());
            if let Some(port) = port {
                let xorg_fonts = xorg_font_path(&xorg_dir, &dir);
                match spawn_xorg(state, &xorg_exe, &xorg_dir, &tmp, &xorg_fonts, port) {
                    Ok(()) if wait_listening(state, port) => {
                        ACTIVE_PORT.store(port, Ordering::SeqCst);
                        state.lock().last_error = None;
                        let mut st = status(state);
                        st.binary = Some(xorg_exe.display().to_string());
                        st.detail = format!("{}（内置 Xorg，不支持 XInput2）", st.detail);
                        crate::log_line(&format!("xserver: 内置 Xorg 启动成功 {}", st.detail));
                        return Ok(st);
                    }
                    Ok(()) => {
                        state.stop_locked();
                        state.lock().last_error =
                            Some(format!("内置 Xorg 未监听 127.0.0.1:{port}"));
                    }
                    Err(err) => {
                        state.stop_locked();
                        state.lock().last_error = Some(err);
                    }
                }
            }
        }
    }
    /* 内置 VcXsrv 全部失败：本机可能已有可用的外部 X Server（MobaXterm / X410 等）。
       再扫一遍端口，能复用就复用，避免“MobaXterm 能用、本应用起不来”。 */
    if let Some((port, pid)) = find_adoptable(profile) {
        {
            let mut inner = state.lock();
            inner.adopted_pid = pid;
            inner.port = port;
            inner.child = None;
            inner.binary = None;
        }
        ACTIVE_PORT.store(port, Ordering::SeqCst);
        return Ok(status(state));
    }
    state.lock().last_error = Some(last_detail.clone());
    Err(last_detail)
}

/// 按需启动：Remote-SSH 连接前或用户点 X11 胶囊时调用；已在跑就直接用，否则复用/启动一个。
pub fn ensure_running(app: &tauri::AppHandle) -> Result<XServerStatus, String> {
    let state = app
        .try_state::<XServerState>()
        .ok_or_else(|| "内置 X Server 状态不可用".to_string())?;
    /* 快速路径：之前已由连接/手动启动开好，不必再扫 20 个端口。 */
    start(app, state.inner())
}

#[derive(serde::Serialize, Clone)]
pub struct XDiagnosticItem {
    pub name: String,
    pub ok: bool,
    pub detail: String,
}

#[derive(serde::Serialize, Clone)]
pub struct XDiagnostics {
    pub running: bool,
    pub detail: String,
    pub display: String,
    pub port: u16,
    pub binary: Option<String>,
    pub backend: String,
    pub checks: Vec<XDiagnosticItem>,
    pub log_path: String,
    pub log_tail: String,
}

fn diag_item(name: &str, ok: bool, detail: String) -> XDiagnosticItem {
    XDiagnosticItem { name: name.to_string(), ok, detail }
}

#[tauri::command]
pub fn xserver_set_backend(cmd: Option<String>, args: Option<String>, profile: Option<Profile>) -> Result<(), String> {
    let profile=profile.unwrap_or_default().validate()?;
    let cmd = cmd.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let args = args.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let mut slot = CONFIG.lock().unwrap_or_else(|e| e.into_inner());
    *slot = Some(Launch{custom:cmd.map(|cmd| BackendConfig { cmd, args }),profile});
    Ok(())
}

#[tauri::command(async)]
pub fn xserver_diagnose(
    app: tauri::AppHandle,
    state: tauri::State<'_, XServerState>,
) -> XDiagnostics {
    let st = status(&state);
    let mut checks = Vec::new();
    match resource_dir(&app) {
        Ok(dir) => {
            let exe = dir.join("vcxsrv.exe");
            checks.push(diag_item("内置 VcXsrv", exe.is_file(), exe.display().to_string()));
            let xorg_root = xorg_dir(&dir);
            let xorg = xorg_root.join("Xming.exe");
            checks.push(diag_item("内置 Xorg", xorg.is_file(), xorg.display().to_string()));
            /* 核心字体：Xorg 与 VcXsrv 两套后端共用一份 fonts，缺了 xterm 就报 cannot load font */
            let fonts = xorg_font_path(&xorg_root, &dir);
            let misc = dir.join("fonts").join("misc").join("fonts.dir").is_file()
                || xorg_root.join("fonts").join("misc").join("fonts.dir").is_file();
            checks.push(diag_item(
                "X 核心字体",
                misc,
                if misc {
                    fonts
                } else {
                    format!("{fonts}（缺 fonts/misc，xterm 会报 cannot load font）")
                },
            ));
        }
        Err(err) => checks.push(diag_item("资源目录", false, err)),
    }
    let custom = custom_backend().custom;
    if let Some(cfg) = &custom {
        let ok = Path::new(&cfg.cmd).is_file();
        checks.push(diag_item(
            "自定义后端",
            ok,
            Path::new(&cfg.cmd).file_name().unwrap_or_default().to_string_lossy().into_owned(),
        ));
    } else {
        checks.push(diag_item("后端选择", true, "使用内置显示服务".to_string()));
    }
    let work=selected_location(&app).unwrap_or_else(||data_dir(&app));
    let tmp=work.join("tmp");
    let writable=check_writable(&work)&&check_writable(&tmp);
    checks.push(diag_item("临时目录可写", writable, tmp.display().to_string()));
    checks.push(diag_item(
        "端口监听",
        st.running,
        format!("127.0.0.1:{}（DISPLAY={}）", st.port, st.display),
    ));
    let bin = st.binary.clone().unwrap_or_default().to_lowercase();
    let (xi2_ok, xi2_detail) = if st.running {
        match state.xi2(st.port) {
            Ok(Some((major,minor))) => (true, format!("已协商 XInput {major}.{minor}（XIQueryVersion）")),
            Ok(None) => (false, "当前显示服务不支持 XInput 2。请切换到内置 VcXsrv。".to_string()),
            Err(detail) => (false,format!("未能确认 XInput 2。{detail}")),
        }
    } else {
        (false, "尚未检测，请先启动本机 X Server 再运行诊断。".to_string())
    };
    checks.push(diag_item("XInput2", xi2_ok, xi2_detail));
    if st.running {
        match state.probe(st.port,|auth|caps::extensions(st.port,auth)) {
            Ok(items)=>checks.push(diag_item("显示扩展",true,items.join(" · "))),
            Err(err)=>checks.push(diag_item("显示扩展",false,err)),
        }
    }
    let log = work.join("vcxsrv.log");
    let log_text = std::fs::read_to_string(&log).unwrap_or_default();
    let lines: Vec<&str> = log_text.lines().collect();
    let tail = lines
        .iter()
        .skip(lines.len().saturating_sub(40))
        .cloned()
        .collect::<Vec<_>>()
        .join("\n");
    XDiagnostics {
        running: st.running,
        detail: st.detail,
        display: st.display,
        port: st.port,
        binary: st.binary,
        backend: if st.profile.is_some() {
            format!("内置 VcXsrv · {}",if st.software {"WGL 关闭"}else{"WGL 默认或启用"})
        } else if let Some(c) = &custom {
            format!("自定义：{}", c.cmd)
        } else if bin.ends_with("xming.exe") {
            "内置 Xorg（回退）".to_string()
        } else if bin.ends_with("vcxsrv.exe") {
            "内置 VcXsrv（支持 XInput2）".to_string()
        } else {
            "内置 VcXsrv（未运行）".to_string()
        },
        checks,
        log_path: log.display().to_string(),
        log_tail: if tail.is_empty() { "(无日志)".to_string() } else { tail },
    }
}

#[tauri::command(async)]
pub fn xserver_status(state: tauri::State<'_, XServerState>) -> XServerStatus {
    status(&state)
}

#[tauri::command]
pub async fn xserver_start(app:tauri::AppHandle) -> Result<XServerStatus, String> {
    let out = tauri::async_runtime::spawn_blocking(move||{
        let state=app.state::<XServerState>();
        start(&app,&state)
    }).await.map_err(|_| "本机显示服务启动任务异常退出")?;
    let detail = match &out {
        Ok(st) => format!("xserver start ok: {}", st.detail),
        Err(err) => format!("xserver start failed: {err}"),
    };
    crate::log_line(&detail);
    out
}

#[tauri::command(async)]
pub fn xserver_stop(state: tauri::State<'_, XServerState>) -> XServerStatus {
    state.stop();
    let mut st = status(&state);
    st.running = false;
    st.detail = "X Server 已停止".to_string();
    crate::log_line("xserver stopped");
    st
}

// Isolated, opt-in live test. Never adopt a user's existing X server.
#[cfg(test)]
pub(crate) struct TestDisplay {
    state: XServerState,
    port: u16,
    dir: PathBuf,
}
#[cfg(test)]
impl TestDisplay {
    pub fn launch()->Result<Self,String> {Self::launch_backend(false)}
    fn launch_backend(fallback:bool)->Result<Self,String> {
        Self::launch_profile(fallback,Profile::default())
    }
    fn launch_profile(fallback:bool,profile:Profile)->Result<Self,String> {
        let source=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/xserver");
        let port=profile.ports().find(|p|TcpListener::bind(("127.0.0.1",*p)).is_ok())
            .ok_or("No free test display")?;
        // The launcher and the X helper need a common writable location.
        // Prefer a test-only directory in the build tree; never use a live
        // application's authorization directory or override its log.
        let target=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target");
        let name=format!("vx-{}",&uuid::Uuid::new_v4().simple().to_string()[..10]);
        let dir=if service_paths_fit(&target.join(&name)) && std::fs::create_dir_all(&target).is_ok() && check_writable(&target){
            target.join(&name)
        }else{std::env::temp_dir().join(&name)};
        std::fs::create_dir(&dir).map_err(|_|"No temporary X11 directory")?;
        let display=Self{state:XServerState::default(),port,dir};
        let log=display.dir.join("test.log");
        if fallback {
            let xorg=xorg_dir(&source);
            spawn_xorg(&display.state,&xorg.join("Xming.exe"),&xorg,&display.dir,&xorg_font_path(&xorg,&source),port)?;
        } else {
            spawn_vcxsrv(&display.state,&source.join("vcxsrv.exe"),&source,&log,&display.dir,
                &font_path(&source),port,profile.attempts()[0],profile)?;
        }
        if !wait_listening(&display.state,port) {
            let pid=display.state.lock().child.as_ref().map(Child::id);
            let key=display.state.lock().authority.clone().filter(|_|port_owner_pid(port)==pid);
            if let Some(authority)=key {
                let permitted=check_setup(port,PROBE_TIMEOUT,&authority.probe());
                let denied=probe_x11_setup(port,PROBE_TIMEOUT);
                eprintln!("display probes authenticated={permitted:?}, anonymous={denied:?}");
            }
            if let Ok(content)=std::fs::read_to_string(&log) {
                for line in content.lines().filter(|s|s.contains("(EE)")||s.contains("(WW)")||s.contains("Error")).take(10){eprintln!("{line}");}
            }
            return Err("Test X11 authentication check failed".into());
        }
        ACTIVE_PORT.store(port, Ordering::SeqCst);
        Ok(display)
    }
    pub fn xi2(&self)->Result<Option<(u16,u16)>,String>{self.state.xi2(self.port)}
    pub fn binding(&self)->(u16,Arc<Grant>) {
        (self.port,self.state.grant(self.port).expect("Test X11 grant"))
    }
}
#[cfg(test)]
impl Drop for TestDisplay {
    fn drop(&mut self) {
        self.state.stop();
        let _=std::fs::remove_file(self.dir.join("test.log"));
        let _=std::fs::remove_file(self.dir.join(format!("Xming.{}.log",self.port-X_PORT)));
        let _=std::fs::remove_dir(&self.dir);
    }
}

#[cfg(all(test,windows))]
#[test]
#[ignore="Starts and closes the two private bundled X displays for XI2 negotiation"]
fn bundled_xi2_versions(){
    for fallback in [false,true]{
        let display=TestDisplay::launch_backend(fallback).expect("private display");
        let result=display.xi2().expect("XIQueryVersion failed");
        println!("DW_XI2 {} {:?}", if fallback{"Xming"}else{"VcXsrv"},result);
        if !fallback {assert!(result.is_some());}
        drop(display);
    }
}

#[cfg(all(test,windows))]
#[test]
#[ignore="Starts an isolated VcXsrv with custom XKB, offset, DPI and software rendering"]
fn private_profile_negotiates_xi2() {
    let profile:Profile=serde_json::from_str(r#"{"offset":36,"clipboard":"off","graphics":"software","keyboard":"us","dpi":120,"requireXi2":true}"#).unwrap();
    let display=TestDisplay::launch_profile(false,profile).expect("private profile");
    let s=status(&display.state);
    assert!(s.running && s.software && s.profile==Some(profile));
    assert!(profile.ports().contains(&s.port));
    let version=display.xi2().unwrap().expect("XI2 required");
    let ext=display.state.probe(s.port,|auth|caps::extensions(s.port,auth)).unwrap();
    assert!(ext.contains(&"XKEYBOARD") && ext.contains(&"RENDER"));
    println!("private profile display={} XI={version:?}",s.display);
    assert_eq!(probe_x11_setup(s.port,PROBE_TIMEOUT),Some(0));
    let _=display.binding();
}

#[cfg(all(test,windows))]
#[test]
#[ignore="Starts and closes a private local VcXsrv for the display test"]
fn private_display_requires_authorization(){
    let display=TestDisplay::launch().expect("Test display");
    let path=display.state.lock().authority.as_ref().unwrap().path().to_owned();
    ACTIVE_PORT.store(display.port, Ordering::SeqCst);
    assert_eq!(display.state.terminal_display(),Some((display.port,Some(path.clone()))));
    assert_eq!(probe_x11_setup(display.port,PROBE_TIMEOUT),Some(0));
    let port=display.port;
    drop(display);
    assert!(!path.exists());
    assert!(!connect_ok(port,Duration::from_millis(120)));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn args_text(disable_glx: bool) -> Vec<String> {
        vcxsrv_args(
            std::path::Path::new("logs/vcxsrv.log"),
            disable_glx,
            0,
            "C:/app/xserver/fonts/misc,C:/app/xserver/fonts/TTF,built-ins",
            Path::new("private test/auth"),
            Profile::default(),
        )
        .iter()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect()
    }

    #[test]
    fn plain_local_terminals_do_not_probe_or_inherit_an_unmanaged_display() {
        assert!(XServerState::default().terminal_display().is_none());
    }

    #[test]
    fn default_args_enable_glx_and_keep_logfile() {
        let args = args_text(false);
        assert!(!args.iter().any(|arg| arg == "-nowgl"), "默认必须启用 GLX（Vivado/Qt 需要）");
        assert!(!args.iter().any(|arg|arg=="-ac"));
        assert!(args.windows(2).any(|p|p==["-auth","private test/auth"]));
        assert!(args.iter().any(|arg| arg == "-logfile"), "必须显式指定日志文件");
        assert!(args.iter().any(|arg| arg.ends_with("vcxsrv.log")), "日志路径应追加在 -logfile 之后");
        assert_eq!(args.first().map(String::as_str), Some(":0"), "display 必须是第一个参数");
    }

    #[test]
    fn fallback_args_disable_glx() {
        let args = args_text(true);
        assert!(args.iter().any(|arg| arg == "-nowgl"), "回退模式应加 -nowgl");
        assert!(!args.iter().any(|arg|arg=="-ac"));
        assert!(args.windows(2).any(|p|p==["-auth","private test/auth"]));
    }

    #[test]
    fn args_carry_core_font_path() {
        let args = args_text(false);
        let fp = args.iter().position(|arg| arg == "-fp").expect("缺少 -fp 字体路径");
        let path = &args[fp + 1];
        assert!(path.contains("fonts/misc"), "必须带 misc 核心字体（xterm 的 fixed/6x13）：{path}");
        assert!(path.contains("fonts/TTF"), "必须带可缩放字体目录：{path}");
        assert!(path.contains("built-ins"), "必须保留 XWin 内置字体：{path}");
    }

    #[test]
    fn xorg_args_carry_core_font_path() {
        let args: Vec<String> =
            xorg_args(3, "C:/app/xserver/fonts/misc,C:/app/xserver/fonts/TTF,built-ins",Path::new("private test/auth"))
                .iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect();
        assert_eq!(args.first().map(String::as_str), Some(":3"), "display 必须是第一个参数");
        assert!(args.iter().any(|arg| arg == "-multiwindow"), "多窗口模式不能丢");
        let fp = args.iter().position(|arg| arg == "-fp").expect("内置 Xorg 必须显式给 -fp");
        let path = &args[fp + 1];
        assert!(path.contains("fonts/misc"), "必须带 misc 核心字体（xterm 的 fixed/6x13）：{path}");
        assert!(path.contains("built-ins"), "必须保留 Xming 内置字体：{path}");
    }

    #[test]
    fn xorg_font_path_borrows_xserver_fonts() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let path = xorg_font_path(&root.join("xorg"), &root.join("xserver"));
        let norm = path.replace('\\', "/");
        assert!(
            norm.contains("xserver/fonts/misc"),
            "Xorg 包不带 fonts/ 时应借同盘 xserver/fonts：{path}"
        );
        let first = norm.split(',').next().unwrap_or_default().to_string();
        assert!(
            Path::new(&first).join("fonts.dir").is_file(),
            "misc 目录里必须有 fonts.dir（X 才认：{first}）"
        );
    }

    #[test]
    fn bundled_fonts_and_support_files_exist() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("xserver");
        assert!(dir.join("fonts/misc/fonts.dir").exists(), "缺少 fonts/misc/fonts.dir");
        assert!(dir.join("fonts/misc/fonts.alias").exists(), "缺少 fonts/misc/fonts.alias");
        assert!(dir.join("fonts/misc/6x13.pcf.gz").exists(), "缺少 6x13 核心字体");
        assert!(dir.join("fonts/TTF/fonts.dir").exists(), "缺少 fonts/TTF/fonts.dir");
        assert!(dir.join("protocol.txt").exists(), "缺少 protocol.txt（XWin 协议名表）");
        assert!(dir.join("bitmaps").is_dir(), "缺少 bitmaps（光标字体）");
    }

    #[test]
    fn probe_rejects_non_x11_service() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let task = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 12];
                let _ = stream.read(&mut buf);
                std::thread::sleep(Duration::from_millis(300));
            }
        });
        assert!(
            !probe_x11(port, Duration::from_millis(120)),
            "不对 X11 setup 应答的服务不应被判为 X Server"
        );
        let _ = task.join();
    }

    #[test]
    fn probe_accepts_x11_setup_reply() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let task = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 12];
                let read = stream.read(&mut buf).unwrap_or(0);
                assert_eq!(read, 12, "X11 建立包必须是 12 字节");
                assert_eq!(&buf[..2], b"l\0", "必须是 little-endian 建立包");
                assert_eq!(buf[2], 11, "协议主版本必须是 11");
                let _ = stream.write_all(&[1u8]);
            }
        });
        assert!(
            probe_x11(port, Duration::from_millis(500)),
            "X11 建立包得到应答应判定成功"
        );
        let _ = task.join();
    }

    #[test]
    fn probe_reports_auth_required_setup_reply() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let task = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 12];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(&[0u8]);
            }
        });
        assert_eq!(
            probe_x11_setup(port, Duration::from_millis(500)),
            Some(0),
            "auth 必需（回 0）也必须识别为 X Server，只是不复用"
        );
        let _ = task.join();
    }
}
