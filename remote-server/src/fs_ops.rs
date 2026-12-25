//! `fs.*` 实现：stat / list / read / write / mkdir / rename / remove。
//!
//! 安全与上限：
//! * 路径经 [`crate::paths::validate`] 校验（拒绝空、NUL、相对路径）；
//! * `fs.read` 文件超过 [`MAX_READ_BYTES`]（8 MiB）报错；
//! * `fs.write` 解码后的内容超过 [`MAX_WRITE_BYTES`]（8 MiB）报错；
//! * `mtime` 为 Unix 秒，与现有 SFTP 层一致。

use std::fs;
use std::io;
use std::path::Path;
use std::time::UNIX_EPOCH;

use remote_proto::{
    b64_decode, b64_encode, Empty, ErrorKind, FsEntry, FsListParams, FsMkdirParams, FsReadParams,
    FsReadResult, FsRemoveParams, FsRenameParams, FsStatParams, FsStatResult, FsWriteParams,
    FsWriteResult, RpcError, MAX_READ_BYTES, MAX_WRITE_BYTES,
};

use crate::paths;

/// `fs.stat`
pub fn stat(params: FsStatParams) -> Result<FsStatResult, RpcError> {
    let path = paths::validate(&params.path)?;
    let meta = fs::metadata(&path).map_err(|err| io_error(&path, err))?;
    let is_dir = meta.is_dir();
    Ok(FsStatResult {
        path: params.path,
        is_dir,
        // 与 fs.list 保持一致：目录的 size 固定为 0（各平台目录大小语义不同）。
        size: if is_dir { 0 } else { meta.len() },
        mtime: mtime_secs(&meta),
    })
}

/// `fs.list`：目录在前、名不区分大小写排序。
pub fn list(params: FsListParams) -> Result<Vec<FsEntry>, RpcError> {
    let path = paths::validate(&params.path)?;
    let meta = fs::metadata(&path).map_err(|err| io_error(&path, err))?;
    if !meta.is_dir() {
        return Err(RpcError::new(
            ErrorKind::InvalidParams,
            format!("不是目录：{}", params.path),
        ));
    }

    let mut entries: Vec<FsEntry> = Vec::new();
    let read_dir = fs::read_dir(&path).map_err(|err| io_error(&path, err))?;
    for item in read_dir {
        let item = match item {
            Ok(item) => item,
            Err(err) => {
                crate::log_err(&format!("读取目录项失败（已跳过）：{err}"));
                continue;
            }
        };
        let name = item.file_name().to_string_lossy().to_string();
        let meta = match item
            .metadata()
            .or_else(|_| fs::symlink_metadata(item.path()))
        {
            Ok(meta) => meta,
            Err(err) => {
                crate::log_err(&format!("读取目录项属性失败（已跳过）：{name}：{err}"));
                continue;
            }
        };
        let entry_path = path.join(&name);
        entries.push(FsEntry {
            name,
            path: entry_path.to_string_lossy().to_string(),
            is_dir: meta.is_dir(),
            size: if meta.is_dir() { 0 } else { meta.len() },
            mtime: mtime_secs(&meta),
        });
    }

    // 目录在前；再按名称不区分大小写排序（同名时按原样兜底，保证稳定）。
    entries.sort_by(|left, right| {
        right
            .is_dir
            .cmp(&left.is_dir)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
            .then_with(|| left.name.cmp(&right.name))
    });
    Ok(entries)
}

/// `fs.read`：内容 base64 返回，超过 8 MiB 报错。
pub fn read(params: FsReadParams) -> Result<FsReadResult, RpcError> {
    let path = paths::validate(&params.path)?;
    let meta = fs::metadata(&path).map_err(|err| io_error(&path, err))?;
    if meta.is_dir() {
        return Err(RpcError::new(
            ErrorKind::InvalidParams,
            format!("不能读取目录：{}", params.path),
        ));
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(RpcError::too_large(format!(
            "文件过大（{} 字节），fs.read 上限为 {} MiB，请下载后在本地打开",
            meta.len(),
            MAX_READ_BYTES / 1024 / 1024
        )));
    }
    let bytes = fs::read(&path).map_err(|err| io_error(&path, err))?;
    if bytes.len() as u64 > MAX_READ_BYTES {
        return Err(RpcError::too_large(format!(
            "文件过大（{} 字节），fs.read 上限为 {} MiB",
            bytes.len(),
            MAX_READ_BYTES / 1024 / 1024
        )));
    }
    Ok(FsReadResult {
        content: b64_encode(&bytes),
        size: bytes.len() as u64,
        mtime: mtime_secs(&meta),
    })
}

/// `fs.write`：带 `baseMtime`/`baseSize` 冲突检测；`force` 时强制覆盖。
///
/// 探测到冲突时不写盘，返回 `{conflict:true,mtime,size}`（远端现状）。
pub fn write(params: FsWriteParams) -> Result<FsWriteResult, RpcError> {
    let path = paths::validate(&params.path)?;
    let content = b64_decode(&params.content)
        .map_err(|err| RpcError::invalid_params(format!("content 不是合法 base64：{err}")))?;
    if content.len() > MAX_WRITE_BYTES {
        return Err(RpcError::too_large(format!(
            "写入内容过大（{} 字节），fs.write 上限为 {} MiB",
            content.len(),
            MAX_WRITE_BYTES / 1024 / 1024
        )));
    }

    let original = version(&path)?;
    let conflicts = |current: Option<&fs::Metadata>| {
        if params.force.unwrap_or(false) {
            return false;
        }
        let Some(meta) = current else {
            return params.base_mtime.is_some() || params.base_size.is_some();
        };
        params.base_mtime.is_some_and(|v| v != mtime_secs(meta))
            || params.base_size.is_some_and(|v| v != meta.len())
    };
    let conflict = |current: Option<&fs::Metadata>| FsWriteResult {
        conflict: true,
        mtime: current.map_or(0, mtime_secs),
        size: current.map_or(0, fs::Metadata::len),
    };
    if conflicts(original.as_ref()) {
        return Ok(conflict(original.as_ref()));
    }
    let stage = stage_file(&path, &content, original.as_ref())?;
    let current = version(&path)?;
    if conflicts(current.as_ref())
        || (!params.force.unwrap_or(false)
            && current.as_ref().map(|m| (m.len(), m.modified().ok()))
                != original.as_ref().map(|m| (m.len(), m.modified().ok())))
    {
        return Ok(conflict(current.as_ref()));
    }
    fs::rename(&stage.0, &path).map_err(|err| io_error(&path, err))?;
    let meta = fs::metadata(&path).map_err(|err| io_error(&path, err))?;
    Ok(FsWriteResult {
        conflict: false,
        mtime: mtime_secs(&meta),
        size: meta.len(),
    })
}

// Preserve the last good copy if the process runs out of disk space or loses
// permission. Do not turn a symlink into a different file by renaming over it.
fn version(path: &Path) -> Result<Option<fs::Metadata>, RpcError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => Ok(Some(meta)),
        Ok(_) => Err(RpcError::invalid_params(
            "请指定普通文件，符号链接需先解析为实际目标",
        )),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(io_error(path, err)),
    }
}
struct Temp(std::path::PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
fn stage_file(
    target: &Path,
    content: &[u8],
    meta: Option<&fs::Metadata>,
) -> Result<Temp, RpcError> {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = target.with_file_name(format!(
        ".digwriter-{}-{}-{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let handle = options.open(&file).map_err(|e| io_error(target, e))?;
    let stage = Temp(file);
    let mut writer = handle;
    writer
        .write_all(content)
        .map_err(|err| io_error(target, err))?;
    if let Some(meta) = meta {
        let permissions = meta.permissions();
        #[cfg(unix)]
        let permissions = {
            use std::os::unix::fs::PermissionsExt;
            fs::Permissions::from_mode(permissions.mode() & 0o777)
        };
        writer
            .set_permissions(permissions)
            .map_err(|err| io_error(target, err))?;
    }
    writer.sync_all().map_err(|err| io_error(target, err))?;
    Ok(stage)
}

/// `fs.mkdir`：已存在且是目录视为成功。
pub fn mkdir(params: FsMkdirParams) -> Result<Empty, RpcError> {
    let path = paths::validate(&params.path)?;
    match fs::create_dir_all(&path) {
        Ok(()) => Ok(Empty {}),
        Err(_err) if path.is_dir() => Ok(Empty {}),
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => Err(RpcError::conflict(format!(
            "目标已存在且不是目录：{}",
            params.path
        ))),
        Err(err) => Err(io_error(&path, err)),
    }
}

/// `fs.rename`
pub fn rename(params: FsRenameParams) -> Result<Empty, RpcError> {
    let from = paths::validate(&params.from)?;
    let to = paths::validate(&params.to)?;
    if from == to {
        return Ok(Empty {});
    }
    fs::rename(&from, &to).map_err(|err| {
        io_error(&from, err).with_detail(format!("{} -> {}", params.from, params.to))
    })?;
    Ok(Empty {})
}

/// `fs.remove`：`recursive` 时递归删除目录。
pub fn remove(params: FsRemoveParams) -> Result<Empty, RpcError> {
    let path = paths::validate(&params.path)?;
    let meta = fs::symlink_metadata(&path).map_err(|err| io_error(&path, err))?;
    if meta.is_dir() {
        if params.recursive.unwrap_or(false) {
            fs::remove_dir_all(&path).map_err(|err| io_error(&path, err))?;
        } else {
            fs::remove_dir(&path).map_err(|err| io_error(&path, err))?;
        }
    } else {
        fs::remove_file(&path).map_err(|err| io_error(&path, err))?;
    }
    Ok(Empty {})
}

/// 文件的 Unix 秒 mtime；不可用时为 0。
fn mtime_secs(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

/// 把 IO 错误映射为协议错误（NotFound/Permission/Conflict/IO）。
fn io_error(path: &Path, err: io::Error) -> RpcError {
    let kind = match err.kind() {
        io::ErrorKind::NotFound => ErrorKind::NotFound,
        io::ErrorKind::PermissionDenied => ErrorKind::Permission,
        io::ErrorKind::AlreadyExists => ErrorKind::Conflict,
        _ => ErrorKind::Io,
    };
    RpcError::new(kind, format!("文件操作失败：{err}"))
        .with_detail(path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "digwriter-rs-{tag}-{}-{nanos}-{counter}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("创建测试临时目录");
        dir
    }

    fn write_file(path: &Path, content: &str) -> FsWriteResult {
        write(FsWriteParams {
            path: path.to_string_lossy().to_string(),
            content: b64_encode(content.as_bytes()),
            base_mtime: None,
            base_size: None,
            force: None,
        })
        .expect("写入测试文件")
    }

    fn read_text(path: &Path) -> String {
        let result = read(FsReadParams {
            path: path.to_string_lossy().to_string(),
        })
        .expect("读取测试文件");
        String::from_utf8(b64_decode(&result.content).expect("解码内容")).expect("内容为 UTF-8")
    }

    #[test]
    fn abandoned_stage_keeps_the_old_document_and_removes_only_its_temp() {
        let dir = temp_dir("abandoned");
        let file = dir.join("guide.md");
        write_file(&file, "before");
        let stage = stage_file(&file, b"replacement", Some(&file.metadata().unwrap())).unwrap();
        assert_eq!(read_text(&file), "before");
        assert_eq!(fs::read(&stage.0).unwrap(), b"replacement");
        drop(stage);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        assert_eq!(read_text(&file), "before");
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn stat_of_directory_reports_zero_size() {
        let dir = temp_dir("statdir");
        let result = stat(FsStatParams {
            path: dir.to_string_lossy().to_string(),
        })
        .expect("stat 目录");
        assert!(result.is_dir);
        assert_eq!(result.size, 0, "目录 size 固定为 0");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_read_roundtrip() {
        let dir = temp_dir("roundtrip");
        let file = dir.join("note.md");
        let written = write_file(&file, "hello 世界\n");
        assert!(!written.conflict);
        assert_eq!(written.size, "hello 世界\n".len() as u64);
        assert!(written.mtime > 0, "mtime 应可读：{}", written.mtime);

        let result = read(FsReadParams {
            path: file.to_string_lossy().to_string(),
        })
        .expect("读取");
        assert_eq!(result.size, written.size);
        assert_eq!(read_text(&file), "hello 世界\n");

        let stat_result = stat(FsStatParams {
            path: file.to_string_lossy().to_string(),
        })
        .expect("stat");
        assert!(!stat_result.is_dir);
        assert_eq!(stat_result.size, written.size);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn conflict_detection_and_force() {
        let dir = temp_dir("conflict");
        let file = dir.join("conflict.txt");
        let written = write_file(&file, "v1");
        assert!(!written.conflict);

        // 基线：只比对 baseSize（大小不变），避免秒级 mtime 在测试中撞边界。
        let params = FsWriteParams {
            path: file.to_string_lossy().to_string(),
            content: b64_encode(b"v2"),
            base_mtime: None,
            base_size: Some(written.size),
            force: Some(false),
        };

        // 远端未改动：不冲突，正常写入。
        let ok = write(params.clone()).expect("基线写入");
        assert!(!ok.conflict, "基线应无冲突");

        // 模拟远端被别的程序修改（大小不同，保证冲突可判）。
        fs::write(&file, b"changed by someone else").expect("外部修改");
        let conflict = write(FsWriteParams {
            base_mtime: Some(ok.mtime),
            base_size: Some(ok.size),
            ..params.clone()
        })
        .expect("冲突检测");
        assert!(conflict.conflict, "应检测到冲突");
        assert_eq!(
            read_text(&file),
            "changed by someone else",
            "冲突时不得写盘"
        );

        // force 覆盖。
        let forced = write(FsWriteParams {
            force: Some(true),
            ..params.clone()
        })
        .expect("强制写入");
        assert!(!forced.conflict);
        assert_eq!(read_text(&file), "v2");

        // 文件已被删除 + 携带基线：算冲突。
        fs::remove_file(&file).expect("删除远端文件");
        let missing = write(params).expect("删除后的写入");
        assert!(missing.conflict, "基线存在但文件已删除应算冲突");
        assert_eq!((missing.mtime, missing.size), (0, 0));
        assert!(!file.exists(), "冲突时不得创建文件");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_provided_base_field_is_checked() {
        let dir = temp_dir("basefields");
        let file = dir.join("a.txt");
        let written = write_file(&file, "abc");
        let result = write(FsWriteParams {
            path: file.to_string_lossy().to_string(),
            content: b64_encode(b"abcd"),
            base_mtime: None,
            base_size: Some(written.size),
            force: None,
        })
        .expect("仅 baseSize 的写入");
        assert!(!result.conflict, "baseSize 相符应通过");
        let stale_size = write(FsWriteParams {
            path: file.to_string_lossy().to_string(),
            content: b64_encode(b"x"),
            base_mtime: None,
            base_size: Some(999_999),
            force: None,
        })
        .expect("仅 baseSize 冲突");
        assert!(stale_size.conflict);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn mkdir_rename_remove() {
        let dir = temp_dir("mutate");
        let sub = dir.join("sub");
        mkdir(FsMkdirParams {
            path: sub.to_string_lossy().to_string(),
        })
        .expect("创建目录");
        assert!(sub.is_dir());
        // 已存在且是目录：再次创建视为成功。
        mkdir(FsMkdirParams {
            path: sub.to_string_lossy().to_string(),
        })
        .expect("重复创建目录应成功");

        let file = dir.join("a.txt");
        write_file(&file, "content");
        let renamed = dir.join("b.txt");
        rename(FsRenameParams {
            from: file.to_string_lossy().to_string(),
            to: renamed.to_string_lossy().to_string(),
        })
        .expect("重命名");
        assert!(!file.exists() && renamed.exists());

        // 非递归删除非空目录应失败。
        let nested = sub.join("deep");
        mkdir(FsMkdirParams {
            path: nested.to_string_lossy().to_string(),
        })
        .expect("创建嵌套目录");
        write_file(&nested.join("x.txt"), "x");
        let err = remove(FsRemoveParams {
            path: sub.to_string_lossy().to_string(),
            recursive: None,
        })
        .expect_err("非空目录非递归删除应失败");
        assert_eq!(err.code, -32000, "{err}");

        remove(FsRemoveParams {
            path: sub.to_string_lossy().to_string(),
            recursive: Some(true),
        })
        .expect("递归删除");
        assert!(!sub.exists());

        remove(FsRemoveParams {
            path: renamed.to_string_lossy().to_string(),
            recursive: None,
        })
        .expect("删除文件");
        assert!(!renamed.exists());

        let missing = remove(FsRemoveParams {
            path: dir.join("missing.txt").to_string_lossy().to_string(),
            recursive: None,
        })
        .expect_err("删除不存在的文件应失败");
        assert_eq!(missing.code, -32000);
        assert_eq!(missing.kind(), ErrorKind::NotFound);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_sorts_directories_first_case_insensitively() {
        let dir = temp_dir("list");
        fs::create_dir_all(dir.join("beta")).expect("beta");
        fs::create_dir_all(dir.join("Alpha")).expect("Alpha");
        fs::write(dir.join("gamma.txt"), b"g").expect("gamma");
        fs::write(dir.join("delta.txt"), b"d").expect("delta");

        let entries = list(FsListParams {
            path: dir.to_string_lossy().to_string(),
        })
        .expect("列目录");
        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "beta", "delta.txt", "gamma.txt"]);
        assert!(entries[0].is_dir && entries[1].is_dir);
        assert!(!entries[2].is_dir);
        for entry in &entries {
            assert!(
                PathBuf::from(&entry.path).is_absolute(),
                "目录项路径应为绝对路径：{}",
                entry.path
            );
            assert!(entry.path.ends_with(&entry.name));
        }

        let file_path = dir.join("delta.txt");
        let err = list(FsListParams {
            path: file_path.to_string_lossy().to_string(),
        })
        .expect_err("对文件列目录应失败");
        assert_eq!(err.code, -32602);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_limit_is_enforced() {
        let dir = temp_dir("readlimit");
        let file = dir.join("big.bin");
        let bytes = vec![b'x'; MAX_READ_BYTES as usize + 1];
        fs::write(&file, &bytes).expect("写大文件");
        let err = read(FsReadParams {
            path: file.to_string_lossy().to_string(),
        })
        .expect_err("超过 8 MiB 应失败");
        assert_eq!(err.code, -32000);
        assert_eq!(err.kind(), ErrorKind::TooLarge);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_limit_is_enforced() {
        let dir = temp_dir("writelimit");
        let file = dir.join("big.bin");
        let content = b64_encode(&vec![b'x'; MAX_WRITE_BYTES + 1]);
        let err = write(FsWriteParams {
            path: file.to_string_lossy().to_string(),
            content,
            base_mtime: None,
            base_size: None,
            force: None,
        })
        .expect_err("超过 8 MiB 应失败");
        assert_eq!(err.code, -32000);
        assert_eq!(err.kind(), ErrorKind::TooLarge);
        assert!(!file.exists(), "超限时不应写盘");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_and_invalid_paths_are_reported() {
        let dir = temp_dir("missing");
        let missing = dir.join("nope.md");
        let err = read(FsReadParams {
            path: missing.to_string_lossy().to_string(),
        })
        .expect_err("不存在应失败");
        assert_eq!(err.kind(), ErrorKind::NotFound);

        let err = stat(FsStatParams {
            path: "  ".to_string(),
        })
        .expect_err("空路径应失败");
        assert_eq!(err.code, -32602);

        let err = stat(FsStatParams {
            path: "relative.md".to_string(),
        })
        .expect_err("相对路径应失败");
        assert_eq!(err.code, -32602);

        let err = read(FsReadParams {
            path: dir.to_string_lossy().to_string(),
        })
        .expect_err("读取目录应失败");
        assert_eq!(err.code, -32602);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_base64_content_is_rejected() {
        let dir = temp_dir("badb64");
        let err = write(FsWriteParams {
            path: dir.join("a.txt").to_string_lossy().to_string(),
            content: "!!!not-base64!!!".to_string(),
            base_mtime: None,
            base_size: None,
            force: None,
        })
        .expect_err("非法 base64 应失败");
        assert_eq!(err.code, -32602);
        let _ = fs::remove_dir_all(&dir);
    }
}
