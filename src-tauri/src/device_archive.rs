//! Explicit, append-only PCAPNG recording. Users choose a new file. The
//! frontend receives a handle, never an unrestricted write or unlink API.
use crate::display_path;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::Mutex,
};
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const MIB: u64 = 1 << 20;
const MAX_CHUNK: usize = 8 << 20;
const HEADER: [u8; 28] = [
    10, 13, 13, 10, 28, 0, 0, 0, 77, 60, 43, 26, 1, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255,
    255, 28, 0, 0, 0,
];
fn io(e: std::io::Error) -> String {
    format!("记录写入失败 {e}")
}
fn budget(len: u64, used: u64, limit: u64, reserve: u64, free: u64) -> Result<(), String> {
    if used.saturating_add(len) > limit {
        return Err("达到本次记录容量上限，已停止写盘".into());
    }
    if free < len.saturating_add(reserve) {
        return Err("将低于最低磁盘余量，已停止写盘".into());
    }
    Ok(())
}
struct Sink {
    path: PathBuf,
    file: File,
    used: u64,
    limit: u64,
    reserve: u64,
}
fn validate(data: &[u8]) -> Result<(), String> {
    if !data.starts_with(&HEADER) || data.len() > MAX_CHUNK {
        return Err("PCAPNG 节头或批次大小无效".into());
    }
    let mut pos = 0;
    while pos < data.len() {
        let size = data.get(pos + 4..pos + 8).ok_or("记录块被截断")?;
        let n = u32::from_le_bytes(size.try_into().unwrap()) as usize;
        if n < 12 || n % 4 != 0 || n > data.len() - pos || &data[pos + n - 4..pos + n] != size {
            return Err("记录块长度无效".into());
        }
        pos += n;
    }
    Ok(())
}
impl Sink {
    fn create(mut file: PathBuf, reserve: u64, limit: u64) -> Result<Self, String> {
        if file.extension().is_none() {
            file.set_extension("pcapng");
        }
        if !file
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("pcapng"))
        {
            return Err("录制文件需要 .pcapng 后缀".into());
        }
        let parent = file
            .parent()
            .ok_or("请选择有效目录")?
            .canonicalize()
            .map_err(io)?;
        let path = parent.join(file.file_name().ok_or("缺少文件名")?);
        let used = HEADER.len() as u64;
        budget(
            used,
            0,
            limit,
            reserve,
            fs2::available_space(&parent).map_err(io)?,
        )?;
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::AlreadyExists {
                    "文件已存在，请选择一个新文件名".into()
                } else {
                    io(e)
                }
            })?;
        out.write_all(&HEADER).map_err(io)?;
        Ok(Self {
            path,
            file: out,
            used,
            limit,
            reserve,
        })
    }
    fn append(&mut self, offset: u64, data: &[u8]) -> Result<u64, String> {
        if self.used != offset || self.file.metadata().map_err(io)?.len() != offset {
            return Err("文件偏移不符，已停止记录".into());
        }
        validate(data)?;
        let size = data.len() as u64;
        let parent = self.path.parent().ok_or("目录失效")?;
        budget(
            size,
            self.used,
            self.limit,
            self.reserve,
            fs2::available_space(parent).map_err(io)?,
        )?;
        if let Err(e) = self.file.write_all(data) {
            // Undo only the incomplete batch created by this writer.
            let _ = self.file.set_len(offset);
            return Err(io(e));
        }
        self.used += size;
        Ok(self.used)
    }
    fn finish(self) -> Result<u64, String> {
        self.file.sync_all().map_err(io)?;
        Ok(self.used)
    }
}
#[derive(Default)]
pub struct Archives(Mutex<HashMap<Uuid, Sink>>);
impl Archives {
    pub fn clear(&self) {
        let closed = std::mem::take(&mut *self.0.lock().unwrap());
        for sink in closed.into_values() {
            let _ = sink.finish();
        }
    }
}
fn select(window: &WebviewWindow) -> Option<PathBuf> {
    window
        .dialog()
        .file()
        .add_filter("PCAPNG", &["pcapng"])
        .set_file_name("capture.pcapng")
        .blocking_save_file()?
        .into_path()
        .ok()
}
#[tauri::command(async)]
pub fn device_archive(
    window: WebviewWindow,
    archive: State<Archives>,
    action: String,
    id: Option<String>,
    offset: Option<u64>,
    data: Option<String>,
    reserve_mib: Option<u64>,
    limit_mib: Option<u64>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("请在工作台中发起记录操作".into());
    }
    if action == "create" {
        let Some(path) = select(&window) else {
            return Ok(Value::Null);
        };
        let id = Uuid::new_v4();
        let file = Sink::create(
            path,
            reserve_mib.unwrap_or(28672).max(512).saturating_mul(MIB),
            limit_mib.unwrap_or(4096).saturating_mul(MIB),
        )?;
        let info = json!({"id":id.to_string(),"path":display_path(&file.path),"bytes":file.used});
        archive
            .0
            .lock()
            .map_err(|_| "记录服务未就绪")?
            .insert(id, file);
        return Ok(info);
    }
    let id = Uuid::parse_str(id.as_deref().unwrap_or("")).map_err(|_| "记录句柄无效")?;
    if action == "finish" {
        let file = archive
            .0
            .lock()
            .map_err(|_| "记录服务未就绪")?
            .remove(&id)
            .ok_or("文件已关闭")?;
        return file.finish().map(Value::from);
    }
    if action != "append" {
        return Err("未知的记录操作".into());
    }
    let raw = data.as_deref().ok_or("没有记录数据")?;
    if raw.len() > MAX_CHUNK * 2 {
        return Err("记录批次过大".into());
    }
    let decoded = STANDARD.decode(raw).map_err(|_| "记录编码错误")?;
    let mut table = archive.0.lock().map_err(|_| "记录服务未就绪")?;
    let file = table.get_mut(&id).ok_or("文件已关闭")?;
    file.append(offset.ok_or("缺少写入位置")?, &decoded)
        .map(Value::from)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn append_only_and_space_guard() {
        assert!(budget(30, 0, 30, 100, 129).is_err());
        assert!(budget(30, 1, 30, 100, 1000).is_err());
        assert!(budget(30, 1, 31, 100, 130).is_ok());
        let path = std::env::temp_dir().join(format!("dw-log-{}.pcapng", Uuid::new_v4()));
        let mut log = Sink::create(path.clone(), 0, 56).unwrap();
        assert!(Sink::create(path.clone(), 0, 56).is_err());
        assert!(log.append(1, &HEADER).is_err());
        assert!(log.append(28, &HEADER[..25]).is_err());
        assert_eq!(log.append(28, &HEADER).unwrap(), 56);
        assert!(log.append(56, &HEADER).is_err());
        assert_eq!(log.finish().unwrap(), 56);
        assert_eq!(std::fs::read(&path).unwrap(), [HEADER, HEADER].concat());
        std::fs::remove_file(path).unwrap();
    }
}
