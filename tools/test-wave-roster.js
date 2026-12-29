#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const {initial,Hierarchy,Roster,label,pathOf}=require('../ui/js/wave-roster');
const {wheel,layout}=require('../ui/js/hdl-wave');

for(const d of [-100,10]){
  for(const extra of [{},{clientX:900},{metaKey:true}])assert.equal(wheel({deltaY:d,...extra}).kind,'scroll');
  assert.equal(wheel({deltaY:d,ctrlKey:true}).kind,'zoom');
  assert.equal(wheel({deltaX:d,shiftKey:true}).kind,'shift');
  assert.equal(wheel({deltaY:d,altKey:true}).kind,'pan');
  assert.equal(wheel({deltaY:0,deltaX:d}).kind,'pan');
}
assert.equal(wheel({}).kind,'none');
const cols=['count','u_data','irq','clk','rst_n','tvalid','tready','tdata','enable','bus'];
const signals=[];
for(const scope of ['tb.dut.lane[0]','tb.dut.lane[1]','tb.dut.lane[10]','tb.ctrl']){
  for(const reference of cols)signals.push({name:scope+'.'+reference,reference,scope,bits:reference.includes('data')?16:1});
}
const names=signals.map(s=>s.name),pins=initial(signals);
assert.equal(pins.length,6);
assert(pins.includes('tb.dut.lane[0].clk'));
assert(pins.includes('tb.dut.lane[0].rst_n'));
assert(pins.includes('tb.dut.lane[0].tvalid'));
assert(!pins.some(n=>n.includes('lane[1]')));
assert.deepEqual(initial(signals.slice(0,2)),names.slice(0,2));
assert.equal(pathOf({name:'tb.lane.n'}),'tb.lane');
assert.equal(label({name:'tb.lane.q[3]',reference:'q',scope:'tb.lane'}),'q[3]');
const opts=Object.create(null),r=new Roster(signals,opts,{start:pins});
const tree=new Hierarchy(signals);
assert(!tree.grow(9));assert(tree.grow());
assert.equal(tree.nodes.length,6);
const a=tree.paths.get('tb.dut.lane[1]');
const filtered=tree.project(r,false,'LANE[1] t');
assert.equal(filtered.counts[a.index],cols.length);
const pair=tree.project(r,false,'lane[1] tdata');
assert.deepEqual(pair.under(a),[17]);
assert.equal(pair.rows(new Set(['tb'])).length,1);
assert.equal(pair.rows(new Set()).length,4);
assert.equal(tree.project(r,true,'').all.length,6);
assert.equal(layout(signals,opts,true,'',r.indices).groups.length,6);
const changes=[];const off=r.listen(()=>changes.push(r.size));
r.change([names[17],names[17],'missing'],'add');
assert.equal(r.names().at(-1),names[17]);
assert(!r.change([names[17]],'add'));
assert.equal(tree.project(r,false,'lane[1] tdata').all.length,0);
Object.assign(opts[names[17]],{height:66,radix:'signed'});
r.change([names[17]],'remove');assert.equal(r.size,6);
r.change([names[17]],'add');assert.equal(opts[names[17]].height,66);
assert.equal(opts[names[17]].radix,'signed');
r.move([17,...r.indices.slice(0,-1)]);assert.equal(r.names()[0],names[17]);
const restored=new Roster(signals,JSON.parse(JSON.stringify(opts)),{order:r.names()});
assert.deepEqual(restored.names(),r.names());
off();assert.deepEqual(changes,[7,6,7,7]);
r.change([],'replace');assert.equal(r.size,0);
r.change(names,'add');assert.equal(r.size,names.length);
assert.equal(restored.size,7);
assert.deepEqual(signals.map(s=>s.name),names,'display changes cannot reorder samples');
const special=[{name:'__proto__',bits:1},{name:'constructor',bits:1},{name:'derived.value',dir:'derived',bits:31}];
const edges=new Roster(special,Object.create(null),{start:[]});
edges.change(special.map(s=>s.name),'add');assert.equal(edges.size,3);
const t2=new Hierarchy(special);t2.grow();assert.equal(t2.roots.length,2);
console.log('PASS wave wheel routing, module filtering, duplicates, selection, ordering, display restore and sample isolation');
