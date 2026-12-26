---
name: techwriter-release-publish
description: 一键发布 DigWriter / TechWrite（Tauri v2 + Rust/WebView2 三卡片向导，Windows）：运行 tools/release.ps1 自动完成版本号 +1、版本点同步、回归测试、构建 exe 与三卡片安装包、便携 zip、实测 SHA256、发布说明/CHANGELOG/README/站点数据回填、GitHub + Gitee 双平台 Release 与旧版本收敛。用户说「发布 / 发版 / 出个版本 / 重新发布 / 把发布做成脚本」时先用本技能。
---

# DigWriter 一键发布流程（v2.5.0 起）

仓库：`xydd945/TechWrite`（GitHub）与 `wymvelyaten/tech-writer`（Gitee）。产品名 **DigWriter**，主程序 `dig-writer.exe`，Windows 安装版由 **Rust/WebView2 三卡片向导**内嵌 Inno Setup 7 安装引擎。参见[安装向导与验证记录](../reports/2026-12-26-安装向导.md)。

## 0 铁律

1. **不编造**：体积 / SHA256 只来自本次 `Get-Item` / `Get-FileHash`；未发布写「未发布」+ 原因。
2. **两次提交**：`feat(release): DigWriter <ver> 版本发布(<Title>)`（含版本与全部代码/文档/站点，打 tag `v<ver>`）→ `docs(release): <ver> 发布记录与 Gitee 附件回填`（回填发布事实，不打 tag）。
3. **`dist/` 不入库**（`.gitignore` 忽略）：发布脚本只提交显式文件清单，不要 `git add dist`。最终产物留在本地 `dist/` 供上传与交付。
4. **凭证不打印**：Gitee token 从 `..\ai-info\仓库信息.txt` 里匹配 32 位 hex 行、或 `$env:GITEE_TOKEN` / `-TokenFile` 读取；不进仓库、不进日志。
5. **PS 5.1**：含中文的 `.ps1` 必须 UTF-8 **带 BOM**；捕获原生命令的 stderr（`2>&1 | Out-Null` / `*>`）时临时设 `$ErrorActionPreference='Continue'` 再读 `$LASTEXITCODE`，否则会抛 NativeCommandError。

## 1 快速调用（默认走全部流程）

```powershell
cd <仓库根目录 TechWrite>
# 1) 编辑本轮发布说明：标题 / 摘要 / 亮点 / realVerify
notepad tools\release-notes.json
# 2) 一键发布（不传 -Version 自动：次版本 +1、修订号归零，并跳过已存在 tag）
powershell -ExecutionPolicy Bypass -File tools\release.ps1
```

常用参数：

| 参数 | 作用 |
|---|---|
| `-Version 2.6.0` | 指定版本（默认自动取 Cargo.toml 版本的下一 minor，如 2.5.0 → 2.6.0） |
| `-Title` / `-Summary` / `-HighlightsFile` / `-RealVerify` | 覆盖 `tools/release-notes.json` |
| `-NotesFile <path>` | 用指定的 JSON 发布说明文件 |
| `-PublisherThumbprint` | 可选的发布者证书指纹。检查两份已有签名及便携包内程序的一致性。该选项只校验文件，签名由企业构建流程另行执行 |
| `-SkipPublish` | 只做测试/构建/打包/文档/站点数据并生成待发布资料，不提交、不推送、不发 Release |
| `-Resume` | 续跑：版本须与当前 `Cargo.toml` 一致，复用已构建产物与 `tools\release-notes.json`（修复中途失败后用） |
| `-SkipTests` / `-SkipBuild` / `-SkipInno` | 按需复用结果。`-SkipInno` 和 `-Resume` 均校验安装包的内部名称与文件版本。 |
| `-NoPruneOld` | 不清理旧版本 Release / 标签（默认清理，两平台只保留当前版本） |
| `-TokenFile <path>` | 指定 Gitee 令牌文件（默认环境变量或 `..\ai-info\仓库信息.txt`） |

发布前确认：`gh auth status` 已登录 xydd945；`git status` 干净（本轮要发布的代码先提交/纳入）；Inno Setup 7 ISCC 可用；Node 24、Python 3.12+Pillow 可用；工作区目录完整性 Medium（否则 cargo 链接 D8050，见 `diagnose-windows-integrity-level` 技能）。

## 2 脚本做了什么（9 步）

脚本 `tools/release.ps1`（主控）+ `tools/release-docs.mjs`（Node，文档/站点回填）+ `tools/gitee-release.mjs`（Node fetch，Gitee API v5）。

- **0 解析**：读 `src-tauri/Cargo.toml` 版本；默认 minor+1，自动跳过已有 tag/远端 tag；解析 `tools/release-notes.json`。
- **1 版本同步**　更新 `src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`、`src-tauri/inno/DigWriter.iss` 的 `MyAppVersion`、`ui/js/app.js` 和 `ui/index.html`。`launcher/build.rs` 从 `MyAppVersion` 读取产品版本。运行 `python tools/gen-digwriter-art.py` 生成品牌资源，再由 `release-docs.mjs readme` 更新 README。
- **2 回归**　执行核心 JS 语法检查、`tools/test-*.js` 和安装向导的 `cargo test --release --locked`。
- **3 构建**　`npx --yes @tauri-apps/cli@2 build` 生成 `src-tauri/target/release/dig-writer.exe`，`tools/build-inno.ps1` 生成离线手册、随包许可并将引擎嵌入向导。先通过 `npm.cmd ci --prefix tools --ignore-scripts` 安装锁定依赖。`dist/DigWriter_<ver>_x64-setup.exe` 是唯一安装版附件。`tools/check-installer.ps1` 检查内部名称 `DigWriter.CardSetup` 和版本，避免误发单独的引擎、预览程序或旧包。
- **4 便携包**　`node tools/handbook/portable.cjs` 生成 `dist/DigWriter_<ver>_x64-portable.zip`。收录主程序、图标、手册、示例、许可和 `billion-context`、`ai-tools`、`digwriter-server` 三个运行资源目录。按 Git 索引选取文件，使用当前工作树内容。解压核对每项哈希，再生成 UTF-8 BOM、CRLF 格式的三行 SHA-256 清单。每行依次为大写摘要、文件名和字节数，字段间使用两个空格。
- **5 文档/站点**：生成 `manifest.json` → `release-docs.mjs apply` 写 `docs/reports/<日期>-<ver>-发布说明.md`（§1 主题、§2 交付内容、§3 验证记录、§4 兼容与限制、§5 产物实测、§6 待回填发布记录）、prepend CHANGELOG、只更新 README 的 `digwriter-version` 区域、更新 `site/releases.json`、`site/index.html` 内嵌 `releases-inline`、`site/check-data.js`（CURRENT / EXPECTED_ASSETS / 日期）；`dist/RELEASE_NOTES_v<ver>.md` 副本；`node site/check-data.js` 17 项必须全过。
- **6 首次提交**：显式 `git add`（代码+测试+配置+文档+站点+工具，不含 `dist`）→ `git commit feat(release): DigWriter <ver> 版本发布(<Title>)` → 轻量 tag `v<ver>`（`-SkipPublish` 到此为止）。
- **7 双平台发布**：push `origin` 与 `gitee` 的 `main` 和 tag；`gh release create v<ver> <setup> <portable> <sums> --repo xydd945/TechWrite --title "DigWriter v<ver>" --notes-file <发布说明>` 并用 `gh release view` 校验 size/digest；Gitee：`gitee-release.mjs create` → `upload` 3 附件（multipart `access_token` + `file`）→ `list` 拿附件 id/size 与本地比对。
- **8 回填**：`release-docs.mjs publish` 填发布说明 §6（GitHub URL/时间、Gitee release id/附件 id/大小、发行版收敛、下载页数据）、更新 site 的 `giteeNote` 及内嵌快照 → `node site/check-data.js` → 第二次提交 `docs(release): <ver> 发布记录与 Gitee 附件回填` → push 两远端 main → `gh release edit` 用回填后的发布说明更新正文 → `gitee-release.mjs body` 更新 Gitee 正文。
- **9 收敛旧版**：删除两平台旧 Release 与旧 tag（GitHub `gh release delete <tag> --yes --cleanup-tag`；本地 tag `git tag -d`；远端 tag `git push <remote> :refs/tags/<tag>`；Gitee `gitee-release.mjs prune <owner/repo> <keepTag>`），只保留当前版本；最后清理本轮专属的 `.tmp-build/release-<随机编号>/` 中的临时元数据，保留其他回归记录和已有文件。
- **兜底**：任一步失败即停止并打印 `[FAIL]/[ERROR]`；`finally` 清理临时目录。修完问题后用 `-Resume` 续跑（版本保持当前 Cargo.toml 版本）；如失败发生在 tag 已推之后，确认远端状态后再决定是否手工 `prune`。

## 3 `release-docs.mjs` 与站点数据约定

- `site/releases.json` schema：`techwriter-releases/v1`，`meta.latest`、`meta.generatedAt` 与首条一致；`releases` 只放当前版本 1 条；资产三类：`installer` / `portable` / `checksums`，字段含 `fileName`、`sizeBytes`、`sha256`（小写64位）、`url`（GitHub 下载直链）、`giteeUrl`、`localPath`、`note`、`giteeNote`；`published.github` / `published.gitee` 及 `githubAssets`/`giteeAssets` 前缀、`publishedAt`、`verifiedAt`、`verifyMethod`；`references[].path` 必须存在。
- `site/index.html` 内嵌 `<script type="application/json" id="releases-inline">` 与 `releases.json` 规范化后必须字节/内容一致；不得外链 CDN/字体/图片。
- `site/check-data.js` 硬编码需由脚本同步：`const CURRENT`、`EXPECTED_ASSETS`（文件名/大小/SHA/uploaded）、日期校验；发布后运行 `node site/check-data.js` 应输出 `全部 17 项检查通过`。
- 发布说明 §5 产物表与 §6 发布记录必须写实测值；`dist/RELEASE_NOTES_v<ver>.md`、`dist/SHA256SUMS-v<ver>.txt` 均留在 `dist/`（不入库）。

## 4 失败分支与排查（实战踩过）

| 现象 | 原因 / 处理 |
|---|---|
| `The following paths are ignored by one of your .gitignore files: dist` | `dist/` 本就不入库；脚本的 git add 清单已不含 `dist`，不要手工 `git add dist`/`-f` |
| `Empty path name is not legal` / manifest 路径为空（`-Resume`） | 旧版本把 `$manifestPath` 定义在 `if (-not $Resume)` 里；现在已提前定义，若见旧报错请更新脚本 |
| Step 9 报 `[ERROR] remote: Powered by GITEE.COM ...` | PS5.1 在 EAP=Stop 下捕获 `git push` stderr（`*>`/`2>&1`）抛 NativeCommandError，删除实际已成功；现脚本局部 EAP=Continue + `2>&1 | Out-Null` 读退出码。已完成后可 `gitee-release.mjs prune` 核对 |
| Gitee 附件 400 配额（1GB） | `prune` 删除旧 Release 会一并释放附件；仍不足则用 `gitee-release.mjs` 轮转旧附件（`list` 只从 `/releases/{id}/attach_files` 才拿得到附件 id/size） |
| `gitee-release.mjs` token 取错 | 令牌文件按行匹配 `/^[0-9a-fA-F]{32}$/` 取，忽略标题/中文说明/空行 |
| Gitee 详情接口看不到附件 id/size | 用 `list`（调用 `/releases/{id}/attach_files`），不要用 release JSON 的 assets |
| `npx` 报 rejected by your operating system | 设 `$env:npm_config_cache="$root\.tmp-build\npm-cache"`、`$env:npm_config_userconfig="$root\.tmp-build\npmrc"`（脚本已设） |
| cargo 链接 D8050 / exe 启动写 `%TEMP%` 被拒 | 目录完整性 Low → 用 `diagnose-windows-integrity-level` 技能把工作区目录修到 Medium（IL=8192） |
| `git push` 后仍显示 ahead | `git update-ref refs/remotes/origin/main <sha>` 或直接以 `git ls-remote` 为准 |
| GitHub 443 不通 | 用 SSH remote（本机 `origin` 已是 `git@github.com:xydd945/TechWrite.git`；Gitee `gitee` 为 SSH） |
| 需要英文/旧版参考 | `docs/skills/techwriter-release-publish/references/troubleshooting.md` |

## 5 发布后验收（逐条要命令输出）

```powershell
git log --oneline -4
git tag -l
git status --short
gh release view v<ver> --repo xydd945/TechWrite --json tagName,name,url,publishedAt,assets
node tools\gitee-release.mjs list wymvelyaten/tech-writer <giteeReleaseId> --tokenfile ..\ai-info\仓库信息.txt
node site/check-data.js
```

- GitHub release 资产 3 个 `state=uploaded`，`size` 与 `digest` 与本地实测一致；Gitee 附件 3 个 id/大小一致。
- 两平台只保留当前 Release 与 tag（`git ls-remote --tags origin/gitee refs/tags/v*` 均只剩当前版本）。
- 版本点：`Cargo.toml`、`tauri.conf.json`、`appVersionLabel`、`ui/index.html`、`MyAppVersion`、安装包文件版本、README/CHANGELOG/发布说明、`site/*` 与 `check-data.js` 一致。
- 工作区干净（`git status --short` 为空或只剩他人明确未提交改动）；无 `.tmp-release-run.log`、`.tmp-build` 等残留。

## 6 安装到 DSH profile

本文件即仓库内技能条目。复制到 profile 使其全局可检索：

```powershell
$dst = "C:\Users\wymve\.dsh\skills\techwriter-release-publish"
New-Item -ItemType Directory -Force $dst | Out-Null
Copy-Item docs\skills\techwriter-release-publish.md "$dst\SKILL.md" -Force
Copy-Item tools\gitee-release.mjs "$dst\gitee-release.mjs" -Force
# 可选：references 下 troubleshooting.md 等也一并复制
```

下次新会话说「发布 / 发版 / 出个版本」即可直接执行 `powershell -ExecutionPolicy Bypass -File tools\release.ps1`。
