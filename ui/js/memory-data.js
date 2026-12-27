/* Memory state, as recorded. A missing bit '?' is distinct from X and Z.
   Per-address histories use periodic checkpoints and intervening writes;
   moving a cursor neither replays the whole design nor clones a memory. */
(function(root,make){
  if(typeof module==='object'&&module.exports)module.exports=make(require('./trace-data'));
  else root.SF.memoryData=make(root.SF.traceData);
})(globalThis,function(td){
  'use strict';
  const integer=(s,what='地址')=>{
    const raw=String(s).trim().replaceAll('_','');
    if(!/^(?:\d+|0x[\da-f]+|0b[01]+|0o[0-7]+)$/i.test(raw))throw Error(what+' 需要非负整数');
    return BigInt(raw);
  };
  const hex=n=>'0x'+BigInt(n).toString(16).toUpperCase();
  const unknown=width=>'?'.repeat(width);
  const validWidth=w=>{if(!Number.isInteger(w)||w<=0||w>1048576)throw Error('无效的存储字位宽');return w;};
  const trim=(text,width)=>{
    const pad=/^[xz?]/.test(text)?text[0]:'0';
    if(text.length>width&&text.slice(0,text.length-width).split('').some(d=>d!==pad))throw Error('存储字超出位宽');
    return text.slice(-width).padStart(width,pad);
  };
  function parseWord(text,width,base='HEX'){
    const t=String(text).trim().replaceAll('_','').toLowerCase();validWidth(width);
    if(!t)throw Error('空的存储字');
    const p=/^0([box])([0-9a-fxz?]+)$/.exec(t);
    if(p&&base==='AUTO')return parseWord(p[2],width,{b:'BIN',o:'OCT',x:'HEX'}[p[1]]);
    if(base==='DEC'||base==='UNS'){
      if(!/^-?\d+$/.test(t))throw Error('无效十进制数据');
      const n=BigInt(t),edge=1n<<BigInt(width);
      if(n<0&&(base==='UNS'||n<-(edge/2n))||n>=edge)throw Error('存储字超出位宽');
      return BigInt.asUintN(width,n).toString(2).padStart(width,'0');
    }
    const unit=base==='BIN'?1:base==='OCT'?3:4;
    let out='';
    for(const c of t){
      if('xz?'.includes(c)){out+=c.repeat(unit);continue;}
      const n=parseInt(c,2**unit);
      if(!Number.isFinite(n))throw Error('无效存储字 '+text);
      out+=n.toString(2).padStart(unit,'0');
    }
    return trim(out,width);
  }
  function format(value,radix='HEX',strict=false){
    if(!value)return '—';
    if(radix==='BIN')return value;
    if(radix==='DEC'||radix==='UNS'){
      if(/[^01]/.test(value))return value;
      return td.integer(value,radix==='DEC').toString();
    }
    let result='';
    for(let i=0;i<value.length;){
      const end=i+(i===0?(value.length%4||4):4),group=value.slice(i,end);i=end;
      if(/^[01]+$/.test(group))result+=parseInt(group,2).toString(16).toUpperCase();
      else if(/^(?:x+|z+|\?+)$/.test(group))result+=group[0];
      else if(strict)throw Error('混合未知位无法无损导出为十六进制，请用 CSV');
      else return '0b'+value;
    }
    return result;
  }
  function applyMask(previous,value,mask){
    if(!mask)return value;
    if(mask.length!==Math.ceil(value.length/8)||/[^01xz]/.test(mask))throw Error('字节使能与总线不匹配');
    const old=previous||unknown(value.length);
    let result='';
    for(let i=0;i<value.length;i++){
      const enable=mask[mask.length-1-Math.floor((value.length-1-i)/8)];
      result+=enable==='1'?value[i]:enable==='0'||old[i]===value[i]?old[i]:'?';
    }
    return result;
  }
  function after(list,tick){
    let l=0,r=list.length;
    while(l<r){const m=Math.floor((l+r)/2);if(list[m].t<=tick)l=m+1;else r=m;}
    return l;
  }
  function directArrays(signals){
    const groups=new Map();
    for(const s of signals){
      const m=/^(.+?)((?:\[-?\d+\])+)$/.exec(s.name);
      if(!m)continue;
      const indices=Array.from(m[2].matchAll(/\[(-?\d+)\]/g),v=>BigInt(v[1]));
      const key=m[1]+'·'+indices.length+'·'+s.bits;
      let g=groups.get(key);
      if(!g){
        g={name:m[1],kind:'capture',width:s.bits,items:[],min:indices.slice(),max:indices.slice()};groups.set(key,g);
      }
      indices.forEach((v,j)=>{if(v<g.min[j])g.min[j]=v;if(v>g.max[j])g.max[j]=v;});
      g.items.push({name:s.name,indices});
    }
    for(const g of groups.values()){
      g.shape=g.min.map((m,j)=>g.max[j]-m+1n);
      g.base=g.shape.length===1&&g.min[0]>=0n?g.min[0]:0n;
      g.lookup=new Map();
      for(const it of g.items){
        it.address=it.indices.reduce((a,n,i)=>a*g.shape[i]+n-g.min[i],0n)+g.base;
        g.lookup.set(it.address,it);
      }
      g.end=g.base+g.shape.reduce((a,b)=>a*b,1n)-1n;
    }
    return [...groups.values()];
  }
  class History{
    constructor(width,kind='write'){
      this.width=validWidth(width);this.kind=kind;this.lines=new Map();this.bad=[];
      this.serial=0;this.last=null;this.first=null;this.writes=0;
    }
    event(tick,address,data,mask=null){
      const t=integer(tick,'时刻'),n=this.serial++;
      if(this.last!=null&&t<this.last)throw Error('写入记录时间倒序');
      this.last=t;
      if(address==null){this.bad.push({t,n});return;}
      const a=integer(address);
      if(!data||data.length!==this.width||/[^01xz?]/.test(data))throw Error('写入数据格式错误');
      if(mask&&/^0+$/.test(mask))return;
      let line=this.lines.get(a);
      if(!line){line={records:[],tail:null};this.lines.set(a,line);}
      const records=line.records,old=records.at(-1);
      const reset=old&&this.bad.at(-1)?.n>old.n;
      line.tail=applyMask(reset?null:line.tail,data,mask);
      const point={t,n,data,mask,reset:!!reset};
      if(records.length%32===0)point.snapshot=line.tail;
      records.push(point);this.writes++;
      if(this.first==null||a<this.first)this.first=a;
      if(this.end==null||a>this.end)this.end=a;
    }
    find(value,from,to,tick){
      let best=null;
      for(const a of this.lines.keys()){
        if(a<from||a>to||best!=null&&a>=best)continue;
        if(this.at(a,tick).value===value)best=a;
      }
      for(const {lo,hi,values} of this.spans||[]){
        if(lo>to||hi<from)continue;
        for(let i=0;i<values.length;i++){
          if(values[i]!==value)continue;
          const len=BigInt(values.length),base=lo+BigInt(i);
          let a=base>=from?base:base+((from-base+len-1n)/len)*len;
          while(a<=hi&&a<=to&&(best==null||a<best)){
            if(this.at(a,tick).value===value){best=a;break;}
            const covers=[...this.spans].reverse().find(span=>span.lo<=a&&span.hi>=a);
            if(covers?.values.length===1&&covers.values[0]!==value)a+=((covers.hi-a)/len+1n)*len;
            else a+=len;
          }
        }
      }
      return best;
    }
    at(address,tick){
      const a=integer(address),t=integer(tick),line=this.lines.get(a)?.records;
      const i=line?after(line,t)-1:-1;
      const out={address:a,value:null,origin:'missing',event:null};
      if(i<0){
        for(let j=(this.spans?.length||0)-1;j>=0;j--){
          const {lo,hi,values}=this.spans[j];
          if(a>=lo&&a<=hi)return {...out,origin:this.kind,value:values[Number((a-lo)%BigInt(values.length))]};
        }
        return out;
      }
      const recent=line[i],bad=this.bad[after(this.bad,t)-1];
      out.event=recent.t;
      if(bad&&bad.n>recent.n){out.uncertain=bad.t;return out;}
      const start=i-i%32;
      let value=line[start].snapshot;
      for(let j=start+1;j<=i;j++){
        const change=line[j];
        value=applyMask(change.reset?null:value,change.data,change.mask);
      }
      return {...out,value,origin:this.kind};
    }
  }
  function syncLog(raw,port){
    const trace=td.index(raw);
    const log=new History(trace.signal(port.data).bits);
    for(const t of td.edges(trace.signal(port.clock),port.edge||'rising',trace.from,trace.to)){
      if(port.enable&&trace.read(port.enable,t)!=='1')continue;
      if(port.ready&&trace.read(port.ready,t)!=='1')continue;
      if(port.resetN&&trace.read(port.resetN,t)!=='1')continue;
      const addr=td.integer(trace.read(port.address,t));
      log.event(BigInt(t),addr==null?null:addr+integer(port.base||0),trace.read(port.data,t),port.mask?trace.read(port.mask,t):null);
    }
    return log;
  }
  function snapshot(log,addresses,at,prior){
    return addresses.map(address=>{
      const hit=log.at(address,at);
      if(prior!=null){
        hit.previous=log.at(address,prior).value;hit.changed=hit.previous!==hit.value;
      }
      return hit;
    });
  }
  function parseIntel(text,put,width,order,origin){
    if(width%8)throw Error('Intel HEX 需要完整字节宽度');
    const step=BigInt(width/8),words=new Map();let high=0n,end=false;
    for(const s of text.trim().split(/\r?\n/).map(line=>line.trim()).filter(Boolean)){
      if(end||!/^:(?:[\da-fA-F]{2}){5,}$/.test(s))throw Error('Intel HEX 记录格式无效');
      const b=Array.from(s.slice(1).match(/../g),x=>parseInt(x,16));
      if(b[0]!==b.length-5||b.reduce((n,x)=>n+x,0)%256)throw Error('Intel HEX 长度或校验错误');
      const offset=b[1]*256+b[2],kind=b[3],record=b.slice(4,-1);
      if(kind===1){if(offset||record.length)throw Error('EOF 记录无效');end=true;continue;}
      if(kind===2||kind===4){
        if(offset||record.length!==2)throw Error('扩展地址无效');
        high=BigInt(record[0]*256+record[1])<<BigInt(kind===2?4:16);continue;
      }
      if((kind===3||kind===5)&&!offset&&record.length===4)continue;
      if(kind!==0)throw Error('未知的 Intel HEX 记录类型');
      for(const [j,v] of record.entries()){
        const address=high+BigInt(offset+j),key=address/step,slot=Number(address%step);
        let word=words.get(key);
        if(!word){word=Array(Number(step)).fill('????????');words.set(key,word);}
        const i=order==='little'?Number(step)-1-slot:slot;
        if(word[i]!=='????????')throw Error('Intel HEX 地址重叠');
        word[i]=v.toString(2).padStart(8,'0');
      }
    }
    if(!end)throw Error('Intel HEX 缺少结束记录');
    for(const [a,word] of words)put(origin+a,word.join(''));
  }
  function parse(formatName,data,{width=8,base=0n,endian='little'}={}){
    width=validWidth(width);base=integer(base);
    const kind=formatName.toLowerCase();
    const map=new Map();
    const put=(address,value)=>{
      if(map.has(address))throw Error('导入地址重复 '+hex(address));
      map.set(address,value);
    };
    const seq=(words,radix)=>{
      let next=base;
      for(const item of words){
        if(!item)continue;
        if(item.startsWith('@')){next=base+integer('0x'+item.slice(1));continue;}
        put(next++,parseWord(item,width,radix));
      }
    };
    if(kind==='bin'){
      const bytes=data instanceof Uint8Array?data:new Uint8Array(data);
      const step=width/8;
      if(!Number.isInteger(step)||bytes.length%step)throw Error('二进制长度未对齐到完整存储字');
      for(let j=0;j<bytes.length;j+=step){
        let value='';
        for(let i=0;i<step;i++)value+=bytes[j+(endian==='little'?step-1-i:i)].toString(2).padStart(8,'0');
        put(base+BigInt(j/step),value);
      }
    }else{
      const text=(typeof data==='string'?data:new TextDecoder('utf-8',{fatal:true}).decode(data)).trim();
      if(kind==='hex'||kind==='mem'||kind==='ihex'){
        if(text[0]===':'||kind==='ihex')parseIntel(text,put,width,endian,base);
        else seq(text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,' ').split(/[\s,]+/),'HEX');
      }else if(kind==='csv'){
        const lines=text.split(/\r?\n/);
        if(/^\s*(?:address|地址)\s*,/i.test(lines[0]))lines.shift();
        for(const line of lines){
          if(!line.trim())continue;
          const [addr,value]=line.trim().split(',').map(t=>t.trim().replace(/^"|"$/g,''));
          if(!value)throw Error('CSV 需要地址和数值两列');
          put(base+integer(addr),parseWord(value,width,'AUTO'));
        }
      }else if(kind==='coe'){
        const clean=text.replace(/^\s*;[^\r\n]*/gm,'');
        const header=/memory_initialization_radix\s*=\s*(2|8|10|16)\s*;/i.exec(clean);
        const body=/memory_initialization_vector\s*=\s*([^;]+);/i.exec(clean);
        if(!header||!body)throw Error('缺少 COE 进制或向量');
        seq(body[1].trim().split(/[\s,]+/),{2:'BIN',8:'OCT',10:'DEC',16:'HEX'}[header[1]]);
      }else if(kind==='mif'){
        const clean=text.replace(/%[\s\S]*?%|--[^\n]*/g,' ');
        const take=k=>{
          const v=new RegExp('\\b'+k+'\\s*=\\s*([a-z\\d]+)\\s*;','i').exec(clean);
          if(!v)throw Error('MIF 头缺少 '+k);return v[1].toUpperCase();
        };
        const n=validWidth(+take('WIDTH')),depth=integer(take('DEPTH'),'深度');
        if(n!==width)throw Error('请设置与 MIF 相同的 '+n+' 位字宽');
        const addr=take('ADDRESS_RADIX'),radix=take('DATA_RADIX');
        const prefix={BIN:'0b',OCT:'0o',DEC:'',UNS:'',HEX:'0x'};
        if(!Object.hasOwn(prefix,addr)||!Object.hasOwn(prefix,radix))throw Error('MIF 进制无效');
        const start=/CONTENT\s+BEGIN([\s\S]+?)END\s*;/i.exec(clean);
        if(!start)throw Error('MIF 缺少 CONTENT 段');
        for(const entry of start[1].split(';')){
          if(!entry.trim())continue;
          const pair=entry.split(':');
          if(pair.length!==2)throw Error('MIF 记录缺少地址或数据');
          const range=/^\[\s*(\w+)\s*\.\.\s*(\w+)\s*\]$/.exec(pair[0].trim());
          const source=pair[1].trim().split(/[\s,]+/).map(word=>parseWord(word,width,radix));
          const lo=integer(prefix[addr]+(range?range[1]:pair[0].trim()));
          const hi=range?integer(prefix[addr]+range[2]):lo+BigInt(source.length)-1n;
          if(lo>hi||hi>=depth)throw Error('MIF 范围超出声明的深度');
          // Constant and repeated MIF ranges stay compact. Individual
          // definitions take precedence over initialization ranges.
          if(range){(map.spans??=[]).push({lo:base+lo,hi:base+hi,values:source});}
          else source.forEach((v,i)=>put(base+lo+BigInt(i),v));
        }
      }else throw Error('当前格式不受支持');
    }
    if(!map.size&&!map.spans?.length)throw Error('没有可导入的存储字');
    const result=new History(width,'import');
    for(const [address,value] of map)result.event(0n,address,value);
    result.spans=map.spans||[];
    for(const span of result.spans){
      if(result.first==null||span.lo<result.first)result.first=span.lo;
      if(result.end==null||span.hi>result.end)result.end=span.hi;
    }
    return result;
  }
  function serialize(type,rows,width,{endian='little',origin=0n}={}){
    const lines=[];let last=null;
    const requireKnown=type==='bin'||type==='coe'||type==='mif';
    origin=integer(origin);
    for(const cell of rows){
      const address=integer(cell.address)-origin;
      if(address<0n||last!=null&&address<=last)throw Error('导出地址应递增');
      if(cell.value==null||cell.value.includes('?')){
        if(type==='csv'){
          lines.push([hex(address),'0b'+(cell.value||unknown(width)),cell.origin||'missing',cell.event??''].join(','));last=address;continue;
        }
        throw Error(hex(address)+' 含缺失数据，请使用 CSV');
      }
      const v=cell.value;
      if(v.length!==width)throw Error('无效的字长');
      if(requireKnown&&/[^01]/.test(v))throw Error(hex(address)+' 含 X/Z，不能无损导出此格式');
      if(type==='csv')lines.push([hex(address),'0b'+v,cell.origin||'capture',cell.event??''].join(','));
      else if(type==='hex'){
        if(last==null||last+1n!==address)lines.push('@'+address.toString(16));
        lines.push(format(v,'HEX',true));
      }else if(type==='mif')lines.push(address.toString(16).toUpperCase()+' : '+format(v,'HEX',true)+';');
      else{
        if(last==null?address!==0n:address!==last+1n)throw Error('请用连续地址或选择导出起点');
        if(type==='coe')lines.push(format(v,'HEX',true));
        else if(type==='bin'){
          if(width%8)throw Error('BIN 导出需要完整字节');
          const bytes=v.match(/.{8}/g).map(x=>parseInt(x,2));
          for(const b of endian==='little'?bytes.reverse():bytes)lines.push(b);
        }else throw Error('导出格式无效');
      }
      last=address;
    }
    if(!lines.length)throw Error('请指定有效的导出范围');
    if(type==='bin')return Uint8Array.from(lines);
    if(type==='coe')return 'memory_initialization_radix=16;\nmemory_initialization_vector=\n'+lines.join(',\n')+';\n';
    if(type==='mif')return 'DEPTH = '+(last+1n)+';\nWIDTH = '+width+';\nADDRESS_RADIX = HEX;\nDATA_RADIX = HEX;\nCONTENT BEGIN\n'+lines.join('\n')+'\nEND;\n';
    if(type==='csv')lines.unshift('address,value,source,event');
    return lines.join('\n')+'\n';
  }
  return {validWidth,format,hex,integer,parseWord,History,snapshot,syncLog,applyMask,directArrays,parse,serialize};
});
