#!/usr/bin/env node
// Offline. Exercise tails, cancellation, release and fallback without loading
// the full compiler. The desktop bench separately verifies the actual files.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=name=>fs.readFileSync(path.join(__dirname,'../ui/js/'+name+'.js'),'utf8');

async function mainFrame() {
  let receive;
  const released=[],pending=[];
  const webview={
    addEventListener(type,handler) {assert.equal(type,'sharedbufferreceived');receive=handler;},
    releaseBuffer(data) { released.push(data); }
  };
  const SF={api:{async invoke(cmd,msg){
    assert.equal(cmd,'read_input');pending.push(msg);
    if(msg.source.pdf==='old')return false;
    if(msg.source.pdf==='failure')throw Error('stale');
    return true;
  }}};
  const window={chrome:{webview},SF};
  vm.runInNewContext(source('input-bridge'),{SF,window,location:{href:'http://tauri.localhost/'},setTimeout,clearTimeout});
  const {read,attach}=SF.inputBridge;
  const a=read({pdf:'a'},0,null), b=read({pdf:'b'},0,null);
  const send=(n,data)=>receive({additionalData:{digwriterInput:pending[n].ticket},getBuffer:()=>data});
  const x=new Uint8Array([1,2]).buffer,y=new Uint8Array([8]).buffer;
  send(1,y);
  send(0,x);
  const [first,second]=await Promise.all([a,b]);
  assert.deepEqual(first.data,x);
  assert.notEqual(first.data,x);
  assert.deepEqual(second.data,y);
  assert.deepEqual(released,[y,x]);
  await assert.rejects(read({pdf:'failure'},0,null),/stale/);
  send(2,x); // a late delivery must still release the mapping
  assert.equal(released.length,3);
  let handle,reply,closed=false,intercepted=0;
  attach({addEventListener(type,fn){assert.equal(type,'message');handle=fn;}});
  handle({data:{id:2}});
  handle({data:{digwriterRead:{source:{pdf:'c'},offset:0}},ports:[{
    postMessage(packet,transfer){assert.equal(packet.data,transfer[0]);reply=packet;},
    close(){closed=true;}
  }],stopImmediatePropagation(){intercepted++;}});
  send(3,x);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(intercepted,1);
  assert.deepEqual(reply.data,x);
  assert.ok(closed);
  assert.equal(await read({pdf:'old'},0,null),null);
  assert.equal(await read({pdf:'a'},0,null),null);
  assert.equal(pending.length,5);
}
async function worker() {
  const orig=globalThis.fetch, sf=globalThis.SF;
  const bytes=Uint8Array.from({length:217},(_,i)=>(i*7)%251);
  let offsets=[],passthrough=0,corrupt=false,offline=false;
  globalThis.fetch=async ()=>{passthrough++;return new Response('normal');};
  globalThis.SF={inputBridge:{async read(file,offset,tag){
    assert.ok(file.pdf||file.engine);
    if(offline)return null;
    assert.equal(tag,offset?'r1':null);
    offsets.push(offset);
    const row={data:bytes.slice(offset,offset+50).buffer,total:bytes.length,version:'r1',offset};
    if (corrupt && offset>0) Object.assign(row,corrupt);
    return row;
  }}};
  try {
    const js=Buffer.from(source('engine-assets')).toString('base64');
    const {engineFetch,pdfBytes}=await import('data:text/javascript;base64,'+js);
    const root='http://tauri.localhost/vendor/hdl/yosys/';
    const engine=new URL(root+'yosys.core.wasm');
    const res=await engineFetch(engine);
    assert.equal(res.headers.get('content-type'),'application/wasm');
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()),bytes);
    assert.deepEqual(offsets,[0,50,100,150,200]);
    assert.equal(engine.hostname,'tauri.localhost');
    offsets=[];
    const data=await engineFetch(new URL(root+'yosys-resources.0.tar'));
    const reader=data.body.getReader();
    await reader.read();
    await reader.cancel();
    const stopped=offsets.length;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(offsets.length,stopped);
    assert(stopped<=2);
    offsets=[];
    const pdf='http://tauri.localhost/vendor/mupdf/mupdf-wasm.wasm';
    const response=await engineFetch(pdf,{credentials:'same-origin'});
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()),bytes);
    assert.deepEqual(offsets,[0,50,100,150,200]);
    assert.deepEqual(await pdfBytes('板图.pdf'),bytes);
    for (corrupt of [{offset:0},{data:new ArrayBuffer(0)},{version:'r2'},{total:500}]){
      await assert.rejects((await engineFetch(engine)).arrayBuffer(),/不连续/);
      await assert.rejects(pdfBytes('changed.pdf'),/不连续/);
    }
    corrupt=false;
    const stop=new AbortController();
    stop.abort();
    await assert.rejects(pdfBytes('closed.pdf',stop.signal),e=>e.name==='AbortError');
    for (const url of [root+'bundle.js',root+'yosys.core2.wasm',root+'yosys.core.wasm?q=1',
      'https://example.com/vendor/mupdf/mupdf-wasm.wasm','file:///vendor/mupdf/mupdf-wasm.wasm']) {
      assert.equal(await (await engineFetch(url)).text(),'normal');
    }
    assert.equal(passthrough,5);
    offline=true;
    assert.equal(await (await engineFetch(engine)).text(),'normal');
    assert.equal(await pdfBytes('unsupported.pdf'),null);
  } finally {globalThis.fetch=orig;globalThis.SF=sf;}
}
mainFrame().then(worker).then(()=>console.log('PASS read-only input mapping, release, parallel ordering, tails, cancellation, revision, fallback'))
  .catch(error=>{console.error(error);process.exitCode=1;});
