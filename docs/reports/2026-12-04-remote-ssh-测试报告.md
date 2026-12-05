# Remote-SSH v1.25.0 独立测试报告

- 报告人：qa（独立验收）
- 日期：2026-12-05
- 验收对象：`docs/reports/2026-12-04-remote-ssh-design.md`（Remote-SSH v1 / 协议 + server + client + UI）
- 代码基线：`4551059 feat(graph): 图谱配色更丰富（8 套方案、分支 12 色）+ 对比度回归；1.24.11`
- 结论：**放行（无阻断缺陷）**。功能验收可进入 t7 契约/UX review；发布前必须完成 t8 的 server 资源入库与版本收口（见 §6 发布前置）。

## 1. 结论摘要

| 项目 | 结果 |
| --- | --- |
| 阻断缺陷 | **0** |
| 非阻断观察 | 4 条（remote-status 前端未消费、发布资源未入库、真实 OpenSSH/Linux 运行未覆盖、错误凭据等真实会话未覆盖），见 §6、§7 |
| 协议/服务端进程 E2E | `tools/test-remote-server.js`：**18/18 passed**（spawn Windows release 二进制，fs/exec/term 全链路） |
| 客户端单测 | `cargo test`（src-tauri）：**90 passed / 0 failed / 1 filtered**（已知 CHANGELOG EOL 用例被 `--skip`） |
| 真实 SSH 链路（Rust 客户端 + ssh2 测试服务） | `remote_ssh_e2e`：**1 passed**（认证→平台探测→SFTP 上传→exec 启动→hello→fs 冲突→term 回显→direct-tcpip 转发→断开清理） |
| 前端 jsdom | `tools/test-remote.js`：**30/30 passed**；跨层契约静态检查 `tools/test-remote-contract.js`：**8/8 passed** |
| 全量 Node 回归 | **26 套 / 0 失败**（24 套既有 + 2 套本次新增；Remote-SSH 相关 3 套：test-remote 30 / test-remote-contract 8 / test-remote-server 18；按各套自报通过项累计 289 项） |
| Rust 回归 | `cargo check --all-targets` exit 0、0 warning；`cargo test` 90 passed；remote-proto 25 passed；remote-server 40 passed（36 单测 + 4 集成） |
| 双平台 server 产物 | Windows exe 存在且可运行（`--version` → 1.25.0/protocol 1）；Linux musl 产物存在，ELF64 x86-64 **静态链接（无 PT_INTERP）**；本机无 Linux 运行环境，未执行 |

## 2. 环境

- 宿主机：Windows 10.0.19045 x64（`cmd /c ver`），PowerShell 5.1 / Windows PowerShell。
- Node：v24.22.3（`NODE_PATH=C:\Users\wymve\Desktop\tech-writer\.tools\node_modules`）。
- Rust：rustc 1.100.1 / cargo 1.100.1（`.toolchain` 本地工具链；`TEMP=.tmp-build`，`offline=true`）。
- 测试方式：协议 E2E 直接 spawn release 版 `techwriter-server --stdio`；SSH 链路使用 `.tmp-build/ssh-server`（ssh2）+ Rust 门控测试；前端用 jsdom + mock 后端/xterm。
- 沙箱限制：DSH 沙箱禁止 Node 的 `child_process` 使用管道捕获子进程输出（实测 `spawn EPERM`）。因此 `tools/test-remote-server.js` 在 Windows 下用内嵌 PowerShell 桥把 TCP 与 server stdin/stdout 对接（桥只搬运字节，不参与断言；生成脚本/日志在 `.tmp-build/`，git 忽略）。Linux 下该脚本回退为直接 spawn。

## 3. 产物与构建检查（A7）

| 产物 | 路径 | 大小 | SHA-256 | 执行/格式检查 |
| --- | --- | --- | --- | --- |
| Windows x64 server | `src-tauri/target/release/techwriter-server.exe` | 903,168 B | `6DD4A837A58C166317E2222057161216F357668D060BCE2940B45D740D88936E` | `techwriter-server.exe --version` → `techwriter-server 1.25.0 (protocol 1)`，exit 0；`--help` exit 0；进程 E2E 18 项全部通过 |
| Linux x64 server（musl） | `src-tauri/target/x86_64-unknown-linux-musl/release/techwriter-server` | 1,534,112 B | `FC91077B0EC2B8FFE9DD39906AF2DB6046F681CFFA1C2496381B6C006613CD7E` | 魔数 `7F 45 4C 46`（ELF）、`e_type=3`（PIE）、`e_machine=0x3E`（x86-64）、`e_phnum=10`、**无 PT_INTERP（静态链接）**；本机 WSL 无发行版，未实际执行 |

- `cargo check --all-targets --manifest-path src-tauri/Cargo.toml`：**exit 0**，`Finished dev profile ... in 13.01s`，日志中 `warning` 计数 0。
- `remote-proto`/`remote-server` 单测（独立执行）：proto **25 passed**（11 + 13 + 1 doc）、server **40 passed**（36 单测 + 4 集成），均 0 failed。
- **发布前置（不在本任务写作用域，归 t8）**：`src-tauri/resources/techwriter-server/` 目前不存在，`src-tauri/tauri.conf.json:30-33` 的 `bundle.resources` 也尚未映射 server；应用版本仍为 `src-tauri/Cargo.toml:3 version = "1.24.11"`。打包前必须把两份二进制按 `techwriter-server-windows-x64.exe` / `techwriter-server-linux-x64` 拷入资源目录并加入 resources 映射、把 app 版本与 CHANGELOG 收到 1.25.0，否则安装包内 `remote_connect` 找不到 server（A1 在发布构建上会失败）。t8 完成后建议复跑本报告 §5 的 Node 与 Rust 回归。

## 4. spec §9 验收矩阵逐项证据

| 编号 | 验收项 | 状态 | 证据 |
| --- | --- | --- | --- |
| A1 | 连接 + 平台探测 + server 上传/启动/hello | **通过（本机 ssh2 测试服务）** | 门控 E2E `remote_ssh_e2e_bootstrap_fs_term_disconnect`：SSH 认证 → `cmd /c ver` 探测 windows/x86_64 → SFTP 上传到 `/home/tester/.techwriter-server/1.25.0/techwriter-server-windows-x64.exe` → exec `"<path>" --stdio` → hello `server 1.25.0 windows/x86_64 home=C:\Users\wymve`；日志见 `.tmp-build/qa-ssh-e2e.log`（`[exec] bridge ... --stdio`、`SSH E2E: server 1.25.0 ...`）。真实 OpenSSH sshd 未执行（§7）。 |
| A2 | 协议：fs.list/stat/read/write（含冲突）、mkdir/rename/remove、exec | **通过** | `tools/test-remote-server.js` 18 项中 A2 覆盖 11 项：hello/server.info、stat、list（目录在前 + 大小写不敏感 + 绝对路径）、read（base64/size/mtime + >8 MiB `too_large`）、write（新建、基线冲突不写盘、force 覆盖、文件已删仍 conflict）、mkdir（幂等/覆盖文件 conflict）、rename（同路径 no-op）、remove（递归/IO/not_found）、exec（退出码/stdout/stderr/截断/空命令）。附加 proto 25 + server 40 单测。 |
| A3 | 终端：open/write/resize/close、data/exit、Windows 与 Unix shell | **通过（Windows 实机；Unix 未运行）** | E2E：ConPTY 首次 `ESC[6n]` → 应答 `ESC[1;1R` → `term.write` 回显 marker → `term.resize` → `term.close` → `term/exit` 带数字 code；显式 `shell: "cmd.exe"` 用例回显成功；未知终端 write/resize 报 `not_found`、close 幂等。前端 jsdom：xterm 多终端、data base64→Uint8Array、exit 标签、resize 转发、主题切换。Unix shell（`/bin/sh`）未在 Linux 实机执行。 |
| A4 | 端口转发：本地连接到远端服务，删除后断开 | **通过** | 门控 E2E：本地监听 → SSH direct-tcpip → 本机 echo 服务回显 `ping-through-forward`；停止后本地端口重新 bind 成功（端口释放）。客户端单测 `remote_forward_accept_loop_serves_and_releases_port`、`remote_forward_bind_error_is_readable_and_leaves_nothing`；前端 jsdom 转发列表/添加/端口占用错误/删除。真实远端主机未覆盖。 |
| A5 | 前端：连接→浏览→打开→编辑→Ctrl+S→远端内容变化；终端回显；转发增删 | **通过（jsdom 层）** | `tools/test-remote.js` 30/30：连接走 `remote_connect`、状态区显示 server/平台、列表/上级/刷新/转到、打开走 `remote_fs_read` 并解码、保存走 `remote_fs_write`（base64 + baseMtime/baseSize，冲突取消不覆盖、确认后 force 重试）、SFTP 降级浏览/打开/明文保存/断开、上传下载沿用 SSH、指纹 TOFU/变更阻止、双失败可读错误、终端与转发。`tools/test-remote-contract.js` 8/8 校验 spec §4 的 17 条命令在 `main.rs` 注册与 `api.js` 封装一一对应、camelCase 参数、版本一致性、xterm 本地 vendor、事件接线。**真实 GUI 窗口操作（点击/像素渲染）未执行**（t5 有手工截图，非本报告自动化证据）。 |
| A6 | 失败路径：错误密码、未知主机指纹、server 版本不匹配、平台不支持、断开后命令可读错误 | **部分覆盖（见 §7）** | 已执行：未知方法 -32601、缺参数/相对路径/空路径/坏 base64 -32602、不存在 not_found、读目录/list 文件 -32602、非法 JSON 行 -32600 且连接继续可用；term 失败路径；前端 jsdom：未知指纹弹窗 + `acceptUnknownHostKey` 重试、密钥变化阻止且不降级、双连接失败提示、server 不可用降级 SFTP；客户端单测：hello 协议/版本/平台校验（`remote_validate_hello_checks_protocol_and_version`）、平台探测拒绝不支持（`remote_detect_platform_rejects_unsupported`）、RPC 错误中文映射、断开后请求报“已关闭/重新连接”。未执行：错误密码的真实 SSH 会话、错误版本 server 进程级 E2E。 |
| A7 | 构建：Windows + Linux server 产物；cargo check；Node 回归 0 失败 | **通过（Linux 未运行）** | 见 §3、§5；Node 26 套 0 失败；cargo check/test 通过；Linux 产物通过 ELF 格式检查，本机无法执行。 |
| A8 | 安全：密码/口令不落盘；host key 变化阻止；server 路径不越界写入 | **通过（代码/单测级）** | `SshProfile`（`src-tauri/src/ssh.rs:245-260`）不含 password/key_passphrase；密码/口令只在 `SshConnectRequest`（同文件 270-287）传输；契约测试断言 profile 无密码字段。`host_key_change_is_blocked_even_with_accept_unknown`（ssh.rs:1013）验证已知指纹变化即使 `acceptUnknownHostKey=true` 也拒绝；前端 jsdom 验证阻止且不降级。`remote_abs` 把 `C:/`、`D:\`、UNC 视为绝对路径（ssh.rs:987-998，t4 修复 Windows 远端路径 bug）。`server_start_command` 拒绝引号/换行（remote.rs:1773-1780）。服务端按 spec §10 只做最低路径校验（绝对路径/非空/无 NUL），未做沙箱级渗透测试（设计即如此）。 |
| A9 | 回归：原 SFTP 上传/下载、现有 24 套 Node、编辑器本地功能 | **通过（真实 GUI 未执行）** | Node：26 套全部通过（24 套既有 + 2 套新增；其中 Remote-SSH 相关：remote 30、contract 8、server 18）。SFTP：`TECHWRITER_SSH_TEST=1 cargo test local_sftp_stack` **1 passed**（对 `.tmp-build/ssh-server` 的 SFTP 栈）；门控 E2E 也实际走 SFTP 上传 server。Rust：90 passed。真实 GUI 下编辑器本地功能未在本轮手工点验（既有 24 套 Node/jsdom 覆盖相关逻辑）。 |

## 5. 测试执行清单（命令与计数）

### 5.1 全量 Node（验收 verify 命令）

```powershell
$env:NODE_PATH="$PWD\.tools\node_modules"
Get-ChildItem tools\test-*.js | Sort-Object Name | ForEach-Object { node $_.FullName }
```

结果：**26 套全部 exit 0**（`ALL_NODE_EXIT=0`）。按各套自报通过项累计 **289 项**：

| 套件 | 通过 | 套件 | 通过 |
| --- | --- | --- | --- |
| test-calc.js | 7 | test-outline-number.js | 7 |
| test-circuit-examples.js | 12 | test-particle-field.js | 15 |
| test-collab-merge.js | 5 | test-preview-collapse.js | 6 |
| test-color-span.js | 5 | test-regmap-range.js | 12 |
| test-csv-table.js | 13 | test-remote.js | 30 |
| test-ctx-menu.js | 16 | test-remote-contract.js | 8 |
| test-edge-kind.js | 7 | test-remote-server.js | 18 |
| test-figure-list.js | 13 | test-settings-panel.js | 6 |
| test-float-fixed.js | 9 | test-table-edit.js | 12 |
| test-fpga-calc.js | 9 | test-table-resize.js | 3 |
| test-graph-palette.js | 5 | test-undo-policy.js | 9 |
| test-heading-number.js | 10 | test-viewer-persist.js | 7 |
| test-markdown-ext.js | 38 | test-mermaid-fit.js | 7 |

> 注：各套统计口径不同（PASS/通过/checks），上表为各套自报通过数；失败均为 0。

### 5.2 Rust

```powershell
# 环境略（RUSTUP_HOME/CARGO_HOME/.toolchain + TEMP=.tmp-build）
cargo check --all-targets --manifest-path src-tauri/Cargo.toml
# → exit 0，0 warning，Finished dev profile in 13.01s

cargo test --manifest-path src-tauri/Cargo.toml -- --skip changelog_save_keeps_crlf_end_to_end
# → 90 passed; 0 failed; 0 ignored; 1 filtered out; finished in 1.04s

$env:TECHWRITER_REMOTE_SSH_TEST="1"
cargo test --manifest-path src-tauri/Cargo.toml remote_ssh_e2e -- --nocapture
# → 1 passed; 0 failed（A1/A2/A3/A4 真实 SSH 链路）

$env:TECHWRITER_SSH_TEST="1"
cargo test --manifest-path src-tauri/Cargo.toml local_sftp_stack -- --nocapture
# → 1 passed; 0 failed（SFTP 回归）

cargo test --manifest-path remote-proto/Cargo.toml
# → 11 + 13 + 1 doc = 25 passed，0 failed
cargo test --manifest-path remote-server/Cargo.toml
# → 36 单测 + 4 集成 = 40 passed，0 failed
```

已知 CHANGELOG 用例（`--skip` 的那条）单独复现：**FAILED 1**，断言 `CHANGELOG.md 前提：全 CRLF`（left 787 / right 792）；`git status --porcelain CHANGELOG.md` 为空、工作区字节统计 CRLF=787 / bareLF=5，与本改动无关，属 release 侧 CHANGELOG 数据前提。

### 5.3 语法检查

`node --check` 对 `tools/test-remote-server.js`、`tools/test-remote-contract.js`、`tools/test-remote.js`、`ui/js/remote.js`、`ui/js/terminal.js`、`ui/js/api.js`、`ui/js/app.js` 全部 exit 0。

### 5.4 本轮新增/修改的测试资产（只改 `tools/`，未改产品代码）

- **新增 `tools/test-remote-server.js`（18 项）**：直接 spawn release server 的 NDJSON E2E。覆盖 §4 A2/A3/A6 的服务端侧，并检查协议卫生（stdout 全部为合法 JSON-RPC 2.0、日志只走 stderr、stdin 关闭后退出码 0）。Windows 下通过内嵌 PowerShell 桥运行（原因见 §2），Linux 下直接 spawn。
- **新增 `tools/test-remote-contract.js`（8 项）**：跨层静态契约——17 条 `remote_*` 命令注册/封装一致、camelCase 参数、三处版本一致（remote.rs / remote-server / remote-proto = 1.25.0，protocol=1）、server 平台二进制名与安装/资源路径、xterm 本地 vendor 与脚本顺序、`remote-term` 监听、SSH profile 不含密码字段。
- `tools/test-remote.js`：本轮**未修改**（既有 30 项已覆盖 spec §4/§6 的连接、浏览、打开、保存冲突、降级、终端、转发），独立运行通过。
- 未修改任何 `src-tauri/`、`remote-*`、`ui/` 产品代码。

## 6. 非阻断观察与发布前置（交 architect / release 裁决）

| 编号 | 级别 | 位置 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- | --- |
| OBS-1 | P2（非阻断） | `ui/js/remote.js`（全文无 `listen('remote-status'`）；后端事件定义 `src-tauri/src/remote.rs:64`、emit `833`、on_close `1065` | 前端未订阅 `remote-status` | 后端/SSH 意外断开时 UI 仍显示“已连接”，终端标签不会自动清理；下一次操作会收到可读错误（jsdom 已验证错误提示路径），手动断开/重连可恢复。t5 已声明该遗留。 | t7/后续硬化：订阅 `remote-status`，切状态区为断开 + `SF.terminal.closeSession(sessionId)`；非 v1 阻断。 |
| OBS-2 | 发布前置（t8 范围） | `src-tauri/resources/techwriter-server/`（缺失）、`src-tauri/tauri.conf.json:30-33`、`src-tauri/Cargo.toml:3` | server 资源未入库、resources 无映射、app 版本仍 1.24.11 | 安装包内 `remote_connect` 找不到 server，A1 在发布构建上失败；版本与 CHANGELOG 也未收口。 | t8 按 `techwriter-server-windows-x64.exe` / `techwriter-server-linux-x64` 拷入资源目录 + 加 resources 映射 + 版本/CHANGELOG 1.25.0；t9 打包后按本报告复跑 A1（至少一次真实安装包冒烟）。 |
| OBS-3 | 残余风险（环境） | `.tmp-build/ssh-server/server.js`；门控 E2E | 测试 SSH 服务为 Node ssh2，exec 的 `--stdio` 通过 TCP 桥接到测试进程内的 server，不是 sshd 真正 spawn 进程 | 真实 OpenSSH 下「sshd 自己 spawn server + 通道 stdio」语义未在本机验证；SFTP/认证/平台探测/协议行为已真实覆盖。 | 发布前在非沙箱环境用真实 OpenSSH（Windows OpenSSH 或 Linux sshd）跑一次 `remote_connect` 冒烟；t2/t4 已列为遗留。 |
| OBS-4 | 残余风险（环境） | Linux musl 产物 | 本机无 Linux/WSL 发行版，仅做 ELF 静态格式检查 | Linux server 的运行时行为（PTY、exec、路径、并发）未在本轮实机执行；协议层与 Windows 共享同一 crate。 | t9 在 Linux 机器/容器执行 `--version` + 一轮 `tools/test-remote-server.js`（脚本已支持 Linux 直接 spawn）。 |

其他覆盖缺口（非缺陷）：
- **错误密码 / 未知主机指纹的真实 SSH 会话**：ssh2 测试服务只接受固定密码；Rust 单测覆盖 host-key 判定，前端 jsdom 覆盖 TOFU/变更阻止。错误密码目前只有前端 mock 的错误展示路径。
- **server 版本不匹配 / 平台不支持的进程级 E2E**：仅客户端单测（`remote_validate_hello_checks_protocol_and_version`、`remote_detect_platform_rejects_unsupported`）；没有故意错版本的 server 二进制与不支持平台主机。
- **16 MiB 行上限 / 8 MiB 写上限的进程级验证**：proto 单测与 `fs_ops` 单测覆盖；本报告 E2E 验证了 8 MiB **读**上限与非法 JSON。
- **真实远端主机端口转发**：E2E 用本机 echo 服务作为 direct-tcpip 目标，未覆盖跨真实网络/远端服务。
- **真实 Tauri GUI**：A5 的点击、xterm 像素渲染、窗口级 Ctrl+S 未自动化；本轮以 jsdom + mock 后端、真实 server 进程/SSH 链路、真实 xterm vendor 静态检查替代，t5 另有 Edge 静态视觉核对（非本报告证据）。

## 7. 结论与放行建议

1. Remote-SSH v1 的协议、server、client、前端与已知失败路径在本轮独立验收中**无阻断缺陷**；spec §9 的 A1–A9 均有可复现证据，未执行项已在 §6 明确列出，未写成通过。
2. 同意进入 t7（契约一致性与 UX review）。OBS-1 可作为 review 的 UX 硬化项，不要求 t6 返工。
3. 发布前（t8/t9）必须完成 OBS-2 的 server 资源入库与版本收口，并在真实 OpenSSH/Linux 环境补 OBS-3/OBS-4 的冒烟；完成后建议按 §5 复跑 Node 26 套 + `cargo check/test`。
4. 已知 CHANGELOG EOL 单测失败与本次 Remote-SSH 改动无关（数据前提，`git status` 显示 CHANGELOG 未被本改动触碰），已按约定 `--skip` 并在 §5.2 记录。

## 8. 证据文件（`.tmp-build/`，git 忽略）

| 文件 | 内容 |
| --- | --- |
| `qa-cargo-check.log` | cargo check 输出（exit 0，0 warning） |
| `qa-cargo-test.log` | cargo test 90 passed / 1 filtered |
| `qa-ssh-e2e.log` | 门控 SSH E2E：上传路径、`SSH E2E: server 1.25.0 ...`、`[tcpip]`、1 passed |
| `qa-remote-server-bridge.log` | 协议 E2E 的 server stderr（启动/关闭终端/非法 JSON/退出日志，证明日志未污染 stdout） |
| `qa-remote-server-bridge.ps1` | 协议 E2E 的 TCP↔stdio 桥（测试运行时生成） |
| `qa-spawn-probe.js` | 复现 Node 管道 spawn 的 `EPERM`（说明为何使用 PowerShell 桥） |

报告与测试代码：`docs/reports/2026-12-04-remote-ssh-测试报告.md`、`tools/test-remote-server.js`、`tools/test-remote-contract.js`（均在 QA 写作用域内）。

## 9. 复审（绑定 revision）— t11

- 复审时间：2026-12-05
- 触发原因：t6 verdict 形成期间，captain 对 `ui/css/app.css` 做了换行归一化（EOL 性质），框架判定 t6 verdict 未绑定当前工作区 revision。本节点在**当前字节**上完整复跑，不新增测试、不改产品代码。
- **本 verdict 绑定当前工作区 revision**：
  - HEAD commit：`4551059e22c1829e5cc0ae0b34ff4ce5775ebfdf`（短号 `4551059`）。
  - 工作区 tracked 修改快照树（`git stash create` 后取 `^{tree}`）：`a7783840680afe4ab98c3d5987630b3ca2e5f803`。测试开始/结束两次快照 tree 相同（commit 分别为 `5312b924…`、`2383b6c7…`），证明验收期间产品字节未变化。
  - 工作区代码清单 SHA256（38 个 Remote-SSH 相关文件：tracked 修改 + 未跟踪新文件，排除 `target/` 与报告本身）：`0EB06E3906957A9AF6871135E28BC5A67803EAE94414B977D8812EF72BCB532F`；测试前后一致。
  - `ui/css/app.css`：143,223 B，SHA256 `72B65E8916B5520C26F85024BBEAC737D3EAEDFDA2AB61A61200FCD9F540F98A`；EOL 计数 CRLF=1695 / LF=262。
  - `src-tauri/target/release/techwriter-server.exe`：SHA256 `6DD4A837A58C166317E2222057161216F357668D060BCE2940B45D740D88936E`（与 §3 / t6 报告一致）。
  - `src-tauri/target/x86_64-unknown-linux-musl/release/techwriter-server`：SHA256 `FC91077B0EC2B8FFE9DD39906AF2DB6046F681CFFA1C2496381B6C006613CD7E`（与 §3 / t6 报告一致）。
- **app.css 相对 HEAD 的差异仅为追加，无样式语义变化**：
  - `git diff --numstat ui/css/app.css` → **128 增 / 0 删**；
  - `git diff --ignore-cr-at-eol --numstat ui/css/app.css` → **128 增 / 0 删**；
  - HEAD 原始字节（`git show`）：CRLF=1695 / LF=134；当前 LF=262 = HEAD LF 134 + 128，即恰好追加 128 行纯 LF，且现有行的字节未被改写（普通 diff 也是 128/0，没有 EOL 改写）；
  - 追加内容为 Remote-SSH 样式块（`remote-session*` / `remote-status` / `remote-error` / `remote-forward` / `terminal-panel` / `body.term-open` 等），无删除、无既有规则修改；
  - 说明：t6 报告未记录 app.css SHA256（只记录测试结果），故此处首次固化该 SHA；当前 EOL 计数（CRLF=1695/LF=262）与 t6 验收时本机测量值一致。
- **复跑结果（当前工作区字节）**：
  - Node：**26 套全部 exit 0，FAILED=0 / OK=26**；Remote-SSH 相关 `test-remote` **30/30**、`test-remote-contract` **8/8**、`test-remote-server` **18/18**；按各套自报通过项累计 289 项（与 t6 相同）。
  - `cargo check --all-targets`：exit 0，**0 warning**（Finished dev 0.97s）。
  - `cargo test -- --skip changelog_save_keeps_crlf_end_to_end`：**90 passed / 0 failed / 1 filtered**（1.09s）；已知 CHANGELOG EOL 用例仍为既有数据前提失败，不属于本次改动。
  - `remote-proto`：11 + 13 + 1 doc = **25 passed**；`remote-server`：36 单测 + 4 集成 = **40 passed**。
  - 门控 `remote_ssh_e2e`：**1 passed**（日志含 `[exec] bridge "...techwriter-server-windows-x64.exe" --stdio`、`SSH E2E: server 1.25.0 windows/x86_64`、`[tcpip]`；1.55s）。
  - 证据日志：`.tmp-build/qa-t11-{node,check,test,proto,server,ssh-e2e}.log`、`.tmp-build/qa-t11-appcss.diff`、`.tmp-build/qa-t11-head-app.css`。
- **未执行项**：与 §6/§7 相同——真实 OpenSSH 的 sshd spawn 语义、Linux 实机运行、真实 Tauri GUI、错误密码/未知指纹真实会话、错误版本/不支持平台的进程级 E2E、16 MiB 行上限/8 MiB 写上限进程级。本轮未新增测试代码、未改写产品代码，未把上述项写成通过。
- **复审结论：pass**。本 verdict 绑定上述当前工作区 revision（HEAD `4551059…` + snapshot tree `a7783840…`；app.css SHA256 `72B65E89…`；server SHA256 `6DD4…936E` / `FC91…CD7E`）。OBS-1～OBS-4 仍为非阻断观察；发布前置仍归 t8。
