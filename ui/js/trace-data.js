/* Shared sparse time axis. A tick is an exact timestamp in the source
   unit. Only a source with a declared seconds/tick can report SI quantities. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF ||= {}).traceData=api;
})(globalThis,function(){
  'use strict';
  const validTime=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
  function upper(a,t){
    let lo=0,hi=a.length;
    while(lo<hi){const mid=Math.floor((lo+hi)/2);if(a[mid]<=t)lo=mid+1;else hi=mid;}
    return lo;
  }
  function lower(a,t){
    let lo=0,hi=a.length;
    while(lo<hi){const mid=Math.floor((lo+hi)/2);if(a[mid]<t)lo=mid+1;else hi=mid;}
    return lo;
  }
  function bits(value,width){
    if(!Number.isInteger(width)||width<1)throw Error('位宽必须是正整数');
    if(typeof value==='bigint'||typeof value==='number'){
      if(typeof value==='number'&&!Number.isSafeInteger(value))throw Error('请用十六进制或整数文本指定精确值');
      return BigInt.asUintN(width,BigInt(value)).toString(2).padStart(width,'0');
    }
    const s=String(value??'x').replace(/_/g,'').toLowerCase();
    if(!/^[01zx]+$/.test(s))throw Error('需要四态二进制值');
    return s.slice(-width).padStart(width,/[xz]/.test(s[0])?s[0]:'0');
  }
  function raw(sig,index){
    if(!sig||index<0)return 'x';
    if(sig.net.packed)return globalThis.SF.traceWire.word(sig.net,index);
    const n=sig.net.values[index];
    if(typeof n==='number'&&sig.bits===1)return '01xz'[n]||'x';
    return n??'x';
  }
  function word(sig,t){
    if(!sig)return null;
    const v=raw(sig,upper(sig.net.at,t)-1);
    if(typeof v==='string'&&v.length===sig.bits)return v;
    return bits(v,sig.bits);
  }
  function integer(s,signed=false){
    if(!s||/[xz]/i.test(s))return null;
    const n=BigInt('0b'+s);
    return signed?BigInt.asIntN(s.length,n):n;
  }
  function number(s,signed=false){
    if(!s||/[xz]/i.test(s))return null;
    if(s.length<53)return parseInt(s,2)-(signed&&s[0]==='1'?2**s.length:0);
    return Number(integer(s,signed));
  }
  function format(s,radix='hex'){
    if(s==null)return '—';
    if(radix==='binary'||radix==='bin')return s;
    if(radix==='ascii')return Array.from(s.padStart(Math.ceil(s.length/8)*8,'0').match(/.{8}/g)||[],
      byte=>{const c=number(byte);return c>=32&&c<=126?String.fromCharCode(c):'·';}).join('');
    if(radix==='hex'){
      const start=s.length%4||4;
      let out='';
      for(let pos=0;pos<s.length;){
        const end=pos+(pos?4:start),n=s.slice(pos,end);
        out+=/^[z]+$/i.test(n)?'Z':/[xz]/i.test(n)?'X':parseInt(n,2).toString(16).toUpperCase();pos=end;
      }
      return '0x'+out;
    }
    return integer(s,radix==='signed')?.toString()??s;
  }
  function net(name,width,samples,extra={}){
    const at=[],values=[];
    for(const [t,val] of samples){
      if(!validTime(t)||at.length&&t<at.at(-1))throw Error('时间戳必须单调递增');
      const v=bits(val,width);
      if(t===at.at(-1))values[values.length-1]=v;
      else if(v!==values.at(-1)){at.push(t);values.push(v);}
    }
    const k=name.lastIndexOf('.');
    return {name,bits:width,scope:k<0?'':name.slice(0,k),reference:name.slice(k+1),dir:'trace',net:{at,values},...extra};
  }
  function series(rows,widths,{unit='tick',seconds=0,scope='',name='采样'}={}){
    const signals=[];
    for(const [key,width] of Object.entries(widths)){
      const samples=[];
      for(const row of rows)if(Object.hasOwn(row,key))samples.push([row.t,row[key]]);
      signals.push(net(scope?scope+'.'+key:key,width,samples));
    }
    return {signals,name,seconds,unit,times:Float64Array.from(rows,r=>r.t)};
  }
  function index(data){
    if(!Array.isArray(data?.signals))throw Error('缺少信号清单');
    const signals=data.signals,lookup=new Map();
    let first=data.from??data.times?.[0]??Infinity,last=data.to??data.times?.at(-1)??0;
    for(const sig of signals){
      if(!sig?.name||lookup.has(sig.name))throw Error('信号名缺失或重复 '+sig?.name);
      if(sig.net?.at?.length*(sig.net?.stride??1)!==sig.net?.values?.length||!sig.net||!Number.isSafeInteger(sig.bits)||sig.bits<1)throw Error('波形列无效 '+sig.name);
      first=Math.min(first,sig.net.at[0]??Infinity);
      last=Math.max(last,sig.net.at.at(-1)??0);
      lookup.set(sig.name,sig);
    }
    const from=data.from??(Number.isFinite(first)?first:0),to=data.to??last;
    if(!validTime(from)||!validTime(to)||from>to)throw Error('时间轴范围无效');
    const signal=name=>{
      const item=lookup.get(name);
      if(!item)throw Error('找不到信号 '+name);
      return item;
    };
    return {signals,lookup,signal,from,to,span:to-from,seconds:data.seconds||0,unit:data.unit||'tick',data,
      read:(id,t)=>word(signal(id),t)};
  }
  // Record intervals include the first timestamp where an edge is known
  // from a predecessor. Clock measurements explicitly request (a, b].
  function* edges(sig,edge='rising',a=-Infinity,b=Infinity,inclusive=true){
    if(!sig||sig.bits!==1)throw Error('时钟或边沿源必须是 1 位信号');
    const {at}=sig.net,begin=inclusive?lower(at,a):upper(at,a),end=upper(at,b);
    for(let i=Math.max(1,begin);i<end;i++){
      const p=raw(sig,i-1),n=raw(sig,i);
      if((edge!=='falling'&&p==='0'&&n==='1')||(edge!=='rising'&&p==='1'&&n==='0'))yield at[i];
    }
  }
  function edgeCount(sig,edge,a,b){
    if(sig.net.toggles&&sig.bits===1){
      const {at}=sig.net,begin=Math.max(1,upper(at,a)),end=upper(at,b);
      if(begin>=end)return 0;
      if(edge==='both')return end-begin;
      const first=raw(sig,begin)===(edge==='falling'?'0':'1');
      return Math.floor((end-begin+(first?1:0))/2);
    }
    let count=0;for(const t of edges(sig,edge,a,b,false))count++;
    return count;
  }
  // Ordered union without constructing one timestamp per lane per event.
  function* changes(signals,a=-Infinity,b=Infinity){
    const heap=[];
    function push(item){
      let i=heap.length;
      while(i){const parent=(i-1)>>1;if(heap[parent].time<=item.time)break;heap[i]=heap[parent];i=parent;}
      heap[i]=item;
    }
    for(const sig of signals){
      const at=sig.net.at,i=lower(at,a);
      if(i<at.length&&at[i]<=b)push({at,i,time:at[i]});
    }
    let last;
    while(heap.length){
      const item=heap[0],tail=heap.pop();
      if(heap.length){
        let i=0;
        while(i*2+1<heap.length){
          let j=i*2+1;
          if(j+1<heap.length&&heap[j+1].time<heap[j].time)j++;
          if(tail.time<=heap[j].time)break;
          heap[i]=heap[j];i=j;
        }
        heap[i]=tail;
      }
      if(item.time!==last){last=item.time;yield last;}
      if(++item.i<item.at.length&&(item.time=item.at[item.i])<=b)push(item);
    }
  }
  function scaled(t,seconds,precision=6){
    if(!seconds)return String(+t.toPrecision(precision))+' tick';
    const s=t*seconds;
    const [name,scale]=[['s',1],['ms',1e-3],['µs',1e-6],['ns',1e-9],['ps',1e-12],['fs',1e-15]]
      .find(([,n])=>Math.abs(s)>=n*(1-1e-12)||n===1e-15)||['s',1];
    return s===0?'0 s':String(+(s/scale).toPrecision(precision))+' '+name;
  }
  return {validTime,upper,lower,bits,word,raw,integer,number,format,net,series,index,edges,edgeCount,changes,scaled};
});
