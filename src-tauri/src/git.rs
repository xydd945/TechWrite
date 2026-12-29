//! Small, explicit wrapper around the system `git` executable.
//!
//! DigWriter deliberately does not link libgit2: the user's Git installation
//! owns credentials, hooks, filters and configuration. Every command runs with
//! `-C <repo>` and non-interactive environment variables.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::State;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

use crate::{canonical_workspace, display_path, AppState};

const DEFAULT_TIMEOUT_SECS: u64 = 60;
const NETWORK_TIMEOUT_SECS: u64 = 120;
const MAX_CONFLICT_BYTES: usize = 120_000;

#[derive(Debug)]
struct GitResult {
    stdout: String,
    stderr: String,
}

fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = cmd.as_std_mut().creation_flags(0x0800_0000);
    }
}

fn decode(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).to_string()
}

fn git_error(stderr: &str, stdout: &str) -> String {
    let text = if stderr.trim().is_empty() {
        stdout.trim()
    } else {
        stderr.trim()
    };
    if text.is_empty() {
        return "Git 操作失败（没有返回错误信息）".to_string();
    }
    let lower = text.to_lowercase();
    if lower.contains("not a git repository") {
        return "当前工作区不是 Git 仓库".to_string();
    }
    if lower.contains("could not read username")
        || lower.contains("could not read password")
        || lower.contains("authentication failed")
        || lower.contains("permission denied (publickey)")
        || lower.contains("host key verification failed")
        || lower.contains("terminal prompts disabled")
    {
        return format!(
            "{text}\n\n无法进行交互式认证。请先在系统 Git 凭据管理器或 SSH agent 中配置好账号，然后重试。"
        );
    }
    if lower.contains("conflict") {
        return format!("{text}\n\n存在合并冲突，请先在终端中解决冲突后再继续。");
    }
    text.to_string()
}

async fn run_git_paths(dir: &Path, flags: &[&str], files: &[String]) -> Result<GitResult, String> {
    if files.is_empty() {
        return Err("请至少选择一个文件".into());
    }
    // Keep short invocations compatible with older installations. Large
    // selections exceed the Windows argument buffer even for short paths.
    let bytes: usize = files.iter().map(|s| s.len() + 3).sum();
    let mut args = flags.to_vec();
    if bytes < 16_384 {
        args.push("--");
        args.extend(files.iter().map(String::as_str));
        return run_git_at(dir, &args, DEFAULT_TIMEOUT_SECS).await;
    }
    let mut input = Vec::with_capacity(bytes);
    for file in files {
        input.extend(file.as_bytes());
        input.push(0);
    }
    args.extend(["--pathspec-from-file=-", "--pathspec-file-nul"]);
    run_git_input(dir, &args, DEFAULT_TIMEOUT_SECS, Some(&input)).await
}

async fn run_git_at(dir: &Path, args: &[&str], timeout_secs: u64) -> Result<GitResult, String> {
    run_git_input(dir, args, timeout_secs, None).await
}

async fn run_git_input(
    dir: &Path,
    args: &[&str],
    timeout_secs: u64,
    input: Option<&[u8]>,
) -> Result<GitResult, String> {
    use tokio::io::AsyncWriteExt;
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(dir)
        .arg("--literal-pathspecs")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("LC_ALL", "C")
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    no_window(&mut cmd);

    let run = async {
        let Some(data) = input else {
            return cmd.output().await;
        };
        let mut child = cmd.spawn()?;
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| std::io::Error::other("缺少 Git 输入管道"))?;
        // Drain both output pipes while writing. Drop stdin to signal EOF.
        let send = async move { stdin.write_all(data).await };
        let (result, write) = tokio::join!(child.wait_with_output(), send);
        let output = result?;
        if output.status.success() {
            write?;
        }
        Ok(output)
    };
    let output = match timeout(Duration::from_secs(timeout_secs), run).await {
        Ok(Ok(output)) => output,
        Ok(Err(err)) => return Err(format!("无法运行 git: {err}")),
        Err(_) => {
            return Err("Git 操作超时。如果是网络操作，请检查网络或 SSH/HTTPS 凭据。".to_string())
        }
    };
    let stdout = decode(&output.stdout);
    let stderr = decode(&output.stderr);
    if !output.status.success() {
        return Err(git_error(&stderr, &stdout));
    }
    Ok(GitResult { stdout, stderr })
}

async fn repo_root(workspace: &Path) -> Result<Option<PathBuf>, String> {
    match run_git_at(workspace, &["rev-parse", "--show-toplevel"], 15).await {
        Ok(result) => {
            let raw = result.stdout.trim();
            if raw.is_empty() {
                return Ok(None);
            }
            let root = PathBuf::from(raw);
            Ok(Some(root.canonicalize().unwrap_or(root)))
        }
        Err(err) if err == "当前工作区不是 Git 仓库" => Ok(None),
        Err(err) => Err(err),
    }
}

async fn require_root(workspace: &Path) -> Result<PathBuf, String> {
    let root = repo_root(workspace)
        .await?
        .ok_or_else(|| "当前工作区不是 Git 仓库。请先把工作区放进一个 Git 仓库。".to_string())?;
    if !workspace.starts_with(&root) {
        return Err("Git 仓库与工作区不匹配".into());
    }
    Ok(root)
}

// The UI records the exact repo and workspace shown when it builds the
// command. Re-discover both on the native side. A delayed command must not
// silently acquire a different repository after a project switch.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitTarget {
    root: String,
    workspace: String,
    include_parent: bool,
}

fn workspace_filter(
    root: &Path,
    workspace: &Path,
    target: Option<&GitTarget>,
) -> Result<Option<String>, String> {
    let path = workspace
        .strip_prefix(root)
        .map_err(|_| "Git 仓库与工作区不匹配")?;
    let folder = slash_path(path);
    if let Some(request) = target {
        if request.root != slash_path(root) || request.workspace != folder {
            return Err("工作区或仓库已切换，请刷新 Git 面板".into());
        }
        if request.include_parent {
            return Ok(None);
        }
    }
    Ok((!folder.is_empty()).then_some(folder))
}

async fn scoped_root(
    workspace: &Path,
    target: Option<GitTarget>,
) -> Result<(PathBuf, Option<String>), String> {
    let root = require_root(workspace).await?;
    let prefix = workspace_filter(&root, workspace, target.as_ref())?;
    Ok((root, prefix))
}

async fn whole_root(workspace: &Path, target: Option<GitTarget>) -> Result<PathBuf, String> {
    let (root, prefix) = scoped_root(workspace, target).await?;
    if prefix.is_some() {
        return Err("此操作影响整个仓库，请先在 Git 面板切换到整个仓库".into());
    }
    Ok(root)
}

fn check_file_scope(file: &str, prefix: Option<&str>) -> Result<(), String> {
    if let Some(parent) = prefix {
        let allowed = file.strip_prefix(parent).and_then(|f| f.strip_prefix('/'));
        if !allowed.is_some_and(|name| !name.is_empty()) {
            return Err("所选文件不在当前工作区内".into());
        }
    }
    Ok(())
}

fn selected_files(paths: &[String], prefix: Option<&str>) -> Result<Vec<String>, String> {
    let files = clean_paths(paths)?;
    for file in &files {
        check_file_scope(file, prefix)?;
    }
    Ok(files)
}

async fn status_for(root: &Path, prefix: Option<&str>) -> Result<Vec<StatusEntry>, String> {
    let mut args = vec![
        "--no-optional-locks",
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
    ];
    if let Some(folder) = prefix {
        // A move across this boundary is a creation/deletion in this view.
        args.extend(["--no-renames", "--", folder]);
    }
    let output = run_git_at(root, &args, DEFAULT_TIMEOUT_SECS).await?;
    let mut entries = parse_status(&output.stdout);
    if prefix.is_some() {
        entries.retain(|row| check_file_scope(&row.path, prefix).is_ok());
    }
    Ok(entries)
}

fn slash_path(path: &Path) -> String {
    display_path(path).replace('\\', "/")
}

fn relative_to(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .map(slash_path)
        .unwrap_or_else(|_| slash_path(path))
}

fn clean_relative(path: &str) -> Result<String, String> {
    let path = path.replace('\\', "/");
    if path.is_empty() {
        return Err("路径为空".to_string());
    }
    if path.starts_with('/')
        || path.contains('\0')
        || path.split('/').any(|part| matches!(part, "" | "." | ".."))
    {
        return Err(format!("非法路径: {path}"));
    }
    if path.len() > 1 && path.as_bytes()[1] == b':' {
        return Err(format!("不允许绝对路径: {path}"));
    }
    Ok(path)
}

fn clean_paths(paths: &[String]) -> Result<Vec<String>, String> {
    if paths.is_empty() {
        return Err("请至少选择一个文件".to_string());
    }
    paths.iter().map(|path| clean_relative(path)).collect()
}

fn validate_commit_id(commit: &str) -> Result<String, String> {
    let commit = commit.trim();
    if commit.len() < 4 || commit.len() > 64 || !commit.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err(format!("非法提交 ID: {commit}"));
    }
    Ok(commit.to_string())
}

fn validate_branch_name(branch: &str) -> Result<String, String> {
    let branch = branch.trim();
    if branch.is_empty()
        || branch.starts_with('-')
        || branch.contains("..")
        || branch.contains('\0')
        || branch.contains(' ')
    {
        return Err(format!("非法分支名: {branch}"));
    }
    Ok(branch.to_string())
}

fn validate_stash_selector(selector: &str) -> Result<String, String> {
    let selector = selector.trim();
    let ok = selector
        .strip_prefix("stash@{")
        .and_then(|rest| rest.strip_suffix('}'))
        .map(|index| !index.is_empty() && index.chars().all(|ch| ch.is_ascii_digit()))
        .unwrap_or(false);
    if !ok {
        return Err(format!("非法 stash 选择器: {selector}"));
    }
    Ok(selector.to_string())
}

fn initials(text: &str) -> String {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return "?".to_string();
    }
    let mut chars = trimmed.chars();
    match chars.next() {
        None => "?".to_string(),
        Some(first) => {
            if first.is_ascii_alphabetic() {
                let mut out = String::new();
                out.extend(first.to_uppercase());
                if let Some(second) = chars.next() {
                    if second.is_ascii_alphabetic() {
                        out.extend(second.to_uppercase());
                    }
                }
                out
            } else {
                first.to_string()
            }
        }
    }
}

fn refs_list(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(|item| item.trim_start_matches("HEAD -> ").to_string())
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub is_repo: bool,
    pub root: String,
    pub workspace: String,
    pub branch: String,
    pub head: String,
    pub detached: bool,
    pub upstream: String,
    pub ahead: u32,
    pub behind: u32,
    pub remotes: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusEntry {
    pub path: String,
    pub orig_path: String,
    pub index: String,
    pub worktree: String,
    pub staged: bool,
    pub untracked: bool,
    pub conflict: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitEntry {
    pub hash: String,
    pub short: String,
    pub parents: Vec<String>,
    pub author: String,
    pub initials: String,
    pub email: String,
    pub time: i64,
    pub subject: String,
    pub refs: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchEntry {
    pub name: String,
    pub current: bool,
    pub remote: bool,
    pub upstream: String,
    pub short: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    pub selector: String,
    pub message: String,
    pub date: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitResult {
    pub hash: String,
    pub short: String,
    pub subject: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAuthor {
    pub name: String,
    pub email: String,
    pub time: i64,
}

async fn ahead_behind(root: &Path, upstream: &str) -> (u32, u32) {
    if upstream.is_empty() {
        return (0, 0);
    }
    let range = format!("{upstream}...HEAD");
    match run_git_at(root, &["rev-list", "--left-right", "--count", &range], 15).await {
        Ok(result) => {
            let mut parts = result.stdout.split_whitespace();
            let behind = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
            let ahead = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
            (ahead, behind)
        }
        Err(_) => (0, 0),
    }
}

#[tauri::command]
pub async fn git_repo_info(state: State<'_, AppState>) -> Result<RepoInfo, String> {
    let workspace = canonical_workspace(&state)?;
    let Some(root) = repo_root(&workspace).await? else {
        return Ok(RepoInfo {
            is_repo: false,
            root: String::new(),
            workspace: String::new(),
            branch: String::new(),
            head: String::new(),
            detached: false,
            upstream: String::new(),
            ahead: 0,
            behind: 0,
            remotes: Vec::new(),
        });
    };

    let (branch_result, hash, upstream_result, remotes_result) = tokio::join!(
        run_git_at(&root, &["symbolic-ref", "--short", "-q", "HEAD"], 10),
        run_git_at(&root, &["rev-parse", "--short", "HEAD"], 10),
        run_git_at(
            &root,
            &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
            10
        ),
        run_git_at(&root, &["remote"], 10)
    );
    let detached = branch_result.is_err();
    let value =
        |r: Result<GitResult, String>| r.map(|v| v.stdout.trim().to_string()).unwrap_or_default();
    let branch = value(branch_result);
    let head = value(hash);
    let upstream = value(upstream_result);
    let (ahead, behind) = ahead_behind(&root, &upstream).await;
    let remotes = value(remotes_result)
        .lines()
        .filter(|r| !r.is_empty())
        .map(str::to_owned)
        .collect();

    Ok(RepoInfo {
        is_repo: true,
        root: slash_path(&root),
        workspace: relative_to(&root, &workspace),
        branch: if detached {
            "detached".to_string()
        } else {
            branch
        },
        head,
        detached,
        upstream,
        ahead,
        behind,
        remotes,
    })
}

#[tauri::command]
pub async fn git_status(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<Vec<StatusEntry>, String> {
    let workspace = canonical_workspace(&state)?;
    let (root, prefix) = scoped_root(&workspace, target).await?;
    status_for(&root, prefix.as_deref()).await
}

fn parse_status(stdout: &str) -> Vec<StatusEntry> {
    let mut entries = Vec::new();
    let parts: Vec<&str> = stdout.split('\0').collect();
    let mut index = 0usize;
    while index < parts.len() {
        let part = parts[index];
        if part.len() < 3 {
            index += 1;
            continue;
        }
        let code = &part[..2];
        let path = &part[3..];
        let mut orig_path = String::new();
        if code.starts_with('R') || code.starts_with('C') {
            if index + 1 < parts.len() {
                orig_path = parts[index + 1].to_string();
                index += 1;
            }
        }
        let x = code.chars().next().unwrap_or(' ');
        let y = code.chars().nth(1).unwrap_or(' ');
        let untracked = code == "??";
        let conflict = matches!(code, "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU");
        entries.push(StatusEntry {
            path: path.to_string(),
            orig_path,
            index: x.to_string(),
            worktree: y.to_string(),
            staged: !untracked && x != ' ',
            untracked,
            conflict,
        });
        index += 1;
    }
    entries.sort_by(|a, b| {
        b.staged
            .cmp(&a.staged)
            .then_with(|| a.untracked.cmp(&b.untracked))
            .then_with(|| a.path.cmp(&b.path))
    });
    entries
}

#[tauri::command]
pub async fn git_stage(
    target: Option<GitTarget>,
    paths: Vec<String>,
    staged: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let (root, prefix) = scoped_root(&workspace, target).await?;
    let files = selected_files(&paths, prefix.as_deref())?;
    let flags = if staged {
        ["add", "-A"]
    } else {
        ["restore", "--staged"]
    };
    match run_git_paths(&root, &flags, &files).await {
        Ok(_) => Ok(()),
        Err(err) if !staged && err.contains("could not resolve HEAD") => {
            run_git_paths(&root, &["rm", "--cached", "--quiet"], &files).await?;
            Ok(())
        }
        Err(err) => Err(err),
    }
}

#[tauri::command]
pub async fn git_commit(
    target: Option<GitTarget>,
    files: Vec<String>,
    message: String,
    name: String,
    email: String,
    state: State<'_, AppState>,
) -> Result<CommitResult, String> {
    let message = message.trim();
    if message.is_empty() {
        return Err("提交说明不能为空".to_string());
    }
    if name.trim().is_empty() || email.trim().is_empty() {
        return Err("请先在设置中填写 Git 用户名和邮箱".to_string());
    }
    let workspace = canonical_workspace(&state)?;
    let (root, prefix) = scoped_root(&workspace, target).await?;
    let files = selected_files(&files, prefix.as_deref())?;
    run_git_paths(&root, &["add", "-A"], &files).await?;

    let name_config = format!("user.name={}", name.trim());
    let email_config = format!("user.email={}", email.trim());
    let commit_args = vec![
        "-c",
        name_config.as_str(),
        "-c",
        email_config.as_str(),
        "commit",
        "--only",
        "-m",
        message,
    ];
    let result = run_git_paths(&root, &commit_args, &files).await?;
    let hash = run_git_at(&root, &["rev-parse", "HEAD"], 10)
        .await?
        .stdout
        .trim()
        .to_string();
    let short = run_git_at(&root, &["rev-parse", "--short", "HEAD"], 10)
        .await?
        .stdout
        .trim()
        .to_string();
    let subject = result
        .stdout
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("")
        .trim()
        .to_string();
    Ok(CommitResult {
        hash,
        short,
        subject,
    })
}

// Minimap needs only zero-context hunk locations, never a second copy of
// the file. Work relative to the opened directory, even in a nested repo.
fn hunk_ranges(diff: &str) -> Vec<[usize; 3]> {
    diff.lines()
        .filter_map(|s| {
            let mut fields = s.strip_prefix("@@ -")?.split_ascii_whitespace();
            let old = fields.next()?;
            let new = fields.next()?.strip_prefix('+')?;
            if fields.next()? != "@@" {
                return None;
            }
            let size = |span: &str| {
                span.split_once(',')
                    .map_or(Some(1), |(_, n)| n.parse::<usize>().ok())
            };
            let line = new.split(',').next()?.parse::<usize>().ok()?;
            Some([line, size(old)?, size(new)?])
        })
        .collect()
}

#[tauri::command]
pub async fn git_line_hunks(
    path: String,
    state: State<'_, AppState>,
) -> Result<Vec<[usize; 3]>, String> {
    let workspace = canonical_workspace(&state)?;
    let file = crate::ensure_inside(Path::new(&path), &state)?;
    if !file.starts_with(&workspace) || !file.is_file() {
        return Ok(Vec::new());
    }
    let rel = clean_relative(&relative_to(&workspace, &file))?;
    let options = [
        "-c",
        "core.fsmonitor=false",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--unified=0",
        "HEAD",
        "--",
        &rel,
    ];
    let patch = run_git_at(&workspace, &options, 8).await;
    let lines = match patch {
        Ok(ref result) if !result.stdout.is_empty() => hunk_ranges(&result.stdout),
        _ => {
            // Untracked and staged files on an unborn branch have no HEAD.
            let status = run_git_at(
                &workspace,
                &[
                    "--no-optional-locks",
                    "-c",
                    "core.fsmonitor=false",
                    "status",
                    "--porcelain=v1",
                    "--untracked-files=normal",
                    "--",
                    &rel,
                ],
                8,
            ).await?;
            if status.stdout.starts_with("??") || status.stdout.starts_with('A') {
                vec![[1, 0, u32::MAX as usize]]
            } else {
                Vec::new()
            }
        }
    };
    if workspace != canonical_workspace(&state)? {
        return Err("工作区已切换".into());
    }
    Ok(lines)
}

#[tauri::command]
pub async fn git_diff(
    target: Option<GitTarget>,
    path: String,
    staged: bool,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let workspace = canonical_workspace(&state)?;
    let (root, prefix) = scoped_root(&workspace, target).await?;
    let file = clean_relative(&path)?;
    check_file_scope(&file, prefix.as_deref())?;
    let mut args = vec![
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--unified=3",
    ];
    if prefix.is_some() {
        args.push("--no-renames");
    }
    if staged {
        args.push("--cached");
    }
    args.push("--");
    args.push(&file);
    let result = run_git_at(&root, &args, DEFAULT_TIMEOUT_SECS).await?;
    let text = if result.stdout.trim().is_empty() {
        "（无差异，可能是未跟踪文件）".to_string()
    } else {
        result.stdout
    };
    Ok(diff_response(text))
}

#[tauri::command]
pub async fn git_show(
    target: Option<GitTarget>,
    commit: String,
    path: Option<String>,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let workspace = canonical_workspace(&state)?;
    let (root, prefix) = scoped_root(&workspace, target).await?;
    let commit = validate_commit_id(&commit)?;
    let mut args = vec![
        "show",
        "--no-color",
        "--format=",
        "--no-ext-diff",
        "--no-textconv",
        "--unified=3",
        &commit,
    ];
    if prefix.is_some() {
        args.push("--no-renames");
    }
    let file = if let Some(path) = path {
        let file = clean_relative(&path)?;
        check_file_scope(&file, prefix.as_deref())?;
        Some(file)
    } else {
        prefix
    };
    if let Some(file) = &file {
        args.push("--");
        args.push(file);
    }
    let result = run_git_at(&root, &args, DEFAULT_TIMEOUT_SECS).await?;
    Ok(diff_response(result.stdout))
}

// Send the complete decoded patch as bytes. The frontend only mounts
// visible rows, and does not have to parse a second JSON-escaped copy.
fn diff_response(text: String) -> tauri::ipc::Response {
    tauri::ipc::Response::new(text.into_bytes())
}

#[tauri::command]
pub async fn git_log(
    target: Option<GitTarget>,
    limit: u32,
    all: bool,
    state: State<'_, AppState>,
) -> Result<Vec<CommitEntry>, String> {
    let workspace = canonical_workspace(&state)?;
    let (root, prefix) = scoped_root(&workspace, target).await?;
    let limit = limit.clamp(1, 500);
    let limit_arg = format!("-n{limit}");
    let mut args = vec!["log", "--topo-order", "--date-order", &limit_arg];
    if all {
        args.push("--all");
    } else {
        args.push("HEAD");
    }
    args.push("--parents");
    args.push("--pretty=format:%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D%x1e");
    if let Some(folder) = prefix.as_deref() {
        args.extend(["--", folder]);
    }
    let result = run_git_at(&root, &args, DEFAULT_TIMEOUT_SECS).await?;
    let mut commits = Vec::new();
    for record in result.stdout.split('\x1e') {
        let record = record.trim_matches(['\n', '\r']);
        if record.is_empty() {
            continue;
        }
        let fields: Vec<&str> = record.split('\x1f').collect();
        if fields.len() < 7 {
            continue;
        }
        let hash = fields[0].to_string();
        commits.push(CommitEntry {
            short: hash.chars().take(8).collect(),
            hash,
            parents: fields[1]
                .split_whitespace()
                .map(ToString::to_string)
                .collect(),
            author: fields[2].to_string(),
            email: fields[3].to_string(),
            time: fields[4].parse().unwrap_or(0),
            subject: fields[5].to_string(),
            refs: refs_list(fields[6]),
            initials: initials(fields[2]),
        });
    }
    Ok(commits)
}

#[tauri::command]
pub async fn git_branches(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<Vec<BranchEntry>, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let result = run_git_at(
        &root,
        &[
            "for-each-ref",
            "--format=%(refname)%1f%(refname:short)%1f%(objectname:short)%1f%(HEAD)%1f%(upstream:short)",
            "refs/heads",
            "refs/remotes",
        ],
        DEFAULT_TIMEOUT_SECS,
    )
    .await?;
    let mut branches = Vec::new();
    for line in result.stdout.lines() {
        let fields: Vec<&str> = line.split('\x1f').collect();
        if fields.len() < 5 {
            continue;
        }
        let full = fields[0];
        let name = fields[1].to_string();
        if name.is_empty() || name.ends_with("/HEAD") {
            continue;
        }
        branches.push(BranchEntry {
            name,
            current: fields[3].trim() == "*",
            remote: full.starts_with("refs/remotes/"),
            upstream: fields[4].to_string(),
            short: fields[2].to_string(),
        });
    }
    branches.sort_by(|a, b| {
        b.current
            .cmp(&a.current)
            .then_with(|| a.remote.cmp(&b.remote))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(branches)
}

#[tauri::command]
pub async fn git_checkout_commit(
    target: Option<GitTarget>,
    commit: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let commit = validate_commit_id(&commit)?;
    run_git_at(
        &root,
        &["switch", "--detach", &commit],
        DEFAULT_TIMEOUT_SECS,
    )
    .await?;
    Ok(())
}

#[tauri::command]
pub async fn git_switch_branch(
    target: Option<GitTarget>,
    branch: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let branch = validate_branch_name(&branch)?;
    let local = run_git_at(
        &root,
        &[
            "show-ref",
            "--verify",
            "--quiet",
            &format!("refs/heads/{branch}"),
        ],
        10,
    )
    .await
    .is_ok();
    if local {
        run_git_at(&root, &["switch", &branch], DEFAULT_TIMEOUT_SECS).await?;
    } else {
        let remote = run_git_at(
            &root,
            &[
                "show-ref",
                "--verify",
                "--quiet",
                &format!("refs/remotes/{branch}"),
            ],
            10,
        )
        .await
        .is_ok();
        if !remote {
            return Err(format!("分支不存在: {branch}"));
        }
        run_git_at(&root, &["switch", "--track", &branch], DEFAULT_TIMEOUT_SECS).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_fetch(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let result = run_git_at(&root, &["fetch", "--prune"], NETWORK_TIMEOUT_SECS).await?;
    Ok([result.stdout.trim(), result.stderr.trim()]
        .iter()
        .filter(|text| !text.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("\n"))
}

#[tauri::command]
pub async fn git_pull(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let result = run_git_at(&root, &["pull", "--ff-only"], NETWORK_TIMEOUT_SECS).await?;
    Ok([result.stdout.trim(), result.stderr.trim()]
        .iter()
        .filter(|text| !text.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("\n"))
}

#[tauri::command]
pub async fn git_push(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let branch = run_git_at(&root, &["rev-parse", "--abbrev-ref", "HEAD"], 10)
        .await?
        .stdout
        .trim()
        .to_string();
    if branch.is_empty() || branch == "HEAD" {
        return Err("当前处于 detached HEAD，请先切换到一个分支再推送".to_string());
    }
    let upstream = run_git_at(
        &root,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
        10,
    )
    .await
    .map(|result| result.stdout.trim().to_string())
    .unwrap_or_default();
    let result = if upstream.is_empty() {
        let remotes = run_git_at(&root, &["remote"], 10)
            .await?
            .stdout
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(ToString::to_string)
            .collect::<Vec<_>>();
        let remote = remotes
            .iter()
            .find(|name| name.as_str() == "origin")
            .cloned()
            .or_else(|| remotes.first().cloned())
            .ok_or_else(|| "仓库没有配置远程地址".to_string())?;
        run_git_at(
            &root,
            &["push", "-u", &remote, &branch],
            NETWORK_TIMEOUT_SECS,
        )
        .await?
    } else {
        run_git_at(&root, &["push"], NETWORK_TIMEOUT_SECS).await?
    };
    Ok([result.stdout.trim(), result.stderr.trim()]
        .iter()
        .filter(|text| !text.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("\n"))
}

#[tauri::command]
pub async fn git_stash_list(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<Vec<StashEntry>, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let result = run_git_at(
        &root,
        &["stash", "list", "--pretty=format:%gd%x1f%s%x1f%ci"],
        DEFAULT_TIMEOUT_SECS,
    )
    .await?;
    let mut stashes = Vec::new();
    for line in result.stdout.lines() {
        let fields: Vec<&str> = line.split('\x1f').collect();
        if fields.len() < 3 {
            continue;
        }
        stashes.push(StashEntry {
            selector: fields[0].to_string(),
            message: fields[1].to_string(),
            date: fields[2].to_string(),
        });
    }
    Ok(stashes)
}

#[tauri::command]
pub async fn git_stash_push(
    target: Option<GitTarget>,
    message: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let message = message.trim();
    let mut args = vec!["stash", "push", "-u"];
    if !message.is_empty() {
        args.push("-m");
        args.push(message);
    }
    run_git_at(&root, &args, DEFAULT_TIMEOUT_SECS).await?;
    Ok(())
}

#[tauri::command]
pub async fn git_stash_apply(
    target: Option<GitTarget>,
    selector: String,
    pop: bool,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let selector = validate_stash_selector(&selector)?;
    let verb = if pop { "pop" } else { "apply" };
    let result = run_git_at(&root, &["stash", verb, &selector], DEFAULT_TIMEOUT_SECS).await?;
    Ok([result.stdout.trim(), result.stderr.trim()]
        .iter()
        .filter(|text| !text.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("\n"))
}

#[tauri::command]
pub async fn git_stash_drop(
    target: Option<GitTarget>,
    selector: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let selector = validate_stash_selector(&selector)?;
    run_git_at(&root, &["stash", "drop", &selector], DEFAULT_TIMEOUT_SECS).await?;
    Ok(())
}

#[tauri::command]
pub async fn git_file_author(
    path: String,
    state: State<'_, AppState>,
) -> Result<Option<FileAuthor>, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let file = clean_relative(&path)?;
    let prefix = workspace
        .strip_prefix(&root)
        .ok()
        .map(|value| value.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let file = if prefix.is_empty() {
        file
    } else {
        format!("{}/{}", prefix.trim_end_matches('/'), file)
    };
    let result = run_git_at(
        &root,
        &["log", "-1", "--format=%an%x1f%ae%x1f%at", "--", &file],
        DEFAULT_TIMEOUT_SECS,
    )
    .await?;
    let line = result.stdout.trim();
    if line.is_empty() {
        return Ok(None);
    }
    let fields: Vec<&str> = line.split('\x1f').collect();
    if fields.len() < 3 {
        return Ok(None);
    }
    Ok(Some(FileAuthor {
        name: fields[0].to_string(),
        email: fields[1].to_string(),
        time: fields[2].parse().unwrap_or(0),
    }))
}

#[tauri::command]
pub async fn git_clean_check(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let result = run_git_at(
        &root,
        &["status", "--porcelain=v1", "--untracked-files=all"],
        DEFAULT_TIMEOUT_SECS,
    )
    .await?;
    Ok(result.stdout.trim().is_empty())
}

/* ---------------- 冲突解决 ---------------- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    pub path: String,
    pub code: String,
    pub kind: String,
    pub ours: Option<String>,
    pub theirs: Option<String>,
    pub base: Option<String>,
    pub worktree: Option<String>,
    pub binary: bool,
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictState {
    pub active: bool,
    pub kind: String,
    pub head_label: String,
    pub incoming_label: String,
    pub files: Vec<ConflictFile>,
}

fn conflict_kind_of_code(code: &str) -> &'static str {
    match code {
        "UU" => "both-modified",
        "AA" => "both-added",
        "DD" => "both-deleted",
        "DU" => "deleted-by-us",
        "UD" => "deleted-by-them",
        "AU" => "added-by-us",
        "UA" => "added-by-them",
        _ => "unknown",
    }
}

/// 三方内容 → (可展示文本, 是否二进制, 是否截断)。
/// 二进制或非法 UTF-8 一律不返回文本：解决时由后端直接写回原始字节，避免任何编码损坏。
fn blob_field(bytes: Vec<u8>) -> (Option<String>, bool, bool) {
    if bytes.iter().any(|byte| *byte == 0) {
        return (None, true, false);
    }
    match String::from_utf8(bytes) {
        Ok(text) => {
            if text.len() > MAX_CONFLICT_BYTES {
                let mut cut = MAX_CONFLICT_BYTES;
                while cut > 0 && !text.is_char_boundary(cut) {
                    cut -= 1;
                }
                (Some(text[..cut].to_string()), false, true)
            } else {
                (Some(text), false, false)
            }
        }
        Err(_) => (None, true, false),
    }
}

async fn run_git_bytes(dir: &Path, args: &[&str], timeout_secs: u64) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(dir)
        .arg("--literal-pathspecs")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    no_window(&mut cmd);
    let output = match timeout(Duration::from_secs(timeout_secs), cmd.output()).await {
        Ok(Ok(output)) => output,
        Ok(Err(err)) => return Err(format!("无法运行 git: {err}")),
        Err(_) => return Err("Git 操作超时。".to_string()),
    };
    if !output.status.success() {
        return Err(git_error(&decode(&output.stderr), &decode(&output.stdout)));
    }
    Ok(output.stdout)
}

async fn git_dir_of(root: &Path) -> Option<PathBuf> {
    run_git_at(root, &["rev-parse", "--absolute-git-dir"], 10)
        .await
        .ok()
        .map(|result| PathBuf::from(result.stdout.trim()))
        .filter(|path| !path.as_os_str().is_empty())
}

/// 当前进行中的多步操作：rebase 优先（rebase 内部也会留下 CHERRY_PICK_HEAD）。
async fn conflict_kind_now(root: &Path) -> String {
    let Some(git_dir) = git_dir_of(root).await else {
        return String::new();
    };
    if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        return "rebase".to_string();
    }
    if git_dir.join("CHERRY_PICK_HEAD").exists() {
        return "cherry-pick".to_string();
    }
    if git_dir.join("MERGE_HEAD").exists() {
        return "merge".to_string();
    }
    if git_dir.join("REVERT_HEAD").exists() {
        return "revert".to_string();
    }
    String::new()
}

async fn head_label(root: &Path) -> String {
    if let Ok(result) = run_git_at(root, &["symbolic-ref", "--short", "-q", "HEAD"], 10).await {
        let name = result.stdout.trim().to_string();
        if !name.is_empty() {
            return name;
        }
    }
    run_git_at(root, &["rev-parse", "--short", "HEAD"], 10)
        .await
        .map(|result| result.stdout.trim().to_string())
        .unwrap_or_default()
}

async fn incoming_label(root: &Path, kind: &str) -> String {
    let Some(git_dir) = git_dir_of(root).await else {
        return String::new();
    };
    match kind {
        "merge" => fs::read_to_string(git_dir.join("MERGE_MSG"))
            .ok()
            .and_then(|text| {
                text.lines()
                    .map(str::trim)
                    .find(|line| !line.is_empty())
                    .map(str::to_string)
            })
            .unwrap_or_default(),
        "rebase" => {
            let onto = fs::read_to_string(git_dir.join("rebase-merge").join("onto"))
                .or_else(|_| fs::read_to_string(git_dir.join("rebase-apply").join("onto")))
                .map(|text| text.trim().chars().take(8).collect::<String>())
                .unwrap_or_default();
            let head_name = fs::read_to_string(git_dir.join("rebase-merge").join("head-name"))
                .map(|text| text.trim().to_string())
                .unwrap_or_default();
            if onto.is_empty() {
                head_name
            } else {
                format!("{head_name} → {onto}")
            }
        }
        "cherry-pick" | "revert" => {
            let head_file = if kind == "cherry-pick" {
                git_dir.join("CHERRY_PICK_HEAD")
            } else {
                git_dir.join("REVERT_HEAD")
            };
            let hash = fs::read_to_string(head_file)
                .map(|text| text.trim().to_string())
                .unwrap_or_default();
            if hash.is_empty() {
                return String::new();
            }
            run_git_at(root, &["log", "-1", "--format=%s", &hash], 10)
                .await
                .map(|result| result.stdout.trim().to_string())
                .unwrap_or_default()
        }
        _ => String::new(),
    }
}

#[tauri::command]
pub async fn git_conflict_state(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<ConflictState, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let kind = conflict_kind_now(&root).await;
    if kind.is_empty() {
        return Ok(ConflictState {
            active: false,
            kind: String::new(),
            head_label: head_label(&root).await,
            incoming_label: String::new(),
            files: Vec::new(),
        });
    }
    let status = run_git_at(
        &root,
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
        DEFAULT_TIMEOUT_SECS,
    )
    .await?;
    let mut files = Vec::new();
    for entry in parse_status(&status.stdout) {
        if !entry.conflict {
            continue;
        }
        let code = format!("{}{}", entry.index, entry.worktree);
        let path = entry.path.clone();
        let ours_raw = run_git_bytes(&root, &["show", &format!(":2:{path}")], 15)
            .await
            .ok();
        let theirs_raw = run_git_bytes(&root, &["show", &format!(":3:{path}")], 15)
            .await
            .ok();
        let base_raw = run_git_bytes(&root, &["show", &format!(":1:{path}")], 15)
            .await
            .ok();
        let mut binary = false;
        let mut truncated = false;
        let (ours, ours_binary, ours_trunc) = match ours_raw {
            Some(bytes) => blob_field(bytes),
            None => (None, false, false),
        };
        let (theirs, theirs_binary, theirs_trunc) = match theirs_raw {
            Some(bytes) => blob_field(bytes),
            None => (None, false, false),
        };
        let (base, base_binary, base_trunc) = match base_raw {
            Some(bytes) => blob_field(bytes),
            None => (None, false, false),
        };
        binary |= ours_binary || theirs_binary || base_binary;
        truncated |= ours_trunc || theirs_trunc || base_trunc;
        let worktree = match tokio::fs::read(root.join(&path)).await {
            Ok(bytes) => {
                let (text, work_binary, work_trunc) = blob_field(bytes);
                binary |= work_binary;
                truncated |= work_trunc;
                text
            }
            Err(_) => None,
        };
        files.push(ConflictFile {
            kind: conflict_kind_of_code(&code).to_string(),
            code,
            path,
            ours,
            theirs,
            base,
            worktree,
            binary,
            truncated,
        });
    }
    let head_label = head_label(&root).await;
    let incoming_label = incoming_label(&root, &kind).await;
    Ok(ConflictState {
        active: true,
        kind,
        head_label,
        incoming_label,
        files,
    })
}

async fn stage_side(root: &Path, file: &str, stage: u8, full: &Path) -> Result<(), String> {
    let spec = format!(":{stage}:{file}");
    match run_git_bytes(root, &["show", &spec], 15).await {
        Ok(bytes) => {
            if let Some(parent) = full.parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            tokio::fs::write(full, &bytes)
                .await
                .map_err(|err| format!("写入 {file} 失败: {err}"))?;
            run_git_at(root, &["add", "-A", "--", file], DEFAULT_TIMEOUT_SECS).await?;
            Ok(())
        }
        Err(_) => {
            let _ = tokio::fs::remove_file(full).await;
            run_git_at(
                root,
                &["rm", "-f", "--quiet", "--ignore-unmatch", "--", file],
                DEFAULT_TIMEOUT_SECS,
            )
            .await?;
            Ok(())
        }
    }
}

#[tauri::command]
pub async fn git_conflict_resolve(
    target: Option<GitTarget>,
    path: String,
    strategy: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let file = clean_relative(&path)?;
    let full = root.join(&file);
    match strategy.trim().to_lowercase().as_str() {
        "ours" => stage_side(&root, &file, 2, &full).await,
        "theirs" => stage_side(&root, &file, 3, &full).await,
        "union" => {
            let ours = run_git_bytes(&root, &["show", &format!(":2:{file}")], 15)
                .await
                .ok();
            let theirs = run_git_bytes(&root, &["show", &format!(":3:{file}")], 15)
                .await
                .ok();
            let merged = match (ours, theirs) {
                (Some(ours), Some(theirs)) => {
                    let mut bytes = ours;
                    if !bytes.is_empty() && !bytes.ends_with(b"\n") {
                        bytes.push(b'\n');
                    }
                    bytes.extend_from_slice(&theirs);
                    bytes
                }
                (Some(ours), None) => ours,
                (None, Some(theirs)) => theirs,
                (None, None) => return Err(format!("{file} 在我们与他们的版本中都不存在")),
            };
            if let Some(parent) = full.parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            tokio::fs::write(&full, &merged)
                .await
                .map_err(|err| format!("写入 {file} 失败: {err}"))?;
            run_git_at(&root, &["add", "-A", "--", &file], DEFAULT_TIMEOUT_SECS).await?;
            Ok(())
        }
        "delete" => {
            let _ = tokio::fs::remove_file(&full).await;
            run_git_at(
                &root,
                &["rm", "-f", "--quiet", "--ignore-unmatch", "--", &file],
                DEFAULT_TIMEOUT_SECS,
            )
            .await?;
            Ok(())
        }
        other => Err(format!("未知的冲突解决策略: {other}")),
    }
}

#[tauri::command]
pub async fn git_conflict_continue(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let kind = conflict_kind_now(&root).await;
    let (verb, label) = match kind.as_str() {
        "merge" => ("merge", "合并"),
        "rebase" => ("rebase", "变基"),
        "cherry-pick" => ("cherry-pick", "拣选"),
        "revert" => ("revert", "回退"),
        _ => return Err("当前没有进行中的合并、变基或拣选".to_string()),
    };
    let result = run_git_at(
        &root,
        &["-c", "core.editor=true", verb, "--continue"],
        NETWORK_TIMEOUT_SECS,
    )
    .await?;
    Ok([
        format!("已继续{label}。"),
        result.stdout.trim().to_string(),
        result.stderr.trim().to_string(),
    ]
    .iter()
    .filter(|text| !text.is_empty())
    .cloned()
    .collect::<Vec<_>>()
    .join("\n"))
}

#[tauri::command]
pub async fn git_conflict_abort(
    target: Option<GitTarget>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = whole_root(&workspace, target).await?;
    let kind = conflict_kind_now(&root).await;
    let (verb, label) = match kind.as_str() {
        "merge" => ("merge", "合并"),
        "rebase" => ("rebase", "变基"),
        "cherry-pick" => ("cherry-pick", "拣选"),
        "revert" => ("revert", "回退"),
        _ => return Err("当前没有可以中止的合并、变基或拣选".to_string()),
    };
    run_git_at(&root, &[verb, "--abort"], NETWORK_TIMEOUT_SECS).await?;
    Ok(format!("已中止{label}。"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overview_hunks_do_not_include_file_contents() {
        let patch = "@@ -1 +1,3 @@ method\n+secret\n@@ -6,0 +9 @@\n@@ -11,3 +14,0 @@\n@@ not a hunk\n";
        assert_eq!(super::hunk_ranges(patch), vec![[1, 1, 3], [9, 0, 1], [14, 3, 0]]);
    }
    #[test]
    fn nested_git_workspaces_require_an_exact_scope() {
        let root = Path::new("board");
        let folder = root.join("fpga").join("lanes");
        let mut request = GitTarget {
            root: "board".into(),
            workspace: "fpga/lanes".into(),
            include_parent: false,
        };
        assert_eq!(workspace_filter(root, root, None).unwrap(), None);
        assert_eq!(
            workspace_filter(root, &folder, None).unwrap().as_deref(),
            Some("fpga/lanes")
        );
        assert!(workspace_filter(root, Path::new("unrelated"), None).is_err());
        let prefix = workspace_filter(root, &folder, Some(&request)).unwrap();
        for path in [
            "fpga/lanes2/x.sv",
            "fpga/lanes/../x.sv",
            "fpga/lanes",
            "outside.sv",
            "/outside",
            "C:/outside",
        ] {
            assert!(
                selected_files(&[path.into()], prefix.as_deref()).is_err(),
                "{path}"
            );
        }
        let inside = vec![
            "fpga/lanes/sample[3].sv".into(),
            "fpga/lanes/空 格.md".into(),
        ];
        assert_eq!(selected_files(&inside, prefix.as_deref()).unwrap(), inside);
        request.include_parent = true;
        assert!(workspace_filter(root, &folder, Some(&request))
            .unwrap()
            .is_none());
        assert!(workspace_filter(root, &root.join("fpga"), Some(&request)).is_err());
        assert!(workspace_filter(
            Path::new("peer"),
            Path::new("peer/fpga/lanes"),
            Some(&request)
        )
        .is_err());
    }

    #[test]
    fn response_preserves_tail_of_large_multilingual_patch() {
        use tauri::ipc::{InvokeResponseBody, IpcResponse};
        let source = format!("{}\n+末行 BUS[31] = 1\n", "线\t旧值\n".repeat(120_000));
        let raw = diff_response(source.clone()).body().unwrap();
        let InvokeResponseBody::Raw(bytes) = raw else {
            panic!("expected a raw patch response")
        };
        assert_eq!(bytes, source.as_bytes());
    }

    #[test]
    fn clean_relative_accepts_workspace_paths() {
        assert_eq!(clean_relative("docs/readme.md").unwrap(), "docs/readme.md");
        assert_eq!(clean_relative("src\\main.rs").unwrap(), "src/main.rs");
        assert_eq!(
            clean_relative(".digwriter/users.json").unwrap(),
            ".digwriter/users.json"
        );
    }

    #[test]
    fn clean_relative_rejects_escape_paths() {
        assert!(clean_relative("../secret").is_err());
        assert!(clean_relative("/etc/passwd").is_err());
        assert!(clean_relative("C:\\Windows\\win.ini").is_err());
        assert!(clean_relative("docs/../../secret").is_err());
        assert!(clean_relative("").is_err());
    }

    #[test]
    fn commit_and_stash_validation() {
        assert!(validate_commit_id("deadbeef").is_ok());
        assert!(validate_commit_id("abc").is_err());
        assert!(validate_commit_id("HEAD~1").is_err());
        assert!(validate_branch_name("feature/git").is_ok());
        assert!(validate_branch_name("-danger").is_err());
        assert!(validate_branch_name("a..b").is_err());
        assert!(validate_stash_selector("stash@{0}").is_ok());
        assert!(validate_stash_selector("stash@{x}").is_err());
    }
}
