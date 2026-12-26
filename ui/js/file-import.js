/* Copy File/Blob objects through Tauri's binary IPC without a data URL or a
   second document-sized string. Only one read and one write can be in flight. */
(function(root,create) {
  'use strict';
  if(typeof module==='object' && module.exports)module.exports=create;
  else root.SF.fileImport=create(root.SF.api,root.document,root);
})(globalThis,function(api,doc,win) {
  'use strict';
  const chunkSize=2*1024*1024;
  const ui=doc?.getElementById('file-import');
  const nameLabel=doc?.getElementById('file-import-name');
  const count=doc?.getElementById('file-import-count');
  const stop=doc?.getElementById('file-import-stop');
  const track=doc?.getElementById('file-import-track');
  const fill=doc?.getElementById('file-import-fill');
  const jobs=new Set();
  let next=Promise.resolve(),active=null;
  const aborted=reason=>Object.assign(new Error(reason),{name:'AbortError'});
  const mib=bytes=>bytes>=1048576?(bytes/1048576).toFixed(1)+' MiB':Math.ceil(bytes/1024)+' KiB';
  function show(task,position) {
    if(!ui||task!==active||task.cancelled)return;
    ui.hidden=false;
    const ratio=task.file.size?position/task.file.size:1;
    const percent=Math.floor(ratio*100);
    const prefix=task.total>1?task.number+' / '+task.total+'　':'';
    if(!task.started) {
      nameLabel.textContent=prefix+task.name;
      nameLabel.title=task.name;
      stop.disabled=false;
      task.started=true;
    }
    if(percent!==task.percent||task.publishing) {
      task.percent=percent;
      stop.disabled=task.publishing;
      count.textContent=task.publishing?'正在确认写入…':mib(position)+' / '+mib(task.file.size)+'　'+percent+'%';
      fill.style.transform='scaleX('+ratio+')';
      track.setAttribute('aria-valuenow',String(percent));
    }
  }
  function cancel(task,reason) {
    if(!task || task.publishing || task.cancelled)return;
    task.cancelled=reason;
    if(task===active&&ui) {
      stop.disabled=true;
      count.textContent='正在取消…';
    }
  }
  function check(task,final=false) {
    if(task.cancelled)throw aborted(task.cancelled);
    if(!task.valid(final))throw aborted('目标或文档已变化，已取消导入');
  }
  async function send(task) {
    check(task);
    active=task;
    let id,done=false,position=0;
    const timer=setTimeout(()=>show(task,position),175);
    try {
      const {file,dir,name}=task;
      if(file.size>chunkSize*4)show(task,0);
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
        if(task.started)show(task,position);
      }
      check(task,true);
      task.publishing=true;
      if(task.started)show(task,position);
      const path=await api.finishFileImport(id);
      done=true;
      return path;
    } finally {
      clearTimeout(timer);
      try {
        if(id&&!done)await api.abortFileImport(id);
      } finally {
        active=null;
        if(ui)ui.hidden=true;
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

  stop?.addEventListener('click',()=>cancel(active,'已取消导入'));
  win?.addEventListener('pagehide',()=>{
    cancelAll();
    if(active?.id && !active.publishing)api.abortFileImport(active.id).catch(()=>{});
  });
  return {copy,cancelAll,pending:()=>jobs.size};
});
