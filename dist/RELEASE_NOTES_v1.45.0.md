# TechWriter v1.45.0 发布说明

发布日期：2026-12-20

## 1. 本版主题

本版把 1.44.0 挂账的三个可见入口继续做深，并修掉一处交付清单丢提交号的问题，面向 FPGA / 数字电路工程师的日常文档与交付收口：

- **性能 HUD 2.0**：7 个渲染调度任务（`preview` / `outline` / `count` / `sections` / `termMarks` / `listmap` / `codeHighlight`）的耗时自动归因到长帧（`dt > 50ms`）；HUD 新增 `.perf-top` 首因（`· 首因 preview 70ms`，无归因 `· 首因 —`）与「基线」按钮，点击复制整 app 会话基线 JSON（`schema: 'sf-perf-session/1'`，含 fps / 长帧 / p95 / 最差 / 平均、`longTop` 首因排行、任务聚合、文档路径与字数、版本号）。`SF.perfHud` 在既有 8 键上新增 `noteTask` / `tasks` / `session` / `reset` / `copySession`；仅内存聚合（标签上限 32、单帧缓冲 64 条、采样 240 帧），不新增 rAF / 定时器调用点，不写 `localStorage`。
- **命令面板 2.0**：`Ctrl+Shift+P` 命令面板支持**固定 / 最近 / 别名**（`sf-desk-cmd-pins` 上限 12、`sf-desk-cmd-recent` 上限 8、`sf-desk-cmd-aliases` 别名 trim 后 ≤40 字符，经 `SF.settings` 存于本机 `sf-desk-settings`）；空查询排序「固定 → 最近 → 其余」，非空查询保持原顺序并按别名字串追加匹配；行结构升级为可容纳 `.cp-pin`（★/☆ 固定）与 `.cp-alias-btn` / `input.cp-alias-input`（Enter / blur 提交、Esc 取消）的 `div.cp-item[role="option"]`，`Ctrl+Enter` 固定当前行；新增 `SF.cmdPalette.run(id)` 统一调用口，并接入本地插件贡献的命令（`plugin.<pluginId>.<cmdId>`，`group:'插件'`）。
- **能力清单 2.0 + 本地插件注册表**：新增 `window.SF.plugins`（`API_VERSION='1'`、`register` / `list` / `setEnabled` / `commands` / `manifest`），`register` 校验并规范化描述符（失败返回 `null` 且不部分注册），`list()` 返回不含 `run` 的只读副本并按 id 升序，`setEnabled` 持久化到 `sf-desk-plugins` 并派发 `sf:plugins-changed`，`manifest()` 输出 `{schema:'sf-plugins/1',apiVersion:'1',count,enabled,plugins}`；设置 →「能力」页新增插件分区（摘要、插件行、启用开关、「复制插件清单（JSON）」），既有 17 个面板行（`.ability-row`）与 `SF.dock.abilityAudit()` 不回归。只做**本地注册**，不含插件市场 / 远程安装。
- **linked worktree 下导出清单的 Git 提交解析（修复）**：`git_head_info` 在 linked worktree 下先按 worktree gitdir 的 `commondir` 解析 common dir，再从 common dir 读取 HEAD 引用（松散引用 / `packed-refs`），未命中时回退原路径；导出 HTML 同目录的 `.manifest.json` 中 `git.commit` 不再为 `null`。不新增 Tauri 命令、不新增依赖、manifest JSON 字段不变。
- **版本收口**：`src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目 `:5288-5289`）、`ui/js/app.js:1576`（`var appVersionLabel = 'v1.45.0';`）四处统一为 1.45.0；其中 `Cargo.lock` 与 `ui/js/app.js` 两处按 pm 裁决 **R-1.45.0-002** 版本位点收口授权，仅版本行改动。
- **README / CHANGELOG**：README 新增「性能归因、命令面板 2.0 与本地插件（v1.45.0）」章节与 1 张 Mermaid 图（长帧归因与会话基线数据流），同步 v1.45.0 功能说明、快捷键与下载链接，既有章节与锚点保留；CHANGELOG 顶部新增 `2026-12-20 · 1.45.0` 条目。`site/index.html`、`site/releases.json` 归 ops（t9）按 t8 实测数据更新。

## 2. 交付内容

| 模块 | 内容 |
| --- | --- |
| 性能 HUD 2.0（D.1-A） | `ui/js/app.js`：HUD 块（:8220 起）新增 `noteTask` / `tasks` / `session` / `reset` / `copySession` 并挂到 `SF.perfHud`（8 个既有键 + 5 个新键）；7 处调度经 `perfDebounce` / `perfIdleDebounce` 量取 `performance.now()` 耗时；`.perf-top` 首因（`data-task` / `data-ms`）、`.perf-session-btn`「基线」按钮；`ui/css/app.css:3336` 起对应样式 |
| 命令面板 2.0（D.1-B） | `ui/js/menubar.js`：pins / recent / aliases 持久化与 `run(id)` / `pin` / `pins` / `recent` / `alias` / `aliasOf`；`filter('')` 排「固定 → 最近 → 其余」；行 DOM `div.cp-item[role="option"]` + `.cp-pin` / `.cp-alias-btn` / `.cp-alias-input`；`appendPluginCommands()` 接入 `SF.plugins.commands()`；`ui/css/app.css:3388` 起 palette 追加规则 |
| 能力清单 2.0 + 本地插件注册表（D.1-C） | `ui/js/dock.js:2609-2840`：`SF.plugins`（`API_VERSION='1'`、`STORE_KEY='sf-desk-plugins'`，六成员导出）；`ui/js/app.js:8111-8217`：`renderPluginBlock()` 渲染 `.plugin-block` / `.plugin-summary` / `.plugin-empty` / `.plugin-row` / `.plugin-copy` 并监听 `sf:plugins-changed`；`SF.ability` 导出；`ui/css/app.css:3352` 起插件样式 |
| linked worktree Git 提交解析（D.2-R） | `src-tauri/src/main.rs:907-921`：新增私有 helper `git_common_dir(git_dir: &Path) -> Option<PathBuf>`（读 `gitdir/commondir`、trim、空 → `None`、相对按 gitdir 解析、绝对直接用）；`:937-939`：`git_head_info` 先 `git_common_dir(&git_dir).and_then(\|common_dir\| read_git_ref(&common_dir, ref_name)).or_else(\|\| read_git_ref(&git_dir, ref_name))`；新增 3 个单测（`:3034` / `:3108` / `:3185`）与 `non_git_temp_dir` helper（`:3092`） |
| 版本号 | `src-tauri/Cargo.toml:3`、`src-tauri/tauri.conf.json:4`、`src-tauri/Cargo.lock`（`tech-writer` 条目，裁决 R-1.45.0-002）、`ui/js/app.js:1576`（裁决 R-1.45.0-002） |
| 文档 | `CHANGELOG.md` 新增 `2026-12-20 · 1.45.0` 条目；`README.md` 新增 1 张 Mermaid 图（总计 4 处 ` ```mermaid `）、同步 v1.45.0 功能与下载节；本发布说明 |
| 需求 / 测试报告 | `docs/reports/2026-12-20-1.45.0-需求规格.md`（26 条判据 A/B/C/R）、`docs/reports/2026-12-20-1.45.0-测试报告.md`（QA 独立验收 verdict=pass） |

## 3. 验证记录

以下验证取自 `docs/reports/2026-12-20-1.45.0-测试报告.md`（QA t5 实测，全部 debug 口径，`CARGO_PROFILE_DEV_DEBUG=0`，基线 HEAD `747fe58`）、t6 集成阶段实测与 t8 发布阶段 release 构建 / 打包实测。

- 判据：26/26 通过（A-1~A-7 性能 HUD 2.0、B-1~B-7 命令面板 2.0、C-1~C-7 能力清单 2.0 + 本地插件注册表、R-1~R-5 linked worktree Git 提交解析）；B-4 按 pm 裁决 R-1.45.0-001 的期望序列核对；屏蔽项 0；缺陷阻断 0。
- 三套核心回归（基线不降）：`tools/test-find-replace.js` 通过 23 / 失败 0；`tools/test-health-report.js` 通过 22 / 失败 0；`tools/test-hdl-panel.js` 通过 63 / 失败 0。
- 扩展回归：`tools/test-hdl-preprocess.js` 15/0；`tools/test-hdl-pipeline.js` 17/0；`tools/test-dock-dom.js` `SUITES=1 PASS=28 FAIL=0`；`tools/test-panel-bg.js` `PASS=9 FAIL=0`；`tools/test-panel-context-menus.js` 21/0；`tools/test-ui-polish.js` `errors=0`。
- 判据 jsdom 独立验收：A 项 PASS=91 FAIL=0、B 项 PASS=97 FAIL=0、C 项 PASS=88 FAIL=0，`TOTAL PASS=276 FAIL=0`，exit 0。
- 历史 1.44.0 case 重跑：A 26/0、B 27/0、C 20/0，屏蔽项 0。
- 语法检查：`node --check` 对 `ui/js/app.js`、`ui/js/dock.js`、`ui/js/menubar.js` 均 exit 0。
- cargo（dev profile）：`cargo check` exit 0；`cargo test git_head_info` 3 passed / 0 failed；R-1 / R-3 / R-5 定向测试各 1 passed / 0 failed。
- 全量 63 个 `tools/test-*.js`：62 个 exit 0；唯一非 0 为既有非门槛 `test-vscode-themes.js` ⑥.1（样式表顺序断言，`ui/index.html` 零 diff，记 OBS-1，非阻断）。
- 作用域合规：实施阶段仅 5 个代码文件改动（`src-tauri/src/main.rs`、`ui/css/app.css`、`ui/js/app.js`、`ui/js/dock.js`、`ui/js/menubar.js`）；禁改路径 0 diff；`#[tauri::command]` 34 = 34；无新增工具断言 / CDN；t6 仅改 inScope 内版本行与文档。
- 发布构建与打包（t8 实测，2026-12-20）：VS 2022 BuildTools `vcvars64.bat` + Tauri CLI 2.13.1 `npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`，release profile 构建耗时 **4m10s、exit 0**；产出 `src-tauri\target\release\tech-writer.exe`（88,719,872 B）与 NSIS 安装包 `TechWriter_1.45.0_x64-setup.exe`（96,919,483 B，日志记 92.43 MiB）；便携包暂存 930 个文件 / 99,190,291 B，经 `Compress-Archive -CompressionLevel Optimal` 打包为 `TechWriter_1.45.0_x64-portable.zip`（81,599,495 B）；体积与 SHA256 由 `Get-FileHash` / `Get-Item` 实测回填 §5，`dist/SHA256SUMS-v1.45.0.txt` 317 字节（UTF-8 BOM、CRLF、3 行）。
- 本轮收口验证（集成阶段，t6）：
  - `Select-String -Path src-tauri/Cargo.toml -Pattern '^version = "1.45.0"'` 命中 `Cargo.toml:3`
  - `Select-String -Path src-tauri/tauri.conf.json -Pattern '"version": "1.45.0"'` 命中 `tauri.conf.json:4`
  - `Select-String -Path src-tauri/Cargo.lock -Pattern 'name = "tech-writer"' -Context 0,1` 命中 `:5288` 条目、`:5289` 为 `version = "1.45.0"`；`Select-String -Path src-tauri/Cargo.lock -Pattern '1\.44\.0'` 0 命中
  - `Select-String -Path ui/js/app.js -Pattern "var appVersionLabel = 'v1\.45\.0';"` 命中 `ui/js/app.js:1576`
  - `Select-String -Path CHANGELOG.md -Pattern '1.45.0'` 命中顶部新条目
  - `Select-String -Path README.md -Pattern '```mermaid'` 命中 4 处（既有 3 张 + 新增 1 张）
  - `git diff --stat` 仅涉及 t6 inScope 文件（`README.md`、`CHANGELOG.md`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.lock`、`ui/js/app.js` 版本行、`docs/reports/2026-12-20-1.45.0-发布说明.md`）与本轮既有实施改动；t6 未做 git commit / tag / push
- 三级证据（《规格》§E.1.5，见测试报告 §6，未在本阶段执行，**不写作「已通过」**，留待构建 / 发布阶段登记）：
  1. 真机 HUD：`docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md`（337,828 B）编辑 30 分钟的 fps / 长帧 / 首因截图与「基线」复制的 session JSON 样例；
  2. 真机命令面板：固定 / 最近 / 别名 + 插件命令的键鼠操作与 `.cp-foot` 文案截图；
  3. 真机插件页：勾选 / 取消插件开关、复制清单 JSON 的剪贴板内容（`schema:'sf-plugins/1'`）；
  4. 真实 Git worktree 仓库导出 HTML 的 `.manifest.json` 中 `git.commit` 为非空 40 位 hex；
  5. 全量 `cargo test` 与 release 构建：release 构建已在 t8 执行（exit 0，4m10s，见上条）；全量 `cargo test` 结果以测试报告 §6 记录为准。

## 4. 兼容性与已知限制

- 性能 HUD 2.0 的归因与会话基线只在内存聚合，不落盘、不写 `localStorage`；标签上限 32、单帧缓冲 64 条、采样 240 帧；`session()` 的 fps / p95 等数值在 jsdom 中以受控 rAF 时间戳验证，真机 30 分钟指标属三级证据。
- 命令面板：固定上限 12、最近上限 8、别名 trim 后 ≤40 字符；空查询才启用「固定 → 最近 → 其余」排序，非空查询保持 `commandList()` 原顺序（别名只作为命中条件）；`SF.settings` 缺失时降级为内存态。
- 本地插件注册表：只接受本机 `register()` 注册，不含插件市场 / 远程安装；`apiVersion` 仅 `'1'`；`id` 规则 `/^[a-z][a-z0-9._-]{2,47}$/`；描述符校验失败返回 `null` 且不部分注册；插件贡献的 `panels` / `exporters` / `healthRules` / `searchProviders` / `aiProviders` 数组只保存并计数，不执行。
- linked worktree Git 提交解析：只影响 `git_head_info` 的引用读取路径（先 common dir，未命中回退原 worktree gitdir）；不改 manifest JSON 结构、不新增 Tauri 命令与依赖；需要真实 worktree 仓库非空 `git.commit` 的端到端佐证归三级证据。
- 本版无新增 Tauri 命令（`#[tauri::command]` 34 = 34）、无新增 Rust 依赖、无新增 `ui/js/*.js` 文件、`ui/index.html` 零 diff；前端改动只涉及既有 `ui/` 静态资源。
- 既有非门槛套件 `tools/test-vscode-themes.js` ⑥.1 样式表顺序断言失败（OBS-1）：`ui/index.html` 与 `ui/css/vscode-themes.css` 本轮均零 diff，非本轮回归，不阻断。
- 版本位点口径：`site/index.html`、`site/releases.json` 归 ops（t9）更新，t6 不触碰；`README.md` / `CHANGELOG.md` 的版本号说明归 t6 inScope。

## 5. 产物清单（t8 实测回填）

**状态：已构建并实测回填。** 2026-12-20 由 t8 发布阶段在本机完成 release 构建、NSIS 打包、便携包打包与 SHA256 实测；下表数值全部来自本机 `Get-FileHash` / `Get-Item` 输出，与 `dist/SHA256SUMS-v1.45.0.txt` 一致。

| 产物 | 文件名 | 体积（字节） | SHA256 |
| --- | --- | --- | --- |
| 安装版（NSIS） | `TechWriter_1.45.0_x64-setup.exe` | 96,919,483 | `25377d10ca4625f51261d017a50393f92e9ae1fdeb824902c170c94248794a2c` |
| 便携版（zip：exe + README + resources/billion-context + resources/ai-tools） | `TechWriter_1.45.0_x64-portable.zip` | 81,599,495 | `a7489c5f635230d8dd4065112c22c042f1599e85928bfd244540c632326382b1` |
| 独立可执行文件 | `tech-writer.exe` | 88,719,872 | `7c3bc9c41f4c4db8df93866d03ede931d151685980b9691508e7c8802ef4970c` |
| 校验清单 | `dist/SHA256SUMS-v1.45.0.txt` | 317 | 3 行 `sha256  name  bytes`，逐项同上；UTF-8 BOM、CRLF |
| 发布说明副本 | `dist/RELEASE_NOTES_v1.45.0.md` | 与本文件同文 | — |

构建环境与口径（实测所用）：Windows x64，VS 2022 BuildTools `vcvars64.bat`，Tauri CLI 2.13.1（`npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis`），未设 `--target`（默认宿主目标 `x86_64-pc-windows-msvc`），默认 target 目录 `src-tauri\target`（未使用 `CARGO_TARGET_DIR` 重定向）。

复现命令（安装版 + 便携版 + 实测哈希回填，仓库根目录 `TechWrite` 下执行）：

```powershell
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul && set "PATH=%USERPROFILE%\.cargo\bin;%PATH%" && npx --yes @tauri-apps/cli@2.13.1 build --bundles nsis'
# 构建产物：src-tauri\target\release\tech-writer.exe、src-tauri\target\release\bundle\nsis\TechWriter_1.45.0_x64-setup.exe
Copy-Item src-tauri\target\release\bundle\nsis\TechWriter_1.45.0_x64-setup.exe dist\
Copy-Item src-tauri\target\release\tech-writer.exe dist\
# 将 tech-writer.exe、README.md、src-tauri\resources\billion-context、src-tauri\resources\ai-tools 放入 .tmp-build\portable-1.45.0（发布包为 930 个文件 / 99,190,291 B）后：
Compress-Archive -Path .tmp-build\portable-1.45.0\* -DestinationPath dist\TechWriter_1.45.0_x64-portable.zip -CompressionLevel Optimal
Get-FileHash -Algorithm SHA256 dist\TechWriter_1.45.0_x64-setup.exe, dist\TechWriter_1.45.0_x64-portable.zip, dist\tech-writer.exe
Get-Item dist\TechWriter_1.45.0_x64-setup.exe, dist\TechWriter_1.45.0_x64-portable.zip, dist\tech-writer.exe | Select-Object Name, Length
```

回填记录：`dist/SHA256SUMS-v1.45.0.txt` 已按上一版格式 `sha256  name  bytes`（3 行，UTF-8 BOM，CRLF，317 字节）由上述实测值生成；本文件 §5 表格与 `dist/RELEASE_NOTES_v1.45.0.md` 副本为同文回填；`Cargo.lock` 仍为 1.45.0。

## 6. 发布记录

- 状态：构建、实测哈希回填、tag 推送、GitHub Release 与 Gitee Release 均已完成（t8，2026-12-20）；下载页待 ops（t9）。
- 提交与 tag：
  - t7 中间提交：`987a13f`（`chore(cycle): 1.45.0 每日流水线（调研/需求/前端/后端/测试/发布）`）
  - t8 产物 / 发布说明回填提交：`f80b168`（`chore(release): 1.45.0 构建产物与发布说明回填`，仅 `docs/reports/2026-12-20-1.45.0-发布说明.md`、`dist/SHA256SUMS-v1.45.0.txt`、`dist/RELEASE_NOTES_v1.45.0.md`）
  - 发布记录提交：本文件所在提交（`docs(release): 1.45.0 发布记录回填`，只更新本文件 §6 列表项与 `dist/RELEASE_NOTES_v1.45.0.md` 副本）
  - tag `v1.45.0` 指向 `f80b168`，已推送 GitHub（`origin`）与 Gitee（`gitee`），两端 `git ls-remote --tags` 均为 `f80b1685fd5fb767363c7509826448e2b9b094e3`
- GitHub Release：<https://github.com/xydd945/TechWrite/releases/tag/v1.45.0>，标题 `TechWriter v1.45.0`，发布时间 2026-12-20T13:18:43Z，非草稿 / 非预发布；`gh release view v1.45.0 --json assets` 核对 3 项资产 `state=uploaded`：
  - `TechWriter_1.45.0_x64-setup.exe`：96,919,483 B
  - `TechWriter_1.45.0_x64-portable.zip`：81,599,495 B
  - `SHA256SUMS-v1.45.0.txt`：317 B
- Gitee Release：<https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.45.0>，release id `1485004`，标题 `TechWriter v1.45.0`，正文与本文件同文；附件 3 项（`GET /releases/1485004/attach_files` 核对，合计 178,519,295 B）：
  - `TechWriter_1.45.0_x64-setup.exe`：id `4252905`，96,919,483 B
  - `TechWriter_1.45.0_x64-portable.zip`：id `4252935`，81,599,495 B
  - `SHA256SUMS-v1.45.0.txt`：id `4252936`，317 B
- Gitee 配额处理记录：上传前该仓库 7 个历史 Release 附件合计 986,256,877 B，为容纳新附件（178,519,295 B）归档了 v1.41.0 的 2 个旧附件（setup id `4134355` 97,321,323 B、portable id `4134361` 78,160,486 B，均 DELETE 成功），归档后合计 810,775,068 B；上传 v1.45.0 后合计 989,294,363 B。未归档 v1.45.0 及他版 SHA256SUMS。
- 下载页：`site/index.html`、`site/releases.json` 待 ops（t9）按本文件 §5 实测数据更新至 v1.45.0（当前仍为 v1.44.0）。
- 三级证据（《规格》§E.1.5）：release 构建已在 t8 执行并记录于 §3；真机 HUD / 命令面板 / 插件页 / worktree 端到端与全量 `cargo test` 以测试报告 §6 为准，未在本阶段执行。
