# TechWriter

**FPGA 工程师的本地 Markdown 文档工作台。**
（别听AI废话，直接看doc/example)
寄存器手册、AXI/PCIe/DDR 接口说明、时序图、框图、引脚表、验证计划、电路仿真和跨文档知识图谱，放在一个可 Git 管理的文档工作区里；不需要把 RTL、波形、表格和仿真截图来回贴进 Word。

- Windows 10 / 11，桌面端离线运行
- 标准 Markdown，文档可以直接进 Git 仓库
- 寄存器、时序图、Mermaid、电路图、表格题注和交叉引用都能直接渲染
- 内置程序员计算器（整数 / 浮点 / 定点三种模式：QWORD/DWORD/WORD/BYTE、有符号补码、HEX/DEC/OCT/BIN、64 位位网格；IEEE-754 binary16/bfloat16/binary32/binary64 编解码与字段检查；自定义 Qm.n 定点换算、舍入与饱和，位网格用暖色/冷色与实线/虚线区分整数位与小数位；十进制转位模式时显示转换误差（绝对值 + LSB / ULP））
- 远程 SSH 工作区：连上 SSH 主机后自动上传并启动 `techwriter-server`，远端目录浏览、编辑保存、PTY 终端与端口转发（Windows x64 / Linux x64 远端）；server 不可用时自动降级为 SFTP 浏览/编辑
- 文档默认不出本机；只有主动使用 AI 助手时才会调用所配置的模型

<p align="center">
  <img src="docs/images/timing-waveform.png" alt="TechWriter 渲染视图：握手时序图、寄存器位域图与 C 代码" width="100%">
</p>
<p align="center"><sub>同一篇 Markdown 里的 WaveDrom 握手时序、寄存器位域图和代码块</sub></p>

## FPGA 文档为什么不用普通 Markdown 编辑器

普通 Markdown 编辑器能写文字，但 FPGA 文档真正难的是这些：

| 文档内容 | 普通编辑器 | TechWriter |
| --- | --- | --- |
| 寄存器表 | 手写表格，位域靠画图 | `regmap` 位域图，可从 C/Verilog 识别 |
| 时序图 | 截图贴图，改一次重画一次 | WaveDrom 源码渲染，改 JSON 即改波形 |
| 框图和状态机 | 外部 drawio/Visio | Mermaid 直接渲染，源码在文档里 |
| 电路调试 | 仿真软件截图，和文档脱节 | `.cir` 独立仿真标签页 + 文档内缩略图，点击回仿真 |
| 模块/验证关系 | 靠目录和记忆 | 动态节点图谱，按标题/笔记/跨文档连接 |
| 引脚/接口表 | 编号手工维护 | 自动表号，`/ref` 交叉引用 |
| 评审意见 | 微信/邮件里散落 | 正文标注、笔记、Git 跟踪 |
| 交付 | 导出 Word/PDF 再传 | 单文件 HTML，图和数据随文档带走 |

## 安装

### 1. WebView2

TechWriter 使用 Microsoft Edge WebView2 作为界面容器。Windows 10/11 通常已内置；启动提示缺失时，安装微软官方 **Evergreen Standalone Installer x64**：

<https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/>

### 2. TechWriter v1.41.0

- **安装版**：运行 `TechWriter_1.41.0_x64-setup.exe`（97,321,323 字节，SHA256 `3885FD25BA28B4E0DBFEB89D0C26FBC6EC0AE2DDA2B429899548038275B1B05F`）
- **便携版**：解压 `TechWriter_1.41.0_x64-portable.zip`（78,160,486 字节，SHA256 `A3E1D14CF87EB79BA853F4118C3AF58A6AAB31BCAA04A8B80BE46BECD0487DDF`），双击 `tech-writer.exe`；不写注册表、不装服务
- 校验单 `SHA256SUMS-v1.41.0.txt` 随发布一起上传，含安装版/便携版/`tech-writer.exe` 三个哈希（`tech-writer.exe` 88,484,352 字节，SHA256 `A5BE14777F7303A835A130DDE8F384860D9BDF13024AF79C073A9F60C4407669`）

构建 + 打包 + 校验（复现口径）：

```powershell
# 本机旧 target 目录被占用，构建输出改到 .tmp-build\tgt；任意空目录均可
$env:CARGO_TARGET_DIR="$PWD\.tmp-build\tgt"
npx --yes @tauri-apps/cli@2.13.0 build --bundles nsis
Compress-Archive -Path ".tmp-build\tgt\release\tech-writer.exe" -DestinationPath dist\TechWriter_1.41.0_x64-portable.zip -Force
Get-FileHash dist\TechWriter_1.41.0_x64-setup.exe, dist\TechWriter_1.41.0_x64-portable.zip -Algorithm SHA256
```

发布页：GitHub <https://github.com/xydd945/TechWrite/releases/tag/v1.41.0> · Gitee <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.41.0>（同一组三个资产，字节数与上面一致）

### 3. TechWriter v1.40.0

- **安装版**：运行 `TechWriter_1.40.0_x64-setup.exe`（97,282,247 B，SHA256 `72a06731b6b24e6af90e70cc7ed1b09016c7b3255169a10191859ebc31062f33`）
- **便携版**：解压 `TechWriter_1.40.0_x64-portable.zip`（78,103,838 B，SHA256 `62e2ba1f8a171b8c4c4264900d655534d63a5d12a595c091b1fc1f676a5d6b9b`），双击 `tech-writer.exe`，不写注册表、不装服务
- 校验单 `SHA256SUMS-v1.40.0.txt`（281 B）随发布一起上传，含安装版/便携版/`tech-writer.exe` 三个哈希（`tech-writer.exe` 88,435,200 B）

构建 + 打包 + 校验（复现口径）：

```powershell
npx --yes @tauri-apps/cli@2 build --bundles nsis
Compress-Archive -Path "src-tauri\target\release\*" -DestinationPath TechWriter_1.40.0_x64-portable.zip -Force
Get-FileHash .\TechWriter_1.40.0_x64-setup.exe, .\TechWriter_1.40.0_x64-portable.zip -Algorithm SHA256
```

发布页：GitHub <https://github.com/xydd945/TechWrite/releases/tag/v1.40.0> · Gitee <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.40.0>（同一组三个资产，字节数与上面一致）

### 4. TechWriter v1.39.1

- **安装版**：运行 `TechWriter_1.39.1_x64-setup.exe`（80,737,605 B，SHA256 `71289e43de3362d81b5e2f770f42027c712ead32a07c9acae6277ddc61b9efd5`）
- **便携版**：解压 `TechWriter_1.39.1_x64-portable.zip`（61,760,937 B，SHA256 `70d603333bb5af9b597710809087e8325b16bb18fd82634db0895f0f89441809`），双击 `tech-writer.exe`，不写注册表、不装服务

体积与 SHA256 为 `ls -l` / `sha256sum` 实测值，校验单 `SHA256SUMS-v1.39.1.txt`（199 B）随发布一起上传。

构建 + 打包 + 校验（复现口径）：

```powershell
cargo build --release
npx --yes @tauri-apps/cli@2 build --bundles nsis
Compress-Archive -Path src-tauri\target\release\tech-writer.exe -DestinationPath TechWriter_1.39.1_x64-portable.zip -Force
Get-FileHash .\TechWriter_1.39.1_x64-setup.exe, .\TechWriter_1.39.1_x64-portable.zip -Algorithm SHA256
```

发布页：GitHub <https://github.com/xydd945/TechWrite/releases/tag/v1.39.1> · Gitee <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.39.1>（同一组三个资产，字节数与上面一致）

> 2026-12-11 曾清空此前全部 release 与 tag（2 个 release + 101 个 tag），历史提交仍在 `main` 的 git log 中，需要时用 `git tag <名字> <sha>` 重建再 `git push <远端> <名字>`。v1.39.1 之前双平台各保留 5 个历史 release（v1.36.0、v1.38.0–v1.38.3），v1.39.1 为最新。

## 十分钟上手 FPGA 文档

1. 启动 TechWriter，点「打开文件夹」，选择你的 FPGA 工程文档目录；建议就是 Git 仓库根目录或 `docs/`。
2. 新建 `设计说明.md`。
3. 把下面的模板粘进去，先感受寄存器、时序图、表格和交叉引用。
4. `Ctrl+S` 保存；右侧「控制」→「导出 HTML」，得到一个可直接发给同事的单文件。

````markdown
# XXX FPGA 设计说明

## 1 概述

本文描述 XXX FPGA 的数据通路、寄存器接口和复位时序。

## 2 寄存器

~~~regmap
{
  "name": "AXI Lite 控制寄存器组",
  "tables": [
    {
      "name": "控制寄存器",
      "base": "0x40000000",
      "registers": [
        {
          "name": "CTRL",
          "offset": "0x00",
          "width": 32,
          "access": "RW",
          "reset": "0x0",
          "description": "通道使能与中断控制",
          "fields": [
            { "bits": "0", "name": "EN", "access": "RW", "reset": "0", "description": "通道使能" },
            { "bits": "1", "name": "IRQ_EN", "access": "RW", "reset": "0", "description": "中断使能" }
          ]
        }
      ]
    }
  ]
}
~~~

## 3 握手时序

~~~wavedrom
{
  "signal": [
    { "name": "clk",  "wave": "p......." },
    { "name": "req",  "wave": "0.1...0." },
    { "name": "ack",  "wave": "0...1.0." },
    { "name": "data", "wave": "x..=.=.x", "data": ["D0", "D1"] }
  ]
}
~~~

^ 图 {#fig:hs} AXI 握手时序

## 4 引脚分配

| 信号 | 方向 | 电平 | 说明 |
| --- | --- | --- | --- |
| `sys_clk` | 输入 | LVDS | 200 MHz 系统时钟 |
| `sys_rst_n` | 输入 | LVCMOS18 | 低有效复位 |
| `tx_data` | 输出 | LVDS | 发送数据 |

^ 表 {#fig:pins} 主要引脚分配

## 5 数据通路

```mermaid
flowchart LR
  ADC[ADC 接口] --> FIFO[采样 FIFO]
  FIFO --> DSP[抽取/滤波]
  DSP --> DDR[DDR 控制器]
```

^ 图 {#fig:datapath} 数据通路

## 6 复位说明

上电后 `sys_rst_n` 至少保持 100 ns[^rst]。

见 /ref{fig:hs}、/ref{fig:pins} 和 /ref{reg:CTRL}。

[^rst]: 复位释放必须与 `sys_clk` 同步，避免亚稳态。
````

## 常用工作流

一份 FPGA 文档从写作到交付的主线，以及 v1.20 新增能力落在哪些环节：

```mermaid
flowchart LR
  A["正文<br/>提示块 / 寄存器表 / 表格"] --> B["渲染<br/>12 类提示块可折叠<br/>位域与地址区间检查"]
  B --> C["导航<br/>大纲筛选框<br/>图谱连线分三类"]
  C --> D["评审<br/>标注 / 笔记 / Ctrl+Z 归属"]
  D --> E["交付<br/>单文件 HTML / Excel / 代码生成"]
  E --> F["Git<br/>保存保留 CRLF 与 BOM"]
```

上图从左到右是本版新增能力的落点：正文用 12 类提示块写「复位时序陷阱」「示例」这类结论，渲染时寄存器**地址区间**重叠会直接显形；长文档靠大纲筛选框定位章节，图谱连线分成结构边、跨级边与跨文档边；交付后保存回 Git，换行风格（CRLF/LF）与 UTF-8 BOM 原样保留，`git diff` 只剩真正改动的那几行。

### 寄存器手册

在正文插入 `regmap` 代码块，渲染为位域图：

- 位域名和位号画在位域框里，宽度不够时省略
- 悬停位域会从当前位引出标签，显示完整名称
- 右侧「寄存器」面板可编辑组、表、寄存器
- 「识别代码」可从 C / Verilog 中提取寄存器定义
- 导出 Markdown、HTML、Excel、C 头文件、Verilog、UVM RAL（`.sv`，v1.27.0 新增）、SystemRDL（`.rdl`，v1.32.0 新增），后两者口径见「交付前体检与验证侧交付」；Excel 工作簿末尾多一张「地址概览」表（寄存器组 / 基地址 / 范围 / 寄存器表 / 表基地址 / 寄存器数，每个组表一行），地址按文档原样字符串写出，便于脱离文档交给驱动 / 软件同事

最小可用的寄存器声明（正文里就是一个 `regmap` 围栏）：

```regmap
{
  "name": "AXI Lite 控制寄存器组",
  "tables": [
    {
      "name": "控制寄存器",
      "base": "0x40000000",
      "size": "0x000-0x03F",
      "registers": [
        {
          "name": "CTRL",
          "offset": "0x00",
          "width": 32,
          "access": "RW",
          "reset": "0x0",
          "description": "通道使能与中断控制",
          "fields": [
            { "bits": "0", "name": "EN", "access": "RW", "reset": "0", "description": "通道使能" },
            { "bits": "1", "name": "IRQ_EN", "access": "RW", "reset": "0", "description": "中断使能" },
            { "bits": "31:8", "name": "RSVD", "access": "RO", "reset": "0", "description": "保留" }
          ]
        }
      ]
    }
  ]
}
```

正文用 `/ref{reg:CTRL}` 直接引用寄存器（寄存器不占图号，题注只绑图片和表格）。

从 Markdown 到交付物的路径：

```mermaid
flowchart LR
  A["regmap 代码块<br/>或从 C / Verilog 识别"] --> B["右侧寄存器面板<br/>组 / 表 / 寄存器"]
  B --> C["位域图<br/>重叠与超宽警告"]
  C --> D["Markdown / 单文件 HTML"]
  C --> E["Excel / C 头文件 / Verilog / UVM RAL"]
```

位域声明写错时不再静默裁剪：位域互相重叠、或高位超出寄存器宽度，位域图上方会出现一条只读警告徽标，写明重叠/超宽的字段名与位号（最多展开 3 条，其余显示「等 N 处」；有重叠时整条转告警红）。位域裁剪结果、图号与导出内容都不受影响。

寄存器本身也可以被 `/ref{reg:CTRL}` 引用；渲染成「寄存器 CTRL」，不占图号。

地址级错误同样显式化：同一张表里两个寄存器的地址区间相交时，地址行下方会出现一条只读徽标，写明两个寄存器名与交集（如「寄存器 CTRL(0x00-0x03) 与 STATUS(0x02-0x05) 地址区间重叠于 0x02-0x03」），最多展开 3 条。`range`、`offset + width`、`0x4000_0000`、`0X10`、十进制等写法都识别，占位符跳过；无重叠时不产生任何节点，位域裁剪、代码生成与 Markdown 往返都不变。

寄存器**越出所属组声明的地址范围**也不再静默：例如组 `size` 写 `0x000-0x03F`、某个寄存器写 `offset 0x40` 宽 32（区间 `0x40-0x43`），地址行下方会出现一条同样样式的只读徽标，label 是「**范围警告**」以区别于上面的「地址警告」，文案形如「寄存器 BAD(0x40-0x43) 超出声明范围 0x00-0x3f」，最多展开 3 条、其余收尾为「等 N 处」。判据只看组 `size`（区间写法取两端，单值按末偏移）与组内相对偏移，不换算组 `base`；`size` 缺失或写法无法解析时整组跳过，不做猜测。两个徽标可以同时出现，顺序固定为「地址警告」在前、「范围警告」在后。

### 时序图

插入 `wavedrom` 代码块，或用右键「插入时序图模板」生成 `clk/req/ack/data` 模板：

- 渲染视图直接出波形
- 源码就是 WaveDrom JSON，改一个 bit 不需要重画
- 图后写 `^ 图 {#fig:hs} 握手时序`，自动获得章节图号
- 正文用 `/ref{fig:hs}` 引用

````markdown
```wavedrom
{
  "signal": [
    { "name": "clk",  "wave": "p......." },
    { "name": "req",  "wave": "0.1...0." },
    { "name": "ack",  "wave": "0...1.0." },
    { "name": "data", "wave": "x..=.=.x", "data": ["D0", "D1"] }
  ]
}
```

^ 图 {#fig:hs} AXI 握手时序
````

### 框图和状态机

````markdown
```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> RUN : start
  RUN --> DONE : last_beat
  DONE --> [*]
```

^ 图 {#fig:fsm} 主状态机
````

离线内置 Mermaid 11，支持流程图、时序图、类图、状态图、ER、甘特图、饼图、思维导图、时间线、C4、架构图等。源码留在 Markdown 里，导出 HTML 也保留。

### 电路图与仿真

FPGA 的电源、时钟、端接、滤波和均衡电路，经常既要“看得到图”，又要“点进去改参数”。TechWriter 把 `.cir` 当作一等文档资源：

- 文件树新建或打开 `.cir`，进入独立的 **CircuitJS 仿真标签页**；不是静态图片
- 保存时同时生成同名 `.svg`、`.png` 缩略图和 `.analysis.json` 分析快照
- 文档里用普通链接嵌入，渲染成带缩略图的电路图卡片：

```markdown
[收发链路的均衡器](circuits/equalizer.cir)

^ 图 {#fig:eq} 均衡器频响测试电路
```

- 点击卡片直接打开对应仿真；改完参数保存，回到文档即可看到新缩略图
- 缩略图优先用同名 `.png`，其次 `.svg`；都没有时显示占位卡，但仍可点开仿真
- 图卡和图片共用题注、章编号和图表侧栏；`/ref{fig:eq}` 可以交叉引用
- CircuitJS 及其 366 个官方示例离线内置，断网可用；分析面板只读，不会改动仿真状态

```markdown
见 /ref{fig:eq} 的端接参数。
```

> 电路仿真基于 CircuitJS（GPL-2.0），许可见 `licenses/circuitjs-GPL-2.0.txt`；本地修改说明见 `ui/circuitjs/SOURCE.txt`。

### HDL View（v1.41.0 起为工程管理，v1.40.0 引入）

写完一段 RTL，最想立刻确认的是「它到底综合成什么」。工具组的 **HDL View** 把这条链放在本机跑：

- 左栏是**工程管理**：列着这个 HDL View 工程要综合的源文件（多文件工程＝顶层 + 子模块一起综合），文件树里右键 `.v`／`.sv` 就能「加入工程」；源文件可以散在不同子目录，`include "xx.vh"` 按它所在目录解析；**Yosys 以 WebAssembly 在本机综合**，不联网、不上传
- 源码里悬停：例化的模块给定义位置（`文件:行号`）、端口清单与端口数，卡片上「跳转到定义」一点就过去，`Alt+点击`标识符同样跳；
  实例名标明属于哪个模块，信号显示声明行——声明写在工程别的文件里也找得到（跳转前自动打开目标文件并定位到那一行）。
- `real'()`／`real` 参数／`$ceil(real)` 这类 Yosys 啃不动的写法，送进综合前先消解成整数算式（日志里逐条记「预处理（real 消解）」）：`real` 声明转 `integer`、`real'(x)` 去壳、只对**常量**折叠 `$ceil/$floor/$rtoi/…`，参数是信号就原样留给 Yosys 报错
- 「**生成 filelist**」把工程清单写成工作区根目录的 `hdl-filelist.f`（一行一个绝对路径，`yosys -f hdl-filelist.f` 直接可读；示例这类内存条目会先落到 `.hdl-project/` 再列进去）
- 打开 `.v`／`.sv` 时编辑器会跑 slang 做检查：**工程里的其它源文件也一起交给它**，所以本文件例化、定义在别的文件里的模块不会被误报成 `unknown module`；只回贴属于当前文件的那几条，别的文件的红叉不会画到你这一屏
- 点「**综合并仿真**」：综合完自动开跑并切到「电路图」，不点就不跑（想让工程一变就重跑，在 ⚙ 里勾「自动综合」）
- 工具条右边的「**综合目标**」决定综合出什么：**通用单元**（`$add`／`$mux` 那套）或 **Xilinx 7 系列**（`synth_xilinx`，出 LUT6／FDRE／CARRY4）。选 xc7 时状态条还会报一段面积（`LUT ×24 · FF ×8 · CARRY ×4`），图、仿真、filelist 都不受影响
- 源码里写 `IBUF`／`OBUF`／`BUFG` 这类缓冲器会并成导线，`ODDR`/`IDDR` 按数据直连画并在日志里注明；真正画不出来的原语（`SRL16E`、块 RAM、DSP、MMCM）会点名报错（`暂不支持这些 Xilinx 器件：SRL16E ×1`）；`INV`／`AND2`／`NAND2` 这类门原语直接画成逻辑门
- 「电路图」用 **DigitalJS** 把网表画出来：器件可点开看值，子模块能层层展开；`▶ 运行` / `⏸ 暂停` / `单拍` 都在这一栏
- 电路图上**滚轮缩放以光标为锚点**（那一点原地不动）、**按住任何地方拖动都能平移**、`适应窗口`／`+`／`−` 复位；SVG 矢量，放大不糊
- 「**波形图**」记顶层端口的实时波形：每个时钟沿一行，按位画阶梯线，`清空` 重来；点数与节拍在 ⚙ 里调（20–600 点、20–2000ms）
- 波形可以横向看：**滚轮以光标为锚点缩放**、**拖一个框就把框内那几拍铺满**、双击回全览（`Shift+滚轮` 平移）；
  缩放只改视窗，已记录的采样一条都不丢，提示行随时报「视窗 a–b」
- 一键取图：波形「**复制波形**」、电路图「**复制图片**」，都按当前视图（缩放／平移／视窗）导出 PNG 进剪贴板，
  **透明背景**、2 倍像素，直接粘进 Word／飞书／PR 不糊
- 波形上**右键**就是信号菜单（按 Verdi 的习惯）：多位信号「**折叠成总线**」并成一道（每个值一个六边形格，换值处两格对顶收成 X）、再点一次展开回各位；
  总线道可选 **十六进制／二进制／十进制／有符号定点**，也能「**转模拟波形**」看斜坡与 PWM 均值；单道可隐藏，
  空白处右键「显示全部信号」。换看法不重采、不重综合，只重画
- 波形顶上一条**刻度带**：1-2-5 步长自动选，单位可选 **拍／毫秒／秒**（按当前节拍换算），跟着缩放走
- 横轴「**拍**」按 **clk 上升沿**计数（第几个时钟周期），也可以换成 `ms` / `s` 看墙钟时间；
- 信号**可拖拽换顺序**：按住某一道上下拖，多位的总线整组随动，顺序记住，重新综合后新端口排后面
- 名字列和波形之间有一条**可拖的分隔线**：拖宽拖窄都行（52–320px），双击回到默认；名字超长按列宽裁掉并收成省略号，
  不会再压到波形上。列宽和窗口一样记在设置里，下次打开还在
- 波形**配色**四套——经典（跟随主题）、霓虹、林间、单色（打印）；工具栏「配色」和波形右键菜单两处都能切，
  状态同步，选择落盘。颜色只走 `--wv-*` 变量，换配色不重采、不重综合
- 面板自己打拍子：复位先按住并连打两拍再松开（Dff 的 `srst` 是同步复位，只拉电平不给沿永远清不掉），之后每拍翻一次 `clk` 并记一行
- 节拍由面板推进而不是引擎自带的 10ms 定时器：窗口失焦被浏览器节流时，波形只会变慢，读到的电平不会停在 `x` 上
- 状态条直接给结论：`模块 · 元件数 · 连线数 · 耗时`；出错时把 Yosys 的 `ERROR:` 那一行顶上来，「详情」看完整日志
- 「示例 ▾」四段中文示例：分频计数、四选一多路器、三段式状态机、八位加法器——从 D 触发器看到加法器展开
- **面板右键有自己的菜单**：在 HDL View 上右键能直接「综合并仿真 / 生成 filelist / 清空工程 / 切到电路图或波形图」，
  按当前标签还会多出「运行·暂停 / 单拍 / 适应窗口 / 复制电路图」或「全览 / 清空 / 复制波形」；ZiroEDA 面板右键给
  「重新加载工程 / 打开设计编辑器 / 载入示例工程 / 复制工程标识」。停靠布局下这些项就排在标签菜单的「最大化」之前，用一条分隔线隔开
- 面板可见时代码会自动交给 AI 助手，可以直接问「这段为什么综合出 8 个触发器」
- 整条链只在本机跑：面板里没有任何 `<iframe>`，也不再有指向外部站点的入口（上一版的外链快捷方式已撤掉）

已知代价：首次综合要等 71MB 的 Yosys wasm 编译（约 1.4 秒，之后复用），安装包因此增加约 86MB。
综合配方刻意不加 `abc`——门级图更「真」，但教学场景下 RTL 视图才看得懂。

> 综合基于 Yosys（ISC）、绘图基于 DigitalJS（BSD-2）与 yosys2digitaljs（BSD-2），许可见 `licenses/yosys-ISC.txt`、`ui/vendor/hdl/digitaljs/LICENSE`，版本与重取方式见 `ui/vendor/hdl/README.md`。

### 动态思维导图 / 节点图谱

不是一张画死的思维导图，而是从文档结构实时生成的**可交互图谱**：

- 标题 H1–H6 自动成为层级节点，默认展开 H1–H3，其余可逐级展开
- 正文划词可以生成静态节点或笔记节点；笔记正文仍在 Markdown 里
- 节点可以连接到本文档、其他文档根节点或网址，形成跨文档关系网
- 悬浮节点出现 `+` / `×`：新增连接、新建笔记/锚点，或删除节点
- 悬浮节点或边，按有向邻接表高亮完整上下游通路
- 连线按语义分三类显示——结构边（父标题与直接子标题）、同文档跨级边、跨文档边，图例与悬浮提示同步标注
- 滚轮缩放、拖拽平移、复位视图；大文档只布局可见层级
- 层级配色、分支色、粒子力场都可以调；图片不参与图谱，避免把截图当成结构节点

典型的 FPGA 用法：

| 图谱节点 | 用途 |
| --- | --- |
| 模块标题 | 看 RTL 模块层级和子模块 |
| 接口笔记 | 把 AXI/PCIe/DDR 接口说明挂到模块下 |
| 跨文档连接 | 把设计说明、验证计划、寄存器手册连起来 |
| 锚点节点 | 从顶层文档跳到某个复位/时序/约束章节 |

静态节点写成 `[[n:id|文字]]`，动态笔记节点写成 `[[d:id|文字]]`；主动边保存在同名 `.nodes.json`，节点本身仍在 Markdown 中。

````markdown
## 3 复位与时钟

- [[n:axi-lite|AXI Lite 寄存器接口]]
- [[d:rst-order|复位顺序：先 AXI 再 PHY]]

见 /ref{fig:hs}。
````
图谱是文档结构的视图，不是一张截图；改标题、改笔记或改连接后重新生成。

<p align="center">
  <img src="docs/images/node-graph.png" alt="TechWriter 动态节点图谱：标题层级、笔记节点与跨文档连接" width="100%">
</p>
<p align="center"><sub>节点图谱：标题层级、分支连接、悬浮通路高亮，布局和配色可调</sub></p>

### drawio 工程图

拓扑图、板级连接和状态迁移如果 Mermaid 不够用，可以直接编辑 `.drawio`：

- `.drawio` / `.dio` 在独立标签页打开，使用内置 drawio v32.7.7 离线包
- 保留原生形状库、格式面板和画布操作
- 修改后约 1.2 秒自动保存，切换标签或关闭前强制落盘
- 和 Markdown 文档在同一个工作区、同一个 Git 仓库里管理

文档里用普通链接嵌入，渲染成可点击的工程图卡片：

```markdown
[板级连接图](drawings/board.drawio)

^ 图 {#fig:board} 板级连接
```

正文用 `/ref{fig:board}` 引用。

### 引脚表与接口表

Markdown 表格即可。用表格编辑器新插入的表格会自动带题注；已有表格可以右键「添加题注」：

```markdown
| 信号 | 方向 | 说明 |
| --- | --- | --- |
| `ref_clk` | 输入 | 参考时钟 |
| `pll_locked` | 输出 | PLL 锁定 |

^ 表 {#fig:clk-pins} 时钟引脚
```

正文写 `/ref{fig:clk-pins}`，渲染成「表 1-1」并可点击跳转。

引脚表、字段表常要再录进 Excel / Quartus，表格右键最上面两项就是为此准备的：

- **复制为 CSV**：把整张表按 RFC 4180 写进剪贴板——行间与末行后都是 CRLF，含逗号 / 引号 / 换行的单元格自动加引号、内部引号双写成 `""`，粘到 Excel 里就是分好列的表格
- **从 CSV 粘贴为新表**：反向识别剪贴板内容，逗号分隔或制表符分隔（首行含制表符且不含逗号时按 TSV）都能解析，引号里的逗号和换行不会被拆错；解析失败只提示原因（没有可解析的内容 / 第 N 行引号未闭合 / 列数不一致），不改动正文
- 新表插在文末、走统一的插入出口，`Ctrl+Z` 一次撤销；CSV 面向粘贴，**不做** `=`、`+` 开头的公式前缀转义，粘进 Excel 前请自行确认这类单元格

### RTL 代码

代码块支持 Verilog / SystemVerilog / C / C++ 高亮：

````markdown
```verilog
always_ff @(posedge clk or negedge rst_n)
  if (!rst_n) state <= IDLE;
  else        state <= next_state;
```
````

### 公式

```markdown
抽取比 $R = f_s / f_{out}$，通带纹波为 $\delta$。
```

### 评审与讨论

- 选中正文文字，浮出工具条中可以高亮、写笔记、加为术语
- 笔记存到 `.techwriter/`，可以随 Git 提交
- 剧透语法 `||……||` 默认遮挡，点击揭示，适合放实验结论或答案
- 提示块标评审结论：`> [!NOTE]`、`> [!WARNING]` 等 12 类语义，标题可自定义（`> [!FAQ]- 复位时序陷阱`），标记后紧跟 `-` 默认收起、`+` 默认展开，点击标题或用 Enter / 空格切换；折叠只是视图态，保存与往返不改原文件
- Git 侧栏支持分支、变更、提交、历史、暂存
- 顶部历史按钮记录浏览位置，`Alt+←` 可以回到上一处

提示块、剧透和引用写在一起的样子：

````markdown
> [!WARNING]- 复位时序陷阱
> `sys_rst_n` 必须与 `sys_clk` 同步释放，否则 PHY 可能锁死。

> [!FAQ]+ 为什么不用异步复位？
> 异步释放会引入亚稳态，见 /ref{fig:hs}。

||实验结论：采样点后移 1 拍后误码消失。||
````

### 交付

「导出 HTML」生成单文件 HTML，图片、题注、标注交互、Mermaid 和时序图都随文档带走；不需要对方安装 TechWriter。

整篇交付之外，v1.22.0 补了三条「只把一段数据交出去」的出口：

```mermaid
flowchart LR
  T["正文<br/>表格 / 图表题注 / 寄存器组"] --> C["CSV 剪贴板<br/>右键表格 → 复制为 CSV"]
  T --> F["图表清单<br/>面板 → 复制清单 / 插入到文末"]
  T --> X["Excel 交付件<br/>12 列明细 + 地址概览"]
  C --> P["粘贴到 Excel / Quartus"]
  F --> W["贴回文档，当图目录用"]
  X --> D["交给驱动 / 软件同事"]
```

三条出口都以文档正文为唯一来源：CSV 单元格取值按渲染文本、图表清单编号取渲染后的图号、Excel 概览的地址按文档原样写出，所以改文档不用改导出规则。各自用法见前面的「寄存器手册」「引脚表与接口表」「图表编号与交叉引用」。

「插入到文末」生成的就是这段 Markdown（编号取自渲染结果）：

````markdown
## 图表清单

### 图
- 图 1-1 握手时序（/ref{fig:hs}）
- 图 2-1 数据通路（/ref{fig:datapath}）

### 表
- 表 1-1 主要引脚分配（/ref{fig:pins}）
````

### 交付前体检与验证侧交付（v1.27.0）

同一份寄存器定义与正文，除了给人看的图，还能往两个下游方向多走一步：给验证环境出 UVM RAL，给评审/交付前出一张文档体检单；AI 助手的回答也带可点击的出处。

```mermaid
flowchart LR
  D["文档正文<br/>regmap / 题注 / 术语表 / /ref"] --> U["UVM RAL(.sv)<br/>寄存器面板 → 代码 → UVM · RAL"]
  D --> H["文档体检<br/>右键「文档体检」"]
  D --> A["AI 助手<br/>回答末尾「出处：」"]
  A --> S["工作区快照<br/>## 可引用锚点<br/>#fig / #tab / #sec / #reg"]
  H --> L["复制清单<br/>贴进评审单或提交说明"]
  U --> V["验证环境<br/>uvm_reg_block / uvm_reg / uvm_reg_field"]
```

**寄存器 → UVM RAL（验证侧视图）**：打开「寄存器」面板，在「代码」分组点 `UVM · RAL(.sv)`，工作区里生成 `<文档名>-UVM_RAL.sv`（写新文件，不动源文档）。

- 只覆盖可验证子集：`package` + 每个寄存器组一个 `uvm_reg_block` + 每个寄存器一个 `uvm_reg` + 每个非保留字段一个 `uvm_reg_field`，`default_map.add_reg` 带 offset 与 access
- access 只认白名单（`RW` `RO` `WO` `W1C` `W1S` `W1T` `W0C` `W0S` `W0T` `RC` `RS` `WRC` `WRS` `WC` `WS` `WSRC` `WCRS` `W1SRC` `W1CRS` `W0SRC` `W0CRS`）；未识别的原值按 `RW` 生成，并在文件头列出原值与处数（最多列 3 个）
- `RSVD` 字段与地址空隙只写成 `// reserved: [高位:低位]` 注释，不建字段；`TX_FIFO.DATA` 这类真实字段照常生成
- 寄存器严格宽于 64 位时只加一行 `// NOTE: <REG> 宽 N 位，需 UVM_REG_DATA_WIDTH >= N`，**不自动拆分**成多 word 或多个寄存器
- 缺 `base` 不生成 `create_map`、缺 `offset` 不生成 `add_reg`，都写注释待补，不猜地址
- 同一份寄存器定义连续生成两次逐字节相同（无时间戳、遍历顺序稳定）；包名取文件名主干，主干含非 ASCII（如中文）时回退 `regmap_ral_pkg`

**寄存器 → SystemRDL 2.0（v1.32.0）**：打开「寄存器」面板，在「代码」分组点 `SystemRDL(.rdl)`（第 6 个按钮），工作区里生成 `<文档名>-系统RDL.rdl`（写新文件，不动源文档）：

- 结构是 `addrmap`（每个寄存器组一个）/ `reg`（每个寄存器一个）/ `field`（每个非保留位域一个），带 `regwidth`、`reset`、`desc` 与 `@ 0x…` 偏移
- 位区间写成 `[hi:lo]`，与位域图同一口径；寄存器宽于 64 位照常写 `regwidth`，不自动拆分
- access 只认白名单（`RW` `RO` `WO` `W1C` `W1S` `W1T` `W0C` `W0S` `W0T`）；未识别的原值按 `RW` 生成，并在该 field 行尾注明原值、文件头汇总「未识别 access：X × N」
- 缺 `base` / `offset` / 字段名只写注释待补，不猜地址；同一份寄存器定义连续导出两次逐字节相同

**寄存器 → WaveDrom `reg`（v1.33.0）**：同一「代码」分组里的第 7 个按钮 `WaveDrom · reg`，工作区里生成 `<文档名>-寄存器-WaveDrom-reg.json`（写新文件，不动源文档）：

- 产物是 JSON 数组，每寄存器一条 `{name, reg:[{bits,name,attr?}], config:{bits,lanes}}`，可以直接粘进 `~~~wavedrom` 围栏当位域图源码用
- 段按位号降序，位宽 = 位域高位 − 低位 + 1；`RSVD`、缺字段名和位域空隙合并成一条 `RSVD` 段，各位宽合计仍等于寄存器宽度（不丢位）
- `config.bits` 取寄存器宽度、`lanes` 固定 1；`attr` 取字段 access（缺省继承寄存器 access）并大写；数值一律十进制整数、末尾一个换行、**不写 `type`**（WaveDrom 的 `type` 语义未核实就不编造）
- 真实文档实测：23 寄存器 / 13 个 `RSVD` 段 / 59 个字段、8,136 B，连续两次导出逐字节相同；没有 regmap 块时不写空文件，只提示「当前文档没有 regmap 块」

**文档体检（交付前一次看全）**：右键「文档 → 文档体检」，或图表面板头部的「文档体检」按钮（图表面板默认隐藏，随时可用的是右键入口）。一屏汇总 8 类结构问题，「复制清单」可粘贴到评审单或提交说明：

- `/ref{}` 断链引用（与「复制评审清单 → 断链」同一函数，两处条数一致）
- 图表缺题注、图没有被任何 `/ref` 引用
- 表格列数不齐（每表只报首条不符行，分隔行不算数据行）
- 术语表里未被正文使用的术语、以及多条术语共用同一别名
- 资源缺失：`.cir` / `.drawio` / 图片等引用目标不在工作区（按目录各查一次）
- **内部链接失配（第 7 类，v1.32.0 新增）**：`[文字](#id)` 指向渲染后并不存在的锚点（交付件「点了没反应」的常见原因），以及同一锚点被重复定义；只认真正能跳的落点（标题 id 含重名 `-2` / `-3` 后缀与空标题 `section-N`、`[[anchor:id|…]]` / `[[n:id|…]]`、`{#id}`、`regmap` 的 `reg:NAME`），行内代码与围栏代码块里的 `#` 不算链接
- **接口表 ⇄ RTL 端口一致性（第 8 类，v1.33.0 新增）**：正文里写到的 `.v` / `.sv` 路径按文档所在目录解析并读取（最多 8 个、单文件 ≤ 2 MB，只在点体检时读；URL、绝对路径、`3.3v` 这类电压值不当文件），与「信号 / 方向 / 位宽」接口表逐端口比对，报**端口缺失 / 端口未记录 / 方向或位宽不一致**三组差异（RTL 行号写进提示文本）。支持 ANSI `module(...)` 头与「行尾注释式端口表」两种形态；参数化位宽（`$clog2` / 宏）记为未知、不参与位宽比对；只认同时含「信号」与「方向 / 位宽」列表头的表格，围栏代码块里的伪表格不算；没有 RTL 输入时仍是原来的 6 组，读不到 RTL 时该组带 `skipped` 原因而不是静默消失
- 空分类整节省略；体检只读，不改源文档

第 7 组、第 8 组都只在有命中时出现，既有 6 组的分组与条数不变（`tools/test-health-report.js` 的「恰好 6 个分组」断言原样通过）：

```mermaid
flowchart LR
  D["文档正文<br/>/ref、题注、表格、术语、资源"] --> H["文档体检 H1–H6<br/>原有六类"]
  D --> L["第 7 类（v1.32.0）<br/>内部链接失配"]
  D --> P["第 8 类（v1.33.0）<br/>接口表 ⇄ RTL 端口"]
  R["RTL 源文件 .v / .sv<br/>最多 8 个、单个 ≤ 2 MB"] --> P
  L --> M["锚点失配<br/>渲染后没有这个 id"]
  L --> N["锚点重复定义<br/>跳转落到别处"]
  H --> C["复制清单<br/>贴进评审单或提交说明"]
  M --> C
  N --> C
  P --> C
```

**终端「插入验证记录」（v1.33.0）**：终端右键菜单多一项「插入验证记录」，把当前终端**最近 N 行**（默认 40，可 1–200）按「`### YYYY-MM-DD HH:MM · 标签` 标题 + 空行 + text 代码围栏 + 终端原文」的模板追加进当前文档；标签取本地 shell 名或 `remote · host`。没有 `## 验证记录` 就在文末新建小节，已有就插到该节最后一条之后（不动其它小节）；一次插入 = 一条撤销记录，连续插入只追加不覆盖；没开文档 / 没开终端 / 终端没有可摘录输出时只提示、正文 0 改动。

**导出 manifest 的 `sourceStats`（v1.33.0）**：导出 HTML 时生成的 `*.manifest.json` 多一段 `sourceStats`——`method`（固定 `line-scan`）加六个标量 `lines` / `chars` / `headings` / `fences` / `images` / `regmapBlocks`，口径是纯行扫描（不排除围栏内内容）、可脱离应用独立复算；与 `source.bytes` / `source.sha256` 复用同一份读盘字节，源文件读不到时整段省略、绝不写 0。两份真实文档实测：`寄存器体系测试.md` = 973 / 24,824 / 6 / 6 / 0 / 3，`SpaceFibre-ECSS-E-ST-50-11C-中文版.md` = 5,883 / 188,374 / 292 / 0 / 99 / 0。

v1.33.0 的四条出口合起来是这条链（都只写新文件或只读，不改源文档）：

```mermaid
flowchart LR
  D["文档正文<br/>regmap 块 / 接口表 / RTL 路径"] --> W["寄存器 → 代码 → WaveDrom · reg"]
  D --> P["体检第 8 类<br/>接口表 ⇄ RTL 端口"]
  R["RTL 源文件 .v / .sv<br/>最多 8 个、单个 ≤ 2 MB"] --> P
  T["终端最近 N 行<br/>默认 40、可 1–200"] --> V["文档「验证记录」小节<br/>时间 · 标签 + text 围栏"]
  W --> J["文档名-寄存器-WaveDrom-reg.json<br/>两次导出逐字节相同"]
  D --> M["导出 HTML<br/>manifest.json 带 line-scan 六标量"]
  P --> L["体检对话框 / 复制清单<br/>缺失 · 未记录 · 方向或位宽"]
```

**AI 回答附出处（答案可回查）**：回答末尾的「出处：」行渲染成可点条目（形如 `docs/设计说明.md#fig:hs`）。

- 点击先在本篇按 `#id` → 图表锚点 → 标题文本定位，跨文档走既有打开通道；目标不存在时明确提示，不静默失败
- 回答没按格式写出处时显示「未引用」徽标（模型行为不计为错误）
- 配套后端：向 AI 发「工作区」预览时，快照里多一节 `## 可引用锚点`，把每篇文档的可引用锚点按行列出（`#fig:` / `#tab:` / `#sec:` / `#reg:NAME`，单文档最多 8 个、整节最多 200 行），模型据此写出处

## 图表编号与交叉引用

TechWriter 按技术文档方式编号：

- H1 是全文标题，不占章号
- H2 是章；章前内容归第 0 章
- 图和表分开计数
- 例如 `图 1-1`、`表 1-1`；附录为 `图 A-1`
- 源码题注不写死编号，插入/删除/移动后自动重排

引用写法：

```markdown
见 /ref{fig:hs}、/ref{fig:pins}、/ref{reg:CTRL}。
```

- `/ref{fig:hs}` → 图 1-1
- `/ref{fig:pins}` → 表 1-1
- `/ref{reg:CTRL}` → 寄存器 CTRL

在渲染视图输入 `/ref{...}`，敲下 `}` 立即变成原子引用；双击可改 key，右键可复制 key 或完整引用。图表锚点只用于跳转和悬停预览，不进入节点图谱。

**图表清单（图目录 / 表目录）**：图表面板底部的「复制清单」「插入到文末」把当前文档的图目录与表目录生成 Markdown——标题固定 `## 图表清单`，图在 `### 图` 下、表在 `### 表` 下，条目形如 `- 图 1-1 握手时序（/ref{fig:hs}）`，没有题注的写 `（无题注）`，空分类整节省略。编号直接取渲染结果，所以清单与正文一字不差；改完图表重新生成一次即可（清单是静态正文，不自动更新）。源码视图没有渲染编号，两个按钮会禁用并提示切到渲染视图；图表右键的「图表面板」分组里也有同样两项。

## 脚注

脚注定义写在哪里，脚注卡片就显示在哪里：

```markdown
复位释放必须与时钟同步[^rst]。

[^rst]: 异步释放会引入亚稳态；建议使用同步复位或复位同步器。
```

同一脚注只显示一次，长内容可折叠；点「编辑」跳到源码定义。

## 界面与编辑

下面这张图是本版之后的取数关系：**面板清单只有一处**（`ui/js/dock.js` 的 `PANELS` + `GROUPS`），菜单、命令面板、设置三段都从它派生；性能 HUD 只读采样，不参与状态写回。

```mermaid
flowchart LR
  REG["dock.js：PANELS + GROUPS<br/>17 个面板 / 6 个分组<br/>唯一事实源"]
  REG -->|"panelList()"| MENU["菜单「面板」<br/>menubar.js panelItems()"]
  MENU -->|"扁平化 5 个菜单 = 50 条命令"| PAL["命令面板<br/>Ctrl+Shift+P · SF.cmdPalette"]
  REG -->|"abilityList() / abilityAudit()"| ABL["设置 → 能力清单<br/>17 行勾选 · 6 组"]
  ABL -.->|"openPanel / closePanel"| REG
  REG -.->|"sf:panels-changed 回写勾选态"| ABL
  HUD["性能 HUD<br/>.doc-foot .foot-right<br/>fps · 长帧 · p95"] -.->|"只读采样，不回写"| EDITOR["编辑器与状态栏"]
```

三条入口（菜单 / `Ctrl+Shift+P` / 设置勾选）共用同一份注册表：要加一个面板，只改 `ui/js/dock.js` 的 `PANELS`，菜单、命令面板、能力清单会一起长出来。

- **三种视图**：渲染 / 源码 / 并排；滚动位置按标题恢复
- **搜索替换**：先划词再按 Ctrl+F 会直接带着选中的词搜（渲染视图与 PDF 的选区都认，多行折成一行）；焦点在终端时 Ctrl+F 归 shell（readline 的光标右移），终端内查找用 Ctrl+Shift+F；Ctrl+H 支持正则与 `$1` 分组，写错的正则输入框当场标红；终端与 PDF 是只读面，替换按钮置灰；渲染视图替换会自动切到源码视图并把词带过去
- **标题层级折叠**：渲染视图标题前的 ▾ 可折叠本节；右键「层级折叠」提供「全部折叠 / 全部展开」；折叠状态按文档与标题记忆，保存、导出与打印时自动展开
- **长表格表头**：正文数据表滚动时表头吸附在标题栏下方，百行长表也不会读错列；单文件导出和打印不吸附
- **表格列宽**：拖动列表头的手柄调列宽，双击手柄恢复自动列宽并清掉该表的记忆；复位后手柄仍在，可再次拖动
- **标题编号**：H1 默认不编号，H2 为章；设置里可选数字、中文、罗马数字
- **大纲自动编号**：侧栏大纲按正文标题编号规则显示章号（跟随「标题编号 / 跳过一级标题」设置）；标题前的折叠箭头不会混进大纲文字
- **大纲筛选**：长文档在侧栏大纲顶部输入即过滤，命中项连同祖先与子孙保持可见；`Esc` 清空，`Enter` 跳到第一个命中
- **提示块**：`> [!TYPE]` 支持 12 类语义、自定义标题与 `+` / `-` 折叠；打印与单文件导出时自动展开
- **浏览位置栈**：滚动停稳、跨章节或跳转时记录；历史按钮悬浮查看，点击回到某处并清掉更新的记录
- **节点图谱**：把 H1–H6 标题、锚点、笔记节点和跨文档根节点连成可拖拽、可缩放的动态图谱；图片不参与
- **电路图**：`.cir` 内嵌 CircuitJS 仿真，文档里以缩略图卡片出现，点击回到仿真
- **drawio**：`.drawio` 在独立标签页编辑，使用内置的离线 drawio 界面
- **PDF 标签保活**：切走再切回 PDF 标签，内嵌阅读器的页码、缩放和滚动位置保持原样
- **术语表**：中英术语、别名、定义统一维护，正文自动高亮
- **参考文献**：选文字即可引用，文末自动生成参考文献表
- **AI 助手（可选）**：通过 DeepSeek Harness 调用本机或所配置的模型；不用 AI 时可以完全不联网

常用输入的写法：

````markdown
/                      ← 空段落唤起斜杠菜单（标题 / 表格 / 公式 / 代码块…）
||待确认结论||          ← 剧透遮挡，点击揭示
> [!NOTE]+ 评审记录
> 这段时序按 /ref{fig:hs} 修改。
````

表格结构增删（右键表格 →「表格」分组）：插入/删除行与列后，正文里就是普通的 GFM 表格；
表头行不可删，数据行至少留一行、列至少留一列。

````markdown
| 信号 | 方向 | 说明 |
| --- | --- | --- |
| `ref_clk` | 输入 | 参考时钟 |
| `pll_locked` | 输出 | PLL 锁定 |
````

AI 助手（可选）的典型用法：

```text
选中一段时序说明 → 提问「改写成寄存器表格式」
回答进行中再发一句          → 插话，消息进入当前会话队列
点「停止」后再发一句        → 在原会话上继续（session/resume 接回历史）
```

### 主题（16 套 VS Code 内置配色，v1.34.0）

设置面板的「主题」下拉里是 VS Code 自带的 16 套配色，不再是自研的五套：

| 分组 | 主题 |
| --- | --- |
| 现代（默认） | Dark Modern（默认）、Light Modern |
| 经典 | Dark+、Light+、Dark (Visual Studio)、Light (Visual Studio) |
| 高对比 | High Contrast、High Contrast Light |
| 其他 | Monokai、Solarized Dark、Solarized Light、Abyss、Kimbie Dark、Red、Tomorrow Night Blue、Quiet Light |

- 颜色不是手抄的：`tools/fetch-vscode-themes.js` 从 `microsoft/vscode` 拉官方主题 JSON（MIT），`tools/build-vscode-themes.js` 把 `colors` / `tokenColors` 编译成 `ui/css/vscode-themes.css`（每主题一个 `[data-theme="…"]` 变量块）与 `ui/js/vscode-themes.js`（注册表，供设置下拉与终端/画布读取）。改配色改生成器，不要手改产物。
- 工作台层级照 VS Code：侧栏、标签条、状态栏走 `--sidebar`（Dark Modern 为 `#181818`），编辑器走 `--paper`（`#1f1f1f`），活动标签升到 `--paper`、非活动留在侧栏色。
- 代码高亮、终端 ANSI 16 色、Mermaid、图谱画布、寄存器表与导出 HTML 全部读同一套变量，切主题即时生效。
- 旧主题 id（`light` / `dark` / `paper` / `sepia` / `reading`）会按 `light-modern` / `dark-modern` / `light-plus` / `solarized-light` / `quiet-light` 自动迁移，不用手动改设置。
- 门禁：`node tools/build-vscode-themes.js && node tools/test-vscode-themes.js`，覆盖 16 主题变量闭环、正文/次要文字对比度（≥4.5 / ≥3）、生成块染色闭环、旧主题残留色扫描。

### 停靠布局（v1.28.0 重构，默认开启）

「停靠布局」把原来固定的左栏 / 编辑区 / 右栏改成一个可拖拽、可重排、可持久化的停靠工作区（dockview 8.11.1 封装整体重写，仍是离线内置，无新增依赖）。

- **入口**：控制面板「停靠布局」；默认开启（`localStorage.sf-desk-dock-enabled`），点「退出停靠」后记住关闭。退出即回到原来的三栏经典布局，17 个面板各回原位、文档不关。
- **六组固定骨架**（4 + 4 + 1 + 2 + 4 + 2 = **17 个面板**，面板 ID 与 1.27 一致）：左上「导航」（文件 / 大纲 / 图表 / 标注）、左下「数据」（术语 / 寄存器 / 附录 / 参考）、中间「编辑区」（Markdown、PDF、图片、drawio、电路都在这里）、编辑区下方「终端」（终端 / 远程）、右上「工具」（AI 助手 / 计算器 / ZiroEDA / HDL View）、右下「资源」（图谱 / Git）。原 `#tabbar` 在停靠模式下保留，右侧多出 6 个工具条按钮。
- **工具条**：`面板 ▾`（17 个面板的勾选开关，编辑区不可关）、`预设 ▾`（写作 / 校对 / 编码三套，切换只改激活面板与尺寸，17 个面板始终都在）、`重置布局`（`Ctrl+Alt+R`：回默认骨架、收回浮动组、恢复被关掉的面板）、`最大化 / 还原`、`浮动 / 收回`（计算器、AI 助手、终端、参考可浮动，同时最多 3 个，超出时最早的回收到 dock）、`退出停靠`。
- **拖动与响应**：标签拖拽换位、四向吸附、分隔条（sash）改列宽行高都走同一套手势路径；**拖拽与缩放期间不写盘**（松手后 300ms 写一次）。面板节点只在建布局时搬一次，之后不再搬——转动窗口只按比例重分配，标签点开不再空白，drawio / 电路 iframe 也不会被重载。
- **尺寸与断点**：默认左列 320 / 右列 340 / 终端 220；1440 / 1280 / 1024 / 940 四档实测编辑区 **780 / 684 / 492 / 440**。窗宽 < 1100 自动切紧凑密度（标签收窄，骨架不重建、不搬面板）；应用最小窗 940×600 下组内标签超宽时收进 `▾` 下拉，面板不会因为挤不下而消失。
- **持久化**：`sf-desk-dock-layout`（schema **v7**）记录预设、布局树、浮动组位置尺寸、关掉的面板与最大化状态；旧的 v6 布局会先备份到 `.bak` 再按默认重建；关掉的面板下次启动仍关着，重开走「面板 ▾」。脏数据和残缺布局不会让你丢面板。
- **验收**：停靠布局**已验收完毕（pm sign-off）**—— `tools/test-dock-dom.js` 28/28、`tools/gui-smoke.js` 29/29、`tools/gui-selftest.js` 31/31，真实 WebView2 下四档几何、拖拽帧时长、940×600 标签可达、退出还原逐项实测通过。细节见 [`docs/reports/2026-12-07-停靠布局重构测试报告.md`](docs/reports/2026-12-07-停靠布局重构测试报告.md)。已知遗留：标签切换帧 p95 21.5ms（门槛 20ms）与分隔条拖拽帧 p95 边缘波动，记 P1 下轮排期。

### 本地终端（cmd / PowerShell，v1.28.0）

不需要 SSH 也能在 TechWriter 里开终端：底部「终端」面板（停靠布局的「终端」组，或经典布局的底部终端条）直接新建本机 shell。

- **两种 shell**：菜单「新建 PowerShell」与「新建 cmd」。cmd 启动即 `chcp 65001`，PowerShell 走 UTF-8 输出编码，`echo 你好` / `echo 中文测试` 原样回显，不乱码。
- **多标签**：PowerShell 与 cmd 可同时开、来回切换互不干扰（缓冲各自保留）；随窗口大小自动重排（`resize` 下发到 PTY）；`×` 关闭标签，进程随即结束，之后还能继续开新的。
- **退出与清理**：`exit 3` 后终端显示「[进程已退出，退出码 3]」、标签置灰、不再接受输入但历史保留；关闭 TechWriter 时后端 `shutdown_all` 会把所有终端进程一起收掉（实测关窗后 cmd / PowerShell 进程全部消失，无残留）。
- **与远程终端的关系**：本地终端和「远程 SSH 工作区」的远端终端共用同一套面板、标签、缩放与关闭逻辑，只是后端通道不同（本地 `local_term_*`，远端走 SSH）。
- **验收**：本地终端**验收 pass**（qa）——E.1–E.8 全过（新建到可输入 523ms、ASCII/中文回显、cmd 代码页、多标签 20 次切换、缩放重排、退出码、三种主题、退出清理），静态 `cargo check` 零 warning、全量 Node 回归 30/30。细节见 [`docs/reports/2026-12-07-本地终端测试报告.md`](docs/reports/2026-12-07-本地终端测试报告.md)。
- **锁分层（v1.32.0 修复 P1-01）**：1.28 遗留的「`local_term_close` 全局锁」已按架构级修掉——四个 `local_term_*` 命令不再共用同一把锁做阻塞 IO / kill：全局表锁只保护 `next_id` 与表项增删，每个终端另有自己的 io 锁与 killer 锁，`write+flush`、`resize`、`TerminateProcess`、关闭 ConPTY 全在锁外执行，`shutdown_all` 与退出时也在锁外逐条收尾。效果是**一条终端卡在 PTY 背压或 ConPTY 握手时，其它终端的新建、输入、缩放、关闭与关窗不再被拖住**。验收口径：`local_term_close` ≤ 2s 返回、其后 `write` / `resize` / 再 `close` 明确返回「本地终端不存在或已关闭」（`cargo test local_term::tests::pty_ -- --ignored` 6 条全过），命令集仍是 4 个、`generate_handler!` 仍 108 条、零新依赖；真机关窗 ≤10s 与无残留本轮未验（见 [`docs/reports/2026-12-09-1.32.0-测试报告.md`](docs/reports/2026-12-09-1.32.0-测试报告.md) §5）。

```mermaid
flowchart LR
  CMD["local_term_open / write / resize / close"] --> T["全局表锁<br/>只查表 + 增删表项"]
  T --> E1["终端 A 表项<br/>io 锁 + killer 锁"]
  T --> E2["终端 B 表项<br/>io 锁 + killer 锁"]
  E1 --> P1["PTY / ConPTY 读写<br/>锁外执行，可阻塞"]
  E2 --> P2["PTY / ConPTY 读写<br/>锁外执行，可阻塞"]
```

表锁只做「找到该终端 / 增删表项」这一小步，阻塞读写与 kill 都在锁外；所以一条终端卡住时，其它终端和关窗路径仍能正常拿到表锁。

Remote-SSH 连接场景下本地终端的共存仍未做真机验证，发布后补验。

## 远程 SSH 工作区

「远程」面板连上 SSH 主机后，TechWriter 会自动在远端安装并启动 `techwriter-server`，把远端目录当工作区用；文档始终留在远端，本机只做显示与编辑。

### 连接与工作区

1. 打开「远程」面板，填主机、端口、用户名，选密码或私钥认证；首次连接按指纹提示确认（TOFU），指纹变化会阻止连接。
2. 连接成功后顶部显示 `user@host · server v1.25.0 · windows/x86_64 · <工作区>`；目录树走远端 `fs.list`，路径栏可上一级、可刷新。
3. 打开远端 Markdown 得到 `SSH·user@host:path` 标签，`Ctrl+S` 写回远端；保存前比对 `mtime` / `size`，远端内容被改过会先提示冲突（确认后才强制覆盖）。
4. 上传 / 下载沿用原 SFTP 通道，同一个 SSH 连接既跑 server 也跑 SFTP。

远端 server 装到 `~/.techwriter-server/1.25.0/techwriter-server-<platform>-<arch>[.exe]`，随 SSH 连接存活、断开即退出，重连会重新拉起；远端需要可写 home，目录不存在时自动创建。

### 终端

目录树下方「终端」按钮打开底部终端面板：可开多个标签、`+` 新建、`×` 关闭；随窗口大小 `resize`，配色跟随 `data-theme`（16 套 VS Code 内置主题，见「主题」一节）。Windows 远端默认 `powershell.exe -NoLogo`，Linux 用登录 shell（`$SHELL`，回退 `/bin/bash`）。

### 端口转发

同一面板的「端口转发」小节填本地端口（`0` = 随机分配）、远端 `host` 与端口即可添加。例如把远端 `127.0.0.1:8080` 映射到本机 `8080`，浏览器访问 `http://127.0.0.1:8080` 就是远端服务；添加时先探针验证远端可达，删除规则即释放本地端口。

### 降级与限制

- server 上传/启动失败、hello 版本不匹配，或远端不是 Windows x64 / Linux x64 时，连接自动降级为 SFTP：仍可浏览、上传下载、编辑保存，面板显示失败原因。
- v1 不含远端扩展 / LSP / 调试、Remote-Containers / WSL、多根工作区、文件实时 watch（用刷新按钮轮询）。
- `mkdir` / `rename` / `remove` / `exec` 目前只有后端命令层，界面未提供入口（文件管理请走本地工作区或 SFTP）。
- 服务器被意外断开时的自动状态提示尚未接入前端（计划 v1.25.1）；手动断开或重连会清理该会话的终端标签。
- 真实 OpenSSH sshd、Linux 实机运行未纳入本轮验证（用 ssh2 测试服务 + TCP 桥覆盖），详见 `docs/reports/2026-12-04-1.25.0-发布说明.md` 的已知限制。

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
| `Ctrl+Enter` | 发送 AI 消息（焦点在输入框时） |
| `Ctrl+Shift+P` | 打开命令面板：搜索并执行全部菜单命令（终端内不触发） |

## 数据、隐私与 Git

- 工作区就是普通文件夹；文档、图片和 `.techwriter/` 都在里面
- `.techwriter/` 存标注、笔记和协作文档元数据，可以提交到 Git
- 文档默认不出本机
- AI 助手只有主动使用时才发送用户选中的内容到所配置的模型服务
- Mermaid、WaveDrom、CircuitJS、寄存器图和公式都在本地渲染
- 保存保留原文件的换行风格（多数行是 CRLF 就继续 CRLF，否则 LF）与 UTF-8 BOM：编辑 CRLF 文档里的一行，`git diff` 只有一行

日常提交（工作区就是仓库，文档与 `.techwriter/` 一起入库）：

```powershell
git status
git add docs/设计说明.md docs/assets/ .techwriter/
git commit -m "docs: 更新 AXI 寄存器说明与握手时序"
git push
```

## 已知边界

- 仅支持 Windows 10 / 11，需要 WebView2
- 远程 SSH 工作区的远端只提供 Windows x64 与 Linux x64 的 server；其它平台（macOS、ARM、32 位）明确报「暂不支持」
- 远程终端与端口转发依赖远端 server 正常运行；降级到 SFTP 后这两项不可用（如 `authorized_keys` 限制 `no-pty` / `no-port-forwarding`）
- Mermaid 使用严格安全模式，图内 `click` 交互会被禁用
- PDF 是预览，不是 PDF 编辑器；正式交付建议导出单文件 HTML
- `||剧透||` 内部按纯文本处理，不再嵌套 Markdown
- 旧版本打开的文档会自动按新规则重排图号；源码题注不会写入固定编号
- UVM RAL 导出是子集：宽于 64 位的寄存器只加 `UVM_REG_DATA_WIDTH` 注释、不自动拆分；未识别 access 按 `RW` 生成并在文件头注明
- SystemRDL 导出是子集：位区间按 `[hi:lo]` 写出、`regwidth` 按寄存器宽度；未识别 access 按 `RW` 生成并在文件头汇总；缺 `base` / `offset` / 字段名只写注释，不猜地址
- WaveDrom `reg` 导出只覆盖位域图语义（`reg` / `config`），不写 `type`、不带版本号注释；没有 regmap 块时不生成文件
- 体检第 8 类只在正文明确写了 `.v` / `.sv` 路径时生效（最多 8 个、单文件 ≤ 2 MB，超限与读不到都只报 `skipped` 原因）；参数化位宽（`$clog2` / 宏）不参与位宽比对
- 终端「插入验证记录」只摘录终端当前缓冲的最近 N 行（默认 40），不写命令退出码，也不读取整段历史
- 导出 manifest 的 `sourceStats` 是行扫描口径（不排除围栏内内容），源文件读不到时整段省略而不是写 0
- 文档体检的图表面板头按钮在默认布局下不可见（图表面板默认隐藏），右键「文档体检」始终可用
- 导出 manifest 的 `sourceStats` 改为按字节就地扫描（不再先整份解码成 `String`）；「1 遍字节 + 1 遍 chars」的遍历次数判据在 QA 验收时未达成（R-7，缺陷单 QA-1.42.0-01），后端已按单返工，复核结论以测试报告为准
- 性能 HUD 的 fps / p95 是真机指标：jsdom 只验证算法；DEF-03 标签切换 p95 仍挂账（21.5 ms → 目标 ≤ 20 ms），本版只做可见化

## 版本与反馈

当前版本 **v1.42.0**（2026-12-14：把面板清单收成**一处事实源**——设置新增「能力」段，17 个面板 / 6 个分组从 `ui/js/dock.js` 的 `PANELS` + `GROUPS` 派生，菜单与命令面板读同一份，收口 B-26；新增状态栏**性能 HUD**（fps / 长帧 / p95 / 最差 / 均值，设置键 `sf-desk-perf-hud` 默认开，设置键总数 11）；新增 `Ctrl+Shift+P` **命令面板**（5 个菜单扁平化为 50 条命令，含 17 条面板命令，终端内不触发，`Esc` 在 window 捕获阶段关闭）；后端导出 manifest 的源文件统计改为按字节扫描，非法 UTF-8 不再让摘要整段缺失。QA 判据 27/28 PASS，唯一 FAIL 为 R-7 遍历遍数，结论待裁决）。

- GitHub Releases：<https://github.com/xydd945/TechWrite/releases>
- Gitee Releases：<https://gitee.com/wymvelyaten/tech-writer/releases>
- 反馈请附：TechWriter 版本、Windows 版本、复现步骤和脱敏后的文档片段

## 许可证

本项目以 **GNU Affero General Public License v3.0（AGPL-3.0）** 发布，完整条款见 [`LICENSE`](LICENSE)。

第三方组件与许可证见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 和 [`licenses/`](licenses/)。

## 开发状态（2026-12-06 第二轮，给下一次对话）

### 版本

- **v1.41.0 已发布**（2026-12-13）：HDL View 工程管理（多源文件 + filelist + 文件树右键加入工程）、综合目标「Xilinx 7 系列」、real'()/$ceil(real) 预处理、语言服务跨文件诊断与悬停跳转、波形信号右键菜单（总线/进制/模拟/刻度单位）、总线六边形与拖拽排序、波形框选缩放与波形·电路图复制 PNG、面板右键菜单、Ctrl+E 视图互换、六套停靠预设、PDF 内 Ctrl+F 面板定位修复；安装版 97,321,323 B、便携版 78,160,486 B（SHA256 见 `SHA256SUMS-v1.41.0.txt`）
- **v1.40.0 已发布**（2026-12-12）：HDL View 面板（Yosys wasm 本机综合 + DigitalJS 本机电路图 + 本机波形）、波形缩放/框选与波形·电路图一键复制 PNG、EDA 面板默认符号库 48 → 221 库；安装版 97,282,247 B、便携版 78,103,838 B（SHA256 与双平台直链见 [`docs/reports/2026-12-12-1.40.0-发布说明.md`](docs/reports/2026-12-12-1.40.0-发布说明.md) §5/§6）
- **v1.39.1 已发布**（2026-12-12）：- **v1.32.5 已发布**（2026-12-09）：云桌面复用外部 X Server、面板四角圆角、面板间隔可配（默认 3px）、统一 JSON 设置、暗色/赭色主题阴影重调、X11 状态胶囊；安装版/便携版体积与 SHA256 见 [`docs/reports/2026-12-09-1.32.5-发布说明.md`](docs/reports/2026-12-09-1.32.5-发布说明.md) §5/§6
- **v1.32.3 已发布**（2026-12-09）：划词/点击不再让表格位移、>12 万字符拉面板冻结正文、字号设置全改下拉框（新增字体样式/菜单栏/面板标题/整体界面字号）、「视图 → 面板」勾选与 dock 同源；安装版 43,659,240 B、便携版 51,724,872 B（SHA256 与双平台直链、构建与发布细节见 [`docs/reports/2026-12-09-1.32.3-发布说明.md`](docs/reports/2026-12-09-1.32.3-发布说明.md) §5/§6）
- **v1.32.2 已发布**（2026-12-09）：本地终端打开即退出 1 的根因修复（`Clone`+`Drop` 误清理），cmd 与 PowerShell 真机自测通过；安装版 43,647,579 B、便携版 51,725,197 B（SHA256 与双平台直链、构建与发布细节见 `docs/reports/2026-12-09-1.32.2-发布说明.md` §5/§6）
- **v1.32.1 已发布**（2026-12-09）：X Server 启动自动开启 + 端口冲突顺延/复用、随盘核心字体（修复 xterm `cannot load font`）、渲染视图单击下跳、本地终端打开即退出 1（该版终端修复不完整，请用 v1.32.2）；安装版 43,654,280 B、便携版 51,726,039 B（SHA256 与双平台直链、构建与发布细节见 `docs/reports/2026-12-09-1.32.1-发布说明.md` §5/§6）
- **v1.32.0 已发布**（2026-12-09）：文档体检第 7 类「内部链接失配」、寄存器 → SystemRDL 2.0、浮窗关闭后恢复浮态与位置、本地终端锁分层（P1-01）；安装版 36,617,960 B、便携版 42,626,187 B（SHA256 与双平台直链、构建与发布细节见 `docs/reports/2026-12-09-1.32.0-发布说明.md` §5/§6）
- **v1.25.1 已发布**：GitHub / Gitee 双通道，安装版 28,121,826 B、便携版 30,792,935 B（SHA256 见 `docs/reports/2026-12-06-1.25.1-发布说明.md`）
- **v1.27.0 已发布**（2026-12-07）：本轮主题是寄存器 UVM RAL 导出、交付前文档体检、AI 回答附出处；安装版 28,252,825 B、便携版 30,929,663 B（SHA256 与双平台直链、构建与发布细节见 `docs/reports/2026-12-07-1.27.0-发布说明.md`）

### dock 停靠布局现状

- 入口：控制面板「停靠布局（实验）」；**默认开启**（`localStorage.sf-desk-dock-enabled`，用户点「退出停靠布局」后记住关闭）
- 布局：左标签组（文件/大纲/图表/标注/术语/寄存器/附录/图谱/参考/Git/远程）+ 中间编辑区 + 底部终端 + 右标签组（控制/计算器/AI 助手），共 16 面板
- 能力：标签组、浮动组（「浮动当前面板」，右下角自适应）、布局持久化（`LAYOUT_VERSION=6`，脏布局/旧版残缺布局自动丢弃）、退出后还原原三栏布局
- 关键实现约定：dockview 8.x 用 `createComponent: (options) => ({ element, init, dispose })`，**不是** `components` 映射；`addPanel` 分组要用返回的面板句柄做 `referencePanel`
- 提交链：`bee1eb3` → … → `d032592` → 本轮修复（见 `git log --oneline`）
- 验收截图：`docs/reports/images/1.26-dock-*.png`

### 本轮修复（2026-12-06 第二轮）

1. **启动期 TypeError（真缺陷，1.25.1 就带着）**：`ui/js/app.js` 的 `applyViews()` 写的是 `$('.activity[data-view]').forEach`，而 `$` 是 `querySelector`（返回单元素）→ 启动时抛 `$(...).forEach is not a function`，中断 `bindUI()` 与之后所有同步初始化。已改为 `$$`。这是「打开文件夹失败：Cannot read properties of null (reading 'classList')」最可疑的根因：初始化被中断后，后续操作撞上未初始化的空引用。
2. **退出停靠丢面板**：`ui/js/dock.js` 的 `remember()` 定义了却从未被调用，`restore()` 空转 → 退出停靠后面板节点留在已移除的 dock 宿主里，旧三栏布局不可用。现在开启前 `rememberAll()` 登记全部 16 个面板，`componentFactory` 里也去重登记。
3. **dock 回收节点脱管**：dockview 切标签/回收面板会销毁组件并把宿主节点移出文档，而产品代码大量 `document.getElementById(...)` 现查现用 → 补隐藏暂存区 `#dock-stash`，`dispose` 先把面板节点搬进去，保证停靠期间节点始终 connected。
4. **还原失败兜底**：原来的「下一个兄弟」可能也被搬走，`insertBefore` 抛 `NotFoundError` 会让该面板整个跳过还原；现在确认 next 仍在原容器，否则退化为 `appendChild`。
5. **退出期晚到的 dispose**：`api.dispose()` 之后 dockview 仍可能回调组件的 `dispose`，那时暂存区已被移除，节点会被丢进已脱离文档的宿主里（实测 `control-panel`/`calc-modal`/`agent-panel` MISSING）。现在停靠未激活时的 dispose 直接把节点送回记录的原位置（`restoreNode`），`state.moved` 也不再在 restore 时清空。
6. **旧版残缺布局**：1.25.1 的 dock 实测把只有 6 个面板的布局存进了 `localStorage`，新代码原样恢复就会少 10 个面板。`LAYOUT_VERSION` 升到 6，版本不符自动丢弃并重建默认 16 面板布局。
7. **非活动标签面板脱管**：dockview 会把非活动标签的宿主留在内存里但移出文档，实测 16 个面板只有 4 个在文档里；产品代码大量 `getElementById(...)` 现查现用 → null。加 `sweepDetached()` 巡检（开启后、布局变化、每 600ms），把脱管节点放进隐藏暂存区 `#dock-stash`，保证 16 个节点始终 connected。
8. **标签点开是空白**：dockview 复用旧视图时不会重新 `init()`，节点已被巡检放进暂存区就会出现「标签激活但内容空白」。监听 `onDidActivePanelChange` 把该面板节点重新挂回宿主（实测文件树恢复正常显示）。
9. **PDF 打不开（真机确认）**：`buildPdfLayer` 直接把 `http://asset.localhost/...` 塞进 iframe —— Tauri asset 协议不提供 Range 响应，Chromium 内嵌 PDF 阅读器整包也不渲染，表现为纯白且无工具栏。改为先 `fetch` 字节 → `blob:` URL 挂 iframe（实测 2.4 MB 真实 PDF 正常渲染、自带页码/缩放工具栏）；关闭标签/重建时回收 blob；「重新加载预览」重新取字节。
10. **停靠模式下 PDF/图片仍空白**：`#viewer-pane` 是 `#workspace` 的兄弟节点，dock 只搬 `#workspace`，而 `body.dock-mode #main{display:none}` 把留在 `#main` 里的 `#viewer-pane` 一起隐藏了。编辑区面板现在连 `#viewer-pane` 一起搬进 dock 宿主，并由 `dock.js` 注入 `.dock-host>#viewer-pane{position:static;…}` 铺满编辑区（不写进 `app.css`：该文件有别的线未提交改动）。
11. **CSV/TSV 打不开**：前端 `supported`/`CODE_EXT` 与 Rust `TEXT_EXTENSIONS` 三处白名单都没有 csv/tsv（点开只弹「仅支持 Markdown 与纯文本文件」）。三处补齐，按代码视图打开（无高亮）。
12. **浮动组之后布局少面板**：用「浮动当前面板」把面板浮出后再保存/重载，实测布局只剩 14 个面板（terminal 与 agent 永久丢失，`退出停靠布局 [14]`）。现在恢复前做完整性校验：saved panels 必须覆盖全部 16 个面板 id，缺任何一个就丢弃该布局并按默认布局重建（`LAYOUT_VERSION=6`）。

### 验证现状

- **真 GUI 已验收（2026-12-06 第二轮）**：`src-tauri/target/release/tech-writer.exe` 重建后用 WebView2 远程调试通道（`--remote-debugging-port=9222`）实测：
  - 启动期未捕获异常 **0 条**（修复前同一二进制会抛 `$(...).forEach is not a function`）
  - 停靠自动开启 **16 面板**，旧 v5 残缺布局被丢弃并按 v6 重建；16 个面板节点全程 connected（12 个非活动面板在 `#dock-stash`）
  - 「打开文件夹」选 `gui-ws` 成功：`workspace_root` 生效、工作区树渲染出 3 个文件，无报错
  - 停靠内打开真实文档：点「文件」标签 → 点 `sample.md` → 编辑区渲染（代码高亮正常）
  - 退出停靠：dock 容器/按钮/暂存区全部移除，16 个面板回到原三栏位置，文档仍打开；再用「停靠布局（实验）」按钮可重新开启
  - 「浮动当前面板」生成可拖动浮动组（截图 `1.26-dock-gui-floating.png`）
  - 验收截图：`docs/reports/images/1.26-dock-gui-*.png`（open-doc / files-tab2 / exit-restored / floating / gui-verify）
- 新增 `tools/test-dock-dom.js`（jsdom 加载真实 `ui/index.html` + 假 Tauri 后端）：10 项断言覆盖「启动无未捕获异常 / 打开文件夹调用 set_workspace+list_dir 并渲染工作区树 / 点文件行打开文档 → 编辑区渲染 / 旧版布局丢弃重建 16 面板 / 面板节点搬进 dock 宿主 / 16 节点全部 connected / 退出全量还原 / 二次开停靠」
- 新增 `tools/gui-dock-check.js`：走 CDP 重载页面、收集启动异常、检查面板连通性并截图（前置：应用带 `--remote-debugging-port=9222` 启动）
- 新增 `tools/gui-smoke.js`：真 GUI 冒烟（29 项）——文件打开矩阵（md/代码/PDF/图片/CSV）、16 面板逐个激活、浮动组、退出停靠还原、经典模式再开 PDF、重新开启停靠、运行期异常收集，命令 `NODE_PATH=.tmp-build/qa/node_modules node tools/gui-smoke.js`
- 新增 `tools/gui-selftest.js`：真 GUI 全功能自测（31 项）——PDF 双标签切换、富文本 Markdown（表格/代码/提示块/Mermaid/WaveDrom/图片）、大纲与图表面板联动、图片缩放、源码视图 Ctrl+S 落盘、设置弹窗、主题切换、16 面板内容抽查、不支持/超 16MB 文件提示、重载持久化、异常收集
- **PDF 场景矩阵（单独跑）**：多页 2.4MB 文本 PDF、394B 最小 PDF、2.7MB 扫描件、中文目录+中文名+空格、空格路径、`#`/`%`/`&`/`'`/`[ ]`/`~` 文件名、损坏 PDF（内容非 PDF → 显示占位而不崩）、重载后重开、退出停靠后经典模式重开 —— 全部通过；判定标准是 iframe 内 `contentType=application/pdf` 且 `<embed>` 就位（不是只看 src）
- 本轮真 GUI 自测结果：**selftest 31/31、smoke 29/29、PDF 矩阵 7/7 + 特殊字符 7/7**，运行期 0 异常；重载后停靠恢复为 `[16]`（修复前是 `[14]`）
- 全量 Node 套件：`SUITES=27 FAILED=0`（上一轮是 25/26）
- `test-remote-contract.js` 的「remote-status 前端未消费」遗留断言已按 1.26 现状改写为「必须有消费」
- `node --check ui/js/app.js`、`ui/js/dock.js` 通过
- 尚未验收：标签拖拽换位/四向吸附（需真实鼠标拖拽）、斜杠菜单的自动化输入（合成键盘事件未触发菜单，需人工敲 `/` 确认）、Remote-SSH 终端（需先连上 SSH，面板逻辑已确认会在无会话时给出提示）、系统默认 PDF 程序按钮（会拉起外部阅读器）。

### 工作区中不属于发布线的未提交改动（不要提交、不要回滚）

```
modified: src-tauri/src/main.rs
modified: ui/js/app.js
modified: ui/js/markdown.js
modified: ui/js/remote.js
modified: ui/js/wavedrom.js
```

### 本机构建 / 验证命令

```powershell
$root = "C:\Users\wymve\Desktop\tech-writer"
$env:RUSTUP_HOME = "$root\.toolchain\rustup"; $env:CARGO_HOME = "$root\.toolchain\cargo"
$env:Path = "$env:CARGO_HOME\bin;$env:Path"; $env:TEMP = "$root\.tmp-build"; $env:TMP = $env:TEMP
Set-Location $root
cargo build --release --manifest-path src-tauri/Cargo.toml
$env:NODE_PATH = "$root\.tmp-build\qa\node_modules"; node .tmp-build\run-all-tests.js
node tools/test-dock-dom.js   # 停靠 + 打开文件夹的 DOM 集成回归（依赖 NODE_PATH 里的 jsdom）
node .tmp-build\check-ui-structure.js
node --check ui/js/dock.js   # 以及 app.js / terminal.js
```

**GUI 启动与脚本化验收**（2026-12-06 第二轮实测可行）：

1. WebView2 报 `0x800700AA 资源在使用中` 或 `0x8000FFFF 灾难性故障` 时，先把残留数据目录改名备份（不删）：
   `%LOCALAPPDATA%\com.techwriter.desk\webview-data` → `webview-data.bak-<日期>`，然后重新启动即可。
2. 带远程调试启动（脚本化验收、截图、页面内断言都靠它）：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--no-sandbox --disable-gpu --disable-software-rasterizer --remote-debugging-port=9222"
$env:NODE_PATH = "<工作区>\.tmp-build\qa\node_modules"
& "<工作区>\src-tauri\target\release\tech-writer.exe"
# 另一个终端：
node tools/gui-dock-check.js <截图后缀>     # 重载 + 启动异常 + 面板连通性 + 截图
```

- dockview 冒烟页：`node .tmp-build/dock-smoke-server.js` 后访问 <http://127.0.0.1:8787/dock-test.html>（验证框架契约用，与应用无关）
- 示例工作区：`.tmp-build/gui-ws/`（sample.md / sample.py / sample.pdf）

### 1.26.0 发布清单（等阻塞解除后执行）

1. 版本 1.26.0（`src-tauri/Cargo.toml` + `tauri.conf.json` + 页脚/`app.js`）、CHANGELOG（保持全 CRLF）、README 下载段、`docs/reports/2026-12-06-1.26.0-发布说明.md`
2. `cargo build --release` → `npx @tauri-apps/cli@2 build --bundles nsis` → 便携 zip → `Get-FileHash` 实测回填
3. `site/releases.json` + 内嵌快照 + `node site/check-data.js`（当前 16 项）
4. commit（只 add 本任务文件）→ `git tag v1.26.0` → push github + origin(gitee) → `gh release create` + view 校验 → Gitee API 建 release + 上传 → 直链 HEAD 校验

### 1.27.0 收口状态（2026-12-07，已发布）

- 版本号：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.27.0`；`ui/js/app.js` 的 `appVersionLabel` 同步（页脚与帮助的实际显示由它覆盖，`ui/index.html` 里的静态值只是 JS 加载前的回退，本轮按 S2 不改 `ui/index.html`）
- 文档：`CHANGELOG.md` 顶部新增 v1.27.0 条目、README 新增「交付前体检与验证侧交付」、发布说明 `docs/reports/2026-12-07-1.27.0-发布说明.md`
- 验证：Node 回归 30/30 套、`cargo check` 0 warning、`cargo test agent::tests` 9 passed / 0 failed（详见 `docs/reports/2026-12-07-1.27.0-测试报告.md`）
- **已完成（构建与发布）**：`cargo build --release` exit 0、`npx --yes @tauri-apps/cli@2 build --bundles nsis` exit 0、便携 zip 30,929,663 B、`Get-FileHash` 实测已回填本 README「安装」节与发布说明 §4/§5；GitHub（tag `v1.27.0` + Release）与 Gitee（release id `1417219`）均已上线，两平台直链 HEAD 校验 200 且字节数一致；版本号改动后 cargo 顺带把 `src-tauri/Cargo.lock` 的 `tech-writer` 版本行改为 1.27.0（已随发布提交）
- 待补验（本机无 GUI）：导出目视、出处跳转端到端、应用内预览；机器判据已全部覆盖，建议在可用 GUI 环境补一次
- 待办（下载页）：`site/releases.json` 与 `site/index.html` 内嵌快照 + `node site/check-data.js` 仍需按发布说明 §4 实测值回填（`dist/release-assets.json` 已备好）

### 1.28.0 收口状态（2026-12-07，已发布）

- 版本号：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.28.0`；`ui/js/app.js` 的 `appVersionLabel` = `v1.28.0`（页脚与帮助的实际显示由它运行时覆盖，`ui/index.html` 里的静态回退值本轮不改）
- 文档：`CHANGELOG.md` 顶部新增 v1.28.0 条目、README「安装」段按 v1.28.0 实测值收口并新增「停靠布局」「本地终端」两节、发布说明 `docs/reports/2026-12-07-1.28.0-发布说明.md`
- 停靠布局：**已验收完毕（pm sign-off）**。上文「dock 停靠布局现状」与「本轮修复（2026-12-06 第二轮）」描述的是 1.26 的旧实现（`LAYOUT_VERSION=6`、`#dock-stash` 暂存区、600ms 巡检），本轮已整体替换为常驻渲染 + v7 持久化，旧描述仅作历史记录
- 本地终端：**验收 pass**（qa）。遗留 P1-01（`local_term_*` 与 `shutdown_all` 共用全局锁跨阻塞 PTY IO，仅调试直调 API 可达）下轮必修·架构级；Remote-SSH 真机共存与 SFTP 降级发布后补验，失败按 P0 返工
- **已完成（构建与发布）**：`cargo build --release` exit 0（2m51s）、`npx --yes @tauri-apps/cli@2 build --bundles nsis` exit 0（安装版 28,318,096 B、便携版 31,036,170 B、zip 内 exe 36,748,288 B，`Get-Item` / `Get-FileHash` 实测已回填本 README「安装」节与发布说明 §4/§5）；GitHub（tag `v1.28.0` + Release，publishedAt 2026-12-07T10:40:42Z）与 Gitee（release id `1419738`）均已上线，两平台 6 条直链 HEAD 全部 200 且字节数一致；版本号改动后 cargo 顺带把 `src-tauri/Cargo.lock` 的 `tech-writer` 版本行改为 1.28.0（已随发布提交）
- 待补验（本机无 GUI/SSH）：E.9 Remote-SSH/SFTP 真机共存、drawio 文本提交人工抽查

### 1.28.1 收口状态（2026-12-07，已发布）

- 版本号：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.28.1`；`ui/js/app.js` 的 `appVersionLabel` = `v1.28.1`；`src-tauri/Cargo.lock`（构建后）= `1.28.1`；`CHANGELOG.md` 顶部新增 v1.28.1 条目，发布说明 `docs/reports/2026-12-07-1.28.1-发布说明.md`
- 修复性质：1.28.0 停靠态渲染视图无法滚动 / 无法跳转回归（H1 停靠态编辑区滚动容器 + H2 滚动根抽象 + `scrollToElement` 偏移修正）；3A（tools 组固定激活 control）按 pm 裁决回滚、3B（工具条常驻渲染/源码/并排）保留
- 验证（版本收口字节上重跑）：Node 全量 30/30、`test-dock-dom` 28/28、`render-view-verify-fix` PASS、`render-view-diagnose-dom` 停靠/wysiwyg 滚动容器 `#workspace:auto`、`render-view-diagnose-app` A1–A4 PASS / 0 未捕获异常；构建 `cargo build --release` exit 0（2m10s）、`npx --yes @tauri-apps/cli@2 build --bundles nsis` exit 0
- **已完成（构建与发布）**：安装版 28,335,540 B、便携版 31,043,788 B、zip 内 exe 36,755,456 B（`Get-Item` / `Get-FileHash` 实测已回填本 README「安装」节与发布说明 §6/§7）；GitHub（tag `v1.28.1` + Release，publishedAt 2026-12-07T13:17:25Z）与 Gitee（release id `1420316`）均已上线，两平台 6 条直链 HEAD 全部 200 且字节数一致；`site/releases.json` 与 `site/index.html` 内嵌快照已回填，`node site/check-data.js` 17/17 通过
- **条件性验收**：真机交互矩阵与 A–E 未验项见发布说明 §4；回归项 `RENDER-SCROLL-2026-12-07` 保持 **OPEN**，1.29 首周补验、通过后由 pm 书面转正（逾期未交 1.29 不得发版）；对外表述须带「条件性验收」限定
- 既有遗留继续记录：P1-01 本地终端全局锁跨阻塞 PTY IO（1.29 必修·架构级）、E.9 Remote-SSH/SFTP 真机共存补验、1.27 继承 P1（DEF-03/04 帧指标、drawio 文本提交人工抽查、≥1920 列宽、`--ink-2` 空 token）

### 1.29.0 收口状态（2026-12-07，已发布）

- 版本号：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.29.0`；`ui/js/app.js` 的 `appVersionLabel` = `v1.29.0`；`src-tauri/Cargo.lock`（构建后）= `1.29.0`；`CHANGELOG.md` 顶部新增 v1.29.0 条目，发布说明 `docs/reports/2026-12-07-1.29.0-发布说明.md`
- 类型：**次版本 UI 打磨 6 项**（图谱图例可读性 / 浮动框圆角与间距 / 控制面板 6→5 段 / 帮助补全与显示 / 浮动框关闭防误触 / 取消顶层 #appbar 与单行 titlebar 文件信息）；新增窗口标题写权限 `core:window:allow-set-title`（仅 1 条 capability）；无新增业务功能、无依赖变更、无 schema 变更
- 验证（构建前复跑）：Node 全量 **32/32**、`test-ui-chrome` 27/27（连跑 2 次 exit 0）、`test-ui-polish` 40/0/4skip、`test-dock-dom` 28/28、`test-settings-panel` 6/6、`test-markdown-ext` 38/38、`render-view-verify-fix` PASS、`render-view-diagnose-dom/app` PASS；构建 `cargo build --release` exit 0（2m45s，日志含 `Compiling tech-writer v1.29.0`）、`npx --yes @tauri-apps/cli@2 build --bundles nsis` exit 0（2m40s + makensis）；`Cargo.lock` 的 tech-writer 刷新为 1.29.0，tag `v1.29.0` 打在 lock 已刷新的提交 `fc8d804`
- **已完成（GitHub 全量发布）**：安装版 28,337,230 B、便携版 31,047,185 B、zip 内 exe 36,759,552 B（`Get-Item` / `Get-FileHash` 实测已回填本 README「安装」节与发布说明 §5.4/§6）；GitHub（tag `v1.29.0` + Release，publishedAt 2026-12-07T15:57:57Z）3 资产 size/digest 与本地一致
- **Gitee 已发布（补传完成）**：release id `1420935`（创建 HTTP 201）；安装版 / 便携版首次上传 **HTTP 400**（仓库附件配额 1 GiB 已满），2026-12-08 按用户指示删除 v1.15.7 两个历史附件（54,523,767 B）释放配额后**重传均 HTTP 201**，3 个附件 size 与本地一致；两平台 6 条直链 HEAD 全 200。v1.15.7 的 Gitee 二进制链接随删除失效（GitHub 侧仍可用）；后续版本仍受 1 GiB 仓库附件配额约束
- **Gitee 历史清理（2026-12-08）**：保留最近 3 个版本（v1.29.0 / v1.28.1 / v1.28.0）的全部附件；更早 17 个版本（v1.15.7…v1.27.0）的 Gitee 二进制附件已批量删除并把 `SHA256SUMS` 归档到 [`docs/releases/legacy-sums/`](docs/releases/legacy-sums/README.md)（共释放 887,672,358 B；清理后附件占用 178,118,852 B，剩余约 854 MiB）。旧版本安装包请从 GitHub 对应 tag 下载，旧 release 正文已追加「二进制已归档」说明
- **条件性验收**：真机视觉/交互 F2.5/F2.6/F2.7/F2.9、⑤ 功能真机项、QF-5 `gui-dock-gates` 首跑基线、五套 GUI 门禁未验（沙箱无 WebView2）；回归项 `RENDER-SCROLL-2026-12-07` 保持 **OPEN**，须在 1.29.0 发布后 **7 日内**补验，逾期 **1.30 不得发版**且该回归不得关闭
- 1.29.1 首项：`ui/index.html:531` / `:1501` 静态版本号 `v1.26.0 → 1.29.x`；`tools/test-ui-polish.js:335` 的 ④.8 改为版本无关断言（当前为 1.28.1 回显桩）

### 1.29.1 收口状态（2026-12-08，已发布）

- 版本号：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.29.1`；`ui/js/app.js` 的 `appVersionLabel` = `v1.29.1`；`src-tauri/Cargo.lock`（构建后）= `1.29.1`；`CHANGELOG.md` 顶部新增 v1.29.1 条目，发布说明 `docs/reports/2026-12-08-1.29.1-发布说明.md`
- 类型：**补丁（浮动窗视觉与 UX 修复）**——容器 12px + 标题栏/内容层 11px 同心圆角、`overflow:visible` 恢复 8 向手柄（边 8px/角 12×12）、`FLOAT_INSET=16` + `FLOAT_STACK_STEP=32` + `dockArea()/toDockRect()` 四路径坐标统一、× 视觉 18×18/命中 24×24 且拖 ≥4px 不误关、标题栏面板名、活动态 accent、关闭/第 4 浮窗文案；`ui/vendor`/停靠几何/schema v7/终端 0 改动
- 验证（构建前复跑）：Node 全量 **33/33**、`test-float-ux` 26 PASS/2 SKIP/0 FAIL（28 项）、`test-dock-dom` 28/28、`test-ui-polish` 40/0/4skip、`test-ui-chrome` 27/27、`settings` 6/6、`markdown-ext` 38/38、`render-view-verify-fix` PASS；构建 `cargo build --release` exit 0（3m46s，日志含 `Compiling tech-writer v1.29.1`）、`npx --yes @tauri-apps/cli@2 build --bundles nsis` exit 0（3m08s + makensis）；`Cargo.lock` tech-writer=1.29.1
- **已完成（双平台发布）**：安装版 28,335,509 B、便携版 31,049,265 B、zip 内 exe 36,761,088 B（`Get-Item` / `Get-FileHash` 实测已回填本 README「安装」节与发布说明 §5.4/§6）；GitHub（tag `v1.29.1` → lock 提交 `8d5259d`，Release publishedAt 2026-12-08T00:11:06Z）与 Gitee（release id `1421504`，3 附件均 HTTP 201）均已上线，两平台 **6 条直链 HEAD 全 200** 且字节一致（先推 main、后打 tag）
- **条件性验收**：真机 V1–V9（圆角/手柄/同心/16px/阴影/窄窗/活动态/× 优先级/拖 × 不误关）、性能帧指标与五套 GUI 门禁未验（沙箱无 WebView2）；回归项 `RENDER-SCROLL-2026-12-07` 保持 **OPEN**，须在 **2026-12-14 前**补验，逾期 **1.30 不得发版**且该回归不得关闭
- 收口口径：`ui/index.html` 两处静态版本号按**用户 2026-12-08 明确要求保留 `v1.26.0`**（运行时由 `loadAppVersion()` 覆盖，**不再列为待办**）；后续项（多浮窗置顶/重开恢复浮态/键盘移动缩放/拖拽回写/480×320/floatingGroupBounds/死变量清理）登记于发布说明 §7，按触发条件处理

