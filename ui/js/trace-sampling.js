/* Versioned, projected clock sampling. Directory and count queries pass
   no raw signal arrays through IPC. The same reader backs transactions,
   cursor measurements and conditional spectra. */
(function(SF){
  'use strict';
  const {traceWire:wire}=SF;
  const cancelled=()=>new DOMException('采样已取消','AbortError');
  const rawBuffer=v=>v instanceof ArrayBuffer?v:v.buffer instanceof ArrayBuffer?
    v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength):Uint8Array.from(v).buffer;
  function directory(data,base){
    const view=new DataView(data);
    const word=offset=>view.getBigUint64(offset,true);
    const n=view.getUint32(4,true);
    if(view.getUint32(0)!==0x44574931||data.byteLength!==16+n*24)throw Error('采样目录不完整');
    let count=0,tail=null;
    const parts=[];
    for(let i=0;i<n;i++){
      const p=16+i*24,start=word(p),end=word(p+8),length=Number(word(p+16));
      if(start>end||tail!=null&&start<=tail||!length||!Number.isSafeInteger(count+length))throw Error('采样批次顺序错误');
      parts.push({start,end,from:Number(start-base),to:Number(end-base),count:length,offset:count,id:i});
      count+=length;tail=end;
    }
    return {parts,count,elapsed:Number(word(8))/1000,received:data.byteLength};
  }
  function prepare({clock,edge='rising',period,tests=[],excludeStart=false,names=[],from,to},s=SF.traceNative.active()){
    if(!s)throw Error('未打开本地波形');
    const {revision,base}=s;
    const id=name=>{
      const signal=s.byName.get(name);
      if(!signal)throw Error('找不到原始信号 '+name);
      return signal.id;
    };
    const step=t=>typeof t==='bigint'||typeof t==='string'?BigInt(t):base+BigInt(Math.round(t));
    const a=from==null?s.first:step(from),b=to==null?BigInt(s.progress.last):step(to);
    const input={clock:clock?id(clock):null,edge,period:period??null,tests:tests.map(([name,value])=>[id(name),!!value]),excludeStart};
    const signals=Array.from(new Set(names.map(id)));
    const valid=signal=>!signal?.aborted&&!s.closed&&s===SF.traceNative.active()&&s.revision===revision&&s.base===base;
    let received=0,calls=0;
    async function request(method,signal,part,progress){
      if(!valid(signal))throw cancelled();
      const task=crypto.randomUUID();
      const cancel=()=>(SF.traceRemote?.route||SF.api.invoke)('trace_abort',{task,session:s.id}).catch(()=>{});
      signal?.addEventListener('abort',cancel,{once:true});
      const events=progress?new window.__TAURI__.core.Channel():null;
      if(events)events.onmessage=value=>{
        if(valid(signal))progress(Number(BigInt(value)-a),Number(b-a));
      };
      const query={method,task,input,signals,version:s.version,revision,
        from:String(part?.start??a),to:String(part?.end??b)};
      try{
        const data=rawBuffer(await (SF.traceRemote?.route||SF.api.invoke)('trace_sample',{session:s.id,query,events}));
        if(!valid(signal))throw cancelled();
        received+=data.byteLength;calls++;
        if(method==='count')return new DataView(data).getBigUint64(0,true);
        if(method==='directory')return directory(data,base);
        const result=wire.decode(data,base);
        if(result.from!==(part?.start??a)||result.to!==(part?.end??b))throw Error('收到旧的采样批次');
        const nets=new Map();
        for(const [key,net] of result.columns){
          if(part&&net.at.length!==part.count)throw Error('采样与索引不一致，请重新解析');
          nets.set(s.signals[key].name,net);
        }
        if(nets.size!==signals.length)throw Error('采样字段缺失');
        return {nets,bytes:result.bytes,at:nets.values().next().value?.at||[],elapsed:result.queryMs};
      }catch(err){if(!valid(signal))throw cancelled();throw err;}
      finally{signal?.removeEventListener('abort',cancel);if(events)events.onmessage=()=>{};}
    }
    return {valid,directory:(sig,progress)=>request('directory',sig,null,progress),
      count:sig=>request('count',sig),read:(part,sig)=>request('page',sig,part),
      stats:()=>({received,calls}),base};
  }
  SF.traceSampling={prepare,directory};
})(window.SF);
