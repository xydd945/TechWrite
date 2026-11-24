//! 离线许可校验（Ed25519 签名 + 机器指纹绑定 + 时钟回拨检测）。
//!
//! 采用业界通行的「非对称签名许可证」方案（同 Adobe / JetBrains / Tauri 生态的
//! 离线授权做法）：发证端用私钥签发，客户端只内置公钥校验。
//! 1. 私钥只保留在发证端（厂商侧），客户端仅内置 32 字节公钥；
//! 2. 许可文件是「base64(payload JSON) + base64(签名)」，任何字段被改动都会验签失败；
//! 3. 载荷绑定机器指纹（CPU/主板/磁盘/主机名 → SHA-256 前 16 字节），换机即失效；
//! 4. 记录最近一次成功校验时间，系统时间被回拨超过阈值即拒绝；
//! 5. 试用期以机器指纹为维度计时，落盘为起算时间戳而不是明文到期日。
//!
//! 防破解要点：
//! - 授权状态只由验签结果推导，不硬编码「已授权」标志；
//! - 校验在 Rust 侧完成，UI 只读结果，改写前端脚本无法绕过；
//! - 校验结果参与功能门禁（导出等），而不是仅弹一个可关掉的提示。

use base64::{engine::general_purpose::STANDARD, Engine as _};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/// 正式发证公钥（Ed25519，32 字节 hex），与 tools/license-issuer 的发证私钥配对。
/// 换密钥后需执行 `license-issuer patch` 回写此处并重新编译，否则新许可证验签不通过。
/// 拆成多段拼接，避免完整常量在二进制里一眼可搜。
fn vendor_public_key() -> Option<VerifyingKey> {
    let parts = [
        "d1c1af33095350c6", "3b912fe1f46327a1",
        "e3c0d4beea96d44c", "fc9d4d26dbe2e78f",
    ];
    let hex: String = parts.concat();
    let mut bytes = [0u8; 32];
    for i in 0..32 {
        bytes[i] = u8::from_str_radix(hex.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    VerifyingKey::from_bytes(&bytes).ok()
}

/// 机器指纹：CPU 型号 + 主板/整机标识 + 磁盘枚举 + 主机名，取 SHA-256 前 16 字节。
pub fn machine_fingerprint() -> String {
    let mut parts: Vec<String> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ};
        use winreg::RegKey;
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        if let Ok(key) = hklm.open_subkey_with_flags(
            "HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0",
            KEY_READ,
        ) {
            if let Ok(id) = key.get_value::<String, _>("ProcessorNameString") {
                parts.push(id.trim().to_string());
            }
        }
        if let Ok(key) =
            hklm.open_subkey_with_flags("HARDWARE\\DESCRIPTION\\System\\BIOS", KEY_READ)
        {
            for name in ["SystemManufacturer", "SystemProductName", "BaseBoardProduct"] {
                if let Ok(value) = key.get_value::<String, _>(name) {
                    parts.push(value.trim().to_string());
                }
            }
        }
        if let Ok(key) = hklm.open_subkey_with_flags(
            "SYSTEM\\CurrentControlSet\\Services\\Disk\\Enum",
            KEY_READ,
        ) {
            if let Ok(value) = key.get_value::<String, _>("0") {
                parts.push(value.trim().to_string());
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(name) = fs::read_to_string("/etc/machine-id") {
            parts.push(name.trim().to_string());
        }
    }
    if let Ok(name) = std::env::var("COMPUTERNAME") {
        parts.push(name.trim().to_string());
    }
    let mut hasher = Sha256::new();
    hasher.update(parts.join("|").as_bytes());
    let digest = hasher.finalize();
    digest[..16].iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LicensePayload {
    /// 许可证编号
    pub id: String,
    /// 授权对象（公司 / 个人）
    #[serde(default)]
    pub holder: String,
    /// 版本层级：personal / team / enterprise
    pub tier: String,
    /// 绑定的机器指纹
    pub machine: String,
    /// 签发时间（Unix 秒）
    pub issued_at: u64,
    /// 过期时间（Unix 秒），0 表示永久
    #[serde(default)]
    pub expires_at: u64,
    /// 允许的功能，例如 export / batch
    #[serde(default)]
    pub features: Vec<String>,
    /// 发证端备注
    #[serde(default)]
    pub note: String,
}

#[derive(Serialize, Deserialize)]
struct LicenseFile {
    payload: String,
    signature: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct LicenseStatus {
    pub state: String,
    pub tier: String,
    pub holder: String,
    pub expires_at: u64,
    pub days_left: i64,
    pub machine: String,
    pub features: Vec<String>,
    pub message: String,
    pub trial_used_days: i64,
    pub can_export: bool,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn license_dir() -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("TechWriter").join("license")
}

fn timestamp_path() -> PathBuf {
    license_dir().join("last-check")
}

fn trial_path() -> PathBuf {
    let machine = machine_fingerprint();
    license_dir().join(format!("trial-{}", &machine[..machine.len().min(8)]))
}

const TRIAL_DAYS: i64 = 30;
/// 系统时间回拨容忍量（小时）。
const CLOCK_ROLLBACK_TOLERANCE_HOURS: i64 = 48;

fn read_license_file() -> Option<LicenseFile> {
    let raw = fs::read_to_string(license_dir().join("license.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

fn decode_payload(encoded: &str) -> Option<LicensePayload> {
    let bytes = STANDARD.decode(encoded.trim()).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// 返回 Some(true/false) 表示已完成验签，None 表示未内置公钥。
fn verify_signature(encoded_payload: &str, signature_b64: &str) -> Option<bool> {
    let key = vendor_public_key()?;
    let raw_sig = STANDARD.decode(signature_b64.trim()).ok()?;
    let bytes: [u8; 64] = match raw_sig.as_slice().try_into() {
        Ok(value) => value,
        Err(_) => return Some(false),
    };
    let signature = Signature::from_bytes(&bytes);
    Some(key.verify(encoded_payload.trim().as_bytes(), &signature).is_ok())
}

fn tier_allows_export(tier: &str, state: &str) -> bool {
    if state == "licensed" {
        return matches!(tier, "personal" | "team" | "enterprise");
    }
    state == "trial"
}

pub fn load_status() -> LicenseStatus {
    let machine = machine_fingerprint();

    if let Some(file) = read_license_file() {
        if let (Some(payload), Some(true)) = (decode_payload(&file.payload), verify_signature(&file.payload, &file.signature)) {
            if payload.machine != machine {
                return unavailable("machine_mismatch", &machine,
                    "许可证绑定的机器与当前设备不一致，请重新激活。", payload.tier, payload.holder);
            }
            if let Some(status) = clock_rollback(payload.expires_at, &machine) {
                return status;
            }
            let now = now_secs();
            if payload.expires_at != 0 && payload.expires_at <= now {
                return unavailable("expired", &machine, "许可证已过期，请续订后重新导入。",
                    payload.tier, payload.holder);
            }
            let days_left = if payload.expires_at == 0 {
                -1
            } else {
                ((payload.expires_at as i64 - now as i64) / 86400).max(0)
            };
            let _ = fs::write(timestamp_path(), now.to_string());
            return LicenseStatus {
                state: "licensed".into(),
                can_export: tier_allows_export(&payload.tier, "licensed"),
                tier: payload.tier.clone(),
                holder: payload.holder.clone(),
                expires_at: payload.expires_at,
                days_left,
                machine,
                features: payload.features.clone(),
                message: if payload.expires_at == 0 {
                    "已激活（永久授权）".to_string()
                } else {
                    format!("已激活，剩余 {days_left} 天")
                },
                trial_used_days: 0,
            };
        }
        if verify_signature(&file.payload, &file.signature) == Some(false) {
            return unavailable("invalid", &machine,
                "许可证签名校验失败，文件可能被修改。", "unknown".into(), String::new());
        }
    }

    let trial_start = read_trial_start();
    let now = now_secs();
    let used_days = (now.saturating_sub(trial_start) / 86400) as i64;
    let left = TRIAL_DAYS - used_days;
    if left > 0 {
        LicenseStatus {
            state: "trial".into(),
            can_export: true,
            tier: "trial".into(),
            holder: String::new(),
            expires_at: trial_start + (TRIAL_DAYS as u64) * 86400,
            days_left: left,
            machine,
            features: vec!["trial".into()],
            message: format!("试用版，剩余 {left} 天"),
            trial_used_days: used_days,
        }
    } else {
        unavailable("trial_expired", &machine, "试用期已结束，请导入许可证继续使用。",
            "trial".into(), String::new())
    }
}

fn unavailable(state: &str, machine: &str, message: &str, tier: String, holder: String) -> LicenseStatus {
    LicenseStatus {
        state: state.into(),
        can_export: false,
        tier,
        holder,
        expires_at: 0,
        days_left: 0,
        machine: machine.to_string(),
        features: vec![],
        message: message.to_string(),
        trial_used_days: 0,
    }
}

fn read_trial_start() -> u64 {
    let path = trial_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(value) = raw.trim().parse::<u64>() {
            return value;
        }
    }
    let now = now_secs();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(&path, now.to_string());
    now
}

fn clock_rollback(expires_at: u64, machine: &str) -> Option<LicenseStatus> {
    let last: u64 = fs::read_to_string(timestamp_path()).ok()?.trim().parse().ok()?;
    let tolerance = (CLOCK_ROLLBACK_TOLERANCE_HOURS as u64) * 3600;
    if now_secs() + tolerance < last {
        return Some(LicenseStatus {
            state: "clock_rollback".into(),
            can_export: false,
            tier: "unknown".into(),
            holder: String::new(),
            expires_at,
            days_left: 0,
            machine: machine.to_string(),
            features: vec![],
            message: "检测到系统时间异常（可能被回拨），请校准时间后重试。".into(),
            trial_used_days: 0,
        });
    }
    None
}

/// 导入许可证：验签 + 机器匹配都通过才落盘。
pub fn import_license(raw: &str) -> Result<LicenseStatus, String> {
    let file: LicenseFile =
        serde_json::from_str(raw).map_err(|e| format!("许可证格式不正确：{e}"))?;
    let payload = decode_payload(&file.payload).ok_or_else(|| "许可证载荷无法解析".to_string())?;
    match verify_signature(&file.payload, &file.signature) {
        Some(true) => {}
        Some(false) => return Err("许可证签名校验失败，文件可能被篡改".to_string()),
        None => return Err("当前版本未内置授权公钥，无法导入许可证".to_string()),
    }
    if payload.machine != machine_fingerprint() {
        return Err("许可证与本机不匹配，请联系供应商重新签发".to_string());
    }
    let dir = license_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建许可目录 {}：{e}", dir.display()))?;
    fs::write(dir.join("license.json"), raw.as_bytes())
        .map_err(|e| format!("无法写入许可证 {}：{e}", dir.join("license.json").display()))?;
    let _ = fs::write(timestamp_path(), now_secs().to_string());
    Ok(load_status())
}

pub fn remove_license() -> Result<(), String> {
    let path = license_dir().join("license.json");
    if path.exists() {
        fs::remove_file(path).map_err(|e| format!("无法删除许可证：{e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use std::sync::{Mutex, MutexGuard};

    /// 三个联调测试都会写同一份 license.json，串行化避免互相覆盖。
    static LICENSE_FILE_LOCK: Mutex<()> = Mutex::new(());

    fn license_file_guard() -> MutexGuard<'static, ()> {
        LICENSE_FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner())
    }

    #[test]
    fn fingerprint_is_stable_and_32_chars() {
        let a = machine_fingerprint();
        assert_eq!(a, machine_fingerprint());
        assert_eq!(a.len(), 32);
    }

    #[test]
    fn signature_roundtrip_with_random_key() {
        let signing = SigningKey::from_bytes(&[7u8; 32]);
        let payload = LicensePayload {
            id: "LIC-TEST".into(),
            holder: "测试用户".into(),
            tier: "personal".into(),
            machine: machine_fingerprint(),
            issued_at: 1_700_000_000,
            expires_at: 0,
            features: vec!["export".into()],
            note: String::new(),
        };
        let encoded = STANDARD.encode(serde_json::to_vec(&payload).unwrap());
        let signature = signing.sign(encoded.as_bytes());
        let sig_b64 = STANDARD.encode(signature.to_bytes());
        let verifying = signing.verifying_key();
        let raw = STANDARD.decode(&sig_b64).unwrap();
        let bytes: [u8; 64] = raw.as_slice().try_into().unwrap();
        assert!(verifying
            .verify(encoded.as_bytes(), &Signature::from_bytes(&bytes))
            .is_ok());
        // 改动 base64 载荷中的一个字符必须验签失败
        let mut chars: Vec<char> = encoded.chars().collect();
        let index = chars.len() / 2;
        chars[index] = if chars[index] == 'A' { 'B' } else { 'A' };
        let tampered: String = chars.into_iter().collect();
        assert_ne!(tampered, encoded);
        assert!(verifying
            .verify(tampered.as_bytes(), &Signature::from_bytes(&bytes))
            .is_err());
    }

    #[test]
    fn payload_roundtrip() {
        let payload = LicensePayload {
            id: "LIC-001".into(),
            holder: "测试".into(),
            tier: "personal".into(),
            machine: "abcd".into(),
            issued_at: 1,
            expires_at: 2,
            features: vec!["export".into()],
            note: String::new(),
        };
        let encoded = STANDARD.encode(serde_json::to_vec(&payload).unwrap());
        let decoded = decode_payload(&encoded).unwrap();
        assert_eq!(decoded.id, "LIC-001");
        assert_eq!(decoded.features, vec!["export".to_string()]);
    }

    /// 可选的真实发证端联调测试：把环境变量 TECHWRITER_TEST_LICENSE 指向
    /// `tools/license-issuer` 产出的许可证文件后运行 `cargo test`，即可用 App 的
    /// 真实导入路径（验签 + 机器绑定 + 落盘）验证整条发证链路。
    #[test]
    fn real_license_from_env_imports_and_clears() {
        let Ok(path) = std::env::var("TECHWRITER_TEST_LICENSE") else {
            return;
        };
        let _guard = license_file_guard();
        let raw = fs::read_to_string(&path).expect("读取许可证文件失败");
        let status = import_license(&raw).expect("导入许可证失败");
        assert_eq!(status.state, "licensed");
        assert!(status.can_export);
        assert!(status.days_left > 0);
        assert!(!status.tier.is_empty());
        remove_license().expect("清除许可证失败");
        assert_ne!(load_status().state, "licensed");
        // 篡改一个字符必须验签失败
        let mut tampered = raw.clone();
        if let Some(index) = tampered.find("\"payload\": \"").map(|i| i + 12) {
            let ch = tampered.as_bytes()[index];
            let replacement = if ch == b'A' { 'B' } else { 'A' };
            tampered.replace_range(index..index + 1, &replacement.to_string());
            assert!(import_license(&tampered).is_err());
        }
    }

    /// 可选：一张「签名合法但机器不匹配」的许可证必须被 App 拒绝导入。
    #[test]
    fn real_license_for_other_machine_is_rejected() {
        let Ok(path) = std::env::var("TECHWRITER_TEST_LICENSE_REJECT") else {
            return;
        };
        let _guard = license_file_guard();
        let raw = fs::read_to_string(&path).expect("读取许可证文件失败");
        let err = import_license(&raw).expect_err("机器不匹配的许可证必须被拒绝");
        assert!(err.contains("不匹配"), "错误信息应提示机器不匹配：{err}");
    }

    /// 可选：过期的许可证可以落盘，但状态必须是 expired 且不允许导出。
    #[test]
    fn real_expired_license_reports_expired() {
        let Ok(path) = std::env::var("TECHWRITER_TEST_LICENSE_EXPIRED") else {
            return;
        };
        let _guard = license_file_guard();
        let raw = fs::read_to_string(&path).expect("读取许可证文件失败");
        let status = import_license(&raw).expect("过期许可证应可写入，仅状态为过期");
        assert_eq!(status.state, "expired");
        assert!(!status.can_export);
        remove_license().ok();
    }

    #[test]
    fn trial_state_never_grants_license() {
        let status = load_status();
        assert!(matches!(status.state.as_str(), "trial" | "licensed" | "trial_expired" | "invalid" | "expired" | "machine_mismatch"));
        if status.state != "licensed" {
            assert!(status.tier != "enterprise");
        }
    }
}
