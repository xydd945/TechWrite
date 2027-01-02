use crate::{
    destination::{self, Scope},
    elevation, SMOKE,
};
use std::{
    env,
    ffi::OsString,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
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
    if fs::create_dir_all(&dir).is_err() || !destination::writable_dir(&dir) {
        let error = io::Error::new(io::ErrorKind::PermissionDenied, "无法写入临时目录。");
        dir = dirs::data_local_dir()
            .ok_or(error)?
            .join("com.digwriter.desk")
            .join("setup");
        fs::create_dir_all(&dir)?;
        if !destination::writable_dir(&dir) {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "无法写入安装缓存目录。",
            ));
        }
    }
    Ok(dir)
}
#[derive(Clone, Debug)]
pub struct Installation {
    pub scope: Scope,
    pub version: String,
    pub dir: PathBuf,
    pub uninstaller: PathBuf,
}

pub fn installed() -> Option<Installation> {
    if SMOKE {
        return None;
    }
    let base = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    let id = format!("{}_is1", env!("APP_ID"));
    let legacy = (!cfg!(any(feature = "wave-preview", feature = "engineering-preview"))).then_some("DigWriter");
    for name in std::iter::once(id.as_str()).chain(legacy) {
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
            let Some(file) = uninstaller.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let file = file.to_ascii_lowercase();
            let expected = if name == "DigWriter" {
                file == "uninstall.exe"
            } else {
                file.len() == 12
                    && file.starts_with("unins")
                    && file.ends_with(".exe")
                    && file.as_bytes()[5..8].iter().all(u8::is_ascii_digit)
            };
            if expected
                && uninstaller.is_absolute()
                && uninstaller.is_file()
                && dir.join(APP).is_file()
            {
                return Some(Installation {
                    scope: if hive == HKEY_CURRENT_USER {
                        Scope::User
                    } else {
                        Scope::Machine
                    },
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

pub fn staging(root: &Path, id: Uuid) -> PathBuf {
    root.join(format!("DigWriter-Setup-{id}"))
}

// Only the engine and its progress log are created in this private directory.
// Removing them individually also avoids following any unexpected subtrees.
struct Payload(PathBuf, bool);
impl Drop for Payload {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0.join("progress.txt"));
        let _ = fs::remove_file(self.0.join("engine.exe"));
        let _ = fs::remove_dir(&self.0);
    }
}

impl Payload {
    fn extract(protected: Option<PathBuf>) -> io::Result<Self> {
        let elevated = destination::is_admin() && !SMOKE;
        // Never run a privileged engine out of a normal user's TEMP folder.
        let dir = match protected {
            Some(dir) => dir,
            None if elevated => staging(
                destination::program_dirs()
                    .first()
                    .ok_or_else(|| io::Error::other("无法定位程序文件目录。"))?,
                Uuid::new_v4(),
            ),
            None => workspace()?.join(Uuid::new_v4().to_string()),
        };
        fs::create_dir(&dir)?;
        let payload = Self(dir, elevated);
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
        fs::File::create_new(payload.0.join("engine.exe"))?.write_all(bytes)?;
        Ok(payload)
    }

    fn command(&self) -> Command {
        let mut command = Command::new(self.0.join("engine.exe"));
        command.current_dir(&self.0);
        if !self.1 {
            if let Some(root) = self.0.parent() {
                command.env("TEMP", root).env("TMP", root);
            }
        }
        command
    }
}

// Only explicit unattended installs and help bypass the card wizard. Options
// such as /DIR and /LOG on their own must not open a second installation UI.
#[derive(Clone, Default)]
pub struct Options {
    pub direct: bool,
    pub help: bool,
    pub scope: Option<Scope>,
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
                opts.help |= name.eq_ignore_ascii_case("/HELP") || name == "/?";
            }
            "/ALLUSERS" if !text.contains('=') => opts.scope = Some(Scope::Machine),
            "/CURRENTUSER" if !text.contains('=') => opts.scope = Some(Scope::User),
            "/DIR" => {
                opts.dir = Some(PathBuf::from(
                    value.trim_matches('"').trim_end_matches('\\'),
                ))
            }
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

pub fn default_dir(
    opts: &Options,
    previous: Option<&Installation>,
    roots: &[PathBuf],
    personal: &Path,
) -> PathBuf {
    if let Some(dir) = &opts.dir {
        return dir.clone();
    }
    if let Some(old) = previous {
        return old.dir.clone();
    }
    if opts.scope == Some(Scope::Machine) {
        if let Some(root) = roots.first() {
            return root.join(env!("APP_FOLDER"));
        }
    }
    personal.to_owned()
}

fn check_unattended(
    dir: &Path,
    plan: &destination::Plan,
    admin: bool,
    running: bool,
) -> Result<(), i32> {
    if (!admin || SMOKE) && plan.system_root.is_some() {
        return Err(5);
    }
    if running {
        return Err(32);
    }
    destination::preflight(dir, plan, admin, false).map_err(|_| 5)
}

pub fn command_line(opts: &Options, mut args: Vec<OsString>) -> io::Result<i32> {
    if opts.help {
        args = vec!["/HELP".into()];
    } else {
        // Do not open UAC from an unattended deployment. An administrator
        // deployment should start this same package from an elevated process.
        #[cfg(digwriter_smoke)]
        {
            // A smoke package must never accept a production destination.
            let profile = Path::new(env!("DIGWRITER_ENGINE")).parent().unwrap();
            if opts.dir.as_deref() != Some(profile.join("测试 installation").as_path())
                || !profile.join(".bench-owner").is_file()
            {
                return Ok(87);
            }
        }
        let roots = destination::program_dirs();
        let previous = installed();
        let personal = dirs::data_local_dir()
            .ok_or_else(|| io::Error::other("无法定位本地应用目录"))?
            .join(env!("APP_FOLDER"));
        let dir = default_dir(opts, previous.as_ref(), &roots, &personal);
        let Ok(plan) = destination::plan(&dir, previous.as_ref(), &roots, opts.scope) else {
            return Ok(87);
        };
        let admin = destination::is_admin();
        if let Err(code) =
            check_unattended(&dir, &plan, admin, !SMOKE && destination::app_running())
        {
            return Ok(code);
        }
        args.retain(|arg| {
            let name = arg
                .to_string_lossy()
                .split('=')
                .next()
                .unwrap_or("")
                .to_ascii_uppercase();
            !matches!(
                name.as_str(),
                "/DIR" | "/CURRENTUSER" | "/ALLUSERS" | "/DWPROGRESS"
            )
        });
        args.push(plan.scope.argument().into());
        args.push(format!("/DIR={}", dir.display()).into());
    }
    let payload = Payload::extract(None)?;
    Ok(payload.command().args(args).status()?.code().unwrap_or(1))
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

pub fn report(log: &Path, last: &mut u16, progress: &impl Fn(u16)) {
    if let Some(n) = fs::read_to_string(log).ok().and_then(|s| sample(&s)) {
        if n > *last {
            progress(n);
            *last = n;
        }
    }
}

pub fn run_engine(
    path: &Path,
    desktop: bool,
    scope: Scope,
    extra: &[OsString],
    protected_stage: Option<PathBuf>,
    started: impl FnOnce(),
    progress: impl Fn(u16),
) -> Result<i32, String> {
    let payload =
        Payload::extract(protected_stage).map_err(|e| format!("无法解压安装程序。{e}"))?;
    let log = payload.0.join("progress.txt");
    let mut child = payload
        .command()
        .args(extra)
        .arg(scope.argument())
        .args(["/VERYSILENT", "/NORESTART", "/SP-", "/DWPROGRESS=1"])
        .arg(format!("/DIR={}", path.display()))
        .arg(if desktop {
            "/DWDESKTOP=1"
        } else {
            "/DWDESKTOP=0"
        })
        .spawn()
        .map_err(|e| format!("无法启动安装程序。{e}"))?;
    started();
    let mut last = 0;
    loop {
        let status = child
            .try_wait()
            .map_err(|e| format!("无法获取安装结果。{e}"))?;
        report(&log, &mut last, &progress);
        if let Some(exit) = status {
            return Ok(exit.code().unwrap_or(1));
        }
        thread::sleep(Duration::from_millis(42));
    }
}

pub fn install(
    path: &Path,
    desktop: bool,
    opts: &Options,
    owner: isize,
    started: impl FnOnce(),
    progress: impl Fn(u16),
) -> Result<(), String> {
    let roots = destination::program_dirs();
    let old = installed();
    let plan = destination::plan(path, old.as_ref(), &roots, opts.scope)?;
    let admin = destination::is_admin();
    destination::preflight(path, &plan, admin, !SMOKE && destination::app_running())?;
    let exit = if let Some(root) = plan.system_root.as_deref().filter(|_| !admin) {
        // Do not pass arbitrary command-line switches through an elevation
        // boundary. /LOG is already enabled by the embedded package.
        if SMOKE || opts.extra.iter().any(|s| !s.eq_ignore_ascii_case("/LOG")) {
            return Err("带自定义参数安装到系统目录时，请从管理员终端启动安装包。".into());
        }
        elevation::launch(owner, root, path, plan.scope, desktop, started, progress)?
    } else {
        run_engine(
            path,
            desktop,
            plan.scope,
            &opts.extra,
            None,
            started,
            progress,
        )?
    };
    if exit == 0 && path.join(APP).is_file() {
        Ok(())
    } else {
        Err(format!(
            "安装未完成（代码 {exit}）。请检查目录权限、磁盘空间并关闭 DigWriter 后重试。"
        ))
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
    fn silent_setup_never_requests_consent_or_skips_the_previous_install() {
        let roots = [
            PathBuf::from(r"C:\Program Files"),
            PathBuf::from(r"C:\Program Files (x86)"),
        ];
        let personal = Path::new(r"C:\Users\Example\AppData\Local\DigWriter");
        let opts = options(["/verysilent", "/ALLUSERS"].into_iter().map(OsString::from));
        assert!(opts.direct && !opts.help);
        assert_eq!(
            default_dir(&opts, None, &roots, personal),
            roots[0].join(env!("APP_FOLDER"))
        );
        let old = Installation {
            scope: Scope::User,
            version: "3.0.0".into(),
            dir: roots[1].join("DigWriter"),
            uninstaller: roots[1].join(r"DigWriter\unins000.exe"),
        };
        let opts = options(["/silent"].into_iter().map(OsString::from));
        assert_eq!(default_dir(&opts, Some(&old), &roots, personal), old.dir);
        assert_eq!(default_dir(&opts, None, &roots, personal), personal);
        for prev in [None, Some(&old)] {
            let p = destination::plan(&old.dir, prev, &roots, opts.scope).unwrap();
            assert_eq!(check_unattended(&old.dir, &p, false, false), Err(5));
        }
        let opts = options(
            [r"/dir=D:\Apps\DigWriter\", "/CurrentUser"]
                .into_iter()
                .map(OsString::from),
        );
        let preferred = default_dir(&opts, None, &roots, personal);
        assert_eq!(preferred, Path::new(r"D:\Apps\DigWriter"));
        let p = destination::plan(&preferred, None, &roots, opts.scope).unwrap();
        assert_eq!(check_unattended(&preferred, &p, false, true), Err(32));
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
            assert!(destination::check(Path::new(path), true).is_err(), "{path}");
        }
        destination::check(
            &env::current_dir().unwrap().join(Uuid::new_v4().to_string()),
            true,
        )
        .unwrap();
    }
}
