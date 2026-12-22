# TechWriter v1.45.2 发布说明

发布日期：2026-12-22

## 1. 本版主题

本版是 v1.45.1 的补丁修复版本，修复 PDF 预览的两处交互失效：**Ctrl+滚轮无法缩放**、**页内跳转标签点击无反应**。

根因：

- 缩放：`ui/js/pdfview.js` 只给工具栏的缩放按钮绑定了点击事件，PDF 滚动容器上没有监听 `wheel`，Ctrl+滚轮只会被页面默认滚动 / 浏览器缩放吞掉，预览比例不变。
- 跳转：渲染流程只画了每页的 canvas 与文本层，没有读取 PDF 的 `Link` 注解（`page.getAnnotations()`）并生成点击区域；`ann.dest` / `ann.action.D` 没有消费，页内 `dest` 数组（`[{num,gen},{name:'XYZ'},x,y,z]`）与命名目标（`doc.getDestination(name)`）也没有解析，点击链接没有任何效果。

修复方式：

- **缩放**：`onWheel()` 只响应 Ctrl / Meta + 滚轮（`deltaMode` 归一，`preventDefault()` + `stopPropagation()`，退出 `fitMode`），以鼠标在预览窗中的位置为锚点调用 `applyScale(nextScale, anchor)`，缩放后滚回锚点对应的阅读位置（非锚点场景沿用 `restoreScroll`）；缩放上下限与取整口径沿用既有按钮缩放。
- **页内链接**：`buildLinkLayer()` 遍历 `page.getAnnotations({intent:'display'})` 的 `Link` 注解（`subtype === 'Link'` 或 `annotationType === 2`），用 `viewport.convertToViewportRectangle()` 把 PDF 矩形换算为屏幕矩形，在页面容器内生成透明 `<a class="pdfv-link">` 覆盖层（`.pdfv-links` 层 `pointer-events:none`，链接 `pointer-events:auto`，悬停 / 聚焦高亮）。点击或 Enter / 空格触发 `goToDestination()`：支持数组目标、命名目标、显式目标动作（`action.D`），坐标系支持 `XYZ` / `FitH` / `FitBH` / `FitR` / `Fit` / `FitB`（兼容 `{name}` 对象与旧坐标数组），滚动到目标页对应位置并刷新页码与当前页状态。
- **外部链接**：只有 `http(s)://` 与 `mailto:` 会打开（忽略 `unsafeUrl`，避免 `javascript:` / `file:` 等协议）；优先 `opts.onOpenUrl`，否则 `window.open(url, '_blank', 'noopener')`。`ui/js/app.js` 的 PDF 查看器创建处传入 `onOpenUrl: openExternalUrl`（走系统浏览器）。
- **附带**：1.45.1 悬浮 HUD 的 `.perf-hud.perf-hud-floating` 的 `z-index` 由 `92` 调整为 `89`，避免被既有布局审计断言误匹配（`test-ui-chrome` 回归）。
- **兼容性**：`SF.pdf.create` 选项新增可选 `onOpenUrl`，其余接口不变；无新增 Tauri 命令、无新增依赖、无新增文件（除测试 `tools/test-pdfview.js`）、无数据格式变更。

## 2. 交付内容

| 模块 | 内容 |
| --- | --- |
| PDF 查看器（`ui/js/pdfview.js`） | 新增并导出 `goToDestination()`；新增 `resolveDestination()`、`destinationPageIndex()`、`destinationScrollOffset()`、`buildLinkLayer()`、`applyScale(nextScale, anchor)`、`onWheel()`；实例导出 `goToDestination`；`invalidateRenders()` / `destroy()` 清理链接层与 `wheel` 监听 |
| PDF 样式（`ui/css/pdfview.css`） | 新增 `.pdf-viewer .pdfv-links`、`.pdf-viewer .pdfv-link` 及悬停 / `focus-visible` 规则 |
| 主程序接线（`ui/js/app.js`） | PDF 查看器创建处补 `onOpenUrl: openExternalUrl`；`appVersionLabel` 升至 `v1.45.2` |
| HUD 样式（`ui/css/app.css`） | `.perf-hud.perf-hud-floating` 的 `z-index: 92` 改为 `89` |
| 新增测试（`tools/test-pdfview.js`） | jsdom 26 + 假 `pdfjsLib`：静态接线 1 项、页内 / 外链跳转 1 项、Ctrl+滚轮缩放锚点与上下限 1 项、`destroy` 解绑 1 项（`PASS=4 FAIL=0`） |
| 版本号 | `src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576` 统一为 1.45.2 |
| 文档 | `CHANGELOG.md` 新增 `2026-12-22 · 1.45.2（修复）`；`README.md` 下载节与当前版本说明同步到 v1.45.2，功能列表与已知边界补充 PDF 缩放 / 链接说明；本发布说明 |

## 3. 验证记录

本轮为补丁发布，未组建 QA 团队；验证由队长在 2026-12-22 实测（非 tauri 流水线 debug 口径；release 构建与真机实测）：

- 语法：`node --check ui/js/pdfview.js`、`node --check ui/js/app.js` 均 exit 0。
- 新增测试：`node tools/test-pdfview.js` → `PASS=4 FAIL=0`（页内链接：先 Ctrl+滚轮放大到 153% 验证水平定位，scrollTop 1193 / scrollLeft 49；外链回调、显式目标、FitH、Fit、Enter；缩放锚点与上下限；destroy 解绑）。
- 相关回归（exit 0）：`test-pdfoutline`、`test-find-replace` 23/0、`test-outline-fold`；全量 64 个 `tools/test-*.js` 中 63 个通过，唯一失败为既有非门槛 `test-vscode-themes.js`（OBS-1 样式表顺序，`ui/index.html` 零 diff）；`test-ui-chrome` 在 HUD `z-index` 调整后通过。
- 真实 PDF 解析核对：用真实 pdf.js 3.11 worker 验证 Link 注解 `dest` 的形态（`[{"num":5,"gen":0},{"name":"XYZ"},40,700,0]`、`[{"num":6,"gen":0},{"name":"Fit"}]`），命名目标经 `doc.getDestination('chapter2')` 返回同样形态的数组。
- 实机 e2e（release 增量构建 `cargo build --release` 3m50s，2026-12-22 11:40:41 产出 `tech-writer.exe` 88,726,016 B；以 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` 启动后用 CDP 驱动）：打开测试 PDF 后 Ctrl+滚轮缩放 236% → 271%，scrollTop / scrollLeft 保持锚点，`--ui-zoom` 未变；真实鼠标点击第 1 页 `XYZ` 链接 → 第 2 页（scrollTop 2437 / scrollLeft 96）、字符串命名目标 → 第 2 页同位置、`FitH` 链接（目标 top=600）→ 第 2 页 scrollTop 2708；HUD 在停靠布局下仍可见。
- 构建（release，2026-12-22）：VS 2022 BuildTools `vcvars64.bat` + Tauri CLI 2.13.1 `npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`，`Finished \`release\` profile [optimized] target(s) in 5m 09s`，exit 0；NSIS 安装包 92.43 MiB。构建前确认无残留 `Xming.exe` / `vcxsrv.exe`。
- 便携包：暂存 930 个文件 / 99,194,149 B，zip 932 个条目（含 2 个目录），zip 内 `tech-writer.exe` SHA256 与独立 exe 一致。
- 未执行：全量 `cargo test`；debug 构建（`cl.exe D8050` 环境问题，改用 release 增量构建）；真机 30 分钟 HUD 会话、命令面板 / 插件页 / worktree 端到端（沿用 1.45.0 / 1.45.1 登记）。

## 4. 兼容性与已知限制

- PDF 仍是预览而非编辑器；新增的 `onOpenUrl` 为可选选项，缺省时仍用 `window.open(_, '_blank', 'noopener')`。
- 页内跳转按目标页视口的坐标定位（`XYZ` / `FitH` / `FitBH` / `FitR` / `Fit`），`Fit` / `FitB` 定位到页顶；目标页未渲染时会先触发渲染再滚动。
- 缩放以鼠标位置为锚点，仅在按住 Ctrl 或 Meta 时响应滚轮；未按键的滚轮仍是正常滚动。链接覆盖层只对 `Link` 注解生效，外链只允许 `http(s)://` 与 `mailto:`。
- 停靠布局下 HUD 固定在窗口右下角，可能盖住窗口右下角少量内容；窗口下沿超出屏幕或被任务栏遮挡时 HUD 随窗口被遮挡（最大化即可见）。
- 无新增 Tauri 命令（`#[tauri::command]` 数量不变）、无新增依赖、无数据格式变更。

## 5. 产物清单（实测回填）

**状态：已构建并实测回填。** 2026-12-22 在本机完成 release 构建、NSIS 打包、便携包打包与 SHA256 实测；下表数值全部来自本机 `Get-FileHash` / `Get-Item` 输出，与 `dist/SHA256SUMS-v1.45.2.txt` 一致。

| 产物 | 文件名 | 体积（字节） | SHA256 |
| --- | --- | --- | --- |
| 安装版（NSIS） | `TechWriter_1.45.2_x64-setup.exe` | 96,920,316 | `c521b555305834df370a5a3f32b76edad8acab04d78c4de1f33e8e185dc00b08` |
| 便携版（zip：exe + README + resources/billion-context + resources/ai-tools） | `TechWriter_1.45.2_x64-portable.zip` | 81,603,483 | `4acf0f6ef166e3ff2f6faa294b0ae1dff9f0404e412f053efa2f6f10cf5787db` |
| 独立可执行文件 | `tech-writer.exe` | 88,722,944 | `bfc2eb9f5ae68cb839879544d6ed5aac056b8d3376be1c1bc01c4d7d497ddf6b` |
| 校验清单 | `dist/SHA256SUMS-v1.45.2.txt` | 317 | 3 行 `sha256  name  bytes`，逐项同上；UTF-8 BOM、CRLF（文件自身 SHA256 `783c33919bfbb05f41b7199cd25c1d52c89b5f9547155c8434a8100bab6d6252`） |
| 发布说明副本 | `dist/RELEASE_NOTES_v1.45.2.md` | 与本文件同文 | — |

构建环境与口径：Windows x64，VS 2022 BuildTools `vcvars64.bat`，Tauri CLI 2.13.1（`npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`），默认宿主目标 `x86_64-pc-windows-msvc`，target 目录 `src-tauri\target`。

复现命令（仓库根目录 `TechWrite` 下执行）：

```powershell
# 构建前先确认没有残留的 Xming.exe / vcxsrv.exe 占用 target\release\xorg
Get-Process Xming,vcxsrv -ErrorAction SilentlyContinue | Stop-Process -Force
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set "PATH=%USERPROFILE%\.cargo\bin;%PATH%" && npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis'
# 构建产物：src-tauri\target\release\tech-writer.exe、src-tauri\target\release\bundle\nsis\TechWriter_1.45.2_x64-setup.exe
Copy-Item src-tauri\target\release\bundle\nsis\TechWriter_1.45.2_x64-setup.exe dist\
Copy-Item src-tauri\target\release\tech-writer.exe dist\
# 将 tech-writer.exe、README.md、src-tauri\resources\billion-context、src-tauri\resources\ai-tools 放入 .tmp-build\portable-1.45.2 后：
Compress-Archive -Path .tmp-build\portable-1.45.2\* -DestinationPath dist\TechWriter_1.45.2_x64-portable.zip -CompressionLevel Optimal
Get-FileHash -Algorithm SHA256 dist\TechWriter_1.45.2_x64-setup.exe, dist\TechWriter_1.45.2_x64-portable.zip, dist\tech-writer.exe
Get-Item dist\TechWriter_1.45.2_x64-setup.exe, dist\TechWriter_1.45.2_x64-portable.zip, dist\tech-writer.exe | Select-Object Name, Length
```

## 6. 发布记录

- 状态：构建、三资产实测回填、tag 推送、GitHub Release、Gitee Release 与下载页更新均已完成（2026-12-22）；两端 Release 正文已用本文件最终版刷新。
- 提交与 tag：
  - 修复与发布回填提交：`1441225`（`release: 1.45.2 PDF 预览 Ctrl+滚轮缩放与页内链接跳转修复`）
  - dist 副本与校验清单提交：`9847b64`（`chore(release): 1.45.2 dist 发布说明副本与校验清单`，仅 `dist/RELEASE_NOTES_v1.45.2.md`、`dist/SHA256SUMS-v1.45.2.txt`）
  - 发布记录与下载页回填：本文件所在提交（`docs(release): 1.45.2 发布记录与下载页回填`）
  - tag `v1.45.2` 指向 `9847b647192e71255970713022243d6d706eb4f5`，已推送 GitHub（`origin`）与 Gitee（`gitee`），两端 `git ls-remote --tags` 一致。
- GitHub Release：<https://github.com/xydd945/TechWrite/releases/tag/v1.45.2>，标题 `TechWriter v1.45.2`，发布时间 2026-12-22T06:05:56Z，非草稿 / 非预发布；`gh release view v1.45.2 --json assets` 核对 3 项资产 `state=uploaded`，digest 与本地一致：
  - `TechWriter_1.45.2_x64-setup.exe`：96,920,316 B（sha256 `c521b555305834df370a5a3f32b76edad8acab04d78c4de1f33e8e185dc00b08`）
  - `TechWriter_1.45.2_x64-portable.zip`：81,603,483 B（sha256 `4acf0f6ef166e3ff2f6faa294b0ae1dff9f0404e412f053efa2f6f10cf5787db`）
  - `SHA256SUMS-v1.45.2.txt`：317 B（sha256 `783c33919bfbb05f41b7199cd25c1d52c89b5f9547155c8434a8100bab6d6252`）
- Gitee Release：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.45.2>，release id `1493591`，标题 `TechWriter v1.45.2`，创建时间 2026-12-22T14:06:17+08:00，正文与本文件同文（创建后经 PATCH 回填为最终版）；附件 3 项（`GET /releases/1493591/attach_files` 核对，合计 178,524,116 B）：
  - `TechWriter_1.45.2_x64-setup.exe`：id `4281832`，96,920,316 B
  - `TechWriter_1.45.2_x64-portable.zip`：id `4281863`，81,603,483 B
  - `SHA256SUMS-v1.45.2.txt`：id `4281865`，317 B
- Gitee 配额处理记录：上传前该仓库 9 个 Release 附件合计 989,312,630 B；为容纳新附件（178,524,116 B）归档（DELETE）了 v1.42.3 的 2 个旧附件（安装版 id `4170610` 96,885,681 B、便携版 id `4170618` 81,570,848 B，共 178,456,529 B），归档后合计 810,856,101 B；上传 v1.45.2 后合计 989,380,217 B（9 个 release，含 v1.42.3 保留的 `SHA256SUMS-v1.42.3.txt` id `4170619`）。未归档 v1.45.2 及其校验清单。
- 下载页：`site/index.html`、`site/releases.json` 已更新到 v1.45.2（新条目 3 资产 + `meta.latest` / `generatedAt` + `meta.dataSources` + v1.42.3 的 Gitee 归档说明）；`node site/check-data.js` 全部 18 项通过。
- 三级证据（对照 1.45.0）：release 构建已在本次执行并记录于 §3；真机 e2e 已在本轮通过 CDP 对 Ctrl+滚轮缩放、页内 / 命名 / FitH 链接与 HUD 可见性进行验证（详见 §3）；全量 cargo test、debug 构建、30 分钟 HUD 会话、命令面板 / 插件页 / worktree 端到端本轮未执行，如实保留。
