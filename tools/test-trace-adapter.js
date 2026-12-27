#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const {header,pack,catalog}=require('../ui/js/trace-adapter');
const wire=require('../ui/js/trace-wire');
const first=9007199254740999n;
const record={version:'v1',first,signals:[]},meta=header({version:'v1',format:'unit-test',protocol:'digwriter.trace/1',
  count:3,ticks:400,first:String(first),last:String(first+700n),unit:'1ps',seconds:1e-12});
const data={version:'v1',signals:[{name:'data',bits:129,id:0},{name:'debug',bits:7,id:1},{name:'flag',bits:1,id:2}]};
record.signals=catalog(data,0,meta,new Set());
assert.throws(()=>catalog(data,0,meta,new Set(['data'])),/唯一/);
const from=String(first+10n),to=String(first+50n),q={request:77,mode:'raw',signals:[0,1,2],from,to};
const columns=data.signals.map(({id,bits})=>({id,events:[[String(first),'z'.repeat(bits)],[from,'01xz'.repeat(40).slice(0,bits)]]}));
const reply={from,to,columns,version:'v1'};
const frame=wire.decode(pack(reply,q,record),first);
assert.equal(frame.request,77);
for(const {id,events} of columns){
  const col=frame.columns.get(id);
  assert.equal(col.preceding,true);
  assert.equal(col.ticks[1],BigInt(from));
  assert.equal(col.at[1],10);
  assert.equal(wire.word(col,0),events[0][1]);
  assert.equal(wire.word(col,1),events[1][1]);
}
assert.throws(()=>pack({...reply,version:'v2'},q,record),/变更/);
assert.throws(()=>pack({...reply,to:from,next:String(first+12n)},q,record),/连续/);
assert.throws(()=>pack({...reply,columns:columns.slice(1)},q,record),/信号数/);
assert.throws(()=>pack({...reply,columns:[{id:0,events:[[from,'1']]},...columns.slice(1)]},q,record),/位宽/);
assert.throws(()=>pack({...reply,to:'18446744073709551616'},q,record),/时间/);
assert.throws(()=>pack({...reply,columns:[{...columns[0],total:34},...columns.slice(1)]},q,record),/丢失/);
console.log('PASS trace adapter versioning, 64-bit time, 129-bit payload, pagination and X/Z');
