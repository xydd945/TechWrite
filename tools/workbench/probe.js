// This script is injected by the isolated test app only, before the page loads.
(() => {
  'use strict';
  const cfg = window.__benchConfig;
  if (cfg.scenario === 'recovered') window.confirm = msg=>msg.includes('本地草稿');
  if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(2048);
  const now = () => performance.now();
  const elapsed = () => Math.round(performance.timeOrigin + now() - cfg.start);
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
  const next = () => new Promise(resolve => requestAnimationFrame(resolve));
  const paint = async () => { await next(); await next(); };
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const invoke = (name,args={}) => window.__TAURI__.core.invoke(name,args);
  const measure = name => invoke('bench_measure',{name});
  const out = {label:cfg.label, scenario:cfg.scenario, start:cfg.start, milestones:{init:elapsed()},
    visibility:document.visibilityState, userAgent:navigator.userAgent, errors:[], longTasks:[], steps:[], samples:{}};
  const stage = s => { out.milestones[s] = elapsed(); };
  const record = (name,n) => (out.samples[name] ||= []).push(+n.toFixed(2));
  const report = async done => { out.complete = !!done && !out.error; await invoke('bench_report',{value:out,done}); };
  const markError = e => { if(out.errors.length<12) out.errors.push(String(e?.stack||e).slice(0,700)); };
  window.addEventListener('error',e=>markError(e.error||e.message));
  window.addEventListener('unhandledrejection',e=>markError(e.reason));
  if (window.PerformanceObserver && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    new PerformanceObserver(entries=>{for (const e of entries.getEntries()) out.longTasks.push([Math.round(e.startTime),Math.round(e.duration)]);})
      .observe({type:'longtask', buffered:true});
  }
  const wait = async (cb,name,timeout=25000) => {
    const start = now();
    while(!cb()) {
      if (now()-start>timeout) throw Error('timeout: '+name);
      await sleep(15);
    }
  };
  const open = async file => {
    const path = cfg.root+'\\'+file;
    await SF.bench.openFile(path);
    if(SF.bench.current.path!==path) throw Error('Did not open '+file);
  };
  const capture = async name => { await paint(); await sleep(300); await measure('shot-'+name); };
  const time = async (name,fn) => {
    const start = now(); const ret = await fn(); record(name,now()-start); return ret;
  };
  const checkpoint = async name => {
    const snap = {name, ms:elapsed(), elements:document.getElementsByTagName('*').length};
    for(const key of ['heap','dom','metrics']) {
      try {snap[key]=await measure(key);} catch(err) {snap[key]=String(err);}
    }
    out.steps.push(snap); await report(false);
  };
  const frames = async (name,task) => {
    let active=true, last=0;
    function onFrame(ts){ if (!active) return; if(last)record(name+'.frame',ts-last); last=ts; requestAnimationFrame(onFrame); }
    requestAnimationFrame(onFrame);
    try { await paint(); await task(); await paint(); } finally { active=false; }
  };
  window.addEventListener('DOMContentLoaded',()=>stage('dom'));
  window.addEventListener('load',async ()=>{
    try {
      stage('load');
      out.window=[innerWidth,innerHeight,devicePixelRatio];
      await report(false);
      await wait(()=>window.SF?.dock?.isActive() && SF.appActions?.getWorkspaceRoot(), 'dock + workspace');
      stage('ready');
      out.initial = {tabs:SF.bench.tabs.length, theme:document.documentElement.dataset.theme, root:SF.appActions.getWorkspaceRoot()===cfg.root};
      if (!out.initial.root) throw Error('Unexpected workspace');
      await wait(()=>!$('#boot-splash') || getComputedStyle($('#boot-splash')).pointerEvents==='none','interactive');
      await paint();
      stage('interactive');
      out.paint=performance.getEntriesByType('paint').map(p=>[p.name,Math.round(p.startTime)]);
      out.resources=performance.getEntriesByType('resource').filter(e=>e.initiatorType==='script')
        .map(e=>[e.name.split('/').pop(),Math.round(e.startTime),Math.round(e.duration),e.decodedBodySize]);
      await measure('enable').catch(markError);
      await checkpoint('boot');
      await run();
      await sleep(180);
      await checkpoint('end');
    } catch(err) {out.error=String(err?.stack||err);markError(err);}
    finally { await report(true); }
  });
  async function features() {
    const loaded=p=>performance.getEntriesByType('resource').filter(x=>x.name.endsWith(p)).length;
    const requireOk=(value,label)=>{ if (!value) throw Error(label); (out.passed ||= []).push(label); };
    if ($('#dw-libraries')) requireOk(SF.features, 'library loader registered');
    if (SF.features) {
      requireOk(['mermaid.min.js','vendor/wavedrom.js','vendor/citeproc.js','vendor/xterm/xterm.js'].every(p=>!loaded(p)),'deferred off initial path');
    }
    const source=['```mermaid','flowchart LR','IN --> FIFO --> OUT','```','','```wavedrom',
      '{"signal":[{"name":"clk","wave":"p...."}]}','```'].join('\n');
    const html=await time('features.diagrams',()=>SF.markdown.renderAsync(source));
    const holder=document.createElement('div');
    holder.innerHTML=html;
    requireOk(holder.querySelector('figure.sf-mermaid svg'),'Mermaid rendered');
    requireOk(holder.querySelector('figure.sf-wavedrom svg'),'WaveDrom rendered');
    if (SF.features) {
      await time('features.terminal',()=>Promise.all([SF.features.load('terminal'),SF.features.load('terminal')]));
      await time('features.cite',()=>SF.features.load('cite'));
      await time('features.graph',()=>SF.features.load('graph'));
    }
    requireOk(window.Terminal && window.CSL?.Engine && window.PIXI?.Application,'terminal, citeproc and renderer ready');
    out.libraries=['mermaid.min.js','vendor/wavedrom.js','vendor/citeproc.js','vendor/xterm/xterm.js'].map(p=>[p,loaded(p),Array.from(document.scripts).filter(s=>s.src.endsWith(p)).length]);
    requireOk(out.libraries.every(([,requests,tags])=>tags===1 && requests===1),'one script per feature');
    SF.applyTheme('workbench-light');
    await capture('light');
  }
  async function panels() {
    SF.panelBg.setPreset('graph');
    SF.panelBg.saveFromSettings();
    SF.panelBg.cancelDraft();
    await sleep(500);
    let writes=0, duplicates=0;
    const observer = new MutationObserver(list=>{
      for(const r of list) {
        if(!r.target.matches('#dock-root,.dock-host.dock-pane'))continue;
        if(!['data-sf-panel-transparency','data-sf-bg-kind','data-sf-preset','class','style'].includes(r.attributeName))continue;
        writes++;
        if(r.oldValue===r.target.getAttribute(r.attributeName))duplicates++;
      }
    });
    observer.observe($('#dock-root'),{subtree:true,attributes:true,attributeOldValue:true});
    await frames('switch',async()=>{
      for(let i=0;i<40;i++) {
        const id=['outline','files','terms','annot','figures'][i%5];
        const t=now();
        if (!SF.dock.openPanel(id)) throw Error('Panel unavailable: '+id);
        record('switch.sync',now()-t);
        await paint();
        record('switch.paint',now()-t);
        await sleep(32);
      }
    });
    observer.disconnect();
    out.panel={writes,duplicates,panes:$$('.sf-panel-surface').length,stats:SF.dock.stats()};
    await checkpoint('switched');
    await resize();
  }
  async function resize() {
    const root=$('#dock-root');
    const saved=root.style.width;
    const width=root.clientWidth;
    await frames('resize',async()=>{
      for(let i=0;i<60;i++) {
        root.style.width=(width-Math.round(160*Math.sin(i/60*Math.PI)))+'px';
        window.dispatchEvent(new Event('resize'));
        await next();
      }
      root.style.width=saved;
      window.dispatchEvent(new Event('resize'));
    });
    await sleep(500);
  }
  async function pdf() {
    const layer = '.viewer-pdf-layer:not(.hidden) ';
    const ready = () => $(layer+'.pdfv-canvas')?.width > 20;
    const sheets=['Routing.pdf','IO.pdf','Power.pdf'];
    for(const file of sheets) {
      await time('pdf.first',async()=>{await open(file);await wait(ready,file,60000);await paint();});
      await checkpoint(file);
    }
    await frames('pdf.tabs',async()=>{
      for(let i=0;i<18;i++) {
        await time('pdf.switch',async()=>{await open(sheets[i%3]);await wait(ready,'resume');await paint();});
        await sleep(50);
      }
    });
    await open('Routing.pdf');
    await wait(ready,'routing');
    await frames('pdf.zoom',async()=>{
      for(let i=0;i<12;i++) {
        const btn=$(layer+'.pdfv-btn[title="'+(i%2?'缩小':'放大')+'"]');
        await time('pdf.zoom.response',async()=>{btn.click();await paint();});
        await sleep(140);
      }
    });
    await resize();
    const scroller=$(layer+'.pdfv-scroll');
    await frames('pdf.scroll',async()=>{
      for(let i=0;i<80;i++){scroller.scrollTop+=96;await next();}
    });
    await checkpoint('loaded');
    for(const file of sheets) await SF.bench.closeTab(cfg.root+'\\'+file);
    await sleep(1500);
    await checkpoint('closed');
  }
  async function markdown(file) {
    await SF.bench.setView('split');
    await time('md.load',async()=>{await open(file);await SF.bench.setView('split');await paint();});
    await checkpoint('loaded');
    const area=$('#source');
    const original=area.value;
    const pos=original.indexOf('通道 1 ');
    if(pos===-1) throw Error('missing fixture');
    const edit = value => {
      const t = now();
      area.setRangeText(value,pos,pos,'end');
      const t2 = now();
      area.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));
      record('md.change',t2-t);
      record('md.handle',now()-t2);
    };
    area.focus();
    try {
      await frames('md.keys',async()=>{
        for(let i=0;i<30;i++) {
          const t=now();
          edit('X');
          record('md.input',now()-t);
          await next();
          record('md.frameResponse',now()-t);
          await sleep(24);
        }
      });
      await wait(()=>$('#preview').textContent.includes('X'.repeat(30)),'settle preview',90000);
      await paint();
      for(let i=0;i<5;i++){
        const key='Q'+i+'-';
        await time('md.settle',async()=>{
          edit(key);
          try {
            await wait(()=>$('#preview').textContent.includes(key),'preview changed',14000);
          } catch(err) {
            out.missing = {key, source:area.value.slice(pos,pos+65), current:SF.bench.current.md.slice(pos,pos+65),
              preview:$('#preview').textContent.slice(0,210)};
            throw err;
          }
          await paint();
        });
      }
      const expected='Q4-Q3-Q2-Q1-Q0-'+'X'.repeat(30);
      if (![area.value,SF.bench.current.md,$('#preview').textContent].every(s=>s.includes(expected))) {
        throw Error('Sequential edits not fully retained');
      }
      await SF.bench.saveNow(true);
      if (!(await SF.api.readDoc(SF.bench.current.path)).includes(expected)) throw Error('Disk missed latest edits');
      out.retained=true;
    } finally {
      area.value=original;
      area.dispatchEvent(new InputEvent('input',{bubbles:true}));
      await SF.bench.saveNow(true);
    }
    await sleep(1200);
    await checkpoint('edited');
  }
  async function storage() {
    await SF.bench.setView('split');
    const area=$('#source'), owner=SF.bench.current;
    const path=owner.path, original=area.value;
    const api=SF.api, save=api.writeDoc, read=api.readDoc, signature=api.docSignature;
    const edit=text=>{
      area.value=text;
      area.dispatchEvent(new InputEvent('input',{bubbles:true}));
    };
    const assert=(test,n)=>{if(!test) throw Error(n); (out.passed ||= []).push(n);};
    const dirty=()=>SF.bench.findTab(path)?.dirty;
    if(cfg.scenario==='journal') {
      edit(original+'\nRETAIN THIS LOCAL DRAFT');
      await SF.localDrafts.flush();
      assert(!(await read(path)).includes('RETAIN THIS LOCAL DRAFT'),'draft is separate from document');
      return;
    }
    if(cfg.scenario==='recovered') {
      assert(original.endsWith('RETAIN THIS LOCAL DRAFT') && dirty(),'draft recovered on next launch');
      assert(!(await read(path)).includes('RETAIN THIS LOCAL DRAFT'),'restoration did not write disk');
      await SF.bench.saveNow(true);
      assert((await read(path)).includes('RETAIN THIS LOCAL DRAFT') && !dirty(),'explicit draft save');
      return;
    }
    let release;
    api.writeDoc=async(...args)=>{await new Promise(r=>release=r);return save(...args);};
    edit(original+'one');
    const first=SF.bench.saveNow(false);
    await wait(()=>release,'pending write');
    edit(original+'two');
    api.writeDoc=save;
    release(); await first;
    assert(dirty() && area.value.endsWith('two') && owner.savedMd.endsWith('one'),'older save leaves new edit dirty');
    await SF.bench.saveNow(false);
    assert((await read(path)).endsWith('two') && !dirty(),'new version committed');
    api.writeDoc=async()=>{throw Error('simulated write failure');};
    edit(original+'three');
    await SF.bench.closeTab(path);
    assert(SF.bench.current===owner && dirty() && area.value.endsWith('three'),'failed save blocks close');
    await SF.bench.openFile(cfg.root+'\\Excerpt.md');
    assert(SF.bench.current===owner && dirty(),'failed save blocks switch');
    api.writeDoc=save;
    await SF.bench.saveNow(true);
    // A completed read for an old path must not alter a newly selected document.
    if (SF.bench.pollDocSignature) {
      let releaseRead;
      owner.watchSignature=1;
      api.docSignature=async()=>2;
      api.readDoc=async p=>p===path?new Promise(r=>{releaseRead=r;}):read(p);
      const pending=SF.bench.pollDocSignature();
      await wait(()=>releaseRead,'file watcher',3000);
      api.readDoc=read;
      api.docSignature=signature;
      await open('Excerpt.md');
      releaseRead('stale old document');
      await pending;
      assert(!area.value.includes('stale old document') && !SF.bench.current.md.includes('stale old document'),'late poll isolated by tab');
      await open('Atlas.md');
    }
    const external=original+'external';
    edit(original+'local');
    await save(path,external);
    await SF.bench.saveNow(false);
    assert((await read(path))===external && dirty() && area.value.endsWith('local'),'conflict retains both versions');
    const confirm=window.confirm;
    window.confirm=()=>false;
    await SF.bench.saveNow(true);
    assert((await read(path))===external && dirty(),'manual conflict cancellation');
    window.confirm=msg=>msg.includes('备份');
    await SF.bench.saveNow(true);
    window.confirm=confirm;
    assert((await read(path)).endsWith('local') && !dirty(),'manual save with backup');
    edit(original);
    await SF.bench.saveNow(true);
  }
  async function maps() {
    const groups=Array.from({length:5000},(_,i)=>({name:'P'+i,base:'0x'+(0x40000000+i*4096).toString(16),
      width:32,tables:[{name:'IO',registers:Array.from({length:8},(_,n)=>({name:'DATA'+n,offset:n*4,width:32}))}]}));
    for(let i=0;i<10;i++) {
      await time('map.5000',()=>{out.registers=SF.regmapMap.buildAddressMap(groups).registerCount;});
      await next();
    }
    const graph=SF.bench.kb;
    SF.dock.openPanel('kb');
    await sleep(600);
    const paths=Array.from({length:1200},(_,i)=>cfg.root+'\\Channels\\bank-'+String(i%24).padStart(3,'0')+'\\ch-'+String(i).padStart(3,'0')+'.md');
    await time('graph.add',async()=>{await graph.addFileNodes(paths);await paint();});
    out.graph=graph.perfStats();
    await frames('graph.redraw',async()=>{
      for(let i=0;i<24;i++){graph.resetView();await next();}
    });
    await checkpoint('graph');
  }
  async function search() {
    out.results=[];
    for(const q of ['ADC_DATA_1199','missing_signal_3018','ADC_DATA_1093','SYS_RST_N','missing_signal_3018']) {
      const r=await time('search',()=>SF.workspaceSearch.search(q));
      out.results.push([q,r.total,r.filesScanned,r.truncated]);
    }
  }
  async function run() {
    if(cfg.scenario==='startup') return;
    if(cfg.scenario==='restore') {
      await wait(()=>SF.bench.current.path?.endsWith('Atlas.md') && $('#doc h1'), 'restore');
      await paint(); stage('restored'); return;
    }
    await time('open.atlas',()=>open('Atlas.md'));
    await paint();
    if(cfg.scenario==='seed') return;
    if(cfg.scenario==='smoke') {
      out.sanity={text:$('#doc').textContent.length,dock:SF.dock.stats(),count:SF.dock.panelList().length};
      await capture('atlas');
      return;
    }
    switch(cfg.scenario) {
      case 'storage': case 'journal': case 'recovered': return storage();
      case 'features': return features();
      case 'panels': return panels();
      case 'pdf': return pdf();
      case 'md': return markdown('Design.md');
      case 'excerpt': return markdown('Excerpt.md');
      case 'maps': return maps();
      case 'search': return search();
    }
    throw new Error('Unknown scenario '+cfg.scenario);
  }
})();
