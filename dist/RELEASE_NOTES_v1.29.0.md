# TechWriter v1.29.0

六项 UI 打磨：图谱连线图例可读性、浮动框圆角与框间间距、控制面板 6→5 段、帮助信息补全与显示、浮动框关闭防误触、取消顶层 `#appbar` 与单行 titlebar（文件信息进原生标题栏）；基线 v1.28.1。

**验收口径**：qa 静态门禁全绿（verdict = pass（条件性））；真机视觉/交互项 F2.5/F2.6/F2.7/F2.9 与 QF-5 `gui-dock-gates` 真机首跑基线、五套 GUI 门禁因沙箱无 WebView2 未验；回归项 `RENDER-SCROLL-2026-12-07` 仍 OPEN，须在 1.29.0 发布后 **7 日内**完成补验，逾期 **1.30 不得发版**且该回归不得关闭。详见发布说明 §4。

## 主要变更

- **图谱图例**：12px、`--ink-2/--ink-3` 三主题补齐、背景改 `var(--paper-2)` + `@supports` 兜底；WCAG 文字对比 6.69 / 6.75 / 7.06:1。
- **浮动框**：8px 圆角（标题栏显式上圆角）+ 双层阴影 + `FLOAT_INSET=8` 四边内缩与重叠 +12px 重试（不改持久化结构）。
- **控制面板**：6→5 段（工作区/视图/外观/布局与工具/设置与帮助），背景图 `<details>` 默认收起，原 11 个功能 id 全保留。
- **帮助**：10 段 / 29 个 `kbd` / ≥22 快捷键 / 7 项目录；更新日志折叠默认收起；补齐停靠与终端快捷键。
- **关闭防误触**：浮动态标签 X 隐藏；标题栏 hover/focus 18×18 关闭按钮；toast 提示从「面板 ▾」重开；右键「关闭此浮动组」兜底（undo 记 1.29 观察项）。
- **取消顶层**：删除 `#appbar`，顶部 92→40px 单行 titlebar，文件信息进原生窗口标题（`<标题> — TechWriter`、未保存 `*` 前缀、远程 `远程：…`、>120 字符截断）；新增窗口标题写权限 `core:window:allow-set-title`（仅 1 条 capability）。

## 验证（版本收口字节上复跑）

- Node 全量 **32/32**；`test-ui-chrome` **27/27**（连跑 2 次 exit 0）；`test-ui-polish` **40/0/4skip**；`test-dock-dom` **28/28**；`test-settings-panel` 6/6；`test-markdown-ext` 38/38；`render-view-verify-fix` PASS；`render-view-diagnose-dom` 停靠/wysiwyg `#workspace:auto`；`render-view-diagnose-app` A1–A4 / 0 未捕获异常。

## 产物

- `TechWriter_1.29.0_x64-setup.exe` - 28,337,230 B（27.02 MiB）
- `TechWriter_1.29.0_x64-portable.zip` - 31,047,185 B（29.61 MiB，含 `tech-writer.exe` 36,759,552 B）
- `SHA256SUMS-v1.29.0.txt` - 校验值文件（281 B）

SHA256：

```
0D531DD02A879FED042D3164D268467F4B23C9826D9FB535C9865CAA715BB03C  TechWriter_1.29.0_x64-setup.exe
F4A6BE0D75FEEB29748096493C36FD2054DEEE6784E25CDF0FD7F60C61D120A3  TechWriter_1.29.0_x64-portable.zip
25739AAFB33907C64742328740584BEF5C2047E8F9E9A7B2AD83C59B2E63CB08  tech-writer.exe
```

体积与 SHA256 均为本机构建后 `Get-Item` / `Get-FileHash` 实测；便携版 zip 共 933 个条目，顶层 `tech-writer.exe` / `README.md` / `ai-tools` / `billion-context` / `techwriter-server`，打包的是 `tauri build` 打完 NSIS 后写入 bundle type 信息的 exe。完整说明见 `docs/reports/2026-12-07-1.29.0-发布说明.md` 与 `CHANGELOG.md`。
