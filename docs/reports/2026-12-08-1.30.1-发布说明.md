# TechWriter v1.30.1 发布说明（2026-12-08）· 面板字号全覆盖 / 终端滚动条同步

> 2026-12-08。**补丁版本**（基线 v1.30.0）：面板字号设置覆盖所有面板文字（编辑区、渲染视图、终端除外）；
> 修复终端滚动条位置与显示不一致。体积与 SHA256 为构建后 `Get-Item` / `Get-FileHash` 实测回填。

## 1 变更

| 项 | 内容 |
| --- | --- |
| 面板字号全覆盖 | 新增 `--panel-scale`（= 面板字号 / 13）。文件、大纲、图表、标注、术语、寄存器、附录、参考、远程、AI、计算器、图谱、Git 面板内 115 处固定 px 字号改为 `calc(px * var(--panel-scale, 1))`；面板根字号继续由 `--panel-font-size` 控制。编辑区、渲染视图、终端不参与缩放 |
| 终端滚动条同步 | resize（拖拽面板 / Ctrl+滚轮字号缩放）后按原位置重新同步 viewport：贴底保持贴底，否则回到原行；标签从 `display:none` 切到可见时补一次重排；保留停靠视图单层滚动 |
| 设置提示 | 明确「面板字号作用于所有面板文字（编辑区、渲染视图与终端除外）」 |

## 2 验证

- Node 全量回归：**36/36 PASS**（新增 `tools/test-terminal-layout.js` 5 条：resize 后滚动同步、切标签重排、停靠单层滚动、overscroll 隔离、终端字号范围；`test-settings-panel` 增面板字号范围断言）
- `cargo check`：**0 warning**（本版未改 Rust）
- 建议真机复验：面板字号 11→18（文件/大纲/术语/参考等文字同步变化，编辑区/渲染/终端不变）；终端拖拽面板高度与 Ctrl+滚轮缩放后滚动条位置跟随内容

## 3 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.30.1_x64-setup.exe | 36614351 B | `151B262C07BA1ED706D41FAA5DFD9A277937BAC3CDADC41A304CEECBE72A7CF7` |
| TechWriter_1.30.1_x64-portable.zip | 42599416 B | `ED364E07D2B7C00E91558009D00DEFB55B7EC31B7804FB20559F9B5D42889D00` |
| tech-writer.exe | 36856832 B | `2EC6F6A6BF394683D9DADA1CA55CBC465F0679CB225A6F2621FD02F8879FB38B` |
| SHA256SUMS-v1.30.1.txt | 284 B | `DCB93315B228BA3C2A869B7617F856D270BC6A41D3DFD38ADA69C2744B5121D0` |

## 4 发布记录

- **GitHub 已发布（2026-12-08T11:07:16Z）**：tag `v1.30.1` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.30.1>；3 个资产 `gh release view` 回读 size/digest 与本机一致（36,614,351 / 42,599,416 / 284 B），3 条直链跟随后 HTTP 200 且字节数一致。
- **Gitee 已发布**：Release id **1424458**（创建 HTTP 201）；3 个附件上传均 HTTP 201（size 一致），API 回读 HTTP 200；3 条直链 HTTP 200 且 Content-Length 与本机一致。
- **双平台合计 6 条直链全部 200**（安装版 / 便携版 / SHA256SUMS × GitHub / Gitee）。
- **站点数据已回填**：`site/releases.json` + `site/index.html` 内嵌快照 + `site/check-data.js`（CURRENT=1.30.1）更新，`node site/check-data.js` **17/17 通过**。
- 发布提交：`7ae36ef`（版本号/CHANGELOG/README/发布说明/UI 修复/测试）；站点与收口文档随后单独提交（tag 指向 `7ae36ef`，站点提交不移动 tag）。

## 5 已知限制

- 面板字号只作用于面板文字；编辑区、渲染视图与终端各自保持独立字号设置。
- 终端滚动条修复覆盖「resize 后不同步」与「切标签后尺寸过期」两条路径；若仍出现位置与显示不一致，请提供截图并注明本地/远程终端、停靠/浮动/独立窗口。
- 回归项 `RENDER-SCROLL-2026-12-07` 仍 OPEN（须在 2026-12-14 前补验；本次 12-08 发布未逾期）。
- 其他机器「打开慢/卡在加载检查」仍待 `sf-desk.log` 与卡住阶段截图定位（本版未改变启动与 WebView2 初始化路径）。
