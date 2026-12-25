//! AI configuration is loaded and unsealed only inside the native process.
//! A saved secret is a reference scoped to its existing destination, never
//! a value that the settings UI can silently carry to another server.
use super::{AgentConfig, McpServerConfig};
use crate::{document_io, secret_store};
use serde_json::Value;
use std::{collections::BTreeMap, fs, path::Path, sync::Mutex};
use zeroize::{Zeroize, Zeroizing};

const PURPOSE: &[u8] = b"DigWriter AI configuration v2";
const FORMAT: &str = "digwriter.agent.config.v2";
const KEEP: &str = "__DW_PROTECTED_VALUE__";
static IO: Mutex<()> = Mutex::new(());

fn private(config: &AgentConfig) -> bool {
    !config.api_key.is_empty()
        || config.mcp_servers.iter().any(|s| {
            !s.env.is_empty() || !s.headers.is_empty() || !s.args.is_empty() || s.url.contains('?')
        })
}

fn encode(plain: &str) -> Result<String, String> {
    let blob = secret_store::seal(plain, PURPOSE)?;
    let check = Zeroizing::new(secret_store::unseal(&blob, PURPOSE)?);
    if check.as_str() != plain {
        return Err("AI 配置保护校验失败，已保留原件".into());
    }
    Ok(serde_json::json!({"format":FORMAT,"data":blob}).to_string())
}
fn decode(raw: &str) -> Result<(AgentConfig, bool), String> {
    let value: Value = serde_json::from_str(raw).map_err(|_| "AI 配置文件损坏，未修改原件")?;
    let legacy = value.get("format").is_none();
    let config: AgentConfig = if legacy {
        if !value.is_object() {
            return Err("无法读取旧版 AI 配置".into());
        }
        serde_json::from_value(value).map_err(|_| "旧版 AI 配置格式有误")?
    } else {
        if value.get("format").and_then(Value::as_str) != Some(FORMAT) {
            return Err("未知的 AI 配置版本，已保留原件".into());
        }
        let blob = value
            .get("data")
            .and_then(Value::as_str)
            .ok_or("AI 配置缺少受保护内容")?;
        let text = Zeroizing::new(secret_store::unseal(blob, PURPOSE)?);
        serde_json::from_str(&text).map_err(|_| "AI 配置格式有误，未修改原件")?
    };
    Ok((config, legacy))
}
fn read_unlocked(path: &Path) -> Result<AgentConfig, String> {
    let text = match fs::read_to_string(path) {
        Ok(t) => Zeroizing::new(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(AgentConfig::default()),
        Err(e) => return Err(format!("读取 AI 配置失败，{e}")),
    };
    let (config, legacy) = decode(&text)?;
    if legacy && cfg!(windows) {
        // Verify both the encrypted bytes and the on-disk backup before
        // replacing the legacy file. Never create another plaintext copy.
        let protected = encode(&text)?;
        let backup = path.with_extension("pre-v2.protected");
        if !backup.try_exists().map_err(|e| e.to_string())? {
            document_io::atomic(&backup, protected.as_bytes())?;
        }
        let before = fs::read_to_string(&backup).map_err(|e| format!("读取 AI 备份失败，{e}"))?;
        if decode(&before)?.1 {
            return Err("配置备份格式有误，未修改原件".into());
        }
        let raw: Value = serde_json::from_str(&before).map_err(|_| "配置备份损坏")?;
        let verified = Zeroizing::new(secret_store::unseal(
            raw["data"].as_str().unwrap_or(""),
            PURPOSE,
        )?);
        if *verified != *text {
            return Err("原配置与已有备份不一致，已暂停迁移".into());
        }
        let latest = Zeroizing::new(fs::read_to_string(path).map_err(|e| e.to_string())?);
        if *latest != *text {
            return Err("迁移期间 AI 配置发生变化，请重新打开".into());
        }
        document_io::atomic(path, protected.as_bytes())?;
    }
    Ok(config)
}

pub(super) fn read(path: &Path) -> Result<AgentConfig, String> {
    let _guard = IO.lock().map_err(|_| "AI 配置忙")?;
    read_unlocked(path)
}

fn server_id(s: &McpServerConfig) -> (&str, &str, &str, &str, &[String]) {
    (&s.name, &s.transport, &s.url, &s.command, &s.args)
}
fn restore_map(
    next: &mut BTreeMap<String, String>,
    old: Option<&BTreeMap<String, String>>,
) -> Result<(), String> {
    for (name, value) in next {
        if value == KEEP {
            *value = old
                .and_then(|map| map.get(name))
                .cloned()
                .ok_or("MCP 服务或启动参数有变，请重新填写敏感字段")?;
        }
    }
    Ok(())
}

pub(super) fn masked(mut cfg: AgentConfig) -> AgentConfig {
    fn hide(value: &mut String) {
        if !value.is_empty() {
            value.zeroize();
            value.push_str(KEEP);
        }
    }
    hide(&mut cfg.api_key);
    for server in &mut cfg.mcp_servers {
        for value in server.headers.values_mut().chain(server.env.values_mut()) {
            hide(value);
        }
    }
    cfg
}
pub(super) fn write(path: &Path, mut cfg: AgentConfig) -> Result<AgentConfig, String> {
    let _guard = IO.lock().map_err(|_| "AI 配置忙")?;
    let previous = read_unlocked(path)?;
    let executable_changed = cfg.dsh_path.trim() != previous.dsh_path.trim();
    if cfg.api_key == KEEP {
        if executable_changed
            || cfg.base_url.trim().trim_end_matches('/')
                != previous.base_url.trim().trim_end_matches('/')
        {
            return Err("模型服务地址或 DSH 路径已变更，请重新输入或清除 API 密钥".into());
        }
        cfg.api_key = previous.api_key;
    }
    for next in &mut cfg.mcp_servers {
        let prior = previous
            .mcp_servers
            .iter()
            .find(|s| !executable_changed && server_id(s) == server_id(next));
        restore_map(&mut next.env, prior.map(|s| &s.env))?;
        restore_map(&mut next.headers, prior.map(|s| &s.headers))?;
    }
    cfg.validate()?;
    let raw = Zeroizing::new(serde_json::to_string(&cfg).map_err(|_| "AI 配置序列化失败")?);
    if cfg!(windows) || private(&cfg) {
        document_io::atomic(path, encode(&raw)?.as_bytes())?;
    } else {
        document_io::atomic(path, raw.as_bytes())?;
    }
    Ok(masked(cfg))
}

// Keep MCP secrets (including stdio arguments) out of generated YAML.
pub(super) fn variable(server: &McpServerConfig, field: &str, index: usize) -> String {
    use sha2::{Digest, Sha256};
    format!(
        "DW_MCP_{:x}_{field}_{index}",
        Sha256::digest(server.name.as_bytes())
    )
}

pub(super) fn bind_mcp(command: &mut tokio::process::Command, cfg: &AgentConfig) {
    for s in cfg.mcp_servers.iter().filter(|s| s.enabled) {
        for (kind, list) in [("ENV", &s.env), ("HEADER", &s.headers)] {
            for (index, v) in list.values().enumerate() {
                command.env(variable(s, kind, index), v);
            }
        }
        for (index, v) in s.args.iter().enumerate() {
            command.env(variable(s, "ARG", index), v);
        }
        if s.url.contains('?') {
            command.env(variable(s, "URL", 0), &s.url);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;
    fn fixture() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("dw-settings-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir.join("config.json")
    }
    #[cfg(windows)]
    #[test]
    fn protects_legacy_values_and_cannot_move_saved_credentials() {
        let path = fixture();
        let cfg = AgentConfig {
            api_key: "generated-placeholder".into(),
            mcp_servers: vec![McpServerConfig {
                name: "board".into(),
                url: "https://example.invalid/board".into(),
                headers: BTreeMap::from([("X-Test".into(), "lab-value".into())]),
                ..Default::default()
            }],
            ..Default::default()
        };
        fs::write(&path, serde_json::to_vec(&cfg).unwrap()).unwrap();
        let masked = masked(read(&path).unwrap());
        let backup = path.with_extension("pre-v2.protected");
        for data in [
            fs::read_to_string(&path).unwrap(),
            fs::read_to_string(&backup).unwrap(),
            serde_json::to_string(&masked).unwrap(),
        ] {
            assert!(!data.contains("generated-placeholder") && !data.contains("lab-value"));
        }
        assert_eq!(read(&backup).unwrap().api_key, cfg.api_key);
        let mut changed = masked.clone();
        changed.base_url = "https://example.invalid/changed".into();
        assert!(write(&path, changed).is_err());
        let mut changed = masked.clone();
        changed.dsh_path = "D:/fixture/dsh.cmd".into();
        assert!(write(&path, changed.clone()).is_err());
        changed.api_key.clear();
        assert!(write(&path, changed).is_err());
        let mut changed = masked.clone();
        changed.mcp_servers[0].url.push_str("/other");
        assert!(write(&path, changed).is_err());
        write(&path, masked).unwrap();
        let actual = read(&path).unwrap();
        assert_eq!(actual.api_key, cfg.api_key);
        assert_eq!(actual.mcp_servers[0].headers, cfg.mcp_servers[0].headers);
        fs::remove_file(backup).unwrap();
        fs::remove_file(&path).unwrap();
        fs::remove_dir(path.parent().unwrap()).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn inconsistent_backup_leaves_both_versions_in_place() {
        let path = fixture();
        let backup = path.with_extension("pre-v2.protected");
        let earlier = encode("{}").unwrap();
        fs::write(&backup, &earlier).unwrap();
        let latest = r#"{"modelId":"generated"}"#;
        fs::write(&path, latest).unwrap();
        assert!(read(&path).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), latest);
        assert_eq!(fs::read_to_string(&backup).unwrap(), earlier);
        fs::remove_file(backup).unwrap();
        fs::remove_file(&path).unwrap();
        fs::remove_dir(path.parent().unwrap()).unwrap();
    }
    #[test]
    fn damaged_file_is_not_silently_overwritten() {
        let path = fixture();
        fs::write(&path, "{").unwrap();
        assert!(write(&path, AgentConfig::default()).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{");
        fs::remove_file(&path).unwrap();
        fs::remove_dir(path.parent().unwrap()).unwrap();
    }
}
