# TechWriter v1.33.0 发布说明（2026-12-10）· 交付链增强 4 项

> **版本已收口，产物已构建（2026-12-10 06:58）**：安装版 / 便携版的体积与 SHA256 全部是 `Get-Item` / `Get-FileHash` 的**实测值**（§5），发布状态见 §6。版本收口（t6）只改版本号、`CHANGELOG.md`、`README.md` 与本说明；构建与发布（t7）产出安装版 / 便携版并回填实测数据——**本文件不含任何估算或占位的体积、哈希、资产清单**。
> 依据：[`2026-12-10-1.33.0-需求规格.md`](2026-12-10-1.33.0-需求规格.md) §D/§E、[`2026-12-10-1.33.0-测试报告.md`](2026-12-10-1.33.0-测试报告.md)（独立验收 verdict = pass）。

## 1 版本与兼容性

| 项 | 值 |
| --- | --- |
| 版本 | **1.33.0**（2026-12-10） |
| 三处版本号 | `src-tauri/Cargo.toml` = `src-tauri/tauri.conf.json` = `1.33.0`；`ui/js/app.js` 的 `appVersionLabel` = `v1.33.0` |
| 应用标识 | `com.techwriter.desk`（未改，安装版可原地升级） |
| 远端 server | `src-tauri/src/remote.rs` 的 `SERVER_VERSION` 仍是 **1.26.0**，本轮未改 `remote.rs`（远程协议与会话行为不变） |
| 改动规模 | 5 个文件 **+783 / −9**（`src-tauri/src/main.rs` 151/0、`ui/js/app.js` 146/8、`ui/js/markdown.js` 301/0、`ui/js/regmap.js` 56/0、`ui/js/terminal.js` 129/1） |
| Tauri 命令 | **110 = 110**（main 33 + 模块 77），零新增命令、零新增依赖、零新增联网 |

**升级方式**

- 安装版：运行 `TechWriter_1.33.0_x64-setup.exe` 覆盖安装（NSIS，同 identifier）；用户设置（`sf-desk-settings` JSON 等 `localStorage` 键）与工作区 `.techwriter/` 元数据不迁移、不重置。
- 便携版：解压 `TechWriter_1.33.0_x64-portable.zip` 覆盖旧目录中的 `tech-writer.exe`（不写注册表、不装服务）。

**数据格式**

- 文档格式、`.techwriter/` 元数据、停靠布局持久化、远程协议**均未改**（本轮 `git diff` 不含 `dock.js` / `remote*` / `.techwriter` 相关代码）。
- 新增**两类输出**，都是「写新文件 / 加新键」，对旧产物与旧消费者无破坏性：
  - 寄存器面板「代码」分组新增 `WaveDrom · reg`，生成新文件 `<文档名>-寄存器-WaveDrom-reg.json`（源文档与既有 6 种导出不动）。
  - 导出 HTML 旁的 `*.manifest.json` 新增 `sourceStats` 段（`method` + `lines` / `chars` / `headings` / `fences` / `images` / `regmapBlocks`）；既有 `source` 段字段不变，忽略未知键的消费者不受影响。
- 文档体检结果多出**第 8 组**（接口表 ⇄ RTL 端口）：无命中时不出现；无 RTL 输入时仍是原来的 6 组。
- **并行独立工作流（范围边界）**：`vscode/` 下的 VS Code 扩展迁移是另一条工作流，其扩展清单版本号同样写作 1.33.0，但与桌面端版本号**各自独立**。本版产物**只包含桌面端 TechWriter**，不含任何 VS Code 扩展产物；`vscode/`、`VSCode-win32-x64/`、`docs/design/` 全程只读、未纳入本版提交与打包。

## 2 新增与改进

本轮 **4 项全部是新增能力**（3 前端 + 1 后端），无功能撤销。

**D.1 寄存器 → WaveDrom `reg` 位域图源码**（`ui/js/regmap.js` + `ui/js/app.js`）

- 入口：寄存器面板「代码」分组第 7 个按钮 `WaveDrom · reg`（运行时注入，不改 `ui/index.html`）；产物 `<文档名>-寄存器-WaveDrom-reg.json`（写新文件，不动源文档）。
- 产物结构：JSON 数组，每寄存器一条 `{name, reg:[{bits,name,attr?}], config:{bits,lanes}}`；段按位号降序，位宽 = 高位 − 低位 + 1；`RSVD` / 缺字段名 / 位域空隙合并成一条 `RSVD` 段（不丢位，各位宽合计仍等于寄存器宽度）；`config.bits` = 寄存器宽度、`lanes` 固定 1；`attr` 取字段 access（缺省继承寄存器 access）并大写；数值一律十进制整数、末尾一个 `\n`、**不写 `type`**（WaveDrom `type` 语义未核实，不编造）。
- 实测：真实文档 3 个 `~~~regmap` 块 → **23 寄存器 / 13 个 RSVD 段 / 59 个字段**，产物 **8,136 B**；连续两次导出逐字节相同；与 qa 独立解析文档 JSON 后重算的结果**逐段全等**。
- 失败边界：没有 regmap 块 → toast「当前文档没有 regmap 块」且**不写文件**（实测写入计数不变）。

**D.2 文档体检第 8 类「接口表 ⇄ RTL 端口一致性」**（`ui/js/markdown.js` + `ui/js/app.js`）

- 正文里写到的 `.v` / `.sv` 路径按文档所在目录解析并读取（**最多 8 个、单文件 ≤ 2 MB**，只在点体检时读；URL、绝对路径、`3.3v` 这类电压值不当文件），与「信号 / 方向 / 位宽」接口表逐端口比对，报三组差异：**端口缺失 / 端口未记录 / 方向或位宽不一致**（RTL 行号写进提示文本，`line` 一律文档行号）。
- 支持 ANSI `module(...)` 头与「行尾注释式端口表」两种形态；参数化位宽（`$clog2` / 宏）记为未知、不参与位宽比对；表头须同时含「信号」与「方向 / 位宽」列族，围栏代码块里的伪表格不算。
- 实测：真实 B 形态夹具 **62 个端口 0 误报**（方向/位宽与独立解析逐个一致）；真实文档（1 行表 vs 62 端口）第 8 组 **63 条**、markdown **8,066 B**、两次体检结果逐字节相等；无 RTL 输入时仍是 6 组（`tools/test-health-report.js` 的「恰好 6 个分组」断言原样通过）；读不到 RTL 时该组带 `skipped` 原因，不静默消失。
- 文案：体检按钮 `title` 改为「体检 8 类结构问题（图表 / 断链 / 表格 / 术语 / 资源 / 内部链接 / 端口）」。

**D.3 终端「插入验证记录」**（`ui/js/terminal.js` + `ui/js/app.js`）

- 终端右键菜单新增「插入验证记录」（挂在既有 `#terminal-shell-menu` 内，幂等注入）：把当前终端**最近 N 行**（默认 40，可 1–200）按 `### YYYY-MM-DD HH:MM · 标签` + 空行 + ```` ```text ```` 围栏 + 原文 追加进当前文档；标签取本地 shell 名或 `remote · host`。
- 落点：文档没有 `## 验证记录` → 文末新建小节；已有 → 插到该节最后一条之后（不动其它小节、`##` 数不变）；一次插入 = **一条撤销记录**；连续插入只追加不覆盖。
- 失败边界：没开文档 / 没开终端 / 终端没有可摘录输出 → 只 toast，正文 0 改动。
- 实测：假 xterm 与**真实 xterm 实例**均 60 行缓冲 → 摘录 40 行；末尾全空白行去掉；不足 N 行按实际。

**D.4 导出 manifest 附 `sourceStats` 行扫描摘要**（`src-tauri/src/main.rs`）

- 导出 HTML 时生成的 `*.manifest.json` 新增 `sourceStats`：`method`（固定 `line-scan`）+ 六个标量 `lines` / `chars` / `headings` / `fences` / `images` / `regmapBlocks`；纯行扫描口径（不排除围栏内内容），可脱离应用独立复算。
- 与 `source.bytes` / `source.sha256` 复用**同一份**读盘字节（不二次读盘）；**源文件读不到时整段省略，绝不写 0**。
- 实测：`docs/example/寄存器体系测试.md` = 973 / 24,824 / 6 / 6 / 0 / 3；`docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md` = 5,883 / 188,374 / 292 / 0 / 99 / 0（与 Node 侧独立复算逐项相等）。

## 3 修复

**本轮 0 条缺陷修复项**——1.33.0 的 4 项全部是新增能力，`git diff` 的 9 处删除行都是同一位置的行内替换（版本串、旧 toast、旧 title、旧 codeSpec 尾项、`writeExportFile` 调用形态），没有「撤销/修复上轮功能」的条目；独立验收 verdict = pass，未提交返工单（详见测试报告 §5）。

本版顺带消掉的**登记项**：

- O-1 版本串不一致：`ui/js/app.js` 的 `appVersionLabel` 先于 t6 变为 `v1.33.0`，`Cargo.toml` / `tauri.conf.json` 仍是 `1.32.8`；**本版已三处对齐为 1.33.0**（见 §1）。

仍未修复、转入下轮的观察项见 §4。

## 4 已知问题与限制

| # | 项 | 影响 | 状态 |
| --- | --- | --- | --- |
| O-2 | 「有 regmap 块但 0 寄存器」与「无 regmap 块」共用同一 toast（`ui/js/app.js` D.1 失败边界） | 低：文案不够精确，行为（不写文件）正确 | 下轮区分文案 |
| O-3 | 文末新建 `## 验证记录` 时，围栏后没有额外空行（已有小节场景会补空行） | 低：四要素不受影响 | 下轮与模板文字对齐 |
| O-4 | D.1 `attr` 缺省继承寄存器 access 的口径未写进需求规格 | 低：真实文档 59/59 非保留字段自带 access，产物不受影响 | 下轮写进规格消歧义 |
| U1–U8 | 未验项：真机（Tauri + WebView2）导出落盘、导出 HTML 后磁盘 manifest 出现 `sourceStats`、大文档体检耗时（337,828 B + 8 个 RTL 读取）、面板三档宽度（240/320/460 px）下按钮与长文本换行、真机 WebView2 的 xterm 缓冲、`ssh` 真机 X11 联调用例、第 7 类已知漏报 1 条、既有 `changelog_save_keeps_crlf_end_to_end` 跳过 | 中低：静态/jsdom 已验，真机未验 | 如实登记，见测试报告 §6 |

**能力边界（与实现一致，不夸大）**

- WaveDrom `reg` 导出只覆盖位域图语义（`reg` / `config`），不写 `type`、不带版本号注释；无 regmap 块不生成文件。
- 体检第 8 类只在正文明确写了 `.v` / `.sv` 路径时生效；最多读 8 个、单文件 ≤ 2 MB；超限与读不到只报 `skipped` 原因；参数化位宽不参与位宽比对。
- 「插入验证记录」只摘录终端当前缓冲的最近 N 行，不写命令退出码，不读取整段历史。
- manifest `sourceStats` 是行扫描口径（不解释 Markdown 语义、不排除围栏内内容）；源缺失整段省略。
- 通用边界沿用 1.32.x：仅 Windows 10/11 + WebView2；Mermaid 严格安全模式（图内 `click` 禁交互）；PDF 是预览不是编辑器。

## 5 构建与校验

**状态：已构建（2026-12-10 06:58 本机实测，exit 0）**。下列体积与 SHA256 全部是 `Get-Item` / `Get-FileHash -Algorithm SHA256` 的实测输出，无估算、无占位。

| 产物 | 体积（字节） | SHA256（实测） |
| --- | --- | --- |
| `TechWriter_1.33.0_x64-setup.exe`（NSIS 安装版） | 45,944,583 | `7647F788C4C9F28EE675763BEF6C63E06B3FA0F3918087F7DD7BAC47CEC15051` |
| `TechWriter_1.33.0_x64-portable.zip`（便携版） | 30,914,238 | `94AD9ABC720B3EB13EECA81DE3E8215D334E1D02F25E55DD7A43D853AF2511E3` |
| `tech-writer.exe`（`src-tauri/target/release/`，与便携包内 exe 同一文件） | 37,671,936 | `3176994EEF487E0463377474BF86FE12A33BA82D0D37622B8F270A86BD748B64` |
| `SHA256SUMS-v1.33.0.txt` | 281 | `C6731916DF447B06BB7B8AE7EB5066CF043ABA7B82CB0CF11070595FEBF648F5` |

**构建实测记录**

- `cargo build --release --manifest-path src-tauri\Cargo.toml` → **exit 0**，`Finished \`release\` profile [optimized] target(s) in 2m 15s`；只有 1 条**既有** warning（`src/xserver.rs:432 unused variable: log`，非本轮文件）。`tech-writer.exe` 的 `ProductVersion` = **1.33.0**、`FileVersion` = 1.33.0。
- `npx --yes @tauri-apps/cli@2 build --bundles nsis` → **exit 0**（2m 10s），`Finished 1 bundle at: …\bundle\nsis\TechWriter_1.33.0_x64-setup.exe (43.82 MiB)`，安装版 `ProductVersion` = 1.33.0。
  - 口径说明：首次 `npx` 调用因沙箱不允许写 `%LOCALAPPDATA%\npm-cache`（npm `EPERM`）失败；随后改用**本机已缓存**的同一 CLI（`@tauri-apps/cli@2.13.0`，`%LOCALAPPDATA%\npm-cache\_npx\…\node_modules\@tauri-apps\cli\tauri.js`）以相同参数执行成功；NSIS 3.13 工具链复用 `%LOCALAPPDATA%\tauri` 既有缓存，未联网下载。
- 便携版：`tech-writer.exe` + `README.md` + `resources\billion-context`（865 个文件）+ `resources\ai-tools`（62 个文件）放进 zip 根目录，共 **929 条目**；包内 `tech-writer.exe` 解压后 SHA256 与外部 exe **一致**（`3176994E…8B64`）、ProductVersion = 1.33.0。
- 构建前置：本机残留一个 2026-12-09 14:03 启动的 v1.32.8 实例，锁住 `target\release\tech-writer.exe`，使 build script 报 `os error 32`（另一个程序正在使用此文件）；用 `CloseMainWindow()` 正常关闭（未强制结束进程）后构建一次通过。

**复现命令（可直接复制执行；PowerShell，仓库根 `C:\Users\wymve\Desktop\tech-writer`）**

```powershell
Set-Location 'C:\Users\wymve\Desktop\tech-writer'
. .\.toolchain\env.ps1          # 提供 RUSTUP_HOME / CARGO_HOME / TEMP（TEMP 指向仓库内 .tmp-build）

 # 1 编译 release 可执行文件 → src-tauri\target\release\tech-writer.exe
cargo build --release --manifest-path src-tauri\Cargo.toml

 # 2 安装版（NSIS）→ src-tauri\target\release\bundle\nsis\TechWriter_1.33.0_x64-setup.exe
npx --yes @tauri-apps/cli@2 build --bundles nsis

 # 3 便携版：exe + README + resources\billion-context + resources\ai-tools
New-Item -ItemType Directory -Force .tmp-build\portable-1.33.0 | Out-Null
Copy-Item src-tauri\target\release\tech-writer.exe .tmp-build\portable-1.33.0\
Copy-Item README.md .tmp-build\portable-1.33.0\
Copy-Item src-tauri\resources\billion-context .tmp-build\portable-1.33.0\billion-context -Recurse -Force
Copy-Item src-tauri\resources\ai-tools       .tmp-build\portable-1.33.0\ai-tools       -Recurse -Force
Compress-Archive -Path .tmp-build\portable-1.33.0\* -DestinationPath TechWriter_1.33.0_x64-portable.zip -Force

 # 4 实测体积与 SHA256（回填本表；未实测前不得写入任何数字）
Get-Item .\TechWriter_1.33.0_x64-setup.exe, .\TechWriter_1.33.0_x64-portable.zip | Select-Object Name, Length
Get-FileHash .\TechWriter_1.33.0_x64-setup.exe, .\TechWriter_1.33.0_x64-portable.zip -Algorithm SHA256
```

**发布前校验（本次实测结果）**

| # | 校验项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | `src-tauri/target/release/tech-writer.exe` 存在、体积可读、版本正确 | **PASS** | 37,671,936 B；`ProductVersion=1.33.0`、`FileVersion=1.33.0` |
| 2 | 安装版构建成功 | **PASS** | `TechWriter_1.33.0_x64-setup.exe` 45,944,583 B；tauri CLI exit 0 |
| 3 | 便携包内容清单含四类条目 | **PASS** | 929 条目：`tech-writer.exe`(根) / `README.md`(根) / `billion-context/`(865) / `ai-tools/`(62) |
| 4 | 实测哈希落盘 | **PASS** | `dist/SHA256SUMS-v1.33.0.txt`（281 B）三行哈希与上表逐字节相同 |
| 5 | 启动后界面显示 `v1.33.0` | **部分验证** | exe 与安装版 `ProductVersion`/`FileVersion` 已由 VersionInfo 实测为 1.33.0；**真机双击启动后的界面显示未验**（本轮无 GUI 会话） |

> 降级口径（本轮未触发）：若 tauri CLI 不可用/离线，至少完成 `tech-writer.exe` + 便携版 zip + 实测哈希，本节改写为「安装版未打包：<原因>」并保留上述复现命令；不得声称已发布、不得编造资产清单。

## 6 发布记录（2026-12-10）

**已发布（GitHub Release + Gitee tag/源码）。** 以下均为实测回执。

- 提交与 tag：`chore(cycle): 1.33.0 桌面端交付链增强（D.1–D.4）+ 版本收口与构建回填` = `71e7220`；轻量 tag `v1.33.0` 指向该提交（`git log -1 --format=%s v1.33.0` 复核通过，远端 `refs/tags/v1.33.0` = `71e7220…`）。
- GitHub 推送：`77ef855..71e7220  main -> main` + `* [new tag] v1.33.0 -> v1.33.0`。
- GitHub Release：<https://github.com/xydd945/TechWrite/releases/tag/v1.33.0>（`published 2026-12-09T23:00:41Z` = 2026-12-10 07:00:41 +08:00；`draft=false`、`prerelease=false`），3 个资产全部 `state=uploaded`：

| 资产 | 体积（字节） | GitHub digest（sha256:…） | 与本地实测 |
| --- | --- | --- | --- |
| `TechWriter_1.33.0_x64-setup.exe` | 45,944,583 | `7647f788c4c9f28ee675763bef6c63e06b3fa0f3918087f7dd7bac47cec15051` | **一致** |
| `TechWriter_1.33.0_x64-portable.zip` | 30,914,238 | `94ad9abc720b3eb13eeca81de3e8215d334e1d02f25e55dd7a43d853af2511e3` | **一致** |
| `SHA256SUMS-v1.33.0.txt` | 281 | `c6731916df447b06bb7b8ae7eb5066cf043aba7b82cb0cf11070595febf648f5` | **一致** |

- Gitee 同步：`main` `77ef855..71e7220`、tag `* [new tag] v1.33.0 -> v1.33.0`（均 exit 0）；`git ls-remote --tags origin v1.33.0` = `71e72204d55b594d92a235cb13cd072cbeea14e0`。**Gitee Release 条目与二进制附件本轮未创建／未上传**（按 t7 口径只同步源码与 tag；附件配额与 Release 条目留后续批次，与本轮「已发布」不冲突——GitHub 已提供完整二进制与校验值）。
- 凭据：仓库私人令牌仅作为 `git push` URL 的密码使用；推送输出按令牌变量替换为 `***` 后记录，令牌未写入任何文件、未出现在提交里。
- 构建期异常（已消，不影响产物）：本机残留的 v1.32.8 实例锁住 `target\release\tech-writer.exe`，使 build script 报 `os error 32`；`CloseMainWindow()` 正常关闭后一次构建通过。
- 未做：`site/` 下载页数据更新（归 t8/ops；口径见 §1「并行独立工作流 / 下载页只列桌面包」）。

## 7 验证摘要与写作用域

| 项 | 实测值（来源：测试报告 §2.2 / §3） |
| --- | --- |
| Node 全量静态回归 | **48/48 套 PASS**，`TOTAL=48 PASS=48 FAIL=0 TIMEOUT=0`，exit 0 |
| Rust 编译 | `cargo check --all-targets` **0 error**（1 条既有 warning `src/xserver.rs:432 unused variable: log`，非本轮文件） |
| Rust 测试 | `cargo test` **116 passed / 0 failed / 7 ignored / 1 filtered out**（`filtered out` 为既有 `changelog_save_keeps_crlf_end_to_end` 跳过） |
| 真 PTY 用例 | 6 条既有 `#[ignore]` 复跑 **6 passed / 0 failed** |
| qa 独立复跑 | **50 项全 PASS**（D.1 14 / D.2 12 / D.3 17 / D.4 7） |
| 命令数与依赖 | `#[tauri::command]` 110 = `generate_handler!` 110；无新增依赖、新增行 0 处 `fetch(`/`http` |

- 本轮 t6 写作用域：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`CHANGELOG.md`、`README.md`、`docs/reports/2026-12-10-1.33.0-发布说明.md`（本文件）。**未改任何产品代码**（`ui/**`、`src-tauri/src/**` 0 改动）。
- 本轮 t7 写作用域：本文件（§3/§5/§6/§7 回填）、`dist/RELEASE_NOTES_v1.33.0.md`、`dist/` 下的构建产物与 `SHA256SUMS-v1.33.0.txt`（`dist/` 被 `.gitignore:12` 忽略，仅 `RELEASE_NOTES_v1.33.0.md` 强制入库）；**未改** `ui/**`、`src-tauri/src/**`、`README.md`、`CHANGELOG.md`。
- 代码改动来源：t3（`ui/js/app.js` / `markdown.js` / `regmap.js` / `terminal.js`）+ t4（`src-tauri/src/main.rs`），已由 t5 独立验收。
- 构建期生成物：`src-tauri/Cargo.lock` 中本包版本随 `cargo build` 由 `1.32.8` 自动变为 `1.33.0`（生成文件，非手工编辑，已随 `chore(cycle)` 提交入库）。
- 构建前置处理：关闭了本机一个 2026-12-09 14:03 启动的 v1.32.8 残留实例（`CloseMainWindow()`，未强杀进程），以释放 `tech-writer.exe` 的文件锁；关闭后构建与打包一次通过。
