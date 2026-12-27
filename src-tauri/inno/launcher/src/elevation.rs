//! Keep the card UI and the app it launches at the original integrity level.
//! Only the original package (never an extracted exe or a registry command)
//! is offered to Windows for elevation. The worker accepts a closed protocol.
use crate::{
    destination::{self, Scope},
    engine,
};
use std::{
    env,
    ffi::{OsStr, OsString},
    io,
    mem::size_of,
    os::windows::{
        ffi::OsStrExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr,
};
use uuid::Uuid;
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{ERROR_CANCELLED, WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::{
            Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
            Threading::{GetExitCodeProcess, WaitForSingleObject},
        },
        UI::{
            Shell::{
                ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS,
                SHELLEXECUTEINFOW,
            },
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    },
};

const WORKER: &str = "/DW-PROTECTED";
const INVALID_REQUEST: i32 = 87;
const RECHECK_FAILED: i32 = 1001;

fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain([0]).collect()
}

fn shell(
    owner: isize,
    exe: &Path,
    working_dir: &Path,
    admin_args: Option<&str>,
) -> io::Result<OwnedHandle> {
    let file = wide(exe.as_os_str());
    let directory = wide(working_dir.as_os_str());
    let args = admin_args.map(|s| wide(OsStr::new(s)));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        hwnd: owner as _,
        lpVerb: if args.is_some() {
            w!("runas")
        } else {
            w!("open")
        },
        lpFile: file.as_ptr(),
        lpParameters: args.as_ref().map_or(ptr::null(), |v| v.as_ptr()),
        lpDirectory: directory.as_ptr(),
        nShow: SW_SHOWNORMAL,
        ..Default::default()
    };
    // All pointers are live through the synchronous shell call. A successful
    // process handle is transferred exactly once and closed by OwnedHandle.
    unsafe {
        let init = CoInitializeEx(ptr::null(), COINIT_APARTMENTTHREADED as u32);
        let result = if ShellExecuteExW(&mut info) == 0 {
            Err(io::Error::last_os_error())
        } else if info.hProcess.is_null() {
            Err(io::Error::other("Windows 未返回安装进程。"))
        } else {
            Ok(OwnedHandle::from_raw_handle(info.hProcess))
        };
        if init >= 0 {
            CoUninitialize();
        }
        result
    }
}

pub fn uninstall(owner: isize, old: &engine::Installation) -> Result<(), String> {
    // Inno marks an uninstaller that needs elevation in its manifest.
    // "open" lets Windows handle this without elevating arbitrary HKCU paths.
    shell(owner, &old.uninstaller, &old.dir, None)
        .map(drop)
        .map_err(shell_error)
}

fn shell_error(e: io::Error) -> String {
    if e.raw_os_error() == Some(ERROR_CANCELLED as i32) {
        "已取消 Windows 授权，安装位置和选项已保留。".into()
    } else {
        format!("Windows 无法启动安装或卸载程序。{e}")
    }
}

fn arguments(id: Uuid, scope: Scope, desktop: bool, dir: &Path) -> String {
    // destination::plan has excluded quotes, controls and trailing slashes.
    format!(
        r#"{WORKER} {id} {} {} "{}""#,
        scope.argument(),
        u8::from(desktop),
        dir.display()
    )
}

pub fn launch(
    owner: isize,
    root: &Path,
    dir: &Path,
    scope: Scope,
    desktop: bool,
    started: impl FnOnce(),
    progress: impl Fn(u16),
) -> Result<i32, String> {
    let id = Uuid::new_v4();
    let file = env::current_exe().map_err(shell_error)?;
    let process = shell(
        owner,
        &file,
        root,
        Some(&arguments(id, scope, desktop, dir)),
    )
    .map_err(shell_error)?;
    started();
    let log = engine::staging(root, id).join("progress.txt");
    let mut last = 0;
    loop {
        // The elevated child writes to an administrator-owned location.
        // The wizard can only read its progress, and cannot direct its writes.
        match unsafe { WaitForSingleObject(process.as_raw_handle(), 42) } {
            WAIT_OBJECT_0 => break,
            WAIT_TIMEOUT => engine::report(&log, &mut last, &progress),
            _ => return Err("无法等待授权进程结束，请检查安装结果。".into()),
        }
    }
    let mut code = 0;
    if unsafe { GetExitCodeProcess(process.as_raw_handle(), &mut code) } == 0 {
        return Err("无法读取授权安装的结果。".into());
    }
    if code == RECHECK_FAILED as u32 {
        return Err(
            "授权后无法确认原安装或写入权限。请使用原账户授权，并关闭 DigWriter 后重试。".into(),
        );
    }
    Ok(code as i32)
}

fn parse(args: &[OsString]) -> Option<(Uuid, Scope, bool, PathBuf)> {
    let [verb, id, mode, desktop, dir] = args else {
        return None;
    };
    if verb != WORKER {
        return None;
    }
    let id = Uuid::parse_str(id.to_str()?).ok()?;
    let scope = match mode.to_str()? {
        "/CURRENTUSER" => Scope::User,
        "/ALLUSERS" => Scope::Machine,
        _ => return None,
    };
    let desktop = match desktop.to_str()? {
        "1" => true,
        "0" => false,
        _ => return None,
    };
    Some((id, scope, desktop, PathBuf::from(dir)))
}

pub fn worker(args: &[OsString]) -> Option<i32> {
    if args.first()? != WORKER {
        return None;
    }
    let Some((id, scope, desktop, dir)) = parse(args) else {
        return Some(INVALID_REQUEST);
    };
    if crate::PREVIEW || crate::SMOKE || !destination::is_admin() {
        return Some(INVALID_REQUEST);
    }
    // A different account selected in UAC must not create a second user
    // registration for a protected installation owned by the first account.
    let old = engine::installed();
    let Ok(plan) = destination::plan(
        &dir,
        old.as_ref(),
        &destination::program_dirs(),
        Some(scope),
    ) else {
        return Some(RECHECK_FAILED);
    };
    let Some(root) = &plan.system_root else {
        return Some(INVALID_REQUEST);
    };
    if destination::preflight(&dir, &plan, true, destination::app_running()).is_err() {
        return Some(RECHECK_FAILED);
    }
    let stage = engine::staging(root, id);
    Some(engine::run_engine(&dir, desktop, scope, &[], Some(stage), || {}, |_| {}).unwrap_or(1))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{os::windows::ffi::OsStringExt, slice};
    use windows_sys::Win32::{
        Foundation::LocalFree, Globalization::lstrlenW, UI::Shell::CommandLineToArgvW,
    };

    fn windows_arguments(params: &str) -> Vec<OsString> {
        let raw = wide(OsStr::new(&format!(
            r#""C:\Test Package\setup.exe" {params}"#
        )));
        let mut len = 0;
        unsafe {
            let argv = CommandLineToArgvW(raw.as_ptr(), &mut len);
            assert!(!argv.is_null());
            let args = slice::from_raw_parts(argv, len as usize)
                .iter()
                .skip(1)
                .map(|&s| OsString::from_wide(slice::from_raw_parts(s, lstrlenW(s) as usize)))
                .collect();
            LocalFree(argv.cast());
            args
        }
    }

    #[test]
    fn only_an_explicit_closed_request_crosses_uac() {
        let id = Uuid::new_v4();
        let dir = PathBuf::from(r"C:\Program Files (x86)\工程 设计\DigWriter");
        for scope in [Scope::User, Scope::Machine] {
            for desktop in [true, false] {
                let params = arguments(id, scope, desktop, &dir);
                let mut args = windows_arguments(&params);
                assert_eq!(parse(&args), Some((id, scope, desktop, dir.clone())));
                args.push("/LOG=unrelated.txt".into());
                assert!(parse(&args).is_none());
                assert_eq!(worker(&args), Some(INVALID_REQUEST));
            }
        }
        assert_eq!(worker(&[WORKER.into()]), Some(INVALID_REQUEST));
        assert_eq!(worker(&["/SILENT".into()]), None);
        assert!(shell_error(io::Error::from_raw_os_error(ERROR_CANCELLED as i32)).contains("取消"));
    }
}
