/* Decode clocked buses, framing and sampled serial lines on the source
   time axis. Unknown data is retained and never silently coerced to zero. */
(function(root,factory){
  const node=typeof module==='object'&&module.exports;
  const api=node?factory(require('./trace-data'),require('./protocol-map'),require('./wire-formats')):
    factory(root.SF.traceData,root.SF.protocolMap,root.SF.wire);
  if(node)module.exports=api;else root.SF.bus=api;
})(globalThis,function(td,maps,wire){
  'use strict';
  const format=v=>typeof v==='bigint'?(v<BigInt(Number.MIN_SAFE_INTEGER)?v.toString():v>BigInt(Number.MAX_SAFE_INTEGER)?'0x'+v.toString(16).toUpperCase():Number(v)):v;
  function unpack(text,errors,key){
    if(text==null)return null;
    const n=td.integer(text);
    if(n==null){errors.push(key+' 包含 X/Z');return text;}
    return format(n);
  }
  function register(address,value,registers){
    if(address==null||value==null||/[xz]/i.test(String(value).replace(/^0x/,'')))return [];
    let at,word;
    try{at=BigInt(address);word=BigInt(value);}catch{return [];}
    const matches=(registers||[]).filter(d=>BigInt(d.address)===at);
    return matches.map(r=>{
      const fields={};
      for(const part of r.fields||[]){
        const mask=(1n<<BigInt(part.width))-1n;
        fields[part.name]=format((word>>BigInt(part.lsb))&mask);
      }
      return {name:r.name,fields,ref:r.ref,address:r.address,source:r.source};
    });
  }
  const same=(a,b)=>String(a||'').replace(/\\/g,'/').toLowerCase()===String(b||'').replace(/\\/g,'/').toLowerCase();
  function registerRefs(spec,r){
    if(!r)return [];
    let address;
    try{
      if(r.fields.address!=null)address='0x'+(BigInt(r.fields.address)+BigInt(spec.options?.addressBase||0)).toString(16);
    }catch{}
    const data=typeof r.fields.data==='number'?'0x'+r.fields.data.toString(16):r.fields.data;
    if(r.registers?.length)return r.registers.map(reg=>({
      ...reg.ref,name:reg.name,absolute:reg.ref?.absolute??(spec.options?.addressBase!=null?address:null),
      data,decoded:reg.fields,source:reg.source}));
    if(address!=null&&['csr','axi','axil','apb','ahb','wishbone','tlp'].includes(spec.protocol))
      return [{absolute:address,data}];
    return [];
  }
  function matches(spec,r,ref){
    return registerRefs(spec,r).some(item=>{
      if(ref.name&&item.name&&ref.name!==item.name)return false;
      if(ref.path&&item.path&&!same(ref.path,item.path))return false;
      if(ref.absolute!=null&&item.absolute!=null){
        try{return BigInt(ref.absolute)===BigInt(item.absolute);}catch{return false;}
      }
      return item.name&&item.name===ref.name;
    });
  }
  function transaction(spec,label,start,end,fields={},issues=[],other={}){
    const rec={protocol:spec.protocol,instance:spec.instance||'',label,start,end,fields,errors:issues,...other};
    if(fields.address!=null&&fields.data!=null&&spec.options?.registers?.length){
      rec.registers=register(fields.address,fields.data,spec.options.registers);
      if(rec.registers.length===1){
        const r=rec.registers[0];rec.label+=' · '+r.name;rec.fields={...fields,...r.fields};
      }
    }
    return rec;
  }
  function octets(value,mask,msbFirst){
    const n=Math.ceil(value.length/8),bytes=[],issues=[];
    if(mask&&mask.length!==n)issues.push('KEEP 与数据字节数不匹配');
    for(let k=0;k<n;k++){
      const i=msbFirst?n-1-k:k;
      if(mask&&mask.at(-1-i)!=='1'){
        if(mask.at(-1-i)!=='0')issues.push('KEEP 未知');
        continue;
      }
      const stop=value.length-8*i,byte=td.number(value.slice(Math.max(0,stop-8),stop));
      if(byte==null)issues.push('数据含有 X/Z');else bytes.push(byte);
    }
    return {bytes,issues};
  }
  // Qualifying edges may be produced by the native directory or JS iterator.
  // Decode the accepted value through the exact same field and error rules.
  function beat(spec,time,get){
    if(spec.protocol==='csr'){
      const issues=[],fields={address:unpack(get('addr'),issues,'addr'),data:unpack(get('data'),issues,'data'),write:true};
      if(spec.mapping.strb)fields.strobe=unpack(get('strb'),issues,'strb');
      return transaction(spec,'写入',time,time,fields,issues);
    }
    const value=get('tdata'),{bytes,issues}=octets(value,get('tkeep'),spec.options?.msbFirst);
    const fields={data:unpack(value,issues,'TDATA')};
    for(const role of ['tkeep','tstrb','tlast','tid','tdest','tuser'])if(spec.mapping[role])fields[role]=unpack(get(role),issues,role);
    return transaction(spec,'AXI-Stream',time,time,fields,issues,{bytes:issues.length?[]:bytes});
  }
  function decode(raw,spec,range={}){
    const trace=raw.lookup?raw:td.index(raw),proto=spec.protocol;
    const def=maps.catalog.get(proto),map=spec.mapping,opts=spec.options||{},instance=spec.instance||'';
    const errors=maps.problems(def,map,trace.lookup);
    if(errors.length)throw Error(errors.join('，'));
    const from=Math.max(trace.from,range.from??trace.from),to=Math.min(trace.to,range.to??trace.to);
    const sig=Object.fromEntries(Object.entries(map).filter(([,name])=>name).map(([key,name])=>[key,trace.signal(name)]));
    const read=(key,t)=>td.word(sig[key],t);
    const high=(key,t)=>read(key,t)==='1';
    const val=(key,t,errors=[])=>unpack(read(key,t),errors,key);
    const on=(key,t)=>!sig[key]||high(key,t);
    const out=[];
    const emit=(...args)=>{
      const rec=transaction(spec,...args);
      out.push(rec);
      return rec;
    };
    const bitTime=()=>{
      const step=Number(opts.bitTicks)||(trace.seconds?1/(Number(opts.baud||115200)*trace.seconds):0);
      if(!Number.isFinite(step)||step<=0)throw Error('需要波形时间单位和波特率，或指定每位刻度数');
      return step;
    };
    function uart(){
      const step=bitTime(),width=Number(opts.dataBits??8),parity=opts.parity||'none',stop=Number(opts.stopBits??1);
      if(![5,6,7,8,9].includes(width)||!['none','odd','even','mark','space'].includes(parity)||![1,1.5,2].includes(stop))throw Error('串口配置无效');
      let idleFrom=-Infinity;
      for(const start of td.edges(sig.line,'falling',from,to)){
        if(start<idleFrom-step*.02||read('line',start+step*.5)!=='0')continue;
        const sample=i=>read('line',start+(i+.5)*step);
        let text='',ones=0;
        const issues=[];
        for(let i=1;i<=width;i++){const c=sample(i);text=c+text;if(c==='1')ones++;}
        let after=1+width;
        if(parity!=='none'){
          const p=sample(after++);
          const expected=parity==='mark'?1:parity==='space'?0:(ones+(parity==='odd'?1:0))%2;
          if(p!==String(expected))issues.push('奇偶校验失败');
        }
        if(sample(after)!=='1'||(stop===2&&sample(after+1)!=='1'))issues.push('停止位错误');
        idleFrom=start+(after+stop)*step;
        const complete=start+(after+stop-.5)*step<=to;
        if(!complete)issues.push('帧不完整');
        const data=complete?unpack(text,issues,'UART'):null;
        emit('UART',start,Math.min(to,idleFrom),{data,bits:text},issues,
          {bytes:typeof data==='number'&&width<=8?[data]:[]});
      }
    }
    function spi(){
      const quad=proto==='qspi',mode=Number(opts.mode||0),size=Number(opts.wordBits||8);
      if(![0,1,2,3].includes(mode)||!Number.isInteger(size)||size<1||size>4096||quad&&size%4)throw Error('SPI 模式或字长无效');
      const edge=(mode===0||mode===3)?'rising':'falling';
      const pins=quad?['io3','io2','io1','io0']:['mosi','miso'].filter(x=>sig[x]);
      let last=null,start=0,length=0,cols={};
      function flush(truncated){
        if(!length)return;
        const issues=truncated?['传输未完成']:[],fields={};
        for(const [key,v] of Object.entries(cols))fields[key]=unpack(v,issues,key);
        const data=fields.data??fields[opts.input==='miso'?'miso':'mosi']??fields.miso;
        emit(def.title,start,last,fields,issues,{bytes:length===8&&typeof data==='number'?[data]:[]});
        length=0;cols={};
      }
      const lanes=sig.cs_n?[sig.cs_n,sig.sclk]:[sig.sclk];
      for(const t of td.changes(lanes,from,to)){
        if(sig.cs_n&&read('cs_n',t)!=='0'){flush(true);continue;}
        const i=td.lower(sig.sclk.net.at,t);
        if(i<1||sig.sclk.net.at[i]!==t)continue;
        if(td.raw(sig.sclk,i-1)+td.raw(sig.sclk,i)!==(edge==='rising'?'01':'10'))continue;
        if(!length)start=t;last=t;
        for(const key of quad?['data']:pins){
          const text=quad?pins.map(k=>read(k,t)).join(''):read(key,t);
          cols[key]=opts.lsbFirst?text+(cols[key]||''):(cols[key]||'')+text;
        }
        length+=quad?4:1;if(length===size)flush(false);
      }
      flush(true);
    }
    function i2c(){
      let start=null,scl=read('scl',from),sda=read('sda',from),text='',address=true,phase='';
      for(const t of td.changes([sig.scl,sig.sda],from,to)){
        const c=read('scl',t),d=read('sda',t);
        if(c==='1'&&scl==='1'&&d!==sda){
          if(text.length>1)emit('I²C',start,t,{bits:text},['字节不完整']);
          if(sda==='1'&&d==='0'){
            emit(phase?'Repeated START':'START',t,t);phase='address';address=true;
          }else if(sda==='0'&&d==='1'&&phase){
            emit('STOP',t,t);phase='';
          }
          text='';start=null;
        }else if(phase&&c==='1'&&scl==='0'){
          if(start==null)start=t;
          if(text.length<8)text+=d;
          else{
            const issues=[],data=unpack(text,issues,'SDA'),ack=d==='0';
            if(d!=='0'&&d!=='1')issues.push('应答未知');
            const fields={data,ack};
            if(address&&typeof data==='number'){
              fields.address=data>>1;fields.read=!!(data&1);phase=fields.read?'read':'write';
              if(fields.address>=120&&fields.address<=123)issues.push('10 位地址前缀，仅解码字节');
            }
            if(!ack&&(address||phase!=='read'))issues.push('NACK');
            emit(address?'I²C 地址':'I²C '+phase,start,t,fields,issues,{bytes:typeof data==='number'?[data]:[]});
            address=false;text='';start=null;
          }
        }
        scl=c;sda=d;
      }
      if(phase&&text)emit('I²C',start,to,{bits:text},['捕获结束时字节不完整']);
    }
    function i2s(){
      const width=Number(opts.wordBits??16);
      if(!Number.isSafeInteger(width)||width<1||width>4096)throw Error('音频字长无效');
      let ws=read('ws',from),bits='',start=null,armed=false;
      for(const t of td.edges(sig.bclk,opts.edge||'rising',from,to)){
        const next=read('ws',t);
        // I²S changes WS one serial clock before the next word's MSB.
        if(armed&&bits.length<width){
          if(!bits.length)start=t;bits+=read('sd',t);
          if(bits.length===width){
            const errors=[],data=unpack(bits,errors,'SD'),signed=td.integer(bits,true);
            emit('I²S '+(ws==='0'?'L':'R'),start,t,{channel:ws,data,signed:signed==null?null:format(signed)},errors);
          }
        }
        if(ws!==next){
          if(armed&&bits.length<width)emit('I²S',start??t,t,{bits},['过早切换字选择']);
          ws=next;armed=true;bits='';
        }
      }
      if(armed&&bits.length&&bits.length<width)emit('I²S',start,to,{bits},['音频字不完整']);
    }
    function oneWire(){
      const us=Number(opts.ticksPerUs)||(trace.seconds?1e-6/trace.seconds:0);
      if(!(us>0&&Number.isFinite(us)))throw Error('需要每微秒的刻度数');
      let start,text='',presence=null;
      for(const t of td.edges(sig.dq,'falling',from,to)){
        const k=td.upper(sig.dq.net.at,t);
        if(k>=sig.dq.net.at.length||sig.dq.net.at[k]>to||td.raw(sig.dq,k)!=='1'){emit('1-Wire',t,to,{},['低脉冲未结束']);break;}
        const end=sig.dq.net.at[k],low=(end-t)/us;
        if(low>=480){text='';presence=end;emit('复位',t,end,{lowUs:low});continue;}
        if(presence!=null&&t-presence<=65*us){
          emit('存在脉冲',t,end,{lowUs:low},low<60||low>240?['脉宽异常']:[]);presence=null;continue;
        }
        presence=null;
        if(!text)start=t;
        text=read('dq',t+15*us)+text;
        if(text.length===8){
          const errors=[],data=unpack(text,errors,'DQ');
          emit('1-Wire',start,Math.min(to,Math.max(end,t+15*us)),{data},errors,{bytes:typeof data==='number'?[data]:[]});text='';
        }
      }
      if(text)emit('1-Wire',start,to,{bits:text},['字节不完整']);
    }
    function simple(){
      const key=proto==='apb'?'pclk':proto==='ahb'?'hclk':'clk';
      let pending=null,setup=null;
      for(const t of td.edges(sig[key],opts.edge||'rising',from,to)){
        if(!on('reset_n',t)||!on('hresetn',t)||!on('presetn',t)||high('rst',t)){pending=setup=null;continue;}
        const issues=[];
        if(proto==='csr'){
          if(!high('wr',t))continue;
          out.push(beat(spec,t,k=>read(k,t)));continue;
        }
        if(proto==='ahb'){
          if(!high('hready',t))continue;
          // Address and data phases are pipelined. HREADY completes the
          // previous transfer and admits the next address on this edge.
          if(pending){
            const {write,address,start,size,errors}=pending;
            const data=val(write?'hwdata':'hrdata',t,errors);
            if(data==null)errors.push('数据线未采集');
            const response=val('hresp',t,errors);
            if(response)errors.push('HRESP 错误');
            emit(write?'AHB 写':'AHB 读',start,t,{write,address,data,size,response},errors);
            pending=null;
          }
          if(on('hsel',t)&&read('htrans',t)?.[0]==='1'){
            pending={start:t,address:val('haddr',t,issues),size:val('hsize',t,issues),
              write:high('hwrite',t),errors:issues};
            if(!/[01]/.test(read('hwrite',t)))issues.push('HWRITE 未知');
          }
          continue;
        }
        if(proto==='apb'){
          if(!high('psel',t)){setup=null;continue;}
          if(read('penable',t)==='0'){setup=t;continue;}
          if(!high('penable',t)||!on('pready',t))continue;
          if(setup==null)issues.push('未观察到建立周期');
          const write=high('pwrite',t),address=val('paddr',t,issues),data=val(write?'pwdata':'prdata',t,issues);
          if(data==null)issues.push('数据线未采集');
          if(high('pslverr',t))issues.push('PSLVERR');
          if(!/[01]/.test(read('pwrite',t)))issues.push('PWRITE 未知');
          emit(write?'APB 写':'APB 读',setup??t,t,{address,data,write,strobe:val('pstrb',t,issues)},issues);
          setup=null;continue;
        }
        if(!high('cyc',t)||!high('stb',t)){setup=null;continue;}
        if(setup==null)setup=t;
        const ack=high('ack',t),err=high('err',t),retry=high('rty',t);
        if(!ack&&!err&&!retry)continue;
        if(err||retry)issues.push(err?'ERR':'RTY');
        if(Number(err)+Number(ack)+Number(retry)>1)issues.push('多重应答');
        const write=high('we',t),address=val('adr',t,issues),data=val(write?'wdata':'rdata',t,issues);
        if(data==null)issues.push('数据线未采集');
        emit(write?'WB 写':'WB 读',setup,t,{write,address,data,select:val('sel',t,issues)},issues);setup=null;
      }
      if(pending)emit('AHB 等待数据',pending.start,to,{address:pending.address},['捕获末尾传输未完成']);
      if(setup!=null)emit('等待应答',setup,to,{},['捕获末尾传输未完成']);
    }
    function axi(){
      const full=proto==='axi';
      const addresses=[],payloads=[],reads=new Map(),responses=new Map();
      let aPos=0,dPos=0;
      const queue=(map,id)=>{if(!map.has(id))map.set(id,[]);return map.get(id);};
      function address(prefix,t){
        const issues=[];
        return {t,errors:issues,id:val(prefix+'id',t,issues)??0,address:val(prefix+'addr',t,issues),
          burst:val(prefix+'burst',t,issues)??1,size:val(prefix+'size',t,issues),length:(val(prefix+'len',t,issues)??0)+1,
          index:0};
      }
      function beat(a,t,data,write,issues,fields){
        const idx=a.index++;
        let addr=a.address;
        try{
          if(idx&&a.burst!==0){
            const base=BigInt(a.address),step=a.size==null?BigInt(Math.ceil(sig[write?'wdata':'rdata'].bits/8)):1n<<BigInt(a.size);
            let next=base-base%step+BigInt(idx)*step;
            if(a.burst===2){
              const span=step*BigInt(a.length),low=base-base%span;
              next=low+(next-low)%span;
            }else if(a.burst!==1)issues.push('保留的 BURST 编码');
            addr=format(next);
          }
        }catch{addr=null;issues.push('无法计算拍地址');}
        const all=[...a.errors,...issues];
        return emit((full?'AXI ':'AXI-Lite ')+(write?'写':'读'),Math.min(a.t,t),Math.max(a.t,t),
          {id:a.id,write,address:addr,data,beat:idx+1,beats:a.length,...fields},all);
      }
      for(const t of td.edges(sig.clk,opts.edge||'rising',from,to)){
        if(!on('reset_n',t)){
          addresses.length=payloads.length=0;aPos=dPos=0;reads.clear();responses.clear();continue;
        }
        const transfer=ch=>high(ch+'valid',t)&&high(ch+'ready',t);
        if(transfer('aw'))addresses.push(address('aw',t));
        if(transfer('w')){
          const errors=[];
          payloads.push({t,errors,data:val('wdata',t,errors),strobe:val('wstrb',t,errors),last:val('wlast',t,errors)});
        }
        while(aPos<addresses.length&&dPos<payloads.length){
          const a=addresses[aPos],d=payloads[dPos++];
          const expected=a.index+1===a.length;
          const last=!full||d.last==null?expected:!!d.last;
          if(sig.awlen&&last!==expected)d.errors.push('WLAST 与 AWLEN 不符');
          const record=beat(a,d.t,d.data,true,d.errors,{strobe:d.strobe});
          if(!a.rows)a.rows=[];
          a.rows.push(record);
          if(last||!Number.isInteger(a.length)){aPos++;if(sig.bvalid)queue(responses,a.id).push(a);}
        }
        if(transfer('b')){
          const errors=[],id=val('bid',t,errors)??0,response=val('bresp',t,errors);
          const a=responses.get(id)?.shift();
          if(!a)emit('AXI B',t,t,{id,response},['未观察到匹配写事务',...errors]);
          else for(const row of a.rows){
            row.fields.response=response;row.fields.ackTime=t;row.errors.push(...errors);
            if(response>1)row.errors.push('BRESP '+response);
          }
        }
        if(transfer('ar')){
          const a=address('ar',t);queue(reads,a.id).push(a);
        }
        if(transfer('r')){
          const errors=[],id=val('rid',t,errors)??0,response=val('rresp',t,errors),data=val('rdata',t,errors);
          if(response>1)errors.push('RRESP '+response);
          const q=reads.get(id),a=q?.[0];
          if(!a)emit('AXI R',t,t,{id,data,response},['未观察到匹配读地址',...errors]);
          else{
            const expected=a.index+1===a.length;
            const last=full&&sig.rlast?high('rlast',t):expected;
            if(sig.arlen&&last!==expected)errors.push('RLAST 与 ARLEN 不符');
            beat(a,t,data,false,errors,{response});
            if(last||!Number.isInteger(a.length))q.shift();
          }
        }
        // Periodically drop consumed prefixes. Completed transfers don't
        // keep their entire input staging queues alive.
        if(aPos>1024){addresses.splice(0,aPos);aPos=0;}
        if(dPos>1024){payloads.splice(0,dPos);dPos=0;}
      }
      for(const q of [addresses.slice(aPos),payloads.slice(dPos),...reads.values()])for(const item of q)
        emit('AXI 部分记录',item.t,to,{address:item.address,data:item.data},['缺少匹配通道或后续数据']);
      for(const q of responses.values())for(const a of q)for(const row of a.rows)row.errors.push('未记录写应答');
      out.sort((a,b)=>a.start-b.start||a.end-b.end);
    }
    function stream(){
      const axis=proto==='axis';
      const names=axis?['tvalid','tready','tdata','tkeep','tlast']:['valid','ready','data','keep','last'];
      const [valid,ready,data,keep,last]=names;
      let buffer=[],issues=[],start=null,end=null;
      function flush(t,cut=false){
        if(start==null)return;
        if(cut)issues.push('未采集到包尾');
        if(proto==='bytes')emit('字节流',start,t,{length:buffer.length},issues,{bytes:buffer});
        else{
          const row=wire.parse(proto,{start,end:t,bytes:buffer,errors:issues},opts);
          row.instance=instance;out.push(row);
        }
        buffer=[];issues=[];start=null;end=null;
      }
      if(!axis&&sig.data.bits%8!==0)throw Error('字节流数据宽度必须为 8 的倍数');
      for(const t of td.edges(sig.clk,opts.edge||'rising',from,to)){
        if(!on('reset_n',t)){if(start!=null)flush(end,true);continue;}
        if(!high(valid,t)||!on(ready,t))continue;
        if(axis){
          out.push(beat(spec,t,k=>read(k,t)));
        }else{
          const {bytes:items,issues:problems}=octets(read(data,t),read(keep,t),opts.msbFirst);
          if(start==null)start=t;
          end=t;issues.push(...problems);buffer.push(...items);
          if(high(last,t)||!sig[last]&&(!opts.frameBytes||buffer.length>=opts.frameBytes))flush(t);
        }
      }
      if(start!=null)flush(end,true);
    }
    if(proto==='uart')uart();
    else if(proto==='spi'||proto==='qspi')spi();
    else if(proto==='i2c')i2c();
    else if(proto==='i2s')i2s();
    else if(proto==='onewire')oneWire();
    else if(['csr','apb','ahb','wishbone'].includes(proto))simple();
    else if(proto==='axi'||proto==='axil')axi();
    else stream();
    return out;
  }
  function flattened(records){
    const bytes=[],times=[],ends=[],byteErrors=[];
    for(const row of records){
      if(!row.bytes?.length)continue;
      for(const byte of row.bytes){
        bytes.push(byte);times.push(row.start);ends.push(row.end);byteErrors.push(row.errors||[]);
      }
    }
    return {bytes,times,ends,byteErrors};
  }
  return {decode,register,flattened,beat,registerRefs,matches};
});
