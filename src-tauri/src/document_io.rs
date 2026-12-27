//! Local editor commits. Keep the existing file intact until the replacement is durable.
use crate::{
    encode_doc_bytes, newline_stats, normalize_newlines, prefers_crlf, DocLayout, UTF8_BOM,
};
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use uuid::Uuid;

static COMMITS: Mutex<()> = Mutex::new(());
const CONFLICT: &str = "DW_EDIT_CONFLICT";

struct Pending(PathBuf);
impl Drop for Pending {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn stage(file: &Path, bytes: &[u8]) -> Result<Pending, String> {
    let path = file.with_file_name(format!(".digwriter-{}.tmp", Uuid::new_v4()));
    let mut handle = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| format!("无法创建同目录临时文件: {e}"))?;
    let pending = Pending(path);
    let result = handle.write_all(bytes).and_then(|_| handle.sync_all());
    drop(handle);
    result.map_err(|e| format!("写入临时文件失败: {e}"))?;
    Ok(pending)
}

pub fn atomic(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let staged = stage(file, bytes)?;
    fs::rename(&staged.0, file).map_err(|e| format!("保存失败: {e}"))
}

// Publish a fully staged *new* sidecar without replacing a file which
// another instance or a Git update created during serialization.
#[cfg(windows)]
pub(crate) fn publish_new(staged: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<u16>>()
    };
    let (from, to) = (wide(staged), wide(target));
    // SAFETY: two distinct owned, terminated buffers live through the synchronous call.
    // MoveFileW (without REPLACE_EXISTING) refuses to overwrite an existing target.
    let moved =
        unsafe { windows_sys::Win32::Storage::FileSystem::MoveFileW(from.as_ptr(), to.as_ptr()) };
    if moved == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}
#[cfg(not(windows))]
pub(crate) fn publish_new(staged: &Path, target: &Path) -> std::io::Result<()> {
    // The pending guard unlinks the staging name after publication.
    fs::hard_link(staged, target)
}

pub fn create(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let _order = COMMITS.lock().map_err(|_| "保存队列异常")?;
    let pending = stage(file, bytes)?;
    publish_new(&pending.0, file).map_err(|err| {
        if err.kind() == ErrorKind::AlreadyExists {
            CONFLICT.to_owned()
        } else {
            format!("创建失败，未覆盖目标文件: {err}")
        }
    })
}

fn read_existing(file: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(file) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("无法核对磁盘版本: {e}")),
    }
}

fn backup(file: &Path, before: &[u8]) -> Result<String, String> {
    let name = format!(
        "{}.{}.bak",
        file.file_name().unwrap_or_default().to_string_lossy(),
        Uuid::new_v4()
    );
    let target = file.with_file_name(&name);
    let mut out = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| format!("未创建冲突备份，原文件未替换: {e}"))?;
    if let Err(e) = out.write_all(before).and_then(|_| out.sync_all()) {
        drop(out);
        let _ = fs::remove_file(target);
        return Err(format!("冲突备份失败，原文件未替换: {e}"));
    }
    Ok(name)
}

// Compare the actual text instead of depending on timestamps or truncating a u64 in JS.
// External editors can rename files independently. Check once more immediately before rename.
pub fn checked(
    file: &Path,
    content: &str,
    expected: &str,
    keep_external: bool,
) -> Result<Option<String>, String> {
    let _order = COMMITS.lock().map_err(|_| "保存队列异常")?;
    let before = read_existing(file)?;
    let raw = before.as_deref().unwrap_or_default();
    let disk = std::str::from_utf8(raw).map_err(|_| "磁盘文件已不是 UTF-8，无法安全覆盖")?;
    let plain = |s: &str| normalize_newlines(s.trim_start_matches('\u{feff}')).into_owned();
    let changed = before.is_none() || (disk != expected && plain(disk) != plain(expected));
    if changed && !keep_external {
        return Err(CONFLICT.to_owned());
    }
    let layout_source = if before.is_some() { disk } else { expected };
    let (crlf, lf) = newline_stats(layout_source);
    let layout = DocLayout {
        crlf: prefers_crlf(crlf, lf),
        bom: layout_source.as_bytes().starts_with(&UTF8_BOM),
    };
    let body = content.strip_prefix('\u{feff}').unwrap_or(content);
    let bytes = encode_doc_bytes(&normalize_newlines(body), layout);
    if before.is_some() && bytes == raw {
        return Ok(None);
    }
    let staged = stage(file, &bytes)?;
    let copy = if changed && before.is_some() {
        Some(backup(file, raw)?)
    } else {
        None
    };
    if read_existing(file)? != before {
        return Err(CONFLICT.to_owned());
    }
    fs::rename(&staged.0, file).map_err(|e| format!("保存失败: {e}"))?;
    Ok(copy)
}

// All files in a refactoring share the normal save queue. Prepare durable
// replacements and independent backups before publishing the first change.
#[derive(serde::Deserialize)]
pub struct SourceEdit {
    path: PathBuf,
    expected: String,
    content: String,
}

struct Prepared {
    edit: SourceEdit,
    staged: Pending,
    backup: PathBuf,
}

#[tauri::command(async)]
pub fn apply_code_edits(
    changes: Vec<SourceEdit>,
    state: tauri::State<crate::AppState>,
) -> Result<Vec<PathBuf>, String> {
    apply_batch(&crate::canonical_workspace(&state)?, changes, |_, item| {
        fs::rename(&item.staged.0, &item.edit.path).map_err(|e| format!("提交失败 {e}"))
    })
}

fn apply_batch(
    root: &Path,
    changes: Vec<SourceEdit>,
    publish: impl Fn(usize, &Prepared) -> Result<(), String>,
) -> Result<Vec<PathBuf>, String> {
    let _queue = COMMITS.lock().map_err(|_| "保存队列异常")?;
    let mut paths = std::collections::HashSet::new();
    let mut plan = Vec::new();
    for mut edit in changes {
        let path = edit.path.canonicalize().map_err(|e| e.to_string())?;
        let ext = path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        if !path.starts_with(root)
            || !path.is_file()
            || !crate::TEXT_EXTENSIONS.contains(&ext.as_str())
            || !paths.insert(path.clone())
            || edit.expected.contains('\0')
            || edit.content.contains('\0')
        {
            return Err("重构仅支持当前工作区内不重复的源码文件".into());
        }
        if read_existing(&path)?.as_deref() != Some(edit.expected.as_bytes()) {
            return Err(format!("{CONFLICT} {}", path.display()));
        }
        if edit.expected == edit.content {
            continue;
        }
        let staged = stage(&path, edit.content.as_bytes())?;
        let permissions = fs::metadata(&path)
            .map_err(|e| e.to_string())?
            .permissions();
        if permissions.readonly() {
            return Err(format!("只读文件 {}", path.display()));
        }
        fs::set_permissions(&staged.0, permissions).map_err(|e| e.to_string())?;
        edit.path = path;
        plan.push(Prepared {
            edit,
            staged,
            backup: PathBuf::new(),
        });
    }
    for item in &mut plan {
        let file = &item.edit.path;
        item.backup = file.with_file_name(backup(file, item.edit.expected.as_bytes())?);
    }
    for (index, item) in plan.iter().enumerate() {
        let result = read_existing(&item.edit.path).and_then(|disk| {
            if disk.as_deref() == Some(item.edit.expected.as_bytes()) {
                publish(index, item)
            } else {
                Err(CONFLICT.to_string())
            }
        });
        if let Err(err) = result {
            let mut manual = Vec::new();
            for done in plan[..index].iter().rev() {
                // Never overwrite a third party's edit during recovery.
                let file = &done.edit.path;
                if fs::read(file).ok().as_deref() != Some(done.edit.content.as_bytes())
                    || fs::copy(&done.backup, &done.staged.0).is_err()
                    || fs::rename(&done.staged.0, file).is_err()
                {
                    manual.push(done.backup.display().to_string());
                }
            }
            return Err(if manual.is_empty() {
                format!("{err}，重构已中止。原始文件备份保留在同目录。")
            } else {
                format!(
                    "{err}，外部更改阻止了回滚，请检查备份 {}",
                    manual.join(", ")
                )
            });
        }
    }
    Ok(plan.into_iter().map(|f| f.backup).collect())
}

// Graph metadata is not a preview. A size-limited text preview used to conflate
// large, missing, inaccessible and malformed graphs and then overwrite all four.
#[tauri::command(async)]
pub fn read_graph_file(
    path: String,
    state: tauri::State<crate::AppState>,
) -> Result<Option<String>, String> {
    let file = Path::new(&path);
    let name = file
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if !matches!(name, "graph.json" | "graph.json.bak")
        && !name.to_lowercase().ends_with(".nodes.json")
    {
        return Err("无效图谱文件名".into());
    }
    crate::ensure_writable_parent(file.parent().ok_or("缺少图谱目录")?, &state)?;
    if !file.try_exists().map_err(|e| e.to_string())? {
        return Ok(None);
    }
    let file = crate::ensure_inside(file, &state)?;
    fs::read_to_string(file)
        .map(Some)
        .map_err(|e| format!("无法读取图谱文件，{e}"))
}

#[tauri::command(async)]
pub fn save_workspace_graph(
    path: String,
    content: String,
    expected: Option<String>,
    state: tauri::State<crate::AppState>,
) -> Result<(), String> {
    let target = Path::new(&path);
    let folder = target.parent().ok_or("缺少图谱目录")?;
    let base = folder.parent().ok_or("缺少工作区")?;
    if !target.ends_with(".digwriter/graph.json")
        || crate::ensure_inside(base, &state)? != crate::canonical_workspace(&state)?
    {
        return Err("工作区已改变，未写入图谱".into());
    }
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let parent = crate::ensure_inside(folder, &state)?;
    for name in ["graph.json", "graph.json.bak"] {
        let path = parent.join(name);
        if path.try_exists().map_err(|e| e.to_string())? {
            crate::ensure_inside(&path, &state)?;
        }
    }
    commit_graph(&parent.join("graph.json"), &content, expected.as_deref())
}

fn commit_graph(file: &Path, content: &str, expected: Option<&str>) -> Result<(), String> {
    let _order = COMMITS.lock().map_err(|_| "保存队列异常")?;
    let old = read_existing(file)?;
    if old.as_deref() != expected.map(str::as_bytes) {
        return Err(CONFLICT.to_owned());
    }
    let bytes = content.as_bytes();
    if Some(bytes) == old.as_deref() {
        return Ok(());
    }
    let staged = stage(file, bytes)?;
    if let Some(before) = old.as_deref() {
        atomic(&file.with_file_name("graph.json.bak"), before)?;
    }
    if read_existing(file)? != old {
        return Err(CONFLICT.to_owned());
    }
    fs::rename(&staged.0, file).map_err(|e| format!("图谱写入失败，{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dw-editor-test-{}", Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        dir.join("设计.md")
    }
    #[test]
    fn refactor_stages_every_file_and_rolls_back_only_its_own_writes() {
        let dir = fixture().parent().unwrap().canonicalize().unwrap();
        let a = dir.join("a.sv");
        let b = dir.join("b.sv");
        let original = "\u{feff}module a;\r\n\tlogic en;\nendmodule\r\n";
        for path in [&a, &b] {
            fs::write(path, original).unwrap();
        }
        let edit = |p: &Path| SourceEdit {
            path: p.to_path_buf(),
            expected: original.into(),
            content: original.replace(" en;", " capture_en;"),
        };
        assert!(apply_batch(&dir, vec![edit(&a), edit(&a)], |_, _| panic!()).is_err());
        fs::write(&b, "changed").unwrap();
        assert!(apply_batch(&dir, vec![edit(&a), edit(&b)], |_, _| panic!()).is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::write(&b, original).unwrap();
        let attempt = apply_batch(&dir, vec![edit(&a), edit(&b)], |index, p| {
            if index == 1 {
                return Err("busy".into());
            }
            fs::rename(&p.staged.0, &p.edit.path).map_err(|e| e.to_string())
        });
        assert!(attempt.unwrap_err().contains("busy"));
        assert_eq!(fs::read_to_string(&a).unwrap(), original);
        assert_eq!(fs::read_to_string(&b).unwrap(), original);
        let copies = apply_batch(&dir, vec![edit(&a), edit(&b)], |_, p| {
            fs::rename(&p.staged.0, &p.edit.path).map_err(|e| e.to_string())
        })
        .unwrap();
        assert_eq!(copies.len(), 2);
        assert_eq!(fs::read_to_string(&copies[0]).unwrap(), original);
        assert_eq!(fs::read_to_string(&a).unwrap(), edit(&a).content);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn new_sidecar_is_exclusive_and_keeps_existing_bytes() {
        let file = fixture().with_file_name("设计.drawio");
        let dir = file.parent().unwrap();
        let large = "图".repeat(6_000_000);
        create(&file, large.as_bytes()).unwrap();
        assert_eq!(create(&file, b"late").unwrap_err(), CONFLICT);
        assert_eq!(fs::read_to_string(&file).unwrap(), large);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn large_graph_keeps_predecessor_and_checks_new_files() {
        let file = fixture().with_file_name("graph.json");
        let dir = file.parent().unwrap();
        let old = "图".repeat(800_000);
        commit_graph(&file, &old, None).unwrap();
        assert_eq!(commit_graph(&file, "new", None).unwrap_err(), CONFLICT);
        assert!(!dir.join("graph.json.bak").exists());
        commit_graph(&file, "new", Some(&old)).unwrap();
        assert_eq!(fs::read_to_string(dir.join("graph.json.bak")).unwrap(), old);
        assert_eq!(
            commit_graph(&file, "third", Some(&old)).unwrap_err(),
            CONFLICT
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "new");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn graph_backup_error_keeps_main() {
        let file = fixture().with_file_name("graph.json");
        let dir = file.parent().unwrap();
        fs::write(&file, "old").unwrap();
        fs::create_dir(dir.join("graph.json.bak")).unwrap();
        assert!(commit_graph(&file, "new", Some("old")).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "old");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn same_size_external_edit_is_protected_and_backed_up() {
        let file = fixture();
        let dir = file.parent().unwrap();
        let other = "\u{feff}BCD\r\n";
        fs::write(&file, other).unwrap();
        assert_eq!(
            checked(&file, "new\n", "ABC\n", false).unwrap_err(),
            CONFLICT
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), other);
        let copy = checked(&file, "new\n", "ABC\n", true).unwrap().unwrap();
        assert_eq!(fs::read_to_string(dir.join(copy)).unwrap(), other);
        assert_eq!(fs::read_to_string(&file).unwrap(), "\u{feff}new\r\n");
        assert!(checked(&file, "\u{feff}newer\n", "new\n", false)
            .unwrap()
            .is_none());
        assert_eq!(fs::read_to_string(&file).unwrap(), "\u{feff}newer\r\n");
        assert_eq!(fs::read_dir(dir).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn missing_or_unreadable_predecessor_never_silently_overwritten() {
        let file = fixture();
        assert_eq!(
            checked(&file, "draft", "previous", false).unwrap_err(),
            CONFLICT
        );
        assert!(!file.exists());
        fs::write(&file, [0xff, 0x80]).unwrap();
        assert!(checked(&file, "draft", "previous", true).is_err());
        assert_eq!(fs::read(&file).unwrap(), vec![0xff, 0x80]);
        fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }
    #[test]
    fn two_writers_with_the_same_base_cannot_both_win() {
        let file = fixture();
        fs::write(&file, "initial").unwrap();
        let sibling = file.with_extension("md.tmp");
        fs::write(&sibling, "owned by another app").unwrap();
        let attempts = ["a", "b"].map(|s| {
            let file = file.clone();
            std::thread::spawn(move || checked(&file, s, "initial", false))
        });
        let outcomes = attempts.map(|h| h.join().unwrap());
        assert_eq!(outcomes.iter().filter(|s| s.is_ok()).count(), 1);
        assert_eq!(fs::read_to_string(sibling).unwrap(), "owned by another app");
        fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }
    #[test]
    fn failed_replace_cleans_its_own_temp() {
        let file = fixture();
        fs::create_dir(&file).unwrap();
        assert!(atomic(&file, b"not a directory").is_err());
        assert!(file.is_dir());
        assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
        fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }
}
