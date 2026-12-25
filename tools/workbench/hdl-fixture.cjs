// Deterministic HDL targets. No third party IP or external build dependencies.
'use strict';
const path=require('node:path');
const fs=require('node:fs');
const root=path.resolve(process.argv[2]);
if(!fs.existsSync(path.join(root,'Atlas.md'))||!root.includes('.tmp-workbench'))throw Error('Use a workbench fixture');
const file=(name,text)=>{
  const dest=path.join(root,'RTL',name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,text);
};
const n=Number(process.argv[3]||240);
const width=i=>8*(1+(i%4));
const tag=i=>String(i).padStart(4,'0');
const top=['module fabric #(parameter int LANES = '+n+') (',
  '  input logic clk, rst_n, valid,','  input logic [31:0] payload,',
  '  output logic [LANES-1:0] ready',');'];
for(let i=0;i<n;i++){
  const name='lane_'+tag(i),w=width(i);
  top.push('  '+name+' #(.W('+w+')) u_'+name+' (',
    '    .clk(clk), .rst_n(rst_n), .enable(valid), .din(payload['+(w-1)+':0]),',
    '    .ready(ready['+i+'])','  );');
  file('stages/'+name+'.sv',[
    'module '+name+' #(parameter int W=8) (',
    '  input logic clk, rst_n, enable,','  input logic [W-1:0] din,',
    '  output logic ready',');',
    '  localparam int HI = W - 1;','  logic [HI:0] delayed;',
    '  always_ff @(posedge clk) begin',
    '    if (!rst_n) begin delayed <= 0; ready <= 0; end',
    '    else if (enable) begin delayed <= din; ready <= ^delayed; end',
    '  end','endmodule',''
  ].join('\n'));
}
top.push('endmodule','');file('fabric.sv',top.join('\n'));
file('types/atlas_pkg.sv','package atlas_pkg;\n  parameter int WIDTH = 16;\n  typedef logic [WIDTH-1:0] sample_t;\nendpackage\n');
file('types/top.sv','module decoder(input atlas_pkg::sample_t din, output logic parity);\n  assign parity = ^din;\nendmodule\n');
file('types/broken.sv','module incomplete(input logic clk);\n  missing_stage u_missing(.clk(clk));\nendmodule\n');
file('include/span.svh','\x60define DW_SPAN 24\n');
file('include/span.sv','\x60include "span.svh"\nmodule span(input logic [\x60DW_SPAN-1:0] value, output logic ready);\n  assign ready = |value;\nendmodule\n');

// One compile unit larger than both the historical file cap and an IPC frame.
if (process.argv[4]==='oversize') {
  file('大工程/metadata.sv','// '+('Synthetic capture-channel calibration notes / 数据表\n// '.repeat(42000))+
    '\nmodule metadata(input logic [31:0] data, output logic ready);\n assign ready = &data;\nendmodule\n');
  file('大工程/host.sv','module host(input logic [31:0] bus, output logic ready);\n  metadata u_meta(.data(bus), .ready(ready));\nendmodule\n');
}
