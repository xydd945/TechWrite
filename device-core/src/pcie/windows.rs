use super::*;
use std::{
    fs::OpenOptions,
    io,
    mem::size_of,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    ptr::{null, null_mut},
};
use windows_sys::{
    core::GUID,
    Win32::{
        Devices::DeviceAndDriverInstallation::*,
        Foundation::{ERROR_IO_PENDING, ERROR_NO_MORE_ITEMS, WAIT_TIMEOUT},
        Storage::FileSystem::{ReadFile, FILE_FLAG_OVERLAPPED},
        System::IO::{CancelIoEx, GetOverlappedResult, GetOverlappedResultEx, OVERLAPPED},
    },
};

// Xilinx xdma_public.h, GUID_DEVINTERFACE_XDMA. No driver supplied by us.
const XDMA: GUID = GUID::from_u128(0x74c7e4a9_6d5d_4a70_bc0d_20691dff9e9d);
fn interfaces() -> Result<Vec<String>> {
    for _ in 0..3 {
        let mut n = 0;
        // SAFETY: CM returns a UTF-16 MULTI_SZ size in code units.
        let r = unsafe {
            CM_Get_Device_Interface_List_SizeW(
                &mut n,
                &XDMA,
                null(),
                CM_GET_DEVICE_INTERFACE_LIST_PRESENT,
            )
        };
        if r != CR_SUCCESS {
            return Err(format!("无法枚举 XDMA 驱动接口 ({r})"));
        }
        if n <= 1 {
            return Ok(vec![]);
        }
        let mut buf = vec![0u16; n as usize];
        let r = unsafe {
            CM_Get_Device_Interface_ListW(
                &XDMA,
                null(),
                buf.as_mut_ptr(),
                n,
                CM_GET_DEVICE_INTERFACE_LIST_PRESENT,
            )
        };
        if r == CR_BUFFER_SMALL {
            continue;
        }
        if r != CR_SUCCESS {
            return Err(format!("读取 XDMA 驱动接口失败 ({r})"));
        }
        return Ok(buf
            .split(|v| *v == 0)
            .filter(|v| !v.is_empty())
            .filter_map(|v| String::from_utf16(v).ok())
            .collect());
    }
    Err("设备列表正在变化，请刷新".into())
}

struct DeviceSet(HDEVINFO);
impl Drop for DeviceSet {
    fn drop(&mut self) {
        unsafe {
            SetupDiDestroyDeviceInfoList(self.0);
        }
    }
}
impl DeviceSet {
    fn property(&self, dev: &SP_DEVINFO_DATA, key: u32) -> Vec<u16> {
        let mut buf = vec![0u16; 512];
        let mut len = 0;
        // SAFETY: the byte count exactly covers this UTF-16 buffer. Unsupported
        // or oversized descriptive properties are optional.
        let ok = unsafe {
            SetupDiGetDeviceRegistryPropertyW(
                self.0,
                dev,
                key,
                null_mut(),
                buf.as_mut_ptr().cast(),
                (buf.len() * 2) as u32,
                &mut len,
            )
        };
        if ok == 0 {
            return vec![];
        }
        buf.truncate(len as usize / 2);
        buf
    }
    fn text(&self, dev: &SP_DEVINFO_DATA, key: u32) -> String {
        let data = self.property(dev, key);
        String::from_utf16_lossy(data.split(|v| *v == 0).next().unwrap_or_default())
    }
    fn number(&self, dev: &SP_DEVINFO_DATA, key: u32) -> Option<u32> {
        match self.property(dev, key).as_slice() {
            [a, b] => Some(*a as u32 | ((*b as u32) << 16)),
            _ => None,
        }
    }
}
fn match_interface(path: &str, instance: &str) -> bool {
    let Some((device, _)) = path.strip_prefix(r"\\?\").and_then(|p| p.rsplit_once("#{")) else {
        return false;
    };
    device.replace('#', r"\").eq_ignore_ascii_case(instance)
}
pub(super) fn enumerate() -> Result<Vec<Entry>> {
    let ids = interfaces()?;
    let pci = [80u16, 67, 73, 0];
    let h = unsafe {
        SetupDiGetClassDevsW(
            null(),
            pci.as_ptr(),
            null_mut(),
            DIGCF_PRESENT | DIGCF_ALLCLASSES,
        )
    };
    if h == -1 {
        return Err(err(io::Error::last_os_error()));
    }
    let set = DeviceSet(h);
    let mut entries = Vec::new();
    for i in 0.. {
        let mut dev = SP_DEVINFO_DATA {
            cbSize: size_of::<SP_DEVINFO_DATA>() as u32,
            ..Default::default()
        };
        if unsafe { SetupDiEnumDeviceInfo(h, i, &mut dev) } == 0 {
            let e = io::Error::last_os_error();
            if e.raw_os_error() == Some(ERROR_NO_MORE_ITEMS as i32) {
                break;
            }
            return Err(err(e));
        }
        let mut buf = [0u16; 512];
        if unsafe {
            SetupDiGetDeviceInstanceIdW(h, &dev, buf.as_mut_ptr(), buf.len() as u32, null_mut())
        } == 0
        {
            continue;
        }
        let instance = String::from_utf16_lossy(buf.split(|c| *c == 0).next().unwrap_or_default());
        let driver = set.text(&dev, SPDRP_SERVICE);
        let info = set.text(&dev, SPDRP_DEVICEDESC);
        let address = match (
            set.number(&dev, SPDRP_BUSNUMBER),
            set.number(&dev, SPDRP_ADDRESS),
        ) {
            (Some(b), Some(a)) if a != u32::MAX => {
                format!("{b:02X}:{:02X}.{:X}", a >> 16, a & 65535)
            }
            _ => String::from("PCI"),
        };
        let name = format!("{address} · {info}");
        if let Some(path) = ids.iter().find(|path| match_interface(path, &instance)) {
            for index in 0..4 {
                entries.push(Entry {
                    id: format!("{instance}:c2h{index}"),
                    label: format!("{name} · C2H {index}"),
                    path: Some(format!(r"{path}\c2h_{index}")),
                    driver: driver.clone(),
                    family: "xdma",
                    note: "XDMA 驱动接口已注册。候选通道是否可读由打开结果确认".into(),
                });
            }
        } else {
            let family = if driver.to_lowercase().contains("qdma") {
                "qdma"
            } else {
                "endpoint"
            };
            entries.push(Entry {
                id: instance,
                label: name,
                driver,
                family,
                path: None,
                note: "未公开 XDMA 读取接口，可使用设备厂商的适配器".into(),
            });
        }
    }
    Ok(entries)
}
pub(super) fn connect(path: &str) -> Result<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OVERLAPPED)
        .open(path)
        .map_err(|e| format!("无法打开 C2H 接收通道，请检查通道号、驱动或独占访问权限。{e}"))
}

pub(super) fn receive(file: &File, buf: &mut [u8], link: &Link) -> Result<usize> {
    let h = file.as_raw_handle();
    let mut op = OVERLAPPED::default();
    let mut bytes = 0;
    // SAFETY: a single request per file handle. The buffer and OVERLAPPED
    // remain alive and stationary through completion, including cancellation.
    unsafe {
        if ReadFile(h, buf.as_mut_ptr(), buf.len() as u32, &mut bytes, &mut op) != 0 {
            return Ok(bytes as usize);
        }
        let e = io::Error::last_os_error();
        if e.raw_os_error() != Some(ERROR_IO_PENDING as i32) {
            return Err(err(e));
        }
        loop {
            if GetOverlappedResultEx(h, &op, &mut bytes, 100, 0) != 0 {
                return Ok(bytes as usize);
            }
            let e = io::Error::last_os_error();
            if e.raw_os_error() == Some(WAIT_TIMEOUT as i32) && !link.stopped() {
                continue;
            }
            CancelIoEx(h, &op);
            GetOverlappedResult(h, &op, &mut bytes, 1);
            return if link.stopped() { Ok(0) } else { Err(err(e)) };
        }
    }
}

#[test]
fn driver_paths_are_matched_to_one_instance() {
    let path = r"\\?\pci#ven_10ee&dev_9081#1&3&0&10#{74c7e4a9-6d5d-4a70-bc0d-20691dff9e9d}";
    assert!(match_interface(path, r"PCI\VEN_10EE&DEV_9081\1&3&0&10"));
    assert!(!match_interface(path, r"PCI\VEN_10EE&DEV_9081\1&3&0&1"));
}
