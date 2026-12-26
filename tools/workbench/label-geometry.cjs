#!/usr/bin/env node
// Re-use the checksum-verified OLIMEX fixture. No source drawing, raw text,
// machine paths or user content are included in the published measurements.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {realFixture}=require('./schematic-data.cjs');
const root=path.resolve(__dirname,'../..');
const {pdf,pages,commit}=realFixture();
const field=s=>s.toUpperCase().replace(/(\d)[A-Z]$/,'$1');
function stats(values) {
  assert.ok(values.length && values.every(Number.isFinite));
  const row=values.slice().sort((a,b)=>a-b);
  const at=p=>+row[Math.ceil(p*row.length)-1].toFixed(4);
  return {n:row.length,p50:at(.5),p95:at(.95),max:at(1)};
}
function nearest(entries,x,y) {
  return entries.sort((a,b)=>Math.hypot(a.x-x,a.y-y)-Math.hypot(b.x-x,b.y-y)).shift();
}
// Pick board locations before parsing the PDF, solely from KiCad F0 fields.
function sample() {
  const points=[[.1,.1],[.1,.9],[.5,.5],[.9,.1],[.9,.9]];
  // This KiCad drawing appends a letter to the F0 name for a multipart
  // device. U1A is a component and U1 alone is a separate BGA ball.
  const multipart=new Set(pages.flat().filter(row=>row.unit>1).map(row=>row.ref));
  return pages.flatMap((units,i)=>{
    const counts=new Map();
    for(const v of units) counts.set(v.ref,(counts.get(v.ref)||0)+1);
    const pool=units.filter(v=>counts.get(v.ref)===1 && /^[A-Z]{1,8}\d+$/.test(v.ref));
    assert.ok(pool.length>=points.length);
    return points.map(([x,y])=>{
      const row=nearest(pool,x,y);
      const suffix=multipart.has(row.ref)?String.fromCharCode(64+row.unit):'';
      return {...row,ref:row.ref+suffix,page:i+1};
    });
  });
}
function fixture(dir) {
  const dest=fs.realpathSync(dir);
  const parent=fs.realpathSync(path.join(root,'.tmp-workbench/profiles'));
  if (!dest.startsWith(parent+path.sep) || path.basename(dest)!=='AtlasProject' ||
      !fs.existsSync(path.join(dest,'../.bench-owner')))throw Error('Use an isolated test project');
  fs.writeFileSync(path.join(dest,'Check.pdf'),pdf,{flag:'wx'});
  process.stdout.write(JSON.stringify(sample()));
}
function distance(r,x,y) {
  return Math.hypot(Math.max(r.left-x,x-r.left-r.width,0),Math.max(r.top-y,y-r.top-r.height,0));
}
async function check() {
  global.window=global;
  global.document={baseURI:pathToFileURL(path.join(root,'ui/index.html')).href};
  require('../../ui/js/pdfmupdf.js');
  SF.pdfLabels=require('../../ui/js/pdf-labels.js');
  const doc=await SF.pdfMuPdf.openLocal({data:pdf}).promise;
  const ratios=[],before=[],after=[],sheets=[];
  try {
    assert.equal(doc.numPages,pages.length);
    for(let i=0;i<pages.length;i++) {
      const page=await doc.getPage(i+1);
      const {width,height}=page.getViewport({scale:1});
      const content=await page.getTextContent();
      const {labels}=SF.pdfLabels.detectPage(content.items,{page:i+1,width,height});
      const positions=new Map();
      for(const label of labels) {
        const {key,x,y,w,h}=label;
        const rect={left:x,top:y,width:w,height:h};
        const hit=await page.getLabelTarget({key,indexed:true,rect});
        assert.ok(hit && hit.width>0 && hit.height>0,'Missing text geometry on sheet '+(i+1));
        ratios.push(hit.width*hit.height/(w*h));
        const id=field(key);
        if(!positions.has(id))positions.set(id,[]);
        positions.get(id).push({rect,hit});
      }
      for(const unit of pages[i]) {
        const x=unit.x*width,y=unit.y*height;
        const candidates=positions.get(field(unit.ref))||[];
        before.push(Math.min(...candidates.map(t=>distance(t.rect,x,y))));
        after.push(Math.min(...candidates.map(t=>distance(t.hit,x,y))));
      }
      sheets.push({page:i+1,labels:labels.length,anchors:pages[i].length});
    }
  } finally {doc.destroy();}
  const report={commit,sheets,anchorsWithin10pt:{before:before.filter(d=>d<=10).length,
    after:after.filter(d=>d<=10).length,total:after.length},distancePt:{before:stats(before),after:stats(after)},
    boxAreaRelativeToLineEstimate:stats(ratios)};
  assert.equal(report.anchorsWithin10pt.after,473);
  assert.equal(ratios.length,2437);
  if(process.argv.includes('--write'))fs.writeFileSync(path.join(root,'docs/engineering/bench/label-geometry.json'),
    JSON.stringify(report,null,2)+'\n');
  console.log(report);
}
if(process.argv[2]==='--fixture')fixture(process.argv[3]);
else check().catch(e=>{console.error(e);process.exitCode=1;});
