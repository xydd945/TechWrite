'use strict';
const assert=require('node:assert/strict');
global.window=global;
const td=require('../ui/js/trace-data'),bus=require('../ui/js/protocol-bus'),roles=require('../ui/js/protocol-map');
const samples=require('../ui/js/lab-samples'),trace=td.index(samples.atlas());
global.SF={bus,traceWire:require('../ui/js/trace-wire'),traceData:td};
require('../ui/js/trace-sampling');require('../ui/js/clocked-track');
const {traceSampling,clockedTrack:track}=SF;
const buf=new ArrayBuffer(64),v=new DataView(buf),tick=2n**53n+1n;
v.setUint32(0,0x44574931);v.setUint32(4,2,true);
for(const [i,value] of [500n,tick,tick+9n,10n,tick+10n,tick+19n,10n].entries())v.setBigUint64(8+8*i,value,true);
const {parts,count,elapsed}=traceSampling.directory(buf,tick);
assert.equal(count,20);assert.equal(parts[1].from,10);assert.equal(elapsed,.5);
const hits=track.subset();
hits.add(parts[0],[0,3,5]);hits.add(parts[1],Array.from({length:10},(_,i)=>i));
assert.equal(hits.length,13);assert.equal(hits.at(2),5);assert.equal(hits.at(3),10);assert.equal(hits.at(12),19);
assert.equal(hits.rank(2),-1);assert.equal(hits.rank(5),2);assert.equal(hits.rank(10),3);
assert.equal(hits.rank(19),12);assert.equal(hits.rank(20),-1);
v.setBigUint64(40,tick+1n,true);assert.throws(()=>traceSampling.directory(buf,tick));
for(const proto of ['csr','axis']){
  for(const g of roles.guess(proto,trace.signals).filter(x=>!x.missing.length)){
    const spec=roles.template(proto,trace,g,{addressBase:'0x40000000',registers:samples.registers});
    const selected=track.config(spec);
    const rows=[...td.edges(trace.signal(selected.clock))].filter(t=>selected.tests.every(([k])=>trace.read(k,t)==='1'))
      .map(t=>bus.beat(spec,t,k=>spec.mapping[k]?trace.read(spec.mapping[k],t):null));
    assert.deepEqual(rows,bus.decode(trace,spec));
    if(proto==='csr'){
      assert.equal(rows.filter(r=>bus.matches(spec,r,{absolute:'0x40000000',name:'CAP_CTRL'})).length,2);
      assert(!bus.matches(spec,rows[0],{absolute:'0x40000040'}));
    }
  }
}
const bad=bus.beat({protocol:'axis',mapping:{tkeep:'keep'}},1,k=>k==='tdata'?'00000000xxxxxxxx':'x1');
assert(!bad.bytes.length&&bad.errors.includes('KEEP 未知'));
assert.equal(track.config({protocol:'axis',next:{id:'bytes'}}),null);
global.requestAnimationFrame=fn=>queueMicrotask(fn);
(async()=>{
 const control=new AbortController();
 const intervals=Array.from({length:60},(_,id)=>({id,from:id*300,to:id*300+299,count:300,offset:id*300}));
 let calls=0;
 SF.traceSampling.prepare=()=>({valid:s=>!s.aborted,directory:async()=>({parts:intervals,count:18000}),stats:()=>({calls}),
   read:async p=>{
     calls++;
     const at=Float64Array.from({length:300},(_,j)=>p.from+j);
     const net={at,width:8,stride:2,values:Uint8Array.from({length:600},(_,j)=>j%2?1:0)};
     return {at,nets:new Map([['td',net]]),bytes:3000};
   }});
 const spec={protocol:'axis',mapping:{clk:'clk',tdata:'td',tvalid:'tv',tready:'tr'}};
 const lane=await track.open(spec,control.signal,null,()=>{},e=>{throw e;});
 assert.equal(lane.length,18000);
 assert.equal(lane.visible(0,17999,.001).reduce((a,v)=>a+v.count,0),18000);assert.equal(calls,0);
 assert.deepEqual(await Promise.all([lane.read(14777),lane.read(14776)]).then(a=>a.map(r=>r.start)),[14777,14776]);
 assert.equal(calls,1);
 assert.equal(lane.get(14777).fields.data,1);
 for(let i=0;i<60;i++)await lane.read(i*300);
 assert(lane.stats().pages<=32);
 assert.equal((await lane.read(0)).start,0);
 control.abort();await assert.rejects(lane.read(0));
 console.log('paged and eager CSR/AXI Stream, exact origins, filtering, LRU and stale reads passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
