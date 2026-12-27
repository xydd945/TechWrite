/* Event indices stay off the UI thread. Batches acknowledge receipt before
   the host requests another raw page, bounding peak transfer memory. */
'use strict';
importScripts('trace-wire.js','trace-data.js','fsm-syntax.js','fsm-data.js');
let log;
self.onmessage=({data:{id,op,args}})=>{
  try{
    let data;
    if(op==='start')log=new SF.fsmData.RunIndex(args.definition,args.width,args.threshold);
    else if(op==='next')log.add(args.signal);
    else if(op==='append'){
      for(const [tick,raw] of args.list)log.push(tick,raw);
      data=log.finish(args.list.at(-1)[0]);
    }
    else if(op==='finish')data=log.finish(args.until);
    else if(op==='time')data=log.trace(args.time);
    else if(op==='anomaly')data=log.anomaly(args.index);
    else if(op==='get')data=log.get(args.index);
    else throw Error('状态索引操作无效');
    self.postMessage({id,data});
  }catch(e){self.postMessage({id,error:String(e?.message||e)});}
};
