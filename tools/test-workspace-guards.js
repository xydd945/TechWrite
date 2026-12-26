#!/usr/bin/env node
// Run with node tools/test-workspace-guards.js. In-memory fixtures only.
'use strict';
const fs=require('node:fs'),path=require('node:path'), assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const dom=new JSDOM('<aside id="tree"></aside>',{url:'https://workbench.test',runScripts:'outside-only'});
const w=dom.window;
const delay=()=>new Promise(r=>setImmediate(r));
const gate=()=>{let resolve; const promise=new Promise(r=>resolve=r);return {promise,resolve};};
let root='C:/A', commits=[],toasts=[];
const files=new Map(),api={
  available:true,
  workspaceRoot:async()=>root,
  readTextFile:async f=>files.get(f),
  readOptionalText:async f=>files.get(f)??null,
  createTextFile:async (f,s)=>{assert(!files.has(f));commits.push(f);files.set(f,s);},
  writeTextFile:async (f,s)=>{commits.push(f);files.set(f,s);},
  writeDoc:async (f,s,base)=>{
    if(files.get(f)!==base) throw Error('DW_EDIT_CONFLICT');
    commits.push(f);files.set(f,s);
  }
};
const SF=w.SF={api,toast:t=>toasts.push(t),escapeHtml:s=>s,basename:s=>s.split('/').at(-1),dirname:s=>s.slice(0,s.lastIndexOf('/')),$$:(s,o)=>Array.from(o.querySelectorAll(s))};
for(const module of ['collab','engineering-file','workspace']) {
  w.eval(fs.readFileSync(path.join(__dirname,'../ui/js/'+module+'.js'),'utf8'));
}
const c=SF.collab;
async function annotations() {
  const doc='C:/A/设计.md',meta='C:/A/.digwriter/docs/设计.md.json';
  const file='C:/A/.digwriter/annotations/设计.md.json';
  const a={id:'a',updatedAt:11,note:'one'}, b={id:'b',updatedAt:23,note:'peer'};
  assert.equal((await c.loadAnnotations(doc)).length,0);
  c.saveAnnotations(doc,[a]);
  assert(!files.has(file));
  assert.equal((await c.loadAnnotations(doc))[0].note,'one');
  a.note='two';
  await c.flushAll();
  assert.equal(JSON.parse(files.get(file)).annotations[0].note,'one');
  const first=files.get(file);
  const originalWrite=api.writeDoc, waiting=gate();
  api.writeDoc=async(...args)=>{await waiting.promise;return originalWrite(...args);};
  const writing=c.flushAnnotations(doc,[a]);await delay();
  c.saveAnnotations(doc,[{...a,note:'three'}]);
  const all=c.flushAll();waiting.resolve();
  assert(await writing);assert(await all);
  api.writeDoc=originalWrite;
  const read=()=>JSON.parse(files.get(file));
  assert.equal(read().annotations[0].note,'three');
  assert.equal(commits.filter(x=>x===file).length,3);
  const remote=read();remote.annotations.push(b);remote.updatedAt+=1000;
  files.set(file,JSON.stringify(remote));
  await c.flushAnnotations(doc,[{...a,updatedAt:77,note:'four'}]);
  assert.equal(read().annotations.length,2);
  await c.flushAnnotations(doc,[{...a,updatedAt:78,note:'five'}]);
  assert.equal(read().annotations[1].note,'peer');
  const v=files.get(file);
  files.set(file,'bad JSON');
  assert.equal(await c.flushAnnotations(doc,[a]),false);
  assert.equal(files.get(file),'bad JSON');
  assert.equal(await c.flushAll(),false);
  files.set(file,v);assert(await c.flushAll());
  assert.notEqual(files.get(file),first);
  const slow=gate(),reading=api.readOptionalText;
  api.readOptionalText=async f=>{await slow.promise;return reading(f);};
  const pending=c.ensureDocMeta(doc);
  await delay();root='C:/B';c.resetRoot();slow.resolve();await pending;
  assert(!files.has(meta) && !commits.some(f=>f.startsWith(root)));
  assert.equal(await c.flushAnnotations(doc,[a]),false);
  assert(!commits.some(f=>f.startsWith(root)));
  c.resetRoot();api.readOptionalText=reading;
  const old=gate(),get=api.workspaceRoot;
  api.workspaceRoot=()=>old.promise;
  const firstRoot=c.root();
  await delay();c.resetRoot();api.workspaceRoot=get;
  assert.equal(await c.root(),'C:/B');
  old.resolve('C:/A');await firstRoot;
  assert.equal(await c.root(),'C:/B');
  assert(toasts.length>=2);
  let busy=0,max=0,calls=0;
  const queue=gate();
  api.gitFileAuthor=async()=>{busy++;calls++;max=Math.max(max,busy);await queue.promise;busy--;return null;};
  const targets=Array.from({length:25},(_,i)=>'C:/B/test-'+i+'.md');
  const requests=targets.map(p=>c.ensureDocMeta(p));
  assert.equal(c.ensureDocMeta(targets[5]),requests[5]);
  await delay();await delay();
  assert.equal(max,2);
  c.resetRoot();queue.resolve();await Promise.all(requests);
  assert.equal(calls,2);assert(!commits.some(f=>f.startsWith(root)));
  console.log('PASS annotation queue, immutable edit, revision merge, failure retry and root isolation');
}
async function diagrams() {
  const f='C:/B/lab.cir',raw='raw netlist',old='normalized netlist',changes=[];
  let text=old;
  files.set(f,raw);
  const owner=SF.engineeringFile({name:'Test',path:f,raw,baseline:old,backup:true,
    serialize:()=>text,changed:v=>changes.push(v)});
  assert(await owner.flush());assert.equal(files.get(f),raw);
  assert(!files.has(f+'.bak'));
  const block=gate(),write=api.writeDoc;
  api.writeDoc=async(...args)=>{await block.promise;return write(...args);};
  text='one';owner.edited();const first=owner.flush(false);await delay();
  assert(owner.pending);assert(!owner.dispose());
  text='two';owner.edited();const final=owner.flush();
  block.resolve();
  assert.equal(await first,false);assert(await final);
  assert.equal(files.get(f+'.bak'),raw);
  assert.equal(files.get(f),'two');
  assert.deepEqual(changes,[true,false]);
  api.writeDoc=write;
  text='three';owner.edited();files.set(f,'external');
  assert.equal(await owner.flush(false),false);
  assert.equal(owner.blocked,true);assert.equal(owner.dispose(),false);
  assert.equal(files.get(f),'external');
  w.confirm=()=>false;
  assert.equal(await owner.flush(),false);
  files.set(f,'two');
  assert(await owner.flush());assert.equal(files.get(f),'three');
  assert(owner.dispose());
  text='four';owner.edited();await owner.flush();assert.equal(files.get(f),'three');
  assert.equal(commits.filter(s=>s===f+'.bak').length,1);
  const untouched=SF.engineeringFile({name:'Test',path:f,raw:'three',baseline:'old',backup:true,serialize:()=>text});
  const copy=api.writeTextFile;
  api.writeTextFile=async()=>{throw Error('full');};
  untouched.edited();assert(!await untouched.flush());
  assert.equal(files.get(f),'three');
  api.writeTextFile=copy;
  text='';assert(!await untouched.flush());assert.equal(files.get(f),'three');
  const renamed='C:/B/board.cir';
  text='three';
  const active=SF.engineeringFile({name:'Test',path:f,raw:text,baseline:text,serialize:()=>text});
  assert.equal(active.beginMove(renamed),null);
  const cancel=active.beginMove(f);
  assert(cancel);assert.equal(active.dispose(),false);
  cancel();assert.equal(active.path,f);
  const finish=active.beginMove(f);
  text='new values';active.edited();
  assert.equal(await active.flush(false),false);
  assert.equal(active.beginMove(f),null);
  files.set(renamed,files.get(f));files.delete(f);
  finish(renamed);
  assert.equal(active.path,renamed);
  assert(await active.flush());
  assert(!files.has(f));
  assert.equal(files.get(renamed),'new values');
  assert(active.dispose());
  console.log('PASS shared canvas writer, backup, concurrent edits, disk conflict and failed backup');
}
async function tree() {
  const el=w.document.getElementById('tree');
  w.HTMLElement.prototype.scrollIntoView=function(){};
  const delayed=gate(),later=gate();
  api.listDir=async f=>f==='C:/A'?delayed.promise:later.promise;
  const workspace=SF.createWorkspace({treeEl:el});
  const pending=workspace.setRoot('C:/A');await delay();
  await workspace.setRoot('C:/B',[{name:'rtl',path:'C:/B/rtl',is_dir:true}]);
  delayed.resolve([{name:'old.md',path:'C:/A/old.md',ext:'md'}]);
  await pending;assert.equal(el.querySelectorAll('.tree-row').length,1);
  assert.equal(el.querySelector('.tree-row').title,'C:/B/rtl');
  const late=workspace.reveal('C:/B/rtl/top.sv');
  await workspace.setRoot('C:/C',[{name:'new.md',path:'C:/C/new.md',ext:'md'}]);
  workspace.setActive('C:/C/new.md');
  later.resolve([{name:'top.sv',path:'C:/B/rtl/top.sv',ext:'sv'}]);
  await late;
  assert.equal(el.querySelectorAll('.tree-row').length,1);
  assert.equal(el.querySelector('.tree-row.active').title,'C:/C/new.md');
  console.log('PASS late root and child directory response isolation');
}
(async()=>{await annotations();await diagrams();await tree();})()
 .catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>dom.window.close());
