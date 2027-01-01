use super::*;
use std::{
    fs::{self, OpenOptions},
    io,
    os::unix::{
        fs::{FileTypeExt, MetadataExt, OpenOptionsExt},
        io::AsRawFd,
    },
};

fn family(name: &str) -> Option<&'static str> {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|v| v.is_ascii_digit());
    if let Some((device, channel)) = name
        .strip_prefix("xdma")
        .and_then(|n| n.split_once("_c2h_"))
    {
        if digits(device) && digits(channel) {
            return Some("xdma");
        }
    }
    if let Some((device, queue)) = name.strip_prefix("qdma").and_then(|n| n.split_once("-ST-")) {
        if device.len() == 5 && device.bytes().all(|v| v.is_ascii_hexdigit()) && digits(queue) {
            return Some("qdma");
        }
    }
    None
}
pub(super) fn enumerate() -> Result<Vec<Entry>> {
    let mut entries = Vec::new();
    for item in fs::read_dir("/dev").map_err(err)?.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        let Some(family) = family(&name) else {
            continue;
        };
        let Ok(meta) = fs::symlink_metadata(item.path()) else {
            continue;
        };
        if !meta.file_type().is_char_device() {
            continue;
        }
        let dev = meta.rdev();
        let key = format!("/sys/dev/char/{}:{}", libc::major(dev), libc::minor(dev));
        let Ok(canonical) = fs::canonicalize(&key) else {
            continue;
        };
        if !canonical.starts_with("/sys/devices") || !canonical.ends_with(&name) {
            continue;
        }
        let label = canonical
            .ancestors()
            .filter_map(|p| p.file_name()?.to_str())
            .find(|s| s.len() == 12 && s.contains(':') && s.contains('.'))
            .unwrap_or("PCI");
        entries.push(Entry {
            id: format!("{label}:{name}:{dev}:{}", meta.ino()),
            label: format!("{label} · /dev/{name}"),
            family,
            driver: family.into(),
            path: Some(format!("/dev/{name}")),
            note: "内核已注册设备节点，需确认接收队列、权限和流模式".into(),
        });
    }
    Ok(entries)
}
pub(super) fn connect(path: &str) -> Result<File> {
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(err)?;
    if !f.metadata().map_err(err)?.file_type().is_char_device() {
        return Err("通道已失效".into());
    }
    Ok(f)
}
pub(super) fn receive(mut file: &File, buf: &mut [u8], link: &Link) -> Result<usize> {
    let mut fd = libc::pollfd {
        fd: file.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    while !link.stopped() {
        // SAFETY: the descriptor and one pollfd are held throughout the wait.
        match unsafe { libc::poll(&mut fd, 1, 100) } {
            0 => continue,
            -1 => {
                let e = io::Error::last_os_error();
                if e.kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                return Err(err(e));
            }
            _ => {}
        }
        if fd.revents & libc::POLLIN == 0 {
            return Err("设备已移除或通道未就绪".into());
        }
        match file.read(buf) {
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) =>
            {
                thread::sleep(Duration::from_millis(8))
            }
            result => return result.map_err(err),
        }
    }
    Ok(0)
}
#[test]
fn accepts_only_supported_stream_nodes() {
    for name in ["xdma0_c2h_1", "qdma01000-ST-10"] {
        assert!(family(name).is_some());
    }
    for name in [
        "xdma0_h2c_0",
        "xdma0_user",
        "xdma0_c2h_",
        "qdma01000-MM-1",
        "../mem",
        "xdma1_c2h_x",
    ] {
        assert!(family(name).is_none());
    }
}
