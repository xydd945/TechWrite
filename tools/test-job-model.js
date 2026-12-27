'use strict';
const assert=require('node:assert/strict'),{Registry,progress,amount}=require('../ui/js/job-model');
const timers=new Map(),paints=[];
let clock=0,next=0;
const jobs=new Registry({now:()=>clock,notify:r=>paints.push([clock,r.list().map(x=>x.title)]),
  schedule(fn,delay){timers.set(++next,{fn,t:clock+delay});return next;},unschedule:t=>timers.delete(t)});
function advance(ms){
  const last=clock+ms;
  for(;;){
    const item=[...timers].sort((a,b)=>a[1].t-b[1].t).find(([,s])=>s.t<=last);
    if(!item)break;
    clock=item[1].t;timers.delete(item[0]);item[1].fn();
  }
  clock=last;
}
const short=jobs.start({title:'短任务'});advance(120);short.done();
assert.equal(jobs.list().length,0);
assert(!paints.some(([,x])=>x.includes('短任务')));
let cancelled=false;
const a=jobs.start({title:'VCD',owner:'file',workspace:'Atlas',cancel(){assert(!a.active());cancelled=true;}});
advance(199);assert.equal(jobs.list().length,0);advance(1);assert.equal(jobs.list().length,1);
const begin=paints.length;
for(let i=0;i<1000;i++){a.update({processed:i,total:1000});advance(1);}
assert.equal(paints.length-begin,10);
const b=jobs.start({title:'VCD',owner:'file',workspace:'Atlas',cancel:()=>{}});
assert(cancelled&&a.signal.aborted&&!a.update({stage:'late'})&&!a.done());
assert(b.active());b.update({ready:true,stage:'可浏览，后台索引中'});
assert.equal(jobs.list()[0],b);
assert.equal(progress(5,0),null);assert.equal(progress(4,8),.5);
assert.equal(amount({processed:3*1048576,total:6*1048576,unit:'bytes'}),'3.0 MiB / 6.0 MiB');
b.fail(new Error('invalid record'));
assert.equal(b.message,'invalid record');assert.equal(jobs.list().length,1);
const capture=jobs.start({title:'采集',workspace:'Atlas',independent:true,cancel:()=>{}});
const read=jobs.start({title:'加载',workspace:'Atlas',cancel:()=>{}});
jobs.workspace('B');assert(capture.active()&&!read.active()&&!capture.foreground);
assert(!jobs.rows.has(b.id));
const x=jobs.start({title:'A',owner:'same'}),y=jobs.start({title:'B',owner:'same'});
assert(!x.active()&&y.active());jobs.release('same');assert(!y.active());
for(let i=0;i<99;i++)jobs.start({title:'row'}).done();
assert.equal(jobs.list(true).length,41);
assert(capture.cancel());assert.equal(jobs.list().length,0);
console.log('Short tasks, coalescing, ownership, cancellation races, background capture and history retention passed');
