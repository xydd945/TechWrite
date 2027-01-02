<p align="center">
  <img src="ui/assets/digwriter.svg" width="90" height="90" alt="DigWriter">
</p>

<h1 align="center">DigWriter</h1>

<p align="center"><strong>从原理图上的网络名，追到 RTL 中的定义和波形里的那一拍。</strong></p>
<p align="center">硬件工程工作台　·　Windows x64　·　本地工程文件　·　AGPL-3.0</p>
<p align="center">
  <a href="#安装和启动">安装</a>　·　
  <a href="#跟着-atlas-做一次评审">Atlas 实例</a>　·　
  <a href="#hdl-ide">HDL IDE</a>　·　
  <a href="#波形调试">波形</a>　·　
  <a href="#设备联调">设备联调</a>　·　
  <a href="#ai-助手">AI 助手</a>　·　
  <a href="docs/guide/README.md">图文手册</a>　·　
  <a href="#开发和验证">开发</a>
</p>

![DigWriter 的文件树、规格文档、采样波形和知识图谱](docs/images/guide/hero.webp)

DigWriter 把 PDF、Markdown、HDL、寄存器表、波形、终端和通信记录放进同一个可停靠的工作台。做一次 FPGA 接口评审时，你可以把时序图留在副屏，一边核对寄存器地址和采样条件，一边在正文记录证据。源码和文档仍是普通工程文件，可以继续用 Git 管理。

<!-- digwriter-version -->
当前版本 **v3.11.0**。 网络面板支持通过 Npcap 接收网卡交付的各类帧，按协议、地址、端口或原始字节筛选显示。PCIe 面板可读取 TLP 和 DLLP 跟踪记录。工程助手可在授权范围内操作面板和工程文件。 TechWrite 是仓库名，应用沿用 DigWriter 产品身份。 [发布页](https://github.com/xydd945/TechWrite/releases/tag/v3.11.0) · [变更记录](CHANGELOG.md)
<!-- /digwriter-version -->

> **首次使用网卡抓包**　可在安装完成页或网络面板选择安装 Npcap。普通版由用户确认后单独获取，不随可分发包附送。[抓包说明与筛选示例](docs/guide/devices.md#tcpudp-与抓包)

## 安装和启动

准备 Windows 10 或 11 x64 以及 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/)。从 [GitHub Releases](https://github.com/xydd945/TechWrite/releases) 或 [Gitee Releases](https://gitee.com/wymvelyaten/tech-writer/releases) 下载程序和同一版本的 SHA-256 清单。

| 选择 | 使用方式 |
|---|---|
| 安装版 | 运行 `DigWriter_<版本>_x64-setup.exe`，选择安装位置。随包提供 X Server、五个预载角色和 Lumi。升级时保留个人配置，只有主动选择清理才会重置 |
| 便携版 | 完整解压 `DigWriter_<版本>_x64-portable.zip`，保留 `resources`，启动 `dig-writer.exe`。需要内置 X Server 时请核对所选包的资源，或使用安装版 |
| 内网部署 | 先准备 WebView2。打开 `DigWriter-Guide.html` 可离线搜索手册、查看原图、下载 Atlas 样例和许可文本 |
| 从源码构建 | 先准备[设计器和 KiCad 资源](docs/engineering/EDA资源.md)，再按[开发指南](docs/guide/development.md)构建。TechWrite 是仓库名，DigWriter 是应用名 |

用 PowerShell 在下载目录运行 `Get-FileHash -Algorithm SHA256 -LiteralPath '.\实际文件名'`，将输出与校验清单中对应文件逐字比较。安装目录与工程目录请分开。[首次使用和升级](docs/guide/getting-started.md) · [安装向导](docs/reports/2026-12-26-安装向导.md)

## 跟着 Atlas 做一次评审

将 [Atlas 教学工程](docs/example/Atlas/) 复制到可写目录，选择 **文件 → 打开文件夹**。以下练习可在本机完成，不需要板卡、SSH 或模型密钥。

| 步骤 | 操作 | 要确认的结果 |
|---|---|---|
| 1. 查图纸 | 打开 [Board.pdf](docs/example/Atlas/Board.pdf)，在文件树下方的 **大纲** 识别电路标签，搜索 `=ADC_CLK` | 第 1、2、4 页都有命中。逐个查看同名信号的邻近走线 |
| 2. 读源码 | 打开 [atlas_top.sv](docs/example/Atlas/rtl/atlas_top.sv)，找到 `u_lane`，对照 [capture_lane.sv](docs/example/Atlas/rtl/capture_lane.sv) | 有效采样要求时钟上升沿时 `enable` 与 `adc_valid` 同时有效 |
| 3. 核寄存器 | 打开 [Registers.md](docs/example/Atlas/Registers.md)，查 `CAP_CTRL` 的使能位和数据源选择位 | 写 `0x03` 选择固定码并使能。按[时序说明](docs/example/Atlas/Timing.md)检查三个有效边沿，期望计数为 3，最近样本为 `0x55AA` |
| 4. 留下证据 | 从终端执行 `node check.cjs`，把输出与判断写入 [Review.md](docs/example/Atlas/Review.md) | Node.js 脚本核对端口和地址定义。真实时序还需用仿真或实测验证 |

[完整练习](docs/guide/getting-started.md) · [图表与真值表](docs/example/Atlas/Figures.md) · [遇到问题](docs/guide/troubleshooting.md)

## 按任务组织工作台

**面板** 用来开关单项工具，**预设** 一次安排整组工具，**工程** 管理源码和流程，**运行** 管理构建、仿真和正在执行的任务。编辑器、终端和波形共享同一套停靠系统。关闭某个设备会话或停止某个任务，请使用它自己的控制项。

| 工作目标 | 推荐预设 | 常用组合 |
|---|---|---|
| 阅读、写作与检索 | 内容工作台、专注工作、综合工作台、Markdown 写作 | 文件树与大纲、双栏编辑、图表、术语、附录、参考文献 |
| 看图和研究 | PDF 阅读、原理图阅读、知识研究 | PDF、标注、跨页标签、图谱和关联资料 |
| 设计与验证 | HDL IDE、RTL 设计、波形调试、联合调试、回归验证 | 流程、设计结构、对象、源码、原理图、波形、Log、回归矩阵和产物 |
| 软硬件联调 | 硬件设计、寄存器分析、通信调试、信号分析 | ZiroEDA、地址空间、设备、事务、测量、频谱 |
| 开发与远程操作 | 代码开发、终端工作台 | 源码、Git、语言服务、调试器、本地与远端会话 |

拖动标签可重新排序、合并或分屏。`Ctrl+Alt+M` 最大化当前组，`Ctrl+Alt+O` 将面板移至独立窗口或收回。不同预设记住各自的排布。右键标签选择 **自定义面板** 可调整字号、密度及常用命令。长菜单内按 `/` 查找操作，按住 `Alt` 单击可固定的命令来调整置顶状态。

![面板布局预览](docs/images/guide/studio-preview.png)

[统一工作台](docs/engineering/unified-studio.md) · [布局、背景和命令](docs/guide/workspace.md) · [面板配置界面](docs/images/guide/panel-options.webp) · [多屏波形窗口](docs/images/guide/detached-wave.webp)

## 文档导航与缩略图

大纲和文件树上下分区，各自滚动。在右侧缩略图中单击可定位，拖动视口可浏览大文件。**视图** 菜单可分别控制缩略图和概览标尺，选择字符、色块或结构模式。分屏各有自己的视口。

![SystemVerilog 文件大纲、信号标记和缩略图预览](docs/images/guide/map-hdl.png)

`Ctrl+P` 打开文件和最近标签，`Ctrl+Shift+P` 搜索命令。点进需要查找的面板，按 `Ctrl+F` 从当前位置查找，`Ctrl+H` 打开替换，启用选区限制可只修改选中的范围。`Ctrl+Shift+F` 在工作区检索文件名、文档、HDL、寄存器和 PDF 标签。终端内该键查找本会话历史。

[文件类型与大纲](docs/engineering/document-map.md) · [查找和选区替换](docs/images/guide/find-replace.png) · [工程检索](docs/guide/workspace.md)

## PDF 电路图

打开资料手册可直接筛选书签。读原理图时，可以按器件位号、网络名、电源或引脚分组。文字层不足时可启用本机 OCR。识别支持进度、暂停和续算，校对结果保存在本机，原 PDF 保持不变。

![PDF 跨页标签、高亮与目标位号](docs/images/guide/pdf.webp)

单击结果查看周边走线，`Shift` 单击放大细节。同页重名时展开次数逐项核对。点击铅笔可以修正名称、类型或隐藏误报。跨页同名只提供定位线索，电气连接仍需核对网表。

[阅读、OCR 和人工校对](docs/guide/pdf.md) · [Atlas 跨页跳转动图](docs/images/guide/pdf-navigation.gif) · [校对细节](docs/images/guide/pdf-correct.webp)

## Markdown 和规格书

![Markdown 源码、公式和 WaveDrom 并排对照](docs/images/guide/writing.webp)

- 写正文时按 `/` 插入模板。渲染模式的代码块内可用 `Ctrl+Enter` 或 **续写正文** 跳出代码块。普通段落按 `Tab` 插入四个空格。`Ctrl+E` 只在 Markdown 中切换源码和渲染。
- 粘贴截图、插入 CSV 或 TSV 表格，编写数学公式、代码、Mermaid 和 WaveDrom。使用题注与交叉引用组织长文，按编号或名称查找图表。
- 选中文字登记术语、添加高亮、批注或锚点。`Alt+I` 可进入悬浮信息窗。参考文献支持多库、CSL JSON、RIS 和 BibTeX，附录可自动编号。

[写作与扩展语法](docs/guide/writing.md) · [图表目录](docs/images/guide/figures.webp) · [代码块与缩进](docs/guide/writing.md#正文缩进)

## HDL IDE

选择 **预设 → HDL IDE**，用 **流程** 面板载入本地或远端 Makefile。没有现成工程时可用内置模板。按目标执行检查、构建和仿真，具体命令由配方决定。使用 VCS 时请在目标 Linux 环境中准备工具及许可。

![Makefile 流程与源码列表](docs/images/guide/project-flow.webp)

1. 加入 RTL 源码，或扫描工作区推断顶层。在 **设计结构** 找到目标实例，从 **对象** 查看信号、方向、参数和位宽。`F12` 可定位定义。
2. 先在父模块放好光标，右键子模块文件选择 **生成 RTL 例化**。同一文件有多个模块时可选定其一，调整参数和端口后预览，再插入或复制。[多模块练习](docs/example/rtl-instance/rtl_instance_demo.sv)
3. 用内置 Makefile 的 `schematic` 目标和随附 Yosys 生成原理图。大型网表在后台布局，可先看 RTL 逻辑图，再看门级结果。仿真验证与器件布局布线分开处理。
4. 在 **Log** 定位诊断，从 **回归矩阵** 对照用例、参数、Seed 和仿真产物。报告可在应用内打开，支持本地和远端 HTML。

[源码、构建和波形指南](docs/guide/hdl.md) · [回归矩阵](docs/images/guide/verification-matrix.png) · [工具链选型与边界](docs/engineering/HDL工具链.md)

## 波形调试

载入 VCD 或 FST 后先显示推荐信号。打开 FSDB 需要已授权的转换工具或兼容读取器。远端找不到 `fsdb2vcd` 时，检查该主机的登录环境、交互式 Bash 和绝对路径。提取进度在后台显示，等待时仍可编辑或取消任务。

![波形外观编辑器，预览信号名称、曲线、总线和网格](docs/images/guide/wave-appearance.png)

| 目标 | 操作 |
|---|---|
| 添加或移出信号 | **信号 → 信号库**，按模块或实例路径查找后双击、拖入或点击加号。新记录默认收起信号库与待选模块 |
| 全选已添加信号 | 单击波形绘图区或名称列，按 `Ctrl+A`。包含滚出视口的信号，不会把待选信号加入。搜索框内仍是全选文本 |
| 浏览时间 | 滚轮上下浏览，`Ctrl+滚轮` 缩放，`Shift+拖动` 平移。左键横向框选放大，双击全览 |
| 行高和字号 | 选中信号后用 `Shift+滚轮` 调整行高，包含总线。在 **视图 → 波形外观与字号** 中设置 9–26 px 名称字号与线宽 |
| 精细配色 | 右键信号选择 **信号颜色**，单路或批量输入六位 HEX 色值。全局可分别修改数字、总线、模拟、名称、数值、网格、背景和选中行 |
| 测量和分析 | 使用多游标、参考时钟、事务解码、虚拟信号、FFT、MDA 和 FSM。协议轨道可关闭。两份波形可独立分屏对照 |

[快捷工具条和分析流程](docs/guide/hdl.md#波形菜单与快捷工具条) · [协议练习](docs/example/Protocols/records.json) · [频谱视图](docs/images/guide/spectral-analysis.webp)

## 设备联调

从 **面板 → 连接与设备** 打开网络、串口或 PCIe。也可直接选择 **预设 → 通信调试**。

![网络面板中的 ADC 载荷、方向计数、原始字节与采样曲线](docs/images/guide/network-monitor.png)

**网络**　在安装完成页和 **网络 → 网卡抓包** 提供可选的 Npcap 安装入口。已有驱动时直接列出可用网卡和回环接口。默认关闭采集过滤，自定义以太网帧与未知链路类型保留原始字节。用 `eth.type == 0x88b5` 或 `vlan.id == 10 && udp` 筛选显示，导出时仍保留全部采集记录。Windows 无 Npcap 时可用需要管理员权限的 IPv4 兼容模式。Linux 支持 AF_PACKET。详见[抓包操作和筛选示例](docs/guide/devices.md#tcpudp-与抓包)。

**串口**　可配置波特率、数据位、校验、停止位和流控。先运行虚拟 Modbus 端口，比较正常回复、校验失败与超时，再把指令组用于已授权设备。

**PCIe**　可通过 **抓取 PCIe 报文** 连接提供 TLP / DLLP 的分析仪适配器，或用 **接收报文流** 监听板端跟踪记录。用 **打开记录** 导入[两条示例报文](sdk/devices/pcie-link.jsonl)，可检查写地址、ACK 序号和 20 ns 的时间差。直接观察物理链路需要兼容的分析仪、驱动或专用跟踪接口。系统设备的 DMA 字节单独显示。

![虚拟 PCIe 分析仪，示例写事务和 ACK](docs/images/guide/pcie-monitor.png)

[设备连接、分帧、录制与回放](docs/guide/devices.md) · [适配器协议与 Python 示例](sdk/devices/README.md) · [串口测试](docs/images/guide/serial-lab.webp)

## 寄存器地址空间

按 **外设 → 地址块 → 寄存器 → 位域** 浏览。输入 `0x40000040` 定位 `IRQ_MASK`，输入 `0x40000000-0x4000000F` 检查控制区。查看基地址、偏移、复位值、访问权限与枚举，筛查空洞、未对齐、越界和重叠。

![地址空间的区域、空洞与位域](docs/images/guide/map.webp)

现有 Markdown `regmap` 围栏继续可读。可导入表格、宏与参数，导出 Markdown、HTML、Excel、C、Verilog、UVM RAL 子集、SystemRDL 片段和 WaveDrom 源码。[寄存器操作与兼容说明](docs/guide/registers.md)

## 知识图谱

文档图谱从标题、锚点、批注、文献和链接建立关系。**概览** 可按层级或文档过滤，选择起点、终点追踪路径。切换到 **画布** 可整理位置和连接，使用小地图导航。[文档图谱操作](docs/guide/graph.md)

![从起点到目标的文档关系](docs/images/guide/graph-route.webp)

**代码关系**　在图谱顶部选 **代码关系**，导入 Graphify 的 `graph.json`。也可先打开 Atlas 工程，再导入[关系样例](docs/example/Engineering/atlas-graph.json)。选择 `u_lane` 为起点，切换到 `irq` 后点击 **追踪到此项**，沿 `sample_valid` 查看两跳关系。点击 **定位源码** 查看原文。关联方向和出处用于辅助核对。

![工程助手沿 sample_valid 追踪到 irq](docs/images/guide/engineering-links.png)

## AI 助手

单击右下角精灵展开对话。右键切换模型、导入外观或设置桌面常驻。选中源码后按 `Ctrl+I` 快速提问。Markdown 编辑区默认使用 `Ctrl+Shift+I`。回答支持 Markdown、代码高亮、表格、公式和工程图表。

| 入口 | 能做什么 | 数据范围 |
|---|---|---|
| 问答 | 解释选区、对照资料，预览引用与历史 | 用户选择的模型接收问题和已选择的资料 |
| 工作区助手 | 使用本机 DSH、工程文件工具、终端和 MCP | 先核对工程、模型、服务及审批设置。工具输出可能进入模型上下文 |
| 工作台控制 | 查询所有已注册面板，调用可用命令、调整布局、操作波形、读取与写入工程文件 | 限本次工具会话。新接口按工程校验路径、版本和未保存编辑状态 |
| 工程助手 | 工程技能、项目记忆、代码关系、分析证据、设计规范和协作任务 | 本机预览，引用和启动外部工具由用户选择 |

**让助手操作面板。** 右键面板标签，选择 **让助手操作此面板**，核对授权范围后补充任务。例如「打开波形调试，列出已添加的信号，把 `adc_data` 改为 `#69BFFF`，保留游标」。在本地文本工程中也可要求「先读取 `capture_lane.sv`，检查复位条件，把结论写到新的 `Review-notes.md`」。敏感项目请保留审批并检查目标模型。

![使用真实 DSH 和本机模拟模型，等待确认 RTL 文件修改](docs/images/guide/assistant-control.png)

**扩展工作流。** 通过 **工程 → 工程助手** 审阅 Matt Pocock、ECC、Karpathy 和 Ponytail 的 10 个精选技能。可读取 REA 证据、Graphify 代码图、Orca / Claw Code 记录和本机 DESIGN.md。实时操作需要相应程序与配置。外部工具的权限、凭据和数据处理策略由该工具管理。

[助手配置与引用](docs/guide/assistant.md) · [工作台控制、技能与工具清单](docs/guide/engineering-assistant.md) · [预览版实测](docs/engineering/engineering-preview.md)

## 远程连接与终端

从 **终端** 展开主机和会话侧栏，核对 SSH 指纹后登录。挂载的远端目录出现在全局文件树。打开、新建、拖入上传、复制粘贴和保存冲突核对都从这里进行。切换目录不会向已有 Shell 自动输入 `cd`。多会话可分屏或移到副屏。

![两个终端分别核对端口和寄存器](docs/images/guide/terminals.webp)

需要图形应用时，为可信主机开启 X11 转发，使用新建的 X11 终端，在该会话中检查 `DISPLAY`。基本 SSH / SFTP 和图形转发可以独立使用。远端工程操作和大波形分段读取还取决于远端服务和相应工具。

[SSH、X11、端口转发与会话恢复](docs/guide/terminals.md) · [Linux 验证记录](docs/engineering/验收.md#linux-真机)

## 工程计算和绘图

| 工具 | 示例 |
|---|---|
| 工程计算器 | 计算 `0x4000_0000 + 0x40`，切换进制、位网格、补码、浮点与定点量化。[计算器](docs/images/guide/calculator.webp) |
| ZiroEDA | 打开 KiCad 资料，查看符号、连线与 PCB。[ECC83 示例](docs/images/guide/ziro.webp) |
| draw.io | 编辑[采样通路框图](docs/example/Atlas/BlockDiagram.drawio)，在正文中引用 |
| CircuitJS | 运行[分压电路](docs/example/Atlas/Divider.cir)，对照空载和带载结果 |
| 面板插件 | 在 **面板 → 辅助与扩展 → 面板插件** 安装或更新 [Atlas 监视器](sdk/atlas-monitor/atlas-monitor.dwpanel)，测试开发监看和权限声明 |

[绘图、仿真与计算](docs/guide/tools.md) · [面板插件 SDK](sdk/README.md) · [扩展与诊断](docs/guide/extensions.md)

## 评审、版本与交付

用文档体检查断链、缺失题注、术语和接口表。在 Git 面板查看修改、暂存、分支、历史和冲突。导出 HTML 后可核对同目录清单中的源摘要、提交信息与验证统计。分享前请检查本地路径、资源、批注和敏感信息。自动保存与恢复草稿不能覆盖所有故障，重要工程仍需备份。

[数据位置、恢复与 Git](docs/guide/collaboration.md) · [代码评审界面](docs/images/guide/review.webp)

## 性能验证

以下数字来自同机、同样本的历史对照，时间单位为毫秒。第一个时间窗可读后，其他区间可能仍在建立索引。不同文件结构、磁盘缓存、驱动和显示器会影响结果。

| 已归档场景 | 调整前 | 调整后 | 口径 |
|---|---:|---:|---|
| 1 GiB VCD 首窗可读 | 6,528.9 | 94.3 | 3 次中位数，完整索引中位数 1,377.4 |
| 新配置启动到可交互 | 1,237 / 1,449 | 760 / 770 | 7 次，P50 / P95 |
| 1,056 页图纸首次显示 | 1,982.4 / 2,006.2 | 514.7 / 574.3 | 7 次，P50 / P95 |
| 1,600 节规格书输入事件 | 188.3 / 329.5 | 2.4 / 4.5 | 30 次，P50 / P95 |

小样本的 P95 可能就是最大值。部分交互有回退，具体见[完整历史对照与限制](docs/engineering/performance-history.md)、[验收方法与数据](docs/engineering/验收.md)和[本轮检查](docs/engineering/engineering-preview.md)。未将历史结果当作本次构建的新测试。

## 快捷键和常见问题

| 操作 | 快捷键 | 操作 | 快捷键 |
|---|---|---|---|
| 快速打开 | `Ctrl+P` | 命令面板 | `Ctrl+Shift+P` |
| 当前面板查找 | `Ctrl+F` | 替换 | `Ctrl+H` |
| Markdown 源码与渲染 | `Ctrl+E` | 关闭后重新打开标签 | `Ctrl+Shift+T` |
| 最大化或还原面板组 | `Ctrl+Alt+M` | 移至独立窗口或收回 | `Ctrl+Alt+O` |
| 保存 | `Ctrl+S` | 取消框选或清除波形选择 | `Esc` |

- **找不到旧的工具菜单？** 打开 **面板** 查找对应功能，或在命令面板搜索名称。预设保存在独立的 **预设** 菜单。
- **收不到开发板的数据？** 打开网卡抓包，核对采集来源和接口，先关闭采集过滤并清空显示筛选。本机收发自检只验证 TCP 和 UDP 套接字。PCIe 需要提供链路报文的分析仪或端点跟踪源。
- **哪些功能可离线使用？** 写作、PDF、OCR、图谱、工程计算和本机 HDL 分析可以离线使用。远程服务、模型、在线同步和外部工具按各自要求配置。
- **助手为什么只能回答？** 普通问答不会启动工作台接口。选择 **工作区助手**，核对 DSH 安装、模型配置、授权工程和当前命令的可用状态。

[按焦点查看全部快捷键](docs/guide/shortcuts.md) · [故障排查](docs/guide/troubleshooting.md)

## 开发和验证

桌面端使用 Rust、Tauri 2 和 WebView2。Dockview 管理停靠，CodeMirror 6 负责源码，绘制和索引工作由 Web Worker 与原生服务分担。`device-core` 负责设备收发，`wave-core` 负责波形，`remote-server` 与 `remote-proto` 提供远端工作区服务。

在 Windows 仓库根目录准备依赖后，可运行以下检查。

```powershell
npm.cmd ci --prefix tools --ignore-scripts
powershell.exe -NoProfile -File tools/run-static-regression.ps1 -TimeoutSec 180
cargo test --locked --manifest-path device-core/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo build --release --locked --manifest-path src-tauri/Cargo.toml
```

[开发、打包和回退](docs/guide/development.md) · [可复现的测试流程](tools/workbench/README.md) · [品牌资产](docs/engineering/品牌资产.md) · [更新记录](CHANGELOG.md)

## 许可证

DigWriter 按 [GNU Affero General Public License v3.0](LICENSE) 发布。第三方组件、技能文本和独立工具分别遵循各自的许可。[第三方声明](THIRD_PARTY_NOTICES.md) · [许可文本](licenses/)
