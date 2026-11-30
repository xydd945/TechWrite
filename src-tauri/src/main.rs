#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD, Engine as _};
use pulldown_cmark::{html as md_html, Options, Parser};
use rust_xlsxwriter::{Format, Workbook, Worksheet};
use serde::Serialize;
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

mod agent;
mod git;
mod profile;
mod refs;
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

const TEXT_EXTENSIONS: [&str; 11] = [
    "md", "markdown", "mdown", "txt",
    "v", "sv", "vh", "svh",
    "c", "cpp", "h",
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

fn default_workspace() -> PathBuf {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let mut lower = cwd.to_string_lossy().to_lowercase().replace('/', "\\");
    if lower.starts_with("\\\\?\\") {
        lower = lower[4..].to_string();
    }
    let system_dir = lower.starts_with("c:\\windows")
        || lower.starts_with("c:\\program files")
        || lower == "c:\\";
    if system_dir {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                return parent.to_path_buf();
            }
        }
    }
    cwd
}

#[tauri::command]
fn workspace_root(state: State<AppState>) -> Result<String, String> {
    Ok(display_path(&canonical_workspace(&state)?))
}

#[tauri::command]
fn refs_bootstrap(state: State<AppState>) -> Result<Value, String> {
    refs::bootstrap(&canonical_workspace(&state)?)
}

#[tauri::command]
fn refs_list(
    query: Option<String>,
    collection_id: Option<String>,
    library_id: Option<String>,
    state: State<AppState>,
) -> Result<Value, String> {
    refs::list(
        &canonical_workspace(&state)?,
        &query.unwrap_or_default(),
        &collection_id.unwrap_or_default(),
        &library_id.unwrap_or_default(),
    )
}

#[tauri::command]
fn refs_upsert(item: Value, state: State<AppState>) -> Result<Value, String> {
    refs::upsert(&canonical_workspace(&state)?, item)
}

#[tauri::command]
fn refs_delete(id: String, state: State<AppState>) -> Result<(), String> {
    refs::delete(&canonical_workspace(&state)?, &id)
}

#[tauri::command]
fn refs_collections(state: State<AppState>) -> Result<Value, String> {
    refs::collections(&canonical_workspace(&state)?)
}

#[tauri::command]
fn refs_libraries(state: State<AppState>) -> Result<Value, String> {
    refs::libraries(&canonical_workspace(&state)?)
}

#[tauri::command]
fn refs_library_create(name: String, state: State<AppState>) -> Result<Value, String> {
    refs::library_create(&canonical_workspace(&state)?, &name)
}

#[tauri::command]
fn refs_library_rename(id: String, name: String, state: State<AppState>) -> Result<(), String> {
    refs::library_rename(&canonical_workspace(&state)?, &id, &name)
}

#[tauri::command]
fn refs_library_delete(id: String, state: State<AppState>) -> Result<(), String> {
    refs::library_delete(&canonical_workspace(&state)?, &id)
}

#[tauri::command]
fn refs_remove_citations(key: String, state: State<AppState>) -> Result<Value, String> {
    refs::remove_citations(&canonical_workspace(&state)?, &key)
}

#[tauri::command]
fn set_workspace(
    path: String,
    app: tauri::AppHandle,
    state: State<AppState>,
) -> Result<String, String> {
    log_line(&format!("set_workspace: {path}"));
    let dir = PathBuf::from(&path)
        .canonicalize()
        .map_err(|e| format!("无法打开文件夹: {e}"))?;
    if !dir.is_dir() {
        return Err("所选路径不是文件夹".to_string());
    }
    app.asset_protocol_scope()
        .allow_directory(&dir, true)
        .map_err(|e| format!("无法授权工作区图片: {e}"))?;
    log_line("set_workspace: scope allowed");
    let mut guard = state
        .workspace
        .lock()
        .map_err(|_| "工作区状态不可用".to_string())?;
    *guard = dir.clone();
    Ok(display_path(&dir))
}

#[tauri::command]
fn list_dir(path: String, state: State<AppState>) -> Result<Vec<Entry>, String> {
    let dir = ensure_inside(Path::new(&path), &state)?;
    let mut entries = Vec::new();
    for item in fs::read_dir(&dir).map_err(|e| format!("无法读取目录: {e}"))? {
        let item = item.map_err(|e| e.to_string())?;
        let item_path = item.path();
        let name = item.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let is_dir = item_path.is_dir();
        if is_dir && IGNORED_DIRS.contains(&name.as_str()) {
            continue;
        }
        let ext = item_path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let mtime = item
            .metadata()
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or(0);
        entries.push(Entry {
            name,
            path: display_path(&item_path),
            is_dir,
            ext,
            mtime,
        });
    }
    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(entries)
}

#[tauri::command]
fn read_doc(path: String, state: State<AppState>) -> Result<String, String> {
    let file = ensure_inside(Path::new(&path), &state)?;
    if !file.is_file() {
        return Err("目标不是文件".to_string());
    }
    let ext = file
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !TEXT_EXTENSIONS.contains(&ext.as_str()) {
        return Err("仅支持 Markdown 与纯文本文件".to_string());
    }
    let meta = fs::metadata(&file).map_err(|e| e.to_string())?;
    if meta.len() > 16 * 1024 * 1024 {
        return Err("文件超过 16 MB，已拒绝加载".to_string());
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

#[tauri::command]
fn write_doc(path: String, content: String, state: State<AppState>) -> Result<(), String> {
    let file = PathBuf::from(&path);
    let parent = file.parent().ok_or("文件路径无效")?;
    ensure_writable_parent(parent, &state)?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目录: {e}"))?;
    }
    ensure_inside(parent, &state)?;
    write_text_atomic(&file, &content)
}

fn write_bytes_atomic(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = file.with_extension(format!(
        "{}.tmp",
        file.extension()
            .map(|e| e.to_string_lossy().to_string())
            .unwrap_or_else(|| "md".to_string())
    ));
    fs::write(&tmp, bytes).map_err(|e| format!("写入失败: {e}"))?;
    fs::rename(&tmp, file).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存失败: {e}")
    })
}

fn write_text_atomic(file: &Path, content: &str) -> Result<(), String> {
    write_bytes_atomic(file, content.as_bytes())
}

#[tauri::command]
fn create_doc(dir: String, name: String, state: State<AppState>) -> Result<String, String> {
    let folder = ensure_inside(Path::new(&dir), &state)?;
    let mut file_name = name.trim().to_string();
    if file_name.is_empty() {
        file_name = "untitled.md".to_string();
    }
    if file_name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')) {
        return Err("文件名包含非法字符".to_string());
    }
    let lower = file_name.to_lowercase();
    if !(lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".txt")) {
        file_name.push_str(".md");
    }
    let target = folder.join(&file_name);
    if target.exists() {
        return Err("同名文件已存在".to_string());
    }
    let stem = Path::new(&file_name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "未命名".to_string());
    let initial = format!("# {stem}\n\n");
    fs::write(&target, initial).map_err(|e| format!("创建失败: {e}"))?;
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
    Ok(display_path(&out))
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
                        let register_cells = vec![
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
                        ];
                        write_excel_row(worksheet, row, &register_cells)?;
                        row += 1;
                        if let Some(fields) = register.get("fields").and_then(|value| value.as_array())
                        {
                            for field in fields {
                                let field_cells = vec![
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
                                ];
                                write_excel_row(worksheet, row, &field_cells)?;
                                row += 1;
                            }
                        }
                    }
                }
            }
        }
    }

    workbook
        .save_to_buffer()
        .map_err(|e| format!("生成 Excel 失败: {e}"))
}

#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
fn read_text_file(path: String, state: State<AppState>) -> Result<String, String> {
    let file = ensure_inside(Path::new(&path), &state)?;
    let meta = fs::metadata(&file).map_err(|e| e.to_string())?;
    if meta.len() > 1024 * 1024 {
        return Err("文件过大".to_string());
    }
    fs::read_to_string(&file).map_err(|e| format!("读取失败: {e}"))
}

#[tauri::command]
fn write_text_file(path: String, content: String, state: State<AppState>) -> Result<(), String> {
    if content.len() > 16 * 1024 * 1024 {
        return Err("内容过大".to_string());
    }
    let requested = PathBuf::from(&path);
    let parent = requested.parent().ok_or("文件路径无效")?;
    ensure_writable_parent(parent, &state)?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目录: {e}"))?;
    }
    let parent = ensure_inside(parent, &state)?;
    let name = requested.file_name().ok_or("文件路径无效")?;
    write_text_atomic(&parent.join(name), &content)
}

#[tauri::command]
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

fn rename_entry(source: &Path, new_name: &str) -> Result<PathBuf, String> {
    let name = validate_entry_name(new_name)?;
    let parent = source.parent().ok_or_else(|| "无法确定所在目录".to_string())?;
    let target = parent.join(&name);
    if target == source {
        return Ok(target);
    }
    if target.exists() {
        return Err("同名文件或文件夹已存在".to_string());
    }
    fs::rename(source, &target).map_err(|e| format!("重命名失败: {e}"))?;
    Ok(target)
}

fn delete_entry(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("读取路径失败: {e}"))?;
    if meta.file_type().is_dir() {
        fs::remove_dir_all(path).map_err(|e| format!("删除文件夹失败: {e}"))
    } else {
        fs::remove_file(path).map_err(|e| format!("删除文件失败: {e}"))
    }
}

#[tauri::command]
fn rename_path(path: String, new_name: String, state: State<AppState>) -> Result<String, String> {
    let source = ensure_inside(Path::new(&path), &state)?;
    let workspace = canonical_workspace(&state)?;
    if source == workspace {
        return Err("不能重命名工作区根目录".to_string());
    }
    let target = rename_entry(&source, &new_name)?;
    Ok(display_path(&target))
}

#[tauri::command]
fn delete_path(path: String, state: State<AppState>) -> Result<(), String> {
    let source = ensure_inside(Path::new(&path), &state)?;
    let workspace = canonical_workspace(&state)?;
    if source == workspace {
        return Err("不能删除工作区根目录".to_string());
    }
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

#[tauri::command]
fn import_file_bytes(
    dir: String,
    name: String,
    data: String,
    state: State<AppState>,
) -> Result<String, String> {
    let dir = ensure_inside(Path::new(&dir), &state)?;
    if !dir.is_dir() {
        return Err("导入目标不是文件夹".to_string());
    }
    let bytes = STANDARD
        .decode(data.as_bytes())
        .map_err(|e| format!("文件内容无效: {e}"))?;
    if bytes.len() > 128 * 1024 * 1024 {
        return Err("文件超过 128 MB，已拒绝导入".to_string());
    }
    let target = unique_import_path(&dir, &name);
    fs::write(&target, bytes).map_err(|e| format!("写入失败: {e}"))?;
    Ok(display_path(&target))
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

#[tauri::command]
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

fn main() {
    std::panic::set_hook(Box::new(|info| {
        let backtrace = std::backtrace::Backtrace::force_capture();
        log_line(&format!("PANIC: {info}\n{backtrace}"));
    }));
    log_line("start");
    let cwd = default_workspace();
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            log_line("second instance callback");
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            log_line("setup: creating window");
            let mut candidates: Vec<PathBuf> = Vec::new();
            match app.path().app_local_data_dir() {
                Ok(dir) => {
                    log_line(&format!("app local data dir: {}", dir.display()));
                    candidates.push(dir.join("webview-data"));
                }
                Err(err) => log_line(&format!("app_local_data_dir error: {err}")),
            }
            candidates.push(std::env::temp_dir().join("techwriter-webview"));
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
                "techwriter-webview-{}",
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
                let window = tauri::WebviewWindowBuilder::new(
                    app,
                    "main",
                    tauri::WebviewUrl::App("index.html".into()),
                )
                .title("TechWriter")
                .inner_size(1440.0, 940.0)
                .min_inner_size(940.0, 600.0)
                .center()
                .data_directory(dir.clone())
                .disable_drag_drop_handler()
                .build();
                match window {
                    Ok(_) => {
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
            log_line("setup ok");
            Ok(())
        })
        .manage(AppState {
            workspace: Mutex::new(cwd),
        })
        .invoke_handler(tauri::generate_handler![
            workspace_root,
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
            write_doc,
            create_doc,
            save_asset,
            read_asset,
            export_html,
            export_file,
            export_regmap_xlsx,
            render_markdown,
            app_version,
            open_url,
            open_path,
            pick_folder,
            read_text_file,
            write_text_file,
            write_binary_file,
            rename_path,
            delete_path,
            import_file_bytes,
            agent::agent_config_get,
            agent::agent_config_set,
            agent::agent_start,
            agent::agent_stop,
            agent::agent_prompt,
            agent::agent_new_session,
            agent::agent_session_list,
            agent::agent_session_resume,
            agent::agent_session_delete,
            agent::agent_session_rename,
            agent::agent_approve,
            agent::agent_answer,
            agent::agent_workspace_context,
            agent::skill_list,
            agent::skill_read,
            agent::skill_save,
            agent::skill_delete,
            agent::skill_restore_builtin,
            git::git_repo_info,
            git::git_status,
            git::git_stage,
            git::git_commit,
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
            profile::profile_get,
            profile::profile_set,
            profile::profile_publish,
            profile::profile_users
        ])
        .run(tauri::generate_context!());
    match result {
        Ok(()) => log_line("run returned ok"),
        Err(err) => log_line(&format!("run returned error: {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
