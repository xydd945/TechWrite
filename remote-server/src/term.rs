//! `term.*`：基于 portable-pty 的远端终端。
//!
//! * 每个终端一个 reader 线程：读出 PTY 输出 → `term/data` 通知（base64）；
//!   读到 EOF 后 `wait` 子进程并发出 `term/exit` 通知。
//! * `term.open` 的响应先入写出队列，再启动 reader 线程，保证客户端先拿到
//!   `termId` 再收到该终端的 `term/data`。
//! * `term.close` 幂等（不存在也算成功），实际 kill 延后到响应写出之后。
//!
//! Windows 注意：portable-pty 以 `PSUEDOCONSOLE_INHERIT_CURSOR` 创建 ConPTY，
//! 启动时 conhost 会向"终端"发 `ESC[6n` 并等待 `ESC[row;colR` 回应，否则 shell
//! 不会真正开始输出。真实客户端是 xterm.js（其 `deviceStatus` 会自动回应）；
//! 其它终端实现必须同样回应，测试里由 `reply_cursor_query` 模拟。

use std::collections::HashMap;
use std::io::{Read, Write};
#[cfg(unix)]
use std::path::Path;
use std::thread;

use portable_pty::{native_pty_system, Child, ChildKiller, CommandBuilder, MasterPty, PtySize};

use remote_proto::{
    b64_decode, b64_encode, Empty, ErrorKind, Notification, RpcError, TermCloseParams,
    TermOpenParams, TermOpenResult, TermResizeParams, TermWriteParams,
};

use crate::wire::{log_err, Output};

/// shell 程序与固定参数。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShellSpec {
    pub program: String,
    pub args: Vec<String>,
}

/// sshd / 桌面会话可能把 `XAUTHORITY` 指到临时 cookie 文件；优先用它，其次用
/// `~/.Xauthority`。只在文件存在时返回，避免把 X 客户端引到不存在的授权文件。
#[cfg(unix)]
fn x11_auth_file() -> Option<std::path::PathBuf> {
    let from_env = std::env::var_os("XAUTHORITY").map(std::path::PathBuf::from);
    if let Some(path) = from_env.filter(|path| path.is_file()) {
        return Some(path);
    }
    crate::home_dir()
        .map(|home| home.join(".Xauthority"))
        .filter(|path| path.is_file())
}

/// 解析 DISPLAY 的本地显示号：`:10`、`:10.0`、`localhost:10.0`、`unix:10.0`。
/// 指向其它主机的 DISPLAY 返回 None（视为用户自己的 X Server，不参与比较）。
#[cfg(unix)]
fn local_display_number(display: &str) -> Option<u32> {
    let text = display.trim();
    if text.is_empty() {
        return None;
    }
    let (host, rest) = text.rsplit_once(':')?;
    if !host.is_empty() && host != "localhost" && host != "127.0.0.1" && host != "unix" {
        return None;
    }
    rest.split('.').next()?.parse::<u32>().ok()
}

/// sshd 的 X11 转发在远端有两条落地方式，必须都探：
/// 1. `X11UseLocalhost no`：建 `/tmp/.X11-unix/X<display>`；
/// 2. `X11UseLocalhost yes`（OpenSSH 默认）：**只**监听 `127.0.0.1:60<display>`，
///    不建 socket 文件 —— 旧实现只看 socket，于是「转发明明开了却判定没有转发」，
///    用户的 `xclock` 依旧报 `cannot open display`，只能手动 export。
/// 返回升序去重的显示号，供终端进程反推 `localhost:<N>.0`。
#[cfg(unix)]
fn x11_port_open(display: u32) -> bool {
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;
    let port = 6000u16.saturating_add(display as u16);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok()
}

#[cfg(unix)]
fn forwarded_display_numbers() -> Vec<u32> {
    let mut numbers = Vec::new();
    if let Ok(entries) = std::fs::read_dir("/tmp/.X11-unix") {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let text = name.to_string_lossy();
            if let Some(num) = text.strip_prefix('X').and_then(|n| n.parse::<u32>().ok()) {
                if num >= 10 && !numbers.contains(&num) {
                    numbers.push(num);
                }
            }
        }
    }
    /* sshd 从 :10 起分配；本机回环探测不会误判成外网端口。 */
    for num in 10u32..=19 {
        if !numbers.contains(&num) && x11_port_open(num) {
            numbers.push(num);
        }
    }
    numbers.sort_unstable();
    numbers
}

/// 现有 DISPLAY 是否值得保留：
/// - 指向本地 `:N`：只有 N 出现在 sshd 转发 socket 列表里才算可用 —— 云桌面/镜像里
///   常常继承到 `:0` 但实际没有 X Server，直接保留会让远端 GUI 全部连错地方；
/// - 指向其它主机：用户自己的 X Server，原样保留。
#[cfg(unix)]
fn current_display_usable(display: &str, forwarded: &[u32]) -> bool {
    match local_display_number(display) {
        Some(num) => forwarded.contains(&num) || x11_port_open(num),
        None => !display.trim().is_empty(),
    }
}

/// 计算需要显式注入的 DISPLAY。只在以下两种情况返回 `localhost:<N>.0`：
/// 1. 远端根本没有 DISPLAY；
/// 2. 远端 DISPLAY 已失效（例如 `:0` 没有对应 socket），但 sshd 已创建转发 socket。
///
/// 这是 MobaXterm 式无感体验的关键：终端里的 `xclock` / Vivado 不需要用户
/// `export DISPLAY`；已有可用 DISPLAY 时不覆盖。
#[cfg(unix)]
fn forwarded_x11_env() -> Option<(String, Option<std::path::PathBuf>)> {
    let current = std::env::var("DISPLAY")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let forwarded = forwarded_display_numbers();
    if let Some(display) = current.as_deref() {
        if current_display_usable(display, &forwarded) {
            return None;
        }
    }
    let display = forwarded.first()?;
    Some((format!("localhost:{display}.0"), x11_auth_file()))
}

#[cfg(not(unix))]
fn forwarded_x11_env() -> Option<(String, Option<std::path::PathBuf>)> {
    None
}

/// 平台默认 shell：Windows `powershell.exe -NoLogo`；
/// Unix `$SHELL`（可执行且存在），回退 `/bin/bash`。
pub fn default_shell() -> ShellSpec {
    #[cfg(windows)]
    {
        ShellSpec {
            program: "powershell.exe".to_string(),
            args: vec!["-NoLogo".to_string()],
        }
    }
    #[cfg(unix)]
    {
        let program = std::env::var("SHELL")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty() && Path::new(value).is_file())
            .unwrap_or_else(|| "/bin/bash".to_string());
        ShellSpec {
            program,
            args: Vec::new(),
        }
    }
    #[cfg(not(any(windows, unix)))]
    {
        ShellSpec {
            program: "sh".to_string(),
            args: Vec::new(),
        }
    }
}

/// 解析客户端显式指定的 shell（按空白切分程序与参数）。
pub fn parse_shell(shell: &str) -> Result<ShellSpec, RpcError> {
    let mut parts = shell.split_whitespace();
    let program = parts
        .next()
        .ok_or_else(|| RpcError::new(ErrorKind::InvalidParams, "shell 不能为空"))?;
    Ok(ShellSpec {
        program: program.to_string(),
        args: parts.map(|part| part.to_string()).collect(),
    })
}

struct TermEntry {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

/// 终端集合（服务端单线程持有）。
pub struct Terminals {
    next_id: u64,
    entries: HashMap<String, TermEntry>,
}

impl Default for Terminals {
    fn default() -> Self {
        Self::new()
    }
}

impl Terminals {
    pub fn new() -> Self {
        Self {
            next_id: 0,
            entries: HashMap::new(),
        }
    }

    /// 当前存活终端数。
    pub fn count(&self) -> usize {
        self.entries.len()
    }

    /// `term.open`：创建 PTY 与 shell。
    ///
    /// 返回 `(termId, after)`；调用方应先写出响应，再执行 `after`
    /// （启动 reader 线程），保证事件顺序。
    pub fn open(
        &mut self,
        params: TermOpenParams,
        output: Output,
    ) -> Result<(TermOpenResult, Box<dyn FnOnce() + Send>), RpcError> {
        if params.cols == 0 || params.rows == 0 {
            return Err(RpcError::new(
                ErrorKind::InvalidParams,
                "终端尺寸（cols/rows）必须大于 0",
            ));
        }

        let spec = match params.shell.as_deref() {
            Some(shell) if !shell.trim().is_empty() => parse_shell(shell)?,
            _ => default_shell(),
        };

        let size = PtySize {
            rows: params.rows,
            cols: params.cols,
            pixel_width: 0,
            pixel_height: 0,
        };
        let pair = native_pty_system()
            .openpty(size)
            .map_err(|err| RpcError::new(ErrorKind::Io, format!("创建 PTY 失败：{err}")))?;

        let mut command = CommandBuilder::new(&spec.program);
        for arg in &spec.args {
            command.arg(arg);
        }
        command.env("TERM", "xterm-256color");
        /* 终端里跑 GUI（vivado/xclock）必须有 DISPLAY。sshd 只在「该会话发过 x11-req」
        时注入 DISPLAY/XAUTHORITY；某些客户端/时序下 server 进程拿不到，PTY 子进程就全都没有。
        这里在 DISPLAY 缺失时从 sshd 转发创建的 /tmp/.X11-unix/X<10+> 反推，
        并带上 ~/.Xauthority，做到用户不需要 export 任何变量。 */
        if let Some((display, auth)) = forwarded_x11_env() {
            command.env("DISPLAY", display);
            if let Some(auth) = auth {
                command.env("XAUTHORITY", auth);
            }
        }
        if let Some(home) = crate::home_dir() {
            if home.is_dir() {
                command.cwd(home);
            }
        }

        let child = pair.slave.spawn_command(command).map_err(|err| {
            RpcError::new(
                ErrorKind::Io,
                format!("启动 shell（{}）失败：{err}", spec.program),
            )
        })?;
        drop(pair.slave);

        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|err| RpcError::new(ErrorKind::Io, format!("读取 PTY 失败：{err}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|err| RpcError::new(ErrorKind::Io, format!("写入 PTY 失败：{err}")))?;
        let killer = child.clone_killer();

        self.next_id += 1;
        let term_id = format!("t{}", self.next_id);
        self.entries.insert(
            term_id.clone(),
            TermEntry {
                master: pair.master,
                writer,
                killer,
            },
        );

        let spawned_id = term_id.clone();
        let after: Box<dyn FnOnce() + Send> = Box::new(move || {
            if let Err(err) = thread::Builder::new()
                .name(format!("term-{spawned_id}"))
                .spawn(move || term_io_loop(spawned_id, reader, child, output))
            {
                log_err(&format!("启动终端读取线程失败：{err}"));
            }
        });

        Ok((TermOpenResult { term_id }, after))
    }

    /// `term.write`：写入 base64 输入字节。
    pub fn write(&mut self, params: TermWriteParams) -> Result<Empty, RpcError> {
        let bytes = b64_decode(&params.data).map_err(|err| {
            RpcError::new(
                ErrorKind::InvalidParams,
                format!("term.write 的 data 无效：{err}"),
            )
        })?;
        let entry = self.entry_mut(&params.term_id)?;
        entry
            .writer
            .write_all(&bytes)
            .map_err(|err| RpcError::new(ErrorKind::Io, format!("写入终端失败：{err}")))?;
        entry
            .writer
            .flush()
            .map_err(|err| RpcError::new(ErrorKind::Io, format!("写入终端失败：{err}")))?;
        Ok(Empty {})
    }

    /// `term.resize`
    pub fn resize(&mut self, params: TermResizeParams) -> Result<Empty, RpcError> {
        if params.cols == 0 || params.rows == 0 {
            return Err(RpcError::new(
                ErrorKind::InvalidParams,
                "终端尺寸（cols/rows）必须大于 0",
            ));
        }
        let size = PtySize {
            rows: params.rows,
            cols: params.cols,
            pixel_width: 0,
            pixel_height: 0,
        };
        let entry = self.entry_mut(&params.term_id)?;
        entry
            .master
            .resize(size)
            .map_err(|err| RpcError::new(ErrorKind::Io, format!("调整终端尺寸失败：{err}")))?;
        Ok(Empty {})
    }

    /// `term.close`：幂等；返回的 `after` 在响应写出后执行实际 kill。
    pub fn close(&mut self, params: TermCloseParams) -> (Empty, Option<Box<dyn FnOnce() + Send>>) {
        let entry = match self.entries.remove(&params.term_id) {
            Some(entry) => entry,
            None => {
                log_err(&format!("关闭不存在的终端（忽略）：{}", params.term_id));
                return (Empty {}, None);
            }
        };
        let after: Box<dyn FnOnce() + Send> = Box::new(move || {
            let mut entry = entry;
            if let Err(err) = entry.killer.kill() {
                // 进程可能已自行退出（kill 返回超时/已结束），属于尽力而为，不影响清理。
                log_err(&format!("结束终端进程时出现异常（忽略）：{err}"));
            }
            // entry 在这里 drop：关闭 master/writer，reader 线程随后收到 EOF
            // 并等待子进程退出、发出 term/exit。
        });
        (Empty {}, Some(after))
    }

    /// 服务端退出时清理所有终端进程。
    pub fn close_all(&mut self) {
        for (_, mut entry) in self.entries.drain() {
            let _ = entry.killer.kill();
        }
    }

    fn entry_mut(&mut self, term_id: &str) -> Result<&mut TermEntry, RpcError> {
        self.entries.get_mut(term_id).ok_or_else(|| {
            RpcError::new(
                ErrorKind::NotFound,
                format!("终端不存在或已关闭：{term_id}"),
            )
        })
    }
}

impl Drop for Terminals {
    fn drop(&mut self) {
        // 防御性清理：即使调用方忘了 close_all（或测试中途 panic），也要先杀掉
        // 子进程再关闭伪控制台，否则关闭 ConPTY 可能阻塞
        //（INHERIT_CURSOR 握手未完成时尤其明显）。
        self.close_all();
    }
}

/// 终端 I/O 线程：输出 → `term/data`，EOF → `term/exit`。
fn term_io_loop(
    term_id: String,
    mut reader: Box<dyn Read + Send>,
    mut child: Box<dyn Child + Send + Sync>,
    output: Output,
) {
    let mut buffer = [0u8; 16 * 1024];
    #[cfg(windows)]
    let mut pacer = remote_proto::ConsolePacer::default();
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                let notification = Notification::term_data(&term_id, b64_encode(&buffer[..read]));
                output.send(&notification);
                #[cfg(windows)]
                pacer.after_read(read);
            }
            Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(err) => {
                log_err(&format!("终端 {term_id} 读取结束：{err}"));
                break;
            }
        }
    }

    let code = match child.wait() {
        Ok(status) => status.exit_code() as i32,
        Err(err) => {
            log_err(&format!("等待终端 {term_id} 退出失败：{err}"));
            -1
        }
    };
    output.send(&Notification::term_exit(&term_id, code));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    use remote_proto::{
        decode_message, Message, TermDataParams, TermExitParams, NOTIFICATION_TERM_DATA,
    };

    use crate::wire::{OutMsg, Output};

    fn test_output() -> (Output, mpsc::Receiver<OutMsg>) {
        let (tx, rx) = mpsc::sync_channel(32);
        (Output::new(tx), rx)
    }

    #[cfg(windows)]
    fn test_shell() -> String {
        "cmd.exe".to_string()
    }

    #[cfg(unix)]
    fn test_shell() -> String {
        "/bin/sh".to_string()
    }

    #[test]
    fn default_shell_matches_platform() {
        let spec = default_shell();
        #[cfg(windows)]
        {
            assert_eq!(spec.program, "powershell.exe");
            assert_eq!(spec.args, vec!["-NoLogo".to_string()]);
        }
        #[cfg(unix)]
        {
            assert!(
                Path::new(&spec.program).is_file(),
                "默认 shell 应存在：{}",
                spec.program
            );
        }
        assert!(!spec.program.trim().is_empty(), "默认 shell 程序名不应为空");
    }

    #[test]
    fn explicit_shell_is_split_into_program_and_args() {
        let spec = parse_shell("bash -l -i").expect("解析 shell");
        assert_eq!(spec.program, "bash");
        assert_eq!(spec.args, vec!["-l".to_string(), "-i".to_string()]);
        assert!(parse_shell("   ").is_err(), "空 shell 应报错");
    }

    /// 模拟终端对 ConPTY `ESC[6n`（光标位置查询）的回应。
    ///
    /// portable-pty 用 `PSUEDOCONSOLE_INHERIT_CURSOR` 创建 ConPTY，启动时 conhost
    /// 会向"终端"发 ESC[6n 并等待 ESC[row;colR 回应，否则 shell 不会真正开始输出。
    /// 真实客户端是 xterm.js（其 deviceStatus 会自动回应），测试里手工回应一次。
    fn reply_cursor_query(
        terminals: &mut Terminals,
        rx: &mpsc::Receiver<OutMsg>,
        term_id: &str,
    ) -> String {
        let mut collected = String::new();
        let deadline = Instant::now() + Duration::from_secs(20);
        while Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(OutMsg::Line(line)) => {
                    let message = decode_message(line.trim()).expect("解析终端通知");
                    if let Message::Notification(notification) = message {
                        if notification.method == NOTIFICATION_TERM_DATA {
                            let params: TermDataParams =
                                notification.params_as().expect("term/data 参数");
                            if params.term_id == term_id {
                                collected.push_str(&String::from_utf8_lossy(
                                    &b64_decode(&params.data).expect("解码输出"),
                                ));
                                if collected.contains("\u{1b}[6n") {
                                    terminals
                                        .write(TermWriteParams {
                                            term_id: term_id.to_string(),
                                            data: b64_encode(b"\x1b[1;1R"),
                                        })
                                        .expect("回复光标位置");
                                    return collected;
                                }
                            }
                        }
                    }
                }
                Ok(OutMsg::Shutdown) => break,
                Err(_) => {}
            }
        }
        collected
    }

    #[test]
    fn open_write_resize_close_echoes_through_pty() {
        let marker = "digwriter-term-marker";
        let mut terminals = Terminals::new();
        let (output, rx) = test_output();
        let (opened, after) = terminals
            .open(
                TermOpenParams {
                    cols: 80,
                    rows: 24,
                    shell: Some(test_shell()),
                },
                output,
            )
            .expect("打开终端");
        assert_eq!(terminals.count(), 1);
        after();
        let term_id = opened.term_id.clone();

        let handshake = reply_cursor_query(&mut terminals, &rx, &term_id);
        assert!(
            handshake.contains("\u{1b}[6n"),
            "ConPTY 应发出 ESC[6n 光标请求：{handshake:?}"
        );

        // 覆盖 term.resize 路径。
        terminals
            .resize(TermResizeParams {
                term_id: term_id.clone(),
                cols: 100,
                rows: 30,
            })
            .expect("调整终端尺寸");

        terminals
            .write(TermWriteParams {
                term_id: term_id.clone(),
                data: b64_encode(format!("echo {marker}\r\n").as_bytes()),
            })
            .expect("写入终端");

        let mut collected = String::new();
        let mut cursor_replies = 0usize;
        let mut exit_code: Option<i32> = None;
        let deadline = Instant::now() + Duration::from_secs(25);
        while Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(250)) {
                Ok(OutMsg::Line(line)) => {
                    let message = decode_message(line.trim()).expect("解析终端通知");
                    if let Message::Notification(notification) = message {
                        match notification.method.as_str() {
                            NOTIFICATION_TERM_DATA => {
                                let params: TermDataParams =
                                    notification.params_as().expect("term/data 参数");
                                assert_eq!(params.term_id, term_id, "termId 应一致");
                                collected.push_str(&String::from_utf8_lossy(
                                    &b64_decode(&params.data).expect("解码输出"),
                                ));
                                // resize 后 ConPTY 可能再发一次光标查询，同样回应。
                                while collected.matches("\u{1b}[6n").count() > cursor_replies {
                                    terminals
                                        .write(TermWriteParams {
                                            term_id: term_id.clone(),
                                            data: b64_encode(b"\x1b[1;1R"),
                                        })
                                        .expect("回复光标位置");
                                    cursor_replies += 1;
                                }
                            }
                            remote_proto::NOTIFICATION_TERM_EXIT => {
                                let params: TermExitParams =
                                    notification.params_as().expect("term/exit 参数");
                                exit_code = Some(params.code);
                                break;
                            }
                            _ => {}
                        }
                    }
                }
                Ok(OutMsg::Shutdown) => break,
                Err(_) => {
                    if collected.contains(marker) {
                        break;
                    }
                }
            }
        }
        assert!(
            collected.contains(marker),
            "PTY 输出应包含命令回显：{collected:?}"
        );

        // 关闭（响应后 kill），随后应收到 term/exit。
        let (_, close_after) = terminals.close(TermCloseParams {
            term_id: term_id.clone(),
        });
        if let Some(close_after) = close_after {
            close_after();
        }
        assert_eq!(terminals.count(), 0);
        if exit_code.is_none() {
            let deadline = Instant::now() + Duration::from_secs(15);
            while Instant::now() < deadline {
                match rx.recv_timeout(Duration::from_millis(250)) {
                    Ok(OutMsg::Line(line)) => {
                        let message = decode_message(line.trim()).expect("解析退出通知");
                        if let Message::Notification(notification) = message {
                            if notification.method == remote_proto::NOTIFICATION_TERM_EXIT {
                                let params: TermExitParams =
                                    notification.params_as().expect("term/exit 参数");
                                exit_code = Some(params.code);
                                break;
                            }
                        }
                    }
                    Ok(OutMsg::Shutdown) => break,
                    Err(_) => {}
                }
            }
        }
        assert!(exit_code.is_some(), "关闭后应收到 term/exit 通知");

        // close 幂等。
        let (_, second) = terminals.close(TermCloseParams { term_id });
        assert!(second.is_none());
    }

    #[test]
    fn operations_on_unknown_terminal_report_not_found() {
        let mut terminals = Terminals::new();
        let err = terminals
            .write(TermWriteParams {
                term_id: "t99".to_string(),
                data: b64_encode(b"x"),
            })
            .expect_err("未知终端写入应失败");
        assert_eq!(err.code, -32000);
        assert_eq!(err.kind(), ErrorKind::NotFound);

        let err = terminals
            .resize(TermResizeParams {
                term_id: "t99".to_string(),
                cols: 80,
                rows: 24,
            })
            .expect_err("未知终端 resize 应失败");
        assert_eq!(err.kind(), ErrorKind::NotFound);

        let (_, after) = terminals.close(TermCloseParams {
            term_id: "t99".to_string(),
        });
        assert!(after.is_none(), "关闭不存在的终端应幂等");
    }

    #[test]
    fn zero_size_is_rejected() {
        let mut terminals = Terminals::new();
        let (output, _rx) = test_output();
        match terminals.open(
            TermOpenParams {
                cols: 0,
                rows: 24,
                shell: Some(test_shell()),
            },
            output,
        ) {
            Ok(_) => panic!("0 列应失败"),
            Err(err) => assert_eq!(err.code, -32602),
        }
    }

    #[cfg(unix)]
    #[test]
    fn display_number_parses_local_and_remote_forms() {
        assert_eq!(local_display_number(":10"), Some(10));
        assert_eq!(local_display_number(":10.0"), Some(10));
        assert_eq!(local_display_number("localhost:10.0"), Some(10));
        assert_eq!(local_display_number("unix:12.0"), Some(12));
        assert_eq!(local_display_number("192.168.1.5:0.0"), None);
        assert_eq!(local_display_number(""), None);
    }

    #[cfg(unix)]
    #[test]
    fn stale_local_display_is_not_usable_but_forwarded_is() {
        /* 云桌面常见：DISPLAY=:0 但没有 :0 的 X Server，必须落回 sshd 的 X10。 */
        assert!(!current_display_usable(":0", &[10]));
        assert!(current_display_usable(":10.0", &[10]));
        assert!(current_display_usable("localhost:10.0", &[10]));
        /* 外部主机的 DISPLAY 是用户自己的配置，不能被覆盖。 */
        assert!(current_display_usable("192.168.1.5:0.0", &[10]));
        assert!(!current_display_usable("", &[10]));
    }
}
