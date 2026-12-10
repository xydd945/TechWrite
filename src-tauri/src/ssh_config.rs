//! 让本机 OpenSSH **默认**带 X11 转发：维护 `%USERPROFILE%\.ssh\config` 里的托管块。
//!
//! 为什么需要这一层：Windows 上没有 `xauth`，`ssh -X`（untrusted 模式）必然失败
//! （实测 `untrusted X11 forwarding setup failed: xauth key data not generated`，
//! 远端连 `DISPLAY` 都拿不到），只有 `ssh -Y`（trusted）能工作——客户端会用
//! 「fake authentication data」照样把显示接回本机 X Server。而用户手动
//! `ssh 某台机器` 时不会记得敲 `-Y`。把下面两行写进 `Host *` 后，普通
//! `ssh host` 就自动带上 X11 转发，这就是 MobaXterm 那种「不用管 DISPLAY」的观感。
//!
//! 两个容易踩的点：
//! * 托管块必须放在文件**最前面**——ssh_config 的语义是「每个参数以第一个命中的
//!   值为准」（first obtained value wins），放末尾会被用户已有的 `Host *` 段覆盖；
//! * 改动前留备份 `config.techwrite.bak`，块首尾带标记，删块时按标记整体摘掉，
//!   不会碰用户自己的配置。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// 托管块起始标记（删除/替换时按它定位）。
pub const BEGIN: &str = "# >>> techwrite x11 >>>";
/// 托管块结束标记。
pub const END: &str = "# <<< techwrite x11 <<<";

/// 托管块正文（行尾统一用 `\n`，写盘时再跟着原文件风格换）。
fn managed_block() -> String {
    format!(
        "{BEGIN}\n\
         # 由 TechWrite 维护：让普通 ssh 自动转发 X11（Windows 无 xauth，只能 trusted 模式）。\n\
         # 不需要时整块删掉即可；启动前设 TECHWRITE_NO_SSH_CONFIG=1 可让 TechWrite 不再写它。\n\
         Host *\n\
         \x20   ForwardX11 yes\n\
         \x20   ForwardX11Trusted yes\n\
         {END}\n"
    )
}

/// `~/.ssh/config` 的路径：优先 `%USERPROFILE%`，回退 `%HOME%`。
pub fn config_path() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)?;
    Some(home.join(".ssh").join("config"))
}

/// 文件用的换行风格：原文件是 CRLF 就跟着用 CRLF，否则 `\n`。
fn newline_of(text: &str) -> &'static str {
    if text.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

/// 摘掉文本里所有托管块（含标记行）。块外的内容逐字保留。
fn strip_managed_block(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut inside = false;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if !inside && trimmed.trim() == BEGIN {
            inside = true;
            continue;
        }
        if inside {
            if trimmed.trim() == END {
                inside = false;
            }
            continue;
        }
        out.push_str(line);
    }
    out
}

/// 给定现有 config 内容，算出「已就绪」时应有的完整内容（块置顶 + 原内容）。
fn with_block_at_top(existing: &str) -> String {
    let nl = newline_of(existing);
    let body = managed_block()
        .trim_end_matches('\n')
        .split('\n')
        .collect::<Vec<_>>()
        .join(nl);
    let rest = strip_managed_block(existing);
    let rest = rest.trim_start_matches('\n');
    if rest.is_empty() {
        format!("{body}{nl}")
    } else {
        format!("{body}{nl}{rest}")
    }
}

/// 判断现有内容是否已经「块在最前面、且内容一致」。
fn is_ready(existing: &str) -> bool {
    let head = existing.trim_start_matches(['\u{feff}', '\r', '\n']);
    if !head.starts_with(BEGIN) {
        return false;
    }
    // 块内必须真的是我们那两行，避免用户手改后我们不认。
    let block = head.split(END).next().unwrap_or("");
    block.contains("ForwardX11 yes") && block.contains("ForwardX11Trusted yes")
}

fn write_atomic(path: &Path, contents: &str) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("techwrite.tmp");
    fs::write(&tmp, contents.as_bytes())?;
    fs::rename(&tmp, path)?;
    Ok(())
}

/// 确保托管块就位。
///
/// 返回 `Ok(true)` = 这次真的写了盘；`Ok(false)` = 本来就就绪 / 被环境变量关掉。
/// 关掉开关：`TECHWRITE_NO_SSH_CONFIG=1`。
pub fn ensure() -> Result<bool, String> {
    if std::env::var_os("TECHWRITE_NO_SSH_CONFIG").is_some() {
        return Ok(false);
    }
    let path = config_path().ok_or_else(|| "找不到用户目录（USERPROFILE / HOME 都为空）".to_string())?;
    let existing = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(err) if err.kind() == io::ErrorKind::NotFound => String::new(),
        Err(err) => return Err(format!("读取 {} 失败：{err}", path.display())),
    };
    if is_ready(&existing) {
        return Ok(false);
    }
    if !existing.trim().is_empty() {
        let backup = path.with_extension("techwrite.bak");
        fs::write(&backup, existing.as_bytes())
            .map_err(|err| format!("备份 {} 失败：{err}", backup.display()))?;
    }
    write_atomic(&path, &with_block_at_top(&existing))
        .map_err(|err| format!("写入 {} 失败：{err}", path.display()))?;
    Ok(true)
}

/// 摘掉托管块（用户不想让 ssh 默认转发时用；也可作程序化撤销入口）。
///
/// `Ok(true)` = 摘掉了；`Ok(false)` = 原本就没有。
#[allow(dead_code)]
pub fn remove() -> Result<bool, String> {
    let path = match config_path() {
        Some(path) => path,
        None => return Ok(false),
    };
    let existing = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(err) => return Err(format!("读取 {} 失败：{err}", path.display())),
    };
    if !existing.contains(BEGIN) {
        return Ok(false);
    }
    let stripped = strip_managed_block(&existing);
    write_atomic(&path, &stripped).map_err(|err| format!("写入 {} 失败：{err}", path.display()))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn block_is_prepended_and_keeps_user_config() {
        let user = "Host build\n    HostName 10.0.0.5\n";
        let out = with_block_at_top(user);
        assert!(out.starts_with(BEGIN), "托管块必须在最前面：{out}");
        assert!(out.contains("ForwardX11Trusted yes"));
        assert!(out.contains("Host build\n    HostName 10.0.0.5\n"), "用户配置不能丢：{out}");
    }

    #[test]
    fn strip_removes_only_managed_block() {
        let user = "Host a\n    User bob\n";
        let with = with_block_at_top(user);
        assert_eq!(strip_managed_block(&with), user);
        // 没有块时原样返回
        assert_eq!(strip_managed_block(user), user);
    }

    #[test]
    fn ensure_is_idempotent_on_ready_text() {
        let ready = with_block_at_top("Host x\n");
        assert!(is_ready(&ready));
        // 再算一次内容不变（幂等）
        assert_eq!(with_block_at_top(&ready), ready);
        assert!(!is_ready("Host *\n    ForwardX11 no\n"));
    }

    #[test]
    fn crlf_files_stay_crlf() {
        let out = with_block_at_top("Host a\r\n    User bob\r\n");
        assert!(out.contains("\r\nHost a\r\n"), "CRLF 文件应保持 CRLF：{out}");
        assert!(!out.contains("\nHost a\n"), "不该混进 LF 行：{out}");
    }

    #[test]
    fn empty_or_missing_config_ok() {
        let out = with_block_at_top("");
        assert!(is_ready(&out));
        assert_eq!(strip_managed_block(&out), "");
    }
}
