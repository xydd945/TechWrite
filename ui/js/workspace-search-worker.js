/* Isolated matching keeps PDF extraction, UTF-8 decoding, regex execution
   and the text cache out of the WebView's event loop. No network services. */
'use strict';
importScripts('workspace-index.js','pdf-labels.js');
const {Engine,makeBlock}=WorkspaceIndex;
const nextTask=()=>new Promise(resolve=>setTimeout(resolve,0));
const abort=()=>Object.assign(Error('已取消检索'),{name:'AbortError'});
let current=null,sequence=0;
const batches=new Map();
function getBatch(files,ctx) {
  return new Promise((resolve,reject)=>{
    const batch=++sequence;
    batches.set(batch,{resolve,reject});
    postMessage({id:ctx.id,op:'batch',batch,paths:files.map(f=>f.path)});
  });
}
async function batch(files,ctx) {
  const data=await getBatch(files,ctx);
  ctx.check();
  const view=new DataView(data),result=new Map();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let offset=0;
  for(const f of files) {
    const length=view.getUint32(offset,true);
    offset+=4;
    if(length===0xffffffff) continue;
    try {result.set(f.path,decoder.decode(new Uint8Array(data,offset,length)));}
    catch {result.set(f.path,'\0');}
    offset+=length;
  }
  return result;
}
async function stream(file,consume,ctx) {
  if(!file.url) throw Error('读取时文件已变化或不可访问');
  const response=await fetch(file.url,{signal:ctx.controller.signal});
  if(!response.ok) throw Error('读取文件失败 '+response.status);
  const reader=response.body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true})).getReader();
  const state={};
  let pending='',line=1;
  const flush=text=>{
    if(text.includes('\0')) throw Error('无法解码二进制文本');
    consume(makeBlock(text,line,file.kind,state));
    line+=(text.match(/\r\n?|\n/g)||[]).length+1;
  };
  try {
    while(true) {
      const {value,done}=await reader.read();
      ctx.check();
      if(done) {flush(pending);break;}
      pending+=value;
      if(pending.length<65536) continue;
      const end=pending.lastIndexOf('\n');
      if(end<0) continue;
      flush(pending.slice(0,end).replace(/\r$/,''));
      pending=pending.slice(end+1);
      await ctx.yield();
    }
  } finally {await reader.cancel().catch(()=>{});}
}
function request(q) {
  return new Promise((resolve,reject)=>{
    q.onsuccess=()=>resolve(q.result);
    q.onerror=()=>reject(q.error);
  });
}
async function corrections(file,doc) {
  let db;
  try {
    const name='digwriter-schematic-labels';
    if(indexedDB.databases && !(await indexedDB.databases()).some(row=>row.name===name)) return null;
    const open=indexedDB.open(name);
    open.onupgradeneeded=e=>e.target.transaction.abort();
    db=await request(open);
    const key=JSON.stringify([SF.pdfLabels.version,file.path,[String(file.signature),doc.byteLength,doc.cacheTag],doc.numPages]);
    const tx=db.transaction(['pages','edits']);
    const range=IDBKeyRange.bound([key],[key,[]]);
    const [keys,patches]=await Promise.all([request(tx.objectStore('pages').getAllKeys(range)),
      request(tx.objectStore('edits').getAll(range))]);
    const changes=new Map(),pages=new Set(keys.map(k=>k[1]));
    for(const patch of patches) {
      if(!changes.has(patch.page)) changes.set(patch.page,new Map());
      changes.get(patch.page).set(patch.slot,patch);
    }
    return {db,key,pages,changes};
  } catch {db?.close();return null;}
}
async function pdf(file,consume,ctx) {
  if(!SF.pdfMuPdf) importScripts('pdfmupdf.js');
  const task=SF.pdfMuPdf.openLocal({url:file.url});
  let cache;
  ctx.loading=task;
  try {
    const doc=await task.promise;
    ctx.check();
    cache=await corrections(file,doc);
    for(let page=1;page<=doc.numPages;page++) {
      ctx.check();
      const sheet=await doc.getPage(page);
      const {height}=sheet.getViewport({scale:1});
      const {items}=await sheet.getTextContent();
      const labels=cache?.pages.has(page)?await request(cache.db.transaction('pages').objectStore('pages').get([cache.key,page])):null;
      const edits=cache?.changes.get(page);
      const words=[],boxes=[],types=new Map(),seen=new Set();
      function add(text,x,y,w,h,tag) {
        if(tag) types.set(words.length,'label');
        words.push(text.replace(/[\r\n]/g,' '));boxes.push(x,y,w,h);
      }
      function identity(text,x,y) {return Math.round(x)+':'+Math.round(y)+':'+text.trim();}
      if(labels) for(let i=0;i<labels.labels.length;i++) {
        const label=labels.labels[i],patch=edits?.get(i);
        seen.add(identity(label.text,label.x,label.y));
        if(!patch?.hide) add(patch?.text||label.text,label.x,label.y,label.w,label.h,true);
      }
      for(const item of items) {
        if(!item.str.trim() || seen.has(identity(item.str,item.left,item.top))) continue;
        const tag=!labels && SF.pdfLabels.classify(SF.pdfLabels.plain(item.str.trim()));
        add(item.str,item.left,item.top,item.width,item.height,tag);
      }
      if(words.length) consume(makeBlock(words.join('\n'),1,'pdf',{},{
        page,height,types,boxes:new Float32Array(boxes)
      }));
      await ctx.yield(page,doc.numPages);
    }
  } finally {cache?.db.close();task.destroy();ctx.loading=null;}
}
const engine=new Engine({batch,stream,pdf});
function cancel() {
  if(current) {
    current.controller.abort();
    current.loading?.destroy();
    current=null;
  }
  for(const task of batches.values()) task.reject(abort());
  batches.clear();
}
function context(id) {
  let last=0,feedback=0;
  return {id,controller:new AbortController(),
    check() {if(current!==this) throw abort();},
    async yield(page,pages) {
      if(performance.now()-last>36) {
        last=performance.now();
        if(last-feedback>200) {feedback=last;postMessage({id,op:'tick',page,pages});}
        await nextTask();
      }
      this.check();
    },
    async progress(result,total,partial) {
      this.check();
      if(partial || performance.now()-feedback>140) {
        feedback=performance.now();
        postMessage({id,op:'progress',scanned:result.filesScanned,total,value:partial?result:null});
      }
      await this.yield();
    }
  };
}
self.onmessage=async({data})=>{
  const {id,op}=data;
  if(op==='batch') {
    const task=batches.get(data.batch);
    if(task) {
      batches.delete(data.batch);
      if(data.error) task.reject(Error(data.error));else task.resolve(data.bytes);
    }
    return;
  }
  if(op==='invalidate') {engine.forget(data.path);return;}
  cancel();
  if(op==='cancel') return;
  const ctx=current=context(id);
  try {
    const value=await engine.query(data.snapshot,data.options,ctx);
    ctx.check();
    postMessage({id,op:'done',value});
  } catch(error) {
    if(ctx===current) postMessage({id,op:'error',error:String(error.message||error)});
  } finally {if(ctx===current) current=null;}
};
