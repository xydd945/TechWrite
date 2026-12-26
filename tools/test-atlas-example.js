#!/usr/bin/env node
// Keep the worked example in sync across the address model, RTL and real PDF.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const folder=path.join(__dirname,'../docs/example/Atlas');
const read=name=>fs.readFileSync(path.join(folder,name),'utf8');
const schematic=require('./workbench/atlas-schematic.cjs');
const {detectPage}=require('../ui/js/pdf-labels.js');
const {build}=require('../ui/js/register-space-model.js');
global.window=global;
global.document={baseURI:pathToFileURL(path.resolve(__dirname,'../ui/index.html')).href};
require('../ui/js/regmap.js');
require('../ui/js/pdfmupdf.js');
for(const file of fs.readdirSync(folder).filter(f=>f.endsWith('.md'))) {
  for(const m of read(file).matchAll(/\]\(([^)]+)\)/g)) {
    assert(fs.statSync(path.join(folder,m[1])).isFile(),file+' missing target '+m[1]);
  }
}
const groups=SF.regmap.load(read('Registers.md'));
const space=build([{path:'Registers.md',groups}]);
assert.equal(space.summary.peripherals,2);
assert.equal(space.summary.blocks,3);
assert.equal(space.summary.used,36n);
assert.equal(space.summary.counts.gap,3);
for (const k of ['window','misaligned','overlap','overflow','unknown']) assert.equal(space.summary.counts[k],0,k);
const offsets=new Map();
for (const m of read('rtl/atlas_csr.sv').matchAll(/localparam logic \[12:0\]\s+(\w+)\s*=\s*13'h([0-9A-F]+)/g))
  offsets.set(m[1],BigInt('0x'+m[2]));
assert.equal(offsets.size,9);
assert.equal(space.registers.length,offsets.size);
for (const r of space.registers) {
  assert.equal(r.lo-0x40000000n,offsets.get(r.name),r.name);
  assert.equal(r.hi-r.lo,3n);
}
assert.equal(SF.regmap.enumValues(groups[0].tables[0].registers[0].fields.find(f=>f.name==='SOURCE')).length,4);
console.log('PASS Atlas links, 9 register locations, byte offsets and enumerations');
async function pdf() {
  const bytes=fs.readFileSync(path.join(folder,'Board.pdf'));
  assert.deepEqual(bytes,schematic.build(),'Rebuild Board.pdf from atlas-schematic.cjs');
  const doc=await SF.pdfMuPdf.openLocal({data:bytes}).promise;
  const clock=[],clockMentions=[];
  try {
    assert.equal(doc.numPages,4);
    for (let p=1;p<=4;p++) {
      const page=await doc.getPage(p);
      const {width,height}=page.getViewport({scale:1});
      const {items}=await page.getTextContent();
      const {labels}=detectPage(items,{page:p,width,height});
      clockMentions.push(...labels.filter(l=>l.key==='ADC_CLK').map(l=>[p,l.kind]));
      const [,,a,b,nets]=schematic.sheets[p-1];
      for (const key of [a[0],b[0]]) assert(labels.some(t=>t.kind==='ref'&&t.key===key),key);
      for (const [index,[key]] of nets.entries()) {
        const signal=labels.find(t=>t.kind==='net' && t.key===key && Math.abs(t.y+t.h/2-(291+66*index))<10);
        assert(signal,'missing '+key+' on sheet '+p);
        assert(Math.abs(signal.x+signal.w/2-560)<4);
        if(key==='ADC_CLK') clock.push(p);
      }
    }
    assert.deepEqual(clock,[1,2,4]);
    assert.deepEqual(clockMentions,[[1,'net'],[1,'note'],[2,'net'],[2,'note'],[4,'net']]);
  } finally { doc.destroy(); }
  console.log('PASS Atlas MuPDF cross-sheet signals, device references and label coordinates');
}
pdf().catch(e=>{console.error(e);process.exitCode=1;});
