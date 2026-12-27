/* Subscription tape. Keep four-state samples packed and validate an
   entire frame before advancing its acknowledgement cursor. Duplicate
   timestamps are legal on each pin and remain ordered. */
(function(root,make){
  if(typeof module==='object'&&module.exports)module.exports=make(require('./trace-wire'));
  else root.SF.simData=make(root.SF.traceWire);
})(globalThis,function(wire){
  'use strict';
  function tick(x){
    if(typeof x==='number'&&!Number.isSafeInteger(x)||!/^\d+$/.test(String(x)))throw Error('仿真时刻无效');
    const t=BigInt(x);if(t>0xffffffffffffffffn)throw Error('仿真时间超过 64 位刻度');return t;
  }
  function descriptor(p){
    if(!p||!Number.isSafeInteger(p.id)||p.id<0||typeof p.name!=='string'||!p.name||/[\x00-\x1f]/.test(p.name)||
      !Number.isInteger(p.bits)||p.bits<=0||p.bits>1048576)throw Error('适配器返回无效信号');
    if(p.array&&(!Number.isSafeInteger(p.low)||!Number.isSafeInteger(p.high)||p.low>p.high))throw Error('存储器维度无效');
    return Object.freeze({id:p.id,bits:p.bits,name:p.name,signed:p.signed===true,
      write:p.write===true,force:p.force===true,array:p.array===true,low:p.low,high:p.high});
  }
  function hello(reply){
    if(reply?.protocol!=='digwriter.sim/1'||typeof reply.session!=='string'||!reply.session||!Array.isArray(reply.signals)||
      !Number.isInteger(reply.precision)||reply.precision< -24||reply.precision>0)throw Error('不是支持的仿真接口');
    const signals=new Map(),names=new Map();
    for(const pin of reply.signals){
      const p=descriptor(pin);
      if(signals.has(p.id)||names.has(p.name))throw Error('信号没有唯一标识');
      signals.set(p.id,p);names.set(p.name,p);
    }
    const enabled=reply.capabilities||{},can={};
    for(const k of ['pause','resume','until','step','watch','breakpoint','write','memoryWrite','force','attach'])can[k]=enabled[k]===true;
    return {id:reply.session,signals,names,can,precision:reply.precision,time:tick(reply.time)};
  }
  const digits='01xz';
  class Column {
    constructor(pin){
      this.pin=pin;this.size=this.capacity=0;
      this.net=wire.empty(pin.bits);
      this.signal={...pin,dir:'stream',net:this.net};
      this.signal.reference=pin.name.split('.').at(-1);
      this.signal.scope=pin.name.slice(0,-this.signal.reference.length).replace(/\.$/,'');
      this.word=null;
    }
    append(at,word){
      if(word===this.word)return 0;
      const {stride}=this.net;
      let bytes=0;
      if(this.size===this.capacity){
        const next=Math.max(8,this.capacity+Math.ceil(this.capacity/2));
        const times=new Float64Array(next),bits=new Uint8Array(next*stride);
        if(this.capacity){times.set(this.times);bits.set(this.bits);}
        this.times=times;this.bits=bits;
        bytes=(next-this.capacity)*(8+stride);this.capacity=next;
      }
      this.times[this.size]=at;
      let k=this.size*stride;
      for(let i=0;i<word.length;i++)this.bits[k+stride-1-(i>>2)]|=digits.indexOf(word[word.length-1-i])<<(2*(i%4));
      this.size++;this.word=word;
      return bytes;
    }
    commit(){
      this.net.at=this.times.subarray(0,this.size);
      this.net.values=this.bits.subarray(0,this.size*this.net.stride);
    }
  }
  class Tape{
    constructor(context,after=0){
      this.context=context;this.after=after;this.last=null;this.allocated=0;
      this.columns=new Map();this.dirty=new Set();this.watches=new Map();
      const seconds=10**context.precision;
      const unit=({'0':'1s','-3':'1ms','-6':'1µs','-9':'1ns','-12':'1ps','-15':'1fs','-18':'1as'})[context.precision]||seconds+'s';
      this.record={name:'调试会话',stream:context.id,origin:'session',from:0,to:0,base:0n,seconds,unit,signals:[],times:[]};
    }
    get bytes(){return this.allocated+this.record.times.length*12;}
    subscription(seq,time,ids){
      if(!Number.isSafeInteger(seq)||seq<this.after)throw Error('订阅序号无效');
      this.watches.set(seq,{at:tick(time),ids:new Set(ids)});
      if(this.after===seq)this.updateWatch(seq);
    }
    updateWatch(seq){
      const next=this.watches.get(seq);if(!next)return;
      const at=Number(next.at-this.record.base);
      for(const [id,col] of this.columns)if(!next.ids.has(id)&&!col.signal.unsubscribed){
        col.signal.unsubscribed=true;
        (col.signal.gaps??=[]).push([at,null]);
        this.allocated+=col.append(at,'x'.repeat(col.pin.bits));
        this.dirty.add(col);
      }
      this.watches.delete(seq);
    }
    append(frame){
      if(!Array.isArray(frame)||frame.length!==3||!Number.isSafeInteger(frame[0])||!Array.isArray(frame[2]))throw Error('采样帧无效');
      const [seq,stamp,pins]=frame;
      if(seq<=this.after)return false;
      if(seq!==this.after+1)throw Error('接收记录不连续，等待补齐第 '+(this.after+1)+' 帧');
      const t=tick(stamp);
      if(this.last!=null&&t<this.last)throw Error('采样时间倒序');
      const seen=new Set();
      for(const [id,bits] of pins){
        const item=this.context.signals.get(id);
        if(!item||item.array||typeof bits!=='string'||bits.length!==item.bits||/[^01xz]/.test(bits)||seen.has(id))
          throw Error('采样信号宽度、编号或电平无效');
        seen.add(id);
      }
      const record=this.record;
      if(this.last==null){
        record.base=t>9007199254740991n?t:0n;
        record.from=Number(t-record.base);
      }
      const at=Number(t-record.base);
      if(!Number.isSafeInteger(at))throw Error('时间跨度已超出精确区间，请保存记录并建立新采样段');
      for(const [id,bits] of pins){
        let col=this.columns.get(id);
        if(!col){col=new Column(this.context.signals.get(id));this.columns.set(id,col);record.signals.push(col.signal);}
        if(col.signal.unsubscribed){col.signal.unsubscribed=false;col.signal.gaps.at(-1)[1]=at;}
        this.allocated+=col.append(at,bits);
        this.dirty.add(col);
      }
      this.updateWatch(seq);
      if(t!==this.last)record.times.push(at);
      record.to=at;this.last=t;this.after=seq;
      return true;
    }
    commit(status){
      for(const col of this.dirty)col.commit();this.dirty.clear();
      if(!status.more&&this.last!=null){
        const now=tick(status.time);
        if(now<this.last)throw Error('仿真回到了旧时刻');
        const t=Number(now-this.record.base);
        if(Number.isSafeInteger(t))this.record.to=t;
      }
      this.record.running=!!status.running;this.record.finished=!!status.finished;
      this.record.status=(status.finished?'已结束':status.running?'正在采集':'已暂停')+' · '+status.time+' × '+this.record.unit;
    }
  }
  // Stream sparse changes in time order. Emit all changes at a tick
  // including zero-delay transitions, without expanding every sample.
  async function* vcd(tape,signal,update){
    const entries=[...tape.columns.values()];
    if(!entries.length)throw Error('没有已采集的信号');
    const exp=tape.context.precision;
    if(exp< -15)throw Error('VCD 时间精度低于 1 fs，无法无损输出');
    const unit=Math.ceil(-exp/3),factor=10**(3*unit+exp);
    let text='$version DigWriter session $end\n$timescale '+factor+['s','ms','us','ns','ps','fs'][unit]+' $end\n';
    const heap=[];let total=0,processed=0;
    function put(x){
      let i=heap.length;heap.push(x);
      while(i>0){
        const p=(i-1)>>1;if(heap[p].at<=x.at)break;
        heap[i]=heap[p];i=p;
      }
      heap[i]=x;
    }
    function pop(){
      const value=heap[0],last=heap.pop();
      if(heap.length){
        let i=0;
        while(i*2+1<heap.length){
          let c=i*2+1;if(c+1<heap.length&&heap[c+1].at<heap[c].at)c++;
          if(last.at<=heap[c].at)break;heap[i]=heap[c];i=c;
        }
        heap[i]=last;
      }
      return value;
    }
    let path=[];
    entries.forEach(({signal:s,net},index)=>{
      const levels=s.name.split('.'),leaf=levels.pop();
      if(!leaf||/[\\\s]/.test(s.name)||levels.some(v=>!v))throw Error('信号名称无法无损写入 VCD');
      let common=0;
      while(common<path.length&&path[common]===levels[common])common++;
      for(let j=common;j<path.length;j++)text+='$upscope $end\n';
      for(let j=common;j<levels.length;j++)text+='$scope module '+levels[j]+' $end\n';
      path=levels;
      const ref='v'+index;
      text+='$var wire '+s.bits+' '+ref+' '+leaf+(s.bits===1?'':' ['+(s.bits-1)+':0]')+' $end\n';
      if(net.at.length)put({ref,net,pos:0,at:net.at[0]});
      total+=net.at.length;
    });
    for(const _ of path)text+='$upscope $end\n';
    yield text+'$enddefinitions $end\n';text='';
    let t;
    while(heap.length){
      if(signal?.aborted)throw new DOMException('已取消','AbortError');
      const e=pop();
      if(e.at!==t){t=e.at;text+='#'+String(tape.record.base+BigInt(t))+'\n';}
      const word=wire.word(e.net,e.pos);
      text+=(word.length>1?'b'+word+' ':word)+e.ref+'\n';
      processed++;
      if(++e.pos<e.net.at.length){e.at=e.net.at[e.pos];put(e);}
      if(text.length>=65536||processed%8192===0){
        yield text;text='';update?.(processed,total);
        await new Promise(r=>setTimeout(r,0));
      }
    }
    if(t!==tape.record.to)text+='#'+String(tape.record.base+BigInt(tape.record.to))+'\n';
    if(text)yield text;
    update?.(processed,total);
  }
  return {tick,hello,descriptor,Tape,vcd};
});
