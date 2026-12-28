#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const w=require('../ui/js/hdl-wave.js');
const pin=(name,bits=1,dir='in')=>({name,bits,dir});
const bank=[pin('adc_clk'),pin('rst_n'),pin('frame',64),pin('mirror',64,'out'),
  pin('sample_count',8,'out'),pin('clk',1,'out')];
assert.equal(w.select(bank,'clock').index,0);
assert.equal(w.select(bank,'reset').index,1);
assert.equal(w.select([...bank,pin('clk_i')],'clock').reason,'ambiguous');
assert.equal(w.select([...bank,pin('clk_i')],'clock','clk_i').index,6);
assert.equal(w.select(bank,'clock','frame').index,-1);
assert.equal(w.select(bank,'reset','@none').reason,'disabled');
for (const name of ['nrst','nreset','RESET_N','adc_rst_n_i','s_axi_aresetn','por_b']) {
  assert.equal(w.select([pin(name)],'reset').index,0,name);
  assert.ok(w.activeLow(name,'auto'),name);
  assert.ok(!w.activeLow(name,'high'),name);
}
for (const name of ['rst','core_reset','reset_in','reset_i']) assert.ok(!w.activeLow(name),name);
assert.equal(w.select([pin('clk_en'),pin('notclk'),pin('clock',64)],'clock').index,-1);
for (const n of [1,4,31,32,33,53,64,128,4096]) {
  const sign=1n<<(BigInt(n)-1n), mask=sign*2n-1n;
  const neg=w.parseDrive('-'+sign,n);
  assert.equal(w.busText(neg,'dec'),String(sign));
  assert.equal(w.busText(neg,'signed'),String(-sign));
  assert.equal(w.busText(neg,'bin'),'1'+'0'.repeat(n-1));
  assert.equal(w.analogNorm(neg,'signed'),0);
  assert.equal(w.analogNorm(w.parseDrive('0',n),'signed'),.5);
  const hi=w.parseDrive(String(mask),n);
  assert.equal(w.busText(hi,'hex'),mask.toString(16));
  assert.equal(w.busText(hi,'signed'),'-1');
  assert.equal(w.analogNorm(hi),1);
  assert.throws(()=>w.parseDrive(String(mask+1n),n));
  assert.throws(()=>w.parseDrive(String(-sign-1n),n));
}
assert.equal(w.busText(w.parseDrive('0x8000_0000_0000_0001',64),'signed'),'-9223372036854775807');
assert.deepEqual(w.parseDrive('0b110',4),[0,1,1,0]);
assert.equal(w.analogNorm([1,1,1,1],'signed'),7/16);
assert.equal(w.analogNorm([1,1,null,0]),null);
assert.equal(w.busText([1,0,null,0],'hex'),'x');
for(const bad of ['','1.0','0b12','0xfeq','0x','1e1'])assert.throws(()=>w.parseDrive(bad,8));

const opts=Object.create(null);
let layout=w.layout(bank,opts,true);
assert.equal(layout.rows,139);
assert.equal(w.hit(layout,w.TOP-1),null);
assert.equal(w.hit(layout,w.TOP).name,'adc_clk');
assert.equal(w.hit(layout,w.TOP+20).name,'rst_n');
assert.equal(w.hit(layout,w.TOP+40).name,'frame[0]');
assert.equal(w.hit(layout,w.TOP+40+64*20).name,'mirror[0]');
assert.equal(w.layout(bank,opts,false).rows,73);
assert.equal(w.layout(bank,opts,true,'MIR').rows,64);
opts.frame={bus:true};
opts.mirror={hidden:true};
opts.sample_count={bus:true,analog:true};
layout=w.layout(bank,opts,true);
assert.equal(layout.rows,5);
assert.equal(w.hit(layout,w.TOP+40+24).kind,'analog');
assert.equal(w.hit(layout,layout.height-6),null);
// Keep the original 24px bus geometry, then scale both rails when a
// manually-sized bus or the desk's automatic row is taller.
assert.equal(w.busHalf(24),6);
assert(w.busHalf(60)>w.busHalf(40));
assert(w.busHalf(240)>w.busHalf(180));
assert.equal(w.resizeHeight(42,-120),48);
assert.equal(w.resizeHeight(42,120),36);
assert.equal(w.resizeHeight(18,120),18);
assert.equal(w.resizeHeight(240,-120),240);
const long=w.layout([pin('__proto__',131072),pin('tail',1,'out')],opts,true);
assert.equal(long.groups.length,2);
assert.equal(long.rows,131073);
const tail=w.rows(long,long.height-120,long.height);
assert.ok(tail.length<10);
assert.equal(tail.at(-1).lane.name,'tail');
assert.equal(tail.at(-2).lane.name,'__proto__[131071]');
console.log('PASS clock and reset policy, full-width integer and analog buses, sparse row model and hit testing');
