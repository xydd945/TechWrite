# Remote-SSH v1.25.0 审查记录（契约一致性与 UX）— t7

- 审查人：architect（pm / 架构审查）
- 日期：2026-12-05
- 审查对象：Remote-SSH v1（协议 + server + Tauri client + UI），任务 t1–t5
- 契约：`docs/reports/2026-12-04-remote-ssh-design.md`
- QA 证据：`docs/reports/2026-12-04-remote-ssh-测试报告.md`（t6 主报告 + §9 t11 绑定 revision 复审）
- 绑定 revision：HEAD `4551059e…`；tracked 快照树 `a7783840…`；`ui/css/app.css` SHA256 `72B65E89…`
  - captain 在 review 开始后对 `ui/css/app.css` 做过纯换行归一化（把 128 行追加样式恢复为纯 LF，其余字节回退到 HEAD 原始混合换行）；普通与 `--ignore-cr-at-eol` diff 均为 **128 增 / 0 删**，无样式语义变化。本审查以当前工作区字节为准。

## 0 结论

**verdict = pass。t5 不需要返工，放行 t8（1.25.0 文档/版本收口 + server 资源入库）。**

- 无阻断问题：spec §3/§4/§5/§6 的接口与交互均有实现证据（本文 §2）。
- UX 六项（连接 / 指纹 / 降级 / 终端 / 转发 / 状态显示与主题）逐项审查通过（本文 §3）。
- OBS-1（`remote-status` 前端未消费）裁决为**非阻断、延后到 v1.25.1 硬化**；范围与验收见 §5.1。发布说明必须写明该已知限制（t8）。
- OBS-2 是 **t8 发布门槛**，不是 t5 返工项；OBS-3/OBS-4 是发布前必须补的冒烟/环境说明（§5.2）。
- 本 review 的 pass 绑定上述 revision；t8 改版本号/资源后，发布前按 QA 报告 §5 复跑。

## 1 审查方法与可复现证据

### 1.1 本回合实际执行的验证命令

| 命令 | 结果 |
| --- | --- |
| `$env:NODE_PATH="$PWD\.tools\node_modules"; node tools/test-remote.js` | exit 0，`SUITES=1 PASS=30 FAIL=0` |
| `$env:NODE_PATH="$PWD\.tools\node_modules"; node tools/test-remote-contract.js` | exit 0，`SUITES=1 PASS=8 FAIL=0` |

补充依赖（不重复执行，引用 t11 已绑定当前字节的 verdict）：cargo test 90 passed（skip 既有 CHANGELOG EOL 用例）、`remote_ssh_e2e` 1 passed、Node 26 套 0 失败、`cargo check` 0 warning。

### 1.2 阅读的关键实现

- Rust：`src-tauri/src/remote.rs`（会话/事件/17 条命令/终端/转发）、`src-tauri/src/ssh.rs`（establish/host key/SFTP 复用）、`src-tauri/src/main.rs`（命令注册）、`src-tauri/capabilities/default.json`（`core:default` 含 event listen 权限）。
- 前端：`ui/js/remote.js`、`ui/js/terminal.js`、`ui/js/api.js`、`ui/js/app.js`、`ui/index.html`、`ui/css/app.css`、`ui/vendor/xterm/`（xterm 6.0.0 本地 488 KB bundle + css + LICENSE，无 CDN）。
- 契约/报告：设计文档 §3–§6、§9；QA 报告 §4 验收矩阵、§6 OBS-1～OBS-4、§9 t11 复审。

### 1.3 未验证项（本 review 不写成通过）

真实 GUI 像素级点验（引用 t5 的 Edge 截图，非本 review 自动化证据）、真实 OpenSSH `sshd` spawn server 语义、Linux 实机运行、错误密码/未知指纹真实 SSH 会话、16 MiB 行 / 8 MiB 写上限的进程级边界。均与 QA 报告 §7 一致。

## 2 契约一致性核对

| 契约条款 | 实现证据 | 结论 |
| --- | --- | --- |
| §3 协议 v1：NDJSON、hello 首行、fs/exec/term 方法、错误码 | `remote-proto` / `remote-server`（t1）；client 侧 `remote.rs:260-263` 校验 hello 的 protocol/version；QA 服务端进程 E2E 18/18 | 一致 |
| §4 命令表（17 条，camelCase 参数/返回） | `src-tauri/src/main.rs:1884-1900` 注册 17 条；`ui/js/api.js:129-194` 一一封装；`tools/test-remote-contract.js` 8/8（命令名/参数/版本/vendor/profile 无密码） | 一致 |
| §4 事件 `remote-term` | 后端 `remote.rs:838-863`（`kind/data/code`，data 为 base64）；前端 `terminal.js:356-369` 监听并 base64→Uint8Array | 一致 |
| §4 事件 `remote-status` | 后端定义/发送 `remote.rs:64, 780-787, 823-836`；**前端未订阅**（见 R-1） | 后端一致，前端未消费（非阻断） |
| §5 Bootstrap：平台探测 / 二进制选择 / 上传 755 / exec 启动 / hello 校验 / SFTP 复用 | `remote.rs:931-948`（候选路径与可读错误）、`:950-960`（`cmd /c ver` → `uname -s -m`）、`:966-1040` bootstrap；SFTP 复用同一 `SshState` 会话：`ssh.rs:511-518`，且 `ssh_download`/`ssh_upload` 用 `conn_for(&state, session_id)`（`ssh.rs:841-847, 937-944`），与 `remote_connect` 的 sessionId 同表 | 一致 |
| §6 远程面板：连接列表→远端树/路径栏/上传下载/刷新/顶部 `user@host · server vX` | `index.html:390-430`；`remote.js:258-338`（列表、状态区、路径栏、树）；上传/下载沿 `ssh_upload/ssh_download`（`remote.js:446-473`） | 一致 |
| §6 编辑器：`remote://<sessionId><path>` 标签，读写走 `remote_fs_*`，冲突提示同现有逻辑 | `app.js:2531-2610`（openRemoteDoc）、`:3203-3260`（saveNow 远端分支）、`:837-857`（saveDoc 冲突/force）；标签 `SSH·`/`SFTP·` 前缀 `app.js:2321-2324` | 一致 |
| §6 终端：底部面板、多终端、`+`、关闭、resize、xterm 本地 vendor、主题跟随 data-theme | `index.html:591-600`；`terminal.js:227-316`（open/多标签/close）、`:139-156`（fit）、`:318-335`（MutationObserver 跟随 data-theme） | 一致 |
| §6 端口转发：本地端口 + 远端 host:port，增删，显示运行状态 | `index.html:418-428`；`remote.js:494-599`；后端 `remote.rs:1462-1478`（回传 `ruleId` + 实际 `localPort`，便于 0=随机） | 一致（"运行状态"仅以规则列表体现，见 R-6） |
| §6 降级：失败提示原因并允许继续 SFTP 浏览/编辑 | `remote.js:781-807`（agent 失败→`ssh_connect`；指纹错误先拦截不降级）；`tools/test-remote.js` 覆盖降级浏览/打开/保存/断开 | 一致 |
| §9 A8 安全：凭据不落盘、host key 变化阻止、server 路径不越界 | profile 无密码字段（contract 用例）；`ssh.rs:568-580` 的 `HOST_KEY_MISMATCH/UNKNOWN` 与 `remote.js:704-721` 正则完全匹配；启动命令仅由 home+固定片段拼接（`remote.rs:238-260` 附近） | 一致 |

## 3 UX 审查（spec §6 六项）

### 3.1 连接与状态显示

- 状态区徽标 `Remote-SSH` / `SFTP`，agent 模式显示 `server vX · platform/arch · 工作区 home`（`remote.js:297-316`）；会话标签 `user@host:port · server vX`（`remote.js:273-280`）。
- 连接成功/失败/降级都有 toast + 面板错误区，文案中文、可读（`remote.js:760-807`）。
- 观察：server 版本在标签与状态区重复（R-3）；把 SSH home 标成"工作区"易误导（R-5）。

### 3.2 主机指纹（TOFU / 变更阻止）

- 首次连接弹窗展示 SHA256 指纹，确认后以 `acceptUnknownHostKey` 重试（`remote.js:705-721, 206-215`；`index.html:2057-2070`）。
- 指纹变化弹 alert 并**阻止连接、不进入 SFTP 降级**（`remote.js:715-719, 783`），jsdom 用例覆盖。
- 观察：`result.hostKeyNew` 分支是死代码（后端 `RemoteConnectResult` 无该字段，`remote.rs:872-879`），TOFU 成功后不会显示"已记录指纹"提示（R-4）。

### 3.3 降级（server 不可用 → SFTP）

- `remote_connect` 失败（缺命令/上传/启动/hello）→ 自动 `ssh_connect`，保留浏览/打开/上传/下载/保存；终端按钮与转发小节隐藏（`remote.js:292-294`），避免不可用入口。
- 失败原因在 `#remote-error`（可点击关闭）与状态区都可见；双失败时同时给出 Remote-SSH 与 SFTP 两侧原因（`remote.js:798-807`）。
- 观察：降级原因在状态区与错误区重复展示（R-6，低）。

### 3.4 终端（xterm）

- 本地 `ui/vendor/xterm/xterm.js`（6.0.0，无 CDN），`new window.Terminal`；无终端时面板隐藏且不加 `body.term-open`（不占布局）。
- 多标签 + `+` 新建 + `×` 关闭（关闭调 `remote_term_close`，`terminal.js:207-225`）；`resize` 防抖 fit（vendor 无 addon-fit，用等宽字体测量；不可见时 80×24）。
- 输出：`remote-term` data 按 base64→Uint8Array 写入；exit 显示"进程已退出，退出码 N"并标记标签（`terminal.js:337-354`）。
- ConPTY `ESC[6n`：xterm 6.0.0 自带 deviceStatus 应答；t1 已核对 vendor 实现，t4 E2E 验证回显链路。
- 主题：MutationObserver 跟随 `html[data-theme]` 重设 16 色（`terminal.js:318-335`），颜色取 `--paper/--ink/--accent/--term-*`。
- 观察：意外断线时标签不自动清理（R-1，已裁决延后）。

### 3.5 端口转发

- 表单：本地端口（0=随机）、远端端口、远端 host（默认 127.0.0.1）；校验 0–65535 / 1–65535，回车提交（`remote.js:546-578`）。
- 规则列表显示 `127.0.0.1:local → remote:port`，可删除；失败原因（如端口占用）在 `#rf-error` + toast 中可见（后端 `remote.rs:1481-1490` 的中文错误）。
- 观察：没有单条"监听中"状态徽标（spec §6 用词为"显示运行状态"，当前以"列表即运行中规则"表达）→ R-6 低，建议加"监听中 N 条"。

### 3.6 主题与视觉一致性

- 新增样式全部位于 `ui/css/app.css:1831-1955`，颜色使用 `--paper/--paper-2/--line/--line-soft/--ink/--ink-soft/--ink-faint/--accent/--accent-bg/--font-mono/--shadow`，随 `data-theme` 切换（`theme-antd.css` / `doc-theme.css` 提供同名变量）。
- 终端面板定位 `left:var(--pane-l); right:var(--pane-r)`，与编辑器/侧栏一致；`z-index:75` 低于 sidebar/rightbar(80)、高于 tabbar(70)，不会压住侧栏。
- 少量硬编码警示色（`#ffa39e`、`#c0392b`、`rgba(255,77,79,.10)`、`#ad6800`）与仓库既有写法一致（如 `.remote-profile-del:hover`、标注/错误样式），不构成新的主题体系，判定为与现有视觉一致。
- 观察：`#editor-scrollbar`（z-index 79，`app.css:1362-1369`）在终端面板打开时仍覆盖面板右侧 12px（R-2，低）。

### 3.7 可访问性与交互细节

- 弹窗 `role="dialog"` + `aria-label`；状态区/错误区 `role="alert"`；终端标签 `role="tab"` + `aria-selected`。基本可用。
- 终端焦点需点击面板（xterm 自身 textarea），符合 VS Code 交互习惯；无额外问题。

## 4 非阻断观察清单（均可执行，不由 t5 本轮返工）

| id | 级别 | 位置 | 现象 / 影响 | requiredFix | 处置 |
| --- | --- | --- | --- | --- | --- |
| R-1 | medium | `ui/js/remote.js`（全文无 `listen('remote-status')`；后端 `src-tauri/src/remote.rs:64,780-787,833`） | SSH/远端 server 意外断开后，面板仍显示"Remote-SSH 已连接"；终端标签不自动清理；终端输入失败被 `.catch(function(){})` 吞掉（`ui/js/terminal.js:285`）。用户手动"断开/重连"可恢复（`remote.js:744-759,810-831`），其他命令报可读错误（`remote.rs:813-820`）。 | 订阅 `remote-status`；仅处理当前 `sessionId`；`disconnected` 时状态区显示"连接已断开：reason"，并调用 `SF.terminal.closeSession(sessionId)`；用户主动断开不重复弹错。 | **非阻断，延后 v1.25.1**（验收见 §5.1）；t8 发布说明写明 |
| R-2 | low | `ui/css/app.css:1362-1369`（scrollbar z-index 79）与 `:1925-1926`（terminal z-index 75） | 终端面板打开时，编辑器滚动条（右侧 12px）仍绘制在终端之上，并抢走该 12px 的拖动/点击。 | `body.term-open #editor-scrollbar{bottom:var(--term-h)}`（或降低 z-index）。验收：打开可滚动文档 + 终端，右侧无覆盖，文档滚动条仍可拖动。 | 延后（可选 v1.25.1） |
| R-3 | low | `ui/js/remote.js:277-279` 与 `:304-308` | `server vX` 在会话标签与状态区各显示一次，信息重复。 | 标签保留 `user@host:port`，状态区保留 server/platform/home。 | 延后（低） |
| R-4 | low | `ui/js/remote.js:778`；`src-tauri/src/remote.rs:872-879` | `result.hostKeyNew` 后端不返回，TOFU 成功提示（"已记录主机指纹"）永远不触发；指纹已在弹窗展示，无功能影响。 | 删除该死分支，或后端按契约文档补 `hostKeyNew` 字段（v1 建议删除）。 | 延后（低） |
| R-5 | low | `ui/js/remote.js:306-308` | 把 SSH home 称为"工作区"；v1 没有工作区选择，易与 VS Code 的"打开文件夹"混淆。 | 文案改 `home <path>`（或"主目录"）。 | 延后（低） |
| R-6 | low | `ui/js/remote.js:310-315` 与 `:796` | 降级原因在状态区（"server 不可用，已降级为 SFTP：…"）与错误区（"Remote-SSH 不可用：… 已回退…"）重复。 | 状态区保留一行结论，错误区保留详细原因；或二选一。 | 延后（低） |
| R-7 | low | `ui/js/remote.js:506-524`（`renderForwards`） | 转发规则行只有映射与删除按钮，没有"监听中"状态字样；spec §6 要求"显示运行状态"。 | 规则行加"监听中"徽标，或标题显示"运行中 N 条"。 | 延后（低） |

补充（代码卫生，不计 finding）：`ui/js/remote.js:21,757,773,792,826` 的 `state.forwardsSessionId` 只写不读，建议清理。

## 5 返工裁决（对 OBS-1～OBS-4 的正式口径）

### 5.1 OBS-1（remote-status 未消费）→ 非阻断，延后 v1.25.1

理由：

1. spec §1.5/§6 要求"连接状态、server 版本、断开/重连"，当前实现展示了连接态与版本，断开/重连由"断开"按钮 + 重新连接提供；`remote-status` 是事件契约的一部分，但 spec 未把"意外断线自动更新 UI"列为验收项（A6 只要求"断开后命令报可读错误"，已满足）。
2. 影响面可控：无数据丢失；手动断开/重连即清理；编辑保存走冲突检测并报可读错误。
3. 现在修需要小心区分"用户主动断开"与"意外断开"（后端 `shutdown` 两种情况都会发 `disconnected`，`remote.rs:759-787`），并补 jsdom 用例，属于小版本硬化而非 v1 阻断。

**若 captain 决定在发布前修（可选），范围与验收如下**：

- 范围：只改 `ui/js/remote.js`（订阅事件、更新状态区、调用 `SF.terminal.closeSession`）与 `tools/test-remote.js`（新增断言）；不改 Rust。
- 验收：
  1. 收到 `state=disconnected` 且 `sessionId===state.conn.sessionId` 时，状态区变"已断开：reason"（`is-warn` 样式），终端按钮/转发入口禁用或隐藏；
  2. 自动关闭该会话终端（`remote_term_close` 调用次数 = 终端标签数），标签清空后面板隐藏；
  3. 非当前 sessionId 的事件被忽略；
  4. 用户点击"断开"不产生重复错误提示/不弹两次确认；
  5. `node tools/test-remote.js` 全绿（原 30 项 + 新增 ≥3 项），`node tools/test-remote-contract.js` 8/8 不变。
- 派单方式：由 captain 决定是否在 t8 前插入前端返工任务；本 review 不直接派工。

**发布要求（t8）**：若维持延后，Release Notes/README 的"已知限制"必须写明："SSH 连接意外中断时，远程面板不会自动切换为断开状态；请手动断开后重连（终端标签需关闭）。"

### 5.2 OBS-2 / OBS-3 / OBS-4（发布门槛，非 t5 返工）

- **OBS-2（必须，t8）**：`src-tauri/resources/techwriter-server/` 缺失、`src-tauri/tauri.conf.json:30-33` 未映射、app 版本仍 1.24.11。要求：按 `techwriter-server-windows-x64.exe` / `techwriter-server-linux-x64` 入库并在 tauri.conf 映射；版本/CHANGELOG 收口到 1.25.0；`SERVER_VERSION`（`remote.rs:54`）与资源目录一致。验收：安装包内 `remote_connect` 能命中 `resource_dir`（冒烟一次 bootstrap，不需要真实 GUI）。
- **OBS-3（发布前尽力）**：真实 OpenSSH `sshd` 的 spawn 语义未验证。要求：非沙箱环境用 Windows OpenSSH 或 Linux sshd 跑一次 `remote_connect` 冒烟；若环境不可得，Release Notes 必须标注"Remote-SSH 的 SSH 链路验证基于测试 SSH 服务，未在真实 sshd 下验证"，不得写成已通过。
- **OBS-4（发布前尽力）**：Linux musl 产物只做了 ELF 静态格式检查。要求：在 Linux 机器/容器执行 `--version` + `tools/test-remote-server.js`；否则 Release Notes 标注 "Linux server 未实机运行"。

## 6 范围说明（S-1，不影响 pass）

spec §1.2 的"新建目录、重命名、删除、一次性 exec"在 v1 只交付到**协议 + Tauri 命令层**（`remote.rs:1279-1365`、`api.js:148-163`），UI 没有入口（前端只暴露浏览/打开/保存/上传/下载）。设计文档 §6 的前端要求未包含这些操作，验收矩阵 A5 也未要求，故**不构成 t5 返工**。产品口径：

- v1.25.0 发布说明按实际能力描述为"远端工作区浏览与编辑（打开/保存/上传/下载）"，不要写成"完整文件管理"。
- v1.25.1 候选：远端树右键菜单（新建目录/重命名/删除）+ 目录刷新后的选中态保持；exec 若要做 UI，需先定命令输入交互与安全提示。

## 7 最终结论

- **verdict = pass**：Remote-SSH v1 的契约（§3/§4/§5/§6）与 UX 六项均有实现与可复现证据；无阻断缺陷；t5 不返工，放行 t8。
- 复跑证据：`tools/test-remote.js` 30/30 exit 0；`tools/test-remote-contract.js` 8/8 exit 0；cargo/Node 全量证据引用 t11（已绑定当前 revision）。
- 附条件（均属后续任务，不改变本 verdict）：R-1 的发布说明（t8）；OBS-2 资源/版本收口（t8）；OBS-3/OBS-4 发布前冒烟或明确标注验证边界（t8/t9）。
- 本 review 只绑定当前 revision；t8 修改版本号、资源与文档后，发布前按 QA 报告 §5 复跑 Node 26 套 + `cargo check/test` + 门控 E2E。
