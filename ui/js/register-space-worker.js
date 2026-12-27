/* Dedicated, disposable local map. Only visible rows and one register's
 * fields are sent back to the rendering thread. */
'use strict';
self.window=self;
importScripts('regmap.js','register-space-model.js','workspace-batch.js');
const {integer,interval,hex,hit,bytes,build}=SF.spaceModel;
let model,docs=[],skipped=0,order=[],selected=null,region=null,view={},summary;
const expanded=new Set();
const parentNames=node=>[node.parent?.parent?.name,node.parent?.name].filter(Boolean);
function nodeRef(node) {
  if(!node) return null;
  const data=node.data;
  const meta=node.kind==='register'?[data.access,data.width+'b',data.reset].filter(Boolean).join(' · '):
    node.kind==='gap'?bytes(node)+' B':node.kind==='peripheral'?node.children.length+' 块':node.children.length+' 项';
  return {id:node.id,kind:node.kind,name:node.name,lo:node.lo,hi:node.hi,meta,parents:parentNames(node),
    expandable:!!node.children?.length,open:expanded.has(node.id),overlap:!!node.overlap,
    misaligned:!!node.misaligned,overflow:!!node.overflow,invalid:!!node.invalid,ambiguous:!!node.ambiguous};
}
function detail(id) {
  const n=model.nodes[id];
  if(!n) return null;
  const {prev,next,related}=model.neighbours(n);
  const r=n.kind==='register'?n:null;
  const b=r?r.parent:n.kind==='block'?n:null;
  const p=b?b.parent:n.kind==='peripheral'?n:null;
  const target=p && {path:n.path,peripheral:p.index,block:b?.index,register:r?.index,
    names:[p.name,b?.name,r?.name],offset:r?.data.offset};
  return {...nodeRef(n),target,register:r?.data,description:n.data.description,base:n.base,
    ambiguous:!!b?.ambiguous,offsetOrigin:b?.data.offsetOrigin,declared:n.declared,offset:n.data.offset,splitBytes:b?.data.splitBytes,prev:nodeRef(prev),next:nodeRef(next),
    related:related.slice(0,8).map(nodeRef),relatedCount:related.length,parents:[p,b].filter(k=>k && k!==n).map(nodeRef)};
}
function matches(n,term) {
  if(!n.words) {
    const d=n.data,m=[n.name,n.path.split(/[\\/]/).pop(),d.description,d.offset,d.access,d.reset,...parentNames(n)];
    for(const f of d.fields||[]) m.push(f.name,f.description,f.access,SF.regmap.enumText(f));
    n.words=m.join(' ').toLowerCase();
  }
  return n.words.includes(term);
}
function ordered() {
  const {filter,query}=view,term=query.trim().toLowerCase(),addr=interval(term);
  const inRegion=n=>!region||hit(n,region);
  if(filter==='all'&&!term) {
    const list=[];
    for(const p of model.peripherals) {
      if(!inRegion(p) && !p.children.some(b=>inRegion(b)||b.children.some(inRegion))) continue;
      list.push(p);
      if(!expanded.has(p.id)) continue;
      for(const b of p.children) {
        if(!inRegion(b)&&!b.children.some(inRegion)) continue;
        list.push(b);
        if(expanded.has(b.id)) for(const r of b.children) if(inRegion(r)) list.push(r);
      }
    }
    return list;
  }
  if(filter==='all'&&addr) {
    const list=model.within(addr);
    if(!list.length) return model.filters.gap.filter(n=>hit(n,addr)&&inRegion(n));
    return list.filter(inRegion);
  }
  const list=filter==='all'?model.peripherals.concat(model.blocks,model.registers):model.filters[filter]||[];
  return list.filter(n=>inRegion(n)&&(!term||(addr?hit(n,addr):matches(n,term))));
}
function rows({start=0,length=60,request}) {
  start=Math.max(0,Math.min(start,Math.max(0,order.length-length)));
  postMessage({op:'rows',request,start,total:order.length,selected,rows:order.slice(start,start+length).map(nodeRef)});
}
function select(node,request,step) {
  selected=node?.id??null;
  postMessage({op:'detail',request,step,selected,detail:detail(selected)});
}
function search(data) {
  view={filter:'all',query:'',...data.view};
  region=view.region||null;
  order=ordered();
  const reveal=data.reveal==null?null:model.nodes[data.reveal];
  let index=reveal?order.indexOf(reveal):-1;
  if(index<0 && data.retain) index=order.indexOf(model.nodes[selected]);
  const current=order[index<0?0:index];
  if(!data.retain || !current || current.id!==selected) select(current,data.request);
  postMessage({op:'results',total:order.length,selected,request:data.request,index,
    reset:!data.retain,tree:view.filter==='all'&&!view.query.trim()});
  rows({...data,start:!data.retain?Math.max(0,index-10):data.start});
}
function raster({width,span,request}) {
  const data=new Uint8Array(width*2);
  const bounds=span||summary;
  if(bounds.lo!=null) {
    const size=bytes(bounds),w=BigInt(width);
    function fill(item,track,value) {
      if(!hit(item,bounds)) return;
      const start=item.lo<=bounds.lo?0:Number((item.lo-bounds.lo)*w/size);
      const end=item.hi>=bounds.hi?width-1:Number((item.hi-bounds.lo)*w/size);
      for(let j=start+track;j<=end+track;j++) data[j]=Math.max(data[j],value);
    }
    for(const n of model.peripherals) fill(n,0,n.overlap?3:n.index%2+1);
    for(const run of model.runs) if(run.kind!=='gap') fill(run,width,run.kind==='conflict'?3:1);
  }
  postMessage({op:'raster',request,width,data},[data.buffer]);
}
function read(path,source) {
  if(source==null || source.includes('\0')) {skipped++;return;}
  if(!/regmap/i.test(source)) return;
  const groups=SF.regmap.load(source);
  if(groups.length) docs.push({path,groups});
}
async function receive(data) {
  switch(data.op) {
    case 'document':
      read(data.path,data.source);break;
    case 'batch': {
      const found=decodeWorkspaceBatch(data.files,data.buffer);
      for(const file of data.files) read(file.path,found.get(file.path));
      break;
    }
    case 'large': {
      const {file}=data;
      try {
        const response=await fetch(file.url);
        if(!response.ok) throw Error('文件已变更');
        read(file.path,new TextDecoder('utf-8',{fatal:true}).decode(await response.arrayBuffer()));
      } catch{skipped++;}
      break;
    }
    case 'finish': {
      model=build(docs);
      docs=[];
      summary=model.summary;
      const first=model.peripherals[0];
      if(first) {
        expanded.add(first.id);
        if(first.children[0]) expanded.add(first.children[0].id);
      }
      postMessage({op:'ready',summary,skipped});
      break;
    }
    case 'bound': {
      const {name,absolute,path,peripheral,block}=data.ref;
      const address=absolute==null?null:integer(absolute);
      order=model.registers.filter(r=>
        (!name||r.name===name)&&(absolute==null||address!=null&&r.lo===address)&&
        (!path||path===r.path)&&(!peripheral||r.parent.parent.name===peripheral)&&(!block||r.parent.name===block));
      if(order.length===1){
        const n=order[0];
        for(let p=n.parent;p;p=p.parent)expanded.add(p.id);
        search({...data,view:{filter:'all',query:'',region:null},reveal:n.id});
      }else{
        select(null,data.request);
        postMessage({op:'results',total:order.length,selected:null,request:data.request,index:-1,
          reset:true,tree:false,choices:order.length});
        rows({...data,start:0});
      }
      break;
    }
    case 'view':search(data);break;
    case 'toggle':
      if(expanded.has(data.id)) expanded.delete(data.id);else expanded.add(data.id);
      search({...data,retain:true});
      break;
    case 'go': {
      const n=model.nodes[data.id];
      if(!n) return;
      if(data.reveal) {
        for(let p=n.parent;p;p=p.parent) expanded.add(p.id);
        search({...data,reveal:n.id});
      } else select(n,data.request);
      break;
    }
    case 'at':
      if(Number.isInteger(data.index) && order[data.index]) select(order[data.index],data.request,data.step);
      break;
    case 'rows':rows(data);break;
    case 'raster':raster(data);break;
  }
  if(data.ticket) postMessage({op:'ack',ticket:data.ticket});
}
self.onmessage=({data})=>receive(data).catch(error=>postMessage({op:'error',error:String(error.message||error)}));
