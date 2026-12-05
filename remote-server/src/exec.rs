//! `exec`：一次性执行 shell 命令并收集输出。
//!
//! * Windows 走 `cmd.exe /C <command>`（与 SSH exec 的平台探测 `cmd /c ver` 一致）；
//! * Unix 走 `$SHELL -c <command>`（回退 `/bin/sh`）；
//! * stdout/stderr 各自有上限（默认 [`MAX_EXEC_BYTES`] = 1 MiB，可用 `maxBytes` 调小，
//!   但不能超过 1 MiB）；超限丢弃多余字节并标记 `truncated=true`，读取线程仍会
//!   持续排空管道，避免子进程因管道写满而阻塞。

use std::io::Read;
use std::process::{Command, Stdio};

use remote_proto::{ErrorKind, ExecParams, ExecResult, RpcError, MAX_EXEC_BYTES};

/// 执行命令。
pub fn run(params: ExecParams) -> Result<ExecResult, RpcError> {
    let command = params.command.trim();
    if command.is_empty() {
        return Err(RpcError::new(
            ErrorKind::InvalidParams,
            "exec.command 不能为空",
        ));
    }

    let limit = params
        .max_bytes
        .unwrap_or(MAX_EXEC_BYTES as u64)
        .clamp(1, MAX_EXEC_BYTES as u64) as usize;

    let mut command_builder = shell_command(command);
    command_builder
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = command_builder
        .spawn()
        .map_err(|err| RpcError::new(ErrorKind::Io, format!("启动命令失败：{err}")))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let stdout_reader = std::thread::spawn(move || read_bounded(stdout, limit));
    let stderr_reader = std::thread::spawn(move || read_bounded(stderr, limit));

    let status = child
        .wait()
        .map_err(|err| RpcError::new(ErrorKind::Io, format!("等待命令结束失败：{err}")))?;

    let (stdout_text, stdout_truncated) = stdout_reader
        .join()
        .unwrap_or_else(|_| (String::new(), false));
    let (stderr_text, stderr_truncated) = stderr_reader
        .join()
        .unwrap_or_else(|_| (String::new(), false));

    Ok(ExecResult {
        code: status.code().unwrap_or(-1),
        stdout: stdout_text,
        stderr: stderr_text,
        truncated: stdout_truncated || stderr_truncated,
    })
}

/// 有界读取：只保留前 `limit` 字节，其余读掉丢弃。
fn read_bounded<R: Read>(reader: Option<R>, limit: usize) -> (String, bool) {
    let mut reader = match reader {
        Some(reader) => reader,
        None => return (String::new(), false),
    };
    let mut kept: Vec<u8> = Vec::with_capacity(limit.min(64 * 1024));
    let mut buffer = [0u8; 16 * 1024];
    let mut truncated = false;
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                if kept.len() < limit {
                    let take = (limit - kept.len()).min(read);
                    kept.extend_from_slice(&buffer[..take]);
                    if take < read {
                        truncated = true;
                    }
                } else {
                    truncated = true;
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    (String::from_utf8_lossy(&kept).to_string(), truncated)
}

#[cfg(windows)]
fn shell_command(command: &str) -> Command {
    let shell = std::env::var_os("ComSpec")
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| std::ffi::OsString::from("cmd.exe"));
    let mut builder = Command::new(shell);
    builder.arg("/C").arg(command);
    builder
}

#[cfg(unix)]
fn shell_command(command: &str) -> Command {
    let shell = std::env::var("SHELL")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "/bin/sh".to_string());
    let mut builder = Command::new(shell);
    builder.arg("-c").arg(command);
    builder
}

#[cfg(not(any(windows, unix)))]
fn shell_command(command: &str) -> Command {
    let mut builder = Command::new("sh");
    builder.arg("-c").arg(command);
    builder
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    fn echo_command(text: &str) -> String {
        format!("echo {text}")
    }

    #[cfg(unix)]
    fn echo_command(text: &str) -> String {
        format!("echo {text}")
    }

    #[test]
    fn echo_returns_code_stdout_stderr() {
        let result = run(ExecParams {
            command: echo_command("techwriter-exec"),
            max_bytes: None,
        })
        .expect("执行 echo");
        assert_eq!(result.code, 0, "退出码应为 0：{result:?}");
        assert!(
            result.stdout.contains("techwriter-exec"),
            "stdout 应包含回显：{:?}",
            result.stdout
        );
        assert!(!result.truncated);
    }

    #[test]
    fn non_zero_exit_code_is_reported() {
        #[cfg(windows)]
        let command = "exit /b 7".to_string();
        #[cfg(unix)]
        let command = "exit 7".to_string();
        let result = run(ExecParams {
            command,
            max_bytes: None,
        })
        .expect("执行退出命令");
        assert_eq!(result.code, 7);
    }

    #[test]
    fn stderr_is_captured() {
        #[cfg(windows)]
        let command = "echo oops 1>&2".to_string();
        #[cfg(unix)]
        let command = "echo oops 1>&2".to_string();
        let result = run(ExecParams {
            command,
            max_bytes: None,
        })
        .expect("执行 stderr 命令");
        assert!(
            result.stderr.contains("oops"),
            "stderr 应包含输出：{:?}",
            result.stderr
        );
    }

    #[test]
    fn long_output_is_truncated_to_limit() {
        #[cfg(windows)]
        let command = "for /L %i in (1,1,500) do @echo 0123456789".to_string();
        #[cfg(unix)]
        let command = "i=0; while [ $i -lt 500 ]; do echo 0123456789; i=$((i+1)); done".to_string();
        let result = run(ExecParams {
            command,
            max_bytes: Some(64),
        })
        .expect("执行长输出命令");
        assert!(result.truncated, "应标记截断：{result:?}");
        assert!(
            result.stdout.len() <= 64,
            "stdout 应不超过 64 字节，实际 {}",
            result.stdout.len()
        );
        assert!(!result.stdout.is_empty(), "应保留前若干字节");
    }

    #[test]
    fn max_bytes_is_clamped_to_hard_limit() {
        #[cfg(windows)]
        let command = "echo hi".to_string();
        #[cfg(unix)]
        let command = "echo hi".to_string();
        let result = run(ExecParams {
            command,
            max_bytes: Some(u64::MAX),
        })
        .expect("执行命令");
        assert_eq!(result.code, 0);
        assert!(!result.truncated);
    }

    #[test]
    fn empty_command_is_rejected() {
        let err = run(ExecParams {
            command: "   ".to_string(),
            max_bytes: None,
        })
        .expect_err("空命令应失败");
        assert_eq!(err.code, -32602);
    }
}
