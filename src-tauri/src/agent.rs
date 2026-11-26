//! DSH sidecar integration for the TechWriter assistant panel.
//!
//! The app talks to a local `dsh` process over its newline-delimited JSON-RPC
//! SDK protocol. A dedicated DSH profile (`techwriter`) is generated from the
//! `sdk-minimal` bundle plus an `llm-pi-ai` provider, so the assistant can use
//! any OpenAI-compatible endpoint without exposing DSH's file/shell tools.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout};
use tokio::sync::{oneshot, Mutex};
use uuid::Uuid;

const PROFILE_NAME: &str = "techwriter";
const PROVIDER_ID: &str = "techwriter";
const API_KEY_ENV: &str = "TECHWRITER_LLM_API_KEY";

const DEFAULT_SYSTEM_PROMPT: &str = "你是 TechWriter 的文档助手。你帮助用户理解、总结、整理当前 Markdown 文档，制定写作计划，并把复杂内容归纳成清晰的结构。回答使用简体中文，除非用户要求其他语言。不要编造文档中不存在的事实；不确定时明确说明。";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentConfig {
    /// Optional explicit path to `dsh` / `dsh.cmd`. Empty means auto-detect.
    pub dsh_path: String,
    /// OpenAI-compatible API root, e.g. https://api.deepseek.com/v1
    pub base_url: String,
    pub api_key: String,
    pub model_id: String,
    pub model_name: String,
    pub context_window: u64,
    pub max_tokens: u64,
    pub system_prompt: String,
}

impl Default for AgentConfig {
    fn default() -> Self {
        Self {
            dsh_path: String::new(),
            base_url: "https://api.deepseek.com/v1".to_string(),
            api_key: String::new(),
            model_id: "deepseek-chat".to_string(),
            model_name: "DeepSeek Chat".to_string(),
            context_window: 131_072,
            max_tokens: 8_192,
            system_prompt: DEFAULT_SYSTEM_PROMPT.to_string(),
        }
    }
}

impl AgentConfig {
    fn effective_system_prompt(&self) -> &str {
        if self.system_prompt.trim().is_empty() {
            DEFAULT_SYSTEM_PROMPT
        } else {
            self.system_prompt.as_str()
        }
    }

    fn validate(&self) -> Result<(), String> {
        let base = self.base_url.trim();
        if base.is_empty() {
            return Err("请填写 API Base URL".to_string());
        }
        if !base.starts_with("http://") && !base.starts_with("https://") {
            return Err("API Base URL 必须以 http:// 或 https:// 开头".to_string());
        }
        if self.model_id.trim().is_empty() {
            return Err("请填写模型 ID".to_string());
        }
        if self.context_window == 0 {
            return Err("上下文窗口必须大于 0".to_string());
        }
        if self.max_tokens == 0 {
            return Err("最大输出 tokens 必须大于 0".to_string());
        }
        Ok(())
    }
}

type PendingMap = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;
type StderrTail = Arc<Mutex<VecDeque<String>>>;

struct AgentRuntime {
    child: Mutex<Child>,
    stdin: Arc<Mutex<ChildStdin>>,
    pending: PendingMap,
    next_id: AtomicU64,
    reader: tokio::task::JoinHandle<()>,
    stderr_reader: tokio::task::JoinHandle<()>,
}

impl AgentRuntime {
    async fn request(
        &self,
        method: &str,
        params: Value,
        timeout_secs: u64,
    ) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);

        let message = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        let mut line =
            serde_json::to_string(&message).map_err(|e| format!("序列化请求失败: {e}"))?;
        line.push('\n');

        {
            let mut stdin = self.stdin.lock().await;
            if let Err(err) = stdin.write_all(line.as_bytes()).await {
                self.pending.lock().await.remove(&id);
                return Err(format!("写入 DSH 失败: {err}"));
            }
            if let Err(err) = stdin.flush().await {
                self.pending.lock().await.remove(&id);
                return Err(format!("刷新 DSH 输入失败: {err}"));
            }
        }

        match tokio::time::timeout(Duration::from_secs(timeout_secs), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err("DSH 进程已退出".to_string()),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(format!("DSH 请求超时: {method}"))
            }
        }
    }

    async fn respond(&self, id: u64, result: Value) -> Result<(), String> {
        let message = json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": result,
        });
        let mut line =
            serde_json::to_string(&message).map_err(|e| format!("序列化响应失败: {e}"))?;
        line.push('\n');
        let mut stdin = self.stdin.lock().await;
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("写入 DSH 失败: {e}"))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("刷新 DSH 输入失败: {e}"))
    }

    async fn stop(&self) {
        {
            let mut child = self.child.lock().await;
            let _ = child.start_kill();
            let _ = child.wait().await;
        }
        self.reader.abort();
        self.stderr_reader.abort();
    }
}

pub struct AgentState {
    runtime: Mutex<Option<Arc<AgentRuntime>>>,
    start_lock: Mutex<()>,
    config_path: PathBuf,
    profile_dir: PathBuf,
    dsh_home: PathBuf,
    work_dir: PathBuf,
}

impl AgentState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, String> {
        let app_data = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
        std::fs::create_dir_all(&app_data)
            .map_err(|e| format!("无法创建应用数据目录 {}: {e}", app_data.display()))?;
        let dsh_home = app_data.join("dsh-home");
        std::fs::create_dir_all(&dsh_home)
            .map_err(|e| format!("无法创建 DSH_HOME {}: {e}", dsh_home.display()))?;
        let profile_dir = dsh_home.join("profiles").join(PROFILE_NAME);
        Ok(Self {
            runtime: Mutex::new(None),
            start_lock: Mutex::new(()),
            config_path: app_data.join("agent-config.json"),
            profile_dir,
            dsh_home,
            work_dir: app_data,
        })
    }

    fn read_config(&self) -> Result<AgentConfig, String> {
        if !self.config_path.exists() {
            return Ok(AgentConfig::default());
        }
        let text = std::fs::read_to_string(&self.config_path)
            .map_err(|e| format!("读取 AI 配置失败: {e}"))?;
        serde_json::from_str(&text).map_err(|e| format!("解析 AI 配置失败: {e}"))
    }

    fn write_config(&self, config: &AgentConfig) -> Result<(), String> {
        let text =
            serde_json::to_string_pretty(config).map_err(|e| format!("序列化 AI 配置失败: {e}"))?;
        std::fs::write(&self.config_path, text).map_err(|e| format!("保存 AI 配置失败: {e}"))
    }

    fn reset_profile_dir(&self) -> Result<(), String> {
        if self.profile_dir.exists() {
            let backup = self
                .profile_dir
                .with_file_name(format!("{PROFILE_NAME}.old-{}", Uuid::new_v4()));
            match std::fs::rename(&self.profile_dir, &backup) {
                Ok(()) => {
                    let _ = std::fs::remove_dir_all(&backup);
                }
                Err(rename_error) => {
                    std::fs::remove_dir_all(&self.profile_dir).map_err(|remove_error| {
                        format!(
                            "无法重建 DSH profile 目录 {}（rename: {rename_error}; remove: {remove_error}）",
                            self.profile_dir.display()
                        )
                    })?;
                }
            }
        }
        std::fs::create_dir_all(&self.profile_dir).map_err(|e| {
            format!(
                "无法创建 DSH profile 目录 {}: {e}",
                self.profile_dir.display()
            )
        })
    }

    fn ensure_profile(&self, config: &AgentConfig) -> Result<(), String> {
        self.reset_profile_dir()?;

        let package_json = json!({
            "name": format!("dsh-profile-{PROFILE_NAME}"),
            "private": true,
            "dependencies": {},
            "dsh": {
                "profile": {
                    "bundles": ["@deepseek-ai/dsh-sdk-minimal"]
                }
            }
        });
        std::fs::write(
            self.profile_dir.join("package.json"),
            serde_json::to_string_pretty(&package_json).unwrap_or_default(),
        )
        .map_err(|e| format!("写入 profile package.json 失败: {e}"))?;

        std::fs::write(self.profile_dir.join("cordis.yml"), "[]\n")
            .map_err(|e| format!("写入 cordis.yml 失败: {e}"))?;
        std::fs::write(
            self.profile_dir.join("pnpm-workspace.yaml"),
            "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n",
        )
        .map_err(|e| format!("写入 pnpm-workspace.yaml 失败: {e}"))?;

        let patch = format!(
            "- insert:\n    - id: llm-pi-ai\n      name: '@deepseek-ai/dsh-llm-pi-ai'\n      config:\n        providers:\n          {provider}:\n            apiKeyEnv: {api_key_env}\n            displayName: {display_name}\n            api: openai-completions\n            baseURL: {base_url}\n            models:\n              - id: {model_id}\n                name: {model_name}\n                contextWindow: {context_window}\n                maxTokens: {max_tokens}\n- id: persistent-pwsh\n  disabled: true\n- id: persistent-bash\n  disabled: true\n- id: terminal-pwsh\n  disabled: true\n- id: terminal-bash\n  disabled: true\n",
            provider = PROVIDER_ID,
            api_key_env = yaml_string(API_KEY_ENV),
            display_name = yaml_string("TechWriter"),
            base_url = yaml_string(config.base_url.trim()),
            model_id = yaml_string(config.model_id.trim()),
            model_name = yaml_string(if config.model_name.trim().is_empty() {
                config.model_id.trim()
            } else {
                config.model_name.trim()
            }),
            context_window = config.context_window,
            max_tokens = config.max_tokens,
        );
        std::fs::write(self.profile_dir.join("cordis.patch.yml"), patch)
            .map_err(|e| format!("写入 profile patch 失败: {e}"))?;
        Ok(())
    }

    async fn ensure_started(&self, app: &tauri::AppHandle) -> Result<(), String> {
        let _guard = self.start_lock.lock().await;
        if self.runtime.lock().await.is_some() {
            return Ok(());
        }

        let config = self.read_config()?;
        config.validate()?;
        self.ensure_profile(&config)?;
        let dsh = resolve_dsh_path(&config)?;

        let mut command = build_command(&dsh, PROFILE_NAME);
        command
            .env("DSH_HOME", &self.dsh_home)
            .env("DSH_SYSTEM_PROMPT", config.effective_system_prompt())
            .env(API_KEY_ENV, &config.api_key)
            .current_dir(&self.work_dir)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.as_std_mut().creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }

        let mut child = command.spawn().map_err(|e| {
            format!(
                "无法启动 DSH（{}）: {e}。可在 AI 设置中填写 dsh 可执行文件路径。",
                dsh.display()
            )
        })?;

        let stdin = child.stdin.take().ok_or("无法获取 DSH stdin")?;
        let stdout = child.stdout.take().ok_or("无法获取 DSH stdout")?;
        let stderr = child.stderr.take().ok_or("无法获取 DSH stderr")?;

        let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));
        let stderr_tail: StderrTail = Arc::new(Mutex::new(VecDeque::new()));

        let reader = tokio::spawn(read_stdout(
            stdout,
            pending.clone(),
            stderr_tail.clone(),
            app.clone(),
        ));
        let stderr_reader = tokio::spawn(read_stderr(stderr, stderr_tail));

        let runtime = Arc::new(AgentRuntime {
            child: Mutex::new(child),
            stdin: Arc::new(Mutex::new(stdin)),
            pending,
            next_id: AtomicU64::new(1),
            reader,
            stderr_reader,
        });

        let init = runtime
            .request(
                "initialize",
                json!({
                    "cwd": self.work_dir.to_string_lossy(),
                    "approvalRequests": true,
                    "provider": PROVIDER_ID,
                    "model": config.model_id.trim(),
                    "maxTokens": config.max_tokens,
                    "capabilities": { "userQuestions": true },
                }),
                60,
            )
            .await;

        if let Err(err) = init {
            runtime.stop().await;
            return Err(format!("DSH 初始化失败: {err}"));
        }

        *self.runtime.lock().await = Some(runtime);
        Ok(())
    }

    async fn stop(&self) {
        if let Some(runtime) = self.runtime.lock().await.take() {
            runtime.stop().await;
        }
    }
}

async fn read_stdout(
    stdout: ChildStdout,
    pending: PendingMap,
    stderr_tail: StderrTail,
    app: tauri::AppHandle,
) {
    let mut lines = BufReader::new(stdout).lines();
    loop {
        match lines.next_line().await {
            Ok(Some(line)) => {
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                let value: Value = match serde_json::from_str(line) {
                    Ok(value) => value,
                    Err(err) => {
                        eprintln!("[dsh] 无法解析输出: {err}: {line}");
                        continue;
                    }
                };

                let method = value.get("method").and_then(Value::as_str).unwrap_or("");
                let id = value.get("id").and_then(Value::as_u64);

                // A message without a method is a response to one of our requests.
                if method.is_empty() {
                    if let Some(id) = id {
                        if let Some(tx) = pending.lock().await.remove(&id) {
                            let result = match value.get("error") {
                                Some(error) => Err(error
                                    .get("message")
                                    .and_then(Value::as_str)
                                    .unwrap_or("DSH 请求失败")
                                    .to_string()),
                                None => Ok(value.get("result").cloned().unwrap_or(Value::Null)),
                            };
                            let _ = tx.send(result);
                        }
                    }
                    continue;
                }

                let params = value.get("params").cloned().unwrap_or(Value::Null);
                let request_id = id.or_else(|| params.get("requestId").and_then(Value::as_u64));
                let payload = match method {
                    "session.event" => Some(json!({
                        "type": "event",
                        "sessionId": params.get("sessionId").cloned().unwrap_or(Value::Null),
                        "event": params.get("event").cloned().unwrap_or(Value::Null),
                    })),
                    "session.status" => Some(json!({
                        "type": "status",
                        "sessionId": params.get("sessionId").cloned().unwrap_or(Value::Null),
                        "status": params.get("status").cloned().unwrap_or(Value::Null),
                    })),
                    "approval/request" => Some(json!({
                        "type": "approval",
                        "requestId": request_id,
                        "sessionId": params.get("sessionId").cloned().unwrap_or(Value::Null),
                        "toolName": params.get("toolName").cloned().unwrap_or(Value::Null),
                        "reason": params.get("reason").cloned().unwrap_or(Value::Null),
                    })),
                    "user-question/ask" => Some(json!({
                        "type": "question",
                        "requestId": request_id,
                        "sessionId": params.get("sessionId").cloned().unwrap_or(Value::Null),
                        "questions": params.get("questions").cloned().unwrap_or(Value::Null),
                    })),
                    "session.query.completed" => Some(json!({
                        "type": "query-completed",
                        "params": params,
                    })),
                    _ => None,
                };
                if let Some(payload) = payload {
                    let _ = app.emit("agent-event", payload);
                }
            }
            Ok(None) => break,
            Err(err) => {
                eprintln!("[dsh] 读取 stdout 失败: {err}");
                break;
            }
        }
    }

    let mut pending = pending.lock().await;
    for (_, tx) in pending.drain() {
        let _ = tx.send(Err("DSH 进程已退出".to_string()));
    }
    drop(pending);

    let tail = stderr_tail.lock().await;
    let message = if tail.is_empty() {
        "DSH 进程已退出".to_string()
    } else {
        tail.iter().cloned().collect::<Vec<_>>().join("\n")
    };
    let _ = app.emit(
        "agent-event",
        json!({
            "type": "exit",
            "message": message,
        }),
    );
}

async fn read_stderr(stderr: ChildStderr, stderr_tail: StderrTail) {
    let mut lines = BufReader::new(stderr).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        eprintln!("[dsh] {line}");
        let mut tail = stderr_tail.lock().await;
        if tail.len() >= 20 {
            tail.pop_front();
        }
        tail.push_back(line);
    }
}

fn yaml_string(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_string())
}

fn build_command(dsh: &Path, profile: &str) -> tokio::process::Command {
    #[cfg(windows)]
    {
        let extension = dsh
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if extension == "cmd" || extension == "bat" {
            use std::os::windows::process::CommandExt;

            let mut command = tokio::process::Command::new("cmd.exe");
            command.arg("/d").arg("/s").arg("/c");
            // `Command::arg` would quote the embedded quotes again (cmd.exe then
            // sees \"...\" literally). Pass the pre-quoted command line verbatim.
            command
                .as_std_mut()
                .raw_arg(format!("\"\"{}\" --profile {profile}\"", dsh.display()));
            return command;
        }
    }

    let mut command = tokio::process::Command::new(dsh);
    command.arg("--profile").arg(profile);
    command
}

fn resolve_dsh_path(config: &AgentConfig) -> Result<PathBuf, String> {
    if !config.dsh_path.trim().is_empty() {
        return normalize_dsh_path(PathBuf::from(config.dsh_path.trim()));
    }

    if let Some(value) = std::env::var_os("DSH_BIN") {
        if !value.is_empty() {
            return normalize_dsh_path(PathBuf::from(value));
        }
    }

    #[cfg(windows)]
    {
        let mut candidates = Vec::new();
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(&local)
                    .join("Programs")
                    .join("DeepSeek Harness")
                    .join("resources")
                    .join("runtime")
                    .join("cli")
                    .join("bin")
                    .join("dsh.cmd"),
            );
        }
        if let Some(program_files) = std::env::var_os("ProgramFiles") {
            candidates.push(
                PathBuf::from(&program_files)
                    .join("DeepSeek Harness")
                    .join("resources")
                    .join("runtime")
                    .join("cli")
                    .join("bin")
                    .join("dsh.cmd"),
            );
        }
        for candidate in candidates {
            if candidate.exists() {
                return Ok(candidate);
            }
        }
    }

    #[cfg(not(windows))]
    {
        for candidate in [
            "/usr/local/bin/dsh",
            "/usr/bin/dsh",
            "/opt/deepseek-harness/dsh",
        ] {
            let path = PathBuf::from(candidate);
            if path.exists() {
                return Ok(path);
            }
        }
    }

    for path in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        for name in ["dsh", "dsh.cmd", "dsh.exe"] {
            let candidate = path.join(name);
            if candidate.exists() {
                return Ok(candidate);
            }
        }
    }

    Err(
        "未找到 DSH 可执行文件。请先安装 DeepSeek Harness，或在 AI 设置中填写 dsh 路径。"
            .to_string(),
    )
}

fn normalize_dsh_path(path: PathBuf) -> Result<PathBuf, String> {
    if path.is_dir() {
        for name in ["dsh", "dsh.cmd", "dsh.exe"] {
            let candidate = path.join(name);
            if candidate.exists() {
                return Ok(candidate);
            }
        }
        return Err(format!("目录中没有 dsh 可执行文件: {}", path.display()));
    }
    if !path.exists() {
        return Err(format!("找不到 dsh 可执行文件: {}", path.display()));
    }
    Ok(path)
}

#[tauri::command]
pub fn agent_config_get(state: State<'_, AgentState>) -> Result<AgentConfig, String> {
    state.read_config()
}

#[tauri::command]
pub async fn agent_config_set(
    state: State<'_, AgentState>,
    config: AgentConfig,
) -> Result<AgentConfig, String> {
    config.validate()?;
    state.stop().await;
    state.write_config(&config)?;
    Ok(config)
}

#[tauri::command]
pub async fn agent_start(
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
) -> Result<(), String> {
    state.ensure_started(&app).await
}

#[tauri::command]
pub async fn agent_stop(state: State<'_, AgentState>) -> Result<(), String> {
    state.stop().await;
    Ok(())
}

#[tauri::command]
pub async fn agent_prompt(
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    session_id: String,
    text: String,
    time_zone: Option<String>,
) -> Result<Value, String> {
    if text.trim().is_empty() {
        return Err("消息内容为空".to_string());
    }
    state.ensure_started(&app).await?;
    let runtime = state.runtime.lock().await.clone().ok_or("DSH 进程未启动")?;
    let mut params = json!({
        "sessionId": session_id,
        "contentBlocks": [{"type": "text", "text": text}],
    });
    if let Some(time_zone) = time_zone {
        if !time_zone.trim().is_empty() {
            params["timeZone"] = Value::String(time_zone);
        }
    }
    runtime.request("session/prompt", params, 180).await
}

#[tauri::command]
pub fn agent_new_session() -> String {
    Uuid::new_v4().to_string()
}

#[tauri::command]
pub async fn agent_approve(
    state: State<'_, AgentState>,
    request_id: String,
    allowed: bool,
) -> Result<(), String> {
    let id = request_id
        .parse::<u64>()
        .map_err(|_| format!("无效的审批请求 ID: {request_id}"))?;
    let runtime = state.runtime.lock().await.clone().ok_or("DSH 进程未启动")?;
    runtime
        .respond(
            id,
            json!({ "outcome": if allowed { "allowed-once" } else { "rejected" } }),
        )
        .await
}

#[tauri::command]
pub async fn agent_answer(
    state: State<'_, AgentState>,
    request_id: String,
    answers: Vec<Value>,
    cancelled: Option<bool>,
) -> Result<(), String> {
    let id = request_id
        .parse::<u64>()
        .map_err(|_| format!("无效的提问请求 ID: {request_id}"))?;
    let runtime = state.runtime.lock().await.clone().ok_or("DSH 进程未启动")?;
    let result = if cancelled.unwrap_or(false) {
        json!({ "cancelled": true })
    } else {
        json!({ "answers": answers })
    };
    runtime.respond(id, result).await
}
