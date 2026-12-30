//! Per-workspace foreground reads and bounded background indexing.
use crate::{canonical_workspace, display_path, ensure_inside, AppState};
use dw_wave::{CacheMode, Fetch, Policy, ReadKind, RequestId, SignalId, Tick, Trace, TraceSource};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::Instant;
use tauri::{
    ipc::{Channel, Response},
    AppHandle, Manager, State, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::Semaphore;
use uuid::Uuid;
mod cache_ledger;
pub mod fsdb;
pub mod memory;
pub mod spectrum;
const MIB: u64 = 1 << 20;
struct Slot {
    stop: Arc<AtomicBool>,
    trace: OnceLock<Arc<Trace>>,
    queries: AtomicU64,
    bytes: AtomicU64,
    discarded: AtomicU64,
    opened: Instant,
    ended: tokio::sync::watch::Sender<bool>,
    interrupt: tokio::sync::Notify,
    analyses: Mutex<HashMap<Uuid, Arc<AtomicBool>>>,
    images: Mutex<HashMap<Uuid, Arc<dw_wave::memory::MemoryImage>>>,
    idle: tokio::sync::Notify,
    converted: OnceLock<fsdb::Temp>,
}
impl Slot {
    fn new() -> Self {
        Self {
            stop: Arc::new(AtomicBool::new(false)),
            trace: OnceLock::new(),
            queries: AtomicU64::new(0),
            bytes: AtomicU64::new(0),
            discarded: AtomicU64::new(0),
            opened: Instant::now(),
            ended: tokio::sync::watch::channel(false).0,
            interrupt: tokio::sync::Notify::new(),
            analyses: Mutex::new(HashMap::new()),
            images: Mutex::new(HashMap::new()),
            idle: tokio::sync::Notify::new(),
            converted: OnceLock::new(),
        }
    }
    fn source(&self, version: &str) -> Result<&Arc<Trace>, String> {
        let src = self.trace.get().ok_or("波形目录未就绪")?;
        if src.version() != version {
            return Err("波形版本不匹配".into());
        }
        Ok(src)
    }
}
#[derive(Clone)]
pub struct Waves {
    pub(crate) remote: Arc<crate::remote::traces::Directory>,
    spectra: Arc<spectrum::Store>,
    jobs: Arc<Mutex<HashMap<String, Arc<Slot>>>>,
    grants: Arc<Mutex<HashMap<String, PathBuf>>>,
    builds: Arc<Semaphore>,
    foreground: Arc<Semaphore>,
    background: Arc<Semaphore>,
}
impl Default for Waves {
    fn default() -> Self {
        Self {
            spectra: Default::default(),
            remote: Default::default(),
            jobs: Default::default(),
            grants: Default::default(),
            builds: Arc::new(Semaphore::new(2)),
            foreground: Arc::new(Semaphore::new(3)),
            background: Arc::new(Semaphore::new(2)),
        }
    }
}
impl Waves {
    fn get(&self, id: &str) -> Result<Arc<Slot>, String> {
        self.jobs
            .lock()
            .map_err(|e| e.to_string())?
            .get(id)
            .cloned()
            .ok_or_else(|| "波形会话已释放".to_owned())
    }
    pub fn clear(&self) {
        self.spectra.clear();
        self.remote.clear();
        self.grants.lock().unwrap().clear();
        let removed = std::mem::take(&mut *self.jobs.lock().unwrap());
        for item in removed.values() {
            item.stop.store(true, Ordering::Release);
            item.interrupt.notify_one();
        }
    }
}
fn owner(w: &WebviewWindow) -> Result<(), String> {
    if w.label() != "main" {
        return Err("波形请求须由工作台发起".into());
    }
    Ok(())
}
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    disk: bool,
    memory_mib: Option<u64>,
    disk_mib: Option<u64>,
    reserve_mib: Option<u64>,
}
struct CacheLocation {
    base: PathBuf,
    cfg: PathBuf,
    directory: PathBuf,
    available: bool,
}

fn paths(app: &AppHandle, root: &Path) -> Result<CacheLocation, String> {
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let name = format!("{:x}", Sha256::digest(root.as_os_str().as_encoded_bytes()));
    let cfg = base.join("wave-folders").join(format!("{name}.json"));
    // If a selected disk goes away, do not silently fill the system drive.
    let default = base.join("cache");
    let (folder, available) = if cfg.try_exists().unwrap_or(true) {
        match std::fs::read(&cfg)
            .ok()
            .and_then(|v| serde_json::from_slice::<PathBuf>(&v).ok())
            .filter(|p| p.is_absolute())
        {
            Some(dir) => {
                let ok = dir.is_dir();
                (dir, ok)
            }
            None => (default, false),
        }
    } else {
        (default, true)
    };
    Ok(CacheLocation {
        base,
        cfg,
        directory: folder.join("DigWriterWaves").join(name),
        available,
    })
}
pub(crate) fn policy(app: &AppHandle, root: &Path, p: Preferences) -> Result<Policy, String> {
    let CacheLocation {
        base,
        directory,
        available,
        ..
    } = paths(app, root)?;
    let policy = Policy {
        directory,
        mode: if p.disk && available {
            CacheMode::Disk
        } else {
            CacheMode::Memory
        },
        memory_bytes: (p.memory_mib.unwrap_or(128).clamp(1, 4096) * MIB) as usize,
        disk_bytes: p.disk_mib.unwrap_or(3072).saturating_mul(MIB),
        reserve_bytes: p
            .reserve_mib
            .unwrap_or(28 * 1024)
            .max(512)
            .saturating_mul(MIB),
    };
    // Disposable accounting must never prevent opening a recording.
    let _ = cache_ledger::remember(&base, root, &policy);
    Ok(policy)
}
#[tauri::command(async)]
pub fn trace_cache(
    window: WebviewWindow,
    state: State<AppState>,
    action: String,
    entry: Option<String>,
    waves: State<Waves>,
) -> Result<Value, String> {
    owner(&window)?;
    let root = canonical_workspace(&state)?;
    let app = window.app_handle();
    let CacheLocation {
        base,
        cfg,
        directory: folder,
        available,
    } = paths(app, &root)?;
    match action.as_str() {
        "list" | "clearEntry" => {
            let clear = if action == "clearEntry" {
                Some(entry.as_deref().ok_or("缺少缓存标识")?)
            } else {
                None
            };
            let active = waves.jobs.lock().unwrap().len() + waves.remote.len();
            return cache_ledger::inventory(&base, &folder, active, clear);
        }
        "choose" => {
            if let Some(dir) = app
                .dialog()
                .file()
                .blocking_pick_folder()
                .and_then(|v| v.into_path().ok())
            {
                let real = dir.canonicalize().map_err(|e| e.to_string())?;
                if !real.is_dir() {
                    return Err("请选择缓存目录".into());
                }
                std::fs::create_dir_all(cfg.parent().unwrap()).map_err(|e| e.to_string())?;
                crate::document_io::atomic(
                    &cfg,
                    &serde_json::to_vec(&real).map_err(|e| e.to_string())?,
                )?;
            }
        }
        "default" => {
            if cfg.is_file() {
                std::fs::remove_file(&cfg).map_err(|e| e.to_string())?;
            }
        }
        "clear" => {
            if !available {
                return Err("缓存位置不可用，请检查磁盘或重新选择目录".into());
            }
            if waves.remote.len() > 0 || !waves.jobs.lock().unwrap().is_empty() {
                return Err("请先关闭此工程的波形会话".into());
            }
            dw_wave::clear_cache(&folder)?;
        }
        "inspect" => {}
        _ => return Err("缓存操作无效".into()),
    }
    let CacheLocation {
        directory: folder,
        available,
        ..
    } = paths(app, &root)?;
    Ok(
        json!({"available":available,"path":display_path(&folder),"usage":dw_wave::cache_usage(&folder),"active":waves.jobs.lock().unwrap().len()+waves.remote.len()}),
    )
}
#[tauri::command(async)]
pub fn trace_pick(
    window: WebviewWindow,
    waves: State<Waves>,
    state: State<AppState>,
) -> Result<Option<Value>, String> {
    owner(&window)?;
    let before = canonical_workspace(&state)?;
    let Some(input) = window
        .app_handle()
        .dialog()
        .file()
        .add_filter("波形记录", &["vcd", "fst", "fsdb"])
        .blocking_pick_file()
        .and_then(|p| p.into_path().ok())
    else {
        return Ok(None);
    };
    if before != canonical_workspace(&state)? {
        return Err("工程已切换".into());
    }
    let path = input.canonicalize().map_err(|e| e.to_string())?;
    let bytes = path.metadata().map_err(|e| e.to_string())?.len();
    let ticket = Uuid::new_v4().to_string();
    let label = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let mut grants = waves.grants.lock().map_err(|e| e.to_string())?;
    grants.clear();
    grants.insert(ticket.clone(), path);
    Ok(Some(json!({"ticket":ticket,"name":label,"bytes":bytes})))
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn trace_open(
    window: WebviewWindow,
    state: State<'_, AppState>,
    waves: State<'_, Waves>,
    session: String,
    path: Option<String>,
    ticket: Option<String>,
    fsdb: Option<fsdb::Import>,
    settings: Preferences,
    events: Channel<Value>,
) -> Result<(), String> {
    owner(&window)?;
    Uuid::parse_str(&session).map_err(|_| "波形标识无效")?;
    let root = canonical_workspace(&state)?;
    let app = window.app_handle().clone();
    let path = match (path, ticket) {
        (Some(p), None) if fsdb.as_ref().is_some_and(|s|s.session_id.is_some()) => PathBuf::from(p),
        (Some(p), None) => ensure_inside(Path::new(&p), &state)?,
        (None, Some(t)) => waves
            .grants
            .lock()
            .unwrap()
            .remove(&t)
            .ok_or("选择授权已失效，请重新选择波形文件")?,
        _ => return Err("缺少文件路径或选择授权".into()),
    };
    let settings = policy(window.app_handle(), &root, settings)?;
    if root != canonical_workspace(&state)? {
        return Err("工程已切换".into());
    }
    let manager = waves.inner().clone();
    let slot = Arc::new(Slot::new());
    {
        let mut entries = manager.jobs.lock().map_err(|e| e.to_string())?;
        if entries.contains_key(&session) {
            return Err("会话已存在".into());
        }
        entries.insert(session.clone(), slot.clone());
    }
    tauri::async_runtime::spawn(async move {
        let permit = tokio::select! {
            slot=manager.builds.clone().acquire_owned()=>slot.ok(),
            _=slot.interrupt.notified()=>None
        };
        let Some(permit) = permit else {
            slot.ended.send_replace(true);
            return;
        };
        let job = slot.clone();
        let channel = events.clone();
        let name=path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let mut settings=settings;
        let converted=if let Some(import)=fsdb {
            let ssh=app.state::<crate::ssh::SshState>();
            // A converter does not report its eventual output size. Report
            // elapsed time and actual bytes only, at most twice a second.
            let mut previous = ("", Instant::now());
            let progress = |stage: &'static str, bytes: u64| {
                if stage == previous.0 && previous.1.elapsed().as_millis() < 500 {
                    return;
                }
                previous = (stage, Instant::now());
                if channel.send(json!({"kind":"fsdb", "stage":stage, "bytes":bytes,
                    "seconds":job.opened.elapsed().as_secs()})).is_err()
                {
                    job.stop.store(true, Ordering::Release);
                    job.interrupt.notify_one();
                }
            };
            fsdb::convert(import,&path,ssh.inner(),&settings,&job,progress).await.map(|temp|{
                let file=temp.path();
                let _=job.converted.set(temp);
                settings.mode=CacheMode::Memory;
                file
            })
        }else{Ok(path)};
        let result=tauri::async_runtime::spawn_blocking(move ||->Result<(),String>{
            let path=converted?;
            let _permit=permit;
            if job.stop.load(Ordering::Acquire){return Err(dw_wave::CANCELLED.into());}
            let trace=Trace::open(&path,settings,job.stop.clone())?;
            let catalog=trace.catalog();
            let meta=json!({"kind":"catalog","unit":catalog.unit,"seconds":catalog.seconds,"name":name,
                "count":catalog.signals.len(),"version":trace.version()});
            let _=job.trace.set(trace.clone());
            channel.send(meta).map_err(|_|"界面已关闭")?;
            trace.scan(|status|{
                if channel.send(json!({"kind":"index","progress":status,"elapsedUs":job.opened.elapsed().as_micros() as u64})).is_err(){
                    trace.cancel();
                }
            })
        }).await.unwrap_or_else(|_|Err("波形索引线程异常退出".into()));
        slot.ended.send_replace(true);
        if let Err(e) = result {
            if !slot.stop.load(Ordering::Acquire) {
                let _ = events.send(json!({"kind":"error","message":e}));
            }
            let mut jobs = manager.jobs.lock().unwrap();
            if jobs.get(&session).is_some_and(|x| Arc::ptr_eq(x, &slot)) {
                jobs.remove(&session);
            }
        }
    });
    Ok(())
}
#[tauri::command(async)]
pub fn trace_catalog(
    window: WebviewWindow,
    waves: State<Waves>,
    session: String,
    version: String,
    start: usize,
) -> Result<Value, String> {
    owner(&window)?;
    let slot = waves.get(&session)?;
    let source = slot.source(&version)?;
    let vars = &source.catalog().signals;
    if start > vars.len() {
        return Err("信号目录分页过期".into());
    }
    Ok(json!(&vars[start..(start + 1024).min(vars.len())]))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadRequest {
    version: String,
    signals: Vec<SignalId>,
    #[serde(default)]
    revision: u64,
    from: String,
    to: String,
    pixels: u32,
    request: RequestId,
    mode: ReadKind,
    #[cfg(windows)]
    share: Option<u32>,
}
#[tauri::command]
pub async fn trace_query(
    window: WebviewWindow,
    waves: State<'_, Waves>,
    session: String,
    query: ReadRequest,
) -> Result<Response, String> {
    owner(&window)?;
    let slot = waves.get(&session)?;
    let src = slot.source(&query.version)?.clone();
    let revision = query.revision;
    if src.revision() != revision {
        return Err("波形编辑版本已切换".into());
    }
    let mut ids = query.signals;
    // Validate before reserving the bounded batch. Rendering callers batch the
    // viewport and analysis callers page original events independently.
    ids.sort();
    ids.dedup();
    if ids.is_empty() || ids.len() > 4096 || query.pixels > 65536 {
        return Err("请将波形请求拆分为较小批次".into());
    }
    let request = Fetch {
        signals: ids,
        from: Tick(query.from.parse().map_err(|_| "起点不是整数")?),
        to: Tick(query.to.parse().map_err(|_| "终点不是整数")?),
        pixels: query.pixels,
        request: query.request,
        mode: query.mode,
    };
    if request.mode == ReadKind::View {
        src.supersede(request.request);
    }
    let pool = if request.mode == ReadKind::Raw {
        &waves.background
    } else {
        &waves.foreground
    };
    let permit = pool
        .clone()
        .acquire_owned()
        .await
        .map_err(|e| e.to_string())?;
    let response = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let start = Instant::now();
        let result = match src.query(&request) {
            Ok(r) => r,
            Err(e) => {
                if e == dw_wave::STALE {
                    slot.discarded.fetch_add(1, Ordering::Relaxed);
                }
                return Err(e);
            }
        };
        if src.revision() != revision {
            return Err("波形编辑版本已切换".to_owned());
        }
        let frame = result.encode(start.elapsed().as_micros() as u64);
        if slot.stop.load(Ordering::Acquire) {
            return Err(dw_wave::CANCELLED.to_owned());
        }
        slot.queries.fetch_add(1, Ordering::Relaxed);
        slot.bytes
            .fetch_add(frame.0.len() as u64, Ordering::Relaxed);
        Ok(frame.0)
    })
    .await
    .map_err(|e| format!("波形查询中断 {e}"))??;
    #[cfg(windows)]
    if let Some(ticket) = query.share {
        if response.len() <= 8 * MIB as usize {
            let (tx, rx) = tokio::sync::oneshot::channel();
            window
                .with_webview(move |view| {
                    let info = json!({"traceTicket":ticket}).to_string();
                    let sent = crate::engine_assets::share(view, &response, &info).unwrap_or(false);
                    let _ = tx.send(if sent { Vec::new() } else { response });
                })
                .map_err(|e| e.to_string())?;
            return rx
                .await
                .map(Response::new)
                .map_err(|_| "波形窗口已关闭".into());
        }
    }
    Ok(Response::new(response))
}
#[tauri::command]
pub fn trace_status(
    window: WebviewWindow,
    waves: State<Waves>,
    session: String,
) -> Result<Value, String> {
    owner(&window)?;
    let slot = waves.get(&session)?;
    let progress = slot.trace.get().map(|s| s.progress());
    Ok(
        json!({"progress":progress,"queries":slot.queries.load(Ordering::Relaxed),"bytes":slot.bytes.load(Ordering::Relaxed),
        "discarded":slot.discarded.load(Ordering::Relaxed)}),
    )
}
#[tauri::command]
pub async fn trace_close(
    window: WebviewWindow,
    waves: State<'_, Waves>,
    session: String,
) -> Result<(), String> {
    owner(&window)?;
    let item = waves
        .jobs
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&session);
    if let Some(item) = item {
        item.stop.store(true, Ordering::Release);
        item.interrupt.notify_one();
        while !item.analyses.lock().map_err(|e| e.to_string())?.is_empty() {
            item.idle.notified().await;
        }
        let mut receiver = item.ended.subscribe();
        receiver
            .wait_for(|done| *done)
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct TimelineCommand {
    operation: String,
    version: String,
    revision: u64,
    at: Option<String>,
    last: Option<String>,
    signal: Option<SignalId>,
    values: Option<Vec<String>>,
}
#[tauri::command]
pub async fn trace_timeline(
    window: WebviewWindow,
    waves: State<'_, Waves>,
    session: String,
    change: TimelineCommand,
) -> Result<Value, String> {
    owner(&window)?;
    let source = waves.get(&session)?.source(&change.version)?.clone();
    let permit = waves
        .foreground
        .clone()
        .acquire_owned()
        .await
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let number = |v: &Option<String>| {
            v.as_deref()
                .unwrap_or_default()
                .parse::<u64>()
                .map_err(|_| "时间或序号无效".to_owned())
        };
        let change_type = match change.operation.as_str() {
            "time" => {
                return Ok(json!(source
                    .sample_time(number(&change.at)?)?
                    .0
                    .to_string()))
            }
            "index" => {
                return Ok(json!(source
                    .sample_index(Tick(number(&change.at)?))?
                    .to_string()))
            }
            "undo" => dw_wave::Action::Undo,
            "redo" => dw_wave::Action::Redo,
            "write" => dw_wave::Action::Write(dw_wave::Edit {
                signal: change.signal.ok_or("请选择信号")?,
                first: number(&change.at)?,
                last: number(&change.last)?,
                values: change.values.ok_or("缺少信号值")?,
            }),
            _ => return Err("不支持该波形操作".to_owned()),
        };
        Ok(json!(source.edit(change.revision, change_type)?))
    })
    .await
    .map_err(|e| e.to_string())?
}

// Sampling tasks are scoped to a single file and edit revision. The guard
// remains in the blocking worker until it stops, even if its caller closes.
struct Work {
    owner: Arc<Slot>,
    key: Uuid,
    cancel: Arc<AtomicBool>,
}
impl Work {
    fn register(owner: Arc<Slot>, key: &str) -> Result<Self, String> {
        let key = Uuid::parse_str(key).map_err(|_| "分析任务标识无效")?;
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut tasks = owner.analyses.lock().map_err(|e| e.to_string())?;
            if owner.stop.load(Ordering::Acquire) {
                return Err(dw_wave::CANCELLED.into());
            }
            if tasks.contains_key(&key) {
                return Err("分析任务已启动".into());
            }
            tasks.insert(key, cancel.clone());
        }
        Ok(Self { owner, key, cancel })
    }
    fn interrupted(&self) -> bool {
        self.cancel.load(Ordering::Acquire) || self.owner.stop.load(Ordering::Acquire)
    }
}
impl Drop for Work {
    fn drop(&mut self) {
        if let Ok(mut tasks) = self.owner.analyses.lock() {
            tasks.remove(&self.key);
            if tasks.is_empty() {
                self.owner.idle.notify_one();
            }
        }
    }
}
#[tauri::command]
pub fn trace_abort(
    window: WebviewWindow,
    waves: State<Waves>,
    session: String,
    task: String,
) -> Result<(), String> {
    owner(&window)?;
    let key = Uuid::parse_str(&task).map_err(|_| "分析任务标识无效")?;
    let owner = if session == spectrum::LOCAL {
        waves.spectra.local.clone()
    } else {
        waves.get(&session)?
    };
    if let Some(stop) = owner.analyses.lock().map_err(|e| e.to_string())?.get(&key) {
        stop.store(true, Ordering::Release);
    }
    Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleRequest {
    task: String,
    version: String,
    revision: u64,
    from: String,
    to: String,
    method: String,
    input: dw_wave::Sampling,
    signals: Vec<SignalId>,
}
#[tauri::command]
pub async fn trace_sample(
    window: WebviewWindow,
    waves: State<'_, Waves>,
    session: String,
    query: SampleRequest,
    events: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Response, String> {
    owner(&window)?;
    let slot = waves.get(&session)?;
    let src = slot.source(&query.version)?.clone();
    let events: Option<Channel<String>> = events.map(|ch| ch.channel_on(window.as_ref().clone()));
    let work = Work::register(slot.clone(), &query.task)?;
    let from = Tick(query.from.parse().map_err(|_| "起点不是整数")?);
    let to = Tick(query.to.parse().map_err(|_| "终点不是整数")?);
    let permit = waves
        .background
        .clone()
        .acquire_owned()
        .await
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        if query.revision != src.revision() {
            return Err("波形编辑版本已切换".to_owned());
        }
        let stop = || work.interrupted();
        let start = Instant::now();
        let mut last = start;
        let outputs = &query.signals;
        let response = match query.method.as_str() {
            "directory" => {
                let index = query
                    .input
                    .directory(&src, from, to, outputs, &stop, |at| {
                        if last.elapsed().as_millis() >= 105 {
                            if let Some(ch) = &events {
                                if ch.send(at.0.to_string()).is_err() {
                                    work.cancel.store(true, Ordering::Release);
                                }
                            }
                            last = Instant::now();
                        }
                    })?;
                let mut bytes = Vec::with_capacity(16 + index.len() * 24);
                bytes.extend_from_slice(b"DWI1");
                bytes.extend_from_slice(&(index.len() as u32).to_le_bytes());
                bytes.extend_from_slice(&(start.elapsed().as_micros() as u64).to_le_bytes());
                for span in index {
                    for value in [span.first, span.last, span.count] {
                        bytes.extend_from_slice(&value.to_le_bytes());
                    }
                }
                bytes
            }
            "page" => {
                query
                    .input
                    .sample(&src, from, to, outputs, &stop)?
                    .encode(start.elapsed().as_micros() as u64)
                    .0
            }
            "count" => query
                .input
                .count(&src, from, to, &stop)?
                .to_le_bytes()
                .to_vec(),
            _ => return Err("未识别的采样请求".to_owned()),
        };
        if query.revision != src.revision() {
            return Err("波形编辑版本已切换".to_owned());
        }
        if work.interrupted() {
            return Err(dw_wave::CANCELLED.into());
        }
        slot.queries.fetch_add(1, Ordering::Relaxed);
        slot.bytes
            .fetch_add(response.len() as u64, Ordering::Relaxed);
        Ok(Response::new(response))
    })
    .await
    .map_err(|e| format!("采样任务中断 {e}"))?
}

#[tauri::command(async)]
pub fn trace_expression(
    window: WebviewWindow,
    waves: State<Waves>,
    session: String,
    version: String,
    program: Vec<dw_wave::logic::Instruction>,
) -> Result<SignalId, String> {
    owner(&window)?;
    let slot = waves.get(&session)?;
    let src = slot.source(&version)?;
    src.define(program)
}
#[tauri::command]
pub fn trace_supersede(
    window: WebviewWindow,
    waves: State<Waves>,
    session: String,
    version: String,
    request: RequestId,
) -> Result<(), String> {
    owner(&window)?;
    waves.get(&session)?.source(&version)?.supersede(request);
    Ok(())
}
