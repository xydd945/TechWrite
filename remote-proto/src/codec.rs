//! NDJSON 行编解码。
//!
//! 每条消息一行 JSON（UTF-8）；行内不允许裸换行（`serde_json` 会转义），
//! 行尾以 `\n` 结束。读取时按设计契约限制单行大小，超限直接报错，
//! 由调用方关闭连接（流已失去同步，无法继续）。

use std::io::{BufRead, Write};

use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::message::{HelloParams, Message};
use crate::{MAX_LINE_BYTES, METHOD_SERVER_HELLO};

/// 编解码错误。
#[derive(Debug)]
pub enum CodecError {
    /// 底层 IO 失败。
    Io(std::io::Error),
    /// 单行超过上限（字节）。
    LineTooLong { limit: usize, read: usize },
    /// 不是合法 JSON。
    InvalidJson(serde_json::Error),
    /// JSON 合法但不是协议消息（或 hello 不合法）。
    InvalidMessage(String),
}

impl std::fmt::Display for CodecError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CodecError::Io(err) => write!(f, "IO 错误：{err}"),
            CodecError::LineTooLong { limit, read } => {
                write!(f, "单行超过上限：已读 {read} 字节，上限 {limit} 字节")
            }
            CodecError::InvalidJson(err) => write!(f, "JSON 格式错误：{err}"),
            CodecError::InvalidMessage(message) => write!(f, "协议消息错误：{message}"),
        }
    }
}

impl std::error::Error for CodecError {}

impl From<std::io::Error> for CodecError {
    fn from(err: std::io::Error) -> Self {
        CodecError::Io(err)
    }
}

impl From<serde_json::Error> for CodecError {
    fn from(err: serde_json::Error) -> Self {
        CodecError::InvalidJson(err)
    }
}

/// 把消息编码为单行 JSON（不含换行符）。
pub fn encode<T: Serialize + ?Sized>(message: &T) -> Result<String, CodecError> {
    let text = serde_json::to_string(message)?;
    if text.len() >= MAX_LINE_BYTES {
        return Err(CodecError::LineTooLong {
            limit: MAX_LINE_BYTES,
            read: text.len(),
        });
    }
    Ok(text)
}

/// 把消息编码为一行 NDJSON（含结尾 `\n`）。
pub fn encode_line<T: Serialize + ?Sized>(message: &T) -> Result<String, CodecError> {
    let mut text = encode(message)?;
    text.push('\n');
    Ok(text)
}

/// 把一行文本解析为指定类型。
pub fn decode<T: DeserializeOwned>(line: &str) -> Result<T, CodecError> {
    Ok(serde_json::from_str(line.trim())?)
}

/// 把一行文本解析为协议消息。
pub fn decode_message(line: &str) -> Result<Message, CodecError> {
    let value: serde_json::Value = serde_json::from_str(line.trim())?;
    Message::from_value(value).map_err(CodecError::InvalidMessage)
}

/// 读取一行（去行尾换行与 `\r`），带单行上限；EOF 返回 `None`。
///
/// 注意：行超限时已消费的字节不会回退，调用方应视为不可恢复错误。
pub fn read_line_limited<R: BufRead>(
    reader: &mut R,
    limit: usize,
) -> Result<Option<String>, CodecError> {
    let mut buffer: Vec<u8> = Vec::new();
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if buffer.is_empty() {
                return Ok(None);
            }
            break;
        }
        match available.iter().position(|byte| *byte == b'\n') {
            Some(position) => {
                if buffer.len() + position > limit {
                    return Err(CodecError::LineTooLong {
                        limit,
                        read: buffer.len() + position,
                    });
                }
                buffer.extend_from_slice(&available[..position]);
                reader.consume(position + 1);
                break;
            }
            None => {
                let length = available.len();
                if buffer.len() + length > limit {
                    return Err(CodecError::LineTooLong {
                        limit,
                        read: buffer.len() + length,
                    });
                }
                buffer.extend_from_slice(available);
                reader.consume(length);
            }
        }
    }

    if buffer.last() == Some(&b'\r') {
        buffer.pop();
    }
    if buffer.is_empty() {
        return Ok(Some(String::new()));
    }
    String::from_utf8(buffer)
        .map(Some)
        .map_err(|err| CodecError::InvalidMessage(format!("不是合法 UTF-8：{err}")))
}

/// 读取一行（默认上限 [`MAX_LINE_BYTES`]）。
pub fn read_line<R: BufRead>(reader: &mut R) -> Result<Option<String>, CodecError> {
    read_line_limited(reader, MAX_LINE_BYTES)
}

/// 读取一条协议消息；跳过空行，EOF 返回 `None`。
pub fn read_message<R: BufRead>(reader: &mut R) -> Result<Option<Message>, CodecError> {
    loop {
        match read_line(reader)? {
            None => return Ok(None),
            Some(line) => {
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                return decode_message(line).map(Some);
            }
        }
    }
}

/// 写出一行 NDJSON 并 flush（stdio 传输需要立即刷新）。
pub fn write_line<W: Write, T: Serialize + ?Sized>(
    writer: &mut W,
    message: &T,
) -> Result<(), CodecError> {
    let line = encode_line(message)?;
    writer.write_all(line.as_bytes())?;
    writer.flush()?;
    Ok(())
}

/// 编码 server 启动首行的 hello 通知。
pub fn encode_hello(params: &HelloParams) -> Result<String, CodecError> {
    let notification = crate::Notification::new(METHOD_SERVER_HELLO, params)?;
    encode_line(&notification)
}

/// 解析并校验 hello 首行（客户端 bootstrap 使用）。
pub fn decode_hello(line: &str) -> Result<HelloParams, CodecError> {
    match decode_message(line)? {
        Message::Notification(notification) if notification.method == METHOD_SERVER_HELLO => {
            let params: HelloParams = notification
                .params_as()
                .map_err(|err| CodecError::InvalidMessage(format!("hello 参数无效：{err}")))?;
            params.check_protocol().map_err(CodecError::InvalidMessage)?;
            Ok(params)
        }
        Message::Notification(notification) => Err(CodecError::InvalidMessage(format!(
            "首行不是 server/hello（收到 {}）",
            notification.method
        ))),
        other => Err(CodecError::InvalidMessage(format!(
            "首行不是通知：{other:?}"
        ))),
    }
}

/// 读取 hello 首行并校验（客户端 bootstrap 使用）。
pub fn read_hello<R: BufRead>(reader: &mut R) -> Result<HelloParams, CodecError> {
    let line = read_line(reader)?.ok_or_else(|| {
        CodecError::InvalidMessage("连接在收到 server/hello 之前关闭".to_string())
    })?;
    decode_hello(&line)
}


