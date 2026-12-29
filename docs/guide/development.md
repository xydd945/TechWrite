[DigWriter](../../README.md) / [使用手册](README.md) / 开发

# 从源码构建和验证

TechWrite 仓库中的桌面程序名为 DigWriter。保留 `com.digwriter.desk`、程序文件名和安装 AppId，已有安装可沿用升级通道。本节的命令从 Git 仓库根目录执行。便携包附带的用户资料不包含完整源码。

## 技术结构

```mermaid
flowchart TD
    UI["Tauri 2 / WebView2 窗口"] --> Shell["Dockview 面板与工作区控制"]
    Shell --> Docs["Markdown、源码、图纸、图谱"]
    Shell --> Services["工程检索、地址映射、HDL、终端、AI"]
    Docs --> Workers["Web Workers / WASM"]
    Services --> Workers
    Docs --> IPC["Tauri 命令与本地资源协议"]
    Services --> IPC
    IPC --> Disk["工程目录、协作数据、SQLite"]
    IPC --> Processes["本机 PTY、可选工具和远程连接"]
```

|位置|职责与维护边界|
|---|---|
|`ui/index.html`、`ui/js/app.js`、`ui/js/dock.js`|原生窗口中的编辑区、视图、命令和面板。新入口通过停靠面板管理可见性和布局，定位前确认编辑区已经展开|
|`source-editor.js`、`markdown.js`、`preview-index.js`、`figure-panel.js`|CodeMirror 6 编辑，Markdown 解析与清理，安全边界内的局部预览和图表虚拟列表。全局编号或引用受影响时保留整篇解析|
|`pdfview.js`、`pdf-pool.js`、`pdf-worker.js`、`pdf-label-*.js`|按可见范围管理 MuPDF 页面和高倍率瓦片。文字提取、标签索引和离线 OCR 分工。按页面提交缓存，校对记录单独管理|
|`workspace-index.js`、`workspace-search-worker.js`、`workspace_index.rs`|工作区快照、分批读取、增量失效和带源位置的匹配。大型文本和图纸在后台处理|
|`nodegraph.js`、`graph-index.js`、`graph-explorer.js`|原始节点与边、邻接索引、按层级聚合的概览和交互画布。筛选和路径追踪可复用拓扑|
|`regmap.js`、`register-space-model.js`、`register-space-worker.js`|保留旧围栏格式，使用大整数和区间计算地址空间。列表只挂载所需窗口|
|`hdl-*.js`、`ui/vendor/hdl/`、`slang.rs`|源文件、预处理、结构、综合、电路布局和波形。优先使用本机浏览器进程内的 WASM，可选命令行检查。[工具选择](../engineering/HDL工具链.md)|
|`src-tauri/src/`、`remote-proto/`、`remote-server/`|Tauri 命令、读写与冲突检测、进程生命周期、PTY、SSH/SFTP、Git、文献库和模型调用。远程服务与客户端协议应一起测试|
|`src-tauri/inno/`|Inno Setup 7 安装引擎和 Rust / Wry 前台向导。向导预览与实际引擎分开验证|

启动和编辑的关键路径优先服务活跃文档。异步回调需要核对工作区、文档和请求归属。关闭标签、撤销、删除或换工程时，分别检查延迟的读取、写入、Worker 消息以及浮动面板。文档源文件、工作区元数据、本机缓存和敏感凭据的处理方式见[协作与恢复](collaboration.md)。

## 编译前准备

- 本轮以 Windows x64 的 MSVC Rust 工具链和 WebView2 验证。开发机需要 C++ 构建工具、Windows SDK、Rust 和 Cargo。实测 Rust / Cargo 1.100.1、Node.js 24.22.3。这些是复现环境版本。
- `ui/` 是桌面资源目录。新克隆需要按[设计器与库资源](../engineering/EDA资源.md)准备 ZiroEDA 的构建产物。先确认 `ui/vendor/`、`src-tauri/resources/` 和 `remote-proto/`、`remote-server/` 和 `vendor/portable-pty/` 完整。首次构建需要获取锁定的依赖，在离线机器上应预先准备缓存。桌面与远端终端使用同一份受版本管理的 PTY 源码，补丁来源和更新步骤位于 `vendor/portable-pty/README.md`。
- 打包安装版另需 Inno Setup 7。首次构建时，`tools/installer-avatars.cjs` 校验并暂存[精选离线包](https://github.com/xydd945/TechWrite/releases/download/v3.7.0/DigWriter-Avatars.dwpack)。离线构建可将环境变量 `DW_INSTALLER_AVATAR_PACK` 指向已下载的文件。发布流程只接受固定 SHA-256 对应的资源，安装和使用时无需下载。Python 和 Pillow 用于[重建品牌图标](../engineering/品牌资产.md)。要测可选的本机 Slang，把 `DIGWRITE_SLANG` 指向可信的程序路径。

```powershell
Get-PSDrive -PSProvider FileSystem
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
node --check ui/js/app.js
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo build --release --locked --manifest-path src-tauri/Cargo.toml
```

产物是 `src-tauri/target/release/dig-writer.exe`。一般业务改动无需重新生成前端依赖。运行桌面程序前请使用单独的测试工作区。正式程序会读取当前用户目录，自动化验证建议走下面的隔离入口。

## 回归与实际交互

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/run-static-regression.ps1 -TimeoutSec 180
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo test --release --locked --manifest-path src-tauri/inno/launcher/Cargo.toml
node docs/example/Atlas/check.cjs
```

前端套件结果在 `.tmp-build/qa/regression-summary.json`。只测单套可用 `node tools/test-pdfview.js`。部分集成场景有明确的工具与用户环境依赖，请单列跳过和忽略项。jsdom 的间接依赖 `whatwg-encoding` 在安装时有弃用提示，测试模块不进入桌面程序。

隔离工具使用独立的用户配置和合成项目。它在构建前检查至少 28 GiB 的卷可用量，启动时预留 22 GiB，运行中跌破 20 GiB 时退出并清理新建配置。阈值用于本仓库的负载测试。旧的无标记目录和用户工程不属于清理范围。多次运行请使用不同标签，避免覆盖同名结果。

```powershell
node tools/workbench/prepare.cjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case smoke -Label local-smoke -Profile local-smoke
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/run.ps1 -Case atlasflow -Label local-atlas -Profile local-atlas
```

保持同一个设备、窗口、缩放、数据集和启动条件。先记录基线，再比较内嵌资源的 Release 构建。使用 `-LiveUi` 排查问题后，再运行一次不带该选项的测试。详细参数、工作区恢复、长时负载、回环会话与资源统计见[桌面验收指南](../../tools/workbench/README.md)。[测量记录](../engineering/工作台升级.md) 同时列出没有改善的指标。

## 更新依赖与资源

更改依赖时检查来源、版本、许可和生成物。编辑器生成脚本还会核对调度补丁作用的上游文件。不要跳过校验强行应用旧补丁。机器上已有锁定依赖时可以在 Cargo 命令中加入 `--offline`，在 npm 命令中加入 `--offline`。

```powershell
npm.cmd ci --prefix tools/editor-bundle --ignore-scripts
npm.cmd run build --prefix tools/editor-bundle
npm.cmd ci --prefix tools/ocr-bundle --ignore-scripts
npm.cmd run build --prefix tools/ocr-bundle
python tools/gen-digwriter-art.py --check
node tools/test-brand.js
```

编辑器、OCR 和文档动图工具的依赖各有独立锁文件。变更后复核 [第三方声明](../../THIRD_PARTY_NOTICES.md)。产品中使用的 WASM、字体和图标应从项目已核定的来源生成，并保留相应许可。

## 维护图文手册

`README.md` 和 `docs/guide/` 是正文源文件。配图由隔离桌面程序在演示工作区采集，目录为 `docs/images/guide/`。改图后应人工检查路径、用户名、网络地址、凭据和文档内容。动图由六张真实桌面界面帧组成，播放停留时间为阅读而设置。各帧的采集顺序见[桌面验收工具](../../tools/workbench/README.md)。

```powershell
node tools/test-handbook.js
node tools/handbook/build.cjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/handbook/check.ps1 -Label reader-01 -Dist
```

第二条命令输出 `dist/DigWriter-Guide.html` 和 `dist/Atlas.zip`。图片、离线流程图、引用文件和许可证均内嵌在 HTML。检查脚本用全新的 Edge 配置，在离线状态检验导航、搜索、放大、下载和窄窗口布局。每轮需要未用过的标签。省略 `-Dist` 时只在临时目录生成手册。

## 发布者验证

正式签名应由获授权的组织在受控构建环境中完成。先按组织政策签署桌面程序与需要签署的运行资源，再封装，最后签署外层向导。证书、私钥和密码不进入仓库。签名会改变文件摘要，签完后重新制作相应的便携包和校验清单。参阅 [Microsoft SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) 和 [Authenticode](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/authenticode)。

`tools/check-publisher.ps1` 只验证现有签名，要求 Windows 信任签名且证书指纹匹配。若发布流程指定 `-PublisherThumbprint`，桌面和安装版都必须通过校验，便携包中的程序也要和本次桌面文件一致。应用标识、文件图标、构建哈希和发布者证书各有用途，不能互相替代。

## 本地打包与回退

```powershell
node tools/test-installer.js
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/build-inno.ps1
node tools/handbook/portable.cjs
node tools/handbook/portable.cjs --verify
```

默认生成 `dist/DigWriter_<版本>_x64-setup.exe`。快速测试可用 `-Fast`。可在 `src-tauri/inno/launcher/target/package/` 找到仅供调试的 `DigWriter-Preview.exe`。它使用模拟进度。正式安装器的文件身份、引擎与静默参数见[安装向导说明](../reports/2026-12-26-安装向导.md)。

两个包都从 Git 索引获取受版本控制的资源名，读入当前工作树的字节。安装版额外含 X Server。构建需要 Git 仓库以及所有受控资源，日志、临时文件和缓存不应进入包内。首次新增远程二进制或运行时文件时应检查其是否被正确跟踪。便携包验证会打开最终 ZIP，逐项核对路径和解压后的内容。测试版安装引擎的构建与隔离检查见[复现方法](../../tools/workbench/README.md)。

本地验收不需要运行 `tools/release.ps1`。完整发布脚本还会更新版本、维护发行附件和推送。应用版本同时涉及 Cargo、Tauri、安装器、前端和更新说明。保留同一次构建的完整哈希清单。回退前保存用户工程、元数据和前一版程序，按[工程记录](../engineering/工作台升级.md)选择需要回退的阶段，在副本上验证之后再切换。

[使用手册](README.md) · [排查问题](troubleshooting.md) · [协议与数据](collaboration.md)
