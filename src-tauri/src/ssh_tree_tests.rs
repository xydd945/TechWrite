//! Only the in-process SSH lab receives these requests. No UI profile, user
//! directories or external hosts are involved.
use super::*;
use crate::ssh::{disconnect_session, establish, lab::Lab, SshConnectRequest};
use std::{path::PathBuf, sync::atomic::Ordering};

struct Fixture {
    lab: Lab,
    state: SshState,
    id: String,
    dir: PathBuf,
    conn: Arc<SshConn>,
}
impl Fixture {
    async fn start() -> Self {
        let lab = Lab::start().await;
        let dir = std::env::temp_dir().join(format!("dw-tree-{}", Uuid::new_v4()));
        let state = SshState::with_dir(dir.clone()).unwrap();
        let mut req: SshConnectRequest = serde_json::from_value(serde_json::json!({
            "host":"127.0.0.1","port":lab.port,"user":"atlas","password":"simulated",
            "acceptUnknownHostKey":true,"remember":false
        }))
        .unwrap();
        req.policy.approved_host_key = lab.fingerprint.clone();
        let id = establish(&state, &req).await.unwrap().session_id;
        let conn = conn_for(&state, &id).await.unwrap();
        Self {
            lab,
            state,
            id,
            dir,
            conn,
        }
    }
    async fn stop(self) {
        disconnect_session(&self.state, &self.id).await;
        self.lab.close().await;
        std::fs::remove_dir_all(self.dir).unwrap();
    }
}

#[test]
fn reject_mount_and_malformed_paths() {
    for path in [
        "/",
        "/lab",
        "/lab/",
        "/lab/../outside",
        "/lab/./x",
        "/lab//x",
        "/labs/x",
        "/lab/x\\y",
        "/lab/x\ny",
        "/lab/\0",
    ] {
        assert!(check_path("/lab", path).is_err(), "{path}");
    }
    assert!(check_path("/", "/a").is_ok());
    assert!(check_path("/lab", "/lab/文档/a b.sv").is_ok());
    assert!(check_path("/lab/../real", "/lab/../real/file").is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn copy_and_confirm_recursive_removal() {
    let f = Fixture::start().await;
    let inner = f.conn.inner.read().await;
    let s = &inner.sftp;
    let src = "/lab/rtl";
    let dest = "/dst/副本";
    let data: Vec<u8> = (0..1_048_617).map(|n| (n % 251) as u8).collect();
    for p in [src, "/lab/rtl/empty", "/lab/rtl/子目录", "/dst"] {
        s.create_dir(p).await.unwrap()
    }
    f.lab.files.lock().unwrap().extend([
        ("/lab/rtl/zero".into(), vec![]),
        ("/lab/rtl/子目录/数据.bin".into(), data.clone()),
    ]);
    let plan = snapshot(s, "/lab", src).await.unwrap().summary;
    assert_eq!(
        (plan.files, plan.dirs, plan.bytes),
        (2, 3, data.len() as u64)
    );
    assert!(
        copy_tree(s, "/lab", src, "/lab", "/lab/rtl/empty/new", &plan.revision)
            .await
            .is_err()
    );
    f.lab.failure.store(1, Ordering::SeqCst);
    assert!(copy_tree(s, "/lab", src, "/dst", dest, &plan.revision)
        .await
        .is_err());
    assert_eq!(s.read_dir("/dst").await.unwrap().count(), 0);
    copy_tree(s, "/lab", src, "/dst", dest, &plan.revision)
        .await
        .unwrap();
    assert!(copy_tree(s, "/lab", src, "/dst", dest, &plan.revision)
        .await
        .is_err());
    assert_eq!(s.read("/dst/副本/子目录/数据.bin").await.unwrap(), data);
    assert!(s.metadata("/dst/副本/empty").await.unwrap().is_dir());
    assert_eq!(s.metadata("/dst/副本/zero").await.unwrap().len(), 0);
    assert!(remove_tree(s, "/dst", dest, &plan.revision).await.is_err());
    let confirm = snapshot(s, "/dst", dest).await.unwrap().summary;
    f.lab
        .files
        .lock()
        .unwrap()
        .insert("/dst/副本/new".into(), vec![42]);
    assert!(remove_tree(s, "/dst", dest, &confirm.revision)
        .await
        .unwrap_err()
        .contains("变化"));
    assert_eq!(s.read("/dst/副本/子目录/数据.bin").await.unwrap(), data);
    let fresh = snapshot(s, "/dst", dest).await.unwrap().summary;
    remove_tree(s, "/dst", dest, &fresh.revision).await.unwrap();
    assert_eq!(s.read_dir("/dst").await.unwrap().count(), 0);
    assert_eq!(s.read("/lab/rtl/子目录/数据.bin").await.unwrap(), data);
    drop(inner);
    f.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn symlink_is_never_followed_for_copy_or_removal() {
    let f = Fixture::start().await;
    let inner = f.conn.inner.read().await;
    let s = &inner.sftp;
    s.create_dir("/lab/logs").await.unwrap();
    f.lab
        .links
        .lock()
        .unwrap()
        .insert("/lab/logs/redirect".into(), "/outside".into());
    f.lab
        .files
        .lock()
        .unwrap()
        .insert("/outside/keep".into(), vec![8]);
    assert!(checked_parent(s, "/lab", "/lab/logs/redirect/keep")
        .await
        .is_err());
    let info = snapshot(s, "/lab", "/lab/logs").await.unwrap().summary;
    assert_eq!((info.links, info.files), (1, 0));
    assert!(
        copy_tree(s, "/lab", "/lab/logs", "/lab", "/lab/new", &info.revision)
            .await
            .is_err()
    );
    remove_tree(s, "/lab", "/lab/logs", &info.revision)
        .await
        .unwrap();
    assert!(f.lab.links.lock().unwrap().is_empty());
    assert_eq!(s.read("/outside/keep").await.unwrap(), [8]);
    drop(inner);
    f.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn upload_stream_guards_offsets_cancellation_and_collisions() {
    let f = Fixture::start().await;
    let jobs = Uploads::default();
    let name = "/lab/wave.vcd";
    let start = |size| jobs.start(f.conn.clone(), "/lab".into(), name.into(), size);
    let tx = |id: String, offset, bytes: Vec<u8>| {
        let jobs = jobs.clone();
        async move {
            jobs.send(&id, |reply| Action::Chunk(offset, bytes, reply))
                .await
        }
    };
    let id = start(3).await.unwrap();
    assert!(tx(id, 1, vec![0]).await.is_err());
    let id = start(3).await.unwrap();
    assert_eq!(tx(id.clone(), 0, vec![1, 2]).await.unwrap(), 2);
    assert!(jobs.send(&id, |r| Action::Finish(true, r)).await.is_err());
    let id = start(3).await.unwrap();
    tx(id.clone(), 0, vec![1]).await.unwrap();
    assert_eq!(
        jobs.send(&id, |r| Action::Finish(false, r)).await.unwrap(),
        0
    );
    let id = start(0).await.unwrap();
    f.lab.files.lock().unwrap().insert(name.into(), vec![7]);
    assert!(jobs.send(&id, |r| Action::Finish(true, r)).await.is_err());
    assert_eq!(f.lab.files.lock().unwrap().remove(name).unwrap(), [7]);
    let id = start(1_048_578).await.unwrap();
    for n in 0..2 {
        let end = tx(id.clone(), n * 524288, vec![n as u8; 524288])
            .await
            .unwrap();
        assert_eq!(end, (n + 1) * 524288);
    }
    tx(id.clone(), 1_048_576, vec![0, 255]).await.unwrap();
    assert!(!f.lab.files.lock().unwrap().contains_key(name));
    assert_eq!(
        jobs.send(&id, |r| Action::Finish(true, r)).await.unwrap(),
        1_048_578
    );
    assert!(start(1).await.is_err());
    let data = f.conn.inner.read().await.sftp.read(name).await.unwrap();
    assert_eq!(data.len(), 1_048_578);
    assert_eq!(&data[524287..524289], &[0, 1]);
    assert_eq!(&data[1_048_576..], &[0, 255]);
    assert!(!f
        .lab
        .files
        .lock()
        .unwrap()
        .keys()
        .any(|p| p.ends_with(".part")));
    f.stop().await;
}
