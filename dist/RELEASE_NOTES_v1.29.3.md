# TechWriter v1.29.3 发布说明（2026-12-08）· 顶层菜单栏 / 取消经典布局与控制面板 / 内置 X Server

> 2026-12-08。**次版本**（基线 v1.29.2）：界面结构改造（菜单栏、取消经典布局、取消控制面板）+ 终端内置 X Server。构建已完成（本机实测），体积与 SHA256 全部 `Get-Item` / `Get-FileHash` 实测。

## 1 版本与类型

| 项 | 值 |
| --- | --- |
| 版本 | **v1.29.3**（基线 v1.29.2） |
| 类型 | 界面结构改造 + 新能力（内置 X Server），无持久化 schema 变更 |
| 版本落点 | `src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`ui/js/app.js` 的 `appVersionLabel`、`CHANGELOG.md`、本说明；`Cargo.lock` 由构建刷新 |
| 兼容 | 停靠面板标签保留 15 个（移除「控制」）；旧 `sf-desk-dock-enabled=0` 被忽略，启动即停靠 |

## 2 变更明细

### 2.1 顶层菜单栏（新增 `ui/js/menubar.js`）

- 标题栏左侧渲染 **文件 / 编辑 / 视图 / 布局 / 工具 / 帮助** 六个菜单，替代已删除的控制面板。
- **视图 ▸ 主题 / 面板 / 预设** 为二级菜单：预设不再是独立按钮（「停靠预设可以子设定」），面板清单按需开关（15 项）。
- 菜单弹层挂到 `<body>` 做浮层（`position:fixed` + `z-index:10000`）：`#tabbar` 有 `overflow:hidden`，留在里面会被裁掉（真机复现后修复）。
- 菜单项复用既有控件/API（`#btn-open-folder`、`#theme-select`、`SF.dock.applyPreset` 等），不复制业务逻辑。

### 2.2 取消经典布局

- 停靠布局**恒开**（`init()` 不再读 `sf-desk-dock-enabled`，失败的写入也移除）。
- 删除「退出停靠布局 [16]」按钮与 `state.exitBtn` 引用；隐藏经典侧栏开关 `#sb-toggle`。
- 旧侧栏/底部终端代码保留但不可达（后续可整块删除）。

### 2.3 取消控制面板

- 停靠面板表删除 `control`（`#control-panel` 不再进入工具组），工具组变为 `AI 助手 / 计算器`。
- `#control-panel` 标记保留但 `display:none`，作为菜单命令源（打开文件夹/新建/导出/视图/主题/计算器等按钮仍可被菜单点击）。
- 停靠工具条 `#dock-tools` 隐藏（其按钮由菜单接管）。

### 2.4 标题栏中段居中

- 新增 `.title-center`（`position:absolute;left:50%;transform:translateX(-50%)`），把 **文档名 + 保存状态** 居中；左侧菜单栏、右侧标签互不挤压。实测中心与视口中心一致（720 vs 720 @1440 宽）。

### 2.5 内置 X Server（终端 X11）

- 随盘 **VcXsrv 1.20.14**（GPLv3，`resources/xserver/LICENCE.txt`），精简到 **30.5 MB / 315 文件**（去掉 42.8 MB 字体、示例程序、locale、uninstall）。
- Rust `src-tauri/src/xserver.rs`：`xserver_start` / `xserver_stop` / `xserver_status`，退出应用时强杀。
- 两个必须处理的坑：XKB 会往 `%TEMP%` 写中间文件（不可写时 `Failed to activate virtual core keyboard` 自杀）→ 子进程 TEMP/TMP 指向应用数据目录；日志默认写 `%TEMP%` → 显式 `-logfile`。
- 终端面板头部新增 **X11** 按钮一键启停；启动后监听 `127.0.0.1:6000`（`DISPLAY=:0`）。
- **远端用法（当前需手动建隧道）**：`ssh -R 6000:127.0.0.1:6000 wym@<host>`，然后在远程终端 `export DISPLAY=127.0.0.1:0`。
- 真机验收：`192.168.125.131`（RHEL 8.10）执行 `DISPLAY=127.0.0.1:0 xdpyinfo` 返回 `name of display: 127.0.0.1:0 / version number: 11.0 / vendor: HC-Consult`。

### 2.6 拖拽加固

- 拉 sash 的拖拽态加 **8s 看门狗** + `mouseup` 兜底 + 杂散 `pointerdown` 清理，避免 `pointerup` 丢失后 `pointer-events:none` 常驻、界面像卡死。

## 3 验证

| 项 | 命令 / 方法 | 结果 |
| --- | --- | --- |
| 全量静态回归 | `tools/run-static-regression.ps1` | **TOTAL=34 PASS=34 FAIL=0 TIMEOUT=0** |
| 停靠契约 | `node tools/test-dock-dom.js` | **28/28 PASS**（15 面板 / 无退出按钮 / 恒开） |
| 停靠面板验收 | `node tools/test-dock-cards.js` | **12/12 PASS** |
| 真机菜单 | CDP | 6 个菜单弹出、`body > .mb-pop.open` 可见；视图▸面板 关/开 15↔14；主题切暗/亮生效 |
| 真机标题居中 | CDP | `.title-center` 中心 = 视口中心（720/720） |
| X Server | CDP + 远端 SSH | `xserver_start` → `127.0.0.1:6000` 监听 → 远端 `xdpyinfo` 成功 |

## 4 已知限制

- **Remote-SSH 自动 X11 隧道未实现**：当前 russh 只做「本地监听 → 远端 direct-tcpip」，X11 需要反向（远端 6000 → 本地 6000）；需手动 `ssh -R`（见 §2.5）。
- 经典布局仅做到「不可达」，代码未整块删除。
- `RENDER-SCROLL-2026-12-07` 回归项仍 OPEN（2026-12-14 前补验，逾期 1.30 不得发版）。

## 5 构建与产物

- `npx --yes @tauri-apps/cli@2 build --bundles nsis` **exit 0**（含 `Compiling tech-writer v1.29.3`、`Running makensis`、`Finished 1 bundle`）。
- 便携版：exe + README + `billion-context` / `ai-tools` / `techwriter-server` / `xserver`。

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.29.3_x64-setup.exe` | 36,601,642 B（34.91 MiB） | `4D20AF8296881F5FA97F68B3A73D607208D29378E0D06BC14F969FFD653487F7` |
| `TechWriter_1.29.3_x64-portable.zip` | 42,579,147 B（40.61 MiB） | `596440E0C70817E336A161BB8C52DAD0879BC89D0F8BFF7BFD7D110703F1E631` |
| `tech-writer.exe` | 36,801,536 B（35.10 MiB） | `CF18765C26CE216187C57ECDBED616C8FEEDB06937F5012333FFD1009AB450A6` |
| `SHA256SUMS-v1.29.3.txt` | 284 B | `7D6B24F17A2289009ED212D144C7DB336C4CB66091EBA000AD934874F6728AF2` |

## 6 发布记录

- **GitHub**：v1.29.3 已发布（https://github.com/xydd945/TechWrite/releases/tag/v1.29.3），3 个资产上传成功；`gh release view` 回读 setup 36,601,642 B / portable 42,579,147 B / sums 284 B，与本机一致。
- **Gitee**：Release id **1423106**，3 个附件上传成功（id 4044816 / 4044821 / 4044822，size 与本地一致）。
- **双平台直链**：GitHub 3 条 + Gitee 3 条，`curl -I -L` 全部 **HTTP 200**。
- 推送：`main` 与 `v1.29.3` 已推送 GitHub 与 Gitee（tag 指向 eb0f637，含标题居中补提交）。
