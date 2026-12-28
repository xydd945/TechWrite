// Only a host-bound job reference is retained. Credentials, variable
// overrides and transcripts are never written to this journal.
(function(SF){
  'use strict';
  const {el,btn,row,note,handle,modal,read,save}=SF.lab;
  const key='ssh.verification.tasks.v1';
  const links=new Map();
  const flow=SF.hdlWorkflow;
  const endpoint=SF.remoteWorkspace.endpoint;
  const owner=()=>SF.appActions.getWorkspaceRoot();
  const all=()=>{
    const list=read(key,[]);
    return Array.isArray(list)?list.filter(r=>r&&typeof r.id==='string'&&/^[\da-f-]{36}$/i.test(r.id)
      &&typeof r.directory==='string'&&r.directory.startsWith('/')&&typeof r.identity==='string'&&typeof r.target==='string'):[];
  };
  function update(item){
    const others=all().filter(r=>r.id!==item.id);
    if(!save(key,[...others,item]))SF.toast('无法保存任务引用，请记录远端任务编号 '+item.id);
  }
  function track(j){
    const {id,target,started,directory,file,remote}=j;
    update({id,target,started,directory,file,identity:endpoint(remote),label:remote.label,owner:j.owner});
  }
  function completed(j){
    const saved=all().find(r=>r.id===j.id);
    if(saved)update({...saved,ended:true});
  }
  async function io(job,action,offset=0){
    const c=SF.remote.sessionInfo(job.remote.sessionId);
    if(!c.connected||endpoint(c)!==endpoint(job.remote))throw Error('请先重连原主机');
    return SF.api.invoke('ssh_workspace_job',{sessionId:c.sessionId,id:job.id,offset,action});
  }
  function detached(job){
    setTimeout(()=>{
      const c=SF.remote.listSessions().find(c=>c.connected&&endpoint(c)===endpoint(job.remote));
      if(c&&c.sessionId!==job.remote.sessionId)connected(c);
    },500);
  }
  const stop=job=>io(job,'stop').then(()=>{job.stage='已请求停止';flow.changed()});
  async function resume(item,c){
    if(item.identity!==endpoint(c)||!c.connected)return;
    const current=flow.tasks().find(j=>j.id===item.id);
    if(current?.live&&!current.resumed)return;
    if(links.get(item.id)?.session===c.sessionId)return;
    const ref={session:c.sessionId},parsed=SF.verificationData.stream();
    const job={id:item.id,target:item.target,owner:item.owner,directory:item.directory,file:item.file,started:item.started,
      variables:{},remote:c,stage:'重新连接日志',resumed:true,background:true,command:'已恢复的远端记录',live:true,
      cases:parsed.cases,issues:[],listeners:new Set(),artifacts:[],text:''};
    links.set(item.id,ref);
    flow.adopt(job);
    const task=SF.jobs?.start({title:'恢复仿真 · '+item.target,stage:job.stage,session:item.id,independent:true,
      panel:'lab-verification',cancel:handle(()=>stop(job)),locate:()=>SF.verification.showResults(2)});
    let offset=0;
    try{
      while(links.get(item.id)===ref){
        const frame=await io(job,'read',offset);
        if(links.get(item.id)!==ref){task?.invalidate('连接已切换');return}
        SF.runLog?.write(job,'combined',frame.data);parsed.push(frame.data);offset=frame.next;job.text=(job.text+frame.data).slice(-160000);
        if(frame.code!=null){
          const summary=parsed.finish();job.exitCode=frame.code;
          job.issues=flow.diagnostics(job.text).issues;
          if(summary.first)job.issues.unshift(summary.first);
          job.artifacts=await SF.verification.products(job,null,summary.products);
          job.status=frame.code===143?'cancelled':frame.code||summary.error?'error':'ok';
          job.stage=frame.code?'远端退出码 '+frame.code:summary.error||'成功';
          job.live=false;completed(job);
          if(job.status==='ok')task?.done();else task?.fail(job.stage);
          return;
        }
        if(!frame.more&&job.stage==='重新连接日志'){job.stage='远端运行中';task?.update({stage:job.stage});flow.changed()}
        SF.verification.update(job);
        if(!frame.more)await new Promise(r=>setTimeout(r,1100));
      }
    }catch(e){
      job.stage='未确认 · '+String(e.message||e);job.status='waiting';job.detached=true;job.live=false;
      task?.invalidate(job.stage);
    }finally{
      if(links.get(item.id)===ref)links.delete(item.id);
      flow.changed();
    }
  }
  function connected(c){
    if(!c?.connected)return;
    for(const item of all())if(!item.ended&&item.owner===owner()&&item.identity===endpoint(c))
      resume(item,c).catch(e=>SF.toast(e.message));
  }
  function show(){
    const d=modal('远端后台任务',{wide:true,text:'重连后按主机指纹恢复。日志位于远端 /tmp，可能随主机重启或系统清理而失效。'});
    const list=all().reverse().filter(r=>r.owner===owner());
    if(!list.length)d.body.append(note('暂无后台记录。在远端 Make 的运行配置中可以选择保留或随连接结束。'));
    for(const item of list){
      const c=SF.remote.listSessions().find(s=>s.connected&&endpoint(s)===item.identity);
      const job=flow.tasks().find(j=>j.id===item.id);
      const entry=el('section','rw-record');
      const replay=btn('恢复日志',null,handle(async()=>{
        d.close();
        if(!job?.live)resume(item,c).catch(e=>SF.toast(e.message));
        SF.verification.showJob(item.id);
      }));
      replay.disabled=!c;
      const clear=btn('清理日志',null,handle(async()=>{
        if(!confirm('仅清理此任务的远端日志和本地引用？运行产物会保留。'))return;
        await io({id:item.id,remote:c},'clear');
        save(key,all().filter(r=>r.id!==item.id));d.close();show();
      }));
      clear.disabled=!c||!item.ended;
      const forget=btn('移除引用',null,()=>{
        if(!confirm('仅移除本地引用，远端任务和日志仍将保留。确定继续？'))return;
        save(key,all().filter(r=>r.id!==item.id));d.close();show();
      });
      forget.disabled=!!job?.live;
      entry.append(el('strong','',item.target+'  ·  '+item.label),note(item.directory+'  ·  '+new Date(item.started).toLocaleString()),
        note('/tmp/digwriter-run-'+item.id.replaceAll('-','')),row(replay,clear,forget));d.body.append(entry);
    }
    d.show();
  }
  function busy(c,dir){
    return flow.tasks().some(j=>j.resumed&&j.live&&j.directory===dir&&endpoint(j.remote)===endpoint(c));
  }
  SF.remoteRuns={show,track,detached,completed,connected,stop,busy};
})(window.SF);
