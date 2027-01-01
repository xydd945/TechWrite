/* Streaming PCAP/PCAPNG. Timestamps are integer Unix nanoseconds. Missing
   timestamps remain null. A socket payload is never labelled Ethernet. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.SF.captureFile=factory();
})(globalThis,function(){
  'use strict';
  const ns=1000000000n;
  let encoder,decoder;
  const utf8={encode:v=>(encoder??=new TextEncoder()).encode(v)},decode={decode:v=>(decoder??=new TextDecoder()).decode(v)};
  const shb=0x0a0d0d0a,magic=0x1a2b3c4d;
  const pad=n=>Math.ceil(n/4)*4,view=a=>new DataView(a.buffer,a.byteOffset,a.byteLength);
  const check=(ok,why)=>{if(!ok)throw Error('抓包记录 · '+why);};
  function join(parts){
    const out=new Uint8Array(parts.reduce((n,p)=>n+p.byteLength,0));let at=0;
    for(const part of parts){out.set(part,at);at+=part.byteLength;}
    return out;
  }
  function options(b,a,end,le){
    const d=view(b),out=new Map();
    while(a+4<=end){
      const code=d.getUint16(a,le),n=d.getUint16(a+2,le);a+=4;
      if(!code){check(n===0,'结束选项无效');return out;}
      check(a+pad(n)<=end,'选项不完整');
      if(!out.has(code))out.set(code,b.subarray(a,a+n));a+=pad(n);
    }
    check(a===end,'选项对齐错误');return out;
  }
  function makeItem(source,time,bytes,original,meta={}){
    check(bytes.length<=original,'捕获长度超过原始长度');
    const {link,name}=source;
    return {time,link,source:name||'Interface',original,bytes:bytes.slice(),...meta};
  }
  function extra(opts,le,simple=false){
    const dir=opts.get(2),out={};
    if(!simple&&dir?.length===4)out.direction=['','rx','tx',''][view(dir).getUint32(0,le)&3];
    const text=opts.get(1);
    if(text){
      const comment=decode.decode(text);
      if(comment.startsWith('DigWriter/1 ')){
        try{
          const data=JSON.parse(comment.slice(12));
          for(const key of ['peer','transport','annotation','protocol','channel','device']){
            if(typeof data[key]==='string')out[key]=data[key];
          }
          if(simple&&['rx','tx'].includes(data.direction))out.direction=data.direction;
        }catch{out.annotation=comment;}
      }else out.annotation=comment;
    }
    return out;
  }
  class Decoder{
    constructor(){
      this.data=new Uint8Array(0);this.offset=0;this.length=0;this.sources=[];this.le=true;this.index=0;this.kind='';this.total=0;
    }
    feed(chunk,done=false){
      const input=chunk instanceof Uint8Array?chunk:new Uint8Array(chunk||0);
      if(input.length){
        const next=this.length+input.length;
        if(this.data.length<next){
          const b=new Uint8Array(Math.max(8192,next,this.data.length*2));
          b.set(this.data.subarray(this.offset,this.offset+this.length));this.offset=0;this.data=b;
        }else if(this.offset+next>this.data.length){
          this.data.copyWithin(0,this.offset,this.offset+this.length);this.offset=0;
        }
        this.data.set(input,this.offset+this.length);this.length=next;this.total+=input.length;
      }
      const out=[];
      while(this.length>=12){
        const b=this.data.subarray(this.offset,this.offset+this.length),d=view(b);
        let size=0,item;
        if(!this.kind){
          const tag=d.getUint32(0);
          if(tag===shb)this.kind='pcapng';
          else{
            if(this.length<24)break;
            const little=d.getUint32(0,true);
            this.le=little===0xa1b2c3d4||little===0xa1b23c4d;
            const id=d.getUint32(0,this.le);
            check(id===0xa1b2c3d4||id===0xa1b23c4d,'未识别的文件头');
            check(d.getUint16(4,this.le)===2&&d.getUint16(6,this.le)===4,'需要 PCAP 2.4');
            this.kind='pcap';this.factor=id===0xa1b23c4d?1n:1000n;
            this.sources=[{name:'pcap0',link:d.getUint32(20,this.le)&65535,snap:d.getUint32(16,this.le)}];
            size=24;
          }
        }
        if(this.kind==='pcapng'){
          if(d.getUint32(0)===shb){
            this.le=d.getUint32(8,true)===magic;
            check(d.getUint32(8,this.le)===magic,'节头字节序无效');
          }
          const le=this.le,tag=d.getUint32(0,le);
          size=d.getUint32(4,le);
          check(size>=12&&size%4===0,'块长度无效');
          if(this.length<size)break;
          check(d.getUint32(size-4,le)===size,'块尾校验失败');
          const part=b.subarray(0,size);
          if(tag===shb){
            check(size>=28&&d.getUint16(12,le)===1,'未识别的 PCAPNG 版本');
            this.sources=[];this.section=true;
          }else if(tag===1){
            check(size>=20&&this.section,'缺少有效节头');
            const op=options(part,16,size-4,le);
            const v=op.get(9)?.[0]??6;
            const scale=v&128?2n**BigInt(v&127):10n**BigInt(v);
            const offset=op.get(14);
            if(offset)check(offset.byteLength===8,'时间偏移无效');
            this.sources.push({link:d.getUint16(8,le),snap:d.getUint32(12,le),
              scale,offset:offset?view(offset).getBigInt64(0,le)*ns:0n,simple:extra(op,le,true),
              name:decode.decode(op.get(2)||new Uint8Array())||'if'+this.sources.length});
          }else if(tag===6||tag===2){
            check(size>=32,'记录头不完整');
            const src=this.sources[tag===6?d.getUint32(8,le):d.getUint16(8,le)];
            check(!!src,'记录的接口不存在');
            const cap=d.getUint32(20,le),original=d.getUint32(24,le);
            check(28+pad(cap)<=size-4&&(!src.snap||cap<=src.snap),'超出帧范围');
            const stamp=(BigInt(d.getUint32(12,le))<<32n)+BigInt(d.getUint32(16,le));
            const time=stamp*ns/src.scale+src.offset;
            const op=options(part,28+pad(cap),size-4,le);
            item=makeItem(src,time,part.subarray(28,28+cap),original,extra(op,le));
          }else if(tag===3){
            const src=this.sources[0];check(!!src&&size>=16,'简单包缺少接口');
            const original=d.getUint32(8,le),cap=Math.min(src.snap||original,original);
            check(size===16+pad(cap),'简单包长度错误');
            item=makeItem(src,null,part.subarray(12,12+cap),original,src.simple);
          }
        }else if(!size){
          if(this.length<16)break;
          const le=this.le,source=this.sources[0];
          const cap=d.getUint32(8,le),original=d.getUint32(12,le);
          check(cap<=original&&(!source.snap||cap<=source.snap),'无效的捕获长度');
          size=16+cap;if(size>this.length)break;
          const part=BigInt(d.getUint32(4,le))*this.factor;check(part<ns,'时间戳的小数部分无效');
          const stamp=ns*BigInt(d.getUint32(0,le))+part;
          item=makeItem(source,stamp,b.subarray(16,size),original);
        }
        if(item){item.index=this.index++;out.push(item);}
        this.offset+=size;this.length-=size;
      }
      if(done){
        check(this.kind&&!this.length&&(this.kind!=='pcapng'||this.section),'文件被截断或为空');
        this.offset=0;this.data=new Uint8Array(0);
      }
      return out;
    }
  }
  const number=(n,bytes=4)=>{const b=new Uint8Array(bytes);view(b)['setUint'+(bytes*8)](0,n,true);return b;};
  const block=(type,...parts)=>{
    const size=parts.reduce((n,p)=>n+pad(p.length),12);
    const b=new Uint8Array(size),d=view(b);
    d.setUint32(0,type,true);d.setUint32(4,size,true);d.setUint32(size-4,size,true);
    let at=8;for(const p of parts){b.set(p,at);at+=pad(p.length);}return b;
  };
  const option=(code,value)=>{check(value.length<65536,'元数据过长');return join([number(code,2),number(value.length,2),value]);};
  const section=()=>block(shb,number(magic),number(1),new Uint8Array(8).fill(255));
  function idb(item,snap=0,extra=[]){
    return block(1,number(item.link),number(snap),option(2,utf8.encode(item.source||'capture')),option(9,Uint8Array.of(9)),...extra,number(0));
  }
  function* write(records,format='pcapng'){
    check(['pcap','pcapng'].includes(format),'导出格式无效');
    let first=null;
    const snap=format==='pcap'&&Array.isArray(records)?records.reduce((n,r)=>Math.max(n,r.bytes.length),262144):0xffffffff;
    const ids=new Map();
    if(format==='pcapng')yield section();
    for(const row of records){
      const {bytes,time,link=147,source='payload',original=bytes?.length}=row;
      check(bytes instanceof Uint8Array&&original>=bytes.length&&original<=0xffffffff,'无效的报文字节');
      check(Number.isInteger(link)&&link>=0&&link<=65535,'链路类型无效');
      const t=time==null?null:BigInt(time);
      if(format==='pcap'){
        if(first==null){
          first=link;yield join([number(0xa1b23c4d),number(2,2),number(4,2),number(0),number(0),number(snap),number(link)]);
        }
        check(first===link,'多种链路类型请使用 PCAPNG');
        check(t!=null&&t>=0n&&t/ns<=4294967295n,'PCAP 需要有效的时间戳');
        yield join([number(Number(t/ns)),number(Number(t%ns)),number(bytes.length),number(original),bytes]);
        continue;
      }
      const meta={};
      for(const name of ['peer','transport','annotation','protocol','channel','device']){
        if(row[name])meta[name]=String(row[name]);
      }
      // Simple Packet Blocks do not have timestamps or an option area.
      // Store the record's metadata in its dedicated interface block.
      if(t==null&&row.direction)meta.direction=String(row.direction);
      const opt=Object.keys(meta).length?[option(1,utf8.encode('DigWriter/1 '+JSON.stringify(meta)))]:[];
      if(t==null){
        yield section();yield idb({source,link},bytes.length,opt);yield block(3,number(original),bytes);
        yield section();ids.clear();continue;
      }
      check(t>=0n&&t<=0xffffffffffffffffn,'时间不在 PCAPNG 纳秒范围');
      const key=link+'/'+source;
      if(!ids.has(key)){ids.set(key,ids.size);yield idb({link,source});}
      const flags=row.direction==='tx'?2:row.direction==='rx'?1:0;
      yield block(6,number(ids.get(key)),number(Number(t>>32n)),number(Number(t&0xffffffffn)),
        number(bytes.length),number(original),bytes,option(2,number(flags)),...opt,number(0));
    }
    if(format==='pcap')check(first!=null,'请先选择要导出的记录');
  }
  async function* parseFile(file,signal,progress){
    const reader=new Decoder();
    for(let offset=0;offset<file.size;){
      if(signal?.aborted)throw new DOMException('已取消','AbortError');
      const chunk=new Uint8Array(await file.slice(offset,offset+1048576).arrayBuffer());
      if(signal?.aborted)throw new DOMException('已取消','AbortError');
      if(!chunk.length)throw Error('文件已变化');
      offset+=chunk.length;
      yield reader.feed(chunk);progress?.(offset,file.size);
    }
    yield reader.feed(null,true);
  }
  return {Decoder,write,parseFile,join};
});
