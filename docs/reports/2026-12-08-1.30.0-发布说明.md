# TechWriter v1.30.0 发布说明（2026-12-08）· Remote-SSH 自动 X11 转发（方案A）

> 2026-12-08。**次版本**（基线 v1.29.5）：Remote-SSH 连接自动完成 X11 转发，不再需要手动
> `ssh -R 6000:127.0.0.1:6000`。体积与 SHA256 为构建后 `Get-Item` / `Get-FileHash` 实测回填。

## 1 变更

| 项 | 内容 |
| --- | --- |
| 自动 X11 转发 | 连接时若内置 X Server 在监听（127.0.0.1:6000），在启动远端 `techwriter-server` 的会话通道上、exec 之前自动发 `x11-req`（`MIT-MAGIC-COOKIE-1` / `single_connection=false` / screen 0）。sshd 接受后为该会话注入 `DISPLAY`/`XAUTHORITY`，远端 server 及其 PTY 终端继承，远端终端直接跑 `xclock`/`xdpyinfo` 即可 |
| x11 通道桥接 | 服务端回连的 `x11` 通道由客户端 handler 桥接到本机 6000；本机 X Server 未就绪时回 `CHANNEL_OPEN_FAILURE`，远端即时收到拒绝而非卡死 |
| 状态可见 | `remote_connect` 回传 `x11`（ok / denied / off / error）；连接 toast 与远端状态条显示「X11 已转发 / 被拒 / 未启用 / 异常」；终端面板 X11 按钮文案改为自动转发口径 |
| 寄存器位域图字号 | 位域图（字段名、bit 标注、位号标尺、悬浮标签、泳道高度）改为跟随「寄存器字号」缩放：默认 12px 时字段名由 9px 提到约 10.8px、bit 标注由 8px 提到约 9px；可通过设置滑杆（10–18px）或寄存器面板 −/+/Ctrl+滚轮放大到字段名约 16.2px |
| 兼容性 | 无持久化 schema 变更；远端 sshd 需 `X11Forwarding yes`（被拒只影响 DISPLAY，连接/编辑/终端不受影响） |

## 2 验证

- `cargo check`：**0 warning**
- `cargo test`：**104 passed / 0 failed / 6 ignored**。新增：协议级端到端（进程内 sshd 桩 + 假 X Server，验证 `x11-req → x11 通道 → 桥接 → 回显`）、双向桥接单测、状态序列化；另 1 条 `#[ignore]` 真机用例
- Node 全量回归：**35/35 PASS**（新增 `tools/test-x11-forward.js` 10 条静态回归）
- **真机（2026-12-08，192.168.125.131 / RHEL 8.10）**：`x11 状态：ok`；远端 `xdpyinfo` exit=0，`name of display: localhost:10.0`、`version number: 11.0`、`vendor string: HC-Consult`（本机 VcXsrv 1.20.14）。详见 `docs/reports/2026-12-08-X11自动转发实现与验证.md`

## 3 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.30.0_x64-setup.exe | 36602123 B | `553EB30DB45B0EAE1B7160F1D7F1C9ED594E1B8B8BA50F5B887F52B816BABBDA` |
| TechWriter_1.30.0_x64-portable.zip | 42598780 B | `BA4CA336920B72B5A574A8F07D2820B90984C048F4F13A71E05CCA04655244FB` |
| tech-writer.exe | 36856320 B | `800F28788D7CCE0BC204879A73FECAF9BE28D314384CC2E02A00AFEBB363DBDE` |
| SHA256SUMS-v1.30.0.txt | 284 B | `2F2FAD3933B53AA52A312BF7E2C189774445BC22CB744DE0CF684AC8BD82656A` |

## 4 发布记录

- **GitHub 已发布（2026-12-08T10:28:52Z）**：tag `v1.30.0` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.30.0>；3 个资产由 `gh release view` 回读 size/digest 与本机一致（36,602,123 / 42,598,780 / 284 B），3 条直链跟随重定向后 HTTP 200 且字节数一致。
- **Gitee 已发布**：Release id **1424333**（创建 HTTP 201）；3 个附件上传均 HTTP 201（size 一致），API 回读 HTTP 200；3 条直链 HTTP 200 且 Content-Length 与本机一致。Gitee 自动附带的源码 `v1.30.0.zip` / `.tar.gz` 亦在附件列表中。
- **双平台合计 6 条直链全部 200**（安装版 / 便携版 / SHA256SUMS × GitHub / Gitee）。
- **站点数据已回填**：`site/releases.json` + `site/index.html` 内嵌快照 + `site/check-data.js`（CURRENT=1.30.0）更新，`node site/check-data.js` **17/17 通过**。
- 发布提交：`2ea9e27`（版本号/CHANGELOG/README/发布说明/实现与验证报告/测试用例）；站点与收口文档随后单独提交（tag 指向 `2ea9e27`，站点提交不移动 tag）。

## 5 已知限制

- 远端 `sshd_config` 需 `X11Forwarding yes`；被拒时状态为 `denied`，连接与编辑功能不受影响。
- X Server 在连接**之后**才启动的会话不会自动获得 `DISPLAY`，需重连一次（UI 已提示「下次连接起自动转发」）。
- 本机 X Server 未运行时按 `off` 处理、不发 `x11-req`。
- 未处理 `xauth` 协议（本机 VcXsrv 固定 `-ac`）。
- 安装器仍使用 Tauri 默认 `downloadBootstrapper`：目标机器缺少 WebView2 运行时且网络较慢时，安装阶段会在下载/检查 WebView2 上停留较久（本机网络无法获取离线运行时安装包，未改为随盘离线包）。
- 回归项 `RENDER-SCROLL-2026-12-07` 仍 OPEN（须在 2026-12-14 前补验；本次 12-08 发布未逾期）。
- **待补验（用户反馈）**：其他机器上「打开慢/卡在加载检查」尚未定位（无对方机器的 sf-desk.log / 卡住时截图）；本版未改变启动与 WebView2 初始化路径，若仍复现请提供 `<安装目录>\sf-desk.log` 与卡住阶段截图。
