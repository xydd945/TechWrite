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
      signals.push({name:label,bits,net,dir:'trace'});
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
  function read(sig,t){
    const slot=index(sig.net.at,t);
    if(sig.last===slot)return sig.value;
    const s=sig.net.values[slot]||'x',pad=/[xz]/.test(s[0])?null:0;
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
  if(typeof module==='object'&&module.exports)module.exports={parser,index,read,ticks};
  else if(root.document)root.SF.vcd={index,read,ticks};
  else root.onmessage=async e=>{
    try{
      const p=parser(),reader=e.data.stream().pipeThrough(new TextDecoderStream()).getReader();
      while(true){const {value,done}=await reader.read();if(done)break;p.feed(value);}
      root.postMessage(p.finish());
    }catch(err){root.postMessage({error:err.message||String(err)});}
  };
})(globalThis);
