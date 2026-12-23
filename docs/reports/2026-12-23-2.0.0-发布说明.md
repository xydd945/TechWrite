# TechWriter v2.0.0 发布说明

发布日期：2026-12-23

## 1. 本版主题

**TechWriter 2.0 里程碑**：PDF 浏览体验升级到 2.0，并把 1.x 发行版收敛为只保留 v1.47.0 一个长期可用版本。

- **巨型 PDF 伸缩流畅度**：停靠面板伸缩、窗口拉伸期间不再对全部页壳逐帧重排。页壳基础尺寸固定为 `--pdfv-base-w` / `--pdfv-base-h`，`layoutPages()` 只更新 `--pdfv-scale`；可视页用二分定位（渲染窗口只覆盖可视页附近的少量页面），缩放 / 尺寸变化停止约 120ms 后只按最终尺寸重建可视页；离屏过久的过期位图及时释放。
- **修复打开 PDF 时拖动面板黑屏**：把终端等面板拖入编辑区所在分组后，编辑区标题条（标签条）原本在布局变化后不会同步显示，整个中间区域只剩终端黑底且没有可点的「编辑区」标签。现在 `onLayoutChange()` / `endDrag()` 会同步编辑区标题条：拖入后出现标签、拖出且仅剩编辑区时自动隐藏。
- **修复切换布局预设后叠挤**：预设重建布局时 `attach()` 不再无条件取消编辑区 `#workspace` 的 `hidden`，PDF / 图片媒体态不会把 Markdown 编辑区重新露出并和 PDF 上下叠挤。
- **1.x 发行版收敛**：GitHub 与 Gitee 上 1.x Release 仅保留 v1.47.0（长期可用）；旧 1.x Release、标签与站点历史条目同步清理，Gitee 释放的附件配额用于 2.0.0 上传。

## 2. 交付内容

| 模块 | 内容 |
| --- | --- |
| PDF 查看器（`ui/js/pdfview.js`） | 巨型 PDF 页壳变量化：`syncShellSize()` 只写 `--pdfv-base-w` / `--pdfv-base-h`（px）；`layoutPages()` 只更新容器 `--pdfv-scale`；`setActivePages()` 用二分定位可视页，`activePages()` 只包含渲染窗口内页面；`markPagesStale()` 仅处理活动页；`onResize()` / `isResizeBusy()` 在 `sash-dragging` / `window-resizing` 等拖拽态延后 fit，`scheduleResizeRetry()` 在拖拽结束约 120ms 后只重排一次；`renderNearby()` 清理离屏过期位图 |
| PDF 样式（`ui/css/pdfview.css`） | `.pdfv-pages` 增加 `--pdfv-scale: 1`；`.pdfv-page` 宽高改为 `calc(var(--pdfv-base-w) * var(--pdfv-scale))` / `calc(var(--pdfv-base-h) * var(--pdfv-scale))` |
| 停靠布局（`ui/js/dock.js`） | `attach()` 对编辑区节点跳过 `classList.remove('hidden')`，保留 PDF / 图片媒体态；`onLayoutChange()` 在非构建 / 重建 / 拖动时调用 `syncEditorHeader()`；`endDrag()` 结束后同步编辑区标题条 |
| 版本号 | `src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576` 四处统一为 2.0.0 |
| 回归用例 | `tools/test-pdfview.js` 共 9 个：新增巨型 PDF 页壳变量 / 活动页定位 / 拖拽期间延后重排与拖拽结束重建用例；`tools/test-dock-dom.js` 共 30 个：新增「`applyPreset` / 重建布局不抹掉编辑区媒体态」「面板拖入 / 拖出编辑区组后标签条同步」两个回归 |
| 文档 | `CHANGELOG.md` 新增 `2026-12-23 · 2.0.0（里程碑）`；`README.md` 同步下载节到 v2.0.0，功能列表、已知边界、当前版本说明补充 2.0.0 修复与 1.x 保留策略；本发布说明 |
| 站点数据 | `site/releases.json` 仅保留 `2.0.0` 与 `1.47.0` 两个发行版条目；`site/index.html` 内嵌快照同步；`site/check-data.js` 改为校验最新 2.0.0 的实测三资产 + 唯一 1.x 长期版本 v1.47.0 |
| 发行版清理 | GitHub：删除 v1.36.0–v1.46.0 共 17 个旧 Release 并清理对应标签，仅保留 v1.47.0（另新增 v2.0.0）；Gitee：删除 v1.40.0–v1.46.0 共 11 个旧 Release，仅保留 v1.47.0（另新增 v2.0.0），并清理旧标签 |

## 3. 验证记录

- `node --check ui/js/pdfview.js`、`ui/js/dock.js`、`ui/js/app.js`、`tools/test-pdfview.js`、`tools/test-dock-dom.js` 全部 exit 0。
- `node tools/test-pdfview.js`：PASS=9 FAIL=0。
- `node tools/test-dock-dom.js`：SUITES=1 PASS=30 FAIL=0。
- `node tools/test-dock-presets.js`：通过 7，失败 0。
- `node tools/test-resize-perf.js`：通过 17，失败 0。
- 后端：`cargo check --manifest-path src-tauri/Cargo.toml`（`CARGO_PROFILE_DEV_DEBUG=0`）exit 0（1m50s）。
- 真机（debug 模式，CDP 9222 驱动）：
  - 打开 518 页 `ug576-ultrascale-gth-transceivers.pdf`，拖动停靠面板伸缩条（横向 / 纵向）无黑屏，PDF 正常按最终尺寸重排；
  - 将终端标签拖入编辑区组：编辑区标签条正常出现，点击「编辑区」标签 PDF 恢复可见（不再出现只有纯黑区域且无标签可切换的黑屏）；把终端拖出编辑区组后，编辑区组只剩编辑区时标题条自动隐藏；
  - `SF.dock.applyPreset('coding')` 等预设切换后 `#workspace` 保持 hidden、PDF 正常显示，不再与 Markdown 编辑区叠挤；
  - 把编辑区标签拖到左侧分组：PDF 随分组重排并按新宽度 fit，无黑屏。
- 范围：不新增 Tauri 命令、不新增依赖、`ui/index.html` 无改动。
- 未执行：全量 `tools/test-*.js` 与全量 `cargo test` 沿用前版状态。

## 4. 兼容性与已知限制

- 巨型 PDF（数百页以上）伸缩停靠面板或拉伸窗口时只在拖拽结束后约 120ms 按最终尺寸重排一次；期间的已渲染页使用拉伸位图，停止后重建清晰位图。
- PDF 缩放范围仍为 0.1%–100000%；canvas 单边 ≤4096、面积 ≤12M 像素上限、跳转回撤 100 步历史沿自 v1.47.0。
- 1.x 发行版仅保留 v1.47.0；其余 1.x Release、远端标签与站点历史条目已移除，仓库 git 历史中的旧标签已同步清理（本地与远端）。
- 既有非门槛套件 `tools/test-vscode-themes.js`（OBS-1）沿用前版状态，本版未触碰相关文件。

## 5. 产物清单（实测）

**状态：已构建**（2026-12-23，北京时间）。下表数值来自本次构建的 `Get-FileHash -Algorithm SHA256` 与 `Get-Item` 实测输出。

| 产物 | 文件名 | 体积（字节） | SHA256 |
| --- | --- | --- | --- |
| 安装版（NSIS） | `TechWriter_2.0.0_x64-setup.exe` | 96,932,712 | `607e204dc0df97e7be6a4b0f2dfcd1a35409c849fa6e7c691f143ab358fbb9ef` |
| 便携版（zip：exe + README + resources/billion-context + resources/ai-tools） | `TechWriter_2.0.0_x64-portable.zip` | 81,616,769 | `5e4a80003254cf98dd1e64643af25567240681b0228c8f36bac40be65e1f45c1` |
| 独立可执行文件 | `tech-writer.exe` | 88,724,480 | `6bb5da13dadea591aaa2b592394ceec6868f4c5e81ae3b72b6ffef25dd53176a` |
| 校验清单 | `dist/SHA256SUMS-v2.0.0.txt` | 315 | `2a0d4b820e307c69931717a2e8f5c3d698c2ff0cafb3ad5c49c9d3e4104c6a28`（3 行 `sha256  name  bytes`，逐项同上；UTF-8 BOM、CRLF） |
| 发布说明副本 | `dist/RELEASE_NOTES_v2.0.0.md` | 与本文件同文 | — |

构建环境与口径（本次实测）：Windows x64，VS 2022 BuildTools `vcvars64.bat`，Tauri CLI 2.13.1（`npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`），默认宿主目标 `x86_64-pc-windows-msvc`，target 目录 `src-tauri\target`；产物在 `src-tauri\target\release\**`（被 gitignore，不入库）。`cargo build --release` 单独构建耗时 5m59s，NSIS 打包内含的 release 构建耗时 5m27s。便携包暂存 930 个文件（暂存体积 99,202,943 B），zip 932 条目录/文件条目；`tech-writer.exe` 与安装版 FileVersion / ProductVersion 均为 2.0.0。

复现命令（仓库根目录 `TechWrite` 下执行）：

```powershell
# 0) 构建前确认版本号四处一致
Select-String -Path src-tauri\Cargo.toml,src-tauri\tauri.conf.json -Pattern '2\.0\.0'

# 1) release 构建
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set "PATH=%USERPROFILE%\.cargo\bin;%PATH%" && cargo build --release --manifest-path src-tauri\Cargo.toml'

# 2) NSIS 安装版
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set "PATH=%USERPROFILE%\.cargo\bin;%PATH%" && npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis'

# 3) 便携包
New-Item -ItemType Directory -Force .tmp-build\portable-2.0.0\resources | Out-Null
Copy-Item src-tauri\target\release\tech-writer.exe .tmp-build\portable-2.0.0\
Copy-Item README.md .tmp-build\portable-2.0.0\
Copy-Item -Recurse src-tauri\resources\billion-context .tmp-build\portable-2.0.0\resources\
Copy-Item -Recurse src-tauri\resources\ai-tools .tmp-build\portable-2.0.0\resources\
Compress-Archive -Path .tmp-build\portable-2.0.0\* -DestinationPath dist\TechWriter_2.0.0_x64-portable.zip -CompressionLevel Optimal

# 4) 实测哈希与体积
Get-FileHash -Algorithm SHA256 dist\TechWriter_2.0.0_x64-setup.exe, dist\TechWriter_2.0.0_x64-portable.zip, dist\tech-writer.exe
Get-Item dist\TechWriter_2.0.0_x64-setup.exe, dist\TechWriter_2.0.0_x64-portable.zip, dist\tech-writer.exe | Select-Object Name, Length
```

## 6. 发布记录

- 状态：**已发布**（2026-12-23，北京时间）。
- 提交与推送：`main` → `d1889f6`（`chore(release): 2.0.0 版本号、发布说明与实测校验清单`）；tag `v2.0.0` 指向 `d1889f6`，GitHub（origin）与 Gitee 均已推送 `main` 与 `v2.0.0`。
- GitHub Release：<https://github.com/xydd945/TechWrite/releases/tag/v2.0.0>，发布时间 2026-12-23T05:16:27Z（北京时间 2026-12-23 13:16:27）；`gh release view v2.0.0 --json tagName,publishedAt,url,assets` 回读 3 个资产 `state=uploaded`，名称 / 体积 / digest 与本地一致：`TechWriter_2.0.0_x64-setup.exe` 96,932,712 B（digest `sha256:607e204dc0df97e7be6a4b0f2dfcd1a35409c849fa6e7c691f143ab358fbb9ef`）、`TechWriter_2.0.0_x64-portable.zip` 81,616,769 B（digest `sha256:5e4a80003254cf98dd1e64643af25567240681b0228c8f36bac40be65e1f45c1`）、`SHA256SUMS-v2.0.0.txt` 315 B（digest `sha256:2a0d4b820e307c69931717a2e8f5c3d698c2ff0cafb3ad5c49c9d3e4104c6a28`）。
- Gitee Release：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v2.0.0>（release id `1499075`，tag `v2.0.0`，target commit `d1889f6`）；3 个附件逐个上传并回读名称 / 体积一致：`TechWriter_2.0.0_x64-setup.exe`（附件 id 4299030，96,932,712 B）、`TechWriter_2.0.0_x64-portable.zip`（附件 id 4299044，81,616,769 B）、`SHA256SUMS-v2.0.0.txt`（附件 id 4299045，315 B）。
- 1.x 发行版收敛：GitHub 删除 v1.36.0–v1.46.0 共 17 个旧 Release 并清理对应标签；Gitee 删除 v1.40.0–v1.46.0 共 11 个旧 Release 并清理旧标签；两端 1.x 仅保留 v1.47.0（GitHub tag `v1.47.0`；Gitee release id 1498360，附件 4296811 / 4296867 / 4296770）。本地与远端标签仅保留 `v1.47.0` 与新增 `v2.0.0`。
- 下载页回填：`site/releases.json` 的 `meta.latest` 更新为 `2.0.0`，仅保留 v2.0.0 与 v1.47.0 两个条目（v2.0.0 含 3 项资产：安装版 / 便携版 / SHA256SUMS，双端直链）；`site/index.html` 内嵌快照同步；`node site/check-data.js` 全部 18 项检查通过（含内嵌快照一致、离线检查）。`tech-writer.exe` 随便携包分发，不单独上传。
