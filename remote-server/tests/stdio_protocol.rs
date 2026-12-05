//! 端到端验收：真正 spawn `techwriter-server --stdio`，通过其 stdin/stdout 走完整协议。
//!
//! 覆盖：
//! * 首行 hello（protocol=1、version、platform、arch、home）；
//! * stdout 只出现协议行（每行都按 JSON-RPC 解析）；
//! * `server/info`、`fs.mkdir/write/read/stat/list/rename/remove`；
//! * `fs.write` 冲突检测与 `force` 覆盖；
//! * `exec` 退出码/stdout/截断；
//! * `term.open/write/resize/close` 回显与 `term/data`、`term/exit` 通知；
//! * 错误码（-32600/-32601/-32602/-32000）与 8 MiB 读上限、路径安全。

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

const WAIT: Duration = Duration::from_secs(30);

struct Server {
    child: Child,
    stdin: Option<std::process::ChildStdin>,
    lines: Receiver<String>,
    pending: Vec<Value>,
    next_id: u64,
}

impl Server {
    fn start() -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_techwriter-server"))
            .arg("--stdio")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("启动 techwriter-server");
        let stdin = child.stdin.take().expect("server stdin");
        let stdout = child.stdout.take().expect("server stdout");
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) => break,
                    Ok(_) => {
                        if tx.send(line).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });
        Self {
            child,
            stdin: Some(stdin),
            lines: rx,
            pending: Vec::new(),
            next_id: 0,
        }
    }

    fn parse_line(line: &str) -> Value {
        let trimmed = line.trim();
        assert!(
            !trimmed.is_empty(),
            "server 不应向 stdout 写空行（stdout 只能有协议行）"
        );
        let value: Value = serde_json::from_str(trimmed).unwrap_or_else(|err| {
            panic!("stdout 只能输出协议 JSON 行：{err}；实际输出 {trimmed:?}")
        });
        assert_eq!(
            value["jsonrpc"], "2.0",
            "每行都必须是 jsonrpc=2.0 的协议消息：{value}"
        );
        value
    }

    fn next_from_channel(&mut self, deadline: Instant) -> Option<Value> {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return None;
        }
        match self.lines.recv_timeout(remaining) {
            Ok(line) => Some(Self::parse_line(&line)),
            Err(_) => None,
        }
    }

    fn next_value_until(&mut self, deadline: Instant) -> Option<Value> {
        if let Some(value) = self.pending.pop() {
            return Some(value);
        }
        self.next_from_channel(deadline)
    }

    fn next_value(&mut self) -> Value {
        self.next_value_until(Instant::now() + WAIT)
            .expect("等待 server 输出超时")
    }

    fn read_hello(&mut self) -> Value {
        let hello = self.next_value();
        assert_eq!(hello["method"], "server/hello", "首行必须是 hello：{hello}");
        assert!(hello.get("id").is_none(), "hello 是通知，不应有 id：{hello}");
        hello
    }

    fn send(&mut self, method: &str, params: Value) -> String {
        self.next_id += 1;
        let id = self.next_id.to_string();
        let line = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        let stdin = self.stdin.as_mut().expect("stdin 仍打开");
        writeln!(stdin, "{line}").expect("写请求");
        stdin.flush().expect("flush 请求");
        id
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.send(method, params);
        let deadline = Instant::now() + WAIT;
        loop {
            let value = self
                .next_from_channel(deadline)
                .unwrap_or_else(|| panic!("等待 {method} 响应超时"));
            if value.get("method").is_some() {
                // 通知：先存起来，测试后续可以断言。
                self.pending.push(value);
                continue;
            }
            if value["id"] == json!(id) {
                assert!(
                    value.get("result").is_some(),
                    "预期成功响应，实际错误：{value}"
                );
                return value["result"].clone();
            }
            panic!("收到不匹配的响应：{value}");
        }
    }

    fn request_error(&mut self, method: &str, params: Value) -> Value {
        let id = self.send(method, params);
        let deadline = Instant::now() + WAIT;
        loop {
            let value = self
                .next_from_channel(deadline)
                .unwrap_or_else(|| panic!("等待 {method} 错误响应超时"));
            if value.get("method").is_some() {
                self.pending.push(value);
                continue;
            }
            if value["id"] == json!(id) {
                assert!(
                    value.get("error").is_some(),
                    "预期错误响应，实际成功：{value}"
                );
                return value["error"].clone();
            }
            panic!("收到不匹配的响应：{value}");
        }
    }

    fn send_raw(&mut self, raw: &str) {
        let stdin = self.stdin.as_mut().expect("stdin 仍打开");
        stdin.write_all(raw.as_bytes()).expect("写裸数据");
        stdin.flush().expect("flush 裸数据");
    }

    /// 处理 ConPTY 光标位置握手：portable-pty 以 `PSUEDOCONSOLE_INHERIT_CURSOR`
    /// 创建伪控制台，conhost 启动时会向"终端"发 ESC[6n 并等待 ESC[row;colR，
    /// 否则 shell 不会真正开始执行。真实客户端是 xterm.js（其 deviceStatus 会
    /// 自动回应）；这里模拟终端回应一次，返回握手期间收到的输出。
    fn pump_term_handshake(&mut self, term_id: &str, timeout: Duration) -> String {
        let deadline = Instant::now() + timeout;
        let mut collected = String::new();
        while Instant::now() < deadline {
            let value = match self.next_value_until(deadline) {
                Some(value) => value,
                None => break,
            };
            if value["method"] == "term/data" && value["params"]["termId"] == term_id {
                let bytes = unb64(value["params"]["data"].as_str().expect("term/data.data"));
                collected.push_str(&String::from_utf8_lossy(&bytes));
                if collected.contains("\u{1b}[6n") {
                    self.request(
                        "term.write",
                        json!({ "termId": term_id, "data": b64("\u{1b}[1;1R") }),
                    );
                    return collected;
                }
            }
        }
        collected
    }

    fn shutdown(mut self) {
        drop(self.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => {}
                Err(_) => return,
            }
            if Instant::now() > deadline {
                let _ = self.child.kill();
                let _ = self.child.wait();
                panic!("stdin 关闭后 server 未在 15s 内退出");
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn b64(bytes: impl AsRef<[u8]>) -> String {
    remote_proto::b64_encode(bytes.as_ref())
}

fn unb64(text: &str) -> Vec<u8> {
    remote_proto::b64_decode(text).expect("base64 解码")
}

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "techwriter-server-e2e-{tag}-{}-{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("创建测试临时目录");
    dir
}

fn path_string(path: &std::path::Path) -> String {
    path.to_string_lossy().to_string()
}

#[test]
fn stdio_serves_protocol_v1_end_to_end() {
    let mut server = Server::start();

    // ---- hello ----
    let hello = server.read_hello();
    assert_eq!(hello["params"]["protocol"], 1, "hello.protocol 必须为 1");
    assert_eq!(
        hello["params"]["version"],
        env!("CARGO_PKG_VERSION"),
        "hello.version 应等于 server 版本"
    );
    let expected_platform = if cfg!(windows) { "windows" } else { "linux" };
    assert_eq!(hello["params"]["platform"], expected_platform);
    assert!(
        hello["params"]["arch"].as_str().unwrap_or("").len() >= 3,
        "hello.arch 应非空：{hello}"
    );
    assert!(hello["params"].get("home").is_some(), "hello.home 应存在");

    // ---- server/info ----
    let info = server.request("server/info", json!({}));
    assert_eq!(info["protocol"], 1);
    assert_eq!(info["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(info["platform"], expected_platform);

    // ---- fs.* 全链路 ----
    let dir = temp_dir("fs");
    let sub = dir.join("sub");
    let created = server.request("fs.mkdir", json!({ "path": path_string(&sub) }));
    assert_eq!(created, json!({}), "fs.mkdir 结果应为 {{}}");

    let content = "hello 世界\nline2\n";
    let file = dir.join("note.md");
    let written = server.request(
        "fs.write",
        json!({ "path": path_string(&file), "content": b64(content) }),
    );
    assert_eq!(written["conflict"], false);
    assert_eq!(written["size"], content.len() as u64);
    let base_mtime = written["mtime"].as_u64().expect("mtime 是整数");
    let base_size = written["size"].as_u64().expect("size 是整数");

    let read = server.request("fs.read", json!({ "path": path_string(&file) }));
    assert_eq!(read["size"], content.len() as u64);
    assert!(read["mtime"].as_u64().unwrap_or(0) > 0, "mtime 应为 Unix 秒");
    assert_eq!(
        String::from_utf8(unb64(read["content"].as_str().expect("content 字符串"))).unwrap(),
        content
    );

    let stat = server.request("fs.stat", json!({ "path": path_string(&file) }));
    assert_eq!(stat["isDir"], false);
    assert_eq!(stat["size"], content.len() as u64);
    assert_eq!(stat["path"], path_string(&file));

    let listed = server.request("fs.list", json!({ "path": path_string(&dir) }));
    let entries = listed.as_array().expect("fs.list 结果应为数组");
    assert_eq!(entries.len(), 2, "应列出 sub 与 note.md：{listed}");
    assert_eq!(entries[0]["isDir"], true, "目录应排在前面：{listed}");
    assert_eq!(entries[0]["name"], "sub");
    assert_eq!(entries[1]["name"], "note.md");
    assert!(entries[0]["path"].as_str().unwrap().ends_with(&path_string(&sub)));

    // ---- 冲突检测：远端被外部修改 ----
    std::fs::write(&file, "changed externally!!!").expect("外部修改");
    let conflict = server.request(
        "fs.write",
        json!({
            "path": path_string(&file),
            "content": b64("mine"),
            "baseMtime": base_mtime,
            "baseSize": base_size,
        }),
    );
    assert_eq!(conflict["conflict"], true, "应检测到冲突：{conflict}");
    assert_eq!(
        std::fs::read_to_string(&file).expect("读远端文件"),
        "changed externally!!!",
        "冲突时不得写盘"
    );

    // ---- force 覆盖 ----
    let forced = server.request(
        "fs.write",
        json!({
            "path": path_string(&file),
            "content": b64("mine"),
            "baseMtime": base_mtime,
            "baseSize": base_size,
            "force": true,
        }),
    );
    assert_eq!(forced["conflict"], false);
    assert_eq!(std::fs::read_to_string(&file).expect("读远端文件"), "mine");

    // ---- rename / remove ----
    let renamed = sub.join("b.md");
    let renamed_result = server.request(
        "fs.rename",
        json!({ "from": path_string(&file), "to": path_string(&renamed) }),
    );
    assert_eq!(renamed_result, json!({}));
    assert!(!file.exists() && renamed.exists());
    let removed = server.request(
        "fs.remove",
        json!({ "path": path_string(&sub), "recursive": true }),
    );
    assert_eq!(removed, json!({}));
    assert!(!sub.exists());

    // ---- exec ----
    let exec = server.request("exec", json!({ "command": "echo stdio-exec" }));
    assert_eq!(exec["code"], 0, "exit code 应为 0：{exec}");
    assert!(
        exec["stdout"].as_str().unwrap_or("").contains("stdio-exec"),
        "stdout 应包含回显：{exec}"
    );
    assert_eq!(exec["truncated"], false);

    #[cfg(windows)]
    let long_output = "for /L %i in (1,1,200) do @echo 0123456789";
    #[cfg(unix)]
    let long_output = "i=0; while [ $i -lt 200 ]; do echo 0123456789; i=$((i+1)); done";
    let truncated = server.request(
        "exec",
        json!({ "command": long_output, "maxBytes": 32 }),
    );
    assert_eq!(truncated["truncated"], true, "长输出应截断：{truncated}");
    assert!(
        truncated["stdout"].as_str().unwrap_or("").len() <= 32,
        "截断后 stdout 不应超过 32 字节：{truncated}"
    );

    // ---- 错误码 ----
    let unknown = server.request_error("fs.not-a-method", json!({}));
    assert_eq!(unknown["code"], -32601);
    assert_eq!(unknown["data"]["kind"], "method_not_found");

    let empty_path = server.request_error("fs.stat", json!({ "path": "" }));
    assert_eq!(empty_path["code"], -32602);
    assert_eq!(empty_path["data"]["kind"], "invalid_params");

    let nul_path = server.request_error("fs.stat", json!({ "path": "C:/tmp/a\u{0}b" }));
    assert_eq!(nul_path["code"], -32602, "含 NUL 的路径应被拒绝：{nul_path}");

    let missing = server.request_error(
        "fs.read",
        json!({ "path": path_string(&dir.join("missing.md")) }),
    );
    assert_eq!(missing["code"], -32000);
    assert_eq!(missing["data"]["kind"], "not_found");

    // ---- 8 MiB 读上限 ----
    let big = dir.join("big.bin");
    std::fs::write(&big, vec![b'x'; remote_proto::MAX_READ_BYTES as usize + 1]).expect("写大文件");
    let too_large = server.request_error("fs.read", json!({ "path": path_string(&big) }));
    assert_eq!(too_large["code"], -32000);
    assert_eq!(too_large["data"]["kind"], "too_large");

    // ---- 非法 JSON 行 → id=null 的 -32600 ----
    server.send_raw("this is not json\n");
    let mut parse_error = None;
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline {
        let value = match server.next_value_until(deadline) {
            Some(value) => value,
            None => break,
        };
        if value.get("method").is_none() && value.get("error").is_some() {
            parse_error = Some(value);
            break;
        }
    }
    let parse_error = parse_error.expect("应收到解析错误响应");
    assert_eq!(parse_error["error"]["code"], -32600);
    assert_eq!(parse_error["id"], Value::Null);
    assert_eq!(parse_error["error"]["data"]["kind"], "invalid_request");

    let _ = std::fs::remove_dir_all(&dir);
    server.shutdown();
}

#[test]
fn term_lifecycle_echoes_and_exits() {
    let mut server = Server::start();
    server.read_hello();

    #[cfg(windows)]
    let explicit_shell = "cmd.exe";
    #[cfg(unix)]
    let explicit_shell = "/bin/sh";

    let opened = server.request(
        "term.open",
        json!({ "cols": 80, "rows": 24, "shell": explicit_shell }),
    );
    let term_id = opened["termId"]
        .as_str()
        .unwrap_or_else(|| panic!("term.open 应返回 termId：{opened}"))
        .to_string();

    let handshake = server.pump_term_handshake(&term_id, WAIT);
    assert!(
        handshake.contains("\u{1b}[6n"),
        "ConPTY 应发出 ESC[6n 光标请求：{handshake:?}"
    );

    // 默认 shell（Windows powershell.exe / Unix $SHELL）也应能打开并完成握手后关闭。
    let default_open = server.request("term.open", json!({ "cols": 80, "rows": 24 }));
    let default_id = default_open["termId"]
        .as_str()
        .expect("默认 shell termId")
        .to_string();
    let default_handshake = server.pump_term_handshake(&default_id, WAIT);
    assert!(
        default_handshake.contains("\u{1b}[6n"),
        "默认 shell 也应完成 ConPTY 光标握手：{default_handshake:?}"
    );
    let default_closed = server.request("term.close", json!({ "termId": default_id }));
    assert_eq!(default_closed, json!({}));

    let resized = server.request(
        "term.resize",
        json!({ "termId": term_id, "cols": 100, "rows": 30 }),
    );
    assert_eq!(resized, json!({}));

    let marker = "techwriter-e2e-term";
    let written = server.request(
        "term.write",
        json!({ "termId": term_id, "data": b64(format!("echo {marker}\r\n")) }),
    );
    assert_eq!(written, json!({}));

    let mut collected = String::new();
    let mut cursor_replies = 0usize;
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline {
        let value = match server.next_value_until(deadline) {
            Some(value) => value,
            None => break,
        };
        if value["method"] == "term/data" && value["params"]["termId"] == term_id {
            let bytes = unb64(value["params"]["data"].as_str().expect("term/data.data"));
            collected.push_str(&String::from_utf8_lossy(&bytes));
            // resize 后 ConPTY 可能再发一次光标查询，同样回应，避免 shell 卡住。
            while collected.matches("\u{1b}[6n").count() > cursor_replies {
                server.request(
                    "term.write",
                    json!({ "termId": term_id, "data": b64("\u{1b}[1;1R") }),
                );
                cursor_replies += 1;
            }
            if collected.contains(marker) {
                break;
            }
        }
    }
    assert!(
        collected.contains(marker),
        "PTY 回显应包含 {marker}：{collected:?}"
    );

    let closed = server.request("term.close", json!({ "termId": term_id }));
    assert_eq!(closed, json!({}));

    let mut exit_code = None;
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline {
        let value = match server.next_value_until(deadline) {
            Some(value) => value,
            None => break,
        };
        if value["method"] == "term/exit" && value["params"]["termId"] == term_id {
            exit_code = value["params"]["code"].as_i64();
            break;
        }
    }
    assert!(exit_code.is_some(), "关闭后应收到 term/exit 通知");

    // 关闭不存在的终端应幂等（仍返回 {}）。
    let again = server.request("term.close", json!({ "termId": term_id }));
    assert_eq!(again, json!({}));

    server.shutdown();
}

#[test]
fn version_flag_reports_protocol() {
    let output = Command::new(env!("CARGO_BIN_EXE_techwriter-server"))
        .arg("--version")
        .output()
        .expect("运行 --version");
    assert!(output.status.success(), "--version 应成功退出");
    let text = String::from_utf8_lossy(&output.stdout);
    assert!(
        text.contains(env!("CARGO_PKG_VERSION")),
        "版本号不对：{text}"
    );
    assert!(text.contains("protocol 1"), "应报告 protocol 1：{text}");
    assert!(
        output.stderr.is_empty(),
        "--version 不应写 stderr：{:?}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn unknown_argument_is_rejected() {
    let output = Command::new(env!("CARGO_BIN_EXE_techwriter-server"))
        .arg("--bogus")
        .output()
        .expect("运行未知参数");
    assert_eq!(output.status.code(), Some(2), "未知参数应以退出码 2 结束");
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.contains("未知参数"), "stderr 应说明原因：{stderr}");
}
