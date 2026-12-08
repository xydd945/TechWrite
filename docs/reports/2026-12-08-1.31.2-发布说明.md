# TechWriter v1.31.2 发布说明（2026-12-08）· 寄存器折叠口径 + X11 连接前自动启动

> 2026-12-08。行为调整 + 缺陷修复：寄存器折叠默认只收字段表；Remote-SSH 连接前自动拉起内置 X Server，
> 修复 app 终端里 `vivado` 报 `Error: Your 'DISPLAY' is not set`。

## 1 变更

### 1.1 寄存器折叠：默认只折表，位域图保留

- 文档里每个寄存器块仍默认折叠**字段表**（保留寄存器头与「N 字段 · 32 位」摘要）。
- **位域图默认保持可见**，不再随字段表一起收起；折叠按钮 title 会写明「位域图保持可见；在设置中可改为一起收起」。
- 设置 → **寄存器图形** 新增开关「折叠字段表时同时收起位域图」：勾选后 `body.reg-fold-graphic` 生效，折叠时位域图一起隐藏；该选择写 `localStorage`（`sf-desk-reg-fold-graphic`），重开文档/应用后恢复。
- 打印与导出仍始终展开字段表与位域图；注入的按钮/摘要不写回 Markdown。

### 1.2 app 终端 DISPLAY 修复

- **现象**：在 app 的远端终端里执行 `vivado` 报 `Error: Your 'DISPLAY' is not set. Please sure your DISPLAY environment variable`。
- **根因**：v1.31.0 的方案 A 只在「连接那一刻内置 X Server 已在监听 6000」时才在 SSH 会话通道请求 `x11-req`。如果先连接、后点 X11（或从未点），sshd 不会给该会话注入 `DISPLAY`/`XAUTHORITY`，`techwriter-server` 的 PTY 继承不到，终端里所有 GUI 程序都看不到 DISPLAY。
- **修复**：`remote_connect` 在 SSH 握手成功后、上传/启动远端 server 前调用 `ensure_x11_forward`：若 6000 未监听则自动启动内置 VcXsrv（GLX 优先，失败由 xserver 内部回退 `-nowgl`），等端口就绪后再发 `x11-req`；启动失败只记日志，连接照常可用。连接 toast 对 `off` / `error` 给出「本次终端没有 DISPLAY，重连前确认 X Server 可启动」的提示。
- 真机效果：更新后直接连接 Remote-SSH 即可在 app 终端里跑 `xclock` / `vivado -mode gui`，不需要先手动点 X11；已连接的旧会话需重连一次才拿到 DISPLAY。

## 2 验证

- `tools/test-registers-view.js` → **31 通过，0 失败**（新增：默认不折叠位域图、`setGraphicFold` 持久化与 body 类、设置开关与 app.js 接线、CSS 只在该设置下隐藏位域图）。
- `tools/test-x11-forward.js` → **PASS=10 FAIL=0**（新增：`ensure_x11_forward` 存在、`remote_connect` 先调它、内部自动 `xserver::start`）。
- Node 全量回归：**42/42 PASS**。
- `cargo check`：**0 warning**。
- 真机需复验：寄存器折叠观感与设置切换、连接后终端 `echo $DISPLAY` 应为 `localhost:10.0`、Vivado 能否出窗、连接 toast 的 X11 文案。

## 3 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.31.2_x64-setup.exe | 36621371 B | `17EC028FA74380177AAED30B378FB131E7DB5680F40D89BEEE808F9298565726` |
| TechWriter_1.31.2_x64-portable.zip | 42619255 B | `B5567F02CB36BBAD60AB26AE2094F2D0D1C7442E5C7DB89626FCC47676CC48F1` |
| tech-writer.exe | 36877312 B | `8AC32CBDB3A537053E168704358B067DC833E1A6C75B1749E31F05CB08A95F63` |
| SHA256SUMS-v1.31.2.txt | 284 B | `F82AF9A42FF0E8AC66D3EE05DEC0D2C98EF2581F632DBC35B8E24452F2C1E1D3` |

## 4 发布记录

- **GitHub 已发布**：tag `v1.31.2` + Release <https://github.com/xydd945/TechWrite/releases/tag/v1.31.2>；3 个资产 `gh release view` 回读 size/digest 与本机一致（36,621,371 / 42,619,255 / 284 B）。
- **Gitee 已发布**：Release **1425819**（创建 HTTP 201）；安装版与校验文件 HTTP 201；便携包因仓库附件 1 GB 配额先删除 **v1.29.3 / v1.29.4 便携包**（约 85 MB，安装版/校验文件保留），再上传 HTTP 201；API 回读 HTTP 200。
- **双平台合计 6 条直链全部 200**（安装版 / 便携版 / SHA256SUMS × GitHub / Gitee）。
- **站点数据已回填**：`site/releases.json` + `site/index.html` 内嵌快照 + `site/check-data.js`（CURRENT=1.31.2）更新，`node site/check-data.js` **17/17 通过**。
- 发布提交见 `git log`（v1.31.2 tag），站点回填单独提交。

## 5 已知限制

- 自动启动 X Server 会以连接为触发；连接失败时进程可能仍在运行，可从菜单「启动 / 停止 X Server」手动停掉。
- Gitee 附件配额 1 GB 仍处于轮转状态：旧版大包以 GitHub 为主，Gitee 优先保留最近版本二进制。
- `RENDER-SCROLL-2026-12-07` 仍 OPEN（须 2026-12-14 前补验）。
