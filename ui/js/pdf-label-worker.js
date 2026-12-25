/* Dedicated indexing lane. A successful page transaction is a resume point.
   Edits are separate so evicting a cached drawing never erases corrections. */
'use strict';
importScripts('pdf-labels.js','pdf-label-index.js');
const index=new SF.LabelIndex();
let db=null,key='',path='',count=0;
const edits=new Map(),transient=new Map();
const range=k=>IDBKeyRange.bound([k],[k,[]]);
const cacheBytes=256*1024*1024;
let estimated=0,warning='';
const request=req=>new Promise((resolve,reject)=>{
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
});
function transaction(stores,write) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(stores,'readwrite');
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error||Error('本地索引写入中断'));
    try {write(name=>tx.objectStore(name));} catch(error) {tx.abort();reject(error);}
  });
}
function get(store,key) {
  return request(db.transaction(store).objectStore(store).get(key));
}
async function openDatabase() {
  const task=indexedDB.open('digwriter-schematic-labels',1);
  task.onupgradeneeded=()=>{
    const db=task.result;
    db.createObjectStore('docs',{keyPath:'key'});
    db.createObjectStore('pages');
    db.createObjectStore('edits');
  };
  const result=await request(task);
  result.onversionchange=()=>result.close();
  return result;
}
function stats() {return {...index.progress(),warning};}
function change(record) {
  if(!edits.has(record.page)) edits.set(record.page,new Map());
  edits.get(record.page).set(record.slot,record);
}
async function evict(docs) {
  let bytes=estimated;
  const stale=[];
  for(const doc of docs.sort((a,b)=>b.at-a.at)) {
    if(doc.key===key) continue;
    // The active document is exempt, even when it alone exceeds the target.
    if(doc.path===path || bytes+doc.bytes>cacheBytes) stale.push(doc.key);
    else bytes+=doc.bytes;
  }
  if(stale.length) await transaction(['docs','pages'],s=>{
    for(const id of stale) {
      s('pages').delete(range(id));
      s('docs').delete(id);
    }
  });
}
function catalog() {
  return {key,path,at:Date.now(),bytes:estimated,count,version:SF.pdfLabels.version};
}
async function init(data) {
  ({path,count}=data);
  key=JSON.stringify([SF.pdfLabels.version,path,data.signature,count]);
  if(!data.persist) {
    warning='仅本次会话，关闭后不保留索引';
    return stats();
  }
  try {
    db=await openDatabase();
    const tx=db.transaction(['docs','pages','edits']);
    const [docs,keys,patches]=await Promise.all([request(tx.objectStore('docs').getAll()),
      request(tx.objectStore('pages').getAllKeys(range(key))),request(tx.objectStore('edits').getAll(range(key)))]);
    for(const patch of patches) change(patch);
    for(let i=0;i<keys.length;i+=8) {
      const group=keys.slice(i,i+8);
      const store=db.transaction('pages').objectStore('pages');
      const records=await Promise.all(group.map(id=>request(store.get(id))));
      for(const r of records) if(r) {
        index.put(r,edits.get(r.page));
        estimated+=r.labels.length*112+128;
      }
    }
    await evict(docs);
    if(keys.length) await transaction(['docs'],s=>s('docs').put(catalog()));
  } catch(error) {
    if(!db) warning='本地存储不可用，关闭后不保留索引';
    else throw error;
  }
  return stats();
}
async function save(record) {
  const {page}=record;
  estimated+=112*(record.labels.length-(index.pages.get(page)?.ids.length||0))+128;
  if(db) {
    try {
      await transaction(['pages','docs'],s=>{
        s('pages').put(record,[key,page]);
        s('docs').put(catalog());
      });
      transient.delete(page);
    } catch(error) {
      transient.set(page,record);
      warning='索引缓存写入失败，部分页面仅本次有效';
    }
  } else transient.set(page,record);
  index.put(record,edits.get(page));
  return stats();
}
async function recordFor(row) {
  const record=transient.get(row.page)||(db && await get('pages',[key,row.page]));
  const label=record?.labels[row.slot];
  if(!label) throw Error('标签已失效，请重新识别该页');
  return record;
}
async function correct(data) {
  const {page,slot,reset,hide,kind}=data;
  const record=await recordFor(data);
  const text=String(data.text||'').trim();
  if(!reset && (!text || !Object.hasOwn(SF.pdfLabels.kinds,kind))) throw Error('需要标签名称与类别');
  const patch={page,slot,text,key:SF.pdfLabels.plain(text),kind,hide:!!hide};
  if(db) await transaction(['edits'],s=>{
    const id=[key,page,slot];
    if(reset) s('edits').delete(id);else s('edits').put(patch,id);
  });
  if(reset) edits.get(page)?.delete(slot);else change(patch);
  index.put(record,edits.get(page));
  return stats();
}
async function processTask(op,data) {
  if(op==='init') return init(data);
  if(op==='remaining') return index.remaining(count,data.ocr);
  if(op==='put') return save(data);
  if(op==='query') return index.query(data);
  if(op==='rows') return index.window(data.start,data.length);
  if(op==='correct') return correct(data);
  if(op==='locate') {
    const record=await recordFor(data);
    return {...record.labels[data.slot],height:record.height,page:record.page,source:record.source};
  }
  if(op==='clear') {
    if(db) await transaction(['pages','docs'],s=>{
      s('pages').delete(range(key));
      s('docs').delete(key);
    });
    transient.clear();
    return true;
  }
  throw Error('未知索引操作');
}
let tail=Promise.resolve();
self.onmessage=({data:{op,data,id}})=>{
  tail=tail.then(async()=>{
    try {self.postMessage({id,value:await processTask(op,data)});}
    catch(error) {self.postMessage({id,error:String(error.message||error)});}
  });
};
