# 失败分支速查 + 汇报证据模板

本机（Windows 10/11 + DSH 沙箱 workspace-write + 国内网络）实测踩坑记录，来源 v1.32.0 发布过程。

| 症状 | 原因 | 处理 |
|---|---|---|
| `npm error ... rejected by your operating system`（`npx` 任一包） | npm 默认 cache 在 `%LOCALAPPDATA%\npm-cache`，沙箱只允许写工作区 | `$env:npm_config_cache="<repo>\.tmp-build\npm-cache"; $env:npm_config_userconfig="<repo>\.tmp-build\npmrc"` |
| `git push` github：`Could not resolve host` / `Recv failure: Connection was reset` / `Failed to connect ... 443` | github.com 的 DNS 被污染（返回 20.6.7.17、205.251.194.8、172.182.252.133 等假 IP）+ 443 被阻断；**22 端口通**且 SSH 认证正常 | 改走 SSH：`git push git@github.com:<owner>/<repo>.git ...`，并用 `references/ssh-wrap.rs` 固定可用的 GitHub IP（140.82.112.3 / 140.82.113.3 / 20.205.243.166 实测可用） |
| `sh.exe: *** fatal error - couldn't create signal pipe, Win32 error 5` | 沙箱禁止程序创建命名管道；`GIT_SSH_COMMAND` / `core.sshCommand` 会被 git 交给 sh.exe 解释 | 改用 `GIT_SSH=<自编译 exe>`（git 直接 CreateProcess，不经 shell），配 `GIT_SSH_VARIANT=ssh` |
| `Host key verification failed` | `~/.ssh/known_hosts` 无 github.com 条目，且沙箱不让写 `~/.ssh` | 指定工作区内文件：`-o UserKnownHostsFile=<repo>\.tmp-build\known_hosts -o StrictHostKeyChecking=no`；首次连接会把 host key 写进该文件 |
| Gitee API：`基础连接已经关闭: 接收时发生错误`（PS 5.1 `Invoke-RestMethod`） | PS 5.1 默认 TLS 版本偏低 | 要么 `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12`，要么直接用 Node `fetch`（推荐，见 `references/gitee-release.mjs`） |
| `curl: (35) schannel: AcquireCredentialsHandle failed: SEC_E_NO_CREDENTIALS` | 受限令牌下 Windows schannel 取不到凭证 | 不要用 `curl.exe` 调 API 上传；改用 Node `fetch` + `FormData`/`Blob` |
| 上传附件 `HTTP 400 {"message":"验证失败：文件大小已超出仓库附件配额：1 GB"}` | Gitee 仓库附件总额 1 GB 已满（每个版本的 setup≈36 MB + portable≈42 MB） | 只轮转**最老版本的便携包**（安装版与 SHA256SUMS 保留，旧包仍可从 GitHub 下载）；附件 `id` 只能从 `GET /releases/{id}/attach_files` 拿，release 详情接口不给。v1.32.0 实测删 v1.28.0/v1.28.1 便携包（204，释放 ~59.2 MiB）后重传 201 |
| `git status` 假报 `[ahead N]`，但远端已是最新 | 用完整 URL 推送不会更新本地 remote-tracking ref | `git update-ref refs/remotes/origin/main <远端 sha>`（sha 用 `git ls-remote` 核） |
| `npx @tauri-apps/cli@2 build` 报 `Could not create ... sh.exe`（Windows） | MinGit 的 sh 在受限环境不稳定 | 在仓库根目录运行 `cargo build --release --manifest-path src-tauri/Cargo.toml`，再用 `powershell -ExecutionPolicy Bypass -File tools\build-inno.ps1` 生成三卡片安装包 |

## 汇报证据模板

一次发布汇报必须包含（每条都要有命令输出支撑，禁止估算）：

1. 版本三处：`Cargo.toml` / `tauri.conf.json` / `appVersionLabel`（附行号）
2. 构建：命令 + exit code + 耗时 + 产物路径
3. 产物：setup / portable / exe / SHA256SUMS 的体积 + SHA256（`Get-Item` / `Get-FileHash`）
4. git：`feat` 提交 sha + tag sha + `docs(release)` 提交 sha + 双远端 `ls-remote` 结果
5. GitHub：Release URL + 每个资产 `state/size/digest`
6. Gitee：release id + 每个附件 `id/name/size` + 配额轮转明细（删了什么、HTTP 码、释放多少）
7. 直链：6 条 `HEAD` 状态码 + `Content-Length` 是否等于本地字节
8. 未做项：如 `site/` 下载页未回填，写明移交物（`dist/release-assets-<ver>.json` + `node site/check-data.js`）
9. 工作区状态：他人未提交改动清单（避免把并行工作误算进本次发布）

## 2026-12-24 一键发布脚本（Inno Setup 7 + DigWriter）新增坑

| 症状 | 原因 / 处理 |
|---|---|
| `The following paths are ignored by one of your .gitignore files: dist` | `dist/` 本就在 `.gitignore`，发布产物只留本地；提交清单不含 `dist` |
| `-Resume` 报 `Empty path name is not legal` | 旧版把 `$manifestPath` 定义在 `if (-not $Resume)` 块内；已把定义提前 |
| Step 9 报 `[ERROR] remote: Powered by GITEE.COM ...` | PS5.1 在 `$ErrorActionPreference='Stop'` 下把 `git push ... *> $null` 的 stderr 当 NativeCommandError；改为局部 EAP=Continue 且 `2>&1 | Out-Null` 后检查 `$LASTEXITCODE`。删除通常已成功，可用 `git ls-remote --tags gitee "refs/tags/v*"` 与 `gitee-release.mjs prune` 复核 |
| Gitee release 详情没有附件 id/size | 附件列表要走 `GET /releases/{id}/attach_files`（`gitee-release.mjs list` 已改） |
| 中文 `.ps1` 解析乱码 | 用脚本写文件时确认 UTF-8 **带 BOM** |
| 发布脚本/说明里的版本与站点不一致 | 统一由 `tools/release.ps1` + `tools/release-docs.mjs` 更新；`site/check-data.js` 为最终门禁 |
