//! 方法分发：把 [`Request`] 路由到 `fs.*` / `exec` / `term.*` 实现，并组装响应。
//!
//! 终端类的 `term.open` / `term.close` 会返回一个 "after" 动作：主循环先写出
//! 响应，再执行该动作（启动 reader 线程 / kill 子进程），保证事件顺序。

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

use remote_proto::{
    ErrorResponse, ErrorKind, Message, Request, RequestId, Response, RpcError, ServerInfo,
    TermCloseParams, TermOpenParams, METHOD_EXEC, METHOD_FS_LIST, METHOD_FS_MKDIR,
    METHOD_FS_READ, METHOD_FS_REMOVE, METHOD_FS_RENAME, METHOD_FS_STAT, METHOD_FS_WRITE,
    METHOD_SERVER_INFO, METHOD_TERM_CLOSE, METHOD_TERM_OPEN, METHOD_TERM_RESIZE,
    METHOD_TERM_WRITE,
};

use crate::term::Terminals;
use crate::wire::Output;
use crate::{exec, fs_ops, home_dir_string};

/// 服务端状态（当前只有终端集合）。
pub struct ServerState {
    pub terminals: Terminals,
}

impl ServerState {
    pub fn new() -> Self {
        Self {
            terminals: Terminals::new(),
        }
    }
}

impl Default for ServerState {
    fn default() -> Self {
        Self::new()
    }
}

/// 一次分发的结果：响应 + （可选的）响应写出后动作。
pub struct Outcome {
    pub response: Message,
    pub after: Option<Box<dyn FnOnce() + Send>>,
}

/// 分发一条请求。
pub fn dispatch(request: &Request, state: &mut ServerState, output: &Output) -> Outcome {
    match request.method.as_str() {
        METHOD_TERM_OPEN => return term_open(request, state, output),
        METHOD_TERM_CLOSE => return term_close(request, state),
        _ => {}
    }

    let result: Result<Value, RpcError> = match request.method.as_str() {
        METHOD_SERVER_INFO => to_value(&ServerInfo::current(home_dir_string())),

        METHOD_FS_STAT => params(request)
            .and_then(fs_ops::stat)
            .and_then(to_value),
        METHOD_FS_LIST => params(request)
            .and_then(fs_ops::list)
            .and_then(to_value),
        METHOD_FS_READ => params(request)
            .and_then(fs_ops::read)
            .and_then(to_value),
        METHOD_FS_WRITE => params(request)
            .and_then(fs_ops::write)
            .and_then(to_value),
        METHOD_FS_MKDIR => params(request)
            .and_then(fs_ops::mkdir)
            .and_then(to_value),
        METHOD_FS_RENAME => params(request)
            .and_then(fs_ops::rename)
            .and_then(to_value),
        METHOD_FS_REMOVE => params(request)
            .and_then(fs_ops::remove)
            .and_then(to_value),

        METHOD_EXEC => params(request).and_then(exec::run).and_then(to_value),

        METHOD_TERM_WRITE => params(request)
            .and_then(|params| state.terminals.write(params))
            .and_then(to_value),
        METHOD_TERM_RESIZE => params(request)
            .and_then(|params| state.terminals.resize(params))
            .and_then(to_value),

        other => Err(RpcError::method_not_found(format!("未知方法：{other}"))),
    };

    match result {
        Ok(value) => match Response::ok(request.id.clone(), value) {
            Ok(response) => Outcome {
                response: Message::Response(response),
                after: None,
            },
            Err(err) => error_outcome(
                request.id.clone(),
                RpcError::internal(format!("序列化结果失败：{err}")),
            ),
        },
        Err(error) => error_outcome(request.id.clone(), error),
    }
}

fn term_open(request: &Request, state: &mut ServerState, output: &Output) -> Outcome {
    let params: TermOpenParams = match params(request) {
        Ok(params) => params,
        Err(error) => return error_outcome(request.id.clone(), error),
    };
    match state.terminals.open(params, output.clone()) {
        Ok((result, after)) => match Response::ok(request.id.clone(), &result) {
            Ok(response) => Outcome {
                response: Message::Response(response),
                after: Some(after),
            },
            Err(err) => error_outcome(
                request.id.clone(),
                RpcError::internal(format!("序列化结果失败：{err}")),
            ),
        },
        Err(error) => error_outcome(request.id.clone(), error),
    }
}

fn term_close(request: &Request, state: &mut ServerState) -> Outcome {
    let params: TermCloseParams = match params(request) {
        Ok(params) => params,
        Err(error) => return error_outcome(request.id.clone(), error),
    };
    let (result, after) = state.terminals.close(params);
    match Response::ok(request.id.clone(), &result) {
        Ok(response) => Outcome {
            response: Message::Response(response),
            after,
        },
        Err(err) => error_outcome(
            request.id.clone(),
            RpcError::internal(format!("序列化结果失败：{err}")),
        ),
    }
}

fn error_outcome(id: RequestId, error: RpcError) -> Outcome {
    Outcome {
        response: Message::Error(ErrorResponse::new(id, error)),
        after: None,
    }
}

fn params<T: DeserializeOwned>(request: &Request) -> Result<T, RpcError> {
    request
        .params_as::<T>()
        .map_err(|err| RpcError::invalid_params(format!("参数无效：{err}")))
}

fn to_value<T: Serialize>(value: T) -> Result<Value, RpcError> {
    serde_json::to_value(value)
        .map_err(|err| RpcError::new(ErrorKind::Internal, format!("序列化结果失败：{err}")))
}

/// 空结果辅助（供其它模块复用）。
pub fn empty() -> remote_proto::Empty {
    remote_proto::Empty {}
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    use remote_proto::{
        b64_encode, FsEntry, FsWriteResult, METHOD_SERVER_HELLO, PROTOCOL_VERSION,
    };

    use crate::wire::OutMsg;

    fn test_output() -> (Output, mpsc::Receiver<OutMsg>) {
        let (tx, rx) = mpsc::sync_channel(32);
        (Output::new(tx), rx)
    }

    fn request(method: &str, params: Value) -> Request {
        Request::new("1", method, params).expect("构造请求")
    }

    fn dispatch_json(method: &str, params: Value) -> Value {
        let mut state = ServerState::new();
        let (output, _rx) = test_output();
        let outcome = dispatch(&request(method, params), &mut state, &output);
        match outcome.response {
            Message::Response(response) => response.result,
            Message::Error(error) => panic!("预期成功，实际错误：{:?}", error.error),
            other => panic!("意外响应：{other:?}"),
        }
    }

    fn dispatch_error(method: &str, params: Value) -> RpcError {
        let mut state = ServerState::new();
        let (output, _rx) = test_output();
        let outcome = dispatch(&request(method, params), &mut state, &output);
        match outcome.response {
            Message::Error(error) => error.error,
            Message::Response(response) => panic!("预期错误，实际成功：{}", response.result),
            other => panic!("意外响应：{other:?}"),
        }
    }

    #[test]
    fn server_info_reports_protocol_and_version() {
        let result = dispatch_json(METHOD_SERVER_INFO, serde_json::json!({}));
        assert_eq!(result["protocol"], PROTOCOL_VERSION);
        assert_eq!(result["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(result["platform"], remote_proto::current_platform());
        assert_eq!(result["arch"], remote_proto::current_arch());
        assert!(result["home"].is_string());
    }

    #[test]
    fn unknown_method_and_bad_params_are_reported() {
        let error = dispatch_error("fs.not-a-method", serde_json::json!({}));
        assert_eq!(error.code, -32601);
        assert_eq!(error.kind(), ErrorKind::MethodNotFound);

        let error = dispatch_error(METHOD_FS_STAT, serde_json::json!({}));
        assert_eq!(error.code, -32602);
        assert_eq!(error.kind(), ErrorKind::InvalidParams);

        let error = dispatch_error(METHOD_FS_STAT, serde_json::json!({"path": ""}));
        assert_eq!(error.code, -32602);
    }

    #[test]
    fn fs_methods_are_routed() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "digwriter-dispatch-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        let path = dir.to_string_lossy().to_string();

        let written = dispatch_json(
            METHOD_FS_WRITE,
            serde_json::json!({"path": dir.join("a.md").to_string_lossy(), "content": b64_encode(b"hi")}),
        );
        let written: FsWriteResult = serde_json::from_value(written).expect("写结果");
        assert!(!written.conflict);

        let listed = dispatch_json(METHOD_FS_LIST, serde_json::json!({"path": path}));
        let entries: Vec<FsEntry> = serde_json::from_value(listed).expect("列表结果");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "a.md");

        let read = dispatch_json(
            METHOD_FS_READ,
            serde_json::json!({"path": dir.join("a.md").to_string_lossy()}),
        );
        assert_eq!(read["size"], 2);

        let stat = dispatch_json(
            METHOD_FS_STAT,
            serde_json::json!({"path": dir.join("a.md").to_string_lossy()}),
        );
        assert_eq!(stat["isDir"], false);

        dispatch_json(
            METHOD_FS_MKDIR,
            serde_json::json!({"path": dir.join("sub").to_string_lossy()}),
        );
        dispatch_json(
            METHOD_FS_RENAME,
            serde_json::json!({
                "from": dir.join("a.md").to_string_lossy(),
                "to": dir.join("sub").join("b.md").to_string_lossy()
            }),
        );
        dispatch_json(
            METHOD_FS_REMOVE,
            serde_json::json!({"path": dir.join("sub").to_string_lossy(), "recursive": true}),
        );
        assert!(!dir.join("sub").exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn exec_is_routed() {
        #[cfg(windows)]
        let command = "echo dispatch-exec";
        #[cfg(unix)]
        let command = "echo dispatch-exec";
        let result = dispatch_json(METHOD_EXEC, serde_json::json!({"command": command}));
        assert_eq!(result["code"], 0);
        assert!(
            result["stdout"].as_str().unwrap_or("").contains("dispatch-exec"),
            "stdout 应含输出：{result}"
        );
    }

    #[test]
    fn term_close_is_idempotent_for_unknown_id() {
        let mut state = ServerState::new();
        let (output, _rx) = test_output();
        let outcome = dispatch(
            &request(METHOD_TERM_CLOSE, serde_json::json!({"termId": "t404"})),
            &mut state,
            &output,
        );
        assert!(matches!(outcome.response, Message::Response(_)));
        assert!(outcome.after.is_none());
    }

    #[test]
    fn term_open_rejects_zero_size() {
        let error = dispatch_error(METHOD_TERM_OPEN, serde_json::json!({"cols": 0, "rows": 0}));
        assert_eq!(error.code, -32602);
    }

    #[test]
    fn hello_method_is_not_a_request_handler() {
        let error = dispatch_error(METHOD_SERVER_HELLO, serde_json::json!({}));
        assert_eq!(error.code, -32601);
    }

    #[test]
    fn empty_helper_serializes_to_object() {
        assert_eq!(serde_json::to_string(&empty()).expect("空结果"), "{}");
    }
}
