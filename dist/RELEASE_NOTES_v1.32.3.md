# TechWriter v1.32.3 发布说明（2026-12-09）· 划词表格位移 / 拉面板冻结 / 字号下拉 / 面板菜单同源

> 2026-12-09。4 项交互修复。**已构建（`tauri build --bundles nsis` exit 0）并已在 GitHub / Gitee 双平台发布**：体积/SHA256 见 §5，发布记录见 §6。所有数字来自本机 `Get-Item` / `Get-FileHash` 与平台回读，无估算。

## 1 主题与用户价值

| 用户场景 | 过去 | v1.32.3 |
| --- | --- | --- |
| 点击/划词正文 | 表格上下位移一段、松开又恢复 | 选择过程零布局切换，表格位置不动 |
| 超大文档拉面板 | 每帧重排整篇，明显卡顿 | 拖动期间冻结正文渲染，松手一次恢复 |
| 调字号 | 只有两个滑块 | 下拉框：字体样式 + 菜单栏/面板标题/整体界面/面板/寄存器字号 |
| 视图 → 面板 | 勾选与面板实际状态不一致 | 打开菜单时从 dock 实时重建，勾选永远同源 |

## 2 修复内容

- **划词/点击不再让表格位移**（`ui/js/app.js`、`ui/css/doc-theme.css`）：删除选择期 `content-visibility` 切换与 `body.doc-selecting`。切换会让占位高度↔真实高度互换，表格/图片在文档流里位移；`scrollTop` 补偿只能稳住视口、稳不住元素绝对位置。离屏降载（`content-visibility:auto` + `contain-intrinsic-size:auto`）保留。
- **超大文档拉面板降载**（`app.js`、`doc-theme.css`）：>12 万字符的文档在 `sf:sash-drag-start` 记当前高度为 `min-height` 并挂 `body.sash-freeze`（正文 `content-visibility:hidden`），拖动只重排空壳；`sf:sash-drag-end` 移除并一次收尾。小文档不触发（避免闪白）。
- **字号设置改下拉框**（`ui/index.html`、`ui/js/font-size.js`、`ui/css/app.css`）：全部 `<select>`；新增字体样式（系统默认/微软雅黑/思源黑体/宋体/等宽）、菜单栏字号、面板标题字号、整体界面字号；保留面板/寄存器字号。映射 `--ui-font-family` / `--ui-menubar-font-size` / `--panel-title-font-size` / `--ui-font-size`，localStorage 持久化。
- **面板菜单勾选同源**（`dock.js`、`menubar.js`）：`dock.js` 新增 `panelList()` / `isPanelOpen()` 与 `sf:panels-changed`，作为标题+显隐唯一事实源；`menubar.js` 打开「视图 → 面板」时从 `document` 找被搬到 body 的弹层并实时重建（自测中发现并修掉 `root.querySelector` 找不到弹层的回归）。

## 3 验证

- 新增 `tools/test-ui-panel-font.js` **7/7**；重写 `tools/test-selection-cv.js` **5/5**（含“点击/拖选不改变 body 类与滚动”行为断言）。
- Node 全量：`tools/run-static-regression.ps1` → **TOTAL=45 PASS=45 FAIL=0 TIMEOUT=0**。
- 真机（release 构建 + WebView2 CDP）：菜单关闭「图谱」后勾选消失、重开后恢复；菜单栏字号设为 17px 实测 `17px`；字体选等宽后 `--ui-font-family` 生效；`SF.appActions.selectionCv` 已不存在；小文档派发 `sf:sash-drag-start` 不触发冻结（阈值正确）。
- 版本三处：`Cargo.toml` = `tauri.conf.json` = `1.32.3`，`appVersionLabel` = `v1.32.3`。

## 4 兼容性、已知限制与遗留

- `selectionCv` 动作已删除；外部脚本若调用 `SF.appActions.selectionCv` 会得到 `undefined`（仓库内无调用方）。
- 选择期不再强制可见，极端长选区的选区高亮时机可能不如旧实现精确；查找/复制/标注不受影响。
- 冻结阈值 12 万字符；低于阈值仍实时重排。
- README 安装段已回填 v1.32.3；`site/` 下载页未动，数据移交 `dist/release-assets-1.32.3.json`。

## 5 产物（已构建，实测）

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.32.3_x64-setup.exe` | 43,659,240 B | `02C1A6F12B1BB93CFA60FEE52246D22545477259A14E26A88FC20586478AD449` |
| `TechWriter_1.32.3_x64-portable.zip` | 51,724,872 B | `36A99725B77E7BB46122F807E1ACEA82AE589A312846773AD3A3DC971DC3BA0C` |
| `SHA256SUMS-v1.32.3.txt` | 284 B | `D2A07F5440D84B9A9E44ADA5D5BF627E80965AEA797DC49B8DF1299BC8036B1A` |
| `tech-writer.exe`（便携包内） | 36,902,912 B | `EE03EE815608971E39B43CBDCEBDEFF0824D805CB6788C21FBC383AF16F853E2` |

打包口径：setup 取 `src-tauri\target\release\bundle\nsis\TechWriter_1.32.3_x64-setup.exe`；便携包 = `tech-writer.exe` + `README.md` + `ai-tools` / `billion-context` / `techwriter-server` / `xserver` 四个资源目录；`SHA256SUMS-v1.32.3.txt` 三行、大写哈希 + 两个空格 + 文件名，已回算校验一致。

## 6 发布记录（2026-12-09，双平台已发布）

- **提交与 tag**：feat 提交 `620cd56` → 轻量 tag `v1.32.3`；文档回填提交 `461e18b`（本报告回填为后续 docs 提交）。Gitee（origin）与 GitHub 均已推送 `main` 与 tag。
- **GitHub 已发布**：<https://github.com/xydd945/TechWrite/releases/tag/v1.32.3>；3 个资产 `state=uploaded`，`size` / `digest` 与本机一致（setup 43,659,240 B / `02c1a6f1…`、portable 51,724,872 B / `36a99725…`、sums 284 B / `d2a07f54…`）。
- **Gitee 已发布**：Release id **1426507** → <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.32.3>；附件：安装版 4058153、便携包 4058157、校验文件 4058158，上传均 HTTP 201，`size` 与本地一致，该 Release 合计 95,384,396 B（91.0 MiB）。
- **Gitee 配额轮转**：按既有做法删除最老三版便携包 `TechWriter_1.31.1_x64-portable.zip`（42,619,584 B）、`1.31.2`（42,619,255 B）、`1.31.3`（42,621,315 B），均 HTTP 204，合计释放 127,860,154 B；三版安装版与 SHA256SUMS 保留，便携包仍可从 GitHub 下载。
- **双平台 6 条直链**：setup / portable / sums 在 GitHub 与 Gitee 均 HTTP 200，`Content-Length` 与本地逐字节一致（43,659,240 / 51,724,872 / 284 B）。`references/verify-links.mjs` 按 `SHA256SUMS-<ver>.txt` 拼名，实际资产名带 `v`，该一条由等价 HEAD 校验 200/284 B。

## 7 版本口径与写作用域

- 版本三处一致（见 §3）；`Cargo.lock` 随构建刷新为 1.32.3。
- 写作用域：`ui/**`、`tools/test-*.js`、`src-tauri` 版本号、`CHANGELOG.md`、`README.md`、本报告与 `dist/` 发布物；`site/**` 未动。
