'use strict';
importScripts('trace-wire.js','trace-data.js','logic-plan.js');
self.onmessage=({data:{source,plan}})=>{
  try{
    const td=SF.traceData,index=td.index(source);
    const at=[],values=[];
    function visit(t){
      const value=SF.logicPlan.evaluate(plan,name=>index.read(name,t));
      if(value!==values.at(-1)){at.push(t);values.push(value);}
    }
    visit(index.from);
    let last=performance.now(),count=0;
    for(const t of td.changes(index.signals,index.from,index.to)){
      if(t===index.from)continue;
      visit(t);
      if(++count%4096===0&&performance.now()-last>=105){last=performance.now();self.postMessage({done:t-index.from,total:index.to-index.from});}
    }
    const times=Float64Array.from(at);
    self.postMessage({net:{at:times,values}},[times.buffer]);
  }catch(e){self.postMessage({error:e.message});}
};
