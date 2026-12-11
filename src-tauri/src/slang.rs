//! slang 语言服务：SystemVerilog 诊断与符号补全。
//!
//! 走 MikePopoloski/slang 的 CLI（`--diag-json` / `--ast-json`），把当前编辑器内容写到
//! 临时文件后分析，不依赖磁盘上的已保存版本，因此未保存的改动也能即时检查。
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// GUI 进程（无控制台）拉起控制台子程序时会新分配一个黑窗，
/// 统一带 CREATE_NO_WINDOW，否则每敲一次代码就闪一次 cmd。
fn hidden(exe: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(exe);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    cmd
}

#[derive(Serialize, Clone, Debug)]
pub struct SlangDiag {
    pub severity: String,
    pub message: String,
    pub code: String,
    pub line: u32,
    pub col: u32,
    pub end_line: u32,
    pub end_col: u32,
}

#[derive(Serialize, Clone, Debug)]
pub struct SlangSymbol {
    pub name: String,
    pub kind: String,
    #[serde(rename = "type")]
    pub ty: String,
    pub scope: String,
}

#[derive(Deserialize)]
struct RawPos {
    line: u32,
    column: u32,
}

#[derive(Deserialize)]
struct RawRange {
    start: RawPos,
    end: RawPos,
}

#[derive(Deserialize)]
struct RawDiag {
    #[serde(default)]
    severity: String,
    #[serde(default)]
    message: String,
    #[serde(default)]
    code: String,
    #[serde(default)]
    location: String,
    #[serde(default)]
    ranges: Vec<RawRange>,
}

/// 依次尝试：显式传入 → 环境变量 → PATH。
fn resolve_tool(tool: Option<&str>) -> Option<PathBuf> {
    if let Some(t) = tool {
        let p = PathBuf::from(t);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(t) = std::env::var("TECHWRITE_SLANG") {
        let p = PathBuf::from(t);
        if p.is_file() {
            return Some(p);
        }
    }
    // 从可执行文件所在目录向上找项目的 .toolchain/slang/（开发态与打包态都适用）。
    let name = if cfg!(windows) { "slang.exe" } else { "slang" };
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(|p| p.to_path_buf());
        for _ in 0..6 {
            let Some(d) = dir else { break };
            for rel in [".toolchain/slang/", "toolchain/slang/"] {
                let cand = d.join(rel).join(name);
                if cand.is_file() {
                    return Some(cand);
                }
            }
            dir = d.parent().map(|p| p.to_path_buf());
        }
    }
    from_path()
}

/// PATH 探测结果缓存：只跑一次 `slang --version`，避免每次诊断都多起一个进程。
fn from_path() -> Option<PathBuf> {
    static CACHE: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
    CACHE
        .get_or_init(|| {
            let exe = if cfg!(windows) { "slang.exe" } else { "slang" };
            hidden(Path::new(exe))
                .arg("--version")
                .output()
                .ok()
                .filter(|o| o.status.success())
                .map(|_| PathBuf::from(exe))
        })
        .clone()
}

fn temp_file(path: &str) -> PathBuf {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| !e.is_empty())
        .unwrap_or("sv");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut p = std::env::temp_dir();
    p.push(format!("techwrite_slang_{}_{}.{}", std::process::id(), stamp, ext));
    p
}

fn run(tool: &Path, flag: &str, path: &str, content: &str) -> Result<String, String> {
    let tmp = temp_file(path);
    std::fs::write(&tmp, content.as_bytes()).map_err(|e| format!("写临时文件失败: {}", e))?;
    // 编辑器里打开的常是 package / 片段，没有顶层模块是常态，别报噪音。
    let out = hidden(tool)
        .arg(flag)
        .arg("-")
        .arg("-Wno-missing-top")
        .arg(&tmp)
        .output();
    let _ = std::fs::remove_file(&tmp);
    let out = out.map_err(|e| format!("执行 slang 失败: {}", e))?;
    // 语法错误时 slang 返回非 0，但诊断 JSON 仍然完整，照常解析。
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// slang 把 JSON 夹在 "Top level design units" 和 "Build failed" 之间，取最外层括号区间。
fn slice_json(raw: &str, open: char, close: char) -> String {
    match (raw.find(open), raw.rfind(close)) {
        (Some(a), Some(b)) if b > a => raw[a..=b].to_string(),
        _ => format!("{}{}", open, close),
    }
}

#[tauri::command]
pub async fn slang_lint(
    path: String,
    content: String,
    tool: Option<String>,
) -> Result<Vec<SlangDiag>, String> {
    // 分析要起子进程，放阻塞线程池，别卡住 UI 线程。
    let joined = tauri::async_runtime::spawn_blocking(move || lint_impl(path, content, tool)).await;
    joined.map_err(|e| format!("slang 检查任务失败: {}", e))?
}

fn lint_impl(path: String, content: String, tool: Option<String>) -> Result<Vec<SlangDiag>, String> {
    let bin = resolve_tool(tool.as_deref())
        .ok_or_else(|| "未找到 slang，可设置 TECHWRITE_SLANG 指向 slang 可执行文件".to_string())?;
    let raw = run(&bin, "--diag-json", &path, &content)?;
    let payload = slice_json(&raw, '[', ']');
    let raws: Vec<RawDiag> = serde_json::from_str(&payload).unwrap_or_default();
    let mut out = Vec::with_capacity(raws.len());
    for d in raws {
        let (mut line, mut col, mut end_line, mut end_col) = (0u32, 0u32, 0u32, 0u32);
        if let Some(r) = d.ranges.first() {
            line = r.start.line;
            col = r.start.column;
            end_line = r.end.line;
            end_col = r.end.column;
        } else if !d.location.is_empty() {
            // 回退：从 "file:line:col" 右侧拆（Windows 盘符带冒号，必须 rsplit）。
            let parts: Vec<&str> = d.location.rsplitn(3, ':').collect();
            if parts.len() == 3 {
                col = parts[0].trim().parse().unwrap_or(0);
                line = parts[1].trim().parse().unwrap_or(0);
                end_line = line;
                end_col = col + 1;
            }
        }
        out.push(SlangDiag {
            severity: if d.severity.is_empty() { "error".into() } else { d.severity },
            message: d.message,
            code: d.code,
            line,
            col,
            end_line,
            end_col,
        });
    }
    Ok(out)
}

fn collect(node: &Value, scope: &str, depth: usize, out: &mut Vec<SlangSymbol>) {
    if depth > 12 {
        return;
    }
    let kind = node.get("kind").and_then(|v| v.as_str()).unwrap_or("");
    let name = node.get("name").and_then(|v| v.as_str()).unwrap_or("");
    if !name.is_empty()
        && !kind.is_empty()
        && kind != "InstanceBody"
        && kind != "CompilationUnit"
        && kind != "Root"
        && name != "$root"
    {
        let ty = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
        out.push(SlangSymbol {
            name: name.to_string(),
            kind: kind.to_string(),
            ty: ty.to_string(),
            scope: if scope.is_empty() { String::from("$root") } else { scope.to_string() },
        });
    }
    let next_scope = if !name.is_empty() { name } else { scope };
    for key in ["members", "body", "items"] {
        match node.get(key) {
            Some(Value::Array(arr)) => {
                for child in arr {
                    collect(child, next_scope, depth + 1, out);
                }
            }
            Some(child @ Value::Object(_)) => collect(child, next_scope, depth + 1, out),
            _ => {}
        }
    }
}

#[tauri::command]
pub async fn slang_symbols(
    path: String,
    content: String,
    tool: Option<String>,
) -> Result<Vec<SlangSymbol>, String> {
    let joined = tauri::async_runtime::spawn_blocking(move || symbols_impl(path, content, tool)).await;
    joined.map_err(|e| format!("slang 符号任务失败: {}", e))?
}

fn symbols_impl(path: String, content: String, tool: Option<String>) -> Result<Vec<SlangSymbol>, String> {
    let bin = resolve_tool(tool.as_deref())
        .ok_or_else(|| "未找到 slang，可设置 TECHWRITE_SLANG 指向 slang 可执行文件".to_string())?;
    let raw = run(&bin, "--ast-json", &path, &content)?;
    let payload = slice_json(&raw, '{', '}');
    let root: Value = serde_json::from_str(&payload).map_err(|e| format!("解析 AST 失败: {}", e))?;
    let mut out = Vec::new();
    if let Some(design) = root.get("design") {
        collect(design, "", 0, &mut out);
    }
    // 同名去重，保留第一次出现的（外层作用域优先）。
    let mut seen = std::collections::HashSet::new();
    out.retain(|s| seen.insert(format!("{}@{}", s.name, s.scope)));
    Ok(out)
}
