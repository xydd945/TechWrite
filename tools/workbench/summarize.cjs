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
  const id = dir.startsWith(prefix+'-') ? dir.slice(prefix.length+1) : dir;
  if (/^(warm|cold)\d+$/.test(id) && data.complete) {
    const name = id.replace(/\d+$/,'');
    for (const [key,ms] of Object.entries(data.milestones)) (startup[name+'.'+key] ||= []).push(ms);
    continue;
  }
  const summary = result.cases[id] = {
    scenario:data.scenario,complete:data.complete,errors:data.errors.length,
    longTasks:stats(data.longTasks.map(t=>t[1])),
    samples:Object.fromEntries(Object.entries(data.samples).map(([k,v])=>[k,stats(v)])),
    checkpoints:data.steps.map(s=>({name:s.name,elements:s.elements,nodes:s.dom?.nodes,heapBytes:s.heap?.usedSize}))
  };
  // Repetitions ending in -r1, -r2, ... share a distribution. Pool
  // observations before sorting, never average per-run percentiles.
  const group=/^(.+)-r[0-9]+$/.exec(id)?.[1];
  if (group && data.complete) {
    const sets=(series[group] ||= Object.create(null));
    for (const [name,values] of Object.entries(data.samples)) {
      const joined=(sets[name] ||= []);
      for (const value of values) if (Number.isFinite(value)) joined.push(value);
    }
  }
  if (data.passed) summary.assertions = data.passed.length;
  if (data.terminal) summary.terminal = data.terminal;
  if (data.residency) summary.residency=data.residency;
  if (data.finalRemote) summary.finalRemote=data.finalRemote;
  if (data.network) summary.network=data.network;
  if (data.graph) summary.graph=data.graph;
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
