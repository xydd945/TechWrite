//! Plan the installation before the wizard turns the first card. The registry
//! determines upgrade identity. Directory ACLs determine what the process can do.
use crate::engine::{Installation, APP};
use std::{
    ffi::OsString,
    fs, io,
    os::windows::{
        ffi::OsStringExt,
        fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    ptr, slice,
};
use windows_sys::{
    core::{w, GUID},
    Win32::{
        Foundation::{CloseHandle, ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION},
        Globalization::lstrlenW,
        Storage::FileSystem::{
            FILE_ADD_FILE, FILE_ADD_SUBDIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
            FILE_FLAG_BACKUP_SEMANTICS, FILE_WRITE_DATA, SYNCHRONIZE,
        },
        System::{Com::CoTaskMemFree, Threading::OpenMutexW},
        UI::Shell::{
            FOLDERID_ProgramFiles, FOLDERID_ProgramFilesX86, FOLDERID_PublicDesktop, IsUserAnAdmin,
            SHGetKnownFolderPath,
        },
    },
};

const INVALID: &str = "请选择有效的本地安装目录。";
const DENIED: &str = "当前账户无法写入此目录。请选择个人目录，或联系管理员检查目录权限。";
pub const BUSY: &str = "请退出所有正在运行的 DigWriter（包括便携版），再重试。";
const LINK: &str = "安装位置包含链接或重定向目录，请选择实际文件夹。";
const OCCUPIED: &str = "请选择空文件夹，或在路径末尾添加 \\DigWriter。";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    User,
    Machine,
}

impl Scope {
    pub fn argument(self) -> &'static str {
        match self {
            Self::User => "/CURRENTUSER",
            Self::Machine => "/ALLUSERS",
        }
    }
}

#[derive(Debug)]
pub struct Plan {
    pub scope: Scope,
    // Some old current-user installations live in Program Files. They need
    // an elevated token but MUST retain the same Inno install mode.
    pub system_root: Option<PathBuf>,
    legacy_nsis: bool,
}

fn known_folder(id: &GUID) -> Option<PathBuf> {
    let mut path = ptr::null_mut();
    // The shell allocates a nul-terminated string, including on some failures.
    unsafe {
        let hr = SHGetKnownFolderPath(id, 0, ptr::null_mut(), &mut path);
        if path.is_null() {
            return None;
        }
        let result = (hr >= 0).then(|| {
            let chars = slice::from_raw_parts(path, lstrlenW(path) as usize);
            PathBuf::from(OsString::from_wide(chars))
        });
        CoTaskMemFree(path.cast());
        result
    }
}

pub fn program_dirs() -> Vec<PathBuf> {
    [FOLDERID_ProgramFiles, FOLDERID_ProgramFilesX86]
        .iter()
        .filter_map(known_folder)
        .collect()
}

pub fn has_desktop_shortcut(scope: Scope) -> bool {
    let desktop = match scope {
        Scope::User => dirs::desktop_dir(),
        Scope::Machine => known_folder(&FOLDERID_PublicDesktop),
    };
    desktop.is_some_and(|p| p.join(concat!(env!("APP_FOLDER"), ".lnk")).is_file())
}

pub fn is_admin() -> bool {
    unsafe { IsUserAnAdmin() != 0 }
}

#[cfg(any(test,feature = "wave-preview", feature = "engineering-preview"))]
const PREVIEW_MARKER:&str=if cfg!(feature="engineering-preview") {
    "DigWriter-Engineering-Preview.id"
} else {
    "DigWriter-Wave-Preview.id"
};

pub fn app_running() -> bool {
    unsafe {
        let name = if cfg!(feature = "engineering-preview") {
            w!("Local\\DigWriter.EngineeringPreview")
        } else if cfg!(feature = "wave-preview") {
            w!("Local\\DigWriter.WavePreview")
        } else {
            w!("Local\\DigWriter.SingleInstance")
        };
        let handle = OpenMutexW(SYNCHRONIZE, 0, name);
        if handle.is_null() {
            return io::Error::last_os_error().raw_os_error() == Some(ERROR_ACCESS_DENIED as i32);
        }
        CloseHandle(handle);
        true
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.as_os_str().eq_ignore_ascii_case(b.as_os_str())
}

fn syntax(path: &str) -> Result<(), &'static str> {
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
        return Err(INVALID);
    }
    Ok(())
}

pub fn plan(
    dir: &Path,
    previous: Option<&Installation>,
    roots: &[PathBuf],
    requested: Option<Scope>,
) -> Result<Plan, &'static str> {
    syntax(dir.to_str().ok_or(INVALID)?)?;
    let root = roots
        .iter()
        .find(|root| dir.ancestors().any(|p| same_path(p, root)));
    if root.is_some_and(|root| same_path(dir, root)) {
        return Err("请选择系统目录下的独立文件夹，例如 Program Files\\DigWriter。");
    }
    let scope = if let Some(old) = previous {
        if !same_path(dir, &old.dir) {
            return Err("请使用原目录重装。若要更换位置，请先卸载现有版本。");
        }
        old.scope
    } else if root.is_some() {
        Scope::Machine
    } else {
        Scope::User
    };
    if requested.is_some_and(|s| s != scope) {
        return Err("安装范围与目录或已安装版本不符。请去掉安装范围参数后重试。");
    }
    Ok(Plan {
        scope,
        system_root: root.cloned(),
        legacy_nsis: previous.is_some_and(|old| {
            old.uninstaller
                .file_name()
                .is_some_and(|f| f.eq_ignore_ascii_case("uninstall.exe"))
        }),
    })
}

fn no_link(info: &fs::Metadata) -> Result<(), &'static str> {
    if info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(LINK);
    }
    Ok(())
}

// OPEN_EXISTING with the desired access checks the actual token without
// modifying an existing file, creating a probe file or changing the ACL.
fn access(path: &Path, rights: u32, directory: bool) -> Result<(), &'static str> {
    let flags = if directory {
        FILE_FLAG_BACKUP_SEMANTICS
    } else {
        0
    };
    fs::OpenOptions::new()
        .access_mode(rights)
        .custom_flags(flags)
        .open(path)
        .map(drop)
        .map_err(|e| match e.raw_os_error().map(|n| n as u32) {
            Some(ERROR_SHARING_VIOLATION) => {
                "安装文件正被占用，请关闭 DigWriter 和其他安装或卸载窗口后重试。"
            }
            _ if directory => DENIED,
            _ => "程序或卸载文件无法覆盖。请检查文件是否只读、被占用或缺少写入权限。",
        })
}

pub fn writable_dir(path: &Path) -> bool {
    access(path, FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY, true).is_ok()
}

fn metadata(path: &Path) -> Result<Option<fs::Metadata>, &'static str> {
    match fs::symlink_metadata(path) {
        Ok(m) => {
            no_link(&m)?;
            Ok(Some(m))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("无法读取此位置，请检查磁盘和目录权限。"),
    }
}

fn check_file(path: &Path, check_write: bool) -> Result<bool, &'static str> {
    if let Some(m) = metadata(path)? {
        if !m.is_file() {
            return Err(OCCUPIED);
        }
        if m.permissions().readonly() {
            return Err("已有程序或卸载文件设为只读，请检查文件属性后重试。");
        }
        if check_write {
            access(path, FILE_WRITE_DATA, false)?;
        }
        return Ok(true);
    }
    Ok(false)
}

const AVATAR_PACK: &str = "DigWriter-Avatars.dwpack";

// The installer owns only resources/avatars, never a sidecar at the root.
// Check both directory levels before allowing writes from the elevated engine.
fn check_avatars(resources: &Path, check_write: bool) -> Result<(), &'static str> {
    if !metadata(resources)?.ok_or(DENIED)?.is_dir() {
        return Err(OCCUPIED);
    }
    let avatars = resources.join("avatars");
    if let Some(meta) = metadata(&avatars)? {
        if !meta.is_dir() {
            return Err(OCCUPIED);
        }
        if check_write {
            access(&avatars, FILE_ADD_FILE, true)?;
        }
        check_file(&avatars.join(AVATAR_PACK), check_write)?;
    } else if check_write {
        access(resources, FILE_ADD_SUBDIRECTORY, true)?;
    }
    Ok(())
}

// An unprivileged caller can check the layout and file attributes under
// Program Files. The worker repeats ALL checks with its own token after UAC.
pub fn check(dir: &Path, check_write: bool) -> Result<(), &'static str> {
    syntax(dir.to_str().ok_or(INVALID)?)?;
    let mut nearest = None;
    for ancestor in dir.ancestors() {
        if let Some(m) = metadata(ancestor)? {
            if !m.is_dir() {
                return Err("所选路径已被文件占用，请更换安装位置。");
            }
            nearest.get_or_insert(ancestor);
        }
    }
    let parent = nearest.ok_or("找不到目标磁盘。")?;
    if check_write {
        let rights = if parent == dir {
            FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY
        } else {
            FILE_ADD_SUBDIRECTORY
        };
        access(parent, rights, true)?;
    }
    if parent != dir {
        return Ok(());
    }
    // Existing DigWriter installs may have additional files. Otherwise
    // allow only the regular log or personal pack left by an older version.
    let installed = check_file(&dir.join(APP), check_write)?;
    // Never repair a normal installation or the unpacked portable copy
    // using a trial package even when a custom /DIR points at one.
    #[cfg(any(feature = "wave-preview",feature = "engineering-preview"))]
    if installed {
        let marker = dir.join(PREVIEW_MARKER);
        if !check_file(&marker, check_write)?
            || fs::metadata(&marker).map_err(|_| DENIED)?.len() != env!("APP_ID").len() as u64
            || fs::read(&marker).map_err(|_| DENIED)? != env!("APP_ID").as_bytes()
        {
            return Err("请选择空文件夹或同一预览版的安装目录。");
        }
    }
    for entry in dir.read_dir().map_err(|_| DENIED)? {
        let entry = entry.map_err(|_| DENIED)?;
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        let retained = name == "sf-desk.log" || name.eq_ignore_ascii_case(AVATAR_PACK);
        if !installed && !retained {
            return Err(OCCUPIED);
        }
        if retained {
            let meta = metadata(&entry.path())?.ok_or(DENIED)?;
            if !meta.is_file() {
                return Err(OCCUPIED);
            }
        } else if name == "resources" {
            check_avatars(&entry.path(), check_write)?;
        } else if name.starts_with("unins") && (name.ends_with(".exe") || name.ends_with(".dat")) {
            check_file(&entry.path(), check_write)?;
        } else if matches!(
            name.as_str(),
            "ai-tools"
                | "billion-context"
                | "digwriter-server"
                | "techwriter-server"
                | "xorg"
                | "xserver"
        ) {
            metadata(&entry.path())?;
        }
    }
    Ok(())
}

pub fn preflight(dir: &Path, plan: &Plan, admin: bool, running: bool) -> Result<(), &'static str> {
    if running {
        return Err(BUSY);
    }
    if plan.legacy_nsis && (admin || plan.system_root.is_some() || plan.scope == Scope::Machine) {
        return Err("旧版卸载程序需要单独确认。请先卸载旧版，再重新打开安装包。");
    }
    if plan.scope == Scope::Machine && plan.system_root.is_none() && !admin {
        return Err("原版本为全机安装，请以管理员身份运行安装包，在原目录重装。");
    }
    check(dir, admin || plan.system_root.is_none())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use uuid::Uuid;

    fn previous(dir: &Path, scope: Scope) -> Installation {
        Installation {
            dir: dir.to_owned(),
            uninstaller: dir.join("unins000.exe"),
            scope,
            version: "3.0.0".into(),
        }
    }

    #[test]
    fn upgrades_keep_install_identity_even_with_an_elevated_token() {
        let roots = [
            PathBuf::from(r"C:\Program Files"),
            PathBuf::from(r"C:\Program Files (x86)"),
        ];
        for base in &roots {
            assert!(plan(base, None, &roots, None).is_err());
            let dir = base.join("DigWriter");
            let new = plan(&dir, None, &roots, None).unwrap();
            assert_eq!(new.scope.argument(), "/ALLUSERS");
            assert_eq!(new.system_root.as_ref(), Some(base));
            for scope in [Scope::User, Scope::Machine] {
                let old = previous(&dir, scope);
                let typed = PathBuf::from(dir.to_str().unwrap().to_ascii_uppercase());
                let again = plan(&typed, Some(&old), &roots, None).unwrap();
                assert_eq!(again.scope, scope);
                assert_eq!(again.system_root.as_ref(), Some(base));
                assert!(plan(&base.join("Other"), Some(&old), &roots, None).is_err());
            }
            // A different UAC account without the original key must not
            // receive a new HKCU install in Program Files.
            assert!(plan(&dir, None, &roots, Some(Scope::User)).is_err());
            let old = previous(&dir, Scope::User);
            assert!(plan(&dir, Some(&old), &roots, Some(Scope::Machine)).is_err());
            assert!(plan(&base.join("..").join("escape"), None, &roots, None).is_err());
        }
        for path in [
            r"C:\Program Files Test\DigWriter",
            r"D:\Program Files\DigWriter",
            r"D:\工程 文件\DigWriter",
        ] {
            let dir = Path::new(path);
            let new = plan(dir, None, &roots, None).unwrap();
            assert_eq!(new.scope.argument(), "/CURRENTUSER");
            assert!(new.system_root.is_none());
            assert!(plan(dir, None, &roots, Some(Scope::Machine)).is_err());
        }
    }

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let dir = std::env::current_dir()
                .unwrap()
                .join(format!(".setup-test-{}", Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            // Only the explicitly named files created by these tests are ours.
            for name in [
                "sf-desk.log",
                "unins000.exe",
                "notes.md",
                AVATAR_PACK,
                APP,
                PREVIEW_MARKER,
            ] {
                let _ = fs::remove_file(self.0.join(name));
            }
            fs::remove_dir(&self.0).unwrap();
        }
    }

    #[cfg(any(feature = "wave-preview",feature = "engineering-preview"))]
    #[test]
    fn trial_cannot_repair_a_production_or_portable_directory() {
        let temp = Fixture::new();
        let dir = &temp.0;
        fs::write(dir.join(APP), b"unrelated build").unwrap();
        assert!(check(dir, true).is_err());
        let marker = dir.join(PREVIEW_MARKER);
        fs::write(&marker, "{6E2C8D54-2E6F-4C0B-9B7E-6A4B0D2C7E11}").unwrap();
        assert!(check(dir, true).is_err());
        fs::write(&marker, env!("APP_ID")).unwrap();
        assert!(check(dir, true).is_ok());
    }

    #[test]
    fn personal_pack_survives_reinstall_and_blocked_bundled_path_is_rejected() {
        let temp = Fixture::new();
        let dir = &temp.0;
        let personal = dir.join(AVATAR_PACK);
        fs::write(&personal, b"personal").unwrap();
        check(dir, true).unwrap();
        fs::write(dir.join(APP), b"old build").unwrap();
        #[cfg(any(feature = "wave-preview",feature = "engineering-preview"))]
        fs::write(dir.join(PREVIEW_MARKER), env!("APP_ID")).unwrap();
        let resources = dir.join("resources");
        let avatars = resources.join("avatars");
        fs::create_dir(&resources).unwrap();
        fs::write(&avatars, b"unrelated file").unwrap();
        let conflict = check(dir, true);
        fs::remove_file(&avatars).unwrap();
        fs::create_dir(&avatars).unwrap();
        let model = avatars.join(AVATAR_PACK);
        fs::write(&model, b"old pack").unwrap();
        let ok = check(dir, true);
        let original = model.metadata().unwrap().permissions();
        let mut blocked = original.clone();
        blocked.set_readonly(true);
        fs::set_permissions(&model, blocked).unwrap();
        let readonly = check(dir, true);
        fs::set_permissions(&model, original).unwrap();
        fs::remove_file(model).unwrap();
        fs::remove_dir(avatars).unwrap();
        fs::remove_dir(resources).unwrap();
        assert_eq!(conflict, Err(OCCUPIED));
        assert!(ok.is_ok());
        assert!(readonly.is_err());
        assert_eq!(fs::read(&personal).unwrap(), b"personal");
    }

    #[test]
    fn legacy_log_is_preserved_but_unrelated_data_is_blocked() {
        let temp = Fixture::new();
        let dir = &temp.0;
        let missing = dir.join("subfolder").join("DigWriter");
        check(&missing, true).unwrap();
        assert!(!missing.exists());
        check(dir, true).unwrap();
        fs::write(dir.join("sf-desk.log"), b"original log").unwrap();
        check(dir, true).unwrap();
        assert_eq!(fs::read(dir.join("sf-desk.log")).unwrap(), b"original log");
        fs::write(dir.join("notes.md"), b"personal").unwrap();
        assert_eq!(check(dir, true), Err(OCCUPIED));
        assert!(check(&dir.join("notes.md"), true).is_err());
        assert_eq!(fs::read(dir.join("notes.md")).unwrap(), b"personal");
        assert_eq!(dir.read_dir().unwrap().count(), 2);
    }

    #[test]
    fn reinstall_preflights_uninstaller_without_overwriting_it() {
        let temp = Fixture::new();
        let dir = &temp.0;
        fs::write(dir.join(APP), b"app").unwrap();
        #[cfg(any(feature = "wave-preview",feature = "engineering-preview"))]
        fs::write(dir.join(PREVIEW_MARKER), env!("APP_ID")).unwrap();
        let file = dir.join("unins000.exe");
        fs::write(&file, b"uninstaller").unwrap();
        let mut permissions = file.metadata().unwrap().permissions();
        let original = permissions.clone();
        permissions.set_readonly(true);
        fs::set_permissions(&file, permissions).unwrap();
        let result = check(dir, true);
        fs::set_permissions(&file, original).unwrap();
        assert!(result.unwrap_err().contains("只读"));
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&file)
            .unwrap();
        assert!(check(dir, true).unwrap_err().contains("占用"));
        drop(lock);
        let request = plan(dir, None, &[], None).unwrap();
        assert_eq!(preflight(dir, &request, false, true), Err(BUSY));
        preflight(dir, &request, false, false).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"uninstaller");
        assert_eq!(fs::read(dir.join(APP)).unwrap(), b"app");
    }

    #[test]
    #[ignore = "read-only diagnostic for an existing Windows installation"]
    fn inspect_existing_install() {
        let old = crate::engine::installed().expect("no current installation");
        let request = plan(&old.dir, Some(&old), &program_dirs(), None).unwrap();
        println!(
            "scope={:?} protected={} token_admin={} mutex={} can_write={} outside_uac={:?}",
            request.scope,
            request.system_root.is_some(),
            is_admin(),
            app_running(),
            writable_dir(&old.dir),
            preflight(&old.dir, &request, is_admin(), false)
        );
        assert_eq!(request.scope, old.scope);
        if request.system_root.is_some() {
            check(&old.dir, false).unwrap();
        }
    }
}
