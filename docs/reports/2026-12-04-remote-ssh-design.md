# Remote-SSH 设计契约（v1.25.0）

> 目标：把当前「SFTP 文件级远程」升级为 VS Code Remote-SSH 形态：SSH 连接后自动安装/启动远端 `techwriter-server`，通过 SSH exec 通道承载远端工作区文件操作、远端终端（PTY）与端口转发。
>
> 参考 VS Code Remote-SSH 的**架构与行为**（本地 UI + 远端 server + SSH 隧道），代码为独立实现，不复制 VS Code 源码；VS Code 为 MIT，仅作设计参考。

## 1 范围

v1 必须完成：

1. 连接 SSH 远端后自动检测平台，上传并启动 `techwriter-server`，握手校验协议版本。
2. 远端工作区：目录浏览、读/写（冲突检测）、新建目录、重命名、删除、一次性 exec（供 git 等使用）。
3. 远端终端：PTY、多终端、输入/输出/resize/关闭，xterm.js 渲染。
4. 端口转发：本地监听 → 远端 host:port（复用 russh direct-tcpip），可增删查。
5. 面板与状态：连接状态、server 版本、断开/重连；服务器不可用时降级回现有 SFTP 浏览/编辑。
6. Windows x64 + Linux x64 两份 server 二进制，随安装包分发。
7. 复用现有 SSH 配置、密码/私钥认证、主机指纹校验与凭据不落盘策略。

v1 不做：远端扩展/LSP/调试、Remote-Containers/WSL、多根工作区、远端 AI sidecar、文件系统实时 watch（用轮询/手动刷新）。

## 2 架构

```
[ui/js/remote.js + ui/js/terminal.js (xterm)]
        │ Tauri invoke / events
[src-tauri/src/remote.rs] ── SSH exec channel (NDJSON JSON-RPC) ──> [techwriter-server]
        │                                                              ├─ fs.*
[src-tauri/src/ssh.rs]  auth / host key / SFTP(upload·download·bootstrap) ├─ term.*
        │                                                              └─ exec
   russh Handle ─────────────────────────────────────────────────────────┘
```

- `remote-proto/`：协议类型与 NDJSON 编解码，供 client 与 server 共用。
- `remote-server/`：独立 crate，产出 `techwriter-server[.exe]`，**不依赖 tauri**，可交叉编译 Linux。
- `src-tauri/src/remote.rs`：连接/bootstrap/RPC 客户端/终端/端口转发；复用 `ssh.rs` 的认证与 host key。
- 传输：SSH exec channel 的 stdio；NDJSON（每行一个 JSON，UTF-8）；单行 ≤ 16 MiB，二进制内容 base64 分块或限 8 MiB。
- 服务端为短生命周期进程：随 SSH exec channel 存活，断开即退出；重连时重新拉起。

## 3 协议 v1

启动：`techwriter-server --stdio`。首行必须输出 hello：
```json
{"jsonrpc":"2.0","method":"server/hello","params":{"protocol":1,"version":"1.25.0","platform":"windows","arch":"x86_64","home":"C:\\Users\\u"}}
```
请求/响应：`{"jsonrpc":"2.0","id":"1","method":"fs.list","params":{...}}` → `{"jsonrpc":"2.0","id":"1","result":...}` 或 `{"jsonrpc":"2.0","id":"1","error":{"code":-32000,"message":"...","data":{"kind":"io"}}}`。
通知：`{"jsonrpc":"2.0","method":"term/data","params":{"termId":"t1","data":"<base64>"}}`。

方法（参数全部为对象；路径为远端绝对路径）：

| method | params | result |
| --- | --- | --- |
| `server/info` | `{}` | `{version,protocol,platform,arch,home}` |
| `fs.stat` | `{path}` | `{path,isDir,size,mtime}` |
| `fs.list` | `{path}` | `[{name,path,isDir,size,mtime}]`，目录在前、名不区分大小写排序 |
| `fs.read` | `{path}` | `{content,size,mtime}`（base64；>8 MiB 报错） |
| `fs.write` | `{path,content,baseMtime?,baseSize?,force?}` | `{conflict:false,mtime,size}`；若 `base*` 不匹配且 `force!=true` 返回 `{conflict:true,mtime,size}` 不写盘 |
| `fs.mkdir` | `{path}` | `{}`（已存在且是目录视为成功） |
| `fs.rename` | `{from,to}` | `{}` |
| `fs.remove` | `{path,recursive?}` | `{}` |
| `exec` | `{command,maxBytes?}` | `{code,stdout,stderr}`（退出码/输出；输出上限 1 MiB） |
| `term.open` | `{cols,rows,shell?}` | `{termId}` |
| `term.write` | `{termId,data}`（base64） | `{}` |
| `term.resize` | `{termId,cols,rows}` | `{}` |
| `term.close` | `{termId}` | `{}` |

错误码：`-32600` 非法请求、`-32601` 未知方法、`-32602` 参数错误、`-32000` IO、`-32001` 冲突/权限。

终端事件：`term/data`（base64）、`term/exit`（`{termId,code}`）。`term.open` 时服务端按平台选 shell：Windows 默认 `powershell.exe -NoLogo`，Unix 用 `$SHELL`，回退 `/bin/bash`；通过 portable-pty 建 PTY。

## 4 Tauri 命令与事件

| 命令 | 参数 | 返回 |
| --- | --- | --- |
| `remote_connect` | `request`（复用现有 SSH 字段 + `acceptUnknownHostKey`） | `{sessionId,home,serverVersion,platform,arch,hostFingerprint}` |
| `remote_disconnect` | `sessionId` | `{}` |
| `remote_fs_list` | `sessionId,path` | 同协议 |
| `remote_fs_stat` / `remote_fs_read` / `remote_fs_write` / `remote_fs_mkdir` / `remote_fs_rename` / `remote_fs_remove` | `sessionId,...` | 同协议 |
| `remote_exec` | `sessionId,command` | 同协议 |
| `remote_term_open` | `sessionId,cols,rows,shell?` | `{termId}` |
| `remote_term_write` | `sessionId,termId,data`（base64） | `{}` |
| `remote_term_resize` | `sessionId,termId,cols,rows` | `{}` |
| `remote_term_close` | `sessionId,termId` | `{}` |
| `remote_forward_add` | `sessionId,localPort,remoteHost,remotePort` | `{ruleId}` |
| `remote_forward_remove` | `sessionId,ruleId` | `{}` |
| `remote_forward_list` | `sessionId` | `[{ruleId,localPort,remoteHost,remotePort}]` |

事件：`remote-term`（`{sessionId,termId,kind:"data"|"exit",data?,code?}`）、`remote-status`（`{sessionId,state:"connected"|"disconnected",reason?}`）。前端用 `@tauri-apps/api/event` 或 `window.__TAURI__.event.listen`（与现有写法一致）。

## 5 Bootstrap 约定

1. `remote_connect` 走现有 `ssh.rs` 认证（密码/私钥、TOFU 指纹、known_hosts）。
2. 平台探测：exec `cmd /c ver` 成功且含 `Windows` → windows/x64；否则 exec `uname -s -m` → linux/x86_64。其它平台明确报错「暂不支持」。
3. server 上传：`~/.techwriter-server/<version>/techwriter-server[.exe]`（SFTP 写文件；Unix `chmod 0o755`，失败则 exec `chmod +x`）。
4. 启动命令：Windows `"<path>" --stdio`；Linux `"<path>" --stdio`（先 chmod）。
5. 读首行 hello，校验 `protocol==1` 与 `version`；不匹配给出可读错误。
6. 同一 SSH 连接保留 SFTP 子系统，供下载/上传与 bootstrap 复用；断开时清理全部终端/转发/服务端通道。

## 6 前端交互

- 远程面板：连接列表 → 连接后显示远端树（agent `fs.list`）、路径栏、上传/下载（沿用 SFTP）、刷新；顶部显示 `user@host · server vX`。
- 编辑器：远端文件仍开 `remote://<sessionId><path>` 标签，读写改走 `remote_fs_*`；冲突提示与现有逻辑一致。
- 终端：底部「终端」面板（无标签时隐藏），支持多终端、`+` 新建、关闭、resize；xterm.js 从 `ui/vendor/xterm/` 加载，主题跟随 `data-theme`。
- 端口转发：面板内小节，本地端口 + 远端 host:port，添加/删除，显示运行状态。
- 降级：`remote_connect` 失败或 server 握手失败时，提示原因并允许继续用 SFTP 浏览/编辑（现有路径不删）。

## 7 文件布局与写作用域

| 路径 | 归属 |
| --- | --- |
| `remote-proto/`、`remote-server/`、`src-tauri/Cargo.toml` | server-dev |
| `src-tauri/src/remote.rs`、`src-tauri/src/ssh.rs`、`src-tauri/src/main.rs` | client-dev |
| `ui/js/remote.js`、`ui/js/terminal.js`、`ui/js/api.js`、`ui/js/app.js`、`ui/index.html`、`ui/css/app.css`、`ui/vendor/xterm/` | frontend-dev |
| `tools/test-*.js`、测试报告 | qa |
| `src-tauri/resources/techwriter-server/`、`src-tauri/tauri.conf.json`、README/CHANGELOG/发布说明/site/dist | release |

## 8 构建

```powershell
# Windows server
cargo build --release --manifest-path remote-server/Cargo.toml --target-dir src-tauri/target
# Linux server（rust-lld，已验证可用）
$env:CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER="rust-lld"
cargo build --release --manifest-path remote-server/Cargo.toml --target-dir src-tauri/target --target x86_64-unknown-linux-musl
# 产物拷到 src-tauri/resources/techwriter-server/：techwriter-server-windows-x64.exe / techwriter-server-linux-x64
```

本机 cargo 已配置本地 sparse 代理 + `offline = true`（`.toolchain/cargo/config.toml`，git 排除），现有依赖可离线构建；**新增 Rust crate 需临时把 offline 改 false 并启动 `.tmp-build/crates-proxy.js`**。

## 9 验收矩阵

- A1 连接 + 平台探测 + server 上传/启动/hello。
- A2 协议：fs.list/stat/read/write（含冲突）、mkdir/rename/remove、exec。
- A3 终端：open/write/resize/close、data/exit 事件、Windows 与 Unix shell。
- A4 端口转发：本地连接能到远端服务，删除后断开。
- A5 前端：连接→浏览→打开→编辑→Ctrl+S→远端内容变化；终端输入回显；转发增删。
- A6 失败路径：错误密码、未知主机指纹、server 版本不匹配、平台不支持、断开后命令报可读错误。
- A7 构建：Windows + Linux server 产物；`cargo check`；Node 回归 0 失败。
- A8 安全：密码/口令不落盘；host key 变化阻止连接；server 路径不越界写入。
- A9 回归：原 SFTP 下载/上传、现有 24 套 Node 测试、编辑器本地功能不受影响。

## 10 t1 交付补充（已实测，client/frontend/qa 必须遵守）

- `mtime` 为 Unix 秒（u64，0 表示未知），与现有 SFTP 层一致；所有 `path` 必须是远端绝对路径，客户端负责把 `~/x`、相对路径解析到 home。
- hello 是**通知**：用 `remote_proto::read_hello` 读取并校验 `protocol==1`；`ExecResult` 额外含 `truncated` 字段。
- `term/data` 的 `data` 为 base64；`term/exit` 带 `code`。
- **ConPTY 光标握手**：term 启动依赖终端回应 `ESC[6n`（xterm.js 会自动回 `ESC[row;colR`，已核对 vendor 版本含 deviceStatus case 6）。自研终端/测试桩必须回应，否则 shell 不启动。
- `exec` 在 server 侧**同步、无超时**，长命令会阻塞同一连接后续请求：client 必须加请求超时；长任务建议走终端或独立连接。
- `exec` 输出为 UTF-8 lossy（中文 Windows GBK 输出可能出现替换字符）；`term.open` 的 `shell` 参数按空白切分。
- server 只做最低路径校验（绝对路径、非空、无 NUL），权限等同 SSH 用户；客户端不得把用户输入拼进 shell 命令启动 server（用参数化 exec）。

## 11 提交范围（release 任务）

`git add` 仅以下路径（严禁 `-A`，工作区存在其它会话未跟踪文件）：
`remote-proto remote-server src-tauri/src src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json src-tauri/resources/techwriter-server ui tools docs/reports site README.md CHANGELOG.md dist`（`dist` 按仓库策略是否入库由 release 按既有流程决定；安装包/zip 可只进 Release 资产）。

