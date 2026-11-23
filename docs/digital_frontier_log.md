# 数字电路算法与 CPU 设计前沿已发送记录

> 发送前先查本表，优先覆盖尚未出现过的方向。

| 日期 | 编号 | 标题 | 方向 | 发送状态 | 来源 |
| --- | --- | --- | --- | --- | --- |
| 2026-11-23 | DF-01 | Ramping Up Open-Source RISC-V Cores（CVA6S+ / C910 能效对比） | 超标量 / 乱序执行 / 面积与能效 | 已发送 | arXiv:2505.24363 |
| 2026-11-23 | DF-02 | Profile-Guided Temporal Prefetching（Prophet） | 缓存与预取 / 软硬件协同 | 已发送 | arXiv:2506.15985（ISCA 2025） |
| 2026-11-23 | DF-03 | Titan-I：开源高性能 RISC-V 向量核 | 向量架构 / 乱序执行 / 布线感知 floorplan | 已发送 | MICRO'25 pp.675-690（ACM DL 10.1145/3725843.3756059） |
| 2026-11-23 | DF-04 | 香山昆明湖 V2R2 微架构 | 超标量乱序 / ROB 压缩与 RAB / CHI L2 / 向量扩展 | 已发送 | XiangShan 官方 User Guide（Kunminghu V3）+ ISCA'25 Tutorial |

## 待发候选（已发现但未发送）

- LEN5：模块化乱序边缘 RISC-V CPU（RISC-V Summit Europe 2025）
- 分支预测：microcode 分支误预测分析（CC 2025）、软件辅助分支预测（By-Software Branch Prediction in Loops）
- 形式验证 / 低功耗方向：待补充
- 向量方向延伸：Ara（ETH lane-based）、Saturn（Berkeley）与 Titan-I 的面积/ILP 取舍对比
- 存储层次：预取与 snoop 共享 banked 仲裁的实测数据、CHI Issue E.b 的跨时钟域处理
