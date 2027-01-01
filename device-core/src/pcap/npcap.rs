//! Optional read-only Npcap client. Never install a driver or load a DLL
//! from the project, PATH or the working directory. Discovery only looks
//! at local OS adapters. Open the selected handle after explicit consent.
use super::*;
use std::{
    ffi::{c_char, c_int, c_void, CString, OsString},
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

pub(super) fn interfaces(adapters: &[if_addrs::Interface]) -> Vec<Interface> {
    let mut found = Vec::<Interface>::new();
    for adapter in adapters {
        let ip = adapter.ip();
        if ip.is_unspecified() {
            continue;
        }
        let name = if ip.is_loopback() {
            "Loopback"
        } else {
            adapter.adapter_name.as_str()
        };
        if name != "Loopback"
            && !(name.starts_with('{')
                && name.ends_with('}')
                && name.len() == 38
                && name[1..37]
                    .bytes()
                    .all(|b| b == b'-' || b.is_ascii_hexdigit()))
        {
            continue;
        }
        let id = format!("npcap:{name}");
        if let Some(item) = found.iter_mut().find(|n| n.id == id) {
            item.addresses.push(ip);
            continue;
        }
        found.push(Interface {
            id,
            label: if ip.is_loopback() {
                "本机回环 · 127.0.0.1 / ::1".into()
            } else {
                format!("{} · {}", adapter.name, ip)
            },
            addresses: vec![ip],
            index: adapter.index.unwrap_or(0),
            layer: DataLink::ETHERNET,
        });
    }
    found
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
        let wide = path
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let name = CString::new(format!(r"\Device\NPF_{adapter}")).map_err(err)?;
        let mut message = [0u8; 256];
        // SAFETY: the absolute DLL comes from the native system directory.
        // All entry points and the pcap_pkthdr layout follow Npcap's C ABI.
        unsafe {
            let handle = LoadLibraryExW(
                wide.as_ptr(),
                ptr::null_mut(),
                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
            );
            if handle.is_null() {
                return Err(format!(
                    "无法加载 Npcap：{}",
                    std::io::Error::last_os_error()
                ));
            }
            let module = Module(handle);
            macro_rules! load {
                ($name:literal, $ty:ty) => {{
                    let symbol = GetProcAddress(module.0, concat!($name, "\0").as_ptr())
                        .ok_or(concat!("Npcap 缺少接口 ", $name))?;
                    std::mem::transmute::<unsafe extern "system" fn() -> isize, $ty>(symbol)
                }};
            }
            let open = load!("pcap_open_live", Open);
            let close = load!("pcap_close", Close);
            let next = load!("pcap_next_ex", Next);
            let datalink = load!("pcap_datalink", Datalink);
            let nonblock = load!("pcap_setnonblock", Nonblock);
            let message_text = |data: &[u8]| {
                String::from_utf8_lossy(data.split(|b| *b == 0).next().unwrap_or_default())
                    .into_owned()
            };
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
            *layer = match datalink(handle) {
                0 => DataLink::NULL,
                1 => DataLink::ETHERNET,
                12 | 101 => DataLink::RAW,
                v => return Err(format!("暂不支持该 Npcap 链路类型 {v}")),
            };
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
