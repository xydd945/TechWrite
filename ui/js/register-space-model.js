/* Address-space projection. All address arithmetic uses inclusive BigInt
 * byte intervals. The Markdown representation and its IDs remain untouched. */
(function(root,factory) {
  const api=factory();
  if(typeof module==='object' && module.exports) module.exports=api;
  else (root.SF=root.SF||{}).spaceModel=api;
})(globalThis,function(){
  'use strict';
  const INVALID=null;
  const present=v=>v!=null && String(v).trim()!=='';
  function integer(value) {
    if(typeof value==='bigint') return value>=0n?value:null;
    if(typeof value==='number' && (!Number.isSafeInteger(value)||value<0)) return null;
    const s=String(value??'').trim().replace(/_/g,'');
    const hdl=/^(?:\d+)?'([dhbo])([\da-f]+)$/i.exec(s);
    const literal=hdl?({d:'',h:'0x',b:'0b',o:'0o'})[hdl[1].toLowerCase()]+hdl[2]:s;
    if(!/^(?:0x[\da-f]+|0o[0-7]+|0b[01]+|\d+)$/i.test(literal)) return INVALID;
    try {return BigInt(literal);} catch(_){return INVALID;}
  }
  function interval(text) {
    const values=String(text??'').split(/\s*(?:\.\.|[–—−-])\s*/);
    if(values.length>2) return null;
    const a=integer(values[0]), b=values.length===1?a:integer(values[1]);
    return a==null||b==null?null:a<=b?{lo:a,hi:b}:{lo:b,hi:a};
  }
  const hex=n=>n==null?'—':'0x'+n.toString(16).toUpperCase().padStart(2,'0');
  const bytes=r=>r?.lo!=null?r.hi-r.lo+1n:0n;
  const hit=(a,b)=>a?.lo!=null && b?.lo!=null && a.lo<=b.hi && a.hi>=b.lo;
  const contains=(outer,inner)=>outer.lo<=inner.lo && outer.hi>=inner.hi;
  const plus=(base,n)=>base!=null && n!=null?base+n:null;
  const shift=(base,pair)=>base!=null && pair?{lo:base+pair.lo,hi:base+pair.hi}:null;
  function windowAt(node,base) {
    if(present(node.byteLength)) {
      const size=integer(node.byteLength);
      return size!=null && size>0n?shift(base,{lo:0n,hi:size-1n}):null;
    }
    if(!present(node.size)) return null;
    const span=interval(node.size);
    if(span && integer(node.size)!=null) span.lo=0n; // legacy size is the last offset
    return shift(base,span);
  }
  function registerAt(reg,base) {
    const text=present(reg.range)?reg.range:reg.offset;
    const span=interval(text);
    if(span && integer(text)!=null) span.hi+=widthBytes(reg)-1n;
    return shift(base,span);
  }
  function widthBytes(reg) {
    const width=integer(reg.width);
    return width?(width+7n)/8n:4n;
  }
  const compare=(a,b)=>a.lo==null?(b.lo==null?a.id-b.id:1):b.lo==null?-1:
    a.lo<b.lo?-1:a.lo>b.lo?1:a.id-b.id;
  function include(extent,item) {
    if(item?.lo==null) return;
    if(extent.lo==null||item.lo<extent.lo) extent.lo=item.lo;
    if(extent.hi==null||item.hi>extent.hi) extent.hi=item.hi;
  }
  // Stable order, prefix maxima for binary lookups, no pairwise matrix.
  function indexed(input,flag) {
    const sorted=input.filter(r=>r.lo!=null).sort(compare),prefix=[];
    let far=null;
    for(const row of sorted) {
      if(far && far.hi>=row.lo) {
        row[flag]=true;
        far[flag]=true;
      }
      if(!far || row.hi>far.hi) far=row;
      prefix.push(far.hi);
    }
    function within(span) {
      if(span?.lo==null) return [];
      let lo=0,hi=prefix.length;
      while(lo<hi) {
        const mid=(lo+hi)>>>1;
        if(prefix[mid]<span.lo) lo=mid+1;else hi=mid;
      }
      const result=[];
      for(let i=lo;i<sorted.length && sorted[i].lo<=span.hi;i++) {
        if(sorted[i].hi>=span.lo) result.push(sorted[i]);
      }
      return result;
    }
    return {sorted,within};
  }
  // Sweep start and one-past-end events. Adjacent regions of equal occupancy
  // are coalesced, including gaps at the edge of a declared peripheral.
  function occupancy(sorted,bounds) {
    if(bounds.lo==null) return {runs:[],used:0n,conflict:0n};
    const events=[];
    for(const item of sorted) events.push([item.lo,1],[item.hi+1n,-1]);
    events.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
    const runs=[];
    let cursor=bounds.lo,depth=0,used=0n,conflict=0n;
    function flush(end) {
      if(end<=cursor) return;
      const kind=depth===0?'gap':depth===1?'used':'conflict';
      if(depth>0) used+=end-cursor;
      if(depth>1) conflict+=end-cursor;
      const last=runs[runs.length-1];
      if(last && last.kind===kind) last.hi=end-1n;
      else runs.push({lo:cursor,hi:end-1n,kind});
      cursor=end;
    }
    for(const [addr,delta] of events) {flush(addr);depth+=delta;}
    flush(bounds.hi+1n);
    return {runs,used,conflict};
  }
  function build(documents) {
    const nodes=[],peripherals=[],blocks=[],registers=[],extent={lo:null,hi:null};
    function append(kind,data,index,parent,path,base) {
      const row={id:nodes.length,kind,data,index,parent,path,base,lo:null,hi:null,
        children:kind==='register'?null:[],name:data.name||'未命名'};
      nodes.push(row);
      if(parent) parent.children.push(row);
      return row;
    }
    for(const document of documents) {
      document.groups.forEach((device,gi)=>{
        const base=integer(device.base);
        const peripheral=append('peripheral',device,gi,null,document.path,base);
        const region=peripheral.declared=windowAt(device,base);
        if(base!=null && !region && (present(device.size)||present(device.byteLength))) peripheral.invalid=true;
        peripherals.push(peripheral);
        include(extent,region);
        if(region) include(peripheral,region);
        const tables=device.tables||device.addressBlocks||[];
        tables.forEach((block,bi)=>{
          const origin=present(block.base)?integer(block.base):plus(base,present(block.offset)?integer(block.offset):0n);
          const area=append('block',block,bi,peripheral,document.path,origin);
          const registerBase=block.offsetOrigin==='peripheral'?base:origin;
          area.ambiguous=!block.offsetOrigin && !present(block.offset) && origin!=null && base!=null && origin!==base;
          const local=area.declared=windowAt(block,origin);
          if(origin!=null && !local && (present(block.size)||present(block.byteLength))) area.invalid=true;
          blocks.push(area);
          if(local) {include(area,local);include(extent,local);}
          (block.registers||[]).forEach((reg,ri)=>{
            const item=append('register',reg,ri,area,document.path,registerBase);
            const span=registerAt(reg,registerBase);
            registers.push(item);
            if(!span) {item.unknown=true;return;}
            include(item,span);
            include(extent,item);
            if(!local) include(area,item);
            const alignment=present(reg.alignment)?integer(reg.alignment):widthBytes(reg);
            if(alignment===null) item.invalid=true;
            if(alignment && item.lo%alignment!==0n) item.misaligned=true;
            if((region && !contains(region,span)) || (local && !contains(local,span))) item.overflow=true;
          });
          if(!local && area.lo==null && origin!=null) area.lo=area.hi=origin;
          if(!region) include(peripheral,area);
          area.children.sort(compare);
        });
        if(!region && peripheral.lo==null && base!=null) peripheral.lo=peripheral.hi=base;
        peripheral.children.sort(compare);
        include(extent,peripheral);
      });
    }
    peripherals.sort(compare);
    const actual=indexed(registers,'overlap');
    actual.sorted.forEach((row,i)=>{row.order=i;});
    const declared=indexed(peripherals.filter(n=>n.declared),'overlap');
    for(const p of peripherals) indexed(p.children.filter(n=>n.declared),'overlap');
    const {runs,used,conflict}=occupancy(actual.sorted,extent);
    const gaps=[];
    for(const run of runs) {
      if(run.kind!=='gap') continue;
      const row=append('gap',{},gaps.length,null,'',null);
      row.name='未占用';row.lo=run.lo;row.hi=run.hi;row.children=null;
      gaps.push(row);
    }
    const invalid=nodes.filter(r=>r.invalid || r.ambiguous || (r.kind!=='gap' && r.lo==null));
    const filters={
      all:registers,used:actual.sorted,gap:gaps,overlap:actual.sorted.filter(r=>r.overlap),
      window:peripherals.concat(blocks).filter(r=>r.overlap).sort(compare),
      misaligned:actual.sorted.filter(r=>r.misaligned),overflow:actual.sorted.filter(r=>r.overflow),
      unknown:invalid
    };
    const counts=Object.fromEntries(Object.entries(filters).map(([key,list])=>[key,list.length]));
    const summary={...extent,counts,documents:documents.length,peripherals:peripherals.length,
      blocks:blocks.length,used,conflict,free:bytes(extent)-used};
    function neighbours(node) {
      const i=node.order;
      let prev,next,related=[];
      if(i!=null) {
        prev=actual.sorted[i-1];next=actual.sorted[i+1];
        if(node.overlap) related=actual.within(node).filter(n=>n!==node);
      } else if(node.kind==='peripheral' && node.overlap) related=declared.within(node).filter(n=>n!==node);
      else if(node.kind==='block' && node.overlap) related=node.parent.children.filter(n=>n!==node&&n.declared&&hit(n,node));
      return {prev,next,related};
    }
    return {summary,nodes,peripherals,blocks,registers,runs,filters,neighbours,within:actual.within};
  }
  return {integer,interval,hex,bytes,hit,windowAt,registerAt,build};
});
