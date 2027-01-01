/* No project scan on startup. The input file and adjacency tables stay here;
 * the UI requests bounded slices and one selected detail at a time. */
'use strict';
importScripts('engineering-data.js');
let active=null;
self.onmessage=async({data:m})=>{
  const {id}=m;
  try{
    let answer;
    if(m.op==='load'){
      const text=m.file?await m.file.text():m.text;
      const data=DWEngineering.unpack(text);
      active=new DWEngineering.Index(m.mode,data);
      answer=active.summary();
    }else if(!active)throw Error('尚未导入记录');
    else if(m.op==='search')answer=active.search(m.query,m.offset);
    else if(m.op==='detail')answer=active.detail(m.index,m.offset);
    else if(m.op==='path'){
      const steps=active.path(m.from,m.to);
      answer={total:steps.length,rows:steps.slice(0,60)};
    }
    else throw Error('未支持的记录操作');
    self.postMessage({id,answer});
  }catch(e){self.postMessage({id,error:String(e?.message||e).slice(0,500)});}
};
