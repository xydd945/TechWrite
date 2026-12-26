// WebView2 delivers a read-only mapping to the main frame. Copy each block
// once, release it synchronously and transfer the owned copy to its reader.
// The worker asks for one block at a time. No native handle outlives a request.
(function () {
  'use strict';
  const host=window.chrome?.webview;
  const pending=new Map();
  let serial=0;
  let supported=typeof host?.releaseBuffer==='function' && /^https?:\/\/tauri\.localhost\//.test(location.href);
  if (supported) host.addEventListener('sharedbufferreceived',event=>{
    const row=event.additionalData;
    if (!Number.isInteger(row?.digwriterInput)) return;
    const target=pending.get(row.digwriterInput);
    let block;
    try {
      block=event.getBuffer();
      if (target) target.resolve({...row,data:block.slice(0)});
    } catch(error) {
      if (target) target.reject(error);
    } finally {
      if (block) host.releaseBuffer(block);
    }
  });
  async function read(source,offset,version) {
    if (!supported) return null;
    const ticket=serial=(serial+1)>>>0;
    let timer;
    const ready=new Promise((resolve,reject)=>{
      pending.set(ticket,{resolve,reject});
    });
    try {
      const sent=SF.api.invoke('read_input',{source,offset,version,ticket}).then(ok=>{
        if (!ok) {
          supported=false;
          pending.get(ticket)?.resolve(null);
        } else timer=setTimeout(()=>pending.get(ticket)?.reject(Error('本地数据传输超时')),15000);
      });
      return (await Promise.all([ready,sent]))[0];
    } finally {
      pending.delete(ticket);
      clearTimeout(timer);
    }
  }
  function attach(worker) {
    worker.addEventListener('message',event=>{
      const job=event.data?.digwriterRead;
      const port=event.ports?.[0];
      if (!job || !port) return;
      event.stopImmediatePropagation();
      read(job.source,job.offset,job.version)
        .then(row=>port.postMessage(row,row?[row.data]:[]),
          error=>port.postMessage({error:String(error.message||error)}))
        .finally(()=>port.close());
    },true);
    return worker;
  }
  window.SF.inputBridge={read,attach};
})();
