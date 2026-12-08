# TechWriter v1.29.5 发布说明（2026-12-08）· 字号设置 / 寄存器缩放与柔化 / 启动占位 / 终端滚动与字号

> 补丁版本（基线 v1.29.4）。体积与 SHA256 均本机实测。

## 1 变更

| 项 | 内容 |
| --- | --- |
| 面板字号 | 设置 → 字体大小，11–18px，持久化（--panel-font-size） |
| 寄存器字号/缩放 | 10–18px，同时作为寄存器图缩放；寄存器面板工具条 − / % / + |
| 寄存器渲染柔化 | 去阴影、组头背景降为 --paper-2、重叠提示改 accent-bg、位格去斑马纹 |
| 启动占位 | boot-splash：head 内联样式，首帧即有画面，load 后淡出（4s 兜底） |
| 终端滚动 | 修双层滚动：.dv-view overflow:hidden + xterm overscroll-behavior:contain |
| 终端字号 | Ctrl+滚轮 9–22px，持久化，多终端同步并 refit |

## 2 验证

- 全量 Node 回归 **34/34 PASS**
- 真机：面板字号 13→16、寄存器字号 12→15、缩放按钮 15→16 且持久化；启动占位加载后移除

## 3 产物

| 产物 | 体积 | SHA256 |
| --- | --- | --- |
| TechWriter_1.29.5_x64-setup.exe | 36589794 B | `B3D2B7F7030374C84CC92C87B70215A084D25ADCA8107DB4F6A886665053ACB7` |
| TechWriter_1.29.5_x64-portable.zip | 42583507 B | `89B7678E7D536A23BE6A4650B204AFDD5BEED1C42607AF2E39B2EE04D43A7C2A` |
| tech-writer.exe | 36804608 B | `DA89802672D71D6FD6F4EC73843021172AA9AD5B7314704211CD17076C2D9C4C` |
| SHA256SUMS-v1.29.5.txt | 284 B | `DCB416DDEA0F17161DA3D207E436B3BF1E54BDD6F2093821F0F704BC10218BA1` |

## 4 发布记录

（发布后回填。）

## 5 已知限制

- SSH X11 自动转发（x11-req + x11 通道，MobaXterm 式）尚未实现，需手动 ssh -R。
- RENDER-SCROLL-2026-12-07 仍 OPEN（12-14 前补验）。
