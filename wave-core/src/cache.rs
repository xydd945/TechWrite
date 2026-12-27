//! The disk index is expendable. A trace remains readable without a
//! cache directory, without free disk space, or after a cache checksum error.
use crate::column::{stride, Catalog, Column, Page, Summary};
use crate::Result;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::ffi::OsStr;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

const MAGIC: &[u8; 8] = b"DWIDX004";
const MIB: u64 = 1024 * 1024;
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CacheMode {
    Memory,
    Disk,
}
#[derive(Debug, Clone)]
pub struct Policy {
    pub mode: CacheMode,
    /// A dedicated per-project child directory, never the user's chosen base itself.
    pub directory: PathBuf,
    pub memory_bytes: usize,
    pub disk_bytes: u64,
    pub reserve_bytes: u64,
}
impl Default for Policy {
    fn default() -> Self {
        Self {
            mode: CacheMode::Memory,
            directory: PathBuf::new(),
            memory_bytes: 128 * 1024 * 1024,
            disk_bytes: 3072 * MIB,
            reserve_bytes: 28 * 1024 * MIB,
        }
    }
}
#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub files: u64,
    pub bytes: u64,
    pub free: Option<u64>,
}
fn owned(name: &OsStr, file: &Path) -> bool {
    let Some(name) = name.to_str() else {
        return false;
    };
    let (key, magic) = if let Some(k) = name.strip_suffix(".dwidx") {
        (k, MAGIC)
    } else if let Some(k) = name.strip_suffix(".dwseg") {
        (k, crate::segments::MAGIC)
    } else {
        return false;
    };
    if key.len() != 64 || !key.bytes().all(|n| n.is_ascii_hexdigit()) {
        return false;
    }
    let Ok(meta) = fs::symlink_metadata(file) else {
        return false;
    };
    if !meta.is_file() || meta.is_symlink() {
        return false;
    }
    let mut head = [0u8; 72];
    File::open(file)
        .and_then(|mut f| f.read_exact(&mut head))
        .is_ok()
        && &head[..8] == magic
        && &head[8..] == key.as_bytes()
}
pub(crate) fn entries(dir: &Path) -> Vec<(PathBuf, u64, SystemTime)> {
    if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !m.is_symlink()) {
        return vec![];
    }
    let Ok(list) = fs::read_dir(dir) else {
        return vec![];
    };
    list.flatten()
        .filter_map(|e| {
            let file = e.path();
            if !owned(&e.file_name(), &file) {
                return None;
            }
            let meta = e.metadata().ok()?;
            Some((file, meta.len(), meta.modified().unwrap_or(UNIX_EPOCH)))
        })
        .collect()
}
pub fn cache_usage(dir: &Path) -> Usage {
    let files = entries(dir);
    let existing = dir.ancestors().find(|p| p.exists());
    Usage {
        files: files.len() as u64,
        bytes: files.iter().map(|v| v.1).sum(),
        free: existing.and_then(|p| fs2::available_space(p).ok()),
    }
}
pub fn clear_cache(dir: &Path) -> Result<Usage> {
    for (path, _, _) in entries(dir) {
        fs::remove_file(&path).map_err(|e| format!("缓存可能仍在使用 {e}"))?;
    }
    Ok(cache_usage(dir))
}
pub(crate) fn room(policy: &Policy, need: u64, keep: &Path) -> bool {
    let mut files = entries(&policy.directory);
    let Ok(mut free) = fs2::available_space(&policy.directory) else {
        return false;
    };
    if need > policy.disk_bytes {
        return false;
    }
    let mut used: u64 = files.iter().map(|v| v.1).sum();
    files.sort_by_key(|v| v.2);
    for (file, size, _) in files {
        if free >= policy.reserve_bytes.saturating_add(need)
            && used.saturating_add(need) <= policy.disk_bytes
        {
            break;
        }
        if file != keep && fs::remove_file(&file).is_ok() {
            used = used.saturating_sub(size);
            free = free.saturating_add(size);
        }
    }
    used.saturating_add(need) <= policy.disk_bytes
        && fs2::available_space(&policy.directory)
            .is_ok_and(|f| f >= policy.reserve_bytes.saturating_add(need))
}

pub(crate) struct Hot {
    pages: HashMap<usize, Arc<Page>>,
    order: VecDeque<usize>,
    limit: usize,
    pub used: usize,
    pub hits: u64,
    pub misses: u64,
}
impl Hot {
    pub fn new(limit: usize) -> Self {
        Self {
            pages: HashMap::new(),
            order: VecDeque::new(),
            limit,
            used: 0,
            hits: 0,
            misses: 0,
        }
    }
    pub fn get(&mut self, key: usize) -> Option<Arc<Page>> {
        if let Some(p) = self.pages.get(&key) {
            self.order.retain(|i| *i != key);
            self.order.push_back(key);
            self.hits += 1;
            Some(p.clone())
        } else {
            self.misses += 1;
            None
        }
    }
    pub fn insert(&mut self, key: usize, page: Arc<Page>, foreground: bool) {
        if self.pages.contains_key(&key) {
            return;
        }
        let cost = page.size();
        // Background scanning should not evict the viewport being inspected.
        if cost > self.limit || (!foreground && self.used + cost > self.limit) {
            return;
        }
        while self.used + cost > self.limit {
            let Some(old) = self.order.pop_front() else {
                break;
            };
            if let Some(p) = self.pages.remove(&old) {
                self.used -= p.size();
            }
        }
        self.used += cost;
        self.pages.insert(key, page);
        self.order.push_back(key);
    }
    pub fn resize(&mut self, bytes: usize) {
        self.limit = bytes;
        while self.used > self.limit {
            let Some(first) = self.order.pop_front() else {
                break;
            };
            if let Some(p) = self.pages.remove(&first) {
                self.used -= p.size();
            }
        }
    }
    pub fn clear(&mut self) {
        self.pages.clear();
        self.order.clear();
        self.used = 0;
    }
}

fn put64(bytes: &mut Vec<u8>, v: &[u64]) {
    for n in v {
        bytes.extend_from_slice(&n.to_le_bytes());
    }
}
fn take64(raw: &mut &[u8], n: usize) -> Option<Vec<u64>> {
    let len = n.checked_mul(8)?;
    let data = raw.get(..len)?;
    *raw = &raw[len..];
    Some(
        data.chunks_exact(8)
            .map(|p| u64::from_le_bytes(p.try_into().unwrap()))
            .collect(),
    )
}
fn encode(page: &Page, meta: &Summary) -> Vec<u8> {
    let mut raw = Vec::with_capacity(page.bytes + page.times.len() * 8);
    put64(&mut raw, &page.times);
    for lane in &meta.lanes {
        let col = &page.columns[&lane.0];
        put64(&mut raw, &col.at);
        raw.extend_from_slice(&col.data);
    }
    lz4_flex::block::compress_prepend_size(&raw)
}
fn decode(encoded: &[u8], meta: &Summary, cat: &Catalog) -> Option<Page> {
    let mut expected = meta.ticks.checked_mul(8)?;
    for lane in &meta.lanes {
        let width = cat.widths.get(lane.0 as usize)?;
        expected = expected.checked_add(lane.1.checked_mul(stride(*width) + 8)?)?;
    }
    if expected > 128 * 1024 * 1024 || encoded.get(..4)? != (expected as u32).to_le_bytes() {
        return None;
    }
    let buffer = lz4_flex::block::decompress_size_prepended(encoded).ok()?;
    let mut raw = buffer.as_slice();
    let times = take64(&mut raw, meta.ticks)?;
    if times.first() != Some(&meta.start) || times.last() != Some(&meta.end) || !times.is_sorted() {
        return None;
    }
    let mut columns = HashMap::with_capacity(meta.lanes.len());
    for lane in &meta.lanes {
        let at = take64(&mut raw, lane.1)?;
        let len = lane
            .1
            .checked_mul(stride(*cat.widths.get(lane.0 as usize)?))?;
        let data = raw.get(..len)?.to_vec();
        raw = &raw[len..];
        if !at.is_sorted() || at.first() != Some(&lane.2) || at.last() != Some(&lane.3) {
            return None;
        }
        columns.insert(lane.0, Column { at, data });
    }
    if !raw.is_empty() {
        return None;
    }
    Some(Page {
        times,
        columns,
        events: meta.events,
        bytes: buffer.len(),
    })
}

const HEADER: u64 = 72;
const FOOTER: u64 = 32;
pub(crate) struct Writer {
    file: Option<File>,
    temp: PathBuf,
    path: PathBuf,
    policy: Policy,
    pub length: u64,
    next_check: u64,
}
impl Drop for Writer {
    fn drop(&mut self) {
        drop(self.file.take());
        if !self.temp.as_os_str().is_empty() {
            let _ = fs::remove_file(&self.temp);
        }
    }
}
pub(crate) fn cache_path(policy: &Policy, key: &str) -> Option<PathBuf> {
    if policy.mode != CacheMode::Disk
        || !policy.directory.is_absolute()
        || key.len() != 64
        || !key.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return None;
    }
    fs::create_dir_all(&policy.directory).ok()?;
    let meta = fs::symlink_metadata(&policy.directory).ok()?;
    if !meta.is_dir() || meta.is_symlink() {
        return None;
    }
    Some(policy.directory.join(format!("{key}.dwidx")))
}
impl Writer {
    pub fn new(policy: &Policy, key: &str) -> Option<Self> {
        let path = cache_path(policy, key)?;
        if !room(policy, HEADER + FOOTER, &path) {
            return None;
        }
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_nanos();
        let temp = policy
            .directory
            .join(format!(".dwidx-{}-{stamp}.partial", std::process::id()));
        let mut options = OpenOptions::new();
        options.read(true).write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&temp).ok()?;
        let mut writer = Self {
            file: Some(file),
            temp,
            path,
            policy: policy.clone(),
            length: 0,
            next_check: 0,
        };
        writer.write(MAGIC)?;
        writer.write(key.as_bytes())?;
        Some(writer)
    }
    fn write(&mut self, bytes: &[u8]) -> Option<()> {
        let after = self.length.checked_add(bytes.len() as u64)?;
        if after > self.policy.disk_bytes {
            return None;
        }
        if after > self.next_check {
            // A check reserves at most one additional 16 MiB write band.
            let band = (after + 16 * MIB).min(self.policy.disk_bytes);
            if !room(&self.policy, band, &self.path) {
                return None;
            }
            self.next_check = band;
        }
        self.file.as_mut()?.write_all(bytes).ok()?;
        self.length = after;
        Some(())
    }
    pub fn append(&mut self, page: &Page, summary: &mut Summary) -> Option<()> {
        if page.bytes > 128 * 1024 * 1024 {
            return None;
        }
        let bytes = encode(page, summary);
        let offset = self.length;
        let crc = crc32fast::hash(&bytes);
        self.write(&bytes)?;
        summary.disk = Some((offset, bytes.len(), crc));
        Some(())
    }
    pub fn finish(mut self, meta: &[Arc<Summary>]) -> Option<(Disk, u64)> {
        let raw =
            serde_json::to_vec(&meta.iter().map(AsRef::as_ref).collect::<Vec<&Summary>>()).ok()?;
        if raw.len() > 256 * 1024 * 1024 {
            return None;
        }
        let index = lz4_flex::block::compress_prepend_size(&raw);
        let end = self.length;
        let bootstrap = serde_json::to_vec(meta.first()?.as_ref()).ok()?;
        if bootstrap.len() > 8 * 1024 * 1024 {
            return None;
        }
        self.write(&index)?;
        self.write(&bootstrap)?;
        self.write(&(index.len() as u64).to_le_bytes())?;
        self.write(&crc32fast::hash(&index).to_le_bytes())?;
        self.write(&(bootstrap.len() as u64).to_le_bytes())?;
        self.write(&crc32fast::hash(&bootstrap).to_le_bytes())?;
        self.write(MAGIC)?;
        let f = self.file.take()?;
        f.sync_all().ok()?;
        drop(f);
        if self.path.exists() && !owned(self.path.file_name()?, &self.path) {
            return None;
        }
        fs::rename(&self.temp, &self.path).ok()?;
        self.temp.clear();
        let file = File::open(&self.path).ok()?;
        Some((
            Disk {
                file: std::sync::Mutex::new(file),
                end,
                path: self.path.clone(),
            },
            self.length,
        ))
    }
}
pub(crate) struct Disk {
    file: std::sync::Mutex<File>,
    end: u64,
    path: PathBuf,
}
impl Disk {
    pub fn bootstrap(
        policy: &Policy,
        key: &str,
        cat: &Catalog,
        len: u64,
    ) -> Option<(Summary, Page, u64)> {
        let path = cache_path(policy, key)?;
        if !owned(path.file_name()?, &path) {
            return None;
        }
        let mut file = File::open(&path).ok()?;
        let size = file.metadata().ok()?.len();
        if size < HEADER + FOOTER || size > policy.disk_bytes {
            return None;
        }
        let mut head = [0u8; HEADER as usize];
        file.read_exact(&mut head).ok()?;
        if &head[8..] != key.as_bytes() {
            return None;
        }
        let mut tail = [0u8; FOOTER as usize];
        file.seek(SeekFrom::End(-(FOOTER as i64))).ok()?;
        file.read_exact(&mut tail).ok()?;
        if &tail[24..] != MAGIC {
            return None;
        }
        let n = u64::from_le_bytes(tail[12..20].try_into().ok()?);
        if n == 0 || n > 8 * MIB || n > size - HEADER - FOOTER {
            return None;
        }
        let offset = size - FOOTER - n;
        file.seek(SeekFrom::Start(offset)).ok()?;
        let mut bytes = vec![0; n as usize];
        file.read_exact(&mut bytes).ok()?;
        if crc32fast::hash(&bytes).to_le_bytes() != tail[20..24] {
            return None;
        }
        let meta: Summary = serde_json::from_slice(&bytes).ok()?;
        let (start, count, crc) = meta.disk?;
        if start != HEADER
            || count > 128 * 1024 * 1024
            || start + count as u64 > offset
            || meta.limit > len
            || meta.offset > meta.limit
            || meta.ticks == 0
        {
            return None;
        }
        file.seek(SeekFrom::Start(start)).ok()?;
        let mut packed = vec![0; count];
        file.read_exact(&mut packed).ok()?;
        if crc32fast::hash(&packed) != crc {
            return None;
        }
        let page = decode(&packed, &meta, cat)?;
        let verified = page.summary(meta.offset, meta.limit, cat);
        Some((verified, page, size))
    }
    pub fn open(
        policy: &Policy,
        key: &str,
        cat: &Catalog,
        len: u64,
    ) -> Option<(Self, Vec<Arc<Summary>>, u64)> {
        let path = cache_path(policy, key)?;
        if !owned(path.file_name()?, &path) {
            return None;
        }
        let mut file = File::open(&path).ok()?;
        let size = file.metadata().ok()?.len();
        if size < HEADER + FOOTER || size > policy.disk_bytes {
            return None;
        }
        let mut head = [0u8; 72];
        file.read_exact(&mut head).ok()?;
        if &head[8..] != key.as_bytes() {
            return None;
        }
        let mut tail = [0u8; FOOTER as usize];
        file.seek(SeekFrom::End(-(FOOTER as i64))).ok()?;
        file.read_exact(&mut tail).ok()?;
        if &tail[24..] != MAGIC {
            return None;
        }
        let length = u64::from_le_bytes(tail[..8].try_into().ok()?);
        let boot = u64::from_le_bytes(tail[12..20].try_into().ok()?);
        if boot > 8 * MIB {
            return None;
        }
        let end = size.checked_sub(length.checked_add(FOOTER)?.checked_add(boot)?)?;
        if length > 256 * MIB || end < HEADER {
            return None;
        }
        let mut bytes = vec![0; length as usize];
        file.seek(SeekFrom::Start(end)).ok()?;
        file.read_exact(&mut bytes).ok()?;
        if crc32fast::hash(&bytes).to_le_bytes() != tail[8..12] {
            return None;
        }
        if u32::from_le_bytes(bytes.get(..4)?.try_into().ok()?) > 256 * 1024 * 1024 {
            return None;
        }
        let raw = lz4_flex::block::decompress_size_prepended(&bytes).ok()?;
        let mut meta: Vec<Summary> = serde_json::from_slice(&raw).ok()?;
        let mut remaining = policy.memory_bytes / 2;
        let mut last = None;
        let mut pos = HEADER;
        if meta.is_empty() {
            return None;
        }
        for m in &mut meta {
            let (offset, n, _) = m.disk?;
            if offset != pos
                || n > 128 * 1024 * 1024
                || m.ticks == 0
                || m.start > m.end
                || m.limit > len
                || m.offset > m.limit
                || last.is_some_and(|prev| m.start <= prev)
            {
                return None;
            }
            pos = offset.checked_add(n as u64)?;
            last = Some(m.end);
            let mut prior = None;
            for col in &m.lanes {
                let width = stride(*cat.widths.get(col.0 as usize)?);
                if col.1 == 0
                    || col.2 < m.start
                    || col.3 > m.end
                    || col.3 < col.2
                    || col.4.len() != width
                    || col.5.len() != width
                    || prior.is_some_and(|v| v >= col.0)
                {
                    return None;
                }
                prior = Some(col.0);
            }
            if let Some(level) = &m.preview {
                if level.size() > remaining || !level.validate(m, cat) {
                    m.preview = None;
                } else {
                    remaining -= level.size();
                }
            }
        }
        if pos != end {
            return None;
        }
        Some((
            Self {
                file: std::sync::Mutex::new(file),
                end,
                path,
            },
            meta.into_iter().map(Arc::new).collect(),
            size,
        ))
    }
    pub fn read(&self, meta: &Summary, cat: &Catalog) -> Option<Page> {
        let (at, size, crc) = meta.disk?;
        if size > 128 * 1024 * 1024 || at.checked_add(size as u64)? > self.end {
            return None;
        }
        let mut bytes = vec![0; size];
        {
            let mut file = self.file.lock().ok()?;
            file.seek(SeekFrom::Start(at)).ok()?;
            file.read_exact(&mut bytes).ok()?;
        }
        if crc32fast::hash(&bytes) != crc {
            return None;
        }
        decode(&bytes, meta, cat)
    }
    pub fn discard(&self) {
        if self.path.file_name().is_some_and(|n| owned(n, &self.path)) {
            let _ = fs::remove_file(&self.path);
        }
    }
}
