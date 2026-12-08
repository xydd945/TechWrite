---
name: techwriter-release-publish
description: Use when cutting a TechWriter release (Tauri v2 / Windows desktop, repo xydd945/TechWrite + Gitee wymvelyaten/tech-writer): 版本三处收口、CHANGELOG/README/发布说明回填、cargo + tauri build、NSIS 安装版 + 便携 zip + SHA256SUMS、GitHub 与 Gitee 双平台 Release、Gitee 附件配额轮转、6 条直链校验。也适用于同类「双平台发布 + 沙箱/网络受限」场景；包含本机已实测的环境坑绕法（GitHub 443 不通走 SSH 固定 IP、npm cache 必须进工作区、Gitee API 走 Node fetch）。
---

# TechWriter 双平台发布流程

一次发布 = **两个提交**：`feat(...)`（代码 + 文档，打 tag）+ `docs(release)`（实测回填，不打 tag）。历史上 v1.27–v1.32 全部按此执行。

## 0 铁律（违反就回滚重来）

1. **不编造**：未构建写「待构建」+ 复现命令；未发布写「未发布」+ 原因；体积/SHA256 只能来自本次 `Get-Item` / `Get-FileHash`。
2. **tag 打在 feat 提交**（含版本号与全部文档），发布事实写进后续 `docs(release)` 提交。
3. **只 add 本轮文件**：按显式清单 `git add -- <paths>`，禁止 `git add -A`（工作区常有 `.tmp-*`、`.agent-teams/`、他人未完成改动）。
4. **CRLF 不整篇改写**：改 CHANGELOG/README 前先测换行；改完复测 `LF == CRLF` 且无 BOM。
5. **写作用域**：release 不碰 `ui/**`、`src-tauri/src/**`、`tools/**`、`site/**`（下载页归下游环节）。
6. **发布前拿到队长 GO + 中间提交**；未 GO 只做构建准备，不打 tag、不建 Release。
7. **凭证只走运行时变量**：令牌从 `ai-info/仓库信息.txt` 或 `$env:GITEE_TOKEN` 读入变量，绝不打印、绝不写入仓库文件/日志/commit message。

## 1 收口文档（t5/t6 阶段）

- 版本三处一致：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`ui/js/app.js` 的 `appVersionLabel`；`Cargo.lock` 不手改，由构建刷新。
- `CHANGELOG.md` 顶部新增 `## YYYY-MM-DD · vX.Y.Z`：用户可感知变化、验收口径、真实测试计数、三处版本口径、已知限制、产物状态。
- `README.md`：「安装」产物表 + 复现命令，「版本与反馈」「开发状态 → 版本」同步；章节编号与锚点不变（新段落塞进既有节内，不加标题）。
- `docs/reports/YYYY-MM-DD-X.Y.Z-发布说明.md`：§1 主题与价值、§2 逐项功能/修复、§3 验证（引 qa 真实计数）、§4 兼容/限制/遗留、§5 产物、§6 发布记录、§7 版本口径与写作用域自检。

## 2 构建（Windows / 仓库自带工具链）

```powershell
$root='<repo>'; $env:RUSTUP_HOME="$root\.toolchain\rustup"; $env:CARGO_HOME="$root\.toolchain\cargo"
$env:Path="$env:CARGO_HOME\bin;$env:Path"; $env:TEMP="$root\.tmp-build"; $env:TMP=$env:TEMP
$env:npm_config_cache="$root\.tmp-build\npm-cache"; $env:npm_config_userconfig="$root\.tmp-build\npmrc"
npx --yes @tauri-apps/cli@2 build --bundles nsis     # 内含 cargo build --release
```

- **坑**：`npm_config_cache` 不指到工作区内会直接失败 `npm error ... rejected by your operating system`（沙箱拒写 `%LOCALAPPDATA%\npm-cache`）。
- 产物：`src-tauri\target\release\tech-writer.exe`、`src-tauri\target\release\bundle\nsis\TechWriter_<ver>_x64-setup.exe`。
- 构建会刷新 `Cargo.lock` 的 `tech-writer` 版本行 —— 提交时一并带上。

## 3 打包与校验（`dist/`，gitignore）

便携包结构与历史一致：`tech-writer.exe` + `README.md` + `src-tauri\resources\` 下 `ai-tools`、`billion-context`、`techwriter-server`、`xserver`（v1.31–v1.32 均 **1248 个条目**，可作对照）。

```powershell
Compress-Archive -Path "$root\.tmp-build\portable-<ver>\*" -DestinationPath "dist\TechWriter_<ver>_x64-portable.zip" -CompressionLevel Optimal
Get-Item dist\TechWriter_<ver>_x64-*
Get-FileHash dist\TechWriter_<ver>_x64-*, src-tauri\target\release\tech-writer.exe -Algorithm SHA256
```

`dist\SHA256SUMS-<ver>.txt`：三行、**大写哈希 + 两个空格 + 文件名**（setup / portable / tech-writer.exe），写完回算一遍。

## 4 提交与 tag

```powershell
git add -- <本轮 10~15 个文件>              # 再 git diff --cached --name-status 核对
git commit -F <msgfile>                      # 中文消息写临时文件，UTF-8 无 BOM
git tag vX.Y.Z                               # 轻量 tag，与历史一致
```

消息模板：`feat(scope): 用户可感知变化；…；release vX.Y.Z` + 正文列实现要点/验证计数/版本口径。

## 5 推送（本机两个网络坑）

```powershell
# Gitee：HTTPS + 运行时 token（token 从文件读入变量，不打印）
git push "https://<user>:$tok@gitee.com/<user>/tech-writer.git" main
git push "https://<user>:$tok@gitee.com/<user>/tech-writer.git" vX.Y.Z

# GitHub：443 常被污染/重置，改走 SSH；git 的 ssh 传输在沙箱里会因 sh.exe 无法建管道失败
# ⇒ 用 references/ssh-wrap.rs 编译的小 exe 作为 GIT_SSH（直接 CreateProcess，不经 shell）
$env:GIT_SSH="$root\.tmp-build\ssh-wrap.exe"; $env:GIT_SSH_VARIANT='ssh'
git push git@github.com:<owner>/<repo>.git main
git push git@github.com:<owner>/<repo>.git vX.Y.Z
git ls-remote git@github.com:<owner>/<repo>.git refs/heads/main refs/tags/vX.Y.Z   # 校验
```

推送后用 `git update-ref refs/remotes/origin/main <sha>` 同步已陈旧的本地区远端引用（否则 `git status` 假报 ahead）。

## 6 GitHub Release

```powershell
gh release create vX.Y.Z <setup> <portable> <sums> --repo <owner>/<repo> --title "…" --notes-file dist/RELEASE_NOTES_vX.Y.Z.md
gh release view vX.Y.Z --repo <owner>/<repo> --json tagName,isDraft,isPrerelease,url,assets
```

验收：3 个资产 `state=uploaded`，`size` 与本地一致、`digest=sha256:<实测>` 一致。

## 7 Gitee Release（API 走 Node fetch）

PS5.1 `Invoke-RestMethod` 与 `curl.exe` 在本机都遇 TLS 故障（`SEC_E_NO_CREDENTIALS` / 握手中断）⇒ 用 `references/gitee-release.mjs`（Node 24 自带 fetch/FormData/Blob）：

1. `POST /repos/{owner}/{repo}/releases` → 期望 **201**，记 `id`；`PATCH .../releases/{id}` 可改正文（200）。
2. `POST .../releases/{id}/attach_files`（multipart，字段 `access_token` + `file`）→ 期望 **201**。
3. **配额 400**：`{"message":"验证失败：文件大小已超出仓库附件配额：1 GB"}` ⇒
   `GET .../releases/{id}/attach_files` 拿每个附件 `id`/`size`（列表接口才有 id，release 详情里没有）→
   `DELETE .../releases/{id}/attach_files/{attId}` 只删**最老版本的便携包**（安装版与 SHA256SUMS 保留，旧包仍在 GitHub）→ 重传。
   v1.32.0 实测：删 v1.28.0/v1.28.1 便携包（204，释放约 59.2 MiB）后重传 201。

## 8 回填（第二提交）

- 发布说明 §5 换成实测体积/SHA256；§6 写 GitHub URL、Gitee release id、资产 size/digest 校验、配额轮转、6 条直链结果；文首状态改为「已构建并已发布」。
- README「安装 / 版本与反馈 / 开发状态」改「已发布」+ 双平台直链。
- `dist/`：`RELEASE_NOTES_vX.Y.Z.md`（=发布说明副本）、`SHA256SUMS-vX.Y.Z.txt`、`release-assets-vX.Y.Z.json`（键 installer/portable/binary/sums，**小写 sha** + size）；这些文件虽在 `dist/`（ignored）但历史都入库 ⇒ `git add -f`。
- 提交 `docs(release): vX.Y.Z 双平台发布回填 + 配额轮转 + 资产校验`，推两个远端；再用 `gh release edit --notes-file` 与 Gitee `PATCH` 把发布正文换成回填版。

## 9 验收清单（逐条要命令输出）

- [ ] 6 条直链 `HEAD` 全 200，`Content-Length` == 本地字节（`references/verify-links.mjs`）
- [ ] GitHub `assets[].digest` == 本地 SHA256；Gitee 附件 `size` == 本地
- [ ] 双远端 `ls-remote` 的 `main`/`vX.Y.Z` 与本地一致
- [ ] `git status` 只剩他人未完成的改动；本轮文件零遗漏、零夹带
- [ ] README/发布说明无「待构建/未发布/发布进行中」残留（CHANGELOG 历史条目除外）
- [ ] `site/` 未动，并在汇报里移交下载页数据（`dist/release-assets-vX.Y.Z.json` + `node site/check-data.js`）

## 10 失败分支与证据模板

见 `references/troubleshooting.md`：症状 → 原因 → 处理（npm cache、GitHub 443/SSH、sh.exe 管道、known_hosts、Gitee TLS、配额 400、remote-tracking 假 ahead），以及汇报用的证据清单模板。

## 11 安装与引用

- 仓库内：本文件即技能条目（与 `docs/skills/fpga-development.md` 同构，frontmatter 已符合格式）。
- 装进 DSH profile：复制为 `<profile>/skills/techwriter-release-publish/SKILL.md`，并把 `docs/skills/techwriter-release-publish/references/` 一并放在同级；同一 profile 的所有会话即可检索到。
- 可运行脚本：`references/ssh-wrap.rs`（GitHub SSH 固定 IP 包装器）、`references/gitee-release.mjs`（Gitee 建 Release/上传/配额轮转/正文回填）、`references/verify-links.mjs`（双平台 6 条直链校验）、`references/troubleshooting.md`（失败分支 + 证据模板）。
- 发布执行前先读本文件，不要凭记忆操作。

