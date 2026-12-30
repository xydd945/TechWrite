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
    #[serde(default)]
    interactive: bool,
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
// Only literal absolute tool paths may come from the UI. Never evaluate
// shell fragments or search a relative project directory for a program.
fn validate_tool(input: &str) -> Result<(), String> {
    if input.len() > 4096
        || input.chars().any(char::is_control)
        || !input.starts_with('/')
        || !input.ends_with("/fsdb2vcd")
    {
        Err("请填写远端 fsdb2vcd 的完整绝对路径，例如 /opt/eda/verdi/bin/fsdb2vcd。不要填写命令或参数。".into())
    } else {
        Ok(())
    }
}

fn resolve_script(program: Option<&str>) -> Result<String, String> {
    let path = program.unwrap_or("").trim();
    if !path.is_empty() {
        validate_tool(path)?;
    }
    let mut script = format!(
        "set +H\nunset HISTFILE\numask 077\ndw_requested={}\n",
        quote(path)
    );
    script.push_str(r#"
dw_tool=''
dw_origin=''
dw_denied=''
dw_candidate() {
    case "$1" in /*/fsdb2vcd|/fsdb2vcd) ;; *) return 1 ;; esac
    test -f "$1" || return 1
    if ! test -x "$1"; then dw_denied=1; return 1; fi
    dw_tool="$1"
    dw_origin="$2"
    return 0
}
dw_resolve() {
    if test -n "$dw_requested"; then
        test -f "$dw_requested" || return 67
        dw_candidate "$dw_requested" manual || return 68
        return 0
    fi
    local dw_dir dw_home dw_verdi
    local -a dw_dirs
    IFS=: read -r -a dw_dirs <<< "${PATH:-}"
    for dw_dir in "${dw_dirs[@]}"; do
        case "$dw_dir" in /*) dw_candidate "$dw_dir/fsdb2vcd" PATH && return 0 ;; esac
    done
    for dw_home in "${VERDI_HOME:-}" "${NOVAS_HOME:-}" "${VERDI_ROOT:-}" "${SNPS_VERDI_HOME:-}"; do
        case "$dw_home" in /*) ;; *) continue ;; esac
        dw_candidate "$dw_home/bin/fsdb2vcd" Verdi && return 0
        dw_candidate "$dw_home/platform/LINUX64/bin/fsdb2vcd" Verdi && return 0
        dw_candidate "$dw_home/linux64/bin/fsdb2vcd" Verdi && return 0
    done
    dw_verdi=$(type -P verdi 2>/dev/null || :)
    case "$dw_verdi" in
        /*/verdi)
            dw_candidate "${dw_verdi%/*}/fsdb2vcd" sibling && return 0
            dw_verdi=$(command readlink -f -- "$dw_verdi" 2>/dev/null || :)
            case "$dw_verdi" in /*) dw_candidate "${dw_verdi%/*}/fsdb2vcd" sibling && return 0 ;; esac ;;
    esac
    if test -n "$dw_denied"; then return 68; fi
    return 69
}
dw_resolve || exit $?
"#);
    Ok(script)
}

fn bash(script: &str, interactive: bool) -> String {
    let launcher = if interactive {
        "exec env HISTFILE=/dev/null bash -ic"
    } else {
        "exec bash -lc"
    };
    format!("{launcher} {}", quote(script))
}

fn remote_error(status: Option<u32>) -> String {
    match status {
        Some(67) => "远端程序路径不存在或不可访问。请检查路径，或清空后重新检测。".into(),
        Some(68) => "远端已找到 fsdb2vcd，但当前账号没有执行权限。请核对目录和程序权限。".into(),
        Some(69) => "该主机当前环境未找到 fsdb2vcd。可改用交互式 Bash，或填写终端中 type -P fsdb2vcd 返回的绝对路径。也可由授权环境导出 VCD / FST。".into(),
        Some(70) => "远端 FSDB 文件不存在或路径不可访问。请刷新文件树后重新选择。".into(),
        Some(71) => "远端 FSDB 文件不可读，或文件仍为空。请检查权限和仿真输出。".into(),
        Some(72) => "远端无法创建私有转换目录，请检查 /tmp 的权限与可用空间。".into(),
        Some(73) => "远端临时分区剩余空间不足，请预留至少 2 GiB。".into(),
        Some(74) => "已找到 fsdb2vcd，但转换失败。请核对文件版本、选择范围和临时磁盘预算。".into(),
        Some(75) => "fsdb2vcd 没有生成有效输出，请核对信号层级和时间范围。".into(),
        Some(76) => "fsdb2vcd 启动失败。请检查远端工具链环境、解释器或动态库。".into(),
        Some(77) => "fsdb2vcd 报告授权错误，请检查该主机的许可证环境。".into(),
        Some(127) => "远端命令环境不可用，请检查 Bash 和系统工具。".into(),
        Some(code) => format!("远端 FSDB 命令退出，状态码 {code}。请检查该主机的 Shell 启动脚本。"),
        None => "远端命令通道提前关闭，请检查连接。".into(),
    }
}

#[derive(serde::Serialize)]
pub struct Detection {
    program: String,
    origin: String,
}

fn parse_detection(stdout: &str) -> Result<Detection, String> {
    let (origin, path) = stdout
        .lines()
        .rev()
        .find_map(|s| s.strip_prefix("DW-FSDB-TOOL\t")?.split_once('\t'))
        .ok_or("未收到远端工具检测结果，请检查 Bash 启动脚本")?;
    validate_tool(path)?;
    if !matches!(origin, "manual" | "PATH" | "Verdi" | "sibling") {
        return Err("无法识别远端工具来源".into());
    }
    Ok(Detection {
        program: path.into(),
        origin: origin.into(),
    })
}

#[tauri::command]
pub async fn trace_fsdb_probe(
    window: tauri::WebviewWindow,
    ssh: tauri::State<'_, crate::ssh::SshState>,
    session_id: String,
    program: Option<String>,
    interactive: bool,
) -> Result<Detection, String> {
    super::owner(&window)?;
    let mut command = resolve_script(program.as_deref())?;
    // This check never runs a converter, opens an FSDB or writes a file.
    command.push_str(r#"printf '\nDW-FSDB-TOOL\t%s\t%s\n' "$dw_origin" "$dw_tool""#);
    let conn = crate::ssh::conn_for(&ssh, &session_id).await?;
    let capture = conn.exec_capture(&bash(&command, interactive)).await?;
    if capture.code != 0 {
        return Err(remote_error(u32::try_from(capture.code).ok()));
    }
    parse_detection(&capture.stdout)
}

const FRAME: &[u8] = b"\nDW-FSDB-VCD-1\n";
fn remote_command(args: &[String], budget: u64, import: &Import) -> Result<String, String> {
    let options = args.iter().map(|s| quote(s)).collect::<Vec<_>>().join(" ");
    let mut script = resolve_script(import.program.as_deref())?;
    script.push_str(&format!(
        r#"set -e
dw_input={source}
test -f "$dw_input" || exit 70
test -r "$dw_input" && test -s "$dw_input" || exit 71
d=$(mktemp -d /tmp/dw-fsdb-XXXXXXXXXX) || exit 72
trap 'cd / && test -d "$d" && test ! -L "$d" && test -O "$d" && rm -rf -- "$d"' EXIT
dw_pid=''
dw_cancel() {{
    trap - HUP TERM INT
    if test -n "$dw_pid"; then kill -TERM "$dw_pid" 2>/dev/null || :; fi
    exit 130
}}
trap dw_cancel HUP TERM INT
cd "$d" || exit 72
space=$(df -Pk . | tail -1 | awk '{{print $4}}')
limit=$((space-2097152))
test "$limit" -gt 0 || exit 73
if test "$limit" -gt {kib}; then limit={kib}; fi
ulimit -f "$limit"
# Waiting for an owned asynchronous child lets Bash handle the SSH
# channel's TERM while a long conversion is still running.
set +m
"$dw_tool" {options} </dev/null >convert.log 2>&1 &
dw_pid=$!
if wait "$dw_pid"; then
    dw_pid=''
else
    dw_status=$?
    dw_pid=''
    grep -Eiq '(licen[cs]e.*(fail|denied|not found|cannot|unavailable|error)|checkout failed|FLEXlm error)' convert.log && exit 77
    case "$dw_status" in 126|127) exit 76 ;; esac
    exit 74
fi
test -s window.vcd || exit 75
printf '\nDW-FSDB-VCD-1\n'
cat -- window.vcd"#,
        source=quote(&args[0]),
        kib = budget / 1024
    ));
    Ok(bash(&script, import.interactive))
}

// Shell startup banners must never become the beginning of the trace.
// Retain only the portion before the first complete frame delimiter.
#[derive(Default)]
struct StreamStart {
    ready: bool,
    prefix: Vec<u8>,
}
impl StreamStart {
    fn skip(&mut self, data: &[u8]) -> Result<usize, String> {
        if self.ready {
            return Ok(0);
        }
        let previous = self.prefix.len();
        self.prefix.extend_from_slice(data);
        if let Some(index) = self.prefix.windows(FRAME.len()).position(|s| s == FRAME) {
            self.ready = true;
            self.prefix.clear();
            return Ok((index + FRAME.len()).saturating_sub(previous));
        }
        if self.prefix.len() > 65536 {
            return Err("远端 Shell 启动输出过长，未收到波形数据。".into());
        }
        Ok(data.len())
    }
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
// Windows can access a long file but still reject the same path as a
// process working directory (ERROR_DIRECTORY). Keep an isolated job folder
// on the configured cache volume, without falling back to the system drive.
fn extraction_directory(base: &Path, local: bool) -> Result<PathBuf, String> {
    let leaf = format!("fsdb-{}", uuid::Uuid::new_v4().simple());
    let dir = base.join(&leaf);
    #[cfg(windows)]
    if local {
        use std::os::windows::ffi::OsStrExt;
        let fits = |p: &Path| p.join("window.vcd").as_os_str().encode_wide().count() < 260;
        if !fits(&dir) {
            // policy() owns <folder>/DigWriterWaves/<project SHA-256>.
            // Only omit the hash segment when it is a plain child. Never
            // walk above the cache root or follow a project junction.
            let error = "FSDB 转换工作目录过长，请在「波形缓存与磁盘余量」中选择较短的目录";
            let parent = base
                .parent()
                .filter(|p| p.ends_with("DigWriterWaves"))
                .ok_or(error)?;
            let key = base
                .file_name()
                .and_then(|s| s.to_str())
                .filter(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
                .ok_or(error)?;
            if base.canonicalize().map_err(|_| error)?
                != parent.canonicalize().map_err(|_| error)?.join(key)
            {
                return Err(error.into());
            }
            let short = parent.join(leaf);
            return fits(&short).then_some(short).ok_or_else(|| error.into());
        }
    }
    #[cfg(not(windows))]
    let _ = local;
    Ok(dir)
}
pub(super) async fn convert(
    import: Import,
    input: &Path,
    ssh: &crate::ssh::SshState,
    policy: &Policy,
    slot: &Slot,
    mut progress: impl FnMut(&'static str, u64),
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
    let dir = extraction_directory(&policy.directory, import.session_id.is_none())?;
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
    progress("extract", 0);
    if let Some(session) = import.session_id.as_deref() {
        use russh::ChannelMsg;
        if !args[0].starts_with('/') {
            return Err("需要远端绝对路径".into());
        }
        let conn = crate::ssh::conn_for(ssh, session).await?;
        let command = remote_command(&args, budget, &import)?;
        let mut out = tokio::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(temp.path())
            .await
            .map_err(|e| e.to_string())?;
        let (mut channel, _) = tokio::select! {
            _ = slot.interrupt.notified() => return Err(dw_wave::CANCELLED.into()),
            opened = conn.open_exec_channel_x11(&command, false) => opened?,
        };
        let (mut size, mut check) = (0u64, 0u64);
        let mut code = None;
        let mut frame = StreamStart::default();
        let mut heartbeat = tokio::time::interval(std::time::Duration::from_millis(500));
        heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                biased;
                _=slot.interrupt.notified()=>{
                    let _=channel.signal(russh::Sig::TERM).await;
                    let _=channel.close().await;
                    return Err(dw_wave::CANCELLED.into())
                },
                _=heartbeat.tick()=>progress(if frame.ready {"transfer"} else {"extract"}, size),
                msg=channel.wait()=>match msg{
                    Some(ChannelMsg::Data{data})=>{
                        let started=frame.ready;
                        let data=&data[frame.skip(&data)?..];
                        if !started && frame.ready {progress("transfer", 0);}
                        if data.is_empty(){continue;}
                        size+=data.len() as u64;
                        if size>budget{return Err("FSDB 转换超出磁盘预算，请缩小时间或信号范围".into())}
                        if size>=check{check=size+room(&temp.dir,policy.reserve_bytes)?.min(8*MIB);}
                        out.write_all(data).await.map_err(|e|e.to_string())?;
                    },
                    Some(ChannelMsg::ExitStatus{exit_status})=>code=Some(exit_status),
                    None|Some(ChannelMsg::Close)=>break,
                    _=>{}
                }
            }
        }
        match code {
            Some(0) if size > 0 => out.flush().await.map_err(|e| e.to_string())?,
            Some(0) => return Err(remote_error(Some(75))),
            _ => return Err(remote_error(code)),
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
            progress("extract", size);
            if let Some(exit) = child.try_wait().map_err(|e| e.to_string())? {
                if !exit.success() || size == 0 {
                    return Err("请核对本机 FSDB 读取器、授权及选择范围".into());
                }
                break;
            }
            tokio::select! {
                _ = slot.interrupt.notified() => {
                    let _ = child.kill().await;
                    return Err(dw_wave::CANCELLED.into());
                },
                _ = tokio::time::sleep(std::time::Duration::from_millis(80)) => {}
            }
        }
    }
    progress("index", 0);
    Ok(temp)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_converter_detection_and_error_categories() {
        assert!(validate_tool("/EDA Suite/Dan's Tools/bin/fsdb2vcd").is_ok());
        for invalid in [
            "fsdb2vcd",
            "bin/fsdb2vcd",
            "/bin/sh",
            "/bin/fsdb2vcd -h",
            "/x\ny/fsdb2vcd",
        ] {
            assert!(validate_tool(invalid).is_err());
        }
        let found =
            parse_detection("login banner\nDW-FSDB-TOOL\tVerdi\t/opt/EDA Suite/bin/fsdb2vcd\n")
                .unwrap();
        assert_eq!(found.program, "/opt/EDA Suite/bin/fsdb2vcd");
        assert!(parse_detection("/bin/fsdb2vcd\n").is_err());
        assert!(parse_detection("DW-FSDB-TOOL\tPATH\trelative/fsdb2vcd").is_err());
        let codes = [67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 127];
        let labels: std::collections::HashSet<_> =
            codes.iter().map(|c| remote_error(Some(*c))).collect();
        assert_eq!(labels.len(), codes.len());
    }
    #[test]
    fn remote_frame_strips_split_login_banners() {
        let mut banner = b"hello user\n".to_vec();
        banner.extend_from_slice(FRAME);
        let n = banner.len();
        banner.extend_from_slice(b"$date end\n");
        for boundary in 0..=n {
            let mut stream = StreamStart::default();
            assert_eq!(stream.skip(&banner[..boundary]).unwrap(), boundary);
            let rest = &banner[boundary..];
            assert_eq!(&rest[stream.skip(rest).unwrap()..], b"$date end\n");
            assert_eq!(stream.skip(b"next").unwrap(), 0);
        }
        assert!(StreamStart::default().skip(&vec![1; 65537]).is_err());
    }
    #[test]
    fn remote_defaults_do_not_start_interactive_shell() {
        let mut import: Import = serde_json::from_str(
            r#"{"sessionId":"test","program":null,"begin":"","end":"","scope":""}"#,
        )
        .unwrap();
        let args = import.args("/tmp/record.fsdb").unwrap();
        let command = remote_command(&args, 4 * MIB, &import).unwrap();
        assert!(command.starts_with("exec bash -lc "));
        assert!(command.contains("VERDI_HOME") && command.contains("NOVAS_HOME"));
        import.interactive = true;
        assert!(remote_command(&args, 4 * MIB, &import)
            .unwrap()
            .starts_with("exec env HISTFILE=/dev/null bash -ic "));
        import.program = Some("fsdb2vcd -x".to_string());
        assert!(remote_command(&args, 4 * MIB, &import).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn long_local_paths_keep_temp_on_the_configured_cache_volume() {
        use std::os::windows::ffi::OsStrExt;
        let root = std::env::temp_dir().join(format!("dw-test-{}", uuid::Uuid::new_v4().simple()));
        let folder = root
            .join("x".repeat(157usize.saturating_sub(root.as_os_str().encode_wide().count())))
            .join("DigWriterWaves");
        let base = folder.join("a".repeat(64));
        std::fs::create_dir_all(&base).unwrap();
        let long = extraction_directory(&base, false).unwrap();
        assert!(long.starts_with(&base));
        assert!(long.as_os_str().encode_wide().count() > 258);
        let short = extraction_directory(&base, true).unwrap();
        assert_eq!(short.parent(), Some(folder.as_path()));
        assert!(short.join("window.vcd").as_os_str().encode_wide().count() < 260);
        assert_ne!(short, extraction_directory(&base, true).unwrap());
        assert!(extraction_directory(&base.join("unknown"), true).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn fsdb_filters_and_quoting() {
        let mut selection = Import {
            begin: "5ns".into(),
            end: "25ns".into(),
            scope: "/tb/data".into(),
            session_id: None,
            program: None,
            interactive: false,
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
