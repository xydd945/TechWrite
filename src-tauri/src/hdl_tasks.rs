//! HDL jobs are local, user-initiated builds. Discovery never evaluates Makefiles.
use crate::{display_path, ensure_inside, AppState};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
};
use tauri::{ipc::Channel, State};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
    sync::oneshot,
};

#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, oneshot::Sender<()>>>);

#[derive(Serialize)]
pub struct Tools {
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
    matches!(s.to_ascii_lowercase().as_str(), "makefile" | "gnumakefile")
        || s.to_ascii_lowercase().ends_with(".mk")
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
        directory: display_path(&dir),
        files,
        make: make_path().as_deref().map(display_path),
        verilator: verilator.as_deref().map(display_path),
    })
}
#[tauri::command]
pub fn hdl_stop(id: String, runs: State<'_, Runs>) -> Result<(), String> {
    if let Some(cancel) = runs.0.lock().map_err(|e| e.to_string())?.remove(&id) {
        let _ = cancel.send(());
    }
    Ok(())
}
fn valid_target(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('-')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.+-/@".contains(&b))
}
async fn output(mut stream: impl AsyncRead + Unpin, log: Channel<String>) {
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
            .send(String::from_utf8_lossy(&carry[..len]).into_owned())
            .is_err()
        {
            break;
        }
        carry.drain(..len);
    }
    if !carry.is_empty() {
        let _ = log.send(String::from_utf8_lossy(&carry).into_owned());
    }
}
fn prepare(dir: &Path, file: &str, target: &str) -> Result<Command, String> {
    if !valid_target(target)
        || !make_name(file)
        || file.contains(['\\', '/'])
        || file.starts_with('-')
    {
        return Err("无效的 Makefile 或目标".into());
    }
    let make = make_path().ok_or("未检测到 GNU Make，请配置工具链")?;
    let mut cmd = Command::new(make);
    cmd.current_dir(dir)
        .args(["-f", file, "--", target])
        .stdin(Stdio::null())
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
    target: String,
    id: String,
    log: Channel<String>,
    state: State<'_, AppState>,
    runs: State<'_, Runs>,
) -> Result<i32, String> {
    let dir = ensure_inside(Path::new(&directory), &state)?;
    let mut cmd = prepare(&dir, &file, &target)?;
    let path = ensure_inside(&dir.join(file), &state)?;
    if path.parent() != Some(&dir) || !path.is_file() {
        return Err("无效的工程文件".into());
    }
    let (tx, rx) = oneshot::channel();
    {
        let mut guard = runs.0.lock().map_err(|e| e.to_string())?;
        if !guard.is_empty() {
            return Err("已有构建任务，请先停止".into());
        }
        guard.insert(id.clone(), tx);
    }
    let result = async {
        let mut child = cmd.spawn().map_err(|e| format!("启动 GNU Make 失败 {e}"))?;
        #[cfg(windows)]
        let job =
            crate::process_group::attach(&child).map_err(|e| format!("建立构建进程组失败 {e}"))?;
        let stdout = tokio::spawn(output(child.stdout.take().unwrap(), log.clone()));
        let stderr = tokio::spawn(output(child.stderr.take().unwrap(), log));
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
    runs.0.lock().map_err(|e| e.to_string())?.remove(&id);
    result
}
#[cfg(test)]
mod tests {
    use super::*;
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
