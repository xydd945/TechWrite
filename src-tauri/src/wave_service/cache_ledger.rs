//! Keep a small inventory of cache locations. Cache data remains disposable.
//! The renderer can choose an opaque inventory ID, never a deletion path.
use crate::display_path;
use dw_wave::{CacheMode, Policy};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

fn hash(path: &Path) -> String {
    format!("{:x}", Sha256::digest(path.as_os_str().as_encoded_bytes()))
}
fn key(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn plain(path: &Path, folder: bool) -> bool {
    let Ok(m) = fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !m.is_symlink()
        && if folder {
            m.is_dir()
        } else {
            m.is_file() && m.len() < 65536
        }
}
fn valid(folder: &Path) -> bool {
    let Some(parent) = folder.parent() else {
        return false;
    };
    folder.is_absolute()
        && parent.ends_with("DigWriterWaves")
        && folder.file_name().and_then(|n| n.to_str()).is_some_and(key)
        && plain(parent, true)
        && plain(folder, true)
}
#[derive(Default, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Entry {
    folder: PathBuf,
    #[serde(default)]
    label: String,
    #[serde(default)]
    limit: Option<u64>,
    #[serde(default)]
    reserve: Option<u64>,
}
fn load<T: serde::de::DeserializeOwned>(p: &Path) -> Option<T> {
    if !plain(p, false) {
        return None;
    }
    serde_json::from_slice(&fs::read(p).ok()?).ok()
}
pub(super) fn remember(base: &Path, root: &Path, policy: &Policy) -> Result<(), String> {
    if policy.mode != CacheMode::Disk || policy.disk_bytes == 0 {
        return Ok(());
    }
    let dir = base.join("wave-cache-ledger");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !plain(&dir, true) {
        return Err("缓存清单目录无效".into());
    }
    let folder = &policy.directory;
    let file = dir.join(format!("{}.json", hash(folder)));
    let item = Entry {
        folder: folder.clone(),
        label: root
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        limit: Some(policy.disk_bytes),
        reserve: Some(policy.reserve_bytes),
    };
    if load::<Entry>(&file).as_ref() != Some(&item) {
        crate::document_io::atomic(
            &file,
            &serde_json::to_vec(&item).map_err(|e| e.to_string())?,
        )?;
    }
    Ok(())
}
fn collect(base: &Path) -> BTreeMap<String, Entry> {
    let mut list = BTreeMap::new();
    // In an earlier release the default location contained no metadata.
    let default = base.join("cache").join("DigWriterWaves");
    if plain(&default, true) {
        for e in fs::read_dir(default).into_iter().flatten().flatten() {
            let folder = e.path();
            if valid(&folder) {
                list.insert(
                    hash(&folder),
                    Entry {
                        folder,
                        ..Default::default()
                    },
                );
            }
        }
    }
    for source in ["wave-folders", "wave-cache-ledger"] {
        let dir = base.join(source);
        if !plain(&dir, true) {
            continue;
        }
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            let file = e.path();
            let Some(id) = file.file_stem().and_then(|k| k.to_str()).filter(|k| key(k)) else {
                continue;
            };
            if file.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let item = if source == "wave-folders" {
                let Some(p) = load::<PathBuf>(&file) else {
                    continue;
                };
                Entry {
                    folder: p.join("DigWriterWaves").join(id),
                    ..Default::default()
                }
            } else {
                let Some(data) = load::<Entry>(&file) else {
                    continue;
                };
                if hash(&data.folder) != id {
                    continue;
                }
                data
            };
            if valid(&item.folder) {
                list.insert(hash(&item.folder), item);
            }
        }
    }
    list
}
pub(super) fn inventory(
    base: &Path,
    current: &Path,
    active: usize,
    clear: Option<&str>,
) -> Result<Value, String> {
    let mut items = vec![];
    let list = collect(base);
    if let Some(id) = clear {
        let item = list.get(id).ok_or("缓存目录已变化，请刷新后重试")?;
        if active > 0 && item.folder.file_name() == current.file_name() {
            return Err("请先关闭此工程的波形会话".into());
        }
        if !valid(&item.folder) {
            return Err("缓存目录无效".into());
        }
        dw_wave::clear_cache(&item.folder)?;
    }
    for (id, item) in list {
        let usage = dw_wave::cache_usage(&item.folder);
        if usage.files == 0 {
            continue;
        }
        let same = item.folder.file_name() == current.file_name();
        items.push(
            json!({"id":id,"project":item.folder.file_name().unwrap_or_default().to_string_lossy(),
            "label":item.label,"current":item.folder==current,"path":display_path(&item.folder),
            "limit":item.limit,"reserve":item.reserve,"active":same&&active>0,"usage":usage}),
        );
    }
    Ok(json!({"entries":items}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inventory_only_clears_matching_owned_files() {
        let base = std::env::temp_dir().join(format!("dw-ledger-{}", uuid::Uuid::new_v4()));
        let a = base
            .join("cache")
            .join("DigWriterWaves")
            .join("a".repeat(64));
        let b = base
            .join("drive")
            .join("DigWriterWaves")
            .join("b".repeat(64));
        let name = format!("{}.dwidx", "c".repeat(64));
        for p in [&a, &b] {
            fs::create_dir_all(p).unwrap();
            fs::write(p.join(&name), format!("DWIDX004{}", "c".repeat(64))).unwrap();
            fs::write(p.join("data.vcd"), "keep").unwrap();
            fs::write(p.join(format!("{}.dwidx", "d".repeat(64))), "foreign").unwrap();
        }
        let mut policy = Policy {
            directory: b.clone(),
            ..Policy::default()
        };
        remember(&base, Path::new("Delta"), &policy).unwrap();
        assert!(!base.join("wave-cache-ledger").exists());
        policy.mode = CacheMode::Disk;
        remember(&base, Path::new("Delta"), &policy).unwrap();
        let all = inventory(&base, &a, 1, None).unwrap();
        assert_eq!(all["entries"].as_array().unwrap().len(), 2);
        assert!(inventory(&base, &a, 1, Some("../data")).is_err());
        assert!(inventory(&base, &a, 1, Some(&hash(&a))).is_err());
        let left = inventory(&base, &a, 1, Some(&hash(&b))).unwrap();
        assert_eq!(left["entries"].as_array().unwrap().len(), 1);
        assert!(a.join(&name).exists() && !b.join(&name).exists() && b.join("data.vcd").exists());
        assert_eq!(fs::read_dir(&b).unwrap().count(), 2);
        assert_eq!(
            inventory(&base, &a, 0, Some(&hash(&a))).unwrap()["entries"],
            json!([])
        );
        fs::remove_dir_all(base).unwrap();
    }
}
