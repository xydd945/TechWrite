# TechWriter v1.31.1 发布说明（2026-12-08）· 文末划词高亮修复

> 2026-12-08。缺陷修复版：修复 v1.31.0 大文档性能优化在**编辑视图接近文末时划词高亮区域异常**的问题。

## 1 现象与根因

**现象**：在编辑视图（contenteditable 正文）里，一旦滚动到接近文末再划词，选区高亮出现错位、越界、闪烁或高亮框被裁切。

**根因链**：
1. v1.31.0 为降低 SpaceFibre 大文档（337KB / 3009 行 / 99 图 / 141 表）拖拽与滚动成本，给 `article#doc` / `article#preview` 内的 `figure`、`table`、`pre`、`.regmap`、公式块加了 `content-visibility:auto` + `contain-intrinsic-size`。
2. 按 CSS Containment 规范，`content-visibility:auto` 的元素**即使可见也带 layout/style/paint containment**；被跳过时只有 `contain-intrinsic-size` 给出的占位几何，被裁剪时内容只在元素盒内绘制。
3. 浏览器绘制选区高亮时使用文本的布局几何；跨过/靠近文末的这类块时，选区可能按**占位高度**或**裁剪盒**绘制，于是高亮框与真实文字错位、越界或被裁掉（WebKit 有同类缺陷「selection 应能越过 skipped subtree 绘制」）。
4. 块从「跳过」切到「渲染」的瞬间还会产生高度突变，若滚动锚定介入，视觉上就是高亮区域跳动。

## 2 修复

- **`body.doc-selecting` 选区守卫**（`ui/js/app.js` + `ui/css/doc-theme.css`）：
  - `pointerdown`（正文内，且目标不是链接/按钮/input/select/textarea/[contenteditable=false]）先挂起；
  - `selectionchange` 在选区非空且落在正文时保持挂起；选区清空/移出正文 140ms 后恢复（双击、连选、短暂收起不反复切换）；
  - 挂起期间 CSS 把上述块改为 `content-visibility:visible` 且 `contain-intrinsic-size:none`，去掉 containment 与占位几何，选区按真实文本布局绘制。
- **滚动位置保持**：加类瞬间强制 reflow 后，若滚动位置变化 >1px 则写回原值，避免占位高度→真实高度造成视口跳动；滚动根按停靠/经典态动态取（不写死 `window`）。
- **只在有非空选区时付出成本**：选区消失立即恢复离屏跳过；点击链接/按钮/控件不触发全量布局。
- 兼容：打印仍强制 visible；导出件（无 `#doc`/`#preview` id）不受影响；无新依赖、无 DOM 结构变化。

## 3 验证

- 新增 `tools/test-selection-cv.js` **7 条**：`bindSelectionCv` 接线/只注册一次、`selectionchange`+`pointerdown` 逻辑、滚动写回、CSS 五类块回退规则；行为断言（真实 ui/ jsdom）覆盖 `set(true/false)` 状态与幂等。
- Node 全量回归：**42/42 PASS**（基线 41 + 本测试）。
- `cargo check`：**0 warning**。
- 真机（WebView2）需复验：文末跨 figure/table 划词的高亮形状、拖选自动滚动时的稳定性、大文档选区期间滚动流畅度（选区期间全量布局是已知代价）。

## 4 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.31.1_x64-setup.exe | （构建后回填） | `（构建后回填）` |
| TechWriter_1.31.1_x64-portable.zip | （构建后回填） | `（构建后回填）` |
| tech-writer.exe | （构建后回填） | `（构建后回填）` |
| SHA256SUMS-v1.31.1.txt | （构建后回填） | `（构建后回填）` |

## 5 发布记录

- **GitHub 已发布**：tag `v1.31.1` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.31.1>；3 个资产 `gh release view` 回读 size/digest 与本机一致（36,618,043 / 42,619,584 / 284 B）。
- **Gitee 已发布**：Release 创建 HTTP 201，3 个附件上传 HTTP 201（size 一致），API 回读 HTTP 200；3 条直链 HTTP 200 且 Content-Length 与本机一致。
- **双平台合计 6 条直链全部 200**（安装版 / 便携版 / SHA256SUMS × GitHub / Gitee）。
- **站点数据已回填**：`site/releases.json` + `site/index.html` 内嵌快照 + `site/check-data.js`（CURRENT=1.31.1）更新，`node site/check-data.js` **17/17 通过**。
- 发布提交见 `git log`（v1.31.1 tag），站点回填单独提交，tag 指向功能提交。
- **Gitee 附件配额轮转**：Gitee 仓库附件配额 1 GB 已满（997.8 MiB），为上传 1.31.1 便携包（42,619,584 B）先删除 **v1.29.1 / v1.29.2 的便携包附件**（共约 62 MB；两版安装版与校验文件保留，站点数据已把这两条便携链接改回 GitHub 并加轮转说明）。此后 Gitee 优先保留最近版本二进制，旧版大包以 GitHub 为主。

## 6 已知限制

- 选区期间（存在非空选区）`figure/table/pre/regmap/公式块` 全部参与布局：这是保证选区几何正确的必要代价；选区一消失即恢复离屏跳过。
- 地址映射/折叠等 v1.31.0 功能与本次修复无耦合；`RENDER-SCROLL-2026-12-07` 仍 OPEN（须 2026-12-14 前补验）。
