//! HDL jobs are user-initiated Make invocations. Discovery never evaluates Makefiles.
use crate::{display_path, ensure_inside, AppState};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::{ipc::Channel, State};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::Command,
};

use crate::build_queue::Policy;
pub use crate::build_queue::Runs;
#[tauri::command]
pub fn hdl_limit(limit: usize, runs: State<'_, Runs>) -> Result<(), String> {
    runs.limit(limit)
}

#[derive(Serialize)]
pub struct Tools {
    builtin: &'static str,
    make: Option<String>,
    verilator: Option<String>,
    directory: String,
    files: Vec<String>,
}
fn private_root() -> Option<PathBuf> {
    std::env::var_os("DIGWRITER_HDL_ROOT")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("LOCALAPPDATA")
                .map(|root| PathBuf::from(root).join("DigWriterTools/msys64"))
        })
        .filter(|p| p.is_absolute())
        .filter(|p| {
            p.join("usr/bin/make.exe").is_file() && p.join("ucrt64/bin/verilator_bin.exe").is_file()
        })
}
fn find(names: &[&str]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .filter(|p| p.is_absolute())
        .flat_map(|dir| names.iter().map(move |s| dir.join(s)))
        .find(|p| p.is_file())
}
fn make_path() -> Option<PathBuf> {
    private_root()
        .map(|p| p.join("usr/bin/make.exe"))
        .or_else(|| find(&["make.exe", "mingw32-make.exe", "make", "gmake"]))
}
fn make_name(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    matches!(lower.as_str(), "makefile" | "gnumakefile")
        || lower.starts_with("makefile.")
        || lower.ends_with(".mk")
        || lower.ends_with(".mak")
}
#[tauri::command]
pub async fn hdl_info(directory: String, state: State<'_, AppState>) -> Result<Tools, String> {
    let dir = ensure_inside(Path::new(&directory), &state)?;
    let mut files = Vec::new();
    let mut listing = tokio::fs::read_dir(&dir).await.map_err(|e| e.to_string())?;
    while let Some(entry) = listing.next_entry().await.map_err(|e| e.to_string())? {
        let name = entry.file_name().to_string_lossy().into_owned();
        if make_name(&name) && entry.file_type().await.is_ok_and(|t| t.is_file()) {
            files.push(name);
        }
    }
    files.sort_by_key(|f| (f.to_ascii_lowercase().ends_with(".mk"), f.to_lowercase()));
    let verilator = private_root()
        .map(|p| p.join("ucrt64/bin/verilator_bin.exe"))
        .or_else(|| find(&["verilator", "verilator.exe", "verilator_bin.exe"]));
    Ok(Tools {
        builtin: DEFAULT_FLOW,
        directory: display_path(&dir),
        files,
        make: make_path().as_deref().map(display_path),
        verilator: verilator.as_deref().map(display_path),
    })
}
#[tauri::command]
pub fn hdl_stop(id: String, runs: State<'_, Runs>) -> Result<(), String> {
    runs.stop(&id)
}
fn valid_target(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('-')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.+-/@".contains(&b))
}
#[derive(Clone, Serialize)]
pub struct MakeOutput {
    stream: &'static str,
    text: String,
}
async fn output(
    mut stream: impl AsyncRead + Unpin,
    log: Channel<MakeOutput>,
    source: &'static str,
) {
    let mut buffer = [0u8; 8192];
    let mut carry = Vec::new();
    while let Ok(n) = stream.read(&mut buffer).await {
        if n == 0 {
            break;
        }
        carry.extend_from_slice(&buffer[..n]);
        let len = match std::str::from_utf8(&carry) {
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            _ => carry.len(),
        };
        if log
            .send(MakeOutput {
                stream: source,
                text: String::from_utf8_lossy(&carry[..len]).into_owned(),
            })
            .is_err()
        {
            break;
        }
        carry.drain(..len);
    }
    if !carry.is_empty() {
        let _ = log.send(MakeOutput {
            stream: source,
            text: String::from_utf8_lossy(&carry).into_owned(),
        });
    }
}
const DEFAULT_FLOW: &str = include_str!("../../sdk/hdl/Makefile");
#[derive(Deserialize)]
pub struct ProjectInput {
    name: String,
    text: Option<String>,
}
#[derive(Deserialize)]
pub struct ProjectFlow {
    top: String,
    files: Vec<ProjectInput>,
}
// Only in-memory example sources are materialized. Never reuse the user's
// Makefile, and only remove files created by this job.
#[derive(Default)]
struct Scratch {
    paths: Vec<PathBuf>,
    dir: Option<PathBuf>,
}
impl Drop for Scratch {
    fn drop(&mut self) {
        for p in &self.paths {
            let _ = std::fs::remove_file(p);
        }
        if let Some(p) = &self.dir {
            let _ = std::fs::remove_dir(p);
        }
    }
}
fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with(['-', '/'])
        && name
            .split('/')
            .all(|s| !s.is_empty() && s != ".." && s != ".")
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || "_. +/@-".contains(c))
}
fn default_flow(
    dir: &Path,
    options: ProjectFlow,
    scratch: &mut Scratch,
    state: &AppState,
) -> Result<String, String> {
    let top = options.top;
    if !top.is_empty()
        && (!top.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            || top.as_bytes()[0].is_ascii_digit())
    {
        return Err("顶层模块名无效".into());
    }
    let mut sources = Vec::new();
    let mut includes = Vec::new();
    for entry in options.files {
        let mut name = entry.name;
        if !safe_name(&name) {
            return Err("源文件路径包含特殊字符，请使用独立 Makefile".into());
        }
        let lower = name.to_lowercase();
        let header = lower.ends_with(".vh") || lower.ends_with(".svh");
        if !header && !lower.ends_with(".sv") && !lower.ends_with(".v") {
            continue;
        }
        if let Some(text) = entry.text {
            if name.contains('/') {
                return Err("虚拟源文件需要简单文件名".into());
            }
            let tmp = scratch.dir.as_ref().ok_or("缺少构建临时目录")?;
            let path = tmp.join(&name);
            let mut f = std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&path)
                .map_err(|e| e.to_string())?;
            scratch.paths.push(path);
            std::io::Write::write_all(&mut f, text.as_bytes()).map_err(|e| e.to_string())?;
            name = format!("{}/{}", tmp.file_name().unwrap().to_string_lossy(), name);
        } else if !ensure_inside(&dir.join(&name), state)?.is_file() {
            return Err("工程源文件不可用".into());
        }
        if header {
            let folder = name
                .rsplit_once('/')
                .map(|(dir, _)| format!("{dir}/"))
                .unwrap_or_else(|| ".".into());
            let inc = format!("-I\"{folder}\"");
            if !includes.contains(&inc) {
                includes.push(inc);
            }
        } else {
            sources.push(format!("\"{name}\""));
        }
    }
    if sources.is_empty() {
        return Err("请先加入 .sv 或 .v 源文件".into());
    }
    Ok(DEFAULT_FLOW
        .replace("\r\n", "\n")
        .replace("TOP ?=\n", &format!("TOP ?= {top}\n"))
        .replace(
            "SRC := $(wildcard *.sv *.v)",
            &format!("SRC := {}", sources.join(" ")),
        )
        .replace("INC :=\n", &format!("INC := {}\n", includes.join(" "))))
}
use std::collections::BTreeMap;

// Keep each override a single Make assignment. Recipes can interpolate these
// values into shell commands, so accept only plain tokens, never expansions.
fn assignments(vars: Option<BTreeMap<String, String>>) -> Result<Vec<String>, String> {
    vars.unwrap_or_default()
        .into_iter()
        .map(|(key, value)| {
            let name = key.to_ascii_uppercase();
            if !key.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
                || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                || name.starts_with("MAKE")
                || name.starts_with("LD_")
                || matches!(
                    name.as_str(),
                    "GNUMAKEFLAGS"
                        | "MFLAGS"
                        | "SHELL"
                        | "COMSPEC"
                        | "PATH"
                        | "PATHEXT"
                        | "BASH_ENV"
                        | "ENV"
                        | "IFS"
                        | "CDPATH"
                )
                || !value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_.+,/@:-".contains(&b))
            {
                return Err(
                    "Make 参数只接受简单名称及字母、数字和 _ . + , / @ : -，不允许环境控制变量"
                        .into(),
                );
            }
            Ok(format!("{key}={value}"))
        })
        .collect()
}

fn remote_recipe(dir: &str, file: &str, target: &str, args: &[String]) -> Result<String, String> {
    if !dir.starts_with('/')
        || dir.contains(['\0', '\r', '\n'])
        || dir.split('/').any(|p| p == "..")
        || !make_name(file)
        || file.contains(['/', '\\', '\0', '\n', '\r'])
        || file.starts_with('-')
        || !valid_target(target)
    {
        return Err("请指定远端绝对目录及单个 Makefile 和目标".into());
    }
    let quote = |s: &str| format!("'{}'", s.replace('\'', "'\\''"));
    let mut cmd = format!(
        "cd -- {} && exec make -f {} -- {}",
        quote(dir),
        quote(file),
        quote(target)
    );
    for arg in args {
        cmd.push(' ');
        cmd.push_str(&quote(arg));
    }
    Ok(format!("exec bash -lc {}", quote(&cmd)))
}

#[tauri::command]
pub async fn hdl_remote_run(
    directory: String,
    file: String,
    target: String,
    id: String,
    session_id: String,
    variables: Option<BTreeMap<String, String>>,
    expected: BTreeMap<String, String>,
    background: Option<bool>,
    log: Channel<MakeOutput>,
    status: Channel<String>,
    ssh: State<'_, crate::ssh::SshState>,
    state: State<'_, AppState>,
    runs: State<'_, Runs>,
) -> Result<i32, String> {
    use russh::ChannelMsg;
    let cmd = remote_recipe(&directory, &file, &target, &assignments(variables)?)?;
    let root = crate::canonical_workspace(&state)?;
    let policy = Policy {
        owner: display_path(&root),
        parallel: false,
        resources: vec![],
        files: vec![],
    };
    let conn = crate::ssh::conn_for(&ssh, &session_id).await?;
    let (_lease, mut cancel) = runs
        .acquire(
            id.clone(),
            root.clone(),
            root,
            &policy,
            false,
            Some(status.clone()),
        )
        .await?;
    if !expected.contains_key(&file) {
        return Err("缺少远端流程快照".into());
    }
    for (name, revision) in expected {
        if name
            .split('/')
            .any(|s| s.is_empty() || s == ".." || s == ".")
        {
            return Err("无效的远端流程路径".into());
        }
        let path = format!("{}/{}", directory.trim_end_matches('/'), name);
        let doc = crate::ssh::ssh_read_file(ssh.clone(), session_id.clone(), path).await?;
        if doc.revision != revision {
            return Err("远端配方已变更，请重新加载并确认".into());
        }
    }
    if cancel.try_recv().is_ok() {
        return Err("已停止".into());
    }
    if background.unwrap_or(false) {
        use crate::ssh::workspace::{job_read, start_job};
        start_job(&conn, &id, &cmd).await?;
        let _ = status.send("DW_RUN_STARTED".into());
        let mut offset = 0;
        loop {
            let data = job_read(&conn, &id, offset, "read")
                .await
                .map_err(|_| "DW_RUN_DETACHED".to_string())?;
            offset = data.next;
            if !data.data.is_empty() {
                let _ = log.send(MakeOutput {
                    stream: "combined",
                    text: data.data,
                });
            }
            if let Some(code) = data.code {
                return Ok(code);
            }
            if data.more {
                continue;
            }
            tokio::select! {
               _=tokio::time::sleep(std::time::Duration::from_millis(850))=>(),
               _=&mut cancel=>{
                 job_read(&conn,&id,0,"stop").await.map_err(|_|"DW_RUN_DETACHED".to_string())?;
                 return Err("已请求远端停止".into());
               }
            }
        }
    }
    let cmd = crate::ssh::workspace::foreground(&cmd);
    let (mut channel, _) = conn.open_exec_channel_x11(&cmd, false).await?;
    let mut result = None;
    let mut buffers = [Vec::new(), Vec::new()];
    loop {
        tokio::select! {
          _=&mut cancel=>{
             let _=channel.signal(russh::Sig::TERM).await;
             let _=channel.close().await;
             return Err("已请求远端停止，请在主机核对衍生进程".into())
          },
          msg=channel.wait()=>match msg{
            Some(message @ (ChannelMsg::Data{..}|ChannelMsg::ExtendedData{..}))=>{
                let (data,index)=match message{ChannelMsg::Data{data}=>(data,0),ChannelMsg::ExtendedData{data,..}=>(data,1),_=>unreachable!()};
                let bytes=&mut buffers[index];
                bytes.extend_from_slice(&data);
                let n=match std::str::from_utf8(&bytes){Err(e) if e.error_len().is_none()=>e.valid_up_to(),_=>bytes.len()};
                if n!=0{let _=log.send(MakeOutput{stream:if index==0{"stdout"}else{"stderr"},text:String::from_utf8_lossy(&bytes[..n]).into_owned()});bytes.drain(..n);}
            },
            Some(ChannelMsg::ExitStatus{exit_status})=>result=Some(exit_status as i32),
            Some(ChannelMsg::ExitSignal{..})=>result=Some(-1),
            Some(ChannelMsg::Close)|None=>break,
            _=>{}
          }
        }
    }
    for (bytes, stream) in buffers.into_iter().zip(["stdout", "stderr"]) {
        if !bytes.is_empty() {
            let _ = log.send(MakeOutput {
                stream,
                text: String::from_utf8_lossy(&bytes).into_owned(),
            });
        }
    }
    result.ok_or_else(|| "SSH 未返回退出码，无法确认任务结果".into())
}

fn prepare(dir: &Path, file: &str, target: &str) -> Result<Command, String> {
    let preset = file.is_empty();
    if !valid_target(target)
        || (!preset && !make_name(file))
        || file.contains(['\\', '/'])
        || file.starts_with('-')
    {
        return Err("无效的 Makefile 或目标".into());
    }
    let make = make_path().ok_or("未检测到 GNU Make，请配置工具链")?;
    let mut cmd = Command::new(make);
    cmd.current_dir(dir)
        .args(["-f", if preset { "-" } else { file }, "--", target])
        .stdin(if preset {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stderr(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true);
    for key in ["MAKEFILES", "MAKEFLAGS", "GNUMAKEFLAGS", "MFLAGS"] {
        cmd.env_remove(key);
    }
    if let Some(root) = private_root() {
        let mut dirs = vec![root.join("ucrt64/bin"), root.join("usr/bin")];
        dirs.extend(std::env::split_paths(
            &std::env::var_os("PATH").unwrap_or_default(),
        ));
        cmd.env(
            "PATH",
            std::env::join_paths(dirs).map_err(|e| e.to_string())?,
        )
        .env("MSYSTEM", "UCRT64")
        .env_remove("VERILATOR_ROOT");
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    Ok(cmd)
}
#[tauri::command]
pub async fn hdl_run(
    directory: String,
    file: String,
    preset: Option<ProjectFlow>,
    target: String,
    id: String,
    log: Channel<MakeOutput>,
    variables: Option<BTreeMap<String, String>>,
    policy: Policy,
    status: Channel<String>,
    state: State<'_, AppState>,
    runs: State<'_, Runs>,
) -> Result<i32, String> {
    let dir = ensure_inside(Path::new(&directory), &state)?;
    let owner = crate::canonical_workspace(&state)?;
    policy.verify(&owner, &dir, &file)?;
    let mut cmd = prepare(&dir, &file, &target)?;
    cmd.args(assignments(variables)?);
    let mut scratch = Scratch::default();
    // MSYS Make spools "-" into TMPDIR. Its global /tmp can be read-only.
    // Keep any temporary input and unsaved sources private to this job.
    let content = if file.is_empty() {
        let tmp = dir.join(format!(".dw-sources-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir(&tmp).map_err(|e| format!("无法准备临时构建目录 {e}"))?;
        cmd.env("TMPDIR", display_path(&tmp).replace('\\', "/"));
        scratch.dir = Some(tmp);
        if !matches!(target.as_str(), "lint" | "model" | "build" | "sim") {
            return Err("内置流程不包含这个目标".into());
        }
        Some(default_flow(
            &dir,
            preset.ok_or("缺少工程清单")?,
            &mut scratch,
            &state,
        )?)
    } else {
        let path = ensure_inside(&dir.join(&file), &state)?;
        if path.parent() != Some(&dir) || !path.is_file() {
            return Err("无效的工程文件".into());
        }
        None
    };
    let (_lease, mut rx) = runs
        .acquire(
            id,
            owner.clone(),
            dir.clone(),
            &policy,
            file.is_empty(),
            Some(status),
        )
        .await?;
    policy.verify(&owner, &dir, &file)?;
    if rx.try_recv().is_ok() {
        return Err("构建已停止".into());
    }
    let result = async {
        let mut child = cmd.spawn().map_err(|e| format!("启动 GNU Make 失败 {e}"))?;
        #[cfg(windows)]
        let job =
            crate::process_group::attach(&child).map_err(|e| format!("建立构建进程组失败 {e}"))?;
        let stdout = tokio::spawn(output(child.stdout.take().unwrap(), log.clone(), "stdout"));
        let stderr = tokio::spawn(output(child.stderr.take().unwrap(), log, "stderr"));
        if let Some(makefile) = content {
            let mut input = child.stdin.take().ok_or("Make 标准输入未就绪")?;
            input
                .write_all(makefile.as_bytes())
                .await
                .map_err(|e| e.to_string())?;
            input.shutdown().await.map_err(|e| e.to_string())?;
        }
        let result = tokio::select! {
            status=child.wait()=>status.map(|v|v.code().unwrap_or(-1)).map_err(|e|e.to_string()),
            _=rx=>{let _=child.kill().await;Err("构建已停止".to_string())},
        };
        #[cfg(windows)]
        drop(job);
        let _ = tokio::join!(stdout, stderr);
        result
    }
    .await;
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verification_arguments_and_remote_quoting() {
        let var =
            |k: &str, v: &str| assignments(Some(BTreeMap::from([(k.to_owned(), v.to_owned())])));
        assert_eq!(var("SEED", "88321").unwrap(), ["SEED=88321"]);
        for (k, v) in [
            ("MAKEFLAGS", "n"),
            ("SHELL", "bash"),
            ("A=B", "x"),
            ("TEST", "$(x)"),
            ("TEST", "a b"),
            ("A", "x;id"),
        ] {
            assert!(var(k, v).is_err());
        }
        let cmd = remote_recipe(
            "/tmp/atlas a",
            "Makefile",
            "sim",
            &var("TEST", "lane").unwrap(),
        )
        .unwrap();
        assert!(cmd.contains("TEST=lane") && cmd.contains("bash -lc"));
        assert!(remote_recipe("/tmp", "../Makefile", "sim", &[]).is_err());
        assert!(remote_recipe("/tmp", "Makefile", "--eval", &[]).is_err());
    }
    #[test]
    fn preset_paths_and_recipes() {
        for s in ["rtl/test.sv", "defs/a b.svh", "中文/demo.v"] {
            assert!(safe_name(s));
        }
        for s in [
            "../escape.sv",
            "/etc/a.v",
            "x\ncommand",
            "a#file.v",
            "$(shell pwd).v",
            "-f",
            "a;cmd",
        ] {
            assert!(!safe_name(s));
        }
        for t in ["lint:", "model:", "build:", "sim:", "schematic:", "YOSYS ?= yosys"] {
            assert!(DEFAULT_FLOW.contains(t));
        }
        assert!(make_name("Makefile.vcs") && make_name("fpga.mak"));
    }
    #[test]
    fn jobs_accept_targets_not_flags_or_assignments() {
        for t in ["sim", "rtl/test", "vcs.test", "test-1"] {
            assert!(valid_target(t));
        }
        for t in ["", "-f", "--eval", "SHELL=x", "x && y", "a\nb"] {
            assert!(!valid_target(t));
        }
    }
}

/// The default simulator bootstrap is distributed with the desktop.
/// Do not resolve Python in a design folder or via the user's shell.
pub(crate) const SIMULATION_DRIVER: &str = include_str!("../../sdk/simulation/session.py");
pub(crate) fn simulation_python() -> Result<PathBuf, String> {
    let python = private_root()
        .map(|dir| dir.join("ucrt64/bin/python.exe"))
        .filter(|v| v.is_file());
    #[cfg(not(windows))]
    let python = python.or_else(|| {
        ["/usr/bin/python3", "/usr/local/bin/python3"]
            .into_iter()
            .map(PathBuf::from)
            .find(|v| v.is_file())
    });
    python.ok_or_else(|| {
        "没有检测到配套 Python。请安装 HDL 工具链，或用自定义适配器明确选择解释器。".to_string()
    })
}
#[tauri::command(async)]
pub fn hdl_simulation_example(
    window: tauri::WebviewWindow,
    workspace: String,
    state: State<AppState>,
) -> Result<String, String> {
    use std::io::Write;
    if window.label() != "main" {
        return Err("示例只能从工作台创建".into());
    }
    let path = crate::canonical_workspace(&state)?;
    if Path::new(&workspace).canonicalize().ok().as_ref() != Some(&path) {
        return Err("工作区已切换".into());
    }
    let dest = path.join("DigWriter-Sim");
    std::fs::create_dir(&dest)
        .map_err(|e| format!("无法新建 DigWriter-Sim 文件夹，同名内容会保留。{e}"))?;
    let actual = ensure_inside(&dest, &state)?;
    if dest != actual {
        return Err("示例目录已变更".into());
    }
    for (name, text) in [
        ("model.cpp", include_str!("../../sdk/simulation/model.cpp")),
        ("Makefile", include_str!("../../sdk/simulation/Makefile")),
        (
            "debug_dut.sv",
            include_str!("../../sdk/simulation/debug_dut.sv"),
        ),
        ("session.py", SIMULATION_DRIVER),
    ] {
        let file = dest.join(name);
        let mut output = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&file)
            .map_err(|e| e.to_string())?;
        output
            .write_all(text.as_bytes())
            .and_then(|_| output.sync_all())
            .map_err(|e| format!("示例文件写入失败 {name} · {e}"))?;
    }
    Ok(display_path(&dest))
}
