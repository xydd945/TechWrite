# TechWriter v1.31.0 发布说明（2026-12-08）· VS Code 式面板交互 + 寄存器视图 + 大文档性能

> 2026-12-08。功能版本：8 项 UI 改造（标题栏/面板阴影/寄存器折叠/去缩放按钮/地址空间映射/计算器铺满/终端重排/面板缩放行为），
> 外加 X11 GLX 修复（Vivado 可打开）与 SpaceFibre 大文档拖拽性能优化。团队执行：terminal-agent、chrome-agent、registers-agent、perf-agent，captain 集成。

## 1 变更

| # | 要求 | 实现 |
| --- | --- | --- |
| 1 | 取消中间的标题栏，已保存放到 app 标题栏 | 隐藏编辑区 dock 组 30px 标签条（VS Code `showTabs:none`），只对「组内仅 editor 且非浮动态」生效；文档标签仍在 app 标题栏 `#tabs`，`#save-status` 在标题栏显示 已保存/未保存；其他面板标签条保留。编辑区原本无关闭/浮动入口，行为无洞 |
| 2 | 面板边框阴影便于区分 | 新增 4 个主题感知阴影 token（停靠/浮窗/弹窗/终端），暗色主题单独覆盖；sash 拖拽中禁用 transition/animation |
| 3 | 寄存器表格可折叠（默认折叠） | 文档内 `.regmap-register` 头部注入折叠按钮（aria-expanded），默认折叠字段表与位域图，保留名称/地址/标签+摘要；按「文档 path + 寄存器 key」持久化，打印强制展开 |
| 4 | 寄存器面板不要缩放按钮 | 删除 −/100%/+ 注入与相关调用；设置滑块保留，Ctrl+滚轮缩放保留（新增 `SF.fontSize.setReg/bumpReg`） |
| 5 | 寄存器面板地址空间映射视图（点击跳转） | 列表/映射切换；按基地址排序的地址块（组/表、起止地址、数量、gap 与 0x 刻度、重叠警示、tooltip、地址未知区）；点击/Enter 跳转文档对应寄存器并 flash；视图持久化、空状态、键盘可达 |
| 6 | 计算器铺满整个面板 | 停靠面板与侧栏计算器视图内 `#calc-modal` 100% 填充；`.calc-body`→`.fpga-pane`→`.win-calc` flex 链路，显示区吃剩余高度，进制/位网格/键盘固定底部；极小面板内容区滚动 |
| 7 | 终端 VS Code 式重排/贴底 | 按实际字号/行高测字宽（缩放后列数正确）、按容器 padding 算行列、resize 后实例高度对齐 `rows×cellHeight`、隐藏标签跳过、容器 ResizeObserver；贴底时最后一行贴底，上翻保持视口 |
| 8 | 所有面板缩放参考 VS Code | sash/窗口拉伸期间只置脏不测量（app.js 拖拽降载 + 120ms 空闲收尾）；Ctrl+滚轮区域路由（编辑区/终端/寄存器/正文表格；其他面板不缩放） |
| 附 | X11 打不开 Vivado | VcXsrv 默认开 GLX（实测 Vivado 2024.2 窗口出现），GLX 失败自动回退 `-nowgl`；新增 2 条单测 |
| 附 | SpaceFibre 大文档拉伸卡顿 | `content-visibility` + `contain-intrinsic-size` 离屏跳过；图片 `decoding=async/loading=lazy`；拖拽期间降载并结束一次性收尾 |

## 2 验证

- Node 全量回归：**41/41 PASS**（新增 `test-registers-view` 28 条、`test-render-perf` 36 条、`test-resize-perf` 17 条；`test-terminal-layout` 19 条、`test-calc` 8 条）
- `cargo check`：**0 warning**；`cargo test xserver::`：**2 passed**（默认参数开 GLX / 回退加 -nowgl）
- 性能测量（jsdom，仅属性/规则在位，不代表真机帧率）：120 图后处理 61–81ms；真实 SpaceFibre 文档 99 图渲染 1.3–1.8s
- 真机未验（需用户复验）：sash 手感与帧率、阴影层次、滚动条/大纲/sticky 在拖拽期间保持旧状态、地址映射点击落点、折叠块打印、content-visibility 首跳偏移、导出 PDF 中 lazy 图是否齐全

## 3 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.31.0_x64-setup.exe | 36607136 B | `FA569D743FB265C226C34E45A49AE33A19B7C4AC21768A50473A6550D3980946` |
| TechWriter_1.31.0_x64-portable.zip | 42618814 B | `0945E030EE6A836A48B232D8818E6F439EC8E765949BC005A6A5D6512764B077` |
| tech-writer.exe | 36874240 B | `72745474F4780687A9FA3973A8ABD9B7204CE8029CEC2097B9CADD476728F46A` |
| SHA256SUMS-v1.31.0.txt | 284 B | `A96876E8D0E9CAF221BE421F6ECA748BB55A0671A70299DC34AACF91DF301C27` |

## 4 发布记录

- **GitHub 已发布（2026-12-08T15:17:26Z）**：tag `v1.31.0` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.31.0>；3 个资产 `gh release view` 回读 size/digest 与本机一致（36,607,136 / 42,618,814 / 284 B），3 条直链跟随后 HTTP 200 且字节数一致。
- **Gitee 已发布**：Release id **1425578**（创建 HTTP 201）；3 个附件上传均 HTTP 201（size 一致），API 回读 HTTP 200；3 条直链 HTTP 200 且 Content-Length 与本机一致。
- **双平台合计 6 条直链全部 200**（安装版 / 便携版 / SHA256SUMS × GitHub / Gitee）。
- **站点数据已回填**：`site/releases.json` + `site/index.html` 内嵌快照 + `site/check-data.js`（CURRENT=1.31.0，日期口径 2026-12-08）更新，`node site/check-data.js` **17/17 通过**。
- 发布提交：`6cd0f8b`（8 项 UI/寄存器/计算器/终端/性能 + X11 GLX + 版本号/CHANGELOG/README/发布说明）；站点与日期口径修正随后单独提交（tag 指向 `6cd0f8b`，站点提交不移动 tag）。

## 5 已知限制

- 编辑区标题条隐藏依赖 dockview `group.header.hidden`；浮动态/混排/多面板组自动恢复标签条。
- 地址映射地址未知口径：组 base 与所有表 base 都解析不到才进 unknown（offset 视为相对偏移）。
- `content-visibility` 首次进入占位高度与实际渲染可能有小幅滚动锚定；打印已强制 visible；导出件复用渲染管线，图片带 `loading=lazy`，PDF 导出如遇缺图需后续给导出路径去 lazy。
- 回归项 `RENDER-SCROLL-2026-12-07` 仍 OPEN（须在 2026-12-14 前补验；本次 12-09 发布未逾期）。
- 其他机器「打开慢/卡在加载检查」仍待 `sf-desk.log` 与卡住阶段截图定位。
