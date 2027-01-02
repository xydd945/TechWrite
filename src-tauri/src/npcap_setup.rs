//! User-initiated Npcap setup shared by the workbench and the setup card.
//! Accept no paths, command line switches, URLs or executable bytes from JS.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    mem::size_of,
    os::windows::{
        ffi::OsStrExt,
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{ERROR_CANCELLED, WAIT_OBJECT_0},
        Security::WinTrust::*,
        Storage::FileSystem::FILE_SHARE_READ,
        System::{
            Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
            SystemInformation::GetSystemDirectoryW,
            Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE},
        },
        UI::{
            Shell::{
                ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
            },
            WindowsAndMessaging::{
                MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONINFORMATION, MB_ICONWARNING, MB_OK,
                MB_YESNO, SW_SHOWNORMAL,
            },
        },
    },
};

const FILE: &str = "npcap-1.90.exe";
const SOURCE: &str = "https://npcap.com/dist/npcap-1.90.exe";
const LENGTH: usize = 1_325_256;
const EXPECTED: &str = "682b57e1c05ef375931975c9d6ded40888f4bfdf9f4b11571e654f962f1199b6";
static BUSY: AtomicBool = AtomicBool::new(false);
#[cfg(dw_npcap_oem)]
const BUNDLED: Option<&[u8]> = Some(include_bytes!(concat!(env!("OUT_DIR"), "/npcap-oem.exe")));
#[cfg(not(dw_npcap_oem))]
const BUNDLED: Option<&[u8]> = None;

fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(Some(0)).collect()
}

fn installed() -> bool {
    let mut path = [0u16; 1024];
    // SAFETY: size is in UTF-16 units, including room for the terminator.
    let n = unsafe { GetSystemDirectoryW(path.as_mut_ptr(), path.len() as u32) } as usize;
    n > 0
        && n < path.len()
        && PathBuf::from(String::from_utf16_lossy(&path[..n]))
            .join(r"Npcap\wpcap.dll")
            .is_file()
        && winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE)
            .open_subkey(r"SYSTEM\CurrentControlSet\Services\npcap")
            .is_ok()
}
fn cache() -> Option<PathBuf> {
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    local
        .is_absolute()
        .then(|| local.join(r"DigWriter-Components\Npcap").join(FILE))
}
fn approved(bytes: &[u8]) -> bool {
    bytes.len() == LENGTH && format!("{:x}", Sha256::digest(bytes)) == EXPECTED
}
fn from_cache(path: &Path) -> Option<Vec<u8>> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() != LENGTH as u64 {
        return None;
    }
    let mut bytes = Vec::with_capacity(LENGTH);
    File::open(path)
        .ok()?
        .take((LENGTH + 1) as u64)
        .read_to_end(&mut bytes)
        .ok()?;
    approved(&bytes).then_some(bytes)
}
fn origin() -> &'static str {
    if BUNDLED.is_some() {
        "oem"
    } else if cache().and_then(|p| from_cache(&p)).is_some() {
        "cache"
    } else {
        "online"
    }
}
pub fn status() -> Value {
    let present = installed();
    json!({"installed":present,"busy":BUSY.load(Ordering::Acquire),
        "source":if present{"system"}else{origin()},"version":if BUNDLED.is_some(){"OEM"}else{"1.90"}})
}

async fn fetch() -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(95))
        .build()
        .map_err(|e| e.to_string())?;
    let mut response = client
        .get(SOURCE)
        .send()
        .await
        .map_err(|e| format!("无法连接 Npcap 官网：{e}"))?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!("Npcap 官网返回 {}", response.status()));
    }
    let mut bytes = Vec::with_capacity(LENGTH);
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if chunk.len() > LENGTH - bytes.len() {
            return Err("Npcap 文件大小不匹配，已停止。".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if !approved(&bytes) {
        return Err("Npcap 安装程序校验失败，未运行。".into());
    }
    Ok(bytes)
}

fn signature(path: &Path, file: &File) -> Result<(), String> {
    let name = wide(path);
    let mut input = WINTRUST_FILE_INFO {
        cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: name.as_ptr(),
        hFile: file.as_raw_handle(),
        ..Default::default()
    };
    let mut trust = WINTRUST_DATA {
        cbStruct: size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 { pFile: &mut input },
        dwStateAction: WTD_STATEACTION_VERIFY,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // SAFETY: the path, file and trust descriptors remain valid through
    // both calls. Always release WinTrust's provider state, even on error.
    let result = unsafe {
        let code = WinVerifyTrust(
            ptr::null_mut(),
            &mut action,
            (&mut trust as *mut WINTRUST_DATA).cast(),
        );
        trust.dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrust(
            ptr::null_mut(),
            &mut action,
            (&mut trust as *mut WINTRUST_DATA).cast(),
        );
        code
    };
    if result == 0 {
        Ok(())
    } else {
        Err(format!(
            "Npcap 的 Windows 签名验证失败（0x{:08X}），未运行。",
            result as u32
        ))
    }
}

struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0.join("npcap-setup.exe"));
        let _ = fs::remove_dir(&self.0);
    }
}
fn stage<T>(bytes: &[u8], action: impl FnOnce(&Path) -> Result<T, String>) -> Result<T, String> {
    let dir = std::env::temp_dir().join(format!("DigWriter-Npcap-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let temp = Temp(dir);
    let path = temp.0.join("npcap-setup.exe");
    {
        let mut out = OpenOptions::new()
            .create_new(true)
            .write(true)
            .share_mode(0)
            .open(&path)
            .map_err(|e| e.to_string())?;
        out.write_all(bytes).map_err(|e| e.to_string())?;
    }
    // Recheck the exact file while denying writes and deletion through launch.
    let mut locked = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&path)
        .map_err(|e| e.to_string())?;
    let mut check = Vec::with_capacity(bytes.len());
    (&mut locked)
        .take(bytes.len() as u64 + 1)
        .read_to_end(&mut check)
        .map_err(|e| e.to_string())?;
    if check != bytes || !(approved(bytes) || BUNDLED == Some(bytes)) {
        return Err("安装文件与已验证版本不一致。".into());
    }
    signature(&path, &locked)?;
    action(&path)
}

// Run the original interactive installer. No silent switches and no change
// to the privilege level of the main IDE or any existing process.
fn launch(path: &Path) -> Result<u32, String> {
    let name = wide(path);
    let dir = wide(path.parent().ok_or("安装文件缺少目录")?);
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
        lpVerb: w!("open"),
        lpFile: name.as_ptr(),
        lpDirectory: dir.as_ptr(),
        nShow: SW_SHOWNORMAL,
        ..Default::default()
    };
    // SAFETY: all pointers are valid for the synchronous shell call and
    // the returned kernel handle is transferred exactly once.
    let process = unsafe {
        let init = CoInitializeEx(ptr::null(), COINIT_APARTMENTTHREADED as u32);
        let ok = ShellExecuteExW(&mut info);
        let error = std::io::Error::last_os_error();
        if init >= 0 {
            CoUninitialize();
        }
        if ok == 0 {
            if error.raw_os_error() == Some(ERROR_CANCELLED as i32) {
                return Ok(ERROR_CANCELLED);
            }
            return Err(format!("启动 Npcap 向导失败：{error}"));
        }
        if info.hProcess.is_null() {
            return Err("无法跟踪安装向导，请完成后刷新网卡。".into());
        }
        OwnedHandle::from_raw_handle(info.hProcess)
    };
    let mut code = 0;
    // SAFETY: the handle remains owned throughout this background wait.
    unsafe {
        if WaitForSingleObject(process.as_raw_handle(), INFINITE) != WAIT_OBJECT_0
            || GetExitCodeProcess(process.as_raw_handle(), &mut code) == 0
        {
            return Err("无法读取 Npcap 安装结果，请刷新后重试。".into());
        }
    }
    Ok(code)
}

struct Guard;
impl Drop for Guard {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::Release);
    }
}
fn ask(source: &str) -> bool {
    let msg = match source {
        "oem" => "将启动内置的 Npcap OEM 安装向导。",
        "cache" => "将启动本机缓存的 Npcap 1.90 官方安装向导。",
        _ => "将从 npcap.com 下载并校验 Npcap 1.90，再打开官方安装向导。",
    };
    let prompt=wide(format!("{msg}\n\nNpcap 是系统抓包驱动，需在官方向导中确认许可和系统授权。安装可能短暂影响网络连接。继续吗？"));
    // SAFETY: both strings are null terminated and live until the dialog closes.
    unsafe {
        MessageBoxW(
            ptr::null_mut(),
            prompt.as_ptr(),
            w!("DigWriter · Npcap"),
            MB_ICONINFORMATION | MB_YESNO | MB_DEFBUTTON2,
        ) == IDYES
    }
}
pub async fn install() -> Result<Value, String> {
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err("已有安装向导正在运行。".into());
    }
    let _guard = Guard;
    if installed() {
        return Ok(json!({"result":"installed"}));
    }
    // Keep the confirmed source and bytes together. A disappearing cache
    // must not turn a local install into an unexpected network download.
    let (confirmed, local) = tauri::async_runtime::spawn_blocking(|| {
        let bytes = BUNDLED
            .map(|v| v.to_vec())
            .or_else(|| cache().and_then(|p| from_cache(&p)));
        let source = if BUNDLED.is_some() {
            "oem"
        } else if bytes.is_some() {
            "cache"
        } else {
            "online"
        };
        (ask(source), bytes)
    })
    .await
    .map_err(|e| e.to_string())?;
    if !confirmed {
        return Ok(json!({"result":"cancelled"}));
    }
    let bytes = match local {
        Some(bytes) => bytes,
        None => fetch().await?,
    };
    let code = tauri::async_runtime::spawn_blocking(move || stage(&bytes, launch))
        .await
        .map_err(|e| e.to_string())??;
    match code {
        3010 | 1641 => Ok(json!({"result":"restart"})),
        1 | ERROR_CANCELLED => Ok(json!({"result":"cancelled"})),
        0 | 2 if installed() => Ok(json!({"result":"installed"})),
        350 => Err("Npcap 需要先重启系统，再重新安装。".into()),
        1618 => Err("Windows 正在安装其他程序，请稍后重试。".into()),
        1633 => Err("此版本 Npcap 不支持当前系统。".into()),
        0 => Err("向导已关闭，暂未检测到 Npcap。请检查安装结果或重启系统。".into()),
        _ => Err(format!("Npcap 安装未完成，退出码 {code}。")),
    }
}
pub fn run_from_wizard() -> i32 {
    match tauri::async_runtime::block_on(install()) {
        Ok(v) => match v["result"].as_str() {
            Some("installed") => 0,
            Some("restart") => 3010,
            _ => 2,
        },
        Err(e) => {
            let msg = wide(e);
            // SAFETY: fixed title and a null-terminated message on this stack.
            unsafe {
                MessageBoxW(
                    ptr::null_mut(),
                    msg.as_ptr(),
                    w!("DigWriter · Npcap"),
                    MB_OK | MB_ICONWARNING,
                );
            }
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changed_package_never_runs() {
        let data = vec![0u8; LENGTH];
        assert!(!approved(&data));
        assert!(stage(&data, |_| -> Result<(), String> {
            panic!("untrusted executable reached launch")
        })
        .is_err());
    }
    #[test]
    #[ignore = "requires an official signed installer for an offline verification"]
    fn official_package_signature_without_launch() {
        let path = std::env::var_os("DW_TEST_NPCAP_PACKAGE").expect("fixture");
        let bytes = from_cache(Path::new(&path)).expect("known vendor file");
        assert!(stage(&bytes, |_| Ok(())).is_ok());
    }
    #[test]
    #[ignore = "requests the fixed, signed installer from the upstream vendor"]
    fn download_and_verify_without_launch() {
        let bytes = tauri::async_runtime::block_on(fetch()).unwrap();
        stage(&bytes, |_| Ok(())).unwrap();
    }
}
