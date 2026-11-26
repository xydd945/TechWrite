---
name: fpga-development
description: 面向 FPGA / 数字电路开发的技能：把需求、架构、RTL、testbench、时序约束、综合与时序/CDC 检查串成可验证的流程；所有结论必须由编译、lint、综合、仿真或报告输出支撑。适用于 SystemVerilog / Verilog 模块设计、寄存器表与 RTL 对齐、Xilinx Vivado 工程、开源工具链（Verilator / Icarus / Yosys / nextpnr）以及 TechWriter 中的 FPGA 文档评审。
---

# FPGA 开发技能

## 何时使用

- 需要从需求或寄存器表出发，设计/修改可综合的 RTL 模块；
- 需要为模块补 testbench、跑仿真、定位失败原因；
- 需要写或审查时序约束（XDC / SDC）、检查 CDC/RDC；
- 需要评估资源、时序收敛风险，或准备发布评审材料；
- TechWriter 文档里出现 RTL 片段、寄存器表、时序图、约束片段，需要交叉核对一致性。

## 硬规则

1. **证据优先**：任何「能综合」「时序收敛」「资源够」「仿真通过」的结论，必须附命令与输出摘要（工具名、版本、关键行）。没有输出就写「未验证」。
2. **不臆造器件细节**：板卡版本、引脚、时钟频率、复位极性、器件型号未知时，先列出待确认项，不写约束、不写 pin 分配。
3. **小步验证**：先让模块 elaborate/编译通过，再跑 lint，再跑仿真，最后才谈综合与时序；每一步失败先修当前步，不跳步。
4. **可回退**：改动前记录基线（commit 或文件快照）；验证失败或收益不明时回退，并记录原因。

## 工作流

### 1. 需求与接口冻结

- 输入：需求描述、寄存器表（地址/位域/读写/复位值）、时序图、接口协议（AXI4-Stream / AXI4-Lite / APB / 自定义 valid-ready）。
- 输出一张接口表：端口名、方向、位宽、时钟域、复位域、握手语义（valid/ready 或 req/ack）、背压行为。
- 待确认清单：时钟频率与来源（PLL/MMCM 分频关系）、复位极性/同步方式、位宽与字节序、溢出/饱和策略、首拍是否有效。

### 2. 架构与模块划分

- 画出数据通路与控制通路；标出跨时钟域边界（CDC）与复位域边界。
- 对每个子模块写一句话职责 + 端口契约；避免「万能模块」。
- 估算流水线级数与关键路径风险；对高频路径优先考虑寄存器打拍/预计算。
- 状态机单独成节：状态、转移条件、默认分支、异常恢复。

### 3. RTL 编写（可综合子集）

- 只用可综合构造：`always_ff` / `always_comb`（SV）或 `always @(posedge clk)`；禁止延迟、`initial` 赋初值（除 FPGA 支持的寄存器初值，需按厂商规则）。
- 每个 `always_ff` 只驱动一组寄存器；复位分支写全；`case` 带 `default`；避免锁存器（组合 `always` 全赋值）。
- 跨时钟域信号必须显式同步：单 bit 用两级触发器，多 bit 用异步 FIFO / 握手 / 格雷码；禁止直接采样。
- 位宽显式：`wire [W-1:0]`，拼接与截断加注释；算术溢出策略写清楚。
- 命名：`i_/o_` 端口前缀可选，但全工程统一；时钟 `clk_<domain>`、复位 `rst_<domain>_n`。

### 4. Testbench 与仿真

- TB 不依赖 DUT 内部信号（除非白盒调试），从端口驱动、从端口检查。
- 必测：复位释放后的首拍、背压/反压、边界值（0、最大值、最大值+1）、连续背靠背传输、错误注入。
- 自检：`$fatal` / `$error` 断言；覆盖率至少覆盖状态机全状态与关键分支。
- 命令模板：

```bash
# Verilator（lint + 仿真）
verilator --lint-only -Wall -Wno-fatal rtl/*.sv
verilator --binary --timing tb/tb_top.sv rtl/*.sv -o sim && ./obj_dir/sim

# Icarus（快速功能仿真）
iverilog -g2012 -o sim.vvp tb/tb_top.sv rtl/*.sv && vvp sim.vvp

# Yosys（开源综合可行性）
yosys -p "read_verilog -sv rtl/*.sv; hierarchy -top top; synth_xilinx -family xc7; stat"
```

### 5. 时序约束

- 每个时钟一条 `create_clock`；生成时钟用 `create_generated_clock`，并写清分频/倍频关系。
- 输入/输出延迟按外部器件手册设置，不拍脑袋；异步跨域用 `set_false_path` 或 `set_max_delay -datapath_only`，并写理由。
- 例外（false path / multicycle）逐条注释：为什么安全、由谁保证。
- 约束文件与 RTL 同仓库、同版本；改时钟结构必须同步改约束。

### 6. 综合与时序/CDC 检查

- Vivado batch 模板：

```tcl
open_project prj.xpr
reset_run synth_1
launch_runs synth_1 -jobs 8
wait_on_run synth_1
open_run synth_1
report_utilization -file reports/util.rpt
report_timing_summary -delay_type min_max -max_paths 10 -file reports/timing.rpt
```

- 必看：WNS/WHS、未约束路径数、跨时钟域报告、LUT/FF/BRAM/DSP 占用与余量。
- CDC：用厂商 CDC 检查或 `report_cdc`；对每个跨域信号标注同步方式与 MTBF 评估（如适用）。

### 7. 评审清单（发布前）

- [ ] 接口表与 RTL 端口逐项一致（脚本或人工 diff）
- [ ] 寄存器表地址/位域/复位值与 RTL 解码逻辑一致
- [ ] lint 零 error；warning 逐条解释
- [ ] 仿真全用例通过，覆盖率达标
- [ ] 综合无 latch、无多驱动、无组合环
- [ ] 时序 WNS/WHS ≥ 0，或已记录例外与风险
- [ ] CDC 全部有同步方案；约束无未约束时钟
- [ ] 资源余量 ≥ 20%（或写明项目阈值）
- [ ] 文档：架构图、状态机图、寄存器表、约束说明、已知限制

## 与 TechWriter 文档配合

- 寄存器表用 GFM 表格维护，列建议：偏移、名称、位域、属性（RO/RW/W1C）、复位值、说明。
- RTL 片段用 ` ```systemverilog ` 围栏；时序图用 WaveDrom 围栏（` ```wavedrom `）。
- 评审时把「寄存器表 ↔ RTL 解码 ↔ 约束」三处交叉检查结果写进文档的「验证记录」小节，附命令与日期。

## 参考

- [magnus919/agent-skills · fpga-development](https://github.com/magnus919/agent-skills)
- [ru551n/vhdl-skills](https://github.com/ru551n/vhdl-skills)
- [zesun33/hw-agent-tooling](https://github.com/zesun33/hw-agent-tooling)
- [siliconpeasant/soc_agent_skill](https://github.com/siliconpeasant/soc_agent_skill)
- [Eriemon/verilog-generator](https://github.com/Eriemon/verilog-generator)
