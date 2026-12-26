[DigWriter](../README.md) / [开发指南](../docs/guide/development.md) / 工具

# 构建、测试和桌面验收

从仓库根目录运行。工作台运行时使用 `ui/` 和 `src-tauri/` 内的资源。这里的测试包只用于开发。

## 从干净环境开始

本轮在 Windows x64、Node.js 24 和 jsdom 26.1.0 下验证。安装本目录的锁定依赖后，单个脚本和全量回归使用同一版本。已有 `.tools/node_modules` 和环境中的模块路径仍可作后备。安装时可能看到 jsdom 间接依赖 `whatwg-encoding` 的弃用提示，该包不随桌面程序分发。

```powershell
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
node tools/test-outline-number.js
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/run-static-regression.ps1 -TimeoutSec 180
```

未安装网络依赖时请先准备 npm 缓存，再使用 `--offline`。只跑一组可在最后一条命令末尾追加 `-Only test-long-outline.js`。不匹配的文件名返回 2，套件失败或超时返回 1。日志在 `.tmp-build/qa/regression/`，UTF-8 汇总在 `.tmp-build/qa/regression-summary.json`。部分历史对照需要 Git 对象，缺失时请检查单独日志里的跳过项。

## 根据变更选择检查

|变更|重点脚本|进一步验证|
|---|---|---|
|图标、窗口、安装器|`test-brand.js`、`test-installer.js`|安装向导 Rust 测试、PE 资源和预览|
|面板、恢复、主题|`test-dock-dom.js`、`test-dock-presets.js`、`test-session-store.js`、`test-vscode-themes.js`|实际应用中拖拽、浮动、重新打开，检查主题对比度|
|Markdown 与图表|`test-markdown-ext.js`、`test-preview-index.js`、`test-figure-list.js`、`test-figure-panel.js`、`test-long-outline.js`|带编号、引用和折叠层级的长文档及最后一项跳转|
|PDF 与检索|`test-pdfview.js`、`test-pdf-workers.js`、`test-pdf-labels.js`、`test-workspace-index.js`|真实 WebView2 缩放、跨页标签、OCR 与改名|
|寄存器、图谱与 HDL|`test-register-space.js`、`test-graph-explorer.js`、`test-hdl-elaboration.js`、`test-hdl-wave.js`|[Atlas 工程](../docs/example/Atlas/)、大型合成设计、逐拍读数|
|保存、Git、会话与终端|`test-workspace-guards.js`、`test-git-scope.js`、`test-remote.js`、`test-terminal-layout.js`|本机冲突、回环 SSH、长输出和断线|
|AI|`test-assistant-context.js`、`test-assistant-lifecycle.js`、`test-agent-citations.js`|只连接隔离的本机测试服务，验证预览、取消和重试|

全量入口自动发现 `tools/test-*.js`。上表只列常见入口。带界面的验收与性能基线请按 [Windows 工作台验收](workbench/README.md) 执行。工具会单独检查磁盘空间并清理本轮配置。

## 生成与分发

|脚本|用途|
|---|---|
|[gen-digwriter-art.py](gen-digwriter-art.py)|由同一组参数生成 SVG、PNG 和多尺寸 ICO。用 `--check` 只读检查。[品牌规范](../docs/engineering/品牌资产.md)|
|[build-vscode-themes.js](build-vscode-themes.js)|从本地色板生成主题并验证按钮文字对比度|
|[editor-bundle](editor-bundle/)、[ocr-bundle](ocr-bundle/)|各自保留依赖锁。先在相应目录执行 `npm.cmd ci --ignore-scripts`，再按项目脚本生成编辑器或 OCR 资源|
|[build-inno.ps1](build-inno.ps1)|使用 Inno Setup 7 编译静默引擎，Cargo 嵌入三卡片向导，默认生成到 `dist/`。快速测试可用 `-Fast`|
|[check-installer.ps1](check-installer.ps1)|检查安装器的内部名称和版本，排除预览包、旧向导及单独引擎|
|[release.ps1](release.ps1)|完整发布流程包含版本写入、推送和发行资产维护。仅本地编译或验证时按[开发指南](../docs/guide/development.md)单独构建|

向导细节见[安装记录](../docs/reports/2026-12-26-安装向导.md)。`legacy/` 中的历史许可证工具不参与当前运行及发布。

## 打包手册和便携版

- `node tools/test-handbook.js` 校验文档、插图摘要、可下载的 Atlas、离线许可和发布更新范围。测试在全量回归中自动发现。
- `node tools/handbook/build.cjs` 将手册与教学工程写到 `dist/`。阅读文件中不加载外部脚本。用 `--check` 只生成内存副本。
- `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/handbook/check.ps1 -Label reader-01 -Dist` 验证实际文件。需要 Edge 和支持全局 WebSocket 的 Node。去掉 `-Dist` 可在临时目录检查当前源文件。
- `node tools/handbook/portable.cjs` 需要当前仓库的 Git 索引、本地资源和匹配版本的 Release 桌面程序。打包后比较所有文件的 SHA-256。单独验证已生成的包时用 `--verify`。
- `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/workbench/installer-smoke.ps1` 验证测试引擎和释放后的文件。不会运行正式安装版。详细条件见[验收流程](workbench/README.md)。
