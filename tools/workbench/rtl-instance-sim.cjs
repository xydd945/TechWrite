// Optional external compiler check. Only synthetic, versioned fixtures run.
// No project paths, commands or shell arguments are accepted as input.
'use strict';
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {inspect,render}=require('../../ui/js/rtl-instance-core');
const {files}=require('./rtl-instance-check.cjs');
const base=path.resolve(__dirname,'../../.tmp-build/qa');
fs.mkdirSync(base,{recursive:true});
assert.equal(fs.realpathSync(base).toLowerCase(),base.toLowerCase());
const cwd=fs.mkdtempSync(path.join(base,'instance-sim-'));
function write(file,text){fs.writeFileSync(path.join(cwd,file),text,{flag:'wx'})}
function run(bin,args){
  const child=spawnSync(bin,args,{cwd,windowsHide:true,encoding:'utf8',timeout:35000,
    env:{...process.env,TMP:cwd,TEMP:cwd,TMPDIR:cwd}});
  if(child.error)throw child.error;
  assert.equal(child.status,0,[bin,child.stderr,child.stdout].join('\n'));
  return child.stdout;
}
try{
  const rtl=files['ip_lib.sv'],p=inspect({text:rtl});
  const batch=render(p,[{id:0},{id:1,instance:'u_rx',params:{0:'12'},ports:{3:'rx_data'}}],{comments:true});
  // Parent and children all reside in the same physical file. Check binding
  // with an asymmetric vector, not just a parse or a syntax-only pass.
  const code=files['system_top.sv'].replace('\n    \n',[
    '',batch.code,
    '  initial begin',
    '    rx_data = 12\'hA52; clk = 0; rst_n = 1; ctrl_clk = 1; enable = 0; #1;',
    '    if ($bits(u_rx.data_i)!=12 || u_rx.ADDRESS!=4 || data_o!==12\'hA52 || valid_o!==0 || ctrl_done!==1) $fatal(1);',
    '    ctrl_clk = 0; enable = 1; rx_data = 12\'h5AD; #1;',
    '    if (data_o!==12\'h5AD || valid_o!==1 || ctrl_done!==0) $fatal(1);',
    '    $display("BATCH PASS");',
    '  end',''
  ].join('\n'));
  write('group.sv',rtl+'\n'+code);
  const verilog='module old_ip(z,a); parameter WIDTH=8; input [WIDTH-1:0] a; output [WIDTH-1:0] z; assign z = ~a; endmodule';
  const legacy=render(inspect({text:verilog}),[{id:0,params:{0:'4'},ports:{0:'y',1:'x'}}]);
  write('old.v',verilog+'\nmodule old_top;\nreg [3:0] x; wire [3:0] y;\n'+legacy.code+
    '\ninitial begin x=4\'h3; #1; if(y===4\'hc) $display("LEGACY PASS"); end\nendmodule');
  const iver=process.env.IVERILOG||'iverilog',vvp=process.env.VVP||'vvp';
  run(iver,['-g2012','-s','system_top','-o','group.vvp','group.sv']);
  assert.match(run(vvp,['group.vvp']),/BATCH PASS/);
  run(iver,['-g2005','-s','old_top','-o','old.vvp','old.v']);
  assert.match(run(vvp,['old.vvp']),/LEGACY PASS/);
  console.log('PASS Icarus Verilog + VVP · two SV instances, 12-bit override, named input, legacy Verilog-2005');
  if(process.env.VERILATOR_BIN){
    run(process.env.VERILATOR_BIN,['--lint-only','--timing','--top-module','system_top','-Wno-fatal','group.sv']);
    console.log('PASS Verilator lint and elaboration');
  }
  const example=fs.readFileSync(path.resolve(__dirname,'../../docs/example/rtl-instance/rtl_instance_demo.sv'),'utf8');
  const marker='// INSERT_INSTANCES',offset=example.indexOf(marker);
  assert(offset>=0);
  const group=inspect({text:example,caret:offset,target:{offset}});
  assert.equal(group.preferred,2);
  const instances=render(group,[{id:0},{id:1}]);
  assert(!instances.recursive);
  write('demo.sv',example.replace(marker,instances.code.replace(/\n/g,'\n    '))+'\n'+[
    'module demo_tb;',
    '  logic clk, rst_n, request; logic [15:0] data_i; wire [15:0] data_o;',
    '  rtl_instance_demo dut(.*);',
    '  task tick; #1; clk=1; #1; clk=0; endtask',
    '  initial begin',
    '    clk=0;rst_n=0;request=0;data_i=0;tick();',
    '    rst_n=1;request=1;data_i=5;tick(); if(data_o!==0)$fatal(1);',
    '    request=0;data_i=16\'hABCD;tick(); if(data_o!==16\'hABCD)$fatal(1);',
    '    data_i=3;tick(); if(data_o!==16\'hABCD)$fatal(1);',
    '    $display("DEMO PASS");',
    '  end',
    'endmodule'
  ].join('\n'));
  run(iver,['-g2012','-s','demo_tb','-o','demo.vvp','demo.sv']);
  assert.match(run(vvp,['demo.vvp']),/DEMO PASS/);
  console.log('PASS included three-module sample · reset, capture and hold');
  const vhdl=files['bus.vhd']+'\narchitecture rtl of bus_adapter is begin c <= a xor b when SIZE=12 else b; end;\nentity sim is end entity;\n';
  const vh=render(inspect({text:vhdl,dialect:'vhdl'}),[{id:0,params:{0:'12'},ports:{2:'q'}}],{comments:true});
  write('test.vhd',vhdl+'architecture tb of sim is\n  signal a, b, q : bit;\nbegin\n'+vh.code+
    "\nprocess begin a <= '1'; b <= '0'; wait for 1 ns; assert q = '1' severity failure; b <= '1'; wait for 1 ns; assert q = '0' severity failure; wait; end process;\nend;\n");
  const ghdl=process.env.GHDL||'ghdl';
  run(ghdl,['-a','--std=08','test.vhd']);run(ghdl,['-e','--std=08','sim']);run(ghdl,['-r','--std=08','sim','--assert-level=error']);
  console.log('PASS GHDL · VHDL-2008 generic map, grouped input ports and renamed output');
}finally{
  // Delete only plain files in the newly-created private test directory.
  if(path.dirname(fs.realpathSync(cwd)).toLowerCase()===base.toLowerCase()){
    for(const entry of fs.readdirSync(cwd,{withFileTypes:true}))if(entry.isFile())fs.unlinkSync(path.join(cwd,entry.name));
    if(!fs.readdirSync(cwd).length)fs.rmdirSync(cwd);
  }
}
