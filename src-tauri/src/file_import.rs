//! Streaming imports from WebView File objects. Each submission owns a handle
//! and a random same-directory staging name. No partially written target is
//! visible, and committing a name can never replace a concurrently saved file.
use crate::{canonical_workspace, display_path, document_io, unique_import_path, AppState};
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    ipc::{InvokeBody, Request},
    State,
};
use uuid::Uuid;

const SPACE_INTERVAL: u64 = 32 * 1024 * 1024;

#[cfg(windows)]
fn available(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let mut path: Vec<u16> = dir.as_os_str().encode_wide().collect();
    if path.last() != Some(&(b'\\' as u16)) {
        path.push(b'\\' as u16);
    }
    path.push(0);
    let mut remaining = 0;
    // SAFETY: the directory is NUL terminated, the output is valid for this call.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            path.as_ptr(),
            &mut remaining,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(remaining)
}
#[cfg(not(windows))]
fn available(_: &Path) -> Option<u64> {
    None
}

fn space_for(bytes: u64, free: Option<u64>) -> Result<(), String> {
    if let Some(available) = free {
        if bytes > available {
            return Err(format!(
                "目标磁盘空间不足，还需写入 {} MiB，可用 {} MiB",
                bytes.div_ceil(1024 * 1024),
                available / (1024 * 1024)
            ));
        }
    }
    Ok(())
}

#[cfg(windows)]
fn mark_for_removal(file: &File, enabled: bool) -> io::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        FileDispositionInfo, SetFileInformationByHandle, FILE_DISPOSITION_INFO,
    };
    // An explicit disposition can be revoked just before a successful publish.
    // FILE_FLAG_DELETE_ON_CLOSE cannot. Otherwise a process exit closes the
    // pending handle and Windows reclaims the incomplete bytes.
    let disposition = FILE_DISPOSITION_INFO {
        DeleteFile: enabled,
    };
    // SAFETY: the file owns the handle and the buffer layout matches the class.
    let result = unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            std::ptr::from_ref(&disposition).cast(),
            std::mem::size_of_val(&disposition) as u32,
        )
    };
    if result != 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}
#[cfg(not(windows))]
fn mark_for_removal(_: &File, _: bool) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

struct Staging {
    path: PathBuf,
    remove_on_drop: bool,
}
impl Drop for Staging {
    fn drop(&mut self) {
        // Standard clean-up on file systems which do not support disposition
        // changes, and when publication fails after disarming disposition.
        if self.remove_on_drop {
            let _ = fs::remove_file(&self.path);
        }
    }
}

struct Transfer {
    // Field order ensures that the handle closes before the fallback cleanup.
    file: File,
    staging: Staging,
    root: PathBuf,
    dir: PathBuf,
    name: String,
    total: u64,
    written: u64,
    next_check: u64,
}

impl Transfer {
    fn new(state: &AppState, directory: &str, name: String, total: u64) -> Result<Self, String> {
        let root = canonical_workspace(state)?;
        let dir = Path::new(directory)
            .canonicalize()
            .map_err(|e| format!("无法访问导入目录: {e}"))?;
        if !dir.starts_with(&root) || !dir.is_dir() {
            return Err("请选择当前工作区内的文件夹".into());
        }
        space_for(total, available(&dir))?;
        let path = dir.join(format!(".digwriter-{}.tmp", Uuid::new_v4()));
        let mut opts = OpenOptions::new();
        opts.create_new(true).write(true);
        #[cfg(windows)]
        let handle = {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::{DELETE, FILE_GENERIC_WRITE};
            let mut exclusive = opts.clone();
            exclusive
                .access_mode(FILE_GENERIC_WRITE | DELETE)
                .share_mode(0);
            exclusive.open(&path).or_else(|e| {
                if e.kind() == io::ErrorKind::PermissionDenied {
                    opts.open(&path)
                } else {
                    Err(e)
                }
            })
        };
        #[cfg(not(windows))]
        let handle = opts.open(&path);
        let file = handle.map_err(|e| format!("无法创建导入临时文件: {e}"))?;
        let remove_on_drop = mark_for_removal(&file, true).is_err();
        Ok(Self {
            file,
            staging: Staging {
                path,
                remove_on_drop,
            },
            root,
            dir,
            name,
            total,
            written: 0,
            next_check: SPACE_INTERVAL,
        })
    }

    fn append(&mut self, offset: u64, bytes: &[u8]) -> Result<u64, String> {
        if self.written != offset || bytes.len() as u64 > self.total - self.written {
            return Err("导入顺序或长度有误，请重新选择文件".into());
        }
        if offset >= self.next_check {
            space_for(self.total - offset, available(&self.dir))?;
            self.next_check = offset.saturating_add(SPACE_INTERVAL);
        }
        self.file
            .write_all(bytes)
            .map_err(|e| format!("写入临时文件失败: {e}"))?;
        self.written += bytes.len() as u64;
        Ok(self.written)
    }

    fn finish(mut self, state: &AppState) -> Result<String, String> {
        if self.written != self.total {
            return Err("文件尚未完整传输，已取消导入".into());
        }
        self.file
            .sync_all()
            .map_err(|e| format!("保存导入文件失败: {e}"))?;
        // Keep switching the workspace and publishing a completed file ordered.
        let root = state.workspace.lock().map_err(|_| "工作区状态不可用")?;
        if root.canonicalize().ok().as_ref() != Some(&self.root)
            || self.dir.canonicalize().ok().as_ref() != Some(&self.dir)
        {
            return Err("工作区或目标目录已变更，已取消导入".into());
        }
        if !self.staging.remove_on_drop {
            mark_for_removal(&self.file, false).map_err(|e| format!("无法确认导入文件: {e}"))?;
            self.staging.remove_on_drop = true;
        }
        drop(self.file);
        let path = &self.staging.path;
        let meta = path
            .symlink_metadata()
            .map_err(|e| format!("无法检查导入文件: {e}"))?;
        if !meta.is_file() || meta.len() != self.total {
            return Err("导入数据发生变更，未创建目标文件".into());
        }
        for _ in 0..16 {
            let name = unique_import_path(&self.dir, &self.name);
            match document_io::publish_new(path, &name) {
                Ok(()) => {
                    #[cfg(windows)]
                    {
                        self.staging.remove_on_drop = false;
                    } // MoveFile consumed the staging name.
                    return Ok(display_path(&name));
                }
                Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(err) => return Err(format!("创建失败，未覆盖已有文件: {err}")),
            }
        }
        Err("同名文件正被其他程序创建，请稍后重试".into())
    }
}

// The sequence id is the only handle sent back to JS. A request never
// supplies a staging filename or overrides the destination after starting.
#[derive(Default)]
pub struct Imports(Mutex<HashMap<String, Transfer>>);

impl Imports {
    pub fn reset(&self) {
        if let Ok(mut entries) = self.0.lock() {
            entries.clear();
        }
    }

    fn start(&self, job: Transfer) -> Result<String, String> {
        let id = Uuid::new_v4().to_string();
        self.0
            .lock()
            .map_err(|_| "导入队列不可用")?
            .insert(id.clone(), job);
        Ok(id)
    }

    fn chunk(&self, id: &str, offset: u64, bytes: &[u8]) -> Result<u64, String> {
        let mut queue = self.0.lock().map_err(|_| "导入队列不可用")?;
        let job = queue.get_mut(id).ok_or("文件导入已结束")?;
        let result = job.append(offset, bytes);
        if result.is_err() {
            queue.remove(id);
        }
        result
    }

    fn take(&self, id: &str) -> Result<Option<Transfer>, String> {
        Ok(self.0.lock().map_err(|_| "导入队列不可用")?.remove(id))
    }
}

#[tauri::command(async)]
pub fn begin_file_import(
    dir: String,
    name: String,
    size: u64,
    state: State<AppState>,
    imports: State<Imports>,
) -> Result<String, String> {
    imports.start(Transfer::new(&state, &dir, name, size)?)
}

#[tauri::command(async)]
pub fn append_file_import(request: Request<'_>, imports: State<Imports>) -> Result<u64, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要二进制文件数据".into());
    };
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .ok_or("缺少分块标识")
    };
    let id = header("x-dw-import")?;
    let offset = header("x-dw-offset")?
        .parse::<u64>()
        .map_err(|_| "文件位置无效")?;
    imports.chunk(id, offset, bytes)
}

#[tauri::command(async)]
pub fn finish_file_import(
    id: String,
    state: State<AppState>,
    imports: State<Imports>,
) -> Result<String, String> {
    imports.take(&id)?.ok_or("文件导入已结束")?.finish(&state)
}

#[tauri::command(async)]
pub fn abort_file_import(id: String, imports: State<Imports>) -> Result<(), String> {
    imports.take(&id)?;
    Ok(())
}

// Compatibility for project plugins that already pass a base64 data string.
pub fn from_base64(
    state: &AppState,
    dir: &str,
    name: String,
    data: &str,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    // Decode whole base64 groups so an old plugin does not also retain a
    // second, full-size native byte buffer. Padding can appear only at EOF.
    let data = data.as_bytes();
    if data.len() % 4 != 0 {
        return Err("文件内容无效".into());
    }
    let padding = if data.ends_with(b"==") {
        2
    } else {
        usize::from(data.ends_with(b"="))
    };
    if data[..data.len() - padding].contains(&b'=') {
        return Err("文件内容无效".into());
    }
    let mut job = Transfer::new(state, dir, name, ((data.len() / 4) * 3 - padding) as u64)?;
    for block in data.chunks(256 * 1024) {
        let bytes = STANDARD.decode(block).map_err(|_| "文件内容无效")?;
        job.append(job.written, &bytes)?;
    }
    job.finish(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);
    impl Fixture {
        fn directory() -> Self {
            let dir = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("dw-import-{}", Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }
        fn state(&self) -> AppState {
            AppState {
                workspace: Mutex::new(self.0.clone()),
            }
        }
        fn begin(&self, size: u64) -> Transfer {
            Transfer::new(
                &self.state(),
                &self.0.to_string_lossy(),
                "引脚 data.bin".into(),
                size,
            )
            .unwrap()
        }
        fn empty(&self) -> bool {
            fs::read_dir(&self.0).unwrap().next().is_none()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            if let Ok(entries) = fs::read_dir(&self.0) {
                for entry in entries.flatten() {
                    if entry.file_type().is_ok_and(|kind| kind.is_file()) {
                        let _ = fs::remove_file(entry.path());
                    }
                }
            }
            let _ = fs::remove_dir(&self.0);
        }
    }

    #[test]
    fn no_target_before_verified_finish() {
        let temp = Fixture::directory();
        let queue = Imports::default();
        let id = queue.start(temp.begin(8)).unwrap();
        assert_eq!(queue.chunk(&id, 0, b"ab").unwrap(), 2);
        assert!(!temp.0.join("引脚 data.bin").exists());
        assert!(queue.chunk(&id, 0, b"ab").is_err());
        assert!(queue.take(&id).unwrap().is_none());
        assert!(temp.empty());
        let id = queue.start(temp.begin(1)).unwrap();
        assert!(queue.chunk(&id, 0, b"abc").is_err());
        assert!(temp.empty());
        let id = queue.start(temp.begin(800)).unwrap();
        queue.chunk(&id, 0, b"ab").unwrap();
        assert!(queue
            .take(&id)
            .unwrap()
            .unwrap()
            .finish(&temp.state())
            .is_err());
        assert!(temp.empty());
        let id = queue.start(temp.begin(800)).unwrap();
        queue.chunk(&id, 0, b"ab").unwrap();
        queue.reset();
        assert!(temp.empty());
        assert!(queue.chunk(&id, 2, b"abc").is_err());
    }

    #[test]
    fn switching_folders_and_unavailable_space_abort_imports() {
        let temp = Fixture::directory();
        let other = Fixture::directory();
        assert!(
            Transfer::new(&temp.state(), &other.0.to_string_lossy(), "test".into(), 1).is_err()
        );
        let mut file = temp.begin(3);
        file.append(0, b"123").unwrap();
        assert!(file.finish(&other.state()).is_err());
        assert!(temp.empty() && other.empty());
        assert!(space_for(8192, Some(6000)).is_err());
        assert!(space_for(8192, Some(8192)).is_ok());
        assert!(space_for(8192, None).is_ok());
        #[cfg(windows)]
        {
            assert!(available(&temp.0).is_some());
            assert!(Transfer::new(
                &temp.state(),
                &temp.0.to_string_lossy(),
                "test".into(),
                u64::MAX
            )
            .is_err());
            assert!(temp.empty());
        }
    }

    #[test]
    fn legacy_data_validates_the_last_block_before_publish() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let temp = Fixture::directory();
        let import = |data: &str| {
            from_base64(
                &temp.state(),
                &temp.0.to_string_lossy(),
                "old.bin".into(),
                data,
            )
        };
        for bad in ["=", "====", "abcde", "YQ==Yg==", "!123"] {
            assert!(import(bad).is_err());
        }
        let original = vec![231u8; 256 * 1024 + 3];
        let encoded = STANDARD.encode(&original);
        let mut corrupted = encoded.clone();
        corrupted.replace_range(256 * 1024..256 * 1024 + 1, "!");
        assert!(import(&corrupted).is_err());
        assert!(temp.empty());
        assert_eq!(fs::read(import(&encoded).unwrap()).unwrap(), original);
        assert!(fs::read(import("").unwrap()).unwrap().is_empty());
    }

    #[test]
    fn intact_chunks_and_competing_names_never_overwrite() {
        let temp = Fixture::directory();
        let name = "引脚 data.bin";
        let root = &temp.0.to_string_lossy();
        let mut first = temp.begin(5);
        let mut second = temp.begin(4);
        first.append(0, &[0, 255, 127]).unwrap();
        first.append(3, &[64, 1]).unwrap();
        second.append(0, b"ab\nc").unwrap();
        let path = from_base64(&temp.state(), root, name.into(), "eg==").unwrap();
        let jobs = [first, second].map(|f| {
            let state = temp.state();
            std::thread::spawn(move || f.finish(&state).unwrap())
        });
        let [left, right] = jobs.map(|t| t.join().unwrap());
        assert_eq!(fs::read(path).unwrap(), b"z");
        assert_eq!(fs::read(left).unwrap(), [0, 255, 127, 64, 1]);
        assert_eq!(fs::read(right).unwrap(), b"ab\nc");
        assert!(temp.0.join("引脚 data (2).bin").is_file());
        assert!(temp.0.join("引脚 data (3).bin").is_file());
        let path = temp.begin(0).finish(&temp.state()).unwrap();
        assert_eq!(fs::metadata(path).unwrap().len(), 0);
        assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 4);
    }

    #[cfg(windows)]
    #[test]
    fn unfinished_upload_removed_on_process_exit() {
        const KEY: &str = "DW_IMPORT_CHILD_DIR";
        if let Some(path) = std::env::var_os(KEY) {
            let path = PathBuf::from(path).canonicalize().unwrap();
            assert_eq!(
                path.parent(),
                Some(std::env::temp_dir().canonicalize().unwrap().as_path())
            );
            assert!(path
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("dw-import-"));
            let state = AppState {
                workspace: Mutex::new(path.clone()),
            };
            let mut transfer = Transfer::new(
                &state,
                &path.to_string_lossy(),
                "partial.bin".into(),
                3 * 1024 * 1024,
            )
            .unwrap();
            assert!(!transfer.staging.remove_on_drop);
            transfer.append(0, &vec![0x41; 1024 * 1024]).unwrap();
            // Simulate an interrupted process, deliberately bypassing Rust Drop.
            std::process::exit(34);
        }
        let temp = Fixture::directory();
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "file_import::tests::unfinished_upload_removed_on_process_exit",
            ])
            .env(KEY, &temp.0)
            .output()
            .unwrap();
        assert_eq!(
            result.status.code(),
            Some(34),
            "{}",
            String::from_utf8_lossy(&result.stdout)
        );
        assert!(temp.empty());
    }
}
