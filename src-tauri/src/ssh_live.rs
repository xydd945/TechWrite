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
    let mut interactive = None;
    if display {
        let start = Instant::now();
        interactive = Some(check_display(&conn).await);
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
    if let Some(data) = interactive { report["terminal"] = data; }
    if let Some(service) = service_report {
        report["service"] = service;
    }
    println!("DW_LIVE_RESULT {report}");
}

// Exercise a real interactive shell, including its startup scripts. The exec
// channel above is a separate SSH session and cannot validate a terminal's
// DISPLAY. Never print shell banners, command output or authentication material.
async fn interactive_display(conn: &SshConn, grant: Option<&Grant>) -> (bool, bool, bool, bool) {
    let (mut channel, _) = tokio::time::timeout(Duration::from_secs(20), pty::shell(conn, 132, 26, grant))
        .await.expect("Display query timeout").expect("X11 interactive session could not open");
    // Deliberately split the markers so the PTY echo cannot satisfy the checks.
    let script = concat!(
        "test -n \"$DISPLAY\" && printf 'DW_%s\\n' DISPLAY; ",
        "if test -n \"$DISPLAY\" && xdpyinfo >/dev/null 2>&1; then printf 'DW_%s\\n' READY; fi; ",
        "command -v vivado >/dev/null 2>&1 && printf 'DW_%s\\n' VIVADO; ",
        "command -v xterm >/dev/null 2>&1 && printf 'DW_%s\\n' XTERM; ",
        "printf 'DW_%s\\n' FINISHED; exit 0\r"
    );
    channel.data_bytes(script.as_bytes().to_vec()).await.expect("X11 interactive command failed");
    let mut text = Vec::new();
    let stop = tokio::time::Instant::now() + Duration::from_secs(25);
    loop {
        match tokio::time::timeout_at(stop, channel.wait()).await {
            Err(_) => panic!("Display query timeout"),
            Ok(None | Some(ChannelMsg::Close)) => break,
            Ok(Some(ChannelMsg::Data {data})) if text.len()<65536 => text.extend(data),
            _ => {}
        }
    }
    let out = String::from_utf8_lossy(&text);
    assert!(out.contains("DW_FINISHED"), "X11 interactive command did not finish");
    (out.contains("DW_DISPLAY"),out.contains("DW_READY"),out.contains("DW_VIVADO"),out.contains("DW_XTERM"))
}

// Optional, distinct from a plain SSH display check. Start an empty Vivado
// instance only under the explicitly authorized test account. All generated
// files, user settings and the Tcl driver belong to one temporary directory.
async fn check_vivado(conn:&SshConn, grant:&Grant) {
    let (mut channel,_) = tokio::time::timeout(Duration::from_secs(20),pty::shell(conn,132,26,Some(grant)))
        .await.expect("X11 interactive session timeout").expect("X11 interactive session failed");
    let probe = r#"import os, tempfile, subprocess, shutil, signal
def report(s):
    print("DW_GUI_" + s,flush=True)
with tempfile.TemporaryDirectory(prefix="dw-gui-",dir="/tmp") as work:
    env=os.environ.copy()
    auth=env.get("XAUTHORITY") or os.path.join(env["HOME"],".Xauthority")
    tool=shutil.which("vivado")
    if not tool or not env.get("DISPLAY"):
        report("NO_TOOL_OR_DISPLAY")
        raise SystemExit(2)
    env.update(HOME=work,TMPDIR=work,XAUTHORITY=auth,XILINX_LOCAL_USER_DATA=work)
    with open(os.path.join(work,"verify.tcl"),"w") as f:
        f.write("if {[catch {start_gui} why]} {exit 21}\nafter 600\nstop_gui\nputs [join {DW UI STARTED} _]\nexit 0\n")
    p=subprocess.Popen([tool,"-mode","tcl","-nolog","-nojournal","-notrace","-source","verify.tcl"],cwd=work,env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,start_new_session=True)
    try:
        output=p.communicate(timeout=75)[0]
    except subprocess.TimeoutExpired:
        os.killpg(p.pid,signal.SIGTERM)
        try:
            p.communicate(timeout=6)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid,signal.SIGKILL)
            p.communicate()
        report("TIMEOUT")
        raise SystemExit(3)
    if p.returncode!=0 or b"DW_UI_STARTED" not in output.splitlines() or b"17-1374" in output:
        reason="DISPLAY_ERROR" if b"17-1374" in output else "TOOL_ERROR"
        report(reason)
        raise SystemExit(4)
    if b"Vivado v2024.2" in output:
        report("VERSION_2024_2")
report("OK")
"#;
    // The test driver is fixed. Do not save it in the login shell history.
    // No commands are injected into an existing user's shell.
    assert!(!probe.contains('\''));
    let script=format!("HISTFILE=/dev/null; python3 -c '{probe}'; exit $?\n").replace('\n',"\r");
    channel.data_bytes(script.into_bytes()).await.expect("X11 Vivado command failed");
    let mut output=Vec::new();
    let deadline=tokio::time::Instant::now()+Duration::from_secs(99);
    let mut code=None;
    loop {
        match tokio::time::timeout_at(deadline,channel.wait()).await {
            Err(_)=>panic!("X11 Vivado session timeout"),
            Ok(None|Some(ChannelMsg::Close))=>break,
            Ok(Some(ChannelMsg::Data{data})) if output.len()<256*1024=>output.extend(data),
            Ok(Some(ChannelMsg::ExitStatus{exit_status}))=>code=Some(exit_status),
            _=>{}
        }
    }
    let text=String::from_utf8_lossy(&output);
    if !text.lines().any(|s|s.trim()=="DW_GUI_OK")||code!=Some(0) {
        if text.contains("DW_GUI_DISPLAY_ERROR"){panic!("X11 Vivado display test failed");}
        if text.contains("DW_GUI_NO_TOOL_OR_DISPLAY"){panic!("X11 Vivado not on PATH or no display");}
        if text.contains("DW_GUI_TOOL_ERROR"){panic!("X11 Vivado returned a startup error");}
        if text.contains("DW_GUI_TIMEOUT"){panic!("X11 Vivado startup timeout");}
        panic!("X11 Vivado test could not run");
    }
    assert!(text.contains("DW_GUI_VERSION_2024_2"),"X11 unexpected Vivado version");
}

// Runs the display test over an authenticated PTY, not an exec-only channel.
async fn check_gui_toolkits(conn:&SshConn, grant:&Grant) -> serde_json::Value {
    let (mut channel,_) = tokio::time::timeout(Duration::from_secs(20),pty::shell(conn,132,26,Some(grant)))
        .await.expect("X11 terminal timeout").expect("X11 terminal could not open");
    let mut probe=include_str!("../../tools/workbench/gui-capabilities.py").to_owned();
    if std::env::var_os("DIGWRITER_X11_E2E_SWING").is_some() {
        let data=std::fs::read(std::env::temp_dir().join("DisplayCheck.class")).expect("X11 missing Swing probe");
        assert!(data.starts_with(&[0xca,0xfe,0xba,0xbe]) && data.len()<8192);
        let literal=data.chunks(96).map(|part|{
            let row=part.iter().map(|byte|format!("{byte:02x}")).collect::<String>();
            format!("    \"{row}\"\n")
        }).collect::<String>();
        probe=probe.replace("JAVA_CLASS = None",&format!("JAVA_CLASS = bytes.fromhex(\n{literal})"));
    }
    let script=format!("HISTFILE=/dev/null; python3 - <<'DW_END_GUI'\n{}\nDW_END_GUI\nexit $?\n",probe.trim_end())
        .replace("\r\n","\n").replace('\n',"\r");
    channel.data_bytes(script.into_bytes()).await.expect("X11 GUI probe could not start");
    let stop=tokio::time::Instant::now()+Duration::from_secs(100);
    let mut bytes=Vec::new();
    let mut code=None;
    loop {
        match tokio::time::timeout_at(stop,channel.wait()).await {
            Err(_)=>panic!("X11 GUI probe timed out"),
            Ok(None|Some(ChannelMsg::Close))=>break,
            Ok(Some(ChannelMsg::Data{data})) if bytes.len()<256*1024=>bytes.extend(data),
            Ok(Some(ChannelMsg::ExitStatus{exit_status}))=>code=Some(exit_status),
            _=>{}
        }
    }
    let mut caps=serde_json::Map::new();
    for line in String::from_utf8_lossy(&bytes).lines() {
        let cols:Vec<_>=line.split_ascii_whitespace().collect();
        if let ["DW_CAP",name,value]=cols.as_slice() {
            if name.len()<=20 && name.chars().all(|c|c.is_ascii_alphanumeric())
                && (matches!(*value,"ok"|"advertised"|"failed"|"detected"|"installed"|"absent"|"timeout"|"unavailable")
                || (value.len()<8 && value.chars().all(|c|c.is_ascii_digit() || c=='.'))) {
                caps.insert(name.to_string(),serde_json::json!(value));
            }
        }
    }
    assert!(code==Some(0) && caps.get("cleanup").and_then(|v|v.as_str())==Some("ok"),
        "X11 GUI probe incomplete");
    assert!(caps.contains_key("XIQueryVersion"),"X11 XIQueryVersion unavailable");
    caps.into()
}

async fn check_display(conn: &SshConn) -> serde_json::Value {
    let display = crate::xserver::TestDisplay::launch().expect("Private display failed");
    let (port, grant) = display.binding();
    conn.allow_display(port, grant.clone());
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
    let plain = interactive_display(conn, None).await;
    let first = conn.direct_display(port, display.binding().1).expect("X11 interactive grant");
    let one = interactive_display(conn, Some(&first)).await;
    let second = conn.direct_display(port, display.binding().1).expect("X11 second grant");
    assert!(Arc::ptr_eq(&first,&second), "X11 grant changed across interactive shells");
    let two = interactive_display(conn, Some(&second)).await;
    assert!(one.0 && two.0, "X11 interactive DISPLAY is unset");
    assert!(one.1 && two.1, "X11 interactive xdpyinfo failed");
    let vivado = std::env::var("DIGWRITER_X11_E2E_VIVADO").as_deref()==Ok("1");
    if vivado {check_vivado(conn,&second).await;}
    let caps=if std::env::var("DIGWRITER_X11_E2E_GUI_CHECKS").as_deref()==Ok("1"){
        Some(check_gui_toolkits(conn,&second).await)
    }else{None};
    serde_json::json!({"capabilities":caps,"vivadoGui":vivado,"plainHasDisplay":plain.0,"forwardedShells":2,"xdpyinfo":true,"vivadoOnPath":one.2,"xtermOnPath":one.3})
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
    for name in ["demo.md", "capture.vcd", "capture.fst", "run.pid", "server"] {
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
