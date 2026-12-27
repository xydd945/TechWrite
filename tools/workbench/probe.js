// This script is injected by the isolated test app only, before the page loads.
(() => {
  'use strict';
  const cfg = window.__benchConfig;
  if (cfg.scenario==='brandlight') localStorage.setItem('sf-desk-theme','workbench-light');
  if (cfg.scenario==='hdlcompat') {
    localStorage.setItem('sf-hdl-settings',JSON.stringify({samples:300,device:'xc7',project:[
      {path:'capture.sv',name:'capture.sv'},{name:'stored.v',text:'module retained; endmodule',virtual:true}
    ]}));
  }
  if (cfg.scenario === 'recovered') window.confirm = msg=>msg.includes('本地草稿');
  if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(2048);
  const now = () => performance.now();
  const observed=[];
  if(cfg.scenario==='paneltrace'){
    const Base=window.ResizeObserver,recent=[];
    window.ResizeObserver=class extends Base{
      constructor(callback){
        const site=(new Error()).stack.split('\n').slice(2,4).join(' ').replaceAll(/https?:\/\/tauri.localhost\//g,'');
        super((changes,self)=>{
          recent.push([Math.round(now()),site,changes.slice(0,4).map(c=>[c.target.id||c.target.className,c.contentRect.width,c.contentRect.height])]);
          if(recent.length>40)recent.shift();
          callback(changes,self);
        });
      }
    };
    window.addEventListener('error',()=>{out.resizeTrace=recent.slice();out.atAction=out.actions?.at(-1);});
  }
  if (['sashsweep','sashprofile','mdprofile','graphprofile','graphtrace','graphphysics'].includes(cfg.scenario) || cfg.scenario.startsWith('graphswitch')) {
    function wrap(name,fn) {
      if(typeof fn!=='function') return fn;
      return function() {
        const start=now();
        try {return fn.apply(this,arguments);}
        finally {
          if(now()-start>15) observed.push([name+' '+(fn.name||String(fn).slice(0,84)),Math.round(start),Math.round(now()-start)]);
        }
      };
    }
    window.__graphBench=(name,fn)=>function(){
      const start=now();
      try {return fn.apply(this,arguments);} finally {
        if(now()-start>=1) observed.push([name,Math.round(start),+(now()-start).toFixed(1)]);
      }
    };
    for (const type of ['ResizeObserver','MutationObserver','IntersectionObserver']) {
      const Base=window[type];
      window[type]=class extends Base {constructor(fn,opts){super(wrap(type,fn),opts);}};
    }
    for (const key of ['setTimeout','requestAnimationFrame','requestIdleCallback']) {
      const fn=window[key];
      window[key]=(callback,...args)=>fn.call(window,wrap(key,callback),...args);
    }
  }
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
  window.addEventListener('DOMContentLoaded',()=>{
    stage('dom');
    if (cfg.scenario.startsWith('session')) {
      const read=SF.api.readDoc;
      out.reads=0;
      SF.api.readDoc=function(...args){out.reads++;return read(...args);};
    }
    if (!['brand','brandlight'].includes(cfg.scenario)) return;
    // Keep the real overlay visible just long enough for the WebView capture.
    // This visual-only profile is intentionally excluded from startup timings.
    SF.shellReady=Promise.all([SF.shellReady,(async()=>{
      await $('#boot-splash img').decode();
      await capture('boot');
    })().catch(markError)]);
  },true);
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
  async function pdfLife() {
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    const path=name=>cfg.root+'\\'+name+'.pdf';
    const get=name=>SF.bench.findTab(path(name))?.viewerLayer?.__viewer;
    const visual=async name=>{
      await open(name+'.pdf');
      await wait(()=>get(name)?.el.querySelector('.pdfv-canvas')?.width>20,'paint '+name);
      check(get(name)===SF.bench.viewer && get(name).stats().worker,'active binding '+name);
    };
    await visual('Routing');
    const view=get('Routing');
    await wait(()=>view.el.querySelector('.textLayer'),'text layer');
    const text=view.el.querySelector('.textLayer');
    view.el.querySelector('.pdfv-btn[title="放大"]').click();
    await sleep(380);
    check(text.isConnected && text===view.el.querySelector('.textLayer'),'zoom retains selection surface');
    let latest, events=[];
    view.onResultsChanged=r=>{latest=r;events.push([r.query,r.count,r.scanned]);};
    view.search('D76800',{});
    view.search('ADC_CLK|SPI_MOSI',{regex:true});
    await time('pdf.searchFull',()=>wait(()=>latest && !latest.pending,'full query',60000));
    check(latest.count===30720 && !latest.error,'all 30720 matches');
    check(events.length>=2 && events.every(v=>v[0]==='ADC_CLK|SPI_MOSI'),'progress, stale query cancelled');
    latest=null;
    await time('pdf.searchWarm',async()=>{
      view.search('D76800',{wholeWord:true});
      await wait(()=>latest && !latest.pending,'last page query');
      await wait(()=>view.el.querySelector('[data-page="128"] .pdf-hit.current'),'last page highlight');
    });
    check(latest.count===1 && view.getPage()===128,'jump to evicted geometry');
    const scale=view.getScale();
    await checkpoint('full-index');
    view.clear();
    await visual('IO');
    check(view.stats().paused,'hidden viewer suspended');
    await visual('Routing');
    check(view===get('Routing')&&view.getPage()===128 && view.getScale()===scale,'warm tab restored');
    for (const name of ['Power','Atlas','IO','Analog']) await visual(name);
    const large=get('Analog');
    await wait(()=>SF.pdfWorkers.stats().queue===0,'size discovery');
    large.goToPage(320);
    await wait(()=>large.el.querySelector('[data-page="320"] .pdfv-canvas'),'last sheet');
    check(large.stats().mounted<=5 && large.getPage()===320,'lazy shells across 320 pages');
    check(!get('Routing') && SF.pdfWorkers.stats().documents===4,'LRU evicts background engines');
    await visual('Routing');
    const cold=get('Routing');
    await wait(()=>cold.getPage()===128,'cold restore');
    check(cold!==view && cold.getScale()===scale && cold.canGoBack(),'cold page, scale, history restored');
    check(SF.pdfWorkers.stats().workers<=2,'bounded worker count');
    await checkpoint('five-open');
    await SF.bench.closeAllTabs();
    check(!SF.pdfWorkers.stats().documents && !SF.pdfWorkers.stats().workers && !$('.pdf-viewer'),'final release');
    await measure('collect');
    await checkpoint('closed-gc');
  }
  async function pdfParity() {
    const url=SF.api.convertFileSrc(cfg.root+'\\Routing.pdf');
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    const engine=SF.pdfMuPdf;
    const jobs=[engine.openLocal({url}),engine.open({url})];
    try {
      const [a,b]=await Promise.all(jobs.map(t=>t.promise));
      check(b.worker===true && a.numPages===b.numPages,'worker document');
      out.docBytes=b.byteLength;
      const compare=async (name,run)=> {
        const [left,right]=await Promise.all([run(a),run(b)]);
        check(JSON.stringify(left)===JSON.stringify(right),name);
      };
      await compare('outline',doc=>doc.getOutline());
      await compare('mixed page sizes',async doc=>(await doc.getPageSizes()).map(s=>[s?.width,s?.height]));
      for(const n of [1,64,128]){
        const pages=await Promise.all([a.getPage(n),b.getPage(n)]);
        await compare('text and glyph positions '+n,async doc=>(await doc.getPage(n)).getTextContent());
        await compare('annotations '+n,async doc=>(await doc.getPage(n)).getAnnotations());
        for(const region of [null,{x:143.25,y:90,width:141.5,height:86.5}]) {
          const images=await Promise.all(pages.map(async page=>{
            let image;
            const viewport=page.getViewport({scale:region?3.21:.63});
            await page.render({viewport,region,transform:[1.5,0,0,1.5,0,0],canvasContext:{putImageData:v=>image=v}}).promise;
            return image;
          }));
          const [a0,b0]=images;
          check(a0.width===b0.width && a0.height===b0.height && a0.data.every((v,i)=>v===b0.data[i]),'pixel match '+n+(region?' tile':' full'));
        }
      }
      const page=await b.getPage(2);
      let written=false;
      const task=page.render({viewport:page.getViewport({scale:1}),canvasContext:{putImageData(){written=true;}}});
      task.cancel();
      check(await task.promise.then(()=>false,error=>error.name==='RenderingCancelledException') && !written,'cancelled pixels never committed');
    } finally {jobs.forEach(job=>job.destroy());}
    check(SF.pdfWorkers.stats().documents===0 && SF.pdfWorkers.stats().workers===0,'last document releases workers');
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
  async function editor() {
    await SF.bench.setView('split');
    const area=$('#source'), first=area.value, editor=area.editor;
    const check=(result,label)=>{if(!result)throw Error(label);(out.passed ||= []).push(label);};
    check(editor && $('.cm-editor'), 'editor active');
    await capture('split');
    const pos=first.indexOf('Atlas');
    area.focus(); area.setSelectionRange(pos,pos);
    await measure('insert');
    await wait(()=>area.value!==first,'native input',3500);
    check(area.value===first.slice(0,pos)+'Y'+first.slice(pos) && SF.bench.current.md===area.value,'native text event');
    editor.undo(); check(area.value===first,'undo');
    editor.redo(); check(area.value!==first,'redo');
    await open('Excerpt.md');
    check(area.value.includes('通道 1 ')&&!area.value.includes('YAtlas'),'different editor content');
    await open('Atlas.md');
    editor.undo(); check(area.value===first,'tab-local undo history');
    const target=SF.find.textareaTarget(area);
    const found=target.search('Atlas',{});
    check(found.count>0,'find with source focus');
    target.reveal(0);
    check(area.value.slice(area.selectionStart,area.selectionEnd)==='Atlas','find selects exact span');
    area.setRangeText('图谱😀',area.selectionStart,area.selectionEnd,'select');
    area.dispatchEvent(new Event('input',{bubbles:true}));
    check(area.value.slice(area.selectionStart,area.selectionEnd)==='图谱😀','UTF-16 selection');
    editor.undo(); check(area.value===first,'undo replace');
    await SF.bench.saveNow(true);
  }
  async function markdown(file) {
    await SF.bench.setView('split');
    await time('md.load',async()=>{await open(file);await SF.bench.setView('split');await paint();});
    await checkpoint('loaded');
    const area=$('#source');
    const original=area.value;
    out.editor={virtual:!!area.editor,lines:area.editor?.lines,rendered:$$('.cm-line').length};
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
      if(cfg.scenario!=='mdburst')for(let i=0;i<5;i++){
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
      const expected=(cfg.scenario==='mdburst'?'':'Q4-Q3-Q2-Q1-Q0-')+'X'.repeat(30);
      if (![area.value,SF.bench.current.md,$('#preview').textContent].every(s=>s.includes(expected))) {
        throw Error('Sequential edits not fully retained');
      }
      await SF.bench.saveNow(true);
      if (!(await SF.api.readDoc(SF.bench.current.path)).includes(expected)) throw Error('Disk missed latest edits');
      out.retained=true;
      out.preview=SF.previewIndex?.stats();
    } finally {
      area.value=original;
      area.dispatchEvent(new InputEvent('input',{bubbles:true}));
      await SF.bench.saveNow(true);
    }
    await sleep(1200);
    await checkpoint('edited');
  }
  async function tabRace() {
    const check=(result,label)=>{if(!result)throw Error(label);(out.passed ||= []).push(label);};
    await SF.bench.setView('split');
    const api=SF.api, area=$('#source'), original=area.value, path=SF.bench.current.path;
    const read=api.readDoc, render=api.renderMarkdown;
    const excerpt=cfg.root+'\\Excerpt.md';
    let unblock, rendered;
    try {
      api.readDoc=p=>p===excerpt?new Promise(r=>unblock=r):read(p);
      const pending=SF.bench.openFile(excerpt);
      await wait(()=>unblock,'slow open');
      await open('Atlas.md');
      unblock(await read(excerpt));
      await pending;
      check(SF.bench.current.path===path && area.value===original,'slow open preserves selection');
      api.readDoc=read;
      api.renderMarkdown=async text=>{
        if (text.length>150000) await new Promise(r=>rendered=r);
        return render(text);
      };
      const pendingRender=SF.bench.openFile(cfg.root+'\\Design.md');
      await wait(()=>rendered,'delayed preview');
      await open('Atlas.md');
      rendered();
      await pendingRender;
      api.renderMarkdown=render;
      await SF.bench.closeTab(cfg.root+'\\Design.md');
      check(area.value===original && !area.inert && $('#preview h1').textContent.includes('Atlas'),'late render isolated');
      await open('Excerpt.md');
      const excerptText=area.value;
      const first=$('#preview h2');
      await SF.bench.closeTab(SF.bench.current.path);
      check(area.value===original && !area.inert && !$('#preview').contains(first),'closed tab released');
      await open('Excerpt.md');
      check(area.value===excerptText,'reopen has exact source');
      const body=$('#preview h2');
      await open('Atlas.md');
      await open('Excerpt.md');
      check(body===$('#preview h2') && $$('#preview h1').length===1,'non-duplicate cache restore');
      const before=SF.previewIndex.stats().patched;
      let pos=area.value.indexOf('通道 1 ');
      pos=area.value.indexOf('\n\n',pos)+2;
      area.setRangeText('ABC',pos,pos,'end');
      area.dispatchEvent(new Event('input',{bubbles:true}));
      await wait(()=>$('#preview').textContent.includes('ABC'),'preview after cache');
      check(SF.previewIndex.stats().patched===before+1,'section index survives tab switches');
      area.editor.undo();
      check(area.value===excerptText,'history after cache restore');
      await SF.bench.saveNow(false);
      await SF.bench.closeAllTabs();
      check(!area.value && !$('#doc').firstChild && !$('#preview').firstChild,'close all releases views');
    } finally {api.readDoc=read;api.renderMarkdown=render;}
  }
  async function storage() {
    await SF.bench.setView('split');
    const area=$('#source'), owner=SF.bench.current;
    const path=owner.path, original=area.value;
    const api=SF.api, save=api.writeDoc, read=api.readDoc, signature=api.docSignature;
    // Saving Atlas.md can enqueue other writes (e.g. collaboration metadata).
    // Inject delays/failures only on this document, never on the sidecar.
    const intercept=fn=> (...args)=>args[0]===path?fn(...args):save(...args);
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
    if(cfg.scenario==='savekey') {
      const realToast=SF.toast,seen=[];
      SF.toast=msg=>{seen.push(msg);return realToast(msg);};
      const submit=async()=>{
        document.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,cancelable:true,bubbles:true}));
        await paint();
      };
      try {
        let release;
        api.writeDoc=intercept(async(...args)=>{await new Promise(r=>release=r);return save(...args);});
        edit(original+'deferred');
        await submit();
        assert(!!release&&dirty()&&!seen.includes('已保存'),'no success before write completes');
        release();await wait(()=>seen.includes('已保存'),'confirmation');
        assert(!dirty()&&(await read(path)).endsWith('deferred'),'confirmation after successful write');
        seen.length=0;
        api.writeDoc=intercept(async()=>{throw Error('simulated write failure');});
        edit(original+'fail');
        await submit();
        await wait(()=>seen.some(m=>m.startsWith('保存失败')),'failure toast');
        assert(!seen.includes('已保存')&&dirty()&&(await read(path)).endsWith('deferred'),'failure never reports success');
        seen.length=0;release=null;
        api.writeDoc=intercept(async(...args)=>{await new Promise(r=>release=r);return save(...args);});
        edit(original+'earlier');
        await submit();
        edit(original+'later');
        api.writeDoc=save;
        release();
        await wait(()=>!owner.pendingSave,'save drain');
        assert(!seen.includes('已保存')&&dirty()&&area.value.endsWith('later'),'late save does not acknowledge next edit');
        await submit();
        await wait(()=>seen.includes('已保存'),'final confirmation');
        assert((await read(path)).endsWith('later'),'next save is current');
      } finally {api.writeDoc=save;SF.toast=realToast;}
      return;
    }
    let release;
    api.writeDoc=intercept(async(...args)=>{await new Promise(r=>release=r);return save(...args);});
    edit(original+'one');
    const first=SF.bench.saveNow(false);
    await wait(()=>release,'pending write');
    edit(original+'two');
    api.writeDoc=save;
    release(); await first;
    assert(dirty() && area.value.endsWith('two') && owner.savedMd.endsWith('one'),'older save leaves new edit dirty');
    await SF.bench.saveNow(false);
    assert((await read(path)).endsWith('two') && !dirty(),'new version committed');
    api.writeDoc=intercept(async()=>{throw Error('simulated write failure');});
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
      if(SF.workspaceIndex && (r.error || (q==='ADC_DATA_1199' && r.total!==1))) throw Error(r.error||'Missing late result');
    }
  }
  async function pdfLabels() {
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    const panel=SF.schematicOutline;
    const state=()=>panel.stats();
    const click=id=>$('#sheet-'+id).click();
    const fail=()=>{if(state().error||$('#sheet-warning').textContent)throw Error($('#sheet-warning').textContent||state().error);};
    const until=(f,desc)=>wait(()=>{fail();return f();},desc);
    const filter=async(q,matches)=>{
      const field=$('#sheet-search');
      await time('labels.filter',async()=>{
        field.value=q;field.dispatchEvent(new Event('input',{bubbles:true}));
        await until(()=>state().matchCount===matches && (!matches||$('.sheet-jump em')?.textContent===q.replace(/^=/,'')),'filter '+q);
      });
    };
    await open('Routing.pdf');
    SF.dock.openPanel('outline');
    await wait(()=>SF.bench.viewer?.getDocument() && $('[data-sheet="labels"]'),'setup');
    $('[data-sheet="labels"]').click();
    await until(()=>state().ready,'ready');
    if(state().done) {
      click('clear');
      await until(()=>state().ready&&!state().done,'clear');
    }
    await frames('labels.scan',async()=>{
      click('scan');
      await until(()=>state().done>=4,'page 4');
      click('scan');
      await until(()=>!state().running&&!state().settling,'pause');
      const d=state().done;
      await sleep(100);
      check(d>=4&&d<128&&state().done===d,'pause stops after committed page');
      $('[data-sheet="bookmarks"]').click();
      check($('#sheet-panel').hidden,'native outline retained');
      $('[data-sheet="labels"]').click();
      await until(()=>state().ready,'partial cache');
      check(state().done===d,'partial cache restored');
      out.pausedAt=d;
      await time('labels.resume',async()=>{
        click('scan');
        await until(()=>state().done===128&&!state().running,'complete');
      });
    });
    out.labels=state();
    await until(()=>state().matchCount===153600,'all labels indexed');
    check(state().total===153600,'full drawing');
    check($$('.sheet-row').length<100,'virtualized results');
    $('#sheet-results').scrollTop=$('#sheet-results').scrollHeight;
    await sleep(180);
    out.lastRows=[$('#sheet-results').clientHeight,$('#sheet-results').scrollHeight,$('#sheet-results').scrollTop,
      $$('.sheet-row').map(e=>[e.getAttribute('aria-posinset'),e.textContent])];
    await capture('bottom');
    check(+$$('.sheet-row').at(-1)?.getAttribute('aria-posinset')===153728,'last virtual row');
    if($('#sheet-results').inert) throw Error('list remains disabled');
    await filter('=D76800',1);
    $('.sheet-jump').click();
    await until(()=>SF.bench.viewer.getPage()===128 && $('.pdfv-jump-frame')?.dataset.page==='128','jump to last part');
    await paint();
    check($('.pdfv-jump-frame').getBoundingClientRect().width>20,'highlight bounds');
    $('.sheet-row .sheet-icon').click();
    $('#sheet-name').value='D76800_REVIEW';
    $('#sheet-edit').requestSubmit();
    await until(()=>state().edited===1&&state().matchCount===0,'rename');
    await filter('=D76800_REVIEW',1);
    await open('Atlas.md');
    check($('#sheet-tabs').hidden && $('#sheet-panel').hidden,'markdown outline unaffected');
    await open('Routing.pdf');
    await time('labels.warm',async()=>{
      $('[data-sheet="labels"]').click();
      await until(()=>state().ready&&state().done===128,'complete cache');
    });
    check(state().edited===1,'persistent correction');
    const linked=await SF.workspaceSearch.search('D76800_REVIEW',{mode:'symbol',filter:'label'});
    check(linked.total===1&&linked.files[0].matches[0].page===128,'corrected label in workspace index');
    await filter('=D76800_REVIEW',1);
    $('.sheet-row .sheet-icon').click();
    click('ignore');
    await until(()=>state().matchCount===0,'hidden');
    $('[data-mode="edits"]').click();
    await until(()=>$('.sheet-row.is-ignored'),'show ignored');
    $('.sheet-row .sheet-icon').click();
    click('reset');
    await until(()=>!state().edited,'reset');
    $('[data-mode="cross"]').click();
    await filter('=ADC_CLK',15360);
    check($('.sheet-group').textContent.includes('128 页'),'same net across 128 sheets');
    check(state().length===129 && $('.sheet-copies').textContent==='×120','group by sheet');
    $('.sheet-copies').click();
    await until(()=>state().length===121&&state().matchCount===120,'sheet occurrences');
    click('scope');
    await until(()=>state().length===129,'back to all sheets');
    click('fold');
    await until(()=>state().length===1&&!$('.sheet-jump'),'collapsed');
    click('fold');
    await until(()=>!!$('.sheet-jump'),'expanded');
    await capture('labels');
    await checkpoint('labels');
    await SF.bench.closeAllTabs();
  }
  async function ocr() {
    // Image-only original test chart. All words are pixels inside one JPEG.
    const c=document.createElement('canvas');
    c.width=1600;c.height=900;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle='#121921';ctx.font='bold 64px Arial';
    const items=[['R128',114,150],['C105',860,160],['R315',116,515],['CLK',862,530]];
    for(const [text,x,y] of items) ctx.fillText(text,x,y);
    ctx.strokeStyle='#14735a';ctx.lineWidth=4;
    for(const [_,x,y] of items) {
      ctx.strokeRect(x+45,y+78,178,60);
      ctx.beginPath();ctx.moveTo(x-46,y+108);ctx.lineTo(x+45,y+108);
      ctx.moveTo(x+223,y+108);ctx.lineTo(x+310,y+108);ctx.stroke();
    }
    const jpg=atob(c.toDataURL('image/jpeg',.99).split(',')[1]);
    const cmd='q 384 0 0 216 0 0 cm /Im0 Do Q\n';
    const parts=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 4 0 R >> >> /MediaBox [0 0 384 216] /Contents 5 0 R >>',
      '<< /Type /XObject /Subtype /Image /Width 1600 /Height 900 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpg.length+' >>\nstream\n'+jpg+'\nendstream',
      '<< /Length '+cmd.length+' >>\nstream\n'+cmd+'endstream'];
    let pdf='%PDF-1.4\n',xref='0000000000 65535 f \n';
    for(let i=0;i<parts.length;i++) {
      xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
      pdf+=(i+1)+' 0 obj\n'+parts[i]+'\nendobj\n';
    }
    pdf+='xref\n0 6\n'+xref+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n';
    const job=SF.pdfMuPdf.open({data:Uint8Array.from(pdf,c=>c.charCodeAt(0))});
    const doc=await job.promise,session=SF.schematicSession.open('ocr.pdf',doc,{persist:false});
    try {
      await session.ready;
      await session.scan(false);
      if(session.stats().total || session.stats().empty!==1) throw Error('not an image-only page');
      await time('labels.ocr',()=>session.scan(true));
      await session.query({});
      const rows=await session.rows(0,50);
      out.ocr=rows.filter(r=>r.slot!=null);
      for(const row of out.ocr) {
        const label=await session.locate(row);
        const pos=items.find(([t])=>t===row.key);
        if(pos && (Math.abs(label.x-pos[1]*.24)>5 || Math.abs(label.y+label.h-pos[2]*.24)>5)) {
          throw Error('OCR geometry '+JSON.stringify(label));
        }
      }
      out.recognized=items.filter(([t])=>out.ocr.some(r=>r.key===t)).length;
      if(out.recognized<3) throw Error('OCR recall '+JSON.stringify(out.ocr));
      if(performance.getEntriesByType('resource').some(r=>r.name.includes('://cdn.'))) throw Error('external resource');
    } finally {session.close();job.destroy();}
  }
  async function ixProfile() {
    const results=out.profile=[];
    const api=SF.api,raw=api.workspaceReadBatch;
    api.workspaceReadBatch=async paths=>time('batch',()=>raw(paths));
    for(const filter of ['document','hdl','pdf','','']) {
      const t=now();
      const r=await time('index.'+(filter||'all'),()=>SF.workspaceSearch.search('ADC_DATA_1199',{filter,progress(data){
        if(data.value||data.page) results.push([filter,data.page||'text',Math.round(now()-t)]);
      }}));
      results.push([filter,'done',r.total,r.filesScanned,r.reused,r.updated,r.skippedFiles,r.indexBytes,r.failure,Math.round(now()-t)]);
    }
  }
  async function indexFlow() {
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    const search=SF.workspaceSearch.search;
    const file=cfg.root+'\\IndexFixture.md';
    const start=now();
    let first;
    const cold=await time('index.cold',()=>search('ADC_DATA_1199',{progress(data){
      if(!first && data.value?.total) first=now()-start;
    }}));
    record('index.firstText',first||now()-start);
    out.index={cold:cold.filesScanned,bytes:cold.indexBytes};
    check(cold.total===1 && cold.filesScanned>1200 && !cold.truncated,'no file cutoff');
    const hot=await time('index.warm',()=>search('ADC_DATA_1199'));
    check(hot.updated===0 && hot.reused===cold.filesScanned,'hot postings');
    const stale=search('missing_signal_3018');
    const abbreviated=await search('ADCD1199',{mode:'fuzzy'});
    check((await stale).cancelled && abbreviated.total===1,'supersession and abbreviation');
    check((await search('[' ,{mode:'regex'})).error,'bad regex');
    check((await search('(?<=ADC_DATA_)1199',{mode:'regex'})).total===1,'lookbehind regex');
    check((await search('LOOPBACK',{filter:'register'})).total>0,'register fields');
    check((await search('通道 1199',{filter:'graph'})).total>0,'knowledge links');
    const many=await search('SYS_RST_N',{filter:'label'});
    check(many.total>20000&&!many.truncated&&many.files[0].matches.length===80,'paged results');
    const last=await search('SYS_RST_N',{filter:'label',offset:many.total-1});
    check(last.files.length===1&&last.files[0].matches[0].page===128,'last result reachable');
    await SF.api.writeTextFile(file,'module_in_doc\n'+'采样信号 0x8F ABC_DEF\n'.repeat(70100)+'END_OF_ENGINEERING_DOC\n');
    const large=await time('index.change',()=>search('END_OF_ENGINEERING_DOC'));
    out.oversize={n:large.total,updated:large.updated,skipped:large.skippedFiles,failure:large.failure,line:large.files[0]?.matches[0]?.line};
    check(large.total===1&&large.updated===1&&large.files[0].matches[0].line===70102,'large file streamed');
    await SF.api.writeTextFile(file,'CLOCK_A\n');
    check((await search('END_OF_ENGINEERING_DOC')).total===0,'old text invalidated');
    await SF.api.deletePath(file);
    check((await search('CLOCK_A',{filter:'document'})).total===0,'deleted file invalidated');
    const clickResult=async(q,mode,filter,match)=>{
      SF.workspaceSearch.open();
      await wait(()=>$('#ws-search-input'),'search dialog');
      const input=$('#ws-search-input');
      input.value=q;
      $('#ws-search [data-mode="'+mode+'"]').click();
      $('#ws-search [data-filter="'+filter+'"]').click();
      await wait(()=>[...document.querySelectorAll('.ws-result-item')].some(b=>b.textContent.includes(match)),'results '+q);
      const item=$$('.ws-result-item').find(b=>b.textContent.includes(match));
      check(item.querySelector('mark'),'match highlighted '+q);
      item.click();
    };
    await clickResult('u_gate','symbol','hdl','u_gate');
    const code=$('#code-source');
    await wait(()=>code.value.slice(code.selectionStart,code.selectionEnd)==='u_gate','code selection',5000);
    check(SF.bench.current.path.endsWith('capture.sv'),'HDL location');
    await clickResult('ADC_DATA_1199','words','document','ADC_DATA_1199');
    const area=$('#source');
    await wait(()=>area.value.slice(area.selectionStart,area.selectionEnd)==='ADC_DATA_1199','source selection',5000);
    check(SF.bench.current.path.endsWith('ch-1199.md'),'Markdown location');
    await clickResult('D76800','symbol','label','D76800');
    await wait(()=>SF.bench.viewer?.getPage()===128 && $('.pdfv-jump-frame')?.dataset.page==='128','PDF cross-file jump',5000);
    check(SF.bench.current.path.endsWith('Routing.pdf'),'PDF exact location');
    await open('Atlas.md');
    SF.workspaceSearch.open();
    $('#ws-search-input').value='ADC_CLK';
    $('#ws-search [data-filter=""]').click();
    await wait(()=>$('#ws-search .ws-page'),'visible page navigator');
    await capture('search');
    SF.workspaceSearch.close();
    await SF.bench.closeAllTabs();
  }
  async function registerLoad() {
    const big=['reglarge','regkeys'].includes(cfg.scenario);
    const target=big?'AddressSpace.md':'MapLab.md';
    await SF.bench.setView('wysiwyg');
    const t0=now();
    await time('reg.read',async()=>{await open(target);await paint();});
    const root=$('#doc');
    if(root.querySelector('.regmap-slot')&&!root.querySelector('.regmap-register')) {
      await wait(()=>root.querySelector('.regmap-register'),'first diagram',2500);
      await paint();
    }
    record('reg.diagramReady',now()-t0);
    out.registers={figures:root.querySelectorAll('figure.regmap').length,blocks:root.querySelectorAll('.regmap-register').length};
    await checkpoint('registers');
    const scroll=(()=>{let node=root.parentElement;while(node&&node.scrollHeight<=node.clientHeight)node=node.parentElement;return node||document.scrollingElement;})();
    await frames('reg.scroll',async()=>{
      for(let i=0;i<72;i++) {scroll.scrollTop+=110;await next();}
    });
    await time('reg.panel',async()=>{SF.dock.openPanel('registers');await paint();});
    await time('reg.map',async()=>{
      $('[data-reg-view="map"]').click();
      if(window.SF.registerSpace) await wait(()=>$('#reg-map .space-node'),'address nodes');
      else await wait(()=>$('#reg-map .reg-map-block'),'old address nodes');
      await paint();
    });
    out.registers.list=$$('#reg-tree .reg-group').length;
    out.registers.map=$$('#reg-map .reg-map-block,#reg-map .space-node').length;
    const tree=$('#reg-map .space-rows')||$('#registers-panel');
    await frames('reg.mapScroll',async()=>{for(let i=0;i<50;i++){tree.scrollTop+=50;await next();}});
    await checkpoint('map');
    await capture('regs');
    if(SF.registerSpace) {
      const count=big?40000:1536,last=big?'CH499_CTRL_79':'CH31_CTRL_47';
      const pick=$('.space-kinds [data-filter=used]');
      if(+pick.querySelector('small').textContent.replaceAll(',','')!==count) throw Error('missing addresses');
      pick.click();await wait(()=>$('.space-spacer').offsetHeight===count*36,'filtered list');
      await frames('reg.jumps',async()=>{
        for(let i=0;i<18;i++) {
          await time('reg.address.jump',async()=>{
            tree.scrollTop=i%2?tree.scrollHeight:0;
            const value=i%2?last:'CH0_CTRL_0';
            await wait(()=>$('.space-slice').textContent.includes(value),value,2000);
            await paint();
          });
        }
      });
      const visible=$$('.space-node');
      if(visible.length>80 || !visible.at(-1).textContent.includes(last))throw Error('lost virtual tail');
      visible.at(-1).click();await wait(()=>$('.space-selected strong')?.textContent===last,'last item inspector');
      if (cfg.scenario==='regkeys') {
        const key=k=>tree.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
        const active=()=>$('.space-node[aria-selected=true]');
        const selected=()=>Number(active()?.getAttribute('aria-posinset'));
        key('Home');await wait(()=>selected()===1,'first row by key',4500);
        for(let n=0;n<80;n++)key('ArrowDown');
        await wait(()=>selected()===81,'past recycled window',4500);
        key('PageDown');await wait(()=>selected()>81,'page advance',4500);
        key('PageUp');await wait(()=>selected()===81,'page return',4500);
        key('End');await wait(()=>selected()===count && $('.space-selected strong')?.textContent===last,'keyboard tail',4500);
        if(tree.getAttribute('aria-activedescendant')!==active().id)throw Error('aria reference');
        out.passed=['first','offscreen selection','page forward','page back','last','accessibility'];
      }
      $('.space-open').click();
      await wait(()=>$('.regmap-slot.regmap-flash .regmap-register')?.textContent.includes(last),'last item mounted');
      await paint();
      out.registers.endMounted=$$('#doc .regmap-register').length;
      if(out.registers.endMounted>48)throw Error('retained too many register drawings');
    }
    if(out.registers.figures!==(big?500:32)) throw Error('missing register figure');
    if((root.querySelectorAll('.regmap-slot').length || out.registers.blocks)!==(big?40000:1536)) throw Error('missing register block');
  }
  async function regui() {
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    const visible=el=>{const b=el.getBoundingClientRect();return b.height>0 && b.top<innerHeight && b.bottom>0;};
    await SF.bench.setView('wysiwyg');
    await open('Fabric.md');
    SF.dock.openPanel('registers');
    $('[data-reg-view="map"]').click();
    await wait(()=>$('.space-node'),'map render');
    await paint();
    check(visible($('.space-node')) && $('.space-rows').clientHeight>45,'compact list');
    await capture('side');
    $('.space-expand').click();
    await wait(()=>$('.space-dialog[open]'),'expanded map');
    const pick=async(f,name)=>{
      $('.space-kinds [data-filter="'+f+'"]').click();
      await wait(()=>$('.space-node .space-name')?.textContent.includes(name),'filter '+f,3000);
    };
    const search=async(q,name)=>{
      const el=$('.space-filter input');el.value=q;
      el.dispatchEvent(new Event('input',{bubbles:true}));
      await wait(()=>$('.space-selected strong')?.textContent===name,'register '+name,3200);
    };
    out.counts=Object.fromEntries($$('.space-kinds button').map(b=>[b.dataset.filter,+b.querySelector('small').textContent]));
    check(out.counts.all===17 && out.counts.overlap===2 && out.counts.misaligned===2
      && out.counts.window===2 && out.counts.overflow===1 && out.counts.unknown===6,'diagnostics');
    await pick('gap','未占用');await pick('overlap','ADC_CTRL');
    check($('.space-warning')?.textContent.includes('CH0_CTRL_1'),'collision partner');
    check($$('.space-enum').length===2,'enums');
    await capture('collision');
    $('.space-warning button').click();
    await wait(()=>$('.space-selected strong')?.textContent==='CH0_CTRL_1','linked register');
    await pick('misaligned','CH0_CTRL_1');
    await pick('overflow','CH2_CTRL_1');
    await pick('unknown','UART');
    await pick('all','ADC_000');
    await search('0x40000228','CH1_CTRL_5');
    await search('GPIO','ADC_CTRL');
    check($$('.space-node').length===1 && $('.space-fields').innerText.includes('29:8'),'enum query');
    $('.space-focus').click();await wait(()=>!$('.space-reset').hidden,'zoom in');
    $('.space-reset').click();await wait(()=>$('.space-reset').hidden,'zoom out');
    await wait(()=>$('.space-node[data-kind=register]'),'tree');
    $('.space-node[data-kind=register]').click();
    await wait(()=>$('.space-selected strong')?.textContent==='ADC_CTRL','details');
    await capture('space');
    $('.space-edit').click();
    await wait(()=>!$('#register-editor').classList.contains('hidden'),'editor');
    const inputs=$$('#regfield-rows [data-k=bits]');
    check(inputs[0].value==='29:8','sparse bit layout');
    const enums=$$('#regfield-rows [data-k=enums]')[1];
    check(enums.value.includes('GPIO'),'legacy enums');
    enums.value='bad';
    $('#register-save').click();
    check(!enums.validity.valid && !$('#register-editor').classList.contains('hidden'),'invalid enum guarded');
    enums.value='0=AUTO | 连续采样; 1=GPIO | 上升沿; 2=SW | 软件触发';
    enums.dispatchEvent(new Event('input',{bubbles:true}));
    await capture('bits');
    $('#register-save').click();
    $('#regtable-save').click();
    await paint();
    const group=SF.regmap.load(SF.bench.current.md)[0],r=group.tables[0].registers[0];
    check(group.vendor?.revision==='B' && r.unit==='cycles' && r.fields[0].signal==='clk_div' && r.fields[0].bits==='29:8'
      && r.fields[1].enums?.length===3 && r.fields.at(-1).bits==='0','metadata after editor save');
    await SF.bench.saveNow();
    const raw=await SF.api.readDoc(SF.bench.current.path);
    check(raw.includes('软件触发') && raw.includes('clk_div'),'persisted in file');
    await wait(()=>$('.space-node'),'rebuilt map');
    $('.space-expand').click();
    const scope=$('.space-title select');
    scope.value='workspace';
    await time('reg.workspace',async()=>{
      scope.dispatchEvent(new Event('change'));
      await wait(()=>+($('.space-kinds [data-filter=all] small')?.textContent.replaceAll(',','')||0)===1576 && $('.space-node'),'workspace snapshot',6000);
    });
    check($('.space-progress').hidden,'workspace read');
    await search('CH31_CTRL_47','CH31_CTRL_47');
    $('.space-open').click();
    await wait(()=>SF.bench.current.path.endsWith('MapLab.md') && $('.regmap-slot.regmap-flash'),'workspace last slot');
    await paint();await sleep(120);
    const last=$$('#doc .regmap-slot').at(-1);
    out.regLast=[last.getBoundingClientRect().toJSON(),last.className, last.dataset.regmapRegisterName, last.querySelector('.regmap-register')?.textContent.slice(0,100)];
    for(let parent=last.parentElement;parent;parent=parent.parentElement) {
      if(parent.scrollHeight>parent.clientHeight)out.regLast.push([parent.id,parent.scrollHeight,parent.scrollTop,parent.clientHeight]);
    }
    if(!visible(last)) await capture('last');
    check(visible(last)&&last.querySelector('.regmap-register')?.textContent.includes('CH31_CTRL_47'),'last mounted');
    const mounted=$$('#doc .regmap-register').length;
    check(mounted>0 && mounted<=36,'viewport retention');
    const html=await time('reg.export',async()=>SF.regmap.exportContent($('#doc')));
    check((html.match(/data-regmap-register-key=/g)||[]).length===1536 &&
      (html.match(/class="regmap-register\b/g)||[]).length===1536 && html.includes('CH31_CTRL_47')&&!html.includes('regmap-slot'),'complete HTML export');
    await open('Atlas.md');await open('MapLab.md');await paint();
    SF.regmap.revealSlot($('#doc .regmap-slot'));
    check($('#doc .regmap-slot .regmap-register'),'restored view');
    const target=SF.find.domTarget($('#doc'));
    const result=target.search('CH31_CTRL_47',{});
    check(result.count===1 && $('.regmap-find-active')?.dataset.regmapRegisterName==='CH31_CTRL_47','search hidden definition');
    target.clear();
    $('[data-reg-view="list"]').click();
    check(!$('.space-shell')&&$('#reg-tree .reg-group'),'release and list');
    await checkpoint('registers');
  }
  async function regprofile() {
    const log=out.regTiming=[];
    const wrap=(key,f)=>function(...args){
      const t=now();
      const r=f.apply(this,args);
      if(now()-t>3) log.push([key,+t.toFixed(1),+(now()-t).toFixed(1)]);
      return r;
    };
    SF.bench.profile(wrap);
    for(const [obj,key] of [[SF.regmap,'renderIn'],[SF.regmap,'load'],[SF.regmap,'prepareFences'],[SF.notes,'preprocessMarkdown'],
        [SF.links,'preprocessMarkdown'],[SF.citations,'preprocessMarkdown'],[SF.math,'protect'],[SF.math,'renderIn'],
        [SF.api,'renderMarkdown'],[SF.api,'readDoc'],[SF.markdown,'renderRoot'],[SF.features,'diagrams'],[SF.markdown,'parseFigures']]) {
      if(typeof obj?.[key]==='function') obj[key]=wrap(key,obj[key]);
    }
    await SF.bench.setView('wysiwyg');
    await time('reg.read',async()=>{await open('AddressSpace.md');await paint();});
    await sleep(400);
    await checkpoint('regprofile');
  }
  async function graphStress() {
    const graph=SF.bench.kb;
    if(cfg.scenario==='graphphysics') out.profile=observed;
    const trace=cfg.scenario==='graphtrace';
    const big=cfg.scenario==='graphwide'||trace;
    const lite=cfg.scenario==='graphlite'||cfg.scenario==='graphmedium';
    if(trace) {out.profile=observed;SF.bench.profile(window.__graphBench);await measure('enable');}
    const filename=lite?'Module.md':big?'Chassis.md':'System.md';
    SF.dock.openPanel('kb');
    await SF.bench.setView('wysiwyg');await paint();
    if (['graphdetail','graphmedium','graphphysics'].includes(cfg.scenario)) {
      $('.ge-tabs [data-mode="full"]').click();await paint();await sleep(250);
    }
    await time('network.first',async()=>{
      await open(filename);
      await wait(()=>graph.debugState().nodes.length>(lite?72:big?12000:2000),'connected graph');
      await paint();
    });
    const state=graph.debugState();
    out.network={nodes:state.nodes.length,edges:state.edges.length};
    if(trace)out.dom0=await measure('dom');
    await checkpoint('connected');
    await capture('graph-small');
    // The pre-upgrade renderer exited after expanding this exact scene.
    // Retain first-paint data without a second forced renderer crash.
    if(cfg.label==='networkbase-connected') {out.network.firstOnly=true;return;}
    await time('network.expand',async()=>{SF.dock.toggleGroupMax('kb');await paint();});
    await sleep(400);
    await capture('graph-full');
    const surface=$('.ge-canvas')?.offsetWidth?$('.ge-canvas'):$('#kb-canvas');
    const rect=surface.getBoundingClientRect();
    await frames('network.zoom',async()=>{
      for(let i=0;i<32;i++) {
        surface.dispatchEvent(new WheelEvent('wheel',{clientX:rect.x+rect.width*.46,clientY:rect.y+rect.height*.57,
          bubbles:true,cancelable:true,deltaY:i<20?-103:103}));
        await next();
      }
    });
    await frames('network.idle',async()=>{await sleep(1500);});
    await checkpoint('zoom');
    await time('network.refresh',async()=>{await graph.refresh(false,true);await paint();});
    SF.dock.toggleGroupMax('kb');await paint();await sleep(300);
    await frames('network.tabs',async()=>{
      for(let i=0;i<6;i++) {
        await time('network.switch',async()=>{await open(i%2?filename:'Atlas.md');await paint();});
        await sleep(140);
      }
    });
    if(trace) {
      out.dom1=await measure('dom');
      out.processMetrics=await measure('metrics');
    }
    out.network.perf=graph.perfStats();
    await open('Atlas.md');await sleep(400);
    out.network.released=graph.perfStats();
    await checkpoint('released');
  }
  async function graphUi() {
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    const graph=SF.bench.kb, state=()=>graph.explorer.inspect();
    SF.dock.openPanel('kb');
    await SF.bench.setView('wysiwyg');await paint();
    await open('System.md');
    await wait(()=>state()?.projection?.size>2000,'initial scene');
    await paint();
    await capture('compact');
    const {projection:p}=state(), canvas=$('.ge-canvas');
    check(p.cells.every(c=>c.sx>=0 && c.sx<=canvas.clientWidth && c.sy>=0 && c.sy<=canvas.clientHeight),'compact bounds');
    check(p.owner.size===2086 && p.cells.length<40,'aggregated 2086');
    check(p.count===5665 && p.count===p.links.reduce((a,c)=>a+c.count,0)+p.cells.reduce((a,c)=>a+c.internal,0),'all edges');
    if(canvas.clientWidth<700) SF.dock.toggleGroupMax('kb');await sleep(400);await paint();
    check(!$('.ge-notice'),'read/write normal');
    const cell=state().projection.cells.find(c=>c.rows.length>60);
    const rect=canvas.getBoundingClientRect();
    out.click={rect:[rect.x,rect.y],size:[canvas.clientWidth,canvas.clientHeight],pos:[cell.sx,cell.sy],target:cell.rows.length};
    canvas.addEventListener('pointerup',e=>{out.click.at=[e.offsetX,e.offsetY,e.clientX,e.clientY];},{once:true});
    for(const type of ['pointerdown','pointerup']) canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,
      clientX:rect.x+cell.sx,clientY:rect.y+cell.sy,bubbles:true,pointerType:'mouse',buttons:type==='pointerdown'?1:0}));
    await paint();
    out.click.result=[state().location.length,state().projection.size,state().chosen];
    check(state().location.length===1 && state().projection.size===cell.rows.length,'group drill down');
    $('.ge-home').click();await paint();
    check(state().projection.size===2086,'back to all');
    const search=async q=>{
      const field=$('.ge-controls input');field.value=q;
      field.dispatchEvent(new InputEvent('input',{bubbles:true}));await paint();
      check($('.ge-list button')?.textContent.includes(q),'search '+q);
      $('.ge-list button').click();await paint();
    };
    const setting=(s,value)=>{const el=$(s);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));};
    await search('ADC_0003');
    check(state().projection.size<8 && state().chosen && $('.ge-hops').value==='1','local focus');
    setting('.ge-hops','2');check(state().projection.size>100,'two hops');
    setting('.ge-direction','in');check(state().projection.size===3,'incoming');
    setting('.ge-direction','');
    $('.ge-pin').click();
    await search('DSP_0068');
    check(state().route?.arcs.length>0 && state().route.ids[0]!==state().chosen,'trace');
    await capture('route');
    setting('.ge-direction','out');check(!state().route && $('.ge-path').textContent.includes('无路径'),'unreachable');
    setting('.ge-direction','');
    $('.ge-reset').click();setting('.ge-type','doc');
    check(state().projection.size===5,'filter docs');
    $('.ge-reset').click();setting('.ge-kind','tree');
    check(state().projection.links.every(l=>l.kind==='tree'),'filter relations');
    $('.ge-reset').click();
    const coords=JSON.stringify(state().projection.cells.map(n=>[n.id,n.x,n.y]));
    await graph.refresh(false,true);await paint();
    check(JSON.stringify(state().projection.cells.map(n=>[n.id,n.x,n.y]))===coords,'stable coordinates');
    await search('ADC_0005');
    const chosen=state().chosen.replace(/^heading:/,'');
    const selected=document.getElementById(chosen);
    check(selected && selected.closest('#doc') && selected.textContent.includes('ADC_0005'),'resolve heading');
    let opened=false;
    const scroll=selected.scrollIntoView;
    selected.scrollIntoView=function(options){opened=true;return scroll.call(this,options);};
    try {$('.ge-open').click();await paint();} finally {delete selected.scrollIntoView;}
    check(opened,'selected live heading');
    const locate=()=>{
      const box=selected.getBoundingClientRect(),editor=$('#workspace').getBoundingClientRect();
      const trail=$('#sticky-inner').getBoundingClientRect();
      out.graphJump={editor:SF.dock.isPanelVisible('editor'),height:Math.round(editor.height),
        offset:Math.round(box.top-editor.top),gap:Math.round(box.top-Math.max(editor.top,trail.bottom)),
        target:Math.round(box.height),selected:$('#sticky-inner').textContent.includes('ADC_0005')};
      return out.graphJump.editor && box.height>0 && box.top>=Math.max(editor.top,trail.bottom) &&
        box.top<=editor.top+80 && box.bottom<=editor.bottom;
    };
    if(cfg.scenario==='graphlocation'){await sleep(1250);locate();return;}
    await wait(locate,'selected heading clear of sticky controls',4000);
    await sleep(400);check(locate(),'settled editor location');
    $('.ge-link').click();await paint();
    check(!$('#node-link-search').hidden && $('#node-link-target').length<=100,'bounded target list');
    $('#node-link-search').value='DSP_2047';
    $('#node-link-search').dispatchEvent(new Event('input'));
    check($('#node-link-target').length===1 && $('#node-link-target').value,'last target');
    graph.closeLinkEditor();
    await open('Module.md');await paint();await wait(()=>state().projection.size===84,'small scene');
    $('.ge-tabs [data-mode="full"]').click();await sleep(450);await paint();
    check(graph.perfStats().visibleNodes>0 && !!$('#kb-canvas').offsetWidth,'full canvas');
    const expanded=graph.perfStats();
    const geometry=()=>JSON.stringify(graph.debugState().edges.filter(e=>e.auto).map(e=>e.pts?.at(-1)));
    const joined=geometry();
    check(expanded.merged>0,'common routes');
    $('#kb-bundle').click();await paint();
    check(!graph.perfStats().merged && geometry()!==joined &&
      graph.perfStats().edges===expanded.edges,'unbundle without loss');
    $('#kb-bundle').click();await paint();
    check(graph.perfStats().merged===expanded.merged,'bundle restored');
    $('.ge-tabs [data-mode="lens"]').click();await paint();
    check(!$('#kb-canvas').offsetWidth && state().projection.size===84 && !graph.perfStats().field,'overview stops particle loop');
    await checkpoint('graph-explore');
    graph.openFilePicker();
    await wait(()=>$$('.graph-file-row').length,'picker');
    check($('#node-file-status').textContent.match(/\d+/)[0]>4000 && $$('.graph-file-row').length<60,'picker virtualization');
    $('.graph-file-row input').click();
    $('.graph-file-row input').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));
    check(document.activeElement?.closest('.graph-file-row')?.textContent.includes('Zed-3019'),'last file');
    const searchFile=$('#node-file-search');
    searchFile.value='Zed-3019';searchFile.dispatchEvent(new Event('input'));
    await wait(()=>$$('.graph-file-row').length===1,'last file search');
    check($('#node-file-status').textContent.includes('含筛选外'),'preserve selection');
    graph.closeFilePicker();
    await graph.flush();
    const file=cfg.root+'/.digwriter/graph.json';
    const content=await SF.api.readGraph(file), doc=JSON.parse(content);
    const legacy=Object.values(doc.views).find(v=>v.authors?.['note:legacy']);
    check(legacy?.colors?.['note:legacy']==='#43b4ae' && legacy?.positions?.['note:legacy']?.x===93,'legacy colors and attribution');
    await SF.api.saveGraph(file,JSON.stringify({...doc,stamp:'external'}),content);
    graph.saveView();
    check(!await graph.flush() && $('.ge-notice')?.textContent.includes('修改'),'concurrent external edit');
    check(JSON.parse(await SF.api.readGraph(file)).stamp==='external','external preserved');
    $('.ge-notice button').click();
    for(let i=0;i<40 && !await graph.flush();i++) await sleep(50);
    check(await graph.flush(),'explicit recovery copy');
    if (SF.dock.revealPanel) {
      SF.dock.revealPanel('git'); await paint();
      await SF.bench.setView('source');
      await open('System.md');
      await SF.bench.setView('source');
      await paint();
      check(!SF.dock.isPanelVisible('kb'),'graph hidden during source load');
      SF.dock.revealPanel('kb');await paint();
      await wait(()=>state()?.projection?.size>=2086,'rebuild after hidden load',5000);
      const before=state().projection.size;
      SF.dock.revealPanel('git'); await paint();
      const area=$('#source');
      area.setRangeText('\n\n## SIDE_HIDDEN_CHECK\n\n',area.value.length,area.value.length,'end');
      area.dispatchEvent(new Event('input',{bubbles:true}));
      await sleep(760);
      check(state().projection.size===before,'no hidden graph rebuild');
      SF.dock.revealPanel('kb');
      await wait(()=>state().projection.size>before,'refresh deferred graph',5000);
      check(state().projection.size>before,'hidden edit applied on reveal');
    }
  }
  async function graphDamaged() {
    SF.dock.openPanel('kb');
    await SF.bench.setView('wysiwyg');await paint();
    const graph=SF.bench.kb;
    await wait(()=>$('.ge-notice'),'read-only notice');
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    check($('.ge-notice').textContent.includes('graph.json.bak'),'read-only backup');
    const file=cfg.root+'/.digwriter/graph.json';
    graph.saveView();
    check(!await graph.flush(),'normal write refused');
    check(await SF.api.readGraph(file)==='{"broken":','keep damaged original');
    check(JSON.parse(await SF.api.readGraph(file+'.bak')).version===2,'keep backup');
  }
  async function graphModes(){
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    SF.dock.openPanel('kb');
    const graph=SF.bench.kb, input=$('#source');
    const state=()=>graph.explorer.inspect();
    await SF.bench.setView('source');
    await open('Module.md');await paint();
    for(const mode of ['source','split','wysiwyg','split','source']) {
      await SF.bench.setView(mode);await graph.refresh();await paint();
      check(state().projection.size===84 && state().projection.count===205,'all links '+mode);
      const n=state().network.search('SIM_0071')[0];
      check(n?.type==='heading','found heading '+mode);
      if(mode!=='wysiwyg'){
        graph.explorer.focus(n.id);
        $('.ge-open').click();await paint();
        const row=input.value.slice(0,input.selectionStart).split('\n').length-1;
        check(input.value.split('\n')[row]?.includes('SIM_0071'),'source jump '+mode);
        $('.ge-reset').click();
      }
    }
    await SF.bench.setView('wysiwyg');await graph.refresh();await paint();
    const original=state().network;
    await open('Atlas.md');await paint();
    await open('Module.md');await paint();
    await wait(()=>state().projection.size===84,'restored');
    check(state().network.byId.has(original.search('SIM_0071')[0].id),'restored identity');
  }
  async function terminal() {
    const t=SF.terminal;
    const data=out.terminal={rpcs:0, calls:0};
    const line=(term,k)=>term.buffer.active.getLine(k)?.translateToString(true)||'';
    const tail=(term,needle,limit=10)=>{
      const n=term.buffer.active.length;
      for(let i=n-1;i>=Math.max(0,n-limit-term.rows);i--)if(line(term,i).includes(needle))return true;
      return false;
    };
    const until=async(e,needle,limit=12000)=>{
      if(tail(e,needle))return;
      await new Promise((resolve,reject)=>{
        const fail=setTimeout(()=>{on.dispose();reject(Error('missing '+needle));},limit);
        const on=e.onWriteParsed(()=>{if(tail(e,needle)){clearTimeout(fail);on.dispose();resolve();}});
      });
    };
    const invoke=SF.api.localTermWrite;
    SF.api.localTermWrite=(...args)=>{data.rpcs++;return invoke(...args);};
    let a,b;
    try {
      a=await time('pty.first',async()=>{
        const entry=await t.openLocal('cmd');
        if(!entry?.term)throw Error('cmd');
        await until(entry.term,'>');
        return entry;
      });
      const term=a.term, write=term.write.bind(term);
      term.write=(d,cb)=>{data.calls++;return write(d,cb);};
      data.size=[term.cols,term.rows];
      term.input('node Lab.cjs\r');
      await until(term,'ATLAS-PTY-READY');
      await checkpoint('cmd');
      async function ping(i){
        const id='P'+i;
        await time('pty.echo',async()=>{term.input(id+'\r');await until(term,'OK-'+id);});
        await next();
      }
      for(let i=100;i<125;i++)await ping(i);
      await frames('pty.burst',async()=>time('pty.parse',async()=>{
        term.input('BURST\r');
        await until(term,'ATLAS-PTY-END',75000);
      }));
      data.bytes=a.bytes;
      data.length=term.buffer.active.length;
      const lines=[];
      for(let k=0;k<data.length;k++){
        const match=line(term,k).match(/^(\d{5})/);
        if(match)lines.push(+match[1]);
      }
      data.retained=lines.length;
      data.ordered=lines.length>500&&lines.at(-1)===29999&&lines.every((v,i)=>!i||v===lines[i-1]+1);
      await checkpoint('output');
      for(let i=125;i<135;i++)await ping(i);
      b=await time('pty.second',async()=>{
        const item=await t.openLocal('cmd');await until(item.term,'>');return item;
      });
      await frames('pty.tabs',async()=>{
        for(let i=0;i<16;i++){
          const target=i%2?b:a;
          await time('pty.tab',async()=>{
            $('.terminal-tab[data-uid="'+target.uid+'"]').click();await paint();
            if(t.activeTerm()!==target)throw Error('tab selection');
          });
        }
      });
      term.input('STOP\r');await until(term,'ATLAS-PTY-FIN');
      b.term.input('exit 4\r');
      await wait(()=>b.exited,'exit code');
      if(!tail(b.term,'退出码 4'))await until(b.term,'退出码 4');
    } finally { t.closeAll();await wait(()=>!t.count(),'closed'); }
    if(!data.ordered)throw Error('out of order lines');
  }
  async function termSplit() {
    const t=SF.terminal;
    const check=(v,label)=>{if(!v)throw Error(label);(out.passed ||= []).push(label);};
    const tail=(entry,needle)=>{
      const buf=entry.term.buffer.active;
      for(let i=buf.length-1;i>=Math.max(0,buf.length-30);i--)
        if(buf.getLine(i)?.translateToString(true).includes(needle))return true;
      return false;
    };
    try{
      const a=await t.openLocal('cmd');
      await wait(()=>tail(a,'>'),'first shell');
      a.term.input('node Lab.cjs\r');await wait(()=>tail(a,'ATLAS-PTY-READY'),'fixture');
      await t.toggleSplit();
      const b=t.activeTerm();
      await wait(()=>tail(b,'>'),'second shell');
      await sleep(300);
      check(a!==b && t.count()===2 && $$('.terminal-instance.active').length===2,'two live terminals');
      check(t.splitPanes()[0]===a.uid && t.splitPanes()[1]===b.uid,'paired');
      const left=a.el.getBoundingClientRect(),right=b.el.getBoundingClientRect();
      check(left.width>60 && right.width>60 && (left.right<right.left || left.bottom<right.top),'separated');
      b.term.input('node Lab.cjs\r');await wait(()=>tail(b,'ATLAS-PTY-READY'),'fixture b');
      if (SF.dock.revealPanel) check([a,b].every(e=>e.term.options.windowsPty.backend==='conpty' &&
        e.term.options.windowsPty.buildNumber>0),'native ConPTY resize settings');
      const w=a.el.clientWidth,h=a.el.clientHeight;
      $('#term-divider').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}));
      await sleep(150);
      check(a.el.clientWidth<w || a.el.clientHeight<h,'keyboard resize');
      $('#term-divider').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
      await sleep(150);
      check(a.el.clientWidth===w && a.el.clientHeight===h,'reset size');
      a.el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
      check(t.activeTerm()===a && t.splitPanes()[0]===a.uid,'focus stable');
      for (const c of 'P73548\r') a.term.input(c);
      for (const c of 'P4187\r') b.term.input(c);
      await wait(()=>tail(a,'OK-P73548')&&tail(b,'OK-P4187'),'ordered on both');
      check(!tail(a,'OK-P4187') && !tail(b,'OK-P73548'),'isolated');
      if (SF.dock.revealPanel) {
        history(a,'OK-P73548');
        const toggle=()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'~',code:'Backquote',
          ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));
        const original=$('#terminal-panel'),uids=t.splitPanes().join(',');
        const same=()=>t.count()===2 && !a.disposed && !b.disposed && original===$('#terminal-panel') &&
          t.splitPanes().join(',')===uids && t.activeTerm()===a;
        toggle();await paint();
        check(same() && !SF.dock.isPanelOpen('terminal') && original.closest('#dock-hold'),'hide keeps both live shells');
        a.term.input('P3114\r');
        b.term.input('P4194\r');
        await wait(()=>tail(a,'OK-P3114')&&tail(b,'OK-P4194'),'background output');
        history(a,'OK-P73548');
        toggle();await paint();await sleep(200);
        history(a,'OK-P73548');
        check(same() && SF.dock.isPanelVisible('terminal') && a.el.clientWidth>0 && b.el.clientWidth>0,'reveal keeps both split panes');
        const ratio=()=>a.el.offsetWidth/(a.el.offsetWidth+b.el.offsetWidth);
        const widthRatio=ratio();
        for (const floating of [true,false]) {
          $('#terminal-detach').click(); await paint();await sleep(250);
          history(a,'OK-P73548');
          const floated=SF.dock.getLayoutSnapshot().floats.some(x=>x.id==='terminal');
          check(floated===floating && same() && Math.abs(widthRatio-ratio())<0.03 && tail(a,'OK-P3114') && tail(b,'OK-P4194'),
            (floating?'float':'redock')+' retained session, output and divider');
        }
      }
      const c=await t.openLocal('cmd');
      check(t.splitPanes()[0]===c.uid && t.splitPanes()[1]===b.uid,'replace focused pane');
      $('.tt-close[data-close="'+c.uid+'"]').click();
      await wait(()=>t.count()===2 && !t.splitPanes().length,'after close');
      check(t.activeTerm()===b && !a.el.classList.contains('active'),'focus partner');
      $('.terminal-tab[data-uid="'+a.uid+'"]').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));
      await paint();
      check(t.splitPanes()[0]===b.uid && t.splitPanes()[1]===a.uid,'shift selects second');
      // Query the full xterm history. A taller floating pane can put old
      // lines outside the last 30 rows even with very little shell output.
      function history(entry,needle) {
        const buf=entry.term.buffer.active;
        const lines=Array.from({length:buf.length},(_,i)=>buf.getLine(i)?.translateToString(true)||'');
        (out.history||=[]).push({len:buf.length,at:lines.findIndex(line=>line.includes(needle)),rows:entry.term.rows,cols:entry.term.cols,
          echoes:lines.filter(line=>line.includes('OK-')).length});
        return lines.some(line=>line.includes(needle));
      }
      check(history(a,'OK-P73548'),'scrollback retained');
      const baseline=a.bytes;
      a.term.input('BURST\r');
      await wait(()=>a.bytes>baseline+30000,'burst started');
      await time('pty.independent',async()=>{b.term.input('P99101\r');await wait(()=>tail(b,'OK-P99101'),'independent');});
      $('.tt-close[data-close="'+a.uid+'"]').click();await paint();
      check(t.count()===1 && t.activeTerm()===b && a.disposed,'close during burst');
      b.term.input('P9900\r');
      await wait(()=>tail(b,'OK-P9900'),'remaining echo');
      b.term.input('STOP\r');
      await wait(()=>tail(b,'ATLAS-PTY-FIN'),'done');
    }finally{t.closeAll();}
  }
  async function ssh() {
    const lab=await measure('lab-status'), t=SF.terminal, remote=SF.remote;
    const check=(v,label)=>{if(!v)throw Error(label);(out.passed ||= []).push(label);};
    const has=(entry,needle)=>{
      const buf=entry.term.buffer.active;
      for(let i=buf.length-1;i>=Math.max(0,buf.length-60);i--) if(buf.getLine(i)?.translateToString(true).includes(needle))return true;
      return false;
    };
    SF.dock.openPanel('remote');await paint();
    const profile={name:'Atlas Lab',host:'127.0.0.1',port:lab.port,user:'atlas',auth:'password',keyPath:'',sftpOnly:false,x11:false,openShell:true};
    const saved=await SF.api.sshProfileSave(profile);
    await remote.refresh();
    try{
      await remote.connectProfile(saved);
      check(!$('#remote-auth-dialog').classList.contains('hidden'),'prompt');
      check(!$('#remote-auth-remember').checked,'opt-in');
      $('#remote-auth-pass').value='simulated';
      $('#remote-auth-remember').checked=true;
      await time('ssh.host',async()=>{
        $('#remote-auth-ok').click();
        await wait(()=>!$('#remote-trust').classList.contains('hidden'),'host key',5000);
      });
      check(!$('#remote-auth-pass').value,'prompt cleared');
      check($('#remote-trust-fp').textContent===lab.fingerprint,'displayed fingerprint');
      check(!(await measure('lab-status')).logins,'no credentials before approval');
      await time('ssh.ready',async()=>{
        $('#remote-trust-ok').click();
        await wait(()=>remote.sessionInfo().connected&&t.activeTerm()?.term && has(t.activeTerm(),'ATLAS-READY'),'connected and shell',17000);
      });
      const first=remote.currentSessionId(), entry=t.activeTerm();
      check(first && remote.currentMode()==='sftp','single-session fallback');
      check((await measure('lab-status')).logins===1,'no second password attempt');
      check((await SF.api.sshCredentialStatus({...profile,profileId:saved.id})).ready,'protected credentials');
      check(!SF.api.sshSecretGet,'no credential getter');
      await wait(()=>$('.remote-row'),'directory');
      await checkpoint('remote-open');
      await capture('remote');
      const until=async(entry,needle)=>{
        if(has(entry,needle))return;
        await new Promise((resolve,reject)=>{
          const fail=setTimeout(()=>{sub.dispose();reject(Error('echo timed out'));},4000);
          const sub=entry.term.onWriteParsed(()=>{if(has(entry,needle)){clearTimeout(fail);sub.dispose();resolve();}});
        });
      };
      for(let i=0;i<30;i++){
        const tag='测试回显 '+(1000+i);
        await time('ssh.echo',async()=>{entry.term.input(tag+'\r\n');await until(entry,tag);});
        await next();
      }
      $('.remote-row').click();
      await wait(()=>SF.bench.current.remote?.sessionId===first,'doc');
      await SF.bench.setView('split');await paint();
      const area=$('#source'),original=area.value,doc=SF.bench.current;
      check(original.includes('ADC 与时钟约束'),'sftp read chinese');
      await measure('lab-drop');
      await wait(()=>entry.suspended && doc.remote.offline,'disconnect reported',5000);
      check(t.count()===1 && has(entry,'测试回显 1029'),'scrollback after disconnect');
      area.value=original+'\nTEST_REVISION';
      area.dispatchEvent(new InputEvent('input',{bubbles:true}));
      check(doc.md.endsWith('TEST_REVISION'),'edit offline');
      await time('ssh.recover',async()=>{
        $('#remote-reconnect').click();
        await wait(()=>remote.sessionInfo().connected && !entry.suspended && entry.termId && doc.remote.sessionId!==first,'restore',7000);
      });
      check(doc===SF.bench.current && area.value.endsWith('TEST_REVISION') && t.count()===1,'document stable');
      const after=remote.currentSessionId();
      check(after!==first && entry.sessionId===after && !doc.remote.offline,'rebound');
      entry.term.input('AFTER_RESTORE\r\n');await until(entry,'AFTER_RESTORE');
      await time('ssh.save',()=>SF.bench.saveNow(true));
      check((await measure('lab-status')).saved,'saved revision');
      const content=await SF.api.sshReadFile(after,'/lab/Atlas.md');
      check(content.content===area.value,'readback');
      check(!(JSON.stringify(remote.sshHistory())+JSON.stringify(localStorage)).includes('simulated'),'no secret in history');
      check(content.revision===doc.remote.revision && content.revision?.length===64,'revision propagated');
      const checked=()=>SF.api.sshWriteFile(after,'/lab/Atlas.md','never visible',content.mtime,content.size,false,content.revision);
      for(const fault of ['write','rename']){
        await measure('lab-fail-'+fault);
        const outcome=await checked().then(()=>'',e=>String(e));
        check(outcome.includes(fault==='rename'?'恢复原件':'失败'),'reject '+fault);
        const afterFault=await SF.api.sshReadFile(after,'/lab/Atlas.md');
        check(afterFault.content===content.content && (await measure('lab-status')).files===1,'rollback '+fault);
      }
      await measure('lab-change');
      const conflict=await checked();
      check(conflict.conflict && conflict.size===content.size && conflict.mtime===content.mtime,'same length conflict within second');
      check((await SF.api.sshReadFile(after,'/lab/Atlas.md')).content.startsWith('!'),'peer version intact');
      const peer=await SF.api.sshProfileSave({...profile,name:'Board review',sftpOnly:true,openShell:false});
      check(peer.id!==saved.id && peer.sftpOnly===true && !peer.openShell,'profile preferences');
      await remote.connectProfile(peer);
      check(!$('#remote-auth-dialog').classList.contains('hidden'),'no secret reuse between profiles');
      $('#remote-auth-pass').value='discarded';$('#remote-auth-cancel').click();
      check(!$('#remote-auth-pass').value,'cancel clears prompt');
      await remote.connectProfile(peer);
      $('#remote-auth-pass').value='simulated';$('#remote-auth-ok').click();
      await wait(()=>remote.listSessions().length===2 && remote.currentSessionId()!==after && $('.remote-row'),'second session',5000);
      const other=remote.currentSessionId();
      check(t.count()===1 && !$('#remote-auto').checked,'second profile did not auto-open or inherit retry');
      remote.selectSession(after);
      check(remote.currentSessionId()===after && remote.sessionInfo(other).connected,'switch session');
      $('#remote-auto').click();
      check($('#remote-auto').checked,'recovery opt-in');
      await time('ssh.auto',async()=>{
        await measure('lab-drop');
        await wait(()=>!remote.sessionInfo(other).connected && !remote.sessionInfo(after).connected,'lost both');
        await wait(()=>remote.sessionInfo().connected && !entry.suspended && !!entry.termId,'automatic recovery',7000);
      });
      const recovered=remote.currentSessionId();
      check(recovered!==after && doc.remote.sessionId===recovered && !remote.sessionInfo(other).connected,'isolated recovery');
      remote.selectSession(other);await remote.disconnect();
      check(remote.currentSessionId()===recovered && t.count()===1 && remote.listSessions().length===1,'independent close');
      await measure('lab-large');
      const big=await time('ssh.read9',()=>SF.api.sshReadFile(recovered,'/lab/Atlas.md'));
      check(big?.content?.length===9*1024*1024,'large file read');
      const request={...profile,profileId:saved.id};
      await SF.api.sshForgetCredential(request);
      check(!(await SF.api.sshCredentialStatus(request)).ready,'forgotten');
      await remote.disconnect();
      out.finalRemote={connected:remote.sessionInfo().connected,terms:t.count(),rebound:entry.sessionId===recovered,exited:entry.exited,openDoc:!!SF.bench.current.remote,stillDirty:doc.md!==doc.savedMd};
      check(!remote.sessionInfo().connected && !t.count(),'close');
      await checkpoint('remote-complete');
    } finally { await measure('lab-stop');t.closeAll(); }
  }
  async function termsoak(){
    const t=SF.terminal,entries=[];
    const tail=(entry,needle)=>{
      const buf=entry.term.buffer.active;
      for(let i=buf.length-1;i>=Math.max(0,buf.length-10);i--)
        if(buf.getLine(i)?.translateToString(true).trim()===needle)return true;
      return false;
    };
    const snapshot=()=>({live:t.count(),contexts:entries.filter(e=>e.webgl).length,
      hidden:entries.filter(e=>e.webgl&&!e.el.classList.contains('active')).length,
      canvases:$$('.terminal-instance canvas').length});
    out.residency=[];
    try{
      for(let i=0;i<12;i++){
        const entry=await time('pty.create',()=>t.openLocal('cmd'));entries.push(entry);
        entry.term.input('echo LOG_'+i+'\r');await wait(()=>tail(entry,'LOG_'+i),'echo '+i);
      }
      await sleep(280);
      out.residency.push(snapshot());await checkpoint('12-shells');
      await frames('pty.rotate',async()=>{
        for(let i=0;i<40;i++){
          const n=i%entries.length,e=entries[n];
          await time('pty.revisit',async()=>{
            $('.terminal-tab[data-uid="'+e.uid+'"]').click();await paint();
            if(t.activeTerm()!==e || !tail(e,'LOG_'+n))throw Error('lost scrollback '+n);
          });
        }
      });
      await sleep(240);out.residency.push(snapshot());
      await checkpoint('12-revisited');
    }finally{t.closeAll();}
    await paint();await measure('collect').catch(()=>{});await sleep(200);
    out.residency.push(snapshot());await checkpoint('shells-closed');
    if(entries.some(e=>e.term||e.el||e.webgl))throw Error('retained terminal');
  }
  async function aiflow(){
    const api=SF.api,normal=api.invoke;
    const log=$('#agent-log'),send=$('#agent-send'),area=$('#agent-input');
    const calls=[],events=window.__TAURI__.event;
    let opened=0,stops=0;
    const info=out.ai={requests:0,failures:0};
    const emit=value=>events.emit('agent-event',value);
    const frame=(id,type,data)=>emit({type:'event',sessionId:id,event:{type,data}});
    api.invoke=async(method,args)=>{
      if(!method.startsWith('agent_'))return normal(method,args);
      if(method==='agent_new_session')return 'atlas-test-'+(++opened);
      if(method==='agent_prompt'){if(args.chat)return new Promise(resolve=>calls.push({...args,resolve}));calls.push({...args});return {};}
      if(method==='agent_stop'){stops++;return;}
      if(method==='agent_start')return true;
      if(method==='agent_config_get')return {baseUrl:'http://127.0.0.1:8493/v1',modelId:'simulation'};
      throw Error('unexpected '+method);
    };
    const run=async i=>{
      const text='Explain the pipeline '+i;
      area.value=text;area.dispatchEvent(new Event('input',{bubbles:true}));
      const start=now();
      send.click();
      await wait(()=>calls.length>i,'mock send',3000);
      record('ai.dispatch',now()-start);
      const req=calls[i],id=req.sessionId;
      if(!id)throw Error('no session id');
      info.requests++;
      info.maxInput=Math.max(info.maxInput||0,req.text.length);
      info.currentAttached ||= req.text.includes('【当前文档开始】') || req.text.includes('ADC_DATA');
      info.localPath ||= req.text.includes('AtlasProject') || req.text.includes(cfg.root);
      const tag='RESPONSE-'+i+'-OK';
      const shown=new Promise((resolve,reject)=>{
        const done=new MutationObserver(()=>{
          if($('#agent-new').disabled || !log.textContent.includes(tag))return;
          done.disconnect();clearTimeout(timer);resolve(now());
        });
        const timer=setTimeout(()=>{done.disconnect();reject(Error('reply timeout'));},4000);
        done.observe($('#agent-panel'),{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
      });
      const first=now();
      if(!req.chat)await frame(id,'turn/start',{turn:i+1});
      const answer='## '+tag+'\n\n'+Array.from({length:28},(_,k)=>'**Station '+k+'** · '+String.fromCharCode(96)+'ADC_DATA'+String.fromCharCode(96)+' 输入同步，经 FIFO 完成跨域传输。\n').join('\n');
      if(req.chat) {
        await emit({sessionId:id,type:'delta',requestId:req.chat.requestId,text:answer});
        req.resolve({kind:'chat',text:answer,saved:true,history:i,omitted:0,title:'Atlas'});
      } else {
        await frame(id,'assistant/message',{message:{id:tag,content:answer}});
        await frame(id,'turn/end',{reason:'completed'});
      }
      const final=await shown;
      record('ai.commit',final-first);
      record('ai.endToEnd',final-start);
      await paint();
      record('ai.paint',now()-start);
    };
    try{
      SF.dock.openPanel('agent');await paint();
      await open('Design.md');
      await SF.bench.setView('source');await paint();
      for(let i=0;i<10;i++)await run(i);
      await checkpoint('ai-10');
      if(calls[0].chat) {
        area.value='cancel';area.dispatchEvent(new Event('input'));send.click();
        await wait(()=>calls.length===11,'stop target');
      }
      $('#agent-stop').click();
      await wait(()=>stops>0,'cancel');
      if(calls[0].chat){
        const last=calls[10];
        await emit({sessionId:last.sessionId,type:'delta',requestId:last.chat.requestId,text:'DROPPED_RESPONSE'});
        last.resolve({kind:'chat',text:'DROPPED_RESPONSE',saved:true});
      }
      await frame(calls[0].sessionId,'assistant/message',{message:{id:'late',content:'DROPPED_RESPONSE'}});
      await paint();
      info.lateVisible=log.textContent.includes('DROPPED_RESPONSE');
      if(calls[0].chat && (info.currentAttached||info.localPath||info.lateVisible))throw Error('Unexpected request or stale answer');
    }finally{api.invoke=normal;}
  }
  async function setupChat() {
    if (!(cfg.modelPort>0)) throw Error('Missing local model fixture');
    const config={dshPath:cfg.dsh, baseUrl:'http://127.0.0.1:'+cfg.modelPort+'/v1',
      modelId:'Atlas-Chat', modelName:'Atlas Chat', apiKey:'workbench-test-only',
      maxTokens:4096,contextWindow:32768,idleTimeoutSecs:5};
    const safe=await invoke('agent_config_set',{config});
    if(safe.apiKey!=='__DW_PROTECTED_VALUE__')throw Error('model config not protected');
    return safe;
  }
  async function ainative(){
    const info=out.ai={checks:0};
    const ok=(condition,msg)=>{if(!condition)throw Error(msg);info.checks++;};
    const conf=await setupChat();
    const sessionId=crypto.randomUUID(),workspace=await SF.api.workspaceRoot();
    const events=[];
    const off=await window.__TAURI__.event.listen('agent-event',({payload})=>events.push({...payload,time:now()}));
    const request=(tag,opts={})=>{
      const q='LAB:'+tag,requestId=crypto.randomUUID();
      const chat={question:q,requestId,workspace,history:false,destination:conf.baseUrl+'\n'+conf.modelId,...opts};
      const response=invoke('agent_prompt',{sessionId,chat,text:q});
      return {response,requestId};
    };
    const rejects=async(p,re)=>{
      try{await p;}catch(e){
        ok(re.test(String(e))&&!String(e).includes('INTERNAL_MESSAGE'),'error handling '+String(e).slice(0,80));return;
      }
      throw Error('expected a failure for '+String(re));
    };
    await rejects(request('root',{workspace:'other'}).response,/工作区/);
    await rejects(request('model',{destination:'elsewhere'}).response,/地址/);
    const history=query=>invoke('agent_chat_history',{query});
    for(let i=0;i<21;i++){
      const start=now();
      const {response,requestId}=request('basic');
      const res=await response;
      record('chat.duration',now()-start);
      const first=events.find(e=>e.requestId===requestId&&e.type==='delta');
      ok(first&&res.text.startsWith('位宽 🧩')&&res.saved&&res.usage.totalTokens===63,'SSE, usage or history');
      record('chat.first',first.time-start);
    }
    ok(!JSON.stringify(events).includes('PRIVATE_THINKING'),'raw reasoning');
    const page=await history({op:'page',id:sessionId,before:null});
    ok(page.items.length===20&&page.before&&page.canContinue,'page one');
    const more=await history({op:'page',id:sessionId,before:page.before});
    ok(more.items.length===1&&!more.before,'page two');
    ok((await request('json',{history:true}).response).history===21,'prior context');
    const limit=await request('limit').response;
    ok(limit.text.includes('"count":2')&&events.find(e=>e.type==='retry'&&e.status===429),'retry');
    await rejects(request('busy').response,/503/);
    ok(events.filter(e=>e.type==='retry'&&e.status===503).length===1,'retry limit');
    await rejects(request('deny').response,/401/);
    await rejects(request('redirect').response,/307/);
    const partial=await request('cut').response;
    ok(!partial.saved&&partial.kind==='partial'&&partial.text==='位宽 🧩'&&partial.warning.includes('断开'),'durable partial result');
    await rejects(request('bad').response,/格式/);
    const pending=request('wait');
    await wait(()=>events.some(e=>e.requestId===pending.requestId&&e.type==='thinking'),'waiting');
    await rejects(request('basic').response,/上一条/);
    const start=now();
    await Promise.all([rejects(pending.response,/取消/),invoke('agent_stop',{requestId:pending.requestId})]);
    record('chat.cancel',now()-start);
    const idle=now();
    await rejects(request('idle').response,/长时间|超时/);
    record('chat.stall',now()-idle);
    const burst=now();
    const big=await request('burst').response;
    record('chat.burst',now()-burst);
    ok(big.text.endsWith('第1999行。')&&!events.find(e=>e.text?.includes('LATE')),'ordered chunks and no stale event');
    ok((await history({op:'list',offset:0})).find(u=>u.id===sessionId)?.turns===24,'failed calls not committed');
    await history({op:'delete',id:sessionId});
    ok(!(await history({op:'list',offset:0})).some(u=>u.id===sessionId),'delete');
    const auth=await invoke('agent_tool_scope');
    const runId=crypto.randomUUID();
    const init=now();
    await rejects(invoke('agent_start',{runId,scope:'wrong'}),/授权/);
    await invoke('agent_start',{runId,scope:auth.scope});
    record('tools.start',now()-init);
    await rejects(invoke('agent_prompt',{sessionId,text:'test',runId:'old'}),/断开|启动/);
    const active=now();
    await invoke('agent_prompt',{sessionId,text:'question',runId});
    await wait(()=>events.some(e=>e.runId===runId&&e.event?.type==='assistant/message'),'DSH answer');
    record('tools.reply',now()-active);
    await invoke('agent_stop',{runId});
    const second=crypto.randomUUID();
    const init2=invoke('agent_start',{runId:second,scope:auth.scope});
    await sleep(100);
    await Promise.all([rejects(init2,/已取消|停止|退出/),invoke('agent_stop',{runId:second})]);
    const third=crypto.randomUUID();
    await invoke('agent_stop',{runId:third});
    await rejects(invoke('agent_start',{runId:third,scope:auth.scope}),/取消/);
    off();
    await checkpoint('chat-loopback');
  }
  async function aiPanel(){
    SF.dock.openPanel('agent');
    const panel=$('#agent-panel');
    await paint();
    if (!cfg.modelPort)throw Error('Missing model fixture');
    $('#agent-settings-open').click();
    await wait(()=>!$('#agent-settings').classList.contains('hidden'),'initial AI settings',5000);
    $('#agent-base-url').value='http://127.0.0.1:'+cfg.modelPort+'/v1';
    $('#agent-api-key').value='workbench-test-only';
    $('#agent-model-id').value='Atlas-Chat';
    $('#agent-model-name').value='Atlas Chat';
    $('#agent-dsh-path').value=cfg.dsh;
    $('#agent-timeout').value=5;
    $('#agent-max-tokens').value=4096;
    $('#agent-context-window').value=32768;
    $('#agent-settings-save').click();
    await sleep(250);
    if(!panel.clientHeight||$('.ai-target')?.textContent!=='Atlas-Chat'){
      await capture('setup');
      throw Error('AI setup '+panel.clientHeight+' '+$('.ai-target')?.textContent+' '+$('#agent-settings .agent-settings-error')?.textContent);
    }
    await paint();
    const area=$('#agent-input'),send=$('#agent-send'),log=$('#agent-log');
    const info=out.ai={checks:0};
    const ok=(v,msg)=>{if(!v)throw Error(msg);info.checks++;};
    function type(q){area.value=q;area.dispatchEvent(new Event('input',{bubbles:true}));}
    const response=()=>log.querySelector('.agent-msg.assistant:last-of-type');
    const ask=async q=>{
      type(q);
      const prev=response();
      ok(!send.disabled,'send disabled');
      send.click();
      await wait(()=>response()&&response()!==prev&&!$('#agent-new').disabled,'reply '+q,12000);
      return response();
    };
    const obs=data=>JSON.parse(data.textContent.match(/OBS (\{[^}]+\})/)[1]);
    async function attach(source){
      $('#ai-add').click();
      $('#ai-ref-'+source).click();
      await wait(()=>$('.ai-picked>div'),'added '+source,3000);
      $('.ai-dialog footer .primary').click();
      await wait(()=>!$('.ai-dialog'),'closed');
    }
    return {panel,info,log,area,send,type,ask,ok,obs,response,attach};
  }

  async function aimodel(){
    const {panel,info,log,area,send,type,ask,ok,obs,response,attach}=await aiPanel();
    await capture('empty');
    $('#agent-settings-open').click();
    ok($('#agent-api-key').value===''&&$('#agent-api-key').placeholder.includes('留空'),'masked key');
    ok($('#agent-timeout').value==='5','timeout value');
    $('#agent-base-url').value='http://127.0.0.1:21';
    $('#agent-settings-save').click();
    await wait(()=>$('#agent-settings .agent-settings-error')?.textContent.includes('地址'),'address guard',3000);
    $('#agent-settings-close').click();
    ok($('#agent-api-key').value==='','settings cleared');
    $('#agent-workspace-open').click();
    await wait(()=>!$('#agent-attach-snapshot').disabled,'local scan');
    if(!$('#agent-scan-next').hidden){
      const before=$('.agent-workspace-preview').textContent;
      ok(!before.includes(cfg.root),'snapshot paths relative');
      $('#agent-scan-next').click();
      await wait(()=>!$('#agent-attach-snapshot').disabled&&$('.agent-workspace-preview').textContent!==before,'snapshot page');
      ok(!$('#agent-scan-prev').hidden&&$('.agent-workspace-preview').textContent.includes('161'),'snapshot navigation');
    }
    $('#agent-workspace-close').click();
    const first=obs(await ask('LAB:first'));
    ok(first.turns===0&&!first.root&&!first.attached,'local scan must not attach');
    await attach('document');
    type('LAB:second');
    $('#ai-inspect').click();
    const preview=$('.ai-preview pre').textContent;
    ok(preview.includes('高速采集系统')&&preview.includes('LAB:second')&&!preview.includes(cfg.root),'outgoing preview');
    await capture('preview');
    $('.ai-dialog footer .primary').click();
    await wait(()=>!$('.ai-dialog'),'close preview');
    const current=obs(await ask('LAB:second'));
    ok(!current.root&&current.attached&&current.turns===1,'current attachment');
    const third=obs(await ask('LAB:third'));
    ok(!third.root&&!third.attached&&!third.prior&&third.turns===2,'attachment only once');
    $('#ai-history').click();
    ok(obs(await ask('LAB:fourth')).turns===0,'history off');
    $('#ai-add').click();
    $('.ai-search select').value='hdl';
    $('#ai-query').value='capture_gate';
    $('#ai-query').dispatchEvent(new Event('input'));
    await wait(()=>$$('.ai-hit').some(el=>el.title.includes('capture_gate.sv')),'HDL index');
    const hdl=$$('.ai-hit').find(el=>el.title.includes('capture_gate.sv'));
    hdl.click();
    await capture('reference');
    $('.ai-dialog footer .primary').click();
    const local=await ask('请分析引用中的信号');
    const link=local.querySelector('.ai-ref-number');
    ok(link&&link.title.includes('capture_gate.sv'),'reference link');
    link.click();
    await wait(()=>SF.bench.current.path.endsWith('capture_gate.sv'),'reference jump');
    await paint();await sleep(150);
    const selection=await SF.appActions.assistantSource('selection');
    ok(selection?.text.toLowerCase()==='capture_gate','selected symbol');
    await attach('selection');
    const selected=obs(await ask('LAB:selection'));
    ok(selected.attached&&!selected.root,'selected symbol consent');
    const unsafe=await ask('LAB:unsafe');
    ok(!unsafe.querySelector('img,a')&&!performance.getEntriesByType('resource').some(r=>r.name.includes('example.invalid')),'no automatic image fetch');
    type('LAB:wait');send.click();
    await wait(()=>response()?.textContent.includes('正在推理'),'thinking');
    const backend=SF.api.invoke;
    // Force stop IPC to lag behind a following click, also covering slow hosts.
    SF.api.invoke=async(method,args)=>{
      if(method==='agent_stop')await sleep(90);
      return backend(method,args);
    };
    const stop=now();$('#agent-stop').click();
    await wait(()=>!$('#agent-new').disabled,'cancel');
    record('model.uiCancel',now()-stop);
    ok(response().textContent.includes('已停止'),'stop status');
    const failed=await ask('LAB:cut');
    SF.api.invoke=backend;
    ok(failed.querySelector('.ai-retry')&&failed.textContent.includes('位宽'),'partial response retained '+failed.textContent.slice(-80));
    failed.querySelector('.ai-retry').click();
    ok(area.value==='LAB:cut','recover editor on failure');
    await ask('LAB:limit');
    const burst=await ask('LAB:burst');
    ok(burst.textContent.includes('第1999行'),'burst stream tail');
    ok((await ask('LAB:short')).textContent.includes('输出上限'),'output limit');
    await sleep(2450);
    ok(!log.textContent.includes('LATE')&&!log.textContent.includes('PRIVATE_THINKING'),'no late reply or reasoning');
    info.overflow=panel.scrollWidth-panel.clientWidth;
    ok(info.overflow<=2,'panel overflow');
    $('#agent-new').click();$('#agent-sessions-open').click();
    await wait(()=>$('.agent-session-item .primary:not(:disabled)'),'session list');
    $('.agent-session-item .primary:not(:disabled)').click();
    await wait(()=>!$('#agent-sessions:not(.hidden)')&&log.textContent.includes('LAB:first'),'resume history');
    ok(!log.textContent.includes('LAB:cut')&&!log.textContent.includes('LAB:wait'),'no failed history');
    await checkpoint('model-ui');
  }
  async function aitools(){
    const {panel,info,log,area,send,type,ask,ok,obs,response,attach}=await aiPanel();
    const active=()=>panel.dataset.assistant==='tools';
    $('#ai-mode-tools').click();
    await wait(()=>$('#ai-grant-tools'),'tool disclosure');
    ok($('.ai-scope').textContent.includes(cfg.root),'workspace in consent');
    await capture('tools');
    $('.ai-dialog footer button').click();
    await wait(()=>!$('.ai-dialog'),'declined');
    ok(!active(),'stayed in chat');
    $('#ai-mode-tools').click();
    await wait(()=>$('#ai-grant-tools'),'new consent');
    $('#ai-grant-tools').click();
    await wait(active,'tools active');
    type('question');send.click();await sleep(110);
    $('#agent-stop').click();await paint();
    ok(!$('#agent-new').disabled&&!response(),'cancelled handshake');
    type('question');send.click();
    await wait(()=>$('#ai-grant-tools'),'reconfirm');
    $('#ai-grant-tools').click();
    await wait(()=>log.textContent.includes('助手响应')&&!$('#agent-new').disabled,'tools reply');
    await ask('/compact');
    ok(log.textContent.includes('指令响应'),'slash command');
    type('LAB:wait');send.click();
    await wait(()=>$('#agent-new').disabled,'tool prompt');
    $('#agent-stop').click();
    $('#ai-mode-chat').click();
    await wait(()=>!active(),'plain mode');
    ok(!obs(await ask('LAB:resumed')).root,'independent mode');
    await sleep(2600);
    ok(!log.textContent.includes('LATE'),'detached DSH event');
    await checkpoint('mode-switch');
  }
  async function aisoak(){
    const {ok,log,info,ask}=await aiPanel();
    $('#ai-history').click();
    await measure('collect');
    await checkpoint('before');
    const started=now();
    await frames('chat.long',async()=>{
      for(let i=0;i<93;i++){
        const time=now();
        const row=await ask('LAB:json '+i);
        record(i<31?'chat.firstThird':i<62?'chat.middleThird':'chat.lastThird',now()-time);
        if(!row.textContent.includes('返回整段 JSON'))throw Error('missing chat '+i);
        if(i===60)await checkpoint('sixty-one');
      }
    });
    record('chat.93turns',now()-started);
    info.rows=log.querySelectorAll('.ai-saved').length;
    ok(info.rows<=120&&info.rows>=80,'bounded DOM on saved turns');
    await measure('collect');await checkpoint('trimmed');
    $('.ai-reopen').click();
    await wait(()=>$('.ai-previous'),'latest page');
    ok(log.querySelectorAll('.assistant').length===20,'20 most recent');
    for(let i=0;i<4;i++){
      const old=$('.ai-previous');ok(old&&!old.disabled,'page available '+i);old.click();
      await wait(()=>!old.isConnected,'older turns');
    }
    ok(log.querySelectorAll('.assistant').length===93,'history fully loaded');
    ok($$('.agent-msg.user').every((e,i)=>e.textContent.endsWith('LAB:json '+i)),'history in original order');
    $('#agent-new').click();await paint();
    ok(!$('.agent-msg.assistant'),'conversation cleared');
    await measure('collect');await checkpoint('after');
  }
  async function aiquality(){
    const {ok,type,ask,info,log,attach,area}=await aiPanel();
    await open('Design.md');await SF.bench.setView('source');await paint();
    await attach('document');
    const huge=await ask('LAB:large');
    ok(huge.textContent.includes('字节')&&huge.querySelector('.ai-retry'),'large attachment not silently truncated');
    huge.querySelector('.ai-retry').click();
    ok($('#ai-add').textContent.includes('1'),'recover references');
    $('#agent-new').click();type('');
    await open('Atlas.pdf');
    await wait(()=>SF.bench.viewer?.getDocument(),'current PDF');
    await attach('document');
    $('#ai-inspect').click();
    const text=$('.ai-preview pre').textContent;
    ok(text.includes('Atlas.pdf')&&text.includes('第 1 页')&&!text.includes(cfg.root),'PDF page only');
    $('.ai-dialog footer .primary').click();
    await wait(()=>!$('.ai-dialog'),'dismiss preview');
    const answer=await ask('请指出资料出处');
    ok(answer.querySelector('.ai-ref-number')?.title.includes('第 1 页'),'PDF navigation');
    await open('Atlas.md');answer.querySelector('.ai-ref-number').click();
    await wait(()=>SF.bench.current.path.endsWith('Atlas.pdf'),'return to PDF');
    await wait(()=>SF.bench.viewer?.getDocument(),'active document');
    await paint();
    await checkpoint('typed-and-pdf');
  }
  async function hdlbase(){
    const model=SF.hdl;
    const info=out.hdl={checks:0};
    const ok=(v,label)=>{if (!v) throw Error(label);info.checks++;};
    SF.dock.openPanel('hdl');await paint();
    model.reset();
    const add=name=>model.addFile(cfg.root+'\\'+name);
    ok(add('capture.sv').added&&add('capture_gate.sv').added,'two-file HDL');
    const state=()=>model._state();
    const synth=async(label,expectError=false)=>{
      const started=now();
      if(!await model.synthNow(true))throw Error('start '+label);
      await wait(()=>['ok','error'].includes(state().status),'Yosys '+label,30000);
      record('hdl.'+label,now()-started);
      if(expectError){
        ok(state().status==='error','invalid syntax rejected');
        return;
      }
      if(state().status!=='ok')throw Error(label+' '+state().text?.slice(0,140));
      await wait(()=>state().hasCircuit&&!state().rendering,'DigitalJS render',15000);
      await paint();
    };
    $('#hdl-top').value='capture';
    await frames('hdl.cold',async()=>{
      try{await synth('hierarchical');info.hierarchyOK=true;}
      catch(err){
        if(SF.hdlDesign||!String(err).includes('capture_gate'))throw err;
        info.hierarchyOK=false;
      }
      model.reset();$('#hdl-top').value='capture';
      const single=(await SF.api.readTextFile(cfg.root+'\\capture.sv'))
        .replace(/capture_gate u_gate.*;/,'always_ff @(posedge clk) ready <= rst_n && enable;');
      model.addSource('capture.sv',single);
      await synth('single');
    });
    info.signals=state().wave.signals;
    info.cells=state().stats?.devices;
    info.layout=state().layout;
    model.show('graph');await paint();
    ok(info.cells>0&&info.signals>=5,'circuit ports');
    await capture('schematic');
    model.show('wave');model.startSim();
    await frames('wave',async()=>{await wait(()=>state().wave.samples>=10,'sample wave',12000);});
    model.stopSim();
    await capture('wave');
    model.show('project');await paint();
    for(let i=0;i<5;i++)await synth('warm');
    model.reset();$('#hdl-top').value='';
    model.addSource('broken.sv','module broken(input clk); wire ; endmodule');
    await synth('broken',true);
    model.reset();
    add('RTL\\types\\atlas_pkg.sv');add('RTL\\types\\top.sv');
    $('#hdl-top').value='decoder';
    const started=now();
    await model.synthNow(true);
    await wait(()=>['ok','error'].includes(state().status),'package support',20000);
    info.packageOK=state().status==='ok';
    record('hdl.package',now()-started);
    if(SF.hdlDesign)ok(info.packageOK,'package failed');
    model.reset();$('#hdl-top').value='capture';
    model.addSource('capture.sv',(await SF.api.readTextFile(cfg.root+'\\capture.sv'))
       .replace(/capture_gate u_gate.*;/,'always_ff @(posedge clk) ready <= rst_n && enable;'));
    await synth('recovery');
    await checkpoint('HDL');
  }
  async function hdlproject(){
    const model=SF.hdl;
    const count=cfg.scenario==='hdlscale'?1400:240;
    const info=out.hdl={files:count+1};
    const files=[cfg.root+'\\RTL\\fabric.sv',...Array.from({length:count},(_,i)=>cfg.root+'\\RTL\\stages\\lane_'+String(i).padStart(4,'0')+'.sv')];
    SF.dock.openPanel('hdl');model.reset();await paint();
    const add=async()=>{
      const start=now();
      if(model.addFiles)model.addFiles(files);else for(const f of files)model.addFile(f);
      record('hdl.add',now()-start);await paint();
    };
    await frames('hdl.add',add);
    info.rows=$$('#hdl-proj-files li').length;
    if(model.projectFiles().length!==files.length)throw Error('HDL file count');
    await checkpoint('HDL project');
    const original=SF.api.readTextFile;
    let reads=0;
    SF.api.readTextFile=function(...args){reads++;return original.apply(this,args);};
    await frames('hdl.sources',async()=>{
      for(let i=0;i<5;i++){
        const snapshot=await time(i?'project.warm':'project.first',()=>model.sources());
        if(snapshot.length!==count+1||!snapshot[0].text.includes('module fabric'))throw Error('incomplete sources');
        await paint();
      }
    });
    info.fileReads=reads;
    await open('RTL\\fabric.sv');
    const text=await original.call(SF.api,files[0]);
    const check=async()=>{
      const start=now();
      SF.slang.runNow(files[0],text);
      await wait(()=>!SF.slang.state().running,'project check',35000);
      record('hdl.check',now()-start);
    };
    await frames('hdl.check',check);
    info.service=SF.slang.state().error?'unavailable':'active';
    info.symbols=SF.slang.symbols().length;
    info.diagnostics=SF.slang.diagnostics().length;
    info.modules=SF.slang.modules().length;
    info.lookup=!!SF.slang.definition('lane_'+String(count-1).padStart(4,'0'));
    info.totalReads=reads;
    if(SF.hdlFiles)info.cache=SF.hdlFiles.stats();
    if(SF.hdlDesign&&(info.service!=='active'||!info.lookup||info.modules!==files.length||info.diagnostics))throw Error('HDL index '+JSON.stringify(info)+' '+SF.slang.state().error?.slice(0,200));
    for(let i=0;i<8;i++){
      const start=now();SF.slang.modules();SF.slang.definition('lane_0123');record('hdl.lookup',now()-start);
    }
    SF.api.readTextFile=original;
    await checkpoint('HDL structure');
  }
  async function hdlTransport(useSlices) {
    // Both references import the same bundled modules. Only omit the
    // preload of the two-file fetch adapter in the whole-file control.
    const url=new URL('js/hdl-synth.worker.js',document.baseURI);
    const original=await (await fetch(url)).text();
    if(!original.includes("import './engine-assets.js'")) throw Error('unexpected engine worker');
    const body=(useSlices?original:original.replace("import './engine-assets.js';",''))
      .replace(/^(import\s+.*?')([.][^']+)('.*)$/gm,(_,a,path,b)=>a+new URL(path,url).href+b);
    const entry=URL.createObjectURL(new Blob([body],{type:'text/javascript'}));
    const Base=window.Worker;
    window.Worker=class extends Base {
      constructor(path,options) {
        if (new URL(path,document.baseURI).href===url.href) {
          out.engineStarts=(out.engineStarts||0)+1;
          path=entry;
        }
        super(path,options);
      }
    };
    try {
      await hdlui();
      if(!out.engineStarts) throw Error('no engine instance');
    } finally {
      window.Worker=Base;
      URL.revokeObjectURL(entry);
    }
  }
  async function hdlui(){
    const model=SF.hdl,design=SF.hdlDesign,lang=SF.slang,info=out.hdl={checks:0};
    const ok=(v,label)=>{if (!v) throw Error(label);info.checks++;};
    const query=(selector,value)=>{
      const input=$(selector);input.value=value;input.dispatchEvent(new Event(input.tagName==='SELECT'?'change':'input',{bubbles:true}));
    };
    const selected=()=>$('#code-source').value.slice($('#code-source').selectionStart,$('#code-source').selectionEnd);
    const analyzed=async n=>{
      await wait(()=>design.status().phase!=='running','design result',40000);
      const result=design.result();
      if(!result||design.status().phase!=='ok')throw Error('analysis '+JSON.stringify(design.status()));
      ok(result.files.length===n,'analyzed '+result.files.length+' vs '+n);return result;
    };
    const setRoot=()=>{model.reset();model.show('project');};
    SF.dock.openPanel('hdl');await paint();setRoot();
    $('#hdl-add-set').click();
    await wait(()=>$('.rtl-picker-list label'),'workspace HDL picker');
    query('.rtl-picker input[type=search]','RTL/stages/');
    $('.rtl-picker-tools button').click();
    ok($('.rtl-picker-tools span').textContent.includes('240 已选'),'select matched');
    query('.rtl-picker input[type=search]','fabric.sv');
    $('.rtl-picker-list input').click();$('.rtl-picker-tools button:last-child').click();await paint();
    ok(model.projectFiles().length===241,'add from picker');
    ok($$('#hdl-proj-files li').length<80,'file window');
    const fileList=$('#hdl-proj-files');
    fileList.scrollTop=fileList.scrollHeight;await paint();
    ok(fileList.textContent.includes('lane_0239.sv'),'window end');
    query('#hdl-proj-filter','lane_0238');ok($$('#hdl-proj-files .hdl-proj-row').length===1,'project filter');
    query('#hdl-proj-filter','');
    await open('RTL\\fabric.sv');
    const source=$('#code-source'),path=SF.bench.current.path;
    const s=source.value;
    await time('rtl.first',()=>lang.runNow(path,s));
    const result=await analyzed(241);
    ok(!result.diagnostics.length&&result.nodes.length===241,'241 nodes resolved');
    ok(lang.definition('u_lane_0239')?.path.endsWith('lane_0239.sv'),'instance F12');
    const row=result.nodes.find(n=>n.name==='u_lane_0239'),din=row.signals.find(s=>s.name==='din');
    ok(din.bits===32&&din.net?.startsWith('payload'),'parameterized port '+JSON.stringify(din));
    ok(row.signals.find(s=>s.name==='delayed')?.bits===32,'logic width');
    ok(row.signals.find(s=>s.name==='HI')?.value==='31','local parameter');
    model.show('design');await analyzed(241);await paint();
    ok($$('#rtl-tree .rtl-row').length<70,'virtual hierarchy');
    await capture('structure');
    await frames('rtl.scroll',async()=>{
      const t=$('#rtl-tree');
      for(let i=0;i<30;i++){t.scrollTop=i/29*t.scrollHeight;await next();}
    });
    await paint();ok($('#rtl-tree').textContent.includes('u_lane_0239'),'hierarchy end');
    query('#rtl-search','u_lane_0239');
    $('#rtl-tree .rtl-row').click();
    ok($('#rtl-module').textContent.includes('lane_0239'),'instance inspector');
    ok($('#rtl-members').textContent.includes('32 b'),'width shown');
    SF.dock.toggleGroupMax('hdl');await sleep(350);await paint();
    ok($('#rtl-members [data-signal="din"] .rtl-net'),'net link');
    const pinRect=$('#rtl-pins [data-pin="din"]').getBoundingClientRect();
    const visible=document.elementFromPoint(pinRect.left+4,pinRect.top+5);
    ok(visible?.closest('[data-pin="din"]'),'diagram visible');
    ok($('#rtl-pins').scrollHeight<=$('#rtl-pins').clientHeight+1,'no phantom diagram spacer');
    query('#rtl-search','');
    await paint();
    ok($('#rtl-tree [data-chosen=true]')?.textContent.includes('u_lane_0239'),'selection revealed after search');
    const move=key=>$('#rtl-tree').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    move('Home');move('End');move('ArrowUp');move('ArrowDown');
    ok($('#rtl-tree [data-focus=true]')?.textContent.includes('u_lane_0239'),'keyboard scroll to end');
    await capture('wide');
    $('#rtl-members [data-signal="din"] .rtl-net').click();await paint();
    ok($('#rtl-members [data-signal="payload"]').dataset.chosen==='true','trace to parent');
    query('#rtl-scope','signal');query('#rtl-search','delayed');
    ok($('#rtl-tree').textContent.includes('delayed'),'signal search');
    query('#rtl-scope','node');query('#rtl-search','u_lane_0239');$('#rtl-tree .rtl-row').click();
    SF.dock.toggleGroupMax('hdl');await sleep(310);
    $('#rtl-members [data-signal="din"] button').click();
    await wait(()=>SF.bench.current.path.endsWith('lane_0239.sv')&&selected()==='din','source selection');
    ok(source.value.split('\n').slice(0,2).join('\n').length<source.selectionStart,'port in child');
    await open('RTL\\fabric.sv');await lang.runNow(path,s);
    source.selectionStart=source.selectionEnd=source.value.indexOf('u_lane_0238')+4;
    source.dispatchEvent(new KeyboardEvent('keydown',{key:'F12',bubbles:true,cancelable:true}));
    await wait(()=>SF.bench.current.path.endsWith('lane_0238.sv'),'jump to parameterized instance');
    await paint();ok(source.selectionStart===7,'F12 column '+source.selectionStart);
    const lane=source.value,current=SF.bench.current.path;
    for (let i=0;i<4;i++) await time('rtl.unchanged',()=>lang.runNow(current,lane));
    await time('rtl.edited',()=>lang.runNow(current,lane.replace('lane_0238','lane_1238')));
    ok(!lang.modules().includes('lane_0238')&&lang.modules().includes('lane_1238'),'equal length rename');
    ok(design.result().diagnostics.some(d=>d.code==='UnknownModule'),'caller diagnosis');
    await lang.runNow(current,lane);
    ok(!design.result().diagnostics.length,'changed back');
    const stale=lang.runNow(current,lane.replace('lane_0238','lane_1238'));
    const newer=lang.runNow(current,lane);
    await Promise.all([stale,newer]);ok(lang.modules().includes('lane_0238'),'latest check wins');
    design.open(true);design.cancel();await sleep(40);
    ok(design.status().phase==='cancelled','explicit cancel');
    setRoot();model.addFile(cfg.root+'\\RTL\\types\\broken.sv');model.show('design');await analyzed(1);await paint();
    $('#rtl-issues').click();
    ok($('#rtl-tree').textContent.includes('UnknownModule'),'diagnosis list');
    $('#rtl-tree .rtl-row').click();
    await wait(()=>selected()==='missing_stage','diagnostic selection');
    ok(SF.bench.current.path.endsWith('broken.sv'),'diagnostic file');
    await capture('issue');
    setRoot();model.addFiles([cfg.root+'\\RTL\\include\\span.sv',cfg.root+'\\RTL\\include\\span.svh']);
    model.show('design');const headers=await analyzed(2);
    ok(headers.nodes[0].signals.find(s=>s.name==='value').bits===24,'relative header');
    setRoot();model.addFile(cfg.root+'\\capture.sv');model.addFile(cfg.root+'\\capture_gate.sv');
    await open('capture.sv');
    const changed=source.value.replace('WIDTH = 16','WIDTH = 20');
    source.value=changed;source.dispatchEvent(new InputEvent('input',{bubbles:true,data:'0'}));
    const files=await model.sources();
    ok(files.some(f=>f.text.includes('WIDTH = 20')),'live overlay');
    await lang.runNow(SF.bench.current.path,changed);
    ok(design.result().nodes[0].signals.find(s=>s.name==='sample').bits===20,'editor drives inspector');
    await model.synthNow(true,true);
    await wait(()=>(model._state().hasCircuit&&!model._state().rendering)||model._state().status==='error','fresh circuit');
    ok(model._state().status==='ok','unsaved synth');
    const device=Object.values(model._net().devices).find(d=>d.label==='sample'||d.net==='sample');
    ok(device?.bits===20,'unsaved synth width');
    model.stopSim();
    ok(model._state().synced && model._state().hasWorker,'worker and diagram ready');
    // Hold a real layout just before the SVG paper is thawed. A cancelled
    // previous request must be unable to discard the newer diagram.
    const ready=SF.hdlLayout.ready;
    let release;
    SF.hdlLayout.ready=async g=>{
      const mode=await ready(g);
      return new Promise(resolve=>{release=()=>resolve(mode);});
    };
    await model.synthNow(true);
    await wait(()=>release,'pending layout');
    ok(!$('#hdl-cancel-synth').hidden&&model._state().rendering,'cancel while rendering');
    $('#hdl-cancel-synth').click();
    ok(!model._state().hasCircuit&&!model._state().rendering&&!model._state().synced,'partial drawing released');
    SF.hdlLayout.ready=ready;
    ok(await model.synthNow(false),'retry after cancel');
    await wait(()=>model._state().synced,'diagram commit');
    release();await paint();
    ok(model._state().hasCircuit&&$$('#hdl-paper .hdl-canvas').length===1,'new paper survives stale callback');
    ok(!await model.synthNow(false) && model._state().synced,'cached diagram skips synthesis');
    await checkpoint('HDL UI');
  }
  // Compare the painted SVG endpoints to the physical circles selected
  // by the ORIGINAL graph's {device, port} identities, after transforms.
  function netGeometry(canvas,graph,labels=false) {
    const portKey=(id,name)=>JSON.stringify([String(id),String(name)]);
    const pins=new Map(Array.from(canvas.querySelectorAll('.joint-element .joint-port circle'),pin=>[
      portKey(pin.closest('[model-id]').getAttribute('model-id'),pin.closest('[port]').getAttribute('port')),
      pin.getBoundingClientRect()]));
    const paths=new Map(Array.from(canvas.querySelectorAll('.joint-link:not(.labels)'),group=>[
      group.getAttribute('model-id'),group.querySelector('path.connection')]));
    const links=graph.getLinks();
    const log={links:links.length,ports:pins.size,checked:0,off:0,maxPx:0};
    for(const link of links){
      const stroke=paths.get(String(link.id));
      if(!stroke)continue;
      for(const end of ['source','target']){
        const pin=link.get(end),box=pins.get(portKey(pin.id,pin.port));
        if(!box?.width)continue;
        const p=stroke.getPointAtLength(end==='source'?0:stroke.getTotalLength()).matrixTransform(stroke.getScreenCTM());
        const distance=Math.hypot(p.x-box.left-box.width/2,p.y-box.top-box.height/2);
        log.checked++;
        if(distance>1)log.off++;
        log.maxPx=Math.max(log.maxPx,Math.ceil(distance*100)/100);
      }
    }
    if(!labels)return log;
    const names=Array.from(canvas.querySelectorAll('svg text')).filter(n=>n.getBoundingClientRect().width);
    const title=names.find(n=>n.textContent.includes('capture_lane'));
    log.compact=title?.querySelector('tspan')?.textContent.includes('WIDTH=16');
    log.rawName=!!title?.getAttribute('aria-label')?.startsWith('$paramod');
    log.px=Math.round(title?.getBoundingClientRect().width||0);
    const fields=Array.from(canvas.querySelectorAll('.joint-element .valinput'));
    log.inputs=fields.length;
    log.inputOverflow=fields.filter(n=>{
      const field=n.getBoundingClientRect(),parent=n.closest('.joint-element');
      const body=parent.querySelector('rect.body,rect')?.getBoundingClientRect();
      return !body?.width||!field.width||!field.height||field.left<body.left-1||field.top<body.top-1||
        field.right>body.right+1||field.bottom>body.bottom+1;
    }).length;
    const bounds=names.map(n=>n.getBoundingClientRect());
    log.overlap=0;log.labels=names.length;
    for(let i=0;i<bounds.length;i++)for(let j=0;j<i;j++){
      const a=bounds[i],b=bounds[j];
      if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 &&
          Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)log.overlap++;
    }
    const box=canvas.getBoundingClientRect();
    const area=(canvas.querySelector('.joint-cells-layer')||canvas.querySelector('.joint-viewport')).getBoundingClientRect();
    log.centerError=Math.round(Math.abs(area.y+area.height/2-box.y-box.height/2));
    return log;
  }

  async function hdllayout(){
    const model=SF.hdl,engine=SF.hdlLayout,route=engine.route;
    const info=out.hdl={checks:0,layouts:0,devices:0,links:0,vertices:0,reused:0};
    if (!window.digitaljs) {
      const script=document.createElement('script');
      script.src='vendor/hdl/digitaljs/main.js';
      document.head.appendChild(script);
      await wait(()=>window.digitaljs,'DigitalJS');
    }
    // Reference must use the original live container. getBBox can otherwise
    // return zero in both runs and hide a regression in measured label width.
    const proto=digitaljs.Circuit.prototype,display=proto.displayOn;
    let reference=false;
    proto.displayOn=function(surface) {
      if(reference) {
        surface.style.cssText='';
        $('#hdl-paper').appendChild(surface);
      }
      return display.call(this,surface);
    };
    const ok=(v,label)=>{if(!v)throw Error(label);info.checks++;};
    let active=null,original,oldPaper;
    const ready=async mode=>{
      await wait(()=>active&&model._state().status==='ok'&&!model._state().rendering||model._state().status==='error','layout mode '+mode,20000);
      if (model._state().status==='error')throw Error('layout failed '+model._state().text);
      if (mode==='digitaljs') await original;
      await paint();
      ok(model._state().layout===mode,'mode '+mode+' vs '+model._state().layout);
      const graph=active.circuit._graph;
      const surface=active.paper.el;
      await wait(()=>surface.querySelectorAll('.joint-element').length>=graph.getElements().length&&
        surface.querySelectorAll('.joint-link:not(.labels)').length>=graph.getLinks().length,'all DOM views',12000);
      await paint();
      const points=[...surface.querySelectorAll('.joint-element .joint-port circle')].map(el=>{
        const group=el.closest('.joint-element'),m=el.getCTM(),inv=group.getCTM().inverse().multiply(m);
        return [group.getAttribute('model-id'),+inv.e.toFixed(2),+inv.f.toFixed(2)];
      });
      const strokes=[...surface.querySelectorAll('.joint-link:not(.labels)')].map(e=>e.querySelector('path[d]')?.getAttribute('d'));
      ok(points.length>0&&strokes.every(Boolean),mode+' SVG routing');
      if(mode==='worker')info.ports=(info.ports||0)+points.length;
      const geometry=netGeometry(surface,graph);
      (info.geometry??=[]).push({mode,...geometry});
      ok(geometry.checked===geometry.links*2 && !geometry.off,'all port circles '+mode);
      const devices=graph.getElements().map(c=>[c.id,c.position(),c.size()]);
      const links=graph.getLinks().map(c=>[c.get('source'),c.get('target'),c.vertices()]);
      ok(devices.length>0&&links.length>0,'valid design');
      if (mode==='worker') {
        info.devices+=devices.length;info.links+=links.length;
        info.vertices+=links.reduce((sum,row)=>sum+row[2].length,0);
      }
      if (oldPaper) {
        ok(!oldPaper.el?.isConnected,'old canvas retained');
        ok(!oldPaper._updates?.id,'old frame still active');
      }
      oldPaper=active.paper;
      active=null;
      return JSON.stringify({devices,links,points,strokes});
    };
    window.__rtlCaptureGraph=(circuit,paper)=>{active={circuit,paper};};
    model.reset();SF.dock.openPanel('hdl');model.show('graph');await paint();
    for (const name of ['blinker','mux','fsm','counter8','capture']) {
      model.reset();
      const run=async()=>{
        if(name==='capture'){
          $('#hdl-top').value='capture';model.addFiles(['capture','capture_gate'].map(n=>cfg.root+'\\'+n+'.sv'));
          await model.synthNow(true);
        } else model.loadExample(name);
      };
      reference=true;
      engine.route=(g,graph,Ctor)=>{original=new Ctor().layout(graph);return original;};
      await run();
      const ref=await ready('digitaljs');
      reference=false;
      engine.route=route;
      await model.synthNow(true);
      const moved=await ready('worker');
      if (ref!==moved) {
        const first=JSON.parse(ref).devices,second=JSON.parse(moved).devices;
        const a=JSON.parse(ref),b=JSON.parse(moved);
        out.diff=Object.keys(a).map(k=>[k,a[k].findIndex((item,i)=>JSON.stringify(item)!==JSON.stringify(b[k][i]))]);
        out.widthDiff=first.map((node,i)=>[node[0],node[2].width,second[i][2].width]).filter(t=>t[1]!==t[2]);
      }
      ok(ref===moved,name+' worker coordinates and bends');
      info.layouts++;
      await model.synthNow(true);
      const reused=await ready('cached');
      ok(moved===reused,name+' cached coordinates and bends');
      info.reused++;
    }
    const graph=$('#hdl-paper svg');
    ok(graph&&graph.getBoundingClientRect().width>100,'live svg size');
    model.reset();
    ok(!$('#hdl-paper svg')&&!model._state().hasCircuit,'clear old canvas');
    await checkpoint('HDL layout');
  }
  async function hdlcompat() {
    const h=SF.hdl,design=SF.hdlDesign,info=out.hdl={checks:0};
    const ok=(v,label)=>{if (!v) throw Error(label);info.checks++;};
    const legacy=localStorage.getItem('sf-hdl-settings');
    const file=name=>cfg.root+'\\'+name;
    ok(h.getSources()[1]?.text==='module retained; endmodule','virtual migrated');
    ok(h.hasFile(file('capture.sv')),'relative source migrated');
    ok($('#hdl-device').value==='xc7'&&$('#hdl-set-samples').value==='300','settings preserved');
    SF.dock.openPanel('hdl');await paint();
    $('#hdl-reset').click();
    ok(h.projectFiles().length===0,'reset');
    $('#hdl-undo-list').click();
    ok(h.getSources()[1]?.text==='module retained; endmodule','undo');
    const root=SF.appActions.getWorkspaceRoot();
    const pick=SF.api.pickFolder;
    async function switchTo(path) {
      SF.api.pickFolder=async()=>path;
      $('#btn-open-folder').click();
      await wait(()=>SF.appActions.getWorkspaceRoot()===path,'change workspace');
      await sleep(230);await paint();
    }
    const child=file('RTL');
    await switchTo(child);
    ok(!h.hasFile('capture.sv')&&!h.hasFile('stored.v'),'no cross-project references');
    h.addFile(child+'\\types\\top.sv');
    ok(h.projectFiles().length===1&&h.hasFile('top.sv'),'sample retained only when requested');
    await switchTo(root);
    ok(h.hasFile('capture.sv')&&h.getSources()[1].text.includes('retained'),'old project recovered');
    ok(localStorage.getItem('sf-hdl-settings')===legacy,'v1 record unchanged');
    SF.api.pickFolder=pick;
    h.reset();
    const names=['RTL\\大工程\\host.sv','RTL\\大工程\\metadata.sv'].map(file);
    h.addFiles(names);
    const content=await h.sources();
    info.oversize=content[1].text.length;
    ok(info.oversize>2*1024*1024,'large UTF8 source');
    const design1=await time('rtl.oversize',()=>design.analyze());
    ok(design1.nodes.length===2&&!design1.diagnostics.length,'large companion');
    ok(design1.modules.find(m=>m.name==='metadata').line>41000,'source position past 1 MiB');
    await open('RTL\\大工程\\host.sv');
    $('#hdl-checker').value='cli';
    await time('rtl.cli',async()=>{
      $('#hdl-checker').dispatchEvent(new Event('change'));
      await wait(()=>!SF.slang.state().running,'CLI large file',70000);
    });
    ok(!SF.slang.state().error,'CLI unavailable '+SF.slang.state().error);
    ok(!SF.slang.diagnostics().length&&SF.slang.modules().includes('metadata'),'CLI complete');
    $('#hdl-checker').value='wasm';$('#hdl-checker').dispatchEvent(new Event('change'));
    await wait(()=>!SF.slang.state().running,'return to wasm');
    ok(SF.slang.definition('u_meta')?.line>41000,'WASM restored');
    $('#hdl-device').value='generic';$('#hdl-device').dispatchEvent(new Event('change'));
    await wait(()=>h._state().hasCircuit||h._state().status==='error','unicode synthesis',35000);
    ok(h._state().status==='ok','synthesis with non ASCII path '+h._state().text);
    h.reset();
    await checkpoint('HDL compatibility');
  }
  async function hdlassistant(){
    SF.dock.openPanel('hdl');
    const h=SF.hdl,d=SF.hdlDesign;
    h.reset();
    h.addFiles(['capture.sv','capture_gate.sv'].map(n=>cfg.root+'\\'+n));
    h.show('design');
    await wait(()=>d.status().phase==='ok','valid hierarchy');
    $$('#rtl-tree .rtl-row')[1].click();
    const {ask,obs,attach,ok}=await aiPanel();
    ok(!obs(await ask('LAB:plain')).structure,'not disclosed by default');
    await attach('hdl');
    const current=obs(await ask('LAB:interface'));
    out.ai.interface=current;
    ok(current.structure&&!current.root&&!current.source,'only resolved pins and module');
    const next=obs(await ask('LAB:after'));
    ok(!next.structure&&!next.previousStructure,'not replayed');
    await attach('hdl');
    const message=await ask('检查这个实例的接口');
    const badge=message.querySelector('.ai-ref-number');
    ok(badge.title.includes('capture.u_gate'),'selected reference');
    badge.click();
    await wait(()=>SF.bench.current.path.endsWith('capture_gate.sv'),'HDL source');
    await paint();
    const src=$('#code-source');
    ok(src.value.slice(src.selectionStart,src.selectionEnd)==='capture_gate','definition highlighted');
    await checkpoint('HDL one-shot reference');
  }
  async function hdlsteady(){
    const h=SF.hdl,info=out.hdl={};
    SF.dock.openPanel('hdl');await paint();
    h.reset();$('#hdl-top').value='capture';
    const flat=(await SF.api.readTextFile(cfg.root+'\\capture.sv'))
      .replace(/capture_gate u_gate.*;/,'always_ff @(posedge clk) ready <= rst_n && enable;');
    h.addSource('capture.sv',flat);
    h.show('graph');await paint();
    const host=$('#hdl-paper');
    const run=async key=>{
      const old=host.querySelector('svg');
      const start=now();
      if(!await h.synthNow(true))throw Error('start '+key);
      await wait(()=>['ok','error'].includes(h._state().status),'Yosys '+key,30000);
      if(h._state().status!=='ok')throw Error('failed '+key+' '+h._state().text?.slice(0,120));
      record(key+'.result',now()-start);
      const {devices,connectors}=h._state().stats;
      await wait(()=>{
        const svg=host.querySelector('svg');
        if(!svg||old===svg||h._state().rendering||!svg.getBoundingClientRect().width)return false;
        info.devices=svg.querySelectorAll('.joint-element').length;
        info.wires=svg.querySelectorAll('.joint-link:not(.labels)').length;
        info.expected=[devices,connectors];
        return info.devices>=devices&&info.wires>=connectors;
      },'complete graph',5000);
      await paint();
      record(key+'.display',now()-start);
    };
    await frames('first',()=>run('first'));
    await frames('repeat',async()=>{
      for(let i=0;i<10;i++)await run('repeat');
    });
    await capture('repeat');
    await checkpoint('Visible SVG');
  }
  async function hdlpaint(){
    out.parts=[];
    window.__rtlTime=(id,fn)=>{
      const start=now();
      try{return fn();}finally{
        const dt=now()-start;
        if(dt>=2)out.parts.push([id,+start.toFixed(1),+dt.toFixed(1)]);
      }
    };
    window.__rtlCaptureGraph=(c,p)=>{
      for(const id of ['freeze','unfreeze','remove','sortViews','updateViewsBatch','checkViewport','notifyAfterRender','resetViews','transformToFitContent','getContentBBox','getContentArea','scaleContentToFit','setDimensions','render','resetCells']){
        const fn=p[id];
        if(typeof fn==='function')p[id]=function(...args){return __rtlTime(id,()=>fn.apply(this,args));};
      }
    };
    await hdlsteady();
  }
  async function hdlmenu(){
    const h=SF.hdl,info=out.hdl={checks:0};
    const ok=(v,msg)=>{if(!v)throw Error(msg);info.checks++;};
    SF.ctxmenu?.setSmartEnabled(false);
    h.reset();
    SF.dock.openPanel('files');await paint();
    const row=n=>$$('#file-tree .tree-row').find(el=>el.dataset.path?.endsWith(n));
    await wait(()=>row('capture.sv')&&row('capture_gate.sv'),'RTL rows');
    const command=async(node,name)=>{
      node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:135,clientY:150,button:2}));
      await paint();
      const buttons=$$('.dock-menu-tab:not(.hidden) button,#context-menu .ctx-item').filter(e=>e.getBoundingClientRect().width>0);
      const cmd=buttons.find(b=>b.textContent.includes(name));
      ok(cmd,'missing '+name+' '+buttons.map(b=>b.textContent).join(' '));
      cmd.click();await paint();
    };
    await command(row('capture.sv'),'加入 HDL IDE 工程');
    ok(h.hasFile(row('capture.sv').dataset.path),'tree add');
    await command(row('capture.sv'),'从 HDL IDE 工程移除');
    ok(!h.hasFile(row('capture.sv').dataset.path),'tree remove');
    await command(row('capture.sv'),'加入 HDL IDE 工程');
    SF.dock.closePanel('hdl');await paint();
    await command(row('capture_gate.sv'),'在 HDL IDE 里综合');
    await wait(()=>h._state().sim&&h._state().wave.samples>1,'tree simulation',12000);
    ok($('#hdl-paper').getBoundingClientRect().width>0&&h._state().tab==='graph','graph activated');
    h.stopSim();
    await command($('#hdl-panel .hdl-tab'),'综合并仿真');
    await wait(()=>h._state().sim,'menu simulation',8000);
    h.stopSim();
    ok(h.projectFiles().length===2,'two files');
    await checkpoint('HDL menu');
  }
  async function brand() {
    const ok=(v,t)=>{if(!v)throw Error(t);(out.passed||=[]).push(t);};
    const fire=(el,key,props={})=>el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...props}));
    const logo=$('.tb-logo'),box=$('#help-editor'),input=$('#help-search');
    const query=text=>{input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));};
    ok(!$('#boot-splash')||$('#boot-splash').classList.contains('boot-hide'),'splash leaves');
    ok($('.tb-logo img').complete&&$('.tb-logo img').naturalWidth,'logo loaded');
    logo.focus();logo.click();await paint();
    ok(document.activeElement===input,'focus in help');
    ok(box.matches(':modal')&&!logo.matches(':focus'),'background inert');
    ok(box.clientHeight>400&&box.getBoundingClientRect().bottom<=innerHeight,'modal content visible');
    ok(!box.classList.contains('hidden')&&$('#help-version').textContent.startsWith('v'),'visible version');
    await $('#help-sec-start img').decode();
    ok($$('#help-editor img[src$="digwriter.svg"]').length===1,'about mark');
    await capture('about');
    query('F12');await paint();
    ok($$('#help-editor .help-table tr:not(.hidden)').some(r=>r.textContent.includes('定义')),'HDL shortcut');
    query('HDL 端口');
    ok(!$('#help-sec-workshop').classList.contains('hidden'),'help phrases');
    ok($('#donate-editor').classList.contains('hidden'),'no unrelated results');
    query('nxrz-invalid-query');
    ok($('#help-status').textContent.includes('没有找到'),'no results text');
    fire(input,'Escape');ok(!box.classList.contains('hidden')&&!input.value,'first Escape clears');
    const link=$('#help-editor a[href="#help-sec-keys"]'),hash=location.hash;
    link.click();await paint();
    ok($('.help-body').scrollTop>0&&location.hash===hash,'local navigation');
    fire(link,'f',{ctrlKey:true});
    ok(document.activeElement===input,'find scope');
    query('ctrl+shift+f');
    ok(!$('#help-sec-keys').classList.contains('hidden'),'compact shortcut');
    await capture('find');
    query('');
    box.style.width='342px';await paint();
    for (const selector of ['.help-head','#help-sec-start','.help-toc','.help-body']) {
      const el=box.querySelector(selector);
      if (el.scrollWidth>el.clientWidth+1) {
        const edge=el.getBoundingClientRect().right;
        out.overflow=Array.from(el.querySelectorAll('*')).filter(node=>node.getBoundingClientRect().right>edge+2)
          .slice(0,6).map(node=>[node.tagName,node.className,node.textContent.slice(0,28)]);
      }
      ok(el.scrollWidth<=el.clientWidth+1,'narrow overflow '+selector+' '+el.scrollWidth+' / '+el.clientWidth);
    }
    await capture('narrow');
    box.style.width='';
    fire(input,'Escape');
    ok(box.classList.contains('hidden')&&document.activeElement===logo,'restore focus');
    logo.click();query('1.15.5');
    ok($('details.help-changes').open,'historical versions');
    $('#help-close-top').click();logo.click();
    ok(!input.value&&!$('details.help-changes').open,'reset search');
    $('#help-close').click();
  }
  function keepDiagnostics() {
    const list=[];
    function watch(value,type) {
      if (cfg.retain && value && ['large-H1','small-H1','viewer','tab-pdf'].includes(type)) {
        Object.defineProperty(value,'__benchView',{configurable:true,value:type});
      }
      if (value) list.push({ref:new WeakRef(value),type});
    }
    function documentState() {
      const bench=SF.bench;
      watch(bench.current,'owner-'+bench.current.kind);
      for (const tab of bench.tabs) {
        if (tab.path!==bench.current.path) continue;
        watch(tab,'tab-'+tab.kind);
        if (tab.kind==='md') {
          const name=tab.path.endsWith('Excerpt.md')?'large':tab.path.endsWith('Registers.md')?'register':'small';
          for (const el of $$('#doc h1,#doc h2,#doc p,#doc table,#doc pre,#doc svg,#doc .regmap-slot'))
            watch(el,name+'-'+el.tagName);
        }
      }
    }
    function finish() {
      for(const name of ['.pdfv-scroll','.pdfv-canvas','.pdf-viewer','.pdfv-page','.viewer-pdf-layer','.tree-row','.tab'])
        for (const el of $$(name)) watch(el,name);
      for(const tab of SF.bench.tabs) watch(tab.viewerLayer?.__viewer,'viewer');
    }
    async function check() {
      await sleep(1500);await measure('collect');await paint();await sleep(120);await measure('collect');await paint();
      if(cfg.retain) await measure('retainers');
      const result=out.retained={};
      for(const {ref,type} of list) {
        const count=(result[type]||={created:0,alive:0,detached:0});
        count.created++;
        const node=ref.deref();
        if (!node) continue;
        count.alive++;
        if (node.isConnected===false) count.detached++;
      }
      await checkpoint('settled');
    }
    return {documentState,finish,check};
  }
  // Fixed work and cadence. Do not include long idle spans in frame quantiles.
  async function soak() {
    const bench=SF.bench,pick=SF.api.pickFolder;
    const peer=cfg.root.replace(/\\AtlasProject$/,'\\TestPeer');
    if (peer===cfg.root) throw Error('Unexpected fixture path');
    const rounds=cfg.scenario==='soak'?60:3;
    const layer='.viewer-pdf-layer:not(.hidden) ';
    const ready=()=>$(layer+'.pdfv-canvas')?.width>20;
    const state=out.soak={cycles:[],rounds};
    const trace=cfg.scenario==='retention'?keepDiagnostics():null;
    const pause=ms=>sleep(Math.max(0,ms));
    const period=rounds===60?30000:3000;
    const begin=now();
    let root=cfg.root;
    async function file(name) {
      const path=root+'\\'+name;
      await bench.openFile(path);
      if (bench.current.path!==path) throw Error('Did not open '+name);
      if (name.endsWith('.pdf')) await wait(ready,'paint '+name);
      trace?.documentState();
      if (bench.current.path.endsWith('\\Atlas.md') && bench.current.md.includes('Second workspace.')!==(root===peer))
        throw Error('Incorrect contents');
      await paint();
    }
    try {
      for(let i=0;i<rounds;i++) {
        const start=now();
        const cycle={round:i,ms:Math.round(start-begin)};
        state.cycles.push(cycle);
        await frames('soak.active',async()=>{
          if(i) {
            root=i%2?peer:cfg.root;
            SF.api.pickFolder=async()=>root;
            await time('soak.usable',async()=>{
              await time('soak.root',async()=>{
                $('#btn-open-folder').click();
                await wait(()=>SF.appActions.getWorkspaceRoot()===root,'change workspace');
              });
              // Include session restore when supported. Legacy boots to a blank tab strip.
              if (SF.sessions?.settled) await SF.sessions.settled();
              else await wait(()=>!bench.tabs.length,'previous project closed');
              if (bench.current.path!==root+'\\Atlas.md') {
                await bench.openFile(root+'\\Atlas.md');
                if (bench.current.path!==root+'\\Atlas.md') {
                  cycle.retry=1;
                  await sleep(400);
                  await file('Atlas.md');
                }
              }
              await wait(()=>$('#doc h1') && bench.current.path===root+'\\Atlas.md','first doc');
              await paint();
            });
          }
          if (bench.current.md.includes('Second workspace.')!==(root===peer)) throw Error('Restored wrong project');
          for(const name of ['capture_gate.sv','capture.sv','Channels\\bank-023\\ch-1199.md','Registers.md','Excerpt.md'])
            await time('soak.text',()=>file(name));
          const sheets=['Atlas.pdf','Power.pdf','IO.pdf','Routing.pdf'];
          for(const name of sheets) await time('soak.pdf',()=>file(name));
          for(let n=0;n<8;n++) await time('soak.tab',()=>file(sheets[n%4]));
          const scroll=$(layer+'.pdfv-scroll');
          await frames('soak.scroll',async()=>{
            for(let k=0;k<50;k++){scroll.scrollTop+=30;await next();}
            scroll.scrollTop=0;
          });
          for(const label of ['放大','缩小']) {
            await time('soak.zoom',async()=>{$(layer+'.pdfv-btn[title="'+label+'"]').click();await paint();});
            await sleep(180);
          }
          for(const id of ['outline','annot','files']) {
            await time('soak.panel',async()=>{if(!SF.dock.openPanel(id)) throw Error(id);await paint();});
            await sleep(60);
          }
          await file('Atlas.md');
          if(bench.tabs.length!==10) throw Error('Tab count '+bench.tabs.length);
        });
        trace?.finish();
        cycle.busy=Math.round(now()-start);
        cycle.tabs=bench.tabs.length;
        cycle.surfaces=$$('.pdf-viewer').length;
        cycle.nodes=(await measure('dom')).nodes;
        cycle.heap=(await measure('heap')).usedSize;
        cycle.elements=document.getElementsByTagName('*').length;
        cycle.workers=SF.pdfWorkers?.stats()?.workers;
        if(i%10===0 || i===rounds-1) await checkpoint('active-'+(i+1));
        else await report(false);
        await pause(begin+(i+1)*period-now());
        cycle.idleHeap=(await measure('heap')).usedSize;
      }
      state.elapsed=Math.round(now()-begin);
      await checkpoint('before-close');
      await bench.closeAllTabs();await paint();await sleep(600);
      await checkpoint('closed');
      await measure('collect');await paint();await sleep(350);
      await checkpoint('released');
      if (trace) {
        // The temporary picker closes over the same scope as the final
        // scroll port. Restore it before testing reachability.
        SF.api.pickFolder=pick;
        await trace.check();
      }
      state.remaining={tabs:bench.tabs.length,viewers:$$('.pdf-viewer').length,workers:SF.pdfWorkers?.stats()?.workers};
      if(state.remaining.tabs || state.remaining.viewers || state.remaining.workers) throw Error('Resource retained');
    } finally {SF.api.pickFolder=pick;}
  }
  async function switchrisk() {
    const b=SF.bench, api=SF.api, pick=api.pickFolder, status=out.switchrisk={};
    const active=cfg.root+'\\Excerpt.md';
    await open('Excerpt.md');
    await paint();
    try {
      let count=0;
      api.pickFolder=async()=>null;
      $('#btn-open-folder').click();await sleep(200);await paint();
      status.cancelKeepsTabs=b.tabs.length===2 && b.current.path===active;
      const change=api.setWorkspace;
      api.setWorkspace=async path=>{count++;return change(path);};
      api.pickFolder=async()=>cfg.root+'\\missing';
      $('#btn-open-folder').click();await sleep(500);await paint();
      status.failureKeepsTabs=b.tabs.length===2 && b.current.path===active;
      status.failureKeepsRoot=SF.appActions.getWorkspaceRoot()===cfg.root && await api.workspaceRoot()===cfg.root;
      status.requests=count;
      status.visible=b.tabs.length;
      api.setWorkspace=change;
      if(SF.sessions && !Object.values(status).every(Boolean)) throw Error('Lost an existing session');
    } finally {api.pickFolder=pick;}
  }
  async function artwork() {
    const api=SF.api, bench=SF.bench;
    const diagram=cfg.root+'\\Atlas.drawio';
    const check=(ok,label)=>{if (!ok) throw Error(label);(out.passed||=[]).push(label);};
    const page=(id,name,text)=>'<diagram id="'+id+'" name="'+name+'"><mxGraphModel dx="800" dy="600" grid="1"><root>'+
      '<mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="label" value="'+text+'" vertex="1" parent="1">'+
      '<mxGeometry x="60" y="140" width="190" height="72" as="geometry"/></mxCell></root></mxGraphModel></diagram>';
    const xml='<mxfile host="Atlas" version="1">'+page('one','Capture','ADC')+page('two','Route','Receiver')+'</mxfile>';
    await api.writeTextFile(diagram,xml);
    await bench.openFile(diagram);
    const frame=$('#drawio-frame');
    await wait(()=>frame.contentWindow.__sfUi?.editor?.graph?.model?.getCell('label'),'native drawing',40000);
    await sleep(1600);
    const draw=SF.drawio, ui=frame.contentWindow.__sfUi, live=ui.editor.graph.model;
    const set=value=>live.setValue(live.getCell('label'),value);
    const parse=text=>new DOMParser().parseFromString(text,'application/xml');
    const snap=async()=>parse(await draw.serialize());
    const doc=await snap(), info=out.artwork={pages:doc.querySelectorAll('diagram').length};
    check((await api.readTextFile(diagram))===xml,'no write on open');
    if(!draw.ready) {
      set('Edited before close');
      await bench.closeTab(diagram);await sleep(200);
      info.immediate=(await api.readTextFile(diagram)).includes('Edited before close');
      return;
    }
    check(draw.ready() && info.pages===2 && ui.pages.length===2,'two editable pages');
    check(doc.querySelector('diagram[id="two"] mxCell[id="label"]').getAttribute('value')==='Receiver','inactive page');
    ui.selectPage(ui.pages[1]);await paint();
    check(live.getCell('label')?.value==='Receiver','native page switch');
    await draw.flush();
    check(await api.readTextFile(diagram)===xml,'no write on page navigation');
    if(SF.dock.revealPanel){
      set('Pending Route');
      SF.dock.applyPreset('coding');await paint();
      const dock=SF.dock;
      dock.togglePanelFloat('editor'); await paint();
      dock.togglePanelFloat('editor'); await paint();
      dock.closePanel('editor'); await paint();
      dock.revealPanel('editor'); await paint();
      check(frame.contentWindow.__sfUi===ui && live.getCell('label')?.value==='Pending Route',
        'same native diagram and current page after move');
    }
    set('Route 01');
    const write=api.writeDoc;let release,start;
    const gate=new Promise(r=>release=r),pending=new Promise(r=>start=r);
    api.writeDoc=async(...args)=>{start();await gate;return write(...args);};
    const saving=draw.flush();
    await Promise.race([pending,sleep(1800)]);
    set('Route 02');release();check(await saving,'await last edit');
    api.writeDoc=write;
    ui.selectPage(ui.pages[0]);await paint();set('ADC 02');
    await bench.closeTab(diagram);
    const contents=await api.readTextFile(diagram),result=parse(contents);
    info.immediate=contents.includes('ADC 02');
    check(!bench.findTab(diagram) && info.immediate,'last edit on close');
    for (const [id,value] of [['one','ADC 02'],['two','Route 02']]) {
      check(result.querySelector('diagram[id="'+id+'"] mxCell[id="label"]')?.getAttribute('value')===value,'retained '+id);
    }
    check(result.documentElement.getAttribute('host')==='Atlas','file metadata');
    await bench.openFile(diagram);await wait(()=>draw.ready(),'reopen');
    check(live.getCell('label')?.value==='ADC 02','read saved diagram');
    set('Keyboard save');
    const native=frame.contentWindow;
    const saveKey=new native.KeyboardEvent('keydown',{key:'s',ctrlKey:true,cancelable:true,bubbles:true});
    native.dispatchEvent(saveKey);
    check(saveKey.defaultPrevented,'key belongs to host');
    await wait(()=>!bench.findTab(diagram)?.dirty,'draw keyboard save',3000);
    const keyed=await api.readTextFile(diagram);
    check(keyed.includes('Keyboard save'),'saved from native editor');
    set('Retry');
    api.writeDoc=async()=>{throw Error('test: readonly');};
    await bench.closeTab(diagram);
    check(bench.current.path===diagram && draw.isOpen() && bench.findTab(diagram)?.dirty,'failed save keeps editor');
    check(await api.readTextFile(diagram)===keyed,'failed save keeps disk');
    api.writeDoc=write;
    await open('Atlas.md');
    check((await api.readTextFile(diagram)).includes('Retry')&&!draw.isOpen(),'retry then switch');
    await bench.closeTab(diagram);
    const compressed=cfg.root+'\\XL.dio';
    const Win=frame.contentWindow;
    const comp=xml.replace(/<mxGraphModel[^>]*>.*?<\/mxGraphModel>/g,v=>Win.Graph.compress(v))
      .replace('<mxfile ','<mxfile extra="'+'x'.repeat(1100000)+'" ');
    await api.writeTextFile(compressed,comp);
    await bench.openFile(compressed);await wait(()=>draw.ready(),'large compressed diagram');
    check(live.getCell('label')?.value==='ADC','compressed pages load');
    set('Compressed');
    await bench.closeTab(compressed);
    const stored=parse(await api.readTextFile(compressed));
    check(stored.documentElement.getAttribute('extra')?.length===1100000,'large file metadata');
    check(Win.Graph.decompress(stored.querySelector('diagram[id="one"]').textContent).includes('Compressed'),'compressed edits');
    check(Win.Graph.decompress(stored.querySelector('diagram[id="two"]').textContent).includes('Receiver'),'compressed inactive page');
    await api.writeTextFile(diagram,'<invalid/>');
    await bench.openFile(diagram);await sleep(200);
    info.invalid={ready:draw.ready(),active:bench.current.path===diagram,inert:frame.inert,visible:frame.style.visibility,status:$('#save-status').textContent};
    check(!draw.ready() && frame.inert,'invalid graph disables editing');
    await bench.closeTab(diagram);
    check((await api.readTextFile(diagram))==='<invalid/>','invalid graph preserved');
  }
  async function circuitflow() {
    const path=cfg.root+'\\Vref.cir',api=SF.api,bench=SF.bench;
    const check=(ok,label)=>{if (!ok) throw Error(label);(out.passed||=[]).push(label);};
    const data=r=>['$ 1 5.0E-6 10 63 10.0 62','v 112 368 112 48 0 0 40.0 10.0 0.0',
      'w 112 48 240 48 0','r 240 48 240 208 0 '+r,'r 240 208 240 368 0 22000','w 112 368 240 368 0','O 240 208 304 208 1',''].join('\n');
    const body=data(13000);
    await api.writeTextFile(path,body);
    const lab=SF.circuitLab;
    await bench.openFile(path);
    await wait(()=>lab.ready()&&lab.path===path,'native sim import',40000);
    const frame=$('#circuit-lab-frame'),win=frame.contentWindow,sim=win.CircuitJS1;
    check(sim.exportCircuit().includes('13000'),'resistance loaded');
    await sleep(2300);
    check(await api.readTextFile(path)===body,'normalization does not rewrite file');
    check(await api.readOptionalText(path+'.bak')===null,'no premature backup');
    async function adjust(r) {
      win.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Shift',bubbles:true}));
      await sim.importCircuit(data(r),false);
      sim.setSimRunning(false);
      await paint();
      check(sim.exportCircuit().includes(String(r)),'editor '+r);
    }
    await adjust(17000);
    if(SF.dock.revealPanel){
      SF.dock.applyPreset('proof');await paint();
      SF.dock.closePanel('editor');await paint();
      SF.dock.revealPanel('editor');await paint();
      check(frame.contentWindow.CircuitJS1===sim && sim.exportCircuit().includes('17000'),
        'same simulator and resistance after preset, close and reopen');
    }
    const save=api.writeDoc;
    api.writeDoc=async()=>{throw Error('test: readonly');};
    await bench.closeTab(path);
    check(bench.current.path===path&&lab.ready(),'failure keeps original canvas');
    check(await api.readTextFile(path)===body,'failed save keeps original bits');
    check(await api.readTextFile(path+'.bak')===body,'backup matches original bits');
    api.writeDoc=save;
    await bench.closeTab(path);
    check((await api.readTextFile(path)).includes('17000'),'committed on close');
    check(!bench.findTab(path) && !lab.path,'editor released');
    await bench.openFile(path);await wait(()=>lab.ready(),'native sim reload');
    check(sim.exportCircuit().includes('17000'),'resistance restored');
    await adjust(27000);
    await wait(()=>!bench.findTab(path)?.dirty,'background save',6500);
    check((await api.readTextFile(path)).includes('27000'),'auto-saved netlist');
    await adjust(37000);
    const saveKey=new win.KeyboardEvent('keydown',{key:'s',ctrlKey:true,cancelable:true,bubbles:true});
    win.dispatchEvent(saveKey);
    check(saveKey.defaultPrevented,'Ctrl+S consumed by circuit editor');
    await wait(()=>!bench.findTab(path)?.dirty,'circuit keyboard save',3000);
    check((await api.readTextFile(path)).includes('37000'),'key saved netlist');
    const blank=cfg.root+'\\Empty.cir';
    await api.writeTextFile(blank,'');
    await bench.openFile(blank);await wait(()=>lab.ready()&&lab.path===blank,'open empty');
    check(sim.getElements().length===0,'empty does not inherit the previous circuit');
    await bench.closeTab(blank);
    check((await api.readTextFile(blank))==='','empty retained on disk');
    await open('Atlas.md');
    check(!lab.path && frame.inert,'hidden simulation released');
  }
  async function sessiontrial() {
    const bench=SF.bench;
    const pad=n=>String(n).padStart(3,'0');
    const paths=Array.from({length:120},(_,i)=>cfg.root+'\\Channels\\bank-'+pad(i%24)+'\\ch-'+pad(i)+'.md');
    const stat=out.sessions={};
    async function go(path) {
      await bench.openFile(path);await paint();
      if (bench.current.path!==path) throw Error('Active path lost');
    }
    await frames('tabs.open',async()=>{
      for(const path of paths) await time('tabs.add',()=>go(path));
    });
    stat.tabs=bench.tabs.length;
    stat.buttons=$$('#tabs .tab').length;
    if(stat.tabs!==paths.length+1) throw Error('Tab mismatch');
    await checkpoint('tabs-loaded');
    let added=0,removed=0;
    const observer=new MutationObserver(m=>{
      for (const item of m) {added+=item.addedNodes.length;removed+=item.removedNodes.length;}
    });
    observer.observe($('#tabs'),{childList:true});
    await frames('tabs.busy',async()=>{
      for(let i=0;i<40;i++) await time('tabs.jump',()=>go(paths[i*73%paths.length]));
    });
    observer.disconnect();
    stat.inserted=added;stat.removed=removed;
    await checkpoint('tabs-switched');
    await time('tabs.close',async()=>{await bench.closeAllTabs();await paint();});
    await sleep(450);
    await measure('collect');await paint();await checkpoint('tabs-gc');
    if (bench.tabs.length) throw Error('Tabs not released');
  }
  async function projectguards() {
    const api=SF.api,bench=SF.bench,actions=SF.appActions;
    const peer=cfg.root.replace(/\\AtlasProject$/,'\\TestPeer');
    const check=(ok,label)=>{if (!ok) throw Error(label);(out.passed||=[]).push(label);};
    const select=path=>actions.switchWorkspace(path);
    const owner=bench.current;
    const target=cfg.root+'\\Atlas.md';
    const before=api.listDir;
    api.listDir=async path=>{if(path===peer)throw Error('test: access changed');return before(path);};
    check(!await select(peer),'directory listing failed');
    check(await api.workspaceRoot()===cfg.root && actions.getWorkspaceRoot()===cfg.root,'both roots restored');
    check(bench.current===owner&&bench.tabs.length===1,'previous tab kept');
    check(!$('#dock-root').inert,'surface unlocked');
    api.listDir=before;
    const note={note:'keep',quote:'Atlas',updatedAt:1,id:'test',start:0,end:1,path:[0]};
    const ann=cfg.root+'/.digwriter/annotations/Atlas.md.json';
    const write=api.createTextFile;
    check(await api.readOptionalText(ann)===null,'no empty note on read');
    api.createTextFile=async function (name,content) {
      if (name.endsWith('/annotations/Atlas.md.json')) throw Error('test: unavailable');
      return write(name,content);
    };
    SF.collab.saveAnnotations(target,[note]);
    check(!await select(peer),'annotation failure cancels switch');
    check(await api.workspaceRoot()===cfg.root && bench.current===owner,'annotation preserves owner');
    api.createTextFile=write;
    let unblock;
    const raw=api.readDoc;
    api.readDoc=async path=> {
      if (path===cfg.root+'\\Design.md') {
        const value=await raw(path);
        await new Promise(resolve=>unblock=resolve);
        return value;
      }
      return raw(path);
    };
    const reading=bench.openFile(cfg.root+'\\Design.md');
    await wait(()=>unblock,'pending read');
    let requests=0;
    const set=api.setWorkspace;
    api.setWorkspace=async picked=>{requests++;await sleep(65);return set(picked);};
    const once=select(peer);
    check(once===select(peer),'double click shares work');
    await sleep(28);check($('#dock-root').inert,'surface temporarily isolated');
    check(await once,'commit root');
    check(requests===1,'one request');
    unblock();await reading;
    api.readDoc=raw;api.setWorkspace=set;
    check(actions.getWorkspaceRoot()===peer && !(bench.tabs.some(t=>t.path.startsWith(cfg.root))),'late read cancelled');
    await bench.openFile(peer+'\\Atlas.md');
    check(bench.current.md.includes('Second workspace.'),'peer contents');
    check(await api.readOptionalText(peer+'/.digwriter/annotations/Atlas.md.json')===null,'no peer notes');
    check(await select(cfg.root),'return success');
    check(JSON.parse(await api.readTextFile(ann)).annotations[0].note==='keep','flushed under previous root');
    if (!bench.current.path) await open('Atlas.md');
    check(!bench.current.md.includes('Second workspace.'),'original contents');
    await bench.closeAllTabs();
    check(!bench.tabs.length && !bench.current.path,'user close all');
  }
  async function gitreload() {
    // Invoke the same lifecycle callbacks as an actual checkout, without touching any repository.
    const api=SF.api,actions=SF.appActions,b=SF.bench;
    const check=(ok,label)=>{if (!ok)throw Error(label);(out.passed||=[]).push(label);};
    const file=cfg.root+'\\Atlas.md', code=cfg.root+'\\capture.sv';
    const original=await api.readDoc(file);
    await open('capture.sv');
    await actions.openRemoteDoc({sessionId:'fixture',remotePath:'/home/lab/test.sv',mode:'agent',label:'loopback',content:'module shadow; endmodule'});
    const remote=b.current;
    check(remote.remote?.sessionId==='fixture','in-memory remote tab');
    await actions.prepareGitSwitch();
    const read=api.readDoc,calls=[];
    api.readDoc=async path=>{calls.push(path);if(path===code)throw Error('test: temporarily unavailable');return read(path);};
    await api.writeTextFile(file,original+'\nUpdated fixture.\n');
    await actions.reloadAfterGitChange();
    check(!calls.some(f=>f.startsWith('remote://')),'local reads only');
    check(remote===b.current && b.findTab(remote.path)?.md.includes('shadow'),'active remote retained');
    check(!!b.findTab(code)?.md,'unreadable local remains open');
    await open('Atlas.md');
    check(b.current.md.endsWith('Updated fixture.\n'),'refreshed local');
    await b.setView('source');await paint();
    const area=$('#source'),before=area.value;
    let release;
    api.readDoc=async path=>{
      if(path===file) {
        await new Promise(r=>release=r);
        return 'stale';
      }
      return read(path);
    };
    const reload=actions.reloadAfterGitChange();
    await wait(()=>release,'delayed Git refresh');
    area.setRangeText('edited',0,0);area.dispatchEvent(new Event('input',{bubbles:true}));
    release();await reload;
    check(b.findTab(file).dirty && area.value==='edited'+before,'edit outranks stale reload');
    api.readDoc=read;
    await b.saveNow(true);
    check((await read(file)).startsWith('edited'),'durable edit');
    await actions.closeRemoteSession('fixture');
  }
  async function sessions() {
    const b=SF.bench,s=SF.sessions,actions=SF.appActions,api=SF.api,store=SF.sessionStore;
    const file=x=>cfg.root+'\\'+x;
    const check=(ok,label)=>{if(!ok)throw Error(label);(out.passed||=[]).push(label);};
    const stat=out.sessions={};
    const peer=cfg.root.replace(/\\AtlasProject$/,'\\TestPeer');
    const key=(code,shift=false)=>document.body.dispatchEvent(new KeyboardEvent('keydown',{
      key:code,bubbles:true,ctrlKey:true,shiftKey:shift,cancelable:true}));
    await s.settled();
    if(cfg.scenario==='sessionhorde'||cfg.scenario==='sessionmany') {
      const pad=n=>String(n).padStart(3,'0');
      const all=Array.from({length:1200},(_,i)=>({file:'Channels/bank-'+pad(i%24)+'/ch-'+pad(i)+'.md'}));
      if (cfg.scenario==='sessionhorde') {
        await b.closeAllTabs();await s.flush();
        await store.save({root:cfg.root,tabs:all,active:all.at(-1).file});
        out.reads=0;
        await time('tabs.mount',()=>s.restore(cfg.root));
      } else stat.restored=elapsed();
      await paint();
      stat.reads=out.reads;
      stat.active=b.current.path.endsWith('ch-1199.md');
      stat.buttons=$$('#tabs .tab').length;stat.tabs=b.tabs.length;
      stat.suspended=b.tabs.filter(t=>t.suspended).length;
      check(stat.active && stat.tabs===1200,'1200 ordered entries');
      check(stat.reads===1 && stat.suspended===1199,'read one file');
      check(stat.buttons<40 && $('#tabs .tab.active').dataset.path===b.current.path,'virtual strip');
      const clicks=[2,501,50,3,1195,1,17,114,463,200,1199];
      for(const n of clicks) {
        await time('tabs.pick',async()=>{await b.openFile(b.tabs[n].path);await paint();});
        check(b.current.path===b.tabs[n].path,'load '+n);
      }
      const last=$('#tabs .tab.active').getBoundingClientRect(),container=$('#tabs').getBoundingClientRect();
      check(last.left>=container.left-1 && last.right<=container.right+1,'active tab in viewport');
      check(!key('p'),'quick shortcut');await paint();
      check(!!$('#project-quick[open]'),'quick open');
      const search=$('.pq-find input');
      check($$('.pq-row').length<25,'virtual results');
      if (cfg.scenario==='sessionhorde') await capture('switcher');
      search.value='ch-1019';search.dispatchEvent(new Event('input'));
      check($$('.pq-row').length===1,'filter last bank');
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      await wait(()=>b.current.path.endsWith('ch-1019.md'),'keyboard pick');
      await paint();await checkpoint('many-tabs');
      await b.openFile(b.tabs.at(-1).path);await paint();
      await s.flush();
      return;
    }
    if (cfg.scenario==='sessionopen') {
      stat.restored=elapsed();stat.reads=out.reads;
      check(b.current.path===file('Excerpt.md')&&b.tabs.length===4,'same active document after restart');
      check(stat.reads===1,'single startup read');
      check(b.tabs.filter(t=>t.suspended).length===3,'three cold tabs');
      check(!$('.pdf-viewer')&&!SF.pdfWorkers.stats().documents,'no inactive PDF');
      await paint();
      check(SF.appActions.getView()==='split'&&$('#source').selectionStart===1500,'source mode and caret');
      check(!SF.dock.isPanelOpen('refs'),'project layout');
      await open('Routing.pdf');
      await wait(()=>b.viewer?.getPage()===107,'PDF position restored');
      check(b.viewer.getScale()>0,'valid scale');
      await open('capture.sv');await paint();
      check($('#code-source').selectionStart===52,'code caret');
      await checkpoint('return-to-file');
      return;
    }
    await open('Routing.pdf');
    await wait(()=>b.viewer?.getDocument(),'document');
    b.viewer.goToPage(107);
    await wait(()=>b.viewer.getPage()===107,'jump');
    await sleep(250);
    await open('capture.sv');await paint();
    $('#code-source').setSelectionRange(52,56);
    await open('Excerpt.md');
    await b.setView('split');await paint();
    $('#source').setSelectionRange(1500,1508);
    SF.dock.closePanel('refs');await sleep(230);await paint();
    await s.flush();
    const snapshot=await store.read(cfg.root);
    check(snapshot.active==='Excerpt.md' && snapshot.tabs.length===4,'manifest');
    check(snapshot.tabs[1].pdfState.page===106,'page stored');
    check(snapshot.tabs[2].codeSelection[1]===56,'range stored');
    check(snapshot.tabs[3].sourceSelection[0]===1500,'caret stored');
    check(snapshot.layout.hidden.includes('refs'),'hidden panel recorded');
    if (cfg.scenario==='sessionfill') return;
    await b.closeTab(file('capture.sv'));
    check(s.current().closed[0]?.file==='capture.sv','closed item');
    check(!key('T',true),'reopen shortcut');
    await wait(()=>b.current.path.endsWith('capture.sv'),'reopen',4000);
    await paint();
    check($('#code-source').selectionStart===52,'closed state restored');
    key('Tab');
    await wait(()=>b.current.path===file('Atlas.md'),'cycle');
    key('Tab',true);await wait(()=>b.current.path===file('capture.sv'),'reverse cycle');
    await open('Excerpt.md');
    await actions.openRemoteDoc({sessionId:'fixture',remotePath:'/home/lab/private.sv',mode:'agent',label:'console',content:'SECRET_FIXTURE'});
    await s.flush();
    const publicData=JSON.stringify(await store.read(cfg.root));
    check(!publicData.includes('private.sv') && !publicData.includes('SECRET_FIXTURE') && !publicData.includes('remote://'),'exclude SSH');
    await actions.closeRemoteSession('fixture');
    await open('Excerpt.md');
    await actions.switchWorkspace(peer);
    check(actions.getWorkspaceRoot()===peer && !b.tabs.length,'fresh project');
    SF.dock.openPanel('refs');await paint();
    await b.openFile(peer+'\\Atlas.md');await paint();
    check(b.current.md.includes('Second workspace.'),'peer data');
    await actions.switchWorkspace(cfg.root);await paint();
    check(b.tabs.length===4 && b.current.path===file('Excerpt.md'),'project tabs');
    check(!SF.dock.isPanelOpen('refs'),'restored layout');
    check(!SF.pdfWorkers.stats().documents,'no inactive PDF reopen');
    await s.flush();await s.flush();
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open('digwriter-project-views',1);
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('sessions','readwrite');
      tx.objectStore('sessions').put({version:1,root:cfg.root,tabs:[{file:'../outside.md'}]},store.key(cfg.root));
      tx.oncomplete=resolve;tx.onerror=reject;
    });
    db.close();
    const backup=await store.read(cfg.root);
    check(backup?.recovered && backup.tabs.length===4,'damaged primary recovered from previous');
    await b.closeAllTabs();await s.flush();
    check((await store.read(cfg.root)).tabs.length===0,'intentional empty session');
    await s.setEnabled(false);
    check(!(await store.read(cfg.root)) && !(await store.read(peer)) && !(await store.list()).length,'forget all');
    await open('Atlas.md');await s.flush();
    check(!localStorage.getItem('sf-desk-workspace')&&!localStorage.getItem('sf-desk-last')&&!(await store.read(cfg.root)),'history disabled');
    await s.setEnabled(true);
    await s.flush();
    check((await store.list()).length===1,'re-enable');
  }
  async function treesize() {
    const tree=$('#file-tree'),path=cfg.root+'\\Cells';
    const folder=()=>Array.from(tree.querySelectorAll('.tree-row.dir')).find(el=>el.dataset.path===path);
    const first=()=>tree.querySelector('[data-path$="unit_00000.sv"]');
    const call=SF.api.listDir;
    let nativeDone=0,seen=0,requested=false;
    SF.api.listDir=async name=>{
      // The legacy indexer can concurrently scan Cells during the first
      // paint. Attribute only the directory request initiated by the click.
      const primary=name===path&&!requested;
      if(primary)requested=true;
      const start=now(),items=await call(name);
      if(primary){nativeDone=now();seen=items.length;record('tree.read',nativeDone-start);}
      return items;
    };
    let scroll=tree;
    while(scroll.parentElement && !/auto|scroll/.test(getComputedStyle(scroll).overflowY))scroll=scroll.parentElement;
    await time('tree.expand',async()=>{
      folder().click();
      await wait(()=>nativeDone && first(),'first row',60000);
      await paint();
      record('tree.render',now()-nativeDone);
    });
    const info=out.tree={seen,first:!!first(),rows:tree.querySelectorAll('.tree-row').length,
      extent:scroll.scrollHeight,viewport:scroll.clientHeight};
    if (seen!==10000 || scroll.scrollHeight<150000) throw Error('Missing tree rows');
    await checkpoint('tree-expanded');
    await frames('tree.scroll',async()=>{
      for(let i=0;i<=90;i++) {
        scroll.scrollTop=(scroll.scrollHeight-scroll.clientHeight)*i/90;
        await next();
      }
      await paint();
    });
    const last=tree.querySelector('[data-path$="unit_09999.sv"]');
    info.last=!!last;
    if(!last) throw Error('Last row is not reachable');
    for (const id of ['09999','00019','04500','00001','05000','09999','00019','04500','00001','05000']) {
      await time('tree.jump',async()=>{
        await open('Cells\\unit_'+id+'.sv');await paint();
        const active=tree.querySelector('.tree-row.active');
        if(!active?.dataset.path.endsWith('unit_'+id+'.sv')) throw Error('Wrong active file');
        const rect=active.getBoundingClientRect(),view=scroll.getBoundingClientRect();
        if(rect.top<view.top-1||rect.bottom>view.bottom+1) throw Error('Active file offscreen');
      });
    }
    scroll.scrollTop=0;await paint();
    await time('tree.collapse',async()=>{folder().click();await paint();});
    info.collapsed=scroll.scrollHeight<5000;
    if(!info.collapsed) throw Error('Directory did not collapse');
    await checkpoint('tree-collapsed');
    SF.api.listDir=call;
    if (tree.getAttribute('role')!=='tree') return;
    const check=(ok,label)=>{if(!ok)throw Error(label);(out.passed||=[]).push(label);};
    const focused=()=>document.getElementById(tree.getAttribute('aria-activedescendant'));
    const key=key=>tree.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    const fits=row=>{
      const rect=row?.getBoundingClientRect(),view=scroll.getBoundingClientRect();
      return rect && rect.top>=view.top-1 && rect.bottom<=view.bottom+1;
    };
    tree.focus({preventScroll:true});
    check(focused()===folder(),'cursor stayed on folder');
    key('ArrowRight');await paint();
    check(!!first() && folder().getAttribute('aria-expanded')==='true','keyboard reopen');
    key('ArrowRight');
    check(focused()===first(),'arrow to first child');
    key('End');await paint();
    check(fits(focused()),'end visible');
    key('Home');await paint();
    check(focused()===folder(),'home visible');
    key('PageDown');await paint();
    check(fits(focused()) && focused()!==folder(),'page within viewport');
    key('ArrowLeft');await paint();
    check(focused()===folder(),'back to parent');
    key('ArrowRight');key('Enter');
    await wait(()=>SF.bench.current.path.endsWith('unit_00000.sv'),'enter file');
    await paint();
    check(tree.querySelector('.active')===first(),'keyboard file current');
    scroll.scrollTop=140000;await paint();
    const y=scroll.scrollTop;
    const activeItem=()=>Array.from(tree.querySelectorAll('.tree-row')).find(fits);
    const old=activeItem().dataset.path;
    const refreshing=SF.appActions.refreshWorkspace();
    await paint();
    check(scroll.scrollTop===y && activeItem()?.dataset.path===old,'no flash to root during reload');
    await refreshing;await paint();
    check(scroll.scrollTop===y && activeItem()?.dataset.path===old,'same viewport after refresh');
    tree.style.removeProperty('font-size');
    const doc=document.documentElement.style, size=doc.getPropertyValue('--panel-font-size');
    doc.setProperty('--panel-font-size','22px');
    await paint();await paint();
    check(activeItem()?.getBoundingClientRect().height>=36,'large panel font');
    check(activeItem()?.dataset.path===old,'first row stable on resize');
    doc.setProperty('--panel-font-size',size);await paint();await paint();
    check(Math.abs(scroll.scrollTop-y)<=2,'size round trip');
    await open('Cells\\unit_09999.sv');await paint();
    check(fits(tree.querySelector('.active')),'last file remains visible');
    check(tree.querySelectorAll('.tree-row').length<100,'bounded row count');
    await capture('tree');
  }
  async function sessionRace() {
    const b=SF.bench,s=SF.sessions,api=SF.api,store=SF.sessionStore;
    const file=x=>cfg.root+'\\'+x;
    const check=(ok,label)=>{if(!ok)throw Error(label);(out.passed||=[]).push(label);};
    await s.settled();
    await b.closeAllTabs();
    await store.save({root:cfg.root,active:'Atlas.md',tabs:
      ['Atlas.md','capture.sv','Excerpt.md','Offline.sv','Design.md'].map(file=>({file}))});
    await s.restore(cfg.root);
    await paint();
    const base=b.current,slow=file('capture.sv'),missing=file('Offline.sv');
    check(base.path===file('Atlas.md')&&b.tabs.length===5,'recovered all descriptors');
    const read=api.readDoc,write=api.writeDoc;
    let unblock;
    try {
      api.readDoc=async path=>{if(path===slow)await new Promise(resolve=>unblock=resolve);return read(path);};
      const pending=b.openFile(slow);
      await wait(()=>unblock,'slow resume');
      await open('Excerpt.md');
      unblock();await pending;
      check(b.current.path===file('Excerpt.md') && b.findTab(slow).suspended,'late resume cannot override newer selection');
      await open('Atlas.md');
      unblock=null;
      const pending2=b.openFile(slow);
      await wait(()=>unblock,'slow resume 2');
      await open('Atlas.md');
      unblock();await pending2;
      check(b.current.path===file('Atlas.md') && b.findTab(slow).suspended,'click active cancels pending resume');
      api.readDoc=read;
      await b.setView('split');await paint();
      const area=$('#source'),old=area.value;
      const text=old+'\n\nATLAS_SLOW_SAVE';
      let finish;
      api.writeDoc=async(...args)=>{await new Promise(resolve=>finish=resolve);return write(...args);};
      area.value=text;
      area.dispatchEvent(new InputEvent('input',{bubbles:true}));
      const leaving=b.openFile(slow);
      await wait(()=>finish,'save suspended');
      await open('Atlas.md');
      finish();
      await leaving;
      check(b.current.path===file('Atlas.md') && area.value===text,'new selection wins during save');
      check(await read(b.current.path)===text,'pending edit saved before navigation');
      api.writeDoc=write;
      await b.openFile(missing);
      check(b.current.path===file('Atlas.md') && b.findTab(missing).suspended,'missing placeholder retryable');
      check(await api.readOptionalText(missing)===null,'missing file never created');
      await api.createTextFile(missing,'module restored; endmodule\n');
      await open('Offline.sv');
      check(b.current.md.includes('module restored'),'retry reads new content');
      // Force one throwaway cache entry over budget without displaying it or
      // conflating this eviction check with a large-file rendering benchmark.
      const synthetic=b.findTab(file('Design.md'));
      synthetic.suspended=false;
      synthetic.md=synthetic.savedMd='A'.repeat(25*1024*1024);
      await open('capture.sv');
      check(synthetic.suspended&&!synthetic.md,'evicted oversized inactive read-only cache');
      check(!b.findTab(file('Atlas.md')).suspended,'retained edited tab');
      await open('Atlas.md');await paint();
      check(area.value===text,'source after resume');
      await s.clear();
      await s.flush();
      check(!await store.read(cfg.root),'clear survives an exit flush');
      await open('capture.sv');await s.flush();
      check((await store.read(cfg.root)).recent.length===1,'explicit navigation restarts history');
      const db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('digwriter-project-views');
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      const update=version=>new Promise((resolve,reject)=>{
        const tx=db.transaction('sessions','readwrite');
        tx.objectStore('sessions').put({version,root:cfg.root},store.key(cfg.root));
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
      });
      await s.flush();
      await update(1);
      check((await store.read(cfg.root)).recovered,'fallback to prior complete record');
      await update(2);
      check(await store.read(cfg.root).then(()=>false,()=>true),'future format blocks fallback');
      check(await store.save({root:cfg.root,tabs:[]}).then(()=>false,()=>true),'no downgrade on concurrent save');
      db.close();
      await s.clear();
    } finally {api.readDoc=read;api.writeDoc=write;}
  }
  async function directoryProfile() {
    const path=cfg.root+'\\Cells',decoder=new TextDecoder();
    const read=async mode=>{
      const t0=now();
      let entries;
      if(mode==='app') entries=await SF.api.listDir(path);
      else {
        const value=await invoke('bench_directory',{mode});
        const data=mode==='json'?value:JSON.parse(decoder.decode(value));
        if(mode==='timing') {
          const [native,encoding,count,size]=data;
          record('dir.native',native);record('dir.encoding',encoding);
          out.directory={...out.directory,count,size};return;
        }
        if(mode==='raw') entries=data;
        else {
          const [root,rows]=data;
          entries=rows.map(([name,ext,is_dir,mtime])=>({name,ext,is_dir,mtime,path:root+'\\'+name}));
          if(mode==='packed') out.directory.packed=value.byteLength;
        }
      }
      record('dir.'+mode,now()-t0);
      if(entries.length!==10000||entries.some((e,i)=>e.path!==path+'\\unit_'+String(i).padStart(5,'0')+'.sv'||
        e.ext!=='sv'||e.is_dir||!(e.mtime>0))) throw Error('Mismatched listing: '+mode);
      if(!out.directory)out.directory={};
    };
    await read('timing');
    const order=['app','raw','packed','json','timing'];
    for(let i=0;i<10;i++){
      for(const key of order){await read(key);await next();}
      order.push(order.shift());
    }
  }
  async function codeBench() {
    const b=SF.bench,api=SF.api,area=$('#code-source');
    const check=(ok,label)=>{if(!ok)throw Error(label);(out.passed||=[]).push(label);};
    if(cfg.scenario==='codeprofile') {
      // The diagnostic run is isolated from all reported A/B timings.
      const hl=SF.highlightCode;
      SF.highlightCode=function(...args){
        const t=now();
        try{return hl.apply(this,args);}
        finally{if(args[0].length>1e6)record('profile.highlight',now()-t);}
      };
      const desc=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
      Object.defineProperty(Element.prototype,'innerHTML',{...desc,set(value) {
        if (this.nodeName!=='CODE'||this.parentElement?.id!=='code-highlight') return desc.set.call(this,value);
        const t=now();
        desc.set.call(this,value);
        if(value.length>1e6)record('profile.html',now()-t);
      }});
      let start=0;
      area.addEventListener('input',()=>start=now(),true);
      area.addEventListener('input',()=>record('profile.input',now()-start));
      if(SF.perfHud)SF.perfHud.reset();
    }
    const count=cfg.scenario==='codegiant'?120000:cfg.scenario==='codemini'?2600:24000;
    const name=cfg.scenario==='codecpp'?'capture_bank.cpp':'capture_bank.sv',target=cfg.root+'\\'+name;
    const code=[
      '// Input bank, dry run',
      'module capture_bank(input logic [15:0] adc_data,',
      '                    output wire [15:0] data [0:'+(count-1)+']);',
      ...Array.from({length:count},(_,i)=>'  assign data['+i+'] = adc_data ^ 16\'h'+(i%65536).toString(16).padStart(4,'0')+';  // sample lane '+i),
      'endmodule',''
    ].join('\n');
    await api.writeTextFile(target,code);
    const data=out.code={rows:count+5,units:code.length};
    await paint();
    await time('code.open',async()=>{await open(name);await paint();});
    check(area.value===code,'entire file loaded');
    data.dom=$$('#code-pane *').length;
    data.lines=$$('#code-source .cm-line').length;
    await checkpoint('code-open');
    // Compare a cold HDL engine with an already-loaded one, and a non-HDL file.
    const origin=now();
    let tracing=cfg.scenario==='codeipc'||cfg.scenario==='codecpp'||cfg.scenario==='codewarm';
    if(tracing) {
      const spans=data.delayed=[];
      (async()=>{
        while(tracing){
          const t=now();
          await measure('metrics');
          record('bridge.turn',now()-t);
          if(now()-t>35) spans.push({at:Math.round(t-origin),to:Math.round(now()-origin)});
          await sleep(25);
        }
      })().catch(markError);
    }
    if (cfg.scenario==='codewarm') await sleep(2100);
    await frames('code.scroll',async()=>{
      for(let i=1;i<=56;i++){
        area.scrollTop=(area.scrollHeight-area.clientHeight)*i/56;
        await next();
      }
      await paint();
    });
    check(area.scrollTop>20000,'reached bottom');
    const offset=area.value.lastIndexOf('sample lane');
    area.focus();
    area.setSelectionRange(offset,offset);
    await paint();
    let before=code;
    let selection=offset;
    await frames('code.type',async()=>{
      for(let i=0;i<12;i++) {
        // WebView2 can acknowledge a CDP insert much later than the input
        // event. Keep the end-to-end number and independently sample paint.
        const start=now();
        let rendered,delivered;
        function arrived() { delivered=now();record('code.arrival',delivered-start); }
        area.addEventListener('beforeinput',arrived,{once:true,capture:true});
        const changed=new Promise(resolve=>area.addEventListener('input',()=>{
          if (delivered) record('code.apply',now()-delivered);
          resolve(now());
          rendered=paint().then(()=>{
            record('code.inputPaint',now()-start);
            if (delivered) record('code.visible',now()-delivered);
          });
        },{once:true}));
        await measure('insert');
        record('code.command',now()-start);
        const committed=await Promise.race([changed,sleep(8000).then(()=>0)]);
        if(!committed)throw Error('No editor input');
        record('code.native',committed-start);
        await paint();
        record('code.painted',now()-start);
        await rendered;
        area.removeEventListener('beforeinput',arrived,true);
        before=before.slice(0,selection)+'Y'+before.slice(selection);
        selection++;
        if (area.value!==before||b.current.md!==before) throw Error('input lost at '+i);
        await sleep(100);
      }
    });
    tracing=false;
    check(area.selectionStart===selection,'editing at last row');
    await checkpoint('code-typed');
    const pick=code.lastIndexOf('adc_data');
    await time('code.occurrence',async()=>{area.setSelectionRange(pick,pick+8);area.dispatchEvent(new Event('select'));await paint();});
    const marks=$$('#code-pane .code-word-match').length;
    data.marks=marks;
    check(marks>0,'occurrences visible');
    await b.saveNow(false);
    check(await api.readDoc(target)===before,'save round trip');
    for(let i=0;i<4;i++) {
      await open('capture.sv');await paint();
      await time('code.return',async()=>{await open(name);await paint();});
      check(area.value===before,'text after switch '+i);
    }
    if(cfg.scenario==='codeprofile') out.profiler=SF.perfHud?.tasks?.();
    await checkpoint('code-return');
    await b.closeAllTabs();await sleep(350);
    await measure('collect');await checkpoint('code-end');
  }
  async function presetFlow() {
    const b=SF.bench,dock=SF.dock,active=b.current.path,doc=$('#doc'),html=doc.textContent;
    const flow=out.presets=[];
    const shortcut=(key,extra={})=>document.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey:true,cancelable:true,bubbles:true,...extra}));
    shortcut('=');
    const scale=()=>document.documentElement.style.getPropertyValue('--editor-scale');
    const zoom=scale();
    if(!zoom)throw Error('zoom was not set');
    function check(label) {
      const state=dock.getLayoutSnapshot();
      const r=doc.getBoundingClientRect();
      const visible=r.width>0&&r.height>0&&r.top<innerHeight&&r.left<innerWidth;
      const saved=doc===$('#doc')&&doc.textContent===html&&b.current.path===active;
      flow.push({label,preset:state?.preset||'unknown',panels:state?.panelCount,hidden:state?.hidden,
        active:state?.groups.map(g=>g.active),visible,saved,w:Math.round(r.width),h:Math.round(r.height)});
      if(!visible||!saved||zoom!==scale()) throw Error('lost editor state visiting '+label);
    }
    const assert=(ok,msg)=>{if(!ok)throw Error(msg);(out.passed||=[]).push(msg);};
    const menu=(id,group='视图')=>{
      $$('#menubar .mb-btn').find(el=>el.textContent.includes(group)).click();
      const el=$('.mb-pop.open [data-item="'+id+'"]');
      if(!el||el.disabled) throw Error('missing '+id);
      el.click();
    };
    const root=$('#dock-root');
    assert(!$('#sidebar,#rightbar,#activitybar,#classic-actions,#sb-resize,#rb-resize,#dock-toggle,#sb-toggle'),'no legacy shell');
    assert(!SF.cmdPalette.list().some(item=>/toggle-dock|rightbar/.test(item.id)), 'no obsolete commands');
    assert(dock.closePanel('hdl'),'close one panel');
    shortcut('0',{altKey:true});
    await paint();
    assert(dock.isActive()&&root===$('#dock-root')&&!dock.isPanelOpen('hdl'),'retired shortcut keeps panel tree and saved state');
    check('shortcut-ignored');
    menu('reveal-hdl','布局');
    await paint();
    assert(dock.isPanelVisible('hdl')&&!dock.isPanelVisible('agent')&&dock.isPanelOpen('agent'),'hidden and inactive panel distinction');
    check('reveal');
    assert(SF.cmdPalette.run('布局.转到面板.reveal-hdl')&&dock.isPanelVisible('hdl'),'reveal never closes a tab');
    for(const [i,{id}] of dock.presetList().entries()) {
      await time('preset.'+id,async()=>{
        if(i%2) SF.cmdPalette.run('视图.预设.preset-'+id);
        else menu('preset-'+id);
        await paint();
      });
      check(id);
      const s=dock.getLayoutSnapshot();
      const {observedHeaders}=s.stats;
      flow.at(-1).observedHeaders=observedHeaders;
      assert(Number.isInteger(observedHeaders) && observedHeaders>=5 && observedHeaders<=s.groups.length,
        'live tab strip observers '+id+' '+observedHeaders+'/'+s.groups.length);
      if(s.preset!==id||s.panelCount!==17) throw Error('preset not applied '+id);
      if(id==='rtl'||id==='verif') await capture(id);
    }
    menu('preset-writing');
    await paint();
    check('return');
    const before=$('#agent-panel');
    SF.agent.close();
    SF.agent.open();
    await paint();
    assert(before===$('#agent-panel') && dock.isPanelVisible('agent'),'AI panel reopened with original node');
    check('AI');
    assert(dock.closePanel('editor')&&$('#dock-hold').contains(doc),'park closed editor');
    await b.openFile(active);
    await paint();
    assert(dock.isPanelVisible('editor')&&doc.closest('.dock-host-editor'),'file click reveals same editor');
    check('same-file');
    assert(dock.closePanel('editor'),'close editor again');
    await open('Excerpt.md'); await paint();
    assert(dock.isPanelVisible('editor')&&doc.closest('.dock-host-editor'),'new file reveals editor');
    await open('Atlas.md');await paint();
    check('other-file');
    const terminal=$('#terminal-panel');
    assert(!$('#terminal-empty').hidden,'terminal actions visible');
    $('#terminal-empty [data-launch=remote]').click();
    await paint();
    assert(dock.isPanelVisible('remote'),'transfer focus to SSH panel');
    menu('reveal-terminal','布局');
    await paint();
    $('#terminal-detach').click();
    await sleep(280);
    const floatRecord=()=>dock.getLayoutSnapshot().floats.find(f=>f.id==='terminal');
    const content=terminal.getBoundingClientRect();
    const frame=$('.dv-resize-container')?.getBoundingClientRect();
    out.floatProbe={float:floatRecord(),frame:frame?.toJSON(),content:content.toJSON(),ancestor:!!terminal.closest('.dv-resize-container')};
    await capture('terminal-floating');
    assert(floatRecord() && terminal===$('#terminal-panel') && !!terminal.closest('.dock-host-terminal') &&
      content.height>0 && frame?.width>0 && content.left>=frame.left-3 && content.top>=frame.top-3 &&
      content.bottom<=frame.bottom+3 && content.right<=frame.right+3,'terminal floats using dock host');
    SF.dock.revealPanel('terminal');
    assert(floatRecord(),'reveal preserves float');
    $('#terminal-detach').click();
    await sleep(280);
    assert(!floatRecord()&&terminal.closest('.dock-host-terminal')&&terminal===$('#terminal-panel'),'redock original terminal');
    check('terminal');
    await capture('panels');
    SF.calc.open();
    const field=$('#fpga-expr');
    assert(dock.isPanelVisible('calc') && field.closest('.dock-host-calc'),'open calculator in panel');
    field.value='0x39 + 0xA';
    field.dispatchEvent(new Event('input',{bubbles:true}));
    SF.calc.close();
    assert(!dock.isPanelOpen('calc') && field.closest('#dock-hold'),'park calculator');
    SF.calc.open();await paint();
    assert(dock.isPanelVisible('calc')&&field===$('#fpga-expr')&&field.value==='0x39 + 0xA','retain calculator input');
    shortcut('0');
    if(scale()===zoom) throw Error('normal zoom reset did not work');
  }
  async function refCheck() {
    const md=SF.markdown;
    const src=['# References','', '![A](a.png)','', '^ 图 {#fig:status} State','',
      '| Name | Offset |','| --- | --- |','| CTRL | 0x00 |','','^ 表 {#tab:status} Address','',
      'See /ref{fig:status} /ref{tab:status} /ref{#tab:status} /ref{status}.',''].join('\n');
    await SF.bench.setView('split');
    const area=$('#source');
    area.value=src;
    area.dispatchEvent(new InputEvent('input',{bubbles:true}));
    await wait(()=>$$('#preview .sf-ref').length===4,'reference atoms');
    await paint();
    const expected=['#fig-image-1','#fig-table-1','#fig-table-1','#fig-image-1'];
    const refs=$$('#preview .sf-ref').map(el=>el.getAttribute('href'));
    const back=md.toMarkdown($('#preview').innerHTML);
    const again=md.healthReportGroups({source:src}).groups;
    const good=out.references={
      href:refs,correct:refs.every((id,i)=>id===expected[i]),
      caption:$('#preview figure[data-fig-kind=table] figcaption')?.textContent||'',
      preserved:back.includes('{#tab:status}')&&back.includes('/ref{tab:status}')&&back.includes('/ref{#tab:status}'),
      broken:again.find(g=>g.key==='refs').items.length,
      unused:again.find(g=>g.key==='unused').items.length
    };
    if(md.referenceAtom&&(!good.correct||!good.preserved||good.broken||good.unused)) throw Error('caption and reference mismatch');
    await SF.bench.saveNow(false);
    const bad=['# Pending','',...Array.from({length:6000},(_,i)=>'Unbound /ref{tab:missing_'+i+'}.')].join('\n');
    for (let i=0;i<7;i++) {
      await paint();
      const start=now();
      const report=md.healthReportGroups({source:bad});
      record('md.referenceHealth',now()-start);
      const missing=report.groups.find(g=>g.key==='refs').items;
      if(missing.length!==6000||missing[5999].line!==6001) throw Error('lost source locations');
    }
  }
  async function compactUi() {
    const dock=SF.dock, snapshots=out.sizes=[];
    const check=(ok,msg)=>{if(!ok)throw Error(msg);(out.passed||=[]).push(msg);};
    const layout=async(id,mode)=>{
      const value={id,mode,viewport:[innerWidth,innerHeight],panels:{}};
      snapshots.push(value);
      const valid=(r)=>r && r.width>0 && r.height>0 && r.left>=-2 && r.top>=-2 && r.right<=innerWidth+2 && r.bottom<=innerHeight+2;
      const problems=[];
      for(const item of dock.panelList()) {
        const name=item.id;
        if(mode==='all') {
          check(dock.revealPanel(name),'open '+name);
          await paint();
          await sleep(60);
        } else if(!dock.isPanelVisible(name)) continue;
        const el=$('.dock-host-'+name);
        const r=el?.getBoundingClientRect();
        value.panels[name]=r&&[r.left,r.top,r.width,r.height].map(n=>Math.round(n));
        if(!dock.isPanelVisible(name)||!valid(r)) problems.push(name);
      }
      await capture('small-'+id+'-'+mode);
      if(dock.isPanelVisible('agent')) {
        const a=$('#agent-panel').getBoundingClientRect();
        value.assistant={};
        for (const sel of ['#agent-settings-open','#agent-log','#agent-input','#ai-add','#ai-inspect','#ai-history','#agent-reasoning','#agent-send']) {
          const r=$(sel)?.getBoundingClientRect();
          value.assistant[sel]=r && [r.left-a.left,r.top-a.top,r.width,r.height].map(n=>Math.round(n));
          if(!valid(r)||r.right>a.right+1||r.bottom>a.bottom+1||r.left<a.left-1||r.top<a.top-1||
             (sel==='#agent-log' && r.height<52))problems.push(sel);
        }
        const segs=$$('.agent-stat-seg').filter(s=>s.clientWidth>0);
        if(segs.some((s,i)=>i && segs[i-1].getBoundingClientRect().right>s.getBoundingClientRect().left+0.5||
          s.scrollWidth>s.clientWidth+1))problems.push('agent statistics');
      }
      value.strip=[];
      for(const item of $$('.dv-tabs-and-actions-container .dv-tab.dv-active-tab')) {
        const r=item.getBoundingClientRect(),clip=item.closest('.dv-scrollable'),row=item.closest('.dv-tabs-container');
        if(!r.width||!clip)continue;
        const view=clip.getBoundingClientRect();
        if(r.left<view.left-2 || r.right>view.right+2) {
          problems.push(item.textContent.trim());
          value.strip.push([item.textContent.trim(),r.x,r.width,view.x,view.width,clip.scrollLeft,clip.scrollWidth,
            row && row.clientWidth,row && row.scrollWidth]);
        }
      }
      if(problems.length)value.problems=problems;
    };
    const active=SF.bench.current.path;
    const editor=$('#doc');
    await measure('compact');
    await wait(()=>innerWidth<=1000,'compact window',6000);
    await sleep(480);
    const s=dock.getLayoutSnapshot();
    await layout(s.preset,'all');
    for(const {id} of dock.presetList()){
      dock.applyPreset(id);
      await paint(); await sleep(300);
      check(dock.getLayoutSnapshot().panelCount===17,'complete compact '+id);
      await layout(id,'visible');
    }
    dock.applyPreset('writing');
    await sleep(350);
    dock.toggleGroupMax('editor');
    await sleep(300);
    check(dock.isPanelVisible('editor')&& !dock.isPanelVisible('kb')&& !dock.isPanelVisible('files'),'maximize hides others');
    dock.revealPanel('files');
    await sleep(360);
    check(dock.isPanelVisible('files')&&dock.isPanelVisible('editor'),'reveal leaves maximized mode');
    await measure('usual');
    await wait(()=>innerWidth>1300,'regular window',5000);
    await sleep(370);
    await layout('restored','visible');
    check(active===SF.bench.current.path && editor===$('#doc'),'survived resize');
    check(!snapshots.some(x=>x.problems),'panels within client area');
  }
  async function rootSteps() {
    const b=SF.bench, roots=[cfg.root,cfg.root.replace(/\\AtlasProject$/,'\\TestPeer')];
    if(roots[0]===roots[1]) throw Error('Missing test peer');
    const names=['Atlas.md','capture_gate.sv','capture.sv','Channels\\bank-023\\ch-1199.md',
      'Registers.md','Excerpt.md','Atlas.pdf','Power.pdf','IO.pdf','Routing.pdf'];
    const select=async root=>{
      if(!await SF.appActions.switchWorkspace(root)) throw Error('Switch rejected');
    };
    for(const root of roots){
      if(root!==SF.appActions.getWorkspaceRoot()) await select(root);
      for(const name of [...names,names[0]]) await b.openFile(root+'\\'+name);
      if(b.tabs.length!==names.length) throw Error('Seeding: '+b.tabs.length);
      await SF.sessions.flush();await paint();
    }
    await sleep(650);
    const track=(obj,method,label)=>{
      const fn=obj?.[method];
      if (typeof fn!=='function') return;
      obj[method]=function(...args) {
        const start=now(), result=fn.apply(this,args);
        const done=()=>record('steps.'+label,now()-start);
        if(result?.then) result.then(done,done);
        else done();
        return result;
      };
    };
    for(const method of ['listDir','readDoc','setWorkspace','workspaceSnapshot','workspaceStamps','docSignature'])
      track(SF.api,method,method);
    for(const method of ['save','read']) track(SF.sessionStore,method,'idb-'+method);
    for(const method of ['restore','flush']) track(SF.sessions,method,method);
    for(const method of ['captureWorkspaceLayout','restoreWorkspaceLayout']) track(SF.dock,method,method);
    for(const method of ['load','flush']) track(b.kb,method,'graph-'+method);
    if (cfg.scenario==='rootdiag') {
      for(const key of ['scrollTop','scrollLeft','scrollHeight','clientHeight']){
        const d=Object.getOwnPropertyDescriptor(Element.prototype,key);
        Object.defineProperty(Element.prototype,key,{...d,get:function(){
          const start=now();
          const value=d.get.call(this),cost=now()-start;
          if(cost>.5)record('sync.'+key+'.'+(this.id||this.tagName),cost);
          return value;
        }});
      }
      const flush=SF.sessions.flush;
      SF.sessions.flush=function(...args) {
        const start=now(),v=flush.apply(this,args);
        record('sync.flush',now()-start);return v;
      };
    }
    out.rootSteps={rounds:30,tabs:names.length};
    for(let i=0;i<30;i++) {
      const root=roots[i%2];
      await frames('change',()=>time('change.painted',async()=>{
        await time('change.ready',()=>select(root));
        await paint();
      }));
      if(SF.appActions.getWorkspaceRoot()!==root || b.current.path!==root+'\\Atlas.md' ||
         b.current.md.includes('Second workspace.')!==(i%2===1) || !$('#doc h1') || $('#dock-root').inert ||
         b.tabs.length!==names.length || b.tabs.some(t=>!t.path.startsWith(root+'\\'))) throw Error('Restore mismatch #'+i);
      await sleep(120);
    }
  }
  async function panelFrames() {
    const dock=SF.dock, ids=['drawio-frame','circuit-lab-frame','ziro-frame'];
    const samples=out.frameContinuity=[];
    out.atomicMoves=typeof document.body.moveBefore==='function';
    const targets=ids.map(id=>$('#'+id));
    const same=targets.map(frame=>frame.contentWindow);
    const original=targets.map(frame=>frame.parentElement);
    const inspect=async (label,task)=>{
      const before=targets.map(frame=>frame.contentWindow);
      task();
      await paint(); await sleep(90);
      samples.push({label,stable:targets.map((frame,i)=>frame.contentWindow===before[i] && !!before[i]),
        same:targets.map((frame,i)=>frame.contentWindow===same[i] && frame===document.getElementById(ids[i]) &&
          frame.parentElement===original[i] && frame.isConnected && !!same[i])});
    };
    await inspect('switch',()=>{dock.revealPanel('git');dock.revealPanel('hdl');});
    await inspect('maximize',()=>dock.toggleGroupMax('editor'));
    await inspect('exit',()=>dock.toggleGroupMax('editor'));
    await inspect('floating',()=>dock.togglePanelFloat('editor'));
    await inspect('docked',()=>dock.togglePanelFloat('editor'));
    await inspect('preset',()=>dock.applyPreset('rtl'));
    await inspect('close editor',()=>dock.closePanel('editor'));
    await inspect('open editor',()=>dock.revealPanel('editor'));
    await inspect('close designer',()=>dock.closePanel('ziro'));
    await inspect('open designer',()=>dock.revealPanel('ziro'));
    await inspect('return',()=>dock.applyPreset('writing'));
    if(samples.some(s=>s.same.some(x=>!x))) throw Error('Embedded editor reloaded');
  }
  async function codeCommands() {
    const b=SF.bench,api=SF.api,area=$('#code-source');
    const check=(ok,label)=>{if(!ok)throw Error(label);(out.passed||=[]).push(label);};
    const enter=async(name,code)=>{
      await api.writeTextFile(cfg.root+'\\'+name,code);
      await open(name);await paint();
      if (area.value!==code) throw Error('Lost bytes '+name);
    };
    const key=(key,options={})=>!$('#code-source .cm-content').dispatchEvent(
      new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,...options}));
    const selection=()=>area.value.slice(area.selectionStart,area.selectionEnd);
    const input=(value,from,to=from)=>{
      area.setRangeText(value,from,to,'end');
      area.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const src='// 示例 — 直连\nmodule dac(input logic clk, output logic hit);\n\tassign hit = clk;\nendmodule\n';
    const first='dac.sv',other='filter.ts';
    await enter(first,src);
    check(area.editor?.lines===5 && area.querySelector('.cm-content'),'mounted project editor');
    check(!$('#code-highlight').offsetWidth&&!$('#code-lines').offsetWidth,'only one renderer');
    check($$('#code-source .cm-line span').length>2,'syntax applied');
    check(!!window.DigWriterCodeModes?.python,'offline languages available');
    area.focus();area.editor.goto(3,10);await paint();
    const at=src.indexOf('hit',src.indexOf('\t'))+1;
    check(area.selectionStart===at,'one-based line and column with tab');
    const coords=area.editor.coordsAtPos(at);
    check(coords && area.editor.posAtCoords(coords.left,coords.top+1)===at,'coordinate roundtrip');
    const a=src.indexOf('clk');
    area.setSelectionRange(a,a+3);await paint();
    check($$('#code-source .code-word-match').length===2,'same name in declaration and use');
    check(key('f',{ctrlKey:true}) && SF.find.targetInfo()?.id==='code-source','Ctrl+F targets code');
    SF.find.close();await paint();
    const find=SF.find.textareaTarget(area);
    check(find.search('clk',{}).count===2&&selection()==='clk','matches in virtual text');
    check(find.replaceAll('strobe').replaced===2,'replace all');
    const edited=src.replaceAll('clk','strobe');
    check(area.value===edited&&b.current.md===edited,'replace in buffer');
    await b.saveNow(false);
    const ts='export const enabled: boolean = false;\n';
    await enter(other,ts);
    check(!SF.slang.state().path,'no pending HDL source in TypeScript');
    check(!area.editor.undo() && area.value===ts,'history initially empty per file');
    await open(first);await paint();area.focus();
    check(area.value===edited,'replacement after reopen');
    SF.cmdPalette.open();await paint();
    check(SF.cmdPalette.run('编辑.undo') && area.value===src,'palette undo returns to original tab');
    check(SF.cmdPalette.run('编辑.redo') && area.value===edited,'palette redo');
    area.focus();
    check(key('z',{ctrlKey:true})&&area.value===src,'Ctrl+Z');
    check(key('y',{ctrlKey:true})&&area.value===edited,'Ctrl+Y');
    for (const id of ['undo','redo']) {
      const trigger=$$('.menubar .mb-btn').find(btn=>btn.textContent.startsWith('编辑'));
      trigger.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
      trigger.focus();trigger.click();
      const btn=$('.mb-pop.open [data-item="'+id+'"]');
      btn.focus();btn.click();
      check(area.value===(id==='undo'?src:edited),'edit menu '+id);
    }
    await b.saveNow(false);
    await SF.slang.runNow(b.current.path,area.value);await paint();
    const symbol=SF.slang.definition('strobe');
    check(symbol?.line===2,'Slang declaration index');
    area.setSelectionRange(edited.lastIndexOf('strobe')+2,edited.lastIndexOf('strobe')+2);
    check(key('F12')&&area.editor.lineOf(area.selectionStart)===1,'F12 navigation');
    const p=edited.indexOf('endmodule');
    input('alway',p);
    SF.slang.complete();await paint();
    const popup=()=>$('#slang-complete:not(.hidden)');
    check(popup()&&$('#slang-complete .slang-item'),'completion at caret');
    check(key('Tab') && area.value.includes('always') && !popup(),'accept without inserting a tab');
    area.editor.undo();
    check(area.value===edited.slice(0,p)+'alway'+edited.slice(p),'undo completion as one edit');
    area.editor.undo();
    check(area.value===edited,'undo prefix');
    area.focus();area.setSelectionRange(0,0);
    check(key('Tab')&&area.value==='  '+edited,'insert two spaces');
    area.editor.undo();
    input('/* always\nalw',p);
    await sleep(180);
    check(!popup(),'no suggestion in block comment');
    area.editor.undo();
    const body='/*\n'+(' // 0123456789abcdef\n').repeat(750)+'alwa';
    await enter('comments.sv',body);
    const typeAt=async(from,to=from)=>{
      area.focus();area.editor.reveal(from,to);await paint();
      await measure('insert');await sleep(170);
    };
    await typeAt(body.length);
    check(area.value.endsWith('alwaY')&&!popup(),'native edit in a long block comment');
    area.editor.undo();
    await typeAt(0,2);
    check(!area.value.startsWith('/*'),'edited opening delimiter');
    await typeAt(area.value.length);
    check(!!popup(),'invalidated cached comment across three checkpoints');
    key('Escape');
    const err='module failed(input logic clk);\nassign = ;\nendmodule\n';
    await enter('failed.sv',err);
    await SF.slang.runNow(b.current.path,err);await paint();
    check(SF.slang.diagnostics().some(d=>d.line===2)&&!!$('#code-source .code-issue.is-error'),'Slang diagnostic in gutter');
    input('/*',0);await paint();
    check(!$('#code-source .code-issue'),'outdated gutter cleared when text changes');
    await open(other);await paint();
    check(area.value===ts && !$('#code-source .code-issue') && !SF.slang.state().path,'no cross-tab diagnostics');
    const languages=['py','go','rs','vhd','sdc','cpp','c','java','cs','kt','m','ps1','bat','sh','php','rb','r','lua','sql','toml','json','ini','yaml','xml','css','scss','less','jsx','tsx','csv','tsv','f'];
    for(const ext of languages) {
      const content=ext==='php'?'<?php echo "sample"; ?>\n':'x = 123, "sample"\n';
      await enter('syntax.'+ext,content);
      if(!area.editor||area.value!==content) throw Error('language '+ext);
    }
    check(out.errors.length===0,'32 language modes loaded');
    await b.closeAllTabs();await measure('collect');
    await checkpoint('code-commands');
  }
  async function codeFind() {
    const b=SF.bench,api=SF.api,area=$('#code-source'),find=SF.find;
    const count=48000,info=out.sourceFind={count};
    const body=Array.from({length:count},(_,i)=>'const pin_'+i+' = adc_data['+i+']; // channel '+i+'\n').join('');
    const file='bank.ts';
    await api.writeTextFile(cfg.root+'\\'+file,body);
    await open(file);await paint();
    if(!area.editor || area.value!==body)throw Error('source read');
    const mark=()=>area.value.slice(area.selectionStart,area.selectionEnd);
    const type=(el,s)=>{el.value=s;el.dispatchEvent(new Event('input',{bubbles:true}));};
    find.open(find.textareaTarget(area),'');
    const q=$('.find-widget .find-input'),replace=$('.find-widget .find-replace');
    const done=async()=>{
      await wait(()=>!find.state().results.pending,'search completion');await paint();
    };
    const search=async needle=>{
      q.focus();const start=now();type(q,needle);
      record('localSearch.input',now()-start);await done();
      record('localSearch.painted',now()-start);
    };
    await frames('localSearch',async()=>{
      for (const needle of ['adc','adc_data','channel','pin_','adc_data']) await search(needle);
    });
    info.results=find.state().results.count;
    info.focus=document.activeElement===q;
    info.selected=mark();
    $('.find-step[data-step="-1"]').click();await done();
    info.last=area.selectionStart===body.lastIndexOf('adc_data');
    $('.find-expand').click();
    type(replace,'dac_out');
    let notices=[];
    const toast=SF.toast;SF.toast=s=>{notices.push(s);toast(s);};
    await time('localSearch.replace',async()=>{$('.find-replace-all').click();await done();});
    SF.toast=toast;
    info.reported=notices.find(message=>message.includes('已替换'))||'';
    info.replaced=area.value===body.replaceAll('adc_data','dac_out')&&area.value===b.current.md;
    info.undo=area.editor.undo()&&area.value===body;
    await search('(?<=adc_)data(?=\\[47999\\])');
    $('.find-toggle[data-opt="regex"]').click();await done();
    info.context=mark()==='data';
    type(replace,'monitor');
    $('.find-replace-one').click();await done();
    info.single=area.value===body.slice(0,body.lastIndexOf('data'))+'monitor'+body.slice(body.lastIndexOf('data')+4);
    if (area.value!==body) area.editor.undo();
    // Late responses and queued changes must never retarget another tab.
    type(q,'channel');type(q,'pin_0\\b');await done();
    info.current=mark()==='pin_0'&&find.state().results.count===1;
    if(cfg.scenario==='findcheck') {
      info.highlight=!!area.querySelector('.dw-search-match');
      area.focus();
      area.setSelectionRange(body.length,body.length);
      await measure('insert');
      await wait(()=>area.value.length>body.length,'continued input');
      const after=area.value.length;
      await sleep(210);await done();
      info.caret=area.selectionStart===after && area.selectionEnd===after && area.contains(document.activeElement);
      if(!area.editor.undo() || area.value!==body)throw Error('continued input altered history');
      type(q,'channel');await done();
      type(replace,'aborted');
      $('.find-replace-all').click();
    } else type(q,'pin_.*');
    find.close();
    await open('capture.sv');await sleep(250);
    info.canceled=!find.isOpen() && area.value===await api.readDoc(b.current.path) &&
      b.findTab(cfg.root+'\\'+file)?.md===body;
    if(cfg.scenario==='findcheck') {
      for(const key of ['focus','last','replaced','undo','context','single','current','highlight','caret','canceled']) {
        if (!info[key]) throw Error('Search: '+key);
      }
      if (info.results!==count || !info.reported.includes(String(count))) throw Error('match counts');
    }
    await b.closeAllTabs();await measure('collect');await checkpoint('search-end');
  }
  async function bundledIO(){
    const details=out.assets={};
    const request=cfg.scenario==='engineio' ?
      (await import(new URL('js/engine-assets.js',document.baseURI).href)).engineFetch : window.fetch.bind(window);
    for(const [kind,file] of [['entry','bundle.js'],['stdlib','yosys-resources.0.tar'],['engine','yosys.core.wasm']]){
      await paint();
      const start=now();
      const row=details[kind]={};
      let buffer;
      const delta=()=>Math.round(now()-start);
      let busy=true;
      await frames(kind,async()=>{
        const query=async(name,fn)=>{
          const spans=row[name]=[];
          do{
            const at=delta(),began=now();
            await fn();
            record(kind+'.'+name,now()-began);
            if(now()-began>25)spans.push([at,delta()]);
            await sleep(10);
          }while(busy);
        };
        const traces=[query('chrome',()=>measure('metrics')),query('native',()=>SF.api.docSignature(SF.bench.current.path))];
        try {
          await sleep(60);
          row.request=delta();
          const url=new URL('vendor/hdl/yosys/'+file,document.baseURI);
          const res=await request(url,{cache:'no-store'});
          row.headers=delta();
          buffer=await res.arrayBuffer();
          row.bytes=buffer.byteLength;
          row.finish=delta();
          if(!res.ok || row.bytes<100000) throw Error('asset '+res.status+' '+row.bytes);
          await sleep(100);
        } finally { busy=false; await Promise.all(traces); }
      });
      row.sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)))
        .map(n=>n.toString(16).padStart(2,'0')).join('');
    }
  }
  async function pdfRuntime(){
    const ready=()=>$('.viewer-pdf-layer:not(.hidden) .pdfv-canvas')?.width>20;
    const initial=SF.bench.current.path;
    const spans=out.assets={};
    const worker=SF.pdfWorkers.open;
    const start=now(), ops=out.pdfRequests=[];
    let seq=0;
    const Real=window.Worker;
    window.Worker=class extends Real{
      constructor(url,opts) {
        super(url,opts);
        this.pid=++seq;
        this.pending=new Map();
        this.addEventListener('message',e=>{
          let row=this.pending.get(e.data.id);
          if(row)row.push(Math.round(now()-start));
        });
      }
      postMessage(data,...rest) {
        if(data?.op && ops.length<200){
          const row=[this.pid,data.op,data.data?.index??data.data?.first??null,Math.round(now()-start)];
          ops.push(row);this.pending.set(data.id,row);
        }
        return super.postMessage(data,...rest);
      }
    };
    SF.pdfWorkers.open=function(...args){
      const task=worker(...args);
      task.promise.then(doc=>(out.sheetSources=out.sheetSources||[]).push([doc.worker,doc.cacheTag,doc.byteLength]),
        e=>(out.sheetSources=out.sheetSources||[]).push(String(e)));
      return task;
    };
    for (const file of ['Routing.pdf','IO.pdf','Power.pdf']) {
      const start=now();
      let running=true;
      const samples=spans[file]=[];
      const signature=(async()=>{
        while(running) {
          const time=now();
          await SF.api.docSignature(initial);
          const ms=now()-time;
          record('sheet.bridge',ms);
          if (ms>20) samples.push({t:Math.round(time-start),ms:Math.round(ms)});
          await sleep(9);
        }
      })();
      try {
        await frames('sheet',async()=>{
          await time('sheet.first',async()=>{
            await open(file);ops.push([file,Math.round(now()-start)]);await wait(ready,file);await paint();ops.push([file,Math.round(now()-start)]);
          });
          await sleep(180);
        });
      } finally {running=false;await signature;}
    }
    await SF.bench.closeAllTabs();await sleep(220);
  }
  async function pdfWide() {
    const b=SF.bench,file='Backplane.pdf';
    const paired=cfg.scenario==='pdfwidepair';
    const invoke=SF.api.invoke;
    const check=(ok,name)=>{if(!ok) throw Error(name);(out.passed ||= []).push(name);};
    // 182ff42 exposes a page counter and an input but no stable viewer
    // accessor. Use the visible controls on both sides of a paired run.
    const layer=()=>paired?$('.viewer-pdf-layer:not(.hidden)'):b.viewer?.el;
    const pageField=()=>layer().querySelector('.pdfv-page-input');
    const ready=page=>layer()?.querySelector('[data-page="'+page+'"] .pdfv-canvas')?.width>20;
    const initial=b.current.path;
    let active=true,phase='wide';
    const ping=(async()=>{
      while(active){
        const t=now();
        await SF.api.docSignature(initial);
        record(phase+'.bridge',now()-t);
        await sleep(10);
      }
    })();
    try {
      await frames('wide',async()=>{
        await time('wide.first',async()=>{
          await open(file);
          await wait(()=>ready(1),'backplane first',90000);
          await paint();
        });
        if(paired)check(layer().querySelector('.pdfv-total')?.textContent.trim()==='/ 1056','1056 pages in page counter');
        else check(b.viewer.stats().worker && b.viewer.getDocument().numPages===1056,'1056 mixed pages in worker');
        await checkpoint('wide-first');
        phase='wide.jump';
        for(const page of [1056,3,984,510,930,17,501,1056]){
          await time('wide.jump',async()=>{
            if(paired) {
              const input=pageField();
              input.focus();
              input.value=String(page);
              input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
            } else b.viewer.goToPage(page);
            await wait(()=>ready(page),'sheet '+page,15000);
            await paint();
          });
          await sleep(90);
          check(paired ? Number(pageField().value)===page :
            b.viewer.getPage()===page && b.viewer.stats().mounted<=6,'target '+page);
        }
        await checkpoint('wide-jumps');
        phase='wide.close';
        await time('wide.close',async()=>{await b.closeTab(cfg.root+'\\'+file);await paint();});
        if(paired)check(b.current.path===initial,'back to original tab');
        else check(!SF.pdfWorkers.stats().workers,'last lane released');
      });
    } finally {
      SF.api.invoke=invoke;
      active=false;
      await ping;
    }
    await measure('collect');await checkpoint('wide-gc');
  }
  async function pdfInput() {
    const bridge=SF.inputBridge,bench=SF.bench,api=SF.api;
    const check=(ok,name)=>{if(!ok) throw Error(name);(out.passed ||= []).push(name);};
    const file=name=>cfg.root+'\\'+name+'.pdf';
    const ready=()=>bench.viewer?.el.querySelector('.pdfv-canvas')?.width>20;
    const chunk=offset=>bridge.read({pdf:file('Routing')},offset,null);
    const first=await chunk(0);
    check(first && first.offset===0 && first.total===15135013,'actual read-only mapping');
    const bytes=new Uint8Array(first.total);
    bytes.set(new Uint8Array(first.data));
    for(let pos=first.data.byteLength;pos<bytes.length;){
      const packet=await bridge.read({pdf:file('Routing')},pos,first.version);
      check(packet.offset===pos && packet.version===first.version,'matching part '+pos);
      bytes.set(new Uint8Array(packet.data),pos);
      pos+=packet.data.byteLength;
    }
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
      .map(n=>n.toString(16).padStart(2,'0')).join('');
    check(digest==='3140d48d594660f1f06525985659387fb63b8980f3dafdc245710313900f5093','document bytes identical');
    const denied=await chunk(first.data.byteLength).then(()=>false,()=>true);
    check(denied,'missing revision refused');
    for(const name of ['Routing','IO']){
      await open(name+'.pdf');
      await wait(ready,'initial '+name);
      check(bench.viewer.stats().worker,'worker '+name);
    }
    const invoke=api.invoke;
    let count=0,release,receiving;
    const caught=new Promise(r=>receiving=r);
    const gate=new Promise(r=>release=r);
    api.invoke=async(cmd,args)=>{
      const result=await invoke(cmd,args);
      if(cmd==='read_input' && args.source.pdf?.endsWith('Backplane.pdf')){
        count++;
        receiving();
        await gate;
      }
      return result;
    };
    try {
      await open('Backplane.pdf');
      await Promise.race([caught,sleep(6000).then(()=>{throw Error('no PDF reads');})]);
      await bench.closeTab(file('Backplane'));
      await sleep(80);
      release();
      await wait(()=>!SF.pdfWorkers.stats().queue,'canceled read');
      check(count===1,'shared worker canceled after first chunk');
      check(SF.pdfWorkers.stats().documents===2,'both earlier documents retained');
      await open('Routing.pdf');
      await wait(ready,'routing resumed');
      bench.viewer.goToPage(128);
      await wait(()=>bench.viewer.el.querySelector('[data-page="128"] .pdfv-canvas')?.width>20,'last page');
      await paint();
      const sheet=bench.viewer.el.querySelector('[data-page="128"]').getBoundingClientRect();
      const visible=bench.viewer.el.querySelector('.pdfv-scroll').getBoundingClientRect();
      check(sheet.bottom>visible.top && sheet.top<visible.bottom,'last sheet intersects the viewport');
      check(bench.viewer.getPage()===128 && bench.viewer.snapshot().page===127,
        'other document remains interactive');
      api.invoke=async(cmd,args)=>{
        if(cmd==='read_input' && args.source.pdf?.endsWith('Backplane.pdf') && args.offset)
          return invoke(cmd,{...args,version:'changed'});
        return invoke(cmd,args);
      };
      await open('Backplane.pdf');
      await wait(()=>bench.viewer?.el.querySelector('.pdfv-failed'),'stale error');
      check(bench.viewer.el.textContent.includes('修改') && !ready(),'stale snapshot rejected, no unversioned retry');
    } finally {
      release();api.invoke=invoke;
      await bench.closeAllTabs();
    }
    check(!SF.pdfWorkers.stats().workers,'all workers released');
  }
  async function hdlWaves() {
    const m=SF.hdl,info=out.waveTrace={},state=()=>m._state(),host=$('#hdl-wave');
    const ensure=(ok,label)=>{if(!ok)throw Error(label);(out.passed ||= []).push(label);};
    SF.dock.openPanel('hdl');await paint();
    m.reset();
    m.addSource('sample_bank.sv',[
      'module sample_bank(input adc_clk, input rst_n, input [63:0] frame,',
      'output [63:0] mirror, output reg [7:0] sample_count);',
      'assign mirror = frame;',
      'always @(posedge adc_clk) begin',
      "  if (!rst_n) sample_count <= 8'h00;",
      "  else sample_count <= sample_count + 8'h01;",
      'end',
      'endmodule'
    ].join('\n'));
    $('#hdl-top').value='sample_bank';
    await time('wave.synthesis',async()=>{
      ensure(await m.synthNow(true,false),'synthesis started');
      await wait(()=>['ok','error'].includes(state().status),'synthesis',30000);
      ensure(state().status==='ok','synthesis succeeded');
      await wait(()=>state().hasCircuit&&!state().rendering,'DigitalJS',18000);
    });
    const toggle=(id,flag)=>{
      const el=$(id);el.checked=flag;el.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const trace=name=>(m._waveCols()[name]||[]).map(v=>v?m.busText(v,'hex'):'?');
    const last=name=>trace(name).at(-1);
    m.show('wave');await paint();
    m.startSim();m.stopSim();m.clearWave();
    const frame=0x80000000000000a5n;
    info.manual=m._drive('frame',frame.toString(2));
    await frames('wave.samples',async()=>{
      for(let i=0;i<16;i++){
        const start=now();m.step(true);record('wave.step',now()-start);await next();
      }
    });
    info.ports=m._signalNames();
    info.rows=m.laneModel().length;
    info.rendered=$$('#hdl-wave .hdl-wave-label').length;
    info.bits=m._waveCols().frame?.[0]?.length;
    info.input=last('frame');info.output=last('mirror');
    info.clock=trace('adc_clk').join('');
    info.count=trace('sample_count').join(' ');
    info.signed=m.analogNorm([0,0,0,1],'signed');
    info.signedText=m.busText(Array.from({length:64},(_,i)=>i===63||i===0?1:0),'signed');
    const scroll=async target=>{
      host.scrollTop=target;
      await paint();
      const r=host.getBoundingClientRect();
      return $$('#hdl-wave .hdl-wave-label').filter(node=>{
        const b=node.getBoundingClientRect();return b.bottom>r.top&&b.top<r.bottom;
      }).map(el=>el.getAttribute('aria-label')||el.textContent);
    };
    info.view=[host.clientWidth,host.clientHeight,host.scrollHeight];
    info.bottom=await scroll(host.scrollHeight);
    const pos=host.scrollTop;
    m.step(true);await paint();
    info.stable=pos>0 && pos===host.scrollTop;
    info.export=m.waveMarkup()?.length;
    toggle('#hdl-set-inputs',false);
    info.samples=state().wave.samples;
    for(let n=0;n<8;n++)m.step(true);
    info.hidden=last('sample_count');
    info.hiddenClock=trace('adc_clk').slice(-8).join('');
    info.outputs=m.laneModel().length;
    toggle('#hdl-set-inputs',true);await paint();
    info.restored=state().wave.samples;
    if(cfg.scenario==='wavelab'){
      SF.dock.toggleGroupMax('hdl');await paint();await sleep(300);
      const item=name=>$('#wave-lab [data-lab="'+name+'"]');
      SF.scope.source.selectSignal('frame');await paint();
      item('signal').value='frame';item('signal').dispatchEvent(new Event('change'));
      item('values').value='0 0 1 1';item('a').value=0;item('b').value=15;item('edit').click();
      ensure(trace('frame')[1]==='0' || BigInt('0x'+trace('frame')[1])===0n,'edit sample');
      $('#wave-lab [data-mode=derive]').click();
      item('name').value='invertLSB';item('expr').value='~frame[0]';item('derive').click();
      await wait(()=>m._waveCols().invertLSB?.[0][0]===1,'derived bit',6000);await paint();
      item('undo').click();ensure(!m._waveCols().invertLSB,'undo');item('redo').click();
      ensure(m._waveCols().invertLSB?.[2][0]===0,'redo');
      $('#wave-lab [data-mode=fft]').click();
      item('rate').value='1024';item('fft').click();
      await wait(()=>!item('spectrum').hidden,'spectrum',6000);
      ensure(item('status').textContent.includes('256'),'FFT 256 Hz');
      item('done').click();await paint();
      host.scrollTop=0;await paint();
      const first=m._laneRects()[0],rect=host.getBoundingClientRect();
      host.dispatchEvent(new WheelEvent('wheel',{shiftKey:true,deltaY:-100,clientY:rect.y+first.top+5,bubbles:true,cancelable:true}));
      await paint();
      ensure(m._laneRects()[0].bottom-m._laneRects()[0].top===first.bottom-first.top+6,'wheel height');
      await capture('waves');
      const file=new File(['$timescale 1ns $end\n$scope module top $end\n$var wire 1 ! clk $end\n$var wire 4 # bus [3:0] $end\n$upscope $end\n$enddefinitions $end\n#0\n0!\nb0011 #\n#5\n1!\n#9\nb1010 #\n#21\n0!\n'],'trace.vcd');
      m.importVcd(file);
      await wait(()=>!$('#trace-live').hidden,'VCD import',7000);
      ensure(m._waveCols()['top.clk'].map(b=>b[0]).join('')==='0110'&&m.waveView().b===21,'VCD time and values');
      ensure(m._waveCols()['top.bus'][2].join('')==='0101','VCD bus');
      $('#trace-live').click();await paint();
      ensure(m._waveCols().invertLSB?.[0][0]===1,'restore capture after VCD');
      return;
    }
    if(cfg.scenario==='hdlwavestress'){
      const limit=$('#hdl-set-samples');
      limit.value='600';limit.dispatchEvent(new Event('change',{bubbles:true}));
      m.show('graph');
      for(let i=0;i<476;i++)m.step(true);
      m.show('wave');await paint();
      ensure(state().wave.samples===501,'prefilled while hidden');
      await frames('wave.full',async()=>{
        for(let i=0;i<80;i++){
          const start=now();m.step(true);
          record('wave.late',now()-start);await next();
        }
      });
      await frames('wave.vertical',async()=>{
        for(let i=0;i<90;i++) {host.scrollTop=Math.round((host.scrollHeight-host.clientHeight)*(i%30)/29);await next();}
        await paint();
      });
      ensure($$('#hdl-wave .hdl-wave-label').some(el=>el.getAttribute('aria-label')==='sample_count[7]'),'last bit visible');
      ensure(state().wave.samples===581,'long capture intact');
    }
    if(cfg.scenario==='hdlwaveui'){
      const set=(id,value)=>{
        const node=$(id);node.value=value;node.dispatchEvent(new Event('change',{bubbles:true}));
      };
      const filter=async value=>{
        const q=$('#hdl-wave-filter');q.value=value;q.dispatchEvent(new Event('input',{bubbles:true}));await paint();
      };
      const select=async value=>{
        await filter(value);
        const rect=host.getBoundingClientRect();
        m.openWaveMenu({clientX:rect.left+30,clientY:rect.top+30});await paint();
      };
      await filter('frame');
      await capture('bank');
      await select('frame');
      $('[data-ctx-id="lane.drive"]').click();await paint();
      ensure($('.hdl-wave-drive input').value==='0x80000000000000a5','drive menu reads full input');
      const drive=value=>{$('.hdl-wave-drive input').value=value;$('.hdl-wave-drive button').click();};
      drive('0x10000000000000000');await paint();
      ensure($('.hdl-wave-drive [role="alert"]').textContent.includes('超出'),'overflow feedback');
      drive('0x0000000000000013');await paint();
      ensure(last('mirror')==='0000000000000013','drive through UI');
      await select('frame');
      const fold=$('[data-ctx-id="lane.bus"]');ensure(fold.textContent==='折叠成总线','fold available');fold.click();
      ensure(m.laneModel().length===1 && m.laneModel()[0].kind==='bus','folded filtered bus');
      await filter('');
      $('#hdl-settings').click();await paint();
      await capture('settings');
      const menu=$('#hdl-settings-menu').getBoundingClientRect(),panel=$('#hdl-panel').getBoundingClientRect();
      info.settings=[menu.left-panel.left,menu.right-panel.right,menu.top-panel.top,menu.bottom-panel.bottom].map(Math.round);
      set('#hdl-clock-port','adc_clk');set('#hdl-reset-port','rst_n');
      set('#hdl-reset-polarity','low');
      ensure(state().settings.clockPort==='adc_clk'&&state().settings.resetPort==='rst_n','explicit pins');
      set('#hdl-reset-port','adc_clk');
      ensure(state().settings.resetPort==='rst_n','conflicting pins refused');
      $('#hdl-settings').click();await paint();
      $('#hdl-wave-reset').click();await paint();
      info.afterReset=last('sample_count');
      $('#hdl-wave-step').click();await paint();
      info.afterStep=last('sample_count');
      ensure(info.afterReset==='00' && info.afterStep==='01','reset releases before next live edge');
      $('#hdl-wave-reset').click();
      ensure(last('sample_count')==='00','reset accepted with clock high');
      toggle('#hdl-set-clock',false);
      const c=last('adc_clk');$('#hdl-wave-step').click();
      ensure(c===last('adc_clk'),'manual step leaves clock alone');
      toggle('#hdl-set-clock',true);
      $('#hdl-wave-run').click();await wait(()=>state().sim,'wave play');
      await sleep(270);$('#hdl-wave-run').click();await wait(()=>!state().sim,'wave pause');
      await paint();await capture('signals');
    }
    if(cfg.scenario==='hdlwavecheck'){
      ensure(info.manual && info.input===frame.toString(16)&&info.output===info.input,'64-bit MSB to LSB path');
      ensure(info.rows===138 && info.bits===64,'all signals and bits accessible');
      ensure(info.rendered<info.rows&&info.stable&&info.export>500,'virtualized rows retain scroll across sample');
      ensure(info.signed===0 && info.signedText==='-9223372036854775807','signed bus and analog normalization');
      ensure(info.samples===17 && info.restored===25 && info.outputs===72,'visibility preserves history');
      ensure(/^(01|10){8}$/.test(info.clock) && /^(01|10){4}$/.test(info.hiddenClock),'clock survives hidden inputs');
      ensure(!info.count.includes('x') && info.hidden!==info.count.split(' ').at(-1),'active low reset and counting');
    }
    m.stopSim();
  }
  async function domains() {
    const h=SF.hdl;
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed||=[]).push(name);};
    const set=(id,value)=>{
      const select=$(id);select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const last=name=>h.busText(h._waveCols()[name]?.at(-1),'dec');
    SF.dock.openPanel('hdl');await paint();h.reset();
    h.addSource('dual_clock.sv',[
      'module dual_clock(input adc_clk, input bus_clk, input clear, output reg [3:0] a, output reg [3:0] b);',
      'always @(posedge adc_clk) if (clear) a<=0; else a<=a+1;',
      'always @(posedge bus_clk) if (clear) b<=0; else b<=b+1;',
      'endmodule'
    ].join('\n'));
    $('#hdl-top').value='dual_clock';
    check(await h.synthNow(true,false),'dual clock started');
    await wait(()=>h._state().hasCircuit&&!h._state().rendering,'two domain circuit',30000);
    h.show('wave');await paint();
    h.step();h.step();
    check(last('adc_clk')==='0' && last('bus_clk')==='0','no arbitrary clock');
    check($('#hdl-wave-hint').textContent.includes('选择时钟'),'ambiguous candidates explained');
    set('#hdl-clock-port','bus_clk');set('#hdl-reset-port','clear');set('#hdl-reset-polarity','high');
    $('#hdl-wave-reset').click();
    check(last('b')==='0'&&last('adc_clk')==='0','reset bus only');
    h.step();h.step();h.step();h.step();
    check(last('b')==='2' && last('adc_clk')==='0','bus count while ADC stays low');
    set('#hdl-clock-port','adc_clk');
    $('#hdl-wave-reset').click();
    check(last('a')==='0' && last('b')==='2','reset ADC only');
    h.step();h.step();h.step();h.step();h.step();
    check(last('a')==='3'&&last('b')==='2'&&last('bus_clk')==='0','independent ADC count');
    const key=Object.keys(localStorage).find(k=>k.startsWith('sf-hdl-settings:v2:'));
    const cfgSaved=key&&JSON.parse(localStorage.getItem(key));
    check(cfgSaved?.clockPort==='adc_clk'&&cfgSaved.resetPort==='clear'&&cfgSaved.resetPolarity==='high','workspace remembers selection');
    set('#hdl-reset-port','@none');
    check($('#hdl-wave-reset').disabled,'disabled reset');
    h.stopSim();h.reset();
    check(!h._state().hasCircuit && !h._state().wave.signals && !h._state().wave.samples,'released');
  }
  async function atlasFlow() {
    const m=SF.hdl,info=out.atlasTrace={};
    const check=(ok,label)=>{if(!ok) throw Error(label);(out.passed ||= []).push(label);};
    SF.dock.openPanel('hdl');await paint();m.reset();
    for(const rel of ['atlas_top.sv','atlas_csr.sv','capture_lane.sv'])
      check(m.addFile(cfg.root+'\\rtl\\'+rel).added,'added '+rel);
    $('#hdl-top').value='atlas_top';
    check(await m.synthNow(true,false),'started Atlas');
    await wait(()=>['ok','error'].includes(m._state().status),'Atlas synthesis',45000);
    if(m._state().status!=='ok') throw Error(m._state().text.slice(0,160));
    await wait(()=>m._state().hasCircuit&&!m._state().rendering,'Atlas circuit',45000);
    info.ports=m._signalNames();
    info.widths=Object.fromEntries(Object.entries(m._net().devices).filter(([,s])=>['Input','Output'].includes(s.type))
      .map(([,s])=>[s.net||s.label,s.bits||1]));
    m.show('wave');m.clearWave();
    $('#hdl-wave-reset').click();
    const last=(name)=>m.busText(m._waveCols()[name]?.at(-1),'hex');
    const assertValue=(name,value,why)=>{
      const actual=last(name);
      if(actual!==value) info.inputs=Object.fromEntries(info.ports.map(k=>[k,last(k)]));
      (info.sequence||=[]).push([name,actual]);
      check(actual===value,why+' expected '+value+' got '+actual);
    };
    const drive=(key,value)=>{
      const bits=value.toString(2);
      if(!m._drive(key,bits))throw Error('cannot drive '+key);
    };
    const cycle=()=>{m.step(true);m.step(true);};
    const read=(address,expected)=>{
      drive('csr_addr',address);
      cycle();
      assertValue('csr_rdata',expected.toString(16).padStart(8,'0'),'read '+address.toString(16));
    };
    assertValue('sample','0000','reset');
    read(0x1004,16);
    drive('csr_addr',0);drive('csr_wdata',3);drive('csr_wr',1);cycle();
    assertValue('csr_rdata','00000003','enable fixed data');
    drive('csr_wr',0);drive('adc_valid',1);drive('csr_addr',8);
    for(let i=1;i<=3;i++) {
      cycle();
      assertValue('sample','55aa','fixed data');
      assertValue('sample_valid','1','accepted');
      assertValue('csr_rdata',i.toString().padStart(8,'0'),'count');
    }
    drive('adc_valid',0);read(12,0x55aa);
    drive('csr_addr',0);drive('csr_wdata',0);drive('csr_wr',1);cycle();
    drive('csr_wr',0);drive('adc_valid',1);read(8,3);
    assertValue('sample','55aa','last preserved');assertValue('sample_valid','0','disabled');
    info.samples=m._state().wave.samples;
    await paint();
    m.stopSim();
  }
  async function ownership(){
    const b=SF.bench,d=b.docs,api=SF.api,src=$('#source');
    const values=out.ownership={};
    const path=file=>cfg.root+'\\'+file;
    const shown=name=>b.current.path===path(name);
    function deferred() {
      let resolve;const promise=new Promise(r=>resolve=r);
      return {promise,resolve};
    }
    const seed='![接口](assets/image-113.png)\n\n普通文字 assets/image-113.png\n';
    const doc=n=>'board-'+n+'\\notes.md';
    const text=n=>'# '+n+'\n\n'+seed;
    const on=async(n,view='source')=>{await open(doc(n));await b.setView(view);await paint();};
    for(const n of ['a','b','c','d'])await api.writeTextFile(path(doc(n)),text(n));
    const beforeClip=Object.getOwnPropertyDescriptor(navigator,'clipboard');
    const fake=fn=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:fn}});
    const paste=()=>d.ctxPasteInput(src,d.ctxInputSelection(src));
    function type(value){
      const offset=src.value.length;
      src.setRangeText(value,offset,offset,'end');
      src.dispatchEvent(new Event('input',{bubbles:true}));
    }
    await on('a');
    const same=deferred();
    fake(()=>same.promise);
    src.setSelectionRange(0,0);paste();
    type('continued');same.resolve('stray');
    await paint();
    values.continued=src.value===text('a')+'continued';
    const other=deferred();fake(()=>other.promise);
    src.setSelectionRange(0,0);paste();
    await on('b');
    other.resolve('CROSS-TAB');await sleep(80);
    values.paste=shown(doc('b')) && src.value===text('b') && !d.dirty;
    const csv=deferred();fake(()=>csv.promise);
    d.pasteTableFromCsv();
    await on('c');
    csv.resolve('a,b\n1,2');await sleep(80);
    values.csv=src.value===text('c') && !d.dirty;
    const valid=deferred();fake(()=>valid.promise);
    src.focus();src.setSelectionRange(src.value.length,src.value.length);paste();
    valid.resolve('tail');
    await paint();
    values.allowed=src.value.endsWith('tail');
    if(beforeClip)Object.defineProperty(navigator,'clipboard',beforeClip);else delete navigator.clipboard;

    // A frozen renderer must not make a synchronous model edit look clean.
    await on('d','wysiwyg');
    const render=SF.refs.renderMarkdown;
    const rendering=deferred(), unblock=deferred();
    SF.refs.renderMarkdown=async function(md,...args){
      if(md.includes('pending update')) {rendering.resolve();await unblock.promise;}
      return render.call(this,md,...args);
    };
    const changed=text('d')+'\npending update\n';
    const task=d.replaceMarkdown(changed);
    await Promise.race([rendering.promise,sleep(5000).then(()=>{throw Error('not rendering');})]);
    values.pending=d.dirty;
    const nextDoc=on('c');
    await sleep(180);unblock.resolve();
    await Promise.all([task,nextDoc]);
    SF.refs.renderMarkdown=render;await paint();
    values.renderer=shown(doc('c')) && !d.dirty;
    values.saved=(await api.readDoc(path(doc('d'))))===changed;
    await on('d','wysiwyg');
    values.reopened=$('#doc').textContent.includes('pending update');

    const ask=window.prompt,rename=api.renamePath;
    const caption=label=>{
      window.prompt=()=>label;
      try {d.editFigureCaption(SF.markdown.parseFigures(b.current.md)[0]);}
      finally {window.prompt=ask;}
    };
    const barrier=deferred(),started=deferred();
    api.renamePath=async function(file,newName) {
      if(file.endsWith('image-113.png')) {started.resolve();await barrier.promise;}
      return rename(file,newName);
    };
    await on('a');
    const aBefore=b.current.md;
    const destination=await api.readDoc(path(doc('b')));
    caption('Scope trace');
    await Promise.race([started.promise,sleep(4000).then(()=>{throw Error('missing rename');})]);
    const switched=on('b');await sleep(150);barrier.resolve();
    await switched;await sleep(300);api.renamePath=rename;
    values.captionTarget=shown(doc('b')) && b.current.md===destination && !d.dirty;
    await on('a');
    values.captionText=b.current.md.includes('^ Scope trace');
    const rel=SF.markdown.parseFigures(b.current.md)[0].src;
    values.captionAsset=await api.docSignature(path('board-a\\'+rel.replaceAll('/','\\'))).then(()=>true,()=>false);
    await on('d');
    const before=b.current.md;
    caption('Data lane');
    await wait(()=>b.current.md.includes('assets/Data-lane.png'),'named image');
    await paint();
    values.literal=b.current.md.includes('普通文字 assets/image-113.png');
    await d.undoAppEdit();
    await paint();
    values.oneUndo=before===b.current.md;
    values.assetUndo=await api.docSignature(path('board-d\\assets\\image-113.png')).then(()=>true,()=>false);
    if (cfg.scenario==='ownershipcheck'){
      // An unrelated new file occupies the previous name. Undo must
      // remain retryable without clobbering that file or the document.
      caption('Read port');
      await wait(()=>b.current.md.includes('assets/Read-port.png'),'renamed before collision');
      await paint();
      const committed=b.current.md;
      const claimed=path('board-d\\assets\\image-113.png');
      await api.invoke('write_text_file',{path:claimed,content:'unrelated file',createOnly:true});
      const noUndo=await d.undoAppEdit();
      values.conflict=!noUndo && b.current.md===committed && await api.readTextFile(claimed)==='unrelated file';
      await api.renamePath(claimed,'replacement.txt');
      values.retry=await d.undoAppEdit() && b.current.md===before;
      const a=deferred(),done=deferred();
      api.renamePath=async function(from,to){
        const out=await rename(from,to);
        if (from.endsWith('image-113.png')) {a.resolve();await done.promise;}
        return out;
      };
      caption('In progress');
      await Promise.race([a.promise,sleep(5000).then(()=>{throw Error('asset operation did not start');})]);
      type('typing during rename');
      done.resolve();await b.saveNow(true);
      api.renamePath=rename;
      values.assetConcurrent=b.current.md.includes('typing during rename') &&
        b.current.md.includes('![接口](assets/image-113.png)') &&
        await api.docSignature(claimed).then(()=>true,()=>false);
      values.editOnDisk=await api.readDoc(path(doc('d')))===b.current.md;
      const clip=Object.getOwnPropertyDescriptor(navigator,'clipboard'),command=document.execCommand;
      try {
        const content=src.value;
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>Promise.reject(Error('refused'))}});
        document.execCommand=()=>false;
        const cut=()=>d.ctxCutInput(src,d.ctxInputSelection(src));
        src.focus();src.setSelectionRange(0,3);
        cut();await paint();
        values.deniedCut=content===src.value;
        const gate=deferred();
        navigator.clipboard.writeText=()=>gate.promise;
        src.focus();src.setSelectionRange(0,3);cut();
        values.cutWait=src.value===content;
        src.setSelectionRange(4,5);gate.resolve();await paint();
        values.movedCut=src.value===content;
        let saved;
        navigator.clipboard.writeText=async value=>{saved=value;};
        src.setSelectionRange(0,3);cut();await paint();
        values.cutSuccess=src.value===content.slice(3)&&saved===content.slice(0,3);
      } finally {
        document.execCommand=command;
        if(clip)Object.defineProperty(navigator,'clipboard',clip);else delete navigator.clipboard;
      }
      const asset=api.saveAsset,received=deferred(),delayed=deferred();
      const fakeImage=new File(['sample image payload'],'chip.png',{type:'image/png'});
      try {
        let calls=0,sourcePath=b.current.path;
        api.saveAsset=async target=>{
          calls++;received.resolve(target);await delayed.promise;return 'assets/synthetic-test.png';
        };
        const inserting=d.insertImages([fakeImage,fakeImage]);
        values.boundImage=await received.promise===sourcePath;
        await on('c');const otherBefore=src.value;
        delayed.resolve();await inserting;await paint();
        values.imageSwitch=src.value===otherBefore&&calls===1&&!d.dirty;
        src.focus();src.setSelectionRange(0,0);await d.insertImages([fakeImage]);await paint();
        values.allowedImage=src.value.includes('assets/synthetic-test.png');
      } finally {delayed.resolve();api.saveAsset=asset;}

      const rethrow=SF.markdown.renderAsync,ref=SF.refs.renderMarkdown;
      await on('b','wysiwyg');
      const failText=b.current.md+'\n\nretry-editor-unique-785\n';
      try {
        SF.refs.renderMarkdown=SF.markdown.renderAsync=async()=>{throw Error('fixture renderer unavailable');};
        await d.replaceMarkdown(failText);
        await paint();
        values.fallback=src.value===failText && !src.inert && src.offsetWidth>0 && d.dirty;
        await b.saveNow(true);
        values.fallbackDisk=await api.readDoc(path(doc('b')))===failText;
      } finally {SF.markdown.renderAsync=rethrow;SF.refs.renderMarkdown=ref;}
      for(const key of Object.keys(values)){
        if(!values[key])throw Error('Ownership guard '+key);
        (out.passed||=[]).push(key);
      }
    }
    await b.closeAllTabs();
  }
  async function gitScope() {
    const ok=(value,name)=>{if (!value) throw Error(name);(out.passed ||= []).push(name);};
    const panel=SF.git, api=SF.api, info=out.gitScope={};
    const active=()=>$('#git-panel')&&!$('#git-panel').classList.contains('hidden');
    const rows=()=>$$('#git-changes .git-check-file');
    const paths=()=>rows().map(item=>item.dataset.path);
    const isLocal=p=>p.startsWith('AtlasProject/');
    const bounded=cfg.scenario==='gitcheck';
    const detail=await api.gitRepoInfo();
    ok(detail.isRepo && detail.workspace==='AtlasProject' && detail.root.endsWith('ScopeRepo'),'isolated nested workspace');
    await frames('git.load',async()=>{
      await time('git.visible',async()=>{
        SF.dock.openPanel('git');
        await wait(()=>active()&&rows().length>=3,'Git changes',20000);await paint();
      });
      await time('git.refresh',async()=>{await panel.refresh({force:true});await paint();});
    });
    info.rows=Number($('#git-change-count').textContent);
    info.mounted=rows().length;info.selected=rows().filter(c=>c.checked).length;
    info.outer=paths().filter(p=>!isLocal(p)).length;
    const f='AtlasProject/data[2].sv';
    const diff=await api.gitDiff(f,false);
    info.literal=diff.includes('bracket changed')&&!diff.includes('neighbor changed');
    info.history=(await api.gitLog(80,false)).length;
    if (!bounded) return;
    ok(!info.outer && paths().includes(f),'subdirectory status only');
    ok(info.literal,'brackets select an exact filename');
    ok(info.history===1,'subdirectory history only');
    ok($('#git-push').disabled && $('#git-stash').disabled,'whole repo actions require explicit scope');
    ok(await api.gitDiff('outside.md',false).then(()=>false,()=>true),'unrelated preview refused');
    ok(await api.gitCleanCheck().then(()=>false,()=>true),'repo action guard');
    const target=panel.target();
    ok(await api.invoke('git_status',{target:{...target,workspace:'other'}}).then(()=>false,()=>true),'stale target refused');
    const log=await api.gitLog(10,false);
    const patch=await api.gitShow(log[0].hash);
    ok(!patch.includes('diff --git a/outside.md'),'commit diff limited to workspace');
    await api.gitStage([f],true);
    const status=await api.gitStatus();
    ok(status.some(item=>item.path===f&&item.staged)&&!status.some(item=>item.path!==f&&item.staged),'literal staging');
    await api.gitStage([f],false);
    const saved=await api.gitCommit([f],'Update one lane','Atlas Lab','local@atlas.invalid');
    ok(saved.short && !(await api.gitStatus()).some(item=>item.path===f),'fixture-only commit');
    await panel.refresh({force:true});await paint();
    $('#git-scope-toggle').click();
    await wait(()=>paths().includes('outside.md'),'whole repository');
    info.whole=Number($('#git-change-count').textContent);
    info.mountedWhole=rows().length;
    ok(info.whole>2000 && !$('#git-push').disabled,'explicit whole repository mode');
    ok(!rows().some(c=>c.checked&&!isLocal(c.dataset.path)),'new outside files not selected');
    ok(info.mountedWhole<50,'virtualized all changes');
    const branches=await api.gitBranches();
    ok(branches.some(b=>b.name==='atlas' && b.current),'current branch visible');
    const list=$('#git-changes');
    await frames('git.scroll',async()=>{
      for(let n=1;n<=45;n++){list.scrollTop=(list.scrollHeight-list.clientHeight)*n/45;await next();}
      await paint();
    });
    const body=await api.gitStatus(),last=body.at(-1).path;
    ok(paths().includes(last) && rows().length<50,'last change accessible');
    const box=rows().find(c=>c.dataset.path===last);
    ok(box&&!box.checked,'last file initially unselected');box.click();
    list.scrollTop=0;await paint();list.scrollTop=list.scrollHeight;await paint();
    ok(rows().some(c=>c.dataset.path===last && c.checked),'selection persisted while recycling');
    const focused=rows().at(-1);focused.focus();
    focused.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));
    await paint();ok(document.activeElement.dataset.path===body[0].path,'keyboard navigation to first file');
    list.scrollTop=0;await paint();
    const bulk=body.map(row=>row.path).filter(name=>name.startsWith('sensors/'));
    ok(bulk.length===2000,'long path fixture');
    await api.gitStage(bulk,true);
    ok((await api.gitStatus()).filter(item=>item.staged).length===2000,'large staging set');
    await api.gitStage(bulk,false);
    ok(!(await api.gitStatus()).some(item=>item.staged),'large unstaging set');
    await api.gitCommit(bulk,'Local fixture only','Atlas Lab','local@atlas.invalid');
    const after=await api.gitStatus();
    ok(after.length===3&&after.some(e=>e.path==='outside.md'),'commit preserves unselected paths');
    $('#git-scope-toggle').click();
    await wait(()=>rows().length && paths().every(isLocal) && !panel.target()?.includeParent,'return to subdirectory');
    ok(!panel.target().includeParent,'reset to subdirectory scope');
    const original=api.gitStatus;
    let release,seen;
    const held=new Promise(r=>release=r), started=new Promise(r=>seen=r);
    api.gitStatus=async()=>{seen();await held;return [{path:'stale.sv'}];};
    const task=panel.refresh({force:true});
    await started;
    api.gitStatus=original;
    await panel.refresh({force:true});
    release();await task;
    ok(!paths().includes('stale.sv')&&paths().every(isLocal),'late status cannot replace newer results');
    panel.onWorkspaceChanged();
    ok(!rows().length && !$('#git-diff-body').textContent,'clear old project immediately');
  }
  async function workspaceMove(){
    const b=SF.bench,d=b.docs,api=SF.api,info=out.moves={},realPrompt=window.prompt;
    const full=p=>cfg.root+'\\'+p.replaceAll('/','\\'),read=p=>api.readOptionalText(full(p));
    const put=(p,value)=>api.writeTextFile(full(p),value);
    const move=async(name,title,folder=false)=>{
      window.prompt=()=>title;
      try {await d.renameWorkspaceEntry(full(name),folder);await paint();}
      finally {window.prompt=realPrompt;}
    };
    const side=(area,p='board-a/start.md')=>'.digwriter/'+area+'/'+p+'.json';
    const verify=()=>{if(cfg.scenario==='ownershipmovecheck') for(const key of Object.keys(info)){
      if(!info[key])throw Error('rename '+key); (out.passed ||= []).push(key);
    }};
    const contents='# Bus capture\n\nFirst review\n';
    await put('board-a/start.md',contents);
    await put(side('annotations'),JSON.stringify({version:1,updatedAt:1,annotations:[],extra:'retain'}));
    await put(side('docs'),JSON.stringify({version:1,path:'board-a/start.md',createdBy:{name:'Atlas Lab'},extra:'retain'}));
    await open('board-a\\start.md');await b.setView('source');await paint();
    const source=$('#source');
    source.setRangeText('edited',source.value.length,source.value.length,'end');
    source.dispatchEvent(new Event('input',{bubbles:true}));
    await move('board-a/start.md','Bus.md');
    const file='board-a/Bus.md';
    info.active=b.current.path===full(file) && b.findTab(full(file))?.path===full(file);
    info.saved=await read(file)===contents+'edited';
    info.docMeta=(await read(side('docs',file)))?.includes('Atlas Lab')||false;
    info.annotations=(await read(side('annotations',file)))?.includes('retain')||false;
    info.oldSidecars=await read(side('annotations'))===null && await read(side('docs'))===null;
    info.previousAbsent=await read('board-a/start.md')===null;
    if(cfg.scenario!=='ownershipmovecheck')return;
    await move('board-a','bus-test',true);
    const renamed='bus-test/Bus.md';
    info.moved=b.current.path===full(renamed) && !b.findTab(full(file));
    info.sidecars=(await read(side('docs',renamed)))?.includes('Atlas Lab') && (await read(side('annotations',renamed)))?.includes('retain');
    info.editable=source.value===contents+'edited' && !source.inert;
    const reserved=side('docs','bus-test/existing.md');
    await put(reserved,'{"extra":"unrelated"}');
    await move(renamed,'existing.md');
    info.noCollision=b.current.path===full(renamed) && await read(reserved)==='{"extra":"unrelated"}' &&
      await read(renamed)===contents+'edited';
    await open('Atlas.md');await open(renamed.replaceAll('/','\\'));await b.setView('source');await paint();
    info.switchBack=source.value===contents+'edited';
    const testDraft=async (name,content)=>{
      const doc={path:full(name),kind:'md',savedMd:'disk'};
      SF.localDrafts.schedule(doc,()=>content);await SF.localDrafts.flush();
    };
    const draftValue=async name=>{
      const item={path:full(name),kind:'md',md:'disk',savedMd:'disk'};
      const confirm=window.confirm;window.confirm=()=>true;
      try {await SF.localDrafts.recover(item);return item.md;}
      finally{window.confirm=confirm;}
    };
    await put('board-c/draft.md','disk');
    await testDraft('board-c/draft.md','keep this edit');
    await move('board-c','carry',true);
    info.migrated=await draftValue('carry/draft.md')==='keep this edit'&&
      await draftValue('board-c/draft.md')==='disk';
    await put('carry/other.md','occupied on disk');
    await move('carry/draft.md','other.md');
    info.diskRollback=await draftValue('carry/draft.md')==='keep this edit'&&
      await draftValue('carry/other.md')==='disk'&&await read('carry/other.md')==='occupied on disk';
    await testDraft('carry/existing.md','older recovered content');
    await move('carry/draft.md','existing.md');
    info.journalCollision=await draftValue('carry/existing.md')==='older recovered content' &&
      await draftValue('carry/draft.md')==='keep this edit' && await read('carry/draft.md')==='disk'&&
      await read('carry/existing.md')===null;
    await put('board-b/convert.md','module sample; endmodule\n');
    await open('board-b\\convert.md');await move('board-b/convert.md','convert.sv');
    await wait(()=>b.current.kind==='code'&&$('#code-source')?.value?.includes('endmodule'),'editor type after rename',8000);
    info.editorKind=!!$('#code-source .cm-content')&&b.current.path===full('board-b/convert.sv');
    const h=SF.hdl;
    SF.dock.openPanel('hdl');await paint();h.reset();h.show('project');
    h.addFile(full('board-b/convert.sv'));
    await move('board-b/convert.sv','filter.sv');
    info.module=h.projectFiles()[0]==='board-b/filter.sv';
    await move('board-b','bus-logic',true);
    info.manifest=h.projectFiles()[0]==='bus-logic/filter.sv';
    h.reset();
    await move('bus-logic','drivers',true);
    $('#hdl-undo-list').click();
    info.undoList=h.projectFiles()[0]==='drivers/filter.sv';
    await open('Atlas.md');
    await wait(()=>$('#hdl-proj-files .hdl-proj-name')?.textContent==='filter.sv','HDL entry',5000);
    $('#hdl-proj-files .hdl-proj-name').click();
    await wait(()=>b.current.path===full('drivers/filter.sv'),'open renamed source',7000);
    info.opened=b.current.kind==='code' && $('#code-source').value.includes('endmodule');
    await open('Atlas.pdf');
    await wait(()=>b.viewer?.getDocument()?.numPages===8,'atlas pdf');
    b.viewer.goToPage(6);
    await wait(()=>b.viewer?.el.querySelector('[data-page="6"] .pdfv-canvas'),'page six');
    await move('Atlas.pdf','Renamed.pdf');
    await wait(()=>b.viewer?.getDocument()?.numPages===8 && b.viewer?.getPage()===6,'restored PDF',8000);
    info.pdf=b.current.path===full('Renamed.pdf')&&SF.pdfWorkers.stats().documents===1;
    verify();
    await b.closeAllTabs();
  }

  async function engineeringMove(){
    const b=SF.bench,d=b.docs,api=SF.api,prompt=window.prompt,outcome=out.moves={};
    const full=x=>cfg.root+'\\'+x.replaceAll('/','\\');
    const read=x=>api.readOptionalText(full(x));
    const move=async(path,name,dir=false)=>{
      window.prompt=()=>name;
      try {await d.renameWorkspaceEntry(full(path),dir);await paint();}
      finally{window.prompt=prompt;}
    };
    const drawing='board-a/Clock.drawio';
    const xml='<mxfile><diagram id="a" name="Clock"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'+
      '<mxCell id="label" value="Input" vertex="1" parent="1"><mxGeometry x="40" y="42" width="120" height="50" as="geometry"/>'+
      '</mxCell></root></mxGraphModel></diagram></mxfile>';
    await api.writeTextFile(full(drawing),xml);await b.openFile(full(drawing));
    const draw=SF.drawio,frame=$('#drawio-frame');
    const live=()=>frame.contentWindow.__sfUi?.editor?.graph?.model;
    await wait(()=>draw.ready() && live()?.getCell('label'),'drawing loaded',40000);
    const model=live();
    model.setValue(model.getCell('label'),'Phase A');
    await move(drawing,'Divider.drawio');
    const renamed='board-a/Divider.drawio';
    outcome.drawBound=draw.path===full(renamed)&&draw.ready()&&live()===model;
    outcome.drawFlushed=(await read(renamed))?.includes('Phase A')||false;
    if(!outcome.drawBound && cfg.scenario!=='ownershippaintcheck')return;
    model.setValue(model.getCell('label'),'Phase B');
    await draw.flush();
    outcome.drawEdited=(await read(renamed))?.includes('Phase B') && await read(drawing)===null;
    await move('board-a','stages',true);
    const after='stages/Divider.drawio';
    outcome.drawDir=draw.path===full(after)&&live()===model;
    model.setValue(model.getCell('label'),'Phase C');await draw.flush();
    outcome.drawLast=(await read(after))?.includes('Phase C') && await read(renamed)===null;

    const circuit='board-b/Filter.cir',lab=SF.circuitLab;
    const source=r=>['$ 1 5.0E-6 10 63 10.0 62','v 112 368 112 48 0 0 40.0 10.0 0.0',
      'w 112 48 240 48 0','r 240 48 240 208 0 '+r,'r 240 208 240 368 0 22000','w 112 368 240 368 0','O 240 208 304 208 1',''].join('\n');
    await api.writeTextFile(full(circuit),source(13000));await b.openFile(full(circuit));
    await wait(()=>lab.ready() && lab.path===full(circuit),'circuit loaded',40000);
    const simWin=$('#circuit-lab-frame').contentWindow,sim=simWin.CircuitJS1;
    const edit=async r=>{
      simWin.dispatchEvent(new simWin.KeyboardEvent('keydown',{key:'Shift',bubbles:true}));
      await sim.importCircuit(source(r),false);sim.setSimRunning(false);await paint();
    };
    await edit(17000);
    await move(circuit,'ADC.cir');
    const changed='board-b/ADC.cir';
    outcome.simBound=lab.path===full(changed)&&lab.ready()&&simWin.CircuitJS1===sim;
    outcome.simFlushed=(await read(changed))?.includes('17000')||false;
    outcome.simBackup=await read(changed+'.bak')===source(13000);
    await edit(19000);await lab.save(true);
    outcome.simFile=(await read(changed))?.includes('19000') && await read(circuit)===null;
    await move('board-b','circuits',true);
    await edit(33000);await lab.save(true);
    outcome.simDir=lab.path===full('circuits/ADC.cir')&&simWin.CircuitJS1===sim &&
      (await read('circuits/ADC.cir'))?.includes('33000')&&await read(changed)===null;
    for(const key of Object.keys(outcome)){
      if(!outcome[key])throw Error('engineering rename '+key);
      (out.passed ||= []).push(key);
    }
    await b.closeAllTabs();
  }
  async function localProfile() {
    const original=window.requestIdleCallback;
    const info=out.idleBreakdown={editor:0,others:0};
    const begin=now();
    window.requestIdleCallback=function(fn,opts) {
      const source=new Error().stack?.includes('/vendor/editor/')?'editor':'others';
      return original.call(window,function(deadline){
        const t=now();
        try{return fn(deadline);}
        finally{
          const elapsed=now()-t;
          info[source]++;
          record('idle.'+source,elapsed);
          if(elapsed>=16)(info.over||=[]).push([Math.round(t-begin),Math.round(elapsed),source]);
        }
      },opts);
    };
    try {await codeFind();}finally{window.requestIdleCallback=original;}
  }
  async function syntaxDistance() {
    const n=24000,q=$('#code-source');
    const text=Array.from({length:n},(_,i)=>'const pin_'+i+': number = 0x55; // channel '+i+'\n').join('');
    await SF.api.writeTextFile(cfg.root+'\\bank.ts',text);
    await open('bank.ts');await paint();
    const result=out.syntax={};
    const row=()=>$$('#code-source .cm-line').find(item=>item.textContent.includes('pin_23999:'));
    await frames('language',async()=>{
      const start=now();
      q.focus();q.editor.goto(n,8);
      await wait(row,'destination text',3000);
      record('language.visible',now()-start);
      await wait(()=>row()?.querySelector('span')&&Array.from(row().querySelectorAll('span')).some(s=>s.textContent==='const'),
        'destination syntax',15000);
      record('language.colored',now()-start);
      const token=()=>Array.from(row().querySelectorAll('span')).map(s=>s.textContent);
      result.original=token();
      q.setRangeText('/* comment opens here\n',0,0,'preserve');
      q.dispatchEvent(new Event('input',{bubbles:true}));
      q.editor.goto(n+1,8);
      const after=now();
      await wait(()=>row()&&Array.from(row().querySelectorAll('span')).some(s=>s.textContent.includes('const pin_23999:')),
        'open comment reaches last declaration',15000);
      record('language.recolor',now()-after);
      if(!q.editor.undo())throw Error('missing undo');
      q.editor.goto(n,8);
      const undo=now();
      await wait(()=>row()&&token().includes('const'),'restore grammar',15000);
      record('language.undo',now()-undo);
      result.restored=token();
      if (q.value!==text || JSON.stringify(result.original)!==JSON.stringify(result.restored)) throw Error('syntax round trip');
    });
    await SF.bench.closeAllTabs();
  }
  // inject gallery here
  async function contrast(){
    const paint=document.createElement('canvas');
    paint.width=paint.height=1;
    const ctx=paint.getContext('2d',{willReadFrequently:true});
    function rgb(value){
      ctx.clearRect(0,0,1,1);ctx.fillStyle=value;ctx.fillRect(0,0,1,1);
      return [...ctx.getImageData(0,0,1,1).data];
    }
    function luminance(c){
      const [r,g,b]=c.map(n=>n/255).map(s=>s<=0.04045?s/12.92:((s+.055)/1.055)**2.4);
      return r*.2126+g*.7152+b*.0722;
    }
    const results=out.contrast={};
    SF.dock.openPanel('agent');await paintDelay();
    $('#agent-settings-open').click();
    await wait(()=>$('#agent-settings-save'),'settings actions',4000);
    const ids=['#agent-settings-save','#agent-send','#panel-bg-image-apply','#annot-save','#term-save',
      '#git-commit','#git-diff-switch','#calc-modal .calc-mode.active','.reg-modal .annot-editor-btns button:last-child'];
    async function paintDelay(){await sleep(270);await next();}
    for(const theme of window.SF_VSCODE_THEMES) {
      SF.applyTheme(theme.id);
      await paintDelay();
      const row=results[theme.id]={};
      for(const selector of ids){
        const el=$(selector);
        if(!el)continue;
        const style=getComputedStyle(el),bg=rgb(style.backgroundColor),fg=rgb(style.color);
        if(bg[3]!==255||fg[3]!==255)continue;
        const ratio=(Math.max(luminance(bg),luminance(fg))+.05)/(Math.min(luminance(bg),luminance(fg))+.05);
        row[selector]=+ratio.toFixed(3);
        if(cfg.scenario==='contrastcheck'&&ratio<4.5)throw Error('Control contrast '+theme.id+' '+selector+' '+ratio.toFixed(2));
      }
      if(Object.keys(row).length<5) throw Error('insufficient contrast targets');
    }
    $('#agent-settings-close').click();
  }
  async function duplicateHeadings() {
    const b=SF.bench,check=(ok,name)=>{if(!ok)throw Error(name);(out.passed ||= []).push(name);};
    const n=4200,path=cfg.root+'\\Repeat.md';
    const head='# Fabric\n\n[接收时钟](#adc_clk-4200)\n\n';
    const text=head+Array.from({length:n},(_,i)=>'## ADC_CLK\n\nBank '+(i+1)+'\n\n'+(i%100===0?'### Flag\n\nReview.\n\n':'')).join('');
    await SF.api.writeTextFile(path,text);
    await b.setView('wysiwyg');
    SF.dock.openPanel('outline');
    await frames('heading',async()=>{
      await time('heading.first',async()=>{await open('Repeat.md');await paint();});
    });
    const first=$('#doc h2'),last=$$('#doc h2').at(-1);
    const unique=new Set($$('#doc :is(h1,h2,h3)').map(h=>h.id));
    const info=out.heading={count:unique.size,first:first.id,last:last.id};
    check(unique.size===4243,'unique ids including nested headings');
    check(last.id===first.id+'-'+n,'suffix stability');
    check($('#doc a[href^="#"]')?.getAttribute('href')==='#'+last.id,'anchor reference');
    const button=first.querySelector('.sf-collapse-toggle');
    const section=button.closest('.sf-collapse');
    check(!!section.querySelector('h3'),'nested child');
    button.click();await paint();
    check(button.getAttribute('aria-expanded')==='false'&&section.classList.contains('sf-collapsed'),'collapsed');
    await frames('heading.tabs',async()=>{
      for(let i=0;i<6;i++){
        await time('heading.switch',async()=>{await open(i%2?'Repeat.md':'Atlas.md');await paint();});
        await sleep(70);
      }
    });
    check($('#doc h2')===first && section.classList.contains('sf-collapsed'),'same section after switching');
    button.click();await paint();
    check(!section.classList.contains('sf-collapsed'),'event delegation retained');
    check(await SF.api.readDoc(path)===text,'no unsolicited writes');
    check($$('#doc .sf-collapse-toggle').length===unique.size,'no duplicate controls');
    if(cfg.scenario==='headingcheck'){
      const original=SF.previewCollapse.prepare;
      let resolve,release;
      const blocked=new Promise(r=>resolve=r),gate=new Promise(r=>release=r);
      const newer=cfg.root+'\\More.md';
      await SF.api.writeTextFile(newer,text.replace('Fabric','Other document'));
      try{
        SF.previewCollapse.prepare=async(...args)=>{resolve();await gate;return original(...args);};
        const slow=b.openFile(newer);
        await Promise.race([blocked,sleep(10000).then(()=>{throw Error('no offscreen work');})]);
        await open('Atlas.md');
        release();await slow;await paint();await sleep(150);
        check(b.current.path.endsWith('Atlas.md')&&$('#doc h1').textContent.includes('Atlas')&&!$('#doc').inert &&
          $$('#doc h2').length===3,'superseded render discarded');
      }finally{release();SF.previewCollapse.prepare=original;}
    }
    await b.closeAllTabs();await measure('collect');await checkpoint('closed');
  }
  async function handoff(){
    const b=SF.bench,d=$('#doc'),info=out.surface={};
    const original=SF.markdown.renderRoot;
    await b.setView('wysiwyg');await paint();
    const payload='# Backplane\n\n'+Array.from({length:1900},(_,i)=>'## Wire '+i+'\n\nBoard lane '+i+' at 125 MHz.\n\n').join('');
    const file=cfg.root+'\\Bank.md';
    await SF.api.writeTextFile(file,payload);
    let release,start,block=new Promise(r=>release=r),triggered=new Promise(r=>start=r);
    const prior=d.querySelector('h1'),first=b.current.path;
    SF.markdown.renderRoot=async (text,options)=>{
      if(text===payload){start();await block;}
      return original(text,options);
    };
    try {
      const opening=b.openFile(file);
      await Promise.race([triggered,sleep(12000).then(()=>{throw Error('did not start native reader');})]);
      let missing=0;
      for(let i=0;i<10;i++) {
        await next();
        if(!d.contains(prior))missing++;
      }
      info.missing=missing;
      info.empty=!d.firstChild;
      info.owner=b.current.path===first;
      info.inert=d.inert;
      release();
      await opening;await paint();
      info.arrived=b.current.path===file&&d.querySelector('h1')?.textContent.includes('Backplane')&&$$('#doc h2').length===1900;
      if(!info.arrived || (cfg.scenario==='handoffcheck'&&(missing||!info.owner||info.empty||info.inert)))throw Error('lost visible source');
      if(cfg.scenario==='handoffcheck') {
        await b.openFile(first);
        const late=cfg.root+'\\Late.md',token='EDIT_DURING_RENDER';
        await SF.api.writeTextFile(late,payload);
        block=new Promise(r=>release=r);
        triggered=new Promise(r=>start=r);
        const pending=b.openFile(late);
        await Promise.race([triggered,sleep(12000).then(()=>{throw Error('did not start second reader');})]);
        const active=d.querySelector('p');
        active.appendChild(document.createTextNode(' '+token));
        d.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:token}));
        release();
        await pending;await paint();
        info.editOwner=b.current.path===first && d.contains(active) && !d.inert;
        await b.saveNow(true);
        const saved=await SF.api.readDoc(first);
        info.escaped=saved.includes('EDIT\\_DURING\\_RENDER');
        info.editSaved=(saved.includes(token)||info.escaped) && !saved.includes('Backplane');
        info.correctDOM=d.textContent.includes(token) && !d.textContent.includes('Backplane');
        if(!info.correctDOM)throw Error('edit not present');
        await b.openFile(late);await paint();
        info.retry=b.current.path===late && d.querySelectorAll('h2').length===1900 &&
          b.tabs.filter(t=>t.path===late).length===1 && await SF.api.readDoc(late)===payload;
        if(!info.editOwner||!info.editSaved||!info.retry)throw Error('edit lost during cold tab navigation');
      }
    }finally{release();SF.markdown.renderRoot=original;}
  }
  async function reftrace(){
    const b=SF.bench,kb=b.kb,info=out.reftrace={};
    SF.dock.openPanel('kb');
    await b.setView('wysiwyg');await paint();
    const file=cfg.root+'\\Specs.md';
    const payload='# Interface\n\nFirst [@sample]\n\n## Digital\n\nExample [@spec]\n\n### Clock\n\nAnother [@Sample] and [@board]\n\n';
    await SF.api.writeTextFile(file,payload);
    const source=()=>kb.debugState().edges.filter(e=>e.id.startsWith('citation:')).map(e=>[e.from,e.to.id]).sort();
    await b.openFile(file);await paint();await sleep(120);
    info.early=source();
    info.spans=$$('#doc .sf-pandoc-cite').length;
    await sleep(550);
    info.late=source();
    if(cfg.scenario==='citeverify') {
      if(info.early.length!==3 || info.spans!==4 || JSON.stringify(info.early)!==JSON.stringify(info.late) ||
          info.late.filter(pair=>pair[0]==='heading:clock').length!==2 ||
          info.late.filter(pair=>pair[0]==='heading:digital').length!==1) throw Error('citations changed');
      await open('Atlas.md'); await sleep(450);
      if(source().length) throw Error('cross-document citations');
      await b.openFile(file);await sleep(470);
      if(JSON.stringify(source())!==JSON.stringify(info.late))throw Error('lost citation on return');
    }
  }
  async function anchorIds(){
    const b=SF.bench,info=out.headingIds={};
    const text='# I2C_SDA\n\n## ADC_CLK\n\n## ADC_CLK-2\n\n## ADC_CLK\n\n~~~sv\n## SIM\n~~~\n\n### **ADC_CLK**\n\n#### &LT;bus&GT; \u0060RST_N\u0060\n\n  ##### A_B #\n\n###### [MUX_IN](a.md)\n';
    const path=cfg.root+'\\Signals.md';
    await SF.api.writeTextFile(path,text);
    await b.setView('wysiwyg');await paint();
    await b.openFile(path);await paint();
    const rendered=Array.from($('#doc').querySelectorAll('h1,h2,h3,h4,h5,h6'),el=>el.id);
    const links=SF.links.collectHeadings(text).map(h=>h.id);
    const lines=text.split('\n'),flags=lines.map(line=>line==='## SIM');
    const health=SF.markdown.healthHeadingIds(lines,flags).map(h=>h.id);
    const src=SF.outline.collectMarkdown(text);
    const labels=src.map(h=>h.text);
    Object.assign(info,{rendered,links,health,labels,title:b.current.title});
    const payload=Array(3200).fill('## ADC_CLK\n').join('\n'),rows=payload.split('\n');
    const fence=rows.map(()=>false);
    for(let i=0;i<4;i++){
      const targets=await time('anchor.picker',()=>SF.links.collectHeadings(payload));
      const checks=await time('anchor.health',()=>SF.markdown.healthHeadingIds(rows,fence));
      if(cfg.scenario==='anchorverify'&&(targets.at(-1)?.id!=='adc_clk-3200'||checks.at(-1)?.id!=='adc_clk-3200'))throw Error('last heading');
      await paint();
    }
    if(cfg.scenario==='anchorverify'){
      if(info.title!=='I2C_SDA'||rendered.length!==8||rendered[3]!=='adc_clk-3'||labels[1]!=='ADC_CLK'||labels[4]!=='ADC_CLK'||
        JSON.stringify(links)!==JSON.stringify(rendered)||JSON.stringify(health)!==JSON.stringify(rendered))
        throw Error('hardware heading mismatch');
    }
  }
  async function catalog(){
    const b=SF.bench,N=4800,info=out.catalog={},strict=cfg.scenario==='catalogcheck';
    const check=(value,description)=>{
      if(!value)throw Error(description);
      (out.passed ||= []).push(description);
    };
    const table=i=>'| Field | Bits |\n| --- | --- |\n| DATA_'+i+' | 15:0 |\n\n^ 表 {#tab:t'+i+'} ADC channel '+i+'\n\n';
    const md='# Table Atlas\n\n'+Array.from({length:N},(_,i)=>table(i+1)).join('');
    const file=cfg.root+'\\Tables.md';
    await SF.api.writeTextFile(file,md);
    await b.setView('source');
    SF.dock.openPanel('files');
    await paint();
    const panel=$('#figures-panel'),rows=()=>$$('#fig-list .fig-item'),filter=name=>$('#fig-tabs [data-fig-filter="'+name+'"]');
    const snapshot=()=>({mounted:rows().length,elements:$('#fig-list').querySelectorAll('*').length,
      first:rows()[0]?.dataset.figIndex,last:rows().at(-1)?.dataset.figIndex,
      count:$('#fig-count').textContent});
    await time('catalog.first',async()=>{await open('Tables.md');await paint();});
    info.hidden=snapshot();
    await sleep(250);
    await time('catalog.panel',async()=>{
      SF.dock.openPanel('figures');
      await wait(()=>panel.clientHeight && rows().length,'catalog entries');
      await paint();
    });
    info.visible=snapshot();
    check(filter('table').textContent.includes(String(N)),'all rows counted');
    if(strict)check(info.hidden.mounted===0 && info.visible.mounted<80,'bounded mount');
    await frames('catalog.filters',async()=>{
      for(let i=0;i<3;i++) {
        await time('catalog.empty',async()=>{filter('image').click();await paint();});
        check(!rows().length,'empty filter');
        await time('catalog.select',async()=>{filter('table').click();await paint();});
        check(rows().length>0,'table filter');
      }
    });
    await frames('catalog.scroll',async()=>{
      for(let i=0;i<40;i++){
        panel.scrollTop=(panel.scrollHeight-panel.clientHeight)*i/39;
        await next();
      }
    });
    await paint();
    info.end=snapshot();
    const last=$('#fig-list [data-fig-index="'+(N-1)+'"]');
    check(last, 'last table reachable');
    const source=$('#source');
    await time('catalog.jump',async()=>{last.click();await paint();});
    info.position=source.selectionStart;
    info.expected=md.lastIndexOf('| Field');
    info.selection=source.value.slice(source.selectionStart,source.selectionStart+7)==='| Field';
    check(info.selection && info.position===info.expected,'selected last source line');
    check(await SF.api.readDoc(file)===md,'no source changes');
    await checkpoint('last');
    if(strict){
      const press=(target,key)=>target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
      const focusAt=i=>document.activeElement.closest('.fig-item')?.dataset.figIndex===String(i);
      const query=$('#fig-query');
      const enter=str=>{query.value=str;query.dispatchEvent(new Event('input',{bubbles:true}));};
      last.querySelector('.fig-item-body').focus();
      press(document.activeElement,'Home');await paint();
      check(focusAt(0),'Home returns focus to first row');
      press(document.activeElement,'PageDown');await paint();
      check(!focusAt(0),'PageDown selects a later row');
      press(document.activeElement,'End');await paint();
      check(focusAt(N-1),'End restores focus to unmounted row');
      const oldSize=SF.fontSize.panel();
      localStorage.setItem('sf-desk-panel-font','18');
      SF.fontSize.apply();
      await paint();await sleep(100);
      press(document.activeElement,'Home');await paint();
      press(document.activeElement,'End');await paint();
      const rect=el=>el.getBoundingClientRect();
      const pos=rect(document.activeElement),outer=rect(panel);
      check(pos.y>=outer.y && pos.bottom<=outer.bottom && focusAt(N-1),'scaled end row in view');
      const bounds=rows().map(rect).sort((a,b)=>a.y-b.y);
      check(!bounds.some((r,i)=>i && r.y<bounds[i-1].bottom-0.5),'no overlapping rows');
      localStorage.setItem('sf-desk-panel-font',String(oldSize));
      SF.fontSize.apply();await paint();
      query.focus();
      enter('ADC channel 4705');await paint();
      check(rows().length===1 && rows()[0].dataset.figIndex==='4704','filter keeps source index');
      press(query,'Enter');await paint();
      check(source.selectionStart===md.indexOf('| Field',md.indexOf('ADC channel 4704\n')),'filtered jump');
      enter('does not exist');await paint();
      check(!rows().length&&$('#figures-empty').offsetHeight,'empty query state');
      enter('');filter('all').click();await paint();
    }
    await b.openFile(cfg.root+'\\Atlas.md');await paint();
    info.reset=snapshot();
    if(strict)check(info.reset.mounted<10,'previous list released');
    await b.closeAllTabs();await measure('collect');await checkpoint('closed');
  }
  async function catalogMixed(){
    const b=SF.bench,info=out.figMixed={},strict=cfg.scenario==='figverify';
    const expect=(v,why)=>{if(!v)throw Error(why);(out.passed??=[]).push(why);};
    const text=[
      '# Atlas · 采样检查','','## 传输时序','',
      '~~~wavedrom','{"signal":[{"name":"ADC_CLK","wave":"p..."},{"name":"DATA","wave":"0.1."}]}','~~~','',
      '^ 图 {#fig:edge} ADC_CLK 有效边沿','','The next paragraph must stay here.','',
      '| Pin | Function |','| --- | --- |','| ADC_CLK | Clock |','','^ 表 {#tab:ports} 采样接口','',
      '## 状态流转','','~~~mermaid','graph LR','  idle --> sample','~~~','',
      '^ 图 {#fig:state} ADC state','','After the state chart.','',
      '| Name | Value |','| --- | --- |','| STATUS | 1 |','','^ 表 {#tab:status} 采样状态','','Tail'
    ].join('\n');
    const path=cfg.root+'\\Figures.md';
    await SF.api.writeTextFile(path,text);
    SF.dock.openPanel('figures');
    await b.setView('wysiwyg');await paint();
    await b.openFile(path);await paint();await sleep(320);
    const filter=name=>$('#fig-tabs [data-fig-filter="'+name+'"]');
    const items=()=>$$('#fig-list .fig-item');
    info.numbers=$$('#doc .sf-fig-number').map(e=>e.textContent);
    info.panel=$$('#fig-list .fig-no').map(e=>e.textContent);
    info.timing=!!filter('timing');
    await capture('catalog');
    if(strict){
      const r=$('#figures-panel').getBoundingClientRect();
      await invoke('bench_measure',{name:'shot-catalog-detail',webp:true,crop:[r.x,r.y,r.width,r.height,1.2]});
    }
    if(strict){
      expect(info.numbers.length===4 && JSON.stringify(info.numbers)===JSON.stringify(info.panel),'numbers match rendered figures');
      expect(items()[0].querySelector('.fig-item-caption').textContent==='ADC_CLK 有效边沿','plain caption title');
      filter('timing').click();await paint();
      expect(items().length===1 && items()[0].dataset.figIndex==='0','only timing diagrams');
      filter('table').click();await paint();
      expect(items().length===2,'two tables');
      items()[1].click();await paint();
      expect($('#doc .sf-fig-flash')?.dataset.sfFigLabel==='tab:status','second table in reading mode');
      filter('all').click();await paint();
      const q=$('#fig-query');
      q.value='fig:state';q.dispatchEvent(new Event('input',{bubbles:true}));
      expect(items().length===1&&items()[0].dataset.figIndex==='2','search by exact label');
      q.value='';q.dispatchEvent(new Event('input',{bubbles:true}));
    }
    await b.setView('source');await paint();
    if(strict)expect(items()[0].querySelector('.fig-no').textContent==='行 5','source-only line number');
    const ask=window.prompt;
    try{
      for(const [at,caption] of [[0,'图 {#fig:edge} Updated CLK'],[2,'图 {#fig:state} Updated STATE']]){
        window.prompt=()=>caption;
        items()[at].querySelector('.fig-item-actions button').click();
        await paint();await sleep(90);
      }
    } finally{window.prompt=ask;}
    await b.saveNow(true);
    const saved=await SF.api.readDoc(path);
    info.placement=saved===text.replace('ADC_CLK 有效边沿','Updated CLK').replace('ADC state','Updated STATE');
    if(strict) {
      expect(info.placement,'changes kept both paragraphs in place');
      await b.setView('wysiwyg');await paint();
      expect($$('#doc .sf-fig-number').length===4,'caption links kept');
      await b.openFile(cfg.root+'\\Routing.pdf');await paint();
      expect(!items().length,'cleared on media view');
    }
  }
  async function tableScan(){
    const source=Array.from({length:4000},(_,i)=>'| CLK['+i+'] | input | A'+i).join('\n');
    const fixture=[
      '~~~~markdown','~~~mermaid','graph LR','A --> B','~~~','| A | B |','| --- | --- |','~~~~',
      '','Signal | Bits',':---|---:','ADC_CLK | 1','','^ 表 {#tab:edge} 采样接口','',
      '~~~wavedrom','{"signal":[]}','~~~','','^ 图 {#fig:t} 协议','',
      '~~~~mermaid','graph TD',' B-->C','~~~~',''
    ].join('\r\n');
    out.lists=SF.markdown.parseFigures(fixture).map(f=>[f.kind,f.line,f.captionLine]);
    for(let i=0;i<4;i++){
      const items=await time('catalog.parseRows',()=>SF.markdown.parseFigures(source));
      if(items.length)throw Error('not a table');
      await paint();
    }
    if(cfg.scenario==='tablesverify'&&JSON.stringify(out.lists)!==JSON.stringify([['table',9,13],['timing',15,19],['mermaid',21,-1]]))
      throw Error('nested examples or table boundaries');
  }
  async function labelMove(){
    const b=SF.bench,api=SF.api,prompt=window.prompt,strict=cfg.scenario==='ownershiplabelscheck';
    const info=out.pdfMove={},state=()=>SF.schematicOutline.stats();
    const full=path=>cfg.root+'\\'+path.replaceAll('/','\\');
    const original='board-a/Signal.pdf',moved='board-a/Pins.pdf',code='D1440_REVIEW_42';
    const check=(val,why)=>{if(!val)throw Error(why);(out.passed??=[]).push(why);};
    const move=async(path,name,dir=false)=>{
      window.prompt=()=>name;
      try{return await b.docs.renameWorkspaceEntry(full(path),dir);}
      finally{window.prompt=prompt;}
    };
    const snapshot=async()=>{
      const read=req=>new Promise((resolve,reject)=>{
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
      });
      const db=await read(indexedDB.open('digwriter-schematic-labels'));
      try{
        const tx=db.transaction(['pages','edits','docs']);
        const [pages,edits,docs]=await Promise.all(['pages','edits','docs'].map(k=>read(tx.objectStore(k).count())));
        return {pages,edits,docs};
      } finally{db.close();}
    };
    const show=async path=>{
      if(b.current.path!==full(path))await b.openFile(full(path));
      await wait(()=>b.current.path===full(path)&&b.viewer?.getDocument()?.numPages===8,'show '+path);
      await paint();SF.dock.openPanel('outline');await paint();
      $('[data-sheet="labels"]').click();
      await wait(()=>state().ready&&!state().settling,'label metadata');
      await paint();
    };
    const scan=async()=>{
      $('#sheet-scan').click();
      await wait(()=>state().done===8&&!state().running&&!state().settling,'all eight sheets');
    };
    const search=async name=>{
      const q=$('#sheet-search');
      q.value='='+name;
      q.dispatchEvent(new Event('input',{bubbles:true}));
      await wait(()=>state().matchCount===1 && $('.sheet-jump em')?.textContent===name,'query '+name);
    };
    await show(original);await scan();await search('D1440');
    $('.sheet-row .sheet-icon').click();$('#sheet-name').value=code;$('#sheet-edit').requestSubmit();
    await wait(()=>state().edited===1,'commit original correction');
    await search(code);
    info.original=await snapshot();
    const firstSignature=await api.docSignature(full(original));
    check(info.original.edits===1 && info.original.pages===8,'precondition');
    if(strict) {
      // Exercise a schema-v1 entry created before the storage-key field,
      // plus a conflicting review at the intended destination.
      const storage=SF.schematicStore,db=await storage.open();
      let reserved,other;
      try{
        const tx=db.transaction(['edits','docs']);
        const [list,ids]=await Promise.all([storage.request(tx.objectStore('docs').getAll()),
          storage.request(tx.objectStore('edits').getAllKeys())]);
        const doc=list[0],first=ids[0];
        delete doc.pageKey;
        reserved=[storage.remap(first[0],full(original),full('board-a/Locked.pdf'),false).key,first[1],first[2]];
        other={page:first[1],slot:first[2],text:'OTHER_NOTE',kind:'ref',key:'OTHER_NOTE',hide:false};
        await storage.write(db,['docs','edits'],s=>{
          s('docs').put(doc);
          s('edits').add(other,reserved);
        });
        check(!await move(original,'Locked.pdf'),'conflicting correction refused');
        await show(original);
        check(state().done===8&&state().edited===1,'legacy catalog remains readable');
        const saved=await storage.request(db.transaction('edits').objectStore('edits').get(reserved));
        check(saved?.text===other.text && (await snapshot()).edits===2,'destination edit left intact');
        await storage.write(db,['edits'],s=>s('edits').delete(reserved));
      }finally{db.close();}
      await search(code);
      $('.sheet-row .sheet-icon').click();
      $('#sheet-name').value='DRAFT_INPUT';
      check(!await move(original,'Hold.pdf'),'unsaved correction remains attached');
      check(!$('#sheet-edit').hidden && $('#sheet-name').value==='DRAFT_INPUT' && b.current.path===full(original),'draft still visible');
      $('#sheet-dismiss').click();
      check(!await move(original,'Reserved.pdf'),'destination exists');
      await show(original);
      check(state().edited===1 && state().done===8,'old pages available after failure');
      info.failed=await snapshot();
      check(JSON.stringify(info.failed)===JSON.stringify(info.original),'reserved edits rolled back');
    }
    await time('move.drawing',()=>move(original,'Pins.pdf'));
    check(b.current.path===full(moved),'active document follows drawing');
    await show(moved);
    info.after={done:state().done,edited:state().edited,...await snapshot()};
    if(!strict){
      if(!state().done)await scan();
      info.afterRescan=state().edited;
      return;
    }
    check(info.after.done===8&&info.after.edited===1,'drawing retains correction and cache');
    check(info.after.pages===8&&info.after.edits===1&&info.after.docs===1,'no duplicate cache or stale patch');
    await search(code);
    check(await move('board-a/Reserved.pdf','Signal.pdf'),'reuse old file name');
    check(await api.docSignature(full(original))===firstSignature,'same bytes and modification time');
    await show(original);
    check(!state().done&&!state().edited,'separate cache namespace for reused path');
    await scan();await search('D1440');
    check(!state().edited,'fresh scan remains separate');
    await show(moved);await search(code);
    await time('move.directory',()=>move('board-a','board-z',true));
    check(b.current.path===full('board-z/Pins.pdf'),'active document follows directory');
    await show('board-z/Pins.pdf');
    info.directory={done:state().done,edited:state().edited,...await snapshot()};
    check(state().done===8&&state().edited===1,'directory retains cache and patch');
    check(info.directory.pages===16 && info.directory.edits===1 && info.directory.docs===2,'directory cache still single copy');
    await search(code);
    const hit=await SF.workspaceSearch.search(code,{mode:'symbol',filter:'label'});
    check(hit.total===1 && hit.files[0].matches[0].page===8 && /Pins\.pdf$/i.test(hit.files[0].path),'workspace index follows renamed file');
    await show('board-z/Signal.pdf');
    check(state().done===8 && !state().edited,'other moved document intact');
    await show('board-z/Pins.pdf');
    $('#sheet-clear').click();
    await wait(()=>state().ready&&!state().done,'cache cleared');
    check((await snapshot()).edits===1,'clear retained manual correction');
    await scan();await search(code);
    check(state().edited===1,'correction restored after fresh scan');
    await show('board-z/Signal.pdf');
    check(state().done===8 && !state().edited,'clear isolated from sibling');
    // Only the correction journal survives clearing the page cache.
    await show('board-z/Pins.pdf');
    $('#sheet-clear').click();
    await wait(()=>state().ready&&!state().done,'second cache clear');
    await move('board-z/Pins.pdf','Retained.pdf');
    await show('board-z/Retained.pdf');
    check(!state().done,'no synthetic pages');
    await scan();await search(code);
    check(state().edited===1,'uncached correction retained');
    // Continue a real partial scan under a different name.
    await open('Routing.pdf');
    await wait(()=>b.viewer?.getDocument()?.numPages===128,'128-page surface');
    $('[data-sheet="labels"]').click();
    await wait(()=>state().ready&&state().count===128,'large labels ready');
    $('#sheet-scan').click();
    await wait(()=>state().done>=4,'large labels start');
    $('#sheet-scan').click();
    await wait(()=>!state().running&&!state().settling,'large labels pause');
    const before=state().done;
    check(before>=4&&before<128,'partial page count');
    const count=(await snapshot()).pages;
    await time('move.partial',()=>move('Routing.pdf','Routes.pdf'));
    await wait(()=>b.current.path===full('Routes.pdf')&&b.viewer?.getDocument()?.numPages===128,'renamed surface');
    $('[data-sheet="labels"]').click();
    await wait(()=>state().ready&&state().count===128,'renamed large labels');
    info.partial={before,after:state().done,pagesBefore:count,pagesAfter:(await snapshot()).pages};
    check(state().done===before&&info.partial.pagesAfter===count,'partial scan reused in place');
    $('#sheet-scan').click();
    await wait(()=>state().done===128&&!state().running,'completed remainder',40000);
    check(state().total===153600,'all labels after resume');

  }
  async function crumbs(){
    const b=SF.bench,strict=cfg.scenario==='crumbverify',log=out.headroom={};
    const path=cfg.root+'\\Jump.md',root=$('#workspace');
    const md='# 控制系统\n\n'+Array.from({length:12},(_,i)=>
      '## 通道 '+i+'\n\n输入沿与寄存器的有效性。\n\n### ADC_CLK_'+i+'\n\n通道 '+i+' 的波形。\n\n'+
      Array.from({length:5},()=> '采样信号的时序关系和约束。\n\n').join('')).join('');
    await SF.api.writeTextFile(path,md);
    SF.dock.openPanel('outline');await b.setView('wysiwyg');await paint();
    await b.openFile(path);await paint();await sleep(200);
    const head=$$('#doc h2')[6],leaf=$$('#doc h3')[6],other=$$('#doc h2')[8];
    const nav=el=>$$('#toc a[data-index]').find(a=>a.textContent.includes(el===leaf?'ADC_CLK_6':'通道 6'));
    const y=el=>el.getBoundingClientRect().top;
    async function sample(name,el){
      await sleep(120);
      let stable=0,top=root.scrollTop;
      await wait(()=>{
        if(top!==root.scrollTop){top=root.scrollTop;stable=0;}else stable++;
        return stable>=9;
      },'settled scroll');
      await paint();
      const chip=$('#sticky-inner').getBoundingClientRect(),rect=el.getBoundingClientRect();
      const floor=Math.max(y(root),chip.bottom);
      const result=log[name]={gap:Math.round(rect.top-floor),visible:!!rect.height,
        inFrame:!!rect.height&&rect.top>=floor&&rect.bottom<=root.getBoundingClientRect().bottom,
        matched:$('#sticky-inner').textContent.includes(el===leaf?'ADC_CLK_6':'通道 6')};
      if(strict&&!(result.visible&&result.inFrame&&result.gap>=2))throw Error('covered target '+name);
    }
    head.scrollIntoView({block:'start',behavior:'instant'});
    await sample('native',head);
    root.scrollTo({top:0,behavior:'instant'});await paint();
    nav(head).click();await sample('outline',head);
    if(strict&&(!log.outline.matched||!log.native.matched))throw Error('current path not visible');
    other.querySelector('button').click();head.querySelector('button').click();
    await paint();
    nav(leaf).click();await sample('folded',leaf);
    if(strict){
      if(!other.closest('.sf-collapse').classList.contains('sf-collapsed'))throw Error('unrelated block opened');
      if(!log.folded.matched)throw Error('folded path');
      head.querySelector('button').click();
      if(!SF.links.jumpToId($('#doc'),leaf.id))throw Error('link absent');
      await sample('link',leaf);
      if(!log.link.matched)throw Error('link path');
      for(const scale of [11,18,13]){
        localStorage.setItem('sf-desk-panel-font',String(scale));SF.fontSize.apply();
        head.scrollIntoView({block:'start',behavior:'instant'});
        await sample('scale'+scale,head);
      }
      await open('Atlas.md');await b.openFile(path);await paint();
      if(!other.closest('.sf-collapse').classList.contains('sf-collapsed')||
         head.closest('.sf-collapse').classList.contains('sf-collapsed'))throw Error('fold state changed on return');
    }
  }
  async function navPanes(){
    const b=SF.bench,log=out.navPanes={},strict=cfg.scenario==='navcheck';
    const visible=()=>SF.dock.isPanelVisible('editor');
    const maximize=async()=>{
      SF.dock.openPanel('outline');await paint();
      if(visible())SF.dock.toggleGroupMax('outline');
      await wait(()=>!visible(),'maximized navigation');await paint();
    };
    const reset=async()=>{
      if(!visible())SF.dock.toggleGroupMax('outline');
      await paint();await sleep(240);
    };
    const assert=(v,label)=>{if(!v)throw Error('panel navigation '+label);(out.passed??=[]).push(label);};
    const PDF='Booklet.pdf';
    await open(PDF);SF.dock.openPanel('outline');await paint();
    await wait(()=>b.viewer?.getDocument()?.numPages===8 && $('#toc a[data-bk]'),'real PDF bookmark');
    const viewer=b.viewer;
    await maximize();
    $('#toc a[data-bk]').click();
    await sleep(800);await paint();
    log.bookmark={visible:visible(),page:viewer.getPage(),same:viewer===b.viewer};
    if(strict)assert(visible()&&viewer.getPage()===5&&b.viewer===viewer,'page bookmark');
    await reset();
    $('[data-sheet="labels"]').click();
    const state=()=>SF.schematicOutline.stats();
    await wait(()=>state().ready,'label database');
    $('#sheet-scan').click();await wait(()=>state().done===8&&!state().running,'eight pages');
    const q=$('#sheet-search');
    q.value='=D1440';q.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>state().matchCount===1 && $('.sheet-jump em')?.textContent==='D1440','last reference');
    await maximize();
    $('.sheet-jump').click();await sleep(850);await paint();
    const frame=$('.pdfv-jump-frame');
    const mark=frame?.getBoundingClientRect(),pane=viewer.el.getBoundingClientRect();
    const inside=mark && mark.top<pane.bottom && mark.left<pane.right && mark.bottom>pane.top && mark.right>pane.left;
    const rect=r=>r?[r.x,r.y,r.width,r.height].map(Math.round):null;
    log.geometry={target:rect(mark),viewer:rect(pane),page:rect(viewer.el.querySelector('[data-page="8"] .pdfv-canvas')?.getBoundingClientRect())};
    if(strict&&!inside)await capture('outside');
    log.reference={visible:visible(),page:viewer.getPage(),same:viewer===b.viewer,highlight:frame?.dataset.page==='8'&&frame.offsetWidth>0&&inside};
    if(strict)assert(visible()&&viewer.getPage()===8&&log.reference.highlight&&b.viewer===viewer,'highlighted reference');
    await reset();
    await open('Atlas.md');await b.setView('source');await paint();
    await maximize();
    const link=$$('#toc a[data-index]').at(-1);
    const last=$('#source').value.lastIndexOf('## ');
    link.click();await sleep(500);await paint();
    log.source={visible:visible(),position:$('#source').selectionStart,expected:last};
    if(strict)assert(visible()&&last>=0&&$('#source').selectionStart===last,'Markdown source');
  }
  async function sheetEdges(){
    await open('Atlas.pdf');
    const b=SF.bench,v=b.viewer,info=out.edges=[];
    await wait(()=>v?.getDocument()?.numPages===8 && v.el.querySelector('canvas')?.width>0,'ready');
    const scroll=v.el.querySelector('.pdfv-scroll');
    async function target(page) {
      const w=page%5===3?1224:1684;
      const tick=now();
      await v.goToDestination([page-1,{name:'FitR',left:w-100,top:520,width:25,height:10}],{schematicLabel:true});
      await wait(()=>+v.el.querySelector('.pdfv-jump-frame')?.dataset.page===page,'jump '+page);
      await paint();record('edges.hit',now()-tick);
      await sleep(340);
      const frame=v.el.querySelector('.pdfv-jump-frame')?.getBoundingClientRect(),pane=scroll.getBoundingClientRect();
      const visible=!!(frame && frame.left>=pane.left && frame.right<=pane.right &&
        frame.top>=pane.top && frame.bottom<=pane.bottom);
      info.push({page,visible,active:v.getPage(),x:Math.round(scroll.scrollLeft),width:Math.round(scroll.clientWidth),
        right:frame&&Math.round(frame.right-pane.right),mounted:v.stats().mounted});
    }
    for(const n of [8,1,7,3,6,2,8,4])await target(n);
    const before=info.at(-2);
    v.goBack();await paint();await sleep(280);
    out.edgeBack=v.getPage()===before.page && Math.abs(scroll.scrollLeft-before.x)<2;
    if(cfg.scenario==='edgeverify' && (!out.edgeBack || !info.every(r=>r.visible&&r.active===r.page&&r.mounted<=5)))throw Error('far horizontal navigation');
  }
  async function alignedSplit(){
    const b=SF.bench,info=out.alignment={},strict=cfg.scenario==='alignverify';
    const editor=$('#source'),preview=$('#preview-pane'),root=$('#workspace');
    const click=(query,n=0)=>$$(query)[n].click();
    const settle=async(ms=340)=>{await paint();await sleep(ms);await paint();};
    const check=(v,label)=>{if(strict&&!v)throw Error(label);if(v)(out.passed??=[]).push(label);};
    const text='# 接口与时钟\n\n'+Array.from({length:26},(_,i)=>{
      return '## ADC_CLK_'+i+'\n\n'+Array.from({length:6},(_,j)=>'第 '+j+' 次采样。检查 enable、adc_valid 和完整的字节计数。\n\n').join('');
    }).join('');
    const line=i=>text.slice(0,text.indexOf('## ADC_CLK_'+i+'\n')).split('\n').length-1;
    for(const id of ['Split','Source','Late'])await SF.api.writeTextFile(cfg.root+'\\'+id+'.md',text);
    function gap(selector,bar) {
      const heading=selector.getBoundingClientRect();
      return Math.round(heading.top-Math.max(root.getBoundingClientRect().top,bar.getBoundingClientRect().bottom));
    }
    const position=i=>gap($$('#doc h2')[i],$('#sticky-inner'));
    const aligned=gap=>gap>=1&&gap<=68;
    await b.setView('wysiwyg');
    await open('Split.md');await settle(150);
    await b.setView('split');await settle();
    const bar=$('#preview-pane .pane-label');
    info.first={top:Math.round(editor.scrollTop),preview:Math.round(preview.scrollTop),
      gap:gap($('#preview h1'),bar),line:+editor.editor.topLine().toFixed(2)};
    editor.editor.scrollToLine(line(8));await settle();
    info.scroll={gap:gap($$('#preview h2')[8],bar),line:+editor.editor.topLine().toFixed(2),expected:line(8)};
    editor.editor.atLine(line(8));await settle();
    await b.setView('wysiwyg');await settle(530);
    info.splitToRead=position(8);
    await b.setView('source');await settle(220);
    await open('Source.md');await settle();
    editor.editor.atLine(line(11));await settle();
    await b.setView('wysiwyg');await settle(540);
    info.coldSource=position(11);
    await b.setView('source');await settle();
    editor.editor.atLine(line(12));await settle(150);
    await b.setView('wysiwyg');await paint();
    root.scrollTo({top:0,behavior:'instant'});
    await settle(530);info.userScroll=Math.round(root.scrollTop);
    await b.setView('source');await settle();
    editor.editor.atLine(line(16));await settle(170);
    await b.setView('wysiwyg');await paint();
    await open('Late.md');await settle(540);
    info.otherScroll=Math.round(root.scrollTop);
    check(info.first.gap>=1&&info.first.top<2&&info.first.preview<2,'split first heading');
    check(aligned(info.scroll.gap),'right section below sticky label');
    check(aligned(info.splitToRead),'selection from split');
    check(aligned(info.coldSource),'selection from cold source');
    check(info.userScroll<2,'user navigation takes priority');
    check(info.otherScroll<2,'no carryover from delayed layout');
    check(await SF.api.readDoc(cfg.root+'\\Split.md')===text,'no document changes');
  }
  async function splitDrive() {
    const b=SF.bench,source=$('#source'),pane=$('#preview-pane'),info=out.pairFlow={};
    const path=cfg.root+'\\Lanes.md';
    const text=Array.from({length:210},(_,i)=>'## Channel '+i+'\n\n'+
      Array.from({length:9},(_,j)=>'Sample '+i+' / '+j+' at rising edge\n\n').join('')).join('');
    await SF.api.writeTextFile(path,text);await b.setView('split');await b.openFile(path);
    await paint();await sleep(360);
    const run=async(name,driver,output)=>{
      driver.scrollTop=0;await sleep(150);
      let positions=[],prior=output.scrollTop,backwards=0;
      await frames('pair.'+name,async()=>{
        for(let i=0;i<90;i++){
          driver.scrollTop=120+i*67;
          await next();
          const value=Math.round(output.scrollTop);
          if(value<prior-5)backwards++;
          positions.push(value);prior=value;
        }
      });
      await sleep(240);
      const last=Math.round(output.scrollTop),first=Math.round(driver.scrollTop);
      await sleep(350);
      info[name]={moved:new Set(positions).size,backwards,last,
        driverMoved:Math.abs(first-Math.round(driver.scrollTop))>1,
        outputMoved:Math.abs(last-Math.round(output.scrollTop))>1};
      driver.scrollTop=driver.scrollHeight;await sleep(220);
      const remaining=node=>Math.round(node.scrollHeight-(node.editor?.scroll||node).clientHeight-node.scrollTop);
      info[name].remaining=[remaining(driver),remaining(output)];
      info[name].end=remaining(output)<3;
      driver.scrollTop=0;await sleep(220);
      info[name].start=output.scrollTop<2;
      if(cfg.scenario==='pairverify' && !(info[name].moved>=72 && backwards<=2 &&
        !info[name].driverMoved&&!info[name].outputMoved&&info[name].end&&info[name].start))
        throw Error('linked scrolling '+name);
    };
    await run('source',source,pane);
    await run('preview',pane,source);
  }
  async function circuitAnalysis(){
    const b=SF.bench,api=SF.api,model=SF.circuitLab,strict=cfg.scenario==='circuitverify';
    const status=out.netlist={},file=cfg.root+'\\Stress.cir';
    const nets=['$ 1 0.000005 10 50 3.3 50 5e-11','v 80 320 80 80 0 0 40 3.3 0 0 0.5',
      'w 80 80 256 80 0','g 80 320 80 368 0','w 80 320 256 320 0',
      ...Array(3196).fill('r 256 80 256 320 0 10000000'),
      'x 150 48 250 51 4 14 STRESS_TEST','r 256 80 256 320 0 330000'].join('\n')+'\n';
    await api.writeTextFile(file,nets);
    await b.openFile(file);
    await wait(()=>model.ready(),'full CircuitJS design',45000);
    const sim=$('#circuit-lab-frame').contentWindow.CircuitJS1;
    sim.setSimRunning(true);await sleep(450);
    status.expected=sim.getElements().length;
    const actual=await time('circuit.snapshot',()=>model.analysis());
    status.actual=actual.elements.length;
    status.errors=actual.elements.filter(e=>e.error).length;
    status.label=actual.elements.at(-2)?.type;
    status.running=actual.running;
    status.engine=sim.isRunning();
    status.last=actual.elements.at(-1)?.type||'';
    status.finalCurrent=actual.elements.at(-1)?.current;
    if(strict) {
      if(status.expected!==3202 || status.actual!==status.expected || !status.running || !status.engine ||
         status.last!=='ResistorElm'||Math.abs(status.finalCurrent-.00001)>1e-9) throw Error('incomplete analysis');
      if(!actual.elements.at(-2)?.type)throw Error('missing text label');
      await time('circuit.export',async()=>{
        $$('#menubar .mb-btn').find(e=>e.textContent.startsWith('文件')).click();
        const button=$('.mb-pop.open [data-item="export-circuit"]');
        if (!button || button.disabled)throw Error('analysis command unavailable');
        button.click();
        await wait(()=>$('#toast')?.textContent.includes('分析数据已写入'),'analysis wrote to disk');
      });
      const data=JSON.parse(await api.readOptionalText(cfg.root+'\\Stress.analysis.json'));
      if(data.elements.length!==status.expected||!data.running||data.elements.at(-1).type!==status.last)throw Error('missing full disk output');
      sim.setSimRunning(false);
      if(model.analysis().running)throw Error('paused state');
      if(await api.readOptionalText(file)!==nets)throw Error('original changed');
      status.verified=true;
    }
  }
  async function reviewPatch(){
    const strict=cfg.scenario==='patchcheck',log=out.diffReview={};
    const check=(ok,label)=>{if(!ok)throw Error(label);(out.passed??=[]).push(label);};
    const visible=()=>!$('#git-diff-modal').classList.contains('hidden');
    const text=$('#git-diff-body'),name='bus[31].tsv';
    SF.dock.openPanel('git');await paint();
    const entry=()=>$('#git-changes .git-check-file[data-path="'+name+'"]');
    await wait(()=>entry() && $('#git-log .git-commit'),'local changes and history');
    const selected=entry().parentElement.querySelector('.git-file');
    const expected=await SF.api.gitDiff(name,false);
    let copied='';
    if(strict)Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async value=>{copied=value;}
    }});
    const copy=async()=>{
      copied='';
      $('#git-patch-copy').click();
      await wait(()=>copied,'copied patch');
      const result=copied;copied='';
      return result;
    };
    await measure('collect');await checkpoint('before');
    for(const kind of ['working','history']){
      if(kind==='history')$('#git-log').closest('details').open=true;
      await frames('patch.'+kind,async()=>{
        await time('patch.'+kind,async()=>{
          (kind==='working'?selected:$('#git-log .git-commit')).click();
          await wait(()=>visible()&&!text.hasAttribute('aria-busy')&&
            (strict?text.querySelector('.cm-content'):text.textContent.startsWith('diff --git ')),'Git patch');
          await paint();
        });
      });
      await sleep(200);
      const raw=strict?await copy():text.textContent,tag=kind==='working'?'R2':'R1';
      const item=log[kind]={size:new TextEncoder().encode(raw).length,count:(raw.match(/^@@ /gm)||[]).length,
        tail:raw.includes('BUS_48000\t'+tag),truncated:raw.includes('diff 已截断'),
        children:text.querySelectorAll('*').length};
      await checkpoint(kind);
      if(strict){
        check(item.tail&&!item.truncated&&item.count===4000,'all '+kind+' hunks');
        const content=text.querySelector('.cm-content'),scroll=text.querySelector('.cm-scroller');
        const lines=()=>text.querySelectorAll('.cm-line').length;
        check($('#git-patch-count').textContent.replaceAll(',','').endsWith('4000'),'correct hunk count');
        check(lines()>0&&lines()<200,'bounded visible rows');
        const original=kind==='working'?expected:await SF.api.gitShow((await SF.api.gitLog(2,false))[0].hash);
        check(raw===original,'complete unmodified patch');
        check(text.querySelector('.dw-patch-add') && text.querySelector('.dw-patch-del'),'both kinds marked');
        const key=(k,code,extra={})=>content.dispatchEvent(new KeyboardEvent('keydown',
          {key:k,keyCode:code,which:code,bubbles:true,cancelable:true,...extra}));
        content.focus();
        key('a',65,{ctrlKey:true});await paint();
        const data=new DataTransfer();
        content.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true}));
        check(data.getData('text/plain')===raw,'lossless selection through virtual rows');
        $('#git-patch-prev').click();await paint();await sleep(200);
        check(scroll.scrollTop>scroll.scrollHeight*.99&&text.textContent.includes('BUS_48000'),'navigate to last hunk');
        key('F7',118);await paint();await sleep(200);
        check(scroll.scrollTop<scroll.clientHeight&&text.textContent.includes('BUS_00012'),'navigate to first hunk');
        const jump=$('#git-patch-number');
        jump.focus();jump.value='2375';
        jump.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
        await paint();await sleep(160);
        check(text.textContent.includes('BUS_28500')&&jump.value==='2375','jump to block 2375');
        await frames('patch.scroll',async()=>{
          for(let i=0;i<=36;i++){scroll.scrollTop=i*(scroll.scrollHeight-scroll.clientHeight)/36;await next();}
        });
        check(await copy()===raw && lines()<200,'scroll retains raw text');
        check(jump.value==='4000','scroll position follows last visible hunk');
      }
      $('#git-diff-close').click();await paint();
      item.retainedChars=text.textContent.length;
      if(strict)check(!item.retainedChars&&!text.childElementCount,'release on close');
    }
    if(strict){
      const originalDiff=SF.api.gitDiff;
      let release;
      const gate=new Promise(resolve=>release=resolve);
      try {
        SF.api.gitDiff=()=>gate;
        selected.click();
        check(visible()&&text.getAttribute('aria-busy')==='true'&&$('#git-patch-copy').disabled,'immediate pending state');
        $('#git-diff-close').click();
        release('late result');
        await paint();await sleep(100);
        check(!visible()&&!text.textContent&&!$('#git-diff-title').textContent,'ignore result after close');
      }finally {release('');SF.api.gitDiff=originalDiff;}
    }
    await measure('collect');await checkpoint('after');
  }
  async function patchMemory(){
    const sample=out.patchCycles=[],weak=[];
    SF.dock.openPanel('git');await paint();
    const button=()=>$('#git-changes .git-check-file[data-path="bus[31].tsv"]')?.parentElement?.querySelector('.git-file');
    await wait(()=>button()&&$('#git-log .git-commit'),'review fixture');
    const body=$('#git-diff-body');
    for(let i=0;i<12;i++){
      if(i%2)$('#git-log').closest('details').open=true;
      (i%2?$('#git-log .git-commit'):button()).click();
      await wait(()=>$('.git-diff-body .cm-content')&&$('.dw-patch-add'),'diff renderer');
      await paint();
      weak.push(new WeakRef(body.querySelector('.cm-editor')));
      let inner=body.querySelector('.cm-scroller');
      inner.scrollTop=inner.scrollHeight;
      inner=null;
      await paint();await sleep(100);
      if(!body.textContent.includes('BUS_48000'))throw Error('last block missing');
      $('#git-diff-close').click();await paint();
      if(body.childNodes.length)throw Error('view left attached');
      if((i+1)%3===0){
        await sleep(350);await measure('collect');await sleep(90);await measure('collect');
        const state=await measure('dom'),mem=await measure('heap');
        sample.push({iteration:i+1,nodes:state.nodes,heap:mem.usedSize,views:weak.filter(ref=>ref.deref()).length});
      }
    }
  }
  // A deterministic, valid PDF with one large uncompressed stream. Each
  // repeated blob references the same backing store. No project file is read.
  function importPdf(mib=130) {
    const offsets=['0000000000 65535 f \n'];
    const fragments=[];
    let size=0;
    const write=chunk=>{
      fragments.push(chunk);
      size+=typeof chunk==='string'?chunk.length:chunk.size;
    };
    const object=(id,...chunks)=>{
      offsets.push(String(size).padStart(10,'0')+' 00000 n \n');
      write(id+' 0 obj\n');
      chunks.forEach(write);
      write('\nendobj\n');
    };
    write('%PDF-1.5\n');
    object(1,'<< /Type /Catalog /Pages 2 0 R >>');
    object(2,'<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
    object(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>');
    const text='BT /F 16 Tf 48 700 Td (ADC_CLK     /     Packet 130) Tj ET\n';
    object(4,'<< /Length '+text.length+' >>\nstream\n'+text+'endstream');
    object(5,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const block=new Blob([Uint8Array.from({length:1048576},(_,i)=>i*37+Math.floor(i/8192))]);
    object(6,'<< /Length '+mib*block.size+' >>\nstream\n',...Array(mib).fill(block),'\nendstream');
    const at=size;
    write('xref\n0 7\n'+offsets.join('')+'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+at+'\n%%EOF\n');
    return new File(fragments,'Capture 目录.pdf',{type:'application/pdf'});
  }
  async function importDesk() {
    const b=SF.bench,api=SF.api,original=SF.toast;
    const old=cfg.scenario==='importbefore',timed=cfg.scenario==='importdesk'||old;
    const trace=out.incoming={checks:0};
    const check=(value,why)=>{if(!value)throw Error(why);trace.checks++;};
    const drop=(files,where=document)=>{
      const payload=new DataTransfer();
      for(const f of files)payload.items.add(f);
      const event=new DragEvent('drop',{dataTransfer:payload,bubbles:true,cancelable:true});
      where.dispatchEvent(event);
      check(event.defaultPrevented,'file drop accepted by document');
    };
    const list=async()=>new Set((await api.listDir(cfg.root)).map(r=>r.name));
    const path=name=>cfg.root+'\\'+name;
    const file=importPdf(),bin=new File([file.slice(0,24*1024*1024+257)],'Transfer Δ.bin');
    trace.pdfBytes=file.size;
    trace.binaryBytes=bin.size;
    const messages=[];
    SF.toast=function(s,...args){messages.push(String(s));return original.call(this,s,...args);};
    async function send(files) {
      messages.length=0;
      drop(files);
      await wait(()=>messages.some(s=>/^(已导入|部分未导入|导入失败|已取消导入)/.test(s)),'import settled',120000);
      await paint();
      return messages.some(s=>s.startsWith('已导入'));
    }
    // Compare against the exact supplied bytes using streams, after timing.
    async function verify(source,name=source.name) {
      const response=await fetch(api.convertFileSrc(path(name)));
      check(response.ok,'open imported bytes');
      const reader=response.body.getReader();
      let pos=0;
      for(;;) {
        const chunk=await reader.read();
        if(chunk.done)break;
        const span=source.slice(pos,pos+chunk.value.length);
        const input=new Uint8Array(await span.arrayBuffer());
        if(input.length!==chunk.value.length)throw Error('size changed');
        for(let i=0;i<input.length;i++)if(input[i]!==chunk.value[i])throw Error('mismatch at '+(pos+i));
        pos+=chunk.value.length;
      }
      check(pos===source.size,'all bytes including end');
    }
    try {
      if(timed) {
        await frames('drop24',async()=>{
          check(await time('drop24.copy',()=>send([bin])),'24 MiB import');
        });
        await checkpoint('copied');
        await verify(bin);
        await frames('drop130',async()=>{
          trace.direct=await time('drop130.copy',()=>send([file]));
        });
        check(trace.direct!==old,'130 MiB direct import result');
        check((await list()).has(file.name)===trace.direct,'direct file status');
        if(trace.direct) {
          await wait(()=>$('.viewer-pdf-layer:not(.hidden) .pdfv-canvas')?.width>20,'render imported PDF');
          check(b.current.path===path(file.name),'opened imported page');
          await verify(file);
          await b.closeTab(path(file.name));
        } else check(messages.some(s=>s.includes('128 MB')),'reported size restriction');
        await open('Atlas.md');await b.setView('wysiwyg');await paint();
        drop([file],$('#doc'));
        await wait(()=>b.current.temp&&b.current.kind==='pdf','temporary PDF');
        const temp=b.current.path;
        messages.length=0;
        const closed=b.closeTab(temp);
        await wait(()=>!$('#temp-import-editor').classList.contains('hidden'),'add temporary');
        await time('temp130.copy',async()=>{$('#temp-import-add').click();await closed;await paint();});
        trace.temporary=!b.findTab(temp);
        check(trace.temporary!==old,'temporary tab closing');
        if(trace.temporary) {
          check((await list()).has('Capture 目录 (2).pdf'),'new unique name');
          await verify(file,'Capture 目录 (2).pdf');
        } else check(messages.some(s=>s.includes('128 MB')),'temporary size warning');
      } else {
        const begin=(name,size)=>api.beginFileImport(cfg.root,name,size);
        const raw=text=>new TextEncoder().encode(text).buffer;
        const rejects=async(promise,label)=>{
          let failed=false;
          try {await promise;}catch {failed=true;}
          check(failed,label);
        };
        const textFile=name=>api.readTextFile(path(name));
        const legacy=await api.importFileBytes(cfg.root,'bridge.txt',btoa('Legacy'));
        check(SF.basename(legacy)==='bridge.txt' && await textFile('bridge.txt')==='Legacy','plugin compatibility');
        const [a,c]=await Promise.all([begin('bridge.txt',1),begin('bridge.txt',1)]);
        await Promise.all([api.appendFileImport(a,0,raw('A')),api.appendFileImport(c,0,raw('C'))]);
        const [aa,cc]=await Promise.all([api.finishFileImport(a),api.finishFileImport(c)]);
        check(aa!==cc && await api.readTextFile(aa)==='A' && await api.readTextFile(cc)==='C','concurrent import');
        check(await textFile('bridge.txt')==='Legacy','no overwrite');
        const bad=await begin('wrong.txt',6);
        await rejects(api.appendFileImport(bad,1,raw('X')),'offset check');
        await rejects(api.finishFileImport(bad),'wrong index discarded');
        const short=await begin('short.txt',10);
        await api.appendFileImport(short,0,raw('ABC'));
        await rejects(api.finishFileImport(short),'partial rejected');
        check(!(await list()).has('short.txt') && !(await list()).has('wrong.txt'),'no partial targets');
        const reset=await begin('old.txt',3);
        await api.appendFileImport(reset,0,raw('ABC'));
        try {
          await api.setWorkspace(path('Channels'));
          await rejects(api.finishFileImport(reset),'workspace changed');
          await rejects(begin('outside.txt',1),'no cross-workspace start');
        } finally {await api.setWorkspace(cfg.root);}
        check(!(await list()).has('old.txt'),'no cross-workspace publication');
        // Hold one acknowledgement after the real native write. Do not let
        // file size or scheduler differences decide the cancellation race.
        const hold=()=>{
          const append=api.appendFileImport;
          let release,hit=0;
          const gate=new Promise(r=>{release=r;});
          api.appendFileImport=async(...args)=>{
            const count=await append(...args);
            hit++;
            await gate;
            return count;
          };
          return {entered:()=>hit,done:()=>{api.appendFileImport=append;release();}};
        };
        const token=hold();
        const copying=send([bin,new File(['later'],'queued.txt')]);
        try {
          await wait(token.entered,'first write');
          SF.jobs.open();
          await wait(()=>$('.job-actions [aria-label^="取消 "]'),'import cancellation');
          check(SF.jobs.list(true).some(t=>t.title==='文件导入'&&t.active()),'visible progress');
          $('.job-actions [aria-label^="取消 "]').click();
          $('.job-popover').hidePopover();
        } finally {token.done();}
        check(!(await copying) && token.entered()===1,'cancel after one chunk');
        const items=await list();
        check(!items.has(bin.name)&&!items.has('queued.txt')&&!SF.fileImport.pending()&&!SF.jobs.list(true).some(t=>t.title==='文件导入'&&t.active()),'cancel current batch');
        const payload=new File([Uint8Array.of(239,187,191),'# Demo\r\n\r\nTiming\r\n'],'原文.md');
        check(await send([new File([],'empty.bin'),payload]),'empty and UTF8 files');
        await verify(payload);
        await verify(new File([],'empty.bin'));
        await open('Atlas.md');await b.setView('wysiwyg');await paint();
        drop([new File(['# Live\n\n'], '临时.md')],$('#doc'));
        await wait(()=>b.current.temp && b.current.kind==='md','temporary Markdown');
        await b.setView('source');await paint();
        const temp=b.current.path,source=$('#source');
        const edit=value=>{
          const pos=source.value.length;
          source.setRangeText(value,pos,pos,'end');
          source.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));
        };
        edit('before');await paint();
        const gate=hold();
        const closing=b.closeTab(temp);
        try {
          await wait(()=>!$('#temp-import-editor').classList.contains('hidden'),'temp edit dialog');
          $('#temp-import-add').click();
          await wait(gate.entered,'pending commit');
          edit(' after');await paint();
        } finally {gate.done();}
        await closing;
        check(b.current.temp && b.findTab(temp) && source.value.includes('before after'),'keep newer edits');
        check(!(await list()).has('临时.md'),'cancel older snapshot');
        const retry=hold();
        const closed=b.closeTab(temp);
        try {
          await wait(()=>!$('#temp-import-editor').classList.contains('hidden'),'temp retry dialog');
          $('#temp-import-add').click();
          await wait(retry.entered,'retry progress');
          await b.closeTab(path('Atlas.md'));
        } finally {retry.done();}
        await closed;
        check(!b.findTab(temp)&&!b.findTab(path('Atlas.md')),'close still targets the same tab');
        check((await textFile('临时.md')).includes('before after'),'saved exact newer version');
        check(!SF.fileImport.pending(),'queue drained');
      }
      await checkpoint('imported');
    } finally {SF.toast=original;}
  }

  async function termRapid() {
    const t=SF.terminal,stats=out.rapid={opened:0,closed:0,restored:0};
    const list=uid=>$$('.tt-close').find(el=>el.dataset.close===uid);
    const base=await t.openLocal('cmd');
    try {
      await wait(()=>list(base.uid),'baseline term');
      for(let i=0;i<24;i++) {
        const start=now();
        const entry=await t.openLocal('cmd');
        const ready=now();
        stats.opened++;
        record('fastpty.create',ready-start);
        if(!list(entry.uid)||t.count()!==2)throw Error('fresh tab missing');
        const delay=[0,8,18,32][i%4];
        if(delay)await sleep(delay);
        const close=now();
        list(entry.uid).click();
        record('fastpty.lifetime',close-ready);
        await wait(()=>entry.disposed && t.count()===1,'fresh tab disposed',4000);
        stats.closed++;
        await paint();
        record('fastpty.closed',now()-close);
        if(t.activeTerm()!==base || !list(base.uid))throw Error('original term lost');
        stats.restored++;
      }
      base.term.input('echo READY-%COMSPEC%\r');
      await wait(()=>{
        const buf=base.term.buffer.active;
        for(let i=0;i<buf.length;i++) {
          const text=buf.getLine(i)?.translateToString(true)||'';
          if(text.includes('READY-')&&/cmd\.exe/i.test(text))return true;
        }
        return false;
      },'surviving shell response');
    } finally {
      list(base.uid)?.click();
      await wait(()=>t.count()===0,'close remaining terminal');
      await paint();
    }
  }

  // Warm-up via Atlas would hide a native stall during initial references
  // migration. Open the manual as the first document and interact immediately.
  async function graphGesture() {
    const kb=SF.bench.kb, states=out.graphSwitch=[];
    out.profile=observed;
    const snap=name=>states.push({name,ms:elapsed(),visible:SF.dock.isPanelVisible('kb'),...kb.perfStats()});
    const input=(name,x,y)=>invoke('bench_measure',{name,point:[x,y]});
    const click=async selector=>{
      const el=$(selector), r=el?.getBoundingClientRect();
      if (!r?.width || !r.height || !el.contains(document.elementFromPoint(r.x+r.width*.5,r.y+r.height*.5)))
        throw Error('Unavailable graph control '+selector);
      await input('mousePressed',r.x+r.width*.5,r.y+r.height*.5);
      await input('mouseReleased',r.x+r.width*.5,r.y+r.height*.5);
    };
    const lens=$('.ge-canvas');
    const activity=out.activity={};
    for(const name of ['pointerdown','pointermove','pointerup','gotpointercapture','lostpointercapture']) {
      lens.addEventListener(name,event=>{if(event.isTrusted)activity[name]=(activity[name]||0)+1;});
    }
    const pan=async steps=>{
      const r=lens.getBoundingClientRect();
      const x=r.left+r.width*.39,y=r.top+r.height*.35;
      if(!r.width || document.elementFromPoint(x,y)!==lens) throw Error('Overview unavailable');
      const before=activity.pointerup||0;
      await time('pan.start',()=>input('mousePressed',x,y));
      for(let i=0;i<steps;i++) {
        await time('pan.step',async()=>{
          await input('mouseMoved',x+Math.min(r.width*.23,90)*(i+1)/steps,y+Math.cos(i*.26)*Math.min(15,r.height*.06));
          await next();
        });
      }
      if (lens.style.cursor!=='grabbing') throw Error('View did not move');
      await input('mouseReleased',x+Math.min(r.width*.23,90),y);
      await paint();
      if(activity.pointerup!==before+1 || !activity.gotpointercapture) throw Error('Pointer capture failed');
    };
    await wait(()=>SF.dock.isPanelVisible('kb') && lens?.offsetWidth,'overview');
    const boot=SF.api.refsBootstrap;
    out.refs=[];
    SF.api.refsBootstrap=async(...args)=>{
      const event={start:elapsed()};
      out.refs.push(event);
      const result=await boot(...args);
      event.end=elapsed();
      event.rows=result.items;
      event.migration=result.migration?.ran;
      return result;
    };
    let active=true;
    const pulse=(async()=>{
      while(active) {
        await time('native',()=>invoke('workspace_root'));
        await sleep(35);
      }
    })();
    try {
      snap('start');
      await time('first',()=>open('docs\\example\\SpaceFibre-ECSS-E-ST-50-11C-中文版.md'));
      snap('opened');
      // Do not call checkpoint() between open and the first gesture. It
      // shares the window thread and would wait out a native stall.
      if(cfg.scenario.endsWith('canvas')) {
        await time('first.canvas',async()=>{
          await click('.ge-tabs [data-mode="full"]');
          await wait(()=>$('#kb-canvas')?.offsetWidth && kb.perfStats().mode!=='overview','canvas entered',5000);
          await paint();
        });
        snap('first-canvas');
        await click('.ge-tabs [data-mode="lens"]');
        await wait(()=>lens.offsetWidth && kb.perfStats().mode==='overview','overview restored',5000);
        await paint();
      }
      await frames('pan',()=>pan(24));
      await wait(()=>kb.perfStats().nodes>20,'manual graph');
      snap('panned');
      await checkpoint('panned');
      for(let i=0;i<3;i++) {
        await time('canvas',async()=>{
          await click('.ge-tabs [data-mode="full"]');
          await wait(()=>$('#kb-canvas')?.offsetWidth && kb.perfStats().mode!=='overview','canvas active',5000);
          await paint();
        });
        snap('canvas-'+i);
        await frames('canvas',async()=>sleep(450));
        if(i===0 && cfg.scenario==='graphswitchscene') {
          const canvas=$('#kb-canvas');
          const view=()=>canvas.getBoundingClientRect();
          const footer=$('.kb-summary')?.getBoundingClientRect();
          if(footer){
            const legend=$('#kb-edge-legend').getBoundingClientRect(),status=$('#kb-status').getBoundingClientRect();
            if(footer.top<view().bottom-1 || legend.right>status.left+1) throw Error('Legend obscures diagram or status');
            out.summary=[footer.width,footer.height,legend.width,status.width];
          }
          const shot=async name=>{
            await paint();const r=$('#kb-panel').getBoundingClientRect();
            await invoke('bench_measure',{name:'shot-'+name,crop:[r.x,r.y,r.width,r.height,1]});
          };
          await shot('detail');
          const costs=out.drawCosts=[];
          await frames('field',async()=>{
            for(let f=0;f<165;f++) {
              await next();costs.push(+kb.perfStats().drawMs.toFixed(3));
              if(f>=84 && f<112) {
                const r=view();
                canvas.dispatchEvent(new WheelEvent('wheel',{clientX:r.x+r.width/2,clientY:r.y+r.height/2,
                  bubbles:true,cancelable:true,deltaY:f<98?-97:97}));
              }
              if(f===97)await shot('detail-zoom');
            }
          });
          snap('settled');
          if($('#btn-kb-settings')) {
            $('#btn-kb-settings').click();await paint();
            const section=$('#kb-static').closest('.settings-section');
            if(section.hidden || !section.offsetWidth) throw Error('Graph settings did not open');
            $('#settings-close').click();await paint();
            SF.dock.openPanel('git');await paint();await sleep(100);
            if(kb.isVisible() || kb.perfStats().field)throw Error('Hidden canvas still animates');
            SF.dock.openPanel('kb');await paint();await sleep(100);
            if(!kb.isVisible() || !kb.perfStats().field)throw Error('Restored canvas failed to resume');
            out.pauseResume=true;
          }
        }
        await time('overview',async()=>{
          await click('.ge-tabs [data-mode="lens"]');
          await wait(()=>lens.offsetWidth && kb.perfStats().mode==='overview','overview active',5000);
          await paint();
        });
        snap('overview-'+i);
        await frames('pan',()=>pan(20));
      }
      out.auto=out.refs.length;
      await time('references',()=>SF.refs.ensureLoaded());
      if(!SF.refs.items().some(v=>v.note?.includes('.refs.json'))) throw Error('Legacy reference was lost');
      if(cfg.scenario==='graphswitchbusy') {
        await measure('hold-library');
        const t=now();
        let settled=false;
        const activeLoad=SF.refs.ensureLoaded(true).finally(()=>{settled=true;});
        await wait(()=>out.refs.length===2,'blocked database call');
        await pan(8);
        await click('.ge-tabs [data-mode="full"]');
        await wait(()=>kb.perfStats().mode!=='overview','canvas during lock');
        await paint();
        out.duringWrite={responded:+(now()-t).toFixed(2),stillWaiting:!settled,field:kb.perfStats().field};
        await activeLoad;
        out.duringWrite.loaded=+(now()-t).toFixed(2);
        if(!out.duringWrite.stillWaiting || !out.duringWrite.field ||
            out.duringWrite.loaded<1750 || SF.refs.lastError() || SF.refs.items().length!==1)
          throw Error('Window could not interact during reference write '+JSON.stringify(out.duringWrite));
        await click('.ge-tabs [data-mode="lens"]');
        await wait(()=>kb.perfStats().mode==='overview','return after lock');
      }
      snap('done');
      await checkpoint('returned');
    } finally {
      active=false;
      await pulse;
    }
  }
  async function graphSwitch() {
    const kb=SF.bench.kb;
    out.profile=observed;
    const tab=id=>$('.dv-tab[data-tab-panel-id="'+id+'"]');
    const states=out.graphSwitch=[];
    const snap=name=>states.push({name,ms:elapsed(),visible:SF.dock.isPanelVisible('kb'),hasSize:kb.isVisible(),...kb.perfStats()});
    const click=id=>{
      const el=tab(id);
      if(!el?.offsetWidth) throw Error('missing panel '+id);
      const r=el.getBoundingClientRect();
      for (const type of ['pointerdown','mousedown','pointerup','mouseup','click']) {
        const C=type.startsWith('pointer')?PointerEvent:MouseEvent;
        el.dispatchEvent(new C(type,{bubbles:true,cancelable:true,clientX:r.left+12,clientY:r.top+9,view:window,
          button:0,buttons:type.endsWith('down')?1:0,pointerId:1,pointerType:'mouse',isPrimary:true}));
      }
    };
    SF.dock.openPanel('git');
    await SF.bench.setView('wysiwyg');
    await paint();await sleep(300);
    snap('hidden');
    await checkpoint('preopen');
    await time('doc',()=>open('docs\\example\\SpaceFibre-ECSS-E-ST-50-11C-中文版.md'));
    snap('document');await checkpoint('loaded');
    await wait(()=>kb.perfStats().nodes>20,'manual graph');
    await sleep(1000);snap('ready');
    await checkpoint('before-click');
    await frames('switch',async()=>{
      for(let i=0;i<4;i++) {
        await time('show',async()=>{click('kb');await wait(()=>SF.dock.isPanelVisible('kb'),'KB visible',3000);await paint();});
        snap('show-'+i);await checkpoint('shown-'+i);
        await sleep(i?300:1600);snap('steady-'+i);
        await time('hide',async()=>{click('git');await wait(()=>!SF.dock.isPanelVisible('kb'),'KB hidden',3000);await paint();});
        snap('hide-'+i);await sleep(250);
      }
    });
    await checkpoint('switched');
  }

  async function pdfTargets() {
    const baseline=cfg.scenario==='pdftargetbefore';
    const results=out.targets=[];
    const labels=['U2','R1403','R47','GND','ADC_CLK','C1','TP93','U7'];
    await open('Targets.pdf');
    SF.dock.openPanel('outline');
    const v=SF.bench.viewer, sheet=SF.schematicOutline;
    await wait(()=>v?.getDocument()?.numPages===labels.length && $$('#toc a[data-bk]').length===labels.length,'bookmark list');
    const shell=n=>v.el.querySelector('.pdfv-page[data-page="'+n+'"]');
    const local=r=>[r.x,r.y,r.width,r.height].map(v=>+v.toFixed(1));
    // Read pixels from the PDF bitmap, never the overlay or its text layer.
    // This catches a shared coordinate conversion error in extraction and hit boxes.
    function ink(n) {
      const canvas=shell(n)?.querySelector('.pdfv-canvas');
      if(!canvas?.width || !canvas.height)return null;
      const r=canvas.getBoundingClientRect(), w=canvas.width,h=canvas.height;
      if(!r.width||!r.height) return null;
      const {data}=canvas.getContext('2d').getImageData(0,0,w,h);
      let x0=w,y0=h,x1=-1,y1=-1;
      for(let i=0;i<data.length;i+=4) {
        if(data[i]<100 || data[i]-data[i+1]<55 || data[i]-data[i+2]<55 || data[i+3]<80) continue;
        const x=i/4%w,y=(i/4/w)|0;
        x0=Math.min(x0,x);x1=Math.max(x1,x+1);
        y0=Math.min(y0,y);y1=Math.max(y1,y+1);
      }
      return x1<0?null:new DOMRect(r.x+x0*r.width/w,r.y+y0*r.height/h,(x1-x0)*r.width/w,(y1-y0)*r.height/h);
    }
    async function verify(n,origin) {
      const frame=()=>v.el.querySelector('.pdfv-jump-frame[data-page="'+n+'"]');
      await wait(()=>v.getPage()===n && shell(n)?.querySelector('.pdfv-canvas') && (n===8||frame()),'jump '+n,5500);
      await paint();await sleep(135);
      const box=frame()?.getBoundingClientRect(),target=ink(n);
      const item={n,origin,scale:v.getScale(),box:box?local(box):null,ink:target?local(target):null};
      results.push(item);
      if(n===8) {item.ok=!box&&!target;return;}
      if(!target || !box) throw Error('Missing test glyph or overlay '+origin+' '+n);
      const view=v.el.querySelector('.pdfv-scroll').getBoundingClientRect();
      item.delta=[target.left-box.left,target.top-box.top,box.right-target.right,box.bottom-target.bottom].map(d=>+d.toFixed(1));
      item.ok=item.delta.every(d=>d>=-2.5 && d<Math.max(12,Math.min(target.width,target.height)*.25)) &&
        target.left>=view.left-1 && target.right<=view.right+1 && target.top>=view.top-1 && target.bottom<=view.bottom+1;
    }
    out.outline=await v.getOutline();
    if(!baseline && Math.abs(out.outline[4].dest[1].zoom-1.65)>.0001)throw Error('XYZ percentage is not a scale');
    for(let i=0;i<labels.length;i++) {
      const link=$$('#toc a[data-bk]').find(a=>a.textContent===labels[i]);
      if(!link) throw Error('Missing bookmark '+labels[i]);
      link.click();
      await verify(i+1,'bookmark');
      if(i===0||i===4||i===6)await checkpoint('bookmark-'+(i+1));
    }
    $('[data-sheet="labels"]').click();
    await wait(()=>sheet.stats().ready,'labels available');
    $('#sheet-scan').click();
    await wait(()=>sheet.stats().done===8,'scan');
    const q=$('#sheet-search');
    for(const n of [1,2,3,5,6,7]){
      q.value='='+labels[n-1];q.dispatchEvent(new Event('input',{bubbles:true}));
      await wait(()=>!$('#sheet-results').inert && $('.sheet-jump em')?.textContent===labels[n-1],'query '+labels[n-1]);
      $('.sheet-jump').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:n===3}));
      await verify(n,n===3?'shift':'index');
    }
    if(!baseline) {
      q.value='=GND';q.dispatchEvent(new Event('input',{bubbles:true}));
      const copies=()=>$$('.sheet-row[data-id^="4/"] .sheet-jump');
      await wait(()=>!$('#sheet-results').inert && copies().length===2,'two GNDs on page 4');
      copies()[1].click();
      await verify(4,'duplicate');
      q.value='=R47';q.dispatchEvent(new Event('input',{bubbles:true}));
      await wait(()=>!$('#sheet-results').inert && $('.sheet-jump em')?.textContent==='R47','edit R47');
      $('.sheet-row .sheet-icon').click();
      $('#sheet-name').value='R47_REVIEW';
      $('#sheet-edit').requestSubmit();
      await wait(()=>sheet.stats().edited===1,'revised');
      q.value='=R47_REVIEW';q.dispatchEvent(new Event('input',{bubbles:true}));
      await wait(()=>!$('#sheet-results').inert && $('.sheet-jump em')?.textContent==='R47_REVIEW','edited caption');
      $('.sheet-jump').click();
      await verify(3,'corrected');
      v.goToPage(1);
      await wait(()=>!!shell(1)?.querySelector('a.pdfv-link'),'active net link');
      shell(1).querySelector('a.pdfv-link').click();
      await verify(4,'link');
      const found=await SF.workspaceSearch.search('R47_REVIEW',{mode:'symbol',filter:'label'});
      const file=found.files.find(f=>f.path.endsWith('Targets.pdf')),hit=file?.matches[0];
      if(hit?.labelText!=='R47'||hit.page!==3)throw Error('corrected workspace result lost original token');
      if(!await SF.appActions.openDocAtLine(file.path,hit.line,hit))throw Error('search jump');
      await verify(3,'workspace');
    }
    await checkpoint('checked');
    if(!baseline && results.some(t=>!t.ok))throw Error('Highlight mismatch '+results.filter(t=>!t.ok).map(t=>t.origin+t.n));
  }

  async function realTargets() {
    const controls=JSON.parse(cfg.points);
    if(controls?.length!==20) throw Error('Missing independent F0 controls');
    await open('Check.pdf');
    SF.dock.openPanel('outline');
    const v=SF.bench.viewer,panel=SF.schematicOutline;
    await wait(()=>v?.getDocument()?.numPages===4 && $('[data-sheet="labels"]'),'public drawing');
    $('[data-sheet="labels"]').click();
    await wait(()=>panel.stats().ready,'label database');
    $('#sheet-scan').click();
    await wait(()=>panel.stats().done===4 && !panel.stats().running,'four sheets');
    const field=$('#sheet-search'),results=$('#sheet-results');
    const points=out.boardJumps=[];
    for (const p of controls) {
      field.value='='+p.ref;
      field.dispatchEvent(new Event('input',{bubbles:true}));
      const button=()=>$$('.sheet-jump').find(el=>el.querySelector('em').textContent===p.ref &&
        el.closest('[data-id]').dataset.id.startsWith(p.page+'/'));
      await wait(()=>!results.inert&&button(),'anchor on sheet '+p.page,2800);
      const prior=v.el.querySelector('.pdfv-jump-frame');
      const box=()=>v.el.querySelector('.pdfv-jump-frame[data-target="label"][data-page="'+p.page+'"]');
      await time('jump',async()=>{
        button().click();
        await wait(()=>box()&&box()!==prior,'fresh label frame',4000);
        await paint();
      });
      const r=box().getBoundingClientRect(),page=v.el.querySelector('.pdfv-page[data-page="'+p.page+'"]').getBoundingClientRect();
      const view=v.el.querySelector('.pdfv-scroll').getBoundingClientRect();
      const x=page.left+p.x*page.width,y=page.top+p.y*page.height;
      const distance=Math.hypot(Math.max(0,r.left-x,x-r.right),Math.max(0,r.top-y,y-r.bottom))/v.getScale();
      const area=r.width*r.height/(page.width*page.height);
      const visible=r.left>=view.left-1&&r.right<=view.right+1&&r.top>=view.top-1&&r.bottom<=view.bottom+1;
      points.push({sheet:p.page,orientation:p.dir,pt:+distance.toFixed(3),area:+area.toFixed(8),visible});
      if(points.length%5===0)await checkpoint('sheet-'+p.page);
    }
    if(points.some(p=>p.pt>10||p.area>.001||!p.visible))throw Error('Large, misplaced or clipped labels');
  }

  async function panelChecks() {
    const before=cfg.scenario==='panels3before';
    const dock=SF.dock;
    const activeMenu=()=>$$('#context-menu,.dock-menu-tab,.dock-menu-float').find(e=>e.offsetWidth&&!e.classList.contains('hidden'));
    const escape=()=>document.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Escape'}));
    function clickRight(el,x,y) {
      if(!el) throw Error('Missing target');
      const r=el.getBoundingClientRect();
      const event=new MouseEvent('contextmenu',{button:2,clientX:x??(r.left+8),clientY:y??(r.top+9),view:window,bubbles:true,cancelable:true});
      const handled=!el.dispatchEvent(event);
      if(!handled || !activeMenu()) throw Error('No context menu for '+el.tagName+' '+el.id);
      return activeMenu();
    }
    function measureMenu(menu) {
      const r=menu.getBoundingClientRect();
      const labels=Array.from(menu.querySelectorAll('button[role^="menuitem"]')).map(b=>b.querySelector('.ctx-text')?.textContent||b.textContent);
      return {size:[r.width,r.height,menu.scrollHeight].map(Math.round),
        offscreen:Math.max(0,Math.ceil(Math.max(-r.left,-r.top,r.right-innerWidth,r.bottom-innerHeight)-.5)),
        labels,menu:menu.id||menu.className,keys:labels.length};
    }
    const tab=id=>$('.dv-tab[data-tab-panel-id="'+id+'"]');
    const list=dock.panelList();
    if (list.length!==17)throw Error('Incomplete panel inventory '+list.length);
    const offered=out.offered={};
    await capture('panel-desktop');
    for(const {id} of list){
      dock.revealPanel(id);
      await wait(()=>dock.isPanelVisible(id),'panel '+id);
      await paint();await sleep(170);
      const button=tab(id);
      if(!button?.offsetWidth && id==='editor'){
        // An editor-only group deliberately hides its strip.
        offered[id]={headerHidden:true};continue;
      }
      if(!button)throw Error('No panel tab '+id);
      await time('menu.open',async()=>{
        const menu=clickRight(button,innerWidth-6,innerHeight-8);
        await paint();
        offered[id]=measureMenu(menu);
      });
      if(['hdl','files','kb','terminal'].includes(id))await capture('tab-'+id);
      escape();await paint();
      if(activeMenu())throw Error('Escape did not close '+id);
      if(!before && offered[id].offscreen>0)throw Error('Clipped menu '+id);
    }
    await checkpoint('tabs');
    dock.openPanel('files');
    await paint();await sleep(220);
    const row=$$('#files-panel .tree-row').find(r=>r.offsetWidth&&r.textContent.includes('Atlas.md'));
    if(row) {
      offered.fileItem=measureMenu(clickRight(row));
      await capture('file-item');
      escape();await paint();
    }
    dock.openPanel('agent');await paint();await sleep(200);
    const input=$$('#agent-panel textarea').find(el=>el.offsetWidth);
    if(input){
      input.focus();input.value='Atlas local note';input.select();
      offered.input=measureMenu(clickRight(input));
      await capture('agent-input');
      escape();await paint();
      input.value='';
    }
    await checkpoint('content');
  }

  async function panelDetails(){
    const dock=SF.dock, checks=out.actions=[];
    const ok=(v,msg)=>{if(!v)throw Error(msg);checks.push(msg);};
    const tab=id=>$('.dv-tab[data-tab-panel-id="'+id+'"]');
    const host=id=>$('.dock-pane[data-panel-id="'+id+'"]');
    const menu=()=>$$('.dw-menu:not(.hidden)').filter(e=>e.offsetWidth).at(-1);
    const key=(key,el=document,init={})=>el.dispatchEvent(new KeyboardEvent('keydown',
      {key,bubbles:true,cancelable:true,...init}));
    const select=(el,value)=>{el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));};
    const clickRight=(el,x=innerWidth-4,y=innerHeight-4)=>{
      if(!el)throw Error('No context target');
      el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,view:window,button:2,clientX:x,clientY:y}));
      if(!menu())throw Error('No popup for '+el.id);
      return menu();
    };
    const has=(id,root=menu())=>root?.querySelector('[data-ctx-id="'+id+'"]');
    const bounded=el=>{
      const r=el.getBoundingClientRect();
      return r.width>0 && r.height>0 && r.x>=-1 && r.y>=-1 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1 &&
        el.scrollWidth<=el.clientWidth+2;
    };
    const openPanel=async id=>{dock.revealPanel(id);await wait(()=>dock.isPanelVisible(id),id);await paint();await sleep(150);};
    await openPanel('files');
    const initial=$('#doc').innerText;
    const faces=$$('.dock-pane[data-panel-id]');
    const prior=getComputedStyle(host('outline')).getPropertyValue('--panel-font-size');
    const restore=cfg.scenario==='panelrestore';
    const pref=()=>JSON.parse(localStorage.getItem('sf-desk-panel-options-v1')||'{}');
    if(restore){
      ok(host('files').dataset.dwTone==='blue' && host('files').dataset.dwDensity==='roomy','saved panel appearance');
      ok(clickRight(tab('files')).querySelector('[data-ctx-id]').dataset.ctxId==='files.refresh','pinned order after restart');
      key('Escape');
      ok(pref().files?.font===16 && pref().editor?.tone==='rose','both custom panels survived restart');
      return;
    }
    const d=()=>$('#panel-options[open]');
    const control=()=>$('#po-panel');
    const open=async(id)=>{
      const target=id==='editor'?$('#workspace'):tab(id);
      const root=clickRight(target);
      const cmd=has('panel.customize',root);
      if(!cmd)throw Error('No panel preference for '+id);
      cmd.click();await paint();
      if(!d() || control().value!==id)throw Error('Wrong panel preferences for '+id);
    };
    await open('files');
    out.choices={};
    for(const {id} of dock.panelList()){
      select(control(),id);
      out.choices[id]=$$('#panel-options [data-pin]').map(item=>item.dataset.pin);
      ok(bounded(d())&&control().value===id && d().querySelector('.po-save').offsetWidth,'preferences '+id);
    }
    select(control(),'files');
    $('#panel-options [data-density="roomy"]').click();
    $('#panel-options [data-tone="blue"]').click();
    select($('#po-font'),'16');
    const pin=id=>$('#panel-options [data-pin="'+id+'"]');
    pin('files.new-circuit').click();
    pin('files.refresh').click();
    pin('files.refresh').parentNode.querySelector('[data-move="-1"]').click();
    ok(host('files').dataset.dwDensity==='roomy'&&getComputedStyle(host('files')).getPropertyValue('--panel-font-size')==='16px','local preview');
    ok(getComputedStyle(host('outline')).getPropertyValue('--panel-font-size')===prior,'sibling unchanged');
    await capture('custom');
    select(control(),'editor');
    $('#panel-options [data-tone="rose"]').click();
    $('#panel-options .po-save').click();
    await paint();
    ok(!d() && pref().files.pins.join()==='files.refresh,files.new-circuit' && pref().editor.tone==='rose','save both panels');
    const popup=clickRight(tab('files'));
    ok(popup.querySelector('[data-ctx-id]').dataset.ctxId==='files.refresh' && has('files.new-circuit'),'pinned secondary command promoted');
    ok(popup.querySelectorAll('[data-ctx-id="files.new-circuit"]').length===1,'no duplicate pins');
    key('Escape');
    await open('editor');
    $('#panel-options .po-reset').click();
    key('Escape',document.activeElement);await paint();
    ok(host('editor').dataset.dwTone==='rose' && !d(),'cancel restores prior appearance');
    await open('files');
    select(control(),'agent');
    $('#panel-options [data-tone="violet"]').click();
    $('#panel-options .po-cancel').click();await paint();
    ok(!pref().agent && host('agent').dataset.dwTone==='theme','cancelled draft isolated');
    dock.closePanel('files');await paint();await openPanel('files');
    ok(host('files').dataset.dwTone==='blue' && tab('files').dataset.dwTone==='blue','close and reopen');
    await checkpoint('appearance');
    const title=tab('files');title.focus();
    key('F10',title,{shiftKey:true});await paint();
    ok(menu()?.getAttribute('aria-activedescendant') && menu()===document.activeElement,'keyboard popup');
    key('End');ok(menu().querySelector('.ctx-active')?.dataset.ctxId==='panel.close','last enabled command');
    key('Home');ok(menu().querySelector('.ctx-active')?.dataset.ctxId==='files.refresh','first enabled command');
    key('Escape');ok(!menu() && document.activeElement===title,'restore keyboard focus');
    let hits=0;
    SF.ctx.open({zone:'qa',groups:[{title:'Commands',items:[
      {id:'qa.disabled',label:'Disabled',disabled:true},
      {id:'qa.parent',label:'Nested',children:[{id:'qa.child',label:'Child',children:[{label:'Run',action:()=>hits++}]}]}
    ]}]},innerWidth-5,innerHeight-5);
    key('ArrowDown');key('ArrowRight');key('ArrowRight');await paint();
    ok($$('.dw-menu:not(.hidden)').length===3 && $$('.dw-menu:not(.hidden)').every(bounded),'three nested levels inside viewport');
    key('ArrowLeft');ok($$('.dw-menu:not(.hidden)').length===2,'left returns one level');
    key('ArrowRight');key('Enter');
    ok(hits===1&&!menu(),'invoke leaf exactly once');
    await openPanel('agent');
    const field=$$('#agent-panel textarea').find(v=>v.offsetWidth);
    field.focus();field.value='Atlas';field.setSelectionRange(1,3);
    const actual=clickRight(field);
    ok(has('input.copy',actual)&&has('input.cut',actual)&&!has('agent.new-session',actual),'input precedes panel');
    key('Escape');ok(field.selectionStart===1&&field.selectionEnd===3,'selection restored');
    field.value='';
    const password=document.createElement('input');
    password.type='password';password.value='test';host('remote').appendChild(password);password.select();
    clickRight(password);
    ok(!has('input.cut')&&!has('input.copy')&&!!has('input.paste'),'no password extraction');
    key('Escape');password.remove();
    await measure('compact');await sleep(240);
    for(const t of ['workbench-light','workbench-dark']){
      SF.applyTheme(t);await paint();await sleep(180);
      await openPanel('files');
      clickRight(tab('files'));
      await paint();ok(bounded(menu()),'right edge '+t);
      ok(!has('__more')&&has('files.new-drawio'),'single secondary action stays visible '+t);
      key('Escape');await openPanel('terminal');
      clickRight(tab('terminal'));
      has('__more')?.click();await paint();
      ok($$('.dw-menu:not(.hidden)').length===2&&$$('.dw-menu:not(.hidden)').every(bounded),'left-opening nested menu '+t);
      await capture('nested-'+t);
      key('Escape');key('Escape');
      await open('files');await paint();
      ok(bounded(d()),'compact dialog '+t);
      await capture('compact-'+t);
      $('#panel-options .po-cancel').click();
    }
    await measure('usual');await sleep(220);
    ok($('#doc').innerText===initial&&faces.length>0,'editor unchanged');
    await checkpoint('menus');
  }

  async function surfaceActions(){
    const checks=out.surfaceChecks=[];
    const ok=(value,label)=>{if(!value)throw Error(label);checks.push(label);};
    const dock=SF.dock;
    const show=async id=>{dock.revealPanel(id);await paint();await sleep(210);};
    const popup=()=>$$('.dw-menu:not(.hidden)').filter(el=>el.offsetWidth).at(-1);
    const menuItem=id=>popup()?.querySelector('[data-item="'+id+'"]');
    const command=id=>popup()?.querySelector('[data-ctx-id="'+id+'"]');
    const key=(value,extra={})=>(document.activeElement||document.body).dispatchEvent(
      new KeyboardEvent('keydown',{key:value,cancelable:true,bubbles:true,...extra}));
    const right=(target,x,y)=>{
      if(!target)throw Error('No context target');
      const r=target.getBoundingClientRect();
      target.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true,view:window,
        clientX:x??r.x+Math.min(10,r.width/2),clientY:y??r.y+Math.min(12,r.height/2)}));
      if(!popup())throw Error('Missing menu on '+target.id+' '+target.className);
    };
    const bounds=el=>{
      const b=el?.getBoundingClientRect();
      return b?.width && b.x>=-1&&b.y>=-1&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1;
    };
    await show('files');
    const top=$$('.mb-btn');
    ok(top.length===5,'all menu groups');
    for(const el of top){
      el.click();await paint();
      ok(bounds(popup())&&el.getAttribute('aria-expanded')==='true','header '+el.textContent);
      key('Escape');await paint();
      ok(!popup() && el.getAttribute('aria-expanded')==='false','restore '+el.textContent);
    }
    key('f',{altKey:true});await paint();
    ok(menuItem('open-folder')&&popup()===document.activeElement,'Alt F');
    key('ArrowRight');await paint();
    ok(menuItem('undo'),'right opens Edit');
    key('ArrowRight');await paint();
    ok(menuItem('panels'),'right opens View');
    const panels=menuItem('panels');
    panels.click();await paint();
    ok(popup().querySelectorAll('button').length===17 && bounds(popup()),'17 panel actions');
    await capture('panel-list');
    key('ArrowLeft');ok(menuItem('panels'),'left returns to View');
    key('ArrowRight');ok(menuItem('panel-files'),'reenter folder commands');
    key('Escape');key('Escape');ok(!popup(),'exit menu tree');
    await measure('compact');await sleep(300);
    for(const theme of ['workbench-light','workbench-dark']){
      SF.applyTheme(theme);await paint();
      top[2].click();menuItem('theme').click();await paint();
      ok(bounds(popup())&&popup().querySelector('[aria-checked=true]'),'theme list '+theme);
      await capture('theme-'+theme);
      key('Escape');key('Escape');
    }
    top[3].click();menuItem('panel-options').click();await paint();
    ok($('#panel-options')?.open && $('#po-panel').options.length===17,'customization from Layout');
    $('#panel-options .po-cancel').click();await paint();
    $('#btn-settings')?.click();await paint();
    if(!$('#settings-editor.hidden')){
      const item=$('#settings-editor .ability-row[data-panel="remote"]');
      Array.from($('#prefs-pages button')).find(b=>b.textContent.includes('能力'))?.click();
      const was=dock.isPanelOpen('remote');
      item.querySelector('.ability-customize').click();await paint();
      ok($('#po-panel').value==='remote' && was===dock.isPanelOpen('remote'),'no toggle in settings');
      key('Escape');await paint();ok(!$('#panel-options').open&&!$('#settings-editor.hidden'),'return to settings');
      $('#settings-close').click();await paint();
    }
    await show('hdl');
    const virtual=$('.hdl-proj-row');
    right(virtual);
    ok(command('hdl.copy-path')&&!command('hdl.open-row'),'virtual HDL item');
    key('Escape');
    await show('kb');
    dock.toggleGroupMax('kb');await sleep(400);
    await wait(()=>$('.ge-row')?.offsetWidth,'graph inspector');
    right($('.ge-row'));
    ok(command('kb.inspect') && command('kb.copy-name'),'graph row');
    command('kb.inspect').click();await paint();
    dock.toggleGroupMax('kb');await sleep(350);
    await checkpoint('menus');
    await open('Atlas.pdf');
    await show('outline');
    const v=SF.bench.viewer;
    await wait(()=>v?.getDocument(),'PDF loaded');
    right(v.el.querySelector('.pdfv-scroll'));
    ok(command('pdf.find') && command('pdf.labels')&&command('pdf.fit'),'PDF viewer');
    command('pdf.labels').click();
    await wait(()=>SF.schematicOutline.stats().ready,'PDF controls');
    $('#sheet-scan').click();
    await wait(()=>SF.schematicOutline.stats().done===8 && $('.sheet-jump')?.offsetWidth,'text labels');
    right($('.sheet-jump'));
    ok(command('sheet.locate')&&command('sheet.detail')&&command('sheet.correct'),'label row');
    command('sheet.locate').click();
    await wait(()=>!!v.el.querySelector('[data-target="label"]'),'exact label frame');
    const theme=$('#theme-select')?.value;
    await capture('sheet-jump');
    await checkpoint('surface-actions');
  }

  async function nativeMenu(){
    const send=(name,point)=>invoke('bench_measure',{name,point});
    const center=el=>{
      const r=el.getBoundingClientRect();
      return [r.left+r.width/2,r.top+r.height/2];
    };
    const click=async(el,context=false)=>{
      const point=center(el);
      await send(context?'contextPress':'mousePressed',point);
      await send(context?'contextRelease':'mouseReleased',point);
      await paint();
    };
    const popup=()=>$$('.dw-menu').find(el=>el.offsetWidth);
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.nativeChecks||=[]).push(name);};
    let trusted=0;
    document.addEventListener('contextmenu',e=>{if(e.isTrusted)trusted++;},true);
    await measure('compact');
    await sleep(260);
    SF.dock.revealPanel('files');
    await paint();await sleep(230);
    const tab=$('.dv-tab[data-tab-panel-id="files"] .dv-default-tab-content');
    await click(tab,true);
    await wait(()=>popup()?.querySelector('[data-ctx-id="panel.customize"]'),'trusted context menu',3200);
    check(trusted>0,'real WebView menu');
    await click(popup().querySelector('[data-ctx-id="panel.customize"]'));
    check($('#panel-options').open,'finish pointerup and invoke');
    await click($('#panel-options [data-tone="blue"]'));
    await click($('#panel-options [data-density="roomy"]'));
    await click($('#panel-options [data-pin="files.refresh"]'));
    await click($('#panel-options .po-save'));
    check(!$('#panel-options').open && tab.closest('.dv-tab').dataset.dwTone==='blue','native preference save');
    await click(tab,true);
    check(popup().querySelector('[data-ctx-id]').dataset.ctxId==='files.refresh','stable pin');
    const original=popup();
    await click(popup().querySelector('[data-ctx-id="files.refresh"]'));
    check(!popup() && !original.children.length,'run pinned command once');
    await wait(()=>$('#file-tree .tree-row[data-path$="Atlas.md"]'),'file ready');
    const file=$('#file-tree .tree-row[data-path$="Atlas.md"]');
    await click(file,true);
    check(popup()?.querySelector('[data-ctx-id="file.copy-path"]'),'file context');
    await click($('#doc'));
    check(!popup(),'outside dismissal');
    await click($$('.mb-btn')[2]);
    check(popup()?.querySelector('[data-item="panels"]'),'top-level popup by pointer');
    await click($$('.mb-btn')[2]);
    check(!popup(),'same trigger closes');
    await checkpoint('trusted');
  }

  async function sashProfile() {
    SF.panelBg.setPreset('graph');
    SF.panelBg.saveFromSettings();
    SF.panelBg.cancelDraft();
    await SF.bench.setView('wysiwyg');
    const sweep=cfg.scenario==='sashsweep';
    const stats=out.sash={};
    out.profile=observed;
    const drag=async key=>{
      await sleep(750);
      const bars=$$('#dock-root .dv-horizontal > .dv-sash-container > .dv-sash:not(.dv-disabled)')
        .filter(el=>el.offsetHeight>160).sort((a,b)=>b.getBoundingClientRect().x-a.getBoundingClientRect().x);
      const bar=bars[0];
      if(!bar)throw Error('Missing horizontal split');
      const box=bar.getBoundingClientRect(), x=Math.round(box.x+2), y=Math.round(box.y+50);
      const snap=stats[key]={x,bars:bars.length,changes:0,backs:0,panes:[]};
      const sizes=()=>$$('.dock-pane').filter(el=>el.offsetWidth&&getComputedStyle(el).visibility==='visible')
        .map(el=>[el.dataset.dockId||el.className,el.getBoundingClientRect().width]);
      snap.panes=sizes();
      snap.graph=SF.bench.kb.perfStats();
      const mo=new MutationObserver(rows=>snap.backs+=rows.length);
      for(const c of $$('#dock-root canvas'))mo.observe(c,{attributes:true,attributeFilter:['width','height']});
      const ro=new ResizeObserver(()=>snap.changes++);ro.observe($('.dock-host-editor'));
      const viewport=new ResizeObserver(()=>snap.reflows++);
      snap.reflows=0;
      viewport.observe($('#workspace'));
      const send=(type,dx)=>bar.dispatchEvent(new PointerEvent(type,{pointerId:33,pointerType:'mouse',
        isPrimary:true,bubbles:true,cancelable:true,buttons:type==='pointerup'?0:1,button:0,clientX:x-dx,clientY:y}));
      await next();
      let last=await next();
      snap.start=now();
      send('pointerdown',0);
      const frames=sweep?120:90;
      const offset=i=>Math.round(sweep?122*Math.sin(i/frames*2*Math.PI):170*Math.sin(i/108*Math.PI));
      for(let i=1;i<=frames;i++) {
        const t=now();
        send('pointermove',offset(i));
        record(key+'.sync',now()-t);
        const ts=await next(); record(key+'.frame',ts-last);last=ts;
      }
      snap.end=now();
      snap.after=bar.getBoundingClientRect().x;
      send('pointerup',offset(frames));
      mo.disconnect();ro.disconnect();viewport.disconnect();
      snap.release=(await next())-last;
      await sleep(450);
      snap.settled=sizes();
      snap.during=observed.filter(([n,t])=>n.startsWith('graph.')&&t>snap.start+1&&t<snap.end-1).length;
      if (!sweep && (snap.during || snap.backs)) throw Error('Repeated graph work during '+key);
      if(key==='canvas' && snap.graph.field && !observed.some(([n,t])=>n==='graph.fieldStep' && t>snap.end))
        throw Error('Graph motion did not resume');
      if((sweep?snap.changes<90:Math.abs(box.x-snap.after)<40) || document.body.classList.contains('sash-dragging')) throw Error('Split did not move/finish '+key);
      await checkpoint(key);
    };
    await open('Design.md');
    await drag('document');
    SF.dock.openPanel('kb');await paint();
    await open('Chassis.md');
    await wait(()=>SF.bench.kb.perfStats().nodes>12000,'network');
    const state=SF.bench.kb.debugState();
    out.network={nodes:state.nodes.length,edges:state.edges.length};
    await drag('overview');
    $('.ge-tabs [data-mode="full"]').click();
    await drag('canvas');
    await capture('split');
  }

  async function panelFlash() {
    const api=SF.dock._api(), bg=SF.panelBg;
    const checks=out.surfaces={frames:0,gaps:0,fades:0,duplicates:0,remounts:0,wrong:0};
    const hosts=new Map(), opacity={files:.13,outline:.41,terms:.32,annot:.22};
    bg.applyConfig({preset:'fpga-die',opacity:.8,blur:4,panels:opacity});
    await sleep(450);
    for(let i=0;i<20;i++) {
      const id=Object.keys(opacity)[i%4];
      SF.dock.openPanel(id);
      const host=$('.dock-host-'+id), group=api.getPanel(id).group;
      const base=group.element.querySelector('.dv-content-container');
      if(!base||!host) throw Error('Missing panel surface '+id);
      if(hosts.has(id)&&hosts.get(id)!==host)checks.remounts++;
      hosts.set(id,host);
      for(let frame=0;frame<5;frame++) {
        await next();
        const alpha=el=>{
          const color=getComputedStyle(el).backgroundColor;
          if (color==='transparent') return 0;
          return color.startsWith('rgba')||color.includes('/') ? Number(color.match(/([\d.]+)\)$/)[1]) : 1;
        };
        const visible=group.panels.map(p=>$('.dock-host-'+p.id)).filter(el=>el&&getComputedStyle(el).visibility==='visible'&&el.offsetWidth);
        const surfaces=visible.filter(el=>alpha(el)>0).length+Number(alpha(base)>0);
        checks.frames++;
        if(!surfaces)checks.gaps++;
        if(surfaces>1)checks.duplicates++;
        if(visible.some(el=>Number(getComputedStyle(el.firstElementChild).opacity)<1))checks.fades++;
        if(frame===4 && Math.abs((alpha(base)||alpha(host))-(1-opacity[id]))>.005)checks.wrong++;
        if(!i&&!frame) checks.first=[getComputedStyle(base).backgroundColor,getComputedStyle(host).backgroundColor,group.element.className];
      }
    }
    if (checks.gaps || checks.fades || checks.duplicates || checks.remounts || checks.wrong || $('#progress'))
      throw Error('Unstable panel surfaces '+JSON.stringify(checks));
    await capture('panel');
    bg.applyConfig({});
    if([...hosts.values()].some(el=>el.classList.contains('sf-panel-surface')))throw Error('stale panel backgrounds');
  }

  async function sashNative() {
    const graph=SF.bench.kb;
    const send=(name,x,y)=>invoke('bench_measure',{name,point:[x,y]});
    const checks=out.trusted=[];
    await SF.bench.setView('wysiwyg');
    SF.dock.openPanel('kb');
    await wait(()=>graph.perfStats().nodes>3,'visible network');
    $('.ge-tabs [data-mode="full"]').click();
    await sleep(600);
    const canvas=$('#kb-canvas');
    const camera=()=>{
      const {x,y,scale}=graph.debugState().view;
      return [scale,(canvas.clientWidth/2-x)/scale,(canvas.clientHeight/2-y)/scale];
    };
    const r=canvas.getBoundingClientRect(),scale=camera()[0];
    canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-120,clientX:r.x+40,clientY:r.y+40}));
    await paint();
    if(camera()[0]===scale)throw Error('no zoom');
    for(const axis of ['horizontal','vertical']) {
      const bars=$$('#dock-root .dv-'+axis+' > .dv-sash-container > .dv-sash:not(.dv-disabled)')
        .map(el=>el.getBoundingClientRect()).filter(b=>b.width && b.height).sort((a,b)=>b.x-a.x);
      const bar=bars[0],x=bar.x+bar.width/2,y=bar.y+bar.height/2;
      const previous=camera(),old=canvas.getBoundingClientRect();
      await send('mousePressed',x,y);
      await wait(()=>document.body.classList.contains('sash-dragging'),'trusted down',1800);
      const dx=axis==='horizontal'?-95:0,dy=axis==='vertical'?-65:0;
      for(let i=1;i<=20;i++) {
        await send('mouseMoved',x+dx*i/20,y+dy*i/20);
        await next();
      }
      await send('mouseReleased',x+dx,y+dy);
      await sleep(450);
      const after=camera(),size=canvas.getBoundingClientRect();
      const diff=[size.width-old.width,size.height-old.height];
      checks.push({axis,diff,previous,after,field:graph.perfStats().field});
      if(document.body.classList.contains('sash-dragging') || $('.dock-host-editor>.dock-pane-body').style.width ||
        Math.max(...diff)<25 || previous.some((v,i)=>Math.abs(v-after[i])>.01)) throw Error('camera or drag regression '+axis);
    }
    SF.applyTheme('workbench-light');
    await sleep(300);
    SF.dock.toggleGroupMax('kb');await sleep(300);
    $('#btn-kb-fit').click();
    await capture('canvas-light');
    $('.ge-tabs [data-mode="lens"]').click();
    await capture('overview-light');
  }

  async function ideBuild(){
    SF.dock.openPanel('hdl');await paint();
    SF.dock.toggleGroupMax('hdl');await sleep(350);
    const result=out.ide={};
    const original=SF.hdl.projectFiles();
    $('#flow-mode').value='scan';$('#flow-mode').dispatchEvent(new Event('change'));
    $('#flow-scan').click();
    await wait(()=>SF.hdlDesign.status().phase==='ok','automatic hierarchy',35000);
    const design=SF.hdlDesign.result();
    result.top=$('#flow-top').value;
    result.signals=design.nodes.filter(n=>n.kind==='instance').map(n=>[n.type,n.signals.map(s=>s.name)]);
    if(result.top!=='capture'||result.signals.length!==2||!result.signals[0][1].includes('ready'))throw Error('Unresolved design');
    await capture('hierarchy');
    $('#flow-build').open=true;
    await wait(()=>$('#flow-where').textContent,'tool discovery');
    $('#flow-create').click();
    await wait(()=>$('#flow-targets').children.length>=4,'make targets');
    result.recipes=$$('#flow-targets button').map(b=>b.textContent);
    if(result.recipes.join()!=='lint,model,build,sim')throw Error('default target list');
    const previous=window.confirm;
    try{
      // Only run the generated fixture with known inputs and template.
      const expected=SF.hdlWorkflow.template(SF.hdlWorkflow.selected().map(f=>f.rel),'capture');
      if($('#flow-code').textContent!==expected||$('#flow-file').value!=='Makefile')throw Error('unexpected file');
      window.confirm=()=>true;
      for(const target of ['lint','build']){
        $('#flow-target').value=target;$('#flow-run').click();
        await wait(()=>!$('#flow-run').disabled,'make '+target,120000);
        result[target]=$('#flow-state').textContent;
        if(!result[target].includes('成功')){result.tail=$('#flow-log').textContent.slice(-900);throw Error(result[target]);}
      }
    }finally{window.confirm=previous;}
    await capture('make');
    $('#flow-mode').value='project';$('#flow-mode').dispatchEvent(new Event('change'));
    if(JSON.stringify(SF.hdl.projectFiles())!==JSON.stringify(original))throw Error('project list changed');
  }

  async function studio(){
    const pass=(ok,key)=>{if(!ok)throw Error(key);(out.passed||=[]).push(key);};
    const type=(el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));};
    $('#btn-settings-gear').click();await paint();
    pass($$('#prefs-pages button').length>=12,'settings pages');
    type($('#prefs-search'),'悬浮');await paint();
    pass($$('#prefs-pages button:not([hidden])').length<6,'settings filter');
    type($('#prefs-search'),'');
    $$('#prefs-pages button').find(b=>b.textContent==='字体大小').click();await capture('prefs');
    $('#settings-close').click();await paint();
    $('#btn-kb-settings').click();await paint();
    pass(!$('#kb-static').closest('.settings-section').hidden,'direct graph settings');
    $('#settings-close').click();
    let command=null;
    SF.ctx.open({zone:'lab',groups:[{title:'检查',items:Array.from({length:17},(_,i)=>({label:'查找命令 '+i,id:'check.'+i,action:()=>command=i}))}]},120,130);
    const finder=$('.command-filter');
    type(finder,'查找命令 16');
    pass($$('.dw-menu .ctx-item').length===1,'nested action filter');
    $('.dw-menu .ctx-item').click();
    pass(command===16,'correct action');
    SF.dock.openPanel('calc');await paint();
    type($('#fpga-expr'),'0x7F + 1');
    $('#fpga-keys [data-key="="]').click();
    pass($('#fpga-dec').textContent==='128','calculator result');
    $('#calc-invert').click();$('#calc-history').click();$('#calc-entries button').click();
    pass($('#fpga-dec').textContent==='128','restore integer expression');
    await capture('calc');
    SF.dock.openPanel('agent');await paint();
    $('#agent-skills-open').click();
    $$('.agent-skills-toolbar button').find(b=>b.textContent.includes('Git')).click();
    const dlg=$('.skill-picker'),buttons=dlg.querySelectorAll('button');
    type(dlg.querySelector('input'),cfg.root+'\\SkillTest');buttons[2].click();
    await wait(()=>dlg.querySelector('summary input'),'git scan',12000);
    dlg.querySelector('summary input').click();buttons[4].click();
    await wait(()=>!dlg.open,'skill import',5200);
    const skill=await SF.api.invoke('skill_read',{name:'workbench-probe'});
    pass(skill.body.trim()==='Review test data.','review and import');
  }

  async function vcsFlow(){
    const panel=SF.hdl, state=out.vcs={};
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed||=[]).push(name);};
    SF.dock.openPanel('hdl');await paint();SF.dock.toggleGroupMax('hdl');await sleep(350);
    $('#flow-mode').value='scan';$('#flow-mode').dispatchEvent(new Event('change'));
    $('#flow-scan').click();
    await wait(()=>SF.hdlDesign.status().phase==='ok','VCS fixture design analysis',35000);
    state.top=$('#flow-top').value;
    state.instances=SF.hdlDesign.result().nodes.filter(n=>n.kind==='instance').map(n=>n.type);
    check(state.top==='tb' && state.instances.includes('capture') && state.instances.includes('capture_gate'),'tb hierarchy resolved');
    $('#flow-build').open=true;
    await wait(()=>$('#flow-targets').children.length===5,'VCS targets');
    const file=$('#flow-code').textContent;
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(file))),
      n=>n.toString(16).padStart(2,'0')).join('').toUpperCase();
    check(sha===cfg.points && $('#flow-file').value==='Makefile','only the known VCS fixture can run');
    state.recipes=$$('#flow-targets button').map(b=>b.textContent);
    const previous=window.confirm;
    const execute=async (target,success,marker)=>{
      const btn=$$('#flow-targets button').find(b=>b.textContent===target);
      if(!btn)throw Error('missing recipe '+target);
      btn.click();
      check($('#flow-target').value===target,'selected '+target);
      const t=now(),run=$('#flow-run');
      run.click();
      if(!run.disabled)throw Error('not started '+target);
      await wait(()=>!run.disabled,'remote make '+target,210000);
      record(target,now()-t);
      const status=$('#flow-state').textContent,log=$('#flow-log').textContent;
      const command={target,status,issues:$$('#flow-issues button').map(b=>b.textContent)};
      (state.commands||=[]).push(command);
      if(target==='vcs-status-probe'){
        check(!status.includes('成功') && (status.includes('-exitstatus') || status.includes('失败')),'fatal never marked successful');
      }else check(status.includes(success?'成功':'失败'),target+' status '+status);
      if(marker)check(log.includes(marker),target+' marker');
      return log;
    };
    try{
      window.confirm=message=>message.includes('make -f Makefile -- vcs-');
      await execute('vcs-build',true);
      const good=await execute('vcs-sim',true,'DW_VCS_PASS checks=12');
      check((good.match(/^DW_TICK /gm)||[]).length===12,'12 clock checks');
      const jump=async row=>{
        const button=$('#flow-issues button');
        check(button?.textContent==='tb.sv:'+row,'diagnostic tb.sv:'+row);
        button.click();
        const code=$('#code-source');
        await wait(()=>SF.dock.isPanelVisible('editor') && SF.bench.current.path.endsWith('tb.sv') &&
          code.value.slice(0,code.selectionStart).split('\n').length===row,'editor at line '+row,5000);
        check(code.value.split('\n')[row-1].includes(row===4?'logic broken':'DW_INTENTIONAL_FAILURE'),'editor selection '+row);
      };
      await execute('vcs-compile-fail',false,'Error-[SE]');await jump(4);
      await execute('vcs-runtime-fail',false,'DW_INTENTIONAL_FAILURE');await jump(40);
      await execute('vcs-status-probe',false,'DW_INTENTIONAL_FAILURE');
      await execute('vcs-sim',true,'DW_VCS_PASS checks=12');
      check(!$('#flow-issues button'),'stale diagnostic cleared');
      if(SF.dock.isPanelVisible('editor'))SF.dock.toggleGroupMax('hdl');
      await paint();await sleep(300);
    }finally{window.confirm=previous;}
    const data=await SF.api.readTextFile(cfg.root+'\\capture.vcd');
    check(data.includes('Synopsys VCS'),'trace produced by VCS');
    panel.show('wave');await paint();
    panel.importVcd(new File([data],'capture.vcd'));
    await wait(()=>!$('#trace-live').hidden,'VCS trace opened',8000);
    const cols=panel._waveCols();
    const times=[...data.matchAll(/^#(\d+)/gm)].map(m=>Number(m[1]));
    state.trace={names:Object.keys(cols).length,times:times.length,last:panel.waveView().b,values:[]};
    check(panel.waveView().b===120000 && /1ps/.test($('#trace-state').textContent),'VCD unit and end time');
    const sample=[0,1,0x55aa,0xa55a,0x8000,0xdead,0,0,0x80,0x4001,0xffff,0x1234];
    const valid=[0,0,1,1,0,0,0,0,0,1,1,0];
    for(let i=0;i<sample.length;i++){
      const k=times.indexOf(i*10000+6000);
      const value=name=>{
        const bits=SF.waveSignal.number(cols[name][k]);
        if(bits===null)throw Error('Unknown value on '+name+' at cycle '+i);
        return Number(bits);
      };
      if(k<0 || ['tb.sample','tb.dut.sample'].some(n=>value(n)!==sample[i])||
        ['tb.valid','tb.dut.valid'].some(n=>value(n)!==valid[i]) ||
        value('tb.dut.ready')!==value('tb.dut.u_gate.ready'))throw Error('VCD sample '+i);
      state.trace.values.push([value('tb.sample'),value('tb.valid')]);
    }
    check(state.trace.values.length===12,'all recorded values and port aliases verified');
    $('#wave-lab').open=false;
    await paint();
    const labels=$$('#hdl-wave .hdl-wave-label');
    check(labels.some(l=>l.firstChild?.nodeValue==='tb.dut.u_gate.ready'),'full VCD instance names');
    const right=$('#hdl-wave svg').getBoundingClientRect().right;
    check($$('#hdl-wave .hdl-wave-tick-label').every(t=>t.getBoundingClientRect().right<=right+1),'VCD time labels inside viewport');
    await capture('vcs-wave');
    $('#trace-live').click();await paint();
    check(!panel._signalNames().includes('tb.sample'),'closed VCS trace');
  }

  async function hoverPreview(){
    await SF.bench.setView('wysiwyg');await paint();
    const stats=out.cards={};
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed||=[]).push(name);};
    const send=(name,x,y)=>invoke('bench_measure',{name,point:[x,y]});
    const move=(x,y)=>send('mouseHover',x,y);
    const center=el=>{const b=el.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2];};
    const point=async el=>{await move(...center(el));await paint();};
    const click=async el=>{const [x,y]=center(el);await move(x,y);await send('mousePressed',x,y);await send('mouseReleased',x,y);await paint();};
    const card=$('#hover-card'),active=()=>card.classList.contains('is-open');
    const snapshot=(key,el)=>{
      const a=el.getBoundingClientRect(),b=card.getBoundingClientRect(),style=getComputedStyle(card);
      stats[key]={open:active(),distance:Math.round(Math.hypot(Math.max(0,a.left-b.right,b.left-a.right),Math.max(0,a.top-b.bottom,b.top-a.bottom))),
        actions:$$('#hover-card-actions button').map(n=>n.textContent),bg:style.backgroundColor,
        box:[b.x,b.y,b.width,b.height].map(Math.round),owner:card.dataset.owner};
    };
    await sleep(400);
    const p=$$('#doc p').find(el=>el.textContent.includes('ADC '));
    const range=document.createRange();range.setStart(p.firstChild,0);range.setEnd(p.firstChild,3);
    const id=SF.bench.hover.annotations().addFromRange(range,'note','核对采样沿与时钟约束，确认差分输入建立时间符合设计要求。');
    check(id,'sample note created');
    SF.bench.hover.addTerm({id:'lab-lvds',en:'LVDS',zh:'低压差分信号',aliases:['Low-Voltage Differential Signaling'],def:'用一对信号线的电压差传输数据，适合板间高速、低功耗的数字接口。',source:'Atlas · 硬件接口规范',category:'高速接口'});
    await sleep(450);
    let term=$('#doc .term-mark[data-term-id="lab-lvds"]'),note=$('#doc mark.annot-note');
    check(term&&note,'sample term and note rendered');
    await point(term);await sleep(430);snapshot('term',term);await capture('term');
    const [tx,ty]=center(term),[cx,cy]=center(card);
    for(let i=1;i<=12;i++){await move(tx+(cx-tx)*i/12,ty+(cy-ty)*i/12);await sleep(18);}
    await sleep(400);stats.termEntry=active()&&SF.info.ownedBy('term');
    await move(6,22);await sleep(500);
    await point(note);await sleep(430);snapshot('note',note);await capture('note');
    await move(6,22);await sleep(510);
    if(cfg.scenario==='hoverbefore')return;
    check(stats.termEntry && stats.term.distance<=12 && stats.note.distance<=12,'source proximity and pointer crossing');
    const info=SF.info;
    const key=(key,props={})=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,...props}));
    const opened=async owner=>{await wait(()=>active()&&info.ownedBy(owner),'open '+owner,3500);await sleep(200);};
    async function shot(name){
      const b=card.getBoundingClientRect();
      const x=Math.max(0,Math.floor(b.left-30)),y=Math.max(0,Math.floor(b.top-74));
      await invoke('bench_measure',{name:'shot-'+name,crop:[x,y,Math.min(innerWidth-x,Math.ceil(b.width+60)),Math.min(innerHeight-y,Math.ceil(b.height+108)),1]});
    }
    const within=el=>{
      const b=el.getBoundingClientRect();
      return b.width>0 && b.height>0 && b.x>=0 && b.y>=0 && b.right<=innerWidth+1 && b.bottom<=innerHeight+1;
    };
    await point(term);await opened('term');
    await shot('term-card');
    await click($('#hover-card-pin'));check(info.pinned(),'pin');
    await point(note);await sleep(380);
    check(info.ownedBy('term'),'other targets cannot replace pinned content');
    const [hx,hy]=center($('#hover-card-kind')),a=card.getBoundingClientRect();
    await send('mousePressed',hx,hy);await send('mouseMoved',hx+140,hy-80);
    await send('mouseReleased',hx+140,hy-80);await paint();
    const b=card.getBoundingClientRect();
    check(Math.abs((b.x-a.x)-140)<3 && Math.abs((b.y-a.y)+80)<3 && within(card),'native header drag');
    await move(6,22);await sleep(400);check(active(),'pinned outside');
    await click($('#hover-card-close'));await sleep(170);
    check(!active() && card.hidden,'explicit close');
    await point(note);await opened('note');
    await shot('note-card');
    await click($('#hover-card [data-action="edit-note"]'));
    check(!active() && $('#annot-text').value.includes('采样沿'),'edit opens correct annotation');
    $('#annot-cancel').click();await paint();
    await move(6,22);await point(note);await opened('note');
    await click($('#hover-card [data-action="link"]'));
    check(!$('#link-editor').classList.contains('hidden') && $('#link-text').value==='ADC','note link keeps the quote');
    $('#link-cancel').click();window.getSelection()?.removeAllRanges();await paint();
    await move(6,22);await point(note);await opened('note');
    const anchorCount=$$('#doc .sf-anchor').length;
    await click($('#hover-card [data-action="anchor"]'));
    check($$('#doc .sf-anchor').length===anchorCount+1,'anchor inserts at note');
    await sleep(480);term=$('#doc .term-mark[data-term-id="lab-lvds"]');
    await move(6,22);await point(term);await opened('term');
    key('i',{altKey:true});await paint();
    check(document.activeElement.id==='hover-card-pin','focus preview with Alt+I');
    key('Escape');check(!active(),'Esc closes');
    await move(6,22);await sleep(230);
    $('#doc').focus();window.getSelection().collapse(term.firstChild,1);
    key('i',{altKey:true});await opened('term');
    check(document.activeElement.id==='hover-card-pin','inspect the caret without a mouse');
    key('Escape');await paint();
    check(!active()&&document.activeElement.id==='doc','restore editor focus');
    window.getSelection().removeAllRanges();
    await move(6,22);await sleep(260);
    SF.tips.setEnabled('term',false);await point(term);await sleep(300);check(!active(),'disabled kind');
    SF.tips.setEnabled('term',true);
    const root=$('#doc'),test=document.createElement('div');
    test.style.cssText='position:fixed;left:31%;top:24%;z-index:200;background:var(--paper);padding:4px;display:flex;gap:14px';
    test.innerHTML='<a id="ho-ext" href="https://example.invalid/test?id=42">技术手册</a>'+
      '<a id="ho-ref" href="#ho-image">接口时序</a><span id="ho-cite" class="sf-pandoc-cite" data-cite-raw="[@test]">[1]</span>'+
      '<a class="sf-anchor sf-static" id="ho-anchor" data-anchor-id="ho-anchor">采样点</a>';
    const figure=document.createElement('figure');figure.id='ho-image';figure.style.display='none';
    figure.innerHTML='<svg viewBox="0 0 300 84" xmlns="http://www.w3.org/2000/svg"><path id="ho-path" d="M0 52 H55 V22 H115 V52 H175 V22 H235 V52 H300" fill="none" stroke="currentColor" stroke-width="2"/></svg><figcaption>接收时钟</figcaption>';
    figure.style.display='';figure.style.position='absolute';figure.style.top='120%';
    root.append(test,figure);await sleep(250);
    const ext=$('#ho-ext');
    await point(ext);await opened('link');await shot('link');
    check(card.textContent.includes('example.invalid') && !!$('#hover-card [data-action="open"]'),'external address');
    await point($('#ho-ref'));await wait(()=>card.dataset.type==='figure','figure preview',3000);await sleep(220);
    check($('#hover-card svg path[id]') && $$('#ho-path').length===1 && $('#hover-card .hc-preview svg')?.getBoundingClientRect().height>30,'visible preview with unique ids');await shot('figure');
    await point($('#ho-anchor'));await opened('editor');
    check(card.textContent.includes('采样点') && $('#hover-card [data-action="focus"]'),'anchor fallback');
    await move(6,22);await sleep(420);
    let release;const ensure=SF.refs.ensureLoaded;
    SF.refs.ensureLoaded=()=>new Promise(resolve=>{release=resolve;});
    await point($('#ho-cite'));await wait(()=>!!release,'pending reference');
    await point(ext);await opened('link');release();await sleep(380);SF.refs.ensureLoaded=ensure;
    check(info.ownedBy('link')&&card.textContent.includes('example.invalid'),'stale reference ignored');
    await move(6,22);await sleep(410);SF.applyTheme('workbench-light');await paint();
    await point(ext);await opened('link');await shot('light');snapshot('light',ext);
    check(stats.term.bg!==stats.light.bg,'theme-aware surface');
    await move(6,22);await sleep(440);test.remove();figure.remove();
    const boxes=[];
    for(const zoom of [1,1.25,.8]){
      document.documentElement.style.zoom=String(zoom);
      await sleep(330);
      for(const [x,y] of [[12,12],[innerWidth-17,25],[innerWidth-18,innerHeight-25],[22,innerHeight-20]]){
        const box={left:x,top:y,width:6,height:6};
        info.show({kind:'术语',title:'宽度与边界',body:'时钟跨越多个区域。'.repeat(140),owner:'term',anchor:box});
        await paint();
        const b=card.getBoundingClientRect();
        boxes.push([zoom,x,y,b.x,b.y,b.right,b.bottom]);stats.boxes=boxes;
        check(within(card),'viewport '+zoom+' / '+x+' / '+y+' '+JSON.stringify(boxes.at(-1)));
        info.hide();
      }
    }
    document.documentElement.style.zoom='';await sleep(350);
    await move(6,22);await point(term);await opened('term');
    await click($('#hover-card-pin'));await open('Excerpt.md');await paint();
    check(!active() && !info.pinned(),'tab invalidation');

  }

  async function hoverEngineering(){
    const info=SF.info,card=$('#hover-card'),kb=SF.bench.kb;
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed||=[]).push(name);};
    const move=(x,y)=>invoke('bench_measure',{name:'mouseHover',point:[x,y]});
    async function visible(owner){
      await wait(()=>info.ownedBy(owner),'hover '+owner,3200);await sleep(220);
      const b=card.getBoundingClientRect();
      check(b.width>0&&b.height>0&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1&&b.left>=0&&b.top>=0,owner+' visible');
    }
    async function shot(name){
      const b=card.getBoundingClientRect(),x=Math.max(0,Math.floor(b.left-70)),y=Math.max(0,Math.floor(b.top-70));
      await invoke('bench_measure',{name:'shot-'+name,crop:[x,y,Math.min(innerWidth-x,Math.ceil(b.width+140)),Math.min(innerHeight-y,Math.ceil(b.height+110)),1]});
    }
    if(cfg.scenario==='hoverhdl'){
      await open('capture.sv');await sleep(900);
      const source=$('#code-source');
      const word='adc_data',offset=source.value.lastIndexOf(word);
      await wait(()=>source.editor&&!!SF.slang._hoverHtml(word),'source declaration',22000);
      const rect=source.editor.coordsAtPos(offset+3);
      out.symbol={word,rect:{x:rect?.left,y:rect?.top}};
      await move(rect.left,rect.top+5);await sleep(460);
      check(!info.ownedBy('hdl'),'Ctrl opt-in');
      const mod=down=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{key:'Control',ctrlKey:down}));
      mod(true);await visible('hdl');await shot('hdl');
      check(card.textContent.includes(word)&&$('#hover-card [data-action="go-definition"]'),'definition shown');
      mod(false);check(!info.ownedBy('hdl'),'Ctrl release');
      mod(true);await visible('hdl');
      $('#hover-card-pin').click();mod(false);check(info.pinned()&&info.ownedBy('hdl'),'HDL pin survives release');
      $('#hover-card [data-action="go-definition"]').click();await paint();
      check(!info.pinned() && !info.ownedBy('hdl') && source.selectionStart<offset,'jump to declaration');
      return;
    }
    const lens=()=>kb.explorer.inspect().projection;
    SF.dock.openPanel('kb');await SF.bench.setView('wysiwyg');await paint();
    SF.dock.toggleGroupMax('kb');await sleep(640);
    const hit=async c=>{
      const r=$('.ge-canvas').getBoundingClientRect();
      await move(r.left+c.sx,r.top+c.sy);
    };
    await wait(()=>lens()?.cells?.length>=5,'Atlas nodes');
    const cell=lens().cells.find(c=>c.node.type==='heading'&&c.node.links.length>1);
    await hit(cell);await visible('graph');await shot('overview');
    check(card.querySelectorAll('.hc-row').length>0 && !$('.ge-canvas').title,'overview relations');
    $('#hover-card [data-action="focus"]').click();await sleep(330);
    check(kb.explorer.inspect().chosen===cell.node.id,'focus from preview');
    await move(20,20);info.hide();
    $('.ge-tabs [data-mode="full"]').click();await sleep(760);
    const node=kb.debugState().nodes.find(n=>n.type==='heading' && n.links>1);
    const rect=$('#kb-canvas').getBoundingClientRect();
    await move(rect.left+node.screen.x,rect.top+node.screen.y);await visible('graph');await shot('canvas');
    check(card.textContent.includes('节点') && card.querySelector('[data-action="locate"]'),'canvas actions');
    info.hide();await move(30,18);await sleep(310);
    const edge=kb.debugState().edges.find(e=>e.tree&&e.pts?.length>6);
    const pt=edge.pts[Math.floor(edge.pts.length*.52)];
    await move(rect.left+pt.x,rect.top+pt.y);await visible('graph');
    check(card.dataset.type==='edge' && card.querySelectorAll('.hc-row').length===2,'edge endpoints');
    await shot('edge');info.hide();await move(30,18);
    $('.ge-tabs [data-mode="lens"]').click();
    await open('Chassis.md');await wait(()=>kb.perfStats().nodes>12000,'large graph',45000);await sleep(650);
    const group=lens().cells.find(c=>c.rows.length>5);
    const count=group.rows.length;
    const old=kb.getNodeDetails;
    let reads=0;
    kb.getNodeDetails=function(...args){reads++;return old.apply(this,args);};
    const surface=$('.ge-canvas'),bounds=surface.getBoundingClientRect();
    for(let i=0;i<120;i++){
      const c=lens().cells[i%lens().cells.length];
      surface.dispatchEvent(new PointerEvent('pointermove',{clientX:bounds.left+c.sx,clientY:bounds.top+c.sy,bubbles:true}));
    }
    surface.dispatchEvent(new PointerEvent('pointerleave'));
    await sleep(420);
    check(!info.ownedBy('graph')&&reads===0,'rapid pass skips expensive data reads');
    await hit(group);await visible('graph');await shot('cluster');
    check(card.dataset.type==='group' && card.querySelectorAll('.hc-row').length===5,'bounded group view');
    $('#hover-card [data-action="expand"]').click();await paint();
    check(kb.explorer.inspect().location.length===1 && lens().size===count,'expand group from preview');
    kb.getNodeDetails=old;
    out.large={nodes:kb.perfStats().nodes,count,reads};
  }

  async function hoverDetails(){
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed||=[]).push(name);};
    await SF.bench.setView('wysiwyg');await paint();await sleep(410);
    const card=$('#hover-card'),info=SF.info;
    const move=(x,y)=>invoke('bench_measure',{name:'mouseHover',point:[x,y]});
    async function enter(node,owner,kind){
      const b=node.getBoundingClientRect();
      const x=b.left+b.width/2,y=b.top+b.height/2;
      // Approach through the margin if the previous preview covers the next mark.
      if(card.contains(document.elementFromPoint(x,y))){await move(8,18);await sleep(475);}
      check(node.contains(document.elementFromPoint(x,y)),'pointer can reach '+kind);
      await move(x,y);
      await wait(()=>info.ownedBy(owner) && $('#hover-card-kind').textContent===kind,'open '+kind,2300);
      await sleep(220);
    }
    const shot=async name=>{
      const b=card.getBoundingClientRect(),x=Math.max(0,Math.floor(b.x-28)),y=Math.max(0,Math.floor(b.y-58));
      await invoke('bench_measure',{name:'shot-'+name,crop:[x,y,Math.min(innerWidth-x,Math.ceil(b.width+56)),Math.min(innerHeight-y,Math.ceil(b.height+123)),1]});
    };
    const fields=[
      {bits:'31:12',name:'THRESHOLD',reset:'0x020',access:'RW',description:'达到阈值后触发采集请求。',enums:{0:'Disabled',1:'Enabled'}},
      {bits:'5:4',name:'MODE',access:'RW',reset:'0x1',description:'数字滤波模式'},
      {bits:'0',name:'RUN',access:'RW',reset:'0',description:'开始采样'}
    ];
    const register={name:'ADC_CTRL',fields,width:32,offset:'0x14',access:'RW',reset:'0x10',description:'配置采样阈值与滤波模式。'};
    const fig=SF.regmap.renderFigure({name:'ADC0',base:'0x40000000',tables:[{name:'采样控制',registers:[register]}]},{windowed:true});
    fig.hidden=true;
    const slot=fig.querySelector('.regmap-slot'),host=document.createElement('div');
    host.style.cssText='position:fixed;left:25%;top:25%;z-index:202;background:var(--paper);padding:14px;width:610px';
    host.innerHTML='<div style="display:flex;gap:16px;align-items:center"><a id="hc-reg" href="#'+slot.id+'">ADC_CTRL</a><a id="hc-block" href="#'+fig.querySelector('section').id+'">地址块</a><a id="hc-file" href="capture.sv">capture.sv</a><span id="hc-ref" class="sf-pandoc-cite" data-cite-raw="[@ctrl]">[1]</span><a href="#no-such-anchor" id="hc-bad">断链</a></div>';
    host.append(SF.regmap.renderRegisterGraphic(register,{splitBits:16}));
    $('#doc').append(host,fig);await paint();await sleep(260);
    await enter($('#hc-reg'),'link','寄存器');
    check(card.textContent.includes('THRESHOLD')&&!slot.childElementCount,'detached register preview');await shot('register');
    await enter($('#hc-block'),'link','地址块');
    check(card.textContent.includes('采样控制')&&!card.querySelector('.regmap-fields'),'block summary');
    await enter(host.querySelector('.regmap-seg[data-reg-field="0"]'),'register','位域');
    check(card.textContent.includes('THRESHOLD')&&card.textContent.includes('Enabled')&&card.textContent.includes('0x020'),'full field across split rows');
    await shot('field');
    await enter($('#hc-bad'),'link','文内链接');
    check(card.dataset.type==='missing' && !card.querySelector('[data-action="jump"]'),'broken target disabled');
    const old={};
    for(const k of ['ensureLoaded','itemByKey','authorText','itemYear','itemTitle'])old[k]=SF.refs[k];
    Object.assign(SF.refs,{ensureLoaded:async()=>{},itemByKey:()=>({publisher:'Atlas Lab',DOI:'10.0000/example'}),authorText:()=>'设计验证组',itemYear:()=>'2026',itemTitle:()=>'时钟域交叉与异步 FIFO 设计检查'});
    await enter($('#hc-ref'),'cite','文献');
    check(card.textContent.includes('FIFO')&&card.textContent.includes('10.0000/example'),'reference detail');
    await shot('citation');
    Object.assign(SF.refs,old);
    await enter($('#hc-file'),'link','工程文件');
    check(card.querySelector('[data-action="open-file"]')&&!card.querySelector('[data-action="open"]'),'SV stays local');
    await shot('file');
    $('#hover-card [data-action="open-file"]').click();
    await wait(()=>SF.bench.current.path.endsWith('capture.sv'),'open project file',5000);
    check(!card.classList.contains('is-open'),'file jump dismisses preview');
  }

  async function hoverReader(){
    const info=SF.info,card=$('#hover-card');
    const check=(ok,name)=>{if(!ok)throw Error(name);(out.passed||=[]).push(name);};
    const press=(key,extra={})=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...extra}));
    const anchor={left:140,top:124,width:40,height:18};
    const text='Atlas 评审记录\n'.repeat(180);
    info.show({kind:'笔记',title:'Private preview marker',body:text,owner:'note',anchor});
    await paint();
    const content=card.querySelector('.hover-card-scroll');
    check(content.clientHeight>100&&content.scrollHeight>content.clientHeight,'scrollable body');
    content.scrollTop=480;await paint();
    check(info.ownedBy('note')&&content.scrollTop>0,'card scroll does not close');
    press('i',{altKey:true});press('Enter');
    if(!info.pinned())$('#hover-card-pin').click();
    const before=card.getBoundingClientRect();
    press('ArrowRight',{altKey:true});await paint();
    check(Math.abs(card.getBoundingClientRect().x-before.x-10)<1,'pinned keyboard positioning');
    document.dispatchEvent(new Event('scroll'));await paint();
    check(info.pinned(),'pinned survives page scroll');
    const style=async name=>(await fetch('css/'+name+'.css')).text();
    const page=await SF.exporter.buildHtml({
      title:'Atlas offline',html:'<p>Clock path</p><p><span class="term-mark" data-term-tip="PLL&#10;Clock reference">PLL</span></p><a href="#clock">Clock link</a><h2 id="clock">Clock setup</h2>',
      annotations:[{id:'trial',path:[0],start:0,end:5,quote:'Clock',type:'note',note:'Timing note'}],
      docCss:await style('doc-theme')+'\n'+await style('vscode-themes'),
      hoverCss:await style('hover-info'),inlineImages:false
    });
    check(!page.includes('Private preview marker')&&!page.includes('Atlas 评审记录'),'live content excluded');
    info.hide();
    // Exercise a restricted origin with storage disabled, no host API and
    // no external scripts. Receive only a small report from this frame.
    const frame=document.createElement('iframe');
    frame.sandbox='allow-scripts';
    frame.style.cssText='position:fixed;left:0;top:0;z-index:42;width:900px;height:600px';
    const callback=e=>{if(e.source===frame.contentWindow&&e.data?.readback)out.reader=e.data.readback;};
    window.addEventListener('message',callback);
    frame.srcdoc=page.replace('</body>',()=>'<script>('+readerCheck.toString()+')()</'+'script></body>');
    document.body.append(frame);
    try{
      await wait(()=>!!out.reader,'offline reader',7500);
      check(out.reader.join(',')==='term,link,note','offline controls and placement');
    }finally{frame.remove();window.removeEventListener('message',callback);}
    async function readerCheck(){
      const found=[];
      for(const selector of ['.term-mark','article a[href]','article mark.annot']){
        const el=document.querySelector(selector);
        if(!el)continue;
        el.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
        await new Promise(r=>setTimeout(r,360));
        const card=document.querySelector('#hover-card'),b=card.getBoundingClientRect();
        if(card.classList.contains('is-open')&&b.width>200&&b.right<innerWidth&&b.bottom<innerHeight)found.push(card.dataset.owner);
        document.querySelector('#hover-card-close').click();
      }
      parent.postMessage({readback:found},'*');
    }
  }

  async function run() {
    if(window.chrome?.webview?.addEventListener && SF.inputBridge) {
      const transfers=out.sharedReads={};
      window.chrome.webview.addEventListener('sharedbufferreceived',ev=>{
        const meta=ev.additionalData;
        if(meta?.digwriterInput===undefined) return;
        const key=meta.version?'sheet':String(meta.total);
        transfers[key]=(transfers[key]||0)+1;
      });
    }
    if (['pdfwidestd','pdfiostd','codestd'].includes(cfg.scenario)) {
      const invoke=SF.api.invoke;
      SF.api.invoke=(cmd,args)=>cmd==='read_input'?Promise.resolve(false):invoke(cmd,args);
    }
    if(cfg.scenario==='startup') return;
    if(cfg.scenario.startsWith('graphswitchcold')||['graphswitchwarm','graphswitchscene','graphswitchbusy'].includes(cfg.scenario)) return graphGesture();
    if (['sessionhorde','sessionmany','sessionopen'].includes(cfg.scenario)) return sessions();
    if(cfg.scenario==='restore') {
      await wait(()=>SF.bench.current.path?.endsWith('Atlas.md') && $('#doc h1'), 'restore');
      await paint(); stage('restored'); return;
    }
    await time('open.atlas',()=>open('Atlas.md'));
    await paint();
    if(cfg.scenario.startsWith('guide'))return gallery();
    if(cfg.scenario==='seed') return;
    if(cfg.scenario==='smoke') {
      out.sanity={text:$('#doc').textContent.length,dock:SF.dock.stats(),count:SF.dock.panelList().length};
      await capture('atlas');
      return;
    }
    switch(cfg.scenario) {
      case 'savekey': case 'storage': case 'journal': case 'recovered': return storage();
      case 'pdflabels': return pdfLabels();
      case 'ocr': return ocr();
      case 'ixprofile': return ixProfile();
      case 'indexflow': return indexFlow();
      case 'regkeys':
      case 'reglarge': case 'regload': return registerLoad();
      case 'regui': return regui();
      case 'regprofile': return regprofile();
      case 'graphphysics': case 'graphtrace': case 'graphdetail': case 'graphmedium': case 'graphlite': case 'graphwide': case 'graphstress': return graphStress();
      case 'graphlocation': case 'graphui': return graphUi();
      case 'graphdamage': return graphDamaged();
      case 'graphmodes': return graphModes();
      case 'terminal': return terminal();
      case 'termsplit': return termSplit();
      case 'ssh': return ssh();
      case 'termsoak': return termsoak();
      case 'aiflow': return aiflow();
      case 'ainative': return ainative();
      case 'aimodel': return aimodel();
      case 'aitools': return aitools();
      case 'aisoak': return aisoak();
      case 'aiquality': return aiquality();
      case 'hdlprofile': {
        out.parts=[];
        window.__rtlTime=(id,fn)=>{
          const start=now();
          try{return fn();}finally{out.parts.push([id,Math.round(start),+(now()-start).toFixed(1)]);}
        };
        if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
          out.slow=[];
          new PerformanceObserver(entries=>{for(const e of entries.getEntries())out.slow.push([Math.round(e.startTime),Math.round(e.duration),e.scripts.map(s=>[s.sourceURL.split('/').pop(),s.sourceFunctionName,s.invoker.slice(-35),Math.round(s.duration)])]);})
            .observe({type:'long-animation-frame',buffered:false});
        }
        await hdlbase();
        return;
      }
      case 'hdlbase': return hdlbase();
      case 'hdlscale':
      case 'hdlproject': return hdlproject();
      case 'hdlwhole':return hdlTransport(false);
      case 'hdlslices':return hdlTransport(true);
      case 'hdlui': return hdlui();
      case 'hdllayout': return hdllayout();
      case 'hdlcompat': return hdlcompat();
      case 'hdlassistant': return hdlassistant();
      case 'hdlsteady': return hdlsteady();
      case 'hdlpaint': return hdlpaint();
      case 'hdlmenu': return hdlmenu();
      case 'brandlight':
      case 'brand': return brand();
      case 'retention': case 'soaktrial': case 'soak': return soak();
      case 'switchrisk': return switchrisk();
      case 'artwork': return artwork();
      case 'circuitflow': return circuitflow();
      case 'sessiontrial': return sessiontrial();
      case 'projectguards': return projectguards();
      case 'gitreload': return gitreload();
      case 'sessionfill': case 'sessions': return sessions();
      case 'treesize': return treesize();
      case 'sessionrace': return sessionRace();
      case 'dirprofile': return directoryProfile();
      case 'codemini':
      case 'codeprofile':
      case 'codeipc':
      case 'codewarm':
      case 'codecpp':
      case 'codegiant':
      case 'codestd':
      case 'codeload': return codeBench();
      case 'presetflow': return presetFlow();
      case 'refcheck': return refCheck();
      case 'compactui': return compactUi();
      case 'rootdiag': case 'rootsteps': return rootSteps();
      case 'panelframes': return panelFrames();
      case 'codecommands': return codeCommands();
      case 'findcheck':
      case 'codefind': return codeFind();
      case 'engineio':
      case 'bundledio': return bundledIO();
      case 'pdfiostd':
      case 'pdfio': return pdfRuntime();
      case 'pdfwidestd':
      case 'pdfwidepair':
      case 'pdfwide': return pdfWide();
      case 'pdfinput': return pdfInput();
      case 'hdlwavestress':
      case 'hdlwaveui':
      case 'hdlwavecheck':
      case 'wavelab': case 'hdlwaves': return hdlWaves();
      case 'hdldomains': return domains();
      case 'atlasflow': return atlasFlow();
      case 'ownershipcheck':
      case 'ownership': return ownership();
      case 'gitcheck':
      case 'gitscope': return gitScope();
      case 'ownershippaint':
      case 'ownershippaintcheck': return engineeringMove();
      case 'ownershipmovecheck':
      case 'ownershipmove': return workspaceMove();
      case 'findprofile': return localProfile();
      case 'syntaxdistance': return syntaxDistance();
      case 'contrastcheck':
      case 'contrast': return contrast();
      case 'headingcheck':
      case 'headingbench': return duplicateHeadings();
      case 'handoffcheck':
      case 'handoff': return handoff();
      case 'citeverify': case 'reftrace': return reftrace();
      case 'anchorverify': case 'anchorbefore': return anchorIds();
      case 'catalogcheck': case 'catalog': return catalog();
      case 'figverify': case 'figproof': return catalogMixed();
      case 'tablesverify': case 'tablesbefore': return tableScan();
      case 'ownershiplabelscheck': case 'ownershiplabels': return labelMove();
      case 'crumbverify': case 'crumbbefore': return crumbs();
      case 'navcheck': case 'navpanes': return navPanes();
      case 'edgeverify': case 'edgebefore': return sheetEdges();
      case 'alignverify': case 'alignbefore': return alignedSplit();
      case 'pairverify': case 'pairbefore': return splitDrive();
      case 'circuitverify': case 'circuitdump': return circuitAnalysis();
      case 'patchcheck': case 'patchbefore': return reviewPatch();
      case 'patchmemory': return patchMemory();
      case 'importbefore': case 'importdesk': case 'importguard': return importDesk();
      case 'termrapid': return termRapid();
      case 'graphswitch': return graphSwitch();
      case 'pdftarget': case 'pdftargetbefore': return pdfTargets();
      case 'pdfrealgeometry': return realTargets();
      case 'panels3': case 'panels3before': return panelChecks();
      case 'paneltrace': case 'panelrestore': case 'panelcustom': return panelDetails();
      case 'panelactions': return surfaceActions();
      case 'panelnative': return nativeMenu();
      case 'sashsweep': case 'sashprofile': return sashProfile();
      case 'panelflash': return panelFlash();
      case 'sashnative': return sashNative();
      case 'ideflow': return ideBuild();
      case 'studio': return studio();
      case 'vcsflow': return vcsFlow();
      case 'hoverpreview': case 'hoverbefore': return hoverPreview();
      case 'hoverhdl': case 'hovergraph': return hoverEngineering();
      case 'hoverdetails': return hoverDetails();
      case 'hoverreader': return hoverReader();
      case 'features': return features();
      case 'panels': return panels();
      case 'pdflife': return pdfLife();
      case 'pdfparity': return pdfParity();
      case 'pdf': return pdf();
      case 'editor': return editor();
      case 'tabrace': return tabRace();
      case 'reading': {
        await SF.bench.setView('wysiwyg');
        await time('md.readOpen',async()=> {await open('Design.md');await paint();});
        const root=$('#doc');
        if(root.querySelectorAll('table').length!==1600) throw Error('Lost a table');
        await checkpoint('reading');
        const scroller=(()=>{let el=root.parentElement;while(el&&el.scrollHeight<=el.clientHeight) el=el.parentElement;return el||document.scrollingElement;})();
        await frames('md.readScroll',async()=> {
          for(let i=0;i<100;i++){scroller.scrollTop+=96;await next();}
        });
        out.scroll=scroller.scrollTop;
        await time('md.readSwitch',async()=> {await SF.bench.setView('split');await paint();});
        return;
      }
      case 'mdprofile':
        out.profile = observed;
        SF.bench.profile((key,fn)=>function() {
          const start=now();
          try {return fn.apply(this,arguments);}
          finally {out.profile.push([key,Math.round(start),+(now()-start).toFixed(1)]);}
        });
        await open('Design.md');
        out.profile.push(['open-end',now()]);
        await paint();
        out.profile.push(['open-paint',now()]);
        await SF.bench.setView('split');
        await paint();
        return;
      case 'mdburst': case 'md': return markdown('Design.md');
      case 'excerpt': return markdown('Excerpt.md');
      case 'graphprofile': out.profile=observed;return maps();
      case 'maps': return maps();
      case 'search': return search();
    }
    throw new Error('Unknown scenario '+cfg.scenario);
  }
})();
