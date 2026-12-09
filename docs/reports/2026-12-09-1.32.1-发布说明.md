# TechWriter v1.32.1 发布说明（2026-12-09）· X Server 自动开启 + 字体 + 渲染单击下跳 + 本地终端打开即退出

> 2026-12-09。3 项真机反馈修复。**已构建（`tauri build --bundles nsis` exit 0，3m18s）并已在 GitHub / Gitee 双平台发布**：
> 体积与 SHA256 为实测（§5）；tag / Release / 资产校验 / 直链 HEAD 见 §6。所有数字均来自本机 `Get-Item` / `Get-FileHash` 与平台回读，无估算。

## 1 本轮主题与用户价值

v1.32.1 全部来自 v1.32.0 的真机反馈，没有新功能，只修「让应用像 MobaXterm 一样开箱可用」的四段路：

| 用户场景 | 过去（v1.32.0） | v1.32.1 |
| --- | --- | --- |
| 连远程主机跑 GUI | 要手动 `export DISPLAY`；先连接后点 X11 就没有 DISPLAY | 应用启动即自动开内置 X Server；连接前再兜底；端口冲突顺延/复用残留 VcXsrv |
| 远端 `xterm` | `cannot load font "-Misc-Fixed-…"`（精简包删了 `fonts/`） | 随盘补回核心字体 + 显式 `-fp`，`fixed` / `6x13` 均命中 |
| 渲染视图里点一下 | 页面往下跳一段（每点一次跳一次） | 普通单击不再切换 `content-visibility`；拖选切换按锚点补偿滚动 |
| 本地终端（cmd / PowerShell） | 打开瞬间「进程已退出，退出码 1」，几乎无输出 | PowerShell 初始化加固；仍失败时自动改用另一个 shell 重开一次 |

## 2 逐项修复

### 2.1 X Server 随应用启动自动开启 + 端口冲突（`src-tauri/src/xserver.rs`、`main.rs`、`ssh.rs`、`remote.rs`）

- 应用 `setup` 即在后台线程调用 `xserver::auto_start`；Remote-SSH 连接前 `ensure_running` 再兜底（先快速判断当前端口，再复用/启动）。终端面板 X11 按钮启动时同步真实状态。
- 端口按 `6000→6019`（`:0`–`:19`）顺延；启动前发 12 字节 X11 setup 握手判断端口上是不是 X Server——是残留 `vcxsrv.exe` 就复用（停止时只按 PID 结束它），是别的程序就换端口；非 VcXsrv 的 X Server 不复用、不误杀。
- 桥接端口由 `xserver::local_port()` 动态给出，`ssh.rs` / `remote.rs` 不再写死 6000；`start` 串行化，避免自动开启与连接前 ensure 并发互相 stop。

### 2.2 随盘 X 核心字体（`src-tauri/resources/xserver/`）

- 补回 `fonts/misc`（含 `fonts.dir` / `fonts.alias`）、`fonts/TTF`、`fonts/encodings`、`bitmaps/`、`protocol.txt`、`system.XWinrc`、`.Xdefaults`、`X0.hosts` 等。
- 启动参数显式 `-fp "<dir>/fonts/misc,<dir>/fonts/TTF,built-ins"`；远端 `xterm` 报错里的完整 XLFD 也能匹配到 `12x13ja`。

### 2.3 渲染视图单击下跳（`ui/js/app.js`、`ui/css/doc-theme.css`）

- 根因：`bindSelectionCv` 在 `pointerdown` 就挂 `body.doc-selecting`，普通单击也把全部 `content-visibility` 块强制 visible；`.doc-selecting` 里的 `contain-intrinsic-size:none` 又清掉记忆尺寸，于是每点一次就在「占位高度↔真实高度」之间跳一次。
- 修复：只有拖选（移动 >4px）或键盘非空选区才挂起；切换时以按下处元素为锚点，按 `getBoundingClientRect().top` 位移反向补偿 `scrollTop`（scroll anchoring 已补偿时只补残差）；CSS 只转 `content-visibility:visible`，保留 `contain-intrinsic-size` 记忆尺寸。

### 2.4 本地终端打开即退出（`src-tauri/src/local_term.rs`、`ui/js/terminal.js`）

- 加固 PowerShell 的 UTF-8 初始化：两句赋值各自 `try{}catch{}`，控制台句柄不可用（个别机器 / ConPTY 版本）时最坏只退回非 UTF-8，不再启动期退出 1。
- 前端兜底：本地终端「3s 内 + 零输出 + 非 0 退出」自动改用另一个白名单 shell（cmd ↔ PowerShell）重开一次并 toast；`fallbackTried` 保证只兜底一次，远程终端不触发。退出提示附带 shell 名与「可在终端菜单改用 X」。

## 3 验证

以下计数全部来自本轮实际命令输出，未沿用 1.32.0 的任何数字：

| 项 | 命令 | 结果 |
| --- | --- | --- |
| Node 全量 | `tools/run-static-regression.ps1` | exit 0；`TOTAL=44 PASS=44 FAIL=0 TIMEOUT=0` |
| 划词/CV 专项 | `node tools/test-selection-cv.js` | 8/8（单击不挂起、4px 阈值、锚点补偿、CSS 不清空 intrinsic-size） |
| X11 静态 | `node tools/test-x11-forward.js` | 12/12（动态端口、启动自动开启、探测复用、字体路径） |
| 本地终端兜底 | `node tools/test-local-term-fallback.js` | 4/4（初始化 try/catch、零输出兜底、只兜底一次、远程不触发） |
| Rust 静态 | `cargo check --all-targets` | exit 0；warning 0 / error 0 |
| Rust 单测 | `cargo test --bin tech-writer`（按既有口径跳过 1 条） | **113 passed / 0 failed / 7 ignored** |
| 真实 PTY | `cargo test ... local_term::tests::pty_ -- --ignored` | **6/6**（真实 cmd/PowerShell 打开、UTF-8、exit 3、kill、shutdown） |
| X11 真机协议 | 随盘 VcXsrv 1.20.14 + `-fp` + Python 最小 X11 客户端 | `setup_status=1`；`ListFonts("fixed")=1`；`ListFonts("6x13")=1`；完整 XLFD 命中 `12x13ja` |

## 4 兼容性、已知限制与遗留

- 6000 上是**非 VcXsrv** 的 X Server 时，内置 X Server 顺延端口、不复用该外部服务器。
- VcXsrv 以 `-multiwindow -ac -listen tcp` 运行，TCP 监听在 `0.0.0.0`（X11 转发依赖 `-ac` 放行 sshd 生成的 cookie）。这是既有行为；网段不可信时建议用 Windows 防火墙限制 6000–6019 入站。
- X11 转发仍依赖远端 sshd `X11Forwarding yes`；被拒时连接与终端正常，只是没有 DISPLAY（状态条显示「X11 被拒」）。
- 本地终端兜底是「症状级」保障：目标机 PowerShell 被彻底拦截时会自动落到 cmd；若两个 shell 都失败，`sf-desk.log` 里 `local-term: spawn …` / `local-term: exit … code=1` 可继续定位。
- 便携包条目数由 1248 增至 **1832**（新增 `fonts/` 等 X 核心字体资产），安装版体积 36.6 MB → 43.65 MB；属预期变化。
- 渲染视图滚动几何在 jsdom 只能验证接线，真机 WebView2 建议点一次确认（机制上单击已不产生任何布局切换）。

## 5 产物（已构建，2026-12-09）

构建：`npx --yes @tauri-apps/cli@2 build --bundles nsis` → **exit 0**，`Finished release profile in 3m 18s`，编译 `tech-writer v1.32.1`。体积为 `Get-Item`、SHA256 为 `Get-FileHash -Algorithm SHA256` 实测：

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.32.1_x64-setup.exe` | 43,654,280 B | `FB2319B225E2589520A9D9681C7B41B40B450080296FDB72D49D898A24386EA1` |
| `TechWriter_1.32.1_x64-portable.zip` | 51,726,039 B | `B52A0935C6581C5083980D424E51E048AFCB434B50C7B3A3701621B799CB12E3` |
| `SHA256SUMS-v1.32.1.txt` | 284 B | `D5595378995AFC89E51A0FF91216199FFE9C6EA5727E2F3AD4E7CBBDC3DE1906` |
| `tech-writer.exe`（便携包内） | 36,902,912 B | `D9B4FE6FEAC8C63D42E037BF522100A09E22FBE163C1A18A1C9DBCF1DFE766C3` |

打包口径与 1.32.0 一致：setup 取 `src-tauri\target\release\bundle\nsis\TechWriter_1.32.1_x64-setup.exe`；便携包 = `tech-writer.exe` + `README.md` + `ai-tools` / `billion-context` / `techwriter-server` / `xserver` 四个资源目录，**1832 个条目**（字体资产使条目数增加）；`SHA256SUMS-v1.32.1.txt` 三行、大写哈希 + 两个空格 + 文件名，已逐条回算校验一致。

复现命令（仓库根目录）：

```powershell
node npx-cache\...\@tauri-apps\cli\tauri.js build --bundles nsis   # 或 npx --yes @tauri-apps/cli@2 build --bundles nsis
Compress-Archive -Path .tmp-build\portable-1.32.1\* -DestinationPath dist\TechWriter_1.32.1_x64-portable.zip -Force
Get-Item dist\TechWriter_1.32.1_x64-*
Get-FileHash dist\TechWriter_1.32.1_x64-*, src-tauri\target\release\tech-writer.exe -Algorithm SHA256
```

## 6 发布记录（2026-12-09，双平台已发布）

- **提交与 tag**：feat 提交 `3878aa4`（589 文件，含字体资产）→ 轻量 tag `v1.32.1`；Gitee（origin）与 GitHub 均已推送 `main` 与 tag（`ls-remote` 校验 3878aa4 / v1.32.1）。
- **GitHub 已发布**：<https://github.com/xydd945/TechWrite/releases/tag/v1.32.1>；3 个资产 `state=uploaded`，`size` / `digest` 与本机实测逐项一致（setup 43,654,280 B / `fb2319b2…`、portable 51,726,039 B / `b52a0935…`、sums 284 B / `d5595378…`）。
- **Gitee 已发布**：Release id **1426284** → <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.32.1>；安装版（attach 4057498）、校验文件（4057489）、便携包（4057499）上传均 HTTP 201，`size` 与本地一致（43,654,280 / 284 / 51,726,039 B），该 Release 附件合计 95,380,603 B（91.0 MiB）。
- **Gitee 配额轮转**：附件总额 984.3 MiB / 1 GiB，首次上传返回 HTTP 400「文件大小已超出仓库附件配额：1 GB」。按既有做法（旧版大包以 GitHub 为主、Gitee 保留最近版本）依次删除最老三版便携包：`TechWriter_1.29.0_x64-portable.zip`（attach 4037230，31,047,185 B）、`TechWriter_1.30.1_x64-portable.zip`（4051176，42,599,416 B）、`TechWriter_1.30.2_x64-portable.zip`（4051363，42,599,553 B），均 HTTP 204，合计释放 116,246,154 B；三版安装版与 SHA256SUMS 保留，便携包仍可从 GitHub 下载。释放后 setup / portable 重传 **HTTP 201**。
- **双平台 6 条直链全部 HTTP 200**，`Content-Length` 与本地逐字节一致：`TechWriter_1.32.1_x64-setup.exe` 43,654,280 B、`TechWriter_1.32.1_x64-portable.zip` 51,726,039 B、`SHA256SUMS-v1.32.1.txt` 284 B（GitHub + Gitee 各 3 条）。注：`references/verify-links.mjs` 按 `SHA256SUMS-<ver>.txt` 拼名，本轮实际资产名带 `v`（`SHA256SUMS-v1.32.1.txt`），该一条由等价脚本单独 HEAD 校验 200/284 B。
- **网络备注（如实记录）**：本轮 GitHub HTTPS（443）推送与 `gh` API 均直连可用，未使用 `references/ssh-wrap.rs` 的 SSH 固定 IP 方案；Gitee API 继续用 Node `fetch`（PS 5.1 TLS / curl schannel 在本机不可用）。`site/` 未动，下载页数据移交 `dist/release-assets-1.32.1.json`（`node site/check-data.js` 由下游环节执行）。

## 7 版本口径与写作用域自检

- 版本三处一致：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.32.1`；`ui/js/app.js` 的 `appVersionLabel` = `v1.32.1`；`Cargo.lock` 随构建刷新。
- 写作用域：本轮 feat 提交含 `src-tauri/src/**`、`ui/**`、`tools/test-*.js`、`docs/reports/**`、资源字体与 `README`/`CHANGELOG`；`site/**` 未动，下载页数据移交 `dist/release-assets-1.32.1.json`。
- 技能依据：`docs/skills/techwriter-release-publish.md`（双平台发布流程），按其 §1–§9 执行。
