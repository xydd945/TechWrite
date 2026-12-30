/* Content desk: one category row per Dockview group, one contextual row
   for its active members. Keep document virtualization and native readers. */
(function(SF){
  'use strict';
  const d=SF.dock,app=SF.appActions,{btn,el}=SF.workbench;
  const categories=[
    ['阅读','figures annot terms annex refs','outline'],
    ['运行','lab-make-output lab-simulation lab-debug lab-verification','run'],
    ['分析','lab-measure lab-transactions lab-spectrum lab-memory lab-fsm','scopeMeasure'],
    ['设备','lab-serial lab-network lab-pcie','remote'],
    ['辅助','calc lab-properties lab-extensions','tune']
  ];
  const fileKinds={html:['HTML','code'],pdf:['PDF','PDF'],md:['文档','MD'],code:['源码','code'],
    image:['图片','figures'],drawio:['绘图','figures'],circuit:['电路','hdl']};
  const kinds=new Map(),bars=new Map();
  for(const [name,ids,icon] of categories)for(const id of ids.split(' '))kinds.set(id,{name,icon});
  const category=id=>kinds.get(id)?.name||id;
  const title=id=>d.panelState(id)?.title||id;
  const activeGroup=()=>{
    const groups=d.deskGroups();
    return groups.find(g=>g.active===d.currentPanel())||groups.find(g=>g.ids.includes('editor'))||groups[0];
  };
  const glyph=id=>SF.workbench.views().find(v=>v.id===id)?.glyph||kinds.get(id)?.icon||id;
  function fileIcon(kind,t){
    if(kind==='code'){
      const ext=t.path.split('/').at(-1).split('.').at(-1);
      return ext.length>5?'SRC':ext.toUpperCase();
    }
    return ({html:'HTML',md:'MD',pdf:'PDF',image:'IMG',drawio:'DIO',circuit:'CIR'})[kind]||'◇';
  }
  function menu(trigger,groups,where){
    const root=el('div','dw-menu wb-more'),box=trigger.getBoundingClientRect();
    document.body.append(root);
    const done=()=>{trigger.setAttribute('aria-expanded','false');root.remove();};
    trigger.setAttribute('aria-expanded','true');
    if(!SF.actionMenu.show({root,trigger,zone:'desk-tabs',x:where?.clientX??box.left,
      y:where?.clientY??box.bottom+4,groups,onClose:done}))done();
  }

  // Bucket keys are typed so a plug-in cannot collide with a file kind.
  // Remember category and grouped tool order separately for each workspace
  // and preset. File order belongs to the editor, wave order to open readers.
  function preferences(b){
    const layout=SF.layoutStudio?.settings?.();
    const scope=JSON.stringify([layout?.scope||app.getWorkspaceRoot(),layout?.current||'content']);
    if(scope!==b.scope){
      b.scope=scope;b.order=[];
      const pref=SF.lab.read('tab-order.v1.'+scope,{});
      b.ranks=new Map(Object.entries(pref||{}).filter(([,v])=>Array.isArray(v)&&v.every(x=>typeof x==='string')));
    }
    return b.ranks;
  }
  function saveOrder(b,name,keys){
    const ranks=preferences(b),previous=ranks.get(name)||[];
    const present=new Set(keys);
    // Retain hidden panels at their previous indices.
    const next=keys.slice();
    previous.forEach((key,i)=>{if(!present.has(key))next.splice(i,0,key)});
    ranks.set(name,next);
    if(SF.sessions?.enabled?.()!==false)SF.lab.save('tab-order.v1.'+b.scope,Object.fromEntries(ranks));
  }
  function ordered(items,order,key){
    if(!order?.length)return items;
    const ranks=new Map(order.map((id,i)=>[id,i]));
    return items.sort((a,b)=>(ranks.get(key(a))??order.length)-(ranks.get(key(b))??order.length));
  }
  function model(group,bar){
    const rows=new Map(),active=group.active,selected=app.activeDocument();
    function add(key,name,icon,member){
      let row=rows.get(key);
      if(!row){row={key,name,icon,items:[]};rows.set(key,row);}
      row.items.push(member);
      if(member.active)row.selected=member;
    }
    if(group.ids.includes('editor')){
      const docs=app.documentTabs();
      for(const t of docs){
        const [kind,icon]=fileKinds[t.kind]||['文件','files'];
        add('file:'+t.kind,kind,icon,{type:'file',id:t.path,label:t.title,doc:t,
          active:active==='editor'&&t.path===selected,open:()=>app.activateDocument(t.path),
          close:()=>app.closeDocument(t.path)});
      }
      if(!docs.length){
        const atlas=SF.scope.info().origin==='desk-atlas'&&active!=='editor';
        add('editor',atlas?'示例源码':'编辑区','code',{type:'panel',id:'editor',label:atlas?'示例源码':'编辑区',
          active:active==='editor',open:()=>atlas?app.openAtlasSource('atlas_top.sv'):d.revealPanel('editor')});
      }
    }
    for(const id of group.ids){
      if(id==='editor'||id==='remote')continue;
      if(id==='hdl'){
        const info=SF.scope.info(),t=SF.traceNative,session=t.active();
        if(!info.count&&!session&&!info.active)add('wave','波形','deskWave',{type:'panel',id,label:'波形',active:active===id,open(){d.revealPanel('hdl')}});
        if(info.count||session||info.active){
          const name=info.origin==='desk-atlas'?'sim.vcd · 示例':info.name||'波形';
          const live={type:'wave',id:session?.id||'current',label:name,active:active===id&&info.active,
            open(){d.revealPanel('hdl');SF.hdl.show('wave');},
            close:session?()=>t.active()===session&&t.closeCurrent():null};
          const records=t.recordings().map(r=>({type:'wave',id:r.id,label:r.name,path:r.path,parked:true,
            open:()=>t.activate(r.id),close:()=>t.closeParked(r.id)}));
          // Reader activation changes which entry is parked, never its position.
          const ids=new Set([live.id,...records.map(r=>r.id)]);
          waveOrder=waveOrder.filter(key=>ids.has(key));
          for(const key of ids)if(!waveOrder.includes(key))waveOrder.push(key);
          const byId=new Map([...records,live].map(r=>[r.id,r]));
          for(const key of waveOrder)add('wave','波形','deskWave',byId.get(key));
        }
        continue;
      }
      const kind=kinds.get(id);
      add('panel:'+category(id),kind?.name||title(id),kind?.icon||glyph(id),{
        type:'panel',id,label:title(id),active:active===id,
        open:()=>d.isPanelOpen(id)&&d.revealPanel(id),close:()=>d.closePanel(id)});
    }
    if(!bar)return [...rows.values()];
    // Closing the earliest file must not move the category under the pointer.
    const ranks=preferences(bar);
    const order=bar.order.filter(key=>rows.has(key));
    for(const key of rows.keys())if(!order.includes(key))order.push(key);
    const file=key=>key==='editor'||key.startsWith('file:');
    bar.order=ordered(order.sort((a,b)=>Number(file(b))-Number(file(a))),ranks.get('categories'),k=>k);
    for(const row of rows.values()){
      if(row.items[0]?.type==='panel')ordered(row.items,ranks.get(row.key),m=>m.id);
    }
    return bar.order.map(key=>rows.get(key));
  }
  let waveOrder=[];
  function remembered(b,row){
    const chosen=row.selected||row.items.find(x=>x.id===b.last.get(row.key))||row.items[0];
    if(row.selected)b.last.set(row.key,chosen.id);
    return chosen;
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
  function open(id){if(d.isPanelOpen(id))d.revealPanel(id);}
  function close(id){
    if(!SF.layoutStudio&&id==='hdl'&&SF.scope.info().active&&SF.traceNative?.active())return SF.traceNative.closeCurrent();
    d.closePanel(id);
  }
  function option(m){
    return {id:'desk.open.'+m.type,label:m.label,title:m.doc?.path||m.path||m.label,
      checked:!!m.active,action:m.open};
  }
  function all(b){
    const groups=b.rows.map(row=>({title:row.name,items:row.items.map(option)}));
    if(SF.scope.info().origin==='desk-atlas'&&b.group.ids.includes('editor')){
      groups.push({title:'Atlas 示例源码',items:['atlas_top.sv','atlas_csr.sv','capture_lane.sv'].map(name=>({
        id:'desk.example.'+name,label:name,glyph:'code',action:()=>app.openAtlasSource(name)
      }))});
    }
    menu(b.list,groups);
  }
  function context(b,row,m,trigger,e,grouped){
    e.preventDefault();e.stopPropagation();
    if(grouped){
      const actions=[{id:'desk.show',label:'切换到此组',action:m.open}];
      if(m.type==='file'){
        actions.push({id:'desk.close-group',label:'关闭此组的 '+row.items.length+' 个文件',
          action:()=>app.closeFileViews(row.items.map(x=>x.id))});
      }else if(m.type==='panel'){
        actions.push({id:'desk.split-group',label:'整组向右分屏',glyph:'split',
          disabled:b.group.ids.length===row.items.length,reason:'当前分屏只有这一组',
          action:()=>{
            if(!d.moveDeskPage(m.id,'right'))return;
            for(const other of row.items)if(other!==m)d.moveDeskPage(other.id,'center',m.id);
            open(m.id);
          }});
      }
      return menu(trigger,[{title:row.name+' · '+row.items.length,items:actions},
        {title:'切换到',items:row.items.map(option)}],e);
    }
    const commands=[];
    if(!m.active)commands.push({id:'desk.activate',label:'切换到此标签',action:m.open});
    if(m.type==='wave'){
      if(m.parked){
        commands.push({id:'desk.separate-wave',label:'波形独立分屏',glyph:'split',action:()=>SF.deskPair.detached(m.id)});
        commands.push({id:'desk.separate-window',label:'波形移到独立窗口',glyph:'window',action:()=>SF.deskPair.detached(m.id,true)});
      }else if(SF.traceNative.active()){
        commands.push({id:'desk.main-wave-window',label:'波形移到独立窗口',glyph:'window',action:()=>SF.screens.detach('hdl')});
      }
      if(m.parked)commands.push({id:'desk.compare',label:'与当前波形并排查看',glyph:'split',action:()=>SF.deskPair.wave(m.id)});
      else if(row.items.length>1)commands.push({id:'desk.compare',label:'与另一波形并排查看',glyph:'split',action:()=>SF.deskPair.wave(row.items.find(t=>t.parked).id)});
      if(m.close)commands.push({id:'desk.close',label:'关闭此波形',glyph:'close',action:m.close});
      else commands.push({id:'desk.fit',label:'波形全览',action:()=>{m.open();SF.hdl.resetWaveView();}});
    }else{
      const canSplit=b.group.ids.length>1||!d.isPanelOpen('editor');
      commands.push({id:'desk.split',label:'向右分屏',glyph:'split',disabled:!canSplit,reason:'此分屏只有一个面板',
        action:()=>{if(b.group.ids.length===1)d.revealPanel('editor');d.moveDeskPage(m.id,'right');}});
      if(d.deskGroups().length>1)commands.push({id:'desk.merge',label:'合并到另一分屏',action:()=>d.moveDeskPage(m.id,'center')});
      commands.push({id:'desk.detach',label:'在独立窗口中打开',glyph:'window',disabled:!SF.screens?.can(),
        reason:'需要桌面版窗口服务',action:()=>SF.screens.toggle(m.id)});
      if(m.id==='terminal')commands.push({id:'desk.hosts',label:SF.terminalRail?.shown()?'收起远程侧栏':'展开远程侧栏',
        action:()=>SF.terminalRail.toggle()});
      if(m.id==='hdl'||m.id==='editor')commands.push({id:'desk.hide',label:'隐藏'+m.label+'面板',action:()=>d.closePanel(m.id)});
      else commands.push({id:'desk.close',label:'关闭此标签',glyph:'close',action:m.close});
    }
    menu(trigger,[{title:m.label,items:commands}],e);
  }
  function makeTab(b,row,m,top){
    const grouped=top&&row.items.length>1;
    const box=el('div','desk-page'),active=top?!!row.selected:!!m.active;
    box.classList.toggle('current',active);box.dataset.kind=row.name;
    box.dataset.orderKey=top?row.key:m.id;
    if(m.type==='panel')box.dataset.deskPanel=m.id;
    box.dataset.deskType=m.type;
    if(m.type==='wave'&&!m.parked)box.dataset.deskPanel='hdl';
    const name=grouped?row.name:m.label;
    const tab=btn(name,null,m.open,'desk-page-title');
    tab.replaceChildren();
    if(top){
      if(m.doc&&['html','pdf','md'].includes(m.doc.kind)&&!grouped)tab.append(el('small','tier-format',fileIcon(m.doc.kind,m.doc)));
      else tab.append(SF.glyph.icon(m.doc?.kind==='pdf'?'files':m.doc?.kind==='md'?'edit':row.icon));
    }
    tab.append(el('span','',name));
    tab.title=grouped?row.name+' · '+row.items.length+' 项':m.doc?.path||m.path||m.label;
    tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(active));
    if(grouped){
      const count=el('span','desk-page-count',String(row.items.length));
      tab.append(count);tab.setAttribute('aria-label',row.name+'，'+row.items.length+' 项');
    }
    if(m.doc&&!grouped){
      box.dataset.deskFile='';box.dataset.path=m.id;
      box.classList.toggle('desk-preview',!!m.doc.preview);
      tab.ondblclick=()=>app.retainDocument(m.id);
    }
    if(m.parked&&!grouped)tab.dataset.deskRecord=m.id;
    tab.draggable=true;
    box.append(tab);
    if(top&&row.items.some(x=>x.doc?.dirty))box.append(el('span','tier-dirty','●'));
    if(!grouped&&m.close){
      box.append(btn('关闭 '+name,'close',m.close,'desk-page-close'));
      box.addEventListener('auxclick',e=>{if(e.button===1){e.preventDefault();m.close();}});
    }
    if(!m.doc||grouped){
      // Dockview's capture handler otherwise substitutes the active panel.
      box.setAttribute('data-own-context-menu','1');
      box.addEventListener('contextmenu',e=>context(b,row,m,tab,e,grouped));
    }
    return box;
  }
  function build(header){
    const rail=el('div','desk-pages'),pages=el('div','desk-page-set');
    const secondary=el('div','desk-pages desk-members'),docs=el('div','desk-mirror'),leaves=el('div','desk-page-set');
    const controls=el('div','desk-page-tools');
    const b={header,rail,pages,controls,secondary,strip:docs,leaves,order:[],last:new Map(),byPath:new Map()};
    for(const [node,label] of [[pages,'类别'],[docs,'当前分类中的文件'],[leaves,'当前分类中的工具']]){
      node.setAttribute('role','tablist');node.setAttribute('aria-label',label);
    }
    b.draw=SF.tabStrip(docs,{path:v=>v,icon:fileIcon,activate:path=>app.activateDocument(path),
      close:app.closeDocument,retain:app.retainDocument,move:app.moveDocument});
    const orderKey=node=>node.dataset.orderKey;
    SF.tabOrder.bind(pages,'.desk-page',orderKey,(from,to,after)=>{
      const next=b.rows.map(r=>r.key);
      if(!SF.tabOrder.move(next,from,to,after))return;
      saveOrder(b,'categories',next);
      b.order=next;sync();
    });
    SF.tabOrder.bind(leaves,'.desk-page',orderKey,(from,to,after)=>{
      const row=b.rows.find(r=>r.selected);
      if(!row)return;
      const next=row.items.map(m=>m.id);
      if(!SF.tabOrder.move(next,from,to,after))return;
      if(row.key==='wave')waveOrder=next;
      else saveOrder(b,row.key,next);
      sync();
    });
    b.list=btn('所有标签','downSmall',()=>all(b));
    const add=btn('新建文档','add',()=>document.getElementById('btn-tab-new').click());
    b.split=btn('左右分屏','split',()=>toggle(b));
    for(const [key,button] of [['new',add],['split',b.split],['list',b.list]])button.dataset.deskAction=key;
    controls.setAttribute('role','toolbar');controls.setAttribute('aria-label','编辑区操作');
    controls.append(add,b.split,b.list);
    rail.append(pages);secondary.append(docs,leaves);header.prepend(rail);header.append(secondary);
    const actions=header.querySelector('.dv-right-actions-container');
    if(actions)actions.before(controls);else header.append(controls);
    for(const node of [rail,controls,secondary]){
      node.addEventListener('mousedown',e=>{if(e.button===2||e.button===0&&!e.target.closest('[draggable=true]'))e.preventDefault();e.stopPropagation();});
      node.addEventListener('pointerdown',e=>e.stopPropagation());
      node.addEventListener('wheel',e=>{
        const own=e.target.closest('.desk-mirror,.desk-page-set');
        if(own&&own.scrollWidth>own.clientWidth){
          own.scrollLeft+=e.deltaX||e.deltaY;e.preventDefault();
        }
      },{passive:false});
    }
    for(const node of [pages,leaves])node.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      const buttons=[...node.querySelectorAll('[role=tab]')],at=buttons.indexOf(e.target);
      if(at<0)return;
      e.preventDefault();e.stopPropagation();
      const k=e.key==='Home'?0:e.key==='End'?buttons.length-1:(at+(e.key==='ArrowLeft'?-1:1)+buttons.length)%buttons.length;
      buttons[k]?.focus();
    });
    header.classList.add('desk-page-header');
    bars.set(header,b);return b;
  }
  function reveal(node,selector){
    const selected=node.querySelector(selector);
    if(!selected||!node.clientWidth)return;
    const x=selected.offsetLeft,end=x+selected.offsetWidth;
    if(end>node.scrollLeft+node.clientWidth)node.scrollLeft=end-node.clientWidth;
    if(x<node.scrollLeft)node.scrollLeft=x;
  }
  function paint(b,group,count){
    b.group=group;
    const rows=b.rows=model(group,b),current=rows.find(r=>r.selected);
    const split=count>1||SF.deskPair.active();
    b.split.title=split?'合并分屏':'左右分屏';
    b.split.setAttribute('aria-label',b.split.title);
    b.split.setAttribute('aria-pressed',String(split));
    const expanded=current?.items.length>1,files=expanded&&current.selected.type==='file';
    b.header.classList.toggle('tier-open',!!expanded);
    b.secondary.hidden=!expanded;b.strip.hidden=!files;b.leaves.hidden=!expanded||files;
    const docs=files?current.items.map(x=>x.doc):[];
    const byPath=new Map();
    for(const t of docs)byPath.set(t.path,Object.assign(b.byPath.get(t.path)||{},t));
    b.byPath=byPath;
    b.draw([...byPath.values()],files?current.selected.id:'');
    const sig=JSON.stringify(rows.map(row=>[row.key,row.selected?.id,row.items.map(x=>[x.id,x.label,x.doc?.preview,x.doc?.dirty])]));
    if(b.signature===sig)return;
    b.signature=sig;
    b.pages.replaceChildren(...rows.map(row=>makeTab(b,row,remembered(b,row),true)));
    b.leaves.replaceChildren(...(expanded&&!files?current.items.map(m=>makeTab(b,current,m,false)):[]));
    reveal(b.pages,'.current');
    if(files)reveal(b.strip,'.active');else if(expanded)reveal(b.leaves,'.current');
  }
  function remove(b){
    b.header.classList.remove('desk-page-header','tier-open');b.rail.remove();b.controls.remove();b.secondary.remove();bars.delete(b.header);
  }
  function sync(){
    const groups=d.deskGroups(),used=new Set();
    for(const group of groups){
      if(!group.header?.isConnected||!group.ids.length)continue;
      used.add(group.header);paint(bars.get(group.header)||build(group.header),group,groups.length);
    }
    for(const b of bars.values())if(!used.has(b.header))remove(b);
  }
  function cycle(delta){
    const group=activeGroup();
    if(!group)return false;
    const pages=model(group,bars.get(group.header)).flatMap(row=>row.items);
    if(!pages.length)return false;
    const index=pages.findIndex(p=>p.active);
    pages[(index+delta+pages.length)%pages.length].open();
    return true;
  }
  function closeActive(){
    const group=activeGroup();
    if(!group||group.active==='editor')return false;
    close(group.active);return true;
  }
  function clear(){for(const b of bars.values())remove(b);waveOrder=[];}
  SF.deskTabs={sync,clear,category,cycle,closeActive};
})(window.SF);
