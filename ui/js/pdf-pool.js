/* Prioritize visible work across PDF tabs. A lane runs one MuPDF operation at a time,
   so an unmounted page cannot be released under an in-flight DrawDevice. */
window.SF = window.SF || {};
SF.pdfWorkers = (function () {
  'use strict';
  const lanes = new Set();
  const limit = (navigator.hardwareConcurrency || 4) >= 4 ? 2 : 1;
  let serial=0,compiled=null,reuses=0,compilations=0;
  function cancelled() {
    return Object.assign(new Error('PDF 操作已取消'), {name:'RenderingCancelledException'});
  }
  function createLane() {
    const worker = new Worker(new URL('js/pdf-worker.js',document.baseURI),{name:'DigWriter PDF'});
    SF.inputBridge?.attach(worker);
    // A WebAssembly.Module is immutable compiled code. No instance, memory,
    // file bytes, page handle or permission is shared between documents.
    if(compiled){
      try{worker.postMessage({op:'module',compiled});reuses++;}
      catch{compiled=null;}
    }
    const lane = {worker, clients:new Set(), queue:[], active:null, closed:false};
    lanes.add(lane);
    function fail(error) {
      if (lane.closed) return;
      lane.closed=true;
      lane.error=error;
      lanes.delete(lane);
      worker.terminate();
      if (lane.active) lane.active.reject(error);
      for (const job of lane.queue) job.reject(error);
      lane.queue.length=0;
      lane.active=null;
    }
    function run() {
      if (lane.closed || lane.active || !lane.queue.length) return;
      let next=0;
      for (let i=1;i<lane.queue.length;i++) {
        if (lane.queue[i].rank < lane.queue[next].rank) next=i;
      }
      const item=lane.active=lane.queue.splice(next,1)[0];
      try {
        worker.postMessage(item.message,item.transfer);
        item.message=null;
      } catch (error) {
        item.reject(error);
        lane.active=null;
        run();
      }
    }
    function request(key,op,data,rank=1,transfer=[]) {
      const id=++serial;
      const job={id,key,op,rank,transfer,message:{id,key,op,data}};
      const promise=new Promise((resolve,reject)=>{
        job.resolve=resolve;job.reject=reject;
        if (lane.closed) return reject(lane.error);
        lane.queue.push(job);
        run();
      });
      const cancel=()=>{
        const queued=lane.queue.indexOf(job);
        if (queued>=0) lane.queue.splice(queued,1);
        job.reject(cancelled());
      };
      return {promise,cancel};
    }
    function release(key) {
      lane.clients.delete(key);
      if (!lane.clients.size) { fail(cancelled()); return; }
      for (const job of lane.queue) if (job.key===key) job.reject(cancelled());
      lane.queue=lane.queue.filter(job=>job.key!==key);
      if (lane.active && lane.active.key===key) {
        lane.active.reject(cancelled());
        // 'close' runs after the active job. An asynchronous read in a shared
        // worker can be interrupted now without invalidating a live page.
        if (lane.active.op==='open') worker.postMessage({op:'abort',key});
      }
      request(key,'close',null,0).promise.catch(()=>{});
    }
    worker.onmessage=({data})=>{
      if(data?.compiled instanceof WebAssembly.Module){compiled=data.compiled;compilations++;return;}
      const item=lane.active;
      if (!item || data.id!==item.id) return;
      lane.active=null;
      if (data.error) item.reject(Object.assign(new Error(data.error.message),{name:data.error.name}));
      else item.resolve(data.value);
      run();
    };
    worker.onerror=event=>{
      event.preventDefault();
      fail(new Error(event.message || 'PDF 工作线程不可用'));
    };
    worker.onmessageerror=()=>fail(new Error('PDF 数据传输失败'));
    lane.request=request;
    lane.release=release;
    return lane;
  }
  function acquire(key) {
    const ordered=[...lanes].sort((a,b)=>a.clients.size-b.clients.size || a.queue.length-b.queue.length);
    const lane = ordered.length < limit ? createLane() : ordered[0];
    lane.clients.add(key);
    return lane;
  }
  function open(opts,makeViewport) {
    const key=++serial;
    const lane=acquire(key);
    let alive=true;
    function request(op,data,rank,transfer) {
      return alive ? lane.request(key,op,data,rank,transfer) :
        {promise:Promise.reject(cancelled()),cancel(){}};
    }
    function destroy() {
      if (!alive) return;
      alive=false;
      lane.release(key);
    }
    const input=opts.data==null ? {url:opts.url,filePath:opts.filePath} :
      {data:opts.transfer ? opts.data : new Uint8Array(opts.data).slice()};
    const transfer=input.data ? [input.data.buffer || input.data] : [];
    const promise=request('open',input,0,transfer).promise.then(meta=>{
      const {numPages,bytes}=meta;
      const sizes=[];
      sizes[0]=meta.first;
      let sizePromise,outlinePromise;
      function size(index) {
        if (sizes[index]) return Promise.resolve(sizes[index]);
        return request('size',{index},0).promise.then(result=>sizes[index]=result);
      }
      function page(index,bounds) {
        return {
          index,
          getViewport(opts) { return makeViewport(bounds.width,bounds.height,opts && opts.scale); },
          getTextContent(opts) { return request('text',{index},opts && opts.background?3:1).promise; },
          getLabelTarget(query) { return request('target',{index,query},1).promise; },
          getAnnotations() { return request('links',{index},1).promise; },
          render(params) {
            const scale=(params.viewport && params.viewport.scale || 1)*(params.transform && params.transform[0] || 1);
            const task=request('paint',{index,scale,region:params.region},params.background?3:0);
            let aborted=false;
            return {
              cancel() {aborted=true;task.cancel();},
              promise:task.promise.then(image=>{
                if (!alive || aborted) throw cancelled();
                if (params.canvasContext) {
                  const {pixels,width,height}=image;
                  params.canvasContext.putImageData(new ImageData(pixels,width,height),0,0);
                }
              })
            };
          },
          destroy(){} // Page handles are managed by the worker's LRU.
        };
      }
      async function sizesOfDocument() {
        for (let first=1;first<numPages;first+=64) {
          const batch=await request('sizes',{first,end:first+64},2).promise;
          for (let i=0;i<batch.length;i++) sizes[first+i]=batch[i];
        }
        return sizes;
      }
      return {
        worker:true, numPages, byteLength:bytes, cacheTag:meta.cacheTag, destroy,
        labelPage(index) { return request('labels',{index},3); },
        trimPages() { if (alive) request('trim',null,2).promise.catch(()=>{}); },
        getPageSizes() { return sizePromise || (sizePromise=sizesOfDocument()); },
        async getPage(n) {
          if (!alive) throw cancelled();
          if (!Number.isInteger(n) || n<1 || n>numPages) throw Error('页码超出范围 ' + n);
          return page(n-1,await size(n-1));
        },
        pageText(index) { return request('compact',{index},3).promise; },
        getPageIndex(ref) { return Promise.resolve(typeof ref==='number'?ref:ref && typeof ref.num==='number'?ref.num:-1); },
        getDestination(name) { return request('destination',{name},1).promise; },
        getOutline() { return outlinePromise || (outlinePromise=request('outline',null,1).promise); }
      };
    }).catch(error=>{destroy();throw error;});
    return {promise,destroy};
  }
  function stats() {
    let documents=0,queue=0;
    for (const lane of lanes) {documents+=lane.clients.size;queue+=lane.queue.length+(lane.active?1:0);}
    return {workers:lanes.size,documents,queue,compilations,reuses};
  }
  return {open,stats};
})();
