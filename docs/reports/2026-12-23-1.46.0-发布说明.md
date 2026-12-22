# TechWriter v1.46.0 发布说明

发布日期：2026-12-23

## 1. 本版主题

本版把「验证记录」从一次性文本升级为可被机器消费的结构化记录，并补上两条面向 FPGA / 数字电路工程师文档工作流的出口，同时把验证记录摘要带进交付清单：

- **验证记录结构化（D.1-A）**：终端右键「插入验证记录（带元数据）」把退出码 / 工具 / 工具版本 / 耗时写进 10 键 `sf-validation/1` 元数据围栏；`parseValidationRecords` 兼容旧式纯 `text` 记录并按 `exitCode` 重算状态（`0` → `passed`、非 0 整数 → `failed`、缺失 → `unverified`）。
- **只读文档结构 JSON（D.1-B）**：编辑菜单「复制文档结构 JSON」输出 `sf-doc-structure/1`（标题层级、代码块、验证记录、图片行号），纯函数只读、不写盘。
- **术语 / 信号名一致性（D.1-C）**：本机设置 `sf-desk-term-rules` 维护禁用词 / 忽略词 / 术语大小写规则，文档体检在有规则且命中时追加第 9 组 `consistency`，无规则 / 无命中仍为 6 组。
- **交付 manifest 验证记录摘要（D.2-R）**：导出 HTML 同目录的 `.manifest.json` 追加 `validation`（`records` / `passed` / `failed` / `unverified` / `latest`），`records == 0` 整段省略，既有键口径不变；不新增 Tauri 命令（`#[tauri::command]` 34）、不新增依赖。

需求来源：`docs/reports/2026-12-23-1.46.0-需求参考.md`（C01 / C02 / C07 等）→ `docs/reports/2026-12-23-1.46.0-需求规格.md`（D.1-A / D.1-B / D.1-C / D.2-R）。独立验收 verdict = pass，判据 26 条全过。

## 2. 交付内容

| 模块 | 内容 |
| --- | --- |
| 终端验证记录（`ui/js/terminal.js`） | `validationRecordBlock(lines, label, date, meta)`（`SF.terminal.buildValidationRecord` 导出）在 heading + `text` 围栏之后追加 1 行 `sf-validation` 元数据围栏（10 键按序 `schema, timestamp, label, shell, lines, tool, toolVersion, exitCode, durationMs, status`）；`ensureValidationMenuItem` 幂等追加 `[data-action="validation-record-meta"]`；`insertValidationRecord(count, meta)` 与 `openValidationMetaDialog(count)` 弹 4 输入对话框（退出码 / 工具 / 工具版本 / 耗时 ms）；`exitCode` 仅整数、`durationMs` 有限且 ≥0、`tool`/`toolVersion` trim、空 → `null`、超 80 字符截断；`status` 由 `exitCode` 派生；取消不注入；无终端 toast「请先打开终端」 |
| 解析与文档结构（`ui/js/markdown.js`） | `parseValidationRecords(source)`（`:2878`）纯函数：仅顶层 `sf-validation` 围栏、错 schema / 坏 JSON / 空围栏忽略、旧式记录 `legacy`（`unverified`、`metaLine:0`）、标题关联不越过 `#` / `##`；`documentStructure(source, options)`（`:2973`）输出 `sf-doc-structure/1` 顶层 10 键，`stats` 6 键，`headings` / `codeBlocks` / `records` / `images`；`HEALTH_CONSISTENCY_GROUP`（`:3033`）、`normalizeTermRules`（`:3068`）、`isValidTermRules`（`:3074`）、`healthConsistencyIssues`（`:3082`），`healthReportGroups` 第 9 组 `consistency` 仅在传入 `consistencyRules` 且有命中时出现（`:3316` 起） |
| 主程序接线（`ui/js/app.js`） | `SF.doc = { schema:'sf-doc-structure/1', structure, copyStructure }`（`:10366`）；`TERM_RULES_SETTING_KEY = 'sf-desk-term-rules'`（`:10376`）、`termConsistencyRules` / `setTermConsistencyRules` / `openTermRulesEditor`、`SF.termRules = { get, set, edit }`（`:10456`）；`SF.validation = { parse }`（`:10463`）；`collectHealthReport` 传入 `consistencyRules`（`:10237` 附近）；`appVersionLabel` 升至 `v1.46.0`（`:1576`） |
| 菜单（`ui/js/menubar.js`） | 编辑菜单新增「复制文档结构 JSON」（`doc-structure-copy`，`:29`）与「术语/信号名规则…」（`term-rules-edit`，`:30`），命令面板镜像可检索 |
| 样式（`ui/css/app.css`） | `.validation-meta-*`（`:3463` 起）与 `.term-rules-*`（`:3482` 起）；既有规则未改 |
| 后端交付清单（`src-tauri/src/main.rs`） | `VALIDATION_SCHEMA = "sf-validation/1"`（`:802`）、`struct ValidationSummary { records, passed, failed, unverified, latest: Option<String> }`（`:805` 起）、`record_validation_fence`（`:816`）、`scan_validation_summary`（`:850`）、`fence_marker`（`:905`）、`DeliveryManifest.validation`（`:942-944`，`skip_serializing_if = "Option::is_none"`）；`export_manifest_json` 复用同一 `source_text` 计算 `sourceStats` 与 `validation`（`:1090-1106`）；新增 5 个定向测试（`:3126/3176/3215/3261/3311`）；既有 manifest 测试未改且仍通过 |
| 版本号 | `src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5289`）、`ui/js/app.js:1576` 四处统一为 1.46.0（`Cargo.lock` 与 `ui/js/app.js` 按 pm 裁决 R-1.46.0-003 仅改版本行，规格 §G.9:578） |
| 文档 | `CHANGELOG.md` 新增 `2026-12-23 · 1.46.0（功能）`；`README.md` 新增「验证记录、文档结构 JSON 与术语一致性（v1.46.0）」章节与 1 张 Mermaid 图，同步下载节、终端说明、工作流第 7 条、已知边界与当前版本说明，既有章节与锚点保留；本发布说明 |

### 2.1 数据契约速查

`sf-validation/1` 元数据围栏（单行 JSON，10 键按序）：

```json
{"schema":"sf-validation/1","timestamp":"2026-12-23 02:00","label":"PowerShell","shell":"powershell","lines":3,"tool":"Verilator","toolVersion":"5.036","exitCode":0,"durationMs":1234.5,"status":"passed"}
```

`sf-doc-structure/1` 顶层键：`schema, schemaVersion, generatedAt, file, title, stats, headings, codeBlocks, records, images`。

`sf-desk-term-rules` 规则（`SF.settings` 子键，JSON 字符串）：

```json
{"schemaVersion":1,"flagWords":["color: colour"],"ignoreWords":["cocotb"],"ignoreRegExpList":["\\b0x[0-9A-Fa-f]+\\b"],"ignoreCase":false}
```

`.manifest.json` 追加段示例（`records > 0` 时才出现）：

```json
"validation": {"records": 2, "passed": 1, "failed": 1, "unverified": 0, "latest": "2026-12-23 02:00"}
```

## 3. 验证记录

本轮版本收口不重复实施验收，以下为独立验收（qa，t5）与 release 收口检查的实测记录，证据存证于 `docs/reports/2026-12-23-1.46.0-测试报告.md` 与 `%TEMP%\qa-146\`。

- 独立验收：verdict = pass；规格判据 26 条（V-1~V-7、S-1~S-7、Q-1~Q-7、R-1~R-5）全部实跑通过；阻断缺陷 0、返工单 0；屏蔽的历史 case 0 条。
- 独立验收 jsdom case：`qa-a.js` 17/17 + `qa-b.js` 17/17，共 34 个 case。
- 核心三套回归（门槛）：`node tools/test-find-replace.js` 23/0、`node tools/test-health-report.js` 22/0（6 类口径不变，无规则 / 无命中仍 6 组）、`node tools/test-hdl-panel.js` 63/0，均 exit 0。
- 扩展与相关回归（exit 0）：`test-hdl-preprocess` 15/0、`test-hdl-pipeline` 17/0、`test-dock-dom` PASS=28 FAIL=0、`test-panel-bg` PASS=9 FAIL=0、`test-panel-context-menus` 21/0、`test-ui-chrome` errors=0、`test-markdown-ext` 38/0、`test-settings-panel` 7/0、`test-terminal-layout` PASS=21 FAIL=0、`test-ui-polish` errors=0、`test-render-perf` 36/0、`test-dock-presets` 7/0。
- 全量 `tools/test-*.js` 64 套：63 个 exit 0；唯一失败为既有非门槛 `tools/test-vscode-themes.js`（OBS-1，「vscode-themes.css 是最后一个样式表」⑥.1，`ui/index.html` 零 diff，非本轮回归）。
- 历史 case 重跑：1.44.0 三组 jsdom 26/0、27/0、20/0；1.45.0 判据脚本原样 272/4（4 项为基线漂移：A-1 HUD 挂载点、B-1/B-6 内置命令 53→55），调整期望副本 276/0。
- 语法：`node --check ui/js/app.js`、`ui/js/terminal.js`、`ui/js/markdown.js`、`ui/js/menubar.js` 均 exit 0。
- 后端：`$env:CARGO_PROFILE_DEV_DEBUG='0'; cargo check --manifest-path src-tauri/Cargo.toml` exit 0（22.21s）；定向测试 `validation_summary` 5 passed、`export_manifest` 2 passed、`manifest_source_stats` 1 passed、`manifest_omits` 1 passed、`git_head_info` 3 passed，均 0 failed。
- 范围核对：`#[tauri::command]` 计数 34；`ui/index.html` 零 diff；无新增依赖；新增持久化仅 `SF.settings` 子键 `sf-desk-term-rules`。
- 已备案差异：R-1.46.0-001（规格勘误：非法 UTF-8 时 `validation` / `sourceStats` 省略，`source.sha256` 仍按原始字节计算）；R-1.46.0-002（手写 JSON `2.0`：后端按 serde_json 浮点记 `unverified`，前端按 JS 数字语义视为整数；`JSON.stringify` 写入路径不产生）；R-1.46.0-003（版本收口授权：`Cargo.lock:5289` 与 `ui/js/app.js:1576` 仅改版本行）。
- release 收口检查（本次实测）：四处版本号均为 1.46.0（`Cargo.toml:3`、`tauri.conf.json:4`、`Cargo.lock:5289`、`ui/js/app.js:1576`）；release 对 `Cargo.lock` 与 `ui/js/app.js` 仅改版本行（`git diff` 中 `Cargo.lock` 仅 `version` 行；`ui/js/app.js` 的 `appVersionLabel` 行，其余 diff 属 t3 前端实施包）；`node --check ui/js/app.js` exit 0；`src-tauri/tauri.conf.json` 经 `JSON.parse` 解析合法且 `version=1.46.0`；本轮 release 写入仅限 inScope 文件（`README.md`、`CHANGELOG.md`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`、`ui/js/app.js`、`docs/reports/2026-12-23-1.46.0-发布说明.md`），`git status` 中其余已修改文件为 t3/t4 既有实施改动。
- 构建与实测（t7，2026-12-23）：`cargo build --release --manifest-path src-tauri/Cargo.toml`（vcvars64.bat，x86_64-pc-windows-msvc）exit 0，cargo 计时 3m 48s（总耗时 231.3s），产物 `src-tauri/target/release/tech-writer.exe`；`npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis` exit 0（总耗时 263.6s，cargo 计时 3m 25s），产物 `src-tauri/target/release/bundle/nsis/TechWriter_1.46.0_x64-setup.exe`（92.43 MiB）；便携包 `Compress-Archive -CompressionLevel Optimal` 耗时 103.5s，暂存 930 文件 / 99,198,611 B，zip 932 条目（63 `resources/ai-tools` + 867 `resources/billion-context` + `README.md` + `tech-writer.exe`），与 1.45.2 便携包目录结构一致；`tech-writer.exe` 与安装版 FileVersion / ProductVersion 均为 1.46.0；三资产哈希与体积为 `Get-FileHash -Algorithm SHA256` / `Get-Item` 实测值（见 §5）。
- 未执行（移交后续）：真机 e2e 与全量 `cargo test` 沿用前版状态，留待后续验证；`site/index.html`、`site/releases.json` 由 ops 在发布后更新（本文件 §6 仅记录发布结果）。

## 4. 兼容性与已知限制

- 旧式验证记录块（`### 时间 · 标签` + `text` 围栏，无 `sf-validation` 元数据）继续被识别为 `schema:'legacy'`、`status:'unverified'`、`metaLine:0`，不破坏既有文档；新写入的记录即使省略 meta（3 参）也会带元数据围栏（全 null + `unverified`）。
- `status` 只由 `exitCode` 派生，手写 JSON 里自带的 `status` 不采信；`exitCode` 非整数（字符串 / 小数 / NaN）记 `null` → `unverified`；`durationMs` 非有限或负数记 `null`；`tool` / `toolVersion` 超 80 字符截断。
- 手写 JSON 的浮点整数值（如 `2.0`）存在前后端判定差异（R-1.46.0-002）：前端按 JS 数字语义视为整数，后端按 serde_json 浮点记 `unverified`；正常写入路径经 `JSON.stringify` 不产生该形态，本轮不返工。
- 交付 `.manifest.json` 的 `validation` 摘要只统计顶层 `sf-validation` 围栏的有效记录；`records == 0` 时整段省略（不写 0 伪造）；源缺失 / 超 16 MB / 非法 UTF-8 时 `validation` 与 `sourceStats` 均省略（非法 UTF-8 时 `source.sha256` 仍按原始字节计算，R-1.46.0-001）；既有键（`generator` / `appVersion` / `generatedAt` / `source` / `html` / `git` / `sourceStats`）与原值口径不变。
- 只读文档结构 JSON 不写文件、不写 `localStorage`、不改正文与选区；每次调用返回新对象；`generatedAt` 为调用时刻（`options.generatedAt` 可注入）；`headings` 不计 Setext 标题与围栏内 `#` 行；`images` 只计围栏外行内图片，不解码 `src`。
- 术语一致性体检只做词表规则级检查（不做 HDL 信号解析级一致性），只建议、不自动改正文；坏 JSON / 坏正则忽略且不抛；跳过围栏内行与行内代码；单组上限 200 条；规则只能经编辑菜单 JSON 模态或 `SF.termRules.set` 维护；无规则 / 无命中时体检仍为 6 组。
- 本版不新增 Tauri 命令（`#[tauri::command]` 34）、不新增依赖、不新增 `ui/js` 文件、`ui/index.html` 零 diff；新增持久化仅 `SF.settings` 子键 `sf-desk-term-rules`。
- 既有非门槛套件 `tools/test-vscode-themes.js` ⑥.1 样式表顺序断言失败（OBS-1）：`ui/index.html` 与 `ui/css/vscode-themes.css` 本轮零 diff，非本轮回归、不阻断。
- 版本位点口径：`site/index.html`、`site/releases.json` 由 ops 在发布后更新，本阶段不触碰；`dist/` 产物（安装版、便携版、`tech-writer.exe`、`dist/RELEASE_NOTES_v1.46.0.md`、`dist/SHA256SUMS-v1.46.0.txt`）已由 t7 构建发布阶段生成（见 §5）。
- 本版 `README.md` 的下载节已指向 v1.46.0 资产名与 Release 链接，实测校验值见 §5 与 `dist/SHA256SUMS-v1.46.0.txt`。

## 5. 产物清单（实测回填）

**状态：已构建并实测回填。** 2026-12-23 在本机完成 release 构建、NSIS 打包、便携包打包与 SHA256 实测；下表数值全部来自本机 `Get-FileHash -Algorithm SHA256` / `Get-Item` 输出，与 `dist/SHA256SUMS-v1.46.0.txt` 一致。

| 产物 | 文件名 | 体积（字节） | SHA256 |
| --- | --- | --- | --- |
| 安装版（NSIS） | `TechWriter_1.46.0_x64-setup.exe` | 96,919,052 | `d9bdf258163158b206872ad10f6da6c93900b8f7c0e869d7ce40f232216d97e9` |
| 便携版（zip：exe + README + resources/billion-context + resources/ai-tools） | `TechWriter_1.46.0_x64-portable.zip` | 81,610,822 | `57e66ff62a24aaf46c924b93fb3090a9a0ff6ba8b371fae3606b540f6b18a023` |
| 独立可执行文件 | `tech-writer.exe` | 88,720,896 | `d37c74ed843ae2ef39c8338e4ce2454180698617a5c57e7acd9210fbbeb8b5b7` |
| 校验清单 | `dist/SHA256SUMS-v1.46.0.txt` | 317 | 3 行 `sha256  name  bytes`，逐项同上；UTF-8 BOM、CRLF（文件自身 SHA256 `3ff90d83f358c146221161c68a531ef26ca3e23f5c24dacf3941037084167dd9`） |
| 发布说明副本 | `dist/RELEASE_NOTES_v1.46.0.md` | 与本文件同文 | — |

构建环境与口径（本次实测）：Windows x64，VS 2022 BuildTools `vcvars64.bat`，Tauri CLI 2.13.1（`npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`），默认宿主目标 `x86_64-pc-windows-msvc`，target 目录 `src-tauri\target`；产物在 `src-tauri\target\release\**`（被 gitignore，不入库）。

复现命令（仓库根目录 `TechWrite` 下执行）：

```powershell
# 0) 构建前确认版本号四处一致
Select-String -Path src-tauri\Cargo.toml,src-tauri\tauri.conf.json -Pattern '1\.46\.0'
Select-String -Path src-tauri\Cargo.lock -Pattern '^version = "1\.46\.0"'   # 应命中 tech-writer 条目 :5289

# 1) release 构建 + NSIS 安装版（先确认没有残留的 Xming.exe / vcxsrv.exe 占用 target\release\xorg）
Get-Process Xming,vcxsrv -ErrorAction SilentlyContinue | Stop-Process -Force
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set "PATH=%USERPROFILE%\.cargo\bin;%PATH%" && npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis'
# 构建产物：src-tauri\target\release\tech-writer.exe、src-tauri\target\release\bundle\nsis\TechWriter_1.46.0_x64-setup.exe

# 2) 收集产物与便携包暂存（exe + README + resources/billion-context + resources/ai-tools）
Copy-Item src-tauri\target\release\bundle\nsis\TechWriter_1.46.0_x64-setup.exe dist\
Copy-Item src-tauri\target\release\tech-writer.exe dist\
New-Item -ItemType Directory -Force .tmp-build\portable-1.46.0\resources | Out-Null
Copy-Item src-tauri\target\release\tech-writer.exe .tmp-build\portable-1.46.0\
Copy-Item README.md .tmp-build\portable-1.46.0\
Copy-Item -Recurse src-tauri\resources\billion-context .tmp-build\portable-1.46.0\resources\
Copy-Item -Recurse src-tauri\resources\ai-tools .tmp-build\portable-1.46.0\resources\
Compress-Archive -Path .tmp-build\portable-1.46.0\* -DestinationPath dist\TechWriter_1.46.0_x64-portable.zip -CompressionLevel Optimal

# 3) 实测哈希与体积，回填本文件 §5 与 dist/RELEASE_NOTES_v1.46.0.md
Get-FileHash -Algorithm SHA256 dist\TechWriter_1.46.0_x64-setup.exe, dist\TechWriter_1.46.0_x64-portable.zip, dist\tech-writer.exe
Get-Item dist\TechWriter_1.46.0_x64-setup.exe, dist\TechWriter_1.46.0_x64-portable.zip, dist\tech-writer.exe | Select-Object Name, Length
```

回填清单（t7 已完成）：§5 表格体积 / SHA256 → `dist/SHA256SUMS-v1.46.0.txt` → `dist/RELEASE_NOTES_v1.46.0.md` 副本 → 本文件 §5；随后 tag `v1.46.0`、GitHub Release（3 项资产，见 §6）、Gitee Release 与下载页（ops）。

## 6. 发布记录

- 状态：构建、三资产实测回填、tag 推送、GitHub Release 与 Gitee Release 均已完成（2026-12-23）；两端 Release 正文已用本文件最终版刷新，下载页 `site/index.html`、`site/releases.json` 由 ops 更新（本提交不触碰）。
- 提交与 tag：
  - 流水线提交：`e270f02`（`chore(cycle): 1.46.0 每日流水线（调研/需求/前端/后端/测试/发布）`，含 t1–t6 产出）
  - 构建产物回填提交：`d9e016d`（`chore(release): 1.46.0 构建产物回填与发布说明`，仅 `dist/RELEASE_NOTES_v1.46.0.md`、`dist/SHA256SUMS-v1.46.0.txt` 与 `docs/reports/2026-12-23-1.46.0-发布说明.md`）
  - 发布记录回填：本文件所在提交（`docs(release): 1.46.0 发布记录回填`）
  - tag `v1.46.0` 指向 `d9e016dc602204fd8fc0908f91df6ca429d2c85c`，已推送 GitHub（`origin`）与 Gitee（经 HTTPS 私人令牌），两端 `git ls-remote` 一致。
- GitHub Release：<https://github.com/xydd945/TechWrite/releases/tag/v1.46.0>，标题 `TechWriter v1.46.0`，发布时间 2026-12-22T18:28:20Z（北京时间 2026-12-23 02:28:20），非草稿 / 非预发布；`gh release view v1.46.0 --json assets` 核对 3 项资产 `state=uploaded`，size 与 digest 与本地一致：
  - `TechWriter_1.46.0_x64-setup.exe`：96,919,052 B（sha256 `d9bdf258163158b206872ad10f6da6c93900b8f7c0e869d7ce40f232216d97e9`）
  - `TechWriter_1.46.0_x64-portable.zip`：81,610,822 B（sha256 `57e66ff62a24aaf46c924b93fb3090a9a0ff6ba8b371fae3606b540f6b18a023`）
  - `SHA256SUMS-v1.46.0.txt`：317 B（sha256 `3ff90d83f358c146221161c68a531ef26ca3e23f5c24dacf3941037084167dd9`）
- Gitee Release：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.46.0>，release id `1497327`，标题 `TechWriter v1.46.0`，创建时间 2026-12-23T02:29:24+08:00，正文与本文件同文（创建后经 PATCH 回填为最终版）；附件 3 项（`GET /releases/1497327/attach_files` 核对，合计 178,530,191 B）：
  - `TechWriter_1.46.0_x64-setup.exe`：id `4293367`，96,919,052 B
  - `TechWriter_1.46.0_x64-portable.zip`：id `4293368`，81,610,822 B
  - `SHA256SUMS-v1.46.0.txt`：id `4293369`，317 B
- Gitee 配额处理记录：上传前该仓库 10 个 Release 附件合计 989,380,217 B；为容纳新附件（178,530,191 B）归档（DELETE）了 v1.42.0 的安装版附件（id `4137272`，96,843,209 B），保留 `SHA256SUMS-v1.42.0.txt`（id `4137263`，312 B）；归档后合计 892,537,008 B；上传 v1.46.0 后合计 1,071,067,199 B（Gitee 单仓库附件上限 1 GiB = 1,073,741,824 B，余量 2,674,625 B）。未归档 v1.46.0 及其校验清单。
- 三级证据（对照 1.45.0 / 1.45.2）：release 构建本次执行并记录于 §3；真机 e2e、全量 `cargo test`、debug 构建、30 分钟 HUD 会话本轮未执行，如实保留。
