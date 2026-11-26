//! Local user identity used for Git commits and collaboration labels.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Manager, State};

use crate::{canonical_workspace, display_path, log_line, timestamp_ms, AppState};

const PALETTE: [&str; 8] = [
    "#e06c75", "#61afef", "#98c379", "#e5c07b", "#c678dd", "#56b6c2", "#d19a66", "#7f9ccf",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub id: String,
    pub name: String,
    pub email: String,
    pub initials: String,
    pub color: String,
    pub created_at: u64,
}

impl UserProfile {
    fn repair(&mut self) {
        self.name = self.name.trim().to_string();
        if self.name.is_empty() {
            self.name = "本地用户".to_string();
        }
        self.email = self.email.trim().to_string();
        if self.initials.trim().is_empty() {
            self.initials = initials(&self.name);
        }
        self.initials = self.initials.chars().take(3).collect();
        if self.color.trim().is_empty() || !self.color.starts_with('#') {
            self.color = pick_color(&self.id);
        }
        if self.created_at == 0 {
            self.created_at = timestamp_ms() as u64;
        }
        if self.id.trim().is_empty() {
            self.id = uuid::Uuid::new_v4().to_string();
        }
    }
}

fn initials(name: &str) -> String {
    let mut chars = name.trim().chars();
    match chars.next() {
        None => "?".to_string(),
        Some(first) => {
            if first.is_ascii_alphabetic() {
                let mut out = String::new();
                out.extend(first.to_uppercase());
                if let Some(second) = chars.next() {
                    if second.is_ascii_alphabetic() {
                        out.extend(second.to_uppercase());
                    }
                }
                out
            } else {
                first.to_string()
            }
        }
    }
}

fn pick_color(seed: &str) -> String {
    let sum: usize = seed.bytes().map(usize::from).sum();
    PALETTE[sum % PALETTE.len()].to_string()
}

fn default_profile() -> UserProfile {
    let name = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "本地用户".to_string());
    let id = uuid::Uuid::new_v4().to_string();
    UserProfile {
        id: id.clone(),
        initials: initials(&name),
        color: pick_color(&id),
        name,
        email: String::new(),
        created_at: timestamp_ms() as u64,
    }
}

fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目录: {e}"))?;
    }
    let tmp = path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    fs::write(&tmp, content).map_err(|e| format!("写入失败: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("写入失败: {e}")
    })
}

pub struct ProfileState {
    pub path: PathBuf,
    lock: Mutex<()>,
}

impl ProfileState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("无法定位应用数据目录: {e}"))?;
        fs::create_dir_all(&dir).map_err(|e| format!("无法创建应用数据目录: {e}"))?;
        Ok(Self {
            path: dir.join("user-profile.json"),
            lock: Mutex::new(()),
        })
    }

    fn load(&self) -> Result<UserProfile, String> {
        let _guard = self.lock.lock().map_err(|_| "用户配置状态不可用")?;
        if !self.path.exists() {
            let mut profile = default_profile();
            profile.repair();
            let content = serde_json::to_string_pretty(&profile)
                .map_err(|e| format!("序列化用户配置失败: {e}"))?;
            atomic_write(&self.path, &content)?;
            return Ok(profile);
        }
        let text = fs::read_to_string(&self.path).map_err(|e| format!("读取用户配置失败: {e}"))?;
        let mut profile: UserProfile =
            serde_json::from_str(&text).map_err(|e| format!("用户配置格式错误: {e}"))?;
        profile.repair();
        Ok(profile)
    }

    fn save(&self, mut profile: UserProfile) -> Result<UserProfile, String> {
        let _guard = self.lock.lock().map_err(|_| "用户配置状态不可用")?;
        profile.name = profile.name.trim().to_string();
        if profile.name.is_empty() {
            return Err("名字不能为空".to_string());
        }
        if profile.name.chars().count() > 40 {
            return Err("名字最多 40 个字符".to_string());
        }
        if !profile.email.trim().is_empty()
            && (!profile.email.contains('@') || profile.email.contains(' '))
        {
            return Err("邮箱格式不正确".to_string());
        }
        profile.repair();
        let content = serde_json::to_string_pretty(&profile)
            .map_err(|e| format!("序列化用户配置失败: {e}"))?;
        atomic_write(&self.path, &content)?;
        Ok(profile)
    }
}

#[tauri::command]
pub fn profile_get(state: State<'_, ProfileState>) -> Result<UserProfile, String> {
    state.load()
}

#[tauri::command]
pub fn profile_set(
    profile: UserProfile,
    state: State<'_, ProfileState>,
) -> Result<UserProfile, String> {
    state.save(profile)
}

/// Merge this profile into the repository's shared `.techwriter/users.json`.
/// The shared registry deliberately contains no email address.
#[tauri::command]
pub fn profile_publish(
    profile: UserProfile,
    app: State<'_, AppState>,
    profile_state: State<'_, ProfileState>,
) -> Result<Value, String> {
    let mut profile = profile;
    if profile.id.trim().is_empty() {
        profile = profile_state.load()?;
    }
    profile.repair();
    let workspace = canonical_workspace(&app)?;
    let dir = workspace.join(".techwriter");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建 .techwriter 目录: {e}"))?;
    let path = dir.join("users.json");
    let mut root: Value = if path.exists() {
        let text = fs::read_to_string(&path).map_err(|e| format!("读取 users.json 失败: {e}"))?;
        serde_json::from_str(&text).unwrap_or_else(|_| Value::Object(Map::new()))
    } else {
        Value::Object(Map::new())
    };
    if !root.is_object() {
        root = Value::Object(Map::new());
    }
    if let Some(map) = root.as_object_mut() {
        let mut entry = Map::new();
        entry.insert("name".to_string(), Value::String(profile.name.clone()));
        entry.insert(
            "initials".to_string(),
            Value::String(profile.initials.clone()),
        );
        entry.insert("color".to_string(), Value::String(profile.color.clone()));
        map.insert(profile.id.clone(), Value::Object(entry));
    }
    let content =
        serde_json::to_string_pretty(&root).map_err(|e| format!("序列化 users.json 失败: {e}"))?;
    atomic_write(&path, &content)?;
    log_line(&format!("profile published to {}", display_path(&path)));
    Ok(root)
}

#[tauri::command]
pub fn profile_users(app: State<'_, AppState>) -> Result<Value, String> {
    let workspace = canonical_workspace(&app)?;
    let path = workspace.join(".techwriter").join("users.json");
    if !path.exists() {
        return Ok(Value::Object(Map::new()));
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取 users.json 失败: {e}"))?;
    let value: Value = serde_json::from_str(&text).map_err(|e| format!("users.json 格式错误: {e}"))?;
    Ok(value)
}
