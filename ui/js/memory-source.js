/* Direct array elements, reconstructed writes and offline images share
   the same snapshot interface. Only visible cells are read for painting. */
(function(SF){
  'use strict';
  const w=SF.scope,md=SF.memoryData,n=SF.traceNative,invoke=SF.traceRemote?.route||SF.api.invoke;
  function stale(){return new DOMException('内存视图已关闭或来源已更改','AbortError');}
  function worker(){
    const channel=new Worker('js/memory-worker.js');
    const records=new Map();
    let serial=0,closed=false;
    function close(error=stale()){
      closed=true;channel.terminate();
      for(const item of records.values())item.reject(error);
      records.clear();
    }
    channel.onerror=e=>close(Error(e.message||'内存分析线程异常'));
    channel.onmessageerror=()=>close(Error('内存数据格式错误'));
    channel.onmessage=({data:{id,data,error}})=>{
      const item=records.get(id);if(!item)return;records.delete(id);
      if(error)item.reject(Error(error));else item.resolve(data);
    };
    function request(op,params,transfer=[]){
      const id=++serial;
      return new Promise((resolve,reject)=>{
        if(closed)throw stale();
        records.set(id,{resolve,reject});
        try{channel.postMessage({id,op,params},transfer);}
        catch(e){records.delete(id);reject(e);}
      });
    }
    return {close,request};
  }
  function local(channel,info,label,source){
    return {info,label,source,width:info.width,first:info.first,last:info.last,close:()=>channel.close(),
      find:(value,from,to,time)=>channel.request('find',{value,from,to,time}),
      read:async(keys,time,prior,signal)=>{
        if(signal?.aborted)throw stale();
        const items=await channel.request('read',{keys,time,prior});if(signal?.aborted)throw stale();
        return items;
      }};
  }
  function direct(group){
    const id=w.info().id,s=w.info().native&&n.active();
    let closed=false;
    const check=signal=>{if(closed||id!==w.info().id||signal?.aborted)throw stale();};
    async function fetch(names,time,signal){
      if(!names.length)return {};
      check(signal);
      if(s){
        const result=await n.values(names,time,s);check(signal);return result;
      }
      const view=w.snapshot(names);
      return Object.fromEntries(names.map(name=>[name,view.read(name,Number(time))]));
    }
    return {source:'capture',width:group.width,label:group.name,first:group.base,last:group.end,group,close(){closed=true;},
      async find(value,from,to,time,signal){
        const keys=Array.from(group.lookup.keys()).filter(a=>a>=from&&a<=to).sort((a,b)=>a===b?0:a<b?-1:1);
        for(let i=0;i<keys.length;i+=256){
          const part=keys.slice(i,i+256);
          const list=await this.read(part,time,null,signal);
          const hit=list.find(c=>c.value===value);if(hit)return hit.address;
          await new Promise(r=>setTimeout(r,0));
        }
        return null;
      },
      async read(keys,at,prior,signal){
        check(signal);
        const names=keys.map(k=>group.lookup.get(k)?.name).filter(Boolean);
        const rows=await fetch(names,at,signal),old=prior==null?null:await fetch(names,prior,signal);
        check(signal);
        return keys.map(address=>{
          const cell=group.lookup.get(address),name=cell?.name;
          const value=rows[name]??null,previous=old?.[name]??null;
          return {address,name,indices:cell?.indices,value,previous,origin:value==null?'missing':'capture',changed:!!old&&value!==previous};
        });
      }};
  }
  async function imported(input,config,signal){
    const channel=worker(),abort=()=>channel.close();
    signal?.addEventListener('abort',abort,{once:true});
    try{
      const bytes=await input.arrayBuffer();if(signal?.aborted)throw stale();
      const format=input.name.split('.').at(-1).toLowerCase();
      const data=await channel.request('import',{format,bytes,config},[bytes]);
      if(signal?.aborted)throw stale();
      return local(channel,data,input.name,'import');
    }catch(e){channel.close();throw e;}
    finally{signal?.removeEventListener('abort',abort);}
  }
  async function fromPort(port,signal,progress){
    const ctx=w.info(),pins=[port.address,port.data,port.mask,port.clock,port.enable,port.ready,port.resetN].filter(Boolean);
    const label=port.name||port.data;
    if(!ctx.native||SF.traceAdapter?.readonly()){
      const channel=worker(),abort=()=>channel.close();
      signal?.addEventListener('abort',abort,{once:true});
      try{
        const trace=ctx.native?await n.range(pins,0,undefined,signal):w.source.snapshot(pins);
        if(ctx.native){
          if(BigInt(n.active().progress.last)>BigInt(Number.MAX_SAFE_INTEGER))throw Error('外部读取器的写入跟踪需要精确时间范围');
          for(const sig of trace.signals)sig.net.at=Float64Array.from(sig.net.ticks,Number);
          trace.from+=Number(ctx.base);trace.to+=Number(ctx.base);
        }
        const data=await channel.request('port',{trace,port});
        if(signal?.aborted||ctx.id!==w.info().id)throw stale();
        return {...local(channel,data,label,'write'),port};
      }catch(e){channel.close();throw e;}
      finally{signal?.removeEventListener('abort',abort);}
    }
    const active=n.active();
    const id=name=>{
      const signal=active.byName.get(name);if(!signal)throw Error('未找到信号 '+name);return signal.id;
    };
    const {revision,version,id:session}=active,events=new window.__TAURI__.core.Channel();
    events.onmessage=t=>progress?.(Number(BigInt(t)-active.first),Number(BigInt(active.progress.last)-active.first));
    const fields={sampling:{clock:id(port.clock),edge:port.edge||'rising',
      tests:[port.enable,port.ready,port.resetN].filter(Boolean).map(pin=>[id(pin),true])},
      address:id(port.address),data:id(port.data),base:String(port.base||0),mask:port.mask?id(port.mask):null};
    const current=()=>active===n.active()&&revision===active.revision&&!active.closed;
    const release=id=>invoke('trace_memory',{session,query:{task:crypto.randomUUID(),operation:'drop',version,revision,id}}).catch(()=>{});
    async function send(operation,key,params,cancel){
      if(!current()||cancel?.aborted)throw stale();
      const task=crypto.randomUUID();
      const abort=()=>invoke('trace_abort',{session,task}).catch(()=>{});
      cancel?.addEventListener('abort',abort,{once:true});
      try{
        const result=await invoke('trace_memory',{session,query:{id:key,task,operation,version,revision,...params}});
        if(!current()||cancel?.aborted){
          if(result?.id)await release(result.id);
          throw stale();
        }
        return result;
      }catch(e){if(!current()||cancel?.aborted)throw stale();throw e;}
      finally{cancel?.removeEventListener('abort',abort);}
    }
    const result=await send('build',null,{port:fields,memoryMib:n.settings().memoryMib,events},signal),m=result.info;
    return {source:'write',port,info:m,label,width:m.width,first:m.first==null?null:BigInt(m.first),last:m.last==null?null:BigInt(m.last),
      close:()=>release(result.id),
      async find(value,from,to,time,signal){
        const address=await send('find',result.id,{value,from:String(from),to:String(to),time:String(time)},signal);
        return address==null?null:BigInt(address);
      },
      async read(keys,at,prior,cancel){
        const data=await send('read',result.id,{keys:keys.map(String),time:String(at),previous:prior==null?null:String(prior)},cancel);
        return data.current.map((cell,i)=>{
          const previous=data.prior?.[i]?.value??null;
          return {address:keys[i],value:cell.value,origin:cell.value==null?'missing':'write',
            event:cell.event==null?null:BigInt(cell.event),uncertain:cell.uncertain,previous,changed:!!data.prior&&cell.value!==previous};
        });
      }};
  }
  const batchSize=model=>Math.max(1,Math.min(2048,Math.floor((4*1024**2)/model.width)));
  async function read(model,lo,hi,at,prior,signal,step){
    const list=[],total=Number(hi-lo+1n),block=batchSize(model);
    for(let start=0;start<total;start+=block){
      if(signal?.aborted)throw stale();
      const keys=Array.from({length:Math.min(block,total-start)},(_,j)=>lo+BigInt(start+j));
      const items=await model.read(keys,at,prior,signal);
      list.push(...items);step?.(start+items.length,total);
    }
    return list;
  }
  SF.memorySource={worker,direct,fromPort,imported,batchSize,read};
})(window.SF);
