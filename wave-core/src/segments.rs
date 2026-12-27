//! Versioned remote ranges. Memory is bounded by wire bytes. Optional disk
//! entries contain no credentials, paths or signal names. They share local
//! index eviction and free-space policy, never a directory of input files.
use crate::cache::{cache_path, entries, room};
use crate::{Batch, CacheMode, Fetch, Policy, ReadKind, Result, SignalId};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs::{File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
pub(crate) const MAGIC: &[u8; 8] = b"DWSEG001";
const MAX_DATA: usize = 128 * 1024 * 1024;
const MAX_HEADER: usize = 256 * 1024;
#[derive(Serialize, Deserialize, Clone, Debug)]
struct Header {
    namespace: String,
    ids: Vec<SignalId>,
    kind: ReadKind,
    from: u64,
    to: u64,
    pixels: u32,
    exact: bool,
    length: usize,
    crc: u32,
}
impl Header {
    fn covers(&self, q: &Fetch) -> bool {
        if self.from > q.from.0 || self.to < q.to.0 {
            return false;
        }
        if self.kind == ReadKind::Value && q.mode != ReadKind::Value {
            return false;
        }
        if !self.exact && self.kind == ReadKind::View {
            return self.from == q.from.0
                && self.to == q.to.0
                && self.pixels >= q.pixels
                && q.mode == ReadKind::View
                && self.ids == q.signals;
        }
        q.signals
            .iter()
            .all(|id| self.ids.binary_search(id).is_ok())
    }
}
struct Entry {
    key: String,
    meta: Header,
    path: Option<PathBuf>,
    bytes: Option<Arc<Vec<u8>>>,
}
struct Directory {
    order: VecDeque<Arc<Entry>>,
    resident: usize,
}
pub struct Segments {
    policy: Policy,
    namespace: String,
    dir: Mutex<Directory>,
}
fn read_header(file: &mut File) -> Option<(String, Header)> {
    let mut prefix = [0u8; 76];
    file.read_exact(&mut prefix).ok()?;
    if &prefix[0..8] != MAGIC {
        return None;
    }
    let len = u32::from_le_bytes(prefix[72..76].try_into().ok()?) as usize;
    if len > MAX_HEADER {
        return None;
    }
    let mut meta = vec![0; len];
    file.read_exact(&mut meta).ok()?;
    let key = format!("{:x}", Sha256::digest(&meta));
    if key.as_bytes() != &prefix[8..72] {
        return None;
    }
    let row: Header = serde_json::from_slice(&meta).ok()?;
    if row.ids.len() > 4096 || row.length > MAX_DATA || row.from > row.to {
        return None;
    }
    Some((key, row))
}
fn on_disk(path: &Path, entry: &Entry) -> Option<Arc<Vec<u8>>> {
    let attr = std::fs::symlink_metadata(path).ok()?;
    if !attr.is_file() || attr.is_symlink() || attr.len() > ((MAX_DATA + MAX_HEADER) * 2) as u64 {
        return None;
    }
    let mut file = File::open(path).ok()?;
    let (key, meta) = read_header(&mut file)?;
    if entry.key != key {
        return None;
    }
    let mut encoded = vec![];
    file.take((MAX_DATA * 2) as u64)
        .read_to_end(&mut encoded)
        .ok()?;
    if u32::from_le_bytes(encoded.get(..4)?.try_into().ok()?) as usize != meta.length {
        return None;
    }
    let decoded = lz4_flex::block::decompress_size_prepended(&encoded).ok()?;
    if decoded.len() != meta.length || crc32fast::hash(&decoded) != meta.crc {
        return None;
    }
    Some(Arc::new(decoded))
}
fn persist(policy: &Policy, meta: &Header, key: &str, raw: &[u8]) -> Option<PathBuf> {
    let path = cache_path(policy, key)?.with_extension("dwseg");
    if path.exists() {
        return None;
    }
    let body = serde_json::to_vec(meta).ok()?;
    if body.len() > MAX_HEADER {
        return None;
    }
    let encoded = lz4_flex::block::compress_prepend_size(raw);
    let size = (76 + body.len() + encoded.len()) as u64;
    if !room(policy, size, &path) {
        return None;
    }
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_nanos();
    let tmp = policy
        .directory
        .join(format!(".dwseg-{}-{nonce}.partial", std::process::id()));
    let mut opts = OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&tmp).ok()?;
    let ok = (|| {
        file.write_all(MAGIC)?;
        file.write_all(key.as_bytes())?;
        file.write_all(&(body.len() as u32).to_le_bytes())?;
        file.write_all(&body)?;
        file.write_all(&encoded)?;
        file.sync_all()
    })();
    drop(file);
    // Publish without replacing any file installed between the checks.
    let installed = ok.is_ok() && std::fs::hard_link(&tmp, &path).is_ok();
    let _ = std::fs::remove_file(tmp);
    installed.then_some(path)
}
impl Segments {
    pub fn new(policy: Policy, peer: &str, version: &str) -> Self {
        let namespace = format!(
            "{:x}",
            Sha256::digest(format!("{}:{peer}{version}", peer.len()).as_bytes())
        );
        let mut order = VecDeque::new();
        if policy.mode == CacheMode::Disk {
            let mut files = entries(&policy.directory);
            files.sort_by_key(|v| v.2);
            for (file, size, _) in files {
                if size > policy.disk_bytes || file.extension().is_none_or(|x| x != "dwseg") {
                    continue;
                }
                let Some((key, meta)) =
                    File::open(&file).ok().and_then(|mut f| read_header(&mut f))
                else {
                    continue;
                };
                if meta.namespace != namespace
                    || file.file_stem().and_then(|x| x.to_str()) != Some(&key)
                {
                    continue;
                }
                order.push_back(Arc::new(Entry {
                    key,
                    meta,
                    path: Some(file),
                    bytes: None,
                }));
            }
        }
        Self {
            policy,
            namespace,
            dir: Mutex::new(Directory { order, resident: 0 }),
        }
    }
    fn add(&self, entry: Arc<Entry>) {
        let mut dir = self.dir.lock().unwrap();
        if let Some(at) = dir.order.iter().position(|v| v.key == entry.key) {
            let old = dir.order.remove(at).unwrap();
            dir.resident -= old.bytes.as_ref().map_or(0, |v| v.len());
        }
        if let Some(data) = &entry.bytes {
            dir.resident += data.len();
        }
        dir.order.push_back(entry);
        while dir.resident > self.policy.memory_bytes {
            let Some(i) = dir.order.iter().position(|v| v.bytes.is_some()) else {
                break;
            };
            let old = dir.order.remove(i).unwrap();
            dir.resident -= old.bytes.as_ref().unwrap().len();
            if old.path.is_some() {
                dir.order.insert(
                    i,
                    Arc::new(Entry {
                        key: old.key.clone(),
                        meta: old.meta.clone(),
                        path: old.path.clone(),
                        bytes: None,
                    }),
                );
            }
        }
    }
    pub fn put(&self, raw: Vec<u8>, pixels: u32) -> Result<()> {
        let data = Batch::decode(&raw)?;
        if raw.len() > MAX_DATA {
            return Ok(());
        }
        let mut ids = data.signals.iter().map(|s| s.id).collect::<Vec<_>>();
        ids.sort();
        let mut bytes = raw;
        // Request id and elapsed time do not identify the source segment.
        bytes[4..8].fill(0);
        bytes[40..48].fill(0);
        let meta = Header {
            namespace: self.namespace.clone(),
            ids,
            kind: data.mode,
            from: data.from.0,
            to: data.to.0,
            pixels,
            exact: data.exact_columns(),
            length: bytes.len(),
            crc: crc32fast::hash(&bytes),
        };
        let key = format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&meta).map_err(|e| e.to_string())?)
        );
        let old = self
            .dir
            .lock()
            .unwrap()
            .order
            .iter()
            .find(|e| e.key == key)
            .and_then(|e| e.path.clone());
        let file = old
            .filter(|p| p.exists())
            .or_else(|| persist(&self.policy, &meta, &key, &bytes));
        self.add(Arc::new(Entry {
            key,
            meta,
            path: file,
            bytes: Some(Arc::new(bytes)),
        }));
        Ok(())
    }
    pub fn get(&self, q: &Fetch) -> Option<Vec<u8>> {
        let list = {
            let dir = self.dir.lock().ok()?;
            dir.order
                .iter()
                .rev()
                .filter(|row| row.meta.covers(q))
                .cloned()
                .collect::<Vec<_>>()
        };
        for item in list {
            let Some(bytes) = item
                .bytes
                .clone()
                .or_else(|| item.path.as_ref().and_then(|p| on_disk(p, &item)))
            else {
                continue;
            };
            let Some(data) = Batch::decode(&bytes).ok() else {
                continue;
            };
            let mut buffer = if item.meta.kind == ReadKind::View && !item.meta.exact {
                if data
                    .signals
                    .iter()
                    .map(|s| s.id)
                    .ne(q.signals.iter().copied())
                {
                    continue;
                }
                bytes.as_ref().clone()
            } else {
                let Some(view) = data.project(q) else {
                    continue;
                };
                view.encode(0).0
            };
            buffer[4..8].copy_from_slice(&q.request.0.to_le_bytes());
            self.add(Arc::new(Entry {
                key: item.key.clone(),
                meta: item.meta.clone(),
                path: item.path.clone(),
                bytes: Some(bytes),
            }));
            return Some(buffer);
        }
        None
    }
    pub fn usage(&self) -> (usize, usize) {
        let locked = self.dir.lock().unwrap();
        (locked.order.len(), locked.resident)
    }
}
