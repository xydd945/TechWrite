'use strict';
const assert=require('node:assert/strict');
const flow=require('../ui/js/hdl-workflow');
const wave=require('../ui/js/wave-signal');
const vcd=require('../ui/js/hdl-vcd');
const ports=require('../ui/js/hdl-wave');

const make=flow.template(['rtl/core.sv','shared defs/bus.svh'],'core');
assert.deepEqual(flow.recipes(make).map(o=>o.name),['lint','model','build','sim']);
assert.ok(make.includes('-I"shared defs/"'));
assert.throws(()=>flow.template(['$(shell echo fail).v'],'test'));
assert.throws(()=>flow.template(['rtl/demo.sv'],'$(arg)'));
const custom=['FLAGS := verilator','define BLOCK','private:','endef','.PHONY: regression clean',
  'test all: rtl.f ## Run VCS','\tvcs -f rtl.f','tb: \\',' rtl.f','%.o: %.sv','include other.mk','FOO ::= 1'].join('\n');
const targets=flow.recipes(custom);
assert.deepEqual(targets.map(s=>s.name),['test','all','tb','regression','clean']);
assert.equal(targets[0].help,'Run VCS');
assert.equal(targets[2].deps,'rtl.f');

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
