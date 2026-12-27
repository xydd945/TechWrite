  // Used only by -Case guide*. Called in the isolated native WebView after
  // the normal application boot. The pixels come directly from the app.
  async function gallery(){
    const b=SF.bench,dock=SF.dock,profile=out.guide={};
    const layout=()=>dock.captureWorkspaceLayout();
    const stable=async(waitMs=320)=>{
      $('#toast.show .toast-close')?.click();
      await document.fonts.ready;await paint();await sleep(waitMs);
    };
    const shot=async(name,{region,width=1680,waitMs,webp=true,panel}={})=>{
      await stable(waitMs);
      const screen=panel?SF.screens.document(panel).defaultView:window;
      if ([...screen.document.querySelectorAll('input[type=password]')].some(node=>node.offsetWidth && node.value))
        throw Error('A secret field is visible');
      const rect=region||[0,0,screen.innerWidth,screen.innerHeight];
      const [x,y,w,h]=rect;
      const scale=width/(screen.devicePixelRatio*w);
      if(x<0||y<0||w<1||h<1||x+w>screen.innerWidth+1||y+h>screen.innerHeight+1||scale>2)throw Error('Invalid region '+rect);
      (profile.frames??=[]).push([name,rect,width]);
      await invoke('bench_measure',{name:'shot-'+name,webp,panel:panel?SF.screens.label(panel):undefined,crop:[x,y,w,h,scale]});
    };
    const input=(el,text)=>{
      el.value=text;
      el.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const change=(id,value)=>{
      const el=$(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const pick=(q)=>{const el=$(q);if(!el)throw Error('No control '+q);el.click();};
    const setup=async(id)=>{
      if(!dock.applyPreset(id))throw Error('No preset '+id);
      await stable();
    };
    // Only the workspace layout record is supplied. Dockview constructs the
    // same groups as a layout saved through the panel controls.
    const template=layout();
    const arrange=async (...columns)=>{
      const record=structuredClone(template),ui=record.grid,all=ui.panels;
      const included=new Set();
      let id=40;
      const height=ui.grid.height;
      function leaf(names,size) {
        const views=names.split(' '),uid=String(++id);
        for(const item of views) {
          if(!all[item] || included.has(item))throw Error('Missing or duplicate panel '+item);
          included.add(item);
        }
        if(views.includes('editor'))ui.activeGroup=uid;
        return {type:'leaf',size,data:{id:uid,views,activeView:views[0],hideHeader:views.length===1&&views[0]==='editor'}};
      }
      ui.grid.root.data=columns.map(([width,...panes])=>panes.length===1
        ? leaf(panes[0],width)
        : {type:'branch',size:width,data:panes.map(([names,weight])=>leaf(names,Math.round(height*weight)))});
      record.hidden=[...new Set([...(record.hidden||[]),...Object.keys(all)])].filter(name=>!included.has(name));
      for(const name of record.hidden) delete all[name];
      record.maximized=null;
      if(!dock.restoreWorkspaceLayout(record))throw Error('Custom layout could not be loaded');
      await stable(460);
    };
    const waitPdf=async()=>{
      await wait(()=>b.viewer?.getDocument()?.numPages===4&&$('.viewer-pdf-layer:not(.hidden) .pdfv-canvas')?.width>20,'Board.pdf',20000);
      await stable(250);
    };
    const scanPdf=async()=>{
      dock.openPanel('outline');await waitPdf();
      await wait(()=>$('[data-sheet="labels"]'),'outline');
      pick('[data-sheet="labels"]');
      const state=()=>SF.schematicOutline.stats();
      await wait(()=>state().ready,'label index');
      if(!state().done)pick('#sheet-scan');
      await wait(()=>state().done===4&&!state().running&&!state().settling,'scan all pages');
      profile.labels=state().matchCount;
      await stable(350);
    };
    const openFiles=async (...files)=>{for(const file of files){await open(file);await paint();}};
    const area=(el,margin=0)=>{
      const box=el.getBoundingClientRect();
      const x=Math.max(0,Math.floor(box.left)-margin),y=Math.max(0,Math.floor(box.top)-margin);
      return [x,y,Math.min(innerWidth,Math.ceil(box.right)+margin)-x,Math.min(innerHeight,Math.ceil(box.bottom)+margin)-y];
    };
    const waveScene=async()=>{
      await atlasFlow();
      const model=SF.hdl;
      const signals=['adc_clk','rst_n','csr_wr','csr_addr','csr_wdata','adc_valid','adc_data','sample_valid','sample','csr_rdata','irq'];
      signals.forEach((name,i)=>{
        const at=model._signalNames().indexOf(name);
        if(at>=0&&at!==i)model.moveSignal(at,i);
        const mode=model.laneOpts(name);mode.bus=true;mode.radix='hex';
      });
      model.setWaveLabelWidth(92);model.resetWaveView();
      await stable();
    };
    const highlight=async(name,count)=>{
      input($('#sheet-search'),'='+name);
      await wait(()=>$('.sheet-jump em')?.textContent===name&&(!count||SF.schematicOutline.stats().matchCount===count),'filtered '+name,3400);
      pick('.sheet-jump');
      await paint();
    };
    const f=cfg.scenario;
    if (f.startsWith('guidehw')) return engineering({f,arrange,openFiles,shot,area,stable,change,input,pick,profile});
    if(f==='guidehover'){
      await arrange([222,'files'],[892,'editor'],[326,'kb']);
      await b.setView('wysiwyg');await stable();
      const line=$$('#doc p').find(el=>el.textContent.startsWith('采样通道在'));
      const range=document.createRange();
      range.setStart(line.firstChild,0);range.setEnd(line.firstChild,4);
      b.hover.annotations().addFromRange(range,'note','核对复位释放时序，首个有效样本必须与采样计数同步。');
      b.hover.addTerm({id:'guide-adc',en:'ADC_CLK',zh:'采样时钟',aliases:['ADC clock'],
        def:'采样通道在时钟上升沿锁存数据。频率为 125 MHz，每个周期 8 ns。',category:'时钟与复位',source:'Atlas · 接口约定'});
      await stable(620);
      for(const [owner,selector] of [['term','[data-term-id="guide-adc"]'],['note','mark.annot-note']]){
        if(owner==='note'){
          await invoke('bench_measure',{name:'mouseHover',point:[15,12]});
          SF.applyTheme('workbench-light');await stable(540);
        }
        const target=line.querySelector(selector);
        if(!target)throw Error('Missing '+owner+' source');
        const r=target.getBoundingClientRect();
        await invoke('bench_measure',{name:'mouseHover',point:[r.x+r.width/2,r.y+r.height/2]});
        await wait(()=>SF.info.ownedBy(owner),owner+' preview',3600);await stable();
        const b=$('#hover-card').getBoundingClientRect();
        if(!b.height||b.top<r.bottom-1)throw Error('Preview obscures '+owner);
        await shot('hover-'+owner,{region:[Math.floor(b.x-32),Math.floor(b.y-62),430,Math.ceil(b.height+94)],width:860});
      }
      return;
    }
    if(f==='guideintro'){
      await setup('rtl');
      profile.sample=layout();
      profile.screen=[innerWidth,innerHeight,devicePixelRatio];
      await shot('first');
      return;
    }
    if(f==='guidehero'){
      await arrange([240,['files figures',.48],['outline terms',.52]],[754,'editor'],[446,['hdl',.54],['kb',.46]]);
      await openFiles('Timing.md','Registers.md','Board.pdf','Atlas.md');
      await waveScene();
      await b.setView('wysiwyg');
      pick('#file-tree .tree-row.dir');
      $('#doc h1').dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:120,bubbles:true,cancelable:true}));
      await stable(520);
      if (b.kb?.load) await b.kb.load(b.current.path);
      await shot('hero',{waitMs:800});
      const host=$('#hdl-wave'),r=host.getBoundingClientRect();
      const lane=SF.hdl._laneRects().find(row=>row.name==='csr_rdata');
      if(!lane)throw Error('sampling lane missing');
      const col=SF.hdl.waveLabelWidth(),x=r.left+col+(host.clientWidth-col-10)*.39;
      host.dispatchEvent(new PointerEvent('pointermove',{clientX:x,clientY:r.top+(lane.top+lane.bottom)/2,bubbles:true}));
      await paint();
      const cursor=$('.hdl-wave-readout:not([hidden])');
      profile.probe=cursor?.textContent||'';
      if (!/csr_rdata\s+0x[0-9a-f]{8}/.test(profile.probe))throw Error('wave reader');
      for(const node of $$('.hdl-wave-busval')) {
        const a=node.getBoundingClientRect();
        if ($$('.hdl-wave-busval').some(other=>{
          if(other===node)return false;
          const b=other.getBoundingClientRect();
          return Math.abs(a.y-b.y)<2&&a.x<b.right&&b.x<a.right;
        })) throw Error('overlapping data bus values');
      }
      return;
    }
    if(f==='guidegit'){
      await arrange([913,'editor'],[527,'git']);
      await openFiles('Atlas.md','rtl/capture_lane.sv');
      dock.openPanel('git');await stable();
      const key='#git-changes input[data-path="rtl/capture_lane.sv"]';
      await wait(()=>$(key),'changes ready',12000);
      $(key).parentElement.querySelector('.git-file').click();
      await wait(()=>$('#git-diff-body').textContent.includes('enable && adc_valid'),'condition diff');
      profile.lines=$$('#git-diff-body .cm-line').length;
      if(!profile.lines || $$('#git-diff-body .dw-patch-add').length!==2 ||
          $$('#git-diff-body .dw-patch-del').length!==2)throw Error('missing diff marks');
      if(/Users[\\/]|[\w.-]+@[\w.-]+/.test($('#git-diff-body').textContent))throw Error('private text in diff');
      await shot('review',{region:area($('#git-diff-modal .git-modal-card')),width:1440});
      return;
    }
    if(f==='guidedrawing'){
      await arrange([228,'files'],[1212,'editor']);
      await openFiles('Atlas.md','BlockDiagram.drawio');
      await wait(()=>SF.drawio.ready(),'draw.io session',40000);
      await stable(850);
      const frame=$('#drawio-frame'),ui=frame.contentWindow.__sfUi;
      const graph=ui.editor.graph;
      profile.nodes=graph.getChildVertices(graph.getDefaultParent()).length;
      const ports=['ctrl','lane','csr','count','last','pins'];
      if(!ports.every(id=>graph.model.getCell(id)))throw Error('incomplete diagram');
      graph.fit(32,true,8,true,false,false,1.25);
      await stable(450);
      graph.center();
      await shot('drawing',{waitMs:650});
      return;
    }
    if(f==='guidecircuit'){
      await arrange([238,'files'],[1202,'editor']);
      await openFiles('Atlas.md','Divider.cir');
      await wait(()=>SF.circuitLab.ready(),'CircuitJS ready',45000);
      const frame=$('#circuit-lab-frame');
      const sim=frame.contentWindow.CircuitJS1;
      if(!sim.isRunning())sim.setSimRunning(true);
      await stable(850);
      const a=SF.circuitLab.analysis();
      profile.active=[sim.isRunning(),a.running];
      profile.voltages=a.elements.map(e=>[e.type,Number(e.voltageDiff?.toFixed(5))]);
      await shot('circuit',{waitMs:550});
      sim.setSimRunning(false);await stable();
      profile.paused=[sim.isRunning(),SF.circuitLab.analysis().running];
      if(!profile.active.every(Boolean)||profile.paused.some(Boolean))throw Error('simulation state mismatch');
      const values=profile.voltages.map(e=>Math.abs(e[1]));
      if(![3.3,1.65,1.1].every(t=>values.some(v=>Math.abs(v-t)<.001)))throw Error('unexpected divider readings');
      return;
    }
    if(f==='guideziro'){
      await arrange([258,'files'],[1182,'ziro']);
      dock.openPanel('ziro');
      const frame=$('#ziro-frame'),doc=()=>frame.contentDocument;
      await wait(()=>doc()?.querySelector('input[type=file][accept*="kicad_pro"]'),'ZiroEDA project loader',32000);
      const names=['ecc83-pp.kicad_pro','ecc83-pp.kicad_sch','ecc83-pp.kicad_pcb'];
      const files=await Promise.all(names.map(async name=>{
        const res=await fetch('vendor/ziroeda/demos/ecc83/'+name);
        if(!res.ok)throw Error('Local demo not found');
        const blob=await res.blob();
        if(blob.size<14000)throw Error('Demo file missing');
        return {name,blob};
      }));
      await SF.ziro.loadProject(files);
      await wait(()=>doc().body.innerText.includes('ecc83-pp.kicad_sch'),'demo schematic entry',18000);
      await stable(2200);
      const schematic=Array.from(doc().querySelectorAll('span,div,button')).find(node=>
        !node.childElementCount && node.textContent.trim()==='ecc83-pp.kicad_sch');
      profile.link=schematic?.className;
      if(!schematic)throw Error('demo schematic link');
      schematic.dispatchEvent(new frame.contentWindow.MouseEvent('dblclick',{bubbles:true,cancelable:true,view:frame.contentWindow,detail:2}));
      await stable(3600);
      await wait(()=>doc().body.innerText.includes('ecc83') && doc().body.innerText.includes('原理图编辑器'),'schematic opened',15000);
      const port=frame.contentWindow;
      const x=port.innerWidth*.65,y=port.innerHeight*.53;
      const target=doc().elementFromPoint(x,y);
      for(let i=0;i<2;i++){
        target.dispatchEvent(new port.WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:x,clientY:y,deltaY:-100}));
        await stable(300);
      }
      profile.demo=doc().body.innerText.includes('ecc83');
      profile.canvases=Array.from(doc().querySelectorAll('canvas'),el=>[el.width,el.height]);
      await shot('ziro',{waitMs:800});
      return;
    }
    if(f==='guidewriting'){
      SF.applyTheme('workbench-light');
      await arrange([248,['files figures',.46],['outline',.54]],[1192,'editor']);
      await openFiles('Registers.md','Atlas.md','Timing.md');
      await b.setView('split');
      await wait(()=>$('#preview svg') && $('#source .cm-line'),'timing diagram');
      await stable(660);
      const title=$('#preview h1').getBoundingClientRect(),header=$('#preview-pane .pane-label').getBoundingClientRect();
      if(title.top<header.bottom)throw Error('Preview heading behind sticky label');
      await shot('writing');
      return;
    }
    if(f==='guidefigures'){
      await arrange([356,'figures outline files'],[1084,'editor']);
      await openFiles('Atlas.md','Timing.md','Figures.md');
      await b.setView('wysiwyg');
      dock.openPanel('figures');await stable();
      await wait(()=>$$('#doc .sf-fig-number').length===4 && $$('#fig-list .fig-item').length===4,'four captions');
      profile.captions=$$('#fig-list .fig-no').map(el=>el.textContent);
      const labels=$$('#doc .sf-fig-number').map(el=>el.textContent);
      if(JSON.stringify(labels)!==JSON.stringify(profile.captions)||!$('#doc .sf-wavedrom svg'))
        throw Error('figures do not match preview');
      if($$('#doc .sf-ref').some(el=>!el.getAttribute('href'))||$$('#doc .sf-ref').length!==3)
        throw Error('missing figure links');
      await shot('figures');
      return;
    }
    if(f==='guideregs'){
      await arrange([838,'editor'],[602,'registers']);
      await openFiles('Atlas.md','Timing.md','Registers.md');
      await b.setView('wysiwyg');
      dock.openPanel('registers');await stable();
      pick('[data-reg-view="map"]');
      await wait(()=>$('.space-node[data-kind=register]'),'register address map');
      const ctrl=$$('.space-node').find(node=>node.textContent.includes('CAP_CTRL'));
      if(!ctrl)throw Error('missing CAP_CTRL');
      ctrl.click();
      await wait(()=>$('.space-selected strong')?.textContent==='CAP_CTRL','field selection');
      const head=$('#doc .regmap-reg-head');
      if(head)head.click();
      await shot('registers');
      pick('.space-expand');
      await wait(()=>$('.space-dialog[open]'),'expanded map');
      await wait(()=>$('.space-word .regmap-bit-inner'),'responsive graphic');
      await stable();
      const bits=$$('.space-word .regmap-bit-scroll');
      profile.bits=bits.map(b=>[b.clientWidth,b.scrollWidth]);
      if(!bits.length || bits.some(b=>b.scrollWidth>b.clientWidth+1))throw Error('clipped bit view');
      await shot('map',{region:area($('.space-dialog[open]')),width:1520});
      const inspector=$('.space-inspector');
      inspector.scrollTop=inspector.scrollHeight;
      await paint();
      const word=$('.space-word').getBoundingClientRect(),fields=$('.space-fields').getBoundingClientRect();
      await shot('register-fields',{region:[word.x-10,word.y-5,word.width+20,fields.bottom-word.y+13],width:900});
      return;
    }
    if(f==='guidepanels'){
      await arrange([385,'files outline'],[1055,'editor']);
      await openFiles('Review.md','Timing.md','Atlas.md');
      await stable(440);
      const tab=$('.dv-tab[data-tab-panel-id="files"]');
      const rect=tab.getBoundingClientRect();
      const right=()=>{
        tab.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,view:window,
          clientX:rect.left+rect.width*.65,clientY:rect.bottom-3,button:2}));
      };
      right();
      pick('[data-ctx-id="panel.customize"]');
      pick('#panel-options [data-tone="blue"]');
      pick('#panel-options [data-density="roomy"]');
      change('#po-font','15');
      pick('[data-pin="files.refresh"]');
      pick('[data-pin="files.new-doc"]');
      await stable(350);
      await shot('panel-options',{region:area($('#panel-options'),1),width:1120});
      pick('#panel-options .po-save');
      await stable();
      right();await stable(320);
      const menu=$('.dock-menu-tab:not(.hidden)');
      if(!menu || menu.querySelector('[data-ctx-id]')?.dataset.ctxId!=='files.refresh')throw Error('Pin order');
      const box=menu.getBoundingClientRect();
      await shot('panel-menu',{region:[0,0,Math.max(400,box.right+28),Math.min(innerHeight,box.bottom+28)],width:810});
      SF.ctx.hide();
      return;
    }
    if(f==='guidepdf'){
      await arrange([334,'outline files'],[1106,'editor']);
      await openFiles('Atlas.md','Timing.md','Board.pdf');
      await scanPdf();
      change('#sheet-kind','net');
      await stable(240);
      await highlight('ADC_CLK',3);
      if(SF.schematicOutline.stats().matchCount!==3)throw Error('Expected three actual signal labels');
      await shot('pdf',{waitMs:400});
      profile.zoom=b.viewer.getScale();
      if(profile.zoom>1.15)throw Error('Clock endpoints outside the Atlas overview');
      pick('.sheet-row .sheet-icon');
      await wait(()=>!$('#sheet-edit').hidden,'correction form');
      const [x,y,w,h]=area($('#sheet-edit').parentElement,5);
      await shot('pdf-correct',{region:[x,y,w,Math.min(580,h)],width:770});
      pick('#sheet-dismiss');
      $('.sheet-jump').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));
      await wait(()=>b.viewer.getScale()>profile.zoom,'detail zoom');
      profile.detail=b.viewer.getScale();
      return;
    }
    if(f==='guidehdl'||f==='guidehdlbase'){
      await arrange([660,'editor'],[780,'hdl']);
      await openFiles('Atlas.md','rtl\\atlas_csr.sv','rtl\\atlas_top.sv');
      await b.closeTab(cfg.root+'\\Atlas.md');
      dock.openPanel('hdl');await stable();
      const h=SF.hdl;h.reset();
      for(const file of ['atlas_top.sv','atlas_csr.sv','capture_lane.sv'])
        if(!h.addFile(cfg.root+'\\rtl\\'+file).added)throw Error('invalid project list');
      $('#hdl-top').value='atlas_top';
      const code=$('#code-source');
      await SF.slang.runNow(b.current.path,code.value);
      const design=SF.hdlDesign;
      await wait(()=>design.result()&&design.status().phase==='ok','structure',30000);
      h.show('design');await stable();
      const lane=$$('#rtl-tree .rtl-row').find(el=>el.textContent.includes('u_lane'));
      if(!lane)throw Error('missing hierarchy');
      lane.click();
      await wait(()=>$('#rtl-module').textContent.includes('capture_lane'),'lane details');
      code.editor.goto(21);await stable();
      profile.design=design.result().nodes.length;
      await shot('hdl');
      dock.toggleGroupMax('hdl');await stable(540);
      await shot('hdl-design');
      dock.toggleGroupMax('hdl');await stable();
      const route=SF.hdlLayout.route;
      let hdlGraph;
      SF.hdlLayout.route=(graph,...args)=>{hdlGraph=graph;return route(graph,...args);};
      try {await waveScene();} finally {SF.hdlLayout.route=route;}
      h.show('graph');await stable(800);h.fitView();await stable();
      const canvas=$('#hdl-paper'),layout=profile.net=netGeometry(canvas,hdlGraph,true);
      if(f==='guidehdl' && (!layout.rawName||!layout.compact||layout.overlap||layout.centerError>1||
          layout.inputs!==3||layout.inputOverflow||layout.checked!==2*layout.links||layout.links!==18||layout.off))
        throw Error('module names, layout, or port positions');
      dock.toggleGroupMax('hdl');await stable(520);h.fitView();await stable(220);
      profile.fit=netGeometry(canvas,hdlGraph,true);
      await shot('netlist');
      if(f==='guidehdl'){
        if(profile.fit.inputs!==3||profile.fit.inputOverflow||profile.fit.checked!==36||profile.fit.off||profile.fit.overlap||profile.fit.centerError>1)throw Error('maximized diagram');
        const exported=new DOMParser().parseFromString(h.graphMarkup(),'image/svg+xml');
        const paths=exported.querySelectorAll('.joint-link path.connection');
        profile.exported=paths.length;
        if(exported.querySelector('parsererror')||paths.length!==18)throw Error('exported diagram');
        h.zoom(2);await paint();
        profile.enlarged=netGeometry(canvas,hdlGraph);
        if(profile.enlarged.checked!==36||profile.enlarged.off)throw Error('ports after zoom');
        h.fitView();
      }
      dock.toggleGroupMax('hdl');await stable();
      h.show('wave');await stable();
      const wave=$('#hdl-pane-wave');
      const box=area(wave);
      const track=$('.hdl-wave-track').getBoundingClientRect();
      await shot('hdl-wave',{region:[box[0]+1,box[1],box[2]-2,Math.min(box[3],Math.ceil(track.bottom-box[1])+8)],width:1440});
      return;
    }
    if(f==='guidegraph'){
      await arrange([581,'editor'],[859,'kb']);
      await openFiles('Review.md','Registers.md','Timing.md','Atlas.md');
      await b.setView('wysiwyg');
      dock.openPanel('kb');
      await b.kb.load(b.current.path);
      await stable(550);
      const scene=()=>b.kb.explorer.inspect();
      await wait(()=>scene()?.projection?.size>5,'knowledge');
      profile.nodes=scene().projection.size;
      await shot('graph');
      pick('.ge-home');
      await stable();
      const field=$('.ge-controls input');
      const choose=async title=>{
        input(field,title);
        await wait(()=>$('.ge-list button')?.textContent.includes(title),'graph heading '+title);
        pick('.ge-list button');await stable();
      };
      await choose('接口约定');
      pick('.ge-pin');
      await choose('数据路径');
      if(scene().route?.arcs.length!==2)throw Error('Expected two graph relations');
      await shot('graph-detail',{region:area($('.ge-main')),width:1420});
      pick('.ge-tabs [data-mode="full"]');
      await wait(()=>$('#kb-canvas').offsetWidth && b.kb.perfStats().nodes>5,'graph canvas');
      await stable(420);
      pick('#btn-kb-fit');
      await shot('graph-canvas',{region:area($('#kb-panel')),width:1420,waitMs:560});
      return;
    }
    if(f==='guidequery'){
      await arrange([316,'outline files'],[1124,'editor']);
      await openFiles('Timing.md','Registers.md','rtl\\atlas_top.sv','Board.pdf');
      await scanPdf();await open('Atlas.md');
      SF.workspaceSearch.open();
      await wait(()=>$('#ws-search-input'),'search field');
      input($('#ws-search-input'),'ADC_CLK');
      pick('#ws-search [data-mode="symbol"]');
      pick('#ws-search [data-filter=""]');
      await wait(()=>$$('.ws-result-item').some(button=>button.textContent.includes('ADC_CLK')),'project references');
      await stable(840);
      profile.results=$$('.ws-result-item').length;
      await shot('search');
      SF.workspaceSearch.close();await stable();
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'p',code:'KeyP',ctrlKey:true,bubbles:true,cancelable:true}));
      await wait(()=>$('#project-quick[open]'),'quick open',4000);
      await shot('quick-open',{region:area($('#project-quick'),4),width:988});
      return;
    }
    if(f==='guidecalc'){
      await arrange([824,'editor'],[616,'calc']);
      await openFiles('Atlas.md','Registers.md');
      dock.openPanel('calc');await stable();
      change('#fpga-width','32');
      input($('#fpga-expr'),'0x4000_0000 + 0x40');
      await stable();
      profile.result=$('#fpga-hex').textContent;
      if(!profile.result.replace(/[^a-f0-9]/gi,'').includes('40000040'))throw Error('calculator input');
      await shot('calculator',{region:area($('#calc-modal')),width:1030});
      return;
    }
    if(f==='guideanimation'){
      await arrange([334,'outline files'],[1106,'editor']);
      await openFiles('Atlas.md','Board.pdf');await scanPdf();
      const frame=(n,waitMs=440)=>shot('scene-'+n,{webp:false,width:1080,waitMs});
      await frame(0);
      change('#sheet-kind','net');await stable();
      input($('#sheet-search'),'=ADC_CLK');
      await wait(()=>SF.schematicOutline.stats().matchCount===3&&!$('#sheet-results').inert,'three endpoints');
      await frame(1);
      for(const [index,page] of [1,2,4].entries()){
        $$('.sheet-jump')[index].click();
        await wait(()=>b.viewer.getPage()===page && $('.pdfv-jump-frame')?.dataset.page===String(page),'sheet '+page);
        await frame(index+2,480);
      }
      pick('#sheet-mode [data-mode=cross]');
      await frame(5);
      return;
    }
    if(f==='guideassistant'){
      await arrange([844,'editor'],[596,'agent']);
      await openFiles('Atlas.md','Registers.md','Review.md');
      await b.setView('wysiwyg');
      $('#doc h1').dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:120,bubbles:true,cancelable:true}));
      const {ask,attach,type}=await aiPanel();
      await attach('document');
      const question='固定码采样应怎样验证？按复位、写入、读取的顺序说明。';
      const response=await ask(question);
      if(!response.textContent.includes('0x55AA'))throw Error('Unexpected local demo answer');
      await shot('assistant',{waitMs:620});
      await attach('document');
      type('为什么最后一次采样仍保持 0x55AA？请标明依据。');
      pick('#ai-inspect');
      await wait(()=>$('.ai-preview pre'),'outgoing preview');
      if($('.ai-preview pre').textContent.includes(cfg.root))throw Error('absolute path in prompt');
      await shot('assistant-review',{region:area($('.ai-dialog')),width:1140});
      return;
    }
    if(f==='guideterminals'){
      const t=SF.terminal;
      await arrange([296,['files',.5],['hdl',.5]],[1144,['editor',.46],['terminal',.54]]);
      const h=SF.hdl;
      h.reset();h.show('project');
      for(const rel of ['atlas_top.sv','atlas_csr.sv','capture_lane.sv'])h.addFile(cfg.root+'\\rtl\\'+rel);
      $('#hdl-top').value='atlas_top';
      await openFiles('Atlas.md','Review.md','Registers.md','rtl\\atlas_top.sv');
      await SF.slang.runNow(b.current.path,$('#code-source').value);
      const status=SF.hdlDesign.result();
      if(status?.files.length!==3||status.diagnostics.length>0)throw Error('HDL project is incomplete');
      dock.openPanel('terminal');await stable();
      function visible(entry) {
        const buf=entry.term.buffer.active;
        const lines=[];
        for(let i=buf.viewportY;i<buf.length;i++)lines.push(buf.getLine(i)?.translateToString(true)||'');
        return lines.join('\n');
      }
      async function demo(entry,key) {
        await wait(()=>visible(entry).includes('>'),'local prompt');
        entry.term.input('@prompt Atlas$G$S\r');
        await wait(()=>visible(entry).includes('Atlas> ' )||visible(entry).endsWith('Atlas>')||visible(entry).includes('Atlas>\n'),'demo prompt');
        entry.term.input('cls\r');
        await wait(()=>!visible(entry).includes('prompt Atlas'),'clear prompt');
        entry.term.input('node check.cjs '+key+'\r');
        await wait(()=>visible(entry).includes('PASS'),'verify '+key);
        if(/Users[\\/]|[A-Z]:[\\/]/i.test(visible(entry)))throw Error('Private shell path in viewport');
      }
      try{
        const left=await t.openLocal('cmd');
        await t.toggleSplit();
        const right=t.activeTerm();
        await stable(370);
        await demo(left,'ports');
        await demo(right,'regs');
        profile.panes=t.splitPanes().length;
        if(profile.panes!==2)throw Error('Missing live terminal');
        await shot('terminals',{waitMs:620});
      } finally {t.closeAll();}
      return;
    }
    if(f==='guidex11status'){
      const chip=$('#x11-indicator');
      if(!chip)throw Error('X11 menu not found');
      const st=await SF.api.xserverStatus();
      if(st.running)throw Error('A test display was already running');
      pick('#x11-indicator');
      await wait(()=>$('#x11-popover')?.offsetWidth,'opened X11 menu');
      try {
        pick('#x11-local-action');
        await wait(()=>chip.dataset.stage==='local','local X server',25000);
        await wait(()=>$('#x11-version').dataset.ready==='true','queried XInput version',10000);
        profile.xi2=$('#x11-version').textContent;
        if(!/2\.\d+/.test(profile.xi2))throw Error('Missing negotiated XI2 version');
        await shot('x11-menu',{region:area($('#x11-popover'),10),width:600});
        pick('#x11-menu-close');pick('#x11-indicator');await stable();
        if(!(await SF.api.xserverStatus()).running)throw Error('Opening a menu stopped the display');
        pick('#x11-local-action');await wait(()=>chip.dataset.stage==='off','stopped test display');
      }finally{await SF.api.xserverStop();}
      return;
    }
    if(f==='guideremoteui'){
      // A local UI fixture with reserved non-routable hostnames. All SSH
      // entry points used here are supplied by this private test workspace.
      const api=SF.api,remote=SF.remote, panel=$('#remote-panel');
      const dest=(user,name,host)=>({id:user,name,user,host,port:2222,auth:'password',x11:false,sftpOnly:false,openShell:false});
      const hosts=[dest('atlas','Atlas Lab','build.example.invalid'),dest('fpga','FPGA 验证环境','rtl.example.invalid'),
        dest('test','回归测试 · 长名称的服务器在小尺寸下应当截断','nightly.example.invalid')];
      const ensure=(p,why)=>{if(!p)throw Error(why);};
      const files=['constraints','reports','rtl','sim','testbench','Atlas.md','Makefile','capture.sv','top_level_system_wrapper.sv','waves.vcd'];
      api.sshProfileList=async()=>hosts;
      api.sshCredentialStatus=async()=>({ready:true});
      api.remoteConnect=async req=>({sessionId:req.user,home:'/home/'+req.user+'/Atlas',platform:'Linux',arch:'x86_64',
        serverVersion:'1.28.0',x11:{state:'off'},hostFingerprint:'SHA256:ExampleOnlyNotAHostKey'});
      api.remoteFsList=async(id,path)=>files.map((name,i)=>({name,path:path+'/'+name,isDir:i<5,size:63*(i+2)**3,mtime:1710626000+i*132}));
      api.remoteForwardList=async()=>[{ruleId:'http',localPort:8181,remoteHost:'127.0.0.1',remotePort:8080}];
      api.remoteDisconnect=async()=>{};
      const geometry=(name)=>{
        const bar=$('.rm-bar'),tree=$('#remote-tree'),rect=panel.getBoundingClientRect();
        const tooWide=[panel,bar,...panel.querySelectorAll('.rm-location,.rm-tabs,.rm-file-tools,.rm-session-head,.rm-host,.rm-catalog,.rf-form')].filter(x=>x.clientWidth && x.scrollWidth>x.clientWidth+2);
        (profile.geometry??=[]).push({name,width:rect.width,height:rect.height,tree:tree.clientHeight,
          overflow:tooWide.map(x=>x.id||x.className)});
      };
      const take=async(name,el=panel)=>{
        await stable(150);
        const region=area(el,el===panel?0:16);
        await shot(name,{region,width:Math.round(region[2]*1.5),waitMs:100});
        geometry(name);
      };
      await arrange([356,'remote'],[1084,'editor']);dock.openPanel('remote');
      await remote.refresh();await take('hosts');
      pick('#remote-new');await stable(250);
      ensure(document.activeElement.id==='remote-host','initial host focus');
      await take('connect',$('#remote-dialog'));
      change('#remote-auth-kind','key');pick('#remote-sftp-only');
      ensure(!$('#remote-use-x11').disabled&&$('#remote-use-x11').checked,'direct SSH uses X11 by default');
      pick('#remote-use-x11');
      ensure(!$('#remote-use-x11').checked,'direct SSH permits a per-profile opt-out');
      await take('key',$('#remote-dialog'));pick('#remote-cancel');
      await remote.connectProfile(hosts[0]);
      await take('files');pick('#remote-ports-tab');await take('ports');
      pick('#remote-info-tab');await take('details');
      pick('#remote-files-tab');
      const shortcut=(target,key)=>target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,ctrlKey:true}));
      $('#remote-tree').focus();shortcut($('#remote-tree'),'f');
      ensure(document.activeElement===$('#remote-filter'),'scope Ctrl+F to the current directory');
      shortcut($('#remote-filter'),'l');
      ensure(document.activeElement===$('#remote-cwd'),'Ctrl+L focuses the editable address');
      input($('#remote-cwd'),'/new/uncommitted');await remote.connectProfile(hosts[1]);
      remote.selectSession(hosts[0].id);
      ensure($('#remote-cwd').value==='/new/uncommitted'&&!$('#remote-path-edit').hidden,'path draft retained');
      pick('#remote-path-cancel');
      pick('#remote-browse');await take('active');
      const hostButton=$('.remote-profile-main');
      hostButton.focus();shortcut(hostButton,'f');
      ensure(document.activeElement===$('#remote-search'),'host list search shortcut');
      input($('#remote-search'),'rtl.example');
      ensure($$('.remote-profile').length===1,'host filter');
      input($('#remote-search'),'');
      pick('#remote-browse');await stable();
      document.documentElement.dataset.theme='workbench-light';
      await arrange([248,'remote'],[1192,'editor']);dock.openPanel('remote');await take('narrow');
      await arrange([903,'remote'],[537,'editor']);dock.openPanel('remote');await take('wide');
      ensure($('#remote-library').offsetWidth && $('#remote-tree').offsetWidth,'wide host browser and files are both visible');
      await arrange([398,['remote',.32],['terminal',.68]],[1042,'editor']);dock.openPanel('remote');await take('short');
      ensure($('#remote-tree').clientHeight>=85,'short panel needs room for file rows');
      await arrange([215,'remote'],[1225,'editor']);dock.openPanel('remote');
      panel.style.setProperty('--panel-font-size','17px');
      panel.style.setProperty('--dw-control','32px');
      document.dispatchEvent(new CustomEvent('sf:panel-options',{detail:{id:'remote'}}));
      await take('zoomed');
      const sizes=profile.scaling=[];
      for(const font of [11,13,17]){
        panel.style.setProperty('--panel-font-size',font+'px');
        document.dispatchEvent(new CustomEvent('sf:panel-options',{detail:{id:'remote'}}));
        await paint();
        const row=$('#remote-tree .remote-row');
        const text=parseFloat(getComputedStyle(row.querySelector('.remote-name')).fontSize);
        const height=row.getBoundingClientRect().height;
        ensure(text===font && height>=font*1.4,'file label must inherit panel font, measured '+text+' vs '+font);
        sizes.push({font,text,height});
      }
      ensure(sizes[0].height<sizes[2].height,'row height follows panel type');
      ensure(profile.geometry.every(s=>s.overflow.length===0),'horizontal overflow in remote panel');
      return;
    }
    if(f==='guideremoteswitch'){
      // Two isolated, deterministic SFTP directories. Time the WebView and
      // count transport requests separately, without timing a real network.
      await arrange([375,'remote'],[1065,'editor']);
      dock.openPanel('remote');await stable();
      const remote=SF.remote,api=SF.api,tree=$('#remote-tree');
      const items=20000,switches=24,reads=[],sync=[],nextFrame=[];
      const fixtures=new Map(['alpha','beta'].map(id=>[id,Array.from({length:items},(_,i)=>({
        name:id+'-'+String(i).padStart(5,'0')+'.sv',isDir:false,size:2048+i,mtime:1704000000+i
      }))]));
      const percentile=(a,q)=>+a.slice().sort((a,b)=>a-b)[Math.ceil(a.length*q)-1].toFixed(2);
      api.sshCredentialStatus=async()=>({ready:true});
      api.sshConnect=async req=>({sessionId:req.user,home:'/rtl/'+req.user});
      api.sshListDir=async(id,dir)=>{
        reads.push([id,dir]);await sleep(12);
        return fixtures.get(id);
      };
      api.sshDisconnect=async()=>{};
      for(const user of fixtures.keys()){
        await remote.connectProfile({name:user,id:user,user,host:'example.invalid',port:22,
          auth:'password',sftpOnly:true,openShell:false});
      }
      await stable();
      const initial=reads.length;
      let maxRows=0;
      for(let i=0;i<switches;i++){
        const id=i%2?'beta':'alpha';
        await paint();
        const start=performance.now();
        remote.selectSession(id);
        sync.push(performance.now()-start);
        await new Promise(requestAnimationFrame);
        nextFrame.push(performance.now()-start);
        await wait(()=>tree.getAttribute('aria-busy')!=='true','switch listing');
        const rows=tree.querySelectorAll('.remote-row');
        if(!rows[0]?.dataset.name.startsWith(id+'-'))throw Error('Another host is displayed');
        maxRows=Math.max(maxRows,rows.length);
      }
      profile.switches={items,switches,initialReads:initial,additionalReads:reads.length-initial,maxRows,
        sync:[percentile(sync,.5),percentile(sync,.95)],frame:[percentile(nextFrame,.5),percentile(nextFrame,.95)]};
      await remote.refresh();
      if(reads.length!==initial+profile.switches.additionalReads+1)throw Error('Explicit refresh must read once');
      // Exercise restoration after timing so this cannot affect the samples.
      tree.focus();tree.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));
      await paint();
      const top=tree.scrollTop;
      const selected=()=>tree.querySelector('[aria-selected=true]')?.dataset.name;
      if(selected()!=='beta-19999.sv'||top<=0)throw Error('End did not reach last entry');
      remote.selectSession('alpha');await paint();
      remote.selectSession('beta');await paint();
      profile.switches.restoredDelta=Math.abs(top-tree.scrollTop);
      if(profile.switches.restoredDelta>1||selected()!=='beta-19999.sv')throw Error('List position was not restored');
      return;
    }
    if(f==='guideremote'){
      const lab=await measure('lab-status'),terminal=SF.terminal,remote=SF.remote;
      await arrange([375,'remote'],[1065,['editor',.65],['terminal',.35]]);
      await openFiles('Atlas.md','Timing.md');
      dock.openPanel('remote');await stable();
      await remote.refresh();
      try{
        const create=$('#remote-new').offsetWidth?$('#remote-new'):$('#remote-create');
        if(!create.offsetWidth)throw Error('No visible connection button');
        create.click();
        input($('#remote-name'),'Atlas Lab');
        input($('#remote-host'),'127.0.0.1');
        input($('#remote-port'),String(lab.port));
        input($('#remote-user'),'atlas');
        await stable();
        await shot('remote-connect',{region:area($('#remote-dialog'),14),width:900});
        // The isolated echo server intentionally has no X11 backend.
        if($('#remote-use-x11').checked)pick('#remote-use-x11');
        pick('#remote-save-only');
        await wait(()=>$('#remote-dialog').classList.contains('hidden')&&$('.remote-profile-main'),'save only');
        if((await measure('lab-status')).logins)throw Error('save only authenticated');
        pick('.remote-profile-main');
        await wait(()=>!$('#remote-auth-dialog').classList.contains('hidden'),'test authentication');
        $('#remote-auth-pass').value='simulated';
        pick('#remote-auth-ok');
        await wait(()=>!$('#remote-trust').classList.contains('hidden'),'ephemeral key');
        if($('#remote-trust-fp').textContent!==lab.fingerprint || (await measure('lab-status')).logins)throw Error('identity does not match test server');
        pick('#remote-trust-ok');
        await wait(()=>remote.sessionInfo().connected&&terminal.activeTerm()?.term,'connected terminal',17000);
        await wait(()=>$('.remote-row'),'profile root');
        if ($('#remote-auth-pass').value)throw Error('authentication prompt not cleared');
        await stable();
        const entry=terminal.activeTerm();
        entry.term.input('Atlas Lab / 127.0.0.1\r\n');
        entry.term.input('SFTP   /lab/Atlas.md\r\n');
        const windowTitle=Array.from(document.querySelectorAll('#doc h2')).find(h=>h.textContent.includes('有效窗口'));
        windowTitle?.scrollIntoView({behavior:'instant',block:'start'});
        await shot('remote',{waitMs:650});
        pick('.remote-row');
        await wait(()=>b.current.remote && b.current.md.includes('时钟约束'),'open test note');
        const laptop=$('#remote-panel .remote-row').getBoundingClientRect();
        await shot('remote-editor',{region:[0,0,innerWidth,Math.ceil(laptop.bottom)+18],width:1420});
      } finally {terminal.closeAll();await measure('lab-stop');}
      return;
    }
    if(f==='guidelargegraph'){
      dock.openPanel('kb');await open('System.md');
      const state=()=>b.kb.explorer.inspect();
      await wait(()=>state()?.projection?.size>2000,'grouped graph');
      dock.toggleGroupMax('kb');await stable(700);
      profile.nodes=state().projection.owner.size;
      profile.links=state().projection.count;
      await shot('graph-large');
      async function focus(label){
        input($('.ge-controls input'),label);
        await wait(()=>$('.ge-list button')?.textContent.includes(label),'find '+label);
        pick('.ge-list button');await stable(420);
      }
      await focus('ADC_0003');
      pick('.ge-pin');
      await focus('DSP_0068');
      if(!state().route?.arcs.length)throw Error('Missing route');
      await shot('graph-route');
      return;
    }
    // Guide scenes are kept together to make the examples reproducible.
    throw Error('Unknown guide chapter '+f);
  }
