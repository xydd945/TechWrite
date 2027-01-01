<p align="center"><img src="../../ui/assets/digwriter.svg" width="72" height="72" alt="DigWriter"></p>

# DigWriter 使用手册

[工程预览版 · 工作台控制、工程助手和权限](engineering-assistant.md) · [验证记录](../engineering/engineering-preview.md)

[文件树和大纲 · 缩略图、标尺、分屏与日志定位](../engineering/document-map.md)

[统一工作台 · 18 套预设、HDL 验证、SSH 与悬浮精灵](../engineering/unified-studio.md)

[旧版参考 · 3.3.0 双工作台 · 布局切换、波形草稿与跨工程运行](dual-workbench.md)

[产品首页](../../README.md) · [安装及第一次使用](getting-started.md) · [快捷键](shortcuts.md) · [故障排查](troubleshooting.md) · [开发者指南](development.md)

如果只有一个问题，先看下表。如果想试完整流程，复制 [Atlas 工程](../example/Atlas/)，把这个目录作为工作区打开。工程里有 4 页图纸、3 份 RTL、9 个寄存器和一份可运行的自检。截图中的板卡、信号和会话都用演示材料构建。

|我想做什么|从哪里开始|练习或检查点|
|---|---|---|
|查看本地或远端 HTML|[内嵌报告阅读器](dual-workbench.md#在工作台中阅读-html-报告)|点击目录跳转，在页内查找信号并核对脚本权限|
|在不同任务间切换|[文件、面板、预设、快速打开、命令](workspace.md)|把写规格书和看波形分别存成布局|
|追踪一条跨页网络|[PDF 图纸、书签、标签、OCR 和校对](pdf.md)|在 [Board.pdf](../example/Atlas/Board.pdf) 找到 ADC_CLK 的 3 个图页|
|把设计写成可复核的规格|[Markdown、表格、公式、图表、标注、术语和文献](writing.md)|打开 [图表索引](../example/Atlas/Figures.md)，从正文编号定位采样条件|
|核对寄存器地址|[外设、地址块、寄存器、位域和导出](registers.md)|计算 [CAP_CTRL](../example/Atlas/Registers.md) 的固定码使能值|
|定位采样错一拍的原因|[HDL IDE、源码导航、综合与仿真](hdl.md)|沿 [atlas_top.sv](../example/Atlas/rtl/atlas_top.sv) 找到采样实例并读波形|
|从疑问找到证据|[知识图谱、关系追踪、布局和共享](graph.md)|从「接口约定」追到「数据路径」|
|做数值或电路检查|[工程计算器、ZiroEDA、draw.io、CircuitJS](tools.md)|核对 IRQ_MASK 地址，画一张系统框图|
|采集、回放和分析测试数据|[网络、串口与 PCIe](devices.md)|查看 ADC 序号缺口，在两路虚拟串口分别核对 CRC 与超时|
|复核构建记录或访问远端|[终端、分屏、SSH、SFTP、Remote-SSH、X11](terminals.md)|在本机并排运行端口与地址检查|
|让模型解读指定资料|[AI 问答、上下文、历史与工作区助手](assistant.md)|核对服务和具体发送的行，再回到原始文件验证结论|
|让助手查看或控制面板|[工作台接口与工程技能](engineering-assistant.md)|在 Atlas 副本中创建一份评审记录，再读回核对|
|准备评审和交付|[备份、Git、冲突、协作数据与 HTML 导出](collaboration.md)|按 [联调清单](../example/Atlas/Review.md) 保留复现条件和验证记录|
|复用评审资料|[结构数据、验证记录、本地插件和性能 HUD](extensions.md)|复制当前文档结构，或给团队添加一个本地统计命令|
|复现性能数据|[架构与构建](development.md) · [测量记录](../engineering/工作台升级.md)|先确定样本规模、启动状态、观察范围和统计口径|

## 一次采样如何走完整个工作台

```mermaid
flowchart LR
    A["Board.pdf<br/>ADC_CLK"] --> B["atlas_top.sv<br/>u_lane"]
    B --> C["capture_lane.sv<br/>enable 与 adc_valid"]
    D["Registers.md<br/>CAP_CTRL"] --> C
    C --> E["HDL IDE<br/>检查 count 和 sample"]
    E --> F["Review.md<br/>验证记录"]
    F --> G["Git 或 HTML<br/>交付与复核"]
```

图纸提供网络名，RTL 定义采样行为，寄存器表解释软件怎样控制采样。用 HDL IDE 做一次输入激励，在终端运行独立检查，最后把命令、预期和实际观察写回评审记录。每一步都可以手动完成。AI 问答和远程服务按需配置。

## 使用范围

- 本手册对应当前源码构建。已经发布的同版本号安装包可能仍使用先前界面。请按[安装指南](getting-started.md)核对来源。
- 板图和寄存器数据仅作练习。终端示例可以在本地运行。远程和模型截图使用回环测试服务，截图中的回答来自演示脚本。
- PDF 标签、图谱和检查器都提供定位线索。电气连接、时序收敛、综合签核和正式验证仍需工程文件与目标工具链。
