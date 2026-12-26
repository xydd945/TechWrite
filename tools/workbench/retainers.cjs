#!/usr/bin/env node
// Local developer diagnostic. No heap data or traces are exported by summarize.cjs.
// A shortest strong path is a lead to verify by closing the same views again.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const label = process.argv[2];
if (!/^[a-zA-Z0-9_-]+$/.test(label || '')) throw Error('Supply a retention run label');
const dump = path.resolve(__dirname,'../../.tmp-workbench/results',label,'views.heapsnapshot');
const {snapshot, nodes, edges, strings} = JSON.parse(fs.readFileSync(dump,'utf8'));
const {node_fields:nf, edge_fields:ef, node_types:nt, edge_types:et} = snapshot.meta;
const n=nf.length,e=ef.length, count=nodes.length/n;
const name=nf.indexOf('name'), kind=nf.indexOf('type'), size=nf.indexOf('edge_count');
const type=ef.indexOf('type'), labelAt=ef.indexOf('name_or_index'), to=ef.indexOf('to_node');
const first=new Uint32Array(count+1);
const parent=new Int32Array(count).fill(-1);
const via=new Uint32Array(count);
const targets=new Map();
function edgeName(i) {
  const key=edges[i+labelAt];
  return ['element','hidden'].includes(et[type][edges[i+type]]) ? '#'+key : strings[key];
}
function title(i) {
  const t=nt[kind][nodes[i*n+kind]];
  const s=strings[nodes[i*n+name]].replace(/\s+/g,' ').slice(0,82);
  return t+' '+s;
}
for(let j=0;j<count;j++) first[j+1]=first[j]+nodes[j*n+size]*e;
const queue=new Uint32Array(count);
let end=1;
parent[0]=0;
for(let start=0;start<end;start++) {
  const i=queue[start];
  for(let j=first[i];j<first[i+1];j+=e) {
    const k=et[type][edges[j+type]], next=edges[j+to]/n;
    if(k==='weak' || (i && k==='shortcut')) continue;
    if(k==='property' && edgeName(j)==='__benchView') targets.set(i,title(next));
    if(parent[next]!==-1) continue;
    // V8 describes ephemeron edges to a value in a WeakMap as internal.
    if(k==='internal' && /weak part of|part of key .* -> value/i.test(edgeName(j))) continue;
    parent[next]=i;
    via[next]=j;
    queue[end++]=next;
  }
}
console.log(count,'nodes',targets.size,'tagged');
for(const [item,tag] of targets) {
  const route=[];
  for(let j=item;j>0 && route.length<100;j=parent[j]) {
    route.push(String(edgeName(via[j])).slice(0,70)+' → '+title(j));
  }
  console.log(tag+' ('+item+')\n  '+route.reverse().join('\n  '));
}
