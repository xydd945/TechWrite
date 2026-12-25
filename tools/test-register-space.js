#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const {integer,interval,hex,bytes,build,hit}=require('../ui/js/register-space-model.js');
global.window=global;
require('../ui/js/regmap.js');
const legacy=SF.regmap;
const fixtures=[
  {name:'UART',base:'0x1_0000_0000_0000_0000',size:'0x0f',addressBlocks:[
    {name:'APB',offset:4,registers:[
      {name:'CTRL',offset:0,reset:0,width:32,fields:[{name:'MODE',bit:0,reset:0,enum:{0:'AUTO',1:'MANUAL'},xmeta:2}]},
      {name:'STAT',offset:3,width:9},
      {name:'PAD',range:'0x10..0x11',offset:16}
    ]}]},
  {name:'DMA',base:'18446744073709551624',byteLength:8,tables:[
    {name:'DMA_M',base:'0',registers:[{name:'ZERO',offset:0,width:32}]}]},
  {name:'MISSING',tables:[{name:'CFG',registers:[{offset:4,name:'OFFSET'}]}]}
];
const md=fixtures.map(x=>'~~~regmap\n'+JSON.stringify(x)+'\n~~~').join('\n\n');
const groups=legacy.load(md),map=build([{path:'Atlas.md',groups}]);
const ctrl=map.registers[0],stat=map.registers[1],unknown=map.registers.at(-1);
assert.equal(hex(ctrl.lo),'0x10000000000000004');
assert.equal(integer("64'hffff_ffff_ffff_ffff"),18446744073709551615n);
assert.equal(integer("7'b110"),6n);
assert.equal(integer("12'd1e2"),null);
assert.equal(integer(Number.MAX_SAFE_INTEGER+1),null);
assert.equal(integer('-1'),null);
assert.deepEqual(interval('0xff - 0x00'),{lo:0n,hi:255n});
assert.equal(bytes(map.peripherals[0]),16n);
assert.equal(bytes(map.peripherals[1]),8n);
assert.equal(map.summary.counts.window,2);
assert.equal(map.summary.counts.overlap,2);
assert.equal(map.summary.counts.overflow,2);
assert.equal(map.summary.counts.misaligned,1);
assert.equal(map.summary.conflict,1n);
assert.equal(map.summary.used,11n);
assert.equal(map.summary.used+map.summary.free,bytes(map.summary));
assert.equal(map.filters.unknown.includes(unknown),true);
assert.equal(unknown.lo,null);
assert.deepEqual(map.neighbours(ctrl).related,[stat]);
assert.deepEqual(map.within({lo:ctrl.hi,hi:ctrl.hi}),[ctrl,stat]);
assert.equal(ctrl.data.fields[0].bits,'0');
assert.equal(ctrl.data.fields[0].reset,'0');
assert.equal(ctrl.data.reset,'0');
assert.equal(legacy.enumText(ctrl.data.fields[0]),'0=AUTO; 1=MANUAL');
assert.equal(legacy.parseEnums('0=OFF; 1=ON | force').at(-1).description,'force');
assert.throws(()=>legacy.parseEnums('not-an-enum'));
const malformed='~~~regmap\n{"broken"\n~~~';
const rewritten=legacy.rewrite(md+'\n'+malformed,groups);
assert.ok(rewritten.endsWith(malformed));
assert.equal(legacy.load(rewritten)[0].tables[0].registers[0].fields[0].xmeta,2);
assert.deepEqual(legacy.load(rewritten).map(legacy.serializeGroup),groups.map(legacy.serializeGroup));
const big=legacy.load('~~~regmap\n{"base":18446744073709551601,"note":"18446744073709551601"}\n~~~')[0];
assert.equal(big.base,'18446744073709551601');
assert.equal(big.note,big.base);
const multiline='~~~regmap\n'+' '.repeat(2)+'\n'.repeat(150000)+'[]\n~~~';
assert.doesNotThrow(()=>legacy.rewrite(multiline,groups));
assert.equal(legacy.normalizeRegister({width:0}).width,32);
// Cross-check all buckets, the union and conflict length against an exhaustive
// byte-level oracle on overlapping and nested spans, using a repeatable seed.
let seed=8651;
const rng=n=>{seed=seed*48271%2147483647;return seed%n;};
for(let attempt=0;attempt<32;attempt++) {
  const registers=Array.from({length:67},(_,i)=>({name:'R'+i,offset:rng(200),width:rng(128)+1}));
  const input=[{path:'Map.md',groups:[{base:0,byteLength:256,tables:[{registers}]}]}];
  const m=build(input);
  let used=0n,conflict=0n;
  for(let a=0n;a<256n;a++) {
    const point={lo:a,hi:a},items=m.registers.filter(r=>hit(r,point));
    assert.deepEqual(m.within(point).map(n=>n.id).sort(),items.map(n=>n.id).sort());
    if(items.length>0) used++;
    if(items.length>1) conflict++;
  }
  assert.equal(m.summary.used,used);assert.equal(m.summary.conflict,conflict);
  assert.equal(m.runs.reduce((n,r)=>n+bytes(r),0n),256n);
  assert.equal(m.summary.counts.overlap,m.registers.filter(r=>m.registers.some(n=>r!==n && hit(n,r))).length);
  assert.equal(legacy.addressIssues({registers}).length,m.registers.reduce((n,r,i)=>
    n+m.registers.slice(i+1).filter(j=>hit(r,j)).length,0));
}
console.log('Register address projections, 64-bit round trip, malformed data, sparse fields and 8192 oracle queries passed.');

const hardware=legacy.normalizeGroup({name:'FAB',base:'0xfe00_0000_1000_1000',
  tables:[{name:'CH0',base:'0xfe00_0000_1000_1200',registers:[{name:'X',offset:8,width:32}]}]});
const project=()=>build([{path:'a.md',groups:[hardware]}]);
const exportAs=k=>legacy.toCode([hardware],k);
assert.equal(project().blocks[0].ambiguous,true);
assert.match(exportAs('uvm-ral'),/add_reg\(X, 'h8,/);
hardware.tables[0].offsetOrigin='block';
assert.equal(project().registers[0].lo,0xfe00000010001208n);
assert.match(exportAs('c-macro'),/FAB_CH0_BASE UINT64_C\(0xfe00000010001200\)/);
assert.match(exportAs('v-macro'),/FAB_CH0_BASE 64'hfe00000010001200/);
assert.match(exportAs('systemrdl'),/X @ 0x208/);
assert.match(exportAs('uvm-ral'),/add_reg\(X, 'h208,/);
hardware.tables[0].offsetOrigin='peripheral';
assert.equal(project().registers[0].lo,0xfe00000010001008n);
assert.match(exportAs('uvm-ral'),/add_reg\(X, 'h8,/);
assert.match(exportAs('v-macro'),/FAB_CH0_BASE 64'hfe00000010001000/);
assert.equal(project().blocks[0].ambiguous,false);
const plan=legacy.prepareFences(md);
assert.equal(plan.bodies.size,fixtures.length);
assert.equal(legacy.prepareFences('~~~~example\n'+md+'\n~~~~'),null);
assert.equal(legacy.prepareFences('<div>\n'+md+'\n</div>'),null);
assert.ok(!plan.text.includes('UART'));
console.log('Explicit offset origins, large C/Verilog literals, legacy UVM and nested Markdown fallback passed.');
