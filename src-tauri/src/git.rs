//! Small, explicit wrapper around the system `git` executable.
//!
//! TechWriter deliberately does not link libgit2: the user's Git installation
//! owns credentials, hooks, filters and configuration. Every command runs with
//! `-C <repo>` and non-interactive environment variables.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::State;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

use crate::{canonical_workspace, display_path, AppState};

const DEFAULT_TIMEOUT_SECS: u64 = 60;
const NETWORK_TIMEOUT_SECS: u64 = 120;
const MAX_DIFF_BYTES: usize = 320_000;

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

async fn run_git_at(dir: &Path, args: &[&str], timeout_secs: u64) -> Result<GitResult, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(dir)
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
    repo_root(workspace)
        .await?
        .ok_or_else(|| "当前工作区不是 Git 仓库。请先把工作区放进一个 Git 仓库。".to_string())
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
    let path = path.trim().replace('\\', "/");
    if path.is_empty() {
        return Err("路径为空".to_string());
    }
    if path.starts_with('/') || path.contains('\0') || path.split('/').any(|part| part == "..") {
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
    if commit.len() < 4
        || commit.len() > 64
        || !commit.chars().all(|ch| ch.is_ascii_hexdigit())
    {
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
    match run_git_at(
        root,
        &["rev-list", "--left-right", "--count", &range],
        15,
    )
    .await
    {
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

    let branch_result = run_git_at(&root, &["symbolic-ref", "--short", "-q", "HEAD"], 10).await;
    let detached = branch_result.is_err();
    let branch = branch_result
        .map(|result| result.stdout.trim().to_string())
        .unwrap_or_default();
    let head = run_git_at(&root, &["rev-parse", "--short", "HEAD"], 10)
        .await
        .map(|result| result.stdout.trim().to_string())
        .unwrap_or_default();
    let upstream = run_git_at(
        &root,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
        10,
    )
    .await
    .map(|result| result.stdout.trim().to_string())
    .unwrap_or_default();
    let (ahead, behind) = ahead_behind(&root, &upstream).await;
    let remotes = run_git_at(&root, &["remote"], 10)
        .await
        .map(|result| {
            result
                .stdout
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default();

    Ok(RepoInfo {
        is_repo: true,
        root: slash_path(&root),
        workspace: relative_to(&root, &workspace),
        branch: if detached { "detached".to_string() } else { branch },
        head,
        detached,
        upstream,
        ahead,
        behind,
        remotes,
    })
}

#[tauri::command]
pub async fn git_status(state: State<'_, AppState>) -> Result<Vec<StatusEntry>, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let result = run_git_at(
        &root,
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
        DEFAULT_TIMEOUT_SECS,
    )
    .await?;
    let mut entries = Vec::new();
    let parts: Vec<&str> = result.stdout.split('\0').collect();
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
        let conflict = matches!(
            code,
            "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU"
        );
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
    Ok(entries)
}

#[tauri::command]
pub async fn git_stage(
    paths: Vec<String>,
    staged: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let files = clean_paths(&paths)?;
    let mut args: Vec<&str> = if staged {
        vec!["add", "-A", "--"]
    } else {
        vec!["restore", "--staged", "--"]
    };
    args.extend(files.iter().map(String::as_str));
    match run_git_at(&root, &args, DEFAULT_TIMEOUT_SECS).await {
        Ok(_) => Ok(()),
        Err(err) if !staged && err.contains("could not resolve HEAD") => {
            let mut args = vec!["rm", "--cached", "--quiet", "--"];
            args.extend(files.iter().map(String::as_str));
            run_git_at(&root, &args, DEFAULT_TIMEOUT_SECS).await?;
            Ok(())
        }
        Err(err) => Err(err),
    }
}

#[tauri::command]
pub async fn git_commit(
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
    let root = require_root(&workspace).await?;
    let files = clean_paths(&files)?;
    let mut add_args = vec!["add", "-A", "--"];
    add_args.extend(files.iter().map(String::as_str));
    run_git_at(&root, &add_args, DEFAULT_TIMEOUT_SECS).await?;

    let name_config = format!("user.name={}", name.trim());
    let email_config = format!("user.email={}", email.trim());
    let mut commit_args = vec![
        "-c",
        name_config.as_str(),
        "-c",
        email_config.as_str(),
        "commit",
        "--only",
        "-m",
        message,
        "--",
    ];
    commit_args.extend(files.iter().map(String::as_str));
    let result = run_git_at(&root, &commit_args, DEFAULT_TIMEOUT_SECS).await?;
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

#[tauri::command]
pub async fn git_diff(
    path: String,
    staged: bool,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let file = clean_relative(&path)?;
    let mut args = vec!["diff", "--no-ext-diff", "--unified=3"];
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
    Ok(truncate_diff(text))
}

#[tauri::command]
pub async fn git_show(
    commit: String,
    path: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let commit = validate_commit_id(&commit)?;
    let mut args = vec![
        "show",
        "--format=",
        "--no-ext-diff",
        "--unified=3",
        &commit,
    ];
    let file = if let Some(path) = path {
        let file = clean_relative(&path)?;
        Some(file)
    } else {
        None
    };
    if let Some(file) = &file {
        args.push("--");
        args.push(file);
    }
    let result = run_git_at(&root, &args, DEFAULT_TIMEOUT_SECS).await?;
    Ok(truncate_diff(result.stdout))
}

fn truncate_diff(mut text: String) -> String {
    if text.len() > MAX_DIFF_BYTES {
        text.truncate(MAX_DIFF_BYTES);
        text.push_str("\n\n… diff 已截断 …\n");
    }
    text
}

#[tauri::command]
pub async fn git_log(
    limit: u32,
    all: bool,
    state: State<'_, AppState>,
) -> Result<Vec<CommitEntry>, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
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
pub async fn git_branches(state: State<'_, AppState>) -> Result<Vec<BranchEntry>, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let result = run_git_at(
        &root,
        &[
            "for-each-ref",
            "--format=%(refname)%x1f%(refname:short)%x1f%(objectname:short)%x1f%(HEAD)%x1f%(upstream:short)",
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
    commit: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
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
    branch: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let branch = validate_branch_name(&branch)?;
    let local = run_git_at(
        &root,
        &["show-ref", "--verify", "--quiet", &format!("refs/heads/{branch}")],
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
        run_git_at(
            &root,
            &["switch", "--track", &branch],
            DEFAULT_TIMEOUT_SECS,
        )
        .await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_fetch(state: State<'_, AppState>) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let result = run_git_at(&root, &["fetch", "--prune"], NETWORK_TIMEOUT_SECS).await?;
    Ok([result.stdout.trim(), result.stderr.trim()]
        .iter()
        .filter(|text| !text.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("\n"))
}

#[tauri::command]
pub async fn git_pull(state: State<'_, AppState>) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let result = run_git_at(&root, &["pull", "--ff-only"], NETWORK_TIMEOUT_SECS).await?;
    Ok([result.stdout.trim(), result.stderr.trim()]
        .iter()
        .filter(|text| !text.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("\n"))
}

#[tauri::command]
pub async fn git_push(state: State<'_, AppState>) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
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
pub async fn git_stash_list(state: State<'_, AppState>) -> Result<Vec<StashEntry>, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let result = run_git_at(
        &root,
        &[
            "stash",
            "list",
            "--pretty=format:%gd%x1f%s%x1f%ci",
        ],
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
    message: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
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
    selector: String,
    pop: bool,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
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
    selector: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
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
pub async fn git_clean_check(state: State<'_, AppState>) -> Result<bool, String> {
    let workspace = canonical_workspace(&state)?;
    let root = require_root(&workspace).await?;
    let result = run_git_at(
        &root,
        &["status", "--porcelain=v1", "--untracked-files=all"],
        DEFAULT_TIMEOUT_SECS,
    )
    .await?;
    Ok(result.stdout.trim().is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_relative_accepts_workspace_paths() {
        assert_eq!(clean_relative("docs/readme.md").unwrap(), "docs/readme.md");
        assert_eq!(clean_relative("src\\main.rs").unwrap(), "src/main.rs");
        assert_eq!(clean_relative(".techwriter/users.json").unwrap(), ".techwriter/users.json");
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
