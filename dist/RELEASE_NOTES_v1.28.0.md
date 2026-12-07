# TechWriter v1.28.0

停靠布局重构（拖拽 / 交互卡顿与布局质量），以及不依赖 SSH 的本地终端 cmd / PowerShell；基线 v1.27.0。

## 主要变更

- **停靠布局重构**：`defaultRenderer:'always'` 常驻渲染，16 个面板节点全程 connected，删除 600ms 巡检与 `#dock-stash` 暂存区；拖拽/缩放期间 0 次持久化写入（结束后 300ms 防抖写 1 次）；六组骨架 nav/data/editor/term/tools/assets = 4/4/1/2/3/2 共 16 面板（列优先建组、尺寸走 `initialWidth`/`initialHeight`）；工具条 6 项、3 套预设（写作 / 校对 / 编码）、`Ctrl+Alt+R` 重置、浮动组上限 3；持久化 schema v7（旧 v6 备份到 `.bak` 后重建，关掉的面板按 `hidden` 补齐）；退出停靠 16 面板完整还原原三栏位置。四档几何实测 1440/1280/1024/940 → 编辑区 780/684/492/440（±3），940×600 下 16/16 标签可达（13 直接 + 3 经 `▾`）。
- **本地终端 cmd / PowerShell**：`portable-pty` 0.9 后端 + `local_term_*` 命令与 `local-term` 事件流，前端与 Remote-SSH 远端终端共用同一套标签/缩放/关闭；cmd 启动即 `chcp 65001`、PowerShell 走 UTF-8，中文不乱码；多标签并存、`exit N` 显示退出码、应用退出 `shutdown_all` 清理全部子进程（实测无残留）。
- **验证**：停靠 `test-dock-dom` 28/28、`gui-smoke` 29/29、`gui-selftest` 31/31（pm sign-off）；本地终端 E.1–E.8 全过（qa 验收 pass）；全量 Node 回归 30/30；`cargo check` 零 warning。
- **遗留**：P1-01 本地终端全局锁（仅调试直调 API 可达，下轮必修·架构级）；E.9 Remote-SSH/SFTP 真机共存未验（发布后补验，失败按 P0 返工）；1.27 继承 P1（DEF-03/04 帧指标、drawio 文本提交人工抽查、≥1920 列宽、`--ink-2` 空 token）。

## 产物

- `TechWriter_1.28.0_x64-setup.exe` - 28,318,096 B（27.01 MiB）
- `TechWriter_1.28.0_x64-portable.zip` - 31,036,170 B（29.60 MiB，含 `tech-writer.exe` 36,748,288 B）
- `SHA256SUMS-v1.28.0.txt` - 校验值文件（281 B）

SHA256：

```
0837EA136BCCD6DFB2DE8ABE79D30BC86BCC0A4A2806B202DC8020429355EC28  TechWriter_1.28.0_x64-setup.exe
7CC7936BE8DB25D3958991C792089EF38FB100BBCF23D328FD9DF8AB6A21F787  TechWriter_1.28.0_x64-portable.zip
5B04C26D99EF2D09F831E2E72C0789CA1E59419CF6CF95AE4C447312C6F28B0A  tech-writer.exe
```

体积与 SHA256 均为本机构建后 `Get-Item` / `Get-FileHash` 实测；便携版 zip 共 933 个条目，顶层 `tech-writer.exe` / `README.md` / `ai-tools` / `billion-context` / `techwriter-server`，打包的是 `tauri build` 打完 NSIS 后写入 bundle type 信息的 exe。完整说明见 `docs/reports/2026-12-07-1.28.0-发布说明.md` 与 `CHANGELOG.md`。
