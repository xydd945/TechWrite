# TechWriter v1.30.4 发布说明（2026-12-08）· 打开 .cir 不再注入默认电路

> 2026-12-08。**补丁版本**（基线 v1.30.3）：彻底移除 .cir 打开/新建时被强制注入的默认电路；空文件就是空白画布，用户画的电路能正常自动保存。

## 1 变更

| 项 | 内容 |
| --- | --- |
| 打开先清空 | `circuitlab.importText` 先 `sim.clearCircuit()` 清掉 CircuitJS 自带示例电路与上一张电路，再导入文件内容；非空 .cir 是整张替换，不再叠加/残留默认电路 |
| 空文件空白 | 空 .cir（或只有空白的文件）打开后保持空白画布，不再显示 CircuitJS 内置默认电路 |
| 新建为空 | 文件树「新建 → 电路」模板由 `$ 1 5.0E-6 …` 电压源改为空文件；`openNew()` 也不再导入默认网表 |
| 空文件可保存 | 自动保存前置条件由「`savedText` 非空」改为 `baselineReady`；空 .cir 里首次作画也能在 2 秒内写回 |

## 2 验证

- Node 全量回归：**38/38 PASS**（新增 `tools/test-circuit-clean.js` 6 条：无默认网表残留、新建为空、先清空再导入、空文件基线、自动保存前置、openNew 空白）
- `cargo check`：**0 warning**（本版未改 Rust）
- 建议真机复验：打开一个空 .cir → 画布应为空白；打开已有 .cir → 只显示文件里的电路；在空 .cir 里画一个元件 → 等 2 秒关闭再打开，内容仍在

## 3 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.30.4_x64-setup.exe | 36617420 B | `83ACC95C940A4968F32BEBBB2D5FDC7A8137F1DD8B4D866361932A067B5FB2CF` |
| TechWriter_1.30.4_x64-portable.zip | 42600704 B | `8F6CB006B29CFC279AF1D39741FC3D8F63C7C05B8734AFC10B0232DD35A32030` |
| tech-writer.exe | 36857856 B | `A8FA8B8D07DFC2F9CB1FA3A86FBAF23FA3C2997FE6137DFE202D82B44413A490` |
| SHA256SUMS-v1.30.4.txt | 284 B | `423A9270964E8045BE00C144487448F0F44F6886389A494EF6383CF838EC6020` |

## 4 发布记录

- **GitHub 已发布（2026-12-08T13:52:05Z）**：tag `v1.30.4` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.30.4>；3 个资产 `gh release view` 回读 size/digest 与本机一致（36,617,420 / 42,600,704 / 284 B），3 条直链跟随后 HTTP 200 且字节数一致。
- **Gitee 已发布**：Release id **1425203**（创建 HTTP 201）；3 个附件上传均 HTTP 201（size 一致），API 回读 HTTP 200；3 条直链 HTTP 200 且 Content-Length 与本机一致。
- **双平台合计 6 条直链全部 200**（安装版 / 便携版 / SHA256SUMS × GitHub / Gitee）。
- **站点数据已回填**：`site/releases.json` + `site/index.html` 内嵌快照 + `site/check-data.js`（CURRENT=1.30.4）更新，`node site/check-data.js` **17/17 通过**。
- 发布提交：`6921aa5`（版本号/CHANGELOG/README/发布说明/电路打开修复/测试）；站点与收口文档随后单独提交（tag 指向 `6921aa5`，站点提交不移动 tag）。

## 5 已知限制

- 历史被注入默认电路覆盖的 .cir 无法自动还原；首次写回前生成的 `<file>.cir.bak` 仍保留旧内容，可手动找回。
- 回归项 `RENDER-SCROLL-2026-12-07` 仍 OPEN（须在 2026-12-14 前补验；本次 12-08 发布未逾期）。
- 其他机器「打开慢/卡在加载检查」仍待 `sf-desk.log` 与卡住阶段截图定位（本版未改变启动与 WebView2 初始化路径）。
