#![windows_subsystem = "windows"]

mod engine;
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
        windows::{IconExtWindows, WindowBuilderExtWindows},
    },
    window::{Icon, WindowBuilder},
};
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows};

// Without an embedded engine this binary is a display-only desktop preview.
const PREVIEW: bool = option_env!("DIGWRITER_ENGINE").is_none();

enum Message {
    Action(Value),
    Progress(u16),
    Result(PathBuf, Result<(), String>),
}

fn emit(view: &WebView, event: Value) {
    let _ = view.evaluate_script(&format!("window.setupEvent({event})"));
}

fn run() -> Result<i32, Box<dyn std::error::Error>> {
    let options = engine::options(env::args_os().skip(1));
    if !PREVIEW && options.direct {
        return Ok(engine::command_line()?.code().unwrap_or(1));
    }
    let previous = if PREVIEW { None } else { engine::installed() };
    let local = dirs::data_local_dir().ok_or("无法定位本地应用目录")?;
    let default_dir = options
        .dir
        .or_else(|| previous.as_ref().map(|p| p.dir.clone()))
        .unwrap_or_else(|| local.join("DigWriter"));
    let desktop = options.desktop.unwrap_or_else(|| {
        previous.is_none() || dirs::desktop_dir().is_some_and(|p| p.join("DigWriter.lnk").is_file())
    });
    let mut events = EventLoopBuilder::<Message>::with_user_event().build();
    let proxy = events.create_proxy();
    let window = WindowBuilder::new()
        .with_title(if PREVIEW {
            "DigWriter 安装预览"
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
                            .is_some_and(|s| s.eq_ignore_ascii_case("DigWriter"))
                            && dest.read_dir().is_ok_and(|mut entries| entries.next().is_some()) {
                            dest.push("DigWriter");
                        }
                        emit(&view, json!({"type":"path","path":dest}));
                    }
                }
                "install" if !PREVIEW && !busy && completed.is_none() => {
                    let path = arg["path"].as_str().unwrap_or("");
                    if let Err(message) = engine::validate(path) {
                        emit(&view, json!({"type":"error", "message":message}));
                        return;
                    }
                    busy = true;
                    let dest = PathBuf::from(path);
                    let desktop = arg["desktop"] == true;
                    let extra = options.extra.clone();
                    let proxy = proxy.clone();
                    thread::spawn(move || {
                        let result = engine::install(&dest, desktop, &extra, |n| {
                            let _ = proxy.send_event(Message::Progress(n));
                        });
                        let _ = proxy.send_event(Message::Result(dest, result));
                    });
                }
                "uninstall" if !PREVIEW && !busy && completed.is_none() => {
                    // The installed uninstaller owns its confirmation and cancellation UI.
                    if let Some(p) = &previous {
                        if Command::new(&p.uninstaller).spawn().is_ok() {
                            *flow = ControlFlow::Exit;
                        } else {
                            emit(&view, json!({"type":"notice","message":"无法启动卸载程序，请从 Windows 应用设置卸载。"}));
                        }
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
            Event::UserEvent(Message::Progress(n)) => {
                emit(&view, json!({"type":"progress","percent":f64::from(n) / 10.0}));
            }
            Event::UserEvent(Message::Result(path, result)) => {
                busy = false;
                match result {
                    Ok(()) => {
                        emit(&view, json!({"type":"done","path":path}));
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
            .set_description(format!(
                "无法启动安装程序，请检查 WebView2 运行环境。\n{error}"
            ))
            .set_level(MessageLevel::Error)
            .show();
        1
    });
    std::process::exit(code);
}
