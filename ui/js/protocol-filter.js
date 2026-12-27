/* One pass over the requested batch. No workspace and no dynamic code. */
'use strict';
importScripts('trace-wire.js','trace-data.js','protocol-map.js','wire-formats.js','protocol-bus.js','clocked-track.js');
self.onmessage=({data:{spec,page,criteria}})=>{
  try{
    const {bad,q,ref}=criteria,matched=[];
    for(let i=0;i<page.at.length;i++){
      const r=SF.clockedTrack.row(spec,page,i);
      if(bad&&!r.errors.length)continue;
      if(ref&&!SF.bus.matches(spec,r,ref))continue;
      if(q){
        const data=r.fields.data,addr=r.fields.address;
        const numbers=[data,addr].filter(Number.isSafeInteger).map(n=>'0x'+n.toString(16)).join(' ');
        const text=[r.label,spec.instance,numbers,JSON.stringify(r.fields),r.errors.join(' ')].join(' ').toLowerCase();
        if(!text.includes(q))continue;
      }
      matched.push(i);
    }
    const indices=Uint32Array.from(matched);
    postMessage({indices},[indices.buffer]);
  }catch(e){postMessage({error:String(e?.message||e)});}
};
