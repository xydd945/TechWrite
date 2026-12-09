# VS Code 1.151.0 源码基线恢复与可构建验证（t1 baseline）

- 日期：2026-12-09
- 执行人：platform（构建基线与发行）
- 任务：t1 [baseline] — VS Code 源码基线恢复与可构建验证
- 结论：**基线达成**。`vscode/` 已从「工作区跟踪文件被全部删除」恢复为完整开发树，依赖安装、client 全量编译、内置扩展编译、开发版启动、win32 产物打包全部跑通（除一处可选依赖），且 `vscode` 工作区 `git status` 回到 **0 条**。
- 本文档中所有命令、耗时、退出码均为本次会话真实执行记录；日志原文见 §10。

---

## 1. 基线事实

| 项 | 值 |
|---|---|
| 仓库路径 | `C:\Users\wymve\Desktop\tech-writer` |
| VS Code 源码树 | `vscode\`（独立 git 克隆） |
| git HEAD | `569d349e642f57dff48c015071be87fb1731b5ad` |
| `package.json` version | `1.151.0` |
| `packageManager` | `pnpm@12.26.0` |
| Node.js | `v24.22.3`（= `.nvmrc`，满足 preinstall 的版本校验） |
| npm | `11.19.1` |
| pnpm（全局） | `12.23.0`（**未使用**；实际安装统一走 `npx --yes pnpm@12.26.0`，与 `packageManager` 一致） |
| git | `2.56.1.windows.1` |
| MSVC 工具集 | Visual Studio 2022 BuildTools，MSVC `14.44.35207` |
| Windows SDK | `10.0.26100.0`（`signtool.exe` 存在但**默认不在 PATH**） |
| Electron | `43.8.13`（`nativeBuild.target`） |
| C 盘剩余 | 修复前 ~84.6 GB |

恢复后关键目录体积：

| 目录 | 文件数 | 体积 |
|---|---|---|
| `vscode\node_modules` | 117,898 | 3.06 GB |
| `vscode\out` | 14,670 | 0.64 GB |
| `vscode\.build` | 255 | 0.36 GB |
| `vscode\remote\node_modules` | 5,669 | 0.60 GB |
| `vscode\build\node_modules` | 21,979 | 0.21 GB |
| `VSCode-win32-x64`（win32 产物，**仓库根目录，vscode 之外**） | 2,903 | 1.35 GB |

---

## 2. 步骤 1：恢复工作区

### 2.1 初始状态判定

`git -C vscode status --porcelain -uall` 共 26,627 条：

- `D ` （staged delete）22,397 条
- `?? `（untracked）4,230 条

关键推论：**4,230 个仍在磁盘上的文件不在索引里**（index 被 `git rm --cached` 清空），因此它们既显示为 staged delete 又显示为 untracked。据此**先只恢复索引、不动工作区**，就能看出磁盘文件是否与 HEAD 有差异：

```powershell
git -C vscode restore --staged .        # 仅恢复索引，工作区不受影响
# → EXIT=0，耗时 0.1 s
```

恢复索引后 `git status --porcelain -uall`：` D` 18,167 条、` M` **0 条**、`??` **0 条**。

> 结论：磁盘上留存的 4,230 个文件与 HEAD **逐字节一致**，不存在任何本地修改。因此后续 `git restore --worktree` 无需备份、无覆盖风险（故未使用 `.tmp-restore-backup/`，也未执行任何 `git clean`）。

### 2.2 工作区恢复：git-lfs 缺失导致的一次失败

```powershell
git -C vscode restore --worktree .
# → EXIT=128，5.4 s
# fatal: extensions/copilot/test/simulation/cache/base.sqlite: smudge filter lfs failed
# git-lfs filter-process: line 1: git-lfs: command not found
```

**根因**：本机无 `git-lfs` 二进制；`extensions/copilot/.gitattributes` 声明 `*.sqlite filter=lfs diff=lfs merge=lfs -text`。仓库根 `.gitattributes` 与 `.git/info/attributes` 均不含 LFS 规则，LFS 只影响 `extensions/copilot/**/*.sqlite`（copilot 模拟测试夹具）。

**处置（不改全局、不改 `.git/config`）**：仅对本次 restore 命令用 `-c` 覆盖 filter 配置：

```powershell
git -C vscode -c filter.lfs.process= -c filter.lfs.smudge= -c filter.lfs.clean= -c filter.lfs.required=false restore --worktree .
# → EXIT=0，35.2 s
```

结果：`git status --porcelain -uall` → **0 条**（`src/vs`、根 `package.json` 全部就位）。

**代价（需下游知悉）**：`extensions/copilot/test/simulation/cache/*.sqlite` 落盘为 LFS 指针文本而非真实 SQLite 文件；这些是 copilot 模拟测试夹具，**不影响编译、启动与 win32 打包**。若要还原真实内容需安装 `git-lfs`（属全局工具链改动，未做，需 captain 批准）。

---

## 3. 步骤 2：依赖安装

### 3.1 最终可用命令

```powershell
cd C:\Users\wymve\Desktop\tech-writer\vscode
$env:PYTHON        = 'C:\Users\wymve\Desktop\tech-writer\.tmp-build\python-3.12.8\python.exe'
$env:npm_config_python = $env:PYTHON
$env:PNPM_CONFIG_FROZEN_LOCKFILE = 'true'   # 冻结锁文件，不改 pnpm-lock.yaml
npx --yes pnpm@12.26.0 install
# → EXIT=0
```

安装过程中 `vscode` 工作区的 `git status` 全程保持 0 条（`node_modules`/`out`/`.build` 均被 gitignore）。

### 3.2 安装过程与真实耗时（6 轮，全部记录）

| 轮次 | 命令 | 退出码 | 耗时 | 失败点 |
|---|---|---|---|---|
| run1 | `npx --yes pnpm@12.26.0 install`（首个 `PYTHON`-less 尝试） | **1** | 491.1 s | 全部 native 编译失败：找不到 Python |
| run2 | 同上 + `PYTHON` | **1** | 57.6 s | `@vscode/deviceid`：MSB8040 需 Spectre 库 |
| run3 | + 手动 patch deviceid | **1** | 26.5 s | 补丁写入 BOM 破坏 `binding.gyp`；另有 3 个包同样需 Spectre |
| run4 | + 批量 patch 8 个 `binding.gyp` | **1** | 172.8 s | `@vscode/sqlite3` 的 `deps/sqlite3.gyp` 未被覆盖 |
| run5 | + 全量 `*.gyp` 扫描 patch（root 树 14 个） | **1** | 148.5 s | 根 `postinstall` 拉起的 **`remote/` 独立安装根**同样命中 Spectre |
| run6 | + 补丁 `remote/node_modules`（9 个） | **0** | 73.3 s | — ✅ |

累计安装墙钟约 **16.2 分钟**（不含下载缓存复用）。run1 本身含：`preinstall` 下载 Electron 头 + Node 头、2,160 个包下载（`@anthropic-ai/claude-agent-sdk-win32-x64` 133.94 MB、`@openai/codex-win32-x64` 188.50 MB 等大包）。

### 3.3 失败 A：Electron 头下载被阻断（已自愈）

`build/npm/preinstall.ts` → `node-gyp install --ensure --dist-url https://electronjs.org/headers 43.8.13`：

```
gyp http GET https://electronjs.org/headers/v43.8.13/node-v43.8.13-headers.tar.gz
gyp ERR! stack ConnectTimeoutError: Connect Timeout Error (attempted addresses: 104.18.17.205:443, 104.18.16.205:443, timeout: 10000ms)
```

`electronjs.org`（Cloudflare 104.18.x.x）连接超时，但**重定向目标 `artifacts.electronjs.org` 可达**。`build/npm/nodeGypHeaders.ts` 内置 3 次重试（10 s / 30 s），第 2 次即成功：

```
gyp http 200 https://artifacts.electronjs.org/headers/dist/v43.8.13/node-v43.8.13-headers.tar.gz
gyp info ok
```

**无需镜像、无需改 `package.json` 的 `nativeBuild.disturl`**。头最终落在 `%LOCALAPPDATA%\node-gyp\Cache\43.8.13`（以及 remote 用的 `24.22.3`），并被 `build/npm/headers` 覆盖 `v8-source-location.h` / `v8config.h`。

### 3.4 失败 B：缺少 Python（关键阻塞）

`nativeBuild.buildFromSource: true` 使所有 native 模块走源码编译，node-gyp 需要 Python；本机 `python`/`python3`/`py` 全部不可用（`C:\...\WindowsApps\python.exe` 是应用商店占位符，`--version` 返回 9009）：

```
gyp ERR! find Python - "python3" could not be run
gyp ERR! find Python You need to install the latest version of Python.
gyp ERR! stack Error: Could not find any Python installation to use
```

**处置（不改全局环境、不写 PATH）**：下载 python.org 官方 **embeddable** CPython 到仓库内 `.tmp-build`，仅通过**进程级**环境变量 `PYTHON`/`npm_config_python` 指向它：

```powershell
# 10.58 MB，87.4 s
Invoke-WebRequest https://www.python.org/ftp/python/3.12.8/python-3.12.8-embed-amd64.zip `
  -OutFile .tmp-build\python-3.12.8-embed-amd64.zip
Expand-Archive .tmp-build\python-3.12.8-embed-amd64.zip -DestinationPath .tmp-build\python-3.12.8
# → Python 3.12.8 (MSC v.1942 64 bit)，sysconfig 可用
```

选型依据：`node_modules/npm/node_modules/node-gyp/gyp/pylib/gyp/*.py` 中 **无任何 `distutils` 引用**，故 embeddable 包（无 pip/setuptools）足够；实测编译全通过。

> 该 Python 是**仓库内、非全局**的文件，不需要管理员权限，不修改系统 PATH。建议下游任务复用同一路径，或由 captain 批准后改为正式安装（`winget install Python.Python.3.12`）。

### 3.5 失败 C：MSVC Spectre 缓解库缺失（关键阻塞）

VS 2022 BuildTools 未安装 “MSVC v143 - VS 2022 C++ x64/x86 Spectre-mitigated libs”，`VC\Tools\MSVC\14.44.35207\lib\spectre` 不存在。凡 `binding.gyp` 里写了 `msvs_configuration_attributes.SpectreMitigation = "Spectre"` 的包全部失败：

```
Microsoft.CppBuild.targets(511,5): error MSB8040: 此项目需要缓解了 Spectre 漏洞的库。
```

**处置**：在 **`node_modules`（生成物，非仓库源码）** 中就地删除该属性，并把原文件备份为 `*.gyp.orig`。删除前先 `Remove-Item` 再写回，**打断 pnpm store 的硬链接**，因此内容寻址 store 未被污染（可通过 `.orig` 完整回滚）。

- 规则：`^[ \t]*"msvs_configuration_attributes"\s*:\s*\{[^{}]*"SpectreMitigation"[^{}]*\},?$`（同时覆盖多行块与单行内联两种写法）
- 扫描范围：`vscode\node_modules`、`vscode\remote\node_modules`、`vscode\build\node_modules` 下所有 `*.gyp`
- 实际补丁：**root 树 14 个 + remote 树 9 个 = 23 个 gyp 文件**

root 树被 patch 的包：`@vscode/deviceid`、`@vscode/native-watchdog`、`@vscode/policy-watcher`、`@vscode/spdlog`、`@vscode/sqlite3`（含 `deps/sqlite3.gyp`）、`@vscode/windows-mutex`、`@vscode/windows-process-tree`、`@vscode/windows-registry`、`kerberos`、`native-is-elevated`、`native-keymap`、`node-pty`、`windows-foreground-love`。
remote 树被 patch 的包：`@vscode/deviceid`、`@vscode/native-watchdog`、`@vscode/spdlog`、`@vscode/sqlite3`（含 `deps`）、`@vscode/windows-process-tree`、`@vscode/windows-registry`、`kerberos`、`node-pty`。

编译成功的原生二进制（抽样验证存在）：

```
@parcel+watcher@2.5.6\...\build\Release\watcher.node
@vscode+spdlog@0.15.8\...\build\Release\spdlog.node
@vscode+sqlite3@5.1.12-vscode\...\build\Release\vscode-sqlite3.node
kerberos@2.1.1\...\build\Release\kerberos.node
native-keymap@3.5.0\...\build\Release\keymapping.node
node-pty@1.2.0-beta.19\...\build\Release\conpty.node
node-pty@1.2.0-beta.19\...\build\Release\conpty_console_list.node
```

> `node-pty` / `conpty.node` 就位 = **集成终端**（首轮里程碑核心）具备运行前提。

**踩坑记录（避免重犯）**：
1. 用 `Set-Content -Encoding utf8` 写 `binding.gyp` 会带 BOM，gyp 报 `SyntaxError: invalid non-printable character U+FEFF`。必须用 `[System.IO.File]::WriteAllText($p, $s, (New-Object System.Text.UTF8Encoding($false)))`。
2. 只 patch `@vscode/*/binding.gyp` 不够：`@vscode/sqlite3` 的 Spectre 属性在 `deps/sqlite3.gyp`；`kerberos`/`node-pty` 等非 `@vscode` 包同样有。必须全量扫 `*.gyp`。
3. 根 `postinstall` 会为 `remote/` 和 `build/` 各起一个**独立安装根**（各自 `node_modules`），必须同样 patch，否则根 install 成功后仍会整体失败。
4. `pnpm-workspace.yaml` 的 `allowBuilds` 已枚举允许构建的依赖；`strictDepBuilds: true` 会因未列举的构建脚本直接报错，不要随意加包。

### 3.6 唯一未完成项（可选依赖，不阻塞）

`@vscode/windows-ca-certs@0.3.4` 构建失败，pnpm 按 `optionalDependencies` 语义跳过：

```
1 optional dependency failed to build and was skipped: @vscode/windows-ca-certs@0.3.4
```

影响：仅企业代理 CA 证书读取能力缺失（开发者场景无影响）。若后续需要，需先补齐其编译依赖再单独 `pnpm rebuild @vscode/windows-ca-certs`。

---

## 4. 步骤 3：编译

### 4.1 client 全量编译

```powershell
npx --yes pnpm@12.26.0 run compile-client      # = gulp compile
# → EXIT=0，353.2 s（gulp 自报 "Finished 'compile' after 5.65 min"）
```

关键日志：

```
Finished compile-src C:\...\vscode\src\tsconfig.json with 0 errors.   (224,199 ms)
Finished compilation with 0 errors after 213,173 ms
Finished 'compile' after 5.65 min
```

产物：`vscode\out\main.js` 存在，`out\` 共 14,670 个文件 / 0.64 GB。

### 4.2 内置扩展编译

```powershell
npx --yes pnpm@12.26.0 run build-fast-extensions   # = gulp copy-codicons compile-extensions compile-extension-media
# → EXIT=0，92.9 s
```

产物抽查（`extensions\<name>\out`）：

| 扩展 | out 文件数 |
|---|---|
| `markdown-language-features` | 234 |
| `mermaid-markdown-features` | 22 |
| `markdown-math` | 2 |
| `git` | 158 |
| `terminal-suggest` | 361 |

> `markdown-language-features` + `mermaid-markdown-features` 编译产物就位 = **Markdown/寄存器/时序图/Mermaid 垂直切片**具备宿主扩展前提。

### 4.3 单个内置扩展编译（下游改扩展时的复用命令）

```powershell
npx --yes pnpm@12.26.0 run gulp compile-extension:markdown-language-features
# → EXIT=0，50.4 s（gulp 任务本体 1.8 s，其余为 pnpm/gulp 启动开销）
```

`gulp --tasks-simple` 实测列出 30+ 个 `compile-extension:<name>` / `transpile-extension:<name>` / `watch-extension:<name>`，命名规则为 `extensions/<name>` 的目录名。

### 4.4 复合编译 `pnpm run compile`（`code.bat` 实际调用的命令）

`package.json` 里 `compile` = `npm-run-all2 -lp compile-client compile-copilot`，也是 `scripts/code.bat` 在 `out/` 缺失时自动执行的命令。

```powershell
npx --yes pnpm@12.26.0 run compile
# → EXIT=0，193.3 s
#   [compile-client ] Finished 'compile' after 2.47 min     （增量，非首次全量）
#   [compile-copilot] Done in 12185ms / 15025ms（esbuild，产物 dist\simulationWorkbench.js 2.9mb）
```

注：本节耗时是在 §4.1 已完成一次全量编译后测得的**增量**值；冷启动（`out/` 为空）时请以 §4.1 的 ~353 s 为基准。

---

## 5. 步骤 4：启动开发版

### 5.1 预启动（Electron 下载 + 内置扩展同步）

```powershell
cd vscode
node build/lib/preLaunch.ts
# → EXIT=0，68.6 s
```

日志要点：

```
$ node build/lib/electron.ts
Synchronizing built-in extensions...
Downloading extension from GH: ms-vscode.js-debug-companion@1.1.3 ...
[github] ms-vscode.js-debug-companion ✔
[github] ms-vscode.js-debug@1.140.1 ✔
[github] ms-vscode.vscode-profile-table@1.0.11 ✔
```

产物：`vscode\.build\electron\Code - OSS.exe`（238,966,784 B）+ `.build\builtInExtensions\`。
（Electron 从 GitHub Releases 下载，本次网络可达，无需镜像。）

### 5.2 两个必须绕过的坑

**(1) `ELECTRON_RUN_AS_NODE=1` 是环境里预置的**
本机 shell 环境带 `ELECTRON_RUN_AS_NODE=1`，Electron 会退化成 Node 解释器而**不开窗口**。启动前必须清除：

```powershell
$env:ELECTRON_RUN_AS_NODE = $null
```

（顺带验证：置 `ELECTRON_RUN_AS_NODE=1` 时 `Code - OSS.exe -e "console.log(...)"` 正常输出 `electron=43.8.13 node=24.22.3`，说明二进制本身完好。）

**(2) Chromium 沙箱在本机崩溃 → 必须 `--no-sandbox`**
直接跑 `scripts\code.bat`（其内部等价于 `".build\electron\Code - OSS.exe" .`）会立即崩：

```
Received fatal exception EXCEPTION_BREAKPOINT
  Code - OSS!electron::fuses::IsLoadBrowserProcessSpecificV8SnapshotEnabled
  Code - OSS!v8::ScriptCompiler::CreateCodeCacheForFunction
  ...
# 进程退出码 -2147483645 (0xC0000003)
```

加 `--no-sandbox` 后正常。这是本机环境限制，**与源码/编译无关**。

**(3) `~/.vscode-oss` 写入 EPERM（已手工建目录规避）**

```
Unable to create argv.json configuration file in C:\Users\wymve\.vscode-oss\argv.json,
  falling back to defaults (Error: EPERM: operation not permitted, mkdir 'C:\Users\wymve\.vscode-oss')
[main] [storage main] initialize(): Unable to init storage due to Error: EPERM ... 'c:\Users\wymve\.vscode-oss-shared'
```

该目录此前不存在，且进程内 mkdir 报 EPERM；手工预先创建后不再复现（`Test-Path` 确认已建）。属非致命告警，窗口仍正常打开。

### 5.3 开发版启动（canonical）

```powershell
cd C:\Users\wymve\Desktop\tech-writer\vscode
$env:ELECTRON_RUN_AS_NODE = $null
$ud = 'C:\Users\wymve\Desktop\tech-writer\.tmp-build\vscode-user-data'
$ed = 'C:\Users\wymve\Desktop\tech-writer\.tmp-build\vscode-extensions'
New-Item -ItemType Directory -Force $ud,$ed | Out-Null
Start-Process -FilePath '.build\electron\Code - OSS.exe' `
  -ArgumentList '.', '--no-sandbox', "--user-data-dir=$ud", "--extensions-dir=$ed" `
  -WorkingDirectory 'C:\Users\wymve\Desktop\tech-writer\vscode'
```

**实测证据（40 s 后）**：

- 7 个 `Code - OSS` 进程存活，其中 2 个 `MainWindowTitle = "Code - OSS"`、`Responding = True`
- `gui_guard probe` 复核窗口：`Code - OSS (pid 183116) — 窗口状态：正常｜571×253｜DPI 144`
- `--user-data-dir` 内已生成 `Backups / blob_storage / Cache / Code Cache / DawnGraphiteCache / GPUCache / ...`

> 建议下游统一用 `--user-data-dir` + `--extensions-dir` 指向仓库内目录：既避开 `~/.vscode-oss` 的 EPERM，又与本机已安装的正式 VS Code（`%APPDATA%\Code`）完全隔离，互不污染。
> 注意：`scripts/code.bat` 本身**不带** `--no-sandbox`/`--user-data-dir`，在本机需用上面的等价命令或自行追加参数。

---

## 6. 步骤 5：win32 产物构建

### 6.1 命令与输出

```powershell
cd C:\Users\wymve\Desktop\tech-writer\vscode
$env:ELECTRON_RUN_AS_NODE = $null
$env:PATH = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;' + $env:PATH   # 提供 signtool.exe
npx --yes pnpm@12.26.0 run gulp vscode-win32-x64
# → EXIT=0，366.9 s（gulp 自报 "Finished 'vscode-win32-x64' after 5.23 min"）
```

**输出目录（注意不在 `vscode\` 内）**：

```
C:\Users\wymve\Desktop\tech-writer\VSCode-win32-x64\
  ├─ Code - OSS.exe
  ├─ resources\app\            ← 打包后的应用（含 node_modules 原生模块）
  ├─ bin\  locales\  *.dll  *.pak  snapshot_blob.bin  v8_context_snapshot.bin
```

实测：2,903 个文件 / 1,346 MB，`Code - OSS.exe` 与 `resources\app` 均存在。打包前会先生成 `vscode\out-vscode`（esbuild bundle，347 个文件 / 496.7 MB，146 s）。

### 6.2 失败与绕过：`signtool.exe` 不在 PATH

首次执行（不加 SDK PATH）：

```
[23:34:46] 'vscode-win32-x64' errored after 5.53 min
Error: spawn signtool.exe ENOENT
# → EXIT=1，347.3 s
```

**根因**：`build/gulpfile.vscode.ts` 的 win32 打包链固定包含 `patchWin32DependenciesTask`，其 `stripAuthenticodeSignature()` 会 `spawn('signtool.exe', ['verify','/pa',...])`（`gulpfile.vscode.ts:486`）。win32 的 `-ci` 子任务无法跳过该步。本机 **Windows SDK 10.0.26100.0 已安装**，`signtool.exe` 在 `C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\`，只是不在 PATH。

**绕过**：仅对该命令 `PATH` 前置 SDK x64 目录（进程级，不改系统环境变量）。重跑即 `EXIT=0`。注意**首次失败时产物目录其实已完整生成**（失败发生在签名校验阶段，`package-win32-x64` 已成功），只是任务退出码非 0。

---

## 7. Canonical 命令清单（均已本人实测）

> 统一前缀：
> ```powershell
> cd C:\Users\wymve\Desktop\tech-writer\vscode
> $env:ELECTRON_RUN_AS_NODE = $null
> $env:CI = $null
> ```

| 用途 | 命令 | 实测退出码 / 耗时 |
|---|---|---|
| 安装依赖（首次/重装） | `$env:PYTHON='C:\Users\wymve\Desktop\tech-writer\.tmp-build\python-3.12.8\python.exe'; $env:npm_config_python=$env:PYTHON; $env:PNPM_CONFIG_FROZEN_LOCKFILE='true'; npx --yes pnpm@12.26.0 install` | 0 / 73.3 s（热缓存） |
| client 全量编译 | `npx --yes pnpm@12.26.0 run compile-client` | 0 / 353.2 s |
| client + copilot 复合编译（`code.bat` 用） | `npx --yes pnpm@12.26.0 run compile` | 0 / 193.3 s（增量） |
| 内置扩展全量编译 | `npx --yes pnpm@12.26.0 run build-fast-extensions` | 0 / 92.9 s |
| 只编译某一个内置扩展 | `npx --yes pnpm@12.26.0 run gulp compile-extension:markdown-language-features` | 0 / 50.4 s |
| 只编译某一个扩展（别名） | `npx --yes pnpm@12.26.0 run gulp compile-extension:<extensions 下的目录名>` | — |
| 增量/监听（开发常用） | `npx --yes pnpm@12.26.0 run watch-client` / `run watch-extensions` | 未实测（长驻） |
| 预启动（下载 Electron + 同步内置扩展） | `node build/lib/preLaunch.ts` | 0 / 68.6 s |
| 启动开发版 | `Start-Process '.build\electron\Code - OSS.exe' -ArgumentList '.','--no-sandbox',"--user-data-dir=$ud","--extensions-dir=$ed" -WorkingDirectory (Get-Location)` | 进程存活 + 2 个窗口 |
| 打包 win32 x64 产物 | `$env:PATH='C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;'+$env:PATH; npx --yes pnpm@12.26.0 run gulp vscode-win32-x64` | 0 / 366.9 s |
| win32 产物目录 | `C:\Users\wymve\Desktop\tech-writer\VSCode-win32-x64\` | 2,903 文件 / 1,346 MB |
| 安装包（Inno Setup，未实测） | `run gulp vscode-win32-x64-user-setup` / `vscode-win32-x64-system-setup` | — |
| 校验工作区是否干净 | `git -C vscode status --porcelain -uall` | 0 条 |

---

## 8. 遗留问题与风险（交给下游）

1. **Spectre 补丁是 node_modules 级、非持久**。任何 `pnpm install` 重新解包这些包后都会再次触发 MSB8040。两个选择：
   - 短期：重装后重跑本文 §3.5 的 patch 脚本（`.orig` 备份可作为回滚来源）；
   - 正解：由 captain 批准后安装 VS BuildTools 组件 **“MSVC v143 - VS 2022 C++ x64/x86 Spectre-mitigated libs”**（`vs_installer` 单组件，需管理员）。属全局工具链改动，本次未做。
2. **Python 是仓库内 embeddable 副本**（`.tmp-build\python-3.12.8`）。若清理 `.tmp-build` 会导致后续 native 编译失败。建议 captain 决定是否改为系统安装。
3. **git-lfs 缺失**：`extensions/copilot/test/simulation/cache/*.sqlite` 为指针文本。仅影响 copilot 模拟测试。
4. **`@vscode/windows-ca-certs` 未构建**（可选依赖，仅企业代理 CA 场景）。
5. **`ELECTRON_RUN_AS_NODE=1` 与 `--no-sandbox` 是本机环境特性**：任何"启动开发版"的脚本/文档/自动化都必须显式处理，否则表现为"进程秒退/无窗口"。
6. **win32 打包强依赖 `signtool.exe` 在 PATH**：CI/一键脚本需自行补 Windows SDK 路径。
7. `pnpm run watch*` 系列是长驻任务，本次未纳入验证（不影响基线判定）。

---

## 9. 边界遵守声明

- 未修改 `vscode/` 内任何源码文件：`git -C vscode status --porcelain -uall` 全程为 **0 条**。
- 未 `git commit`、未 `git clean -fd`、未改动 `vscode/.git`（唯一 git 操作是两次 `git restore`）。
- 未触碰 `src-tauri/`、`ui/`、`.agent-teams/`。
- 未做任何全局工具链改动（未 corepack、未 `npm i -g`、未改系统环境变量/PATH、未安装系统级 Python）。
- `node_modules` 内的 23 个 `*.gyp` 补丁属于**构建产物修补**，均在 `node_modules` 内、各有 `*.gyp.orig` 备份，可完整回滚。

---

## 10. 日志与产物位置

| 内容 | 路径 |
|---|---|
| 安装 run1（失败） | `.tmp-build\pnpm-install.log` |
| 安装 run2–run6 | `.tmp-build\pnpm-install-retry.log`、`pnpm-install-run3.log` … `pnpm-install-run6.log` |
| client 全量编译 | `.tmp-build\compile-client.log` |
| 内置扩展编译 | `.tmp-build\compile-extensions.log` |
| 单扩展编译 | `.tmp-build\compile-one-ext.log` |
| 预启动 | `.tmp-build\prelaunch.log` |
| 开发版启动 | `.tmp-build\code-launch.out.log` / `code-launch.err.log`、`gui.out` / `gui.err` |
| win32 打包（失败） | `.tmp-build\build-win32.log` |
| win32 打包（成功） | `.tmp-build\build-win32-run2.log` |
| gulp 任务清单 | `.tmp-build\gulp-tasks.txt` |
| 仓库内 Python | `.tmp-build\python-3.12.8\python.exe` |
| 开发版 user-data / extensions | `.tmp-build\vscode-user-data`、`.tmp-build\vscode-extensions` |
| Electron | `vscode\.build\electron\` |
| 编译产物 | `vscode\out\`、`vscode\extensions\<name>\out\` |
| win32 产物 | `C:\Users\wymve\Desktop\tech-writer\VSCode-win32-x64\` |
