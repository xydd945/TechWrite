#!/usr/bin/env node
// Only run the bundled server and a local echo fixture. No SSH/network access.
'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const {StringDecoder}=require('node:string_decoder');
const assert=require('node:assert/strict');
global.self=global;
const {Terminal}=require('../../ui/vendor/xterm/xterm.js');
const root=path.resolve(__dirname,'../..');
const base=path.join(root,'.tmp-workbench');
const windows=process.platform==='win32';
const image=path.join(root,'src-tauri/resources/digwriter-server',windows?'digwriter-server-windows-x64.exe':'digwriter-server-linux-x64');
const home=path.join(base,'server-fixture');
const executable=process.argv[2]?path.resolve(process.argv[2]):image;
fs.mkdirSync(home,{recursive:true});
fs.copyFileSync(path.join(__dirname,'terminal-fixture.cjs'),path.join(home,'Lab.cjs'));
const env={...process.env,HOME:home,USERPROFILE:home,NODE_OPTIONS:''};
const stats=v=>{v.sort((a,b)=>a-b);return [v.length,v[Math.ceil(.5*v.length)-1],v[Math.ceil(.95*v.length)-1]];};
const now=()=>performance.now();
const elapsed=start=>+(now()-start).toFixed(1);
async function run(){
  const child=spawn(executable,['--stdio'],{cwd:home,windowsHide:true,env,stdio:['pipe','pipe','pipe']});
  const exit=once(child,'exit');
  child.stderr.resume();
  const decode=new StringDecoder('utf8');
  const result={bytes:0,frames:0};
  const pending=new Map();
  let id=0,version='',carry='',termId='';
  child.once('exit',()=>{
    for(const {reject} of pending.values())reject(Error('server exited before reply'));
    pending.clear();
  });
  const call=(method,params)=>new Promise((resolve,reject)=>{
    pending.set(++id,{resolve,reject});
    child.stdin.write(JSON.stringify({id,jsonrpc:'2.0',method,params})+'\n');
  });
  const send=text=>call('term.write',{termId,data:Buffer.from(text).toString('base64')});
  let wake;
  const get=token=>new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('Missing '+token)),16000);
    wake=()=>{
      if(!carry.includes(token))return;
      clearTimeout(timeout);wake=undefined;resolve();
    };
    wake();
  });
  const chunks=[];
  const lines=createInterface({input:child.stdout});
  lines.on('line',raw=>{
    const packet=JSON.parse(raw);
    if(packet.id!=null){
      const task=pending.get(packet.id);pending.delete(packet.id);
      if(packet.error)task.reject(Error(packet.error.message));else task.resolve(packet.result);return;
    }
    if(packet.method==='server/hello')version=packet.params.version;
    if(packet.method!=='term/data')return;
    const buf=Buffer.from(packet.params.data,'base64');
    result.bytes+=buf.length;
    chunks.push(buf);
    result.frames++;
    carry+=decode.write(buf);
    while(carry.includes('\x1b[6n')){
      carry=carry.replace('\x1b[6n','');
      termId=packet.params.termId;
      void send('\x1b[1;1R').catch(()=>{});
    }
    wake?.();
    if(carry.length>8192)carry=carry.slice(-1024);
  });
  const stop=setTimeout(()=>child.kill(),35000);
  try{
    let start=now();
    termId=(await call('term.open',{cols:140,rows:28,shell:'node Lab.cjs'})).termId;
    await get('ATLAS-PTY-READY');
    result.start=elapsed(start);
    const durations=[];
    for(let k=0;k<20;k++){
      const tag='P'+(100+k);
      start=now();await send(tag+'\r');await get('OK-'+tag);
      durations.push(elapsed(start));
    }
    result.echo=stats(durations);
    result.bytes=0;result.frames=0;
    start=now();
    await send('BURST\r');
    await get('ATLAS-PTY-END');
    result.ms=elapsed(start);
    result.version=version;
    const term=new Terminal({cols:140,rows:28,scrollback:31000});
    await new Promise(done=>term.write(Buffer.concat(chunks),done));
    const rows=[];
    const buf=term.buffer.active;
    for(let i=0;i<buf.length;i++){
      const line=buf.getLine(i).translateToString(true);
      const tag=line.match(/(\d{5}) • ADC lane 3 .*数据有效/);
      if(tag)rows.push(Number(tag[1]));
    }
    result.rows=rows.length;
    if(rows.length!==30000)fs.writeFileSync(path.join(home,'output.bin'),Buffer.concat(chunks));
    result.firstMissing=rows.findIndex((r,i)=>r!==i);
    console.log(JSON.stringify(result));
    term.dispose();
    assert.equal(rows.length,30000);
    assert.equal(result.firstMissing,-1);
    await send('STOP\r');
    await get('ATLAS-PTY-FIN');
    await call('term.close',{termId});
  }finally{
    child.stdin.end();await exit;clearTimeout(stop);
  }
}
(async()=>{for(let i=0;i<Number(process.argv[3]||1);i++)await run();})().catch(err=>{console.error(err);process.exitCode=1;});
