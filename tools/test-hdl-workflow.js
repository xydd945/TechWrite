'use strict';
const assert=require('node:assert/strict');
const flow=require('../ui/js/hdl-workflow');
const wave=require('../ui/js/wave-signal');
const vcd=require('../ui/js/hdl-vcd');
const ports=require('../ui/js/hdl-wave');

const installed=require('node:fs').readFileSync(require('node:path').join(__dirname,'../sdk/hdl/Makefile'),'utf8').replaceAll('\r\n','\n');
assert.equal(flow.template([], '',true),installed,'Empty UI preview matches shipped Makefile');
assert.deepEqual(flow.recipes('all: # Good\n\t@echo fake:\n.DEFAULT_GOAL := all\n.DEFAULT:\n.PHONY: all lint\n').map(r=>r.name),['all','lint']);
const make=flow.template(['rtl/core.sv','shared defs/bus.svh'],'core');
assert.deepEqual(flow.recipes(make).map(o=>o.name),['lint','model','build','sim','schematic']);
assert.equal(make.match(/^INC :=/gm).length,1);
assert.match(make,/^YOSYS \?= yosys$/m);
assert.match(make,/^schematic:.*\n\t\$\(YOSYS\).*\$\(INC\).*\$\(SRC\).*\$\(YOSYS_STEPS\).*write_json/m);
assert.ok(make.includes('-I"shared defs/"'));
assert.throws(()=>flow.template(['$(shell echo fail).v'],'test'));
assert.throws(()=>flow.template(['rtl/demo.sv'],'$(arg)'));
const custom=['FLAGS := verilator','define BLOCK','private:','endef','.PHONY: regression clean',
  'test all: rtl.f ## Run VCS','\tvcs -f rtl.f','tb: \\',' rtl.f','%.o: %.sv','include other.mk','FOO ::= 1'].join('\n');
const targets=flow.recipes(custom);
assert.deepEqual(targets.map(s=>s.name),['test','all','tb','regression','clean']);
assert.equal(targets[0].help,'Run VCS');
assert.equal(targets[2].deps,'rtl.f');

const vcs=flow.diagnostics([
  'Error-[SE] Syntax error',
  '  Following verilog source has syntax error :',
  `  "tb.sv", 4: token is ';'`,
  'Fatal: "tb.sv", 40: tb: at time 120000 ps',
  'Fatal: "tb.sv", 40: duplicate',
  '  "rtl with spaces/defs.svh", 12',
  '%Error-WIDTH: rtl/alu.sv:14:8: message',
  'Warning: ".\\rtl\\a.v", 2: some warning',
  'ip/core.vh:92: another message'
].join('\n'));
assert.equal(vcs.vcsFatal,true);
assert.deepEqual(vcs.issues,[
  {path:'tb.sv',row:4,column:1},{path:'tb.sv',row:40,column:1},
  {path:'rtl with spaces/defs.svh',row:12,column:1},{path:'rtl/alu.sv',row:14,column:8},
  {path:'rtl/a.v',row:2,column:1},{path:'ip/core.vh',row:92,column:1}
]);
assert.deepEqual(flow.diagnostics(['../rtl.v:2:3:', '"/etc/rtl.sv", 7:', '"C:\\rtl.sv", 2:',
  'x/../../y.sv:8:', 'Fatal: clean exit', 'good.sv:0:', 'not_a_module.txt:4:',
  'bad.sv:999999999999999999999:'].join('\n')),{issues:[],vcsFatal:false});
assert.equal(flow.diagnostics('%Error: top.sv:18:3: Fatal: model').vcsFatal,false);
assert.equal(flow.diagnostics('Fatal: "/remote/tb.sv", 21: tb: at time 1 ns').vcsFatal,true);

const sigs=[{name:'din',bits:64},{name:'u.enable',bits:1},{name:'other',bits:4}];
const values={din:wave.literal('0x80000000000000AF',64),'u.enable':[1],other:[null,1,0,1]};
const evalBits=s=>wave.compile(s,sigs).get(k=>values[k]);
assert.equal(wave.number(evalBits('din >> 63')),1n);
assert.equal(wave.number(evalBits('u.enable ? ((din[7:4] + 1) ^ 3) : 0')),8n);
assert.equal(wave.number(evalBits('din[3:0] * 2 + 1')),15n);
assert.deepEqual(evalBits('~din[0]'),[0]);
assert.deepEqual(evalBits('other[0] & 0'),[0]);
assert.deepEqual(evalBits('other[0] ^ 1'),['x']);
assert.deepEqual(evalBits('other[0] | 1'),[1]);
assert.equal(wave.number(evalBits('din == 0x80000000000000AF && "u.enable"')),1n);
for(const bad of ['din[64]','din[0:1]','a','din;alert(1)','f()','()','din +','din ? 3','1, 2'])
  assert.throws(()=>evalBits(bad));
const data=Float64Array.from({length:1024},(_,i)=>3+.75*Math.sin(2*Math.PI*i*57/1024));
for(const hann of [true,false]){
  const {step,bins,peak}=wave.fft(data,8192,hann);
  assert.equal(step*peak,456);
  assert.ok(Math.abs(bins[peak]-.75)<1e-8);
  assert.ok(Math.abs(bins[0]-3)<1e-8);
}
assert.throws(()=>wave.fft([1,NaN,1,0],100));
const stream='$timescale 10 ps $end\n$scope module tb $end\n$var wire 4 ! bus [3:0] $end\n$var wire 1 " clk $end\n$upscope $end\n$enddefinitions $end\n#0\nb01 ! 0"\n#7\n1"\n#18\nb1111 ! b0010 !\n#99\nbx !\n';
for(const size of [1,5,127,1024]){
  const input=vcd.parser();
  for(let i=0;i<stream.length;i+=size)input.feed(stream.slice(i,i+size));
  const sample=input.finish();
  assert.equal(sample.signals[0].name,'tb.bus');
  assert.deepEqual(sample.times,[0,7,18,99]);
  assert.deepEqual(vcd.read(sample.signals[0],17),[1,0,0,0]);
  assert.deepEqual(vcd.read(sample.signals[0],18),[0,1,0,0]);
  assert.deepEqual(vcd.read(sample.signals[0],99),[null,null,null,null]);
  assert.equal(vcd.index(sample.times,8),1);
}
const bad=vcd.parser();assert.throws(()=>bad.feed('#999 #2 '));
const model=ports.layout(sigs,{din:{bus:true,height:68}},true);
assert.equal(model.groups[0].bottom,ports.TOP+68);
assert.equal(ports.hit(model,ports.TOP+67).sig,0);
assert.equal(ports.hit(model,ports.TOP+68).sig,1);
console.log('HDL targets, logic vectors, FFT, VCD transitions and lane geometry OK');
