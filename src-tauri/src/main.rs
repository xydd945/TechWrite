#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD, Engine as _};
use pulldown_cmark::{html as md_html, Options, Parser};
use rust_xlsxwriter::{Format, Workbook, Worksheet};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

mod agent;
mod workbench_bridge;
mod assistant_pack;
mod engine_assets;
mod document_io;
mod studio_tools;
mod panel_windows;
mod wave_service;
mod html_report;
mod file_import;
mod device_archive;
mod git;
mod build_queue;
mod hdl_tasks;
mod skill_git;
mod engineering;
#[cfg(windows)]
mod process_group;
mod local_term;
mod term_flow;
mod profile;
#[cfg(windows)]
pub mod setup_preferences;
#[cfg(windows)]
mod npcap_setup;
mod refs;
mod remote;
mod slang;
mod secret_store;
mod ssh;
mod ssh_config;
mod x11_auth;
mod xserver;
mod workspace_move;
use workspace_move::rename_entry;
mod workspace_index;
pub struct AppState {
    pub workspace: Mutex<PathBuf>,
}

#[derive(Serialize)]
struct Entry {
    name: String,
    path: String,
    is_dir: bool,
    ext: String,
    mtime: u64,
}

const TEXT_EXTENSIONS: &[&str] = &[
    "md", "markdown", "mdown", "txt",
    // HDL / C 家族（原有）
    "v", "sv", "vh", "svh", "c", "cpp", "h",
    // 通用代码文件（1.25.1 起与前端 CODE_EXT 对齐）
    "cc", "cxx", "hpp", "hh", "py", "pyw", "js", "mjs", "cjs", "jsx",
    "ts", "tsx", "rs", "go", "java", "kt", "kts", "cs", "rb", "php",
    "lua", "r", "m", "sh", "bash", "zsh", "ps1", "bat", "cmd",
    "sql", "json", "jsonc", "yaml", "yml", "toml", "ini", "conf", "cfg",
    "xml", "xsd", "css", "scss", "less", "tcl", "vhd", "vhdl",
    // 纯文本表格（1.26 起与前端 CODE_EXT 对齐：CSV/TSV 按代码视图打开）
    "csv", "tsv",
    "mk", "mak", "editorconfig", "sdc", "xdc", "f", "svt", "sva", "qsf", "ucf", "vho", "vqm",
];
/// 文件树展示工作区里的所有普通文件；能否打开由前端按类型判断。
const IMAGE_EXTENSIONS: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"];
const IGNORED_DIRS: [&str; 7] = ["node_modules", "target", "dist", "__pycache__", "gen", "build", "vendor"];

fn canonical_workspace(state: &AppState) -> Result<PathBuf, String> {
    let ws = state
        .workspace
        .lock()
        .map_err(|_| "工作区状态不可用".to_string())?;
    ws.canonicalize()
        .map_err(|e| format!("工作区路径无效: {e}"))
}

fn ensure_inside(path: &Path, state: &AppState) -> Result<PathBuf, String> {
    let workspace = canonical_workspace(state)?;
    let canon = path
        .canonicalize()
        .map_err(|e| format!("路径不存在或不可访问: {e}"))?;
    if !canon.starts_with(&workspace) {
        return Err("路径不在当前工作区内".to_string());
    }
    Ok(canon)
}

fn timestamp_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Strip the Windows verbatim prefix (`\\?\`) from paths shown in the UI.
fn display_path(path: &Path) -> String {
    let raw = path.to_string_lossy().to_string();
    if let Some(rest) = raw.strip_prefix("\\\\?\\UNC\\") {
        return format!("\\\\{rest}");
    }
    if let Some(rest) = raw.strip_prefix("\\\\?\\") {
        return rest.to_string();
    }
    raw
}

fn log_line(message: &str) {
    use std::io::Write;
    let path = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("sf-desk.log")))
        .unwrap_or_else(|| PathBuf::from("sf-desk.log"));
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "[{}] {}", timestamp_ms(), message);
    }
}

/// 用户可写的默认工作区：`%USERPROFILE%\Documents\DigWriter`。
/// 安装目录绝不能当工作区——重装会覆盖其中的 .md/.cir，这是 v1.24.7 之前的数据丢失根因。
fn user_docs_workspace() -> Option<PathBuf> {
    #[cfg(target_os="linux")]
    let home=std::env::var_os("HOME").map(PathBuf::from)?;
    #[cfg(not(target_os="linux"))]
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from)?;
    let dir = home.join("Documents").join("DigWriter");
    fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn path_is_same_or_inside(path: &Path, parent: &Path) -> bool {
    let norm = |p: &Path| p.to_string_lossy().to_lowercase().replace('/', "\\");
    let child = norm(path);
    let base = norm(parent);
    child == base || child.starts_with(&(base + "\\"))
}

fn default_workspace() -> PathBuf {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let exe_parent = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|p| p.to_path_buf()));
    let inside_install = exe_parent
        .as_ref()
        .map(|p| path_is_same_or_inside(&cwd, p))
        .unwrap_or(false);
    let mut lower = cwd.to_string_lossy().to_lowercase().replace('/', "\\");
    if lower.starts_with("\\\\?\\") {
        lower = lower[4..].to_string();
    }
    let system_dir = (cfg!(target_os="linux") && (cwd==Path::new("/") || cwd.starts_with("/usr") || std::env::var_os("HOME").map(PathBuf::from).as_ref()==Some(&cwd)))
        || lower.starts_with("c:\\windows")
        || lower.starts_with("c:\\program files")
        || lower == "c:\\";
    if inside_install || system_dir {
        if let Some(docs) = user_docs_workspace() {
            log_line(&format!(
                "default_workspace: 安装目录不可作工作区，改用 {}",
                display_path(&docs)
            ));
            return docs;
        }
    }
    cwd
}

#[tauri::command]
fn workspace_root(state: State<AppState>) -> Result<String, String> {
    Ok(display_path(&canonical_workspace(&state)?))
}

// A reference lookup can include the first legacy migration or wait for a
// SQLite writer. Neither filesystem traversal nor SQLite belongs to the
// window's IPC dispatcher. Snapshot the root without keeping the mutex over I/O.
async fn reference_task<T: Send + 'static>(
    state: State<'_, AppState>,
    root: Option<String>,
    task: impl FnOnce(&Path) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let workspace = state
        .workspace
        .lock()
        .map_err(|_| "工作区状态不可用")?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = workspace
            .canonicalize()
            .map_err(|e| format!("工作区路径无效: {e}"))?;
        if root
            .as_deref()
            .is_some_and(|expected| Path::new(expected) != Path::new(&display_path(&workspace)))
        {
            return Err("工作区已改变，已取消文献库操作".into());
        }
        task(&workspace)
    })
    .await
    .map_err(|e| format!("文献库后台任务失败，{e}"))?
}

#[tauri::command]
async fn refs_bootstrap(state: State<'_, AppState>, root: Option<String>) -> Result<Value, String> {
    reference_task(state, root, refs::bootstrap).await
}

#[tauri::command]
async fn refs_list(
    query: Option<String>,
    collection_id: Option<String>,
    library_id: Option<String>,
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<Value, String> {
    reference_task(state, root, move |workspace| {
        refs::list(
            workspace,
            &query.unwrap_or_default(),
            &collection_id.unwrap_or_default(),
            &library_id.unwrap_or_default(),
        )
    })
    .await
}

#[tauri::command]
async fn refs_upsert(
    item: Value,
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<Value, String> {
    reference_task(state, root, move |workspace| refs::upsert(workspace, item)).await
}

#[tauri::command]
async fn refs_delete(
    id: String,
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<(), String> {
    reference_task(state, root, move |workspace| refs::delete(workspace, &id)).await
}

#[tauri::command]
async fn refs_collections(
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<Value, String> {
    reference_task(state, root, refs::collections).await
}

#[tauri::command]
async fn refs_libraries(state: State<'_, AppState>, root: Option<String>) -> Result<Value, String> {
    reference_task(state, root, refs::libraries).await
}

#[tauri::command]
async fn refs_library_create(
    name: String,
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<Value, String> {
    reference_task(state, root, move |workspace| {
        refs::library_create(workspace, &name)
    })
    .await
}

#[tauri::command]
async fn refs_library_rename(
    id: String,
    name: String,
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<(), String> {
    reference_task(state, root, move |workspace| {
        refs::library_rename(workspace, &id, &name)
    })
    .await
}

#[tauri::command]
async fn refs_library_delete(
    id: String,
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<(), String> {
    reference_task(state, root, move |workspace| {
        refs::library_delete(workspace, &id)
    })
    .await
}

#[tauri::command]
async fn refs_remove_citations(
    key: String,
    state: State<'_, AppState>,
    root: Option<String>,
) -> Result<Value, String> {
    reference_task(state, root, move |workspace| {
        refs::remove_citations(workspace, &key)
    })
    .await
}

#[tauri::command(async)]
fn set_workspace(
    path: String,
    with_entries: Option<bool>,
    app: tauri::AppHandle,
    state: State<AppState>,
) -> Result<serde_json::Value, String> {
    log_line("set_workspace: validating");
    let dir = PathBuf::from(&path)
        .canonicalize()
        .map_err(|e| format!("无法打开文件夹: {e}"))?;
    if !dir.is_dir() {
        return Err("所选路径不是文件夹".to_string());
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            if path_is_same_or_inside(&dir, parent) {
                return Err(
                    "该目录是程序安装目录，重装会覆盖其中的文档。请选择「文档\\DigWriter」或其他工作目录。"
                        .to_string(),
                );
            }
        }
    }
    // Verify directory access before changing the active root or migrating data.
    fs::read_dir(&dir).map_err(|e| format!("无法读取所选目录: {e}"))?;
    // Validate the full initial listing before revoking any previous owner.
    let result = if with_entries.unwrap_or(false) {
        let entries = list_directory(&dir, true)?;
        serde_json::json!({"root":display_path(&dir),"entries":entries})
    } else {
        serde_json::Value::String(display_path(&dir))
    };
    app.asset_protocol_scope()
        .allow_directory(&dir, true)
        .map_err(|e| format!("无法授权工作区图片: {e}"))?;
    migrate_workspace_metadata(&dir);
    log_line("set_workspace: scope allowed");
    let mut guard = state
        .workspace
        .lock()
        .map_err(|_| "工作区状态不可用".to_string())?;
    if *guard != dir {
        app.state::<file_import::Imports>().reset();
        // Long-lived runs, recording writers and transports have their own
        // owners. Their handles are closed explicitly or during app shutdown.
        app.state::<wave_service::Waves>().clear();
    }
    *guard = dir;
    Ok(result)
}

// The directory path is shared by every result. Keep the full object array
// for old clients, but omit repeated keys and paths in the desktop bridge.
type DirectoryRow = (String, String, bool, u64);

#[derive(Serialize)]
#[serde(untagged)]
enum DirectoryListing {
    Entries(Vec<Entry>),
    Compact {
        prefix: String,
        rows: Vec<DirectoryRow>,
    },
}

#[tauri::command(async)]
fn list_dir(
    path: String,
    state: State<AppState>,
    compact: Option<bool>,
) -> Result<DirectoryListing, String> {
    let dir = ensure_inside(Path::new(&path), &state)?;
    list_directory(&dir, compact.unwrap_or(false))
}

fn list_directory(dir: &Path, compact: bool) -> Result<DirectoryListing, String> {
    let mut rows = Vec::new();
    for item in fs::read_dir(dir).map_err(|e| format!("无法读取目录: {e}"))? {
        let item = item.map_err(|e| e.to_string())?;
        let item_path = item.path();
        let name = item.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        // On Windows DirEntry already holds the directory metadata. Only
        // follow links explicitly to preserve the original Path::is_dir.
        let metadata = item.metadata().ok();
        let is_dir = match metadata.as_ref() {
            Some(meta) if !meta.file_type().is_symlink() => meta.is_dir(),
            _ => item_path.is_dir(),
        };
        if is_dir && IGNORED_DIRS.contains(&name.as_str()) {
            continue;
        }
        let ext = item_path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let mtime = metadata
            .and_then(|meta| meta.modified().ok())
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or(0);
        rows.push((name, ext, is_dir, mtime));
    }
    rows.sort_by_cached_key(|(name, _, is_dir, _)| (!*is_dir, name.to_lowercase()));
    // Use the authorized canonical directory, including the correct separator
    // for UNC shares and volume roots. The requested path may be an alias.
    let mut prefix = display_path(dir);
    if !prefix.ends_with(std::path::MAIN_SEPARATOR) {
        prefix.push(std::path::MAIN_SEPARATOR);
    }
    if compact {
        return Ok(DirectoryListing::Compact { prefix, rows });
    }
    Ok(DirectoryListing::Entries(
        rows.into_iter()
            .map(|(name, ext, is_dir, mtime)| Entry {
                path: format!("{prefix}{name}"),
                name,
                is_dir,
                ext,
                mtime,
            })
            .collect(),
    ))
}

#[tauri::command(async)]
fn read_doc(path: String, state: State<AppState>) -> Result<String, String> {
    let file = ensure_inside(Path::new(&path), &state)?;
    if !file.is_file() {
        return Err("目标不是文件".to_string());
    }
    let ext = file
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let makefile = file.file_name().and_then(|n| n.to_str()).is_some_and(|name| {
        name.eq_ignore_ascii_case("makefile") || name.eq_ignore_ascii_case("gnumakefile")
            || name.eq_ignore_ascii_case(".editorconfig")
    });
    if !makefile && !TEXT_EXTENSIONS.contains(&ext.as_str()) {
        return Err("仅支持 Markdown 与纯文本文件".to_string());
    }
    fs::read_to_string(&file).map_err(|e| format!("读取失败（需为 UTF-8 文本）: {e}"))
}

fn ensure_writable_parent(path: &Path, state: &AppState) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("文件路径无效".to_string());
    }
    if path
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err("文件路径无效".to_string());
    }
    let mut existing = path.to_path_buf();
    while !existing.exists() {
        if !existing.pop() {
            return Err("文件路径无效".to_string());
        }
    }
    ensure_inside(&existing, state)?;
    Ok(())
}

/// 供前端轮询外部改动：修改时间与长度混合成一个 u64，只读一次文件元数据。
#[tauri::command]
fn doc_signature(path: String, state: State<AppState>) -> Result<u64, String> {
    let file = ensure_inside(Path::new(&path), &state)?;
    let meta = fs::metadata(&file).map_err(|e| e.to_string())?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(mtime ^ meta.len().wrapping_mul(1_099_511_628_211))
}

#[tauri::command(async)]
fn write_doc(
    path: String,
    content: String,
    expected: Option<String>,
    keep_external: Option<bool>,
    state: State<AppState>,
) -> Result<Option<String>, String> {
    let file = PathBuf::from(&path);
    let parent = file.parent().ok_or("文件路径无效")?;
    ensure_writable_parent(parent, &state)?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目录: {e}"))?;
    }
    ensure_inside(parent, &state)?;
    if let Some(base) = expected {
        if file.exists() {
            ensure_inside(&file, &state)?;
        }
        return document_io::checked(&file, &content, &base, keep_external.unwrap_or(false));
    }
    write_doc_preserving_eol(&file, &content)?;
    Ok(None)
}

fn write_bytes_atomic(file: &Path, bytes: &[u8]) -> Result<(), String> {
    document_io::atomic(file, bytes)
}

fn write_text_atomic(file: &Path, content: &str) -> Result<(), String> {
    write_bytes_atomic(file, content.as_bytes())
}

// ---- v1.17.0 D4：保存时保留原文件的换行风格与 UTF-8 BOM ----
//
// 只有 `write_doc` 走这条路径。`write_text_atomic` 仍是「写入即所写」语义
// （`write_text_file` 依赖它），两者互不影响。

const UTF8_BOM: [u8; 3] = [0xEF, 0xBB, 0xBF];
/// 旧版无基线写入和导出清单使用该阈值，编辑器打开和校验保存不设此限制。
const MAX_DOC_BYTES: u64 = 16 * 1024 * 1024;

/// 目标文件既有的排版：换行风格 + 是否带 UTF-8 BOM。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct DocLayout {
    crlf: bool,
    bom: bool,
}

/// 目标文件排版的判定结果。
enum LayoutProbe {
    /// 目标文件不存在：按内容原样写（与改动前一致）。
    Absent,
    /// 目标文件存在且可读：沿用其换行风格与 BOM。
    Detected(DocLayout),
    /// 超出 16 MB、不是普通文件或读不出来：跳过判定，按内容原样写并记一条日志。
    Skipped(&'static str),
}

/// 统计 CRLF 数量与 `\n` 总数（含 CRLF 里的 LF）。
/// 用 `str::matches` 交给标准库扫描：单次线性、无正则、无分配。
fn newline_stats(text: &str) -> (usize, usize) {
    (text.matches("\r\n").count(), text.matches('\n').count())
}

/// 多数规则：没有 CRLF → LF；CRLF 数量不少于 LF 总数的一半 → CRLF；否则 LF。
fn prefers_crlf(crlf: usize, lf: usize) -> bool {
    crlf > 0 && crlf * 2 >= lf
}

fn probe_doc_layout(file: &Path) -> LayoutProbe {
    let meta = match fs::metadata(file) {
        Ok(meta) => meta,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return LayoutProbe::Absent,
        Err(_) => return LayoutProbe::Skipped("无法读取文件属性"),
    };
    if !meta.is_file() {
        return LayoutProbe::Skipped("目标不是普通文件");
    }
    if meta.len() > MAX_DOC_BYTES {
        return LayoutProbe::Skipped("文件超过 16 MB");
    }
    let bytes = match fs::read(file) {
        Ok(bytes) => bytes,
        Err(_) => return LayoutProbe::Skipped("读取失败"),
    };
    let bom = bytes.starts_with(&UTF8_BOM);
    // 非 UTF-8 的目标文件不猜编码：跳过判定、按原样写（read_doc 同样只接受 UTF-8）。
    let text = match std::str::from_utf8(&bytes) {
        Ok(text) => text,
        Err(_) => return LayoutProbe::Skipped("目标不是 UTF-8 文本"),
    };
    let (crlf, lf) = newline_stats(text);
    LayoutProbe::Detected(DocLayout {
        crlf: prefers_crlf(crlf, lf),
        bom,
    })
}

/// 把 `\r\n` 与孤立 `\r` 统一成 `\n`；内容里没有 `\r` 时零拷贝。
fn normalize_newlines(content: &str) -> Cow<'_, str> {
    if !content.contains('\r') {
        return Cow::Borrowed(content);
    }
    // 先折 `\r\n`，再折孤立 `\r`；两步之后不会留下任何 `\r`，因此不会出现 `\r\r\n`。
    Cow::Owned(content.replace("\r\n", "\n").replace('\r', "\n"))
}

/// 按判定结果重排换行并（可选）补 BOM。
/// `\n`（0x0A）不会出现在 UTF-8 多字节序列内部，按字节改写是安全的。
fn encode_doc_bytes(normalized: &str, layout: DocLayout) -> Vec<u8> {
    let text: Cow<'_, str> = if layout.crlf {
        Cow::Owned(normalized.replace('\n', "\r\n"))
    } else {
        Cow::Borrowed(normalized)
    };
    let bom_len = if layout.bom { UTF8_BOM.len() } else { 0 };
    let mut bytes = Vec::with_capacity(bom_len + text.len());
    if layout.bom {
        bytes.extend_from_slice(&UTF8_BOM);
    }
    bytes.extend_from_slice(text.as_bytes());
    bytes
}

/// `write_doc` 专用写入路径：沿用目标文件既有的换行风格与 UTF-8 BOM。
/// 判定失败（文件不存在 / 超限 / 读不出来）时按内容原样写，不阻断保存。
fn write_doc_preserving_eol(file: &Path, content: &str) -> Result<(), String> {
    match probe_doc_layout(file) {
        LayoutProbe::Absent => write_text_atomic(file, content),
        LayoutProbe::Skipped(reason) => {
            log_line(&format!(
                "write_doc: 跳过换行/BOM 判定（{}），按内容原样写入 {}",
                reason,
                display_path(file)
            ));
            write_text_atomic(file, content)
        }
        LayoutProbe::Detected(layout) => {
            let bytes = encode_doc_bytes(&normalize_newlines(content), layout);
            write_bytes_atomic(file, &bytes)
        }
    }
}

fn create_doc_in(folder: &Path, name: &str) -> Result<PathBuf, String> {
    let file_name = name.trim().to_string();
    if file_name.is_empty() {
        return Err("文件名不能为空".to_string());
    }
    if file_name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')) {
        return Err("文件名包含非法字符".to_string());
    }
    if file_name.chars().any(|c| c.is_control()) || file_name == "." || file_name == ".." || file_name.ends_with('.') {
        return Err("文件名无效".to_string());
    }
    let lower = file_name.to_lowercase();
    let target = folder.join(&file_name);
    if target.exists() {
        return Err("同名文件已存在".to_string());
    }
    /* Markdown 文档给一个起始标题；其他类型（Verilog / C / JSON 等）保持空文件，
       不再强制补 .md 后缀，也不塞入不合适的 Markdown 标题。 */
    let initial = if lower.ends_with(".md") || lower.ends_with(".markdown") {
        let stem = Path::new(&file_name)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "未命名".to_string());
        format!("# {stem}\n\n")
    } else {
        String::new()
    };
    fs::write(&target, initial).map_err(|e| format!("创建失败: {e}"))?;
    Ok(target)
}

#[tauri::command]
fn create_doc(dir: String, name: String, state: State<AppState>) -> Result<String, String> {
    let folder = ensure_inside(Path::new(&dir), &state)?;
    let target = create_doc_in(&folder, &name)?;
    Ok(display_path(&target))
}

#[tauri::command]
fn save_asset(
    doc_path: String,
    file_name: String,
    data: String,
    state: State<AppState>,
) -> Result<String, String> {
    let doc = PathBuf::from(&doc_path);
    let folder = doc.parent().ok_or("文档路径无效")?;
    ensure_inside(folder, &state)?;
    let bytes = STANDARD
        .decode(data.trim())
        .map_err(|e| format!("图片数据解码失败: {e}"))?;
    save_image_asset(&doc, &file_name, &bytes)
}

fn save_image_asset(doc: &Path, file_name: &str, bytes: &[u8]) -> Result<String, String> {
    let folder = doc.parent().ok_or("文档路径无效")?;
    let assets = folder.join("assets");
    fs::create_dir_all(&assets).map_err(|e| format!("无法创建 assets 目录: {e}"))?;

    let mut ext = Path::new(file_name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if ext.is_empty() {
        ext = "png".to_string();
    }
    if !IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        return Err("不支持的图片格式".to_string());
    }
    if bytes.is_empty() {
        return Err("图片内容为空".to_string());
    }
    if bytes.len() > 24 * 1024 * 1024 {
        return Err("图片超过 24 MB".to_string());
    }

    let stamp = timestamp_ms();
    let mut candidate = assets.join(format!("image-{stamp}.{ext}"));
    let mut index = 1;
    while candidate.exists() {
        candidate = assets.join(format!("image-{stamp}-{index}.{ext}"));
        index += 1;
    }
    fs::write(&candidate, bytes).map_err(|e| format!("图片写入失败: {e}"))?;
    Ok(format!(
        "assets/{}",
        candidate
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default()
    ))
}

#[derive(Serialize)]
struct AssetData {
    mime: String,
    data: String,
}

#[tauri::command]
fn read_asset(doc_path: String, rel: String, state: State<AppState>) -> Result<AssetData, String> {
    let doc = PathBuf::from(&doc_path);
    let folder = doc.parent().ok_or("文档路径无效")?;
    let target = folder.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
    let file = ensure_inside(&target, &state)?;
    let meta = fs::metadata(&file).map_err(|e| format!("图片不存在: {e}"))?;
    if meta.len() > 25 * 1024 * 1024 {
        return Err("图片超过 25 MB".to_string());
    }
    let bytes = fs::read(&file).map_err(|e| format!("读取图片失败: {e}"))?;
    let ext = file
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    };
    Ok(AssetData {
        mime: mime.to_string(),
        data: STANDARD.encode(bytes),
    })
}

#[tauri::command]
fn export_html(doc_path: String, html: String, state: State<AppState>) -> Result<String, String> {
    let doc = PathBuf::from(&doc_path);
    let folder = doc.parent().ok_or("文档路径无效")?;
    ensure_inside(folder, &state)?;
    let out = doc.with_extension("html");
    fs::write(&out, html.as_bytes()).map_err(|e| format!("导出失败: {e}"))?;
    /* 1.26.0 D.4：交付基线 manifest——HTML 落盘后在同目录旁挂
       `<文档名>.manifest.json`（版本 / 源 / 提交 / 校验和）。
       旁挂件写失败只记一次日志，绝不让导出失败；前端契约（返回 html 路径）不变。 */
    if let Ok(workspace) = canonical_workspace(&state) {
        let manifest_path = doc.with_extension("manifest.json");
        let manifest = export_manifest_json(&doc, html.as_bytes(), &workspace);
        if let Err(err) = fs::write(&manifest_path, manifest.as_bytes()) {
            log_line(&format!(
                "manifest write failed ({}): {err}",
                display_path(&manifest_path)
            ));
        }
    } else {
        log_line("manifest skipped: workspace unavailable");
    }
    Ok(display_path(&out))
}

/* ---- 1.26.0 D.4：交付基线 manifest（纯内部实现，不新增命令、不加依赖） ---- */

const MANIFEST_GENERATOR: &str = "digwriter";

#[derive(Serialize)]
struct ManifestEntry {
    path: String,
    bytes: u64,
    /// 源文件读不到时为 `null`（不伪造校验和），HTML 一项恒为 Some。
    sha256: Option<String>,
}

/* 1.33.0 D.4：交付 manifest 的「文档摘要」段——纯行扫描，任何脚本都能一比一复算。
   `method` 恒为 "line-scan"：**不排除围栏内内容**，也不做 Markdown 语法判定，
   所以 Node 侧 `s.split('\n')` / `[...s].length` / `s.match(/!\[/g)` 能得到同样的数字。 */
const SOURCE_STATS_METHOD: &str = "line-scan";

#[derive(Serialize)]
struct SourceStats {
    /// 口径标记：`line-scan`（见规格 §D.4 字段契约）。
    method: &'static str,
    /// `\n` 出现次数 + 1（与 Node `s.split('\n').length` 完全一致）。
    lines: u64,
    /// Unicode 标量数（= Node `[...s].length`，不是 UTF-8 字节数也不是 UTF-16 码元数）。
    chars: u64,
    /// 以 1–6 个 `#` + 一个空格开头的行数。
    headings: u64,
    /// 以三个反引号或 `~~~` 开头的行数 ÷ 2（向下取整）。
    fences: u64,
    /// `![` 出现次数。
    images: u64,
    /// 去前导空白后以 `~~~regmap` / 三个反引号 + `regmap` 开头的行数。
    #[serde(rename = "regmapBlocks")]
    regmap_blocks: u64,
}

/// 纯行扫描，无 I/O、无副作用（单测直接喂字符串）。
/// v1.42.0 D.2-R：签名保留，改为字节版的薄封装——所有调用方零改动。
fn scan_source_stats(source: &str) -> SourceStats {
    scan_source_stats_bytes(source.as_bytes())
}

/// 跳过行首的 Unicode 空白，口径与 `str::trim_start()`（`char::is_whitespace`）一致：
/// ASCII 空白逐字节走，多字节空白（含全角空格 U+3000、U+00A0、U+2028 等）先解码再判定。
/// 遇到非法 UTF-8 序列立即停止（不跳过、不 panic）——合法文本上与原 `trim_start` 等价。
fn skip_leading_whitespace(bytes: &[u8]) -> usize {
    let mut index = 0usize;
    while index < bytes.len() {
        let byte = bytes[index];
        if byte.is_ascii_whitespace() {
            index += 1;
            continue;
        }
        if byte < 0x80 {
            break;
        }
        let width = match byte {
            0xC2..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF4 => 4,
            _ => break,
        };
        if index + width > bytes.len() {
            break;
        }
        let is_whitespace = match std::str::from_utf8(&bytes[index..index + width]) {
            Ok(text) => text.chars().next().is_some_and(char::is_whitespace),
            Err(_) => break,
        };
        if !is_whitespace {
            break;
        }
        index += width;
    }
    index
}

/// v1.42.0 D.2-R：1 遍字节扫描 + 1 遍 chars（chars 是第二遍）；旧实现是 4 遍全量遍历 + 1 次 `split('\n')` 迭代。
///
/// 六个标量的口径与 1.41.0 逐条一致（黄金样本见 `mod tests` 里的 `scan_source_stats_reference`）：
/// - `lines` = `\n` 个数 + 1（空串 1，等价 `s.split('\n').length`）；
/// - `chars` = Unicode 标量数（`str::chars().count()`，等价 Node `[...s].length`，
///   **不是** UTF-8 字节数、也**不是** UTF-16 码元数，见 `SourceStats::chars` 契约）；
/// - `headings` = 行首 1–6 个 `#` 且紧跟一个 U+0020 的行数（7 个 `#` 不算）；
/// - `fences` = 只看行首的 ``` / ~~~ 行数 ÷ 2 向下取整（前导空白的围栏不计入）；
/// - `images` = 非重叠 `![` 计数（`!![` 只算 1 处）；
/// - `regmap_blocks` = 去前导 Unicode 空白后以 `~~~regmap` / ```regmap 开头的行数。
fn scan_source_stats_bytes(bytes: &[u8]) -> SourceStats {
    let mut lines = 1u64;
    let mut headings = 0u64;
    let mut fence_lines = 0u64;
    let mut regmap_blocks = 0u64;
    let mut images = 0u64;
    // 第一遍（字节）入口：测试探针只记「走进这一遍」的次数（thread_local，见 `mod tests`）。
    #[cfg(test)]
    tests::note_byte_scan_pass();

    // 第一遍（字节）：每行只在行首看一次 `#` 前缀、围栏前缀、去空白后的 regmap 前缀，并顺带数 `![`。
    let mut start = 0usize;
    loop {
        let end = bytes[start..]
            .iter()
            .position(|byte| *byte == b'\n')
            .map_or(bytes.len(), |offset| start + offset);
        let line = &bytes[start..end];
        // `![` 不跨 `\n`：在行内做非重叠计数，与整段 `str::matches("![")` 等价（`!![` 只算 1 处）。
        let mut cursor = 0usize;
        while cursor + 1 < line.len() {
            cursor += if line[cursor] == b'!' && line[cursor + 1] == b'[' {
                images += 1;
                2
            } else {
                1
            };
        }
        // 标题：「1–6 个 `#` + 一个空格」；7 个及以上 `#` 不算（`#` 后不是空格）。
        let hashes = line.iter().take_while(|byte| **byte == b'#').count();
        if (1..=6).contains(&hashes) && line.get(hashes) == Some(&b' ') {
            headings += 1;
        }
        // 围栏：只看行首（前导空格的围栏按规格不计），`~~~regmap` / ```rust 都算一行围栏。
        if line.starts_with(b"```") || line.starts_with(b"~~~") {
            fence_lines += 1;
        }
        // regmap：与围栏不同，前缀空白先去掉再判（`    ~~~regmap` 计入，但不算围栏行）。
        let trimmed = &line[skip_leading_whitespace(line)..];
        if trimmed.starts_with(b"~~~regmap") || trimmed.starts_with(b"```regmap") {
            regmap_blocks += 1;
        }
        if end == bytes.len() {
            break;
        }
        start = end + 1;
        lines += 1;
    }

    // 第二遍（chars）：契约（`SourceStats::chars`）Unicode 标量数，合法 UTF-8 下等于 `&str::chars().count()`；
    // 唯一真实调用链（manifest）只喂 `from_utf8` 校验过的字节，非法序列走 lossy 兜底、不 panic。
    #[cfg(test)]
    tests::note_chars_scan_pass();
    let chars = match std::str::from_utf8(bytes) {
        Ok(text) => text.chars().count() as u64,
        Err(_) => String::from_utf8_lossy(bytes).chars().count() as u64,
    };

    SourceStats {
        method: SOURCE_STATS_METHOD,
        lines,
        chars,
        headings,
        // 规格 §D.4：行数 ÷ 2 向下取整（单行未闭合的开围栏不成「一个整块」，也不额外 +1）。
        fences: fence_lines / 2,
        images,
        regmap_blocks,
    }
}

/* 1.46.0 D.2-R：交付 manifest 的「验证记录摘要」段——纯行扫描，与前端 `parseValidationRecords`
   同口径（`sf-validation/1` 顶层围栏），不新增依赖、不新增命令。 */
const VALIDATION_SCHEMA: &str = "sf-validation/1";

#[derive(Serialize)]
struct ValidationSummary {
    records: u64,
    passed: u64,
    failed: u64,
    unverified: u64,
    latest: Option<String>,
}

/// 解析单条 `sf-validation` 围栏内的首个非空行；坏 JSON / 错 schema 直接忽略（不计数、不 panic）。
/// `status` 一律由 `exitCode` 派生（整数 0 → passed，其余整数 → failed，其余 → unverified），
/// 绝不采信 JSON 内的 `status` 字段。
fn record_validation_fence(line: &str, summary: &mut ValidationSummary) {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return;
    };
    if value.get("schema").and_then(Value::as_str) != Some(VALIDATION_SCHEMA) {
        return;
    }
    summary.records += 1;
    match value.get("exitCode") {
        Some(Value::Number(number)) if number.is_i64() || number.is_u64() => {
            if number.as_i64() == Some(0) || number.as_u64() == Some(0) {
                summary.passed += 1;
            } else {
                summary.failed += 1;
            }
        }
        _ => summary.unverified += 1,
    }
    if let Some(timestamp) = value.get("timestamp").and_then(Value::as_str) {
        let is_later = match summary.latest.as_deref() {
            Some(latest) => timestamp > latest,
            None => true,
        };
        if !timestamp.is_empty() && is_later {
            summary.latest = Some(timestamp.to_string());
        }
    }
}

/// `sf-validation/1` 围栏的顶层行扫描（与前端 `parseValidationRecords` 同口径，同 `healthFenceFlags`）：
/// - 开围栏 = 行首 0–3 个空格 + 连续 ≥3 个 `` ` ``/`~` + info；闭围栏 = 同字符、长度 ≥ 开启长度、info 为空；
/// - 只有顶层（未嵌套在其他围栏内）且 info 首 token 为 `sf-validation` 的围栏计入候选；
/// - 取围栏内首个非空行解析 JSON；坏 JSON / 错 schema / 空围栏 → 忽略该围栏；
/// - 记录只按 `exitCode` 整数计数，`latest` 取有效记录中非空字符串 `timestamp` 的字典序最大值。
fn scan_validation_summary(source: &str) -> ValidationSummary {
    let mut summary = ValidationSummary {
        records: 0,
        passed: 0,
        failed: 0,
        unverified: 0,
        latest: None,
    };
    // 围栏状态：`None` 表示不在围栏内；否则 (围栏字符, 开启长度)。
    let mut open_fence: Option<(u8, usize)> = None;
    let mut open_is_validation = false;
    let mut open_validation_line: Option<String> = None;
    for raw_line in source.split('\n') {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        let marker = fence_marker(line);
        if let Some((open_char, open_len)) = open_fence {
            let closes = matches!(
                marker,
                Some((char, len, info))
                    if char == open_char && len >= open_len && info.trim().is_empty()
            );
            if closes {
                open_fence = None;
                let is_validation = open_is_validation;
                let first_line = open_validation_line.take();
                open_is_validation = false;
                if is_validation {
                    if let Some(first_line) = first_line {
                        record_validation_fence(&first_line, &mut summary);
                    }
                }
            } else if open_is_validation
                && open_validation_line.is_none()
                && !line.trim().is_empty()
            {
                open_validation_line = Some(line.to_string());
            }
            continue;
        }
        if let Some((fence, len, info)) = marker {
            open_fence = Some((fence, len));
            open_is_validation = info.split_whitespace().next() == Some("sf-validation");
            open_validation_line = None;
        }
    }
    // 未闭合的候选围栏按 CommonMark 口径延续到文末：首行已取到就照常结算。
    if open_fence.is_some() && open_is_validation {
        if let Some(first_line) = open_validation_line.take() {
            record_validation_fence(&first_line, &mut summary);
        }
    }
    summary
}

/// 一行若是围栏标记，返回 `(字符, 开头长度, info 串)`：行首 0–3 个空格 + 连续 ≥3 个 `` ` `` 或 `~`。
fn fence_marker(line: &str) -> Option<(u8, usize, &str)> {
    let indent = line.bytes().take_while(|byte| *byte == b' ').count();
    if indent > 3 {
        return None;
    }
    let rest = &line[indent..];
    let fence = *rest.as_bytes().first()?;
    if fence != b'`' && fence != b'~' {
        return None;
    }
    let len = rest.bytes().take_while(|byte| *byte == fence).count();
    if len < 3 {
        return None;
    }
    Some((fence, len, &rest[len..]))
}

#[derive(Serialize)]
struct ManifestGit {
    commit: Option<String>,
    branch: Option<String>,
}

#[derive(Serialize)]
struct DeliveryManifest {
    generator: &'static str,
    #[serde(rename = "appVersion")]
    app_version: &'static str,
    #[serde(rename = "generatedAt")]
    generated_at: u64,
    source: ManifestEntry,
    html: ManifestEntry,
    git: ManifestGit,
    /// 1.33.0 D.4：源文件读不到 / 不是合法 UTF-8 时**整段省略**（绝不写 0 伪造）；
    /// 与 `ManifestEntry::sha256: Option<String>` 的「读不到就是 null」同口径。
    #[serde(rename = "sourceStats", skip_serializing_if = "Option::is_none")]
    source_stats: Option<SourceStats>,
    /// 1.46.0 D.2-R：文档内 `sf-validation/1` 验证记录摘要；records == 0 或源不可读时**整段省略**。
    #[serde(skip_serializing_if = "Option::is_none")]
    validation: Option<ValidationSummary>,
}

/// 工作区相对路径（统一 `/` 分隔），manifest 中不写机器相关的绝对路径。
fn manifest_rel_path(path: &Path, workspace: &Path) -> String {
    let root = workspace
        .canonicalize()
        .unwrap_or_else(|_| workspace.to_path_buf());
    // 文件本身可能尚未落盘（HTML 刚写完时存在，这里保持稳健）：先试文件，再试父目录。
    let resolved = match path.canonicalize() {
        Ok(resolved) => resolved,
        Err(_) => match (path.parent(), path.file_name()) {
            (Some(parent), Some(name)) => parent
                .canonicalize()
                .map(|parent| parent.join(name))
                .unwrap_or_else(|_| path.to_path_buf()),
            _ => path.to_path_buf(),
        },
    };
    let rel = resolved.strip_prefix(&root).map(Path::to_path_buf).unwrap_or(resolved);
    rel.to_string_lossy().replace('\\', "/")
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// 40 位小写 hex（git 提交号）判定。
fn is_commit_hex(value: &str) -> bool {
    value.len() == 40 && value.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))
}

/// 从 `start` 逐级向上找 `.git`；支持 worktree/submodule 的 `gitdir:` 指针文件。
fn find_git_dir(start: &Path) -> Option<PathBuf> {
    let mut current = Some(start);
    while let Some(dir) = current {
        let candidate = dir.join(".git");
        if candidate.is_dir() {
            return Some(candidate);
        }
        if candidate.is_file() {
            if let Ok(text) = fs::read_to_string(&candidate) {
                if let Some(target) = text.trim().strip_prefix("gitdir:") {
                    let target = PathBuf::from(target.trim());
                    return Some(if target.is_absolute() {
                        target
                    } else {
                        dir.join(target)
                    });
                }
            }
        }
        current = dir.parent();
    }
    None
}

/// 读 refs：先试松散引用 `refs/heads/*`，再试 `git gc` 之后的 `packed-refs`。
fn read_git_ref(git_dir: &Path, ref_name: &str) -> Option<String> {
    if let Ok(text) = fs::read_to_string(git_dir.join(ref_name)) {
        let commit = text.trim();
        if is_commit_hex(commit) {
            return Some(commit.to_string());
        }
    }
    let packed = fs::read_to_string(git_dir.join("packed-refs")).ok()?;
    for line in packed.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('^') {
            continue;
        }
        let mut parts = line.split_whitespace();
        let commit = parts.next()?;
        if parts.next() == Some(ref_name) && is_commit_hex(commit) {
            return Some(commit.to_string());
        }
    }
    None
}

/// linked worktree 的 common dir：读 gitdir 下 `commondir` 文件（相对路径按 gitdir 解析，
/// 绝对路径直接用；trim 空白）。缺失 / 空 / 不可读 / 解析失败返回 `None`（回退旧行为）。
fn git_common_dir(git_dir: &Path) -> Option<PathBuf> {
    let raw = fs::read_to_string(git_dir.join("commondir")).ok()?;
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    let target = PathBuf::from(text);
    Some(if target.is_absolute() {
        target
    } else {
        git_dir.join(target)
    })
}

/// 纯 `std::fs` 读 HEAD（不 spawn 进程）：读不到 / 解析不了就两字段 `null`。
/// linked worktree（`.git` 文件指向 `…/.git/worktrees/<name>`）的引用存在 common dir，
/// 先按 `commondir` 解析 common dir 读引用，找不到再回退 gitdir 自身。
fn git_head_info(start: &Path) -> (Option<String>, Option<String>) {
    let Some(git_dir) = find_git_dir(start) else {
        return (None, None);
    };
    let Ok(head) = fs::read_to_string(git_dir.join("HEAD")) else {
        return (None, None);
    };
    let head = head.trim();
    match head.strip_prefix("ref:") {
        Some(ref_name) => {
            let ref_name = ref_name.trim();
            // linked worktree：先读 common dir 的 `refs/heads/*` 与 `packed-refs`；
            // 找不到再回退 gitdir 自身（兼容 per-worktree refs 如 `refs/bisect/*` 与旧布局）。
            let commit = git_common_dir(&git_dir)
                .and_then(|common_dir| read_git_ref(&common_dir, ref_name))
                .or_else(|| read_git_ref(&git_dir, ref_name));
            let branch = ref_name
                .strip_prefix("refs/heads/")
                .map(|branch| branch.to_string());
            (commit, branch)
        }
        // 游离 HEAD：HEAD 直接是提交号，没有分支名。
        None => (is_commit_hex(head).then(|| head.to_string()), None),
    }
}

/// 读 manifest 的源文件：与 `probe_doc_layout` 同一把 16 MB 尺子（`MAX_DOC_BYTES`）。
/// 超限视同「读不到」（`None`）——不整块读入内存，manifest 走既有降级路径：
/// `source.sha256: null` + 无 `sourceStats` 键（`skip_serializing_if`），JSON 字段一个不加、一个新键不添。
fn read_manifest_source(doc: &Path) -> Option<Vec<u8>> {
    if let Ok(meta) = fs::metadata(doc) {
        if meta.is_file() && meta.len() > MAX_DOC_BYTES {
            log_line(&format!(
                "manifest source skipped (>16 MB, {} bytes): {}",
                meta.len(),
                display_path(doc)
            ));
            return None;
        }
    }
    fs::read(doc).ok()
}

fn export_manifest_json(doc: &Path, html_bytes: &[u8], workspace: &Path) -> String {
    // 源文件按磁盘现状取（编辑器未保存的改动不在 manifest 口径内，见 D.4 风险①）；
    // v1.42.0 D.2-R：先做尺寸判定，> 16 MB 的源文件不整块读入。
    let source_bytes = read_manifest_source(doc);
    /* 1.33.0 D.4：sourceStats 复用同一份磁盘字节（不二次读盘、不加依赖、不改签名）。
       读不到 / 超限 / 不是合法 UTF-8 → None → JSON 里没有 `sourceStats` 键。
       1.46.0 D.2-R：validation 摘要走同一份 UTF-8 视图；records == 0 → None → JSON 里没有 `validation` 键。 */
    let source_text = source_bytes
        .as_deref()
        .and_then(|bytes| std::str::from_utf8(bytes).ok());
    let source_stats = source_text.map(scan_source_stats);
    let validation = source_text
        .map(scan_validation_summary)
        .filter(|summary| summary.records > 0);
    let (commit, branch) = git_head_info(workspace);
    let manifest = DeliveryManifest {
        generator: MANIFEST_GENERATOR,
        app_version: env!("CARGO_PKG_VERSION"),
        // 毫秒时间戳远小于 u64::MAX，与 `timestamp_ms()` 同源。
        generated_at: timestamp_ms() as u64,
        source: ManifestEntry {
            path: manifest_rel_path(doc, workspace),
            bytes: source_bytes.as_ref().map_or(0, |bytes| bytes.len() as u64),
            sha256: source_bytes.as_deref().map(sha256_hex),
        },
        html: ManifestEntry {
            path: manifest_rel_path(&doc.with_extension("html"), workspace),
            bytes: html_bytes.len() as u64,
            sha256: Some(sha256_hex(html_bytes)),
        },
        git: ManifestGit { commit, branch },
        source_stats,
        validation,
    };
    match serde_json::to_string_pretty(&manifest) {
        Ok(json) => json,
        Err(err) => {
            log_line(&format!("manifest json failed: {err}"));
            "{}".to_string()
        }
    }
}

#[tauri::command]
fn export_file(
    dir: String,
    name: String,
    content: String,
    state: State<AppState>,
) -> Result<String, String> {
    let folder = ensure_inside(Path::new(&dir), &state)?;
    let file_name = name.trim();
    if file_name.is_empty() {
        return Err("文件名不能为空".to_string());
    }
    if file_name.chars().count() > 120 {
        return Err("文件名过长".to_string());
    }
    if file_name
        .chars()
        .any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return Err("文件名包含非法字符".to_string());
    }
    let target = folder.join(file_name);
    fs::write(&target, content.as_bytes()).map_err(|e| format!("导出失败: {e}"))?;
    Ok(display_path(&target))
}

fn safe_export_name(name: &str, extension: &str) -> Result<String, String> {
    let file_name = name.trim();
    if file_name.is_empty() {
        return Err("文件名不能为空".to_string());
    }
    if file_name.chars().count() > 120 {
        return Err("文件名过长".to_string());
    }
    if file_name
        .chars()
        .any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return Err("文件名包含非法字符".to_string());
    }
    if !file_name.to_lowercase().ends_with(&format!(".{extension}")) {
        return Ok(format!("{file_name}.{extension}"));
    }
    Ok(file_name.to_string())
}

fn unique_sheet_name(raw: &str, index: usize, used: &mut HashSet<String>) -> String {
    let mut base: String = raw
        .chars()
        .map(|c| match c {
            '[' | ']' | ':' | '*' | '?' | '/' | '\\' => '_',
            _ => c,
        })
        .take(31)
        .collect();
    base = base.trim().trim_matches('\'').to_string();
    base = base.chars().filter(|c| !c.is_control()).collect::<String>();
    if base.is_empty() {
        base = format!("寄存器组{}", index + 1);
    }
    let mut candidate = base.clone();
    let mut suffix_index = 2;
    while used.contains(&candidate) {
        let suffix = format!("_{suffix_index}");
        let keep = 31usize.saturating_sub(suffix.chars().count());
        candidate = base.chars().take(keep).collect::<String>() + &suffix;
        suffix_index += 1;
    }
    used.insert(candidate.clone());
    candidate
}

fn value_text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|item| item.as_str())
        .unwrap_or("")
        .to_string()
}

fn write_excel_row(sheet: &mut Worksheet, row: u32, cells: &[String]) -> Result<(), String> {
    for (column, value) in cells.iter().enumerate() {
        sheet
            .write_string(row, column as u16, value.as_str())
            .map_err(|e| format!("写入 Excel 失败: {e}"))?;
    }
    Ok(())
}

/// 「地址概览」工作表固定表头（6 列，顺序写死）。
const REGMAP_OVERVIEW_HEADERS: [&str; 6] = [
    "寄存器组",
    "基地址",
    "范围",
    "寄存器表",
    "表基地址",
    "寄存器数",
];

/// 「地址概览」列宽（与表头一一对应）。
const REGMAP_OVERVIEW_WIDTHS: [f64; 6] = [18.0, 16.0, 16.0, 24.0, 16.0, 10.0];

/// 「地址概览」工作表名；与既有组名冲突时由 `unique_sheet_name` 去重成 `地址概览_2`。
const REGMAP_OVERVIEW_SHEET: &str = "地址概览";

/// 既有 12 列明细表的逐行计划（不含表头）。
///
/// 从 `regmap_workbook_bytes()` 的原内联循环原样抽出，行序/单元格文本逐字节不变，
/// 只为让 `#[cfg(test)]` 能直接断言「既有 12 列逻辑零变化」。
fn regmap_detail_rows(group: &Value) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    if let Some(tables) = group.get("tables").and_then(|value| value.as_array()) {
        for table in tables {
            let table_name = value_text(table, "name");
            if let Some(registers) = table.get("registers").and_then(|value| value.as_array()) {
                for register in registers {
                    let register_name = value_text(register, "name");
                    let offset = value_text(register, "offset");
                    let range = value_text(register, "range");
                    let address_range = if range.is_empty() { offset } else { range };
                    let width = register
                        .get("width")
                        .and_then(|value| value.as_u64())
                        .unwrap_or(32)
                        .to_string();
                    rows.push(vec![
                        table_name.clone(),
                        address_range.clone(),
                        register_name.clone(),
                        String::new(),
                        String::new(),
                        width.clone(),
                        value_text(register, "access"),
                        value_text(register, "reset"),
                        value_text(register, "description"),
                        String::new(),
                        String::new(),
                        String::new(),
                    ]);
                    if let Some(fields) = register.get("fields").and_then(|value| value.as_array()) {
                        for field in fields {
                            rows.push(vec![
                                table_name.clone(),
                                address_range.clone(),
                                register_name.clone(),
                                value_text(field, "bits"),
                                value_text(field, "name"),
                                width.clone(),
                                String::new(),
                                String::new(),
                                String::new(),
                                value_text(field, "access"),
                                value_text(field, "reset"),
                                value_text(field, "description"),
                            ]);
                        }
                    }
                }
            }
        }
    }
    rows
}

/// 「地址概览」的逐行计划（不含表头）：每个 (组, 表) 一行。
///
/// 口径写死：`基地址`/`范围`/`表基地址` 一律取 JSON 里的**原样字符串**，
/// 不做数值化、不补零、不换算绝对地址；字段缺失（含非字符串）一律给空串 `""`，
/// 不给 `0`/`null`/`None`。
fn regmap_overview_rows(groups: &[Value]) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    for group in groups {
        let group_name = group
            .get("name")
            .and_then(|value| value.as_str())
            .unwrap_or("寄存器组")
            .to_string();
        let group_base = value_text(group, "base");
        let group_size = value_text(group, "size");
        let tables = match group.get("tables").and_then(|value| value.as_array()) {
            Some(tables) => tables,
            None => continue,
        };
        for table in tables {
            let register_count = table
                .get("registers")
                .and_then(|value| value.as_array())
                .map(|registers| registers.len())
                .unwrap_or(0);
            rows.push(vec![
                group_name.clone(),
                group_base.clone(),
                group_size.clone(),
                value_text(table, "name"),
                value_text(table, "base"),
                register_count.to_string(),
            ]);
        }
    }
    rows
}

#[tauri::command]
fn export_regmap_xlsx(
    dir: String,
    name: String,
    data: String,
    state: State<AppState>,
) -> Result<String, String> {
    let folder = ensure_inside(Path::new(&dir), &state)?;
    let file_name = safe_export_name(&name, "xlsx")?;
    let bytes = regmap_workbook_bytes(&data)?;
    let target = folder.join(file_name);
    fs::write(&target, bytes).map_err(|e| format!("保存 Excel 失败: {e}"))?;
    Ok(display_path(&target))
}

fn regmap_workbook_bytes(data: &str) -> Result<Vec<u8>, String> {
    let payload: Value =
        serde_json::from_str(data).map_err(|e| format!("寄存器数据无效: {e}"))?;
    let groups = payload
        .get("groups")
        .and_then(|value| value.as_array())
        .cloned()
        .unwrap_or_default();
    if groups.is_empty() {
        return Err("没有可导出的寄存器组".to_string());
    }

    let mut workbook = Workbook::new();
    let header_format = Format::new().set_bold();
    let mut used_names: HashSet<String> = HashSet::new();
    let headers = [
        "寄存器表",
        "偏移/范围",
        "寄存器",
        "位域",
        "位域名",
        "位宽",
        "访问",
        "复位",
        "描述",
        "位域访问",
        "位域复位",
        "位域描述",
    ];

    for (group_index, group) in groups.iter().enumerate() {
        let group_name = group
            .get("name")
            .and_then(|value| value.as_str())
            .unwrap_or("寄存器组");
        let sheet_name = unique_sheet_name(group_name, group_index, &mut used_names);
        let worksheet = workbook.add_worksheet();
        worksheet
            .set_name(&sheet_name)
            .map_err(|e| format!("工作表命名失败: {e}"))?;
        for (column, header) in headers.iter().enumerate() {
            worksheet
                .write_string_with_format(0, column as u16, *header, &header_format)
                .map_err(|e| format!("写入表头失败: {e}"))?;
        }
        let widths: [f64; 12] = [16.0, 14.0, 18.0, 10.0, 16.0, 8.0, 8.0, 10.0, 40.0, 10.0, 10.0, 40.0];
        for (column, width) in widths.iter().enumerate() {
            worksheet
                .set_column_width(column as u16, *width)
                .map_err(|e| format!("设置列宽失败: {e}"))?;
        }

        let mut row = 1u32;
        for cells in regmap_detail_rows(group) {
            write_excel_row(worksheet, row, &cells)?;
            row += 1;
        }
    }

    // 交付件补一页「地址概览」：只在末尾追加，既有 12 列工作表不受影响。
    let overview_sheet_name =
        unique_sheet_name(REGMAP_OVERVIEW_SHEET, groups.len(), &mut used_names);
    let overview = workbook.add_worksheet();
    overview
        .set_name(&overview_sheet_name)
        .map_err(|e| format!("工作表命名失败: {e}"))?;
    for (column, header) in REGMAP_OVERVIEW_HEADERS.iter().enumerate() {
        overview
            .write_string_with_format(0, column as u16, *header, &header_format)
            .map_err(|e| format!("写入表头失败: {e}"))?;
    }
    for (column, width) in REGMAP_OVERVIEW_WIDTHS.iter().enumerate() {
        overview
            .set_column_width(column as u16, *width)
            .map_err(|e| format!("设置列宽失败: {e}"))?;
    }
    for (index, cells) in regmap_overview_rows(&groups).iter().enumerate() {
        write_excel_row(overview, index as u32 + 1, cells)?;
    }

    workbook
        .save_to_buffer()
        .map_err(|e| format!("生成 Excel 失败: {e}"))
}

#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command(async)]
fn read_text_file(path: String, missing_ok: Option<bool>, state: State<AppState>) -> Result<Option<String>, String> {
    let requested = Path::new(&path);
    if missing_ok == Some(true) {
        ensure_writable_parent(requested.parent().ok_or("文件路径无效")?, &state)?;
        if !requested.try_exists().map_err(|e| format!("无法核对文件: {e}"))? {
            return Ok(None);
        }
    }
    let file = ensure_inside(requested, &state)?;
    fs::read_to_string(file).map(Some).map_err(|e| format!("读取失败: {e}"))
}

#[tauri::command(async)]
fn write_text_file(path: String, content: String, create_only: Option<bool>, state: State<AppState>) -> Result<(), String> {
    let requested = PathBuf::from(&path);
    let parent = requested.parent().ok_or("文件路径无效")?;
    ensure_writable_parent(parent, &state)?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目录: {e}"))?;
    }
    let parent = ensure_inside(parent, &state)?;
    let name = requested.file_name().ok_or("文件路径无效")?;
    let target = parent.join(name);
    if create_only == Some(true) {
        return document_io::create(&target, content.as_bytes());
    }
    write_text_atomic(&target, &content)
}

#[tauri::command(async)]
fn write_binary_file(path: String, data: String, state: State<AppState>) -> Result<(), String> {
    let bytes = STANDARD
        .decode(data.as_bytes())
        .map_err(|e| format!("二进制内容无效: {e}"))?;
    if bytes.len() > 24 * 1024 * 1024 {
        return Err("二进制内容超过 24 MB".to_string());
    }
    let requested = PathBuf::from(&path);
    let parent = requested.parent().ok_or("文件路径无效")?;
    ensure_writable_parent(parent, &state)?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目录: {e}"))?;
    }
    let parent = ensure_inside(parent, &state)?;
    let name = requested.file_name().ok_or("文件路径无效")?;
    write_bytes_atomic(&parent.join(name), &bytes)
}

fn validate_entry_name(name: &str) -> Result<String, String> {
    let value = name.trim();
    if value.is_empty() || value == "." || value == ".." {
        return Err("名称不能为空".to_string());
    }
    if value.chars().any(|ch| {
        ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    }) {
        return Err("名称不能包含路径分隔符或 Windows 非法字符".to_string());
    }
    if value.ends_with('.') || value.ends_with(' ') {
        return Err("名称不能以点或空格结尾".to_string());
    }
    let stem = value.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6"
            | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6"
            | "LPT7" | "LPT8" | "LPT9"
    );
    if reserved {
        return Err("该名称是 Windows 保留名".to_string());
    }
    if value.chars().count() > 180 {
        return Err("名称过长".to_string());
    }
    Ok(value.to_string())
}

fn delete_entry(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("读取路径失败: {e}"))?;
    if meta.file_type().is_dir() {
        fs::remove_dir_all(path).map_err(|e| format!("删除文件夹失败: {e}"))
    } else {
        fs::remove_file(path).map_err(|e| format!("删除文件失败: {e}"))
    }
}

#[tauri::command(async)]
fn rename_path(path: String, new_name: String, include_sidecars: Option<bool>, state: State<AppState>) -> Result<String, String> {
    let source = workspace_move::named_entry(Path::new(&path), &state)?;
    let target = if include_sidecars == Some(true) {
        workspace_move::rename_workspace_entry(&canonical_workspace(&state)?, &source, &new_name)?
    } else {
        rename_entry(&source, &new_name)?
    };
    Ok(display_path(&target))
}

#[tauri::command(async)]
fn delete_path(path: String, state: State<AppState>) -> Result<(), String> {
    let source = workspace_move::named_entry(Path::new(&path), &state)?;
    delete_entry(&source)
}

fn safe_import_name(name: &str) -> String {
    let mut value = String::new();
    for ch in name.chars() {
        if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            value.push('-');
        } else {
            value.push(ch);
        }
    }
    let value = value.trim().trim_end_matches(['.', ' ']).to_string();
    if value.is_empty() || value == "." || value == ".." {
        return "imported-file".to_string();
    }
    let reserved = value
        .split('.')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    let reserved = matches!(
        reserved.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6"
            | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6"
            | "LPT7" | "LPT8" | "LPT9"
    );
    if reserved {
        return format!("_{value}");
    }
    if value.chars().count() > 180 {
        let ext = Path::new(&value)
            .extension()
            .map(|e| format!(".{}", e.to_string_lossy()))
            .unwrap_or_default();
        let stem_len = 180usize.saturating_sub(ext.chars().count());
        let stem: String = value.chars().take(stem_len).collect();
        return format!("{}{}", stem.trim_end_matches(['.', ' ']), ext);
    }
    value
}

fn unique_import_path(dir: &Path, name: &str) -> PathBuf {
    let safe = safe_import_name(name);
    let first = dir.join(&safe);
    if !first.exists() {
        return first;
    }
    let path = Path::new(&safe);
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "imported-file".to_string());
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for index in 2..10000 {
        let candidate = dir.join(format!("{stem} ({index}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{stem}-{}{ext}", timestamp_ms()))
}

#[tauri::command(async)]
fn import_file_bytes(
    dir: String,
    name: String,
    data: String,
    state: State<AppState>,
) -> Result<String, String> {
    file_import::from_base64(&state, &dir, name, &data)
}

/// 从 `start` 起数连续相同字节的个数，最多数到 `end`（不含）。
fn run_len(bytes: &[u8], start: usize, end: usize, target: u8) -> usize {
    let mut n = 0;
    while start + n < end && bytes[start + n] == target {
        n += 1;
    }
    n
}

/// `start` 处若是围栏代码块的行首，返回整块结束后的字节位置（含结束围栏行）。
///
/// 支持 ``` 与 ~~~ 两种围栏（后者含 `~~~regmap` 这类自定义块），起始缩进最多 3 空格，
/// 结束围栏长度不短于起始且其行尾只允许空白；找不到结束围栏时按 CommonMark
/// 视为延伸到文末。
fn fenced_code_block_end(bytes: &[u8], start: usize) -> Option<usize> {
    let total = bytes.len();
    let mut p = start;
    let mut spaces = 0;
    while p < total && bytes[p] == b' ' && spaces < 4 {
        p += 1;
        spaces += 1;
    }
    if spaces > 3 || p >= total {
        return None;
    }
    let fence = bytes[p];
    if fence != b'`' && fence != b'~' {
        return None;
    }
    let len = run_len(bytes, p, total, fence);
    if len < 3 {
        return None;
    }
    // 起始行（info 串）范围：``` 围栏的 info 串里不允许出现反引号
    let mut opening_end = p + len;
    while opening_end < total && bytes[opening_end] != b'\n' {
        if fence == b'`' && bytes[opening_end] == b'`' {
            return None;
        }
        opening_end += 1;
    }
    let mut line = if opening_end < total {
        opening_end + 1
    } else {
        opening_end
    };
    loop {
        let mut line_end = line;
        while line_end < total && bytes[line_end] != b'\n' {
            line_end += 1;
        }
        let mut q = line;
        let mut indent = 0;
        while q < line_end && bytes[q] == b' ' && indent < 4 {
            q += 1;
            indent += 1;
        }
        if indent <= 3 && q < line_end && bytes[q] == fence {
            let closing = run_len(bytes, q, line_end, fence);
            if closing >= len {
                let mut after = q + closing;
                let mut blank = true;
                while after < line_end {
                    let c = bytes[after];
                    if c != b' ' && c != b'\t' && c != b'\r' {
                        blank = false;
                        break;
                    }
                    after += 1;
                }
                if blank {
                    return Some(if line_end < total { line_end + 1 } else { line_end });
                }
            }
        }
        if line_end >= total {
            return Some(total);
        }
        line = line_end + 1;
    }
}

/// 行内代码：从 `start` 起找长度恰为 `run` 的反引号串作为收尾，返回收尾之后的位置。
///
/// 代码片段不跨空行（CommonMark）；找不到收尾时返回 `None`，反引号按字面量处理。
fn inline_code_span_end(bytes: &[u8], start: usize, run: usize) -> Option<usize> {
    let total = bytes.len();
    let mut i = start;
    while i < total {
        let c = bytes[i];
        if c == b'`' {
            let n = run_len(bytes, i, total, b'`');
            if n == run {
                return Some(i + n);
            }
            i += n;
            continue;
        }
        if c == b'\n' {
            let mut j = i + 1;
            while j < total && (bytes[j] == b' ' || bytes[j] == b'\t' || bytes[j] == b'\r') {
                j += 1;
            }
            if j >= total || bytes[j] == b'\n' {
                return None;
            }
        }
        i += 1;
    }
    None
}

/// 从 `from` 起找 `needle` 第一次出现的字节位置。
fn find_bytes(bytes: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || from >= bytes.len() {
        return None;
    }
    bytes[from..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|p| from + p)
}

/// 从标签名之后扫到配对的 `>`，跳过引号里的内容（属性值里可以出现 `>`）。
fn scan_tag_close(bytes: &[u8], mut i: usize) -> Option<usize> {
    let total = bytes.len();
    let mut quote = 0u8;
    while i < total {
        let c = bytes[i];
        if quote != 0 {
            if c == quote {
                quote = 0;
            }
        } else if c == b'"' || c == b'\'' {
            quote = c;
        } else if c == b'>' {
            return Some(i + 1);
        }
        i += 1;
    }
    None
}

/// HTML 标签名的结束位置（字母数字、`-`、`:`）。
fn html_name_end(bytes: &[u8], start: usize) -> usize {
    let total = bytes.len();
    let mut i = start;
    while i < total && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'-' || bytes[i] == b':') {
        i += 1;
    }
    i
}

/// 行内 HTML 标签/注释/声明从 `start`（字节 `<`）开始，返回其结束后的位置。
///
/// 只识别确实以 HTML 结构起始的 `<`：`a < b` 这类比较符不算；`<https://…>`
/// 自动链接会被当作标签跳过，这对转义同样安全——链接内部也不该插入反斜杠。
/// 找不到收尾时按 CommonMark 视为延伸到文末（返回 `total`）。
fn html_tag_end(bytes: &[u8], start: usize) -> Option<usize> {
    let total = bytes.len();
    let i = start + 1;
    if i >= total {
        return None;
    }
    match bytes[i] {
        b'!' => {
            if bytes[i..].starts_with(b"!--") {
                return Some(find_bytes(bytes, i + 3, b"-->").map_or(total, |p| p + 3));
            }
            if bytes[i..].starts_with(b"![CDATA[") {
                return Some(find_bytes(bytes, i + 8, b"]]>").map_or(total, |p| p + 3));
            }
            if bytes.get(i + 1).is_some_and(|c| c.is_ascii_alphabetic()) {
                return scan_tag_close(bytes, i + 1).or(Some(total));
            }
            None
        }
        b'?' => Some(find_bytes(bytes, i + 1, b"?>").map_or(total, |p| p + 2)),
        b'/' => {
            if bytes.get(i + 1).is_some_and(|c| c.is_ascii_alphabetic()) {
                scan_tag_close(bytes, i + 1)
            } else {
                None
            }
        }
        c if c.is_ascii_alphabetic() => scan_tag_close(bytes, i),
        _ => None,
    }
}

/// CommonMark 里可以开启 HTML 块（类型 6）的块级标签。
const HTML_BLOCK_TAGS: &[&[u8]] = &[
    b"address", b"article", b"aside", b"base", b"basefont", b"blockquote", b"body",
    b"caption", b"center", b"col", b"colgroup", b"dd", b"details", b"dialog", b"dir",
    b"div", b"dl", b"dt", b"fieldset", b"figcaption", b"figure", b"footer", b"form",
    b"frame", b"frameset", b"h1", b"h2", b"h3", b"h4", b"h5", b"h6", b"head",
    b"header", b"hr", b"html", b"iframe", b"legend", b"li", b"link", b"main", b"menu",
    b"menuitem", b"nav", b"noframes", b"ol", b"optgroup", b"option", b"p", b"param",
    b"section", b"source", b"summary", b"table", b"tbody", b"td", b"tfoot", b"th",
    b"thead", b"title", b"tr", b"track", b"ul",
];

fn is_html_block_tag(name: &[u8]) -> bool {
    HTML_BLOCK_TAGS.iter().any(|tag| tag.eq_ignore_ascii_case(name))
}

/// 类型 1 的 HTML 块：`<script>` / `<pre>` / `<style>` / `<textarea>`。
fn is_html_raw_text_tag(name: &[u8]) -> bool {
    [&b"script"[..], b"pre", b"style", b"textarea"]
        .iter()
        .any(|tag| tag.eq_ignore_ascii_case(name))
}

/// 从 `from` 起找 `</name>` 的收尾，返回其 `>` 之后的位置。
fn find_closing_tag(bytes: &[u8], from: usize, name: &[u8]) -> Option<usize> {
    let total = bytes.len();
    let mut i = from;
    while i + 1 < total {
        if bytes[i] == b'<' && bytes[i + 1] == b'/' {
            let name_start = i + 2;
            let name_end = html_name_end(bytes, name_start);
            if name_end > name_start && bytes[name_start..name_end].eq_ignore_ascii_case(name) {
                if let Some(end) = scan_tag_close(bytes, name_end) {
                    return Some(end);
                }
            }
            i = name_end.max(i + 1);
        } else {
            i += 1;
        }
    }
    None
}

fn is_blank_line(bytes: &[u8], start: usize) -> bool {
    let total = bytes.len();
    let mut i = start;
    while i < total && bytes[i] != b'\n' {
        let c = bytes[i];
        if c != b' ' && c != b'\t' && c != b'\r' {
            return false;
        }
        i += 1;
    }
    true
}

fn next_line_start(bytes: &[u8], start: usize) -> usize {
    let total = bytes.len();
    let mut i = start;
    while i < total && bytes[i] != b'\n' {
        i += 1;
    }
    if i < total {
        i + 1
    } else {
        i
    }
}

/// HTML 块（类型 6/7）的结束位置：下一个空行开头，或文末。
fn html_block_content_end(bytes: &[u8], from_line: usize) -> usize {
    let total = bytes.len();
    let mut line = from_line;
    while line < total {
        if is_blank_line(bytes, line) {
            return line;
        }
        line = next_line_start(bytes, line);
    }
    total
}

fn is_rest_of_line_blank(bytes: &[u8], mut i: usize) -> bool {
    while i < bytes.len() && bytes[i] != b'\n' {
        if bytes[i] != b' ' && bytes[i] != b'\t' && bytes[i] != b'\r' {
            return false;
        }
        i += 1;
    }
    true
}

/// `start` 处若是 raw HTML 块的起始行，返回整块结束后的位置（下个空行开头 / 文末）。
///
/// 覆盖 CommonMark 的七类 HTML 块：`<script>` 等原始文本块、注释、处理指令、
/// 声明、CDATA、块级标签，以及「整行只有一个完整标签」的类型 7。类型 7 不能
/// 打断段落，因此用 `prev_blank` 限定它只能出现在空行之后。识别不出时返回
/// `None`，调用方按普通正文继续扫描。
fn html_block_end(bytes: &[u8], start: usize, prev_blank: bool) -> Option<usize> {
    let total = bytes.len();
    let mut p = start;
    let mut spaces = 0;
    while p < total && bytes[p] == b' ' && spaces < 4 {
        p += 1;
        spaces += 1;
    }
    if spaces > 3 || p + 1 >= total || bytes[p] != b'<' {
        return None;
    }

    let mut q = p + 1;
    let closing = bytes[q] == b'/';
    if closing {
        q += 1;
    }
    if q >= total {
        return None;
    }

    if !closing {
        match bytes[q] {
            b'!' => {
                if bytes[q..].starts_with(b"!--") {
                    return Some(find_bytes(bytes, q + 3, b"-->").map_or(total, |v| v + 3));
                }
                if bytes[q..].starts_with(b"![CDATA[") {
                    return Some(find_bytes(bytes, q + 8, b"]]>").map_or(total, |v| v + 3));
                }
                if bytes.get(q + 1).is_some_and(|c| c.is_ascii_alphabetic()) {
                    return Some(find_bytes(bytes, q + 1, b">").map_or(total, |v| v + 1));
                }
                return None;
            }
            b'?' => return Some(find_bytes(bytes, q + 1, b"?>").map_or(total, |v| v + 2)),
            _ => {}
        }
    }

    if !bytes[q].is_ascii_alphabetic() {
        return None;
    }
    let name_end = html_name_end(bytes, q);
    let name = &bytes[q..name_end];
    let boundary_ok = match bytes.get(name_end).copied() {
        None => true,
        Some(c) => c == b'>' || c == b'/' || c == b' ' || c == b'\t' || c == b'\r' || c == b'\n',
    };
    if !boundary_ok {
        return None;
    }

    if is_html_raw_text_tag(name) {
        if closing {
            return scan_tag_close(bytes, name_end);
        }
        return Some(find_closing_tag(bytes, name_end, name).map_or(total, |v| v));
    }
    if is_html_block_tag(name) {
        return Some(html_block_content_end(bytes, next_line_start(bytes, start)));
    }
    if !prev_blank {
        return None;
    }
    if let Some(tag_end) = scan_tag_close(bytes, name_end) {
        if is_rest_of_line_blank(bytes, tag_end) {
            return Some(html_block_content_end(bytes, next_line_start(bytes, start)));
        }
    }
    None
}

/// 把 Markdown 里**孤立的单波浪线**（`~`，即 Pandoc 风格下标 `V~CCINT~` 的定界符）
/// 转义成 `\~`，让 pulldown-cmark 输出字面量 `~`，再由前端 `applyScripts()`
/// 统一转成 `<sub>`（`ui/js/markdown.js:912-958`）。
///
/// 背景：pulldown-cmark 0.12.2 把**单**波浪线也当删除线（自带用例
/// `tests/suite/strikethrough.rs:57-61` 断言 `~x~` → `<del>x</del>`），而前端特意把
/// 删除线收紧为 `~~`、把单波浪线留给上下标（`ui/js/markdown.js:8-21`）。转义是无损的：
/// pulldown 对 `\~` 与 `~` 输出同一个字面量，只有"两个单波浪线被误配成 `<del>`"这一种
/// 情况结果才不同——而这正是要消除的行为（`~a~~b~` 也因此与前端一致）。
/// 长度 ≥ 2 的波浪线串保持原样，`~~删除线~~` 仍交由 pulldown 处理。
///
/// 跳过：围栏代码块（``` / ~~~，含 `~~~regmap`）、行内代码（反引号）、已用反斜杠
/// 转义的字符、raw HTML 块与 `<…>` 标签内部（HTML 不做反斜杠反转义，插入 `\`
/// 会原样显示）。输入里没有 `~` 时直接借用原文，保证零改动、零额外开销；有 `~` 时
/// 只按字节线性扫描一遍、按整段切片拷贝，非 `~` 位置不做任何逐字符处理。
fn escape_lone_tildes(markdown: &str) -> Cow<'_, str> {
    if !markdown.contains('~') {
        return Cow::Borrowed(markdown);
    }
    let bytes = markdown.as_bytes();
    let total = bytes.len();
    let mut out = String::with_capacity(markdown.len() + 16);
    // 已落到 out 的位置；只有真要插入 `\` 时才推进，其余片段最后整段拷贝
    let mut copied = 0;
    let mut i = 0;
    let mut line_start = true;
    let mut prev_blank = true;
    while i < total {
        if line_start {
            line_start = false;
            if let Some(end) = fenced_code_block_end(bytes, i) {
                i = end;
                line_start = true;
                prev_blank = false;
                continue;
            }
            if let Some(end) = html_block_end(bytes, i, prev_blank) {
                i = end;
                line_start = true;
                prev_blank = true;
                continue;
            }
            prev_blank = is_blank_line(bytes, i);
        }
        match bytes[i] {
            b'\n' => {
                i += 1;
                line_start = true;
            }
            b'`' => {
                let run = run_len(bytes, i, total, b'`');
                match inline_code_span_end(bytes, i + run, run) {
                    Some(end) => i = end,
                    None => i += run,
                }
            }
            b'<' => {
                // raw HTML 标签内部不转义（属性值里的 `~` 会原样保留）
                match html_tag_end(bytes, i) {
                    Some(end) => i = end,
                    None => i += 1,
                }
            }
            b'\\' => {
                // 已转义的字符原样保留，避免把 `\~` 变成 `\\~`
                i += 1;
                if i < total {
                    if bytes[i] == b'\n' {
                        line_start = true;
                    }
                    i += 1;
                }
            }
            b'~' => {
                let run = run_len(bytes, i, total, b'~');
                if run >= 2 {
                    // `~~删除线~~`：整段波浪线原样交给 pulldown
                    i += run;
                } else {
                    out.push_str(&markdown[copied..i]);
                    out.push_str("\\~");
                    i += 1;
                    copied = i;
                }
            }
            _ => i += 1,
        }
    }
    out.push_str(&markdown[copied..]);
    Cow::Owned(out)
}

/// 大文档渲染的公共路径（前端在 ≥ 40,000 字符时改走 Rust，见 `ui/js/markdown.js:1089`）。
/// 渲染前先对齐行内语法约定（`escape_lone_tildes`）；扩展选项与改动前一致。
fn markdown_to_html(markdown: &str) -> String {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    options.insert(Options::ENABLE_FOOTNOTES);
    let source = escape_lone_tildes(markdown);
    let parser = Parser::new_ext(source.as_ref(), options);
    let mut output = String::with_capacity(markdown.len() * 2);
    md_html::push_html(&mut output, parser);
    output
}

#[tauri::command(async)]
fn render_markdown(markdown: String) -> String {
    let started = std::time::Instant::now();
    let output = markdown_to_html(&markdown);
    if markdown.len() >= 40_000 {
        log_line(&format!(
            "render_markdown: input={} output={} elapsed={}ms",
            markdown.len(),
            output.len(),
            started.elapsed().as_millis()
        ));
    }
    output
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let value = url.trim();
    let allowed = value.starts_with("http://")
        || value.starts_with("https://")
        || value.starts_with("mailto:");
    if !allowed {
        return Err("仅支持 http、https 或 mailto 链接".into());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", value])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开链接: {e}"))
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(value)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开链接: {e}"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(value)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开链接: {e}"))
    }
}

#[cfg(target_os = "windows")]
fn default_browser_exe() -> Option<String> {
    use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER};
    use winreg::RegKey;
    let user = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(
            "Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice",
        )
        .ok()?;
    let prog: String = user.get_value("ProgId").ok()?;
    let command_key = RegKey::predef(HKEY_CLASSES_ROOT)
        .open_subkey(format!("{prog}\\shell\\open\\command"))
        .ok()?;
    let command: String = command_key.get_value("").ok()?;
    let text = command.trim();
    if let Some(rest) = text.strip_prefix('"') {
        let end = rest.find('"')?;
        if end > 0 {
            return Some(rest[..end].to_string());
        }
    }
    text.split_whitespace().next().map(|s| s.to_string())
}

#[tauri::command]
fn open_path(path: String, state: State<AppState>) -> Result<(), String> {
    let file = ensure_inside(Path::new(&path), &state)?;
    if file.extension().is_some_and(|s|s.eq_ignore_ascii_case("html")||s.eq_ignore_ascii_case("htm")) {
        return Err("HTML 报告请使用工作台阅读器".into());
    }
    if !file.is_file() {
        return Err("目标不是文件".to_string());
    }
    let value = display_path(&file);
    #[cfg(target_os = "windows")]
    {
        /* 直接用默认浏览器可执行文件打开，避免依赖 .html 关联命令里的
           --single-argument 等参数在部分环境下静默失败。 */
        match default_browser_exe() {
            Some(exe) => {
                log_line(&format!("open_path: browser={exe} file={value}"));
                match std::process::Command::new(&exe).arg(&value).spawn() {
                    Ok(mut child) => {
                        /* 浏览器可能因沙箱/配置锁立刻退出（退出码 21 等），
                           短暂观察子进程，避免把失败误报成"打开成功"。 */
                        let started = std::time::Instant::now();
                        loop {
                            match child.try_wait() {
                                Ok(Some(status)) => {
                                    if status.success() {
                                        log_line("open_path: handled by running browser");
                                        return Ok(());
                                    }
                                    let code = status.code().unwrap_or(-1);
                                    log_line(&format!("open_path: browser exited code={code}"));
                                    return Err(format!(
                                        "浏览器启动失败（退出码 {code}）。若应用运行在低完整性沙箱中，请改用 desk\\run-debug.cmd 启动。"
                                    ));
                                }
                                Ok(None) => {
                                    if started.elapsed().as_millis() >= 900 {
                                        log_line("open_path: browser running");
                                        return Ok(());
                                    }
                                    std::thread::sleep(std::time::Duration::from_millis(80));
                                }
                                Err(err) => {
                                    log_line(&format!("open_path: wait failed: {err}"));
                                    return Ok(());
                                }
                            }
                        }
                    }
                    Err(err) => log_line(&format!("open_path: spawn failed: {err}")),
                }
            }
            None => log_line("open_path: default browser not found"),
        }
    }
    tauri_plugin_opener::open_path(&value, None::<&str>)
        .map_err(|e| format!("无法打开文件: {e}"))
}

#[tauri::command]
fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
        .map(|p| display_path(&p))
}

#[tauri::command]
fn pick_image(app: tauri::AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .add_filter("图片", &["png", "jpg", "jpeg", "webp", "bmp", "gif", "svg"])
        .blocking_pick_file()
        .and_then(|p| p.into_path().ok())
        .map(|p| display_path(&p))
}

/// 品牌更名（TechWriter → DigWriter）的一次性目录迁移：仅在新目录不存在时整目录改名。
/// 覆盖 Tauri 应用数据（LOCALAPPDATA / APPDATA 下的 identifier）与旧默认文档目录。
fn migrate_legacy_app_dirs() {
    let migrate = |old: PathBuf, new: PathBuf| {
        if old.is_dir() && !new.exists() {
            if let Some(parent) = new.parent() {
                let _ = fs::create_dir_all(parent);
            }
            match fs::rename(&old, &new) {
                Ok(()) => log_line(&format!(
                    "migrated dir: {} -> {}",
                    old.display(),
                    new.display()
                )),
                Err(err) => log_line(&format!(
                    "migrate dir failed {} -> {}: {err}",
                    old.display(),
                    new.display()
                )),
            }
        }
    };
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let base = PathBuf::from(local);
        migrate(base.join("com.techwriter.desk"), base.join("com.digwriter.desk"));
    }
    if let Some(roaming) = std::env::var_os("APPDATA") {
        let base = PathBuf::from(roaming);
        migrate(base.join("com.techwriter.desk"), base.join("com.digwriter.desk"));
    }
    if let Some(home) = std::env::var_os("USERPROFILE") {
        let base = PathBuf::from(home);
        migrate(
            base.join("Documents").join("TechWriter"),
            base.join("Documents").join("DigWriter"),
        );
    }
}

/// 工作区元数据目录从 `.techwriter` 迁移到 `.digwriter`（仅当新目录不存在时）。
fn migrate_workspace_metadata(workspace: &Path) {
    let old = workspace.join(".techwriter");
    let new = workspace.join(".digwriter");
    if old.is_dir() && !new.exists() {
        match fs::rename(&old, &new) {
            Ok(()) => log_line(&format!(
                "migrated workspace metadata: {} -> {}",
                old.display(),
                new.display()
            )),
            Err(err) => log_line(&format!("migrate workspace metadata failed: {err}")),
        }
    }
}

#[cfg(windows)]
mod single_instance {
    use std::sync::atomic::{AtomicIsize, Ordering};

    static FOUND_HWND: AtomicIsize = AtomicIsize::new(0);
    static MUTEX_HANDLE: AtomicIsize = AtomicIsize::new(0);

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(
            attrs: *mut core::ffi::c_void,
            owner: i32,
            name: *const u16,
        ) -> *mut core::ffi::c_void;
        fn GetLastError() -> u32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(cb: extern "system" fn(isize, isize) -> i32, lparam: isize) -> i32;
        fn GetWindowTextLengthW(hwnd: isize) -> i32;
        fn GetWindowTextW(hwnd: isize, buf: *mut u16, len: i32) -> i32;
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn ShowWindow(hwnd: isize, cmd: i32) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
    }

    extern "system" fn enum_cb(hwnd: isize, _lparam: isize) -> i32 {
        unsafe {
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return 1;
            }
            let mut buf = vec![0u16; (len as usize) + 1];
            let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), len + 1);
            if n <= 0 {
                return 1;
            }
            let title = String::from_utf16_lossy(&buf[..n as usize]);
            if title == "DigWriter" || title.ends_with("— DigWriter") {
                FOUND_HWND.store(hwnd, Ordering::SeqCst);
                return 0;
            }
            1
        }
    }

    /// 命名互斥体保证同一会话只有一个 DigWriter；重复启动时把已有主窗口提到前台并返回 true。
    pub fn ensure_single_instance() -> bool {
        let name: Vec<u16> = "Local\\DigWriter.SingleInstance\0".encode_utf16().collect();
        unsafe {
            let handle = CreateMutexW(std::ptr::null_mut(), 0, name.as_ptr()) as isize;
            if handle == 0 {
                return false;
            }
            MUTEX_HANDLE.store(handle, Ordering::SeqCst);
            if GetLastError() == 183 {
                /* ERROR_ALREADY_EXISTS */
                FOUND_HWND.store(0, Ordering::SeqCst);
                EnumWindows(enum_cb, 0);
                let found = FOUND_HWND.load(Ordering::SeqCst);
                if found != 0 {
                    ShowWindow(found, 9); /* SW_RESTORE */
                    SetForegroundWindow(found);
                }
                return true;
            }
        }
        false
    }
}

fn configure_desktop_window(win: &tauri::WebviewWindow) {
    // Tao sets ICON_SMALL for the window. The taskbar queries
    // ICON_BIG independently, before falling back to shell caches.
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SendMessageW, ICON_BIG, ICON_SMALL, WM_GETICON, WM_SETICON,
        };
        // SAFETY: this is our live application window on its UI thread.
        // Tao owns the 64px HICON for the lifetime of the window.
        // Both slots borrow it. Never destroy the borrowed handle.
        unsafe {
            let icon = SendMessageW(hwnd.0, WM_GETICON, ICON_SMALL as usize, 0);
            if icon != 0 {
                SendMessageW(hwnd.0, WM_SETICON, ICON_BIG as usize, icon);
            }
        }
    }
    /* WebView2 默认把 Ctrl+F / F3 / Ctrl+P 当浏览器快捷键，会在页面里弹出
       白色原生查找条，且页面 preventDefault 拦不住（加速键在浏览器进程先处理）。
       这里直接关掉加速键，查找/替换全部交给 ui/js/find.js 的自绘面板。 */
    #[cfg(windows)]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Controller, ICoreWebView2Settings3,
        };
        use windows_core::Interface;
        let handle = win.clone();
        let _ = handle.with_webview(|webview| unsafe {
            let controller: ICoreWebView2Controller = webview.controller();
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(settings) = core.Settings() {
                    // AreBrowserAcceleratorKeysEnabled 在 Settings3 上（WebView2 运行时 ≥ 1.0.774）
                    if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                        let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                    }
                }
            }
        });
    }
}

// A renderer can only acknowledge an existing one-shot request. It cannot
// create a reset, select another product or supply a file path.
#[tauri::command]
fn acknowledge_setup_preferences(window: tauri::WebviewWindow, token: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("不是主窗口".into());
    }
    let _id = uuid::Uuid::parse_str(&token).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        let data = window.app_handle().path().app_local_data_dir().map_err(|e| e.to_string())?;
        setup_preferences::acknowledge(&data, _id).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn npcap_component(window: tauri::WebviewWindow, action: String) -> Result<serde_json::Value, String> {
    if window.label() != "main" { return Err("只能在主窗口管理抓包组件".into()); }
    #[cfg(windows)]
    return match action.as_str(){
        "status"=>tauri::async_runtime::spawn_blocking(npcap_setup::status).await.map_err(|e|e.to_string()),
        "install"=>npcap_setup::install().await,
        _=>Err("不支持的组件操作".into())
    };
    #[cfg(not(windows))]
    { let _=action; Ok(serde_json::Value::Null) }
}

fn main() {
    #[cfg(windows)]
    if std::env::args_os().nth(1).as_deref()==Some(std::ffi::OsStr::new("--install-npcap")) {
        std::process::exit(npcap_setup::run_from_wizard());
    }
    /* 命令行维护入口（不启动 GUI）：
       `dig-writer.exe --ensure-ssh-x11` 写入托管块，`--remove-ssh-x11` 摘掉。
       给部署脚本/排障用，也让这条能力可以脱离 GUI 验证。 */
    if let Some(arg) = std::env::args().nth(1) {
        let handled = match arg.as_str() {
            "--ensure-ssh-x11" => {
                let path = ssh_config::config_path()
                    .map(|p| p.display().to_string())
                    .unwrap_or_else(|| "<无用户目录>".into());
                match ssh_config::ensure() {
                    Ok(true) => println!("wrote: {path}"),
                    Ok(false) => println!("ready: {path}"),
                    Err(err) => {
                        eprintln!("error: {err}");
                        std::process::exit(1);
                    }
                }
                true
            }
            "--remove-ssh-x11" => {
                match ssh_config::remove() {
                    Ok(true) => println!("removed"),
                    Ok(false) => println!("nothing-to-remove"),
                    Err(err) => {
                        eprintln!("error: {err}");
                        std::process::exit(1);
                    }
                }
                true
            }
            _ => false,
        };
        if handled {
            return;
        }
    }
    let intent = ssh::workspace::take_intent();
    let separate = intent.is_some();
    if !separate {
        migrate_legacy_app_dirs();
    }
    #[cfg(windows)]
    if !separate && single_instance::ensure_single_instance() {
        return;
    }
    std::panic::set_hook(Box::new(|info| {
        let backtrace = std::backtrace::Backtrace::force_capture();
        log_line(&format!("PANIC: {info}\n{backtrace}"));
    }));
    log_line("start");
    let cwd = default_workspace();
    migrate_workspace_metadata(&cwd);
    let builder = tauri::Builder::default();
    let builder = if separate { builder } else {
        builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            log_line("second instance callback");
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
    };
    let suffix = intent.as_ref().map(|i| {
        use sha2::{Digest, Sha256};
        let id=Sha256::digest(format!("{}@{}:{}\n{}",i.profile.user,i.profile.host,i.profile.port,i.directory).as_bytes());
        format!("webview-workspace-{:x}",id)
    });
    let result = builder
        .manage(ssh::workspace::PendingWindow(Mutex::new(intent)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            log_line("setup: creating window");
            let mut candidates: Vec<PathBuf> = Vec::new();
            match app.path().app_local_data_dir() {
                Ok(dir) => {
                    log_line(&format!("app local data dir: {}", dir.display()));
                    candidates.push(dir.join(suffix.as_deref().unwrap_or("webview-data")));
                }
                Err(err) => log_line(&format!("app_local_data_dir error: {err}")),
            }
            candidates.push(std::env::temp_dir().join("digwriter-webview"));
            if let Ok(exe) = std::env::current_exe() {
                if let Some(parent) = exe.parent() {
                    candidates.push(parent.join("webview-data"));
                }
            }
            let mut chosen: Option<PathBuf> = None;
            for dir in candidates {
                match fs::create_dir_all(&dir) {
                    Ok(()) => {
                        log_line(&format!("webview data dir: {}", dir.display()));
                        chosen = Some(dir);
                        break;
                    }
                    Err(err) => log_line(&format!(
                        "cannot create {}: {err}",
                        dir.display()
                    )),
                }
            }
            let data_dir = chosen.ok_or("无法创建 WebView 数据目录")?;
            /* 旧 profile 目录可能被残留的 WebView2 进程占用（ERROR_BUSY 0x800700AA），
               创建窗口失败时换一个全新的临时数据目录重试一次。 */
            let mut attempts: Vec<PathBuf> = vec![data_dir];
            attempts.push(std::env::temp_dir().join(format!(
                "digwriter-webview-{}",
                std::process::id()
            )));
            let mut last_error: Option<tauri::Error> = None;
            let mut window_ready = false;
            for (index, dir) in attempts.iter().enumerate() {
                if index > 0 {
                    if let Err(err) = fs::create_dir_all(dir) {
                        log_line(&format!(
                            "cannot create fallback {}: {err}",
                            dir.display()
                        ));
                        continue;
                    }
                    log_line(&format!("retry webview data dir: {}", dir.display()));
                }
                let app_for_panels = app.handle().clone();
                let window = tauri::WebviewWindowBuilder::new(
                    app,
                    "main",
                    tauri::WebviewUrl::App("index.html".into()),
                )
                .title("DigWriter")
                .icon(tauri::include_image!("./icons/window.png"))?
                .inner_size(1440.0, 940.0)
                .min_inner_size(940.0, 600.0)
                .center()
                /* 自绘标题栏：去掉系统外框，菜单/窗口按钮并入 40px 标题行，
                   拖拽与八向缩放由 ui/js/window-chrome.js 接管。 */
                .decorations(false)
                .shadow(true)
                /* 页面首帧之前 WebView2 默认白底；窗口一创建先铺成启动页的深色，
                   避免慢机器/冷启动时几秒钟的白屏闪烁。 */
                .background_color(tauri::window::Color(24, 24, 24, 255))
                .on_new_window(move |url, features| panel_windows::open(&app_for_panels,url,features))
                .data_directory(dir.clone())
                .disable_drag_drop_handler();
                // Do not consume a request in a remote, isolated test or
                // temporary fallback profile. Only target the regular WebView.
                #[cfg(windows)]
                let window = {
                    let product = &app.config().identifier;
                    let primary = app.path().app_local_data_dir().ok()
                        .filter(|data| data.join("webview-data") == *dir);
                    let token = if !separate
                        && std::env::var_os("DW_UI_TEST_PROFILE").is_none()
                        && std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none()
                        && matches!(product.as_str(), setup_preferences::DESKTOP | setup_preferences::WAVE | setup_preferences::ENGINEERING)
                    {
                        primary.and_then(|data| setup_preferences::pending(&data).unwrap_or_else(|e| {
                            log_line(&format!("preferences request: {e}"));
                            None
                        }))
                    } else {
                        None
                    };
                    if let Some(id) = token {
                        window.initialization_script(format!(
                            "if(self===top)window.__DW_SETUP_PREFERENCES='{id}';"
                        ))
                    } else {
                        window
                    }
                };
                let window = window.build();
                match window {
                    Ok(win) => {
                        let handle = app.handle().clone();
                        win.on_window_event(move |event| {
                            if matches!(event, tauri::WindowEvent::Destroyed) {
                                panel_windows::close_children(&handle);
                            }
                        });
                        configure_desktop_window(&win);
                        log_line("webview: browser accelerator keys disabled (Ctrl+F 交给自绘查找面板)");
                        log_line(&format!("window created (data dir: {})", dir.display()));
                        window_ready = true;
                        break;
                    }
                    Err(err) => {
                        log_line(&format!(
                            "window creation failed ({}): {err}",
                            dir.display()
                        ));
                        last_error = Some(err);
                    }
                }
            }
            if !window_ready {
                let err: Box<dyn std::error::Error> = match last_error {
                    Some(err) => Box::new(err),
                    None => "无法创建 WebView 数据目录".into(),
                };
                return Err(err);
            }
            let agent_state = agent::AgentState::new(app.handle())
                .map_err(|err| -> Box<dyn std::error::Error> { err.into() })?;
            app.manage(agent_state);
            let profile_state = profile::ProfileState::new(app.handle())
                .map_err(|err| -> Box<dyn std::error::Error> { err.into() })?;
            app.manage(profile_state);
            let ssh_state = ssh::SshState::new(app.handle())
                .map_err(|err| -> Box<dyn std::error::Error> { err.into() })?;
            app.manage(ssh_state);
            app.manage(remote::RemoteState::default());
            // 本地终端（cmd / PowerShell）：PTY 会话表，退出时由 RunEvent::Exit + Drop 清理。
            app.manage(term_flow::Streams::default());
            app.manage(local_term::LocalTerms::default());
            /* 内置 X Server（终端 X11）：随盘 VcXsrv，退出时强杀，避免残留。
               按需启动：不再在应用启动时后台拉起（启动会被随盘 X 服务的端口/字体/防火墙
               拖慢），Remote-SSH 连接前由 remote.rs 调 ensure_running 自动启动，
               用户也能点终端 X11 胶囊手动启动。 */
            app.manage(xserver::XServerState::default());
            log_line("setup ok");
            Ok(())
        })
        .manage(wave_service::Waves::default())
        .manage(std::sync::Arc::new(dw_devices::Devices::default()))
        .manage(panel_windows::Pending::default())
        .manage(studio_tools::Services::default())
        .manage(engineering::Jobs::default())
        .manage(hdl_tasks::Runs::default())
        .manage(file_import::Imports::default())
        .manage(ssh::tree::Uploads::default())
        .manage(device_archive::Archives::default())
        .manage(AppState {
            workspace: Mutex::new(cwd),
        })
        .invoke_handler(tauri::generate_handler![
            engine_assets::read_input,
            acknowledge_setup_preferences,
            npcap_component,
            workspace_root,
            workspace_index::workspace_snapshot,
            document_io::read_graph_file,
            document_io::save_workspace_graph,
            workspace_index::workspace_stamps,
            workspace_index::workspace_read_batch,
            set_workspace,
            refs_bootstrap,
            refs_list,
            refs_upsert,
            refs_delete,
            refs_collections,
            refs_libraries,
            refs_library_create,
            refs_library_rename,
            refs_library_delete,
            refs_remove_citations,
            list_dir,
            read_doc,
            document_io::apply_code_edits,
            wave_service::trace_cache,
            wave_service::trace_pick,
            wave_service::trace_open,
            wave_service::fsdb::trace_fsdb_probe,
            wave_service::trace_catalog,
            wave_service::trace_timeline,
            wave_service::trace_query,
            wave_service::trace_expression,
            wave_service::trace_supersede,
            wave_service::trace_sample,
            wave_service::memory::trace_memory,
            wave_service::trace_abort,
            wave_service::spectrum::trace_spectrum,
            wave_service::spectrum::trace_bins,
            wave_service::spectrum::trace_spectrum_drop,
            wave_service::trace_status,
            wave_service::trace_close,
            assistant_pack::assistant_pack_read,
            panel_windows::panel_window_reserve,
            panel_windows::panel_desktop,
            panel_windows::panel_window_action,
            studio_tools::studio_tool_open,
            studio_tools::studio_tool_send,
            studio_tools::studio_tool_close,
            engineering::engineering_run,
            engineering::engineering_programs,
            engineering::engineering_cancel,
            engineering::engineering_memory,
            engineering::engineering_source,
            write_doc,
            doc_signature,
            create_doc,
            save_asset,
            read_asset,
            html_report::html_report_read,
            export_html,
            export_file,
            export_regmap_xlsx,
            render_markdown,
            app_version,
            open_url,
            open_path,
            pick_folder,
            pick_image,
            read_text_file,
            write_text_file,
            write_binary_file,
            rename_path,
            delete_path,
            import_file_bytes,
            file_import::begin_file_import,
            file_import::append_file_import,
            file_import::finish_file_import,
            file_import::abort_file_import,
            ssh::workspace::open_workspace_window,
            ssh::workspace::workspace_intent,
            ssh::workspace::ssh_workspace_edit,
            ssh::tree::ssh_tree_plan,
            ssh::tree::ssh_tree_remove,
            ssh::tree::ssh_tree_copy,
            ssh::tree::ssh_tree_upload_start,
            ssh::tree::ssh_tree_upload_chunk,
            ssh::tree::ssh_tree_upload_finish,
            ssh::workspace::ssh_workspace_range,
            ssh::workspace::ssh_workspace_job,
            ssh::workspace::ssh_workspace_query,
            ssh::ssh_profile_list,
            ssh::ssh_profile_save,
            ssh::ssh_profile_delete,
            ssh::trust::ssh_credential_status,
            ssh::trust::ssh_forget_credential,
            ssh::ssh_connect,
            ssh::ssh_disconnect,
            ssh::ssh_list_dir,
            ssh::ssh_read_file,
            ssh::ssh_write_file,
            ssh::ssh_download,
            ssh::ssh_upload,
            ssh::ssh_upload_bytes,
            remote::remote_connect,
            remote::devices::device_request,
            device_archive::device_archive,
            remote::traces::remote_wave,
            slang::slang_lint,
            slang::slang_symbols,
            remote::remote_disconnect,
            remote::remote_fs_list,
            remote::remote_fs_stat,
            remote::remote_fs_read,
            remote::remote_fs_write,
            remote::remote_fs_mkdir,
            remote::remote_fs_rename,
            remote::remote_fs_remove,
            remote::remote_exec,
            remote::remote_term_open,
            remote::remote_term_write,
            remote::remote_term_resize,
            remote::remote_term_close,
            term_flow::term_output_ack,
            local_term::local_term_open,
            local_term::local_term_write,
            local_term::local_term_resize,
            local_term::local_term_close,
            remote::remote_forward_add,
            remote::remote_forward_remove,
            remote::remote_forward_list,
            agent::agent_config_get,
            agent::agent_config_set,
            agent::agent_tool_scope,
            agent::agent_workbench_reply,
            agent::agent_workbench_file,
            agent::agent_start,
            agent::agent_stop,
            agent::agent_prompt,
            agent::chat::agent_chat_history,
            agent::agent_new_session,
            agent::agent_session_list,
            agent::agent_session_resume,
            agent::agent_session_delete,
            agent::agent_session_rename,
            agent::agent_approve,
            agent::agent_answer,
            agent::agent_workspace_context,
            skill_git::skill_git_scan,
            hdl_tasks::hdl_limit,
            hdl_tasks::hdl_run,
            hdl_tasks::hdl_remote_run,
            hdl_tasks::hdl_stop,
            hdl_tasks::hdl_info,
            hdl_tasks::hdl_simulation_example,
            agent::skill_list,
            agent::skill_read,
            agent::skill_save,
            agent::skill_delete,
            agent::skill_restore_builtin,
            git::git_repo_info,
            git::git_status,
            git::git_stage,
            git::git_commit,
            git::git_line_hunks,
            git::git_diff,
            git::git_show,
            git::git_log,
            git::git_branches,
            git::git_checkout_commit,
            git::git_switch_branch,
            git::git_fetch,
            git::git_pull,
            git::git_push,
            git::git_stash_list,
            git::git_stash_push,
            git::git_stash_apply,
            git::git_stash_drop,
            git::git_file_author,
            git::git_clean_check,
            git::git_conflict_state,
            git::git_conflict_resolve,
            git::git_conflict_continue,
            git::git_conflict_abort,
            profile::profile_get,
            profile::profile_set,
            profile::profile_publish,
            profile::profile_users,
            xserver::xserver_start,
            xserver::xserver_stop,
            xserver::xserver_status,
            xserver::xserver_set_backend,
            xserver::xserver_location,
            xserver::xserver_diagnose
        ])
        .build(tauri::generate_context!())
        .and_then(|app| {
            app.run(|app_handle, event| {
                if let tauri::RunEvent::Exit = event {
                    if let Some(records) = app_handle.try_state::<device_archive::Archives>() { records.clear(); }
                    if let Some(devices) = app_handle.try_state::<std::sync::Arc<dw_devices::Devices>>() { devices.clear(); }
                    if let Some(waves) = app_handle.try_state::<wave_service::Waves>() { waves.clear(); }
                    if let Some(tools) = app_handle.try_state::<studio_tools::Services>() {
                        tools.shutdown();
                    }
                    if let Some(jobs) = app_handle.try_state::<engineering::Jobs>() {
                        jobs.shutdown();
                    }
                    /* 应用退出：显式杀掉所有本地终端子进程（cmd.exe / powershell.exe）。
                       `impl Drop for LocalTerms` 只是兜底——reader 线程持有 AppHandle，
                       managed state 会延迟释放，只靠 Drop 可能来不及，导致子进程残留
                       （规格 §B.6 阻断项）。 */
                    if let Some(streams) = app_handle.try_state::<term_flow::Streams>() {
                        streams.clear("", None);
                    }
                    if let Some(terms) = app_handle.try_state::<local_term::LocalTerms>() {
                        terms.shutdown_all();
                        log_line("exit: local terminals cleaned up");
                    } else {
                        log_line("exit: local terminal state missing");
                    }
                    if let Some(xs) = app_handle.try_state::<xserver::XServerState>() {
                        xs.stop();
                        log_line("exit: xserver stopped");
                    }
                }
            });
            Ok(())
        });
    match result {
        Ok(()) => log_line("run returned ok"),
        Err(err) => log_line(&format!("run returned error: {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    // ---- R-1.42.0-002：扫描遍数探针。thread_local 而非 static AtomicU64，避免并发用例互相污染。----
    thread_local! {
        static BYTE_SCAN_PASSES: Cell<u32> = Cell::new(0);
        static CHARS_SCAN_PASSES: Cell<u32> = Cell::new(0);
    }

    /// 字节遍历入口 +1（调用点见 `scan_source_stats_bytes` 的 `#[cfg(test)]` 插桩）。
    pub(super) fn note_byte_scan_pass() {
        BYTE_SCAN_PASSES.with(|cell| cell.set(cell.get() + 1));
    }

    /// `chars().count()` 之前 +1。
    pub(super) fn note_chars_scan_pass() {
        CHARS_SCAN_PASSES.with(|cell| cell.set(cell.get() + 1));
    }

    fn reset_scan_passes() {
        BYTE_SCAN_PASSES.with(|cell| cell.set(0));
        CHARS_SCAN_PASSES.with(|cell| cell.set(0));
    }

    fn scan_passes() -> (u32, u32) {
        (
            BYTE_SCAN_PASSES.with(Cell::get),
            CHARS_SCAN_PASSES.with(Cell::get),
        )
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let base = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("sf-desk-tests");
        fs::create_dir_all(&base).expect("create test root");
        let dir = base.join(format!("{}-{}", tag, timestamp_ms()));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn directory_listing_preserves_names_metadata_and_filtering() {
        let dir = temp_dir("workspace-list");
        for folder in ["RTL", "adc", ".cache", "node_modules", "build"] {
            fs::create_dir(dir.join(folder)).unwrap();
        }
        for name in [".hidden", "Z.md", "a.SV", "target", "原理图.PDF"] {
            fs::write(dir.join(name), b"test").unwrap();
        }
        let DirectoryListing::Entries(entries) = list_directory(&dir, false).unwrap() else {
            panic!("expected original file records");
        };
        let DirectoryListing::Compact { prefix, rows } = list_directory(&dir, true).unwrap() else {
            panic!("expected compact directory rows");
        };
        assert_eq!(rows.len(), entries.len());
        for ((name, ext, folder, stamp), e) in rows.iter().zip(&entries) {
            assert_eq!(format!("{prefix}{name}"), e.path);
            assert_eq!(
                (name, ext, folder, stamp),
                (&e.name, &e.ext, &e.is_dir, &e.mtime)
            );
        }
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["adc", "RTL", "a.SV", "target", "Z.md", "原理图.PDF"]);
        for (i, item) in entries.iter().enumerate() {
            assert_eq!(item.is_dir, i < 2);
            assert_eq!(item.path, display_path(&dir.join(&item.name)));
            assert!(item.mtime > 0);
        }
        assert_eq!(entries[2].ext, "sv");
        assert_eq!(entries[5].ext, "pdf");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_doc_keeps_suffix_without_forced_markdown() {
        let dir = temp_dir("create-doc");
        let sv = create_doc_in(&dir, "counter.sv").expect("create .sv");
        assert_eq!(sv.file_name().unwrap(), "counter.sv");
        assert_eq!(fs::read_to_string(&sv).unwrap(), "");

        let vhd = create_doc_in(&dir, "top.vhd").expect("create .vhd");
        assert_eq!(vhd.file_name().unwrap(), "top.vhd");
        assert_eq!(fs::read_to_string(&vhd).unwrap(), "");

        let md = create_doc_in(&dir, "notes.md").expect("create .md");
        assert_eq!(fs::read_to_string(&md).unwrap(), "# notes\n\n");

        assert_eq!(create_doc_in(&dir, "notes.md").unwrap_err(), "同名文件已存在");
        assert_eq!(create_doc_in(&dir, "  ").unwrap_err(), "文件名不能为空");
        assert_eq!(create_doc_in(&dir, "bad/name.sv").unwrap_err(), "文件名包含非法字符");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_manifest_json_has_required_fields() {
        let dir = temp_dir("manifest");
        let doc = dir.join("a.md");
        let source = "# 设计说明\n\n1.26.0 交付基线。\n";
        fs::write(&doc, source).unwrap();
        let html = "<!doctype html><title>设计说明</title>";
        fs::write(dir.join("a.html"), html).unwrap();

        let raw = export_manifest_json(&doc, html.as_bytes(), &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");

        // 顶层键：generator + appVersion / generatedAt / source / html / git
        for key in ["generator", "appVersion", "generatedAt", "source", "html", "git"] {
            assert!(value.get(key).is_some(), "manifest 缺少顶层键 {key}");
        }
        assert_eq!(value["generator"], MANIFEST_GENERATOR);
        assert_eq!(value["appVersion"], env!("CARGO_PKG_VERSION"));
        assert!(value["generatedAt"].as_u64().unwrap_or(0) > 0);

        // source：工作区相对路径 + 字节数 + 与独立计算一致的 sha256
        assert_eq!(value["source"]["path"], "a.md");
        assert_eq!(value["source"]["bytes"], source.len() as u64);
        let mut hasher = Sha256::new();
        hasher.update(source.as_bytes());
        let expected: String = hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let actual = value["source"]["sha256"].as_str().expect("source.sha256");
        assert_eq!(actual.len(), 64);
        assert!(
            actual.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')),
            "source.sha256 应为 64 位小写 hex"
        );
        assert_eq!(actual, expected);

        // html：以内存字节为准
        assert_eq!(value["html"]["path"], "a.html");
        assert_eq!(value["html"]["bytes"], html.len() as u64);
        assert_eq!(
            value["html"]["sha256"].as_str().unwrap(),
            sha256_hex(html.as_bytes())
        );

        // git：40 位小写 hex 或 null（文档不在仓库内时允许 null）
        match value["git"]["commit"].as_str() {
            Some(commit) => assert!(is_commit_hex(commit)),
            None => assert!(value["git"]["commit"].is_null()),
        }
        assert!(value["git"]["branch"].is_null() || value["git"]["branch"].is_string());
        let _ = fs::remove_dir_all(&dir);
    }

    /// 逐项对齐规格 §E.1-A5 ② 的期望值；失败时两个元组一起打印，便于定位是哪个标量偏了。
    fn assert_source_stats(label: &str, stats: &SourceStats, expected: (u64, u64, u64, u64, u64, u64)) {
        let actual = (
            stats.lines,
            stats.chars,
            stats.headings,
            stats.fences,
            stats.images,
            stats.regmap_blocks,
        );
        assert_eq!(
            actual, expected,
            "{label}: (lines, chars, headings, fences, images, regmapBlocks) 与规格 §E.1-A5 ② 不一致"
        );
    }

    /* 1.33.0 D.4：manifest.sourceStats 六个标量 + 「读不到不伪造」。
       合成夹具把六项各埋一个非零值，避免「全 0 也过」的假绿；真实文档两项钉住规格期望值。 */
    #[test]
    fn manifest_source_stats_counts_lines_and_images() {
        let dir = temp_dir("manifest-stats");
        let doc = dir.join("stats.md");
        let source = "# 标题一\n\n![图1](a.png)\n\n~~~regmap\n{\"bits\": 8}\n~~~\n\n## 标题二\n\n```rust\nlet a = 1;\n```\n\n![图2](b.png)\n";
        fs::write(&doc, source).unwrap();
        let html = "<!doctype html><title>stats</title>";

        let raw = export_manifest_json(&doc, html.as_bytes(), &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        let stats = value
            .get("sourceStats")
            .unwrap_or_else(|| panic!("manifest 缺 sourceStats: {raw}"));
        assert_eq!(stats["method"], SOURCE_STATS_METHOD);
        assert_eq!(SOURCE_STATS_METHOD, "line-scan");
        // 15 个 \n → 16 行；93 个 Unicode 标量；2 个标题；4 行围栏 ÷ 2 = 2 块；
        // 2 处 `![`；1 个 `~~~regmap` 块。
        assert_eq!(stats["lines"], 16);
        assert_eq!(stats["chars"], 93);
        assert_eq!(stats["headings"], 2);
        assert_eq!(stats["fences"], 2);
        assert_eq!(stats["images"], 2);
        assert_eq!(stats["regmapBlocks"], 1);
        // 纯函数与 manifest 口径必须一致（两处不各写一份数字）。
        assert_source_stats(
            "合成夹具",
            &scan_source_stats(source),
            (16, 93, 2, 2, 2, 1),
        );
        // 既有字段不受影响：source.bytes 仍是磁盘字节数（UTF-8: 93 标量 → 更多字节）。
        assert_eq!(value["source"]["bytes"], source.len() as u64);
        assert!(value["source"]["sha256"].is_string());

        // ② 真实文档（规格 §E.1-A5 ② 的实测期望值，qa 逐项复算）。
        let register_doc = fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/example/寄存器体系测试.md"),
        )
        .expect("缺少示例文档 docs/example/寄存器体系测试.md");
        assert_source_stats(
            "docs/example/寄存器体系测试.md",
            &scan_source_stats(&register_doc),
            (973, 25796, 6, 6, 0, 3),
        );
        assert_source_stats(
            "docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md",
            &scan_source_stats(&example_large_doc()),
            (5883, 188374, 292, 0, 99, 0),
        );

        // ③ 不伪造：源文件在导出前被删掉 → 不出现 sourceStats 键，且绝不出现伪造的 0。
        fs::remove_file(&doc).unwrap();
        let raw_after = export_manifest_json(&doc, html.as_bytes(), &dir);
        let value_after: Value = serde_json::from_str(&raw_after).expect("manifest 应为合法 JSON");
        assert!(
            value_after.get("sourceStats").is_none(),
            "源缺失时不得写 sourceStats: {raw_after}"
        );
        assert!(
            !raw_after.contains("\"lines\""),
            "源缺失时不得伪造 lines: {raw_after}"
        );
        // 与既有 Option 口径一致：sha256 同样为 null，bytes 沿用 1.26.0 的既有行为。
        assert!(value_after["source"]["sha256"].is_null());
        let _ = fs::remove_dir_all(&dir);
    }

    /* ---- v1.42.0 D.2-R：单遍字节扫描的黄金等价（测试先行） ----
       1.41.0 的 `scan_source_stats` 在这里逐字复刻为 `scan_source_stats_reference`，
       它只做黄金参考：任何一处数字对不上都改实现，不改样本、不改期望值。 */

    /// 1.41.0 旧实现逐字复刻（4 遍全量遍历 + 1 次 `split('\n')` 迭代），仅测试可见。
    fn scan_source_stats_reference(source: &str) -> SourceStats {
        let mut headings = 0u64;
        let mut fence_lines = 0u64;
        let mut regmap_blocks = 0u64;
        for line in source.split('\n') {
            let hashes = line.bytes().take_while(|byte| *byte == b'#').count();
            if (1..=6).contains(&hashes) && line.as_bytes().get(hashes) == Some(&b' ') {
                headings += 1;
            }
            if line.starts_with("```") || line.starts_with("~~~") {
                fence_lines += 1;
            }
            let trimmed = line.trim_start();
            if trimmed.starts_with("~~~regmap") || trimmed.starts_with("```regmap") {
                regmap_blocks += 1;
            }
        }
        SourceStats {
            method: SOURCE_STATS_METHOD,
            lines: source.matches('\n').count() as u64 + 1,
            chars: source.chars().count() as u64,
            headings,
            fences: fence_lines / 2,
            images: source.matches("![").count() as u64,
            regmap_blocks,
        }
    }

    /// 六项标量的统一取数，便于逐字段比对时一次打印全部数字。
    fn stats_tuple(stats: &SourceStats) -> (u64, u64, u64, u64, u64, u64) {
        (
            stats.lines,
            stats.chars,
            stats.headings,
            stats.fences,
            stats.images,
            stats.regmap_blocks,
        )
    }

    /// 逐字段三方比对：1.41.0 参考实现 == 单遍字节版 == 独立口径（Node `line-scan`）期望值。
    fn assert_golden(label: &str, source: &str, expected: (u64, u64, u64, u64, u64, u64)) {
        let reference = scan_source_stats_reference(source);
        let bytes_impl = scan_source_stats_bytes(source.as_bytes());
        let wrapped = scan_source_stats(source);
        assert_eq!(
            stats_tuple(&bytes_impl),
            stats_tuple(&reference),
            "{label}: 字节版与 1.41.0 参考实现不一致 (lines, chars, headings, fences, images, regmapBlocks)"
        );
        assert_eq!(
            stats_tuple(&wrapped),
            stats_tuple(&bytes_impl),
            "{label}: 薄封装 scan_source_stats 与字节版不一致"
        );
        assert_eq!(
            stats_tuple(&bytes_impl),
            expected,
            "{label}: 与 Node 独立口径 s.split('\\n').length / [...s].length / s.match(/!\\[/g) 不一致"
        );
        assert_eq!(bytes_impl.method, SOURCE_STATS_METHOD, "{label}: method 口径漂移");
    }

    /// 黄金样本表：`(label, source, (lines, chars, headings, fences, images, regmapBlocks))`。
    /// 期望值由 Node 独立口径算出（不是把 Rust 输出抄回来）；该口径已先用两份真文档对过 1.41.0 基线
    /// `(973, 25796, 6, 6, 0, 3)`（1.44.0 按仓库文档复算；1.41.0 旧值 chars 已过期）与 `(5883, 188374, 292, 0, 99, 0)`，见下面 `golden_wraps_existing_stats_baseline`。
    const GOLDEN_SAMPLES: [(&str, &str, (u64, u64, u64, u64, u64, u64)); 16] = [
        (
            "seven_hashes_not_heading",
            "####### 七级不算标题\n# 一级算标题\n",
            (3, 23, 1, 0, 0, 0),
        ),
        (
            "four_space_indented_fence",
            "    ~~~regmap\n    {\"bits\": 8}\n    ~~~\n",
            (4, 38, 0, 0, 0, 1),
        ),
        (
            "regmap_block_pair",
            "~~~regmap\n{\"bits\": 8}\n~~~\n正文\n",
            (5, 29, 0, 1, 0, 1),
        ),
        (
            "double_bang_single_image",
            "!![只有一处](a.png)\n",
            (2, 16, 0, 0, 1, 0),
        ),
        ("pure_crlf", "a\r\nb\r\n", (3, 6, 0, 0, 0, 0)),
        ("empty_source", "", (1, 0, 0, 0, 0, 0)),
        ("single_newline_only", "\n", (2, 1, 0, 0, 0, 0)),
        (
            "unicode_emoji_astral",
            "# 中文 😀 𝄞\n正文 𠮷野家 🚀\n",
            (3, 18, 1, 0, 0, 0),
        ),
        (
            "unclosed_fence",
            "~~~rust\nlet a = 1;\n",
            (3, 19, 0, 0, 0, 0),
        ),
        (
            "five_hash_five_lines",
            "##### 标题1\n##### 标题2\n##### 标题3\n##### 标题4\n##### 标题5\n",
            (6, 50, 5, 0, 0, 0),
        ),
        (
            "image_at_line_end",
            "行尾图片 ![\n第二行 ![](x.png)\n",
            (3, 23, 0, 0, 2, 0),
        ),
        (
            "bom_prefix",
            "\u{feff}# BOM 标题\n正文\n",
            (3, 13, 0, 0, 0, 0),
        ),
        (
            "fence_floor_two_blocks",
            "```\na\n```\n~~~\nb\n~~~\n",
            (7, 20, 0, 2, 0, 0),
        ),
        (
            "crlf_heading_and_regmap",
            "~~~regmap\r\n\r\n# 标题\r\n",
            (4, 19, 1, 0, 0, 1),
        ),
        (
            "unicode_space_before_regmap",
            "\t~~~regmap\n\u{3000}```regmap\n",
            (3, 22, 0, 0, 0, 2),
        ),
        (
            "hash_without_space",
            "#\n##\n#x\n## x\n",
            (5, 13, 1, 0, 0, 0),
        ),
    ];

    macro_rules! golden_case {
        ($name:ident, $index:expr) => {
            #[test]
            fn $name() {
                let (label, source, expected) = GOLDEN_SAMPLES[$index];
                assert_golden(label, source, expected);
            }
        };
    }

    golden_case!(golden_01_seven_hashes_not_heading, 0);
    golden_case!(golden_02_four_space_indented_fence, 1);
    golden_case!(golden_03_regmap_block_pair, 2);
    golden_case!(golden_04_double_bang_single_image, 3);
    golden_case!(golden_05_pure_crlf, 4);
    golden_case!(golden_06_empty_source, 5);
    golden_case!(golden_07_single_newline_only, 6);
    golden_case!(golden_08_unicode_emoji_astral, 7);
    golden_case!(golden_09_unclosed_fence, 8);
    golden_case!(golden_10_five_hash_five_lines, 9);
    golden_case!(golden_11_image_at_line_end, 10);
    golden_case!(golden_12_bom_prefix, 11);
    golden_case!(golden_13_fence_floor_two_blocks, 12);
    golden_case!(golden_14_crlf_heading_and_regmap, 13);
    golden_case!(golden_15_unicode_space_before_regmap, 14);
    golden_case!(golden_16_hash_without_space, 15);

    /* R-2 前置：黄金样本数量与标签唯一性（≤12 份直接判失败）。 */
    #[test]
    fn golden_samples_are_at_least_twelve_and_labels_unique() {
        assert!(
            GOLDEN_SAMPLES.len() >= 12,
            "黄金样本必须 ≥ 12 份，当前 {}",
            GOLDEN_SAMPLES.len()
        );
        for (index, (label, _, _)) in GOLDEN_SAMPLES.iter().enumerate() {
            assert!(!label.is_empty(), "第 {index} 份黄金样本缺 label");
            assert!(
                !GOLDEN_SAMPLES[..index].iter().any(|(seen, _, _)| seen == label),
                "黄金样本 label 重复: {label}"
            );
        }
    }

    /* R-3③：Node 独立口径与 1.41.0 真实文档基线一致——先用它钉住的两份真文档反证参考实现没写错。 */
    #[test]
    fn golden_wraps_existing_stats_baseline() {
        let register_doc = fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/example/寄存器体系测试.md"),
        )
        .expect("缺少示例文档 docs/example/寄存器体系测试.md");
        assert_eq!(
            stats_tuple(&scan_source_stats_reference(&register_doc)),
            (973, 25796, 6, 6, 0, 3),
            "参考实现的真文档基线被改动（1.41.0 实测值）"
        );
        let large = example_large_doc();
        assert_eq!(
            stats_tuple(&scan_source_stats_reference(&large)),
            (5883, 188374, 292, 0, 99, 0),
            "参考实现的大文档基线被改动（1.41.0 实测值）"
        );
    }

    /* R-3：真实文档上字节版与参考实现逐字段一致（188 KB 一份 + 24 K 字符一份）。 */
    #[test]
    fn scan_source_stats_bytes_matches_reference_on_real_documents() {
        let register_doc = fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/example/寄存器体系测试.md"),
        )
        .expect("缺少示例文档 docs/example/寄存器体系测试.md");
        for (label, source) in [
            ("docs/example/寄存器体系测试.md", register_doc.as_str()),
            ("docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md", example_large_doc().as_str()),
        ] {
            let expected = stats_tuple(&scan_source_stats_reference(source));
            assert_eq!(
                stats_tuple(&scan_source_stats_bytes(source.as_bytes())),
                expected,
                "{label}: 字节版与参考实现不一致"
            );
            assert_eq!(
                stats_tuple(&scan_source_stats(source)),
                expected,
                "{label}: 薄封装与参考实现不一致"
            );
        }
    }

    /* R-1.42.0-002：真实大文档上六个字节标量只走 1 遍、chars 只走第二遍（探针实测 1/1）。 */
    #[test]
    fn scan_source_stats_single_byte_pass_on_real_large_doc() {
        let src = example_large_doc();
        assert!(src.len() >= 330_000, "示例文档规模变了：{} 字节", src.len());
        reset_scan_passes();
        let stats = scan_source_stats(&src);
        assert_eq!(
            scan_passes(),
            (1, 1),
            "字节标量应只扫 1 遍、chars 只扫第二遍"
        );
        assert_eq!(
            stats_tuple(&stats),
            stats_tuple(&scan_source_stats_reference(&src)),
            "六字段与 1.41.0 参考实现不一致"
        );
    }

    /* R-1/R-2：确定性伪随机源（只由 Markdown 语法碎片拼成）上做等价性对拍，互补黄金样本的盲区。 */
    #[test]
    fn scan_source_stats_bytes_matches_reference_on_pseudo_random_sources() {
        const TOKENS: [&str; 19] = [
            "#", "##", "######", "#######", " ", "\t", "\u{3000}", "\n", "\r\n", "\r", "~", "~~~",
            "```", "!", "![", "!![", "中", "😀", "regmap",
        ];
        let mut state = 0x9e37_79b9_7f4a_7c15u64;
        let mut next = || {
            // xorshift64*：固定种子，可复现，不引入 rand 依赖。
            state ^= state >> 12;
            state ^= state << 25;
            state ^= state >> 27;
            state.wrapping_mul(0x2545_f491_4f6c_dd1d)
        };
        for round in 0..400 {
            let mut source = String::new();
            let token_count = (next() % 48) as usize;
            for _ in 0..token_count {
                source.push_str(TOKENS[(next() % TOKENS.len() as u64) as usize]);
            }
            assert_eq!(
                stats_tuple(&scan_source_stats_bytes(source.as_bytes())),
                stats_tuple(&scan_source_stats_reference(&source)),
                "第 {round} 轮伪随机源不等价: {source:?}"
            );
        }
    }

    /* 契约边界：非 UTF-8 字节不 panic；真实调用链只喂合法 UTF-8，这里只钉「不崩」。 */
    #[test]
    fn scan_source_stats_bytes_tolerates_invalid_utf8() {
        let bytes = [0xffu8, 0xfe, b'\n', b'#', b' ', 0x80];
        let stats = scan_source_stats_bytes(&bytes);
        assert_eq!(stats.lines, 2, "换行计数与编码无关");
        assert_eq!(stats.headings, 1, "标题只看行首字节");
        assert_eq!(stats.method, SOURCE_STATS_METHOD);
    }

    /* R-4：源文件 > 16 MB → 视同「读不到」（无 sourceStats 键、sha256: null、不 panic）。 */
    #[test]
    fn manifest_omits_source_stats_for_oversized_source() {
        let dir = temp_dir("manifest-oversize");
        let doc = dir.join("huge.md");
        let handle = fs::File::create(&doc).unwrap();
        handle.set_len(MAX_DOC_BYTES + 1).unwrap();
        drop(handle);
        assert!(fs::metadata(&doc).unwrap().len() > MAX_DOC_BYTES);

        let html = "<!doctype html><title>huge</title>";
        let raw = export_manifest_json(&doc, html.as_bytes(), &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        assert!(
            value.get("sourceStats").is_none(),
            "超限源文件不得写 sourceStats: {raw}"
        );
        assert!(
            !raw.contains("\"lines\""),
            "超限源文件不得伪造 lines: {raw}"
        );
        assert!(
            value["source"]["sha256"].is_null(),
            "超限源文件不得伪造 sha256: {raw}"
        );
        assert_eq!(
            value["source"]["bytes"], 0,
            "超限源文件不整块读入，沿用「读不到」的 bytes 口径"
        );
        assert_eq!(value["source"]["path"], "huge.md");
        assert_eq!(value["html"]["bytes"], html.len() as u64, "HTML 一侧不受影响");
        let _ = fs::remove_dir_all(&dir);
    }

    /* 1.46.0 D.2-R：manifest.validation 摘要——与前端 sf-validation/1 同口径的顶层围栏扫描。 */
    #[test]
    fn validation_summary_counts_statuses() {
        // 3 条有效记录：exitCode 0（故意写 status:"failed" → 仍记 passed）、exitCode 2 → failed、
        // 缺 exitCode（故意写 status:"passed" → 仍记 unverified）；另加坏 JSON 与错 schema 各 1 条（不计数）。
        let source = r#"### 2026-12-23 01:00 · PowerShell

```text
out A
```

```sf-validation
{"schema":"sf-validation/1","timestamp":"2026-12-23 01:00","label":"PowerShell","shell":"powershell","lines":1,"tool":null,"toolVersion":null,"exitCode":0,"durationMs":null,"status":"failed"}
```

### 2026-12-23 03:00 · Bash

```text
out B
```

```sf-validation
{"schema":"sf-validation/1","timestamp":"2026-12-23 03:00","exitCode":2}
```

### 2026-12-23 02:00 · SSH

```text
out C
```

```sf-validation
{"schema":"sf-validation/1","timestamp":"2026-12-23 02:00","status":"passed"}
```

```sf-validation
not json
```

```sf-validation
{"schema":"sf-validation/2","timestamp":"2026-12-23 09:00","exitCode":0}
```
"#;
        let summary = scan_validation_summary(source);
        assert_eq!(summary.records, 3, "仅 3 条合法 sf-validation/1 记录计数");
        assert_eq!(summary.passed, 1, "exitCode:0 带 status:\"failed\" 仍按 passed 计");
        assert_eq!(summary.failed, 1);
        assert_eq!(summary.unverified, 1, "缺 exitCode 带 status:\"passed\" 仍按 unverified 计");
        assert_eq!(summary.latest.as_deref(), Some("2026-12-23 03:00"));
    }

    #[test]
    fn validation_summary_ignores_nested_and_legacy() {
        // 嵌套：4 反引号 text 围栏内的 3 反引号 sf-validation 不是顶层围栏 → 不计数。
        let nested = "````text\n```sf-validation\n{\"schema\":\"sf-validation/1\",\"timestamp\":\"2026-12-23 01:00\",\"exitCode\":0}\n```\n````\n";
        assert_eq!(
            scan_validation_summary(nested).records,
            0,
            "嵌套在 text 围栏内的 sf-validation 不得计数"
        );

        // 旧式纯 text 记录（仅 ### 标题 + text 围栏，无 sf-validation 围栏）不计数。
        let legacy = "### 2026-12-23 02:00 · PowerShell\n\n```text\nout\n```\n";
        let summary = scan_validation_summary(legacy);
        assert_eq!(summary.records, 0);
        assert_eq!(summary.passed, 0);
        assert_eq!(summary.failed, 0);
        assert_eq!(summary.unverified, 0);
        assert!(summary.latest.is_none());

        // 空围栏 / 坏 JSON / 错 schema / 旧式纯 text → records==0；manifest 里没有 `"validation"` 键。
        let ignored = format!(
            "{legacy}\n```sf-validation\n```\n\n```sf-validation\nnot json\n```\n\n```sf-validation\n{{\"schema\":\"other/1\",\"exitCode\":0}}\n```\n"
        );
        let dir = temp_dir("manifest-validation-ignored");
        let doc = dir.join("ignored.md");
        fs::write(&doc, &ignored).unwrap();
        let raw = export_manifest_json(&doc, b"<html></html>", &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        assert!(
            value.get("validation").is_none(),
            "records==0 时 manifest 不得写 validation: {raw}"
        );
        assert!(
            !raw.contains("\"validation\""),
            "records==0 时 pretty JSON 里不得出现 \"validation\" 键: {raw}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validation_summary_in_manifest_json() {
        let dir = temp_dir("manifest-validation");
        let doc = dir.join("with-validation.md");
        let source = r#"### 2026-12-23 01:00 · PowerShell

```text
passed output
```

```sf-validation
{"schema":"sf-validation/1","timestamp":"2026-12-23 01:00","label":"PowerShell","shell":"powershell","lines":1,"tool":null,"toolVersion":null,"exitCode":0,"durationMs":null,"status":"passed"}
```

### 2026-12-23 02:00 · PowerShell

```text
failed output
```

```sf-validation
{"schema":"sf-validation/1","timestamp":"2026-12-23 02:00","label":"PowerShell","shell":"powershell","lines":1,"tool":null,"toolVersion":null,"exitCode":2,"durationMs":null,"status":"failed"}
```
"#;
        fs::write(&doc, source).unwrap();
        let html = "<!doctype html><title>validation</title>";
        let raw = export_manifest_json(&doc, html.as_bytes(), &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        let validation = value
            .get("validation")
            .unwrap_or_else(|| panic!("manifest 缺 validation: {raw}"));
        assert_eq!(validation["records"], 2);
        assert_eq!(validation["passed"], 1);
        assert_eq!(validation["failed"], 1);
        assert_eq!(validation["unverified"], 0);
        assert_eq!(validation["latest"], "2026-12-23 02:00");
        let object = validation.as_object().expect("validation 应为 JSON 对象");
        assert_eq!(object.len(), 5, "validation 只含 5 个键: {raw}");
        for key in ["records", "passed", "failed", "unverified", "latest"] {
            assert!(object.contains_key(key), "validation 缺键 {key}: {raw}");
        }
        // 既有段不受影响：sourceStats 照旧按磁盘源计算。
        assert!(value.get("sourceStats").is_some(), "validation 不得挤掉 sourceStats: {raw}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validation_summary_omits_when_unreadable() {
        let dir = temp_dir("manifest-validation-missing");

        // 非法 UTF-8：无 validation、无 sourceStats，不 panic；
        // 既有口径不变（R-4）：字节读得到就照算 source.sha256（与 sourceStats 的 UTF-8 门槛互不影响）。
        let bad_bytes = [0xffu8, 0xfe, 0x00, 0x80];
        let bad = dir.join("bad-utf8.md");
        fs::write(&bad, bad_bytes).unwrap();
        let raw = export_manifest_json(&bad, b"<html></html>", &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        assert!(value.get("validation").is_none(), "非法 UTF-8 不得写 validation: {raw}");
        assert!(value.get("sourceStats").is_none(), "非法 UTF-8 不得写 sourceStats: {raw}");
        let expected_bad_hash = sha256_hex(&bad_bytes);
        assert_eq!(
            value["source"]["sha256"].as_str(),
            Some(expected_bad_hash.as_str()),
            "非法 UTF-8 的 source.sha256 沿用既有字节口径: {raw}"
        );

        // 空文件：records==0 → 无 validation；空串是合法 UTF-8，sourceStats 仍在。
        let empty_doc = dir.join("empty.md");
        fs::write(&empty_doc, "").unwrap();
        let raw = export_manifest_json(&empty_doc, b"<html></html>", &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        assert!(value.get("validation").is_none(), "空文件不得写 validation: {raw}");
        assert!(value.get("sourceStats").is_some(), "空文件仍应保留 sourceStats: {raw}");

        // 源文件不存在（读不到）：无 validation、无 sourceStats、sha256 为 null，不 panic。
        let missing = dir.join("missing.md");
        let raw = export_manifest_json(&missing, b"<html></html>", &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        assert!(value.get("validation").is_none(), "源缺失不得写 validation: {raw}");
        assert!(value.get("sourceStats").is_none(), "源缺失不得写 sourceStats: {raw}");
        assert!(value["source"]["sha256"].is_null(), "源缺失不得伪造 sha256: {raw}");

        // 超 16 MB：稀疏文件只设长度；与 sourceStats 同口径整段省略。
        let huge = dir.join("huge-validation.md");
        let handle = fs::File::create(&huge).unwrap();
        handle.set_len(MAX_DOC_BYTES + 1).unwrap();
        drop(handle);
        let raw = export_manifest_json(&huge, b"<html></html>", &dir);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        assert!(value.get("validation").is_none(), "超限源文件不得写 validation: {raw}");
        assert!(value.get("sourceStats").is_none(), "超限源文件不得写 sourceStats: {raw}");
        assert!(value["source"]["sha256"].is_null(), "超限源文件不得伪造 sha256: {raw}");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validation_summary_keeps_null_latest_without_timestamp() {
        let source = "```sf-validation\n{\"schema\":\"sf-validation/1\",\"exitCode\":0}\n```\n";
        let summary = scan_validation_summary(source);
        assert_eq!(summary.records, 1);
        assert_eq!(summary.passed, 1);
        assert!(summary.latest.is_none());
        let value = serde_json::to_value(&summary).expect("ValidationSummary 应可序列化");
        assert_eq!(value["records"], 1);
        assert!(value.get("latest").is_some(), "latest 键必须保留");
        assert!(value["latest"].is_null(), "无合法时间戳时 latest 为 null");

        // 缩进 ≤3 空格与 `~` 围栏都计入（负整数 exitCode → failed）；4 空格缩进不算围栏。
        let indented =
            "   ~~~sf-validation\n   {\"schema\":\"sf-validation/1\",\"exitCode\":-1}\n   ~~~\n";
        let summary = scan_validation_summary(indented);
        assert_eq!(summary.records, 1);
        assert_eq!(summary.failed, 1);
        let not_fence =
            "    ```sf-validation\n{\"schema\":\"sf-validation/1\",\"exitCode\":0}\n    ```\n";
        assert_eq!(scan_validation_summary(not_fence).records, 0);

        // 非整数 exitCode（字符串 / 浮点）→ unverified；CRLF 行尾同样识别。
        let source = "```sf-validation\r\n{\"schema\":\"sf-validation/1\",\"exitCode\":\"0\"}\r\n```\r\n\r\n```sf-validation\r\n{\"schema\":\"sf-validation/1\",\"exitCode\":1.0}\r\n```\r\n";
        let summary = scan_validation_summary(source);
        assert_eq!(summary.records, 2);
        assert_eq!(summary.passed, 0);
        assert_eq!(summary.failed, 0);
        assert_eq!(summary.unverified, 2);
    }

    #[test]
    fn git_head_info_reads_loose_and_packed_refs() {
        let dir = temp_dir("githead");
        let git_dir = dir.join(".git");
        fs::create_dir_all(git_dir.join("refs").join("heads")).unwrap();
        let commit = "0123456789abcdef0123456789abcdef01234567";
        fs::write(git_dir.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(
            git_dir.join("refs").join("heads").join("main"),
            format!("{commit}\n"),
        )
        .unwrap();
        assert_eq!(
            git_head_info(&dir),
            (Some(commit.to_string()), Some("main".to_string()))
        );

        // git gc 之后松散引用进 packed-refs，仍要读得出提交号
        fs::remove_file(git_dir.join("refs").join("heads").join("main")).unwrap();
        fs::write(
            git_dir.join("packed-refs"),
            format!("# pack-refs with: peeled fully-peeled sorted\n{commit} refs/heads/main\n"),
        )
        .unwrap();
        assert_eq!(
            git_head_info(&dir),
            (Some(commit.to_string()), Some("main".to_string()))
        );

        // 游离 HEAD：直接是提交号，没有分支名
        fs::write(git_dir.join("HEAD"), format!("{commit}\n")).unwrap();
        assert_eq!(git_head_info(&dir), (Some(commit.to_string()), None));

        // HEAD 解析不了：两字段都给 null，不 panic
        fs::write(git_dir.join("HEAD"), "not-a-ref\n").unwrap();
        assert_eq!(git_head_info(&dir), (None, None));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn git_head_info_resolves_linked_worktree_refs() {
        let dir = temp_dir("githead-worktree");
        let c1 = "1111111111111111111111111111111111111111";
        let c2 = "2222222222222222222222222222222222222222";
        let c3 = "3333333333333333333333333333333333333333";
        // 主仓：HEAD 指向 refs/heads/main；worktree 私有 gitdir 指向 common dir（../..）。
        let main_git = dir.join("main").join(".git");
        let wt_git = main_git.join("worktrees").join("linked");
        fs::create_dir_all(main_git.join("refs").join("heads").join("feat")).unwrap();
        fs::create_dir_all(&wt_git).unwrap();
        fs::write(main_git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(
            main_git.join("refs").join("heads").join("main"),
            format!("{c1}\n"),
        )
        .unwrap();
        fs::write(wt_git.join("HEAD"), "ref: refs/heads/feat/x\n").unwrap();
        fs::write(wt_git.join("commondir"), "../..\n").unwrap();
        fs::write(
            main_git.join("refs").join("heads").join("feat").join("x"),
            format!("{c2}\n"),
        )
        .unwrap();
        let linked = dir.join("linked");
        fs::create_dir_all(&linked).unwrap();
        fs::write(
            linked.join(".git"),
            format!("gitdir: {}\n", wt_git.display()),
        )
        .unwrap();

        // 松散引用在 common dir：worktree 的 HEAD ref 解析到主仓 refs/heads/feat/x
        assert_eq!(
            git_head_info(&linked),
            (Some(c2.to_string()), Some("feat/x".to_string()))
        );

        // 松散引用被 git gc 进 common dir 的 packed-refs 后仍能解析
        fs::remove_file(main_git.join("refs").join("heads").join("feat").join("x")).unwrap();
        fs::write(
            main_git.join("packed-refs"),
            format!("# pack-refs with: peeled fully-peeled sorted\n{c2} refs/heads/feat/x\n"),
        )
        .unwrap();
        assert_eq!(
            git_head_info(&linked),
            (Some(c2.to_string()), Some("feat/x".to_string()))
        );

        // 游离 HEAD：worktree 私有 HEAD 直接是提交号，没有分支名
        fs::write(wt_git.join("HEAD"), format!("{c3}\n")).unwrap();
        assert_eq!(git_head_info(&linked), (Some(c3.to_string()), None));
        let _ = fs::remove_dir_all(&dir);
    }

    /// 仓库树之外的独立临时目录（非 git）：优先 `%TEMP%\<tag>-<ts>`；测试进程为 Low 完整性时
    /// `%TEMP%` 根不可写（错误 5），退回 `%TEMP%\Low\<tag>-<ts>`（Windows 给低完整性进程准备的
    /// 可写目录）；两者都不可写时返回未创建的路径（find_git_dir 对不存在的目录同样逐级查 `.git`）。
    fn non_git_temp_dir(tag: &str) -> PathBuf {
        let candidates = [
            std::env::temp_dir().join(format!("{tag}-{}", timestamp_ms())),
            std::env::temp_dir()
                .join("Low")
                .join(format!("{tag}-{}", timestamp_ms())),
        ];
        for candidate in candidates {
            if fs::create_dir_all(&candidate).is_ok() && candidate.is_dir() {
                return candidate;
            }
        }
        std::env::temp_dir().join(format!("{tag}-{}", timestamp_ms()))
    }

    #[test]
    fn git_head_info_linked_worktree_without_commondir_falls_back() {
        let dir = temp_dir("githead-fallback");
        let c1 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        // 夹具 A：无 commondir 的普通 .git 目录 → 读本地松散引用
        let plain = dir.join("plain");
        let plain_git = plain.join(".git");
        fs::create_dir_all(plain_git.join("refs").join("heads")).unwrap();
        fs::write(plain_git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(
            plain_git.join("refs").join("heads").join("main"),
            format!("{c1}\n"),
        )
        .unwrap();
        assert_eq!(
            git_head_info(&plain),
            (Some(c1.to_string()), Some("main".to_string()))
        );

        // 夹具 B：worktree gitdir 无 commondir、无本地 refs → (None, Some("main"))，不 panic
        let b_git = dir.join("b").join(".git").join("worktrees").join("linked");
        fs::create_dir_all(&b_git).unwrap();
        fs::write(b_git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        let b_work = dir.join("linked-b");
        fs::create_dir_all(&b_work).unwrap();
        fs::write(
            b_work.join(".git"),
            format!("gitdir: {}\n", b_git.display()),
        )
        .unwrap();
        assert_eq!(
            git_head_info(&b_work),
            (None, Some("main".to_string()))
        );

        // 夹具 C：commondir 为空白内容 → 回退本地 refs
        let c_git = dir.join("c").join(".git").join("worktrees").join("blank");
        fs::create_dir_all(c_git.join("refs").join("heads")).unwrap();
        fs::write(c_git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(c_git.join("commondir"), "  \n\t\n").unwrap();
        fs::write(
            c_git.join("refs").join("heads").join("main"),
            format!("{c1}\n"),
        )
        .unwrap();
        let c_work = dir.join("linked-c");
        fs::create_dir_all(&c_work).unwrap();
        fs::write(
            c_work.join(".git"),
            format!("gitdir: {}\n", c_git.display()),
        )
        .unwrap();
        assert_eq!(
            git_head_info(&c_work),
            (Some(c1.to_string()), Some("main".to_string()))
        );

        // 夹具 D：commondir 指向不存在的目录 → 不 panic，(None, Some("main"))
        let d_git = dir.join("d").join(".git").join("worktrees").join("missing");
        fs::create_dir_all(&d_git).unwrap();
        fs::write(d_git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(d_git.join("commondir"), "../does-not-exist\n").unwrap();
        let d_work = dir.join("linked-d");
        fs::create_dir_all(&d_work).unwrap();
        fs::write(
            d_work.join(".git"),
            format!("gitdir: {}\n", d_git.display()),
        )
        .unwrap();
        assert_eq!(
            git_head_info(&d_work),
            (None, Some("main".to_string()))
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_manifest_reads_git_commit_from_linked_worktree() {
        let dir = temp_dir("manifest-worktree");
        let c1 = "1111111111111111111111111111111111111111";
        let c2 = "2222222222222222222222222222222222222222";
        // 与 R-1 同构的 linked worktree 夹具
        let main_git = dir.join("main").join(".git");
        let wt_git = main_git.join("worktrees").join("linked");
        fs::create_dir_all(main_git.join("refs").join("heads").join("feat")).unwrap();
        fs::create_dir_all(&wt_git).unwrap();
        fs::write(main_git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(
            main_git.join("refs").join("heads").join("main"),
            format!("{c1}\n"),
        )
        .unwrap();
        fs::write(wt_git.join("HEAD"), "ref: refs/heads/feat/x\n").unwrap();
        fs::write(wt_git.join("commondir"), "../..\n").unwrap();
        fs::write(
            main_git.join("refs").join("heads").join("feat").join("x"),
            format!("{c2}\n"),
        )
        .unwrap();
        let linked = dir.join("linked");
        fs::create_dir_all(&linked).unwrap();
        fs::write(
            linked.join(".git"),
            format!("gitdir: {}\n", wt_git.display()),
        )
        .unwrap();
        let doc = linked.join("doc.md");
        fs::write(&doc, "# 文档\n").unwrap();

        let raw = export_manifest_json(&doc, b"<html>", &linked);
        let value: Value = serde_json::from_str(&raw).expect("manifest 应为合法 JSON");
        assert_eq!(value["git"]["commit"], c2, "linked worktree 提交号: {raw}");
        assert_eq!(value["git"]["branch"], "feat/x", "linked worktree 分支名: {raw}");

        // 非 git 目录（仓库树之外的独立临时目录）：两字段 null，不 panic
        let outside = non_git_temp_dir("sf-desk-manifest-nogit");
        let plain_doc = outside.join("plain.md");
        let _ = fs::write(&plain_doc, "# 非 git\n");
        let raw_plain = export_manifest_json(&plain_doc, b"<html>", &outside);
        let plain: Value = serde_json::from_str(&raw_plain).expect("manifest 应为合法 JSON");
        assert!(
            plain["git"]["commit"].is_null(),
            "非 git 目录 commit 应为 null: {raw_plain}"
        );
        assert!(
            plain["git"]["branch"].is_null(),
            "非 git 目录 branch 应为 null: {raw_plain}"
        );
        let _ = fs::remove_dir_all(&outside);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_text_atomic_replaces_content() {
        let dir = temp_dir("write");
        let file = dir.join("notes.md");
        fs::write(&file, "old").unwrap();
        write_text_atomic(&file, "# new content").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "# new content");
        assert!(!dir.join("notes.md.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_image_asset_creates_assets_folder() {
        let dir = temp_dir("asset");
        let doc = dir.join("readme.md");
        fs::write(&doc, "# hi").unwrap();
        let rel = save_image_asset(&doc, "clip.PNG", b"fake-png").unwrap();
        assert!(rel.starts_with("assets/image-"));
        assert!(rel.ends_with(".png"));
        assert_eq!(fs::read(dir.join(&rel)).unwrap(), b"fake-png");
        let second = save_image_asset(&doc, "clip.png", b"second").unwrap();
        assert_ne!(rel, second);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_unknown_image_extension() {
        let dir = temp_dir("bad");
        let doc = dir.join("readme.md");
        fs::write(&doc, "# hi").unwrap();
        assert!(save_image_asset(&doc, "evil.exe", b"x").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn regmap_workbook_generates_zip_payload() {
        let data = r#"{
            "groups": [
                {
                    "name": "SPI",
                    "tables": [{
                        "name": "SPI 寄存器表",
                        "registers": [{
                            "name": "CTRL",
                            "offset": "0x00",
                            "width": 32,
                            "access": "RW",
                            "reset": "0x0",
                            "description": "控制寄存器",
                            "fields": [{
                                "bits": "7:0",
                                "name": "EN",
                                "access": "RW",
                                "reset": "0",
                                "description": "使能"
                            }]
                        }]
                    }]
                },
                { "name": "STATUS", "tables": [] }
            ]
        }"#;
        let bytes = regmap_workbook_bytes(data).expect("generate workbook");
        assert!(bytes.len() > 1000);
        assert_eq!(&bytes[0..2], b"PK");
        let archive = String::from_utf8_lossy(&bytes);
        assert!(archive.contains("xl/worksheets/sheet1.xml"));
        assert!(archive.contains("xl/worksheets/sheet2.xml"));
        assert!(regmap_workbook_bytes(r#"{"groups":[]}"#).is_err());
    }

    // 夹具来源：docs/example/寄存器体系测试.md 的三个 ~~~regmap 数据块
    // （3 组 / 5 表 / 23 寄存器 / 72 位域，组 base = 0x4000_0000 / 0x4000_0100 / 0x4000_0200，
    //  组 size = 0x000-0x03F / 0x000-0x03F / 0x000-0x07F）。抽取时只剥离了 `id` 与
    // `description` 两个键（D4 的验收不涉及这两列），其余字段逐字保留。
    const REGMAP_EXAMPLE_FIXTURE: &str = r#"{ "groups": [
{"name":"SPI 控制与状态","base":"0x4000_0000","size":"0x000-0x03F","width":32,"tables":[{"name":"SPI 控制寄存器","base":"0x4000_0000","registers":[{"name":"CTRL","offset":"0x00","range":"0x00-0x03","width":32,"access":"RW","reset":"0x0000_0000","fields":[{"bits":"31","width":1,"name":"LOOPBACK","access":"RW","reset":"0"},{"bits":"30","width":1,"name":"CS_POL","access":"RW","reset":"0"},{"bits":"29","width":1,"name":"CPHA","access":"RW","reset":"0"},{"bits":"28:21","width":8,"name":"RSVD","access":"RO","reset":"0"},{"bits":"20","width":1,"name":"CPOL","access":"RW","reset":"0"},{"bits":"19:12","width":8,"name":"MODE","access":"RW","reset":"0x00"},{"bits":"11:8","width":4,"name":"PRESCALE","access":"RW","reset":"0x0"},{"bits":"7","width":1,"name":"INT_EN","access":"RW","reset":"0"},{"bits":"6","width":1,"name":"TX_EN","access":"RW","reset":"0"},{"bits":"5","width":1,"name":"RX_EN","access":"RW","reset":"0"},{"bits":"4","width":1,"name":"DMA_EN","access":"RW","reset":"0"},{"bits":"3","width":1,"name":"LSB_FIRST","access":"RW","reset":"0"},{"bits":"2:1","width":2,"name":"WORD_WIDTH","access":"RW","reset":"0"},{"bits":"0","width":1,"name":"EN","access":"RW","reset":"0"}]},{"name":"STATUS","offset":"0x04","range":"","width":32,"access":"RO","reset":"0x0000_0001","fields":[{"bits":"31:8","width":24,"name":"RSVD","access":"RO","reset":"0"},{"bits":"7","width":1,"name":"TX_FULL","access":"RO","reset":"0"},{"bits":"6","width":1,"name":"TX_EMPTY","access":"RO","reset":"1"},{"bits":"5","width":1,"name":"RX_FULL","access":"RO","reset":"0"},{"bits":"4","width":1,"name":"RX_EMPTY","access":"RO","reset":"1"},{"bits":"3","width":1,"name":"OVERRUN","access":"RO","reset":"0"},{"bits":"2","width":1,"name":"BUSY","access":"RO","reset":"0"},{"bits":"1","width":1,"name":"ERR","access":"RO","reset":"0"},{"bits":"0","width":1,"name":"READY","access":"RO","reset":"1"}]},{"name":"INT_EN","offset":"0x08","range":"","width":32,"access":"RW","reset":"0x0000_0000","fields":[{"bits":"31:4","width":28,"name":"RSVD","access":"RO","reset":"0"},{"bits":"3","width":1,"name":"OVR_EN","access":"RW","reset":"0"},{"bits":"2","width":1,"name":"ERR_EN","access":"RW","reset":"0"},{"bits":"1","width":1,"name":"RX_EN","access":"RW","reset":"0"},{"bits":"0","width":1,"name":"TX_EN","access":"RW","reset":"0"}]},{"name":"INT_STAT","offset":"0x0C","range":"","width":32,"access":"W1C","reset":"0x0000_0000","fields":[{"bits":"31:4","width":28,"name":"RSVD","access":"RO","reset":"0"},{"bits":"3","width":1,"name":"OVR","access":"W1C","reset":"0"},{"bits":"2","width":1,"name":"ERR","access":"W1C","reset":"0"},{"bits":"1","width":1,"name":"RX","access":"W1C","reset":"0"},{"bits":"0","width":1,"name":"TX","access":"W1C","reset":"0"}]}]},{"name":"SPI FIFO","base":"0x4000_0010","registers":[{"name":"TX_FIFO","offset":"0x10","range":"0x10-0x13","width":32,"access":"WO","reset":"—","fields":[{"bits":"31:0","width":32,"name":"DATA","access":"WO","reset":"—"}]},{"name":"RX_FIFO","offset":"0x14","range":"0x14-0x17","width":32,"access":"RO","reset":"—","fields":[{"bits":"31:0","width":32,"name":"DATA","access":"RO","reset":"—"}]},{"name":"FIFO_LEVEL","offset":"0x18","range":"","width":32,"access":"RO","reset":"0x0000_0000","fields":[{"bits":"31:16","width":16,"name":"RSVD","access":"RO","reset":"0"},{"bits":"15:8","width":8,"name":"TX_LVL","access":"RO","reset":"0"},{"bits":"7:0","width":8,"name":"RX_LVL","access":"RO","reset":"0"}]},{"name":"FIFO_CTRL","offset":"0x1C","range":"","width":32,"access":"RW","reset":"0x0000_0000","fields":[{"bits":"31:6","width":26,"name":"RSVD","access":"RO","reset":"0"},{"bits":"5","width":1,"name":"TX_FLUSH","access":"RW","reset":"0"},{"bits":"4","width":1,"name":"RX_FLUSH","access":"RW","reset":"0"},{"bits":"3:2","width":2,"name":"TX_THRESH","access":"RW","reset":"0"},{"bits":"1:0","width":2,"name":"RX_THRESH","access":"RW","reset":"0"}]}]}]},
{"name":"SPI 时钟与片选","base":"0x4000_0100","size":"0x000-0x03F","width":32,"tables":[{"name":"片选时序","base":"0x4000_0104","registers":[{"name":"CS_SETUP","offset":"0x04","range":"","width":8,"access":"RW","reset":"0x01","fields":[{"bits":"7:0","width":8,"name":"SETUP","access":"RW","reset":"0x01"}]},{"name":"CS_HOLD","offset":"0x05","range":"","width":8,"access":"RW","reset":"0x01","fields":[{"bits":"7:0","width":8,"name":"HOLD","access":"RW","reset":"0x01"}]},{"name":"CS_IDLE","offset":"0x06","range":"0x06-0x07","width":16,"access":"RW","reset":"0x0002","fields":[{"bits":"15:0","width":16,"name":"IDLE","access":"RW","reset":"0x0002"}]},{"name":"CS_MASK","offset":"0x08","range":"","width":8,"access":"RW","reset":"0xFF","fields":[{"bits":"7:0","width":8,"name":"MASK","access":"RW","reset":"0xFF"}]}]},{"name":"时钟配置","base":"0x4000_0100","registers":[{"name":"CLK_DIV","offset":"0x00","range":"0x00-0x01","width":16,"access":"RW","reset":"0x0000","fields":[{"bits":"15:12","width":4,"name":"RSVD","access":"RO","reset":"0"},{"bits":"11:0","width":12,"name":"DIV","access":"RW","reset":"0x000"}]},{"name":"CLK_DLY","offset":"0x02","range":"","width":8,"access":"RW","reset":"0x00","fields":[{"bits":"7:0","width":8,"name":"DLY","access":"RW","reset":"0x00"}]},{"name":"CLK_EN","offset":"0x03","range":"","width":8,"access":"RW","reset":"0x00","fields":[{"bits":"7:1","width":7,"name":"RSVD","access":"RO","reset":"0"},{"bits":"0","width":1,"name":"EN","access":"RW","reset":"0"}]}]}]},
{"name":"SPI DMA 与时间戳","base":"0x4000_0200","size":"0x000-0x07F","width":32,"tables":[{"name":"DMA 配置","base":"0x4000_0200","registers":[{"name":"DMA_SRC","offset":"0x00","range":"0x00-0x03","width":32,"access":"RW","reset":"0x0000_0000","fields":[{"bits":"31:2","width":30,"name":"ADDR","access":"RW","reset":"0"},{"bits":"1:0","width":2,"name":"RSVD","access":"RO","reset":"0"}]},{"name":"DMA_DST","offset":"0x04","range":"0x04-0x07","width":32,"access":"RW","reset":"0x0000_0000","fields":[{"bits":"31:2","width":30,"name":"ADDR","access":"RW","reset":"0"},{"bits":"1:0","width":2,"name":"RSVD","access":"RO","reset":"0"}]},{"name":"DMA_LEN","offset":"0x08","range":"0x08-0x09","width":16,"access":"RW","reset":"0x0000","fields":[{"bits":"15:0","width":16,"name":"LEN","access":"RW","reset":"0"}]},{"name":"DMA_CTRL","offset":"0x0A","range":"","width":8,"access":"RW","reset":"0x00","fields":[{"bits":"7:5","width":3,"name":"RSVD","access":"RO","reset":"0"},{"bits":"4","width":1,"name":"IRQ_EN","access":"RW","reset":"0"},{"bits":"3:2","width":2,"name":"BURST","access":"RW","reset":"0"},{"bits":"1","width":1,"name":"DIR","access":"RW","reset":"0"},{"bits":"0","width":1,"name":"START","access":"RW","reset":"0"}]},{"name":"DMA_STAT","offset":"0x0B","range":"","width":8,"access":"RO","reset":"0x00","fields":[{"bits":"7:3","width":5,"name":"RSVD","access":"RO","reset":"0"},{"bits":"2","width":1,"name":"ERROR","access":"RO","reset":"0"},{"bits":"1","width":1,"name":"DONE","access":"RO","reset":"0"},{"bits":"0","width":1,"name":"BUSY","access":"RO","reset":"0"}]},{"name":"TIMESTAMP","offset":"0x10","range":"0x10-0x17","width":64,"access":"RO","reset":"0x0000_0000_0000_0000","fields":[{"bits":"63:0","width":64,"name":"TS","access":"RO","reset":"0"}]},{"name":"DMA_DESC","offset":"0x20","range":"0x20-0x2F","width":128,"access":"RW","reset":"0x0","fields":[{"bits":"127:96","width":32,"name":"DESC_TAG","access":"RW","reset":"0"},{"bits":"95:64","width":32,"name":"DESC_LEN","access":"RW","reset":"0"},{"bits":"63:32","width":32,"name":"DESC_ADDR","access":"RW","reset":"0"},{"bits":"31:0","width":32,"name":"DESC_CTRL","access":"RW","reset":"0"}]},{"name":"RESERVED","offset":"0x18","range":"0x18-0x1F","width":64,"access":"RO","reset":"0x0000_0000_0000_0000","fields":[{"bits":"63:0","width":64,"name":"RSVD","access":"RO","reset":"0"}]}]}]}
] }"#;

    fn example_groups() -> Vec<Value> {
        let payload: Value =
            serde_json::from_str(REGMAP_EXAMPLE_FIXTURE).expect("夹具 JSON 应可解析");
        payload
            .get("groups")
            .and_then(|value| value.as_array())
            .cloned()
            .expect("夹具应含 groups 数组")
    }

    #[test]
    fn regmap_overview_rows_match_example_fixture() {
        let groups = example_groups();
        assert_eq!(groups.len(), 3, "示例夹具应为 3 组");

        let rows = regmap_overview_rows(&groups);
        assert_eq!(rows.len(), 5, "3 组 / 5 表 → 概览 5 行");
        let expected: [[&str; 6]; 5] = [
            [
                "SPI 控制与状态",
                "0x4000_0000",
                "0x000-0x03F",
                "SPI 控制寄存器",
                "0x4000_0000",
                "4",
            ],
            [
                "SPI 控制与状态",
                "0x4000_0000",
                "0x000-0x03F",
                "SPI FIFO",
                "0x4000_0010",
                "4",
            ],
            [
                "SPI 时钟与片选",
                "0x4000_0100",
                "0x000-0x03F",
                "片选时序",
                "0x4000_0104",
                "4",
            ],
            [
                "SPI 时钟与片选",
                "0x4000_0100",
                "0x000-0x03F",
                "时钟配置",
                "0x4000_0100",
                "3",
            ],
            [
                "SPI DMA 与时间戳",
                "0x4000_0200",
                "0x000-0x07F",
                "DMA 配置",
                "0x4000_0200",
                "8",
            ],
        ];
        for (index, (row, want)) in rows.iter().zip(expected.iter()).enumerate() {
            let texts: Vec<&str> = row.iter().map(|cell| cell.as_str()).collect();
            assert_eq!(texts.as_slice(), want.as_slice(), "概览第 {index} 行不一致");
        }
    }

    #[test]
    fn regmap_overview_headers_and_sheet_name_are_fixed() {
        assert_eq!(
            REGMAP_OVERVIEW_HEADERS,
            ["寄存器组", "基地址", "范围", "寄存器表", "表基地址", "寄存器数"]
        );
        assert_eq!(REGMAP_OVERVIEW_WIDTHS.len(), REGMAP_OVERVIEW_HEADERS.len());
        assert_eq!(REGMAP_OVERVIEW_SHEET, "地址概览");
    }

    #[test]
    fn regmap_overview_missing_fields_are_empty_strings() {
        let data = r#"{
            "groups": [{
                "name": "SPI",
                "tables": [
                    { "name": "表A", "registers": [{ "name": "CTRL", "offset": "0x00" }] },
                    { "name": "表B" }
                ]
            }, {
                "tables": [{ "name": "无组名的表", "base": "0x1000", "registers": [] }]
            }]
        }"#;
        let payload: Value = serde_json::from_str(data).expect("json");
        let groups = payload
            .get("groups")
            .and_then(|value| value.as_array())
            .cloned()
            .unwrap_or_default();
        let rows = regmap_overview_rows(&groups);
        assert_eq!(rows.len(), 3);
        for row in &rows {
            assert_eq!(row.len(), 6);
            // 组无 base / size、表无 base → 空串，不是 0 / null / None
            assert_eq!(row[1], "");
            assert_eq!(row[2], "");
            assert_ne!(row[1], "0");
            assert_ne!(row[2], "0");
            assert_ne!(row[2], "null");
            assert_ne!(row[2], "None");
        }
        assert_eq!(rows[0][0], "SPI");
        assert_eq!(rows[0][4], "");
        assert_eq!(rows[0][5], "1");
        assert_eq!(rows[1][5], "0");
        // 组 name 缺失 → 与既有明细表同规则，回落「寄存器组」
        assert_eq!(rows[2][0], "寄存器组");
        assert_eq!(rows[2][4], "0x1000");
        assert_eq!(rows[2][5], "0");
    }

    #[test]
    fn regmap_detail_rows_preserve_twelve_column_plan() {
        let groups = example_groups();
        let mut expected_total = 0usize;
        let mut register_total = 0usize;
        let mut field_total = 0usize;
        for group in &groups {
            let tables = group
                .get("tables")
                .and_then(|value| value.as_array())
                .cloned()
                .unwrap_or_default();
            for table in &tables {
                let registers = table
                    .get("registers")
                    .and_then(|value| value.as_array())
                    .cloned()
                    .unwrap_or_default();
                for register in &registers {
                    let fields = register
                        .get("fields")
                        .and_then(|value| value.as_array())
                        .map(|items| items.len())
                        .unwrap_or(0);
                    register_total += 1;
                    field_total += fields;
                    expected_total += 1 + fields;
                }
            }
        }
        assert_eq!(register_total, 23, "示例夹具共 23 个寄存器");
        assert_eq!(field_total, 72, "示例夹具共 72 个位域");
        assert_eq!(expected_total, 95);

        let plan: Vec<Vec<String>> = groups.iter().flat_map(regmap_detail_rows).collect();
        assert_eq!(plan.len(), expected_total, "既有工作表计划行数不变");
        assert_eq!(regmap_detail_rows(&groups[0]).len(), 51);
        assert_eq!(regmap_detail_rows(&groups[1]).len(), 16);
        assert_eq!(regmap_detail_rows(&groups[2]).len(), 28);
        for row in &plan {
            assert_eq!(row.len(), 12, "既有 12 列布局不变");
        }

        // 首列 = 表名；第 2 列 = range（无 range 时 offset）
        let ctrl = plan
            .iter()
            .find(|row| row[2] == "CTRL")
            .expect("CTRL 行存在");
        assert_eq!(ctrl[0], "SPI 控制寄存器");
        assert_eq!(ctrl[1], "0x00-0x03");
        assert_eq!(ctrl[3], "");
        assert_eq!(ctrl[5], "32");
        assert_eq!(ctrl[6], "RW");
        assert_eq!(ctrl[7], "0x0000_0000");

        let status = plan
            .iter()
            .find(|row| row[2] == "STATUS")
            .expect("STATUS 行存在");
        assert_eq!(status[0], "SPI 控制寄存器");
        assert_eq!(status[1], "0x04", "range 为空时回落 offset");

        // 位域行：位域列 / 位域名 / 位域访问 / 位域复位
        let first_field = plan
            .iter()
            .find(|row| row[4] == "LOOPBACK")
            .expect("CTRL 的首个位域行存在");
        assert_eq!(first_field[2], "CTRL");
        assert_eq!(first_field[3], "31");
        assert_eq!(first_field[5], "32");
        assert_eq!(first_field[9], "RW");
        assert_eq!(first_field[10], "0");

        // 组 3 的 DMA_CTRL：range 为空 → 第 2 列回落 offset 0x0A
        let dma_ctrl = plan
            .iter()
            .find(|row| row[2] == "DMA_CTRL")
            .expect("DMA_CTRL 行存在");
        assert_eq!(dma_ctrl[0], "DMA 配置");
        assert_eq!(dma_ctrl[1], "0x0A");
    }

    #[test]
    fn regmap_workbook_rejects_empty_groups() {
        assert_eq!(
            regmap_workbook_bytes(r#"{"groups":[]}"#).unwrap_err(),
            "没有可导出的寄存器组"
        );
        assert_eq!(
            regmap_workbook_bytes("{}").unwrap_err(),
            "没有可导出的寄存器组"
        );
        assert!(regmap_workbook_bytes("oops")
            .unwrap_err()
            .starts_with("寄存器数据无效"));
    }

    #[test]
    fn regmap_workbook_appends_overview_sheet_last() {
        let single = r#"{"groups":[{"name":"SPI","base":"0x4000_0000","size":"0x000-0x03F",
            "tables":[{"name":"SPI 寄存器表","base":"0x4000_0000","registers":[]}]}]}"#;
        let bytes = regmap_workbook_bytes(single).expect("generate workbook");
        assert_eq!(&bytes[0..2], b"PK");
        let archive = String::from_utf8_lossy(&bytes);
        // 1 张组表 + 1 张概览表
        assert!(archive.contains("xl/worksheets/sheet1.xml"));
        assert!(archive.contains("xl/worksheets/sheet2.xml"));
        assert!(!archive.contains("xl/worksheets/sheet3.xml"));

        // 2 组 → 3 张工作表（概览表在末尾追加）
        let two = r#"{"groups":[{"name":"SPI","tables":[]},{"name":"DMA","tables":[]}]}"#;
        let bytes = regmap_workbook_bytes(two).expect("generate workbook");
        let archive = String::from_utf8_lossy(&bytes);
        assert!(archive.contains("xl/worksheets/sheet3.xml"));
        assert!(!archive.contains("xl/worksheets/sheet4.xml"));
    }

    #[test]
    fn overview_sheet_name_avoids_group_conflict() {
        let mut used: HashSet<String> = HashSet::new();
        let group_sheet = unique_sheet_name(REGMAP_OVERVIEW_SHEET, 0, &mut used);
        assert_eq!(group_sheet, "地址概览");
        let overview_sheet = unique_sheet_name(REGMAP_OVERVIEW_SHEET, 1, &mut used);
        assert_eq!(overview_sheet, "地址概览_2");
        assert_ne!(group_sheet, overview_sheet);
        assert!(overview_sheet.chars().count() <= 31);

        // 组名就叫「地址概览」时仍能生成工作簿（不重名失败、不 panic）
        let bytes = regmap_workbook_bytes(r#"{"groups":[{"name":"地址概览","tables":[]}]}"#)
            .expect("generate workbook");
        let archive = String::from_utf8_lossy(&bytes);
        assert!(archive.contains("xl/worksheets/sheet2.xml"));
    }

    #[test]
    fn regmap_workbook_handles_large_payload() {
        // 大文档路径：一次传入 ≥ 40,000 字符的寄存器 JSON 也要能导出。
        let mut registers: Vec<String> = Vec::new();
        for index in 0..300 {
            registers.push(format!(
                r#"{{"name":"REG_{index:03}","offset":"0x{:03X}","range":"","width":32,"access":"RW","reset":"0x0","description":"寄存器 {index} 的说明文本，用来撑大 JSON 负载。","fields":[{{"bits":"7:0","name":"LO","access":"RW","reset":"0","description":"低字节"}},{{"bits":"15:8","name":"HI","access":"RW","reset":"0","description":"高字节"}}]}}"#,
                index % 0x40
            ));
        }
        let tables: Vec<String> = registers
            .chunks(100)
            .enumerate()
            .map(|(index, chunk)| {
                format!(
                    r#"{{"name":"表{index}","base":"0x4000_0000","registers":[{}]}}"#,
                    chunk.join(",")
                )
            })
            .collect();
        let payload = format!(
            r#"{{"groups":[{{"name":"大数据集","base":"0x4000_0000","size":"0x000-0x3FF","tables":[{}]}}]}}"#,
            tables.join(",")
        );
        assert!(payload.chars().count() > 40_000, "负载应 ≥ 40,000 字符");

        let parsed: Value = serde_json::from_str(&payload).expect("json");
        let groups = parsed
            .get("groups")
            .and_then(|value| value.as_array())
            .cloned()
            .unwrap_or_default();
        let overview = regmap_overview_rows(&groups);
        assert_eq!(overview.len(), 3);
        assert!(overview.iter().all(|row| row[5] == "100"));
        assert_eq!(regmap_detail_rows(&groups[0]).len(), 300 * 3);

        let bytes = regmap_workbook_bytes(&payload).expect("generate large workbook");
        assert_eq!(&bytes[0..2], b"PK");
        assert!(bytes.len() > 10_000);
    }

    #[test]
    fn sheet_names_are_sanitized_and_unique() {
        let mut used = HashSet::new();
        let first = unique_sheet_name("SPI:CTRL/STATUS[]", 0, &mut used);
        let second = unique_sheet_name("SPI:CTRL/STATUS[]", 1, &mut used);
        assert!(!first.contains(':'));
        assert!(!first.contains('/'));
        assert!(!first.contains('['));
        assert_ne!(first, second);
        assert!(first.chars().count() <= 31);
        assert!(second.chars().count() <= 31);
    }

    #[test]
    fn import_names_are_sanitized_and_capped() {
        assert_eq!(safe_import_name("a/b:c*?.txt"), "a-b-c--.txt");
        assert_eq!(safe_import_name("   "), "imported-file");
        assert_eq!(safe_import_name("CON.txt"), "_CON.txt");
        let long = "中".repeat(300);
        assert!(safe_import_name(&long).chars().count() <= 180);
        assert!(safe_import_name(&long).chars().count() > 100);
    }

    #[test]
    fn duplicate_imports_get_numbered_suffix() {
        let dir = temp_dir("import-name");
        fs::write(dir.join("notes.md"), "x").unwrap();
        let next = unique_import_path(&dir, "notes.md");
        assert_eq!(next.file_name().unwrap().to_string_lossy(), "notes (2).md");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rename_and_delete_entries() {
        let dir = temp_dir("entry-ops");
        let source = dir.join("old.md");
        fs::write(&source, "# hi").unwrap();
        let renamed = rename_entry(&source, "new.md").unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read_to_string(&renamed).unwrap(), "# hi");

        let folder = dir.join("folder");
        fs::create_dir_all(folder.join("child")).unwrap();
        let renamed_folder = rename_entry(&folder, "renamed-folder").unwrap();
        assert!(!folder.exists());
        assert!(renamed_folder.join("child").is_dir());

        assert!(rename_entry(&renamed, "../escape.md").is_err());
        assert!(rename_entry(&renamed, "CON.md").is_err());
        fs::write(dir.join("exists.md"), "x").unwrap();
        assert!(rename_entry(&renamed, "exists.md").is_err());

        delete_entry(&renamed).unwrap();
        assert!(!renamed.exists());
        delete_entry(&renamed_folder).unwrap();
        assert!(!renamed_folder.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    // ---- v1.16.0 D4：大文档渲染路径与前端行内语法约定对齐 ----

    /* D4-①a：单波浪线是下标定界符，Rust 侧不能再产出 <del> */
    #[test]
    fn single_tilde_is_not_strikethrough() {
        let html = markdown_to_html("H~2~O");
        assert!(html.contains("~2~"), "html = {html}");
        assert!(!html.contains("<del>"), "html = {html}");

        let html = markdown_to_html("V~CCINT~ = 0.85 V");
        assert!(html.contains("V~CCINT~"), "html = {html}");
        assert!(!html.contains("<del>"), "html = {html}");
    }

    /* D4-①b：双波浪线仍是删除线 */
    #[test]
    fn double_tilde_still_strikethrough() {
        let html = markdown_to_html("~~已废弃~~");
        assert!(html.contains("<del>已废弃</del>"), "html = {html}");
    }

    /* D4-①c：行内代码里的 `~` 原样保留，不出现反斜杠 */
    #[test]
    fn tilde_inside_inline_code_is_untouched() {
        let html = markdown_to_html("`V~CCINT~`");
        assert!(html.contains("<code>V~CCINT~</code>"), "html = {html}");
        assert!(!html.contains('\\'), "html = {html}");
    }

    /* D4-①d：围栏代码块里的 `~x~` 原样保留（含 `~~~regmap` 自定义围栏） */
    #[test]
    fn tilde_inside_fenced_code_is_untouched() {
        let html = markdown_to_html("```verilog\nassign v = ~sig;\n```\n");
        assert!(html.contains("~sig"), "html = {html}");
        assert!(!html.contains('\\'), "html = {html}");

        let html = markdown_to_html("~~~regmap\n{\"bits\": \"~x~\"}\n~~~\n");
        assert!(html.contains("~x~"), "html = {html}");
        assert!(!html.contains('\\'), "html = {html}");

        // 反引号围栏的 info 串里出现反引号时不是围栏，内部 `~` 仍按下标处理
        let html = markdown_to_html("```a`b\nH~2~O\n```\n");
        assert!(!html.contains("\\\\~"), "html = {html}");
    }

    /* D4-①e：`a ~ b` 不构成下标，输出不变且无 <del> */
    #[test]
    fn lone_tilde_with_spaces_stays_literal() {
        let html = markdown_to_html("a ~ b");
        assert!(html.contains("a ~ b"), "html = {html}");
        assert!(!html.contains("<del>"), "html = {html}");
    }

    /* D4-测试点(f)：混排、错位波浪线、跨行波浪线的组合边界 */
    #[test]
    fn tilde_combinations_align_with_frontend() {
        let html = markdown_to_html("~~a~~ ~b~");
        assert!(html.contains("<del>a</del>"), "html = {html}");
        assert!(html.contains("~b~"), "html = {html}");
        assert_eq!(html.matches("<del>").count(), 1, "html = {html}");

        let html = markdown_to_html("~a~~b~");
        assert!(!html.contains("<del>"), "html = {html}");
        assert!(html.contains("~a~~b~"), "html = {html}");

        let html = markdown_to_html("~a\nb~");
        assert!(!html.contains("<del>"), "html = {html}");
        assert!(html.contains("~a\nb~"), "html = {html}");
    }

    /* D4-目标行为 4)：输入里没有 `~` 时输出与改动前逐字节一致 */
    #[test]
    fn markdown_without_tilde_is_byte_identical() {
        let source = "# 标题\n\n| 列 A | 列 B |\n| --- | --- |\n| 1 | 2 |\n\n- [x] 完成\n\n脚注[^1]\n\n[^1]: 说明\n\n**粗体** 与 `code`\n";
        let mut options = Options::empty();
        options.insert(Options::ENABLE_TABLES);
        options.insert(Options::ENABLE_STRIKETHROUGH);
        options.insert(Options::ENABLE_TASKLISTS);
        options.insert(Options::ENABLE_FOOTNOTES);
        let mut baseline = String::new();
        md_html::push_html(&mut baseline, Parser::new_ext(source, options));
        assert_eq!(markdown_to_html(source), baseline);
        assert!(matches!(escape_lone_tildes(source), Cow::Borrowed(_)));
    }

    /* 已转义的单波浪线不会被再次转义；链接目标里的 `~` 不破坏 href */
    #[test]
    fn pre_escaped_tilde_and_link_are_safe() {
        let html = markdown_to_html("\\~not sub\\~");
        assert!(!html.contains("\\\\~"), "html = {html}");
        assert!(!html.contains("<del>"), "html = {html}");

        let html = markdown_to_html("[手册](a~b~c.html)");
        assert!(html.contains("href=\"a~b~c.html\""), "html = {html}");
    }

    /* F-1：raw HTML 块与行内 HTML 标签内部的 `~` 不再被转义成 `\~`。
       HTML 不做反斜杠反转义，旧的预处理会把 `\~` 原样留在渲染结果里。
       修复后的输出必须与改动前（不加预处理）逐字节一致。 */
    #[test]
    fn tilde_inside_raw_html_is_not_escaped() {
        for src in [
            "<div align=\"center\">\nV~CCINT~ = 0.85 V\n</div>\n",
            "见 <a href=\"~user/a.html\">链接</a> 处\n",
            "表格 <span title=\"a~b\">x</span> 内联标签\n",
        ] {
            let html = markdown_to_html(src);
            assert!(!html.contains('\\'), "html = {html}");
            assert_eq!(html, baseline_html(src), "src = {src}");
        }

        let html = markdown_to_html("<div align=\"center\">\nV~CCINT~ = 0.85 V\n</div>\n");
        assert!(html.contains("V~CCINT~"), "html = {html}");
        let html = markdown_to_html("见 <a href=\"~user/a.html\">链接</a> 处\n");
        assert!(html.contains("href=\"~user/a.html\""), "html = {html}");
        let html = markdown_to_html("表格 <span title=\"a~b\">x</span> 内联标签\n");
        assert!(html.contains("title=\"a~b\""), "html = {html}");
    }

    /* HTML 块只吞到空行：块外的正文仍按下标规则处理，删除线不受影响 */
    #[test]
    fn raw_html_block_does_not_affect_following_markdown() {
        let src = "<div>\nraw ~x~ text\n</div>\n\n正文 H~2~O 与 ~~删除~~\n";
        let html = markdown_to_html(src);
        assert!(html.contains("raw ~x~ text"), "html = {html}");
        assert!(html.contains("H~2~O"), "html = {html}");
        assert!(html.contains("<del>删除</del>"), "html = {html}");
        assert_eq!(html.matches("<del>").count(), 1, "html = {html}");
        assert!(!html.contains('\\'), "html = {html}");
    }

    /* 注释、CDATA 与 <pre> 原始文本块内的 `~` 同样不转义 */
    #[test]
    fn tilde_inside_html_comment_and_pre_is_untouched() {
        let html = markdown_to_html("<!-- V~CCINT~ 注释 -->\n\n<pre>\n~a~ ~b~\n</pre>\n");
        assert!(!html.contains('\\'), "html = {html}");
        assert!(html.contains("V~CCINT~"), "html = {html}");
        assert!(html.contains("~a~ ~b~"), "html = {html}");

        let html = markdown_to_html("<![CDATA[ a~b~ ]]>\n");
        assert!(!html.contains('\\'), "html = {html}");
        assert!(html.contains("a~b~"), "html = {html}");
    }

    /* 类型 7（整行一个标签）不能打断段落：段落后续行的 `~` 仍按正文转义 */
    #[test]
    fn lone_tag_line_in_paragraph_does_not_start_html_block() {
        let html = markdown_to_html("段落文字\n<span>\n~~a~~ ~b~\n");
        assert!(html.contains("<del>a</del>"), "html = {html}");
        assert!(!html.contains("<del>b</del>"), "html = {html}");
    }

    /* 代码块里的字面反斜杠不能被误当成转义产物处理 */
    #[test]
    fn literal_backslash_tilde_in_code_is_preserved() {
        let html = markdown_to_html("```c\nconst char *p = \"\\~\";\n```\n");
        assert!(html.contains("\\~"), "html = {html}");
    }

    /* 改动前 pulldown 会把这些写法渲染成 <del>（空格/标点分隔的单波浪线对），
       改动后必须是字面量，等前端 applyScripts() 转成 <sub> */
    #[test]
    fn space_delimited_tilde_pairs_are_not_strikethrough() {
        for source in ["~2~", "~CO~", "a ~b~ c", "~a~ ~b~", "电容 C~1~ 与 R~2~"] {
            let html = markdown_to_html(source);
            assert!(!html.contains("<del>"), "{source} -> {html}");
        }
        // 行内紧贴的写法（改动前本就不产生 <del>）也不能回归
        for source in ["H~2~O", "V~CCINT~ = 0.85 V", "（V~CCINT~）"] {
            let html = markdown_to_html(source);
            assert!(html.contains('~'), "{source} -> {html}");
            assert!(!html.contains("<del>"), "{source} -> {html}");
        }
    }

    /* 改动前的等价渲染路径（不加预处理），只用于对比回归 */
    fn baseline_html(source: &str) -> String {
        let mut options = Options::empty();
        options.insert(Options::ENABLE_TABLES);
        options.insert(Options::ENABLE_STRIKETHROUGH);
        options.insert(Options::ENABLE_TASKLISTS);
        options.insert(Options::ENABLE_FOOTNOTES);
        let mut output = String::new();
        md_html::push_html(&mut output, Parser::new_ext(source, options));
        output
    }

    fn example_large_doc() -> String {
        fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join("docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md"),
        )
        .expect("缺少示例文档 docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md")
    }

    /* 真实大文档（188,374 字符、0 个 `~`）：输出与改动前逐字节一致（D4-目标行为 4） */
    #[test]
    fn real_large_doc_is_byte_identical() {
        let doc = example_large_doc();
        assert!(doc.chars().count() > 180_000, "示例文档规模变了");
        assert_eq!(doc.matches('~').count(), 0);
        assert_eq!(markdown_to_html(&doc), baseline_html(&doc));
    }

    /* 端到端（D4-验收④⑤）：大文档插入下标/删除线/行内代码/自定义围栏后的整段对比 */
    #[test]
    fn large_doc_end_to_end_tilde_handling() {
        let doc = example_large_doc();
        let big = format!(
            "{doc}\n\n下标写法：H~2~O 与 ~2~，句中 a ~b~ c；电源 V~CCINT~ = 0.85 V。\n\n\
             ~~待删除~~ 保留删除线。\n\n行内代码 `V~CCINT~` 与围栏：\n\n\
             ~~~regmap\n{{\"bits\": \"~x~\"}}\n~~~\n"
        );
        let before = baseline_html(&big);
        let after = markdown_to_html(&big);
        // 改动前：`~2~` 与 `a ~b~ c` 各被误判成删除线，加上真正的 ~~待删除~~ 共 3 个
        assert_eq!(before.matches("<del>").count(), 3);
        // 改动后：只剩真正的删除线
        assert_eq!(after.matches("<del>").count(), 1);
        assert!(after.contains("<del>待删除</del>"));
        assert!(!after.contains("<del>2</del>"));
        assert!(!after.contains("<del>b</del>"));
        assert!(after.contains("~2~"));
        assert!(after.contains("a ~b~ c"));
        assert!(after.contains("V~CCINT~"));
        assert!(after.contains("<code>V~CCINT~</code>"));
    }

    // ---- v1.17.0 D4：write_doc 保存时保留原文件换行风格与 UTF-8 BOM ----

    /// 连续 `\r\r` 的数量：出现即说明归一化失败（`\r\r\n` 是典型的双写信号）。
    fn doubled_cr_count(bytes: &[u8]) -> usize {
        bytes
            .windows(2)
            .filter(|pair| pair[0] == b'\r' && pair[1] == b'\r')
            .count()
    }

    /// 测试用：把字节串按 UTF-8 解释后统计换行（测试数据全为 UTF-8 文本）。
    fn stats(bytes: &[u8]) -> (usize, usize) {
        newline_stats(std::str::from_utf8(bytes).expect("测试数据应为 UTF-8"))
    }

    /* D4-①a：目标文件 CRLF（3 行）+ 写入内容 LF → 输出全 CRLF、无 `\r\r`、逐行一致 */
    #[test]
    fn write_doc_preserving_eol_converts_to_crlf_for_crlf_target() {
        let dir = temp_dir("d4-crlf");
        let file = dir.join("crlf.md");
        fs::write(&file, "# 标题\r\n\r\n正文\r\n").unwrap();

        let content = "# 标题\n\n正文\n";
        write_doc_preserving_eol(&file, content).unwrap();

        let bytes = fs::read(&file).unwrap();
        assert_eq!(bytes, b"# \xe6\xa0\x87\xe9\xa2\x98\r\n\r\n\xe6\xad\xa3\xe6\x96\x87\r\n");
        let (crlf, lf) = stats(&bytes);
        assert_eq!((crlf, lf), (3, 3), "三行应全部为 CRLF");
        assert_eq!(doubled_cr_count(&bytes), 0, "不得出现 \\r\\r");
        assert!(!bytes.starts_with(&UTF8_BOM), "无 BOM 的目标不得新增 BOM");

        let written = String::from_utf8(bytes).unwrap();
        let expected: Vec<&str> = content.split('\n').collect();
        let actual: Vec<&str> = written.split("\r\n").collect();
        assert_eq!(actual, expected, "除换行符外逐行内容需一致");
        assert!(!dir.join("crlf.md.tmp").exists(), "临时文件应已 rename");
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-①b：目标文件 LF + 写入内容 LF → 输出逐字节等于输入 */
    #[test]
    fn write_doc_preserving_eol_keeps_lf_target_byte_identical() {
        let dir = temp_dir("d4-lf");
        let file = dir.join("lf.md");
        fs::write(&file, "旧内容\n").unwrap();

        let content = "# 新文档\n\n| 列 A | 列 B |\n| --- | --- |\n| 1 | 2 |\n\n脚注[^1]\n\n[^1]: 说明\n";
        write_doc_preserving_eol(&file, content).unwrap();
        assert_eq!(fs::read(&file).unwrap(), content.as_bytes());
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-①c：目标文件带 BOM → 输出以 EF BB BF 开头，正文不含多余 BOM */
    #[test]
    fn write_doc_preserving_eol_preserves_utf8_bom() {
        let dir = temp_dir("d4-bom");
        let file = dir.join("bom.md");
        let mut original = Vec::from(UTF8_BOM);
        original.extend_from_slice("# 标题\r\n\r\n正文\r\n".as_bytes());
        fs::write(&file, &original).unwrap();

        write_doc_preserving_eol(&file, "# 标题\n\n新正文\n").unwrap();

        let out = fs::read(&file).unwrap();
        assert!(out.starts_with(&UTF8_BOM), "BOM 必须保留");
        assert_eq!(&out[..3], &[0xEF, 0xBB, 0xBF]);
        assert_eq!(
            out.windows(3).filter(|w| *w == &UTF8_BOM[..]).count(),
            1,
            "正文不得出现多余 BOM"
        );
        assert_eq!(&out[3..], "# 标题\r\n\r\n新正文\r\n".as_bytes());
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-①d：目标文件无 BOM → 输出不以 EF BB BF 开头 */
    #[test]
    fn write_doc_preserving_eol_does_not_add_bom() {
        let dir = temp_dir("d4-nobom");
        let file = dir.join("plain.md");
        fs::write(&file, "plain text\n").unwrap();

        write_doc_preserving_eol(&file, "新内容\n").unwrap();

        let out = fs::read(&file).unwrap();
        assert!(!out.starts_with(&UTF8_BOM), "不得凭空添加 BOM");
        assert_eq!(out, "新内容\n".as_bytes());
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-①e：目标文件不存在 → 按内容原样写（LF、无 BOM，行为与改动前一致） */
    #[test]
    fn write_doc_preserving_eol_writes_as_is_when_target_missing() {
        let dir = temp_dir("d4-absent");
        let file = dir.join("new-doc.md");
        assert!(!file.exists());
        let content = "# 新文档\n\n第一行\n";
        write_doc_preserving_eol(&file, content).unwrap();
        assert_eq!(fs::read(&file).unwrap(), content.as_bytes());
        assert!(!fs::read(&file).unwrap().starts_with(&UTF8_BOM));

        // 无判定依据时不猜：CRLF 内容也按原样写
        let other = dir.join("new-crlf.md");
        let crlf = "# 新文档\r\n";
        write_doc_preserving_eol(&other, crlf).unwrap();
        assert_eq!(fs::read(&other).unwrap(), crlf.as_bytes());
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-①f：混合换行（CRLF 3 行 + LF 1 行）→ 按多数规则输出全 CRLF；反例走 LF */
    #[test]
    fn write_doc_preserving_eol_follows_majority_on_mixed_newlines() {
        let dir = temp_dir("d4-mixed");
        let file = dir.join("mixed.md");
        // c = 3、l = 4（3 个 CRLF + 1 个纯 LF），3*2 >= 4 → CRLF
        fs::write(&file, "a\r\nb\r\nc\r\nd\n").unwrap();
        write_doc_preserving_eol(&file, "A\nB\nC\nD\n").unwrap();
        let bytes = fs::read(&file).unwrap();
        assert_eq!(bytes, b"A\r\nB\r\nC\r\nD\r\n");
        assert_eq!(stats(&bytes), (4, 4));
        assert_eq!(doubled_cr_count(&bytes), 0);

        // 反例：c = 1、l = 4，1*2 >= 4 不成立 → LF
        fs::write(&file, "a\r\nb\nc\nd\n").unwrap();
        write_doc_preserving_eol(&file, "A\nB\nC\nD\n").unwrap();
        let bytes = fs::read(&file).unwrap();
        assert_eq!(bytes, b"A\nB\nC\nD\n");
        assert_eq!(stats(&bytes), (0, 4));
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-目标行为 4)：内容里的 `\r\n` 与孤立 `\r` 先归一，再按目标风格拼接，不出现 `\r\r\n` */
    #[test]
    fn write_doc_preserving_eol_normalizes_incoming_newlines() {
        let dir = temp_dir("d4-normalize");
        let file = dir.join("crlf.md");
        fs::write(&file, "x\r\n").unwrap();

        write_doc_preserving_eol(&file, "A\r\nB\rC\r\r\nD").unwrap();
        let bytes = fs::read(&file).unwrap();
        assert_eq!(bytes, b"A\r\nB\r\nC\r\n\r\nD");
        assert_eq!(doubled_cr_count(&bytes), 0);
        assert_eq!(bytes.iter().filter(|b| **b == b'\r').count(), 4);

        // 目标为 LF 时，CRLF 内容同样归一成纯 LF
        let lf_file = dir.join("lf.md");
        fs::write(&lf_file, "x\n").unwrap();
        write_doc_preserving_eol(&lf_file, "A\r\nB\rC\n").unwrap();
        let bytes = fs::read(&lf_file).unwrap();
        assert_eq!(bytes, b"A\nB\nC\n");
        assert!(!bytes.contains(&b'\r'));
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4 边界：空内容、空文件、只有 BOM 的文件 */
    #[test]
    fn write_doc_preserving_eol_handles_empty_input_and_empty_target() {
        let dir = temp_dir("d4-empty");
        let empty_target = dir.join("empty.md");
        fs::write(&empty_target, b"").unwrap();
        write_doc_preserving_eol(&empty_target, "").unwrap();
        assert_eq!(fs::read(&empty_target).unwrap(), b"");

        let crlf_target = dir.join("crlf.md");
        fs::write(&crlf_target, b"a\r\n").unwrap();
        write_doc_preserving_eol(&crlf_target, "").unwrap();
        assert_eq!(fs::read(&crlf_target).unwrap(), b"", "清空文档不应残留换行");

        let bom_only = dir.join("bom-only.md");
        fs::write(&bom_only, UTF8_BOM).unwrap();
        write_doc_preserving_eol(&bom_only, "").unwrap();
        assert_eq!(fs::read(&bom_only).unwrap(), UTF8_BOM, "只有 BOM 的目标保留 BOM");
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4 边界：超长行（无换行的 200,000 字符）不被改写、不被插入 CR */
    #[test]
    fn write_doc_preserving_eol_keeps_long_lines_intact() {
        let dir = temp_dir("d4-longline");
        let file = dir.join("long.md");
        fs::write(&file, b"seed\r\n").unwrap();

        let long_line = "长".repeat(200_000);
        write_doc_preserving_eol(&file, &long_line).unwrap();
        let bytes = fs::read(&file).unwrap();
        assert_eq!(bytes, long_line.as_bytes());
        assert_eq!(bytes.len(), long_line.len());
        assert!(!bytes.contains(&b'\r'));

        // 超长行 + 行尾换行：只在该换行处补 CR（先把目标文件恢复成 CRLF）
        fs::write(&file, b"seed\r\n").unwrap();
        let with_break = format!("{long_line}\n尾行\n");
        write_doc_preserving_eol(&file, &with_break).unwrap();
        let bytes = fs::read(&file).unwrap();
        assert_eq!(bytes, format!("{long_line}\r\n尾行\r\n").as_bytes());
        assert_eq!(doubled_cr_count(&bytes), 0);
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-目标行为 5)：目标文件 > 16 MB → 跳过判定、按原样写、不报错、不阻断保存 */
    #[test]
    fn write_doc_preserving_eol_skips_detection_for_oversized_target() {
        let dir = temp_dir("d4-oversize");
        let file = dir.join("huge.md");
        let handle = fs::File::create(&file).unwrap();
        handle.set_len(MAX_DOC_BYTES + 1).unwrap();
        drop(handle);
        assert!(fs::metadata(&file).unwrap().len() > MAX_DOC_BYTES);
        assert!(matches!(probe_doc_layout(&file), LayoutProbe::Skipped(_)));

        let content = "# 覆盖超大文件\n";
        write_doc_preserving_eol(&file, content).unwrap();
        assert_eq!(fs::read(&file).unwrap(), content.as_bytes());
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-目标行为 5)：非 UTF-8 目标文件不猜编码——跳过判定、按原样写、不报错 */
    #[test]
    fn write_doc_preserving_eol_skips_non_utf8_target() {
        let dir = temp_dir("d4-nonutf8");
        let file = dir.join("gbk.md");
        fs::write(&file, [0xFF, 0xFE, b'\r', b'\n']).unwrap();
        assert!(matches!(probe_doc_layout(&file), LayoutProbe::Skipped(_)));

        let content = "# 新内容\n";
        write_doc_preserving_eol(&file, content).unwrap();
        assert_eq!(fs::read(&file).unwrap(), content.as_bytes());
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-②：write_text_atomic 仍是「写入即所写」，不参与换行/BOM 归一 */
    #[test]
    fn write_text_atomic_keeps_raw_bytes_semantics() {
        let dir = temp_dir("d4-raw");
        let file = dir.join("raw.md");
        fs::write(&file, b"a\r\nb\r\n").unwrap();
        let content = "x\r\ny\rz\n";
        write_text_atomic(&file, content).unwrap();
        assert_eq!(fs::read(&file).unwrap(), content.as_bytes());

        let bom_target = dir.join("raw-bom.md");
        let mut with_bom = Vec::from(UTF8_BOM);
        with_bom.extend_from_slice(b"old\n");
        fs::write(&bom_target, &with_bom).unwrap();
        write_text_atomic(&bom_target, "新\n").unwrap();
        assert_eq!(
            fs::read(&bom_target).unwrap(),
            "新\n".as_bytes(),
            "write_text_atomic 不保留 BOM"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-目标行为 2)：多数规则的边界（含 c*2 == l 的平局与单行 CRLF） */
    #[test]
    fn newline_majority_rule_boundaries() {
        assert!(!prefers_crlf(0, 0), "空文件 → LF");
        assert!(!prefers_crlf(0, 5), "没有 CRLF → LF");
        assert!(prefers_crlf(1, 1), "单行 CRLF 文件 → CRLF");
        assert!(prefers_crlf(1, 2), "1 CRLF + 1 纯 LF → 平局取 CRLF");
        assert!(!prefers_crlf(1, 3), "1 CRLF + 2 纯 LF → LF");
        assert!(prefers_crlf(2, 4));
        assert!(!prefers_crlf(2, 5));
        assert!(prefers_crlf(3, 4));

        assert_eq!(stats(b""), (0, 0));
        assert_eq!(stats(b"\n\n"), (0, 2));
        assert_eq!(stats(b"\r\n\r\n"), (2, 2));
        // 孤立 `\r` 不算换行
        assert_eq!(stats(b"a\rb\n"), (0, 1));
    }

    /* D4-⑤：真实 CRLF 文档端到端——只改一行后保存，输出全 CRLF；
       对照组（改动前的 write_text_atomic 路径）为全 LF。用 CHANGELOG.md 的临时副本，
       不改仓库内文件。 */
    #[test]
    fn changelog_save_keeps_crlf_end_to_end() {
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("CHANGELOG.md");
        let checked_out = fs::read_to_string(&source).expect("缺少仓库根目录 CHANGELOG.md");
        // Git checkout can use LF on either platform. Generate the CRLF fixture explicitly.
        let original = normalize_newlines(&checked_out).replace('\n', "\r\n");
        let (source_crlf, source_lf) = stats(original.as_bytes());
        assert_eq!(source_crlf, source_lf, "CHANGELOG.md 前提：全 CRLF");
        let lines = source_lf;
        assert!(lines >= 700, "CHANGELOG.md 行数变化：{lines}");

        let dir = temp_dir("d4-e2e");
        let preserved = dir.join("preserved.md");
        let control = dir.join("control.md");
        fs::write(&preserved, original.as_bytes()).unwrap();
        fs::write(&control, original.as_bytes()).unwrap();

        // 只改第一行内容，其余保持原样；前端（Turndown）给出的是 LF 内容
        let mut edited_lines: Vec<String> =
            original.split("\r\n").map(|line| line.to_string()).collect();
        if let Some(first) = edited_lines.first_mut() {
            first.push(' ');
        }
        let edited = edited_lines.join("\n");

        write_text_atomic(&control, &edited).unwrap();
        write_doc_preserving_eol(&preserved, &edited).unwrap();

        let control_bytes = fs::read(&control).unwrap();
        assert_eq!(stats(&control_bytes).0, 0, "对照组应为全 LF");

        let out = fs::read(&preserved).unwrap();
        let (crlf, lf) = stats(&out);
        // 供 `cargo test -- --nocapture` 复核的原始数字（验收⑤证据）
        eprintln!(
            "CHANGELOG 副本：源 {source_crlf} CRLF / {source_lf} LF；保存后 {crlf} CRLF / {lf} LF；对照组 {} CRLF；字节 {} → {}",
            stats(&control_bytes).0,
            control_bytes.len(),
            out.len()
        );
        assert_eq!(lf, lines, "输出行数应等于原文件（{lines}）");
        assert_eq!(crlf, lf, "输出应全 CRLF");
        assert_eq!(doubled_cr_count(&out), 0);
        assert_eq!(
            String::from_utf8(out.clone()).unwrap(),
            edited.replace('\n', "\r\n"),
            "除换行符外内容应与写入一致"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /* D4-⑥：188K 字符文档保存的总耗时增量 ≤ 10 ms（只读目标文件一次 + 一次线性扫描） */
    #[test]
    fn write_doc_preserving_eol_overhead_is_under_10ms_on_large_doc() {
        let dir = temp_dir("d4-perf");
        let file = dir.join("large.md");
        let doc = example_large_doc();
        assert!(doc.chars().count() > 180_000);
        let crlf_doc = doc.replace('\n', "\r\n");
        let content = format!("{doc}\n追加一行\n");

        let mut deltas: Vec<i128> = Vec::new();
        for _ in 0..7 {
            // 预热读：Windows 对「刚写完的文件」的首次读取有一次性扫描开销（本机实测约 7 ms），
            // 生产场景保存时读的是旧文件，故把它挪出计时区间，只测本功能真实增加的耗时。
            fs::write(&file, &crlf_doc).unwrap();
            let _warm = fs::read(&file).unwrap();
            let start = std::time::Instant::now();
            write_text_atomic(&file, &content).unwrap();
            let plain = start.elapsed().as_micros() as i128;

            fs::write(&file, &crlf_doc).unwrap();
            let _warm = fs::read(&file).unwrap();
            let start = std::time::Instant::now();
            write_doc_preserving_eol(&file, &content).unwrap();
            let preserved = start.elapsed().as_micros() as i128;

            deltas.push(preserved - plain);
        }
        // 最后一次写入应保持 CRLF，顺便验证大文档路径也走对了分支
        let out = fs::read(&file).unwrap();
        assert_eq!(stats(&out).0, stats(&out).1);
        deltas.sort_unstable();
        let median = deltas[deltas.len() / 2];
        // 供 `cargo test -- --nocapture` 复核的原始数字（验收⑥证据）
        eprintln!("188K 文档保存增量（µs，已剔除读后写首次扫描）：{deltas:?}，中位 {median}");
        assert!(
            median < 10_000,
            "188K 文档保存的中位增量 {median} µs 超过 10 ms"
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
