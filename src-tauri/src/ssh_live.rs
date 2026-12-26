//! Opt-in live checks. Only fixed, read-only operations. No remote installation.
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

async fn check(display: bool) {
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
    let report = serde_json::json!({"connectMs":connected,"metadataMs":metadata,"echoMs":echo,
        "xdpyinfoMs":display_ms,"disconnectMs":disconnected,"hostVerified":true,"storedCredentials":false});
    println!("DW_LIVE_RESULT {report}");
}

async fn check_display(conn: &SshConn) {
    assert!(
        crate::xserver::port_listening(),
        "Start the test display first"
    );
    conn.allow_display(crate::xserver::local_port());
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
    check(false).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires a pinned live host and an isolated display."]
async fn real_host_x11_forwarding_e2e() {
    check(true).await;
}
