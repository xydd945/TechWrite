/* A document has exactly one native reader, even when its viewport lives
   in another WebView. The browser File reader remains available independently. */
(function(SF){
  'use strict';
  const {wb,el,btn,field,row,label,note,modal,project,read,save,handle,reason}=SF.lab;
  const source=SF.hdl.traceSource,wire=SF.traceWire,td=SF.traceData;
  const invoke=SF.traceRemote?.route||SF.api.invoke;
  const MAX=9007199254740991n;
  const status=()=>SF.surfaces.id('trace-state');
  const report=message=>{if(status())status().textContent=message;};
  const key=()=> 'wave-policy.'+project();
  const settings=()=>({disk:true,memoryMib:128,diskMib:3072,reserveMib:28672,...read(key(),{})});
  const cancelled=()=>new DOMException('波形已关闭或被另一份记录取代','AbortError');
  const deferred=()=>{
    let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});
    promise.catch(()=>{});return {resolve,reject,promise};
  };
  let active=null,opening=null,autoClose=0;
  // Only workspace-local files with completed native indexes can be parked.
  // A parked tab owns its Rust session and sparse viewport, not a second copy
  // of the recording. All readers are torn down at a workspace boundary.
  const parked=new Map();
  const notifyTabs=()=>SF.contentDesk?.sync();
  function park(checkpoint,swap=false){
    const s=checkpoint?.native;
    if(!s || (!s.localPath&&!SF.layoutStudio) || s.closed || !s.indexed || !checkpoint.view ||
        s.root!==project())return false;
    s.viewQueue++;s.latest=null;
    parked.set(s.id,checkpoint);notifyTabs();return true;
  }
  function recordings(){
    return [...parked.values()].map(({native:s})=>({id:s.id,path:s.localPath,name:s.name}));
  }
  function activate(id,quiet=false){
    const target=parked.get(id);
    if(!target||target.native.closed||target.native.root!==project())return false;
    if((opening&&!opening.fsdb)||active&&!active.indexed){
      SF.toast('索引仍在构建。完成后可切换已打开的波形。');return false;
    }
    const prior={view:source.checkpoint(),native:active};
    parked.delete(id);
    if(prior.native&&!park(prior,true)){
      parked.set(id,target);SF.toast('请先关闭当前远端记录或外部波形');return false;
    }
    active=target.native;
    active.views.add(SF.deskState.mode());
    try{
      if(!quiet){wb.open('hdl');SF.hdl.show('wave');}
      source.restore(target.view);
    }catch(e){
      parked.set(id,target);active=prior.native;
      if(active)parked.delete(active.id);
      source.restore(prior.view);throw e;
    }
    notifyTabs();return true;
  }
  async function closeParked(id){
    const old=parked.get(id);if(!old)return;
    if(!await SF.waveDrafts.flush(old.native)||parked.get(id)!==old)return false;
    parked.delete(id);release(old.native);notifyTabs();
  }
  const channel=window.chrome?.webview;
  const waiters=new Map();
  let ticket=0;
  const canShare=typeof channel?.releaseBuffer==='function'&&/^https?:\/\/tauri\.localhost\//.test(location.href);
  if(canShare)channel.addEventListener('sharedbufferreceived',event=>{
    const id=event.additionalData?.traceTicket;
    if(!Number.isInteger(id))return;
    const recipient=waiters.get(id);
    let buffer;
    try{
      buffer=event.getBuffer();
      // Neither the DOM nor a background analysis keeps a native mapping.
      // One owned copy, released in this same event, before any await.
      if(recipient)recipient.resolve(buffer.slice(0));
    }catch(error){recipient?.reject(error);}
    finally{if(buffer)channel.releaseBuffer(buffer);}
  });
  async function transfer(s,args){
    if(!canShare||s.transport==='binary'||args.query.mode==='value'||(s.transport==='auto'&&(!s.displays||args.query.mode!=='view')))return invoke('trace_query',args);
    const share=ticket=(ticket+1)>>>0;
    const d=deferred();let used=true;waiters.set(share,d);
    let timeout;
    try{
      args.query.share=share;
      invoke('trace_query',args).then(raw=>{
        if(raw?.byteLength||raw?.length){used=false;d.resolve(raw);s.fallback++;}
        else if(waiters.has(share))timeout=setTimeout(()=>d.reject(Error('共享缓冲区传输超时')),12000);
      },d.reject);
      const data=await d.promise;
      if(used&&!s.closed)s.sharedBytes+=data.byteLength||0;
      return data;
    }finally{
      waiters.delete(share);clearTimeout(timeout);
    }
  }

  const alive=s=>s&&!s.closed&&(s===active||s===opening);
  const safeMessage=e=>{if(e?.name!=='AbortError')SF.toast(reason(e));};
  function mark(s,value){
    if(!s||s.closed)return;
    const summary=(value.reused?'已复用索引 · ':value.stage==='complete'?'已就绪 · ':'可浏览，后台索引中 · ')+
      value.ticks.toLocaleString()+' 个时间点';
    if(s===active)report(s.name+' · '+summary);
    if(s.record){
      s.record.to=Number(BigInt(value.last)-s.base);
      s.record.available=value.ticks;s.record.indexing=value.stage!=='complete';
      s.record.status=summary;
      source.hint();
    }
  }
  async function finish(s){
    if(!alive(s)||!s.record||!s.indexed||s.restoring||s.restored)return;
    s.restoring=true;
    await SF.waveDrafts.restore(s);
    s.restoring=false;s.restored=true;
    if(!alive(s))return;
    if(s.previous?.native&&!park(s.previous))release(s.previous.native);
    s.previous=null;
    s.task?.done();s.complete.resolve(s);
    SF.scope.trigger('indexed',s.record);
    notifyTabs();
  }
  async function release(s){
    if(!s||s.closed)return;
    s.fsdb?.watch.abort();
    s.closed=true;s.latest=null;
    if(s.previous?.native)release(s.previous.native);
    s.previous=null;
    if(active===s)active=null;
    if(opening===s)opening=null;
    s.ready.reject(cancelled());s.complete.reject(cancelled());s.task?.invalidate('波形已关闭');
    s.viewQueue++;s.pointer=0;
    for(const fn of s.wait.splice(0))fn();
    await invoke('trace_close',{session:s.id}).catch(()=>{});
  }
  async function protect(){
    for(const s of new Set([active,opening,...Array.from(parked.values(),p=>p.native)])){
      if(s&&!await SF.waveDrafts.flush(s))return false;
    }
    return true;
  }
  document.addEventListener('sf:desk-changed',()=>{
    if(active&&SF.dock.isPanelOpen('hdl'))active.views.add(SF.deskState.mode());
  });
  async function closeCurrent(){
    const s=active;
    if(!s||(opening&&!opening.fsdb))return false;
    if(s.views.size>1){
      s.views.delete(SF.deskState.mode());SF.dock.closePanel('hdl');return true;
    }
    if(!await SF.waveDrafts.flush(s)||s!==active)return false;
    const next=parked.keys().next().value;
    if(next){
      if(!activate(next))return false;
      parked.delete(s.id);notifyTabs();
    }
    await release(s);
    if(!active)source.live();
    return true;
  }
  async function close(force=false){
    if(force!==true&&!await protect())return false;
    const slots=[active,opening,...Array.from(parked.values(),entry=>entry.native)].filter(Boolean);
    parked.clear();notifyTabs();
    const shown=!!active;
    await Promise.all(slots.map(release));
    if(shown&&!active)source.live();
  }
  function rollback(s){
    if(active!==s)return;
    const back=s.previous;s.previous=null;
    active=back?.native||null;
    source.restore(back?.view);
  }
  function fail(s,error){
    if(!alive(s))return;
    const message=reason(error);
    s.ready.reject(Error(message));s.complete.reject(Error(message));s.task?.fail(message);
    if(active===s){s.failed=true;rollback(s);}
    report(message);release(s);
  }
  function tick(s,n,ceil=false){
    if(typeof n==='bigint')return n;
    if(typeof n==='string')return BigInt(n);
    return s.base+BigInt((ceil?Math.ceil:Math.floor)(Math.max(0,n)));
  }
  function stats(s=active){
    if(!s)return {};
    return {mode:s.type,transport:s.transport,sharedBytes:s.sharedBytes,fallback:s.fallback,indexedAt:s.indexedAt,progress:s.progress,received:s.bytes,roundtrips:s.requests,stale:s.stale,
      peakPending:s.peak,latency:s.latencies.slice(),error:s.lastError||null,displayed:s.displays};
  }
  async function query(s,ids,from,to,pixels,mode,seq=0,valid=alive){
    if(!valid(s))throw cancelled();
    const begin=performance.now();
    const revision=s.revision;
    const info={session:s.id,query:{version:s.version,revision,signals:ids,from:from.toString(),to:to.toString(),pixels,request:seq,mode}};
    const raw=await transfer(s,info);
    if(!valid(s)||revision!==s.revision)throw cancelled();
    const received=performance.now(),batch=wire.decode(raw,s.base);
    if(batch.request!==seq||batch.from!==from)throw Error('波形响应与请求不匹配');
    s.bytes+=batch.bytes;s.requests++;
    if(s.latencies.length>=2048)s.latencies.splice(0,512);
    s.latencies.push([mode,Math.round(batch.queryMs*1000),Math.round((received-begin)*1000),Math.round((performance.now()-received)*1000),batch.bytes]);
    return batch;
  }
  // The comparison viewport borrows the parked reader. It owns no file or
  // index and must never install its pixels into the primary signal cache.
  function compare(id){
    const item=parked.get(id);
    if(!item)return null;
    const {native:s,view}=item,record=view.record,valid=()=>!s.closed&&parked.get(id)===item;
    return {
      name:s.name,signals:record.signals,opts:record.opts,roster:record.roster,book:view.measures,
      base:s.base,seconds:s.seconds,extent:record.trace.to,
      get view(){return record.view||{a:0,b:record.trace.to};},
      set view(value){if(valid())record.view=value;},
      valid,
      async read(ids,a,b,pixels){
        const from=tick(s,a),last=BigInt(s.progress.last),limit=tick(s,b,true);
        const to=limit>last?last:limit;
        if(!valid()||from>to)throw cancelled();
        const batch=await query(s,ids,from,to,pixels,'view',++s.seq,valid);
        return batch.columns;
      }
    };
  }
  function install(s,batch,pixels){
    for(const id of s.visible)if(!batch.columns.has(id)){
      const sig=s.signals[id];sig.net=wire.empty(sig.bits);
    }
    s.visible=new Set(batch.columns.keys());
    for(const [id,net] of batch.columns)s.signals[id].net=net;
    s.shown={from:batch.from,to:batch.to,pixels,exact:[...batch.columns.values()].every(l=>l.total<=BigInt(l.at.length-(l.preceding?1:0)))};
    ++s.displays;
  }
  async function directory(s,msg){
    s.version=msg.version;s.name=msg.name;s.type=msg.format?.toLowerCase()||(msg.name.toLowerCase().endsWith('.fst')?'fst':'vcd');
    s.unit=msg.unit;s.seconds=msg.seconds;
    s.task.update({stage:'信号目录',processed:0,total:null,unit:'路'});
    const opts=Object.create(null);
    const pick=SF.waveRoster.picker(Math.min(s.initial,SF.waveRoster.DEFAULT_COUNT));
    let longest='',cpuMs=0;
    const fetchPage=start=>invoke('trace_catalog',{session:s.id,version:s.version,start});
    let pending=fetchPage(0);
    while(s.signals.length<msg.count){
      const entries=await pending;
      if(!alive(s))throw cancelled();
      const next=s.signals.length+entries.length;
      if(!entries.length||next>msg.count)throw Error('信号目录不完整');
      // Pipeline one bounded page. Account for CPU time, never IPC latency,
      // when deciding to yield; a hidden window must not stall indexing.
      if(next<msg.count){pending=fetchPage(next);pending.catch(()=>{});}
      const start=performance.now();
      for(const item of entries){
        const dot=item.name.lastIndexOf('.');
        const signal={id:item.id,name:item.name,bits:item.bits,dimensions:item.dimensions,
          dir:'trace',column:item.net,net:wire.empty(item.bits),
          reference:item.name.slice(dot+1),scope:dot<0?'':item.name.slice(0,dot)};
        opts[item.name]={bus:item.bits>1,hidden:true};
        if(item.name.length>longest.length)longest=item.name;
        pick.push(signal,s.signals.length);
        s.byName.set(item.name,signal);s.signals.push(signal);
      }
      s.task.update({stage:'信号目录',processed:next,total:null,unit:'路'});
      cpuMs+=performance.now()-start;
      if(cpuMs>=5&&next<msg.count){
        if(globalThis.scheduler?.yield)await scheduler.yield();
        else await new Promise(r=>setTimeout(r,0));
        cpuMs=0;
      }
    }
    const initialSignals=pick.finish(s.signals);
    const indices=initialSignals.map(name=>{
      opts[name].hidden=false;
      return s.byName.get(name).id;
    });
    s.directoryReady=true;
    if(s.progress)showIndexProgress(s);
    return {opts,longest,indices,initialSignals};
  }
  async function first(s,progress){
    const prepared=await s.catalog;
    if(!alive(s))return;
    s.first=BigInt(progress.first);s.base=s.first;
    const end=BigInt(progress.last),last=end>s.base+8192n?s.base+8192n:end;
    const {initialSignals,indices:lanes}=prepared;
    const draw=await query(s,lanes,s.base,last,3072,'view',++s.seq);
    if(opening!==s||!alive(s))return;
    install(s,draw,3072);
    const total=Number(BigInt(s.progress.last)-s.base),extent=Number(last-s.base);
    const data=s.record={signals:s.signals.slice(),initialSignals,prepared,times:Float64Array.of(0,Math.max(0,extent)),from:0,to:total,
      initial:{a:0,b:Math.max(1,extent)},unit:s.unit,seconds:s.seconds,name:s.name,native:s.id,origin:s.type,base:s.base,
      available:s.progress.ticks,indexing:!s.indexed};
    const old=active;
    s.previous={view:source.checkpoint(),native:old};
    active=s;opening=null;
    try{
      const visible=SF.dock.isPanelVisible('hdl');
      const stay=s.fsdb&&!visible&&(s.fsdb.background||document.querySelector('dialog[open]')||
        SF.appActions?.activeDocument?.()!==s.fsdb.document);
      s.fsdb?.watch.abort();
      if(!visible&&!stay)wb.open('hdl');
      if(!stay&&!source.info().active)SF.hdl.show('wave');
      source.open(data);
      if(stay)SF.toast(s.name+' 已载入，可从「面板 → 波形」查看');
    }catch(e){rollback(s);opening=s;throw e;}
    mark(s,s.progress);
    if(!s.indexed)showIndexProgress(s,true);
    s.ready.resolve(s);finish(s);
  }
  // A directory count is a different unit from scanned bytes. Only the
  // file scan owns the percentage, including the first interactive update.
  function showIndexProgress(s,ready=false){
    if(!s.directoryReady)return;
    const p=s.progress;
    s.task.update({stage:s.record?'可浏览，后台索引中':p.stage==='complete'?'绘制首窗':'读取采样',
      processed:p.total?p.processed:p.events,total:p.total||null,unit:p.total?'bytes':'次更新',
      ...(ready?{ready:true}:{})},ready);
  }
  function receive(s,msg){
    if(!alive(s))return;
    if(msg.kind==='error'){fail(s,msg.message);return;}
    if(msg.kind==='fsdb'&&s.fsdb&&!s.catalog&&!s.progress){
      const stage={extract:s.fsdb.remote?'远端提取':'本地提取',transfer:'接收 VCD',index:'建立索引'}[msg.stage];
      if(stage)s.task.update({stage:stage+(msg.seconds?' · '+msg.seconds+' s':''),
        processed:msg.bytes>0?msg.bytes:null,total:null,unit:'bytes'});
      return;
    }
    if(msg.kind==='catalog'){
      s.catalog=directory(s,msg);s.catalog.catch(e=>fail(s,e));return;
    }
    if(msg.kind!=='index')return;
    const p=msg.progress;
    if(p.stage==='failed'||p.stage==='cancelled'){fail(s,p.note||'波形索引失败');return;}
    s.progress={...p,elapsedUs:msg.elapsedUs};
    showIndexProgress(s);
    if(p.stage==='complete'){s.indexedAt=performance.now();s.indexed=true;finish(s);}
    if(!s.displaying){
      s.displaying=true;
      // Start from the first already published raw page, even if the
      // directory was still being delivered while later blocks arrived.
      first(s,p).catch(e=>fail(s,e));
    }else mark(s,p);
  }
  async function open(path,options={}){
    if(!window.__TAURI__?.core?.Channel)throw Error('需要桌面波形服务');
    const requestedProject=project();
    const localPath=path&&!options.remote&&!options.adapter&&!options.ticket&&!options.fsdb?path:null;
    const same=p=>p&&localPath&&SF.sessionStore.key(p)===SF.sessionStore.key(localPath);
    if(same(opening?.localPath)&&opening.root===project())return opening.ready.promise;
    if(localPath&&!opening){
      if(same(active?.localPath)&&active.root===project()){
        active.views.add(SF.deskState.mode());wb.open('hdl');SF.hdl.show('wave');return active;
      }
      const hit=recordings().find(item=>same(item.path));
      if(hit){if(!activate(hit.id))throw cancelled();return active;}
    }
    if(active?.restoring)await active.complete.promise;
    if(active&&(!active.localPath||!active.indexed)&&!await SF.waveDrafts.flush(active))throw cancelled();
    if(opening)await release(opening);
    if(project()!==requestedProject)throw cancelled();
    options.checkImport?.();
    SF.jobs.release('hdl.vcd');
    const s=opening={revision:0,id:crypto.randomUUID(),name:options.name||SF.basename(path),root:project(),localPath,
      signals:[],byName:new Map(),base:0n,visible:new Set(),seq:0,viewQueue:0,ready:deferred(),complete:deferred(),
      initial:Math.max(1,Math.min(512,options.visible||80)),transport:options.transport||settings().transport||'auto',sharedBytes:0,fallback:0,bytes:0,requests:0,stale:0,peak:0,displays:0,
      latencies:[],wait:[],closed:false};
    if(options.fsdb){
      // An extraction can take minutes. Don't switch the foreground tab
      // underneath a user who has continued working while it was running.
      const watch=new AbortController();
      s.fsdb={remote:!!options.fsdb.sessionId,watch,document:SF.appActions?.activeDocument?.()};
      const continued=event=>{
        if(event.target.closest?.('.job-float,.job-panel,#task-area,#hdl-panel'))return;
        s.fsdb.background=true;watch.abort();
      };
      for(const event of ['pointerdown','beforeinput','keydown'])
        document.addEventListener(event,continued,{capture:true,passive:true,signal:watch.signal});
    }
    s.views=new Set([SF.deskState.mode()]);
    s.kind=options.remote?'remote':localPath&&SF.sessionStore.relative(project(),localPath)?'local':'temporary';
    SF.waveDrafts.init(s);
    const events=s.events=new window.__TAURI__.core.Channel();
    events.onmessage=msg=>receive(s,msg);
    s.task=SF.jobs.start({owner:'native.trace',title:s.fsdb?'FSDB':'波形索引',
      stage:s.fsdb?'等待提取':'打开',panel:'hdl',file:s.name,session:s.id,
      cancel:()=>{if(s.fsdb&&s===opening)report('已取消提取 '+s.name);rollback(s);return release(s);},
      retry:options.retry||(path?()=>open(path,options):pick),locate:()=>{SF.dock.revealPanel('hdl');SF.hdl.show('wave');}});
    report('正在打开 '+s.name);
    try{
      if(options.remote)await SF.traceRemote.begin(s,path,options.remote,{...settings(),...options.policy},msg=>receive(s,msg));
      else if(options.adapter)await options.adapter(s,msg=>receive(s,msg));
      else await invoke('trace_open',{session:s.id,path:path||null,ticket:options.ticket||null,fsdb:options.fsdb||null,settings:{...settings(),...options.policy},events});
      if(s.closed)await invoke('trace_close',{session:s.id}).catch(()=>{});
    }catch(e){fail(s,e);}
    return s.ready.promise;
  }
  function satisfied(s,r){
    const shown=s.shown;
    if(!shown||r.from<shown.from||r.to>shown.to||r.ids.some(id=>!s.visible.has(id)))return false;
    return shown.exact||r.from===shown.from&&r.to===shown.to&&r.pixels<=shown.pixels;
  }
  // The time window and the row window are independent. Request a bounded
  // band on either side of the visible rows before hitting a cache edge.
  // Count only extra lanes against the speculative budget. Wide buses and
  // derived expressions always remain available at their requested fidelity.
  function padded(s,r,wave,top,bottom){
    if(!(bottom>top)||!wave.model||wave.model.height<=bottom-top||
       r.ids.some(id=>s.signals[id]?.dir==='derived'))return false;
    const height=bottom-top;
    const rows=SF.hdlWave.rows(wave.model,Math.max(0,top-height*2),bottom+height*2);
    const candidates=rows.filter(row=>row.bottom<=top||row.top>=bottom).map(row=>({
      signal:wave.signals[row.lane.sig],distance:Math.max(0,top-row.bottom,row.top-bottom)
    }));
    const band=SF.hdlWave.signalBand(r.ids,candidates,s.visible,height,r.pixels,Number(r.to-r.from));
    r.ids=band.ids;
    return band.refresh;
  }
  function frame(wave,lanes,v,width,top,bottom){
    const s=active;
    if(!s||s.id!==wave.trace.native||s.closed||s.failed)return false;
    const ids=[...new Set(lanes.map(r=>wave.signals[r.lane.sig]?.id).filter(Number.isInteger))];
    if(!ids.length)return false;
    const target=BigInt(s.progress.last);
    const end=tick(s,v.b,true);
    const request={ids,from:tick(s,v.a),to:end>target?target:end,
      pixels:Math.min(65536,Math.max(1,Math.ceil(width*(SF.scope.host.ownerDocument.defaultView.devicePixelRatio||1))))};
    if(request.from>request.to)return true;
    const ready=satisfied(s,request);
    const pending=s.latest||s.fetching;
    if(pending&&pending.rev===s.viewQueue&&pending.from===request.from&&pending.to===request.to&&
        pending.pixels===request.pixels&&ids.every(id=>pending.wanted.has(id))){
      pending.redraw=!ready;
      return !ready;
    }
    const cancelSlowView=()=>{
      const older=s.fetching;
      if(!older||older.interrupted||!older.ids.some(id=>s.signals[id]?.dir==='derived'))return;
      older.interrupted=true;
      invoke('trace_supersede',{session:s.id,version:s.version,request:s.seq+1}).catch(()=>{});
    };
    const preload=padded(s,request,wave,top,bottom);
    if(ready&&!preload){
      cancelSlowView();
      if(pending){s.latest=null;++s.viewQueue;}
      return false;
    }
    cancelSlowView();
    if(s.latest)++s.stale;
    s.latest={...request,redraw:!ready,wanted:new Set(request.ids),rev:++s.viewQueue};
    s.peak=Math.max(s.peak,s.fetching?2:1);
    if(!s.fetching)pump(s);
    return !ready;
  }
  async function pump(s){
    if(!alive(s)||!s.latest||s.fetching)return;
    const frame=s.fetching=s.latest;s.latest=null;
    try{
      const batch=await query(s,frame.ids,frame.from,frame.to,frame.pixels,'view',++s.seq);
      if(frame.rev!==s.viewQueue||active!==s){s.stale++;return;}
      install(s,batch,frame.pixels);
      s.lastError=null;
      if(frame.redraw)source.render({scroll:true});
    }catch(e){
      if(alive(s)&&frame.rev===s.viewQueue){
        s.lastError=reason(e);report(s.lastError);wb.status(s.lastError);
      }
    }finally{
      s.fetching=null;
      if(s.latest&&alive(s))pump(s);
      else for(const fn of s.wait.splice(0))fn();
    }
  }
  function settled(s=active){
    return s?.fetching||s?.latest?new Promise(r=>s.wait.push(r)):Promise.resolve();
  }
  function idsFor(s,names){
    return [...new Set(names)].map(name=>{
      const signal=s.byName.get(name);if(!signal)throw Error('当前波形中没有 '+name);
      return signal.id;
    });
  }
  async function values(names,time,s=active){
    if(!alive(s))throw cancelled();
    const t=tick(s,time);
    const result=await query(s,idsFor(s,names),t,t,0,'value');
    return Object.fromEntries([...result.columns].map(([id,net])=>[s.signals[id].name,
      net.at.length?wire.word(net,net.at.length-1):'x'.repeat(net.width)]));
  }
  // A reduced waveform is never a cursor reading. Reuse raw events only
  // when every delta in this column is present. Batch the remaining
  // exact lookups and share them across adjacent scroll frames.
  function readout(names,time,s=active){
    const known=Object.create(null);
    if(!alive(s))return {known};
    const t=tick(s,time);
    let cache=s.readCache;
    if(cache?.time!==t||cache.revision!==s.revision){
      cache=s.readCache={time:t,revision:s.revision,words:new Map(),waiting:new Map(),bytes:0};
    }
    const raw=s.shown&&s.shown.from<=t&&s.shown.to>=t;
    function available(id){
      const net=s.signals[id]?.net;
      if(raw&&s.visible.has(id)&&net?.total!=null&&net.total<=BigInt(net.at.length-(net.preceding?1:0))){
        const i=td.upper(net.ticks,t)-1;
        return i>=0?wire.word(net,i):'x'.repeat(net.width);
      }
      return cache.words.get(id);
    }
    const ids=idsFor(s,names),needed=new Set(),tasks=new Set();
    for(const id of ids){
      const value=available(id);
      if(value!==undefined)known[s.signals[id].name]=value;
      else if(cache.waiting.has(id))tasks.add(cache.waiting.get(id));
      else needed.add(id);
    }
    if(needed.size){
      let spare=256*1024;
      for(const id of s.visible){
        const sig=s.signals[id];
        if(needed.has(id)||cache.waiting.has(id)||!sig||sig.dir==='derived'||sig.bits>spare||available(id)!==undefined)continue;
        spare-=sig.bits;needed.add(id);
      }
      const job=values([...needed].map(id=>s.signals[id].name),t,s).then(words=>{
        for(const id of needed){
          const value=words[s.signals[id].name];
          if(value==null||value.length>1024*1024)continue;
          cache.words.set(id,value);cache.bytes+=value.length;
          while(cache.words.size>512||cache.bytes>1024*1024){
            const first=cache.words.keys().next().value;
            cache.bytes-=cache.words.get(first).length;
            cache.words.delete(first);
          }
        }
        return words;
      }).finally(()=>{for(const id of needed)cache.waiting.delete(id);});
      for(const id of needed)cache.waiting.set(id,job);
      tasks.add(job);
    }
    return {known,pending:tasks.size?Promise.all(tasks).then(results=>Object.assign(known,...results)):null};
  }
  async function lastRecord(name,time,s=active){
    if(!alive(s))throw cancelled();
    const t=tick(s,time),ids=idsFor(s,[name]);
    const batch=await query(s,ids,t,t,0,'value'),net=batch.columns.get(ids[0]);
    return net.ticks.at(-1)??null;
  }
  async function* raw(names,from,to,signal,s=active){
    if(!alive(s))throw cancelled();
    let cursor=tick(s,from??0);
    const last=to==null?BigInt(s.progress.last):tick(s,to);
    const ids=idsFor(s,names);
    while(cursor<=last){
      if(signal?.aborted||!alive(s))throw cancelled();
      const batch=await query(s,ids,cursor,last,0,'raw');
      if(signal?.aborted||!alive(s))throw cancelled();
      yield {from:Number(batch.from-s.base),to:Number(batch.to-s.base),start:batch.from,end:batch.to,seconds:s.seconds,unit:s.unit,
        signals:[...batch.columns].map(([id,net])=>({...s.signals[id],net}))};
      if(batch.next==null)break;
      if(batch.next<=cursor)throw Error('波形数据没有向前推进');
      cursor=batch.next;
    }
  }
  async function range(names,from,to,signal,s=active){
    // This compatibility path is for analysis which explicitly requests
    // selected columns. Streaming consumers use raw() to release each block.
    let data;
    const pages=[];
    for await(const page of raw(names,from,to,signal,s)){
      if(!data)data={seconds:page.seconds,unit:page.unit,from:page.from,signals:page.signals};
      data.to=page.to;pages.push(page);
    }
    if(!data)throw Error('选择的时间范围为空');
    if(pages.length===1)return data;
    const signals=[];
    for(const [i,sig] of data.signals.entries()){
      const columns=pages.map(p=>p.signals[i].net);
      const n=columns.reduce((n,c,j)=>n+c.at.length-Number(j>0&&c.preceding),0);
      const net={...wire.empty(sig.bits),at:new Float64Array(n),ticks:new BigUint64Array(n),values:new Uint8Array(n*sig.net.stride)};
      let written=0;
      for(const [j,c] of columns.entries()){
        const skip=Number(j>0&&c.preceding);
        net.at.set(c.at.subarray(skip),written);net.ticks.set(c.ticks.subarray(skip),written);
        net.values.set(c.values.subarray(skip*c.stride),written*c.stride);written+=c.at.length-skip;
      }
      signals.push({...sig,net});
    }
    return {...data,signals};
  }
  async function timeline(operation,fields={},s=active){
    if(!alive(s))throw cancelled();
    const revision=s.revision;
    const result=await invoke('trace_timeline',{session:s.id,change:{version:s.version,revision,operation,...fields}});
    if(!alive(s)||s.revision!==revision)throw cancelled();
    if(operation==='time'||operation==='index')return BigInt(result);
    SF.waveDrafts.change(s,operation,fields);
    s.revision=result;s.shown=null;++s.viewQueue;s.latest=null;
    source.render();SF.scope.changed();
    await settled(s);return s.revision;
  }
  const timeOf=(index,s=active)=>timeline('time',{at:String(index)},s);
  const indexOf=(t,s=active)=>timeline('index',{at:tick(s,t).toString()},s).then(Number);
  async function write(signal,first,last,values){
    if(active&&!active.restoring&&!active.restored)throw Error('请等待索引及草稿恢复完成');
    if(!active?.byName.has(signal))throw Error('仅原始信号可以直接编辑');
    return timeline('write',{signal:active.byName.get(signal).id,at:String(first),last:String(last),values});
  }
  async function define(sig){
    const s=active;
    if(!alive(s))throw cancelled();
    const id=await invoke('trace_expression',{session:s.id,version:s.version,program:sig.formula.plan});
    if(!alive(s)||s!==active)throw cancelled();
    if(!Number.isInteger(id)||s.signals[id])throw Error('派生信号编号冲突');
    sig.id=id;sig.net=wire.empty(sig.bits);
    s.signals[id]=sig;
    return enabled=>{
      if(s.closed)return;
      if(enabled)s.byName.set(sig.name,sig);
      else if(s.byName.get(sig.name)===sig)s.byName.delete(sig.name);
      SF.waveDrafts.define(s,sig,enabled);
      s.shown=null;
      ++s.viewQueue;s.latest=null;
    };
  }
  function updated(){if(active){active.shown=null;source.render();}}
  function absoluteWindow(from,to){
    const s=active;
    if(!s)throw Error('没有活动的本地波形');
    const a=BigInt(from),b=BigInt(to);
    if(a<s.first||a>b||b>BigInt(s.progress.last))throw Error('此时间窗尚不可用');
    if(b-a>MAX)throw Error('精确放大时请将时间跨度缩小至 2⁵³ 个刻度以内');
    const origin=a-s.first>MAX||b-s.first>MAX?a:s.first;
    if(s.base!==origin){
      s.base=origin;s.record.base=origin;s.shown=null;
      s.record.to=Number(BigInt(s.progress.last)-origin);s.record.from=0;
    }
    SF.hdl.setWaveView(Number(a-origin),Number(b-origin));
    return settled(s);
  }
  function overview(){
    const s=active;
    if(!s||s.base===s.first)return;
    s.base=s.first;s.record.base=s.base;s.shown=null;s.record.to=Number(BigInt(s.progress.last)-s.base);
  }
  async function pick(){
    const input=await invoke('trace_pick');if(!input)return;
    if(/\.fsdb$/i.test(input.name))return SF.traceAdapter.convert(input.name,null,input.ticket);
    return open(null,input);
  }
  function go(){
    const s=active;if(!s)return;
    const v=SF.hdl.waveView();
    const begin=field('起始绝对刻度',String(tick(s,v.a))),end=field('结束绝对刻度',String(tick(s,v.b)));
    const dlg=modal('定位原始事件',{text:'单位 '+s.unit+' · 可用范围 '+s.first+' – '+s.progress.last,
      submit:()=>absoluteWindow(begin.value,end.value)});
    dlg.body.append(label(begin),label(end));dlg.show(begin);
  }
  const bytesLabel=n=>n==null?'未知':n>=1073741824?(n/1073741824).toFixed(2)+' GiB':n>=1048576?(n/1048576).toFixed(1)+' MiB':n.toLocaleString()+' B';
  async function inventory(onChange){
    const scope=key();
    const dlg=modal('工作区波形缓存',{wide:true,text:'按工程列出可回收的本地索引和远端波形片段。清理只删除已校验的缓存文件，原始数据和采样编辑保持不变。'});
    const summary=note('正在核对缓存目录…'),list=el('div','trace-stores');
    const filter=field('筛选工程或目录','',null,{type:'search',placeholder:'筛选工程或目录'});
    let entries=[],busy=false;
    const render=()=>{
      const token=filter.value.trim().toLowerCase();
      const group=entries.filter(it=>[it.label,it.path,it.project].some(s=>s?.toLowerCase().includes(token)));
      if(!group.length){list.replaceChildren(note(token?'未匹配到工程':'没有可回收的磁盘缓存'));return;}
      list.replaceChildren(...group.map(item=>{
        const view=el('article','trace-store');
        const clear=btn('清理…',null,()=>{
          const check=modal('清理此位置的缓存',{text:'清理 '+bytesLabel(item.usage.bytes)+'，下次打开时将重建或重新读取。',apply:'清理',submit:()=>load(item.id)});
          check.body.append(note(item.path));check.show();
        });
        clear.disabled=item.active;
        if(clear.disabled)clear.title='请先关闭该工程的波形会话';
        const title=el('strong','',(item.label||'工程 '+item.project.slice(0,10))+(item.current?' · 当前目录':''));
        const amount=el('b','',bytesLabel(item.usage.bytes));
        const header=el('div','trace-store-head');header.append(title,amount,clear);
        const desc=item.limit==null?'旧索引，未记录写入策略':'写入上限 '+bytesLabel(item.limit)+' · 最低余量 '+bytesLabel(item.reserve);
        const origin=el('code','',item.path);origin.title=item.path;
        view.append(header,origin,note(item.usage.files+' 个文件 · 磁盘可用 '+bytesLabel(item.usage.free)+' · '+desc));
        if(item.limit){
          const meter=el('meter');meter.min=0;meter.max=item.limit;meter.value=item.usage.bytes;
          meter.setAttribute('aria-label','缓存用量 '+amount.textContent);view.append(meter);
        }
        return view;
      }));
    };
    async function load(entry){
      if(busy)return false;
      if(key()!==scope)throw Error('工程已变化，请重新打开缓存管理');
      busy=true;
      try{
        const res=await invoke('trace_cache',{action:entry?'clearEntry':'list',entry:entry||null});
        if(!dlg.dialog.isConnected)return;
        entries=res.entries.sort((a,b)=>Number(b.current)-Number(a.current)||b.usage.bytes-a.usage.bytes);
        summary.textContent=new Set(entries.map(o=>o.project)).size+' 个工程 · '+entries.length+' 个位置 · 合计 '+bytesLabel(entries.reduce((a,o)=>a+o.usage.bytes,0));
        render();
        if(entry)await onChange?.();
      }catch(err){summary.textContent=reason(err);throw err;}
      finally{busy=false;}
    }
    filter.oninput=render;
    dlg.body.append(row(filter,btn('刷新',null,handle(()=>load()))),summary,list);
    dlg.show(filter);await load();
  }
  async function configure(){
    const prefs=settings(),scope=key();
    const mode=field('缓存方式',prefs.disk?'disk':'memory',[['disk','本地磁盘与内存'],['memory','仅内存，不写波形索引']]);
    const remoteDisk=field('允许在本机保存远端波形片段',!!prefs.remoteDisk,null,{type:'checkbox'});
    const remoteDrafts=field('允许本工程保存远端波形草稿',!!prefs.remoteDrafts,null,{type:'checkbox'});
    const temporaryDrafts=field('允许本工程保存临时波形草稿',!!prefs.temporaryDrafts,null,{type:'checkbox'});
    const transport=field('视口传输',prefs.transport||'auto',[['auto','自动 · 浏览优先共享缓冲'],['binary','仅二进制 IPC']]);
    const n=(title,value,min,max)=>field(title,value,null,{type:'number',min,max,step:1});
    const ram=n('内存预算 MiB',prefs.memoryMib,1,4096),disk=n('磁盘上限 MiB',prefs.diskMib,0,1048576),
      reserve=n('最低可用 MiB',prefs.reserveMib,512,1048576);
    const path=note(''),size=note('');
    const act=async action=>{
      const data=await invoke('trace_cache',{action});
      const fmt=n=>n==null?'未知':(n/1048576).toFixed(1)+' MiB';
      path.textContent=data.available===false?'所选目录不可用，临时使用仅内存模式。请恢复磁盘或重新选择目录。':data.path;
      size.textContent=data.usage.files+' 个索引 · 使用 '+fmt(data.usage.bytes)+' · 可用 '+fmt(data.usage.free)+' · '+data.active+' 个会话';
    };
    const dlg=modal('当前工程 · 波形缓存',{wide:true,text:'设置对下一次打开生效。原文件保持只读。仅内存模式会在数据块被淘汰后按需重读原文件。',
      submit(){
        if(key()!==scope)throw Error('工程已更改');
        if([ram,disk,reserve].some(x=>!x.value||!x.checkValidity()))throw Error('请检查容量范围');
        return save(scope,{remoteDrafts:remoteDrafts.checked,temporaryDrafts:temporaryDrafts.checked,remoteDisk:remoteDisk.checked&&mode.value==='disk',transport:transport.value,memoryMib:+ram.value,diskMib:+disk.value,reserveMib:+reserve.value,disk:mode.value==='disk'});
      }});
    const operation=(name,action)=>btn(name,null,handle(()=>act(action)));
    dlg.body.append(row(label(mode),label(transport)),label(remoteDisk,'只在本地磁盘模式生效。敏感工程请使用仅内存模式。'),row(label(ram),label(disk),label(reserve)),path,size,
      row(operation('选择目录…','choose'),operation('恢复系统目录','default'),operation('清理本工程索引','clear')));
    dlg.body.append(label(remoteDrafts),label(temporaryDrafts),
      note('仅磁盘模式有效。在本机应用数据库中保存修改区间、采样值与表达式。关闭授权后保留已有草稿。'),
      btn('清除当前记录的草稿',null,handle(async()=>{
        if(active&&scope===key()&&confirm('清除磁盘草稿？当前修改仍保留在内存中。'))await SF.waveDrafts.clear(active);
      })));
    dlg.body.append(btn('查看与清理各工程占用…',null,handle(()=>inventory(()=>act('inspect')))));
    await act('inspect');dlg.show(mode);
  }
  SF.scope.when('bind',()=>{
    clearTimeout(autoClose);
    if(active&&source.info().native!==active.id)release(active);
  });
  document.addEventListener('sf:workspace-changed',()=>{close(true).catch(()=>{});});
  // Visibility changes (including Dockview rebuilding a grid) are not closes.
  // Explicit file, workspace and page lifetimes own the native sessions.
  window.addEventListener('pagehide',()=>{for(const id of parked.keys())closeParked(id);if(active)release(active);if(opening)release(opening);});
  if(SF.api.available){
    const button=document.getElementById('scope-file');
    button.onclick=handle(pick,safeMessage);button.title='从本机按需读取 VCD 或 FST';
    wb.provide('hdl',()=>[
      ...recordings().map(item=>({id:'trace.switch.'+item.id,label:'切换到波形 · '+item.name,glyph:'scopeMeasure',action:()=>activate(item.id)})),
      {id:'trace.native',label:'按需打开 VCD / FST…',glyph:'files',action:pick},
      {id:'trace.legacy',label:'兼容读取 VCD 文件…',glyph:'files',action:()=>document.getElementById('trace-input').click()},
      {id:'trace.goto',label:'定位绝对时间…',action:go,glyph:'zoom',disabled:!active,reason:'请先按需打开波形'},
      {id:'trace.inventory',label:'各工程波形缓存占用…',action:()=>inventory(),glyph:'files'},
      {id:'trace.cache',label:'波形缓存与磁盘余量…',action:configure,glyph:'tune'},
      {id:'trace.closeView',label:'关闭当前波形视图',action:closeCurrent,glyph:'close',disabled:!active||!!(opening&&!opening.fsdb),reason:'没有可关闭的活动波形'},
      {id:'trace.close',label:parked.size?'关闭全部波形并返回仿真':'关闭文件并返回仿真',action:close,glyph:'close',disabled:!active&&!opening&&!parked.size,reason:'没有活动的文件会话'}
    ]);
  }
  SF.traceNative={protect,closeCurrent,define,timeline,timeOf,indexOf,write,updated,open,pick,stats,close,active:()=>active,waitComplete:s=>s.complete.promise,values,readout,lastRecord,range,raw,
    frame,configure,inventory,absoluteWindow,overview,settled,settings,recordings,activate,closeParked,compare};
})(window.SF);
