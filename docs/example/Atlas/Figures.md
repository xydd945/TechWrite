# 采样通道 · 图表索引

以 [capture_lane.sv](rtl/capture_lane.sv) 为准，逐拍核对预测值。左侧图表面板可以按信号、题注、引用标记和编号查找。

## 时钟与使能

在 ADC_CLK 上升沿之前准备好输入。下图中，数值输出表示相应上升沿**之后**的结果。

~~~wavedrom
{
  "signal": [
    {"name":"ADC_CLK",      "wave":"p......"},
    {"name":"RST_N",        "wave":"01....."},
    {"name":"enable",       "wave":"0.1...0"},
    {"name":"ADC_VALID",    "wave":"01..01."},
    {},
    {"name":"sample_valid", "wave":"0.1.010"},
    {"name":"count",        "wave":"=.==.=.","data":["0","1","2","3"]}
  ]
}
~~~

^ 图 {#fig:accept} ADC_CLK 上升沿的采样窗口

第 5 拍没有有效输入，第 7 拍已经禁用。这两拍都保持计数值，区别可查 /ref{tab:gate}。

enable | ADC_VALID | sample_valid | count
:---: | :---: | :---: | :---
0 | 任意 | 0 | 保持
1 | 0 | 0 | 保持
1 | 1 | 1 | 加一

^ 表 {#tab:gate} 复位释放后的采样条件

## 数据来源

使能和有效条件决定是否更新。更新时使用哪个值，由 [CAP_CTRL](Registers.md) 的 SOURCE 字段决定。

~~~mermaid
flowchart LR
  adc[ADC_DATA] --> select{SOURCE}
  pattern[0x55AA] --> select
  counter[CAP_COUNT] --> select
  select --> sample[sample]
  sample --> last[CAP_LAST]
~~~

^ 图 {#fig:source} 从输入源到最近一次采样

| SOURCE | 选择 | 16 位预期结果 |
| ---: | --- | --- |
| 0 | 外部输入 | 当前 ADC_DATA |
| 1 | 固定码 | 0x55AA |
| 2 | 自增码 | 采样前计数器的低 16 位 |
| 3 | 保留 | 0x0000 |

^ 表 {#tab:source} SOURCE 编码与采样值

比较 /ref{fig:accept} 与 /ref{fig:source}。将 SOURCE 设为 2 时，复位后的第一个有效样本是 0，而更新后的计数是 1。按 [联调步骤](Review.md) 复核实际行为。
