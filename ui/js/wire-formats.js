/* Byte-oriented engineering records. Decoders consume captured octets only.
   Preserve offsets, per-byte timing, direction, bad frames and source errors. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF ||= {}).wire=api;
})(globalThis,function(){
  'use strict';
  const title={raw:'原始字节',fields:'自定义字段',modbusRtu:'Modbus RTU',modbusTcp:'Modbus TCP',
    can:'CAN · SocketCAN',canfd:'CAN FD · SocketCAN',ethernet:'Ethernet II',arp:'ARP',
    loopback:'Loopback',sll:'Linux SLL',sll2:'Linux SLL2',
    ipv4:'IPv4',ipv6:'IPv6',udp:'UDP',tcp:'TCP',icmp:'ICMP',icmp6:'ICMPv6',
    tlp:'PCIe · TLP',dllp:'PCIe · DLLP',usb:'USB 2.0',jesd:'JESD204B · 传输层'};
  function bytes(input){
    if(input instanceof Uint8Array)return input;
    if(input instanceof ArrayBuffer)return new Uint8Array(input);
    if(Array.isArray(input)&&input.every(n=>Number.isInteger(n)&&n>=0&&n<=255))return Uint8Array.from(input);
    throw Error('需要原始字节数组');
  }
  function hex(input,sep=' '){
    return Array.from(input,v=>v.toString(16).padStart(2,'0').toUpperCase()).join(sep);
  }
  function unhex(text){
    const value=String(text).trim().replace(/(?:^|[\s,])0x/gi,'').replace(/[\s,]/g,'');
    if(!/^(?:[\da-f]{2})*$/i.test(value))throw Error('HEX 每个字节需要两个十六进制数字');
    return Uint8Array.from(value.match(/../g)||[],v=>parseInt(v,16));
  }
  function crc16(data,crc=0xffff){
    for(const value of data){
      crc^=value;
      for(let i=0;i<8;i++)crc=(crc&1)?(crc>>>1)^0xa001:crc>>>1;
    }
    return crc;
  }
  function checksum(data){
    let sum=0;
    for(let i=0;i<data.length;i+=2){
      sum+=data[i]*256+(data[i+1]||0);sum=(sum&65535)+(sum>>>16);
    }
    return (~sum)&65535;
  }
  function integer(data,little=false,signed=false){
    let n=0n;
    for(let i=0;i<data.length;i++)n=(n<<8n)|BigInt(data[little?data.length-i-1:i]);
    if(signed)n=BigInt.asIntN(data.length*8,n);
    return n<=BigInt(Number.MAX_SAFE_INTEGER)&&n>=BigInt(Number.MIN_SAFE_INTEGER)?Number(n):n.toString();
  }
  function encode(fields,values,size){
    const output=new Uint8Array(size);
    for(const f of fields){
      const {offset,length,name,type}=f;
      if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||offset+length>size)throw Error('字段范围无效 '+name);
      const slice=output.subarray(offset,offset+length),value=values[name];
      const little=f.endian==='le';
      if(type==='hex'||type==='text'){
        const data=type==='text'?new TextEncoder().encode(value):unhex(value);
        if(data.length>length)throw Error('字段过长 '+name);
        slice.set(data);
      }else if(type==='float'&&(length===4||length===8)){
        new DataView(slice.buffer,slice.byteOffset,length)['setFloat'+length*8](0,Number(value),little);
      }else{
        const n=BigInt(value),width=length*8;
        if((type==='int'?BigInt.asIntN(width,n):BigInt.asUintN(width,n))!==n)throw Error('字段溢出 '+name);
        for(let i=0;i<length;i++)slice[little?i:length-1-i]=Number((n>>BigInt(i*8))&255n);
      }
    }
    return output;
  }
  function parse(id,input,opts={}){
    const packet=input?.bytes!=null?input:{bytes:input},data=bytes(packet.bytes),n=data.length;
    const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
    const errors=[...(packet.errors||[])],layers=[];
    const val=(at,len,little=false,signed=false)=>integer(data.subarray(at,at+len),little,signed);
    const hexAt=(at,len,sep='')=>hex(data.subarray(at,at+len),sep);
    const u16=(at,le=false)=>view.getUint16(at,le),u32=(at,le=false)=>view.getUint32(at,le);
    const ipv4=offset=>data.subarray(offset,offset+4).join('.');
    const ipv6=offset=>Array.from({length:8},(_,i)=>u16(offset+2*i).toString(16)).join(':');
    let payload=0,payloadEnd=n,current;
    function record(protocol,offset,length,label=title[protocol]){
      current={protocol,label,offset,length:Math.min(length,n-offset),fields:Object.create(null),ranges:Object.create(null),errors:[]};
      layers.push(current);return current;
    }
    function error(msg){
      current.errors.push(msg);errors.push((current.label||current.protocol)+' · '+msg);
    }
    function put(key,value,offset,length){
      current.fields[key]=value;
      if(offset!=null)current.ranges[key]=[offset,length];
    }
    function expect(offset,count,end=n){
      if(offset>=0&&count>=0&&offset+count<=end)return true;
      error('记录不完整，缺少 '+Math.max(0,offset+count-end)+' 字节');return false;
    }
    function fields(){
      current.label=opts.title||'自定义字段';
      const specs=opts.fields||[];
      for(const item of specs){
        const {offset,length,type='uint',name,endian}=item;
        if(!name||Object.hasOwn(current.fields,name))throw Error('字段名称缺失或重复');
        if(!Number.isInteger(offset)||!Number.isInteger(length)||offset<0||length<1)throw Error('非法字段范围 '+name);
        if(!expect(offset,length)){put(name,null);continue;}
        const block=data.subarray(offset,offset+length),le=endian==='le';
        let v;
        if(type==='hex')v=hex(block);
        else if(type==='text')v=new TextDecoder().decode(block);
        else if(type==='float'&&(length===4||length===8))v=view['getFloat'+length*8](offset,le);
        else if(type==='uint'||type==='int')v=val(offset,length,le,type==='int');
        else throw Error('未知字段类型或位宽 '+name);
        if(item.scale!=null||item.bias!=null){
          if(typeof v!=='number')throw Error('无法精确换算 '+name);
          v=v*Number(item.scale??1)+Number(item.bias??0);
        }
        put(name,v,offset,length);
        if(item.expect!=null&&String(item.expect)!==String(v))error(name+' 不匹配');
      }
      if(opts.check==='xor'&&(!n||data.reduce((v,b)=>v^b,0)!==0))error('XOR 校验失败');
      if(opts.check==='modbus'&&(n<2||crc16(data)!==0))error('CRC16 校验失败');
      if(opts.check==='sum8'&&(!n||data.reduce((v,b)=>(v+b)&255,0)!==0))error('SUM8 校验失败');
    }
    function modbus(tcp,base=0,end=n){
      let p=base;
      if(tcp){
        if(!expect(p,8,end))return;
        put('transaction',u16(p),p,2);put('protocol',u16(p+2),p+2,2);
        const size=u16(p+4);put('length',size,p+4,2);
        if(size<2||size>254||p+6+size!==end||u16(p+2)!==0)error('MBAP 长度或协议标识异常');
        end=Math.min(end,p+6+size);p+=6;
      }else{
        if(!expect(0,4))return;
        end-=2;put('crc',u16(end,true),end,2);
        if(crc16(data)!==0)error('CRC16 校验失败');
      }
      if(!expect(p,2,end))return;
      put('unit',data[p],p,1);
      const fc=data[p+1];put('function',fc,p+1,1);p+=2;
      if(fc&128){
        if(expect(p,1,end)){put('exception',data[p],p,1);error('设备返回异常码 '+data[p]);}
      }else if([1,2,3,4,5,6,15,16].includes(fc)){
        const response=opts.response??(fc<=4&&end-p!==4);
        if(fc<=4&&response){
          if(!expect(p,1,end))return;
          const count=data[p];put('count',count,p++,1);
          if(count!==end-p)error('返回字节数不符');
          if(fc>=3){
            if((end-p)%2)error('寄存器字数不完整');
            put('registers',Array.from({length:Math.floor((end-p)/2)},(_,i)=>u16(p+2*i)),p,end-p);
          }else put('bits',hexAt(p,end-p),p,end-p);
        }else if(expect(p,4,end)){
          put('address',u16(p),p,2);put(fc===5||fc===6?'value':'quantity',u16(p+2),p+2,2);
          if((fc===15||fc===16)&&p+4<end){
            const count=data[p+4];put('count',count,p+4,1);
            if(count!==end-p-5||count!==(fc===16?u16(p+2)*2:Math.ceil(u16(p+2)/8)))error('写入字节数不符');
            put('data',hexAt(p+5,end-p-5),p+5,end-p-5);
          }
        }
      }else put('data',hexAt(p,end-p),p,end-p);
    }
    function can(){
      if(!expect(0,8))return;
      const raw=u32(0,opts.endian!=='be'),eff=!!(raw&0x80000000),req=!!(raw&0x40000000);
      const fd=id==='canfd',len=data[4];
      put('id',raw&(eff?0x1fffffff:0x7ff),0,4);
      put('extended',eff,0,4);put('rtr',req,0,4);put('length',len,4,1);
      if(raw&0x20000000)error('SocketCAN 错误帧');
      if(fd){
        put('brs',!!(data[5]&1),5,1);put('esi',!!(data[5]&2),5,1);
        if(req||![0,1,2,3,4,5,6,7,8,12,16,20,24,32,48,64].includes(len))error('CAN FD 长度或帧类型无效');
      }else if(len>8)error('经典 CAN 超出 8 字节');
      payload=8;payloadEnd=req?8:Math.min(8+len,n);
      if(!req&&expect(8,len))put('data',hexAt(8,len,' '),8,len);
    }
    function network(proto,p=0,end=n,depth=0){
      if(depth>12){error('套叠层数异常');return;}
      const cur=record(proto,p,end-p);
      const ethType=v=>({2048:'ipv4',34525:'ipv6',2054:'arp'})[v];
      const transport=v=>({1:'icmp',6:'tcp',17:'udp',58:'icmp6',4:'ipv4',41:'ipv6'})[v];
      const next=(kind,at,limit=end)=>{
        cur.length=at-p;payload=at;payloadEnd=limit;
        if(kind&&at<=limit)network(kind,at,limit,depth+1);
      };
      if(proto==='loopback'){
        if(!expect(p,4,end))return;
        // DLT_NULL uses host byte order, DLT_LOOP network byte order.
        const family=u32(p)||0,af=family<256?family:u32(p,true);
        put('family',af,p,4);
        next(af===2?'ipv4':[10,23,24,28,30].includes(af)?'ipv6':null,p+4);
      }else if(proto==='sll'||proto==='sll2'){
        const v2=proto==='sll2',length=v2?20:16;
        if(!expect(p,length,end))return;
        const at=v2?p:p+14,key=u16(at);
        put('etherType','0x'+key.toString(16).padStart(4,'0'),at,2);
        if(v2)put('ifIndex',u32(p+4),p+4,4);
        put('packetType',v2?data[p+10]:u16(p),v2?p+10:p,v2?1:2);
        next(ethType(key),p+length);
      }else if(proto==='ethernet'){
        if(!expect(p,14,end))return;
        put('destination',hexAt(p,6,':'),p,6);put('source',hexAt(p+6,6,':'),p+6,6);
        let key=u16(p+12),off=p+14,index=0;
        while([0x8100,0x88a8,0x9100].includes(key)){
          if(!expect(off,4,end))return;
          put('vlan'+index,u16(off)&0xfff,off,2);put('pcp'+index,u16(off)>>>13,off,2);
          index++;key=u16(off+2);off+=4;
        }
        put('etherType','0x'+key.toString(16).padStart(4,'0'),off-2,2);
        next(ethType(key),off);
      }else if(proto==='arp'){
        if(!expect(p,8,end))return;
        put('hardware',u16(p),p,2);put('protocol',u16(p+2),p+2,2);
        const h=data[p+4],l=data[p+5];put('operation',u16(p+6),p+6,2);
        if(!expect(p+8,2*(h+l),end))return;
        for(let i=0;i<2;i++){
          const who=i?'target':'sender',pos=p+8+i*(h+l);
          put(who+'Mac',hexAt(pos,h,':'),pos,h);
          put(who+'IP',l===4?ipv4(pos+h):hexAt(pos+h,l),pos+h,l);
        }
        next(null,p+8+2*(h+l));
      }else if(proto==='ipv4'){
        if(!expect(p,20,end))return;
        const header=(data[p]&15)*4,size=u16(p+2),flag=u16(p+6);
        if(data[p]>>>4!==4||header<20||size<header){error('IPv4 头长度或版本无效');return;}
        if(!expect(p,header,end))return;
        expect(p,size,end);
        put('headerBytes',header,p,1);put('length',size,p+2,2);put('identification',u16(p+4),p+4,2);
        put('fragmentOffset',(flag&8191)*8,p+6,2);put('moreFragments',!!(flag&8192),p+6,2);
        put('ttl',data[p+8],p+8,1);put('protocol',data[p+9],p+9,1);
        put('source',ipv4(p+12),p+12,4);put('destination',ipv4(p+16),p+16,4);
        put('checksum',u16(p+10),p+10,2);
        if(opts.ipChecksum!==false&&checksum(data.subarray(p,p+header))!==0)error('IPv4 头校验失败');
        next((flag&0x3fff)?null:transport(data[p+9]),p+header,Math.min(end,p+size));
      }else if(proto==='ipv6'){
        if(!expect(p,40,end))return;
        if(data[p]>>>4!==6){error('IPv6 版本无效');return;}
        const length=u16(p+4),limit=Math.min(end,p+40+length);
        expect(p+40,length,end);
        put('flow',u32(p)&0xfffff,p,4);put('payloadLength',length,p+4,2);put('nextHeader',data[p+6],p+6,1);
        put('hopLimit',data[p+7],p+7,1);put('source',ipv6(p+8),p+8,16);put('destination',ipv6(p+24),p+24,16);
        let at=p+40,key=data[p+6],fragment=false;
        const ext=[];
        while([0,43,44,51,60].includes(key)){
          if(!expect(at,2,limit))return;
          const size=key===44?8:key===51?(data[at+1]+2)*4:(data[at+1]+1)*8;
          if(!expect(at,size,limit))return;
          ext.push(key);if(key===44){fragment=(u16(at+2)&0xfff9)!==0;put('fragmentOffset',u16(at+2)&0xfff8,at+2,2);}
          key=data[at];at+=size;
          if(fragment)break;
        }
        if(ext.length)put('extensions',ext,p+40,at-p-40);
        next(fragment?null:transport(key),at,limit);
      }else if(proto==='tcp'||proto==='udp'){
        const tcp=proto==='tcp',min=tcp?20:8;
        if(!expect(p,min,end))return;
        const source=u16(p),dest=u16(p+2);
        put('sourcePort',source,p,2);put('destinationPort',dest,p+2,2);
        if(tcp){
          const size=(data[p+12]>>>4)*4;
          if(size<20||!expect(p,size,end)){error('TCP 头长度无效');return;}
          put('seq',u32(p+4),p+4,4);put('ack',u32(p+8),p+8,4);put('flags',data[p+13],p+13,1);put('window',u16(p+14),p+14,2);
          put('payloadBytes',end-p-size,p+12,1);
          next((source===502||dest===502)&&end-p-size>=8?'modbusTcp':null,p+size);
        }else{
          const size=u16(p+4);
          if(size<8){error('UDP 长度无效');return;}
          put('length',size,p+4,2);put('checksum',u16(p+6),p+6,2);expect(p,size,end);
          next(null,p+8,Math.min(end,p+size));
        }
      }else if(proto==='icmp'||proto==='icmp6'){
        if(!expect(p,4,end))return;
        put('type',data[p],p,1);put('code',data[p+1],p+1,1);put('checksum',u16(p+2),p+2,2);
        const echo=(proto==='icmp'?[0,8]:[128,129]).includes(data[p]);
        if(echo&&expect(p,8,end)){put('identifier',u16(p+4),p+4,2);put('seq',u16(p+6),p+6,2);next(null,p+8);}
        else next(null,p+4);
      }else if(proto==='modbusTcp')modbus(true,p,end);
    }
    function tlp(){
      // PCIe conventional TLPs, header DW0 first, MS byte of each DW first.
      if(!expect(0,12))return;
      const fmt=data[0]>>>5,type=data[0]&31,hasPayload=!!(fmt&2),header=fmt&1?16:12;
      const length=(u16(2)&1023)||1024;
      const kinds={0:hasPayload?'MWr':'MRd',1:'MRdLk',2:hasPayload?'IOWr':'IORd',4:hasPayload?'CfgWr0':'CfgRd0',
        5:hasPayload?'CfgWr1':'CfgRd1',10:hasPayload?'CplD':'Cpl',11:hasPayload?'CplDLk':'CplLk'};
      put('fmt',fmt,0,1);put('type',type,0,1);put('kind',kinds[type]||'Other',0,1);
      put('trafficClass',(data[1]>>>4)&7,1,1);put('lengthDW',length,2,2);
      const digest=!!(data[2]&128);
      put('digest',digest,2,1);put('poisoned',!!(data[2]&64),2,1);
      if(fmt>3){error('前缀或非传统 TLP 需要专用记录格式');return;}
      if(!expect(0,header))return;
      if(type===10||type===11){
        put('completer',u16(4),4,2);put('status',data[6]>>>5,6,1);put('byteCount',(u16(6)&4095)||4096,6,2);
        put('requester',u16(8),8,2);put('tag',data[10],10,1);put('lowerAddress',data[11]&127,11,1);
      }else if(Object.hasOwn(kinds,type)){
        put('requester',u16(4),4,2);put('tag',data[6],6,1);
        put('lastBE',data[7]>>>4,7,1);put('firstBE',data[7]&15,7,1);
        if(type===4||type===5){
          put('target',u16(8),8,2);put('register',u16(10)&0xffc,10,2);
        }else{
          const addr=BigInt('0x'+hexAt(8,header-8))&~3n;
          put('address','0x'+addr.toString(16).toUpperCase(),8,header-8);
        }
      }else error('仅解析公共头部');
      const count=hasPayload?length*4:0;
      if(n!==header+count+(digest?4:0))error('TLP 数据长度与头部不符');
      payload=header;payloadEnd=Math.min(n,header+count);
      if(count)put('payloadBytes',payloadEnd-payload,header,payloadEnd-payload);
    }
    function dllp(){
      if(!expect(0,4))return;
      const type=data[0],flow=type&0xf8;
      put('type',type,0,1);
      if(type===0||type===16){
        put('kind',type?'NAK':'ACK',0,1);put('sequence',u16(2)&0xfff,2,2);
      }else if([0x40,0x50,0x60,0x80,0x90,0xa0,0xc0,0xd0,0xe0].includes(flow)){
        put('kind',({64:'InitFC1',128:'UpdateFC',192:'InitFC2'})[type&192]+' '+['P','NP','Cpl'][(type>>4)&3],0,1);
        put('vc',type&7,0,1);put('headerCredits',(u16(1)>>>6)&255,1,2);put('dataCredits',u16(2)&4095,2,2);
      }else{put('kind','Other',0,1);put('body',hexAt(1,3),1,3);}
      if(n===6)put('crcRecorded',hexAt(4,2),4,2);
      else if(n!==4)error('DLLP 记录应含 4 个正文或 6 个带校验的字节');
    }
    function usb(){
      // PID-first octets, NRZI decoding and bit unstuffing have already been done.
      if(!expect(0,1))return;
      const v=data[0],pid=v&15;
      const name=['RESERVED','OUT','ACK','DATA0','PING','SOF','NYET','DATA2','SPLIT','IN','NAK','DATA1','PRE/ERR','SETUP','STALL','MDATA'][pid];
      put('pid',name,0,1);
      if(((v>>>4)^pid)!==15)error('PID 反码错误');
      if([1,4,5,9,13].includes(pid)){
        if(!expect(0,3))return;
        if(n!==3)error('令牌长度无效');
        const token=u16(1,true);
        if(pid===5)put('frame',token&0x7ff,1,2);
        else{put('address',token&127,1,1);put('endpoint',(token>>>7)&15,1,2);}
        let crc=31;
        for(let i=0;i<11;i++)crc=(crc>>>1)^(((crc^(token>>>i))&1)?0x14:0);
        put('crc5',token>>>11,2,1);
        if((crc^31)!==(token>>>11))error('CRC5 校验失败');
      }else if([3,7,11,15].includes(pid)){
        if(!expect(0,3))return;
        payload=1;payloadEnd=n-2;put('bytes',n-3,1,n-3);put('crc16',u16(n-2,true),n-2,2);
        if((crc16(data.subarray(1,n-2))^0xffff)!==u16(n-2,true))error('CRC16 校验失败');
      }else if(pid===8){error('仅解析 SPLIT 的 PID');}
      else if(n!==1||pid===0)error('握手长度或 PID 无效');
    }
    function jesd(){
      // JESD204B converter samples after lane alignment, descrambling and
      // reassembly. One octet-aligned N' container per sample, MSB first.
      const width=Number(opts.containerBits??16),bits=Number(opts.sampleBits??width),m=Number(opts.converters??1);
      if(![8,16,24,32].includes(width)||!Number.isInteger(bits)||bits<1||bits>width||!Number.isInteger(m)||m<1||m>256)
        throw Error('请检查 N、N′ 和转换器数量');
      const stride=width/8,values=[],dataMask=2**(width-bits);
      for(let p=0;p+stride<=n;p+=stride){
        let sample=Math.floor(val(p,stride)/dataMask);
        if(opts.signed!==false&&sample>=2**(bits-1))sample-=2**bits;
        values.push(sample);
      }
      if(n%(stride*m)!==0)error('转换器样本组不完整');
      put('N',bits);put('Nprime',width);put('M',m);put('samples',values,0,n);
    }
    if(!Object.hasOwn(title,id))throw Error('未知协议 '+id);
    if(['loopback','sll','sll2','ethernet','arp','ipv4','ipv6','tcp','udp','icmp','icmp6'].includes(id))network(id);
    else{
      record(id,0,n);
      if(id==='fields')fields();
      else if(id==='modbusRtu'||id==='modbusTcp')modbus(id==='modbusTcp');
      else if(id==='can'||id==='canfd')can();
      else if(id==='tlp')tlp();
      else if(id==='dllp')dllp();
      else if(id==='usb')usb();
      else if(id==='jesd')jesd();
      else put('length',n,0,n);
    }
    const last=layers.at(-1);
    return {protocol:id,label:layers.map(x=>x.label).join(' › '),source:packet.source,direction:packet.direction,
      start:packet.start??packet.times?.[0],end:packet.end??packet.ends?.[n-1]??packet.times?.[n-1]??packet.start,
      layers,fields:last.fields,bytes:data,errors,payload,payloadEnd};
  }
  function packets(id,input,options={}){
    // Keep the source's own timing. No synthetic baud ticks are assigned
    // to serial reads that only provide one arrival timestamp.
    const record=input?.bytes!=null?input:{bytes:input},data=bytes(record.bytes);
    const length=Number(options.frameBytes||0),prefix=options.prefix?unhex(options.prefix):null;
    if(!length&&!prefix)return [parse(id,record,options)];
    if(!Number.isSafeInteger(length)||length<1||length<(prefix?.length||0))throw Error('请指定有效的帧字节数');
    const rows=[];
    for(let i=0;i<data.length;){
      if(prefix&&!prefix.every((v,j)=>v===data[i+j])){i++;continue;}
      const end=Math.min(data.length,i+length);
      const frame={source:record.source,direction:record.direction,bytes:data.subarray(i,end),
        start:record.times?.[i]??record.start,end:record.ends?.[end-1]??record.times?.[end-1]??record.end,
        errors:[...(record.errors||[]),...(record.byteErrors?.slice(i,end).flat()||[])]};
      if(end-i!==length)frame.errors.push('帧不完整');
      const row=parse(id,frame,options);
      row.offset=i;rows.push(row);
      i=end;
    }
    return rows;
  }
  return Object.freeze({title,bytes,hex,unhex,crc16,checksum,encode,integer,parse,packets});
});
