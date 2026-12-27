// Supplied only to the instrumented desktop. Each invocation uses a
// disposable workspace, a hard link to the fixed bytes and its own WebView.
async function waveProfile({f,arrange,openFiles,stable,profile,ok}){
  const wave=SF.scope,h=SF.hdl,src=h.traceSource,mode=cfg.wavePath;
  const capture=cfg.waveInfo,stage=profile.wave={mode,input:capture,frames:[],interactions:[],modeName:f,
    display:[innerWidth,innerHeight,devicePixelRatio],origin:performance.timeOrigin};
  const stamp=()=>performance.timeOrigin+performance.now(),round=n=>+n.toFixed(3);
  const mark=tag=>stage[tag]=round(performance.now());
  const measurements=async tag=>{
    const data=await measure('heap'),cpu=await measure('metrics');
    stage[tag]={at:round(performance.now()),heap:data.usedSize,embedder:data.embedderHeapUsedSize,
      buffers:data.backingStorageSize,cpu:Object.fromEntries((cpu.metrics||[]).filter(m=>['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration','LayoutCount'].includes(m.name)).map(m=>[m.name,m.value]))};
  };
  const readFile=async()=>{
    const tree=await measure('wave-doc');
    const element=await invoke('bench_measure',{name:'wave-control',point:[tree.root.nodeId,0]});
    if(!element.nodeId)throw Error('Missing VCD file input');
    return ()=>invoke('bench_measure',{name:'wave-open',point:[element.nodeId,0]});
  };
  await arrange([410,'editor'],[1030,'hdl']);
  await openFiles('Timing.md');
  h.show('wave');await stable(250);
  const js=mode==='A'||mode==='B';
  const path=cfg.root+'\\benchmark.vcd';
  const fileInput=js&&capture?await readFile():null;
  await measure('collect');await measurements('baseline');
  let start,complete,limit,unwatch;
  async function load(){
    window.__recordingStats=null;
    const id=src.info().id;
    mark('requestAt');start=stamp();
    if(js){
      const input=$('#trace-input');
      input.addEventListener('change',()=>{stage.selectAt=round(performance.now());stage.fileBytes=input.files[0]?.size;},{once:true,capture:true});
      await fileInput();
      await wait(()=>{
        const info=src.info();
        if(info.id!==id&&info.count)return true;
        const text=$('#trace-state').textContent;
        if(/失败|无效|不完整|无法|超出/.test(text))throw Error(text);
      },'waveform loading',145000);
      mark('readyAt');complete=stamp();
      ok(stage.fileBytes===capture.bytes,'disk size matches');
      const probe=window.__recordingStats;
      if(!probe?.paintedAt||!probe?.rowsAt)throw Error('Missing instrumentation '+JSON.stringify(probe));
      stage.parse={startMs:round(probe.start-start),parseMs:round(probe.parsed-probe.start),
        packMs:round(probe.packed-probe.parsed),handoffMs:round(probe.received-probe.packed),
        rowMs:round(probe.rowsAt-probe.createdAt),bindAndDrawMs:round(probe.paintedAt-probe.rowsAt),bufferBytes:probe.bufferBytes};
      stage.indexMs=round(probe.parsed-start);
      stage.installMs=round(probe.paintedAt-start);
    }else{
      const result=await SF.traceNative.open(path,{visible:80,backend:mode,transport:mode==='CS'?'shared':(f==='guidehwprofilebeats'||f==='guidehwprofileauto')?'auto':'binary'});
      mark('readyAt');stage.installMs=round(stamp()-start);
      complete=result;
    }
  }
  async function probe(){
    const host=$('#hdl-wave');
    const bounds=host.getBoundingClientRect(),w=Math.round(host.clientWidth*.38);
    const row=h._laneRects()[0];
    if(!row)throw Error('No rendered lanes');
    host.dispatchEvent(new PointerEvent('pointermove',{clientX:bounds.left+w,clientY:bounds.top+row.top+8,bubbles:true}));
    await next();
    const read=()=>$('.hdl-wave-readout:not([hidden]) span')?.textContent;
    if(!js)for(let i=0;i<120&&(!read()||read().endsWith('…'));i++)await next();
    const text=read();
    if(text?.endsWith('…')||text?.endsWith('不可用'))throw Error('Native cursor has not received a value');
    if(!text)throw Error('Cursor probe missing');
    stage.readout=text.slice(-60);
    stage.firstMs=round(stamp()-start);
    stage.firstAt=round(performance.now());
  }
  async function indexed(){
    if(!js){
      await SF.traceNative.waitComplete(complete);
      stage.indexMs=round(performance.timeOrigin+(complete.indexedAt??performance.now())-start);
      stage.backend=SF.traceNative.stats();
    }
    stage.indexAt=round(performance.now());limit=src.info().to;
    ok(src.info().signals.length===capture.signals,'signal directory');
    ok(limit===capture.timestamps-1,'time range');
    if(js)ok(src.info().count===capture.timestamps,'full time table');
    const names=h._signalNames();
    for(const key of names.slice(80))h.laneOpts(key).hidden=true;
    sourceRender();
    await paint();await measure('collect');await measurements('loaded');
  }
  function sourceRender(){src.render();}
  async function interactions(){
    mark('movesAt');
    window.__benchWavePaint=[];
    let last=performance.now();
    for(let j=0;j<cfg.waveFrames;j++){
      const span=Math.min(limit,512*(1<<((j>>4)%6)));
      const a=limit>span?(j*9973)%(limit-span):0;
      const t=performance.now();
      h.setWaveView(a,a+span);
      const sync=performance.now()-t;
      await next();
      const end=performance.now();
      stage.frames.push([round(t),round(sync),round(end-t),round(end-last)]);
      last=end;
    }
    if(!js)await SF.traceNative.settled();
    await paint();
    stage.render=window.__benchWavePaint.map(pair=>pair.map(round));
    window.__benchWavePaint=null;
    mark('movesEnd');await measurements('after');
    if(!js){
      stage.backendAfter=SF.traceNative.stats();
      if(stage.backendAfter.error)throw Error(stage.backendAfter.error);
      ok(stage.backendAfter.peakPending<=2,'latest view query bound');
    }
  }
  async function mixed(){
    const b=SF.bench,native=SF.traceNative,dock=SF.dock;
    await arrange([704,'editor'],[736,['hdl files',.5],['kb outline',.5]]);
    await openFiles('Board.pdf','System.md');await b.setView('split');h.show('wave');
    await wait(()=>b.kb?.perfStats().nodes>=2000,'large graph',32000);await stable(750);
    const editor=$('#source').editor,origin=editor.value;
    editor.reveal(origin.length);editor.focus();
    const control=$('#source .cm-content');
    let input=0;
    const event=()=>{input=performance.now();};
    control.addEventListener('input',event,true);
    const splits=$$('#dock-root .dv-horizontal > .dv-sash-container > .dv-sash:not(.dv-disabled)').filter(n=>n.offsetHeight>160);
    const bar=splits[0];if(!bar)throw Error('missing horizontal split');
    const rect=bar.getBoundingClientRect(),x=Math.round(rect.left+2),y=Math.round(rect.top+40);
    const drag=(type,dx)=>bar.dispatchEvent(new PointerEvent(type,{pointerId:33,pointerType:'mouse',
      isPrimary:true,bubbles:true,cancelable:true,buttons:type==='pointerup'?0:1,button:0,clientX:x+dx,clientY:y}));
    const busy=f.startsWith('guidehwprofilemix'),component=f.slice('guidehwprofilemix'.length);
    const withPdf=busy&&component!=='nopdf',withGraph=busy&&component!=='nograph',withTrace=busy&&component!=='notrace';
    const expensive=stage.animationTasks=[];
    let observer;
    if(PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')){
      observer=new PerformanceObserver(list=>{
        for(const frame of list.getEntries())expensive.push({
          at:round(frame.startTime),duration:round(frame.duration),blocking:round(frame.blockingDuration),
          render:round(frame.renderStart),layout:round(frame.styleAndLayoutStart),
          scripts:frame.scripts.map(s=>[s.sourceURL.split('/').at(-1).split('?')[0],s.sourceFunctionName,round(s.duration),round(s.forcedStyleAndLayoutDuration)])
        });
      });observer.observe({type:'long-animation-frame'});
    }
    const beats=stage.gestures=[],t0=performance.now(),initial=SF.jobs.stats();
    let indexed=false,scanned=false;
    mark('requestAt');
    const pdf=async()=>{
      const path=cfg.root+'\\Routing.pdf',handle=SF.pdfMuPdf.open({url:SF.api.convertFileSrc(path),filePath:component==='url'?undefined:path});
      const doc=await handle.promise;
      const session=SF.schematicSession.open(path,doc,{persist:false});
      try{
        await session.ready;await session.scan(false);
        stage.pdf=session.stats().done;stage.labels=session.stats().total;
        if(stage.pdf!==128||!stage.labels)throw Error('incomplete report scan');
        stage.pdfMs=round(performance.now()-t0);
      }finally{session.close();handle.destroy();}
      scanned=true;
    };
    const waitAll=busy?Promise.all([withPdf?pdf():null,withTrace?native.open(path,{transport:'auto'}).then(async s=>{
      stage.installMs=round(performance.now()-t0);
      await native.waitComplete(s);stage.indexMs=round(s.indexedAt-t0);indexed=true;
      ok(s.progress.events===capture.updates,'all events during mixed workload');
    }):null,withGraph?Promise.resolve(b.kb.refresh(true,true)):null]):Promise.resolve();
    let changes=0,moved=false;
    const resize=new ResizeObserver(()=>changes++);resize.observe($('.dock-host-editor'));
    for(let j=0;j<160;j++){
      const t=performance.now();input=0;
      if(j===6)drag('pointerdown',0);
      if(j>6&&j<73)drag('pointermove',Math.round(100*Math.sin((j-7)*Math.PI/65)));
      if(j===73){drag('pointerup',0);moved=true;}
      if(j===85)dock.revealPanel('files');
      if(j===91)dock.revealPanel('hdl');
      if(j===108)dock.revealPanel('outline');
      if(j===114)dock.revealPanel('kb');
      if(document.activeElement!==control){stage.focusChanges=(stage.focusChanges||0)+1;editor.focus();}
      await measure('insert');await next();
      const now=performance.now();
      if(!input)throw Error('input event missing in mixed workload');
      stage.interactions.push([round(t),round(now-t),round(now-input),Number(indexed&&scanned)]);
      beats.push([j,round(now-t),+indexed,+scanned]);
    }
    resize.disconnect();control.removeEventListener('input',event,true);
    ok(moved&&changes>20,'sash moved during input');
    ok(editor.value===origin+'Y'.repeat(160),'all Markdown input retained');
    await waitAll;await stable(300);
    stage.graphNodes=b.kb.perfStats().nodes;
    stage.progress=SF.jobs.stats();stage.progress.paintMs=stage.progress.totalMs-initial.totalMs;
    ok(stage.graphNodes>=2000,'graph still loaded');
    await measurements('after');
    if(withTrace)await native.close();
    observer?.disconnect();
  }
  async function beats(){
    await load();await probe();await indexed();
    const n=SF.traceNative,t=SF.tracks;
    const token=n.active(),signals=token.signals;
    const map=SF.protocolMap.guess('axis',signals).find(v=>!v.missing.length);
    ok(!!map,'AXI stream recognized');
    const spec=SF.protocolMap.template('axis',{lookup:token.byName},map);
    const count=Math.floor(capture.timestamps/2);
    // At rising edge 2k + 1 the source holds sample k. Backpressure
    // excludes multiples of five and seven, including k=0.
    const expected=count-Math.ceil(count/5)-Math.ceil(count/7)+Math.ceil(count/35);
    mark('decodeStart');
    const lane=await t.add(spec);
    mark('decodeEnd');
    if(lane.error)throw Error(lane.error);
    ok(lane.paged?.length===expected,'all qualified rising edges counted');
    const reader=lane.paged;
    const counts=await SF.traceSampling.prepare(SF.clockedTrack.config(spec)).count();
    ok(counts===BigInt(expected),'counter and directory agree');
    const locate=i=>{
      let k=35*Math.floor(i/24),j=i%24;
      while(true){if(k%5&&k%7){if(!j)return k;j--;}k++;}
    };
    for(const i of [0,1,2047,2048,Math.floor(expected/2),expected-1]){
      const hit=await reader.read(i),k=locate(i);
      ok(hit?.start===k*2+1&&hit.fields.data===k%65536&&hit.bytes[0]===k%256,'exact time and bytes '+i);
    }
    stage.decodeStats=reader.stats();
    stage.accepted=expected;
    t.openList(lane);await paint();
    const panel='#wb-view-lab-transactions',entries=panel+' .scope-record';
    await wait(()=>$(entries+':not(.is-loading)'),'paged rows in native view');
    const pos=Math.floor(expected*.71),view=JSON.stringify(h.waveView());
    await t.select(lane,pos,'preview');
    await paint();
    ok(JSON.stringify(h.waveView())===view&&t.chosen()?.i===pos,'deep preview keeps window');
    await wait(()=>$(entries+'.is-active:not(.is-loading)'),'visible highlight');
    await t.select(lane,pos,'locate');
    await n.settled();await paint();
    ok(h.waveView().a<=locate(pos)*2+1&&h.waveView().b>=locate(pos)*2+1,'deep transfer located');
    await wait(()=>$('#hdl-wave [data-track-hit]'),'protocol glyphs');
    const search=$(panel+' input[type=search]');
    if(cfg.waveInfo.id==='medium'){
      const needle='0x1f3';
      search.value=needle;search.dispatchEvent(new Event('input',{bubbles:true}));
      await sleep(260);
      await wait(()=>$(entries+':not(.is-loading)')&&!$(panel+' .wb-note')?.textContent?.includes('正在筛选'),'all blocks filtered',30000);
      let hit=await reader.read(t.chosen().i);
      $(entries+':not(.is-loading)').click();
      await sleep(200);hit=t.chosen()?.r;
      ok(('0x'+hit.fields.data.toString(16)).includes(needle),'filter hit not limited to current view');
      search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));await sleep(190);
    }
    t.remove(lane.id);await paint();ok(!t.list().length&&!reader.valid(),'closing track releases analysis reader');
    mark('fullBegin');h.setWaveView(0,limit);await n.settled();await paint();mark('fullEnd');
    const raw=await n.values(['capture.clk','capture.tdata'],111);
    ok(raw['capture.clk']==='1'&&parseInt(raw['capture.tdata'],2)===55,'zoom all preserves exact reads');
    stage.backendAfter=n.stats();
    await n.close();await paint();await measure('collect');await measurements('closed');
    ok(!n.active(),'reader released');
  }
  if(f==='guidehwprofilebeats')await beats();
  else if(f.startsWith('guidehwprofilemix')||f==='guidehwprofilecontrol')await mixed();
  else if(f==='guidehwprofilecancel'){
    const n=SF.traceNative;
    SF.scope.open(SF.samples.atlas());h.setWaveView(99,201);
    const prior=src.info(),expected=h.waveView();
    const task=await n.open(path,{visible:80});
    ok(!task.indexed&&task.progress.processed<capture.bytes,'browse before index finishes');
    const row=SF.jobs.list(true).find(t=>t.session===task.id);
    const req=performance.now();
    ok(!!row&&row.cancel(),'interrupt running index from task list');
    stage.discardMs=round(performance.now()-req);
    ok(!row.active()&&!n.active(),'no future delivery accepted');
    await row.stopped;
    stage.actualStopMs=round(performance.now()-req);
    const usage=await invoke('trace_cache',{action:'inspect'});
    ok(!usage.active&&!usage.usage.files,'cancelled file handle and partial cache released');
    await paint();
    ok(src.info().name===prior.name&&h.waveView().a===expected.a&&h.waveView().b===expected.b,'previous data and viewport restored');
    const restart=await n.open(path,{visible:80});
    await n.waitComplete(restart);
    ok(restart.progress.events===capture.updates&&restart.id!==task.id,'fresh version after cancellation');
    const original=await n.values([restart.signals[0].name],121);
    ok(Object.values(original)[0]==='1','fresh exact value');
    await n.close();
  }else if(f.startsWith('guidehwprofilelife')||['guidehwprofilecycle','guidehwprofiletrial','guidehwprofilestress'].includes(f))await lifecycle();
  else if(f==='guidehwprofile'||f==='guidehwprofileauto'){
    await load();await probe();await indexed();await interactions();
    if(js)src.live();else {
      await SF.traceNative.close();await paint();
      mark('reopenAt');const begin=stamp();
      const warm=await SF.traceNative.open(path,{visible:80,backend:mode,transport:mode==='CS'?'shared':(f==='guidehwprofilebeats'||f==='guidehwprofileauto')?'auto':'binary'});
      const values=await SF.traceNative.values([warm.signals[0].name],Math.min(120,src.info().to));
      await next();stage.warmMs=round(stamp()-begin);
      stage.warmClock=Object.values(values)[0];stage.reused=warm.progress.reused;
      await SF.traceNative.waitComplete(warm);stage.warmIndexMs=round(performance.timeOrigin+warm.indexedAt-begin);await SF.traceNative.close();
    }
    await paint();await measure('collect');await measurements('closed');
    ok(!src.info().offline,'closed recording');
  }else{
    await concurrent();
  }
  await sleep(150);
  stage.longTasks=out.longTasks.filter(([t])=>t>=(stage.requestAt??stage.baseline.at));
  async function lifecycle(){
    const peer=cfg.root.replace(/\\AtlasProject$/,'\\TestPeer');
    if(peer===cfg.root)throw Error('missing peer workspace');
    const native=SF.traceNative,a=SF.appActions,windows=SF.screens;
    // Hundreds of real child WebViews, kept off the user's desktop.
    // The dedicated guidehwscreens case separately verifies visible windows.
    const send=SF.api.invoke;
    SF.api.invoke=(name,args,...extra)=>send(name,name==='panel_window_action'&&args.action==='show'?
      {...args,action:'move'}:args,...extra);
    const stress=f==='guidehwprofilestress',trial=f==='guidehwprofiletrial';
    const inspect=f.startsWith('guidehwprofilelife'),kind=inspect?f.slice('guidehwprofilelife'.length):'';
    const blocks=inspect&&!['trace','window'].includes(kind);
    const hasPdf=['pdf','mix','dock','full'].includes(kind);
    const count=trial?4:inspect?cfg.waveFrames:100,minutes=stress?30:0;
    const checks=stage.cycles=[],deadline=performance.now()+minutes*60000;
    const openWindow=window.open;
    const created=stage.windowCreation=[];
    window.open=function(...args){
      const t=performance.now();const result=openWindow.apply(this,args);
      created.push([round(t),round(performance.now()-t)]);return result;
    };
    let i=0;
    mark('cycleStart');
    do{
      const before=performance.now(),root=i%2?peer:cfg.root;
      if(root!==a.getWorkspaceRoot()&&!await a.switchWorkspace(root))throw Error('workspace did not switch');
      if(!SF.dock.isPanelOpen('hdl'))SF.dock.openPanel('hdl');
      h.show('wave');
      const token=await native.open(root+'\\benchmark.vcd',{transport:'auto',visible:80});
      const ready=performance.now();
      await native.waitComplete(token);
      const complete=performance.now();
      if(token.progress.events!==capture.updates)throw Error('unexpected event total');
      const span=Number(token.progress.last);
      const stamp=(i*97013)%(span-4097);
      for(let k=0;k<(stress?28:4);k++){
        const start=(stamp+k*23)%(span-4097);
        h.setWaveView(start,start+4096);await next();
      }
      await native.settled();
      if(native.stats().error)throw Error(native.stats().error);
      const val=await native.values([token.signals[0].name],stamp);
      if(Object.values(val)[0]!==String(stamp%2))throw Error('wrong cursor after reuse');
      if(inspect?['window','dock','full'].includes(kind):!(i%2)||!stress){
        await windows.detach('hdl',{silent:true});await next();
        if(!windows.has('hdl')||token!==native.active())throw Error('external window lost session');
        await windows.collect('hdl');await next();
      }
      if(stress||trial||blocks){
        const source=root+'\\rtl\\capture_lane.sv';
        for(const name of ['Atlas.md',...(hasPdf||!inspect?['Board.pdf']:[]),'Registers.md','Timing.md'])await SF.bench.openFile(root+'\\'+name);
        await a.openDocAtLine(source,5,{column:0,width:0});
        const editor=a.codeState()?.editor;
        if(!editor)throw Error('editor missing during load');
        const text=editor.value;
        editor.reveal(0);editor.focus();await measure('insert');await next();
        if(editor.value!=='Y'+text||!editor.undo()||editor.value!==text)throw Error('source edit did not roundtrip');
        await a.saveCode();
        if(!await SF.workspaceIndex.search('capture_lane',{mode:'literal'}))throw Error('search failed');
        if(stress||trial||hasPdf){
          await SF.bench.openFile(root+'\\Board.pdf');
          await wait(()=>SF.bench.viewer?.getDocument()?.numPages>0,'PDF restore',12000);
          const doc=SF.bench.viewer.getDocument();
          const scan=SF.schematicSession.open(root+'\\Board.pdf',doc,{persist:false});
          try{await scan.ready;await scan.scan(false);if(scan.stats().done!==doc.numPages)throw Error('PDF incomplete');}
          finally{scan.close();}
          await SF.bench.openFile(root+'\\Atlas.md');
          if((!inspect||kind==='mix'||kind==='full')&&(!i||i%12===0)){
            SF.dock.revealPanel('kb');await paint();SF.bench.kb?.refresh?.(true,true);await paint();
            SF.dock.revealPanel('hdl');
          }
        }
      }
      const latest=native.stats(),finish=performance.now();
      await native.close();await paint();
      const usage=await invoke('trace_cache',{action:'inspect'});
      const leaks=SF.jobs.list(true).filter(j=>j.active()&&['native.trace','hdl.vcd'].includes(j.owner));
      if(usage.active||windows.has('hdl')||native.active()||leaks.length)throw Error('unreleased wave resources');
      const record={i,readyMs:round(ready-before),indexMs:round(complete-ready),end:round(performance.now()),
        closeMs:round(performance.now()-finish),queries:latest.roundtrips,stale:latest.stale,hit:latest.progress.reused,
        indexBytes:usage.usage.bytes,tabs:SF.bench.tabs.length,windows:windows.list().length};
      i++;checks.push(record);
      if(i%10===0||i===1||trial){
        if(!stress)await measure('collect');
        const heap=await measure('heap');
        record.js=heap.usedSize;record.buffers=heap.backingStorageSize;
        record.nodes=(await measure('dom')).nodes;
        // Small rolling checkpoint. Never include document text, paths or process IDs.
        await report(false);
      }
      if(stress)await sleep(400);
      if(i%10===0&&performance.now()-stage.cycleStart>2250000)throw Error('lifecycle run budget');
    }while(i<count||performance.now()<deadline);
    SF.api.invoke=send;window.open=openWindow;
    mark('cycleEnd');stage.pdfPool=SF.pdfWorkers?.stats();
    ok(i>=count&&stage.cycleEnd-stage.cycleStart>=minutes*60000,'completed cycle/time target');
    ok(!native.active()&&!(await invoke('trace_cache',{action:'inspect'})).active,'released all sessions');
    await measure('collect');await measurements('closed');
    if(inspect){
      stage.tail=[];
      for(let i=0;i<5;i++){
        await sleep(1000);await measure('collect');
        const info=await measure('heap'),stats=await measure('dom');
        stage.tail.push([round(performance.now()),info.usedSize,info.backingStorageSize,stats.nodes,stats.jsEventListeners]);
      }
    }
  }
  async function concurrent(){
    // A second tab owns actual CodeMirror input while the waveform is prepared.
    const path=cfg.root+'\\rtl\\capture_lane.sv',a=SF.appActions;
    await a.openDocAtLine(path,6,{column:27,width:0});
    const state=a.codeState();state.editor.reveal(0);state.editor.focus();await paint();
    const busy=f!=='guidehwprofileidle';
    let result,done=false;
    const pending=(busy?load():Promise.resolve()).then(x=>{result=x;done=true;});
    const control=$('#code-source .cm-content');
    let input=0;
    const listener=()=>{input=performance.now();};
    control.addEventListener('input',listener,true);
    for(let j=0;j<Math.max(60,cfg.waveFrames);j++){
      const t=performance.now();
      input=0;await measure('insert');await next();
      const now=performance.now();
      if(!input)throw Error('WebView input event missing');
      stage.interactions.push([round(t),round(now-t),round(now-input),+done]);
      if(j%12===6)await next();
    }
    control.removeEventListener('input',listener,true);
    ok(a.codeState().value.startsWith('Y'.repeat(stage.interactions.length)),'no keystrokes lost');
    ok(control.ownerDocument.activeElement===control,'focus retained during input');
    await pending;
    if(busy){await probe();await indexed();}
    await measurements('after');
  }
}
