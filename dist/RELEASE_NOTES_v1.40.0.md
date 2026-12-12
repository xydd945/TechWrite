# TechWriter v1.40.0 发布说明

- 版本：**v1.40.0**
- 日期：2026-12-12
- 主题：**HDL View —— 本机综合，本机电路图，本机波形**
- 状态：**已构建**（体积与 SHA256 为本次实测；发布记录待创建后回填）

## 1 主题与价值

写 Verilog 最贵的一步是「等反馈」：要么开一个在线编译器把代码贴上去，要么本地装一整套工具链。
v1.40.0 把这条链搬进面板本身——**Yosys 编译成 WebAssembly 在本机跑综合，DigitalJS 把网表画成可点开的电路图，
面板自己推时钟把顶层端口画成波形**。断网可用，运行期零网络请求，源码不出本机。

同时，这一版把「看图」当成正事：电路图和波形都能放大、平移、框选，能按当前视图一键复制成透明背景的 PNG，
直接粘进文档或 review。

## 2 逐项功能与修复

### 2.1 新增

- **HDL View 面板**（工具组，可浮动）：三个标签「Verilog 代码」「电路图」「波形图」共用同一份源码，改一句就重画一次。
- **本机综合**：`@yowasp/yosys` 的 wasm 跑在 module worker 里（`ui/js/hdl-synth.worker.js`），
  配方 `read_verilog → … → techmap → write_json` 单独落在 `ui/js/hdl-synth.script.js`，Node 侧真管道测试引同一份。
- **默认点了才跑**：「综合并仿真」成功后自动开跑并切到电路图；想要边写边综合在 ⚙ 勾「自动综合」（防抖 900 ms，
  面板不可见时不综合）。`Ctrl+Enter` 强制重综合，`Tab` 插两空格，源码与选中示例存 localStorage。
- **波形图**：顶层输入/输出按拍采样画阶梯线，每个时钟沿一行，总线按位分道（最多 16 道）；点数 20–600、节拍 20–2000 ms。
- **波形横向看**：滚轮以光标为锚点缩放、拖框把选中那几拍横向铺满、双击回全览、`Shift+滚轮` 平移；
  缩放只改视窗，已记录的采样一条不丢。
- **一键取图**：波形「复制波形」、电路图「复制图片」，都按当前视图导出 PNG 进剪贴板，**透明背景**，波形 2 倍像素。
- 四个中文示例：分频计数、四选一多路器、三段式状态机、八位加法器。
- `panelContext()`：面板可见时把当前 RTL 交给 AI 助手，可以直接问「这段为什么综合出 8 个触发器」。

### 2.2 变更

- 上一版的 8bitworkshop / UseOTools / DigitalJS Online 三个 iframe 内嵌整体撤掉，`外部工具 ▾` 菜单一并撤掉；
  面板里不再有任何 `<iframe>`，也不再有任何指向外部站点的入口（回归用例钉着这一条）。
- 面板叫 **HDL View**（停靠标签、菜单、助手上下文同名），工具组仍是 17 个面板。
- 新增本机依赖 `ui/vendor/hdl/`（86 MB）：`@yowasp/yosys` 0.71.1284（ISC）、`digitaljs` 0.14.2（BSD-2）、
  `yosys2digitaljs` 0.10.3（BSD-2）；许可证见 `licenses/yosys-ISC.txt`、`ui/vendor/hdl/digitaljs/LICENSE`，
  声明见 `THIRD_PARTY_NOTICES.md`。

### 2.3 修复（逐条都有实测复现）

- **波形读不到数**：DigitalJS 的 `Output` / `BusGroup` 只是壳，电平只写进实打实的门和触发器；改成顺着连线回溯到
  驱动源逐位拼回，并核对位宽（`BusSlice` 的驱动源是整条总线，按 1 位读只会拿到最低位）。
- **计数器不数**：`Dff` 的 `srst` 是同步复位，只拉电平不给沿永远清不掉；复位改成「按住 → 连打两拍 → 松开 → 再打一拍」。
- **引擎推进空转**：队列为空时 `updateGates()` 只推 `tick`，查队列改成 `while (hasPendingEvents) updateGatesNext()`。
- **滚轮缩放是死的**：`circuit.get('zoomLevel')` 不存在（`Circuit` 没有 `get`／`set`，档位在 `circuit.model` 上），
  抛在监听器里被吞。按实测 joint 语义重写：`paper.scale(sx, sy)` 是设绝对值，`paper.translate(x, y)` 就是视口矩阵 `e/f`，
  以光标为锚点解 `T' = C − (C − T)·(s'/s)`。
- **「适应窗口」抢缩放**：`ResizeObserver` 只在宿主尺寸真的变了才 fit，且滚过轮 800 ms 内一律不 fit。
- **仿真一跑图就移不动**：digitaljs 在 `render:done` 上挂 `paper.fitToContent(...)`，仿真每 10 ms 有信号文本在变，
  等于每一拍重 fit 一遍；置成空操作，自己的「适应窗口」照旧走 `paper.transformToFitContent`。
- **任何东西一变视图就跳回**：`render:done` 上还挂着别的写视图调用；改成「记住你看到的那一份视图」——
  平移/滚轮/适应窗口后钉住 `scale + translate`，每次重绘原样写回，写之前先比对避免自咬。
- **平移会跳回原处**：在器件／连线上松手时 joint 会 `stopPropagation`，`document` 收不到 `mouseup`；
  改成捕捉阶段收尾（另加 `blur`），并且**从哪按都能拖**，拖图期间关掉文字选中。
- **框选层被重绘吃掉**：`renderWave()` 清空宿主时连框选层一起删了；重绘末尾统一补 `paintWaveSel()`。
- **「波形已满」吞掉视窗信息**：提示行改为先算文案，再由 `waveZoomed()` 统一追加「视窗 a–b（双击回全览）」。

## 3 验证

| 门 | 命令 | 结果 |
|---|---|---|
| HDL 面板回归 | `node tools/test-hdl-panel.js` | **35 通过 0 失败** |
| 综合真管道 | `node tools/test-hdl-pipeline.js` | **8 通过 0 失败** |
| 面板上下文菜单 | `node tools/test-panel-context-menus.js` | **13 通过 0 失败** |
| 语法 | `node --check ui/js/hdl.js` | 通过 |
| 变异 | `.tmp-build/mutate.py` | 4 个真变异被 KILLED（去 `preventDefault`、锚点错成左端、漏补框选层、导出加白底）；1 个等价变异 SURVIVED（`clamp` 内部本就排序） |

真机（debug 版 + WebView2 + CDP 探针，非 jsdom）：

- `blinker` 综合：**14 元件 · 28 连线 · 4568 ms**（首次数 wasm 编译，之后约 1.4 s）
- 电路图滚轮：`{0,29} → {3.24,26.44}`，每拍 **21.6 px → 27 px**；框选 30%→55% 后 `{8.28,14.88}`，每拍 **94.9 px**
- 导出：波形 SVG 714×142 → PNG **26,293 B**；电路图 714×309 → PNG **88,968 B**（空白图约 1 KB）
- 波形截图实测：提示行「30 / 120 点 · 顶层 3 个端口 · 视窗 6–16（双击回全览）」

## 4 兼容、限制与遗留

- 需要 WebView2（Windows 10/11 通常内置），安装包因 Yosys wasm 增加约 86 MB。
- 首次综合有一次 71 MB wasm 编译开销（约 1.4 s），之后同一会话复用。
- 电路图是门／寄存器级（`abc` 那步刻意不加）；未接 testbench 激励，`$display` 输出本轮没接。
- 波形导出为 2 倍像素 PNG（剪贴板通道只吃位图）；要矢量图请用面板里的 SVG。
- 已知既有失败（与本版无关）：`tools/test-dock-dom.js` 13 条失败，原因是测试里写死「15 个面板」而实际 17 个。

## 5 产物

| 资产 | 体积 | SHA256 |
|---|---|---|
| `TechWriter_1.40.0_x64-setup.exe` | 97,282,247 B | `72a06731b6b24e6af90e70cc7ed1b09016c7b3255169a10191859ebc31062f33` |
| `TechWriter_1.40.0_x64-portable.zip` | 78,103,838 B | `62e2ba1f8a171b8c4c4264900d655534d63a5d12a595c091b1fc1f676a5d6b9b` |
| `tech-writer.exe`（便携包内） | 88,435,200 B | `d02c08319ac821c93e743d266056d58f0978dacee3100b7d7dd219cb81d206e0` |
| `SHA256SUMS-v1.40.0.txt` | 281 B | — |

构建命令：`npx --yes @tauri-apps/cli@2 build --bundles nsis`（内含 `cargo build --release`，6m00s 完成）；
便携包按 v1.39.1 起的口径只装 `tech-writer.exe`（单文件，解压即用）。

## 6 发布记录

- **GitHub Release**：<https://github.com/xydd945/TechWrite/releases/tag/v1.40.0>（tag `v1.40.0` → `9399480`）
- **Gitee Release**：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.40.0>（release id `1443201`）
- 资产（两端同一组，字节数一致）：
  - `TechWriter_1.40.0_x64-setup.exe` 97,282,247 B · `sha256:72a06731b6b24e6af90e70cc7ed1b09016c7b3255169a10191859ebc31062f33`
  - `TechWriter_1.40.0_x64-portable.zip` 78,103,838 B · `sha256:62e2ba1f8a171b8c4c4264900d655534d63a5d12a595c091b1fc1f676a5d6b9b`
  - `SHA256SUMS-v1.40.0.txt` 281 B · `sha256:05c023425860089a665b80e1d8074e619ece23baeec57c26a9dc5db849155bde`
- 校验方式与结果：
  - **Gitee 直链 3/3 HTTP 200**，`Content-Length` 与本地逐字节一致（97,282,247 / 78,103,838 / 281）。
  - **GitHub**：本机 `github.com:443` 被污染（与 runbook 记载一致，SSH 22 才通），直链 HEAD 发不出去；
    改用 API 校验——3 个资产 `state=uploaded`，`size` 与本地一致，`digest` 与本地 SHA256 逐字一致
    （`72a0673…` / `62e2ba1…` / `05c0234…`），证明落库字节与本地产物相同。
  - 配额：Gitee 本轮未触发 400（此前 2026-12-11 已清空历史 release，附件总量 167.3 MiB < 1 GB），无需轮转。
- 推送：Gitee `main`/`v1.40.0` 与 GitHub `main`/`v1.40.0` 均指向 `9399480`。

## 7 版本口径与写作用域自检

- `src-tauri/Cargo.toml` = `1.40.0`；`src-tauri/tauri.conf.json` = `1.40.0`；`ui/js/app.js` `appVersionLabel` = `v1.40.0`；`Cargo.lock` 由构建刷新。
- CHANGELOG 顶部 `## v1.40.0 · 2026-12-12`，含「新增/变更/修复/验证/已知限制/版本与产物」六节。
- 本轮写作用域：`ui/js/hdl.js`、`ui/js/hdl-synth.worker.js`、`ui/js/hdl-synth.script.js`、`ui/vendor/hdl/**`、
  `ui/index.html`、`ui/css/app.css`、`ui/js/dock.js`、`ui/js/app.js`（版本标签）、`tools/test-hdl-panel.js`、
  `tools/test-hdl-pipeline.js`、`tools/build-ziroeda.sh`、`licenses/yosys-ISC.txt`、`THIRD_PARTY_NOTICES.md`、
  `CHANGELOG.md`、`README.md`、本文件。`site/` 未动。
