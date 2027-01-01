//! Text files reached from MCP are rooted at the active project. Avoid
//! resolving model-supplied paths through reparse points or hidden stores.
use super::{json, CallResult, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn allowed(name: &str) -> bool {
    let key = name.to_ascii_lowercase();
    !name.is_empty()
        && !name.ends_with(['.', ' '])
        && !name.chars().any(char::is_control)
        && !name.contains([':', '/', '\\', '*', '?', '"', '<', '>', '|'])
        && !matches!(
            key.as_str(),
            ".git"
                | ".svn"
                | ".hg"
                | ".ssh"
                | ".digwriter"
                | ".gnupg"
                | ".aws"
                | ".dsh"
                | ".codex"
                | ".claw"
                | ".npmrc"
                | ".netrc"
                | "_netrc"
                | "credentials"
                | "credentials.json"
                | "id_rsa"
                | "id_ed25519"
        )
        && !key.starts_with(".env")
        && !key.starts_with(".digwriter-")
        && !matches!(
            key.rsplit('.').next(),
            Some("pem" | "key" | "pfx" | "p12" | "kdbx" | "jks" | "cer")
        )
        && !matches!(
            key.split('.').next(),
            Some(
                "con"
                    | "prn"
                    | "aux"
                    | "nul"
                    | "com1"
                    | "com2"
                    | "com3"
                    | "com4"
                    | "com5"
                    | "com6"
                    | "com7"
                    | "com8"
                    | "com9"
                    | "lpt1"
                    | "lpt2"
                    | "lpt3"
                    | "lpt4"
                    | "lpt5"
                    | "lpt6"
                    | "lpt7"
                    | "lpt8"
                    | "lpt9"
            )
        )
}
fn link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}
fn resolve(root: &Path, name: &str, create: bool) -> Result<PathBuf, String> {
    let mut path = root.to_owned();
    let mut segments = name.split(['/', '\\']).peekable();
    while let Some(seg) = segments.next() {
        if !allowed(seg) {
            return Err("需要工程内的相对路径，不能包含回退、私有配置或凭据目录".into());
        }
        path.push(seg);
        match fs::symlink_metadata(&path) {
            Ok(meta) if link(&meta) => return Err("不能通过链接访问工作区文件".into()),
            Ok(_) => {}
            Err(e)
                if e.kind() == std::io::ErrorKind::NotFound
                    && create
                    && segments.peek().is_none() =>
            {
                return Ok(path)
            }
            Err(e) => return Err(format!("找不到文件或父目录，请先检查工程树。{e}")),
        }
    }
    let canonical = path.canonicalize().map_err(|e| e.to_string())?;
    if !canonical.starts_with(root)
        || canonical
            .strip_prefix(root)
            .unwrap()
            .components()
            .any(|c| !allowed(&c.as_os_str().to_string_lossy()))
    {
        return Err("文件不在允许的工程路径内".into());
    }
    Ok(canonical)
}
fn is_text(file: &Path) -> bool {
    let ext = file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    crate::TEXT_EXTENSIONS.contains(&ext.as_str())
        || matches!(
            ext.as_str(),
            "log"
                | "rst"
                | "s"
                | "asm"
                | "coe"
                | "mif"
                | "hex"
                | "do"
                | "vvp"
                | "xci"
                | "xdc"
                | "mdx"
                | "html"
                | "htm"
                | "hxx"
                | "zig"
        )
        || matches!(
            file.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str(),
            "makefile"
                | "gnumakefile"
                | "readme"
                | "license"
                | "dockerfile"
                | ".editorconfig"
                | ".gitignore"
        )
}
fn revision(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}
fn integer(input: &Value, key: &str, default: usize) -> usize {
    input[key]
        .as_u64()
        .and_then(|v| usize::try_from(v).ok())
        .unwrap_or(default)
}
fn page(text: &str, args: &Value) -> CallResult {
    let line = integer(args, "line", 1).max(1);
    let column = integer(args, "column", 1).max(1);
    let count = integer(args, "count", 160).clamp(1, 400);
    let mut parts = text.split('\n').skip(line - 1).peekable();
    let mut batch = String::new();
    let mut next_line = None;
    let mut next_col = None;
    for i in 0..count {
        let Some(value) = parts.next() else {
            break;
        };
        let value = if i == 0 && column > 1 {
            let pos = value
                .char_indices()
                .map(|(p, _)| p)
                .chain(std::iter::once(value.len()))
                .nth(column - 1)
                .ok_or("列号超出范围")?;
            &value[pos..]
        } else {
            value
        };
        if i > 0 {
            batch.push('\n');
        }
        if value.len() + batch.len() > 32000 {
            let mut end = 32000usize.saturating_sub(batch.len());
            while !value.is_char_boundary(end) {
                end -= 1;
            }
            batch.push_str(&value[..end]);
            next_line = Some(line + i);
            next_col = Some(if i == 0 { column } else { 1 } + value[..end].chars().count());
            break;
        }
        batch.push_str(value);
        if i + 1 == count && parts.peek().is_some() {
            next_line = Some(line + count);
        }
    }
    Ok(json!({"line":line,"column":column,"text":batch,"nextLine":next_line,"nextColumn":next_col}))
}
fn preview(a: &str, b: &str) -> Value {
    let mut old = a.split('\n');
    let mut new = b.split('\n');
    let mut line = 1;
    loop {
        let x = old.next();
        let y = new.next();
        if x != y || x.is_none() {
            fn part<'a>(v: Option<&'a str>, it: std::str::Split<'a, char>) -> String {
                v.into_iter()
                    .chain(it)
                    .take(14)
                    .map(|s| s.chars().take(340).collect::<String>())
                    .collect::<Vec<_>>()
                    .join("\n")
            }
            return json!({"firstLine":line,"before":part(x,old),"after":part(y,new),"changed":x!=y,"bytes":b.len()});
        }
        line += 1;
    }
}

pub(super) fn operate(
    root: &Path,
    tool: &str,
    args: &Value,
    apply: bool,
    live: impl Fn() -> bool,
) -> CallResult {
    if !live() {
        return Err("工程权限已撤销".into());
    }
    let name = args["path"].as_str().unwrap_or_default();
    if tool == "files" {
        let dir = if name.is_empty() || name == "." {
            root.to_path_buf()
        } else {
            resolve(root, name, false)?
        };
        let term = args["query"].as_str().unwrap_or_default().to_lowercase();
        let start = integer(args, "offset", 0);
        let mut rows = Vec::new();
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
            let Some(s) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            if !allowed(&s) || !s.to_lowercase().contains(&term) {
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                continue;
            };
            if !link(&meta) {
                rows.push((!meta.is_dir(), s, meta.len()));
            }
        }
        rows.sort_unstable();
        let count = rows.len();
        let entries=rows.into_iter().skip(start).take(160).map(|(file,name,size)|json!({"name":name,"directory":!file,"size":if file{Some(size)}else{None}})).collect::<Vec<_>>();
        return Ok(
            json!({"entries":entries,"total":count,"nextOffset":(start+entries.len()<count).then_some(start+entries.len())}),
        );
    }
    let file = resolve(root, name, tool == "write_file")?;
    if tool == "open_file" {
        if !file.is_file() {
            return Err("请选择文件".into());
        }
        let ext = file
            .extension()
            .and_then(|v| v.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !is_text(&file)
            && !matches!(
                ext.as_str(),
                "pdf" | "vcd" | "fst" | "fsdb" | "drawio" | "cir" | "png" | "jpg" | "jpeg" | "webp"
            )
        {
            return Err("不通过工作台接口启动外部文件".into());
        }
        return Ok(json!({"path":crate::display_path(&file)}));
    }
    if !is_text(&file) {
        return Err("请指定工作区中的文本、代码或工程文档".into());
    }
    let disk = match fs::read_to_string(&file) {
        Ok(v) if v.contains('\0') => return Err("无法按文本操作二进制文件".into()),
        Ok(v) => Some(v),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && tool == "write_file" => None,
        Err(e) => return Err(format!("无法读取 UTF-8 文件。{e}")),
    };
    let normalized = crate::normalize_newlines(
        disk.as_deref()
            .unwrap_or_default()
            .trim_start_matches('\u{feff}'),
    );
    let prior = disk.as_deref().map(revision);
    if tool == "read_file" {
        let mut result = page(&normalized, args)?;
        result["revision"] = json!(prior);
        result["path"] = json!(name);
        return Ok(result);
    }
    if !matches!(tool, "write_file" | "replace_text") {
        return Err("不支持的文件操作".into());
    }
    if prior.as_deref() != args.get("revision").and_then(Value::as_str) {
        return Err(
            "磁盘版本与请求不一致。请先 read_file，使用返回的 revision，不能覆盖外部修改".into(),
        );
    }
    let content = if tool == "write_file" {
        args["content"]
            .as_str()
            .ok_or("缺少完整文件内容")?
            .to_owned()
    } else {
        let before = args["before"].as_str().ok_or("缺少原文")?;
        if before.is_empty()
            || !normalized.contains(before)
            || normalized.find(before) != normalized.rfind(before)
        {
            return Err("原文需要唯一匹配，请提供更多行作为上下文".into());
        }
        normalized.replacen(before, args["after"].as_str().ok_or("缺少替换文本")?, 1)
    };
    if content.contains('\0') {
        return Err("不能向文本文件写入 NUL".into());
    }
    if !apply {
        return Ok(
            json!({"path":crate::display_path(&file),"create":disk.is_none(),"change":preview(&normalized,&content)}),
        );
    }
    if !live() || resolve(root, name, tool == "write_file")? != file {
        return Err("工程或授权已变化，本次写入已取消".into());
    }
    if let Some(old) = disk.as_ref() {
        crate::document_io::checked(&file, &content, old, false)?;
    } else {
        crate::document_io::create(&file, content.as_bytes())?;
    }
    let actual = fs::read_to_string(&file).map_err(|_| "已写入但无法读取结果，请核对文件")?;
    Ok(
        json!({"path":name,"created":disk.is_none(),"revision":revision(&actual),"bytes":actual.len()}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn create_read_patch_preserve_and_reject_conflicts() {
        let root = std::env::temp_dir().join(format!("agent-files-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let op = |n, a| operate(&root, n, &a, true, || true);
        let new = json!({"path":"test.sv","content":"\u{feff}module m;\r\nendmodule\r\n"});
        assert!(op("write_file", new.clone()).unwrap()["created"] == true);
        assert!(op("write_file", new).is_err());
        let first = op("read_file", json!({"path":"test.sv","count":1})).unwrap();
        assert_eq!(first["text"], "module m;");
        assert_eq!(first["nextLine"], 2);
        let args = json!({"path":"test.sv","before":"module m;","after":"module top;","revision":first["revision"]});
        assert!(operate(&root, "replace_text", &args, true, || false).is_err());
        assert_eq!(
            operate(&root, "replace_text", &args, false, || true).unwrap()["change"]["firstLine"],
            1
        );
        op("replace_text", args.clone()).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("test.sv")).unwrap(),
            "\u{feff}module top;\r\nendmodule\r\n"
        );
        assert!(op("replace_text", args).is_err());
        for p in [
            "..",
            "../outside.md",
            "C:/outside.md",
            "//host/name",
            ".git/config",
            ".ssh/id_ed25519",
            ".env.local",
            "con.txt",
            "folder/file:zone",
            "a/./b",
        ] {
            assert!(resolve(&root, p, true).is_err(), "{p}");
        }
        fs::remove_file(root.join("test.sv")).unwrap();
        fs::remove_dir(root).unwrap();
    }
    #[test]
    fn long_unicode_line_has_a_continuation_point() {
        let body = "测".repeat(11001);
        let a = page(&body, &json!({})).unwrap();
        let b = page(
            &body,
            &json!({"line":a["nextLine"],"column":a["nextColumn"]}),
        )
        .unwrap();
        assert_eq!(
            format!(
                "{}{}",
                a["text"].as_str().unwrap(),
                b["text"].as_str().unwrap()
            ),
            body
        );
    }
}
