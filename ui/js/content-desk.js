/* A document-first layout on the existing dock. No cloned editors, displays
   or terminal sessions. Both tab strips resolve paths in the live workspace. */
(function(SF){
  'use strict';
  const d=SF.dock,app=SF.appActions,wb=SF.workbench;
  const get=id=>document.getElementById(id);
  const {el}=wb;
  const tools=[
    ['terminal','终端','terminal'],['lab-make-output','输出','run'],
    ['lab-transactions','协议事务','scopeDecode'],['lab-measure','测量','scopeMeasure'],
    ['lab-spectrum','FFT 频谱','scopeSpectrum']
  ];
  let frame=0,mounted=false,drag=null,mirror,strip,waveButton,split,merge,previous='',lastTool='terminal';
  let ready=false,focus=false,beforeFocus=null;
  const captions=new Map();
  function button(id,text,glyph,run,tip=text){
    const b=wb.btn(tip,glyph,run,'desk-action');
    b.id='desk-'+id;
    if(text){const n=el('span','',text);b.append(n);captions.set(b,n);}
    return b;
  }
  const wave=()=>{wb.open('hdl');SF.hdl.show('wave');};
  const project=()=>{wb.open('hdl');SF.hdl.show('project');};
  function syncFlow(){
    if(!mounted||!d.contentMode())return;
    const flow=SF.hdlWorkflow.state();
    const label=flow.busy?'停止':'make '+(flow.target||'lint');
    const run=get('desk-run');
    captions.get(run).textContent=label;
    run.title=flow.busy?'停止当前任务':'运行 '+label+' · 执行前会请求确认';
    run.classList.toggle('is-busy',flow.busy);
    const name=flow.builtin?'内置 Makefile':SF.basename(flow.file||'Makefile');
    captions.get(get('desk-project')).textContent=name;
    get('desk-project').title='工程流程 · '+name;
  }
  const runAction=SF.lab.handle(async()=>{
    const flow=SF.hdlWorkflow;
    if(flow.state().busy)return wb.invoke('hdl','flow.stop');
    if(await flow.ensure())return wb.invoke('hdl','flow.run');
    project();
  });
  function openFlow(e,kind){
    const b=e.currentTarget;
    SF.lab.handle(async()=>{
      await SF.hdlWorkflow.ensure();
      if(b.isConnected)SF.projectDeck.popup(b,kind,e.detail===0);
    })();
  }
  function fullscreen(){
    if(focus){
      if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});
      leaveFocus();return;
    }
    focus=true;const current=d.currentPanel();
    beforeFocus=d.panelState(current)?.maximized;
    if(!beforeFocus)d.toggleGroupMax(current);
    document.body.classList.add('desk-focus');
    document.documentElement.requestFullscreen?.().catch(()=>{});
    window.dispatchEvent(new Event('resize'));
  }
  function leaveFocus(){
    if(!focus)return;
    focus=false;document.body.classList.remove('desk-focus');
    if(!beforeFocus&&d.panelState(d.currentPanel())?.maximized)d.toggleGroupMax(d.currentPanel());
    window.dispatchEvent(new Event('resize'));
  }
  function toggleTheme(){
    const select=get('theme-select'),now=SF.THEMES.find(t=>t.id===select.value);
    select.value=now?.light?'workbench-dark':'workbench-light';
    select.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function openTool(id){
    if(id==='lab-spectrum'&&SF.scope.info().origin==='desk-atlas'&&!SF.spectrum.lines().length&&!d.isPanelVisible(id)){
      const spec=SF.spectralSetup.defaults('atlas_top.adc_data');
      spec.sampling={clock:null,edge:'rising',period:8,tests:[]};
      spec.settings.rate=125000000;spec.settings.length=512;
      spec.from='0';spec.to='4088';
      SF.lab.handle(()=>SF.spectrum.run(spec))();return;
    }
    d.toggleDeskTool(id);
  }
  function welcome(){
    if(ready)return;
    if(!d.isActive())return;
    ready=true;
    if(!d.contentMode()||app.documentTabs().length||SF.scope.info().count||SF.screens?.list().length)return;
    SF.deskWave?.atlas();
  }
  function arrange(side){
    if(SF.deskPair.active()){SF.deskPair.close();return;}
    if(!d.contentSplit()&&d.isPanelVisible('editor')&&SF.deskPair.canCompare(app.activeDocument())){
      SF.deskPair.document(app.activeDocument());return;
    }
    if(!d.contentSplit()&&d.isPanelVisible('hdl')&&SF.scope.info().active&&SF.traceNative.recordings().length){
      SF.deskPair.wave(SF.traceNative.recordings().at(-1).id);return;
    }
    if(!d.isPanelOpen('hdl'))wave();
    d.arrangeContent(side);sync();
  }
  function mount(){
    mounted=true;
    const title=get('tabbar'),foot=get('studio-foot'),editor=get('editor-tabstrip');
    const search=button('commands','搜索文件或命令','search',()=>SF.cmdPalette.open(),'搜索命令 · Ctrl+Shift+P');
    search.append(el('kbd','','Ctrl ⇧ P'));
    title.querySelector('.tb-spacer').before(search);
    const controls=el('div','desk-controls');
    controls.append(button('run','make lint','run',runAction),
      button('targets','','downSmall',e=>openFlow(e,'targets'),'选择 Make 目标'),
      button('nav','','deskRail',()=>d.toggleDeskNavigation(),'切换导航区 · Ctrl+B'),
      button('theme','','deskSun',toggleTheme,'切换深浅主题'),
      button('focus','','deskFocus',fullscreen,'全屏专注 · Esc 退出'));
    title.querySelector('.tb-spacer').after(controls);
    document.body.append(button('focus-exit','退出专注','deskFocus',fullscreen));
    document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement)leaveFocus();});
    window.addEventListener('keydown',event=>{
      if(!d.contentMode()||event.isComposing)return;
      if(event.key==='Escape'&&focus&&!document.querySelector('dialog[open],.mb-pop.open')){
        event.preventDefault();fullscreen();return;
      }
      if(event.defaultPrevented)return;
      if(!event.ctrlKey||event.altKey||event.shiftKey||event.target.closest('textarea,input,[contenteditable=true],.cm-editor,.xterm,dialog'))return;
      if(event.key.toLowerCase()==='j'){event.preventDefault();openTool(d.toolForDesk()||lastTool);}
      if(event.key.toLowerCase()==='b'){event.preventDefault();d.toggleDeskNavigation();}
    },true);
    title.querySelector('.tb-logo').append(el('strong','desk-brand','DigWriter'));
    const links=el('nav','desk-nav');
    links.append(button('files','文件','files',()=>SF.deskNav.select('files'),'工作区文件'),
      button('hierarchy','层级','hdl',()=>SF.deskNav.select('hierarchy')),
      button('find','搜索','search',()=>SF.deskNav.select('find'),'工作区搜索'));
    get('files-panel').prepend(links);
    SF.deskNav.mount();
    const bar=el('div','desk-flow');
    bar.append(el('small','','流程'),button('project','内置 Makefile','settings',e=>openFlow(e,'file')),
      button('open-project','','hdl',project,'打开 HDL 工程'));
    get('files-panel').append(bar);syncFlow();
    const area=el('nav','desk-tools');
    for(const [id,title,glyph] of tools)area.append(button(id,title,glyph,()=>openTool(id)));
    area.append(button('pin','','deskPin',()=>d.pinTool(d.toolForDesk()),'固定工具，再打开另一工具并排查看'),
      button('pop','','deskPop',()=>SF.screens.toggle(d.toolForDesk()),'在独立窗口中打开'),
      button('dock','','deskDock',()=>openTool(d.toolForDesk()||lastTool),'切换辅助工具区 · Ctrl+J'));
    foot.append(area);
    const time=el('span','desk-time');time.id='desk-time';foot.prepend(time);
    foot.prepend(button('workspace','工作区','deskBranch',()=>get('btn-open-folder').click(),'切换工作区'));
    const openDocument=path=>app.activateDocument(path);
    const head=get('hdl-panel').querySelector('.hdl-head');
    const holder=el('div','desk-strip');
    strip=el('div','desk-mirror');strip.setAttribute('role','tablist');
    mirror=SF.tabStrip(strip,{path:v=>v,icon:kind=>({pdf:'PDF',code:'SV',md:'MD'})[kind]||'◇',
      activate:openDocument,close:app.closeDocument,retain:app.retainDocument,move:app.moveDocument});
    const active=button('active','波形','deskWave',wave,'查看波形');
    const doc=button('editor','编辑区','edit',()=>d.revealPanel('editor'));
    split=button('split','','split',()=>arrange(d.contentSplit()?'center':'right'),'源码与 HDL 分屏 / 合并');
    const records=el('div','desk-records');records.id='desk-records';
    const examples=el('div','desk-examples');examples.id='desk-examples';
    for(const file of ['atlas_top.sv','atlas_csr.sv']){
      const b=wb.btn('打开内置示例 '+file,null,SF.lab.handle(()=>app.openAtlasSource(file)),'desk-action');
      b.replaceChildren(el('small','','SV'),el('span','',file));examples.append(b);
    }
    holder.append(strip,doc,examples,records,active,split,button('close-hdl','','close',()=>SF.traceNative.active()?SF.traceNative.closeCurrent():d.closePanel('hdl'),'关闭 HDL 视图'));
    const band=el('div','desk-band');
    head.before(band);band.append(holder,head);
    waveButton=button('wave','波形','deskWave',wave,'打开波形');
    merge=button('arrange','','split',()=>arrange(d.contentSplit()?'center':'right'),'与 HDL 分屏 / 合并');
    get('tabs').after(waveButton,merge);
    const lens=el('div','desk-drop');get('dock-root').append(lens);
    const clear=()=>{
      drag=null;lens.hidden=true;document.querySelectorAll('.desk-before,.desk-after').forEach(n=>n.classList.remove('desk-before','desk-after'));
    };
    clear();
    const tabOf=e=>e.target.closest('#tabs .tab,.desk-mirror .tab');
    document.addEventListener('dragstart',e=>{
      const t=tabOf(e),rec=e.target.closest('[data-desk-record]');
      if(!d.contentMode()||!t&&!rec)return;
      drag=rec?{id:rec.dataset.deskRecord}:{path:t.dataset.path};
      e.dataTransfer.setData('application/x-digwriter-tab','document');e.dataTransfer.effectAllowed='move';
    });
    function landing(e){
      const t=tabOf(e);
      if(t){const r=t.getBoundingClientRect();return {tab:t,after:e.clientX>r.left+r.width/2};}
      const pane=e.target.closest('#hdl-panel,#workspace,#viewer-pane,.dock-host-editor');
      if(!pane||d.contentSplit())return null;
      const r=pane.getBoundingClientRect(),k=(e.clientX-r.left)/r.width;
      return k<.28||k>.72?{side:k<.28?'right':'left',r}:null;
    }
    document.addEventListener('dragover',e=>{
      if(!drag)return;
      e.preventDefault();e.stopPropagation();
      document.querySelectorAll('.desk-before,.desk-after').forEach(n=>n.classList.remove('desk-before','desk-after'));
      const to=landing(e);lens.hidden=!to?.side;
      if(to?.tab)to.tab.classList.add(to.after?'desk-after':'desk-before');
      if(to?.side){
        const {r,side}=to;
        Object.assign(lens.style,{left:(r.left+(side==='right'?0:r.width/2))+'px',top:r.top+'px',width:r.width/2+'px',height:r.height+'px'});
        lens.textContent=side==='right'?'左侧打开文档':'右侧打开文档';
      }
    },true);
    document.addEventListener('drop',e=>{
      if(!drag)return;
      e.stopPropagation();e.preventDefault();
      const from=drag,to=landing(e);clear();
      if(from.id){if(to?.side)SF.deskPair.wave(from.id,to.side==='right'?'left':'right');return;}
      const path=from.path;
      if(to?.tab)app.moveDocument(path,to.tab.dataset.path,to.after);
      else if(to?.side){
        app.retainDocument(path);
        if(d.isPanelVisible('editor')&&SF.deskPair.canCompare(path))SF.deskPair.document(path,to.side==='right'?'left':'right');
        else{if(!d.isPanelOpen('hdl'))wave();d.arrangeContent(to.side);openDocument(path);}
      }
    },true);
    document.addEventListener('dragend',clear);
    const renderTime=()=>{
      if(!d.contentMode())return;
      const record=SF.scope.info(),points=Array.from(SF.measures?.book().points.values()||[]).sort((a,b)=>a.index-b.index).slice(0,2);
      const fmt=t=>record.seconds&&t<=BigInt(Number.MAX_SAFE_INTEGER)?SF.scope.td.scaled(Number(t),record.seconds,8):String(t)+' '+record.unit;
      let label='';
      if(record.active&&record.count&&d.isPanelVisible('hdl')){
        label=points.map(p=>p.id+' '+fmt(p.t)).join('    ');
        if(points.length===2){const delta=points[1].t-points[0].t;label+='    Δ '+fmt(delta<0n?-delta:delta);}
        if(!label)label=record.signals.length+' 个信号';
      }
      if(label!==time.textContent){
        time.replaceChildren();
        label.split('    ').forEach((piece,i)=>{
          if(i)time.append('    ');
          time.append(el('span',i===0?'a':i===1?'b':'',piece));
        });
      }
    };
    SF.scope.when('measures',renderTime);
    SF.scope.when('bind',sync);
    SF.contentDesk.time=renderTime;
    strip.addEventListener('wheel',e=>{
      if(strip.scrollWidth>strip.clientWidth){strip.scrollLeft+=e.deltaY;e.preventDefault();}
    },{passive:false});
  }
  function paint(){
    frame=0;
    SF.deskPair.sync();
    if(!d.contentMode()){
      if(focus)leaveFocus();
      if(mounted)for(const b of document.querySelectorAll('#tabs .tab'))b.draggable=false;
      return;
    }
    if(!mounted)mount();
    const splitView=d.contentSplit(),items=app.documentTabs();
    strip.hidden=splitView||!items.length;get('desk-editor').hidden=splitView||items.length>0;
    mirror(splitView?[]:items,'');
    for(const b of document.querySelectorAll('#tabs .tab'))b.draggable=true;
    const w=SF.scope.info(),label=w.origin==='desk-atlas'?'sim.vcd · 示例':w.count?w.name:'波形';
    const example=w.origin==='desk-atlas'&&!items.length&&!splitView;
    get('desk-examples').hidden=!example;
    if(example)get('desk-editor').hidden=true;
    const list=get('desk-records'),records=SF.traceNative?.recordings?.()||[];
    const key=records.map(s=>s.id).join(',');
    if(list.dataset.key!==key){
      list.dataset.key=key;list.replaceChildren();
      for(const item of records){
        const select=wb.btn(item.path,'scopeMeasure',()=>SF.traceNative.activate(item.id),'desk-action');
        select.draggable=true;select.dataset.deskRecord=item.id;
        select.append(el('span','',item.name));
        list.append(select,wb.btn('关闭 '+item.name,'close',()=>SF.traceNative.closeParked(item.id),'desk-action'));
      }
    }
    for(const b of [get('desk-active'),waveButton]){
      if(captions.get(b).textContent!==label)captions.get(b).textContent=label;
      b.title='波形 · '+label;
    }
    get('desk-active').classList.toggle('current',w.active);
    waveButton.hidden=splitView;
    for(const b of [split,merge]){
      b.title=splitView||SF.deskPair.active()?'合并分屏':'左右分屏 · 可拖动标签到两侧';
      b.classList.toggle('current',splitView||SF.deskPair.active());
    }
    for(const [id] of tools)get('desk-'+id).setAttribute('aria-pressed',String(d.isPanelVisible(id)));
    const currentTool=d.toolForDesk();
    if(currentTool)lastTool=currentTool;
    get('desk-pin').hidden=get('desk-pop').hidden=!currentTool;
    get('desk-pin').setAttribute('aria-pressed',String(!!currentTool&&d.pinnedTool()===currentTool));
    const title=get('ws-name').textContent||'工作区';
    if(captions.get(get('desk-workspace')).textContent!==title)captions.get(get('desk-workspace')).textContent=title;
    SF.deskNav.refresh();
    SF.contentDesk.time();
    const active=d.currentPanel();
    if(active!==previous){previous=active;document.body.dataset.deskActive=active;}
  }
  function sync(){if(window.document?.body&&!frame&&(mounted||d.contentMode()))frame=requestAnimationFrame(paint);}
  SF.contentDesk={sync,syncFlow,welcome,openTool,project,arrange};
  for(const ev of ['sf:dock-panel-shown','sf:panels-changed','sf:workspace-changed'])document.addEventListener(ev,sync);
  sync();
})(window.SF);
