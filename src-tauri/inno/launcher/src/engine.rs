use std::{
    env,
    ffi::OsString,
    fs, io,
    path::{Path, PathBuf},
    process::{Command, ExitStatus},
    ptr, slice, thread,
    time::Duration,
};
use uuid::Uuid;
use windows_sys::Win32::System::LibraryLoader::{
    FindResourceW, LoadResource, LockResource, SizeofResource,
};
use winreg::{enums::*, RegKey};

pub const APP: &str = "dig-writer.exe";

// A restricted temp directory must not leave the WebView or the installer
// with an unwritable profile. Keep both in a user-owned location.
pub fn workspace() -> io::Result<PathBuf> {
    let mut dir = env::temp_dir().join("DigWriterSetup");
    if let Err(error) = fs::create_dir_all(&dir) {
        dir = dirs::data_local_dir()
            .ok_or(error)?
            .join("com.digwriter.desk")
            .join("setup");
        fs::create_dir_all(&dir)?;
    }
    Ok(dir)
}
pub struct Installation {
    pub version: String,
    pub dir: PathBuf,
    pub uninstaller: PathBuf,
}

pub fn installed() -> Option<Installation> {
    let base = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    let id = format!("{}_is1", env!("APP_ID"));
    for name in [id.as_str(), "DigWriter"] {
        for (hive, view) in [
            (HKEY_CURRENT_USER, KEY_WOW64_64KEY),
            (HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY),
            (HKEY_CURRENT_USER, KEY_WOW64_32KEY),
            (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY),
        ] {
            let Ok(key) = RegKey::predef(hive)
                .open_subkey_with_flags(format!(r"{base}\{name}"), KEY_READ | view)
            else {
                continue;
            };
            let Ok(cmd) = key.get_value::<String, _>("UninstallString") else {
                continue;
            };
            let uninstaller = PathBuf::from(cmd.trim().trim_matches('"'));
            let Some(dir) = uninstaller.parent() else {
                continue;
            };
            if uninstaller.is_file() && dir.join(APP).is_file() {
                return Some(Installation {
                    version: key
                        .get_value("DisplayVersion")
                        .unwrap_or_else(|_| "旧版".into()),
                    dir: dir.to_owned(),
                    uninstaller,
                });
            }
        }
    }
    None
}

pub fn validate(path: &str) -> Result<(), &'static str> {
    let bytes = path.as_bytes();
    if bytes.len() < 4
        || !bytes[0].is_ascii_alphabetic()
        || &bytes[1..3] != b":\\"
        || path[3..].contains(['<', '>', ':', '"', '|', '?', '*', '/'])
        || path.chars().any(char::is_control)
        || path[3..]
            .split('\\')
            .any(|s| s.is_empty() || s.ends_with(['.', ' ']))
    {
        return Err("请选择有效的本地安装目录。");
    }
    let dest = Path::new(path);
    if dest.is_file() || !Path::new(&path[..3]).is_dir() {
        return Err("找不到磁盘，或所选路径已被文件占用。");
    }
    // Inno owns resource subdirectories. Don't merge these into a folder
    // of unrelated files, which could then be removed on uninstall.
    if dest.exists() && !dest.join(APP).is_file() {
        let mut entries = dest
            .read_dir()
            .map_err(|_| "无法读取此目录，请更换安装位置。")?;
        if entries.next().is_some() {
            return Err("请选择空文件夹，或在路径末尾添加 \\DigWriter。");
        }
    }
    Ok(())
}

// Only the engine and its progress log are created in this private directory.
// Removing them individually also avoids following any unexpected subtrees.
struct Payload(PathBuf);
impl Drop for Payload {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0.join("progress.txt"));
        let _ = fs::remove_file(self.0.join("engine.exe"));
        let _ = fs::remove_dir(&self.0);
    }
}

impl Payload {
    fn extract() -> io::Result<Self> {
        let dir = workspace()?.join(Uuid::new_v4().to_string());
        fs::create_dir(&dir)?;
        let payload = Self(dir);
        // Resource 101 is the ISCC output embedded by build.rs. Windows keeps
        // this read-only mapping alive for the lifetime of the executable.
        let bytes = unsafe {
            let module = ptr::null_mut();
            let id = FindResourceW(module, 101 as _, 10 as _); // RT_RCDATA
            if id.is_null() {
                return Err(io::Error::last_os_error());
            }
            let size = SizeofResource(module, id) as usize;
            let data = LockResource(LoadResource(module, id));
            if data.is_null() || size == 0 {
                return Err(io::Error::last_os_error());
            }
            slice::from_raw_parts(data.cast::<u8>(), size)
        };
        fs::write(payload.0.join("engine.exe"), bytes)?;
        Ok(payload)
    }

    fn command(&self) -> Command {
        let mut command = Command::new(self.0.join("engine.exe"));
        if let Some(root) = self.0.parent() {
            command.env("TEMP", root).env("TMP", root);
        }
        command
    }
}

// Only explicit unattended installs and help bypass the card wizard. Options
// such as /DIR and /LOG on their own must not open a second installation UI.
#[derive(Default)]
pub struct Options {
    pub direct: bool,
    pub dir: Option<PathBuf>,
    pub desktop: Option<bool>,
    pub extra: Vec<OsString>,
}

pub fn options(args: impl Iterator<Item = OsString>) -> Options {
    let mut opts = Options::default();
    for arg in args {
        let text = arg.to_string_lossy();
        let (name, value) = text.split_once('=').unwrap_or((&text, ""));
        match name.to_ascii_uppercase().as_str() {
            "/SILENT" | "/VERYSILENT" | "/HELP" | "/?" if !text.contains('=') => {
                opts.direct = true;
            }
            "/DIR" => opts.dir = Some(PathBuf::from(value.trim_matches('"'))),
            "/DWDESKTOP" => {
                opts.desktop = match value {
                    "1" => Some(true),
                    "0" => Some(false),
                    _ => None,
                }
            }
            "/DWPROGRESS" => {}
            _ => opts.extra.push(arg),
        }
    }
    opts
}

pub fn command_line() -> io::Result<ExitStatus> {
    let payload = Payload::extract()?;
    payload.command().args(env::args_os().skip(1)).status()
}

fn sample(text: &str) -> Option<u16> {
    // Ignore the last line until the writer has flushed a complete record.
    text.rsplit_once('\n')?
        .0
        .lines()
        .next_back()?
        .trim()
        .parse::<u16>()
        .ok()
        .filter(|&n| n <= 999)
}

pub fn install(
    path: &Path,
    desktop: bool,
    extra: &[OsString],
    progress: impl Fn(u16),
) -> Result<(), String> {
    let payload = Payload::extract().map_err(|e| format!("无法解压安装程序：{e}"))?;
    let log = payload.0.join("progress.txt");
    let mut child = payload
        .command()
        .args(extra)
        .args(["/VERYSILENT", "/NORESTART", "/SP-", "/DWPROGRESS=1"])
        .arg(format!("/DIR={}", path.display()))
        .arg(if desktop {
            "/DWDESKTOP=1"
        } else {
            "/DWDESKTOP=0"
        })
        .spawn()
        .map_err(|e| format!("无法启动安装程序：{e}"))?;
    let mut last = 0;
    loop {
        let status = child
            .try_wait()
            .map_err(|e| format!("无法获取安装结果：{e}"))?;
        if let Some(n) = fs::read_to_string(&log).ok().and_then(|s| sample(&s)) {
            if n > last {
                progress(n);
                last = n;
            }
        }
        if let Some(exit) = status {
            return if exit.success() && path.join(APP).is_file() {
                Ok(())
            } else {
                Err(format!(
                    "安装未完成（代码 {}）。请检查目录权限、磁盘空间并关闭 DigWriter 后重试。",
                    exit.code().unwrap_or(-1)
                ))
            };
        }
        thread::sleep(Duration::from_millis(42));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interactive_options_stay_in_the_wizard() {
        let parse = |args: &[&str]| options(args.iter().map(OsString::from));
        let opts = parse(&[
            r"/dir=D:\中文 目录",
            "/LOG",
            "/DWDESKTOP=0",
            "/DWPROGRESS=0",
        ]);
        assert!(!opts.direct);
        assert_eq!(opts.dir, Some(PathBuf::from(r"D:\中文 目录")));
        assert_eq!(opts.desktop, Some(false));
        assert_eq!(opts.extra, [OsString::from("/LOG")]);
        for arg in ["/Silent", "/verysilent", "/HELP", "/?"] {
            assert!(parse(&["/LOG", arg]).direct);
        }
    }

    #[test]
    fn progress_records() {
        assert_eq!(sample("1\r\n236\r\n46"), Some(236));
        assert_eq!(sample("999\r\n"), Some(999));
        assert_eq!(sample("250"), None);
        assert_eq!(sample("1000\r\n"), None);
    }

    #[test]
    fn unsafe_destinations() {
        for path in [
            r"C:\",
            r"\\host\share",
            r"C:\..\app",
            r"C:\x\.",
            "D:relative",
            "C:\\bad\"name",
            r"C:\foo:bar",
            r"C:\file. ",
            "relative",
            "安装位置",
        ] {
            assert!(validate(path).is_err(), "{path}");
        }
        assert!(validate(
            &env::temp_dir()
                .join(Uuid::new_v4().to_string())
                .to_string_lossy()
        )
        .is_ok());
    }
}
