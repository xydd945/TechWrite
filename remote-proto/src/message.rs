//! 协议消息：hello、请求、响应、错误、通知。
//!
//! 传输层是 NDJSON，因此消息不以枚举 tag 区分，而是按 JSON-RPC 2.0 的字段
//! 约定识别：
//!
//! * 有 `method` + `id` → 请求；
//! * 有 `method`（无 `id`）→ 通知；
//! * 有 `result` → 成功响应；
//! * 有 `error` → 错误响应。

use serde::de::{self, Visitor};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;
use std::fmt;

use crate::error::RpcError;
use crate::methods::{NOTIFICATION_TERM_DATA, NOTIFICATION_TERM_EXIT};
use crate::{JSONRPC_VERSION, PROTOCOL_VERSION};

fn default_jsonrpc() -> String {
    JSONRPC_VERSION.to_string()
}

// ---------------------------------------------------------------------------
// hello
// ---------------------------------------------------------------------------

/// `server/hello` 通知的参数：server 启动后首行必须输出。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HelloParams {
    pub protocol: u32,
    pub version: String,
    pub platform: String,
    pub arch: String,
    pub home: String,
}

impl HelloParams {
    /// 用当前平台信息构造（server 侧使用）。
    pub fn current(version: impl Into<String>, home: impl Into<String>) -> Self {
        Self {
            protocol: PROTOCOL_VERSION,
            version: version.into(),
            platform: crate::current_platform().to_string(),
            arch: crate::current_arch().to_string(),
            home: home.into(),
        }
    }

    /// 校验协议版本；不匹配时给出可读错误（客户端 bootstrap 使用）。
    pub fn check_protocol(&self) -> Result<(), String> {
        if self.protocol == PROTOCOL_VERSION {
            Ok(())
        } else {
            Err(format!(
                "协议版本不匹配：远端 protocol={}，本机要求 protocol={}",
                self.protocol, PROTOCOL_VERSION
            ))
        }
    }
}

// ---------------------------------------------------------------------------
// id
// ---------------------------------------------------------------------------

/// JSON-RPC 请求 id：字符串、整数或 `null`（解析错误时用于回包）。
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum RequestId {
    Str(String),
    Num(i64),
    /// 仅用于服务端在无法解析请求时回 `"id":null`。
    Null,
}

impl RequestId {
    pub fn as_string(&self) -> String {
        match self {
            RequestId::Str(text) => text.clone(),
            RequestId::Num(value) => value.to_string(),
            RequestId::Null => "null".to_string(),
        }
    }
}

impl fmt::Display for RequestId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.as_string())
    }
}

impl From<&str> for RequestId {
    fn from(value: &str) -> Self {
        RequestId::Str(value.to_string())
    }
}

impl From<String> for RequestId {
    fn from(value: String) -> Self {
        RequestId::Str(value)
    }
}

impl From<i64> for RequestId {
    fn from(value: i64) -> Self {
        RequestId::Num(value)
    }
}

impl Serialize for RequestId {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            RequestId::Str(text) => serializer.serialize_str(text),
            RequestId::Num(value) => serializer.serialize_i64(*value),
            RequestId::Null => serializer.serialize_none(),
        }
    }
}

struct RequestIdVisitor;

impl<'de> Visitor<'de> for RequestIdVisitor {
    type Value = RequestId;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("字符串、整数或 null 形式的请求 id")
    }

    fn visit_str<E>(self, value: &str) -> Result<Self::Value, E>
    where
        E: de::Error,
    {
        Ok(RequestId::Str(value.to_string()))
    }

    fn visit_string<E>(self, value: String) -> Result<Self::Value, E>
    where
        E: de::Error,
    {
        Ok(RequestId::Str(value))
    }

    fn visit_i64<E>(self, value: i64) -> Result<Self::Value, E>
    where
        E: de::Error,
    {
        Ok(RequestId::Num(value))
    }

    fn visit_u64<E>(self, value: u64) -> Result<Self::Value, E>
    where
        E: de::Error,
    {
        match i64::try_from(value) {
            Ok(number) => Ok(RequestId::Num(number)),
            Err(_) => Ok(RequestId::Str(value.to_string())),
        }
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E>
    where
        E: de::Error,
    {
        Ok(RequestId::Null)
    }

    fn visit_none<E>(self) -> Result<Self::Value, E>
    where
        E: de::Error,
    {
        Ok(RequestId::Null)
    }

    fn visit_some<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        Deserialize::deserialize(deserializer)
    }
}

impl<'de> Deserialize<'de> for RequestId {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_any(RequestIdVisitor)
    }
}

// ---------------------------------------------------------------------------
// 请求 / 响应 / 通知
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Request {
    #[serde(default = "default_jsonrpc")]
    pub jsonrpc: String,
    pub id: RequestId,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Response {
    #[serde(default = "default_jsonrpc")]
    pub jsonrpc: String,
    pub id: RequestId,
    pub result: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ErrorResponse {
    #[serde(default = "default_jsonrpc")]
    pub jsonrpc: String,
    pub id: RequestId,
    pub error: RpcError,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Notification {
    #[serde(default = "default_jsonrpc")]
    pub jsonrpc: String,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

impl Request {
    /// 构造请求；`params` 需要可序列化为 JSON 对象。
    pub fn new(
        id: impl Into<RequestId>,
        method: impl Into<String>,
        params: impl Serialize,
    ) -> Result<Self, serde_json::Error> {
        Ok(Self {
            jsonrpc: default_jsonrpc(),
            id: id.into(),
            method: method.into(),
            params: serde_json::to_value(params)?,
        })
    }

    /// 按类型读取参数。
    pub fn params_as<T: serde::de::DeserializeOwned>(&self) -> Result<T, serde_json::Error> {
        serde_json::from_value(self.params.clone())
    }
}

impl Response {
    /// 构造成功响应。
    pub fn ok(id: RequestId, result: impl Serialize) -> Result<Self, serde_json::Error> {
        Ok(Self {
            jsonrpc: default_jsonrpc(),
            id,
            result: serde_json::to_value(result)?,
        })
    }

    /// 按类型读取结果。
    pub fn result_as<T: serde::de::DeserializeOwned>(&self) -> Result<T, serde_json::Error> {
        serde_json::from_value(self.result.clone())
    }
}

impl ErrorResponse {
    pub fn new(id: RequestId, error: RpcError) -> Self {
        Self {
            jsonrpc: default_jsonrpc(),
            id,
            error,
        }
    }
}

impl Notification {
    pub fn new(
        method: impl Into<String>,
        params: impl Serialize,
    ) -> Result<Self, serde_json::Error> {
        Ok(Self {
            jsonrpc: default_jsonrpc(),
            method: method.into(),
            params: serde_json::to_value(params)?,
        })
    }

    fn from_params(method: &str, params: Value) -> Self {
        Self {
            jsonrpc: default_jsonrpc(),
            method: method.to_string(),
            params,
        }
    }

    /// `term/data` 通知：`data` 是 base64 编码的输出字节。
    pub fn term_data(term_id: impl Into<String>, data: impl Into<String>) -> Self {
        let params = crate::methods::TermDataParams {
            term_id: term_id.into(),
            data: data.into(),
        };
        Self::from_params(
            NOTIFICATION_TERM_DATA,
            serde_json::to_value(params).unwrap_or(Value::Null),
        )
    }

    /// `term/exit` 通知。
    pub fn term_exit(term_id: impl Into<String>, code: i32) -> Self {
        let params = crate::methods::TermExitParams {
            term_id: term_id.into(),
            code,
        };
        Self::from_params(
            NOTIFICATION_TERM_EXIT,
            serde_json::to_value(params).unwrap_or(Value::Null),
        )
    }

    /// 按类型读取通知参数。
    pub fn params_as<T: serde::de::DeserializeOwned>(&self) -> Result<T, serde_json::Error> {
        serde_json::from_value(self.params.clone())
    }
}

// ---------------------------------------------------------------------------
// 消息枚举
// ---------------------------------------------------------------------------

/// 一条协议消息；方向由收发双方约定（服务端只接收 Request，客户端接收其余）。
#[derive(Clone, Debug, PartialEq)]
pub enum Message {
    Request(Request),
    Response(Response),
    Error(ErrorResponse),
    Notification(Notification),
}

impl Message {
    /// 按字段形态解析一条消息（`jsonrpc` 必须为 `"2.0"`）。
    pub fn from_value(value: Value) -> Result<Self, String> {
        let object = match value.as_object() {
            Some(object) => object,
            None => return Err("消息必须是 JSON 对象".to_string()),
        };

        match object.get("jsonrpc").and_then(Value::as_str) {
            Some(JSONRPC_VERSION) => {}
            Some(other) => {
                return Err(format!(
                    "不支持的 jsonrpc 版本：{other}（要求 {JSONRPC_VERSION}）"
                ))
            }
            None => return Err("缺少 jsonrpc 字段".to_string()),
        }

        if object.contains_key("method") {
            if object.contains_key("id") {
                serde_json::from_value(value)
                    .map(Message::Request)
                    .map_err(|err| format!("请求格式错误：{err}"))
            } else {
                serde_json::from_value(value)
                    .map(Message::Notification)
                    .map_err(|err| format!("通知格式错误：{err}"))
            }
        } else if object.contains_key("result") {
            serde_json::from_value(value)
                .map(Message::Response)
                .map_err(|err| format!("响应格式错误：{err}"))
        } else if object.contains_key("error") {
            serde_json::from_value(value)
                .map(Message::Error)
                .map_err(|err| format!("错误响应格式错误：{err}"))
        } else {
            Err("消息既没有 method，也没有 result/error".to_string())
        }
    }

    pub fn method(&self) -> Option<&str> {
        match self {
            Message::Request(request) => Some(&request.method),
            Message::Notification(notification) => Some(&notification.method),
            Message::Response(_) | Message::Error(_) => None,
        }
    }

    pub fn id(&self) -> Option<&RequestId> {
        match self {
            Message::Request(request) => Some(&request.id),
            Message::Response(response) => Some(&response.id),
            Message::Error(error) => Some(&error.id),
            Message::Notification(_) => None,
        }
    }
}

impl Serialize for Message {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            Message::Request(request) => request.serialize(serializer),
            Message::Response(response) => response.serialize(serializer),
            Message::Error(error) => error.serialize(serializer),
            Message::Notification(notification) => notification.serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for Message {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = Value::deserialize(deserializer)?;
        Message::from_value(value).map_err(de::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_kinds_are_detected_by_shape() {
        let request = Request::new("1", "fs.list", crate::FsListParams { path: "/tmp".into() })
            .expect("构造请求");
        let message = Message::from_value(
            serde_json::to_value(&request).expect("请求转 JSON"),
        )
        .expect("识别请求");
        assert!(matches!(message, Message::Request(_)));
        assert_eq!(message.method(), Some("fs.list"));
        assert_eq!(message.id(), Some(&RequestId::Str("1".into())));

        let notification = Notification::term_exit("t1", 0);
        let message = Message::from_value(
            serde_json::to_value(&notification).expect("通知转 JSON"),
        )
        .expect("识别通知");
        assert!(matches!(message, Message::Notification(_)));
        assert_eq!(message.id(), None);

        let response = Response::ok(RequestId::Num(9), crate::Empty {}).expect("构造响应");
        let message =
            Message::from_value(serde_json::to_value(&response).expect("响应转 JSON"))
                .expect("识别响应");
        assert!(matches!(message, Message::Response(_)));

        let error = ErrorResponse::new(
            RequestId::Str("2".into()),
            RpcError::invalid_params("缺少 path"),
        );
        let message = Message::from_value(
            serde_json::to_value(&error).expect("错误转 JSON"),
        )
        .expect("识别错误");
        assert!(matches!(message, Message::Error(_)));
    }

    #[test]
    fn numeric_id_round_trips() {
        let text = serde_json::to_string(&RequestId::Num(42)).expect("id 转 JSON");
        assert_eq!(text, "42");
        let back: RequestId = serde_json::from_str(&text).expect("id 从 JSON");
        assert_eq!(back, RequestId::Num(42));
    }

    #[test]
    fn null_and_string_ids_round_trip() {
        let null: RequestId = serde_json::from_str("null").expect("null id");
        assert_eq!(null, RequestId::Null);
        let text: RequestId = serde_json::from_str("\"abc\"").expect("字符串 id");
        assert_eq!(text, RequestId::Str("abc".into()));
    }

    #[test]
    fn wrong_jsonrpc_is_rejected() {
        let value = serde_json::json!({
            "jsonrpc": "1.0",
            "id": "1",
            "method": "fs.list",
            "params": {}
        });
        let err = Message::from_value(value).expect_err("应拒绝 1.0");
        assert!(err.contains("jsonrpc"), "错误应说明 jsonrpc：{err}");
    }

    #[test]
    fn unknown_shape_is_rejected() {
        let err = Message::from_value(serde_json::json!({"jsonrpc": "2.0"}))
            .expect_err("应拒绝空消息");
        assert!(err.contains("method"), "错误应说明缺少字段：{err}");
    }

    #[test]
    fn empty_result_serializes_as_object() {
        assert_eq!(
            serde_json::to_string(&crate::Empty {}).expect("空结果转 JSON"),
            "{}"
        );
    }

    #[test]
    fn hello_current_checks_protocol() {
        let hello = HelloParams::current("1.25.0", "/home/u");
        assert_eq!(hello.protocol, PROTOCOL_VERSION);
        assert_eq!(hello.version, "1.25.0");
        assert_eq!(hello.platform, crate::current_platform());
        assert_eq!(hello.arch, crate::current_arch());
        assert!(hello.check_protocol().is_ok());
        let mut bad = hello.clone();
        bad.protocol = 2;
        assert!(bad.check_protocol().is_err());
    }
}
