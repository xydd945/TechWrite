//! Copied only to the benchmark app. Never linked into production.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;
use std::{env, fs, path::PathBuf, sync::mpsc, time::Duration};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows_core::HSTRING;

pub fn out() -> PathBuf {
    PathBuf::from(env::var_os("DW_BENCH_OUT").expect("Run via tools/workbench/run.ps1"))
}
pub fn data() -> PathBuf {
    PathBuf::from(env::var_os("DW_BENCH_DATA").expect("No isolated user profile"))
}
pub fn init_script() -> String {
    let body = fs::read_to_string(env::var_os("DW_BENCH_SCRIPT").unwrap()).unwrap();
    let config = env::var("DW_BENCH_CONFIG").unwrap();
    format!("if (window === top) {{window.__benchConfig = {config};\n{body}\n}}")
}

// Opt-in for development runs only. Performance comparisons use embedded assets.
pub fn live_resource(
    request: tauri::http::Request<Vec<u8>>,
    response: &mut tauri::http::Response<std::borrow::Cow<'static, [u8]>>,
) {
    let Some(base) = env::var_os("DW_BENCH_UI") else { return };
    let name = request.uri().path().trim_start_matches('/');
    let name = if name.is_empty() { "index.html" } else { name };
    if !name.bytes().all(|c| c.is_ascii_alphanumeric() || b"/-_.".contains(&c))
        || name.split('/').any(|s| s.starts_with('.')) { return; }
    let mime = match name.rsplit('.').next() {
        Some("js" | "mjs") => "application/javascript",
        Some("css") => "text/css",
        Some("html") => "text/html; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("wasm") => "application/wasm",
        Some("bin") => "application/octet-stream",
        Some("png") => "image/png",
        _ => return,
    };
    let Ok(bytes) = fs::read(PathBuf::from(base).join(name)) else { return };
    *response.status_mut() = tauri::http::StatusCode::OK;
    let headers = response.headers_mut();
    headers.remove("Content-Length");
    headers.remove("Content-Encoding");
    headers.insert("Cache-Control", "no-store".parse().unwrap());
    headers.insert("Content-Type", mime.parse().unwrap());
    *response.body_mut() = bytes.into();
}

#[tauri::command]
pub fn bench_report(app: tauri::AppHandle, value: Value, done: bool) -> Result<(), String> {
    fs::write(out().join("report.json"), serde_json::to_vec_pretty(&value).unwrap())
        .map_err(|e| e.to_string())?;
    if done {
        app.exit(0);
    }
    Ok(())
}

// Restrict diagnostics to this test WebView. No listener, network port or
// arbitrary method exposed. Captures contain only the generated fixtures.
#[tauri::command]
pub async fn bench_measure(window: tauri::WebviewWindow, name: String) -> Result<Value, String> {
    if name.starts_with("lab-") {
        use crate::ssh::lab::Lab;
        static LAB: tokio::sync::OnceCell<Lab>=tokio::sync::OnceCell::const_new();
        let server=LAB.get_or_init(Lab::start).await;
        match name.as_str(){
            "lab-stop"=>server.close().await,
            "lab-drop"=>server.drop_connections().await,
            "lab-fail-write"=>server.failure.store(1,std::sync::atomic::Ordering::SeqCst),
            "lab-fail-rename"=>server.failure.store(2,std::sync::atomic::Ordering::SeqCst),
            "lab-change"=>{server.files.lock().unwrap().get_mut("/lab/Atlas.md").unwrap()[0]=b'!';},
            "lab-large"=>{server.files.lock().unwrap().insert("/lab/Atlas.md".into(), vec![b'X';9*1024*1024]);},
            "lab-status"=>{},
            _=>return Err("Unsupported SSH fixture".into())
        }
        let files=server.files.lock().unwrap();
        return Ok(serde_json::json!({"port":server.port,"fingerprint":server.fingerprint,
          "logins":server.logins.load(std::sync::atomic::Ordering::Relaxed),
          "files":files.len(),"saved":files.get("/lab/Atlas.md").is_some_and(|book|book.ends_with(b"TEST_REVISION"))}));
    }
    let (method, params) = match name.as_str() {
        "heap" => ("Runtime.getHeapUsage", "{}"),
        "retainers" if env::var_os("DW_BENCH_RETAINERS").is_some() =>
            ("HeapProfiler.takeHeapSnapshot", r#"{"reportProgress":false,"captureNumericValue":false}"#),
        "collect" => ("HeapProfiler.collectGarbage", "{}"),
        "insert" => ("Input.insertText", r#"{"text":"Y"}"#),
        "dom" => ("Memory.getDOMCounters", "{}"),
        "enable" => ("Performance.enable", "{}"),
        "metrics" => ("Performance.getMetrics", "{}"),
        s if s.starts_with("shot-") && s.len() < 64 &&
            s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') =>
            ("Page.captureScreenshot", r#"{"format":"png","fromSurface":true}"#),
        _ => return Err("Unsupported measurement".to_string()),
    };
    let (tx, rx) = mpsc::channel();
    window.with_webview(move |wv| unsafe {
        let callback = tx.clone();
        let result = wv.controller().CoreWebView2().and_then(|core| {
            // One explicitly requested dump of the test WebView only, under the ignored
            // result directory. Stream chunks to avoid keeping a second copy in memory.
            let listener = if method == "HeapProfiler.takeHeapSnapshot" {
                use std::io::Write;
                use webview2_com::{take_pwstr, DevToolsProtocolEventReceivedEventHandler};
                let receiver = core.GetDevToolsProtocolEventReceiver(
                    &HSTRING::from("HeapProfiler.addHeapSnapshotChunk"),
                )?;
                let mut token = 0;
                let mut file = fs::File::create_new(out().join("views.heapsnapshot"))
                    .map_err(|_| windows_core::Error::from_hresult(windows_core::HRESULT(-2147467259)))?;
                receiver.add_DevToolsProtocolEventReceived(
                    &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, event| {
                        if let Some(event) = event {
                            let mut raw = windows_core::PWSTR::null();
                            event.ParameterObjectAsJson(&mut raw)?;
                            if let Ok(data) = serde_json::from_str::<Value>(&take_pwstr(raw)) {
                                if let Some(chunk) = data["chunk"].as_str() {
                                    if let Err(error) = file.write_all(chunk.as_bytes()) {
                                        eprintln!("Writing diagnostic snapshot: {error}");
                                    }
                                }
                            }
                        }
                        Ok(())
                    })),
                    &mut token,
                )?;
                Some((receiver,token))
            } else { None };
            core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params),
                &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, data| {
                    if let Some((receiver,token)) = listener {
                        let _ = receiver.remove_DevToolsProtocolEventReceived(token);
                    }
                    let _ = callback.send(hr.map(|_| data).map_err(|e| e.to_string()));
                    Ok(())
                })))
        });
        if let Err(e) = result {
            let _ = tx.send(Err(e.to_string()));
        }
    }).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let raw = rx.recv_timeout(Duration::from_secs(if name=="retainers" {120} else {12})).map_err(|e| e.to_string())??;
        let json: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if name.starts_with("shot-") {
            let png = STANDARD.decode(json["data"].as_str().ok_or("no PNG")?)
                .map_err(|e| e.to_string())?;
            fs::write(out().join(format!("{name}.png")), png).map_err(|e| e.to_string())?;
            Ok(Value::Null)
        } else {
            Ok(json)
        }
    }).await.map_err(|e| e.to_string())?
}
