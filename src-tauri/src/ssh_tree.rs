//! File-tree commands are scoped to one authenticated SFTP connection.
//! All paths are POSIX paths. No remote shell or local path interpolation.
use super::{conn_for, SftpSession, SshConn, SshState};
use russh_sftp::{
    client::{error::Error, fs::File},
    protocol::{FileAttributes, OpenFlags, StatusCode},
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tauri::{
    ipc::{InvokeBody, Request},
    State,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{mpsc, oneshot, Mutex},
};
use uuid::Uuid;

fn show(error: impl std::fmt::Display) -> String {
    error.to_string()
}
fn inside(base: &str, path: &str) -> bool {
    super::workspace::within(base, path)
        && !path.contains(['\\', '\0', '\r', '\n'])
        && !path.contains("//")
        && (path == "/" || !path.ends_with('/'))
}
fn child(dir: &str, name: &str) -> String {
    format!("{}/{}", dir.trim_end_matches('/'), name)
}
fn parent(path: &str) -> &str {
    let dir = path.rsplit_once('/').map(|(p, _)| p).unwrap_or("");
    if dir.is_empty() {
        "/"
    } else {
        dir
    }
}
fn valid_name(name: &str) -> bool {
    !name.is_empty() && !matches!(name, "." | "..") && !name.contains(['/', '\\', '\0', '\r', '\n'])
}
fn check_path(base: &str, path: &str) -> Result<(), String> {
    if !inside("/", base) || !inside(base, path) || base == path || path == "/" {
        return Err("请在挂载目录内选择文件或子目录，不能操作根目录".into());
    }
    Ok(())
}
// Verify the resolved parent, not the leaf: deleting a symbolic link must
// unlink exactly that link. A nested symlink must not redirect an operation.
async fn checked_parent(s: &SftpSession, base: &str, path: &str) -> Result<String, String> {
    check_path(base, path)?;
    let dir = parent(path);
    let root = s.canonicalize(base).await.map_err(show)?;
    let actual = s.canonicalize(dir).await.map_err(show)?;
    let suffix = dir
        .strip_prefix(base.trim_end_matches('/'))
        .ok_or("目录越界")?;
    let expected = format!("{}{}", root.trim_end_matches('/'), suffix);
    let expected = if expected.is_empty() { "/" } else { &expected };
    if actual != expected || !inside(&root, &actual) {
        return Err("目标包含目录链接或指向工作区之外".into());
    }
    Ok(child(&actual, path.rsplit('/').next().unwrap_or_default()))
}
async fn absent(s: &SftpSession, path: &str) -> Result<(), String> {
    match s.symlink_metadata(path).await {
        Ok(_) => Err(format!("目标已存在，未覆盖 · {path}")),
        Err(Error::Status(status)) if status.status_code == StatusCode::NoSuchFile => Ok(()),
        Err(e) => Err(format!("检查目标失败 · {path} · {e}")),
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
struct Entry {
    relative: String,
    kind: u8,
    size: u64,
    mtime: Option<u32>,
    permissions: Option<u32>,
}
impl Entry {
    fn new(relative: String, meta: &FileAttributes) -> Result<Self, String> {
        let kind = if meta.is_symlink() {
            b'l'
        } else if meta.is_dir() {
            b'd'
        } else if meta.file_type().is_file() {
            b'f'
        } else {
            return Err(format!("不支持特殊设备文件 · {relative}"));
        };
        Ok(Self {
            relative,
            kind,
            size: meta.len(),
            mtime: meta.mtime,
            permissions: meta.permissions,
        })
    }
    fn at(&self, base: &str) -> String {
        if self.relative.is_empty() {
            base.to_owned()
        } else {
            child(base, &self.relative)
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    files: usize,
    dirs: usize,
    links: usize,
    bytes: u64,
    revision: String,
}
struct Snapshot {
    rows: Vec<Entry>,
    summary: Plan,
}
async fn snapshot(s: &SftpSession, base: &str, path: &str) -> Result<Snapshot, String> {
    let source = checked_parent(s, base, path).await?;
    let mut hash = Sha256::new();
    hash.update(source.as_bytes());
    let mut rows = vec![];
    let mut summary = Plan {
        files: 0,
        dirs: 0,
        links: 0,
        bytes: 0,
        revision: String::new(),
    };
    let mut todo = vec![String::new()];
    while let Some(relative) = todo.pop() {
        let full = if relative.is_empty() {
            path.to_string()
        } else {
            child(path, &relative)
        };
        let meta = s
            .symlink_metadata(&*full)
            .await
            .map_err(|e| format!("无法核对 {full} · {e}"))?;
        let row = Entry::new(relative.clone(), &meta)?;
        hash.update((relative.len() as u64).to_le_bytes());
        hash.update(relative.as_bytes());
        hash.update([row.kind]);
        hash.update(row.size.to_le_bytes());
        hash.update(row.mtime.unwrap_or(0).to_le_bytes());
        hash.update(row.permissions.unwrap_or(0).to_le_bytes());
        match row.kind {
            b'd' => {
                let actual = s.canonicalize(&*full).await.map_err(show)?;
                if actual != row.at(&source) {
                    return Err(format!("目录指向已变化 · {full}"));
                }
                let mut names = vec![];
                for entry in s.read_dir(&*full).await.map_err(show)? {
                    let name = entry.file_name();
                    if name == "." || name == ".." {
                        continue;
                    }
                    if !valid_name(&name) {
                        return Err("远端目录含有无法安全处理的名称".into());
                    }
                    names.push(name);
                }
                names.sort_unstable();
                if names.windows(2).any(|w| w[0] == w[1]) {
                    return Err("远端目录包含重复的文件名".into());
                }
                for name in names.into_iter().rev() {
                    todo.push(if relative.is_empty() {
                        name
                    } else {
                        child(&relative, &name)
                    });
                }
                summary.dirs += 1;
            }
            b'l' => summary.links += 1,
            _ => {
                summary.files += 1;
                summary.bytes = summary.bytes.saturating_add(row.size);
            }
        }
        rows.push(row);
    }
    summary.revision = format!("{:x}", hash.finalize());
    Ok(Snapshot { rows, summary })
}

async fn unchanged(s: &SftpSession, base: &str, name: &str, row: &Entry) -> Result<(), String> {
    checked_parent(s, base, name).await?;
    let meta = s.symlink_metadata(name).await.map_err(show)?;
    let current = Entry::new(row.relative.clone(), &meta)?;
    // Removing a child changes its parent's size and modification time.
    if current.kind != row.kind || row.kind != b'd' && current != *row {
        return Err(format!("远端项目已变化，已停止 · {name}"));
    }
    Ok(())
}
async fn remove_tree(
    s: &SftpSession,
    base: &str,
    path: &str,
    revision: &str,
) -> Result<(), String> {
    let plan = snapshot(s, base, path).await?;
    if revision != plan.summary.revision {
        return Err("目录内容已变化，请刷新后重新确认删除".into());
    }
    for (n, row) in plan.rows.iter().rev().enumerate() {
        let full = row.at(path);
        unchanged(s, base, &full, row)
            .await
            .map_err(|e| format!("{e}，已删除 {n} 项"))?;
        let result = if row.kind == b'd' {
            s.remove_dir(&*full).await
        } else {
            s.remove_file(&*full).await
        };
        result.map_err(|e| format!("删除 {full} 失败，已删除 {n} 项 · {e}"))?;
    }
    Ok(())
}

// Stage a regular file next to its destination. Never open the destination
// for writing, even if it appears between the initial check and the last chunk.
struct StagedFile {
    temp: String,
    final_path: String,
    handle: File,
    bytes: u64,
    expected: u64,
}
impl StagedFile {
    async fn open(s: &SftpSession, dest: &str, expected: u64) -> Result<Self, String> {
        absent(s, dest).await?;
        let temp = child(
            parent(dest),
            &format!(".digwriter-{}.part", Uuid::new_v4().simple()),
        );
        let mut attrs = FileAttributes::empty();
        attrs.permissions = Some(0o600);
        let handle = s
            .open_with_flags_and_attributes(
                &*temp,
                OpenFlags::CREATE | OpenFlags::WRITE | OpenFlags::EXCLUDE,
                attrs,
            )
            .await
            .map_err(show)?;
        Ok(Self {
            temp,
            final_path: dest.into(),
            handle,
            bytes: 0,
            expected,
        })
    }
    async fn append(&mut self, offset: u64, buf: &[u8]) -> Result<u64, String> {
        if buf.is_empty()
            || buf.len() > 1024 * 1024
            || offset != self.bytes
            || offset
                .checked_add(buf.len() as u64)
                .is_none_or(|n| n > self.expected)
        {
            return Err("上传分块位置或长度不正确".into());
        }
        self.handle.write_all(buf).await.map_err(show)?;
        self.bytes += buf.len() as u64;
        Ok(self.bytes)
    }
    async fn cancel(self, s: &SftpSession, base: &str) {
        let _ = self.handle.close().await;
        if checked_parent(s, base, &self.temp).await.is_ok() {
            let _ = s.remove_file(&*self.temp).await;
        }
    }
    async fn commit(
        mut self,
        s: &SftpSession,
        base: &str,
        mode: Option<u32>,
    ) -> Result<(), String> {
        let result = async {
            if self.bytes != self.expected {
                return Err("上传未完成，未发布文件".into());
            }
            self.handle.flush().await.map_err(show)?;
            self.handle.sync_all().await.map_err(show)?;
            self.handle.close().await.map_err(show)?;
            checked_parent(s, base, &self.final_path).await?;
            let meta = s.symlink_metadata(&*self.temp).await.map_err(show)?;
            if !meta.file_type().is_file() || meta.size != Some(self.expected) {
                return Err("远端临时文件长度或类型不符".into());
            }
            if let Some(permissions) =
                mode.filter(|v| meta.permissions.map(|old| old & 0o777) != Some(v & 0o777))
            {
                let mut attrs = FileAttributes::empty();
                attrs.permissions = Some(permissions & 0o777);
                s.set_metadata(&*self.temp, attrs).await.map_err(show)?;
            }
            absent(s, &self.final_path).await?;
            s.rename(&*self.temp, &*self.final_path).await.map_err(show)
        }
        .await;
        if result.is_err() && checked_parent(s, base, &self.temp).await.is_ok() {
            let _ = s.remove_file(&*self.temp).await;
        }
        result
    }
}

async fn copy_file(
    s: &SftpSession,
    source: &str,
    dest: &str,
    base: &str,
    row: &Entry,
) -> Result<(), String> {
    let mut input = s.open(source).await.map_err(show)?;
    let mut file = StagedFile::open(s, dest, row.size).await?;
    let result = async {
        let mut buffer = vec![0; 128 * 1024];
        loop {
            let n = input.read(&mut buffer).await.map_err(show)?;
            if n == 0 {
                break;
            }
            file.append(file.bytes, &buffer[..n]).await?;
        }
        input.close().await.map_err(show)?;
        if s.symlink_metadata(source).await.map_err(show)?.mtime != row.mtime {
            return Err("复制期间源文件已变化".into());
        }
        Ok(())
    }
    .await;
    if let Err(e) = result {
        file.cancel(s, base).await;
        return Err(e);
    }
    file.commit(s, base, row.permissions).await
}
async fn copy_tree(
    s: &SftpSession,
    base: &str,
    path: &str,
    target_base: &str,
    dest: &str,
    revision: &str,
) -> Result<(), String> {
    let source = checked_parent(s, base, path).await?;
    let target = checked_parent(s, target_base, dest).await?;
    if inside(&source, &target) {
        return Err("不能把目录复制到自身或其子目录".into());
    }
    absent(s, dest).await?;
    let plan = snapshot(s, base, path).await?;
    if plan.summary.revision != revision {
        return Err("源文件或目录内容已变化，请重新复制".into());
    }
    if plan.summary.links > 0 {
        return Err("为避免复制到目录树之外，请排除符号链接后重试".into());
    }
    let temp = child(
        parent(dest),
        &format!(".digwriter-{}.copy", Uuid::new_v4().simple()),
    );
    let mut created = Vec::new();
    let result = async {
        for row in &plan.rows {
            let old = row.at(path);
            let new = row.at(&temp);
            unchanged(s, base, &old, row).await?;
            checked_parent(s, target_base, &new).await?;
            if row.kind == b'd' {
                s.create_dir(&*new).await.map_err(show)?;
            } else {
                copy_file(s, &old, &new, target_base, row).await?;
            }
            created.push((new, row.kind));
        }
        if snapshot(s, base, path).await?.summary.revision != revision {
            return Err("源文件在复制期间发生变化，未发布副本".into());
        }
        checked_parent(s, target_base, dest).await?;
        absent(s, dest).await?;
        s.rename(&*temp, dest).await.map_err(show)
    }
    .await;
    if result.is_err() {
        // Only exact paths created by this invocation. Never recursively
        // clean a user-selected location or follow a link to another tree.
        for (name, kind) in created.iter().rev() {
            if checked_parent(s, target_base, name).await.is_err() {
                continue;
            }
            if *kind == b'd' {
                let _ = s.remove_dir(&**name).await;
            } else {
                let _ = s.remove_file(&**name).await;
            }
        }
    }
    result
}

#[tauri::command]
pub async fn ssh_tree_plan(
    state: State<'_, SshState>,
    session_id: String,
    root: String,
    path: String,
) -> Result<Plan, String> {
    let conn = conn_for(&state, &session_id).await?;
    let inner = conn.inner.read().await;
    Ok(snapshot(&inner.sftp, &root, &path).await?.summary)
}
#[tauri::command]
pub async fn ssh_tree_remove(
    state: State<'_, SshState>,
    session_id: String,
    root: String,
    path: String,
    revision: String,
) -> Result<(), String> {
    let conn = conn_for(&state, &session_id).await?;
    let _lock = conn.writes.lock().await;
    let inner = conn.inner.read().await;
    remove_tree(&inner.sftp, &root, &path, &revision).await
}
#[tauri::command]
pub async fn ssh_tree_copy(
    state: State<'_, SshState>,
    session_id: String,
    root: String,
    path: String,
    target_root: String,
    dest: String,
    revision: String,
) -> Result<(), String> {
    let conn = conn_for(&state, &session_id).await?;
    let _lock = conn.writes.lock().await;
    let inner = conn.inner.read().await;
    copy_tree(&inner.sftp, &root, &path, &target_root, &dest, &revision).await
}

type Reply = oneshot::Sender<Result<u64, String>>;
enum Action {
    Chunk(u64, Vec<u8>, Reply),
    Finish(bool, Reply),
}
#[derive(Clone, Default)]
pub struct Uploads(Arc<Mutex<HashMap<String, mpsc::Sender<Action>>>>);
impl Uploads {
    async fn start(
        &self,
        conn: Arc<SshConn>,
        root: String,
        dest: String,
        size: u64,
    ) -> Result<String, String> {
        let file = {
            let _lock = conn.writes.lock().await;
            let inner = conn.inner.read().await;
            checked_parent(&inner.sftp, &root, &dest).await?;
            StagedFile::open(&inner.sftp, &dest, size).await?
        };
        let token = Uuid::new_v4().to_string();
        let (tx, mut rx) = mpsc::channel(1);
        self.0.lock().await.insert(token.clone(), tx);
        let table = self.clone();
        let saved = token.clone();
        tokio::spawn(async move {
            let mut file = file;
            // No per-file size cap. Bound memory and reclaim a staging handle
            // when a window closes or stops sending messages mid-transfer.
            loop {
                match tokio::time::timeout(Duration::from_secs(180), rx.recv()).await {
                    Ok(Some(Action::Chunk(offset, bytes, reply))) => {
                        let result = file.append(offset, &bytes).await;
                        let ok = result.is_ok();
                        if reply.send(result).is_ok() && ok {
                            continue;
                        }
                    }
                    Ok(Some(Action::Finish(true, reply))) => {
                        let _lock = conn.writes.lock().await;
                        let inner = conn.inner.read().await;
                        let result = file.commit(&inner.sftp, &root, None).await.map(|()| size);
                        let _ = reply.send(result);
                        break;
                    }
                    Ok(Some(Action::Finish(false, reply))) => {
                        let inner = conn.inner.read().await;
                        file.cancel(&inner.sftp, &root).await;
                        let _ = reply.send(Ok(0));
                        break;
                    }
                    _ => {}
                }
                let inner = conn.inner.read().await;
                file.cancel(&inner.sftp, &root).await;
                break;
            }
            table.0.lock().await.remove(&saved);
        });
        Ok(token)
    }
    async fn send(&self, id: &str, action: impl FnOnce(Reply) -> Action) -> Result<u64, String> {
        let tx = self
            .0
            .lock()
            .await
            .get(id)
            .cloned()
            .ok_or("上传已结束或超时")?;
        let (reply, done) = oneshot::channel();
        tx.send(action(reply)).await.map_err(|_| "远端上传已结束")?;
        done.await.map_err(|_| "远端上传已中断")?
    }
}
#[tauri::command]
pub async fn ssh_tree_upload_start(
    state: State<'_, SshState>,
    uploads: State<'_, Uploads>,
    session_id: String,
    root: String,
    path: String,
    size: u64,
) -> Result<String, String> {
    let conn = conn_for(&state, &session_id).await?;
    uploads.start(conn, root, path, size).await
}
#[tauri::command]
pub async fn ssh_tree_upload_chunk(
    uploads: State<'_, Uploads>,
    request: Request<'_>,
) -> Result<u64, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要二进制上传数据".into());
    };
    if bytes.is_empty() || bytes.len() > 1024 * 1024 {
        return Err("无效的上传分块".into());
    }
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .ok_or("缺少上传分块标识")
    };
    let token = header("x-dw-upload")?;
    let offset = header("x-dw-offset")?.parse().map_err(|_| "上传位置无效")?;
    uploads
        .send(token, |tx| Action::Chunk(offset, bytes.clone(), tx))
        .await
}
#[tauri::command]
pub async fn ssh_tree_upload_finish(
    uploads: State<'_, Uploads>,
    id: String,
    commit: bool,
) -> Result<u64, String> {
    uploads.send(&id, |tx| Action::Finish(commit, tx)).await
}

#[cfg(test)]
#[path = "ssh_tree_tests.rs"]
mod tests;
