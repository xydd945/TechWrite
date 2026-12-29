'use strict';
// Entirely generated inputs. No personal documents or remote data in captures.
const lane=n=>[
  '// Sample capture · lane '+n,
  'module lane_'+n+' #(parameter int WIDTH = 16) (',
  '  input  logic             clk,',
  '  input  logic             reset_n,',
  '  input  logic             enable,',
  '  input  logic [WIDTH-1:0] adc_data,',
  '  output logic [WIDTH-1:0] result',
  ');',
  '  localparam int OFFSET = '+n+';',
  '  logic [WIDTH-1:0] packet_'+n+';',
  '  always_ff @(posedge clk) begin',
  '    if (!reset_n) begin',
  '      packet_'+n+' <= 0;',
  '    end else if (enable) begin',
  '      packet_'+n+' <= adc_data + OFFSET;',
  '    end',
  '  end',
  '',
  '  assign result = packet_'+n+';',
  '  sample_watch u_watch (.value(packet_'+n+'));',
  'endmodule',''
].join('\n');
const section=n=>[
  '## '+['通道使能与数据路径','时钟和同步复位','采样窗口','寄存器访问','测试向量','频谱检查'][n%6]+' · Lane '+n,
  '',
  '数据在时钟上升沿采样。使能为 1 时，通道 '+n+' 的结果包含校正偏移量。',
  '',
  '~~~systemverilog',
  'always_ff @(posedge clk) begin',
  '  if (enable) sample <= adc_data + OFFSET;',
  'end',
  '~~~','',
  '| 字段 | 复位值 | 用途 |','| --- | --- | --- |','| enable | 0 | 采样使能 |','| source | 2 | 正弦测试源 |','',
  '采样频率为 $f_s=1/T_s$，调试时对照波形中的 **valid** 标记。','',
  n===3?'![Atlas](data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%2280%22%20height=%2218%22%3E%3Cpath%20fill=%22none%22%20stroke=%22%2326baa9%22%20d=%22M0,15h10V4h14V15h20V4h14V15h22%22/%3E%3C/svg%3E)':'',
  ''
].join('\n');
module.exports={
  'lanes.sv':Array.from({length:96},(_,i)=>lane(i)).join('\n')+'module sample_watch (input logic [15:0] value); endmodule',
  'design.md':'# Atlas · 采样设计说明\n\n'+Array.from({length:36},(_,i)=>section(i)).join('\n'),
  'control.py':'class Capture:\n    def start(self):\n        return True\n',
  'api.cpp':'namespace Atlas {\n  int load_samples(int lane) { return lane + 1; }\n}\n',
  'Check.mk':'SIM ?= verilator\nbuild: rtl.sv includes.svh\n\t$(SIM) --lint-only $<\n'
};
