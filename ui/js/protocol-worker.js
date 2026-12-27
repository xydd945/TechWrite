/* Decode only explicitly selected columns. Closing the track terminates this worker. */
'use strict';
importScripts('trace-wire.js','trace-data.js','protocol-map.js','wire-formats.js','protocol-bus.js');
self.onmessage=({data:{raw,spec,range}})=>{
  try{
    const records=SF.bus.decode(raw,spec,range);
    if(spec.next?.id&&!spec.next.id.startsWith('plugin.')){
      const rows=SF.wire.packets(spec.next.id,SF.bus.flattened(records),spec.next.options);
      self.postMessage({rows,first:records.length});
    }else if(spec.next?.id?.startsWith('plugin.'))self.postMessage({rows:records,first:records.length});
    else self.postMessage({rows:records});
  }catch(e){self.postMessage({error:String(e?.message||e)});}
};
