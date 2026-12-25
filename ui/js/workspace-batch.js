/* Decode little-endian length-prefixed local text batches. */
'use strict';
function decodeWorkspaceBatch(files,data) {
  const view=new DataView(data),result=new Map();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let offset=0;
  for(const f of files) {
    const length=view.getUint32(offset,true);
    offset+=4;
    if(length===0xffffffff) continue;
    try {result.set(f.path,decoder.decode(new Uint8Array(data,offset,length)));}
    catch {result.set(f.path,'\0');}
    offset+=length;
  }
  return result;
}
