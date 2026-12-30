#!/usr/bin/env node
'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const store=require('../ui/js/session-store.js');
const root='C:\\Projects\\A';
const file=n=>root+'\\RTL\\file-'+n+'.sv';
const extra={token:'FAKE_CREDENTIAL',md:'PRIVATE CONTENT',label:'not in history',title:'not in history'};
const tab=i=>({...extra,path:file(i),kind:'code',codeSelection:[i,i+5],codeScroll:i});
assert.equal(store.relative(root,file(100)),'RTL/file-100.sv');
assert.equal(store.relative(root,'\\\\?\\C:\\projects\\a\\RTL\\top.sv'),'RTL/top.sv');
assert.equal(store.relative('\\\\?\\UNC\\Share\\Example','\\\\share\\Example\\top.sv'),'top.sv');
assert.equal(store.relative('/root/Project','/root/project/document.md'),'');
assert.equal(store.resolve(root,'a/汉字.md'),root+'\\a\\汉字.md');
for (const value of ['../x','a/../x','./b','/outside','A:/abc','a:stream','a.xml\0x','a\\b','a/.git/foo','b/.digwriter/file','x//y','a/.. /x','https://test/','remote://session/.key']) {
  assert.equal(store.resolve(root,value),'',value);
}
for (const invalid of [{temp:true},{remote:{path:'a'}},{kind:'binary'},{blobUrl:'x'},{path:'C:/Projects/AB/rtl/a.sv'},{path:'C:/Projects/A/.git/data'}])
  assert.equal(store.capture(root,{...tab(1),...invalid}),null);
const tabs=Array.from({length:10000},(_,i)=>store.capture(root,tab(i)));
const value=store.record({root,tabs:[...tabs,tabs[4],{file:'../escape.htm'}],active:'RTL/file-589.sv',closed:tabs,recent:tabs});
assert.equal(value.tabs.length,10000);
assert.equal(store.decode(root,value).tabs.length,10000);
assert.equal(value.active,'RTL/file-589.sv');
assert.equal(value.recent.length,40);
assert(!JSON.stringify(value).includes('PRIVATE'));
assert(!JSON.stringify(value).includes('not in history'));
assert.equal(store.decode(root+'X',value),null);
assert.equal(store.decode(root,{...value,version:22}),null);
assert.equal(store.decode(root,{...value,tabs:[{file:'../outside'}]}),null);
assert.deepEqual(value.tabs[589],{file:'RTL/file-589.sv',codeSelection:[589,594],codeScroll:589});
const report=store.capture(root,{kind:'html',path:root+'\\open.HTML',htmlState:{
  file:'sub/index.htm',zoom:1.5,top:75,left:2,interactive:true,history:[extra],query:'PRIVATE'
}});
assert.deepEqual(report,{file:'open.HTML',htmlState:{file:'sub/index.htm',zoom:1.5,top:75,left:2}});
assert.deepEqual(store.capture(root,{kind:'html',path:root+'\\read.htm',htmlState:{file:'../forbidden.htm'}}),{file:'read.htm'});
assert.equal(store.capture(root,{kind:'html',path:root+'\\open.htm',remote:{}}),null);
const pdf=store.capture(root,{...extra,kind:'pdf',path:root+'\\Design.pdf',pdfState:{
  page:7,top:50,left:-10,scale:1.8,ratio:0.2,history:[extra],fitMode:true
}});
assert.deepEqual(pdf.pdfState,{page:7,top:50,scale:1.8,fitMode:true,ratio:.2});
console.log('PASS 10000 local tab records, root safety, exclusion, schema and metadata allowlist');

async function dialogTest() {
  const dom=new JSDOM('<body><div class="xterm"><input></div></body>',{url:'https://workbench.test',runScripts:'outside-only'});
  const w=dom.window,d=w.document;
  let current='',mounted=0,live=[],activation,archived,num=0;
  const SF=w.SF={
    basename:s=>s.split(/[\\/]/).at(-1),extname:s=>s.split('.').at(-1),
    sessionStore:{...store,read:async()=>archived,save:async data=>{archived=store.record(data);},
      list:async()=>[{root,tabs:2}],forget:async()=>{archived=null;}},
    toast:()=>{}
  };
  const code=name=>fs.readFileSync(path.join(__dirname,'../ui/js/'+name+'.js'),'utf8');
  w.eval(code('sessions'));w.eval(code('session-dialog'));w.eval(code('tab-strip'));
  const strip=d.createElement('div');
  d.body.appendChild(strip);
  w.requestAnimationFrame=()=>0;
  let command='';
  const render=SF.tabStrip(strip,{path:s=>s,icon:()=> 'SV',activate:s=>command='open:'+s,close:s=>command='close:'+s});
  const all=Array.from({length:10000},(_,i)=>tab(i));
  render(all,all.at(-1).path);
  assert(strip.children.length<25);
  assert.equal(strip.querySelector('.tab.active').dataset.path,file(9999));
  const first=strip.firstChild;
  render(all,file(1));assert.equal(strip.firstChild,first);
  first.dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
  assert.equal(command,'open:'+file(0));
  first.querySelector('.tab-close').dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
  assert.equal(command,'close:'+file(0));
  first.dispatchEvent(new w.KeyboardEvent('keydown',{key:'End',bubbles:true}));
  assert.equal(command,'open:'+file(9999));
  render(all.slice(0,11),file(5));
  assert.equal(strip.querySelectorAll('.tab').length,11);
  assert(!strip.classList.contains('many-tabs'));
  render([],'');assert(!strip.firstChild);
  console.log('PASS virtual tab strip, stable buttons, roving focus, action delegation and cleanup');
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  const host={root:()=>root,current:()=>current,tabs:()=>live,progress:()=>num,changing:()=>false,
    capture(){},activate:file=>{activation=file;},open:file=>{activation=file;},
    mount:async(r,items,selected)=>{mounted++;assert.equal(r,root);assert.equal(items.length,2);assert.equal(selected,'RTL/file-1.sv');}};
  function fire(el,key,shiftKey=false) {
    const e=new w.KeyboardEvent('keydown',{ctrlKey:true,key,shiftKey,cancelable:true,bubbles:true});
    el.dispatchEvent(e);return e.defaultPrevented;
  }
  const sessions=SF.createSessions(host);
  try {
    await sessions.restore(root);
    live=[tab(0),tab(1)];current=file(1);
    sessions.opened(live[0]);sessions.opened(live[1]);sessions.closing(live[0]);
    await sessions.flush();
    assert.equal(archived.tabs.length,2);
    assert.equal(archived.active,'RTL/file-1.sv');
    live=[];await sessions.restore(root);assert.equal(mounted,1);
    live=[tab(1),tab(2)];
    assert(fire(d.body,'Tab'));assert.equal(activation,file(2));
    assert(fire(d.body,'T',true));assert.equal(activation,file(0));
    assert(!fire(d.querySelector('.xterm input'),'p'));
    d.body.insertAdjacentHTML('beforeend','<div class="reg-modal"></div><div><div class="reg-modal calc-modal"></div></div>');
    assert(!fire(d.body,'p'));
    assert(!fire(d.body,'T',true));
    d.querySelector('body > .reg-modal').classList.add('hidden');
    live=Array.from({length:3000},(_,i)=>tab(i));
    assert(fire(d.body,'p'));
    const input=d.querySelector('.pq-find input');
    assert(input && d.activeElement===input);
    assert(d.querySelectorAll('.pq-row').length<20);
    assert(fire(input,'End'));assert.equal(input.getAttribute('aria-activedescendant'),'pq-row-2999');
    assert(fire(input,'Home'));assert.equal(input.getAttribute('aria-activedescendant'),'pq-row-0');
    input.value='file-2999 RTL';input.dispatchEvent(new w.Event('input'));
    assert.equal(d.querySelectorAll('.pq-row').length,1);
    input.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter'}));assert.equal(activation,file(2999));
    const orderKey='dw.lab.tab-order.v1.["Atlas","content"]';
    w.localStorage.setItem(orderKey,'{}');
    w.localStorage.setItem('sf-desk-syntax-theme','iris');
    await sessions.clear();
    assert.equal(w.localStorage.getItem(orderKey),null);
    assert.equal(w.localStorage.getItem('sf-desk-syntax-theme'),'iris');
    sessions.closing(live[42]);sessions.schedule();await sessions.flush();
    assert.equal(archived,null,'exit after clearing must not immediately recreate history');
    assert.equal(sessions.current().closed.length,0);
    sessions.opened(live[7]);await sessions.flush();
    assert.equal(archived.recent[0].file,'RTL/file-7.sv');
    assert.equal(w.localStorage.getItem('sf-desk-workspace'),root);
    await sessions.setEnabled(false);
    assert.equal(archived,null);
    assert.equal(w.localStorage.getItem('sf-desk-last'),null);
    assert.equal(w.localStorage.getItem('sf-desk-workspace'),null);
    sessions.opened(live[0]);await sessions.flush();assert.equal(archived,null);
    await sessions.setEnabled(true);
    await sessions.flush();
    assert.equal(archived.tabs.length,3000);
    live=[];
    const pending=sessions.restore(root);num++;await pending;
    assert.equal(mounted,1);
    console.log('PASS lazy restore, active input precedence, opt-out, shortcuts and virtual switcher');
  } finally {dom.window.close();}
}
dialogTest().catch(err=>{console.error(err);process.exitCode=1;});
