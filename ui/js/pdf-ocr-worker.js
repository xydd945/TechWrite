/* Local only. No CDN, service worker, user language download or image upload. */
'use strict';
importScripts('../vendor/ocr/tesseract-core-lstm.js','pdf-labels.js');
let engine=null;
let page=null;
async function load() {
  if(engine) return engine;
  async function binary(name) {
    const response=await fetch(new URL('../vendor/ocr/'+name,self.location.href));
    if(!response.ok) throw Error('无法读取内置 OCR 资源 '+name);
    return response;
  }
  const [wasmBinary,data]=await Promise.all([
    binary('tesseract-core-lstm.wasm').then(r=>r.arrayBuffer()),
    binary('eng.bin').then(r=>new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  ]);
  const runtime=await TesseractCore({wasmBinary});
  runtime.FS.writeFile('/eng.traineddata',new Uint8Array(data));
  const api=new runtime.TessBaseAPI();
  if(api.Init(null,'eng',1)!==0) throw Error('OCR 拉丁字母识别引擎初始化失败');
  runtime.FS.unlink('/eng.traineddata');
  api.SetPageSegMode(runtime.PSM_SPARSE_TEXT);
  api.SetVariable('user_defined_dpi','300');
  engine={runtime,api};
  return engine;
}
async function recognize(tile) {
  const {runtime,api}=await load();
  const {width,height,pixels,scale,x,y,clip,meta}=tile;
  if(tile.first) page={meta,items:[]};
  const ptr=runtime._malloc(width*height);
  if(!ptr) throw Error('OCR 图块分配失败');
  try {
    const heap=runtime.HEAPU8;
    for(let i=0,n=width*height;i<n;i++) {
      const j=i*4;
      heap[ptr+i]=(77*pixels[j]+150*pixels[j+1]+29*pixels[j+2])>>8;
    }
    api.SetImage(ptr,width,height,1,width);
    const words=api.GetTSVText(0).split('\n');
    for(const row of words) {
      const col=row.split('\t');
      if(col[0]!=='5' || !col[11] || Number(col[10])<10) continue;
      const left=x+Number(col[6])/scale,top=y+Number(col[7])/scale;
      const w=Number(col[8])/scale,h=Number(col[9])/scale;
      const cx=left+w/2,cy=top+h/2;
      // Adjacent tiles overlap. The tile containing the word center owns it.
      if(cx<clip[0] || cy<clip[1] || cx>=clip[2] || cy>=clip[3]) continue;
      page.items.push({str:col[11],left,top,width:w,height:h,fontSize:h,confidence:Number(col[10])});
    }
  } finally {api.Clear();runtime._free(ptr);}
  if(!tile.last) return null;
  const value=SF.pdfLabels.detectPage(page.items,{...meta,source:'ocr'});
  page=null;
  return value;
}
self.onmessage=async({data})=>{
  try {self.postMessage({value:await recognize(data)});}
  catch(error) {self.postMessage({error:String(error.message||error)});}
};
