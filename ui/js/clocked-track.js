/* Paged, clock-qualified transactions. Directory entries are proportional
   to batches. Keep columns packed and materialize records only on demand. */
(function(SF){
  'use strict';
  const td=SF.traceData;
  function config(spec){
    if(spec.next?.id||!['axis','csr'].includes(spec.protocol))return null;
    const {mapping:m,protocol}=spec;
    const gates=protocol==='csr'?['wr']:['tvalid','tready'];
    if(m.reset_n)gates.push('reset_n');
    const outputs=protocol==='csr'?['data','addr','strb']:['tdata','tkeep','tstrb','tlast','tid','tdest','tuser'];
    if(!m.clk||gates.some(k=>!m[k]))return null;
    return {clock:m.clk,edge:spec.options?.edge||'rising',tests:gates.map(k=>[m[k],true]),
      names:outputs.map(k=>m[k]).filter(Boolean)};
  }
  function row(spec,chunk,i){
    return SF.bus.beat(spec,chunk.at[i],role=>{
      const net=chunk.nets.get(spec.mapping[role]);
      return net?SF.traceWire.word(net,i):null;
    });
  }
  function lower(parts,t,key){
    let left=0,right=parts.length;
    while(left<right){const mid=Math.floor((left+right)*.5);if(parts[mid][key]<t)left=mid+1;else right=mid;}
    return left;
  }
  // Filter results keep contiguous matches as spans and partially matching
  // blocks as small relative index vectors, including for multi-million hits.
  function subset(){
    let length=0;
    const blocks=[];
    function add(part,indices){
      if(!indices.length)return;
      blocks.push({offset:part.offset,end:part.offset+part.count-1,before:length,last:length+indices.length-1,
        hits:indices.length===part.count?null:indices});
      length+=indices.length;
    }
    function at(i){
      const b=blocks[lower(blocks,i,'last')];
      return !b||i<0?undefined:b.offset+(b.hits?b.hits[i-b.before]:i-b.before);
    }
    function rank(i){
      const b=blocks[lower(blocks,i,'end')];
      if(!b||i<b.offset)return -1;
      if(!b.hits)return b.before+i-b.offset;
      const j=td.lower(b.hits,i-b.offset);
      return b.hits[j]===i-b.offset?b.before+j:-1;
    }
    return {at,rank,add,get length(){return length;}};
  }
  async function open(spec,signal,task,refresh,error){
    const query=config(spec);
    if(!query)return null;
    const sampler=SF.traceSampling.prepare(query);
    const directory=await sampler.directory(signal,(processed,total)=>task?.update({stage:'扫描有效传输',processed,total,unit:'刻度'}));
    const {parts,count}=directory;
    if(!sampler.valid(signal))throw new DOMException('解码已取消','AbortError');
    if(parts.length<=1&&count<=256){
      const data=count?await sampler.read(parts[0],signal):null;
      return {eager:Array.from({length:count},(_,i)=>row(spec,data,i))};
    }
    const cache=new Map(),pending=new Map(),indices=new Map(),failures=new Set();
    let retained=0,timelineBytes=0,refreshing=false,disposed=false;
    let queue=[],inflight=0;
    const weights=chunk=>chunk.bytes+chunk.at.byteLength*chunk.nets.size;
    const valid=()=>!disposed&&sampler.valid(signal);
    function notify(){
      if(refreshing||!valid())return;
      refreshing=true;requestAnimationFrame(()=>{refreshing=false;if(valid())refresh();});
    }
    function remember(part,data){
      if(!valid())return;
      const cost=weights(data);
      while(cache.size&&(cache.size>=32||retained+cost>12*1024**2)){
        const id=cache.keys().next().value;
        retained-=weights(cache.get(id));cache.delete(id);
      }
      cache.set(part.id,data);retained+=cost;
      if(!indices.has(part.id)){
        const bytes=data.at.byteLength;
        while(indices.size&&timelineBytes+bytes>12*1024**2){
          const key=indices.keys().next().value;
          timelineBytes-=indices.get(key).byteLength;indices.delete(key);
        }
        // Do not retain the full response buffer after evicting the page.
        indices.set(part.id,data.at);timelineBytes+=bytes;
      }
    }
    function load(part){
      if(!part||!valid())return Promise.reject(new DOMException('采样已取消','AbortError'));
      const id=part.id;
      const cached=cache.get(id);
      if(cached){cache.delete(id);cache.set(id,cached);return Promise.resolve(cached);}
      if(pending.has(id))return pending.get(id);
      const result=sampler.read(part,signal).then(data=>{
        if(!valid())throw new DOMException('采样已取消','AbortError');
        remember(part,data);notify();return data;
      }).catch(e=>{
        if(valid()){failures.add(id);error(e);}
        throw e;
      }).finally(()=>pending.delete(id));
      pending.set(id,result);return result;
    }
    function pump(){
      while(valid()&&queue.length&&inflight<2){
        const part=queue.shift();
        if(failures.has(part.id)||cache.has(part.id)||pending.has(part.id))continue;
        inflight++;
        load(part).catch(()=>{}).finally(()=>{inflight--;pump();});
      }
    }
    const partFor=i=>i>=0&&i<count?parts[lower(parts,i+1,'limit')]:null;
    for(const p of parts)p.limit=p.offset+p.count;
    const get=i=>{
      const part=partFor(i);
      if(!part)return;
      const data=cache.get(part.id);
      if(!data){
        if(!pending.has(part.id)&&!failures.has(part.id)&&valid()){
          if(!queue.includes(part))queue.unshift(part);
          pump();
        }
        return;
      }
      return row(spec,data,i-part.offset);
    };
    async function read(i){
      const part=partFor(i);if(!part)return;
      const chunk=await load(part);
      return row(spec,chunk,i-part.offset);
    }
    function visible(a,b,dx){
      const groups=[],cellWidth=3/dx;
      let previous=-1,group;
      const requested=[];
      function hit(i,start,n,data){
        const cell=Math.floor((start-a)/cellWidth);
        if(group&&cell===previous){group.count+=n;return;}
        previous=cell;
        group={i,count:n,start,r:data?row(spec,data,i-partFor(i).offset):null};
        groups.push(group);
      }
      for(let k=lower(parts,a,'to');k<parts.length;k++){
        const p=parts[k];if(p.from>b)break;
        const data=cache.get(p.id),times=indices.get(p.id)||data?.at;
        // Within one subpixel cluster the first exact hit and its count
        // suffice. Activating it always fetches the original fields.
        if(p.from>=a&&p.to<=b&&p.to-p.from<=cellWidth){
          hit(p.offset,p.from,p.count,data);continue;
        }
        if(!times){
          hit(p.offset,Math.max(p.from,a),p.count,null);requested.push(p);
          groups.at(-1).loading=true;
          continue;
        }
        const last=td.upper(times,b);
        for(let j=td.lower(times,a);j<last;){
          const start=times[j],until=a+(Math.floor((start-a)/cellWidth)+1)*cellWidth;
          const next=Math.min(last,Math.max(j+1,td.lower(times,until)));
          hit(p.offset+j,start,next-j,data);j=next;
        }
        if(!data&&(p.to-p.from)*dx>20*Math.min(p.count,Math.max(1,last-td.lower(times,a))))requested.push(p);
      }
      queue=requested;
      pump();return groups;
    }
    signal.addEventListener('abort',()=>{disposed=true;queue=[];cache.clear();indices.clear();},{once:true});
    return {length:count,get,read,visible,find,valid,
      stats:()=>({...sampler.stats(),blocks:parts.length,bytes:retained+timelineBytes,elapsed:directory.elapsed,pages:cache.size})};
    async function find(criteria,abort,progress){
      const result=subset();
      const worker=new Worker('js/protocol-filter.js');
      let rejectPending=null;
      const failure=()=>new DOMException('筛选已取消','AbortError');
      const cancel=()=>{worker.terminate();rejectPending?.(failure());};
      signal.addEventListener('abort',cancel,{once:true});abort.addEventListener('abort',cancel,{once:true});
      try{
        for(const part of parts){
          if(abort.aborted||!valid())throw failure();
          const reusable=cache.get(part.id);
          const page=reusable||await sampler.read(part,abort);
          if(abort.aborted||!valid())throw failure();
          const indices=await new Promise((resolve,reject)=>{
            rejectPending=reject;
            worker.onmessage=e=>e.data.error?reject(Error(e.data.error)):resolve(e.data.indices);
            worker.onerror=e=>reject(Error(e.message||'事务筛选出错'));
            const transfer=reusable?[]:[...new Set([...page.nets.values()].flatMap(net=>[net.at.buffer,net.values.buffer]))];
            worker.postMessage({spec,criteria,page},transfer);
          });
          rejectPending=null;
          result.add(part,indices);
          progress?.(part.limit,count);
        }
        return result;
      }finally{
        signal.removeEventListener('abort',cancel);abort.removeEventListener('abort',cancel);worker.terminate();
      }
    }
  }
  SF.clockedTrack={open,config,row,subset};
})(globalThis.SF);
