//! Optional waveform queries on an authenticated workbench connection.
//! Each source is opened read-only. No listener, process-wide file path,
//! server-side disk index or detached task survives the SSH stdio channel.
use crate::{paths, wire::Output};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use dw_wave::{
    memory::{address, MemoryImage, WritePort},
    spectrum::{Channel, Engine, Settings, Spectrum},
    Action, Edit, Fetch, Policy, ReadKind, RequestId, Sampling, SignalId, Tick, Trace, TraceSource,
    CANCELLED,
};
use remote_proto::{Request, RpcError};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{sync_channel, SyncSender},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
type Reply = Result<Value, String>;
type Work = Box<dyn FnOnce() + Send>;
const CHUNK: usize = 1024 * 1024;
const TRANSFER_LIMIT: usize = 128 * 1024 * 1024;
const MEMORY: usize = 128 << 20;

fn worker(name: &str) -> Result<SyncSender<Work>, String> {
    let (tx, rx) = sync_channel::<Work>(12);
    std::thread::Builder::new()
        .name(name.into())
        .spawn(move || {
            while let Ok(job) = rx.recv() {
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(job));
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(tx)
}
fn text<'a>(v: &'a Value, key: &str) -> Result<&'a str, String> {
    v[key].as_str().ok_or_else(|| format!("缺少 {key}"))
}
fn identifier(v: &Value, key: &str) -> Result<String, String> {
    let id = text(v, key)?;
    if id.is_empty()
        || id.len() > 128
        || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("波形会话标识无效".into());
    }
    Ok(id.to_owned())
}
fn number(v: &Value, key: &str) -> Result<u64, String> {
    text(v, key)?
        .parse()
        .map_err(|_| format!("{key} 需要整数刻度"))
}
fn param<T: DeserializeOwned>(v: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(v[key].clone()).map_err(|_| format!("参数 {key} 无效"))
}
fn json<T: Serialize>(obj: T) -> Reply {
    serde_json::to_value(obj).map_err(|e| e.to_string())
}
struct Packet {
    bytes: Vec<u8>,
    at: Instant,
}
struct Active {
    start: Instant,
    stop: Arc<AtomicBool>,
    src: OnceLock<Arc<Trace>>,
    failures: Mutex<Option<String>>,
    marks: Mutex<HashMap<String, Arc<AtomicBool>>>,
    packets: Mutex<HashMap<u64, Packet>>,
    sequence: AtomicU64,
    spectra: Mutex<HashMap<String, Arc<Spectrum>>>,
    memories: Mutex<HashMap<String, Arc<MemoryImage>>>,
    fft: Engine,
    mem: usize,
}
impl Active {
    fn new(mem: usize) -> Self {
        Self {
            start: Instant::now(),
            stop: Default::default(),
            src: OnceLock::new(),
            failures: Default::default(),
            marks: Default::default(),
            packets: Default::default(),
            sequence: AtomicU64::new(1),
            spectra: Default::default(),
            memories: Default::default(),
            fft: Engine::default(),
            mem,
        }
    }
    fn open(self: &Arc<Self>, p: &Value, scan: SyncSender<Work>) -> Reply {
        let path = paths::validate(text(p, "path")?).map_err(|_| "请使用远端绝对路径")?;
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(ext.as_str(), "fst" | "vcd") {
            return Err("仅限远端 VCD/FST 波形".into());
        }
        if !path.metadata().is_ok_and(|m| m.is_file()) {
            return Err("远端波形不存在或不是普通文件".into());
        }
        let trace = Trace::open(
            &path,
            Policy {
                memory_bytes: self.mem,
                ..Default::default()
            },
            self.stop.clone(),
        )?;
        if self.stop.load(Ordering::Acquire) {
            return Err(CANCELLED.into());
        }
        let _ = self.src.set(trace.clone());
        let cat = trace.catalog();
        let head = json!({"kind":"catalog","name":path.file_name().unwrap_or_default().to_string_lossy(),
            "count":cat.signals.len(),"unit":cat.unit,"seconds":cat.seconds,"version":trace.version()});
        let slot = self.clone();
        scan.try_send(Box::new(move || {
            if let Err(error) = trace.scan(|_| {}) {
                *slot.failures.lock().unwrap() = Some(error);
            }
        }))
        .map_err(|_| "远端索引队列已满")?;
        Ok(head)
    }
    fn pack(&self, bytes: Vec<u8>) -> Reply {
        if bytes.len() > TRANSFER_LIMIT {
            return Err("请将查询拆分为较小批次".into());
        }
        let data = lz4_flex::block::compress_prepend_size(&bytes);
        let total = data.len();
        let first = STANDARD.encode(&data[..total.min(CHUNK)]);
        let token = if total > CHUNK {
            let key = self.sequence.fetch_add(1, Ordering::Relaxed);
            let mut map = self.packets.lock().unwrap();
            map.retain(|_, v| v.at.elapsed() < Duration::from_secs(90));
            if map.values().map(|v| v.bytes.len()).sum::<usize>() + total > 2 * TRANSFER_LIMIT {
                return Err("等待其他传输完成".into());
            }
            map.insert(
                key,
                Packet {
                    bytes: data,
                    at: Instant::now(),
                },
            );
            Some(key)
        } else {
            None
        };
        Ok(json!({"encoding":"lz4","size":bytes.len(),"total":total,"bytes":first,"token":token}))
    }
    fn part(&self, p: &Value) -> Reply {
        let key: u64 = param(p, "token")?;
        let offset: usize = param(p, "offset")?;
        let mut map = self.packets.lock().unwrap();
        let packet = map.get_mut(&key).ok_or("远端传输已结束")?;
        if offset >= packet.bytes.len() {
            return Err("分块位置无效".into());
        }
        packet.at = Instant::now();
        let end = (offset + CHUNK).min(packet.bytes.len());
        let result = STANDARD.encode(&packet.bytes[offset..end]);
        if end == packet.bytes.len() {
            map.remove(&key);
        }
        Ok(json!({"bytes":result,"offset":offset}))
    }
    fn execute(&self, op: &str, p: &Value, cancel: &AtomicBool) -> Reply {
        let src = self.src.get().ok_or("远端波形目录未就绪")?;
        let revision = src.revision();
        if text(p, "version")? != src.version() {
            return Err("远端波形版本不一致".into());
        }
        let stop = || self.stop.load(Ordering::Acquire) || cancel.load(Ordering::Acquire);
        if stop() {
            return Err(CANCELLED.into());
        }
        if op == "chunk" {
            return self.part(p);
        }
        if op == "status" {
            let changed = src.changed();
            if let Some(e) = self.failures.lock().unwrap().as_ref() {
                return Err(e.clone());
            }
            return Ok(
                json!({"kind":"index","progress":src.progress(),"revision":revision,"changed":changed,"elapsedUs":self.start.elapsed().as_micros()}),
            );
        }
        if op == "catalog" {
            let offset: usize = param(p, "start")?;
            let items = &src.catalog().signals;
            if offset > items.len() {
                return Err("目录游标无效".into());
            }
            return json(&items[offset..items.len().min(offset + 1024)]);
        }
        if op == "supersede" {
            src.supersede(param(p, "request")?);
            return Ok(Value::Null);
        }
        if op == "drop" {
            let task = identifier(p, "id")?;
            self.spectra.lock().unwrap().remove(&task);
            self.memories.lock().unwrap().remove(&task);
            return Ok(Value::Null);
        }
        src.check()?;
        if p["revision"].as_u64() != Some(revision) {
            return Err("远端波形编辑版本已改变".into());
        }
        if op == "timeline" {
            let action = match text(p, "operation")? {
                "time" => return Ok(json!(src.sample_time(number(p, "at")?)?.0.to_string())),
                "index" => return Ok(json!(src.sample_index(Tick(number(p, "at")?))?.to_string())),
                "write" => Action::Write(Edit {
                    signal: param(p, "signal")?,
                    first: number(p, "at")?,
                    last: number(p, "last")?,
                    values: param(p, "values")?,
                }),
                "undo" => Action::Undo,
                "redo" => Action::Redo,
                _ => return Err("时间操作无效".into()),
            };
            return json(src.edit(revision, action)?);
        }
        let result = match op {
            "expression" => json(src.define(param(p, "program")?)?),
            "query" => {
                let mut signals: Vec<SignalId> = param(p, "signals")?;
                signals.sort_unstable();
                signals.dedup();
                let pixels: u32 = param(p, "pixels")?;
                if signals.is_empty() || signals.len() > 4096 || pixels > 65536 {
                    return Err("请分批查询信号".into());
                }
                let q = Fetch {
                    signals,
                    mode: param::<ReadKind>(p, "mode")?,
                    pixels,
                    request: param::<RequestId>(p, "request")?,
                    from: Tick(number(p, "from")?),
                    to: Tick(number(p, "to")?),
                };
                let t = Instant::now();
                let batch = src.query(&q)?;
                if stop() {
                    return Err(CANCELLED.into());
                }
                self.pack(batch.encode(t.elapsed().as_micros() as u64).0)
            }
            "sampling" => {
                let input: Sampling = param(p, "input")?;
                let from = Tick(number(p, "from")?);
                let to = Tick(number(p, "to")?);
                let ids: Vec<SignalId> = param(p, "signals")?;
                let start = Instant::now();
                match text(p, "method")? {
                    "page" => {
                        let values = input.sample(src, from, to, &ids, &stop)?;
                        self.pack(values.encode(start.elapsed().as_micros() as u64).0)
                    }
                    "count" => self.pack(input.count(src, from, to, &stop)?.to_le_bytes().to_vec()),
                    "directory" => {
                        let spans = input.directory(src, from, to, &ids, &stop, |_| {})?;
                        let mut body = Vec::with_capacity(16 + 24 * spans.len());
                        body.extend_from_slice(b"DWI1");
                        body.extend_from_slice(&(spans.len() as u32).to_le_bytes());
                        body.extend_from_slice(&(start.elapsed().as_micros() as u64).to_le_bytes());
                        for span in spans {
                            for value in [span.first, span.last, span.count] {
                                body.extend_from_slice(&value.to_le_bytes());
                            }
                        }
                        self.pack(body)
                    }
                    _ => Err("未知采样操作".into()),
                }
            }
            "spectrum" => {
                let task = identifier(p, "task")?;
                let params = &p["source"];
                let a = Tick(number(params, "from")?);
                let b = Tick(number(params, "to")?);
                let sampling: Sampling = param(params, "sampling")?;
                let channels: Vec<Channel> = param(params, "channels")?;
                let settings: Settings = param(p, "settings")?;
                let result = self.fft.from_trace(
                    src,
                    a,
                    b,
                    &sampling,
                    &channels,
                    &settings,
                    self.mem,
                    &stop,
                    |_| {},
                )?;
                let bytes = result.bins.capacity() * 8;
                let reply =
                    json!({"id":task,"info":result.info,"bins":result.bins.len(),"bytes":bytes});
                let mut map = self.spectra.lock().unwrap();
                if map.values().map(|v| v.bins.capacity() * 8).sum::<usize>() + bytes > self.mem {
                    return Err("远端频谱预算已满".into());
                }
                map.insert(task, Arc::new(result));
                Ok(reply)
            }
            "bins" => {
                let key = identifier(p, "id")?;
                let spectrum = self
                    .spectra
                    .lock()
                    .unwrap()
                    .get(&key)
                    .cloned()
                    .ok_or("频谱已释放")?;
                let a: usize = param(p, "lo")?;
                let b: usize = param(p, "hi")?;
                let pixels: usize = param(p, "pixels")?;
                if a >= b
                    || b > spectrum.bins.len()
                    || pixels > 65536
                    || pixels == 0 && b - a > 131072
                {
                    return Err("频谱区间无效".into());
                }
                let mut buffer = vec![];
                if pixels == 0 {
                    for v in &spectrum.bins[a..b] {
                        buffer.extend_from_slice(&v.to_le_bytes());
                    }
                } else {
                    for (i, v) in spectrum.plot(a, b, pixels)? {
                        buffer.extend_from_slice(&(i as f64).to_le_bytes());
                        buffer.extend_from_slice(&v.to_le_bytes());
                    }
                }
                self.pack(buffer)
            }
            "memory" => {
                if text(p, "operation")? == "build" {
                    let task = identifier(p, "task")?;
                    let port: WritePort = param(p, "port")?;
                    let budget = self.mem / 2;
                    let image = MemoryImage::build(src, port, budget, &stop, |_| {})?;
                    let response = json!({"id":task,"info":image.info});
                    let mut map = self.memories.lock().unwrap();
                    if map.len() >= 2 {
                        return Err("请关闭未使用的远端内存索引".into());
                    }
                    map.insert(task, Arc::new(image));
                    Ok(response)
                } else {
                    let key = identifier(p, "id")?;
                    let image = self
                        .memories
                        .lock()
                        .unwrap()
                        .get(&key)
                        .cloned()
                        .ok_or("内存索引已释放")?;
                    let time = Tick(number(p, "time")?);
                    if text(p, "operation")? == "find" {
                        let hit = image.find(
                            src,
                            address(text(p, "from")?)?,
                            address(text(p, "to")?)?,
                            time,
                            text(p, "value")?,
                            &stop,
                        )?;
                        json(hit.map(|a| a.to_string()))
                    } else if text(p, "operation")? == "read" {
                        let inputs: Vec<String> = param(p, "keys")?;
                        if inputs.len() > 4096 || inputs.len() * image.info.width as usize > 4 << 20
                        {
                            return Err("请分批读取内存".into());
                        }
                        let addrs = inputs
                            .iter()
                            .map(|s| address(s))
                            .collect::<Result<Vec<_>, _>>()?;
                        let current = image.read(src, &addrs, time, &stop)?;
                        let prior = if p["previous"].is_null() {
                            None
                        } else {
                            Some(image.read(src, &addrs, Tick(number(p, "previous")?), &stop)?)
                        };
                        Ok(json!({"current":current,"prior":prior}))
                    } else {
                        Err("内存操作无效".into())
                    }
                }
            }
            _ => Err("不支持的远端波形操作".into()),
        };
        if stop() {
            return Err(CANCELLED.into());
        }
        if src.revision() != revision {
            return Err("远端编辑版本已改变".into());
        }
        src.check()?;
        result
    }
}
fn reply(out: &Output, r: &Request, result: Reply) {
    match result {
        Ok(v) => out.respond(&r.id, &v),
        Err(error) => out.error(&r.id, RpcError::io(error)),
    }
}

pub struct Service {
    resources: HashMap<String, Arc<Active>>,
    view: SyncSender<Work>,
    analysis: SyncSender<Work>,
    scans: SyncSender<Work>,
}
impl Service {
    pub fn start() -> Result<Self, String> {
        Ok(Self {
            resources: HashMap::new(),
            view: worker("trace-viewport")?,
            analysis: worker("trace-analysis")?,
            scans: worker("trace-index")?,
        })
    }
    pub fn submit(&mut self, r: Request, out: Output) {
        let id = r.id.clone();
        let sink = out.clone();
        if let Err(error) = self.prepare(r, out) {
            sink.error(&id, RpcError::invalid_params(error));
        }
    }
    fn prepare(&mut self, r: Request, out: Output) -> Result<(), String> {
        let p = &r.params;
        let op = text(p, "op")?.to_string();
        if op == "features" {
            out.respond(&r.id,&json!({"api":1,"source":["vcd","fst"],"codec":"DWV3","compression":"lz4",
               "operations":["edit","expression","sampling","memory","spectrum"],"remoteDisk":false}));
            return Ok(());
        }
        let key = identifier(p, "session")?;
        if op == "close" {
            if let Some(item) = self.resources.remove(&key) {
                item.stop.store(true, Ordering::Release);
            }
            out.respond(&r.id, &json!({}));
            return Ok(());
        }
        if op == "open" {
            if self.resources.contains_key(&key) {
                return Err("波形会话已存在".into());
            }
            let budget = (p["memoryMib"].as_u64().unwrap_or(96).clamp(1, 256) as usize) * (1 << 20);
            let total = self.resources.values().map(|s| s.mem).sum::<usize>();
            if total + budget > 4 * MEMORY {
                return Err("远端工作区内存预算不足，请先关闭旧波形".into());
            }
            let slot = Arc::new(Active::new(budget));
            let task = slot.clone();
            let scans = self.scans.clone();
            self.view
                .try_send(Box::new(move || {
                    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        task.open(&r.params, scans)
                    }))
                    .unwrap_or_else(|_| Err("打开远端波形失败".into()));
                    if result.is_err() {
                        task.stop.store(true, Ordering::Release);
                    }
                    reply(&out, &r, result);
                }))
                .map_err(|_| "远端打开请求过多")?;
            self.resources
                .retain(|_, t| !t.stop.load(Ordering::Relaxed));
            self.resources.insert(key, slot);
            return Ok(());
        }
        let slot = self
            .resources
            .get(&key)
            .cloned()
            .ok_or("远端波形会话已结束")?;
        if op == "abort" {
            let task = identifier(p, "task")?;
            if let Some(flag) = slot.marks.lock().unwrap().get(&task) {
                flag.store(true, Ordering::Release);
            }
            out.respond(&r.id, &json!({}));
            return Ok(());
        }
        if op == "supersede" {
            reply(&out, &r, slot.execute(&op, p, &AtomicBool::new(false)));
            return Ok(());
        }
        let marker = if p["task"].is_string() {
            Some(identifier(p, "task")?)
        } else {
            None
        };
        let aborted = Arc::new(AtomicBool::new(false));
        if let Some(task) = &marker {
            let mut map = slot.marks.lock().unwrap();
            if map.contains_key(task) {
                return Err("分析任务重复".into());
            }
            map.insert(task.clone(), aborted.clone());
        }
        let background = matches!(op.as_str(), "sampling" | "spectrum" | "memory")
            || op == "query" && p["mode"] == "raw";
        let tx = if background {
            &self.analysis
        } else {
            &self.view
        };
        let run = slot.clone();
        let ticket = marker.clone();
        tx.try_send(Box::new(move || {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                run.execute(&op, &r.params, &aborted)
            }))
            .unwrap_or_else(|_| Err("远端波形请求异常".into()));
            if let Some(id) = ticket {
                run.marks.lock().unwrap().remove(&id);
            }
            reply(&out, &r, result);
        }))
        .map_err(|_| {
            if let Some(id) = marker {
                slot.marks.lock().unwrap().remove(&id);
            }
            "远端查询过多，请重试".to_string()
        })
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        for slot in self.resources.values() {
            slot.stop.store(true, Ordering::Release);
        }
    }
}
