//! 协议错误码与错误对象。
//!
//! 错误码按设计契约 §3：
//! `-32600` 非法请求、`-32601` 未知方法、`-32602` 参数错误、
//! `-32000` IO、`-32001` 冲突/权限；另外补充标准的 `-32603` 内部错误。
//!
//! 具体分类写在 `error.data.kind`（`"io"` / `"permission"` / `"conflict"` 等），
//! 客户端可据此做分支，而不必解析 message 文本。

use serde::{Deserialize, Deserializer, Serialize, Serializer};

pub const CODE_INVALID_REQUEST: i32 = -32600;
pub const CODE_METHOD_NOT_FOUND: i32 = -32601;
pub const CODE_INVALID_PARAMS: i32 = -32602;
pub const CODE_INTERNAL: i32 = -32603;
pub const CODE_IO: i32 = -32000;
pub const CODE_CONFLICT: i32 = -32001;

/// 错误分类（序列化到 `error.data.kind`，snake_case 字符串）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ErrorKind {
    /// 请求格式非法（`-32600`）。
    InvalidRequest,
    /// 未知方法（`-32601`）。
    MethodNotFound,
    /// 参数缺失/类型错误（`-32602`）。
    InvalidParams,
    /// 服务端内部错误（`-32603`）。
    Internal,
    /// 一般 IO 失败（`-32000`）。
    Io,
    /// 文件不存在（`-32000`）。
    NotFound,
    /// 内容超出上限（`-32000`）。
    TooLarge,
    /// 平台/能力不支持（`-32000`）。
    Unsupported,
    /// 权限不足（`-32001`）。
    Permission,
    /// 冲突（`-32001`）。
    Conflict,
    /// 无法识别的分类（反序列化兜底）。
    Unknown,
}

impl ErrorKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ErrorKind::InvalidRequest => "invalid_request",
            ErrorKind::MethodNotFound => "method_not_found",
            ErrorKind::InvalidParams => "invalid_params",
            ErrorKind::Internal => "internal",
            ErrorKind::Io => "io",
            ErrorKind::NotFound => "not_found",
            ErrorKind::TooLarge => "too_large",
            ErrorKind::Unsupported => "unsupported",
            ErrorKind::Permission => "permission",
            ErrorKind::Conflict => "conflict",
            ErrorKind::Unknown => "unknown",
        }
    }

    pub fn code(self) -> i32 {
        match self {
            ErrorKind::InvalidRequest => CODE_INVALID_REQUEST,
            ErrorKind::MethodNotFound => CODE_METHOD_NOT_FOUND,
            ErrorKind::InvalidParams => CODE_INVALID_PARAMS,
            ErrorKind::Internal => CODE_INTERNAL,
            ErrorKind::Permission | ErrorKind::Conflict => CODE_CONFLICT,
            ErrorKind::Io
            | ErrorKind::NotFound
            | ErrorKind::TooLarge
            | ErrorKind::Unsupported
            | ErrorKind::Unknown => CODE_IO,
        }
    }

    pub fn default_message(self) -> &'static str {
        match self {
            ErrorKind::InvalidRequest => "非法请求",
            ErrorKind::MethodNotFound => "未知方法",
            ErrorKind::InvalidParams => "参数错误",
            ErrorKind::Internal => "服务端内部错误",
            ErrorKind::Io => "IO 错误",
            ErrorKind::NotFound => "文件或目录不存在",
            ErrorKind::TooLarge => "内容超出大小上限",
            ErrorKind::Unsupported => "不支持的操作",
            ErrorKind::Permission => "权限不足",
            ErrorKind::Conflict => "冲突",
            ErrorKind::Unknown => "未知错误",
        }
    }

    pub fn from_str(value: &str) -> Self {
        match value {
            "invalid_request" => ErrorKind::InvalidRequest,
            "method_not_found" => ErrorKind::MethodNotFound,
            "invalid_params" => ErrorKind::InvalidParams,
            "internal" => ErrorKind::Internal,
            "io" => ErrorKind::Io,
            "not_found" => ErrorKind::NotFound,
            "too_large" => ErrorKind::TooLarge,
            "unsupported" => ErrorKind::Unsupported,
            "permission" => ErrorKind::Permission,
            "conflict" => ErrorKind::Conflict,
            _ => ErrorKind::Unknown,
        }
    }
}

impl Serialize for ErrorKind {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for ErrorKind {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let text = String::deserialize(deserializer)?;
        Ok(ErrorKind::from_str(&text))
    }
}

/// `error.data` 的载荷。
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ErrorData {
    pub kind: ErrorKind,
    /// 补充信息（例如出错的远端路径）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// JSON-RPC 错误对象。
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct RpcError {
    pub code: i32,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<ErrorData>,
}

impl RpcError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        let mut message = message.into();
        if message.is_empty() {
            message = kind.default_message().to_string();
        }
        Self {
            code: kind.code(),
            message,
            data: Some(ErrorData {
                kind,
                detail: None,
            }),
        }
    }

    /// 追加一段细节（例如远端路径），便于客户端定位。
    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        let data = self.data.get_or_insert(ErrorData {
            kind: ErrorKind::Unknown,
            detail: None,
        });
        data.detail = Some(detail.into());
        self
    }

    /// 错误分类（无 `data` 时按错误码推断）。
    pub fn kind(&self) -> ErrorKind {
        match &self.data {
            Some(data) => data.kind,
            None => match self.code {
                CODE_INVALID_REQUEST => ErrorKind::InvalidRequest,
                CODE_METHOD_NOT_FOUND => ErrorKind::MethodNotFound,
                CODE_INVALID_PARAMS => ErrorKind::InvalidParams,
                CODE_INTERNAL => ErrorKind::Internal,
                CODE_CONFLICT => ErrorKind::Conflict,
                _ => ErrorKind::Io,
            },
        }
    }

    pub fn invalid_request(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::InvalidRequest, message)
    }

    pub fn method_not_found(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::MethodNotFound, message)
    }

    pub fn invalid_params(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::InvalidParams, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::Internal, message)
    }

    pub fn io(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::Io, message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::NotFound, message)
    }

    pub fn too_large(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::TooLarge, message)
    }

    pub fn permission(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::Permission, message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        RpcError::new(ErrorKind::Conflict, message)
    }
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[{}] {}", self.code, self.message)
    }
}

impl std::error::Error for RpcError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_codes_match_spec() {
        assert_eq!(ErrorKind::InvalidRequest.code(), -32600);
        assert_eq!(ErrorKind::MethodNotFound.code(), -32601);
        assert_eq!(ErrorKind::InvalidParams.code(), -32602);
        assert_eq!(ErrorKind::Io.code(), -32000);
        assert_eq!(ErrorKind::NotFound.code(), -32000);
        assert_eq!(ErrorKind::TooLarge.code(), -32000);
        assert_eq!(ErrorKind::Permission.code(), -32001);
        assert_eq!(ErrorKind::Conflict.code(), -32001);
        assert_eq!(ErrorKind::Internal.code(), -32603);
    }

    #[test]
    fn error_serializes_kind_into_data() {
        let err = RpcError::new(ErrorKind::Conflict, "远端文件已被修改");
        let text = serde_json::to_string(&err).expect("序列化错误对象");
        assert!(text.contains("\"code\":-32001"), "错误码不对：{text}");
        assert!(text.contains("\"kind\":\"conflict\""), "kind 不对：{text}");
        let back: RpcError = serde_json::from_str(&text).expect("反序列化错误对象");
        assert_eq!(back, err);
        assert_eq!(back.kind(), ErrorKind::Conflict);
    }

    #[test]
    fn unknown_kind_is_tolerated() {
        let err: RpcError =
            serde_json::from_str(r#"{"code":-32000,"message":"x","data":{"kind":"future_kind"}}"#)
                .expect("反序列化未知 kind");
        assert_eq!(err.kind(), ErrorKind::Unknown);
        let err_no_data: RpcError =
            serde_json::from_str(r#"{"code":-32601,"message":"x"}"#).expect("无 data");
        assert_eq!(err_no_data.kind(), ErrorKind::MethodNotFound);
    }

    #[test]
    fn detail_is_appended() {
        let err = RpcError::io("读取失败").with_detail("C:\\tmp\\a.md");
        assert_eq!(err.data.expect("应有 data").detail.as_deref(), Some("C:\\tmp\\a.md"));
    }
}
