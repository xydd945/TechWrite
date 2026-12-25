/* A separate, cancellable matcher keeps user-supplied regular expressions out of
   the renderer and out of the shared PDF raster workers. */
'use strict';
self.onmessage=function ({data}) {
  try {
    const regex=new RegExp(data.source,data.flags);
    const results=[];
    const transfer=[];
    for (const text of data.pages) {
      const positions=[];
      let m;
      regex.lastIndex=0;
      while ((m=regex.exec(text))!==null) {
        if (!m[0].length) {regex.lastIndex++;continue;}
        positions.push(m.index,m.index+m[0].length);
      }
      const hits=Uint32Array.from(positions);
      results.push(hits);
      transfer.push(hits.buffer);
    }
    self.postMessage({results},transfer);
  } catch (error) {
    self.postMessage({error:String(error.message||error)});
  }
};
