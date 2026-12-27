//! Bounded, one-way transfers of bundled engines and workspace PDF files.
//! Only the main workbench receives a read-only mapping. Workers get an owned
//! copy via MessagePort. Older WebViews keep using the regular asset protocol.
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
const PDF: &str = "/vendor/mupdf/mupdf-wasm.wasm";
const CORE: &str = "/vendor/hdl/yosys/yosys.core.wasm";
const LIB: &str = "/vendor/hdl/yosys/yosys-resources.0.tar";
type Block = Arc<Vec<u8>>;
// The static files are identical for all windows and workspaces.
// Release on the final request. A canceled worker also has a hard expiry.
static LOADING: Mutex<BTreeMap<&'static str, Block>> = Mutex::new(BTreeMap::new());

fn release(asset: &'static str, block: &Block) {
    if let Ok(mut entries) = LOADING.lock() {
        if entries
            .get(asset)
            .is_some_and(|old| Arc::ptr_eq(old, block))
        {
            entries.remove(asset);
        }
    }
}

fn load(asset: &'static str, resolver: tauri::AssetResolver<tauri::Wry>) -> Option<Block> {
    if let Some(bytes) = LOADING.lock().ok()?.get(asset).cloned() {
        return Some(bytes);
    }
    // Never hold the lock while loading or decompressing a file.
    let data = resolver.get_for_scheme(asset.to_owned(), false)?;
    if data.mime_type.starts_with("text/html") || data.bytes.is_empty() {
        return None;
    }
    let bytes = Arc::new(data.bytes);
    LOADING.lock().ok()?.insert(asset, bytes.clone());
    let weak = Arc::downgrade(&bytes);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(15)).await;
        if let Some(stale) = weak.upgrade() {
            release(asset, &stale);
        }
    });
    Some(bytes)
}

const TRANSFER: usize = 4 * 1024 * 1024;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Engine(String),
    Pdf(std::path::PathBuf),
}

struct Packet {
    data: Block,
    range: std::ops::Range<usize>,
    total: u64,
    version: String,
}

fn file_version(meta: &std::fs::Metadata) -> Option<String> {
    let stamp = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    Some(format!("{}-{}", meta.len(), stamp.as_nanos()))
}

fn read_pdf(
    path: &std::path::Path,
    state: &crate::AppState,
    offset: u64,
    version: Option<&str>,
) -> Result<Packet, String> {
    use std::io::{Read, Seek, SeekFrom};
    let path = crate::ensure_inside(path, state)?;
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
        || !path.is_file()
    {
        return Err("此操作仅支持当前工作区内的 PDF 文档".into());
    }
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    let revision = file_version(&meta).ok_or("无法获取 PDF 版本")?;
    let changed = "读取期间 PDF 已修改，请重新打开";
    if offset > 0 && version != Some(&revision) {
        return Err(changed.into());
    }
    let total = meta.len();
    if offset >= total || offset % TRANSFER as u64 != 0 {
        return Err("无效的 PDF 数据范围".into());
    }
    let n = (total - offset).min(TRANSFER as u64) as usize;
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| e.to_string())?;
    let mut data = vec![0; n];
    file.read_exact(&mut data).map_err(|e| e.to_string())?;
    if file_version(&file.metadata().map_err(|e| e.to_string())?).as_ref() != Some(&revision) {
        return Err(changed.into());
    }
    Ok(Packet {
        data: Arc::new(data),
        range: 0..n,
        total,
        version: revision,
    })
}

fn embedded(name: &str) -> Result<&'static str, String> {
    match name {
        PDF => Ok(PDF),
        CORE => Ok(CORE),
        LIB => Ok(LIB),
        _ => Err("未知的内置引擎".into()),
    }
}

fn read_part(
    window: &tauri::WebviewWindow,
    source: Source,
    offset: u64,
    version: Option<&str>,
) -> Result<Packet, String> {
    use tauri::Manager;
    match source {
        Source::Pdf(path) => read_pdf(&path, &window.state::<crate::AppState>(), offset, version),
        Source::Engine(name) => {
            let asset = embedded(&name)?;
            let data = load(asset, window.app_handle().asset_resolver()).ok_or("缺少内置组件")?;
            let start = usize::try_from(offset).map_err(|_| "无效的引擎数据范围")?;
            if start >= data.len() || start % TRANSFER != 0 {
                return Err("无效的引擎数据范围".into());
            }
            let total = data.len();
            let end = start.saturating_add(TRANSFER).min(total);
            if end == total {
                release(asset, &data);
            }
            Ok(Packet {
                data,
                range: start..end,
                total: total as u64,
                version: String::new(),
            })
        }
    }
}

fn local_url(url: &str) -> bool {
    url.starts_with("http://tauri.localhost/") || url.starts_with("https://tauri.localhost/")
}

#[cfg(windows)]
pub(crate) fn share(
    wv: tauri::webview::PlatformWebview,
    data: &[u8],
    metadata: &str,
) -> windows_core::Result<bool> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment12, ICoreWebView2_17, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
    };
    use windows_core::{Interface, HSTRING, PWSTR};
    // All WebView2 and mapping operations stay on the owning apartment.
    // No pointer or COM object escapes this callback. All I/O is already done.
    unsafe {
        let core: ICoreWebView2_17 = wv.controller().CoreWebView2()?.cast()?;
        let mut url = PWSTR::null();
        core.Source(&mut url)?;
        if !local_url(&webview2_com::take_pwstr(url)) {
            return Ok(false);
        }
        let environment: ICoreWebView2Environment12 = wv.environment().cast()?;
        let buffer = environment.CreateSharedBuffer(data.len() as u64)?;
        let mut target = std::ptr::null_mut();
        buffer.Buffer(&mut target)?;
        if target.is_null() {
            return Ok(false);
        }
        // The fresh mapping has exactly data.len() writable bytes and is not
        // visible to the renderer until PostSharedBufferToScript returns.
        std::ptr::copy_nonoverlapping(data.as_ptr(), target, data.len());
        core.PostSharedBufferToScript(
            &buffer,
            COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
            &HSTRING::from(metadata),
        )?;
        buffer.Close()?;
        Ok(true)
    }
}

#[tauri::command]
pub async fn read_input(
    window: tauri::WebviewWindow,
    source: Source,
    offset: u64,
    version: Option<String>,
    ticket: u32,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("只允许主工作台读取数据".into());
    }
    #[cfg(not(windows))]
    {
        let _ = (source, offset, version, ticket);
        Ok(false)
    }
    #[cfg(windows)]
    {
        let owner = window.clone();
        let packet = tauri::async_runtime::spawn_blocking(move || {
            read_part(&owner, source, offset, version.as_deref())
        })
        .await
        .map_err(|e| e.to_string())??;
        let metadata = serde_json::json!({"digwriterInput":ticket,
            "total":packet.total,"offset":offset,"version":packet.version})
        .to_string();
        let (tx, rx) = tokio::sync::oneshot::channel();
        window
            .with_webview(move |wv| {
                let sent = share(wv, &packet.data[packet.range], &metadata).unwrap_or(false);
                let _ = tx.send(sent);
            })
            .map_err(|e| e.to_string())?;
        rx.await.map_err(|_| "窗口已关闭".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_only_on_desktop_origin() {
        for path in [CORE, LIB, PDF] {
            assert_eq!(embedded(path).unwrap(), path);
        }
        for path in [
            "/index.html",
            "/vendor/hdl/yosys/bundle.js",
            "/vendor/hdl/yosys/../yosys.core.wasm",
            "/vendor/hdl/yosys/%79osys.core.wasm",
            "C:/board.pdf",
        ] {
            assert!(embedded(path).is_err());
        }
        assert!(local_url("http://tauri.localhost/"));
        assert!(local_url("https://tauri.localhost/index.html"));
        assert!(!local_url("file:///index.html"));
        assert!(!local_url("http://tauri.localhost.example/index.html"));
        assert!(!local_url("https://tauri.localhost@example.org/"));
    }

    #[test]
    fn pdf_chunks_require_matching_revision_and_workspace() {
        use std::fs;
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/sf-desk-tests")
            .join(format!(
                "pdf-input-{}-{}",
                std::process::id(),
                crate::timestamp_ms()
            ));
        let folder = root.join("project");
        fs::create_dir_all(&folder).unwrap();
        let state = crate::AppState {
            workspace: Mutex::new(folder.clone()),
        };
        let file = folder.join("采样板 Rev A.PDF");
        fs::write(&file, [vec![11; TRANSFER], vec![37; 207]].concat()).unwrap();
        let first = read_pdf(&file, &state, 0, None).unwrap();
        assert_eq!(first.total, TRANSFER as u64 + 207);
        assert_eq!(first.range.len(), TRANSFER);
        assert!(first.data.iter().all(|byte| *byte == 11));
        let position = TRANSFER as u64;
        let tail = read_pdf(&file, &state, position, Some(&first.version)).unwrap();
        assert_eq!(&tail.data[..], &[37; 207]);
        for pos in [1, position, position * 2, u64::MAX] {
            assert!(read_pdf(&file, &state, pos, None).is_err());
        }
        assert!(read_pdf(&file, &state, 1, Some(&first.version)).is_err());
        assert!(read_pdf(&file, &state, position * 2, Some(&first.version)).is_err());
        fs::write(&file, vec![0; TRANSFER + 64]).unwrap();
        assert!(read_pdf(&file, &state, position, Some(&first.version)).is_err());
        for path in [root.join("outside.pdf"), folder.join("notes.md")] {
            fs::write(&path, b"test").unwrap();
            assert!(read_pdf(&path, &state, 0, None).is_err());
        }
        fs::remove_dir_all(root).unwrap();
    }
}
