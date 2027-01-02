#![windows_subsystem = "windows"]

mod destination;
mod elevation;
mod engine;
#[path = "../../../src/setup_preferences.rs"]
pub mod setup_preferences;
#[cfg(all(test, digwriter_smoke))]
mod smoke;
mod surface;

use rfd::{FileDialog, MessageDialog, MessageLevel};
use serde_json::{json, Value};
use std::{
    env,
    path::PathBuf,
    process::Command,
    thread,
    time::{Duration, Instant},
};
use tao::{
    dpi::{LogicalSize, PhysicalPosition},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::{
        run_return::EventLoopExtRunReturn,
        windows::{IconExtWindows, WindowBuilderExtWindows, WindowExtWindows},
    },
    window::{Icon, WindowBuilder},
};
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows};

// Without an embedded engine this binary is a display-only desktop preview.
const PREVIEW: bool = option_env!("DIGWRITER_ENGINE").is_none();

const SMOKE: bool = cfg!(digwriter_smoke);

enum Message {
    Started,
    Action(Value),
    Progress(u16),
    CaptureDriver(i32),
    Result(PathBuf, Result<(), String>, Option<bool>),
}

// Keep the request in the original user's process. The elevated worker,
// silent installer and display-only previews must not change preferences.
fn after_install(
    result: &Result<(), String>,
    requested: bool,
    schedule: impl FnOnce(&str) -> bool,
) -> Option<bool> {
    if !requested || result.is_err() {
        return None;
    }
    let product = if cfg!(feature = "engineering-preview") {
        setup_preferences::ENGINEERING
    } else if cfg!(feature = "wave-preview") {
        setup_preferences::WAVE
    } else {
        setup_preferences::DESKTOP
    };
    Some(schedule(product))
}

#[test]
fn preferences_only_after_explicit_success() {
    assert_eq!(after_install(&Ok(()), false, |_| unreachable!()), None);
    assert_eq!(after_install(&Err("cancelled".into()), true, |_| unreachable!()), None);
    let id = if cfg!(feature = "engineering-preview") { "com.digwriter.engineeringpreview" }
        else if cfg!(feature = "wave-preview") { "com.digwriter.wavepreview" } else { "com.digwriter.desk" };
    assert_eq!(after_install(&Ok(()), true, |p| p == id), Some(true));
    assert_eq!(after_install(&Ok(()), true, |_| false), Some(false));
}

fn emit(view: &WebView, event: Value) {
    let _ = view.evaluate_script(&format!("window.setupEvent({event})"));
}

fn run() -> Result<i32, Box<dyn std::error::Error>> {
    let args = env::args_os().skip(1).collect::<Vec<_>>();
    if let Some(code) = elevation::worker(&args) {
        return Ok(code);
    }
    let options = engine::options(args.iter().cloned());
    if !PREVIEW && options.direct {
        return Ok(engine::command_line(&options, args)
            .unwrap_or_else(|error| error.raw_os_error().unwrap_or(1)));
    }
    if SMOKE {
        // The independent engine fixture has no interactive installation path.
        return Ok(87);
    }
    let previous = if PREVIEW { None } else { engine::installed() };
    let local = dirs::data_local_dir().ok_or("无法定位本地应用目录")?;
    let personal = local.join(env!("APP_FOLDER"));
    let roots = destination::program_dirs();
    let default_dir = engine::default_dir(&options, previous.as_ref(), &roots, &personal);
    let desktop = options.desktop.unwrap_or_else(|| {
        previous
            .as_ref()
            .is_none_or(|p| destination::has_desktop_shortcut(p.scope))
    });
    let mut events = EventLoopBuilder::<Message>::with_user_event().build();
    let proxy = events.create_proxy();
    let window = WindowBuilder::new()
        .with_title(if PREVIEW {
            "DigWriter 安装预览"
        } else if cfg!(feature = "engineering-preview") {
            "安装 DigWriter 工程预览版"
        } else if cfg!(feature = "wave-preview") {
            "安装 DigWriter 波形试用版"
        } else {
            "安装 DigWriter"
        })
        .with_window_icon(Icon::from_resource(32512, None).ok())
        .with_decorations(false)
        .with_undecorated_shadow(false)
        .with_transparent(true)
        .with_resizable(false)
        .with_maximizable(false)
        .with_visible(false)
        .with_inner_size(LogicalSize::new(880, 626))
        .build(&events)?;
    surface::make_frameless(&window)?;
    if let Some(screen) = window.current_monitor() {
        let size = screen.size();
        let origin = screen.position();
        let w = window.outer_size();
        window.set_outer_position(PhysicalPosition::new(
            origin.x + (size.width.saturating_sub(w.width) / 2) as i32,
            origin.y + (size.height.saturating_sub(w.height) / 2) as i32,
        ));
    }
    let profile = engine::workspace()?.join("WebView2");
    let mut context = WebContext::new(Some(profile));
    let loaded = std::cell::Cell::new(false);
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_html(include_str!(concat!(env!("OUT_DIR"), "/wizard.html")))
        .with_transparent(true)
        .with_devtools(false)
        .with_browser_accelerator_keys(false)
        // NavigateToString exposes the embedded document as a data URL on
        // newer WebView2 runtimes. Reject further navigations, including drops.
        .with_navigation_handler(move |url| {
            if loaded.get() || !(url == "about:blank" || url.starts_with("data:text/html")) {
                return false;
            }
            loaded.set(true);
            true
        })
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_ipc_handler(move |request| {
            if let Ok(msg) = serde_json::from_str::<Value>(request.body()) {
                let _ = proxy.send_event(Message::Action(msg));
            }
        })
        .build(&window)?;
    let mut busy = false;
    let mut completed: Option<PathBuf> = None;
    let mut installing_driver = false;
    let proxy = events.create_proxy();
    let deadline = Instant::now() + Duration::from_secs(15);
    let mut ready = false;
    let exit = events.run_return(|event, _, flow| {
        *flow = if ready {
            ControlFlow::Wait
        } else if Instant::now() < deadline {
            ControlFlow::WaitUntil(deadline)
        } else {
            ControlFlow::ExitWithCode(1)
        };
        let close_code = if PREVIEW || completed.is_some() { 0 } else { 2 };
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } if !busy => {
                *flow = ControlFlow::ExitWithCode(close_code);
            }
            Event::UserEvent(Message::Action(mut arg)) => match arg["action"].as_str().unwrap_or("") {
                "ready" if !ready => {
                    ready = true;
                    emit(&view, json!({"type":"config", "path":default_dir, "desktop":desktop, "preview":PREVIEW,
                        "systemRoots":roots, "personalDir":personal, "admin":destination::is_admin(),
                        "installedPath": previous.as_ref().map(|p| &p.dir),
                        "perUser": previous.as_ref().is_some_and(|p| p.scope == destination::Scope::User),
                        "installed":previous.as_ref().map(|p| &p.version), "version":env!("APP_VERSION")}));
                    window.set_visible(true);
                    window.set_focus();
                }
                "outline" => surface::set_outline(&window, arg["outlines"].take()),
                "turn" => surface::allow_turn(&window),
                "drag" => { let _ = window.drag_window(); }
                "minimize" => window.set_minimized(true),
                "close" if !busy => *flow = ControlFlow::ExitWithCode(close_code),
                "browse" if !busy && completed.is_none() => {
                    let path = PathBuf::from(arg["path"].as_str().unwrap_or(""));
                    let start = path.ancestors().find(|p| p.is_dir()).unwrap_or(&local);
                    if let Some(mut dest) = FileDialog::new().set_parent(&window)
                        .set_title("选择 DigWriter 安装位置").set_directory(start).pick_folder()
                    {
                        if !dest.join(engine::APP).is_file() && !dest.file_name()
                            .is_some_and(|s| s.eq_ignore_ascii_case(env!("APP_FOLDER")))
                            && dest.read_dir().is_ok_and(|mut entries| entries.next().is_some()) {
                            dest.push(env!("APP_FOLDER"));
                        }
                        emit(&view, json!({"type":"path","path":dest}));
                    }
                }
                "install" if !PREVIEW && !busy && completed.is_none() => {
                    let path = arg["path"].as_str().unwrap_or("");
                    busy = true;
                    let dest = PathBuf::from(path);
                    let desktop = arg["desktop"] == true;
                    let reset = !SMOKE && arg["resetPrefs"] == true;
                    let local = local.clone();
                    let options = options.clone();
                    let owner = window.hwnd();
                    let proxy = proxy.clone();
                    thread::spawn(move || {
                        let result = engine::install(&dest, desktop, &options, owner, || {
                            let _ = proxy.send_event(Message::Started);
                        }, |n| {
                            let _ = proxy.send_event(Message::Progress(n));
                        });
                        let queued = after_install(&result, reset, |p| setup_preferences::schedule(&local, p).is_ok());
                        let _ = proxy.send_event(Message::Result(dest, result, queued));
                    });
                }
                "uninstall" if !PREVIEW && !busy && completed.is_none() => {
                    // The installed uninstaller owns its confirmation and cancellation UI.
                    if destination::app_running() {
                        emit(&view, json!({"type":"notice","message":destination::BUSY}));
                    } else if let Some(p) = &previous {
                        match elevation::uninstall(window.hwnd(), p) {
                            Ok(()) => *flow = ControlFlow::Exit,
                            Err(message) => emit(&view, json!({"type":"notice","message": message})),
                        }
                    }
                }
                "npcap" if !PREVIEW && !SMOKE && !busy && !installing_driver => {
                    if let Some(dir) = completed.clone() {
                        installing_driver = true;
                        let proxy = proxy.clone();
                        thread::spawn(move || {
                            // Use the same signed installer selection and native confirmation
                            // as the network panel. No driver action in silent/preview paths.
                            let code = Command::new(dir.join(engine::APP))
                                .current_dir(&dir).arg("--install-npcap")
                                .status().ok().and_then(|s| s.code()).unwrap_or(1);
                            let _ = proxy.send_event(Message::CaptureDriver(code));
                        });
                    }
                }
                "launch" if !PREVIEW && !busy => {
                    if let Some(dir) = &completed {
                        if Command::new(dir.join(engine::APP)).current_dir(dir).spawn().is_ok() {
                            *flow = ControlFlow::Exit;
                        } else {
                            emit(&view, json!({"type":"notice","message":"无法启动 DigWriter，请从开始菜单打开。"}));
                        }
                    }
                }
                _ => {}
            },
            Event::UserEvent(Message::Started) => emit(&view, json!({"type":"started"})),
            Event::UserEvent(Message::CaptureDriver(code)) => {
                installing_driver = false;
                emit(&view, json!({"type":"npcap","code":code}));
            }
            Event::UserEvent(Message::Progress(n)) => {
                emit(&view, json!({"type":"progress","percent":f64::from(n) / 10.0}));
            }
            Event::UserEvent(Message::Result(path, result, queued)) => {
                busy = false;
                match result {
                    Ok(()) => {
                        emit(&view, json!({"type":"done","path":path,"resetQueued":queued}));
                        completed = Some(path);
                    }
                    Err(message) => emit(&view, json!({"type":"error","message":message})),
                }
            }
            _ => {}
        }
    });
    if !ready {
        return Err("安装界面加载超时。".into());
    }
    Ok(exit)
}

fn main() {
    let code = run().unwrap_or_else(|error| {
        MessageDialog::new()
            .set_title("DigWriter 安装程序")
            .set_description(format!("无法启动安装程序。\n{error}"))
            .set_level(MessageLevel::Error)
            .show();
        1
    });
    std::process::exit(code);
}
