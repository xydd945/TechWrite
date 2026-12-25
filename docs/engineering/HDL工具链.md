# HDL 分析工具的选择

现有安装包提供 Yosys 0.71.1284、DigitalJS 0.14.2 与 yosys2digitaljs 0.10.3。代码编辑器原来另行探测本机 Slang CLI。两者的文件清单、预处理与诊断范围不同。选型时先直接调用仓库中的构件，只有出现能力缺口时才考虑新增工具。

## 原生与 WebAssembly 的取舍

| 路线 | 能力与许可 | Windows 部署与数据边界 | 本轮决策 |
| --- | --- | --- | --- |
| YoWASP / Yosys + Slang | Yosys 与 YoWASP 使用 ISC，SystemVerilog 前端基于 sv-elab 和 Slang。上游分别使用 ISC 和 MIT。[Yosys](https://github.com/YosysHQ/yosys) · [YoWASP](https://github.com/YoWASP/yosys) · [sv-elab](https://github.com/povik/sv-elab#license) · [Slang](https://github.com/MikePopoloski/slang#license) | 已随程序安装。使用 WebView2 Worker 和虚拟文件系统。现有 WASM 与资源实测合计 85,554,283 字节，无需再捆绑一份编译器。 | 首选。复用综合与解析构件，保留旧 Verilog 配方。 |
| 原生 Slang | 语法、静态语义、类型检查与设计展开。MIT。[项目说明](https://github.com/MikePopoloski/slang) | 需要用户信任、安装和维护可执行文件。可处理本机目录中的包含文件，权限随当前账户。 | 保留本地工具接口供已有用户使用。 |
| Verilator | 支持 SystemVerilog 静态检查及模型生成。可选择 LGPL-3.0 或 Artistic-2.0。[许可](https://github.com/verilator/verilator#open-license) · [检查参数](https://verilator.org/guide/latest/exe_verilator.html#cmdoption-lint-only) | 上游测试 Windows MSVC，构建和完整仿真涉及 C++ 工具链。仅做 lint 时可使用 `--lint-only`。[平台说明](https://verilator.org/guide/latest/install.html) | 本轮未捆绑。移植或分发整套工具的维护成本高于复用已有的 WASM 分析器。 |
| Icarus Verilog | 有 `-tnull` 检查目标和 vvp 仿真路径。主仓库标注 GPL-2.0，各部件以其许可声明为准。[许可](https://github.com/steveicarus/iverilog) · [命令说明](https://steveicarus.github.io/iverilog/usage/command_line_flags.html) | 上游提供 Windows 交叉编译说明。完整仿真要处理生成物、运行时和文件访问。[构建说明](https://steveicarus.github.io/iverilog/usage/installation.html) | 本轮未捆绑。只有需要事件级仿真或针对该工具的兼容检查时才具有独立价值。 |
| 远程工具链 | 可使用工程服务器已有的环境及版本 | 要额外处理源文件传输授权、远程文件一致性、超时、访问控制和工具许可。 | 不自动提交工程。已有 SSH 终端供用户主动使用。 |

Verilator 和 Icarus 在这台测试机的 PATH 中都不可用。表中对两者的判断基于官方文档和现有构建方案，未移植、未执行其仿真，也没有对比它们的运行速度。上述许可核对限于本轮涉及的工具及其上游声明。

## 在本仓库验证前端

直接读取 `ui/vendor/hdl/yosys/bundle.js` 的 `runYosys`，使用 `help read_slang` 核对参数。默认并发在当前 WASM 上报告 `thread constructor failed: Not supported`。指定 `-j 1` 后，可在 Windows Node 环境成功处理两个相互引用的 .sv 文件。

- 用 `--ast-compilation-only --dump-ast` 获取设计层级、参数实际值、类型和实例端口连接。输出的数值地址只在本次编译有效，跨次定位应使用文件、模块名和层级路径。
- 用 `--diag-json` 获取诊断。移除子模块后，测试工程得到 `UnknownModule` 和 `capture.sv` 第 8 行第 3 列，含结束列、严重度及所属实例。
- 用 `--best-effort-hierarchy` 验证设计展开与网表输出。优化、常量传播和模块参数特化会改变综合网表，不能从门级电路图反推所有原始声明。

## 结构、诊断与导航

1. 工程文件以规范化的工作区路径分开保存。首次遇到旧的 `sf-hdl-settings` 时，先读原文、写入新键并逐字读回校验，再记录所属工作区。原键保留。其它工作区独立初始化，清空清单可撤销，磁盘源码不随清空删除。粘贴的大段虚拟源码仍受 WebView 存储配额约束，出现保存警告时可导出文件清单及源码。
2. 批量检查文件签名，按变更读取正文，叠加已打开的编辑缓冲。视图中的目录、文件和符号通过短整数关联。每次完整编译都向 Slang 提供全部选定文件，应用层只复用未改动的正文与声明位置。文件签名相同但内容被外部程序替换时，使用结构页的“分析”强制复查。
3. `hdl-engine.js` 管理一个模块 Worker。综合优先于等待中的检查，每类任务只保留最新等待者。主动取消正在执行的 WASM 会销毁该 Worker 和增量文本索引，下一次补发完整内容。空闲 90 秒回收实例。工程切换时取消旧任务，旧请求不能提交结果。
4. `hdl-elaborate.js` 在 Worker 内缩减 AST。界面显示实例、生成块、包、端口、参数、变量、网络及直接连接。位宽按展开后的有界打包维度、已知标量和可追踪类型别名计算。结构体、未解析类型等保留类型文字，无法确认宽度时不猜数值。实例图展示选中模块的接口，综合图展示优化后的逻辑，波形页用于交互式步进。
5. 编译器诊断以字节列输出并转换为编辑器 UTF-16 坐标。WASM 编译器的精简 AST 没有完整位置表，声明跳转以忽略注释和字符串的词法索引补位。重名作用域、条件编译分支、宏生成名称及复杂转义标识符可能需要手工确认。诊断中的实际文件和范围优先。
6. 默认编译在浏览器的本地虚拟文件系统中进行。可在设置中显式选择本机 Slang 作为编辑器诊断来源。原生命令使用独立临时目录和响应文件，执行 60 秒后终止超时进程，清理临时资料。内置结构页仍用 WASM。只在可信工程开启本机工具，原生工具具有当前用户的文件权限。
7. AI 面板的“引用 → HDL 实例”取当前选中实例、端口、参数、信号、连接与直属子实例。引用预览会显示实际内容，确认后随本次提问发送。引用定位路径留在本机。不要在敏感工程中向未获授权的服务提交信号名、参数值或层级结构。

## 电路图与仿真

通过 [ELK 的 Worker 接口](https://github.com/kieler/elkjs#api) 注入经典 Worker，复用 [DigitalJS 内置的 ELK](../../ui/vendor/hdl/README.md)。缓存只存最近一次布局，以相同顺序的元件、端口、连接、布局设置与几何信息校验。边的临时 ID 在复用时重新绑定，结果不完整则回到原生 DigitalJS 布局。空闲 60 秒卸载布局 Worker。绘制过程中可以取消，清理专属 SVG 画布、监听器和任务。交互仿真、波形采样和 SVG 视图构造仍在 WebView 中执行。原语适配和综合图上的交互仿真不能代替 FPGA 厂商的时序分析和完整事件仿真。
