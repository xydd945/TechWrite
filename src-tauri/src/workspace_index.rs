//! Metadata snapshot and binary deltas for the in-memory search worker.
//! The UI never has to parse a JSON copy of every file in a project.
use crate::{canonical_workspace, display_path, AppState, IGNORED_DIRS, TEXT_EXTENSIONS};
use serde::Serialize;
use std::{
    fs::{self, Metadata},
    path::Path,
    time::UNIX_EPOCH,
};
use tauri::State;

#[derive(Serialize, Debug)]
pub struct Item {
    path: String,
    bytes: u64,
    stamp: String,
    // Same mtime+length discriminator as doc_signature for the PDF label cache.
    signature: u64,
}

#[derive(Serialize, Default)]
pub struct Snapshot {
    root: String,
    files: Vec<Item>,
    skipped: usize,
}

fn supported(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    TEXT_EXTENSIONS.contains(&ext.as_str())
        || matches!(ext.as_str(), "pdf" | "html" | "htm")
        || path.file_name().and_then(|n| n.to_str()).is_some_and(|name| {
            name.eq_ignore_ascii_case("makefile") || name.eq_ignore_ascii_case("gnumakefile")
        })
}

pub(crate) fn linked(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Directory junctions can point outside the root, or back to an ancestor.
        if meta.is_dir() && meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.is_symlink()
}

fn snapshot(root: &Path, graph: bool) -> Result<Snapshot, String> {
    let mut result = Snapshot {
        root: display_path(root),
        ..Default::default()
    };
    let mut todo = vec![root.to_owned()];
    while let Some(dir) = todo.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) if dir == root => return Err(format!("无法读取工作区，{e}")),
            Err(_) => {
                result.skipped += 1;
                continue;
            }
        };
        for entry in entries {
            let Ok(entry) = entry else {
                result.skipped += 1;
                continue;
            };
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                result.skipped += 1;
                continue;
            };
            if linked(&meta) {
                result.skipped += 1;
                continue;
            }
            let path = entry.path();
            if meta.is_dir() {
                if !IGNORED_DIRS.contains(&name.as_ref())
                    && !(graph && name.eq_ignore_ascii_case("venv"))
                {
                    todo.push(path);
                }
                continue;
            }
            if !meta.is_file() || (!graph && !supported(&path)) {
                continue;
            }
            let modified = meta
                .modified()
                .ok()
                .and_then(|v| v.duration_since(UNIX_EPOCH).ok())
                .unwrap_or_default();
            let bytes = meta.len();
            result.files.push(Item {
                path: display_path(&path),
                bytes,
                stamp: format!("{}:{}", modified.as_nanos(), bytes),
                signature: modified.as_millis() as u64 ^ bytes.wrapping_mul(1_099_511_628_211),
            });
        }
    }
    result.files.sort_unstable_by(|a, b| a.path.cmp(&b.path));
    Ok(result)
}

#[tauri::command]
pub async fn workspace_snapshot(
    state: State<'_, AppState>,
    graph: Option<bool>,
) -> Result<Snapshot, String> {
    let root = canonical_workspace(&state)?;
    tauri::async_runtime::spawn_blocking(move || snapshot(&root, graph.unwrap_or(false)))
        .await
        .map_err(|e| format!("读取索引目录失败，{e}"))?
}

// Each file is framed by a little-endian byte count. A marker asks the worker
// to stream this individual file instead (large, inaccessible, or changed).
const STREAM: u32 = u32::MAX;
const BATCH_BYTES: usize = 2 * 1024 * 1024;
fn part(root: &Path, paths: &[String]) -> Vec<u8> {
    use std::io::Read;
    let mut out = Vec::new();
    for name in paths {
        let payload = (|| {
            let path = Path::new(name).canonicalize().ok()?;
            if !path.starts_with(root) || !supported(&path) {
                return None;
            }
            let handle = fs::File::open(path).ok()?;
            let meta = handle.metadata().ok()?;
            let capacity = BATCH_BYTES.saturating_sub(out.len());
            if !meta.is_file() || meta.len() > capacity as u64 {
                return None;
            }
            let mut bytes = Vec::with_capacity(meta.len() as usize);
            handle
                .take(capacity as u64 + 1)
                .read_to_end(&mut bytes)
                .ok()?;
            (bytes.len() <= capacity).then_some(bytes)
        })();
        if let Some(bytes) = payload {
            out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
            out.extend_from_slice(&bytes);
        } else {
            out.extend_from_slice(&STREAM.to_le_bytes());
        }
    }
    out
}

// Limit concurrent I/O per batch and keep the input order. A large directory
// should not require one IPC round trip per file, or a scan of unrelated files.
fn ordered<T: Send>(
    root: &Path,
    paths: &[String],
    part: impl Fn(&Path, &[String]) -> Vec<T> + Sync,
) -> Vec<T> {
    let lanes = std::thread::available_parallelism().map_or(1, |n| n.get().min(4));
    if lanes < 2 || paths.len() < 24 {
        return part(root, paths);
    }
    std::thread::scope(|scope| {
        let part = &part;
        let work: Vec<_> = paths
            .chunks(paths.len().div_ceil(lanes))
            .map(|chunk| scope.spawn(move || part(root, chunk)))
            .collect();
        work.into_iter()
            .flat_map(|handle| handle.join().expect("workspace I/O task"))
            .collect()
    })
}

fn batch(root: &Path, paths: Vec<String>) -> Vec<u8> {
    ordered(root, &paths, part)
}

fn stamps(root: &Path, paths: &[String]) -> Vec<Option<String>> {
    paths
        .iter()
        .map(|name| {
            let file = Path::new(name).canonicalize().ok()?;
            // Stamping a generated waveform must not opt binary data into text indexing.
            let artifact = file.extension().and_then(|s|s.to_str()).is_some_and(|s|
                matches!(s.to_ascii_lowercase().as_str(), "vcd"|"fst"|"fsdb"|"log"|"rpt"|"csv"|"json"));
            if !file.starts_with(root) || (!artifact && !supported(&file)) {
                return None;
            }
            let meta = file.metadata().ok()?;
            let time = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
            meta.is_file()
                .then(|| format!("{}:{}", time.as_nanos(), meta.len()))
        })
        .collect()
}

#[tauri::command]
pub async fn workspace_stamps(
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<Option<String>>, String> {
    let root = canonical_workspace(&state)?;
    tauri::async_runtime::spawn_blocking(move || ordered(&root, &paths, stamps))
        .await
        .map_err(|e| format!("读取工程文件时间戳失败，{e}"))
}

#[tauri::command]
pub async fn workspace_read_batch(
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let root = canonical_workspace(&state)?;
    tauri::async_runtime::spawn_blocking(move || tauri::ipc::Response::new(batch(&root, paths)))
        .await
        .map_err(|e| format!("读取增量失败，{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    struct Tree(PathBuf);
    impl Tree {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!("dw-index-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&p).unwrap();
            Self(p.canonicalize().unwrap())
        }
    }
    impl Drop for Tree {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn project_stamps_bind_each_slot_to_its_path_and_workspace() {
        let root = Tree::new();
        let outside = Tree::new();
        let mut paths = Vec::new();
        for i in 0..130 {
            let dir = if i == 88 { &outside } else { &root };
            let path = dir.0.join(format!("中文 {i}.SV"));
            fs::write(&path, "x".repeat(i)).unwrap();
            paths.push(display_path(&path));
        }
        fs::remove_file(&paths[3]).unwrap();
        let result = ordered(&root.0, &paths, stamps);
        assert_eq!(result.len(), paths.len());
        for (i, stamp) in result.iter().enumerate() {
            if i == 88 || i == 3 {
                assert!(stamp.is_none());
            } else {
                assert!(stamp.as_ref().unwrap().ends_with(&format!(":{i}")));
            }
        }
    }
    #[test]
    fn workspace_index_accepts_late_large_files_and_excludes_private_and_output_dirs() {
        let tree = Tree::new();
        let root = &tree.0;
        for sub in [".digwriter", "target", "vendor", "rtl"] {
            fs::create_dir(root.join(sub)).unwrap();
            fs::write(root.join(sub).join("system.SV"), "module system; endmodule").unwrap();
        }
        fs::write(root.join("abc.pdf"), "a").unwrap();
        fs::write(root.join("a.bin"), "b").unwrap();
        fs::write(root.join(".env.txt"), "private").unwrap();
        fs::write(root.join("big.md"), vec![b'a'; BATCH_BYTES + 1024]).unwrap();
        let first = snapshot(root, false).unwrap();
        assert_eq!(first.files.len(), 3);
        let big = &first.files[1];
        assert!(big.path.ends_with("big.md"));
        assert_eq!(batch(root, vec![big.path.clone()]), STREAM.to_le_bytes());
        fs::write(&big.path, "updated").unwrap();
        assert_ne!(big.stamp, snapshot(root, false).unwrap().files[1].stamp);
    }
    #[test]
    fn workspace_index_batch_is_framed_and_bound_to_canonical_workspace() {
        let local = Tree::new();
        let other = Tree::new();
        let a = local.0.join("a.c");
        let b = other.0.join("b.c");
        fs::write(&a, "α\n").unwrap();
        fs::write(&b, "outside").unwrap();
        let data = batch(&local.0, vec![display_path(&a), display_path(&b)]);
        assert_eq!(&data[..4], &3u32.to_le_bytes());
        assert_eq!(&data[4..7], "α\n".as_bytes());
        assert_eq!(&data[7..], &STREAM.to_le_bytes());
    }
}
