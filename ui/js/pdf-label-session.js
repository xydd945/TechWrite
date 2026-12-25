/* One active schematic session follows the outline. Page extraction yields
   to navigation; storage of page n and processing of n+1 can overlap. */
window.SF=window.SF||{};
SF.schematicSession=(function() {
  'use strict';
  const abort=()=>Object.assign(Error('已停止识别'),{name:'AbortError'});
  const worker=(url,name)=>new Worker(new URL('js/'+url,document.baseURI),{name:'DigWriter '+name});
  function open(path,doc,options={}) {
    const lane=worker('pdf-label-worker.js','schematic index');
    const pending=new Map();
    let serial=0,epoch=0,closed=false,failed=null,running=false,settling=false;
    let step=null,ocrWorker=null,ocrReject=null;
    let status={done:0,total:0,count:doc.numPages,empty:0,edited:0,ocr:0};
    function invalidate() {SF.workspaceIndex?.invalidate(path);}
    function emit(value) {
      status={...status,...value,running,settling};
      if(!closed) options.onChange?.(status);
    }
    function fail(error) {
      failed=error;
      for(const q of pending.values()) q.reject(error);
      pending.clear();
    }
    lane.onmessage=({data})=>{
      const q=pending.get(data.id);
      if(!q) return;
      pending.delete(data.id);
      if(data.error) q.reject(Error(data.error));else q.resolve(data.value);
    };
    lane.onerror=e=>{e.preventDefault();fail(Error(e.message||'标签索引线程不可用'));};
    lane.onmessageerror=()=>fail(Error('标签索引传输失败'));
    function send(op,data={}) {
      return new Promise((resolve,reject)=>{
        if(failed || closed) return reject(failed||abort());
        const id=++serial;
        pending.set(id,{resolve,reject});
        try {lane.postMessage({op,data,id});}
        catch(error) {pending.delete(id);reject(error);}
      });
    }
    function stopOcr() {
      if(ocrReject) ocrReject(abort());
      if(ocrWorker) ocrWorker.terminate();
      ocrWorker=ocrReject=null;
    }
    function check(token) {if(closed || token!==epoch) throw abort();}
    async function textPage(n,token) {
      if(doc.labelPage) {
        step=doc.labelPage(n-1);
        return step.promise;
      }
      const page=await doc.getPage(n);
      const {width,height}=page.getViewport({scale:1});
      const content=await page.getTextContent();
      check(token);
      return SF.pdfLabels.detectPage(content.items,{page:n,width,height});
    }
    async function ocrPage(record,token) {
      const {page:n,width,height}=record;
      const page=await doc.getPage(n);
      const scale=300/72,tile=480,bleed=44;
      const cols=Math.ceil(width/tile),rows=Math.ceil(height/tile);
      for(let i=0;i<rows*cols;i++) {
        check(token);
        const col=i%cols,row=Math.floor(i/cols);
        const clip=[col*tile,row*tile,Math.min(width,(col+1)*tile),Math.min(height,(row+1)*tile)];
        const x=Math.max(0,clip[0]-bleed),y=Math.max(0,clip[1]-bleed);
        const region={x,y,width:Math.min(width,clip[2]+bleed)-x,height:Math.min(height,clip[3]+bleed)-y};
        emit({tile:'OCR · 第 '+n+' 页  '+(i+1)+' / '+(rows*cols)});
        let image;
        step=page.render({viewport:{scale},region,background:true,canvasContext:{putImageData(data){image=data;}}});
        await step.promise;
        check(token);
        if(!image) throw Error('无法生成扫描图块');
        if(!ocrWorker) ocrWorker=worker('pdf-ocr-worker.js','offline OCR');
        const last=i+1===rows*cols;
        const result=await new Promise((resolve,reject)=>{
          ocrReject=reject;
          ocrWorker.onerror=e=>{e.preventDefault();reject(Error(e.message||'OCR 加载失败'));};
          ocrWorker.onmessageerror=()=>reject(Error('OCR 传输失败'));
          ocrWorker.onmessage=({data})=>{
            ocrReject=null;
            if(data.error) reject(Error(data.error));else resolve(data.value);
          };
          ocrWorker.postMessage({meta:{page:n,width,height},width:image.width,height:image.height,
            pixels:image.data,x,y,scale,clip,first:i===0,last},[image.data.buffer]);
        });
        if(last) return result;
      }
      return record;
    }
    const ready=(async()=>{
      let signature='',persist=options.persist!==false;
      if(persist) {
        try {signature=String(await SF.api.docSignature(path));}
        catch {persist=false;}
      }
      const result=await send('init',{path,count:doc.numPages,persist,
        signature:[signature,doc.byteLength,doc.cacheTag]});
      emit({...result,ready:true});
      return status;
    })();
    async function scan(ocr=false) {
      if(closed||running||settling) return;
      const token=++epoch;
      running=true;
      emit({tile:'',error:''});
      let commit=null;
      try {
        await ready;
        check(token);
        const queue=await send('remaining',{ocr});
        for(const n of queue) {
          check(token);
          let record=await textPage(n,token);
          check(token);
          if(ocr && !record.labels.length && record.letters<96) record=await ocrPage(record,token);
          check(token);
          if(commit) await commit;
          check(token);
          commit=send('put',record).then(value=>emit({...value,tile:''}));
          // Rejections are rethrown when joined, not during a long OCR operation.
          commit.catch(()=>{});
        }
        if(commit) await commit;
      } catch(error) {
        if(commit) await commit.catch(()=>{});
        if(token===epoch && !closed) {emit({error:error.message});throw error;}
      } finally {
        running=settling=false;
        step=null;
        invalidate();
        stopOcr();
        emit({tile:''});
      }
      return status;
    }
    function cancel() {
      if(!running) return;
      ++epoch;
      running=false;
      settling=true;
      step?.cancel?.();
      step=null;
      stopOcr();
      emit({tile:''});
    }
    function close() {
      if(closed) return;
      closed=true;
      cancel();
      fail(abort());
      lane.terminate();
    }
    return {ready,scan,cancel,close,stats:()=>status,
      query:filters=>send('query',filters),rows:(start,length)=>send('rows',{start,length}),
      locate:row=>send('locate',row),async clear() {await send('clear');invalidate();},
      async correct(patch) {const result=await send('correct',patch);invalidate();emit(result);return result;}
    };
  }
  return {open};
})();
