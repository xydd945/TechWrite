/* One tab strip per non-floating content group. Keep document virtualization,
   panel instances and Dockview's own action component alive across switches. */
(function(SF){
  'use strict';
  const d=SF.dock,app=SF.appActions,{btn,el}=SF.workbench;
  const categories=[
    ['阅读','outline figures annot terms annex refs','outline'],
    ['运行','terminal lab-make-output lab-simulation lab-debug','terminal'],
    ['分析','lab-measure lab-transactions lab-spectrum lab-memory lab-fsm','scopeMeasure'],
    ['连接','remote lab-serial lab-network lab-pcie','remote'],
    ['辅助','calc lab-properties lab-extensions','tune']
  ];
  const kinds=new Map();
  for(const [title,ids,glyph] of categories)for(const id of ids.split(' '))kinds.set(id,{title,glyph});
  function category(id){return kinds.get(id)?.title||id;}
  const bars=new Map();
  const title=id=>d.panelState(id)?.title||id;
  function label(id){
    if(id!=='hdl'||!SF.scope.info().active)return title(id);
    const w=SF.scope.info();
    return w.origin==='desk-atlas'?'sim.vcd · 示例':w.count?w.name:'波形';
  }
  function open(id){if(d.isPanelOpen(id))d.revealPanel(id);}
  function close(id){
    if(id==='hdl'&&SF.scope.info().active&&SF.traceNative?.active())return SF.traceNative.closeCurrent();
    d.closePanel(id);
  }
  function menu(trigger,groups,where){
    const root=el('div','dw-menu wb-more'),box=trigger.getBoundingClientRect();
    document.body.append(root);
    const done=()=>{trigger.setAttribute('aria-expanded','false');root.remove();};
    trigger.setAttribute('aria-expanded','true');
    if(!SF.actionMenu.show({root,trigger,zone:'desk-tabs',x:where?.clientX??box.left,
      y:where?.clientY??box.bottom+4,groups,onClose:done}))done();
  }
  const item=(id,active)=>({id:'desk.open.'+id,label:label(id),checked:id===active,
    glyph:kinds.get(id)?.glyph||id,action:()=>open(id)});
  function pageMenu(b,id,trigger,e){
    const commands=[
      {id:'desk.split',label:'向右分屏',glyph:'split',action:()=>split(b,id)},
      {id:'desk.detach',label:'在独立窗口中打开',glyph:'window',disabled:!SF.screens?.can(),
        reason:'需要桌面版窗口服务',action:()=>SF.screens.toggle(id)},
      {id:'desk.close',label:'关闭标签',glyph:'close',action:()=>close(id)}
    ];
    menu(trigger,[{title:title(id),items:commands},{title:'常用操作',items:SF.workbench.menuItems(id)}],e);
  }
  function split(b,id){
    if(id==='editor'||id==='hdl')return SF.contentDesk.arrange('right');
    if(b.group.ids.length===1&&!d.isPanelOpen('editor'))d.revealPanel('editor');
    d.moveDeskPage(id,'right');
  }
  function toggle(b){
    if(SF.deskPair.active()){SF.deskPair.close();return;}
    const groups=d.deskGroups();
    if(groups.length<2)return split(b,b.group.active);
    const main=groups.find(g=>g.ids.includes('editor'))||groups[0];
    const target=main.ids[0],active=b.group.active;
    const side=b.group.header===main.header?groups.find(g=>g.header!==main.header):b.group;
    for(const id of side.ids)d.moveDeskPage(id,'center',target);
    open(active);
  }
  function selectGroup(b,ids,button){
    menu(button,[{title:category(ids[0]),items:ids.map(id=>item(id,b.group.active))}]);
  }
  function all(b){
    const rows=b.group.ids.filter(id=>id!=='editor'||!b.docs.length).map(id=>item(id,b.group.active));
    const docs=b.docs.map(t=>({id:'desk.file',label:t.title||SF.basename(t.path),title:t.path,
      checked:b.group.active==='editor'&&t.path===app.activeDocument(),action:()=>app.activateDocument(t.path)}));
    const groups=[{title:'已打开面板',items:rows},{title:'文件',items:docs}];
    menu(b.list,groups.filter(g=>g.items.length));
  }
  function build(header){
    const rail=el('div','desk-pages'),docs=el('div','desk-mirror'),pages=el('div','desk-page-set');
    const controls=el('div','desk-page-tools'),b={header,rail,docs:[],pages,controls,strip:docs,last:new Map(),byPath:new Map()};
    docs.setAttribute('role','tablist');docs.setAttribute('aria-label','文件标签');
    pages.setAttribute('role','tablist');pages.setAttribute('aria-label','工具标签');
    b.draw=SF.tabStrip(docs,{path:v=>v,icon:(kind,t)=>kind==='code'?t.path.split('.').at(-1).toUpperCase().slice(0,4):
      ({md:'MD',pdf:'PDF'})[kind]||'◇',activate:path=>app.activateDocument(path),
      close:app.closeDocument,retain:app.retainDocument,move:app.moveDocument});
    const example=el('div','desk-examples');
    for(const file of ['atlas_top.sv','atlas_csr.sv']){
      const tab=btn('打开示例 '+file,null,SF.lab.handle(()=>app.openAtlasSource(file)),'desk-action');
      tab.replaceChildren(el('small','','SV'),el('span','',file));example.append(tab);
    }
    b.example=example;
    b.list=btn('所有标签','downSmall',()=>all(b));
    const add=btn('新建文档','add',()=>document.getElementById('btn-tab-new').click());
    b.split=btn('左右分屏','split',()=>toggle(b));
    for(const [key,button] of [['new',add],['split',b.split],['list',b.list]])button.dataset.deskAction=key;
    controls.setAttribute('role','toolbar');controls.setAttribute('aria-label','编辑区操作');
    controls.append(add,b.split,b.list);
    rail.append(docs,example,pages);header.prepend(rail);
    const actions=header.querySelector('.dv-right-actions-container');
    if(actions)actions.before(controls);else header.append(controls);
    for(const node of [rail,controls]){
      node.addEventListener('mousedown',e=>{if(e.button===0&&!e.target.closest('[draggable=true]'))e.preventDefault();e.stopPropagation();});
      node.addEventListener('pointerdown',e=>e.stopPropagation());
    }
    rail.addEventListener('wheel',e=>{
      const own=e.target.closest('.desk-mirror,.desk-page-set');
      if(own&&own.scrollWidth>own.clientWidth){
        own.scrollLeft+=e.deltaX||e.deltaY;e.preventDefault();
      }
    },{passive:false});
    pages.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      const buttons=[...pages.querySelectorAll('[role=tab]')],at=buttons.indexOf(e.target);
      if(at<0)return;
      e.preventDefault();e.stopPropagation();
      const k=e.key==='Home'?0:e.key==='End'?buttons.length-1:(at+(e.key==='ArrowLeft'?-1:1)+buttons.length)%buttons.length;
      buttons[k]?.focus();
    });
    header.classList.add('desk-page-header');
    bars.set(header,b);return b;
  }
  function makePage(b,ids){
    const key=category(ids[0]),active=ids.includes(b.group.active);
    const id=active?b.group.active:ids.includes(b.last.get(key))?b.last.get(key):ids[0];
    b.last.set(key,id);
    const box=el('div','desk-page'),caption=label(id);
    box.classList.toggle('current',active);box.dataset.deskPanel=id;box.dataset.kind=key;
    const tab=btn(caption,id==='hdl'&&SF.scope.info().active?'deskWave':kinds.get(id)?.glyph||id,()=>{
      if(active&&ids.length>1)selectGroup(b,ids,tab);else open(id);
    },'desk-page-title');
    tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(active));
    tab.append(el('span','',caption));tab.draggable=true;
    box.append(tab);
    if(ids.length>1){
      const more=btn(key+' · '+ids.length+' 个标签','downSmall',()=>selectGroup(b,ids,more),'desk-page-count');
      more.prepend(el('span','',String(ids.length)));more.setAttribute('aria-haspopup','menu');
      box.append(more);
    }
    box.append(btn('关闭 '+caption,'close',()=>close(id),'desk-page-close'));
    box.addEventListener('auxclick',e=>{if(e.button===1){e.preventDefault();close(id);}});
    box.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();pageMenu(b,id,tab,e);});
    return box;
  }
  function paint(b,group,count){
    b.group=group;
    const isEditor=group.ids.includes('editor'),active=group.active;
    const docs=isEditor?app.documentTabs():[],paths=new Map();
    b.docs=docs.map(t=>{
      const stable=Object.assign(b.byPath.get(t.path)||{},t);
      paths.set(t.path,stable);return stable;
    });
    b.byPath=paths;
    b.strip.hidden=!docs.length;
    b.draw(b.docs,active==='editor'?app.activeDocument():'');
    const demo=isEditor&&active==='hdl'&&!docs.length&&SF.scope.info().origin==='desk-atlas';
    b.example.hidden=!demo;
    if(active==='editor'&&b.lastFile!==app.activeDocument()){
      b.lastFile=app.activeDocument();
      const chosen=b.strip.querySelector('.tab.active');
      if(chosen&&b.strip.clientWidth){
        const x=chosen.offsetLeft;
        if(x<b.strip.scrollLeft)b.strip.scrollLeft=x;
        else if(x+chosen.offsetWidth>b.strip.scrollLeft+b.strip.clientWidth)b.strip.scrollLeft=x+chosen.offsetWidth-b.strip.clientWidth;
      }
    }
    const split=count>1||SF.deskPair.active();
    b.split.title=split?'合并分屏':'左右分屏';
    b.split.setAttribute('aria-label',b.split.title);
    b.split.setAttribute('aria-pressed',String(split));
    const members=new Map();
    for(const id of group.ids){
      if(id==='editor'&&(docs.length||demo))continue;
      const type=category(id);if(!members.has(type))members.set(type,[]);
      members.get(type).push(id);
    }
    const records=group.ids.includes('hdl')?SF.traceNative?.recordings()||[]:[];
    const signature=JSON.stringify([active,[...members.values()].map(ids=>ids.map(id=>[id,label(id)])),records.map(x=>x.id)]);
    if(b.signature===signature)return;
    b.signature=signature;
    const fragment=document.createDocumentFragment();
    for(const ids of members.values()){
      if(ids[0]==='hdl')for(const rec of records){
        const tab=btn(rec.name,'deskWave',()=>SF.traceNative.activate(rec.id),'desk-page-title');
        tab.draggable=true;tab.dataset.deskRecord=rec.id;tab.append(el('span','',rec.name));
        const entry=el('div','desk-page');
        entry.append(tab,btn('关闭 '+rec.name,'close',()=>SF.traceNative.closeParked(rec.id),'desk-page-close'));
        fragment.append(entry);
      }
      fragment.append(makePage(b,ids));
    }
    b.pages.replaceChildren(fragment);b.pages.hidden=!b.pages.childElementCount;
    const selected=b.pages.querySelector('.current');
    if(selected){
      const end=selected.offsetLeft+selected.offsetWidth;
      if(end>b.pages.scrollLeft+b.pages.clientWidth)b.pages.scrollLeft=end-b.pages.clientWidth;
      if(selected.offsetLeft<b.pages.scrollLeft)b.pages.scrollLeft=selected.offsetLeft;
    }
  }
  function remove(b){
    b.header.classList.remove('desk-page-header');b.rail.remove();b.controls.remove();bars.delete(b.header);
  }
  function sync(){
    const groups=d.deskGroups(),used=new Set();
    for(const group of groups){
      if(!group.header?.isConnected||!group.ids.length)continue;
      used.add(group.header);
      paint(bars.get(group.header)||build(group.header),group,groups.length);
    }
    for(const b of bars.values())if(!used.has(b.header))remove(b);
  }
  function activeGroup(){
    const groups=d.deskGroups();
    return groups.find(g=>g.active===d.currentPanel())||groups.find(g=>g.ids.includes('editor'))||groups[0];
  }
  function cycle(delta){
    const group=activeGroup();
    if(!group)return false;
    const pages=[];
    if(group.ids.includes('editor')){
      const files=app.documentTabs();
      if(!files.length)pages.push({active:group.active==='editor',run:()=>open('editor')});
      for(const t of files)pages.push({active:group.active==='editor'&&app.activeDocument()===t.path,
        run:()=>app.activateDocument(t.path)});
    }
    for(const id of group.ids)if(id!=='editor'){
      if(id==='hdl')for(const r of SF.traceNative.recordings())pages.push({run:()=>SF.traceNative.activate(r.id)});
      pages.push({active:group.active===id,run:()=>open(id)});
    }
    if(!pages.length)return false;
    const index=pages.findIndex(p=>p.active);
    pages[(index+delta+pages.length)%pages.length].run();
    return true;
  }
  function closeActive(){
    const group=activeGroup();
    if(!group||group.active==='editor')return false;
    close(group.active);return true;
  }
  function clear(){for(const b of bars.values())remove(b);}
  SF.deskTabs={sync,clear,category,cycle,closeActive};
})(window.SF);
