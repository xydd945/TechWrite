# TechWriter v1.31.3 发布说明（2026-12-08）· 面板级右键菜单 + 远端终端 DISPLAY 无感补齐

> 2026-12-08。功能 + 缺陷修复：每个面板有自己的右键菜单；`techwriter-server` 1.26.0 在 PTY 里自动补齐
> `DISPLAY`/`XAUTHORITY`，配合连接前自动启动 X Server，app 终端直接 `vivado` 不再需要任何手工 export。

## 1 面板级右键菜单

此前停靠布局下面板被搬进 `.dock-host-*`，右键统一落到「应用」菜单。现在按面板容器 id 识别（经典/停靠共用）：

| 面板 | 右键操作 |
| --- | --- |
| 终端 | 新建 PowerShell / cmd / SSH 终端、清空当前终端、复制选中文本 |
| 远程 | 新建连接、刷新目录、上传/下载、在终端打开、断开连接 |
| Git | 刷新状态、fetch、pull、push、提交、复制分支名 / 仓库路径 |
| AI | 新建会话、AI 设置、关闭面板 |
| 计算器 | 复制结果、整数/浮点/定点模式、重置窗口位置、关闭 |
| 寄存器 | 列表视图 / 地址映射视图 + 导入导出 |
| 文件/大纲/图表/标注/术语/附录/参考/图谱 | 各自面板操作（复用既有构造器） |
| 停靠态附加 | 重置停靠布局 / 关闭面板 |

- 仍未改动：标签页、标签栏、活动栏、文档正文（表格/图/寄存器/标注/节点）等既有菜单；
- 「智能菜单」仍会把低频项收进「更多操作」，右键高频项会自动上前。

## 2 远端终端 DISPLAY 无感补齐

**现象**：另一台机器登录 192.168.125.131，在 app 终端执行 `vivado` 报 `DISPLAY is not set`。

**根因**：`DISPLAY` 是 sshd 在「该会话发过 x11-req」时注入给远端进程的环境变量；`techwriter-server` 的 PTY 子进程依赖继承。某些客户端/时序下 server 进程拿不到它，于是终端里所有 GUI 程序都没有 DISPLAY。

**修复（服务端 1.26.0）**：`remote-server` 启动 PTY 时，若自身环境没有 `DISPLAY`，扫描 sshd X11 转发创建的 `/tmp/.X11-unix/X10+` 监听 socket，自动注入：

- `DISPLAY=localhost:<N>.0`（取最小的 >=10，OpenSSH 转发显示号口径）
- `XAUTHORITY=$HOME/.Xauthority`（文件存在时）

已有 `DISPLAY`（桌面会话或 sshd 已注入）则完全不覆盖。配合 v1.31.2 的「连接前自动启动 X Server」，更新后重连一次即可：远端 server 自动升级到 1.26.0 → 终端拿到 DISPLAY → `vivado` 直接出窗。

## 3 验证

- 新增 `tools/test-panel-context-menus.js` **13 条**：15 个面板 id 映射、解析顺序、各构造器/唯一 item id、jsdom 逐面板菜单断言（含停靠态「重置布局 / 关闭」）。
- `tools/test-x11-forward.js` **11 条**：新增 remote-server `forwarded_x11_env`、`/tmp/.X11-unix`、`>=10`、注入 `DISPLAY`/`XAUTHORITY`、已有 DISPLAY 不覆盖。
- Node 全量 **43/43 PASS**；`cargo check` 0 warning；`cargo test` 全绿；Linux musl 与 Windows 远端 server 均已重编（1.26.0）。
- 真机需复验：各面板右键菜单内容与停靠态；更新后终端 `echo $DISPLAY` 应为 `localhost:10.0`；`vivado` 出窗。

## 4 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.31.3_x64-setup.exe | 36615047 B | `667A5E7F5D1FA27A9B2A5CE55942FE88412811D4AF650926E131BF8D34DA6D0F` |
| TechWriter_1.31.3_x64-portable.zip | 42621315 B | `986D8EF6492C9054424771FDFB38796C7CD248BD5A3FACECA220F376E6E01474` |
| tech-writer.exe | 36876288 B | `C18E88A9303C8747919598ACFD2C853B9D134AC65BEBDFEB0C089BE5262BB620` |
| SHA256SUMS-v1.31.3.txt | 284 B | `EDC3440C32181DBC641810F7F4E4535003BB56D1A73554DC02CFEAAC8A63EB68` |

## 5 发布记录

- **GitHub 已发布**：tag `v1.31.3` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.31.3>；3 个资产 size/digest 与本机一致（36,615,047 / 42,621,315 / 284 B）。
- **Gitee 已发布**：Release **1425919**（创建 HTTP 201）；安装版与校验文件 HTTP 201；便携包先轮转删除 **v1.29.5 / v1.30.0 便携包**（约 85 MB，安装版/校验文件保留）后上传 HTTP 201。
- **双平台合计 6 条直链全部 200**。
- **站点数据已回填**：CURRENT=1.31.3，`node site/check-data.js` **17/17 通过**。
- 远端 server 1.26.0 的 Linux musl 与 Windows 二进制已随安装包分发（`src-tauri/resources/techwriter-server/`）。

## 6 已知限制

- 旧版本客户端（< 1.31.3）不会自动升级远端 server，仍需升级客户端；本次起 server 版本不匹配会提示并重装。
- 远端没有 sshd X11 转发 socket（`X11Forwarding no`）时，终端仍然没有 DISPLAY——这是服务端配置限制，app 无法绕过。
- Gitee 附件配额继续轮转，旧版大包以 GitHub 为主。
- `RENDER-SCROLL-2026-12-07` 仍 OPEN（须 2026-12-14 前补验）。
