# UVM / SystemVerilog 技巧已发送记录

> 发送前先查本表，避免重复。按"由基础到进阶"的顺序推进。

| 日期 | 编号 | 主题 | 关键结论 | 发送状态 | 来源 |
| --- | --- | --- | --- | --- | --- |
| 2026-11-23 | UVM-01 | 工厂覆盖：先注册再 create | 覆盖必须在 `super.build_phase()` 之前；优先 by_type；plusarg 做回归开关；`print_topology()` 自检 | 已发送 | Verification Academy UVM Factory 参考 / 论坛 |
| 2026-11-23 | UVM-02 | 约束性能：soft 不是默认值 | soft 会压制分布造成覆盖空洞；solve...before 只用于真有依赖的变量；约束内不调 function；不用的字段 `rand_mode(0)` | 已发送 | DVCon《Improved Performance of Constraints》《Unconstrained UVM SystemVerilog Performance》 |
| 2026-11-23 | UVM-03 | 覆盖率三处改进 | `iff` 门控、`option.per_instance`、`wildcard bins` + default bin | 已发送 | Verilab《Effective SystemVerilog Functional Coverage》(SNUG) |
| 2026-11-23 | UVM-04 | `ASSERT_STATIC_LINT_ERROR` 静态检查宏 | 用 1/2 作为 cast 位宽，制造"仅在参数非法时出现"的位宽不匹配，交由 lint 在 elaboration 期报错；非仿真检查，依赖 lint 规则 | 已发送 | OpenTitan `prim_assert.sv`；systemverilog.us 分析文章 |
| 2026-11-23 | UVM-05 | `uvm_config_db` 三重匹配 | 路径 / 类型 / 时序必须同时正确，任一错位只 warning 不报错；相对路径取调用者自身层次；结构体类型需放公共 package；config_db 优于 resource_db 的刚需是层次可见性 | 已发送 | Verification Academy 论坛 + UVM 1.1c 参考；theartofverification.com |
| 2026-11-23 | UVM-06 | objection 与 drain time | drain 只在计数归零后生效，中途 raise 会中止；组件级与 phase 级取最大值作下限；跨 phase raise/drop 是反模式 | 已发送 | Verification Academy UVM 1.1c `uvm_objection` 参考 |
| 2026-11-23 | UVM-07 | `analysis_port` 非阻塞广播与反压 | `write()` 是零耗时 function，无握手无反压；需异步消费用 `uvm_tlm_analysis_fifo` 桥接；FIFO 无界，需水位监控；多 subscriber 调用顺序不保证 | 已发送 | theartofverification.com / vlsitrainers.com / The Octet Institute |
| 2026-11-23 | UVM-08 | 轮询优先级仲裁器（grant mask） | 单 mask 寄存器 + 两级优先编码器实现无饥饿轮转；穷举 255 种请求验证 grant 始终为单比特子集，最坏等待 = N 拍；复位值决定首轮优先级倾向 | 已发送（巧妙小设计） | 自主设计 + 穷举仿真验证 |

## 待发候选（避免下一期重复）

- 宏技巧：`uvm_field_*` 的自动化代价与 `do_copy/do_compare` 手写取舍
- SVA：`$past` 的门控第四参数、对表达式整体而非逐参数施加、局部变量在并发断言中的用法
- `uvm_component`/`uvm_object` 的 `type_id::create` 与 `new()` 差异、`create_component_by_name` 动态构造
- sequence 仲裁：`uvm_sequencer` 的 `set_arbitration` 四种模式与 `lock`/`grab` 的使用边界
- RAL：`uvm_reg` 的 mirror 与 desired 不一致检测、`uvm_reg_adapter` 的 `provides_responses` 取舍
- 性能写法：`sprint()` vs `print()`、`uvm_info` 的 verbosity 与 `$sformatf` 开销
