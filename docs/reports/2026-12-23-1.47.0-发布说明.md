# TechWriter v1.47.0 发布说明

发布日期：2026-12-23

## 1. 本版主题

本版重做 PDF 预览的浏览体验：**跳转回撤**、**无限缩放**与**缩放流畅度优化**，只改 PDF 预览前端三个文件，不新增 Tauri 命令、不新增依赖。

- **跳转回撤**：工具栏新增 ↶ 按钮与 `Alt+←` 快捷键，最多保留 100 步历史；页内链接、外链、搜索定位、页码跳转、大纲定位等跳转前自动记录当前页 / 滚动位置 / 缩放，回撤后原样恢复。
- **无限缩放**：缩放范围由 25%–400% 放宽到 **0.1%–100000%**（`MIN_SCALE = 0.001`、`MAX_SCALE = 1000`）；Ctrl+滚轮按 `1.15^(-delta/100)` 以鼠标位置为锚点步进，缩放值按 6 位小数取整。
- **缩放流畅度**：缩放进行中不再逐格重绘整页位图，而是保留旧位图按新尺寸拉伸；停止缩放约 120ms 后由 `schedulePageRefresh()` 统一按最终比例重建清晰位图。同时给 canvas 设单边 4096、面积 12M 像素上限，离屏过久的过期页面直接释放位图，避免高倍缩放时卡顿与显存持续累积。

## 2. 交付内容

| 模块 | 内容 |
| --- | --- |
| PDF 查看器（`ui/js/pdfview.js`） | 跳转回撤：`HISTORY_LIMIT = 100`、state 新增 `history`、`pushHistory(origin)` 记录 `{ page, scrollTop, scrollLeft, scale }` 快照（去重、超限裁掉最旧）、`goBack()` 弹栈恢复页码 / 滚动位置 / 缩放、实例导出 `goBack` / `canGoBack` / `getHistoryDepth`、工具栏 ↶ 按钮（无历史 `disabled`）与 `Alt+←`；自由缩放：`MIN_SCALE = 0.001`、`MAX_SCALE = 1000`、`applyScale` 6 位小数取整、缩放标签高精度格式化；流畅度：`MAX_CANVAS_DIM = 4096`、`MAX_CANVAS_AREA = 12 * 1024 * 1024`、`zoomSettling` / `markPagesStale()` / `schedulePageRefresh()` / `clearPageVisual()`、`destroy()` 清理 `refreshTimer` |
| 样式（`ui/css/pdfview.css`） | 新增 `.pdfv-back` 按钮样式（`min-width: 27px; font-size: 13px`） |
| 版本号 | `src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576` 四处统一为 1.47.0 |
| 回归用例（`tools/test-pdfview.js`） | 由 4 个用例扩展到 8 个：静态接线、页内链接、Ctrl+滚轮锚点、跳转回撤（按钮 / `Alt+←` / 同页不重复入栈）、回撤栈深 100 步、无限缩放与位图上限、缩放期间不重绘 / 停止后重建、销毁解绑 |
| 文档 | `CHANGELOG.md` 新增 `2026-12-23 · 1.47.0（功能）`；`README.md` 同步下载节、功能列表、已知边界与当前版本说明到 v1.47.0；本发布说明 |

## 3. 验证记录

- `node --check ui/js/pdfview.js`、`node --check ui/js/app.js` 均 exit 0。
- `node tools/test-pdfview.js`：PASS=8 FAIL=0。
- 核心三套回归：`node tools/test-find-replace.js` 23/0、`node tools/test-health-report.js` 22/0、`node tools/test-hdl-panel.js` 63/0，均 exit 0。
- 后端：`$env:CARGO_PROFILE_DEV_DEBUG='0'; cargo check --manifest-path src-tauri/Cargo.toml` exit 0（1m 51s，`Compiling tech-writer v1.47.0`）。
- 构建与实测（2026-12-23）：`npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis` exit 0（release 编译 5m 48s），安装器 `TechWriter_1.47.0_x64-setup.exe`（92.44 MiB）FileVersion / ProductVersion 均为 1.47.0；便携包 `Compress-Archive -CompressionLevel Optimal` 耗时 175.5s，暂存 930 文件 / 99,200,846 B，zip 932 条目 / 930 文件；三资产哈希与体积为 `Get-FileHash -Algorithm SHA256` / `Get-Item` 实测值（见 §5）。
- 范围：仅改 `ui/js/pdfview.js`、`ui/css/pdfview.css`、`tools/test-pdfview.js` 及版本 / 文档文件；不新增 Tauri 命令、不新增依赖、`ui/index.html` 零 diff。
- 未执行：真机 e2e、全量 `tools/test-*.js` 与全量 `cargo test` 沿用前版状态。

## 4. 兼容性与已知限制

- 跳转回撤历史保存在查看器内存中（最多 100 步），关闭标签页或重新打开文档后清空；回撤本身不产生新历史记录。
- 缩放范围为 0.1%–100000%；canvas 单边不超过 4096、面积不超过 12M 像素，超出时按页面尺寸等比降低像素比（只影响位图清晰度，逻辑缩放比例不变）。
- 缩放停止后约 120ms 重建位图；重建期间强制跳转（链接、搜索、页码、大纲）仍会立即渲染目标页。
- 既有非门槛套件 `tools/test-vscode-themes.js`（OBS-1）沿用前版失败状态，本版未触碰相关文件。

## 5. 产物清单（实测回填）

**状态：已构建并实测回填。** 2026-12-23 在本机完成 release 构建、NSIS 打包、便携包打包与 SHA256 实测；下表数值全部来自本机 `Get-FileHash -Algorithm SHA256` / `Get-Item` 输出，与 `dist/SHA256SUMS-v1.47.0.txt` 一致。

| 产物 | 文件名 | 体积（字节） | SHA256 |
| --- | --- | --- | --- |
| 安装版（NSIS） | `TechWriter_1.47.0_x64-setup.exe` | 96,931,779 | `050227798987f253a3729f4432a9ecf2afd858005ad320a7eb44d195ad154b75` |
| 便携版（zip：exe + README + resources/billion-context + resources/ai-tools） | `TechWriter_1.47.0_x64-portable.zip` | 81,614,279 | `24ee4d02f3d1d4cc8d533c882b157296f95719433adc2a7c450a5fca93d3ed50` |
| 独立可执行文件 | `tech-writer.exe` | 88,722,944 | `fa406f182215376af4a3f903571a1ab72df944f293a4b2a81061846f7300b1c7` |
| 校验清单 | `dist/SHA256SUMS-v1.47.0.txt` | 317 | 3 行 `sha256  name  bytes`，逐项同上；UTF-8 BOM、CRLF（文件自身 SHA256 `af0f47813a1bf4e138d1a2ea87f2c625ade313cddd78e3eabddcdac6bf9719ce`） |
| 发布说明副本 | `dist/RELEASE_NOTES_v1.47.0.md` | 与本文件同文 | — |

构建环境与口径（本次实测）：Windows x64，VS 2022 BuildTools `vcvars64.bat`，Tauri CLI 2.13.1（`npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`），默认宿主目标 `x86_64-pc-windows-msvc`，target 目录 `src-tauri\target`；产物在 `src-tauri\target\release\**`（被 gitignore，不入库）。便携包 932 条目 / 930 文件（暂存 99,200,846 B），`tech-writer.exe` 与安装版 FileVersion / ProductVersion 均为 1.47.0。

复现命令（仓库根目录 `TechWrite` 下执行）：

```powershell
# 0) 构建前确认版本号四处一致
Select-String -Path src-tauri\Cargo.toml,src-tauri\tauri.conf.json -Pattern '1\.47\.0'
Select-String -Path src-tauri\Cargo.lock -Pattern '^version = "1\.47\.0"'

# 1) release 构建 + NSIS 安装版
Get-Process Xming,vcxsrv -ErrorAction SilentlyContinue | Stop-Process -Force
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set "PATH=%USERPROFILE%\.cargo\bin;%PATH%" && npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis'

# 2) 便携包
Copy-Item src-tauri\target\release\bundle\nsis\TechWriter_1.47.0_x64-setup.exe dist\
New-Item -ItemType Directory -Force .tmp-build\portable-1.47.0\resources | Out-Null
Copy-Item src-tauri\target\release\tech-writer.exe .tmp-build\portable-1.47.0\
Copy-Item README.md .tmp-build\portable-1.47.0\
Copy-Item -Recurse src-tauri\resources\billion-context .tmp-build\portable-1.47.0\resources\
Copy-Item -Recurse src-tauri\resources\ai-tools .tmp-build\portable-1.47.0\resources\
Compress-Archive -Path .tmp-build\portable-1.47.0\* -DestinationPath dist\TechWriter_1.47.0_x64-portable.zip -CompressionLevel Optimal

# 3) 实测哈希与体积
Get-FileHash -Algorithm SHA256 dist\TechWriter_1.47.0_x64-setup.exe, dist\TechWriter_1.47.0_x64-portable.zip, dist\tech-writer.exe
Get-Item dist\TechWriter_1.47.0_x64-setup.exe, dist\TechWriter_1.47.0_x64-portable.zip, dist\tech-writer.exe | Select-Object Name, Length
```

## 6. 发布记录

- 状态：**已发布**（2026-12-23，北京时间）。
- 提交与推送：`main` → `264d133`（`chore(release): 1.47.0 构建产物回填与发布说明`）；tag `v1.47.0` 指向 `264d133`，GitHub（origin）与 Gitee 均已推送 `main` 与 `v1.47.0`。
- GitHub Release：<https://github.com/xydd945/TechWrite/releases/tag/v1.47.0>，发布时间 2026-12-23T02:54:35Z（北京时间 2026-12-23 10:54:35）；`gh release view v1.47.0 --json tagName,assets` 回读 3 个资产 `state=uploaded`，名称 / 体积 / digest 与本地一致：`TechWriter_1.47.0_x64-setup.exe` 96,931,779 B、`TechWriter_1.47.0_x64-portable.zip` 81,614,279 B、`SHA256SUMS-v1.47.0.txt` 317 B。
- Gitee Release：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.47.0>（release id `1498360`，tag `v1.47.0`）；3 个附件逐个上传并回读名称 / 体积一致：`TechWriter_1.47.0_x64-setup.exe`（附件 id 4296811，96,931,779 B）、`TechWriter_1.47.0_x64-portable.zip`（附件 id 4296867，81,614,279 B）、`SHA256SUMS-v1.47.0.txt`（附件 id 4296770，317 B）。上传前因仓库 1 GB 附件配额归档（删除）了 v1.43.0（release id 1459547）的两个二进制附件：安装版 id 4171594（96,894,480 B）、便携版 id 4171600（81,584,864 B），保留 `SHA256SUMS-v1.43.0.txt`（id 4171598，317 B）。
- 下载页回填：`site/releases.json` 的 `meta.latest` 更新为 `1.47.0` 并新增 v1.47.0 条目（3 项资产：安装版 / 便携版 / SHA256SUMS，双端直链），`site/index.html` 内嵌快照同步；`node site/check-data.js` 全部 18 项检查通过（含内嵌快照一致、离线检查）。`tech-writer.exe` 随便携包分发，不单独上传。
