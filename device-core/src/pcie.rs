//! Discovery never opens a device. Only the published, read-only C2H
//! interfaces are eligible for a native session. No user path, BAR, raw
//! address, DMA write, or configuration-space access is exposed.
use super::*;
use std::fs::File;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as platform;
#[cfg(not(any(windows, target_os = "linux")))]
mod platform {
    use super::*;
    pub(super) fn enumerate() -> Result<Vec<Entry>> {
        Ok(vec![])
    }
    pub(super) fn connect(_: &str) -> Result<File> {
        Err("平台不支持本机 DMA".into())
    }
    pub(super) fn receive(_: &File, _: &mut [u8], _: &Link) -> Result<usize> {
        Ok(0)
    }
}

struct Entry {
    id: String,
    label: String,
    driver: String,
    family: &'static str,
    // OS path stays private to this module, including when listing over SSH.
    path: Option<String>,
    note: String,
}

pub(super) fn catalog() -> Result<Value> {
    let mut items = platform::enumerate()?;
    items.sort_by_key(|x| (x.path.is_none(), x.label.clone()));
    Ok(Value::Array(
        items
            .into_iter()
            .map(|e| {
                json!({
                    "id": e.id, "label": e.label, "family": e.family, "driver": e.driver,
                    "candidate": e.path.is_some(), "note": e.note
                })
            })
            .collect(),
    ))
}

fn check(options: &Options, entries: Vec<Entry>) -> Result<Entry> {
    if !options.consent
        || !matches!(
            options.block_bytes,
            256 | 1024 | 4096 | 16384 | 65536 | 262144
        )
    {
        return Err("请确认接收通道、授权及读取块大小".to_string());
    }
    let mut found = entries.into_iter().filter(|e| e.id == options.device);
    let e = found
        .next()
        .ok_or("接收设备已移除或被替换，请刷新设备列表")?;
    if e.path.is_none() || found.next().is_some() {
        return Err("设备没有唯一的本机接收通道，请检查驱动或使用厂商适配器".into());
    }
    Ok(e)
}

pub(super) fn open(link: &Arc<Link>, options: Options) -> Result<Value> {
    let entry = check(&options, platform::enumerate()?)?;
    let file = platform::connect(entry.path.as_deref().unwrap())?;
    let worker = link.clone();
    let count = options.block_bytes;
    let name = entry.label.clone();
    background("pcie-c2h", move || {
        // Some DMA drivers require page-aligned buffers.
        let mut storage = vec![0u8; count + 4095];
        let offset = storage.as_ptr().align_offset(4096);
        let buf = &mut storage[offset..offset + count];
        while !worker.stopped() {
            match platform::receive(&file, buf, &worker) {
                Ok(0) => {
                    worker.end(Some("DMA 数据流结束，请检查设备与通道".into()));
                    break;
                }
                Ok(n) if n <= count => worker.received(&name, &buf[..n]),
                Ok(_) => {
                    worker.end(Some("设备返回了无效的 DMA 长度".into()));
                    break;
                }
                Err(e) => {
                    worker.end(Some(e));
                    break;
                }
            }
        }
    })?;
    Ok(json!({"kind":"pcie","protocol":"digwriter.pcie/1",
        "family":entry.family,"virtual":false,"driver":entry.driver,"device":entry.label,
        "blockBytes":count,"capabilities":["dmaRead"]}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_dma_requires_consent_and_exact_current_channel() {
        let e = || Entry {
            id: "dev:0".into(),
            family: "xdma",
            path: Some("controlled".into()),
            driver: "test".into(),
            label: "rx".into(),
            note: String::new(),
        };
        let mut o = Options {
            block_bytes: 4096,
            device: "dev:0".into(),
            ..Default::default()
        };
        assert!(check(&o, vec![e()]).is_err());
        o.consent = true;
        assert!(check(&o, vec![e()]).is_ok());
        assert!(check(&o, vec![e(), e()]).is_err());
        assert!(check(&o, vec![Entry { path: None, ..e() }]).is_err());
        assert!(check(&o, vec![]).is_err());
        o.block_bytes = usize::MAX;
        assert!(check(&o, vec![e()]).is_err());
        o.block_bytes = 4096;
        o.device = r"\\.\PHYSICALDRIVE0".into();
        assert!(check(&o, vec![e()]).is_err());
    }
    #[test]
    fn discovery_returns_metadata_only() {
        for item in catalog().unwrap().as_array().unwrap() {
            assert!(!item["id"].as_str().unwrap().is_empty());
            assert!(item.get("path").is_none());
            assert!(item["candidate"].is_boolean());
        }
    }
}
