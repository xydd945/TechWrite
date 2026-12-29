// Only sparse edit patterns and expression source. Native IDs, credential
// material, sample arrays and transient undo records never enter IndexedDB.
(function(host){
  'use strict';
  const SF=host.SF;
  function allowed(kind,p){
    return p?.disk===true&&(kind==='local'||kind==='remote'&&p.remoteDrafts===true||
      kind==='temporary'&&p.temporaryDrafts===true);
  }
  // Split overlapping closed intervals without expanding a repeated pattern.
  function compact(writes){
    let out=[];
    for(const w of writes){
      const start=BigInt(w.at),end=BigInt(w.last);
      const rest=[];
      for(const old of out){
        const a=BigInt(old.at),b=BigInt(old.last);
        if(old.name!==w.name||b<start||a>end){rest.push(old);continue;}
        if(a<start)rest.push({...old,last:String(start-1n)});
        if(b>end){
          const i=Number((end+1n-a)%BigInt(old.values.length));
          rest.push({...old,at:String(end+1n),values:old.values.slice(i).concat(old.values.slice(0,i))});
        }
      }
      rest.push(w);out=rest;
    }
    return out;
  }
  if(typeof module==='object'&&module.exports){module.exports={allowed,compact};return;}
  let db;
  async function transaction(mode,fn){
    if(!db)db=new Promise((resolve,reject)=>{
      const q=indexedDB.open('digwriter-wave-drafts',1);
      q.onupgradeneeded=()=>q.result.createObjectStore('changes');
      q.onsuccess=()=>resolve(q.result);
      q.onblocked=q.onerror=()=>reject(q.error||Error('草稿存储不可用'));
    }).catch(e=>{db=null;throw e;});
    const conn=await db;
    return new Promise((resolve,reject)=>{
      const tx=conn.transaction('changes',mode);
      tx.onabort=tx.onerror=()=>reject(tx.error||Error('草稿事务失败'));
      let request;
      try{request=fn(tx.objectStore('changes'));}catch(e){tx.abort();reject(e);}
      tx.oncomplete=()=>resolve(request?.result);
    });
  }
  const permitted=s=>s.root===SF.lab.project()&&allowed(s.kind,SF.traceNative.settings())&&!!s.version;
  // The native version already includes file identity. Keep remote endpoint
  // credentials out of IndexedDB keys, including tokens or session IDs.
  const identity=s=>[s.root,s.kind,s.link?.endpoint?.identity||'',s.link?.path||s.localPath||s.name,s.version];
  function init(s){
    s.journal={writes:[],count:0,definitions:new Map(),dirty:false,pending:Promise.resolve(),loading:true};
  }
  function snapshot(s){
    const j=s.journal;
    return {schema:1,version:s.version,writes:compact(j.writes.slice(0,j.count)),definitions:[...j.definitions.values()]};
  }
  function persist(s){
    const j=s.journal;
    if(j.loading)return;
    j.dirty=true;
    const ticket=j.ticket=(j.ticket||0)+1;
    j.pending=j.pending.then(async()=>{
      if(ticket!==j.ticket||!permitted(s)||s.closed||j.blocked)return;
      const data=snapshot(s),key=identity(s);
      await transaction('readwrite',store=>{
        if(!permitted(s)||ticket!==j.ticket||s.closed)return;
        if(!data.writes.length&&!data.definitions.length)return store.delete(key);
        return store.put(data,key);
      });
      if(ticket===j.ticket&&permitted(s)){j.dirty=false;j.error=null;}
    }).catch(e=>{j.error=e;SF.toast('波形草稿未保存，修改仍在内存中 · '+e.message);});
  }
  async function flush(s){
    const j=s?.journal;if(!j)return true;
    if(j.loading&&s.restoring)return false;
    if(j.dirty&&permitted(s))persist(s);
    await j.pending;
    if(!j.dirty)return true;
    return window.confirm('“'+s.name+'” 的波形修改仍在内存中。'+(j.error?.message||'草稿未授权或不可用')+'。确定放弃未保存的修改并关闭？取消可返回后重新尝试。');
  }
  function change(s,op,fields){
    const j=s.journal;
    if(op==='write'){
      const sig=s.signals[fields.signal];
      j.writes.length=j.count;
      j.writes.push({name:sig.name,bits:sig.bits,at:fields.at,last:fields.last,values:fields.values.slice()});j.count++;
    }else if(op==='undo')j.count--;else if(op==='redo')j.count++;else return;
    persist(s);
  }
  function define(s,sig,enabled){
    const d=s.journal.definitions;
    if(enabled)d.set(sig.name,{name:sig.name,expression:sig.expression,options:sig.draftOptions,
      inputs:[...sig.formula.sources].map(name=>[name,s.byName.get(name)?.bits])});
    else d.delete(sig.name);
    persist(s);
  }
  async function restore(s){
    const j=s.journal;
    const valid=()=>permitted(s)&&!s.closed&&s===SF.traceNative.active();
    try{
      if(!valid()||!host.indexedDB)return;
      const data=await transaction('readonly',store=>store.get(identity(s)));
      if(!data||!valid())return;
      if(data.schema!==1||data.version!==s.version||!Array.isArray(data.writes)||!Array.isArray(data.definitions))throw Error('版本不符');
      for(const w of data.writes){
        if(s.byName.get(w.name)?.bits!==w.bits||!w.values?.length||
          !w.values.every(v=>typeof v==='string'&&v.length===w.bits&&/^[01xz]+$/i.test(v))||
          BigInt(w.at)<0||BigInt(w.at)>BigInt(w.last)||BigInt(w.last)>=BigInt(s.progress.ticks))throw Error('信号或采样范围不符');
      }
      const known=data.definitions.length?new Map(s.byName):null;
      for(const entry of data.definitions){
        if(known.has(entry.name)||entry.inputs.some(([name,bits])=>known.get(name)?.bits!==bits))throw Error('虚拟信号依赖不匹配');
        const spec=SF.logicPlan.compile(entry.expression,known,entry.options);
        known.set(entry.name,{name:entry.name,bits:spec.bits,signed:spec.signed});
      }
      for(const w of data.writes){
        if(!valid())throw Error('工程、记录或授权已改变');
        await SF.traceNative.write(w.name,w.at,w.last,w.values);
      }
      for(const d of data.definitions){
        if(!valid())throw Error('工程、记录或授权已改变');
        await SF.hdl.traceSource.derive(d.name,d.expression,d.options);
      }
      if(valid()){SF.hdl.traceSource.resetHistory();SF.toast('已恢复波形草稿 · '+data.writes.length+' 个区间，'+data.definitions.length+' 个虚拟信号');}
    }catch(e){
      j.blocked=true;SF.toast('波形草稿恢复中止，原记录已保留 · '+e.message);
    }finally{j.loading=false;}
  }
  async function clear(s){
    if(!s?.version||s.closed)return;
    await s.journal.pending;
    await transaction('readwrite',store=>store.delete(identity(s)));
    s.journal.blocked=false;s.journal.dirty=!!(s.journal.count||s.journal.definitions.size);
  }
  SF.waveDrafts={init,change,define,restore,flush,clear};
})(globalThis);
