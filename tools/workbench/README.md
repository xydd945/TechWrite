# Windows 工作台验收

本目录只生成测试副本，在本机的 Tauri + WebView2 Release 应用中运行。测试入口、截图命令与内部控制接口不会链接到正式程序。不启动调试服务器。仅在本地生成的 AtlasProject 工作区操作，测试用户目录、写入和输出均位于仓库下被忽略的 `.tmp-workbench`。需要本仓库的 Windows 编译环境、WebView2、Node 及已下载的 Cargo 依赖。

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
function Invoke-WorkbenchCheck([string]$Tag, [string]$Mode, [string]$UserDir, [switch]$Base) {
    if (!$UserDir) { $UserDir = $Tag }
    $opts = @()
    if ($Base) { $opts += '-Baseline' }
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case $Mode -Profile $UserDir -Label $Tag @opts
    if ($LASTEXITCODE) { Write-Warning "Inspect .tmp-workbench/results/$Tag" }
}
foreach ($tag in 'before','after') {
    $base = $tag -eq 'before'
    0..6 | ForEach-Object { Invoke-WorkbenchCheck "$tag-cold$_" startup -Base:$base }
    Invoke-WorkbenchCheck "$tag-seed" seed "$tag-restore" -Base:$base
    0..6 | ForEach-Object { Invoke-WorkbenchCheck "$tag-warm$_" restore "$tag-restore" -Base:$base }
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
