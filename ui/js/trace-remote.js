/* Network and adapter-backed recordings use the existing timeline and
   renderer. A link never stores SSH credentials or executes a shell. */
(function(SF){
  'use strict';
  const {wb,note,row,field,label,btn,modal,handle,reason}=SF.lab;
  const readers=new Map(),spectra=new Map();
  const source=()=>readers.get(SF.traceNative.active()?.id);
  const identity=c=>[c.fingerprint,c.host,c.port,c.user].map(v=>String(v||'')).join('\n');
  const peer=c=>({identity:identity(c),name:String(c.name||c.host),id:c.sessionId});
  const send=(endpoint,payload,settings)=>SF.api.invoke('remote_wave',{sessionId:endpoint.id,payload:{...payload,session:endpoint.session},settings});
  const call=(entry,op,fields={})=>entry.adapter?entry.adapter.call(op,fields):
    send(entry.endpoint,{...fields,version:entry.version,revision:entry.record.revision,op});
  const closed=()=>new DOMException('波形任务已取消','AbortError');
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function report(entry,message){
    if(entry===source()&&entry.record.record){
      entry.record.record.status=message;SF.scope.source.hint();
      const notice=SF.surfaces.id('trace-state');if(notice)notice.textContent=entry.record.name+' · '+message;
      wb.status(message);wb.refresh();
    }
  }
  function selectOperation(command,args){
    switch(command){
      case 'trace_catalog':return ['catalog',{start:args.start}];
      case 'trace_query':return ['query',args.query];
      case 'trace_supersede':return ['supersede',{request:args.request}];
      case 'trace_timeline':return ['timeline',args.change];
      case 'trace_expression':return ['expression',{program:args.program}];
      case 'trace_abort':return ['abort',{task:args.task}];
      case 'trace_sample':return ['sampling',args.query];
      case 'trace_memory':return args.query.operation==='drop'?['drop',{id:args.query.id}]:['memory',args.query];
      case 'trace_spectrum':return ['spectrum',{settings:args.settings,task:args.task,source:args.source}];
      case 'trace_bins':return ['bins',args];
      case 'trace_spectrum_drop':return ['drop',{id:args.id}];
      case 'trace_status':return ['status',{}];
      case 'trace_close':return ['close',{}];
      default:throw Error('远端不支持此波形命令');
    }
  }
  function route(command,args={}){
    const entry=command==='trace_bins'||command==='trace_spectrum_drop'?spectra.get(args.id):readers.get(args.session);
    if(!entry)return SF.api.invoke(command,args);
    return invoke(entry,command,args);
  }
  async function invoke(entry,command,args){
    const [op,fields]=selectOperation(command,args);
    if(op==='close'){
      entry.closed=true;clearTimeout(entry.timer);readers.delete(entry.record.id);
      for(const [key,s] of spectra)if(s===entry)spectra.delete(key);
      if(entry.adapter)return entry.adapter.close();
      return send(entry.endpoint,{op:'close'});
    }
    if(entry.closed)throw closed();
    if(op==='drop')spectra.delete(fields.id);
    if(entry.recovering&&!['query','abort','status','supersede','drop'].includes(op))throw Error('等待远端版本确认');
    const {events,share,...data}=fields;
    const endpoint=entry.endpoint;
    const reply=await call(entry,op,data);
    if(entry.closed||entry.endpoint!==endpoint)throw closed();
    if(op==='spectrum')spectra.set(reply.id,entry);
    if(op==='expression'||op==='timeline'&&['write','undo','redo'].includes(data.operation))
      entry.edits.push({op,data,result:reply,revision:entry.record.revision});
    return reply;
  }
  async function begin(record,path,conn,settings,receive){
    const endpoint={...peer(conn),session:record.id};
    const entry={endpoint,record,path,settings,version:'',closed:false,receive,edits:[],offline:false};
    record.transport='binary';record.link=entry;
    readers.set(record.id,entry);
    const capabilities=await send(endpoint,{op:'features'});
    if(!capabilities?.source?.includes(path.split('.').at(-1).toLowerCase())||capabilities.codec!=='DWV3')
      throw Error('此工作区服务不支持按需读取，请使用下载按钮显式导入');
    if(record.closed)throw closed();
    const meta=await send(endpoint,{op:'open',path,memoryMib:settings.memoryMib},settings);
    if(record.closed){await send(endpoint,{op:'close'}).catch(()=>{});throw closed();}
    if(!meta.version||!Number.isSafeInteger(meta.count)||!meta.count||!Number.isFinite(meta.seconds))throw Error('远端信号目录无效');
    entry.version=meta.version;
    receive(meta);
    monitor(entry);
  }
  async function monitor(entry){
    clearTimeout(entry.timer);
    if(entry.closed||entry.offline||entry.recovering||entry.adapter)return;
    const endpoint=entry.endpoint;
    try{
      const reply=await call(entry,'status');
      if(entry.closed||entry.endpoint!==endpoint)return;
      const p=reply.progress;
      if(reply.changed){
        entry.stale=true;entry.follow=!!entry.follow&&!entry.edits.length;
        report(entry,'远端版本已改变 · 保留原有缓存，重新打开后查看新记录');
        if(entry.follow){entry.timer=setTimeout(()=>refresh(true).catch(e=>report(entry,reason(e))),650);}
        return;
      }
      if(!entry.complete&&p?.stage!=='header'&&p?.pages&&p.last){
        entry.receive(reply);
        entry.complete=p.stage==='complete';
      }
      if(entry.closed)return;
      entry.timer=setTimeout(()=>monitor(entry),entry.complete?2500:120);
    }catch(e){
      if(entry.closed||entry.endpoint!==endpoint)return;
      if(!entry.complete&&!entry.record.record){entry.receive({kind:'error',message:reason(e)});return;}
      markOffline(entry,reason(e));
    }
  }
  function markOffline(entry,why){
    entry.offline=true;clearTimeout(entry.timer);
    if(!entry.complete&&entry.record.record)entry.record.task?.fail(why||'连接已中断');
    report(entry,'远端已断开 · 仅显示已缓存区间');
  }
  function offline(sessionId){
    for(const entry of readers.values())if(entry.endpoint?.id===sessionId)markOffline(entry,'远端已断开');
  }
  async function reconnect(conn,entry=source()){
    if(!entry||entry.closed||entry.recovering||entry.adapter)return;
    if(entry.endpoint.identity!==identity(conn))throw Error('连接身份与原记录不匹配');
    const replacement={...peer(conn),session:crypto.randomUUID()},prior=entry.endpoint;
    entry.recovering=true;clearTimeout(entry.timer);
    let opened=false;
    try{
      const meta=await send(replacement,{op:'open',path:entry.path,memoryMib:entry.settings.memoryMib},entry.settings);
      opened=true;
      if(meta.version!==entry.version||meta.count!==entry.record.signals.filter(s=>s.dir!=='derived').length){
        entry.stale=true;entry.next=replacement;
        report(entry,'远端文件已替换 · 旧缓存和新数据已隔离');
        throw Error('文件版本已改变，请确认后打开新记录');
      }
      let status;
      do{
        if(entry.closed)throw closed();
        status=await send(replacement,{op:'status',version:meta.version});
        if(status.changed)throw Error('重连时远端波形仍在改变');
        if(status.progress.stage==='complete')break;
        await wait(150);
      }while(!entry.closed);
      for(const change of entry.edits){
        const value=await send(replacement,{...change.data,op:change.op,version:entry.version,revision:change.revision});
        if(value!==change.result)throw Error('编辑版本无法重放，已保留旧记录');
      }
      if(entry.closed)throw closed();
      entry.endpoint=replacement;opened=false;
      entry.offline=false;entry.stale=false;entry.recovering=false;entry.next=null;
      send(prior,{op:'close'}).catch(()=>{});
      entry.receive(status);entry.complete=true;
      SF.traceNative.updated();SF.tracks.refresh().catch(()=>{});SF.scope.trigger('reconnected');
      report(entry,'已重新连接 · 文件版本一致');
      monitor(entry);
    }finally{
      entry.recovering=false;
      if(opened)await send(replacement,{op:'close'}).catch(()=>{});
    }
  }
  function online(conn){
    if(conn.mode!=='agent')return;
    for(const entry of readers.values()){
      if(entry.offline&&entry.endpoint?.identity===identity(conn))reconnect(conn,entry).catch(e=>report(entry,reason(e)));
    }
  }
  async function open(conn,path,options={}){
    if(!conn||conn.mode!=='agent')throw Error('按需读取需要远端工作区，纯 SFTP 可先下载。');
    const {sessionId,fingerprint,host,user,port,name,mode}=conn;
    const prefs=SF.traceNative.settings();
    const policy={...prefs,disk:!!(prefs.disk&&prefs.remoteDisk),...options.policy};
    const record=await SF.traceNative.open(path,{...options,remote:{sessionId,fingerprint,host,user,port,name,mode},policy});
    record.link.follow=!!options.follow;return record;
  }
  async function refresh(auto=false,entry=source()){
    if(!entry||entry.adapter||entry!==source()||auto&&(!entry.follow||entry.edits.length))return;
    const link=entry.next||entry.endpoint;
    if(!auto&&entry.edits.length&&!window.confirm('重新读取会放弃当前波形覆盖和派生信号。确认重新打开？'))return;
    const [fingerprint,host,port,user]=link.identity.split('\n');
    const result=await open({mode:'agent',name:link.name,host,user,fingerprint,port,sessionId:link.id},entry.path,
      {policy:entry.settings,follow:entry.follow});
    if(auto)result.complete.promise.then(()=>{
      if(result===SF.traceNative.active())SF.hdl.setWaveView(Math.max(0,result.record.to-4096),result.record.to);
    }).catch(()=>{});
    return result;
  }
  async function stats(){
    const s=source();if(!s||s.adapter)return null;
    return call(s,'localStats');
  }
  async function details(){
    const s=source();if(!s||s.adapter)throw Error('请先打开远端波形');
    const counts=await stats(),mode=s.stale?'文件已变化':s.offline?'离线':'已连接';
    const follow=field('跟随远端文件版本',!!s.follow,null,{type:'checkbox'});
    const dlg=modal('远端波形',{text:s.endpoint.name+' · '+mode,apply:'保存',submit(){
      if(s!==source())throw Error('波形已切换');
      if(follow.checked&&s.edits.length)throw Error('有本地覆盖的记录不自动替换');
      s.follow=follow.checked;
      if(s.stale&&s.follow)handle(()=>refresh(true))();
    }});
    const fmt=n=>(n/1048576).toFixed(2)+' MiB';
    dlg.body.append(note(s.path),note('接收 '+fmt(counts.received)+' · 缓存命中 '+counts.hits+' 次 · '+counts.entries+' 个片段 · 内存 '+fmt(counts.bytes)),
      label(follow,'检测到新版本后作为独立记录重新打开，跟随时间尾部。持续输出建议直接附加仿真会话。'),
      row(btn('重新读取…',null,handle(async()=>{await refresh(false,s);dlg.close();}))));
    dlg.show(follow);
  }
  wb.provide('hdl',()=>{
    const active=source();
    if(!active||active.adapter)return [];
    return [{id:'trace.remote',label:'远端文件、缓存和自动更新…',action:handle(details),glyph:'remote'},
      {id:'trace.reopen',label:'重新读取远端波形…',action:handle(()=>refresh()),glyph:'refresh'}];
  });
  SF.traceRemote={open,route,begin,source,stats,offline,online,reconnect,refresh,details,readers,spectra};
})(window.SF);
