/* Offline imports and in-memory traces own one disposable memory worker. */
'use strict';
importScripts('trace-wire.js','trace-data.js','memory-data.js');
let log;
const md=SF.memoryData;
self.onmessage=({data:{id,op,params:p}})=>{
  try{
    let data;
    if(op==='port'||op==='import'){
      log=op==='port'?md.syncLog(p.trace,p.port):md.parse(p.format,p.bytes,p.config);
      data={first:log.first,last:log.end,width:log.width,writes:log.writes,unknownAddress:log.bad.length};
    }else if(op==='read')data=md.snapshot(log,p.keys,p.time,p.prior);
    else if(op==='find')data=log.find(p.value,p.from,p.to,p.time);
    else if(op==='export')data=md.serialize(p.kind,p.rows,p.width,p.options);
    else throw Error('未知存储器请求');
    self.postMessage({id,data},data instanceof Uint8Array?[data.buffer]:[]);
  }catch(err){self.postMessage({id,error:String(err.message||err)});}
};
