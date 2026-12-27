//! stdio 传输层：读 stdin 的 NDJSON 请求、写 stdout 的 NDJSON 响应/通知。
//!
//! * stdout 只允许协议行；日志统一 `eprintln!` 到 stderr。
//! * 所有出站消息经一个写出线程串行化（主线程响应 + 终端线程通知），
//!   保证行不交错。
//! * 退出时先清理终端进程，再发 `Shutdown` 哨兵让写出线程 flush 并结束。

use std::io::Write;
use std::sync::mpsc::{self, SyncSender};

use remote_proto::{
    encode_hello, read_message, ErrorKind, ErrorResponse, HelloParams, Message, Request, RequestId,
    Response, RpcError,
};
use serde::Serialize;

use crate::dispatch::{self, ServerState};

/// 打印到 stderr 的日志（stdout 是协议通道，绝不能污染）。
pub fn log_err(message: &str) {
    eprintln!("[digwriter-server] {message}");
}

/// 出站消息通道的载荷。
pub(crate) enum OutMsg {
    Line(String),
    Shutdown,
}

/// 出站句柄（可克隆，终端线程各持一份）。
#[derive(Clone)]
pub struct Output {
    tx: SyncSender<OutMsg>,
}

impl Output {
    pub(crate) fn new(tx: SyncSender<OutMsg>) -> Self {
        Self { tx }
    }

    /// 直接发送一行已编码的 NDJSON。
    pub(crate) fn send_line(&self, line: String) {
        if self.tx.send(OutMsg::Line(line)).is_err() {
            log_err("stdout 写出通道已关闭，丢弃一条输出");
        }
    }

    /// 编码并发送任意协议消息。
    pub fn send<T: Serialize + ?Sized>(&self, message: &T) {
        match remote_proto::encode_line(message) {
            Ok(line) => self.send_line(line),
            Err(err) => log_err(&format!("编码出站消息失败：{err}")),
        }
    }

    /// 发送成功响应。
    pub fn respond<T: Serialize>(&self, id: &RequestId, result: &T) {
        match Response::ok(id.clone(), result) {
            Ok(response) => self.send(&response),
            Err(err) => {
                log_err(&format!("序列化响应失败：{err}"));
                self.error(
                    id,
                    RpcError::new(ErrorKind::Internal, "服务端序列化响应失败"),
                );
            }
        }
    }

    /// 发送错误响应。
    pub fn error(&self, id: &RequestId, error: RpcError) {
        self.send(&ErrorResponse::new(id.clone(), error));
    }
}

fn stdout_writer(rx: mpsc::Receiver<OutMsg>) {
    let stdout = std::io::stdout();
    let mut writer = stdout.lock();
    while let Ok(message) = rx.recv() {
        match message {
            OutMsg::Line(line) => {
                if let Err(err) = writer
                    .write_all(line.as_bytes())
                    .and_then(|()| writer.flush())
                {
                    log_err(&format!("写 stdout 失败，停止输出：{err}"));
                    break;
                }
            }
            OutMsg::Shutdown => {
                let _ = writer.flush();
                break;
            }
        }
    }
}

/// `digwriter-server --stdio` 的主循环；返回进程退出码。
pub fn run_stdio() -> i32 {
    // Blocking the dedicated PTY reader propagates pressure to the console
    // when SSH stalls. Keep FIFO ordering of data, exit and command replies.
    let (tx, rx) = mpsc::sync_channel(32);
    let writer = match std::thread::Builder::new()
        .name("stdout-writer".to_string())
        .spawn(move || stdout_writer(rx))
    {
        Ok(handle) => handle,
        Err(err) => {
            log_err(&format!("无法启动 stdout 写出线程：{err}"));
            return 1;
        }
    };

    let output = Output::new(tx.clone());
    let hello = HelloParams::current(env!("CARGO_PKG_VERSION"), crate::home_dir_string());
    match encode_hello(&hello) {
        Ok(line) => output.send_line(line),
        Err(err) => log_err(&format!("编码 hello 失败：{err}")),
    }
    log_err(&format!(
        "server v{} 已启动（protocol {}，{} {}，home={}）",
        hello.version, hello.protocol, hello.platform, hello.arch, hello.home
    ));

    let mut state = ServerState::new();
    let mut devices:Option<crate::devices::Service>=None;
    let mut waves:Option<crate::waves::Service>=None;
    let stdin = std::io::stdin();
    let mut reader = std::io::BufReader::new(stdin.lock());

    loop {
        match read_message(&mut reader) {
            Ok(Some(Message::Request(request))) if request.method==remote_proto::METHOD_DEVICE=>{
                if devices.is_none(){
                    match crate::devices::Service::start(){
                        Ok(service)=>devices=Some(service),
                        Err(e)=>{output.error(&request.id,RpcError::internal(e));continue;}
                    }
                }
                devices.as_ref().unwrap().submit(request,output.clone());
            }
            Ok(Some(Message::Request(request))) if request.method==remote_proto::METHOD_TRACE=>{
                if waves.is_none(){
                    match crate::waves::Service::start(){
                        Ok(service)=>waves=Some(service),
                        Err(e)=>{output.error(&request.id,RpcError::internal(e));continue;}
                    }
                }
                waves.as_mut().unwrap().submit(request,output.clone());
            }
            Ok(Some(Message::Request(request))) => {
                handle_request(&request, &mut state, &output);
            }
            Ok(Some(Message::Notification(notification))) => {
                log_err(&format!("忽略客户端通知：{}", notification.method));
            }
            Ok(Some(other)) => {
                log_err(&format!("忽略非请求客户端消息：{other:?}"));
            }
            Ok(None) => {
                log_err("stdin 已关闭，退出");
                break;
            }
            Err(err) => {
                use remote_proto::CodecError;
                match &err {
                    CodecError::Io(_) | CodecError::LineTooLong { .. } => {
                        log_err(&format!("读取失败，退出：{err}"));
                        break;
                    }
                    CodecError::InvalidJson(_) | CodecError::InvalidMessage(_) => {
                        log_err(&format!("无法解析的请求行：{err}"));
                        output.error(
                            &RequestId::Null,
                            RpcError::invalid_request(format!("无法解析请求：{err}")),
                        );
                    }
                }
            }
        }
    }

    drop(devices);
    drop(waves);
    state.terminals.close_all();
    let _ = tx.send(OutMsg::Shutdown);
    drop(output);
    drop(tx);
    let _ = writer.join();
    0
}

fn handle_request(request: &Request, state: &mut ServerState, output: &Output) {
    let id = request.id.clone();
    let method = request.method.clone();
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        dispatch::dispatch(request, state, output)
    }));

    match outcome {
        Ok(outcome) => {
            output.send(&outcome.response);
            if let Some(after) = outcome.after {
                after();
            }
        }
        Err(_) => {
            log_err(&format!("处理 {method} 时发生内部错误"));
            output.error(&id, RpcError::new(ErrorKind::Internal, "服务端内部错误"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocked_consumer_backpressures_the_next_frame_without_loss() {
        use std::time::Duration;
        let (tx, rx) = mpsc::sync_channel(1);
        let output = Output::new(tx);
        output.send_line("first".into());
        let (completed, received) = mpsc::sync_channel(1);
        let worker = std::thread::spawn(move || {
            output.send_line("second".into());
            completed.send(()).unwrap();
        });
        assert!(received.recv_timeout(Duration::from_millis(20)).is_err());
        assert!(matches!(rx.recv(), Ok(OutMsg::Line(line)) if line == "first"));
        received.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(matches!(rx.recv(), Ok(OutMsg::Line(line)) if line == "second"));
        worker.join().unwrap();
    }

    #[test]
    fn output_sends_lines_to_channel() {
        let (tx, rx) = mpsc::sync_channel(32);
        let output = Output::new(tx);
        output.respond(&RequestId::from("1"), &remote_proto::Empty {});
        match rx.recv().expect("收到输出") {
            OutMsg::Line(line) => {
                let message = remote_proto::decode_message(line.trim()).expect("解析响应");
                assert!(matches!(message, Message::Response(_)));
            }
            OutMsg::Shutdown => panic!("不应收到 Shutdown"),
        }
    }

    #[test]
    fn error_response_has_kind() {
        let (tx, rx) = mpsc::sync_channel(32);
        let output = Output::new(tx);
        output.error(&RequestId::Null, RpcError::method_not_found("未知方法"));
        match rx.recv().expect("收到输出") {
            OutMsg::Line(line) => {
                let value: serde_json::Value =
                    serde_json::from_str(line.trim()).expect("错误响应是 JSON");
                assert_eq!(value["id"], serde_json::Value::Null);
                assert_eq!(value["error"]["code"], -32601);
                assert_eq!(value["error"]["data"]["kind"], "method_not_found");
            }
            OutMsg::Shutdown => panic!("不应收到 Shutdown"),
        }
    }
}
