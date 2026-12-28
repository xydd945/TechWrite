'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const label=process.argv[2]||'review';
assert(/^[a-z][a-z0-9-]+$/.test(label));
const base=path.resolve('.tmp-workbench/results','dual-'+label);
function rows(file){
  const raw=fs.readFileSync(path.join(base,file),'utf8').trim().split(/\r?\n/);
  return raw.filter(Boolean).map(row=>JSON.parse(row));
}
function stats(samples){
  const values=key=>samples.map(r=>r[key]);
  const mb=x=>Math.round(x/1048576);
  const peak=key=>Math.max(...values(key));
  const initial=samples[0],last=samples.at(-1),duration=last.seconds-initial.seconds;
  return {seconds:Math.round(duration),privateMiB:mb(peak('private')),rssMiB:mb(peak('rss')),
    gpuProcessPrivateMiB:mb(peak('gpuProcessPrivate')),peakHandles:peak('handles'),
    minFreeMiB:mb(Math.min(...values('free'))),cpuSeconds:last.cpu-initial.cpu};
}
function log(pid){
  const file=fs.readdirSync(base).sort().reverse().find(f=>f.startsWith('samples-'+pid+'-')||f==='samples-'+pid+'.jsonl');
  assert(file,'Missing counters for '+pid);
  const records=rows(file);
  // Host teardown drops the cumulative counters of children. Only sample
  // through the last frame where the WebView GPU process was still present.
  const last=records.findLastIndex(r=>r.gpuProcessPrivate>0);
  return records.slice(0,last<0?records.length:last+1);
}
if(process.argv[3]==='soak'){
  const all=rows('soak.jsonl'),start=all.findLastIndex(r=>r.samples),sessions=all.slice(start+1);
  assert(sessions.length);
  const samples=log(all[start].pid);
  const clean=sessions.every(r=>!r.active&&!r.readers&&r.finished&&r.status===0);
  const summary={loops:sessions.length,liveSwitches:sessions.filter(r=>r.live).length,
    elapsed:sessions.at(-1).elapsed,clean,...stats(samples),windows:[]};
  for(let s=0;s<samples.at(-1).seconds;s+=300){
    const window=samples.filter(r=>r.seconds>=s&&r.seconds<s+300);
    if(window.length>2)summary.windows.push({from:s,...stats(window)});
  }
  console.log(JSON.stringify(summary,null,2));
  if(!clean||!summary.liveSwitches||summary.elapsed<3600)process.exitCode=1;
}else{
  const stress=rows('inputs.jsonl').at(-1);
  console.log(JSON.stringify(stats(log(stress.pid||Number(process.argv[3])))));
}
