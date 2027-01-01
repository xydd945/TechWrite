# Windows 工作台验收

这些检查使用隔离的测试应用和生成的工作区。基准运行器使用测试入口，桌面交互检查通过临时本机调试端口连接指定的 WebView2 实例。测试入口和截图脚本不会链接到正式程序。测试配置、写入和输出位于仓库忽略的临时目录。需要本仓库的 Windows 编译环境、WebView2、Node 和本机已下载的 Cargo 依赖。

## 工程助手和设备预览

浏览器检查需要 Node.js、Playwright 和 Edge。可在专用测试目录安装 Playwright 并将其 node_modules 追加到 `NODE_PATH`。运行以下单元与交互检查，不需要模型密钥和板卡。

```powershell
node tools/test-engineering-desk.js
node tools/workbench/dual-browser.cjs --engineering
node tools/workbench/dual-browser.cjs --workbench-agent
node tools/workbench/dual-browser.cjs --instruments
node tools/workbench/dual-browser.cjs --wave-style
node tools/workbench/dual-browser.cjs --wave-browser
node tools/workbench/dual-browser.cjs --surface-check
```

`--workbench-agent` 遍历当前注册表，查询每个面板的命令，验证控件失效、用户拒绝、取消、波形操作与问答模式隔离。`--surface-check` 检查 42 次跨行滚动、菜单关闭、画布清理、原理图缩放与尺寸变化、图谱滚轮和标签切换。检查的是页面状态与采样结果，仍需在出现残影的显卡环境复核。

打包时使用独立标识，工作目录选仓库根目录。先准备锁定的依赖和资源。测试标签不可重用。同一版本已有输出时先保留原件，再选择独立的测试目录。

```powershell
$env:CARGO_TARGET_DIR = Join-Path (Get-Location) '.tmp-build\dual-target'
node tools/workbench/dual-build.cjs engpreview0101
$env:DW_DUAL_CHECK = 'instruments-check'
.\tools\workbench\dual-desktop.ps1 -Label engpreview0101 -Count 1
.\tools\workbench\dual-package.ps1 -Label engpreview0101
```

- `DW_DUAL_CHECK` 也支持 `engineering-check`、`wave-style-check`、`wave-browser`、`surface-check` 和 `window-check`。桌面测试启动独立 WebView2，并通过仅绑定回环地址的临时调试端口模拟输入。测试结束后释放临时用户目录。`DW_VERIFY_PREVIEW_PACKAGE=1` 会先核对包内程序和测试副本，再运行解压目录中的程序。
- `device-soak` 每轮建立一对独立的 UDP 回环会话，按不同的空闲间隔发送 15 个带序号的数据报并返回 1 个应答。每组 72 轮，可用 `-Repeats 3` 重复。失败时分别检查 WebView 收到的 IPC 批次与最终呈现记录。启用 `DW_OFFICE_PACK=1` 后，`instruments-check` 还会检查预载精灵是否避开发送区。
- `assistant-control-check` 需要把 `DW_LOCAL_DSH` 设为受信任的本机 `dsh.cmd` 绝对路径。测试在隔离配置中启动 DSH，使用本机模拟模型和预设的测试文件。不得使用真实工程、账号或外部模型端点。产品工作台 MCP 和测试调试端口相互独立。
- `engineering-live-check` 按 `DW_LIVE_GRAPHIFY`、`DW_LIVE_REA` 和 `DW_LIVE_CLAW` 选择真实本机程序，分别在临时目录使用生成的 Python / RTL、DTB 和 CLI 状态。未配置的程序不会启动。`engineering-check` 的可选 `DW_TEST_ENGINE_FIXTURES` 指向本地协议夹具目录，测试文件为 `engineering-cli-fixture.rs`，不连接远程服务。
- 更新随附技能时，先按 `engineering-pack.cjs` 中的固定修订准备本机 Git 镜像及正文对象。镜像命名为 `组织-项目.git`，执行 `node tools/workbench/engineering-pack.cjs <镜像目录>` 并复核正文、许可和摘要。工具不执行上游安装脚本。

## 助手跟随、Tab 输入与终端预设

`node tools/workbench/dual-browser.cjs --interactions` 在 Edge 隔离页面中测试窗口拖动、模型入口、正文 Tab 与模拟 SSH 目录。无资源包时检查缺包提示。测试五角色菜单前，在本机设置 `DW_AVATAR_PACK` 为可用的精选包绝对路径，并设置 `DW_OFFICE_PACK=1`。不要提交模型文件或带有私人资源的截图。

桌面复测使用独立 `uxpreview` 构建。例如在具备本机桌面依赖和运行时文件的仓库根目录执行以下命令。构建标签需为尚未使用的名称。

```powershell
$env:CARGO_TARGET_DIR = Join-Path (Get-Location) '.tmp-build/dual-target'
node tools/workbench/dual-build.cjs uxpreviewcheck
$env:DW_DUAL_CHECK = 'interactions'
./tools/workbench/dual-desktop.ps1 -Label uxpreviewcheck
$env:DW_DUAL_CHECK = 'preset-sftp'
./tools/workbench/dual-desktop.ps1 -Label uxpreviewcheck
```

桌面脚本为测试程序分配独立配置和仅绑定回环地址的 WebView2 调试端口。第二项测试需要 `python -I` 可导入 Paramiko。临时服务只监听 127.0.0.1，生成一次性主机密钥和测试凭据，客户端核对指纹。服务提供内存中的目录，Shell 只记录收到的字节数，不能执行系统命令。检查初次挂载和通过目录选择器切换 alpha、beta、alpha 的全过程，预期只有一个连接、一个 Shell，既无预设切换也无终端输入。该测试不涉及用户主机或远端工作区服务。

还可以用 `follow`、`markdown` 和 `chat-markdown` 作为 `DW_DUAL_CHECK` 的值，验证调整窗口尺寸、代码块退出和模拟聊天响应。设置 `DW_VERIFY_PREVIEW_PACKAGE=1` 后会先校验试用包中的程序与构建副本哈希一致，再直接测试交付目录。

## 统一远程工作区验收

从仓库根目录执行 `node tools/workbench/dual-browser.cjs --remote-workspace`，使用两个模拟会话验证同路径标签、大小写、混合目录、远端搜索、创建文件与本地恢复。真实主机检查只在已明确授权的新临时目录中运行。预先核对 OpenSSH known_hosts 里的主机身份，准备隔离的 reportsremote 前缀构建，再执行 `python tools/workbench/verification-live.py reportsremotefinal --host 主机 --user 账户 --tree`。仅通过密码提示输入，禁止在命令行或文件中传递密码。测试会启动临时工作区服务、创建独立 Git 仓库、读写测试文件、运行测试目标、断开重连并清理。服务复用策略需另行授权验证。

可分别设置 `DW_CHECK_WINDOW=1`、`DW_CHECK_SYMBOLS=1` 和 `DW_CHECK_FOREGROUND=1`，增加独立窗口、跨文件定义定位与随连接任务检查。不要在其他工程运行测试配方。

## 磁盘和隔离数据

测试程序构建前要求所在卷至少剩余 28 GiB。场景启动前检查 22 GiB，运行中每两秒检查一次，低于 20 GiB 终止测试进程并进入清理。此预留只适用于本机测试工具。

`run.ps1` 默认在结束、失败或超时后删除由脚本创建且带 `.bench-owner` 标记的独立配置、WebView2 缓存和样本副本。不会清理上级目录、已有的无标记配置或正式工作区。保留 `results/<Label>` 下的报告和截图。要复用工作区，请对前面的各轮传 `-KeepProfile`，最后一轮用同名 `-Profile` 且省略 `-KeepProfile`。机器意外重启时，已中断的配置可在确认测试进程已退出后手动调用 `Remove-WorkbenchProfile` 回收。

执行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/test-storage.ps1` 可校验空间预留、路径边界、标记归属与目录回收。

## 构建和对照

在项目根目录使用 PowerShell。可在另一份检出中固定旧版，保留原测试程序。修改 Rust 或进行正式对比时都要重新编译。每次使用新的结果标签，未复用的配置也使用新目录。

```powershell
node tools/workbench/fixtures.cjs
# 需要对比时先做这三步。工作树也可以放在任意未占用目录。
git worktree add --detach ../digwriter-base 182ff42
node tools/workbench/prepare.cjs ../digwriter-base
Copy-Item -LiteralPath .tmp-workbench/bin/dig-writer-bench.exe -Destination .tmp-workbench/bin/baseline.exe
node tools/workbench/prepare.cjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case smoke -Profile check -Label check-smoke
```

同一时间只运行一个实例。以下函数使用新的子进程隔离环境变量。默认每个场景使用新的配置。仅恢复场景复用上一次的工程。

```powershell
function Invoke-WorkbenchCheck([string]$Tag, [string]$Mode, [string]$UserDir, [switch]$Base, [switch]$Keep) {
    if (!$UserDir) { $UserDir = $Tag }
    $opts = @()
    if ($Base) { $opts += '-Baseline' }
    if ($Keep) { $opts += '-KeepProfile' }
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case $Mode -Profile $UserDir -Label $Tag @opts
    if ($LASTEXITCODE) { Write-Warning "Inspect .tmp-workbench/results/$Tag" }
}
foreach ($tag in 'before','after') {
    $base = $tag -eq 'before'
    0..6 | ForEach-Object { Invoke-WorkbenchCheck "$tag-cold$_" startup -Base:$base }
    Invoke-WorkbenchCheck "$tag-seed" seed "$tag-restore" -Base:$base -Keep
    0..6 | ForEach-Object { Invoke-WorkbenchCheck "$tag-warm$_" restore "$tag-restore" -Base:$base -Keep:($_ -lt 6) }
    foreach ($mode in 'panels','pdf','md','excerpt','maps','search') {
        Invoke-WorkbenchCheck "$tag-$mode" $mode -Base:$base
    }
    node tools/workbench/summarize.cjs $tag ".tmp-workbench/$tag.json"
}
```

## 读数

- 每次运行在 `results/<Label>` 生成 `report.json`。完成前会写检查点。退出失败、超时、`complete=false` 的报告仅作故障诊断，对照时应标出有效样本数。汇总不包含文档、用户路径、原始异常或截图。
- 首屏以进程拉起至布局、工作区和输入就绪并经过两帧为准。恢复还检查末次文档标题已进入编辑器。冷启动使用空应用配置，操作系统文件缓存保留。启动计时不包含生成测试工程。
- 面板连续轮换 40 次，记录背景属性修改、同步调用与下一次双帧。PDF 等首个有尺寸的画布，切换 18 次，缩放 12 次并滚动、调整容器、关闭标签。帧间隔由 rAF 采样，不能视作独立显卡帧时间。
- Markdown 在分屏源码区同一位置插入文本，测量 30 次选区替换和输入事件、至下一帧时间及 5 次等待预览标记可见的时间。该注入方式包含 textarea.setRangeText 的开销。检查失败时保留生成样本的局部标记。
- maps 生成 5,000 个地址范围及 40,000 个寄存器，然后在已加载的图谱中加入 1,200 个文件。search 执行 5 条工程查询，包含原先被遗漏的尾部信号与不存在的名称。
- 诊断时可传 `-Resources` 每约 2 秒查询测试应用及其 WebView2 进程树的累计 CPU 时间、专用内存、工作集、可用的 3D 引擎占用。缺失 GPU 计数器保留为空。DOM 计数包括等待 GC 的节点，不能单凭该数值判定泄漏。可用 `-LiveUi` 刷新测试副本中的本地界面快速验证交互，正式计时不启用该参数。
- 保留基线与当前程序的同一显示器、缩放、硬件与采样选项。报告包含机器信息的原始部分不要发布，示例截图发布前检查路径与身份信息。

## 文档可靠性

运行 `storage` 注入写盘延迟和失败，检查冲突保护及跨标签轮询。在同一新配置下先执行 `journal` 再执行 `recovered`，验证未提交的本地草稿可跨进程恢复，只有显式保存才会改动文件。这里让测试应用在草稿落地后直接退出，未模拟断电或磁盘硬件故障。

## 阅读和编辑

`reading` 从阅读模式打开 Design.md，校验表格数，滚动 100 步再切分屏。`md` 和 `excerpt` 打开分屏后持续编辑，检查预览及实际落盘。`editor` 使用测试 WebView 的 Input.insertText 输入，检查 UTF-16 选区、查找替换、撤销和跨标签历史。`tabrace` 通过 Promise 控制读取和渲染先后次序，覆盖失效任务与缓存复用。测试目录都应使用全新 Profile。`mdprofile` 与 `graphprofile` 临时记录慢调用的定位数据，不能用于正式基准对比。

## PDF

`pdfparity` 使用相同的 MuPDF 适配器，比较本地和后台渲染的 RGBA、文本坐标和跳转数据。`pdflife` 需要重新运行 fixtures.cjs 生成额外的 Analog.pdf，测试完整搜索、远跳、页面几何回收和多标签休眠。在该场景全部关闭后显式 GC，普通 `pdf` 场景不强制 GC。Worker 任务队列和匹配器另有 `node tools/test-pdf-workers.js`。

## 电路标签与 OCR

完整运行前在本机生成合成图纸。可选的真实样本命令只下载指定版本的公开硬件资料，验证 7 个 SHA-256 校验和，缓存到已忽略的 `.tmp-workbench/lab`。上传测试报告时请只提交汇总数字。图纸、原理图源文件、网表和 BOM 不随程序分发。

```powershell
node tools/workbench/fixtures.cjs
node tools/workbench/schematic-data.cjs --download
node tools/workbench/schematic-bench.cjs docs/engineering/bench/schematic.json
node tools/test-pdf-labels.js
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case pdflabels -Label sheet-flow
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case ocr -Label sheet-ocr
```

真实样本来自 [OLIMEX A64-OLinuXino 硬件 H 版](https://github.com/OLIMEX/OLINUXINO/tree/85eee9c17ee13af65617d73bdd94de7ec49cfb42/HARDWARE/A64-OLinuXino/1.%20Latest%20hardware%20revision/A64-OLinuXino%20hardware%20revision%20H)，版权归 OLIMEX Ltd. 所有。[项目许可说明](https://github.com/OLIMEX/OLINUXINO#licensing)

`schematic-bench.cjs` 用原理图中可见的 F0 字段和器件朝向矩阵生成真值，按页、位号去重，比对时合并多单元器件末尾的字母。分类只比较自动识别为器件的条目。位置校验遍历所有类别，要求同名框在真实锚点 10 pt 内，合成图纸要求 2 pt，合成网络名还检查相对坐标。正则对照组扫描独占一行的字母数字串。这个对照组用于评估启发式方法，旧应用没有标签识别功能。真实样本用于开发与回归，不能直接外推到其他厂商的原理图。

`pdflabels` 通过实际大纲控件测试部分缓存恢复、末行、跳转框、校对、分类和跨页展开。`ocr` 在本地创建只包含 JPEG 的单页文档，先验证没有可提取的文字，再检查经 Tesseract 识别的名称和位置。重建内置资源用 `npm.cmd ci --prefix tools/ocr-bundle --ignore-scripts` 和 `node tools/ocr-bundle/build.cjs`。版本、许可和静态依赖说明在 [OCR 目录](../../ui/vendor/ocr/THIRD-PARTY.txt)。

## 工作区检索

`search` 与旧版使用完全相同的工程和五个查询。新版本同时搜索 PDF 和标签。旧版查询触发 1,000 个文件、单文件 20 处或总计 200 处限制时会提前结束，结果数不同。对照应同时报告命中数和耗时。`ixprofile` 拆分文档、HDL、PDF 和批量读取，用于定位冷路径。`indexflow` 使用隔离工程，创建后删除一份临时的 70,102 行文件，检查末行定位、增量替换、文件删除、取消和 UI 跳转。请用独立 Profile。缓存淘汰与非 ASCII 边界见 `node tools/test-workspace-index.js`。

### 寄存器

`regload` 生成 MapLab.md，32 个外设各含 48 个寄存器，`reglarge` 生成 500 × 80 个寄存器。两个场景均测文档打开、滚动、面板展开、地址图、虚拟列表和首尾往返。基线版没有寄存器级地址图，只测到旧版外设图。`regui` 打开包含保留位、枚举、地址冲突等情况的 Fabric.md，验证输入、保存、工作区聚合、定位、查找、导出与释放。`regprofile` 另记录长调用。推荐每次使用新 `-Label` 和独立配置，避免手工保存的地图状态影响起点。

```powershell
node tools/test-register-space.js
foreach ($scenario in 'regload','reglarge','regui','regprofile','maps') {
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case $scenario -Label "regcheck-$scenario" -Profile "regcheck-$scenario"
}
node tools/workbench/summarize.cjs regcheck
```

### P8　图谱和长文档

下列命令用独立配置生成连线、旧版侧车、批量文档和损坏样本。不要把测试工作区指向用户目录。原始版密集场景曾导致渲染进程退出，只用小图比较。详细模式的布局和物理参数沿用默认配置。图谱首开包含 Markdown 读取、构建、两帧绘制。每轮 32 次以指针为中心的滚轮缩放，静置 1.5 秒，刷新，再交替切换标签六次。诊断用 `graphtrace` 收集长调用，`graphphysics` 强制完整画布，两者不参加正式计时。`graphdamage` 只针对专门生成的坏文件。首次运行前依照上节生成工作区并编译测试应用。

```powershell
foreach ($scenario in 'graphmedium','graphlite','graphdetail','graphstress','graphwide','graphui','graphdamage','graphmodes','maps','reading') {
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case $scenario -Label "graphcheck-$scenario" -Profile "graphcheck-$scenario"
}
node tools/workbench/summarize.cjs graphcheck
```

### P9　终端、远端服务和断线恢复

只在生成的工作区运行测试。需要 Windows ConPTY、Node 在 PATH 中可用。用与基线相同的控制台、系统语言和显示设置，计时期间暂停其他构建。示例在仓库根目录执行。

```powershell
node tools/workbench/prepare.cjs
foreach ($n in 1..3) {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label "shells-local$n" -Case terminal -Profile "shells-local$n"
}
foreach ($c in 'termsplit','termsoak','ssh') {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label "shells-$c" -Case $c -Profile "shells-$c"
}
node tools/workbench/summarize.cjs shells docs/engineering/bench/terminals.json
node tools/workbench/remote-burst.cjs src-tauri/resources/digwriter-server/digwriter-server-windows-x64.exe 4
```

- `terminal` 在真实 cmd 中启动 Lab.cjs，只使用自动生成的回显和日志。35 次输入到 xterm 缓冲区出现完整回显，3 万行彩色中文日志，核对保留的末尾行和退出状态。对照用初始二进制加 `-Baseline`。首开和次开含宿主命令往返，标签切换计至两次动画帧。
- `termsoak` 同时打开 12 个本地终端，轮转 40 次验证各自输出，记录 xterm 的 WebGL 插件和画布计数。插件数不能直接折算显存。`termsplit` 检查分屏、键盘调分隔条、Shift 选配对、一侧正在输出时关闭该侧和另一侧回显。
- `ssh` 使用同一进程内随机端口的 127.0.0.1 服务和短期主机密钥。测试服务仅在基准副本和 Rust 测试中编译，内存文件系统、会回显字节的终端、拒绝执行的测试通道。检查首次确认、凭据隔离、同一连接回退、手动与自动重连、双会话清理、等长冲突、注入写和改名失败、9 MiB 在线读取。自动恢复计时包含 1.5 秒退避。不会接触真实远端主机。
- `remote-burst.cjs` 只测独立服务进程，参数依次为受信任的本地可执行文件路径和重复次数。记录开机、20 次命令回显、3 万行传输至结束标记、通知数。用仓库内的 xterm 离屏解析全部终端字节并核对每行，校验耗时与传输计时分开。echo 数组依次为次数、P50、P95。样本不应混入桌面 SSH 回环或真实网络时延。
- 远端服务与桌面端均须使用同一版协议包。Windows 构建先运行 `cargo build --locked --release --manifest-path remote-server/Cargo.toml --target-dir src-tauri/target`，Linux x64 交叉编译再指定 `--target x86_64-unknown-linux-musl` 并设置 `CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld`。对应产物放入 `src-tauri/resources/digwriter-server` 的平台文件名，再重新构建桌面端。

### 远程面板交互与会话切换

先执行 `node tools/test-remote.js`、`node tools/test-remote-panel.js` 和 `node tools/test-panel-context-menus.js`。使用上面的 `prepare.cjs` 构建嵌入界面的测试程序。计时前结束其他构建。每次测试用新标签，下面以 `remoteA` 为例。

```powershell
foreach ($n in 1..3) {
  $id = "remoteA-switch-$n"
  powershell.exe -NoProfile -File tools/workbench/run.ps1 -Case guideremoteswitch -Label $id -Profile $id
  if ($LASTEXITCODE) { throw 'Remote switch check failed' }
}
foreach ($case in 'guideremoteui','ssh','guideremote') {
  $id = "remoteA-$case"
  powershell.exe -NoProfile -File tools/workbench/run.ps1 -Case $case -Label $id -Profile $id
  if ($LASTEXITCODE) { throw 'Remote panel check failed' }
}
```

- `guideremoteswitch` 在真实 WebView2 内模拟两份 SFTP 列表，每份 20,000 个条目。每次读取额外等待 12 ms，两份目录加载完成后交替切换 24 次。查看 `report.json` 的 `guide.switches`。两组数组依次为本轮 P50 和 P95，单位为毫秒。`sync` 计时至会话切换调用返回，`frame` 计时至下一次动画帧回调。另计目录请求数和已挂载文件行数。计时后单独验证手动刷新和目录底部位置恢复。
- `guideremoteui` 使用示例域名和内存中的文件及转发规则，在不同宽高下检查主机列表、两种认证表单、文件、转发、详情、触发快捷键和切换后保留草稿。截图仅供布局检查。
- `guideremote` 操作真正的 SSH 配置表单、仅保存、指纹核对、登录、SFTP 和终端，使用与 `ssh` 相同的本机回环服务。登录前与输入口令时禁止采集包含口令的界面。对照版也须使用同一份计时脚本，结果保留各轮数据。

## 问答与工程工具

```powershell
node tools/workbench/prepare.cjs
foreach ($n in 1..3) {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label "chats-base$n" -Case aiflow -Profile chatorig -Baseline
}
foreach ($n in 1..3) {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label "assistant-ui$n" -Case aiflow -Profile assistant-new
}
foreach ($case in 'ainative','aimodel','aitools','aiquality','aisoak') {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label "assistant-$case" -Case $case -Profile "assistant-$case"
}
foreach ($n in 2..3) {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label "assistant-retry$n" -Case aimodel -Profile "assistant-retry$n"
}
node tools/workbench/summarize.cjs assistant docs/engineering/bench/assistant.json chats-base1 chats-base2 chats-base3
```

- `aiflow` 在 Design.md 上从源码视图连续提问 10 次，使用测试注入的桥接替身，无实际模型。两边都用 Tauri 事件发送 28 段固定回复。计时从单击发送到调用原生命令的入口，以及从开始发送模拟答复到对话 DOM 更新且完成按钮解锁。后者由 MutationObserver 记录，不含下一次屏幕扫描。另记端到端提交和提交后再经过两次动画帧的总用时。首轮新配置，后两轮复用相同工作区。运行前确保对应配置目录尚未创建。
- 其余用例使用临时回环端口上的 `chat-lab.cjs`，仅响应测试密钥和模型。工具链用例由测试目录的本地脚本应答 JSON-RPC。仅限隔离应用，未调用在线服务或登录账户。图文示例里的 Atlas-Chat 代表这个本机测试服务。
- `ainative` 验证原生 HTTP、SSE、重试策略、半截回复、超时、取消、历史翻页及 DSH 模拟进程。首段用 21 次请求测发起到 WebView 收到第一条正文事件的时间。夹具刻意拆分 UTF-8，分段间暂停 26 毫秒。
- `aimodel` 走设置、工作区扫描、选择引用、预览、索引和信号跳转，检查历史、外部图片、停止、恢复。对取消指令额外注入 90 毫秒延迟，确认后续提问会等到上一条退出。 `aitools` 走授权与会话切换。 `aiquality` 验证超预算提示和 PDF 页码来源。 `aisoak` 连续发送 93 条短问答，取回全部分页，检查顺序、DOM 驻留和清空后的堆。强制垃圾回收仅在指定检查点进行。

## HDL View

先完成上方“基线”和当前代码的隔离构建。基线使用 `182ff42`，两边都用这里的夹具、计时脚本、独立进程和空白用户目录。基准机的仓库外层已有 Slang CLI 12.2.0，旧版可以解析其原本选择的部分工程文件。没有 CLI 的机器请留意结果中的 `service`，无法检查时的耗时不可对比。

```powershell
foreach ($n in 1..3) {
  foreach ($test in 'steady','base','project') {
    $order = if ($n -eq 2) { $false,$true } else { $true,$false }
    foreach ($old in $order) {
      $prefix = if ($old) { 'svbench-old-' } else { 'svbench-' }
      $label = "$prefix$test-r$n"
      $options = @()
      if ($old) { $options += '-Baseline' }
      powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label $label -Case "hdl$test" -Profile $label @options
      if ($LASTEXITCODE) { throw $label }
    }
  }
}
foreach ($test in 'scale','ui','layout','compat','assistant','menu','paint','profile') {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label "svbench-$test" -Case "hdl$test" -Profile "svbench-$test"
  if ($LASTEXITCODE) { throw $test }
}
node tools/workbench/summarize.cjs svbench docs/engineering/bench/hdl.json
```

- `hdlsteady` 对同一个扁平化 16 位采集电路执行首次综合，随后在电路图页连续强制综合 10 次。结果就绪取 `status=ok`，完整显示等到新的可见 SVG 出现全部元件与连线，随后再过两帧。三轮合并 30 次重画。报告中的 `series` 合并 `-r1` 至 `-r3` 的原始样本，再按最近秩取分位数。
- `hdlbase` 测含子模块工程、单文件、波形采样、相同源码强制综合、语法错误、package 和恢复。基线的层级网表会被误当成不支持的原语，记录 `hierarchyOK=false` 继续其余测试。仅在 `hdlsteady` 比较完整显示。
- `hdlproject` 和 `hdlscale` 分别用 241 和 1,401 份文件。一次导入、五次取源码、首次检查、最后一个模块的查找与诊断数量均入报告。旧版 `fileReads` 是单文件读取次数。新版以 `cache.reads` 和 `cache.batches` 统计实际读取和批次。
- `hdlui` 验证真实编辑区、顶部工程选择、端口、跳转、虚拟列表、语法错误、实时缓冲、取消与重试。`hdllayout` 对照同一 DigitalJS 构件的可见同步布局、Worker 和缓存三条路径，比较节点尺寸与坐标、端口、折点及最终 SVG 连线。`hdlcompat` 检查旧清单和超长源码，`hdlassistant` 只接入回环模型，`hdlmenu` 从真实文件树右键激活综合及仿真。
- `hdlpaint` 和 `hdlprofile` 是单独的耗时分解。前者对大于等于 2 ms 的绘图调用取样。两者均有测量开销，不混入主结果。

## 品牌与帮助

`brand` 和 `brandlight` 分别以深色、浅色启动，对照 `shot-boot.png`、`shot-about.png`、`shot-find.png`、`shot-narrow.png`。取图停顿包含在这两个用例中，请勿混入启动数据。复现记录的标签为 `marks-dark`、`marks-light`、`marks-features` 与 `marks-smoke`。执行 `node tools/test-brand.js .tmp-workbench/bin/dig-writer-bench.exe src-tauri/inno/launcher/target/release/digwriter-setup.exe` 校验图标和程序身份。

## 工程切换、图表和资源回收

运行长测前，关闭其他高负载构建与测试。用相同分辨率、WebView2 设置、虚拟机和生成器分别跑前后版本。每个标签都需要未使用的 Profile。基线来自 `182ff42`，程序资源嵌入隔离版 `baseline-live.exe`，新增的私有诊断只在结束后执行 GC。这里的文件名表示该版本带有调试功能，计时命令均不传 `-LiveUi`。

```powershell
.\tools\workbench\run.ps1 -Case soak -Profile longevity-before -Label longevity-before -Baseline -Resources -TimeoutSec 3200
.\tools\workbench\run.ps1 -Case soak -Profile longevity-after -Label longevity-after -Resources -TimeoutSec 3200
```

- 两个独立生成的目录存在同名文件，第二个项目的 `Atlas.md` 带内容标记。每轮以 30 秒为周期，60 轮共 30 分钟。每个项目打开 10 个标签，含两份 SystemVerilog、四份 Markdown 及四份 PDF，共 272 页。每轮重复 8 次 PDF 标签切换、50 帧滚动、放大和缩小、三次面板切换，再回到首份文档。空闲时间不参与帧分位数。仅在读写隔离的夹具目录中运行，交互脚本以浏览为主。
- `soak.root` 到根目录可见。`soak.usable` 包括旧标签退出、新项目首份文档恢复和两帧绘制。对旧版等待之前项目的标签关闭，避免启动切换与文件打开竞争。只在首份文件没有打开时重试一次，并记录次数。`soak.tab` 是已打开 PDF 之间切换到画布就绪、再等两帧的用时。`soaktrial` 只跑三轮，缩短轮间等待，不能替代正式计时。
- `-Resources` 使用 Windows 进程树和 GPU Engine 性能计数器，每次采样后间隔至少两秒。私有字节和工作集均为应用与 WebView2 子进程之和，工作集可能重复计入共享内存。CPU 累计秒数按观察到的各进程时间增量相加，平均值按逻辑处理器数归一化。未采到的短命进程会造成低估。GPU 为匹配到的单个 3D 引擎利用率最大值，受虚拟化与采样频率影响。导出文件只保留聚合值。
- 每轮记录页面主上下文堆、节点、可见层数量。结束后先自然关闭所有标签，再单独收集一次脚本垃圾。CDP 计数包含脱离文档的节点，脚本堆不涵盖所有 PDF、Worker、图形或原生分配。仅凭短期峰值、回收后占用或一次长测都无法证明没有泄漏。`retention` 是独立三轮诊断，按类别以 WeakRef 检查两次额外回收后的可达对象，原始数据在本地报告 `retained` 中。
- `switchrisk` 依次取消文件夹选择和打开不存在的目录。`projectguards` 覆盖新目录首读失败时回退、重复点击、延迟读取、标注落盘失败与同名项目隔离。`gitreload` 在夹具中模拟检出后的刷新回调，验证远程标签和未完成的编辑，不改动仓库。
- `artwork` 在真实 draw.io 画布检验两页图表、正在写入时继续编辑、快速关闭、只读、超过 1 MiB 的压缩格式与损坏文件。`circuitflow` 在 CircuitJS 中导入可验证阻值的分压器，检查打开不改盘、首写备份、写入失败后重试和自动保存。
- `sessiontrial` 在已有的首个标签外依次打开 120 份通道文档，跳转 40 次，再关闭全部标签。`treesize` 在 Cells 目录生成 10,000 份 HDL 文件，分别测列表访问和渲染，滚到底部再对照活动文件跳转。两种用例仅使用固定生成数据。

#### 关闭后的对象检查

在独立进程中运行 `-Case retention -Retainers -Label retain-a`，再执行 `node tools/workbench/retainers.cjs retain-a`。这会将测试 WebView2 的堆快照写入忽略的 `.tmp-workbench/results/retain-a`，只用于生成的样例工程。输出按标签列出从根到残留对象的最短强引用路径。堆文件可能包含整个测试页面的文字、路径和运行环境，勿提交、分发或套用于实际项目。开启此开关会改变内存和时序，计时、常规 WeakRef 检查及半小时对照均不使用该开关。

#### 多标签与启动恢复

`sessionfill` 和 `sessionopen` 共用一个新测试目录，前者打开四份文档、定位到第 107 页、修改光标和面板布局并保存。后者用新进程读回相同目录，核对源文件选择范围、分栏模式和停靠面板。第二对在 1,200 个文件的项目上做同样的进程重启，检查恢复读取次数、活动位置、虚拟按钮和键盘快速打开。以下命令需已完成测试程序构建，重跑时换一组新名称。

```powershell
.\tools\workbench\run.ps1 -Case sessionfill  -Label projects-fill   -Profile projects-four -KeepProfile
.\tools\workbench\run.ps1 -Case sessionopen  -Label projects-launch -Profile projects-four
.\tools\workbench\run.ps1 -Case sessionhorde -Label projects-horde  -Profile projects-many -KeepProfile
.\tools\workbench\run.ps1 -Case sessionmany  -Label projects-many   -Profile projects-many
```

`sessions` 在同一进程测试项目切换、最近关闭、主记录损坏、关闭记忆和重新启用。`sessionrace` 在夹具中控制读取、写入的完成顺序，模拟暂时离线、缓存压力和高版本写入。后者包含在内存中构造的 25 Mi 个字符标签，仅用于验证回收决策。计时用 `sessiontrial`，每次打开或切换都会等待两帧，插入、移除统计只覆盖标签栏的直接子元素。`tabs.mount` 在进程中直接恢复项目，`sessions.restored` 是新进程启动到测试探针确认当前项目恢复的时间。两者不能互换。

#### 文件树对照

`treesize` 使用 `tree-fixture.cjs` 新建 10,000 个 SystemVerilog 文件。计时从点击展开到首行出现后再等待两帧。`tree.read` 覆盖目录枚举、排序、IPC 和反序列化，`tree.render` 从收到结果开始。90 次滚动后校验最后一行，10 次跳转均核对活动文件的路径和位置。计时完成后再验证方向键、父子目录、刷新时稳定性及放大字号后的定位。运行前后版本时给每个样本分配独立项目，交错测试顺序，避免把目录缓存差异全部算到一个版本。

```powershell
.\tools\workbench\run.ps1 -Case treesize -Label forest-old-r1 -Profile forest-old-r1 -Baseline
.\tools\workbench\run.ps1 -Case treesize -Label forest-new-r1 -Profile forest-new-r1
.\tools\workbench\run.ps1 -Case sessiontrial -Label forest-tabsnew-r1 -Profile forest-tabsnew-r1
.\tools\workbench\run.ps1 -Case sessiontrial -Label forest-tabsold-r1 -Profile forest-tabsold-r1 -Baseline
```

第二轮的后缀使用 `-r2` 并调换每对的顺序，第三轮使用 `-r3`。用 `node tools/workbench/summarize.cjs forest .tmp-workbench/tree.json` 汇总每个样本的真实分布。展开只有三次，直接查看三次值，避免将最慢一次解释为稳定的 P95。

若复测旧探针的 `tree.read` 出现多条记录，可能是后台索引在计时阶段再次读取同一路径。保留原始汇总，在 `excludedFromSeries` 标出重叠的分段，不把它们放进分段分布。新探针只记录点击发起的第一条请求。工程报告为此额外交叉运行了 `forest-new-r4` 和 `forest-old-r4`，展开总耗时展示四轮，分段只取后三轮。

### 目录、源码和布局定位

```powershell
foreach ($c in 'dirprofile','codemini','codeload','refcheck','presetflow','compactui','panelframes','rootsteps') {
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case $c -Profile "local-$c" -Label "local-$c" -TimeoutSec 420
}
```

- `dirprofile` 仅使用测试配置下的 AtlasProject/Cells，每轮改变五条路径的先后顺序，运行 10 轮。原生命令计时分为目录读取与 JSON 编码。端到端分别经过应用现有接口、完整 JSON 字节、短数组 JSON 字节和短数组 JSON 返回值。后三条路径固定用于探查传输开销。当前应用接口使用含规范父目录和短数组的对象，旧客户端省略 `compact` 时仍返回完整条目。每次都核对 10,000 个名称、路径、类型、顺序和时间戳。文件缓存预热后才开始交替采样。
- `codemini`、`codeload` 和 `codegiant` 在工程内写入含 2,600、24,000 或 120,000 条赋值语句的 SystemVerilog 文件。记录从点击打开到两帧的等待、56 次滚动、末行注释连续 12 次输入和全词标记。每个字符使用 WebView2 的输入事件，事件处理结束与两帧后分别计时，每次核对源码和标签内存。检查保存读回、切到另一个 RTL 文件再切回四次、关闭后回收。
- `refcheck` 会重写测试副本的 Atlas.md，对照同名图与表、短名称、带井号引用、题注往返和体检，另对 6,000 条不同的断链做 7 次完整体检，检查首个出处的行号。旧版报告保留引用匹配结果以便核对。
- `presetflow` 验证旧侧栏节点和命令不存在，旧组合键不影响布局，通过菜单及命令面板切换六套预设，定位已关闭和已打开的面板。关闭编辑区后点原文件和另一份文件，检查编辑器复用与内容恢复。验证终端、远程会话、计算器、浮动定位和已释放的标签条。结果目录包括真实窗口截图。
- `compactui` 通过独立测试进程把 WebView 窗口调到 940 × 600 逻辑像素。依次定位 17 个面板，检查预设中活动标签、AI 面板输入和发送等控件的边界，最大化后定位另一个分组，最后还原窗口。
- `panelframes` 检查 draw.io、CircuitJS 和 ZiroEDA 三个嵌入页面在 11 个布局动作中是否保持原窗口。再运行 `artwork` 和 `circuitflow` 验证实际编辑、保存及失败重试。`termsplit` 另检查两个真实本地终端在面板隐藏时仍能收发，恢复分屏、浮动、收回后保留输出历史。
- `rootsteps` 给两个独立工作区各准备 10 个同名标签，首篇文档内容不同。预热后交替 30 次，校验活跃文档、标签归属和可操作状态。记录保存、读取、目录、重新挂载及绘制两帧各阶段，异步阶段可能重叠。该场景不等同于长时间运行测试。
- 重新构建历史版本时将检出目录作为 `prepare.cjs` 的第一个参数。旧代码没有 SSH 测试服务时，生成器不注入相关依赖。若此前已单独存放带回收接口的 `baseline-live.exe`，部分资源测试会优先使用它。更换对照版本时请确认两个文件来自同一个提交，或在新目录重新构建。

- `savekey` 从键盘事件触发保存，给测试实例的写入接口注入阻塞、失败和写入期间再次编辑。等待文件读回和通知，核对草稿状态。
- `codeprofile` 是单独的诊断场景，统计输入监听器、源码高亮函数和完整高亮 HTML 赋值时间，也记录性能面板的阶段数据。这里有函数计时包装，正式延迟对比使用 `codeload`。
- 如需保存文档图片，测试版的 `bench_measure` 接受形如 `{name:'shot-atlas',webp:true,crop:[x,y,width,height,scale]}` 的命令，通过 WebView2 原生页面捕获接口导出指定区域。矩形使用页面 CSS 像素。请只使用仓库提供的示例工程和隔离的用户配置。

## 文件读取、引擎加载和标签释放

`node tools/workbench/fixtures.cjs --wide-sheet` 只生成 `.tmp-workbench/Backplane.pdf`。该文件含 1,056 页，混合两种页面尺寸，每页 600 个位号和 600 个网络标记，共 125,485,161 字节。只在 wide 和 input 检查中复制到隔离工作区，避免普通测试写入这份大文件。

| 场景 | 同一构建内的对照 | 检查 |
| --- | --- | --- |
| `engineio` | `bundledio` | 只读三个内置文件，比较字节数和 SHA-256，在传输期间测量文件接口、WebView2 请求和帧间隔 |
| `pdfio` | `pdfiostd` | 顺序打开 Routing、IO、Power 三份图纸，确认 Worker、内容标记和首屏 |
| `pdfwide` | `pdfwidestd` | 125 MB 混排图纸首屏、8 次远跳、窗口和线程释放 |
| `codeload` | `codestd` | 24,005 行源文件，实际编辑、输入到两帧、滚动、标签往返 |
| `hdlslices` | `hdlwhole` | 两边都通过测试入口加载同一个综合模块，控制组不加载分块读取适配，比较 241 个源文件的解析和单次修改 |
| `pdfinput` | 独立校验 | 对照文件哈希、分段读取版本、取消大文件、共享线程复用、末页位置、拒绝失效文档 |

所有 `std` 对照通过测试入口向 `read_input` 返回“不支持”，使用原始资源加载。其他代码及二进制完全一致。每次都使用新 Profile，交替次序，运行三个循环。将 `report.json` 中的 `sharedReads` 和 `sheetSources` 与哈希一起检查，避免把静默回退算成性能提升。大文件测试请加 `-Resources`。测试配置和捕获数据仅保存在本机。

## 本地查找、波形和 Atlas 教学工程

- `codefind` 在 48,000 行 TypeScript 中做查找、回绕、单次正则替换、全部替换和撤销，保留结果数量及事件到帧的记录。`findcheck` 增加查找框焦点、活动标记、继续编辑的实际输入、关闭后回包等断言。
- `hdlwaves` 把 64 位输入接到输出，另用带低有效复位的 8 位计数器观察 `adc_clk`。`hdlwavecheck` 检查位宽、符号、模拟值、末端通道、滚动锚点与隐藏输入后的历史。使用 `hdlwaveui` 测试输入驱动、设置和手动复位，`hdldomains` 验证双时钟。`hdlwavestress` 预填 501 点，在波形可见时再记录 80 点并滚动 90 帧。
- `atlasflow` 从 `docs/example/Atlas` 复制独立工作区，加载示例的三个 RTL 文件，经过 Yosys、DigitalJS、寄存器写入、三个有效上升沿与停止采样后逐项核对 20 个条件。没有使用外部硬件。示例 PDF 和寄存器与 RTL 的位置一致性由 `node tools/test-atlas-example.js` 检查。

## 文档异步操作

用 `-Case ownership` 采集原有行为，用 `-Case ownershipcheck` 开启全部断言。测试以独立文件夹中四份同名 Markdown 和 PNG 为输入，替换测试窗口内的剪贴板接口，延迟文件改名和渲染回包，核对磁盘内容及交互状态。请使用新配置。报告只包含通过情况。

## 本地 Git 范围

`gitscope` 在独立配置目录中新建一个没有远程地址的测试仓库，含 3 份改动、2,001 个目录外改动。以子目录为工作区，读取文件列表、差异和历史。对比范围和文件名含方括号时的定位。`gitcheck` 还在该临时仓库里执行单文件提交、2,000 个文件的批量暂存、取消暂存和提交，验证名单外的改动保持原样。该场景禁用测试仓库签名和钩子，运行时不会向任何远程推送。需本机 Git 可执行文件，使用新 Profile。

## 文件树改名

`ownershipmove` 和 `ownershippaint` 采集历史行为。最新构建用 `ownershipmovecheck`、`ownershippaintcheck`，验证未落盘文字、元数据、草稿、PDF、HDL、draw.io 与 CircuitJS 的文件和目录交接。只在带归属标记的新配置目录中创建冲突样本。`node tools/test-workspace-guards.js` 还覆盖写入期间再次编辑、拒绝保存、备份失败以及改名中止。

## 编辑器调度

`findprofile` 按回调注册来源计时，用于查明空闲解析成本。最终输入计时使用无探针的 `findcheck`。`syntaxdistance` 打开 24,000 行 TypeScript，测量末行文字可见、语法标记就绪、第一行引入未闭合注释后的末行变化及撤销后的逐标记恢复。只对合成文档记录语法标记，不收集用户代码。修改调度后在 `tools/editor-bundle` 运行 `npm ci` 和 `npm run build`，确认版本锁、许可文件与产物一致，再构建测试应用。

## 阅读与截图回归

- `regkeys` 使用与 `reglarge` 相同的 40,000 个寄存器，检查按键越过可见区、首尾往返、选中行与正文定位。`pdflabels` 检查大纲筛选与校对，`ocr` 使用本机 OCR 样本。
- `guide*` 场景把 `gallery.js` 注入仅供测量的测试程序，操作面板、打开教学工程并调用 WebView2 的截图接口。源码目录、实际工程和正式应用不会加载这个入口。对应的 Atlas 示例可直接运行 `node docs/example/Atlas/check.cjs` 核对顶层端口与寄存器地址。问答、SSH 画面均使用隔离的回环测试服务。

`contrast` 记录 18 套主题中 9 类实心按钮的计算文字与背景对比度，`contrastcheck` 增加最小 4.5 的断言。内置色板由 `node tools/build-vscode-themes.js` 生成。

## 标题和可见内容交接

`headingbench` 打开带 4,200 个重名标题的文件，检查后缀、锚点、嵌套折叠和往返切换。当前构建用 `headingcheck` 额外覆盖正准备折叠层时打开下一篇文章。用 `anchorbefore` 和 `anchorverify` 对照链接候选、健康检查器和实际渲染。计时对象是重复 3,200 次的信号名，独立测试语法修饰、名称冲突和缩进。

`handoff` / `handoffcheck` 故意延迟原生正文生成，在连续 10 帧上检查上一份文档。后者接着测试等待时输入、保存和重试。用 `reftrace` / `citeverify` 检查重复文献的归属和延迟刷新。用 `graphwide` 做无包装的图谱计时，`graphtrace` 做独立归因。上述旧版场景仅记录已知缺陷，带断言的新版场景用于验收。

### 图表面板

`catalog` 生成 4,800 张带独立题注的表格，测量源码打开、图表面板展开、筛选、滚动和末行跳转。新版 `catalogcheck` 在原测量完成后检查挂载量、键盘焦点、18 px 字号、检索和实际源码偏移。另用 `figproof` / `figverify` 核对图表编号、标签、题注位置和切到其他文件后的清理。用 `tablesbefore` / `tablesverify` 检查 CRLF、嵌套围栏、无外边线的表格，以及 4,000 行带竖线的普通总线清单。

### PDF 文件与文件夹改名

`ownershiplabels` 复现改名后找不到本机校对的情况。新构建使用 `ownershiplabelscheck`，在两个内容与时间相同的测试副本之间检查隔离，构造一个旧版索引项、一个目标校对冲突和一个目标文件冲突。逐项核对新文件、父目录、旧路径复用、工程搜索、清除与重扫。最后对 128 页样本中途暂停、改名、恢复。只操作带有目录标记的演示工作区及其独立用户数据。

### 最大化面板后的跳转

`crumbbefore` 与 `crumbverify` 记录滚动停稳后标题相对章节导航条下沿的间距。后者还检查字号、折叠路径、文内链接和往返标签。`graphlocation` 记录图谱最大化后定位到正文时编辑区的实际尺寸，`graphui` 再检查实际位置与后续交互。`navpanes` / `navcheck` 构建一份带第 5 页原生书签的 8 页图纸，并从最大化面板依次定位书签、右侧器件和 Markdown 源码。

用 `edgebefore` / `edgeverify` 连续跳转到 8 个相距较远的页边目标，核对高亮矩形、页码和返回时的横向滚动位置。屏幕坐标以 CSS 像素记录，同时保存视口尺寸。这组计时只测到定位框出现后两帧，不等同于整页栅格化用时。

### 双向滚动和视图切换

`alignbefore` / `alignverify` 从渲染正文、首次打开的源码和并排视图来回切换，核对起始位置、当前标题、手动滚动优先级与跨文档的延迟任务。`pairbefore` / `pairverify` 使用 210 节文档，两个方向各连续写入 90 次滚动位置，记录另一侧出现的不同位置、反向跳动、首尾对齐和帧间隔。

`mdburst` 与 `md` 使用相同的 30 次连续输入，结束时核对源码、预览和实际磁盘内容。`md` 在保存前还有 5 次单独输入并等待预览完成。长场景发生超时的轮次保留诊断，不能当作完整的通过样本。

### 电路分析

`circuitdump` 记录旧版读取 3,202 个电路对象后的数量、末项和运行状态。`circuitverify` 通过菜单导出，再读回 JSON、检查原始文件。该电路以并联负载构造，适合验证大量探针读取，不能用来预测同规模多节点求解耗时。用 `guidecircuit` 复核 [Divider.cir](../../docs/example/Atlas/Divider.cir) 的两个输出，用 `guidedrawing` 核对框图元件。ZiroEDA 场景加载本地 ECC83 示例。Git 差异图仅在新建的隔离工作区生成。

### 大型 Git 补丁

`patchbefore` 与 `patchcheck` 使用同一份 48,000 行夹具，比较文件与提交差异。前者通过旧版读取器复现截断，后者在界面检查 4,000 个块、首尾定位、跳转到第 2,375 块和完整复制。仅在新建测试仓库运行，使用本地虚拟作者。用 `patchmemory` 交替开关 12 次，每 3 次主动回收，测试脚本在回收前解除对滚动容器的强引用。

### 隐藏标签中的网表与引脚

`guidehdlbase` 在 `cb6bb4d` 版测试程序记录隐藏标签综合的几何读数。`guidehdl` 先验证 Atlas 实例层级，保持波形图可见并综合，再进入电路图、最大化、导出 SVG、放大并还原。直接读取原始图中的设备与端口 ID，比对屏幕坐标下导线路径的首尾与引脚圆心。端点误差超过 1 个 CSS 像素、任一端缺失、数值框越界、名称重叠或导出线路缺失都会中止。文本重叠按包围框两个维度都大于 1 像素计算。

`hdllayout` 对五个设计分别运行内置布局、后台布局和缓存还原。比较元件位置、尺寸、引脚、路径和折点，检查上一个画布和调度器已经解除。标签图层不能算成第二条线路。用 `node tools/test-hdl-display.js` 单独复核参数格式、局部矩阵和不支持情形的回退。

## 同版本的验收与复现

先按上文生成夹具，确认应用测试副本与对应提交匹配，运行时不要传 `-LiveUi`。汇总中的“冷启动”使用新的程序配置目录，未清空操作系统缓存。用于长期比较的常规场景不会访问用户数据或线上服务。

### 按组运行

在仓库根目录选一组运行。每次使用新的前缀，结果汇总写到 `.tmp-workbench/results/<前缀>.json`。脚本生成随机隔离配置，只有需要跨进程恢复的同一序列会复用配置。失败会跳过该序列的后续步骤，其他独立场景继续，最终返回非零状态。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/accept.ps1 -Set Common -Prefix old01 -Baseline
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/accept.ps1 -Set Common -Prefix current01
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/accept.ps1 -Set Wide -Prefix pages01
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/accept.ps1 -Set Tools -Prefix engineering01
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/accept.ps1 -Set Workspace -Prefix interaction01
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/accept.ps1 -Set Endurance -Prefix long01
```

- `Common` 含启动、恢复、Markdown、面板、PDF、检索和数据结构。基线的长文档追加编辑可能失败，保留该项诊断。简短连续输入另测，不能替代失败项。
- `Wide` 在两版间交替执行下方的 1,056 页场景。`Endurance` 串行运行两次 30 分钟测试，应先准备基线测试程序。
- `Tools` 需要本机 ConPTY、Node 和程序自带的运行资源。外部服务通过隔离环境中的本机测试服务替代。`Workspace` 需要本地 Git、已生成的样本及 `.tmp-workbench/Analog.pdf`。运行时关闭并发构建，先完成短测再跑长测。

### 1,056 页，两版都用界面操作

`pdfwidepair` 打开同一份 125,485,161 字节夹具，使用可见页码输入框和回车事件。两版均要求总数为 1,056，逐次检查目标页码和对应页面上已附着的画布，关闭后回到 Atlas。用 `pdfwide` 另行检查新版 Worker、挂载上限和回收机制。两个场景的入口有差异，勿合并计时。

```powershell
foreach ($n in 1..7) {
  $versions = if ($n % 2) { 'old','new' } else { 'new','old' }
  foreach ($v in $versions) {
    $label = "pagecount-$v-r$n"
    $options = @()
    if ($v -eq 'old') { $options += '-Baseline' }
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case pdfwidepair -Profile $label -Label $label -Resources -TimeoutSec 160 @options
    if ($LASTEXITCODE) { throw "Failed $label" }
  }
}
node tools/workbench/summarize.cjs pagecount .tmp-workbench/sheetsize.json
```

### 手册配图

仅对演示工程生成截图。下面的 `NN` 是一次采集的唯一编号。不要重复使用已有目录。切勿将日常工作区设为样本根目录。终端运行 Atlas 本机检查。SSH 使用本机回环服务，模型问答由隔离的测试服务器响应。大图谱由固定生成器提供。ZiroEDA 需要先准备[设计器资源](../../docs/engineering/EDA资源.md)。Git 操作只作用于演示目录新建的仓库。

```powershell
$run='NN'
$scenes='hero panels pdf animation writing hover figures regs hdl graph query calc assistant terminals remote x11status largegraph drawing circuit ziro git'.Split(' ')
foreach ($s in $scenes) {
  $label="handbook-$run-$s"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case "guide$s" -Profile $label -Label $label -TimeoutSec 90
  if ($LASTEXITCODE) { throw "Failed $label" }
}
npm.cmd ci --prefix tools/workbench/media --ignore-scripts
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/handbook/check.ps1 -Label "handbook-$run-wizard" -Cards
node tools/workbench/media/collect.cjs $run
```

逐张查看 `.tmp-workbench/results/handbook-<编号>-<场景>/shot-*`。核对界面内容、用户名、工程路径和连接细节。确认适合公开后用 `node tools/workbench/media/collect.cjs $run --write` 更新受版本控制的素材。脚本只读取批准清单里的图片和指定场景的状态，在任一场景未完成时拒绝写入。六帧 PDF 导航使用原始 PNG 帧生成 GIF。安装卡片另由 Cargo 编译的交互预览采集。采集前核对当前 SVG、CSS 与脚本，在三个静止位置、两次切换、旧版重装和取消授权七种状态检查透明边缘。重装使用演示路径与模拟宿主消息，不会请求 Windows 授权。该检查不覆盖 Windows 原生窗口样式。截图保留无损 WebP，整图宽 1,680 像素，细节图按实际内容裁取。最终以 `node tools/workbench/media/collect.cjs --verify` 和 `node tools/test-handbook.js` 验证。

### 安装与便携包

先按[开发指南](../../docs/guide/development.md)构建正式桌面程序。需先安装锁定的工具依赖，准备 Inno Setup 7、Rust/MSVC 和安装向导所需 Cargo 缓存。预留至少 28 GiB，测试脚本使用单独的临时子目录。

```powershell
node tools/test-installer.js
cargo test --release --locked --manifest-path src-tauri/inno/launcher/Cargo.toml
pwsh.exe -NoProfile -File tools/workbench/installer-smoke.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/build-inno.ps1
node tools/handbook/portable.cjs
node tools/handbook/portable.cjs --verify
# 可选，另建带本机 X Server 的完整便携包
node tools/handbook/portable.cjs --with-display
node tools/handbook/portable.cjs --with-display --verify
```

使用 PowerShell 7 运行 `installer-smoke.ps1`。脚本为测试版指定独立 AppId 和临时目标，禁用快捷方式、卸载登记和旧版本迁移。它先检查构建出的 `DigWriter.CardSmoke` 包含测试引擎，且生产包验证器拒绝这个测试身份。默认通过 Cargo 集成测试调用向导的真实安装代码和同一内嵌引擎。测试从只有 `sf-desk.log` 的目录开始，核对进度回调、只读卸载文件拦截、原地静默重装、卸载日志追加、逐文件 SHA-256 和卸载后的日志保留。完成后清理本轮临时目录。

需要验证独立外壳时，加 `-Standalone` 单独运行一轮静默安装和文件核对。Windows 可能要求交互确认未签名测试包的发布者。此项不替代默认重装测试。两种方式都不在系统目录运行安装，也不会验证真正的 UAC 授权。测试和正式打包共用 Cargo 输出目录，按以上顺序分别执行。正式包必须通过 `tools/check-installer.ps1`。

### 可选的授权真机验证

测试使用本机 OpenSSH 已独立核对并保存的 ED25519 记录。没有可信记录时会停止。不要在脚本、命令历史、环境变量或报告中写入密码，使用测试脚本的隐藏输入提示。每次用新标签。下面各条命令的主机名和账户仅为示例。运行前先核对授权范围与连接目标。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/live-ssh.ps1 -ServerName lab.example.org -UserName labuser -Label live01
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/live-ssh.ps1 -ServerName lab.example.org -UserName labuser -Label display01 -WithDisplay
```

需要验证空白 Vivado 2024.2 图形界面时，在具备工具使用权限、Python 3 和私有临时目录的测试环境下单独使用 `-WithVivado`。它包含 `-WithDisplay`，另外在独立 PTY 里运行限时的 Tcl 图形启动与退出检查。可能短暂出现空白工具窗口。检查不读取工程，脚本不记录远端输出。图形测试的 `xdpyinfoMs` 覆盖完整显示检查，包括显式请求的 Vivado 启停时间。

如需验证图形运行库，使用单独的 `-GuiChecks` 场景。它只在新建的交互式 X11 终端调用远端已有工具，不安装运行库。检查包括 libXi 版本协商、GTK、Qt、Tk、xterm、Swing、GLX。若本机 PATH 含 `javac`，会先在临时目录编译 `DisplayCheck.java`，传送这个空白窗口样例。结果中 `advertised` 表示服务公布了扩展，`ok` 表示具体检查通过，`failed`、`timeout`、`unavailable` 均不能判为通过。仅在已授权的主机上运行。

第一条运行 SSH 固定回显和 SFTP 元数据查询。第二条还启动专属 VcXsrv，通过当前 SSH 连接运行远端 `xdpyinfo`，结束后停止本次进程。测试环境需要完整的 X Server 资源。不得把真实主机的数据用于配图。

用 `-TemporaryService` 代替 `-WithDisplay` 会在 Linux 主机上执行写入与运行操作。只在已明确授权的 Linux x64 主机执行。首次运行前核对随附的远端服务版本、来源和校验值。程序新建私有目录，在其中放置服务、测试数据与 X11 授权，检查完整性后才启动。随后核对协议、HOME、文件内容、冲突保护、PTY、显示和清理。不会修改用户配置来允许连接。如果连接在清理时中断，脚本保留本轮标记并报告本地目录。先核对本轮随机编号和进程状态，再由获授权的操作者检查同名临时目录。

### 临时配置回收

`powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/test-storage.ps1` 在新建目录内构造长路径、只读和被锁定的文件。第一次清理应保留标记，再次清理在解锁后完成。运行器拒绝重复使用无标记的旧配置。按组运行时使用短随机名，失败也在同一序列的退出路径清理临时副本。`results/` 的汇总数据与 `profiles/` 分开存放。

### Windows 终端快速关闭

`termrapid` 保持一份基准终端，依次打开 24 个 cmd 标签，在打开调用返回后等待 0、8、18 或 32 毫秒再点关闭。核对每次都选回原标签，最后用由命令展开的标记验证可继续输入。计时分为创建、打开后保留时间和点击关闭至收到回调再过两帧。最后检查目录清理。交互断言全部通过之后如果测试目录仍被锁住，这一轮仍要查明原因。

```powershell
cargo test --locked --manifest-path src-tauri/Cargo.toml local_term::tests::pty_ -- --ignored --test-threads=1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label rapid01 -Profile rapid01 -Case termrapid
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label split01 -Profile split01 -Case termsplit
```

桌面和远端共享本地维护的 `vendor/portable-pty`。固定依赖来自同一个注册表包。Windows 不再继承父窗口光标，正常的终端查询、缩放、键盘输入及退出事件仍需覆盖。测试进程与真实终端分开，不按名称结束系统进程。

### 完整运行状态

运行器先在每个结果目录写入 `runner.state`。应用内断言、退出与本轮配置回收都成功后才写入 `complete`。在恢复序列中，前几次按需求保留配置，最后一次回收。若进程意外退出，状态仍为 `pending` 的结果会被标记为未完成，不参加计时合并和素材生成。更早的结果没有状态文件，应同时参考对应阶段的清理记录。

测试安装时 Windows 可能在运行前提示发布者未知。对专门发起的测试，先核对路径、构建来源和摘要，再由操作者决定是否继续。不要通过改变系统保护设置让测试自动通过。

### 首次拖动和 PDF 标签定位

`graphswitchcoldlarge` 首先打开随仓库提供的 SpaceFibre 中文示例。测试目录有 98,304 个无内容的缓存文件条目，通过同一目录内的硬链接创建。全程只用测试程序的 WebView 输入事件，检查指针捕获、松开和画布切换，不移动桌面鼠标。`graphswitchcoldlargecanvas` 在第一篇文档打开后先点画布，避免先拖动消耗掉停顿时间。每轮使用新工作区，故意不先开 Atlas。文献库只应迁入一条真实的样例文献。

`pdftarget` 使用八页合成图纸，红色文字是已知目标。直接读取 PDF 位图像素，分别与高亮框的四边比较。断言覆盖被裁剪和旋转的页面、同名信号、多字段、相似位号、缺失目标、校对、原生链接和全局搜索。图纸由 `target-fixture.cjs` 临时生成，不读取用户 PDF。旧构建的 `pdftargetbefore` 记录原始结果，允许存在偏差。

使用 `node tools/workbench/label-geometry.cjs` 复核已有的 OLIMEX 样本，追加 `--write` 才会写入统计报告。首次准备数据见上文 `schematic-data.cjs`。运行 `pdfrealgeometry` 时，测试脚本先用 KiCad 原理图选取每一页靠近四角和中心的五个独立位号，再从 PDF 面板依次搜索并单击，核对原理图坐标与浏览器实际高亮范围。各页按首次匹配的同名结果核对。脚本不会下载文件或打包样本。

`graphswitchbusy` 在独立测试库上开启一个持续 2 秒的 SQLite 写事务并回滚。等待刷新时拖动概览和切到画布，要求松开鼠标并显示画布时数据库操作仍在等待，解除占用后能读回样本文献。

需要重新编译两套程序时，先准备本节的参考版本。与大规模改造前的 `182ff42` 不同，这个参考版本已有图谱概览和电路标签。

```powershell
git worktree add --detach ../digwriter-before-navigation 6d5c0f5
node tools/workbench/prepare.cjs ../digwriter-before-navigation
Copy-Item -LiteralPath .tmp-workbench/bin/dig-writer-bench.exe -Destination .tmp-workbench/bin/graph-pre6d5.exe
node tools/workbench/prepare.cjs

# 在已定义 Invoke-WorkbenchCheck 的同一窗口运行，每轮更换前缀
$run = 'nav-test'
Invoke-WorkbenchCheck "$run-pdf-old" pdftargetbefore -Base
Invoke-WorkbenchCheck "$run-pdf-new" pdftarget
Invoke-WorkbenchCheck "$run-old-scene" graphswitchscene -Base
Invoke-WorkbenchCheck "$run-new-scene" graphswitchscene
foreach ($i in 1..3) {
    $pairs = @('old-pan','new-pan','new-canvas','old-canvas')
    if ($i -eq 2) { $pairs = @('new-pan','old-pan','old-canvas','new-canvas') }
    foreach ($item in $pairs) {
        $mode = 'graphswitchcoldlarge'
        if ($item.EndsWith('canvas')) { $mode += 'canvas' }
        Invoke-WorkbenchCheck "$run-$item$i" $mode -Base:($item.StartsWith('old'))
    }
}
node tools/workbench/navigation-report.cjs $run 6d5c0f5 9677b07
```

如需同时复核 `c789562` 的节点颜色和阅读距离，编译该阶段的测试程序后再执行下列命令。需要准备本地已校验的公开样本。

```powershell
$cases = @{
    busy='graphswitchbusy'
    board='pdfrealgeometry'
    target='pdftarget'
    scene='graphswitchscene'
    pan='graphswitchcoldlarge'
    canvas='graphswitchcoldlargecanvas'
}
foreach ($name in $cases.Keys) {
    Invoke-WorkbenchCheck "$run-final-$name" $cases[$name]
}
node tools/workbench/navigation-report.cjs $run 6d5c0f5 9677b07 --verify=c789562
```

上面最后一条命令的两项对照提交号和可选的复核提交号应填写实际编译的应用版本。默认输出摘要，追加 `--write` 才会更新 `docs/engineering/bench/graph-labels.json`。缓存条目较多，文件准备及核对清理耗时单独计算。若需要只更新图谱和 PDF 插图，按手册采集步骤运行 `guidegraph`、`guidepdf`、`guideanimation`，用 `node tools/workbench/media/collect.cjs $run --only=graph,pdf,animation` 检查，核对截图后再追加 `--write`。保留的插图必须与上次清单的尺寸和哈希一致。

### 3.0.0 面板操作和边界

`panels3before` 和 `panels3` 分别记录同一视口中所有可见页签的边缘越界量。独立编辑区隐藏自己的组页签。使用 `panelcustom` 核对 17 个面板、编辑区入口、固定命令和多级菜单，保存配置后用相同的测试目录运行 `panelrestore`。自定义偏好仅写入隔离配置。`panelnative` 使用测试 WebView 的真实鼠标输入检查右键、点菜单与关闭，`panelactions` 检查快捷键、菜单层级与图纸操作。原生输入没有系统级鼠标控制接口。

以下命令在上文定义的 `Invoke-WorkbenchCheck` 环境中运行。前一版为 `c789562`，先用 `prepare.cjs` 编译它，再用新程序覆盖测试副本。若前端源文件较新，开发时可在单独调用 `run.ps1` 时给出 `-LiveUi`。发布包使用内嵌资源。

```powershell
Invoke-WorkbenchCheck panel-prior panels3before
node tools/workbench/prepare.cjs
$run='candidate'
Invoke-WorkbenchCheck "$run-panels" panels3
Invoke-WorkbenchCheck "$run-panelpref" panelcustom "$run-save" -Keep
Invoke-WorkbenchCheck "$run-panelrestore" panelrestore "$run-save"
Invoke-WorkbenchCheck "$run-native" panelnative
Invoke-WorkbenchCheck "$run-layout" panelactions
Invoke-WorkbenchCheck "$run-contrast" contrastcheck
node tools/workbench/panel-report.cjs panel-prior $run 3.0.0
```

报告只保留预设面板 ID、越界几何、断言数、示例输入框的菜单文字和对比度统计。追加 `--write` 写入 `docs/engineering/bench/panel-actions.json`。

## 面板与 HDL IDE 开发版验收

在 Windows x64、WebView2 159、1440 × 940 逻辑尺寸、150% 缩放下，运行 `sashsweep`。在独立测试目录打开 823,531 字节的 Design.md，再依次打开 Chassis.md 的概览和画布。该图有 12,390 个节点、33,889 条边。每个场景向实际 Dockview 分隔条发送一圈正弦轨迹，每帧一次，共 120 次，振幅 122 逻辑像素。记录从按下到最后一次移动的 requestAnimationFrame 时间差，包含第一帧。另用 `sashnative` 发送 WebView2 受信任鼠标事件，独立检查横纵移动、缩放中心和恢复，未将该用例作为速度采样。

旧桌面测试程序采用 3.0.0 内嵌前端，跑一轮。开发版采用相同数据及轨迹，跑三轮，合并 360 帧。帧率按帧数除以时间总和计算，分位数采用最近秩。WebView2 回调不等于 GPU 实际呈现，不能据此保证任意环境都达到 60 帧。

|场景|平均帧/秒，前 → 后|P50 毫秒，前 → 后|P95 毫秒，前 → 后|开发版最大间隔|开发版超过 25 毫秒|
|---|---:|---:|---:|---:|---:|
|大文档|58.1 → 59.6|16.7 → 16.6|22.3 → 19.6|62.1|6/360|
|多节点概览|58.8 → 59.6|16.6 → 16.6|21.4 → 20.1|33.3|3/360|
|多节点动态画布|17.7 → 59.1|55.7 → 16.6|66.7 → 20.4|64.0|5/360|

[原始帧间隔与行为检查](../../docs/engineering/bench/studio.json)保留了分隔条引起的实际面板尺寸变化、截图之外的背景层采样和真实鼠标坐标检查。画布旧版的 120 次移动窗口内记录到 239 次耗时至少 1 毫秒的图谱函数调用，开发版三轮均为 0。每轮概览的画布宽高属性变动从 230 次变为 0。图谱闲置模拟、文档首次加载、重新排版耗时没有计入拖动平均值。

```powershell
node tools/workbench/prepare.cjs
foreach ($case in 'sashsweep','sashprofile','sashnative','panelflash','graphswitchscene','studio','wavelab','ideflow') {
  $id = "$case-$(Get-Date -Format yyyyMMddHHmmss)"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case $case -Label $id -Profile $id -LiveUi
}
```

`studio` 创建一次性本地 Git 仓库。只有 `ideflow` 会对内置的两份测试源码生成 Makefile 并执行 lint 与 build。需要安装 Verilator、GNU Make 和 C++ 工具链。其余用例不需要商业仿真器。

## 远端 VCS 真机验证

`vcs-live.py` 是可选的实验脚本。测试链路为 Windows 上的真实 HDL IDE、GNU Make、临时 SSH 适配器、Linux 上的 VCS 和 simv。适配器只识别测试用例列出的参数组合，随测试结束退出。不会创建系统服务或更改 SSH 配置。应用日常使用仍通过工程提供的配方访问远端。

准备好前面的测试程序、合成工作区和 GNU Make。使用安装了 Paramiko 的 Python 3.10 以上版本，在交互终端运行。测试账号需要能在非交互式 Bash 登录环境中使用 VCS，机器指纹需事先核对并保存在用户的 OpenSSH known_hosts。只对允许使用许可证、创建临时文件、运行测试程序的主机执行。

```powershell
python tools/workbench/vcs-live.py --host lab.example.org --user labuser
```

登录口令由终端隐藏输入。脚本建立权限为 0700 的临时目录，上传 `tools/workbench/vcs` 下的 Makefile、文件清单、两份 RTL 和测试平台，读回核对，再从工作台运行六步测试。临时目录按本轮名称、类型、所有者和权限检查后清理。如果网络中断，先核对 `.tmp-workbench/vcs-*-pending.txt` 中的目录及进程状态。不要按前缀批量清理。

|运行顺序|验证内容|
|---|---|
|vcs-build、vcs-sim|编译、链接、运行 12 周期自检，取回 capture.vcd|
|vcs-compile-fail|使用编译宏注入语法错误，点击诊断检查第 4 行|
|vcs-runtime-fail|故意触发 $fatal，检查非零退出及第 40 行跳转|
|vcs-status-probe|省略 -exitstatus，验证退出码为 0 时仍提示 Fatal|
|vcs-sim|恢复正常状态，确认旧诊断清空，检查波形别名、采样值、层级名和时间刻度|

[测试记录](../../docs/engineering/bench/vcs.json)保留远端命令退出码和面板端用时。Make 对失败目标可能统一返回 2，与仿真程序原始退出码有别。时间含 SSH 与进程开销，只有单次样本，不代表大型工程的编译速度。

## 悬浮信息窗

在独立的 Tauri WebView2 测试程序里运行以下场景。先按本页开头的步骤准备程序与样例。鼠标输入通过测试窗口的 DevTools 通道发送，不移动桌面光标。测试不读取个人工程，也不会写入系统剪贴板。

```powershell
foreach ($case in 'hoverpreview','hoverdetails','hovergraph','hoverhdl','hoverreader') {
  $id = "$case-$(Get-Date -Format yyyyMMddHHmmss)"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case $case -Label $id -Profile $id -LiveUi
}
node tools/test-hover-info.js
node tools/test-hover-export.js
```

[验收数据](../../docs/engineering/bench/hover-preview.json)记录了 Atlas 样例的实测几何与操作。窗口为 1440 × 940 逻辑像素，设备像素比为 1.5。用旧版 `21e2c3b` 的前端和相同的 `hoverbefore` 测试入口对照，取目标矩形与卡片边界的最短距离。术语从 418 降到 10 像素，笔记从 400 降到 10 像素。按 12 步从词条中心移到卡片中心，旧卡片在经过空白区域时收起，更新后可保留阅读。该数据仅代表这份样例和布局。

- `hoverpreview` 还检查 80%、100%、125% 缩放下四角的长内容，标题栏拖动、固定、焦点返回、三个笔记操作、禁用开关、跨页签关闭和迟到的文献请求。
- `hoverdetails` 使用测试文献和拆行寄存器。核对未渲染寄存器不会因预览而挂载到正文，以及工程相对链接在本地打开。
- `hovergraph` 在 12,390 节点的样例中连续发送 120 个指针移动事件，检查未停留时详情读取次数为 0，再验证分组展开。这个计数不衡量整张图谱的绘制速度。
- `hoverhdl` 检查 Ctrl 门控、固定和跳转定义。`hoverreader` 把导出件放在隔离的 iframe 中，验证无持久存储时的交互以及桌面固定内容不会进入导出文件。

### 源码和工具验证

- `guidehweditor` 在桌面编辑器操作 Makefile、EditorConfig、空白标记、按键输入、撤销、折叠、多光标和片段。
- `guidehwrename` 在 Atlas 工作副本中按 F2，核对两份源码和四个位置，提交、反向定位、撤销和重新应用。可用 `-KeepProfile` 保留本次副本，在其 `AtlasProject/rtl` 运行 `verilator --lint-only --top-module atlas_top atlas_top.sv atlas_csr.sv capture_lane.sv`。核对后用 storage.ps1 中的 `Remove-WorkbenchProfile` 清理本次生成的配置。
- `guidehwtools` 单独依赖 Python 3.12。先执行 `python -m venv .tmp-workbench/interop-venv` 和 `.tmp-workbench/interop-venv/Scripts/python.exe -m pip install --only-binary=:all: jedi-language-server==0.47.0 debugpy==1.8.23`。测试仅调试自己启动的临时目标。服务器使用标准输入输出，附加目标监听操作系统分配的 IPv4 回环端口。禁止把用例改为附加现有用户进程。

### 大波形磁盘对照

原始 A 组冻结在 `032694a`，沿用 JS Worker + SVG。固定 Windows x64、1440 × 940 CSS 像素、150% 缩放、Release 和独立用户配置。后台测试窗口在测试专用 WebView2 环境里运行。只有测试副本注入计时点。原始工作区文件不可用于此脚本。

```powershell
python -m venv .tmp-workbench/interop-venv
.tmp-workbench/interop-venv/Scripts/python.exe -m pip install --only-binary=:all: psutil==7.2.2
node tools/workbench/prepare.cjs
node tools/workbench/wave-input.cjs history
node tools/workbench/wave-input.cjs medium
node tools/workbench/wave-input.cjs board1g
foreach ($name in 'history','medium','board1g') {
    foreach ($pass in 1..3) {
        $label="hw-pa-$name-$pass"
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Label $label -Profile $label -Case guidehwprofile -WavePath A -WaveInput $name -WaveFrames 360 -Resources -TimeoutSec 460
    }
}
```

使用不同的标签运行 `guidehwprofileidle` 和 `guidehwprofilebusy`。分别执行 380、420 次 WebView2 输入，记录驱动请求到下一帧、实际 input 事件到下一帧的间隔。忙时这一路只核对输入和文件完整性，游标在输入结束后才探测，不能用作首次可用时间。用 `node tools/workbench/wave-report.cjs wave-a 032694a pa-history pa-medium pa-board1g` 汇总。每个场景的逐帧序列、长任务、资源记录和启动里程碑存入配套的 `.json.gz`，使用 gzip 解压为 JSON。

`wave-input.cjs` 使用同卷私有硬链接，不复制第二份大文件。board10g 需要显式生成或选择。每次写入前核对 28 GiB 最低余量，仅能用 `node tools/workbench/wave-input.cjs board10g --clean` 清理此生成器标记且无其他硬链接的文件。整表路径先估算额外内存再启动。约 75 ms 一次的独立进程组采样在可用内存不足 2304 MiB 时停止测试进程。单次采样可能错过短峰值。

原始资源向量按进程数、私有字节、工作集字节、累计 CPU 毫秒、句柄数、读写 I/O 字节排列。native 是宿主，webview 不含 GPU 进程，gpuProcess 为 GPU 进程的系统内存，不能替代显存计数。gpu 数组为取样时间、3D 引擎最高占用百分比与逻辑处理器数。帧时间数组按请求起点、同步调用耗时、至下一次帧回调耗时和相邻帧回调间隔排列。帧回调不等于实际屏幕扫描输出。三轮合计满 1000 帧才汇报 P99。磁盘文件可受系统页缓存影响，未清除系统缓存。

候选库独立跑法为 `cargo build --release --locked --manifest-path tools/workbench/wellen/Cargo.toml --target-dir .tmp-workbench/wellen-target`，随后用私有环境运行 `tools/workbench/compare-readers.py`。Wellen 在测试程序中读取固定只读样本，分别使用单线程和两个 Rayon 线程。工具输出只覆盖解析、索引及前 80 路信号加载，不能与完整 UI 时间直接相减。

### 设备和波形命令

构建隔离宿主后，使用下列场景在私有工作区重复验证。每次运行使用未占用的标签。适配器和读取器测试使用 `.tmp-workbench/interop-venv/Scripts/python.exe`，仅需 Python 标准库。独立抓包互读检查另需 dpkt 1.9.8。

```powershell
node tools/test-capture-file.js
node tools/test-device-data.js
node tools/test-trace-adapter.js
cargo test --locked --manifest-path device-core/Cargo.toml
foreach ($case in 'hwwavemenu','hwtracereader','hwdevices','hwinstruments','hwdeviceadapter','hwdevicewindow','hwdevicearchive') {
  $id = 'review-' + [guid]::NewGuid().ToString('N').Substring(0,10)
  ./tools/workbench/run.ps1 -Case ('guide' + $case) -Label $id -Profile $id -LiveUi
}
```

模拟串口和虚拟 PCIe 无需外接硬件。TCP 和 UDP 测试只申请本机回环临时端口。工作区服务测试使用独立进程的标准输入输出，不能据此报告远端实机采集。录制和工作目录测试只替换私有宿主的文件选择器，正式程序仍须用户选择。结果中的 `guide.checks` 列出断言。出现错误、意外通信、未回收的进程或不匹配的原始字节时不应宣称通过。
