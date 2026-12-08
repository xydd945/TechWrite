# TechWriter v1.30.2 发布说明（2026-12-08）· 寄存器内容字体独立 / 终端滚动条补强

> 2026-12-08。**补丁版本**（基线 v1.30.1）：寄存器内容（列表/表格/位域图文字）改跟「寄存器字号」，
> 面板字号不再影响它；终端 resize 后额外 refresh 可视区，进一步保证滚动条与显示一致。

## 1 变更

| 项 | 内容 |
| --- | --- |
| 寄存器内容字体独立 | 新增 `--reg-scale`（= 寄存器字号 / 12），寄存器面板内 10 处固定 px 字号（组名、元信息、表格名、操作按钮、提示等）从 `--panel-scale` 切换为 `--reg-scale`；位域图文字仍由 `--reg-font-size` 控制。面板字号提示写明「寄存器内容除外」 |
| 终端滚动条补强 | `fitEntry` 在 resize 后按原位置同步 viewport（贴底保持贴底，否则回原行），并 `refresh` 可视区让 xterm 按新行列数重算滚动条轨道与滑块 |
| 设置提示 | 「面板字号作用于所有面板文字（编辑区、渲染视图、终端与寄存器内容除外；寄存器内容跟随寄存器字号）」 |

## 2 验证

- Node 全量回归：**36/36 PASS**（`test-settings-panel` 增 `--reg-scale` 与寄存器内容断言；`test-terminal-layout` 校验 resize 后同步 + refresh）
- `cargo check`：**0 warning**（本版未改 Rust）
- 建议真机复验：面板字号 11→18（寄存器面板文字不变，寄存器字号 10→18 时寄存器内容变化）；终端拖拽高度 / Ctrl+滚轮缩放后滚动条与内容位置一致

## 3 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.30.2_x64-setup.exe | 36610270 B | `1E656546DF4F1ECAFD6E56F7527F82069A196EFE83DEDC75DF0751D4CD6D12D9` |
| TechWriter_1.30.2_x64-portable.zip | 42599553 B | `18C8F8910D32FD39FD18C9A5433FB07EDD7EFFBFA8B4C2C54BF66799D400493E` |
| tech-writer.exe | 36856832 B | `6B52ECDB5FAD927F8123A39423971D2ECD8A9330E88DE7E0D270EBBCAAAC9DF7` |
| SHA256SUMS-v1.30.2.txt | 284 B | `0C3E1C1B3D0FBEE6684D5A37431EE28746143F689F625561776DD545C98A8FFE` |

## 4 发布记录

- **GitHub 已发布（2026-12-08T11:22:26Z）**：tag `v1.30.2` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.30.2>；3 个资产 `gh release view` 回读 size/digest 与本机一致（36,610,270 / 42,599,553 / 284 B），3 条直链跟随后 HTTP 200 且字节数一致。
- **Gitee 已发布**：Release id **1424513**（创建 HTTP 201）；3 个附件上传均 HTTP 201（size 一致），API 回读 HTTP 200；3 条直链 HTTP 200 且 Content-Length 与本机一致。
- **双平台合计 6 条直链全部 200**（安装版 / 便携版 / SHA256SUMS × GitHub / Gitee）。
- **站点数据已回填**：`site/releases.json` + `site/index.html` 内嵌快照 + `site/check-data.js`（CURRENT=1.30.2）更新，`node site/check-data.js` **17/17 通过**。
- 发布提交：`434e05e`（版本号/CHANGELOG/README/发布说明/UI 修复/测试）；站点与收口文档随后单独提交（tag 指向 `434e05e`，站点提交不移动 tag）。

## 5 已知限制

- 面板字号作用于面板文字，寄存器内容单独跟「寄存器字号」；编辑区、渲染视图、终端各自保持独立字号。
- 终端滚动条修复为 resize 同步 + 可视区重绘；若仍出现位置与显示不一致，请提供截图并注明本地/远程终端、停靠/浮动/独立窗口。
- 回归项 `RENDER-SCROLL-2026-12-07` 仍 OPEN（须在 2026-12-14 前补验；本次 12-08 发布未逾期）。
- 其他机器「打开慢/卡在加载检查」仍待 `sf-desk.log` 与卡住阶段截图定位（本版未改变启动与 WebView2 初始化路径）。
