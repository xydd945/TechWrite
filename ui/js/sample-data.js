/* Numeric conversion and clock qualification for simulation recordings,
   widget samples and portable worker tests. No generated code. */
(function(root,make){
  if(typeof module==='object'&&module.exports)module.exports=make(require('./trace-data'));
  else root.SF.sampleData=make(root.SF.traceData);
})(globalThis,function(td){
  'use strict';
  function channel(signals,name,slice='',encoding='unsigned',fraction=0){
    const s=signals.find(s=>s.name===name);if(!s)throw Error('找不到信号 '+name);
    const text=String(slice||'').trim();
    const m=/^\[?(\d+)(?::(\d+))?\]?$/.exec(text);
    if(text&&!m)throw Error('位选请填写 15:0 或 7');
    const msb=m?Number(m[1]):s.bits-1,lsb=m?Number(m[2]??m[1]):0,width=msb-lsb+1;
    if(msb>=s.bits||width<=0)throw Error('位段超出范围');
    if(!Number.isInteger(fraction)||fraction<0||fraction>width)throw Error('请检查小数位数');
    if(!['unsigned','signed','float'].includes(encoding))throw Error('数值编码无效');
    if(encoding==='float'&&(fraction||![32,64].includes(width)))throw Error('浮点位段应为 32 或 64 位');
    return {id:s.id,name,lsb,width,encoding,fraction};
  }
  const buf=new DataView(new ArrayBuffer(8));
  function value(bits,ch){
    const text=bits.slice(bits.length-ch.lsb-ch.width,bits.length-ch.lsb);
    if(!text||!/^[01]+$/.test(text))throw Error('采样中存在 X 或 Z');
    if(ch.encoding==='float'){
      let v;
      if(ch.width===32){buf.setUint32(0,parseInt(text,2));v=buf.getFloat32(0);}
      else{buf.setBigUint64(0,BigInt('0b'+text));v=buf.getFloat64(0);}
      if(!Number.isFinite(v))throw Error('采样中含 NaN 或无穷值');
      return v;
    }
    return td.number(text,ch.encoding==='signed')*2**-ch.fraction;
  }
  // Quoted hierarchical paths support generated names, brackets and escaped
  // RTL names. An arbitrary Boolean formula may also be bound as a virtual pin.
  function conditions(text,signals){
    const t=String(text||'').trim();if(!t)return [];
    const predicates=[],token=/\s*(!?)\s*(?:"([^"\r\n]+)"|([$\w.:\[\]/-]+))\s*(&&|&|$)/gy;
    while(token.lastIndex<t.length){
      const m=token.exec(t);if(!m||m[4]&&token.lastIndex===t.length)throw Error('采样条件示例：valid && ready && !stall');
      const key=m[2]||m[3],pin=signals.find(s=>s.name===key);
      if(!pin||pin.bits!==1)throw Error(key+' 必须是已记录的一位条件信号');
      predicates.push([key,!m[1]]);
    }
    return predicates;
  }
  function* schedule(index,input,from,to){
    if(input.clock){
      yield*td.edges(index.signal(input.clock),input.edge||'rising',from,to);return;
    }
    if(!(input.period>0&&Number.isSafeInteger(input.period)))throw Error('采样间隔应为正整数刻度');
    for(let t=from;t<=to;){
      yield t;
      const left=t;t+=input.period;
      if(t<=left)throw Error('时间超出精确采样范围');
    }
  }
  function prepare(trace,config,progress){
    const {sampling,channels,settings}=config,index=td.index(trace);
    const from=Number(config.from),to=Number(config.to),parts=channels.length;
    if(![1,2].includes(parts)||to<from||to>index.to||from<index.from)throw Error('请检查采样范围');
    const max=Math.floor((config.memoryMib||128)*1048576/64);
    const limit=settings.length?Math.min(settings.length,max):max;
    let out=new Float64Array(Math.min(4096,limit)*parts),written=0,step=0,mark=0;
    for(const t of schedule(index,sampling,from,to)){
      if(++step%4096===0&&progress&&performance.now()-mark>=105){mark=performance.now();progress(t);}
      if(!sampling.tests.every(([pin,v])=>index.read(pin,t)===(v?'1':'0')))continue;
      if(written>=limit)throw Error(settings.length&&limit===settings.length?'采样多于 FFT 点数，请扩大点数或缩短区间':'采样超过分析内存预算');
      if(out.length==written*parts){const next=new Float64Array(parts*Math.min(limit,written*2));next.set(out);out=next;}
      try{for(let p=0;p<parts;p++)out[written*parts+p]=value(index.read(channels[p].name,t),channels[p]);}
      catch(e){throw Error('第 '+t+' 刻度 · '+e.message);}
      written++;
    }
    if(written<4)throw Error('有效样本不足 4 个');
    return written*parts===out.length?out:out.slice(0,written*parts);
  }
  function frame(samples,settings){
    if(!(samples instanceof Float64Array))throw Error('需要连续的双精度采样');
    const header=new TextEncoder().encode(JSON.stringify(settings));
    const begin=Math.ceil((header.byteLength+4)/8)*8;
    const data=new Uint8Array(begin+samples.byteLength);
    new DataView(data.buffer).setUint32(0,header.byteLength,true);
    data.set(header,4);data.set(new Uint8Array(samples.buffer,samples.byteOffset,samples.byteLength),begin);
    return data;
  }
  function estimate(length,count=0){
    const n=length||2**Math.ceil(Math.log2(Math.max(4,count)));
    return n*64;
  }
  function visible(info,bins,low,high){
    const max=info.first+(bins-1)*info.step;
    if(low>max||high<info.first)return null;
    const left=Math.max(0,Math.floor((low-info.first)/info.step));
    const right=Math.min(bins,Math.ceil((high-info.first)/info.step)+1);
    return right>left?[left,right]:null;
  }
  // Deterministic ADC for desktop inspection, no user files or network.
  function fixture({samples=2048,bin=117,iq=false}={}){
    const edges=[[0,0]],valid=[[0,0]],ready=[[0,0]],data=[[0,0]],quad=[[0,0]];
    let k=0,t=10;
    for(let beat=0;k<samples;beat++,t+=10){
      const v=beat%5!==0,r=beat%7!==3;
      const phase=2*Math.PI*k*bin/samples;
      const quantize=x=>BigInt.asUintN(16,BigInt(Math.round(x)));
      edges.push([t,1],[t+4,0]);valid.push([t-2,Number(v)]);ready.push([t-2,Number(r)]);
      data.push([t-2,quantize(15200*Math.cos(phase)+300*Math.cos(2*phase)+16*Math.sin(2*Math.PI*19*k/samples))]);
      if(iq)quad.push([t-2,quantize(15200*Math.sin(phase)+300*Math.sin(2*phase))]);
      if(v&&r)k++;
    }
    const signals=[td.net('adc.aclk',1,edges),td.net('adc.tvalid',1,valid),td.net('adc.tready',1,ready),td.net('adc.tdata',16,data)];
    if(iq)signals.push(td.net('adc.q',16,quad));
    return {name:'ADC · 条件采样示例',seconds:1e-9,unit:'1ns',origin:'example',signals,from:0,to:t-6};
  }
  return {prepare,channel,conditions,value,frame,estimate,fixture,visible};
});
