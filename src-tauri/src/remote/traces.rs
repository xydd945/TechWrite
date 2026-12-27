//! Map remote requests to the verified SSH transport and keep a local
//! versioned window cache. A disconnected slot can serve exact cached data.
use super::{session_for, RemoteState, RpcClient};
use crate::wave_service::{policy, Preferences, Waves};
use crate::{canonical_workspace, AppState};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use dw_wave::{Batch, Fetch, ReadKind, Segments, Tick};
use remote_proto::METHOD_TRACE;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{ipc::Response, Manager, State, WebviewWindow};
use uuid::Uuid;
const MAX: usize = 128 << 20;
struct Link {
    version: String,
    session: String,
    cache: Segments,
    count: u64,
    stopped: AtomicBool,
    modified: AtomicBool,
    stale: AtomicBool,
    sent: AtomicU64,
    hits: AtomicU64,
}
#[derive(Default)]
pub(crate) struct Directory {
    slots: Mutex<HashMap<String, Arc<Link>>>,
}
impl Directory {
    pub fn clear(&self) {
        for s in std::mem::take(&mut *self.slots.lock().unwrap()).into_values() {
            s.stopped.store(true, Ordering::SeqCst);
        }
    }
    pub fn len(&self) -> usize {
        self.slots.lock().unwrap().len()
    }
}
fn msg(value: Value) -> Result<Response, String> {
    Ok(Response::new(
        serde_json::to_string(&value).map_err(|e| e.to_string())?,
    ))
}
fn text<'a>(p: &'a Value, key: &str) -> Result<&'a str, String> {
    p[key].as_str().ok_or_else(|| format!("缺少 {key}"))
}
fn parse(p: &Value) -> Result<Fetch, String> {
    let bad = |_| "波形请求参数无效".to_owned();
    let mut q = Fetch {
        request: serde_json::from_value(p["request"].clone()).map_err(bad)?,
        from: Tick(text(p, "from")?.parse().map_err(|_| "起点无效")?),
        to: Tick(text(p, "to")?.parse().map_err(|_| "终点无效")?),
        mode: serde_json::from_value(p["mode"].clone()).map_err(bad)?,
        pixels: serde_json::from_value(p["pixels"].clone()).map_err(bad)?,
        signals: serde_json::from_value(p["signals"].clone()).map_err(bad)?,
    };
    q.signals.sort_unstable();
    q.signals.dedup();
    if q.signals.is_empty() || q.signals.len() > 4096 || q.pixels > 65536 || q.from > q.to {
        return Err("请检查信号数量和时间窗".into());
    }
    Ok(q)
}
async fn rpc(client: &RpcClient, p: Value) -> Result<Value, String> {
    client
        .request(METHOD_TRACE, p, Duration::from_secs(120))
        .await
}
async fn receive(client: &RpcClient, key: &str, slot: &Link, p: Value) -> Result<Vec<u8>, String> {
    let head = rpc(client, p).await?;
    if head["encoding"] != "lz4" {
        return Err("波形传输格式不兼容".into());
    }
    let size = head["size"]
        .as_u64()
        .filter(|n| *n <= MAX as u64)
        .ok_or("波形响应过大")? as usize;
    let len = head["total"]
        .as_u64()
        .filter(|n| *n <= (MAX * 2) as u64)
        .ok_or("数据块过大")? as usize;
    let read = |r: &Value| {
        STANDARD
            .decode(text(r, "bytes")?)
            .map_err(|_| "无效的远端波形编码".to_owned())
    };
    let mut bytes = read(&head)?;
    while bytes.len() < len {
        if slot.stopped.load(Ordering::Acquire) {
            return Err(dw_wave::CANCELLED.into());
        }
        let offset = bytes.len();
        let req = json!({"op":"chunk","session":key,"version":slot.version,"offset":offset,"token":head["token"]});
        let next = rpc(client, req).await?;
        if next["offset"] != offset {
            return Err("远端分块顺序错误".into());
        }
        let data = read(&next)?;
        if data.is_empty() {
            return Err("远端返回空的后续分块".into());
        }
        bytes.extend_from_slice(&data);
    }
    if bytes.len() != len
        || len < 4
        || u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize != size
    {
        return Err("远端波形长度不正确".into());
    }
    slot.sent.fetch_add(len as u64, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let result = lz4_flex::block::decompress_size_prepended(&bytes)
            .map_err(|_| "波形解压失败".to_string())?;
        if result.len() != size {
            return Err("解压长度不匹配".into());
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
struct Transport {
    rpc: Arc<RpcClient>,
    peer: String,
    home: String,
}
async fn transport(state: &RemoteState, id: &str) -> Result<Transport, String> {
    let server = session_for(state, id).await?;
    Ok(Transport {
        rpc: server.rpc().clone(),
        peer: server.trace_peer.clone(),
        home: server.home.clone(),
    })
}
async fn stored(slot: &Arc<Link>, query: &Fetch) -> Option<Vec<u8>> {
    let store = slot.clone();
    let q = query.clone();
    let hit = tauri::async_runtime::spawn_blocking(move || store.cache.get(&q))
        .await
        .ok()??;
    slot.hits.fetch_add(1, Ordering::Relaxed);
    Some(hit)
}
async fn read(
    client: &RpcClient,
    key: &str,
    slot: &Arc<Link>,
    p: Value,
    query: &Fetch,
    cache: bool,
) -> Result<Vec<u8>, String> {
    let mut copy = p.clone();
    // For a narrow window retain the actual events. They remain usable for
    // later offline gestures, not just rendering one exact viewport.
    let exact = cache && query.mode == ReadKind::View && query.to.0 - query.from.0 <= 8192;
    if exact {
        copy["mode"] = json!("raw");
    }
    let mut bytes = receive(client, key, slot, copy).await?;
    let mut frame = Batch::decode(&bytes)?;
    if exact && frame.more.is_some() {
        bytes = receive(client, key, slot, p).await?;
        frame = Batch::decode(&bytes)?;
    }
    if frame.request != query.request
        || frame.from != query.from
        || (frame.to != query.to && !(query.mode == ReadKind::Raw && frame.more.is_some()))
        || frame
            .signals
            .iter()
            .map(|s| s.id)
            .ne(query.signals.iter().copied())
        || (frame.mode != query.mode && !(exact && frame.mode == ReadKind::Raw))
    {
        return Err("远端波形请求与响应不匹配".into());
    }
    if cache && query.mode != ReadKind::Value {
        let store = slot.clone();
        let entry = bytes.clone();
        let width = query.pixels;
        tauri::async_runtime::spawn_blocking(move || {
            if !store.stopped.load(Ordering::Acquire) && !store.stale.load(Ordering::Acquire) {
                store.cache.put(entry, width)?;
            }
            Ok::<_, String>(())
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    Ok(bytes)
}
#[tauri::command]
pub async fn remote_wave(
    window: WebviewWindow,
    state: State<'_, AppState>,
    waves: State<'_, Waves>,
    remote_state: State<'_, RemoteState>,
    session_id: String,
    mut payload: Value,
    settings: Option<Preferences>,
) -> Result<Response, String> {
    if window.label() != "main" {
        return Err("波形只能从工作台打开".into());
    }
    let store = &waves.remote;
    let op = text(&payload, "op")?.to_owned();
    if op == "features" {
        return msg(rpc(&transport(&remote_state, &session_id).await?.rpc, payload).await?);
    }
    let key = text(&payload, "session")?.to_owned();
    Uuid::parse_str(&key).map_err(|_| "远端波形标识无效")?;
    if op == "open" {
        let workspace = canonical_workspace(&state)?;
        let profile = policy(
            window.app_handle(),
            &workspace,
            settings.unwrap_or_default(),
        )?;
        let peer = transport(&remote_state, &session_id).await?;
        let path = crate::ssh::remote_abs(text(&payload, "path")?, &peer.home);
        payload["path"] = json!(path);
        let meta = rpc(&peer.rpc, payload).await?;
        let version = text(&meta, "version")?.to_string();
        let count = meta["count"]
            .as_u64()
            .filter(|x| *x > 0 && *x <= u64::from(u32::MAX))
            .ok_or("远端信号目录无效")?;
        let identity = format!("{}\0{}", peer.peer, path);
        let name = version.clone();
        let cache =
            tauri::async_runtime::spawn_blocking(move || Segments::new(profile, &identity, &name))
                .await
                .map_err(|e| e.to_string())?;
        if workspace != canonical_workspace(&state)? {
            let _ = rpc(&peer.rpc, json!({"op":"close","session":key})).await;
            return Err("工程已切换".into());
        }
        let item = Arc::new(Link {
            session: session_id,
            version,
            cache,
            count,
            stopped: Default::default(),
            modified: Default::default(),
            stale: Default::default(),
            sent: Default::default(),
            hits: Default::default(),
        });
        store.slots.lock().unwrap().insert(key, item);
        return msg(meta);
    }
    if op == "close" {
        let removed = store.slots.lock().unwrap().remove(&key);
        if let Some(link) = removed {
            link.stopped.store(true, Ordering::Release);
        }
        if let Ok(link) = transport(&remote_state, &session_id).await {
            let _ = rpc(&link.rpc, payload).await;
        }
        return msg(Value::Null);
    }
    let slot = store
        .slots
        .lock()
        .unwrap()
        .get(&key)
        .cloned()
        .ok_or("远端波形已关闭")?;
    if slot.session != session_id || slot.version != text(&payload, "version")? {
        return Err("会话或文件版本不匹配".into());
    }
    let stats = || {
        let (entries, bytes) = slot.cache.usage();
        json!({"bytes":bytes,"entries":entries,"hits":slot.hits.load(Ordering::Relaxed),
          "received":slot.sent.load(Ordering::Relaxed),"changed":slot.stale.load(Ordering::Relaxed)})
    };
    if op == "localStats" {
        return msg(stats());
    }
    let transport = transport(&remote_state, &session_id).await;
    if op == "query" {
        let q = parse(&payload)?;
        let allow = payload["revision"] == 0
            && !slot.modified.load(Ordering::Acquire)
            && q.signals.iter().all(|id| u64::from(id.0) < slot.count);
        if allow {
            if let Some(hit) = stored(&slot, &q).await {
                return Ok(Response::new(hit));
            }
        }
        if slot.stale.load(Ordering::Acquire) {
            return Err("远端文件已有新版本，当前仅能查看已缓存范围".into());
        }
        let link = transport.map_err(|_| "离线 · 此范围尚未缓存")?;
        return read(&link.rpc, &key, &slot, payload, &q, allow)
            .await
            .map(Response::new);
    }
    let rpc_link = transport?.rpc;
    if op == "sampling" || op == "bins" {
        return receive(&rpc_link, &key, &slot, payload)
            .await
            .map(Response::new);
    }
    if !matches!(
        op.as_str(),
        "status"
            | "catalog"
            | "timeline"
            | "expression"
            | "spectrum"
            | "memory"
            | "drop"
            | "abort"
            | "supersede"
    ) {
        return Err("未知的波形命令".into());
    }
    let mut result = rpc(&rpc_link, payload).await?;
    if op == "timeline" && result.is_number() {
        slot.modified.store(true, Ordering::Release);
    }
    if op == "status" {
        if result["changed"] == true {
            slot.stale.store(true, Ordering::Release);
        }
        result["cache"] = stats();
    }
    msg(result)
}
