'use strict';
// Publish durations, resource samples and fixture identities. No machine paths,
// raw commands, process identifiers, environment variables or project contents.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const root=path.resolve(__dirname,'../..'),results=path.join(root,'.tmp-workbench/results');
const mib=1048576;
const q=(a,p)=>a.length?+a.toSorted((x,y)=>x-y)[Math.ceil(a.length*p)-1].toFixed(3):null;
const distribution=a=>a.length?{count:a.length,p50:q(a,.5),p95:q(a,.95),...(a.length>=1000?{p99:q(a,.99)}:{}),max:q(a,1),over50:a.filter(x=>x>=50).length}:null;
function run(label){
  if(!/^[a-z0-9-]+$/i.test(label))throw Error('Bad result label');
  const folder=path.join(results,label);
  const read=f=>fs.readFileSync(path.join(folder,f),'utf8').replace(/^\ufeff/,'').trim();
  if(fs.existsSync(path.join(folder,'skip.json')))return {label,skipped:JSON.parse(read('skip.json'))};
  const data=JSON.parse(read('report.json')),w=data.guide.wave;
  if(!data.complete||data.errors.length||read('runner.state')!=='complete'||!w)throw Error('Incomplete: '+label);
  const mem=read('memory.ndjson').split(/\r?\n/).map(s=>JSON.parse(s));
  if(!mem.length||mem.some(m=>m.aborted))throw Error('Memory guard or missing group samples');
  const stats=fs.existsSync(path.join(folder,'resources.json'))?[JSON.parse(read('resources.json'))].flat():[];
  const gpu=stats.filter(Boolean).map(s=>[s.ms,s.gpu3dMaxPct??null,s.processors]);
  const roles=['native','webview','gpuProcess'];
  const resources=mem.map(m=>{const point={t:Math.round(m.unixMs-w.origin),available:m.freeRam,parts:m.parts};
    for(const k of roles)if(m[k])point[k]=m[k];return point;});
  // Position 1 is Process.private_bytes, not working set or graphics-allocated VRAM.
  const peak=key=>Math.round(q(resources.map(s=>(key?[key]:roles).reduce((n,k)=>n+(s[k]?.[1]||0),0)),1)/mib*10)/10;
  const {origin,...samples}=w;
  if(samples.backend)delete samples.backend.path;
  if(samples.backendAfter)delete samples.backendAfter.path;
  const fields={};
  // The concurrent workload deliberately probes the cursor after typing.
  // Only the dedicated waveform workload measures time-to-first-use.
  const numbers=['guidehwprofile','guidehwprofileauto','guidehwprofilebeats'].includes(w.modeName)?['firstMs','indexMs','installMs']:['indexMs','installMs'];
  for(const k of numbers)if(Number.isFinite(w[k]))fields[k]=w[k];
  for(const [k,v] of Object.entries(w.parse||{}))fields[k]=v;
  for(const k of roles)fields[k+'PeakMiB']=peak(k);
  fields.groupPeakMiB=peak();
  if(w.backendAfter){
    const a=w.backendAfter;
    if(w.reused!=null)fields.cacheReused=Number(w.reused);
    if(w.warmMs!=null)fields.warmMs=w.warmMs;
    if(w.warmIndexMs!=null)fields.warmIndexMs=w.warmIndexMs;
    fields.transferMiB=+(a.received/mib).toFixed(3);
    fields.cacheMiB=+(a.progress.diskBytes/mib).toFixed(3);
    fields.sharedBytes=a.sharedBytes||0;
    fields.displayed=a.displayed;
    fields.stale=a.stale;
  }
  fields.inputCount=w.interactions.length;
  fields.longestTaskMs=Math.max(0,...w.longTasks.map(row=>row[1]));
  fields.longTasks=w.longTasks.length;
  fields.jsRetainedMiB=w.loaded?+((w.loaded.heap+w.loaded.buffers)/mib).toFixed(2):null;
  fields.jsReleasedMiB=w.closed?+((w.closed.heap+w.closed.buffers)/mib).toFixed(2):null;
  fields.gpuMaxPercent=gpu.some(r=>r[1]!=null)?Math.max(...gpu.map(r=>r[1]||0)):null;
  return {label,fields,display:w.display,startup:data.milestones,checks:data.guide.checks,samples,resources,gpu};
}
function aggregate(labels){
  const runs=labels.map(run),valid=runs.filter(r=>!r.skipped);
  if(!valid.length)return {runs};
  const first=valid[0].samples;
  for(const {samples:w} of valid)if(first.input?.sha256!==w.input?.sha256||first.mode!==w.mode||
    JSON.stringify(first.display)!==JSON.stringify(w.display))throw Error('Different wave fixtures');
  const data=(key,col,filter=()=>true)=>distribution(valid.flatMap(r=>r.samples[key]?.filter(filter).map(m=>m[col])||[]));
  const median=Object.fromEntries(Object.keys(valid[0].fields).map(k=>[k,q(valid.map(r=>r.fields[k]).filter(Number.isFinite),.5)]));
  return {input:first.input,mode:first.mode,scene:first.modeName,display:first.display,median,
    ...(!first.backendAfter?{}:Object.fromEntries([['queryMs',1],['requestAndIpcMs',2],['decodeMs',3]]
      .map(([key,col])=>[key,distribution(valid.flatMap(r=>r.samples.backendAfter.latency.filter(x=>x[0]==='view').map(x=>x[col]/1000)))]))),
    frameMs:data('frames',3),syncMs:data('frames',1),pathsMs:data('render',0),svgSwapMs:data('render',1),
    requestFrameMs:data('frames',2),inputMs:data('interactions',1),inputToFrameMs:data('interactions',2),
    duringLoadInputMs:data('interactions',1,row=>row[3]===0),
    longestTaskMs:Math.max(...valid.map(r=>r.fields.longestTaskMs)),runs};
}
function publish(id,baseline,groups){
  if(!/^[a-z0-9-]+$/.test(id))throw Error('Invalid record name');
  const summary={},all={};
  for(const [key,names] of Object.entries(groups)){
    const {runs,...info}=aggregate(names);
    summary[key]={...info,runs:runs.map(r=>({label:r.label,skipped:r.skipped,metrics:r.fields}))};all[key]=runs;
  }
  const base=path.join(root,'docs/engineering/bench',id);
  const raw=JSON.stringify(all);
  if(/(?:users[\\/]|file:\/\/|bearer\s+|private key|@\w+\.)/i.test(raw))throw Error('Review unexpected metadata');
  const gz=zlib.gzipSync(raw,{level:9});
  if(zlib.gunzipSync(gz).toString()!==raw)throw Error('Compressed data did not roundtrip');
  fs.writeFileSync(base+'.json.gz',gz);
  fs.writeFileSync(base+'.json',JSON.stringify({baseline,samples:id+'.json.gz',summary},null,2)+'\n');
  console.log(id,Object.keys(groups).length+' workloads',gz.length+' compressed bytes');
}
if(require.main===module){
  const [name,hash,...cases]=process.argv.slice(2);
  const groups=Object.fromEntries(cases.map(c=>{
    const [stem,n=3]=c.split(':');
    return [stem,Array.from({length:+n},(_,j)=>'hw-'+stem+'-'+(j+1))];
  }));
  publish(name,hash,groups);
}
module.exports={run,aggregate,publish};
