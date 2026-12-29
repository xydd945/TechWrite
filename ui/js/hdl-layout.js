// Adapter for the existing ELK call in DigitalJS. Let DigitalJS itself
// export the layout request and apply all the positions and bend points.
(function(SF) {
  'use strict';
  const tasks=new Map(),surfaces=new WeakMap();
  const next=()=>new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  let worker=null,api=null,seq=0,idle=0,cache=null,version=0;
  function drop() {
    clearTimeout(idle);
    worker?.terminate();
    worker=null;api=null;
    for (const resolve of tasks.values()) resolve(null);
    tasks.clear();
  }
  function reset(){version++;drop();cache=null;}
  function place(graph,Original) {
    clearTimeout(idle);
    if (!api) {
      const instance=new Worker('js/hdl-layout.worker.js');
      worker=instance;
      instance.onerror=e=>{
        e.preventDefault();
        if (worker===instance) drop();
      };
      api=new Original({workerFactory:()=>instance});
    }
    return new Promise(resolve=>{
      const id=++seq;
      tasks.set(id,resolve);
      function done(result) {
        if (!tasks.delete(id)) return;
        resolve(result);
        if (!tasks.size) idle=setTimeout(drop,60000);
      }
      try {api.layout(graph).then(done,()=>{if (tasks.has(id)) drop();});}
      catch (_) {drop();}
    });
  }
  async function compute(task,graph,Original) {
    const token=version;
    // Link IDs are minted for each display. Use topology, ports and geometry
    // for identity, restoring the new IDs in the exact original input order.
    const key=JSON.stringify({...graph,edges:graph.edges.map(e=>({...e,id:''}))});
    if (key===cache?.key) {
      task.mode='cached';
      return {...cache.result,edges:cache.result.edges.map((edge,i)=>({...edge,id:graph.edges[i].id}))};
    }
    let result;
    try {result=await place(graph,Original);} catch(_) {if (token===version) drop();}
    if (version!==token) return {children:[],edges:[]};
    if (result && result.children.length===graph.children.length && result.edges.length===graph.edges.length &&
      result.edges.every((e,i)=>e.id===graph.edges[i].id&&e.sections?.[0])) {
      task.mode='worker';
      cache={key,result};
      return result;
    }
    // Never retry a failed/aborted ELK job on the window event loop.
    // DigitalJS still expects a resolved geometry object from its hook.
    task.error=Error('布局线程未能生成完整连线，请在流程面板重试');
    return {children:[],edges:[]};
  }
  function route(surface,graph,Original) {
    const task={mode:'pending'};
    task.promise=compute(task,graph,Original);
    surfaces.set(surface,task);
    return task.promise;
  }
  async function ready(surface) {
    const task=surfaces.get(surface);
    if (!task) return 'digitaljs';
    await task.promise;
    if(task.error)throw task.error;
    return task.mode;
  }
  SF.hdlLayout={next,route,ready,reset};
})(window.SF);
