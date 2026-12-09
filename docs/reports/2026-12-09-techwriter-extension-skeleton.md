# TechWriter VS Code 内置扩展：骨架（t3 / ext-core）报告

日期：2026-12-09 / 2026-12-10（本机 Asia/Shanghai）
任务：`t3 — 扩展骨架：TechWriter 内置扩展、视图容器与全部贡献点`（attempt 1，attempt_id `06b89c50-d80c-45c6-b66e-0a1f9eed595c`）
写作用域：`vscode/extensions/techwriter/**`、`vscode/build/gulpfile.extensions.ts`（+ 本报告与 `docs/reports/images/` 证据图）

---

## 1. 结论

`vscode/extensions/techwriter/` 已经是**可编译、可被 VS Code 加载、可独立验收**的内置扩展骨架：

- 28 个源文件（不含编译产物）+ `out/` 40 个编译产物；`tsc --noEmit` 退出码 0，`gulp compile-extension:techwriter` 退出码 0，
  `gulp compile-extensions`（全量内置扩展）退出码 0 且包含本扩展。
- `package.json` **一次性**声明全部贡献点：活动栏容器 `techwriter`、5 个 `TreeView`、`customEditors`（`techwriter.markdown` + 别名）、
  20 条 `techwriter.*` 命令、6 条键位、8 个菜单挂点、12 项 `techwriter.*` 设置。三个下游任务（render / terminal-git / remote）
  **不需要再改 `package.json`**。
- `scripts/verify-contributions.mjs` 15 项检查全部 PASS（缺一项即非 0 退出）。
- 开发版（`Code - OSS Dev`）实测：扩展被扫描为 `techwriter.techwriter`，由 `onCustomEditor:techwriter.markdown` 激活，
  `Developer: Show Running Extensions` 列出 **TechWriter 1.33.0**，exthost 日志无 error / failed，输出通道日志无异常。
  活动栏出现 `TechWriter` 容器，`Outline` 视图解析出真实标题（`寄存器体系测试 H1 · L1` 等），`References`/`Notes`/`Figures` 可展开。

未做（按任务边界或按规格暂缓）：`pnpm-workspace.yaml` / `build/npm/dirs.ts` 未加入本扩展（不在 t3 写作用域，见 §9.2）；
`src/preview|renderers|media|terminal|scm|remote/` 的实现留给 T4/T5/T6。

---

## 2. 交付物

### 2.1 文件清单（`vscode/extensions/techwriter/`，不含 `out/`）

| 文件 | 字节 | 作用 |
| --- | --- | --- |
| `package.json` | 13,194 | 扩展清单：全部贡献点（见 §3） |
| `package.nls.json` / `package.nls.zh-cn.json` | 3,006 / 2,843 | 英文（可翻译源）/ 中文文案，45 个 `%key%` 全部有值 |
| `tsconfig.json` | 284 | `extends ../tsconfig.base.json`，`include` 内联 `../../src/vscode-dts/vscode.d.ts` |
| `.vscodeignore` | 270 | 排除 `src/ scripts/ tsconfig*`；**保留 `out/`**（本扩展不走 esbuild 打包） |
| `LICENSE` | 35,206 | 仓库根 AGPL-3.0 原文（见 §9.1 的许可纠正） |
| `THIRD_PARTY_NOTICES.md` | 2,253 | 已用/将用第三方清单（含 open-remote-ssh、marked/KaTeX/WaveDrom/Mermaid 等） |
| `README.md` | 13,969 | 目录结构、下游填空表、贡献点表、构建/启动/自检命令、已知偏差 |
| `resources/techwriter.svg` | 925 | 活动栏图标 24×24，`#d7dae0`（文档 + 位域格，自制） |
| `scripts/verify-contributions.mjs` | 13,957 | 贡献点门禁脚本（15 项检查） |
| `src/extension.ts` | 9,452 | activate/deactivate；注册视图/编辑器/状态栏/命令；动态加载下游模块 |
| `src/shared/constants.ts` | 5,095 | 全部 id 的唯一真源（view/command/setting/viewType/可选模块路径） |
| `src/shared/contracts.ts` | 4,587 | 下游任务填空契约（模块路径 → 导出函数 → 返回值语义） |
| `src/util/{disposables,documents,log,optionalLoad}.ts` | 2,305 / 3,648 / 1,472 / 1,616 | DisposableStore、文档与统计、LogOutputChannel、可选模块动态 import |
| `src/state/workspaceStore.ts` | 6,456 | `globalState`/`workspaceState`/`workspace.fs` 门面 + `.techwriter/**` 访问 |
| `src/views/{outline,refs,notes,treeItems}.ts` | 4,993 / 3,118 / 3,783 / 1,524 | 大纲（解析标题）、引用（只读 library.db 状态）、笔记（只读 annotations）、树项工具 |
| `src/commands/{index,migrateSettings}.ts` | 10,093 / 11,179 | 20 条命令实现/转发；桌面版设置迁移（规格 §9.3 的 webview 流程） |
| `src/fallback/*.ts`（6 个） | 4,287 / 1,660 / 1,976 / 2,435 / 2,929 / 1,982 | 占位编辑器、占位视图、终端/SCM/远程兜底、状态栏兜底 |

编译产物：`out/` 40 个 `.js`（`out/extension.js` + `commands/`、`fallback/`、`shared/`、`state/`、`util/`、`views/`）。
`out/` 与 `*.tsbuildinfo` 均被 `vscode/.gitignore` 忽略（实测 `git check-ignore` 命中 `.gitignore:18:/extensions/**/out/` 与 `.gitignore:34:*.tsbuildinfo`）。

### 2.2 唯一一处 `vscode/` 内既有文件修改

`vscode/build/gulpfile.extensions.ts`（`git -C vscode diff` 只有 1 行新增）：

```diff
 	'extensions/mermaid-markdown-features/tsconfig.json',
+	'extensions/techwriter/tsconfig.json',
 	'extensions/terminal-suggest/tsconfig.json',
```

- 插在 `terminal-suggest` **之前**（该数组按字母序排列，`techwriter` < `terminal-suggest`），其余 44 条既有条目一字未动。
- 文件开头第 41–44 行被注释掉的 `glob.sync('**/tsconfig.json', …)` 保持注释（`verify-contributions.mjs` 的 `tsconfig.json is part of the gulp extension compilation list` 检查会显式断言这一点）。
- 效果：`createExtensionTasks()` 自动生成 `compile-extension:techwriter` / `transpile-extension:techwriter` / `watch-extension:techwriter`，
  并被 `compile-extensions` / `transpile-extensions` / `watch-extensions` 聚合（下面 §5.2、§5.3 是实跑证据）。
- **未**改 `build/lib/extensions.ts`、`product.json`、`vscode/src/**`（按任务边界）。

`git -C vscode status --porcelain` 实测：

```
 M build/gulpfile.extensions.ts
?? extensions/techwriter/
```

---

## 3. 贡献点（一次性声明，下游不再改 `package.json`）

### 3.1 `viewsContainers.activitybar`

```json
{ "id": "techwriter", "title": "%container.techwriter.title%", "icon": "resources/techwriter.svg" }
```

### 3.2 `views.techwriter`（5 个，全部 `type: "tree"`）

| id | 名称（zh-cn） | 数据源 | 归属 |
| --- | --- | --- | --- |
| `techwriter.outline` | 大纲 | `src/views/outline.ts`（解析 `TextDocument` 标题，跳过围栏代码块） | 骨架；T4 有 `src/views/outlineView.ts` 时让位 |
| `techwriter.refs` | 引用 | `src/views/refs.ts`（只读 `.techwriter/library.db` 是否存在/大小） | 骨架 |
| `techwriter.notes` | 笔记 | `src/views/notes.ts`（只读 `.techwriter/annotations/*.json`） | 骨架 |
| `techwriter.figures` | 图表 | T4 `src/views/figuresView.ts`；缺失时 `src/fallback/placeholderView.ts` | T4 |
| `techwriter.registers` | 寄存器 | T4 `src/views/registersView.ts`；缺失时占位 | T4 |

> 规格 §8.2 只列 outline/figures/registers，任务契约要求"大纲/引用/笔记"三视图，骨架取**并集**：既满足 `t3` 验收，也让 T4 不必回头改清单。
> 未贡献 `scm`/`terminal` 容器、未贡献第二个 activitybar 容器、未贡献任何 `WebviewView`（与规格 §8.2/§8.4 一致）。

### 3.3 `customEditors`

| viewType | priority | selector |
| --- | --- | --- |
| `techwriter.markdown` | `textEditor: default`、`diffEditor: option` | `*.{md,markdown,mdown,mkd,mkdn,mdwn,mdtext,mdtxt,mdx}` |
| `techwriter.markdown.editor` | `textEditor: option`、`diffEditor: option` | 同上 |

两者都带 `"when": "config.techwriter.editor.enabled"`。`techwriter.markdown` 是规范 viewType（默认打开 `.md`）；
`techwriter.markdown.editor` 是规格 §4.1（D1）使用的名字，作为别名保留，避免 T4 按规格实现后默认关联失配。
**T4 的 provider 必须两个都注册**（`MARKDOWN_VIEW_TYPES` 常量已导出）。

### 3.4 `commands`（20 条，全部 `techwriter.` 前缀）

| 命令 | 骨架行为 | 最终归属 |
| --- | --- | --- |
| `techwriter.preview.open` | `vscode.openWith` → `techwriter.markdown`（无文档时弹原生文件选择） | T4 |
| `techwriter.openSource` | `vscode.openWith` → `default` | T4 |
| `techwriter.toggleEditor` | 自定义编辑器 ↔ 文本编辑器（读 `TabInputCustom.viewType`） | T4 |
| `techwriter.alignTables` / `insertTable` / `exportHtml` | 提示"由 T4 补齐" | T4 |
| `techwriter.showStatistics` | 宿主侧统计（字符/词/行/标题/表格/围栏） | T4（以后用 webview 回传） |
| `techwriter.refreshViews` | 刷新骨架的 5 个数据源 | 骨架 |
| `techwriter.revealGraphNode` | 提示 Phase 2 | Phase 2 |
| `techwriter.migrateSettings` | 一次性迁移桌面版设置（§6） | 骨架 |
| `techwriter.terminal.new` / `openTerminal` / `terminal.here` | 先试 T5 `src/terminal/terminals.ts`，缺失时 `window.createTerminal` | T5 |
| `techwriter.scm.open` / `scm.commit` / `git.commitStaged` / `git.sync` / `git.stashPush` | 先试 T5 `src/scm/gitCommands.ts`，缺失时透传 `workbench.view.scm` / `git.*` | T5 |
| `techwriter.remote.connect` | 先试 T6 `src/remote/remoteSsh.ts`，缺失时检查 `jeanp413.open-remote-ssh` 并给提示 | T6 |
| `techwriter.panel.calculator` | 提示"首轮暂缓（calc.js 系列）" | 暂缓 |

另有 1 条**内部命令** `techwriter.outline.reveal`（只在树项点击时使用，不写进 `contributes.commands`）。

### 3.5 `keybindings`（6 条）

| 键 | 命令 | when |
| --- | --- | --- |
| `ctrl+alt+m` | `techwriter.toggleEditor` | `editorLangId == markdown` |
| `alt+shift+f` | `techwriter.alignTables` | `editorLangId == markdown && editorTextFocus && !editorReadonly` |
| `ctrl+shift+`` ` | `techwriter.openTerminal` | （规格 §8.6 原样） |
| `ctrl+alt+s` | `techwriter.openSource` | `activeCustomEditorId == 'techwriter.markdown' \|\| … == 'techwriter.markdown.editor'` |
| `ctrl+shift+alt+`` ` | `techwriter.terminal.new` | —（避开内置"新建终端"的 `ctrl+shift+`` `） |
| `ctrl+alt+v` | `techwriter.preview.open` | `editorLangId == markdown` |

### 3.6 `menus`（8 个菜单 id，20 条命令全部有挂点）

`commandPalette`（20 条全部可见）、`editor/title`、`editor/context`、`explorer/context`、`view/title`、
`view/item/context`、`scm/title`、`terminal/title/context`。全部菜单 id 均在
`vscode/src/vs/workbench/services/actions/common/menusExtensionPoint.ts` 的合法清单内（本次实测该文件第 39–246 行的 `key:` 列表）。

### 3.7 `configuration`（12 项，与规格 §8.7 逐项一致）

`techwriter.editor.enabled`、`techwriter.render.{regmapSplitBytes,regmapWrap,headingNumbering,headingSkipH1,mermaidTheme,wavedromSkin,codeHighlight,fontSize}`、
`techwriter.annotations.enabled`、`techwriter.terms.enabled`、`techwriter.save.debounceMs`；每项都有 `type`、`default`、`scope: "window"`、nls 描述。

### 3.8 其它清单字段

`name/displayName/description/version(1.33.0)/publisher(techwriter)/license(AGPL-3.0-only)/engines.vscode(^1.151.0)/categories/main(./out/extension.js)/
extensionKind(["ui"])/enabledApiProposals([])/capabilities({untrustedWorkspaces: limited, virtualWorkspaces: false})`，
`activationEvents` 10 条（两个 `onCustomEditor` + 5 个 `onView` + `onCommand:techwriter.preview.open`、`onCommand:techwriter.migrateSettings` + `workspaceContains:.techwriter`）。

---

## 4. 下游任务填空契约（T4 / T5 / T6）

`src/extension.ts` 在激活时用**动态 `import()` + try/catch** 探测以下模块（路径写在 `src/shared/constants.ts` 的 `OPTIONAL_MODULES`）；
模块不存在时记一条 info 日志并使用 `src/fallback/` 兜底，模块抛错时记 warning 并回退，**不会让扩展激活失败**。

| 任务 | 模块（相对 `src/`） | 必须导出 | 语义 |
| --- | --- | --- | --- |
| T4 | `preview/markdownEditorProvider` | `registerMarkdownPreview(host)` | 为 `MARKDOWN_VIEW_TYPES` 的**两个** viewType 注册 `CustomTextEditorProvider`，`retainContextWhenHidden: true` |
| T4 | `views/outlineView` | `registerTreeView(host, viewId)` | 注册即接管 `techwriter.outline`（骨架不再注册自己的 provider） |
| T4 | `views/figuresView` / `views/registersView` | `registerTreeView(host, viewId)` | 接管对应占位视图 |
| T4 | `views/statusBar` | `createStatusBar(host)` | 取代骨架状态栏项 |
| T5 | `terminal/terminals` | `createTerminal(request?)`、可选 `createTerminalHere(uri?)` | 一律 `vscode.window.createTerminal` |
| T5 | `scm/gitCommands` | `openScmView()`、`commitStaged()`、`sync()`、`stashPush()` | 一律内置 SCM / `git.*` 透传 |
| T6 | `remote/remoteSsh` | `connect()` | 薄包装 `openremotessh.openEmptyWindow` |

返回值可以是 `void`、单个 `Disposable` 或 `Disposable[]`（`normalizeDisposables()` 统一收进 `context.subscriptions`）。
`host` 类型见 `src/shared/contracts.ts` 的 `ModuleHost`（`context` / `store` / `log`）。
契约同样写进了 `README.md`（"下游任务填空表"）与占位编辑器页面（"骨架契约见 … README.md"），T4/T5/T6 打开目录即可看到。

**禁止**下游修改：`package.json`、`src/extension.ts`、`src/fallback/**`、`src/shared/**`、`src/state/**`、
`src/views/{outline,refs,notes,treeItems}.ts`、`src/commands/**`。

---

## 5. 构建验证（本机实跑）

环境：Windows，Node 24.22.3 / Electron 43.8.13，`vscode/` 为 VS Code 1.151.0（commit `569d349e642`），
`vscode/node_modules` 已由 t1 装好，`vscode/out`（client）已由 t1 编译。

### 5.1 类型检查（契约 verify 命令）

```powershell
pwsh -NoProfile -Command "Set-Location vscode; npx --no-install tsc -p extensions/techwriter/tsconfig.json --noEmit; exit $LASTEXITCODE"
```

结果：`EXIT=0`（修正两处笔误前曾有 2 类错误：`views/notes.ts` 字段声明写成 `private readonly changeEmitter: vscode.EventEmitter<void>();`、
`commands/migrateSettings.ts` 未使用参数 `webview`；均已修掉后复跑为 0）。

> 注：本机**没有安装 PowerShell 7**（`Get-Command pwsh` 为空，`C:\Program Files\PowerShell\7\pwsh.exe` 不存在），
> 因此契约里的 `pwsh -NoProfile -Command "…"` 用等价写法 `powershell -NoProfile -Command "…"` 执行，退出码同样为 `0`：
>
> ```powershell
> powershell -NoProfile -Command 'Set-Location vscode; npx --no-install tsc -p extensions/techwriter/tsconfig.json --noEmit; exit $LASTEXITCODE'
> # CONTRACT_VERIFY_EXIT=0
> ```
>
> 另外直接执行 `cd vscode; npx --no-install tsc -p extensions/techwriter/tsconfig.json --noEmit` 也是 `TSC_NOEMIT_EXIT=0`。

### 5.2 单扩展编译（证明 gulp 接入生效）

```powershell
cd vscode; pnpm run gulp compile-extension:techwriter
```

```
[00:04:19] Starting 'compile-extension:techwriter'...
[00:04:19] Starting clean-extension-techwriter ...
[00:04:19] Finished clean-extension-techwriter after 19 ms
[00:04:19] Starting compile-extension:techwriter ...
[00:04:19] Finished extensions C:\Users\wymve\Desktop\tech-writer\vscode\extensions\techwriter\tsconfig.json with 0 errors.
[00:04:19] Finished compile-extension:techwriter after 288 ms
[00:04:19] Finished 'compile-extension:techwriter' after 309 ms
GULP_EXIT=0 ELAPSED=3.3s
```

### 5.3 全量内置扩展编译（证明已并入聚合流水线）

```powershell
cd vscode; pnpm run gulp compile-extensions
```

```
[00:05:14] Starting clean-extension-techwriter ...
[00:05:15] Finished clean-extension-techwriter after 710 ms
[00:05:15] Starting compile-extension:techwriter ...
[00:05:20] Finished extensions ...\vscode\extensions\techwriter\tsconfig.json with 0 errors.
[00:05:20] Finished compile-extension:techwriter after 5123 ms
...
[00:05:25] Finished 'compile-extensions' after 10 s
COMPILE_EXTENSIONS_EXIT=0 ELAPSED=12.8s
```

（同日其它扩展条目也均为 `with 0 errors`；日志全文在 `.tmp-build/compile-extensions.log`。）

### 5.4 贡献点门禁

```powershell
node vscode/extensions/techwriter/scripts/verify-contributions.mjs
```

```
PASS  manifest name/publisher/version — techwriter.techwriter@1.33.0
PASS  main points at the compiled entry point — out/extension.js present
PASS  engines.vscode matches this fork (1.151.0) — ^1.151.0
PASS  activation events declared — 10 events
PASS  required files exist — tsconfig.json, README.md, LICENSE, src/extension.ts, src/shared/constants.ts, .vscodeignore
PASS  viewsContainers.activitybar has the techwriter container — techwriter · resources/techwriter.svg
PASS  views: outline / refs / notes (+ figures / registers for the render task) — techwriter.outline, techwriter.refs, techwriter.notes, techwriter.figures, techwriter.registers
PASS  customEditors declares the Markdown editor with *.md selector — techwriter.markdown:default, techwriter.markdown.editor:option
PASS  every required command is declared with the techwriter. prefix — 20 commands, 7 required present
PASS  declared commands are registered in the sources — all command ids are present in src/shared/constants.ts
PASS  keybindings reference declared commands — ctrl+alt+m → techwriter.toggleEditor | alt+shift+f → techwriter.alignTables | ctrl+shift+` → techwriter.openTerminal | ctrl+alt+s → techwriter.openSource | ctrl+shift+alt+` → techwriter.terminal.new | ctrl+alt+v → techwriter.preview.open
PASS  menus give every required command an entry point — 8 menu ids, 20 commands placed
PASS  configuration declares the techwriter.* settings — 12 settings
PASS  every %key% used by the manifest resolves in package.nls.json — 45 localized strings
PASS  tsconfig.json is part of the gulp extension compilation list — present in const compilations

verify-contributions: all 15 checks passed
VERIFY_EXIT=0
```

缺项时的行为：任一检查抛错会打印 `FAIL …` 并以 `process.exit(1)` 结束（与 `main points at the compiled entry point` 首轮的
`out/extension.js not built yet` 提示同一实现；未编译只是提示、不算失败，缺失贡献点才算失败）。

---

## 6. `techwriter.migrateSettings`（规格 §9.3 的 webview 流程已实现）

`src/commands/migrateSettings.ts` 按规格实现而非"占位"：

1. 打开一次性 `WebviewPanel`（`enableScripts: true`，CSP 带 nonce），webview 内读 `localStorage` 的
   `sf-desk-regmap-split-v1`、`sf-desk-regmap-wrap-v1`、`sf-desk-heading-numbering`、`sf-desk-heading-skip-h1`、`sf-desk-settings`，
   `postMessage({type:'techwriter/legacy-settings', values})` 回宿主；
2. 宿主按规格 §9.3 的转换表落到 `techwriter.*`（`ConfigurationTarget.Global`）：拆分单位 1/2/4/8 白名单、布尔"非空且 ≠ '0'"、
   标题编号枚举白名单、`'1'/'true'` → true、`sf-desk-doc-font` 的 `theme` → 15px、数字夹到 10–28；
3. 只写真正变化的项（幂等，重复执行为"已是最新"），结果写 `globalState['techwriter.legacyUiSettings']` 以便二次执行不再依赖桌面版；
4. **不清理** `localStorage`（保留回滚），面板自动关闭，摘要写日志并弹一条 info。

桌面版真实键名（本次核对 `ui/js/settings-store.js`）：`sf-desk-settings` 是统一 JSON，`sf-desk-doc-font` 是其内部键；
`sf-desk-regmap-wrap-v1` 在桌面版 `ui/js/*.js` 中**不存在**（规格 §9.3 列出了它），实现上按"取不到就跳过"处理，不会误写。

---

## 7. 开发版加载验证（真实运行）

### 7.1 启动命令（本机 canonical，含基线报告里的三个坑规避）

```powershell
$env:ELECTRON_RUN_AS_NODE = $null      # 环境预置 =1 会让 Electron 退化成 Node，不开窗
$env:NODE_ENV='development'; $env:VSCODE_DEV='1'; $env:VSCODE_CLI='1'; $env:ELECTRON_ENABLE_LOGGING='1'
$repo='C:\Users\wymve\Desktop\tech-writer'
Start-Process -FilePath "$repo\vscode\.build\electron\Code - OSS.exe" -WorkingDirectory "$repo\vscode" -PassThru `
  -RedirectStandardOutput "$repo\.tmp-build\logs\code-oss-2.out.log" -RedirectStandardError "$repo\.tmp-build\logs\code-oss-2.err.log" `
  -ArgumentList '.', "$repo\docs\example\寄存器体系测试.md", '--no-sandbox', '--disable-extension=vscode.vscode-api-tests', `
                "--user-data-dir=$repo\.tmp-build\vscode-user-data", "--extensions-dir=$repo\.tmp-build\vscode-extensions"
```

要点：`--no-sandbox`（本机 Chromium 沙箱崩）、`--user-data-dir`/`--extensions-dir` 指向仓库内目录（避开 `~/.vscode-oss*` 的 EPERM，
并与本机正式 VS Code 隔离）；用 `Start-Process` 重定向 stdout/stderr，否则 Electron 继承管道会让调用方一直挂住。
窗口标题实测 `寄存器体系测试.md - Code - OSS Dev`；`Code - OSS` 进程 10 个。
stderr 仅有已知的 `argv.json`/`sharedStorage` EPERM 与非致命 `Jump List` 失败（与 t1 基线记录一致），无扩展相关报错。

### 7.2 扩展被发现与激活（`window1/exthost/exthost.log`）

```
	file:///c%3A/Users/wymve/Desktop/tech-writer/vscode/extensions/techwriter -> techwriter.techwriter
2026-12-10 00:10:29.713 [info] ExtensionService#_doActivateExtension techwriter.techwriter, startup: false, activationEvent: 'onCustomEditor:techwriter.markdown'
```

同一文件中对 `error|failed|Activating extension` 的检索**无命中**（`Select-String` 结果为空）。

### 7.3 扩展输出通道（`window1/exthost/techwriter.techwriter/TechWriter.log`，UTF-8 原文）

```
2026-12-10 00:10:32.536 [info] 可选模块 ./preview/markdownEditorProvider 尚未提供（由下游迁移任务补齐），使用骨架兜底实现。
2026-12-10 00:10:32.536 [info] 可选模块 ./views/statusBar 尚未提供（由下游迁移任务补齐），使用骨架兜底实现。
2026-12-10 00:10:32.536 [info] 可选模块 ./views/outlineView 尚未提供（由下游迁移任务补齐），使用骨架兜底实现。
2026-12-10 00:10:32.536 [info] 可选模块 ./views/figuresView 尚未提供（由下游迁移任务补齐），使用骨架兜底实现。
2026-12-10 00:10:32.536 [info] 可选模块 ./views/registersView 尚未提供（由下游迁移任务补齐），使用骨架兜底实现。
2026-12-10 00:10:32.537 [info] 可选模块 ./terminal/terminals 尚未提供（由下游迁移任务补齐），使用骨架兜底实现。
2026-12-10 00:10:32.538 [info] 可选模块 ./scm/gitCommands 尚未提供（由下游迁移任务补齐），使用骨架兜底实现。
2026-12-10 00:10:32.538 [info] 可选模块 ./remote/remoteSsh 尚未提供（由下游迁移任务补齐），使用骨架兜底实现。
2026-12-10 00:10:32.538 [info] Markdown 自定义编辑器：使用骨架占位实现（渲染迁移尚未落地）。
2026-12-10 00:10:32.538 [info] TechWriter 扩展已激活：5 个视图数据源，34 项注册，下游模块=无（全部使用骨架兜底）
```

（日志目录：`.tmp-build\vscode-user-data\logs\20261210T001020\window1\exthost\techwriter.techwriter\TechWriter.log`。）

### 7.4 截图证据（已复制到 `docs/reports/images/`）

| 截图 | 内容 |
| --- | --- |
| [`2026-12-09-tw-skeleton-editor.png`](images/2026-12-09-tw-skeleton-editor.png) | 打开 `docs/example/寄存器体系测试.md` 后进入 TechWriter 自定义编辑器（占位页），标签栏为 TechWriter 图形；窗口标题 `Code - OSS Dev` |
| [`2026-12-09-tw-skeleton-palette.png`](images/2026-12-09-tw-skeleton-palette.png) | 命令面板输入 `techwriter`：`TechWriter: Align tables…`、`Calculator panel (placeholder)`、`Commit staged changes`、`Connect to SSH host…`、`Focus on Figures/Notes/Outline/References/Registers View`、`Insert table…`、`Migrate desktop UI settings…`、`New integrated terminal`（含两条键位提示）等 |
| [`2026-12-09-tw-skeleton-views.png`](images/2026-12-09-tw-skeleton-views.png) | 活动栏 `TechWriter` 容器 + `Outline`（真实标题 `寄存器体系测试 H1 · L1`、`寄存器定义 H2 · L13`、`代码识别导入样例 H2 · L923`、…）+ `References`/`Notes`（"未打开工作区…"友好提示）+ `Figures`；`view/title` 上的 `Show document statistics` 与刷新按钮来自本扩展的菜单贡献 |
| [`2026-12-09-tw-skeleton-running-extensions.png`](images/2026-12-09-tw-skeleton-running-extensions.png) | `Developer: Show Running Extensions` 列表出现 **TechWriter 1.33.0**，同列表还有 Markdown Language Features、Extension Authoring、Emmet、GitHub 等，无错误标记 |

原始截图（含中间过程）留在 `.tmp-build/logs/tw-01..tw-10-*.png`。

> 说明：在 `vscode/` 工作区里 `References`/`Notes` 显示"未打开工作区，无法定位 .techwriter/…"是**预期**——该工作区没有 `.techwriter/` 目录；
> 打开仓库根（含 `.techwriter/`）时会列出 `library.db` 与 `annotations/*.json`，这两处读取都是 `workspace.fs` 惰性异步调用。

---

## 8. 架构与实现要点（供评审对照契约）

- **激活不做阻塞式 IO**：`activate()` 只做注册 + 一次 `Promise.all` 的本地 `require` 探测（无文件系统访问）；
  文档解析、`.techwriter/**` 读取都发生在 TreeView 的 `getChildren()` 里（VS Code 惰性调用，且都是 `async`）。
- **全部注册项可释放**：`WorkspaceStore`、`DisposableStore`（视图/命令/状态栏/编辑器 provider）、`FallbackStatusBar`、
  `OutlineProvider`（含 debounce timer）都实现 `Disposable`，挂在 `context.subscriptions`；`deactivate()` 额外释放 LogOutputChannel。
- **全部原生 UI 构件**：`TreeView` + `TreeItem`/`ThemeIcon`、`StatusBarItem`、`WebviewPanel`（仅 customEditor 与一次性迁移面板）、
  `showOpenDialog`/`showInformationMessage`/`showWarningMessage`。**未**引入 dockview，**未**复制桌面版面板壳，`package.json` 无任何 webview 视图。
- **终端/SCM 硬约束**：骨架中终端路径只有 `vscode.window.createTerminal`（`src/fallback/terminalFallback.ts`），
  没有任何 PTY/xterm 依赖；SCM 路径只有 `workbench.view.scm` 与 `git.*` 命令，未 spawn `git`、未链接 libgit2。
  可复核（本次实跑）：对 `src/**/*.ts` 检索 `portable-pty|xterm|child_process|execFile\('git'|dockview` 得 **1 条命中**，
  且是 `src/fallback/terminalFallback.ts:12` 的注释文字（"no PTY, no xterm"），**没有任何实际依赖或调用**。
- **本地化**：包清单走 `package.nls.json` / `package.nls.zh-cn.json`（45 键）；运行时文案全部走 `vscode.l10n.t()`（符合仓库 `copilot-instructions.md` 的本地化要求）。

---

## 9. 与规格的偏差、发现与遗留

### 9.1 许可证：**AGPL-3.0，不是 MIT**

规格 §14.1 写 "`LICENSE` ← MIT（TechWriter 自有）"，但仓库根 `LICENSE` 实际是 **GNU AFFERO GPL v3**（`Copyright (C) 2026 wymvelyaten`）。
本任务按仓库现状取 **AGPL-3.0-only**：`LICENSE` 直接复制仓库根原文，`package.json` 的 `license` 为 `AGPL-3.0-only`，
`THIRD_PARTY_NOTICES.md` 说明本扩展自身为 AGPL、第三方库各自许可。**建议**：规格与 CHANGELOG 更正这一条（会影响 t9/t10 的发行说明与合规文本）。

### 9.2 `pnpm-workspace.yaml` / `build/npm/dirs.ts` 未改（不在 t3 写作用域）

规格 §13.3 要求把 `extensions/techwriter` 同时加入 `vscode/pnpm-workspace.yaml` 的 `packages` 与 `vscode/build/npm/dirs.ts` 的
`workspaceMembers`（两处是同一名单的副本）。t3 的任务契约把写作用域限定为
`vscode/extensions/techwriter/**` 与 `vscode/build/gulpfile.extensions.ts`，因此**没有动这两个文件**：
- 现状不影响编译/打包：本次 `tsc` / `gulp compile-extension:techwriter` / `gulp compile-extensions` 全部通过，
  打包路径（`build/lib/extensions.ts` 的 `fromLocalNormal` + `.vscodeignore`）也不依赖 workspace 名单；
- 影响面：下次 `pnpm install` 不会为本扩展创建 `node_modules`（本扩展 `devDependencies` 只有 `@types/node`，类型实际来自
  `vscode/node_modules`，因此**当前无需安装**）。若后续要给本扩展加运行时依赖或让 `postinstall` 覆盖它，必须补这两行。
- **请队长指派**给构建/集成任务（t9 或 t10）补这两行，或授权我在后续 attempt 里补（严格说这属于 §13.3 的 ext-core 职责，与 t3 的写作用域冲突）。

### 9.3 与规格的其它有意偏差

| 项 | 规格 | 骨架实现 | 原因 |
| --- | --- | --- | --- |
| 视图数量 | 3（outline/figures/registers） | 5（+ refs / notes） | 任务契约要求"大纲/引用/笔记"三视图，并集满足两边 |
| `customEditors.viewType` | 仅 `techwriter.markdown.editor` | `techwriter.markdown`（default）+ `.editor`（别名，option） | 任务契约要求 `techwriter.markdown`；规格要求 `.editor`；两个都注册最稳 |
| `devDependencies` | `typescript`、`@types/vscode@1.151.0`、`@types/node` | 仅 `@types/node: 24.x` | 仓库内置扩展惯例（对照 `references-view`）：类型来自 `src/vscode-dts/vscode.d.ts`；`vscode/node_modules` 里没有 `@types/vscode`，且 npm 上不存在 `@types/vscode@1.151.0` |
| `ctrl+shift+`` ` 键位 | 给 `techwriter.openTerminal` | 保留（规格原样），另给 `techwriter.terminal.new` 用 `ctrl+shift+alt+`` ` | 规格 §8.6 原样照抄；但需注意它会**覆盖内置"终端: 新建终端"**的默认键位，属于已知 UX 退化，建议 T5/评审决定是否改绑 |
| `alt+shift+f` | 规格原样 | 保留 | 会覆盖内置"格式化文档"（markdown 下通常无 formatter，影响小） |

### 9.4 关键实测命令（可复跑）

```powershell
# 终端/SCM/UI 框架硬约束：只应命中 1 条注释（terminalFallback.ts:12 的 "no PTY, no xterm"）
Select-String -Path (Get-ChildItem vscode/extensions/techwriter/src -Recurse -Filter *.ts).FullName `
  -Pattern "portable-pty|xterm|child_process|execFile\('git'|dockview"
# 外部依赖清理：只应出现 vscode / crypto / 相对路径
Get-ChildItem vscode/extensions/techwriter/src -Recurse -Filter *.ts |
  ForEach-Object { Select-String -Path $_.FullName -Pattern "from '([^']+)'" -AllMatches } |
  ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
```

实测结果：外部模块只有 `vscode` 与 `crypto`（`crypto` 仅用于迁移面板的 CSP nonce），其余全部是相对路径；
动态 import 只有 `import(moduleId)` 一处（`src/util/optionalLoad.ts`），即"探测下游模块"的机制本身。
`package.json` 里没有生产 `dependencies`（这也是 `build/lib/extensions.ts` 的 `fromLocalNormal` 能直接打包它的前提）。

### 9.5 过程中踩到并已修的问题（留给下游参考）

1. `contributes.views[].initialState` 的合法值是 `visible|hidden|collapsed`（`viewsExtensionPoint.ts` schema），
   写成 `"expanded"` 会让清单校验报错；已改为 `"visible"`。
2. 用 PowerShell `Set-Content -Encoding utf8` 改 `package.json` 会**写入 BOM**（Node `JSON.parse` 直接失败）；已剥掉 BOM 并用 `node -e` 复验。
3. GUI 自动化：`SendKeys` 能触发组合键（`Ctrl+Shift+P` 有效），但**纯文本键入不会进入命令面板输入框**；
   可靠做法是 `Set-Clipboard` + `Ctrl+V` 粘贴（本次命令面板证据就是这样拿到的）。另外 `Ctrl+A` 会连命令模式的 `>` 一起选中，
   粘贴内容需自带 `>` 前缀，否则面板会退化到文件搜索模式。
4. `Start-Process` 启动 Electron 时若让子进程继承 stdout/stderr，调用方会一直挂住（本次第一次启动因此卡到 120s 超时）；
   必须 `-RedirectStandardOutput/-RedirectStandardError`。

---

## 10. 验收对照

| 验收项（t3 契约） | 结论 | 证据 |
| --- | --- | --- |
| 存在 `package.json`（name/publisher/version/engines.vscode/activationEvents/main/contributes）、`tsconfig.json`、`src/extension.ts`、`README.md`、扩展图标；`engines.vscode` 对齐 1.151.0；`main` 指向编译产物 | PASS | §5.4 前 5 条 PASS；§2.1 清单；`out/extension.js` 已生成 |
| 一次性声明全部贡献点（容器 + ≥3 视图 + `customEditors` + 7 条必需命令 + `configuration` + `keybindings` + `menus`） | PASS | §3；§5.4 第 6–13 条 PASS |
| `gulpfile.extensions.ts` 加入 `extensions/techwriter/tsconfig.json`，注释掉的 glob 保持注释，其余条目不动 | PASS | §2.2 diff；§5.2/§5.3 实跑；§5.4 第 15 条 PASS |
| 扩展能被 VS Code 加载：命令面板可见 `techwriter.*`、活动栏出现容器、Running Extensions 中已激活且无激活错误；证据写入报告 | PASS | §7.1–§7.4（exthost.log 激活行、TechWriter.log、4 张截图、exthost 无 error/failed） |
| 视图/命令全部原生 UI 构件、无 dockview、无面板壳；activate 不阻塞；注册项可释放 | PASS | §8（实现要点）；`package.json` 无 `type: "webview"` 视图；`src/` 无 dockview 依赖 |
| `scripts/verify-contributions.mjs` 校验贡献点齐全，缺项非 0 退出，并给出实跑输出 | PASS | §5.4（15/15 PASS，`VERIFY_EXIT=0`）；脚本内 `process.exit(1)` 分支 |

---

## 11. 交接

- **T4（render）**：只需新建 `src/preview/markdownEditorProvider.ts`（导出 `registerMarkdownPreview`，为两个 viewType 注册）、
  `src/views/{outlineView,figuresView,registersView,statusBar}.ts`，其余目录（`src/renderers/`、`media/`）随意新增；**不要改** `package.json`。
- **T5（terminal-git）**：新建 `src/terminal/terminals.ts`、`src/scm/gitCommands.ts`；命令 id 已在包里（含规格旧名 `techwriter.openTerminal`、
  `techwriter.git.*`），透传即可；**不要改** `package.json`。
- **T6（remote）**：新建 `src/remote/remoteSsh.ts`（导出 `connect`），并按下 §11.3 把 VSIX 放进 `vscode/vendor-extensions/`、
  改 `product.json`；`techwriter.remote.connect` 已声明、菜单已挂。
- **队长/构建任务**：补 `pnpm-workspace.yaml` 与 `build/npm/dirs.ts` 两行（§9.2）；决定 `ctrl+shift+`` ` 是否改绑（§9.3）；
  更正规格里 MIT → AGPL-3.0 的许可描述（§9.1）。
