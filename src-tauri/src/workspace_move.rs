//! A workspace rename moves the matching sidecars in the same parent
//! directories. Pre-flight all targets, never replace them on Windows, and
//! roll already completed moves back if a later rename fails.
use std::{
    fs, io,
    path::{Path, PathBuf},
};

use crate::{canonical_workspace, display_path, ensure_inside, validate_entry_name, AppState};

pub fn named_entry(path: &Path, state: &AppState) -> Result<PathBuf, String> {
    // Resolve the directory, not the final entry. Actions on a link must
    // never be redirected to the link's target.
    if !path.is_absolute() {
        return Err("工作区路径无效".into());
    }
    let parent = path.parent().ok_or("不能修改根目录")?;
    let name = path.file_name().ok_or("文件名无效")?;
    let source = ensure_inside(parent, state)?.join(name);
    if source == canonical_workspace(state)? {
        return Err("不能修改工作区根目录".into());
    }
    fs::symlink_metadata(&source).map_err(|e| format!("读取文件信息失败: {e}"))?;
    Ok(source)
}

fn exists(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("无法核对目标文件: {e}")),
    }
}

#[cfg(windows)]
fn move_new(src: &Path, dst: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let (a, b) = (wide(src), wide(dst));
    // Both vectors remain alive across the synchronous call. In particular
    // MOVEFILE_REPLACE_EXISTING is deliberately absent.
    if unsafe { MoveFileExW(a.as_ptr(), b.as_ptr(), 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(windows))]
fn move_new(src: &Path, dst: &Path) -> io::Result<()> {
    match fs::symlink_metadata(dst) {
        Ok(_) => return Err(io::ErrorKind::AlreadyExists.into()),
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    fs::rename(src, dst)
}

pub fn rename_entry(source: &Path, new_name: &str) -> Result<PathBuf, String> {
    let name = validate_entry_name(new_name)?;
    let target = source.with_file_name(name);
    if target == source {
        return Ok(target);
    }
    if exists(&target)? {
        return Err("同名文件或文件夹已存在".into());
    }
    move_new(source, &target).map_err(|e| format!("重命名失败: {e}"))?;
    Ok(target)
}

fn add_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut result = path.as_os_str().to_owned();
    result.push(suffix);
    PathBuf::from(result)
}

fn sidecar(root: &Path, folder: &str, relative: &Path, directory: bool) -> PathBuf {
    let path = root.join(".digwriter").join(folder).join(relative);
    if directory {
        path
    } else {
        add_suffix(&path, ".json")
    }
}

fn pending_moves(
    root: &Path,
    source: &Path,
    target: &Path,
) -> Result<Vec<(PathBuf, PathBuf)>, String> {
    let mut moves = Vec::new();
    let old = source.strip_prefix(root).map_err(|_| "文件不在工作区内")?;
    let new = target.strip_prefix(root).map_err(|_| "目标不在工作区内")?;
    let kind = fs::symlink_metadata(source)
        .map_err(|e| e.to_string())?
        .file_type();
    if exists(target)? {
        return Err("同名文件或文件夹已存在".into());
    }
    if !kind.is_symlink() && !old.starts_with(".digwriter") {
        let mut include = |from: PathBuf, to: PathBuf| -> Result<(), String> {
            // A missing sidecar directory needs no creation. Do not migrate
            // records through a redirected metadata directory.
            let dir = from.parent().ok_or("无效的关联文件目录")?;
            if !exists(dir)? {
                return Ok(());
            }
            let real = dir
                .canonicalize()
                .map_err(|e| format!("无法核对关联文件位置: {e}"))?;
            if real != dir {
                return Err(format!("关联文件目录发生重定向: {}", display_path(dir)));
            }
            if exists(&to)? {
                return Err(format!("目标关联记录已存在: {}", display_path(&to)));
            }
            if exists(&from)? {
                let meta = fs::symlink_metadata(&from).map_err(|e| e.to_string())?;
                if meta.file_type().is_symlink() || kind.is_dir() != meta.is_dir() {
                    return Err(format!("关联记录类型不匹配: {}", display_path(&from)));
                }
                moves.push((from, to));
            }
            Ok(())
        };
        for folder in ["annotations", "docs"] {
            include(
                sidecar(root, folder, old, kind.is_dir()),
                sidecar(root, folder, new, kind.is_dir()),
            )?;
        }
        if kind.is_file()
            && source
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("cir"))
        {
            include(add_suffix(source, ".bak"), add_suffix(target, ".bak"))?;
        }
    }
    moves.push((source.to_owned(), target.to_owned()));
    Ok(moves)
}

fn apply(moves: &[(PathBuf, PathBuf)]) -> Result<(), String> {
    for (i, (from, to)) in moves.iter().enumerate() {
        if let Err(error) = move_new(from, to) {
            let mut note = format!("重命名失败: {error}");
            for (old, new) in moves[..i].iter().rev() {
                if let Err(undo) = move_new(new, old) {
                    note.push_str(&format!("\n请核对关联文件 {}: {undo}", display_path(new)));
                }
            }
            return Err(note);
        }
    }
    Ok(())
}

pub fn rename_workspace_entry(
    root: &Path,
    source: &Path,
    new_name: &str,
) -> Result<PathBuf, String> {
    let target = source.with_file_name(validate_entry_name(new_name)?);
    if source == target {
        return Ok(target);
    }
    apply(&pending_moves(root, source, &target)?)?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> PathBuf {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/sf-desk-tests")
            .join(format!(
                "move-{}-{}-{}",
                name,
                std::process::id(),
                crate::timestamp_ms()
            ));
        fs::create_dir_all(&path).unwrap();
        path.canonicalize().unwrap()
    }

    fn put(file: &Path, text: &str) {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }

    #[test]
    fn rename_owns_the_sidecars_and_keeps_their_bytes() {
        let root = fixture("board");
        let doc = root.join("采样/输入.md");
        put(&doc, "# 采集");
        for area in ["annotations", "docs"] {
            let from = sidecar(&root, area, Path::new("采样/输入.md"), false);
            put(&from, area);
        }
        let moved = rename_workspace_entry(&root, &doc, "ADC.md").unwrap();
        assert_eq!(fs::read_to_string(moved).unwrap(), "# 采集");
        assert!(!doc.exists());
        rename_workspace_entry(&root, &root.join("采样"), "Logic").unwrap();
        for area in ["annotations", "docs"] {
            assert!(!root.join(".digwriter").join(area).join("采样").exists());
            let dest = sidecar(&root, area, Path::new("Logic/ADC.md"), false);
            assert_eq!(fs::read_to_string(dest).unwrap(), area);
        }
        let cir = root.join("Logic/board.cir");
        put(&cir, "current");
        put(&add_suffix(&cir, ".bak"), "original");
        let moved = rename_workspace_entry(&root, &cir, "counter.cir").unwrap();
        assert_eq!(
            fs::read_to_string(add_suffix(&moved, ".bak")).unwrap(),
            "original"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn conflict_or_late_failure_preserves_previous_paths() {
        let root = fixture("refuse");
        let doc = root.join("in.md");
        put(&doc, "src");
        let old = root.join(".digwriter/annotations/in.md.json");
        let target = root.join(".digwriter/annotations/out.md.json");
        put(&old, "keep-me");
        put(&target, "unrelated");
        assert!(rename_workspace_entry(&root, &doc, "out.md").is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "unrelated");
        assert!(doc.exists() && !root.join("out.md").exists());
        let late = root.join("occupied.md");
        let plan = pending_moves(&root, &doc, &late).unwrap();
        put(&late, "unrelated");
        assert!(apply(&plan).is_err());
        assert_eq!(fs::read_to_string(old).unwrap(), "keep-me");
        assert_eq!(fs::read_to_string(doc).unwrap(), "src");
        assert_eq!(fs::read_to_string(late).unwrap(), "unrelated");
        assert!(!root
            .join(".digwriter/annotations/occupied.md.json")
            .exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn entry_must_be_a_child_of_the_live_workspace() {
        let root = fixture("root");
        let current = root.join("scope");
        put(&current.join("test.md"), "in");
        put(&root.join("other.md"), "out");
        let state = AppState {
            workspace: std::sync::Mutex::new(current.clone()),
        };
        assert!(named_entry(&current, &state).is_err());
        assert!(named_entry(&root.join("other.md"), &state).is_err());
        assert_eq!(
            named_entry(&current.join("test.md"), &state).unwrap(),
            current.join("test.md")
        );
        fs::remove_dir_all(root).unwrap();
    }
}
