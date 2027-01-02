# 变更记录

## 2027-01-02 · 3.11.0（版本发布）

网络面板支持通过 Npcap 接收网卡交付的各类帧，按协议、地址、端口或原始字节筛选显示。PCIe 面板可读取 TLP 和 DLLP 跟踪记录。工程助手可在授权范围内操作面板和工程文件。 [发布说明与校验值](docs/reports/2027-01-02-3.11.0-发布说明.md)

### 本版条目

- 从「网络 → 网卡抓包」选择授权接口，默认关闭采集过滤。保留未知 EtherType 和原始字节，支持多网卡、源地址与目的地址列、字段定位和 PCAPNG 导出。显示过滤只改变列表，例子包括 `eth.type == 0x88b5` 和 `vlan.id == 10 && udp`。
- Windows 安装完成页和抓包窗口提供 Npcap 安装入口。优先复用已安装的驱动。普通版由用户确认后单独从官网获取，运行前核对 SHA-256 和数字签名。没有 Npcap 时可使用需要管理员权限的 IPv4 兼容模式。Linux 工作区服务使用系统提供的链路方向信息。
- PCIe 面板分开显示分析仪抓包、板端 UDP 报文流和 DMA 数据。可导入 JSONL、CSV 和逐行 HEX 记录，按纳秒查看时间差。可用[示例记录](https://github.com/xydd945/TechWrite/blob/v3.11.0/sdk/devices/pcie-link.jsonl)核对写地址和确认序号。
- 波形信号库默认收起。聚焦波形后按 Ctrl+A 全选已添加信号，可调整字号、线宽与单路或多路信号颜色。修复滚动定位后右键菜单立即关闭的问题，统一设备、波形、设置和插件中的勾选框布局。
- 在面板标签上右键选择「让助手操作此面板」。可按会话授权面板操作与工程文件读写，提交前检查文件版本和未保存编辑。工程助手增加技能、项目记忆、代码关系、证据与设计规范入口。
- 更新图文手册、Atlas 示例和使用指南。Windows 安装版保留五个 Live2D 角色、Lumi 和运行库。便携版可[单独下载配套模型包](https://github.com/xydd945/TechWrite/releases/download/v3.7.0/DigWriter-Avatars.dwpack)。

## 2026-12-30 · 3.10.0（版本发布）

RTL 文件可按模块生成例化代码，批量调整参数和端口连接，预览后插入或复制。FSDB 提取改为后台任务，支持查看进度、取消和失败重试，等待时可以继续编辑。 [发布说明与校验值](docs/reports/2026-12-30-3.10.0-发布说明.md)

### 本版条目

- 在本地或已挂载的远端文件树右键 RTL 文件，选择「生成 RTL 例化…」。也可从源码区、标签、大纲、设计结构或命令搜索进入。
- 同一文件中的模块按名称和起始行分别列出。可多选、独立设置实例名、覆盖参数、调整端口映射和前缀。插入或替换后，一次撤销即可还原。支持 Verilog、SystemVerilog 和 VHDL 直接实体例化。
- 在随附手册的 HDL IDE 章节提取[三模块例化示例](https://github.com/xydd945/TechWrite/blob/v3.10.0/docs/example/rtl-instance/rtl_instance_demo.sv)，在顶层选中 `// INSERT_INSTANCES` 即可练习。
- 修复大型 FSDB 在「提取并打开」后锁住主界面的问题。右下角显示提取、回传及索引进度，可收起或取消。提取期间切回编辑器，完成后保留输入焦点。
- 修复 Windows 工作目录过长导致本地转换器启动失败的问题。继续使用指定缓存盘和磁盘余量设置。
- Windows 安装版内置五个 Live2D 角色、Lumi 和运行库。便携版可[单独下载配套模型包](https://github.com/xydd945/TechWrite/releases/download/v3.7.0/DigWriter-Avatars.dwpack)。

## 2026-12-30 · 3.9.0（版本发布）

从流程面板运行内置 Yosys，先看 RTL，再查看完整门级图。支持远端文件夹拖放上传、标签排序、多语言高亮和变量悬浮提示，修复跳转历史被遮挡的问题。同步改进波形、频谱、查找替换、独立终端和 Live2D 模型预览。 [发布说明与校验值](docs/reports/2026-12-30-3.9.0-发布说明.md)

### 本版条目

- 在流程面板双击内置 Makefile 的 `schematic` 目标。Yosys 综合、布局、绘制和门级仿真在后台执行，可查看进度或停止。支持查找元件、信号、双向定位和按层级保留视口。
- 跳转历史可在标题栏上方图层展开，支持键盘选择。拖动文档、分类、组内工具、波形和终端标签可调整顺序，保留当前文件和会话。
- 本地文件和文件夹可直接拖到远端文件树。支持分块上传、取消、同一 SSH 连接内复制粘贴和确认后删除非空目录。不会覆盖同名项目。
- 设置新增「语法高亮」。深海、鸢尾、松林、日落和高对比五套配色支持多语言预览，可随时切回跟随界面。
- 源码编辑区和只读对照区支持悬停查看变量、参数和端口，显示声明、注释和可确定的位宽。按 Alt+I 可在光标处查看。支持跳转、复制和固定。
- 波形按模块区分待选信号和浏览列表。滚轮上下浏览，Ctrl 加滚轮缩放时间。右键可复制信号名，虚拟信号编辑器支持搜索，密集频谱和长列表按视口绘制。
- 从当前阅读位置查找，替换可限定在选区内。渲染和源码切换仅对 Markdown 显示。文档和 AI 对话里的 Mermaid 图可单独缩放和平移。
- 独立终端修复 TUI 鼠标操作。长时间加载统一提供后台进度，重新整理了工程与帮助菜单。
- 导入目录或 ZIP 后可试播 Cubism 2 和兼容的 Cubism 3 格式，检查缺失资源，选择仅导入或立即使用。精灵不再悬停淡出，系统减弱动效时可单独开启精灵动作。
- Windows 安装版内置五个 Live2D 角色、Lumi 和运行库。安装时可选择恢复当前用户的界面偏好，默认保留配置。便携版可[单独下载配套模型包](https://github.com/xydd945/TechWrite/releases/download/v3.7.0/DigWriter-Avatars.dwpack)。

## 2026-12-29 · 3.8.0（版本发布）

安装 DigWriter 即可离线使用五个 Live2D 角色和 Lumi。拖动精灵或对话框可一起移动，右键「切换模型」即可更换角色。升级和重装保留个人模型包。 [发布说明与校验值](docs/reports/2026-12-29-3.8.0-发布说明.md)

### 本版条目

- Windows x64 安装版随附 Izumi、Shizuku、Chitose、Tororo、Cleveland、Lumi (New) 和配套运行库。全新配置默认显示 Izumi，无需另外下载模型或运行库。
- 内置包安装在 `resources/avatars/DigWriter-Avatars.dwpack`。已有用户放在 `dig-writer.exe` 旁的个人包会优先加载。重装会修复内置包，卸载保留个人包。
- 安装前检查内置模型目录和文件是否可用。构建时校验精选包的 SHA-256、五个角色、贴图、缩略图、动作和运行库。随附手册补充安装、切换与恢复说明。
- 便携版保持轻量，可[单独下载同一份离线模型包](https://github.com/xydd945/TechWrite/releases/download/v3.7.0/DigWriter-Avatars.dwpack)。不解压，直接放在 `dig-writer.exe` 旁并重新启动。

## 2026-12-29 · 3.7.0（版本发布）

渲染视图可从代码块直接续写正文，Tab 插入四个空格。AI 对话支持公式与工程图表，精灵和对话框可双向跟随。切换 SSH 目录时保留工作台预设。 [发布说明与校验值](docs/reports/2026-12-29-3.7.0-发布说明.md)

### 本版条目

- 在 Markdown 渲染视图按 Ctrl+Enter 或点击「续写正文」，可在代码块下方写说明。Ctrl+Shift+Enter 在上方插入段落，Esc 或末行按 ↓ 可离开代码块。支持缩进、纯文本粘贴和撤销重做。
- 普通正文按 Tab 插入四个空格，焦点保留在编辑区。列表与表格继续使用 Tab 调整层级和跳转单元格。Makefile 代码块保留真实制表符。
- 问答、历史会话和工作区助手共用 Markdown 渲染。支持表格、任务列表、脚注、公式、代码高亮、Mermaid、WaveDrom 与寄存器表。可查看和复制原文。打开外链及读取外部图片前需要确认。
- 在应用内拖动对话框标题栏或精灵，两者会一起移动。安装兼容的本机精选资源包后，右键「切换模型」和外观设置首次打开即可选择全部五个预载角色。
- 切换远端目录时保留当前预设、面板分组和终端会话。目录导航不计入预设撤销，也不会向已有 Shell 输入 cd。

## 2026-12-29 · 3.6.0（版本发布）

打开远端 FSDB 时可检测并指定转换工具。查找栏跟随当前分栏，AI 对话框跟随精灵并支持八向拉伸。使用兼容的本机精选模型包时，新配置默认选择 Izumi。 [发布说明与校验值](docs/reports/2026-12-29-3.6.0-发布说明.md)

### 本版条目

- 远端 FSDB 导入支持登录 Bash 与交互式 Bash，检查 PATH、Verdi 安装目录和 verdi 所在目录。可指定 fsdb2vcd 绝对路径，按主机、端口、账号和主机指纹记忆。工具缺失、执行权限、源文件、授权和临时空间问题分别提示。
- 全局查找与面板查找靠近当前区域的右上角，窄面板将选项移到下一行。支持分屏终端、只读对照、Log 和独立编辑器窗口。扩大 HTML 报告查找框，修正加载后锚点定位时机。
- 窗口内的 AI 对话框随精灵移动，靠边自动换侧。四条边与四个角均可拖动，重开保留尺寸和输入草稿，图钉可暂停跟随。
- Live2D 目光跟随应用窗口内的指针，眼睛先动，头部随后转向。保留灵核球、本地导入、模型切换与可选 Lumi。公开包不带个人模型或其运行库。
- 更新远端转换、查找替换和悬浮助手的图文手册。保留上一版安装标识与配置目录。

## 2026-12-29 · 3.5.0（版本发布）

文件树与大纲合在一处。代码、Markdown 和 Log 右侧新增全局缩略图与概览标尺，可以预览上下文、追踪信号和定位报错。AI 精灵支持本地模型管理。 [发布说明与校验值](docs/reports/2026-12-29-3.5.0-发布说明.md)

### 本版条目

- 文件树与大纲可分别滚动、折叠和调整高度。旧布局会合并独立大纲。支持 Markdown 标题与代码块、PDF 书签与页面、电路标签、HDL 与常见代码符号及 Makefile 目标和依赖。
- 在视图菜单中分别开关缩略图与概览标尺。提供色块、字符和结构三种显示方式，支持悬停预览、拖动、手动调宽、分屏对照和窄窗自动适配。
- 标尺显示查找、Git 增删改、断点、诊断和书签。选中 Verilog 或 SystemVerilog 信号，查看当前设计单元内的声明、赋值、读取和端口引用。SSH 工程只额外请求 Git 变更行号。
- Log 通过行索引回看早期输出，支持任务切换、红黄提示、前后查找和恢复实时跟随。保留原始输出导出。
- 未改动的普通长文切入 Markdown 双栏时可复用阅读内容。隔离 Edge 同口径四轮测试中，6 万行样例打开并切入双栏的中位时间由 1805 毫秒降至 998 毫秒。
- 右键精灵可管理模型、切换外观和收藏。公开包内置工程精灵，独立本机资源包可提供原生 Lumi 和其他角色。个人贴图、模型及其运行库不随公开包分发。
- 离线手册新增文件导航章节、桌面截图和逐轮性能数据，更新工作区、快捷键及助手指南。

## 2026-12-29 · 3.4.0（版本发布）

在「预设」中选择 18 套布局，或从「面板」单独打开流程、设计结构、对象、原理图、波形和 Log。SSH 工程接入文件树，AI 助手可在应用内或独立窗口中使用。 [发布说明与校验值](docs/reports/2026-12-29-3.4.0-发布说明.md)

### 本版条目

- 统一停靠工作台取代多种工作台模式。预设支持悬停预览、收藏、按工程记忆、撤销、导入和导出，切换时保留已打开文件和运行任务。
- HDL 验证沿用 Makefile 配方。Log 提供跨任务输出和单任务筛选，回归矩阵可独立打开。实例定位分别遵循设计结构、对象和源码的锁定状态。
- 全局文件树可挂载 Linux 工程，连接和多个 Shell 由终端管理。目录跟随默认关闭。远端 Make 可选择保留后台任务并在重连后恢复输出。
- 新增本地绘制的工程精灵。支持选区快速提问、拖放引用、发送前预览和桌面常驻，透明区域允许操作下层内容。
- 离线手册新增统一工作台指南、操作截图和压力测试记录，附 Atlas 示例工程。

## 2026-12-28 · 3.3.0（版本发布）

从工作台下拉框进入 HDL IDE，并排查看源码、波形和验证结果。本地与远端流程沿用工程的 Makefile。支持回归矩阵、相同 Seed 重跑、FSDB 分段提取和内嵌 HTML 报告。 [发布说明与校验值](docs/reports/2026-12-28-3.3.0-发布说明.md)

### 本版条目

- 内容工作台、多面板工作台和 HDL IDE 共享已打开的文档，分别保存布局。内容标签按类别分两层显示，远程连接和终端共用一处入口。
- 从内置 Verilator 模板、本地 Makefile 或已验证的 SSH 会话载入配方。执行前核对目标、路径和变量，构建依赖由 GNU Make 决定。
- 验证结果提供运行记录、错误定位、参数对比和仿真产物。支持 DW_CASE 用例报告，按用例和随机种子查看回归矩阵，选择失败项重跑或定位波形。
- 使用已授权的 fsdb2vcd 在文件所在主机按时间或层级提取 FSDB。保留外部只读读取器以及原生 VCD、FST 浏览入口。
- 工作区和远端 HTML 报告在隔离的内嵌页签中打开，默认关闭页面脚本，可按页授权交互。

## 2026-12-28 · 3.2.0（版本发布）

内容工作台把源码、波形、终端和分析工具放在同一条标签栏中。可切回多面板工作台，分别保存布局。波形支持左键框选放大，Make 构建可在切换工程后继续运行。 [发布说明与校验值](docs/reports/2026-12-28-3.2.0-发布说明.md)

### 本版条目

- 在顶部选择内容工作台或多面板工作台。两种模式共享文档和波形，独立保留布局和视图。支持工程专用布局、通用布局与跨模式常驻窗口。
- 内容工作台按类别合并工具标签，固定文件导航和新建、分屏操作。Ctrl+Tab 切换当前分屏的标签，Ctrl+W 关闭当前视图。
- 在主波形或对照波形按住左键横向拖框，松开放大，Esc 取消，双击全览。Shift 拖动平移，选中信号后 Shift 滚轮可调整总线和单比特信号高度。
- 本地波形支持采样修改和虚拟信号增量草稿。重新打开时核对文件版本，远端和临时记录需单独授权。
- 工程菜单管理源码和 Makefile，运行菜单按工程列出任务。构建可后台运行，按资源排队或并行，执行前再次核对可追踪的流程文件。
- X11 增加显示配置和能力诊断。更新离线手册与 Atlas 示例，补充双工作台和波形框选图解。

## 2026-12-27 · 3.1.0（版本发布）

波形图改用分类菜单和可定制快捷工具条，支持按需读取本机和远端 VCD、FST。新增网络、串口和 PCIe 调试面板，支持多屏独立窗口。 [发布说明与校验值](docs/reports/2026-12-27-3.1.0-发布说明.md)

### 本版条目

- 波形图以一行菜单和快捷工具条替代多排按钮。离线、运行和暂停状态可分别固定、隐藏和排序命令。支持信号分组、多游标、独立参考时钟和锁定编辑选区。
- 按需读取 VCD 与 FST，后台建立时间索引。可在工程间管理缓存、预留磁盘空间并单独清理。远端波形支持分段读取和版本核对。
- HDL IDE 工程页改用源码、流程、运行、视图菜单。默认预装 Verilator Makefile，可载入已有工程的配方、选择目标和查看独立输出。支持工作区扫描、跨文件端口重命名和可控仿真。
- 新增协议轨道、信号重组、逻辑运算、FFT 频谱、存储器与状态机分析。单击事务预览，双击定位。
- 内置 PCAP 处理与网卡采集通道，支持 TCP、UDP、Modbus、PCAPNG 录制回放、通道采样和测试报告。Windows 网卡采集依赖系统权限，Linux 需要相应权限。
- 面板可移动到独立窗口，支持插件包、命令搜索与停靠属性。重构设置、右键菜单、悬浮信息窗、计算器和远程面板。
- 修复安装目录授权和 X11 图形终端的显示传递问题。内置 X11 工作目录可单独指定。离线手册更新为 28 章、68 张实拍与示意图。

### 分项变更

- **设备调试**　新增网络、串口与 PCIe 面板。工作区服务 1.28.0 可以在远端处理连接。支持 PCAP 与 PCAPNG、分帧、字段定位、通道曲线、测试序列和原始记录。虚拟设备与实机能力分开标记。
- **波形图**　将三排操作合并到一行，分类菜单和各模式可定制的快捷工具条共用命令。右击信号按选择显示分组、进制、测量、运算、RTL 和控制命令。FFT、存储器、状态机和协议事务可独立停靠。
- **分析与仿真**　本地和远端 VCD、FST 按时间区间读取，支持多游标、独立时钟、锁定编辑选区、派生信号和条件采样。支持可控的 Verilator 示例，商业波形依赖外部授权读取器。新增各工程缓存占用管理。
- **工作台**　支持面板独立窗口、布局恢复、外部面板包、权限确认、语言服务和调试适配器。使用 Atlas 验证跨文件端口重命名和事务定位。

- X11 工作目录可在设置中单独选择或恢复默认，便于处理无法创建显示日志的环境。诊断用独立临时文件验证权限。
- 远程终端默认请求 X11，仍可按主机关闭。顶栏分别显示本机服务和当前终端的转发状态，支持新建图形终端及实时协商 XInput2 版本。缩短认证文件路径，避免深目录导致内置显示服务无法启动。

- SSH / SFTP 直连和工作区服务回退后可以单独打开 X11 图形终端，修复普通终端缺少 DISPLAY 时 Vivado 无法启动图形界面的问题。新增带显示服务的可选便携包。

- 重构远程面板。主机列表支持搜索、粘贴 SSH 地址、仅保存配置和管理最近连接。分开显示文件、端口转发与连接详情。支持逐会话目录历史、返回、前进、排序和路径编辑，宽面板可并排查看主机与文件。
- 切换会话时复用最近的文件行，保留筛选和滚动位置。慢请求、转发草稿和上传任务绑定各自的会话。主机密钥变化时显示两份指纹并阻止连接。

- 修复 Windows 在 Program Files 下新装、原目录重装和更新时反复出现“拒绝访问”的问题。向导保留旧安装的登记范围，按需请求授权，并在翻卡前检查程序占用、写入权限和卸载文件。个人目录只剩旧日志时也可重装。

- 重构悬浮信息窗。支持就近显示、边缘避让、固定、拖动、键盘移动、复制和独立滚动。保留原有显示开关与收起延迟。
- 恢复笔记的锚点和链接操作。图谱增加关系导航、节点组与连线预览，寄存器显示完整位域语义，HDL 继续按 Ctrl 悬停查看声明。离线 HTML 共用新的信息窗。

- 分隔条拖动期间保留编辑器视口和图谱像素，暂停力场计算，释放后按最终尺寸重绘。带背景的页签组保持一层连续底色。移除应用顶部阅读进度条。
- 图谱新增文档图标、标题级别、结构端口、适配主题的连线及纵向概览。面板伸缩后保留手动缩放位置。
- 设置采用可检索的分类页面。长菜单支持查找子命令及快速固定。工程计算器支持记录回填、结果复用与选区编辑。更新支持作者页、窗口图标和安装快捷方式。
- HDL IDE 可通过 Makefile 运行 Verilator 或工程自有目标。扫描工作区时自动推断顶层，原工程清单独立保留。新增数字 VCD、选区编辑、表达式、游标、频谱及按行缩放。
- 技能库可从本地或远端 Git 快照预览、选择、导入文本技能，不覆盖现有技能。

## 2026-12-27 · 3.0.0（版本发布）

- 整合 17 个面板的界面风格，增加逐面板密度、字号、强调色和固定操作排序。点 **布局 → 自定义面板…** 也能设置隐藏的面板。
- 顶栏、编辑区、停靠页签和浮动组共用菜单定位与键盘导航。修复菜单贴边被裁切、输入框落到面板操作、子菜单互相替换和聚焦后误执行等问题。
- 支持直接在电路标签、图谱节点、Git 变更行、远程文件和 HDL 工程条目上操作。新手可从随包手册的 Atlas 教学工程开始。

- 修复首次打开大工程后拖动图谱概览或切入画布时主窗口长时间无响应。文献库按需加载，首次迁移跳过版本库与缓存，在后台处理。切换工程后不再应用上一个文献库的迟到结果。
- 图谱小场景直接绘制，隐藏画布暂停粒子动画。图例与状态移到画布外，节点标题根据底色调整，画布增加直达图谱设置的入口。
- PDF 器件书签、图内链接、电路标签与工程检索按目标页的完整文字定位。修复页中书签误框整个视窗、同一行多个标签框选不准和跳转倍率放大 100 倍的问题。普通跳转保留周围走线，Shift 单击查看细节。

- Windows 安装版统一使用三张悬浮卡片，依次选择安装目录、显示实际进度、完成并启动。波纹背景随卡片切换，已完成的卡片翻到最后。
- 修复翻卡或退出时短暂出现 Windows 标题栏和外框的问题。主程序和安装向导共用新版扁平 Logo。
- 移除 Botva2 皮肤、旧 NSIS 构建模板和专用素材。保留已安装版本识别、升级、卸载入口和静默部署。构建与发布脚本会拒绝旧包、独立引擎和预览版。
- 工作台统一为面板，移除经典侧边栏及其开关。保留旧布局的活动项、浮动、尺寸和六套预设，修复切换时背景重写、导航到被遮挡的文档等问题。
- 启动按需加载视图，恢复工作区时按需打开标签。文件树、标签栏、图表目录和大型 Git 差异采用可见区域渲染。修复慢读取、异步粘贴、重命名、恢复草稿和跨项目保存中的状态错配。
- PDF 复用 Worker 与页面缓存，支持混合页面、大倍率瓦片、跨页电路标签、离线 OCR、续算和校对。规格书和源码编辑采用 CodeMirror 6，预览按改动更新，撤销与重做后同步查找结果，全文编号等语义改变时保留完整解析。
- 工程检索联通文档、图纸、HDL 和寄存器。知识图谱支持聚合、邻域与方向追踪。寄存器展示外设、地址块、寄存器和位域，提供地址空洞、重叠和冲突检查，兼容原有 Markdown 数据。
- HDL View 补充结构分析、跨文件定位、综合缓存、波形驱动和多时钟检查，修复后台综合后导线与引脚错位的问题。CircuitJS 分析导出和 Git 差异保留完整结果。
- 本机终端和远程服务改进输出处理、会话恢复与冲突检查。SSH 首次连接核对主机，模型问答增加发送预览、可移除的资料引用与独立的流式取消。工程助手和普通问答采用不同的授权边界。
- 拖入工程和临时标签另存支持分块写入，取消和异常退出时回收未完成数据。修复同名文件覆盖和异步关闭时的标签错位。
- Windows 终端独立初始化光标，修复快速关标签后无窗口控制台仍可能占用工作目录的问题。未打开 X11 时跳过本地终端创建期间的端口等待。
- 修正 SSH 输出结束后丢失退出码和断开收尾超时。远端服务升级为 `1.26.2`。X11 使用独立的短期授权，外部显示复用需手动开启。补充 [Linux 工作区实测](docs/engineering/验收.md#linux-真机)。
- 统一桌面、图标、启动和帮助标识。增加 [Atlas 教学工程](docs/example/Atlas/)、[图文手册](docs/guide/README.md)、离线阅读和[前后对照记录](docs/engineering/验收.md)。请使用本版本随附的校验清单核对下载内容。
- [安装向导变更与验证记录](docs/reports/2026-12-26-安装向导.md)

## 2026-12-25 · 2.12.0（版本发布）

本版重点解决公司电脑启动慢、任务栏卡顿：应用启动不再拉起 X Server，仅在 Remote-SSH 连接或手动开启 X11 时按需启动；默认改用支持 XInput2 2.0 的随盘 VcXsrv，并优化端口复用扫描（8514ms → 340ms）。同时 AI 助手在未填 API Key 时自动复用本机 DeepSeek Harness 已登录账号（deepseek-flash）；PDF 原理图大尺寸书签贴页边时按位号文本重新居中放大并高亮。 产物实测：`DigWriter_2.12.0_x64-setup.exe` 104,099,404 B（sha256 `c405d4ee…56ef3712`）、`DigWriter_2.12.0_x64-portable.zip` 87,710,548 B（`fe4b2639…17e6b981`）、`dig-writer.exe` 93,870,592 B（`bb586ad3…854cf87d`）、`SHA256SUMS-v2.12.0.txt` 315 B（`5123abb7…4147eac6`）；`README.md`、`docs/reports/2026-12-25-2.12.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.12.0。

### 本版条目

- X Server 改为按需启动：应用启动阶段不再拉起 Xorg/Xming，消除公司电脑启动慢、任务栏被 X Server 挂接卡死的问题；仅在 Remote-SSH 连接前或手动点击 X11 开关时启动。
- 默认 VcXsrv 支持 XInput2：调整内置后端顺序为 VcXsrv 优先、Xorg 只作回退；状态与诊断明确标注 XInput2 2.0 支持（Xming 回退仅支持 XInput 1.x）。
- X Server 启动提速：复用探测先跳过空闲端口，避免 Windows loopback 连接超时白等约 8 秒；实测手动启动从 8514ms 降到 340ms；X11 状态轮询改为 15 秒一次且后台标签页跳过。
- AI 助手复用 DSH 登录：未填写 API Key 时自动读取本机 DeepSeek Harness 登录凭据，走 deepseek-account 的 deepseek-flash，无需重复配置（填写 API Key 时仍优先使用自定义配置）。
- 原理图元件书签精准定位：Altium 大尺寸原理图中贴页边的 FitR 书签（如 C1/B1/U2）按位号文本中心重新锚定，最高放大 600%，目标居中且橙色框选精准。
- 回归验证：全部 Node 回归套件通过（含 test-pdfview 20 项、test-x11-forward 13 项），cargo check 通过。

## 2026-12-25 · 2.11.0（版本发布）

修复混合尺寸 PDF（如数据手册夹带巨幅原理图页）跳转定位不准的问题：页面容器改用每页真实尺寸而非第一页尺寸，链接目标坐标按所在页 MediaBox 原点归一化；跳转到不同尺寸页面时同步目标页壳尺寸，适应宽度改为按当前页宽度计算；整页范围的 FitR 链接判定为整页跳转，不再给整页绘制高亮框。 产物实测：`DigWriter_2.11.0_x64-setup.exe` 104,093,114 B（sha256 `5fdfbee6…e16851c5`）、`DigWriter_2.11.0_x64-portable.zip` 87,697,277 B（`ba635184…2abb244b`）、`dig-writer.exe` 93,850,112 B（`62694bb4…6039811c`）、`SHA256SUMS-v2.11.0.txt` 315 B（`80d55662…d286e627`）；`README.md`、`docs/reports/2026-12-25-2.11.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.11.0。

### 本版条目

- 逐页真实尺寸：新增页面尺寸批量读取（分批让出事件循环），页面外壳、页面布局与滚动高度按每一页的宽高构建，混合尺寸 PDF 不再共用第一页尺寸。
- 链接坐标按页原点归一化：FitR / FitV / FitH / XYZ 目标坐标以所在页 MediaBox 原点为基准换算；页面旋转、裁剪或带偏移原点的目标也能定位。
- 跳转前同步目标页壳：跳转到不同尺寸目标页时先同步页壳尺寸与页面尺寸状态，再计算居中与高亮框，避免大尺寸原理图页跳转后缩放或坐标错位。
- 适应宽度按当前页计算：当前页为 3000×2000 巨幅原理图页时，点击适应宽度按该页宽度适配，而不是沿用第一页宽度。
- 整页 FitR 识别为整页跳转：FitR 目标矩形覆盖整页（宽高均≥90% 或面积≥85%）时按整页居中跳转处理，不绘制整页高亮框；局部目标仍保留放大居中与精准框选。
- 新增混合尺寸 PDF 回归用例（600×800 / 3000×2000 / 1200×900）：覆盖未渲染目标页即跳转仍按真实尺寸居中、局部 FitR 高亮精准、整页 FitR 不高亮、适应宽度按当前页计算；PDF 测试 19 项通过，64 个 Node 测试套件全部通过。

## 2026-12-25 · 2.10.0（版本发布）

修复大尺寸原理图 PDF（如 Altium / KiCad 导出的巨幅原理图）跳转定位不准的问题：MuPDF FitR 目标保留完整目标矩形（宽高），跳转时按目标矩形适配放大、将目标中心置于视口正中央，并用高亮框框选整个目标区域；巨幅页跳转聚焦至少放大到 100%，FitV / FitBV 目标支持横向精确定位。 产物实测：`DigWriter_2.10.0_x64-setup.exe` 104,092,954 B（sha256 `14925868…ceab8f68`）、`DigWriter_2.10.0_x64-portable.zip` 87,694,790 B（`850d6995…7da6b430`）、`dig-writer.exe` 93,849,088 B（`9d67bfdb…0aa21fcf`）、`SHA256SUMS-v2.10.0.txt` 315 B（`54562db5…2f4c1c1f`）；`README.md`、`docs/reports/2026-12-25-2.10.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.10.0。

### 本版条目

- FitR 目标矩形完整保留：MuPDF 跳转目标适配层不再丢弃 FitR 的 width/height，目标矩形可传递到视图跳转与高亮框逻辑。
- 大尺寸原理图跳转聚焦：点击页内链接或书签大纲命中 FitR 时，按目标矩形尺寸计算适配缩放并居中目标中心（水平与垂直均对齐视口中心）；目标矩形之外的页面畸变、旋转与裁剪页面、带偏移原点的 MediaBox 页面均能正确定位。
- 巨幅页最低聚焦缩放：对按页宽适配后比例极小的巨幅 PDF 页面，跳转聚焦时缩放至少 100%，避免目标缩成看不清的小图；FitV / FitBV 支持横向居中定位。
- 高亮框贴合目标矩形：跳转到 FitR 目标后高亮框直接按目标矩形位置与大小绘制（保留边距），显著框选原理图上的目标区域；滚动、滚轮、按下、回退、跳转其他页或窗口尺寸变化后立即消失。
- 新增 3000×2000 大尺寸原理图页面回归测试：覆盖 FitR 按目标矩形居中放大与高亮框、巨幅页 Fit 最低 100% 缩放、FitV 横向定位、旋转/裁剪/偏移原点页面实测；共 18 项 PDF 测试通过，64 个 Node 测试套件全部通过。

## 2026-12-25 · 2.9.0（版本发布）

PDF 内部链接与书签大纲跳转全面升级：跳转后自动以 1.5 倍适应宽度放大目标页并把目标位置居中于视口，同时用琥珀色高亮框显著框选目标标题；任意滚动、滚轮、点击、回退、跳转或窗口尺寸变化后高亮框自动消失。书签大纲保留命名目标（named destination）的精确定位，无文本层页面也能居中跳转并显示兜底框。 产物实测：`DigWriter_2.9.0_x64-setup.exe` 104,091,492 B（sha256 `ad8d49fc…1859403f`）、`DigWriter_2.9.0_x64-portable.zip` 87,693,895 B（`6e5f1e33…45a5c8e3`）、`dig-writer.exe` 93,848,064 B（`f11e10a1…6e14f179`）、`SHA256SUMS-v2.9.0.txt` 313 B（`23e59192…48985bd7`）；`README.md`、`docs/reports/2026-12-25-2.9.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.9.0。

### 本版条目

- PDF 跳转聚焦：点击页内链接或书签大纲后，以适应宽度 1.5 倍（不低于当前缩放）聚焦目标页，并将目标坐标居中于视口；手动缩放后回退仍按原有历史记录恢复视图，返回时恢复适应模式。
- 显著目标高亮框：到达目标后在标题行叠加琥珀色描边与柔和呼吸动画的高亮框；无文本层时在目标点显示兜底框。滚动、滚轮、按下滑鼠或触摸、回退历史、跳转其他页、窗口尺寸变化都会立即清除高亮框，同尺寸 ResizeObserver 回调不会误删。
- 书签目标解析增强：MuPDF 大纲解析保留命名目标（named destination）的精确坐标并传递给大纲与链接统一跳转逻辑，不再丢失书签的精确定位；无目标信息时退回页首或页内搜索。
- 新增回归测试：覆盖高亮框命中与位置、同尺寸回调保留、滚动 / 滚轮 / 按下 / 回退清理、无文本页兜底框、书签命名目标解析；64 个 Node 测试套件全部通过。
- 真机验证：518 页 Xilinx UG576 手册从第 2 页点击内部链接跳到第 26 页，缩放 112%→167%，Shared Features 标题居中并显示高亮框，滚动后立即消失；书签大纲点击同样生效。

## 2026-12-25 · 2.8.0（版本发布）

AI 助手从基础 SDK 调用升级为内嵌完整 DSH 运行时：启用官方 dsh-base + dsh-sdk-app 配置与完整插件面，支持工作区读写、终端与搜索工具、技能、MCP、子代理与跨重启会话恢复；原生斜杠命令（/goal、/plan、/compact、/permission 及中文别名）直接交由 DSH 命令注册表执行，不再被包装成普通提示词；同时修复 Windows 下 dsh.cmd 自动探测与 JSONL 会话持久化兼容问题。 产物实测：`DigWriter_2.8.0_x64-setup.exe` 104,092,158 B（sha256 `9a6dfaf9…6236ccaa`）、`DigWriter_2.8.0_x64-portable.zip` 87,690,614 B（`569ca963…bdd21252`）、`dig-writer.exe` 93,844,992 B（`b6cb9cb1…78b0d602`）、`SHA256SUMS-v2.8.0.txt` 313 B（`982916a2…77dde928`）；`README.md`、`docs/reports/2026-12-25-2.8.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.8.0。

### 本版条目

- AI 助手内嵌完整 DSH 运行时：配置从 sdk-minimal 切换为官方 dsh-base + dsh-sdk-app 组合，启用完整工作区工具、技能、MCP、子代理与会话持久化，同时保留 DigWriter 文档系统提示词与 llm-pi-ai 模型配置。
- 原生斜杠命令直达 DSH 命令注册表：支持 /goal、/plan [off]、/compact、/permission <preset> 及中文别名（如 /目标 clear）；命令输入不再附带文档上下文包装，命令回执通过 query-completed 事件正确渲染，并兼容提前到达的完成事件。
- Windows 自动探测修复：按 dsh.cmd → dsh.exe → dsh 顺序解析可执行入口，修复仅找到无扩展名 dsh 脚本导致启动失败（os error 193）的问题。
- 会话持久化兼容：在 profile 中显式配置 session-persistence-jsonl（compression: none），避免 DSH 默认 zstd 压缩与 DigWriter 会话列表读取 JSONL 文件格式不一致，跨重启恢复会话与会话列表保持一致。
- 同步更新 README 的 AI 助手能力说明，覆盖内嵌 DSH 运行时与原生斜杠命令用法。

## 2026-12-25 · 2.7.0（版本发布）

整个工作区共用一块跨面板连续背景板（整块画布，非逐面板贴图），支持芯片版图照片与 20 套离线 SVG 纹理预设、自定义图片、背景浓度/虚化调节，以及 17 个停靠面板各自的透明度滑杆与「全部重置」，设置实时预览、保存后持久化。 产物实测：`DigWriter_2.7.0_x64-setup.exe` 104,091,928 B（sha256 `71702782…c20d3f08`）、`DigWriter_2.7.0_x64-portable.zip` 87,689,293 B（`2e8da7f3…b5f00a88`）、`dig-writer.exe` 93,840,384 B（`ac6ac58b…79e49183`）、`SHA256SUMS-v2.7.0.txt` 313 B（`c0f1f095…46ec9b19`）；`README.md`、`docs/reports/2026-12-25-2.7.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.7.0。

### 本版条目

- 背景板改成整块工作区画布：面板只做半透明叠加，不再逐面板复制图片，拆分/拖拽面板时背景保持连续不跳变。
- 内置 21 套离线可用预设：芯片版图（芯片裸片照片）与 20 套本地 SVG 纹理（细网格、微点阵、斜线、交叉网、波纹、蜂窝、碳纤、校准十字、同心环、砖纹、坐标纸、方波、正弦波、PCB 走线、焊盘阵列、三角网格、菱形格、刻度尺、斜编、格纹），不依赖外链。
- 新增背景浓度与虚化滑杆：虚化只对照片/自定义图片生效（0 为清晰），SVG 纹理保持锐利；另支持选择本地自定义图片，设置保存在本机。
- 新增面板透明度：文件、大纲、图表、标注、术语、寄存器、编辑区、终端、远程、AI 助手、DigCalculator、ZiroEDA、HDL View、节点图谱、Git、X Server、输出等 17 个面板可分别调节透明度，并提供「全部重置」。
- 设置面板内实时预览，取消完整回滚到已保存配置，保存后写入 localStorage 并在刷新后恢复；设置面板与宿主面板在分栏拖拽时保持流畅。

## 2026-12-25 · 2.6.1（版本发布）

安装向导四个页面去掉中间白色圆角内容卡片与边框，顶部深蓝品牌区收紧至 168 逻辑像素，标题、说明、实时百分比与 32 段 LED 进度条直接落在浅色背景上，整体更简洁通透。 产物实测：`DigWriter_2.6.1_x64-setup.exe` 103,280,418 B（sha256 `a69d7da2…1a06de83`）、`DigWriter_2.6.1_x64-portable.zip` 86,890,332 B（`d20ad72e…45fbbc7f`）、`dig-writer.exe` 93,036,032 B（`1ab1bc94…d70727c4`）、`SHA256SUMS-v2.6.1.txt` 313 B（`707a9cfe…f9b06fdb`）；`README.md`、`docs/reports/2026-12-25-2.6.1-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.6.1。

### 本版条目

- 去掉首次安装、已安装管理、正在安装、安装完成四页中间的白色圆角卡片与描边，内容直接铺在浅色底上。
- 顶部深蓝 Hero 高度从 216 收紧到 168 逻辑像素，保留应用图标、DigWriter 字标、版本徽标与方波装饰，文字与深蓝区不再交叠。
- 安装页保留右上角大号实时百分比与 32 段 LED 进度条，浅色背景下对比度清晰；管理页选项卡片与底部按钮位置保持不变。
- 安装器美术素材生成脚本 tools/gen-inno-art.py 同步调整，四张背景图由脚本重新生成。

## 2026-12-24 · 2.6.0（版本发布）

远程面板新增 SSH 历史记录与一键重连：记录 ssh 命令及登录后 cd 目录，点击历史自动打开本地终端、按提示符投递登录命令与密码，并在登录后自动切换到对应远端目录；支持记住密码（Windows DPAPI 加密保存）与拖拽 / 粘贴文件上传。 产物实测：`DigWriter_2.6.0_x64-setup.exe` 103,272,598 B（sha256 `a9abe30c…d7ac400f`）、`DigWriter_2.6.0_x64-portable.zip` 86,890,799 B（`2bcf59e1…1f0bc56f`）、`dig-writer.exe` 93,038,080 B（`ab11f09e…f81149e2`）、`SHA256SUMS-v2.6.0.txt` 313 B（`d66f9090…74033b1c`）；`README.md`、`docs/reports/2026-12-24-2.6.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.6.0。

### 本版条目

- SSH 历史记录：远程列表新增「最近 SSH」区域，记录 用户@主机:端口、登录目录与时间；手动在终端输入 ssh 命令及登录后 cd 的目录也会被记录，支持点击重连和单条删除。
- 点击历史自动登录：自动打开本地终端，等待 shell 提示符后输入 ssh 命令；在密码 / 密钥口令提示符出现时自动投递已保存凭据，不提前写入；登录后的 shell 提示符出现后自动 cd 到对应远端目录。
- 密码记忆：登录对话框新增「记住密码」，Windows 上凭据经 DPAPI（当前用户作用域）加密保存到 ssh-secrets.json；在系统终端手动输入 SSH 密码时也可自动捕获保存，删除配置或取消记住时清理凭据。
- 拖拽 / 粘贴上传：远程面板支持拖入或 Ctrl+V 粘贴本地文件；SSH Agent 模式写入当前远端目录，SFTP 模式通过 ssh_upload_bytes 上传，单文件上限 64MB。
- 兼容性增强：支持 ssh config 主机别名解析、密钥口令提示捕获与无末行换行输出；远端终端打开时可携带初始目录。

## 2026-12-24 · 2.5.0（版本发布）

PDF 密集链接注解页改为坐标表 + 页壳事件委托 + 单一悬浮层，面板拖拽样式收敛、大纲窗口化，消除大型 PDF 拖拽卡顿；新增一键发布脚本与发布 Skill；同版重建安装器，修复进度计数器（32 段 LED 单调进度条 + 实时百分比）。 产物实测：`DigWriter_2.5.0_x64-setup.exe` 103,262,115 B（sha256 `101495ec…0dd4b9bf`）、`DigWriter_2.5.0_x64-portable.zip` 86,865,670 B（`85945bed…c5d7971d`）、`dig-writer.exe` 92,962,304 B（`e24e3e0b…2b3c7825`）、`SHA256SUMS-v2.5.0.txt` 313 B（`4fb8782c…802c0954`）；`README.md`、`docs/reports/2026-12-24-2.5.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.5.0。

### 本版条目

- PDF 密集链接注解页（单页 3000 链接）：改为坐标表 + 页壳事件委托 + 单一悬浮层 `.pdfv-link-hover`，不再生成 6000+ 绝对定位 `<a>` DOM；普通页保持原有逐条链接与键盘行为，密集页用 Enter 激活悬停链接、Ctrl/Cmd+点击后台新标签。
- 面板拖拽样式收敛：移除 `body.sash-dragging .dock-root *` 通配过渡/指针规则，消除面板拖拽时触发全树样式重算的根因，保留 iframe 拖拽期指针拦截与圆角。
- 大纲面板窗口化：长书签文档仅渲染视口附近条目，120 书签场景拖拽保持流畅。
- 真机验证（debug 构建 + CDP，12 页 × 3000 链接/页 + 120 书签）：改前拖拽出现 12 个 63–105ms 长任务，改后 4 次拖拽 longtasks=[]，帧间隔 avg 20.9–23.6ms、p95 36–42ms；悬停浮层、真实点击跳页均正常。
- 发布流程脚本化：新增 `tools/release.ps1`、`tools/release-docs.mjs`、`tools/gitee-release.mjs`，自动完成版本号推进、版本点同步、回归、构建、Inno 安装器、便携 zip、实测 SHA256、发布说明 / CHANGELOG / README / 站点数据回填、GitHub 与 Gitee 发布及旧版收敛。
- 发布 Skill 更新：`docs/skills/techwriter-release-publish.md` 与 profile 技能同步为 Inno Setup 7 + DigWriter 一键发布流程，下次可直接调用。
- 安装器进度显示修复（2026-12-24 同版重建）：32 颗 LED 改为随真实安装进度从左到右单调点亮的水平进度条，右上角新增实时百分比；重装时自动关闭占用文件的程序（如 Xming）并在准备阶段继续显示状态与进度，修复重启管理器等待阶段卡住的问题。

## 2026-12-24 · 2.4.0（版本发布）

DigWriter 统一版本号至 **2.4.0** 并重新构建发布：功能集沿用 2.3.0 当前状态（品牌更名 DigWriter / DigCalulator、蓝色 D 徽标、Inno Setup 7 全扁平自绘安装器、32 位无数字二进制 LED 进度计数器、卸载不重装修复、PDF 选区重影修复、启动白屏优化、旧数据自动迁移），全部产物与校验值按 2.4.0 重新实测：`DigWriter_2.4.0_x64-setup.exe` 103,263,403 B（sha256 `3ac29849…4a74f220`）、`DigWriter_2.4.0_x64-portable.zip` 86,862,119 B（`dfd7bc88…124e9589`）、`dig-writer.exe` 92,957,184 B（`5ee1089e…060d9988`）、`SHA256SUMS-v2.4.0.txt` 313 B（`321ebadf…1fffe36f`）；`README.md`、`docs/reports/2026-12-24-2.4.0-发布说明.md`、`site/` 发布数据同步，GitHub / Gitee 仅保留当前 v2.4.0。

## 2026-12-24 · 2.3.0（品牌与安装体验）

全面品牌更名：**TechWriter → DigWriter**，侧栏「程序员计算器」更名 **DigCalulator**；全新蓝色渐变 D 徽标与安装器视觉；安装器改用 **Inno Setup 7 + Botva2 全皮肤自绘界面**（参考 MinecraftInstaller 皮肤方案），修复「已安装后再点安装选择卸载却继续重新安装」的问题与 PDF 选区重影。旧数据目录、工作区元数据与浏览器本地存储自动兼容迁移。

### 本版条目

- 品牌更名：`productName` / `identifier` / 包名 / 可执行文件名 / 侧栏与标题 / 代理配置与内置技能 / 远程服务 `digwriter-server` / 图标文件名（`hljs-digwriter.css`）统一改为 DigWriter；GitHub、Gitee 仓库地址保持不变
- 图标与安装素材：`tools/gen-digwriter-art.py` 重新生成 `icon.png` / `icon-source.png` / `icon.ico` / `installer-header.bmp` / `installer-sidebar.bmp`（蓝色渐变圆角底 + 白色 D + 青色波形 + 橙色光标）
- 数据兼容：首次启动自动迁移 `%LOCALAPPDATA%\TechWriter` 与 `%APPDATA%\com.techwriter.desk` 到新目录（新目录存在时不覆盖）；打开旧工作区时把 `.techwriter/` 迁为 `.digwriter/`；`localStorage` 的 `techwriter.*` 键首次读取时复制为 `digwriter.*`；Windows 单实例互斥体与窗口标题改为 DigWriter
- 程序员计算器：所有界面文案、提示与设置项更名为 **DigCalulator**，搜索与命令面板同步更新
- PDF 选区：文本层选区显式保持透明前景色（`color: transparent` / `-webkit-text-fill-color: transparent`），修复高倍缩放或中文选区下字形重影
- 安装器彻底重做（Inno Setup 7 + Botva2 皮肤，取代 NSIS 作为默认发行安装器，参考 [MinecraftInstaller](https://github.com/Iseason2000/MinecraftInstaller) 的 `Code.iss` 皮肤架构）：
  - 新脚本 `src-tauri/inno/DigWriter.iss` + `src-tauri/inno/include/Code.iss`（全流程自绘：600×400 逻辑像素无边框窗口、可拖动标题区、最小化/关闭热区、蓝色网格 + 波形品牌头图、非渐变扁平纯色 + 细描边界面、白色圆角卡片、32 位无数字二进制 LED 进度计数器）与 `include/botva2.iss`、`assets/botva2.dll` / `assets/innocallback.dll`（Botva2 皮肤库）
  - 四个界面状态：首次安装（欢迎文案、版本、安装路径、创建桌面快捷方式复选、立即安装）；已安装管理（检测 Inno 版与旧 NSIS 版，显示已安装版本、重新安装/更新与卸载 DigWriter 两张选项卡，主按钮随选择切换，卸载后安装向导直接退出不重装）；安装中（进度卡片、32 位无数字二进制 LED 进度计数器：进度百分比按二进制小数展开为 32 位逐位点亮/熄灭，0% 全灭、100% 全亮，不显示百分比数字）；完成（立即运行 DigWriter 复选、完成按钮）
  - 安装素材：`tools/gen-inno-art.py` 生成 `src-tauri/inno/assets/`（`bg_welcome/manage/installing/finish.png` 1200×800、按钮/复选框/单选框 8 态垂直切片、64 张 32 位无数字二进制 LED 进度灯精灵 `led_<0..31>_<on|off>.png`（无数字扁平灯块）），带 `tools/build-inno.ps1` 编译脚本（-Fast 快速 zip 测试版 / 默认 lzma2 正式版输出到 `dist/`）
  - 安装器视觉全面扁平化：`tools/gen-inno-art.py` 重写为纯色块 + 细描边风格（深海军蓝网格头图 + 白色圆角卡片 + 纯色扁平按钮/复选框/单选框 + LED 纯色方块），去除全部渐变、发光、投影与高光；重新生成 `src-tauri/inno/assets/` 全部素材并重建 `dist/DigWriter_2.3.0_x64-setup.exe`（103,255,376 B，`90e95b74…57e765`）
  - 32 位无数字 LED：删除百分比数字控件 `LblPercent` 与旧 8 位 `LedWeight` 位权逻辑；`LedOn/LedOff` 扩为 `array[0..31]`，`LedSpriteLeft(Idx) = ScaleX(60 + Idx * 15)`（灯块 14×22 逻辑像素）；`UpdateProgress` 将 0–100 的进度按二进制小数逐步 ×2 取整展开为 32 位（高 16 位整数部分 + 低 16 位小数部分）；`gen-inno-art.py` 生成 `led_0`–`led_31` 共 64 张无数字精灵并清理旧 `led_128/64/…` 文件；真机快速版逐帧确认 32 颗 LED 逐位点亮、无数字；正式版 103,255,376 B `90e95b74…57e765`
  - 兼容迁移：Inno 安装器自动识别旧 NSIS 安装（`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\DigWriter`）并可静默卸载后改用 Inno 接管；`[InstallDelete]` 清理旧 NSIS 残留文件；升级保留文档/设置/工作区，`tauri.conf.json` 关闭 Tauri 自带 bundle（`bundle.active=false`、`targets=[]`）
  - 修复：卸载选项执行旧 NSIS 卸载后补删 `_?=` 模式不会自删的旧卸载器；修复 Inno Pascal 脚本在 `{app}` 常量初始化前展开导致「首次安装」页与管理页卸载报错的问题（改用 `{localappdata}` 与注册表 `UninstallString`）
- 启动白屏优化：`src-tauri/src/main.rs` 创建窗口时设置 `.background_color(tauri::window::Color(24, 24, 24, 255))`，WebView2 首帧前不再白屏闪烁；`ui/js/ziro.js` 用 `reallyVisible()`（`getComputedStyle` 判定 `display` / `visibility` + 尺寸）+ `sf:dock-panel-shown` 事件 + MutationObserver 替代 `IntersectionObserver`（后者把 `visibility:hidden` 的非活动页签误判为可见，启动就会加载 ZiroEDA 的 Pixi/WASM）；`ui/js/git.js` 的 `panelVisible()` 改用 `getComputedStyle` 判定 `visibility:hidden`；实测启动探针 `gitCalls: []`、`ziroRes: 0`、首帧截图已是深色启动页
- 回归修复：`ui/index.html` 中 `panel-bg.css` 提前到 `vscode-themes.css` 之前，满足「主题样式表最后加载」的回归用例

## 2026-12-23 · 2.2.0（性能）

这一版解决三个真机反馈：**大型 PDF 放大后发糊、超大 PDF（数百页）+ 多标签 + 伸缩面板时拖动面板卡顿**。PDF 查看器在整页位图超过画布上限、细节不足时，新增 **512px 高清瓦片层**（MuPDF `region` 参数只栅格化视口附近区域，滚动停顿约 60ms 后刷新）；修复 `.pdfv-pages` 的 `contain: layout` 导致高倍横向滚动到不了页面边缘的问题；面板拖拽期间冻结 ZiroEDA iframe 尺寸并延后图谱 PixiJS 画布的 resize，实测拖拽平均帧时间从约 47ms 降到约 17ms（约 60fps），PDF 757%、18 个停靠标签下同样稳定。发行版收敛为仅保留当前 v2.2.0。

### 本版条目

- `ui/js/pdfmupdf.js`：`render()` 支持 `params.region` 局部瓦片——按页基坐标（左上原点）只栅格化一块区域，自己构造 `Matrix` / `DrawDevice` / `list.run`，输出 `pixmapToImageData` 到 tile canvas；整页渲染保持原 RGB 快路径
- `ui/js/pdfview.js`（高倍瓦片）：新增 `TILE_CSS_SIZE = 512`、`TILE_OVERSCAN = 256`、`TILE_MAX_DIM = 2048`、`TILE_MAX_AREA = 4M`、`TILE_DETAIL_DIM = 2048`、`TILE_DETAIL_AREA = 3M`、`TILE_CONCURRENCY = 2`、`TILE_SCROLL_IDLE_MS = 60`；`detailModeFor(st, scale)` 判定整页位图何时超过画布上限，`updateTiles()` 按视口 ±256px 过扫描计算瓦片网格，`pumpTileQueue()` / `startTileRender()` 并发 2 渲染并原子替换，`clearTiles()` / `scheduleTilesRefresh()` 管理与防抖；页底座在细节模式下按低分辨率渲染；scroll/zoom 后延后 60ms 刷新瓦片，拖拽忙时 `scheduleBusyRetry()` / `resumeAfterBusy()` 等空闲后再做
- `ui/css/pdfview.css`：瓦片层与页壳样式（`.pdfv-pages` 改为 `contain: style`，修复高倍横向滚动被 `contain: layout` 截断的问题）；瓦片 canvas 绝对定位，高倍下页面宽度可完整滚动
- `ui/js/ziro.js`（拖拽卡顿）：`freezeFrameSize()` / `thawFrameSize()`，监听 `sf:sash-drag-start` / `sf:sash-drag-end`，拖拽期间把 ZiroEDA iframe 固定为开始拖拽时的像素宽高并 `flex: none`，松手恢复；未激活标签里的 ZiroEDA 不再在拖拽中每帧 `resizeView` / 重建后备缓冲
- `ui/js/nodegraph.js`（拖拽卡顿）：`dragBusyNow()` 检测 `body` 的 `sash-dragging` / `dock-dragging` / `window-resizing`，`deferResizeIfBusy()` 挂 140ms 重试；拖拽期间图谱面板的 PixiJS 画布不逐帧 `resize()`（原 profiler 热点 `resizeView @ pixi.min.js` 296 samples 消失），结束后合并 resize 一次
- `ui/js/app.js:1576`：版本标签升至 `v2.2.0`
- `tools/test-pdfview.js`：回归扩展至 15 个，新增高倍瓦片网格 / 细节模式判定测试
- 版本号统一升至 2.2.0：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目）、`ui/js/app.js:1576`
- `README.md`：下载节同步到 v2.2.0，功能列表、已知边界与当前版本说明补充 v2.2.0 内容
- `docs/reports/2026-12-23-2.2.0-发布说明.md`（新增）：本版主题、交付内容、验证记录、产物清单与发布记录
- `site/releases.json` / `site/index.html` / `site/check-data.js`：只保留当前 v2.2.0 一个发行版条目，下载页与自检脚本同步
- 发行版清理：GitHub 与 Gitee 仅保留当前 v2.2.0 Release，旧 Release 与旧标签移除

### 验收口径

- `node --check ui/js/ziro.js` / `ui/js/nodegraph.js` / `ui/js/pdfview.js` / `ui/js/pdfmupdf.js` / `tools/test-pdfview.js` 全部 exit 0
- `node tools/test-pdfview.js`：PASS=15 FAIL=0；`node tools/test-resize-perf.js`：通过 17，失败 0；`node tools/test-find-replace.js`：通过 23，失败 0；`node tools/test-dock-dom.js`：PASS=30 FAIL=0；`node tools/test-dock-presets.js`：通过 7，失败 0；`node tools/test-graph-palette.js`：5/5；`node tools/test-panel-context-menus.js`：通过 21，失败 0
- `cargo check --manifest-path src-tauri/Cargo.toml`（`vcvars64.bat` + `CARGO_PROFILE_DEV_DEBUG=0`）exit 0
- 真机（debug 模式，CDP 9222，`ug576-ultrascale-gth-transceivers.pdf`）：
  - 拖分隔条：优化前平均 47.8ms（约 21fps、34/51 帧超 20ms）→ 优化后平均 16.8–16.9ms、p95 ≤18.4ms；PDF 放大到 757%（4 瓦片、2 页）与 18 个停靠标签场景下同样 ≤16.9ms；profiler 中 `resizeView @ pixi.min.js` 热点消失
  - 高倍 PDF：660% 标题采样为真实墨色（清晰不糊）；横向滚动条可拖到页面边缘；滚动到 (1300,1600) 后瓦片覆盖视口并带过扫描

## 2026-12-23 · 2.1.0（性能）

这一版重构 PDF 预览：底层由 pdf.js 切换为 **MuPDF WASM**（`ui/vendor/mupdf/`，本地离线加载），预览管线改为 **页壳虚拟化 + 双缓冲缩放 + 目标页优先渲染**。只挂载视口附近 ±1 页的页壳，千页文档的 DOM 保持极少量节点；缩放期间保留旧位图并用 CSS 拉伸，停止约 120ms 后按最终比例重建并原子替换，不白屏；跳转 / 搜索远跳只渲染目标页附近窗口，搜索命中在高倍放大下按行内字符比例横向滚入视野。518 页样例真机验证：第 1 页跳到第 400 页约 89ms，连续 5 次放大（123%→328%）每一步旧 canvas 都保留在 DOM 中，搜索定位命中并正确高亮。发行版收敛为仅保留当前 v2.1.0。

### 本版条目

- `ui/js/pdfmupdf.js`（新增）：MuPDF WASM 适配层 `SF.pdfMuPdf.open({ url | data })`，对外模拟 pdfview.js 使用到的 pdf.js 风格接口（`getPage` / `getViewport` / `render` / `getTextContent` / `getAnnotations` / `getOutline` / `getDestination`），负责坐标翻转（MuPDF 顶部原点 y 向下 → PDF 用户空间及视口坐标）、`toPixmap → putImageData` 直接渲染（不透明 DeviceRGB RGB 快路径，避免透明组边缘伪影）与链接 / 书签目标解析
- `ui/vendor/mupdf/`（新增）：mupdf 1.28.6 本地 WASM 资源（`mupdf.js`、`mupdf-wasm.js`、`mupdf-wasm.wasm`、`LICENSE`）
- `ui/js/pdfview.js`（重构）：页壳虚拟化（`computeVisibleRange` 等几何前缀缓存 + 只挂载渲染窗口内的 `.pdfv-page`）；双缓冲渲染（`startPageRender` / `commitPageRender`，缩放期间旧位图保留并 CSS 拉伸，`zoomSettling` 结束后原子替换）；`renderPage` 目标页优先队列（`RENDER_CONCURRENCY = 2`）；页位图 LRU 缓存（最多 12 页 / 36M 像素）；后台文本预取为渲染让路（`PREFETCH_WORKERS = 2`）；搜索远跳时 `ensurePageRendered` 自动挂载未挂载页；`focusMatch` 按命中字符在行内的比例横向 `scrollLeft`
- `ui/css/pdfview.css`：页壳虚拟化后的容器 / 页壳定位与双缓冲旧位图拉伸样式
- `ui/index.html`：移除 `vendor/pdfjs/pdf.min.js`，改为加载 `js/pdfmupdf.js`
- `tools/test-pdfview.js`：回归扩展至 13 个，涵盖页壳虚拟化、双缓冲缩放、远跳缓存、搜索远跳挂载与高倍搜索横向定位等
- 版本号统一升至 2.1.0：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576`
- `README.md`：下载节同步到 v2.1.0，功能列表、已知边界与当前版本说明补充 MuPDF WASM 重构
- `docs/reports/2026-12-23-2.1.0-发布说明.md`（新增）：本版主题、交付内容、验证记录、产物清单与发布记录
- `site/releases.json` / `site/index.html` / `site/check-data.js`：只保留当前 v2.1.0 一个发行版条目，下载页与自检脚本同步
- 发行版清理：GitHub 与 Gitee 仅保留当前 v2.1.0 Release，旧 Release 与旧标签移除

### 验收口径

- `node --check ui/js/pdfmupdf.js` / `ui/js/pdfview.js` / `tools/test-pdfview.js` 全部 exit 0
- `node tools/test-pdfview.js`：PASS=13 FAIL=0；`node tools/test-resize-perf.js`：通过 17，失败 0；`node tools/test-find-replace.js`：通过 23，失败 0；`node tools/test-dock-dom.js`：PASS=30 FAIL=0；`node tools/test-dock-presets.js`：通过 7，失败 0；`node tools/test-pdfoutline.js`：13 项全部通过
- `cargo check --manifest-path src-tauri/Cargo.toml`（`CARGO_PROFILE_DEV_DEBUG=0`）exit 0
- 真机（debug 模式，CDP 9222）：518 页样例跳转第 400 页约 89ms 且只挂载 3 页；连续 5 次缩放到 328% 全程旧 canvas 保留、停止后重建清晰位图；搜索 `DRP Address` 命中自动定位并横向滚入视野

## 2026-12-23 · 2.0.0（里程碑）

这一版把 PDF 浏览体验升级到 2.0，并把 1.x 发行版收敛为只保留 v1.47.0 一个长期可用版本。在 v1.47.0 的无限缩放、跳转回撤、缩放流畅度基础上：**巨型 PDF 面板伸缩/窗口拉伸不再逐帧重排**（页壳宽高改为 `--pdfv-scale` 变量，可视页二分定位 + 渲染窗口，resize 延后到拖拽结束约 120ms 后只按最终尺寸重排一次）；**修复打开 PDF 时拖动面板黑屏**（面板拖入/拖出编辑区组时同步编辑区标题条，不再因标题条被隐藏而只剩终端黑底无法切回）；**修复切换布局预设后 Markdown 编辑区与 PDF 叠挤**（`attach()` 不再无条件取消编辑区 `#workspace` 的 hidden，保留 PDF / 图片媒体态）。仅改 `ui/js/pdfview.js`、`ui/css/pdfview.css`、`ui/js/dock.js`、`ui/js/app.js`、`tools/test-pdfview.js`、`tools/test-dock-dom.js`、版本与文档，不新增 Tauri 命令、不新增依赖。

### 本版条目

- `ui/js/pdfview.js`（巨型 PDF 伸缩）：页壳基础尺寸存为 `--pdfv-base-w` / `--pdfv-base-h`（px），`layoutPages()` 仅更新 `--pdfv-scale` 变量；`setActivePages()` 用二分定位可视页，`markPagesStale()` 只处理活动页；`onResize()` / `isResizeBusy()` 在面板拖拽、窗口拉伸期间延后 fit，`sf:sash-drag-end` / window resize 结束约 120ms 后只重排一次；`renderNearby()` 清理离屏过期位图
- `ui/css/pdfview.css`：`.pdfv-pages` 增加 `--pdfv-scale: 1`，`.pdfv-page` 宽高改为 `calc(var(--pdfv-base-w) * var(--pdfv-scale))` / `calc(var(--pdfv-base-h) * var(--pdfv-scale))`
- `ui/js/dock.js`（黑屏 / 叠挤）：`attach()` 跳过编辑区 `#workspace` 的 `classList.remove('hidden')`；`onLayoutChange()` 在非构建/拖动时调用 `syncEditorHeader()`，`endDrag()` 结束后同步；运行 `applyPreset('coding')` 后 PDF 仍独占编辑区，终端拖入编辑区组后标签条出现，拖出后仅剩编辑区时标题条自动隐藏
- `ui/js/app.js:1576`：版本标签升至 `v2.0.0`
- `tools/test-pdfview.js`：新增巨型 PDF 页壳变量化 / 活动页 / resize 延后回归（共 9 个用例）
- `tools/test-dock-dom.js`：新增 2 个回归——`applyPreset` / 重建布局不抹掉编辑区媒体态（`#workspace` 保持 hidden）、面板拖入/拖出编辑区组后标签条同步（共 30 个用例）
- 版本号统一升至 2.0.0：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576`
- `README.md`：功能列表、下载节（v2.0.0）、已知边界与当前版本说明同步到 2.0.0；注明 1.x 仅保留 v1.47.0；保留既有章节编号与锚点
- `docs/reports/2026-12-23-2.0.0-发布说明.md`（新增）：本版主题、交付内容、验证记录、兼容性与已知限制、产物清单与发布记录
- `site/releases.json` / `site/index.html` / `site/check-data.js`：只保留 2.0.0 与 1.47.0 两个发行版条目，下载页显示最新 2.0.0 与唯一 1.x 长期版本 v1.47.0，校验脚本改为按「最新版本 + 唯一 1.x 历史条目」校验
- 发行版清理：GitHub 上 1.x Release 仅保留 v1.47.0（v1.36.0–v1.46.0 共 17 个旧 Release 已删除），Gitee 上 1.x Release 仅保留 v1.47.0（v1.40.0–v1.46.0 共 11 个旧 Release 已删除并释放附件配额）

### 验收口径

- `node tools/test-pdfview.js`：PASS=9 FAIL=0；`node tools/test-dock-dom.js`：SUITES=1 PASS=30 FAIL=0；`node tools/test-dock-presets.js`：通过 7 失败 0；`node tools/test-resize-perf.js`：通过 17 失败 0
- `node --check`（pdfview.js / dock.js / app.js / test-pdfview.js / test-dock-dom.js）全部 exit 0；`cargo check --manifest-path src-tauri/Cargo.toml`（`CARGO_PROFILE_DEV_DEBUG=0`）exit 0
- 真机（debug 模式 + CDP 9222）：终端标签拖入编辑区组后标签条出现、点击编辑区可回到 PDF（不再黑屏）；终端拖出后标题条隐藏；`applyPreset('coding')` 后 `#workspace` 保持 hidden、PDF 正常铺满；巨型 PDF 518 页滚动与缩放正常
- 未执行：全量 `tools/test-*.js` 与全量 `cargo test` 沿用前版状态

## 2026-12-23 · 1.47.0（功能）

这一版重做 PDF 预览的浏览体验：**跳转回撤**（工具栏 ↶ / `Alt+←`，最多 100 步历史，页内链接、搜索定位、页码跳转、大纲定位等跳转前自动记录视图）与**自由缩放**（范围由 25%–400% 放宽到 0.1%–100000%，Ctrl+滚轮以鼠标位置为锚点），并把缩放交互从「每格滚轮重建整页位图」改为「位图拉伸预览 + 停止缩放约 120ms 后按最终比例重建」，同时限制 canvas 单边 4096、面积 12M 像素并释放离屏页面位图，避免高倍缩放卡顿与显存累积。仅改 `ui/js/pdfview.js`、`ui/css/pdfview.css` 与 `tools/test-pdfview.js`，不新增 Tauri 命令、不新增依赖。

### 本版条目

- `ui/js/pdfview.js`（跳转回撤）：`HISTORY_LIMIT = 100`；state 新增 `history`；`pushHistory(origin)` 记录跳转前的 `{ page, scrollTop, scrollLeft, scale }` 快照（去重、超限裁掉最旧）；`goBack()` 弹栈并恢复页面与滚动位置，缩放不同时同步 `applyScale`；实例导出 `goBack` / `canGoBack` / `getHistoryDepth`；工具栏新增 ↶ 回撤按钮（无历史时 `disabled`）与 `Alt+←` 快捷键；页内链接、搜索定位、页码跳转、大纲定位前均记录历史
- `ui/js/pdfview.js`（自由缩放）：`MIN_SCALE = 0.001`、`MAX_SCALE = 1000`（0.1%–100000%）；Ctrl / Meta+滚轮按 `1.15^(-delta/100)` 步进并保持鼠标锚点；`applyScale` 按 6 位小数取整；缩放标签高精度格式化
- `ui/js/pdfview.js`（流畅度）：`MAX_CANVAS_DIM = 4096`、`MAX_CANVAS_AREA = 12 * 1024 * 1024`，渲染时限制 canvas 像素比；缩放进行中 `zoomSettling = true` 保留旧位图并拉伸，`markPagesStale()` 标记过期，`schedulePageRefresh()` 在停止缩放约 120ms 后统一重建位图；`clearPageVisual()` 清理旧位图；离屏过久的过期页面直接释放位图；`destroy()` 清理 `refreshTimer`
- `ui/css/pdfview.css`：新增 `.pdfv-back` 按钮样式
- `tools/test-pdfview.js`：回归由 4 个扩展到 8 个（跳转回撤与 100 步历史栈、超 400% 缩放与重建上限、缩放期间不重绘、停止后重建位图等）
- 版本号统一升至 1.47.0：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576`
- `README.md`：下载节同步到 v1.47.0，功能列表、已知边界与当前版本说明补充 PDF 无限缩放与跳转回撤
- `docs/reports/2026-12-23-1.47.0-发布说明.md`（新增）：本版主题、交付内容、验证记录、兼容性与已知限制、产物清单与发布记录

### 验收口径

- `node tools/test-pdfview.js`：PASS=8 FAIL=0；核心三套回归 `test-find-replace` 23/0、`test-health-report` 22/0、`test-hdl-panel` 63/0。
- `node --check ui/js/pdfview.js`、`node --check ui/js/app.js` exit 0；`cargo check --manifest-path src-tauri/Cargo.toml`（`CARGO_PROFILE_DEV_DEBUG=0`）exit 0。
- 未执行：真机 e2e、全量 `tools/test-*.js` 与全量 `cargo test` 沿用前版状态。

## 2026-12-23 · 1.46.0（功能）

这一版把「验证记录」从一次性文本升级为可被机器消费的结构化记录，并补上两条面向 FPGA / 数字电路文档一致性的出口：**验证记录结构化**（终端右键「插入验证记录（带元数据）」可填写退出码 / 工具 / 工具版本 / 耗时，在既有 heading + `text` 围栏之后追加 10 键 `sf-validation/1` 元数据围栏，`parseValidationRecords` 兼容旧式纯 `text` 记录并按 `exitCode` 重算状态）；**只读文档结构 JSON**（编辑菜单「复制文档结构 JSON」/ `SF.doc.structure()`，`sf-doc-structure/1`，输出标题层级、代码块、验证记录与图片行号，纯函数不写盘）；**术语 / 信号名一致性体检**（本机设置 `sf-desk-term-rules` 维护禁用词 / 忽略词 / 术语大小写规则，文档体检在有规则且命中时追加第 9 组 `consistency`，无规则 / 无命中仍为 6 组）；后端在交付 HTML 同目录的 `.manifest.json` 追加 `validation` 摘要（`records` / `passed` / `failed` / `unverified` / `latest`，无记录时整段省略），既有 manifest 键与原值口径不变，不新增 Tauri 命令、不新增依赖。

### 本版条目

- `ui/js/terminal.js`（D.1-A 验证记录结构化）：`validationRecordBlock(lines, label, date, meta)`（经 `SF.terminal.buildValidationRecord` 导出）在既有 `### YYYY-MM-DD HH:MM · 标签` + `text` 围栏之后追加 1 行 `sf-validation` 元数据围栏，JSON 单行、10 键按序 `schema, timestamp, label, shell, lines, tool, toolVersion, exitCode, durationMs, status`，3 参调用也写入全 null + `unverified`；`exitCode` 仅保留整数（字符串 / 小数 / NaN → `null`），`durationMs` 仅保留有限且 ≥0 的数（允许小数），`tool` / `toolVersion` trim、空串 → `null`、超 80 字符截断；`status` 一律由 `exitCode` 派生（`0` → `passed`、非 0 整数 → `failed`、`null` → `unverified`）；终端右键菜单幂等追加第二项「插入验证记录（带元数据）」（`data-action="validation-record-meta"`，既有 `validation-record` 行为不变），弹 4 输入对话框（退出码 / 工具 / 工具版本 / 耗时 ms），取消不注入；无终端 toast「请先打开终端」、无线输出 toast 且不注入；仍经 `SF.appActions.insertValidationRecord(block)` 一次操作一条撤销
- `ui/js/markdown.js`（D.1-A 解析器）：新增纯函数 `parseValidationRecords(source)`（不访问 DOM / localStorage、不写文件、不改输入、不抛）：仅识别顶层 `sf-validation` 围栏内首个非空行的合法 JSON（错 schema / 坏 JSON / 空围栏忽略），`status` 由 `exitCode` 重算（不采信 JSON 内 `status`）；旧式「`### 时间 · 标签` + `text` 围栏」识别为 `schema:'legacy'`、`status:'unverified'`、`metaLine:0`；标题关联向上找最近 `### <YYYY-MM-DD HH:MM> · <标签>` 且不越过 `#` / `##` 标题；`SF.validation.parse` 与 `SF.markdown.parseValidationRecords` 同源（见 `ui/js/app.js:10463-10465`）
- `ui/js/markdown.js`（D.1-B 只读文档结构）：新增纯函数 `documentStructure(source, options)`（`schema:'sf-doc-structure/1'`、`schemaVersion:1`，顶层 10 键 `schema, schemaVersion, generatedAt, file, title, stats, headings, codeBlocks, records, images`）；`stats` 6 键（`lines` / `chars` 按 Unicode 标量 / `headings` / `codeBlocks` / `records` / `images`）；`headings` 只计围栏外 ATX 标题，`codeBlocks` 记录 `lang` / `fence` / `line` / `endLine` / `closed`（`sf-validation` 围栏也计入），`records` 直接复用 `parseValidationRecords`，`images` 只计围栏外行内图片；O(n) 单次行扫描，每次返回新对象，空源码返回合法空结构
- `ui/js/markdown.js`（D.1-C 术语 / 信号名一致性）：新增 `HEALTH_CONSISTENCY_GROUP`（`{key:'consistency', title:'术语/信号名一致性', note:'规则存 SF.settings 的 sf-desk-term-rules（只建议，不自动改）'}`）、`normalizeTermRules`、`isValidTermRules`、`healthConsistencyIssues(lines, flags, terms, rules)`；`flagWords` 条目按第一个冒号（兼容全角）拆 `from` / `to`（`from` 含 ASCII 字母数字时加词边界，支持 `ignoreCase`）；术语大小写只对 `en` / `name` 匹配 `/^[A-Za-z][A-Za-z0-9_-]*$/` 且长度 ≥ 2 的术语忽略大小写找同形词；`ignoreWords` 精确跳过、`ignoreRegExpList` 覆盖区间跳过（坏正则忽略该条）；跳过围栏内行与行内代码，按行去重，单组上限 200 条；`healthReportGroups` 仅在传入 `consistencyRules` 且有命中时追加第 9 组 `consistency`，无规则 / 无命中时仍为 6 组
- `ui/js/app.js`（接线与门面）：新增 `SF.doc = { schema:'sf-doc-structure/1', structure: docStructureOf, copyStructure: copyDocStructure }`、`SF.termRules = { get, set, edit }`、`SF.validation = { parse }`；`collectHealthReport` 传入 `consistencyRules: termConsistencyRules()`；`termConsistencyRules()` 读 `SF.settings.get('sf-desk-term-rules','')` 并规范化，`setTermConsistencyRules` 校验后写入规范对象 JSON 串并返回 `true`，非法 → toast + 返回 `false` 且不写；`openTermRulesEditor` 打开含当前规则 JSON 的 textarea 模态（确认保存、取消不改，保存后 toast「已保存术语/信号名规则（重新打开文档体检生效）」）；`copyDocStructure` 无文档时 toast「请先打开一份 Markdown 文档」并返回 `null`，有文档时复制 `JSON.stringify(structure(), null, 2)`（`copyText(json, '已复制文档结构 JSON')`）；`appVersionLabel`（`app.js:1576`）升至 `v1.46.0`
- `ui/js/menubar.js`：编辑菜单新增「复制文档结构 JSON」（id `doc-structure-copy`）与「术语/信号名规则…」（id `term-rules-edit`），命令面板镜像 `MENUS` 自动可检索
- `ui/css/app.css`：追加 `.validation-meta-*`（`:3463` 起）与 `.term-rules-*`（`:3482` 起）规则；既有规则未改
- `src-tauri/src/main.rs`（D.2-R 交付 manifest 验证记录摘要）：新增 `VALIDATION_SCHEMA = "sf-validation/1"`、`#[derive(Serialize)] struct ValidationSummary { records, passed, failed, unverified, latest: Option<String> }`、`record_validation_fence`、`scan_validation_summary`、`fence_marker`；`DeliveryManifest` 在 `source_stats` 之后追加 `#[serde(skip_serializing_if = "Option::is_none")] validation: Option<ValidationSummary>`；`export_manifest_json` 复用同一 `source_text` 计算 `sourceStats` 与 `validation`（不二次读盘、不改函数签名、不改 `scan_source_stats` / `read_manifest_source`）；只统计顶层 `sf-validation` 围栏的有效记录，`exitCode` 为 JSON 整数时按值归类（`0` → `passed`、其余整数 → `failed`、缺失 / `null` / 非整数 → `unverified`），`latest` 取最大非空 `timestamp`（无则 `null`），`records == 0` 时整段省略；新增 5 个定向测试（`main.rs:3126/3176/3215/3261/3311`）；既有 manifest 键与原值口径不变，不新增 Tauri 命令（`#[tauri::command]` 计数 34）、无新依赖
- 版本号统一升至 1.46.0：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576` 四处同步（`Cargo.lock` 与 `ui/js/app.js` 两处按 pm 裁决 **R-1.46.0-003** 版本收口授权，仅版本行改动，见规格 §G.9:578）
- `README.md`：新增「验证记录、文档结构 JSON 与术语一致性（v1.46.0）」章节与 1 张 Mermaid 图（验证记录 / 文档结构 / 体检数据流），同步 v1.46.0 功能说明、终端插入说明、工作流第 7 条、已知边界、下载节与当前版本说明；既有章节与锚点保留
- `docs/reports/2026-12-23-1.46.0-发布说明.md`（新增，未构建产物写「待构建」+ 复现命令）：本版主题、交付内容、验证记录、兼容性与已知限制、产物清单占位（由 t7 构建与发布阶段实测回填）

### 验收口径

- qa 独立验收 verdict=pass：规格判据 26 条（V-1~V-7 验证记录结构化、S-1~S-7 只读文档结构 JSON、Q-1~Q-7 术语 / 信号名一致性、R-1~R-5 交付 manifest 验证记录摘要）全部实跑通过；阻断缺陷 0、返工单 0（详见 `docs/reports/2026-12-23-1.46.0-测试报告.md`）。
- 独立验收 jsdom case 34 个（qa-a 17/17 + qa-b 17/17）；历史 case 重跑：1.44.0 三组 26/0、27/0、20/0；1.45.0 判据脚本原样 272/4（4 项为基线漂移），调整期望副本 276/0。
- 核心三套回归：`test-find-replace` 23/0、`test-health-report` 22/0（无规则 / 无命中仍 6 组）、`test-hdl-panel` 63/0；扩展回归 `test-hdl-preprocess` 15/0、`test-hdl-pipeline` 17/0、`test-dock-dom` PASS=28 FAIL=0、`test-panel-bg` PASS=9 FAIL=0、`test-panel-context-menus` 21/0、`test-ui-chrome` errors=0、`test-markdown-ext` 38/0、`test-settings-panel` 7/0、`test-terminal-layout` PASS=21 FAIL=0、`test-ui-polish` errors=0、`test-render-perf` 36/0、`test-dock-presets` 7/0；全量 64 套 `tools/test-*.js` 中 63 通过，唯一失败为既有非门槛 `test-vscode-themes.js`（OBS-1，`ui/index.html` 零 diff）。
- 后端：`cargo check --manifest-path src-tauri/Cargo.toml`（`CARGO_PROFILE_DEV_DEBUG=0`）exit 0（22.21s）；`validation_summary` 5 passed、`export_manifest` 2 passed、`manifest_source_stats` 1 passed、`manifest_omits` 1 passed、`git_head_info` 3 passed，均 0 failed。
- 范围：`#[tauri::command]` 计数 34 不变、`ui/index.html` 零 diff、`ui/js` 文件数不变、无新增依赖、新增持久化仅 `SF.settings` 子键 `sf-desk-term-rules`；已备案差异 R-1.46.0-001（非法 UTF-8 时 `source.sha256` 仍按原始字节计算）、R-1.46.0-002（手写 JSON `2.0` 前后端整数判定差异，正常写入路径不产生）。
- 尚未执行（移交 t7 构建发布阶段）：release 构建、NSIS 安装版打包、便携版打包、SHA256 与体积实测、真机 e2e、tag 与 GitHub / Gitee Release、下载页更新。

## 2026-12-22 · 1.45.2（修复）

这一版修复 PDF 预览的两个交互问题：**Ctrl+滚轮无法缩放**、**页内跳转标签点击无反应**。`ui/js/pdfview.js` 现在在 `wheel`（`ctrlKey` / `metaKey`，`passive:false`）上以鼠标位置为锚点缩放并保持阅读位置（`applyScale(nextScale, anchor)`），同时渲染 PDF 链接注解层（`buildLinkLayer`）：页内目标（数组 / 命名目标 / `XYZ` / `FitH` / `FitR` / `Fit`，也接受显式目标动作）滚动到目标页对应位置，外部链接经 `onOpenUrl` 交给系统浏览器；`ui/css/pdfview.css` 增加透明链接覆盖框；`ui/js/app.js` 的 PDF 查看器创建处补 `onOpenUrl: openExternalUrl`。另把 1.45.1 悬浮 HUD 的 `z-index:92` 调整为 `89`，避免与既有布局审计断言冲突（`test-ui-chrome` 回归）。

### 本版条目

- `ui/js/pdfview.js`：新增 `goToDestination()` 并导出到实例；`resolveDestination()`（字符串走 `doc.getDestination`、数组原样）、`destinationPageIndex()`（数字为 0 基索引，对象走 `doc.getPageIndex`）、`destinationScrollOffset()`（`XYZ` / `FitH` / `FitBH` / `FitR` / `Fit` / `FitB`，兼容 `{name}` 对象与旧坐标数组，经 `viewport.convertToViewportPoint` 换算）；`buildLinkLayer()` 遍历 `page.getAnnotations({intent:'display'})` 的 `Link` 注解（`subtype` 或 `annotationType===2`），`rect` 经 `convertToViewportRectangle` 定位透明 `<a class="pdfv-link">`，点击 / Enter / 空格触发；外链只接受 `http(s)://` 与 `mailto:`（忽略 `unsafeUrl`），优先 `opts.onOpenUrl`，否则 `window.open(_, '_blank', 'noopener')`；`onWheel()` 处理 Ctrl/Meta+滚轮（deltaMode 归一、`preventDefault` + `stopPropagation`、`fitMode=false`、锚点缩放）；`applyScale(nextScale, anchor)` 缩放取 3 位小数并保持锚点；`invalidateRenders()` 与 `destroy()` 清理链接层与监听
- `ui/css/pdfview.css`：新增 `.pdf-viewer .pdfv-links`（`position:absolute; inset:0; z-index:3; pointer-events:none`）、`.pdf-viewer .pdfv-link`（`pointer-events:auto`、透明、hover / focus-visible 用 accent 高亮）
- `ui/js/app.js`：PDF 查看器创建处传入 `onOpenUrl: openExternalUrl`（`app.js:3169-3174`），版本标签 `appVersionLabel` 升至 `v1.45.2`
- `tools/test-pdfview.js`（新增）：jsdom 26 + 假 `pdfjsLib`，4 个用例（静态接线、页内/外链跳转、Ctrl+滚轮缩放锚点与上下限、`destroy` 解绑）；`PASS=4 FAIL=0`
- `ui/css/app.css`：`.perf-hud.perf-hud-floating` 的 `z-index` 由 `92` 改为 `89`（其余不变）
- 版本号统一升至 1.45.2：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576`
- `README.md`：下载节与当前版本说明同步到 v1.45.2，功能列表与已知边界补充 PDF 缩放 / 链接说明
- `docs/reports/2026-12-22-1.45.2-发布说明.md`（新增）：修复说明、验证记录、产物清单与发布记录

### 验收口径

- `node tools/test-pdfview.js`：PASS=4 FAIL=0；`test-pdfoutline`、`test-find-replace`、`test-outline-fold` 均 exit 0；全量 64 个 `tools/test-*.js` 中 63 通过，唯一失败为既有非门槛 `test-vscode-themes.js`（OBS-1，`ui/index.html` 零 diff）；`test-ui-chrome` 在 HUD `z-index` 调整后通过。
- 实机（release 构建）：打开 PDF 后 Ctrl+滚轮缩放 236% → 271%，滚动位置保持锚点；第 1 页 `XYZ` 链接 → 第 2 页（scrollTop 2437 / scrollLeft 96）、字符串命名目标 → 第 2 页同位置、`FitH` 链接（top=600）→ 第 2 页 scrollTop 2708；外链经系统浏览器打开。
- 未执行：全量 `cargo test`；debug 构建（`cl.exe D8050` 环境问题）；真机 30 分钟 HUD 会话等三级证据沿用前版状态。

## 2026-12-21 · 1.45.1（修复）

这一版修复 1.45.0 性能 HUD 在真实应用里看不到的问题：v1.29.3 起停靠布局恒开（`body.dock-mode`），主容器 `#main` 被 `display:none!important` 隐藏，而 HUD 一直挂在 `#main` 内的 `.doc-foot .foot-right`。现在停靠态下 HUD 改挂到 `body` 并固定悬浮在窗口右下角，只改挂载位置与显示样式；非停靠态与 jsdom 用例的挂载点保持原样，HUD 的数据与 `SF.perfHud` 接口不变。

### 本版条目

- `ui/js/app.js`：新增 `perfHudHost()` / `syncPerfHudHost()`；`mountPerfHud()` 在 `body.dock-mode` 时挂到 `document.body` 并加 `perf-hud-floating`，挂载后用 `MutationObserver` 监听 `body` 的 `class` 属性同步挂载点；`unmountPerfHud()` 断开观察器；设置项文案改为「显示性能 HUD（窗口右下角悬浮）」
- `ui/css/app.css`：新增 `.perf-hud.perf-hud-floating`（`position:fixed; right:18px; bottom:14px; z-index:92; …`）与 `@media print` 隐藏规则
- 版本号统一升至 1.45.1：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.lock`（`tech-writer` 条目）、`ui/js/app.js`（`appVersionLabel`）
- `README.md`：下载节与当前版本说明同步到 v1.45.1
- `docs/reports/2026-12-21-1.45.1-发布说明.md`（新增）：修复说明、验证记录、产物清单与发布记录

### 验收口径

- 真机：重建后的 release 版启动并恢复文档，最大化窗口后右下角可见 HUD「● 60.0 fps 长帧 0 · 首因 — 基线」；未最大化且窗口底边超出屏幕时，固定悬浮的 HUD 随窗口落到任务栏后方（环境限制，不是隐藏 bug）。
- 回归：`node --check ui/js/app.js` 通过；`test-find-replace` 23/0、`test-health-report` 22/0、`test-hdl-panel` 63/0、`test-dock-dom` 28/0、`test-dock-presets` 7/0、`test-dock-cards` 12/0、`test-render-perf` 36/0。
- 未执行：全量 `cargo test`、全量 63 个 `tools/test-*.js`、真机 30 分钟 HUD 会话（与前版记录一致，非本轮改动）。

## 2026-12-20 · 1.45.0（功能 + 修复）

这一版把 1.44.0 挂账的三个可见入口继续做深，并修掉一处交付清单丢提交号的问题：**性能 HUD 2.0** 把 7 个渲染调度任务的耗时归因到长帧，HUD 增显首因并新增「基线」按钮复制整 app 会话基线 JSON（`sf-perf-session/1`）；**命令面板 2.0** 支持固定 / 最近 / 别名（存于本机设置 `sf-desk-settings`）并接入本地插件贡献的命令，新增 `SF.cmdPalette.run(id)` 统一调用口；**能力清单 2.0** 新增本地插件注册表 `SF.plugins`（校验 / 规范化 / 启停持久化 / 命令贡献 / 复制清单 JSON）与设置页插件分区，既有 17 个面板行与能力审计不回归；后端修复 linked worktree 下 `.manifest.json` 的 `git.commit` 丢失（按 worktree gitdir 的 `commondir` 从 common dir 读取 HEAD 引用，未命中时回退原路径）。

### 本版条目

- `ui/js/app.js`（性能 HUD 2.0，D.1-A）：HUD 块新增 `noteTask(task, ms)`、`tasks()`、`session()`、`reset()`、`copySession()` 并挂到 `SF.perfHud`（既有 8 键全保留）；7 处渲染调度（`preview` / `outline` / `count` / `sections` / `termMarks` / `listmap` / `codeHighlight`）经 `perfDebounce` / `perfIdleDebounce` 量取 `fn` 耗时并记入内存聚合；`dt > 50ms` 的长帧取当帧最慢任务计入 `longTop`（按 `count` / `worstMs` 排序、最多 3 条），无任务归因时 `unattributed += 1`；HUD 新增 `.perf-top`（`· 首因 preview 70ms` / 空态 `· 首因 —`，带 `data-task` / `data-ms`）与 `.perf-session-btn`「基线」按钮；开销边界：标签上限 32、单帧缓冲 64 条、采样 240 帧，不新增 `requestAnimationFrame` / `setInterval` 调用点，不写 `localStorage`
- `ui/js/menubar.js`（命令面板 2.0，D.1-B）：`SF.cmdPalette` 在既有 7 键上新增 `run(id)`、`pin(id, on)`、`pins()`、`recent()`、`alias(id, text)`、`aliasOf(id)`；固定（上限 12）/ 最近（上限 8）/ 别名（trim 后 ≤40 字符）经 `SF.settings` 持久化到 `sf-desk-cmd-pins` / `sf-desk-cmd-recent` / `sf-desk-cmd-aliases`（`SF.settings` 缺失时内存降级）；空查询排序「固定 → 最近 → 其余」，非空查询保持 `commandList()` 原顺序并按别名字串子序列匹配；行改为 `div.cp-item[role="option"]`，新增 `.cp-pin`（★/☆、`aria-pressed`）、`.cp-alias-btn` 与行内 `input.cp-alias-input`（Enter / blur 提交、Esc 取消），`Ctrl+Enter` 固定当前行；`commandList()` 追加 `SF.plugins.commands()` 的插件命令（`plugin.<pluginId>.<cmdId>`、`group:'插件'`，无 `SF.plugins` 或抛错时跳过）
- `ui/js/dock.js`（能力清单 2.0 + 本地插件注册表，D.1-C）：新增 `window.SF.plugins`（`API_VERSION='1'`、`register` / `list` / `setEnabled` / `commands` / `manifest`）；`register` 对 id（`/^[a-z][a-z0-9._-]{2,47}$/`，重复 id 返回 `null`）、title、version、apiVersion、desc、group、cost、deps、params、contributes 校验并归一化，失败返回 `null` 且不部分注册；`list()` 返回不含 `run` 的副本并按 id 升序；`setEnabled` 持久化到 `sf-desk-plugins` 并派发 `sf:plugins-changed`；`manifest()` 输出 `{schema:'sf-plugins/1',apiVersion:'1',count,enabled,plugins}`；只做本地注册，不做插件市场 / 远程安装
- `ui/js/app.js`（能力清单 2.0，D.1-C）：`renderAbilitySection()` 末追加 `renderPluginBlock()` 插件分区（`.plugin-block` / `.plugin-summary` / `.plugin-copy` / `.plugin-row` / `.plugin-empty`，行内 `.plugin-enabled` 复选框、`.plugin-title`、`.plugin-meta`、`.plugin-desc`、`.plugin-contrib`），监听 `sf:plugins-changed` 重渲染；插件行用 `.plugin-row`，既有 `.ability-row` 保持 17；`SF.ability` 导出口径不变
- `ui/css/app.css`：追加性能 HUD（`.perf-hud .perf-top` / `.perf-hud .perf-session-btn`，:3336 起）、插件分区（`.plugin-*`，:3352 起）与命令面板（`.cp-pin` / `.cp-alias` / `.cp-alias-btn` / `.cp-alias-input`，:3388 起）规则；删除行 0，既有 `.perf-hud` / `.ability-row` / `.cmd-palette` 规则未改
- `src-tauri/src/main.rs`（linked worktree Git 提交解析，D.2-R）：新增私有 helper `git_common_dir(git_dir: &Path) -> Option<PathBuf>`（读 gitdir 下 `commondir`，相对路径按 gitdir 解析）；`git_head_info` 先按 common dir 读 HEAD 引用（松散引用 / `packed-refs`），未命中再回退从 worktree gitdir 读；新增 3 个单测（linked worktree 解析、无 commondir 回退、`export_manifest_reads_git_commit_from_linked_worktree` 端到端）；不新增 Tauri 命令、不新增依赖、manifest JSON 字段不变
- 版本号统一升至 1.45.0：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.lock`（`tech-writer` 条目）、`ui/js/app.js`（`appVersionLabel`）四处同步（`Cargo.lock` 与 `ui/js/app.js` 两处按 pm 裁决 R-1.45.0-002 版本收口授权，仅版本行改动）
- `README.md`：新增「性能归因、命令面板 2.0 与本地插件（v1.45.0）」章节与 1 张 Mermaid 图（长帧归因与会话基线数据流），同步 v1.45.0 功能说明、快捷键与下载链接，既有章节与锚点保留
- `docs/reports/2026-12-20-1.45.0-发布说明.md`（新增，未构建产物写「待构建」+ 复现命令）：本版主题、交付内容、验证记录、兼容性与已知限制、产物清单、发布记录（由构建与发布阶段回填）

### 验收口径

- 判据 26 条全过：A-1~A-7（性能 HUD 2.0）、B-1~B-7（命令面板 2.0，B-4 按 R-1.45.0-001 勘误序列）、C-1~C-7（能力清单 2.0 + 本地插件注册表，C-7 为 B+C 跨包联调）、R-1~R-5（linked worktree Git 提交解析）。
- 三套核心回归：`test-find-replace` 23/0、`test-health-report` 22/0、`test-hdl-panel` 63/0；扩展回归 `test-hdl-preprocess` 15/0、`test-hdl-pipeline` 17/0、`test-dock-dom` PASS=28 FAIL=0、`test-panel-bg` PASS=9 FAIL=0、`test-panel-context-menus` 21/0、`test-ui-polish` errors=0。
- jsdom 独立验收：A 91/0、B 97/0、C 88/0（共 276/0）；历史 1.44.0 case 重跑 26/0、27/0、20/0；`cargo check` exit 0，`git_head_info` 定向 3 passed / 0 failed，R-1 / R-3 / R-5 定向各 1 passed / 0 failed。
- 全量 63 个 `tools/test-*.js`：62 个 exit 0；`test-vscode-themes.js` ⑥.1 既有样式表顺序断言失败（OBS-1，非门槛、与本轮改动无关）。

## 2026-12-17 · 1.44.0（功能 + 修复）

这一版把断点从「缺面板」推进到「跨文档、跨模块串接」：新增**工作区全文检索**，`Ctrl+Shift+F` 即可在整棵工作区里按分词 / 正则 / 符号名三档匹配搜索文本源码，结果按文件分组列出，点击条目直接打开文档并定位到对应行；**文档体检 2.0** 给每个问题组加上「每批 50 条 + 显示更多」，并把体检结果导出为 JSON / CSV（全量，不受分页影响），窄窗口下长条目自动折行；HDL View 综合遇到 SystemVerilog `package` 时不再只抛一条与原因无关的语法错，而是指出工作区里定义了 `package` 的文件与 1 基行号，并提示从 HDL 工程移出后重试。另同步校准了两处 Rust 文档统计基线测试（`chars` 按仓库文档复算为 25796），1.43.0 遗留的两项基线测试失败随之关闭。

### 本版条目

- `ui/js/find.js`（新增，约 470 行）：工作区全文检索浮层 `SF.workspaceSearch`（`#ws-search`）——`Ctrl+Shift+F` 打开（焦点在终端时让位给终端内查找，与文档内查找条互斥），输入停 200ms 自动检索 / Enter 立即检索，Esc 关闭；三档匹配：分词（空格分词，文件需含全部词、行内含任一命中词，大小写不敏感）、正则（逐行）、符号名（标识符边界整词）；只扫 32 种文本扩展名；上限每文件 20 条 / 总计 200 条 / 最多扫描 1000 个文件，超出截断；结果按文件分组（`<details>`），条目点击经 `SF.appActions.openDocAtLine()` 打开并跳行；读失败文件计数并提示
- `ui/js/app.js`：新增 `SF.appActions.openDocAtLine()`（打开文件并跳到对应行，0 基行号）；体检弹窗按钮依次为「复制清单 / 复制 JSON / 复制 CSV / 关闭」；每组首批展示 50 条，超过时出现「显示更多（剩余 N 条）」，每批追加 50 条；新增 `healthReportToJSON()`（`{version:1,total,groups:[{key,title,skipped,items:[{tag,section,line,text}]}]}`）与 `healthReportToCSV()`（表头 `组,标签,位置,内容`，含逗号 / 引号 / 换行的字段按 RFC 4180 加引号与双写），导出全量、不受分页影响；`SF.healthReport` 暴露 `copyJSON` / `copyCSV` / `toJSON` / `toCSV` / `copy` / `render` / `open`
- `ui/css/app.css`：工作区检索浮层（`#ws-search`）与结果分组样式；体检「显示更多」「复制 JSON / 复制 CSV」及窄窗折行规则（并入既有唯一 `@media (max-width:820px)` 块，文件中仍只有 1 处 820px 媒体块）
- `ui/js/hdl-preprocess.js`：新增 `findSvPackages(sources)`——按行首 `package [automatic] <name>;` 定位，先用 `maskNonCode` 遮蔽注释 / 字符串再按原下标补回换行，输出 1 基源文件行号（`endpackage`、`module package_foo`、注释与字符串内同名文本不误报）；新增 `svPackageHint(packages)` 生成「SystemVerilog package 未被当前 Yosys 前端接受：<文件> 第 <行> 行……（请从 HDL 工程移出该文件后重试）」，超过 5 处折叠为「等 N 处」
- `ui/js/hdl-synth.worker.js`：综合前调用 `findSvPackages` 得到 `svHint`；无网表分支与异常分支优先把 `svHint` 写入 `error`，并在日志开头加「── 诊断 ──」段；没有 package 时输出与原先一致
- `src-tauri/src/main.rs`：Rust 文档统计基线测试校准——`golden_wraps_existing_stats_baseline` 与 `manifest_source_stats_counts_lines_and_images` 对 `docs/example/寄存器体系测试.md` 的期望元组由 `(973, 24824, 6, 6, 0, 3)` 更新为 `(973, 25796, 6, 6, 0, 3)`（Node 独立口径复算），并同步 `GOLDEN_SAMPLES` 注释；不新增 Tauri 命令、不改统计实现
- 版本号统一升至 1.44.0：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.lock`（`tech-writer` 条目）、`ui/js/app.js:1576`（`appVersionLabel`，pm 裁决 R-1.44.0-003 授权）
- `README.md`：新增工作区检索、文档体检 2.0 与 SystemVerilog package 诊断说明，新增 2 张 Mermaid 图（典型工作流、HDL View 诊断流程图），既有章节结构与锚点保留；安装链接与当前版本说明更新到 v1.44.0
- `docs/reports/2026-12-17-1.44.0-发布说明.md`（新增）：本版主题、交付内容、验证记录、兼容性与已知限制、产物清单（发布构建前为「待构建」+ 复现命令）、发布记录占位

## 2026-12-16 · 1.43.0（功能 + 修复）

这一版给停靠面板加上自定义图片背景：设置里的「面板图片背景」提供 10 种离线 SVG 低可视度纹理（细网格 / 微点阵 / 斜线 / 交叉网 / 波纹 / 蜂窝 / 碳纤 / 校准十字 / 同心环 / 砖纹），也可以选择本机图片，支持全部面板或单个面板、4%–50% 浓度，设置保存在本机。HDL View 电路图放大门、触发器、总线切片等元件与端口字号，并去掉同一网络重复画的连线标签；思维导图面板取消冗余的「全屏」按钮，统一使用面板最大化。还修正了新建文件弹窗的应用风格与默认后缀、代码编辑区双击同名整词高亮、变量悬浮信息改为按住 Ctrl 才弹出；README 同步更新为真实界面截图。

### 本版条目

- `ui/js/panel-bg.js`（新增）：`SF.panelBg` 配置归一化、离线预设应用、自定义图片（经 `convertFileSrc` 转资源地址）、设置预览 / 保存 / 取消回滚、本地面板作用域与宿主自动套用
- `ui/css/panel-bg.css`（新增）：面板 `::before` 纹理层（预设用 CSS mask 随主题着色，自定义图等比铺满封面）、子容器透明化、打印隐藏、设置弹窗画廊与缩略图
- `ui/assets/panel-patterns/`（新增）：10 个原创矢量 SVG 纹理与设计参考说明（离线、可任意缩放的高清纹理）
- `ui/index.html`：设置弹窗新增「面板图片背景」分区（作用面板、纹理画廊、浓度、自定义图片选择 / 应用 / 清除）
- `ui/js/app.js`：启动恢复、打开设置同步、保存落盘、关闭时回滚预览
- `ui/js/api.js` + `src-tauri/src/main.rs`：新增 `pick_image` 图片选择命令（PNG / JPG / JPEG / WebP / BMP / GIF / SVG）
- `tools/test-panel-bg.js`（新增）：面板背景预设资源、配置归一化、预设 / 自定义图应用、单面板作用域、保存取消、选择图片、宿主自动套用与接线回归
- `ui/js/hdl.js`：新增 `displayNetlist()` 对同名 connector 标签去重（浅拷贝，不改用于波形与驱动索引的原网表）、`styleDigitaljs()` 放大 Gate / Constant / Dff / BusSlice / Mux / Clock 等尺寸与端口、标签字号（9.5pt / 8.5pt），并同步放大 GateX1 多输入门；出图前应用，只改显示不改逻辑
- `tools/test-hdl-panel.js`：新增电路图可读性显示转换回归（标签去重、原始网表不变、尺寸与字号调整幂等），套件 63 项
- `ui/index.html`、`ui/js/app.js`、`ui/css/app.css`、`ui/js/nodegraph.js`、`README.md`：移除知识图谱面板顶部「全屏」按钮及其全屏分支，思维导图最大化统一走停靠面板最大化
- `ui/index.html`、`ui/js/app.js`、`ui/css/app.css`：新建文件改为应用内弹窗（内联错误提示、Enter 创建、Esc 关闭）；文件类型默认「按文件名（不自动补后缀）」，选择类型时才自动补齐 / 替换后缀；设置等 app 弹窗的 Esc 处理提前到 `window` 捕获阶段，避免被计算器 / 查找条等先拦截
- `src-tauri/src/main.rs`：`create_doc` 抽出 `create_doc_in()`，保留用户输入的后缀（不再强制补 `.md`），仅 `.md` / `.markdown` 写入 `# 标题` 模板，其它类型创建空文件；新增 `create_doc_keeps_suffix_without_forced_markdown` 单测
- `ui/js/app.js`、`ui/css/app.css`：代码编辑区双击选中标识符后，以 `mark.code-word-match` 高亮全文同名整词（不命中前缀词）；选区收起 / 切换文档时清除
- `ui/js/slang.js`：变量信息悬浮窗改为仅按住 Ctrl / Meta 时显示，鼠标离开或松开隐藏；鼠标停在词上再按 Ctrl 同样触发
- `tools/test-ux-improvements.js`（新增）：新建文件弹窗 / 默认后缀 / Esc 关闭、同名整词高亮、Ctrl 变量悬浮信息等 7 项回归
- `README.md`、`docs/images/`：替换寄存器渲染与并排编辑两张截图，移除 8 张不再引用的旧图；README 同步补充面板背景与新建文件 / 高亮 / 悬浮信息说明

## 2026-12-14 · 1.42.3（修复）

拖动面板标签或分隔条时，终端区域有时整块黑掉、只能重启应用。原因是拖动全程容器每帧都在变宽高，终端跟着每 16ms 重排一次（xterm resize + WebGL viewport），WebView2 渲染进程被这种高频重排拖进 Chromium 内部断言——Windows 事件日志里是 `msedge.dll` / `TechWriter.exe` 的异常代码 `0x80000003`，壳还活着、画面没了。现在拖动期间只记一次待办，松手后统一补一次 fit。

### 本版条目

- `ui/js/terminal.js`：`scheduleFit()` 在 `body.sash-dragging` / `body.dock-dragging` 期间短路，只置 `state.fitPending`；新增 `layoutDragging()` 判定；`pointerup` 捕获阶段兜底，松手 60ms 后补一次 fit（拖标签没有专门的结束事件）
- `tools/test-terminal-layout.js`：新增「拖动分隔条 / 面板标签期间不排 fit，松手后补一次（WebView2 黑屏回归）」静态断言，套件 21 项
- `ui/js/app.js`：dock 模式切到面板页签时监听 `sf:dock-panel-shown`，按需刷新寄存器 / 术语 / 图表 / 附录 / 参考 / 链接面板内容；修复切到「寄存器」页签时仍显示「请先打开一份 Markdown 文档」的空态
- `ui/css/app.css`：删除残留的孤立 CSS 声明（样式解析）；`dock-menu-label` 颜色令牌 `--muted` 改为 `--ink-2`
- `tools/test-dock-cards.js`、`test-dock-dom.js`、`test-remote-server.js`、`test-remote.js`、`test-settings-panel.js`、`test-ui-chrome.js`、`test-ui-polish.js`：同步当前 dock 布局 / 面板数量 / 主题选择器，修正 6 套过期回归断言
- `README.md` + `docs/images/readme/`：按 17 个面板 / 6 个分组重写使用说明，新增 13 张界面截图与 2 段 GIF 演示（停靠预设切换、主题切换），安装链接更新到 v1.42.3
## 2026-12-14 · 1.42.2（功能）

Git 面板现在能自己收尾冲突：合并 / 变基 / 拣选 / 回退卡在 `UU`、`DU`、`AA` 这些状态时，侧栏顶部直接出现冲突卡片，逐文件列出「我们 (:2)」与「他们 (:3)」两侧内容，四个动作（用我们的 / 用他们的 / 两者都保留 / 删除文件）落地后自动 `git add`，全部处理完点「继续」就完成这次合并；不想继续就「中止」，回到动手前的 HEAD。以前这里只有一句「请先在终端中解决冲突后再继续」。

### 本版条目

- `src-tauri/src/git.rs`：新增 `git_conflict_state` / `git_conflict_resolve` / `git_conflict_continue` / `git_conflict_abort` 四个命令；`parse_status` 从 `git_status` 抽出复用；`run_git_bytes` 按原始字节取 `:2:` / `:3:` 内容（含 NUL 或非法 UTF-8 标为 binary，超 120 KB 截断展示）；union 策略按字节拼接两侧内容；continue / abort 按 `rebase-merge|rebase-apply`、`CHERRY_PICK_HEAD`、`MERGE_HEAD`、`REVERT_HEAD` 推断动作
- `src-tauri/src/main.rs`：注册四个新命令
- `ui/js/api.js`：`gitConflictState` / `gitConflictResolve` / `gitConflictContinue` / `gitConflictAbort`
- `ui/index.html`：Git 侧栏「变更」上方新增 `#git-conflict` 容器
- `ui/js/git.js`：`refresh` 并行拉取冲突状态；`renderConflict` 渲染冲突头（种类 / HEAD / 来源 / 数量 / 继续 / 中止）与逐文件卡片（冲突码、种类文案、两栏内容、四个动作）；`resolveConflict` / `continueConflict` / `abortConflict` 走同一套 busy + toast 流程，中止前二次确认
- `ui/css/git.css`：冲突区块样式（两栏网格、190px 限高滚动、危险动作红色 hover、窄屏单列）
- `tools/test-git-conflict.js`（新增）：静态接线 6 项 + 纯函数 2 项 + 真实仓库端到端 8 项（UU 三方内容、ours / theirs / union / delete 四策略、abort、deleted-by-us 的 `:2:` 缺失、二进制冲突）

### 验收口径

- `node --check ui/js/git.js`、`node --check ui/js/api.js` exit 0。
- `tools/test-git-conflict.js` 16/0（新增）；`test-term-mouse.js` 8/0、`test-find-replace.js` 23/0、`test-terminal-layout.js` 20/0、`test-local-term-fallback.js` 4/0。
- `git rm` 在冲突态需要 `-f`：两处删除分支已加，测试里 `deleted-by-us` 与 `delete` 策略均验证。
- 版本三处一致：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`ui/js/app.js` 的 `appVersionLabel`（`v1.42.2`）。
- 本版只动前端与 Rust 源码，未重新打包；发布时按 `docs/reports/2026-12-14-1.42.0-发布说明.md` §2 复现命令重跑。

## 2026-12-14 · v1.42.1（修复）

终端里的 `Ctrl+F` 交还 shell：readline 里它是 forward-char（光标右移一个字符），此前被全局查找监听的 capture 阶段先抢走，按下去会弹出文档查找面板。现在焦点在终端时 `Ctrl+F` 原样透传，查找只在编辑区生效；终端自身的查找改用 `Ctrl+Shift+F`，菜单里的按键标注同步改口。

同版还修了终端里的鼠标：xterm 的 `onData` 会把鼠标上报序列原样交出来，其中 X10 编码（`ESC[M` + 3 个坐标字节，坐标大于 95 时字节 >0x7F）此前被当成 UTF-8 文本编码，每个高位字节膨胀成 2 字节，序列被破坏后 vim/htop/mc 直接丢弃，表现就是「全屏应用里点鼠标没反应」。现在输入编码按字节安全处理：整串码点 ≤0xFF 时逐字节透传，只有真正的中文/emoji 输入才走 UTF-8。

### 本版条目

- `ui/js/find.js`：新增 `isTerminalNode()`；`Ctrl+F` 分支遇到 `.terminal-instance` 直接 return，不 preventDefault、不打开面板
- `ui/js/terminal.js`：xterm 的 custom key handler 从 `Ctrl+F` 改为 `Ctrl+Shift+F`
- `ui/index.html`：终端右键菜单「在当前终端查找」的快捷键标注改为 `Ctrl+Shift+F`
- `tools/test-find-replace.js`：新增「Ctrl+F 路由」用例——终端内不接管、编辑区照常开面板
- `ui/js/terminal.js`：`encodeText()` 改为字节安全编码（latin1 优先、含 Unicode 才 UTF-8），修复 X10 鼠标上报被 UTF-8 膨胀导致的点击无响应；导出 `encodeInput` 供回归直接调用真实实现
- `tools/test-term-mouse.js`（新增）：X10/SGR 鼠标序列、控制键、中文输入、混合串的字节级断言 8 例

### 验收口径

- `node --check` 对 `ui/js/find.js`、`ui/js/terminal.js`、`tools/test-find-replace.js` 均 exit 0。
- `tools/test-find-replace.js` 23/0（新增 1 例）；既有回归 `test-markdown-ext.js` 38/0、`test-preview-collapse.js` 6/0、`test-heading-number.js` 10/0、`test-undo-policy.js` 9/0。
- 版本三处一致：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`ui/js/app.js` 的 `appVersionLabel`（`v1.42.1`）。
- `tools/test-term-mouse.js` 8/0（新增）；`node --check ui/js/terminal.js` exit 0；九套前端回归全绿（可失败性自证：旧的无条件 UTF-8 编码对 `ESC[M` + 0xFF 产出 7 字节，修复后 6 字节）。
- 本版只动前端三处与测试，未重新打包；发布时按 `docs/reports/2026-12-14-1.42.0-发布说明.md` §2 的复现命令重跑构建与打包。

## 2026-12-14 · v1.42.0（发布）

本版把「面板清单到底有几份」这件挂了几轮的账收了口：能力清单只从停靠注册表派生一处，菜单、命令面板、设置三段读同一份；顺手把「卡不卡」变成看得见的数字（状态栏右端的性能 HUD），并给全部菜单命令配了 `Ctrl+Shift+P` 这把入口。后端只动一处：导出 manifest 的源文件统计改成按字节就地扫描，不再先把整份文档解码成 `String`。

### 本版条目

- 能力清单单一事实源（设置「能力」段；17 个面板 / 6 个分组从 `PANELS` + `GROUPS` 派生，收口 B-26）
- 性能 HUD：状态栏右端可开关浮层，报 fps / 长帧 / p95 / 最差帧 / 均值
- 全局命令面板 `Ctrl+Shift+P`：5 个菜单扁平化为 50 条命令（含 17 条面板命令）
- 导出 manifest 摘要改按字节扫描（纯 Rust 内部改动，命令面不变）
- 测试资产修正 R-1.42.0-001：`tools/test-hdl-panel.js:81` 的断言改为「不得再长出静态副本 + 必须走 `SF.dock.panelList()`」

### 验收口径

- 本节每条的「验证」段都是本轮实测：四套 node 计数、`cargo test` 计数、判据 PASS/FAIL 照录，没跑过的不写。
- 版本三处一致：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`ui/js/app.js` 的 `appVersionLabel`（`v1.42.0`）；`Cargo.lock` 由构建刷新。
- 回归：`tools/test-hdl-panel.js` 60/0、`tools/test-find-replace.js` 22/0、`tools/test-panel-context-menus.js` 21/0、`tools/test-hdl-pipeline.js` 17/0；`cargo test` 为 `test result: ok. 154 passed; 0 failed; 7 ignored`（7 条 ignored 全是既有真机用例）；`cargo check` 0 warning。
- 判据：28 条里 27 PASS、1 FAIL——唯一 FAIL 是 R-7（遍历遍数与循环计数断言），见下节「已知限制」。
- 面板 17 个 / 6 组；命令 50 条（含面板命令 17）；设置键 11 个（`sf-desk-perf-hud` 为第 11 个）。

### 已知限制

- 真机项未证：真实 FPS 与 30 分钟长跑、命令面板 `↑↓` 手感与 IME 打开态、`Ctrl+Shift+P` 与系统/桌面快捷键冲突、30 万字文档切视图重排、sash 拖拽手感、窄窗/高 DPI 下「能力」「性能」两段的换行与等宽数字对齐、30 万字导出计时。jsdom 无真实布局与合成器，这些既不算通过也不算失败，清单见 `docs/reports/2026-12-14-1.42.0-测试报告.md` §7。
- DEF-03 标签切换 p95 仍挂账：上一版实测 21.5 ms，目标 ≤ 20 ms；本版只把它变成 HUD 上看得见的数字，没有做优化。
- R-7 待定：判据要求「1 遍字节 + 1 遍 chars」并以循环计数断言证明。QA 验收时实测为 2 遍字节 + 1 遍 chars（行扫描一遍、`![` 单独一遍、`chars()` 一遍），全仓无遍历计数断言，注释写作「单遍」——证据与行号见测试报告 §6（缺陷单 QA-1.42.0-01）。工作区随后出现了按该单的返工改动（`![` 并入行循环 + 测试探针计数），尚未经 QA 复核；复核结论与 pm 裁决见测试报告 §6，本条目待回填。

### 能力清单单一事实源（设置「能力」段）

#### 新增

- **`ui/js/dock.js:104` `abilityList()`**：只读派生 17 个面板 / 6 个分组（数据源就是 `PANELS` + `GROUPS`），每项 `{id, title, group, groupLabel, open}`；`dock.js:122` `abilityAudit()` 做一致性自检（重复 id、组归属缺失、声明顺序漂移）。
- **菜单不再自带副本**：`ui/js/menubar.js:119` `panelItems()` 改走 `SF.dock.panelList()`，本文件里那份静态面板数组删除；「面板」菜单与命令面板的 17 条面板命令都吃这一份。
- **设置「能力」段运行时注入**：`ui/js/app.js:7908` `injectSettingsSection()` 生成 `<details class="settings-section" data-section="abilities">`（不新增 `ui/index.html` 标签，已存在则原样返回保证幂等）；`app.js:7986` `renderAbilitySection()` 画 17 行勾选，文案带组名前缀，勾选等价于 `SF.dock.openPanel` / `closePanel`；`app.js:8010` 订阅 `sf:panels-changed` 回写勾选态。
- 收口长期挂账项 **B-26**：面板清单此前在 dock / menubar / 设置三处各写一份，改一处漏两处。

#### 验证

- 判据 C-1..C-7 全 PASS：17 行 / 6 组与注册表逐项相等；勾选开合与 `openPanel` / `closePanel` 同效；面板显隐后勾选态跟随；重复注入不重复。
- `tools/test-hdl-panel.js` 60/0，其中 `:81` 的两条断言即 R-1.42.0-001 改写后的形态。

### 性能 HUD（状态栏右端浮层）

#### 新增

- **`SF.perfHud` 挂在 `.doc-foot .foot-right`**：`#foot-left` 有 9 处 `textContent=` 会清空子节点，放进去会被状态文字顺手抹掉，因此改挂右端容器。
- **纯函数 `summarize()`** 输出 `{fps, longFrames, p95, worst, mean}`；采样窗 240 帧、重绘间隔 250 ms，只读采样，不改面板状态、不写文档、不调后端。
- **设置键 `sf-desk-perf-hud`**（`ui/js/settings-store.js:25`，默认 `on`），设置键总数 10 → 11；设置面板「性能」段提供开关。
- 标签页隐藏时暂停 rAF（`visibilitychange`），回来续采，后台标签不再空转。

#### 验证

- 判据 B-1..B-7 全 PASS，含字数联动真实路径（12 行 `guide.md`：约 28 字 → 约 32 字）。
- 真机 FPS 曲线、30 分钟长跑、30 万字重排未测（测试报告 §7 第 1、4 项）。

### 全局命令面板 Ctrl+Shift+P

#### 新增

- **`SF.cmdPalette`**（`ui/js/menubar.js:560`）：懒创建浮层，输入即过滤，子序列模糊匹配；扁平化 5 个菜单，实测 **50 条命令**（含 17 条面板命令）。
- **`Esc` 关闭走 window 捕获阶段**：`ui/js/calc.js:744-749` 在 document 捕获阶段对 `Esc` 调 `stopPropagation()`，计算器开着时面板原本关不掉；改在 window 捕获阶段收键，绕开这条既有隐患。
- **终端内不触发**：先过 `SF.input.allowGlobal(e)`（`menubar.js:547`），终端里的按键不被抢。

#### 验证

- 判据 A-1..A-7 全 PASS：Enter 执行链、`Esc` 关闭、终端内不触发、命令计数 50 / 17、过滤与空结果。
- `↑↓` 选择手感、打开延迟、IME 打开态、系统级快捷键冲突未在 jsdom 证明（测试报告 §7 第 2、3 项）。

### 导出 manifest 摘要按字节扫描

#### 说明

- `src-tauri/src/main.rs` 新增 `scan_source_stats_bytes(bytes: &[u8]) -> SourceStats`、`skip_leading_whitespace`、`read_manifest_source`（超过 `MAX_DOC_BYTES` = 16 MB 时整段降级，与 `read_doc` 同一把尺子）；该文件本轮仍在被后端改动，行号会漂移，引用以函数名为准。
- `scan_source_stats(&str)` 保留原签名、改为薄封装，调用点零改动；`#[tauri::command]` 仍 33 个、`generate_handler!` 零改动，命令面与前端调用面不变。
- 非法 UTF-8 不再让整份摘要缺失：字节扫描容忍坏字节。

#### 验证

- `cargo test` 154 passed / 0 failed / 7 ignored（新增用例覆盖黄金样本等价性、伪随机源、非法 UTF-8、超限降级）；`cargo check` 0 warning。
- R-7 在 QA 验收时未达：「1 遍字节 + 1 遍 chars + 循环计数断言」两项都没落地，实测 2 遍字节 + 1 遍 chars（缺陷单 QA-1.42.0-01）。后端返工已落在工作区、未复核，状态待 pm 裁决，见测试报告 §6。

### 测试资产修正 R-1.42.0-001（不是产品行为变更）

#### 说明

- `tools/test-hdl-panel.js:81` 原断言要求 `menubar.js` 保留静态面板副本（`['files', '文件']`），与「菜单不再自带副本」直接冲突——它护的是上一版的事实源，不是用户可见行为。
- 按 pm 裁决改为两条断言：负向「不得再长出静态副本」+ 正向「必须出现 `SF.dock.panelList()`」。用例总数仍 60，断言总数 422 → 423，无 `assert.ok(true)`、无 skip / todo。
- QA 复核结论：未放水，属净增强（`docs/reports/2026-12-14-1.42.0-测试报告.md` §4）。

## 2026-12-13 · v1.41.0（发布）

本版把 HDL View 从「写一段 Verilog 看波形」推进到**能拿真实工程当输入**：工程管理页替代编辑器、综合目标可选 Xilinx 7 系列、语言服务与悬停跳转看得见整个工程；波形页补齐 Verdi 的习惯（信号右键菜单、总线六边形、拖拽排序、框选缩放、复制成图、配色）；同时修掉三个「点了没反应」的硬毛病（PDF 里 Ctrl+F 面板不见、Xilinx 原语一出现就报「不支持」、real'() / $ceil(real) 让 Yosys 直接报语法错）。

### 本版条目

- 停靠预设：硬件开发 / RTL 设计 / 波形验证（预设从三套扩到六套）
- 视图快捷键 Ctrl+E（渲染与源码一键互换）
- 搜索替换：划词即搜、正则可替换
- 波形名字列能与波形分开，配色也能换
- 每个面板有自己的右键菜单
- 悬停看得懂模块，还能跳过去
- 语言服务看得见工程里的其它文件
- Xilinx 原语不再一出现就报「不支持」
- 综合目标多一个「Xilinx 7 系列」
- Yosys 啃不动的 real'() / $ceil(real)：送进去之前先消解
- HDL View 改成工程管理（多源文件 + filelist）
- 粘性标题与表格表头吸附

### 验收口径

- 本节以下每一条的「验证」段都是本版实测：用例数、变异数与真机现象照录，没跑过的不写。
- 版本三处一致：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`ui/js/app.js` 的 `appVersionLabel`（`v1.41.0`）；`Cargo.lock` 由构建刷新。
- 本版新增/更新的测试套件：`tools/test-find-replace.js`（22）、`tools/test-panel-context-menus.js`（21）、`tools/test-hdl-panel.js`（60）、`tools/test-hdl-pipeline.js`（17）、`tools/test-dock-presets.js`（7）、`tools/test-view-shortcut.js`（8），全部 0 失败。
- 已知限制：Xilinx 目标走 `synth_xilinx`，综合耗时明显长于通用目标（示例设计 5–8 秒）；SystemVerilog package 仍不被 Yosys 前端接受，工程里混入这类文件会让整次综合失败；`tools/test-ui-chrome.js` 有 2 条既有失败（`rb-toggle` 元素早已不存在、jsdom 无法解析部分样式表），与本版改动无关。

### 停靠预设：硬件开发 / RTL 设计 / 波形验证

#### 新增

- **预设从三套扩到六套**（停靠工具条「预设 ▾」）：原有 写作 / 校对 / 编码，新增：
  - **硬件开发** —— AI 助手（左）+ ZiroEDA（右上）+ Git（右下）同屏，中间留编辑区，终端在下方。
  - **RTL 设计** —— AI 助手（左）/ 编辑区（中）/ HDL View（右，工程 · 电路图 · 波形三页）/ 图谱（右下），大纲挪进数据组。
  - **波形验证** —— 右列加宽到 540px 给 HDL View 的波形页，数据组放寄存器，看波形时不用再手拖 sash。
- 切换预设保留全部 17 个面板（只是重新分组与激活），不会丢东西。

#### 修复

- **预设里 active 写错会让两个组显示同一个面板**：dockview 的 `setActive()` 不校验分组，把「数据组的面板」写进 `active.nav` 时，它会把别组的标签抢过来激活。现在 `buildBlueprint` 先校验归属，不在该组就回落该组第一个面板。

#### 验证

- 新增 `tools/test-dock-presets.js`（7 例）：六套预设注册与菜单顺序、硬件开发三块必须分属不同组（同屏互不遮挡）、RTL 设计的面板组合与大纲归属、波形验证的右列宽度、active 写错时的回落守卫、六套来回切面板数恒为 17。
- 变异 5 杀 5：去掉归属守卫 / RTL 不挪大纲 / 硬件开发不挪 AI / 波形验证不加宽 / 菜单少新项。

### 视图快捷键 Ctrl+E

#### 新增

- **Ctrl+E 在渲染视图与源码视图之间一键互换**：此前切视图只能点工具条按钮或走「视图」菜单，写长文档时来回看得挪鼠标。现在渲染 → 源码 → 渲染一把键到底；并排视图算「正在编辑」，按一次回渲染视图。
- 菜单项与帮助页都标了这把键：「视图 → 渲染视图 / 源码视图」的 tooltip 里写了 Ctrl+E，帮助 → 快捷键表新增一行。

#### 说明

- 只在 Markdown 文档上生效：PDF / 图片 / 代码 / 终端这类没有「渲染视图」的文档，按下去给一条 toast「当前文档没有源码 / 渲染视图可切换」，不做无声切换。
- 带了 Alt 或 Shift 的组合不抢（Ctrl+Shift+E 保持不绑定），避免和系统或将来其它命令撞车。

#### 验证

- 新增 `tools/test-view-shortcut.js`（8 例）：静态接线（keydown 分支 / 守卫 / 切换表达式）、菜单与帮助页标注、无文档时的提示、Markdown 上渲染→源码→渲染、并排视图回渲染、Ctrl+Shift+E 不触发、Ctrl+E 必须拦掉浏览器默认行为（`dispatchEvent` 返回 false）。
- 变异 4 杀 4：只单向切到源码 / 不 preventDefault / 不判 shift / 去掉可编辑守卫。

### 搜索替换：划词即搜、正则可替换

#### 新增

- **划词后 Ctrl+F 直接搜**：以前只认聚焦输入框里的选区，在渲染视图里选中文字按 Ctrl+F 是空的。现在先取当前视图自己的选区（终端取 xterm 选区、PDF 取文本层选区），再退回浏览器选区；多行选区折成一行，过长截断。面板已经开着时按 Ctrl+F 会把新词**换进**输入框，而不是只围着旧词转。
- **替换支持正则与 `$1` 分组**：单次替换以前是 `slice` 硬拼，`$1` 不展开（只有「全部替换」展开）；现在两者走同一条展开路径。非正则模式下 `$` 一律当字面量，`$&` 不会被悄悄吃掉。
- **非法正则当场标红**：写错的正则以前和「没有结果」长得一模一样，现在输入框变红，并在 `title` 里给出原因。
- **编辑菜单加了「查找…」「替换…」**，帮助页补了 Ctrl+F / Ctrl+H / F3 的说明。

#### 修复

- **PDF 里按 Ctrl+F 像没反应**：面板确实建出来了，但它贴在「被查区域的右上角」——PDF 的矩形几乎盖满阅读区，面板正好落在白页与页面工具栏的交界处，白底压白页、一像素边框，看起来就是没弹。现在面板**固定贴视口右上角**（让开 40px 自绘标题栏），z-index 从 80 提到 120（原先被 z-index:90 的标题栏压住半行）。顺带：确实没有可查的面时不再静默 return，给一条 toast。

#### 说明

- 渲染视图（Markdown/HTML 预览）**不做原地替换**：渲染结果没有源码锚点，改了也写不回文件。Ctrl+H 在这里会**自动切到源码视图**、把查询词一并带过去再替换，并给一条 toast 说明。
- 终端与 PDF 是只读面：「替换」按钮置灰，而不是静默无反应。
- 渲染区搜索**按块补换行**：`<p>foo</p><p>bar</p>` 不会再拼成 `foobar` 误命中；行内标签（`he<b>ll</b>o`）仍然连成一词。

#### 验证

- 新增 `tools/test-find-replace.js`（17 例）：划词归一化与截断、`$1` 展开、非正则 `$` 字面量、单次/全部替换、块间换行、行内拼接、非法正则标红、菜单与帮助接线。
- 面板定位补了两条用例（大目标/小目标都必须固定在视口右上），配 3 个变异全杀（回到贴目标、顶部跟着目标、左侧不夹边）；「没有可查的面」也补了用例（断言给出 toast）。
- 变异 8 杀 7：不展开分组／不加块间换行／非正则不转义 `$`／划词不归一化／终端假装可替换／非法正则不标红／替换菜单项改名，全部被测试判死；剩下 1 个是**故意留的对照**（改菜单项 `id` 这种没人读的字段，本就不该失败）。

### 波形名字列能与波形分开，配色也能换

#### 新增

- 波形图里「信号名」和「波形」之间多了一条**分隔线**：名字列不再是固定 78px 的叠在一起，
  分隔线可以左右拖，拖到哪波形就从哪起画；双击分隔线回到默认宽度。列宽记进设置，下次打开还是它。
- 名字太长不再压到波形上：标签挂在 SVG 的 `clipPath` 上硬裁，非拖拽时再按实际文字宽度收成省略号
  （拖拽中不量文本，只靠裁剪，避免每帧 60 次 `getComputedTextLength`）。
- 波形**配色方案**四套：经典（跟随主题）、霓虹、林间、单色（打印）。工具栏「配色」下拉和波形右键菜单
  都能切，两处状态同步，选择落盘。

#### 说明

- 颜色走 CSS 变量 `--wv-bit` / `--wv-bus` / `--wv-analog`，挂在波形宿主上；经典方案的值就是
  主题的 `--accent` 与 `--term-blue`，所以默认外观与主题完全一致，换方案不用重建 SVG 节点。
- 配色是**用户数据**不是主题 chrome：四套颜色写在 `WAVE_PALETTES` 里，默认那套引用主题变量。
- 分隔线的拖拽与「按在名字上换顺序」互不抢占：命中区只有 9px 宽，先判分隔线再判名字列。

### 测试

- `tools/test-hdl-panel.js` 扩到 **60 例**：裁剪矩形宽度、分隔线位置、波形起点跟着列宽走、
  拖动后重画并落盘、52–320 夹紧、双击复位且不重置视窗、配色切换写变量并同步下拉、菜单里四项且只有当前项打勾。
- 变异 6/6 杀死：拖动不落盘、标签不挂裁剪、拖动不夹紧、配色不写变量、双击顺手重置视窗、波形仍按固定 78 起画。

### 每个面板有自己的右键菜单

#### 新增

- 面板菜单不再只有「最大化此组 / 关闭面板」：**HDL View** 右键有「综合并仿真 / 生成 filelist / 清空工程 /
  切到工程·电路图·波形图」，并按当前标签追加操作——电路图给「运行·暂停 / 单拍 / 适应窗口 / 复制电路图」，
  波形图给「全览 / 清空 / 复制波形」。
- **ZiroEDA** 右键有「重新加载工程 / 打开设计编辑器 / 载入示例工程 / 复制工程标识」。
- 经典布局（面板独立窗口）和停靠布局走同一份定义：停靠标签右键时，专属项排在「最大化」之前，用分隔线隔开。

#### 说明

- 菜单项文案与快捷键都走原有 `ctxItem` 那套；没打开工程时「重新加载」等按钮置灰，而不是消失。
- `SF.ziro.state` 是对象不是函数，早期写成 `state()` 会让整组菜单被 `try/catch` 吞成空白——已按两种形态取值。

### 测试

- `tools/test-panel-context-menus.js` 扩到 **21 例**：面板 id 映射、HDL 按标签分支、停靠组内合并
  （专属项 + 分隔线 + 最大化/关闭同菜单）、文件树 `.md` 右键不出 HDL 组。
- 变异 3/3 杀死：去掉面板映射（4 条失败）、dock 不取专属组（2 条）、HDL 波形分支失效（1 条）。

### 悬停看得懂模块，还能跳过去

#### 新增

- 悬停在**例化的模块名**上：给出模块名、定义位置（`文件名:行号`）、端口清单与端口数、以及声明上方的注释；
  卡片底部有「跳转到定义」，`Alt+点击`标识符同样跳。
- 悬停在**实例名**上：标明它是哪个模块的实例，跳转落到模块定义而不是例化行。
- **信号**：悬停显示声明行与行号，卡片里同样能一键跳过去；声明写在工程其它文件里也能找到。
- 跨文件跳转会先打开目标文件，再把光标落到该行（`SF.slang.reveal(path, line, col)`），不用自己找位置。

#### 说明

- 模块索引在 JS 侧按源码扫 `module` 头建立（slang 的 AST JSON 只给名字、不带行列），同名定义取第一个。
- 提示卡为了能点按钮，`pointer-events` 从 `none` 改成 `auto`；鼠标移向卡片时留 160 ms 余量，不会刚移过去就消失。

### 测试

- 新增 `tools/test-slang-defs.js`（9 例全绿）：模块索引与行号、端口解析、信号就地跳转、实例跳模块、
  跨文件兜底、卡片按钮与可点、同文件/跨文件跳转路径、不存在的标识符不出卡片。
- 变异 5/5 杀死：卡片改回不可点、去掉跨文件兜底、端口解析退回旧写法、`declOf` 不认例化行、模块行号从 0 起。

### 语言服务看得见工程里的其它文件

#### 修复

- 以前 slang 只拿到「当前这一个文件」，于是本文件里例化、定义在工程其它文件里的模块全被报成
  `unknown module`（红叉画在例化那一行上）。现在检查前会把工程里的源文件一起写进临时目录、一起交给 slang：
  - 当前文件用编辑器里的正文（含未保存的改动），其它文件按工程顺序从磁盘读；同名的 `common.sv` 自动加序号，不互相覆盖。
  - 每个源文件真实所在的目录都作为 `-I` 传进去，`include "defs.vh" 这类相对包含照样能找到。
  - 只回贴属于**当前文件**的诊断：slang 报的路径可能是绝对路径、也可能是相对 cwd 的路径，
    所以按「唯一的临时目录名 + 文件名」比对，别的文件的行号不会画到当前编辑器上。
- 顺带压掉一条多文件才有的噪音：工程里有的文件带 `timescale、有的不带时，slang 会在缺省的文件上报
  「design element does not have a time scale defined」；现在给一个默认时标（1ns/1ns），这条不再出现。

### 测试

- 新增 5 个 Rust 用例（`cargo test slang` 全绿）：单文件确实报 unknown module、带上同工程文件后消失、
  别的文件的语法错误不会画到当前文件、绝对/相对/正斜杠三种路径都能匹配、同目录兄弟文件与 `top.sv.bak` 不会被误认。

### Xilinx 原语不再一出现就报「不支持」

#### 修复

- 以前只要源码里出现 IBUF／OBUF／BUFG 这类 FPGA 顶层几乎必有的 wrapper，xc7 综合就会整张图失败，
  报「暂不支持这些 Xilinx 器件」。现在：
  - **纯导线型**（IBUF/IBUFG/IBUFDS/OBUF/OBUFT/OBUFDS/BUFG/BUFGCE/BUFH/BUFIO/BUFMR …）在转换前并成同一张网：
    器件去掉、两张网连起来，出来的图与直接写 ssign q = d; 等价（实测网表逐字段一致）。
  - **门级原语**（`INV`／`AND2`／`OR2`／`XOR2`／`NAND2`／`NOR2`／`XNOR2`）换成通用逻辑门画：`INV` → 非门，`NAND2` → 与门＋非门，`XNOR2` → 异或门＋非门。之前它们会和块 RAM 一起进黑名单，报「暂不支持这些 Xilinx 器件：INV ×1」。
  - **双沿 I/O 寄存器**（ODDR/ODDR2/IDDR/IDDR2）按数据直连画（D1→Q），
    并在面板日志的「转换说明」里留一条「上升/下降沿这一层没有建模」——不假装它是个普通 D 触发器。
- 真画不出来的原语（SRL16E、RAMB18E1、DSP48E1、MMCME2_ADV …）仍然报错，但错误里点名到器件与数量
  （暂不支持这些 Xilinx 器件：SRL16E ×1），不再是空白清单。

### 综合目标多一个「Xilinx 7 系列」

#### 新增

- 面板工具条加了「综合目标」下拉：**通用单元**（原来的配方）／**Xilinx 7 系列**。选 xc7 时整条配方换成
  `synth_xilinx -family xc7 -noiopad -noclkbuf -nobram -nodsp`，出来的就是 LUT6／FDRE／CARRY4 这类
  Xilinx 原语，不是 $add／$mux；选择写进设置，下次打开还是它。
- 转换器把 Xilinx 原语归一成图元再画（`__sfXilinxCells`）：`LUT1..6`→查表、`FDRE/FDSE/FDCE/FDPE`→
  带复位/使能的 D 触发器（`FDSE/FDPE` 复位值为 1，`FDRE/FDCE` 为 0；`INIT` 是上电值，不当复位值用）、
  `MUXF7/8/9`→多路器、`CARRY4`→进位链展开成 or/mux/xor。没认出来的原语会攒成一条错误说明是哪几种，
  而不是抛一句 `Invalid cell type`。
- 状态条在 xc7 下多报一段面积：`LUT ×24 · FF ×8 · CARRY ×4`（映射前按原语计数，和 yosys 的 stat 对得上）。

#### 说明

- 两种目标走同一套面板、同一份波形与视图逻辑：换目标只换综合配方，图、仿真、filelist 都不变。
- `alu4`（8 位加减与或异或 + 寄存器输出）实测：xc7 下 130 元件 / 233 连线 / LUT×24 · FF×8 · CARRY×4，
  图能画、能跑。

### Yosys 啃不动的 real'() / $ceil(real)：送进去之前先消解

#### 新增

- `ui/js/hdl-preprocess.js`：进 Yosys 之前先把三种它解析不了的写法折算掉，并逐条记进面板日志的
  「预处理（real 消解）」段：
  - `real` 声明 → `integer`（初值按四舍五入落地：`real x = 1.5, z;` → `integer x = 2, z;`）
  - `real'(expr)` → `(expr)`
  - `$ceil/$floor/$round/$rtoi/$itor/$pow/$sqrt/$abs/$ln/$log10/$exp/$min/$max/$clog2` 的**常量**调用
    折叠成字面量；参数表参与计算，`#(parameter real CLK_HZ = 50e6)` + `$ceil(CLK_HZ / BAUD)` 也能算
- 不猜值：参数是信号、除零、含 `x`/`z` 一律不折，错误原样留给 Yosys；注释与字符串里的写法不动。
- 实测依据（wasm 版 Yosys 0.71）：`parameter real F = 3.2` + `[$ceil(F)-1:0]` 报
  `Non-constant range in declaration`；`real'(x)` 与 `real r;` 报 `syntax error, unexpected TOK_REAL`；
  `int'(x)` 本来就支持。预处理后同一段源码可综合。

#### 修复

- 门级单比特触发器不再让电路图崩掉：`techmap` 会把 `$dff` 压成 `$_DFF_P_`／`$_DFFE_PP_`，vendor 的
  `yosys2digitaljs` 只登记了带复位的 `$_DFF_<clk><rst><val>_` 形式（同名 Map 键被后写覆盖），碰到
  `$_DFF_P_` 直接抛 `Invalid cell type`。现在转换前先归一成 `$dff`／`$dffe`（`__sfNormGateFF`），
  单比特寄存器、加法器、乘法器、比较器都能出图。

### HDL View 改成工程管理（多源文件 + filelist）

#### 新增

- 「Verilog 代码」页换成**工程管理**页：面板里不再有编辑框，而是一份源文件清单——
  文件名、工作区路径、一键移除。综合时把清单里的每个文件按顺序喂给 Yosys，多文件工程
  （顶层 + 子模块）终于能一次综合完。
- **生成 filelist**：把工程清单写成工作区根目录的 `hdl-filelist.f`（一行一个绝对路径，
  `yosys -f hdl-filelist.f` 直接可读）。工程里那些内存条目（示例、粘贴进来的源码）会先落到
  `.hdl-project/` 下变成真文件再列进去，否则命令行读不到。
- 工作区文件树**右键 `.v`／`.sv`／`.vh`／`.svh`** 就能「加入 HDL View 工程」／「从工程移除」，
  已经在工程里的文件显示的是「移除」。
- 工程清单随设置落盘，重开面板还在；「示例…」下拉现在是把示例**当成一个源文件**加进工程。
- 「自动综合」重新挂回设置：勾上后工程一变就重跑 Yosys（默认关，点按钮才跑）。

#### 修复

- `synthNow` 的返回值分两种：工程里全是内存源码时同步返回 boolean，需要读盘时返回 Promise；
  这样「点一下立刻有反应」不再依赖一次无意义的微任务跳转。
- 工程可以跨子目录：每个源文件按**相对路径**建进 Yosys 的虚拟文件系统，它所在的目录自动进
  `-I` 搜索路径，`include "xx.vh"` 因此按「包含者所在目录」解析。以前按 basename 平铺，
  子目录里的工程一综合就报 `ERROR: Can't open include file`。

### 粘性标题与表格表头吸附

#### 修复

- 停靠态下滚动根是编辑区本身，顶栏不在滚动区内，而长表格的表头吸附点写死了 `top:92px`：
  表头于是浮在正文中间，看上去像表格中间夹了一条重复表头；粘性章节标题药丸又贴着最上面，
  正好压住上一行文字。
  现在吸附点是 `calc(var(--thead-stick,92px) + var(--sticky-head-h,0px))`——药丸显示时把自己的
  高度写进 `--sticky-head-h`，表头从药丸下沿开始吸附；停靠态、并排视图、源码视图把基线归零。
  实测：药丸占 81–106 px，表头 108–146 px，留 2 px 间隙，不再互相压。
- 新增回归 `tools/test-sticky-head-offset.js`（7 例），钉住这条链：CSS 的 calc 叠加、停靠态
  与并排/源码视图的基线归零、`syncStickyHeadHeight()` 的显示/隐藏/自适应三处调用、以及
  「量的是药丸本身而不是 0 高度的 `#sticky-head`」。

### 波形信号分析（总线 / 进制 / 模拟 + 刻度）

#### 新增

- 波形图有了**信号右键菜单**，按 Verdi 的习惯组织：在某一道上右键，就地改这一道的看法；
  在空白处右键，拿到「显示全部信号」「全览」「复制波形」。
- **多位信号不再只能逐位摊开**：`cnt[3:0]` 默认拆成四道，右键「折叠成总线」并成一道，
  值变的地方标 `0a`／`10`／`-6`，再点一次又展开回各位——聚合与展开随时切。
- 总线道**可选进制**：十六进制（按位宽补零）、二进制、十进制、**有符号定点**。
  同一份采样按选的进制换算，切换不重采、不重综合。
- 折叠后的总线画成**标准的六边形单元格**：每个值一个闭合格子（上下两条水平线，两侧斜边收到中线
  一点），相邻两格就在这一点上对顶，交接处自然收成一个 X——换值处一眼可见，相邻同值并成一格，
  不会一拍一格。不做斜线填充，线条最干净。视窗把一格切到窄于 3px 时退化成一条平线
  （硬画斜边会得到反向的 `H`，真机 630px 处踩到过）。
- 横轴单位选「拍」时，刻度**按 clk 上升沿编号**：数字是第几个时钟周期，不是第几个采样点 ——
  一拍两点（高/低各一行）里只有 0→1 那一下算一个新周期，高电平持续两拍也只数一次。周期密到
  标签挤不进去时只标放得下的那些（格线跟着标签走），视窗里没有上升沿或压根没有时钟就退回按
  采样点编号，横轴不会空白。
- 总线道可以**转成模拟波形**：数字值按 `v / (2^n - 1)`（有符号按 `(v + 2^(n-1)) / 2^n`）归一化画成折线，
  缺口处断笔——看斜坡、看 PWM 的均值比看方波直观。随时能改回数字波形。
- 单道也能**隐藏**，只留关心的几根；「显示全部信号」一键恢复。
- 波形顶部有**刻度带**：1-2-5 步长自动选（相邻标签不小于 64 px），格线与刻度标签跟着缩放走；
  单位可选**拍 / 毫秒 / 秒**（毫秒、秒按当前节拍换算成时间），选择与其它波形设置一起落 localStorage。
- **信号可以拖拽换顺序**：按住某一道往上/下拖，落点有蓝色横线提示，松手即换位；多位的总线整组一起走
  （不会把 `cnt[3]` 拆到 `clk` 上面去），虚线框跟着走。顺序**落 localStorage**，重新综合后新端口排在后面，
  老信号保持你排的位置——端口多的模块不再每次都从头找。

#### 变更

- 右键菜单挂在 `body` 上并做了边界夹取，面板贴边时不会跑出窗口；点别处或按 `Esc` 收起。
  关闭条件挂在 `window` 而不是面板节点上——停靠面板搬家时监听不会跟着丢。
- 波形提示行改成「滚轮缩放、拖框放大、双击回全览 · 右键设总线/进制/模拟」，第一次上手就能发现右键菜单。
- 新增静态回归：折叠/展开、进制换算（含 `a` 与八位 `0a`）、模拟折线确有纵向跨度、刻度的 1-2-5 与
  `0,6000,12000` 毫秒标签、隐藏与恢复、`Esc` 与点别处收菜单。`tools/test-hdl-panel.js` 49 例全绿（新增 6 例：拖拽换位、整组随动、顺序落盘与重新综合后恢复、六边形格对顶相连、拍刻度按上升沿编号、渲染用周期号）。

## v1.40.0 · 2026-12-12 · HDL View（本机综合 + 本机电路图）

### 新增

- 新增「HDL View」面板（工具组，可浮动）：左栏写 Verilog／SystemVerilog，**Yosys 以 WASM 在本机综合**，
  **DigitalJS 把网表画成可点开的电路图**。三个标签——「Verilog 代码」「电路图」「波形图」——共用同一份源码，
  改一句就重画一次。整条链断网可用，运行期零网络请求。
- 综合跑在 module worker 里（`ui/js/hdl-synth.worker.js`）：71 MB 的 Yosys 本体在 worker 里编译，
  编辑器不掉帧；配方（`read_verilog → … → techmap → write_json`）单独落在
  `ui/js/hdl-synth.script.js`，Node 侧真管道测试引同一份，避免两处漂移。
- 默认**点了才跑**：「综合并仿真」综合成功即自动开跑并切到电路图；想要老式边写边综合，在 ⚙ 里勾「自动综合」
  （防抖 900 ms，面板不可见时不综合——隐藏的停靠面板不烧 CPU）。`Ctrl+Enter` 随时强制重综合，`Tab` 插两空格，
  源码与选中示例存 localStorage。
- 节拍由面板自己推：`startSim()` 先关掉 DigitalJS 自带的 10 ms 定时器，再按设置的间隔翻一次 `clk`、把引擎队列推到底、记一行。
  窗口失焦时浏览器会把 `setInterval` 节流，靠引擎定时器的话波形会停摆；自己推只影响快慢，不影响读到的电平。
- 状态条直接说人话：成功显示 `模块 · 元件数 · 连线数 · 耗时`，失败把 Yosys 的 `ERROR:` 那一行顶上来，
  「详情」展开完整 `synth.log`（用 `tee -o synth.log` 从虚拟文件系统取，不靠捕获 stdout）。
- 电路图：`▶ 运行`／`⏸ 暂停`／`单拍`、`适应窗口`、放大缩小；器件可点开看值，子模块能层层展开。
- 新增「波形图」：把顶层输入／输出按拍采样画成阶梯线，每个时钟沿一行，总线按位分道（最多 16 道）。
  `清空` 重来，点数（20–600）与节拍（20–2000 ms）在 ⚙ 设置里调，设置落 localStorage。
- 波形可以横向看：滚轮以光标为锚点缩放（`Shift+滚轮` 平移）、在波形上拖一个框就把框内那几拍横向铺满、
  双击回全览。视窗只是「采样下标区间」，原始采样一条都不丢，提示行随时报「视窗 a–b」。
- 一键取图：波形有「复制波形」、电路图有「复制图片」，都按**当前视图**（缩放、平移、视窗都算）
  导出 PNG 并直接进剪贴板——画布不铺底色，粘出来是**透明背景**；波形按 2 倍像素栅格化，贴进文档不糊。
- 图上不画编译器的碎屑：`$auto$ff.cc:337:slice$75` 这类 Yosys 内部名字在一张 8 位计数器里能有几十个，全挂在导线上，这里统一抹掉（器件名直接藏标签），用户自己写的 `clk` / `cnt` 原样保留。
- 适应窗口：面板隐藏时建的画布尺寸是 0×0（joint 的 `getComputedSize` 直接读 `el.clientWidth`），切到「电路图」那一刻会先把尺寸同步给画布再算缩放——否则整张图被裁在右边界外。
- 四个中文示例：分频计数、四选一多路器、三段式状态机、八位加法器。
- `panelContext()`：面板可见时把当前 RTL 交给 AI 助手，直接问「这段为什么综合出 8 个触发器」。

### 变更

- 上一版的两处 iframe 内嵌整体撤掉：8bitworkshop 与 `digitaljs.tilk.eu` 都不再由面板加载，
  面板里不再有任何 `<iframe>`。**`外部工具 ▾` 整个撤掉**（8bitworkshop／UseOTools／DigitalJS Online
  三个外链入口），面板里不再有任何指向外部站点的入口，回归用例钉着这一条。
- 面板叫「HDL View」（停靠标签、菜单、助手上下文同名），计数不变（工具组仍是 17 个）。
- 新增本机依赖 `ui/vendor/hdl/`（86 MB）：`@yowasp/yosys` 0.71.1284（ISC）、`digitaljs` 0.14.2（BSD-2）、
  `yosys2digitaljs` 0.10.3（BSD-2）。许可证见 `licenses/yosys-ISC.txt` 与
  `ui/vendor/hdl/digitaljs/LICENSE`，声明见 `THIRD_PARTY_NOTICES.md`。

### 修复

- 波形读不到数：DigitalJS 的 `Output`／`BusGroup` 只是壳，worker 只把电平写进实打实的门和触发器，壳上的 `in` 永远是 `x`。
  现在顺着连线回溯到真正的驱动源逐位拼回来；回溯时**核对位宽**——`BusSlice` 的驱动源是整条总线，按 1 位读只会拿到最低位，
  四条道读同一根线，数值乱跳（实测 `cnt` 读出 13/0/4/14/9 就是这个）。
- 计数器不数：`Dff` 的 `srst` 是**同步**复位，只拉电平不给时钟沿永远清不掉，而 Q 的初值 `x` 又会顺着组合逻辑自锁回 D 端。
  复位改成「按住 → 连打两拍 → 松开 → 再打一拍」。
- 引擎推进不能空转：队列为空时 `updateGates()` 只把 `tick` 往前推，推过去的那些拍上排着的门就永远轮不到——
  计数器一直 `x` 的另一个原因。改成照 `startFast()` 的写法 `while (hasPendingEvents) updateGatesNext()`。
- 滚轮缩放是死的：`zoom()` 里写的是 `circuit.get('zoomLevel')`，而 DigitalJS 的 `Circuit` 根本没有 `get`／`set`，
  档位挂在 `circuit.model`（Backbone）上——轮子一滚就抛 `TypeError`，抛在监听器里就被吞了，看着就是「怎么滚都没反应」。
  现在按实测量出来的 joint 语义写：`paper.scale(sx, sy)` 是**设绝对值**（不是乘当前比例），`paper.translate(x, y)`
  直接就是视口矩阵的 `e/f`；以光标为锚点解 `T' = C − (C − T)·(s'/s)`，纸面上那一点原地不动。缩放不再 `resetCells`
  （那会把 `translate` 改回它自己算的值，视图乱跳），SVG 是矢量的，放大不糊。按钮 `+`／`−` 也走同一条锚点路径，锚点取面板中心。
- 「适应窗口」不再抢缩放：`ResizeObserver` 只在宿主尺寸**真的**变了才重新 fit，而且刚滚过轮 800 ms 内一律不 fit——
  放大后内容溢出冒出滚动条，尺寸量出来会差几个像素，原来那版就趁机把比例改回去了。
- 仿真一跑图就「移不动」、缩放也保不住：digitaljs 在建 paper 时挂了 `render:done → paper.fitToContent(...)`，
  而 joint 每走完一批视图更新就发一次 `render:done` —— 仿真每 10 ms 都有信号文本在变，等于**每一拍把视图
  重新 fit 一遍**，刚拖出来的平移和刚滚的缩放下一拍就被抹平。现在把它的 `fitToContent` 置成空操作
  （`ui/js/hdl.js` 建图处），自己的「适应窗口」照旧走 `paper.transformToFitContent`。
- 图里任何东西一变（信号换色、引脚高亮、鼠标划过）视图就跳回原位：`render:done` 上还挂着别的写视图的调用
  （digitaljs 自己的 `display:add → resetCells` 也在内），关掉 `fitToContent` 只堵住了一条路。现在改成
  「记住你看到的那一份视图」——平移、滚轮、适应窗口之后把 `scale + translate` 钉住，每次重绘完原样写回去；
  写之前先比对，写的那一轮再进 `render:done` 直接放过，否则自己咬自己：悬停一下元素就能把节拍挤垮（看着像仿真卡死）。
- 平移会「跳回原处」：在器件／连线上松手时 joint 会 `stopPropagation`，document 上的 `mouseup` 收不到，
  残废的 `panDrag` 留在原地；下一次移动就还按**上一次按下的起点**平移，看着就是视图先归位再跟手。
  现在 `mouseup` 走捕捉阶段收尾（另加 `blur`），每次按下先在捕捉阶段清掉旧手势；并且**从哪按都能拖**——
  按在连线、器件、标签上拖动也平移视图（原来只有空白处发 `blank:pointerdown`，按在线上拖要么没反应、要么跳一下）。
  拖图期间关掉文字选中，松手还回去。

### 验证

- `tools/test-hdl-panel.js` 35 条：注册、结构（三标签 / 零 iframe / 旧 id 与 CSS 不留残骸）、
  vendor 文件体积、worker 与配方的接线、防抖与不可见不综合、成功与失败回包、迟到回包丢弃、
  `Ctrl+Enter` / `Tab`、标签持久化、示例切换、外链走 `open_url`、`panelContext`、`reset`、CSS token、停靠模式；
  缩放那条钉的是「纸面上光标那一点不动」，只把 `ox/oy` 传给 `paper.scale` 是过不了的；波形视窗 5 条钉缩放锚点与越界、框选铺满、放大后每拍像素真的变宽、导出的 SVG 无白底。
- 新增 `tools/test-hdl-pipeline.js` 8 条：真的用 vendor 里的 wasm 综合一段 Verilog，断言产出网表含 Dff、
  统计与网表自洽、指定顶层可用、坏代码抛出且能从 `synth.log` 挑出 `ERROR:`。截断的 wasm、漏拷的
  resource tar、改了导出名的转换器，都会在这里红。
- 实测：单次综合约 1.4 s（含 wasm 首次编译），浏览器端到端在 WebView2 里点过（见发布说明截图）。

### 已知限制

- 首次综合要等 Yosys 的 71 MB wasm 编译（约 1.4 s，之后复用）；安装包体积因此增加约 86 MB。
- DigitalJS 的电路图是门／寄存器级，`abc` 那步刻意不加：门级图更「真」，但教学场景下 RTL 视图才看得懂。
- 未接仿真激励（testbench）：实时仿真只推时钟并采样顶层端口，`$display` 这类控制台输出本轮还没接。
- 波形导出是 2 倍像素的 PNG（剪贴板通道只吃位图）；要矢量图请在电路图/波形上右键另存，或直接用面板里的 SVG。

### 版本与产物

- 版本三处一致：`src-tauri/Cargo.toml` `1.40.0`、`src-tauri/tauri.conf.json` `1.40.0`、`ui/js/app.js` 的 `appVersionLabel` `v1.40.0`（`Cargo.lock` 由构建刷新，不手改）。
- 产物：安装版 `TechWriter_1.40.0_x64-setup.exe` **97,282,247 B** / `sha256:72a06731…062f33`；便携版 `TechWriter_1.40.0_x64-portable.zip` **78,103,838 B** / `sha256:62e2ba1f…a5d6b9b`；`tech-writer.exe` **88,435,200 B**；校验单 `SHA256SUMS-v1.40.0.txt` 281 B。双平台已发布（GitHub / Gitee `v1.40.0`，节点 `9399480`），Gitee 直链 3/3 200 且字节一致，GitHub 以 API `size`+`digest` 校验一致。
- 质量门：`tools/test-hdl-panel.js` 35/0、`tools/test-hdl-pipeline.js` 8/0、`tools/test-panel-context-menus.js` 13/0、`node --check ui/js/hdl.js` 通过。

## v1.39.2 · 2026-12-12 · EDA 面板默认符号库补全（48 → 221 库）

### 新增

- EDA 面板（ZiroEDA）的默认符号库从 48 个精简库扩到 221 个 KiCad 官方库，符号总数 11763 → 21553。新增 STM32F4/F7/H7、Xilinx Artix-7、4xxx 逻辑、Sensor、RF、Mechanical 等整族，之前搜不到的器件现在能直接放。
- 兼容性用 ZiroEDA 自己的解析器实测过，不是估算：`parse` + `readSymbolLib` 全扫 221 库得 `parsed 221 libs / 21553 symbols in 6212 ms`，每库符号数与 `symbols/index.json` 完全一致。

### 修复

- `tools/kicad_symbols_index.py` 生成索引时用正则 `^  \(symbol "…"`，只认两空格缩进；ZiroEDA 转换库是制表符排版，两类库一混，官方库整库会被读成 0 符号。改为 s 表达式扫描（跳过字符串、处理 `\\` 转义、只在 depth==2 收名），两种排版通吃。
- 回归口径：新解析器重跑原 48 库，逐库 `count` 与符号顺序与旧 `index.json` 零差异。

### 已知限制

- 全量库首屏变慢：ZiroEDA 打开工程时会把符号库整批读入内存，21553 符号比 11763 慢（离线解析 6.2 s）。构建时设 `ZIRO_EDA_SLIM_SYMBOLS=1` 可回到 48 库的规模。
- 封装库本次未补，`ui/footprints` 仍只有 1 个库（CM5IO）。
- `ui/symbols` 是 gitignore 的构建产物，装机体积随符号库增长（安装包由 LZMA 压缩吸收大部分）。

## v1.39.1 · 2026-12-12 · 渲染视图敲完公式即时渲染 / 删除线不再降级成下标

### 新增

- 渲染视图里敲下 `$…$` 的收尾 `$`，光标前那段 LaTeX 立刻换成已渲染的 KaTeX，不用切视图看效果。实现见 `ui/js/math.js` 的 `liveConvertAtCaret()`，`ui/js/app.js` 的 `input` 钩子只认 `$` 一个触发字符。
- 两条硬约束都是实测踩出来的，写在函数注释里：① 只能保留原文本节点当尾部，不能用 `replaceChild` 换掉它，否则光标落点跟着节点一起消失，紧接着输入的字符全军覆没；② 尾部文本节点不能是空的，Chromium 会把空文本节点从可编辑区清掉，选区一并失效——所以 `after` 为空时留一个空格。
- 开头的 `$` 若被反斜杠转义（`\$`）不算公式起始，避免误配对。

### 修复

- 删除线存一次就降级：turndown 自带的 strikethrough 规则输出单波浪 `~删除~`，而本仓库单波浪是下标语法，重新打开变成 `H<sub>删除</sub>`。`ui/js/markdown.js` 增加 `sfStrikethrough` 规则，显式输出 `~~…~~`。
- 往返审计（22 个用例：标题/粗斜/高亮/剧透/上下标/行内码/围栏/表格/任务列表/引用/脚注/行内与块级公式/引文/锚点/批注/mermaid/wavedrom/图片/链接/提示块/定义列表/嵌套与有序列表/混合）全部通过，序列化不再改动语义。

### 已知限制

- 公式里带反斜杠命令（`\begin{pmatrix}`、`\frac`）时，渲染视图会对单个 `\` 生成 `span.md-literal` 占位，即时渲染看不到效果；这类公式保存后重新渲染正常，Markdown 里的公式文本本身不会被破坏。

## v1.39.1 · 2026-12-12 · 渲染视图里手写的公式不再被转义吃掉

### 修复

- 渲染视图直接敲 LaTeX（`$…$`、`$$…$$`、`\(…\)`、`\[…\]`）后保存，写回的 Markdown 里下划线会被转义成 `\_`（`$$\int_0^1 x dx$$` → `$$\int\_0^1 x dx$$`），公式再次渲染就废了。根因是文本节点一律走 Markdown 转义，只有带 `data-tex` 的 `span.sf-math` 有专门的 turndown 规则。
- `ui/js/math.js` 新增 `normalizeTextNode()` / `normalizeIn(root)`：按 `CHUNK_RE` 扫文本节点（跳过 `pre`、`code`、`.sf-math`），把字面量公式就地换成 `span.sf-math` 并保留 `data-tex`。`ui/js/markdown.js` 的 `toMarkdown()` 在收集脚注前先调一次，等于序列化前统一归一化。
- 附带效果：字面量 `$$…$$` 写回时按块级公式输出，不再挤在段落行内。

### 说明

- 渲染视图（`#doc` 是 `contenteditable`）不会在键入时重新解析 Markdown，公式只在整篇重渲染时才变成 KaTeX。想立刻看到效果：切一次「源码 / 渲染」视图，或重新打开文档。

## v1.39.1 · 2026-12-12 · 设置面板移除「侧边栏顺序」

### 变更

- 删除设置里的「侧边栏顺序」整节：活动栏顺序是经典布局的遗留概念，停靠布局下面板位置由 dockview 的布局快照决定，这一项已经没有作用对象。
- 一并删除只服务该节的实现：`DEFAULT_ACTIVITY_ORDER`、`ACTIVITY_ORDER_KEY`、`activityOrder` 状态、`saveActivityOrder()` / `applyActivityOrder()` / `renderActivityOrder()`，以及 `bindUI()` 启动时的 `applyActivityOrder()` 调用。
- `localStorage['sf-desk-activity-order']` 不再读写；旧值留在用户机器上不影响运行。

## v1.39.1 · 2026-12-12 · 取消工具菜单，设置改为顶栏齿轮

### 变更

- 「工具」下拉菜单整体取消：计算器入口仍在「视图 → 面板 → 计算器」，X Server 开关仍在顶栏 X11 胶囊与终端面板的 X11 按钮上，设置改为顶栏齿轮。
- 顶栏新增齿轮按钮 `#btn-settings-gear`（16px 齿轮图标，`#nav-history` 右侧、「X11 已开」胶囊左侧），点击打开与「设置…」完全相同的设置面板（`openSettings()`）。
- X11 胶囊插入点从「紧跟 `#nav-history`」改为「跟在齿轮之后」，保证 历史 → 齿轮 → 胶囊 的从左到右顺序。
- 删除只服务于该菜单的 `toggleX11()`；X Server 开关由胶囊与终端面板承担，功能无损失。

## v1.39.1 · 2026-12-12 · 编辑区标签条可拖入其它面板组

### 新增

- 编辑区组的 dockview 标题条被整条隐藏，面板标签没有可抓的地方，导致它拖不进别的组。现在 `#editor-tabstrip` 自己充当拖拽源（指针位移过 6px 才起拖，`#btn-tab-new` / `#btn-tab-close` / `#tab-more` 三个按钮不参与），拖动时 `body.editor-pane-dragging` 给抓取光标，指针所在的组加 `.editor-drop-target` 高亮，松手调用 `panel.api.moveTo({ group, position: 'center' })` 把编辑区并入该组。

### 已知限制

- 只支持「并入成标签」（center），不支持拖到组的左/右/上/下边缘分栏——dockview 的边缘投放要走它内部的 `DropLocation` 判定，这版没接。

## v1.39.1 · 2026-12-12 · 编辑区补上关闭 ×

### 修复

- 编辑区标签上没有关闭按钮，跟旁边的「文件」「大纲」不一致。原因是编辑区组的 dockview 标题条被整条隐藏（文档标签占那一行），标签上的 × 跟着一起没了；`ui/css/app.css` 里还留着一条 `[data-tab-panel-id="editor"] .dv-default-tab-action{display:none!important}` 把它二次屏蔽。那条规则已删。
- 现在 × 放在 `#editor-tabstrip` 右端（`#btn-tab-close`，24×24 命中区），只在停靠态显示，点它调 `SF.dock.closePanel('editor')`；重开后面板与按钮一起回来。

### 验证

- 实测：按钮 `display:flex`、24×24 可见；点击后 `isPanelOpen('editor') === false`、标签条消失；`openPanel('editor')` 后按钮与标签条同时恢复。

## v1.39.1 · 2026-12-11 重开面板不再塞进邻组 / 收回浮窗不留空壳

### 修复

- 关掉某个组的最后一个面板（比如「编辑区」占满一组），再从「视图 → 面板」把它开回来，它会变成相邻组的第 N 个标签——编辑区直接跑进导航组，导航组原本的分栏宽度也被挤掉。原因是 `openPanel` 一律用 `direction: 'within'` 配 `firstPresent()` 找到的面板，而同组全关时 `firstPresent()` 会退到别组的第一个面板。现在按骨架位置找锚点（`GROUP_PLACE`），落在该组本来该在的那一侧。
- 浮起来的面板点「收回」只增不减：dockview 的 `moveTo` 对浮组不生效，面板留在浮层，反而多出一个空浮窗外壳，标题条孤零零挂在界面上。收回改为「销毁浮组 → 按骨架位置重建」，与 `openPanel` 同一条路径；重建前再把残留的空浮组清一遍。

### 验证

- 干净基线上跑完整循环（WebView2 / CDP）：`bars0=0 → 浮 1 → 收回 0 → 关 0 → 重开 0`，重复两轮稳定；编辑区每次都在导航组右侧（`side: right`）。
- 对照组：普通面板「参考」走同一流程 `1 → 0`，与编辑区行为一致。
- 诊断钩子 `SF.dock._floatPanel(id)` 仅用于回归，业务代码不要依赖。


### 修复

- 关掉某个组的最后一个面板（比如「编辑区」占满一组），再从「视图 → 面板」把它开回来，它会变成相邻组的第 N 个标签——编辑区直接跑进导航组，导航组原本的分栏宽度也被挤掉。原因是 `openPanel` 一律用 `direction: 'within'` 配上 `firstPresent()` 找到的面板，而同组全关时 `firstPresent()` 会退到 `PANEL_ORDER` 里第一个在场的面板，通常就是导航组的 `files`。
- 改成按组在骨架里的相对位置找锚点（`GROUP_PLACE`）：同组还有兄弟就 `within` 回原组；组已空则按左右三列 `nav → editor → tools`、上下两行 `nav → data → term → assets` 的相对关系，用 `referencePanel + direction: 'right' | 'below'` 新建组。定位逻辑放进 `addPanelById`，`ensureAllPanels` 重建时走的也是同一条路。

## v1.39.0 · 2026-12-11 命名布局方案

### 新增

- 「布局 → 保存当前布局…」把当前面板分布存成命名方案：面板分组、组内标签顺序、活动标签、左右与上下尺寸、浮动窗口位置、已关闭的面板、最大化组，整份快照一起存。同名再存即覆盖原方案。
- 「布局 → 我的布局」列出所有已保存方案，点击切换；子项右键删除。切换后与保存时逐项一致——实测关掉的面板仍保持关闭，分组结构不变。
- 存储位置 `localStorage['sf-desk-dock-layouts']`，与其它设置键同域同生命周期，结构为 `{ version: 1, items: [{ id, name, savedAt, rec }] }`。
- 命名用自绘弹层（`SF.dock.promptName`），不走 `window.prompt`——WebView2 里后者会阻塞渲染进程，连 CDP 都拿不到回执。
- 新增 API：`SF.dock.saveLayoutAs(name)` / `applyCustom(id)` / `deleteCustom(id)` / `listCustoms()` / `promptName(title, initial, onOk)`。

### 变更

- `writeLayout` 里构造布局记录的一段抽成 `collectRecord()`，命名方案与自动落盘共用同一份结构，避免两套序列化各自漂移。
- 停靠工具条上的「预设 ▾」菜单保留但界面上已不可见（`#dock-tools` 被「内容全部进菜单栏」的规则隐藏），命名布局的入口统一放在菜单栏「布局」下。

## v1.38.4 · 2026-12-11 右键菜单不再叠弹

### 修复

- 在停靠面板标题条空白处、标签栏右侧动作区点右键，会同时弹出「最大化此组 / 关闭面板」和全局菜单两个浮层。原因是判断口径不一致：`ui/js/app.js` 只认 `.dv-tab` 与 `.dv-content-container`，`ui/js/dock.js` 更宽（多了 `.dv-groupview`），夹在中间的标题条两块都不认、两块都认。现在两边统一按 `.dv-groupview` 判定——落在里面归 dock 面板菜单，落在外面归全局菜单。
- 标签右键菜单被拉成整行宽、顶到窗口最右边：`.dock-menu` 的基础样式带 `right: 6px`（原本贴按钮右缘），而菜单实际按 `left` 定位。`left` 与 `right` 同时生效、`width` 又是 auto，浏览器就把菜单从右键位置一路拉伸到右边界（实测 1411px 宽）。改成按 `left` 定位时显式把 `right` 置 `auto`，恢复成内容宽度（186px）。
- 补上互斥兜底：任一菜单弹出前先关掉另一个（`SF.ctx.hide()` / `SF.dock.closeMenus()`），判定出现偏差时也不会两张开着。`closeMenus` 之前没有从 `SF.dock` 导出，这次一并导出。
- **菜单项点了没反应**：`onDocumentPointerDown` 在 `document` 捕获阶段监听 `pointerdown`，只要按下点不在工具栏里就 `closeMenus()`。标签右键菜单是挂到 `document.body` 上的，不在工具栏内，于是鼠标一按下菜单就先被 `hidden`，随后的 `mouseup` 找不到目标、`click` 根本不生成，菜单项等于永远点不到。现在按下点落在 `.dock-menu` 内直接放行，交给菜单项自己的 click 处理。
- 顺带修正标签右键菜单的定位：`.dock-menu` 基础样式带 `right:6px`，改用 `left` 定位后两个属性同时生效、`width:auto` 把菜单拉成整行宽（实测 1411px）。按 `left` 定位时显式 `right:auto`，恢复内容宽度（186px）。

### 验证

- 用 `Input.dispatchMouseEvent` 派发**真实**鼠标序列（mousePressed → mouseReleased）复验，不再用 `element.click()`——后者不经过 `pointerdown`，会把上面那个「点了没反应」的 bug 完整地掩盖掉。
- 真实点击「关闭面板」：计算器标签消失、`#calc-panel` 从 DOM 移除、菜单自动收起。
- 真实点击「最大化此组」：编辑区独占整个窗口，其余四组宽度归零。
- 判定口径五条断言（WebView2 / CDP）：标签、标签栏动作区、内容区、第二个停靠组的内容区，任一时刻可见菜单数都是 1；在正文（非停靠组）上右键只有全局菜单，不误伤。


## v1.38.3 · 2026-12-11 编辑区可关闭 / 菜单置灰 / 符号库选型

### 新增

- 编辑区面板可以关闭了，标题栏 × 、标签右键菜单、视图 → 面板三处一律放行。关掉后「视图 → 渲染视图 / 源码视图 / 并排视图」三项立刻置灰——菜单项新增 `enabled` 判定，每次展开菜单都重建，面板开关即时反映到菜单上。
- `tools/kicad_symbols_index.py`：从 `.kicad_sym` 重建 `symbols/index.json`，顶层符号按行首两格缩进的 `(symbol "X")` 识别，库内部的 `/` 单元符号不单独列。

### 修复

- 菜单项没有禁用态：`buildItem` 现在接受 `enabled`（布尔或函数），禁用项带 `aria-disabled`、不绑点击，配 `.mb-item.is-disabled` 的置灰样式。

### 变更

- 符号库保持 dist 自带的 48 个库 / 11763 个顶层符号。试过 KiCad 官方 v7 全量库（221 库 / 20723 符号 / 172 MB）：ZiroEDA 打开工程时会把符号库整批读进内存，实测卡在「正在打开文档…」数十秒出不来图，已回退。全量库改成 `ZIRO_EDA_FULL_SYMBOLS=1` 手动开启，脚本里写明了代价。
- 封装库没有替换：KiCad v7 footprints 全量约 1.2 GB，装进安装包不现实，仍是 dist 自带的 70 个 `.pretty`。
- `ui/symbols`、`ui/footprints`、`ui/templates`、`ui/demos` 加进 `.gitignore`——它们是 `build-ziroeda.sh` 的生成物。

## v1.38.2 · 2026-12-11 空面板右键 / 工程模板可用

### 修复
- **空面板无法右键关闭**。面板内容区（终端没开实例、AI 没会话、编辑区没文件）右键原本落到宿主
  全局菜单。现在 `dock.js` 在标签未命中时回落到所在组的活动面板，`app.js` 同步放行
  `.dv-content-container`。实测五个面板：左右栏、术语表、终端组都能弹出「关闭面板」；中间编辑区
  仍只给「最大化此组」——主编辑区本来就不该关。
- **新建工程提示要模板但列表空白**。ZiroEDA 用根绝对路径取数据（`/templates/index.json`、
  `/symbols/index.json`、`/demos/index.json`、`/footprints/index.json`，模板图标也是
  `/templates/<id>/...`），这些目录原先只在 `ui/vendor/ziroeda/` 下，请求被 SPA fallback 拦回
  一张 HTML（HTTP 200，`r.ok` 为 true 极具欺骗性），JSON 解析失败后列表全空、确定置灰。
  现在四个目录同时放到 web 根 `ui/`，`tools/build-ziroeda.sh` 在复制 vendor 后自动同步。
  修复后 `/templates/index.json` 返回 20 个模板，符号库 167 KB、封装库 1.8 KB 均可解析。

### 说明
- 安装包因此增大约 15 MB（符号库 50 MB 未压缩）。

## v1.38.1 · 2026-12-11 AI 驱动 EDA 的执行层

### 新增
- **AI 驱动 EDA 的两个通道**（`SF.ziro`）：ZiroEDA 不对外暴露任何 JS API（245 个 window 属性里没有），
  但 iframe 同源，所以能直接操作它的 DOM。
  - **载入工程** `loadTemplate(dir, stem)` / `loadProject([{name, text|blob}])`：往工程文件输入框塞
    `File`（`DataTransfer`）再派发 `change`，等价于用户点「打开工程」。从编辑器状态调用时会先清掉
    `ziro.session`——那是 ZiroEDA 记「上次停在哪个编辑器」的开关，不清掉重载后直接跳回编辑器、
    管理页的输入框根本不出现。
  - **合成按键** `press(key, {ctrl, shift, alt})`：往 iframe 内派发 `KeyboardEvent`。KiCad 的快捷键
    处理不看 `isTrusted`，实测在原理图编辑器按 `A` 能弹出「选择项目 / 选择符号（22784 项已加载）」。
  - `vendor/ziroeda/templates/` 随包带了 5 个真实工程（Arduino Nano / Mega / Micro / API_Series-500 等），
    `SF.ziro.loadTemplate('Arduino_Nano')` 直接载入，可用来验证通道与做演示。

## v1.38.0 · 2026-12-11 ZiroEDA 本地化 / 面板标签右键 / AI 工程桥

### 移除
- **ZiroEDA 面板不再有自带工具栏**：标题条、`AI` 按钮、`↗`（在系统浏览器打开）一并去掉，
  面板打开即是设计器本体。AI 改成自动感知（见「新增」），不再需要用户先点一下。
- ZiroEDA 自带的两处客服入口：右下角「与我们聊天」浮窗（`.ze-chat-handle`，可拖动的气泡按钮）
  和帮助菜单里的 **Support Chat** 项。两者都在 EDA 页面内部，不是本应用的代码。
  iframe 与宿主同源，所以加载完成时往 EDA 文档注入一条 `data-techwriter="strip-chat"` 样式
  隐藏浮窗 / 关闭钮 / 聊天面板，再用 `MutationObserver` 兜住菜单动态渲染
  （菜单项由 ZiroEDA 内部开关条件渲染，SPA 每次重绘都会重建节点）。
  跨域版做不到这一步，这也是本地化之后才补的。

### 新增
- 「工具」组新增 **ZiroEDA 面板**：浏览器版 KiCad 10，原理图、PCB、符号库、封装库都在应用内打开。
  - **产物随应用打包**，默认离线跑：`vendor/ziroeda/index.html`，不联网、无账号、无云同步。
    产物约 150MB（assets 83M / symbols 50M / fonts 12M），`.gitignore` 忽略，
    用 `tools/build-ziroeda.sh` 生成后重新 `cargo build` 即嵌入包内。
  - 三个入口：打开编辑器（启动器 + 三个内置示例板 OpenAir Max / StickHub / CM5 Minima）、
    打开本地 `.zip`、新建工程；GitHub 直开依赖站点路由，本地版给出提示走「打开工程」。
  - **启动器已移除**：面板第一次可见时直接进编辑器主界面，不再有 owner/repo 输入框和
    「打开编辑器 / 看示例工程」引导卡。用 IntersectionObserver 等第一次真正可见再加载，
    避免停靠区内常驻但隐藏的面板白白拉 150MB。
- **面板标签右键菜单**（停靠区）：右键标签弹「最大化此组 / 还原布局 / 关闭面板」，
  直接调 dockview 的 `maximizeGroup` / `exitMaximizedGroup`，布局随停靠快照一起持久化。
  全局右键菜单对 `.dv-tab` 放行，同一处只弹一个菜单。
- **AI 自动感知 EDA 工程**：不需要按钮。AI 助手组 prompt 时直接向面板取
  `SF.ziro.panelContext()`，面板可见且有工程就带上工程标识、地址和一句「跨域/离线说明」，
  随消息一起发；面板关掉或还没开工则返回空串，正文不受影响。
- **AI 指令集新增 EDA 技能**：`src-tauri/resources/ai-tools/eda.py` 把 KiCad 工程解析成结构化摘要，
  由 `techwriter-eda` 技能教给助手，不依赖 kicad-cli。
  - 支持 `.kicad_sch`（器件/位号/值/封装/DNP/网络标签/层次图）、`.kicad_pcb`（层栈/板框尺寸/封装/
    焊盘/网络/走线长度/过孔）、`.kicad_pro`、`.kicad_sym`、`.kicad_mod`、`.net`；
    `.kicad_prl` 是编辑器本地视图状态，不处理。
  - 自带 S-表达式解析，纯标准库；`--json` 给程序消费，`--limit N` 控制表行数。
  - 技能里写死回答习惯：位号+值+封装三联报、网络名用反引号、走线带单位、
    设计检查先看 DNP / 单网络焊盘 / 未布线网络 / 越界封装。
  - 附样例 `docs/example/eda-demo.kicad_sch` 与 `docs/example/eda-demo.kicad_pcb`。
### 样式
- **终端面板改成直角**：面板外框、标题栏、内容区、xterm 的 canvas/viewport 全部去掉 `border-radius`。
  1.34.0 时期为了拖宽高时圆角不丢，逐层补过半径；现在统一方角，内部各栏不再被切出圆角，
  外框也不切，避免内层方角从外层圆角里露出来。

### 说明
- ZiroEDA 以 GPL-3.0 分发（`ZiroEDA/ziro-designer`），随包分发时保留其许可证与署名。
- 本地版与线上站点同源不同源都做了兼容：面板不再假设 iframe 可跨域读取内容。

## 2026-12-11 · ZiroEDA 设计器面板

### 新增
- **ZiroEDA 面板（工具组）：** 接入 [ZiroEDA Designer](https://designer.ziroeda.com)——浏览器里的 KiCad 10（原理图、PCB、符号库与封装库，GPL-3.0）。站点没有 `X-Frame-Options` / CSP，用 iframe 直嵌在侧栏面板里，工程仍是原生 KiCad 文件，随时可带回桌面版。
- **三种入口：** 空白卡上「打开编辑器」「看示例工程」分别对应站点根路由与 `/demo/ecc83`。
- **从 GitHub 打开：** 头部输入框接受 `owner/repo`、`github.com/owner/repo`、`.git` 后缀和 `git@github.com:` 前缀，统一收敛成 `owner/repo`，走站点 `/gh/<owner>/<repo>` 只读路由。
- **按需加载：** iframe 的 `src` 在第一次点入口时才指向站点，面板常驻不产生网络请求；加载中显示转圈，`load` 后切到画面。
- **系统浏览器兜底：** 头部 `↗` 把当前工程交给系统浏览器；跨域 iframe 读不到内容，20 秒未 `load` 即提示改用浏览器打开。

### 说明
- 面板关闭再打开不丢状态：停靠布局把它搬进 `#dock-hold`，iframe 一直活着。
- `referrerpolicy="no-referrer"`，不把本地页地址带给第三方站点。

## v1.37.0 · 2026-12-11 SystemVerilog 语言服务（slang）

### 新增
- **slang 诊断**：代码视图打开 `.sv / .svh / .v / .vh` 时，后台用 [slang](https://github.com/MikePopoloski/slang) 的 `--diag-json` 检查**编辑器里的当前内容**（先写临时文件再分析，未保存的改动同样生效），700 ms 防抖。
  - 行号列左侧按行显示红 / 黄标记；「代码」标签后出现徽标（`✓` / `⚠ n` / `✕ n`），点击展开问题面板；
  - 问题面板列出「行:列 + 消息 + 诊断码」，点击跳到对应位置；无位置的诊断显示 `—`；
  - 关闭 `NoTopModules`（`-Wno-missing-top`）：编辑器里打开的常是 package / 片段，没有顶层模块是常态。
- **智能补全**（仿 VS Code 的 quick suggestions）：在 HDL 代码里打字即弹候选，不用按键。
  - **候选池**：slang 解析出的符号（模块 / 变量 / typedef / 函数 / 参数…）+ 19 条编译指令（`` `define `` / `` `ifdef `` / `` `include `` …）+ 50 个系统函数（`$display` / `$clog2` / `$sformatf` …）+ SystemVerilog 关键字。同名去重，符号优先。
  - **打分排序**：完全匹配 > 前缀匹配 > 驼峰缩写（`sw` → `switch_dat`）> 子串匹配；同分时变量 > 参数 > 实例 > 模块 > 类型 > 宏 > 系统函数 > 关键字。
  - **就地过滤**：浮层开着时继续打字只重排列表，不闪不重建，候选里匹配的那一段加粗高亮。
  - **分类徽章**：每行左侧 15 px 圆角色标 —— 变量蓝、参数与系统函数琥珀、实例青、模块/接口/包/类型绿、宏紫、关键字灰，扫一眼就知道是什么。
  - **不打扰**：注释、字符串里不弹；前一个字符不是标识符字符时不弹；`Esc` 关闭后不会立刻又弹回来。
  - `↑↓` 选择、`Enter` / `Tab` 补全、`Esc` 关闭；`Ctrl+Space` 随时手动唤出。浮层按「行高 × 行号 + 列宽 × 列号」贴在光标下方，贴近视口底边时自动上翻，滚动时跟随光标。
- **悬停提示**：鼠标停在信号名上 380 ms，弹出 VS Code 式的信息卡 —— 种类徽章 + 完整声明行 + 上方注释 + 定义所在行号。
  - 声明文本从源码取（`logic [31:0] rx_data;`），注释取声明上方的 `//` 块；struct 成员自己没注释时，向上够到 `typedef` 上方的说明。
  - 符号表（slang AST）只到模块 / 类型这一层，struct 成员靠声明行反推种类（parameter → 参数、typedef/struct → 类型、module → 模块、其余 → 变量），徽章配色与补全列表一致。
  - 补全浮层开着时不弹；移开鼠标、点击、滚动、切文件立即消失，浮层不拦截鼠标事件。
  - 声明行识别覆盖内置类型、自定义类型（`spi_ctrl_t ctrl_q;`）和 typedef 收尾（`} bus_state_e;`）；上方没有独立注释时退回用行尾 `//` 说明。
  - 附带 `docs/example/语言服务测试-补全与悬停.sv`：一份 0 错误的 SPI 主控示例，覆盖 package / enum / struct / interface / modport / 参数 / 自动函数 / 位宽数组 / 块注释与字符串，用来手工验证补全与悬停。
- 只对代码视图的 HDL 文件生效：Markdown 文档、预览、其他语言文件不受影响，切换文档即清空标记。

### 实现
- 后端 `src-tauri/src/slang.rs`：`slang_lint` / `slang_symbols` 两个命令，用 `spawn_blocking` 跑子进程不阻塞 UI；`slang` 可执行文件按「显式参数 → 环境变量 `TECHWRITE_SLANG` → 从 exe 向上 6 层找 `.toolchain/slang/` → PATH」定位。
- 前端 `ui/js/slang.js`：`SF.slang`（`schedule / runNow / clear / complete / diagnostics / symbols / showProblems / state`），由 `ui/js/app.js` 的 `renderCodeHighlight()` 触发。

## v1.36.0 · 2026-12-11 终端标签命名 / 右键菜单 / SSH 自动命名

### 新增
- **远程终端标签用 `user@host` 命名**：Remote-SSH 新建终端时取 `SF.remote.sessionInfo().label`（口径就是 `user@host`），同名自动加 ` (2)`、` (3)` 后缀；本地终端仍按 shell 计数（`PowerShell 1` / `cmd 1`）。
- **终端标签重命名**（只作用于终端面板内的 tab，文档 tab 不动）：双击标签进入内联编辑，`Enter` 提交、`Esc` 取消、失焦按提交处理；纯空白名忽略，超过 40 字截断。脚本入口 `SF.terminal.renameTab(uid, name)`。
- **终端右键菜单**：在终端区域右键弹出 `粘贴 / 复制 / 全选 / 清空 / 重命名标签 / 关闭终端`。粘贴走 xterm 的 `paste()`（触发 `onData` → 写 pty，bracketed paste 交给 xterm 处理）；剪贴板优先 `navigator.clipboard`，回退 Tauri `clipboardManager`。无选区时「复制」置灰；点击别处自动收起，菜单按视口夹取不越界。

### 修复
- `activate()` 之前无条件重建标签条：双击的第二下落在新节点上，浏览器不再派发 `dblclick`，右键弹出的菜单也会在重建中丢掉引用。改为仅在切换目标时重绘。
- **在终端里手敲 `ssh` 不改标签名**：上一版只在 Remote-SSH 面板建终端时取 `user@host`，用户直接在本地终端敲 `ssh labuser@192.0.2.10 -p 1212` 时标签还是 `PowerShell 1`。现在给每个终端挂 `watchSshCommand()`：从 `term.onData` 攒命令行，回车时用 `parseSshTarget()` 解析 `ssh [选项] [user@]host`（支持 `-p`/`-p1212`/`-i`/`-l`/`-o` 等带值选项，`-l user host` 会拼成 `user@host`），命中就调用 `applyLabel()` 改名。`applyLabel()` **不置 `customLabel`**，所以用户双击手动改过的标签不会被后续 ssh 覆盖；同名标签由 `uniqueLabel()` 加 ` (2)` 序号。
  - 命令行来源以**终端 buffer 为准**（`inputLineOf()` 读光标行、去掉 `> $ # %` 提示符前缀）：按 `↑` 从 PSReadLine/readline 历史里调出的命令只送来一段 `ESC[A`，攒按键看不到真实内容，但从屏幕读则手敲和翻历史一视同仁。按键累积仅在读不到 buffer 时兜底。
- **右键弹出两个重叠菜单**：终端原来自绘了一份 `.term-ctxmenu`，而 `app.js` 早已在 `document` 上用**捕获阶段**监听 `contextmenu` 弹全局 `#context-menu`，两者同时出现。现改为复用全局菜单：`ctxBuildGroups()` 增加 `terminal` 分区（排在 `ctxPanelName` 之前，否则停靠/浮动态会命中通用面板菜单），菜单项由新增的 `ctxTerminalGroups()` 生成，动作转调 `SF.terminal` 的 `pasteClipboard / copySelection / selectAllText / clearTerm / beginRename / closeTerminal`；自绘菜单的 DOM、样式与事件绑定已全部移除。

## 2026-12-11 · v1.35.0（PDF 撑满 / 查找替换 / tab 条交互 / 主题配色）

### 新增
- **查找面板支持替换**（VS Code 口径）：面板左侧 `▸` 切换替换行，`替换` 单次、`全部` 全量；`Ctrl+H` 直接打开替换，`Enter` 替换当前、`Ctrl+Alt+Enter` 全部替换。替换走 `textarea` 的 `input`+`change` 派发，脏标记/自动保存/预览刷新与手输一致。
  - 渲染视图没有可写目标：`Ctrl+H` 会先切到「源码」视图再打开替换；终端 / PDF / 只读目标不显示替换行。
- **tab 条交互**：滚轮（含 Shift）横向滚动、`#tabs` 隐藏原生滚动条；tab 超出宽度时右侧出现 `▾`，下拉列出全部已打开文档（含类型徽标、标题与右对齐路径）；活动 tab 每次渲染后自动滚进视野。
- **tab 条在 dock 布局下位置修正**：`dock.js` 挂 extras 时一律 `appendChild`，导致 tab 条被塞到编辑面板最底部（终端上方）。改为 `editor-tabstrip` 插到面板体首行（`insertBefore(body.firstChild)`），其余覆盖层仍追加。
- **查找目标跟随焦点**：面板开着时点哪个窗格（源码框 / 渲染区 / 代码面板 / 终端 / PDF），搜索就切到哪个窗格；查询词与选项保留、面板不抢焦点。只认编辑器本体（`#source` / `#code-source` / `#doc` / 注册的查看器 / xterm），点侧栏筛选框这类输入框不会把目标换走。诊断入口 `SF.find.targetInfo()`。
- **tab 等宽 200px**，标题超出省略，悬停 tooltip 第一行给全名、第二行给完整路径。

### 修复
- PDF/图片预览容器去掉 18px 内边距与重复的 `.viewer-bar`，页面与工具栏贴到面板边缘（`body.kind-pdf .viewer-body{padding:0}`）。
- **关掉 WebView2 原生浏览器加速键**：`Ctrl+F` / `F3` 原来会弹出 WebView2 自带的白色查找条（加速键在浏览器进程先处理，页面 `preventDefault` 拦不住）。`src-tauri/src/main.rs` 在窗口创建后用 `with_webview` + `ICoreWebView2Settings3::SetAreBrowserAcceleratorKeysEnabled(false)` 关闭，查找/替换完全交给自绘面板。
- **查找面板「关不掉」系统性修复**：
  - `Esc` 改成 `document` 捕获阶段的全局处理，焦点在编辑区/终端时也能关；`×` 按钮在任何时候都可用。
  - `mousedown` 白名单放行替换输入框，原来点击替换框拿不到焦点（只能靠「替换」按钮间接触发）。
  - 切文档 / 切视图时自动收起（`app.js` 的 `syncFindScope()` 比对 `路径|类型|视图`）。
  - `close()` 统一复位：清高亮、清替换行、清输入、还原 `replaceMode`。

### 说明
- 示例文档保存时会按 Windows 口径写成 CRLF（`main.rs` 的 `normalize_newlines`），LF 仓库文件首次保存会出现整文件 diff —— 与本次改动无关，待单独处理。

### PDF 视图去外框

> PDF 页面原来四周留 18/30px 内边距、两侧再各留 24px（`clientWidth - 48`），暗色下看起来是一圈很厚的外框；改成页面贴边。

- 调整（布局）：`ui/css/pdfview.css` 的 `.pdfv-pages` 内边距 `18px 0 30px` → `0 0 8px`，`.pdfv-page` 间距 `18px` → `8px`、阴影 `0 2px 12px` → `0 1px 4px`，`.pdfv-scroll` 底色 `--bg` → `--paper`，滚动区不再比面板深一档。
- 删除（重复头部）：PDF 模式下 `body.kind-pdf #viewer-pane .viewer-bar{display:none}`——文件名原来在 tab、预览头、PDF 工具栏各出现一次，中间那条 `PDF · 文件名.PDF` 的大写字横带去掉后，预览区直接从 tab 条下沿开始。
- 调整（尺寸计算）：`ui/js/pdfview.js` 三处写死的 `- 48` 抽成 `PDF_GUTTER`（= 2，仅留 1–2px 给阴影与滚动条），适应宽度/缩放/重排统一走该常量；实测 1016px 滚动区里页面宽 1001px，左右零留白。

### PDF 书签大纲

> 大纲面板跟着当前面板走：面板里是 Markdown 就走标题树，面板里是 PDF 就换成该书签目录，两套逻辑互不干扰。

- 新增（书签目录）：`ui/js/pdfoutline.js`，把 PDF outline 建成树后复用同一块大纲面板——空态三段文案（`正在读取书签…` / `此 PDF 没有书签` / `书签解析失败`）、点击跳页、按当前页点亮最近书签（`activeForPage` 取「页码 ≤ 当前页」的最后一条）、子级默认折叠且点亮时自动展开父级、面板内滚动把活动项带进视野。
- 新增（取数）：`ui/js/pdfview.js` 的 `inst.getOutline()` 直接用 pdf.js 已解析的 `doc.getOutline()`，逐条把 `dest` 解析成 1-based 页码——`dest` 是字符串时先 `getDestination` 展开，是数组时首元素才是页引用（数字即页索引、`{num,gen}` 走 `doc.getPageIndex`），外链/坏目标记 0 但仍保留在目录里；`inst` 同时补 `goToPage` / `getPage` / `onPageChanged`，翻页时面板跟着点亮。没有引入后端解析与磁盘缓存：仓库里没有可直接复用的 python runner，而文档已在 pdf.js 内存里；`SF.api.pdfOutline` 留作可选通道，存在时优先。
- 新增（上下文切换）：`ui/js/app.js` 的 `syncOutlineContext()` 在文档激活时按 `current.kind` 分派——PDF 先让 Markdown 大纲清空并置 `#toc[data-outline-ctx="pdf"]`，再交给书签上下文，路径变了才重新取书签；切回 Markdown 时移除该属性、`detach()` 并重建标题树。`loadPdfOutline()` 带 token 守卫，晚到的结果在已切走或切到另一份 PDF 时直接丢弃；查看器还没 ready 时保持「正在读取书签…」，由 `buildPdfLayer` 补一次真读。
- 调整（大纲渲染泛化）：`ui/js/outline.js` 把 `renderNodes` 内层抽成 `renderNodeList(nodes, opts, depth)`，可配 `keyAttr`（默认 `data-index`）、`keyOf`、`levelOf`、`showNumber`，`renderNodes` 保留为薄包装并加入模块导出；书上目录用 `data-bk` 作 key（编号由兄弟序号推导），不显示章节号。Markdown 侧输出经逐字节比对**完全一致**（`data-index` / `lvl2` / `outline-no` / `--d` 缩进都没动）。
- 调整（互不打扰）：PDF 上下文时把 `.outline-filter` 暂时隐藏（Markdown 自己 render 时会恢复），点击守卫写在 nav 的处理器首行，避免两个上下文的折叠 toggle 互相抵消；`detach()` 把空态文案还原成 Markdown 的原话。
- 新增（大纲右键）：`ui/js/app.js` 的 `ctxOutlineGroups` 加「层级」组——「展开所有层级」/「折叠所有层级」，按 `#toc` 上的 `data-outline-ctx` 派发给 `SF.outline` 或 `SF.pdfOutline`；`ui/js/outline.js` 与 `ui/js/pdfoutline.js` 各加 `expandAll()` / `collapseAll()`，就地改 `.collapsed` 与 `aria-expanded` 并同步内部 collapsed 表（否则下次 render 会把折叠状态吃掉）；`node tools/test-outline-fold.js` **12/12**。
- 修复（书签失败兜底）：`ui/js/pdfoutline.js` 的 `load()` 在页码解析失败时退一步调 `viewer.getOutline(true)` **只取标题层级**（page 记 0、点击不跳转），`fail(kind, message)` 把真实原因带进空态文案（「书签解析失败：…」），不再只剩一句无信息量的提示。
- 修复（书签「解析失败」真因）：查看器实例先建好、`pdf.js` 后解析完文档，首轮 `getOutline()` 读到的是空文档，`load()` 因此返回 `state:'empty'`，而 `loadPdfOutline` 把「非 ok」一律当失败 → 面板永远是「书签解析失败」；`ui/js/pdfview.js` 的 `inst` 新增 `onDocumentReady`（`initDocument` 末尾触发），`ui/js/app.js` 在文档 ready 后若仍是空目录就补读一次，并把 `empty` 显示成「此 PDF 没有书签」、`unavailable` 单独走未接入文案；同时新增 `pdfViewerPath` 与查看器配对，切到另一份 PDF 时不会先读到上一份的目录。
- 测试：`node tools/test-pdfoutline.js` **13/13**（建树 / bk 推导 / 深度跳级 / 空标题丢弃 / active 取最近页 / 页 0 不参与 / normalize 净化 / 后端缺失降级 / 查看器就地取书签 / 解析失败 / 渲染属性 / 前进后退点亮 / 空态与 detach 还原）；五个改动文件 `node --check` 全通过；拿 `docs/example/ug576-ultrascale-gth-transceivers.pdf`（518 页 / 251 条书签 / 深度 4）直接跑查看器里的 `getOutline()`：**251 条全部解析出页码**、耗时 53 ms。仓库没有 `node_modules`，`tools/test-outline-number.js`、`tools/test-ui-polish.js` 在本机仍因缺 `jsdom` 跑不起来（改动前即如此）。
- 未验：真机窗口里拿 `docs/example/ug576-ultrascale-gth-transceivers.pdf`（518 页 / 251 条书签、深度 4）点击跳页与滚动点亮的目视效果——本机 WebView2 环境问题照旧，只有单测与静态检查证据。

### 主题配色实现细节（v1.34.0 已上线，此处补记）

> 主题体系整体换成 VS Code 官方 16 套配色：删掉自研的亮色/暗夜/阅读/纸色/赭色五套 token，改由 `tools/build-vscode-themes.js` 从 `microsoft/vscode` 的主题 JSON 生成 `ui/css/vscode-themes.css` 与 `ui/js/vscode-themes.js`；工作台按 VS Code 分层（侧栏/标签条 `#181818`、编辑器 `#1f1f1f`），代码高亮、终端 ANSI、Mermaid、图谱画布、导出 HTML 一并跟随。

- 新增（主题注册表）：`tools/fetch-vscode-themes.js` 按候选路径从 `raw.githubusercontent.com/microsoft/vscode` 取 16 套主题 JSON（`dark-modern` / `light-modern` / `dark-plus` / `light-plus` / `dark-vs` / `light-vs` / `hc-black` / `hc-light` / `monokai` / `solarized-dark` / `solarized-light` / `abyss` / `kimbie-dark` / `red` / `tomorrow-night-blue` / `quiet-light`）落到 `ui/vendor/vscode-themes/`（Monokai Dimmed 不在该路径下，未收录）。
- 新增（生成器）：`tools/build-vscode-themes.js` 展开主题 JSON 的 `include` 链（`dark_plus` 继承 `dark_vs`、`light_modern` 继承 `light_plus`…），把 `colors` 映射成 40 余个 `--*` token、`tokenColors` 按 13 个语法槽（注释/关键字/字符串/数字/函数/类型/变量/常量/属性/标签/正则/转义/非法）逐主题编译成 `.hljs-*` 规则，并补齐 `--sf-*` 形态变量与逐主题阴影；产物 `ui/css/vscode-themes.css`（16 个 `/* @theme:id */` 块）与 `ui/js/vscode-themes.js`。缺项自动降级：`paper/paper-2` 阶差 <1.12 时抬 5.5%，`accent` 半透明先与 `paper` 合成，`ink` / `ink-soft` / `ink-faint` / `term-*` 走 `ensureContrast` 保底。
- 删除（自研 token）：`ui/css/doc-theme.css` 里 paper/sepia/dark 三套调色板、`ui/css/theme-antd.css` 里 light/dark/reading 三套覆盖块，两文件只留结构变量与组件形态；`ui/css/app.css` 里按主题写死的 `--panel-shadow` / `--float-shadow` / `--dialog-shadow` / `--dock-board`、暖色点阵画布底色、固定选区色、远端徽标黄/红、x11 指示点全部改走 token。
- 调整（工作台层级）：`#tabbar` 与 dockview 标签条从 `var(--paper)` / `var(--paper-2)` 改为 `var(--sidebar)`，活动标签仍升到 `var(--paper)`——改前整屏是同一层 `#1f1f1f`，「背景太黑」且没有层级。
- 修复（图谱画布白板）：`ui/js/nodegraph.js` 原来每帧用 `currentThemeColor('--paper', '#fbf8f1')` 填底，主题变量取不到时退回旧浅纸色，暗色主题下整块画布闪白；改为取不到就不填、留透明由 `.kb-canvas-wrap` 透出。同时 `applyTheme` 广播 `sf-theme` 事件，图谱监听后重绘（切主题不再留旧配色）。
- 调整（迁移）：`ui/js/core.js` 保留 `LEGACY_THEMES`（`light→light-modern`、`dark→dark-modern`、`paper→light-plus`、`sepia→solarized-light`、`reading→quiet-light`），老用户 localStorage 里的主题 id 自动换新。
- 清理（旧色残留）：`ui/css/table-resize.css` 的 `#f4f0e6` 兜底、`ui/css/app.css` 的 `--paper-tint` / `--accent-ink` / `--border` / `--text-dim`、`ui/css/agent.css` 的 `--ink-muted`、`ui/css/listmap.css` 的 `--font-sans`、`ui/js/app.js` 术语表打印页的米黄底全部改中性色或既有 token。
- 调整（描边色）：`--line` 原来取 `panel.border`（Dark Modern 是 `#2b2b2b`），跟 `--paper-2` 几乎同色，输入框、下拉、Mermaid 节点都看不出边界；改为优先 `input.border` / `dropdown.border` / `widget.border`，并加「与 `--paper` 对比度 <1.35 时向 `--ink` 抬 30%」兜底。生成后 Dark Modern `--line` = `#3c3c3c`、`--line-soft` = `#2b2b2b`。
- 调整（Mermaid）：原来深色直接丢给 Mermaid 内置 `dark` 主题，图里是 Mermaid 自己的配色；改为一律 `theme: 'base'` + 从 CSS 变量取 `primaryColor / mainBkg / nodeBorder / clusterBkg / edgeLabelBackground` 等，并监听 `sf-theme` 事件重渲染。flowchart 的描边不吃 `nodeBorder`（`securityLevel: 'strict'` 下 `themeCSS` 会被过滤），改为渲染后给 `.node > rect/circle/ellipse/polygon/path` 直接补 `stroke: var(--line)`。
- 测试：`node tools/test-vscode-themes.js` **20/20**（16 主题变量闭环、正文对比 ≥4.5、结构线 ≥3、生成块染色全覆盖、旧主题名残留扫描、头部注释闭合）；全量 `tools/test-*.js`：15 通过 / 2 失败（`test-terminal-layout` 的「官方 FitAddon / Unicode11 / WebGL」项、`test-remote-server` 加载失败，均与配色无关，改动前即如此）/ 32 个因缺 `jsdom` 跑不起来；无头 Edge 走浏览器预览模式（CDP 9333）逐主题截图，`dark-modern` / `light-modern` / `monokai` 目视通过，16 主题计算样式实测 `#tabbar` = `body` = `--sidebar`、`#main` = `--paper`。
- 未验：真机窗口（本机 `WebView2` 报 `0x800700AA 请求的资源在使用中`，提权进程也没吃到 CDP 环境变量），只有浏览器预览模式的渲染证据；`monokai-dimmed` 未收录。

### X11 字体路径

> 修复：内置 Xorg（Xming）启动时没给字体路径，远端 xterm 报 `cannot load font "-Misc-Fixed-medium-R-*-*-13-120-75-75-C-120-ISO10646-1"`；改为一律带 `-fp` 借 `xserver/fonts`，并把它纳入诊断。

- 修复（xterm 字体报错）：`spawn_xorg` 原来只传 `:N -multiwindow -ac -screen 0 1920x1080x24`，而随包 `resources/xorg` 里**没有 fonts 目录**，Xming 的默认 font path 指向不存在的 `<exe>\fonts\{misc,TTF,Type1,75dpi,100dpi}`。新增 `xorg_font_dir()` / `xorg_font_path()` / `xorg_args()`，一律追加 `-fp "<字体目录>\misc,<字体目录>\TTF,built-ins"`；字体目录优先 `xorg/fonts/…`、回退 `xserver/fonts/…`（同盘已有 412 个 misc 字体，不重复打包）。
- 实测（同一台机、同一个 Xming 6.9）：修前 `ListFonts("-Misc-Fixed-medium-R-*-*-13-120-75-75-C-120-ISO10646-1")` **0 条**（`fixed` / `6x13` 各 1 条，只来自 built-ins）；带 `-fp` 起同一 exe 后同一模式 **4 条**，首条 `-misc-fixed-medium-r-normal-ja-13-120-75-75-c-120-iso10646-1`，另 3 条是 X11 font-set 回退串——xterm 要的 XLFD 命中即不再报错。
- 新增（诊断）：`xserver_diagnose` 多一项「X 核心字体」——`<字体目录>/misc/fonts.dir` 在即 ok 并给出实际 `-fp` 串，缺时直接提示「xterm 会报 cannot load font」。
- 新增（工具）：`tools/x11-font-probe.py`，纯 socket 的 X11 `ListFonts` 探针，可脱离应用核对任意本地 X Server：`python tools/x11-font-probe.py 6000`（默认 6000 与 `fixed` / `6x13` / 上述 XLFD；exit 0 = 全部命中、1 = 有空命中、2 = 连不上）。踩坑：Xming 的 ListFonts 回复头里 count / names_len 是未初始化内存不可信，只能按 payload 的 `len + 串 + pad` 序列解析。
- 清理（资源）：`resources/xorg/font-dirs` 删掉早已不存在的 `C:\Program Files\Xming\fonts\dejavu,cyrillic`，只留 `C:\WINDOWS\Fonts`。
- 测试：`cargo test xserver` **9 passed / 0 failed**（新增 `xorg_args_carry_core_font_path`、`xorg_font_path_borrows_xserver_fonts`）；`cargo check --all-targets` **0 error**（顺手清掉既有的 `src/xserver.rs:432 unused variable: log` warning，`spawn_xorg` 去掉没人用的 `log` 形参）；`node tools/test-x11-forward.js` **13/13**、`node tools/test-xserver-diag.js` **3/3**。
- 未验：真机重启后的远端 xterm 实际显示效果（要重装/重启应用才会用上新参数），以及 `Program Files` 这类带空格安装目录下的 `-fp` 传参（按单个 argv 元素传，理论上不受空格影响）。
- 已知（本轮未改）：`find_adoptable()` 仍会复用外部 / 残留的非 vcxsrv X Server，而 `kill_pid_if_vcxsrv` 只结束 vcxsrv.exe——崩溃残留的旧 Xming 被复用后旧字体问题会延续，需手动结束该进程或重启应用。

## 2026-12-11 · v1.34.0（发行版：VS Code 主题体系 / 无边框标题栏 / tab 归位）

> 本轮发行合入 2026-12-11 的三组改动：① 主题体系整体换成 VS Code 官方 16 套配色；② 去掉系统边框、自绘窗口按钮与菜单行；③ 文档 tab 从标题栏移入编辑区。下面三节是逐项明细。

## 2026-12-11 · v1.34.0 明细（无边框标题栏 + tab 状态圆点）

> 窗口去掉系统边框，菜单并进标题行；文档名与「已保存」文字撤出标题栏，改由 tab 自身承担：当前 tab 抬底色 + 顶部 accent 条，未保存用实心圆点表达。

- 新增（无边框）：`src-tauri/src/main.rs` 窗口构造加 `.decorations(false).shadow(true)`；`ui/index.html` 的 `#tabbar` 标 `data-tauri-drag-region`，双击空白处切换最大化；四边四角 8 个 `.rs-handle` 热区走 `startResizeDragging`，最大化时整组隐藏。
- 新增（自绘窗口按钮）：`ui/js/window-chrome.js` 绑 `#wc-min` / `#wc-max` / `#wc-close`，`onResized` 回读 `isMaximized()` 换图标并同步 `body.is-maximized`；`src-tauri/capabilities/default.json` 补 `allow-minimize` / `allow-toggle-maximize` / `allow-close` / `allow-is-maximized` / `allow-start-dragging` / `allow-start-resize-dragging`。
- 修复（最小化无效）：`tao-0.37.3` 对无边框窗口的 `MINIMIZED` 分支只改内部标志、不落 Win32（`isMinimized()` 为真而 `IsIconic(hwnd)` 恒假）；新增 `#[tauri::command] win_minimize` 直接 `user32!ShowWindow(hwnd, SW_MINIMIZE)`，`#wc-min` 改走该命令。
- 调整（菜单）：`ui/js/menubar.js` 的菜单按钮直接挂在 `#tabbar`（原独立 `.menubar` 行），标签补加速键括号——`文件(F) 编辑(E) 视图(V) 布局(L) 工具(T) 帮助(H)`。
- 调整（tab 语义）：`ui/index.html` 的 `#title-center`（文档名 + 保存态）改为隐藏的 `#doc-meta`，仅留给 AI 上下文与 `aria-live`；`ui/css/app.css` 里 tab 改为 VS Code 口径——活动项 `var(--paper)` 底 + 顶部 accent 条 + 加粗，非活动项 `var(--sidebar)` 底 + `--ink-faint` 字；`7px` 实心圆点只在未保存时亮起，悬停时让位给关闭按钮（关闭按钮也改为仅悬停可见）。
- 调整（X11 胶囊）：`ui/js/terminal.js` 的 `ensureX11Chip` 由 `appendChild` 改为插在 `#tb-winctl` 之前，状态胶囊不再跑到关闭按钮右侧。
- 测试：`node tools/test-vscode-themes.js` **20/20**；`node --check` 覆盖 `window-chrome.js` / `menubar.js` / `terminal.js` / `app.js`；真机 CDP 实测——最大化 `isMaximized()` false→true 且标题在 `最大化`/`还原` 间切换、最小化后 `IsIconic` 为真、tab 三态（未保存/悬停/已保存）计算样式分别为「灰点 + 关闭隐藏 / 点透明 + 关闭可见 / 无点 + 关闭隐藏」。
- 未验：`tools/test-ui-polish.js` 仍需 `jsdom`，本机缺件跑不起来（改动前即如此）。

## 2026-12-10 · v1.33.0

> 4 项交付链增强（3 前端 + 1 后端）：寄存器一键导出 WaveDrom `reg` 位域图源码、文档体检补到 8 类（接口表 ⇄ RTL 端口一致性）、终端一键插入「验证记录」摘录、导出 manifest 附 `sourceStats` 行扫描摘要。

- 新增（寄存器 → WaveDrom `reg`）：寄存器面板「代码」分组多第 7 个按钮 `WaveDrom · reg`（运行时注入，不改 `ui/index.html`），工作区里生成 `<文档名>-寄存器-WaveDrom-reg.json`（写新文件，不动源文档）。产物是 JSON 数组，每寄存器一条 `{name, reg:[{bits,name,attr?}], config:{bits,lanes}}`：段按位号降序、位宽 = 位域高位 − 低位 + 1；`RSVD` / 缺字段名 / 位域空隙合并成一条 `RSVD` 段（不丢位，各位宽合计仍等于寄存器宽度）；`config.bits` = 寄存器宽度、`lanes` 固定 1；`attr` 取字段 access（缺省继承寄存器 access）并大写；数值一律十进制整数、末尾一个 `\n`、不写 `type`（WaveDrom `type` 语义未核实，不编造）。真实文档实测：3 个 `~~~regmap` 块 → **23 寄存器 / 13 个 RSVD 段 / 59 个字段**，产物 **8,136 B**，连续两次导出逐字节相同；没有 regmap 块时不写空文件，toast「当前文档没有 regmap 块」。
- 新增（文档体检第 8 类「接口表 ⇄ RTL 端口一致性」）：交付前体检从 7 类补到 8 类。正文里提到的 `.v` / `.sv` 路径按文档所在目录解析并读取（最多 8 个、单文件 ≤ 2 MB，只在点体检时读；URL、绝对路径、`3.3v` 这类电压值不当文件），与同一文档的「信号 / 方向 / 位宽」接口表逐端口比对，报三组差异：**端口缺失 / 端口未记录 / 方向或位宽不一致**（RTL 行号写进提示文本）。支持 ANSI `module(...)` 头与「行尾注释式端口表」两种形态；参数化位宽（`$clog2` / 宏）记为未知、不参与位宽比对；只认同时含「信号」与「方向 / 位宽」列表头的表格，围栏代码块里的伪表格不算。真实 B 形态夹具 **62 个端口 0 误报**；真实文档（1 行表 vs 62 端口）第 8 组 **63 条**、两次体检结果逐字节相等；无 RTL 输入时仍是原来的 6 组，读不到 RTL 时该组带 `skipped` 原因、不静默消失。文案同步：体检按钮 `title` 改「体检 8 类结构问题（图表 / 断链 / 表格 / 术语 / 资源 / 内部链接 / 端口）」。
- 新增（终端「插入验证记录」）：终端右键菜单多一项「插入验证记录」，把当前终端**最近 N 行**（默认 40，可 1–200）按 `### YYYY-MM-DD HH:MM · 标签` + 空行 + ```` ```text ```` 围栏 + 原文 的模板追加进当前文档；标签取本地 shell 名或 `remote · host`。落点：文档没有 `## 验证记录` 就在文末新建，已有就插到该节最后一条之后（不动其它小节）。一次插入 = 一条撤销记录；连续插入只追加不覆盖；没开文档 / 没开终端 / 终端无可摘录输出时只 toast，正文 0 改动。假 xterm 与真实 xterm 实例均实测 60 行缓冲 → 摘录 40 行。
- 新增（导出 manifest 附 `sourceStats`）：导出 HTML 时生成的 `*.manifest.json` 多一段 `sourceStats`，含 `method`（固定 `line-scan`）与六个标量 `lines` / `chars` / `headings` / `fences` / `images` / `regmapBlocks`，口径是纯行扫描（不排除围栏内内容）、可脱离应用独立复算；与 `source.bytes` / `source.sha256` 复用同一份读盘字节，不二次读盘；**源文件读不到时整段省略，绝不写 0**。两份真实文档实测：`寄存器体系测试.md` = 973 / 24,824 / 6 / 6 / 0 / 3，`SpaceFibre-ECSS-E-ST-50-11C-中文版.md` = 5,883 / 188,374 / 292 / 0 / 99 / 0（与独立复算逐项相等）。
- 修复：**本轮 0 条缺陷修复项**——1.33.0 的 4 项全部是新增能力，`git diff` 的 9 处删除行都是同一位置的行内替换（版本串、旧 toast、旧 title、旧 codeSpec 尾项、`writeExportFile` 调用形态），没有撤销或修补上轮功能；独立验收 verdict = pass，未提交返工单。上一轮遗留的观察项 O-2/O-3/O-4 转下轮（见下条）。
- 测试：Node 全量 **48/48 套 PASS**（`TOTAL=48 PASS=48 FAIL=0 TIMEOUT=0`，exit 0）；`cargo check --all-targets` **0 error**（1 条既有 warning `src/xserver.rs:432 unused variable: log`，非本轮文件）；`cargo test` **116 passed / 0 failed / 7 ignored / 1 filtered out**（`filtered out` 为既有 `changelog_save_keeps_crlf_end_to_end` 跳过，非本轮新增）；6 条既有 `#[ignore]` 真 ConPTY 用例复跑 **6 passed / 0 failed**；qa 独立复跑 **50 项全 PASS**（D.1 14 / D.2 12 / D.3 17 / D.4 7）。`#[tauri::command]` 与 `generate_handler!` 均 **110** 条（main 33 + 模块 77），零新增依赖、零新增联网。改动 5 个文件 **+783 / −9**（`src-tauri/src/main.rs` 151/0、`ui/js/app.js` 146/8、`ui/js/markdown.js` 301/0、`ui/js/regmap.js` 56/0、`ui/js/terminal.js` 129/1）。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.33.0`；`ui/js/app.js` 的 `appVersionLabel` = `v1.33.0`（三处一致）。
- 文档：README 新增 1 张 Mermaid 图（v1.33.0 交付链：寄存器 → WaveDrom `reg` / 体检第 8 类 / 验证记录 / manifest `sourceStats`），体检「7 类」改「8 类」、寄存器导出清单补 WaveDrom `reg`、已知边界补本轮 4 项口径。
- 已知限制 / 未验（本轮如实登记，不阻断发布）：真机（Tauri + WebView2）下点 `WaveDrom · reg` 落盘、导出 HTML 后磁盘 manifest 出现 `sourceStats`、大文档体检耗时（337,828 B + 8 个 RTL 读取）、面板三档宽度（240/320/460 px）下的按钮与长文本换行，均**未验**（jsdom 已验按钮/文案/幂等/反例），见 [`docs/reports/2026-12-10-1.33.0-测试报告.md`](docs/reports/2026-12-10-1.33.0-测试报告.md) §6 U1–U8；「有 regmap 块但 0 寄存器」与「无 regmap 块」暂时共用同一 toast（O-2，下轮区分文案）。
- 范围：本条目只覆盖桌面端 **TechWriter（Windows + WebView2）**。`vscode/` 下的 VS Code 扩展迁移是**并行独立工作流**——它的扩展清单版本号同样写 1.33.0，但与桌面版本号各自独立，**不在本版构建产物内**，其代码与 `VSCode-win32-x64/`、`docs/design/` 全程只读、未纳入本版提交范围。

## 2026-12-09 · v1.32.8

> 内置 Xorg：随包集成 Xorg（Xming 6.9 / Xorg 1.20）作为 VcXsrv 之外的第二套 X Server，无需用户安装；工具菜单去掉 X Server 项，右上角 X11 胶囊即唯一入口。

- 新增（内置 Xorg）：`resources/xorg/` 随包携带 Xorg（Xming.exe + xkb/locale/DLL，约 7.7MB，GPLv2，COPYING 随目录）；启动链顺序为：复用本机已有 X Server → 自定义后端 → **内置 Xorg** → 内置 VcXsrv，前一步失败自动继续兜底。
- 修复（Xorg 启动）：独立 TEMP/TMP 指向应用数据目录、显式 `-logfile`，避免受限环境写 `%TEMP%` 失败；成功后状态栏显示「（内置 Xorg）」。
- 精简（菜单）：删除「工具 → 启动 / 停止 X Server」；X11 启停/状态统一由右上角胶囊承担，设置里的自定义后端/诊断保留为高级入口。
- 诊断：`xserver_diagnose` 增加「内置 Xorg」存在性检查；失败原因仍持久化到 last_error。

## 2026-12-09 · v1.32.7

> X Server 系统性增强：可配置后端 + 一键诊断 + 失败原因常显；公司云桌面拦截随盘 VcXsrv 时可指向 X410/Xming/WSLg。

- 新增（自定义后端）：`xserver_set_backend(cmd, args)` + 设置「X Server（终端 X11）」段；参数支持 `{display}` `{port}` `{log}` `{fonts}` 占位符，留空用 VcXsrv 等价参数；保存并重启立即生效，空值回退内置 VcXsrv。
- 新增（诊断）：`xserver_diagnose` 返回内置 VcXsrv/自定义后端是否存在、临时目录可写、端口监听、日志路径与尾部 40 行；设置里点「诊断」直接展开，不用再翻日志文件。
- 改进（失败可解释）：启动失败原因持久化到 `last_error`，状态栏 X11 胶囊与终端 X11 按钮 title 直接显示；失败后仍可一键重试。
- 启动顺序明确为：复用本机已有 X Server → 自定义后端 → 内置 VcXsrv（每步失败都记录并继续兜底），不再“一次失败就静默”。
- 测试：`cargo test xserver` 7/7；新增 `tools/test-xserver-diag.js` 3/3；前端设置/诊断入口静态校验。

## 2026-12-09 · v1.32.6

> 5 项体验修复：拉面板冻结当前视图（不再变空白）、Git 面板懒加载（启动不再跑 git 命令）、内置 DejaVu/Ubuntu 渲染字体、终端随面板尺寸自适应、X11 失败原因常显。

- 修复（拉伸面板）：不再用 content-visibility:hidden 把正文变空白；拖动开始把正文固定为拖动前像素宽度，文字排版不参与每帧重排，面板变化只改变可见区域，松手恢复并一次收尾。
- 优化（Git 启动卡顿）：`git.js` 的刷新只在 Git 面板可见时执行并加 1.5s 节流；工作区切换只标脏，不再自动 `git fetch/status`（原 onWorkspaceChanged 会拉网络 + 全仓扫描）。
- 新增（渲染字体）：内置 DejaVu Sans / DejaVu Serif / DejaVu Sans Mono / Ubuntu 四套 Linux 字体（离线随包，OFL/Bitstream 许可）；设置 →「渲染字体」切换，落到 `--doc-font-family`，正文/渲染视图即时生效。
- 优化（终端自适应）：台终端 fit 改为 ResizeObserver（panel+body）+ 双帧，补 sash-drag-end / 面板显隐 / 窗口聚焦 / visibilitychange；fit 后贴底，面板尺寸变化不再需要手动拉伸才看到最新输出。
- 改进（X11 可诊断）：启动/停止失败原因保留在标题栏 X11 胶囊与 toast，5s 探测继续；复用外部 X Server 逻辑保留，失败提示可直接改用 MobaXterm/X410 的 X Server。
- 测试：新增 `tools/test-git-lazy.js` 3/3；`test-selection-cv` 5/5（改为固定宽度冻结断言）；字体/设置测试并入 `test-ui-panel-font` 11/11。

## 2026-12-09 · v1.32.5

> 1 项云桌面兼容修复：随盘 VcXsrv 起不来、而 MobaXterm 能用时，复用本机已有的外部 X Server。

- 根因：`find_adoptable` 只认 `vcxsrv.exe`；MobaXterm 的 X Server 占着 6000 时被跳过（日志“非 VcXsrv，跳过”），随后随盘 VcXsrv 在云桌面被策略拦截，于是“MobaXterm 能用、本应用起不来”。
- 修复：`find_adoptable` 改用 X11 setup 握手状态识别；非 VcXsrv 且服务器不需要认证（回 1）时直接复用，停止时不 kill（不误杀别人的 X Server）；内置 VcXsrv 全部尝试失败后再扫一遍端口复用；`TECHWRITER_XSERVER_ADOPT=0` 可关闭该行为。
- 修复（面板圆角）：停靠面板正文由 `.dv-render-overlay > .dock-pane` 单独绘制并叠在 groupview 之上；只给 groupview 圆角时，下两角会被内容层盖成直角。给内容层补 12px 下圆角并 `overflow:hidden`，与卡片同心（真机截图复核）。
- 修复（暗色主题）：背景过黑导致纯黑投影不可见 → 底色整体提亮一档（bg `#141a22` / paper `#202832` / sidebar `#181f27` / dock 底板 `#0f141b` / line `#3d4856`），面板/浮窗/弹窗阴影改为「1px 冷白描边 + 双层深投影」；并修掉知识图谱画布写死的浅色底。
- 修复（编辑区上边圆角）：编辑区隐藏标签栏时，正文 overlay 会盖住卡片上两角；给 `.dock-host-editor` 内容层补 12px 上圆角（其它面板不动）。
- 新增（X Server 状态）：标题栏常显 `#x11-indicator` 胶囊（X11 已开 / 未运行，绿/红点），点击启停；启动时同步并每 5s 探测一次，title 显示 DISPLAY/端口/「复用外部 X Server」等详情，启动失败原因不再只写日志。
- 新增（统一设置 JSON）：界面设置统一存进 `sf-desk-settings` 一个 JSON（字体/字号/面板间隔等），旧 `sf-desk-*` 键首次加载自动迁入；`SF.settings.get/set/all/apply` 供后续设置项复用。
- 新增（面板间隔）：设置 →「面板间隔」下拉（0–12px，默认 **3px**，即历史 12px 间隔的一半），由 `--dock-gap` 驱动；改动即时生效并写入 JSON。
- 修复（赭色/暖色主题）：褐色底色偏暗吞掉低透明度阴影 → 赭色底提亮（`#e8dac2` / 纸 `#fbf4e4`），赭/纸/阅读三种暖色主题补暖色 1px 描边 + 双层投影。
- 测试：`xserver` 单测 **7/7**（新增 auth=0 也识别为 X Server）；真机用假 X Server 占住 6000 验证“复用外部 X Server”日志与状态；Rust 全量 **116 passed / 0 failed / 7 ignored**。
- 版本三处：`Cargo.toml` = `tauri.conf.json` = 1.32.5，`appVersionLabel` = `v1.32.5`。

## 2026-12-09 · v1.32.3

> 4 项交互修复：划词/点击不再让表格位移；超大文档拉面板时冻结正文渲染；字号设置改下拉框（字体样式 + 菜单栏/面板标题/整体界面字号）；「视图 → 面板」勾选与面板实际状态同源。

- 修复（划词表格位移）：删除选择期把 `content-visibility` 切 `visible` 的逻辑与 `body.doc-selecting` 规则。切换会让占位高度↔真实高度互换，表格/图片在文档流里上下位移；`scrollTop` 锚点补偿只能稳住视口、稳不住元素绝对位置。现在选择过程零布局切换，离屏降载（`content-visibility:auto` + `contain-intrinsic-size:auto`）保留。
- 优化（超大文档拉面板）：大于 120KB（约 12 万字符）的文档在 `sf:sash-drag-start` 时记 `min-height` 并挂 `body.sash-freeze`（正文 `content-visibility:hidden`），拖拽期间只重排空壳；`sf:sash-drag-end` 移除并一次收尾，避免每帧重排整篇。阈值避免小文档闪白。
- 新增（字号下拉）：设置「字体大小」全部改为下拉框；新增字体样式（系统默认/微软雅黑/思源黑体/宋体/等宽）、菜单栏字号、面板标题字号、整体界面字号。由 `--ui-font-family` / `--ui-menubar-font-size` / `--panel-title-font-size` / `--ui-font-size` 生效，`localStorage` 持久化。
- 修复（面板菜单勾选）：`dock.js` 新增 `panelList()` / `isPanelOpen()` 与 `sf:panels-changed` 事件，作为面板标题与显隐的唯一事实源；`menubar.js` 打开「视图 → 面板」时实时重建子菜单，不再使用启动时的快照。
- 测试：新增 `tools/test-ui-panel-font.js` 9/9；重写 `tools/test-selection-cv.js` 5/5；Node 全量 46/46（新增 1 套）。
- 版本：`Cargo.toml` = `tauri.conf.json` = `1.32.3`；`appVersionLabel` = `v1.32.3`。

## 2026-12-09 · v1.32.2

> 1 项发布回归修复：v1.32.1 的本地终端「打开即退出 1」并未真正修好——`LocalTerms` 同时实现 `Clone` 与 `Drop`，命令闭包里的 clone 一结束就触发 `Drop` 把整表终端 kill。现在只有 managed state 的原始实例承担退出清理；**真机自测 cmd 与 PowerShell 都能打开并保持交互**。

- 修复（终端根因，`src-tauri/src/local_term.rs`）：P1-01 锁分层后 `LocalTerms` 用 `Arc<Mutex<TermTable>>` 支持 `clone()` 迁入 `spawn_blocking`，同时又保留 `Drop` 兜底清理；`local_term_open` 里的 `state.inner().clone()` 在闭包返回时被 drop ⇒ 日志 `local-term: drop 兜底清理 (1 个终端)` → 刚打开的 shell 立即被 kill，`reap/exit code=1`。新增 `owned` 标记：`Clone` 产生的只是共享句柄（`owned=false`），`Drop` 只对 managed state 原始实例生效；`write` / `resize` / `close` 路径的 clone 同样不再误清理。
- 真机自测（本机 release 构建 + WebView2 CDP，非静态推断）：终端菜单开 cmd → 标签「本地cmd 1×」、提示符 `%USERPROFILE%\Desktop\tech-writer>`；再开 PowerShell → 「本地PowerShell 1×」、提示符 `PS %USERPROFILE%\Desktop\tech-writer>`；两个子进程持续存活，日志无新增 `kill`/`exit`。同次自测还验证了启动即自动开 X Server（监听 `127.0.0.1:6000`，`-fp` 字体路径生效）。
- 测试：新增单测 `local_term::tests::clone_drop_does_not_clean_terminals`（clone drop 不清表、managed state drop 仍清理）；`cargo test --bin tech-writer` **115 passed / 0 failed / 7 ignored**；`cargo check --all-targets` **0 warning**；Node 全量 **44/44 PASS**（本轮未改前端/工具脚本）。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.32.2`；`ui/js/app.js` 的 `appVersionLabel` = `v1.32.2`。

## 2026-12-09 · v1.32.1

> 3 项真机反馈修复：内置 X Server 随应用启动自动开启（端口冲突自动顺延/复用残留 VcXsrv）、补回 X 核心字体（xterm `cannot load font`）；渲染视图单击导致页面下跳（普通单击不再强制 content-visibility 全量布局，切换按锚点做滚动补偿）；本地终端打开即退出 1（PowerShell 初始化加固 + 自动换 shell 兜底）。

- 修复（X11 / MobaXterm 式自动开启）：`xserver` 在应用启动即后台拉起（`main.rs` → `xserver::auto_start`），Remote-SSH 连接前 `ensure_running` 再兜底；不再需要先点终端面板 X11 或手动 `export DISPLAY`。终端面板 X11 按钮启动时会同步真实状态（含复用/顺延后的端口）。
- 修复（端口冲突）：6000 被占用时按 `6000→6019` 顺延；先用 X11 setup 握手判断端口上是不是 X Server——是残留 VcXsrv 就复用（停止时只按 PID 结束 `vcxsrv.exe`，不误杀别的 X Server），不是就换空闲端口；bridge 目标端口由 `xserver::local_port()` 动态给出，`ssh.rs`/`remote.rs` 不再写死 6000。
- 修复（xterm 字体）：v1.29.3 的精简包删掉了 `fonts/`，远端 `xterm` 报 `cannot load font "-Misc-Fixed-medium-R-*-*-13-120-75-75-C-120-ISO10646-1"`。现在随盘补回 `fonts/misc`（含 `fonts.dir` / `fonts.alias`，fixed/6x13/12x13ja 等）、`fonts/TTF`、`fonts/encodings`、`bitmaps/`、`protocol.txt` 等，并显式 `-fp "<dir>/fonts/misc,<dir>/fonts/TTF,built-ins"`；真机 X11 协议实测 `ListFonts(fixed)` / `ListFonts(6x13)` 均命中。
- 修复（渲染视图单击下跳）：`bindSelectionCv` 旧实现 `pointerdown` 就挂 `body.doc-selecting`，普通单击也会把全部 content-visibility 块强制 visible；而 `.doc-selecting` 里的 `contain-intrinsic-size:none` 又清掉浏览器记住的尺寸，于是每点一次页面就跳一段（`点击 → 占位高度变真实高度 → 松开又变回去`）。现在只有真的拖选（移动 >4px）或键盘产生非空选区才挂起；切换时以按下处元素为锚点，按 `getBoundingClientRect().top` 位移反向补偿 `scrollTop`（浏览器 scroll anchoring 已补偿时只补残差）；CSS 只把 `content-visibility` 转 `visible`，保留 `contain-intrinsic-size` 的 `auto` 记忆尺寸。
- 修复（本地终端打开即退出 1）：1.32.0 真机反馈「打开本地终端瞬间显示 `[进程已退出，退出码 1]`，几乎没有任何输出」。两层修复：① **PowerShell 初始化加固**（`local_term.rs`）：原 `-Command` 无条件执行 `[Console]::OutputEncoding=…`，个别机器/ConPTY 版本下控制台句柄不可用会抛 `IOException`，启动期异常让 PowerShell 直接退出 1；现改为逐句 `try{}catch{}`，最坏只退回非 UTF-8，不再带走 shell。② **自动换 shell 兜底**（`ui/js/terminal.js`）：本地终端 3s 内、零输出、非 0 退出时，自动改用另一个白名单 shell（cmd ↔ PowerShell）重开一次并 toast，只兜底一次；退出提示附带 shell 名与「可在终端菜单改用 X」。
- 测试：`tools/test-selection-cv.js` **8/8**（新增「单击不挂起」「4px 拖动阈值」「锚点 rect 补偿」「CSS 不清空 intrinsic-size」）；`tools/test-x11-forward.js` **12/12**（动态端口、启动自动开启、X11 探测复用、字体路径）；`tools/test-local-term-fallback.js` **4/4**（PowerShell 初始化 try/catch、零输出快速退出兜底、只兜底一次、远程终端不触发）；Rust `xserver` 单测 **6/6**、`local_term` 初始化加固单测 **1/1**；Node 全量 **44/44 PASS**；`cargo check` **0 warning**；`cargo test` **113 passed / 0 failed / 7 ignored**（真实 cmd/PowerShell PTY 6/6 另跑）。
- 真机冒烟：用随盘 VcXsrv 1.20.14 + `-fp` 启动，Python X11 客户端实测 `setup_status=1`、`ListFonts("fixed")=1`、`ListFonts("6x13")=1`，用户报错里的完整 XLFD 也能匹配到 `12x13ja`。
- 已知限制：6000 上是**非 VcXsrv** 的 X Server 时会顺延端口、不复用该外部服务器；X11 转发仍依赖远端 sshd `X11Forwarding yes`（被拒时连接与终端正常，只是没有 DISPLAY）。

## 2026-12-09 · v1.32.0

> 3 项前端 + 1 项后端：文档体检补到 7 类（内部链接失配）、寄存器一键导出 SystemRDL 2.0 片段、浮窗关闭后可从「面板 ▾」按原浮态与位置重开；本地终端全局锁拆成三层（P1-01），单条卡在 PTY 背压的终端不再拖住其它终端的命令、关闭与关窗。

- 新增：**文档体检第 7 类「内部链接失配」**（`ui/js/markdown.js` + `ui/js/app.js`）。交付前体检从 6 类补到 7 类，新增两类现在查得出来：
  - `[文字](#id)` 指向渲染后不存在的锚点（交付件「点了没反应」的直接原因）；
  - 同一锚点在文档里被重复定义。
  - 只认渲染后真实存在的落点：标题 id（含重名 `-2` / `-3` 后缀、空标题 `section-N`）、`[[anchor:id|…]]` / `[[n:id|…]]`、`{#id}`、`regmap` 的 `reg:NAME`；行内代码、围栏代码块和图片里的 `#` 不当链接（真实文档 0 误报）。
  - 第 7 组只在有命中时出现，既有 6 组的分组数与条数不变（`tools/test-health-report.js` 的「恰好 6 个分组」断言原样通过）；「复制清单」包含第 7 组且条数与显示一致。
  - 文案同步：体检入口 `title`（`ui/js/app.js:14217`）与体检对话框说明改为「体检 7 类」，`ui/**` 内旧文案 `体检 6 类` 0 命中。
- 新增：**寄存器 → SystemRDL 2.0 片段导出**（寄存器面板「代码」分组第 6 个按钮 `SystemRDL(.rdl)`，走运行时注入，不改 `ui/index.html`）。生成 `<文档名>-系统RDL.rdl`（写新文件，不动源文档）：`addrmap` / `reg` / `field` 三级结构、`regwidth`、`reset`、`desc` 与 `@ 0x…` 偏移；位区间按 `[hi:lo]` 写出，与位域图的 `coverage.segments` 全等。access 只认白名单（`RW` `RO` `WO` `W1C` `W1S` `W1T` `W0C` `W0S` `W0T`），未识别的原值按 `RW` 生成并在文件头汇总处数；缺 `base` / `offset` / 字段名只写注释、不猜值。同一份寄存器定义连续导出两次逐字节相同。
- 新增：**浮窗关闭后可恢复浮态与位置**（`ui/js/dock.js`）。计算器 / AI 助手 / 终端 / 参考浮窗关闭后，在工具条「面板 ▾」勾回该面板会回到关闭前的浮动位置与尺寸（会话内有效，属单步 undo）；重置布局、退出停靠、切换预设都会清掉这条记录；第 4 个浮窗被自动收回时不写记录。停靠布局持久化 schema 仍是 **v7**，不迁移用户已有布局。
- 修复（架构级，P1-01）：**本地终端命令不再被单条卡死的终端拖住**（`src-tauri/src/local_term.rs`）。此前四个 `local_term_*` 命令都在 `spawn_blocking` 里先拿同一把全局锁，再在锁内做 `open` / `write+flush` / `resize` / `TerminateProcess` 与关闭 ConPTY——一条终端卡在 PTY 背压或 ConPTY 握手，其它终端的新建、输入、缩放、关闭以及退出应用都会被拖住。现在拆成「全局表锁只保护 `next_id` 与表项增删」+「每个终端自己的 io 锁 / killer 锁」：阻塞 IO 与 kill 全部在锁外执行，`shutdown_all` 与 `Drop` 也在锁外逐条收尾；关闭仍幂等，命令集仍是 4 个、`generate_handler!` 仍是 108 条、零新依赖。验收口径：`local_term_close` ≤ 2s 返回、其后 `write` / `resize` / 再 `close` 明确返回「本地终端不存在或已关闭」、关窗 ≤ 10s 无残留（真机 E.7c 本轮未验，见测试报告 §5）。
- 测试：本轮**不改 `tools/**`**（队长裁决 R-1.32.0-001：实施方与 qa 一律用工作区外临时脚本，永久断言脚本转 1.33.0）。Node 全量 **43/43 PASS**（`TOTAL=43 PASS=43 FAIL=0 TIMEOUT=0`）；三套关键回归 `test-dock-dom` 28/28、`test-float-ux` 28 pass / 0 fail、`test-ui-polish` 48 pass / 0 fail / 4 skip；`cargo check --all-targets` **0 warning / 0 error**；`cargo test` **108 passed / 0 failed**（7 ignored，按既有口径 `--skip changelog_save_keeps_crlf_end_to_end`）；`cargo test local_term::tests::pty_ -- --ignored` **6 passed / 0 failed**；qa 独立复跑 26/26、19/19、26/26。计数与证据见 [`docs/reports/2026-12-09-1.32.0-测试报告.md`](docs/reports/2026-12-09-1.32.0-测试报告.md)。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.32.0`；`ui/js/app.js` 的 `appVersionLabel` = `v1.32.0`（三处一致）。
- 文档：README 新增 2 张 Mermaid 图（体检 7 类与 SystemRDL 交付链、本地终端三层锁），体检「6 类」改「7 类」、寄存器导出清单补 SystemRDL、本地终端遗留项改写为已修。
- 已知限制 / 未验（本轮如实登记，不阻断发布）：`{#id}` 经当前渲染器不产生独立 DOM id，`[x](#id)` 属已知漏报（转 1.33.0）；`-N` 别名容忍会放过 `#管理信息库-1` 这类真实断链 1 条（转 1.33.0）；`*.rdl` 端到端、三档面板宽、关窗残留与 100ms 级帧指标需真机 GUI，本轮未验（测试报告 §5 U1–U5）。产物**已构建**（2026-12-09，`tauri build --bundles nsis` exit 0），体积 / SHA256 实测值见 [`docs/reports/2026-12-09-1.32.0-发布说明.md`](docs/reports/2026-12-09-1.32.0-发布说明.md) §5。

## 2026-12-08 · v1.31.3

> 面板右键菜单按面板区分 + 远端终端 DISPLAY 无感补齐（`techwriter-server` 1.26.0）。

- 新增：**每个面板有各自的右键菜单**。新增面板级解析（`CTX_PANEL_IDS`），经典布局与停靠布局共用：
  - 终端：新建 PowerShell/cmd/SSH 终端、清空当前终端、复制选中文本；
  - 远程：新建连接、刷新目录、上传/下载、在终端打开、断开；
  - Git：刷新状态、fetch/pull/push、提交、复制分支名/仓库路径；
  - AI：新建会话、AI 设置、关闭面板；
  - 计算器：复制结果、整数/浮点/定点模式、重置窗口位置、关闭；
  - 文件/大纲/图表/标注/术语/寄存器/附录/参考/图谱：沿用各自面板操作；寄存器额外提供「列表视图 / 地址映射视图」切换。
  - 停靠态统一附加「重置停靠布局 / 关闭面板」，不再全部落到通用「应用」菜单。
- 修复（无感 DISPLAY）：**`techwriter-server` 1.26.0** 在 PTY 启动时若 `DISPLAY` 缺失，扫描 sshd X11 转发创建的 `/tmp/.X11-unix/X10+`，自动注入 `DISPLAY=localhost:N.0` 与 `XAUTHORITY=$HOME/.Xauthority`；已有 `DISPLAY`（桌面会话/sshd 已注入）不覆盖。配合 v1.31.2 的连接前自动启动 X Server，用户更新后直接连接即可在 app 终端 `vivado`，无需 export 任何变量。远端 server 版本升到 1.26.0，重连会自动重装。
- 测试：新增 `tools/test-panel-context-menus.js`（静态映射 + jsdom 逐面板菜单断言 13 条）；`test-x11-forward.js` 11 条（新增 remote-server DISPLAY 注入断言）；Node 全量 **43/43 PASS**；`cargo check` 0 warning；`cargo test` 全绿。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.31.3`；`ui/js/app.js` 的 `appVersionLabel` = `v1.31.3`；远端协议/服务端版本 **1.26.0**。

## 2026-12-08 · v1.31.2

> 寄存器折叠默认口径调整 + Remote-SSH 连接前自动启动 X Server（修复 app 终端里 `vivado` 报 DISPLAY 未设置）。

- 调整：**文档寄存器块默认只折叠字段表，位域图保持可见**；设置「寄存器图形 → 折叠字段表时同时收起位域图」勾选后（`body.reg-fold-graphic`）位域图才随字段表一起收起。折叠按钮 title 会说明当前口径；打印/导出始终展开。
- 修复：**app 终端里 GUI 程序报 `Error: Your 'DISPLAY' is not set`**。根因：连接时只在「内置 X Server 已在跑」时才请求 X11 转发；用户先连接、后启动 X Server（或忘了点 X11）时远端会话没有 DISPLAY，techwriter-server 的 PTY 也就继承不到。现在 `remote_connect` 在 SSH 握手后、启动远端 server 前调用 `ensure_x11_forward`：未监听 6000 就自动启动内置 VcXsrv（GLX 优先，失败回退 `-nowgl`），成功后再在会话通道发 `x11-req`；失败只记日志、连接照常。连接 toast 对 off/error 给出明确提示。
- 测试：`tools/test-registers-view.js` 31 条（新增默认不折叠位域图、设置切换、setGraphicFold 持久化、CSS 只在该设置下隐藏位域图）；`tools/test-x11-forward.js` 10 条（新增 ensure_x11_forward 自动启动断言）；Node 全量 **42/42 PASS**；`cargo check` 0 warning。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.31.2`；`ui/js/app.js` 的 `appVersionLabel` = `v1.31.2`。

## 2026-12-08 · v1.31.1

> 修复 v1.31.0 大文档性能优化引入的「文末划词高亮区域异常」。

- 修复：**编辑视图接近文末时划词高亮错位/越界**。机制：v1.31.0 给 `article` 内 figure/table/pre/regmap/公式块加了 `content-visibility:auto`，这类元素即使可见也带 layout/style/paint containment，被跳过时只有 `contain-intrinsic-size` 的占位几何；选区跨过/靠近文末时浏览器按占位高度或裁剪盒绘制选区，高亮框出现偏移、越界或闪烁（WebKit 同类问题：selection 需要能越过 skipped subtree 绘制）。
  - 新增 `body.doc-selecting` 守卫：正文 `pointerdown`（点在链接/按钮/表单控件上除外）与 `selectionchange`（非空且落在正文）时给 `body` 加类，CSS 把上述块临时 `content-visibility:visible` 并清空 `contain-intrinsic-size`；选区清空/离开正文 140ms 后恢复跳过，双击/连选不反复切换。
  - 加类瞬间强制 reflow 并**写回滚动位置**（>1px 才写回），避免占位高度→真实高度造成视口跳动；滚动根按当前停靠/经典态取，不写死 window。
  - 代价只在「存在非空选区」期间付出（选区期间这些块全部参与布局），选区消失即恢复离屏跳过；正文点击链接/按钮/输入控件不触发全量布局。
- 测试：新增 `tools/test-selection-cv.js`（7 条：接线/状态切换/幂等/CSS 回退规则）；Node 全量 **42/42 PASS**；`cargo check` 0 warning。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.31.1`；`ui/js/app.js` 的 `appVersionLabel` = `v1.31.1`。

## 2026-12-08 · v1.31.0

> 8 项 UI 改造（参考 VS Code 面板/编辑器行为）+ X11 GLX 修复 + 大文档拖拽性能优化。团队执行：terminal-agent / chrome-agent / registers-agent / perf-agent + captain 集成。

- 优化：**取消编辑区 dock 组的 30px 标签条**（VS Code `workbench.editor.showTabs=none`），文档标签仍用 app 标题栏 `#tabs`，`已保存/未保存` 由 `#save-status` 在标题栏显示；其他面板标签条与浮窗标题条保留（`ui/js/dock.js`）。
- 优化：**面板阴影分层**——新增 `--panel-shadow` / `--float-shadow` / `--dialog-shadow` / `--term-shadow`（暗色主题单独覆盖），停靠卡片/浮窗/终端/弹窗统一引用；sash 拖拽中禁用过渡与动画（`ui/css/app.css`）。
- 优化：**Ctrl+滚轮按区域路由（VS Code 语义）**：编辑区→编辑区缩放；终端→终端字号（各模块自处理）；寄存器→寄存器字号；正文表格→单表缩放；其他面板不缩放、不劫持滚轮（`ui/js/app.js`）。
- 新增：**寄存器文档块默认折叠**——每个 `.regmap-register` 头部注入折叠按钮（aria-expanded），默认隐藏字段表与位域图，保留名称/地址/标签与摘要；按「文档 path + 寄存器 key」持久化展开态，打印强制展开（`ui/js/regmap-map.js`）。
- 优化：**寄存器面板移除 − / 100% / + 缩放按钮**，保留设置里的寄存器字号滑块与面板 Ctrl+滚轮缩放；新增 `SF.fontSize.setReg(n)/bumpReg(delta)`（`ui/js/font-size.js`）。
- 新增：**寄存器面板「列表 / 地址映射」视图**——按基地址排序的地址空间块（组/表、起止地址、数量、gap 与 0x 刻度、重叠警示、hover tooltip、地址未知区），点击/Enter 跳转到文档对应寄存器表并 flash 高亮；视图选择持久化、空状态提示（`ui/js/app.js`、`ui/js/regmap-map.js`、`ui/index.html`、`ui/css/app.css`）。
- 优化：**计算器在停靠面板/侧栏始终铺满**——`#calc-modal` 两种宿主内 100% 填充，`.calc-body`→`.fpga-pane`→`.win-calc` flex 链路，显示区吃剩余高度、进制/位网格/键盘固定底部，极小面板内容区滚动（`ui/css/app.css`）。
- 优化：**终端 VS Code 式重排**——按实际字号/行高量字宽（缩放后列数正确重算）、按容器 padding 计算行列、resize 后实例高度对齐 `rows×cellHeight`、隐藏标签跳过 resize、`ResizeObserver` 观察终端容器；贴底时最后一行贴可视区底部，上翻时保持视口（`ui/js/terminal.js`）。
- 优化（**SpaceFibre 337KB/3009 行/99 图大文档卡顿**）：`article#doc/#preview` 的 figure/table/pre/`.regmap`/公式块启用 `content-visibility:auto` + `contain-intrinsic-size`（打印回退 visible，导出件不受影响）；文章图片补 `decoding=async`/`loading=lazy`/`draggable=false`；sash/窗口拉伸期间 app.js 只置脏、不测量，拖拽结束一次性收尾（`ui/css/doc-theme.css`、`ui/js/markdown.js`、`ui/js/app.js`、`ui/js/dock.js`）。
- 修复：**X11 下 Vivado 等 Qt GUI 打不开**——内置 VcXsrv 默认开启 GLX（Vivado 2024.2 实测出窗 `Vivado 2024.2@localhost.localdomain`），GLX 初始化失败时自动回退 `-nowgl`（`src-tauri/src/xserver.rs`，新增 2 条单测）。
- 验证：Node 全量 **41/41 PASS**（新增 `test-registers-view` 28 条、`test-render-perf` 36 条、`test-resize-perf` 17 条；`test-terminal-layout` 19 条；`test-calc` 8 条）；`cargo check` 0 warning；`cargo test xserver::` 2 passed。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.31.0`；`ui/js/app.js` 的 `appVersionLabel` = `v1.31.0`。

## 2026-12-08 · v1.30.4

- 修复：**打开 .cir 仍被注入默认电路**——`circuitlab.importText` 现在先调 `clearCircuit()` 清掉 CircuitJS 自带示例电路/上一张电路，再导入文件内容；空 .cir 打开后保持**空白画布**，不再显示默认电路。新建 .cir 模板改为空文件（此前写入 `$ 1 5.0E-6 …` 电压源），`openNew()` 也不再导入默认网表。
- 修复：空 .cir 打开后首次作画无法自动保存——自动保存前置条件由「`savedText` 非空」改为 `baselineReady`（打开/新建完成即置位），空文件用户画的电路能正常写回。
- 验证：新增 `tools/test-circuit-clean.js` 6 条（无默认网表残留 / 新建为空 / 先清空再导入 / 空文件基线 / 自动保存前置 / openNew 空白）；Node 全量 **38/38 PASS**。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.30.4`；`ui/js/app.js` 的 `appVersionLabel` = `v1.30.4`。

## 2026-12-08 · v1.30.3

- 修复：**正文章节表格用 Ctrl+滚轮放大后，一滚动就恢复 100%**——`applyTableZooms` 改为「只加不减」：没有缩放记录时不再移除表格已有的 `zoom`，只有用户把比例调回 100% 时才由 `setTableZoom` 移除；新增会话内兜底 `tableZoomMemo`，localStorage 写入失败或被清理时本次会话仍保持比例（`ui/js/app.js`）。
- 验证：新增 `tools/test-table-zoom.js` 4 条（只缩表格 / 持久化+兜底 / 滚动重绘不抹除 / 复位 100% 才删除）；Node 全量 **37/37 PASS**。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.30.3`；`ui/js/app.js` 的 `appVersionLabel` = `v1.30.3`。

## 2026-12-08 · v1.30.2

- 优化：**寄存器内容改跟「寄存器字号」**——新增 `--reg-scale`（= 寄存器字号 / 12），寄存器面板内 10 处固定 px 字号（组名/元信息/表格名/操作按钮/提示等）由 `--panel-scale` 切换为 `--reg-scale`；面板字号设置提示同步写明「寄存器内容除外」。位域图文字仍由 `--reg-font-size` 控制。
- 修复（补强）：**终端滚动条**——`fitEntry` 在 resize 后除按原位置同步 viewport 外，再 `refresh` 可视区，让 xterm 按新行列数重算滚动条轨道与滑块（贴底保持贴底，否则回到原行）。
- 验证：Node 全量 36/36 PASS（`test-settings-panel` 增 `--reg-scale` 与寄存器内容断言；`test-terminal-layout` 校验 resize 后同步 + refresh）。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.30.2`；`ui/js/app.js` 的 `appVersionLabel` = `v1.30.2`。

## 2026-12-08 · v1.30.1

- 优化：**面板字号覆盖所有面板文字**——新增 `--panel-scale`（= 面板字号 / 13），把文件、大纲、图表、标注、术语、寄存器、附录、参考、远程、AI、计算器、图谱、Git 面板内 115 处固定 px 字号改为 `calc(px * var(--panel-scale, 1))`；编辑区、渲染视图与终端不参与缩放。设置提示同步写明范围（`ui/css/app.css`、`ui/css/agent.css`、`ui/css/git.css`、`ui/js/font-size.js`、`ui/index.html`）。
- 修复：**终端滚动条位置与显示不一致**——resize（拖拽面板 / Ctrl+滚轮字号缩放）后按原位置重新同步 viewport（贴底保持贴底，否则回到原行），标签从 `display:none` 切到可见时补一次重排；保留停靠视图单层滚动（`ui/js/terminal.js`）。
- 验证：Node 全量 **36/36 PASS**（新增 `tools/test-terminal-layout.js` 5 条；`test-settings-panel` 增面板字号范围断言、`test-ui-polish` 图例字号断言兼容 `calc(px * --panel-scale)` 写法）；`cargo check` 0 warning。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.30.1`；`ui/js/app.js` 的 `appVersionLabel` = `v1.30.1`。

## 2026-12-08 · v1.30.0

- 新增：**Remote-SSH 自动 X11 转发（方案A）**——连接时若内置 X Server 在监听（127.0.0.1:6000），在启动远端 `techwriter-server` 的会话通道上、exec 之前自动发送 `x11-req`（`MIT-MAGIC-COOKIE-1` / `single_connection=false` / screen 0）；sshd 接受后为该会话注入 `DISPLAY`/`XAUTHORITY`，远端 server 及其派生的 PTY 终端继承该环境，远端终端里直接运行 `xclock`/`xdpyinfo` 即可，不再需要手动 `ssh -R 6000:127.0.0.1:6000`。服务端回连的 `x11` 通道由客户端 handler 桥接到本机 6000；本机 X Server 未就绪时以 `CHANNEL_OPEN_FAILURE` 即时拒绝（远端不会卡死）。
- 新增：`remote_connect` 结果回传 `x11` 状态（ok / denied / off / error），前端 toast 与远端状态条展示「X11 已转发 / 被拒 / 未启用 / 异常」，终端面板 X11 按钮文案改为自动转发口径（`src-tauri/src/ssh.rs`、`src-tauri/src/remote.rs`、`ui/js/remote.js`、`ui/js/terminal.js`）。

- 修复：**寄存器位域图字体过小**——位域图（`.regmap-seg` 字段名/bit 标注、位号标尺、悬浮标签、泳道高度）由固定 8–9px 改为跟随「寄存器字号」变量 `--reg-font-size` 缩放：默认 12px 时字段名约 10.8px（原 9px）、bit 标注约 9px（原 8px），设置滑杆（10–18px）或寄存器面板 −/+/Ctrl+滚轮可放大到字段名约 16.2px；`ui/css/doc-theme.css` 与设置提示同步（`ui/index.html`）。
- 验证：`cargo check` 0 warning；`cargo test` **104 passed / 0 failed / 6 ignored**（新增 3 条自动用例：协议级端到端 `x11-req → x11 通道 → 桥接回显`、双向桥接单测、状态序列化；另 1 条 `#[ignore]` 真机用例）；Node 全量 **35/35 PASS**（新增 `tools/test-x11-forward.js` 10 条静态回归）。
- 真机：**2026-12-08 实测通过**（192.0.2.10 / RHEL 8.10）：`x11 状态：ok`，远端 `xdpyinfo` exit=0，`name of display: localhost:10.0`、`version number: 11.0`、`vendor string: HC-Consult`（本机 VcXsrv 1.20.14）。详见 `docs/reports/2026-12-08-X11自动转发实现与验证.md`。
- 限制：远端 sshd 需 `X11Forwarding yes`（被拒时状态为 denied，连接本身不受影响）；X Server 在连接之后才启动的会话需重连一次；本机 X Server 未运行时按 `off` 处理、不发 x11-req。

## 2026-12-08 · v1.29.2

- 优化：**停靠面板间隔与圆角**（用户 2026-12-08 口径：先要「间隔和圆角」，再明确「取消间隔中间的线，不是取消间隔」）——`ui/css/app.css:2128-2137` 保留 **12px 面板间隔**（叶视图 `.dv-view` 内边距 6px；vendor 已给 `box-sizing:border-box`，外框尺寸不变，sash 仍落在间隔正中，布局/持久化/拖拽命中均不受影响），同时**去掉间隔里的线**：卡片不再描边（`border:0`），vendor 的 1px 分隔线在**全部 `.dv-view`（含外层容器视图）**上隐藏（`.dock-root .dv-view::before{display:none}`；只隐藏带 `.dv-groupview` 的叶视图时，左右分栏的容器视图仍会在间隔正中画一条线——即用户看到的「间隔中间的线」），只靠 12px 间隔 + **12px 圆角**分隔；**间隔露出「背景板」色** `.dock-root .dv-dockview{background:var(--bg)}`（亮色 `#f5f5f5` / 纸色 `#e8e3d7` / 暗色 `#0e1014`，即 VS Code workbench 底色 vs 编辑器底色的关系），停靠窗像浮在底板上；浮窗（`.dv-groupview-floating`）内部同为 `.dv-view` 结构，用 `:not()` 排除，浮窗零改动；`--dv-border-radius` 仍为 0。
- 验证：新增 `tools/test-dock-cards.js`（C1–C6 静态 + D1–D5 jsdom 计算样式，**11/11 PASS**）；全量 Node **34/34 PASS**。真机实测（WebView2 实际启动，1440×835 @1.5 DPI）：6 个停靠面板在窗口 1440/1400/1200/1024/940 五档与 sash 拖动后 **view/content 的 scrollWidth/scrollHeight 均等于 client 值（0 溢出、0 新增滚动条）**，编辑区滚动条保持原样。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.29.2`；`ui/js/app.js` 的 `appVersionLabel` = `v1.29.2`；`ui/index.html` 的 `#app-version`/`#help-version` 静态值按用户要求继续保留 `v1.26.0`（运行时由 `loadAppVersion()` 覆盖）。
- 未验：**本机真机目视**（`sf-desk.log`：WebView2 创建失败 `0x800700AA 请求的资源在使用中`，回退 `%TEMP%` 拒绝访问 → panic，应用无法启动）；本节视觉结论来自真实 dockview DOM + 真实 `ui/css/app.css` 在 Edge（与 WebView2 同内核）下的渲染截图，非真机截图。

## 2026-12-08 · v1.29.1

- 修复：**浮动窗视觉与 UX**（基线 1.29.0；实现 t21 + 收口 t24，qa t22/t25 条件性 pass）——容器 **12px 圆角** + 标题栏上两角 / 内容下两角 **11px 同心**（= 12 − 1px 描边）；容器 `overflow:visible` **不再裁切手柄**，8 向手柄命中恢复（边 **8px** / 角 **12×12**，±4px 外偏）；`FLOAT_INSET=16`（停靠区坐标，四边一致）+ `FLOAT_STACK_STEP=32` 层叠带回绕；新增 `dockArea()` / `toDockRect()` **统一四路径坐标**（消除 48/32/8px 错位与可被 clamp 到 0 间隙的问题）；× 视觉 18×18、命中 **24×24**（`::before{inset:-3px}`、z-index 1000），按住 × 拖动 **≥4px 不误关**；标题栏注入 `.dock-float-name` **显示面板名**；活动浮窗 `data-float-active` + accent 描边/名称 **活动态强调**；关闭 toast 改「可从『面板 ▾』重开（回到停靠网格）」；第 4 浮窗 toast「最多 3 个浮窗，已收回最早的『X』到停靠网格」；阴影改双层轻投影；spaced 主题护栏与死变量注释。`ui/vendor/**`、停靠几何 / 持久化 schema v7 / 本地终端 0 改动。
- 测试：新增 `tools/test-float-ux.js`（D1.1–D1.10 可计算项）并同步 `tools/test-ui-polish.js` **8 条断言口径**（圆角 8→12px、标题栏上圆角变量 11px、`FLOAT_INSET=16`/`dockArea()`、`FLOAT_STACK_STEP`、标题栏 `padding-right:36px`、jsdom 圆角 12px 等）；全量 Node **33/33**、`test-float-ux` **26 PASS / 2 SKIP / 0 FAIL**（28 项；SKIP 为 jsdom group 解析限制，真机 V7 目视）、`test-dock-dom` 28/28、`test-ui-polish`/`test-ui-chrome` PASS、`test-settings-panel` 6/6、`test-markdown-ext` 38/38、`render-view-verify-fix` PASS。qa 验收报告：`docs/reports/2026-12-08-浮动窗间距与圆角验收报告.md`（verdict = pass（条件性））。
- 版本：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.29.1`；`ui/js/app.js` 的 `appVersionLabel` = `v1.29.1`；**`ui/index.html` 的 `#app-version`/`#help-version` 静态值按用户 2026-12-08 要求保留 `v1.26.0`**（运行时由 `loadAppVersion()` 覆盖，**不再列为待办**）；新增发布说明 `docs/reports/2026-12-08-1.29.1-发布说明.md`。
- 未验（**环境阻断：沙箱禁命名管道，无法创建 WebView2**，故为条件性 pass）：真机目视/交互 **V1–V9**（圆角类别/8 向手柄/同心/四边 16px/阴影不被裁/1024×700 多浮窗/活动态/× 优先级/拖 × 不误关）、GUI 门禁 `gui-smoke`/`gui-selftest`/`gui-dock-gates`/`gui-dock-perf`/`gui-local-term`、性能帧指标（移除 `contain:paint` 后）均未执行；未伪造截图或 UIA 证据。
- 构建：v1.29.1 **待构建** —— 体积与 SHA256 由构建流水线 `Get-Item`/`Get-FileHash` 实测回填（本条目与发布说明不预填）；复现命令见 `docs/reports/2026-12-08-1.29.1-发布说明.md` §5。
- 回归：`RENDER-SCROLL-2026-12-07` 仍 **OPEN**（1.28.1 条件性修复）；须在 **2026-12-14 前**完成补验，逾期 **1.30 不得发版**且该回归不得关闭。

## 2026-12-07 · v1.29.0

- 优化：**图谱连线图例可读性**（`ui/css/app.css:1721-1726`、`ui/css/doc-theme.css:13/29/45`）：文字 11px→12px、`--ink-3`（此前全仓未定义）→ `var(--ink-soft)`；背景硬编码 `rgba(255,253,248,.88)` → `var(--paper-2)` 并加 `@supports` 兜底；三主题补齐 `--ink-2`/`--ink-3`；WCAG 文字对比度亮 6.69:1 / 暖 6.75:1 / 暗 7.06:1（≥4.5:1），结构线段 3.3/3.5/4.4:1（≥3:1）。
- 优化：**浮动框圆角与间距**（`ui/css/app.css:2097-2100`、`:2141-2147`；`ui/js/dock.js:30`、`:549-550`、`:750-756`）：标题栏上圆角显式 8px（不动全局 `--dv-border-radius:0`）；容器改双层阴影 `0 10px 28px …,0 2px 6px …`；`FLOAT_INSET=8` 四边内缩、重叠时 +12px 重试（≤3 次）；只改渲染/恢复落点，持久化结构与 schema v7 未动。
- 优化：**控制面板 6→5 段**（`ui/index.html:480-524`）：工作区 / 视图 / 外观（背景图收进 `<details>` 默认收起）/ 布局与工具 / 设置与帮助；新增 `#rb-state-view`/`#rb-state-theme`/`#rb-state-dock` 三处状态文案；原有 11 个功能 id 全保留（超集 + 白名单，pm 附G 裁决 A），控件总数不减少。
- 优化：**帮助信息补全与显示**（`ui/index.html:1500-1630`、`ui/css/app.css` `.help-kbd`/`.help-toc`）：帮助 10 段、`kbd.help-kbd` 29 个、快捷键 ≥22 条、目录 7 项；更新日志折叠进 `<details class="help-changes">` 默认收起；补齐 `Ctrl+Alt+1…6` / `Ctrl+Alt+←/→` / `Ctrl+Alt+0/M/F/R` / 终端 2 条 / `Alt+←` 等原缺失条目。
- 修复：**浮动框关闭防误触**（`ui/css/app.css:2150`、`:2141-2147`；`ui/js/dock.js:1017-1078`）：浮动态标签 X 隐藏（`display:none!important`）；标题栏注入 hover / focus 才可见的 18×18 关闭按钮（初始 `opacity:0;pointer-events:none`，标题栏 `padding-right:30px`，与拖动区净空 ≥8px）；关闭后 toast 提示可从「面板 ▾」重新打开，保留右键「关闭此浮动组」兜底；undo 记 1.29 观察项（本轮不宣称该能力）。
- 变更：**取消顶层 #appbar，顶部 92→40px 单行 titlebar，文件信息进原生标题栏**（`ui/css/app.css:26-27`、`:99/124/134/312/327/752/912/926`；`ui/js/dock.js:29/337/540`；`ui/js/app.js:1301-1315`；`ui/js/api.js:214`；`src-tauri/capabilities/default.json:6`）：删除 `#appbar`/`.brand`；`#tabbar` 升级为全宽单行 titlebar（`--chrome-h:40px`，`DOCK_TOP=40` 同源，功能性 `92px` 命中 0）；控件 id 全部保留并迁入，`#doc-path`/`#doc-author` 迁到 `.doc-foot`；`setDocTitle`/`flushDocTitle` 统一 `document.title` 与原生窗口标题（`<标题> — TechWriter`、未保存 `*` 前缀、远程 `远程：…`、>120 字符截断）；**新增窗口标题写权限 `core:window:allow-set-title`**（仅 1 条 capability，不新增依赖/命令）。
- 验证：Node 全量 **32/32**（既有 30 + 新增 `test-ui-polish`/`test-ui-chrome`）；`test-ui-chrome` **27/27**（连跑 2 次 exit 0）；`test-ui-polish` **40/0/4skip**；`test-dock-dom` **28/28**；`test-settings-panel` **6/6**；`test-markdown-ext` **38/38**；`render-view-verify-fix` **PASS**（1.28.1 渲染滚动修复未回归）；`render-view-diagnose-dom` 停靠/wysiwyg 滚动容器 `#workspace:auto`；`render-view-diagnose-app` A1–A4 PASS、0 未捕获异常。qa 报告：`docs/reports/2026-12-07-UI打磨5项验收报告.md`（静态门禁全绿，真机项按条件性未验）。
- 未验（**环境阻断：沙箱禁命名管道，无法创建 WebView2**）：真机视觉 F2.5 控制面板 1440×900 首屏 + `gui-selftest`、F2.6 三主题截图、F2.7 真机拖拽 200px×3 与 hover 关闭、F2.9 原生标题 UIA/GetWindowText 三态；⑤「关闭后可从『面板 ▾』重开、面板计数恢复」功能性真机验证；窄窗（≤760/1024）无横向溢出与行内不重叠、帮助目录锚点滚动与更新日志限高；QF-5 `gui-dock-gates` 真机首跑基线（脚本无硬编码高度，按 `vh=innerHeight−40` 重算，宽度 780/684/492/440 不变）；GUI 门禁 `gui-smoke`/`gui-selftest`/`gui-dock-gates`/`gui-dock-perf`/`gui-local-term` 未跑。回归项 **RENDER-SCROLL-2026-12-07 仍 OPEN**：须在 1.29.0 发布后 **7 日内**完成补验；逾期则 **1.30 不得发版**，且该回归不得关闭。
- 构建：v1.29.0 **待构建** —— 体积与 SHA256 由构建流水线 `Get-Item`/`Get-FileHash` 实测回填（本条目与发布说明不预填）；复现命令见 `docs/reports/2026-12-07-1.29.0-发布说明.md` §5。

## 2026-12-07 · v1.28.1

- 修复：**停靠布局下渲染视图无法正常操作**（1.28.0 回归，源自 `f4882a0` 停靠重构）——停靠态编辑区失去滚动容器，渲染视图正文被宿主 `overflow:hidden` 裁掉、滚轮无目标；锚点/链接跳转、切换视图后的位置保持、粘性标题、阅读进度与自定义滚动条仍写死 `window`，在停靠态全部失效。修复：恢复 `body.dock-mode .dock-pane-body>#workspace{overflow:auto}`（等价 1.27 行为）+ 新增滚动根抽象（`scrollRoot`/`scrollTop`/`scrollMax`/`scrollToY`/`scrollOriginY`/`bindScrollRoot`）+ 停靠启停重绑滚动监听 + `applyViewChrome` 改 `classList` + dock 工具条新增常驻「渲染/源码/并排」分段入口；3A（固定 tools 组激活 control）按 pm 附D.2 裁决回滚，保留 3B 工具条视图入口。
- 修复：**停靠态大纲/锚点/脚注/图片定位跳转"跳过头"**——`scrollToElement()` 未减编辑区面板原点，目标标题被顶栏遮住；改用 `scrollOriginY()` 计算内容坐标。
- 测试：Node 全量 **30/30**；`tools/test-dock-dom.js` **28/28**；`tools/render-view-verify-fix.js` PASS；`render-view-diagnose-dom` 停靠/wysiwyg 滚动容器 = `#workspace`（1.27 基线对照不变）；`render-view-diagnose-app` 视图切换 A1–A4 PASS、0 未捕获异常。
- 未验（**环境阻断：沙箱禁命名管道，无法创建 WebView2**，故为条件性验收）：真机交互 V-02/V-03/V-04/V-06/V-07/V-13/V-14/V-15；`gui-render-matrix.js` 的 B6/V-09/V-10/V-11/E3（**断言已实现、未执行**）；性能 P-01…P-05（用户"切换慢"的定位结论暂记「未定位」，转 1.29 专项）；GUI 门禁 `gui-smoke`/`gui-selftest`/`gui-dock-gates`/`gui-dock-perf`/`gui-local-term`。回归项 **RENDER-SCROLL-2026-12-07 保持 OPEN**，1.29 首周补验后由 pm 书面转正。
- 构建：v1.28.1 由 **`ea49343`** 构建；体积与 SHA256 构建后 `Get-Item`/`Get-FileHash` 回填（本条目与发布说明不预填）。

## 2026-12-07 · v1.28.0

- 新增：**停靠布局重构**（重写 `ui/js/dock.js` 的 dockview 8.11.1 封装，修掉拖动/交互卡顿与布局质量问题）：`defaultRenderer:'always'` **常驻渲染**，16 个面板节点全程 connected，删除 600ms `sweepDetached()` 巡检与 `#dock-stash` 暂存区；**拖拽/缩放进行中 0 次持久化写入**（`onDidDrop` 后 300ms 防抖，结束时只写 1 次，`toJSON()` 不进 layout change 同步路径）；六组骨架 `g-nav`/`g-data`/`g-editor`/`g-term`/`g-tools`/`g-assets` = 4/4/1/2/3/2 共 **16 面板**（构建顺序列优先：nav→editor→tools→data→term→assets，尺寸走 `initialWidth`/`initialHeight`，`#tabbar` 停靠态保留、dock 区从 92px 起铺到底、sash 为覆盖层不占布局）；工具条 6 项（`面板 ▾` / `预设 ▾` / `重置布局` / `最大化·还原` / `浮动·收回` / `退出停靠`），`Ctrl+Alt+R` 重置；**3 套预设**（`writing` 写作 / `proof` 校对 / `coding` 编码，手工调整后标 `custom`）；浮动组上限 3 个、恢复时按当前视口 clamp；持久化 schema **v7**（`sf-desk-dock-layout`：`preset`/`grid`/`floats`/`hidden`/`maximized`，v6 旧布局备份到 `.bak` 后按默认重建，关掉的面板按 `hidden` 补齐不整包丢弃）；退出停靠 **16 面板完整还原**原三栏位置、`.dv-*` 残留 0；四档几何实测 1440/1280/1024/940 → 编辑区 **780/684/492/440**（±3），940×600 下 **16/16 标签可达**（13 直接 + 3 经 `▾` 下拉）。
- 新增：**本地终端 cmd / PowerShell**（后端 `src-tauri/src/local_term.rs` + `portable-pty` 0.9，前端 `ui/js/terminal.js` 双通道：本地走 `local_term_*`、远程走既有 SSH 通道，同一套标签/缩放/关闭）：没有 SSH 也能开终端，菜单可新建 **PowerShell** 或 **cmd**；cmd 启动即 `chcp 65001`、PowerShell 设 UTF-8 输出编码，`echo 你好` / `echo 中文测试` 不乱码；多标签并存互不污染（20 次随机切换缓冲不丢）、随窗口 resize 重排、`exit 3` 显示「[进程已退出，退出码 3]」并给标签 `.exited` 与 toast；关闭活跃标签后子系统仍可用；应用退出 `shutdown_all` **清理全部子进程**（实测 cmd/PowerShell pid 全部消失、无 `tech-writer`/`msedgewebview2` 残留）；不支持的 shell 给可读错误（`不支持的 shell：bash（仅支持 cmd / powershell）`）、cwd 不存在回退主目录。
- 修复：标签切换/拖拽期间的面板父链搬迁（旧实现每 600ms 巡检搬节点，导致标签点开空白、drawio/电路 iframe 重载）—— 常驻渲染后父链变更 **0 次**、iframe 重载 **0 次**；编辑区组同时承载 `#workspace`/`#viewer-pane`/`#drawio-pane`/`#circuit-pane`。
- 文档：README 新增「停靠布局」与「本地终端」两节，安装/下载段与「版本与反馈」按 v1.28.0 收口（体积与 SHA256 标「待构建」+ 复现命令，构建后回填）；新增 `docs/reports/2026-12-07-1.28.0-发布说明.md`；CHANGELOG 本条目。
- 测试：停靠 `tools/test-dock-dom.js` **28/28**、`tools/gui-smoke.js` **29/29**、`tools/gui-selftest.js` **31/31**（停靠布局**已验收完毕（pm sign-off）**；发布门禁 3 项全清），四档几何与 940×600 16/16 标签可达实测通过；本地终端 `tools/gui-local-term.js` E.1–E.8 全过（E.6 退出清理 pid 无残留），**qa 验收 pass**；全量 Node 回归 **30/30 套**、`node --check` 5/5、`cargo check` exit 0 零 warning。详见 `docs/reports/2026-12-07-停靠布局重构测试报告.md` 与 `docs/reports/2026-12-07-本地终端测试报告.md`。
- 构建：**v1.28.0 待构建** —— 体积与 SHA256 由构建流水线 `Get-Item`/`Get-FileHash` 实测回填，本条目与发布说明均不预填；复现命令见 `docs/reports/2026-12-07-1.28.0-发布说明.md` §4。
- 遗留：P1-01 本地终端全局锁跨阻塞 PTY IO（`local_term_*` 与 `shutdown_all` 共用一把锁）—— 仅 devtools 直调 API 路径可达，**下轮必修·架构级**；E.9 Remote-SSH 连接场景与 SFTP 降级模式**无环境未验**（发布后补验，失败按 P0 返工）；1.27 继承 P1（DEF-03 标签切换帧指标、DEF-04 sash 帧边缘项、drawio 文本提交人工抽查、≥1920 列宽、`--ink-2` 空 token）继续记录。

## 2026-12-07 · v1.27.0

- 新增：**regmap → UVM RAL 子集导出**（寄存器面板「代码」分组新增 `UVM · RAL(.sv)` 按钮，产物走既有导出通道写新文件）：`package` / `uvm_reg_block` / `uvm_reg` / `uvm_reg_field` 四层；access 只认白名单（`RW` `RO` `WO` `W1C` `W1S` `W1T` `W0C` `W0S` `W0T` `RC` `RS` `WRC` `WRS` `WC` `WS` `WSRC` `WCRS` `W1SRC` `W1CRS` `W0SRC` `W0CRS`，未识别按 `RW` 并在文件头记原值与处数）；`RSVD` 与地址空隙不建字段，真实字段（如 `TX_FIFO.DATA`）保留；寄存器严格宽于 64 位时只加 `UVM_REG_DATA_WIDTH` 注释、不拆分；缺 `base` / 缺 `offset` 写注释不猜值；同一文档两次生成逐字节相同。
- 新增：**文档体检**（右键「文档 → 文档体检」，链接/图表面板头另有按钮）：6 类结构问题汇总为一屏可复制的分组 Markdown —— `/ref{}` 断链、图表缺题注、图未被引用、表格列数不齐、术语未使用与别名冲突、资源缺失（每个目录只查一次）；断链一类与「复制评审清单 → 断链」共用同一函数，两处条数恒等；空分组整节省略。
- 新增：**AI 回答附文档出处**：回答末尾的「出处：」条目渲染为可点击按钮（`path#anchor`），当前文档优先按 `#id` → 图表锚点 → 标题文本跳转，跨文档走既有打开通道，找不到必须提示不静默；没有出处时显示「未引用」；引用格式要求只追加在用户消息里，不改 `systemPrompt`。
- 新增：**工作区快照附「可引用锚点」节**（`## 可引用锚点`，位于「文档索引」之后）：每篇文档一行，收集正文 `{#fig:}` / `{#tab:}` / `{#sec:}` 与 regmap 的 `#reg:NAME`，单文档最多 8 个、整节最多 200 行，无锚点文档不出行。
- 修复：**工作区快照标题扫描跳过代码围栏**（反引号围栏与波浪线围栏，长度不同不互相闭合）：围栏内的伪标题、伪锚点不再进入快照。
- 文档：README 寄存器手册补 UVM RAL 导出，新增「交付前体检与验证侧交付」一节（含 Mermaid 流程图），版本段与下载段按 v1.27.0 收口；CHANGELOG 本条目；新增 `docs/reports/2026-12-07-1.27.0-发布说明.md`。
- 测试：新增 `tools/test-uvm-ral.js` 20/0、`tools/test-health-report.js` 22/0、`tools/test-agent-citations.js` 18/0（合计 60 条断言）；全量 Node 回归 30 套 30/30 exit 0（FAILED_COUNT=0）；`cargo check` exit 0 且 0 warning；`cargo test agent::tests` 9 passed / 0 failed（含新增 `workspace_snapshot_lists_anchor_keys`）。详见 `docs/reports/2026-12-07-1.27.0-测试报告.md`。
- 构建：**v1.27.0 待构建** —— 体积与 SHA256 以构建流水线实测回填，本条目与发布说明均不预填；复现命令见 `docs/reports/2026-12-07-1.27.0-发布说明.md` §4。

## 2026-12-07 · v1.26.0

- 新增：**停靠布局**（dockview 16 面板：左标签组 / 编辑区 / 底部终端 / 右标签组）：标签组、浮动组（可拖动缩放）、布局 JSON 持久化与完整性校验（缺面板自动重建默认布局）、退出停靠完整还原三栏；媒体预览（PDF/图片）随编辑区搬入 dock 并铺满。
- 新增：**评审清单一键导出**：右键「文档 → 复制评审清单」，把标注（引用/笔记/章节）、未决提示块、剧透、断链引用汇总为分组 Markdown。
- 新增：**导出 HTML 附交付基线 manifest**：同目录 `<文档名>.manifest.json` 记录 appVersion、生成时间、源文件与 HTML 的 sha256、git 提交/分支；旁挂件写失败不影响导出。
- 新增：**Remote-SSH 断线收敛**：前端订阅 `remote-status`，远端 server 消失/连接被回收时标记已断开、关闭该会话终端并把连接列表放回，不再假装在线。
- 修复：**启动期 TypeError**：`applyViews()` 用 `$('.activity[data-view]').forEach`（`$` 返回单元素）导致启动中断 `bindUI` 及后续初始化，表现为后续操作报 null。
- 修复：**PDF 打不开**：asset 协议 iframe 无 Range 响应，Chromium 内嵌阅读器白屏；改为先 fetch 字节再挂 `blob:` URL（2.4 MB / 9 MB 真实文档、中文/空格/特殊字符路径实测均可渲染），关闭标签回收 blob，「重新加载预览」重新取字节。
- 修复：**CSV/TSV 打不开**：前端 `supported`/`CODE_EXT` 与后端 `TEXT_EXTENSIONS` 三处白名单补齐，按代码视图打开。
- 修复：**时序图**：顶层 `assign`（逻辑图）不再产出 `width="NaN"` 坏图，改为可读占位；主题切换/刷新重建 figure 时把图号、锚点与题注搬到新节点，未编号图补号且不冲突。
- 修复：**停靠布局稳定性**：退出停靠完整还原、非活动标签面板节点不脱管、标签激活重挂载（点开不再空白）、浮动组后布局少面板（完整性校验丢弃重建）。
- 测试：Node 回归 27 套 0 失败；jsdom 停靠回归 10/10；真 GUI 自测 31/31、冒烟 29/29、PDF 场景矩阵 14/14；`cargo build --release`、`tauri build --bundles nsis` 通过。截图见 `docs/reports/images/1.26-*.png`。

## 2026-12-06 · v1.25.1

- 新增：**终端与计算器进左侧栏**。活动栏新增「终端」「计算器」两项；终端首次切到该视图自动停靠侧栏，`⇅` 可在侧栏/底部之间切换；计算器侧栏内嵌同一套整数/浮点/定点面板，`浮动` 可放回浮窗。
- 新增：**终端 dock 上拉与浮动窗口**。底部面板顶部 6px 抓手向上拖拽增高（120px–72vh，`sf-desk-term-h` 持久化，拖动中实时 refit）；`⧉` 脱离成可拖动、右下角可拉伸的浮动窗口（位置/尺寸记忆），再点收回 dock。
- 新增：**多语言语法高亮**。vendor 离线 highlight.js 11.11（common 子集，127 KB）+ 主题桥接 CSS（随 `data-theme` 切换）；代码视图优先 hljs（Verilog/SystemVerilog 保留自研规则），Markdown 预览的围栏代码块自动着色；`CODE_EXT`/`codeLangOf`/文件树白名单扩到 40+ 扩展名。
- 修复：**代码视图行号叠字**（用户报的「行号 1~99 重叠」）。`#code-lines` 复用 `.line-numbers` 但缺 `white-space:pre`，数字被当普通文本折行成「1 2 3 / 4 5 6」；补规则并与代码区行高、内边距对齐。源码视图 `paintGutter` 另加防护：面板未布局（`clientWidth<1`）时放弃绘制并置脏，等可见后重算。
- 修复：**代码文件打不开**。`.py/.js/.ts/.rs/.go/.json/.yaml/.sql` 等此前被两处白名单拦住（前端 `workspace.js` 的 `supported`、后端 `read_doc` 的 `TEXT_EXTENSIONS`），补全后可在文件树直接打开并按语言高亮。
- 修复：**本地 PDF 直开与回退**。内嵌预览下方新增「重新加载预览」「用系统默认程序打开」（`open_path`）；远端 PDF 明确提示先下载，不再渲染乱码。
- 修复：页脚与帮助弹窗版本号写死 `v1.14.1`，改为当前版本。
- 测试：`node --check` 6 个前端脚本 exit 0；Node 回归 26 套 0 失败（test-remote 30/30、remote-contract 8/8、remote-server 18/18）；结构自检 19/19；`cargo build --release` exit 0。GUI 实测：活动栏两项、终端侧栏/浮窗、`.py` 高亮、Markdown 围栏高亮、PDF 内嵌直开、行号逐行对齐（截图见 `docs/reports/images/`）。

## 2026-12-04 · v1.25.0

- 新增：**远程 SSH 工作区（Remote-SSH v1）**。SSH 连接后自动探测远端平台（Windows x64 / Linux x64），经 SFTP 把 `techwriter-server` 上传到 `~/.techwriter-server/1.25.0/`（Unix 置 755）并以 `--stdio` 启动，读首行 `server/hello` 校验 `protocol=1` 与本机版本 `1.25.0`；平台不支持、上传或握手失败都给出可读原因。
- 新增：**远端工作区文件操作**。NDJSON JSON-RPC 走 SSH exec channel，命令 `remote_fs_list/stat/read/write/mkdir/rename/remove/exec`：读上限 8 MiB，写带 `baseMtime`/`baseSize` 冲突检测（不匹配先返回冲突、`force` 才覆盖），`exec` 客户端 30 s 超时；编辑器远端标签沿用 `remote://` 路径，`Ctrl+S` 走远端保存。
- 新增：**远端终端（PTY）**。`remote_term_open/write/resize/close` + `remote-term` 事件流；底部 xterm.js 面板支持多标签、新建/关闭、随窗口 resize、主题跟随 `data-theme`。Windows 远端默认 `powershell.exe -NoLogo`，Unix 用 `$SHELL`（回退 `/bin/bash`），ConPTY 的 `ESC[6n` 应答原样透传。
- 新增：**端口转发**。`remote_forward_add/remove/list` 基于 SSH direct-tcpip：本地 `127.0.0.1:<port>`（0 为随机端口）→ 远端 `host:port`；添加前先探针验证远端可达，每一连接单独开通道并双向桥接，删除即释放监听。
- 修复：Windows 远端绝对路径解析。`C:/…` 盘符路径与 UNC 路径不再被当成相对路径拼到 home 下（含单测覆盖）。
- 降级：`remote_connect` 失败（server 缺失、上传/启动失败、hello 版本不匹配、远端平台不支持）时自动回退原有 SFTP 浏览/上传下载/编辑保存，面板显示失败原因，旧路径未删。
- 构建：随安装包分发两份 server —— `techwriter-server-windows-x64.exe`（903,168 B，SHA256 `6DD4A837A58C166317E2222057161216F357668D060BCE2940B45D740D88936E`）与 `techwriter-server-linux-x64`（1,534,112 B，musl 静态，SHA256 `FC91077B0EC2B8FFE9DD39906AF2DB6046F681CFFA1C2496381B6C006613CD7E`），落在 `src-tauri/resources/techwriter-server/`，`tauri.conf.json` 的 `bundle.resources` 映射为 `techwriter-server`。
- 安全：SSH 密码/口令不落盘；主机指纹 TOFU（首次确认）与指纹变化阻止连接沿用；启动 server 只走参数化 exec，远端路径仅由 home 与固定片段拼成，拒绝引号/换行。
- 测试：协议与服务端进程 E2E 18/18（`tools/test-remote-server.js`）；客户端 `cargo test` 90 passed / 0 failed（另 1 条既有 CHANGELOG EOL 用例在修复后单独通过）；门控 `remote_ssh_e2e` 通过（SSH 认证 → 平台探测 → SFTP 上传 → exec 启动 → hello → fs 冲突不写盘 → term 回显 → direct-tcpip 回显 → 断开清理）；前端 `tools/test-remote.js` 30/30、`tools/test-remote-contract.js` 8/8；Node 回归 26 套 289 项 0 失败；`cargo check --all-targets` exit 0。未覆盖项照实标注：真实 OpenSSH sshd（用 ssh2 测试服务 + TCP 桥替代）、Linux 实机运行、真实 GUI 像素级。详见 `docs/reports/2026-12-04-remote-ssh-测试报告.md` 与 `docs/reports/2026-12-04-1.25.0-发布说明.md`。

## 2026-12-03 · v1.24.0

- 新增：悬浮工具条加「字」「底」两个取色器，只作用于选中文字的前景色 / 背景色；颜色以 `<span style="color: …; background-color: …">` 内联 HTML 写回 Markdown，导出与往返保留。
- 新增：`Ctrl+滚轮` 悬停在正文表格上时只缩放这张表（50%–200%），按「文档 + 表序」写入 localStorage；鼠标不在表格上时仍是整界面缩放。
- 测试：新增 `tools/test-color-span.js`（5 项，颜色 span 序列化）；表格结构（12 项）与 CSV（13 项）回归不受影响。
## 2026-12-03 · v1.23.0

- 新增：表格结构编辑（右键「表格」分组）——在下方/上方插入行、删除行、在右侧/左侧插入列、删除列；表头行不可删、至少保留一行/一列；新单元格 `<br>` 占位，改完由 Turndown 序列化回 Markdown，一次操作一条撤销记录。
- 测试：新增 `tools/test-table-edit.js`（12 项，含端到端序列化）；`tools/test-csv-table.js` 静态计数随菜单扩容更新，13/13 通过。
- 文档：README 每个功能小节补代码示例（regmap / wavedrom / 节点图谱 / drawio / 提示块与剧透 / 图表清单 / 界面输入与表格结构 / Git / AI 助手）。

## 2026-12-03 · v1.22.0

- 新增：AI 助手**停止后可接续**。`agent_start` 新增可选 `resumeSession`，进程拉起并 `initialize` 成功后调用 DSH `session/resume` 接回原会话（加载历史、修复被中断的轮次）；界面停止时不再丢弃会话 id，再次发送会显示「已在原会话上继续（xxxxxxxx）」。恢复失败（会话被删/损坏）不阻断启动，降级为新会话并如实提示。
- 新增：AI 助手**运行中插话**。回答过程中发送不再被 `state.busy` 拦下，消息以纯文本进入 DSH 的 inbox 队列、随当前轮次生效，气泡标注「（插话）」；发送按钮在忙碌时保持可用，插话不重置统计与计时。
- 说明：DSH SDK 协议（`dsh-sdk-protocol`）**没有轮次级取消方法**，因此「停止」仍是结束本地 sidecar 进程；接续依赖 `session/resume`，这是协议允许的唯一路径。
- 测试：`node --check ui/js/agent.js` exit 0；`cargo check --all-targets` exit 0（1m27s）。
- 未包含：8 个内置技能（`builtin_skills()`）内容未重写，`开发文档.md §6.12` 未回填，留待下一轮。

## 2026-12-03 · v1.21.0

- 新增：表格 ⇄ CSV / TSV 双向剪贴板（D1）。表格右键新增「复制为 CSV」「从 CSV 粘贴为新表」，排在「添加题注…」之前；序列化按 RFC 4180（行间与末行后 CRLF、单元格含 `,` `"` 或换行时加引号、内部 `"` 双写），解析自动识别制表符（首行含 `\t` 且不含 `,` 时按 TSV），支持末行无换行与引号内换行；失败分支给逐字文案（`没有可解析的内容` / `第 N 行引号未闭合` / `列数不一致：第 N 行 M 列，首行 K 列`）且不改正文；粘贴复用语义插入出口（一次插入 = 一条撤销记录）。取值口径为单元格 `textContent` 且 `<br>` 还原为换行。纯函数在 `ui/js/markdown.js`（`tableToCsv` / `csvToTable` / `rowsToTable`），菜单入口在 `ui/js/app.js` 的 `ctxTableGroups`。
- 新增：图表清单（图目录 / 表目录，D2）。图表面板底部新增独立一行 `.figures-actions`，含「复制清单」「插入到文末」；图表右键「图表面板」分组同名两项（`figures.copy-list` / `figures.insert-list`）。清单固定标题 `## 图表清单`，有图出 `### 图`、有表出 `### 表`，空分组整节省略，条目形如 `- 图 1-1 握手时序（/ref{fig:hs}）`、无题注写 `（无题注）`，末尾恰好一个换行。编号**只从渲染 DOM（`.sf-fig-number`）读取**，不重算，与正文一字不差；源码视图两个按钮禁用并提示「切到渲染视图后生成图表清单」，不提供第二套编号算法。纯函数 `figureListMarkdown` 在 `ui/js/markdown.js`。
- 新增：寄存器「地址越界（超出组 `size`）」只读提示（D3）。寄存器组的 `size` 此前只被显示/导出、全文件从不比较；现在寄存器区间（有 `range` 取两端，否则 `offset + ceil(width/8) - 1`，`width` 缺省 32）超出所属组声明范围时，不新增 CSS、复用既有 `.regmap-warn` 输出只读徽标，label 用「范围警告」与既有「地址警告」（同表区间重叠）区分，最多展开 3 条、其余收尾为「等 N 处」。口径写死为「组 `size`（单值按末偏移）+ 组内相对偏移」，`size` 缺失或解析失败整组跳过；`addr-overlap` 与 `addr-out-of-range` 同处插入且顺序固定（重叠在前）。
- 修复：寄存器 Excel 交付件脱离文档后无法自证地址空间（D4）。`regmap_workbook_bytes` 的 12 列明细从不写 `base` / `size` / 表 `base`；现在工作簿末尾追加一张 6 列「地址概览」工作表（寄存器组 / 基地址 / 范围 / 寄存器表 / 表基地址 / 寄存器数），每个（组，表）一行，地址字段一律**原样字符串**（不数值化、不补零，保住 `0x4000_0000` 写法），缺失字段写空字符串，sheet 名走既有去重（与组名冲突时为「地址概览_2」）。既有 12 列的行序、列宽与单元格文本逐字节不变；`groups` 为空仍返回「没有可导出的寄存器组」且不建概览表。只改 `src-tauri/src/main.rs`。
- 调整：图表面板底部动作条独立一行并吸底（`.figures-actions`），长文档 103 个图表时不用滚到面板底部才能点；不改既有 `#fig-tabs` / `.fig-item` 规则，也不改 tab 上的计数文本。
- 调整：README 补充本轮三项能力用法（CSV 剪贴板 / 图表清单 / 地址越界）与 Excel「地址概览」说明，并注明 CSV 面向粘贴、不做 `=`/`+` 开头的公式前缀转义。
- 测试：新增 `tools/test-csv-table.js`（13 项）、`tools/test-figure-list.js`（13 项）、`tools/test-regmap-range.js`（12 项），全量 Node 回归 **19 套 / 208 断言 / 0 失败**（基线 16 套 170 断言 + 本轮 38）；`node --check` **39/39** 通过；`cargo check --all-targets` exit 0 且 **0 warning**；`cargo test` **59 passed / 0 failed**（基线 51 + 新增 8）；Tauri 命令数保持 **32**、`invoke_handler` 逐字节未改、未新增 npm/Cargo 依赖、未改 `ui/index.html`。
- 测试：独立验收 D1–D4 共 **38** 条验收标准 → **通过 35 / 未执行 3 / 不通过 0**，阻断缺陷 0 条（3 条未执行为两条 GUI 端到端与一条后端推荐项，环境无 GUI 驱动通道，故不以「通过」记账）。真实文档零回归：SpaceFibre 示例 103 个 figure（99 图 + 4 无题注表）清单逐条一致、`/ref{` 0 次；寄存器示例 3 组 / 5 表 / 23 寄存器越界 **0** 条、代码生成 15/15 逐字节不变；Excel 概览 5 行与示例文档逐字段一致。详见 `docs/reports/2026-12-03-1.21.0-测试报告.md`。

## 2026-12-02 · v1.20.3

- 新增：浮点 / 定点模式显示「转换误差」。十进制转位模式时给出实际值 − 输入值的精确差值，并换算成 ULP（浮点）/ LSB（定点）；按位输入时显示 `—`。误差用 BigInt 有理数计算，避免 Number 二次舍入。
- 新增：大纲自动编号。侧栏大纲按正文同一套标题编号规则显示章号，跟随「标题编号 / 跳过一级标题」设置；改设置即时刷新。
- 修复：大纲标题里混入渲染层折叠按钮的实心 `▾/▸`。现在收集标题时剔除折叠按钮与历史编号 span；源码模式先剥掉手写前缀编号再自动编号，避免叠号。
- 修复：设置面板缺少「用户与 Git」分区。该分区此前误放在帮助弹窗底部，现在资料（名字/邮箱/首字母/头像颜色）与「自动拉取」开关回到设置面板。
- 测试：新增 `tools/test-outline-number.js`（7 项）、`tools/test-settings-panel.js`（6 项：分区归属、控件位置、ID 唯一与接线）；`tools/test-float-fixed.js` 扩到 9 项（f32/f64/Q8.8 误差与 ULP/LSB）；`tools/test-calc.js` 增加误差明细断言。

## 2026-12-02 · v1.20.2

- 新增：定点模式位网格按颜色区分整数位与小数位。整数位暖色实线边框 + 同色底纹，小数位冷色虚线边框 + 同色底纹；置位时分别用暖色/冷色实底与反色文字，二进制小数点圆点左暖右冷；方块外框尺寸不变（同一网格、20px 高、1px 边框）。
- 新增：位网格下方图例（整数位 m（含符号位）/ 小数位 n），位的 `title` / `aria-label` 标注整数位/小数位、符号位与权重；m=0 或 n=0 时自动隐藏对应图例。
- 修复：切换标签后 PDF 内嵌阅读器不再重建。每个 PDF 标签保留自己的查看器层，切走只隐藏、切回复用同一 iframe，页码、缩放和滚动位置保持原样；关闭标签、关闭全部、删除文件时释放，文件/文件夹重命名后按新路径重建。
- 测试：新增 `tools/test-viewer-persist.js`（7 项：层复用、iframe 不重建、一次性内容清理、关闭释放、孤儿层重建、接线）；`tools/test-calc.js` 扩到 7 项（Q8.8 / Q8.0 / Q4.8 / Q0.8 分组与图例同步）。

## 2026-12-02 · v1.20.1

- 新增：渲染视图标题层级折叠。H1–H6 标题前出现 ▾/▸ 切换按钮，点击折叠或展开本节内容，标题保持可见；按标题层级生成嵌套节，正文顺序与层级关系保持原样。
- 新增：右键菜单「层级折叠」提供「折叠本节 / 展开本节」「全部折叠」「全部展开」，渲染视图与源码视图（`#doc`）均可用。
- 调整：折叠状态按「文档路径 + 标题 id」记忆，同一会话内切换文档后再回来可恢复；渲染重绘后按 key 自动恢复，重复渲染不会重复包裹。
- 调整：折叠是屏幕视图态。保存、Markdown 序列化与单文件 HTML 导出都会剥离 `section.sf-collapse` / `.sf-collapse-body` 包裹和切换按钮；打印时自动展开并隐藏按钮，不污染正文与导出件。
- 测试：新增 `tools/test-preview-collapse.js`（6 项：嵌套 section、单节切换、全部折叠/展开、重渲染恢复、重复 enhance、接线）；`tools/test-markdown-ext.js` 扩到 38 项（折叠包裹不写回 Markdown）。

## 2026-12-02 · v1.20.0

- 新增：计算器加入「浮点」模式。支持 binary16 / bfloat16 / binary32 / binary64，十进制值与位模式双向换算；符号/阶码/尾数/类型字段拆解，`-0`、次正规、Inf、NaN 正确显示；位网格可点击翻转。十进制→IEEE-754 使用 BigInt 有理数精确舍入（round-to-nearest-even），避免 Number 二次舍入。
- 新增：计算器加入「定点」模式。自定义 `Qm.n`（m、n 输入，总位宽 1..64，有符号/无符号），十进制值 ↔ 原始值双向换算；显示分辨率、范围、原始十进制与 Verilog 字面量；舍入支持截断/四舍五入/就近偶数，溢出支持饱和/回绕。
- 调整：整数/浮点/定点放在同一个可拖动窗口内，用标题栏模式切换；配色继续跟随应用主题，去掉旧的独立面板结构。
- 测试：新增 `tools/test-float-fixed.js`（8 项：IEEE-754 已知向量、特殊值、Q8.8/Q0.8/Q3.5、舍入、饱和/回绕、非法配置）；`tools/test-calc.js` 扩到 6 项（三模式切换、浮点正反解、定点正反解、拖动）。回归 fpga 9、markdown 37、heading 10、undo 9、edge 7、mermaid 7、collab 5、circuit 12 全过。

## 2026-12-01 · v1.19.0

- 调整：内置计算器改为 Windows 11「程序员」模式。移除旧科学计算器（含第三方 scicalc 资源），新增 QWORD/DWORD/WORD/BYTE 字长、有符号补码、HEX/DEC/OCT/BIN 四行、64 位可点击位网格、Windows 布局键盘（HEX A–F、位运算、移位、CE/C/退格）、0x/0b/0o 与 Verilog `32'h…` 字面量、实时换算与内联错误提示。
- 调整：计算器配色改用应用主题变量，纸白/暖褐/夜读自动跟随；窗口改为内容自适应高度，去掉键盘上方的大块空白；标题栏可拖动移动窗口（视口内限制），双击标题栏回到居中。
- 测试：更新 `tools/test-calc.js`（4 项：旧计算器移除、进制切换/实时计算/报错、拖动、界面接线）与 `tools/test-fpga-calc.js`（9 项：位宽/补码/移位/Verilog/错误处理）；回归 markdown-ext 37、heading-number 10、undo-policy 9、edge-kind 7、mermaid-fit 7、collab-merge 5、circuit-examples 12 全过。

## 2026-12-01 · v1.18.0

- 新增：内置离线科学计算器。右侧「控制 → 工具 → 科学计算器…」打开；采用零依赖开源实现（MIT，Michael Knightly / scientific-calculator），支持三角函数、双曲与反函数、阶乘、排列组合、百分号、Deg/Rad/Grad、千分位格式化；结果可一键复制，Esc 或点遮罩关闭。计算器全部资源随应用离线分发（Font Awesome 已本地化），不发起任何外部网络请求。
- 测试：新增 `tools/test-calc.js`（5 项：无外部引用、2+3=5、7×8=56、主界面接线、打开/关闭模态框）；回归 markdown-ext 37、heading-number 10、undo-policy 9、edge-kind 7、mermaid-fit 7、collab-merge 5、circuit-examples 12 全过，`cargo test` 51 passed / 0 failed。

## 2026-12-01 · v1.17.1

- 修复：Mermaid 图随渲染窗放大。此前尺寸计算只缩小不放大（`Math.min(1, …)`）且有 960px 硬上限，拉宽渲染窗或分栏时图保持原尺寸；现在按 SVG 自然尺寸记录上限，窗口变宽时图最多放大到自然宽度 2 倍、变窄自动缩回，过高的图仍受视口高度约束（约 620px），编辑区缩放时同步重算上限；宽度用 `min(100%, 上限)`，窄图不会被硬拉到整栏。
- 测试：新增 `tools/test-mermaid-fit.js`（7 项，含 jsdom 集成：编辑区缩放 1.5 时宽度上限同步为 `min(100%, 1200px)`）；回归 markdown-ext 37、heading-number 10、undo-policy 9、edge-kind 7、collab-merge 5、circuit-examples 12 全过，`cargo test` 51 passed / 0 failed。

## 2026-12-01 · v1.17.0

- 修复：大文档（≥ 40,000 字符）里 raw HTML 块与行内 HTML 标签内的 `~` 不再被写成 `\~`。`<div align="center">V~CCINT~</div>`、`<a href="~user/a.html">`、`<span title="a~b">` 三类场景恢复原样，HTML 里嵌的下标不再失效；围栏代码块、行内代码、HTML 注释、CDATA、`<pre>` 与 `~~删除线~~` 不受影响。
- 新增：图谱连线语义分级。结构边（父标题与直接子标题）、同文档跨级边、跨文档边三类分别显示，图例与悬浮提示同步标注；端点信息缺失时按结构边处理。
- 新增：标题自动编号，可选十进制、带点十进制、中文、罗马数字四种样式，并可「跳过一级标题」。空标题不占号，附录标题不重复编号；编号只写 `data-sf-heading-no` 属性、由 CSS 显示，不进入正文文字与复制内容。
- 调整：Ctrl+Z 归属策略。只有刚执行过应用命令时才回退应用快照；输入过文字后一律交给浏览器原生撤销，避免「先输入、再点侧栏、再撤销」把整段内容一起撤销。
- 新增：提示块增强——类型从 5 类扩到 12 个规范类型（注意 / 摘要 / 信息 / 提示 / 成功 / 问题 / 警告 / 失败 / 危险 / 缺陷 / 示例 / 引用），保留 `IMPORTANT`、`CAUTION` 两个兼容类型，另有 13 个别名键（如 `HINT`→提示、`WARN`→警告、`FAQ`→问题）。标题可自定义：`> [!WARNING] ⚠️ 复位时序陷阱` 显示为「⚠️ 复位时序陷阱」，支持行内 Markdown。
- 新增：提示块折叠。类型标记后紧跟 `-` 默认收起、紧跟 `+` 默认展开，无符号不折叠；标题行可点击，也可用 Enter / 空格切换，折叠只是视图态、不写回文件。`@media print` 内强制展开，导出单文件 HTML 前也会展开，交付件内容不会被藏起来。
- 新增：大纲筛选框。长文档在侧栏输入即过滤，命中项连同祖先与子孙保持可见，计数显示「命中 N / 共 M」，无命中显示「无匹配」；`Esc` 清空，`Enter` 跳到第一个命中。匹配不区分大小写，不写 localStorage、不进撤销栈，筛选期间暂停自动高亮滚动，已收起的节点保持收起。
- 新增：寄存器「地址区间重叠」只读提示。同一张表里两个寄存器的地址区间相交时，地址行下方出现一条只读徽标，写明两个寄存器名与交集（如「寄存器 CTRL(0x00-0x03) 与 STATUS(0x02-0x05) 地址区间重叠于 0x02-0x03」），最多展开 3 条。支持 `range`、`offset + width` 与 `0x4000_0000`、`0X10`、十进制等写法，占位符跳过；无重叠时零 DOM 变化，位域裁剪、代码生成与 Markdown 往返都不变。
- 修复：保存不再悄悄改掉文件的换行风格。编辑全 CRLF 文档（如 703 行的 `CHANGELOG.md`）后保存，文件仍是全 CRLF，`git diff` 只显示真正改动的那一行；带 UTF-8 BOM 的文件保留 BOM，新文件仍按 LF、无 BOM 写。判定按多数规则（CRLF 行数 ×2 ≥ 总行数取 CRLF），先归一再拼接，不会出现 `\r\r\n`；目标文件超过 16 MB、非 UTF-8 或不可读时跳过判定、按原样写入并记一条日志，不阻断保存。`write_text_file` 等其它写路径、命令数（32）与 `invoke_handler` 列表均未变。
- 测试：`cargo test` 51 passed / 0 failed（基线 36 + 新增 15，含 6 组换行 / BOM 语义、`write_text_atomic` 语义不变、CRLF 端到端与 188K 文档性能用例）；`cargo check`（含 `--all-targets`）exit 0、无 warning；6 套 Node 回归共 94 项全过（markdown-ext 37、ctx-menu 16、particle-field 15、edge-kind 7、heading-number 10、undo-policy 9）。前置批次 4 项与 D1–D4 经独立 QA 验收，verdict = pass、0 条阻断缺陷，详见 `docs/reports/2026-12-01-1.17.0-测试报告.md`。

## 2026-11-30 · v1.16.0

- 新增：长表格表头吸附。渲染视图里滚动长表格时，表头停在标题栏下方（92px）不再滚走；并排/源码视图贴在预览面板顶部。只作用于应用内渲染视图，单文件导出与打印不吸附，寄存器位域图内部的字段表也不受影响。
- 新增：寄存器位域重叠/超宽警告。位域图上方出现一条只读徽标，逐条说明「字段 A 与 字段 B 重叠于 bit[5:4]」「字段 X 的 bit[35] 超出寄存器宽度 32」；最多展开 3 条、其余合并为「等 N 处」，有重叠时徽标转为告警红。徽标不参与悬停高亮，位域裁剪结果和导出内容都不变，无问题时不产生任何节点。
- 新增：表格列宽双击手柄即恢复自动列宽。双击列宽手柄会删除该表的列宽记忆、移除本模块创建的 `colgroup` 与固定布局，表头轻闪一下确认，刷新后仍是自动列宽；复位后手柄保留，可以再次拖动。
- 新增：列宽手柄补上 `role="separator"` 与 `aria-label「拖动调整列宽；双击恢复自动」`，提示文案同步更新。
- 修复：列宽只在真正拖动后才写入记忆值。此前单击或双击手柄（未拖动）也会把当次宽度记成固定列宽，导致表格无法回到自动列宽。
- 修复：大文档渲染路径里的单波浪线不再被当成删除线。`~2~`、`a ~b~ c` 现在保留为字面量，由前端转成下标（`<sub>`）；`~~待删除~~` 仍照常变删除线；围栏代码块、行内代码与已反斜杠转义的字符不受影响。
- 调整：后端渲染抽出公共函数 `markdown_to_html()`（先在渲染前转义孤立单波浪线，再交给 pulldown-cmark）；`render_markdown` 签名、四个扩展选项、40,000 阈值与日志格式均未变，未新增命令、未新增依赖。文档不含 `~` 时直接借用原文切片，不复制。

## 2026-11-30 · v1.15.7

- 修复：AI 助手的提问与审批请求 ID 兼容字符串 JSON-RPC ID；此前会重复显示「提问请求缺少 ID，已忽略」，现在提交/跳过都能正常回传 DSH。
- 修复：大纲缩进按实际树深度计算，不再按 Markdown 的 H3/H4 级别写死；`5.5.2.1` 这类编号子节会正确缩进到 `5.5.2` 下面。

## 2026-11-29 · v1.15.6

- 新增：剧透语法 `||文字||`。渲染视图默认遮挡，点击或 Enter/空格揭示，再次点击隐藏；支持输入时即时转换、保存/导出往返，代码块中不生效。
- 新增：浏览位置回退栈。滚动停稳且移动约 1/3 视口、跨章节、跳转链接/图表或切换文档时记录当前位置；标题栏历史按钮悬浮展示栈，点击较早条目会清掉它上面的记录并回到该位置；`Alt+←` 返回上一处；超过 40 条自动淘汰最旧记录。
- 新增：脚注定义写在哪里，渲染的脚注卡片就显示在哪里；正文引用只负责编号和跳转，同一脚注只显示一次，未被引用的定义也显示并保留；长脚注可折叠，卡片可「编辑」跳到源码定义；保存时定义仍写回原位置。
- 新增：完整支持 Mermaid 图表。离线内置 Mermaid 11，`mermaid` 围栏在渲染视图直接出图，支持流程图、时序图、类图、状态图、ER、甘特图、饼图、思维导图、时间线、C4、架构图等；源码保留在 Markdown 中，支持题注、章节图号、`/ref` 引用、复制源码、主题切换重渲染和错误回退。
- 新增：图表题注改为技术文档章编号：H1 为全文标题、不参与章号；H2 为章，章前内容归第 0 章；图/表分开计数，如 `图 1-1`、`表 1-1`，附录为 `图 A-1`；H1 默认不显示层级编号。
- 新增：`/ref{fig:xxx}` 交叉引用。图在题注里用 `{#fig:xxx}` 声明稳定标签，渲染成只含「图 N」的可点击引用；悬停显示图片/时序图预览，点击跳转并高亮；断链显示「图 ?」。未写标签时可用自动 ID `fig-image-1`、`fig-timing-1`，也支持直接用题注文字。
- 新增：渲染视图里输入 `/ref{...}` 的 `}` 后立即转换成原子引用，不再停留为原文；双击引用可改 key，Ctrl+Z 恢复 token；slash 菜单遇到 `/ref{` 自动退出；粘贴完整 `/ref{}` 也会转换。
- 新增：图、表、时序图、电路图和寄存器支持右键「复制引用」——可复制 `fig:...` / `reg:...` key 或完整 `/ref{...}`；寄存器引用显示为「寄存器 名称」，不占图号，可跳转并悬停预览。
- 新增：通过表格编辑器新插入的表格自动带题注「表 N 数据表」；右键表格可添加、编辑、删除题注；已有手写/粘贴表格不乱改。
- 移除：右键「链接到图表…」菜单，图表引用统一走 `/ref{}` 和复制引用。
- 新增：统一撤销栈。插入/删除图表、改题注、链接、锚点、标注、术语、图谱删除与配色设置等应用操作都可 Ctrl+Z 恢复 Markdown、标注和图谱 sidecar；文字输入仍使用原生撤销。
- 新增：粘贴图片自动带题注；题注编辑后，自动命名的 `assets/image-*` 会按题注重命名并同步更新 Markdown 链接。
- 图表锚点与 `/ref` 不进入节点图谱，不生成节点/连线。

## 2026-11-29 · v1.15.5

- 新增：在图谱中删除标题层级、锚点、笔记或图片后，焦点不在编辑器时按 `Ctrl+Z` 可撤销，恢复 Markdown 与标注；源码/渲染编辑器的文字撤销保持原生行为。
- 新增：粒子力场设置可「存为预设」——把当前基础矩阵、同/异分支加成与四个参数保存为带名字的自定义预设，重启后仍出现在预设下拉；支持同名覆盖与删除，名称在设置里直接填写（不弹原生 prompt）。
- 新增：设置 → 知识图谱 →「标题层级配色」——H1–H6 各自指定颜色，应用到所有同级标题；提供「层级暖冷 / 冷色 / 暖色 / 莫兰迪 / 高对比」预设和「跟随分支色」清除；配色为界面偏好，跨文档保留。
- 新增：正文/源码/节点右键菜单「插入 → 时序图模板」，一键插入 WaveDrom 时钟/握手模板；渲染视图直接出图，源码视图插入 `~~~wavedrom` 围栏。
- 每次图谱删除记录 Markdown + 标注快照，最多保留 20 步；只对当前文档生效。

## 2026-11-29 · v1.15.4

- 调整：图谱标题层级改用左侧竖条表达——分支色不变，H1 竖条最粗（6px）到 H6 最细（1.5px），外框同步从 H1 2px 递减；H6 取消外框，只保留竖条，层级一眼可分。
- 修复：粒子力场的分支作用从「同一分支两两吸引」改为**分支质心模型**。分支根层级自适应：取最浅的、至少出现两个标题的层级（一个 H1 下多个 H2 时按 H2 分，多个 H1 时按 H1 分）。每个分支按节点数与节点大小生成一个目标盘（半径 `sqrt(N) × (节点半径×1.4 + 间距)`，70–420 px），节点只在超出目标盘时被拉回，盘内保持自由排布；同分支加成现在是回拉强度，异分支加成仍是不同分支间的排斥。
- 修复：反复拖动根节点后节点越堆越紧——粒子场拖拽松手时不再把所有节点锚点重置到当前位置，只重设真正被拖动/跟随的节点；被橡皮筋带动的邻居保留旧锚点回弹。分支目标盘改为按锚点重算，避免拖动造成的压缩被固化。
- 修复：同分支节点最终搓成一团——两两吸引的合力随同分支节点数线性增长，而核心排斥只在重叠时才出现；质心弹簧有上限，且不再产生 N 体向心塌缩。
- 调整：设置里的粒子场提示同步说明质心语义。

## 2026-11-29 · v1.15.3

- 新增：右键菜单按场景裁剪——先判定右键位置与状态（文件类型、有无选区、是否可编辑、图谱节点/边类型等），主菜单只保留当前最可能用到的操作，其余收进末项「更多操作 ▸」，所有旧操作仍可达；设置 → 界面新增「智能右键菜单」开关（默认开启，键 `sf-desk-ctx-smart`）。
- 调整：不可用条目不再置灰占据主菜单，改为进入「更多操作」；文件树按 `.md` / `.cir` / `.drawio` / 图片 / PDF / 文件夹 / 空白分化菜单；图谱节点按类型分化，5 种散布方式提升为一级「散布方式」组，节点有子节点时直接可见。
- 修复：右键菜单「更多操作」子菜单在鼠标移入条目时消失——子菜单内的条目不再触发关闭自身所在的子菜单。
- 调整：粒子力场改为「基础矩阵 + 分支叠加层」。基础矩阵按类型固定 8 组（文档、层级、锚点、笔记、引用、文件、链接、其他，标题层级合并为「层级」）；分支（文档下的一级标题，子标题/锚点/笔记沿 `parentId` 上溯）只做叠加：实际作用 = 基础矩阵值 + 同分支/异分支加成。设置里新增「同分支加成 / 异分支加成」两个滑杆。
- 默认预设「层级聚落」：基础矩阵同类型 +0.1，同分支额外 +0.45、异分支额外 −0.25；默认物理参数为半径 3.4 / 摩擦 0.42 / 锚点 0.014 / 呼吸 8。存储升级为 `v:4`；旧矩阵层级带折叠到 `heading` 迁移，中间版本的 2×2 关系矩阵迁到分支叠加层。
- 修复：设置里改粒子场四项参数（作用半径/摩擦/锚点强度/呼吸幅度）后点「保存」不生效——保存流程总把内置预设的默认参数覆盖回滑杆值。现在滑杆值始终写入并持久化，只有切换预设时才回填该预设的默认参数。
- 修复：文件/文件夹「删除…」在 WebView2 里未显示确认就执行——改用 Tauri 原生确认对话框（capabilities 增加 `dialog:allow-confirm`）；确认接口不可用时直接取消删除，不再静默放行。
- 修复：打开 `.cir` 后选择示例电路，关闭再打开会恢复默认网表——载入示例时不再清空当前文件路径，并立即把示例网表写回原 `.cir`，自动保存继续生效；未命名电路仍保持未命名。
- 测试：`tools/test-ctx-menu.js` 16 项、`tools/test-particle-field.js` 13 项、既有 18/5/12 项 Node 测试全部通过；`node --check` 覆盖 app/nodegraph/particle-field/ctxmenu/circuitlab。

## 2026-11-29 · v1.15.2

- 新增：`.drawio` / `.dio` 打开为独立标签页，内置 drawio v32.7.7 离线包（裁剪后 45.7 MB / 2529 文件）；保留 drawio 原生完整界面（菜单栏、工具栏、左侧形状库、右侧格式面板），标签页内铺满窗口——打开时隐藏应用右栏并清零 `#main` 右边距；同源直连 `__sfUi` 读写模型，1.2 秒轮询自动保存，切换/关闭标签前强制落盘。
- 调整：曾尝试把 drawio 形状库与格式面板迁入应用侧栏（提交 85f9326），实测与 drawio 原生布局耦合、收益不及预期，按反馈回退，恢复原生界面；应用侧栏不再保留 drawio 控件。
- 新增：电路仿真由模态框改为「电路」标签页，示例下拉、保存、另存为、快照 SVG、分析、插入文档移入右侧栏「电路」面板；新建电路会先写入空白 `.cir` 再打开。
- 修复：文件树不支持 drawio/dio，点击 `.drawio` 被提示「暂不支持该文件类型」。
- 测试：`tools/test-circuit-examples.js` 12 项检查通过；drawio 标签页在 headless 下验证原生界面可见、画布铺满（1096×808，左 232 / 右 240）、自动保存写盘 895–1333 B。
- 修复：drawio 标签页两处黑框——① 顶栏右侧：`#tabbar` 在 drawio 模式仍保留 `var(--rbw)` 的 232 px 缺口（右栏已隐藏），补 `body.kind-drawio #tabbar{right:0}`；② 正文区底部空带：画布面板改为直接钉住视口 `body.kind-drawio #drawio-pane{position:fixed;top:92px;left:calc(var(--abw) + var(--sboff));right:0;bottom:0;height:auto}`，不再依赖 `calc(100vh - 92px)` 与页脚高度；`body.kind-drawio` 背景补 `var(--paper)`，任何残留也不再露出 `--bg` 的黑色。1596×1042 headless 实测 `#tabbar` right 1364 → 1596、`#drawio-pane` bottom 1042，截图无黑框。
- 调整：电路仿真入口从右侧栏移到文件树右键——删除右侧栏「电路」面板 `#circuit-panel` 与控制面板「电路仿真」按钮 `#btn-circuit-new`，右键菜单「文件面板」组新增「新建电路…」「新建 drawio…」，文件夹行另有「在此新建电路…」「在此新建 drawio…」；新建时先写空白 `.cir`（`$ 1 5.0E-6 10 50 5.0 50`）或空白 `.drawio`（`SF.drawio.BLANK`）再打开标签页。右侧栏 `circuit` 视图与 `SIDE_VIEWS` 中的 `circuit` 一并移除。
- 新增：电路网表静默自动保存——`circuitlab.js` 每 2 s 比较 `exportCircuit()` 与打开时的基线，只在内容变化时回写 `.cir`（不重写 `.svg`/`.png`/`.analysis.json`，避免频繁重算），切换/关闭标签时仍走 `save(true)` 全量落盘并刷新产物。
- 修复：电路标签页同样有两处黑框，与 drawio 同因同解——`#circuit-pane` 由 `calc(100vh - 92px)` 改为钉住视口 `position:fixed;top:92px;bottom:0`，`body.kind-circuit` 时 `#tabbar{right:0}`、隐藏 `#rightbar` 与文档页脚、背景补 `var(--paper)`。1596×1042 headless 实测 `#circuit-pane` bottom 1042、`#tabbar` right 1596、`scrollHeight` 1042。
- 测试：headless 全链路（打开文件夹 → 文件面板右键 → 新建 drawio / 新建电路）通过：分别写入 `probe-drawio.drawio`（以 `<mxfile host="TechWriter">` 开头）与 `probe-circuit.cir`，标签页显示 `DWG probe-drawio.drawio` / `CIR probe-circuit.cir`，`body` 类分别为 `kind-drawio` / `kind-circuit`，面板均铺到 y=1042。

- 修复：调整界面缩放（Ctrl+滚轮 / Ctrl+= / 视图菜单）后，源码、并排、代码、PDF/图片等视图底部露出一条窗口底色（暗色主题下即黑框）——这些视图靠 `height:calc(100vh - 92px)` 铺满，而缩放的 CSS 回退路径是给 `html` 加 `zoom`，`vh` 长度会随缩放一起缩小（90% 时面板只到 938 px，露出 104 px）。改为钉住视口四边 `position:fixed;top:92px;bottom:0`（`0` 边距不受 zoom 影响），左右让位抽成 `--pane-l/--pane-r` 并与 `#main` 的 margin 同源（侧栏收起、≤1000 px 抽屉模式各自覆盖），drawio/电路面板复用同一组变量；`html` 背景改回 `var(--bg)`；打印样式把贴边面板还原为普通流。headless 实测 90%/110%/100% 三档缩放 × 1596×1042、1280×800、980×760 三种窗口，`#source` / `#code-source` / `#drawio-frame` / `#circuit-lab-frame` 均铺到视口底边，`scrollHeight` 等于视口高度。

- 调整：缩放（Ctrl+滚轮 / Ctrl+0 / Ctrl+= / Ctrl+-）改为**只缩编辑区**，与 VS Code 一致——顶栏、标签栏、侧栏、右栏等界面框架保持 100%，不再跟着变大变小；源码/代码视图改的是字号（`calc(13.5px * var(--editor-scale))`），渲染视图按比例缩放正文字号（`article` 与各级标题用 `calc(px * var(--editor-scale,1))`），不再给 `html` 加 CSS `zoom`。`sf-desk-zoom` 的记忆值照旧生效，提示语改为「编辑区缩放 N%」。
- 修复：源码/代码视图滚动条右侧多出一条 `--bg` 黑条——贴边面板的右让位是 `calc(var(--rbw) + 12px)`，那 12 px 的「正文与右栏留白」在深色主题下就是一条黑带；改为与标签栏同源 `--pane-r:var(--rbw)`（右栏收起时 0），编辑面与右栏齐平。
- 修复：滚动条配色突兀——三套主题补 `color-scheme:light|dark`，原生控件跟随主题；`#source` / `#code-source` / `.doc-wrap` / `#preview-pane` 设 `scrollbar-width:thin;scrollbar-color:var(--line) transparent`，并补 `::-webkit-scrollbar` 圆角滑杆（轨道透明、滑杆 `var(--line)`、悬停 `var(--ink-faint)`），暗色主题下不再是系统浅灰条。
- 调整：源码视图改为软换行（`white-space:pre-wrap` + `overflow-wrap:anywhere`），长行按窗口宽度折行、不再出现横向滚动条；行号按「视觉行」定位——续行不重复编号，位置用与 textarea 同宽同字体的隐藏量具逐行测量后绝对定位，切换视图、改变窗口宽度、缩放字号都会重新测量（对齐 VS Code 的折行行号行为）。
## 2026-11-29 · v1.15.1
- 修复：drawio 标签页底部残留黑色空带——该模式隐藏文档页脚、取消 `#main` 高度溢出（`scrollHeight` 由 1087 收到 1042），并给 `html` 补 `var(--paper)` 背景。

- 电路示例修复：补齐 CircuitJS 懒加载元素类分块（140 个 `*Elm-*.js`，约 1.1 MB），修复 33 个 XML 格式示例载入时报 `Cannot read properties of null (reading 'undumpXml')` 的问题；366 个示例（`blank.txt` 为空电路）现已全部离线可载入，`opamp.txt` 替换为官方最新版本，菜单名改为「运算放大器」。
- Markdown 定义列表：术语一行、定义行以 `: ` 开头（同一术语可跟多条定义），渲染为 `dl.sf-dl`；Turndown 规则 `sfDefinitionList` 保证保存时原样写回，测试扩到 18 项。
- 保存冲突保护：`saveNow()` 写盘前对比磁盘内容，检测到其他窗口/协作者/外部编辑器修改时弹确认框，取消后不再覆盖对方改动。
- 内置技能新增 `fpga-verification`（testbench 结构、UVM/cocotb/Verilator 选型、覆盖率与回归、SVA 与形式验证）；技能库共 8 个，`techwriter-markdown` 技能补充定义列表写法。
- 修复欢迎页「本机运行」提示仍指向已移除的 `desk/` 路径，改为 `src-tauri/Cargo.toml`。
- 性能：50 KB 合成文档（含 435 个定义列表）在 Chromium 下渲染 13.8 ms → 16.0 ms，属于可接受范围；jsdom 下的 2.4× 差异是测试环境放大，不作为真实回归。

## 2026-11-28 · 未发布（电路示例库补全）

- 电路示例库从 5 个扩展到 366 个（来自 CircuitJS 官方 `circuits/` 发行资源，22 个分组），实验室示例菜单改为 `manifest.json` 驱动的分组下拉；欧姆定律、RC 充电、分压器、RC 低通、运放跟随器保留中文名称。
- 新增 `tools/test-circuit-examples.js`（9 项断言：清单结构、文件齐全、DOM 分组与占位）；jsdom 与真实 Edge 加载均通过，`node --check ui/js/circuitlab.js` 通过。

## 2026-11-28 · v1.15.0（稳定发行版）

- 首个稳定发行版，汇总 v1.14.3 的全部内容：Markdown 扩展语法（提示块/脚注/高亮/上下标/任务列表）、标注写前合并、标签栏「+」新建、内置 `fpga-development` 技能，以及 README/开发文档全面重写。
- 发行包：NSIS 安装器、MSI 安装包与 portable 版（含 `billion-context` 与 `ai-tools` 资源）。
- 版本线说明：应用版本由 `1.15.0-beta.50` 提升为 `1.15.0`；v1.14.1 条目中的「移除 AI 助手」已被 `441525c` 恢复的 DSH 助手覆盖，界面与文档以当前功能为准。

## 2026-11-28（周六）· v1.14.3

- Markdown 上下标：支持 Pandoc 风格 `H~2~O`、`E = mc^2^`，由 `postProcess()` 统一处理，marked 与 Rust 快路径输出一致；编辑往返由 Turndown 规则 `sfSubscript` / `sfSuperscript` 还原，代码与公式内不生效。
- 删除线收紧：单个 `~文本~` 不再被 marked 当作删除线（`~~文本~~` 仍生效），避免与上下标语法冲突；`marked.__sfDelTightened` 保证重复加载只注册一次。
- 协作标注合并：`flushAnnotations()` 写前读取远端，按标注 id 合并（本地删除优先、双方新增取并集、同 id 取 `updatedAt` 较新者），合并后提示一次；降低多人同时标注时整文件覆盖丢数据的风险（Etherpad 思路的轻量实现，无需新增服务）。
- 内置技能新增 `fpga-development`：覆盖 RTL 设计、验证、时序/CDC 与 TechWriter 文档约定的工作流；`markdown` 内置技能补充扩展语法说明；恢复内置技能的确认文案不再硬编码技能名。
- 标签栏「+」新建按钮（VS Code 1.148 标签栏「+」菜单的轻量落地）：标签栏右侧一键新建 Markdown 文档，复用 `newFile()`，与菜单「新建文档」行为一致，减少一次菜单查找。
- 测试：`tools/test-markdown-ext.js` 扩到 15 项，新增 `tools/test-collab-merge.js` 5 项，全部通过。
- 性能：35 KB 普通文档渲染 +0.3 ms，9 KB 扩展语法文档 +0.8 ms（jsdom 中位，仍远低于一帧预算）。
- 文档：README 全面重写（补齐电路仿真、AI 助手、Git 与多人协作章节，修正章节编号与过时的数据位置表，增加目录与延伸阅读）；开发文档同步目录结构、Rust 命令、前端模块、`.techwriter` 数据格式，并新增 AI/电路/Git 三节；`docs/agent.md` 技能列表更新为 7 个，`docs/git.md` 补标注合并说明，测试清单新增渲染扩展、协作合并、电路、AI 与 Git 用例。
- 文档更正：v1.14.1 条目的「移除 AI 助手」已被同日 `441525c` 恢复的 DSH 助手覆盖，本版 README 与开发文档按当前实际功能（AI 面板、电路仿真、Git 侧栏）描述。

## 2026-11-27（周五）· v1.14.2

- Markdown 渲染扩展：支持 GitHub 提示块（`> [!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]`）、脚注（`正文[^1]` + `[^1]: 说明`，带编号与回链）、`==高亮==` 与任务列表样式（含有序列表）。
- 渲染一致：新增统一后处理 `postProcess()`，`render()`（marked）与 `renderAsync()`（≥40000 字符走 Rust `pulldown-cmark`）共用，大文档不再缺脚注。
- 编辑无损：Turndown 增加脚注/提示块/高亮自定义规则，渲染视图修改后保存不丢语法、不重复生成脚注定义；未引用定义也会保留。
- 边界稳健：脚注定义仅从围栏代码块外提取（首个定义优先、支持两空格/制表符续行）；`[^id]` 替换跳过行内代码/HTML/转义；`a == b` 比较式不误判为高亮。
- 测试：新增 `tools/test-markdown-ext.js`，12 项渲染与往返用例全部通过。
- 性能：35 KB 普通文档渲染无可测变化（30.0→30.1 ms）；9 KB 扩展语法文档约 17 ms。

## 2026-11-26（周四）· v1.14.1

- 移除 AI 助手：撤下右侧 AI 面板、OpenCode / DSH 子进程命令、AI 设置与 `ui/js/ai.js`，应用恢复轻量版本。
- 不再随安装包附带 `opencode.exe`；图谱、拖拽、时序图、引用、导出等功能保持不变。
- 安装包改为按用户安装（`%LOCALAPPDATA%\TechWriter`，不需要管理员权限），欢迎页使用深色品牌侧栏；NSIS 安装器与便携包同时提供。
- 许可证改为 AGPL-3.0。

## 2026-11-26（周四）· v1.14.0

- AI 面板改用 OpenCode：通过本机 `opencode serve`（HTTP + SSE）驱动，模型、技能（SKILL.md）、MCP 与会话沿用本机 OpenCode 配置，免费模型可直接对话。
- 面板支持流式回答、思考折叠、工具状态、权限确认与提问卡片；顶部可切换模型、新建对话、重启服务，设置里可指定 `opencode.exe` 路径。
- Rust 侧新增 `opencode_start` / `opencode_stop`：自动解析程序同目录、`%LOCALAPPDATA%\opencode` 或 PATH 中的可执行文件，并以随机端口启动本地服务。

## 2026-11-26（周四）· v1.13.0

- AI 面板改为内嵌 DSH 官方聊天界面：由应用自动拉起本机 `dsh web`（随机端口 + 访问令牌），右侧面板用 iframe 加载，插件、技能、MCP 与会话列表与 DSH 桌面端一致。
- 新增 DSH Web 进程托管命令（启动、读取地址、超时回收、停止），面板顶部提供 `↻ 重载`，启动失败显示原因与修复提示。
- 旧的自绘对话面板保留为隐藏备选，后续按需移除。

## 2026-11-26（周四）· v1.12.2

- 修复点「停止」后出现「DSH 运行时已退出：stdout 已关闭」：现在先发 `shutdown` 让运行时自行收尾，700ms 后才兜底结束进程，主动停止不再算错误。
- 修复重启后发送消息报 `session "…" already exists`：启动握手后先 `session/resume` 恢复已落盘会话，失败或仍冲突时自动换新会话重试一次。

## 2026-11-26（周四）· v1.12.1

- 修复 AI 面板无法连接 DSH SDK：`initialize` 补上必需的 `cwd`、`provider`、`model` 参数（此前只发了审批/提问能力，服务端因 `cwd` 为空直接报错）。
- 默认模型路由改为 `deepseek-account` + `deepseek-flash`（沿用 DSH 登录账号，无需额外 API Key），设置面板新增 Provider / Model 两个可编辑字段。
- 已用真实 `dsh --profile sdk` 完成端到端验证：初始化、prompt、流式 `assistant/message`、`turn/end` 与 `session.status` 均正常。

## 2026-11-26（周四）· v1.12.0

- 新增 AI 助手面板：右侧栏直接驱动本机 DeepSeek Harness（`dsh --profile sdk`），通过换行分隔 JSON-RPC 2.0 交换消息；模型、插件、技能与 MCP 全部沿用 DSH 配置。
- 对话可附带当前文档、选中内容与知识图谱摘要；DSH 的流式事件、工具调用、审批请求与用户提问都在面板内处理，支持新开对话、停止与本地历史。
- 设置新增「AI 助手（DSH）」：可配置 dsh 命令路径、profile 与附加参数，并可重启 DSH 服务；Rust 侧新增 `ai_dsh_start` / `ai_dsh_send` / `ai_dsh_stop` 子进程桥。

## 2026-11-26（周四）· v1.11.2

- 修复引用角标写回 Markdown 时被转义：旧文件中的 `[@key\]` / `\[@key\]` 会先还原为标准引用再渲染，避免出现 `[1\]` 这类残字；`sf-pandoc-cite` 类名丢失时仍按 `data-cite-raw` 回写原始引用。
- 修复标题自动编号写进 Markdown 导致重复：序列化前剔除 `.sf-heading-no`，并在渲染时按当前编号剥离旧文件里多出的前缀，`# 1 1 标题` 会纠正为 `1 标题`。
- 收紧时序图留白：渲染后按内容包围盒裁剪 SVG viewBox，并缩小图卡内外边距。

## 2026-11-26（周四）· v1.11.1

- 修复深色主题下时序图不可见：WaveDrom 的 SVG 自带白色背景矩形，官方深色皮肤却是浅色线条/文字，导致白底白线只剩标签与网格。现在统一使用 default 皮肤（白底黑线），深浅主题下都清晰；仅内置 default 皮肤资源。

## 2026-11-26（周四）· v1.11.0

- 新增 WaveDrom 时序图渲染：Markdown 中的 `wavedrom` / `wavejson` 围栏代码块会被解析并渲染为内联 SVG，支持 signal 与 assign 两种图、head/foot、JSON5 语法与皮肤切换；渲染失败时保留原文并显示错误，不阻塞编辑。
- 时序图图形保留原始源码：导出 Markdown 或保存文档时回写为 `~~~wavedrom` 围栏，DOM 与 Markdown 往返不丢内容；切换浅色/深色主题时重渲染，统一使用浅底黑线的 default 皮肤。
- HTML/PDF 导出样式补充时序图容器；新增 `licenses/wavedrom-MIT.txt` 与第三方声明；vendor 打包 WaveDrom 3.8.0 及其 JSON5/onml/tspan/logidrom 依赖。

## 2026-11-26（周四）· v1.10.1

- 修复三角形节点的边锚点定位：三角形隐式方程两条斜边的符号写反，导致边端点停在三角形内部/半宽处、看起来没有贴边。修正后端点准确落在三角边框外侧并随连接方向沿边滑动；命中测试与画布裁剪使用同一方程，菱形/圆共用的形状求交不受影响。

## 2026-11-26（周四）· v1.10.0

- 图谱右键菜单新增「图谱清理」分组：可批量隐藏所有笔记、所有链接（自动/手动/跨文档）、所有引用节点及其连接，正文内容完全不变；「恢复全部隐藏内容」一次找回被隐藏的节点和连接。
- 支持外部拖拽导入：把 .md / .markdown / .txt 文件从资源管理器拖进窗口，会显示导入遮罩，松开后导入当前文件夹并自动打开；同名文件自动追加编号。
- 修复左击连接后「到源节点 / 到目的节点」不跳转：标题节点在构建图谱时补齐稳定的 DOM id，并按标题文字兜底定位；目标为跨文档节点时先打开目标文档再定位。

## 2026-11-26（周四）· v1.9.0

- 统一悬浮卡片：编辑窗中的锚点/链接悬浮与思维导图节点悬浮共用同一套「节点详情卡」，内容都是类型、标题、链接到/被链接自明细，以及定位、聚焦、添加链接按钮；编辑窗不再弹独立的「链接信息」浮层。
- 跨文档目标节点按目标类型渲染：指向其他文档标题的节点显示标题矩形与标题色，指向笔记/锚点/引用的节点显示对应形状与类型色；虚线边框加右上角 ↗ 角标表示来自其他文档，结构边颜色也按目标类型取色。
- 图谱配色的六套主题现在各自拥有专属的层级分支色（纸墨暖棕、深海蓝灰、霓虹品红、森林墨绿、余烬橙红、石墨中性灰），切换主题时层级节点的颜色会明显变化。
- 引用侧栏精简：文献库条目去掉插入/编辑/删除按钮，改为双击编辑、右键菜单插入/编辑/删除；当前引用去掉定位/解除引用按钮，单击跳正文、右键菜单解除引用或复制 key；「移除全部引用」移入参考面板右键菜单。
- 悬浮信息卡增加归属控制：笔记的延迟收起不会再清掉随后悬浮引用打开的卡片。

## 2026-11-26（周四）· v1.8.0

- 取消跨文档流光动画；连线颜色矩阵改为提供六套随主题联动的**边色方案**（语义跟随、层级暖冷、冷色系、单色梯度、高对比、柔雾低饱和），选择即套用，「恢复方案取色」回到当前方案默认色。
- 笔记、引用与普通节点内部不再绘制文字，只保留居中类型图标，并按形状使用固定尺寸（菱形 44×44、圆形 40×40、三角形 50×46）；长标题不再把图形拉长变形，文字改为悬浮信息窗展示。
- 移除右侧「信息」侧边栏（活动栏按钮、信息面板、侧栏下拉项），改为编辑窗底部上滑信息卡：悬浮正文里的笔记、锚点、引用、术语或普通链接，以及思维导图中的节点时滑出，移开后滑走；卡片可悬停保持，支持 Esc 关闭，全屏时在底部居中浮层显示。
- 笔记信息卡保留「设为锚点」「设为链接」操作；链接提示、引用提示、术语提示隐藏时同步收起信息卡。

## 2026-11-25（周三）· v1.7.0

- 连线关系矩阵改为控制**边颜色**：矩阵格子直接显示颜色，点选后用色板或取色器修改；新增「跟随配色方案」按钮，把矩阵恢复为当前主题的默认取色。线宽只由层级、线宽与衰减决定。
- 节点形状可配置：笔记默认菱形、引用默认圆形、其他节点默认三角形；标题、文档、锚点保持圆角矩形。Canvas 与 Pixi 两套绘制、命中测试与连线锚点都按形状计算。
- 跨文档链接（指向其他文档或外部文件）的连线增加流光幻影动画：淡虚线底 + 沿路径移动的发光彗星，强度可调，缩小时淡出、不可见时暂停。
- 六套配色统一语义角色：标题/分支保持暖色，笔记、引用、锚点、文件、链接使用互不相同的冷色；其他文档的节点同样遵循该规则，并以虚线边框和浅色填充区分。
- 设置面板改为互斥手风琴并默认折叠；移除设置页的「支持作者 / 打赏 Token」入口，帮助页的赞助内容保留。

## 2026-11-25（周三）· v1.6.0

- 层级连线线宽改为指数递减，设置中新增「层级线宽」（1.5–7，默认 3.8）与「层级衰减」（0.35–0.9，默认 0.6）两个滑杆，每深一层按衰减系数相乘，下限 0.35。
- 「网格展开」改为真正的棋盘方阵：列数取节点数的平方根，行列等距；右键菜单与提示文案同步改为“子节点棋盘展开”。
- 连接菜单的「到源节点 / 到目的节点」改为在编辑器中定位对应内容（标题、锚点、笔记、文件、引用或文档），不再只是平移图谱视图。
- 新增「连线关系矩阵」：按起点节点类型 × 终点节点类型设置线宽倍率（0–2），直接作用于实际连线渲染，支持点选后滑杆调整或按住单元格左右拖动。
- 新增六套图谱配色（纸墨、深海、霓虹、森林、余烬、石墨），节点类型色同步写入 CSS 变量 `--graph-type-*`，便于外部主题接管。

## 2026-11-25（周三）· v1.5.4

- 作用矩阵重做为参考例程的深色色块网格：中性近黑、负值烧红、正值亮青，数值越大颜色越满；表头使用节点类型色点 + 名称，单元格间距更紧凑。
- 去掉浅色药丸与粗边框，矩阵作为深色面板嵌入设置；选中单元格改为白圈高亮，悬停提亮。

## 2026-11-25（周三）· v1.5.3

- 所有连线端点改为贴着节点圆角边框滑动（含层级边，取消“层级边从中心出发”），端点沿两节点连线方向实时求交，并在边框外留出 3px 余量。
- 连线裁剪从节点轴对齐矩形改为圆角轮廓，箭头不再在节点角落被裁掉；Canvas 与 Pixi 两条渲染路径统一使用同一套边框锚点算法。

## 2026-11-25（周三）· v1.5.2

- 小地图：改为半透明纸色底并带轻微模糊，裁剪区内补画连接线骨架（树边、显式边、自动边分色）；视口方框先与地图边界求交再绘制，缩小视图时不再只剩两条竖线。
- 作用矩阵：分组维度从“一级标题章节”改为节点类型（文档、标题、锚点、笔记、引用、文件、链接），矩阵覆盖全部节点，同一类型的节点共享一组行列。
- 设置：移除矩阵下方没有实际作用的「排斥 / 吸引」色带。

## 2026-11-25（周三）· v1.5.1

- 粒子力场下拖动节点时，相连节点会被边“拽”着一起动：以抓取瞬间各连接的长度作为自然长度，按伸长/压缩量施加橡皮筋式拉力或推力，并沿连接最多传导两层；松手后由锚点与阻尼回稳。

## 2026-11-25（周三）· v1.5.0

- 作用矩阵改为例程式色块网格：格子按作用值红↔浅↔青插值，点选单元格后用一条滑杆调整，按住可左右拖动连续改值；十个预设同时更新矩阵与作用半径/摩擦/锚点/呼吸，手动改动自动进入“自定义”。
- 层级连线改为从节点中心出发，线宽按层级梯度明显递减（每层约减 26%）；层级节点保留暖色分支色，笔记、链接、引用、文件等节点改用冷色类型色，层级与非层级一眼可辨。
- 左击任一连接弹出「到源节点 / 到目的节点」菜单，可快速定位两端；右击笔记、链接、引用等连接可直接删除（只是从图谱隐藏，不改正文），图谱右键菜单新增「恢复隐藏连接」一键找回。

## 2026-11-25（周三）· v1.4.0

- 知识图谱新增分组作用矩阵：行施力、列受力、可不对称，可在设置中直接编辑；新增层级邻接、圈层、棋盘、单向链、捕食环、拼贴生态、低相互作用等预设，分组按文档一级标题自动生成。
- 子节点展开新增星形、向右树形、向下树形、网格、螺旋五种方式；层级连线支持线宽逐层递减或粗细一致。
- 图谱右下角新增全局预览小地图，方框标出当前视口，点击或拖动即可定位。

## 2026-11-25（周三）· v1.3.1

- 设置里的「相互作用」改为「图谱运动」两态：粒子力场（常驻微动）或静止；移除已被架空的经典力场参数块。
- 静止模式关闭全部物理动画：星形散布只做静态落位并重新取景，拖动仅移动节点本身，父子跟随只在静止状态显示。
- 粒子力场在切换模式、缩放、隐藏或加载文档时自动暂停/重启，滑杆与预设即时生效；无粒子力场模块时自动退回静止。

## 2026-11-25（周三）· v1.3.0

- 知识图谱新增「粒子力场」：移植 SandboxScience 的粒子生命内核（AGPL-3.0），节点按一级标题分组，同组相吸、异组相斥，层级边拉住结构，锚点防止整图漂移。
- 图谱打开后常驻微动；呼吸幅度随缩放自动减弱，鼠标悬停的节点安静下来；面板隐藏、文档不可见时自动停帧。
- 设置中新增粒子力场预设（均衡/聚合/分离/静息）与六个滑杆；星形散布后由粒子力场接管，静止模式下只做静态落位。
- 新增 THIRD_PARTY_NOTICES.md 与 licenses/SandboxScience-AGPL-3.0.txt，注明移植部分的来源与许可。

## 2026-11-25（周三）· v1.2.3

- 打开参考文献侧栏不再无条件重建整张知识图谱：引用上下文未变化时直接跳过，图谱收起时只记录上下文，等打开图谱时再生成。
- 参考文献侧栏复用已生成的 Markdown 统计引用，避免重复做整篇 DOM→Markdown。
- WebView2 数据目录被残留进程占用（ERROR_BUSY）导致启动闪退时，自动改用全新的临时数据目录重试一次。

## 2026-11-25（周三）· v1.2.2

- 知识图谱「子节点星形散布」后新增自由力场松弛：所有节点按边界间隙互相排斥、沿边弹性收缩，持续作用到全部静止后才收尾；结束时自动重新取景并保存位置。
- 力场动画后段平滑收力，避免在硬上限处突然停住；点击画布、切换设置、加载文档或重置布局会立即中断并保存。
- 更新右键菜单提示与帮助中的版本记录。

## 2026-11-25（周三）· v1.2.1

- 「信息」改为右侧栏的默认视图；首次升级会一次性切到「信息」，之后仍可用右侧栏下拉切换。
- 设置和帮助对话框固定在窗口上下边距内，标题栏与关闭按钮保持可见；内容区独立滚动。
- 更新帮助中的版本记录与静态版本占位。

## 2026-11-25（周三）· v1.2.0

- 完全移除客户端授权机制：删除 Ed25519 许可证、机器码绑定、试用期、时钟回拨检测、导入/清除入口和导出功能门禁。
- 信息栏不再作为独立列，改为侧栏的一种视图：可从左侧活动栏打开，也可在右侧栏的下拉视图中选择。
- 设置中的「授权」分组改为「支持 TechWriter」；点击后打开帮助界面并定位到打赏区。
- 新增“支持 TechWriter”打赏区块，放在帮助与关于中：DeepSeek 大肥鱼形象、微信/支付宝收款码、金额随意的 Token 文案和「大肥鱼每周定时更新」说明；收款码放在 `ui/assets/donate/`，未放置时显示占位。
- 修复知识图谱力场：斥力改为按节点边界间隙计算，限制净力/速度/单帧位移，三力共同累加后统一积分；修正初始紧贴节点斥力无效和星形散布初始重叠。
- 旧版 `.lic`/`.json` 许可证不再读取；发证工具保留为历史工具，不再参与客户端授权。

## 2026-11-25（周三）· v1.1.0

### 新增（参考文献系统，P1/P1.1）
- 文献库从每篇文档的 `.refs.json` 升级为工作区级 SQLite：`<workspace>/.techwriter/library.db`。条目以 CSL JSON 为核心，包含类型、作者、年份、题名、期刊/会议、出版者、DOI、URL、标签和 citation key。
- 支持多本文献库：侧栏以 tab 切换「当前引用」和各文献库，可新建、重命名、删除库；默认库保护不可删除。
- 正文引用改为 Pandoc 语法：`[@key]`、`[@key, p. 12]`、`[@a; @b]`、`[-@a]`；支持 locator 和前缀/后缀，代码块与行内代码内的引用不解析。
- 接入 citeproc-js 和 CSL，默认 GB/T 7714—2015 顺序编码制，可切换 IEEE、APA；引用和文末参考文献在预览/导出阶段生成，不写回 Markdown。
- 新增文献条目编辑器、搜索、插入引用、当前引用管理、解除引用；库条目删除二次确认，删除被引用条目时级联解除所有文档中的引用。
- 正文引用右键「删除引用（解除引用）」；侧栏「当前引用」tab 仅解除引用，不删除库条目。
- 支持 RIS、BibTeX、CSL JSON 导入和导出，保留题名/作者/年份/DOI 等元数据。
- 图谱新增文献引用节点和引用边：引用节点连接到引用所在的最近标题节点（无标题时连到文档根），引用边只读，删除必须回到正文或当前引用 tab。
- 悬浮或点选引用时，文献详情显示在侧边栏的「信息」视图。

### 新增（知识图谱）
- 图谱数据升级为工作区级 `<workspace>/.techwriter/graph.json`：全局 `docs/links/views`，支持跨文档链接、每个外部文档一个枢纽节点，以及具体标题/锚点目标节点。
- 每个文档默认显示与自身直接相连的一跳边，可按节点展开邻居；指向本文档的入边可本地隐藏，从本文档指出的出边可全局删除。
- 新增统一节点右键菜单：复制链接路径、指向剪贴板、从剪贴板链出、建立链接、展开邻居/标题、定位到思维导图、从图谱移除。
- 新增 8 个边界锚点、边弯曲方向/曲率右键菜单、自环回环、边端点随节点移动在边界跳动、树边 S 曲线与手动画布。
- 新增节点排斥、节点吸引、边弹性、惯性、碰撞分离、加载时全图松弛和「重置布局」；支持父节点拖动时子节点跟随，可关闭相互作用改为纯跟随。
- 新增「子节点星形散布」，递归将后代按子树叶子数径向展开为爆炸图。
- 设置新增「知识图谱」分区，集中管理静态/动态/标题层级、独立节点排列、相互作用、排斥/弹性/吸引力/惯性；图谱侧栏重新命名为「图谱」。
- 图谱渲染迁移到 PixiJS/WebGL，保留 Canvas2D 交互/工具栏层；边几何、节点锚点、屏幕点、焦点计算均有缓存。

### 新增（布局与阅读）
- 新增独立右侧「信息」栏，集中显示术语、内部/外部链接、笔记、文献引用和节点链接信息；旧悬浮窗停用，避免多浮窗重叠。
- 信息栏与右侧控制栏均支持拖拽调宽、双击恢复默认宽度，宽度持久化；右侧控制栏收起时信息栏仍保留。
- 标签页缓存：切换 tab 恢复视图、滚动位置和源码选区，不重复解析已渲染文档。
- 打开大文档时显示读取/解析/渲染进度。
- 编辑区滚动条移动到正文与右侧栏之间，支持拖拽、轨道和滚轮。
- 思维导图支持全屏，全屏下降低 DPR/overlay 开销；图谱支持「展开邻居」、布局重置和模式切换。
- 标题支持逐级展开/折叠，H1/H2 折叠逻辑与 H3–H6 分离；节点悬浮工具条优先于边命中。
- 寄存器表支持按地址偏移排序，寄存器编辑窗与侧栏标记地址范围重叠。

### 修复与稳定性
- 修复跨文档节点重复、文档枢纽与具体 xref 目标身份混用、入边/出边删除语义不一致。
- 修复图谱边全部缺失、树边变成直线、手动连接变直线、节点自环不可见、图谱重启不加载等问题。
- 修复含引用/笔记链接的文档在编辑时被错误序列化（`\[@key\]`、`****`）的问题；光标丢失时不再把引用插到文档开头。
- 修复中央图谱保存覆盖、旧 `.nodes.json` 迁移、SQLite `library_id` 迁移时索引先于 `ALTER TABLE` 导致的启动失败。
- 新增中央图谱写入备份（`graph.json.bak`）和文献库 SQLite 升级路径。

### 数据与兼容性
- 旧图谱 sidecar `<文档>.nodes.json` 保留原文件；首次缺少中央图时会尝试导入。
- 旧文献 `.refs.json` 保留原文件；v1.1.0 启动时会尝试导入默认库。
- **不兼容变更：** 旧 `[[cite:key]]` 不是 v1.1.0 的主引用语法，建议改为 `[@key]`；旧数据文件不会被删除。
- 65k 节点级别的实验性空间索引/视口过滤已回退，v1.1.0 以常规文档规模（数百到数千节点）为优化目标；超大图可能较慢。

### 验证
- 全部 UI JavaScript `node --check` 通过；`cargo check --release`、`cargo test --release refs` 通过；`git diff --check` 通过。
- 实测：标签切换、打开进度、独立信息栏、右侧栏收起、文献条目 CRUD、Pandoc 引用、GB/T 参考文献、搜索/样式切换、导入导出、图谱引用节点。
- 已用本地自签名证书签名发布 exe；其他电脑未信任证书时 SmartScreen 仍可能提示“未知发布者”。

## 2026-11-24（周二）· v1.0.16

### 新增（右键上下文菜单）
- 替换 WebView 默认右键菜单，按区域提供操作：标签栏、活动栏、侧栏各面板、编辑区、源码/预览/媒体、右侧栏、弹窗输入框和空白区。
- 菜单项直接调用已有函数，不复制业务逻辑；无选区或不可用时对应项自动禁用，菜单紧贴鼠标并受视口边界约束。

### 改进（授权）
- 授权面板移入「设置 → 授权」，显示本机机器码、授权状态和导入/清除入口；帮助对话框不再重复授权入口。
- 导入许可证失败时错误信息包含实际目标路径，便于定位权限或目录问题。

### 新增（独立发证台）
- 新增 `tools/license-issuer-py`：Python + Tkinter 发证工具，支持粘贴用户机器码或「填入本机」读取当前电脑，选择三档授权、时长、功能位，签发/校验许可证并复制 JSON。
- 提供 PyInstaller 单文件 exe 构建脚本，使用 `--runtime-tmpdir "runtime"` 避免部分环境 `%TEMP%` 解包限制；发证私钥不进入安装包。

### 验证
- 右键菜单在浏览器 iframe 回归和桌面 WebView2 中验证：默认菜单被替换，按区域显示，动作可执行，Esc/外部点击可关闭。
- 全部 UI JavaScript `node --check` 通过；发证核心与 App 授权导入测试通过。

## 2026-11-24（周二）· v1.0.15

### 改进（设置对话框）
- 设置窗口的四个分组（寄存器图形、界面、侧边栏顺序、悬浮提示）改为可折叠；打开时默认展开「寄存器图形」，其余分组点击标题展开或收起。
- 新增固定在标题栏右侧的关闭按钮；滚动设置内容时，标题栏、关闭按钮与底部「取消/保存」保持不动。
- 设置窗口最大高度改为窗口高度减去 96px，上下各留出 48px 间距，不再贴着窗口边缘。

### 验证
- 浏览器 iframe 回归全部通过：4 个分组存在、首组展开其余收起、标题可折叠、关闭按钮存在且点击可关闭、窗口上下边距各 48px、内容可滚动且滚动 227px 后标题/关闭按钮/底部操作栏位置不变、折叠分组内隐藏的「过渡动画」仍可保存并生效。

## 2026-11-24（周二）· v1.0.14

### 新增（界面动画开关）
- 设置 → 界面新增「过渡动画」复选框，状态写入 `sf-desk-motion`；关闭后给 `<html>` 加 `reduce-motion`，统一停用全部 CSS 过渡与闪烁动画。
- 所有 JS 平滑滚动改走 `SF.motion.behavior()`，关闭动画时返回 `auto`，大纲、标注、术语、引用、节点图谱的跳转立即完成。

### 移除（静态格式栏）
- 取消正文上方常驻的格式栏（`#format-bar`），正文上移 42px，粘性标题与源码/并排/媒体视图高度同步改为从 92px 起算。
- 加粗、斜体、下划线、行内代码移入划词浮动工具条，与高亮、笔记、术语、引用、节点、链接并列；块级与插入命令继续由斜杠命令提供，并在斜杠菜单补充「下划线」。
- `Ctrl+B / I / U` 修正键名映射（原先传入 `b/i/u`，实际未执行），现在渲染、源码、并排视图都能加粗/斜体/下划线。

### 修复
- 下划线在 DOM → Markdown 往返中保留为 `<u>…</u>`，保存后重新渲染不再丢失格式。
- 移除格式栏后，顶部停靠偏移统一以顶栏 + 标签栏（92px）测量，不再依赖已被删除的元素。

### 验证
- 浏览器 iframe 回归 29 项全部通过：格式栏不存在、动画开关持久化与 `reduce-motion` 生效、过渡时长为 0、平滑滚动为 `auto`、划词工具条加粗/下划线/行内代码、Markdown 往返、渲染与源码视图 Ctrl+B、粘性标题/正文 92px 布局。
- `node --check` 通过：`core.js`、`app.js`、`annotations.js`、`markdown.js`、`slash.js`、`links.js`、`nodegraph.js`。

## 2026-11-23（周一）· v1.0.13

### 重构（有向图链接系统）
- **图模型**：思维导图只负责显示，底层统一为有向图。每个标题/静态/动态/文档/网址都是节点，每条连接都是有向边；节点分被动节点（标题层级）和主动节点（划词静态节点、笔记动态节点）。
- **边的分类**：层级之间的边、层级与其直接挂载的静态/动态节点之间的边为被动边；静态/动态节点指向任意节点的边为主动边。主动边橙色实线 + 箭头，自动推导的主动边橙色虚线 + 箭头，层级主干沿用分支配色、无箭头。
- **删除语义**：删除节点级联删除所有入边/出边并同步 sidecar，不留下孤立边；删除主动边只删边、不删节点；被动层级边由文档标题结构决定。
- **虚边/虚节点**：链接目标文档不存在时生成 `missing` 虚节点和虚边，可单独删除，不要求目标文件存在。
- **悬浮通路**：悬浮节点或边时按有向邻接表做正向/反向 BFS，凸显完整通路；工具条可切换「仅高亮选中」。边支持命中检测、悬浮提示和点击删除主动边。
- **边层级与避让**：先画节点、再画边，并用 even-odd 裁剪把边限制在节点矩形之外，边不会被节点遮挡也不穿过文字；同一对节点之间的多条边分配不同端口车道，非树边再加稳定弯曲偏移，避免完全重合。
- **视口保持**：新增笔记/静态节点、添加连接时保留当前缩放与平移，不再自动回到 fit；只有显式「复位」、切换文档或重新打开面板才重新居中。
- **静态/动态统一交互**：两类主动节点使用同一套节点悬浮标题、连接列表和 `+`/`×` 工具窗；静态节点没有笔记内容，但仍可创建连接、跳转和删除。

### 重构（节点折叠与样式）
- H1–H3 默认展开，H4–H6 默认折叠；悬浮标题出现 `▸/▾` 可逐级展开/折叠；H1–H6 仍可分别勾选。
- 静态、动态节点各自有显示开关；隐藏标题层级时，其下节点重定向到最近可见父节点并用棕色虚线表示；取消隐藏后按文档结构恢复，不改写规范图。
- 节点外框按完整标题自适应、不截断；文字大小与 `view.scale` 同步缩放，与节点框比例锁定。
- 采用技术风配色：冷色分支、深青根节点、静态/动态节点独立底色、点阵画布、虚线虚节点。

### 编辑（单 Markdown 持久化）
- 静态节点标记简化为 `[[n:id|所选文字]]`，直接包裹划词内容。
- 动态节点使用 `[[d:id|所选文字]]`，笔记正文写入文末隐藏块 `<!-- sf-notes {...} -->`；一个 Markdown 即可恢复全部静态/动态节点，不再依赖 localStorage。
- 旧 `[[anchor:...]]` 与 localStorage 笔记在保存时自动迁移到新格式。

### 移除
- 取消侧边栏「链接」管理面板及其活动栏入口；主动连接只在节点图谱的连接弹窗/悬浮工具中创建和删除。

### 性能
- 默认只布局和绘制可见层级（当前 ECSS 文档 331 个标题中默认显示 32 个），折叠层级只保留描述符，不创建画布节点。
- 工作区文档扫描异步执行，打开图谱不被大工作区扫描阻塞；大文档 Markdown 渲染仍走 Rust 快速路径。

## 2026-11-23（周一）· v1.0.12

### 新增（节点图谱取代旧知识库思维导图）
- **统一节点模型**：当前文档根、节点（原锚点）、笔记、H1–H6 全部标题都成为节点；基类节点包含 `id/type/title/links`，节点带 `anchor`，笔记节点带 `note`，标题节点带 `heading`，文档根节点带 `path`。图片不生成节点。标题节点默认覆盖全部层级，可整体取消。每篇 Markdown 默认有一个根节点，名字就是文件名。
- **任意数量连接**：节点可连接到本文档的其他节点、任意外部网址、其他 Markdown 文档的根节点。标题节点默认覆盖 H1–H6 全部层级，可在图谱工具条逐级勾选。显式连接保存在文档旁的 `<文档名>.nodes.json`，不污染 Markdown；笔记内部的 Markdown 链接（`#锚点`、http(s)、`.md`）自动显示为虚线边。
- **悬浮工具窗**：图谱中悬浮节点出现 `+` 和 `×`。`+` 打开连接弹窗，可连接本文节点/网址/其他文档根，也可直接新建并连接「笔记节点」「锚点节点」；`×` 删除节点（节点、笔记、标题会同步删除正文内容；文档根节点与网址只清理连接）。
- **节点图谱布局**：画布占满整个侧边栏；按 H1–H6 全部层级构建横向树（文档根 → … → 节点/笔记），节点外框宽度按完整标题自适应、不截断文字；文字大小随 `view.scale` 与节点框同步缩放；H1–H6 可分别勾选，隐藏层级后其子节点挂到最近可见父节点并用虚线表示；平滑贝塞尔主干、按顶层分支配色、圆角节点；跨节点链接中，主动创建的连接用橙色实线 + 箭头，自动/被动连接用灰蓝虚线；连接根据两端位置自动选择左右/上下边并画成连续弧，减少转向。悬浮节点时同时高亮全部连接并列出多个目标。滚轮缩放、拖拽平移、「复位」适配。状态栏显示节点数、显式连接数、根节点。
- 旧「知识库/思维导图」面板及其层级/反向链接/仅存在笔记控件被替换；旧 `kb.js` 不再加载。

### 编辑（斜杠与自动 Markdown）
- **斜杠命令可在任意行触发**：只在光标前识别 `/query`，执行时只删除 `/query`，保留该行其余文字；标题/列表/引用作用于当前行，表格/代码块/分隔线在非空行时插入到该行之后。
- **选区斜杠命令**：选中文字按 `/` 不破坏选区，菜单打开后可用键盘输入查询；`Enter` 对选区执行加粗/斜体/删除线/代码/笔记/锚点/链接等命令，取消则保留选区。
- **输入即渲染（常用 Typora 语法）**：行首 `# `…`###### `、`> `、`- `、`1. ` 自动转换为标题/引用/列表；```` ``` ```` + Enter 转为代码块；`**粗体**`、`*斜体*`、`__粗体__`、`_斜体_`、`` `代码` ``、`~~删除线~~`、`[文字](url)` 在闭合时自动渲染；`\*`、`\#` 等反斜杠转义保留为字面量，并在 Markdown 中还原转义。
- 斜杠菜单保留表格行列对话框、空代码块、公式，新增删除线与笔记/锚点节点命令。

### 修复与调整
- 笔记/锚点/标题删除后，图谱与正文同步更新；链接增删、重命名标签、切换文档都会刷新节点与边。
- 节点图谱的侧车 JSON 读写失败时仅提示，不阻断正文编辑。
- 修复悬浮 `+` 按钮消失：节点与工具按钮之间加入连续的 hover 保持区，鼠标移向按钮时不再清空悬停；鼠标位于按钮上时隐藏浮动标题，避免遮住 `+`/`×`。

### 测试与验证
- 浏览器输入规则回归：`# ` → H1；`**粗体**` → `<strong>`；`\*` → 字面量 span；`` `code` `` → `<code>`；```` ``` ```` + Enter → 代码块；`abc/h1` → `H1|abc`（保留行内其余文字）；选区 + `/bold` → `<strong>选中文字</strong>` 且菜单可输入查询。
- 浏览器节点图谱回归：根节点 + 锚点 + 标题节点渲染；悬浮根节点 `+` 打开连接弹窗；添加 `https://example.com/graph` 后节点数 2→3、边数 1→2；删除连接后回到 1 条结构边；弹窗关闭。
- 桌面端实测：v1.0.12 启动后 ECSS 文档以标题/锚点组成节点图谱，文档根标题取文件名，节点面板与主编辑区无 JS 报错；连接弹窗、URL 节点与边增删由浏览器回归验证。

## 2026-11-23（周一）· v1.0.11

### 修复（知识库语义对齐 Obsidian）
- **链接身份改为「路径 / 文件名 / 别名」**：不再把第一个 H1 当作链接目标。支持 `[[文件名]]`、`[[文件夹/文件名]]`、同级相对路径（`./`、`../`）和 frontmatter `aliases`；`[[目标#小节]]`、`[[目标#^块]]`、`![[目标]]` 都指向同一篇笔记。H1 只在全库唯一时作为旧链接的兼容回退，标题重名时不再猜错。
- **同名文件按目录距离解析**：同一文件名出现在多个目录时，优先源笔记同目录/最近的路径；需要精确指向时写路径。与 Obsidian「shortest path when possible」的链接格式一致。
- **未创建的链接不再丢弃**：目标不存在或标题重名时显示为虚线「未创建」节点（Obsidian 的 unresolved links）；新增「仅显示存在的笔记」过滤（对应 Existing files only）。`[[anchor:…]]`、`[[cite:…]]` 是应用内标记，不再被当成笔记链接。
- **局部图谱改为无向层展开**：出链与反链都算一跳，层级语义与 Obsidian local graph 一致；关闭「显示反向链接」才退化为只沿出链展开的思维导图。互为链接、环、交叉边每对只画一条，不再重复绘制。
- **保存后立即更新图**：此前 `noteChanged()` 只更新解析结果、不重建图，编辑链接后图谱不刷新；现在保存当前笔记即刷新节点与边。重新打开面板会增量重扫，按文件 mtime 复用未修改笔记的解析结果，删除/重命名/新增文件在下一次扫描生效。
- **解析更接近 Obsidian**：frontmatter 的 `aliases` / `tags` / `title`、Markdown 内部链接 `[x](Note.md)`、frontmatter 属性中的 `[[链接]]` 都纳入；围栏代码块与行内代码里的链接、标签忽略；`[[#小节]]` 不再被误判成 #标签。
- 修复当前文档不在索引中时会落到「链接最多的笔记」、且扫描完成后不回切当前文档的问题。
- **笔记与链接互相破坏**：给笔记文字加链接时不再用笔记内容替换原文，而是保留选区的 `<mark>/<strong>/<em>` 再外包 `<a>`；链接编辑器新增「移除链接」，只拆 `<a>`、保留文字和笔记标记；打开链接/表格弹窗不再提前把文档标记为脏并触发一次 DOM→Markdown 往返。
- **DOM→Markdown 往返改写格式**：修复 `<div class="note">` 被写成 blockquote、有序列表 `1.` 变成 `1.  `、空表格单元格被写成断行伪表格三个问题；表格序列化补齐对齐标记。
- **斜杠命令按 Typora 调整**：表格先弹「插入表格」行列对话框（默认 4 行 × 3 列），代码块插入空块并把光标放进去，新增公式，去掉会插入“文本”占位符的行内命令；支持拼音过滤。
- **源码/渲染位置对应**：切换视图时记录「最近标题 + 标题内比例」，按同一标题恢复滚动位置。
- **大纲层级缩进**：每层改为 8px 缩进 + 一条浅色引导线，缩进克制但层级一眼可分；深层层级不再过度缩进或与父级平铺。
- **寄存器悬浮引出线从鼠标所在的位开始**：之前无论鼠标落在宽位域的哪一段，都从位域中心起画；现在竖线从鼠标对应的位向下引出一小段，再按左右空间水平指向名称标签，鼠标在宽位域内左右移动时折线跟随。
- **知识库空图引导**：当前笔记还没有双链时，画布上直接提示「写 [[文件名]] 建立双链」以及单击/双击/滚轮/拖拽的用法，不再只显示一个孤点。
- **粘性章节标题位置与尺寸**：缩放后 `--sf-sticky-top` 误用了渲染像素（CSS zoom 下被二次放大），面包屑会浮到正文中间；现在 sticky top 由格式栏的布局像素（`top` + `offsetHeight`）计算，面包屑绝对定位在 sticky 层内，滚动/缩放/侧栏变化后重新失效并测量标题位置。窄窗口或高缩放时自动进入紧凑模式：收紧字号、间距并隐藏 H1/H2 徽标，超长标题用省略号。

### 优化
- 图谱以根节点为圆心自动缩放；悬浮节点显示完整标题、路径与出链/反链数；未创建节点使用虚线框与虚线边，悬浮时相邻节点保持高亮、其余淡化。
- 重新打开知识库面板时不再整库重读：目录增量扫描 + mtime 缓存；索引上限仍为 400 篇并在状态栏提示。
- 局部图只显示与根相连的笔记；状态栏新增「另有 N 篇未显示」，避免看到单个节点时误以为索引失败。

### 测试与验证
- Node 语义回归 51 项全部通过：frontmatter/标签/代码块过滤、文件名 / 路径 / 相对路径 / 别名解析、同名文件最近匹配、重名 H1 不猜、未创建节点合并、无向层级与反链、环边去重、自链接忽略、mtime 缓存复用与删除、索引上限等。
- 浏览器 Canvas 实测：5 篇笔记 + 1 个未创建节点渲染 6 个节点 / 6 条链接；关闭未创建、关闭反链、调整层级、切换根节点均无控制台错误，根节点保持在画布中心。
- 浏览器回归：笔记覆盖链接边界后源码不变；给笔记加链接只新增 `[文字](url)`、不替换原文；移除链接后文字与两个笔记标记都在；空 4×5 表格序列化为 4 列 × 5 行合法 GFM 表格；源码↔渲染切换后同一标题保持在视口附近。
- 桌面端实测：大纲层级缩进/引导线在含 5.3.3.1 深层的文档中逐级可辨；寄存器悬浮线起点与鼠标所在位一致（宽位域内左右移动跟随）；知识库空图提示可见。
- 桌面端实测：SpaceFiber 工作区（6 篇 Markdown）中知识库以当前文档为根，`[[anchor:…]]` / `[[cite:…]]` 未生成假节点；新提示文案与「仅显示存在的笔记」过滤控件显示正常。粘性章节标题在 100% / 130% 缩放下紧贴格式栏下沿、滚动多个章节位置保持不动；200% 缩放时正文列变窄，标题自动进入紧凑/单级模式。

### 未实施（评估后暂缓）
- Obsidian 的 Tags 图谱节点、Unlinked mentions 与全局图谱本次未加入；先把链接解析、未创建节点和无向局部图层级做正确，这三项涉及新的交互与布局，留待后续版本。

## 2026-11-23（周一）· v1.0.10

### 修复
- **缩放后寄存器位域图错位**：位标尺用等分网格、位域段却用 flex 比例，每段固定的内边距与边框又被计入宽度，导致位域边界逐段偏离刻度（32 位 CTRL 单段最大偏差约 17px，窗口放大、可视宽度变窄后更明显）。现在位域行与标尺使用完全相同的 `grid-template-columns: repeat(N, minmax(0, 1fr))`，每个位域按位宽 `grid-column: span N`；8/16/32/64/128 位（含自动拆分）寄存器全部逐位对齐。
- **缩放后位域悬浮名称跑到可视区外**：位域图在窄容器里会横向滚动，旧逻辑把引出线、标签夹在整个位域图的宽度里，标签可能被滚出当前可见区域而消失；界面走 CSS `zoom` 回退时，`getBoundingClientRect` 还会让坐标被二次缩放。现在统一用布局像素（`offsetLeft/offsetWidth`、`scrollLeft/clientWidth`）定位，折线起点与标签都夹在可见区域内，横向滚动时跟随重定位。
- **寄存器侧栏预览的悬浮名称被裁掉**：预览容器把位域图底部留白压成 0，悬浮标签落在滚动容器外被裁切；恢复 26px 留白，与正文一致。

### 优化
- **大纲按章节号无限层级嵌套**：标题文本带章节号时（如 `5.3.3`、`5.3.3.1`），按编号前缀自动建树，不再受 Markdown 标题级别限制；`5.3.3.1` 收进 `5.3.3`，`5.3.3.1.2` 继续向下，任意深度都可折叠。无编号标题仍按 H1–H6 层级排列。
- **大纲缩进改为按树深度计算**，深层章节不再与父级平铺；补齐 H6 的收集、字号与跳转。
- **笔记悬浮窗可操作**：悬浮带笔记的标注时，弹窗展示笔记内容并提供「设为锚点」「设置链接」两个按钮；移入弹窗不会消失。
  - 设为锚点：在笔记位置插入锚点标记，链接侧栏立即收录，可被正文其他位置引用。
  - 设置链接：选中笔记文字并打开链接编辑器，可指向文内锚点或外部网址。

### 测试与验证
- 大纲单元测试 9 项通过：`5.3.3.1` 归属与深度、`5.3.4` 同级、H6 收集、无编号标题不阻断编号嵌套、纯无编号文档按层级排列等。
- 桌面端实测：SpaceFibre 文档大纲中 `5.3.3.1 SKIP` 等小节收进 `5.3.3 通道控制字`；笔记悬浮窗按钮可点击并完成锚点创建。
- 寄存器位域图几何诊断（真实 `doc-theme.css`/`app.css` + `regmap.js`，无头浏览器读取 DOM 布局像素）：
  - 100%、780px 容器：25 个位域图全部逐位对齐，最大偏差 0.11px（修复前 CTRL 累计 16.89px）。
  - 140% 缩放、520px 容器并横向滚到最右：被滚出视口的 `LOOPBACK [31]` 标签仍位于可见区（左 28px、宽 81px、视口 467px）；横向滚动后标签随重定位。
  - 75% 缩放、1200px 容器：8/16/32/64/128 位（DMA_DESC 拆 4 段）寄存器最大偏差 0.31px。
  - 寄存器侧栏预览（260px、140% 缩放）：悬浮标签同时落在可见区与纵向留白内。
  - 导出的独立 HTML：位域行为 grid、位域 `grid-column: span 1`，悬浮标签可见。
- 桌面端重建后实测：140% 缩放下 CTRL 位域框与 31…11 刻度逐位对齐，位域图横向滚动条正常。

### 未实施（评估后暂缓）
- `content-visibility:auto` 会干扰正文编辑器的高度测量、滚动定位与标注重锚，暂不启用。
- 用 tauri-wire 替换 JSON IPC 涉及前后端命令层整体改造，风险与工作量较大，留待单独评估。

## 2026-11-23（周一）· v1.0.9

### 优化
- **活动栏增加中文标签**：每个图标下方显示名称（文件 / 大纲 / 链接 / 图表 / 标注 / 术语 / 寄存器 / 附录 / 知识库 / 参考 / 控制），活动栏宽度由 46px 调整为 58px，不再只靠图标和悬浮提示辨认。
- **数量角标改为安静样式**：去掉红底白字的胶囊，改为图标右上角的 9.5px 灰色等宽数字；数量为 0 时自动隐藏，只有鼠标悬浮或选中时才略微加深。
- **侧栏标题同步计数**：面板标题显示「链接 · 12」「图表 · 3」这样的数量，与活动栏数字来自同一来源。
- **修复切换文档后计数残留**：所见即所得视图切换文档时补一次空闲刷新，活动栏数字与侧栏标题不再沿用上一篇文档的数量。

### 测试与验证
- 无头浏览器截图检查：11 个图标标签、3 个非零角标、0 值角标隐藏、底部「控制」标签与窄窗口布局均正常。
- 桌面端实测：切换「链接」「图表」「参考」时侧栏标题数量与活动栏一致，寄存器面板布局未受栏宽变化影响。

## 2026-11-23（周一）· v1.0.8

### 修复
- **打开含 64/128 位寄存器的文档报 `wrap is not defined`**：删除折行模式重构时残留的两处 `wrap` 变量引用，拆分渲染恢复正常。
- **位域悬浮被原生提示框遮挡**：位域段不再设置 `title`，完整名称统一由自绘折线标签显示，系统提示框不会盖住图形。
- **切换标签后面包屑残留**：粘性章节标题在文档切换时清空签名并按新文档重建，不再显示上一份文档的 H1/H2。
- **列表命令拆坏标题**：对标题执行有序/无序列表时先把标题块降为正文，避免生成「空 `#` + 列表」；Markdown 序列化阶段也会丢弃空标题，防止把损坏结构写回文件。

### 测试与验证
- 无头渲染测试 10 项通过：32/64/72 位寄存器渲染、拆分行数、悬浮折线 `M… V13 H…`、完整名称、高亮与移出复位。
- Markdown 往返测试 6 项通过：原文档往返长度一致、H1 保留、空标题被丢弃、列表项文字保留。
- 应用实测：打开 64/128 位寄存器文档正常显示；悬浮 `PRESCALE [11:8]` 出现折线与标签且无系统提示框；标签切换后面包屑随文档更新；打开/切换/失焦后两份文档 SHA-256 均未变化。

## 2026-11-23（周一）· v1.0.7

> 该版本已在 Gitee 标记为「已撤回」并移除安装包：打开含 64/128 位寄存器的文档会报 `wrap is not defined`。请使用 v1.0.8。

### 优化
- **寄存器位域图改为「名称内嵌 + 悬浮引出」**：
  - 名称与位号默认直接画在位域框内，位宽过窄时按省略号截断，不再预生成一整片引线标签区；
  - 只有鼠标悬浮某个位域时，才用折线引出完整名称：第一段竖直落到固定高度，**第二段始终水平**并指向名称标签；
  - 标签按实际排版宽度测量，右侧放不下自动翻到左侧，两端贴边时收缩横段，保证不出界；
  - 折线与标签沿用访问属性配色（RW/RO/WO/特殊/保留），位域高亮仍保持原有的淡化 + 提亮方式。

### 测试与验证
- 截图验证：默认状态仅框内名称，无引线；悬浮 `CS_POL` 时出现「竖直 + 水平」折线与 `CS_POL [30]` 标签。
- 边界验证：最左位域（bit 31）向右引出、最右位域（bit 0）自动向左引出、超长名称（221px）在 1095px 容器内仍不出界，横段长度与标签边缘像素级对齐。

## 2026-11-23（周一）· v1.0.6

### 新增功能
- **知识库（思维导图）**：活动栏新增「知识库」，扫描工作区内所有 Markdown 笔记，按 `[[双链]]` 关系生成可交互思维导图。
  - 设计参考 Obsidian 的 vault / wikilink / local graph：笔记是节点，双链是边，标题取首个 H1，缺省用文件名；
  - 默认以当前文档为根展开 2 层，层级可在 1–4 间实时调整，可开关「反向链接」；
  - 交互：单击节点跳转文档、双击设为根、滚轮缩放、拖拽平移、一键复位；
  - 性能：Canvas 2D 渲染（非 DOM），径向树布局一次算完，无物理模拟循环；缩放/拖拽/悬停只重绘、不重排；缩放与外部变更按批次增量更新索引；索引上限 400 篇并给出提示。

### 修复
- **寄存器位域图标签重叠**：引线标签改为逐层向下避让（同层不重叠，下层不压上层文字），并给标签加不透明底色，标签不再被其他引线划断。
- 大纲与跳转选择器补齐 H5，修复 `h5` 标题在大纲高亮、标题跳转、并排预览定位中丢失的问题。

### 优化
- 大纲侧栏支持 H1–H5（折叠层级到 H4 以下内容仍可展开查看），补充 lvl5 字号与缩进。

### 测试与验证
- 知识库测试（Edge 无头直连 `ui/js/kb.js`，模拟 Tauri 文件接口）13 项全部通过：标题解析、双链解析（跳过行内代码）、标签解析、工作区索引、根节点选择、边关系、标题命中、层级调整、反向链接开关、状态统计等。
- 寄存器图截图验证：`LOOPBACK 31 / CS_POL 30 / CPHA 29 / MODE 28:27 / DIV 26:20` 逐层错开，无重叠。
- `cargo test`（src-tauri）12 项全部通过。

## 2026-11-23（周一）· v1.0.5

### 新增功能
- **授权发证工具（`tools/license-issuer`）**：独立 Rust CLI，为他人签发离线 Ed25519 许可证，支持：
  - **等级**：个人版（personal，默认 365 天）、团队版（team，默认 365 天）、企业版（enterprise，默认永久）；
  - **时长**：`--days N` 任意天数、`--permanent` 永久，或交互向导里选 30 / 90 / 180 / 365 天 / 永久 / 自定义；
  - **机器绑定**：按用户提供的机器码签发，一证一机；
  - **备注留痕**：`--note` 写入载荷（签名保护，改不了），并追加 `issuance-log.csv` 发证台账；
  - **补签**：`--backdate N` 按 N 天前签发，用于续签/补单；
  - **交互向导**：不带参数直接运行，或双击 `发证工具.cmd`，按提示选等级与时长。
- **`patch` 命令**：把本机公钥自动回写进 `src-tauri/src/license.rs`（分段格式保持不变），避免手工粘贴出错。
- **`verify` 命令**：按 App 内置公钥验签，并检查机器绑定与有效期，发证后当场自证可用。
- **文献库与自动编号**：
  - 编号改为按**正文首次引用顺序**实时计算，插入、删除、调整顺序后自动跟随，无需手工维护；
  - 新增「更新引用」按钮：把当前顺序固化写入 Markdown（重排正文标记与文末条目），并把未被引用的条目移出正文尾部；
  - 打开文档时自动整理一次，正文尾部只保留被引用的文献。
- **文献侧栏分组**：分为「已引用」「未引用」两组，均可折叠（状态按文档记忆）；未引用条目可一键插入到光标处，也可删除；已引用条目显示编号、引用次数与每处引用的行号。
- **文献库文件（EndNote 风格）**：每个文档配一个同名 `.refs.json`（如 `报告.md` ↔ `报告.refs.json`），保存全部条目（含未引用）；支持导入 `.ris` / `.bib` / `.json`，导出 JSON + RIS（EndNote / NoteExpress 可直接导入）。
- **README**：把使用说明改写为面向新用户的 README，按「安装 → 第一次上手 → 功能」的顺序重写，并注明 WebView2 使用「常青独立安装程序」安装。

### 修复
- **文献侧栏条目一闪而过 / 正文引用变孤立 / 编号回到 1**：渲染视图新增文献时只更新了内存里的 Markdown 副本，正文 DOM 中并没有「参考文献」小节，下一次 DOM→Markdown 回写就把新条目冲掉——侧栏条目闪现后消失、正文 `[n]` 找不到条目、`nextKey` 永远返回 1。现改为：插入上标后以带标记的 DOM 为基准重建 Markdown（含条目）并整页重绘，正文、文件与侧栏保持一致，编号顺延。
- **选中文字被引用标记覆盖**：渲染视图插入引用原先会把选区替换成 `[n]`，现在改为在选区末尾追加，原文保留（与「在文字右上角生成上标」的说明一致）。
- **参考文献条目反斜杠转义**：turndown 把 `[1]` 转义为 `\[1\]`，导致条目解析失败、反复编辑不断累积反斜杠。导出 Markdown 时还原为 `[n]`，同时兼容旧文件里已写入的转义写法。
- **正式密钥对替换**：原内置公钥（`3f9c…83f4`）没有对应私钥，签发不出任何能通过校验的许可证；本次换用正式密钥对（私钥在 `tools/license-issuer/keys/`，已加入 `.gitignore`），授权链路首次真正可用。

### 测试与验证
- 引用回归测试（Edge 无头模式直连 `ui/js` 真实代码）**27 项全部通过**，覆盖：按引用顺序重编号、文末只保留被引用条目、未引用条目留在库中、规范化幂等、无引用时移除尾部小节、代码块内标记不改写、孤立标记生成占位条目、编号映射、插入链路（DOM→Markdown→规范化）、连续两次引用编号 1/2、删除条目跳过代码块、RIS/BibTeX/JSON 导入导出往返、渲染上标编号与尾部分节一致。
- UI 加载检查：`ui/index.html` 在浏览器中无脚本错误，参考文献侧栏正确渲染「已引用 / 未引用」分组与条目。
- `cargo test`（src-tauri）12 项全部通过，其中 4 项为授权链路测试：
  - 工具签发 → App `import_license` 真实导入路径 → `licensed` 且有剩余天数；
  - 篡改载荷任一字符 → 导入失败；
  - 签名合法但机器码不匹配 → 导入被拒（提示「与本机不匹配」）；
  - 过期许可证（`--backdate 60 --days 30`）→ 状态 `expired` 且 `can_export=false`。
- 工具侧 `verify`：有效证 剩余 30 天 ✔；过期证 已过期 ✘；异机证 验签通过但标注非本机。

### 回退记录
- 无功能回退。期间联调测试曾因三个用例并行写同一份 `license.json` 互相覆盖而失败，改用测试内互斥锁串行化后通过，产品代码未改动。

## 2026-11-23（周一）· v1.0.4

### 新增功能
- **引用悬浮窗**：鼠标悬停在正文的 `[编号]` 上标上，弹出该文献的完整内容（编号 + 条目文本），与术语/链接/笔记提示共用堆叠定位，靠近窗口边缘自动翻转；移出即隐藏。单击上标跳到文末对应参考文献条目。
- 新增「设置 → 悬浮提示 → 文献引用内容」开关，可单独关闭引用提示；原生的 `title` 提示已移除，避免与自定义悬浮窗重复弹出。

### 测试与验证
- 引用悬浮窗集成测试 13 项全部通过：上标渲染、原生 title 移除、悬停显示/隐藏、切换文献、设置开关生效、点击打开参考侧栏。

## 2026-11-23（周一）· v1.0.3

### 新增功能
- **导出图片自动内联 base64**：导出 HTML 时默认把 `assets/` 下的本地图片读成 base64 直接嵌入，生成的单文件可独立分发或直接邮件发送，不再依赖同级目录。外部链接与已内联图片保持原样，读取失败的图片回退为相对路径并在控制台提示。
- **参考文献引用系统**：选中正文文字后点「引用文献」，可新建文献或引用已有条目；正文右上角生成 `[编号]` 上标，文末「参考文献」自动追加条目。参考 Zotero / Pandoc citeproc 的「文献库与正文标记分离」模型，正文只存轻量标记 `[[cite:key]]`，因此**删除正文引用不会删除文献条目**。
- **文献侧栏**：每条文献下显示引用次数与位置列表（行号），可折叠、可跳转、可单条删除引用；展开状态按文档记忆。
- **引用悬浮窗**：鼠标悬停在正文的 `[编号]` 上标上，弹出该文献的完整内容（编号 + 条目文本），与术语/链接/笔记提示共用堆叠定位；单击上标跳到文末对应条目。提示可在「设置 → 悬浮提示 → 文献引用内容」关闭。
- **应用内授权面板**：帮助与关于中显示授权状态、机器码、导入/清除许可证入口。

### 设计
- **应用图标重绘**：改为 Typora 风格的圆润观感——超大圆角底板、单一「T」字造型、柔和的暖白渐变与右上角红点；横臂与竖干连接处用同半径圆角过渡，16–256 px 多尺寸 ICO 一并重出。

### 性能优化
- **侧栏拖拽流畅度**：拖拽期间改为直接写侧栏元素宽度与拖拽条位置，不再改动根级 CSS 变量（根变量变更会让所有引用它的规则整体失效重算）；同时给侧栏加 `contain: layout paint style` 把重排限制在自身盒子内，并把面板内容临时按最大宽度排版、只做裁切，避免逐帧重排文字。松手后一次性写回根变量并重算跳转偏移。

### 授权与防破解
- 引入业界通行的**离线 Ed25519 签名许可证**（`ed25519-dalek` + `sha2`）：私钥只在发证端，客户端仅内置公钥。
- 许可载荷绑定**机器指纹**（CPU 型号 + 主板/整机标识 + 磁盘枚举 + 主机名 → SHA-256 前 16 字节），换机即失效。
- 记录最近一次校验时间，**系统时间回拨超过 48 小时**即判定异常并拒绝授权。
- 试用期按机器指纹计时，落盘的是起算时间戳而非明文到期日。
- 验签与状态判定全部在 Rust 侧完成，前端只读取结果；授权状态参与导出功能门禁，改写前端脚本无法绕过。
- 公钥以分段方式拼接，避免完整常量在二进制中可直接检索替换。

### 回退记录
- 无功能回退。首版曾尝试自行实现 Ed25519 验签，考虑到手写曲线运算的风险与可维护性，改为使用业界标准 crate，该自研实现未进入最终代码。

### 测试与验证
- `cargo test`：机器指纹稳定性、许可证载荷往返、Ed25519 签名/篡改检测、试用态不越权，全部通过。
- 浏览器自测：引用插入后在正文生成上标、文末追加条目；侧栏展开/收起、单条删除引用保留条目；导出 HTML 图片为 `data:image/...;base64`。
- 引用悬浮窗集成测试 13 项全部通过：上标渲染、原生 title 移除、悬停显示/隐藏、切换文献、设置开关、点击跳转。
- 拖拽性能：连续拖动侧栏 60 帧，正文区域无重排（`--sboff` 仅在松手时更新一次）。

## 2026-11-23（周一）· v1.0.2

### 新增功能
- **表格对齐（Format Tables）**：一键补齐当前文档中所有 GFM 表格的列宽。工具栏新增「▤」按钮，斜杠命令新增「对齐表格」，快捷键 `Alt+Shift+F`。中文按 2 列宽、英文/数字按 1 列宽计算；保留左/中/右对齐标记（`---` / `:---:` / `---:`）；跳过围栏代码块，正确处理 `\|` 与反引号内的竖线；重复执行幂等。参考 VS Code 扩展 Markdown All in One 的表格格式化能力。
- **应用内版本更新日志**：「帮助与关于」新增「更新日志」折叠区，按 v1.0.0 / v1.0.1 / v1.0.2 展示每个版本的新增、优化与发布说明，后续发版在此追加。

### 性能优化
- **章节偏移缓存**：大纲高亮与粘性标题不再每帧对全部标题调用 `getBoundingClientRect`。标题的文档绝对偏移在内容/尺寸变化后计算一次，滚动时用二分查找定位当前章节；`ResizeObserver` 监听正文高度变化自动失效缓存。
- **实测**：400 个标题、200 次定位迭代，旧实现 10.9 ms、新实现 0.4 ms（约 **27.2×**）；连续 100 个缓存滚动帧内标题 `getBoundingClientRect` 调用次数为 **0**。
- **布局变化回归**：在正文顶部插入 600 px 内容造成整体位移后，粘性面包屑与大纲高亮仍能正确定位，缓存失效逻辑有效。

### 回退记录
- 无功能回退。首轮自动化断言曾把粘性面包屑误取为父级 H1、把居中分隔线正则写错，均为测试脚本问题，修正断言后全部通过，产品代码未回退。

### 测试与验证
- 表格格式化单元测试（浏览器内直接加载 `js/markdown.js`）：11 项断言全部通过，覆盖中英文混排等宽、分隔线、对齐标记、围栏代码块、行内代码竖线、无表格、双表格、幂等性。
- 应用集成测试（iframe 加载真实 `index.html`）：帮助中版本日志 3 条、版本号 v1.0.2、`Alt+Shift+F` 快捷键、工具栏按钮、重复执行幂等，6 项全部通过。
- 粘性标题集成测试：滚动后 sticky 面包屑、大纲高亮、布局位移后两者复测，4 项全部通过。
- 新增/更新测试资料：[docs/testing-checklist.md](docs/testing-checklist.md)。

### 技术追踪
- VS Code 1.112：Find 结果自动关闭（`editor.find.closeOnResult`）、集成浏览器调试、MCP 沙箱；其中「查找交互收敛」用于评估后续文档内查找。
- Neovim 0.12：内置 `vim.pack` 插件管理、LSP 内联补全、LuaJIT 2.1（Lua 插件约 15–20% 提速）、`to_lpeg` 复杂模式约 50% 提速、Markdown Tree-sitter 高亮；其中「缓存/增量计算」思路用于本次标题偏移优化。
- Emacs 31.1：`*Completions*` 改进、窗口/框架管理增强、内置 `user-lisp/` 目录。
- VS Code 扩展生态：Markdown All in One 表格格式化（`Alt+Shift+F`）促成「表格对齐」功能落地。
- App 测试 2026：Maestro 内置抖动容忍与声明式 E2E、Autosana 等意图式/自愈测试、真机矩阵、性能左移与失败证据包。

## 2026-11-23（周一）· v1.0.1

### 新增功能
- **粘性章节标题（Sticky Scroll）**：渲染视图中，滚动到长文档任意位置时，顶部显示当前章节的面包屑（最多两级，如 `H1 TechWriter › H2 三种视图`），点击可跳回对应标题。参考 VS Code / Visual Studio 的 Sticky Scroll。
- **选中字数统计**：选中正文或源码后，底部状态栏显示「选中 N 字」，与全文「约 N 字」并列，便于控制段落与表格文案长度。
- **窄屏活动栏可点击**：修复窗口宽度 ≤ 1000 px 时，收起的侧栏仍覆盖左侧活动栏、导致文件/大纲等图标无法点击的问题（收起态 `pointer-events: none`）。

### 性能优化
- **侧栏重渲染按需执行**：所有相关侧栏（链接/图表/附录/参考文献/寄存器）都收起时，不再在每次键入停顿后把整篇文档转成 Markdown 并重建侧栏；打开面板或切换文档时仍强制刷新，计数徽标保持一致。
- **空闲调度**：侧栏刷新与术语高亮重建改为 `requestIdleCallback` 防抖（带超时兜底），避免与键入、滚动抢主线程；参考 Neovim 0.11 的异步解析思路。
- **滚动路径合帧**：窗口滚动时的大纲高亮、粘性标题、阅读进度合并到单个 `requestAnimationFrame`；并排视图滚动同步同样改为按帧执行，减少强制重排。
- **行号增量更新**：源码/代码视图仅在行数变化时重建行号文本，逐字输入不再反复拼接整段行号。
- **空行号状态复位**：关闭全部标签后重置行号缓存，避免下个文档行号错位。

### 回退记录
- 无。本轮新增功能与优化均通过本地自测，未触发回退。

### 测试与验证
- 浏览器自测（Chromium，960×632 与桌面宽度）：
  - 演示文档正常加载，控制台无错误/警告。
  - 滚动后粘性面包屑正确跟随章节，点击可跳转（`scrollY` 由 736 → 12，标题回到视口 148 px 处）。
  - 选中文本后显示「选中 43 字」，全文统计同步更新。
  - 源码视图追加两行后行号 41 → 43、字数 306 → 322；切回渲染视图术语高亮 12 处完整保留。
  - 链接/图表/附录/参考/寄存器面板均可正常打开，空状态文案正确。
- 桌面端构建：`cargo build --release` 通过；release 程序启动成功、窗口标题正常、无启动错误日志。
- 新增可复用测试资料：[docs/testing-checklist.md](docs/testing-checklist.md)。

### 技术追踪
- Neovim 0.11：异步 Tree-sitter 解析、LSP 诊断去重、内置自动补全，用于指导「重活移出输入主路径」。
- VS Code 1.108–1.112：Sticky Scroll、状态栏选中统计、Snippet 变换、Agent 会话管理。
- Emacs 31.1：补全体验与窗口管理改进。
- App 测试 2026 趋势：AI 自愈/意图式测试、Maestro 声明式 E2E、真机矩阵、性能左移与失败证据包。
