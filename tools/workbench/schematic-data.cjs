#!/usr/bin/env node
// Optional real-world check. Nothing from the fixture is shipped with the app.
// © OLIMEX Ltd. CC BY-SA 3.0 US. https://github.com/OLIMEX/OLINUXINO#licensing
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const lab=path.resolve(__dirname,'../../.tmp-workbench/lab');
const commit='85eee9c17ee13af65617d73bdd94de7ec49cfb42';
const folder='HARDWARE/A64-OLinuXino/1. Latest hardware revision/A64-OLinuXino hardware revision H/';
const files={
  "A64-OlinuXino_Rev_H.net":"7c901567139d0fe2124cf0168363219c244efe0280af3f179d17565b43bccb68",
  "A64-OlinuXino_Rev_H.pdf":"09b36f6784870e599a4f0626d385bdbb0bac1e16a6d7b7866e51665fb704480b",
  "A64-OlinuXino_Rev_H.sch":"bd5e0948a0c4e40427e767e97b1d6ca60e498dca1c77fbf2012177b51dca2ff8",
  "A64-OlinuXino_Rev_H_1G_BOM.csv":"eabe52e625773f325d020b486b00b9b11730cbdcba9d87bbdd84a9e0973d315f",
  "NAND Flash , eMMC, T-Card and Audio.sch":"3801f15d832b32875c729d168c8b7aec8a6af7901b3044fa2dca46faaa9b621e",
  "Power Supply, Extensions and MiPi-DSI .sch":"e28cf6a0a01ad5c246fab4e40a33938fe72b8db438d0f4b371cc5c6ae2b13c12",
  "USB&HDMI,WiFi&BT,Ethernet,LCD.sch":"10ade1a0fb95b2901ab2c5a61e46d4eb1606c4c679da7542a96e4ddcd8e9c0ce"
};
function loadFile(name) {
  const source=path.join(lab,name);
  if (!fs.existsSync(source) && process.argv.includes('--download')) {
    fs.mkdirSync(lab,{recursive:true});
    const url='https://raw.githubusercontent.com/OLIMEX/OLINUXINO/'+commit+'/'+(folder+name).split('/').map(encodeURIComponent).join('/');
    execFileSync(process.platform==='win32'?'curl.exe':'curl',['-fsSL','--retry','2','--max-time','90',url,'-o',source],{windowsHide:true});
  }
  const data=fs.readFileSync(source);
  if(createHash('sha256').update(data).digest('hex')!==files[name]) throw Error('Unexpected fixture revision '+name);
  return data;
}
function realFixture() {
  const pages=[],bom=new Set(),netlist=new Set();
  let pdf;
  for(const name of Object.keys(files)) {
    const data=loadFile(name);
    if(name.endsWith('.pdf')) {pdf=data;continue;}
    const source=data.toString();
    if(name.endsWith('.sch')) {
      const page=Number(source.match(/^Sheet (\d+)/m)[1]);
      const [,w,h]=source.match(/\$Descr \w+ (\d+) (\d+)/);
      pages[page-1]=[];
      for(const [block] of source.matchAll(/^\$Comp\r?\n[\s\S]*?^\$EndComp/gm)) {
        const field=block.match(/^F 0 "([^"#]\S*?)" ([VH]) (\d+) (\d+) (\d+)\s+0000/m);
        if(!field) continue;
        const [,ref,dir,fx,fy]=field;
        const [,cx,cy]=block.match(/^P (\d+) (\d+)/m).map(Number);
        // KiCad legacy field coordinates are relative to the component pivot.
        // Apply the symbol orientation/reflection before scaling to the sheet.
        const [,a,b,c,d]=block.match(/^\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s*\r?\n\$EndComp/m).map(Number);
        const x=(cx+a*(fx-cx)+b*(fy-cy))/w;
        const y=(cy+c*(fx-cx)+d*(fy-cy))/h;
        const unit=Number(block.match(/^U (\d+) /m)?.[1]||1);
        pages[page-1].push({ref:ref.toUpperCase(),unit,dir,x,y});
      }
    } else if (name.endsWith('.csv')) {
      for(const [,items] of source.matchAll(/^\d+;"([^"]+)"/gm)) for(const ref of items.split(',')) bom.add(ref.trim().toUpperCase());
    } else {
      for(const [,ref] of source.matchAll(/\(comp \(ref "?([^")]+)"?\)/g)) netlist.add(ref.toUpperCase());
    }
  }
  return {pdf,pages,bom,netlist,commit};
}
module.exports={lab,realFixture};
if(require.main===module) {
  const {pages,bom,netlist}=realFixture();
  const refs=new Set(pages.flat().map(row=>row.ref));
  console.log({pages:pages.length,units:pages.flat().length,unique:refs.size,bom:bom.size,netlist:netlist.size,
    missingNetlist:[...netlist].filter(ref=>!refs.has(ref)).length,missingBOM:[...bom].filter(ref=>!refs.has(ref)).length});
}
