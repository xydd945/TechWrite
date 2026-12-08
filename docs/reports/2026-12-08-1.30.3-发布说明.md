# TechWriter v1.30.3 发布说明（2026-12-08）· 表格缩放不再被滚动重置

> 2026-12-08。**补丁版本**（基线 v1.30.2）：修复正文表格用 `Ctrl+滚轮` 放大后，一滚动（滚动引起重绘触发 `applyTableZooms`）就恢复 100% 的问题。

## 1 变更

| 项 | 内容 |
| --- | --- |
| 表格缩放保持 | `applyTableZooms` 改为「只加不减」：没有缩放记录时不再移除表格上已有的 `zoom`；只有用户把比例调回 100% 时才由 `setTableZoom` 移除并删除记录 |
| 会话内兜底 | 新增 `tableZoomMemo`：localStorage 写入失败或被清理时，本次会话仍保持表格缩放比例 |
| 复位路径 | 比例调回 100%（继续 Ctrl+滚轮缩到 1.0）仍会移除 `zoom` 与持久化记录，行为不变 |

## 2 验证

- Node 全量回归：**37/37 PASS**（新增 `tools/test-table-zoom.js` 4 条：只缩表格、持久化+兜底、滚动重绘不抹除、复位才删除）
- `cargo check`：**0 warning**（本版未改 Rust）
- 建议真机复验：正文寄存器字段表 Ctrl+滚轮放大到 120%–150% → 上下滚动页面 → 比例保持；再缩回 100% → 恢复默认

## 3 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.30.3_x64-setup.exe | 36609392 B | `EC426051A8F44886D8A995B9D0B679A2520663601CE900D4779FBC66BA8810DE` |
| TechWriter_1.30.3_x64-portable.zip | 42600599 B | `10CBF26C05D566EB12553103F31744C0AAC6F87652FD33921F6E3C9F681BFBD5` |
| tech-writer.exe | 36857344 B | `3F1DE93CB8792BECADEB4B2462ABEFCF3579674B94D5B6759C86AE92E37185AB` |
| SHA256SUMS-v1.30.3.txt | 284 B | `42F819391DF4C4ADAB69B75F8DBB2773BE43013D20FC21313F07B38F1A650F82` |

## 4 发布记录

- **GitHub 已发布（2026-12-08T12:22:14Z）**：tag `v1.30.3` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.30.3>；3 个资产 `gh release view` 回读 size/digest 与本机一致（36,609,392 / 42,600,599 / 284 B），3 条直链跟随后 HTTP 200 且字节数一致。
- **Gitee 已发布**：Release id **1424776**（创建 HTTP 201）；3 个附件上传均 HTTP 201（size 一致），API 回读 HTTP 200；3 条直链 HTTP 200 且 Content-Length 与本机一致。
- **双平台合计 6 条直链全部 200**（安装版 / 便携版 / SHA256SUMS × GitHub / Gitee）。
- **站点数据已回填**：`site/releases.json` + `site/index.html` 内嵌快照 + `site/check-data.js`（CURRENT=1.30.3）更新，`node site/check-data.js` **17/17 通过**。
- 发布提交：`42813a0`（版本号/CHANGELOG/README/发布说明/表格缩放修复/测试）；站点与收口文档随后单独提交（tag 指向 `42813a0`，站点提交不移动 tag）。
- 附：同一发布日补测 Vivado 2024.2 GUI 经 X11 转发可打开（详见 `docs/reports/2026-12-08-X11自动转发实现与验证.md` §6.1）。

## 5 已知限制

- 表格缩放按「文档 + 表序」持久化；同一文档内表格增删后表序变化，历史比例可能落到相邻表格（本次未改键规则）。
- 回归项 `RENDER-SCROLL-2026-12-07` 仍 OPEN（须在 2026-12-14 前补验；本次 12-08 发布未逾期）。
- 其他机器「打开慢/卡在加载检查」仍待 `sf-desk.log` 与卡住阶段截图定位（本版未改变启动与 WebView2 初始化路径）。
