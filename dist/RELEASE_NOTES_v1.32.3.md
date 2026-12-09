# TechWriter v1.32.3 发布说明（2026-12-09）· 划词表格位移 / 拉面板冻结 / 字号下拉 / 面板菜单同源

> 2026-12-09。4 项交互修复。已构建（`tauri build --bundles nsis` exit 0）并在 GitHub / Gitee 双平台发布；体积/SHA256 见 §5，发布记录见 §6。

## 1 修复内容

- **划词/点击不再让表格位移**：删除选择期 `content-visibility` 切换与 `body.doc-selecting`（占位高度↔真实高度互换会让表格在文档流里上下移动；scrollTop 补偿稳不住元素位置）。选择过程零布局切换，离屏降载保留。
- **超大文档拉面板降载**：>12 万字符的文档在 `sf:sash-drag-start` 记 min-height 并挂 `body.sash-freeze`（正文 `content-visibility:hidden`），拖拽只重排空壳；`sf:sash-drag-end` 恢复并一次收尾。
- **字号设置改下拉框**：字体样式（系统/微软雅黑/思源黑体/宋体/等宽）、菜单栏字号、面板标题字号、整体界面字号，全部 `<select>`；映射 `--ui-font-family` / `--ui-menubar-font-size` / `--panel-title-font-size` / `--ui-font-size`。
- **面板菜单勾选同源**：`dock.js` 新增 `panelList()` / `isPanelOpen()` 与 `sf:panels-changed`；`menubar.js` 每次打开「视图 → 面板」从 `document` 找弹层并实时重建（弹层会被搬到 body，修掉勾选快照）。

## 2 验证

- 新增 `tools/test-ui-panel-font.js` 7/7；重写 `tools/test-selection-cv.js` 5/5；Node 全量 **45/45 PASS**。
- 真机（release + WebView2 CDP）：菜单关闭「图谱」后勾选消失、重开后恢复；菜单栏字号 17px 与等宽字体实时生效；`SF.appActions.selectionCv` 已不存在；小文档不触发 sash-freeze（阈值正确）。

## 3 产物（实测）

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.32.3_x64-setup.exe` | 43,659,240 B | `02C1A6F12B1BB93CFA60FEE52246D22545477259A14E26A88FC20586478AD449` |
| `TechWriter_1.32.3_x64-portable.zip` | 51,724,872 B | `36A99725B77E7BB46122F807E1ACEA82AE589A312846773AD3A3DC971DC3BA0C` |
| `SHA256SUMS-v1.32.3.txt` | 284 B | `SHA256SUMS-v1.32.3.txt` |

## 4 已知限制

- 选择期不再强制可见，极端长选区的选区高亮时机可能不如旧实现精确；查找/复制/标注不受影响。
- 冻结阈值 12 万字符，小文档仍实时重排。

## 5 发布记录

GitHub / Gitee 双平台发布；资产与直链校验见 release 页。
