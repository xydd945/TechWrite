'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {inspect,render,ident}=require('../ui/js/rtl-instance-core');
const {files}=require('./workbench/rtl-instance-check.cjs');
const lib=files['ip_lib.sv'],top=files['system_top.sv'];
const read=(text,opts={})=>inspect({text,...opts});
const names=rows=>rows.map(x=>x.name);
const batch=(project,items,opts)=>render(project,items,opts).code;
let passed=0;
function test(name,body){
  try{body();passed++}catch(e){console.error('FAIL',name,e);process.exitCode=1}
}
test('three modules, no internal or sibling ports',()=>{
  const p=read(lib,{caret:lib.indexOf('assign valid_o')});
  assert.deepEqual(names(p.units),['ctrl','stream_lane','wrapper']);
  assert.deepEqual(p.units.map(m=>m.line),[2,6,21]);assert.equal(p.preferred,1);
  assert.deepEqual(names(p.units[0].params),['ID']);
  assert.deepEqual(names(p.units[1].params),['WIDTH','ADDRESS']);
  assert.deepEqual(names(p.units[1].ports),['clk','rst_n','enable','data_i','data_o','valid_o']);
  assert.equal(p.units[1].ports[1].dir,'input');
  assert.equal(p.units[1].ports[3].type,'logic [WIDTH-1:0]');
  assert.equal(batch(p,[{id:2}]),'wrapper u_wrapper ();');
  assert(!batch(p,[{id:1}]).includes('.ADDRESS'));
});
test('ANSI widths, attributes, macros, comments, quoted delimiters and nested defaults',()=>{
  const src=[
    '\x60define STUB(x) \\',
    ' module x(input bogus); endmodule',
    '/* module ghost (input ghost); endmodule */',
    '(* keep = "true" *) module automatic inner import types::*; #(',
    'parameter int A = 16, B = $clog2(foo(A, 4)), parameter type T = logic [A-1:0],',
    'parameter string TAG = "cam,ra); endmodule", localparam IGNORE = 12',
    ') (input wire signed [1:0][A-1:0] data [0:2], next_data,',
    ' (* mark_debug = "true" *) input T din = \'{default:0}, output logic ready, stream_if.slave bus);',
    'string s = "module extra (input a); endmodule";',
    'function automatic logic fn(input logic temp); fn = temp; endfunction',
    'endmodule : inner',
    'module leaf(output logic e); endmodule module spare(); endmodule'
  ].join('\r\n');
  const p=read(src);assert.deepEqual(names(p.units),['inner','leaf','spare']);
  const m=p.units[0];assert.equal(m.error,'');
  assert.deepEqual(names(m.params),['A','B','T','TAG']);
  assert.equal(m.params[1].value,'$clog2(foo(A, 4))');assert.equal(m.params[3].value,'"cam,ra); endmodule"');
  assert.deepEqual(names(m.ports),['data','next_data','din','ready','bus']);
  assert.equal(m.ports[0].type,'wire signed [1:0][A-1:0]');assert.equal(m.ports[0].unpacked,'[0:2]');
  assert.equal(m.ports[1].type,m.ports[0].type);
  assert.equal(m.ports[4].type,'stream_if.slave');
  assert.equal(p.units[1].line,p.units[2].line);
});
test('separate declarations and positional external aliases',()=>{
  const p=read('module legacy(b, clk, a, .ready(valid));\nparameter WIDTH=8; localparam DELAY=1;\ninput clk; input [WIDTH-1:0] a; output reg [WIDTH-1:0] b; output valid;\ntask send; input other; endtask\nendmodule');
  const m=p.units[0];assert.equal(m.error,'');
  assert.deepEqual(names(m.ports),['b','clk','a','ready']);
  assert.deepEqual(names(m.params),['WIDTH']);
  assert.equal(m.ports[0].dir,'output');assert.equal(m.ports[2].type,'[WIDTH-1:0]');
  assert.doesNotMatch(batch(p,[{id:0}]),/\.other|\.valid/);
});
test('customization, constants, optional comments, named expressions',()=>{
  const p=read(lib,{target:{text:top,offset:top.indexOf('endmodule')}});
  const out=batch(p,[{id:0,paramMode:'inherit'},{id:1,instance:'rx',params:{0:'12'},prefix:'rx_',ports:{0:'clk',2:"flags[1] && gate",3:'{data_a, data_b}',5:''}}],{indent:'\t',comments:true});
  assert.match(out,/ctrl u_ctrl/);assert.match(out,/\.WIDTH\s*\(12\)/);
  assert.match(out,/\t\.rst_n\s*\(rx_rst_n\)/);assert.match(out,/\.data_i\s*\(\{data_a, data_b\}\)/);
  assert.match(out,/\.valid_o\s*\(\)\s*\/\/ output logic/);assert.doesNotMatch(out,/,\s*\);/);
  assert.match(batch(p,[{id:0,paramMode:'same'}]),/\.ID\s*\(ID\)/);
  assert.match(batch(p,[{id:0,portMode:'open'}]),/\.ctrl_clk\s*\(\)/);
});
test('escaped SV names and empty formal lists',()=>{
  const m=read('module \\a.b (input logic \\a:b , output \\d.e );endmodule\nmacromodule zz; endmodule');
  assert.deepEqual(names(m.units),['\\a.b','zz']);
  const out=batch(m,[{id:0}]);
  assert.match(out,/\.\\a:b\s+\(\\a:b \)/);
  assert.equal(batch(m,[{id:1}]),'zz u_zz ();');
});
test('bad and conditional headers never absorb neighbours',()=>{
  const p=read('module broken(input a\nmodule good(input b); endmodule\nmodule alt(\n\x60ifdef A\n input x,\n\x60endif\n output y); endmodule\nmodule ok; endmodule');
  assert.deepEqual(names(p.units),['broken','good','alt','ok']);
  assert(p.units[0].error);assert(p.units[2].error);assert.equal(p.preferred,1);
  assert.equal(p.units[1].ports[0].name,'b');
  assert.throws(()=>batch(p,[{id:2}]),/条件编译/);
  assert.throws(()=>read('/* module x; */\n// fake'),/没有找到/);
});
test('multiple units on one line, line disambiguation and stale positions',()=>{
  const source='module a(input a_clk); endmodule module b(output value); endmodule';
  assert.equal(read(source,{caret:source.indexOf('value')}).preferred,1);
  assert.equal(read(source,{preferred:{name:'b',line:1}}).preferred,1);
  assert.throws(()=>read(source,{preferred:{name:'gone',line:1}}),/定义位置/);
  const variants='module duplicate(input a);endmodule\nmodule duplicate(input b);endmodule';
  assert.equal(read(variants,{preferred:{name:'duplicate',line:2}}).preferred,1);
  assert.deepEqual(names(read(variants).units[1].ports),['b']);
  assert.throws(()=>batch(read(variants),[{id:0},{id:1}]),/同名模块/);
});
test('unique suggestions, existing instances and recursive selection',()=>{
  const source='module top; ctrl u_ctrl(); ctrl u_ctrl_1(); child old_name(); endmodule';
  const p=read(lib,{target:{text:source,offset:source.indexOf('endmodule')}});
  assert.equal(p.units[0].suggest,'u_ctrl_2');assert.equal(p.parent,'top');
  assert(render(p,[{id:0,instance:'old_name'}]).warnings.length);
  const same=read(lib,{target:{offset:lib.indexOf('assign valid_o')}});
  assert.equal(render(same,[{id:1}]).recursive,true);
  assert.equal(render(same,[{id:2}]).recursive,false);
  assert.throws(()=>batch(p,[{id:0,instance:'x'},{id:1,instance:'x'}]),/重复/);
  assert.throws(()=>batch(p,[{id:0,instance:'endmodule'}]),/保留字/);
  assert.throws(()=>batch(p,[{id:0,ports:{0:'clk);'}}]),/ctrl_clk/);
  assert.throws(()=>batch(p,[{id:0,ports:{0:'clk // note'}}]),/ctrl_clk/);
  assert.throws(()=>batch(p,[]));assert(!ident('123foo'));assert(ident('u_123foo'));
});
test('VHDL multiple entities, direct instantiation is not a definition',()=>{
  const v='entity lane is generic (N: positive := 8; G: boolean := true); port(a,b : in bit; ready: out bit); end entity lane;\narchitecture rtl of lane is begin\nu_a: entity work.adder port map(i => a); end architecture;\nENTITY adder IS PORT(i : in bit); END ADDER;';
  const p=read(v,{dialect:'vhdl',caret:v.lastIndexOf('in bit')});
  assert.equal(p.preferred,1);assert.deepEqual(names(p.units),['lane','adder']);
  assert.deepEqual(names(p.units[0].ports),['a','b','ready']);
  const generated=batch(p,[{id:0,params:{0:'12'},ports:{2:''}}]);
  assert.match(generated,/u_lane : entity work.lane/);assert.match(generated,/N => 12/);
  assert.match(generated,/ready => open\n {4}\);$/);
  assert.throws(()=>batch(p,[{id:0,ports:{0:''}}]),/没有默认值/);
  assert.throws(()=>batch(p,[{id:0,instance:'END'}]),/保留字/);
  assert.throws(()=>batch(p,[{id:0,instance:'u_x'},{id:1,instance:'U_X'}]),/重复/);
});
test('Atlas real source group',()=>{
  const src=['atlas_csr','capture_lane','atlas_top'].map(x=>fs.readFileSync(path.join(__dirname,'../docs/example/Atlas/rtl/'+x+'.sv'),'utf8')).join('\n');
  const p=read(src,{caret:src.indexOf('u_lane')});
  assert.equal(p.preferred,2);assert.deepEqual(p.units.map(u=>u.ports.length),[12,9,11]);
  assert.equal(p.units[1].params[0].name,'WIDTH');
  assert.equal(p.units[1].params[0].initial,'16');
});
console.log(passed+' RTL instance checks passed');
