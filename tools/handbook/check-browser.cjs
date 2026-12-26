#!/usr/bin/env node
'use strict';
// Called by check.ps1, which owns and removes the disposable user directory.
// The only debugger endpoint used here belongs to the newly created Edge.
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const {root,chapters}=require('./sources.cjs');
const {build,writeArtifact,digest,reserve}=require('./build.cjs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,description,timeout=10000) {
  const start=Date.now();
  while(Date.now()-start<timeout) {
    const result=await fn();
    if(result)return result;
    await pause(60);
  }
  throw Error('Timeout waiting for '+description);
}

async function boot(dir) {
  const executable=['ProgramFiles(x86)','ProgramFiles','LOCALAPPDATA'].map(name=>process.env[name])
    .filter(Boolean).map(p=>path.join(p,'Microsoft','Edge','Application','msedge.exe')).find(f=>fs.existsSync(f));
  if(!executable)throw Error('Microsoft Edge not found');
  const profile=path.join(dir,'browser');
  const args=['--headless','--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-component-update','--disable-sync',
    '--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',
    '--user-data-dir='+profile,'about:blank'];
  const proc=spawn(executable,args,{cwd:dir,windowsHide:true,stdio:'ignore',
    env:{...process.env,TMP:dir,TEMP:dir}});
  let error;
  proc.on('error',e=>{error=e;});
  let ws;
  const stop=async()=>{
    ws?.close();
    if(proc.exitCode===null)await Promise.race([pause(1500),new Promise(r=>proc.once('exit',r))]);
    if(proc.exitCode===null)proc.kill();
  };
  try {
    const file=path.join(profile,'DevToolsActivePort');
    const lines=await until(()=>{
      if(error||proc.exitCode!==null)throw error||Error('Browser exited '+proc.exitCode);
      if(!fs.existsSync(file))return;
      const fields=fs.readFileSync(file,'utf8').trim().split(/\r?\n/);
      if(/^\d+$/.test(fields[0])&&/^\/devtools\/browser\/[\w-]+$/.test(fields[1]))return fields;
    },'disposable browser',18000);
    ws=new WebSocket('ws://127.0.0.1:'+lines[0]+lines[1]);
    await new Promise((resolve,reject)=>{
      ws.onopen=resolve;
      ws.onerror=()=>reject(Error('Could not connect to the new test browser'));
    });
    let seq=0,tab;
    const calls=new Map(),fail=[],network=[];
    ws.onmessage=({data})=>{
      const msg=JSON.parse(data);
      const call=calls.get(msg.id);
      if(call) {
        calls.delete(msg.id);
        clearTimeout(call.timer);
        if(msg.error)call.reject(Error(call.method+' '+msg.error.message));
        else call.resolve(msg.result);
      } else if(msg.sessionId===tab) {
        if(msg.method==='Network.requestWillBeSent' && /^https?:/.test(msg.params.request.url))network.push(msg.params.request.url);
        if(msg.method==='Runtime.exceptionThrown')fail.push(msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text);
        if(msg.method==='Log.entryAdded' && msg.params.entry.level==='error')fail.push(msg.params.entry.text.slice(0,230));
      }
    };
    function send(method,params={},sessionId) {
      const id=++seq;
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{calls.delete(id);reject(Error('No response '+method));},20000);
        calls.set(id,{resolve,reject,timer,method});
        ws.send(JSON.stringify({id,method,params,sessionId}));
      });
    }
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    tab=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
    const cmd=(method,args)=>send(method,args,tab);
    const evaluate=async expression=>{
      const r=await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
      if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
      return r.result.value;
    };
    const close=async()=>{
      try {await send('Browser.close');} catch { /* Edge may close its socket with the window. */ }
      await stop();
    };
    return {fail,network,cmd,send,evaluate,close};
  } catch(e) {await stop();throw e;}
}

async function exercise(browser,book,files,output) {
  const {cmd,evaluate,send}=browser;
  const check=async(expression,label)=>{
    if(!await evaluate(expression))throw Error('Failed '+label);
    record.checks++;
  };
  const ready=expression=>until(()=>evaluate(expression),expression);
  const shot=async name=>{
    const {data}=await cmd('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(output,'shot-'+name+'.png'),Buffer.from(data,'base64'));
  };
  const click=async selector=>{
    const {x,y}=await evaluate('(()=>{const n=document.querySelector('+JSON.stringify(selector)+');'+
      "n.scrollIntoView({block:'center'});const b=n.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2};})()");
    await cmd('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
    await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
  };
  const key=async(key,keyCode,modifiers=0)=>{
    const params={key,windowsVirtualKeyCode:keyCode,modifiers};
    await cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',...params});
    await cmd('Input.dispatchKeyEvent',{type:'keyUp',...params});
  };
  const size=(width,height,deviceScaleFactor=1)=>cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false});
  const record={version:(await send('Browser.getVersion')).product,offline:true,checks:0,read:[]};
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:files});
  for(const group of ['Runtime','Page','Log','Network'])await cmd(group+'.enable');
  await cmd('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
  await size(1500,968);
  // Clipboard belongs to the user even in a temporary browser profile.
  await cmd('Page.addScriptToEvaluateOnNewDocument',{source:
    "Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.testCopy=text}}})"});
  await cmd('Page.navigate',{url:pathToFileURL(book).href});
  await ready("document.querySelector('#chapters [aria-current]') && document.querySelector('#home img').naturalWidth");
  await check("document.querySelectorAll('main article:not([hidden])').length===1",'initial page');
  await check("!navigator.onLine",'offline mode');
  await shot('home');
  await click('#home figure button');
  await check("document.getElementById('preview').open",'photo dialog');
  await click('#magnify');
  await check("document.getElementById('preview').classList.contains('original')",'natural photo');
  await key('Escape',27);
  await key('k',75,2);
  await ready("document.activeElement.id==='query'");
  await cmd('Input.insertText',{text:'ADC_CLK'});
  await ready("document.querySelectorAll('#hits a').length>1");
  await key('ArrowDown',40);
  await check("document.getElementById('query').getAttribute('aria-activedescendant')==='result-1'",'search arrows');
  const target=await evaluate("document.getElementById('result-1').dataset.target");
  await shot('find');
  await key('Enter',13);
  await ready('decodeURIComponent(location.hash.slice(1))==='+JSON.stringify(target));
  await check('!document.querySelector("dialog[open]")','search enter');
  await click('#chapters a[href="#pdf"]');
  await ready("!document.getElementById('pdf').hidden");
  await click('#theme');
  await ready("document.documentElement.dataset.theme==='dark'");
  await click('#pdf .movie');
  await ready("document.getElementById('photo').naturalWidth===1080");
  await shot('animation');
  await key('Escape',27);
  await click('#chapters a[href="#hdl"]');
  await ready("!document.getElementById('hdl').hidden");
  await click('#hdl a[data-section]');
  await check("document.getElementById('source').open && document.querySelector('#excerpt mark')?.textContent.includes('复现')",'read example section');
  await key('Escape',27);
  await click('.sample');
  await until(()=>fs.existsSync(path.join(files,'Atlas.zip')),'Atlas download');
  await click('#chapters a[href="#getting-started"]');
  await ready("!document.getElementById('getting-started').hidden");
  await check("navigator.clipboard?.writeText?.toString().includes('window.testCopy')",'isolated clipboard');
  await click('#getting-started button.copy');
  await ready("document.getElementById('notice').textContent.includes('复制')");
  await check("window.testCopy===document.querySelector('#getting-started pre code').textContent",'copy exact code');
  await size(390,844,2);
  await pause(240);
  await click('#toggle-menu');
  await ready("document.getElementById('drawer').open");
  await click('#drawer a[href="#registers"]');
  await ready("!document.getElementById('drawer').open && !document.getElementById('registers').hidden");
  await shot('mobile');
  await size(390,844);
  const visit=async id=>{
    await evaluate('location.hash='+JSON.stringify(id));
    await ready('!document.getElementById('+JSON.stringify(id)+').hidden');
    return evaluate("(async()=>{const el=document.querySelector('article:not([hidden])');"+
      "const images=Array.from(el.querySelectorAll('img'));await Promise.all(images.map(i=>i.decode()));"+
      "return {page:el.id,images:images.length,overflow:document.documentElement.scrollWidth>innerWidth+1}})()");
  };
  for(const width of [390,1440]) {
    await size(width,width===390?844:960);
    for(const {id} of chapters) {
      const sample=await visit(id);
      assert.equal(sample.page,id);
      assert.ok(!sample.overflow,'horizontal overflow on '+id+' at '+width);
      record.read.push({width,...sample});
      if(width===1440 && ['hdl','index','validation'].includes(id))await shot('dark-'+id);
    }
  }
  await visit('development');
  await cmd('Emulation.setEmulatedMedia',{media:'print'});
  await check("getComputedStyle(document.getElementById('bar')).display==='none'",'print single chapter');
  assert.deepEqual(browser.fail,[]);
  assert.deepEqual(browser.network,[]);
  return record;
}

async function main() {
  reserve(root,22);
  const [id,label,mode]=process.argv.slice(2);
  assert.match(id,/^guide-[a-f\d]{32}$/);
  assert.match(label,/^[a-zA-Z0-9_-]+$/);
  assert.ok(['--dist','--fixture','--cards'].includes(mode));
  const temp=path.join(root,'.tmp-workbench','profiles',id);
  assert.equal(fs.realpathSync(temp).toLowerCase(),temp.toLowerCase());
  assert.equal(fs.readFileSync(path.join(temp,'.bench-owner'),'utf8'),'DigWriter WebView2 fixture v1 '+id);
  const output=path.join(root,'.tmp-workbench','results',label);
  const files=path.join(temp,'download');
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.mkdirSync(output);
  fs.mkdirSync(files);
  if(mode==='--cards') {
    const capture=require('../workbench/media/installer.cjs');
    const browser=await boot(temp);
    try {return await capture(browser,output,temp);}
    finally {await browser.close();}
  }
  const {book,atlas}=await build();
  const name='DigWriter-Guide.html';
  const dir=mode==='--dist'?path.join(root,'dist'):temp;
  if(mode==='--fixture')writeArtifact(dir,name,book);
  const file=path.join(dir,name);
  assert.equal(digest(fs.readFileSync(file)),digest(book),'guide differs from sources');
  const browser=await boot(temp);
  try {
    const report=await exercise(browser,file,files,output);
    assert.equal(digest(fs.readFileSync(path.join(files,'Atlas.zip'))),digest(atlas),'project download differs');
    report.externalRequests=browser.network.length;
    report.errors=browser.fail.length;
    fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
    console.log(report.version,report.read.length,'page checks, no network access, example verified');
  } catch(e) {
    console.error(browser.fail.slice(0,3),browser.network.length,'external requests');
    throw e;
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
