# AI 文档助手（DSH 集成）

TechWriter 的 AI 助手是一个停靠在右侧栏的 AI 视图，默认使用 DeepSeek 的 OpenAI 兼容接口，也可以在设置里换成任意 OpenAI 兼容服务（自建网关、Ollama、vLLM 等）。

它的运行时是 DeepSeek Harness（DSH）的 SDK sidecar：TechWriter 通过 stdio JSON-RPC 启动 `dsh --profile techwriter`，模型请求再由 DSH 的 `llm-pi-ai` 适配器转发到配置的上游接口。

## 1. 前提

- 已安装 DeepSeek Harness。Windows 默认路径为：

  `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`

- Linux 需要 `dsh` 在 `PATH` 中，或在 AI 设置里填写可执行文件路径。
- 不需要单独安装 Node.js：DSH 安装包自带运行时。

如果 TechWriter 找不到 DSH，首次发送会提示，并在设置里提供 `dsh 路径` 字段。

## 2. 配置自己的模型

点击左下角 AI 按钮（或右上角视图下拉选「AI 助手」），再点齿轮打开「AI 设置」：

| 字段 | 说明 |
| --- | --- |
| API Base URL | OpenAI 兼容接口的 `/v1` 根地址，例如 `https://api.deepseek.com/v1`、`http://127.0.0.1:11434/v1` |
| API Key | 上游接口密钥；通过子进程环境变量传入，不写入 DSH profile |
| 模型 ID | 上游接口使用的模型名，例如 `deepseek-chat` |
| 显示名称 | 仅用于界面显示，可留空 |
| 上下文窗口 | 按模型实际能力填写，默认 1048576（1M） |
| 最大输出 | 单次回复的 token 上限，默认 8192 |
| 推理强度 | 输入框上方的下拉：自动、低、中、高、Max、关闭；写入 DSH 的 `reasoningEfforts` 与 `initialize.reasoningEffort` |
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

- 点击左下角 AI 按钮，或从右上角视图下拉选「AI 助手」，AI 会作为右侧栏视图打开；输入问题后按「发送」或 `Ctrl/Cmd+Enter`。
- 当前文档会随消息一起发送，因此可以直接说「总结当前文档」「列出修改计划」「整理成提纲」。
- 在正文或源码编辑区划词后，输入框上方会出现「引用选区」条，可点 × 取消。发送时选区会作为独立材料随消息发给 AI；如果只想解释选中内容，可以不输入问题直接发送。
- 输入框上方的「推理」下拉可以切换推理强度：自动（不传）、低、中、高、Max、关闭。切换会保存配置并重启 DSH；已有会话会尝试恢复，失败时下一次发送新建会话。
- 侧栏顶部可以新建会话、停止本地 DSH 进程、打开设置。
- AI 面板占满右侧栏，不再浮动。进入 AI 时右栏自动加宽到至少 420px，离开时恢复原宽度；右栏宽度仍可用左边缘拖动调整（210–520px）。关闭 × 收起右栏，左下角 AI 按钮可重新打开；窄屏下右栏以覆盖层出现。
- 文档内容只作为材料发送；助手可以按你的要求读写工作区文件，但不会自动改写当前编辑器缓冲区。

### 3.1 技能库

面板头部的 `S` 按钮打开技能库。技能是放在应用数据目录 `skills/<name>/SKILL.md` 的 Markdown 指令包，frontmatter 包含 `name`、`description`；助手会在需要时通过 DSH 的 `skill` 工具加载。

- 内置 8 个技能：`techwriter-guide`（功能与工作流）、`workspace-graph`（图谱快照）、`techwriter-markdown`（渲染扩展）、`techwriter-operations`（`SF.api` 操作清单）、`techwriter-pdf`（PDF 提取）、`techwriter-media`（图片识别）、`fpga-development`（FPGA RTL/验证工作流）、`fpga-verification`（testbench、仿真与覆盖率、SVA/形式验证）。
- 可以新建、编辑、删除自定义技能；内置技能可以恢复默认内容，但不会被删除。
- 技能文件在应用数据目录，不进入当前工作区，也不会被 Git 跟踪。

### 3.2 工作区图谱

面板头部的 `◎` 按钮打开工作区图谱。点击「重新扫描」后，TechWriter 会扫描当前工作区的 Markdown 文档，生成一份包含标题、出链、被引用次数和 `from -> to` 关系的 Markdown 快照；点击「附加到下一次消息」后，快照只随下一条消息发送一次。

快照有文档数量和 90,000 字符上限，适合让助手理解「这个工作区有哪些文档、它们如何互相引用」，而不是替代全文阅读。扫描不修改任何文件。

### 3.3 MCP 服务器

「AI 设置」里的 `MCP Servers` 是一个 JSON 数组，每个条目对应一个 DSH `mcp-client` 实例：

```json
[
  {
    "name": "amd-doc-search",
    "transport": "streamable-http",
    "url": "https://ross.amd.com/mcp/doc-search",
    "headers": {},
    "enabled": true
  }
]
```

- `transport` 支持 `streamable-http` 和 `stdio`。
- `stdio` 需要 `command`，可选 `args`、`env`；`streamable-http` 需要 `url`，可选 `headers`。
- 设置页的「填入 AMD 文档搜索」按钮会写入上面的 AMD doc search 预设，无需本地包。
- 保存后重启 DSH；工具会以 `mcp__<serverName>__<tool>` 出现在模型工具列表中。

### 3.4 上下文与性能统计

面板底部是一条三段式状态条，点击打开上下文详情：

- 左段：轮次/步数 + 最近一步的输出速度（`outputTokens / 耗时`，tok/s）；
- 中段：累计 token 总量 + 缓存命中率；缓存命中率 = `cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)`；
- 右段：上下文占用 donut + 百分比；上下文占用按 `inputTokens + cacheReadTokens + cacheWriteTokens` / contextWindow 估算；
- 模型与上下文窗口来自 DSH 的 `request/context` 事件；轮次/步数来自 `turn/start`、`step/start`；token 来自 `assistant/message.usage`；
- DSH 自动压缩事件 `compaction/start|end` 会显示为「压缩中」和压缩次数。

### 3.5 会话管理

头部的 `▤` 按钮打开会话列表。列表来自本机 `DSH_HOME/sessions` 下的 `session.v4.jsonl`，显示标题、轮数和更新时间，可以恢复、重命名或删除。

- 默认标题取会话中第一条用户请求（`【用户请求】` 之后的内容），不是 DSH 自动生成的标题。
- 点会话右侧的 `✎`，或双击标题，可以就地改名；回车保存，Esc 取消，留空恢复默认标题。
- 自定义名称保存在 `DSH_HOME/session-names.json`，按会话 ID 持久化；删除会话时会一并清理。
- 恢复只加载会话的模型上下文，**不会回放历史聊天记录**；当前窗口从空日志开始，继续发送的消息会追加到该会话。

### 3.6 执行轨迹与压缩

- 每轮开始后，日志里会出现「执行了命令」轨迹卡，默认展开；其中的「上下文注入」「思考」「运行命令/读写文件/子代理」行都可单独折叠查看详情。
- 工具行在 DSH 发出 `tool/call` 时立即出现，状态从「运行中…」变为「完成」或「失败」，结果附在行内；不再等整轮结束才显示。
- 助手返回的 reasoning/thinking 内容会作为轨迹中的「思考」行，默认折叠。
- 由于 DSH SDK 不发送 reasoning 增量，`step/start` 时会先插入「思考中…」占位；完整 `assistant/message` 到达后替换为实际思考内容，或在模型没有返回 reasoning 时标记「模型未返回思考内容」。这不是逐 token 实时文本。
- 输入框按 Enter 直接发送；Shift+Enter 换行。
- 「压缩上下文」会让模型把当前对话总结成一份 800 字以内的摘要，然后新建一个会话并发送摘要；原会话仍保留在会话列表中，可随时恢复。
- TechWriter 已随包接入 `billion-context` 插件（v0.1.216），模型可使用 `compress`、`decompress`、`search_context`、`acp_status` 等工具做分层压缩与检索；DSH 自动压缩由 `bili-compaction-gate` 接管，`compaction-basic.auto` 关闭。
- 手动「压缩上下文」仍保留，作为不依赖插件代理的快捷工作流；两者可以并存。

### 3.7 信息浮窗

- 所有底部提示统一走 `SF.toast`：默认停留 5 秒，右侧有 × 可立即关闭。
- 在「设置 → 界面 → 提示停留时间」可选择 3、5、10、30 秒或「常驻」；常驻提示不会自动消失，需要手动关闭。
- 该设置保存在 localStorage，刷新后仍然生效。

### 3.8 插入寄存器

- 斜杠命令 `/寄存器组`、`/寄存器表`、`/寄存器` 会在当前光标所在块之后插入寄存器块；右键菜单的「插入 → 插入寄存器」子菜单等价。
- 光标在已有 `~~~regmap` 块内时：寄存器表加到当前组，寄存器加到当前组最后一个表（没有表时自动建「默认寄存器表」）；寄存器组始终新建独立组块。
- 光标在块外时：自动创建「默认寄存器组 / 默认寄存器表」，再打开现有的组、表或寄存器编辑器；先保存，保存成功后才插入，取消不会留下空块。
- 插入位置是当前段落/列表/表格之后；如果光标在列表项或表格单元格内，会回退到最近可插入块之后，不拆段落。

### 3.9 列表思维导图

- 每个顶层 `ul`/`ol` 左上角有一个「导图」按钮；点击后隐藏原列表，在原地显示只读思维导图。
- 导图根节点为「列表」，嵌套列表作为同一张图的分支；有序列表显示 `1 / 1.1 / 1.2` 分层编号，无序列表不显示编号。
- 导图不写入 Markdown，也不进入左侧全局图谱；点击「列表」按钮恢复可编辑列表。每次打开文档默认关闭。

### 3.10 右键创建链接

- 在渲染视图中选中文字后右键「创建链接…」，或使用「插入 → 链接…」，会先调用 `createGraphNode` 创建静态锚点节点，再调用 `openLinkEditorById` 打开节点连接弹窗；与划词悬浮条的「链接」入口完全共用。
- 选区跨多个段落、无法建立单个锚点时，退化为普通 Markdown 链接弹窗；源码视图仍保留原来的链接命令。
- 同一「选中文字」菜单还提供「链接到剪切板」「从剪切板链入」：先校验剪贴板文本是可识别的节点路径或网址，再创建锚点并按方向建立显式边；校验失败不会留下空节点。

### 3.11 子代理协同

- profile 已启用 DSH 的 `subagent`、`subagent_fork`、`agent-team` 与 `tool-subagent-control`；模型可以通过 `subagent`、`subagent_fork` 启动子代理，并用 `list_agents`、`send_message`、`wait_agent` 管理和等待它们。
- 子代理共享同一工作区与模型配置；长任务可拆成多个子任务并行处理。子代理产生的会话也会出现在会话列表中。
- 子代理工具由 DSH 的 in-process provider 提供，不额外启动 Node 进程；`agent-team.maxTasks` 为 256。

### 3.12 节点/笔记信息卡

- 在编辑窗或图谱中悬停节点/笔记时，信息卡显示类型、标题、连接关系，以及「创建：X · 最近编辑：Y」。
- 创建者/最近编辑来自 `.techwriter` 的作者字段；旧数据没有作者时显示「未标注」。
- 信息卡只展示信息，不提供任何操作按钮；需要操作时请使用右键菜单或对应编辑入口。
- 信息卡固定在视口底边居中显示；鼠标可以移入卡片继续阅读，离开触发源或卡片后按设置中的延迟收起。
- 延迟在「设置 → 界面 → 信息卡离开后收起」中调整（立即/0.2/0.3/0.5/1 秒）；按 Esc、窗口失焦、页面隐藏或指针离开窗口仍会立即收起。

### 3.13 PDF、图片、选择框与内置技能

- 模型可通过 `ask_user_question` 向用户发起单选/多选/自定义回答的选择框；面板会显示为卡片，回答后继续当前轮。
- PDF 文本提取使用随包的 `pypdf`：环境变量 `TECHWRITER_AI_TOOLS` 指向工具目录，执行 `python "$env:TECHWRITER_AI_TOOLS\pdf_extract.py" file.pdf`（bash 用 `$TECHWRITER_AI_TOOLS/pdf_extract.py`）。扫描版没有文本层时需要视觉模型。
- 图片识别使用 `read_image` 工具；能否识别取决于当前模型是否支持视觉输入。
- 内置技能新增：
  - `techwriter-markdown`：支持的 Markdown/扩展格式（WaveDrom 时序图、`~~~regmap` 寄存器图、题注、公式、表格等）；
  - `techwriter-operations`：`SF.api`/`SF.appActions` 等操作清单，以及 AI 不能直接调用 UI JS 的边界；
  - `techwriter-pdf`：PDF 提取流程；
  - `techwriter-media`：图片/截图识别流程；
  - `fpga-development`：FPGA 开发的 RTL 设计、验证、时序约束与 CDC 检查单，以及 TechWriter 文档约定。
- `fpga-verification`：testbench 结构、UVM / cocotb / Verilator 选型、覆盖率与回归、SVA 与形式验证的检查单。

### 3.14 助手消息的 Markdown 渲染

- 助手回复由 `ui/js/agent.js` 的 `renderChatMarkdown()` 用已随包加载的 `marked` 解析，再用白名单清洗后插入聊天区；不经过完整文档渲染管线，不加载 KaTeX/WaveDrom/寄存器图等重组件。
- 支持段落、标题、粗体/斜体/删除线、行内代码、代码块、有序/无序列表、引用、链接、分隔线和表格；原始 HTML 被转义或移除，`script`/`style`/`iframe`/`img` 等节点被丢弃。
- 链接只允许 `http:`/`https:`/`mailto:`，点击后交给系统浏览器打开；不支持 `javascript:`、`data:` 等协议。
- 用户消息、系统消息、工具轨迹仍按纯文本显示，避免把用户输入当 HTML 执行。

### 3.15 实时渲染装饰

- 输入时，标题编号和表格列拖拽手柄由 `scheduleLiveDecorations()` 以 160ms 防抖补齐，不再等到下一次整篇渲染或斜杠命令。
- 标题编号只在标题数量、层级或是否已编号发生变化时重建；逐字输入标题不会反复清除/插入编号，避免手写数字被误剥离、光标跳动。
- 选区在装饰刷新期间使用 live `Range` 保存/恢复；插入编号 span 或表格手柄后，浏览器会自动调整边界。
- `automd` 识别 `- ` / `1. ` 前会归一化零宽字符和 NBSP，并允许多个尾随空白；根节点裸文本会先包进 `<p>`，避免空文档中不触发列表/标题转换。

### 3.16 电路仿真

- 文件树右键「新建电路…」写一个空白 `.cir` 并打开 CircuitJS 全屏标签页（同一菜单的「新建 drawio…」新建空白 drawio）；文件树中的 `.cir` 文件直接进入电路仿真，不占用 Markdown 标签页。右侧栏不再有「电路」面板。
- Markdown 写 `[名称](foo.cir)` 会直接渲染成与图片同构的电路图（`figure.sf-circuit-fig`），缩略图优先用同名 `.png`，缺失时回退 `.svg`；点击图打开仿真。紧随其后的 `^ 题注` 段落作为图注，可在「图表」侧栏编辑。
- 「图表」侧栏支持「全部 / 图片 / 电路 / 表格」切换；题注插入、跳转和刷新对三种图表类型通用。模态头「插入文档」和文件树右键可插入电路图。
- 网表每 2 秒静默自动保存；切换/关闭标签时全量落盘 `.cir` 并生成同名 `.svg`、`.png` 和 `.analysis.json`。预览失败不阻断 `.cir` 保存。
- `.analysis.json` 只读记录元件列表（类型/信息/压差/电流/引脚数）、带标签节点电压和当前选中元件；AI 可读取它解释电路，但不能通过它修改仿真状态。
- 模态内示例库包含欧姆定律、RC 充电、分压器、RC 低通、运放；载入前应提示未保存改动。
- CircuitJS 以离线静态资源内嵌在 `ui/circuitjs/`，版本 5.0.6ts；为读取选中元件在 `circuitjs117/circuitjs-DVDxoNUg.js` 的 `setupJSInterface` 增加了只读 `getSelectedElement`，不改仿真逻辑。许可证与本地修改见 `licenses/circuitjs-GPL-2.0.txt` 与 `ui/circuitjs/SOURCE.txt`。
- 第一阶段不做节点电压写回、AI 控制仿真或画布内拖拽。

## 4. 安全边界

TechWriter 生成的 DSH profile 基于 `sdk-minimal`，开启工作区文件读写和持久 shell 工具，并启用其 PTY 后端。当前模型可见的工具包括：

- `read` / `read_image` / `write` / `edit` / `apply_patch`：读写当前工作区文件，路径相对 DSH 会话工作目录；
- `bash`（Windows 优先使用 Git Bash；Linux/macOS 使用系统 bash）/ `pwsh`（Windows 没有 Git Bash 时的回退）：持久 shell，可运行 Python 和项目命令；
- `working_directory`：读取/切换工作目录；
- `skill`：按需加载技能说明；
- `compress` / `decompress` / `search_context` / `acp_status`：`billion-context` 的分层压缩与检索工具；
- `subagent` / `subagent_fork` / `list_agents` / `send_message` / `wait_agent`：子代理与协同工具；
- `mcp__<serverName>__<tool>`：已启用的 MCP 工具，例如 AMD doc search；
- MCP resource 读取工具。

当前 DSH profile 使用 `sandbox-policy: danger-full-access`：这是为了让 Windows 上的 Git Bash/持久 shell 能正常启动（`workspace-write` 下 PTY 会以 `STARTUP_EXITED` 退出）。因此模型不仅能读写当前工作区，也能访问工作区外的文件；系统提示词要求它只操作当前工作区，但这不是强制隔离。请只接入可信模型，并在共享/生产环境自行评估风险。DSH 发出审批请求时，面板会显示确认卡片；但不要把它当成 `workspace-write` 级别的强制沙箱。DSH 子进程的 `PATH` 会优先使用 DeepSeek Harness 自带的 Python。API Key 只经环境变量传给 DSH 子进程，不写进 profile；本地 `agent-config.json` 中会保存一份明文配置，方便下次启动，敏感环境请自行保护应用数据目录。MCP server 的 `env` 也会进入 profile patch，不要把密钥写进不需要它的 MCP 配置。

AI 设置中可以开启「自动允许工具调用（跳过审批）」。开启后，宿主会直接向 DSH 的 `approval/request` 回 `allowed-once`，不再显示确认卡片；它不会改变 DSH 的 sandbox 等级，也不会把拒绝变成允许，只是省掉人工点击。请只在信任当前模型、工作区和 MCP 工具时开启；默认关闭。

## 5. 当前限制

- DSH SDK 不发送逐 token 的实时增量；`assistant/message` 在一步完成后整条到达，因此界面是整段出现，而不是打字机效果。
- DSH 仍是 alpha 版本，SDK 协议没有版本协商；升级 DSH 后如果事件形状变化，需要同步调整 `src-tauri/src/agent.rs`。
- SDK 没有取消单次请求的接口；面板上的「停止」会终止本地 DSH 进程，再发消息时重新启动。
- 首版在 Windows 上验证了编译、mock 端到端和 profile 生成；Linux 走同一套 Rust 代码，但尚未在 Linux 实机跑通。
- 本机沙箱下 WebView2 无法创建窗口，因此界面只做了静态/语法检查，未做真实点击验证。
- skills 插件启用后，DSH 的 Windows sandbox 还会注册一个 `diagnose-windows-sandbox-acl` 内置技能；它不属于 TechWriter 技能库，但会出现在模型技能目录里。
- MCP 工具在 DSH 启动时注册；修改 MCP 配置后需要停止并重新发送消息。AMD 端点不可达时会启动失败，当前没有自动降级。
- `billion-context` 以完整包（约 53MB）随安装包分发；首次启动会复制到 `DSH_HOME/profiles/techwriter/node_modules/billion-context`，因此首次启动会多花一点时间。它的 ACP proxy 会额外启动一个 Node 进程，端口默认 18787；若该端口被占用，压缩代理可能不可用。
- 模型上下文窗口默认 1M，但实际可用上下文仍取决于上游模型；`billion-context` 会依据 DSH 的 `contextWindow` 做分层压缩。
- 会话恢复不会回放历史消息；`session/resume` 只恢复模型上下文，界面从空日志开始。
- 侧栏停靠、宽度恢复和窄屏覆盖层只做了 JS/编译检查和 headless DOM 验证；本机 WebView2 无法建窗，尚未做真实点击验证。
- 信息浮窗的停留时间/关闭按钮只做了静态/语法检查；本机 WebView2 无法建窗，未做真实点击验证。
- 寄存器插入和右键子菜单只做了 JS 语法检查与插入流程代码审查；列表导图验证了 DOM 打开/关闭和 Markdown 序列化，但插入寄存器尚未做真实点击验证。
- 列表导图是当前打开文档的只读视图，不写回 Markdown；切换文档或重新渲染后导图默认关闭。

## 6. 代码位置

- `src-tauri/src/agent.rs`：配置、profile 生成、DSH 进程、JSON-RPC、技能/MCP/工作区快照与命令。
- `ui/js/agent.js`、`ui/css/agent.css`：右侧栏 AI 视图、停靠布局、设置、技能库、工作区图谱、会话列表、上下文统计、思考折叠与事件渲染。
- `src-tauri/src/main.rs`：注册 `AgentState` 与 `agent_*` / `skill_*` 命令。
- `ui/index.html`：加载 agent 样式与脚本。
- `ui/js/listmap.js`、`ui/css/listmap.css`：原地列表思维导图。
- `ui/js/regmap.js`、`ui/js/app.js` 的 `beginRegInsert`/`finishRegInsert`：寄存器插入流程；斜杠命令在 `ui/js/slash.js`，右键子菜单在 `ui/js/app.js` 的 `ctxDocContextGroups`。
