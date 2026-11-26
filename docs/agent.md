# AI 文档助手（DSH 集成）

TechWriter 的 AI 助手是一个可停靠的浮层面板，默认使用 DeepSeek 的 OpenAI 兼容接口，也可以在设置里换成任意 OpenAI 兼容服务（自建网关、Ollama、vLLM 等）。

它的运行时是 DeepSeek Harness（DSH）的 SDK sidecar：TechWriter 通过 stdio JSON-RPC 启动 `dsh --profile techwriter`，模型请求再由 DSH 的 `llm-pi-ai` 适配器转发到配置的上游接口。

## 1. 前提

- 已安装 DeepSeek Harness。Windows 默认路径为：

  `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`

- Linux 需要 `dsh` 在 `PATH` 中，或在 AI 设置里填写可执行文件路径。
- 不需要单独安装 Node.js：DSH 安装包自带运行时。

如果 TechWriter 找不到 DSH，首次发送会提示，并在设置里提供 `dsh 路径` 字段。

## 2. 配置自己的模型

点击右下角 AI 按钮，再点齿轮打开「AI 设置」：

| 字段 | 说明 |
| --- | --- |
| API Base URL | OpenAI 兼容接口的 `/v1` 根地址，例如 `https://api.deepseek.com/v1`、`http://127.0.0.1:11434/v1` |
| API Key | 上游接口密钥；通过子进程环境变量传入，不写入 DSH profile |
| 模型 ID | 上游接口使用的模型名，例如 `deepseek-chat` |
| 显示名称 | 仅用于界面显示，可留空 |
| 上下文窗口 | 按模型实际能力填写，默认 131072 |
| 最大输出 | 单次回复的 token 上限，默认 8192 |
| 系统提示词 | 文档助手 persona，留空使用内置中文提示词 |
| dsh 路径 | 可选；留空自动查找 |

保存后配置写入应用数据目录的 `agent-config.json`，下一次发送会自动重启 DSH 并使用新配置。

DeepSeek 官方接口本身兼容 OpenAI Chat Completions，因此默认值可以直接用：

- Base URL：`https://api.deepseek.com/v1`
- 模型 ID：`deepseek-chat`

Ollama 示例：

- Base URL：`http://127.0.0.1:11434/v1`
- 模型 ID：`qwen2.5:7b`（以本地实际模型名为准）

## 3. 使用方式

- 点击右下角圆形按钮打开面板，输入问题后按「发送」或 `Ctrl/Cmd+Enter`。
- 当前文档会随消息一起发送，因此可以直接说「总结当前文档」「列出修改计划」「整理成提纲」。
- 面板顶部可以新建会话、停止本地 DSH 进程、打开设置。
- 文档内容只作为材料发送，助手不会自动改写当前编辑器里的文件。

## 4. 安全边界

TechWriter 生成的 DSH profile 基于 `sdk-minimal`，并显式关闭了持久 shell 和 terminal 工具。当前模型可见的工具只有：

- `read_image`：读取图片；
- `working_directory`：读取/切换工作目录。

没有文件写入、shell 执行、网页访问或子代理工具。API Key 只经环境变量传给 DSH 子进程，不写进 profile；本地 `agent-config.json` 中会保存一份明文配置，方便下次启动，敏感环境请自行保护应用数据目录。

## 5. 当前限制

- DSH SDK 不发送逐 token 的实时增量；`assistant/message` 在一步完成后整条到达，因此界面是整段出现，而不是打字机效果。
- DSH 仍是 alpha 版本，SDK 协议没有版本协商；升级 DSH 后如果事件形状变化，需要同步调整 `src-tauri/src/agent.rs`。
- SDK 没有取消单次请求的接口；面板上的「停止」会终止本地 DSH 进程，再发消息时重新启动。
- 首版在 Windows 上验证了编译、mock 端到端和 profile 生成；Linux 走同一套 Rust 代码，但尚未在 Linux 实机跑通。
- 本机沙箱下 WebView2 无法创建窗口，因此界面只做了静态/语法检查，未做真实点击验证。

## 6. 代码位置

- `src-tauri/src/agent.rs`：配置、profile 生成、DSH 进程、JSON-RPC、事件与命令。
- `ui/js/agent.js`、`ui/css/agent.css`：浮层面板、设置、事件渲染。
- `src-tauri/src/main.rs`：注册 `AgentState` 与 8 个 `agent_*` 命令。
- `ui/index.html`：加载 agent 样式与脚本。
