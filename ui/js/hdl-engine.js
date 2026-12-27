// One local WASM runtime per workbench. YoWASP's VFS and log callbacks are
// per invocation. Never run two calls concurrently against the same runtime.
(function (SF) {
  'use strict';
  let worker=null,active=null,next=0,timer=0,previous=new Map();
  const queue=new Map();
  const cancelled=()=>new DOMException('任务已取消','AbortError');
  function drop() {
    clearTimeout(timer);
    worker?.terminate();
    worker=null;
    previous.clear();
  }

  function finish(task,error,reply) {
    if (active!==task) return;
    active=null;
    if (task.kind==='analyze') {
      const ok=!error && reply.ok;
      previous=ok?task.files:new Map();
      if (!ok) error=error||new Error(reply.error||'分析失败');
    }
    if(task.progress){
      if(error?.name==='AbortError')task.progress.invalidate('综合取消');
      else if(error||!reply?.ok)task.progress.fail(error||reply?.error||'综合失败');
      else task.progress.done();
    }
    if (error) task.reject(error); else task.resolve(reply);
    pump();
  }

  function start(task) {
    if(task.kind==='synth')task.progress=SF.jobs?.start({title:'HDL 综合',stage:'生成网表',panel:'hdl',
      owner:'hdl.synthesis',version:task.data.id,cancel:()=>{if(active===task)cancel('synth');}});
    if (!worker) {
      const instance=new Worker('js/hdl-synth.worker.js',{type:'module'});
      SF.inputBridge?.attach(instance);
      worker=instance;
      instance.onmessage=ev=>{
        if (instance===worker && active && ev.data.id===active.data.id) finish(active,null,ev.data);
      };
      instance.onerror=ev=>{
        if (instance!==worker || !active) return;
        ev.preventDefault();
        drop();
        finish(active,new Error(ev.message||'本地 HDL 引擎加载失败'));
      };
    }
    let message=task.data;
    if (task.kind==='analyze') {
      task.files=new Map();
      const delta=task.data.sources.map(f=>{
        const rel=f.rel||f.name;
        task.files.set(rel,f.text);
        return previous.get(rel)===f.text?{rel}:{rel,text:f.text};
      });
      message={...message,sources:delta};
    }
    worker.postMessage({...message,kind:task.kind});
  }

  function pump() {
    if (active) return;
    clearTimeout(timer);
    // A foreground synthesis takes the next slot before speculative checks.
    const task=queue.get('synth')||queue.get('analyze');
    if (!task) {
      timer=setTimeout(drop,90000);
      return;
    }
    queue.delete(task.kind);
    active=task;
    try {start(task);} catch(e) {drop();finish(task,e);}
  }

  function run(kind,data) {
    return new Promise((resolve,reject)=>{
      queue.get(kind)?.reject(cancelled());
      queue.set(kind,{kind,data,resolve,reject});
      pump();
    });
  }
  function cancel(kind) {
    queue.get(kind)?.reject(cancelled());
    queue.delete(kind);
    if (active?.kind===kind) {
      drop();
      finish(active,cancelled());
    }
  }
  function dispose() {
    for (const task of queue.values()) task.reject(cancelled());
    queue.clear();
    const previousTask=active;active=null;
    previousTask?.progress?.invalidate();previousTask?.reject(cancelled());
    drop();
  }

  SF.hdlEngine={
    analyze:(sources,top)=>run('analyze',{sources,top,id:++next}).then(reply=>reply.result),
    synthesize:data=>run('synth',data),
    cancel,dispose,
    state:()=>({live:!!worker,active:active?.kind||'',queued:queue.size,files:previous.size})
  };
})(window.SF=window.SF||{});
