//! Endpoint-bound credentials. Only the authenticated native SSH client can
//! obtain a plaintext credential, and only for an already pinned identity.
use super::*;
use zeroize::Zeroizing;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Policy {
    pub profile_id: String,
    pub approved_host_key: String,
    pub use_saved: bool,
    pub remember: bool,
    pub x11: bool,
    pub sftp_only: bool,
    pub temporary_server: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    ready: bool,
    legacy: bool,
    supported: bool,
}

#[derive(Serialize, Deserialize)]
struct Envelope {
    binding: String,
    secret: String,
}

impl Drop for Envelope {
    fn drop(&mut self) {
        self.secret.zeroize();
    }
}

fn scope(req: &SshConnectRequest) -> String {
    // JSON array avoids any ambiguity around colons, IPv6 and user names.
    serde_json::json!([
        req.policy.profile_id,
        req.host.trim().to_lowercase(),
        if req.port == 0 { 22 } else { req.port },
        req.user.trim(),
        req.auth,
        if req.auth == "key" {
            req.key_path.trim()
        } else {
            ""
        }
    ])
    .to_string()
}

fn slot(req: &SshConnectRequest) -> String {
    use sha2::{Digest, Sha256};
    format!("bound:2:{:x}", Sha256::digest(scope(req).as_bytes()))
}

fn legacy_slots(req: &SshConnectRequest) -> Vec<String> {
    let mut keys = Vec::new();
    for kind in ["password", "passphrase"] {
        let port = if req.port == 0 { 22 } else { req.port };
        keys.push(format!(
            "ssh:{}@{}:{port}:{kind}",
            req.user.trim(),
            req.host.trim().to_lowercase()
        ));
        if !req.policy.profile_id.is_empty() {
            keys.push(format!("profile:{}:{kind}", req.policy.profile_id));
        }
    }
    keys
}

impl SshState {
    pub(super) fn intact(&self) -> Result<(), String> {
        if let Some(reason) = &self.storage_issue {
            return Err(format!(
                "SSH 本地记录无法读取，请检查 {reason}。修复后重新启动应用，原文件已保留"
            ));
        }
        Ok(())
    }

    pub(super) fn verify_pin(&self, key: &str, fingerprint: &str) -> Result<(), String> {
        self.intact()?;
        if fingerprint.is_empty() {
            return Err("服务器没有提供主机指纹".into());
        }
        let mut hosts = self.known_hosts.lock().map_err(|_| "SSH 主机记录已锁定")?;
        if let Some(known) = hosts.get(key) {
            if known != fingerprint {
                return Err(format!(
                    "HOST_KEY_MISMATCH|{known}|{fingerprint}|主机指纹与已确认记录不符"
                ));
            }
        } else {
            let mut next = hosts.clone();
            next.insert(key.to_owned(), fingerprint.to_owned());
            self.persist_known_hosts(&next)?;
            *hosts = next;
        }
        Ok(())
    }

    fn pin(&self, req: &SshConnectRequest) -> Result<Option<String>, String> {
        self.intact()?;
        let port = if req.port == 0 { 22 } else { req.port };
        let hosts = self.known_hosts.lock().map_err(|_| "SSH 主机记录已锁定")?;
        Ok(hosts.get(&host_key_id(&req.host, port)).cloned())
    }

    pub(super) fn stored_value(
        &self,
        req: &SshConnectRequest,
        actual: &str,
    ) -> Result<Zeroizing<String>, String> {
        if actual.is_empty() || self.pin(req)?.as_deref() != Some(actual) {
            return Err("使用保存的凭据需要已确认的服务器指纹".into());
        }
        let sealed = self
            .secrets
            .lock()
            .map_err(|_| "SSH 凭据已锁定")?
            .get(&slot(req))
            .cloned()
            .ok_or("未找到与当前连接匹配的凭据，请重新输入")?;
        let bytes = Zeroizing::new(unseal_secret(&sealed)?);
        let mut envelope: Envelope =
            serde_json::from_str(&bytes).map_err(|_| "凭据格式已变化，请重新输入")?;
        if envelope.binding != format!("{}\n{actual}", scope(req)) {
            return Err("凭据与当前连接或主机指纹不匹配，请重新输入".into());
        }
        Ok(Zeroizing::new(std::mem::take(&mut envelope.secret)))
    }

    pub(super) fn replace_credential(
        &self,
        req: &SshConnectRequest,
        value: Option<(&str, &str)>,
    ) -> Result<(), String> {
        self.intact()?;
        let sealed = if let Some((fp, secret)) = value {
            if fp.is_empty() || self.pin(req)?.as_deref() != Some(fp) {
                return Err("保存凭据前必须先核对并保存服务器指纹".into());
            }
            let envelope = Envelope {
                binding: format!("{}\n{fp}", scope(req)),
                secret: secret.into(),
            };
            let body =
                Zeroizing::new(serde_json::to_string(&envelope).map_err(|_| "凭据序列化失败")?);
            Some(seal_secret(&body)?)
        } else {
            None
        };
        let mut stored = self.secrets.lock().map_err(|_| "SSH 凭据已锁定")?;
        let mut next = stored.clone();
        for key in legacy_slots(req) {
            next.remove(&key);
        }
        next.remove(&slot(req));
        if let Some(item) = sealed {
            next.insert(slot(req), item);
        }
        if next != *stored {
            self.persist_secrets(&next)?;
            *stored = next;
        }
        Ok(())
    }

    pub(super) fn forget_profile(&self, profile: &SshProfile) -> Result<(), String> {
        self.replace_credential(
            &SshConnectRequest {
                host: profile.host.clone(),
                port: profile.port,
                user: profile.user.clone(),
                auth: profile.auth.clone(),
                key_path: profile.key_path.clone(),
                password: String::new(),
                key_passphrase: String::new(),
                policy: Policy {
                    profile_id: profile.id.clone(),
                    ..Default::default()
                },
            },
            None,
        )
    }
}

#[tauri::command]
pub fn ssh_credential_status(
    state: State<'_, SshState>,
    request: SshConnectRequest,
) -> Result<Status, String> {
    let has_pin = state.pin(&request)?.is_some();
    let items = state.secrets.lock().map_err(|_| "SSH 凭据已锁定")?;
    Ok(Status {
        ready: cfg!(windows)
            && has_pin
            && items
                .get(&slot(&request))
                .is_some_and(|v| v.starts_with("dpapi:")),
        legacy: legacy_slots(&request).iter().any(|k| items.contains_key(k)),
        supported: cfg!(windows),
    })
}

#[tauri::command]
pub fn ssh_forget_credential(
    state: State<'_, SshState>,
    request: SshConnectRequest,
) -> Result<(), String> {
    state.replace_credential(&request, None)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn damaged_records_never_reset_trust() {
        let dir = std::env::temp_dir().join(format!("dw-damaged-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("ssh-known-hosts.json");
        fs::write(&path, b"{").unwrap();
        let state = SshState::with_dir(dir.clone()).unwrap();
        assert!(state.verify_pin("fixture:22", "key").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"{");
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 3)]
    async fn pinned_loopback_sftp_and_shell() {
        let lab = lab::Lab::start().await;
        let dir = std::env::temp_dir().join(format!("dw-pinned-{}", uuid::Uuid::new_v4()));
        let state = SshState::with_dir(dir.clone()).unwrap();
        let mut req: SshConnectRequest = serde_json::from_value(serde_json::json!({
            "profileId":"p1","host":"127.0.0.1","port":lab.port,"user":"atlas",
            "password":"simulated","acceptUnknownHostKey":true,"remember":true
        }))
        .unwrap();
        let first = establish(&state, &req).await.err().unwrap();
        assert!(first.starts_with(&format!("HOST_KEY_UNKNOWN|{}|", lab.fingerprint)));
        req.policy.approved_host_key = "SHA256:unapproved".into();
        assert!(establish(&state, &req)
            .await
            .err()
            .unwrap()
            .contains("HOST_KEY_MISMATCH"));
        assert_eq!(lab.logins.load(Ordering::Relaxed), 0);
        req.policy.approved_host_key = lab.fingerprint.clone();
        let first = tokio::time::timeout(Duration::from_secs(8), establish(&state, &req))
            .await
            .unwrap()
            .unwrap();
        assert!(first.host_key_new);
        assert_eq!(first.home, "/lab");
        {
            let mut files = lab.files.lock().unwrap();
            files.insert("/lab/report/index.htm".into(), b"<h1>Atlas</h1>".to_vec());
            files.insert("/lab/report/img/plot.png".into(), vec![137,80,78,71,0,255]);
        }
        let read = |file,ext| crate::ssh::report_bytes(&state,&first.session_id,"/lab/report/index.htm",file,ext);
        assert_eq!(read("index.htm","htm").await.unwrap(), b"<h1>Atlas</h1>");
        assert_eq!(read("img/plot.png","png").await.unwrap(), vec![137,80,78,71,0,255]);
        assert!(read("escape.css","css").await.unwrap_err().contains("超出"));
        let conn = conn_for(&state, &first.session_id).await.unwrap();
        assert!(conn.alive().await);
        let finished = conn.exec_capture("fixture-exit-after-eof").await.unwrap();
        assert_eq!(finished.stdout, "finished");
        assert_eq!(finished.code, 17);
        assert_eq!(conn.x11.port.load(Ordering::Relaxed), 0);
        assert_eq!(lab.logins.load(Ordering::Relaxed), 1);
        let (mut channel, early) =
            tokio::time::timeout(Duration::from_secs(4), pty::shell(&conn, 80, 24, None))
                .await
                .unwrap()
                .unwrap();
        let mut received = early.concat();
        channel
            .data_bytes("回环\r\n".as_bytes().to_vec())
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            while !received.ends_with("回环\r\n".as_bytes()) {
                if let Some(russh::ChannelMsg::Data { data }) = channel.wait().await {
                    received.extend(data);
                }
            }
        })
        .await
        .unwrap();
        assert!(received.starts_with(b"ATLAS-READY"));
        channel.close().await.unwrap();
        disconnect_session(&state, &first.session_id).await;
        assert!(state.sessions.lock().unwrap().is_empty());
        assert!(state
            .verify_pin(&host_key_id(&req.host, lab.port), "different")
            .is_err());
        req.policy.approved_host_key.clear();
        req.password.clear();
        if cfg!(windows) {
            let raw = fs::read_to_string(dir.join("ssh-secrets.json")).unwrap();
            assert!(!raw.contains("simulated"));
            let restored = SshState::with_dir(dir.clone()).unwrap();
            req.policy.use_saved = true;
            let second = establish(&restored, &req).await.unwrap();
            assert!(!second.host_key_new);
            assert_eq!(lab.logins.load(Ordering::Relaxed), 2);
            disconnect_session(&restored, &second.session_id).await;
            req.user = "other".into();
            assert!(restored.stored_value(&req, &lab.fingerprint).is_err());
            req.user = "atlas".into();
            req.policy.profile_id = "other".into();
            assert!(restored.stored_value(&req, &lab.fingerprint).is_err());
            req.policy.profile_id = "p1".into();
            assert!(restored.stored_value(&req, "other").is_err());
            restored.replace_credential(&req, None).unwrap();
            assert!(restored.stored_value(&req, &lab.fingerprint).is_err());
        } else {
            assert!(first.credential_warning.is_some());
            assert!(!dir.join("ssh-secrets.json").exists());
        }
        lab.close().await;
        fs::remove_dir_all(dir).unwrap();
    }
}
