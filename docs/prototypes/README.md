# DigWriter HDL IDE 交互原型

[打开 Atlas 单文件原型](./hdl-ide.html)　·　[外部读取器协议](../../sdk/trace/README.md)　·　[内嵌 HTML 报告](../guide/dual-workbench.md#在工作台中阅读-html-报告)

这份原型用于讨论 HDL 工作区的布局和业务流程。用浏览器直接打开 HTML，或在带报告阅读器的 DigWriter 预览版中打开，确认文件来源后选择「开启交互」。无需服务器、工程文件或额外资源。刷新页面会重置示例。数字、运行时间、版图、时序、信号值和消息均为演示数据。

## 建议先试三条路径

| 操作 | 预期体验 |
| --- | --- |
| 选中层级里的 `u_fifo`，在器件视图和原理图之间切换，双击实例 | 两个视图高亮同一个对象，属性跟随，双击查看对应模块的源码片段 |
| 在「工程」菜单打开 `atlas.xdc`，修改示例并应用，再点「生成位流」 | 这份约束在示例中只用于实现阶段。弹窗列出 `make impl` 和 `make bit`。若改动的是设计源码，前置检查和综合也需重跑 |
| 切换到 `atlas.fsdb`，选中 `tdata`，单击设置 A，按 Shift 单击设置 B，点「RTL 定义」 | 流程栏自动让位给波形，左侧显示信号来源，底部保留结果。跳转到 `axi_dma.sv` 后恢复设计布局 |

波形可左键拖框放大、滚轮缩放、Shift 拖动平移。选中信号后 Shift 加滚轮调整单行高度，包括总线。点击波形文件名可切换 FSDB、FST、VCD 示例。拖动分隔线调整各区大小。右上角可切换布局或主题。Ctrl+Shift+P 查找命令、文件和信号，Ctrl+J 切换结果区，Esc 退出专注。

## 设计取舍

- **一套工作区，多种任务。** 流程导航回答下一步做什么，工程源与属性回答操作哪个对象。源码、网表、器件、时序和波形共享主视图区。下方统一查看运行、消息、日志、报告和 Tcl。分区参考 [AMD UG893 的 Vivado 2026.1 工作环境](https://docs.amd.com/r/2026.1-English/ug893-vivado-ide/Vivado-IDE-Viewing-Environment)。
- **阶段与执行工具分开。** 工程模式下点击顶部 Makefile 查看工程配方、内置 Verilator 示例和 Tcl 批处理示例。运行前展示所选阶段、依赖和命令，完成后按任务类型打开结果。示例依赖关系参考 [AMD UG893 的工程执行流程](https://docs.amd.com/r/2026.1-English/ug893-vivado-ide/Running-RTL-Analysis-Synthesis-Implementation-and-Bitstream-Generation)。目录扫描入口用于演示无工程文件时的层级浏览与脚本流程。
- **复用宿主。** 如果进入正式重构，建议让 DigWriter 全局菜单、标签和命令搜索继续由主窗口管理。原型最上方两行用于独立预览，嵌入正式版时只保留一套全局入口。

## 支持边界

HTML 只在内存中演示编辑、任务排队和波形操作，不访问磁盘工程、不连接远端、不执行脚本命令或真实综合仿真。示例源码为摘录，切换配方不调用实际工具。

FSDB、VCD、FST 在这里使用同一组合成事件。真实 FSDB 接入建议以文件所在主机的兼容读取器为边界，按信号和时间范围请求数据。现有 `digwriter.trace/1` 接口只读，参考程序只演示 JSON。正式接入需补齐工作区扩展名筛选、远端读取路径和授权环境下的实际文件验证。不能以示例波形或 VCS 可执行证明 FSDB 已经解码。

## 复验

项目的开发环境具备 Node.js、Playwright 和 Edge 时，从仓库根目录执行 `node tools/workbench/hdl-prototype.cjs`。该脚本检查页面错误、网络请求、跨视图导航、波形游标与分区、运行依赖、操作中止、主题和命令搜索，并输出离线副本和截图到 `dist/hdl-ide-layout/`。已有隔离的 reports 构建时，还可设置 `DW_DUAL_CHECK=concept` 并执行 `tools/workbench/dual-desktop.ps1 reports`，核对 Windows 内嵌阅读器。
