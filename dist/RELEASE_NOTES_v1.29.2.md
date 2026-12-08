# TechWriter v1.29.2 发布说明（2026-12-08）· 停靠面板：12px 间隔 + 12px 圆角 + 底板配色

> 2026-12-08。**补丁版本**（基线 v1.29.1）：停靠面板的间隔、圆角与底板配色。无新增功能、无依赖变更、无持久化 schema 变更。体积与 SHA256 全部由本机 `Get-Item` / `Get-FileHash` 实测回填，非估算。

## 1 版本与类型

| 项 | 值 |
| --- | --- |
| 版本 | **v1.29.2**（补丁，基线 v1.29.1） |
| 类型 | **UI 视觉修复**（停靠布局），只改 `ui/css/app.css` 与测试/文档 |
| 版本号落点 | `src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`ui/js/app.js:1563` 的 `appVersionLabel`、`CHANGELOG.md` 顶部、本说明；`src-tauri/Cargo.lock` 由构建刷新为 1.29.2 |
| `ui/index.html` | 不改：`#app-version` / `#help-version` 静态值按用户 2026-12-08 要求继续保留 `v1.26.0`，运行时由 `loadAppVersion()` 覆盖 |
| 改动文件 | `ui/css/app.css`（+9 行）、`CHANGELOG.md`、`tools/test-dock-cards.js`（新增）、三处版本号 |

## 2 变更明细

### 2.1 用户口径的三轮收敛

1. 第一轮：停靠面板要「间隔 + 圆角」→ 实现了 12px 间隔（叶视图 6px 内边距）+ 12px 圆角 + 1px 卡片描边；
2. 第二轮：「去掉中缝」被理解为取消间隔 → 撤掉内边距（错解，已回滚）；
3. 最终口径：**保留 12px 间隔，去掉间隔里的线**，并**让间隔与面板区分颜色（背景板）**。本版按最终口径实现。

### 2.2 实现（`ui/css/app.css:2134-2144`）

```css
/* 间隔：叶视图 6px 内边距 → 相邻面板 12px；外框尺寸不变，sash 仍落在间隔正中 */
.dock-root .dv-view:has(>.dv-groupview:not(.dv-groupview-floating)){padding:6px}
/* 底板色：比面板深一档，各主题单独给值，未列主题回落 --bg */
.dock-root{--dock-board:var(--bg)}
[data-theme="light"] .dock-root{--dock-board:#ececec}
[data-theme="paper"] .dock-root{--dock-board:#e2dbcb}
[data-theme="sepia"] .dock-root{--dock-board:#e6d4b8}
[data-theme="reading"] .dock-root{--dock-board:#e6dcc6}
[data-theme="dark"] .dock-root{--dock-board:#0a0c0e}
.dock-root .dv-dockview{background:var(--dock-board)}
/* 间隔里不画线：vendor 的分隔线画在「非首个子视图」的 ::before 上（叶视图与容器视图都有） */
.dock-root .dv-view::before{display:none}
/* 卡片：不描边，只留 12px 圆角（与浮窗同一套语言） */
.dock-root .dv-view>.dv-groupview:not(.dv-groupview-floating){box-sizing:border-box;
  border:0;border-radius:12px;overflow:hidden}
```

### 2.3 为什么之前「间隔里还有一条线」

vendor dockview 把 1px 分隔线画在 `.dv-split-view-container.dv-separator-border .dv-view:not(:first-child)::before` 上，而 `.dv-view` 有两类：叶视图（内含 `.dv-groupview`）与**外层容器视图**（左右分栏那一层）。只隐藏叶视图的分隔线时，容器视图仍会在间隔正中画一条竖线（真机实测：CSS x=320 处为 `#d9d9d9`）。本版对全部 `.dv-view` 隐藏 `::before`，像素复测该线消失。

## 3 验证

| 项 | 命令 / 方法 | 结果 |
| --- | --- | --- |
| 新增验收 | `node tools/test-dock-cards.js` | **12 PASS / 0 FAIL**（C1–C7 静态 + D1–D5 jsdom 计算样式） |
| 全量静态回归 | `tools/run-static-regression.ps1` | **TOTAL=34 PASS=34 FAIL=0 TIMEOUT=0** |
| 真机（WebView2 实际启动，1440×835 @1.5 DPI） | CDP `getComputedStyle` | 底板 `rgb(236,236,236)`、面板 `rgb(255,255,255)`、叶视图 `padding=6px`、卡片 `border-radius=12px`、`border=0px none` |
| 间隔实际宽度 | CDP `getBoundingClientRect` | 视图 320 / 卡片 308 → **间隔 12px**；sash 4px 落在间隔正中 |
| 像素复核 | 截图逐像素采样 | 间隔带 `rgb(236,236,236)`，**无任何 1px 分隔线**；面板 `rgb(255,255,255)` |
| 拉伸不产生滚动条 | 窗口 1440/1400/1200/1024/940 五档 + sash 拖动后量测 6 个面板 | `scrollWidth/scrollHeight` 均等于 `client` 值（**0 溢出、0 新增滚动条**）；编辑区自身滚动条保持不变 |

## 4 未验 / 限制

- 真机目视（多主题下底板色对比、暗色主观效果）本轮由本机 WebView2 实际运行截图为证，未做独立 QA 复核；如暗色底板 `#0a0c0e` 与面板 `#141414` 对比不足，改 `--dock-board` 一行即可。
- `RENDER-SCROLL-2026-12-07` 回归项**仍 OPEN**：须在 2026-12-14 前完成补验，逾期 1.30 不得发版且该回归不得关闭（沿用 1.29.1 口径）。

## 5 构建与产物

- 构建源：提交 `feat(ui): 停靠面板 12px 间隔/圆角/底板配色`（本说明同批提交）。
- `cargo build --release --manifest-path src-tauri/Cargo.toml` **exit 0**（`Compiling tech-writer v1.29.2`，Finished release，2m 21s）。
- `npx --yes @tauri-apps/cli@2 build --bundles nsis` **exit 0**（Finished 3m 02s + `Running makensis`，`Finished 1 bundle`）。
- 便携版：exe + README + `billion-context` / `ai-tools` / `techwriter-server`，`Compress-Archive` 打包。

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.29.2_x64-setup.exe` | 28,333,736 B（27.02 MiB） | `9867F45C963013C8C6D93E08F0D767C3AFB8C73B89280C10A032BE3CCEC95A65` |
| `TechWriter_1.29.2_x64-portable.zip` | 31,050,544 B（29.61 MiB） | `B23741498257A3F27D4D0B0B552E53E0AC6D7C2EC055234454AC1B32F9098232` |
| `tech-writer.exe`（tauri 打完 NSIS 后） | 36,761,600 B | `31710A95A41046E5320C7C57EBC7A7524BDD3B47666EEDC5DF3A0DC3F116A7FA` |
| `SHA256SUMS-v1.29.2.txt` | 284 B | `E685F312150A3227C20BED9A31FE6DEBE673E48D4739DF7D2B50423F847EA648` |

复现命令（仓库根目录，PowerShell）：

```powershell
$root = (Get-Location).Path
$env:RUSTUP_HOME = "$root\.toolchain\rustup"; $env:CARGO_HOME = "$root\.toolchain\cargo"
$env:Path = "$env:CARGO_HOME\bin;$env:Path"; $env:TEMP = "$root\.tmp-build"; $env:TMP = $env:TEMP
cargo build --release --manifest-path src-tauri/Cargo.toml
npx --yes @tauri-apps/cli@2 build --bundles nsis
Compress-Archive -Path src-tauri/target/release/tech-writer.exe, README.md, src-tauri/resources/billion-context, src-tauri/resources/ai-tools, src-tauri/resources/techwriter-server -DestinationPath dist/TechWriter_1.29.2_x64-portable.zip -Force
Get-FileHash -Algorithm SHA256 dist/TechWriter_1.29.2_x64-setup.exe, dist/TechWriter_1.29.2_x64-portable.zip, src-tauri/target/release/tech-writer.exe
```

## 6 发布记录

- **GitHub**：`v1.29.2` 已发布（<https://github.com/xydd945/TechWrite/releases/tag/v1.29.2>），3 个资产上传成功；`gh release view` 回读 `SHA256SUMS-v1.29.2.txt` 284 B / `TechWriter_1.29.2_x64-portable.zip` 31,050,544 B / `TechWriter_1.29.2_x64-setup.exe` 28,333,736 B，与本机一致。
- **Gitee**：Release id **1422349**（tag `v1.29.2`，<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.29.2>），3 个附件上传成功（id 4042548 / 4042550 / 4042551，size 28,333,736 / 31,050,544 / 284 B，与本地一致）。
- **双平台直链**：GitHub 3 条 + Gitee 3 条，`curl -I -L` 全部 **HTTP 200**。
- 推送：`main` 与 `v1.29.2` 已同时推送 GitHub（`c5b5088..f8a6cf8`）与 Gitee（同范围）。

## 7 后续项

1. 暗色主题下底板与面板对比若不足，调 `--dock-board` 的 dark 值（当前 `#0a0c0e`）。
2. 间隔/圆角若需调整：间隔 = 2 × `ui/css/app.css:2134` 的 `padding`；圆角在 `:2143`。
3. `RENDER-SCROLL-2026-12-07` 补验（2026-12-14 前）。
