//! TechWriter 授权发证工具（离线 Ed25519 许可证签发端）。
//!
//! 与 App 端 `src-tauri/src/license.rs` 的校验逻辑一一对应：
//! - 许可文件格式：`{ "payload": base64(payload JSON), "signature": base64(Ed25519 签名) }`
//! - 签名对象是 **payload 的 base64 字符串**（App 端按字节验签，改一个字符即失败）
//! - payload 绑定机器指纹，App 端只认与本机一致且验签通过的许可证
//!
//! 常用命令：
//!   license-issuer init                       生成发证私钥（只需执行一次，务必备份）
//!   license-issuer issue --machine <机器码> --holder 张三 --tier team --days 365
//!   license-issuer verify license-xxx.json    校验许可证并核对 App 内置公钥
//!   license-issuer patch                      把本机公钥写回 App 源码
//!   license-issuer machine                    显示本机机器码（自测用）
//!   license-issuer                            进入交互向导

use base64::{engine::general_purpose::STANDARD, Engine as _};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/* ---------- 等级 / 时长预设 ---------- */

/// (代码, 显示名, 默认天数(0=永久), 默认功能位)
const TIERS: [(&str, &str, i64, &str); 3] = [
    ("personal", "个人版", 365, "export"),
    ("team", "团队版", 365, "export,batch"),
    ("enterprise", "企业版", 0, "export,batch,api"),
];

fn tier_preset(code: &str) -> Option<(&'static str, &'static str, i64, &'static str)> {
    TIERS.iter()
        .find(|(c, ..)| *c == code)
        .map(|(c, name, days, features)| (*c, *name, *days, *features))
}

/* ---------- 数据结构（字段名必须与 App 端一致） ---------- */

#[derive(Serialize, Deserialize)]
struct KeyFile {
    version: u32,
    created_at: u64,
    public_key: String,
    seed: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct LicensePayload {
    id: String,
    #[serde(default)]
    holder: String,
    tier: String,
    machine: String,
    issued_at: u64,
    #[serde(default)]
    expires_at: u64,
    #[serde(default)]
    features: Vec<String>,
    #[serde(default)]
    note: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct LicenseFile {
    payload: String,
    signature: String,
}

/* ---------- 基础工具 ---------- */

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if text.len() % 2 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(text.len() / 2);
    for i in (0..text.len()).step_by(2) {
        out.push(u8::from_str_radix(text.get(i..i + 2)?, 16).ok()?);
    }
    Some(out)
}

/// Unix 秒 → (年, 月, 日)，按 UTC 计算（Howard Hinnant civil_from_days 算法）。
fn civil_date(ts: u64) -> (i64, u32, u32) {
    let days = (ts / 86400) as i64;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn date_str(ts: u64) -> String {
    if ts == 0 {
        return "永久".to_string();
    }
    let (y, m, d) = civil_date(ts);
    format!("{y:04}-{m:02}-{d:02}")
}

fn today_compact() -> String {
    let (y, m, d) = civil_date(now_secs());
    format!("{y:04}{m:02}{d:02}")
}

/// 机器指纹：与 App 端 `license::machine_fingerprint` 完全相同的算法。
fn machine_fingerprint() -> String {
    let mut parts: Vec<String> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ};
        use winreg::RegKey;
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        if let Ok(key) = hklm
            .open_subkey_with_flags("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0", KEY_READ)
        {
            if let Ok(id) = key.get_value::<String, _>("ProcessorNameString") {
                parts.push(id.trim().to_string());
            }
        }
        if let Ok(key) = hklm.open_subkey_with_flags("HARDWARE\\DESCRIPTION\\System\\BIOS", KEY_READ) {
            for name in ["SystemManufacturer", "SystemProductName", "BaseBoardProduct"] {
                if let Ok(value) = key.get_value::<String, _>(name) {
                    parts.push(value.trim().to_string());
                }
            }
        }
        if let Ok(key) =
            hklm.open_subkey_with_flags("SYSTEM\\CurrentControlSet\\Services\\Disk\\Enum", KEY_READ)
        {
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
    hex(&digest[..16])
}

fn normalize_machine(code: &str) -> Result<String, String> {
    let cleaned: String = code
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_lowercase();
    if cleaned.len() != 32 || from_hex(&cleaned).is_none() {
        return Err(format!(
            "机器码格式不正确（应为 32 位十六进制字符），收到：{cleaned}"
        ));
    }
    Ok(cleaned)
}

/* ---------- 密钥文件 ---------- */

fn default_key_path() -> PathBuf {
    if let Ok(custom) = std::env::var("TECHWRITER_ISSUER_KEY") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    // 默认放在工具目录下的 keys/（已在 .gitignore 中排除），方便随项目一起备份与迁移。
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("keys")
        .join("issuer-key.json")
}

fn key_path(args: &Args) -> PathBuf {
    args.get("key").map(PathBuf::from).unwrap_or_else(default_key_path)
}

fn load_signing_key(path: &Path) -> Result<SigningKey, String> {
    let raw = fs::read_to_string(path).map_err(|_| {
        format!(
            "未找到发证私钥：{}\n请先执行 `license-issuer init` 生成密钥对。",
            path.display()
        )
    })?;
    let file: KeyFile =
        serde_json::from_str(&raw).map_err(|e| format!("密钥文件格式不正确：{e}"))?;
    let seed = from_hex(&file.seed).ok_or_else(|| "密钥文件中的 seed 无法解析".to_string())?;
    let seed: [u8; 32] = seed
        .as_slice()
        .try_into()
        .map_err(|_| "密钥 seed 长度应为 32 字节".to_string())?;
    Ok(SigningKey::from_bytes(&seed))
}

fn pub_hex(key: &SigningKey) -> String {
    hex(key.verifying_key().as_bytes())
}

/* ---------- App 源码公钥解析 / 回写 ---------- */

fn default_app_source() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("src-tauri")
        .join("src")
        .join("license.rs")
}

fn parse_app_public_key(source: &Path) -> Result<String, String> {
    let text = fs::read_to_string(source)
        .map_err(|e| format!("无法读取 App 源码 {}：{e}", source.display()))?;
    let start = text
        .find("let parts = [")
        .ok_or_else(|| "App 源码中未找到 `let parts = [` 公钥定义".to_string())?;
    let tail = &text[start..];
    let end = tail
        .find("];")
        .ok_or_else(|| "App 源码公钥定义缺少结尾 `];`".to_string())?;
    let block = &tail[..end];
    let mut joined = String::new();
    for piece in block.split('"').skip(1).step_by(2) {
        joined.push_str(piece.trim());
    }
    if joined.len() != 64 || from_hex(&joined).is_none() {
        return Err(format!("App 源码公钥不是 32 字节十六进制：{joined}"));
    }
    Ok(joined)
}

fn patch_app_public_key(source: &Path, public_hex: &str) -> Result<(), String> {
    let text = fs::read_to_string(source)
        .map_err(|e| format!("无法读取 App 源码 {}：{e}", source.display()))?;
    let start = text
        .find("let parts = [")
        .ok_or_else(|| "App 源码中未找到 `let parts = [` 公钥定义".to_string())?;
    let tail = &text[start..];
    let end = tail
        .find("];")
        .ok_or_else(|| "App 源码公钥定义缺少结尾 `];`".to_string())?;
    let end = start + end + 2;
    let new_block = format!(
        "let parts = [\n        \"{}\", \"{}\",\n        \"{}\", \"{}\",\n    ];",
        &public_hex[0..16],
        &public_hex[16..32],
        &public_hex[32..48],
        &public_hex[48..64]
    );
    let mut updated = String::with_capacity(text.len());
    updated.push_str(&text[..start]);
    updated.push_str(&new_block);
    updated.push_str(&text[end..]);
    fs::write(source, updated).map_err(|e| format!("写入 App 源码失败：{e}"))?;
    Ok(())
}

/* ---------- 参数解析 ---------- */

struct Args {
    pos: Vec<String>,
    flags: Vec<(String, String)>,
}

impl Args {
    fn parse(list: &[String]) -> Args {
        let mut pos = Vec::new();
        let mut flags = Vec::new();
        let mut i = 0;
        while i < list.len() {
            let item = &list[i];
            if let Some(name) = item.strip_prefix("--") {
                if let Some((k, v)) = name.split_once('=') {
                    flags.push((k.to_string(), v.to_string()));
                    i += 1;
                    continue;
                }
                if let Some(next) = list.get(i + 1) {
                    if !next.starts_with("--") {
                        flags.push((name.to_string(), next.clone()));
                        i += 2;
                        continue;
                    }
                }
                flags.push((name.to_string(), String::new()));
                i += 1;
            } else {
                pos.push(item.clone());
                i += 1;
            }
        }
        Args { pos, flags }
    }

    fn get(&self, name: &str) -> Option<String> {
        self.flags
            .iter()
            .rev()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
    }

    fn has(&self, name: &str) -> bool {
        self.flags.iter().any(|(k, _)| k == name)
    }
}

/* ---------- 交互输入 ---------- */

fn ask(prompt: &str, default: Option<&str>) -> String {
    match default {
        Some(d) if !d.is_empty() => print!("{prompt} [{d}]: "),
        _ => print!("{prompt}: "),
    }
    let _ = io::stdout().flush();
    let mut line = String::new();
    if io::stdin().read_line(&mut line).is_err() {
        return default.unwrap_or("").to_string();
    }
    let value = line.trim().to_string();
    if value.is_empty() {
        default.unwrap_or("").to_string()
    } else {
        value
    }
}

fn banner() {
    println!("╔══════════════════════════════════════════════════╗");
    println!("║   TechWriter 授权发证工具（离线 Ed25519 许可证）  ║");
    println!("╚══════════════════════════════════════════════════╝");
}

/* ---------- 子命令：init ---------- */

fn cmd_init(args: &Args) -> i32 {
    let path = key_path(args);
    if path.exists() && !args.has("force") {
        println!("发证私钥已存在：{}", path.display());
        println!("如需重新生成请加 --force（注意：旧私钥签发的许可证将全部失效）。");
        return 1;
    }
    let mut seed = [0u8; 32];
    if let Err(e) = getrandom::getrandom(&mut seed) {
        eprintln!("无法获取系统随机数：{e}");
        return 1;
    }
    let key = SigningKey::from_bytes(&seed);
    let file = KeyFile {
        version: 1,
        created_at: now_secs(),
        public_key: pub_hex(&key),
        seed: hex(&seed),
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(&file).unwrap_or_default();
    if let Err(e) = fs::write(&path, json) {
        eprintln!("写入私钥失败：{e}");
        return 1;
    }
    println!("已生成发证密钥对：{}", path.display());
    println!("  公钥：{}", file.public_key);
    println!("  注意：私钥即发证权，请备份到离线介质，切勿提交到代码仓库或发给他人。");
    println!();

    let source = args
        .get("app-source")
        .map(PathBuf::from)
        .unwrap_or_else(default_app_source);
    match parse_app_public_key(&source) {
        Ok(current) if current == file.public_key => {
            println!("App 内置公钥已与本次密钥匹配，无需回写。");
        }
        Ok(current) => {
            println!("App 内置公钥与本次密钥不一致：");
            println!("  App 当前：{current}");
            println!("  本机密钥：{}", file.public_key);
            if args.has("patch") {
                match patch_app_public_key(&source, &file.public_key) {
                    Ok(()) => println!("已回写到 {}，请重新编译 App。", source.display()),
                    Err(e) => eprintln!("回写失败：{e}"),
                }
            } else {
                println!("可执行 `license-issuer patch` 自动回写，或手动粘贴：");
                print_pub_parts(&file.public_key);
            }
        }
        Err(e) => println!("（未能读取 App 源码公钥：{e}）"),
    }
    0
}

fn print_pub_parts(public_hex: &str) {
    println!("    let parts = [");
    println!(
        "        \"{}\", \"{}\",",
        &public_hex[0..16],
        &public_hex[16..32]
    );
    println!(
        "        \"{}\", \"{}\",",
        &public_hex[32..48],
        &public_hex[48..64]
    );
    println!("    ];");
}

/* ---------- 子命令：patch ---------- */

fn cmd_patch(args: &Args) -> i32 {
    let key = match load_signing_key(&key_path(args)) {
        Ok(k) => k,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let source = args
        .get("app-source")
        .map(PathBuf::from)
        .unwrap_or_else(default_app_source);
    let public = pub_hex(&key);
    if let Err(e) = patch_app_public_key(&source, &public) {
        eprintln!("{e}");
        return 1;
    }
    match parse_app_public_key(&source) {
        Ok(check) if check == public => {
            println!("已回写公钥到 {}，请重新编译 App 后生效。", source.display());
            0
        }
        Ok(check) => {
            eprintln!("回写后校验不一致：源码 {check} / 密钥 {public}");
            1
        }
        Err(e) => {
            eprintln!("回写后无法解析：{e}");
            1
        }
    }
}

/* ---------- 子命令：show ---------- */

fn cmd_show(args: &Args) -> i32 {
    let path = key_path(args);
    let key = match load_signing_key(&path) {
        Ok(k) => k,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let public = pub_hex(&key);
    println!("密钥文件：{}", path.display());
    println!("公钥：{public}");
    let source = args
        .get("app-source")
        .map(PathBuf::from)
        .unwrap_or_else(default_app_source);
    match parse_app_public_key(&source) {
        Ok(app) if app == public => println!("状态：与 App 内置公钥一致 ✔"),
        Ok(app) => {
            println!("状态：与 App 内置公钥不一致 ✘");
            println!("  App 当前：{app}");
            println!("  可执行 `license-issuer patch` 回写。");
        }
        Err(e) => println!("状态：无法读取 App 源码公钥（{e}）"),
    }
    0
}

/* ---------- 子命令：issue ---------- */

fn cmd_issue(args: &Args, interactive: bool) -> i32 {
    let key_file = key_path(args);
    let key = match load_signing_key(&key_file) {
        Ok(k) => k,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };

    let mut machine = args.get("machine").unwrap_or_default();
    if machine.is_empty() && interactive {
        println!("（机器码可在 App「帮助与关于 → 授权」中复制）");
        machine = ask("机器码", None);
    }
    let machine = match normalize_machine(&machine) {
        Ok(m) => m,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };

    let mut holder = args.get("holder").unwrap_or_default();
    if holder.is_empty() && interactive {
        holder = ask("授权对象（公司/个人）", None);
    }
    if holder.is_empty() {
        holder = "未署名".to_string();
    }

    let mut tier = args.get("tier").unwrap_or_default().to_lowercase();
    if tier.is_empty() && interactive {
        println!("等级：");
        for (i, (code, name, days, features)) in TIERS.iter().enumerate() {
            let life = if *days == 0 {
                "默认永久".to_string()
            } else {
                format!("默认 {days} 天")
            };
            println!("  {}) {name}（{code}，{life}，功能 {features}）", i + 1);
        }
        let choice = ask("请选择等级", Some("1"));
        tier = match choice.trim() {
            "1" | "personal" => "personal".to_string(),
            "2" | "team" => "team".to_string(),
            "3" | "enterprise" => "enterprise".to_string(),
            other => other.to_lowercase(),
        };
    }
    if tier.is_empty() {
        tier = "personal".to_string();
    }
    let (_code, tier_name, default_days, default_features) = match tier_preset(&tier) {
        Some(v) => v,
        None => {
            eprintln!("未知等级：{tier}（可选 personal / team / enterprise）");
            return 1;
        }
    };

    let mut days: i64 = if args.has("permanent") {
        0
    } else {
        match args.get("days") {
            Some(v) => match v.trim().parse::<i64>() {
                Ok(n) if n >= 0 => n,
                _ => {
                    eprintln!("--days 需要非负整数（0 表示永久）");
                    return 1;
                }
            },
            None if interactive => {
                let hint = if default_days == 0 {
                    "永久"
                } else {
                    "365 天"
                };
                let input = ask(
                    "授权时长（1=30天 2=90天 3=180天 4=365天 5=永久 6=自定义天数）",
                    Some("4"),
                );
                match input.trim() {
                    "1" => 30,
                    "2" => 90,
                    "3" => 180,
                    "4" => 365,
                    "5" => 0,
                    "6" => ask("自定义天数（0 表示永久）", Some(hint))
                        .trim()
                        .parse::<i64>()
                        .unwrap_or(default_days),
                    other => other.parse::<i64>().unwrap_or(default_days),
                }
            }
            None => default_days,
        }
    };
    if days < 0 {
        days = 0;
    }

    let features: Vec<String> = match args.get("features") {
        Some(v) => v
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect(),
        None => default_features
            .split(',')
            .map(|s| s.trim().to_string())
            .collect(),
    };

    let note = args.get("note").unwrap_or_default();
    // 补签：--backdate N 表示按 N 天前签发（续签/补单场景，也让过期逻辑可测）。
    let backdate: u64 = args
        .get("backdate")
        .and_then(|v| v.trim().parse::<i64>().ok())
        .filter(|n| *n > 0)
        .map(|n| n as u64)
        .unwrap_or(0);
    let issued_at = now_secs().saturating_sub(backdate * 86400);
    let expires_at = if days == 0 { 0 } else { issued_at + (days as u64) * 86400 };
    let id = match args.get("id") {
        Some(v) if !v.trim().is_empty() => v.trim().to_string(),
        _ => format!("LIC-{}-{}", today_compact(), &machine[..6].to_uppercase()),
    };

    let payload = LicensePayload {
        id: id.clone(),
        holder: holder.clone(),
        tier: tier.clone(),
        machine: machine.clone(),
        issued_at,
        expires_at,
        features: features.clone(),
        note: note.clone(),
    };
    let payload_json = match serde_json::to_vec(&payload) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("序列化载荷失败：{e}");
            return 1;
        }
    };
    let encoded = STANDARD.encode(payload_json);
    let signature = key.sign(encoded.as_bytes());
    let license = LicenseFile {
        payload: encoded,
        signature: STANDARD.encode(signature.to_bytes()),
    };

    // 签发前后都核对 App 内置公钥，避免发出一张 App 永远认不了的许可证。
    let source = args
        .get("app-source")
        .map(PathBuf::from)
        .unwrap_or_else(default_app_source);
    let mut pubkey_ok = true;
    match parse_app_public_key(&source) {
        Ok(app_pub) => {
            if app_pub != pub_hex(&key) {
                pubkey_ok = false;
                eprintln!("⚠ App 内置公钥与本机发证私钥不匹配，此许可证导入 App 会验签失败。");
                eprintln!("  请执行 `license-issuer patch` 后重新编译 App（或加 --force 强制签发）。");
                if !args.has("force") && interactive {
                    let go = ask("仍要继续签发？(y/N)", Some("N"));
                    if !go.eq_ignore_ascii_case("y") {
                        return 1;
                    }
                }
            }
        }
        Err(e) => println!("（未能核对 App 内置公钥：{e}）"),
    }

    let out = args.get("out").map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(format!(
            "license-{}-{}-{}.json",
            &machine[..8],
            tier,
            today_compact()
        ))
    });
    let text = serde_json::to_string_pretty(&license).unwrap_or_default();
    if let Err(e) = fs::write(&out, text) {
        eprintln!("写入许可证失败：{e}");
        return 1;
    }

    println!();
    println!("许可证已签发：{}", out.display());
    println!("  编号：{id}");
    println!("  授权对象：{holder}");
    println!("  等级：{tier_name}（{tier}）");
    println!(
        "  时长：{}",
        if days == 0 {
            "永久".to_string()
        } else {
            format!("{days} 天")
        }
    );
    println!("  到期日：{}", date_str(expires_at));
    println!("  功能：{}", features.join(", "));
    println!("  机器码：{machine}");
    if !pubkey_ok {
        println!("  ⚠ 公钥未匹配 App，导入前请先 patch 并重新编译 App。");
    }
    println!();
    println!("把该 JSON 文件发给用户，在 App「帮助与关于 → 导入许可证」中导入即可。");

    if !args.has("no-log") {
        let log = key_file
            .parent()
            .map(|p| p.join("issuance-log.csv"))
            .unwrap_or_else(|| PathBuf::from("issuance-log.csv"));
        let header_needed = !log.exists();
        let line = format!(
            "{},{},{},{},{},{},{},{}\n",
            date_str(issued_at),
            id,
            holder.replace(',', " "),
            tier,
            days,
            date_str(expires_at),
            machine,
            out.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default()
        );
        if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&log) {
            if header_needed {
                let _ = file.write_all("签发日期,编号,授权对象,等级,天数,到期日,机器码,文件\n".as_bytes());
            }
            let _ = file.write_all(line.as_bytes());
        }
    }
    0
}

/* ---------- 子命令：verify ---------- */

fn cmd_verify(args: &Args) -> i32 {
    let file = match args.pos.first() {
        Some(v) => PathBuf::from(v),
        None => {
            eprintln!("用法：license-issuer verify <许可证文件>");
            return 1;
        }
    };
    let raw = match fs::read_to_string(&file) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("无法读取 {}：{e}", file.display());
            return 1;
        }
    };
    let license: LicenseFile = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("许可证格式不正确：{e}");
            return 1;
        }
    };
    let payload_bytes = match STANDARD.decode(license.payload.trim()) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("载荷 base64 无法解码：{e}");
            return 1;
        }
    };
    let payload: LicensePayload = match serde_json::from_slice(&payload_bytes) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("载荷 JSON 无法解析：{e}");
            return 1;
        }
    };

    let public_hex = match args.get("pub") {
        Some(v) => v.to_lowercase(),
        None => {
            let source = args
                .get("app-source")
                .map(PathBuf::from)
                .unwrap_or_else(default_app_source);
            match parse_app_public_key(&source) {
                Ok(v) => v,
                Err(e) => {
                    eprintln!("{e}");
                    return 1;
                }
            }
        }
    };
    let pub_bytes = match from_hex(&public_hex) {
        Some(v) => v,
        None => {
            eprintln!("公钥不是合法十六进制");
            return 1;
        }
    };
    let verifying = match VerifyingKey::from_bytes(
        &pub_bytes
            .as_slice()
            .try_into()
            .unwrap_or([0u8; 32]),
    ) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("公钥无法用于验签：{e}");
            return 1;
        }
    };
    let sig_bytes = match STANDARD.decode(license.signature.trim()) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("签名 base64 无法解码：{e}");
            return 1;
        }
    };
    let sig: [u8; 64] = match sig_bytes.as_slice().try_into() {
        Ok(v) => v,
        Err(_) => {
            eprintln!("签名长度不是 64 字节");
            return 1;
        }
    };
    let ok = verifying
        .verify(license.payload.trim().as_bytes(), &Signature::from_bytes(&sig))
        .is_ok();

    println!("文件：{}", file.display());
    println!("编号：{}", payload.id);
    println!("授权对象：{}", payload.holder);
    println!("等级：{}", payload.tier);
    println!("到期日：{}", date_str(payload.expires_at));
    println!("功能：{}", payload.features.join(", "));
    println!("绑定机器码：{}", payload.machine);
    println!("验签结果（按 App 内置公钥）：{}", if ok { "通过 ✔" } else { "失败 ✘" });
    if !ok {
        return 1;
    }
    let current = machine_fingerprint();
    println!(
        "机器绑定：{}",
        if payload.machine == current {
            "与本机一致（本机可直接导入）"
        } else {
            "非本机（正常，用户机器不同）"
        }
    );
    if payload.expires_at != 0 {
        let now = now_secs();
        if payload.expires_at <= now {
            println!("有效期状态：已过期 ✘");
            return 1;
        }
        println!(
            "有效期状态：剩余 {} 天 ✔",
            (payload.expires_at - now) / 86400
        );
    } else {
        println!("有效期状态：永久 ✔");
    }
    0
}

/* ---------- 向导 ---------- */

fn wizard() -> i32 {
    banner();
    println!("1) 签发许可证");
    println!("2) 查看密钥 / 公钥匹配状态");
    println!("3) 校验许可证文件");
    println!("4) 显示本机机器码");
    println!("5) 初始化发证密钥");
    println!("0) 退出");
    let choice = ask("请选择", Some("1"));
    let args = Args {
        pos: vec![],
        flags: vec![],
    };
    match choice.trim() {
        "1" => cmd_issue(&args, true),
        "2" => cmd_show(&args),
        "3" => {
            let file = ask("许可证文件路径", None);
            let mut a = Args {
                pos: vec![file],
                flags: vec![],
            };
            a.pos = a.pos.into_iter().filter(|s| !s.is_empty()).collect();
            if a.pos.is_empty() {
                println!("未提供文件路径。");
                return 1;
            }
            cmd_verify(&a)
        }
        "4" => {
            println!("本机机器码：{}", machine_fingerprint());
            0
        }
        "5" => cmd_init(&args),
        _ => 0,
    }
}

fn print_help() {
    banner();
    println!("用法：license-issuer <命令> [参数]");
    println!();
    println!("  init [--force] [--patch]        生成发证密钥对（--patch 同时把公钥写回 App）");
    println!("  issue                           签发许可证（无参数时进入交互向导）");
    println!("      --machine <32位hex>         用户机器码（App 授权面板可复制）");
    println!("      --holder <名称>             授权对象");
    println!("      --tier personal|team|enterprise  等级（personal/team 默认 365 天，enterprise 默认永久）");
    println!("      --days <N>                  有效天数，0 表示永久（优先于等级默认值）");
    println!("      --permanent                 等同于 --days 0");
    println!("      --backdate <N>              按 N 天前签发（补签/续签场景）");
    println!("      --features a,b              功能位（默认随等级）");
    println!("      --note <备注>               发证备注（写入载荷，不可篡改）");
    println!("      --out <路径>                输出文件（默认 license-机器码前8位-等级-日期.json）");
    println!("      --id <编号>                 自定义许可证编号");
    println!("      --key <路径>                指定私钥文件（默认 tools/license-issuer/keys/issuer-key.json）");
    println!("      --force                     公钥与 App 不匹配时仍强制签发");
    println!("      --no-log                    不写入 issuance-log.csv");
    println!("  verify <文件> [--pub <hex>]     按 App 内置公钥验签并检查有效期");
    println!("  patch [--app-source <路径>]     把本机私钥对应公钥写回 App 源码");
    println!("  show                            查看密钥与 App 公钥匹配状态");
    println!("  machine                         显示本机机器码（自测用）");
    println!();
    println!("交互向导：不带任何参数直接运行。");
}

fn main() {
    let list: Vec<String> = std::env::args().skip(1).collect();
    if list.is_empty() {
        std::process::exit(wizard());
    }
    let command = list[0].clone();
    let args = Args::parse(&list[1..]);
    let code = match command.as_str() {
        "init" => cmd_init(&args),
        "issue" => cmd_issue(&args, false),
        "verify" => cmd_verify(&args),
        "patch" => cmd_patch(&args),
        "show" | "key" => cmd_show(&args),
        "machine" => {
            println!("本机机器码：{}", machine_fingerprint());
            0
        }
        "help" | "-h" | "--help" => {
            print_help();
            0
        }
        other => {
            eprintln!("未知命令：{other}");
            print_help();
            1
        }
    };
    std::process::exit(code);
}
