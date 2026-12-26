#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const dom=new JSDOM('<body><div class="side-panel"><div id="tree"></div></div></body>',{
  url:'https://workbench.test',runScripts:'outside-only',pretendToBeVisual:true
});
const w=dom.window,d=w.document,tree=d.getElementById('tree'),host=tree.parentElement;
const opened=[],toasts=[],calls=[];
let reader;
const SF=w.SF={
  toast:txt=>toasts.push(txt),api:{listDir:file=>{calls.push(file);return reader(file);}},
  basename:s=>s.split(/[\\/]/).at(-1),dirname:file=>file.slice(0,file.lastIndexOf('/')),
  extname:s=>s.split('.').at(-1).toLowerCase()
};
const dir=path=>({name:SF.basename(path),is_dir:true,path});
const file=path=>({name:SF.basename(path),is_dir:false,path,ext:SF.extname(path)});
const pause=()=>new Promise(r=>setTimeout(r,1));
const frame=()=>new Promise(r=>w.requestAnimationFrame(r));
const defer=()=>{let done;return {result:new Promise(r=>done=r),done};};
const key=key=>tree.dispatchEvent(new w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
const selected=()=>tree.querySelector('.tree-row.active');
const focused=()=>d.getElementById(tree.getAttribute('aria-activedescendant'));
const rows=()=>Array.from(tree.querySelectorAll('.tree-row'));
Object.defineProperty(host,'clientHeight',{value:280});
w.eval(fs.readFileSync(path.join(__dirname,'../ui/js/workspace.js'),'utf8'));
const ws=SF.createWorkspace({treeEl:tree,onOpen:s=>opened.push(s)});
async function many() {
  const root='C:/Board',folder=root+'/Cells';
  const files=Array.from({length:10000},(_,i)=>file(folder+'/file-'+i+'.sv'));
  reader=async path=>{assert.equal(path,folder);return files;};
  await ws.setRoot(root,[dir(folder),file(root+'/last.md')]);
  assert.equal(tree.getAttribute('role'),'tree');
  key('Home');assert.equal(focused().dataset.path,folder);
  ws.setActive(folder);
  assert.equal(ws.getActiveDir(),folder,'directory selection is not its parent');
  key('ArrowRight');await pause();
  assert(rows().length<40);
  const first=focused();
  assert.equal(first.getAttribute('aria-expanded'),'true');
  assert.equal(first.getAttribute('aria-busy'),'false');
  assert(first.querySelector('.tree-caret').classList.contains('open'));
  key('ArrowRight');
  assert.equal(focused().dataset.path,files[0].path);
  assert.equal(focused().getAttribute('aria-level'),'2');
  assert.equal(focused().getAttribute('aria-setsize'),'10000');
  key('End');key('ArrowUp');
  assert.equal(focused().dataset.path,files.at(-1).path);
  assert.equal(focused().getAttribute('aria-posinset'),'10000');
  assert(host.scrollTop>270000);
  key('Enter');assert.deepEqual(opened,[files.at(-1).path]);
  ws.setActive('c:\\board\\cells\\file-9999.SV');
  assert.equal(selected(),focused());
  assert.equal(ws.getActiveDir(),folder);
  key('PageUp');assert.equal(focused().dataset.path,files[9990].path);
  key('PageDown');key('ArrowLeft');assert.equal(focused().dataset.path,folder);
  key('ArrowLeft');assert.equal(rows().length,2);
  assert.equal(selected(),null);
  await ws.reveal(files[9777].path);
  assert.equal(selected().dataset.path,files[9777].path);
  assert.equal(calls.length,1);
  host.scrollTop=42;host.dispatchEvent(new w.Event('scroll'));await frame();
  assert.equal(selected(),null);
  const reused=rows()[3];
  host.scrollTop=80;host.dispatchEvent(new w.Event('scroll'));await frame();
  assert(rows().includes(reused),'same visible rows retained');
  reused.querySelector('.tree-name').click();
  assert.equal(opened.at(-1),files[2].path);
  await ws.refresh([dir(folder),file(root+'/last.md')]);
  assert.equal(calls.length,2);
  assert.equal(selected(),null,'refresh should retain the scrolled viewport');
  assert.equal(host.scrollTop,80);
  await ws.reveal(files[9777].path);
  assert.equal(selected().dataset.path,files[9777].path);
  ws.setActive('D:/Different/project.md');
  assert.equal(ws.getActiveDir(),root);
  assert.equal(selected(),null);
  console.log('PASS virtual 10000 rows, scroll, paths, nested selection, refresh and keyboard movement');
}
async function more() {
  const root='C:/Lab',folder=root+'/RTL';
  const wait=defer();
  reader=async file=>{assert.equal(file,folder);return wait.result;};
  const mixed=[dir(folder),file(root+'/Flag.md'),file(root+'/flag.md'),file(root+'/<img>.unk')];
  await ws.setRoot(root,mixed);
  assert.equal(rows().length,4);
  assert(!tree.querySelector('img'));
  const start=calls.length;
  const a=ws.reveal(folder+'/a.sv');
  const b=ws.reveal(folder+'/b.sv');
  assert.equal(calls.length,start+1);
  assert.equal(rows()[0].getAttribute('aria-busy'),'true');
  wait.done([file(folder+'/a.sv'),file(folder+'/b.sv')]);
  await Promise.all([a,b]);assert.equal(selected().dataset.path,folder+'/b.sv');
  for (const f of mixed.slice(1,3)) {
    ws.setActive(f.path);assert.equal(selected().dataset.path,f.path);
  }
  rows().at(-1).click();assert.equal(toasts.at(-1),'暂不支持该文件类型');
  reader=async()=>{throw Error('offline');};
  await ws.refresh(mixed);
  assert.equal(toasts.at(-1),'offline');
  assert.equal(rows().length,4);
  assert.equal(rows()[0].getAttribute('aria-expanded'),'false');
  const nested=root+'/RTL/ip';
  reader=async name=>name===folder?[dir(nested)]:[file(nested+'/top.sv')];
  await ws.reveal(nested+'/top.sv');assert.equal(selected().getAttribute('aria-level'),'3');
  await ws.refresh(mixed);assert.equal(selected().dataset.path,nested+'/top.sv');
  ws.setUnavailable('Offline <img>');assert(!tree.querySelector('img'));
  assert.equal(tree.textContent,'Offline <img>');assert(!rows().length);
  ws.clear();assert.equal(tree.textContent,'');
  console.log('PASS shared in-flight reads, latest reveal, case-sensitive entries, error recovery and safe names');
}
many().then(more).catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>w.close());
