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
pub async fn bench_measure(
    window: tauri::WebviewWindow,
    name: String,
    crop: Option<[f64; 5]>,
    webp: Option<bool>,
    point: Option<[f64; 2]>,
    panel: Option<String>,
) -> Result<Value, String> {
    // Only a private panel of this isolated WebView2 benchmark may be
    // captured. Never enumerate or capture another application's windows.
    let window=if let Some(label)=panel {
        use tauri::Manager;
        if !label.starts_with("panel-") || !name.starts_with("shot-") {return Err("Unexpected panel target".into());}
        window.get_webview_window(&label).ok_or("Missing panel window")?
    }else{window};
    if name == "compact" || name == "usual" {
        let (width, height) = if name == "compact" { (940., 600.) } else { (1440., 917.) };
        window.set_size(tauri::LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
        return Ok(Value::Null);
    }
    if name == "hold-library" {
        // Simulate a slow writer in this disposable project only. Never
        // accept a path from the caller. Roll back without changing any row.
        let path = data().join("AtlasProject").join(".digwriter").join("library.db");
        let (ready, wait) = tokio::sync::oneshot::channel::<Result<(), String>>();
        tauri::async_runtime::spawn_blocking(move || {
            let locked = rusqlite::Connection::open_with_flags(
                path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE,
            ).and_then(|db| { db.execute_batch("BEGIN IMMEDIATE")?; Ok(db) });
            match locked {
                Ok(db) => {
                    if ready.send(Ok(())).is_ok() {
                        std::thread::sleep(Duration::from_millis(2000));
                    }
                    let _ = db.execute_batch("ROLLBACK");
                }
                Err(error) => { let _ = ready.send(Err(error.to_string())); }
            }
        });
        wait.await.map_err(|e| e.to_string())??;
        return Ok(Value::Null);
    }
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
        "wave-doc" => ("DOM.getDocument", r#"{"depth":0}"#),
        "wave-control" => ("DOM.querySelector", "{}"),
        "wave-open" => ("DOM.setFileInputFiles", "{}"),
        "heap" => ("Runtime.getHeapUsage", "{}"),
        "retainers" if env::var_os("DW_BENCH_RETAINERS").is_some() =>
            ("HeapProfiler.takeHeapSnapshot", r#"{"reportProgress":false,"captureNumericValue":false}"#),
        "collect" => ("HeapProfiler.collectGarbage", "{}"),
        "mousePressed" | "mouseMoved" | "mouseHover" | "mouseReleased" | "contextPress" | "contextRelease" =>
            ("Input.dispatchMouseEvent", "{}"),
        "insert" => ("Input.insertText", r#"{"text":"Y"}"#),
        "dom" => ("Memory.getDOMCounters", "{}"),
        "enable" => ("Performance.enable", "{}"),
        "metrics" => ("Performance.getMetrics", "{}"),
        s if s.starts_with("shot-") && s.len() < 64 &&
            s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') =>
            ("Page.captureScreenshot", r#"{"format":"png","fromSurface":true}"#),
        _ => return Err("Unsupported measurement".to_string()),
    };
    let format=if webp.unwrap_or(false) { "webp" } else { "png" };
    let params=if name=="wave-control"||name=="wave-open" {
        // The generated input is linked into this run's private workspace.
        let node=point.ok_or("Missing node")?[0] as u32;
        if node==0{return Err("Missing file control".into());}
        if name=="wave-control"{
            serde_json::json!({"nodeId":node,"selector":"#trace-input"}).to_string()
        }else{
            let file=data().join("AtlasProject").join("benchmark.vcd");
            if !fs::symlink_metadata(&file).is_ok_and(|m|m.is_file()&&!m.is_symlink()){
                return Err("Missing private trace".into());
            }
            serde_json::json!({"nodeId":node,"files":[file]}).to_string()
        }
    }else if method=="Input.dispatchMouseEvent" {
        // Only in this test WebView. Exercise real pointer capture without ever
        // moving the Windows cursor or interacting with a production app.
        let [x,y]=point.ok_or("Missing pointer coordinates")?;
        if ![x,y].iter().all(|v| (0.0..4096.0).contains(v)) {
            return Err("Invalid test coordinate".into());
        }
        let (event,button,buttons) = match name.as_str() {
            "contextPress" => ("mousePressed","right",2),
            "contextRelease" => ("mouseReleased","right",0),
            "mouseReleased" => ("mouseReleased","left",0),
            "mouseHover" => ("mouseMoved","none",0),
            other => (other,"left",1),
        };
        serde_json::json!({"type":event,"x":x,"y":y,"button":button,
          "buttons":buttons,"clickCount":if event=="mouseMoved"{0}else{1}}).to_string()
    } else if method=="Page.captureScreenshot" {
        let mut config=serde_json::json!({
            "format":format,"fromSurface":true,"captureBeyondViewport":false
        });
        if format=="webp" { config["quality"]=Value::from(100); }
        if let Some([x,y,width,height,scale])=crop {
            if x<0.0 || y<0.0 || width<1.0 || height<1.0 || scale<=0.0 ||
                scale>2.0 || width*scale>4000.0 || height*scale>4000.0 {
                return Err("Invalid capture region".into());
            }
            config["clip"]=serde_json::json!({"x":x,"y":y,"width":width,"height":height,"scale":scale});
        }
        config.to_string()
    } else { params.to_owned() };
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
            core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params.as_str()),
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
            let image = STANDARD.decode(json["data"].as_str().ok_or("no image")?)
                .map_err(|e| e.to_string())?;
            fs::write(out().join(format!("{name}.{format}")), image).map_err(|e| e.to_string())?;
            Ok(Value::Null)
        } else {
            Ok(json)
        }
    }).await.map_err(|e| e.to_string())?
}

// Only the generated Cells fixture is used. The production list_dir command,
// including its workspace check, is called once per measurement. Return counts
// before testing bulk transfer so the timestamp never includes a JSON decode.
#[tauri::command(async)]
pub fn bench_directory(state: tauri::State<crate::AppState>, mode: String) -> Result<tauri::ipc::Response,String> {
    let dir=data().join("AtlasProject").join("Cells");
    let start=std::time::Instant::now();
    let crate::DirectoryListing::Entries(list)=crate::list_dir(dir.to_string_lossy().into_owned(),state,None)? else {
        return Err("Expected full entries".into());
    };
    let native=start.elapsed().as_secs_f64()*1000.0;
    let size=list.len();
    let encode=std::time::Instant::now();
    let payload=match mode.as_str() {
        "timing"|"raw" => serde_json::to_vec(&list),
        "packed"|"json" => {
            let parts:Vec<_>=list.iter().map(|e| (&e.name,&e.ext,e.is_dir,e.mtime)).collect();
            serde_json::to_vec(&(dir.to_string_lossy(),parts))
        }
        _=>return Err("Unknown directory measurement".into())
    }.map_err(|e|e.to_string())?;
    let ms=encode.elapsed().as_secs_f64()*1000.0;
    Ok(match mode.as_str(){
        "timing"=>tauri::ipc::Response::new(serde_json::to_vec(&(native,ms,size,payload.len())).unwrap()),
        "json"=>tauri::ipc::Response::new(tauri::ipc::InvokeResponseBody::Json(
            String::from_utf8(payload).map_err(|e|e.to_string())?)),
        _=>tauri::ipc::Response::new(payload)
    })
}
