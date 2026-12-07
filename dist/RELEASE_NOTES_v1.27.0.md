# TechWriter v1.27.0

寄存器定义一键出 UVM RAL（验证侧视图）；交付前把 6 类文档结构问题汇总成一屏可复制清单；AI 回答末尾带可点击的文档出处，工作区快照附可引用锚点索引。

## 主要变更

- **UVM RAL 导出**：寄存器面板「代码」→ `UVM · RAL(.sv)`，生成 `package` / `uvm_reg_block` / `uvm_reg` / `uvm_reg_field` 四层子集；access 白名单外按 `RW` 并在文件头记原值；`RSVD` 与地址空隙不建字段；寄存器严格宽于 64 位只加 `UVM_REG_DATA_WIDTH` 注释、不拆分。
- **文档体检**：右键「文档 → 文档体检」（图表面板头另有按钮），6 类问题一屏汇总并可复制分组 Markdown —— `/ref{}` 断链、图表缺题注、图未被引用、表格列数不齐、术语未使用与别名冲突、资源缺失；断链与「复制评审清单 → 断链」同源同数。
- **AI 回答附出处**：回答末尾「出处：」渲染为可点击条目（`path#anchor`），当前文档优先按 `#id` → 图表锚点 → 标题文本跳转，跨文档走既有通道，找不到必提示；无出处显示「未引用」。
- **工作区锚点索引**：AI「工作区」预览的快照新增 `## 可引用锚点` 节（`#fig:` / `#tab:` / `#sec:` / `#reg:NAME`，单文档 ≤8 个、整节 ≤200 行）。
- **修复**：工作区快照标题扫描跳过代码围栏（反引号/波浪线，长度不同不互闭），伪标题与伪锚点不再进入快照。

## 产物

- `TechWriter_1.27.0_x64-setup.exe` - 28,252,825 B（26.94 MiB）
- `TechWriter_1.27.0_x64-portable.zip` - 30,929,663 B（29.50 MiB，含 `tech-writer.exe` 36,465,152 B）
- `SHA256SUMS-v1.27.0.txt` - 校验值文件（281 B）

SHA256：

```
92BE86B32552DA33F3D53BA84145381C26495E77A3C99BD5EFD85192A36BC9F4  TechWriter_1.27.0_x64-setup.exe
6BF54CF68A12A7B0EC55DC7FFEFC192A7FF31D4386C82A072E0BFEB764B14745  TechWriter_1.27.0_x64-portable.zip
70C6BFFFCB87F557228829A1145109BBB9FA1E5631FFC73EB21C29409AC07B36  tech-writer.exe
```

体积与 SHA256 均为本机构建后 `Get-Item` / `Get-FileHash` 实测。完整说明见 `docs/reports/2026-12-07-1.27.0-发布说明.md` 与 `CHANGELOG.md`。
