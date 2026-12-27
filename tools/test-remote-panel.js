#!/usr/bin/env node
// Isolated action-level tests. Destinations are inert examples, the UI scripts
// are identical to those loaded by the desktop app.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const read=f=>fs.readFileSync(path.join(__dirname,'../ui',f),'utf8');
const {window:w}=new JSDOM(read('index.html'),{runScripts:'outside-only',url:'https://example.invalid/'});
const d=w.document,$=id=>d.getElementById(id);
const tick=(ms=0)=>new Promise(resolve=>setTimeout(resolve,ms));
const gate=()=>{
  let release;
  const promise=new Promise(resolve=>{release=resolve;});
  return {promise,release};
};
const wait=async fn=>{
  for(let n=0;n<80;n++){if(fn())return;await tick(3);}
  throw Error('Timed out waiting for '+fn.toString());
};
const click=id=>$(id).click();
const edit=(id,value)=>{
  $(id).value=value;
  $(id).dispatchEvent(new w.Event('input',{bubbles:true}));
};
const key=(id,key,flags={})=>$(id).dispatchEvent(new w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...flags}));
const paste=text=>{
  const ev=new w.Event('paste',{bubbles:true,cancelable:true});
  Object.defineProperty(ev,'clipboardData',{value:{getData:()=>text}});
  return $('remote-host').dispatchEvent(ev);
};
const log=[],reads=[],closed=[],saved=[],sessions=[],forwards=[];
const profile=(id)=>({id,name:id+' lab',host:id+'.example.invalid',user:'atlas',auth:'password',port:22,openShell:false});
let profiles=[profile('one'),profile('two')],status,serial=0;
const listing=async(id,dir)=>{
  reads.push({id,dir});
  if(dir==='/denied')throw Error('access denied');
  if(dir==='/large')return Array.from({length:20000},(_,i)=>({name:'p'+i+'.sv',size:i+1}));
  return [{name:'rtl',isDir:true},{name:'ad.sv',size:120},{name:'adc.sv',size:860},
    {name:'Makefile',size:500},{name:'"><img src=x>.md',size:3}];
};
const api={
  sshProfileList:async()=>profiles,
  sshProfileSave:async p=>{const item={...p,id:p.id||'saved'};saved.push(item);profiles=profiles.filter(h=>h.id!==item.id).concat(item);return item;},
  sshProfileDelete:async id=>{profiles=profiles.filter(h=>h.id!==id);},
  sshCredentialStatus:async()=>({ready:true}),
  remoteConnect:async req=>{
    const sessionId=req.profileId+'-'+(++serial);
    sessions.push(sessionId);
    return {sessionId,home:'/home/'+req.profileId,platform:'Linux',arch:'x86_64',serverVersion:'1.26.2'};
  },
  remoteForwardList:async id=>forwards.filter(f=>f.sessionId===id),
  remoteForwardAdd:async(sessionId,localPort,remoteHost,remotePort)=>{
    const result={sessionId,ruleId:String(forwards.length),localPort,remotePort,remoteHost};
    forwards.push(result);return result;
  },
  remoteDisconnect:async id=>closed.push(id),remoteFsList:listing
};
w.__TAURI__={event:{listen:(name,cb)=>{if(name==='remote-status')status=cb;}}};
w.requestAnimationFrame=fn=>w.setTimeout(fn,0);
w.cancelAnimationFrame=id=>w.clearTimeout(id);
w.SF={api,toast:text=>log.push(text),appActions:{closeRemoteSession:async()=>true},
  escapeHtml:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')};
for(const file of ['glyph','remote-files','remote'])w.eval(read('js/'+file+'.js'));
d.dispatchEvent(new w.Event('DOMContentLoaded'));
const remote=w.SF.remote;
const rows=()=>[...d.querySelectorAll('.remote-row')];
const go=async path=>{
  click('remote-edit-path');edit('remote-cwd',path);key('remote-cwd','Enter');
  await wait(()=>$('remote-tree').getAttribute('aria-busy')==='false');
};
let passed=0;
async function test(name,run){await run();passed++;console.log('ok',name);}
(async()=>{
  await wait(()=>$('remote-list').children.length===2);
  await test('Search hosts without connecting and parse a plain SSH destination',async()=>{
    edit('remote-search','two.example');
    assert.equal($('remote-list').children.length,1);
    assert.equal($('remote-list').firstElementChild.dataset.id,'two');
    edit('remote-search','');
    click('remote-new');
    assert.equal(d.activeElement.id,'remote-host');
    assert.equal(paste('ssh -p 7722 atlas@lab.example.invalid'),false);
    assert.equal($('remote-host').value,'lab.example.invalid');
    assert.equal($('remote-user').value,'atlas');
    assert.equal($('remote-port').value,'7722');
    assert.equal(paste('ssh://sam:secret@bad.example.invalid'),false);
    assert.equal(paste('ssh sam@bad.example.invalid whoami'),false);
    assert.equal($('remote-host').value,'lab.example.invalid');
    paste('asic@[2001:db8::8]:2022');
    assert.equal($('remote-host').value,'2001:db8::8');
    assert.equal($('remote-user').value,'asic');
    assert.equal($('remote-port').value,'2022');
    paste('ssh dev@build.example.invalid -p 4022');
    assert.equal($('remote-port').value,'4022');
    assert.equal(sessions.length,0);
  });
  await test('Validation and save-only never authenticate or persist secrets',async()=>{
    for(const port of ['0','2.5','65536','']){
      edit('remote-port',port);click('remote-save-only');
      assert.equal($('remote-port').getAttribute('aria-invalid'),'true');
      assert.equal(saved.length,0);
    }
    edit('remote-port','22');
    assert.equal($('remote-use-x11').checked,true,'new profiles request X11 by default');
    click('remote-sftp-only');
    assert.ok(!$('remote-use-x11').disabled&&$('remote-use-x11').checked);
    edit('remote-password','not-storable');
    click('remote-save-only');click('remote-save-only');
    await wait(()=>$('remote-dialog').classList.contains('hidden'));
    assert.equal(sessions.length,0);
    assert.equal(saved.length,1);
    assert.equal(saved[0].sftpOnly,true);
    assert.equal(saved[0].x11,true);
    assert.equal($('remote-password').value,'');
    assert.ok(!('password' in saved[0])&&!JSON.stringify(saved).includes('not-storable'));
  });
  await test('Cancelling a pending save cannot connect or clear a newer form',async()=>{
    const old=api.sshProfileSave,block=gate();
    api.sshProfileSave=p=>block.promise.then(()=>old(p));
    click('remote-new');
    paste('ssh test@cancel.example.invalid');
    edit('remote-password','discard-me');click('remote-connect');
    assert.equal($('remote-connect').disabled,true);
    key('remote-host','Escape');
    click('remote-new');edit('remote-host','new.example.invalid');block.release();
    await wait(()=>saved.length===2);await tick();
    assert.equal($('remote-host').value,'new.example.invalid');
    assert.ok(!$('remote-dialog').classList.contains('hidden'));
    assert.equal($('remote-password').value,'');
    assert.equal(sessions.length,0);
    click('remote-cancel');api.sshProfileSave=old;
  });
  const first=await remote.connectProfile(profiles[0]),one=first.sessionId;
  await test('Directory history, path editing, filter and retry keep the right location',async()=>{
    assert.equal(rows().length,5);
    assert.ok(!$('remote-tree').querySelector('img'));
    key('remote-tree','l',{ctrlKey:true});assert.equal(d.activeElement.id,'remote-cwd');
    edit('remote-cwd','/not-committed');key('remote-cwd','Escape');
    assert.equal($('remote-cwd').value,'/home/one');
    edit('remote-filter','ad');assert.equal(rows().length,2);
    await go('/work');assert.equal($('remote-filter').value,'');
    assert.equal(rows()[0].dataset.path,'/work/rtl');
    await go('/denied');
    assert.ok(!$('remote-file-error').hidden);
    assert.equal(rows()[0].dataset.path,'/work/rtl');
    const before=reads.length;click('remote-retry-dir');await tick();
    assert.equal(reads[before].dir,'/denied');
    key('remote-tree','ArrowLeft',{altKey:true});await tick();
    assert.equal($('remote-filter').value,'ad');
    assert.equal(rows().length,2);
    click('remote-next');await tick();assert.equal($('remote-cwd').value,'/work');
    $('remote-sort').value='size';$('remote-sort').dispatchEvent(new w.Event('change'));
    assert.deepEqual(rows().slice(0,3).map(n=>n.dataset.name),['rtl','adc.sv','Makefile']);
    click('remote-home-dir');await tick();
    assert.equal($('remote-cwd').value,'/home/one');
    assert.ok($('remote-next').disabled);
  });
  let two;
  await test('Switching hosts reuses rendered rows and retains path drafts',async()=>{
    edit('remote-filter','ad');
    const reused=rows()[0];
    click('remote-edit-path');edit('remote-cwd','/unfinished');
    two=(await remote.connectProfile(profiles[1])).sessionId;
    assert.equal($('remote-filter').value,'');
    const before=reads.length;
    for(let i=0;i<10;i++)remote.selectSession(i%2?two:one);
    remote.selectSession(one);await tick();
    assert.equal(reads.length,before);
    assert.equal(rows()[0],reused);
    assert.equal($('remote-filter').value,'ad');
    assert.equal($('remote-cwd').value,'/unfinished');
    assert.equal($('remote-path-edit').hidden,false);
    click('remote-path-cancel');edit('remote-filter','');
    first.listedAt=Date.now()-31000;
    remote.selectSession(two);remote.selectSession(one);await tick();
    assert.equal(reads.length,before+1);
    await remote.refresh();assert.equal(reads.length,before+2);
  });
  await test('The virtual window reuses overlapping rows; selection and scroll survive a host switch',async()=>{
    const tree=$('remote-tree');
    Object.defineProperty(tree,'clientHeight',{value:220,configurable:true});
    $('remote-sort').value='name';$('remote-sort').dispatchEvent(new w.Event('change'));
    await go('/large');
    const retained=rows()[16];
    const height=parseInt(tree.style.getPropertyValue('--remote-row-height'),10);
    tree.scrollTop=height*12;tree.dispatchEvent(new w.Event('scroll'));await tick(8);
    assert.ok(rows().includes(retained));
    assert.ok(+rows()[0].dataset.index>0);
    key('remote-tree','End');
    assert.equal(tree.querySelector('[aria-selected=true]').dataset.name,'p19999.sv');
    const top=tree.scrollTop;
    remote.selectSession(two);remote.selectSession(one);
    assert.equal(tree.scrollTop,top);
    assert.equal(tree.querySelector('[aria-selected=true]').dataset.name,'p19999.sv');
    assert.ok(rows().length<100);
    await go('/work');
  });
  await test('An old directory response cannot overwrite another host or its path draft',async()=>{
    const reply=gate();
    api.remoteFsList=(id,dir)=>dir==='/late'?reply.promise:listing(id,dir);
    edit('remote-cwd','/late');click('remote-go');
    remote.selectSession(two);await go('/new-host');
    reply.release([{name:'from-first.md'}]);await tick();
    assert.equal($('remote-cwd').value,'/new-host');
    assert.ok(!rows().some(el=>el.dataset.name==='from-first.md'));
    remote.selectSession(one);
    assert.equal(rows()[0].dataset.path,'/late/from-first.md');
    api.remoteFsList=listing;
    await go('/work');
  });
  await test('Adding a forward cannot overwrite a draft or error on another host',async()=>{
    click('remote-ports-tab');
    edit('rf-port','33.5');click('rf-add');
    assert.equal(forwards.length,0);assert.ok($('rf-error').textContent.includes('整数'));
    const block=gate(),add=api.remoteForwardAdd;
    api.remoteForwardAdd=(...args)=>block.promise.then(()=>add(...args));
    edit('rf-host','web-one');edit('rf-port','8080');click('rf-add');
    remote.selectSession(two);click('remote-ports-tab');
    edit('rf-port','9090');edit('rf-host','web-two');
    block.release();await tick();
    assert.equal(forwards.length,1);assert.equal(forwards[0].sessionId,one);
    assert.equal($('rf-host').value,'web-two');
    assert.equal($('rf-port').value,'9090');
    assert.ok(!$('rf-list').textContent.includes('web-one'));
    remote.selectSession(one);
    assert.match($('rf-list').textContent,/web-one:8080/);
    assert.equal($('rf-port').value,'');
    click('remote-files-tab');
  });
  await test('A finishing upload keeps navigation and transfer destinations independent',async()=>{
    const block=gate();let sent;
    api.sshUploadBytes=async(id,name,data,dest)=>{sent={id,dest};await block.promise;};
    const upload=remote.uploadFiles([new w.File(['ok'],'report.md')]);
    await wait(()=>sent);
    assert.deepEqual(sent,{id:one,dest:'/work/report.md'});
    await go('/different');const n=reads.length;
    block.release();await upload;
    assert.equal($('remote-cwd').value,'/different');
    assert.equal(reads.length,n);
    assert.ok($('remote-transfer').hidden);
  });
  await test('A cancelled transport is released even if the native call completes later',async()=>{
    const original=api.remoteConnect,reply=gate();
    api.remoteConnect=()=>reply.promise;
    const task=remote.connectProfile(profile('late'));
    await wait(()=>!$('remote-connecting').hidden);click('remote-stop');
    reply.release({sessionId:'unwanted',home:'/stale'});await task;
    assert.ok(closed.includes('unwanted'));
    assert.equal(remote.currentSessionId(),one);
    assert.equal(remote.listSessions().length,2);
    api.remoteConnect=original;
  });
  await test('A cancelled credential action does not remove the profile or contact the host',async()=>{
    click('remote-info-tab');
    let forgets=0;
    api.sshForgetCredential=async()=>{forgets++;};
    click('remote-forget');
    assert.equal(d.activeElement.id,'remote-review-cancel');
    assert.equal($('remote-review-host').textContent,'atlas@one.example.invalid:22');
    key('remote-review-cancel','Escape');
    assert.equal(forgets,0);
    assert.equal($('remote-auto').disabled,false);
    click('remote-browse');
    const count=profiles.length;
    d.querySelector('.remote-profile [data-act="del"]').click();
    assert.match($('remote-review-title').textContent,/删除/);
    click('remote-review-cancel');await tick();
    assert.equal(profiles.length,count);
    click('remote-browse');click('remote-files-tab');
  });
  await test('History distinguishes saved identities sharing a destination',async()=>{
    const alias={...profiles[0],id:'different',name:'different key',auth:'key',keyPath:'key.example'};
    profiles.unshift(alias);
    await remote.refreshHosts();
    const item=remote.sshHistory().find(p=>p.profileId==='one');
    assert.ok(item);
    const n=sessions.length;
    await remote.connectHistory(item);
    assert.equal(sessions.length,n);
    await remote.connectHistory({...item,profileId:''});
    assert.equal(sessions.length,n);
    assert.equal($('remote-library').hidden,false);
    assert.equal($('remote-list').children.length,2);
    profiles.shift();await remote.refreshHosts();
    edit('remote-search','');
    remote.selectSession(one);
  });
  await test('A slow connection can finish in the background without stealing the selected host',async()=>{
    const original=api.remoteConnect,block=gate();
    api.remoteConnect=()=>block.promise;
    const pending=remote.connectProfile(profile('background'));
    await wait(()=>!$('remote-connecting').hidden);
    remote.selectSession(two);
    block.release({sessionId:'background',home:'/other'});
    await pending;
    assert.equal(remote.currentSessionId(),two);
    assert.equal(remote.sessionInfo('background').connected,true);
    remote.selectSession('background');await remote.disconnect();remote.selectSession(one);
    api.remoteConnect=original;
  });
  await test('Disconnect, cancelled recovery and independent close',async()=>{
    $('remote-auto').click();
    status({payload:{state:'disconnected',sessionId:one,reason:'test offline'}});
    assert.ok($('remote-tree').inert);
    assert.match($('remote-status').textContent,/重连/);
    $('remote-auto').click();
    assert.doesNotMatch($('remote-status').textContent,/将在/);
    assert.match($('remote-status').textContent,/test offline/);
    await remote.disconnect();assert.equal(remote.currentSessionId(),two);
    await remote.disconnect();
    assert.equal(remote.listSessions().length,0);
    assert.equal(rows().length,0);
    assert.ok(!JSON.stringify(w.localStorage).includes('discard-me'));
  });
  console.log('PASS='+passed);
})().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>w.close());
