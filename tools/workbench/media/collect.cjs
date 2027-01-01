#!/usr/bin/env node
// Only stage the reviewed Atlas frames. Never publish a full results directory,
// a profile, raw traces, absolute paths or screenshots from a normal session.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const digest=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
const root=path.resolve(__dirname,'../../..');
const target=path.join(root,'docs/images/guide');
const captureSet={
  hero:['hero'],
  wizard:['setup-location','setup-progress','setup-done','setup-reinstall'],
  panels:['panel-options','panel-menu'],
  pdf:['pdf','pdf-correct'],
  animation:Array.from({length:6},(_,i)=>'scene-'+i),
  writing:['writing'],
  hover:['hover-term','hover-note'],
  figures:['figures'],
  regs:['registers','map','register-fields'],
  hdl:['hdl','hdl-design','netlist','hdl-wave'],
  graph:['graph','graph-detail','graph-canvas'],
  largegraph:['graph-large','graph-route'],
  query:['search','quick-open'],
  calc:['calculator'],
  drawing:['drawing'],
  circuit:['circuit'],
  ziro:['ziro'],
  git:['review'],
  assistant:['assistant','assistant-review'],
  terminals:['terminals'],
  remote:['remote-connect','remote','remote-editor'],
  x11status:['x11-menu'],
  hweditor:['code-settings'],
  hwrename:['atlas-rename'],
  hwcommands:['workbench-actions'],
  hwsdk:['sdk-panel'],
  hwtools:['python-debug'],
  hwdecode:['protocol-tracks','protocol-mapping','protocol-error'],
  hwscreens:['detached-wave','screen-picker'],
  hwtracemeasure:['measurement'],
  hwtracefft:['spectral-analysis','spectral-setup'],
  hwlink:['atlas-link'],
  hwtracelogic:['signal-expression'],
  hwtracememory:['memory-map'],
  hwtracefsm:['fsm'],
  hwmodel:['interactive-sim'],
  hwwavemenu:['wave-menu','wave-tools','wave-context'],
  hwgroups:['groups'],
  hwinstruments:['network-lab','serial-lab','pcie-lab'],
  hwproject:['project-flow','project-menu','project-targets']
};

// These RGB captures come from the browser and desktop tests, separate from
// WebView2 capture runs. Never auto-discover other images in the directory.
const deskScreens=['dual-layout.png','dual-narrow.png','wave-box-zoom.png','html-report.png','verification-matrix.png','studio-preview.png','studio-companion.png','studio-quick.png','map-hdl.png','map-markdown.png','map-pair.png','map-log.png','map-pdf.png','fsdb-interactive.png','find-replace.png','assistant-follow.png'];
deskScreens.push('assistant-control.png','engineering-links.png','engineering-design.png','wave-appearance.png','network-monitor.png','pcie-monitor.png');
function dimensions(bytes,name) {
  if(bytes.toString('hex',0,8)==='89504e470d0a1a0a') {
    assert.equal(bytes.toString('ascii',12,16),'IHDR');
    assert.equal(bytes[25],deskScreens.includes(name)?2:6,'Unexpected PNG colour type');
    return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
  }
  if(bytes.toString('ascii',0,6)==='GIF89a')
    return [bytes.readUInt16LE(6),bytes.readUInt16LE(8)];
  assert.equal(bytes.toString('ascii',0,4),'RIFF');
  assert.equal(bytes.readUInt32LE(4)+8,bytes.length);
  assert.equal(bytes.toString('ascii',8,12),'WEBP');
  let chunk=12,canvas;
  if(bytes.toString('ascii',chunk,chunk+4)==='VP8X'){
    // Some WebView2 captures include a standard sRGB profile in front
    // of VP8L. Reject animation, EXIF, XMP and any unrelated metadata.
    assert.equal(bytes.readUInt32LE(16),10);
    assert.equal(bytes.readUInt32LE(20),32);
    canvas=[1+bytes.readUIntLE(24,3),1+bytes.readUIntLE(27,3)];
    assert.equal(bytes.toString('ascii',30,34),'ICCP');
    const size=bytes.readUInt32LE(34);
    assert.ok(size<=65536 && bytes.toString('ascii',74,78)==='acsp');
    chunk=38+size+(size%2);
  }
  assert.equal(bytes.toString('ascii',chunk,chunk+4),'VP8L','Expected a lossless WebView2 capture');
  const size=bytes.readUInt32LE(chunk+4);
  assert.equal(chunk+8+size+(size%2),bytes.length);
  assert.equal(bytes[chunk+8],47);
  const header=bytes.readUInt32LE(chunk+9);
  const result=[1+(header&16383),1+((header>>>14)&16383)];
  if(canvas)assert.deepEqual(canvas,result);
  return result;
}
function entry(name,bytes) {
  const [width,height]=dimensions(bytes,name);
  return {name,width,height,bytes:bytes.length,sha256:digest(bytes)};
}
function namesFor(scene,names) {
  return scene==='animation'?['pdf-navigation.gif']:names.map(name=>name+(scene==='wizard'?'.png':'.webp'));
}
function collect(run,write=false,selected=null) {
  if(!/^[A-Za-z0-9_-]+$/.test(run||'')) throw Error('Provide a capture run identifier');
  const assets=new Map(),manifest=[];
  let prior;
  if(selected){
    for(const scene of selected)assert.ok(Object.hasOwn(captureSet,scene),'Unknown capture '+scene);
    prior=new Map(JSON.parse(fs.readFileSync(path.join(target,'index.json'),'utf8')).map(row=>[row.name,row]));
  }
  for(const [scene,names] of Object.entries(captureSet)) {
    // Refresh selected scenes only. All retained captures must still exactly
    // match the reviewed manifest, including dimensions and content hashes.
    if(prior && !selected.includes(scene)){
      for(const name of namesFor(scene,names)) {
        const row=entry(name,fs.readFileSync(path.join(target,name)));
        assert.deepEqual(row,prior.get(name),'Unreviewed media '+name);
        manifest.push(row);
      }
      continue;
    }
    const label='handbook-'+run+'-'+scene;
    const dir=path.join(root,'.tmp-workbench/results',label);
    const state=path.join(dir,'runner.state');
    if(fs.existsSync(state))assert.equal(fs.readFileSync(state,'utf8').trim(),'complete',label);
    const data=JSON.parse(fs.readFileSync(path.join(dir,'report.json'),'utf8'));
    assert.equal(data.scenario,scene==='wizard'?'wizard-preview':'guide'+scene,scene);
    assert.equal(data.label,label);
    assert.equal(data.complete,true,label);
    assert.equal(data.errors.length,0,label);
    if(scene==='wizard') {
      assert.equal(data.transparent,7,'transparent wizard outline');
      assert.equal(data.checkedConsentCancellation,true,'cancelled authorization keeps the path card');
    }
    const frames=scene==='wizard'?data.frames:data.guide.frames;
    assert.deepEqual(frames.map(frame=>frame[0]),names,scene);
    for(const [name,box,width] of frames) {
      const recording=scene==='animation';
      if(recording && name!==names[0])continue;
      const file=recording?'pdf-navigation.gif':name+(scene==='wizard'?'.png':'.webp');
      const bytes=recording ? require('./sequence.cjs')(dir) :
        fs.readFileSync(path.join(dir,'shot-'+file));
      const row=entry(file,bytes);
      assert.equal(assets.has(file),false);
      assert.ok(Math.abs(row.width-width)<=1 && Math.abs(row.height-box[3]*width/box[2])<=3,file);
      assets.set(file,bytes);
      manifest.push(row);
    }
  }
  for(const name of deskScreens){
    const expected=JSON.parse(fs.readFileSync(path.join(target,'index.json'),'utf8')).find(m=>m.name===name);
    const row=entry(name,fs.readFileSync(path.join(target,name)));
    assert.deepEqual(row,expected,'Review changed desk screenshot '+name);
    manifest.push(row);
  }
  // All input validation happens before writing. Do not prune any other files.
  if(write) {
    fs.mkdirSync(target,{recursive:true});
    for(const [file,bytes] of assets) fs.writeFileSync(path.join(target,file),bytes);
    fs.writeFileSync(path.join(target,'index.json'),JSON.stringify(manifest,null,2)+'\n');
  }
  return manifest;
}
function verify() {
  const manifest=JSON.parse(fs.readFileSync(path.join(target,'index.json'),'utf8'));
  const files=Object.entries(captureSet).flatMap(([scene,names])=>namesFor(scene,names));
  assert.deepEqual(manifest.map(m=>m.name),files.concat(deskScreens));
  for(const item of manifest) {
    assert.deepEqual(entry(item.name,fs.readFileSync(path.join(target,item.name))),item);
  }
  return manifest;
}
module.exports={collect,verify,captureSet};
if(require.main===module) {
  const option=process.argv[2];
  const scenes=process.argv.find(item=>item.startsWith('--only='))?.slice(7).split(',');
  const items=option==='--verify'?verify():collect(option,process.argv.includes('--write'),scenes);
  console.log(items.length+' assets, '+items.reduce((n,m)=>n+m.bytes,0)+' bytes');
}
