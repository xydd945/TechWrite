// Included by the private WebView2 benchmark runner for guidehw* only.
async function engineering({f,arrange,openFiles,shot,area,stable,change,input,pick,profile}) {
  const h=SF.hdl, dock=SF.dock;
  const ok=(value,why)=>{if(!value)throw Error(why);(profile.checks??=[]).push(why);};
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
