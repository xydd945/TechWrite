#!/usr/bin/env node
// Publish only timings and generated fixture geometry. Never export user paths,
// environment variables, raw profiles, document text, or benchmark screenshots.
'use strict';
const fs=require('node:fs'), path=require('node:path'),assert=require('node:assert/strict');
const prefix=process.argv[2];
if(!/^[A-Za-z0-9_-]+$/.test(prefix||''))throw Error('Supply the result label prefix');
const root=path.resolve(__dirname,'../..');
let viewport;
function read(key,scenario) {
  const dir=path.join(root,'.tmp-workbench/results',prefix+'-'+key);
  assert.equal(fs.readFileSync(path.join(dir,'runner.state'),'utf8').trim(),'complete',key);
  const r=JSON.parse(fs.readFileSync(path.join(dir,'report.json'),'utf8'));
  assert.equal(r.complete,true,key);
  assert.equal(r.label,prefix+'-'+key);
  assert.equal(r.scenario,scenario);
  assert.deepEqual(r.errors,[]);
  viewport??=r.window;
  assert.deepEqual(r.window,viewport);
  return r;
}
function stat(samples){
  assert.ok(samples.length && samples.every(Number.isFinite));
  const sorted=[...samples].sort((a,b)=>a-b);
  const at=p=>sorted[Math.ceil(p*samples.length)-1];
  return {n:samples.length,p50:at(.5),p95:at(.95),max:sorted.at(-1)};
}
function graph(build,action){
  const pan=action==='pan';
  const initial=pan?'pan.start':'first.canvas';
  const records=[1,2,3].map(i=>read(build+'-'+action+i,'graphswitchcoldlarge'+(pan?'':'canvas')));
  const first=[],nativeMax=[],migration=[],auto=[],nodes=[],movement=[],frameTimes=[],opened=[];
  for(const r of records){
    const s=r.samples;
    assert.equal(r.activity.gotpointercapture,4);
    assert.equal(r.activity.lostpointercapture,4);
    assert.equal(r.activity.pointerup,4);
    assert.equal(r.activity.pointermove,84);
    assert.ok(r.graphSwitch.some(h=>h.name==='panned'&&h.nodes===294));
    assert.equal(r.refs.length,1);
    assert.equal(r.refs[0].rows,1);
    assert.equal(r.refs[0].migration,true);
    assert.equal(r.auto,build==='old'?1:0);
    first.push(s[initial][0]);
    nativeMax.push(Math.max(...s.native));
    migration.push(r.refs[0].end-r.refs[0].start);
    auto.push(r.auto);
    nodes.push(r.graphSwitch.find(x=>x.name==='canvas-0').nodes);
    opened.push(s.first[0]);
    movement.push(...s['pan.step']);
    frameTimes.push(...s['canvas.frame']);
  }
  return {first,initial:stat(first),nativeMax,migration,auto,detailNodes:nodes,opened,
    motionToFrame:stat(movement),canvasFrames:stat(frameTimes)};
}
function targets(build) {
  const r=read('pdf-'+build,build==='old'?'pdftargetbefore':'pdftarget');
  if(build==='new') {
    assert.equal(r.targets.length,18);
    assert.ok(r.targets.every(t=>t.ok));
  }
  return {zoom:r.outline[4].dest[1].zoom,targets:r.targets.map(t=>({
    page:t.n,via:t.origin,ok:t.ok,scale:t.scale,frame:t.box?.slice(2)||null,
    ink:t.ink?.slice(2)||null,edges:t.delta||null
  }))};
}
const results={};
for(const build of ['old','new']){
  const scene=read(build+'-scene','graphswitchscene');
  if(build==='new')assert.equal(scene.pauseResume,true);
  results[build]={
    graph:{pan:graph(build,'pan'),canvas:graph(build,'canvas'),
      scene:{initial:scene.samples.canvas[0],draw:stat(scene.drawCosts),pauseResume:scene.pauseResume??null}},
    pdf:targets(build)
  };
}
const [reference,candidate]=process.argv.slice(3,5);
if(![reference,candidate].every(x=>/^[0-9a-f]{7,40}$/.test(x||'')))throw Error('Supply both application revisions');
const report={viewport,units:'ms, CSS px',cacheEntries:384*256,reference,candidate,results};
const latest=process.argv.find(s=>s.startsWith('--verify='))?.slice(9);
if(latest){
  assert.match(latest,/^[0-9a-f]{7,40}$/);
  const hold=read('final-busy','graphswitchbusy');
  const real=read('final-board'+(process.argv.find(s=>s.startsWith('--board-run='))?.slice(12)||''),'pdfrealgeometry');
  const current=read('final-target','pdftarget');
  const scene=read('final-scene','graphswitchscene');
  const pan=read('final-pan','graphswitchcoldlarge');
  const canvas=read('final-canvas','graphswitchcoldlargecanvas');
  assert.equal(hold.duringWrite.stillWaiting,true);
  assert.equal(scene.pauseResume,true);
  assert.equal(current.targets.length,18);
  assert.ok(current.targets.every(t=>t.ok));
  assert.equal(real.boardJumps.length,20);
  assert.ok(real.boardJumps.every(t=>t.visible && t.pt<=10));
  report.verification={
    revision:latest,
    graph:{
      firstPan:pan.samples['pan.start'][0],firstCanvas:canvas.samples['first.canvas'][0],
      draw:stat(scene.drawCosts),panel:scene.summary,pauseResume:scene.pauseResume,hold:hold.duringWrite
    },
    pdf:{
      synthetic:current.targets.length,real:real.boardJumps.length,buttonToFrame:stat(real.samples.jump),
      frameAreaFraction:stat(real.boardJumps.map(t=>t.area)),distancePt:stat(real.boardJumps.map(t=>t.pt)),
      vertical:real.boardJumps.filter(t=>t.orientation==='V').length,
      measured:current.targets.map(t=>({n:t.n,origin:t.origin,scale:t.scale,
        frame:t.box?.slice(2)||null,ink:t.ink?.slice(2)||null,edges:t.delta||null}))
    }
  };
}
if(process.argv.includes('--write')){
  fs.writeFileSync(path.join(root,'docs/engineering/bench/graph-labels.json'),JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify({viewport,old:results.old.graph,new:results.new.graph,verification:report.verification?.graph}));
