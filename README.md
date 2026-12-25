# DigWriter

**FPGA / 数字电路工程师的本地 Markdown 文档工作台。**

寄存器手册、AXI/PCIe/DDR 接口说明、时序图、框图、引脚表、验证计划、电路仿真、RTL 综合与波形、跨文档知识图谱，全部放进一个基于**面板**的离线工作区；文档就是标准 Markdown，直接进 Git。

- Windows 10 / 11，桌面端离线运行；文档默认不出本机
- 17 个可拖拽停靠的面板，6 个分组（导航 / 数据 / 编辑区 / 终端 / 工具 / 资源）
- 寄存器位域、WaveDrom 时序、Mermaid、CircuitJS 仿真、drawio、HDL View 都在本地渲染
- 内置 Git 面板与冲突解决、本地/远程终端、文献库、术语表和 AI 助手（可选）
- 工作区全文检索（`Ctrl+Shift+F`，分词 / 正则 / 符号名）与文档体检 2.0（长列表分批 + 复制 JSON / CSV）
- 性能 HUD 2.0（长帧首因归因 + 会话基线 JSON）、命令面板 2.0（固定 / 最近 / 别名 + 插件命令）、设置「能力清单」本地插件注册表（v1.45.0）；PDF 预览支持 Ctrl+滚轮缩放与页内/外部链接跳转（v1.45.2）
- 验证记录结构化（终端「插入验证记录」带退出码 / 工具 / 耗时 `sf-validation/1` 元数据围栏）、只读文档结构 JSON（`SF.doc.structure()`，`sf-doc-structure/1`）与文档体检「术语/信号名一致性」规则（v1.46.0）
- PDF 预览支持无限缩放（0.1%–100000%）、跳转回撤（工具栏 ↶ / `Alt+←`，最多 100 步历史）与缩放流畅度优化（v1.47.0）
- PDF 浏览体验 2.0：巨型 PDF 在面板伸缩/窗口拉伸期间不逐帧重排，拖动停靠面板不再黑屏，切换布局预设不再与 Markdown 编辑区叠挤（v2.0.0）
- PDF 预览引擎重构：底层切换为本地 MuPDF WASM，页壳虚拟化 + 双缓冲缩放不白屏，跳转只渲染目标页附近，高倍搜索命中自动横向滚入视野（v2.1.0）
- PDF 高倍清晰与面板拖拽流畅：超高倍缩放时按 512px 瓦片局部重渲染（MuPDF `region` 参数，只栅格化视口附近），放大不再糊、横向滚动可达页面边缘；拖分隔条/拖标签/拉窗口时冻结 ZiroEDA iframe 与图谱 PixiJS 后备缓冲尺寸，拖动帧率稳定 60fps（v2.2.0）
- 保存保留原文件的 CRLF/LF 与 UTF-8 BOM，`git diff` 只剩真正改动的行

<p align="center">
  <img src="docs/images/readme/hero.png" alt="DigWriter 主界面：文件树、Markdown 寄存器文档、寄存器面板、终端与 Git 面板">
</p>
<p align="center"><sub>主界面：文件 / 大纲 / 术语 / 寄存器面板 + 中间 Markdown 编辑区 + 右侧工具与 Git 面板</sub></p>

## 下载与安装

### 系统要求

- Windows 10 / 11 x64
- Microsoft Edge WebView2（Windows 10/11 通常已内置；缺失时安装微软官方 **Evergreen Standalone Installer x64**：<https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/>）

### 获取 v2.12.0

- **GitHub Releases**：<https://github.com/xydd945/TechWrite/releases/tag/v2.12.0>
- **Gitee Releases**：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v2.12.0>
- 发布资产：
  - `DigWriter_2.12.0_x64-setup.exe` 为 Windows 安装版。双击运行，已安装时可更新、重新安装或卸载 DigWriter。
  - `DigWriter_2.12.0_x64-portable.zip`：便携版，解压后运行 `dig-writer.exe`，不写注册表、不装服务
  - `SHA256SUMS-v2.12.0.txt`：安装版 / 便携版 / `dig-writer.exe` 的实测 SHA256
- 本轮变更与实测校验值见 [v2.12.0 发布说明](docs/reports/2026-12-25-2.12.0-发布说明.md)
- 发行版仅保留当前 v2.12.0

### 从源码构建的 Windows 安装向导

双击安装包后，三张卡片直接悬浮在桌面上。第一张卡片可选择目录、设置桌面快捷方式，检测到已安装版本时还可更新、重新安装或打开卸载程序。第二张卡片显示实际安装进度。第三张卡片可启动 DigWriter 或结束安装。

波纹背景和窗口按钮都在卡片内。拖动卡片顶部可以移动向导。每一步完成后，当前卡片翻到最后，开启系统的“减少动态效果”后直接切换。详见[安装向导变更与验证记录](docs/reports/2026-12-26-安装向导.md)。

## 界面总览：17 个面板，6 个分组

DigWriter 的菜单、命令面板（`Ctrl+Shift+P`）与设置里的「能力」清单，都从同一份面板注册表派生：`ui/js/dock.js` 的 `PANELS` + `GROUPS`。

```mermaid
flowchart TB
  W["DigWriter 工作台"]
  W --> N["导航<br/>文件 · 大纲 · 图表 · 标注"]
  W --> D["数据<br/>术语 · 寄存器 · 附录 · 参考"]
  W --> E["编辑区<br/>Markdown / PDF / 图片 / drawio / 电路"]
  W --> T["终端<br/>终端 · 远程"]
  W --> U["工具<br/>AI 助手 · DigCalulator · ZiroEDA · HDL View"]
  W --> R["资源<br/>图谱 · Git"]
```

| 分组 | 面板 | 一句话用途 |
| --- | --- | --- |
| 导航 | 文件 | 浏览工作区文件树，打开 Markdown / PDF / 电路 / drawio / RTL / 图片 |
| 导航 | 大纲 | 按 H1–H6 跳转、筛选、折叠；自动跟随标题编号规则 |
| 导航 | 图表 | 汇总本文图片、电路、Mermaid、表格；题注、体检、复制/插入清单 |
| 导航 | 标注 | 集中查看高亮与笔记，点击跳回原文 |
| 数据 | 术语 | 中英术语、别名、定义统一维护，正文自动高亮 |
| 数据 | 寄存器 | 从 `regmap` 或 C/Verilog 生成位域图，编辑组表寄存器并导出 |
| 数据 | 附录 | 列出文档附录章节，一键新建附录并跳转 |
| 数据 | 参考 | 参考文献库与引用管理（GB/T 7714、IEEE、APA 7） |
| 编辑区 | 编辑区 | 渲染 / 源码 / 并排三视图，承载全部文档编辑与预览 |
| 终端 | 终端 | 本地 PowerShell / cmd 多标签终端，可插入验证记录到文档 |
| 终端 | 远程 | SSH 工作区、远端目录浏览与编辑、远端 PTY、端口转发 |
| 工具 | AI 助手 | 内置完整 DSH 运行时（工作区工具、技能、MCP、子代理、会话与原生命令），基于当前文档 / 选择内容问答，回答附出处 |
| 工具 | DigCalulator | 整数 / 浮点 / 定点三种模式，位网格与 IEEE-754 编解码 |
| 工具 | ZiroEDA | 内置离线原理图编辑器（KiCad 风格工程） |
| 工具 | HDL View | Yosys wasm 本机综合、DigitalJS 电路图、波形图与工程管理 |
| 资源 | 图谱 | 标题层级、笔记锚点、跨文档连接组成的动态知识图谱 |
| 资源 | Git | 分支、变更、暂存、提交、历史，以及三方冲突解决 |

### 停靠布局、浮动与预设

- 面板标签可拖拽拆分 / 合并 / 停靠；支持最大化、浮动与关闭
- 面板菜单（窗口右上角工具条或「视图 → 面板」）可勾选显示 / 隐藏任意面板
- 提供 6 套布局预设（写作 / 校对 / 编码 / 硬件开发 / RTL 设计 / 波形验证），可另存自定义布局
- 布局、面板显隐和尺寸自动持久化；`Ctrl+Alt+R` 重置布局
- 窗口缩放与拖拽结束前不逐帧重排终端，避免 WebView2 高负载黑屏

<p align="center">
  <img src="docs/images/readme/dock-presets.gif" alt="停靠布局预设切换演示">
</p>
<p align="center"><sub>布局预设切换：面板分组、浮动与最大化实时重排</sub></p>

## 逐面板详解

### 导航组

#### 文件

- 打开一个普通文件夹作为工作区（建议直接选 Git 仓库根目录或 `docs/`）
- 文件树支持展开 / 折叠、刷新、右键菜单（新建文件 / 文件夹、重命名、删除、复制路径等）
- 可打开：Markdown、PDF、图片、`.cir` 电路、`.drawio` 工程图、`.v` / `.sv` RTL、CSV / JSON 等文本
- 文件节点按类型显示图标与格式徽标（MD / SVH / SV / PDF / JSON 等）

#### 大纲

- 自动提取 H1–H6 标题形成大纲树，点击跳转到对应章节
- 顶部筛选框输入即过滤，命中项保留祖先与子孙；`Esc` 清空、`Enter` 跳到首个命中
- 跟随「标题编号」设置显示章号；标题折叠状态按文档记忆

<p align="center">
  <img src="docs/images/readme/outline-figures.png" alt="大纲与图表面板：292 项大纲、103 项图表">
</p>
<p align="center"><sub>左侧「图表」+「大纲」面板：自动汇总 103 个图表对象，大纲筛选定位 292 个标题</sub></p>

#### 图表

- 自动收集当前文档的图片、电路图、Mermaid、表格，按章节编号
- 图 / 表支持题注（`^ 图 {#fig:id} 标题`、`^ 表 {#tab:id} 标题`），与正文 `/ref{}` 交叉引用
- 「文档体检」按钮（图表面板头部）或右键文档 →「文档体检」：汇总断链引用、缺题注、列数不齐、术语未用、资源缺失、内部链接失配、接口表 ⇄ RTL 端口一致性等 8 类问题，只读不改文档
- 体检报告每组问题首批显示 50 条，长列表可点「显示更多（剩余 N 条）」每次再展开 50 条；弹窗底部支持「复制清单」「复制 JSON」「复制 CSV」（JSON / CSV 为全量导出，每组 50 条分页不影响导出）；窄窗口下条目自动折行
- 底部「复制清单」「插入到文末」一键生成图目录 / 表目录 Markdown

#### 标注

- 选中正文文字浮出工具条：高亮、写笔记、加为术语
- 标注按条目列出，点击跳回原文位置
- 标注和笔记存到 `.digwriter/`，可随 Git 提交；支持「清除全部标注」

### 数据组

#### 术语

- 维护多张术语表：中文名、英文名、别名、定义、来源
- 中文名、英文名、别名在正文全文自动匹配高亮；支持字体 / 字重 / 颜色 / 显示格式自定义
- 支持 JSON / CSV / Markdown 导入与导出，也可把术语表直接插入到文档
- 正文划词工具条「加为术语」即登记

<p align="center">
  <img src="docs/images/readme/terms.png" alt="术语面板：术语表、筛选、样式与导出">
</p>
<p align="center"><sub>术语面板：多条术语自动高亮正文，侧栏可筛选、切换样式与导出 CSV/HTML/JSON</sub></p>

#### 寄存器

- 在 Markdown 里写 `~~~regmap { … } ~~~` 即可渲染位域图（位域名、位号、访问属性、复位值、字段宽度不足自动省略）
- 位域互相重叠、超出寄存器宽度、地址区间重叠、越出组 `size` 范围都会显示只读警告徽标
- 「识别代码」可以从 C / Verilog 代码中提取寄存器定义
- 侧栏支持「列表」与「地址映射」两种视图；可拖拽寄存器表跨组移动、编辑组 / 表 / 寄存器、`Ctrl+滚轮` 调字号
- 导出：Markdown / 单文件 HTML / Excel（每组一 sheet，末尾附地址概览）/ C struct / C 宏 / Verilog struct / Verilog 宏 / UVM RAL（`.sv`）/ SystemRDL（`.rdl`）/ WaveDrom `reg`（`.json`）
- 正文用 `/ref{reg:CTRL}` 引用寄存器

<p align="center">
  <img src="docs/images/readme/register-render.png" alt="DigWriter 渲染视图：寄存器组与位域图（SPI 控制、状态、中断使能寄存器）">
</p>
<p align="center"><sub>渲染视图：多寄存器组与位域图，示例文档「寄存器体系测试」</sub></p>

#### 附录

- 自动列出文档中的「附录」章节，点击跳转
- 「+ 附录」一键在文末创建附录章节（按 A / B / C 顺序编号）
- 附录中的图表按 `图 A-1` 方式编号，正文可正常 `/ref{}` 引用

#### 参考（参考文献）

- 多文献库管理：`+ 文献` 新建、导入 CSL JSON / RIS / BibTeX、导出文献库
- 支持 GB/T 7714、IEEE、APA 7 三种引用样式
- 按标题 / 作者 / key 搜索；正文选词即可引用，文末自动生成参考文献表

### 编辑区

- 三种视图：渲染（所见即所得）/ 源码 / 并排；滚动位置按标题恢复
- 支持 Markdown 扩展：
  - 寄存器 `regmap` 块与位域图
  - `wavedrom` 时序图
  - 离线 Mermaid 11（流程图、时序图、类图、状态图、ER、甘特图、饼图、思维导图、时间线、C4、架构图等）
  - `.cir` CircuitJS 仿真标签页与文档内缩略图卡片（内置 CircuitJS 与 366 个官方示例）
  - `.drawio` / `.dio` 工程图独立标签页（内置 drawio v32.7.7 离线包，约 1.2 秒自动保存）
  - GFM 表格（表头吸附、列宽拖拽、表号与交叉引用）；右键表格支持 CSV / TSV 复制与粘贴为新表
  - Verilog / SystemVerilog / C / C++ 代码高亮
  - LaTeX 公式、脚注
- 编辑辅助：
  - `Ctrl+F` / `Ctrl+H` 搜索与正则替换（焦点在终端时 `Ctrl+F` 归 shell，终端内查找用 `Ctrl+Shift+F`）
  - `Ctrl+Shift+F` 工作区全文检索（焦点不在终端时）：分词 / 正则 / 符号名三档模式，按文件分组列出命中并点击跳到对应文件与行；只扫文本源码（Markdown / HDL / C / C++ / 脚本 / 配置等 32 种扩展名），最多扫描 1000 个文件、200 处命中，超出截断，读失败的文件跳过计数
  - 标题折叠、长表格表头吸附、表格列宽拖拽、标题编号（数字 / 中文 / 罗马数字）
  - 提示块 `> [!NOTE]` / `> [!WARNING]` 等 12 类语义、可自定义标题与 `+` / `-` 折叠
  - 剧透语法 `||……||` 默认遮挡，点击揭示
  - 浏览位置栈（`Alt+←` 返回上一处）
  - 空段落输入 `/` 唤起斜杠菜单（标题、表格、公式、代码块等）
  - 顶部历史按钮与命令面板 `Ctrl+Shift+P`（v1.45.0：固定 / 最近 / 别名排序与行内操作，面板内 `Ctrl+Enter` 固定当前行，并接入本地插件贡献的命令）
  - 性能 HUD 2.0（v1.45.0）：帧间隔超过 50ms 时显示首因任务 `· 首因 <task> <ms>ms`，「基线」按钮复制整 app 会话基线 JSON（`sf-perf-session/1`）
  - 新建文件使用应用内弹窗，默认按输入文件名创建（不自动补后缀）；代码编辑区双击标识符会整词高亮全文同名，变量悬浮信息仅在按住 Ctrl 时显示
- 交付出口：单文件 HTML（图片、题注、标注、Mermaid、时序图随文档带走）、CSV、图表清单、Excel、UVM RAL、SystemRDL 等

<p align="center">
  <img src="docs/images/readme/editor-split.png" alt="DigWriter 并排视图：左侧源码、右侧渲染预览">
</p>
<p align="center"><sub>并排视图：左侧源码、右侧渲染预览，滚动位置按标题同步</sub></p>

### 终端组

#### 终端（本地）

- 本地 PowerShell / cmd 多标签终端，可新建、关闭、调整大小
- 终端输出与配色跟随主题（xterm 256 色）
- 支持鼠标点击与 TUI 应用（vim / htop / mc 等）的鼠标事件
- 右键菜单可把当前终端最近 N 行（默认 40，可调 1–200）按「`### 时间 · 标签` + `text` 围栏」插入到当前文档的「验证记录」小节
- 右键菜单第二项「插入验证记录（带元数据）」（v1.46.0）：弹窗填写退出码（仅整数）、工具、工具版本、耗时 ms，在「`### 时间 · 标签` + `text` 围栏」之后追加一行 `sf-validation` 元数据围栏（`schema: 'sf-validation/1'`，10 键）；状态由退出码派生（`0` → `passed`、非 0 整数 → `failed`、留空或非整数 → `unverified`）；取消不注入，既有「插入验证记录」行为不变
- 面板拖动 / 缩放期间延迟重排，避免高频 `fit` 导致 WebView2 黑屏

<p align="center">
  <img src="docs/images/readme/terminal.png" alt="本地终端面板：PowerShell 多标签，显示 git log 输出">
</p>
<p align="center"><sub>终端面板：本地 PowerShell 标签页，右键可把最近输出插入文档的验证记录</sub></p>

#### 远程（SSH 工作区）

- 连接 SSH 主机后自动上传并在远端启动 `digwriter-server`，把远端目录当工作区
- 支持密码 / 私钥认证与首次连接指纹确认（TOFU）
- 远端目录树浏览、Markdown 编辑保存（保存前比对 mtime/size，冲突时提示）、多标签远端 PTY 终端、端口转发
- 远端 server 不可用或平台不支持时自动降级为 SFTP 浏览 / 编辑，面板显示原因
- 远端支持 Windows x64 / Linux x64

<p align="center">
  <img src="docs/images/readme/remote.png" alt="远程面板：SSH 连接表单与远端工作区">
</p>
<p align="center"><sub>远程面板：SSH 连接配置、远端工作区与端口转发入口</sub></p>

### 工具组

#### AI 助手（可选）

- 通过 DeepSeek Harness 调用所配置的模型；不主动使用时不联网
- 内嵌完整 DSH 运行时（官方 `dsh-base` + `dsh-sdk-app` 配置）：工作区读写、终端与搜索工具、技能、MCP、子代理与跨重启会话恢复
- 原生斜杠命令直达 DSH 注册表：`/compact`、`/permission <preset>`、`/plan [off|…]`、`/goal […]` 及中文别名（如 `/目标 clear`），不包装为普通提示词；其余输入按当前文档上下文提问
- 可让 AI 总结当前文档、列写作计划、整理提纲、检查结构，或对选中段落提问
- 回复进行中可插话；停止后可在原会话上继续
- 回答末尾「出处：」渲染为可点击条目，可定位回图表 / 标题 / 寄存器锚点

<p align="center">
  <img src="docs/images/readme/agent.png" alt="AI 助手面板：当前文档上下文、快捷指令与输入框">
</p>
<p align="center"><sub>AI 助手面板：基于当前文档上下文问答，回答附可点击出处</sub></p>

#### DigCalulator

- 整数模式：QWORD / DWORD / WORD / BYTE、有符号补码、HEX / DEC / OCT / BIN、64 位位网格
- 浮点模式：IEEE-754 binary16 / bfloat16 / binary32 / binary64 编解码与字段检查
- 定点模式：自定义 Qm.n 换算、舍入与饱和，位网格区分整数位与小数位，并显示转换误差（绝对值 + LSB / ULP）
- 可直接打开为浮动面板，计算过程不写入文档

<p align="center">
  <img src="docs/images/readme/calc.png" alt="DigCalulator面板：表达式输入、进制结果与位网格">
</p>
<p align="center"><sub>DigCalulator面板：表达式与位网格联动，支持整数 / 浮点 / 定点三种模式</sub></p>

#### ZiroEDA

- 内置离线原理图编辑器，支持载入示例工程与 `.kicad_pro` / `.kicad_sch` 工程文件
- KiCad 风格界面：工程层次结构、元件库、符号库、网络标签、属性面板与筛选器
- 面板支持浮动、最大化；与编辑区、文件树共享工作区路径
- 可通过同源 iframe 通道由 AI 助手操作（载入工程、快捷键等）

<p align="center">
  <img src="docs/images/readme/ziro.png" alt="ZiroEDA 面板：原理图编辑器与 DevEBox 示例工程">
</p>
<p align="center"><sub>ZiroEDA 面板：离线原理图编辑器，已载入示例工程并自适应缩放</sub></p>

#### HDL View

- 工程管理：把工作区里的 `.v` / `.sv` 加入 HDL View 工程（支持多文件与子模块，`include` 按源文件目录解析）
- **Yosys WebAssembly 本机综合**：不联网、不上传；可生成 `hdl-filelist.f`
- 综合目标可选「通用单元」或「Xilinx 7 系列」（LUT6 / FDRE / CARRY4，并报告面积）
- 源码悬停显示模块定义位置与端口；`Alt+点击` 跳转到定义；slang 跨文件诊断
- Yosys 前端不支持 SystemVerilog `package`：综合失败时自动扫描行首 `package` 声明，把「SystemVerilog package 未被当前 Yosys 前端接受：<文件> 第 <行> 行（请从 HDL 工程移出该文件后重试）」写入错误与日志开头（最多列 5 处，注释 / 字符串里的同名文本不误报）；没有 package 时沿用原有 Yosys 错误摘要
- DigitalJS 电路图：滚轮以光标为锚点缩放、拖拽平移、适应窗口、复制 PNG（透明背景、2 倍像素）；门 / 触发器 / 总线切片等元件与端口字号放大，重复网络标签去重
- 波形图：顶层端口实时波形；总线折叠 / 进制切换 / 模拟波形 / 拖拽排序 / 框选缩放 / 刻度带 / 四套配色 / 复制 PNG
- 四段中文示例：分频计数、四选一多路器、三段式状态机、八位加法器

```mermaid
flowchart TD
  A["点击「综合并仿真」"] --> B["findSvPackages：扫描源文件行首 package 声明"]
  B --> C{"综合是否失败"}
  C -- "成功" --> D["DigitalJS 电路图 / 波形图"]
  C -- "失败且存在 package" --> E["error 与日志开头：文件 第 N 行 + 移出建议"]
  C -- "失败且无 package" --> F["沿用 Yosys 原始错误摘要"]
```

<p align="center">
  <img src="docs/images/readme/hdl-wave.png" alt="HDL View 面板：状态机示例的综合波形">
</p>
<p align="center"><sub>HDL View 波形图：三段式状态机示例，顶层端口按拍记录（22/120 点）</sub></p>

### 资源组

#### 图谱

- 从文档实时生成动态图谱：H1–H6 标题节点、笔记 / 静态锚点节点、跨文档连接
- 连接按语义分为结构边、同文档跨级边、跨文档边（图例与悬浮提示同步）
- 悬浮节点可展开 / 连接 / 新建节点；悬浮节点或边高亮完整通路
- 滚轮缩放、拖拽平移、复位、面板最大化、全局小地图；位置按文档保存
- 布局与配色在「设置 → 知识图谱」中调整

<p align="center">
  <img src="docs/images/readme/kb.png" alt="图谱面板：SpaceFibre 文档的标题层级与跨文档连接">
</p>
<p align="center"><sub>图谱面板：标题层级实时生成节点，右侧小地图定位全图</sub></p>

#### Git

- 在侧栏显示分支、变更文件、提交说明、暂存 / 提交、历史提交
- 支持获取、拉取、推送，变更文件勾选后提交所选，或暂存全部
- 冲突解决面板（v1.42.2）：显示合并 / 变基 / 拣选 / 回退状态与三方内容（`base` / `ours` / `theirs`），支持四种策略：
  - 取我们（`ours`）
  - 取他们（`theirs`）
  - 拼接两边（`union`）
  - 删除该文件（`delete`）
- 全部冲突解决后可「继续」当前 Git 操作，或「中止」回到操作前的 HEAD
- 二进制冲突只允许整体选边，不展示乱码

<p align="center">
  <img src="docs/images/readme/git.png" alt="Git 面板：变更列表、提交说明与提交所选、暂存全部">
</p>
<p align="center"><sub>Git 面板：当前分支、变更文件勾选、提交说明与提交 / 暂存操作</sub></p>

## 主题：16 套 VS Code 内置配色

设置 → 主题提供 VS Code 自带的 16 套配色（Dark Modern 默认、Light Modern、Dark+、Light+、Monokai、Solarized Dark/Light、High Contrast 等），代码高亮、终端 ANSI 色、Mermaid、图谱、寄存器表和导出 HTML 共用同一套变量，切换即时生效。

设置 → 面板图片背景提供 10 种离线 SVG 低可视度纹理（细网格 / 微点阵 / 斜线 / 交叉网 / 波纹 / 蜂窝 / 碳纤 / 校准十字 / 同心环 / 砖纹），也可选择本机图片作为停靠面板背景；支持全部面板或单个面板、浓度 4%–50% 调节，配置保存本机。

<p align="center">
  <img src="docs/images/readme/theme.gif" alt="主题切换演示">
</p>
<p align="center"><sub>主题切换：编辑器、侧栏、终端与各渲染面板同步换色</sub></p>

## 性能归因、命令面板 2.0 与本地插件（v1.45.0）

### 性能 HUD 2.0：长帧归因与会话基线

- 7 个渲染调度任务（`preview` / `outline` / `count` / `sections` / `termMarks` / `listmap` / `codeHighlight`）自动量取耗时并记入内存聚合；帧间隔 `dt > 50ms` 时，HUD 的 `.perf-top` 显示当帧耗时最大的任务（如 `· 首因 preview 70ms`，无归因显示 `· 首因 —`）
- HUD 新增「基线」按钮：点击复制整 app 会话基线 JSON（`schema: 'sf-perf-session/1'`，含 fps / 长帧 / p95 / 最差 / 平均、`longTop` 首因排行、任务聚合、文档路径与字数、版本号）
- `SF.perfHud` 公开面在既有 8 键（`key/summarize/apply/mount/unmount/isRunning/stats/samples`）基础上新增 `noteTask(task, ms)`、`tasks()`、`session()`、`reset()`、`copySession()`
- 仅内存聚合：标签上限 32、单帧缓冲 64 条、采样 240 帧；不新增定时器 / rAF 调用点，不写 `localStorage`

```mermaid
flowchart LR
  T["7 个渲染调度任务<br/>preview · outline · count · sections · termMarks · listmap · codeHighlight"] --> N["noteTask 耗时聚合<br/>标签 ≤32 · 单帧缓冲 ≤64"]
  N --> F{"帧间隔 dt > 50ms？"}
  F -- "是" --> L["longTop 归因<br/>取当帧最慢任务（最多 3 条）"]
  F -- "否" --> S["仅计入帧统计"]
  L --> H["HUD：· 首因 preview 70ms"]
  H --> B["「基线」按钮 → copySession()<br/>sf-perf-session/1 会话 JSON"]
```

### 命令面板 2.0：固定 / 最近 / 别名

- 空查询排序「固定 → 最近 → 其余」，非空查询保持原有命令顺序并按别名字串追加匹配；固定（上限 12）/ 最近（上限 8）/ 别名（≤40 字符）经 `SF.settings` 保存在本机设置 `sf-desk-cmd-pins` / `sf-desk-cmd-recent` / `sf-desk-cmd-aliases`
- 行内操作：`.cp-pin` 星标固定（不执行命令）、`.cp-alias-btn` 展开行内别名输入框（Enter / blur 提交、Esc 取消）；`Ctrl+Enter` 固定当前行
- `SF.cmdPalette` 新增 `run(id)` 统一调用口（不懒创建面板），并自动纳入本地插件贡献的命令（`plugin.<pluginId>.<cmdId>`，归入「插件」分组）

### 本地插件注册表与能力清单 2.0

- 设置 →「能力」页新增插件分区：摘要（已注册 / 已启用数量）、插件行（标题与版本、分组 / 成本 / 本地注册、描述、命令与面板计数、启用复选框）与「复制插件清单（JSON）」按钮；清单 `schema: 'sf-plugins/1'`
- `SF.plugins` 提供 `register / list / setEnabled / commands / manifest`（`API_VERSION = '1'`）；只做**本地注册**，不做插件市场与远程安装；启停状态保存本机设置 `sf-desk-plugins`
- 既有 17 个面板行（`.ability-row`）与 `SF.dock.abilityAudit()` 能力审计口径不变，插件行独立使用 `.plugin-row`

## 验证记录、文档结构 JSON 与术语一致性（v1.46.0）

### 验证记录结构化（`sf-validation/1`）

- 终端右键「插入验证记录（带元数据）」弹 4 项输入对话框：退出码（只接受整数，字符串 / 小数 / 留空记 `null`）、工具（trim，空串 → `null`，超 80 字符截断）、工具版本（同上）、耗时 ms（有限且 ≥0 的数，允许小数）；在既有 `### YYYY-MM-DD HH:MM · 标签` + `text` 围栏之后追加 1 行 `sf-validation` 元数据围栏，JSON 单行、10 键按序 `schema, timestamp, label, shell, lines, tool, toolVersion, exitCode, durationMs, status`
- `status` 一律由 `exitCode` 派生：`0` → `passed`、非 0 整数 → `failed`、`null` → `unverified`（写入与解析都重算，不采信 JSON 里自带的 `status`）；无终端时提示「请先打开终端」且不注入，取消不改正文
- 解析：`SF.validation.parse(md)` 与 `SF.markdown.parseValidationRecords(md)` 同源、纯函数（不访问 DOM / localStorage、不写文件、不改输入、不抛）；旧式「标题 + `text` 围栏」记录仍被识别为 `legacy`（`status: 'unverified'`、`metaLine: 0`）；嵌套围栏、坏 JSON、错 schema、空围栏均忽略
- 交付 HTML 同目录的 `.manifest.json` 追加 `validation` 摘要（`records` / `passed` / `failed` / `unverified` / `latest`）：只统计顶层 `sf-validation` 围栏的有效记录，`exitCode` 为 JSON 整数时按值归类，`latest` 取最大非空 `timestamp`（无则 `null`），`records == 0` 时整段省略；既有 manifest 键与原值口径不变

```mermaid
flowchart LR
  T["终端右键「插入验证记录（带元数据）」"] --> D["元数据对话框<br/>退出码 · 工具 · 工具版本 · 耗时 ms"]
  D --> B["validationRecordBlock()<br/>heading + text 围栏 + sf-validation 围栏"]
  B --> P["parseValidationRecords()<br/>status 由 exitCode 重算 · legacy 兼容"]
  P --> S["SF.doc.structure()<br/>sf-doc-structure/1 只读 JSON"]
  P --> M[".manifest.json<br/>validation 摘要：records / passed / failed / unverified / latest"]
  S --> C["编辑菜单「复制文档结构 JSON」"]
```

### 只读文档结构 JSON（`sf-doc-structure/1`）

- 编辑菜单「复制文档结构 JSON」（命令面板可检索，id `doc-structure-copy`）；接口 `SF.doc = { schema: 'sf-doc-structure/1', structure(), copyStructure() }`，无文档时 toast「请先打开一份 Markdown 文档」且不复制
- 顶层 10 键 `schema, schemaVersion, generatedAt, file, title, stats, headings, codeBlocks, records, images`；`stats` 6 键（`lines` / `chars` 按 Unicode 标量 / `headings` / `codeBlocks` / `records` / `images`）
- `headings` 只计围栏外 ATX 标题（`level` / `text` / 1 基 `line`）；`codeBlocks` 记录 `lang` / `fence` / `line` / `endLine` / `closed`（`sf-validation` 围栏也计入）；`records` 直接复用 `parseValidationRecords`；`images` 只计围栏外行内图片；纯函数、只读、O(n) 单次行扫描，不写文件、不写 `localStorage`

### 术语 / 信号名一致性体检

- 编辑菜单「术语/信号名规则…」（id `term-rules-edit`）打开 JSON 编辑模态，规则存 `SF.settings` 的 `sf-desk-term-rules` 子键（`schemaVersion` / `flagWords` / `ignoreWords` / `ignoreRegExpList` / `ignoreCase`），经 `SF.termRules.get / set / edit` 读写；非法规则 toast 且不写，坏 JSON 回退空规则不抛
- `flagWords` 条目 `from: to`（按第一个冒号拆分，兼容全角；含 ASCII 字母数字时加词边界）；术语大小写按术语 `en` / `name` 忽略大小写找同形词（要求匹配 `^[A-Za-z][A-Za-z0-9_-]*$` 且长度 ≥ 2）；`ignoreWords` 精确跳过、`ignoreRegExpList` 覆盖区间跳过
- 只建议、不自动改正文；跳过围栏内行与行内代码，按行去重，单组上限 200 条；有规则且命中时文档体检追加第 9 组 `consistency`（「术语/信号名一致性」），无规则 / 无命中时仍为 6 组

## 典型工作流

```mermaid
flowchart LR
  A["Ctrl+Shift+F<br/>工作区全文检索（分词 / 正则 / 符号名）"] --> B["按文件分组的结果<br/>点击打开并跳到对应行"]
  B --> C["编辑 / 保存"]
  C --> D["文档体检 2.0<br/>每组每批 50 条 + 显示更多"]
  D --> E["复制清单 / 复制 JSON / 复制 CSV"]
  E --> F["Git 面板提交"]
```

1. **寄存器手册到验证侧交付**：写 `regmap` 块 → 「寄存器」面板点「识别代码」导入 C / Verilog → 校正组 / 表 / 寄存器 → 导出 Excel、C 头文件、Verilog、UVM RAL、SystemRDL 或 WaveDrom JSON
2. **RTL 到波形**：把 `.v` / `.sv` 加入 HDL View 工程 → 选综合目标 → 「综合并仿真」看 DigitalJS 电路图 → 切「波形图」检查顶层端口 → 复制 PNG 贴进文档
3. **评审与交付**：划词高亮 / 写笔记 / 加为术语 → 右键「文档体检」查断链、题注、内部链接与接口一致性 → 导出单文件 HTML 或 Excel → Git 面板提交
4. **跨文档知识管理**：用 `[[n:id]]` 静态锚点与 `[[d:id]]` 笔记节点连接设计说明、验证计划、寄存器手册 → 图谱面板查看跨文档关系
5. **跨文档定位与评审收口（v1.44.0）**：`Ctrl+Shift+F` 工作区全文检索定位到文件与行 → 修改保存 → 右键「文档体检」看 8 类问题（「显示更多」展开长列表）→「复制 JSON / CSV」交给脚本或评审记录 → Git 面板提交
6. **性能归因与扩展（v1.45.0）**：大文档卡顿 → HUD 看 `· 首因 <task> <ms>ms` → 点「基线」复制会话 JSON 留证 → 命令面板固定常用命令 / 设别名 → 设置「能力清单」查看并启停本地注册插件 → 在 linked worktree 里导出 HTML，`.manifest.json` 的 `git.commit` 不再丢失
7. **验证记录与结构留证（v1.46.0）**：终端右键「插入验证记录（带元数据）」写退出码 / 工具 / 耗时 → 记录带 `sf-validation/1` 元数据围栏 → 导出 HTML 时 `.manifest.json` 的 `validation` 汇总 passed / failed / unverified → 编辑菜单「复制文档结构 JSON」交给脚本 → 编辑菜单「术语/信号名规则…」维护禁用词与术语大小写 → 文档体检新增「术语/信号名一致性」组

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+S` | 保存 |
| `Ctrl+Z` | 撤销应用操作；文字输入保持原生撤销 |
| `Ctrl+W` | 关闭当前标签 |
| `Alt+←` | 返回浏览位置栈的上一处 |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | 放大 / 缩小 / 恢复 |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | 加粗 / 斜体 / 下划线 |
| `Alt+Shift+F` | 对齐 Markdown 表格 |
| `/` | 在空段落唤起斜杠命令 |
| `Ctrl+F` / `Ctrl+H` | 搜索 / 替换（终端内 `Ctrl+F` 归 shell） |
| `Ctrl+Shift+F` | 工作区全文检索（焦点在终端时为终端内查找） |
| `Ctrl+Shift+P` | 命令面板（终端内不触发；面板内 `Ctrl+Enter` 固定当前行） |
| `Ctrl+Alt+R` | 重置停靠布局 |
| `Ctrl+Enter` | 发送 AI 消息（焦点在输入框时） |

## 数据、隐私与已知边界

- 工作区就是普通文件夹；文档、图片、`.digwriter/` 和 Git 仓库都在里面
- 文档默认不出本机；Mermaid、WaveDrom、CircuitJS、寄存器图、公式均本地渲染
- AI 助手只有主动使用时才把选中文档内容发送到所配置的模型服务
- 保存保留原文件的换行风格（多数行 CRLF 则继续 CRLF，否则 LF）与 UTF-8 BOM
- 仅支持 Windows 10 / 11，需要 WebView2
- 远程 server 仅支持 Windows x64 / Linux x64；降级 SFTP 后远端终端与端口转发不可用
- PDF 为预览，非 PDF 编辑器；Mermaid 使用严格安全模式，图内 `click` 交互被禁用
- PDF 预览的 Ctrl+滚轮缩放以鼠标位置为锚点，只作用于鼠标所在预览窗；页内链接按目标坐标（XYZ / FitH / FitR / Fit）跳到目标页，外链只有 `http(s)://` 与 `mailto:` 交给系统浏览器，其它协议忽略（v1.45.2）
- PDF 缩放范围为 0.1%–100000%；高倍时 canvas 尺寸受单边 4096、面积 12M 像素上限约束（按页面尺寸等比降采样，只影响位图清晰度，不影响逻辑缩放比例）；跳转回撤最多保留 100 步历史（v1.47.0）
- 巨型 PDF（数百页以上）伸缩停靠面板或拉伸窗口时只在拖拽结束后按最终尺寸重排一次可视页；页面尺寸变化期间已渲染页会短暂使用拉伸位图，停止约 120ms 后按最终比例重建（v2.0.0）
- PDF 预览底层使用本地 MuPDF WASM（`ui/vendor/mupdf/`），页壳只挂载视口附近 ±1 页，位图缓存上限 12 页 / 36M 像素；跳转与搜索远跳只渲染目标页附近窗口（v2.1.0）
- 高倍缩放（整页位图超过单边 2048 或 3M 像素时）启用 512px 瓦片细节层，只渲染视口附近瓦片（并发 2、滚动停顿约 60ms 后刷新、带 256px 过扫描），页底座降为低分辨率底图；瓦片单块上限 2048px / 4M 像素，超出时按比例降采样；该细节层只在滚动/缩放稳定后刷新，拖拽期间不新增渲染任务（v2.2.0）
- 面板拖拽期间（`sash-dragging` / `dock-dragging` / `window-resizing`）ZiroEDA iframe 尺寸冻结为开始拖拽时的像素宽高，图谱面板的 PixiJS 画布延后到空闲时统一 resize 一次，松手后恢复自适应（v2.2.0）
- UVM RAL / SystemRDL / WaveDrom `reg` 导出为子集（宽于 64 位寄存器只加注释不拆分、未识别 access 按 `RW` 生成、缺地址只写注释）
- 工作区检索只扫描文本扩展名白名单（32 种），不扫 PDF / 图片 / 二进制；单次最多 1000 个文件、200 处命中（每文件 20 条），超出截断；正则逐行匹配、不跨行
- 文档体检长列表按每批 50 条展示，导出的 JSON / CSV 为全量；Yosys 前端仍不支持 SystemVerilog `package`，本版只给出文件与行号诊断，需要先移出该文件再综合
- 清理与性能：面板拖拽期间不做逐帧终端 `fit`（v1.42.3 黑屏修复），巨型 PDF 拉伸同样延后到拖拽结束再重排（v2.0.0）；性能 HUD 的 fps / p95 为真机指标
- 性能 HUD 2.0 的归因与会话基线只在内存聚合（不落盘、不写 `localStorage`），会话 JSON 通过「基线」按钮手动复制；标签上限 32、单帧缓冲 64 条、采样 240 帧
- 性能 HUD 在停靠布局下固定在窗口右下角（v1.45.1）：窗口下沿超出屏幕或被任务栏遮挡时，HUD 随之被遮挡；最大化或把窗口移回屏内即可看到
- 命令面板的固定 / 最近 / 别名保存在本机 `sf-desk-settings`（`sf-desk-cmd-pins` / `sf-desk-cmd-recent` / `sf-desk-cmd-aliases`），`SF.settings` 不可用时降级为内存态
- 本地插件注册表 `SF.plugins` 只接受本机 `register()` 注册（无远程安装 / 插件市场）；`apiVersion` 仅 `'1'`；描述符校验失败返回 `null` 且不部分注册；清单 `manifest()` 为 `schema: 'sf-plugins/1'`
- 导出 HTML 同目录的 `.manifest.json` 在 linked worktree 下按 `commondir` 从 common dir 读取 HEAD 引用（松散引用 / `packed-refs`），`git.commit` 不再为 `null`；无 `commondir` 或读取失败时回退原路径
- 验证记录的 `status` 只由 `exitCode` 派生，手写 JSON 里自带的 `status` 不采信；旧式纯 `text` 记录解析为 `legacy` / `unverified`；`durationMs` 非有限或负数记 `null`（v1.46.0）
- `.manifest.json` 的 `validation` 摘要只统计顶层 `sf-validation` 围栏，`records == 0` 时整段省略；源缺失 / 超 16 MB / 非法 UTF-8 时 `validation` 与 `sourceStats` 均省略（非法 UTF-8 时 `source.sha256` 仍按原始字节计算，按规格 R-1.46.0-001）；手写浮点整数值（如 `2.0`）后端按浮点记为 `unverified`（R-1.46.0-002 备案，正常写入路径不产生）（v1.46.0）
- 术语一致性体检只做词表规则级检查（不做 HDL 信号解析级一致性），只建议不自动改正文；规则存 `sf-desk-term-rules` 子键，坏 JSON / 坏正则忽略且不抛；文档结构 JSON 为只读，不写文件、不写 `localStorage`（v1.46.0）

## 版本与反馈

当前版本 **v2.12.0**：本版重点解决公司电脑启动慢、任务栏卡顿：应用启动不再拉起 X Server，仅在 Remote-SSH 连接或手动开启 X11 时按需启动；默认改用支持 XInput2 2.0 的随盘 VcXsrv，并优化端口复用扫描（8514ms → 340ms）。同时 AI 助手在未填 API Key 时自动复用本机 DeepSeek Harness 已登录账号（deepseek-flash）；PDF 原理图大尺寸书签贴页边时按位号文本重新居中放大并高亮。 详细条目见 [CHANGELOG.md](CHANGELOG.md)。

- GitHub Releases：<https://github.com/xydd945/TechWrite/releases>
- Gitee Releases：<https://gitee.com/wymvelyaten/tech-writer/releases>
- 反馈请附：DigWriter 版本、Windows 版本、复现步骤和脱敏后的文档片段

## 开发与测试

```powershell
# 静态回归（jsdom 需要 26；node modules 在 tools 或 .tmp-build/qa/node_modules）
node --check ui/js/app.js
powershell -ExecutionPolicy Bypass -File tools\run-static-regression.ps1 -TimeoutSec 180

# 后端（需要 MSVC 工具链）
cargo check --manifest-path src-tauri/Cargo.toml

# 安装包（Rust / WebView2 三卡片向导，内嵌 Inno Setup 7 安装引擎）
node tools/test-installer.js
cargo test --release --locked --manifest-path src-tauri/inno/launcher/Cargo.toml
cargo build --release --manifest-path src-tauri/Cargo.toml
powershell -ExecutionPolicy Bypass -File tools\build-inno.ps1
```

默认安装包为 `dist/DigWriter_<版本>_x64-setup.exe`。本地重新构建的文件与同版本线上附件可能有不同的校验值。核验下载文件时请使用对应发布页的校验清单。

运行 `src-tauri/inno/launcher/target/package/DigWriter-Preview.exe` 可直接在桌面上预览悬浮卡片。预览程序不含安装引擎，使用模拟进度。同目录的 `preview.html` 可在浏览器中查看，其透明区域会显示浏览器页面的底色。

需求规格、测试报告与发布说明统一放在 [`docs/reports/`](docs/reports/)；示例工程与文档在 [`docs/example/`](docs/example/)。

## 许可证

本项目以 **GNU Affero General Public License v3.0（AGPL-3.0）** 发布，完整条款见 [`LICENSE`](LICENSE)。

第三方组件与许可证见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 和 [`licenses/`](licenses/)。
