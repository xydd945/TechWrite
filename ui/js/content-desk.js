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
  let frame=0,mounted=false,drag=null,mirror,strip,waveButton,split,merge,previous='';
  const captions=new Map();
  function button(id,text,glyph,run,tip=text){
    const b=wb.btn(tip,glyph,run,'desk-action');
    b.id='desk-'+id;
    if(text){const n=el('span','',text);b.append(n);captions.set(b,n);}
    return b;
  }
  const wave=()=>{wb.open('hdl');SF.hdl.show('wave');};
  function arrange(side){
    if(!d.isPanelOpen('hdl'))wave();
    d.arrangeContent(side);sync();
  }
  function mount(){
    mounted=true;
    const title=get('tabbar'),foot=get('studio-foot'),editor=get('editor-tabstrip');
    const search=button('commands','搜索文件或命令','search',()=>SF.cmdPalette.open(),'搜索命令 · Ctrl+Shift+P');
    search.append(el('kbd','','Ctrl ⇧ P'));
    title.querySelector('.tb-spacer').before(search);
    title.querySelector('.tb-logo').append(el('strong','desk-brand','DigWriter'));
    const links=el('nav','desk-nav');
    links.append(button('files','文件','files',()=>get('btn-open-folder').click(),'打开工作区'),
      button('hierarchy','层级','hdl',()=>{wb.open('hdl');SF.hdl.show('design');}),
      button('find','搜索','search',()=>SF.workspaceSearch.open(),'工作区搜索'));
    get('files-panel').prepend(links);
    const project=button('project','工程流程','run',()=>{wb.open('hdl');SF.hdl.show('project');},'查看源码和 Makefile 流程');
    get('files-panel').append(project);
    const area=el('nav','desk-tools');
    for(const [id,title,glyph] of tools)area.append(button(id,title,glyph,()=>d.toggleDeskTool(id)));
    foot.append(area);
    const time=el('span','desk-time');time.id='desk-time';foot.prepend(time);
    const openDocument=path=>app.activateDocument(path);
    const head=get('hdl-panel').querySelector('.hdl-head');
    const holder=el('div','desk-strip');
    strip=el('div','desk-mirror');strip.setAttribute('role','tablist');
    mirror=SF.tabStrip(strip,{path:v=>v,icon:kind=>({pdf:'PDF',code:'SV',md:'MD'})[kind]||'◇',
      activate:openDocument,close:app.closeDocument,retain:app.retainDocument,move:app.moveDocument});
    const active=button('active','波形','scopeMeasure',wave,'查看波形');
    const doc=button('editor','编辑区','edit',()=>d.revealPanel('editor'));
    split=button('split','','split',()=>arrange(d.contentSplit()?'center':'right'),'源码与 HDL 分屏 / 合并');
    const records=el('div','desk-records');records.id='desk-records';
    holder.append(strip,doc,records,active,split,button('close-hdl','','close',()=>d.closePanel('hdl'),'关闭 HDL 视图'));
    const band=el('div','desk-band');
    head.before(band);band.append(holder,head);
    waveButton=button('wave','波形','scopeMeasure',wave,'打开波形');
    merge=button('arrange','','split',()=>arrange(d.contentSplit()?'center':'right'),'与 HDL 分屏 / 合并');
    get('tabs').after(waveButton,merge);
    const lens=el('div','desk-drop');get('dock-root').append(lens);
    const clear=()=>{
      drag=null;lens.hidden=true;document.querySelectorAll('.desk-before,.desk-after').forEach(n=>n.classList.remove('desk-before','desk-after'));
    };
    clear();
    const tabOf=e=>e.target.closest('#tabs .tab,.desk-mirror .tab');
    document.addEventListener('dragstart',e=>{
      const t=tabOf(e);if(!t||!d.contentMode())return;
      drag=t.dataset.path;e.dataTransfer.setData('application/x-digwriter-tab','document');e.dataTransfer.effectAllowed='move';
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
      if(to?.tab)app.moveDocument(from,to.tab.dataset.path,to.after);
      else if(to?.side){app.retainDocument(from);arrange(to.side);openDocument(from);}
    },true);
    document.addEventListener('dragend',clear);
    const renderTime=()=>{
      if(!d.contentMode())return;
      const record=SF.scope.info(),points=Array.from(SF.measures?.book().points.values()||[]).slice(0,2);
      const fmt=t=>record.seconds&&t<=BigInt(Number.MAX_SAFE_INTEGER)?SF.scope.td.scaled(Number(t),record.seconds,8):String(t)+' '+record.unit;
      let label='';
      if(record.active&&record.count&&d.isPanelVisible('hdl')){
        label=points.map(p=>p.id+' '+fmt(p.t)).join('    ');
        if(points.length===2){const delta=points[1].t-points[0].t;label+='    Δ '+fmt(delta<0n?-delta:delta);}
        if(!label)label=record.signals.length+' 个信号';
      }
      if(label!==time.textContent)time.textContent=label;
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
    if(!d.contentMode()){
      if(mounted)for(const b of document.querySelectorAll('#tabs .tab'))b.draggable=false;
      return;
    }
    if(!mounted)mount();
    const splitView=d.contentSplit(),items=app.documentTabs();
    strip.hidden=splitView||!items.length;get('desk-editor').hidden=splitView||items.length>0;
    mirror(splitView?[]:items,'');
    for(const b of document.querySelectorAll('#tabs .tab'))b.draggable=true;
    const w=SF.scope.info(),label=w.count?w.name:'波形';
    const list=get('desk-records'),records=SF.traceNative?.recordings?.()||[];
    const key=records.map(s=>s.id).join(',');
    if(list.dataset.key!==key){
      list.dataset.key=key;list.replaceChildren();
      for(const item of records){
        const select=wb.btn(item.path,'scopeMeasure',()=>SF.traceNative.activate(item.id),'desk-action');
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
      b.title=splitView?'合并分屏':'左右分屏';
      b.classList.toggle('current',splitView);
    }
    for(const [id] of tools)get('desk-'+id).setAttribute('aria-pressed',String(d.isPanelVisible(id)));
    SF.contentDesk.time();
    const active=d.currentPanel();
    if(active!==previous){previous=active;document.body.dataset.deskActive=active;}
  }
  function sync(){if(window.document?.body&&!frame&&(mounted||d.contentMode()))frame=requestAnimationFrame(paint);}
  SF.contentDesk={sync};
  for(const ev of ['sf:dock-panel-shown','sf:panels-changed','sf:workspace-changed'])document.addEventListener(ev,sync);
  sync();
})(window.SF);
