# TechWriter v1.32.0 发布说明（2026-12-09）· 文档体检 7 类 + SystemRDL 导出 + 浮窗恢复 + 终端锁分层

> 2026-12-09。3 项前端 + 1 项后端。**已构建（`tauri build --bundles nsis` exit 0，3m36s）并已在 GitHub / Gitee 双平台发布**：
> 体积与 SHA256 为实测（§5），tag / Release / 资产校验 / 直链 HEAD 见 §6；所有数字均来自本机 `Get-Item` / `Get-FileHash` 与平台回读，无估算。

## 1 本轮主题与用户价值

目标用户仍是 FPGA / 数字电路工程师。本轮四项都在补「交付前最后一段路」的缺口：

| 用户场景 | 过去 | v1.32.0 |
| --- | --- | --- |
| 交付件里的 `[文字](#id)` 点了没反应 | 只能肉眼逐个点；体检只查 `/ref{}` 断链 | 文档体检多出第 7 类「内部链接失配」，一屏列出失配与重复定义 |
| 寄存器要交给 SoC / 验证 / 软件侧 | 只有 Markdown / HTML / Excel / C / Verilog / UVM RAL | 多一个 `SystemRDL(.rdl)` 出口，直接进 PeakRDL 等 RDL 工具链 |
| 关掉的浮窗想按原位摆回来 | 只能回到停靠网格，位置重摆 | 「面板 ▾」勾回即回关闭前的浮态与位置（会话内一步 undo） |
| 一条终端卡住（长输出 / 交互式子进程） | 其它终端的新建、输入、缩放、关闭与关窗一起被拖住 | 锁分层后互不牵连（P1-01，架构级） |

## 2 逐项功能与修复

对应 `docs/reports/2026-12-09-1.32.0-需求规格.md` §D 的 D.1–D.4，验收依据同文件 §E.1（A1–A22）。

### D.1 文档体检第 7 类「内部链接失配」（前端 ①｜`ui/js/markdown.js`、`ui/js/app.js`）

- 体检从 6 类扩到 7 类，新增两类命中：`[文字](#id)` 指向渲染后不存在的锚点；同一锚点被重复定义。
- 合法落点只认渲染后真实存在的 id：标题 id（含重名 `-2` / `-3` 后缀、空标题 `section-N`）、`[[anchor:id|…]]` / `[[n:id|…]]`、`{#id}`、`regmap` 的 `reg:NAME`；行内代码、围栏代码块与图片里的 `#` 不计。
- 第 7 组**只在有命中时**出现，既有 6 组的分组数与条数不变（`tools/test-health-report.js` 的「恰好 6 个分组」断言原样通过）；「复制清单」含第 7 组且条数与显示一致。
- 文案同步：体检入口 `title` 与对话框说明改为「体检 7 类」，全仓 `体检 6 类` 0 命中。

### D.2 regmap → SystemRDL 2.0 片段导出（前端 ②｜`ui/js/regmap.js`、`ui/js/app.js`、`ui/css/app.css`）

- 寄存器面板「代码」分组新增第 6 个按钮 `SystemRDL(.rdl)`，照 1.27 UVM RAL 先例**运行时注入**（不改 `ui/index.html`）；导出走既有「写新文件」通道：生成 `<文档名>-系统RDL.rdl`，源 `.md` 不动。
- 结构：`addrmap` / `reg` / `field` 三级 + `regwidth`、`reset`、`desc`、`@ 0x…` 偏移；位区间写 `[hi:lo]`，与位域图 `coverage.segments` 全等。
- access 白名单 `RW` `RO` `WO` `W1C` `W1S` `W1T` `W0C` `W0S` `W0T`；未识别原值按 `RW` 生成 + 行尾注原值 + 文件头汇总处数；缺 `base` / `offset` / 字段名只写注释，不猜值。
- 幂等：同一份寄存器定义连续导出两次逐字节相同；产物中 `undefined` / `NaN` / `null` 0 命中。
- UX-V1：`.reg-code-menu` 增滚动（6 项后矮面板不裁末项，240–460px 不横向滚动）。

### D.3 浮窗关闭后恢复浮态与位置（前端 ③｜`ui/js/dock.js`）

- 计算器 / AI 助手 / 终端 / 参考浮窗关闭后，工具条「面板 ▾」勾回该面板 → 回关闭前的浮动位置与尺寸（会话内单步 undo，记录消费后清空）。
- 重置布局、退出停靠、切换预设都清记录；**第 4 个浮窗被自动收回时不写记录**；停靠布局持久化 schema 仍是 **v7**，不迁移已有用户布局。
- toast 文案同时保留既有子串「回到停靠网格」与新增「恢复浮窗」语义（`tools/test-float-ux.js` 的 D1.9a 原样通过，未改 `tools/`）。

### D.4 本地终端锁分层（后端 ①｜`src-tauri/src/local_term.rs`，P1-01）

- 根因：四个 `local_term_*` 命令在 `spawn_blocking` 内先拿同一把全局锁，再在锁内 `open` / `write+flush` / `resize` / `TerminateProcess` / 关闭 ConPTY；`shutdown_all` 与 `Drop` 同锁 ⇒ 单条终端卡在 PTY 背压即拖住全部。
- 修复：拆成「全局表锁（只保护 `next_id` + 表项增删）」+「每终端 io 锁 / killer 锁」；阻塞 IO 与 kill 全在锁外，`shutdown_all` / `Drop` 锁外逐条收尾；关闭仍幂等。
- 不变量：命令仍 4 个、`generate_handler!` 仍 **108** 条、无新依赖、签名无 diff、无 `try_lock`、无后台线程。
- 验收口径：`local_term_close` ≤ 2s 返回；其后 `write` / `resize` / 再 `close` 明确返回「本地终端不存在或已关闭」；关窗 ≤ 10s 无残留（**真机项本轮未验**，见 §4）。

## 3 验证

以下计数全部取自独立验收报告 [`docs/reports/2026-12-09-1.32.0-测试报告.md`](2026-12-09-1.32.0-测试报告.md)（qa，verdict = pass，0 阻断缺陷）：

| 项 | 命令 | 结果 |
| --- | --- | --- |
| Node 全量 | `powershell -NoProfile -ExecutionPolicy Bypass -File tools/run-static-regression.ps1` | exit 0；`TOTAL=43 PASS=43 FAIL=0 TIMEOUT=0` |
| 停靠 DOM | `node tools/test-dock-dom.js` | 28/28 |
| 浮窗 UX | `node tools/test-float-ux.js` | 28 pass / 0 fail / 0 skip（D1.9a 原样通过） |
| UI 打磨 | `node tools/test-ui-polish.js` | 48 pass / 0 fail / 4 skip |
| 语法 | `node --check` × `markdown.js` / `app.js` / `regmap.js` / `dock.js` | 4× exit 0 |
| Rust 静态 | `cargo check --all-targets` | exit 0；warning 0 / error 0 |
| Rust 单测 | `cargo test -- --skip changelog_save_keeps_crlf_end_to_end` | 108 passed / 0 failed / 7 ignored / 1 filtered |
| 真 PTY | `cargo test local_term::tests::pty_ -- --ignored` | 6 passed / 0 failed |
| 独立复核 | qa 自写工作区外脚本（`qa-d1/d2/d3`） | 26/26、19/19、26/26 |

- 逐项判据：A1–A10、A12–A18、A21–A22 PASS；D.1 夹具 2 失配 + 1 重复、真实文档 0 误报；D.2 结构计数全等 + 逐字节幂等；D.3 jsdom 记录 rect `{464,284,720,460}` 精确复用；D.4 9 处全局表锁取得点逐处核对 0 阻塞 IO/kill。
- 本轮**不改 `tools/**`**（队长裁决 R-1.32.0-001）：实施方与 qa 一律用工作区外临时脚本，永久断言脚本（`test-health-link-issues.js`、`test-regmap-systemrdl.js`、`test-float-ux.js` 的 D.3 四条新断言）转 1.33.0。

## 4 兼容性、已知限制与遗留

**兼容性**

- 停靠布局持久化 schema **v7 不变**，不迁移用户布局；D.3 的恢复记录只在会话内有效。
- 无新增 Tauri 命令（仍 108 条）、无新增依赖、无网络变更；`ui/index.html` 与 `ui/vendor/**` 未改。
- 导出是**增量**：既有 5 种寄存器导出（Markdown / HTML / Excel / C / Verilog / UVM RAL）行为不变。

**已知限制（本轮如实登记，不阻断）**

1. `{#id}` 经当前渲染器不产生独立 DOM id，`[文字](#id)` 属**已知漏报**（1.33.0 二者择一收口；见规格 §F.2-9）。
2. `-N` 别名容忍会放过 `SpaceFibre…md:884` 的 `#管理信息库-1` 这 1 条真实断链（转 1.33.0）。
3. `docs/example/` 两份真实文档本身存在 3 处悬空锚点（示例资产问题，非产品缺陷）；qa 已把「§E.1-A3 写 0 条」记为判据勘误，建议 pm 登记 `R-1.32.0-003`。
4. 真机 GUI 项**本轮未验**：`*.rdl` 端到端生成、三档面板宽目视、关窗 ≤10s 无残留、100ms 级帧指标、1280×800 浮窗恢复——需 GUI/WebView2 环境（测试报告 §5 U1–U5）。
5. 回归项 `RENDER-SCROLL-2026-12-07` 仍 OPEN（须 2026-12-14 前补验；截至本轮未逾期）。

**遗留（转下轮）**

- F.1-13：永久测试资产（3 个断言脚本）落地，需先把 `tools/**` 纳入某角色 inScope。
- F.2-2：体检入口可发现性（图表面板头按钮在默认隐藏时不可见，右键入口始终可用）——本轮**未**声称已解决，README 保留该边界。
- F.2-9 / E-2：`{#id}` 口径与 `-N` 别名漏报的收口方案（1.33.0 二者择一）。

## 5 产物（已构建，2026-12-09）

构建：`npx --yes @tauri-apps/cli@2 build --bundles nsis` → **exit 0**，`Finished release profile in 3m 36s`，编译 `tech-writer v1.32.0`。体积为 `Get-Item`、SHA256 为 `Get-FileHash -Algorithm SHA256` 实测：

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.32.0_x64-setup.exe` | 36,617,960 B | `08633E161E0AE29520C76015F9C49451B3017B87B0424D50F0C22DFB886BD978` |
| `TechWriter_1.32.0_x64-portable.zip` | 42,626,187 B | `FF2EE46CD3556BF0F4F835DA47A657598B612C66E8A02C5BA3CD67A888C6DB40` |
| `tech-writer.exe`（zip 内） | 36,872,704 B | `FAC17218ECD3B8EAF521C8670E749DB97CC72ADD73FBC9C60D5E58821F53508F` |
| `SHA256SUMS-v1.32.0.txt` | 284 B | `40B726CF973E33D46EA2A45B7C0A7D476D465680ECE61B1DE1B42020E220CCEB` |

打包口径与 1.31.3 完全一致：setup 取 `src-tauri\target\release\bundle\nsis\TechWriter_1.32.0_x64-setup.exe`；便携包 = `tech-writer.exe` + `README.md` + `ai-tools` / `billion-context` / `techwriter-server` / `xserver` 四个资源目录，**1248 个条目**（与 1.31.3 包同构）；`SHA256SUMS-v1.32.0.txt` 三行、大写哈希 + 两个空格 + 文件名（与 1.31.3 同格式），已逐条回算校验一致。

复现命令（仓库根目录，PowerShell；本机工具链在仓库 `.toolchain`，先设环境变量）：

```powershell
$root = 'C:\Users\wymve\Desktop\tech-writer'
$env:RUSTUP_HOME = "$root\.toolchain\rustup"; $env:CARGO_HOME = "$root\.toolchain\cargo"
$env:Path = "$env:CARGO_HOME\bin;$env:Path"; $env:TEMP = "$root\.tmp-build"; $env:TMP = $env:TEMP

cargo build --release --manifest-path src-tauri\Cargo.toml
npx --yes @tauri-apps/cli@2 build --bundles nsis
Compress-Archive -Path src-tauri\target\release\tech-writer.exe -DestinationPath TechWriter_1.32.0_x64-portable.zip -Force

Get-Item .\TechWriter_1.32.0_x64-setup.exe, .\TechWriter_1.32.0_x64-portable.zip | Select-Object Name, Length
Get-FileHash .\TechWriter_1.32.0_x64-setup.exe, .\TechWriter_1.32.0_x64-portable.zip, .\src-tauri\target\release\tech-writer.exe -Algorithm SHA256
```

- 构建已把 `src-tauri/Cargo.lock` 的 `tech-writer` 版本行从 `1.31.3` 刷成 `1.32.0`（版本收口不手改 lock，由 cargo 刷新；该改动随发布提交）。
- 上表数值是本轮实测，没有沿用 1.31.3 的任何数字；同机对照：1.31.3 为 setup 36,615,047 B / portable 42,621,315 B。

## 6 发布记录（2026-12-09，双平台已发布）

- **GitHub 已发布**：tag `v1.32.0` → <https://github.com/xydd945/TechWrite/releases/tag/v1.32.0>；3 个资产 `state=uploaded`，`size` / `digest` 与本机实测逐项一致（setup 36,617,960 B / `08633e16…`、portable 42,626,187 B / `ff2ee46c…`、sums 284 B / `40b726cf…`）。
- **Gitee 已发布**：Release id **1426213**（创建 HTTP 201）→ <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.32.0>；安装版（attach 4057185）、校验文件（4057187）、便携包（4057195）上传均 HTTP 201，`size` 与本地一致（36,617,960 / 284 / 42,626,187 B）。
- **Gitee 配额轮转**：附件配额 1 GB 触顶，便携包首次上传返回 HTTP 400「文件大小已超出仓库附件配额：1 GB」。按既有做法（旧版大包以 GitHub 为主、Gitee 保留最近版本）**只删除最老两版的便携包**：`TechWriter_1.28.0_x64-portable.zip`（attach 4032935）、`TechWriter_1.28.1_x64-portable.zip`（attach 4034804），均 HTTP 204，释放约 59.2 MiB；两版的安装版与 SHA256SUMS **保留**，便携包仍可从 GitHub 下载。释放后便携包重传 **HTTP 201**。
- **双平台 6 条直链全部 HTTP 200**，`Content-Length` 与本地逐字节一致：`TechWriter_1.32.0_x64-setup.exe` 36,617,960 B、`TechWriter_1.32.0_x64-portable.zip` 42,626,187 B、`SHA256SUMS-v1.32.0.txt` 284 B（GitHub + Gitee 各 3 条）。
- **网络备注（如实记录）**：本机 `github.com:443` 不可达（DNS 污染 + 连接重置），GitHub 侧改用 `ssh://git@<GitHub IP>` 推送（22 端口可用，认证回显 `Hi xydd945!`）；`gh` 走 `api.github.com` 正常。Gitee 侧 PowerShell 5.1 的 `Invoke-RestMethod` 与 `curl.exe` 均遇 TLS 故障（`SEC_E_NO_CREDENTIALS`），最终用 Node `fetch` 完成 Release 创建与附件上传。
- 下载页 `site/releases.json` 与内嵌快照：**不在 release 写作用域**，由下载页环节按 `dist/release-assets-1.32.0.json` 回填并跑 `node site/check-data.js`。

## 7 版本口径与写作用域自检

| 位置 | 值 | 说明 |
| --- | --- | --- |
| `src-tauri/Cargo.toml` | `1.32.0` | 本轮改 |
| `src-tauri/tauri.conf.json` | `1.32.0` | 本轮改 |
| `ui/js/app.js` `appVersionLabel` | `v1.32.0` | t3 已改（本轮未动 `ui/**`） |
| `src-tauri/Cargo.lock` | `1.32.0` | 构建时由 cargo 刷新，随发布提交 |

本轮 release 写作用域：`README.md`、`CHANGELOG.md`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`、`docs/reports/`（发布说明与回填）、`dist/`（产物与 release 资产数据）。
未改 `ui/**`、`src-tauri/src/**`、`tools/**`、`site/**`（`ui/**` 与 `src-tauri/src/**` 的改动来自 t3/t4 实施包，本轮只随发布一并提交，不改其内容）。
