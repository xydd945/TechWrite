//! Admission control for user-approved Make processes. A running lease
//! survives cancellation until the child and both output pumps have exited.
use serde::Deserialize;
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::ipc::Channel;
use tokio::sync::{oneshot, Notify};

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Policy {
    pub owner: String,
    pub parallel: bool,
    pub resources: Vec<String>,
    pub files: Vec<(String, Option<String>)>,
}
impl Policy {
    pub fn verify(&self, root: &Path, dir: &Path, makefile: &str) -> Result<(), String> {
        let changed = "排队期间流程或目录已更改，请刷新并重新确认";
        if dir.canonicalize().ok().as_deref() != Some(dir)
            || !dir.starts_with(root)
            || Path::new(&self.owner).canonicalize().ok().as_deref() != Some(root)
        {
            return Err(changed.into());
        }
        let mut included = makefile.is_empty();
        for (name, expected) in &self.files {
            let rel = Path::new(name);
            if !rel
                .components()
                .all(|p| matches!(p, std::path::Component::Normal(_)))
            {
                return Err(changed.into());
            }
            let path = dir.join(rel);
            if expected.is_none() && !path.exists() {
                continue;
            }
            let path = path.canonicalize().map_err(|_| changed)?;
            if !path.starts_with(root) || !path.is_file() {
                return Err(changed.into());
            }
            let actual = std::fs::read_to_string(&path).map_err(|_| changed)?;
            if expected.as_ref().is_none_or(|v| {
                actual.trim_start_matches('\u{feff}').replace("\r\n", "\n")
                    != v.trim_start_matches('\u{feff}').replace("\r\n", "\n")
            }) {
                return Err(changed.into());
            }
            if rel == Path::new(makefile) {
                included = true;
            }
        }
        if !included {
            return Err(changed.into());
        }
        Ok(())
    }
}
struct Entry {
    id: String,
    root: PathBuf,
    dir: PathBuf,
    exclusive: bool,
    resources: Vec<String>,
    cancel: Option<oneshot::Sender<()>>,
    running: bool,
}
impl Entry {
    fn conflict(&self, other: &Entry) -> Option<String> {
        if self.root == other.root {
            return Some("同一工程".into());
        }
        if self.dir.starts_with(&other.dir) || other.dir.starts_with(&self.dir) {
            return Some("构建目录重叠".into());
        }
        if self.exclusive || other.exclusive {
            return Some("自定义流程未授权并行".into());
        }
        self.resources
            .iter()
            .find(|r| other.resources.contains(*r))
            .map(|r| format!("独占资源 {r}"))
    }
}
struct Queue {
    jobs: Vec<Entry>,
    limit: usize,
}
impl Default for Queue {
    fn default() -> Self {
        Self {
            jobs: vec![],
            limit: 2,
        }
    }
}
impl Queue {
    fn admit(&mut self, id: &str) -> Result<Option<String>, String> {
        let i = self
            .jobs
            .iter()
            .position(|e| e.id == id)
            .ok_or("构建已停止")?;
        let entry = &self.jobs[i];
        if entry.cancel.is_none() {
            return Err("构建已停止".into());
        }
        for (j, other) in self.jobs.iter().enumerate() {
            if i != j && (j < i || other.running) {
                if let Some(reason) = entry.conflict(other) {
                    return Ok(Some(format!(
                        "等待 {reason} · {} · {}",
                        crate::display_path(&other.root),
                        other.id
                    )));
                }
            }
        }
        if self.jobs.iter().filter(|e| e.running).count() >= self.limit {
            return Ok(Some(format!("等待构建名额 · 上限 {}", self.limit)));
        }
        self.jobs[i].running = true;
        Ok(None)
    }
}
#[derive(Default)]
pub struct Runs {
    queue: Mutex<Queue>,
    changed: Notify,
}
pub struct Lease<'a> {
    runs: &'a Runs,
    id: String,
}
impl Drop for Lease<'_> {
    fn drop(&mut self) {
        if let Ok(mut q) = self.runs.queue.lock() {
            q.jobs.retain(|job| job.id != self.id);
        }
        self.runs.changed.notify_waiters();
    }
}
impl Runs {
    pub fn limit(&self, n: usize) -> Result<(), String> {
        if !(1..=32).contains(&n) {
            return Err("构建名额须为 1–32".into());
        }
        self.queue.lock().map_err(|e| e.to_string())?.limit = n;
        self.changed.notify_waiters();
        Ok(())
    }
    pub fn stop(&self, id: &str) -> Result<(), String> {
        let mut q = self.queue.lock().map_err(|e| e.to_string())?;
        if let Some(tx) = q
            .jobs
            .iter_mut()
            .find(|j| j.id == id)
            .and_then(|j| j.cancel.take())
        {
            let _ = tx.send(());
        }
        drop(q);
        self.changed.notify_waiters();
        Ok(())
    }
    pub async fn acquire(
        &self,
        id: String,
        root: PathBuf,
        dir: PathBuf,
        policy: &Policy,
        builtin: bool,
        status: Option<Channel<String>>,
    ) -> Result<(Lease<'_>, oneshot::Receiver<()>), String> {
        let (tx, mut cancel) = oneshot::channel();
        {
            let mut q = self.queue.lock().map_err(|e| e.to_string())?;
            if id.is_empty() || q.jobs.iter().any(|e| e.id == id) {
                return Err("重复的构建编号".into());
            }
            let resources = policy
                .resources
                .iter()
                .map(|r| r.trim().replace('\\', "/").to_lowercase())
                .filter(|r| !r.is_empty())
                .collect();
            q.jobs.push(Entry {
                id: id.clone(),
                root,
                dir,
                exclusive: !builtin && !policy.parallel,
                resources,
                cancel: Some(tx),
                running: false,
            });
        }
        let lease = Lease { runs: self, id };
        let mut last = None;
        loop {
            let changed = self.changed.notified();
            let reason = self
                .queue
                .lock()
                .map_err(|e| e.to_string())?
                .admit(&lease.id)?;
            if reason != last || reason.is_none() {
                if let Some(channel) = &status {
                    let _ = channel.send(reason.clone().unwrap_or_else(|| "正在执行".into()));
                }
                last = reason.clone();
            }
            if reason.is_none() {
                return Ok((lease, cancel));
            }
            tokio::select! {_=&mut cancel=>return Err("构建已停止".into()),_=changed=>{}}
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn cancellation_does_not_release_running_slot() {
        let runs = Runs::default();
        let policy = Policy::default();
        let first = runs
            .acquire("a".into(), "a".into(), "a".into(), &policy, true, None)
            .await
            .unwrap();
        let second = runs
            .acquire("b".into(), "b".into(), "b".into(), &policy, true, None)
            .await
            .unwrap();
        runs.stop("a").unwrap();
        let third = runs.acquire("c".into(), "c".into(), "c".into(), &policy, true, None);
        tokio::pin!(third);
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(10), &mut third)
                .await
                .is_err()
        );
        drop(first);
        third.await.unwrap();
        drop(second);
    }
    #[tokio::test]
    async fn shared_devices_fifo_and_exclusive_flow() {
        let runs = Runs::default();
        let p = Policy {
            resources: vec!["board".into()],
            ..Default::default()
        };
        let _lease = runs
            .acquire("a".into(), "a".into(), "a".into(), &p, true, None)
            .await
            .unwrap();
        for (id, root, dir, builtin, policy) in [
            ("b", "b", "b", true, &p),
            ("c", "a", "c", true, &p),
            ("d", "d", "a/out", true, &p),
            ("e", "e", "e", false, &Policy::default()),
        ] {
            let future = runs.acquire(id.into(), root.into(), dir.into(), policy, builtin, None);
            tokio::pin!(future);
            assert!(
                tokio::time::timeout(std::time::Duration::from_millis(10), &mut future)
                    .await
                    .is_err()
            );
            runs.stop(id).unwrap();
            assert!(future.await.is_err());
        }
        assert_eq!(runs.queue.lock().unwrap().jobs.len(), 1);
    }
    #[test]
    fn changed_flow_invalidates_approval() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let path = dir.join("Makefile");
        let body = "lint:\n\t@echo test\n";
        std::fs::write(&path, body).unwrap();
        let policy = Policy {
            owner: crate::display_path(&dir),
            files: vec![("Makefile".into(), Some(body.into()))],
            ..Default::default()
        };
        policy.verify(&dir, &dir, "Makefile").unwrap();
        std::fs::write(&path, "lint:\n\t@echo new\n").unwrap();
        assert!(policy.verify(&dir, &dir, "Makefile").is_err());
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
