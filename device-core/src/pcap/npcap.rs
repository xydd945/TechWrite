//! Optional read-only Npcap client. Never install a driver or load a DLL
//! from the project, PATH or the working directory. Discovery only looks
//! at local OS adapters. Open the selected handle after explicit consent.
use super::*;
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString, OsString},
    os::windows::ffi::{OsStrExt, OsStringExt},
    path::{Path, PathBuf},
    ptr,
};
use windows_sys::Win32::{
    Foundation::{FreeLibrary, HMODULE},
    System::{
        LibraryLoader::{
            GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
            LOAD_LIBRARY_SEARCH_SYSTEM32,
        },
        SystemInformation::GetSystemDirectoryW,
    },
};

pub(super) fn installed() -> Option<PathBuf> {
    let mut path = [0u16; 1024];
    // SAFETY: System directory fills at most the specified UTF-16 buffer.
    let n = unsafe { GetSystemDirectoryW(path.as_mut_ptr(), path.len() as u32) } as usize;
    if n == 0 || n >= path.len() {
        return None;
    }
    let lib = PathBuf::from(OsString::from_wide(&path[..n])).join(r"Npcap\wpcap.dll");
    (lib.is_absolute() && lib.is_file()).then_some(lib)
}

// ABI of pcap_if_t. The linked list and all strings are owned by Npcap.
#[repr(C)]
struct Device {
    next: *mut Device,
    name: *const c_char,
    description: *const c_char,
    addresses: *mut c_void,
    flags: u32,
}
type Find = unsafe extern "C" fn(*mut *mut Device, *mut c_char) -> c_int;
type Free = unsafe extern "C" fn(*mut Device);
struct Devices(*mut Device, Free);
impl Drop for Devices {
    fn drop(&mut self) {
        // SAFETY: drop the entire list once, before unloading its module.
        if !self.0.is_null() {
            unsafe { (self.1)(self.0) }
        }
    }
}
impl Module {
    fn load(path: &Path) -> Result<Self> {
        let path: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        // SAFETY: only the system Npcap directory and System32 are searched.
        let handle = unsafe {
            LoadLibraryExW(
                path.as_ptr(),
                ptr::null_mut(),
                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
            )
        };
        if handle.is_null() {
            Err(format!(
                "无法加载 Npcap：{}",
                std::io::Error::last_os_error()
            ))
        } else {
            Ok(Self(handle))
        }
    }
}
macro_rules! load {
    ($module:ident,$name:literal, $ty:ty) => {{
        let symbol = GetProcAddress($module.0, concat!($name, "\0").as_ptr())
            .ok_or(concat!("Npcap 缺少接口 ", $name))?;
        std::mem::transmute::<unsafe extern "system" fn() -> isize, $ty>(symbol)
    }};
}
fn local_name(raw: &str) -> Option<&str> {
    const PREFIX: &str = r"\Device\NPF_";
    let (prefix, name) = raw.split_at_checked(PREFIX.len())?;
    (prefix.eq_ignore_ascii_case(PREFIX)
        && !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"{}_-. ".contains(&b)))
    .then_some(name)
}
fn message_text(data: &[u8]) -> String {
    String::from_utf8_lossy(data.split(|b| *b == 0).next().unwrap_or_default()).into_owned()
}
pub(super) fn interfaces(path: &Path, adapters: &[if_addrs::Interface]) -> Result<Vec<Interface>> {
    let module = Module::load(path)?;
    let mut first = ptr::null_mut();
    let mut error = [0u8; 256];
    let mut found = Vec::new();
    // SAFETY: these signatures follow the documented libpcap API. Read names
    // before freeing the list and never keep pointers beyond this scope.
    unsafe {
        let find = load!(module, "pcap_findalldevs", Find);
        let free = load!(module, "pcap_freealldevs", Free);
        if find(&mut first, error.as_mut_ptr().cast()) != 0 {
            return Err(format!("Npcap 无法列出网卡：{}", message_text(&error)));
        }
        let list = Devices(first, free);
        let mut next = list.0;
        while let Some(dev) = next.as_ref() {
            next = dev.next;
            if dev.name.is_null() {
                continue;
            }
            let raw = CStr::from_ptr(dev.name).to_string_lossy();
            let Some(name) = local_name(&raw) else {
                continue;
            };
            let id = format!("npcap:{name}");
            if found.iter().any(|nic: &Interface| nic.id == id) {
                continue;
            }
            let is_loop = name.eq_ignore_ascii_case("Loopback");
            let matches: Vec<_> = adapters
                .iter()
                .filter(|a| {
                    if is_loop {
                        a.ip().is_loopback()
                    } else {
                        a.adapter_name.eq_ignore_ascii_case(name)
                    }
                })
                .collect();
            let mut addresses: Vec<_> = matches
                .iter()
                .map(|a| a.ip())
                .filter(|ip| !ip.is_unspecified())
                .collect();
            addresses.sort_unstable();
            addresses.dedup();
            let alias = if is_loop {
                "本机回环".to_owned()
            } else if let Some(adapter) = matches.first() {
                adapter.name.clone()
            } else if !dev.description.is_null() {
                CStr::from_ptr(dev.description)
                    .to_string_lossy()
                    .into_owned()
            } else {
                name.to_owned()
            };
            let address = addresses
                .first()
                .map(ToString::to_string)
                .unwrap_or_else(|| "未配置 IP".into());
            let index = matches.first().and_then(|a| a.index).unwrap_or(0);
            found.push(Interface {
                id,
                label: format!("{alias} · {address}"),
                index,
                addresses,
                layer: DataLink::ETHERNET,
            });
        }
    }
    if found.is_empty() {
        return Err("Npcap 未报告可用的本机接口，请检查驱动服务和网卡。".into());
    }
    Ok(found)
}
fn link_type(dlt: i32) -> Result<DataLink> {
    match dlt {
        // DLT_RAW on Windows differs from the portable LINKTYPE_RAW.
        12 => Ok(DataLink::RAW),
        0..=65535 => Ok(DataLink::from(dlt as u32)),
        _ => Err(format!("Npcap 返回无效的链路类型 {dlt}")),
    }
}

// Windows uses 32-bit C long for both members of timeval, including x64.
#[repr(C)]
struct PacketHeader {
    seconds: i32,
    micros: i32,
    caplen: u32,
    len: u32,
}
type Handle = *mut c_void;
type Open = unsafe extern "C" fn(*const c_char, c_int, c_int, c_int, *mut c_char) -> Handle;
type Close = unsafe extern "C" fn(Handle);
type Datalink = unsafe extern "C" fn(Handle) -> c_int;
type Next = unsafe extern "C" fn(Handle, *mut *const PacketHeader, *mut *const u8) -> c_int;
type Nonblock = unsafe extern "C" fn(Handle, c_int, *mut c_char) -> c_int;
struct Module(HMODULE);
impl Drop for Module {
    fn drop(&mut self) {
        // SAFETY: this is the owned reference obtained by LoadLibraryExW.
        unsafe {
            FreeLibrary(self.0);
        }
    }
}

pub(super) struct Reader {
    _module: Module,
    handle: Handle,
    next: Next,
    close: Close,
}
// SAFETY: an open capture moves once to its sole reader. There is no shared
// handle, no concurrent access, and the same reader closes it before unload.
unsafe impl Send for Reader {}
impl Drop for Reader {
    fn drop(&mut self) {
        // SAFETY: valid open handle, with module still alive.
        unsafe {
            (self.close)(self.handle);
        }
    }
}
impl Reader {
    pub(super) fn open(nic: &mut Interface) -> Result<Self> {
        let path = installed().ok_or("未找到系统 Npcap 运行库，请刷新网卡列表")?;
        let adapter = nic.id.strip_prefix("npcap:").ok_or("无效的 Npcap 网卡")?;
        Self::from_path(&path, adapter, &mut nic.layer)
    }

    fn from_path(path: &Path, adapter: &str, layer: &mut DataLink) -> Result<Self> {
        let module = Module::load(path)?;
        let name = CString::new(format!(r"\Device\NPF_{adapter}")).map_err(err)?;
        let mut message = [0u8; 256];
        // SAFETY: the absolute DLL comes from the native system directory.
        // All entry points and the pcap_pkthdr layout follow Npcap's C ABI.
        unsafe {
            let open = load!(module, "pcap_open_live", Open);
            let close = load!(module, "pcap_close", Close);
            let next = load!(module, "pcap_next_ex", Next);
            let datalink = load!(module, "pcap_datalink", Datalink);
            let nonblock = load!(module, "pcap_setnonblock", Nonblock);
            // Promiscuous mode is deliberately off.
            let handle = open(
                name.as_ptr(),
                SNAPLEN as c_int,
                0,
                25,
                message.as_mut_ptr().cast(),
            );
            if handle.is_null() {
                return Err(format!(
                    "无法打开 Npcap 网卡，请核对驱动和采集权限。{}",
                    message_text(&message)
                ));
            }
            let reader = Self {
                _module: module,
                handle,
                next,
                close,
            };
            *layer = link_type(datalink(handle))?;
            if nonblock(handle, 1, message.as_mut_ptr().cast()) < 0 {
                return Err(format!(
                    "Npcap 无法启用可中止读取：{}",
                    message_text(&message)
                ));
            }
            Ok(reader)
        }
    }

    pub(super) fn packet(&mut self) -> Result<Option<Packet<'_>>> {
        let mut header = ptr::null();
        let mut bytes = ptr::null();
        // SAFETY: pcap_next_ex owns both output pointers up to the next
        // read. Packet borrows &mut self, so they cannot outlive that read.
        unsafe {
            match (self.next)(self.handle, &mut header, &mut bytes) {
                0 => {
                    thread::sleep(Duration::from_millis(4));
                    Ok(None)
                }
                1 if !header.is_null() && !bytes.is_null() => {
                    let h = &*header;
                    if h.caplen > SNAPLEN
                        || h.caplen > h.len
                        || h.seconds < 0
                        || !(0..1_000_000).contains(&h.micros)
                    {
                        return Err("Npcap 返回无效长度或时间戳".into());
                    }
                    Ok(Some(Packet {
                        bytes: std::slice::from_raw_parts(bytes, h.caplen as usize),
                        original: h.len,
                        direction: None,
                        time: Duration::new(h.seconds as u64, h.micros as u32 * 1000),
                    }))
                }
                _ => Err("Npcap 采集中断，请检查网卡连接和驱动".into()),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_local_device_names_and_all_valid_link_types() {
        assert_eq!(local_name(r"\Device\NPF_Loopback"), Some("Loopback"));
        assert_eq!(local_name(r"\Device\NPF_{AAAA}"), Some("{AAAA}"));
        assert!(local_name("rpcap://remote").is_none());
        assert!(local_name(r"\Device\NPF_..\other").is_none());
        assert_eq!(link_type(12).unwrap(), DataLink::RAW);
        assert_eq!(u32::from(link_type(127).unwrap()), 127);
        assert_eq!(u32::from(link_type(65040).unwrap()), 65040);
        assert!(link_type(-1).is_err());
    }
}
