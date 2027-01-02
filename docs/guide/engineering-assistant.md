[DigWriter](../../README.md) / [使用手册](README.md) / 工程助手

# 操作工作台与调用工程工具

本章适用于 v3.11.0 及以上版本。使用工作区助手前，请先配置 DSH，并确认本次操作允许访问的面板和工程文件。

## 从一个具体任务开始

在 [Atlas](../example/Atlas/) 副本中打开一份源码，先保存自己的修改。单击 AI 精灵，设置模型，并在 **工作区助手** 中确认当前工程、服务地址和权限。需要本机 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 `dsh` 命令，可以在 AI 设置里填写路径。未配置可用的模型或 DSH 时，仍可使用下文的本地工具。

1. 可以在面板标签上右键选择 **让助手操作此面板**。应用预填面板名称和标识。补充目标，按发送后才开始任务。
2. 先试一个不改文件的请求。「查看当前面板，切换到波形调试预设，选中已加入的信号，把窗口定位到 40 到 120 个时间刻度。」操作需要一份覆盖该区间的活动波形。
3. 再试一个文件任务。「读取 `rtl/capture_lane.sv`，找出更新计数器的条件。把文件名、行号和结论写入新的 `Review-notes.md`，然后打开它。」核对修改预览。默认审批开启时，可以只允许这一次或拒绝。
4. 核对结果后点 **停止工作区助手并撤回权限**，或切回 **问答**。通道只对本次工具会话生效。切换工作区会清除旧授权，已经提交给外部服务的任务要去对应服务核对。

![本机测试模型请求修改 review.sv，工作区助手展示首个差异并等待确认](../images/guide/assistant-control.png)

### 工具覆盖范围

每次授权启动后，应用为 DSH 建立本机回环 MCP 接口，命名空间通常为 `digwriter`。接口按实时注册表发现面板，包括插件面板。各面板提供的操作数量不同。插件只公开它向工作台注册的能力。客户端无需记住命令名。

| 工具名 | 工作方式 |
|---|---|
| `catalog` | 发现面板、可见状态、独立窗口、打开的本地文档和预设 |
| `inspect` | 查询面板命令、不可用原因和具名控件。可见文本另行确认后才会返回 |
| `panel` | 打开、聚焦、关闭、分屏打开、锁定与跟随、最大化、移出或收回面板 |
| `invoke` / `control` | 按命令 ID 执行，或操作当前可见的具名控件。控件标识会过期，操作前复核状态。执行结果为已分派时，还要检查窗口、提示或后台任务 |
| `layout` | 应用已登记的预设，或撤销上次布局切换 |
| `files` / `open_file` | 分页列出目录，按相对路径打开工程资料，可定位到指定源码行或 PDF 页 |
| `read_file` / `editor` | 按行读取 UTF-8 文本，或读取当前文档、选区、PDF 当前页。长结果使用下一页位置继续 |
| `write_file` / `replace_text` | 新建文件，或携带读取时的版本替换整份文件或一段唯一匹配的原文 |
| `wave` | 查询或添加信号、清除指定显示行、选中、设置颜色、定位读数和调整时间窗 |

**文件保护。** 工作台文件工具限定在当前本地工作区，使用工程相对路径和已有父目录。已有文本要求版本匹配，保留原来的 UTF-8 BOM 与换行风格。未保存的编辑、外部改动、路径穿越、链接和常见凭据文件会阻止写入。新文件不覆盖已有文件。大段替换只展示首个差异附近的局部预览，重要修改请继续用 Git 检查。该接口没有删除文件或执行任意 JavaScript 的操作。

**权限边界。** 工作台工具与 DSH 自有的文件、终端和用户配置的 MCP 工具并存。后者受各自的权限与审批策略约束。只在信任当前工程、程序和模型时开启工具模式。自动允许工具调用可能跳过文件写入或命令审批。程序没有将外部工具隔离到虚拟机。硬件联调、向远端提交任务、发布和删除等操作都应核对真实目标。使用者应单独管理 SSH 凭据和工具链许可。

## 工程技能与项目记忆

从 **工程 → 工程助手**、精灵右键菜单或对话里的 **工程助手** 进入。所有技能都能先在本机查看。技能清单固定版本并校验正文的 SHA-256。

| 来源 | 预置条目 | 使用场景 |
|---|---|---|
| [Matt Pocock Skills](https://github.com/mattpocock/skills) | tdd、diagnosing-bugs、code-review、domain-modeling | 从最小失败用例开始验证，审查接口变动，统一领域术语 |
| [ECC](https://github.com/affaan-m/ECC) | verification-loop、coding-standards、unified-memory | 构建前自检、团队规范、整理复用经验 |
| [Karpathy Skills](https://github.com/multica-ai/andrej-karpathy-skills) | karpathy-guidelines | 提前列出假设，把改动限制在需求范围内 |
| [Ponytail](https://github.com/DietrichGebert/ponytail) | ponytail、ponytail-review | 查找现有实现，控制冗余代码和回复长度 |

- **用于本轮** 把正文和适用附录放进待审阅引用。可以修改问题、检查文本或移除引用，系统不会自动发送。
- **加入技能库** 在本机创建 `dw-` 前缀的技能。遇到重名保留原有内容。在技能库中也能从其他 Git 仓库选择并导入 Markdown。插件、脚本和模型服务没有随说明文字自动安装。
- **项目记忆** 可以记录一条已确认的时序约束。保存后切到另一工程，原记忆不会出现。Windows 上标题和正文由当前用户的 DPAPI 保护。选择 **引用到本轮** 才会附加到提问。存储不可用时不会降级成明文。
- **发送预览** 提供按 UTF-8 字节估算的上下文规模。超过 4,000 字符的引用可以按问题关键词、标题和诊断行生成摘录，保留行号。需要完整材料时点击 **恢复原文**。估算值不含系统提示和历史，实际计费以模型服务为准。疑似密钥和口令提示只用于辅助核对，仍需人工检查。

## 代码关系与 REA 证据

在知识图谱顶部点击 **代码关系**。打开已有 `graphify-out/graph.json` 或从本机选择 JSON。解析与最短路径查找在后台执行，保留关系方向、置信信息和有效的源码位置。用[关系练习](../example/Engineering/atlas-graph.json)将 `u_lane` 设为起点，再点 `irq` 和 **追踪到此项**，应经过 `sample_valid`。可点击相邻节点，或将选中节点或路径加入引用。

![从 u_lane 经过 sample_valid 到 irq 的两跳路径](../images/guide/engineering-links.png)

在 **分析证据** 导入已获授权的 [REA](https://github.com/morluto/rea) Evidence 单条记录或包含 `records` 的证据包。视图展示 `operation`、提供方、`confidence`、限制、位置、`normalized_result` 和 `evidence_links`。不执行输入样本，不重放分析，不对证据真实性作背书。默认预览排除顶层 `raw_result` 与主体的 `local_path`，其他字段仍可能含敏感信息。可先导入[仅供练习的模拟记录](../example/Engineering/atlas-evidence.json)。

## 将设计规范用于波形

选择 [Atlas 设计规范](../example/Engineering/DESIGN.md)，或选择已有 [Awesome DESIGN.md](https://github.com/VoltAgent/awesome-design-md) 本地目录。目录模式按文件名识别 `DESIGN.md`。色块来自文档中的三位或六位 HEX。按次序选一到三个色块，点击 **预览波形配色**。它们分别对应数字信号、总线和模拟曲线，应用前可继续微调。取消预览不会改变原配色。

![在设计规范中选择三种颜色并预览波形](../images/guide/engineering-design.png)

使用第三方规范先检查文档头部的作者、来源和许可。项目只随附自己的演示规范。部分规范受 [getdesign.md 文件许可](https://getdesign.md/license) 约束。

## 协作任务与外部程序

**协作任务** 里先选操作，再点 **检测本机** 或 **选择程序**。核对完整路径和工作区，点击 **检查并运行**。命令使用独立参数传给选中的程序，不拼接 Shell 命令。任务参数可能对本机同权限进程可见，不要填密钥。工具自己的配置、钩子、账户、网络访问和工作目录均可能影响结果。

| 工具 | 可执行操作 | 环境要求 |
|---|---|---|
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | 进入工作区助手，启用已审阅的 Skills，配置模型与 MCP | 当前账户能运行 `dsh`，具备可用的模型服务 |
| [Graphify](https://github.com/Graphify-Labs/graphify) | 调用 `graphify update` 更新当前代码图，成功后读取结果 | 对应包名为 `graphifyy`。更新会写入工程里的 `graphify-out`，请先检查已有产物 |
| [REA](https://github.com/morluto/rea) | 检查本地工程中已授权的二进制设备树，读取返回的 JSON | 选择 `rea` 可执行文件，或选择官方 `rea-agents/scripts/rea.mjs` 和本机 Node.js。设备树填相对路径 |
| [Orca](https://github.com/stablyai/orca) | 列出配对主机、列出或读取会话、启动 Agent、向指定会话提交任务，或导入已有 JSON | 需要已配置的 `orca` 或 `orca-ide` 命令和对应主机权限。在远端启动时明确填写目标工作树 |
| [Claw Code](https://github.com/ultraworkers/claw-code) | 查询状态、只读审阅，导入 JSON 或 JSONL。审阅使用 `read-only` 和 `read,glob` 工具集，可另填模型标识 | 使用上游 Rust 构建的 `claw` 程序。需按该工具的说明设置模型。独立程序本身仍需信任 |

任务列表按当前工程保留最近结果，可分别停止本地命令或将两份结果加入待发送引用。最多同时运行四个本地命令。终止本地等待不会撤回已经提交到 Orca 的远端任务。更换工作区将清除当前工具界面中的文件引用和未持久化的结果。没有配置外部工具时，导入 JSON、查找关系、浏览已安装技能和预览设计规范仍可使用。

[实测、环境和已知限制](../engineering/engineering-preview.md) · [普通问答、模型配置与资料授权](assistant.md)
