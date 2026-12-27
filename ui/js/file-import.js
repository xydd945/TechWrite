/* Copy File/Blob objects through Tauri's binary IPC without a data URL or a
   second document-sized string. Only one read and one write can be in flight. */
(function(root,create) {
  'use strict';
  if(typeof module==='object' && module.exports)module.exports=create;
  else root.SF.fileImport=create(root.SF.api,root.document,root);
})(globalThis,function(api,doc,win) {
  'use strict';
  const chunkSize=2*1024*1024;
  const jobs=new Set();
  let next=Promise.resolve(),active=null;
  const aborted=reason=>Object.assign(new Error(reason),{name:'AbortError'});
  function cancel(task,reason) {
    if(!task || task.publishing || task.cancelled)return;
    task.cancelled=reason;
    task.progress?.invalidate(reason);
  }
  function check(task,final=false) {
    if(task.cancelled)throw aborted(task.cancelled);
    if(!task.valid(final))throw aborted('目标或文档已变化，已取消导入');
  }
  async function send(task) {
    check(task);
    active=task;
    let id,done=false,position=0;
    task.progress=win?.SF?.jobs?.start({
      title:'文件导入',panel:'files',file:task.name,processed:0,total:task.file.size,unit:'bytes',
      stage:task.total>1?task.number+' / '+task.total:'写入',cancel:()=>cancel(task,'已取消导入')
    });
    try {
      const {file,dir,name}=task;
      id=task.id=await api.beginFileImport(dir,name,file.size);
      while(position<file.size) {
        check(task);
        const end=Math.min(file.size,position+chunkSize);
        const bytes=await file.slice(position,end).arrayBuffer();
        if(bytes.byteLength!==end-position)throw Error('文件读取不完整，请重新选择');
        check(task);
        const stored=await api.appendFileImport(id,position,bytes);
        if(stored!==end)throw Error('写入位置不一致，已停止传输');
        position=end;
        task.progress?.update({processed:position});
      }
      check(task,true);
      task.publishing=true;
      task.progress?.update({stage:'确认写入',processed:position,cancellable:false},true);
      const path=await api.finishFileImport(id);
      done=true;task.progress?.done();
      return path;
    } catch(err){
      if(err.name==='AbortError')task.progress?.invalidate('导入已取消');
      else task.progress?.fail(err);
      throw err;
    } finally {
      try {
        if(id&&!done)await api.abortFileImport(id);
      } finally {
        active=null;
        task.progress=null;
      }
    }
  }

  function copy({dir,name,file,valid=()=>true,number=1,total=1}) {
    if(!file||!Number.isSafeInteger(file.size)||file.size<0||typeof file.slice!=='function')
      return Promise.reject(new Error('无法读取文件大小'));
    const job={dir,name,file,number,total,valid,publishing:false};
    jobs.add(job);
    const run=next.then(()=>send(job)).finally(()=>jobs.delete(job));
    next=run.catch(()=>{});
    return run;
  }
  function cancelAll(reason='已取消导入') {
    for (const job of jobs)cancel(job,reason);
    return next;
  }

  win?.addEventListener('pagehide',()=>{
    cancelAll();
    if(active?.id && !active.publishing)api.abortFileImport(active.id).catch(()=>{});
  });
  return {copy,cancelAll,pending:()=>jobs.size};
});
