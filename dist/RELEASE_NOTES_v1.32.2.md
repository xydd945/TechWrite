# TechWriter v1.32.2 发布说明（2026-12-09）· 本地终端「打开即退出 1」根因修复（cmd + PowerShell 真机自测）

> 2026-12-09。1 项发布回归修复。v1.32.1 的终端修复不完整，本版按真机复现的根因重做，并**在本机 release 构建里实际打开 cmd 与 PowerShell 自测通过**。
> **已构建（`tauri build --bundles nsis` exit 0，2m49s）并已在 GitHub / Gitee 双平台发布**：体积与 SHA256 为实测（§5）；tag / Release / 资产校验 / 直链 HEAD 见 §6。所有数字均来自本机 `Get-Item` / `Get-FileHash` 与平台回读，无估算。

## 1 本轮主题与用户价值

| 用户场景 | v1.32.1 | v1.32.2 |
| --- | --- | --- |
| 打开本地终端（cmd / PowerShell） | 仍瞬间显示「[进程已退出，退出码 1]」 | 根因修复：命令闭包里的 clone 不再触发 Drop 清理；**cmd 与 PowerShell 真机都能打开并保持交互** |
| X Server / 字体 / 渲染点一下下跳 | 已修（本版保持） | 不变，回归通过 |

## 2 逐项修复

### 2.1 根因：`Clone` + `Drop` 同时存在，命令闭包一返回就把终端 kill

- P1-01 锁分层后，`LocalTerms` 内部改成 `Arc<Mutex<TermTable>>`，并为 `spawn_blocking` 实现 `Clone`；同时又保留 `Drop` 兜底清理。
- `local_term_open` 里 `let terms = state.inner().clone();`，闭包执行完（命令返回时）clone 被 drop ⇒ `Drop::drop` 把共享表 `drain()` 并 kill 所有终端。
- 真机日志（v1.32.1）逐行可核对：
  ```
  local-term: spawn powershell pid=160332 ... term=local-1
  local-term: drop 兜底清理 (1 个终端)
  local-term: kill pid=160332 term=local-1 shell=powershell
  local-term: reap term=local-1 pid=160332 shell=powershell code=1
  local-term: exit term=local-1 pid=160332 shell=powershell code=1
  ```
- 同一缺陷也影响 `local_term_write` / `resize` / `close`：每次命令的 clone 结束都会清表——所以即使 open 侥幸存活，第一次输入也会被杀。

### 2.2 修复：区分「共享句柄」与「managed state 清理责任」

- `LocalTerms` 新增 `owned: bool`：`new()` / `Default` 产生的原始实例 `owned=true`（承担退出清理）；`Clone` 产生的命令句柄 `owned=false`。
- `Drop` 只对 `owned=true` 生效；`Clone` 结束不再触碰终端表。命令侧无需改动（仍用 `state.inner().clone()`），语义从「复制所有权」纠正为「共享句柄」。
- 新增确定性单测 `local_term::tests::clone_drop_does_not_clean_terminals`：插入桩句柄 → drop clone → 断言表仍有 1 条；再 drop 原始实例 → 断言表被清空（退出兜底不能失效）。

### 2.3 真机自测（本机 release 构建 + WebView2 CDP）

- 启动 v1.32.2 release exe（自动开启 X Server：`127.0.0.1:6000`，`-fp` 字体路径生效）。
- 终端菜单「新建 cmd」：标签「本地cmd 1×」，面板正文 `C:\Users\wymve\Desktop\tech-writer>`；子进程持续存活，日志无新增 `kill`/`exit`。
- 终端菜单「新建 PowerShell」：标签「本地PowerShell 1×」，正文 `PS C:\Users\wymve\Desktop\tech-writer>`；同样存活。
- 自测方法说明：通过 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` 打开 CDP，在页面里真实点击 `[data-shell="cmd"]` / `[data-shell="powershell"]` 菜单项并读取 `#terminal-tabs` / `#terminal-body`，不是静态推断。

## 3 验证

| 项 | 命令 | 结果 |
| --- | --- | --- |
| Rust 单测 | `cargo test --bin tech-writer` | **115 passed / 0 failed / 7 ignored** |
| 终端回归（新增） | `cargo test --bin tech-writer clone_drop_does_not_clean_terminals` | **1/1** |
| Rust 静态 | `cargo check --all-targets` | exit 0；warning 0 / error 0 |
| Node 全量 | `tools/run-static-regression.ps1` | **44/44 PASS**（本轮未改前端/工具脚本，复跑通过） |
| 真机 | 本机 release + CDP（§2.3） | cmd / PowerShell 均可打开、提示符正常、进程存活 |

## 4 兼容性、已知限制与遗留

- 无 API / 数据格式 / 命令集变化；`local_term_*` 仍 4 个命令，`generate_handler!` 条数不变。
- **请勿使用 v1.32.1 的终端**：该版本终端必然打开即退出；v1.32.2 可直接覆盖安装（NSIS 升级）。
- 自测环境备注（非产品缺陷）：本机残留的 `msedgewebview2.exe` 会锁住 WebView2 profile，导致 `0x800700AA`；清掉残留进程并用可写的 `TEMP` 启动即可。用户正常双击安装版不会遇到该组合。
- 构建环境备注：应用运行中会拉起 `xserver\vcxsrv.exe`，它会锁住 `target\release\xserver` 资源，导致 `tauri build` 复制资源失败（os error 32）；重构建前先结束 `vcxsrv.exe`。

## 5 产物（已构建，2026-12-09）

构建：`npx --yes @tauri-apps/cli@2 build --bundles nsis` → **exit 0**，`Finished release profile in 2m 49s`，编译 `tech-writer v1.32.2`。体积为 `Get-Item`、SHA256 为 `Get-FileHash -Algorithm SHA256` 实测：

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.32.2_x64-setup.exe` | 43,647,579 B | `19AD75ACBAE924B51BAD7396E83B6C3043B496CF4EF6FB869D9274C985CECA03` |
| `TechWriter_1.32.2_x64-portable.zip` | 51,725,197 B | `51B445B8B3AFFAB889A2D397663F163C17BB5BD7DF0D7B05017FEE5F4F70CA4D` |
| `SHA256SUMS-v1.32.2.txt` | 284 B | `7F3E5C91C0F884C4AF501B7FEED0FA51AAE466B0EA6FD7FF1FA526F89D023844` |
| `tech-writer.exe`（便携包内） | 36,902,912 B | `9B0801267CFC397A0E06D7148479BBB9E4FEF3F2864303AA9CE6F7E21D3461D4` |

打包口径与 1.32.1 一致：setup 取 `src-tauri\target\release\bundle\nsis\TechWriter_1.32.2_x64-setup.exe`；便携包 = `tech-writer.exe` + `README.md` + `ai-tools` / `billion-context` / `techwriter-server` / `xserver` 四个资源目录，**1829 个条目**；`SHA256SUMS-v1.32.2.txt` 三行、大写哈希 + 两个空格 + 文件名（setup / portable / exe），已逐条回算校验一致。

## 6 发布记录（2026-12-09，双平台已发布）

- **提交与 tag**：feat 提交 `b551234`（8 文件）→ 轻量 tag `v1.32.2`；Gitee（origin）与 GitHub 均已推送 `main` 与 tag。
- **GitHub 已发布**：<https://github.com/xydd945/TechWrite/releases/tag/v1.32.2>；3 个资产 `state=uploaded`，`size` / `digest` 与本机实测逐项一致（setup 43,647,579 B / `19ad75ac…`、portable 51,725,197 B / `51b445b8…`、sums 284 B / `7f3e5c91…`）。
- **Gitee 已发布**：Release id **1426422** → <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.32.2>；安装版（attach 4057944）、便携包（4057946）、校验文件（4057951）上传均 HTTP 201，`size` 与本地一致（43,647,579 / 51,725,197 / 284 B），该 Release 附件合计 95,373,060 B（91.0 MiB）。
- **Gitee 配额轮转**：v1.32.1 发布后附件总额已接近 1 GiB；本轮按既有做法先删最老三版便携包：`TechWriter_1.30.3_x64-portable.zip`（42,600,599 B）、`TechWriter_1.30.4_x64-portable.zip`（42,600,704 B）、`TechWriter_1.31.0_x64-portable.zip`（42,618,814 B），均 HTTP 204，合计释放 127,820,117 B；三版安装版与 SHA256SUMS 保留，便携包仍可从 GitHub 下载。释放后 setup / portable / sums 上传 **HTTP 201**。
- **双平台 6 条直链全部 HTTP 200**，`Content-Length` 与本地逐字节一致：`TechWriter_1.32.2_x64-setup.exe` 43,647,579 B、`TechWriter_1.32.2_x64-portable.zip` 51,725,197 B、`SHA256SUMS-v1.32.2.txt` 284 B（GitHub + Gitee 各 3 条）。注：`references/verify-links.mjs` 仍按 `SHA256SUMS-<ver>.txt` 拼名，实际资产名带 `v`，该一条由等价 HEAD 校验 200/284 B。
- **网络备注**：GitHub HTTPS 推送与 `gh` API 直连可用；Gitee API 继续用 Node `fetch`。`site/` 未动，下载页数据移交 `dist/release-assets-1.32.2.json`。

## 7 版本口径与写作用域自检

- 版本三处一致：`src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.32.2`；`ui/js/app.js` 的 `appVersionLabel` = `v1.32.2`；`Cargo.lock` 随构建刷新。
- 写作用域：仅 `src-tauri/src/local_term.rs`、三处版本号、`CHANGELOG.md`、`README.md`、本报告与 `dist/` 发布物；`ui/**` 其余、`tools/**`、`site/**` 未动。
- 技能依据：`docs/skills/techwriter-release-publish.md`（双平台发布流程）。
