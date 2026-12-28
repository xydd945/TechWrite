//! Same-origin pop-outs share the main WebView2 environment and opener.
//! Only the main workbench can reserve, show or reposition a panel window.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, Wry,
};

#[derive(Default)]
pub struct Pending(Mutex<HashMap<String, Instant>>);

fn authorized(win: &WebviewWindow) -> Result<(), String> {
    if win.label() != "main" {
        return Err("请从主工作台管理窗口".into());
    }
    Ok(())
}
fn allowed(url: &Url) -> bool {
    url.path() == "/panel-window.html"
        && url.host_str().is_some_and(|host| {
            matches!(
                (url.scheme(), host),
                ("http" | "https", "tauri.localhost") | ("tauri", "localhost")
            )
        })
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
}
fn is_child(label: &str) -> bool {
    label
        .strip_prefix("panel-")
        .is_some_and(|id| id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()))
}
#[tauri::command]
pub async fn panel_window_reserve(
    window: WebviewWindow,
    immediate: Option<bool>,
) -> Result<String, String> {
    authorized(&window)?;
    let label = format!("panel-{}", uuid::Uuid::new_v4().simple());
    // Construct the target during the asynchronous reservation. Waiting for
    // WebView2 creation inside window.open would block the editor JS thread.
    #[cfg(windows)]
    if immediate != Some(true) {
        let app = window.app_handle().clone();
        let key = label.clone();
        let url = window
            .url()
            .map_err(|e| e.to_string())?
            .join(&format!("/panel-window.html?slot={key}"))
            .map_err(|e| e.to_string())?;
        if !allowed(&url) {
            return Err("窗口来源无效".into());
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        window
            .with_webview(move |view| {
                let builder = new_child(&app, &key).with_environment(view.environment());
                let opened = matches!(
                    build_child(&app, builder, url, key.clone()),
                    NewWindowResponse::Create { .. }
                );
                if tx.send(opened).is_err() && opened {
                    if let Some(unclaimed) = app.get_webview_window(&key) {
                        let _ = unclaimed.destroy();
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        if !rx.await.unwrap_or(false) {
            return Err("无法预备独立窗口".into());
        }
    }
    window
        .state::<Pending>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .insert(label.clone(), Instant::now());
    let app = window.app_handle().clone();
    let key = label.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(30)).await;
        let unused = app
            .state::<Pending>()
            .0
            .lock()
            .ok()
            .and_then(|mut pool| pool.remove(&key))
            .is_some();
        if unused {
            if let Some(child) = app.get_webview_window(&key) {
                let _ = child.destroy();
            }
        }
    });
    Ok(label)
}
pub fn open(app: &AppHandle, url: Url, features: NewWindowFeatures) -> NewWindowResponse<Wry> {
    if !allowed(&url) {
        return NewWindowResponse::Deny;
    }
    let label = url
        .query_pairs()
        .find(|(key, _)| key == "slot")
        .map(|(_, v)| v.into_owned())
        .unwrap_or_default();
    if !is_child(&label)
        || !app
            .state::<Pending>()
            .0
            .lock()
            .ok()
            .and_then(|mut waiting| waiting.remove(&label))
            .is_some_and(|at| at.elapsed() < Duration::from_secs(30))
    {
        return NewWindowResponse::Deny;
    }
    if let Some(window) = app.get_webview_window(&label) {
        return NewWindowResponse::Create { window };
    }
    let builder = new_child(app, &label).window_features(features);
    build_child(app, builder, url, label)
}
fn new_child<'a>(app: &'a AppHandle, label: &str) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    WebviewWindowBuilder::new(
        app,
        label.to_owned(),
        WebviewUrl::External("about:blank".parse().expect("blank URL")),
    )
}
fn build_child(
    app: &AppHandle,
    builder: WebviewWindowBuilder<'_, Wry, AppHandle>,
    target: Url,
    label: String,
) -> NewWindowResponse<Wry> {
    let builder = builder
        .title("DigWriter")
        .inner_size(860., 620.)
        .min_inner_size(290., 210.)
        .visible(false)
        .focused(false)
        .resizable(true)
        .decorations(true)
        .shadow(true)
        .background_color(tauri::window::Color(20, 29, 37, 255))
        .disable_drag_drop_handler()
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_navigation(move |url| url.as_str() == "about:blank" || *url == target);
    let icon = tauri::include_image!("./icons/window.png");
    let win = match builder.icon(icon).and_then(|b| b.build()) {
        Ok(w) => w,
        Err(e) => {
            crate::log_line(&format!("panel window creation failed {e}"));
            return NewWindowResponse::Deny;
        }
    };
    crate::configure_desktop_window(&win);
    let owner = app.clone();
    win.on_window_event(move |ev| {
        let kind = match ev {
            WindowEvent::CloseRequested { api, .. } => {
                if owner.get_webview_window("main").is_none() {
                    return;
                }
                api.prevent_close();
                "close"
            }
            WindowEvent::Destroyed => "destroyed",
            WindowEvent::ScaleFactorChanged { .. } => "scale",
            WindowEvent::Focused(false) => "blur",
            _ => return,
        };
        if let Some(parent) = owner.get_webview_window("main") {
            let _ = parent.eval(format!(
                "window.SF?.screens?.nativeEvent('{label}','{kind}')"
            ));
        }
    });
    NewWindowResponse::Create { window: win }
}
pub fn close_children(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if is_child(&label) {
            let _ = window.destroy();
        }
    }
}

#[derive(Deserialize, Serialize)]
pub struct Rect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}
fn target(parent: &WebviewWindow, label: &str) -> Result<WebviewWindow, String> {
    authorized(parent)?;
    if !is_child(label) {
        return Err("独立面板标识无效".into());
    }
    parent
        .get_webview_window(label)
        .ok_or_else(|| "独立窗口已关闭".to_owned())
}
fn metrics(w: &WebviewWindow) -> Result<serde_json::Value, tauri::Error> {
    let p = w.outer_position()?;
    let size = w.outer_size()?;
    let monitor = w.current_monitor()?;
    Ok(
        serde_json::json!({"x":p.x,"y":p.y,"width":size.width,"height":size.height,
        "scale":w.scale_factor()?,"maximized":w.is_maximized()?,"minimized":w.is_minimized()?,
        "monitor":monitor.as_ref().and_then(|m|m.name()),"visible":w.is_visible()?}),
    )
}
#[tauri::command]
pub async fn panel_desktop(window: WebviewWindow) -> Result<serde_json::Value, String> {
    authorized(&window)?;
    let displays = window.available_monitors().map_err(|e| e.to_string())?;
    let focused = window.primary_monitor().ok().flatten();
    let cursor = window.cursor_position().ok();
    let children = window
        .webview_windows()
        .iter()
        .filter(|(k, _)| is_child(k))
        .filter_map(|(k, w)| metrics(w).ok().map(|m| (k.clone(), m)))
        .collect::<HashMap<_, _>>();
    Ok(
        serde_json::json!({"screens":displays,"primary":focused.and_then(|m|m.name().cloned()),
        "main":metrics(&window).map_err(|e|e.to_string())?,"cursor":cursor,"children":children}),
    )
}
#[tauri::command]
pub async fn panel_window_action(
    window: WebviewWindow,
    label: String,
    action: String,
    title: Option<String>,
    bounds: Option<Rect>,
    pin: Option<bool>,
) -> Result<(), String> {
    let panel = target(&window, &label)?;
    let exec = || -> tauri::Result<()> {
        match action.as_str() {
            "show" | "move" => {
                if let Some(t) = title {
                    panel.set_title(&t)?;
                }
                if let Some(r) = bounds {
                    if panel.is_maximized()? {
                        panel.unmaximize()?;
                    }
                    if panel.is_minimized()? {
                        panel.unminimize()?;
                    }
                    panel.set_position(PhysicalPosition::new(r.x, r.y))?;
                    // Outer dimensions include the OS border and title bar.
                    let outer = panel.outer_size()?;
                    let inner = panel.inner_size()?;
                    let width = r
                        .width
                        .clamp(240, 65535)
                        .saturating_sub(outer.width.saturating_sub(inner.width));
                    let height = r
                        .height
                        .clamp(180, 65535)
                        .saturating_sub(outer.height.saturating_sub(inner.height));
                    panel.set_size(PhysicalSize::new(width.max(180), height.max(120)))?;
                }
                if let Some(value) = pin {
                    panel.set_always_on_top(value)?;
                }
                if action == "show" {
                    panel.show()?;
                }
            }
            "focus" => {
                panel.unminimize()?;
                panel.show()?;
                panel.set_focus()?;
            }
            "maximize" => if panel.is_maximized()? {panel.unmaximize()?} else {panel.maximize()?},
            "minimize" => panel.minimize()?,
            "pin" => panel.set_always_on_top(pin.unwrap_or(false))?,
            "close" => panel.close()?,
            "destroy" => panel.destroy()?,
            _ => {}
        }
        Ok(())
    };
    exec().map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn popouts_are_limited_to_the_exact_application_shell() {
        let p = |s| allowed(&Url::parse(s).unwrap());
        assert!(p("http://tauri.localhost/panel-window.html?slot=abc"));
        assert!(!p("https://example.org/panel-window.html?slot=abc"));
        assert!(!p("http://tauri.localhost/index.html"));
        assert!(!p("http://tauri.localhost:5050/panel-window.html"));
        assert!(!is_child("main"));
        assert!(!is_child("panel-test"));
    }
}
