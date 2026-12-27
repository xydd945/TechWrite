'use strict';
const assert=require('node:assert/strict');
const {Client,localPath,uri,edits}=require('../ui/js/stdio-client');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  const win='C:\\中文 工程\\src\\a#b.py',u=uri(win);
  assert.equal(localPath(u,'C:\\中文 工程'),win);
  assert.equal(localPath(uri('/atlas/汉字 #1.js'),'/atlas'),'/atlas/汉字 #1.js');
  for(const x of ['file:///atlas-b/one.py','https://example.org','file://remote/atlas/a.py','file:///atlas/%2E%2E/a.py','file:///atlas/x%2fa.py']){
    assert.throws(()=>localPath(x,'/atlas'));
  }
  const p={line:1,character:2},item={range:{start:p,end:{line:1,character:4}},newText:'new'};
  assert.equal(edits('a.py','\ufefffirst\r\n😀ab\r\n',[item]).change.content,'\ufefffirst\r\n😀new\r\n');
  assert.throws(()=>edits('a.py','\r\n😀ab\r\n',[item,item]),/重叠/);
  const sent=[];
  const client=new Client('lsp',m=>sent.push(m));
  const a=client.request('one'),b=client.request('two');await tick();
  await client.receive({id:2,result:'b'});await client.receive({id:1,result:'a'});
  assert.deepEqual(await Promise.all([a,b]),['a','b']);
  await client.receive({method:'workspace/applyEdit',id:3,params:{}});
  assert.equal(sent.at(-1).error.code,-32601);
  await assert.rejects(client.request('stalled',{},{timeout:10}),/超时/);
  assert.equal(client.pending.size,0);assert.equal(sent.at(-1).method,'$/cancelRequest');
  const ac=new AbortController(),pending=client.request('late',{},{signal:ac.signal});
  ac.abort();await assert.rejects(pending,/取消/);
  const dis=client.request('dis');client.end();await assert.rejects(dis,/关闭/);
  const adapter=new Client('dap',m=>sent.push(m));
  const init=adapter.request('initialize');await tick();
  assert.equal(sent.at(-1).type,'request');
  await adapter.receive({type:'response',request_seq:1,success:true,body:{abc:2}});
  assert.equal((await init).abc,2);
  await adapter.receive({type:'request',command:'runInTerminal',seq:8});
  assert.equal(sent.at(-1).success,false);
  console.log('stdio packets, edit validation, reverse request rejection, timeout and cancellation passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
