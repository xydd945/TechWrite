//! Current-user protection. Each store supplies its own binding; never downgrade to plaintext.
use base64::Engine as _;
#[cfg(windows)]
use zeroize::Zeroize;
#[cfg(windows)]
fn dpapi_protect(data: &[u8], purpose: &[u8]) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            p_data_in: *const DataBlob,
            sz_data_descr: *const u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *const c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
    }
    let mut input = DataBlob {
        cb_data: data.len().try_into().map_err(|_| "凭据长度过大")?,
        pb_data: data.as_ptr() as *mut u8,
    };
    let mut entropy = DataBlob {
        cb_data: purpose.len() as u32,
        pb_data: purpose.as_ptr() as *mut u8,
    };
    let mut out = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &mut input,
            std::ptr::null(),
            &mut entropy,
            std::ptr::null_mut(),
            std::ptr::null(),
            0x1, // CRYPTPROTECT_UI_FORBIDDEN
            &mut out,
        )
    };
    if ok == 0 {
        return Err("DPAPI 加密失败".to_string());
    }
    let result = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) }.to_vec();
    unsafe {
        LocalFree(out.pb_data as *mut c_void);
    }
    Ok(result)
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8], purpose: &[u8]) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptUnprotectData(
            p_data_in: *const DataBlob,
            ppsz_data_descr: *mut *mut u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *const c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
    }
    let mut input = DataBlob {
        cb_data: data.len().try_into().map_err(|_| "凭据长度过大")?,
        pb_data: data.as_ptr() as *mut u8,
    };
    let mut entropy = DataBlob {
        cb_data: purpose.len() as u32,
        pb_data: purpose.as_ptr() as *mut u8,
    };
    let mut out = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &mut input,
            std::ptr::null_mut(),
            &mut entropy,
            std::ptr::null_mut(),
            std::ptr::null(),
            0x1,
            &mut out,
        )
    };
    if ok == 0 {
        return Err("DPAPI 解密失败（凭据可能来自其他用户或机器）".to_string());
    }
    let decrypted = unsafe { std::slice::from_raw_parts_mut(out.pb_data, out.cb_data as usize) };
    let result = decrypted.to_vec();
    decrypted.zeroize();
    unsafe {
        LocalFree(out.pb_data as *mut c_void);
    }
    Ok(result)
}

pub(crate) fn seal(plain: &str, purpose: &[u8]) -> Result<String, String> {
    #[cfg(windows)]
    {
        let raw = dpapi_protect(plain.as_bytes(), purpose)?;
        Ok(format!(
            "dpapi:{}",
            base64::engine::general_purpose::STANDARD.encode(raw)
        ))
    }
    #[cfg(not(windows))]
    {
        let _ = (plain, purpose);
        Err("本平台没有可用的系统凭据保护，本次仅用于认证".into())
    }
}

pub(crate) fn unseal(stored: &str, purpose: &[u8]) -> Result<String, String> {
    if let Some(encoded) = stored.strip_prefix("dpapi:") {
        let raw = base64::engine::general_purpose::STANDARD
            .decode(encoded.as_bytes())
            .map_err(|e| format!("凭据数据损坏：{e}"))?;
        #[cfg(windows)]
        {
            let bytes = dpapi_unprotect(&raw, purpose)?;
            return String::from_utf8(bytes).map_err(|_| "凭据不是有效的 UTF-8".to_string());
        }
        #[cfg(not(windows))]
        {
            return Err("当前平台无法解密 DPAPI 凭据".to_string());
        }
    }
    Err("无法识别本地受保护记录".into())
}
