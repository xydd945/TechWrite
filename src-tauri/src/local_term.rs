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
//! * 锁纪律（1.32.0 §D.4，P1-01 架构级修复）：状态分**三层锁** —— 全局表锁
//!   `TermTable` 只保护终端表（`next_id` 自增与 `insert/get/remove/drain`）；每条终端的
//!   `io` 锁只串行它自己的 write/resize；`killer` 单独一把锁，保证一次卡住的写挡不住 kill。
//!   `openpty` / `spawn_command` / `write_all` / `flush` / `resize` / `kill` / 关闭 ConPTY
//!   （entry drop）一律在**全局锁之外**执行，因此一条终端的阻塞 IO 不会拖住其它终端、
//!   也不会拖住 `shutdown_all`/关窗。后台线程（reader/waiter）不持有表项的 `Arc`，
//!   表项由表独占（`strong_count == 1`），摘表即关 PTY。
//!
//! Windows 编码（规格 §B.2 / A11）：控制台默认代码页是 GBK（936），前端 xterm 按 UTF-8 解码，
//! 因此必须显式初始化 UTF-8 —— cmd 走 `/k chcp 65001>nul`，PowerShell 走
//! `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8`；否则 `echo 中文测试` 会乱码。
//!
//! 独立终端不继承父窗口光标。应用程序主动发出的光标查询由 xterm.js 应答。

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
use tauri::{AppHandle, Manager, State};

/// `local-term` 事件名（对照 `remote.rs` 的 `remote-term`）。
pub const EVENT_LOCAL_TERM: &str = "local-term";

/// 单次读取上限，term_flow 在前一批解析期间合并连续输出。
const READ_BUF_BYTES: usize = 8 * 1024;

/// reader 在 EOF 后等退出码的上限（正常情况下 waiter 已先写入，毫秒级返回）。
const EXIT_CODE_WAIT: Duration = Duration::from_secs(2);

/// 终端尺寸下限：前端 fit 失败时给一个可用默认（与 `remote_term_open` 一致）。
const DEFAULT_COLS: u16 = 80;
const DEFAULT_ROWS: u16 = 24;

/// PowerShell 的 UTF-8 初始化脚本（规格 §B2-3 的加固版）。
/// 原脚本无条件给 `[Console]::OutputEncoding` 赋值：个别机器 / ConPTY 版本下控制台句柄
/// 不可用时这会抛 `IOException`，而 PowerShell 在 `-Command` 里遇到启动期异常会直接
/// 退出（退出码 1，终端几乎没有任何输出）。逐句 try/catch 后最坏只是退回非 UTF-8，
/// 不再带走整个 shell。
const POWERSHELL_UTF8_INIT: &str =
    "try{[Console]::OutputEncoding=[System.Text.Encoding]::UTF8}catch{};try{$OutputEncoding=[Console]::OutputEncoding}catch{}";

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
    #[cfg(target_os="linux")]
    {
        let shell=if kind==ShellKind::PowerShell&&std::path::Path::new("/bin/bash").is_file(){"/bin/bash"}else{"/bin/sh"};
        ShellSpec{program:shell.into(),args:vec!["-i".into()]}
    }
    #[cfg(not(target_os="linux"))]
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

/// 本机 X Server 的 `DISPLAY` 取值：`127.0.0.1:<display>.0`（`X_PORT` 起算的偏移）。
///
/// 抽成纯函数便于单测：`6000 → 127.0.0.1:0.0`、`6003 → 127.0.0.1:3.0`。
fn display_from_port(port: u16) -> String {
    format!(
        "127.0.0.1:{}.0",
        port.saturating_sub(crate::xserver::X_PORT)
    )
}

// Ordinary terminal opens never change the user's machine-wide SSH defaults.
// The explicit maintenance commands are kept for users managing X11 profiles.
// 事件（本地 PTY → 前端）
// ---------------------------------------------------------------------------

#[cfg(test)]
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

#[cfg(test)]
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
pub type TermSink = Arc<dyn Fn(&str, Option<&[u8]>, Option<i32>) + Send + Sync>;

// ---------------------------------------------------------------------------
// 会话管理
// ---------------------------------------------------------------------------

/// 一条终端的**阻塞 IO 句柄**：写输入 / 缩放 PTY。
///
/// 抽成 trait 的唯一目的是让文件内单测能注入「可控阻塞 writer」，证明全局表锁不被
/// PTY 阻塞 IO 拖住（§D.4 判据 3-②）；生产实现见 `PtyIo`。
///
/// 锁纪律（§D.4 判据 2）：本 trait 的方法只在**全局表锁之外**被调用（由该终端自己的
/// `io` 锁保护），阻塞调用全部落在实现体里，实现体里没有任何 `.lock()` ——
/// 所以「持锁作用域内 0 处阻塞 IO」在文本与结构上都成立。
trait TermIo: Send {
    fn write_input(&mut self, bytes: &[u8]) -> Result<(), String>;
    fn flush_input(&mut self) -> Result<(), String>;
    fn resize_pty(&mut self, cols: u16, rows: u16) -> Result<(), String>;
}

/// 生产 IO 句柄：portable-pty 的 master / writer（一条终端一套）。
struct PtyIo {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
}

/// 一条终端的 **kill 句柄**（单独一把锁：一次卡住的写**不能**挡住 kill）。
///
/// 同样抽 trait 只为单测能注入桩；生产实现见 `PtyKill`。
trait TermKill: Send {
    fn kill_child(&mut self) -> Result<(), String>;
}

/// 生产 kill 句柄：portable-pty 的 ChildKiller。
struct PtyKill(Box<dyn ChildKiller + Send + Sync>);

impl TermIo for PtyIo {
    fn write_input(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.writer
            .write_all(bytes)
            .map_err(|err| format!("写入终端失败：{err}"))
    }

    fn flush_input(&mut self) -> Result<(), String> {
        self.writer
            .flush()
            .map_err(|err| format!("写入终端失败：{err}"))
    }

    fn resize_pty(&mut self, cols: u16, rows: u16) -> Result<(), String> {
        let size = PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        };
        self.master
            .resize(size)
            .map_err(|err| format!("调整终端尺寸失败：{err}"))
    }
}

/// A successful termination request is confirmed by the waiter thread.
impl TermKill for PtyKill {
    fn kill_child(&mut self) -> Result<(), String> {
        self.0.kill().map_err(|err| err.to_string())
    }
}

/// 一个表项：**该终端自己的**状态（per-entry 两把锁）。
///
/// 三层锁的分工（§D.4「锁内只做表操作」）：
/// * 全局表锁 `TermTable`：只保护 `HashMap` 的 `insert/get/remove/drain` 与 `next_id`；
/// * `io`：一条终端的阻塞 IO（write/resize）只让**这条终端自己**排队，不影响别的终端；
/// * `killer`：单独的 kill 通道，保证「一次卡住的写」不会挡住 kill（否则关标签/退出时
///   子进程要等那次写返回才被杀 —— 正是 P1-01 的残留现象）。
struct TermEntry {
    io: Mutex<Box<dyn TermIo>>,
    /// `Option` 是为了「锁内只 `take`、锁外 kill」：`TerminateProcess` 本体不在任何锁里执行。
    killer: Mutex<Option<Box<dyn TermKill>>>,
    /// 子进程 pid：`local_term_open` 会回传给前端（规格 §B6-1），也用于 kill 日志。
    pid: u32,
    shell: &'static str,
}

/// 表项句柄：命令线程与 waiter 线程共享同一条终端。
type SharedHandles = Arc<TermEntry>;

impl TermEntry {
    /// 杀子进程并记日志（规格 §B6-2 要求 kill 行可核对）。
    ///
    /// 锁内只 `take()`，`TerminateProcess` 在锁外执行（§D.4 判据 2：持锁作用域内 0 处 kill），
    /// 且**不需要 `io` 锁** —— 一次卡住的写挡不住它。
    fn kill(&self, term_id: &str) {
        crate::log_line(&format!(
            "local-term: kill pid={} term={} shell={}",
            self.pid, term_id, self.shell
        ));
        let taken = lock_kill(&self.killer).take();
        if let Some(mut killer) = taken {
            if let Err(err) = killer.kill_child() {
                crate::log_line(&format!(
                    "local-term: termination request pid={} failed: {err}",
                    self.pid
                ));
            }
        }
    }
}

/// 终端登记表：全局锁的全部作用域都在这里（只做表操作，0 阻塞 IO / 0 kill）。
#[derive(Default)]
struct TermTable {
    next_id: u64,
    entries: HashMap<String, SharedHandles>,
}

/// 本地终端集合（Tauri managed state）。
///
/// 内部是 `Arc<Mutex<TermTable>>`：命令在 `spawn_blocking` 里执行阻塞式 PTY 读写
/// （大粘贴/ConPTY 背压不会卡住 async 运行时），闭包需要可 `'static` 迁移的句柄。
/// 每条终端的阻塞句柄放在表项自己的锁里（见 `SharedHandles`），全局锁只保护表。
pub struct LocalTerms {
    table: Arc<Mutex<TermTable>>,
    /// 只有注册进 Tauri managed state 的那一份负责退出清理。
    ///
    /// 命令闭包为了可 `'static` 会 `clone()` 一个共享句柄；如果 clone 也带清理责任，
    /// `spawn_blocking` 闭包一结束（`local_term_open` 返回时）就会把刚打开的终端整表 kill ——
    /// 现象正是「终端打开即退出，exit code=1」（v1.32.1 真机复现，日志 `drop 兜底清理`）。
    owned: bool,
}

impl Clone for LocalTerms {
    /// 只是 `Arc` 的克隆（不复制终端、**不承担清理**）：命令闭包需要可 `'static` 迁移的句柄。
    fn clone(&self) -> Self {
        Self {
            table: Arc::clone(&self.table),
            owned: false,
        }
    }
}

impl Default for LocalTerms {
    fn default() -> Self {
        Self::new()
    }
}

impl LocalTerms {
    pub fn new() -> Self {
        Self {
            table: Arc::new(Mutex::new(TermTable::default())),
            owned: true,
        }
    }

    /// 供命令闭包迁移到阻塞线程的句柄（waiter 线程用它摘表项）。
    fn shared(&self) -> Arc<Mutex<TermTable>> {
        Arc::clone(&self.table)
    }

    /// 取全局表锁：即使上一次持锁时 panic（poison），也继续服务，避免终端功能整体失效。
    fn lock(&self) -> MutexGuard<'_, TermTable> {
        lock_inner(&self.table)
    }

    /// 应用退出清理（`RunEvent::Exit` 调用）：杀掉全部子进程并关闭 PTY。
    ///
    /// 锁内只 `drain` 成 `Vec`，kill 与「关闭 ConPTY」都在锁外逐条做；kill 不依赖 `io` 锁，
    /// 所以某条终端卡在阻塞写里也不会拖住退出（§D.4 判据 3-③）。
    pub fn shutdown_all(&self) {
        let drained: Vec<(String, SharedHandles)> = {
            let mut table = self.lock();
            if table.entries.is_empty() {
                return;
            }
            crate::log_line(&format!(
                "local-term: shutdown_all ({} 个终端)",
                table.entries.len()
            ));
            table.entries.drain().collect()
        };
        shutdown_entries(drained);
    }
}

impl Drop for LocalTerms {
    fn drop(&mut self) {
        // 只有 managed state 的原始实例负责清理；命令闭包里的 clone 结束不得碰表。
        if !self.owned {
            return;
        }
        // 兜底：即使 main.rs 的 RunEvent 钩子没跑到（窗口被强制关闭/事件循环异常退出），
        // 也要先杀掉子进程再关闭伪控制台——否则关闭 ConPTY 可能阻塞。
        // 同样：锁内只 drain，kill / drop 都在锁外。
        let drained: Vec<(String, SharedHandles)> = {
            let mut table = lock_inner(&self.table);
            if table.entries.is_empty() {
                return;
            }
            crate::log_line(&format!(
                "local-term: drop 兜底清理 ({} 个终端)",
                table.entries.len()
            ));
            table.entries.drain().collect()
        };
        shutdown_entries(drained);
    }
}

/// 取全局表锁（poison 容忍：一次 panic 不能让终端功能整体失效）。
fn lock_inner(shared: &Arc<Mutex<TermTable>>) -> MutexGuard<'_, TermTable> {
    match shared.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            crate::log_line("local-term: 状态锁被 poison，继续使用（忽略）");
            poisoned.into_inner()
        }
    }
}

/// 取一条终端的 **io** 锁（poison 容忍）。
///
/// 这层锁只保护**一条终端自己的**阻塞句柄：阻塞 IO 最长只让同一条终端的后续 IO 排队，
/// 既不波及其它终端，也不占住全局表锁。
fn lock_io(io: &Mutex<Box<dyn TermIo>>) -> MutexGuard<'_, Box<dyn TermIo>> {
    match io.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            crate::log_line("local-term: 终端 io 锁被 poison，继续使用（忽略）");
            poisoned.into_inner()
        }
    }
}

/// 取一条终端的 **kill** 槽锁（poison 容忍）。
///
/// 这把锁只覆盖一次 `take()`（O(1)、非阻塞），与 `io` 锁**不同序**，因此
/// 「写卡住」与「kill」不会互相等待。
fn lock_kill(killer: &Mutex<Option<Box<dyn TermKill>>>) -> MutexGuard<'_, Option<Box<dyn TermKill>>> {
    match killer.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            crate::log_line("local-term: kill 槽锁被 poison，继续使用（忽略）");
            poisoned.into_inner()
        }
    }
}

/// 逐条关闭一批已从表里摘掉的表项（`shutdown_all` / `Drop` 用）。
fn shutdown_entries(entries: Vec<(String, SharedHandles)>) {
    for (term_id, handles) in entries {
        close_entry(&term_id, handles);
    }
}

/// 关闭一条已从表里摘掉的终端。**不持全局表锁，也不等阻塞 IO**：
/// 1) `kill` 只用 killer 锁（毫秒级 `TerminateProcess`，与 `io` 锁不同序）→ 子进程立刻消失；
/// 2) 关闭 PTY 靠最后一份 `Arc` 释放：没人占着就立刻关（reader 收到 EOF），
///    若某线程正卡在这条终端的写里，由它在写返回时关 —— 两种情况下调用方都立即返回
///    （§D.4 判据 1 的 ≤2s）。
fn close_entry(term_id: &str, entry: SharedHandles) {
    entry.kill(term_id);
    // 事件顺序保持（原 `:596-597` 的约定）：退出码由 waiter 先写好，reader 由 EOF 发 `exit` 事件。
    drop(entry);
}

/// `local_term_open` 的参数（从 Tauri 命令参数归并，便于单测直接构造）。
pub struct OpenRequest {
    pub cols: u16,
    pub rows: u16,
    pub shell: Option<String>,
    pub cwd: Option<String>,
    display: Option<(u16, Option<PathBuf>)>,
}

/// The bundled xterm uses the Windows build number to select ConPTY's
/// reflow and line feed rules. Read it once on the PTY worker, never on
/// startup. No version assumption for non-Windows or a restricted registry.
#[cfg(windows)]
fn conpty_build() -> Option<u32> {
    use std::sync::OnceLock;
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    static BUILD: OnceLock<Option<u32>> = OnceLock::new();
    *BUILD.get_or_init(|| {
        let key = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
            .ok()?;
        let value: String = key.get_value("CurrentBuildNumber").ok()?;
        value.trim().parse().ok().filter(|n| *n > 0)
    })
}

#[cfg(not(windows))]
fn conpty_build() -> Option<u32> {
    None
}

/// `local_term_open` returns the build only on Windows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTermOpenResult {
    pub term_id: String,
    pub pid: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conpty_build: Option<u32>,
}

impl LocalTerms {
    /// 创建 PTY 与 shell；成功时把表项登记进表并起 reader / waiter 两个线程。
    ///
    /// `openpty` / `spawn_command` 是 ≤300ms 的阻塞握手，**在全局锁外**做；
    /// 全局锁只在登记表项时短暂持有（`next_id` 自增 + `insert`），见 §D.4 实现方向。
    fn open(&self, request: OpenRequest, sink: TermSink) -> Result<LocalTermOpenResult, String> {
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
            .map_err(|err| format!("系统伪终端不可用：{err}"))?;

        let mut command = CommandBuilder::new(&spec.program);
        for arg in &spec.args {
            command.arg(arg);
        }
        command.env("TERM", "xterm-256color");
        // Use the approved display of this app only. Never probe a TCP
        // port for a plain local shell, or place the credential in argv.
        if let Some((port, authority)) = request.display {
            command.env("DISPLAY", display_from_port(port));
            if let Some(file) = authority {
                command.env("XAUTHORITY", file);
            }
        }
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

        // 一条终端的句柄：io（master/writer）与 killer 各自一把锁。全局表里只存这枚 `Arc`，
        // 因此全局锁永远不会跨阻塞 IO / kill。
        let handles: SharedHandles = Arc::new(TermEntry {
            io: Mutex::new(Box::new(PtyIo {
                master: pair.master,
                writer,
            }) as Box<dyn TermIo>),
            killer: Mutex::new(Some(Box::new(PtyKill(killer)) as Box<dyn TermKill>)),
            pid,
            shell: kind.as_str(),
        });

        // 登记表项：全局锁内只有 next_id 自增 + insert（0 阻塞 IO、0 kill）。
        let term_id = {
            let mut table = self.lock();
            table.next_id += 1;
            let term_id = format!("local-{}", table.next_id);
            table.entries.insert(term_id.clone(), Arc::clone(&handles));
            term_id
        };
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
            // 线程起不来就把登记撤掉并杀掉，避免泄漏一个没人读取的子进程。
            // 摘表与 kill/drop 分开：表锁内只 remove，close_entry 负责锁外 kill + 关 PTY。
            let removed = self.lock().entries.remove(&term_id);
            if let Some(removed_handles) = removed {
                close_entry(&term_id, removed_handles);
            }
            return Err(format!("启动终端读取线程失败：{err}"));
        }

        // waiter 线程在 shell 自行退出后要靠表句柄摘表项（关闭 PTY → 通知 conhost 收尾）。
        let waiter_table = self.shared();
        let waiter_term_id = term_id.clone();
        let waiter = thread::Builder::new()
            .name(format!("local-term-wait-{waiter_term_id}"))
            .spawn(move || {
                wait_child(
                    waiter_term_id,
                    pid,
                    thread_shell,
                    child,
                    exit_tx,
                    waiter_table,
                )
            });
        if let Err(err) = waiter {
            // waiter 起不来只影响「自动退出提示」：关闭标签/退出应用仍能清理进程。
            crate::log_line(&format!(
                "local-term: 启动等待线程失败（终端仍可用）：{err}"
            ));
        }

        // 必须放掉这枚局部 `Arc`：表项只由表持有（`strong_count == 1`）。
        // 否则摘表/remove 时 ConPTY 不会真正关闭 → reader 拿不到 EOF → 永远不发 `exit`，
        // 关窗还会残留子进程（§D.4 回归风险 ①）。
        drop(handles);

        Ok(LocalTermOpenResult {
            term_id,
            pid,
            conpty_build: conpty_build(),
        })
    }

    /// 取一条终端的句柄：全局锁内只做 `HashMap::get` + `Arc` 克隆（0 阻塞 IO）。
    fn handle(&self, term_id: &str) -> Result<SharedHandles, String> {
        self.lock()
            .entries
            .get(term_id)
            .cloned()
            .ok_or_else(|| format!("本地终端不存在或已关闭：{term_id}"))
    }

    /// 写入前端输入（base64 已在命令层解码）。
    ///
    /// 全局锁只用于取句柄；`write_all`/`flush` 在这条终端**自己的**锁里，
    /// ConPTY 背压最多只阻塞它自己的后续操作。
    fn write(&self, term_id: &str, bytes: &[u8]) -> Result<(), String> {
        // 持有这枚 `Arc` 覆盖整个写：保证写的过程中表项不会被 drop（PTY 不会被关掉）。
        let entry = self.handle(term_id)?;
        let mut io = lock_io(&entry.io);
        io.write_input(bytes)?;
        io.flush_input()
    }

    /// 调整 PTY 尺寸（由前端 xterm fit 驱动）。
    fn resize(&self, term_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        if cols == 0 || rows == 0 {
            return Err("终端尺寸（cols/rows）必须大于 0".to_string());
        }
        let entry = self.handle(term_id)?;
        let mut io = lock_io(&entry.io);
        io.resize_pty(cols, rows)
    }

    /// 关闭终端：幂等（不存在也算成功）。
    ///
    /// 全局锁内只 `remove` 摘表项；kill 与 entry drop（关闭 master → reader 收到 EOF
    /// → 发 `exit` 事件）都在锁外，见 `close_entry`。
    fn close(&self, term_id: &str) {
        let removed = self.lock().entries.remove(term_id);
        if let Some(handles) = removed {
            close_entry(term_id, handles);
        }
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
    // ConPTY wakes its writer on each read. Only yield after four rapid
    // short reads. Large transfers and isolated key echoes never wait.
    #[cfg(windows)]
    let mut pacer = remote_proto::ConsolePacer::default();
    loop {
        match reader.read(&mut buffer) {
            // 0 = EOF：条目被关闭（master/writer drop）或 waiter 已摘掉条目。
            Ok(0) => break,
            Ok(read) => {
                sink(&term_id, Some(&buffer[..read]), None);
                #[cfg(windows)]
                pacer.after_read(read);
            }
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
    sink(&term_id, None, Some(code));
}

/// 子进程回收线程：`child.wait()` 返回后记录退出码并摘掉条目（关闭 PTY）。
fn wait_child(
    term_id: String,
    pid: u32,
    shell: &'static str,
    mut child: Box<dyn Child + Send + Sync>,
    exit_tx: mpsc::Sender<i32>,
    shared: Arc<Mutex<TermTable>>,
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
    // 全局锁内只 `remove`；drop（关闭 ConPTY 可能阻塞）在锁外。
    let removed = lock_inner(&shared).entries.remove(&term_id);
    if let Some(handles) = removed {
        crate::log_line(&format!(
            "local-term: release pty term={term_id} pid={pid}（进程已退出）"
        ));
        drop(handles);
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
    let terms = state.inner().clone();
    let display = app.try_state::<crate::xserver::XServerState>()
        .and_then(|server| server.terminal_display());
    let sink = crate::term_flow::local_output(app);
    let request = OpenRequest {
        cols,
        rows,
        shell,
        cwd,
        display,
    };
    // PTY 启动是阻塞调用（ConPTY 握手 ≤300ms）：放到阻塞线程池，不占用 async 运行时。
    // 全局表锁只在登记表项的瞬间持有，`openpty`/`spawn_command` 都在锁外（§D.4）。
    tauri::async_runtime::spawn_blocking(move || terms.open(request, sink))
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
    let terms = state.inner().clone();
    // 大粘贴时 ConPTY 可能背压阻塞：放到阻塞线程池（规格 §C.2）。
    // 全局锁取到句柄就释放，`write_all`/`flush` 在该终端自己的锁里（§D.4）。
    tauri::async_runtime::spawn_blocking(move || terms.write(&term_id, &bytes))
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
    let terms = state.inner().clone();
    // 全局锁只取句柄就释放，`master.resize` 在该终端自己的锁里（§D.4）。
    tauri::async_runtime::spawn_blocking(move || terms.resize(&term_id, cols, rows))
        .await
        .map_err(|err| format!("调整终端尺寸失败：{err}"))?
}

/// 关闭本地终端（幂等：不存在也返回成功）。
#[tauri::command]
pub async fn local_term_close(
    streams: State<'_, crate::term_flow::Streams>,
    state: State<'_, LocalTerms>,
    term_id: String,
) -> Result<(), String> {
    streams.clear("", Some(&term_id));
    let terms = state.inner().clone();
    // 全局锁内只摘表项；kill 与关闭 ConPTY（可能阻塞）在锁外（§D.4 判据 1：close ≤2s）。
    tauri::async_runtime::spawn_blocking(move || {
        terms.close(&term_id);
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
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc;
    use std::sync::Condvar;
    use std::time::{Duration, Instant};

    /// 本地终端注入的 `DISPLAY` 口径：X Server 端口 → `127.0.0.1:<偏移>.0`。
    #[test]
    fn display_from_port_maps_offset_to_screen_number() {
        assert_eq!(display_from_port(crate::xserver::X_PORT), "127.0.0.1:0.0");
        assert_eq!(
            display_from_port(crate::xserver::X_PORT + 3),
            "127.0.0.1:3.0"
        );
        // 端口小于基准时不能下溢成天文数字（saturating_sub）。
        assert_eq!(display_from_port(0), "127.0.0.1:0.0");
    }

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
        assert_eq!(ps.args.len(), 4, "PowerShell 启动参数应与规格一致");
        assert_eq!(ps.args[0], "-NoLogo");
        assert_eq!(ps.args[1], "-NoExit");
        assert_eq!(ps.args[2], "-Command");
        assert_eq!(ps.args[3], POWERSHELL_UTF8_INIT, "初始化脚本应使用加固版");
    }

    #[test]
    fn powershell_init_never_kills_shell_on_console_handle_errors() {
        // 每句都有 try/catch：控制台句柄不可用时赋值抛异常也只降级编码，
        // 不能让 PowerShell 在启动期退出 1（否则终端「打开即退出、几乎无输出」）。
        assert_eq!(POWERSHELL_UTF8_INIT.matches("catch{}").count(), 2, "两句都必须有兜底");
        assert!(POWERSHELL_UTF8_INIT.contains("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8"));
        assert!(POWERSHELL_UTF8_INIT.contains("$OutputEncoding=[Console]::OutputEncoding"));
        assert!(!POWERSHELL_UTF8_INIT.contains("InputEncoding"), "不要碰 InputEncoding（ConPTY 下更易失败）");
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

        let err = terms.write("local-404", b"x").expect_err("未知终端写入应失败");
        assert!(err.contains("不存在或已关闭"), "错误应可读：{err}");

        let err = terms
            .resize("local-404", 80, 24)
            .expect_err("未知终端 resize 应失败");
        assert!(err.contains("不存在或已关闭"), "错误应可读：{err}");

        let err = terms.resize("local-404", 0, 24).expect_err("0 列应失败");
        assert!(err.contains("必须大于 0"), "错误应可读：{err}");

        // 幂等：关闭不存在的终端不报错、不 panic。
        terms.close("local-404");
        terms.close("local-404");
        terms.shutdown_all();
        assert_eq!(terms.lock().entries.len(), 0);
    }

    #[test]
    fn shutdown_all_on_empty_state_is_noop() {
        let terms = LocalTerms::new();
        terms.shutdown_all();
        assert_eq!(terms.lock().entries.len(), 0);
    }

    // -----------------------------------------------------------------------
    // 锁纪律（§D.4 判据 3）：用可控桩句柄证明「全局锁不跨阻塞 IO / kill」。
    // 这些用例不需要真实 PTY，因此默认（非 `--ignored`）就会跑。
    // -----------------------------------------------------------------------

    /// 可控「写闸门」：进入 `block()` 的写会一直卡到 `release()`，模拟 ConPTY 背压。
    #[derive(Default)]
    struct WriteGate {
        released: Mutex<bool>,
        cv: Condvar,
        /// 已进入阻塞写的次数（让测试不靠 sleep 就能确认「写确实卡住了」）。
        entered: AtomicUsize,
    }

    impl WriteGate {
        /// 进闸门并阻塞，直到 `release()` 被调用。
        fn block(&self) {
            self.entered.fetch_add(1, Ordering::SeqCst);
            let mut released = self.released.lock().expect("闸门锁");
            while !*released {
                released = self.cv.wait(released).expect("闸门等待");
            }
        }

        fn release(&self) {
            *self.released.lock().expect("闸门锁") = true;
            self.cv.notify_all();
        }
    }

    /// 桩 IO 句柄：记录写字节数与缩放次数，可挂一个写闸门；drop 计一次「PTY 关闭」。
    struct StubIo {
        gate: Option<Arc<WriteGate>>,
        writes: Arc<AtomicUsize>,
        resizes: Arc<AtomicUsize>,
        drops: Arc<AtomicUsize>,
    }

    /// 桩 kill 句柄：记录 kill 次数。
    struct StubKill {
        kills: Arc<AtomicUsize>,
    }

    /// 桩句柄的观测端（与桩共享计数，测试断言用）。
    #[derive(Clone, Default)]
    struct StubProbe {
        writes: Arc<AtomicUsize>,
        resizes: Arc<AtomicUsize>,
        kills: Arc<AtomicUsize>,
        drops: Arc<AtomicUsize>,
    }

    impl StubProbe {
        fn io(&self, gate: Option<Arc<WriteGate>>) -> Box<dyn TermIo> {
            Box::new(StubIo {
                gate,
                writes: Arc::clone(&self.writes),
                resizes: Arc::clone(&self.resizes),
                drops: Arc::clone(&self.drops),
            })
        }

        fn kill(&self) -> Box<dyn TermKill> {
            Box::new(StubKill {
                kills: Arc::clone(&self.kills),
            })
        }

        fn writes(&self) -> usize {
            self.writes.load(Ordering::SeqCst)
        }

        fn resizes(&self) -> usize {
            self.resizes.load(Ordering::SeqCst)
        }

        fn kills(&self) -> usize {
            self.kills.load(Ordering::SeqCst)
        }

        fn drops(&self) -> usize {
            self.drops.load(Ordering::SeqCst)
        }
    }

    impl TermIo for StubIo {
        fn write_input(&mut self, bytes: &[u8]) -> Result<(), String> {
            if let Some(gate) = &self.gate {
                gate.block();
            }
            self.writes.fetch_add(bytes.len(), Ordering::SeqCst);
            Ok(())
        }

        fn flush_input(&mut self) -> Result<(), String> {
            Ok(())
        }

        fn resize_pty(&mut self, _cols: u16, _rows: u16) -> Result<(), String> {
            self.resizes.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
    }

    impl Drop for StubIo {
        fn drop(&mut self) {
            self.drops.fetch_add(1, Ordering::SeqCst);
        }
    }

    impl TermKill for StubKill {
        fn kill_child(&mut self) -> Result<(), String> {
            self.kills.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
    }

    /// 不 sleep 的等待：轮询 + `yield_now`，超时用 `Instant` 判定（§D.4 禁止 sleep 兜底）。
    fn wait_until(timeout: Duration, mut done: impl FnMut() -> bool) -> bool {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if done() {
                return true;
            }
            thread::yield_now();
        }
        done()
    }

    impl LocalTerms {
        /// 单测专用：直接往表里插一条可控桩表项（不需要真实 PTY，也不走 `openpty`）。
        fn insert_stub(&self, term_id: &str, probe: &StubProbe, gate: Option<Arc<WriteGate>>) {
            let mut table = self.lock();
            table.next_id += 1;
            table.entries.insert(
                term_id.to_string(),
                Arc::new(TermEntry {
                    io: Mutex::new(probe.io(gate)),
                    killer: Mutex::new(Some(probe.kill())),
                    pid: 4242,
                    shell: "stub",
                }),
            );
        }
    }

    /// 判据 3-①：`close` 之后 `write`/`resize` 立即返回「不存在或已关闭」，
    /// 且 kill 与 entry drop（关闭 PTY）都真的发生过；再次 close 幂等。
    #[test]
    fn closed_terminal_write_and_resize_report_closed() {
        let terms = LocalTerms::new();
        let probe = StubProbe::default();
        terms.insert_stub("local-1", &probe, None);
        assert_eq!(terms.lock().entries.len(), 1);

        terms.close("local-1");
        assert_eq!(terms.lock().entries.len(), 0, "close 应把表项摘掉");
        assert_eq!(probe.kills(), 1, "close 必须 kill 子进程");
        assert_eq!(
            probe.drops(),
            1,
            "close 必须 drop 句柄（关闭 PTY → reader EOF）"
        );

        let err = terms.write("local-1", b"x").expect_err("关闭后写入应失败");
        assert!(err.contains("不存在或已关闭"), "错误应可读：{err}");
        let err = terms
            .resize("local-1", 80, 24)
            .expect_err("关闭后 resize 应失败");
        assert!(err.contains("不存在或已关闭"), "错误应可读：{err}");

        // 幂等：再关一次不 panic、不重复 kill。
        terms.close("local-1");
        assert_eq!(probe.kills(), 1);
    }

    /// 判据 3-②（本轮 P1-01 的核心）：一条终端卡在阻塞写里时，
    /// **其它终端**的 `resize`/`close` 以及**它自己**的 `close` 都必须在 2s 内返回
    /// （= 全局表锁没被阻塞 IO 占住）。阈值 2s，用 `Instant` 判定，不用 sleep 兜底。
    #[test]
    fn blocking_write_does_not_hold_the_global_lock() {
        let terms = LocalTerms::new();
        let gate = Arc::new(WriteGate::default());
        let blocked = StubProbe::default();
        let other = StubProbe::default();
        terms.insert_stub("local-1", &blocked, Some(Arc::clone(&gate)));
        terms.insert_stub("local-2", &other, None);

        // 线程 A：对 local-1 做长写，卡在闸门上（持有该终端的 per-entry 锁）。
        let payload = [b'x'; 64 * 1024];
        let writer_terms = terms.clone();
        let writer = thread::spawn(move || writer_terms.write("local-1", &payload));
        assert!(
            wait_until(Duration::from_secs(5), || {
                gate.entered.load(Ordering::SeqCst) > 0
            }),
            "写线程应已进入阻塞写"
        );

        // 阻塞期间：另一终端的 resize/close、以及 local-1 自己的 close 都要立刻返回。
        let started = Instant::now();
        terms
            .resize("local-2", 100, 30)
            .expect("另一终端的 resize 应立刻成功");
        terms.close("local-2");
        terms.close("local-1");
        let elapsed = started.elapsed();
        assert!(
            elapsed < Duration::from_secs(2),
            "全局表锁被阻塞写拖住了：{elapsed:?}"
        );
        assert_eq!(other.resizes(), 1, "local-2 应已 resize");
        assert_eq!(other.kills(), 1, "local-2 应被 kill");
        assert_eq!(other.drops(), 1, "local-2 应被 drop");
        // kill 走独立的 killer 锁：即使 local-1 的写还卡着，子进程也必须立刻被杀，
        // 否则关窗会残留 cmd/powershell（判据 1-③）。
        assert_eq!(
            blocked.kills(),
            1,
            "kill 不应被阻塞写挡住（会被拖到写返回才杀，导致子进程残留）"
        );
        assert_eq!(
            blocked.drops(),
            0,
            "写还卡着时表项仍被写线程持有，PTY 关闭应推迟到写返回"
        );

        // 收尾：放行闸门 → 写线程返回并释放最后一个 Arc → PTY 关闭（reader 由此拿到 EOF）。
        gate.release();
        writer
            .join()
            .expect("写线程应正常退出")
            .expect("阻塞解除后写入应成功");
        assert_eq!(
            blocked.writes(),
            64 * 1024,
            "阻塞期间写入的内容不应丢失"
        );
        assert!(
            wait_until(Duration::from_secs(5), || blocked.drops() == 1),
            "写返回后 local-1 的句柄应被 drop（关闭 PTY），实际 drops={}",
            blocked.drops()
        );
        assert_eq!(blocked.kills(), 1, "kill 只应发生一次");
    }

    /// 判据 3-③：`shutdown_all` 在表非空时逐条 kill + drop 并清空表；重复调用幂等。
    #[test]
    fn shutdown_all_kills_every_entry_and_clears_table() {
        let terms = LocalTerms::new();
        let probes: Vec<StubProbe> = (1..=3).map(|_| StubProbe::default()).collect();
        for (index, probe) in probes.iter().enumerate() {
            terms.insert_stub(&format!("local-{}", index + 1), probe, None);
        }
        assert_eq!(terms.lock().entries.len(), 3);

        terms.shutdown_all();
        assert_eq!(terms.lock().entries.len(), 0, "shutdown_all 应清空表");
        for (index, probe) in probes.iter().enumerate() {
            assert_eq!(probe.kills(), 1, "第 {} 条应被 kill", index + 1);
            assert_eq!(probe.drops(), 1, "第 {} 条应被 drop", index + 1);
        }

        // 幂等：空表再调用不 panic。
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
            let sink: TermSink = Arc::new(move |id, bytes, code| {
                let event = match bytes {
                    Some(bytes) => LocalTermEvent::data(id, B64.encode(bytes)),
                    None => LocalTermEvent::exit(id, code.unwrap_or(-1)),
                };
                let _ = tx.send(event);
            });
            let opened = terms
                .open(
                    OpenRequest {
                        cols: 100,
                        rows: 30,
                        shell: Some(shell.to_string()),
                        cwd: None,
                        display: None,
                    },
                    sink,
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
                    // 程序运行中可用 ESC[6n 查询位置，需要回应（xterm.js 在真实客户端里自动做）。
                    // 终端已被 shutdown_all/close 摘掉时写入会报错——这里只做尽力而为，不 panic。
                    while self.collected.matches("\u{1b}[6n").count() > self.cursor_replies {
                        let _ = self.terms.write(&self.term_id, b"\x1b[1;1R");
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
            self.terms.close(&self.term_id);
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "Opens real ConPTY sessions to verify independent cursor startup and closure"]
    fn pty_does_not_require_a_parent_cursor_response() {
        // Reply if asked, so even the baseline can finish and release its
        // console. New xterm panels have no pre-existing cursor to inherit.
        let mut initial_queries=0;
        for _ in 0..8 {
            let mut probe=TermProbe::open("cmd");
            probe.pump(Duration::from_secs(6),|p|p.collected.contains('>'));
            assert!(probe.collected.contains('>'));
            initial_queries+=probe.cursor_replies;
            probe.write("exit 0\r\n");
            probe.pump(Duration::from_secs(5),|p|p.exit_code.is_some());
            assert_eq!(probe.exit_code,Some(0));
        }
        assert_eq!(initial_queries,0,"standalone consoles must not block on an inherited cursor");
    }

    #[test]
    #[ignore = "启动真实 cmd.exe（ConPTY），用 cargo test -- --ignored 手动验证"]
    fn pty_cmd_reports_utf8_code_page() {
        let mut probe = TermProbe::open("cmd");
        // 先等 Shell 提示符，再问代码页。
        probe.pump(Duration::from_secs(20), |p| p.collected.contains('>'));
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
        probe.pump(Duration::from_secs(20), |p| p.collected.contains('>'));
        probe.terms.close(&probe.term_id);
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
    fn pty_close_returns_quickly_and_followups_are_rejected() {
        // 1.28 既定三条判据中可机器判定的两条（`tools/gui-local-term.js` E.7c 的等价物，不需要 GUI）：
        // ① 直开 → close ≤2s；② 随后 write/resize/close 均立刻响应（不再被全局锁拖住）。
        let mut probe = TermProbe::open("cmd");
        probe.pump(Duration::from_secs(20), |p| p.collected.contains('>'));

        let started = Instant::now();
        probe.terms.close(&probe.term_id);
        let close_elapsed = started.elapsed();
        assert!(
            close_elapsed < Duration::from_secs(2),
            "close 应在 2s 内返回（判据 ①），实际 {close_elapsed:?}"
        );

        let followup = Instant::now();
        let err = probe
            .terms
            .write(&probe.term_id, b"x")
            .expect_err("关闭后写入应失败");
        assert!(err.contains("不存在或已关闭"), "错误应可读：{err}");
        let err = probe
            .terms
            .resize(&probe.term_id, 80, 24)
            .expect_err("关闭后 resize 应失败");
        assert!(err.contains("不存在或已关闭"), "错误应可读：{err}");
        probe.terms.close(&probe.term_id); // 幂等
        let followup_elapsed = followup.elapsed();
        assert!(
            followup_elapsed < Duration::from_secs(2),
            "close 之后的 write/resize/close 应立刻响应（判据 ②），实际 {followup_elapsed:?}"
        );

        // 事件顺序不变：kill 生效 → waiter 的 wait 返回 → `exit` 事件带退出码 1。
        probe.pump(Duration::from_secs(15), |p| p.exit_code.is_some());
        assert_eq!(
            probe.exit_code,
            Some(1),
            "关闭后仍应收到退出码 1（pid={}）",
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
        cmd.pump(Duration::from_secs(20), |p| p.collected.contains('>'));
        ps.pump(Duration::from_secs(20), |p| p.collected.contains('>'));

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
        probe.pump(Duration::from_secs(25), |p| p.collected.contains('>'));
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
        probe.pump(Duration::from_secs(20), |p| p.collected.contains('>'));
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

    /// 回归：命令闭包里的 `LocalTerms::clone()` 结束时**不得**清理终端表。
    ///
    /// v1.32.1 真机现象：`local_term_open` 在 `spawn_blocking` 里用的是 clone，闭包一返回
    /// 就触发 Drop 把刚打开的终端整表 kill —— 日志 `local-term: drop 兜底清理` +
    /// `exit code=1`，cmd 与 PowerShell 都「打开即退出」。
    #[test]
    fn clone_drop_does_not_clean_terminals() {
        struct NoopIo;
        impl TermIo for NoopIo {
            fn write_input(&mut self, _bytes: &[u8]) -> Result<(), String> {
                Ok(())
            }
            fn flush_input(&mut self) -> Result<(), String> {
                Ok(())
            }
            fn resize_pty(&mut self, _cols: u16, _rows: u16) -> Result<(), String> {
                Ok(())
            }
        }
        struct NoopKill;
        impl TermKill for NoopKill {
            fn kill_child(&mut self) -> Result<(), String> {
                Ok(())
            }
        }

        let terms = LocalTerms::new();
        let table = terms.shared();
        terms.lock().entries.insert(
            "t-clone".to_string(),
            Arc::new(TermEntry {
                io: Mutex::new(Box::new(NoopIo)),
                killer: Mutex::new(Some(Box::new(NoopKill))),
                pid: 0,
                shell: "cmd",
            }),
        );

        let clone = terms.clone();
        drop(clone);
        assert_eq!(
            lock_inner(&table).entries.len(),
            1,
            "clone 结束不得清空终端表（否则命令一返回终端就被 kill）"
        );

        drop(terms);
        assert!(
            lock_inner(&table).entries.is_empty(),
            "managed state 的 Drop 仍必须清理（退出兜底不能失效）"
        );
    }
}
