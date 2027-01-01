//! Short-lived engineering adapters. Only explicit, typed operations; no shell
//! or free-form argument field. External applications use their own accounts,
//! permissions and settings. A child process group manages lifetime, not trust.
use crate::{canonical_workspace, display_path, secret_store, AppState};
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::Duration,
};
use tauri::{Manager, State, WebviewWindow};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
    sync::oneshot,
};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn bound(window: &WebviewWindow, state: &AppState, workspace: &str) -> Result<PathBuf> {
    if window.label() != "main" {
        return Err("请从主工作台打开工程助手".into());
    }
    let root = canonical_workspace(state)?;
    if display_path(&root) != workspace {
        return Err("当前本地工作区已改变，请重新选择".into());
    }
    Ok(root)
}

fn resolve_source(root: &Path, relative: &str) -> Result<String> {
    let sub = Path::new(relative);
    if sub.is_absolute()
        || relative.contains(['\0', ':'])
        || sub
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err("请选择工程内的相对路径".into());
    }
    let target = root.join(sub).canonicalize().map_err(err)?;
    let ext = target
        .extension()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !target.is_file()
        || !target.starts_with(root)
        || !crate::TEXT_EXTENSIONS.contains(&ext.as_str())
            && !matches!(
                ext.as_str(),
                "rs" | "go"
                    | "java"
                    | "rb"
                    | "cs"
                    | "swift"
                    | "sql"
                    | "kt"
                    | "scala"
                    | "sh"
                    | "lua"
                    | "toml"
                    | "json"
            )
    {
        return Err("请确认源码是当前工程内可用的文本文件".into());
    }
    if target
        .strip_prefix(root)
        .map_err(err)?
        .components()
        .any(|p| {
            let name = p.as_os_str().to_string_lossy().to_ascii_lowercase();
            matches!(name.as_str(), ".git" | ".ssh" | ".digwriter") || name.starts_with(".env")
        })
    {
        return Err("不能定位到私有配置".into());
    }
    Ok(display_path(&target))
}

#[tauri::command]
pub async fn engineering_source(
    window: WebviewWindow,
    state: State<'_, AppState>,
    workspace: String,
    relative: String,
) -> Result<String> {
    let root = bound(&window, &state, &workspace)?;
    tauri::async_runtime::spawn_blocking(move || resolve_source(&root, &relative))
        .await
        .map_err(err)?
}

#[derive(Debug, Deserialize, Default)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Memo {
    op: String,
    id: String,
    revision: i64,
    title: String,
    content: String,
}

fn memory(db: &Connection, root: &Path, memo: Memo) -> Result<Value> {
    let path = display_path(root);
    let scope = format!("{:x}", Sha256::digest(path.as_bytes()));
    let purpose = |id: &str| format!("DigWriter engineering note v1/{scope}/{id}");
    db.busy_timeout(Duration::from_secs(3)).map_err(err)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS engineering_notes (
        scope TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
        updated INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(scope,id)
    );",
    )
    .map_err(err)?;
    if memo.op == "list" {
        let mut q=db.prepare("SELECT id,revision,updated,data FROM engineering_notes WHERE scope=? ORDER BY updated DESC,id").map_err(err)?;
        let mut rows = q.query([scope.as_str()]).map_err(err)?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().map_err(err)? {
            let id: String = row.get(0).map_err(err)?;
            let revision: i64 = row.get(1).map_err(err)?;
            let updated: i64 = row.get(2).map_err(err)?;
            let sealed: String = row.get(3).map_err(err)?;
            let mut entry = match secret_store::unseal(&sealed, purpose(&id).as_bytes())
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .filter(Value::is_object)
            {
                Some(item) => item,
                None => json!({"locked":true,"title":"当前用户无法解密此条记忆"}),
            };
            entry["id"] = json!(id);
            entry["revision"] = json!(revision);
            entry["updated"] = json!(updated);
            out.push(entry);
        }
        return Ok(Value::Array(out));
    }
    let new = memo.op == "save" && memo.id.is_empty() && memo.revision == 0;
    let id = if new {
        Uuid::new_v4().to_string()
    } else {
        Uuid::parse_str(&memo.id)
            .map_err(|_| "无效记忆标识")?
            .to_string()
    };
    let changed = match memo.op.as_str() {
        "save" => {
            let title = memo.title.trim();
            let text = memo.content.trim();
            if title.is_empty()
                || text.is_empty()
                || title.chars().count() > 120
                || text.len() > 65536
            {
                return Err("记忆需要标题和正文。标题最多 120 字，正文最多 64 KiB".into());
            }
            let raw = json!({"title":title,"content":text}).to_string();
            let data = secret_store::seal(&raw, purpose(&id).as_bytes())?;
            let stamp = crate::timestamp_ms() as i64;
            if new {
                db.execute("INSERT INTO engineering_notes(scope,id,revision,updated,data) VALUES(?,?,1,?,?)",
                  params![scope,id,stamp,data]).map_err(err)?
            } else {
                db.execute("UPDATE engineering_notes SET revision=revision+1,updated=?,data=? WHERE scope=? AND id=? AND revision=?",
                  params![stamp,data,scope,id,memo.revision]).map_err(err)?
            }
        }
        "delete" => db
            .execute(
                "DELETE FROM engineering_notes WHERE scope=? AND id=? AND revision=?",
                params![scope, id, memo.revision],
            )
            .map_err(err)?,
        _ => return Err("未知记忆操作".into()),
    };
    if changed != 1 {
        return Err("记忆已更新或已移除，请刷新后重试".into());
    }
    Ok(json!({"id":id,"revision":memo.revision+1}))
}

#[tauri::command]
pub async fn engineering_memory(
    window: WebviewWindow,
    state: State<'_, AppState>,
    workspace: String,
    memo: Memo,
) -> Result<Value> {
    let root = bound(&window, &state, &workspace)?;
    let home = window
        .app_handle()
        .path()
        .app_local_data_dir()
        .map_err(err)?;
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&home).map_err(err)?;
        let db = Connection::open(home.join("engineering-v1.sqlite")).map_err(err)?;
        memory(&db, &root, memo)
    })
    .await
    .map_err(err)?
}

#[derive(Default)]
struct JobsInner {
    running: HashMap<Uuid, oneshot::Sender<()>>,
    cancelled: VecDeque<Uuid>,
}
#[derive(Default)]
pub struct Jobs(Mutex<JobsInner>);
struct Ticket<'a>(&'a Jobs, Uuid);
impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        if let Ok(mut inner) = self.0 .0.lock() {
            inner.running.remove(&self.1);
        }
    }
}
impl Jobs {
    pub fn shutdown(&self) {
        if let Ok(mut inner) = self.0.lock() {
            for (_, cancel) in inner.running.drain() {
                let _ = cancel.send(());
            }
        }
    }
    fn begin(&self, id: Uuid) -> Result<(Ticket<'_>, oneshot::Receiver<()>)> {
        let mut inner = self.0.lock().map_err(|_| "任务状态不可用")?;
        if let Some(i) = inner.cancelled.iter().position(|v| *v == id) {
            inner.cancelled.remove(i);
            return Err("任务已取消".into());
        }
        if inner.running.len() >= 4 || inner.running.contains_key(&id) {
            return Err("请等待已有任务结束".into());
        }
        let (tx, rx) = oneshot::channel();
        inner.running.insert(id, tx);
        Ok((Ticket(self, id), rx))
    }
    fn stop(&self, id: Uuid) {
        if let Ok(mut inner) = self.0.lock() {
            if let Some(tx) = inner.running.remove(&id) {
                let _ = tx.send(());
            }
            // Cancellation may arrive before the initial command.
            if inner.cancelled.len() >= 64 {
                inner.cancelled.pop_front();
            }
            inner.cancelled.push_back(id);
        }
    }
}
#[tauri::command]
pub fn engineering_cancel(window: WebviewWindow, jobs: State<'_, Jobs>, id: String) -> Result<()> {
    if window.label() != "main" {
        return Err("请使用主工作台".into());
    }
    jobs.stop(Uuid::parse_str(&id).map_err(err)?);
    Ok(())
}

#[derive(Default, Deserialize, Debug)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Request {
    pub program: String,
    pub node: String,
    pub model: String,
    pub action: String,
    pub agent: String,
    pub session: String,
    pub environment: String,
    pub worktree: String,
    pub prompt: String,
    pub file: String,
    pub confirmed: bool,
}
fn selector(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 256
        && !v.starts_with('-')
        && v.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-.@:/".contains(&c))
}
fn arguments(r: &Request, root: &Path) -> Result<(&'static str, Vec<String>)> {
    if !r.confirmed {
        return Err("请先核对命令与数据范围".into());
    }
    let mut args: Vec<String> = vec![];
    let mut add = |a: &[&str]| args.extend(a.iter().map(|v| v.to_string()));
    if matches!(r.action.as_str(), "claw.ask" | "orca.send" | "orca.launch")
        && (r.prompt.trim().is_empty()
            || r.prompt.len() > 16000
            || r.prompt.trim_start().starts_with('-')
            || r.prompt.contains('\0'))
    {
        return Err("请输入有效任务，不能以选项开头，长度不超过 16000 字节".into());
    }
    if !r.model.is_empty() && !selector(&r.model) {
        return Err("请检查外部模型标识".into());
    }
    let kind = match r.action.as_str() {
        "rea.tree" => {
            let filename = Path::new(&r.file);
            if filename.is_absolute()
                || r.file.contains([':', '\0'])
                || filename
                    .components()
                    .any(|p| !matches!(p, std::path::Component::Normal(_)))
                || !filename
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("dtb"))
            {
                return Err("请选择工程内的 .dtb 设备树文件".into());
            }
            let file = root.join(filename).canonicalize().map_err(err)?;
            if !file.is_file() || !file.starts_with(root) {
                return Err("设备树超出工作区".into());
            }
            add(&["inspect-devicetree", &display_path(&file), "--json"]);
            "rea"
        }
        "graphify.update" => {
            add(&["update", &display_path(root)]);
            "graphify"
        }
        "claw.status" => {
            add(&["status", "--output-format", "json"]);
            "claw"
        }
        "claw.ask" => {
            if !r.model.is_empty() {
                add(&["--model", &r.model]);
            }
            add(&[
                "--permission-mode",
                "read-only",
                "--allowedTools",
                "read,glob",
                "--output-format",
                "json",
                "--compact",
                "-p",
                &r.prompt,
            ]);
            "claw"
        }
        "orca.hosts" | "orca.agents" | "orca.read" | "orca.send" | "orca.launch" => {
            match r.action.as_str() {
                "orca.hosts" => add(&["host", "list"]),
                "orca.agents" => add(&["agent", "list"]),
                "orca.read" | "orca.send" => {
                    if !selector(&r.session) {
                        return Err("请先明确选择 Orca 会话".into());
                    }
                    if r.action == "orca.read" {
                        add(&["agent", "read", &r.session, "--limit", "20"])
                    } else {
                        add(&["agent", "send", &r.session, &r.prompt])
                    }
                }
                "orca.launch" => {
                    if !selector(&r.agent) {
                        return Err("请输入已安装的 Agent 名称".into());
                    }
                    let folder = if r.environment.is_empty() {
                        display_path(root)
                    } else {
                        if r.worktree.is_empty()
                            || r.worktree.chars().any(char::is_control)
                            || !r.worktree.starts_with('/')
                                && !(r.worktree.as_bytes().get(1) == Some(&b':')
                                    && r.worktree
                                        .as_bytes()
                                        .get(2)
                                        .is_some_and(|c| matches!(*c, b'/' | b'\\')))
                        {
                            return Err("请选择已配对主机上的工作树绝对路径".into());
                        }
                        r.worktree.clone()
                    };
                    add(&[
                        "agent",
                        "launch",
                        "--agent",
                        &r.agent,
                        "--worktree",
                        &format!("path:{folder}"),
                        "--prompt",
                        &r.prompt,
                    ]);
                    if !r.model.is_empty() {
                        add(&["--model", &r.model]);
                    }
                }
                _ => unreachable!(),
            }
            if r.action != "orca.hosts" && !r.environment.is_empty() {
                if !selector(&r.environment) {
                    return Err("Orca 环境标识无效".into());
                }
                add(&["--environment", &r.environment]);
            }
            add(&["--json"]);
            "orca"
        }
        _ => return Err("不支持此工程助手操作".into()),
    };
    Ok((kind, args))
}

// Drain both pipes concurrently. Reject excessive responses without allocating
// from untrusted byte counts; large graph documents are loaded in a Worker.
async fn drain(reader: impl AsyncRead + Unpin, budget: usize) -> Result<Vec<u8>> {
    let mut bytes = vec![];
    reader
        .take((budget + 1) as u64)
        .read_to_end(&mut bytes)
        .await
        .map_err(err)?;
    if bytes.len() > budget {
        return Err("工具输出超过预览预算，请使用文件导入完整记录".into());
    }
    Ok(bytes)
}
async fn execute(
    path: &Path,
    args: &[String],
    root: &Path,
    mut cancel: oneshot::Receiver<()>,
) -> Result<String> {
    let mut cmd = Command::new(path);
    cmd.args(args)
        .current_dir(display_path(root))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    if cancel.try_recv().is_ok() {
        return Err("任务已取消".into());
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动选定的工具，{e}"))?;
    #[cfg(windows)]
    let _guard = crate::process_group::attach(&child).map_err(err)?;
    let stdout = child.stdout.take().ok_or("工具输出不可用")?;
    let stderr = child.stderr.take().ok_or("工具错误流不可用")?;
    let task = async {
        let (output, errors, status) = tokio::try_join!(
            drain(stdout, 16 * 1024 * 1024),
            drain(stderr, 1024 * 1024),
            async { child.wait().await.map_err(err) }
        )?;
        if !status.success() {
            let body = if errors.is_empty() { &output } else { &errors };
            return Err(format!(
                "外部工具退出 ({status})\n{}",
                String::from_utf8_lossy(body)
                    .chars()
                    .take(1500)
                    .collect::<String>()
            ));
        }
        String::from_utf8(output).map_err(|_| "工具输出不是有效的 UTF-8".into())
    };
    let outcome = tokio::select! {
        biased;
        _=&mut cancel=>Err("已停止本地命令。已提交给外部主机的任务请在对应主机核对".into()),
        res=tokio::time::timeout(Duration::from_secs(300),task)=>res.unwrap_or_else(|_|Err("本地命令等待超时，请核对外部任务状态".into())),
    };
    if outcome.is_err() {
        let _ = child.start_kill();
        let _ = child.wait().await;
    }
    outcome
}

fn rea_script(path: &Path, node: &str) -> Result<(PathBuf, String)> {
    if !path.is_absolute() {
        return Err("请选择 rea-agents 安装目录下的 scripts/rea.mjs".into());
    }
    let script = path.canonicalize().map_err(err)?;
    if !script.ends_with("scripts/rea.mjs")
        || !script.is_file()
        || script
            .to_string_lossy()
            .to_ascii_lowercase()
            .starts_with(r"\\?\unc\")
    {
        return Err("请选择本机 rea-agents 的 scripts/rea.mjs 文件".into());
    }
    let manifest = script
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("package.json");
    let meta: Value =
        serde_json::from_slice(&std::fs::read(manifest).map_err(err)?).map_err(err)?;
    if meta["name"] != "rea-agents"
        || !matches!(
            meta["bin"]["rea"].as_str(),
            Some("scripts/rea.mjs" | "./scripts/rea.mjs")
        )
    {
        return Err("此入口不匹配 rea-agents 包清单".into());
    }
    let bin = crate::studio_tools::executable(Path::new(node))?;
    if !bin
        .file_stem()
        .is_some_and(|name| name.eq_ignore_ascii_case("node"))
    {
        return Err("请选择 Node.js 的 node 可执行文件".into());
    }
    Ok((bin, display_path(&script)))
}

// Look only in the optional companion directory and absolute local PATH
// locations. No process is started and no paths in the workspace are tried.
#[tauri::command]
pub async fn engineering_programs(window: WebviewWindow) -> Result<Value> {
    if window.label() != "main" {
        return Err("请从主窗口查看本机工具".into());
    }
    tauri::async_runtime::spawn_blocking(|| {
        let mut programs = serde_json::Map::new();
        let app = std::env::current_exe().map_err(err)?;
        let dir = app
            .parent()
            .ok_or("应用目录不可用")?
            .join("engineering-tools");
        let mut folders = vec![
            dir.clone(),
            dir.join("graphify/Scripts"),
            dir.join("graphify/bin"),
            dir.join("rea"),
        ];
        if let Some(paths) = std::env::var_os("PATH") {
            folders.extend(
                std::env::split_paths(&paths)
                    .filter(|p| p.is_absolute() && !p.to_string_lossy().starts_with(['\\', '/']))
                    .take(96),
            );
            #[cfg(not(windows))]
            folders.extend(
                std::env::split_paths(&paths)
                    .filter(|p| p.is_absolute())
                    .take(96),
            );
        }
        for folder in folders {
            for (key, file) in [
                ("claw", "claw"),
                ("graphify", "graphify"),
                ("node", "node"),
                ("orca", "orca"),
                ("orca", "orca-ide"),
                ("rea", "rea"),
            ] {
                if programs.contains_key(key) {
                    continue;
                }
                let bin = folder.join(format!("{file}{}", std::env::consts::EXE_SUFFIX));
                if let Ok(valid) = crate::studio_tools::executable(&bin) {
                    programs.insert(key.into(), json!(display_path(&valid)));
                }
            }
        }
        let node = programs
            .get("node")
            .and_then(Value::as_str)
            .map(str::to_owned);
        if let Some(node) = node {
            if !programs.contains_key("rea") {
                let script = dir.join("rea/node_modules/rea-agents/scripts/rea.mjs");
                if let Ok((_, path)) = rea_script(&script, &node) {
                    programs.insert("rea".into(), json!(path));
                }
            }
        }
        Ok::<_, String>(Value::Object(programs))
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn engineering_run(
    window: WebviewWindow,
    state: State<'_, AppState>,
    jobs: State<'_, Jobs>,
    id: String,
    workspace: String,
    request: Request,
) -> Result<String> {
    let root = bound(&window, &state, &workspace)?;
    let (_ticket, cancel) = jobs.begin(Uuid::parse_str(&id).map_err(err)?)?;
    let (program, args, root) = tauri::async_runtime::spawn_blocking(move || {
        let (expected, mut args) = arguments(&request, &root)?;
        if expected == "rea" && request.program.ends_with(".mjs") {
            let (node, entry) = rea_script(Path::new(&request.program), &request.node)?;
            args.insert(0, entry);
            return Ok((node, args, root));
        }
        let path = crate::studio_tools::executable(Path::new(&request.program))?;
        let stem = path
            .file_stem()
            .and_then(|v| v.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if stem != expected && !(expected == "orca" && stem == "orca-ide") {
            return Err(format!("所选程序与当前工具不一致，请选择 {expected}"));
        }
        Ok::<_, String>((path, args, root))
    })
    .await
    .map_err(err)??;
    if canonical_workspace(&state)? != root {
        return Err("当前本地工作区已改变".into());
    }
    execute(&program, &args, &root, cancel).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(action: &str) -> Request {
        Request {
            action: action.into(),
            confirmed: true,
            ..Default::default()
        }
    }
    #[test]
    fn cli_actions_are_narrow_and_typed() {
        let root = std::env::temp_dir().canonicalize().unwrap();
        let r = Request {
            prompt: "Review my RTL".into(),
            ..request("claw.ask")
        };
        let (tool, args) = arguments(&r, &root).unwrap();
        assert_eq!(tool, "claw");
        assert_eq!(args.last().unwrap(), "Review my RTL");
        assert!(args.contains(&"read-only".into()) && args.contains(&"read,glob".into()));
        assert!(arguments(
            &Request {
                confirmed: false,
                ..r
            },
            &root
        )
        .is_err());
        assert!(arguments(
            &Request {
                prompt: "--bad".into(),
                ..request("claw.ask")
            },
            &root
        )
        .is_err());
        assert!(arguments(&request("shell"), &root).is_err());
        assert!(arguments(&request("orca.send"), &root).is_err());
        assert!(arguments(
            &Request {
                session: "--all".into(),
                ..request("orca.read")
            },
            &root
        )
        .is_err());
        let r = Request {
            agent: "codex".into(),
            environment: "paired-01".into(),
            prompt: "review".into(),
            ..request("orca.launch")
        };
        assert!(arguments(&r, &root).is_err());
        let (_, args) = arguments(
            &Request {
                worktree: "/work/Atlas".into(),
                ..r
            },
            &root,
        )
        .unwrap();
        assert!(args.contains(&"path:/work/Atlas".to_string()));
        assert_eq!(
            arguments(&request("graphify.update"), &root).unwrap().1,
            ["update", display_path(&root).as_str()]
        );
        for p in [
            "..\\outside.dtb",
            "../outside.dtb",
            "file.exe",
            "D:/upload.dtb",
            "file.dtb:zone",
        ] {
            assert!(arguments(
                &Request {
                    file: p.into(),
                    ..request("rea.tree")
                },
                &root
            )
            .is_err());
        }
    }
    #[test]
    fn cancelling_one_job_does_not_cancel_others() {
        let jobs = Jobs::default();
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let c = Uuid::new_v4();
        jobs.stop(c);
        assert!(jobs.begin(c).is_err());
        let (_a, mut ca) = jobs.begin(a).unwrap();
        let (_b, mut cb) = jobs.begin(b).unwrap();
        assert!(jobs.begin(a).is_err());
        jobs.stop(a);
        assert!(ca.try_recv().is_ok());
        assert!(cb.try_recv().is_err());
        jobs.shutdown();
        assert!(cb.try_recv().is_ok());
    }
    #[tokio::test]
    async fn output_limit_is_enforced_before_decode() {
        assert!(drain(&b"long"[..], 3).await.is_err());
        assert_eq!(drain(&b"ok"[..], 2).await.unwrap(), b"ok");
    }
    #[cfg(windows)]
    #[test]
    fn protected_memos_are_scoped_and_conflict_checked() {
        let db = Connection::open_in_memory().unwrap();
        let a = Path::new("A");
        let b = Path::new("B");
        let list = |r| {
            memory(
                &db,
                r,
                Memo {
                    op: "list".into(),
                    ..Default::default()
                },
            )
            .unwrap()
        };
        let save = |id, revision| {
            memory(
                &db,
                a,
                Memo {
                    op: "save".into(),
                    id,
                    revision,
                    title: "clock".into(),
                    content: "sample-test-125M".into(),
                },
            )
        };
        let id = save(String::new(), 0).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(list(a)[0]["content"], "sample-test-125M");
        assert_eq!(list(b), json!([]));
        let sealed: String = db
            .query_row("SELECT data FROM engineering_notes", [], |row| row.get(0))
            .unwrap();
        assert!(!sealed.contains("sample-test-125M") && sealed.starts_with("dpapi:"));
        assert!(save(id.clone(), 1).is_ok());
        assert!(save(id.clone(), 1).is_err());
        let delete = |r, rev| {
            memory(
                &db,
                r,
                Memo {
                    op: "delete".into(),
                    id: id.clone(),
                    revision: rev,
                    ..Default::default()
                },
            )
        };
        assert!(delete(b, 2).is_err());
        assert!(delete(a, 1).is_err());
        assert!(delete(a, 2).is_ok());
        assert_eq!(list(a), json!([]));
    }
}
