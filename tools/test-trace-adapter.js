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

// The lab modal waits for any promise returned by submit. A long reader
// promise must never become the modal's close/cancel lock.
(async()=>{
  let submit,finish,ready,options,active,workspace='C:/fixture';
  const errors=[],jumps=[],fields=new Map();
  const lab={
    wb:{provide(){}},project:()=>workspace,reason:e=>e.message||String(e),
    field(name,value){const field={value};fields.set(name,field);return field},
    modal(name,config){submit=config.submit;return {body:{append(){}},show(){}}},
    label(){},row(){},note(){},btn(){},handle:fn=>fn
  };
  const SF={lab,basename:p=>p.split('/').at(-1),toast:t=>errors.push(t),
    traceNative:{settings:()=>({disk:true}),active:()=>active,
      open(path,opts){options=opts;return new Promise(resolve=>ready=resolve)},
      waitComplete:()=>new Promise(resolve=>finish=resolve),
      absoluteWindow:(...args)=>jumps.push(args)}
  };
  require('../ui/js/trace-adapter').mount(SF);
  const next=()=>new Promise(r=>setImmediate(r));
  SF.traceAdapter.convert('C:/fixture/demo.fsdb',null,null,'60');
  fields.get('授权的 fsdb2vcd 程序').value='C:/qa/fsdb2vcd.exe';
  fields.get('起始时间').value='1h';
  assert.throws(()=>submit(),/整数/);
  assert(!options);
  fields.get('起始时间').value='1ns';
  assert.equal(submit(),undefined);
  assert.equal(options.fsdb.begin,'1ns');
  const record={first:'0',progress:{last:'120'}};
  ready(record);await next();assert(finish);
  active={};finish();await next();
  assert.deepEqual(jumps,[],'late completion cannot move another recording');
  options.retry();assert.equal(fields.get('起始时间').value,'1ns');
  assert.equal(submit(),undefined);
  active=record;ready(record);await next();finish();await next();
  assert.deepEqual(jumps,[['10','110']]);
  workspace='D:/other';assert.throws(()=>options.retry(),/工程已切换/);
  assert.deepEqual(errors,[]);
  console.log('PASS non-modal FSDB, local validation, retry, project guard and deferred tick navigation');
})().catch(e=>{console.error(e);process.exitCode=1});
