use crate::cache::{Disk, Hot, Policy, Writer};
use crate::column::{Catalog, Page, Summary};
use crate::fst::Fst;
use crate::vcd::{Tokens, Vcd};
use crate::{Result, CANCELLED, CHANGED};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex, RwLock,
};
use std::time::{Instant, SystemTime};

/// A logical cursor over a single, shared read-only file. Reads are positional:
/// an exact cursor request never changes the indexer's stream position.
pub(crate) struct Input {
    file: Arc<File>,
    position: u64,
    limit: u64,
}
impl Input {
    fn new(file: &Arc<File>, limit: u64) -> Self {
        Self {
            file: file.clone(),
            position: 0,
            limit,
        }
    }
}
impl Read for Input {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        let n = self
            .limit
            .saturating_sub(self.position)
            .min(bytes.len() as u64) as usize;
        if n == 0 {
            return Ok(0);
        }
        #[cfg(windows)]
        let count = {
            use std::os::windows::fs::FileExt;
            self.file.seek_read(&mut bytes[..n], self.position)?
        };
        #[cfg(unix)]
        let count = {
            use std::os::unix::fs::FileExt;
            self.file.read_at(&mut bytes[..n], self.position)?
        };
        self.position += count as u64;
        Ok(count)
    }
}
impl Seek for Input {
    fn seek(&mut self, offset: SeekFrom) -> std::io::Result<u64> {
        self.position = match offset {
            SeekFrom::Start(v) => Some(v),
            SeekFrom::Current(n) => self.position.checked_add_signed(n),
            SeekFrom::End(n) => self.limit.checked_add_signed(n),
        }
        .ok_or(std::io::ErrorKind::InvalidInput)?;
        Ok(self.position)
    }
}
#[derive(PartialEq, Eq, Clone, Debug)]
struct Identity {
    size: u64,
    modified: Option<SystemTime>,
    created: Option<SystemTime>,
}
impl From<&fs::Metadata> for Identity {
    fn from(m: &fs::Metadata) -> Self {
        Self {
            size: m.len(),
            modified: m.modified().ok(),
            created: m.created().ok(),
        }
    }
}
fn key(path: &Path, file: &Arc<File>, stamp: &Identity) -> Result<String> {
    let mut hash = Sha256::new();
    hash.update(path.as_os_str().as_encoded_bytes());
    hash.update(format!("{stamp:?}").as_bytes());
    let n = stamp.size.min(65536) as usize;
    let mut scratch = vec![0; n];
    let mut cursor = Input::new(file, stamp.size);
    for offset in [0, (stamp.size - n as u64) / 2, stamp.size - n as u64] {
        cursor.position = offset;
        cursor.read_exact(&mut scratch).map_err(|e| e.to_string())?;
        hash.update(&scratch);
    }
    Ok(format!("{:x}", hash.finalize()))
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    #[default]
    Header,
    Ready,
    Indexing,
    Complete,
    Cancelled,
    Failed,
}
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: Stage,
    pub processed: u64,
    pub total: u64,
    pub ticks: u64,
    pub events: u64,
    pub first: String,
    pub last: String,
    pub pages: usize,
    pub reused: bool,
    pub disk_bytes: u64,
    pub resident_bytes: usize,
    pub overview_bytes: usize,
    pub hits: u64,
    pub misses: u64,
    pub note: Option<String>,
}
enum Kind {
    Vcd(Vcd),
    Fst(Fst),
}
pub trait TraceSource: Send + Sync {
    fn catalog(&self) -> &Catalog;
    fn progress(&self) -> Progress;
    fn query(&self, q: &crate::Fetch) -> Result<crate::Batch>;
    fn version(&self) -> &str;
}
pub struct Trace {
    path: PathBuf,
    handle: Arc<File>,
    stamp: Identity,
    key: String,
    kind: Kind,
    policy: Policy,
    pub(crate) pages: RwLock<Vec<Arc<Summary>>>,
    disk: RwLock<Option<Arc<Disk>>>,
    hot: Mutex<Hot>,
    status: Mutex<Progress>,
    pub(crate) preview_enabled: AtomicBool,
    started: AtomicBool,
    pub(crate) stop: Arc<AtomicBool>,
    pub(crate) request: AtomicU64,
    pub(crate) derived: RwLock<Vec<Arc<crate::logic::Program>>>,
    pub(crate) history: Mutex<crate::edits::History>,
}
impl TraceSource for Trace {
    fn catalog(&self) -> &Catalog {
        match &self.kind {
            Kind::Vcd(v) => &v.cat,
            Kind::Fst(f) => &f.cat,
        }
    }
    fn version(&self) -> &str {
        &self.key
    }
    fn progress(&self) -> Progress {
        let mut s = self.status.lock().unwrap().clone();
        let cache = self.hot.lock().unwrap();
        s.resident_bytes = cache.used + s.overview_bytes;
        s.hits = cache.hits;
        s.misses = cache.misses;
        s
    }
    fn query(&self, q: &crate::Fetch) -> Result<crate::Batch> {
        crate::query::fetch(self, q)
    }
}
impl Trace {
    pub fn open(path: &Path, policy: Policy, cancel: Arc<AtomicBool>) -> Result<Arc<Self>> {
        let path = path.canonicalize().map_err(|e| e.to_string())?;
        let file = Arc::new(File::open(&path).map_err(|e| format!("无法打开波形 {e}"))?);
        let meta = file.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err("请选择常规波形文件".into());
        }
        let stamp = Identity::from(&meta);
        let key = key(&path, &file, &stamp)?;
        let check = || cancel.load(Ordering::Relaxed);
        let input = Input::new(&file, stamp.size);
        let (kind, total) = if path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("fst"))
        {
            (Kind::Fst(Fst::header(input, &check)?), 0)
        } else if path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("vcd"))
        {
            (
                Kind::Vcd(Vcd::header(&mut Tokens::new(input, 0)?, &check)?),
                stamp.size,
            )
        } else {
            return Err("需要 .vcd 或 .fst 数字波形".into());
        };
        if check() {
            return Err(CANCELLED.into());
        }
        let state = Progress {
            total,
            ..Default::default()
        };
        let hot = Mutex::new(Hot::new(policy.memory_bytes));
        Ok(Arc::new(Self {
            path,
            handle: file,
            stamp,
            key,
            kind,
            policy,
            hot,
            pages: RwLock::new(vec![]),
            disk: RwLock::new(None),
            status: Mutex::new(state),
            preview_enabled: AtomicBool::new(true),
            started: AtomicBool::new(false),
            stop: cancel,
            request: AtomicU64::new(0),
            derived: RwLock::new(Vec::new()),
            history: Mutex::default(),
        }))
    }
    pub fn changed(&self) -> bool {
        !fs::metadata(&self.path).is_ok_and(|m| Identity::from(&m) == self.stamp)
    }
    pub fn check(&self) -> Result<()> {
        if self.stop.load(Ordering::Acquire) {
            Err(CANCELLED.into())
        } else if self.changed() {
            Err(CHANGED.into())
        } else {
            Ok(())
        }
    }
    pub fn cancel(&self) {
        self.stop.store(true, Ordering::Release);
    }
    /// Keep aligned rendering identical while bypassing the optional preview cache.
    pub fn use_overview(&self, enabled: bool) {
        self.preview_enabled.store(enabled, Ordering::Release);
    }
    pub fn purge_memory(&self) {
        self.hot.lock().unwrap().clear();
    }
    pub fn scan(&self, mut notify: impl FnMut(Progress)) -> Result<()> {
        if self.started.swap(true, Ordering::AcqRel) {
            return Err("重复启动索引".into());
        }
        let result = self.scan_inner(&mut notify);
        if let Err(ref e) = result {
            let mut s = self.status.lock().unwrap();
            s.stage = if self.stop.load(Ordering::Relaxed) {
                Stage::Cancelled
            } else {
                Stage::Failed
            };
            s.note = Some(e.clone());
            drop(s);
            notify(self.progress());
        }
        result
    }
    fn scan_inner(&self, notify: &mut dyn FnMut(Progress)) -> Result<()> {
        self.check()?;
        let cat = self.catalog();
        if let Some((summary, first, cache_size)) =
            Disk::bootstrap(&self.policy, &self.key, cat, self.stamp.size)
        {
            self.check()?;
            let ready = Progress {
                stage: Stage::Ready,
                processed: summary.limit,
                total: self.stamp.size,
                ticks: summary.ticks as u64,
                events: summary.events as u64,
                first: summary.start.to_string(),
                last: summary.end.to_string(),
                pages: 1,
                reused: true,
                disk_bytes: cache_size,
                ..Default::default()
            };
            self.hot.lock().unwrap().insert(0, Arc::new(first), true);
            self.pages.write().unwrap().push(Arc::new(summary));
            *self.status.lock().unwrap() = ready;
            notify(self.progress());
            self.check()?;
            if let Some((disk, metas, size)) =
                Disk::open(&self.policy, &self.key, cat, self.stamp.size)
            {
                self.check()?;

                let overview_bytes = metas
                    .iter()
                    .flat_map(|m| &m.preview)
                    .map(|p| p.size())
                    .sum();
                self.hot
                    .lock()
                    .unwrap()
                    .resize(self.policy.memory_bytes - overview_bytes);
                let info = Progress {
                    overview_bytes,
                    stage: Stage::Complete,
                    processed: self.stamp.size,
                    total: self.stamp.size,
                    ticks: metas.iter().map(|v| v.ticks as u64).sum(),
                    events: metas.iter().map(|v| v.events as u64).sum(),
                    first: metas[0].start.to_string(),
                    last: metas.last().unwrap().end.to_string(),
                    pages: metas.len(),
                    reused: true,
                    disk_bytes: size,
                    ..Default::default()
                };
                *self.disk.write().unwrap() = Some(Arc::new(disk));
                *self.pages.write().unwrap() = metas;
                *self.status.lock().unwrap() = info;
                notify(self.progress());
                return Ok(());
            }
            // A valid first block does not make a damaged full manifest valid.
            // Keep the authoritatively decoded page usable while replacing it.
            self.pages.write().unwrap().clear();
            *self.status.lock().unwrap() = Progress {
                total: self.stamp.size,
                ..Default::default()
            };
        }
        let mut writer = None;
        let mut overview_bytes = 0;
        let mut checkpoint = Instant::now();
        let cancel = || self.stop.load(Ordering::Acquire);
        let mut publish = |page: Page, start: u64, limit: u64| -> Result<()> {
            if cancel() {
                return Err(CANCELLED.into());
            }
            let mut meta = page.summary(start, limit, cat);
            let index = self.pages.read().unwrap().len();
            if index > 0 {
                let budget = (self.policy.memory_bytes / 2 - overview_bytes).min(8 << 20);
                meta.preview = crate::preview::Preview::create(&page, &meta, cat, budget);
                if let Some(preview) = &meta.preview {
                    overview_bytes += preview.size();
                    self.hot
                        .lock()
                        .unwrap()
                        .resize(self.policy.memory_bytes - overview_bytes);
                }
            }
            let page = Arc::new(page);
            self.hot.lock().unwrap().insert(index, page.clone(), false);
            let report = |brief: &Summary| {
                let mut stats = self.status.lock().unwrap();
                stats.stage = if index == 0 {
                    Stage::Ready
                } else {
                    Stage::Indexing
                };
                stats.pages = index + 1;
                stats.overview_bytes = overview_bytes;
                stats.events += brief.events as u64;
                stats.ticks += brief.ticks as u64;
                if index == 0 {
                    stats.first = brief.start.to_string();
                }
                stats.last = brief.end.to_string();
                if stats.total != 0 {
                    stats.processed = brief.limit;
                }
            };
            if index == 0 {
                self.pages.write().unwrap().push(Arc::new(meta.clone()));
                report(&meta);
                notify(self.progress());
                if cancel() {
                    return Err(CANCELLED.into());
                }
                writer = Writer::new(&self.policy, &self.key);
            }
            if let Some(w) = writer.as_mut() {
                if w.append(&page, &mut meta).is_some() {
                    self.status.lock().unwrap().disk_bytes = w.length;
                } else {
                    writer = None;
                    let mut state = self.status.lock().unwrap();
                    state.disk_bytes = 0;
                    state.note = Some("磁盘缓存预算不足或写入失败，按需重读原文件".into());
                }
            } else if index == 0 && self.policy.mode == crate::CacheMode::Disk {
                self.status.lock().unwrap().note =
                    Some("磁盘余量或目录不足，按需重读原文件".into());
            }
            if index == 0 {
                self.pages.write().unwrap()[0] = Arc::new(meta);
            } else {
                let meta = Arc::new(meta);
                self.pages.write().unwrap().push(meta.clone());
                report(&meta);
            }
            if checkpoint.elapsed().as_millis() >= 105 {
                self.check()?;
                checkpoint = Instant::now();
                notify(self.progress());
            }
            Ok(())
        };
        let input = Input::new(&self.handle, self.stamp.size);
        match &self.kind {
            Kind::Vcd(vcd) => {
                let mut scanner = Tokens::new(input, vcd.offset)?;
                let mut first = 0;
                let mut target = 192 * 1024;
                loop {
                    let start = scanner.offset();
                    let (page, next) = vcd.page(
                        &mut scanner,
                        first,
                        start + target,
                        self.stamp.size,
                        &cancel,
                    )?;
                    let limit = scanner.offset();
                    if next.is_none() && limit < self.stamp.size {
                        return Err(CHANGED.into());
                    }
                    publish(page, start, limit)?;
                    match next {
                        Some(t) => first = t,
                        None => break,
                    }
                    target = 2 * 1024 * 1024;
                }
            }
            Kind::Fst(fst) => fst.visit(input, fst.start, fst.end, &cancel, |page| {
                publish(page, 0, self.stamp.size)
            })?,
        }
        self.check()?;
        if let Some(w) = writer {
            let meta = self.pages.read().unwrap().clone();
            if let Some((disk, bytes)) = w.finish(&meta) {
                self.status.lock().unwrap().disk_bytes = bytes;
                *self.disk.write().unwrap() = Some(Arc::new(disk));
            } else {
                let mut state = self.status.lock().unwrap();
                state.disk_bytes = 0;
                state.note = Some("缓存未写入，后续查询按需读取".into());
            }
        }
        self.check()?;
        let mut stats = self.status.lock().unwrap();
        stats.stage = Stage::Complete;
        stats.processed = self.stamp.size;
        stats.total = self.stamp.size;
        drop(stats);
        notify(self.progress());
        Ok(())
    }
    pub(crate) fn page(
        &self,
        i: usize,
        meta: &Summary,
        abort: &dyn Fn() -> bool,
    ) -> Result<Arc<Page>> {
        if let Some(p) = self.hot.lock().unwrap().get(i) {
            return Ok(p);
        }
        if abort() {
            return Err(CANCELLED.into());
        }
        let cache = self.disk.read().unwrap().clone();
        let saved = cache.as_ref().and_then(|c| c.read(meta, self.catalog()));
        if saved.is_none() && cache.is_some() {
            let broken = self.disk.write().unwrap().take();
            if let Some(file) = broken {
                file.discard();
            }
            self.status.lock().unwrap().note = Some("索引块校验失败，已回退至原始记录".into());
        }
        let page = if let Some(p) = saved {
            p
        } else {
            let input = Input::new(&self.handle, meta.limit);
            match &self.kind {
                Kind::Vcd(vcd) => {
                    let mut tokens = Tokens::new(input, meta.offset)?;
                    vcd.page(&mut tokens, meta.start, meta.limit, meta.limit, abort)?
                        .0
                }
                Kind::Fst(fst) => {
                    let mut found = None;
                    fst.visit(input, meta.start, meta.end, abort, |data| {
                        if found.is_some() {
                            return Err("FST 分块不匹配".into());
                        }
                        found = Some(data);
                        Ok(())
                    })?;
                    found.ok_or("FST 没有此区间")?
                }
            }
        };
        if page.events != meta.events || page.times.len() != meta.ticks {
            return Err(CHANGED.into());
        }
        let result = Arc::new(page);
        self.hot.lock().unwrap().insert(i, result.clone(), true);
        Ok(result)
    }
}
