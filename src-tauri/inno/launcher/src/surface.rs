use serde_json::Value;
use std::{io, ptr};
use tao::{platform::windows::WindowExtWindows, window::Window};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
    Graphics::Gdi::{
        CreatePolyPolygonRgn, CreateRoundRectRgn, DeleteObject, SetWindowRgn, HRGN, WINDING,
    },
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::*,
    },
};

const FRAME: u32 = WS_CAPTION | WS_THICKFRAME;
const EDGES: u32 = WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_DLGMODALFRAME | WS_EX_STATICEDGE;

fn frameless(index: i32, style: u32) -> u32 {
    match index {
        GWL_STYLE => (style & !FRAME) | WS_POPUP,
        GWL_EXSTYLE => style & !EDGES,
        _ => style,
    }
}

// Tao sets WS_CAPTION and WS_EX_WINDOWEDGE again when showing a window,
// even with decorations disabled. Filter those writes before Windows paints.
unsafe extern "system" fn keep_frameless(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    if msg == WM_NCDESTROY {
        RemoveWindowSubclass(hwnd, Some(keep_frameless), id);
    }
    let result = DefSubclassProc(hwnd, msg, w, l);
    if msg == WM_STYLECHANGING && l != 0 {
        // Windows supplies a writable STYLESTRUCT for this message.
        let change = &mut *(l as *mut STYLESTRUCT);
        change.styleNew = frameless(w as i32, change.styleNew);
    }
    result
}

pub fn make_frameless(window: &Window) -> io::Result<()> {
    let hwnd = window.hwnd() as _;
    unsafe {
        if SetWindowSubclass(hwnd, Some(keep_frameless), 1, 0) == 0 {
            return Err(io::Error::last_os_error());
        }
        for index in [GWL_STYLE, GWL_EXSTYLE] {
            let style = GetWindowLongW(hwnd, index) as u32;
            SetWindowLongW(hwnd, index, frameless(index, style) as i32);
        }
        if SetWindowPos(
            hwnd,
            ptr::null_mut(),
            0,
            0,
            0,
            0,
            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

// Never clear the region, even if allocation fails. A null region exposes
// the whole host. Windows owns the region only on a successful transfer.
fn apply_region(window: &Window, region: HRGN) {
    unsafe {
        if !region.is_null() && SetWindowRgn(window.hwnd() as _, region, 1) == 0 {
            DeleteObject(region);
        }
    }
}

pub fn allow_turn(window: &Window) {
    // The card swings to the left, then tucks down on exit. Reserve its
    // swept area once per turn so the compositor can animate independently.
    let size = window.inner_size();
    let dpi = window.scale_factor();
    let px = |v: i32| (f64::from(v) * dpi).round() as i32;
    let region = unsafe {
        CreateRoundRectRgn(
            px(32),
            px(40),
            size.width as i32 / 2 + px(292),
            size.height as i32 - px(8),
            px(96),
            px(96),
        )
    };
    apply_region(window, region);
}

pub fn set_outline(window: &Window, outlines: Value) {
    // All three outlines wind clockwise, so overlaps stay filled.
    let Ok(paths) = serde_json::from_value::<[Vec<[i32; 2]>; 3]>(outlines) else {
        return;
    };
    if paths.iter().any(|p| !(4..=128).contains(&p.len())) {
        return;
    }
    let counts = paths.each_ref().map(|p| p.len() as i32);
    let points: Vec<_> = paths
        .into_iter()
        .flatten()
        .map(|[x, y]| POINT { x, y })
        .collect();
    let region = unsafe {
        CreatePolyPolygonRgn(
            points.as_ptr(),
            counts.as_ptr(),
            counts.len() as i32,
            WINDING,
        )
    };
    apply_region(window, region);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tao::{
        dpi::LogicalSize, event_loop::EventLoopBuilder,
        platform::windows::EventLoopBuilderExtWindows, window::WindowBuilder,
    };
    use windows_sys::Win32::Graphics::Gdi::{CreateRectRgn, GetWindowRgn, PtInRegion};

    #[test]
    fn turns_keep_the_native_frame_outside_the_window() {
        let events = EventLoopBuilder::<()>::new().with_any_thread(true).build();
        let window = WindowBuilder::new()
            .with_visible(false)
            .with_decorations(false)
            .with_resizable(false)
            .with_inner_size(LogicalSize::new(880, 626))
            .build(&events)
            .unwrap();
        make_frameless(&window).unwrap();
        let hwnd = window.hwnd() as _;
        let dpi = window.scale_factor();
        let px = |v: i32| (f64::from(v) * dpi).round() as i32;
        unsafe {
            // Reproduce the style writes made on show without opening a visible window.
            SetWindowLongW(
                hwnd,
                GWL_STYLE,
                (WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX) as i32,
            );
            SetWindowLongW(
                hwnd,
                GWL_EXSTYLE,
                (WS_EX_WINDOWEDGE | WS_EX_APPWINDOW) as i32,
            );
            let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            assert_eq!(
                style & (FRAME | WS_POPUP | WS_MINIMIZEBOX),
                WS_POPUP | WS_MINIMIZEBOX
            );
            assert_eq!(ex & (EDGES | WS_EX_APPWINDOW), WS_EX_APPWINDOW);

            allow_turn(&window);
            let rgn = CreateRectRgn(0, 0, 0, 0);
            assert!(GetWindowRgn(hwnd, rgn) > 1);
            let contains = |x, y| PtInRegion(rgn, px(x), px(y)) != 0;
            assert!(contains(80, 315) && contains(440, 72) && contains(440, 563));
            assert!(!contains(440, 18) && !contains(3, 315) && !contains(877, 315));
            // Path, progress and completion share one HWND. Exercise the
            // actual resting-mask path as well as the wider turning mask.
            let card = |left, top, right, bottom| {
                [
                    [px(left + 24), px(top)],
                    [px(right - 24), px(top)],
                    [px(right), px(top + 24)],
                    [px(right), px(bottom - 24)],
                    [px(right - 24), px(bottom)],
                    [px(left + 24), px(bottom)],
                    [px(left), px(bottom - 24)],
                    [px(left), px(top + 24)],
                ]
            };
            let mut cards = [
                card(180, 106, 700, 566),
                card(192, 88, 688, 539),
                card(210, 68, 670, 516),
            ];
            for _ in 0..3 {
                cards.rotate_left(1);
                set_outline(&window, serde_json::to_value(cards).unwrap());
                SetWindowLongW(hwnd, GWL_STYLE, (WS_POPUP | WS_SYSMENU | FRAME) as i32);
                SetWindowLongW(hwnd, GWL_EXSTYLE, (WS_EX_APPWINDOW | EDGES) as i32);
                assert_eq!((GetWindowLongW(hwnd, GWL_STYLE) as u32) & FRAME, 0);
                assert_eq!((GetWindowLongW(hwnd, GWL_EXSTYLE) as u32) & EDGES, 0);
                assert!(GetWindowRgn(hwnd, rgn) > 1);
                assert!(contains(440, 72) && contains(440, 315) && contains(440, 563));
                assert!(!contains(80, 315) && !contains(181, 106) && !contains(701, 240));
                // A malformed update must not remove the existing mask.
                set_outline(&window, Value::Null);
                assert!(GetWindowRgn(hwnd, rgn) > 1);
                assert!(!contains(80, 315) && contains(440, 72));
                allow_turn(&window);
                assert!(GetWindowRgn(hwnd, rgn) > 1);
                assert!(contains(80, 315) && !contains(3, 315));
            }
            DeleteObject(rgn);
        }
    }
}
