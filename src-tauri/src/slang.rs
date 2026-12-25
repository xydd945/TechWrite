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

/// 工程里的其它源文件：只给路径和正文，编译时和当前文件一起喂给 slang，
/// 否则「本文件例化、定义在别的文件里」的模块会被报成 unknown module。
#[derive(Deserialize)]
pub struct ExtraFile {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub content: String,
}

/// 依次尝试：显式传入 → 环境变量 → PATH。
// The renderer may choose the CLI mode, never an arbitrary executable path.
fn resolve_tool(_tool: Option<&str>) -> Option<PathBuf> {
    if let Ok(t) = std::env::var("DIGWRITE_SLANG") {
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

fn from_path() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "slang.exe" } else { "slang" };
    std::env::split_paths(&std::env::var_os("PATH")?)
        .filter(|d| d.is_absolute())
        .map(|dir| dir.join(exe))
        .find(|path| path.is_file())
}

// Own the complete directory. On cancellation, invalid output and partial
// writes the source copies and all reports share the same lifetime.
struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn run(tool: &Path, flag: &str, path: &str, content: &str) -> Result<String, String> {
    run_multi(tool, flag, path, content, &[]).map(|(output, _)| output)
}

fn file_argument(path: &Path) -> Result<String, String> {
    let name = path.to_string_lossy().replace('\\', "/");
    if name.contains(['\r', '\n', '"', '\0']) {
        return Err("HDL 文件名包含无法写入清单的字符".into());
    }
    Ok(format!("\"{name}\""))
}

fn collect_report(
    mut command: Command,
    dir: &Path,
    limit: std::time::Duration,
) -> Result<String, String> {
    use std::process::Stdio;
    use std::time::{Duration, Instant};
    let report = dir.join("result.json");
    let errors = dir.join("compiler.log");
    let stderr = std::fs::File::create(&errors).map_err(|e| e.to_string())?;
    let mut child = command
        .arg("-")
        .stdin(Stdio::null())
        .stdout(std::fs::File::create(&report).map_err(|e| e.to_string())?)
        .stderr(stderr)
        .spawn()
        .map_err(|e| format!("无法启动本机 Slang，{e}"))?;
    let deadline = Instant::now() + limit;
    let status = loop {
        let error = match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(8));
                continue;
            }
            Ok(None) => format!("本机 Slang 超过 {} 秒，已终止", limit.as_secs()),
            Err(e) => format!("等待本机 Slang 失败，{e}"),
        };
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    };
    // Syntax errors have a non-zero exit code but still produce diagnostics.
    let output = std::fs::read_to_string(&report).unwrap_or_default();
    if output.trim().is_empty() || (!status.success() && output.trim() == "[]") {
        let detail = std::fs::read_to_string(errors).unwrap_or_default();
        return Err(format!(
            "本机 Slang 未产生有效结果（{status}）{}",
            detail.chars().take(512).collect::<String>()
        ));
    }
    Ok(output)
}

fn norm(p: &str) -> String {
    p.replace('/', "\\").to_ascii_lowercase()
}

/// 诊断是否属于当前文件。slang 报的可能是绝对路径，也可能是相对 cwd 的路径，
/// 所以只认「唯一临时目录名 + 文件名」这一段，比前缀更稳。
fn diag_belongs(location: &str, tag: &str) -> bool {
    // tag 形如 "目录名\文件名"，location 形如 "路径:行:列"，带上冒号才排除 top.sv.bak 这类前缀相同的兄弟文件。
    location.is_empty() || norm(location).contains(&format!("{}:", tag))
}

/// 多文件诊断：当前文件 + 工程其它文件一起编译。
/// 返回 (slang 输出, "临时目录名\当前文件名")——slang 打印的是相对 cwd 的路径，
/// 用「唯一的临时目录名 + 文件名」比对才不依赖绝对路径。
fn run_multi(
    tool: &Path,
    flag: &str,
    path: &str,
    content: &str,
    others: &[ExtraFile],
) -> Result<(String, String), String> {
    let dir_name = format!("techwrite_slang_{}", uuid::Uuid::new_v4());
    let root = std::env::temp_dir().join(&dir_name);
    std::fs::create_dir(&root).map_err(|e| format!("建临时目录失败，{e}"))?;
    let scratch = Scratch(root);
    let dir = &scratch.0;
    let mut args = String::new();
    let mut dirs = std::collections::HashSet::new();
    let mut folders = std::collections::HashMap::new();
    let mut used = std::collections::HashSet::new();
    let mut tag = String::new();
    let all = std::iter::once((path, content))
        .chain(others.iter().map(|f| (f.path.as_str(), f.content.as_str())));
    for (i, (path, content)) in all.enumerate() {
        let path = Path::new(path);
        let parent = path.parent().unwrap_or_else(|| Path::new(""));
        let key = norm(&parent.to_string_lossy());
        let index = folders.len();
        let folder = folders
            .entry(key)
            .or_insert_with(|| dir.join(format!("src{index}")));
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("current.sv");
        if name.contains([':', '\0']) {
            return Err("HDL 文件名无效".into());
        }
        let file = folder.join(name);
        if !used.insert(norm(&file.to_string_lossy())) {
            continue;
        }
        std::fs::create_dir_all(&folder).map_err(|e| format!("创建源文件目录失败，{e}"))?;
        std::fs::write(&file, content.as_bytes()).map_err(|e| format!("写入 {name} 失败，{e}"))?;
        if i == 0 {
            tag = format!("{}\\src0\\{}", dir_name, name);
        }
        for d in [folder.as_path(), parent] {
            if d.is_absolute() && dirs.insert(norm(&d.to_string_lossy())) && d.is_dir() {
                args.push_str(&format!("-I {}\n", file_argument(d)?));
            }
        }
        let header = matches!(
            path.extension()
                .and_then(|e| e.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase()
                .as_str(),
            "svh" | "vh"
        );
        if !header || i == 0 {
            args.push_str(&format!("{}\n", file_argument(&file)?));
        }
    }
    // A response file avoids the 32K Windows command-line limit. It is data
    // for Slang only, never interpreted by a shell.
    let list = dir.join("sources.f");
    std::fs::write(&list, args.as_bytes()).map_err(|e| e.to_string())?;
    let mut cmd = hidden(tool);
    cmd.args([
        "-Wno-missing-top",
        "--timescale",
        "1ns/1ps",
        "--diag-column-unit",
        "byte",
        "--error-limit",
        "0",
        "-f",
    ])
    .arg(list)
    .arg(flag);
    let output = collect_report(cmd, dir, std::time::Duration::from_secs(60))?;
    Ok((output, tag))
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
    others: Option<Vec<ExtraFile>>,
    tool: Option<String>,
) -> Result<Vec<SlangDiag>, String> {
    // 分析要起子进程，放阻塞线程池，别卡住 UI 线程。
    let others = others.unwrap_or_default();
    let joined =
        tauri::async_runtime::spawn_blocking(move || lint_impl(path, content, others, tool)).await;
    joined.map_err(|e| format!("slang 检查任务失败: {}", e))?
}

fn lint_impl(
    path: String,
    content: String,
    others: Vec<ExtraFile>,
    tool: Option<String>,
) -> Result<Vec<SlangDiag>, String> {
    let bin = resolve_tool(tool.as_deref())
        .ok_or_else(|| "未找到 slang，可设置 DIGWRITE_SLANG 指向 slang 可执行文件".to_string())?;
    let (raw, tag) = run_multi(&bin, "--diag-json", &path, &content, &others)?;
    let tag = norm(&tag);
    let payload = slice_json(&raw, '[', ']');
    let raws: Vec<RawDiag> =
        serde_json::from_str(&payload).map_err(|e| format!("无法解析 Slang 诊断，{e}"))?;
    let mut out = Vec::with_capacity(raws.len());
    let lines: Vec<_> = content.split('\n').collect();
    for d in raws {
        // 只留当前文件的诊断：别的文件的行号对不上编辑器，画出来是错的。
        if !diag_belongs(&d.location, &tag) {
            continue;
        }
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
        col = editor_col(&lines, line, col);
        end_col = editor_col(&lines, end_line, end_col);
        out.push(SlangDiag {
            severity: if d.severity.is_empty() {
                "error".into()
            } else {
                d.severity
            },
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

fn editor_col(lines: &[&str], line: u32, col: u32) -> u32 {
    let Some(text) = lines.get(line.wrapping_sub(1) as usize) else {
        return col;
    };
    let mut at = (col.saturating_sub(1) as usize).min(text.len());
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    1 + text[..at].encode_utf16().count() as u32
}

fn collect(node: &Value, scope: &str, out: &mut Vec<SlangSymbol>) {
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
            scope: if scope.is_empty() {
                String::from("$root")
            } else {
                scope.to_string()
            },
        });
    }
    let next_scope = if !name.is_empty() { name } else { scope };
    for key in ["members", "body", "items"] {
        match node.get(key) {
            Some(Value::Array(arr)) => {
                for child in arr {
                    collect(child, next_scope, out);
                }
            }
            Some(child @ Value::Object(_)) => collect(child, next_scope, out),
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
    let joined =
        tauri::async_runtime::spawn_blocking(move || symbols_impl(path, content, tool)).await;
    joined.map_err(|e| format!("slang 符号任务失败: {}", e))?
}

fn symbols_impl(
    path: String,
    content: String,
    tool: Option<String>,
) -> Result<Vec<SlangSymbol>, String> {
    let bin = resolve_tool(tool.as_deref())
        .ok_or_else(|| "未找到 slang，可设置 DIGWRITE_SLANG 指向 slang 可执行文件".to_string())?;
    let raw = run(&bin, "--ast-json", &path, &content)?;
    let payload = slice_json(&raw, '{', '}');
    let root: Value =
        serde_json::from_str(&payload).map_err(|e| format!("解析 AST 失败: {}", e))?;
    let mut out = Vec::new();
    if let Some(design) = root.get("design") {
        collect(design, "", &mut out);
    }
    // 同名去重，保留第一次出现的（外层作用域优先）。
    let mut seen = std::collections::HashSet::new();
    out.retain(|s| seen.insert(format!("{}@{}", s.name, s.scope)));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tool() -> Option<PathBuf> {
        resolve_tool(None)
    }

    fn scratch(tag: &str) -> PathBuf {
        let mut d = std::env::temp_dir();
        d.push(format!(
            "techwrite_slang_test_{}_{}",
            std::process::id(),
            tag
        ));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    const SUB: &str = "module sub(input logic a, output logic y); assign y = ~a; endmodule\n";
    const TOP: &str =
        "module top(input logic a, output logic y); sub u_sub(.a(a), .y(y)); endmodule\n";

    #[test]
    fn long_response_file_separates_same_named_modules_and_header_copies() {
        if tool().is_none() {
            return;
        }
        let base = scratch("wide");
        let root = Scratch(base);
        let main = root.0.join("芯片 示例").join("main.sv");
        let mut others: Vec<_> = (0..480)
            .map(|i| ExtraFile {
                path: root
                    .0
                    .join(format!("逻辑 {i}"))
                    .join("lane.sv")
                    .to_string_lossy()
                    .into_owned(),
                content: format!("module lane{i}(); endmodule"),
            })
            .collect();
        others.push(ExtraFile {
            path: main
                .with_file_name("check.svh")
                .to_string_lossy()
                .into_owned(),
            content: "\x60define INST lane479 u();\n".into(),
        });
        let diags = lint_impl(
            main.to_string_lossy().into_owned(),
            "\x60include \"check.svh\"\nmodule top; lane0 f(); \x60INST endmodule\n".into(),
            others,
            None,
        )
        .unwrap();
        assert!(diags.is_empty(), "{diags:?}");
    }

    #[test]
    fn cli_column_accounts_for_cjk_and_surrogate_pairs() {
        let line = "  /*中文🐳*/ missing x();";
        let want = 1 + line.split("missing").next().unwrap().encode_utf16().count() as u32;
        assert_eq!(
            editor_col(&[line], 1, line.find("missing").unwrap() as u32 + 1),
            want
        );
        if tool().is_none() {
            return;
        }
        let rows = lint_impl(
            "demo.sv".into(),
            format!("module demo;\n{line}\nendmodule"),
            vec![],
            None,
        )
        .unwrap();
        let diag = rows.iter().find(|d| d.code == "UnknownModule").unwrap();
        assert_eq!(diag.col, want);
        assert_eq!(diag.end_col, diag.col + 7);
    }

    #[test]
    fn cli_ast_returns_live_symbols() {
        if tool().is_none() {
            return;
        }
        let symbols = symbols_impl(
            "demo.sv".into(),
            "module top(input logic enable, output logic valid);assign valid=enable;endmodule"
                .into(),
            None,
        )
        .unwrap();
        assert!(symbols.iter().any(|s| s.name == "enable"));
    }

    #[test]
    fn single_file_cannot_see_other_modules() {
        let Some(_bin) = tool() else {
            eprintln!("skip: slang not found");
            return;
        };
        let dir = scratch("solo");
        let top = dir.join("top.sv");
        std::fs::write(&top, TOP).unwrap();
        let diags = lint_impl(top.to_string_lossy().into(), TOP.to_string(), vec![], None).unwrap();
        assert!(!diags.is_empty(), "单独一个文件应当报 unknown module");
        assert!(
            diags.iter().any(|d| d.message.contains("sub")),
            "{:?}",
            diags
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn companions_resolve_instantiated_module() {
        let Some(_bin) = tool() else {
            eprintln!("skip: slang not found");
            return;
        };
        let dir = scratch("pair");
        let top = dir.join("top.sv");
        let sub = dir.join("sub.sv");
        std::fs::write(&top, TOP).unwrap();
        std::fs::write(&sub, SUB).unwrap();
        let others = vec![ExtraFile {
            path: sub.to_string_lossy().into(),
            content: SUB.to_string(),
        }];
        let diags = lint_impl(top.to_string_lossy().into(), TOP.to_string(), others, None).unwrap();
        assert!(diags.is_empty(), "带上 sub.sv 之后不该再报错：{:?}", diags);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn diagnostics_from_other_files_are_dropped() {
        let Some(_bin) = tool() else {
            eprintln!("skip: slang not found");
            return;
        };
        let dir = scratch("filter");
        let top = dir.join("top.sv");
        let broken = dir.join("broken.sv");
        let bad = "module broken(; endmodule\n";
        std::fs::write(&top, SUB).unwrap();
        std::fs::write(&broken, bad).unwrap();
        let others = vec![ExtraFile {
            path: broken.to_string_lossy().into(),
            content: bad.to_string(),
        }];
        let diags = lint_impl(top.to_string_lossy().into(), SUB.to_string(), others, None).unwrap();
        assert!(
            diags.is_empty(),
            "别的文件的语法错误不该画到当前文件上：{:?}",
            diags
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod filter_tests {
    use super::*;

    fn tag() -> String {
        norm("techwrite_slang_42_99\\top.sv")
    }

    #[test]
    fn absolute_and_relative_locations_both_match() {
        assert!(diag_belongs(
            "C:\\Users\\x\\AppData\\Local\\Temp\\TECHWRITE_SLANG_42_99\\TOP.SV:2:3",
            &tag()
        ));
        assert!(diag_belongs(
            "..\\AppData\\Local\\Temp\\techwrite_slang_42_99\\top.sv:2:3",
            &tag()
        ));
        assert!(diag_belongs(
            "C:/Users/x/AppData/Local/Temp/techwrite_slang_42_99/top.sv:2:3",
            &tag()
        ));
    }

    #[test]
    fn sibling_files_in_same_dir_are_rejected() {
        assert!(!diag_belongs(
            "..\\Temp\\techwrite_slang_42_99\\sub.sv:1:1",
            &tag()
        ));
        assert!(!diag_belongs(
            "..\\Temp\\techwrite_slang_42_99\\top.sv.bak:1:1",
            &tag()
        ));
        assert!(!diag_belongs("top.sv:1:1", &tag()));
    }
}

#[cfg(test)]
mod include_tests {
    use super::*;

    /// 当前文件在临时目录里被编译，`include 必须靠源文件真实目录（-I）才找得到。
    #[test]
    fn include_resolves_against_real_source_dir() {
        let Some(_bin) = resolve_tool(None) else {
            eprintln!("skip: slang not found");
            return;
        };
        let dir = std::env::temp_dir().join(format!("techwrite_slang_inc_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("defs.vh"), "`define WIDTH 8\n").unwrap();
        let src = "`include \"defs.vh\"\nmodule inc_use(input logic [`WIDTH-1:0] a, output logic [`WIDTH-1:0] y);\n  assign y = a;\nendmodule\n";
        let file = dir.join("use.sv");
        std::fs::write(&file, src).unwrap();

        let diags =
            lint_impl(file.to_string_lossy().into(), src.to_string(), vec![], None).unwrap();
        assert!(diags.is_empty(), "include 没解析到：{:?}", diags);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
