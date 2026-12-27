/* Digital VCD reader. Keep a sparse transition index per identifier,
   including shared identifiers with multiple names in different scopes. */
(function(root){
  'use strict';
  function parser(){
    const signals=[],nets=new Map(),scope=[],times=[0],names=new Set();
    let stamp=0,unit='tick',seconds=0,command='',args=[],bus='';
    function directive(){
      if(command==='$scope')scope.push(args[1]);
      if(command==='$upscope')scope.pop();
      if(command==='$timescale'){
        unit=args.join('');
        const m=/^(\d+)([fpnum]?s)$/i.exec(unit);
        if(m)seconds=Number(m[1])*({s:1,ms:1e-3,us:1e-6,ns:1e-9,ps:1e-12,fs:1e-15})[m[2].toLowerCase()];
      }
      if(command!=='$var'||/^(real|real(time)?|string|event|shortreal)$/.test(args[0]))return;
      const [,raw,id,name,...slice]=args,bits=Number(raw);
      if(!id||!name||!Number.isSafeInteger(bits)||bits<=0)throw Error('VCD 信号声明无效');
      let net=nets.get(id);
      if(!net)nets.set(id,net={at:[],values:[]});
      const base=[...scope,name].join('.')+(bits===1?slice.join(''):'');
      let label=base,n=1;
      while(names.has(label))label=base+'_'+(++n);
      names.add(label);
      const dimensions=[...slice.join('').matchAll(/\[(-?\d+):(-?\d+)\]/g)].map(m=>[+m[1],+m[2]]);
      signals.push({name:label,bits,net,dir:'trace',scope:scope.join('.'),reference:name,dimensions});
    }
    function put(id,value){
      const net=nets.get(id);if(!net)return;
      const i=net.at.length-1;
      if(net.at[i]===stamp)net.values[i]=value;
      else if(net.values[i]!==value){net.at.push(stamp);net.values.push(value);}
    }
    function token(t){
      if(command){
        if(t==='$end'){directive();command='';args=[];}
        else if(command==='$scope'||command==='$var'||command==='$timescale')args.push(t);
        return;
      }
      if(bus){if(bus!=='-')put(t,bus);bus='';return;}
      if(t[0]==='$'){
        if(!/^\$(?:dumpvars|dumpon|dumpoff|dumpall|end)$/.test(t))command=t;
      }else if(t[0]==='#'){
        const time=Number(t.slice(1));
        if(!Number.isSafeInteger(time)||time<stamp)throw Error('VCD 时间戳必须单调且在精确整数范围内');
        if(time>stamp)times.push(time);
        stamp=time;
      }else if(/^[01xz]/i.test(t))put(t.slice(1),t[0].toLowerCase());
      else if(/^b[01xz]+$/i.test(t))bus=t.slice(1).toLowerCase();
      else if(/^[rs]/i.test(t))bus='-';
    }
    let tail='';
    return {feed(text){
      text=tail+text;
      const rx=/\S+/g;let match;
      tail='';
      while((match=rx.exec(text))){
        if(rx.lastIndex===text.length){tail=match[0];break;}
        token(match[0]);
      }
    },finish(){
      if(tail)token(tail);
      if(bus||command||!signals.length)throw Error('文件不完整或未找到数字信号');
      return {signals,times,seconds,unit};
    }};
  }
  function index(list,t){
    let a=0,b=list.length;
    while(a<b){const m=(a+b)>>>1;if(list[m]<=t)a=m+1;else b=m;}
    return a-1;
  }
  const four='01xz';
  function raw(net,i){
    if(i<0)return 'x';
    if(net.packed)return root.SF.traceWire.word(net,i);
    const value=net.values[i];
    return typeof value==='number'?four[value]:value||'x';
  }
  // Convert bit nets to transferable storage in the reader worker. Preserve
  // aliases, exact timestamps and all four values; never resample the trace.
  function transfer(data){
    const buffers=[],seen=new Set();
    const pack=array=>{
      const out=Float64Array.from(array);
      buffers.push(out.buffer);
      return out;
    };
    data.times=pack(data.times);
    for(const sig of data.signals){
      const net=sig.net;
      if(!net||seen.has(net))continue;
      seen.add(net);
      net.at=pack(net.at);
      if(sig.bits===1&&net.values.every(s=>s.length===1)){
        const values=new Uint8Array(net.values.length);
        let toggles=true;
        for(let i=0;i<values.length;i++){
          values[i]=four.indexOf(net.values[i]);
          if(values[i]>1||values[i]===values[i-1])toggles=false;
        }
        net.values=values;net.toggles=toggles;
        buffers.push(values.buffer);
      }
    }
    return buffers;
  }
  function word(sig,t){
    const s=raw(sig.net,index(sig.net.at,t));
    return s.slice(-sig.bits).padStart(sig.bits,/[xz]/.test(s[0])?s[0]:'0');
  }
  function atBit(net,i,bit){
    if(net.packed)return root.SF.traceWire.bit(net,i,bit);
    const s=raw(net,i),p=s.length-1-bit;
    return p>=0?s[p]:/[xz]/.test(s[0])?s[0]:'0';
  }
  // Iterate only changes intersecting [a,b], including the value at a.
  function runs(sig,a,b,visit){
    const net=sig.net;
    let i=index(net.at,a);
    for(let t=a;t<b;i++){
      const end=Math.min(b,net.at[i+1]??b);
      visit(t,end,raw(net,i),i);
      t=end;
    }
  }
  function bitPath(sig,bit,a,b,x,dx,hi,lo,dpr=1){
    const net=sig.net,times=net.at;
    const pos=t=>(x+(t-a)*dx).toFixed(2);
    const y=v=>v==='1'?hi:lo;
    let i=index(times,a),v=atBit(net,i,bit),known=v==='1'||v==='0';
    let d=known?'M'+pos(a)+' '+y(v):'';
    const end=index(times,b);
    const scale=dx*Math.max(1,dpr);
    // If a physical pixel contains multiple edges of a binary clock, draw
    // its complete vertical extent and keep the exact value on either side.
    // No unknown or high-impedance span is ever skipped by this fast path.
    while(++i<=end){
      const time=times[i],next=atBit(net,i,bit);
      if(next===v)continue;
      if(known)d+=' H'+pos(time);
      if(next==='0'||next==='1'){
        d+=known?' V'+y(next):' M'+pos(time)+' '+y(next);
        v=next;known=true;
        if(net.toggles && bit===0 && i+2<=end && (times[i+2]-time)*scale<1){
          const boundary=a+(Math.floor((time-a)*scale)+1)/scale;
          let last=i;
          if(boundary>times[i+2])last=Math.min(end,index(times,boundary));
          if(last>i&&times[last]>=boundary)last--;
          if(last>i){
            const final=atBit(net,last,0);
            d+=' H'+pos(times[last])+(final!==v?' V'+y(final):'');
            v=final;i=last;
          }
        }
      }else{known=false;v=next;}
    }
    if(known)d+=' H'+pos(b);
    return d;
  }
  function read(sig,t){
    const slot=index(sig.net.at,t);
    if(sig.last===slot)return sig.value;
    const s=raw(sig.net,slot),pad=/[xz]/.test(s[0])?null:0;
    sig.last=slot;
    return sig.value=Array.from({length:sig.bits},(_,i)=>i>=s.length?pad:s[s.length-i-1]==='0'?0:s[s.length-i-1]==='1'?1:null);
  }
  function ticks(v,w){
    const span=Math.max(1,v.b-v.a),raw=span/Math.max(1,w/85);
    const base=10**Math.floor(Math.log10(raw));
    const stride=Math.max(1,[1,2,5,10].find(k=>k*base>=raw)*base);
    const ticks=[];
    for(let i=0;i<=w+1;i++){
      const t=(Math.ceil(v.a/stride)+i)*stride;
      if(t>v.b)break;
      ticks.push({x:(t-v.a)*w/span,label:String(t)});
    }
    return {ticks};
  }
  // A time index is already a dense numeric vector. Allocate a row only
  // when an editor needs it and retain only lanes with actual overrides.
  class Point {
    constructor(owner,index){this.owner=owner;this.index=index;}
    get t(){return this.owner.times[this.index];}
    get v(){return this.owner.patches.get(this.index);}
    set v(values){
      if(values===undefined)this.owner.patches.delete(this.index);
      else this.owner.patches.set(this.index,values);
    }
  }
  class Timeline {
    constructor(times){this.times=times;this.patches=new Map();}
    get length(){return this.times.length;}
    at(i){
      if(i<0)i+=this.length;
      return i<0||i>=this.length?undefined:new Point(this,i);
    }
    *[Symbol.iterator](){for(let i=0;i<this.length;i++)yield this.at(i);}
    forEach(fn){for(let i=0;i<this.length;i++)fn(this.at(i),i);}
    map(fn){return Array.from(this,fn);}
    slice(a=0,b=this.length){
      if(a<0)a=Math.max(0,a+this.length);
      if(b<0)b+=this.length;
      const out=[];
      for(let i=a;i<Math.min(this.length,b);i++)out.push(this.at(i));
      return out;
    }
    visitEdits(fn){
      for(const [i,values] of this.patches){
        fn(this.at(i),i);
        if(!values.some(v=>v!==undefined))this.patches.delete(i);
      }
    }
  }
  const api={parser,index,read,ticks,word,raw,bitPath,runs,transfer,Timeline};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else if(root.document)root.SF.vcd=api;
  else root.onmessage=async e=>{
    try{
      const p=parser(),reader=e.data.stream().getReader(),decoder=new TextDecoder();
      let bytes=0,last=0;
      while(true){
        const {value,done}=await reader.read();
        if(done)break;
        bytes+=value.byteLength;p.feed(decoder.decode(value,{stream:true}));
        const now=performance.now();
        if(now-last>=105){last=now;root.postMessage({phase:'读取并解析',bytes});}
      }
      p.feed(decoder.decode());
      root.postMessage({phase:'整理列数据',bytes});
      const trace=p.finish(),buffers=transfer(trace);
      root.postMessage(trace,buffers);
    }catch(err){root.postMessage({error:err.message||String(err)});}
  };
})(globalThis);
