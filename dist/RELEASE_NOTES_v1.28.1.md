# TechWriter v1.28.1

修复 1.28.0 停靠布局下渲染视图无法滚动/无法跳转的回归；基线 v1.28.0。

**升级提示**：1.28.0 存在停靠态渲染视图无法滚动/无法跳转的回归，建议升级到 1.28.1。本次为条件性验收：真机交互矩阵因构建环境限制（Windows 沙箱禁命名管道，WebView2 无法创建）未执行；未验项见发布说明「已知限制」A–E，回归项 RENDER-SCROLL-2026-12-07 保持 OPEN，1.29 首周补验后由 pm 书面转正。

## 主要变更

- **停靠态渲染视图滚动（H1）**：1.28.0 停靠重构删除了编辑区面板的 `overflow:auto`（外层 `.dock-pane-body{overflow:hidden}` 裁剪正文），渲染视图正文被裁、滚轮无目标。修复：`body.dock-mode .dock-pane-body>#workspace{overflow:auto;overscroll-behavior:contain}` + `#wysiwyg-pane{min-height:100%}` + 滚动条外观；`#sticky-head` 停靠态 `top:0`。
- **滚动根抽象（H2）**：新增 `scrollRoot/scrollTop/scrollMax/scrollToY/scrollOriginY/bindScrollRoot`，替换 11 处写死 `window` 的滚动/锚点/粘性/进度/历史/标签记忆；停靠启停重绑监听；`scrollToElement()` 改 `scrollOriginY()+rect.top-jumpOffset()` 修「跳转跳过头」；outline.js 改用 `SF.scroll`；`applyViewChrome` 改 classList。
- **视图入口（3A 回滚 / 3B 保留）**：删除「tools 组固定激活 control」补丁；dock 工具条保留常驻「渲染/源码/并排」分段入口（`appActions.setView`）。
- **验证**：Node 全量 30/30、`test-dock-dom` 28/28、`render-view-verify-fix` PASS、`render-view-diagnose-dom` 停靠/wysiwyg 滚动容器 `#workspace:auto`、`render-view-diagnose-app` A1–A4 PASS / 0 未捕获异常。
- **未验（条件性验收）**：真机交互 V-02/V-03/V-04/V-06/V-07/V-13/V-14/V-15；matrix B6/V-09/V-10/V-11/E3（断言已实现未执行）；性能 P-01…P-05；五套 GUI 门禁。回归 RENDER-SCROLL-2026-12-07 保持 OPEN。

## 产物

- `TechWriter_1.28.1_x64-setup.exe` - 28,335,540 B（27.02 MiB）
- `TechWriter_1.28.1_x64-portable.zip` - 31,043,788 B（29.61 MiB，含 `tech-writer.exe` 36,755,456 B）
- `SHA256SUMS-v1.28.1.txt` - 校验值文件（281 B）

SHA256：

```
8277261B9D048C867ABF2B5552C358ED3242AAAE9C2B76C206709A36B66076BF  TechWriter_1.28.1_x64-setup.exe
0A6951110965DC914E0E6B715964C2E70A28254D2439354DC1392B2E3E830A6B  TechWriter_1.28.1_x64-portable.zip
403455DD9BF5E12241EAE59F8D7586091C1751438D43B006A027260BB7C48135  tech-writer.exe
```

体积与 SHA256 均为本机构建后 `Get-Item` / `Get-FileHash` 实测；便携版 zip 共 933 个条目，顶层 `tech-writer.exe` / `README.md` / `ai-tools` / `billion-context` / `techwriter-server`，打包的是 `tauri build` 打完 NSIS 后写入 bundle type 信息的 exe。完整说明见 `docs/reports/2026-12-07-1.28.1-发布说明.md` 与 `CHANGELOG.md`。
