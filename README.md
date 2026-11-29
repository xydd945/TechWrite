# TechWriter

**FPGA 工程师的本地 Markdown 文档工作台。**

寄存器手册、AXI/PCIe/DDR 接口说明、时序图、框图、引脚表、验证计划和评审记录，放在一个可 Git 管理的文档工作区里；不需要把 RTL、波形和表格来回贴进 Word。

- Windows 10 / 11，桌面端离线运行
- 标准 Markdown，文档可以直接进 Git 仓库
- 寄存器、时序图、Mermaid、电路图、表格题注和交叉引用都能直接渲染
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
| 引脚/接口表 | 编号手工维护 | 自动表号，`/ref` 交叉引用 |
| 评审意见 | 微信/邮件里散落 | 正文标注、笔记、Git 跟踪 |
| 交付 | 导出 Word/PDF 再传 | 单文件 HTML，图和数据随文档带走 |

## 安装

### 1. WebView2

TechWriter 使用 Microsoft Edge WebView2 作为界面容器。Windows 10/11 通常已内置；启动提示缺失时，安装微软官方 **Evergreen Standalone Installer x64**：

<https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/>

### 2. TechWriter v1.15.6

- **安装版**：运行 `TechWriter_1.15.6_x64-setup.exe`
- **便携版**：解压 `TechWriter_1.15.6_x64-portable.zip`，双击 `tech-writer.exe`，不写注册表、不装服务

下载：

- GitHub：<https://github.com/xydd945/TechWrite/releases/tag/v1.15.6>
- Gitee：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.15.6>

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

### 寄存器手册

在正文插入 `regmap` 代码块，渲染为位域图：

- 位域名和位号画在位域框里，宽度不够时省略
- 悬停位域会从当前位引出标签，显示完整名称
- 右侧「寄存器」面板可编辑组、表、寄存器
- 「识别代码」可从 C / Verilog 中提取寄存器定义
- 导出 Markdown、HTML、Excel、C 头文件、Verilog

寄存器本身也可以被 `/ref{reg:CTRL}` 引用；渲染成「寄存器 CTRL」，不占图号。

### 时序图

插入 `wavedrom` 代码块，或用右键「插入时序图模板」生成 `clk/req/ack/data` 模板：

- 渲染视图直接出波形
- 源码就是 WaveDrom JSON，改一个 bit 不需要重画
- 图后写 `^ 图 {#fig:hs} 握手时序`，自动获得章节图号
- 正文用 `/ref{fig:hs}` 引用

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
- Git 侧栏支持分支、变更、提交、历史、暂存
- 顶部历史按钮记录浏览位置，`Alt+←` 可以回到上一处

### 交付

「导出 HTML」生成单文件 HTML，图片、题注、标注交互、Mermaid 和时序图都随文档带走；不需要对方安装 TechWriter。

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

## 脚注

脚注定义写在哪里，脚注卡片就显示在哪里：

```markdown
复位释放必须与时钟同步[^rst]。

[^rst]: 异步释放会引入亚稳态；建议使用同步复位或复位同步器。
```

同一脚注只显示一次，长内容可折叠；点「编辑」跳到源码定义。

## 界面与编辑

- **三种视图**：渲染 / 源码 / 并排；滚动位置按标题恢复
- **标题编号**：H1 默认不编号，H2 为章；设置里可选数字、中文、罗马数字
- **浏览位置栈**：滚动停稳、跨章节或跳转时记录；历史按钮悬浮查看，点击回到某处并清掉更新的记录
- **节点图谱**：把 H1–H5 标题、锚点、笔记和图片连成可拖拽的知识图谱
- **电路图**：`.cir` 内嵌 CircuitJS 仿真，文档里以缩略图卡片出现
- **drawio**：`.drawio` 在独立标签页编辑，右侧栏控制格式与视图
- **术语表**：中英术语、别名、定义统一维护，正文自动高亮
- **参考文献**：选文字即可引用，文末自动生成参考文献表
- **AI 助手（可选）**：通过 DeepSeek Harness 调用本机或所配置的模型；不用 AI 时可以完全不联网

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

## 数据、隐私与 Git

- 工作区就是普通文件夹；文档、图片和 `.techwriter/` 都在里面
- `.techwriter/` 存标注、笔记和协作文档元数据，可以提交到 Git
- 文档默认不出本机
- AI 助手只有主动使用时才发送用户选中的内容到所配置的模型服务
- Mermaid、WaveDrom、CircuitJS、寄存器图和公式都在本地渲染

## 已知边界

- 仅支持 Windows 10 / 11，需要 WebView2
- Mermaid 使用严格安全模式，图内 `click` 交互会被禁用
- PDF 是预览，不是 PDF 编辑器；正式交付建议导出单文件 HTML
- `||剧透||` 内部按纯文本处理，不再嵌套 Markdown
- 旧版本打开的文档会自动按新规则重排图号；源码题注不会写入固定编号

## 版本与反馈

当前版本 **v1.15.6**。更新记录见 [`CHANGELOG.md`](CHANGELOG.md)，完整功能手册见 [`开发文档.md`](开发文档.md)。

- GitHub Releases：<https://github.com/xydd945/TechWrite/releases>
- Gitee Releases：<https://gitee.com/wymvelyaten/tech-writer/releases>
- 反馈请附：TechWriter 版本、Windows 版本、复现步骤和脱敏后的文档片段

## 许可证

本项目以 **GNU Affero General Public License v3.0（AGPL-3.0）** 发布，完整条款见 [`LICENSE`](LICENSE)。

第三方组件与许可证见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 和 [`licenses/`](licenses/)。
