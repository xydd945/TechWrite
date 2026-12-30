/* A document-first layout on the existing dock. No cloned editors, displays
   or terminal sessions. Both tab strips resolve paths in the live workspace. */
(function(SF){
  'use strict';
  const d=SF.dock,app=SF.appActions,wb=SF.workbench;
  const get=id=>document.getElementById(id);
  const {el}=wb;
  const tools=[
    ['terminal','终端','terminal'],['lab-verification','Log','run'],
    ['lab-transactions','协议事务','scopeDecode'],['lab-measure','测量','scopeMeasure'],
    ['lab-spectrum','FFT 频谱','scopeSpectrum']
  ];
  let frame=0,mounted=false,drag=null,previous='',lastTool='terminal';
  let ready=false,focus=false,beforeFocus=null;
  const captions=new Map();
  function button(id,text,glyph,run,tip=text){
    const b=wb.btn(tip,glyph,run,'desk-action');
    b.id='desk-'+id;
    if(text){const n=el('span','',text);b.append(n);captions.set(b,n);}
    return b;
  }
  const wave=()=>{wb.open('hdl');SF.hdl.show('wave');};
  const project=()=>{if(!SF.hdlPanels)wb.open('hdl');SF.hdl.show('project');};
  function syncFlow(){
    if(!mounted||!d.contentMode())return;
    const flow=SF.hdlWorkflow.state();
    const label=flow.busy?'停止':SF.hdlWorkflow.localYosys(flow)?'Yosys · 原理图':'make '+(flow.target||'lint');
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
      if(!event.ctrlKey||event.altKey||event.shiftKey||event.target?.closest?.('textarea,input,[contenteditable=true],.cm-editor,.xterm,dialog'))return;
      if(event.key.toLowerCase()==='j'){event.preventDefault();if(SF.layoutStudio||d.verificationMode?.())SF.verification?.toggle();else openTool(d.toolForDesk()||lastTool);}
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
    area.append(button('pin','','deskPin',()=>d.pinTool(d.toolForDesk()),'将当前工具分屏或合并'),
      button('pop','','deskPop',()=>SF.screens.toggle(d.toolForDesk()),'在独立窗口中打开'),
      button('dock','','deskDock',()=>openTool(d.toolForDesk()||lastTool),'切换最近工具 · Ctrl+J'));
    foot.append(area);
    const time=el('span','desk-time');time.id='desk-time';foot.prepend(time);
    foot.prepend(button('workspace','工作区','deskBranch',()=>get('btn-open-folder').click(),'切换工作区'));
    const openDocument=path=>app.activateDocument(path);
    const lens=el('div','desk-drop');get('dock-root').append(lens);
    const hide=()=>{
      lens.hidden=true;document.querySelectorAll('.desk-before,.desk-after').forEach(n=>n.classList.remove('desk-before','desk-after'));
    };
    const clear=()=>{drag=null;hide()};
    SF.contentDesk.hideTabDrop=hide;SF.contentDesk.clearTabDrag=clear;
    clear();
    const tabOf=e=>e.target.closest('#tabs .tab,.desk-mirror .tab,[data-desk-file]');
    document.addEventListener('dragstart',e=>{
      const t=tabOf(e),rec=e.target.closest('[data-desk-record]'),page=e.target.closest('[data-desk-panel]');
      if(!d.contentMode()||!t&&!rec&&!page)return;
      drag=page?{panel:page.dataset.deskPanel}:rec?{id:rec.dataset.deskRecord}:{path:t.dataset.path};
      e.dataTransfer.setData('application/x-digwriter-tab','document');e.dataTransfer.effectAllowed='move';
    });
    function landing(e){
      if(drag.panel){
        const head=e.target.closest('.desk-page-header');
        const host=e.target.closest('.dock-host[data-panel-id]');
        const target=d.deskGroups().find(g=>g.header===head||host&&g.ids.includes(host.dataset.panelId));
        if(!target)return null;
        const r=(host||head).getBoundingClientRect(),k=(e.clientX-r.left)/r.width;
        const middle=e.target.closest('.desk-page-header')||k>=.28&&k<=.72;
        return {panel:target.active,side:middle?'center':k<.28?'right':'left',r};
      }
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
        if(side==='center'){lens.style.left=r.left+'px';lens.style.width=r.width+'px';}
        lens.textContent=side==='center'?'合并为标签':(side==='right'?'左侧分屏':'右侧分屏');
      }
    },true);
    document.addEventListener('drop',e=>{
      if(!drag)return;
      e.stopPropagation();e.preventDefault();
      const from=drag,to=landing(e);clear();
      if(from.panel){if(to?.panel)d.moveDeskPage(from.panel,to.side==='center'?'center':to.side==='left'?'right':'left',to.panel);return;}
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

  }
  function paint(){
    frame=0;
    SF.deskPair.sync();
    if(!d.isActive()||!d.contentMode()){
      if(focus)leaveFocus();
      SF.deskTabs.clear();
      return;
    }
    if(!mounted)mount();
    SF.terminalRail?.sync();
    SF.deskTabs.sync();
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
