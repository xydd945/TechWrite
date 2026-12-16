# TechWriter v1.44.0 发布说明

发布日期：2026-12-17

## 1. 本版主题

本版把断点从「缺面板」推进到「跨文档、跨模块串接」，面向 FPGA / 数字电路工程师的日常文档与 HDL 评审收口：

- **工作区全文检索**：`Ctrl+Shift+F`（焦点不在终端时）打开检索浮层 `#ws-search`，输入停顿 200ms 自动检索 / Enter 立即检索，Esc 关闭，与文档内查找条互斥；提供**分词**（空格分词，文件需含全部词、行内含任一命中词，大小写不敏感）、**正则**（逐行）、**符号名**（标识符边界整词）三档模式；只扫文本源码扩展名白名单（32 种），结果按文件分组（每文件最多 20 条、总计 200 处、最多扫描 1000 个文件，超出截断并提示），点击条目打开文件并跳到对应行。
- **文档体检 2.0**：体检弹窗每组问题首批显示 50 条，超过时出现「显示更多（剩余 N 条）」每次再追加 50 条；底部按钮依次为「复制清单 / 复制 JSON / 复制 CSV / 关闭」，JSON 与 CSV 为**全量导出**（不受分页影响），CSV 按 RFC 4180 转义逗号 / 引号 / 换行；窄窗口下长条目自动折行（并入既有唯一 `@media (max-width:820px)` 块）。
- **HDL View SystemVerilog package 诊断**：Yosys 前端仍不接受 SystemVerilog `package`，综合失败时自动扫描源文件行首 `package [automatic] <name>;` 声明（注释 / 字符串不误报，行号 1 基），在错误与日志开头给出「SystemVerilog package 未被当前 Yosys 前端接受：<文件> 第 <行> 行（请从 HDL 工程移出该文件后重试）」（超过 5 处折叠为「等 N 处」）；没有 package 时沿用原有 Yosys 错误摘要。
- **文档统计基线校准**：1.43.0 遗留的两项 Rust 文档统计基线测试（`golden_wraps_existing_stats_baseline`、`manifest_source_stats_counts_lines_and_images`）期望 `chars=24824` 已过期，本版按仓库文档复算（Node 口径 `lines=973 chars=25796`）更新为 `(973, 25796, 6, 6, 0, 3)`，不新增 Tauri 命令、不改统计实现。
- **版本收口**：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.lock`（`tech-writer` 条目）、`ui/js/app.js:1576`（`appVersionLabel`）四处版本号统一为 1.44.0（`ui/js/app.js` 与 `Cargo.lock` 两处由 pm 裁决 R-1.44.0-003 授权本阶段追加）。
- **README / CHANGELOG**：README 新增 2 张 Mermaid 图（HDL View「综合并仿真」package 诊断流程、「典型工作流」节的工作区检索 → 体检 2.0 → Git 提交流程），同步 1.44.0 功能说明与下载链接，既有章节编号与锚点保留；CHANGELOG 顶部新增 `2026-12-17 · 1.44.0` 条目。`site/index.html`、`site/releases.json` 归 ops（t9）按 1.44.0 数据更新。

## 2. 交付内容

| 模块 | 内容 |
| --- | --- |
| 工作区检索 | `ui/js/find.js`（新增，约 470 行）：`SF.workspaceSearch`（open/close/isOpen）、`#ws-search` 浮层 DOM、三档匹配、防抖/Enter、分组结果、`SF.api.readTextFile` 读取与失败跳过计数、`SF.appActions.openDocAtLine(path, line)` 跳转；`ui/css/app.css` 对应样式 |
| 体检 2.0 | `ui/js/app.js`：`HEALTH_PAGE_SIZE = 50` 分页与「显示更多」、`healthReportToJSON` / `healthReportToCSV` / `healthCsvCell`、`SF.healthReport` 暴露 `toJSON/toCSV/copyJSON/copyCSV/copy/render/open`、弹窗按钮 `.health-json` / `.health-csv`；`ui/css/app.css` 窄窗折行与样式 |
| SV package 诊断 | `ui/js/hdl-preprocess.js`：`findSvPackages(sources)`（`maskNonCode` + 按原下标补回换行保持 1 基行号）、`svPackageHint(packages)`；`ui/js/hdl-synth.worker.js`：综合前调用并在无网表 / 异常分支优先输出 `svHint`，日志开头加「── 诊断 ──」段 |
| 统计基线 | `src-tauri/src/main.rs`：:2624 与 :2844 期望元组 `(973, 24824, 6, 6, 0, 3)` → `(973, 25796, 6, 6, 0, 3)`；:2719 `GOLDEN_SAMPLES` 注释同步；纯测试改动 |
| 版本号 | `src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`name = "tech-writer"` 条目）、`ui/js/app.js:1576`（`var appVersionLabel = 'v1.44.0';`） |
| 文档 | `CHANGELOG.md` 新增 `2026-12-17 · 1.44.0` 条目；`README.md` 新增 2 张 Mermaid 图、同步功能与下载节至 v1.44.0；本发布说明 |
| 测试报告 | `docs/reports/2026-12-17-1.44.0-测试报告.md`（QA t11 第二轮复验，23/23 判据通过） |

## 3. 验证记录

以下均取自 `docs/reports/2026-12-17-1.44.0-测试报告.md` 第二轮复验（t11）与返工（t10）实测输出，本阶段未重复执行构建。

- 语法检查：`node --check` 对 `ui/js/app.js`、`ui/js/find.js`、`ui/js/hdl-preprocess.js`、`ui/js/hdl-synth.worker.js` 全部 exit 0。
- node 回归（10 套件全部 exit 0，不低于规格 §E.2 基线）：
  - `tools/test-find-replace.js`：23/0
  - `tools/test-health-report.js`：22/0
  - `tools/test-hdl-panel.js`：63/0
  - `tools/test-hdl-preprocess.js`：15/0
  - `tools/test-hdl-pipeline.js`：17/0
  - `tools/test-dock-dom.js`：SUITES=1 PASS=28 FAIL=0
  - `tools/test-panel-bg.js`：PASS=9 FAIL=0
  - `tools/test-panel-context-menus.js`：21/0
  - `tools/test-ui-polish.js`：errors=0
  - `tools/test-ux-improvements.js`：7/0
- jsdom 行为验证：A 项（工作区检索）pass=26 fail=0；B 项（文档体检 2.0）pass=27 fail=0；errors=[]。
- C-1/C-2 复验（`%TEMP%\qa_t11_c12.mjs`，20 断言）：原 6 组 + EDGE-01（多行块注释头后 `package` 报 1 基行号 4）+ 7 组边界用例 + C-2 四组全部 PASS，SUMMARY pass=20 fail=0，exit=0；t10 返工临时断言 18 条 PASS=18 FAIL=0；PM 复现命令输出 `[{"rel":"rtl/hdr.sv","line":4}]`（修复前 line:2）。
- cargo（dev profile，`CARGO_PROFILE_DEV_DEBUG=0`，独立 target 目录冷编译）：`cargo check` exit 0（`Finished dev profile [unoptimized] target(s) in 1m 48s`）；`cargo test golden_wraps_existing_stats_baseline` 1 passed / 0 failed；`cargo test manifest_source_stats_counts_lines_and_images` 1 passed / 0 failed。
- R 项：`src-tauri/src/main.rs` 中 `24824` 命中 0；`25796` 命中 :2624 / :2719 / :2844；无新增 `#[tauri::command]`；Node 独立复算文档统计 `lines=973 chars=25796`。
- 范围检查：ui/js diff 新增 `localStorage` 0 条、新增 `invoke(` 0 处；受保护文件 diff 为空。
- 判据：23/23 通过（A-1~A-8、B-1~B-6、C-1~C-4、R-1~R-5）；屏蔽项 0。
- 本轮收口验证（集成阶段，t6）：
  - `Select-String -Path src-tauri/Cargo.toml -Pattern '^version = "1.44.0"'` 命中 Cargo.toml:3
  - `Select-String -Path src-tauri/tauri.conf.json -Pattern '"version": "1.44.0"'` 命中 tauri.conf.json:4
  - `Select-String -Path CHANGELOG.md -Pattern '1.44.0'` 命中顶部新条目
  - `Select-String -Path README.md -Pattern '```mermaid'` 命中 3 处（既有 1 张 + 新增 2 张）
  - 四处版本一致：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目）、`ui/js/app.js:1576` 均为 1.44.0；`ui/js/*.js`、`ui/css/*.css`、`ui/index.html`、`src-tauri/src/*.rs`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 中 `1.43.0` 命中 0
  - `git diff --stat` 仅涉及本阶段 inScope 5 文件 + pm 裁决 R-1.44.0-003 授权的 `ui/js/app.js:1576` 一行与 `src-tauri/Cargo.lock` 版本行一行
- 留待构建/发布阶段（t7）：三级证据①②③（真机窄窗截图、真机含 package 工程、真机大工作区耗时）、全量 `cargo test`、`remote::tests::remote_stdio_end_to_end_with_real_server`（`%TEMP%` 建目录被拒 `Os { code: 5, kind: PermissionDenied, message: "拒绝访问。" }`，环境权限类，延后 release/ops 在可写 `%TEMP%` 复跑登记）。

## 4. 兼容性与已知限制

- 工作区检索只扫描文本扩展名白名单（32 种：md / markdown / txt / v / sv / vh / svh / vhd / vhdl / c / h / cpp / hpp / cc / py / js / ts / rs / json / yaml / yml / toml / ini / csv / tsv / xml / html / css / tcl / f / sdc / xdc），不扫 PDF / 图片 / 二进制；读失败的文件跳过并计数提示。正则逐行匹配、不跨行；上限 1000 个文件 / 200 处命中 / 每文件 20 条，超出截断。焦点在终端时 `Ctrl+Shift+F` 仍为终端内查找。
- 文档体检长列表按每批 50 条展示；导出的 JSON（`{version:1,total,groups:[{key,title,skipped,items:[{tag,section,line,text}]}]}`）与 CSV（表头 `组,标签,位置,内容`）为全量，分页不影响导出。
- Yosys 上游前端仍不支持 SystemVerilog `package`：本版只给出文件与 1 基行号诊断（最多列 5 处，其余折叠为「等 N 处」），需要先移出该文件再综合。
- 本版无新增 Tauri 命令、无新增持久化键；前端改动只涉及既有 `ui/` 静态资源，后端仅测试基线校准。
- 版本位点口径：`site/index.html`、`site/releases.json` 归 ops（t9）更新，t6 不触碰。
- Gitee 仓库附件配额 1 GB：本版上传前附件占用 983,141,141 B（937.60 MiB）；已归档（删除）v1.40.0 安装版与便携版附件（id 4117029 / 4116974，共 175,386,085 B；v1.40.0 资产仍可在 GitHub Releases 下载），上传三资产后仓库附件合计 986,256,877 B（940.57 MiB）。

## 5. 产物清单（实测）

构建环境：Windows x64，VS 2022 BuildTools `vcvars64.bat`，Tauri CLI 2.13.1，`--target x86_64-pc-windows-msvc --bundles nsis`，`CARGO_TARGET_DIR=.tmp-build\tgt`。

构建结果：`Finished `release` profile [optimized] target(s) in 4m 14s`（exit 0）；NSIS 安装器 92.42 MiB（96,911,782 字节）；便携版 zip 共 932 个条目（`tech-writer.exe`、`README.md`、`resources/billion-context/`、`resources/ai-tools/`，保留顶层目录）；暂存目录 930 个文件 / 99,178,458 字节。

| 产物 | 文件名 | 体积（字节） | SHA256 |
| --- | --- | --- | --- |
| 安装版（NSIS） | `TechWriter_1.44.0_x64-setup.exe` | 96,911,782 | `05df2f817f2be89e1cf97393d8e7daa60195b24c1dd6a737d7d503eaf95971a6` |
| 便携版（zip：exe + README + resources/billion-context + resources/ai-tools） | `TechWriter_1.44.0_x64-portable.zip` | 81,589,722 | `e6141752018599d7a2b784c442288a354107192a7c494dd7a5064ec1e4c9595e` |
| 独立可执行文件 | `tech-writer.exe` | 88,712,704 | `138a0455fc8e4a0f47d0b5935d47e57b12aea9fa29034c8719192cd9c9b4ef4d` |
| 校验清单 | `dist/SHA256SUMS-v1.44.0.txt` | 317 | — |
| 发布说明副本 | `dist/RELEASE_NOTES_v1.44.0.md` | 与本文件同文 | — |

`dist/SHA256SUMS-v1.44.0.txt`（3 行，UTF-8 BOM，格式 `sha256  name  bytes`，CRLF）由上述实测值生成；本地文件位于 `dist/TechWriter_1.44.0_x64-setup.exe`、`dist/TechWriter_1.44.0_x64-portable.zip`、`dist/tech-writer.exe`。

复现命令（安装版 + 便携版 + 实测哈希）：

```powershell
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set "CARGO_TARGET_DIR=%CD%\.tmp-build\tgt" && npx --yes @tauri-apps/cli@2.13.1 build --target x86_64-pc-windows-msvc --bundles nsis'
# 将 .tmp-build\tgt\x86_64-pc-windows-msvc\release\tech-writer.exe、README.md、src-tauri\resources\billion-context、src-tauri\resources\ai-tools 放入 .tmp-build\portable-1.44.0 后：
Compress-Archive -Path .tmp-build\portable-1.44.0\* -DestinationPath dist\TechWriter_1.44.0_x64-portable.zip -CompressionLevel Optimal
Get-FileHash -Algorithm SHA256 dist\TechWriter_1.44.0_x64-setup.exe
Get-FileHash -Algorithm SHA256 dist\TechWriter_1.44.0_x64-portable.zip
Get-FileHash -Algorithm SHA256 dist\tech-writer.exe
Get-Item dist\TechWriter_1.44.0_x64-setup.exe, dist\TechWriter_1.44.0_x64-portable.zip, dist\tech-writer.exe | Select-Object Name, Length
```

## 6. 发布记录

- 提交：
  - `efe4b24` `chore(cycle): 1.44.0 每日流水线（调研/需求/前端/后端/测试/发布）`（t6 版本收口 + t3/t4 实现，含 t6 产物与 pm 裁决 R-1.44.0-003 授权的 `ui/js/app.js:1576`、`src-tauri/Cargo.lock` 版本行）
  - `3b25752` `chore(release): 1.44.0 产物清单回填（实测体积与 SHA256）`（§5 实测回填；`dist/SHA256SUMS-v1.44.0.txt`、`dist/RELEASE_NOTES_v1.44.0.md` 入库）
- tag：`v1.44.0` → `3b25752`（已推送 GitHub / Gitee）
- GitHub Release：<https://github.com/xydd945/TechWrite/releases/tag/v1.44.0>
  - 资产（`gh release view v1.44.0 --repo xydd945/TechWrite` 回读）：`TechWriter_1.44.0_x64-setup.exe`（96,911,782 B）、`TechWriter_1.44.0_x64-portable.zip`（81,589,722 B）、`SHA256SUMS-v1.44.0.txt`（317 B），与本地实测一致
- Gitee Release：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.44.0>（release id 1464754）
  - 资产：附件 id 4189963 `TechWriter_1.44.0_x64-setup.exe`（96,911,782 B）、id 4189965 `TechWriter_1.44.0_x64-portable.zip`（81,589,722 B）、id 4189966 `SHA256SUMS-v1.44.0.txt`（317 B），与本地实测一致
  - 配额说明：上传前 Gitee 仓库附件合计 983,141,141 B；已归档（删除）v1.40.0 安装版与便携版附件（id 4117029 / 4116974，共 175,386,085 B）后补传成功；当前仓库附件合计 986,256,877 B（940.57 MiB），v1.40.0 资产仍可在 GitHub Releases 下载
- 下载页：待 ops（t9）将 `site/index.html`、`site/releases.json` 更新至 v1.44.0 并回填实测哈希；v1.40.0 安装版/便携版 Gitee 链接需按归档状态标注
- 发布记录回填提交：本提交（`chore(release): 1.44.0 发布记录回填`），同步 `dist/RELEASE_NOTES_v1.44.0.md` 副本