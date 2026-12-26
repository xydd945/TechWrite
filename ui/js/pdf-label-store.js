/* Schema v1. Manual corrections belong to a logical drawing key. Page data
   may retain its original storage key across a file or directory rename. */
(function(root,factory){
  'use strict';
  if(typeof module==='object' && module.exports)module.exports=factory();
  else (root.SF=root.SF||{}).schematicStore=factory();
})(globalThis,function(){
  'use strict';
  const name='digwriter-schematic-labels';
  const range=key=>IDBKeyRange.bound([key],[key,[]]);
  const request=q=>new Promise((resolve,reject)=>{
    q.onsuccess=()=>resolve(q.result);
    q.onerror=()=>reject(q.error);
  });
  async function open(existingOnly=false) {
    if(existingOnly && (!globalThis.indexedDB ||
        indexedDB.databases && !(await indexedDB.databases()).some(row=>row.name===name)))return null;
    const task=indexedDB.open(name,1);
    task.onupgradeneeded=()=>{
      const db=task.result;
      db.createObjectStore('docs',{keyPath:'key'});
      db.createObjectStore('pages');
      db.createObjectStore('edits');
    };
    const db=await request(task);
    db.onversionchange=()=>db.close();
    return db;
  }
  function write(db,stores,queue) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(stores,'readwrite');
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error||Error('电路标签写入中断'));
      try {queue(id=>tx.objectStore(id));} catch(error){tx.abort();reject(error);}
    });
  }
  function pagesFor(doc) {return doc.pageKey || doc.key;}
  function pageKey(docs,key) {
    const saved=docs.find(doc=>doc.key===key);
    if(saved)return pagesFor(saved);
    // Another drawing may still use this physical slot after moving away.
    // A byte-identical file recreated under the old name must start fresh.
    const reserved=new Set(docs.map(pagesFor));
    let free=key;
    while(reserved.has(free))free='@'+free;
    return free;
  }
  function remap(key,from,to,directory) {
    let parts;
    try {parts=JSON.parse(key);} catch {return null;}
    if(!Array.isArray(parts)||parts.length!==4||typeof parts[1]!=='string')return null;
    const normalize=path=>path.replaceAll('/','\\').toLowerCase();
    const base=normalize(from),file=normalize(parts[1]);
    if (directory ? !file.startsWith(base+'\\') : file!==base) return null;
    parts[1]=to+parts[1].slice(from.length);
    const next=JSON.stringify(parts);
    return next===key?null:{key:next,path:parts[1]};
  }
  // Stage only edits. The pages store is never opened by this operation.
  // A failed native move leaves the source intact, including partial scans.
  async function prepareMove(from,to,directory) {
    const db=await open(true);
    if(!db)return null;
    const copies=[],targets=new Map();
    try {
      await write(db,['edits'],s=>{
        const edits=s('edits'),ids=edits.getAllKeys();
        ids.onsuccess=()=>{
          for(const id of ids.result){
            if(!Array.isArray(id)||id.length!==3)continue;
            if(!targets.has(id[0]))targets.set(id[0],remap(id[0],from,to,directory));
            const target=targets.get(id[0]);
            if(!target)continue;
            const next=[target.key,id[1],id[2]];
            const read=edits.get(id);
            read.onsuccess=()=>{
              if(!read.result)return;
              // Never overwrite another reviewer at the destination.
              edits.add(read.result,next);
              copies.push({id,next,snapshot:JSON.stringify(read.result)});
            };
          }
        };
      });
    } catch(error) {
      db.close();
      if(error?.name==='ConstraintError')throw Error('目标已有同一处 PDF 标签校对，已保留两份校对记录');
      throw Error('无法预留 PDF 标签校对记录，原文件和校对已保留');
    }
    return async committed=>{
      try{
        if(!committed&&!copies.length)return;
        await write(db,committed?['edits','docs']:['edits'],s=>{
          const edits=s('edits');
          for(const {id,next,snapshot} of copies){
            const stale=committed?id:next;
            const here=edits.get(stale),other=edits.get(committed?next:id);
            // Requests in one transaction run in order. Retain both copies
            // if either record has changed since the reservation.
            other.onsuccess=()=>{
              if(JSON.stringify(here.result)===snapshot && JSON.stringify(other.result)===snapshot)
                edits.delete(stale);
            };
          }
          if(!committed)return;
          const docs=s('docs'),read=docs.getAll();
          read.onsuccess=()=>{
            const known=new Set(read.result.map(doc=>doc.key));
            for(const old of read.result) {
              const target=remap(old.key,from,to,directory);
              if(!target||known.has(target.key))continue;
              docs.add({...old,...target,pageKey:pagesFor(old)});
              docs.delete(old.key);
            }
          };
        });
      } finally {db.close();}
    };
  }
  return {open,write,request,range,pagesFor,pageKey,remap,prepareMove};
});
