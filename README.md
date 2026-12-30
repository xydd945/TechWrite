<p align="center">
  <img src="ui/assets/digwriter.svg" width="98" height="98" alt="DigWriter">
</p>

<h1 align="center">DigWriter</h1>

<p align="center"><strong>把图纸、规格书、RTL 和验证记录放进同一个硬件工程工作区。</strong></p>
<p align="center">Windows x64　·　Markdown 与本地工程文件　·　可停靠工程面板　·　AGPL-3.0</p>
<p align="center">
  <a href="#安装和启动">安装</a>　·　
  <a href="#跟着-atlas-做一次评审">动手试用</a>　·　
  <a href="docs/engineering/unified-studio.md">统一工作台</a>　·　
  <a href="docs/guide/dual-workbench.md">3.3.0 工作台</a>　·　
  <a href="docs/guide/README.md">图文手册</a>　·　
  <a href="docs/guide/shortcuts.md">快捷键</a>　·　
  <a href="#性能验证">实测数据</a>　·　
  <a href="docs/guide/development.md">开发</a>
</p>

![DigWriter 工程工作台，文件和大纲、接口规格、仿真波形与知识图谱](docs/images/guide/hero.webp)

写采集接口说明时，常常需要回答同一个问题的不同部分。板图中的 `ADC_CLK` 经过哪些页？软件关闭采样的那个上升沿，RTL 还会不会更新计数？最后一笔样本该从哪里读？

DigWriter 面向 FPGA、数字电路和嵌入式团队。可以先在 PDF 定位网络名，沿实例走到信号定义，在寄存器表里核对偏移，再把仿真波形和命令结果写进评审记录。文档和源码仍放在你的项目文件夹里，可以用 Git 审阅和交付。常用阅读、编辑、图谱、离线识别与 HDL 分析均在本机运行。SSH 和模型服务按需连接。

<!-- digwriter-version -->
当前版本 **v3.9.0**。 从流程面板运行内置 Yosys，先看 RTL，再查看完整门级图。支持远端文件夹拖放上传、标签排序、多语言高亮和变量悬浮提示，修复跳转历史被遮挡的问题。同步改进波形、频谱、查找替换、独立终端和 Live2D 模型预览。 TechWrite 是仓库名，应用沿用 DigWriter 产品身份。 [发布页](https://github.com/xydd945/TechWrite/releases/tag/v3.9.0) · [变更记录](CHANGELOG.md)
<!-- /digwriter-version -->

## 安装和启动

准备 Windows 10 / 11 x64 和 [Microsoft Edge WebView2](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/)。内网电脑可先准备 x64 独立运行时。[安装、校验和离线部署](docs/guide/getting-started.md)

|使用方式|操作|
|---|---|
|安装版|运行 `DigWriter_<版本>_x64-setup.exe`。依次选择目录、查看安装进度、完成并启动。升级时向导会识别现有安装。随包安装五个 Live2D 角色、Lumi 和离线运行库|
|便携版|完整解压 `DigWriter_<版本>_x64-portable.zip`，保留资源目录，双击 `dig-writer.exe`。需要随附 X Server 时选安装版。也可单独添加[离线预载模型包](https://github.com/xydd945/TechWrite/releases/download/v3.7.0/DigWriter-Avatars.dwpack)|
|从源码构建|按[开发指南](docs/guide/development.md)编译 Windows 桌面程序、运行回归或制作测试包|

**离线查阅**　当前安装版的开始菜单和便携版根目录都提供 `DigWriter-Guide.html`。打开即可按 `Ctrl+K` 搜索，用右上角的下载按钮取出 `Atlas.zip`。解压后用 DigWriter 打开整个 `Atlas` 文件夹。手册、插图和示例可单独复制到内网机器。

发布文件可从 [GitHub Releases](https://github.com/xydd945/TechWrite/releases) 或 [Gitee Releases](https://gitee.com/wymvelyaten/tech-writer/releases) 获取。请使用同一批次的 SHA-256 清单核对文件。本地重建包请以其随附清单为准。

[新版安装向导](docs/reports/2026-12-26-安装向导.md) 把路径、进度和完成操作分别放在三张悬浮卡片中。卡片上的波纹随步骤移动。Windows 安装版保留更新、卸载和静默安装入口。项目文件请放在安装目录之外。

[预览安装位置](docs/images/guide/setup-location.png) · [进度卡片](docs/images/guide/setup-progress.png) · [完成卡片](docs/images/guide/setup-done.png)

## 跟着 Atlas 做一次评审

将 [Atlas 教学工程](docs/example/Atlas/) 复制到一个可写目录，选择 **文件 → 打开文件夹…**，打开副本。工程包含四页 PDF、三份 SystemVerilog、两个外设、九个寄存器、可编辑框图和分压电路。初次练习无需配置 AI、登录账号或连接硬件。

1. **从图纸出发**　打开 [Board.pdf](docs/example/Atlas/Board.pdf)，点 **大纲 → 电路标签 → 识别标签**。精确查找 `=ADC_CLK`，类别选信号，第 1、2、4 页都有结果。
2. **确认行为**　从 [顶层](docs/example/Atlas/rtl/atlas_top.sv) 进入 `u_lane`，对照 [采样时序](docs/example/Atlas/Timing.md)。复位释放后，采样计数只在上升沿之前 `enable` 和 `adc_valid` 都有效时增加。
3. **核对地址**　从 [Registers.md](docs/example/Atlas/Registers.md) 找到 `CAP_CTRL`，位 0 使能、位 2 至 1 选固定码。写入值为 `0x03`。在示例仿真中给三个有效边沿，预期计数 3，最近样本为 `0x55AA`。
4. **留下证据**　打开 [Review.md](docs/example/Atlas/Review.md)，按步骤对照端口波形。安装了 Node.js 的电脑还可以在示例目录运行 `node check.cjs`，检查顶层端口和地址译码。

[完整练习与预期读数](docs/guide/getting-started.md)　·　[图表与真值表](docs/example/Atlas/Figures.md)　·　[常见问题](docs/guide/troubleshooting.md)

## 文档导航与缩略图

**大纲现在就在文件树下方。** 打开 [capture_lane.sv](docs/example/Atlas/rtl/capture_lane.sv)，在大纲输入 `enable`，单击端口选中声明。再看右侧标尺上的定义和读取位置。将鼠标停在缩略图上可以先读附近几行，单击定位，拖动视口浏览，原来的选区会保留到下一次定位。

![SystemVerilog 大纲、信号标记与缩略图悬停预览](docs/images/guide/map-hdl.png)

在 **视图** 中分别控制 **全局缩略图** 和 **概览标尺**。缩略图支持色块、字符和结构三种样式。可在 Markdown 双栏中独立调整两边的宽度，也能在 Log 中按错误标记跳回长任务的早期输出。[图文操作指南与基准数据](docs/engineering/document-map.md)

## 按任务组织工作台

**安排工作区**　用[预设](docs/engineering/unified-studio.md)在写作、阅读、验证和联调之间切换，或从「面板」单独选择工具。按工程记住每套布局，文件、任务和终端会话保持打开。

|常用分组|面板|典型用途|
|---|---|---|
|导航|文件（含大纲）、图表、标注|打开资料、定位图页、寻找题注、处理评审意见|
|数据|术语、寄存器、附录、参考|统一信号名、检查地址、管理附录和参考文献|
|编辑区|编辑器|多标签查看或编辑 Markdown、代码、PDF、图片、框图和电路|
|终端|终端（含远程会话）|分屏比较输出，连接实验机或取回日志|
|设计与仿真|流程、设计结构、对象、HDL 原理图、波形|运行 Make 目标、查看连线、分析信号|
|资源|图谱、Git|追踪关系、查看差异、整理提交和冲突|

按 `Ctrl+Alt+M` 最大化当前组，再按一次还原。`Ctrl+Alt+F` 浮动或收回。`Ctrl+Alt+R` 恢复当前预设的默认布局。可在 18 套主题中选择工程深浅色或高对比配色，并分别调整面板字号、代码字体、背景与动效。[面板、布局和快捷操作](docs/guide/workspace.md)

### 在聚焦面板内查找

单击需要查找的分栏，按 `Ctrl+F`。查找栏位于该区域右上角，切换到另一侧时保留关键词。用 `Ctrl+H` 展开替换，`Enter` 和 `Shift+Enter` 前后跳转。在终端中按 `Ctrl+Shift+F` 查找当前会话历史。

![查找与替换位于源码编辑区右上角](docs/images/guide/find-replace.png)

### 让高频操作靠近手边

设置支持分类导航和搜索。在较长的右键菜单中按 `/` 查找操作，也能查到「更多操作」中的命令。按住 `Alt` 点击可固定的命令可将其置顶或取消固定。

右键面板页签，选择 **自定义面板**。例如给文件树选舒展间距和 15 px 字号，把 **刷新文件树** 固定到菜单顶部，终端和正文的字体不会跟着变。还可以从 **窗口 → 自定义面板** 调整隐藏面板。设置保存在本机。

![文件面板的界面密度、字号、强调色和固定命令](docs/images/guide/panel-options.webp)

对文件、PDF 标签、图谱节点或 Git 变更行点右键，菜单会给出相关操作。用 `Shift+F10` 打开焦点位置的菜单，方向键进入和返回子菜单，`Esc` 逐层关闭。[右键菜单与布局示例](docs/guide/workspace.md#自定义面板和右键菜单)

## PDF 电路图

![跨页信号、器件位号和 PDF 高亮框](docs/images/guide/pdf.webp)

**有目录的手册** 可以直接筛选书签。**电路原理图** 可以提取位号、网络、电源和引脚，按页、名称或跨页分组。扫描页可选择本机英文与数字 OCR。长任务可以暂停、续算，并保留已完成的页面。

在大纲输入 `=ADC_CLK`，单击结果保留邻近走线，按住 Shift 单击放大到细节。器件书签会在目标区域内匹配完整位号，高亮框贴近文字。同一页有多处同名信号时，可以展开次数逐个定位。点铅笔可以更正某一次出现的名称、类型或隐藏误报。校对存放在本机，原 PDF 不变。在工作台内重命名文件或文件夹时，兼容的识别断点与校对会随之转移。

<details>
<summary>查看从 60 个候选位置筛出 3 个图页的过程</summary>

![Atlas 查找、逐页跳转与跨页归组](docs/images/guide/pdf-navigation.gif)

六个实际操作画面按阅读节奏播放。图纸尺寸、文本层质量和扫描分辨率会影响结果。跨页同名只是定位线索，电气连接需结合原理图和网表判断。

</details>

[阅读、OCR 与人工校对](docs/guide/pdf.md) · [校对面板细节](docs/images/guide/pdf-correct.webp)

## Markdown 和规格书

![浅色并排视图中的 Markdown、公式和 WaveDrom 波形](docs/images/guide/writing.webp)

`Ctrl+E` 在渲染和源码之间切换。需要边改边看时用 **并排视图**。大纲按章节联动，支持六级标题、层级编号、展开和折叠。源码编辑支持撤销、重做、选区查找和正则替换。编辑 `ADC_CLK` 一类信号名时，下划线会保留在大纲和链接目标中。

- **代码与正文**　在渲染视图中，按 `Ctrl+Enter` 或点「续写正文」离开代码块。普通段落按 `Tab` 插入四个空格。查看[缩进和代码块操作](docs/guide/writing.md#正文缩进)。
- **写作**　新行输入 `/` 插入模板。粘贴图片、调整表格列宽、转换 CSV / TSV，使用代码高亮、数学公式、Mermaid、WaveDrom、脚注、任务清单、提示框和折叠内容。
- **图表**　在图下另起一段写 `^ 图 {#fig:accept} 有效采样`，正文写 `/ref{fig:accept}`。面板支持按题注、编号、标签和文件查找，点击可跳转，完整图表目录可复制或插入文末。
- **悬浮信息窗**　在原文旁查看释义、笔记、文献和图表。拖动标题栏固定对照，按 `Alt+I` 进入卡片。图谱节点与连线、寄存器位域和 HDL 声明也支持[就地查看](docs/guide/writing.md#在原文旁查看信息)。
- **术语和标注**　选中文字登记术语、添加高亮、批注或锚点。用多套术语表维护中文名、英文名和别名，体检时查找不一致的拼写。
- **附录和文献**　附录可自动编号。参考面板支持多库、CSL JSON、RIS、BibTeX 和 `[@key]` 引用，可生成不同样式的参考文献列表。

[配图教程和完整时序例子](docs/guide/writing.md) · [图表目录](docs/images/guide/figures.webp)

## 工程搜索

按 `Ctrl+P` 找文件和最近标签，`Ctrl+Shift+P` 找命令，`Ctrl+Shift+F` 搜索整个工作区。分词、模糊、正则和符号名适用于不同线索。按类别收窄到文档、HDL、寄存器、知识关联、代码、PDF、标签或文件名。结果保留源位置，可以回到具体行或页面。

![ADC_CLK 在 Markdown、HDL 与 PDF 中的命中](docs/images/guide/search.webp)

大型工作区恢复时先载入活动文件。误关标签用 `Ctrl+Shift+T` 重新打开。可以在快速打开底部关闭工作区记忆或清除历史，命名布局和恢复草稿单独管理。[检索模式、命令别名和会话记忆](docs/guide/workspace.md) · [快速打开](docs/images/guide/quick-open.webp)

## HDL IDE

选择 **预设 → HDL IDE**，从内置模板、本地 Makefile 或远端 SSH 主机加载验证流程。运行记录支持比较参数和产物，回归脚本可输出 DW_CASE 数据用于矩阵分析和相同 Seed 重跑。打开远端 FSDB 时，先检测 `fsdb2vcd`。可切换到交互式 Bash 或输入程序绝对路径，再选择时间和信号层级提取波形。[操作指南](docs/guide/hdl.md)

![Windows 客户端中的回归矩阵，使用 Atlas 测试配方生成的样例记录](docs/images/guide/verification-matrix.png)

从 **源码** 加入设计文件，默认用内置 Makefile 执行 Verilator 的 `lint`、`model`、`build` 或 `sim`。也可从 **流程 → 载入 Makefile** 选取已有工程，切换到 VCS 等自定义配方。只有确认执行后才会调用 Make。使用 **扫描工作区** 可直接分析 `.sv` 文件、推断顶层并查看内部信号。

![HDL IDE 源码清单、流程与当前目标](docs/images/guide/project-flow.webp)

波形图按需读取本机和远端的 VCD、FST，支持游标测量、协议解码、虚拟信号、FFT、存储器对比和状态机追踪。[工程构建与波形分析](docs/guide/hdl.md)

![波形分析菜单与快捷工具条](docs/images/guide/wave-menu.webp)

打开 Atlas 示例，先从 **分析** 菜单解码一次寄存器写入，再右键选中信号设置进制或分组。右击快捷工具条可为离线、运行和暂停状态分别选择常用操作。[菜单与工具条设置](docs/guide/hdl.md#波形菜单与快捷工具条)

![展开后的模块层级、实例位置与端口映射](docs/images/guide/hdl.webp)

将 [Atlas 的三个源文件](docs/example/Atlas/rtl/) 加入工程，在 **视图 → 顶层与综合目标** 填 `atlas_top`。进入 **结构** 搜索 `adc_data`，查看实例路径、参数、类型、方向和位宽。按 F12 跳到定义，通过诊断定位出错位置。对比采样实例和 CSR 实例之间的 `enable`，再用波形验证写入生效的时间。

在 **流程** 面板选择内置 Makefile，运行 **schematic**，即可用随应用提供的 Yosys 生成原理图。大型设计可先浏览 RTL 逻辑图，再切换到门级结果，确认运行时可选启动交互仿真。展开层级后可以看电路、设置时钟和复位、驱动总线、单步运行和查看选定时刻的读数。自动生成的综合网表、映射和端口波形用于分析与教学，实际器件的布局布线和时序约束还需用目标工具链验证。

![端口级仿真，检查使能、计数与固定码样本](docs/images/guide/hdl-wave.webp)

[逐拍操作与诊断](docs/guide/hdl.md) · [实例关系](docs/images/guide/hdl-design.webp) · [综合网表](docs/images/guide/netlist.webp) · [WASM、Slang、Verilator 与 Icarus 选型依据](docs/engineering/HDL工具链.md)

## 寄存器地址空间

![寄存器地址空间、占用、空洞、冲突与详情](docs/images/guide/map.webp)

按 **外设 → 地址块 → 寄存器 → 位域** 浏览。基地址、偏移、位宽、访问属性、复位值和枚举在同一条路径里核对。输入 `0x40000040` 跳到 `IRQ_MASK`，输入 `0x40000000-0x4000000F` 看采样控制区。将范围切到整个工作区，检查空洞、未对齐、越界和重叠，点击冲突项可以找到另一处占用。

地址模型读取现有 Markdown 的 `regmap` 围栏。旧的组与表对应外设与地址块。基准含糊的旧数据会提示复核。可从表格、宏和参数导入，导出 Markdown、HTML、Excel、C、Verilog、UVM RAL 子集、SystemRDL 片段及 WaveDrom 源码。

[地址评审和旧数据兼容](docs/guide/registers.md) · [检查位域](docs/images/guide/register-fields.webp)

## 知识图谱

![在信号链图谱里追踪两个节点之间的路径](docs/images/guide/graph-route.webp)

标题、锚点、批注、文献和文内链接提供可追踪的关系。先用 **概览** 按层级或文档定位，再选择一跳、两跳或路径追踪。设定起点后，可按方向、类型和关系过滤，逐一检查中间节点。双击结果回到来源。需要手工整理位置或连接时切到 **画布**，用小地图导航。

上图是生成的 2,086 节点信号链样例。用 [Atlas.md](docs/example/Atlas/Atlas.md) 可以在小图上试着从「接口约定」追到「数据路径」。图谱里的连接表达资料关系，确认信号的物理连接仍要查原理图和网表。

[图谱操作手册](docs/guide/graph.md) · [小图细节](docs/images/guide/graph-detail.webp) · [大型图谱概览](docs/images/guide/graph-large.webp)

## AI 助手

单击右下角精灵打开对话，右键可切换外观、管理本地模型或设置桌面常驻。拖动对话框标题栏或精灵，两者一起移动，靠近边缘时自动换侧。拖动任意边或角调整尺寸，点击图钉可固定位置。Windows 安装版内置五个 Live2D 角色、Lumi 和灵核球，首次启动默认选择 Izumi。右键「切换模型」即可离线切换。升级保留原有选择，程序旁的个人资源包优先使用。参见[安装与模型切换](docs/guide/assistant.md#本机预载模型包)。

![本机回环问答演示，使用 Review.md 核对固定码采样步骤](docs/images/guide/assistant.webp)

**问答** 适合解释一段 RTL 或核对两份说明。配置团队允许的模型服务后，用 **＋ 引用** 选择选区、文档、PDF 当前页、HDL 实例或检索到的工程片段。在 **发送预览** 中核对地址、材料和会话历史，发送后可停止输出。回答中的资料编号可用于回查原文。支持表格、脚注、公式、代码高亮和工程图表。点「复制 Markdown」保留整条回答的格式，或在代码块上点「复制代码」。

**工作区助手** 通过本机 DSH 运行，可按工具权限使用文件和命令。它的数据范围更广，工程内容及工具输出可能发送给所选模型。使用敏感工程前先核对服务、权限和项目授权。

截图使用本机回环服务生成的演示回复，未向外部模型发送示例文件。模型结论需要用源文件和验证工具复核。

[权限、历史、模型设置与错误恢复](docs/guide/assistant.md) · [发送预览细节](docs/images/guide/assistant-review.webp)

## 远程连接与终端

![两个本机终端分别运行端口与地址检查](docs/images/guide/terminals.webp)

**本机验证**　打开两个终端并分屏，分别运行 `node check.cjs ports` 与 `node check.cjs regs`。选定输出后可把命令和结果插入验证记录。终端内的 `Ctrl+Shift+F` 查找回滚内容，工作区搜索请先点击编辑区。

**远程联调**　在远程面板粘贴 `ssh atlas@lab.example.org -p 2222`，可以先保存主机配置，或核对指纹后登录。文件、端口转发和连接详情分开显示。切换会话会保留各自的目录、筛选与浏览位置。在同一窗口切换远端目录也会保留当前面板预设和已有 Shell。用 `Ctrl+L` 输入路径，按 `Ctrl+F` 筛选文件，写回前检查远端版本。新远程连接默认申请 X11，请只对可信主机保留此选项。SSH / SFTP 直连即可使用[图形转发](docs/guide/terminals.md#使用图形转发)，不要求部署工作区服务。另见 [Linux 真机验证](docs/engineering/验收.md#linux-真机)。

[连接与分屏操作](docs/guide/terminals.md) · [新建连接](docs/images/guide/remote-connect.webp) · [回环 SSH 演示](docs/images/guide/remote.webp) · [远程文件标识](docs/images/guide/remote-editor.webp) · [双会话大目录测试](docs/engineering/验收.md#远程面板与会话切换)

## 网络、串口和 PCIe

从 **工具** 打开调试面板。网络面板可建立 TCP、UDP 会话，内置 PCAP 与 PCAPNG 采集、录制和回放。Windows IPv4 网卡采集需要管理员权限，应用内会话录制无需提权。打开双通道示例，点击序号缺口，核对 UDP 载荷字段与 HEX 字节，再把样本送到波形或 FFT。串口面板可并行运行指令组，分别判断正常应答、校验错误和超时。

![同一帧的协议字段、原始数据与双通道 ADC](docs/images/guide/network-lab.webp)

**联调范围**　Windows 与 Linux 回环已测试。PCIe 的 DMA、事务、链路和测试生成命令分别按适配器的能力启用。物理串口、网卡采集和 PCIe 板卡仍需配套驱动、授权和实机验收。FSDB 支持授权转换工具和外部读取器。已在一台 Linux 主机用合成样例核对真实 FSDB 的四态读数。

[连接与记录操作](docs/guide/devices.md) · [串口测试](docs/images/guide/serial-lab.webp) · [PCIe 虚拟设备](docs/images/guide/pcie-lab.webp) · [分层验收表](docs/engineering/验收.md#设备分层验收)

## 工程计算和绘图

|工具|在工作台中可以做什么|打开示例|
|---|---|---|
|工程计算器|进制、位运算、补码、硬件字面量、位网格、定点量化。试算 `0x4000_0000 + 0x40`|[地址计算](docs/images/guide/calculator.webp)|
|ZiroEDA|在面板里载入 KiCad 工程，查看原理图、网络、符号和 PCB|[ECC83 原理图](docs/images/guide/ziro.webp)|
|draw.io|整理模块、时钟域和控制路径。保存后仍可编辑图元|[采样通路框图](docs/example/Atlas/BlockDiagram.drawio)|
|CircuitJS|运行电路、修改元件，导出仿真读数。对照相同电源下空载和带载的输出|[分压电路](docs/example/Atlas/Divider.cir)|

[绘图、仿真与计算教程](docs/guide/tools.md) · [可编辑框图](docs/images/guide/drawing.webp) · [两路分压实测](docs/images/guide/circuit.webp)

## 评审、版本与交付

![Git 中的采样条件变更，左侧两列是修改前后的行号](docs/images/guide/review.webp)

**文档体检** 能检查断链、缺题注、术语拼写、资源和接口表等问题。验证记录保留命令、退出码和相关元数据。项目工具还可通过只读结构数据提取标题、图表、寄存器与检查结果。

**Git** 按工作区显示差异、历史、分支和提交。打开仓库的子目录时，默认聚焦这个子目录。可显式切到整仓管理。阅读上图中的采样修正时，同时检查使能条件和有效信号，再决定暂存、提交或继续处理冲突。

**导出 HTML** 后保留同目录清单，核对源摘要、提交信息与验证统计。正式交付前重新打开导出物，确认外部资源、批注及敏感信息的范围。自动保存和崩溃恢复草稿只覆盖部分故障，重要工程仍需单独备份。

[数据位置、恢复与 Git 操作](docs/guide/collaboration.md) · [终端记录](docs/guide/terminals.md) · [文档体检](docs/guide/writing.md)

## 性能验证

**3.5.0 文档导航**　用同一组 10 万行 SystemVerilog 和 6 万行 Markdown 文件在隔离 Edge 中各跑四轮。打开 Markdown 并切入双栏的耗时中位数从 1805 毫秒降至 998 毫秒。两组滚动 P50 分别增加 1.0 和 1.9 毫秒，各 50 次定位均未重绘缩略图正文。[测试口径与完整对照](docs/engineering/document-map.md#性能对照)

**1 GiB 波形何时能开始读值**　同一生成样本含 1,976,581 个时间点。此前整表读取的首次可用中位数是 6,528.9 ms。分段读取后，包含真实信号和游标读值的首窗中位数是 **94.3 ms**，完整索引中位数 1,377.4 ms，复用索引重开 69.8 ms。每组运行三次，未主动清除系统文件缓存。首窗数据可用时，后台仍在建立其他区间的索引。该阶段帧间隔 P95 为 21.1 ms，不能保证每台设备始终达到 60 帧。[不同读取路径与内存结果](docs/engineering/验收.md#自动传输策略与分析基准)

在同一台 Windows x64 机器上，使用隔离版桌面程序对照相同的样本。时间单位为毫秒，顺序为 **P50 / P95**。启动以布局可用、启动层放开输入并经过两帧为准。新配置保留操作系统文件缓存。完整口径见[工作台验收](docs/engineering/验收.md)与[分阶段工程记录](docs/engineering/工作台升级.md)。

|操作与样本|调整前|调整后|
|---|---:|---:|
|[新配置启动到可交互，7 次](docs/engineering/验收.md#交付构建复核)|1,237 / 1,449|760 / 770|
|[启动到上次文档标题显示，7 次](docs/engineering/验收.md#交付构建复核)|1,281 / 1,363|853 / 878|
|[1,056 页图纸首次显示，7 次](docs/engineering/bench/cert-pages.json)|1,982.4 / 2,006.2|514.7 / 574.3|
|[在同一图纸中跨页跳转，56 次](docs/engineering/bench/cert-pages.json)|162.7 / 244.7|63.4 / 86.1|
|[1,600 节规格书，连续输入事件处理，30 次](docs/engineering/验收.md#交付构建复核)|188.3 / 329.5|2.4 / 4.5|
|[40,000 个寄存器构建地址索引，10 次](docs/engineering/验收.md#交付构建复核)|25.2 / 32.8|7.1 / 14.5|
|[4,243 个标题的规格书首次打开，3 次](docs/engineering/bench/headings.json)|632.6 / 641.3|222.7 / 223.3|
|[12,390 节点图谱与短文档往返，18 次](docs/engineering/bench/headings.json)|69.2 / 268.1|55.5 / 71.3|
|[4,800 张表的筛选，9 次](docs/engineering/bench/figures.json)|561.3 / 625.0|31.3 / 34.1|
|[两个工程轮换 30 分钟，480 次 PDF 切换](docs/engineering/bench/endurance.json)|71.5 / 217.7|53.4 / 87.5|
|[同一长测的 3,180 个滚动帧间隔](docs/engineering/验收.md#双工作区长测)|16.7 / 86.8|16.6 / 20.6|

长测中，平均 CPU 占用从 9.1% 降到 2.32%，末 5 分钟私有内存中位数从 3,701.45 降到 479.33 MiB，GPU 单一 3D 引擎的峰值采样 P95 均为 5%。工作区切换至文档可用的 P95 从 82.5 增至 107.5 毫秒。长测使用导入和终端修正前的工作版。终端优化阶段另验了常规、工程工具、工作区和大图纸共 [121 轮](docs/engineering/验收.md#大图纸和工作区)。

在一组 12,390 节点、33,889 条关系的测试图谱中，开发版拖动面板时的平均动画回调频率从 17.7 提升到 59.1 帧/秒。按下时仍可能掉帧。参阅[原始帧间隔](docs/engineering/bench/studio.json)和[复现方法](tools/workbench/README.md)。

[图谱首次操作对照](docs/engineering/bench/graph-labels.json) 使用带 98,304 个缓存条目的独立工作区，每项各测 3 次。打开同一篇文档后，拖动概览的首次按下响应中位数从 2,588.9 ms 降至 35.1 ms，首次切画布到两帧从 2,807.1 ms 降至 182.9 ms。连续移动时的部分分位数略有回退。

在 [OLIMEX 公开原理图测试](docs/engineering/bench/schematic.json) 的 4 页、448 个目标位号中，识别出 403 个正确结果、12 个误报和 45 个漏报。该结果只反映这一组图纸的文本层位号识别。图像 OCR、网络名和引脚需要分别评估。

也有回退和失败。常规 PDF 标签切换的中位时间从 30.4 增至 36.8 毫秒，P95 从 94.9 降到 56.9 毫秒。调整图纸宽度时帧间隔 P95 从 28.3 增至 28.7 毫秒。旧版在连续输入后又追加 5 次单独编辑的场景中两次丢失修改，因此表中仅使用两版均通过内容核对的 30 次输入。当前版通过了完整保存和回读。

另一组检查关注目标是否完整可见。8 次跨页跳转中，高亮完整落入视口的次数从 4 次增至 8 次，定位时间 P95 从 34.0 增至 41.4 毫秒。图谱缩放和双向预览也有个别帧间隔回退。小样本的 P95 可能就是最大值，完整口径及局限见[跳转](docs/engineering/bench/navigation.json)和[滚动同步](docs/engineering/bench/alignment.json)。

## 快捷键和常见问题

|操作|快捷键|操作|快捷键|
|---|---|---|---|
|快速打开|`Ctrl+P`|命令面板|`Ctrl+Shift+P`|
|工作区检索|`Ctrl+Shift+F`|当前文档查找 / 替换|`Ctrl+F` / `Ctrl+H`|
|返回上一个位置|`Alt+←`|切换相邻标签|`Ctrl+Tab` / `Ctrl+Shift+Tab`|
|源码与渲染互换|`Ctrl+E`|最大化面板组|`Ctrl+Alt+M`|
|保存当前文档|`Ctrl+S`|恢复已关闭标签|`Ctrl+Shift+T`|

- **原来的工具放在哪里？**　所有入口都在面板里。按 `Ctrl+Shift+P` 搜索工具名称或使用 **窗口 → 转到面板**。
- **哪些功能可以离线用？**　准备好运行时后，写作、阅读图纸、OCR、图谱、工程计算和内置 HDL 工具可以本机使用。模型问答、远程连接、在线资料和 Git 同步依赖所选服务。
- **升级时需要改写旧文档吗？**　原有工作区和寄存器围栏继续可读。升级前仍应备份项目、资源和元数据，尤其是旧文件的地址基准不明确或有未合并修改时。
- **找不到上次的内容？**　先核对活动工作区、标签和本机记忆开关。数据恢复、外部冲突和备用用户目录的处理见[故障排查](docs/guide/troubleshooting.md)。

[按焦点查看快捷键](docs/guide/shortcuts.md) · [本地插件与诊断](docs/guide/extensions.md) · [配置与布局](docs/guide/workspace.md)

## 开发和验证

桌面端采用 Rust、Tauri 2 和 WebView2。Dockview 管理布局，CodeMirror 6 负责源码，MuPDF、Tesseract、Slang 和 Yosys 等在本机工作。桌面桥接负责文件读写、进程、凭据、Git 及远程会话。

新克隆请先准备[设计器和 KiCad 资源](docs/engineering/EDA资源.md)，再执行以下命令。

```powershell
# 在 Windows 仓库根目录
npm.cmd ci --prefix tools --ignore-scripts
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/run-static-regression.ps1 -TimeoutSec 180
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo build --release --locked --manifest-path src-tauri/Cargo.toml
```

[架构、打包和回退](docs/guide/development.md) · [基准与交互验收](tools/workbench/README.md) · [品牌资产](docs/engineering/品牌资产.md) · [更新记录](CHANGELOG.md)

反馈时请附应用版本、操作系统、最短复现步骤和脱敏样本。请勿提交内部工程、主机指纹、密钥、聊天历史或未经检查的完整日志。

## 许可证

项目按 [GNU Affero General Public License v3.0](LICENSE) 发布。第三方组件保留各自的许可，参见[第三方声明](THIRD_PARTY_NOTICES.md)和[许可文本](licenses/)。
