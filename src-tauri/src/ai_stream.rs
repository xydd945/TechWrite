//! Decode on event boundaries. Network reads need not coincide with code points,
//! lines, JSON values or model tokens. Only text and accounting enter the UI.
use serde_json::{json, Value};

#[derive(Default)]
pub(super) struct Events {
    line: Vec<u8>,
    data: String,
    cr: bool,
    first_line_seen: bool,
}

impl Events {
    pub fn push(
        &mut self,
        chunk: &[u8],
        mut event: impl FnMut(&str) -> Result<(), String>,
    ) -> Result<(), String> {
        for &ch in chunk {
            if self.cr && ch == b'\n' {
                self.cr = false;
                continue;
            }
            self.cr = ch == b'\r';
            if !matches!(ch, b'\r' | b'\n') {
                self.line.push(ch);
                continue;
            }
            let mut line = std::str::from_utf8(&self.line).map_err(|_| "模型流不是有效的 UTF-8")?;
            if !self.first_line_seen {
                self.first_line_seen = true;
                line = line.strip_prefix('\u{FEFF}').unwrap_or(line);
            }
            if line.is_empty() {
                if !self.data.is_empty() {
                    self.data.pop();
                    event(&self.data)?;
                    self.data.clear();
                }
            } else if let Some(text) = line.strip_prefix("data:") {
                self.data.push_str(text.strip_prefix(' ').unwrap_or(text));
                self.data.push('\n');
            } else if line == "data" {
                self.data.push('\n');
            }
            self.line.clear();
        }
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct Reply {
    pub text: String,
    pub usage: Option<Value>,
    pub finish: Option<String>,
    pub interrupted: Option<String>,
    pub done: bool,
    pub thinking_bytes: usize,
}

impl Reply {
    pub fn parse(&mut self, event: &str) -> Result<(), String> {
        if self.done || event.trim().is_empty() {
            return Ok(());
        }
        if event.trim() == "[DONE]" {
            self.done = true;
            return Ok(());
        }
        let packet: Value = serde_json::from_str(event)
            .map_err(|_| "模型数据格式异常，请确认接口支持 Chat Completions")?;
        if packet.get("error").is_some_and(|e| !e.is_null()) {
            return Err("模型报告请求失败，已保留收到的内容".into());
        }
        if let Some(usage) = packet.get("usage").filter(|u| u.is_object()) {
            let count = |key: &str| usage[key].as_u64().unwrap_or_default();
            self.usage = Some(json!({
                "inputTokens":count("prompt_tokens"), "outputTokens":count("completion_tokens"),
                "totalTokens":count("total_tokens"),
                "cacheReadTokens":usage["prompt_tokens_details"]["cached_tokens"].as_u64().unwrap_or_else(||count("prompt_cache_hit_tokens"))
            }));
        }
        let Some(choice) = packet
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|rows| rows.iter().find(|c| c["index"].as_u64().unwrap_or(0) == 0))
        else {
            return Ok(());
        };
        let part = choice.get("delta").or_else(|| choice.get("message"));
        if let Some(part) = part {
            if let Some(s) = part["reasoning_content"].as_str() {
                self.thinking_bytes = self.thinking_bytes.saturating_add(s.len());
            }
            match &part["content"] {
                Value::String(s) => self.text.push_str(s),
                Value::Array(items) => {
                    for item in items {
                        if item["type"] == "text" {
                            if let Some(text) = item["text"].as_str() {
                                self.text.push_str(text);
                            }
                        }
                    }
                }
                _ => (),
            }
            if let Some(text) = part["refusal"].as_str() {
                self.text.push_str(text);
            }
        }
        if let Some(reason) = choice["finish_reason"].as_str() {
            if matches!(reason, "tool_calls" | "function_call") {
                return Err("纯对话未启用工具，请在工作区助手模式中使用".into());
            }
            self.finish = Some(reason.into());
        }
        Ok(())
    }
    pub fn validate(&self) -> Result<(), String> {
        if !self.done && self.finish.is_none() {
            return Err("连接在回答完成前断开，未将半截回复写入会话".into());
        }
        if self.text.trim().is_empty() {
            return Err(match self.finish.as_deref() {
                Some("length") => "模型达到输出上限但未返回正文，请提高最大输出或降低推理强度",
                Some("content_filter") => "模型服务未返回可展示的回答",
                _ => "模型没有返回文本，请检查模型与接口类型",
            }
            .into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multibyte_multiline_frames_split_at_every_byte() {
        let input="\u{feff}: ping\r\ndata: {\"choices\":\r\ndata: [{\"delta\":{\"content\":\"位宽🔥\"}}]}\r\n\r\ndata:{\"choices\":[{\"delta\":{\"content\":\"\\n32\"},\"finish_reason\":\"stop\"}]}\r\rdata: [DONE]\n\n";
        for size in 1..input.len() {
            let mut events = Events::default();
            let mut reply = Reply::default();
            for chunk in input.as_bytes().chunks(size) {
                events.push(chunk, |m| reply.parse(m)).unwrap();
            }
            reply.validate().unwrap();
            assert!(reply.done);
            assert_eq!(reply.text, "位宽🔥\n32");
        }
    }
    #[test]
    fn partial_replies_fail_and_provider_error_details_stay_private() {
        let mut r = Reply::default();
        r.parse(r#"{"choices":[{"delta":{"content":"abc"}}]}"#)
            .unwrap();
        assert!(r.validate().is_err());
        assert!(!r
            .parse(r#"{"error":{"message":"sample-private-data"}}"#)
            .unwrap_err()
            .contains("private"));
        assert!(r.parse("not JSON").is_err());
    }
    #[test]
    fn extracts_usage_and_text_without_reasoning_or_unrequested_choices() {
        let mut r = Reply::default();
        r.parse(r#"{"choices":[{"delta":{"reasoning_content":"omit"}}]}"#)
            .unwrap();
        r.parse(r#"{"choices":[{"index":1,"message":{"content":"omit"}},{"index":0,"message":{"content":[{"type":"text","text":"ok"}]},"finish_reason":"stop"}],"usage":{"total_tokens":44,"prompt_cache_hit_tokens":12}}"#).unwrap();
        r.validate().unwrap();
        assert_eq!(r.text, "ok");
        let u = r.usage.unwrap();
        assert_eq!(u["totalTokens"], 44);
        assert_eq!(u["cacheReadTokens"], 12);
    }
}
