//! Test-only, loopback-only SSH/SFTP workstation. The only shell is a byte echo
//! service. No system commands, local files, real user names or secrets.
use russh::{
    keys::{Algorithm, HashAlg, PrivateKey},
    server::{self, Msg, Session},
    Channel, ChannelId,
};
use russh_sftp::protocol::{self as ftp, FileAttributes, SftpHandle, SftpString, StatusCode};
use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

#[derive(Clone)]
pub(crate) struct Lab {
    pub port: u16,
    pub fingerprint: String,
    pub logins: Arc<AtomicUsize>,
    pub peers: Arc<Mutex<Vec<server::Handle>>>,
    pub files: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    pub dirs: Arc<Mutex<HashSet<String>>>,
    pub links: Arc<Mutex<HashMap<String, String>>>,
    pub failure: Arc<AtomicUsize>,
    stop: Arc<tokio::sync::Notify>,
}
impl Lab {
    pub async fn start() -> Self {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
        let lab = Self {
            port: listener.local_addr().unwrap().port(),
            fingerprint: key.public_key().fingerprint(HashAlg::Sha256).to_string(),
            logins: Default::default(),
            peers: Default::default(),
            stop: Default::default(),
            files: Arc::new(Mutex::new(HashMap::from([(
                "/lab/Atlas.md".into(),
                "# Atlas remote\n\nADC 与时钟约束\n".as_bytes().to_vec(),
            )]))),
            dirs: Arc::new(Mutex::new(HashSet::from(["/lab".into(), "/".into()]))),
            links: Default::default(),
            failure: Default::default(),
        };
        let config = Arc::new(server::Config {
            keys: vec![key],
            auth_rejection_time: Duration::ZERO,
            auth_rejection_time_initial: Some(Duration::ZERO),
            inactivity_timeout: Some(Duration::from_secs(120)),
            ..Default::default()
        });
        let state = lab.clone();
        tokio::spawn(async move {
            loop {
                let stream = tokio::select! {
                    _=state.stop.notified()=>return,
                    Ok((stream,_))=listener.accept()=>stream,
                };
                let _ = stream.set_nodelay(true);
                let handler = Peer {
                    lab: state.clone(),
                    channels: HashMap::new(),
                };
                let shared = state.clone();
                let server = config.clone();
                tokio::spawn(async move {
                    if let Ok(session) = server::run_stream(server, stream, handler).await {
                        shared.peers.lock().unwrap().push(session.handle());
                        let _ = session.await;
                    }
                });
            }
        });
        lab
    }
    pub async fn drop_connections(&self) {
        let peers = std::mem::take(&mut *self.peers.lock().unwrap());
        for peer in peers {
            let _ = peer
                .disconnect(
                    russh::Disconnect::ByApplication,
                    "Fixture disconnect".into(),
                    "en".into(),
                )
                .await;
        }
    }
    pub async fn close(&self) {
        self.stop.notify_one();
        self.drop_connections().await;
    }
}

struct Peer {
    lab: Lab,
    channels: HashMap<ChannelId, Channel<Msg>>,
}
impl server::Handler for Peer {
    type Error = russh::Error;
    async fn auth_password(
        &mut self,
        user: &str,
        password: &str,
    ) -> Result<server::Auth, Self::Error> {
        self.lab.logins.fetch_add(1, Ordering::Relaxed);
        if user == "atlas" && password == "simulated" {
            return Ok(server::Auth::Accept);
        }
        Ok(server::Auth::reject())
    }
    async fn channel_open_session(
        &mut self,
        c: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        self.channels.insert(c.id(), c);
        reply.accept().await;
        Ok(())
    }
    async fn subsystem_request(
        &mut self,
        id: ChannelId,
        name: &str,
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        if name == "sftp" {
            let channel = self.channels.remove(&id).unwrap();
            s.channel_success(id)?;
            russh_sftp::server::run(
                channel.into_stream(),
                Files {
                    lab: self.lab.clone(),
                    finished: false,
                },
            )
            .await;
        } else {
            s.channel_failure(id)?;
        }
        Ok(())
    }
    async fn exec_request(
        &mut self,
        id: ChannelId,
        command: &[u8],
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        if command == b"fixture-exit-after-eof" {
            s.channel_success(id)?;
            s.data(id, b"finished".to_vec())?;
            s.eof(id)?;
            s.exit_status_request(id, 17)?;
            s.close(id)?;
            return Ok(());
        }
        // This fixture has no workspace agent. Exercise single-login fallback.
        s.channel_failure(id)?;
        s.exit_status_request(id, 127)?;
        s.eof(id)?;
        s.close(id)?;
        Ok(())
    }
    async fn pty_request(
        &mut self,
        id: ChannelId,
        _: &str,
        _: u32,
        _: u32,
        _: u32,
        _: u32,
        _: &[(russh::Pty, u32)],
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        s.channel_success(id)?;
        Ok(())
    }
    async fn shell_request(&mut self, id: ChannelId, s: &mut Session) -> Result<(), Self::Error> {
        s.channel_success(id)?;
        let mut channel = self.channels.remove(&id).unwrap();
        tokio::spawn(async move {
            let _ = channel.data_bytes(b"ATLAS-READY\r\n".to_vec()).await;
            while let Some(msg) = channel.wait().await {
                match msg {
                    russh::ChannelMsg::Data { data } => {
                        let _ = channel.data_bytes(data).await;
                    }
                    russh::ChannelMsg::Close | russh::ChannelMsg::Eof => break,
                    _ => {}
                }
            }
        });
        Ok(())
    }
}

struct Files {
    lab: Lab,
    finished: bool,
}
impl Files {
    fn attrs(&self, path: &str) -> Result<FileAttributes, StatusCode> {
        let mut attrs = FileAttributes::dummy();
        attrs.mtime = Some(1760000000);
        if self.lab.dirs.lock().unwrap().contains(path) {
            attrs.permissions = Some(0o40755);
            attrs.size = Some(0);
            return Ok(attrs);
        }
        if let Some(target) = self.lab.links.lock().unwrap().get(path) {
            attrs.permissions = Some(0o120777);
            attrs.size = Some(target.len() as u64);
            return Ok(attrs);
        }
        attrs.size = Some(
            self.lab
                .files
                .lock()
                .unwrap()
                .get(path)
                .ok_or(StatusCode::NoSuchFile)?
                .len() as u64,
        );
        attrs.permissions = Some(0o100644);
        Ok(attrs)
    }
    fn ok(id: u32) -> ftp::Status {
        ftp::Status {
            id,
            status_code: StatusCode::Ok,
            error_message: String::new(),
            language_tag: String::new(),
        }
    }
}
impl russh_sftp::server::Handler for Files {
    type Error = StatusCode;
    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }
    async fn init(
        &mut self,
        _: u32,
        _: HashMap<String, String>,
    ) -> Result<ftp::Version, Self::Error> {
        Ok(ftp::Version::new())
    }
    async fn realpath(&mut self, id: u32, path: SftpString) -> Result<ftp::Name, Self::Error> {
        let value = path.to_string();
        let links = self.lab.links.lock().unwrap();
        let actual = match value.as_str() {
            p if links.contains_key(p) => &links[p],
            "." | "" => "/lab",
            "/lab/report/escape.css" => "/unrelated/escape.css",
            p => p,
        };
        Ok(ftp::Name {
            id,
            files: vec![ftp::File::dummy(actual)],
        })
    }
    async fn opendir(&mut self, id: u32, path: SftpString) -> Result<ftp::Handle, Self::Error> {
        self.finished = false;
        Ok(ftp::Handle {
            id,
            handle: path.into(),
        })
    }
    async fn mkdir(
        &mut self,
        id: u32,
        path: SftpString,
        _: FileAttributes,
    ) -> Result<ftp::Status, Self::Error> {
        if self.attrs(&path).is_ok() {
            return Err(StatusCode::Failure);
        }
        self.lab.dirs.lock().unwrap().insert(path.to_string());
        Ok(Self::ok(id))
    }
    async fn rmdir(&mut self, id: u32, path: SftpString) -> Result<ftp::Status, Self::Error> {
        let name = path.to_string();
        let prefix = format!("{name}/");
        if self
            .lab
            .files
            .lock()
            .unwrap()
            .keys()
            .any(|p| p.starts_with(&prefix))
            || self
                .lab
                .links
                .lock()
                .unwrap()
                .keys()
                .any(|p| p.starts_with(&prefix))
        {
            return Err(StatusCode::Failure);
        }
        let mut dirs = self.lab.dirs.lock().unwrap();
        if dirs.iter().any(|p| p.starts_with(&prefix)) || !dirs.remove(&name) {
            return Err(StatusCode::Failure);
        }
        Ok(Self::ok(id))
    }
    async fn readdir(&mut self, id: u32, handle: SftpHandle) -> Result<ftp::Name, Self::Error> {
        if self.finished {
            return Err(StatusCode::Eof);
        }
        self.finished = true;
        let prefix = format!(
            "{}/",
            String::from_utf8_lossy(handle.as_bytes()).trim_end_matches('/')
        );
        let mut children: Vec<_> = self.lab.files.lock().unwrap().keys().cloned().collect();
        children.extend(self.lab.dirs.lock().unwrap().iter().cloned());
        children.extend(self.lab.links.lock().unwrap().keys().cloned());
        let mut files = Vec::new();
        for path in children {
            if let Some(name) = path
                .strip_prefix(&prefix)
                .filter(|n| !n.is_empty() && !n.contains('/'))
            {
                files.push(ftp::File::new(name, self.attrs(&path)?));
            }
        }
        if files.is_empty() {
            return Err(StatusCode::Eof);
        }
        Ok(ftp::Name { id, files })
    }
    async fn stat(&mut self, id: u32, path: SftpString) -> Result<ftp::Attrs, Self::Error> {
        Ok(ftp::Attrs {
            id,
            attrs: self.attrs(&path)?,
        })
    }
    async fn lstat(&mut self, id: u32, path: SftpString) -> Result<ftp::Attrs, Self::Error> {
        self.stat(id, path).await
    }
    async fn remove(&mut self, id: u32, name: SftpString) -> Result<ftp::Status, Self::Error> {
        if self.lab.links.lock().unwrap().remove(&name).is_some() {
            return Ok(Self::ok(id));
        }
        self.lab
            .files
            .lock()
            .unwrap()
            .remove(&name)
            .ok_or(StatusCode::NoSuchFile)?;
        Ok(Self::ok(id))
    }
    async fn rename(
        &mut self,
        id: u32,
        from: SftpString,
        to: SftpString,
    ) -> Result<ftp::Status, Self::Error> {
        let mut files = self.lab.files.lock().unwrap();
        let from = from.to_string();
        let to = to.to_string();
        if files.contains_key(&to)
            || (from.ends_with(".tmp")
                && self
                    .lab
                    .failure
                    .compare_exchange(2, 0, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok())
        {
            return Err(StatusCode::Failure);
        }
        let mut dirs = self.lab.dirs.lock().unwrap();
        if dirs.contains(&to) {
            return Err(StatusCode::Failure);
        }
        if dirs.remove(&from) {
            let prefix = format!("{from}/");
            dirs.insert(to.clone());
            for path in dirs.clone().into_iter().filter(|p| p.starts_with(&prefix)) {
                dirs.remove(&path);
                dirs.insert(format!("{to}{}", &path[from.len()..]));
            }
            for path in files
                .keys()
                .filter(|p| p.starts_with(&prefix))
                .cloned()
                .collect::<Vec<_>>()
            {
                let data = files.remove(&path).unwrap();
                files.insert(format!("{to}{}", &path[from.len()..]), data);
            }
            return Ok(Self::ok(id));
        }
        let data = files.remove(&from).ok_or(StatusCode::NoSuchFile)?;
        files.insert(to, data);
        Ok(Self::ok(id))
    }
    async fn close(&mut self, id: u32, _: SftpHandle) -> Result<ftp::Status, Self::Error> {
        Ok(Self::ok(id))
    }
    async fn open(
        &mut self,
        id: u32,
        path: SftpString,
        flags: ftp::OpenFlags,
        _: FileAttributes,
    ) -> Result<ftp::Handle, Self::Error> {
        if flags.contains(ftp::OpenFlags::WRITE) {
            let mut files = self.lab.files.lock().unwrap();
            if flags.contains(ftp::OpenFlags::EXCLUDE) && files.contains_key(&path.to_string()) {
                return Err(StatusCode::Failure);
            }
            files.insert(path.to_string(), vec![]);
        }
        Ok(ftp::Handle {
            id,
            handle: path.into(),
        })
    }
    async fn read(
        &mut self,
        id: u32,
        handle: SftpHandle,
        offset: u64,
        len: u32,
    ) -> Result<ftp::Data, Self::Error> {
        let name = String::from_utf8_lossy(handle.as_bytes());
        let files = self.lab.files.lock().unwrap();
        let book = files.get(&*name).ok_or(StatusCode::NoSuchFile)?;
        let pos = offset as usize;
        if pos >= book.len() {
            return Err(StatusCode::Eof);
        }
        Ok(ftp::Data {
            id,
            data: book[pos..book.len().min(pos + len as usize)].to_vec(),
        })
    }
    async fn write(
        &mut self,
        id: u32,
        handle: SftpHandle,
        offset: u64,
        data: Vec<u8>,
    ) -> Result<ftp::Status, Self::Error> {
        if self
            .lab
            .failure
            .compare_exchange(1, 0, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            return Err(StatusCode::Failure);
        }
        let name = String::from_utf8_lossy(handle.as_bytes());
        let mut files = self.lab.files.lock().unwrap();
        let book = files.get_mut(&*name).ok_or(StatusCode::NoSuchFile)?;
        if book.len() != offset as usize {
            return Err(StatusCode::Failure);
        }
        book.extend_from_slice(&data);
        Ok(Self::ok(id))
    }
}
