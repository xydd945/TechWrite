/* Task IDs and generations are independent of labels. Hiding a view does
   not cancel an independently launched build, transfer or recording. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF ||= {}).jobModel=api;
})(globalThis,function(){
  'use strict';
  const end=state=>['done','failed','cancelled'].includes(state);
  const progress=(done,total)=>{
    if(!Number.isFinite(total)||total<=0||!Number.isFinite(done)||done<0)return null;
    return Math.min(1,done/total);
  };
  const text=n=>n>=1024**3?(n/1024**3).toFixed(2)+' GiB':n>=1024**2?(n/1024**2).toFixed(1)+' MiB':
    n>=1024?(n/1024).toFixed(1)+' KiB':n+' B';
  function amount(job){
    if(!Number.isFinite(job.processed))return '';
    const format=job.unit==='bytes'?text:n=>n.toLocaleString()+(job.unit?' '+job.unit:'');
    return format(job.processed)+(job.total>0?' / '+format(job.total):'');
  }
  class Registry{
    constructor({notify=()=>{},now=()=>performance.now(),schedule=(fn,ms)=>setTimeout(fn,ms),unschedule=id=>clearTimeout(id)}={}){
      this.notify=notify;this.now=now;this.schedule=schedule;this.unschedule=unschedule;
      this.serial=0;this.rows=new Map();this.owners=new Map();this.focus=0;
      this.flushes=0;this.pending=null;this.deadline=Infinity;this.last=-Infinity;
    }
    list(history=false){
      const now=this.now();
      return Array.from(this.rows.values()).filter(row=>history||row.state==='failed'||
        (!end(row.state)&&(row.ready||now-row.began>=200))).sort((a,b)=>
        Number(b.id===this.focus)-Number(a.id===this.focus)||
        Number(!end(b.state))-Number(!end(a.state))||
        Number(b.foreground)-Number(a.foreground)||b.id-a.id);
    }
    flush(){
      if(this.pending!=null)this.unschedule(this.pending);
      this.pending=null;this.deadline=Infinity;this.last=this.now();this.flushes++;
      let delay=Infinity;
      for(const row of this.rows.values()){
        if(end(row.state)||row.ready)continue;
        const remaining=200-(this.last-row.began);
        if(remaining>0)delay=Math.min(delay,remaining);
      }
      this.notify(this);if(delay<Infinity)this.later(delay);
    }
    later(delay){
      const at=this.now()+delay;
      if(this.deadline<=at)return;
      if(this.pending!=null)this.unschedule(this.pending);
      this.deadline=at;
      this.pending=this.schedule(()=>this.flush(),Math.ceil(delay));
    }
    dismiss(id){
      const row=this.rows.get(id);
      if(row&&end(row.state)){this.rows.delete(id);this.flush();}
    }
    release(owner){
      const row=this.owners.get(owner);
      if(row&&!row.independent)row.invalidate('已关闭');
    }
    workspace(workspace){
      for(const row of this.rows.values()){
        if(!row.workspace||row.workspace===workspace)continue;
        if(!row.independent){if(!end(row.state))row.invalidate('工程已切换');this.rows.delete(row.id);}
        else if(!end(row.state))row.foreground=false;
      }
      this.flush();
    }
    prune(){
      let keep=40;
      for(const item of [...this.rows.values()].reverse()){
        if(end(item.state)&&--keep<0)this.rows.delete(item.id);
      }
    }
    start(opts){
      if(!opts?.title)throw Error('缺少任务名称');
      const id=++this.serial,owner=opts.owner;
      if(owner!=null){
        const previous=this.owners.get(owner);
        if(previous&&!previous.independent)previous.invalidate('被新请求取代');
      }
      const model=this,controller=new AbortController();
      let cancel=opts.cancel;
      const row={id,title:opts.title,file:opts.file||'',panel:opts.panel||'',workspace:opts.workspace||'',version:opts.version,
        owner,session:opts.session,independent:!!opts.independent,foreground:opts.foreground!==false,
        locate:opts.locate,retry:opts.retry,stage:opts.stage||'',processed:opts.processed,total:opts.total,unit:opts.unit||'',
        began:this.now(),state:'running',ready:false,cancellable:typeof cancel==='function',signal:controller.signal,
        active:()=>model.rows.get(id)===row&&!end(row.state)&&(owner==null||row.independent||model.owners.get(owner)===row),
        update(change,immediate=false){
          if(!row.active())return false;
          const first=change.ready&&!row.ready;
          for(const k of ['stage','processed','total','unit','ready','foreground','version','cancellable'])
            if(Object.hasOwn(change,k))row[k]=change[k];
          if(immediate||first)model.flush();
          else if(model.now()-row.began>=200||row.ready||model.focus===id)model.later(Math.max(0,100-(model.now()-model.last)));
          return true;
        },
        done:()=>finish('done'),fail:e=>finish('failed',String(e?.message||e)),
        invalidate(why='不再使用'){
          if(row.cancellable)return row.cancel(why);
          if(!finish('cancelled',why))return false;
          controller.abort();return true;
        },
        cancel(why='已取消'){
          if(!row.active()||!row.cancellable)return false;
          const fn=cancel;
          // Prevent all later status and data commits before invoking the backend.
          finish('cancelled',String(why));
          controller.abort();
          row.stopping=true;
          try{row.stopped=Promise.resolve(fn?.(why)).catch(e=>{row.message=String(e?.message||e);});}
          catch(e){row.message=String(e?.message||e);row.stopped=Promise.resolve();}
          row.stopped.finally(()=>{row.stopping=false;row.stopMs=model.now()-row.finished;});
          return true;
        }
      };
      function finish(state,message=''){
        if(!row.active())return false;
        row.state=state;row.message=message;row.finished=model.now();row.cancellable=false;
        cancel=null;
        if(state!=='failed')row.retry=null;
        row.locate=null;
        if(owner!=null&&model.owners.get(owner)===row)model.owners.delete(owner);
        if(model.focus===id)model.focus=0;
        model.prune();model.flush();
        return true;
      }
      this.rows.set(id,row);
      if(owner!=null&&!row.independent)this.owners.set(owner,row);
      this.later(200);
      return row;
    }
  }
  return {Registry,end,amount,progress};
});
