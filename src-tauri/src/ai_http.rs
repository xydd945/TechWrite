//! Text-only Chat Completions. No workspace, filesystem, terminal, MCP,
//! attachment discovery or agent environment is available to this transport.
use super::{
    stream::{Events, Reply},
    AgentConfig,
};
use reqwest::{
    header::{ACCEPT, CONTENT_TYPE, RETRY_AFTER},
    Client, Response, Url,
};
use serde_json::{json, Value};
use std::{net::IpAddr, sync::OnceLock, time::Duration};
use tokio::time::{sleep, timeout, Instant};

pub(super) struct Endpoint {
    pub url: Url,
    pub local: bool,
}
pub(super) fn endpoint(raw: &str) -> Result<Endpoint, String> {
    let mut url = Url::parse(raw.trim()).map_err(|_| "模型服务地址无效")?;
    if url.username() != ""
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("请使用不含凭据、查询参数或片段的模型服务地址".into());
    }
    let host = url.host_str().ok_or("未指定模型主机")?;
    let local = host.eq_ignore_ascii_case("localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    if url.scheme() != "https" && !(local && url.scheme() == "http") {
        return Err("远程模型须使用 HTTPS。仅本机回环地址允许 HTTP".into());
    }
    let base = url.path().trim_end_matches('/');
    let path = if base.ends_with("/chat/completions") {
        base.to_owned()
    } else {
        format!("{base}/chat/completions")
    };
    url.set_path(&path);
    Ok(Endpoint { url, local })
}

fn client(local: bool) -> Result<Client, String> {
    static LOCAL: OnceLock<Client> = OnceLock::new();
    static NETWORK: OnceLock<Client> = OnceLock::new();
    let slot = if local { &LOCAL } else { &NETWORK };
    if let Some(value) = slot.get() {
        return Ok(value.clone());
    }
    let mut builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(15))
        .pool_idle_timeout(Duration::from_secs(90))
        .pool_max_idle_per_host(2);
    if local {
        builder = builder.no_proxy();
    }
    let transport = builder
        .build()
        .map_err(|_| "无法初始化模型连接，请检查系统网络设置")?;
    let _ = slot.set(transport.clone());
    Ok(transport)
}

fn failure(status: u16) -> String {
    let advice = match status {
        301..=399 => "不会自动转发消息和凭据，请直接填写最终接口地址",
        400 | 422 => "请检查上下文长度、最大输出和模型参数",
        401 | 403 => "请检查密钥、模型访问权限和服务地址",
        404 => "请核对服务根路径与模型 ID",
        408 | 504 => "服务响应超时，请稍后重试",
        413 => "上下文超过服务限制，请减少附件或关闭历史",
        429 => "请求过于频繁或额度不足，请检查额度并稍后重试",
        500..=599 => "模型服务暂时不可用，请稍后重试",
        _ => "请检查服务设置",
    };
    format!("模型服务返回 HTTP {status}，{advice}")
}

fn network(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "连接模型服务超时，请检查地址和代理设置"
    } else if error.is_connect() {
        "无法连接模型服务，请检查地址、代理和系统证书"
    } else {
        "模型连接中断，请检查网络后重试"
    }
    .into()
}

pub(super) async fn complete(
    config: &AgentConfig,
    mut body: Value,
    mut notify: impl FnMut(Value),
) -> Result<Reply, String> {
    let endpoint = endpoint(&config.base_url)?;
    if !endpoint.local && config.api_key.trim().is_empty() {
        return Err("请在设置中填写模型 API 密钥，或选择工作区助手使用 DSH 账户".into());
    }
    let service = client(endpoint.local)?;
    let effort = config.reasoning_effort.trim();
    if endpoint.url.host_str() == Some("api.deepseek.com") {
        if effort == "off" {
            body["thinking"] = json!({"type":"disabled"});
        } else if !effort.is_empty() {
            body["reasoning_effort"] = json!(if effort == "medium" { "high" } else { effort });
        }
        body["stream_options"] = json!({"include_usage":true});
    } else if !effort.is_empty() {
        body["reasoning_effort"] = json!(if effort == "off" { "none" } else { effort });
    }
    let idle = Duration::from_secs(config.idle_timeout_secs);
    let mut retried = false;
    let response = loop {
        let mut request = service
            .post(endpoint.url.clone())
            .header(ACCEPT, "text/event-stream, application/json")
            .json(&body);
        if !config.api_key.is_empty() {
            request = request.bearer_auth(config.api_key.trim());
        }
        let response = timeout(idle, request.send())
            .await
            .map_err(|_| "等待模型响应超时，未自动重发")?
            .map_err(network)?;
        let status = response.status().as_u16();
        if response.status().is_success() {
            break response;
        }
        // Retry only an explicit busy response, before receiving any answer.
        // A timeout, ambiguous disconnect or partial stream must not replay.
        if !retried && matches!(status, 429 | 503) {
            let delay = response
                .headers()
                .get(RETRY_AFTER)
                .map_or(Some(1), |h| h.to_str().ok()?.parse::<u64>().ok());
            if let Some(seconds) = delay.filter(|n| *n <= 10) {
                retried = true;
                let milliseconds = (seconds * 1000).max(250);
                notify(json!({"type":"retry","status":status,"ms":milliseconds}));
                drop(response);
                sleep(Duration::from_millis(milliseconds)).await;
                continue;
            }
        }
        return Err(failure(status));
    };
    drop(body);
    let mut reply = Reply::default();
    // The IPC result can reach the WebView before the last emitted event.
    // Preserve what was actually decoded even when the stream terminates early.
    if let Err(reason) = read_response(response, idle, &mut notify, &mut reply).await {
        if reply.text.is_empty() {
            return Err(reason);
        }
        reply.interrupted = Some(reason);
    }
    Ok(reply)
}

async fn read_response(
    mut response: Response,
    idle: Duration,
    notify: &mut impl FnMut(Value),
    reply: &mut Reply,
) -> Result<(), String> {
    let media = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let mut single = media.contains("application/json");
    let mut sniff = !single && !media.contains("text/event-stream");
    let mut document = Vec::new();
    let mut events = Events::default();
    let mut sent = 0;
    let mut sent_thinking = false;
    let mut flushed = Instant::now();
    let mut progress = flushed;
    loop {
        let left = idle.saturating_sub(progress.elapsed());
        if left.is_zero() {
            return Err("等待模型内容超时，未自动重发".into());
        }
        let next = if sent < reply.text.len() {
            // Do not hide the end of a small batch while waiting on a slow server.
            match timeout(
                Duration::from_millis(24).saturating_sub(flushed.elapsed()),
                response.chunk(),
            )
            .await
            {
                Ok(chunk) => chunk,
                Err(_) => {
                    notify(json!({"type":"delta","text":&reply.text[sent..]}));
                    sent = reply.text.len();
                    flushed = Instant::now();
                    continue;
                }
            }
        } else {
            timeout(left, response.chunk())
                .await
                .map_err(|_| "模型长时间未返回内容，已停止等待")?
        };
        let Some(bytes) = next.map_err(network)? else {
            break;
        };
        if sniff {
            if let Some(first) = bytes.iter().find(|b| !b.is_ascii_whitespace()) {
                single = *first == b'{';
                sniff = false;
            }
        }
        if single {
            document.extend_from_slice(&bytes);
            if !bytes.is_empty() {
                progress = Instant::now();
            }
            continue;
        }
        let before = reply.text.len();
        let thinking = reply.thinking_bytes;
        events.push(&bytes, |part| reply.parse(part))?;
        if before != reply.text.len() || thinking != reply.thinking_bytes {
            progress = Instant::now();
        }
        if reply.thinking_bytes > 0 && !sent_thinking && reply.text.is_empty() {
            sent_thinking = true;
            notify(json!({"type":"thinking"}));
        }
        if sent < reply.text.len()
            && (sent == 0
                || reply.done
                || flushed.elapsed() >= Duration::from_millis(24)
                || reply.text.len() - sent >= 4096)
        {
            notify(json!({"type":"delta","text":&reply.text[sent..]}));
            sent = reply.text.len();
            flushed = Instant::now();
        }
        if reply.done {
            break;
        }
    }
    if single {
        reply.parse(std::str::from_utf8(&document).map_err(|_| "模型响应格式不正确")?)?;
        reply.done = true;
    }
    if sent < reply.text.len() {
        notify(json!({"type":"delta","text":&reply.text[sent..]}));
    }
    reply.validate()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn plain_chat_only_uses_an_explicit_destination() {
        for url in [
            "http://localhost:8123/v1",
            "http://127.0.0.1:10",
            "http://[::1]:10/",
        ] {
            let dst = endpoint(url).unwrap();
            assert!(dst.local);
            assert!(dst.url.path().ends_with("/chat/completions"));
        }
        assert_eq!(
            endpoint("https://example.invalid/api/chat/completions/")
                .unwrap()
                .url
                .path(),
            "/api/chat/completions"
        );
        for url in [
            "http://example.invalid/",
            "file:///demo",
            "https://user@example.invalid",
            "https://example.invalid/api?k=1",
            "http://localhost.example.invalid",
        ] {
            assert!(endpoint(url).is_err(), "{url}");
        }
    }
}
