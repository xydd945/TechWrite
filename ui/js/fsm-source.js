(function(SF){
  'use strict';
  const w=SF.scope,n=SF.traceNative;
  const abort=()=>new DOMException('状态索引已关闭','AbortError');
  async function open(pin,definition,threshold,signal,progress){
    const context=w.info(),source=context.signals.find(s=>s.name===pin);
    if(!source)throw Error('波形中没有 '+pin);
    const worker=new Worker('js/fsm-worker.js'),pending=new Map();
    let uid=0,ended=false;
    function close(err=abort()){
      worker.terminate();ended=true;
      for(const job of pending.values())job.reject(err);
      pending.clear();
    }
    worker.onmessage=({data:{id,data,error}})=>{
      const p=pending.get(id);if(!p)return;
      pending.delete(id);
      if(error)p.reject(Error(error));else p.resolve(data);
    };
    worker.onmessageerror=()=>close(Error('状态机数据传输错误'));
    worker.onerror=e=>close(Error(e.message||'状态分析线程中断'));
    const stop=()=>close();
    signal.addEventListener('abort',stop,{once:true});
    function request(op,args,transfer=[]){
      if(ended||signal.aborted||context.id!==w.info().id)return Promise.reject(abort());
      const id=++uid;
      return new Promise((resolve,reject)=>{
        pending.set(id,{resolve,reject});
        try{worker.postMessage({id,op,args},transfer);}catch(e){pending.delete(id);reject(e);}
      });
    }
    try{
      await request('start',{definition,width:source.bits,threshold});
      let until=BigInt(Math.round(context.to));
      if(context.native){
        const state=n.active();until=BigInt(state.progress.last);
        for await(const section of n.raw([pin],state.first,until,signal,state)){
          const input=section.signals[0],{at,ticks}=input.net;
          await request('next',{signal:input},[at.buffer,ticks.buffer]);
          progress?.(Number(section.end-state.first),Number(until-state.first));
        }
      }else{
        const input=w.snapshot([pin]).signal(pin);
        await request('next',{signal:input});
      }
      const summary=await request('finish',{until});
      return {pin,definition,threshold,summary,byCode:new Map(definition.states.map(x=>[SF.traceData.bits(BigInt(x.code),source.bits),x.name])),
        append:async list=>request('append',{list}),
        time:time=>request('time',{time}),anomaly:index=>request('anomaly',{index}),get:index=>request('get',{index}),close:stop};
    }catch(e){close();throw e;}
  }
  SF.fsmSource={open};
})(window.SF);
