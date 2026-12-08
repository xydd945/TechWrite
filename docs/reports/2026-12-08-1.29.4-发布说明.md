# TechWriter v1.29.4 发布说明（2026-12-08）· 窗口拉伸优化 / 5 套主题 / 控制面板清理 / 悬浮窗修复

> 2026-12-08。**补丁版本**（基线 v1.29.3）：窗口拉伸降载、更多预设主题、删除控制面板残留空白、修复信息悬浮窗被停靠层遮挡。体积与 SHA256 全部本机实测。

## 1 版本与类型

| 项 | 值 |
| --- | --- |
| 版本 | **v1.29.4**（基线 v1.29.3） |
| 类型 | 体验优化 + 缺陷修复，无 schema 变更 |
| 版本落点 | `src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`ui/js/app.js` 的 `appVersionLabel`、`CHANGELOG.md`、本说明 |

## 2 变更明细

### 2.1 窗口拉伸降载

- 拖窗口边框期间 body 加 `window-resizing`（`resize` 监听里 rAF 合并 + 220ms 收尾）。
- 该期间 CSS 关闭过渡/动画，并去掉停靠卡片圆角（避免每帧重新栅格化大圆角遮罩）——与拉 sash 的 `sash-dragging` 同一套降载策略。

### 2.2 更多预设主题

- 在「亮色 / 暗夜 / 阅读」基础上新增 **纸色（paper）/ 赭色（sepia）**，共 **5 套**（复用 doc-theme.css 既有变量）。
- `core.js` 的 `THEMES` 为唯一清单：标题栏 `#theme-select` 与菜单 **视图 ▸ 主题** 动态生成，不再硬编码。
- 旧 `LEGACY_THEMES` 映射清空（paper/sepia 不再是别名）。
- 实测：切纸色 `data-theme=paper`、bg `rgb(232,227,215)`；切赭色 `data-theme=sepia`、bg `rgb(223,209,185)`。

### 2.3 删除控制面板残留

- `#control-panel` 的可视结构（5 段 rb-section / 段标题 / details）全部删除，压缩为 **hidden 命令源**：只保留菜单需要的 11 个控件 id（打开文件夹/新建/导出/视图三连/主题/背景图 3/停靠/计算器/设置/帮助），不再产生任何空白块。
- `#rb-state-*` 状态文案随之移除（菜单与标题栏已承载信息）。

### 2.4 修复信息悬浮窗被遮挡

- `.hover-card` 原 `z-index:60` 与 `.dock-root` 同为 60，且 dock 在 DOM 中更靠后 → 永远压在悬浮窗之上；停靠布局恒开后（v1.29.3）信息悬浮窗就看不见了。
- 修复：`.hover-card` 提到 **z-index:9400**（菜单浮层 10000 之下）。实测悬浮窗在停靠层之上正常显示（底部居中 420×78）。

## 3 验证

| 项 | 结果 |
| --- | --- |
| 全量 Node 回归 | **34/34 PASS** |
| 主题 | 5 个选项；paper/sepia 切换后 data-theme 与背景色均变化；菜单主题子菜单同样 5 项 |
| 窗口拉伸 | `window-resizing` 出现后 220ms 自动移除（CDP 实测） |
| 控制面板 | `display:none`，无 rb-section/rb-title，命令源控件 14 个 |
| 悬浮窗 | z-index 9400 > dock 60，截图确认可见 |

## 4 构建与产物

- `npx @tauri-apps/cli@2 build --bundles nsis` exit 0（Finished 1 bundle）。

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.29.4_x64-setup.exe` | 36,598,038 B | `A817F71D33027AA6F2C85D9551C2E47DEF766FAD928387FAC1454FE9C844E554` |
| `TechWriter_1.29.4_x64-portable.zip` | 42,579,085 B | `88AD6EEEC7216174217007F90D56BC5DA6680DE0449E6399E91DFD99883408EB` |
| `tech-writer.exe` | 36,801,536 B | `58BEC0C240E3D79F15309D236B05D33686F7393A83982B21104E932AB5AD8740` |
| `SHA256SUMS-v1.29.4.txt` | 284 B | `24E6E01BEF1360D75C0DFAB3402C71094D5CCF088D1A9A67549191AB378FFD37` |

## 5 发布记录

- **GitHub**：v1.29.4 已发布（https://github.com/xydd945/TechWrite/releases/tag/v1.29.4），3 个资产 size 与本机一致。
- **Gitee**：Release id **1423405**，3 个附件上传成功（4045751 / 4045756 / 4045758，size 一致）。
- **双平台直链**：6 条 `curl -I -L` 全部 **HTTP 200**。

## 6 已知限制

- X11 自动隧道未实现（需手动 `ssh -R 6000:127.0.0.1:6000`）。
- `RENDER-SCROLL-2026-12-07` 仍 OPEN（2026-12-14 前补验）。
