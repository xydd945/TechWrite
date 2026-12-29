//! Retain the numeric spectrum in the authorized host. Panning/zooming
//! requests extrema for physical pixels; exact bins remain available to
//! markers and export. Desktop samples use an explicit binary upload.
use super::{owner, Slot, Waves, Work, MIB};
use dw_wave::spectrum::{Channel, Complex64, Engine, IndexedSpectrum, Settings};
use dw_wave::{Sampling, Tick, Trace, TraceSource, CANCELLED};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use std::time::Instant;
use tauri::{
    ipc::{InvokeBody, JavaScriptChannelId, Request, Response},
    State, WebviewWindow,
};
use uuid::Uuid;

pub(super) const LOCAL: &str = "samples";
pub(super) struct Store {
    pub(super) local: Arc<Slot>,
    engine: Engine,
    items: Mutex<HashMap<Uuid, IndexedSpectrum>>,
    epoch: AtomicU64,
}
impl Default for Store {
    fn default() -> Self {
        Self {
            local: Arc::new(Slot::new()),
            engine: Engine::default(),
            items: Mutex::default(),
            epoch: AtomicU64::new(0),
        }
    }
}
impl Store {
    pub(super) fn clear(&self) {
        self.epoch.fetch_add(1, Ordering::Release);
        self.engine.clear();
        self.items.lock().unwrap().clear();
        for stop in self.local.analyses.lock().unwrap().values() {
            stop.store(true, Ordering::Release);
        }
    }
    fn publish(
        &self,
        id: Uuid,
        mut spectrum: IndexedSpectrum,
        epoch: u64,
        budget: usize,
    ) -> Result<Value, String> {
        let mut items = self.items.lock().map_err(|e| e.to_string())?;
        if epoch != self.epoch.load(Ordering::Acquire) {
            return Err(CANCELLED.into());
        }
        if items.contains_key(&id) {
            return Err("频谱任务已存在".into());
        }
        let mut total =
            items.values().map(IndexedSpectrum::bytes).sum::<usize>() + spectrum.bytes();
        if total > budget {
            // Only evict rebuildable acceleration data. Do not reduce the number
            // of overlays that fit or discard the user's exact bins.
            let indexes = items
                .values()
                .map(IndexedSpectrum::index_bytes)
                .sum::<usize>()
                + spectrum.index_bytes();
            if total - indexes > budget {
                return Err("叠加频谱达到内存预算，请关闭未使用的频谱或调整内存设置".into());
            }
            for old in items.values_mut() {
                total -= old.index_bytes();
                old.discard_index();
                if total <= budget {
                    break;
                }
            }
            if total > budget {
                spectrum.discard_index();
            }
        }
        let reply = json!({"id":id.to_string(),"info":spectrum.data().info,"bytes":spectrum.bytes(),"bins":spectrum.data().bins.len()});
        items.insert(id, spectrum);
        Ok(reply)
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Query {
    task: String,
    session: String,
    memory_mib: u32,
    settings: Settings,
    #[serde(default)]
    complex: bool,
    source: Option<Source>,
    events: Option<JavaScriptChannelId>,
}
#[derive(Deserialize)]
struct Source {
    version: String,
    revision: u64,
    from: String,
    to: String,
    sampling: Sampling,
    channels: Vec<Channel>,
}
fn unpack(body: &[u8]) -> Result<(Query, &[u8]), String> {
    let n = body.get(..4).ok_or("缺少频谱配置")?;
    let length = u32::from_le_bytes(n.try_into().unwrap()) as usize;
    if length > 65536 {
        return Err("频谱配置无效".into());
    }
    let settings = body.get(4..length + 4).ok_or("缺少频谱配置")?;
    let q: Query = serde_json::from_slice(settings).map_err(|e| format!("无法读取频谱配置 {e}"))?;
    if q.session != LOCAL || q.source.is_some() || q.events.is_some() {
        return Err("外部采样不能绑定到文件会话".into());
    }
    let raw = body
        .get((length + 4).next_multiple_of(8)..)
        .ok_or("频谱样本缺失")?;
    let stride = if q.complex { 16 } else { 8 };
    if raw.len() % stride != 0 {
        return Err("采样字节数错误".into());
    }
    Ok((q, raw))
}
fn input(trace: &Trace, s: &Source) -> Result<(Tick, Tick), String> {
    if trace.version() != s.version || trace.revision() != s.revision {
        return Err("波形编辑版本已切换".into());
    }
    Ok((
        Tick(s.from.parse().map_err(|_| "起点无效")?),
        Tick(s.to.parse().map_err(|_| "终点无效")?),
    ))
}
#[tauri::command]
pub async fn trace_spectrum(
    window: WebviewWindow,
    waves: State<'_, Waves>,
    request: Request<'_>,
) -> Result<Value, String> {
    owner(&window)?;
    let store = waves.spectra.clone();
    let epoch = store.epoch.load(Ordering::Acquire);
    let (query, raw) = match request.body() {
        InvokeBody::Json(json) => {
            let q: Query =
                serde_json::from_value(json.clone()).map_err(|e| format!("频谱选项无效 {e}"))?;
            if q.source.is_none() || q.session == LOCAL {
                return Err("缺少文件采样条件".into());
            }
            (q, &[][..])
        }
        InvokeBody::Raw(bytes) => unpack(bytes)?,
    };
    let slot = if query.session == LOCAL {
        store.local.clone()
    } else {
        waves.get(&query.session)?
    };
    let work = Work::register(slot.clone(), &query.task)?;
    let limit = (query.memory_mib.clamp(1, 2048) as usize) * (MIB as usize);
    let step = if query.complex { 16 } else { 8 };
    if raw.len() / step > limit / 64 {
        return Err("采样点数超出分析内存预算，请缩短区间或调整内存设置".into());
    }
    let channel: Option<tauri::ipc::Channel<String>> =
        query.events.map(|v| v.channel_on(window.as_ref().clone()));
    let _permit = waves
        .background
        .clone()
        .acquire_owned()
        .await
        .map_err(|e| e.to_string())?;
    let owned = raw.to_vec();
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = _permit;
        let stopped = || work.interrupted() || store.epoch.load(Ordering::Acquire) != epoch;
        if stopped() {
            return Err(CANCELLED.into());
        }
        let result = if let Some(s) = query.source {
            let src = slot.source(&s.version)?;
            let (from, to) = input(src, &s)?;
            let mut last = Instant::now();
            let spec = store.engine.from_trace(
                src,
                from,
                to,
                &s.sampling,
                &s.channels,
                &query.settings,
                limit,
                &stopped,
                |at| {
                    if last.elapsed().as_millis() >= 105 {
                        if let Some(ch) = &channel {
                            if ch.send(at.0.to_string()).is_err() {
                                work.cancel.store(true, Ordering::Release);
                            }
                        }
                        last = Instant::now();
                    }
                },
            )?;
            input(src, &s)?;
            spec
        } else {
            let at = Instant::now();
            let get = |b: &[u8]| f64::from_le_bytes(b.try_into().unwrap());
            let values: Vec<_> = owned
                .chunks_exact(step)
                .map(|b| {
                    Complex64::new(get(&b[..8]), if query.complex { get(&b[8..]) } else { 0. })
                })
                .collect();
            drop(owned);
            let conversion = at.elapsed().as_micros() as u64;
            let mut result =
                store
                    .engine
                    .transform(values, query.complex, &query.settings, limit, &stopped)?;
            result.info.samples_us = conversion;
            result
        };
        if stopped() {
            return Err(CANCELLED.into());
        }
        let indexed = result.indexed();
        if stopped() {
            return Err(CANCELLED.into());
        }
        store.publish(work.key, indexed, epoch, limit)
    })
    .await
    .map_err(|e| format!("频谱计算中断 {e}"))?
}
#[tauri::command(async)]
pub fn trace_bins(
    window: WebviewWindow,
    waves: State<Waves>,
    id: String,
    lo: usize,
    hi: usize,
    pixels: usize,
) -> Result<Response, String> {
    owner(&window)?;
    let id = Uuid::parse_str(&id).map_err(|_| "频谱标识无效")?;
    let spectrum = waves
        .spectra
        .items
        .lock()
        .map_err(|e| e.to_string())?
        .get(&id)
        .cloned()
        .ok_or("该频谱已释放")?;
    if hi <= lo || hi > spectrum.data().bins.len() || pixels > 65536 {
        return Err("频谱范围无效".into());
    }
    let mut output = Vec::new();
    if pixels == 0 {
        if hi - lo > 131072 {
            return Err("请分段读取频谱".into());
        }
        output.reserve((hi - lo) * 8);
        for value in &spectrum.data().bins[lo..hi] {
            output.extend_from_slice(&value.to_le_bytes());
        }
    } else {
        let points = spectrum.plot(lo, hi, pixels)?;
        output.reserve(points.len() * 16);
        for (i, value) in points {
            output.extend_from_slice(&(i as f64).to_le_bytes());
            output.extend_from_slice(&value.to_le_bytes());
        }
    }
    Ok(Response::new(output))
}
#[tauri::command]
pub fn trace_spectrum_drop(
    window: WebviewWindow,
    waves: State<Waves>,
    id: String,
) -> Result<(), String> {
    owner(&window)?;
    let id = Uuid::parse_str(&id).map_err(|_| "频谱标识无效")?;
    waves
        .spectra
        .items
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&id);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    use dw_wave::spectrum::Spectrum;

    #[test]
    fn overlay_budget_discards_only_rebuildable_extrema() {
        let store = Store::default();
        let n = 1 << 16;
        let make = || {
            Spectrum {
                info: Default::default(),
                bins: (0..n).map(|i| (i % 43) as f64).collect(),
            }
            .indexed()
        };
        let raw_bytes = n * size_of::<f64>();
        let ids = [Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4()];
        let budget = raw_bytes * 2;
        store.publish(ids[0], make(), 0, budget).unwrap();
        let reader = store.items.lock().unwrap()[&ids[0]].clone();
        assert!(reader.index_bytes() > 0);
        store.publish(ids[1], make(), 0, budget).unwrap();
        assert!(store.publish(ids[2], make(), 0, budget).is_err());
        let items = store.items.lock().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(
            items.values().map(IndexedSpectrum::bytes).sum::<usize>(),
            budget
        );
        for value in items.values() {
            assert_eq!(value.data().bins, reader.data().bins);
            assert_eq!(value.plot(500, n - 1, 480), reader.plot(500, n - 1, 480));
        }
    }
}
