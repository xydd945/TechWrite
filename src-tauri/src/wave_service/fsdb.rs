//! Optional vendor-assisted FSDB import. The original stays on its host.
//! Only a requested VCD range lives in an ephemeral, session-owned directory.
use super::{CacheMode, Policy, Slot, MIB};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use tokio::io::AsyncWriteExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Import {
    pub session_id: Option<String>,
    pub program: Option<String>,
    begin: String,
    end: String,
    scope: String,
}
pub struct Temp {
    dir: PathBuf,
}
impl Temp {
    pub fn path(&self) -> PathBuf {
        self.dir.join("window.vcd")
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        // Created below with create_dir (never reuse or clean an existing path).
        if let Err(e) = std::fs::remove_dir_all(&self.dir) {
            crate::log_line(&format!("FSDB temporary cleanup failed: {e}"));
        }
    }
}
fn valid_time(t: &str) -> bool {
    let num = t.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    !num.is_empty()
        && num.bytes().all(|b| b.is_ascii_digit())
        && matches!(&t[num.len()..], "" | "s" | "ms" | "us" | "ns" | "ps" | "fs")
}
impl Import {
    fn args(&self, path: &str) -> Result<Vec<String>, String> {
        if !path.to_ascii_lowercase().ends_with(".fsdb") || path.contains(['\0', '\r', '\n']) {
            return Err("需要 FSDB 文件".into());
        }
        let mut args = vec![path.to_owned()];
        for (k, t) in [("-bt", &self.begin), ("-et", &self.end)] {
            if t.is_empty() {
                continue;
            }
            if !valid_time(t) {
                return Err("请输入整数刻度或时间，例如 120ns".into());
            }
            args.extend([k.to_string(), t.clone()]);
        }
        if !self.scope.is_empty() {
            if !self.scope.starts_with('/') || self.scope.chars().any(char::is_control) {
                return Err("信号层级应以 / 开头".into());
            }
            args.extend(["-s".to_string(), self.scope.clone()]);
        }
        args.extend(["-o".to_string(), "window.vcd".to_string()]);
        Ok(args)
    }
}
fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}
fn remote_command(args: &[String], budget: u64) -> String {
    let options = args.iter().map(|s| quote(s)).collect::<Vec<_>>().join(" ");
    let script = format!(
        r#"set -e
umask 077
command -v fsdb2vcd >/dev/null || exit 127
d=$(mktemp -d /tmp/dw-fsdb-XXXXXXXXXX)
trap 'cd / && test -d "$d" && test ! -L "$d" && test -O "$d" && rm -rf -- "$d"' EXIT
trap 'exit 130' HUP TERM INT
cd "$d"
space=$(df -Pk . | tail -1 | awk '{{print $4}}')
limit=$((space-2097152))
test "$limit" -gt 0 || exit 73
if test "$limit" -gt {kib}; then limit={kib}; fi
ulimit -f "$limit"
fsdb2vcd {options} </dev/null >convert.log 2>&1 || exit 74
test -s window.vcd || exit 74
cat -- window.vcd"#,
        kib = budget / 1024
    );
    format!("exec bash -lc {}", quote(&script))
}
fn room(dir: &Path, reserve: u64) -> Result<u64, String> {
    let n = fs2::available_space(dir)
        .map_err(|e| e.to_string())?
        .saturating_sub(reserve);
    if n < MIB {
        return Err("已达到波形缓存最低剩余空间，取消 FSDB 转换".into());
    }
    Ok(n)
}
pub(super) async fn convert(
    import: Import,
    input: &Path,
    ssh: &crate::ssh::SshState,
    policy: &Policy,
    slot: &Slot,
) -> Result<Temp, String> {
    if !matches!(policy.mode, CacheMode::Disk) {
        return Err("分段转换需要临时文件，请选择磁盘缓存或使用只读外部读取器".into());
    }
    let args = import.args(input.to_str().ok_or("文件路径编码无效")?)?;
    std::fs::create_dir_all(&policy.directory).map_err(|e| e.to_string())?;
    let builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        let mut builder = builder;
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
        builder
    };
    let dir = policy
        .directory
        .join(format!("fsdb-{}", uuid::Uuid::new_v4().simple()));
    builder.create(&dir).map_err(|e| e.to_string())?;
    let temp = Temp { dir };
    let budget = room(&temp.dir, policy.reserve_bytes)?.min(policy.disk_bytes);
    if budget < MIB {
        return Err("请提高波形磁盘预算".into());
    }
    let cancelled = || slot.stop.load(Ordering::Acquire);
    if cancelled() {
        return Err(dw_wave::CANCELLED.into());
    }
    if let Some(session) = import.session_id {
        use russh::ChannelMsg;
        if !args[0].starts_with('/') {
            return Err("需要远端绝对路径".into());
        }
        let conn = crate::ssh::conn_for(ssh, &session).await?;
        let mut out = tokio::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(temp.path())
            .await
            .map_err(|e| e.to_string())?;
        let (mut channel, _) = conn
            .open_exec_channel_x11(&remote_command(&args, budget), false)
            .await?;
        let (mut size, mut check) = (0u64, 0u64);
        let mut code = None;
        loop {
            tokio::select! {
                _=slot.interrupt.notified()=>{
                    let _=channel.signal(russh::Sig::TERM).await;
                    let _=channel.close().await;
                    return Err(dw_wave::CANCELLED.into())
                },
                msg=channel.wait()=>match msg{
                    Some(ChannelMsg::Data{data})=>{
                        size+=data.len() as u64;
                        if size>budget{return Err("FSDB 转换超出磁盘预算，请缩小时间或信号范围".into())}
                        if size>=check{check=size+room(&temp.dir,policy.reserve_bytes)?.min(8*MIB);}
                        out.write_all(&data).await.map_err(|e|e.to_string())?;
                    },
                    Some(ChannelMsg::ExitStatus{exit_status})=>code=Some(exit_status),
                    None|Some(ChannelMsg::Close)=>break,
                    _=>{}
                }
            }
        }
        match code {
            Some(0) if size > 0 => out.flush().await.map_err(|e| e.to_string())?,
            Some(127) => return Err("远端登录环境未找到 fsdb2vcd".into()),
            Some(73) => return Err("远端临时分区可用空间不足 2 GiB".into()),
            _ => return Err("远端 FSDB 转换失败，请核对授权、时间范围、信号层级和磁盘预算".into()),
        }
    } else {
        use std::process::Stdio;
        let program = PathBuf::from(import.program.ok_or("请选择本机授权的 fsdb2vcd 程序")?);
        if !program.is_absolute()
            || !program.is_file()
            || !program
                .file_stem()
                .is_some_and(|s| s.eq_ignore_ascii_case("fsdb2vcd"))
        {
            return Err("请选择本机 fsdb2vcd 的完整路径".into());
        }
        #[cfg(windows)]
        if !program
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
        {
            return Err("请选择 fsdb2vcd.exe".into());
        }
        let mut command = tokio::process::Command::new(program);
        command
            .current_dir(&temp.dir)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        loop {
            let size = temp.path().metadata().map_or(0, |m| m.len());
            let full = size > budget || room(&temp.dir, policy.reserve_bytes).is_err();
            if full || cancelled() {
                let _ = child.kill().await;
                return Err(if full {
                    "FSDB 转换磁盘预算不足"
                } else {
                    dw_wave::CANCELLED
                }
                .into());
            }
            if let Some(exit) = child.try_wait().map_err(|e| e.to_string())? {
                if !exit.success() || size == 0 {
                    return Err("请核对本机 FSDB 读取器、授权及选择范围".into());
                }
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        }
    }
    Ok(temp)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fsdb_filters_and_quoting() {
        let mut selection = Import {
            begin: "5ns".into(),
            end: "25ns".into(),
            scope: "/tb/data".into(),
            session_id: None,
            program: None,
        };
        let args = selection.args("/tmp/a'b.fsdb").unwrap();
        assert_eq!(args[2], "5ns");
        assert_eq!(args[6], "/tb/data");
        assert_eq!(quote(&args[0]), "'/tmp/a'\\''b.fsdb'");
        selection.begin = "$(bad)".into();
        assert!(selection.args("/tmp/demo.fsdb").is_err());
        assert!(!valid_time("7psx"));
    }
}
