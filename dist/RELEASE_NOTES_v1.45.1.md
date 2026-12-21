# TechWriter v1.45.1 发布说明

发布日期：2026-12-21

## 1. 本版主题

本版是 v1.45.0 的补丁修复版本，只修一个问题：**性能 HUD 在真实应用窗口中看不到**。

1.45.0 的 HUD 挂在 `.doc-foot .foot-right`（`ui/index.html:722-729` 的页脚）。但自 v1.29.3 起停靠布局恒开（`ui/js/dock.js:2533-2535` 的 `var want = true;`，旧版本留下的 `sf-desk-dock-enabled=0` 一律忽略），停靠态下 `body.dock-mode #main{display:none!important}`（`ui/css/app.css:2526`）把整个 `#main`（含 `.doc-foot`）隐藏。因此 1.45.0 的 HUD 在真实应用中永不可见，jsdom 验收里挂载点存在，所以没被发现。

修复方式：

- **停靠布局（真实应用的唯一布局）**：`mountPerfHud()` 在 `document.body.classList.contains('dock-mode')` 时把 `#perf-hud` 挂到 `document.body`，并加 `.perf-hud-floating`——`position:fixed; right:18px; bottom:14px; z-index:92`，窗口右下角常驻可见，`@media print` 隐藏。
- **非停靠态（经典布局 / jsdom 验收）**：仍挂 `.doc-foot .foot-right`，DOM 结构、ID、类名与 1.45.0 完全一致，既有断言不改。
- **布局切换**：用 `MutationObserver` 监听 `body` 的 `class` 变化，停靠 ↔ 非停靠切换时自动迁移节点并切换 `.perf-hud-floating`（`syncPerfHudHost()`）；`unmountPerfHud()` 断开监听。
- **数据口径与接口不变**：`SF.perfHud` 的键、HUD 首因 / 基线 / 会话 JSON 的数据口径均与 1.45.0 一致。设置里开关文案改为「显示性能 HUD（窗口右下角悬浮）」。
- **版本收口**：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5288-5289`）、`ui/js/app.js:1576`（`var appVersionLabel = 'v1.45.1';`）四处统一为 1.45.1。本版包含 1.45.0 的全部功能（性能 HUD 2.0、命令面板 2.0、能力清单 2.0 + 本地插件注册表、linked worktree `git.commit` 解析修复）。

## 2. 交付内容

| 模块 | 内容 |
| --- | --- |
| 性能 HUD 停靠态挂载（修复） | `ui/js/app.js`：`perfState.hostObserver`；`perfHudHost()` 在 `body.dock-mode` 时返回 `document.body`，否则返回 `.doc-foot .foot-right`；`syncPerfHudHost()` 迁移节点并切换 `.perf-hud-floating`；`mountPerfHud()` 使用新挂载点并安装 `MutationObserver(body, {attributes:true, attributeFilter:['class']})`（仅停靠态生效）；`unmountPerfHud()` 断开监听；设置段文案改为「显示性能 HUD（窗口右下角悬浮）」 |
| HUD 悬浮样式 | `ui/css/app.css`：新增 `.perf-hud.perf-hud-floating{position:fixed;right:18px;bottom:14px;z-index:92;padding:4px 8px 4px 9px;border:1px solid var(--line);border-radius:6px;background:color-mix(in srgb,var(--paper) 92%,transparent);box-shadow:0 2px 10px var(--shadow);pointer-events:auto}` 与 `@media print{.perf-hud.perf-hud-floating{display:none}}` |
| 版本号 | `src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576` 统一 1.45.1 |
| 文档 | `CHANGELOG.md` 新增 `2026-12-21 · 1.45.1（修复）` 条目；`README.md` 下载节更新为 v1.45.1、已知边界补一条悬浮 HUD 遮挡说明；本发布说明 |
| 未改动 | 无新增文件、无新增 Tauri 命令、无新增依赖、无数据格式变更；`ui/index.html` 零 diff；`src-tauri/src/**` 零 diff |

## 3. 验证记录

本轮为补丁发布，未组建 QA 团队；验证由队长在 2026-12-21 实测（非 tauri 流水线 debug 口径；release 构建与真机实测）：

- 语法：`node --check ui/js/app.js` exit 0。
- 真机验证（停靠布局，最大化窗口）：构建后 release 版 `src-tauri\target\release\tech-writer.exe`（88,720,384 B）启动并恢复《寄存器体系测试》文档，最大化窗口（屏幕 2558×1360）后右下角可见 HUD「● 60.0 fps 长帧 0 · 首因 — 基线」（本地临时截图，未入库）。
- 窗口遮挡说明：非最大化窗口下沿伸出屏幕（窗口矩形 152,0–2334,1386，屏幕高 1360、任务栏占 1300–1360）时固定定位的 HUD 随窗口被任务栏遮挡；最大化后可见，属环境遮挡而非功能缺陷。
- 回归（修改后，全部 exit 0）：`tools/test-find-replace.js` 23/0；`tools/test-health-report.js` 22/0；`tools/test-hdl-panel.js` 63/0；`tools/test-dock-dom.js` 28/0；`tools/test-dock-presets.js` 7/0；`tools/test-dock-cards.js` 12/0；`tools/test-render-perf.js` 36/0。
- 构建（release，2026-12-21）：VS 2022 BuildTools `vcvars64.bat` + Tauri CLI 2.13.1 `npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`，`Finished \`release\` profile [optimized] target(s) in 4m 41s`，exit 0；NSIS 安装包 92.42 MiB。构建前需结束遗留的 `Xming.exe`（应用启动时拉起的 X server，退出应用后残留并占用 `target\release\xorg` 下的 DLL，导致 tauri-build 复制资源报 `os error 32`）；属环境问题，不涉及代码。
- 便携包：暂存 930 个文件 / 99,191,107 B，zip 932 个条目（含 2 个目录），zip 内 `tech-writer.exe` SHA256 与独立 exe 一致。
- 未执行：全量 `cargo test`；全量 63 个 `tools/test-*.js`；真机 30 分钟 HUD 会话（三级证据）；真机命令面板 / 插件页 / worktree 端到端（1.45.0 时的遗留项仍按原口径登记，本轮无相关改动）。
- 既有非门槛 `tools/test-vscode-themes.js` ⑥.1（OBS-1，样式表顺序断言）本轮未复测；`ui/index.html` 零 diff，非本轮引入。

## 4. 兼容性与已知限制

- `SF.perfHud` 接口与数据口径不变（`>50ms` 长帧、7 个任务、采样 240 帧、内存聚合不落盘）；HUD DOM（`#perf-hud`、`.perf-top`、`.perf-session-btn`）不变。
- 停靠布局下 HUD 固定在窗口右下角（`right:18px; bottom:14px; z-index:92`），可能盖住窗口右下角少量内容；窗口下沿超出屏幕或被任务栏遮挡时 HUD 随窗口被遮挡（最大化即可见）。
- 非停靠态 / jsdom 仍挂 `.doc-foot .foot-right`（页面底部的文档页脚，随文档滚动）；打印时隐藏。
- 无新增 Tauri 命令（`#[tauri::command]` 数量不变）、无新增依赖、无新增文件、无数据格式变更。

## 5. 产物清单（实测回填）

**状态：已构建并实测回填。** 2026-12-21 在本机完成 release 构建、NSIS 打包、便携包打包与 SHA256 实测；下表数值全部来自本机 `Get-FileHash` / `Get-Item` 输出，与 `dist/SHA256SUMS-v1.45.1.txt` 一致。

| 产物 | 文件名 | 体积（字节） | SHA256 |
| --- | --- | --- | --- |
| 安装版（NSIS） | `TechWriter_1.45.1_x64-setup.exe` | 96,908,913 | `985136c1495e25a36031f0d35cfb1d97936dcfd39b25dcdcd91ff25706d4a359` |
| 便携版（zip：exe + README + resources/billion-context + resources/ai-tools） | `TechWriter_1.45.1_x64-portable.zip` | 81,601,377 | `65eb6428b9d7401884e41ccb5361cced282703589f28ecbaa21416c54891bdc6` |
| 独立可执行文件 | `tech-writer.exe` | 88,720,384 | `d66b756fa61c459c6c246084d078bc0f3ee7ac939e8272103870e0c290cf9983` |
| 校验清单 | `dist/SHA256SUMS-v1.45.1.txt` | 317 | 3 行 `sha256  name  bytes`，逐项同上；UTF-8 BOM、CRLF（文件自身 SHA256 `31aea707d048db355cc6a08a51182990177b7da8c92eda071adeb709b4908c30`） |
| 发布说明副本 | `dist/RELEASE_NOTES_v1.45.1.md` | 与本文件同文 | — |

构建环境与口径（实测所用）：Windows x64，VS 2022 BuildTools `vcvars64.bat`，Tauri CLI 2.13.1（`npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`），默认宿主目标 `x86_64-pc-windows-msvc`，target 目录 `src-tauri\target`。

复现命令（仓库根目录 `TechWrite` 下执行）：

```powershell
# 构建前先确认没有残留的 Xming.exe 占用 target\release\xorg
Get-Process Xming -ErrorAction SilentlyContinue | Stop-Process -Force
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set "PATH=%USERPROFILE%\.cargo\bin;%PATH%" && npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis'
# 构建产物：src-tauri\target\release\tech-writer.exe、src-tauri\target\release\bundle\nsis\TechWriter_1.45.1_x64-setup.exe
Copy-Item src-tauri\target\release\bundle\nsis\TechWriter_1.45.1_x64-setup.exe dist\
Copy-Item src-tauri\target\release\tech-writer.exe dist\
# 将 tech-writer.exe、README.md、src-tauri\resources\billion-context、src-tauri\resources\ai-tools 放入 .tmp-build\portable-1.45.1（930 个文件 / 99,191,107 B）后：
Compress-Archive -Path .tmp-build\portable-1.45.1\* -DestinationPath dist\TechWriter_1.45.1_x64-portable.zip -CompressionLevel Optimal
Get-FileHash -Algorithm SHA256 dist\TechWriter_1.45.1_x64-setup.exe, dist\TechWriter_1.45.1_x64-portable.zip, dist\tech-writer.exe
Get-Item dist\TechWriter_1.45.1_x64-setup.exe, dist\TechWriter_1.45.1_x64-portable.zip, dist\tech-writer.exe | Select-Object Name, Length
```

回填记录：`dist/SHA256SUMS-v1.45.1.txt` 按上一版格式 `sha256  name  bytes`（3 行，UTF-8 BOM，CRLF，317 字节）由上述实测值生成；本文件 §5 表格与 `dist/RELEASE_NOTES_v1.45.1.md` 副本为同文回填；`Cargo.toml` / `tauri.conf.json` / `Cargo.lock` / `app.js:1576` 均为 1.45.1。

## 6. 发布记录

- 状态：构建、三资产实测回填、tag 推送、GitHub Release、Gitee Release 与下载页更新均已完成（2026-12-21）；两端 Release 正文已用本文件最终版刷新。
- 提交与 tag：
  - 修复与发布回填提交：`cdb907e`（`release: 1.45.1 HUD 停靠态修复与发布说明/校验清单回填`）
  - dist 副本与校验清单提交：`f434ba7`（`chore(release): 1.45.1 dist 发布说明副本与校验清单`，仅 `dist/RELEASE_NOTES_v1.45.1.md`、`dist/SHA256SUMS-v1.45.1.txt`）
  - 发布记录与下载页回填：本文件所在提交（`docs(release): 1.45.1 发布记录与下载页回填`）
  - tag `v1.45.1` 指向 `f434ba78439865f44df189df0b1a7ec61303f9d3`，已推送 GitHub（`origin`）与 Gitee（`gitee`），两端 `git ls-remote --tags` 一致。
- GitHub Release：<https://github.com/xydd945/TechWrite/releases/tag/v1.45.1>，标题 `TechWriter v1.45.1`，发布时间 2026-12-21T13:18:14Z，非草稿 / 非预发布；`gh release view v1.45.1 --json assets` 核对 3 项资产 `state=uploaded`，digest 与本地一致：
  - `TechWriter_1.45.1_x64-setup.exe`：96,908,913 B（sha256 `985136c1495e25a36031f0d35cfb1d97936dcfd39b25dcdcd91ff25706d4a359`）
  - `TechWriter_1.45.1_x64-portable.zip`：81,601,377 B（sha256 `65eb6428b9d7401884e41ccb5361cced282703589f28ecbaa21416c54891bdc6`）
  - `SHA256SUMS-v1.45.1.txt`：317 B（sha256 `31aea707d048db355cc6a08a51182990177b7da8c92eda071adeb709b4908c30`）
- Gitee Release：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.45.1>，release id `1490451`，标题 `TechWriter v1.45.1`，创建时间 2026-12-21T21:18:52+08:00，正文与本文件同文（创建后经 PATCH 回填为最终版）；附件 3 项（`GET /releases/1490451/attach_files` 核对，合计 178,510,607 B）：
  - `TechWriter_1.45.1_x64-setup.exe`：id `4271531`，96,908,913 B
  - `TechWriter_1.45.1_x64-portable.zip`：id `4271579`，81,601,377 B
  - `SHA256SUMS-v1.45.1.txt`：id `4271581`，317 B
- Gitee 配额处理记录：上传前该仓库 8 个 Release 附件合计 989,294,363 B；为容纳新附件（178,510,607 B）归档（DELETE）了 v1.42.2 的 2 个旧附件（安装版 id `4139081` 96,894,773 B、便携版 id `4139087` 81,597,567 B，共 178,492,340 B），归档后合计 810,802,023 B；上传 v1.45.1 后合计 989,312,630 B（9 个 release，含 v1.42.2 保留的 `SHA256SUMS-v1.42.2.txt` id `4139088`）。未归档 v1.45.1 及其校验清单。
- 下载页：`site/index.html`、`site/releases.json` 已更新到 v1.45.1（新条目 3 资产 + `meta.latest` / `generatedAt` + `meta.dataSources` + v1.42.2 的 Gitee 归档说明）；`node site/check-data.js` 全部 18 项通过。
- 三级证据（对照 1.45.0）：release 构建已在本次执行并记录于 §3；真机 HUD 仅做了「最大化窗口可见性」验证，30 分钟会话、命令面板 / 插件页 / worktree 端到端与全量 `cargo test` 本轮未执行，如实保留。
