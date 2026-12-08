# TechWriter v1.29.1

浮动窗间距、圆角、8 向手柄命中、× 关闭误触与可发现性修复；基线 v1.29.0。

**验收口径**：qa 可计算项全绿（verdict = pass（条件性））；真机 V1–V9、性能帧指标与 `gui-*` 门禁因沙箱无 WebView2 未验；`RENDER-SCROLL-2026-12-07` 仍 OPEN，须在 **2026-12-14 前**完成补验，逾期 1.30 不得发版且该回归不得关闭。详见发布说明 §4。

## 主要变更

- **间距/坐标统一**：`FLOAT_INSET=16`（停靠区四边）+ `FLOAT_STACK_STEP=32` 层叠带回绕；新增 `dockArea()` / `toDockRect()` 统一 `floatRect` / `existingFloatRects` / `sanitizeGrid` / 恢复路径坐标，消除 48/32/8px 错位与可被 clamp 到 0 间隙的问题。
- **圆角/手柄**：容器 12px + 标题栏上两角/内容下两角 11px 同心（= 12 − 1px 描边）；容器 `overflow:visible` 不再裁手柄，8 向手柄边 8px/角 12×12；overlay host 仅 `contain:layout`（不裁投影）。
- **关闭防误触/可发现性**：× 视觉 18×18、命中 24×24（`::before inset:-3px`、z-index 1000），仅 hover/focus 可点；按住 × 拖动 ≥4px 不误关；标题栏显示面板名；活动浮窗 accent 强调；关闭 toast 提示可从「面板 ▾」重开；第 4 浮窗 toast。
- **兼容**：`ui/vendor/**`、停靠几何/持久化 schema v7/终端 0 改动；`test-ui-polish` 8 条断言口径同步；新增 `tools/test-float-ux.js`（D1.1–D1.10）。

## 验证（版本收口字节上复跑）

- Node 全量 **33/33**；`test-float-ux` **26 PASS / 2 SKIP / 0 FAIL**（28 项；SKIP 为 jsdom group 限制）；`test-dock-dom` **28/28**；`test-ui-polish` 40/0/4skip；`test-ui-chrome` 27/27；`test-settings-panel` 6/6；`test-markdown-ext` 38/38；`render-view-verify-fix` PASS。

## 产物

- `TechWriter_1.29.1_x64-setup.exe` - 28,335,509 B（27.02 MiB）
- `TechWriter_1.29.1_x64-portable.zip` - 31,049,265 B（29.61 MiB，含 `tech-writer.exe` 36,761,088 B）
- `SHA256SUMS-v1.29.1.txt` - 校验值文件（281 B）

SHA256：

```
9E8AE60F80654FA8356F87F593061BC0F49232CB69CB622C0EA05A79D1A7E5E8  TechWriter_1.29.1_x64-setup.exe
9B0A075542EFFB2567EA6668068F05A4BE1F2CCF0B9B393D457D2BEFD55845C8  TechWriter_1.29.1_x64-portable.zip
3EA3511BAD0D2062A1BA01EAFB2E80DB93649A0F7C82ADB880F93DC345A9AC0A  tech-writer.exe
```

体积与 SHA256 均为本机构建后 `Get-Item` / `Get-FileHash` 实测；便携版 zip 共 933 个条目，顶层 `tech-writer.exe` / `README.md` / `ai-tools` / `billion-context` / `techwriter-server`，打包的是 `tauri build` 打完 NSIS 后写入 bundle type 信息的 exe。完整说明见 `docs/reports/2026-12-08-1.29.1-发布说明.md` 与 `CHANGELOG.md`。
