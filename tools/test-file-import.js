'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const create=require('../ui/js/file-import.js');
const tick=()=>new Promise(res=>setImmediate(res));
const size=2*1024*1024;

async function tests() {
  const html=fs.readFileSync(path.join(__dirname,'../ui/index.html'),'utf8');
  const block=html.match(/<footer id="studio-foot"[\s\S]*?<\/footer>/)?.[0];
  assert.ok(block);
  const {window:w}=new JSDOM(block,{runScripts:'outside-only'});
  const d=w.document;
  const calls=[];
  let id=0;
  const files=new Map();
  let awaiting;
  w.__TAURI__={core:{invoke:async(cmd,body,options)=>{
    calls.push(cmd);
    if(cmd==='begin_file_import') {
      const token=String(++id);
      files.set(token,{dir:body.dir,name:body.name,size:body.size,bytes:[],offset:0});
      return token;
    }
    if(cmd==='append_file_import') {
      const headers=options.headers;
      const doc=files.get(headers['x-dw-import']);
      assert.ok(body instanceof ArrayBuffer);
      assert.ok(body.byteLength<=size && body.byteLength>0);
      assert.equal(Number(headers['x-dw-offset']),doc.offset);
      if(awaiting)await awaiting;
      doc.bytes.push(Buffer.from(body));
      return doc.offset+=body.byteLength;
    }
    const doc=files.get(body.id);
    if(cmd==='abort_file_import') {
      files.delete(body.id);
      return;
    }
    assert.equal(cmd,'finish_file_import');
    assert.equal(doc.offset,doc.size);
    doc.saved=true;
    return doc.dir+'/'+doc.name;
  }}};
  w.eval(fs.readFileSync(path.join(__dirname,'../ui/js/api.js'),'utf8'));
  const api=w.SF.api;
  w.SF.basename=p=>p.split('/').pop();
  for(const name of ['job-model','tasks'])w.eval(fs.readFileSync(path.join(__dirname,'../ui/js/'+name+'.js'),'utf8'));
  const busy=()=>w.SF.jobs.list(true).some(row=>row.active());
  const controller=create(api,d,w);
  const copy=(file,valid)=>controller.copy({dir:'test',name:'原理图.pdf',file,valid});

  const expected=Buffer.alloc(size+259,173);
  expected[1]=0;expected[size]=255;expected[expected.length-1]=91;
  const data=new Blob([expected]);
  assert.equal(await copy(data),'test/原理图.pdf');
  assert.deepEqual(Buffer.concat(files.get('1').bytes),expected);
  assert.equal(calls.join(','),'begin_file_import,append_file_import,append_file_import,finish_file_import');
  await copy(new Blob([]));
  assert.equal(files.get('2').size,0);
  assert.equal(controller.pending(),0);
  assert.equal(busy(),false);

  // Delayed acknowledgement of a write. No new read before a successful ACK.
  let ack;
  awaiting=new Promise(r=>{ack=r;});
  const slow=copy(new Blob(Array(5).fill(data)));
  const queued=copy(new Blob(['next']));
  await new Promise(r=>setTimeout(r,15));
  assert.equal(controller.pending(),2);
  assert.equal(busy(),true);
  w.SF.jobs.open();
  assert.ok(d.querySelector('.job-file').textContent.includes('原理图.pdf'));
  assert.equal(id,3);
  d.querySelector('.job-actions [aria-label^="取消 "]').click();
  ack();
  awaiting=null;
  await assert.rejects(slow,{name:'AbortError'});
  assert.ok(!files.has('3'));
  await queued;
  assert.ok(files.get('4').saved);
  assert.equal(busy(),false);
  assert.equal(controller.pending(),0);

  // An editor that changed since the snapshot must survive. Do not commit
  // even when every byte of the older snapshot made it to the backend.
  await assert.rejects(copy(data,final=>!final),{name:'AbortError'});
  assert.ok(!files.has('5'));
  await assert.rejects(copy(data,()=>false),{name:'AbortError'});
  assert.equal(id,5);
  const append=api.appendFileImport;
  api.appendFileImport=async()=>1;
  await assert.rejects(copy(data),/写入位置/);
  assert.ok(!files.has('6'));
  api.appendFileImport=append;
  const short={size:16,slice:()=>new Blob(['short'])};
  await assert.rejects(copy(short),/不完整/);
  assert.ok(!files.has('7'));
  const invalid=copy({size:NaN});
  await assert.rejects(invalid,/无法读取/);
  assert.equal(id,7);
  const finish=api.finishFileImport;
  api.finishFileImport=async()=>{throw Error('disk full');};
  await assert.rejects(copy(data),/disk full/);
  assert.ok(!files.has('8'));
  api.finishFileImport=finish;
  const pending=[copy(data),copy(data)];
  const settled=Promise.allSettled(pending);
  await controller.cancelAll();
  assert.ok((await settled).every(r=>r.status==='rejected' && r.reason.name==='AbortError'));
  assert.equal(controller.pending(),0);
  assert.equal(busy(),false);
  await tick();
  w.close();
  console.log('File imports verified: binary transport, exact tail, queue, cancellation and write errors');
}
tests().catch(e=>{console.error(e);process.exitCode=1;});
