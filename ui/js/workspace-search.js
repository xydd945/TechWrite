/* IPC and lifetime management for workspace-search-worker.js. */
window.SF=window.SF||{};
SF.workspaceIndex=(function(){
  'use strict';
  let worker=null,active=null,id=0,timer=0,watchdog=0;
  const cancelError=()=>Object.assign(Error('已取消检索'),{name:'AbortError'});
  function idle() {
    clearTimeout(watchdog);
    clearTimeout(timer);
    timer=setTimeout(dispose,90000);
  }
  function cancel() {
    id++;
    if(active) {
      if(active.regex) {worker?.terminate();worker=null;}
      else worker?.postMessage({op:'cancel'});
      const current=active;active=null;
      current.progress?.invalidate('检索已取消');
      current.reject(cancelError());
      active=null;
    }
    idle();
  }
  function dispose() {
    cancel();
    clearTimeout(timer);
    worker?.terminate();worker=null;
  }
  function fail(error) {
    if(active){active.progress?.fail(error);active.reject(error);}
    active=null;
    dispose();
  }
  function activity(task) {
    clearTimeout(watchdog);
    if(task.regex) watchdog=setTimeout(()=>{
      if(task===active) fail(Error('正则匹配长时间无响应，已停止工作线程。请简化表达式再试。'));
    },6000);
  }
  function ensure() {
    if(worker) return;
    const lane=worker=new Worker(new URL('js/workspace-search-worker.js',document.baseURI),{name:'DigWriter workspace'});
    SF.inputBridge?.attach(worker);
    worker.onmessage=async({data})=>{
      const task=active;
      if(!task || data.id!==task.id || lane!==worker) return;
      activity(task);
      if(data.op==='batch') {
        try {
          const bytes=await SF.api.workspaceReadBatch(data.paths);
          if(task===active) lane.postMessage({op:'batch',id:task.id,batch:data.batch,bytes},[bytes]);
        } catch(error) {
          if(task===active) lane.postMessage({op:'batch',id:task.id,batch:data.batch,error:String(error.message||error)});
        }
      } else if(data.op==='progress'||data.op==='tick'){
        task.progress?.update(data.op==='tick'?{stage:'PDF',processed:data.page,total:data.pages,unit:'页'}:
          {stage:'查找',processed:data.scanned,total:data.total,unit:'文件'});
        task.report?.(data);
      }
      else {
        active=null;idle();
        if(data.error){task.progress?.fail(data.error);task.reject(Error(data.error));}
        else{task.progress?.done();task.resolve(data.value);}
      }
    };
    worker.onerror=event=>{
      event.preventDefault();
      if(worker===lane) fail(Error(event.message||'工作区索引线程无法启动'));
    };
    worker.onmessageerror=()=>{if(worker===lane)fail(Error('索引结果传输失败'));};
  }
  async function search(query,opts={}) {
    cancel();
    const ticket=id;
    const snapshot=await SF.api.workspaceSnapshot();
    if(ticket!==id) throw cancelError();
    const changes=SF.appActions?.searchBuffers?.()||new Map();
    for(const file of snapshot.files) {
      if(file.bytes>1024*1024 || /\.pdf$/i.test(file.path)) file.url=SF.api.convertFileSrc(file.path);
      if(changes.has(file.path)) {
        file.overlay=changes.get(file.path);
        file.stamp=''; // Never reuse an unsaved buffer as an on-disk revision.
      }
    }
    if(opts.mode==='regex') {
      try {new RegExp(query,'i');}catch{throw Error('正则表达式无效');}
    }
    ensure();
    clearTimeout(timer);
    return new Promise((resolve,reject)=>{
      const options={query,mode:opts.mode,offset:opts.offset,filter:opts.filter,includePdf:opts.includePdf,limit:opts.limit};
      const task=active={id:ticket,resolve,reject,regex:opts.mode==='regex',report:opts.progress};
      task.progress=SF.jobs?.start({title:'工程检索',stage:'索引',processed:0,total:snapshot.files.length,unit:'文件',
        owner:'workspace.search',version:ticket,cancel:()=>{if(task===active)cancel();},locate:()=>SF.workspaceSearch?.open()});
      activity(task);
      try {worker.postMessage({op:'search',id:ticket,options,snapshot});}
      catch(error) {fail(error);}
    });
  }
  function invalidate(path) {worker?.postMessage({op:'invalidate',path});}
  return {search,cancel,dispose,invalidate};
})();
