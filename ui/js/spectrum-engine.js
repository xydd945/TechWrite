/* Data acquisition and RustFFT transport. Handle count and geometry
   queries independently so a spectrum can be detached or zoomed without
   re-reading samples or copying every bin to WebView2. */
(function(SF){
  'use strict';
  const invoke=SF.traceRemote?.route||SF.api.invoke,w=SF.scope,sd=SF.sampleData;
  const taskAbort=()=>new DOMException('分析已取消','AbortError');
  const budget=()=>SF.traceNative.settings().memoryMib;
  const release=async id=>{if(id)await invoke('trace_spectrum_drop',{id}).catch(()=>{});};
  function numeric(value){
    const data=value instanceof ArrayBuffer?value:value.buffer instanceof ArrayBuffer?
      value.buffer.slice(value.byteOffset,value.byteLength+value.byteOffset):Uint8Array.from(value).buffer;
    return new Float64Array(data);
  }
  async function query(id,lo,hi,pixels=0){
    const raw=numeric(await invoke('trace_bins',{id,lo,hi,pixels}));
    if(!pixels&&raw.length!==hi-lo||pixels&&raw.length%2)throw Error('频谱数据长度不符');
    return raw;
  }
  async function point(result,hz){
    const {first,step}=result.info;
    const i=Math.round((hz-first)/step);
    if(i<0||i>=result.bins)return null;
    const [amplitude]=await query(result.id,i,i+1);
    return {i,amplitude,hz:first+i*step};
  }
  function decodeInWorker(trace,config,options,signal,progress){
    return new Promise((resolve,reject)=>{
      const worker=new Worker('js/sample-worker.js',{name:'ADC input'});
      function cancel(){finish(taskAbort());}
      function finish(e,result){
        worker.terminate();signal.removeEventListener('abort',cancel);
        if(e)reject(e);else resolve(result);
      }
      if(signal.aborted){cancel();return;}
      signal.addEventListener('abort',cancel,{once:true});
      worker.onerror=e=>finish(Error(e.message||'采样线程异常'));
      worker.onmessage=({data})=>{
        if(data.at!=null)progress(data.at);
        else if(data.error)finish(Error(data.error));
        else finish(null,data);
      };
      try{worker.postMessage({trace,config,options});}catch(e){finish(e);}
    });
  }
  function bindCondition(spec,signals){
    const sampling={...spec.sampling,tests:(spec.sampling.tests||[]).map(([name,v])=>[name,!!v])};
    const clock=sampling.clock||null;
    if(clock&&signals.find(s=>s.name===clock)?.bits!==1)throw Error('请选择一位时钟');
    if(!clock&&!(Number.isSafeInteger(sampling.period)&&sampling.period>=1))throw Error('请填写正整数间隔');
    if(!['rising','falling','both'].includes(sampling.edge||'rising'))throw Error('边沿条件无效');
    if(!spec.channels?.length)throw Error('请指定采样信号');
    return {...sampling,clock,period:clock?null:sampling.period};
  }
  async function compute(input,signal,task){
    const stamp=performance.now(),rev=w.revision();
    const {settings}=input;
    if(!Number.isFinite(settings.rate)||settings.rate<=0)throw Error('请填写正确的 ADC 采样率');
    if(!Number.isSafeInteger(settings.length)||settings.length<0)throw Error('FFT 点数无效');
    const memoryMib=budget();
    if(sd.estimate(settings.length)>memoryMib*1048576)throw Error('FFT 点数超出内存预算，可在波形缓存设置中调整');
    const ctx=w.info(),kind=input.samples?'samples':SF.traceAdapter?.readonly()?'reader':ctx.native?'file':'simulation';
    const session=kind==='file'?ctx.native:'samples',id=crypto.randomUUID();
    const options={task:id,session,settings,memoryMib,complex:input.samples?input.complex===true:input.channels?.length===2};
    let inputBytes=0,last=null,signalTask;
    const cancel=()=>invoke('trace_abort',{session,task:id}).catch(()=>{});
    if(signal.aborted)throw taskAbort();
    signal.addEventListener('abort',cancel,{once:true});
    const progress=t=>task?.update({stage:'条件采样',unit:'刻度',processed:Number(BigInt(t)-BigInt(input.from)),total:Number(BigInt(input.to)-BigInt(input.from))});
    try{
      let frame,events;
      if(input.samples){
        if(input.samples.length/(input.complex?2:1)>memoryMib*16384)throw Error('请检查分析内存预算或缩短区间');
        frame=sd.frame(input.samples,options);
      }else{
        const sampling=bindCondition(input,ctx.signals),channels=input.channels;
        if(kind==='file'){
          const native=SF.traceNative.active();
          const key=name=>{
            const signal=native.byName.get(name);
            if(!signal)throw Error('当前文件中找不到 '+name);
            return signal.id;
          };
          const source={revision:native.revision,version:native.version,from:String(input.from),to:String(input.to),
            sampling:{...sampling,clock:sampling.clock?key(sampling.clock):null,tests:sampling.tests.map(([name,value])=>[key(name),value])},
            channels:channels.map(ch=>({...ch,id:key(ch.name)}))};
          events=new window.__TAURI__.core.Channel();
          events.onmessage=t=>{if(!signal.aborted)progress(t);};
          frame={...options,source,events};
        }else{
          const names=new Set([sampling.clock,...sampling.tests.map(x=>x[0]),...channels.map(c=>c.name)].filter(Boolean));
          const config={...input,sampling,memoryMib};
          let trace;
          if(kind==='reader'){
            const start=BigInt(input.from),end=BigInt(input.to);
            if(end-start>BigInt(Number.MAX_SAFE_INTEGER))throw Error('请缩短外部采样的时间区间');
            trace=await SF.traceNative.range([...names],start,end,signal);
            for(const sig of trace.signals){
              sig.net.at=Float64Array.from(sig.net.ticks,t=>Number(t-start));
            }
            config.from=trace.from=0;config.to=trace.to=Number(end-start);
          }else trace=w.source.snapshot([...names]);
          const prepared=await decodeInWorker(trace,config,options,signal,kind==='reader'?t=>progress(BigInt(input.from)+BigInt(t)):progress);
          signalTask=prepared;frame=prepared.data;
        }
      }
      if(signal.aborted)throw taskAbort();
      inputBytes=frame.byteLength||0;
      const submit=performance.now();
      if(kind!=='file')task?.update({stage:'计算频谱',processed:0,total:null},true);
      last=await invoke('trace_spectrum',frame);
      if(signal.aborted||kind!=='samples'&&(ctx.id!==w.info().id||rev!==w.revision())){await release(last.id);throw taskAbort();}
      if(last.id!==id)throw Error('频谱响应与任务不匹配');
      if(input.channels?.some(s=>s.width>53&&s.encoding!=='float'))last.info.precision=true;
      return {...last,source:kind,config:input.samples?null:input,
        title:input.name||input.channels?.map(c=>c.name).join(' + j·')||'外部采样',
        timing:{inputBytes,sampleMs:signalTask?.sampleMs,packMs:signalTask?.packMs,
          prepareMs:submit-stamp,hostRoundtripMs:performance.now()-submit,totalMs:performance.now()-stamp}};
    }catch(e){
      if(signal.aborted)throw taskAbort();
      throw Error(SF.lab.reason(e));
    }finally{signal.removeEventListener('abort',cancel);}
  }
  async function* exportCsv(result,signal,progress){
    yield 'bin,frequency_hz,amplitude,db_re_1\r\n';
    const {step,first}=result.info;
    for(let lo=0;lo<result.bins;lo+=8192){
      if(signal?.aborted)throw taskAbort();
      const hi=Math.min(result.bins,lo+8192);
      const data=await query(result.id,lo,hi);
      let lines='';
      for(let i=0;i<data.length;i++){
        const value=data[i];
        lines+=[lo+i,first+(lo+i)*step,value,value>0?20*Math.log10(value):''].join(',')+'\r\n';
      }
      if(signal?.aborted)throw taskAbort();
      yield lines;
      progress?.(hi,result.bins);
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  SF.spectralEngine={compute,release,query,point,exportCsv};
})(window.SF);
