//! Read-only avatar collection. An existing user sidecar takes precedence
//! over the installer-managed pack. Neither path comes from a workspace or
//! IPC request. Offsets are restricted to the asset region.
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;
use tauri::{ipc::Response, WebviewWindow};

const FILE_NAME: &str = "DigWriter-Avatars.dwpack";
const MAGIC: &[u8; 8] = b"DWAV0001";
const INDEX_LIMIT: u64 = 8 << 20;
const REQUEST_LIMIT: u64 = 64 << 20;

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "精灵资源包格式或读取范围无效")
}

fn read_parts(path: &Path, parts: &[(u32, u32)]) -> io::Result<Vec<u8>> {
    let info = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if parts.is_empty() && e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    if !info.is_file() || parts.len() > 2048 {
        return Err(invalid());
    }
    let mut file = File::open(path)?;
    let mut header = [0u8; 16];
    file.read_exact(&mut header)?;
    let end = u32::from_le_bytes(header[8..12].try_into().unwrap()) as u64;
    let length = u32::from_le_bytes(header[12..16].try_into().unwrap()) as u64;
    if &header[..8] != MAGIC
        || end < 16
        || !(1..=INDEX_LIMIT).contains(&length)
        || end + length != file.metadata()?.len()
    {
        return Err(invalid());
    }
    if parts.is_empty() {
        file.seek(SeekFrom::Start(end))?;
        let mut buffer = vec![0; length as usize];
        file.read_exact(&mut buffer)?;
        return Ok(buffer);
    }
    let mut total = 0;
    for &(offset, size) in parts {
        total += u64::from(size);
        if offset < 16
            || size == 0
            || u64::from(offset) + u64::from(size) > end
            || total > REQUEST_LIMIT
        {
            return Err(invalid());
        }
    }
    let mut out = vec![0; total as usize];
    let mut next = 0;
    for &(offset, size) in parts {
        file.seek(SeekFrom::Start(offset.into()))?;
        file.read_exact(&mut out[next..next + size as usize])?;
        next += size as usize;
    }
    Ok(out)
}

fn read_for_app(dir: &Path, parts: &[(u32, u32)]) -> io::Result<Vec<u8>> {
    let custom = dir.join(FILE_NAME);
    // Only fall back when no sidecar exists. Preserve errors for an invalid
    // user pack instead of silently mixing indexes and asset ranges.
    match fs::symlink_metadata(&custom) {
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            let installed = dir.join("resources").join("avatars").join(FILE_NAME);
            read_parts(&installed, parts)
        }
        Err(err) => Err(err),
        Ok(_) => read_parts(&custom, parts),
    }
}

#[tauri::command]
pub async fn assistant_pack_read(
    window: WebviewWindow,
    parts: Vec<(u32, u32)>,
) -> Result<Response, String> {
    if window.label() != "main" {
        return Err("只能由主工作台读取精灵资源".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let dir = exe.parent().ok_or("无法定位程序目录")?;
        read_for_app(dir, &parts)
            .map(Response::new)
            .map_err(|e| format!("读取精灵资源失败 · {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installed_pack_is_default_and_portable_sidecar_wins() {
        let root = std::env::temp_dir().join(format!("dw-avatars-{}", uuid::Uuid::new_v4()));
        let dir = root.join("resources").join("avatars");
        fs::create_dir_all(&dir).unwrap();
        let builtin = dir.join(FILE_NAME);
        let custom = root.join(FILE_NAME);
        assert!(read_for_app(&root, &[]).unwrap().is_empty());
        fs::write(&builtin, b"DWAV0001\x16\0\0\0\x03\0\0\0office[1]").unwrap();
        assert_eq!(read_for_app(&root, &[]).unwrap(), b"[1]");
        assert_eq!(read_for_app(&root, &[(16, 6)]).unwrap(), b"office");
        assert!(read_for_app(&root, &[(21, 2)]).is_err());
        fs::write(&custom, b"DWAV0001\x16\0\0\0\x03\0\0\0custom[2]").unwrap();
        assert_eq!(read_for_app(&root, &[]).unwrap(), b"[2]");
        assert_eq!(read_for_app(&root, &[(16, 6)]).unwrap(), b"custom");
        fs::write(&custom, b"invalid").unwrap();
        assert!(read_for_app(&root, &[]).is_err());
        fs::remove_file(&custom).unwrap();
        assert_eq!(read_for_app(&root, &[(16, 6)]).unwrap(), b"office");
        fs::remove_file(builtin).unwrap();
        fs::remove_dir(&dir).unwrap();
        fs::remove_dir(root.join("resources")).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn validates_pack_and_bounds_before_reading() {
        let p = std::env::temp_dir().join(format!("dw-avatar-{}.test", uuid::Uuid::new_v4()));
        assert!(read_parts(&p, &[]).unwrap().is_empty());
        assert!(read_parts(&p, &[(16, 1)]).is_err());
        fs::write(&p, b"DWAV0001\x16\0\0\0\x02\0\0\0abcdef{}").unwrap();
        assert_eq!(read_parts(&p, &[]).unwrap(), b"{}");
        assert_eq!(read_parts(&p, &[(19, 2), (16, 1)]).unwrap(), b"dea");
        for ranges in [
            vec![(15, 1)],
            vec![(16, 0)],
            vec![(21, 2)],
            vec![(22, 1)],
            vec![(u32::MAX, u32::MAX)],
            vec![(16, 2); 2049],
        ] {
            assert!(read_parts(&p, &ranges).is_err());
        }
        fs::write(&p, b"DWAV0001\x16\0\0\0\x04\0\0\0abcdef{}").unwrap();
        assert!(read_parts(&p, &[]).is_err());
        fs::write(&p, b"DWAV0002\x16\0\0\0\x02\0\0\0abcdef{}").unwrap();
        assert!(read_parts(&p, &[]).is_err());
        fs::remove_file(p).unwrap();
    }
}
