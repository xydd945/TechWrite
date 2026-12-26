#!/usr/bin/env node
// Export aggregate data only. Do not include filesystem paths, exception text or document content.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../.tmp-workbench/results');
const prefix = process.argv[2];
if (!prefix || !/^[\w-]+$/.test(prefix)) throw Error('Usage: node tools/workbench/summarize.cjs PREFIX [output.json]');
function stats(values) {
  if (!values.length) return {count:0};
  const v = values.slice().sort((a,b)=>a-b);
  const at = p=>v[Math.ceil(p*v.length)-1];
  return {count:v.length,p50:at(.5),p95:at(.95),max:v.at(-1)};
}
const result = {prefix,unit:'ms',startup:{},cases:{}};
const startup = {};
const series = {};
for (const dir of fs.readdirSync(root).sort()) {
  if (!dir.startsWith(prefix+'-') && !process.argv.slice(4).includes(dir)) continue;
  const file = path.join(root,dir,'report.json');
  if (!fs.existsSync(file)) continue;
  const data = JSON.parse(fs.readFileSync(file,'utf8'));
  const runner=path.join(root,dir,'runner.state');
  const pending=fs.existsSync(runner)&&fs.readFileSync(runner,'utf8').trim()!=='complete';
  if(pending)data.complete=false;
  const id = dir.startsWith(prefix+'-') ? dir.slice(prefix.length+1) : dir;
  if (/^(warm|cold)\d+$/.test(id) && data.complete) {
    const name = id.replace(/\d+$/,'');
    for (const [key,ms] of Object.entries(data.milestones)) (startup[name+'.'+key] ||= []).push(ms);
    continue;
  }
  // Compare the same number of final frames across the eight jumps.
  // A long wait for the original file transfer otherwise dilutes stalls.
  if (data.samples['wide.frame']?.length>=64 && data.samples['wide.jump']?.length===8)
    data.samples['wide.last64.frame']=data.samples['wide.frame'].slice(-64);
  const summary = result.cases[id] = {
    scenario:data.scenario,complete:data.complete,errors:data.errors.length,
    longTasks:stats(data.longTasks.map(t=>t[1])),
    samples:Object.fromEntries(Object.entries(data.samples).map(([k,v])=>[k,stats(v)])),
    checkpoints:data.steps.map(s=>({name:s.name,elements:s.elements,nodes:s.dom?.nodes,heapBytes:s.heap?.usedSize}))
  };
  // Repetitions ending in -r1, -r2, ... share a distribution. Pool
  // observations before sorting, never average per-run percentiles.
  const group=/^(.+)-r[0-9]+$/.exec(id)?.[1];
  const ambiguous=data.scenario==='treesize' && data.samples['tree.read']?.length>1;
  if (ambiguous) summary.excludedFromSeries=['tree.read','tree.render'];
  if (group && data.complete) {
    const sets=(series[group] ||= Object.create(null));
    for (const [name,values] of Object.entries(data.samples)) {
      if (summary.excludedFromSeries?.includes(name)) continue;
      const joined=(sets[name] ||= []);
      for (const value of values) if (Number.isFinite(value)) joined.push(value);
    }
  }
  if (data.scenario==='search' && Array.isArray(data.results)) {
    summary.lookups=data.results.map(([,hits,files,truncated])=>({hits,files,truncated}));
  }
  if(pending)summary.runnerIncomplete=true;
  if (data.passed) summary.assertions = data.passed.length;
  if (data.retained) summary.retained=data.retained;
  if (data.incoming) summary.incoming=data.incoming;
  if (data.tree) summary.tree=data.tree;
  if (data.directory) summary.directory=data.directory;
  if (data.code) summary.code=data.code;
  if (data.assets) summary.assets=data.assets;
  if (data.engineStarts) summary.engineStarts=data.engineStarts;
  if (data.sharedReads && Object.keys(data.sharedReads).length) summary.sharedReads=data.sharedReads;
  if (data.sheetSources) summary.sheetSources=data.sheetSources;
  if (data.sourceFind) summary.sourceFind=data.sourceFind;
  if (data.ownership) summary.ownership=data.ownership;
  if (data.moves) summary.moves=data.moves;
  if (data.contrast) summary.contrast=data.contrast;
  if (data.idleBreakdown) summary.idleBreakdown=data.idleBreakdown;
  if (data.syntax) summary.syntax=data.syntax;
  if (data.gitScope) summary.gitScope=data.gitScope;
  if (data.waveTrace) summary.waveTrace=data.waveTrace;
  if (data.atlasTrace) summary.atlasTrace=data.atlasTrace;
  if (data.references) summary.references=data.references;
  if (data.profiler) summary.profiler=data.profiler;
  if (data.presets) summary.presets=data.presets;
  if (data.frameContinuity) summary.frames={atomicMoves:data.atomicMoves,changes:data.frameContinuity};
  if (data.rootSteps) summary.rootSteps=data.rootSteps;
  if (data.floatProbe) summary.floatProbe=data.floatProbe;
  if (data.scenario==='termsplit' && data.history) summary.history=data.history;
  if (data.scenario==='compactui') summary.sizes=data.sizes;
  if (data.artwork) summary.artwork=data.artwork;
  if (data.switchrisk) summary.switchrisk=data.switchrisk;
  if (data.sessions) summary.sessions=data.sessions;
  if (data.soak) {
    const {cycles,remaining,elapsed}=data.soak;
    const columns=['busy','heap','idleHeap','nodes','elements','tabs','surfaces','workers'];
    const sample=rows=>Object.fromEntries(columns.map(k=>[k,stats(rows.map(r=>r[k]).filter(Number.isFinite))]));
    summary.soak={elapsed,rounds:cycles.length,remaining,retries:cycles.filter(c=>c.retry).length,
      all:sample(cycles),first10:sample(cycles.slice(0,10)),last10:sample(cycles.slice(-10))};
  }
  if (data.rapid) summary.rapid = data.rapid;
  if (data.terminal) summary.terminal = data.terminal;
  if (data.residency) summary.residency=data.residency;
  if (data.finalRemote) summary.finalRemote=data.finalRemote;
  if (data.network) summary.network=data.network;
  if (data.graph) summary.graph=data.graph;
  if (data.netlist && data.scenario.startsWith('circuit')) summary.netlist=data.netlist;
  if (data.scenario==='guidecircuit') {
    summary.meter={running:data.guide?.active,paused:data.guide?.paused,
      outputs:data.guide?.voltages?.filter(item=>item[0]==='OutputElm').map(item=>item[1])};
  }
  if(data.guide?.net) {
    const {net,enlarged,fit,exported}=data.guide;
    summary.netlist={net,enlarged,fit,exported};
  }
  if (data.diffReview) summary.diffReview=data.diffReview;
  if (data.patchCycles) summary.patchCycles=data.patchCycles;
  if (data.alignment) summary.alignment=data.alignment;
  if (data.pairFlow) summary.pairFlow=data.pairFlow;
  if (data.scenario==='md' && !data.complete && /^Q[0-4]-$/.test(data.missing?.key||'')) {
    const piece=data.missing;
    summary.missedEdit={step:piece.key,source:piece.source.includes(piece.key),
      current:piece.current.includes(piece.key),preview:piece.preview.includes(piece.key)};
  }
  if (data.headroom) summary.headroom=data.headroom;
  if (data.graphJump) summary.graphJump=data.graphJump;
  if (data.navPanes) summary.navPanes=data.navPanes;
  if (data.edgeBack!=null) {summary.edgeBack=data.edgeBack;summary.edgeChecks=data.edges;}
  if (data.pdfMove) summary.pdfMove=data.pdfMove;
  if (data.catalog) summary.catalog=data.catalog;
  if (data.figMixed) summary.figMixed=data.figMixed;
  if (data.scenario==='tablesbefore'||data.scenario==='tablesverify') summary.indexedFigures=data.lists;
  if (data.heading) summary.heading=data.heading;
  if (data.headingIds) summary.headingIds=data.headingIds;
  if (data.surface) summary.surface=data.surface;
  if (data.reftrace) summary.citations=data.reftrace;
  if (data.hdl) {
    summary.hdl=data.hdl;
    if (data.parts) {
      summary.hdl.profile={};
      for (const key of ['circuit','display','remove','updateViewsBatch']) {
        const times=data.parts.filter(p=>p[0]===key).map(p=>p[2]);
        if (times.length) summary.hdl.profile[key]=stats(times);
      }
    }
  }
  if (data.ai) summary.ai=data.ai;
  if (data.preview) summary.preview = data.preview;
  if (data.editor) summary.editor = data.editor;
  if (data.panel) {
    const {writes,duplicates,panes} = data.panel;
    summary.panel = {writes,duplicates,panes};
  }
  if (data.results) summary.matches = data.results.map(r=>r.slice(1,4));
  if (data.registers) summary.registers = data.registers;
  if (data.index) summary.index={...data.index,changedFiles:data.oversize?.updated,lastLine:data.oversize?.line};
  if (data.labels) summary.labels = {pages:data.labels.done,total:data.labels.total,pausedAt:data.pausedAt};
  if (data.ocr) summary.ocr = {expected:4,correct:data.recognized,recognized:data.ocr.length};
  const resourceFile = path.join(root,dir,'resources.json');
  if (fs.existsSync(resourceFile) && fs.statSync(resourceFile).size) {
    const samples = [JSON.parse(fs.readFileSync(resourceFile,'utf8').replace(/^\uFEFF/,''))].flat().filter(Boolean);
    summary.resources = Object.fromEntries(['privateBytes','workingSetBytes','gpu3dMaxPct'].map(key=>
      [key,stats(samples.map(s=>s[key]).filter(Number.isFinite))]));
    summary.resources.elapsedMs = samples.at(-1)?.ms;
    summary.resources.cpuSeconds = samples.at(-1)?.cpuSec;
    if (samples.length && samples.every(s=>s.byId && s.processors)) {
      const previous=new Map(),rates=[];
      let ms=0,cpu=0;
      for (const s of samples) {
        let dt=0;
        for (const [id,seconds] of Object.entries(s.byId)) {
          if (!Number.isFinite(seconds)) continue;
          const last=previous.get(id)||0;
          dt+=seconds>=last?seconds-last:seconds;
          previous.set(id,seconds);
        }
        if(s.ms>ms) rates.push(+(dt*100000/((s.ms-ms)*s.processors)).toFixed(2));
        ms=s.ms;cpu+=dt;
      }
      Object.assign(summary.resources,{processors:samples[0].processors,cpuSeconds:cpu,
        avgCpuPct:+(cpu*100000/(ms*samples[0].processors)).toFixed(2),cpuPct:stats(rates),
        sampleCount:samples.length});
      if (data.soak) {
        for (const [tag,part] of [['first5min',samples.filter(s=>s.ms<=300000)],['last5min',samples.filter(s=>ms-s.ms<300000)]])
          summary.resources[tag]=Object.fromEntries(['privateBytes','workingSetBytes','gpu3dMaxPct'].map(k=>
            [k,stats(part.map(s=>s[k]).filter(Number.isFinite))]));
      }
    }
  }
}
for (const [key,v] of Object.entries(startup)) result.startup[key] = stats(v);
if (!Object.keys(result.cases).length && !Object.keys(startup).length) throw Error('No reports for '+prefix);
if (Object.keys(series).length) {
  result.series=Object.fromEntries(Object.entries(series).map(([group,sets])=>
    [group,Object.fromEntries(Object.entries(sets).map(([name,values])=>[name,stats(values)]))]));
}
const json = JSON.stringify(result,null,2)+'\n';
if (process.argv[3]) fs.writeFileSync(process.argv[3],json);
else process.stdout.write(json);
