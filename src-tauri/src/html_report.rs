//! Read-only input for the embedded report viewer. The native side verifies
//! both the selected document and the resolved resource on every request.
use crate::{ssh, AppState};
use std::path::{Path, PathBuf};
use tauri::{ipc::Response, State};

fn kind(file: &str) -> Result<String, String> {
    if file.split('/').any(|s| {
        s.is_empty()
            || s.starts_with('.')
            || s.ends_with([' ', '.'])
            || s.contains([':', '\\', '?', '*', '"', '<', '>', '|'])
            || s.chars().any(char::is_control)
    }) {
        return Err("报告路径无效".into());
    }
    let ext = Path::new(file)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if matches!(
        ext.as_str(),
        "html"
            | "htm"
            | "css"
            | "js"
            | "mjs"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "bmp"
            | "ico"
            | "avif"
            | "svg"
            | "woff"
            | "woff2"
            | "ttf"
            | "otf"
    ) {
        Ok(ext)
    } else {
        Err("不支持的报告资源类型".into())
    }
}

fn local(root: &Path, entry: &Path, file: &str) -> Result<PathBuf, String> {
    let entry = entry
        .canonicalize()
        .map_err(|e| format!("无法打开入口报告：{e}"))?;
    if !entry.starts_with(root) || !entry.is_file() {
        return Err("报告不在当前工作区".into());
    }
    let requested = kind(file)?;
    let dest = root
        .join(file)
        .canonicalize()
        .map_err(|e| format!("报告资源不可用：{e}"))?;
    let rel = dest.strip_prefix(root).map_err(|_| "报告资源超出工作区")?;
    if !dest.is_file() || kind(&rel.to_string_lossy().replace('\\', "/"))? != requested {
        return Err("报告资源类型或位置不匹配".into());
    }
    Ok(dest)
}

#[tauri::command]
pub async fn html_report_read(
    entry: String,
    file: String,
    session_id: Option<String>,
    state: State<'_, AppState>,
    sessions: State<'_, ssh::SshState>,
) -> Result<Response, String> {
    let ext = kind(&file)?;
    let name = entry.rsplit(['/', '\\']).next().unwrap_or_default();
    if !matches!(kind(name)?.as_str(), "html" | "htm") {
        return Err("请选择 HTML 入口文件".into());
    }
    let bytes = if let Some(id) = session_id {
        ssh::report_bytes(&sessions, &id, &entry, &file, &ext).await?
    } else {
        let root = crate::canonical_workspace(&state)?;
        let folder = root.clone();
        let bytes = tauri::async_runtime::spawn_blocking(move || {
            let path = local(&folder, Path::new(&entry), &file)?;
            std::fs::read(path).map_err(|e| format!("读取报告失败：{e}"))
        })
        .await
        .map_err(|e| e.to_string())??;
        if root != crate::canonical_workspace(&state)? {
            return Err("工作区已切换".into());
        }
        bytes
    };
    Ok(Response::new(bytes))
}

pub(crate) fn checked_remote(root: &str, path: &str, ext: &str) -> Result<(), String> {
    let prefix = format!("{}/", root.trim_end_matches('/'));
    let relative = path.strip_prefix(&prefix).ok_or("资源超出远端报告目录")?;
    if kind(relative)? != ext {
        return Err("远端资源类型不匹配".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn report_resource_scope() {
        for bad in [
            "../a.htm",
            "/etc/a.css",
            "C:/report.png",
            "a\\b.png",
            "x//a.css",
            ".git/data.svg",
            "x.txt",
            "x.html:stream",
            "a/../b.html",
        ] {
            assert!(kind(bad).is_err(), "{bad}");
        }
        assert!(checked_remote("/job/report", "/job/report/sub/图表.SVG", "svg").is_ok());
        assert!(checked_remote("/job/report", "/job/reports/main.css", "css").is_err());
        assert!(checked_remote("/job/report", "/job/report/readme.txt", "css").is_err());
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let input = dir.join("index.html");
        std::fs::write(&input, "<p>x</p>").unwrap();
        assert_eq!(local(&dir, &input, "index.html").unwrap(), input);
        assert!(local(&dir, &input, "../index.html").is_err());
        std::fs::remove_file(input).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
