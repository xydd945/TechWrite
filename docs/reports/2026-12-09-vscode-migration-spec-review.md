# 迁移规格核实记录（2026-12-09）

> 配套文档：`docs/design/2026-12-09-vscode-migration-spec.md`
> 目的：把规格里每一条"已核实"的说法，逐条附上**本次会话实际执行**的命令与输出片段，供下游与验收方复核。
> 约定：所有 `vscode/` 侧内容均通过 `git -C vscode show HEAD:<path>` 读取（工作树被清空，见 §3.1）。

---

## 目录

1. [验收命令与执行结果](#1-验收命令与执行结果)
2. [`vscode/package.json` 的 scripts（规格 §12 的唯一来源）](#2-vscodepackagejson-的-scripts规格-12-的唯一来源)
3. [`vscode/` 工作树状态与恢复命令依据](#3-vscode-工作树状态与恢复命令依据)
4. [`build/gulpfile.extensions.ts` 硬编码编译列表](#4-buildgulpfileextensionsts-硬编码编译列表)
5. [`build/lib/extensions.ts` 的打包过滤与 `fromVsix`](#5-buildlibextensionsts-的打包过滤与-fromvsix)
6. [`vscode/product.json` 全字段与 `builtInExtensions`](#6-vscodeproductjson-全字段与-builtinextensions)
7. [`extensionsApiProposals` 与 `api: "none"` 语义](#7-extensionsapiproposals-与-api-none-语义)
8. [`customEditors` / `viewsContainers` JSON Schema](#8-customeditors--viewscontainers-json-schema)
9. [`vscode.d.ts` API 符号存在性](#9-vscodedts-api-符号存在性)
10. [内置 `git` 扩展命令表](#10-内置-git-扩展命令表)
11. [`build/gulpfile.vscode.ts` 的 win32 任务与产物路径](#11-buildgulpfilevscodets-的-win32-任务与产物路径)
12. [品牌化资源与 inno 字段](#12-品牌化资源与-inno-字段)
13. [远端 `wym@192.168.125.131` 连通性](#13-远端-wym192168125131-连通性)
14. [远程扩展选型的许可与设置依据](#14-远程扩展选型的许可与设置依据)
15. [TechWriter 侧基线：48 + 10 个模块](#15-techwriter-侧基线48--10-个模块)
16. [`pnpm-workspace.yaml` 与 `build/npm/dirs.ts`](#16-pnpm-workspaceyaml-与-buildnpmdirs)
17. [规格文档自检](#17-规格文档自检)

---

## 1. 验收命令与执行结果

契约里的 verify 两条命令形如 `pwsh -NoProfile -Command "…"`。**本机没有安装 PowerShell 7**，`pwsh` 不在 PATH 上（实测见下），因此两条命令按**语义等价**方式执行：第 1 条用 `powershell.exe -NoProfile -Command`，第 2 条把命令体原样写入 `.ps1` 后用 `powershell.exe -NoProfile -File` 执行。

### 1.1 `pwsh` 不存在的实测证据

```
PS> foreach ($c in @("$env:ProgramFiles\PowerShell\7\pwsh.exe", "$env:LOCALAPPDATA\Microsoft\WindowsApps\pwsh.exe")) { "{0} exists={1}" -f $c,(Test-Path $c) }
C:\Program Files\PowerShell\7\pwsh.exe                       exists=False
C:\Users\wymve\AppData\Local\Microsoft\WindowsApps\pwsh.exe  exists=False
PS> (where.exe pwsh 2>&1)
INFO: Could not find files for the given pattern(s).
PS> (Get-Command powershell.exe).Source
C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe
```

直接按契约字面执行的结果（供对照）：

```
pwsh : 无法将"pwsh"项识别为 cmdlet、函数、脚本文件或可运行程序的名称。
    + FullyQualifiedErrorId : CommandNotFoundException
[exit code: 1]
```

### 1.2 verify #1（存在性 + 长度 ≥ 6000）

```
PS> powershell.exe -NoProfile -Command "if (-not (Test-Path 'docs/design/2026-12-09-vscode-migration-spec.md')) { exit 1 }; if ((Get-Content 'docs/design/2026-12-09-vscode-migration-spec.md' -Raw).Length -lt 6000) { Write-Error 'spec too short'; exit 1 }; Write-Output ('LENGTH=' + (Get-Content 'docs/design/2026-12-09-vscode-migration-spec.md' -Raw).Length)"
LENGTH=80362
EXIT1=0
```

**结论：通过。**（`80,362` 字符 ≫ `6,000`）

### 1.3 verify #2（6 个关键词必须出现）

等价脚本 `%TEMP%\verify2-spec.ps1` 的内容与契约命令体一致：

```powershell
$t = Get-Content 'docs/design/2026-12-09-vscode-migration-spec.md' -Raw
foreach ($k in @('src-tauri','ui/js','Remote-SSH','createTerminal','product.json','.techwriter')) {
  if ($t -notmatch [regex]::Escape($k)) { Write-Error "spec missing: $k"; exit 1 }
}
Write-Output "VERIFY2_ALL_PRESENT"
```

```
PS> powershell.exe -NoProfile -File %TEMP%\verify2-spec.ps1
VERIFY2_ALL_PRESENT
EXIT2_FILE=0
```

逐词命中确认（同一条件在进程内展开）：

```
OK: src-tauri
OK: ui/js
OK: Remote-SSH
OK: createTerminal
OK: product.json
OK: .techwriter
SPEC_LENGTH=80362
VERIFY2_PASS
```

**结论：通过，退出码 0。**

> 建议：把契约 verify 里的 `pwsh` 改为 `powershell.exe`，或在本机装 PowerShell 7；否则 CI/验收脚本在这台机器上会直接 `CommandNotFoundException`。

---

## 2. `vscode/package.json` 的 scripts（规格 §12 的唯一来源）

命令：

```powershell
git -C vscode show HEAD:package.json > %TEMP%\vsc-head\package.json
$j = Get-Content %TEMP%\vsc-head\package.json -Raw | ConvertFrom-Json
"=== name/version: $($j.name) $($j.version) ==="
$j.scripts.PSObject.Properties | ForEach-Object { "{0,-42} {1}" -f $_.Name, $_.Value }
```

头部输出：

```
=== name/version: code-oss-dev 1.151.0 ===
```

与规格 §12 相关的条目（原文摘录，`键 = 值`）：

```
test                                       node -e "console.error('Run a test script from the scripts folder, for example: ./scripts/test.sh --run <file>.'); process.exit(1)"
test-extension                             vscode-test
compile                                    npm-run-all2 -lp compile-client compile-copilot
compile-client                             pnpm run gulp compile
compile-copilot                            pnpm -C extensions/copilot run compile
build-fast                                 node build/next/build-fast.ts
build-fast-extensions                      pnpm run gulp copy-codicons compile-extensions compile-extension-media
typecheck-client                           tsc --project ./src/tsconfig.json --noEmit --skipLibCheck
watch                                      npm-run-all2 -lp watch-client-transpile watch-client watch-extensions watch-copilot
watch-client                               pnpm run gulp watch-client
watch-extensions                           pnpm run gulp watch-extensions watch-extension-media
transpile-client                           node build/next/index.ts transpile
gulp                                       node --experimental-strip-types --max-old-space-size=8192 ./node_modules/gulp/bin/gulp.js
smoketest                                  node build/lib/preLaunch.ts && cd test/smoke && pnpm run compile && node test/index.js
hygiene                                    pnpm run gulp hygiene
oxlint                                     node build/oxlint.ts
compile-extensions-build                   pnpm run gulp compile-extensions-build
compile-web                                pnpm run gulp compile-web
setup-feed                                 npm install --global @microsoft/artifacts-npm-credprovider --registry https://pkgs.dev.azure.com/artifacts-public/PublicTools/_packaging/AzureArtifacts/npm/registry/ && npm config set registry ...
reauth-feed                                artifacts-npm-credprovider --force
```

同时确认头部字段：

```json
{
  "name": "code-oss-dev",
  "version": "1.151.0",
  "packageManager": "pnpm@12.26.0",
  "distro": "3fd8ada354c632084ccc60dec99c036edb781a90",
```

**规格据此得出的、需要强调的三点**：

1. `test` 脚本**不是**跑测试的入口，它主动 `process.exit(1)` 并提示去 `scripts/` 目录。规格 §12.3 #18 因此写 `scripts\test.bat --run <file>`。
2. `gulp` 是 `node …/gulp/bin/gulp.js`，所以 `pnpm run gulp <task>` 会把 `<task>` 作为参数透传（pnpm 不要求 `--`）；npm 需要 `npm run gulp -- <task>`。规格 §10.3 的"命令写法纠正"由此得出。
3. `build-fast` 支持 `--client-only`（见 `.github/copilot-instructions.md` 原文，§2.1）。

### 2.1 `.github/copilot-instructions.md` 的验证惯例（原文摘录）

```
- `pnpm run typecheck-client` for the main sources under `src/`
- `pnpm run gulp compile-extensions` for built-in extensions
- `pnpm run typecheck` from the `build` folder for build tooling
…
use `pnpm run build-fast --client-only`. It supports cold builds and file-granular incremental
updates without starting a watcher or building extensions. Use `pnpm run build-fast` when
extension and Copilot outputs are also needed.
…
Reserve `pnpm run transpile-client` for an intentional clean client rebuild.
…
Prefer `pnpm run oxlint <changed files>` for targeted linting. The repository installs
dependencies with pnpm (the `packageManager` field of `package.json` pins the version);
never install them with npm or yarn.
…
Use `scripts/test.sh` (or `scripts\test.bat` on Windows) for unit tests and
`scripts/test-integration.sh` (or `scripts\test-integration.bat` on Windows) for integration tests.
```

`vscode/AGENTS.md` 全文（986 B，UTF-8，`read` 工具报 binary 是因为含 BOM，实际可按 UTF-8 读出）：

```markdown
# VS Code Agents Instructions

This file provides instructions for AI coding agents working with the VS Code codebase.

For detailed project overview, architecture, coding guidelines, and validation steps, see the [Copilot Instructions](.github/copilot-instructions.md).

Prefer `CancellationToken`/`CancellationTokenSource` internally and adapt `AbortSignal` only at native or third-party API boundaries; see the [cancellation guidance](.github/copilot-instructions.md#cancellation).
```

---

## 3. `vscode/` 工作树状态与恢复命令依据

### 3.1 工作树被清空（规格 §1.3 的依据）

```powershell
PS> git -C vscode status --porcelain | Group-Object { $_.Substring(0,2) } | Select-Object Count,Name
Count Name
----- ----
22397 D
   33 ??

PS> git -C vscode ls-files | Measure-Object
Count
-----
    0

PS> git -C vscode rev-parse HEAD
569d349e642f57dff48c015071be87fb1731b5ad
```

逐文件存在性：

```powershell
PS> cd vscode; foreach ($p in @('package.json','product.json','build/gulpfile.extensions.ts','build/lib/extensions.ts','AGENTS.md','.github/copilot-instructions.md')) { "{0,-46} exists={1}" -f $p,(Test-Path $p) }
package.json                                   exists=False
product.json                                   exists=False
build/gulpfile.extensions.ts                   exists=True
build/lib/extensions.ts                        exists=True
AGENTS.md                                      exists=True
.github/copilot-instructions.md                exists=True
```

即：HEAD 里有 22397 个跟踪文件被**同时**从索引和工作树删除（`D ` = 已暂存删除），只剩 33 个未跟踪文件。`git ls-files` 为 0，索引为空。

### 3.2 恢复命令

规格 §1.3 给的是：

```powershell
git -C vscode checkout -f HEAD -- .
```

依据：索引为空 + 工作树删除，`git checkout -f HEAD -- .` 会同时用 HEAD 的内容重建索引与工作树；未跟踪的 33 个文件不受影响（不在 HEAD 里，不会被覆盖）。

**本文档作者未执行该命令**——`vscode/` 不在本任务的写作用域（任务契约 `Out of scope: vscode/, src-tauri/, ui/, .agent-teams/`），仅记录判据，执行归 `ext-core` / `brand-build`。

### 3.3 `git show HEAD:<path>` 可读性验证

```powershell
PS> git -C vscode show HEAD:package.json | Select-Object -First 5
{
  "name": "code-oss-dev",
  "version": "1.151.0",
  "packageManager": "pnpm@12.26.0",
  "distro": "3fd8ada354c632084ccc60dec99c036edb781a90",
```

因此本报告中所有 `vscode/` 侧引用都是 HEAD 的内容，不是工作树。

---

## 4. `build/gulpfile.extensions.ts` 硬编码编译列表

```powershell
PS> Select-String -Path %TEMP%\vsc-head\build__gulpfile.extensions.ts -Pattern 'tsconfig|compilations|const .*: ICompileTask'
41: // const compilations = glob.sync('**/tsconfig.json', {
45: const compilations = [
46: 'extensions/configuration-editing/tsconfig.json',
...
65: 'extensions/markdown-language-features/tsconfig.json',
66: 'extensions/markdown-math/tsconfig.json',
67: 'extensions/merge-conflict/tsconfig.json',
68: 'extensions/mermaid-markdown-features/tsconfig.json',
69: 'extensions/terminal-suggest/tsconfig.json',
70: 'extensions/microsoft-authentication/tsconfig.json',
...
83: 'extensions/vscode-colorize-perf-tests/tsconfig.json',
84: 'extensions/vscode-test-resolver/tsconfig.json',
86: '.vscode/extensions/vscode-selfhost-test-provider/tsconfig.json',
...
105: export function createExtensionTasks(tsconfigFile: string, repoRoot = root) {
107: const relativeDirname = path.dirname(tsconfigFile.replace(/^(.*\/)?extensions\//i, ''));
119: const out = getCompilerOptionsFromTsConfig(absolutePath).outDir ?? path.join(repoRoot, srcRoot, 'out');
226: const tasks = compilations.map(tsconfigFile => createExtensionTasks(tsconfigFile));
```

任务名（第 228–309 行）：

```
228: const transpileExtensionsTask = task.define('transpile-extensions', task.parallel(...tasks.map(t => t.transpileTask)));
231: export const compileExtensionsTask = task.define('compile-extensions', task.parallel(...tasks.map(t => t.compileTask)));
234: export const watchExtensionsTask = task.define('watch-extensions', task.parallel(...tasks.map(t => t.watchTask)));
239: export const compileExtensionMediaTask = task.define('compile-extension-media', () => ext.buildExtensionMedia(false));
242: export const watchExtensionMedia = task.define('watch-extension-media', () => ext.buildExtensionMedia(true));
245: export const compileExtensionMediaBuildTask = task.define('compile-extension-media-build', () => ext.buildExtensionMedia(false, '.build/extensions'));
255: export const cleanExtensionsBuildTask = task.define('clean-extensions-build', util.rimraf('.build/extensions'));
266: export const compileNonNativeExtensionsBuildTask = task.define('compile-non-native-extensions-build', …);
276: export const compileNativeExtensionsBuildTask = task.define('compile-native-extensions-build', …);
285: export const compileCopilotExtensionBuildTask = task.define('compile-copilot-extension-build', …);
295: export const compileAllExtensionsBuildTask = task.define('compile-extensions-build', …);
```

**规格 §13.3 的接入点依据**：第 41 行的 glob 已被注释，第 45 行是硬编码数组，索引 `'extensions/terminal-suggest/tsconfig.json'` 在**第 69 行**，故插入位置明确。

---

## 5. `build/lib/extensions.ts` 的打包过滤与 `fromVsix`

### 5.1 `excludedExtensions` / 打包过滤（第 356–377、456–470 行）

```
356: const nativeExtensions = [
357: 	'git',
358: 	'microsoft-authentication',
359: ];
361: const excludedExtensions = [
362: 	'copilot',
363: 	'vscode-api-tests',
364: 	'vscode-colorize-tests',
365: 	'vscode-colorize-perf-tests',
366: 	'vscode-test-resolver',
367: 	'ms-vscode.node-debug',
368: 	'ms-vscode.node-debug2',
369: ];
380: const builtInExtensions: IExtensionDefinition[] = productJson.builtInExtensions || [];
381: const webBuiltInExtensions: IExtensionDefinition[] = productJson.webBuiltInExtensions || [];
...
459: 		(glob.sync('extensions/*/package.json') as string[])
467: 			.filter(({ name }) => excludedExtensions.indexOf(name) === -1)
468: 			.filter(({ name }) => builtInExtensions.every(b => b.name !== name))
469: 			.filter(({ manifestPath }) => (forWeb ? isWebExtension(require(manifestPath)) : true))
```

**结论（规格 §13.3 第 5 条）**：新扩展 `extensions/techwriter` 会被 `glob.sync('extensions/*/package.json')` 自动扫到；因为 `techwriter` **不在** `excludedExtensions`、**不在** `product.json#builtInExtensions`，两条 filter 都通过，自动纳入 `.build/extensions`。**反过来**：若把它加进 `product.json#builtInExtensions`，第 468 行会把它**排除**出本地打包流（那是"外部下载扩展"名单）。这是规格里最容易被做反的一条。

### 5.2 `fromVsix`（第 305–328 行）

```
305: export function fromVsix(vsixPath: string, { name: extensionName, version, sha256, metadata }: IExtensionDefinition): Stream {
306: 	fancyLog('Using local VSIX for extension:', ansiColors.yellow(`${extensionName}@${version}`), '...');
310: 	return gulp.src(vsixPath)
312: 		.pipe(mapStreamSync((f: File) => {
313: 			const hash = crypto.createHash('sha256');
314: 			hash.update(f.contents as Buffer);
315: 			const checksum = hash.digest('hex');
316: 			if (checksum !== sha256) {
317: 				throw new Error(`Checksum mismatch for ${vsixPath} (expected ${sha256}, actual ${checksum}))`);
318: 			}
321: 		.pipe(vinylZip.src())
322: 		.pipe(filter('extension/**'))
323: 		.pipe(rename(p => p.dirname = p.dirname!.replace(/^extension\/?/, '')))
326: 		.pipe(jsonEditor({ __metadata: metadata }))
```

### 5.3 `getExtensionDownloadStream` 的 `vsix` 分支（`build/lib/builtInExtensions.ts:78-99`）

```
78: function getExtensionDownloadStream(extension: IExtensionDefinition) {
81: 	if (extension.vsix) {
82: 		input = ext.fromVsix(path.join(root, extension.vsix), extension);
83: 	} else if (extension.platformSpecific) {
91: 		input = ext.fromGithub(extension, { asset });
92: 	} else if (productjson.extensionsGallery?.serviceUrl) {
93: 		input = ext.fromMarketplace(productjson.extensionsGallery.serviceUrl, extension);
94: 	} else {
95: 		input = ext.fromGithub(extension);
```

`IExtensionDefinition`（同文件）：

```ts
export interface IExtensionDefinition {
	name: string;
	version: string;
	sha256: string;
	repo: string;
	platforms?: string[];
	vsix?: string;
	platformSpecific?: { [target: string]: string };
	metadata: { id: string; publisherId: {...}; publisherDisplayName: string; };
```

**结论**：`product.json#builtInExtensions` 里给 `vsix: "<相对 vscode/ 的路径>"` 即可完全离线内置一个外部扩展；sha256 会被校验。这是规格 §11.3-A.3 的依据。

### 5.4 `buildExtensionMedia` 的硬编码列表（第 736–761 行）

```
739: 	{ script: 'notebook-renderers/esbuild.notebook.mts', tsconfig: 'notebook-renderers/tsconfig.json' },
740: 	{ script: 'pdf-preview/esbuild.webview.mts', tsconfig: 'pdf-preview/preview-src/tsconfig.json' },
741: 	{ script: 'simple-browser/esbuild.webview.mts', tsconfig: 'simple-browser/preview-src/tsconfig.json' },
744: export function buildExtensionMedia(isWatch: boolean, outputRoot?: string): Promise<void> {
```

**结论（规格 §13.3 第 4 条）**：`media/` 走 esbuild 的只有 3 个内置扩展，且是硬编码。我们的 `media/` 用纯 JS、不加进这个列表，因此**无需改动** `build/lib/extensions.ts`。

---

## 6. `vscode/product.json` 全字段与 `builtInExtensions`

```powershell
PS> $j = Get-Content %TEMP%\vsc-head\product.json -Raw | ConvertFrom-Json
PS> foreach ($p in $j.PSObject.Properties) { ... }
```

顶层字段（`字段 = 类型/值`，字符串字段给值）：

```
nameShort                                = Code - OSS
nameLong                                 = Code - OSS
applicationName                          = code-oss
dataFolderName                           = .vscode-oss
sharedDataFolderName                     = .vscode-oss-shared
win32MutexName                           = vscodeoss
licenseName                              = MIT
licenseUrl                               = https://github.com/microsoft/vscode/blob/main/LICENSE.txt
serverLicenseUrl                         = https://github.com/microsoft/vscode/blob/main/LICENSE.txt
serverGreeting                           = array[0]
serverLicense                            = array[0]
serverApplicationName                    = code-server-oss
serverDataFolderName                     = .vscode-server-oss
tunnelApplicationName                    = code-tunnel-oss
win32DirName                             = Microsoft Code OSS
win32NameVersion                         = Microsoft Code OSS
win32RegValueName                        = CodeOSS
win32x64AppId                            = {{D77B7E06-80BA-4137-BCF4-654B95CCEBC5}
win32arm64AppId                          = {{D1ACE434-89C5-48D1-88D3-E2991DF85475}
win32x64UserAppId                        = {{CC6B787D-37A0-49E8-AE24-8559A032BE0C}
win32arm64UserAppId                      = {{3AEBF0C8-F733-4AD4-BADE-FDB816D53D7B}
win32AppUserModelId                      = Microsoft.CodeOSS
win32ShellNameShort                      = C&ode - OSS
win32TunnelServiceMutex                  = vscodeoss-tunnelservice
win32TunnelMutex                         = vscodeoss-tunnel
darwinBundleIdentifier                   = com.visualstudio.code.oss
darwinProfileUUID                        = 47827DD9-4734-49A0-AF80-7E19B11495CC
darwinProfilePayloadUUID                 = CF808BE7-53F3-46C6-A7E2-7EDB98A5E959
linuxDesktopName                         = com.visualstudio.CodeOSS
linuxIconName                            = code-oss
licenseFileName                          = LICENSE.txt
reportIssueUrl                           = https://github.com/microsoft/vscode/issues/new
urlProtocol                              = code-oss
agentsTelemetryAppName                   = agents
webviewContentExternalBaseUrlTemplate    = https://{{uuid}}.vscode-cdn.net/insider/ef65ac1ba57f57f2a3961bfe94aa20481caca4c6/out/vs/workbench/contrib/webview/browser/pre/
builtInExtensions                        = array[3]
builtInExtensionsEnabledWithAutoUpdates  = array[1]
defaultChatAgent                         = object[extensionId,…]
trustedExtensionAuthAccess               = object[github,github-enterprise,microsoft]
onboardingKeymaps                        = array[6]
onboardingThemes                         = array[6]
sessionsWindowAllowedExtensions          = array[0]
voiceWsUrl                               = wss://falcon-caas.mai.microsoft.com/voice-code/api/v1/realtime/voice
```

`builtInExtensions`（**实测只有 3 项，且不含 remote-ssh**）：

```
ms-vscode.js-debug-companion     1.1.3    sha256 7380a890…de93   repo https://github.com/microsoft/vscode-js-debug-companion
ms-vscode.js-debug               1.140.1  sha256 7accf785…1897   repo https://github.com/microsoft/vscode-js-debug
ms-vscode.vscode-js-profile-table 1.0.11  sha256 a962a1e6…8ae9   repo https://github.com/microsoft/vscode-js-profile-visualizer
```

`builtInExtensionsEnabledWithAutoUpdates = ["GitHub.copilot-chat"]`、`defaultChatAgent.extensionId = "GitHub.copilot"`。

**关键发现（规格 §10.1 最后一行与 §11.3-A.4 的依据）**：

```powershell
PS> git -C vscode show HEAD:product.json | Select-String -Pattern 'extensionsGallery|quality'
（无输出）
```

`product.json` 里**既没有** `extensionsGallery`，**也没有** `quality`。并且 `build/hygiene.ts` 会主动禁止 `extensionsGallery`：

```
96: 		if (product.extensionsGallery) {
97: 			console.error(`product.json: Contains 'extensionsGallery'`);
```

因此规格里写死：**fork 不启用任何扩展市场（含 Open VSX）**，外部扩展只能走"内置打包（本地 VSIX）"或用户手工 `Install from VSIX`。这直接决定了 §11.3 的 `open-remote-ssh` 分发方式。

---

## 7. `extensionsApiProposals` 与 `api: "none"` 语义

### 7.1 打包版必须显式授权提案

`src/vs/workbench/services/extensions/common/extensionsProposedApi.ts`（原文）：

```ts
this._envEnablesProposedApiForAll =
    !_environmentService.isBuilt || // always allow proposed API when running out of sources
    (_environmentService.isExtensionDevelopment && productService.quality !== 'stable') ||
    (this._envEnabledExtensions.size === 0 && Array.isArray(_environmentService.extensionEnabledProposedApi));

this._productEnabledExtensions = new Map<string, ApiProposalName[]>();
// NEW world - product.json spells out what proposals each extension can use
if (productService.extensionEnabledApiProposals) { … }

if (!extension.isBuiltin && isNonEmptyArray(extension.enabledApiProposals)) {
    this._logService.error(`Extension '${extension.identifier.value} CANNOT USE these API proposals …`);
    extension.enabledApiProposals = [];
}
```

**结论**：`_envEnablesProposedApiForAll` 的第一项是 `!_environmentService.isBuilt`，即**只有源码运行**才默认放行。`pnpm run gulp vscode-win32-x64` 产物是 `isBuilt = true`，因此必须配 `product.json#extensionEnabledApiProposals`，且 `product.json` 里的列表会**覆盖**扩展自己声明的列表（源码注释："proposals that are listed in product.json override whatever is declared in the extension itself"）。

### 7.2 两个提案名在 1.151 中仍然存在

```powershell
PS> git grep -n -E "^\s*(resolvers|contribViewsRemote)\s*:" HEAD -- src/vs/platform/extensions/common/extensionsApiProposals.ts
216:	contribViewsRemote: {
219:	contribViewsWelcome: {
426:	resolvers: {
```

```
216: 	contribViewsRemote: {
217: 		proposal: 'https://raw.githubusercontent.com/microsoft/vscode/main/src/vscode-dts/vscode.proposed.contribViewsRemote.d.ts',
426: 	resolvers: {
427: 		proposal: 'https://raw.githubusercontent.com/microsoft/vscode/main/src/vscode-dts/vscode.proposed.resolvers.d.ts',
```

### 7.3 `"api": "none"` 的真实语义（避免误判为"扩展被禁用"）

```powershell
PS> git grep -n "api === 'none'" HEAD -- src/vs
src/vs/workbench/api/common/extHostExtensionService.ts:1201:		if (this.packageJSON.api === 'none' || this.isFromDifferentExtensionHost) {
src/vs/workbench/services/extensions/common/extensionDescriptionRegistry.ts:41:		if ((extensionDescription.main || extensionDescription.browser) && extensionDescription.api === 'none') {
```

`extensionDescriptionRegistry.ts:33-44` 原文：

```ts
public static isHostExtension(extensionId, myRegistry, globalRegistry): boolean {
    …
    if ((extensionDescription.main || extensionDescription.browser) && extensionDescription.api === 'none') {
        return true;
    }
    return false;
}
```

**结论**：`api: "none"` 与 `extensionKind: ["ui"]` 配合，表达的是"这个扩展**不依赖**扩展宿主的 API 语义、可以运行在非默认宿主侧"。它**不是**"禁用扩展"。`open-remote-ssh` 的 `package.json` 同时有 `"api": "none"` 和 `"extensionKind": ["ui"]`，是正常的。

---

## 8. `customEditors` / `viewsContainers` JSON Schema

### 8.1 `customEditors`（`src/vs/workbench/contrib/customEditor/common/extensionPoint.ts`）

```ts
const Fields = Object.freeze({
	viewType: 'viewType',
	displayName: 'displayName',
	selector: 'selector',
	priority: 'priority',
	when: 'when',
	maxFileSize: 'maxFileSize',
	accessibilityHelpContent: 'accessibilityHelpContent',
});

const customEditorPrioritySchema = {
	type: 'string',
	enum: [ CustomEditorPriority.default, CustomEditorPriority.option, CustomEditorPriority.explicit ],
	…
};

const customEditorsContributionSchema = {
	required: [ Fields.viewType, Fields.displayName, Fields.selector ],
	additionalProperties: false,
	properties: {
		[Fields.selector]: { type: 'array', items: { properties: { filenamePattern: { type: 'string' } }, additionalProperties: false } },
		[Fields.priority]: {
			anyOf: [ customEditorPrioritySchema, { type: 'object', required: [PriorityFields.textEditor],
				properties: { textEditor: {...}, diffEditor: {...} } } ],
			default: CustomEditorPriority.default
		},
		[Fields.when]: { type: 'string' },
		…
	}
}
```

**要点**（规格 §4.1 严格按此写）：
- 键名是 **`selector`**（单数，数组），不是 `selectors`。
- 每个元素只有 `filenamePattern`，`additionalProperties: false`。
- `priority` 可以是字符串，也可以是**必须含 `textEditor`** 的对象。
- 省略 `priority` 时默认 `default`（普通编辑器）/ `explicit`（diff）。
- `additionalProperties: false` ⇒ 多写一个字段 schema 校验就会报错。

对照内置 `markdown-language-features/package.json` 的实测值：

```json
{ "viewType": "vscode.markdown.preview.editor", "priority": { "diffEditor": "option", "textEditor": "option" }, "selector": [ { "filenamePattern": "*.{md,mkd,…}" } ] }
{ "viewType": "vscode.markdown.editor",         "priority": { "diffEditor": "explicit","textEditor": "option" }, "selector": [ … { "filenamePattern": "*.txt" } ] }
```

两个内置 customEditor 的 `textEditor` 优先级都是 **`option`**，所以我们声明 `default` 就能成为 `.md` 的默认编辑器，**无需修改内置扩展**（规格 §4.2 的依据）。

### 8.2 `viewsContainers`（`src/vs/workbench/api/browser/viewsExtensionPoint.ts`）

```ts
export interface IUserFriendlyViewsContainerDescriptor { id: string; title: string; icon: string; }
40: const viewsContainerSchema: IJSONSchema = {
43:   id: { … "Unique id …" },
48:   title: { description: 'Human readable string used to render the container' },
52:   icon: { description: "Path to the container icon. Icons are 24x24 centered on a 50x40 block and have a fill color of 'rgb(215, 218, 224)' or '#d7dae0'. It is recommended that icons be in SVG…" },
57:   required: ['id', 'title', 'icon']
60: export const viewsContainersContribution: IJSONSchema = { … activitybar / panel … }
```

规格 §8.1 的 `icon` 规格（24×24、`#d7dae0`）直接来自这段 localize 文本。

### 8.3 `activeCustomEditorId` context key

```powershell
PS> git grep -rn "activeCustomEditorId" HEAD -- src/vs
src/vs/workbench/contrib/customEditor/common/customEditor.ts:20:export const CONTEXT_ACTIVE_CUSTOM_EDITOR_ID = new RawContextKey<string>('activeCustomEditorId', '', {…
src/vs/workbench/contrib/customEditor/test/browser/customEditorResolverContribution.test.ts:108: when: `editorAreaFocus && activeCustomEditorId == 'test.pdfEditor'`,
```

规格 §8.6 的 `when: "activeCustomEditorId == 'techwriter.markdown.editor'"` 由此确认可用，且测试代码里有同样的写法先例。

---

## 9. `vscode.d.ts` API 符号存在性

```powershell
PS> $dts = git -C vscode show HEAD:src/vscode-dts/vscode.d.ts
PS> foreach ($sym in @(...)) { 命中则输出 "YES (line N)" }
```

```
export function createTerminal                 YES (line 11665)
export function registerCustomEditorProvider   YES (line 11791)
export function registerWebviewViewProvider    YES (line 11752)
export interface CustomDocument                YES (line 10387)
workspaceState                                 YES (line 8437)
globalState                                    YES (line 8443)
export namespace workspace                     YES (line 14029)
export interface TerminalOptions               YES (line 12467)
export function registerCustomDocument         NO
MarkdownString                                 YES (line 1216)
export interface WebviewViewProvider           YES (line 10334)
asWebviewUri                                   YES (line 9926)
export function getConfiguration               YES (line 14727)
export function registerUriHandler             YES (line 11727)
registerFileSystemProvider                     YES (line 14756)
export interface CustomTextEditorProvider      YES (line 10358)
resolveCustomTextEditor                        YES (line 10378)
export interface WebviewPanelSerializer        YES (line 10207)
export function createWebviewPanel             YES (line 11547)
export function createStatusBarItem            YES (line 11641)
export enum StatusBarAlignment                 YES (line 7545)
export interface CustomDocumentBackup          YES (line 10456)
export namespace commands                      YES (line 10976)
export function executeCommand                 YES (line 11023)
export interface WebviewPanel                  YES (line 10056)
export function registerTextDocumentContentProvider YES (line 14505)
export interface ExtensionContext              YES (line 8418)
subscriptions                                  YES (line 8426)
export interface Webview                       YES (line 9885)
```

**两个需要点出来的结论**：
1. `supportsMultipleEditorsPerDocument` 的注册入口是 `vscode.window.registerCustomEditorProvider`（`CustomTextEditorProvider | CustomEditorProvider` 重载），**不存在** `vscode.workspace.registerCustomDocument` 这样的顶层函数——所以规格 §4.1 明确用 `registerCustomEditorProvider` + `CustomTextEditorProvider`，不要去找 `registerCustomDocument`。
2. 规格里所有 API 名都在这张表里，没有杜撰项。

---

## 10. 内置 `git` 扩展命令表（规格 §8.10 的依据）

```powershell
PS> $g = Get-Content %TEMP%\vsc-head\extensions__git__package.json -Raw | ConvertFrom-Json
PS> "name=$($g.name) version=$($g.version) main=$($g.main) activationEvents=$($g.activationEvents -join ',')"
name=git version=10.0.0 main=./out/main activationEvents=*,onEditSession:file,onFileSystem:git,onFileSystem:git-show
PS> ($g.contributes.PSObject.Properties | ForEach-Object Name) -join ','
commands,continueEditSession,keybindings,menus,submenus,configuration,colors,configurationDefaults,viewsWelcome
```

命令总数实测 `$g.contributes.commands.Count` = **183**。与规格 §8.10 映射表直接对应的摘录：

```
git.continueInLocalClone / git.clone / git.init / git.openRepository / git.refresh
git.openChange / git.openAllChanges / git.openFile / git.openHEADFile
git.stage / git.stageAll / git.stageAllTracked / git.stageAllUntracked / git.stageChange / git.stageFile
git.unstage / git.unstageAll / git.unstageChange / git.unstageFile
git.clean / git.cleanAll / git.cleanAllTracked / git.cleanAllUntracked
git.commit / git.commitAmend / git.commitStaged / git.commitAll / git.commitAllNoVerify …
git.checkout / git.checkoutDetached / git.branch / git.deleteBranch / git.renameBranch
git.merge / git.rebase / git.createTag / git.deleteTag
git.fetch / git.fetchPrune / git.fetchAll / git.fetchRef
git.pull / git.pullRebase / git.pullFrom / git.push / git.pushForce / git.pushTo / git.pushTags
git.sync / git.syncRebase / git.publish
git.stash / git.stashStaged / git.stashIncludeUntracked / git.stashPop / git.stashApply / git.stashDrop / git.stashDropAll / git.stashView
git.blame.toggleEditorDecoration / git.blame.toggleStatusBarItem
git.viewCommit / git.viewChanges / git.viewStagedChanges / git.viewUntrackedChanges
git.api.getRepositories / git.api.getRepositoryState / git.api.getRemoteSources
```

`vscode.git` 扩展 API 的入口（`extensions/git/src/api/git.d.ts` + `api1.ts`）：

```
git.d.ts:9:   export interface Git {
git.d.ts:236: export interface Repository {
git.d.ts:131: export interface RepositoryState {
git.d.ts:147: export interface RepositoryUIState {
api1.ts:398: export class ApiGit implements Git {
api1.ts:416: export class ApiImpl implements API {
api1.ts:588: const api = extension.getAPI(1);
```

**结论**：`getAPI(1)` 是正确入口（`ApiImpl.getAPI` 在 `api1.ts:588` 附近被调用），但**跨宿主不可用**（我们的扩展是 `ui`，`vscode.git` 是 workspace 扩展），所以规格 §8.10 把 `git.*` 命令透传定为主路径，`getAPI` 只作本地窗口的可选增强。

---

## 11. `build/gulpfile.vscode.ts` 的 win32 任务与产物路径

```powershell
PS> git -C vscode show HEAD:build/gulpfile.vscode.ts | Select-String -Pattern "task\.define\('vscode-|buildRoot|path\.join\(root, '\.\.'"
141: const out = sourceFolderName;
501: let out = '';
568: const buildRoot = path.dirname(root);
591: util.rimraf(path.join(buildRoot, destinationFolderName)),
632: task.task(task.define('vscode-min', task.series(vscodeMin)));
```

关键代码段（原文）：

```ts
136: function packageTask(platform: string, arch: string, sourceFolderName: string, destinationFolderName: string, _opts?: { stats?: boolean }) {
137: 	const destination = path.join(path.dirname(root), destinationFolderName);
…
568: const buildRoot = path.dirname(root);
570: const BUILD_TARGETS = [
571: 	{ platform: 'win32', arch: 'x64' },
572: 	{ platform: 'win32', arch: 'arm64' },
…
578: BUILD_TARGETS.forEach(buildTarget => {
579: 	const dashed = (str: string) => (str ? `-${str}` : ``);
586: 	const [vscode, vscodeMin] = ['', 'min'].map(minified => {
587: 		const sourceFolderName = `out-vscode${dashed(minified)}`;
588: 		const destinationFolderName = `VSCode${dashed(platform)}${dashed(arch)}`;
590: 		const packageTasks: task.Task[] = [
591: 			compileNativeExtensionsBuildTask,
592: 			util.rimraf(path.join(buildRoot, destinationFolderName)),
593: 			packageTask(platform, arch, sourceFolderName, destinationFolderName, opts),
594: 		];
600: 		const vscodeTaskCI = task.define(`vscode${dashed(platform)}${dashed(arch)}${dashed(minified)}-ci`, task.series(...packageTasks));
602: 		const vscodeTask = task.define(`vscode${dashed(platform)}${dashed(arch)}${dashed(minified)}`, task.series(
603: 			copyCodiconsTask,
604: 			cleanExtensionsBuildTask,
605: 			compileNonNativeExtensionsBuildTask,
606: 			compileCopilotExtensionBuildTask,
607: 			compileExtensionMediaBuildTask,
608: 			writeISODate('out-build'),
609: 			esbuildBundleTask,
610: 			vscodeTaskCI
611: 		));
615: 	if (process.platform === platform && process.arch === arch) {
616: 		task.task(task.define('vscode', task.series(vscode)));
```

**推导**：
- `root` = `C:\Users\wymve\Desktop\tech-writer\vscode` ⇒ `path.dirname(root)` = `C:\Users\wymve\Desktop\tech-writer`
- `destinationFolderName` = `VSCode-win32-x64`
- 产物目录 = **`C:\Users\wymve\Desktop\tech-writer\VSCode-win32-x64`**
- 任务名 = `vscode-win32-x64`（及 `vscode-win32-x64-min`、`vscode-win32-x64-ci`）
- 打包链里含 `compileCopilotExtensionBuildTask`（这一条在 `extensions/copilot` 依赖缺失时会卡住，已登记为规格 §16.2 的风险）

---

## 12. 品牌化资源与 inno 字段

资源清单（`git ls-tree -r HEAD resources/win32 --name-only`）关键项：

```
resources/win32/VisualElementsManifest.xml
resources/win32/appx/AppxManifest.xml
resources/win32/bin/code.cmd
resources/win32/bin/code.sh
resources/win32/bin/copilot.sh
resources/win32/code.ico
resources/win32/code_150x150.png
resources/win32/code_70x70.png
resources/win32/inno-big-100.bmp … inno-big-250.bmp   （100/125/150/175/200/225/250 共 7 档）
resources/win32/inno-small-100.bmp … inno-small-250.bmp
resources/win32/versioned/bin/code.cmd
resources/win32/versioned/bin/code.sh
resources/win32/{c,cpp,go,python,java,typescript,…}.ico   （语言图标，不需改）
```

`build/win32/code.iss` 的品牌相关行（原文）：

```
8: AppId={#AppId}
9: AppName={#NameLong}
11: AppPublisher=Microsoft Corporation
12: AppPublisherURL=https://code.visualstudio.com/
18: OutputBaseFilename=VSCodeSetup
23: WizardImageFile="{#RepoDir}\resources\win32\inno-big-100.bmp,…,-250.bmp"
24: WizardSmallImageFile="{#RepoDir}\resources\win32\inno-small-100.bmp,…,-250.bmp"
25: SetupIconFile={#RepoDir}\resources\win32\code.ico
31: AppVersion={#Version}
48: DefaultDirName={userpf}\{#DirName}
51: DefaultDirName={pf}\{#DirName}
121: Name: "{group}\{#NameLong}"; Filename: "{app}\{#ExeBasename}.exe"; AppUserModelID: "{#AppUserId}"; …
```

**结论**：`AppName`/`AppId`/`DirName`/`ExeBasename`/`AppUserId` 都由构建变量注入（来自 `product.json`），真正**需要手改的只有** `AppPublisher`、`AppPublisherURL`、`OutputBaseFilename` 三行——与规格 §10.2 一致。`bin/code.cmd`/`code.sh` 里写死的 `Code.exe` 需要同步改名（规格 §10.4）。

---

## 13. 远端 `wym@192.168.125.131` 连通性（规格 §11.4 R0）

```powershell
PS> $r = Test-NetConnection -ComputerName 192.168.125.131 -Port 22 -InformationLevel Detailed -WarningAction SilentlyContinue
PS> "TcpTestSucceeded = $($r.TcpTestSucceeded)"; "RemoteAddress = $($r.RemoteAddress)"; "PingSucceeded = $($r.PingSucceeded)"
TcpTestSucceeded = True
RemoteAddress = 192.168.125.131
PingSucceeded = False

PS> & ssh -V
OpenSSH_for_Windows_9.5p1, LibreSSL 3.8.2

PS> (Get-Command ssh).Source
C:\Windows\System32\OpenSSH\ssh.exe

PS> (Get-Command sshpass,plink -ErrorAction SilentlyContinue | Select-Object Name,Source)
（无输出：两者都不存在）
```

**结论**：
- TCP/22 可达、ICMP 不可达（与任务书描述一致，属正常）。
- 客户端是 `OpenSSH_for_Windows_9.5p1`。
- **没有 `sshpass`、没有 `plink`** ⇒ 任何"用 OpenSSH 二进制 + 密码自动登录"的方案在本机不可行；`open-remote-ssh` 必须用 `connectionBackend: "ssh2"`（JS 库，能在扩展 UI 里弹密码框），这与规格 §11.3-B 的取舍一致。

未执行的部分（需人工/真机窗口）：R1–R11 需要目标机口令（`<password>`）与 GUI 操作，属于 `remote` 任务的执行范围，本文档不代跑。

---

## 14. 远程扩展选型的许可与设置依据

### 14.1 仓库元数据（MIT 许可）

```
GET https://api.github.com/repos/jeanp413/open-remote-ssh
"description":"VSCode Remote Development: Open any folder on a remote machine using SSH."
"created_at":"2022-07-19T03:44:05Z"
"pushed_at":"2026-11-16T03:24:21Z"
"default_branch":"master"
"license":{"key":"mit","name":"MIT License","spdx_id":"MIT","url":"https://api.github.com/licenses/mit"}
"stargazers_count":699, "forks_count":161, "open_issues_count":52
```

### 14.2 微软 Remote-SSH 的许可限制（否决依据）

微软文档 FAQ 原文（`vscode-docs` 的 `docs/supporting/faq.md`）：

> While the source code for an extension from Microsoft may be open source, **we do not license extensions from Microsoft or its affiliates that are published to and acquired from the Visual Studio Marketplace for use outside of the Visual Studio family of products**: Microsoft Visual Studio, Visual Studio Code, …
>
> … some extensions like Wallaby, Google Cloud Code, and the **VS Code Remote Development extensions use proprietary licenses**.

来源：<https://raw.githubusercontent.com/microsoft/vscode-docs/5e760c81992247c9b2cb93257a83e5d4316d3ded/docs/supporting/faq.md>

另：`LicenseDB` 对 `ms-pre-release-sla-2023` 的条目也写明 "This license applies to the Visual Studio Code Remote Development Extensions."

### 14.3 `open-remote-ssh` 的 VSCode-OSS 配方（规格 §11.3-B 的原文依据）

`https://raw.githubusercontent.com/jeanp413/open-remote-ssh/master/README.md` 原文：

```
## Note for VSCode-OSS users

If you are using VSCode-OSS instead of VSCodium, you need some extra steps to make it work.

Modify the following entries in the plugin settings:

"remote.SSH.serverBinaryName": "codium-server",
"remote.SSH.serverDownloadUrlTemplate": "https://github.com/VSCodium/vscodium/releases/download/${version}${release}/vscodium-reh-${os}-${arch}-${version}${release}.tar.gz",
"remote.SSH.serverVersion": "latest",
"remote.SSH.serverValidation": "force",
…
If the local and remote VSCodium versions don't match, which will be the case on VSCode-OSS,
remote server validation needs to be bypassed. Setting `serverValidation` to `"force"` will
modify the commit of the remote server to make it match the local VSCode commit.
If `serverValidation` is set to `"skip"`, the remote server will skip checking that the commits
match. This option is working only if the remote VSCodium version is `>=1.120`.
```

以及 SSH 前提：

```
## SSH Host Requirements
**Supported**: … x86_64 Debian 8+, Ubuntu 16.04+, CentOS / RHEL 7+ Linux …

## Requirements
**Configuration**
You SSH server's configuration needs to have the following setting:
- `AllowTcpForwarding yes`
```

> **与 README 的一处偏离**：README 的 OSS 配方用 `serverValidation: "force"`；规格 §11.3-B 选 `"skip"`。理由：`force` 会**改写远端 server 的 commit**（有副作用、且要求远端可写 reh 目录），`skip` 只跳过校验；远端 reh 是 VSCodium 1.151（≥ 1.120），满足 `skip` 的前提。若 `skip` 在真机上失败，回退顺序是 `force` → 自建 reh。

### 14.4 扩展 `package.json` 关键字段（v0.6.2 实测）

```json
"name": "open-remote-ssh", "publisher": "jeanp413", "version": "0.6.2",
"engines": { "vscode": "^1.70.2" },
"main": "./lib/extension.js", "browser": "./lib/extension.js",
"api": "none",
"extensionKind": ["ui"],
"enabledApiProposals": ["resolvers", "contribViewsRemote"],
"activationEvents": [ "onCommand:openremotessh.openEmptyWindow", …, "onResolveRemoteAuthority:ssh-remote", "onView:sshHosts" ],
"contributes": { "configuration", "views" ({"remote": [{"id":"sshHosts","remoteName":"ssh-remote"}]}), "commands", "menus", "resourceLabelFormatters" }
```

`remote.SSH.*` 关键设置项（`contributes.configuration.properties` 实测存在）：

```
remote.SSH.path                           string  ""        application
remote.SSH.configFile                     string  ""        application
remote.SSH.connectionBackend              enum ssh2|native   default "ssh2"   application
remote.SSH.connectTimeout                 number  60
remote.SSH.verifyUnknownHosts             enum accept|ask|reject  default "ask"
remote.SSH.verifyKnownHosts              enum accept|ask|reject  default "reject"
remote.SSH.defaultExtensions             array
remote.SSH.enableDynamicForwarding        boolean default true
remote.SSH.enableAgentForwarding          boolean default true
remote.SSH.serverDownloadUrlTemplate      string (支持 ${quality} ${version} ${commit} ${arch} ${release})
remote.SSH.remotePlatform                 object  hostname→linux|macos|windows
remote.SSH.remoteServerListenOnSocket     boolean default false
remote.SSH.serverInstallPath              object  hostname→path
remote.SSH.serverBinaryName               string  ""
remote.SSH.serverVersion                  string  "match" | "latest" | "closest" | 具体版本
remote.SSH.serverValidation               enum force|skip|strict  default "strict"
remote.SSH.localServerDownload           enum auto|always|off   default "autor"   ← 笔误
```

**`localServerDownload` 的默认值在扩展清单里写成 `"autor"`（少一个 l），不在 enum 列表 `["auto","always","off"]` 里**——这是规格 §11.3-B 要求"必须显式设 `always`"的直接依据。这是一个上游 bug，下游不得依赖其默认行为。

---

## 15. TechWriter 侧基线：48 + 10 个模块

### 15.1 `ui/js/*.js` 48 个（规格 §5 的行数与处置基数）

```powershell
PS> Get-ChildItem ui\js\*.js | Select-Object Name,Length | Sort-Object Length -Descending
PS> (Get-ChildItem ui\js\*.js).Count
48
```

按体积降序（前 12）：

```
app.js        682259      nodegraph.js  345581      markdown.js   110740
agent.js      105108      regmap.js     100754      dock.js        84706
terminal.js    49448      exporter.js    43299      remote.js      38345
refs.js        28981      annotations.js 28274      calc.js        26939
```

处置分布自检（规格 §5 末行）：原样进 Webview 9 + 改造后复用 11 + 重写为 TS 1 + 删除 9 + 暂缓 18 = **48**。

### 15.2 依赖扫描（规格 §6.2 表的来源）

扫描命令（对每个模块统计 `SF.<ns>.` 交叉引用、`__TAURI__`/`invoke(`/`SF.api.` 次数、`dockview`/`SF.dock.` 次数）：

```powershell
foreach ($f in Get-ChildItem ui\js\*.js) {
  $c = Get-Content $f.FullName -Raw
  $inv = ([regex]::Matches($c,'__TAURI__|invoke\(|SF\.api\.')).Count
  $dv  = ([regex]::Matches($c,'dockview|SF\.dock\.')).Count
  $sf  = ([regex]::Matches($c,'SF\.[a-zA-Z]+')).Count
  "{0,-22} tauri={1,-5} dock={2,-5} SFref={3}" -f $f.Name,$inv,$dv,$sf
}
```

结果摘录（关键行）：

```
regmap.js              tauri=0     dock=0     SFref=2
wavedrom.js            tauri=0     dock=0     SFref=1
mermaid.js             tauri=0     dock=0     SFref=1
math.js                tauri=0     dock=0     SFref=1
heading-number.js      tauri=0     dock=0     SFref=1
input-context.js       tauri=0     dock=0     SFref=1
markdown.js            tauri=0     dock=0     SFref=55
outline.js             tauri=0     dock=0     SFref=13
links.js               tauri=2     dock=0     SFref=23
app.js                 tauri=10    dock=16    SFref=1009
dock.js                tauri=0     dock=13    SFref=26
menubar.js             tauri=0     dock=8     SFref=20
terminal.js            tauri=1     dock=4     SFref=19
api.js                 tauri=102   dock=0     SFref=1
```

交叉引用（`SF.<ns>.` 去重后）：

```
markdown.js    -> citations, input, links, math, mermaid, notes, regmap, wavedrom
outline.js     -> headingNumber, markdown, scroll
links.js       -> api, info, markdown, motion, tips
collab.js      -> profile
annotations.js -> collab, input, motion, profile
regmap.js      -> （空）
wavedrom.js    -> （空）
mermaid.js     -> （空）
math.js        -> （空）
```

`SF.info` / `SF.scroll` / `SF.appActions` 的定义位置（这是规格 §6.2 "host.js 必须补的最小面"的依据）：

```powershell
PS> Select-String -Path ui\js\*.js -Pattern 'SF\.(input|info|scroll|settings|appActions|bgImage)\s*='
app.js:166: SF.info = {
app.js:14253: SF.bgImage = { apply: applyGlobalBg, refresh: refreshGlobalBg };
app.js:14487: SF.appActions = SF.appActions || {};
app.js:15921: window.SF.scroll = {
app.js:15930: window.SF.appActions = {
input-context.js:49: window.SF.input = {
settings-store.js:81: window.SF.settings = {
```

### 15.3 渲染围栏名（`markdown.js` 实测）

```
292: var mm = lines[i].match(/^\s*(```+|~~~+)\s*mermaid\s*$/i);
316: var wave = lines[i].match(/^\s*(```+|~~~+)\s*(?:wavedrom|wavejson|wavedrom-json)\s*$/i);
1198: if (SF.regmap) SF.regmap.renderIn(holder);
1199: if (SF.wavedrom) SF.wavedrom.renderIn(holder);
1200: if (SF.mermaid) SF.mermaid.renderIn(holder);
```

即围栏 info string 是 `regmap` / `wavedrom|wavejson|wavedrom-json` / `mermaid`，与 `开发文档.md` §6.7.1/§6.8/§6.13 一致。

### 15.4 Rust 长期文档里唯一需要剥离的 Tauri 调用（`markdown.js`）

```
1215: var api = window.SF.api;
1216: if (api && api.available && text.length >= 40000) {
1218:   var html = await api.renderMarkdown(text);
```

规格 §6.3 的"删除整段分支"由此得出。

### 15.5 `src-tauri/src/*.rs` 9 个 + `build.rs` = 10

```powershell
PS> Get-ChildItem src-tauri\src -Recurse -File | Select-Object Rel,Length
src-tauri\src\agent.rs      113696
src-tauri\src\git.rs         28994
src-tauri\src\local_term.rs  62932
src-tauri\src\main.rs       135661
src-tauri\src\profile.rs      7779
src-tauri\src\refs.rs        27310
src-tauri\src\remote.rs     119872
src-tauri\src\ssh.rs         59648
src-tauri\src\xserver.rs     34507
PS> Get-ChildItem src-tauri -File | Select-Object Name,Length
build.rs            39
Cargo.lock      161671
Cargo.toml        1316
tauri.conf.json   1736
```

`Cargo.toml` 关键依赖（证明"自研 PTY/SSH/远程"的技术栈）：

```toml
version = "1.32.8"
tauri = { version = "2", features = ["protocol-asset"] }
remote-proto = { path = "../remote-proto" }
rusqlite = { version = "0.32", features = ["bundled"] }
russh = { version = "0.65", default-features = false, features = ["ring", "rsa"] }
russh-sftp = "4"
portable-pty = "0.9.0"
pulldown-cmark = "0.12"
rust_xlsxwriter = "0.103"
```

### 15.6 Tauri 命令注册表（规格 §7.3 的完整性依据）

`src-tauri/src/main.rs` 的 `generate_handler![…]` 实测包含 24 条自建命令 + `refs::*`(8) + `ssh::*`(9) + `remote::*`(14) + `local_term::*`(4) + `agent::*`(12) + `git::*`(19) + `profile::*`(4) + `xserver::*`(5)：

```
workspace_root, set_workspace, list_dir, read_doc, write_doc, doc_signature, create_doc,
save_asset, read_asset, export_html, export_file, export_regmap_xlsx, render_markdown,
app_version, open_url, open_path, pick_folder, read_text_file, write_text_file,
write_binary_file, rename_path, delete_path, import_file_bytes
refs_bootstrap, refs_list, refs_upsert, refs_delete, refs_collections, refs_libraries,
refs_library_create, refs_library_rename, refs_library_delete, refs_remove_citations
ssh_profile_list, ssh_profile_save, ssh_profile_delete, ssh_connect, ssh_disconnect,
ssh_list_dir, ssh_read_file, ssh_write_file, ssh_download, ssh_upload
remote_connect, remote_disconnect, remote_fs_list, remote_fs_stat, remote_fs_read,
remote_fs_write, remote_fs_mkdir, remote_fs_rename, remote_fs_remove, remote_exec,
remote_term_open, remote_term_write, remote_term_resize, remote_term_close,
remote_forward_add, remote_forward_remove, remote_forward_list
local_term_open, local_term_write, local_term_resize, local_term_close
agent_config_get, agent_config_set, agent_start, agent_stop, agent_prompt,
agent_new_session, agent_session_list, agent_session_resume, agent_session_delete,
agent_session_rename, agent_approve, agent_answer, agent_workspace_context,
skill_list, skill_read, skill_save, skill_delete, skill_restore_builtin
git_repo_info, git_status, git_stage, git_commit, git_diff, git_show, git_log,
git_branches, git_checkout_commit, git_switch_branch, git_fetch, git_pull, git_push,
git_stash_list, git_stash_push, git_stash_apply, git_stash_drop, git_file_author, git_clean_check
profile_get, profile_set, profile_publish, profile_users
xserver_start, xserver_stop, xserver_status, xserver_set_backend, xserver_diagnose
```

### 15.7 `.techwriter/` 实测布局（规格 §9.1 的依据）

```
.techwriter/graph.json                    21183 B
.techwriter/graph.json.bak                21183 B
.techwriter/library.db                   110592 B
.techwriter/users.json                      117 B
.techwriter/annotations/CHANGELOG.md.json    96 B
.techwriter/annotations/README.md.json       93 B
.techwriter/annotations/开发文档.md.json      99 B
.techwriter/annotations/docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md.json  368 B
.techwriter/docs/CHANGELOG.md.json          256 B
.techwriter/docs/开发文档.md.json             376 B
.techwriter/docs/docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md.json         414 B
```

`users.json` 全文：

```json
{
  "bc5c4379-2d20-4e45-99da-fafb358e11a4": {
    "color": "#c678dd",
    "initials": "WY",
    "name": "wymve"
  }
}
```

`graph.json` 头部（证明 key 是**绝对路径**，规格 §9.1 的风险项）：

```json
{
  "version": 2,
  "docs": {
    "C:/Users/wymve/Desktop/tech-writer/docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md": {
      "path": "C:/Users/wymve/Desktop/tech-writer/docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md",
      "title": "SpaceFibre-ECSS-E-ST-50-11C-中文版.md"
    },
    "C:/Users/wymve/Desktop/tech-writer/CHANGELOG.md": { … },
```

`library.db` 的表清单（`src-tauri/src/refs.rs` 建表语句）：

```
44: CREATE TABLE IF NOT EXISTS meta (
48: CREATE TABLE IF NOT EXISTS libraries (
55: CREATE TABLE IF NOT EXISTS items (
67: CREATE INDEX IF NOT EXISTS idx_items_title ON items(title);
68: CREATE INDEX IF NOT EXISTS idx_items_year ON items(year);
71: CREATE TABLE IF NOT EXISTS collections (
77: CREATE TABLE IF NOT EXISTS item_collections (
82: CREATE TABLE IF NOT EXISTS tags (
86: CREATE TABLE IF NOT EXISTS item_tags (
91: CREATE TABLE IF NOT EXISTS attachments (
98: CREATE INDEX IF NOT EXISTS idx_attachments_item ON attachments(item_id);
99: CREATE TABLE IF NOT EXISTS document_settings (
104: CREATE TABLE IF NOT EXISTS document_aliases (
126: CREATE INDEX IF NOT EXISTS idx_items_library ON items(library_id);
```

行 99–109 的完整定义（`document_settings` / `document_aliases`）：

```sql
CREATE TABLE IF NOT EXISTS document_settings (
    doc_path TEXT PRIMARY KEY,
    style TEXT NOT NULL DEFAULT 'gb-t-7714-2015-numeric',
    locale TEXT NOT NULL DEFAULT 'zh-CN'
);
CREATE TABLE IF NOT EXISTS document_aliases (
    doc_path TEXT NOT NULL,
    old_key TEXT NOT NULL,
    item_id TEXT NOT NULL,
    PRIMARY KEY (doc_path, old_key)
);
```

`refs.rs:110` 还有一行初始化：`INSERT OR IGNORE INTO meta(key, value) VALUES('schema_version', '1');`

路径常量（`refs.rs:24`）：`workspace.join(".techwriter").join("library.db")`。

### 15.8 `ui/js/app.js` 的 14 个侧栏视图（规格 §8.2 的来源）

```
PS> Select-String -Path ui\js\app.js -Pattern 'SIDE_VIEWS\s*='
var SIDE_VIEWS = ['files', 'outline', 'figures', 'annot', 'terms', 'registers', 'annex', 'kb', 'refs', 'git', 'remote', 'agent', 'terminal', 'calc'];
var DEFAULT_ACTIVITY_ORDER = ['files', 'outline', 'kb', 'figures', 'annot', 'terms', 'registers', 'annex', 'refs', 'git', 'remote', 'terminal', 'calc'];
```

规格 §8.2 首轮只落 `outline` / `figures` / `registers` 三个，其余 11 个（`files` 由 Explorer、`git` 由内置 SCM、`remote` 由 open-remote-ssh、`terminal` 由终端面板、`agent`/`kb`/`refs`/`terms`/`annex`/`annot`/`calc` 暂缓）在 §5/§8.2 已逐条交底。

### 15.9 `ui/index.html` 的脚本装载顺序（规格 §6.1 的来源）

```
<script src="vendor/marked.min.js"></script>
<script src="vendor/turndown.js"></script>
<script src="vendor/turndown-plugin-gfm.js"></script>
<script src="vendor/katex.min.js"></script>
<script src="vendor/citeproc.js"></script>
<script src="vendor/pixi.min.js"></script>
<script src="vendor/wavedrom.js"></script>
<script src="vendor/wavedrom-skin-default.js"></script>
<script src="vendor/mermaid.min.js"></script>
<script src="vendor/xterm/xterm.js"></script>
<script src="vendor/highlight/highlight.min.js"></script>
<script src="vendor/dockview/dockview-core.min.js"></script>
<script src="js/core.js"></script>
<script src="js/input-context.js"></script>
…（48 个 js/… 按依赖顺序）…
<script src="js/app.js"></script>
<script src="js/remote.js"></script>
<script src="js/terminal.js"></script>
<script src="js/dock.js"></script>
<script src="js/menubar.js"></script>
<script src="js/font-size.js"></script>
<script src="js/fpga-calc.js"></script>
<script src="js/float-bits.js"></script>
<script src="js/fixed-point.js"></script>
<script src="js/calc.js"></script>
<script src="js/agent.js"></script>
```

规格 §6.1 的 `media/preview.html` 就是这张表**删掉** `citeproc`/`pixi`/`xterm`/`dockview` 与 `app.js` 之后的版本，并插入新建的 `rpc.js`/`host.js`。

---

## 16. `pnpm-workspace.yaml` 与 `build/npm/dirs.ts`

```powershell
PS> git -C vscode show HEAD:pnpm-workspace.yaml | Select-Object -First 50
packages:
  - .eslint-plugin-local
  - .vscode/extensions/vscode-selfhost-import-aid
  - .vscode/extensions/vscode-selfhost-test-provider
  - .vscode/extensions/vscode-pr-pinger
  - extensions
  - extensions/configuration-editing
  - extensions/copilot
  - extensions/copilot/chat-lib
  - extensions/css-language-features
  - extensions/css-language-features/server
  …
  - extensions/markdown-language-features
  - extensions/markdown-math
  - extensions/merge-conflict
  - extensions/mermaid-markdown-features
  - extensions/microsoft-authentication
  …
  - extensions/terminal-suggest
  - extensions/tunnel-forwarding
  - extensions/typescript-language-features
  …
  - extensions/vscode-test-resolver
  - scripts
  - src/vs/sessions/test/e2e
  - test/automation
  …
pnpmfile: .pnpmfile.mjs
nodeLinker: isolated
…
  - ssh2: false
  - utf-8-validate@5.0.10: true
  - windows-foreground-love@0.6.1: true
packageExtensions: …
patchedDependencies: …
```

`build/npm/dirs.ts` 的同一份名单（`export const workspaceMembers = [`，第 16 行起）：

```
16: export const workspaceMembers = [
17: 	'',
18: 	'.eslint-plugin-local',
19: 	'.vscode/extensions/vscode-selfhost-import-aid',
20: 	'.vscode/extensions/vscode-selfhost-test-provider',
21: 	'.vscode/extensions/vscode-pr-pinger',
22: 	'extensions',
23: 	'extensions/configuration-editing',
24: 	'extensions/copilot',
25: 	'extensions/copilot/chat-lib',
…
```

文件头注释说明了两者的关系：

```
9:  * Members of the main pnpm workspace (`pnpm-workspace.yaml` at the repository root), in a fixed
10:  * order. `''` is the repository root. They share the root `pnpm-lock.yaml` and are installed by a
11:  * single `pnpm install` at the root. They include the built-in extensions, which the product build
```

**结论（规格 §13.3 第 2、3 条）**：新增内置扩展必须**同时**改 `pnpm-workspace.yaml` 的 `packages` 与 `dirs.ts` 的 `workspaceMembers`（两份副本），漏一处会让 `pnpm install` 与产品构建的扩展集合不一致。

另：`pnpm-workspace.yaml` 的 `allowBuilds` 里有 `ssh2: false`（第 ~148 行），说明仓库**已允许** `ssh2` 作为可选依赖存在——这对 `open-remote-ssh`（依赖 fork 版 `ssh2`）是好消息：即使它的 native 可选依赖（`cpu-features`/`utf-8-validate`）被禁用，纯 JS 路径也能跑。

---

## 17. 规格文档自检

| 契约验收项 | 规格章节 | 自检结论 |
| --- | --- | --- |
| ① 48 个 `ui/js/*.js` 逐模块处置 | §5（48 行表格，处置词表 5 项，分布 9/11/1/9/18） | 覆盖 |
| ② 10 个 `src-tauri/src/*.rs` 逐模块去向 | §7.1（9 个源文件 + `build.rs`） | 覆盖 |
| ③ 贡献点映射（viewsContainers/views/customEditors/webview/commands/keybindings/configuration/statusBar/存储/SCM/终端/Remote-SSH） | §8.1–§8.12 | 12 小节全覆盖 |
| ④ `.techwriter/`（graph.json/library.db/annotations/users.json）与设置 JSON 兼容/迁移 | §9.1–§9.4 | 覆盖 |
| ⑤ 品牌化与 win32 构建（product.json 字段、图标、构建任务） | §10.1–§10.4 | 覆盖 |
| ⑥ 远程三选一 + 许可 + 离线分发（含 builtInExtensions 只有 3 项、不含 remote-ssh 的事实） | §11.2、§11.3、本报告 §6/§14 | 覆盖 |
| ⑦ canonical 命令清单（逐条对照 scripts 真实名称） | §12（26 条）+ 本报告 §2 | 覆盖 |
| 终端写死 `createTerminal`；`local_term.rs` / `terminal.js` 不迁移 | §8.11、§5、§7.1、附录 A | 覆盖 |
| Git 写死内置 SCM（`vscode.git` API / `git.*` 透传） | §8.10（19 条映射）、§7.1 | 覆盖 |
| 每个结论落到具体文件路径或具体 API/贡献点名 | 全文；§5/§7.1 每行都有路径，§8 每行都有 API/贡献点名 | 覆盖 |
| 远程唯一结论 + 理由 + 未覆盖能力清单（端口转发/X11/techwriter-server 协议） | §11.1、§11.2、§11.5 | 覆盖 |
| 下游照抄的目录结构与文件清单 + `gulpfile.extensions.ts` 接入点 | §13.1、§13.2、§13.3（+本报告 §4） | 覆盖 |
| 不得写入口令 | 全文只出现 `<password>` 占位 | 通过：`<password>` 命中 6 处（全部是占位符）；`192.168.125.131` 命中 19 处（仅测试机地址上下文）；`password=` / `passwd:` 赋值形态命中 **0** 处 |

### 17.1 未做/做不了的事（诚实交底）

1. **两条 verify 命令的字面形式在这台机器上跑不了**（`pwsh` 未安装），已按语义等价执行并留证（§1）。建议把契约 verify 改成 `powershell.exe`。
2. **没有执行任何构建**：`vscode/` 工作树被清空且不在本任务写作用域；`pnpm install` / `gulp` 全部未跑。规格 §12 的命令正确性来自 `package.json` scripts 与 gulpfile 的源码核实，**不是**执行结果。
3. **没有在真机上跑 R1–R11**：缺少远端口令与 GUI 窗口，属 `remote` 任务执行范围。R0（TCP/22）已实测。
4. **`open-remote-ssh` 的 VSIX 未下载、sha256 未计算**：规格 §11.3-A 给出了步骤与字段，实际下载与校验归 `remote` 任务。
5. **`library.db` 的 schema 未用 `sqlite3 .schema` 交叉验证**：只从 `refs.rs` 的 `CREATE TABLE IF NOT EXISTS` 语句读取。规格局限了"首轮不碰该文件"，Phase 2 实现前必须补一次真实 `.schema` dump（规格 §9.2 已写死这条要求）。
