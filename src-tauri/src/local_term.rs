//! 本地终端（cmd.exe / powershell.exe）：基于 portable-pty 的本地 PTY。
//!
//! 与远端终端（`remote.rs` 的 `remote_term_*` + `remote-term` 事件）对称：
//!
//! * 命令：`local_term_open` / `local_term_write` / `local_term_resize` / `local_term_close`；
//! * 事件：`local-term`，载荷 `{termId, kind:"data"|"exit", data?, code?}`（`data` 为 base64），
//!   前端 `terminal.js` 复用同一套 xterm 渲染路径，只是按 `kind` 路由命令与事件名；
//! * shell 走**白名单**（`cmd` / `powershell`，缺省 PowerShell）：不接受任意命令行，
//!   也不接受前端传入的环境变量/额外参数（安全边界，见规格 §C.7）；
//! * 退出清理：`RunEvent::Exit` 显式 `shutdown_all()`（main.rs）+ `impl Drop for LocalTerms`
//!   兜底。两道的必要性：reader 线程持有 `AppHandle`，会让 Tauri 的 managed state 延迟释放，
//!   只靠 `Drop` 可能来不及在进程退出前执行，导致 cmd/powershell 子进程残留（规格 §B.6 阻断项）。
//!
//! Windows 编码（规格 §B.2 / A11）：控制台默认代码页是 GBK（936），前端 xterm 按 UTF-8 解码，
//! 因此必须显式初始化 UTF-8 —— cmd 走 `/k chcp 65001>nul`，PowerShell 走
//! `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8`；否则 `echo 中文测试` 会乱码。
//!
//! ConPTY 说明（同 `remote-server/src/term.rs:9-12`）：portable-pty 以
//! `PSUEDOCONSOLE_INHERIT_CURSOR` 创建 ConPTY，启动时 conhost 会向"终端"发 `ESC[6n`
//! 并等待 `ESC[row;colR` 回应，否则 shell 不会真正开始输出。真实客户端是 xterm.js
//! （其 `deviceStatus` 自动回应）；单元测试里由 `TermProbe` 手工回应。

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use portable_pty::{native_pty_system, Child, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

/// `local-term` 事件名（对照 `remote.rs` 的 `remote-term`）。
pub const EVENT_LOCAL_TERM: &str = "local-term";

/// reader 单次读取的缓冲（规格 §C.8：8KB 触发一次 emit，避免事件风暴）。
const READ_BUF_BYTES: usize = 8 * 1024;

/// reader 在 EOF 后等退出码的上限（正常情况下 waiter 已先写入，毫秒级返回）。
const EXIT_CODE_WAIT: Duration = Duration::from_secs(2);

/// 终端尺寸下限：前端 fit 失败时给一个可用默认（与 `remote_term_open` 一致）。
const DEFAULT_COLS: u16 = 80;
const DEFAULT_ROWS: u16 = 24;

/// PowerShell 的 UTF-8 初始化脚本（规格 §B2-3 逐字对齐）。
const POWERSHELL_UTF8_INIT: &str =
    "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;$OutputEncoding=[Console]::OutputEncoding";

// ---------------------------------------------------------------------------
// shell 白名单
// ---------------------------------------------------------------------------

/// 允许启动的本地 shell（白名单枚举，**不接受**任意字符串）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShellKind {
    Cmd,
    PowerShell,
}

impl ShellKind {
    /// 解析前端传入的 `shell`：缺省/空串 = PowerShell（规格 §B2-1），其余只认白名单。
    pub fn parse(shell: Option<&str>) -> Result<Self, String> {
        let raw = shell.unwrap_or("").trim();
        if raw.is_empty() {
            return Ok(ShellKind::PowerShell);
        }
        match raw.to_ascii_lowercase().as_str() {
            "cmd" | "cmd.exe" => Ok(ShellKind::Cmd),
            "powershell" | "powershell.exe" => Ok(ShellKind::PowerShell),
            _ => Err(format!(
                "不支持的 shell：{raw}（仅支持 cmd / powershell）"
            )),
        }
    }

    /// 事件/日志里用的短名，同时用于标签命名（`cmd N` / `PowerShell N`）。
    pub fn as_str(self) -> &'static str {
        match self {
            ShellKind::Cmd => "cmd",
            ShellKind::PowerShell => "powershell",
        }
    }
}

/// shell 程序与固定参数。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShellSpec {
    pub program: String,
    pub args: Vec<String>,
}

/// 白名单 shell 的启动参数（规格 §B2-3；参数逐项固定，前端无法注入）。
pub fn shell_spec(kind: ShellKind) -> ShellSpec {
    match kind {
        ShellKind::Cmd => ShellSpec {
            program: cmd_program(),
            // `chcp 65001` 把控制台代码页切到 UTF-8；`>nul` 让首屏不出现 chcp 的参数回显。
            args: vec!["/k".to_string(), "chcp 65001>nul".to_string()],
        },
        ShellKind::PowerShell => ShellSpec {
            program: powershell_program(),
            args: vec![
                "-NoLogo".to_string(),
                "-NoExit".to_string(),
                "-Command".to_string(),
                POWERSHELL_UTF8_INIT.to_string(),
            ],
        },
    }
}

/// cmd.exe 路径：优先 `%ComSpec%`，其次 `%SystemRoot%\System32\cmd.exe`，最后交给 PATH。
fn cmd_program() -> String {
    if let Some(raw) = std::env::var_os("ComSpec") {
        let path = PathBuf::from(raw);
        if path.is_file() {
            return path.to_string_lossy().to_string();
        }
    }
    system32("cmd.exe")
}

/// Windows PowerShell 路径：`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`，
/// 找不到就退回 PATH 上的 `powershell.exe`（绝不使用 pwsh / 其它内核）。
fn powershell_program() -> String {
    if let Some(system_root) = std::env::var_os("SystemRoot") {
        let path = PathBuf::from(system_root)
            .join("System32")
            .join("WindowsPowerShell")
            .join("v1.0")
            .join("powershell.exe");
        if path.is_file() {
            return path.to_string_lossy().to_string();
        }
    }
    "powershell.exe".to_string()
}

fn system32(name: &str) -> String {
    if let Some(system_root) = std::env::var_os("SystemRoot") {
        let path = PathBuf::from(system_root).join("System32").join(name);
        if path.is_file() {
            return path.to_string_lossy().to_string();
        }
    }
    name.to_string()
}

// ---------------------------------------------------------------------------
// 事件（本地 PTY → 前端）
// ---------------------------------------------------------------------------

/// 一条本地终端事件；`data` 是 base64（与 `remote-term` 一致，原样透传）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTermEvent {
    pub term_id: String,
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<i32>,
}

impl LocalTermEvent {
    fn data(term_id: &str, data: String) -> Self {
        Self {
            term_id: term_id.to_string(),
            kind: "data",
            data: Some(data),
            code: None,
        }
    }

    fn exit(term_id: &str, code: i32) -> Self {
        Self {
            term_id: term_id.to_string(),
            kind: "exit",
            data: None,
            code: Some(code),
        }
    }
}

/// 终端事件出口：生产环境发 `local-term` 事件，测试里换成 channel（同 `remote.rs` 的 `TermSink`）。
pub type TermSink = Arc<dyn Fn(LocalTermEvent) + Send + Sync>;

fn emit_local_term(app: &AppHandle, event: LocalTermEvent) {
    if let Err(err) = app.emit(EVENT_LOCAL_TERM, event) {
        crate::log_line(&format!("local-term: 发送 {EVENT_LOCAL_TERM} 事件失败：{err}"));
    }
}

// ---------------------------------------------------------------------------
// 会话管理
// ---------------------------------------------------------------------------

struct Entry {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    /// 子进程 pid：`local_term_open` 会回传给前端，供「退出清理」核对（规格 §B6-1）。
    pid: u32,
    shell: &'static str,
}

#[derive(Default)]
struct Inner {
    next_id: u64,
    entries: HashMap<String, Entry>,
}

/// 本地终端集合（Tauri managed state）。
///
/// 内部是 `Arc<Mutex<Inner>>`：命令在 `spawn_blocking` 里执行阻塞式 PTY 读写
/// （大粘贴/ConPTY 背压不会卡住 async 运行时），闭包需要可 `'static` 迁移的句柄。
pub struct LocalTerms {
    inner: Arc<Mutex<Inner>>,
}

impl Default for LocalTerms {
    fn default() -> Self {
        Self::new()
    }
}

impl LocalTerms {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(Inner::default())),
        }
    }

    /// 供命令闭包迁移到阻塞线程的句柄。
    fn shared(&self) -> Arc<Mutex<Inner>> {
        Arc::clone(&self.inner)
    }

    /// 取锁：即使上一次持锁时 panic（poison），也继续服务，避免终端功能整体失效。
    fn lock(&self) -> MutexGuard<'_, Inner> {
        lock_inner(&self.inner)
    }

    /// 应用退出清理（`RunEvent::Exit` 调用）：杀掉全部子进程并关闭 PTY。
    pub fn shutdown_all(&self) {
        let mut inner = self.lock();
        if inner.entries.is_empty() {
            return;
        }
        crate::log_line(&format!(
            "local-term: shutdown_all ({} 个终端)",
            inner.entries.len()
        ));
        inner.close_all();
    }
}

impl Drop for LocalTerms {
    fn drop(&mut self) {
        // 兜底：即使 main.rs 的 RunEvent 钩子没跑到（窗口被强制关闭/事件循环异常退出），
        // 也要先杀掉子进程再关闭伪控制台——否则关闭 ConPTY 可能阻塞（INHERIT_CURSOR 握手中）。
        let mut inner = lock_inner(&self.inner);
        if !inner.entries.is_empty() {
            crate::log_line(&format!(
                "local-term: drop 兜底清理 ({} 个终端)",
                inner.entries.len()
            ));
            inner.close_all();
        }
    }
}

fn lock_inner(shared: &Arc<Mutex<Inner>>) -> MutexGuard<'_, Inner> {
    match shared.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            crate::log_line("local-term: 状态锁被 poison，继续使用（忽略）");
            poisoned.into_inner()
        }
    }
}

/// `local_term_open` 的参数（从 Tauri 命令参数归并，便于单测直接构造）。
pub struct OpenRequest {
    pub cols: u16,
    pub rows: u16,
    pub shell: Option<String>,
    pub cwd: Option<String>,
}

/// `local_term_open` 的返回：`{termId, pid}`（camelCase，与既有返回类型一致）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTermOpenResult {
    pub term_id: String,
    pub pid: u32,
}

impl Inner {
    /// 创建 PTY 与 shell；成功时把 entry 登记进表并起 reader / waiter 两个线程。
    ///
    /// `shared` 是同一份状态句柄的克隆：waiter 线程在 shell 自行退出后要靠它
    /// 把条目摘掉（关闭 PTY → 通知 conhost 收尾），否则 ConPTY 的输出管道不会 EOF。
    fn open(
        &mut self,
        request: OpenRequest,
        sink: TermSink,
        shared: Arc<Mutex<Inner>>,
    ) -> Result<LocalTermOpenResult, String> {
        let kind = ShellKind::parse(request.shell.as_deref())?;
        let spec = shell_spec(kind);
        let (cols, rows) = normalize_size(request.cols, request.rows);
        let cwd = resolve_cwd(request.cwd);

        let size = PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        };
        let pair = native_pty_system()
            .openpty(size)
            .map_err(|err| format!("PTY 不可用（需 Windows 10 1809+）：{err}"))?;

        let mut command = CommandBuilder::new(&spec.program);
        for arg in &spec.args {
            command.arg(arg);
        }
        command.env("TERM", "xterm-256color");
        command.cwd(&cwd);

        let child = pair.slave.spawn_command(command).map_err(|err| {
            format!(
                "启动 shell（{}）失败：{err}",
                kind.as_str()
            )
        })?;
        // slave 必须尽早释放：否则伪控制台拿不到正确的句柄状态（同 remote-server 的做法）。
        drop(pair.slave);
        let pid = child.process_id().unwrap_or(0);

        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|err| format!("读取 PTY 失败：{err}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|err| format!("写入 PTY 失败：{err}"))?;
        let killer = child.clone_killer();

        self.next_id += 1;
        let term_id = format!("local-{}", self.next_id);
        self.entries.insert(
            term_id.clone(),
            Entry {
                master: pair.master,
                writer,
                killer,
                pid,
                shell: kind.as_str(),
            },
        );
        crate::log_line(&format!(
            "local-term: spawn {} pid={} cwd={} term={}",
            kind.as_str(),
            pid,
            cwd.display(),
            term_id
        ));

        // 先登记再起线程：保证「先返回 termId、再收到该终端的 data 事件」（对齐
        // remote-server/src/term.rs:110-192 的响应/事件顺序）。
        //
        // 两个线程分工（Windows ConPTY 的事实约束）：
        // * reader：阻塞读 PTY 输出 → `data` 事件；读到 EOF → 取退出码 → `exit` 事件。
        // * waiter：阻塞 `child.wait()` → 记录退出码 → 摘掉条目（关闭 master）。
        //   为什么需要 waiter：ConPTY 在 shell 自行退出后**不会**关闭输出管道
        //   （要等 ClosePseudoConsole），只靠 reader 的 EOF 会让「进程已退出」永远不到前端。
        //   顺序保证：waiter 先写退出码再摘条目，因此 reader 拿到 EOF 时退出码一定已就绪。
        let (exit_tx, exit_rx) = mpsc::channel::<i32>();
        let thread_term_id = term_id.clone();
        let thread_shell = kind.as_str();
        let reader_spawned = thread::Builder::new()
            .name(format!("local-term-{thread_term_id}"))
            .spawn(move || {
                io_loop(
                    thread_term_id,
                    pid,
                    thread_shell,
                    reader,
                    exit_rx,
                    sink,
                )
            });
        if let Err(err) = reader_spawned {
            // 线程起不来就把登记撤掉，避免泄漏一个没人读取的子进程。
            if let Some(mut entry) = self.entries.remove(&term_id) {
                let _ = entry.killer.kill();
            }
            return Err(format!("启动终端读取线程失败：{err}"));
        }

        let waiter_term_id = term_id.clone();
        let waiter = thread::Builder::new()
            .name(format!("local-term-wait-{waiter_term_id}"))
            .spawn(move || wait_child(waiter_term_id, pid, thread_shell, child, exit_tx, shared));
        if let Err(err) = waiter {
            // waiter 起不来只影响「自动退出提示」：关闭标签/退出应用仍能清理进程。
            crate::log_line(&format!(
                "local-term: 启动等待线程失败（终端仍可用）：{err}"
            ));
        }

        Ok(LocalTermOpenResult { term_id, pid })
    }

    /// 写入前端输入（base64 已在命令层解码）。
    fn write(&mut self, term_id: &str, bytes: &[u8]) -> Result<(), String> {
        let entry = self.entry_mut(term_id)?;
        entry
            .writer
            .write_all(bytes)
            .map_err(|err| format!("写入终端失败：{err}"))?;
        entry
            .writer
            .flush()
            .map_err(|err| format!("写入终端失败：{err}"))
    }

    /// 调整 PTY 尺寸（由前端 xterm fit 驱动）。
    fn resize(&mut self, term_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        if cols == 0 || rows == 0 {
            return Err("终端尺寸（cols/rows）必须大于 0".to_string());
        }
        let size = PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        };
        let entry = self.entry_mut(term_id)?;
        entry
            .master
            .resize(size)
            .map_err(|err| format!("调整终端尺寸失败：{err}"))
    }

    /// 关闭终端：幂等（不存在也算成功）；先 kill 再从表里移除，entry drop 时关闭 master，
    /// reader 线程随后收到 EOF 并发出 `exit` 事件。
    fn close(&mut self, term_id: &str) {
        if let Some(mut entry) = self.entries.remove(term_id) {
            kill_entry(term_id, &mut entry);
        }
    }

    /// 杀全部（应用退出用）。
    fn close_all(&mut self) {
        for (term_id, mut entry) in self.entries.drain() {
            kill_entry(&term_id, &mut entry);
        }
    }

    fn entry_mut(&mut self, term_id: &str) -> Result<&mut Entry, String> {
        self.entries
            .get_mut(term_id)
            .ok_or_else(|| format!("本地终端不存在或已关闭：{term_id}"))
    }
}

/// 杀一个终端子进程并记录日志（规格 §B6-2 要求 kill 行可核对）。
///
/// 注意 portable-pty 0.9.0 的 **Windows 分支把 `TerminateProcess` 的返回值判反了**
/// （`src/win/mod.rs`：成功时返回 `Err(last_os_error)`、失败时返回 `Ok(())`），
/// 所以这里的 `Err` **不能**当作「没杀掉」——进程是否真的退出，以 waiter 线程
/// 打出的 `local-term: reap …` 行为准（wait 返回即代表进程已结束）。
fn kill_entry(term_id: &str, entry: &mut Entry) {
    crate::log_line(&format!(
        "local-term: kill pid={} term={} shell={}",
        entry.pid, term_id, entry.shell
    ));
    if let Err(err) = entry.killer.kill() {
        crate::log_line(&format!(
            "local-term: kill pid={} 返回 {err}（portable-pty 0.9.0 Windows 分支的已知误报，忽略）",
            entry.pid
        ));
    }
}

/// 尺寸为 0 时回落到默认值（前端 fit 失败/首次渲染的容错）。
fn normalize_size(cols: u16, rows: u16) -> (u16, u16) {
    (
        if cols == 0 { DEFAULT_COLS } else { cols },
        if rows == 0 { DEFAULT_ROWS } else { rows },
    )
}

/// 工作目录：前端传入且存在则用它，否则回落到用户主目录（规格 §C.7）。
pub fn resolve_cwd(cwd: Option<String>) -> PathBuf {
    if let Some(raw) = cwd {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let path = PathBuf::from(trimmed);
            if path.is_dir() {
                return path;
            }
            crate::log_line(&format!(
                "local-term: cwd 不存在，回退主目录：{}",
                path.display()
            ));
        }
    }
    home_dir()
}

fn home_dir() -> PathBuf {
    for key in ["USERPROFILE", "HOME"] {
        if let Some(value) = std::env::var_os(key) {
            let path = PathBuf::from(value);
            if path.is_dir() {
                return path;
            }
        }
    }
    PathBuf::from(".")
}

/// 终端输出线程：输出 → `local-term` 的 `data` 事件；EOF → 取退出码 → `exit` 事件。
fn io_loop(
    term_id: String,
    pid: u32,
    shell: &'static str,
    mut reader: Box<dyn Read + Send>,
    exit_rx: mpsc::Receiver<i32>,
    sink: TermSink,
) {
    let mut buffer = [0u8; READ_BUF_BYTES];
    loop {
        match reader.read(&mut buffer) {
            // 0 = EOF：条目被关闭（master/writer drop）或 waiter 已摘掉条目。
            Ok(0) => break,
            Ok(read) => sink(LocalTermEvent::data(&term_id, B64.encode(&buffer[..read]))),
            Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(err) => {
                crate::log_line(&format!(
                    "local-term: 读取结束 term={term_id} pid={pid}：{err}"
                ));
                break;
            }
        }
    }

    // 正常情况下 waiter 已经写好退出码（毫秒级）；极端情况下最多等 EXIT_CODE_WAIT，
    // 不轮询、不留常驻定时器。
    let code = match exit_rx.recv_timeout(EXIT_CODE_WAIT) {
        Ok(code) => code,
        Err(_) => {
            crate::log_line(&format!(
                "local-term: 未拿到退出码 term={term_id} pid={pid}（按 -1 上报）"
            ));
            -1
        }
    };
    crate::log_line(&format!(
        "local-term: exit term={term_id} pid={pid} shell={shell} code={code}"
    ));
    sink(LocalTermEvent::exit(&term_id, code));
}

/// 子进程回收线程：`child.wait()` 返回后记录退出码并摘掉条目（关闭 PTY）。
fn wait_child(
    term_id: String,
    pid: u32,
    shell: &'static str,
    mut child: Box<dyn Child + Send + Sync>,
    exit_tx: mpsc::Sender<i32>,
    shared: Arc<Mutex<Inner>>,
) {
    let code = match child.wait() {
        Ok(status) => status.exit_code() as i32,
        Err(err) => {
            crate::log_line(&format!(
                "local-term: 等待退出失败 term={term_id} pid={pid}：{err}"
            ));
            -1
        }
    };
    crate::log_line(&format!(
        "local-term: reap term={term_id} pid={pid} shell={shell} code={code}"
    ));
    // 先交退出码再摘条目：保证 reader 拿到 EOF 时退出码已经就绪（事件顺序确定）。
    let _ = exit_tx.send(code);

    // shell 已退出，不需要再 kill；摘掉条目即关闭 master/writer，让 ConPTY 收尾、
    // reader 读到 EOF，同时保证 `local_term_write/resize` 立刻返回可读错误。
    let removed = lock_inner(&shared).entries.remove(&term_id);
    if removed.is_some() {
        crate::log_line(&format!(
            "local-term: release pty term={term_id} pid={pid}（进程已退出）"
        ));
    }
}

// ---------------------------------------------------------------------------
// Tauri 命令
// ---------------------------------------------------------------------------

/// 打开一个本地终端（cmd / PowerShell），返回 `{termId, pid}`。
#[tauri::command]
pub async fn local_term_open(
    state: State<'_, LocalTerms>,
    app: AppHandle,
    cols: u16,
    rows: u16,
    shell: Option<String>,
    cwd: Option<String>,
) -> Result<LocalTermOpenResult, String> {
    let shared = state.shared();
    let sink: TermSink = Arc::new(move |event| emit_local_term(&app, event));
    let request = OpenRequest {
        cols,
        rows,
        shell,
        cwd,
    };
    // PTY 启动是阻塞调用（ConPTY 握手 ≤300ms）：放到阻塞线程池，不占用 async 运行时。
    tauri::async_runtime::spawn_blocking(move || {
        let mut inner = lock_inner(&shared);
        // waiter 线程需要自己摘条目（关闭 PTY），因此把同一份状态句柄交给它。
        let term_handle = Arc::clone(&shared);
        inner.open(request, sink, term_handle)
    })
    .await
    .map_err(|err| format!("打开本地终端失败：{err}"))?
}

/// 向本地终端写输入；`data` 是 base64（与控制序列原样透传，包括对 `ESC[6n` 的应答）。
#[tauri::command]
pub async fn local_term_write(
    state: State<'_, LocalTerms>,
    term_id: String,
    data: String,
) -> Result<(), String> {
    let bytes = B64
        .decode(data.as_bytes())
        .map_err(|err| format!("写入终端的 data 不是合法 base64：{err}"))?;
    let shared = state.shared();
    // 大粘贴时 ConPTY 可能背压阻塞：放到阻塞线程池（规格 §C.2）。
    tauri::async_runtime::spawn_blocking(move || {
        let mut inner = lock_inner(&shared);
        inner.write(&term_id, &bytes)
    })
    .await
    .map_err(|err| format!("写入终端失败：{err}"))?
}

/// 调整本地终端尺寸。
#[tauri::command]
pub async fn local_term_resize(
    state: State<'_, LocalTerms>,
    term_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let shared = state.shared();
    tauri::async_runtime::spawn_blocking(move || {
        let mut inner = lock_inner(&shared);
        inner.resize(&term_id, cols, rows)
    })
    .await
    .map_err(|err| format!("调整终端尺寸失败：{err}"))?
}

/// 关闭本地终端（幂等：不存在也返回成功）。
#[tauri::command]
pub async fn local_term_close(
    state: State<'_, LocalTerms>,
    term_id: String,
) -> Result<(), String> {
    let shared = state.shared();
    tauri::async_runtime::spawn_blocking(move || {
        let mut inner = lock_inner(&shared);
        inner.close(&term_id);
        Ok::<(), String>(())
    })
    .await
    .map_err(|err| format!("关闭本地终端失败：{err}"))?
}

// ---------------------------------------------------------------------------
// 单元测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    /// 启动参数逐项对齐规格 §B2-3（前端/QA 可据此核对命令行）。
    #[test]
    fn shell_spec_matches_specification() {
        let cmd = shell_spec(ShellKind::Cmd);
        assert!(
            cmd.program.to_ascii_lowercase().ends_with("cmd.exe"),
            "cmd 程序名应为 cmd.exe：{}",
            cmd.program
        );
        assert_eq!(
            cmd.args,
            vec!["/k".to_string(), "chcp 65001>nul".to_string()]
        );

        let ps = shell_spec(ShellKind::PowerShell);
        assert!(
            ps.program.to_ascii_lowercase().ends_with("powershell.exe"),
            "默认 shell 应为 Windows PowerShell：{}",
            ps.program
        );
        assert_eq!(
            ps.args,
            vec![
                "-NoLogo".to_string(),
                "-NoExit".to_string(),
                "-Command".to_string(),
                // 逐字对齐规格 §B2-3（前端 xterm 按 UTF-8 解码，输出必须是 UTF-8）。
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;$OutputEncoding=[Console]::OutputEncoding".to_string()
            ],
            "PowerShell 启动参数应与规格一致"
        );
    }

    #[test]
    fn shell_kind_whitelist_and_default() {
        assert_eq!(ShellKind::parse(None).unwrap(), ShellKind::PowerShell);
        assert_eq!(ShellKind::parse(Some("   ")).unwrap(), ShellKind::PowerShell);
        assert_eq!(ShellKind::parse(Some("cmd")).unwrap(), ShellKind::Cmd);
        assert_eq!(ShellKind::parse(Some("CMD")).unwrap(), ShellKind::Cmd);
        assert_eq!(ShellKind::parse(Some("powershell")).unwrap(), ShellKind::PowerShell);
        assert_eq!(
            ShellKind::parse(Some("PowerShell.exe")).unwrap(),
            ShellKind::PowerShell
        );

        // 白名单外一律拒绝（不接受任意命令行）。
        for bad in ["bash", "sh", "pwsh", "calc.exe", "cmd /c whoami", "cmd.exe;rm"] {
            let err = ShellKind::parse(Some(bad)).expect_err("白名单外的 shell 必须报错");
            assert!(err.contains("不支持的 shell"), "错误应可读：{err}");
        }
    }

    #[test]
    fn size_zero_falls_back_to_default() {
        assert_eq!(normalize_size(0, 0), (DEFAULT_COLS, DEFAULT_ROWS));
        assert_eq!(normalize_size(120, 0), (120, DEFAULT_ROWS));
        assert_eq!(normalize_size(0, 40), (DEFAULT_COLS, 40));
        assert_eq!(normalize_size(100, 30), (100, 30));
    }

    #[test]
    fn resolve_cwd_prefers_existing_and_falls_back_to_home() {
        let existing = std::env::temp_dir();
        assert_eq!(resolve_cwd(Some(existing.to_string_lossy().to_string())), existing);
        assert_eq!(
            resolve_cwd(Some("   ".to_string())),
            home_dir(),
            "空 cwd 应回退主目录"
        );

        let missing = std::env::temp_dir().join("sf-desk-local-term-missing-dir");
        assert!(!missing.is_dir());
        assert_eq!(
            resolve_cwd(Some(missing.to_string_lossy().to_string())),
            home_dir(),
            "不存在的 cwd 应回退主目录"
        );
        assert!(home_dir().is_dir(), "主目录应可用：{}", home_dir().display());
    }

    #[test]
    fn unknown_terminal_operations_are_readable_and_close_is_idempotent() {
        let terms = LocalTerms::new();
        let mut inner = terms.lock();

        let err = inner.write("local-404", b"x").expect_err("未知终端写入应失败");
        assert!(err.contains("不存在或已关闭"), "错误应可读：{err}");

        let err = inner
            .resize("local-404", 80, 24)
            .expect_err("未知终端 resize 应失败");
        assert!(err.contains("不存在或已关闭"), "错误应可读：{err}");

        let err = inner.resize("local-404", 0, 24).expect_err("0 列应失败");
        assert!(err.contains("必须大于 0"), "错误应可读：{err}");

        // 幂等：关闭不存在的终端不报错、不 panic。
        inner.close("local-404");
        inner.close("local-404");
        inner.close_all();
        assert_eq!(inner.entries.len(), 0);
    }

    #[test]
    fn shutdown_all_on_empty_state_is_noop() {
        let terms = LocalTerms::new();
        terms.shutdown_all();
        assert_eq!(terms.lock().entries.len(), 0);
    }

    /// 事件载荷必须与前端契约一致（`remote-term` 同构，camelCase + base64）。
    #[test]
    fn event_payload_uses_camel_case_like_remote_term() {
        let data = serde_json::to_value(LocalTermEvent::data("local-1", "aGk=".to_string())).unwrap();
        assert_eq!(data["termId"], "local-1");
        assert_eq!(data["kind"], "data");
        assert_eq!(data["data"], "aGk=");
        assert!(data.get("code").is_none(), "data 事件不应带 code");

        let exit = serde_json::to_value(LocalTermEvent::exit("local-2", 3)).unwrap();
        assert_eq!(exit["termId"], "local-2");
        assert_eq!(exit["kind"], "exit");
        assert_eq!(exit["code"], 3);
        assert!(exit.get("data").is_none(), "exit 事件不应带 data");
    }

    // -----------------------------------------------------------------------
    // 真实 PTY 探针（默认不跑：`cargo test -- --ignored` 才执行）
    //
    // 这些用例会真的启动 cmd.exe / powershell.exe，用来证明：
    // 1) cmd 的 UTF-8 初始化生效（`chcp` 输出 65001）；
    // 2) PowerShell 下中文回显不乱码（规格 §B2-3 验收项）；
    // 3) 退出码原样上报（规格 §B5-4）。
    // -----------------------------------------------------------------------

    /// 一条真实终端 + 事件收集器；`Drop` 时关闭并杀掉子进程（不留残余）。
    struct TermProbe {
        terms: LocalTerms,
        rx: mpsc::Receiver<LocalTermEvent>,
        term_id: String,
        pid: u32,
        collected: String,
        cursor_replies: usize,
        exit_code: Option<i32>,
    }

    impl TermProbe {
        fn open(shell: &str) -> Self {
            let terms = LocalTerms::new();
            let (tx, rx) = mpsc::channel();
            let sink: TermSink = Arc::new(move |event| {
                let _ = tx.send(event);
            });
            let opened = terms
                .lock()
                .open(
                    OpenRequest {
                        cols: 100,
                        rows: 30,
                        shell: Some(shell.to_string()),
                        cwd: None,
                    },
                    sink,
                    terms.shared(),
                )
                .expect("打开本地终端");
            assert!(opened.pid > 0, "应能拿到子进程 pid");
            Self {
                terms,
                rx,
                term_id: opened.term_id,
                pid: opened.pid,
                collected: String::new(),
                cursor_replies: 0,
                exit_code: None,
            }
        }

        fn absorb(&mut self, event: LocalTermEvent) {
            match event.kind {
                "data" => {
                    let bytes = B64
                        .decode(event.data.unwrap_or_default().as_bytes())
                        .expect("base64 解码");
                    self.collected.push_str(&String::from_utf8_lossy(&bytes));
                    // ConPTY 启动/缩放后发 ESC[6n，需要回应（xterm.js 在真实客户端里自动做）。
                    // 终端已被 shutdown_all/close 摘掉时写入会报错——这里只做尽力而为，不 panic。
                    while self.collected.matches("\u{1b}[6n").count() > self.cursor_replies {
                        let _ = self.terms.lock().write(&self.term_id, b"\x1b[1;1R");
                        self.cursor_replies += 1;
                    }
                }
                "exit" => self.exit_code = event.code,
                _ => {}
            }
        }

        fn pump(&mut self, timeout: Duration, done: impl Fn(&Self) -> bool) {
            let deadline = Instant::now() + timeout;
            loop {
                let mut pending = Vec::new();
                while let Ok(event) = self.rx.try_recv() {
                    pending.push(event);
                }
                for event in pending {
                    self.absorb(event);
                }
                if done(self) || Instant::now() >= deadline {
                    return;
                }
                let received = self.rx.recv_timeout(Duration::from_millis(50));
                if let Ok(event) = received {
                    self.absorb(event);
                }
            }
        }

        fn write(&mut self, text: &str) {
            self.terms
                .lock()
                .write(&self.term_id, text.as_bytes())
                .expect("写入本地终端");
        }

        /// 子进程 pid（退出清理验收要按 pid 核对，见规格 §B6-1）。
        fn pid(&self) -> u32 {
            self.pid
        }
    }

    impl Drop for TermProbe {
        fn drop(&mut self) {
            self.terms.lock().close(&self.term_id);
        }
    }

    #[test]
    #[ignore = "启动真实 cmd.exe（ConPTY），用 cargo test -- --ignored 手动验证"]
    fn pty_cmd_reports_utf8_code_page() {
        let mut probe = TermProbe::open("cmd");
        // 先等启动握手完成，再问代码页。
        probe.pump(Duration::from_secs(20), |p| p.cursor_replies > 0);
        probe.write("chcp\r\n");
        probe.pump(Duration::from_secs(20), |p| p.collected.contains("65001"));
        assert!(
            probe.collected.contains("65001"),
            "cmd 的代码页应为 65001，实际输出：{:?}",
            probe.collected
        );
    }

    #[test]
    #[ignore = "启动真实 cmd.exe（ConPTY），用 cargo test -- --ignored 手动验证"]
    fn pty_close_terminates_process_and_reports_exit() {
        // 关闭标签 → kill → 进程真的退出（waiter 的 wait 返回）→ exit 事件带退出码。
        // 若 kill 没生效，wait 不会返回，2s 兜底会给出 -1（下方断言即失败）。
        let mut probe = TermProbe::open("cmd");
        probe.pump(Duration::from_secs(20), |p| p.cursor_replies > 0);
        probe.terms.lock().close(&probe.term_id);
        probe.pump(Duration::from_secs(15), |p| p.exit_code.is_some());
        assert_eq!(
            probe.exit_code,
            Some(1),
            "关闭后应收到退出码 1（TerminateProcess 的退出码），pid={}",
            probe.pid()
        );
    }

    #[test]
    #[ignore = "启动真实 cmd.exe（ConPTY），用 cargo test -- --ignored 手动验证"]
    fn pty_shutdown_all_terminates_every_terminal() {
        // 应用退出走的就是 shutdown_all（main.rs 的 RunEvent::Exit 钩子）；
        // 这里证明它确实杀掉进程：kill 生效 → waiter 的 wait 返回 → exit 事件带退出码 1。
        let mut cmd = TermProbe::open("cmd");
        let mut ps = TermProbe::open("powershell");
        cmd.pump(Duration::from_secs(20), |p| p.cursor_replies > 0);
        ps.pump(Duration::from_secs(20), |p| p.cursor_replies > 0);

        // 两个探针各自持有独立的 LocalTerms，分别 shutdown_all（等价于应用退出时逐表清理）。
        cmd.terms.shutdown_all();
        ps.terms.shutdown_all();
        cmd.pump(Duration::from_secs(15), |p| p.exit_code.is_some());
        ps.pump(Duration::from_secs(15), |p| p.exit_code.is_some());

        assert_eq!(
            cmd.exit_code,
            Some(1),
            "cmd 应被 shutdown_all 杀掉（pid={}）",
            cmd.pid()
        );
        assert_eq!(
            ps.exit_code,
            Some(1),
            "powershell 应被 shutdown_all 杀掉（pid={}）",
            ps.pid()
        );
        // 幂等：再调用一次不 panic。
        cmd.terms.shutdown_all();
        ps.terms.shutdown_all();
    }

    #[test]
    #[ignore = "启动真实 powershell.exe（ConPTY），用 cargo test -- --ignored 手动验证"]
    fn pty_powershell_echoes_chinese_without_mojibake() {
        let mut probe = TermProbe::open("powershell");
        probe.pump(Duration::from_secs(25), |p| p.cursor_replies > 0);
        // 输入里刻意不含连续的「中文测试」，确保匹配到的是 shell 的**输出**而非回显。
        probe.write("Write-Output ('中'+'文'+'测'+'试')\r\n");
        probe.pump(Duration::from_secs(25), |p| p.collected.contains("中文测试"));
        assert!(
            probe.collected.contains("中文测试"),
            "PowerShell 中文输出不应乱码，实际输出：{:?}",
            probe.collected
        );
    }

    #[test]
    #[ignore = "启动真实 cmd.exe（ConPTY），用 cargo test -- --ignored 手动验证"]
    fn pty_cmd_exit_code_is_reported() {
        let mut probe = TermProbe::open("cmd");
        probe.pump(Duration::from_secs(20), |p| p.cursor_replies > 0);
        probe.write("exit 3\r\n");
        probe.pump(Duration::from_secs(20), |p| p.exit_code.is_some());
        assert_eq!(
            probe.exit_code,
            Some(3),
            "退出码应原样上报（pid={}），实际输出：{:?}",
            probe.pid(),
            probe.collected
        );
    }
}
