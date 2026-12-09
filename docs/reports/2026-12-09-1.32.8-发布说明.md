# TechWriter v1.32.8 发布说明（2026-12-09）· 内置 Xorg + X Server 可配置/可诊断

> **已构建（`tauri build --bundles nsis` exit 0）并在 GitHub / Gitee 双平台发布**。体积/SHA256 为 `Get-Item` / `Get-FileHash` 实测，发布记录见 §5/§6。

## 1 主题与用户价值

| 场景 | v1.32.7 之前 | v1.32.8 |
| --- | --- | --- |
| 公司云桌面拦截 `vcxsrv.exe` | 起不来，只能手动配 MobaXterm | 自动改用**随包内置 Xorg**（Xming 6.9 / Xorg 1.20），无需安装 |
| X 起不来原因 | 只写日志 | 右上角 X11 胶囊 + 设置「诊断」显示检查项与日志尾部 |
| 自定义 X Server | 只能改环境变量 | 设置里填路径/参数，保存并重启 |
| 工具菜单 | 有「启动/停止 X Server」 | 删除；右上角胶囊为唯一入口 |

## 2 改动清单

- 内置 Xorg：`resources/xorg/`（Xming.exe + xkb/locale/DLL，约 7.7 MB，GPLv2 COPYING 随包）；启动链为 复用本机已有 X Server → 自定义后端 → **内置 Xorg** → 内置 VcXsrv。
- Xming 适配：去掉不支持的 `-listen tcp` / `-logfile`，显式 `-screen 0 1920x1080x24`；TEMP/TMP 指向应用数据目录。
- 自定义后端：`xserver_set_backend` + 设置段，占位符 `{display}{port}{log}{fonts}`，失败原因持久化 `last_error`。
- 诊断：`xserver_diagnose` 检查内置 VcXsrv/Xorg 存在性、临时目录可写、端口监听、日志尾部 40 行。
- 精简：删除「工具 → 启动 / 停止 X Server」。

## 3 验证

- 真机 CDP：实际运行后端 `...\release\xorg\Xming.exe`，`running=true`，`127.0.0.1:6000` 监听，进程为 **Xming**（无 vcxsrv）；诊断 5 项全绿。
- Rust：`cargo test xserver` 7/7；全量 116 passed / 0 failed / 7 ignored。
- Node：`run-static-regression.ps1` **48/48 PASS**（含 `test-x11-forward`、`test-xserver-diag`）。
- 便携包含 `xorg/`，大小 55,061,422 B。

## 4 已知限制

- 内置 Xorg 为 Xming 6.9（Xorg 1.20），无 MobaXterm 的会话管理/SSH 聚合；X11 转发仍由 Remote-SSH 的 x11-req 通道完成。
- 云桌面若禁止一切未签名 exe，Xorg 同样可能被拦；此时仍可在设置里指向已放行的 X Server。
- `site/` 下载页未动，数据见 `dist/release-assets-1.32.8.json`（若生成）。

## 5 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| `TechWriter_1.32.8_x64-setup.exe` | 45,931,153 B | `805FC9415CF4B0361D60E55D631FC01C05EF72778A0BE877B3CA02E63DE979DC` |
| `TechWriter_1.32.8_x64-portable.zip` | 55,061,422 B | `BBE06DB8EB6C88CB0F691F27E020B0B25C2FB6807FB889F74754BB34ACC65EFC` |
| `SHA256SUMS-v1.32.8.txt` | 284 B | `7ADE576E0ACD10AD6F019952454638C99EB325DD2908D5E914E536AF108F1D74` |
| `tech-writer.exe`（便携包内） | 37,660,672 B | 见 sums |

## 6 发布记录（2026-12-09）

- 提交与 tag：feat `2de4e77`，轻量 tag `v1.32.8`（双远端已推）。
- GitHub：<https://github.com/xydd945/TechWrite/releases/tag/v1.32.8>，3 资产 uploaded，size/digest 与本地一致。
- Gitee：Release id **1427985** → <https://gitee.com/wymvelyaten/tech-writer/releases/tag/v1.32.8>；附件 setup 45,931,153 B、portable 55,061,422 B、sums 284 B，均 HTTP 201。
- 配额轮转：删除 v1.32.3（51,724,872 B）与 v1.32.5（51,728,496 B）便携包，均 HTTP 204，释放 103,453,368 B。
- 双平台 6 条直链 HTTP 200，`Content-Length` 与本地一致。

## 7 版本口径

- 版本三处：`Cargo.toml` = `tauri.conf.json` = 1.32.8，`appVersionLabel` = `v1.32.8`。
- 写作用域：`src-tauri/src/xserver.rs`、`src-tauri/resources/xorg/**`、`ui/**`、`tools/test-*.js`、`CHANGELOG.md`、`README.md`、本报告与 `dist/` 发布物；`site/**` 未动。
