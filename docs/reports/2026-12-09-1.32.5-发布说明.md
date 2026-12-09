# TechWriter v1.32.5 发布说明（2026-12-09）· 云桌面 X Server 复用 + 主题/间隔/统一设置 + 输入隔离

> 2026-12-09。v1.32.3 之后的累计修复。**已构建（`tauri build --bundles nsis` exit 0）并已在 GitHub / Gitee 双平台发布**：体积/SHA256 见 §5，发布记录见 §6。所有数字来自本机 `Get-Item` / `Get-FileHash` 与平台回读。

## 1 主题与用户价值

| 用户场景 | 过去 | v1.32.5 |
| --- | --- | --- |
| 公司云桌面（MobaXterm 能用） | 随盘 VcXsrv 被策略拦截，应用起不来 X | 探测到 MobaXterm/X410 等外部 X Server 且无需认证时直接复用，GUI 可开 |
| 终端里按 Esc/组合键 | 会关计算器、退最大化面板 | 新增输入上下文守卫：终端按键不触发全局快捷键 |
| 暗色/赭色主题 | 背景过黑/过暗，阴影不可见 | 背景提亮一档；面板/浮窗阴影加 1px 描边 + 双层投影；赭色补暖色描边 |
| 停靠面板 | 四角只圆下两角、间隔固定 12px | 四角同心 12px；面板间隔可配，默认 6px（历史 12px 减半） |
| 设置 | 字号滑块、多个 localStorage 键 | 全部下拉；统一 JSON（`sf-desk-settings`），旧键自动迁移 |
| X Server 状态 | 只在终端面板 tooltip 里 | 标题栏常显 `X11 已开/未运行` 胶囊，点击启停，5s 探测 |

## 2 逐项修复

- **云桌面复用外部 X Server**（`src-tauri/src/xserver.rs`）：`find_adoptable` 改为 X11 setup 握手识别；非 VcXsrv 且回 1（无需认证）即复用，停止时**不 kill**；内置 VcXsrv 全部失败后再扫一遍端口复用；`TECHWRITER_XSERVER_ADOPT=0` 可关闭。
- **终端输入隔离**（`ui/js/input-context.js` + 17 处全局键盘入口）：xterm keydown 冒泡不再触发计算器 Esc 关闭、dock 最大化退出、全局快捷键；终端专属 Ctrl+` / Ctrl+Shift+` 仍由 terminal.js 处理。
- **面板圆角**（`ui/css/app.css`）：内容层 `.dv-render-overlay > .dock-pane` 补下两角；编辑区隐藏标签栏时补上两角（`.dock-host-editor`），四角与 12px 卡片同心。
- **面板间隔可配**：叶视图 `padding: var(--dock-gap,3px)`，默认 3px（相邻 6px = 历史 12px 的一半）；设置下拉 0–12px 即时生效。
- **统一 JSON 设置**（`ui/js/settings-store.js`）：面板/寄存器字号、字体族、菜单栏/面板标题/整体界面字号、面板间隔统一存 `sf-desk-settings`；旧 `sf-desk-*` 键首次加载迁移，缺省值落盘。
- **主题重调**：暗色提亮（bg `#141a22` / paper `#202832` / sidebar `#181f27` / dock 底板 `#0f141b` / line `#3d4856`）；赭色提亮（bg `#e8dac2` / paper `#fbf4e4`）；暗色加冷白描边、暖色加暖色描边 + 双层投影；修掉知识图谱画布写死浅色底。
- **X11 状态胶囊**：标题栏 `#x11-indicator`，绿/红点 + 文字，title 带 DISPLAY/端口/复用类型，点击启停，5s 轮询。

## 3 验证

- Node 全量：`tools/run-static-regression.ps1` → **TOTAL=46 PASS=46 FAIL=0 TIMEOUT=0**。
- `tools/test-ui-panel-font.js` **9/9**（含 JSON 单键、默认 3px、`--dock-gap` 同步）；`tools/test-dock-cards.js` **12/12**（间隔走变量）；`tools/test-selection-cv.js` 5/5；`tools/test-input-context.js` 4/4。
- Rust：`cargo test --bin tech-writer` **116 passed / 0 failed / 7 ignored**；`xserver` 单测 **7/7**（含 auth=0 识别）。
- 真机 CDP：暗色 `bg=#141a22` / `paper=#202832` / `--dock-gap=3px`；`sf-desk-settings` 为单 JSON；X11 胶囊「X11 已开」；模拟外部 X Server 占 6000 时日志实测“复用外部 X Server”。

## 4 兼容性与已知限制

- 复用外部 X Server 要求其对 X11 setup 回 1（无需认证）；要求 cookie 的服务器会跳过，需把 MobaXterm X Server 设为 `-ac`。
- 外部 X Server 不归本应用所有，停止/退出不会结束它。
- 面板间隔默认 6px（相邻），历史布局持久化不受影响；圆角仍固定 12px。
- `site/` 下载页未动，数据移交 `dist/release-assets-1.32.5.json`。

## 5 产物（已构建，实测）

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.32.5_x64-setup.exe` | 43,665,032 B | `DC317EBCE29BF12B5BF2E6795DA397EC8FD921033FD7ABE27CA47A5E6894157D` |
| `TechWriter_1.32.5_x64-portable.zip` | 51,728,496 B | `B59E55AE66C18664F9A830887B7B56E7EC9873EE24EEB12D04F12B65E93C1595` |
| `SHA256SUMS-v1.32.5.txt` | 284 B | `466B854091F90B3EEA09C46F634021089B5D1C6E56B6CA9CD587C0B38DABEF20` |
| `tech-writer.exe`（便携包内） | 36,907,520 B | `04B960BD8AC7D381EA7C0AA001E93B08763A965CE716ED857ACE722F45C5C511` |

打包口径与 1.32.3 一致：setup 取 `src-tauri\target\release\bundle\nsis\TechWriter_1.32.5_x64-setup.exe`；便携包 = `tech-writer.exe` + `README.md` + `ai-tools` / `billion-context` / `techwriter-server` / `xserver`；`SHA256SUMS-v1.32.5.txt` 三行、大写哈希 + 两个空格 + 文件名。

## 6 发布记录（2026-12-09）

- **提交与 tag**：feat 提交 `429298b` + 文档回填 `d9819db`；轻量 tag `v1.32.5` 打在 feat 提交（429298b）。Gitee（origin）与 GitHub 均已推送 `main` 与 tag。
- **GitHub 已发布**：<https://github.com/xydd945/TechWrite/releases/tag/v1.32.5>；3 个资产 `state=uploaded`，`size` / `digest` 与本机一致（setup 43,665,032 B / `dc317ebc…`、portable 51,728,496 B / `b59e55ae…`、sums 284 B / `466b8540…`）。
- **Gitee 已发布**：Release id **1427316** → <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.32.5>；附件：安装版 4060603、便携包 4060605、校验文件 4060606，上传均 HTTP 201，`size` 与本地一致，该 Release 合计 95,393,812 B（91.0 MiB）。
- **Gitee 配额轮转**：删除最老三版便携包 `TechWriter_1.32.0_x64-portable.zip`（42,626,187 B）、`1.32.1`（51,726,039 B）、`1.32.2`（51,725,197 B），均 HTTP 204，合计释放 146,077,423 B；三版安装版与 SHA256SUMS 保留，便携包仍可从 GitHub 下载。
- **双平台 6 条直链均 HTTP 200**，`Content-Length` 与本地一致（43,665,032 / 51,728,496 / 284 B）；`verify-links.mjs` 的 sums 文件名按 `SHA256SUMS-<ver>` 拼接，实际资产带 `v`，该条由等价 HEAD 校验 200/284 B。

## 7 版本口径与写作用域

- 版本三处：`Cargo.toml` = `tauri.conf.json` = 1.32.5，`appVersionLabel` = `v1.32.5`；`Cargo.lock` 随构建刷新。
- 写作用域：`src-tauri/src/xserver.rs`、`ui/**`、`tools/test-*.js`、`CHANGELOG.md`、`README.md`、本报告与 `dist/` 发布物；`site/**` 未动。
