// Included by the private WebView2 benchmark runner for guidehw* only.
async function engineering({f,arrange,openFiles,shot,area,stable,change,input,pick,profile}) {
  const h=SF.hdl, dock=SF.dock;
  const ok=(value,why)=>{if(!value)throw Error(why);(profile.checks??=[]).push(why);};
  if(f.startsWith('guidehwprofile'))return waveProfile({f,arrange,openFiles,stable,profile,ok});
  function waveCommand(category,id,doc=document){
    const click=selector=>{
      const control=doc.querySelector(selector);
      if(!control||!control.offsetWidth||control.disabled)throw Error('Missing active command '+selector);
      control.click();
    };
    if(doc.querySelector('.wave-menubar [data-cat=all]')){
      click('.wave-menubar [data-cat=all]');
      click('[data-ctx-id="wave.branch.'+category+'"]');
    }else click('.wave-menubar [data-cat="'+category+'"]');
    click('.dw-menu [data-ctx-id="'+id+'"]');
  }
  function percentile(list) {
    const a=list.toSorted((a,b)=>a-b);
    return [a.length,...[.5,.95,1].map(q=>+a[Math.ceil(a.length*q)-1].toFixed(2))];
  }
  async function series(n,fn) {
    const sync=[],frame=[];
    for(let i=0;i<n;i++){
      await next();const t=performance.now();
      fn(i);sync.push(performance.now()-t);await next();frame.push(performance.now()-t);
    }
    return {sync:percentile(sync),frame:percentile(frame)};
  }
  // 256 sparse digital lanes, a dense clock, four updates per timestamp.
  function makeRecording(count) {
    const parts=['$timescale 1ns $end\n$scope module capture $end\n'];
    for(let j=0;j<256;j++)parts.push('$var wire 1 s'+j+' '+(j?'lane'+j:'adc_clk')+' $end\n');
    parts.push('$upscope $end\n$enddefinitions $end\n');
    for(let offset=0;offset<count;offset+=8192){
      const lines=[];
      for(let i=offset;i<Math.min(count,offset+8192);i++){
        const a=1+i%85,v=(i/85|0)%2;
        lines.push('#'+i+'\n'+(i%2)+'s0\n'+v+'s'+a+'\n'+(1-v)+'s'+(a+85)+'\n'+v+'s'+(a+170)+'\n');
      }
      parts.push(lines.join(''));
    }
    return new File(parts,['capture.vcd'],{type:'text/plain'});
  }
  if(f==='guidehweditor'){
    await arrange([280,'files'],[1160,'editor']);
    const path=cfg.root+'\\Makefile',sv=cfg.root+'\\rtl\\capture_lane.sv';
    const recipe='all:\r\n\t@echo INDENT_OK\r\n',a=SF.appActions,desk=SF.codeDesk;
    await SF.api.writeTextFile(path,recipe);
    await SF.api.writeTextFile(cfg.root+'\\.editorconfig','root = true\n[*]\nindent_style=space\nindent_size = 2\n[Makefile]\ntab_width=2\n');
    const go=async(p,line=0,column=0)=>{
      ok(await a.openDocAtLine(p,line,{column,width:0}),'Go to '+SF.basename(p));
      await desk.ready();await stable(130);
      return desk.current()?.editor;
    };
    const keyboard=(key,props={})=>{
      const ev=new KeyboardEvent('keydown',{key,code:key,bubbles:true,cancelable:true,...props});
      $('#code-source .cm-content').dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    let ed=await go(path,1);
    ok(ed&&desk.current().language==='makefile'&&ed.tabSize===2,'Makefile and .editorconfig '+ed?.tabSize);
    ok($('#code-source .cm-highlightTab')&&$('#code-source .cm-highlightSpace'),'space and tab marks visible');
    const original=ed.value;
    pick('#code-indent');const dlg=$('.lab-modal[open]');
    const display=dlg.querySelector('[aria-label="Tab 显示宽度"]');
    display.value='4';dlg.querySelector('.wb-accent').click();await stable(90);
    ok(ed.tabSize===4&&ed.value===original&&ed.value.includes('\t@echo'),'width only leaves literal tab unchanged');
    ok(keyboard('Tab')&&ed.value.includes('\t\t@echo'),'Tab inserts real tab');
    ok(ed.undo()&&ed.value===original,'Tab edit undone in one step');
    await a.saveCode();ok(await SF.api.readDoc(path)===recipe,'CRLF recipe roundtrip');
    ed=await go(sv,4);
    ok(ed.tabSize===2&&desk.style().unit==='  ','source .editorconfig');
    const code=ed.value;
    ok(keyboard('Tab')&&ed.value.length===code.length+2,'two spaces');
    ok(ed.undo()&&ed.value===code,'source undo');
    ed.reveal(ed.value.indexOf('enable'),ed.value.indexOf('enable')+6);
    ok(ed.action('selectNextOccurrence')&&ed.ranges.length===2,'multi selection Ctrl+D');
    ok(ed.action('addCursorBelow')&&ed.ranges.length>=3,'add cursors');
    ed.atLine(16);
    ok(ed.action('toggleFold'),'fold clocked block');
    await stable(150);ok($('#code-source .cm-foldPlaceholder'),'painted fold');
    ed.action('toggleFold');
    ed.reveal(0);ed.snippet('logic ${name};');
    ok(ed.value.startsWith('logic name;')&&ed.selection.to-ed.selection.from===4,'snippet and placeholder');
    ed.undo();
    ed=await go(path);
    ok(ed.tabSize===4&&ed.value===original,'file setting restored after tab switch');
    ed=await go(sv,6,27);pick('#code-indent');await stable(150);
    await shot('code-settings');
    return;
  }
  if(f==='guidehwrename'){
    await arrange([270,'files'],[1170,'editor']);
    const nav=SF.codeNavigation,a=SF.appActions;
    const path=name=>cfg.root+'\\rtl\\'+name+'.sv',read=name=>SF.api.readDoc(path(name));
    const top=await read('atlas_top'),csr=await read('atlas_csr'),lane=await read('capture_lane');
    await a.openDocAtLine(path('atlas_top'),22,{column:5,width:0});
    await a.openDocAtLine(path('capture_lane'),6,{column:27,width:0});
    await stable(120);
    const symbols=await nav.summary(),finger=symbols.find(m=>m.name==='capture_lane');
    ok(symbols.length===3&&finger?.symbols?.some(s=>s.name==='sample'&&s.packed==='[WIDTH-1:0]'),'Atlas workspace and packed dimensions');
    const at=SF.codeDesk.current(),pos=nav.position(at);
    ok(pos.line===6&&pos.column===27,'source caret on enable '+pos.line+' '+pos.column);
    const key=new KeyboardEvent('keydown',{key:'F2',bubbles:true,cancelable:true});
    $('#code-source .cm-content').dispatchEvent(key);
    ok(key.defaultPrevented,'F2 consumed by code editor');
    const root='#wb-view-lab-symbols';
    await wait(()=>$(root+' .wb-object')?.textContent==='capture_lane.enable','F2 references');
    await stable(200);
    const name=$(root+' [aria-label="新名称"]');ok(document.activeElement===name,'F2 focus '+document.activeElement?.tagName+' '+document.activeElement?.className+' visible '+name.offsetWidth);
    name.value='capture_en';name.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    await wait(()=>!$(root+' .wb-accent').disabled,'preview edits');await stable();
    ok($$(root+' .lab-hit').length===4&&$$(root+' .lab-hit ins').length===4,'four displayed edits');
    ok((await read('atlas_top'))===top&&await read('capture_lane')===lane,'preview does not write');
    await shot('atlas-rename');
    const files=await nav.apply();
    ok(files.length===2&&await read('capture_lane')===lane.replaceAll('enable','capture_en'),'updated port and its references');
    ok((await read('atlas_top'))===top.replace('.enable(enable)','.capture_en(enable)')&&await read('atlas_csr')===csr,'only u_lane formal name');
    ok(a.codeState().value.includes('capture_en')&&!a.codeState().dirty,'current editor refreshed');
    await a.openDocAtLine(path('atlas_top'),22,{column:5,width:0});
    ok(a.codeState().value.includes('.capture_en(enable)'),'inactive clean tab refreshed');
    const r=await nav.find();ok(r.refs.length===4&&r.target.module==='capture_lane','lookup from named connection');
    await nav.undo();
    ok(await read('atlas_top')===top&&await read('capture_lane')===lane&&await read('atlas_csr')===csr,'cross-file undo');
    await a.openDocAtLine(path('capture_lane'),6,{column:27,width:0});
    await nav.find();await nav.preview('capture_en');await nav.apply();
    ok((await read('capture_lane')).includes('capture_en'),'re-applied for lint');
    return;
  }
  if(f==='guidehwtools'){
    await arrange([1070,'editor'],[370,'files']);
    const lib=SF.languageTools,nav=SF.codeNavigation,a=SF.appActions;
    const paths=JSON.parse(await SF.api.readDoc(cfg.root+'\\tools.json'));
    const path=cfg.root+'\\sample.py';
    const code='# 采样通道\ndef capture(count):\n    lane_value = count + 1\n    result = lane_value * 3\n    return result\n\nprint(capture(7))\n';
    await SF.api.writeTextFile(path,code);
    await a.openDocAtLine(path,2,{column:6,width:0});
    await stable(160);
    const wb=SF.workbench;
    wb.open('lab-services',{referencePanel:'editor',direction:'right'});await stable(160);
    const t=performance.now();
    const s=await lib.connect({program:paths.jedi,language:'python'});
    profile.lspOpenMs=Math.round(performance.now()-t);
    ok(lib.linked('python')&&s.doc.text===code,'Jedi initialization');
    const found=await nav.find(true);
    ok(found?.refs?.length===2&&found.languageTarget,'semantic references from Jedi');
    const preview=await nav.preview('sample_code');
    ok(preview.changes.length===1&&preview.changes[0].content===code.replaceAll('lane_value','sample_code'),'LSP rename workspace edits');
    await nav.apply();ok(await SF.api.readDoc(path)===code.replaceAll('lane_value','sample_code'),'apply LSP edit');
    await nav.undo();
    ok(await SF.api.readDoc(path)===code,'restore source before DAP');
    await a.openDocAtLine(path,3,{column:15,width:0});
    const suggestions=await lib.suggest(a.codeState(),a.codeState().offset);
    ok(suggestions.some(x=>x.label==='lane_value'),'completion includes local name');
    await lib.disconnect('python');ok(!lib.linked('python'),'language server closed');
    dock.closePanel('lab-symbols');
    await a.openDocAtLine(path,3,{column:4,width:0});
    const bp=await lib.toggleBreakpoint();ok(bp.join(',')==='4','record breakpoint');
    const start=performance.now();
    const d=await lib.start({program:paths.debugpy,adapterId:'debugpy',mode:'launch',config:{
      type:'debugpy',request:'launch',name:'Atlas',program:path,cwd:cfg.root,console:'internalConsole',python:paths.python,
      justMyCode:true,redirectOutput:true}});
    await wait(()=>d.status==='paused'&&d.variables.some(v=>v.name==='lane_value'),'debugpy stopped and locals',25000);
    profile.launchToBreakpointMs=Math.round(performance.now()-start);
    ok(d.frames[0].name==='capture'&&d.frame.line===4,'debugpy breakpoint frame');
    ok(d.variables.find(v=>v.name==='lane_value')?.value==='8','local value equals eight');
    ok(d.points.get(path)?.[0]?.verified,'real verified breakpoint');
    await stable(160);
    ok($('#code-source .code-bp.paused'),'paused line marker');
    await shot('python-debug');
    await lib.move('next');await wait(()=>d.status==='paused'&&d.frame?.line===5&&d.variables.some(v=>v.name==='result'),'debugpy next',14000);
    ok(d.variables.find(x=>x.name==='result')?.value==='24','next step updates result');
    await lib.move('continue');await wait(()=>d.status==='ended','debugpy exit',15000);
    ok(d.output.includes('24')&&d.exitCode===0,'debugpy output and exit status');
    await lib.stop();ok(!lib.state(),'session cleanup');
    const attachPath=cfg.root+'\\attach-test.py';
    const [host,port]=JSON.parse(await SF.api.readDoc(cfg.root+'\\attach-target.json'));
    ok(host==='127.0.0.1'&&port>0,'loopback fixture is ready');
    await a.openDocAtLine(attachPath,11,{column:0,width:0});
    await lib.toggleBreakpoint();
    const attached=await lib.start({localPort:port,adapterId:'debugpy',mode:'attach',
      config:{type:'debugpy',name:'Atlas local only',request:'attach',connect:{host,port},justMyCode:true}});
    await wait(()=>attached.status==='paused'&&attached.frame?.line===12&&attached.variables.some(v=>v.name==='sample'),'debugpy attach',16000);
    ok(attached.variables.find(x=>x.name==='sample')?.value==='21','attached to a paused local target');
    await lib.stop();
    const answer=cfg.root+'\\attach-answer.txt';
    let result='';
    for(let j=0;j<140&&result!=='42';j++){
      await new Promise(resolve=>setTimeout(resolve,50));
      result=await SF.api.readOptionalText(answer);
    }
    ok(result==='42','attached program survived disconnect and finished');
    return;
  }
  if(f==='guidehwdecode'){
    const wave=SF.scope,tracks=SF.tracks,api=SF.protocol;
    await arrange([390,'editor'],[1050,'hdl']);
    await openFiles('Registers.md');h.show('wave');await stable(140);
    const setup='.protocol-modal[open]',recordPanel='#wb-view-lab-transactions';
    const timeline=()=>JSON.stringify(h.waveView());
    const stats=()=>tracks.list().filter(l=>!l.busy&&!l.error);
    const actions=async (q,count)=>{
      const b=$(q+' .wb-accent');ok(!b.disabled,'confirmation enabled');
      b.click();await wait(()=>{
        if(tracks.list().some(t=>t.error))throw Error('Track '+tracks.list().map(x=>x.error).join(','));
        if($(q+' .wb-note[role=alert]')?.textContent)throw Error('Mapping '+$(q+' .wb-note[role=alert]').textContent);
        return stats().length===count&&stats().every(t=>t.rows.length);
      },'completed decoding',4500).catch(err=>{throw Error(err.message+' · '+$('#scope-status').textContent+' · '+JSON.stringify(tracks.list().map(t=>[t.error,t.spec,t.rows.length])));});
      await stable(130);
    };
    waveCommand('file','wave.example');await wait(()=>$('.lab-modal[open]'),'example dialog');
    pick('.lab-modal[open] .wb-accent');await wait(()=>$(setup),'CSR mapping');
    ok(!tracks.list().length,'guesses require confirmation');
    ok($(setup+' [data-role="addr"]').value==='atlas_top.csr_addr','CSR address mapping shown');
    await actions(setup,1);
    ok(stats()[0].rows[0].fields.source===2&&stats()[0].rows[0].fields.enable===1,'120 ns decomposed CSR fields');
    ok($$('#hdl-wave [data-track-hit]').length===3,'waveform event chips');
    waveCommand('analysis','wave.transactions');await wait(()=>$(recordPanel+' .scope-record'),'transaction list');await stable(180);
    const view=timeline();pick(recordPanel+' .scope-record');
    await stable(100);
    ok(timeline()===view&&$(recordPanel+' .scope-detail').textContent.includes('source')&&$('#hdl-wave .scope-match'),'preview preserves zoom and highlights');
    await shot('protocol-tracks');
    $(recordPanel+' .scope-record').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}));
    await stable(100);
    ok(view!==timeline()&&h.waveView().a<=120&&h.waveView().b>=120,'double-click zooms to transaction');
    h.resetWaveView();await stable(100);
    $('#hdl-wave [data-track-hit="1"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));await stable(100);
    ok(tracks.chosen()?.i===1&&$(recordPanel+' .scope-record.is-active').textContent.includes('IRQ_MASK'),'track selects list record');
    waveCommand('view','protocol.visible');await stable(90);
    ok(!$('#hdl-wave [data-track-hit]')&&tracks.list()[0].rows.length===3,'global display off keeps results');
    waveCommand('view','protocol.visible');await stable(90);
    ok($$('#hdl-wave [data-track-hit]').length===3,'global display restored');
    $('#hdl-wave [data-scope-command="hide"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));await stable(90);
    ok(!$('#hdl-wave [data-track-hit]'),'hide single track');
    tracks.hide(stats()[0].id,false);
    waveCommand('analysis','wave.decode');await wait(()=>$(setup),'axis dialog');
    const control=(q,v)=>{const c=$(setup+' [aria-label="'+q+'"]');c.value=v;c.dispatchEvent(new Event('change',{bubbles:true}));};
    control('协议','axis');
    const multi=$(setup+' [aria-label="同时添加完整实例"]');
    ok(!multi.disabled,'two AXI streams suggested');
    multi.checked=true;$(setup+' [aria-label="按工程保存"]').checked=true;
    await shot('protocol-mapping');
    await actions(setup,3);
    const saved=api.templates().filter(s=>s.protocol==='axis');
    ok(saved.length===2&&new Set(saved.map(s=>s.mapping.tdata)).size===2,'distinct instance templates saved');
    const trace=SF.samples.atlas();wave.open(trace);await wait(()=>stats().length===2&&stats().every(s=>s.rows.length),'reopen mappings');await stable(200);
    ok(stats().every(t=>t.spec.mapping.tdata===t.spec.instance+'.tdata'),'bindings restored per instance');
    const first=stats()[0].id;tracks.remove(first);await stable(100);
    ok(tracks.list().length===1&&api.templates().length===2,'close frees results without deleting template');
    wave.open(SF.samples.uart());tracks.configure(null,'uart');await wait(()=>$(setup),'UART mapping');
    await actions(setup,1);
    const decoded=stats()[0].rows;
    ok(decoded.length===2&&decoded[0].fields.sample===-128&&decoded[0].start===50&&decoded[1].errors.length===1,'UART to custom field layer and checksum');
    pick(recordPanel+' [aria-label="仅异常"]');await stable(120);
    ok($$(recordPanel+' .scope-record').length===1&&$(recordPanel+' .scope-record').dataset.state==='error','filter bad records');
    pick(recordPanel+' .scope-record');await stable(120);
    await shot('protocol-error');
    return;
  }
  if(f==='guidehwrestore'){
    const wave=SF.scope,tracks=SF.tracks,api=SF.protocol;
    await stable(260);
    ok(dock.isPanelOpen('hdl')&&dock.isPanelOpen('lab-transactions'),'wave and transaction docks restored from layout');
    h.show('wave');await stable(150);
    ok(api.templates().length===2,'templates survive full process restart');
    wave.open(SF.samples.atlas());
    await wait(()=>tracks.list().length===2&&tracks.list().every(t=>!t.busy&&t.rows.length),'restore after restart');
    ok(tracks.list()[0].rows[0].fields.data===1&&tracks.list()[1].rows[0].fields.data===257,'instances restored without cross-binding');
    tracks.visible(false);await stable(180);ok(!$('#hdl-wave [data-track-hit]'),'toggle off after restart');
    return;
  }
  if(f==='guidehwmonitor'){
    const x=SF.screens,a=SF.appActions,wb=SF.workbench;
    await arrange([340,'files'],[680,'editor'],[420,'calc hdl']);
    await openFiles('Timing.md');await stable(250);
    const before=await x.desktop();profile.screenCount=before.screens.length;
    ok(before.screens.length>0&&before.main.width>0,'main window and monitor bounds');
    const calc=$('#calc-modal'),code=$('#code-source');
    const t=performance.now();
    ok(await x.detach('calc',{silent:true}),'native calculator opened');
    profile.windowOpen=Math.round(performance.now()-t);
    await stable(240);
    const child=x.document('calc'),cs=await x.desktop(),label=x.label('calc');
    ok(cs.children[label]?.visible&&cs.children[label]?.width>0,'native window visible with physical dimensions');
    ok(calc.ownerDocument===child&&child.getElementById('calc-modal')===calc&&calc.isConnected,'calculator adopted intact');
    ok(calc.offsetWidth>100&&calc.offsetHeight>100,'detached content laid out '+calc.offsetWidth+' '+calc.offsetHeight);
    child.querySelector('[data-calc-mode="float"]').click();await stable(100);
    ok(child.querySelector('[data-calc-mode="float"]').getAttribute('aria-selected')==='true','detached calculator changes mode');
    ok(await x.detach('files',{silent:true}),'second independent window');
    const data=await x.desktop();ok(Object.keys(data.children).length===2,'two native windows exist');
    const staged=dock.captureWorkspaceLayout();
    ok(dock.applyPreset('writing'),'preset switch while detached');await stable(160);
    ok(!dock.externalSlot('calc')&&!dock.externalSlot('files')&&calc.ownerDocument===child,'no duplicate host after preset');
    ok(dock.restoreWorkspaceLayout(staged),'restore layout around native windows');await stable(160);
    child.querySelector('.dw-out-home').click();
    await wait(()=>!x.has('calc')&&calc.isConnected&&calc.ownerDocument===document,'re-docked calculator');await stable(200);
    ok(dock.isPanelOpen('calc')&&$('[data-calc-mode="float"]').getAttribute('aria-selected')==='true','calculator mode retained after return');
    const files=x.document('files').getElementById('files-panel');
    await SF.api.invoke('panel_window_action',{label:x.label('files'),action:'close'});
    await wait(()=>!x.has('files')&&files.ownerDocument===document,'native close requests docking');await stable(220);
    ok(document.getElementById('files-panel')===files&&dock.isPanelOpen('files')&&code.isConnected,'same file tree restored on native close');
    ok(Object.keys((await x.desktop()).children).length===0,'no detached native windows left');
    return;
  }
  if(f==='guidehwscreens'){
    const x=SF.screens,wave=SF.scope,a=SF.appActions,wb=SF.workbench;
    await arrange([880,'editor'],[560,'hdl']);h.show('wave');await openFiles('Timing.md');
    await a.openDocAtLine(cfg.root+'\\rtl\\capture_lane.sv',6,{column:27,width:0});
    await stable(300);
    const state=a.codeState();if(!state)throw Error('No source editor');const ed=state.editor,original=ed.value;
    const target=$('#code-source .cm-content');
    const key=(node,k,opts={})=>node.dispatchEvent(new KeyboardEvent('keydown',{key:k,code:k,bubbles:true,cancelable:true,...opts}));
    key(target,'Tab');
    const text=ed.value;ok(text!==original,'source edit recorded');
    await x.detach('editor',{silent:true});await stable(200);
    let child=x.document('editor');
    ok(target.ownerDocument===child&&target.offsetWidth>20&&ed.value===text,'editor detached with same source buffer');
    ok(ed.undo()&&ed.value===original,'existing history undo in detached editor');
    ed.reveal(0);key(target,'Tab');ok(ed.value.startsWith('  //'),'keyboard still edits in detached editor');
    ed.undo();await a.saveCode();
    child.getElementById('code-indent').click();
    await stable(100);
    ok(child.querySelector('dialog.lab-modal[open]')&&!$('dialog.lab-modal[open]'),'settings dialog belongs to editor window');
    child.querySelector('dialog').close();
    x.collect('editor');await stable(180);
    ok(a.codeState().editor===ed&&ed.value===original&&target.isConnected,'re-docking returns original editor and text');
    wave.open(SF.samples.atlas());await stable(100);
    const tr=SF.tracks;
    const trace=wave.snapshot();
    const spec=SF.protocolMap.template('csr',trace,SF.protocolMap.guess('csr',trace.signals)[0],{atlas:true,registers:SF.samples.registers});
    await tr.add(spec);await stable(100);
    const old=h.waveView();await x.detach('hdl',{silent:true});await stable(330);
    child=x.document('hdl');
    ok(child.querySelectorAll('.scope-event').length===3&&wave.info().count===121,'waveform and records preserved');
    const plot=child.querySelector('#hdl-wave');
    ok(plot.offsetHeight>100&&plot.querySelector('svg').offsetWidth!==0,'waveform dimensions '+plot.clientWidth+'×'+plot.clientHeight);
    waveCommand('view','protocol.visible',child);await stable(100);
    ok(!child.querySelector('.scope-event'),'child can hide protocol tracks');
    waveCommand('view','protocol.visible',child);await stable(100);
    child.querySelector('.scope-event').dispatchEvent(new MouseEvent('click',{bubbles:true}));
    ok(tr.chosen().i===0&&h.waveView().a===old.a&&h.waveView().b===old.b,'child preview leaves range');
    await shot('detached-wave',{panel:'hdl',width:1440});
    waveCommand('analysis','wave.decode',child);await stable(100);
    ok(child.querySelector('.protocol-modal[open]'),'mapping opens in detached wave window');
    child.querySelector('.protocol-modal[open]').close();
    const line=plot.querySelector('.hdl-wave-label'),b=line.getBoundingClientRect();
    line.dispatchEvent(new MouseEvent('contextmenu',{clientX:b.left+13,clientY:b.top+4,bubbles:true,cancelable:true}));
    await stable(120);
    ok(child.querySelector('.wave-context')?.offsetWidth>50,'child right-click opens on correct screen');
    h.closeWaveMenu();
    key(child.body,'o',{ctrlKey:true,altKey:true});await stable(200);
    ok(!x.has('hdl')&&h.waveView().b===old.b&&$('#hdl-wave .scope-event'),'shortcut returns live waveform');
    const term=SF.terminal;
    dock.openPanel('terminal');
    const tty=await term.openLocal('cmd');
    function output(value){
      const buf=tty.term.buffer.active;
      for(let i=buf.length-1;i>=Math.max(0,buf.length-tty.term.rows-30);i--)if(buf.getLine(i)?.translateToString(true).trim()===value)return true;
    }
    try{
      await x.detach('terminal',{silent:true});await stable(240);
      tty.term.input('echo SCREEN_ONE\r');
      await wait(()=>output('SCREEN_ONE'),'child PTY output',8000);
      const pid=tty.pid;
      x.collect('terminal');await stable(250);
      tty.term.input('echo SCREEN_BACK\r');
      await wait(()=>output('SCREEN_BACK'),'returned PTY output',5000);
      ok(term.activeTerm()===tty&&tty.pid===pid&&output('SCREEN_ONE'),'same local PTY process and scrollback');
    }finally{await term.closeAll();}
    await x.detach('calc',{silent:true});await stable(360);
    dock.revealPanel('editor');await stable(140);
    ok(Math.abs($('#workspace').closest('.dock-host').getBoundingClientRect().width-880)<132,'return placement recovers editor column');
    await x.manage();await stable(150);
    ok($('.dw-displays')&&$('.dw-screen-line'),'monitor manager');
    await shot('screen-picker');
    $('.dw-displays').closest('dialog').close();
    return;
  }
  if(f==='guidehwscreensrestore'){
    const x=SF.screens;
    const settings=SF.lab.read('screens.'+SF.lab.project(),{});
    profile.saved={flag:settings.calc?.detached,keys:Object.keys(settings)};
    await wait(()=>x.has('calc'),'recover detached calculator after restart',7000).catch(err=>{throw Error(err.message+' '+JSON.stringify(profile.saved)+' '+($('#toast')?.textContent||'').slice(0,140));});
    await stable(250);
    ok(x.document('calc')?.getElementById('calc-modal')?.offsetWidth>240,'restored native calculator and geometry');
    const state=await x.desktop(),s=SF.screenLayout.monitors(state);
    ok(SF.screenLayout.reachable(state.children[x.label('calc')],s),'restored title is reachable');
    x.collectAll();await stable(220);ok(!Object.keys((await x.desktop()).children).length,'collect all windows');
    return;
  }
  if(f==='guidehwpluginwindow'){
    const x=SF.screens,ex=SF.extensions,id='volatile-panel',panel='ext-'+id;
    await arrange([730,'editor'],[710,'files']);await openFiles('Atlas.md');
    const pkg={format:'digwriter.panel/1',manifest:{id,title:'计数器',version:'1.0.0',permissions:[],commands:[{id:'inc',title:'递增'}]},
     html:'<p id="count">0</p>',css:'',main:"let value=0;DW.onCommand('inc',()=>{DW.text('count',++value);return value})"};
    await ex.install(pkg,[]);ex.open(id);await stable(360);
    const frame=$('#wb-view-'+panel+' iframe'),win=frame.contentWindow;
    ok(await ex.run(id,'inc')===1,'fresh volatile counter');
    await x.detach(panel,{silent:true});
    const d=x.document(panel);
    await wait(()=>d.querySelector('.wb-sandbox[data-ready="1"]'),'render port ready',5500);
    ok(win===frame.contentWindow&&frame.isConnected&&frame.closest('#dock-hold'),'worker and private channel stay connected');
    ok(await ex.run(id,'inc')===2,'detached command continues volatile counter');
    x.collect(panel);await stable(150);
    ok(win===frame.contentWindow&&frame.closest('#wb-view-'+panel),'returned original sandbox');
    ok(await ex.run(id,'inc')===3,'volatile state retained without storage permission');
    await ex.remove(id);ok(!x.has(panel)&&!frame.isConnected,'complete removal');
    return;
  }
  if(f==='guidehwframes'){
    const x=SF.screens;
    await arrange([315,'files'],[1125,'editor']);
    await openFiles('BlockDiagram.drawio');
    await wait(()=>SF.drawio.ready(),'first drawing',35000);
    const drawing=cfg.root+'\\BlockDiagram.drawio',raw=await SF.api.readTextFile(drawing);
    const graph=()=>SF.surfaces.id('drawio-frame').contentWindow.__sfUi?.editor?.graph;
    ok(!!graph().model.getCell('ctrl'),'drawing contains CTRL');
    await x.detach('editor',{silent:true});
    await wait(()=>SF.drawio.ready()&&graph()?.model?.getCell('ctrl'),'drawing in child window',40000);
    ok(!!graph().model.getCell('lane')&&await SF.api.readTextFile(drawing)===raw,'undisturbed diagram after move');
    graph().model.setValue(graph().model.getCell('lane'),'Detached test lane');
    await stable(150);await x.collect('editor');
    await wait(()=>!x.has('editor')&&SF.drawio.ready()&&graph()?.model?.getCell('lane'),'restored drawing',35000);
    ok(graph().model.getCell('lane').value==='Detached test lane'&&(await SF.api.readTextFile(drawing)).includes('Detached test lane'),'edited diagram checked and restored without loss');
    await openFiles('Divider.cir');await wait(()=>SF.circuitLab.ready(),'CircuitJS ready',35000);
    const file=cfg.root+'\\Divider.cir',baseline=await SF.api.readTextFile(file);
    const total=()=>SF.circuitLab.analysis().elements.length;
    const n=total();
    await x.detach('editor',{silent:true});await wait(()=>SF.circuitLab.ready(),'detached circuit',35000);
    ok(n>0&&n===total(),'detached circuit retains all parts');
    await x.collect('editor');await wait(()=>!x.has('editor')&&SF.circuitLab.ready(),'returned circuit',35000);
    ok(n===total()&&baseline===await SF.api.readTextFile(file),'circuit returned with byte-identical netlist');
    return;
  }
  if(f==='guidehwtasks'){
    await arrange([640,'editor'],[800,'hdl']);
    await openFiles('rtl\\capture_lane.sv');h.show('wave');await stable(220);
    const owner=SF.codeDesk.current(),input=$('#code-source .cm-content'),jobs=SF.jobs;
    owner.editor.reveal(6,13);owner.editor.focus();await stable(100);
    const rect=el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height].join(',');};
    const sizes=()=>[rect($('#workspace')),rect($('#hdl-wave')),rect($('#dock-root'))].join('|');
    const initial=sizes(),selection=JSON.stringify(owner.editor.selection),first=jobs.stats();
    ok($('#dock-root').getBoundingClientRect().bottom<=$('#studio-foot').getBoundingClientRect().top+1,'footer does not overlap dock');
    const event=new CompositionEvent('compositionstart',{bubbles:true,data:'采'});
    input.dispatchEvent(event);
    const short=jobs.start({title:'短任务',owner:'brief'});short.done();
    ok(!jobs.list().some(x=>x.id===short.id),'short task does not show');
    let cancelled=false,retried=false;
    const sample=jobs.start({title:'基准波形',file:'capture.vcd',processed:0,total:20,unit:'块',cancel:()=>{cancelled=true;}});
    const query=jobs.start({title:'后台检查',file:'Atlas.md',retry:()=>{retried=true;}});
    let min=Infinity;
    for(let i=1;i<=20;i++){
      sample.update({processed:i});
      if(i===12)sample.update({stage:'可浏览，后台索引中',ready:true});
      await next();
      if(sizes()!==initial)throw Error('dock moved during task');
      if(document.activeElement!==input||selection!==JSON.stringify(owner.editor.selection))throw Error('editor input or selection changed');
      min=Math.min(min,$('#task-area').offsetWidth);
    }
    ok(!document.querySelector('.job-popover:popover-open')&&min>0,'composition, focus, position and selection retained through progress');
    input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:''}));
    const screen=$('#task-area .job-main');
    ok(/另有 [1-9]\d* 项/.test(screen.textContent),'two simultaneous tasks');
    screen.click();await wait(()=>$('.job-popover:popover-open .job-card'),'task popover');
    const unknown=$$('.job-card').find(c=>c.querySelector('strong')?.textContent==='后台检查')?.querySelector('.job-meter');
    ok(unknown?.classList.contains('unknown')&&!unknown.hasAttribute('aria-valuenow')&&!unknown.hidden,'unmeasured stage has no percent '+(unknown?.outerHTML||'missing'));
    const abort=$('.job-actions [aria-label="取消 capture.vcd"]');abort.click();await next();
    ok(cancelled&&!sample.update({stage:'stale'})&&sample.signal.aborted,'cancel rejects late progress');
    query.fail(Error('可重试的离线数据错误'));await next();
    const card=$('.job-card[data-state="failed"]');
    ok(card?.textContent.includes('离线数据错误'),'error retained locally');
    Array.from(card.querySelectorAll('button')).find(n=>n.textContent==='重试').click();
    ok(retried,'safe retry callback');
    $('.job-popover:popover-open').hidePopover();await stable(110);
    ok(!jobs.list().some(t=>[sample.id,query.id,short.id].includes(t.id))&&sizes()===initial,'no stale progress when done');
    await wait(()=>!jobs.list(true).some(t=>t.active()&&t.owner==='hdl.structure'),'background hierarchy completed',17000);
    const tok=SF.samples.vcd(SF.samples.atlas());
    h.importVcd(new File([tok],'atlas.vcd'));await wait(()=>SF.scope.info().name==='atlas.vcd','small waveform');
    const good=SF.scope.info().id;
    h.importVcd(new File(['error only'],'broken.vcd'));
    await wait(()=>jobs.list().some(t=>t.file==='broken.vcd'&&t.state==='failed'),'broken file reports error');
    ok(SF.scope.info().id===good,'failed load preserves previous recording');
    const slow=makeRecording(180000);h.importVcd(slow);
    const task=jobs.list(true).find(j=>j.owner==='hdl.vcd'&&j.active());
    ok(task.cancel(),'wave cancellation accepted');
    h.importVcd(new File([tok],'capture.vcd'));await wait(()=>SF.scope.info().name==='capture.vcd','replacement wave');await stable(260);
    ok(SF.scope.info().count===121&&!jobs.list(true).some(t=>t.active()&&t.owner==='hdl.vcd'),'late cancelled result cannot replace new wave');
    const end=jobs.stats();profile.status={updates:end.count-first.count,totalMs:+(end.totalMs-first.totalMs).toFixed(2),maxMs:+end.maxMs.toFixed(2)};
    return;
  }
  if(f==='guidehwtrace'){
    const n=SF.traceNative,wave=SF.scope,x=SF.screens;
    await arrange([420,'files'],[1020,'hdl']);
    h.show('wave');await stable(140);
    const files=['capture.vcd','capture.fst'];
    let vcd=null;
    for(const file of files){
      const path=cfg.root+'\\'+file;
      const current=await n.open(path,{policy:{disk:false}});await n.waitComplete(current);
      await n.settled();await stable(120);
      ok(current.signals.length===102&&wave.info().to===405,'Atlas directory and range '+file);
      const values=await n.values(['tb_capture.dut.csr_addr','tb_capture.dut.csr_wdata'],120);
      ok(parseInt(values['tb_capture.dut.csr_wdata'],2)===5&&parseInt(values['tb_capture.dut.csr_addr'],2)===0,'CSR 120 '+file);
      const names=['tb_capture.dut.csr_wr','tb_capture.dut.adc_clk'];
      const raw=await n.range(names,110,150);
      const out=raw.signals.map(sig=>Array.from(sig.net.at,(t,i)=>[t,SF.traceData.raw(sig,i)]));
      ok(out.every(c=>c.length>1)&&out[1][0][0]<110,'predecessor and changes '+file);
      if(vcd)ok(JSON.stringify(vcd)===JSON.stringify(out),'FST matches VCD intervals');else vcd=out;
      for(let i=0;i<42;i++)h.setWaveView(i*3,i*3+10);
      await n.settled();
      ok(n.stats().peakPending<=2&&!n.stats().error&&h.waveView().a===123,'only last view committed '+file);
    }
    const state=n.active();
    const name='tb_capture.dut.csr_wdata',cursor=await n.indexOf(120);
    ok(await n.timeOf(cursor)===120n,'resolve sample index and exact timestamp');
    const word=number=>number.toString(2).padStart(32,'0'),at=async t=>(await n.values([name],t))[name];
    await n.write(name,cursor,cursor,[word(7)]);
    ok(await at(120)===word(7)&&await at(125)===word(5),'one recorded sample override');
    await n.timeline('undo');ok(await at(120)===word(5),'undo reads original');
    await n.timeline('redo');ok(await at(120)===word(7),'redo consistent');
    const mapping=SF.protocolMap.guess('csr',state.signals).find(g=>g.instance==='tb_capture.dut');
    const spec=SF.protocolMap.template('csr',{lookup:state.byName},mapping,{registers:SF.samples.registers});
    const lane=await SF.tracks.add(spec);
    ok(!lane.error&&lane.rows.length===3&&lane.rows[0].fields.data===7,'protocol consumes edited event across full source '+lane.error);
    await n.timeline('undo');
    await wait(()=>lane.rows[0]?.fields.data===5,'CSR replay after undo');
    await x.detach('hdl',{silent:true});await stable(180);
    ok(n.active()===state&&x.document('hdl').querySelector('.hdl-wave-svg'),'popout shares original file session');
    x.collect('hdl');await stable(150);
    await n.close();
    const edge=await n.open(cfg.root+'\\trace-edge.vcd',{policy:{disk:false}});
    await n.waitComplete(edge);
    const times=[9007199254740991n,9007199254740992n,9007199254740993n,9007199254740994n];
    const levels=[];
    for(const t of times)levels.push((await n.values(['dut.clk'],t))['dut.clk']);
    ok(levels.join('')==='0101','distinct adjacent u64 timestamps');
    await n.absoluteWindow(String(times[0]),String(times.at(-1)));await stable(90);
    ok(wave.info().base===times[0]&&h.waveView().a===0,'exact time origin in detached-capable SVG');
    const raw=await n.range(['dut.clk'],times[0],times.at(-1));
    ok(Array.from(raw.signals[0].net.at).slice(-4).join(',')==='0,1,2,3','subtract BigInt origin before drawing');
    await n.close();ok(!n.active()&&!wave.info().offline,'revert to simulation');
    const cache=await SF.api.invoke('trace_cache',{action:'inspect'});
    ok(cache.active===0&&cache.usage.files===0,'no active files, memory-only mode writes no index');
    return;
  }
  if(f==='guidehwlink'){
    const a=SF.appActions,w=SF.scope,t=SF.tracks,wb=SF.workbench;
    await arrange([460,'editor'],[570,'hdl'],[410,'registers']);
    await a.openDocAtLine(cfg.root+'\\rtl\\capture_lane.sv',6,{column:27,width:0});await stable(250);
    w.open(SF.samples.atlas());h.show('wave');
    const trace=w.snapshot();
    const spec=SF.protocolMap.template('csr',trace,SF.protocolMap.guess('csr',trace.signals)[0],
      {atlas:true,registers:SF.samples.registers,addressBase:'0x40000000'});
    const lane=await t.add(spec);await stable(180);
    ok(lane.rows.length===3&&lane.rows[0].fields.data===5,'three CSR transmissions');
    const caret=()=>[a.codeState()?.path,SF.codeDesk.current()?.offset].join(':');
    const map=()=>$('.space-selected strong')?.textContent;
    const initial=caret(),view=JSON.stringify(h.waveView());
    t.select(lane,0);await stable(150);
    ok(caret()===initial&&JSON.stringify(h.waveView())===view,'preview preserves source and timeline');
    wb.lock('editor',true);t.select(lane,0,'locate');
    await wait(()=>map()==='CAP_CTRL','register at base',6000).catch(e=>{throw Error(e.message+' '+$('.space-status')?.textContent+' '+map()+' '+JSON.stringify(lane.rows[0]));});
    await stable(130);
    ok(caret()===initial&&h.waveView().a<=120&&h.waveView().b>=120,'locating respects source lock');
    ok($('.space-observed').getBoundingClientRect().height>10&&$('.space-observed').textContent.includes('source=2')&&$('.space-details').textContent.includes('enable1')&&$('.space-details').textContent.includes('source2'),'bits in address space');
    await shot('atlas-link');
    wb.lock('editor',false);wb.lock('registers',true);t.select(lane,1,'locate');
    await wait(()=>a.codeState()?.path?.endsWith('atlas_csr.sv'),'RTL follows transfer',6000);
    await stable(200);
    const state=SF.codeDesk.current();
    ok(map()==='CAP_CTRL'&&state.value.slice(state.offset-15,state.offset+13).includes('IRQ_MASK'),'register lock and RTL changed');
    wb.lock('registers',false);
    pick('.space-transactions');await wait(()=>$$('.lab-modal[open] .scope-option').length===2,'two matching transfers',4000);
    const choices=$$('.lab-modal[open] .scope-option');
    ok(choices.every(e=>e.textContent.includes('CAP_CTRL')),'address results exclude unrelated write');
    choices[1].click();await stable(280);
    ok(t.chosen()?.i===2&&h.waveView().a<=220&&h.waveView().b>=220,'reverse locate second transfer');
    await SF.debugLink.locateRtl('atlas_top.u_lane.enable');await stable(220);
    ok(a.codeState()?.path.endsWith('capture_lane.sv'),'RTL instance symbol resolution');
    await a.openDocAtLine(cfg.root+'\\rtl\\capture_lane.sv',6,{column:27,width:0});await stable(100);
    await SF.debugLink.fromCode();await stable(130);
    ok(w.info().signals.some(s=>s.name==='atlas_top.enable')&&w.names().includes('atlas_top.enable'),'RTL to waveform');
    return;
  }
  if(f==='guidehwtracemeasure'){
    await arrange([1440,'hdl']);
    const m=SF.measures,w=SF.scope,n=SF.traceNative,td=SF.traceData;
    const list=()=>m.book().spans().map(p=>String(p.delta)).join(',');
    const open=()=>{m.show();return wait(()=>$('#wb-view-lab-measure .probe-grid'),'measurement pane');};
    w.open(SF.samples.atlas());await stable(150);await open();
    m.create(100);m.create(120);m.create(150);await stable(160);
    ok(list()==='20,30'&&$$('#hdl-wave [data-cursor]').length===3,'three draggable cursors');
    m.mode('reference','A');ok(list()==='20,50','relative deltas');
    m.pair('A','C');m.pair('B','C');ok(list()==='50,30','two manual pairs');
    m.move('B',200);m.mode('adjacent');
    m.clock('A','B',{signal:'atlas_top.gated_clk',edge:'rising',hz:1e8});
    m.clock('A','B',{signal:'atlas_top.adc_clk',edge:'falling',hz:1e8});
    await m.interval('A','B');m.spectrum('A','B');
    await wait(()=>$$('.probe-readout strong').map(n=>n.textContent).join(',')==='6,10,10,10','gated and nominal');
    ok(m.book().edit.to===200n,'locked copy');
    await stable(160);await shot('measurement');
    const spec=SF.protocolMap.template('csr',w.snapshot(),SF.protocolMap.guess('csr',w.info().signals)[0],{registers:SF.samples.registers});
    const lane=await SF.tracks.add(spec);
    const a=$('[data-lab="a"]'),b=$('[data-lab="b"]'),range=a.value+'..'+b.value;
    ok(a.readOnly&&b.readOnly,'write span protected');
    await SF.tracks.select(lane,0,'locate');
    m.move('B',300);await m.ready();
    ok(m.book().frequency().to===300n&&m.book().edit.to===200n&&a.value+'..'+b.value===range,'editor stays locked after zoom and B moves');
    const snapshot=w.snapshot(),samples=SF.samples.atlas(),sig='atlas_top.csr_wdata';
    w.source.selectSignal(sig);await stable(140);$('[data-lab="values"]').value='7';pick('[data-lab="edit"]');
    await stable(100);const changed=w.snapshot([sig]);
    ok(td.integer(changed.read(sig,120))===7n&&td.integer(changed.read(sig,220))===3n,'locked writes never target later samples');
    pick('[data-lab="undo"]');await stable(120);
    ok(td.integer(w.snapshot([sig]).read(sig,120))===5n,'undo restores prior data');
    const token=await n.open(cfg.root+'\\capture.fst',{policy:{disk:false}});await n.waitComplete(token);
    ok(!m.book().points.size,'no cursor migration between recordings');
    m.create(100);m.create(200);m.clock('A','B',{signal:'tb_capture.adc_clk',edge:'rising',hz:1e8});
    await m.interval('A','B');
    await wait(()=>$('.probe-readout strong')?.textContent==='10','native clock counting');
    ok(await n.timeOf(+a.value)===100n&&await n.timeOf(+b.value)===200n,'native exact editing indices');
    await n.close();
    return;
  }
  if(f==='guidehwtracefft'){
    await arrange([1440,'hdl']);h.show('wave');await stable(120);
    const fft=SF.spectrum,w=SF.scope,m=SF.measures,host='#wb-view-lab-spectrum';
    const waitLine=async previous=>{
      await wait(()=>{
        if($(host+' .wb-note[data-error=true]'))throw Error($(host+' .wb-note[data-error=true]').textContent);
        return fft.current()?.id!==previous&&fft.current()?.info;
      },'spectrum changed',10000);
      await stable(170);return fft.current();
    };
    const tone=await fft.example(true);await stable(270);
    profile.spectrum=[];
    const add=(s)=>profile.spectrum.push({title:s.title,info:s.info,timing:s.timing});
    add(tone);
    const freq=125e6*117/2048,peak=s=>s.info.first+s.info.peak*s.info.step;
    ok(tone.info.count===2048&&tone.info.complex&&peak(tone)===freq,'desktop IQ qualified samples and positive peak');
    const zero=await SF.spectralEngine.point(tone,freq);
    ok(Math.abs(zero.amplitude-15200)<1,'IQ coherent gain');
    await fft.mark(freq);await fft.mark(freq*2);await stable(110);
    ok(fft.markers().length===2&&$$(host+' .freq-pins button').length===2,'independent spectral cursors');
    const canvas=$(host+' .freq-canvas'),bounds=canvas.getBoundingClientRect();
    ok(bounds.width>250&&bounds.height>90&&canvas.width>bounds.width,'DPI canvas rendered');
    const initial=fft.range();
    canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,clientX:bounds.left+bounds.width*.5,deltaY:-150,cancelable:true}));await stable(130);
    ok(fft.range()[1]-fft.range()[0]<initial[1]-initial[0],'spectrum wheel zoom');
    fft.full();
    const overlay=await fft.run({...tone.config,channels:tone.config.channels.slice(0,1),settings:{...tone.config.settings,window:'blackmanHarris'}},{overlay:true});
    add(overlay);
    ok(fft.lines().length===2&&overlay.info.cached&&peak(overlay)===freq,'overlay and reusable plan');
    await stable(210);await shot('spectral-analysis');
    let csv='';
    for await(const part of SF.spectralEngine.exportCsv(overlay))csv+=part;
    const rows=csv.trim().split(/\r?\n/);
    ok(rows.length===1026&&Number(rows[118].split(',')[1])===freq,'CSV has all exact frequency bins');
    fft.setup(null,tone.config);
    await wait(()=>$('.freq-settings[open]'),'setup');
    ok($('.freq-settings [aria-label="条件"]').value.includes('adc.tready'),'condition binding visible');
    await shot('spectral-setup');$('.freq-settings').close();
    m.create(0);m.create(10000);m.spectrum('A','B');
    const moved=await waitLine(overlay.id);
    ok(moved.info.count>250&&moved.info.count<2048,'select a cursor pair for a new spectrum');
    await m.interval('A','B');
    m.move('B',15000);
    const grown=await waitLine(moved.id);
    ok(grown.info.count>moved.info.count&&m.book().edit.to===10000n,'FFT follows independent of locked edit');
    const token=await SF.traceNative.open(cfg.root+'\\capture.fst',{policy:{disk:false}});await SF.traceNative.waitComplete(token);
    const p='tb_capture.u_tlp.',signals=w.info().signals;
    const disk=await fft.run({channels:[SF.sampleData.channel(signals,p+'data')],from:'0',to:'405',
      settings:{length:16,window:'hann',rate:125e6,removeDc:true,harmonics:5},
      sampling:{clock:p+'clk',edge:'rising',tests:[[p+'valid',true],[p+'ready',true]]}});
    add(disk);ok(disk.source==='file'&&disk.info.count===16&&disk.info.step===125e6/16&&disk.timing.inputBytes===0,'Rust samples FST source without copying waveform');
    const actual=await SF.spectralEngine.query(disk.id,0,disk.bins);
    const ref=SF.waveSignal.fft(Float64Array.from([64,0,0,1,18,52,86,15,64,0,0,8,222,173,190,239]),125e6);
    ok([...actual].slice(1).every((x,i)=>Math.abs(x-ref.bins[i+1])<.00001),'bin amplitudes match legacy independent check');
    fft.clear();await stable(80);
    let denied=false;try{await SF.spectralEngine.query(disk.id,0,1);}catch{denied=true;}
    ok(denied&&!fft.lines().length,'closed FFT data is inaccessible');
    await SF.traceNative.close();
    return;
  }
  if(f==='guidehwtracelogic'){
    await arrange([1440,'hdl']);h.show('wave');
    const w=SF.scope,expr=SF.waveFormula,n=SF.traceNative;
    w.open(SF.samples.atlas());w.setTime(100);await stable(160);
    const dlg=expr.configure('atlas_top.iq',true);
    const set=(key,v)=>{const c=dlg.dialog.querySelector('[aria-label="'+key+'"]');c.value=v;c.dispatchEvent(new Event('input',{bubbles:true}));};
    set('虚拟信号名','sample_i1');set('表达式','"atlas_top.iq"[1][0]');
    dlg.dialog.querySelector('[aria-label="保存到工程模板"]').checked=true;
    await wait(()=>dlg.dialog.querySelector('.logic-preview code').textContent.includes('48'),'precise expression preview',3500);
    ok(dlg.dialog.querySelector('[aria-label="输入维度"]').value==='[3:0][1:0][15:0]','detected IQ dimensions');
    await stable(140);await shot('signal-expression');
    dlg.confirm.click();
    await wait(()=>{const e=dlg.dialog.querySelector('.wb-note[role=alert]');if(!e.hidden)throw Error(e.textContent);return !dlg.dialog.open;},'worker calculation',6000);
    ok(expr.templates().some(t=>t.name==='sample_i1'),'workspace recipe stored');
    const value=(name,t)=>SF.traceData.integer(w.snapshot([name]).read(name,t));
    ok(value('sample_i1',100)===48n&&value('sample_i1',200)===768n,'I1 is bits 47 to 32');
    const sig=await w.source.derive('accum','sample_i1 + sample_i1',{policy:'grow'});
    ok(sig.bits===17&&value('accum',100)===96n,'chain retains width');
    w.source.history('undo');ok(!h._signalNames().includes('accum'),'formula undo');
    w.source.history('redo');ok(value('accum',100)===96n,'formula redo');
    for(const name of ['capture.vcd','capture.fst']){
      const token=await n.open(cfg.root+'\\'+name,{policy:{disk:false}});await n.waitComplete(token);
      const q='tb_capture.u_tlp.',raw='tb_capture.dut.csr_wdata';
      await w.source.derive('rotate','{'+q+'data[3:0],'+q+'data[7:4]}');
      await w.source.derive('second',"rotate + 8'd1",{policy:'grow'});
      await w.source.derive('mirror',raw+"[7:0] ^ 8'hff");
      await n.settled();await paint();
      const exact=async(k,t)=>SF.traceData.integer((await n.values([k],t))[k]);
      ok(await exact('rotate',10)===4n&&await exact('second',10)===5n,'native two-stage expression '+name);
      const t=await n.indexOf(120);
      ok(await exact('mirror',120)===250n,'original overlay operand '+name);
      await n.write(raw,t,t,['111']);
      ok(await exact('mirror',120)===248n,'expression reads current edit revision '+name);
      await n.timeline('undo');ok(await exact('mirror',120)===250n,'undo reaches dependent trace '+name);
      const spectrum=await SF.spectrum.run({channels:[SF.sampleData.channel(w.info().signals,'rotate')],from:'0',to:'405',
        settings:{length:16,window:'hann',rate:125e6,removeDc:true,harmonics:5},
        sampling:{clock:q+'clk',edge:'rising',tests:[[q+'valid',true],[q+'ready',true]]}});
      ok(spectrum.info.count===16&&spectrum.timing.inputBytes===0,'native FFT on virtual signal '+name);
    }
    await n.close();
    return;
  }
  if(f==='guidehwtracememory'){
    await arrange([1440,'hdl']);h.show('wave');
    const wave=SF.scope,m=SF.measures,ram=SF.memory,n=SF.traceNative,root='#wb-view-lab-memory',td=SF.traceData;
    const show=()=>$('#wb-view-lab-memory .mem-cell');
    wave.open(SF.samples.atlas());m.create(130);m.create(230);ram.show();
    await wait(()=>ram.current()?.source==='capture'&&show(),'direct memory array');
    await ram.times('B','A');await stable(160);
    const captured=ram.read();
    ok(captured[0].changed&&td.integer(captured[0].value)===3n&&td.integer(captured[0].previous)===5n,'RAM diff at two cursor moments');
    ok(captured.some(v=>v.previous==='zzzzzzzz'),'Z preserved');
    ok($(root+' .mem-cell.is-changed')?.dataset.address==='0','change visible');
    await ram.locate(captured[0]);ok(wave.cursor()===220,'captured value changes jump to 220');
    const map=base=>({name:'Atlas · 写端口',clock:base+'adc_clk',address:base+'csr_addr',data:base+'csr_wdata',
      enable:base+'csr_wr',resetN:base+'rst_n',base:0,edge:'rising'});
    await ram.port(map('atlas_top.'));await ram.times('B','A');
    ok(ram.read()[0].origin==='write'&&ram.read()[0].event===220n&&ram.read()[64].event===160n,'port reconstruction in worker');
    ok(ram.read()[1].value===null&&ram.read()[1].origin==='missing','address holes never become zero');
    const sample=Array.from({length:512},(_,i)=>((i*57+i%11)&255).toString(16).padStart(2,'0')).join(' ');
    const file=new File([sample],'capture.hex');
    const image=await ram.imported(file,{width:8,base:'0x8000000000000000'});
    await ram.go(0x80000000000000ffn);
    ok(ram.read()[255].origin==='import'&&td.integer(ram.read()[255].value)===BigInt((255*57+255%11)&255),'exact high word address');
    const tap=$$(root+' .mem-filter button').find(b=>b.textContent==='热力图');tap.click();await stable(120);
    ok($(root+' .mem-cell')?.style.getPropertyValue('--heat'),'matrix hue');
    await shot('memory-map');
  const address=await ram.search('0x00');ok(address!=null&&address>=image.first,'search across high addresses');
    for(const kind of ['csv','bin','mif','coe','hex']){
      const blobs=[];for await(const piece of ram.chunks(image,kind,image.first,image.last,'little',0n))blobs.push(piece);
      const data=new Blob(blobs);const raw=kind==='bin'?await data.arrayBuffer():await data.text();
      const copy=SF.memoryData.parse(kind,raw,{width:8,base:0n});
      ok(copy.at((kind==='bin'||kind==='coe'?0n:image.first)+37n,0n).value===ram.read()[37].value,'roundtrip '+kind);
    }
    for(const path of ['capture.vcd','capture.fst']){
      const token=await n.open(cfg.root+'\\'+path,{policy:{disk:false}});await n.waitComplete(token);
      m.create(130);m.create(230);
      const v=await ram.port(map('tb_capture.dut.'));await ram.times('B','A');
      const rows=ram.read();
      ok(v.info.writes===3&&rows[0].changed&&td.integer(rows[0].previous)===5n,'native checkpoint '+path);
      ok(td.integer(rows[64].value)===1n&&rows[64].previous==null,'partial capture '+path);
      ok(await ram.search('0x01')===64n,'sparse native memory search '+path);
      await ram.locate(rows[64]);await n.settled();ok(wave.cursor()===160,'last recorded write '+path);
      const time=await n.indexOf(120);
      await n.write('tb_capture.dut.csr_wdata',time,time,['111']);
      await wait(()=>ram.read()[0]?.previous&&td.integer(ram.read()[0].previous)===7n,'memory reindexed after edit');
      await n.timeline('undo');await wait(()=>ram.read()[0]?.previous&&td.integer(ram.read()[0].previous)===5n,'memory restores after undo');
    }
    await n.close();ok(!ram.current(),'closing trace releases memory');
    return;
  }
  if(f==='guidehwtracefsm'){
    const fsm=SF.fsm,n=SF.traceNative,w=SF.scope,wb=SF.workbench;
    await arrange([1440,'hdl']);h.show('wave');
    const current=await n.open(cfg.root+'\\monitor.vcd',{policy:{disk:false}});
    await n.waitComplete(current);fsm.show();await stable(150);
    await fsm.discover();
    await wait(()=>$('.fsm-choice'),'instance picker');
    ok($$('.fsm-choice input:checked').length===3&&$$('.fsm-choice').length===3,'unambiguous instance matches');
    $('.lab-modal[open] [aria-label^="停留提示"]').value='90';
    $('.lab-modal[open] .wb-accent').click();
    await wait(()=>fsm.list().length===3,'all state models',7000).catch(e=>{throw Error(e.message+' '+$('#wb-view-lab-fsm>.wb-note').textContent);});
    w.setTime(220);
    await wait(()=>fsm.list().find(x=>x.pin==='tb_monitor.u_lane_a.state')?.current?.name==='COMMIT','cursor state at 220');
    const [arb,a,b]=fsm.list();
    ok(a.current.name==='COMMIT'&&b.current.name==='IDLE'&&arb.current.name==='HOLD','same instant in three independent machines');
    ok(a.summary.expected===4&&a.summary.covered===3&&a.summary.states[1].dwell===100n&&b.summary.covered===2,'distinct static and observed counts');
    const button=$$('.fsm-tab').find(node=>node.textContent.includes('u_lane_a'));
    button.click();await n.settled();await stable(210);
    ok($('.fsm-state.is-current').textContent.includes('COMMIT')&&$('.fsm-edge.is-current')?.dataset.edge==='1/2','node and transition highlight');
    ok($('#hdl-wave').textContent.includes('ACQUIRE'),'waveform bus labels');
    await shot('fsm');
    wb.lock('lab-fsm',true);w.setTime(55);await stable(100);
    ok(a.current.name==='COMMIT','FSM lock independent of waveform');
    wb.lock('lab-fsm',false);
    await wait(()=>a.current?.name==='IDLE','resume following');
    $('.fsm-edge[data-edge="1/2"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    await wait(()=>SF.appActions.codeState()?.path.endsWith('monitor.sv'),'RTL edge');
    const position=()=>{const c=SF.codeDesk.current();return c&&[c.offset,c.end,c.value.slice(c.offset,c.end),SF.codeNavigation.position(c).line];};
    profile.firstSelection=position();
    await wait(()=>position()?.[2]==='COMMIT'&&position()?.[3]===16,'exact transition assignment',2500).catch(e=>{throw Error(e.message+' '+JSON.stringify([profile.firstSelection,position()]));});
    await stable(160);
    ok(position()?.[2]==='COMMIT'&&position()?.[3]===16,'selected RHS of exact guarded transition');
    const anomaly=await a.anomaly(1);ok(anomaly.at===210n&&anomaly.run.name==='ACQUIRE','long dwell exact threshold');
    await fsm.example();
    await wait(()=>fsm.selected()?.current?.name==='COMMIT','new simulated trace');
    ok(fsm.list().length===1&&fsm.selected().summary.alerts===4,'new source releases old indices');
    const test=fsm.selected();const errors=await Promise.all([0,1,2,3].map(i=>test.anomaly(i)));
    ok(errors.some(x=>x.run.code==='xx')&&errors.some(x=>x.run.code==='11'),'illegal and X encoding distinct');
    fsm.clear();ok(!fsm.list().length,'all state workers released');
    return;
  }
  if(f==='guidehwmodel'){
    const sim=SF.simSession,w=SF.scope;
    await arrange([1440,'hdl']);h.show('wave');await stable(100);
    const dir=await sim.demo();
    ok(dir.endsWith('DigWriter-Sim'),'example created in active workspace');
    let blocked=false;try{await SF.api.invoke('hdl_simulation_example',{workspace:cfg.root});}catch{blocked=true;}
    ok(blocked,'existing example contents protected');
    const log=new window.__TAURI__.core.Channel();
    let text='';log.onmessage=s=>text=(text+s).slice(-7000);
    const before=performance.now();
    const code=await SF.api.invoke('hdl_run',{directory:dir,file:'Makefile',target:'dw-model',id:crypto.randomUUID(),log});
    if(code!==0)throw Error('simulation build '+code+' '+text.split(/\r?\n/).filter(x=>/error|failed/i.test(x)).slice(-3).join(' ').slice(-340));
    const ready=performance.now();
    const s=await sim.start({method:'verilator',program:dir+'\\obj_dw\\Vdw.exe',label:'Verilator · debug_dut'});
    profile.timing={build:Math.round(ready-before),start:Math.round(performance.now()-ready)};
    ok(sim.active()===s&&w.info().stream===s.ctx.id,'recognized session');
    const id=key=>s.ctx.names.get(key).id;
    const pin=['TOP.clk','TOP.rst_n','TOP.enable','TOP.data_out','TOP.stimulus','TOP.samples','TOP.readback','debug_dut.held','debug_dut.state'];
    const word=(key)=>s.tape.columns.get(id(key)).word;
    await sim.watch(s,pin.map(id));
    ok(s.tape.columns.get(id('debug_dut.clk')).signal.unsubscribed&&s.tape.columns.get(id('debug_dut.clk')).word==='x','sampling gap on unsubscribe');
    await sim.send(s,'clock',{pin:id('TOP.clk'),halfPeriod:5});
    await sim.act('step');ok(s.status.time==='5'&&word('TOP.clk')==='1','single step raises clock');
    await sim.act('step');
    await sim.ctl('write','TOP.rst_n','1');await sim.ctl('write','TOP.enable','1');await sim.ctl('write','TOP.stimulus','0x34');
    const def=(await SF.codeNavigation.machines()).find(r=>r.module==='debug_dut');
    ok(def?.states.length===3,'state analysis of compiled model');
    const machine=await SF.fsm.define('debug_dut.state',def);
    await sim.breakOn('debug_dut.state','1');
    await sim.act('resume',100);
    await wait(()=>s.status.time==='15'&&!s.status.running,'conditional breakpoint',4500);
    ok(s.status.reason.kind==='condition'&&word('TOP.data_out')==='01101110','HDL control stopped on CAPTURE');
    await wait(()=>machine.current?.name==='CAPTURE','FSM synchronized',5000);
    await sim.ctl('force','debug_dut.held','0x42');
    ok(word('TOP.data_out')==='01000010','VPI force affects user-visible signal');
    await sim.act('resume',20);await wait(()=>s.status.time==='20'&&!s.status.running,'until 20');
    await sim.ctl('release','debug_dut.held');
    ok(word('TOP.data_out')==='01101110','release restores combinational result');
    await sim.ctl('write','TOP.index','4');
    const memory=await sim.addWord('debug_dut.ram',4,'0xCC');
    ok(word(memory.name)==='11001100'&&word('TOP.readback')==='11001100','online memory write and readback');
    await sim.ctl('write','TOP.write_strobe','1');await sim.act('step');
    ok(word('TOP.readback')==='01101110','next RTL write overrides memory deposit');
    await sim.breakOn('debug_dut.state',null);
    await sim.act('resume');await wait(()=>s.status.running,'live running');
    await sim.watch(s,[...s.status.watched,id('TOP.write_strobe')]);
    await sim.act('pause');
    await wait(()=>!s.status.running&&s.tape.columns.has(id('TOP.write_strobe')),'watch added during runtime');
    sim.show();h.setWaveView(0,35);await stable(180);
    ok(h.waveView().a===0&&h.waveView().b===35,'paused session leaves manual view alone');
    await shot('interactive-sim');
    let raw='';for await(const data of SF.simData.vcd(s.tape))raw+=data;
    const p=SF.vcd.parser();p.feed(raw);const verify=SF.traceData.index(p.finish());
    ok(verify.read('TOP.data_out',15)==='01000010'&&verify.read('TOP.data_out',20)==='01101110','VCD replay matches controlled output');
    await sim.disconnect(s,true);await stable(100);
    ok(!sim.sessions().length&&!sim.active(),'simulator and connection released');
    return;
  }
  if(f==='guidehwattach'){
    const sim=SF.simSession;
    await arrange([1440,'hdl']);h.show('wave');await stable(160);
    const options={method:'attach',port:cfg.simEndpoint.port,key:cfg.simEndpoint.key,label:'Verilator · Attach'};
    let blocked=false;
    try{await sim.start({...options,key:'invalid_test_only'});}catch{blocked=true;}
    ok(blocked&&!sim.sessions().length,'incorrect key rejected, no stale client');
    const before=performance.now(),s=await sim.start(options);profile.readyMs=+(performance.now()-before).toFixed(1);
    const pin=key=>s.ctx.names.get(key).id;
    const clk=pin('TOP.clk'),counter=pin('TOP.samples');
    await sim.watch(s,[clk,counter,pin('debug_dut.held')]);await sim.send(s,'clock',{pin:clk,halfPeriod:5});
    await sim.ctl('write','TOP.enable','1');await sim.ctl('write','TOP.rst_n','1');
    await sim.act('resume',65);
    await wait(()=>!s.status.running&&s.status.time==='65','external target reached');
    await sim.ctl('force','debug_dut.held','42');
    const cursor=s.tape.after,stamp=s.ctx.id,observed=s.tape.record.times.slice();
    ok(s.status.forced.includes(pin('debug_dut.held')),'held state observed');
    await sim.disconnect(s);
    ok(!s.client&&sim.active()===s&&!sim.capability('resume'),'offline view retained after detach');
    await stable(150);
    const resume=performance.now();const same=await sim.reconnect(s);profile.returnMs=+(performance.now()-resume).toFixed(1);
    ok(same.ctx.id===stamp&&same.status.time==='65'&&same.tape.after===cursor&&JSON.stringify(observed)===JSON.stringify(same.tape.record.times),'same task reattached without duplicating samples');
    ok(s.status.forced.includes(pin('debug_dut.held')),'force state survived reconnect');
    await sim.ctl('release','debug_dut.held');
    await sim.act('step');ok(s.status.time==='70'&&s.tape.after>cursor,'new events continue from preserved cursor');
    await sim.disconnect(s);
    // Instrument only the local forwarding boundary. The session transport,
    // control key, VPI model and event history are still real processes.
    const a=SF.api,r=SF.remote;
    const original=[a.remoteForwardAdd,a.remoteForwardRemove,r.listSessions,r.sessionInfo];
    let host={mode:'agent',label:'lab@fixture',connected:true,sessionId:'fixture-1',port:22,fingerprint:'fixture-A'};
    let created=0,removed=0;
    try{
      r.listSessions=()=>[host];r.sessionInfo=()=>host;
      a.remoteForwardAdd=async(id,local,address,remote)=>{
        if(id!==host.sessionId||local!==0||address!=='127.0.0.1'||remote!==options.port)throw Error('Unexpected route');
        return {ruleId:String(++created),localPort:options.port};
      };
      a.remoteForwardRemove=async(id,rule)=>{if(id!==host.sessionId||rule!==String(created))throw Error('Unexpected lease');removed++;};
      s.options.remote={sessionId:host.sessionId};
      await sim.reconnect(s);await sim.disconnect(s);
      ok(created===1&&removed===1,'temporary route released');
      host={...host,sessionId:'fixture-2',fingerprint:'fixture-X'};
      let mismatch=false;try{await sim.reconnect(s);}catch(e){mismatch=String(e).includes('身份');}
      ok(mismatch&&created===1,'host change rejected before forwarding');
      host.fingerprint='fixture-A';
      await sim.reconnect(s);
      ok(created===2&&s.ctx.id===stamp&&s.status.time==='70','verified replacement route retains same model');
      await sim.disconnect(s,true);
      ok(removed===2,'route removed after task ended');
    }finally{[a.remoteForwardAdd,a.remoteForwardRemove,r.listSessions,r.sessionInfo]=original;}
    ok(sim.sessions().length===0&&SF.scope.info().origin==='simulation','explicit shutdown ends temporary model');
    return;
  }
  if(f==='guidehwembedded'){
    await arrange([1440,'hdl']);h.reset();
    h.addSource('counter.sv',[
      'module counter(input clk, input rst_n, input [7:0] stimulus,output [7:0] echo,output reg [7:0] count);',
      'assign echo=stimulus;',
      'always @(posedge clk) begin if(!rst_n) count<=0;else count<=count+1;end',
      'endmodule'
    ].join('\n'));
    $('#hdl-top').value='counter';
    ok(await h.synthNow(true,false),'start Yosys');
    await wait(()=>['ok','error'].includes(h._state().status),'HDL synthesis',45000);
    if(h._state().status==='error')throw Error(h._state().text);
    await wait(()=>h._state().hasCircuit&&!h._state().rendering,'DigitalJS',30000);
    h.show('wave');h.clearWave();await stable(100);
    const w=SF.scope,sim=SF.simSession;sim.show();
    const value=name=>parseInt(w.source.latest(name),2);
    sim.ctl('write','stimulus','0x33');ok(value('echo')===51,'input drives mirror');
    sim.ctl('force','stimulus','0x5a');ok(value('echo')===90&&w.source.forced().includes('stimulus'),'forced input');
    let denied=false;try{sim.ctl('write','stimulus','0x01');}catch{denied=true;}ok(denied&&value('echo')===90,'direct writes cannot disturb force');
    sim.ctl('release','stimulus');ok(value('echo')===51,'release restores previous stimulus');
    sim.breakOn('count','3');sim.act('resume');
    await wait(()=>!w.info().running,'condition paused',11000);
    ok(value('count')===3,'breakpoint on internal simulation output');
    const prior=w.info().to;sim.act('step');ok(w.info().to===prior+1,'DigitalJS single step');
    sim.breakOn('count',null);const target=prior+8;
    sim.act('resume',target);
    await wait(()=>!w.info().running,'timed stop',12000);
    ok(w.info().to===target,'exact target in builtin ticks');
    w.open(SF.samples.atlas());ok(!sim.capability('force')&&!sim.capability('step'),'offline wave cannot control circuit');
    sim.presentLocal();ok(w.info().to===target,'back to preserved live circuit');
    return;
  }
  if(f==='guidehwgroups'){
    const w=SF.scope,c=SF.collections,td=SF.traceData;
    await arrange([1440,'hdl']);w.open(SF.samples.atlas());await stable(130);
    const pins=['atlas_top.adc_clk','atlas_top.adc_valid','atlas_top.adc_data'];
    const view=w.snapshot();
    const spec=SF.protocolMap.template('csr',view,SF.protocolMap.guess('csr',view.signals)[0],{registers:SF.samples.registers});
    const lane=await SF.tracks.add(spec);
    w.selectMany(pins);
    const group=c.create('ADC samples');
    const remaining=w.info().signals.filter(s=>!pins.includes(s.name)).map(s=>s.name);
    const other=c.create('Control',remaining);
    await stable(100);
    ok($$('.wave-section').length===2&&$$('.scope-event').length===3,'two user groups below event track');
    ok(Number.isFinite(parseFloat($('#hdl-wave svg').getAttribute('height'))),'finite grouped viewport height');
    await shot('groups');
    ok(h.laneModel().slice(0,3).map(s=>s.name).join(',')===pins.join(','),'grouped non-contiguous pins');
    const typed=()=>w.snapshot(pins).read(pins[2],120);
    const raw=typed();
    c.toggle(group);c.toggle(other);await stable(150);
    ok(h.laneModel().length===0&&$$('.wave-section').length===2&&$$('.scope-event').length===3,'all collapsed headers still visible');
    $('.wave-section').dispatchEvent(new MouseEvent('click',{bubbles:true}));
    await stable(100);
    ok(h.laneModel().length===3,'click expands group');
    const input=$('#hdl-wave-filter');input.value='csr';input.dispatchEvent(new Event('input',{bubbles:true}));await stable(150);
    ok(h.laneModel().some(s=>s.name.endsWith('csr_wr'))&&other.closed,'filter temporarily expands collapsed members');
    input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));
    w.source.showLanes(['atlas_top.csr_wr']);await stable(110);
    ok(!other.closed&&typed()===raw,'show signal expands its section without shifting values');
    c.select(group);ok(w.names().length===3,'multi select whole group');
    w.open(SF.samples.atlas());await stable(140);
    ok(c.get().length===2,'per-file groups restored');
    w.open(SF.samples.uart());await stable(130);
    ok(!c.get().length,'new source does not inherit old group');
    return;
  }
  if(f==='guidehwtraceagent'){
    const n=SF.traceNative,remote=SF.traceRemote,w=SF.scope,base=cfg.root+'\\';
    await arrange([1440,'hdl']);h.show('wave');await stable(110);
    const conn={mode:'agent',name:'Atlas Lab',user:'synthetic',host:'loopback',port:22,sessionId:'bench-wave',fingerprint:'local-agent-test'};
    const next={...conn,sessionId:'bench-wave-next'};
    const source=await remote.open(conn,base+'shared.vcd',{policy:{disk:true},visible:12});
    await n.waitComplete(source);
    ok(source.progress.ticks===1976581,'remote directory and full timeline');
    h.setWaveView(110001,110641);await n.settled();await paint();
    const check=async t=>(await n.values(['capture.clk'],t))['capture.clk'];
    ok(await check(110501)==='1'&&await check(110502)==='0','selected window precise readings');
    const metrics=profile.remote=await remote.stats();
    ok(metrics.received>0&&metrics.received<1024*1024,'small slices only');
    await SF.api.writeTextFile(base+'offline.marker','disconnect');
    remote.offline(conn.sessionId);
    ok(await check(110501)==='1','cached precise sample available offline');
    let missing=false;
    try{await check(1500777);}catch(e){missing=/缓存|离线/.test(String(e));}
    ok(missing,'offline data gaps are explicit');
    await remote.reconnect(next);
    ok(await check(1500777)==='1','reconnected to same version');
    const second=await remote.open(next,base+'capture.fst',{policy:{disk:false}});
    await n.waitComplete(second);
    const pin='tb_capture.dut.csr_wdata',word=async()=>parseInt((await n.values([pin],120))[pin],2);
    ok(await word()===5,'FST source');
    await w.source.derive('computed',pin+'[7:0] ^ 0xFF');
    const point=await n.indexOf(120);await n.write(pin,point,point,['111']);
    ok(await word()===7&&parseInt((await n.values(['computed'],120)).computed,2)===248,'remote edit overlay reaches derived signal');
    await n.timeline('undo');ok(await word()===5,'remote undo');
    const mapping=SF.protocolMap.guess('csr',second.signals).find(m=>m.instance==='tb_capture.dut');
    const lane=await SF.tracks.add(SF.protocolMap.template('csr',{lookup:second.byName},mapping,{registers:SF.samples.registers}));
    ok(lane.rows.length===3&&lane.rows[0].fields.source===2,'remote condition sampling');
    const baseName='tb_capture.u_tlp.';
    const spec=await SF.spectrum.run({channels:[SF.sampleData.channel(w.info().signals,baseName+'data')],from:'0',to:'405',
      settings:{length:16,window:'hann',rate:125e6,removeDc:true,harmonics:5},
      sampling:{clock:baseName+'clk',edge:'rising',tests:[[baseName+'valid',true],[baseName+'ready',true]]}});
    const bins=await SF.spectralEngine.query(spec.id,0,spec.bins);
    ok(spec.info.count===16&&bins.length===9&&bins[2]>1,'remote spectrum and numeric bins');
    const top='tb_capture.dut.';
    await SF.memory.port({name:'CSR',address:top+'csr_addr',data:top+'csr_wdata',enable:top+'csr_wr',clock:top+'adc_clk',base:0});
    w.setTime(250);await SF.memory.load();
    ok(SF.memory.read()[0].event===220n&&SF.memory.read()[64].event===160n,'remote memory direct snapshots');
    const target=base+'capture.vcd',vcd=await remote.open(next,target);await n.waitComplete(vcd);
    await SF.api.writeTextFile(target,(await SF.api.readTextFile(target))+'\n#600\n');
    let changed=false;
    try{await remote.reconnect(next);}catch(e){changed=/版本/.test(String(e));}
    ok(changed&&remote.source().stale&&n.active()===vcd,'replacement cannot overwrite old trace');
    await n.close();ok(!remote.readers.size&&!(await invoke('trace_cache',{action:'inspect'})).active,'cache session freed');
    return;
  }
  if(f==='guidehwwavemenu'){
    await arrange([1440,'hdl']);h.show('wave');SF.scope.open(SF.samples.atlas());await stable(220);
    const bar=$('#wave-deck'),label='.wave-quick [data-action]',settings='.wb-settings[open]';
    const keys=()=> $$(label).map(b=>b.dataset.action);
    const menu=name=>pick('.wave-menubar [data-cat="'+name+'"]');
    const cmd=id=>pick('.dw-menu [data-ctx-id="'+id+'"]');
    const width=()=>bar.scrollWidth<=bar.clientWidth+1;
    ok(bar.offsetHeight<=40&&width()&&keys().length===5,'one row with five tools');
    ok(!$('#wave-lab').open&&!$('#wave-lab').offsetHeight,'wave lab takes no space');
    ok($$('.wave-menubar button').length===5,'file signals view analysis simulation');
    menu('analysis');await stable(90);ok($('.wave-popup [data-ctx-id="wave.fft"]')?.offsetWidth>0,'FFT in analysis');
    await shot('wave-menu');
    SF.actionMenu.hide();let view=JSON.stringify(h.waveView());
    pick('[data-action="wave.zoom"]');ok(JSON.stringify(h.waveView())!==view,'quick zoom');
    pick('[data-action="wave.overview"]');ok(JSON.stringify(h.waveView())===view,'overview');
    menu('signals');cmd('wave.edit');await stable(100);
    ok($('#wave-lab').matches(':modal')&&$('[data-lab=values]').offsetHeight>0,'sample editing opens as dialog');
    pick('[data-mode=derive]');ok($('[data-lab=expr]').offsetHeight>0&&!$('[data-lab=values]').offsetHeight,'quick formula');
    pick('[data-mode=fft]');ok($('[data-lab=rate]').offsetHeight>0,'quick spectrum');pick('[data-lab=done]');
    menu('view');cmd('wave.colors');cmd('wave.scheme.neon');ok($('#hdl-wave-scheme').value==='neon','palette from a nested menu');
    menu('view');cmd('wave.colors');cmd('wave.scheme.classic');
    pick('.wave-tune');const toggle=id=>pick('.wb-choice[data-key="'+id+'"] input');
    toggle('wave.zoom');toggle('wave.fft');
    pick('.wb-choice[data-key="wave.fft"] [aria-label="上移"]');
    await shot('wave-tools');
    pick(settings+' .wb-accent');await stable(120);
    ok(keys()[3]==='wave.fft'&&!keys().includes('wave.zoom'),'pin hide reorder');
    ok(JSON.parse(localStorage.getItem('sf-desk-toolbar-v1'))['wave.deck.offline'].order[3]==='wave.fft','offline preferences saved');
    h.show('project');h.show('wave');await stable(85);ok(keys()[3]==='wave.fft','tab switch keeps order');
    pick('.wave-tune');pick(settings+' footer button');pick(settings+' .wb-accent');await stable(100);
    ok(keys()[1]==='wave.zoom'&&!keys().includes('wave.fft'),'restore defaults');
    const field=$('#hdl-wave-filter');input(field,'csr');await stable(100);
    ok($$('#hdl-wave .hdl-wave-label').length&&$$('#hdl-wave .hdl-wave-label').every(n=>n.textContent.includes('csr')),'filter only matching rows');
    input(field,'');await stable(85);
    const hit=$$('#hdl-wave .hdl-wave-label').find(el=>el.getAttribute('aria-label')?.includes('csr_wdata')||el.textContent.includes('csr_wdata'));
    const rect=hit.getBoundingClientRect(),rightClick=()=>$('#hdl-wave').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:rect.left+10,clientY:rect.top+5}));
    rightClick();await stable(70);
    ok(!!$('.wave-context [data-ctx-id="lane.radix"]')&&$$('.wave-context .ctx-item').length<=15,'compact single bus menu');
    cmd('lane.analysis');ok(!!$('.dw-menu [data-ctx-id="lane.edit"]'),'record editing available from bus');
    SF.actionMenu.hide();SF.scope.selectMany(['atlas_top.csr_addr','atlas_top.csr_wdata']);
    rightClick();await stable(70);
    ok($('.wave-context')?.textContent.includes('分组所选信号')&&SF.scope.names().length===2,'multi-selection preserved');
    cmd('lane.radix');ok(!!$('.dw-menu [data-ctx-id="lane.radix.hex"]'),'radix choices');
    await shot('wave-context');SF.actionMenu.hide();
    const original=bar.style.cssText;
    for(const n of [770,655,490,374,238,179]){
      bar.style.width=n+'px';await stable(80);
      ok(width(),'no wrap at '+n+' px, content '+bar.scrollWidth);
      if(n===238){
        ok(!!$('.wave-overflow')&&!!$('.wave-menubar [data-cat=all]'),'narrow overflow');
        menu('all');cmd('wave.branch.analysis');ok(!!$('.dw-menu [data-ctx-id="wave.fft"]'),'all menus in compact mode');SF.actionMenu.hide();
        pick('.wave-overflow');ok(!!$('.wave-popup [data-ctx-id="wave.measures"]'),'overflow commands remain available');SF.actionMenu.hide();
      }
    }
    bar.style.cssText=original;await stable(80);
    return;
  }
  if(f==='guidehwtracereader'){
    const n=SF.traceNative,w=SF.scope,base=cfg.root+'\\';
    await arrange([1440,'hdl']);h.show('wave');await stable(130);
    const cache=(action,entry)=>invoke('trace_cache',{action,entry:entry||null});
    const disk=await n.open(base+'capture.vcd',{policy:{disk:true}});await n.waitComplete(disk);
    const slots=await cache('list'),stored=slots.entries.find(x=>x.current);
    ok(stored&&stored.usage.bytes>0&&stored.active,'active cache visible');
    let refused=false;
    try{await cache('clearEntry',stored.id);}catch{refused=true;}
    ok(refused,'active cache protected');
    await n.close();await n.inventory();await stable(120);
    ok($('.trace-store .trace-store-head strong')?.textContent.includes('当前目录'),'rendered inventory');
    pick('.trace-store button');await stable(80);pick('.lab-modal[open]:last-of-type .wb-accent');
    await wait(()=>!$('.trace-store'),'cleared test cache');
    ok(!(await cache('list')).entries.length,'cleared only user-selected project');
    $('.lab-modal[open]').close();
    const reader=JSON.parse(await SF.api.readDoc(base+'reader.json'));
    const source=await SF.traceAdapter.open(base+'atlas.json',{program:reader.python,arguments:['-I','-B',base+'reference.py']});
    await n.waitComplete(source);await stable(100);
    ok(source.type==='atlas-json'&&source.signals.length===4&&source.progress.last==='320','adapter handshake');
    const pin='atlas.ctrl',value=async t=>(await n.values([pin],t))[pin];
    ok(await value(0)==='00xz'&&await value(119)==='00xz'&&await value(120)==='0101'&&await value(299)==='1111','carry in and 4-state');
    const raw=await n.range(['atlas.clk',pin],0,320);
    ok(raw.signals[0].net.at.length===65&&raw.signals[1].net.at.length===3,'continuations do not duplicate events');
    ok(await n.timeOf(await n.indexOf(122))===120n,'index roundtrip');
    ok(SF.workbench.actions('hdl').get('wave.edit').disabled,'read-only adapter');
    await n.absoluteWindow(115,138);ok(h.waveView().a<=120&&h.waveView().b>=120,'zoom preserves source');
    const spec=await SF.spectrum.run({channels:[SF.sampleData.channel(w.info().signals,'atlas.sample')],from:'0',to:'320',
      settings:{length:32,window:'rect',rate:32e6,removeDc:true,harmonics:3},
      sampling:{clock:'atlas.clk',edge:'rising',tests:[]}});
    const bins=await SF.spectralEngine.query(spec.id,0,spec.bins);
    ok(spec.info.count===32&&bins.indexOf(Math.max(...bins))===4,'32-point coherent reader spectrum');
    await SF.api.writeTextFile(base+'atlas.json','{}');
    let changed=false;try{await value(120);}catch(e){changed=/changed/.test(String(e));}
    ok(changed,'changed source rejected');await n.close();
    ok(!SF.traceRemote.readers.size,'adapter session released');
    waveCommand('file','trace.adapter');ok(!!$('.lab-modal[open]'),'reader explicit confirmation');$('.lab-modal[open]').close();
    return;
  }
  if(f==='guidehwdevices'){
    const hub=SF.deviceHub,D=SF.deviceData;
    await arrange([1440,'hdl']);h.show('wave');await stable(80);
    const test=async(remote)=>{
      const area=remote?'agent':'local';
      const udp=new hub.Session('lab-network','UDP',{kind:'udp',bind:'127.0.0.1:0'},remote);
      const sink=new hub.Session('lab-network','UDP record',{kind:'udp',bind:'127.0.0.1:0'},remote);
      await udp.connect();await sink.connect();
      for(const frame of D.udpDemo(16))await udp.transmit(frame.bytes.subarray(42),{peer:sink.endpoint.local});
      await wait(()=>sink.raw.length===16,'udp read',5000);
      ok(sink.raw.every((r,i)=>r.direction==='rx'&&r.bytes[1]===(i>7?i+1:i)),area+' UDP order and data');
      await sink.change({parser:'raw',framing:{mode:'packet'},sequence:{offset:0,size:2}});
      ok(sink.metrics.missing===1&&sink.metrics.gaps[0].index===8,area+' one sequence gap');
      await sink.disconnect();await udp.disconnect();
      const saved=await sink.exportFile();
      const file=new hub.Session('lab-network','replay');await file.importFile(new File([saved],'loop.pcapng'));
      await file.change(sink.spec);await file.replayLog(1000);
      ok(file.metrics.missing===1&&file.raw.every((r,i)=>r.time===sink.raw[i].time&&r.direction==='rx'&&SF.wire.hex(r.bytes)===SF.wire.hex(sink.raw[i].bytes)),area+' PCAPNG replay, times and direction');
      const server=new hub.Session('lab-network','TCP',{kind:'server',bind:'127.0.0.1:0'},remote);
      await server.connect();
      const client=new hub.Session('lab-network','TCP client',{kind:'client',target:server.endpoint.local},remote);
      await client.connect();await client.transmit(Uint8Array.of(65,0,255));
      await wait(()=>server.rxBytes===3&&server.peers.length===1,'TCP accepted',4000);
      await server.transmit(Uint8Array.of(33,34),{peer:server.peers[0]});
      await wait(()=>client.rxBytes===2,'TCP replied',4000);
      ok(client.raw.at(-1).bytes[0]===33&&server.raw[0].bytes[2]===255,area+' TCP bidirectional');
      await Promise.all([client,server,udp,sink,file].map(s=>s.dispose()));
      const options={kind:'loop'},a=new hub.Session('lab-serial','A',options,remote),b=new hub.Session('lab-serial','B',options,remote);
      const spec={parser:'modbusRtu',framing:{mode:'modbusRtu',crc:true}};
      const bench=async s=>{
        await s.change(spec);await s.connect();
        return s.sequence(['ok','crc','timeout'].map(fault=>({send:'01 03 00 00 00 01 84 0A',fault,crc:true,expect:'01 03 02 00 00 B8 44',timeout:350})));
      };
      const results=await Promise.all([bench(a),bench(b)]);
      ok(results.every(items=>items.map(row=>row.status).join('/')==='pass/crc/timeout'),area+' two independent simulated ports, normal, bad CRC, timeout');
      await a.disconnect();await b.disconnect();
      const snapshot=a.items.map(row=>[row.direction,SF.wire.hex(row.bytes),row.errors]);
      await a.replayLog(1000);
      ok(a.raw.length===5&&JSON.stringify(snapshot)===JSON.stringify(a.items.map(r=>[r.direction,SF.wire.hex(r.bytes),r.errors])),area+' RTU replay fidelity');
      await a.dispose();await b.dispose();
    };
    await test('');await test('bench-device');
    const p=SF.pcie,sim=await p.create(p.virtual('xdma'),'DMA');
    await sim.transmit(Uint8Array.of(1,2,3,255));await wait(()=>sim.rxBytes===4,'DMA loop');
    ok(!sim.bridge.can('tlp')&&!sim.bridge.can('generate')&&sim.bridge.can('dmaWrite'),'DMA only, no invented link capabilities');
    await sim.dispose();
    const bus=await p.create(p.virtual(),'PCIe');
    await wait(()=>bus.items.length===2,'PCIe records');
    ok(bus.inspect(0).fields.address==='0x40000008'&&bus.inspect(1).fields.sequence===0xabc,'TLP and DLLP');
    await bus.bridge.generate(bus.items[0].bytes,'tlp');await wait(()=>bus.items.length===4,'simulated peer');
    ok(bus.items[2].channel==='generator'&&bus.items[3].channel==='virtual-peer'&&bus.items[2].time<bus.items[3].time,'generated bytes verified at virtual peer');
    await bus.dispose();
    ok(!hub.sessions().length,'all connections released');
    return;
  }
  if(f==='guidehwinstruments'){
    const wb=SF.workbench,desk=SF.devicePanels,hub=SF.deviceHub;
    const panels=['lab-network','lab-serial','lab-pcie'];
    const q=(id,p)=>$('#wb-view-'+id+' '+p);
    await arrange([260,'files'],[1180,'editor']);await stable(90);
    function cmd(id,suffix){
      ok(wb.invoke(id,id+'.'+suffix),id+' '+suffix);
    }
    for(const id of panels){
      wb.open(id,{referencePanel:'editor',direction:'right'});
      await stable(190);
      dock.toggleGroupMax(id);await stable(190);
      ok(q(id,'.io-empty .io-example')?.offsetWidth>0,'device welcome');
      q(id,'.io-empty .io-example').click();
      const s=desk.active(id);
      await wait(()=>q(id,'.io-line')?.offsetWidth>10&&(!s.job||id!=='lab-serial'),'decoded packet list',5000);
      await stable(210);
      ok(!!s.raw.length&&q(id,'.io-stream').clientHeight>80,'record display '+id);
      if(id==='lab-network'){
        ok(s.metrics.missing===1&&s.raw.length===64,'UDP payload gap');
        const cell=Array.from(q(id,'.io-fields').querySelectorAll('button')).find(el=>el.firstChild.textContent==='sequence');
        cell.click();ok(q(id,'.io-bytes').querySelectorAll('.is-selected').length===2,'field to bytes');
        q(id,'.io-byte[data-at="44"]').click();ok(q(id,'.io-field.is-selected').textContent.includes('I'),'bytes to field');
        await shot('network-lab');
        const mode=q(id,'[aria-label="显示格式"]'),first=SF.wire.hex(s.raw[0].bytes);
        mode.value='ascii';mode.dispatchEvent(new Event('change'));await stable(100);
        ok(SF.wire.hex(s.raw[0].bytes)===first,'display is lossless');
        mode.value='hex';mode.dispatchEvent(new Event('change'));
        input(q(id,'.io-header input'),'UDP');await stable(210);ok(s.matches.length===64,'filter by layer');
        input(q(id,'.io-header input'),'not present');await stable(260);ok(!s.matches.length,'no match');
        input(q(id,'.io-header input'),'');await stable(240);
        cmd(id,'stats');ok($('.lab-modal[open]').textContent.includes('预期 8，收到 9'),'sequence statistics');$('.lab-modal[open]').close();
        cmd(id,'decode');ok($('.lab-modal[open]').textContent.includes('解析器'),'mapping UI');$('.lab-modal[open]').close();
        cmd(id,'wave');pick('.lab-modal[open] .wb-accent');await wait(()=>SF.scope.info().origin==='device','numeric wave input',3500);await stable(130);
        ok(SF.scope.info().signals.length===2&&SF.scope.info().count===64,'two ADC lanes');
        SF.scope.setTime(11);ok(s.active===11,'wave selection to record');
        cmd(id,'fft');pick('.lab-modal[open] .wb-accent');await wait(()=>SF.spectrum.current()?.info?.count===64,'spectrum of packet data',6000);
        const spec=SF.spectrum.current(),bins=await SF.spectralEngine.query(spec.id,0,spec.bins);
        ok(bins.indexOf(Math.max(...bins))===8,'packet tone 1250 Hz');
      }else if(id==='lab-serial'){
        await wait(()=>s.report.length===3,'automation report');await stable(100);
        ok(s.report.map(r=>r.status).join('/')==='pass/crc/timeout','visible serial test');
        await shot('serial-lab');cmd(id,'report');await stable(110);
        ok($('.device-report').textContent.includes('校验失败')&&$('.device-report').textContent.includes('超时'),'test report');
        $('.lab-modal[open]').close();
        cmd(id,'modbus');pick('.lab-modal[open] .wb-accent');await stable(110);
        ok(q(id,'.io-editor textarea').value==='01 03 00 00 00 01 84 0A','Modbus read template');
        const prior=s.raw.length;q(id,'.io-submit .wb-accent').click();await wait(()=>s.raw.length>=prior+2,'UI serial send');
        cmd(id,'pause');const count=q(id,'.io-line')?.parentElement.childElementCount;
        await s.transmit(Uint8Array.of(1,3,0,0,0,1,132,10));await wait(()=>s.raw.length===prior+4,'capture while paused');
        ok(s.paused&&q(id,'.io-line')?.parentElement.childElementCount===count,'UI pause keeps acquisition');
        cmd(id,'pause');
      }else{
        s.select(0);await stable(190);await shot('pcie-lab');
        ok(q(id,'.io-fields').textContent.includes('0x40000008'),'TLP address');
        cmd(id,'features');ok($('.lab-modal[open]').textContent.includes('虚拟设备'),'declared capabilities');$('.lab-modal[open]').close();
        const dma=await SF.pcie.create(SF.pcie.virtual('qdma'),'QDMA');
        await stable(130);
        ok(wb.actions(id).get(id+'.generate').disabled&&wb.actions(id).get(id+'.only-tlp').disabled,'DMA only controls unavailable');
        await dma.dispose();
      }
      if(SF.dock.panelState(id)?.maximized)dock.toggleGroupMax(id);
      for(const session of hub.sessions(id))await session.dispose();
      dock.closePanel(id);await stable(120);
    }
    ok(!hub.sessions().length,'device cleanup');
    return;
  }
  if(f==='guidehwdeviceadapter'){
    const id='lab-pcie',desk=SF.devicePanels,wb=SF.workbench;
    await arrange([280,'files'],[1160,'editor']);wb.open(id,{referencePanel:'editor',direction:'right'});await stable(190);
    const tools=JSON.parse(await SF.api.readDoc(cfg.root+'\\adapter.json'));
    const api=SF.pcie;
    for(const family of Object.keys(api.families)){
      const s=await api.create(api.external({family,program:tools.python,args:['-I','-B',cfg.root+'\\pcie_adapter.py']}),'fixture '+family);
      ok(s.bridge.info.family===family&&s.bridge.info.virtual,'negotiated simulated '+family);
      if(family!=='analyzer'){
        const payload=Uint8Array.of(0,255,23,3);
        await s.transmit(payload);await wait(()=>s.rxBytes===4,'DMA reply',2000);
        ok(!s.bridge.can('generate')&&!s.bridge.can('tlp')&&s.items.at(-1).protocol==='raw'&&s.raw[1].time>s.raw[0].time,'DMA capability isolation '+family);
        try{await s.bridge.generate(payload,'tlp');throw Error('unsupported operation permitted');}catch(e){ok(String(e).includes('没有开放'),'reject generator '+family);}
        await s.dispose();
      }else{
        await wait(()=>s.items.length>=2,'analyzer traffic',2000);
        ok(s.inspect(0).fields.address==='0x40000008'&&s.inspect(1).fields.sequence===2748,'adapter TLP DLLP');
        s.select(0);await s.bridge.generate(s.raw[0].bytes,'tlp');await wait(()=>s.items.length===4,'adapter generator',2000);
        ok(s.items[2].direction==='tx'&&s.items[3].direction==='rx'&&s.items[3].time-s.items[2].time===100n,'adapter reported TX and virtual receiver');
        const sdk=SF.extensions,plugin={format:'digwriter.panel/1',manifest:{id:'record-reader',version:'1.0.0',title:'Record inspector',permissions:['service:instruments'],commands:[{id:'read',title:'Inspect'}]},
          html:'<main>Lab</main>',css:'',main:"DW.onCommand('read',()=>DW.service('instruments','selected',{panel:'lab-pcie'}));"};
        await sdk.install(plugin,plugin.manifest.permissions);
        const call=sdk.run('record-reader','read');
        await wait(()=>$('.lab-modal[open] .wb-accent'),'approve single transfer',5000);
        pick('.lab-modal[open] .wb-accent');const r=await call;
        ok(r.bytes.length===16&&r.protocol==='tlp'&&r.time==='1700000000000000120'&&!('peer' in r),'plugin receives only selected record');
        const denied=sdk.run('record-reader','read').then(()=>false,()=>true);
        await wait(()=>$('.lab-modal[open]'),'cancel single transfer',3000);$('.lab-modal[open]').close();
        ok(await denied,'new record request requires consent');
        await sdk.remove('record-reader');
        await s.disconnect();await s.connect();await wait(()=>s.items.length===6,'reattach virtual device');
        ok(s.bridge.info.virtual&&s.inspect(4).fields.address==='0x40000008','reconnect preserves records');
        await s.dispose();
      }
    }
    ok(!SF.deviceHub.sessions().length,'no sessions left');
    return;
  }
  if(f==='guidehwdevicewindow'){
    const id='lab-serial',desk=SF.devicePanels,wb=SF.workbench,x=SF.screens;
    await arrange([1000,'editor'],[440,'hdl']);wb.open(id,{referencePanel:'hdl',direction:'below'});await stable(180);
    const node=$('#wb-view-lab-serial'),cmd=k=>wb.invoke(id,id+'.'+k);
    cmd('connect');await stable(100);const dialog='.lab-modal[open]';
    change(dialog+' [aria-label="连接方式"]','loop');input($(dialog+' [aria-label="会话别名"]'),'Atlas Loop A');
    pick(dialog+' .wb-accent');await wait(()=>desk.active(id)?.streaming,'new virtual serial from dialog');
    const a=desk.active(id),content=node.querySelector('textarea');
    input(content,'00 FF 10 00');node.querySelector('.io-submit .wb-accent').click();
    await wait(()=>a.rxBytes===4,'virtual read');
    ok(a.raw[1].bytes[1]===255,'byte-exact echo');
    const split=node.style.cssText;
    for(const px of [385,322,243]){
      node.style.width=px+'px';node.style.flex='none';await stable(100);
      const bar=node.querySelector('.io-header'),el=node.querySelector('.io-entry');
      ok(bar.scrollWidth<=bar.clientWidth+1&&el.scrollWidth<=el.clientWidth+1,'narrow header at '+px+' · '+bar.scrollWidth+'/'+bar.clientWidth+' · '+el.scrollWidth+'/'+el.clientWidth);
    }
    node.style.cssText=split;
    await x.detach(id,{silent:true});await stable(260);
    const child=x.document(id);
    ok(node.ownerDocument===child&&a.streaming&&content.value==='00 FF 10 00','handoff live session and draft');
    content.value='AF 00 02';content.dispatchEvent(new Event('input',{bubbles:true}));
    child.querySelector('.io-submit .wb-accent').click();await wait(()=>a.rxBytes===7,'independent send');
    ok(a.raw.length===4&&a.raw.at(-1).bytes[0]===175,'detached capture');
    child.querySelector('.io-header [aria-label="解析与分帧"]').click();await stable(120);
    ok(child.querySelector('.lab-modal[open]')&&!$('.lab-modal[open]'),'local dialog in detached window');
    child.querySelector('.lab-modal[open]').close();
    x.collect(id);await stable(240);
    ok(a.streaming&&node.ownerDocument===document&&a.raw.length===4,'native dock back');
    cmd('disconnect');await wait(()=>a.state==='offline','disconnect');
    cmd('reconnect');await wait(()=>a.streaming,'reopen');
    await a.transmit(Uint8Array.of(0,2,255));await wait(()=>a.rxBytes===10,'reopened echo');
    ok(a.raw.length===6,'reconnect kept previous records');
    cmd('connect');change(dialog+' [aria-label="连接方式"]','loop');input($(dialog+' [aria-label="会话别名"]'),'Atlas Loop B');
    pick(dialog+' .wb-accent');await wait(()=>desk.active(id)!==a&&desk.active(id)?.streaming,'second virtual serial');
    const b=desk.active(id);
    await b.transmit(Uint8Array.of(23));await wait(()=>b.rxBytes===1,'second loop echo');
    ok(a.rxBytes===10&&b.raw.length===2&&node.querySelectorAll('.io-tab').length===2,'independent streams');
    desk.choose(a);ok(content.value==='AF 00 02','draft per session');
    dock.closePanel(id);await wait(()=>!a.streaming&&!b.streaming,'release on panel close');
    wb.open(id);await stable(180);ok(a.raw.length===6&&b.raw.length===2,'reopen panel retains stopped records');
    await Promise.all([a.dispose(),b.dispose()]);
    return;
  }
  if(f==='guidehwdevicearchive'){
    const id='lab-serial',wb=SF.workbench;
    await arrange([1440,'hdl']);wb.open(id);await stable(120);
    const s=new SF.deviceHub.Session(id,'Archive verification',{kind:'loop'});await s.connect();
    await s.transmit(Uint8Array.of(9,11,255));await wait(()=>s.raw.length===2,'initial rx');
    wb.invoke(id,id+'.record');
    const modal='.lab-modal[open]';
    ok(!!$(modal),'archive is opt-in');
    pick(modal+' .wb-accent');await wait(()=>s.writer?.saved===2,'initial records committed',6000);
    const writer=s.writer;
    ok(writer.file.bytes>100&&writer.file.path.endsWith('wire-log.pcapng'),'isolated file recording');
    s.paused=true;
    for(let i=0;i<22;i++)await s.transmit(Uint8Array.of(9,2,i));
    await wait(()=>writer.saved===46,'disk is independent of list pause',6000);
    ok(s.raw.length===46&&s.paused,'recorded all directions during pause');
    writer.settings.segment=48;
    await s.transmit(Uint8Array.of(5,6,7));
    await wait(()=>writer.saved===48&&s.raw.length===0,'only persisted preview released');
    ok(s.items.length===0&&s.rxBytes===0,'segmented preview');
    const large=Uint8Array.from({length:65536},(_,i)=>i%252);
    await s.transmit(large);await wait(()=>s.raw.length===2,'final data arrived');
    await s.disconnect();
    ok(writer.closed&&writer.saved===50&&!writer.error&&!s.writer&&s.raw.length===2,'close flushes pending data');
    let refused=false;
    try{await invoke('device_archive',{action:'create',limitMib:10,reserveMib:512});}catch(e){refused=String(e).includes('存在');}
    ok(refused,'existing file protected');
    profile.written={bytes:writer.file.bytes,records:writer.saved};
    await s.dispose();
    return;
  }
  if(f==='guidehwxloc'){
    const api=SF.api;
    ok(!await api.xserverLocation('get'),'clean isolated runtime');
    const dir=await api.xserverLocation('choose');
    ok(!!dir?.endsWith('DigWriterX11')&&dir.includes('.tmp-workbench'),'selected private path');
    try{
      await api.xserverStart();const status=await api.xserverDiagnose();
      ok(status.running&&status.log_path.includes('DigWriterX11'),'logs in selected location');
      const xi=status.checks.find(c=>c.name==='XInput2');
      ok(xi?.ok&&xi.detail.includes('2.4'),'authenticated XI2 handshake');
      profile.xi=xi.detail;
    }finally{
      await api.xserverStop();
      await api.xserverLocation('default');
    }
    ok(!await api.xserverLocation('get')&&!(await api.xserverStatus()).running,'runtime reset and server stopped');
    return;
  }
  if(f==='guidehwproject'){
    const wf=SF.hdlWorkflow,wb=SF.workbench,base=cfg.root+'\\',bar=$('#project-deck');
    await arrange([420,'files'],[1020,'hdl']);h.show('project');await stable(100);await wf.ensure();
    const top=()=>wf.state(),open=(name)=>pick('.project-menus [data-project-menu="'+name+'"]');
    const cmd=id=>pick('.dw-menu [data-ctx-id="'+id+'"]');
    const write=(p,v)=>SF.api.writeTextFile(base+p,v);
    ok(!$('#flow-build')&&!$('#flow-bar')&&!$$('#hdl-pane-project input').some(n=>n.offsetWidth),'no legacy build drawer or permanent inputs');
    ok(top().builtin&&top().target==='lint'&&top().rules.map(r=>r.name).join()==='lint,model,build,sim','preinstalled defaults');
    ok(!!top().config.make&&!!top().config.verilator,'native Make and Verilator');
    const existing=await SF.api.readOptionalText(base+'Makefile');
    h.reset();
    await write('lane.sv','module lane(input logic clk,output logic q); always_ff @(posedge clk) q<=1; endmodule\n');
    h.addFile(base+'lane.sv');await stable(100);
    let confirmations=0;
    const prior=window.confirm;
    window.confirm=()=>{confirmations++;return true;};
    try{
      open('file');cmd('flow.preview');await stable(100);
      ok($('#flow-code').textContent.includes('lane.sv')&&$('#flow-code').textContent.includes('\t$(VERILATOR) --lint-only'),'default preview and real recipe tabs');
      $('.lab-modal[open]').close();
      pick('#project-run');await wait(()=>$('#flow-state').textContent.includes('成功')||$('#flow-state').dataset.status==='error','built-in lint',20000);
      ok($('#flow-state').dataset.status==='ok','actual built-in lint '+$('#flow-log').textContent.slice(-200));
      ok((await SF.api.readOptionalText(base+'Makefile'))===existing,'built-in flow did not touch Makefile');
      await write('common.mk','check:\n\t@echo CHECK_INCLUDED\n');
      const body=['.DEFAULT_GOAL := simulate','include common.mk','.PHONY: clean lint simulate','lint: ## Compile RTL','\t@echo LINT_OK','simulate: lint ## Simulate ADC','\t@echo SIMULATION_OK','clean:','\t@echo CLEAN_DRY_TEST',''].join('\n');
      await write('Makefile.atlas',body);
      const before=confirmations;
      const nativeInvoke=SF.api.invoke;
      SF.api.invoke=(name,args)=>name==='plugin:dialog|open'?Promise.resolve(base+'Makefile.atlas'):nativeInvoke(name,args);
      try{
        open('file');cmd('flow.load');
        await wait(()=>wf.state().file==='Makefile.atlas','loaded dialog selection');
      }finally{SF.api.invoke=nativeInvoke;}
      await stable(180);
      ok(top().target==='simulate'&&top().rules.length===4&&top().rules.some(r=>r.name==='check'&&r.source==='common.mk'),'load external Makefile, .DEFAULT_GOAL, literal include');
      ok(before===confirmations&&!$('#flow-log').textContent.includes('SIMULATION_OK'),'no execution on load');
      h.addFiles(['rtl\\capture_lane.sv','rtl\\atlas_top.sv','rtl\\atlas_csr.sv'].map(p=>base+p));
      await stable(140);await shot('project-flow');
      open('file');await shot('project-menu');SF.actionMenu.hide();
      pick('#project-deck .project-run [data-project-menu=targets]');await shot('project-targets');
      const idx=top().rules.findIndex(r=>r.name==='check');cmd('flow.target.'+idx);await stable(100);
      ok(top().target==='check'&&!$('#flow-log').textContent.includes('CHECK_INCLUDED'),'choosing target does not execute it');
      const code=await wf.run();ok(code===0&&$('#flow-log').textContent.includes('CHECK_INCLUDED'),'source include recipe');
      wf.pickTarget('simulate');
      await wf.run();await stable(80);
      ok($('#flow-log').textContent.includes('LINT_OK')&&$('#flow-log').textContent.includes('SIMULATION_OK'),'GNU Make prerequisites');
      pick('#project-output');await stable(140);
      ok($('#wb-view-lab-make-output #flow-log')?.offsetHeight>0,'independent output pane');
      dock.closePanel('lab-make-output');await stable(100);
      await write('Makefile.atlas',body+'\nlate:\n\t@echo LATE\n');
      let refused=false;try{await wf.run();}catch(e){refused=/变更/.test(String(e));}
      ok(refused&&top().rules.some(r=>r.name==='late'),'external edit refresh without running changed recipe');
      await wf.run('late');
      ok($('#flow-log').textContent.includes('LATE'),'closed output still receives results');
      await write('common.mk','check:\n\t@echo CHANGED_ACTION\n');
      let changedInc=false;try{await wf.run('check');}catch(e){changedInc=/变更/.test(String(e));}
      ok(changedInc&&!$('#flow-log').textContent.includes('CHANGED_ACTION'),'changed include blocked until review');
      await write('slow.mk','delay:\n\t@sleep 12\n');
      await wf.load(base+'slow.mk');
      const job=wf.run();
      await wait(()=>wf.state().busy,'job running',2000);await stable(230);
      pick('#project-run');await job;
      ok(!wf.state().busy&&$('#flow-state').textContent.includes('停止'),'stop from the compact toolbar');
      await wf.load(base+'Makefile.atlas','simulate');
      const original=bar.style.cssText;
      for(const n of [700,410,365,268,190]){
        bar.style.width=n+'px';await stable(80);
        ok(bar.scrollWidth<=bar.clientWidth+1,'single row at '+n);
        if(n===268){open('all');cmd('flow.branch.file');ok($('.dw-menu [data-ctx-id="flow.load"]')?.offsetWidth>0,'narrow file menu');SF.actionMenu.hide();}
      }
      bar.style.cssText=original;
      await wf.builtin();ok(top().builtin&&top().target==='lint','return to built-in');
      await wf.load(base+'Makefile.atlas','check');h.show('wave');h.show('project');await stable(100);
      ok(top().target==='check','tab change keeps target');
      ok((await SF.api.readTextFile(base+'Makefile.atlas')).includes('LATE'),'custom source unchanged');
      profile.confirmations=confirmations;
    }finally{window.confirm=prior;}
    return;
  }
  if(f==='guidehwprojectrestore'){
    const wf=SF.hdlWorkflow;await arrange([1440,'hdl']);h.show('project');await stable(140);await wf.ensure();
    const active=wf.state();ok(active.file==='Makefile.atlas'&&active.target==='check','flow and target survive application restart');
    ok(!$('#flow-log').textContent,'no auto-run');
    await wf.builtin();ok(wf.state().builtin,'default restored');
    return;
  }
  if(f==='guidehwsdk'||f==='guidehwsdkrestore'){
    const wb=SF.workbench,sdk=SF.extensions,id='atlas-monitor',view='ext-'+id;
    const file=cfg.root+'\\atlas-monitor.dwpanel';
    const one=JSON.parse(await SF.api.readTextFile(file));
    const stop=()=>sdk.unwatch(id);
    const decode=async()=>{
      const decoder=sdk.decoders().find(x=>x.id==='plugin.atlas-monitor.adc');
      const result=await decoder.decode({bytes:[165,17,0xff,0x80,203,165],times:[10,11,12,13,14,15]});
      ok(result[0].fields.sample===-128&&result[0].errors.length===0&&result[1].errors.length===1,'custom decoder, timestamps and error');
    };
    if(f==='guidehwsdkrestore'){
      await wait(()=>sdk.list().some(m=>m.id===id),'previous package persisted');
      ok(dock.isPanelOpen(view),'recreated dock layout');
      await decode();
      ok(await sdk.run(id,'sample')===3,'private state after restart');
      profile.recovered=await sdk.versions(id);
      ok(profile.recovered.join(',')==='1.1.0,1.0.0','installed versions after restart '+profile.recovered.join(','));
      const rollback=sdk.rollback(id);
      await wait(()=>$('.wb-settings[open] .wb-accent'),'confirm rollback');
      pick('.wb-settings[open] .wb-accent');await rollback;
      ok(sdk.list().find(p=>p.id===id).version==='1.0.0','version rollback');
      SF.plugins.setEnabled(id,false);
      ok(!dock.isPanelOpen(view)&&!sdk.decoders().length,'disable releases decoder and panel');
      SF.plugins.setEnabled(id,true);sdk.open(id);await decode();
      await sdk.remove(id);
      ok(!sdk.list().length&&!dock.isPanelOpen(view),'removed panel and package');
      return;
    }
    await arrange([310,'files'],[1130,'editor']);
    await openFiles('Atlas.md');
    await sdk.install(one,[]).then(()=>{throw Error('Missing permission check');},()=>ok(true,'denied missing permission'));
    const isolated={format:'digwriter.panel/1',manifest:{id:'atlas-isolation',title:'Worker check',version:'1.0.0',permissions:[],commands:[{id:'test',title:'Test'}]},
      html:'<main>Worker</main>',css:'',main:"DW.onCommand('test', async()=>{let blocked=false;try{await DW.service('hardware','read')}catch{blocked=true;}return {blocked,dom:typeof document,bridge:typeof self.__TAURI__}})"};
    await sdk.install(isolated,[]);
    const access=await sdk.run('atlas-isolation','test');
    ok(access.blocked&&access.dom==='undefined'&&access.bridge==='undefined','permission boundary');
    await sdk.remove('atlas-isolation');
    await sdk.install(one,one.manifest.permissions);
    profile.initial=await sdk.versions(id);
    ok(sdk.open(id),'installed external panel');
    await wait(()=>$('#wb-view-'+view+' iframe')?.offsetWidth,'panel appeared');
    const frame=$('#wb-view-'+view+' iframe');
    ok(frame.getAttribute('sandbox')==='allow-scripts'&&!frame.contentDocument,'opaque frame');
    ok(await sdk.run(id,'sample')===1,'worker acknowledged first command');
    await decode();
    const broken=structuredClone(one);broken.main='const bad=;';
    await sdk.install(broken,one.manifest.permissions).then(()=>{throw Error('Invalid replacement accepted');},()=>ok(true,'kept good package'));
    const two=structuredClone(one);
    two.manifest.version='1.1.0';
    two.html=two.html.replace('通道 0','通道 1');
    const read=()=>SF.api.readTextFile(file);
    sdk.watch(id,read,await read());
    await SF.api.writeTextFile(file,JSON.stringify(two));
    await wait(()=>sdk.list().find(p=>p.id===id)?.version==='1.1.0','hot reload',8000);stop();
    ok(dock.abilityList().filter(p=>p.id===view).length===1 && $$('#wb-view-'+view+' iframe').length===1,'one updated panel');
    ok(SF.plugins.commands().filter(m=>m.pluginId===id).length===2,'one copy of each command');
    dock.closePanel(view);await stable();sdk.open(id);
    ok(await sdk.run(id,'sample')===2,'reopen and retain local state');
    await decode();
    profile.installed=await sdk.versions(id);
    const changed=structuredClone(two);
    changed.manifest.permissions.push('service:device');
    await sdk.install(changed,one.manifest.permissions,{development:true}).then(()=>{throw Error('Permission increase');},()=>ok(true,'reject new permission during watch'));
    wb.inspect({source:'hdl',kind:'signal',title:'atlas_top.u_lane.sample'});
    await shot('sdk-panel');
    return;
  }
  if(f==='guidehwcommands'){
    const wb=SF.workbench;
    await arrange([310,'files terms'],[710,'editor'],[420,'hdl kb']);
    await openFiles('Timing.md');await stable();
    const bar=id=>document.querySelector('.wb-actions[data-wb-panel="'+id+'"]:not([hidden])');
    ok(bar('files')?.querySelector('[data-wb-action="files.refresh"]'),'files header refresh');
    const test=wb.define({id:'ext-bench-demo',title:'Atlas 工具',group:'assets',
      mount:node=>node.append(wb.el('h2','wb-object','Atlas')),
      actions:()=>[{id:'atlas.run',label:'核对示例',action:()=>profile.runs=(profile.runs||0)+1,core:true}]});
    wb.open('ext-bench-demo',{referencePanel:'editor',direction:'below'});await stable();
    ok(dock.isPanelOpen('ext-bench-demo')&&$('#wb-view-ext-bench-demo').isConnected,'opened tool panel');
    bar('ext-bench-demo').querySelector('[data-wb-action="atlas.run"]').click();
    ok(SF.cmdPalette.run('workbench.ext-bench-demo.atlas.run')&&profile.runs===2,'palette and toolbar share a handler');
    wb.inspect({source:'ext-bench-demo',kind:'寄存器写入',title:'CAP_CTRL',status:'120 ns · CAP_CTRL ← 0x00000005',
      fields:{'地址':'0x0000','写入值':'0x00000005','enable':1,'source':2}});
    wb.open('lab-properties',{referencePanel:'hdl',direction:'below'});await stable();
    ok($('#wb-view-lab-properties').textContent.includes('CAP_CTRL'),'selected properties');
    wb.lock('lab-properties',true);wb.inspect({source:'one',title:'Other'});
    ok($('#wb-view-lab-properties').textContent.includes('CAP_CTRL'),'locked properties retained');
    const saved=dock.captureWorkspaceLayout();

    dock.closePanel('ext-bench-demo');
    ok(!dock.isPanelOpen('ext-bench-demo'),'close external panel');
    ok(dock.restoreWorkspaceLayout(saved),'restore recorded layout');await stable();
    ok(dock.isPanelOpen('ext-bench-demo')&&$$('#wb-view-ext-bench-demo').length===1,'restored exactly once');
    test();
    ok(!dock.isPanelOpen('ext-bench-demo'),'removed tool');
    wb.configure('files');await stable(180);await shot('workbench-actions');
    return;
  }
  if(f==='guidehwbase'){
    await arrange([375,'editor'],[1065,'hdl']);
    const begin=performance.now();
    await atlasFlow();await paint();
    profile.atlasMs=+(performance.now()-begin).toFixed(2);
    await checkpoint('atlas-sim');
    const count=350000,trace=makeRecording(count);
    profile.trace={bytes:trace.size,events:count,changes:count*4,signals:256};
    const start=performance.now();
    h.importVcd(trace);
    await wait(()=>!$('#trace-live').hidden&&h._state().wave.samples===count,'large trace ready',80000);
    await paint();profile.firstMs=+(performance.now()-start).toFixed(2);
    ok(h._signalNames().length===256 && h.waveView().b===count-1,'VCD bounds');
    await checkpoint('whole-trace');
    profile.jump=await series(28,i=>{const a=(i*9973)%(count-5200);h.setWaveView(a,a+5000);});
    profile.zoom=await series(24,i=>h.setWaveView(72000,72000+500*2**(i%7)));
    ok(h.waveView().a===72000,'time navigation');
    h.resetWaveView();await paint();await checkpoint('reset-zoom');
    return;
  }
  throw Error('Unknown engineering case '+f);
}
