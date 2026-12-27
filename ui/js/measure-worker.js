'use strict';
importScripts('trace-wire.js','trace-data.js');
self.onmessage=({data:{sampler,group}})=>{
  try{self.postMessage({result:SF.traceData.edgeCount(sampler,group.edge,Number(group.from),Number(group.to))});}
  catch(e){self.postMessage({error:e.message});}
};
