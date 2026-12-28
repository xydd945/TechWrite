// Recompute the same summary from the evidence bundle or a fresh benchmark.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base=path.resolve('.tmp-workbench/results');
function read(file){
  return fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
}
function measurements(label){
  assert(/^[a-z][a-z0-9-]+$/.test(label));
  const dir=path.join(base,'dual-'+label);
  const runs=read(path.join(dir,'runs.jsonl')).slice(-5);
  const stress=read(path.join(dir,'inputs.jsonl')).at(-1);
  assert.equal(runs.length,5);
  const raw=runs.map(r=>{
    assert(!r.errors.length&&r.interactions.readerRetained&&!r.invalidSwitch&&r.waves.every(w=>w.value==='0'));
    return {start:r.startedMs,first:r.waves[0].first,indexed:r.waves[0].full,hot:r.waves[1].first,switch:r.interactions.times};
  });
  const num=n=>Math.round(n*100)/100;
  return {label,viewport:runs[0].info,raw,interactions:Object.fromEntries(Object.entries(stress.samples).map(([k,v])=>[k,v.map(num)])),
    frames:stress.frames.map(num),tasks:stress.tasks.map(num),requests:stress.requests,reads:stress.reads,stale:stress.stale};
}
function distribution(list){
  const x=list.slice().sort((a,b)=>a-b),p=q=>x[Math.ceil(q*x.length)-1];
  assert(x.length&&x.every(Number.isFinite));
  return {n:x.length,median:p(.5),p95:p(.95),worst:p(1)};
}
function summarize(data){
  for(const m of data){
    console.log(m.label);
    const d={};
    for(const k of ['start','first','indexed','hot','switch'])d[k]=distribution(m.raw.flatMap(a=>a[k]));
    for(const [k,v] of Object.entries(m.interactions))d[k]=distribution(v);
    d.frame=distribution(m.frames);console.table(d);
    console.log('Long tasks',m.tasks.length,Math.max(0,...m.tasks),'frame intervals > 25 ms',m.frames.filter(x=>x>25).length);
  }
}
const [label,save]=process.argv.slice(2);
if(label?.endsWith('.json'))summarize(JSON.parse(fs.readFileSync(label,'utf8')));
else{
  const data=['baseline',label||'verified'].map(measurements);
  summarize(data);
  if(save)fs.writeFileSync(save,JSON.stringify(data,null,1)+'\n',{flag:'wx'});
}
