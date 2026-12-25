#!/usr/bin/env node
// Measures page/ref pairs independently of the geometric classifier. Raw PDF,
// BOM, design files, netlist and extracted words never enter this report.
'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {realFixture}=require('./schematic-data.cjs');
const {detectPage}=require('../../ui/js/pdf-labels.js');
const root=path.resolve(__dirname,'../..');
global.window=global;
global.document={baseURI:pathToFileURL(path.join(root,'ui/index.html')).href};
require('../../ui/js/pdfmupdf.js');
const keyOf=word=>word.toUpperCase().replace(/(\d)[A-Z]$/,'$1');
function score(truth,found) {
  const tp=[...truth].filter(k=>found.has(k)).length;
  return {expected:truth.size,reported:found.size,truePositive:tp,falsePositive:found.size-tp,falseNegative:truth.size-tp,
    precision:+(tp/found.size).toFixed(5),recall:+(tp/truth.size).toFixed(5),f1:+(2*tp/(truth.size+found.size)).toFixed(5)};
}
const time=()=>performance.now();
const ms=t=>+t.toFixed(1);
function samples(times) {
  const sorted=times.slice().sort((a,b)=>a-b);
  return {count:times.length,totalMs:ms(times.reduce((a,b)=>a+b,0)),p50Ms:ms(sorted[Math.ceil(times.length*.5)-1]),p95Ms:ms(sorted[Math.ceil(times.length*.95)-1])};
}
async function run(pdf,pages,synthetic) {
  const first=time();
  const doc=await SF.pdfMuPdf.openLocal({data:pdf}).promise;
  const openMs=ms(time()-first),bookmarks=(await doc.getOutline())?.length||0;
  const expected=new Set(),found=new Set(),naive=new Set(),all=new Set();
  const texts=[],analysis=[];
  let count=0,positionMatches=0,signals=0,refs=0;
  for(let i=0;i<doc.numPages;i++) {
    const t0=time(),page=await doc.getPage(i+1),vp=page.getViewport({scale:1});
    const {items}=await page.getTextContent();
    const t1=time(),{labels}=detectPage(items,{page:i+1,width:vp.width,height:vp.height});
    texts.push(t1-t0);
    analysis.push(time()-t1);
    count+=labels.length;
    const locations=new Map(),signalsAt=new Map();
    const k=word=>i+'/'+keyOf(word);
    for(const line of items) if(/^[A-Z]{1,6}\d+[A-Z]?$/i.test(line.str.trim())) naive.add(k(line.str.trim()));
    for(const label of labels) {
      all.add(k(label.key));
      if(label.kind==='ref') {
        found.add(k(label.key));
        refs++;
      } else if(label.kind==='net'||label.kind==='power') {
        signalsAt.set(Math.round(label.x)+'/'+Math.round(label.y+label.h*.58),label.key);
      }
      let positions=locations.get(k(label.key));
      if(!positions) locations.set(k(label.key),positions=[]);
      positions.push(label);
    }
    for(const entry of pages[i]) {
      const id=k(entry.ref);
      expected.add(id);
      const pos=locations.get(id)||[];
      // .sch F0 is a field anchor, not necessarily at the label center.
      if(pos.some(l=>Math.hypot(Math.max(l.x-entry.x*vp.width,entry.x*vp.width-l.x-l.w,0),
                                  Math.max(l.y-entry.y*vp.height,entry.y*vp.height-l.y-l.h,0))<=(synthetic?2:10))) positionMatches++;
      if(synthetic) {
        const x=Math.round(entry.x*vp.width)-9,y=Math.round(entry.y*vp.height)+17;
        for(let d=-3;d<=3;d++) if(signalsAt.get(x+'/'+(y+d))===entry.net) {signals++;break;}
      }
    }
  }
  doc.destroy();
  return {sheets:pages.length,bookmarks,openMs,extract:samples(texts),analyze:samples(analysis),labels:count,refOccurrences:refs,
    designations:score(expected,found),plainTokenControl:score(expected,naive),
    anyCategoryMatches:[...expected].filter(x=>all.has(x)).length,positionMatches,positionTargets:pages.flat().length,
    ...(synthetic?{signalsAtExpectedPosition:signals}:{})};
}
async function main() {
  const {pdf,pages,bom,netlist,commit}=realFixture();
  const real=await run(pdf,pages,false);
  const work=path.join(root,'.tmp-workbench');
  const targets=JSON.parse(fs.readFileSync(path.join(work,'truth-128.json'),'utf8'));
  const sheets=Array.from({length:128},()=>[]);
  for(const [p,ref,net,x,y] of targets) {
    const small=(p-1)%5===2;
    sheets[p-1].push({ref,net,x:x/(small?1224:1684),y:1-y/(small?864:1190)});
  }
  const synthetic=await run(fs.readFileSync(path.join(work,'fixtures','Routing.pdf')),sheets,true);
  const report=JSON.stringify({node:process.version,commit,bom:bom.size,netlist:netlist.size,real,synthetic},null,2)+'\n';
  console.log(report);
  const target=process.argv.find(a=>a.endsWith('.json'));
  if(target) fs.writeFileSync(target,report);
  if(synthetic.designations.f1<.999 || synthetic.signalsAtExpectedPosition!==targets.length || real.designations.f1<.90) process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
