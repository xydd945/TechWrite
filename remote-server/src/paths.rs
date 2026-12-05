//! 远端路径校验。
//!
//! 协议约定 `path` 是**远端绝对路径**（客户端负责把相对路径/`~` 解析到 home）。
//! 服务端只做最低限度的安全校验：
//!
//! * 拒绝空路径（含纯空白）；
//! * 拒绝包含 NUL 的路径（防止截断）；
//! * 拒绝相对路径（避免受 server 进程 cwd 影响）。

use std::path::PathBuf;

use remote_proto::{ErrorKind, RpcError};

/// 校验并转换为 [`PathBuf`]。
pub fn validate(raw: &str) -> Result<PathBuf, RpcError> {
    if raw.trim().is_empty() {
        return Err(RpcError::new(
            ErrorKind::InvalidParams,
            "路径不能为空",
        ));
    }
    if raw.contains('\0') {
        return Err(RpcError::new(
            ErrorKind::InvalidParams,
            "路径不能包含 NUL 字节",
        ));
    }
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err(RpcError::new(
            ErrorKind::InvalidParams,
            format!("路径必须是远端绝对路径：{raw}"),
        ));
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_and_blank_paths_are_rejected() {
        for raw in ["", " ", "\t", "\r\n"] {
            let err = validate(raw).expect_err("空路径应被拒绝");
            assert_eq!(err.code, -32602, "错误码应为参数错误：{err}");
            assert!(err.message.contains("不能为空"), "{err}");
        }
    }

    #[test]
    fn nul_paths_are_rejected() {
        let err = validate("C:\\temp\\a\0b").expect_err("NUL 路径应被拒绝");
        assert_eq!(err.code, -32602);
        assert!(err.message.contains("NUL"), "{err}");
    }

    #[test]
    fn relative_paths_are_rejected() {
        let err = validate("docs/readme.md").expect_err("相对路径应被拒绝");
        assert_eq!(err.code, -32602);
        assert!(err.message.contains("绝对路径"), "{err}");
    }

    #[test]
    fn absolute_paths_are_accepted() {
        let absolute = std::env::temp_dir();
        let path = validate(&absolute.to_string_lossy()).expect("绝对路径应通过");
        assert!(path.is_absolute());
    }

    #[cfg(windows)]
    #[test]
    fn windows_drive_path_is_absolute() {
        assert!(validate("C:\\Users\\tester\\a.md").is_ok());
        assert!(validate("\\\\server\\share\\a.md").is_ok(), "UNC 路径也是绝对路径");
    }

    #[cfg(unix)]
    #[test]
    fn unix_rooted_path_is_absolute() {
        assert!(validate("/home/tester/a.md").is_ok());
    }
}
