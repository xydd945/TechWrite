# tools — 开发辅助脚本

本目录存放本地开发与回归用的脚本，不参与应用运行时分发。

## 构建与发布脚本

| 脚本 | 用途 |
| --- | --- |
| `build-inno.ps1` | ISCC 编译 Inno Setup 7 引擎，Cargo 将其与三卡片界面打包成 `dist/DigWriter_<版本>_x64-setup.exe`。用 `-Fast` 生成快速测试包，或用 `-OutputDir` 指定输出目录。`src-tauri/inno/launcher/target/package/` 下的 `DigWriter-Preview.exe` 可预览桌面悬浮效果，`preview.html` 可预览浏览器内动效。两者都不含安装引擎。 |
| `check-installer.ps1` | 校验 Windows 文件版本和安装器内部名称。默认构建、发布续跑与复用安装包时均检查，防止将预览程序、独立引擎或旧版向导当作安装包。 |
| `gen-digwriter-art.py` | 生成桌面端与下载页 SVG、PNG 和 15 档 ICO。用 `--check` 只读校验。修改后重建主程序及安装包，详见[品牌资产](../docs/engineering/品牌资产.md)。 |

向导维护、静默部署和回归步骤见[安装向导变更与验证记录](../docs/reports/2026-12-26-安装向导.md)。

## 测试脚本

| 脚本 | 覆盖内容 | 用例数 |
| --- | --- | --- |
| `test-installer.js` | 三卡片切换、进度、错误回退、减少动态效果、预览隔离与窗口裁剪消息 | 3 组 |
| `test-markdown-ext.js` | 渲染扩展与 DOM→Markdown 往返：脚注、提示块、高亮、上下标、任务列表、定义列表、标题编号、锚点与折叠包裹剥离 | 38 |
| `test-collab-merge.js` | 协作标注合并：并集、删除优先、`updatedAt` 冲突、写前合并 | 5 |
| `test-circuit-examples.js` | 电路示例清单、文件存在性、元素类分块齐全性 | 12 |
| `test-undo-policy.js` | Ctrl+Z 归属策略：应用撤销与原生的分工、空记录清理、跨文档旧记录（无需 jsdom） | 9 |
| `test-heading-number.js` | 标题编号：层级路径、跳过 H1、空标题不占号、中文/罗马/附录（无需 jsdom） | 10 |
| `test-edge-kind.js` | 图谱连线分类：结构 / 同文档跨级 / 跨文档、层级跨度（无需 jsdom） | 7 |
| `test-mermaid-fit.js` | Mermaid 随渲染窗放大：2 倍上限、视口高度约束、缺尺寸回退（无需 jsdom） | 7 |
| `test-calc.js` | 内置DigCalulator：整数/浮点/定点三模式切换、IEEE-754 编解码、Q8.8 双向换算、定点位网格整数/小数分组、转换误差、拖动（jsdom） | 7 |
| `test-outline-number.js` | 大纲自动编号：章节层级、跳过 H1、附录、源码手动编号剥离、装饰箭头剥离、导出回退（jsdom） | 7 |
| `test-settings-panel.js` | 设置面板结构：分区归属、用户与 Git 控件位置、ID 唯一、静态引用与保存/打开接线（jsdom） | 6 |
| `test-preview-collapse.js` | 渲染视图标题层级折叠：嵌套 section、单节切换、全部折叠/展开、重渲染恢复（jsdom） | 6 |
| `test-viewer-persist.js` | PDF 标签查看器保活：层复用、iframe 不重建、一次性内容清理、关闭释放与接线（jsdom） | 7 |
| `test-float-fixed.js` | 浮点 IEEE-754 编码/解码/特殊值 + 定点 Qm.n 换算、舍入、饱和/回绕、转换误差（无需 jsdom） | 9 |
| `test-fpga-calc.js` | FPGA 进制/位运算引擎：位宽截断、补码、移位、Verilog 字面量、错误处理（无需 jsdom） | 9 |
| `test-csv-table.js` | 表格 ⇄ CSV/TSV（RFC 4180）：CRLF 行尾、逗号/引号/换行转义、往返、TSV 判定、列数/引号校验文案、`\|` 与 `<br>` 处理、右键菜单接线（jsdom） | 13 |
| `test-figure-list.js` | 图表清单（图目录/表目录）：条目模板逐字符、空分组省略、真实文档 103 figure（99 图 + 4 无题注表）口径、面板动作区 disabled/title、源码视图禁用、样式作用域（jsdom） | 13 |
| `test-regmap-range.js` | 寄存器地址越界（超出组 `size`）：真实文档零误报、整段/跨界/单值 size/无 size、并存顺序、多条收尾、纯函数契约、与 D3 前版本逐字节零回归（jsdom） | 12 |

运行前提：Node 18+ 与 `jsdom`（装在工作区外，避免提交依赖）：

```powershell
npm i jsdom@24 --cache "$env:TEMP\npm-cache"
$env:NODE_PATH = "$env:TEMP\tw-verify\node_modules"
node tools\test-markdown-ext.js
node tools\test-collab-merge.js
node tools\test-circuit-examples.js
node tools\test-undo-policy.js
node tools\test-heading-number.js
node tools\test-edge-kind.js
node tools\test-mermaid-fit.js
node tools\test-calc.js
node tools\test-outline-number.js
node tools\test-settings-panel.js
node tools\test-preview-collapse.js
node tools\test-viewer-persist.js
node tools\test-fpga-calc.js
node tools\test-csv-table.js
node tools\test-figure-list.js
node tools\test-regmap-range.js
```

v1.21.0 新增的三套（`test-csv-table.js` / `test-figure-list.js` / `test-regmap-range.js`）需要
`jsdom`（同上，装在 `.tools\node_modules`，用 `$env:NODE_PATH` 指过去即可）；其中
`test-regmap-range.js` 的零回归用例会调用本机 `git` 取「D3 之前」的 `ui/js/regmap.js`
作基线，取不到时该用例标记为「跳过」并在汇总行给出，不影响其它用例。

## legacy/

- `license-issuer/`：Rust 实现的历史离线发证 CLI（Ed25519 许可证），随许可证功能移除而归档。
- `license-issuer-py/`：对应的 Python 发证 GUI。

两者仅作存档，不参与构建与发布；私钥位于 `license-issuer/keys/`，不入库。
