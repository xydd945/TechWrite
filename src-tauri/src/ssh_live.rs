//! Opt-in live checks. The separate service check only uses a fresh temporary directory.
use super::*;
use std::time::Instant;

fn variable(suffix: &str) -> String {
    std::env::var(format!("DIGWRITER_X11_E2E_{suffix}")).expect("Missing test parameter")
}
fn password() -> String {
    if std::env::var_os("DIGWRITER_X11_E2E_STDIN").is_none() {
        return variable("PASS");
    }
    let mut value = String::new();
    std::io::stdin()
        .read_line(&mut value)
        .expect("Test input unavailable");
    while value.ends_with(['\n', '\r']) {
        value.pop();
    }
    assert!(!value.is_empty(), "No password supplied");
    value
}
fn ms(start: Instant) -> f64 {
    (start.elapsed().as_secs_f64() * 10000.).round() / 10.
}

async fn check(display: bool, service: bool) {
    let host = variable("HOST");
    let user = variable("USER");
    let port = std::env::var("DIGWRITER_X11_E2E_PORT").map_or(22, |v| v.parse().expect("Port"));
    let expected = variable("FINGERPRINT");
    assert!(expected.starts_with("SHA256:"));
    let work = std::env::temp_dir().join(format!("dw-ssh-live-{}", uuid::Uuid::new_v4()));
    let state = SshState::with_dir(work.clone()).expect("Local test state");
    state
        .known_hosts
        .lock()
        .unwrap()
        .insert(host_key_id(&host, port), expected.clone());
    let request = SshConnectRequest {
        host,
        user,
        port,
        auth: "password".into(),
        password: password(),
        key_path: String::new(),
        key_passphrase: String::new(),
        policy: trust::Policy::default(),
    };
    let begin = Instant::now();
    let connection = establish(&state, &request).await.unwrap_or_else(|why| {
        if why.starts_with("HOST_KEY_") {
            panic!("Host key does not match the trusted pin");
        }
        panic!("SSH or SFTP initialization failed");
    });
    let connected = ms(begin);
    drop(request);
    assert!(connection.host_fingerprint == expected && !connection.host_key_new);
    let session = connection.session_id;
    let conn = conn_for(&state, &session).await.expect("Session missing");
    let mut metadata = Vec::new();
    let mut echo = Vec::new();
    for _ in 0..12 {
        let start = Instant::now();
        let inner = conn.inner.read().await;
        let attributes = tokio::time::timeout(Duration::from_secs(8), inner.sftp.metadata("."))
            .await
            .expect("SFTP timed out")
            .expect("SFTP directory information unavailable");
        assert!(attributes.is_dir());
        drop(inner);
        metadata.push(ms(start));
        let start = Instant::now();
        let result = conn
            .exec_capture("printf '%s' 'DigWriter-验证'")
            .await
            .expect("Remote echo failed");
        assert!(result.stdout == "DigWriter-验证", "Unexpected echo data");
        assert_eq!(
            result.code, 0,
            "Unexpected echo exit status {}",
            result.code
        );
        echo.push(ms(start));
    }
    let service_report = if service {
        Some(temporary_service(&conn).await)
    } else {
        None
    };
    let mut display_ms = None;
    if display {
        let start = Instant::now();
        check_display(&conn).await;
        display_ms = Some(ms(start));
    }
    let start = Instant::now();
    disconnect_session(&state, &session).await;
    assert!(conn_for(&state, &session).await.is_err());
    assert!(state.sessions.lock().unwrap().is_empty());
    assert!(!work.join("ssh-secrets.json").exists());
    let disconnected = ms(start);
    drop(conn);
    drop(state);
    fs::remove_dir(work).expect("Unexpected persistent state");
    let mut report = serde_json::json!({"connectMs":connected,"metadataMs":metadata,"echoMs":echo,
        "xdpyinfoMs":display_ms,"disconnectMs":disconnected,"hostVerified":true,"storedCredentials":false});
    if let Some(service) = service_report {
        report["service"] = service;
    }
    println!("DW_LIVE_RESULT {report}");
}

async fn check_display(conn: &SshConn) {
    let display = crate::xserver::TestDisplay::launch().expect("Private display failed");
    let (port, grant) = display.binding();
    conn.allow_display(port, grant);
    let (mut channel, info) = conn
        .open_exec_channel_x11("xdpyinfo", true)
        .await
        .expect("X11 request failed");
    assert_eq!(info.state, "ok", "X11 forwarding unavailable");
    let mut output = Vec::new();
    let mut code = None;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    loop {
        match tokio::time::timeout_at(deadline, channel.wait()).await {
            Err(_) => panic!("Display query timeout"),
            Ok(None) | Ok(Some(ChannelMsg::Close)) => break,
            Ok(Some(ChannelMsg::Data { data })) => {
                if output.len() < 1024 * 1024 {
                    output.extend_from_slice(&data);
                }
            }
            Ok(Some(ChannelMsg::ExitStatus { exit_status })) => code = Some(exit_status),
            _ => {}
        }
    }
    let text = String::from_utf8_lossy(&output);
    assert!(
        text.contains("name of display") && text.contains("version number") && code == Some(0),
        "Display query did not complete"
    );
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires a pinned live host. Run the dedicated test script."]
async fn real_host_readonly_ssh_sftp() {
    check(false, false).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires a pinned live host and an isolated display."]
async fn real_host_x11_forwarding_e2e() {
    check(true, false).await;
}

// Opt-in only. No persistent remote install or user profile change. Require
// both an explicit test selection and a private directory on the test host.
async fn temporary_service(conn: &Arc<SshConn>) -> serde_json::Value {
    assert_eq!(variable("TEMP_SERVICE"), "1");
    let source = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources/digwriter-server/digwriter-server-linux-x64");
    let bytes = fs::read(source).expect("Test service missing");
    assert!(bytes.starts_with(b"\x7fELF"), "Linux binary expected");
    let run = uuid::Uuid::new_v4().simple().to_string();
    let root = format!("/tmp/digwriter-check-{run}");
    let marker = std::env::temp_dir().join("pending-test.txt");
    fs::write(&marker, &run).expect("Test marker");
    let create = conn
        .exec_capture(&format!("umask 077; mkdir -m 700 -- '{root}'"))
        .await
        .expect("Scratch directory");
    assert_eq!(create.code, 0, "Could not create private directory");
    let copy = conn.clone();
    let folder = root.clone();
    let outcome = tokio::spawn(async move {
        let exe = format!("{folder}/server");
        {
            let state = copy.inner.read().await;
            let actual = state
                .sftp
                .canonicalize(folder.as_str())
                .await
                .map_err(|_| "scratch path")?;
            let props = state
                .sftp
                .symlink_metadata(folder.as_str())
                .await
                .map_err(|_| "scratch permissions")?;
            if actual != folder
                || !props.is_dir()
                || props.is_symlink()
                || props.permissions.unwrap_or(0) & 0o777 != 0o700
            {
                return Err("scratch identity".to_string());
            }
        }
        let start = Instant::now();
        copy.write_bytes(&exe, &bytes).await.map_err(|_| "upload")?;
        let upload = ms(start);
        copy.set_permissions(&exe, 0o700)
            .await
            .map_err(|_| "mode")?;
        let inner = copy.inner.read().await;
        let revision = transfer::revision(&inner.sftp, &exe)
            .await
            .map_err(|_| "readback")?;
        drop(inner);
        if revision != transfer::hash(&bytes) {
            return Err("binary mismatch".into());
        }
        let mut report = crate::remote::live::service_check(&copy, &folder, &exe).await?;
        report["uploadMs"] = serde_json::json!(upload);
        report["remoteBytes"] = serde_json::json!(bytes.len());
        Ok(report)
    })
    .await;
    conn.release_display().await;
    // Cleanup is outside the check and runs on failed assertions too. Only
    // the three named test files and this verified, empty directory qualify.
    let clean = cleanup(conn, &root).await;
    if !clean {
        panic!("Pending temporary cleanup {run}");
    }
    fs::remove_file(marker).unwrap();
    let mut report = match outcome {
        Ok(Ok(report)) => report,
        Ok(Err(reason)) => panic!("Service check failed {reason}"),
        Err(_) => panic!("Service check panicked"),
    };
    report["cleanup"] = serde_json::json!(true);
    report
}

async fn cleanup(conn: &SshConn, root: &str) -> bool {
    let Some(id) = root.strip_prefix("/tmp/digwriter-check-") else {
        return false;
    };
    if id.len() != 32 || !id.bytes().all(|x| x.is_ascii_hexdigit()) {
        return false;
    }
    let inner = conn.inner.read().await;
    let sftp = &inner.sftp;
    if !sftp.canonicalize(root).await.is_ok_and(|path| path == root) {
        return false;
    }
    let pid_file = format!("{root}/run.pid");
    if let Ok(bytes) = sftp.read(pid_file.as_str()).await {
        let Ok(pid) = String::from_utf8_lossy(&bytes).trim().parse::<u32>() else {
            return false;
        };
        // Only observe the process ID of this child. Do not stop unrelated processes.
        let mut stopped = false;
        for _ in 0..25 {
            if conn
                .exec_capture(&format!("test ! -d /proc/{pid}"))
                .await
                .is_ok_and(|r| r.code == 0)
            {
                stopped = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        if !stopped {
            return false;
        }
    }
    for name in ["demo.md", "run.pid", "server"] {
        let path = format!("{root}/{name}");
        if let Ok(meta) = sftp.symlink_metadata(path.as_str()).await {
            if meta.is_dir() || meta.is_symlink() || sftp.remove_file(path.as_str()).await.is_err()
            {
                return false;
            }
        }
    }
    sftp.remove_dir(root).await.is_ok() && matches!(sftp.try_exists(root).await, Ok(false))
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires separate authorization to upload and run a temporary Linux service"]
async fn real_host_temporary_service() {
    check(false, true).await;
}
