/* Source-neutral byte framing and engineering measurements. Decode views
   never write back to the original read records. */
(function(root,factory){
  const node=typeof module==='object'&&module.exports;
  const api=node?factory(require('./wire-formats')):factory(root.SF.wire);
  if(node)module.exports=api;else root.SF.deviceData=api;
})(globalThis,function(wire){
  'use strict';
  function encode(value,mode='hex'){
    if(mode==='hex')return wire.unhex(value);
    if(mode==='ascii'&&/[^\x00-\x7f]/.test(value))throw Error('ASCII 只接受 0 至 127，请改用 UTF-8');
    if(mode==='fields'){
      const {fields,values,size}=JSON.parse(value);
      if(!Array.isArray(fields)||!Number.isInteger(size)||size<1||size>1048576)throw Error('请检查报文字段与总字节数');
      return wire.encode(fields,values,size);
    }
    return new TextEncoder().encode(value);
  }
  function display(data,mode){
    if(mode==='ascii')return Array.from(data,n=>n>=32&&n<=126?String.fromCharCode(n):'·').join('');
    if(mode==='utf8')return new TextDecoder().decode(data);
    return wire.hex(data);
  }
  function modbus(unit,fn,address,n,transport='rtu',sequence=1){
    const write=fn===6;
    if(![3,4,6].includes(fn)||![unit,address,n,sequence].every(Number.isInteger)||unit<1||unit>247||
      address<0||address>65535||sequence<0||sequence>65535||n<(write?0:1)||n>(write?65535:125)||!write&&address+n>65536)
      throw Error('请检查从机号、地址、功能码、数量或写入值');
    const data=[unit,fn,address>>8,address&255,n>>8,n&255];
    if(transport==='tcp')return Uint8Array.of(sequence>>8,sequence&255,0,0,0,6,...data);
    const crc=wire.crc16(data);
    return Uint8Array.of(...data,crc&255,crc>>8);
  }
  function search(data,p,pattern){
    outer:for(let i=p;i<=data.length-pattern.length;i++){
      for(let j=0;j<pattern.length;j++)if(pattern[j]!==data[i+j])continue outer;
      return i;
    }
    return -1;
  }
  function append(a,b){
    if(!a?.length)return b;
    if(!b.length)return a;
    const out=new Uint8Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;
  }
  function config(opt={}){
    const head=wire.unhex(opt.head||''),tail=wire.unhex(opt.tail||'');
    const mode=opt.mode||'packet',size=Number(opt.size||0),offset=Number(opt.offset||0),width=Number(opt.width||1),extra=Number(opt.extra||0);
    if(!['packet','fixed','tail','length','modbusRtu','modbusTcp'].includes(mode))throw Error('分帧方式无效');
    if(mode==='fixed'&&(!Number.isSafeInteger(size)||size<Math.max(head.length+tail.length,1)))throw Error('帧长必须为正整数且包含帧头帧尾');
    if(mode==='tail'&&!tail.length)throw Error('请提供 HEX 帧尾');
    if(mode==='length'&&(![1,2,3,4].includes(width)||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(extra)))throw Error('请检查长度字段');
    return {mode,size,head,tail,offset,width,extra,little:!!opt.little,crc:!!opt.crc};
  }
  class Frames{
    constructor(options={}){
      this.spec=config(options);this.streams=new Map();
    }
    pending(){return [...this.streams.values()].reduce((sum,s)=>sum+s.rest.length,0);}
    flush(){
      const rows=[];
      for(const current of this.streams.values())if(current.rest.length){
        rows.push({...current.start,bytes:current.rest,original:current.rest.length,errors:['末帧未接收完整']});
      }
      this.streams.clear();return rows;
    }
    accept(record){
      const s=this.spec,{head,tail}=s;
      const key=JSON.stringify([record.source,record.direction,record.peer]);
      const cache=this.streams.get(key);
      const data=append(cache?.rest,record.bytes);
      const result=[];
      let pos=0;
      const beginning=()=>cache&&pos<cache.rest.length?cache.start:record;
      const emit=(end,message)=>{
        const start=beginning(),bytes=data.subarray(pos,end),errors=[];
        if(message)errors.push(message);
        else{
          if(tail.length&&!tail.every((v,i)=>v===bytes[bytes.length-tail.length+i]))errors.push('帧尾不符');
          if(s.crc&&wire.crc16(bytes)!==0)errors.push('CRC16 校验失败');
        }
        result.push({...start,bytes,end:record.time,original:bytes.length,errors,until:record.index});
        pos=end;
      };
      if(s.mode==='packet'){
        emit(data.length);result[0].original=record.original??data.length;
        if(result[0].original>data.length)result[0].errors.push('记录已截断');
        return result;
      }
      while(pos<data.length){
        if(head.length){
          const at=search(data,pos,head);
          if(at<0){
            const skip=data.length-head.length+1;
            if(skip>pos)emit(skip,'未匹配到帧头');break;
          }
          if(at>pos)emit(at,'帧头之前的字节');
        }
        const left=data.length-pos;
        let n=s.size;
        if(s.mode==='tail'){
          const at=search(data,pos+head.length,tail);
          if(at<0)break;
          n=at+tail.length-pos;
        }else if(s.mode==='length'){
          if(left<s.offset+s.width)break;
          const start=pos+s.offset;
          n=wire.integer(data.subarray(start,start+s.width),s.little)+s.extra;
          if(n<Math.max(s.offset+s.width,head.length+tail.length)){emit(pos+1,'长度字段无效');continue;}
        }else if(s.mode==='modbusTcp'){
          if(left<6)break;
          n=6+data[pos+4]*256+data[pos+5];
          if(n<8||n>260){emit(pos+1,'MBAP 长度无效');continue;}
        }else if(s.mode==='modbusRtu'){
          if(left<3)break;
          const fn=data[pos+1],rx=record.direction!=='tx';
          if(fn&128)n=5;
          else if(fn>=1&&fn<=4&&rx)n=data[pos+2]+5;
          else if((fn===15||fn===16)&&!rx){
            if(left<7)break;
            n=9+data[pos+6];
          }else n=8;
        }
        if(left<n)break;
        emit(pos+n);
      }
      if(pos<data.length){
        const start=beginning();this.streams.set(key,{rest:data.slice(pos),start:{...start,bytes:undefined}});
      }else this.streams.delete(key);
      return result;
    }
  }
  const autoProtocol=row=>{
    if(row.transport==='pcie'&&row.link===148)return 'tlp';
    if(row.transport==='pcie'&&row.link===149)return 'dllp';
    if(row.link===0||row.link===108)return 'loopback';
    if(row.link===113)return 'sll';
    if(row.link===276)return 'sll2';
    if(row.link===1)return 'ethernet';
    if(row.link===228)return 'ipv4';
    if(row.link===229)return 'ipv6';
    if(row.link===101)return row.bytes[0]>>4===6?'ipv6':'ipv4';
    if(row.link===227)return row.bytes.length>16?'canfd':'can';
    return 'raw';
  };
  function parse(record,id='auto',options={}){
    const protocol=id==='auto'?autoProtocol(record):id;
    const errors=record.errors||[];
    try{
      const info=wire.parse(protocol,{...record,errors},options);
      return {...info,errors:[...new Set(info.errors)],record};
    }catch(e){
      return {label:wire.title[protocol]||protocol,protocol,record,bytes:record.bytes,layers:[],fields:{},errors:[...errors,e.message],payload:0,payloadEnd:record.bytes.length};
    }
  }
  function extract(info,field={}){
    const {bytes,payload=0,payloadEnd=bytes.length}=info;
    const offset=Number(field.offset??0),size=Number(field.size??2);
    if(!Number.isInteger(offset)||offset<0||![1,2,3,4,6].includes(size))throw Error('请检查数据偏移和字段宽度');
    const start=offset+(field.payload?payload:0),end=start+size;
    if(end>(field.payload?payloadEnd:bytes.length))return null;
    return wire.integer(bytes.subarray(start,end),!!field.little,!!field.signed);
  }
  class Metrics{
    constructor(sequence){
      this.sequence=sequence;this.packets=this.bytes=this.errors=this.missing=this.repeated=this.backwards=0;
      this.elapsed=0n;this.first=this.last=this.minGap=this.maxGap=null;
      this.histogram=new Map();this.streams=new Map();this.gaps=[];
      this.activity={rx:0,tx:0};
    }
    add(row,info){
      this.packets++;this.bytes+=row.bytes.length;
      if(info?.errors?.length)++this.errors;
      if(row.direction==='rx'||row.direction==='tx')this.activity[row.direction]+=row.bytes.length;
      const size=row.bytes.length;
      this.histogram.set(size,(this.histogram.get(size)||0)+1);
      const timestamp=row.time;
      if(timestamp!=null){
        const t=BigInt(timestamp);
        if(this.first==null||t<this.first)this.first=t;
        if(this.last!=null){
          const gap=t-this.last;
          if(gap>=0){
            if(this.minGap==null||gap<this.minGap)this.minGap=gap;
            if(this.maxGap==null||gap>this.maxGap)this.maxGap=gap;
          }
        }
        if(this.last==null||t>this.last)this.last=t;
      }
      const seq=this.sequence;
      if(!seq||!info)return;
      const value=extract(info,{...seq,signed:false});if(value==null)return;
      const id=JSON.stringify([row.source,row.direction,row.peer]);
      const prior=this.streams.get(id),mod=2**(Number(seq.size)*8);
      if(prior!=null){
        if(value===prior){this.repeated++;return;}
        const expected=(prior+1)%mod,diff=(value-expected+mod)%mod;
        if(diff>=mod/2){this.backwards++;return;}
        if(diff>0){
          this.missing+=diff;
          this.gaps.push({index:row.index,expected,value,missing:diff});
        }
      }
      this.streams.set(id,value);
    }
    summary(){
      const seconds=this.last===null?0:Number(this.last-this.first)/1e9;
      return {packets:this.packets,bytes:this.bytes,rx:this.activity.rx,tx:this.activity.tx,errors:this.errors,
        seconds,bps:seconds>0?this.bytes*8/seconds:null,pps:seconds>0?this.packets/seconds:null,
        minGap:this.minGap?.toString()??null,maxGap:this.maxGap?.toString()??null,
        lengths:[...this.histogram].sort((a,b)=>a[0]-b[0]),missing:this.missing,repeated:this.repeated,backwards:this.backwards,gaps:this.gaps.slice()};
    }
  }
  function stats(numbers){
    if(!numbers.length)return null;
    let min=Infinity,max=-Infinity,avg=0,m2=0,n=0;
    for(const value of numbers){
      if(!Number.isFinite(value))continue;
      min=Math.min(min,value);max=Math.max(max,value);
      const delta=value-avg;avg+=delta/(++n);m2+=delta*(value-avg);
    }
    return n?{min,max,avg,n,rms:Math.sqrt(m2/n+avg*avg)}:null;
  }
  function channels(items,specs){
    if(!specs.length)throw Error('请选择通道');
    const values=specs.map(()=>[]),records=[];
    for(const info of items){
      const row=specs.map(spec=>extract(info,spec));
      if(row.includes(null))continue;
      records.push(info.record||info);
      row.forEach((value,i)=>values[i].push(value));
    }
    return {records,channels:specs.map((field,i)=>({...field,name:field.name||'ch'+i,values:values[i],stats:stats(values[i])}))};
  }
  function toWave(data,rate,title){
    if(!data.records.length||!Number.isFinite(rate)||rate<=0)throw Error('请检查采样率和通道');
    const ids=new Set(),times=Float64Array.from({length:data.records.length},(_,i)=>i);
    const signals=data.channels.map(c=>{
      if(ids.has(c.name))throw Error('通道名不能重复');
      ids.add(c.name);const bits=c.size*8;
      const values=c.values.map(value=>BigInt.asUintN(bits,BigInt(value)).toString(2).padStart(bits,'0'));
      return {name:c.name,bits,dir:'trace',signed:!!c.signed,net:{at:times,values}};
    });
    return {times,signals,unit:'sample',seconds:1/rate,origin:'device',name:title};
  }
  function udpDemo(n=64,lost=true){
    const out=[],base=1700000000000000000n;
    for(let i=0;i<n;i++){
      const t=base+BigInt(i)*100000n;
      const bytes=wire.unhex('0200000000010200000000020800450000220001400040110000c0000201c633640212345678000e0000000000000000');
      const view=new DataView(bytes.buffer);
      view.setUint16(24,wire.checksum(bytes.subarray(14,34)));
      view.setUint16(42,lost&&i>=8?i+1:i);
      view.setInt16(44,Math.round(3200*Math.sin(2*Math.PI*i/8)));
      view.setInt16(46,Math.round(1800*Math.cos(2*Math.PI*i/16)));
      out.push({time:t,bytes,original:bytes.length,direction:'rx',link:1,source:'Atlas · UDP',index:i,transport:'simulation'});
    }
    return out;
  }
  function replay(records,{speed=1,tick=()=>{},signal,clock=()=>performance.now(),timer=setTimeout}={}){
    if(!Number.isFinite(speed)||speed<=0)throw Error('速度无效');
    return new Promise((resolve,reject)=>{
      let pos=0,handle,last=0;
      const start=clock(),epoch=records.find(r=>r.time!=null)?.time??0n;
      function end(error){clearTimeout(handle);signal?.removeEventListener('abort',cancel);if(error)reject(error);else resolve(pos);}
      const cancel=()=>end(new DOMException('回放已停止','AbortError'));
      if(signal?.aborted)return cancel();
      signal?.addEventListener('abort',cancel,{once:true});
      function step(){
        try{
          const mark=clock();
          while(pos<records.length){
            if(signal?.aborted)return;
            const r=records[pos],offset=r.time==null?last:Math.max(last,Number(BigInt(r.time)-BigInt(epoch))/1e6/speed);
            const wait=offset-(clock()-start);
            if(wait>0||clock()-mark>=6){
              handle=timer(step,Math.max(0,Math.min(wait,1000)));return;
            }
            last=offset;tick(r,pos++);
          }
          end();
        }catch(e){end(e);}
      }
      step();
    });
  }
  return {encode,display,modbus,Frames,parse,autoProtocol,extract,Metrics,stats,channels,toWave,udpDemo,replay};
});
