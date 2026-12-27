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
      const result=await SF.traceNative.open(path,{visible:80,backend:mode});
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
    const text=$('.hdl-wave-readout:not([hidden]) span')?.textContent;
    if(!text)throw Error('Cursor probe missing');
    stage.readout=text.slice(-60);
    stage.firstMs=round(stamp()-start);
    stage.firstAt=round(performance.now());
  }
  async function indexed(){
    if(!js){
      await SF.traceNative.waitComplete(complete);
      stage.indexMs=round(stamp()-start);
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
    if(!js)stage.backendAfter=SF.traceNative.stats();
  }
  if(f==='guidehwprofile'){
    await load();await probe();await indexed();await interactions();
    if(js)src.live();else await SF.traceNative.close();
    await paint();await measure('collect');await measurements('closed');
    ok(!src.info().offline,'closed recording');
  }else{
    await concurrent();
  }
  await sleep(150);
  stage.longTasks=out.longTasks.filter(([t])=>t>=(stage.requestAt??stage.baseline.at));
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
