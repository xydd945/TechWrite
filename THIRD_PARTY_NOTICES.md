# 第三方代码声明

DigWriter（本仓库）使用了下列第三方代码。分发本仓库或其二进制产物时，请同时遵守相应许可证。

## SandboxScience

- 来源：<https://github.com/DicSo92/SandboxScience>（<https://sandbox-science.com>）
- 作者：Charly Luzzi (DicSo92)
- 许可证：GNU Affero General Public License v3.0（AGPL-3.0）
- 许可证全文：[`licenses/SandboxScience-AGPL-3.0.txt`](licenses/SandboxScience-AGPL-3.0.txt)

移植到本仓库的部分：

- `ui/js/particle-field.js`：`getForce` 力核、`buildBuckets` / `forEachPair` 3×3 邻域网格。
  改写自 `components/particle-life/ParticleLifeCpu.vue`，移除了 Vue、GPU 与粒子生命周期相关代码，
  并把“粒子”换成 DigWriter 的图谱节点。
- `ui/js/nodegraph.js` 中的 `field*` 函数：把力核接到矩形节点、H1 分组矩阵、父子边弹簧、
  锚点回拉与常驻微动循环上。这些接线代码为本仓库原创。

由于上述代码以 AGPL-3.0 授权，DigWriter 作为包含它的组合作品按 AGPL-3.0 分发：仓库根目录的
`LICENSE` 已改为 GNU Affero General Public License v3.0。分发本仓库或其二进制产物时，请一并保留
`LICENSE` 与 `THIRD_PARTY_NOTICES.md`，并提供完整对应源码。

## Mermaid

- 来源：<https://github.com/mermaid-js/mermaid>（v11.12.0）
- 作者：Knut Sveidqvist 与 Mermaid 贡献者
- 许可证：MIT
- 许可证全文：[`licenses/mermaid-MIT.txt`](licenses/mermaid-MIT.txt)

内置到本仓库的部分：

- `ui/vendor/mermaid.min.js`：官方发布的 UMD 浏览器包（未修改）。
- `ui/js/mermaid.js`：本仓库原创的接入层（扫描 ` ```mermaid ` 围栏、调用 Mermaid 渲染、
  按应用主题重新渲染、保存源码用于 Markdown 回写），不属于 Mermaid 项目。

## WaveDrom

- 来源：<https://github.com/wavedrom/wavedrom>（v3.8.0）
- 作者：Aliaksei Chapyzhenka
- 许可证：MIT
- 许可证全文：[`licenses/wavedrom-MIT.txt`](licenses/wavedrom-MIT.txt)

内置到本仓库的部分：

- `ui/vendor/wavedrom.js`：用 esbuild 把 `wavedrom-trunk/lib/wave-drom.js` 及其依赖
  （`onml`、`tspan`、`logidrom`、`bit-field`、`json5`）打成一个 IIFE 包，
  并把 `json5` 暴露为 `window.JSON5`，以便安全解析时序图源码（不调用 WaveDrom 的 `eva`）。
  构建入口为 `wavedrom-trunk/build-entry.js`。
- `ui/vendor/wavedrom-skin-default.js`：原样复制的官方默认皮肤（WaveDrom 的 SVG 自带白色背景，深色皮肤为浅色线条，白底上不可见，因此只内置 default）。
- `ui/js/wavedrom.js`：本仓库原创的接入层（扫描 `~~~wavedrom` 围栏、调用
  `WaveDrom.RenderWaveForm`、主题切换时保持可读皮肤并重渲染、保存源码用于 Markdown 回写），不属于 WaveDrom 项目。

上述副本保留了原始版权与 MIT 许可声明，未修改 WaveDrom 的算法与皮肤内容。

## billion-context

- 来源：`billion-context` v0.1.216（DSH 插件，随应用资源分发）
- 作者：ranxianglei
- 许可：MIT
- 许可全文：安装包内 `billion-context/LICENSE`；源码树中为 `src-tauri/resources/billion-context/LICENSE`
- 说明：用于分层上下文压缩与检索；其依赖 `zod` 亦为 MIT，许可证见包内 `node_modules/zod/LICENSE`。

## pypdf

- 来源：`pypdf` 7.2.0（Python PDF 库，随 `ai-tools` 资源分发）
- 作者：Mathieu Fenniak 等
- 许可：BSD-3-Clause
- 许可全文：安装包内 `ai-tools/pypdf/LICENSE`；源码树中为 `src-tauri/resources/ai-tools/pypdf/LICENSE`
- 说明：仅用于 `pdf_extract.py` 读取 PDF 文本；不修改库代码。

## CircuitJS

- 来源：<https://github.com/pfalstad/circuitjs1>（Web 构建：<https://www.falstad.com/circuit/>）
- 版本：5.0.6ts
- 许可证：GNU General Public License v2.0 or later（GPL-2.0-or-later）
- 许可证全文：[licenses/circuitjs-GPL-2.0.txt](licenses/circuitjs-GPL-2.0.txt)
- 本地副本：ui/circuitjs/
- 本地修改：移除 Dropbox 外部脚本与 manifest 链接；补齐离线 locale、字体、图片、iframe 与示例电路；在编译后的 `circuitjs117/circuitjs-DVDxoNUg.js` 的 `setupJSInterface` 中增加只读 `getSelectedElement` 方法，用于读取当前选中元件，不修改仿真逻辑。详见 ui/circuitjs/SOURCE.txt。

## Visual Studio Code 内置主题

- 来源：<https://github.com/microsoft/vscode>（`extensions/theme-defaults/themes/*.json`，以及 `include` 链指向的 `dark_vs` / `light_vs` / `dark_plus` / `light_plus` / `hc_black` / `hc_light`）
- 作者：Microsoft Corporation 与 VS Code 贡献者
- 许可证：MIT（<https://github.com/microsoft/vscode/blob/main/LICENSE.txt>）

内置到本仓库的部分：

- `ui/vendor/vscode-themes/*.json`：官方主题定义原样下载（未修改），共 16 套。
- `ui/css/vscode-themes.css`、`ui/js/vscode-themes.js`：`tools/build-vscode-themes.js` 依据上述 JSON 生成的 CSS 变量与注册表，属本仓库生成的衍生文件，不是 VS Code 源码。
- `ui/vendor/highlight/hljs-digwriter.css`：按同一批主题的 `tokenColors` 生成 `.hljs-*` 配色的桥接层，本仓库原创。

DigWriter 只使用其中的配色数值，不包含 VS Code 的程序代码。

## highlight.js

- 来源：<https://github.com/highlightjs/highlight.js>（11.11.1，common 构建）
- 作者：Josh Goebel 与贡献者
- 许可：BSD-3-Clause
- 许可全文：`ui/vendor/highlight/LICENSE`
- 本地副本：`ui/vendor/highlight/highlight.min.js`、`ui/vendor/highlight/hljs-digwriter.css`（主题桥接，自制）
- 说明：仅用于代码块与代码视图的语法高亮；语言子集为 common 构建，无网络请求、无 CDN。

## dockview-core

- 来源：<https://github.com/dockview/dockview>（dockview-core 8.11.1）
- 许可：MIT
- 许可全文：`ui/vendor/dockview/LICENCE.md`
- 本地副本：`ui/vendor/dockview/dockview-core.min.js`
- 说明：停靠布局（面板拖拽 / 标签 / 浮动组）框架；无网络请求，纯离线分发。

## xterm.js 与官方插件

- 来源：<https://github.com/xtermjs/xterm.js>
- 版本：`@xterm/xterm` 5.5.0；官方 addon 全套：
  `@xterm/addon-fit` 0.10.0、`@xterm/addon-unicode11` 0.8.0、`@xterm/addon-unicode-graphemes` 0.4.0、
  `@xterm/addon-webgl` 0.18.0、`@xterm/addon-canvas` 0.7.0、`@xterm/addon-web-links` 0.11.0、
  `@xterm/addon-search` 0.15.0、`@xterm/addon-serialize` 0.13.0、`@xterm/addon-clipboard` 0.1.0、
  `@xterm/addon-image` 0.7.0、`@xterm/addon-attach` 0.12.0、`@xterm/addon-web-fonts` 0.1.0、
  `@xterm/addon-ligatures` 0.9.0
- 许可证：MIT
- 许可证全文：[`ui/vendor/xterm/LICENSE`](ui/vendor/xterm/LICENSE)
- 本地副本：`ui/vendor/xterm/xterm.js`、`xterm.css` 与 `addons/` 下 13 个官方 UMD 包（未修改）
- 说明：终端渲染、容器自适应、宽字符、WebGL 渲染、查找、序列化、剪贴板、图片协议（sixel/iTerm2）、
  链接识别、SSH 挂载、Web 字体与连字；全部离线分发，无 CDN 请求。

## VcXsrv（内置 X Server）与随盘 X 字体

- 来源：<https://github.com/marchaos/vcxsrv/>（VcXsrv 1.20.14.0，X.Org 系 Windows X Server）
- 许可：GNU General Public License v3.0（VcXsrv 发行包自带 `LICENCE.txt`，随资源目录一同分发）
- 本地副本：`src-tauri/resources/xserver/`（`vcxsrv.exe`、运行库、`xkbdata/`、`fonts/`、`bitmaps/`、`protocol.txt` 等）
- 本地修改：无（二进制与数据文件原样分发）
- 随盘字体（均取自 VcXsrv 发行包、未修改）：
  - `fonts/misc`、`fonts/encodings`、`bitmaps/`：X.Org 核心字体与编码表（MIT/X11 许可）；
  - `fonts/TTF`：Luxi 字体（Bigelow & Holmes Inc.，X11 许可）与 Bitstream Vera 字体（Bitstream Vera 许可）。
- 说明：内置 X Server 用于 Remote-SSH 的 X11 通道桥接；补回 `fonts/` 是为了让远端 `xterm`/`xcalc` 等核心 X 客户端能加载 `fixed` 等字体（此前精简包缺字体导致 `xterm: cannot load font`）。

## HDL View

综合、设计分析和布局在本机运行。各组件的上游源码和许可如下。

- [Yosys](https://github.com/YosysHQ/yosys) 和 [YoWASP](https://github.com/YoWASP/yosys)。`ui/vendor/hdl/yosys/` 原样分发 `@yowasp/yosys` 0.71.1284 的 WebAssembly 构建，使用 [ISC 许可](licenses/yosys-ISC.txt)。
- 该构建的 SystemVerilog 前端包含 [sv-elab](https://github.com/povik/sv-elab)（[ISC](licenses/sv-elab-ISC.txt)）和 [Slang](https://github.com/MikePopoloski/slang)（[MIT](licenses/slang-MIT.txt)）。另附 [{fmt}](https://github.com/fmtlib/fmt) 的 [MIT 许可](licenses/fmt-MIT.txt)。原生 Slang 命令行工具由用户自行安装。
- [DigitalJS 0.14.2](https://github.com/tilk/digitaljs/tree/a77a6b3a916996e215e6c33c75ffe05dc6f55e3d)，Marek Materzok，[BSD-2-Clause](ui/vendor/hdl/digitaljs/LICENSE)。保留 [main.js 声明](ui/vendor/hdl/digitaljs/main.js.LICENSE.txt)和 [285.main.js 声明](ui/vendor/hdl/digitaljs/285.main.js.LICENSE.txt)。`main.js` 有本地 Worker 入口和布局路由改动，见[补丁](tools/patch-digitaljs.cjs)。同版本的 `821.main.js` 使用本地依赖路径和仿真桥接入口，不启动自动广播定时器，见[校验与适配脚本](tools/patch-digital-worker.cjs)。
- DigitalJS 内含 [elkjs 0.11.0](https://www.npmjs.com/package/elkjs/v/0.11.0)，采用 [EPL-2.0](licenses/elkjs-EPL.txt)。可从 [elkjs 源码仓库](https://github.com/kieler/elkjs) 和 [Eclipse Layout Kernel](https://github.com/eclipse-elk/elk) 获取源码。上游打包输入、补丁和复核步骤见 [HDL 构件说明](ui/vendor/hdl/README.md)。保留 ELK 的布局算法和布线实现。
- [yosys2digitaljs 0.10.3](https://github.com/tilk/yosys2digitaljs)，Marek Materzok，[BSD-2-Clause](ui/vendor/hdl/yosys2digitaljs.LICENSE.txt)。本地 ESM 包在转换前适配部分 Xilinx 原语，跳过工程内定义的模块。综合脚本由本工程提供。

## 原生问答传输

- [reqwest 0.13.5](https://docs.rs/reqwest/0.13.5/reqwest/) 采用 MIT 或 Apache-2.0 双许可。本工程按 [MIT 许可](licenses/reqwest-MIT.txt) 使用。桌面端使用流式 HTTP、JSON、系统代理和原生 TLS，版本记录在 [Cargo.lock](src-tauri/Cargo.lock)。

## 编辑器与离线识别

- CodeMirror 6 与语言支持包的版本、作者和许可见[编辑器依赖](ui/vendor/editor/LICENSES.txt)。DOMPurify 随附[许可原文](ui/vendor/editor/DOMPurify-LICENSE.txt)。
- 电路图英文 OCR 使用 Tesseract 核心及本机英文模型。保留 [Apache License 2.0](ui/vendor/ocr/LICENSE) 和 [图像处理与识别依赖声明](ui/vendor/ocr/THIRD-PARTY.txt)。

## ZiroEDA 与 KiCad 资源

- [ZiroEDA](https://github.com/ZiroEDA/ziro-designer) 和 KiCad 移植组件保留 [GPL 许可](licenses/ziroeda/LICENSE) 及[上游声明](licenses/ziroeda/NOTICE.md)。手册中 ECC83 示例来自 The KiCad Developers，随设计器发布的示例说明标注 GPL-3.0-or-later。
- KiCad Libraries Team 及贡献者提供的资源库保留 [CC BY-SA 4.0 及 KiCad 例外](licenses/ziroeda/kicad-libraries.md)。[官方说明](https://www.kicad.org/libraries/license/)和[工作版来源与本地构建](docs/engineering/EDA资源.md)。

## X11 会话授权

- [getrandom 0.4.3](https://docs.rs/crate/getrandom/0.4.3) 用于生成临时授权数据。本项目采用其 [MIT 许可](licenses/getrandom-MIT.txt)。
- [subtle 2.6.1](https://docs.rs/crate/subtle/2.6.1) 用于校验会话标记，随附 [BSD-3-Clause 许可](licenses/subtle-BSD-3-Clause.txt)。

## Live2D 离线外观与 Lumi

DigWriter 3.8.0 起的 Windows 安装版随附 [DigWriter-Avatars.dwpack](https://github.com/xydd945/TechWrite/releases/download/v3.7.0/DigWriter-Avatars.dwpack)。本次分发范围为 Tororo、Chitose、Izumi、Shizuku、Cleveland 五个角色、Lumi (New)、缩略图与配套运行库。此包的 SHA-256 为 `88dc7bb0130bd9b79b3733dbc440f210789556d1a0adcd125e4ddac0254754e2`。便携程序可单独加载同一资源包。

- Tororo、Chitose、Izumi、Shizuku 使用 [Live2D 官方样本数据](https://www.live2d.com/en/learn/sample/model-terms/)。This content uses sample data owned and copyrighted by Live2D Inc. 本内容按 Live2D Inc. 规定的条款使用其样本，由作者自主制作。
- Cleveland 来自《碧蓝航线》。Live2D 模型及配套的 `live2d.js`、`live2dcubismcore.min.js` 和 `live2dcubismframework.js` 整理自 [imuncle/live2d](https://github.com/imuncle/live2d)。参阅 [Live2D SDK 授权说明](https://www.live2d.com/en/sdk/license/)。
- Lumi (New) 的分层贴图与定位数据来自 PixTV 的 `Lumi_New_standalone.html`（`evolink-live2d/v1`），使用 DigWriter 本地绘制代码。

角色、模型数据和第三方运行库的权利归相应权利人。DigWriter 的代码许可不改变这些素材和运行库的授权范围。另行使用、修改或分发时，请核对各自适用的授权。其他个人模型不会随安装包分发。

用户自行导入其他 Cubism 2 模型时，导入器首次启用可能从 unpkg.com 获取 [live2d-widget 3.1.4](https://www.npmjs.com/package/live2d-widget/v/3.1.4) 的两个运行文件，按固定摘要校验后在隔离环境加载。参见 [L2Dwidget 上游项目](https://github.com/xiazeyu/live2d-widget.js)。使用已预载的角色不需此下载。

## 桌面 WebView

桌面 WebView 使用 Wry 0.57.3。Copyright (c) 2020-2023 Ngo Iok Ui & Tauri Programme within The Commons Conservancy。保留 [MIT 许可](licenses/wry-MIT.txt)。本地 Windows 适配限制了原生 IPC 和主框架初始化代码的注入范围。源码和修改说明见 `vendor/wry/PATCHES.md`。

## 终端宿主

桌面终端和远端服务使用 [portable-pty 0.9.0](https://github.com/wezterm/wezterm/tree/f8921727a11b9f8b073e8c24821d72fd41283500/pty)，Copyright (c) 2018 Wez Furlong。保留 [MIT 许可](licenses/portable-pty-MIT.txt)。`vendor/portable-pty/` 内的 Windows 实现调整了独立控制台的初始光标模式和结束返回值判断。源码出处、补丁范围和测试见该目录的 README。

### 本地波形索引

- [fst-reader 0.17.1](https://github.com/ekiwi/fst-reader) 采用 BSD-3-Clause。[base64 0.22.1](https://github.com/marshallpierce/rust-base64)、[lz4_flex 0.13.2](https://github.com/pseitz/lz4_flex)、[twox-hash 2.1.5](https://github.com/shepmaster/twox-hash)、[fs2 0.4.3](https://github.com/danburkert/fs2-rs) 与 [crc32fast 1.5.5](https://github.com/srijs/rust-crc32fast) 以 MIT 许可分发。参见[随附许可](licenses/wave-runtime.txt)。
- [Wellen 0.25.7](https://github.com/ekiwi/wellen) 用于独立性能和正确性对照，未链接到桌面产品。
- [RustFFT 6.4.1](https://github.com/ejmahler/RustFFT)、[num](https://github.com/rust-num) 各数值库、[primal-check](https://github.com/huonw/primal)、[strength_reduce](https://github.com/ejmahler/strength_reduce) 和 [transpose](https://github.com/ejmahler/transpose) 使用随包所附 [MIT 许可](licenses/wave-runtime.txt)。

### 设备接口

- 串口访问使用未修改的 [serialport 4.10.1](https://crates.io/crates/serialport/4.10.1)，按 MPL-2.0 分发。可下载与此版本对应的[完整源代码](https://crates.io/api/v1/crates/serialport/4.10.1/download)。MPL 覆盖部分保留其许可所赋予的全部权利。
- 接口枚举使用 [if-addrs 0.16.0](https://crates.io/crates/if-addrs/0.16.0)，Linux 串口适配使用 [nix 0.26.4](https://crates.io/crates/nix/0.26.4) 和 [scopeguard 1.2.0](https://crates.io/crates/scopeguard/1.2.0)，均选择 MIT 许可。详见[随附许可与版权声明](licenses/device-runtime.txt)。
- 内置网卡采集使用 [pcap-file 2.0.0](https://crates.io/crates/pcap-file/2.0.0) 写入 PCAPNG，使用 socket2 调用系统网络接口，随附 [MIT 许可与版权声明](licenses/pcap-runtime.txt)。不随包分发 Npcap、WinPcap、Wireshark dumpcap、tcpdump 或厂商驱动。已安装的外部工具可选用。
- Npcap 接口按 [官方 API](https://npcap.com/guide/npcap-devguide.html) 独立实现。默认构建不复制驱动源码，也不包含普通版安装程序。用户发起安装时复用本机缓存或直接从 Npcap 官网获取签名安装程序。[Npcap 许可](https://github.com/nmap/npcap/blob/master/LICENSE)适用于该组件。只有另外取得对应授权的构建方才可用 `DIGWRITER_NPCAP_OEM_INSTALLER` 指定已签名的 OEM 安装程序，并按[实际授权范围](https://npcap.com/oem/redist)使用或分发。

## 工程助手的可选技能与外部工具

下表列出的 MIT 技能以只读文本随工作台分发。应用保留版本、原文件路径与 SHA-256。只有用户选择后才加入当轮引用或本机技能库。原始 Markdown 放在 `ui/assets/engineering` 的独立 JSON 中，关联的教学文档放在同一文件的 links 字段。没有从这些仓库加载启动脚本、钩子或二进制程序。

| 项目及固定版本 | 随附内容 | 许可 |
|---|---|---|
| [Matt Pocock Skills](https://github.com/mattpocock/skills/tree/558baad362af1352fb24c7998d758ba15ed8d581) | tdd、diagnosing-bugs、code-review、domain-modeling 及相关 Markdown 附录 | [MIT](ui/assets/engineering/mattpocock-skills.LICENSE.txt) |
| [ECC](https://github.com/affaan-m/ECC/tree/e9d7b7fea1f123b175ae11730b3ddb9af27930d9) | verification-loop、coding-standards、unified-memory | [MIT](ui/assets/engineering/affaan-m-ECC.LICENSE.txt) |
| [Karpathy Skills](https://github.com/multica-ai/andrej-karpathy-skills/tree/2c606141936f1eeef17fa3043a72095b4765b9c2) | karpathy-guidelines | [MIT](licenses/engineering-skills-MIT.txt) |
| [Ponytail](https://github.com/DietrichGebert/ponytail/tree/c01848810e995f356b91dfcf5d1d24fa8c5dda67) | ponytail、ponytail-review | [MIT](ui/assets/engineering/DietrichGebert-ponytail.LICENSE.txt) |

DigWriter 通过公开接口使用独立安装的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)、[Graphify](https://github.com/Graphify-Labs/graphify)、[REA](https://github.com/morluto/rea)、[Orca](https://github.com/stablyai/orca) 和 [Claw Code](https://github.com/ultraworkers/claw-code)。外部程序、模型、平台服务和设备驱动各有其授权条件。

设计规范阅读器接受用户选择的 Markdown，兼容 [Awesome DESIGN.md](https://github.com/VoltAgent/awesome-design-md) 的目录结构。应用不再分发第三方设计文档或品牌资源。使用具体文件时请核对原文件的作者、来源和许可，例如 [getdesign.md 的文件许可](https://getdesign.md/license)。随包的 Atlas 设计规范为本项目原创示例。
