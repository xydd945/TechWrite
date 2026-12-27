'use strict';
importScripts('trace-wire.js','trace-data.js','sample-data.js');
self.onmessage=({data:{trace,config,options}})=>{
  try{
    const start=performance.now();
    const samples=SF.sampleData.prepare(trace,config,at=>postMessage({at}));
    const done=performance.now(),data=SF.sampleData.frame(samples,options);
    postMessage({data,sampleMs:done-start,packMs:performance.now()-done},[data.buffer]);
  }catch(e){postMessage({error:e.message});}
};
