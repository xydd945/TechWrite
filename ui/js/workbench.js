/* Command and selection ownership lives in the shell. The dock, palette,
   context menus and extensions request fresh descriptors when invoked. */
(function(SF){
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const views=new Map(),providers=new Map(),listeners=new Map(),locks=new Set(),headers=new Set();
  const registryKey='sf-desk-toolbar-v1',lockKey='sf-desk-follow-locks-v1';
  const el=(tag,css,text)=>{
    const node=document.createElement(tag);
    if(css)node.className=css;
    if(text!=null)node.textContent=text;
    return node;
  };
  const btn=(label,icon,action,css='')=>{
    const b=el('button',css);b.type='button';b.setAttribute('aria-label',label);b.title=label;
    if(icon)b.append(SF.glyph.icon(icon));else b.textContent=label;
    b.addEventListener('click',action);return b;
  };
  const announce=(name,detail)=>document.dispatchEvent(new CustomEvent('sf:'+name,{detail}));
  const strings=items=>Array.isArray(items)?[...new Set(items.filter(k=>typeof k==='string'&&/^[\w.-]{1,150}$/.test(k)))]:[];
  let prefs=Object.create(null),selection=null,properties=null,statusEl,refreshFrame=0;
  try{
    const raw=JSON.parse(localStorage.getItem(registryKey)||'{}');
    for(const [key,v] of Object.entries(raw))if(v && typeof v==='object')prefs[key]={order:strings(v.order),hidden:strings(v.hidden),pinned:strings(v.pinned)};
    for(const key of strings(JSON.parse(localStorage.getItem(lockKey)||'[]')))locks.add(key);
  }catch{}
  function save(key,value){
    try{localStorage.setItem(key,JSON.stringify(value));return true;}
    catch{SF.toast?.('本地空间不足，偏好未保存');return false;}
  }
  function status(text){
    if(!statusEl){
      statusEl=el('button','wb-status');statusEl.type='button';statusEl.id='wb-status';
      statusEl.setAttribute('role','status');
      statusEl.onclick=()=>open('lab-properties');
      const footer=document.getElementById('studio-foot');
      if(footer)footer.prepend(statusEl);else document.getElementById('tabbar')?.insertBefore(statusEl,document.getElementById('tb-winctl'));
    }
    statusEl.textContent=text||'';statusEl.title=text||'';statusEl.hidden=!text;
  }
  function lock(panel,value=!locks.has(panel)){
    if(value)locks.add(panel);else locks.delete(panel);
    save(lockKey,[...locks]);refresh();announce('view-lock',{panel,locked:value});
    return value;
  }
  function follow(panel,listener){
    if(!listeners.has(panel))listeners.set(panel,new Set());
    listeners.get(panel).add(listener);
    return ()=>listeners.get(panel)?.delete(listener);
  }
  function inspect(event){
    if(!event || !event.source)return;
    selection=Object.freeze({intent:'preview',...event});
    if(event.status)status(event.status);
    for(const [panel,cbs] of listeners){
      if(panel===event.source||locks.has(panel))continue;
      for(const cb of cbs){
        try{Promise.resolve(cb(selection)).catch(e=>SF.toast?.(String(e?.message||e)));}
        catch(err){SF.toast?.(String(err.message||err));}
      }
    }
    refresh();
  }
  function materialize(id){
    const v=views.get(id);
    if(!v||!SF.dock?.registerView)return false;
    if(!v.node){
      v.node=el('section','wb-surface hidden');
      v.node.id='wb-view-'+id;
      v.node.setAttribute('aria-label',v.title);
      v.node.dataset.wbView=id;
      const hold=document.getElementById('dock-hold');
      if(!hold){v.node=null;return false;}
      hold.append(v.node);
      if(!SF.dock.registerView({...v,node:v.node})){v.node.remove();v.node=null;return false;}
    }
    if(!v.mounted){
      v.mounted=true;
      const controller=v.controller=new AbortController();
      try{
        const result=v.mount(v.node,{id,signal:controller.signal});
        if(typeof result==='function')v.dispose=result;
        else if(result?.then)result.catch(err=>failView(v,controller,err));
      }catch(err){failView(v,controller,err);}
    }
    return true;
  }
  function failView(v,controller,err) {
    if(controller.signal.aborted)return;
    v.node.replaceChildren(el('div','wb-placeholder',String(err?.message||err)),
      btn('重新加载',null,()=>{dispose(v);materialize(v.id);}));
  }
  function dispose(v){
    v.controller?.abort();v.controller=null;
    try{v.dispose?.();}catch{}
    v.dispose=null;v.mounted=false;v.node?.replaceChildren();
  }
  function closed(id){
    const v=views.get(id);
    if(v?.disposeOnClose)dispose(v);
    v?.onClose?.();refresh();
  }
  function define(spec){
    if(!spec?.title || !/^(?:lab|ext)-[a-z0-9-]{1,58}$/.test(spec.id) || typeof spec.mount!=='function')throw Error('面板声明无效');
    const prev=views.get(spec.id);
    if(prev)throw Error('面板已存在 '+spec.id);
    const v={group:'tools',...spec};
    views.set(v.id,v);
    if(SF.dock?.isPanelOpen?.(v.id))materialize(v.id);
    announce('workbench-tools',v.id);
    return ()=>{
      if(views.get(v.id)!==v)return;
      if(v.node){SF.dock.unregisterView(v.id);dispose(v);}
      views.delete(v.id);providers.delete(v.id);listeners.delete(v.id);refresh();
      announce('workbench-tools',v.id);
    };
  }
  function open(id,placement){
    if(views.has(id)&&!materialize(id))return false;
    if(placement&&!SF.dock.isPanelOpen(id))return SF.dock.openPanel(id,placement);
    return SF.dock?.revealPanel(id);
  }
  function title(id){return views.get(id)?.title||SF.dock?.panelState?.(id)?.title||id;}
  function propertyPage(root){
    properties=root;
    const stop=follow('lab-properties',showProperties);
    showProperties(selection);
    return ()=>{stop();properties=null;};
  }
  function showProperties(data){
    if(!properties)return;
    const body=el('div','wb-props'),fragment=document.createDocumentFragment();
    fragment.append(el('div','wb-kicker',data?.kind||'选择属性'),el('h2','wb-object',data?.title||'对象属性'));
    if(!data)fragment.append(el('p','wb-placeholder','选择波形、事务、信号、寄存器或其他工程对象查看详情。'));
    for(const [key,raw] of Object.entries(data?.fields||{})){
      const value=raw?.value??raw;
      const name=el('dt','',key),dd=el('dd');
      if(raw && typeof raw.set==='function'){
        const field=el(raw.choices?'select':'input');
        if(raw.choices)for(const choice of raw.choices)field.add(new Option(choice.label??String(choice),choice.id??choice));
        else field.type=raw.type||'text';
        field.value=value;field.setAttribute('aria-label',key);
        field.onchange=async()=>{try{await raw.set(field.value);}catch(err){field.value=value;SF.toast?.(err.message);}};
        dd.append(field);
      }else dd.textContent=value==null?'—':typeof value==='object'?JSON.stringify(value):String(value);
      body.append(name,dd);
    }
    fragment.append(body);
    for(const cmd of data?.actions||[])fragment.append(btn(cmd.label,null,()=>cmd.action(),'wb-inline'));
    properties.replaceChildren(fragment);
  }
  define({id:'lab-properties',title:'属性',group:'assets',mount:propertyPage,glyph:'tune'});
  const defaults={
    files:['files.open-folder','files.new-doc','files.refresh'],
    outline:['outline.expand-all','outline.collapse-all','outline.refresh'],
    figures:['figures.insert-caption','figures.copy-list','figures.refresh'],
    annot:['annot.refresh','wb.properties','wb.lock'],
    terms:['terms.new','terms.new-table','terms.filter'],
    annex:['annex.new','wb.properties','wb.lock'],
    registers:['registers.view-list','registers.view-map','registers.import','wb.properties'],
    refs:['refs.new','refs.export','wb.properties'],
    terminal:['terminal.new-powershell','terminal.split','terminal.copy','terminal.new-ssh'],
    remote:['remote.new','remote.host-refresh','remote.refresh','remote.terminal','remote.x11'],
    editor:['editor.rendered','editor.source','editor.split','tabbar.new-doc'],
    git:['git.refresh','git.fetch','git.pull','git.commit'],
    kb:['graph.search','graph.overview','graph.canvas','graph.refresh'],
    hdl:['hdl.synth','hdl.filelist','hdl.tab-design','hdl.tab-wave','wb.properties'],
    agent:['agent.new-session','agent.sessions','agent.settings'],
    calc:['calc.copy','calc.mode-int','calc.mode-fixed'],
    ziro:['ziro.editor','ziro.reload','ziro.demo'],
    'lab-properties':['wb.lock','props.sync','wb.adjust']
  };
  const glyphs={
    'editor.rendered':'editor','editor.source':'code','editor.split':'split','terminal.new-powershell':'terminal',
    'registers.view-map':'registers','registers.view-list':'outline','hdl.tab-wave':'hdl','hdl.tab-design':'kb',
    'graph.canvas':'kb','graph.overview':'zoom','graph.refresh':'refresh','calc.mode-int':'calc',
    'calc.mode-fixed':'tune','term.filter':'search','remote.x11':'remote','git.commit':'git','git.pull':'down',
    'git.fetch':'refresh','git.push':'up','remote.terminal':'terminal','hdl.synth':'run'
  };
  const hints={'editor.source':'Ctrl+E','terminal.new-powershell':'Ctrl+`','terminal.split':'Ctrl+Shift+\\',
    'remote.refresh':'F5'};
  function provide(id,fn) {
    if(!providers.has(id))providers.set(id,new Set());
    providers.get(id).add(fn);refresh();
    return ()=>{providers.get(id)?.delete(fn);refresh();};
  }
  function extra(id) {
    const list=[];
    if(id==='terms')list.push({id:'terms.filter',label:'筛选术语',glyph:'search',action:()=>document.getElementById('term-filter')?.focus()});
    for(const fn of providers.get(id)||[]){
      try{list.push(...(fn()||[]));}catch(err){console.warn('panel command provider',id,err);}
    }
    const v=views.get(id);
    if(v?.actions)list.push(...v.actions());
    if(id==='lab-properties')list.push({id:'props.sync',label:'显示最新选择',glyph:'refresh',action:()=>showProperties(selection)});
    else list.push({id:'wb.properties',label:'查看对象属性',glyph:'tune',action:()=>open('lab-properties',{referencePanel:id,direction:'right'})});
    list.push({id:'wb.lock',label:locks.has(id)?'恢复跟随':'锁定当前视图',checked:locks.has(id),glyph:locks.has(id)?'lock':'link',action:()=>lock(id)});
    if(SF.screens?.can())list.push({id:'wb.window',label:SF.screens.has(id)?'停靠回主窗口':'移到独立窗口',hint:'Ctrl+Alt+O',
      glyph:'window',action:()=>SF.screens.toggle(id)});
    list.push({id:'wb.adjust',label:'自定义常用操作…',glyph:'tune',action:()=>configure(id)});
    return list.filter(Boolean);
  }
  function context(id) {
    if(id==='hdl'&&SF.projectDeck?.active())return [{items:[
      {id:'wb.flow',label:'工程操作',glyph:'hdl',getGroups:()=>SF.projectDeck.combined()}
    ]}];
    if(id==='hdl'&&SF.waveDeck?.active())return [{items:[
      {id:'wb.wave',label:'波形操作',glyph:'hdl',getGroups:()=>SF.waveDeck.combined()}
    ]}];
    const items=extra(id);
    if(!items.length)return [];
    return [{title:'面板工具',items:items.map(item=>({...item,rank:item.rank||2,title:reason(item)}))}];
  }
  function reason(item) {
    if(!item.disabled)return item.title||'';
    if(item.reason)return item.reason;
    const type=item.id?.split('.')[0];
    return ({remote:'先连接主机并打开相应的会话页',terminal:'请先选择可用终端或连接远端',
      figures:'请打开包含图表的文档',outline:'打开含有标题的文档后再试',git:'请先打开 Git 工程或完成当前任务',
      hdl:'当前 HDL 页面或任务状态下不可用',registers:'请先选择外设或寄存器',agent:'请检查助手是否已配置并完成当前任务'})[type]||'当前选择或面板状态不适用';
  }
  function actions(id){
    const items=new Map();
    const insert=(item)=>{
      if(!item?.id || !item.label || items.has(item.id))return;
      if(item.children){item.children.forEach(insert);return;}
      if(typeof item.action!=='function')return;
      items.set(item.id,{...item,reason:reason(item),hint:item.hint||hints[item.id]||'',
        glyph:item.glyph||glyphs[item.id]||SF.glyph.forAction(item)||'run'});
    };
    for(const group of SF.appActions?.dockPanelGroups?.(id)||[])for(const item of group.items||[])insert(item);
    for(const item of extra(id))insert(item);
    return items;
  }
  function commandTarget(panel){
    const root=SF.lab?.project?.(),desk=SF.deskState?.mode();
    const file=SF.appActions?.activeDocument?.(),wave=SF.traceNative?.active();
    const view=views.get(panel);
    return ()=>root===SF.lab?.project?.()&&desk===SF.deskState?.mode()&&
      (!view||views.get(panel)===view)&&file===SF.appActions?.activeDocument?.()&&
      wave===SF.traceNative?.active();
  }
  function invoke(panel,id){
    if(views.has(panel)&&!materialize(panel))return false;
    const action=actions(panel).get(id);
    if(!action||action.disabled){SF.toast?.(action?.reason||'当前面板不再提供此操作');return false;}
    if(!SF.dock.isPanelVisible(panel)&&id!=='wb.adjust')SF.dock.revealPanel(panel);
    try{
      const value=action.action();
      if(value?.then)value.then(refresh).catch(err=>SF.toast?.(err?.message||String(err)));
      refresh();return true;
    }catch(err){SF.toast?.(err?.message||String(err));return false;}
  }
  function preferred(id,list){
    const dynamic=Array.from(list.values()).filter(a=>a.core).sort((a,b)=>Number(a.core)-Number(b.core)).map(a=>a.id);
    const baseline=dynamic.length?[...new Set([...dynamic,'wb.properties','wb.lock'])].slice(0,Math.max(3,dynamic.length)):
      (defaults[id]||Array.from(list.keys()).filter(k=>!list.get(k)?.danger));
    const settings=prefs[id]||{};
    const pinned=settings.pinned||[];
    const chosen=new Set([...pinned,...baseline]);
    return [...new Set([...(settings.order||[]),...chosen])].filter(k=>chosen.has(k)&&list.has(k)&&!settings.hidden?.includes(k));
  }
  function menuItems(panel) {
    return [...actions(panel).values()].map(a=>({...a,action:()=>invoke(panel,a.id),title:a.reason||a.hint||a.label}));
  }
  function menu(panel,trigger,keyboard=false){
    if(panel==='hdl'&&SF.projectDeck?.active())return SF.projectDeck.all(trigger,keyboard);
    if(panel==='hdl'&&SF.waveDeck?.active())return SF.waveDeck.all(trigger,keyboard);
    const box=trigger.getBoundingClientRect();
    const root=el('div','dw-menu wb-more');
    document.body.append(root);
    const close=()=>{trigger.setAttribute('aria-expanded','false');root.remove();};
    trigger.setAttribute('aria-expanded','true');
    SF.actionMenu.show({root,trigger,keyboard,panel,zone:'toolbar:'+panel,x:box.left,y:box.bottom+3,
      groups:[{title:title(panel),items:menuItems(panel)}],onClose:close});
  }
  function refresh(){
    if(refreshFrame||!window.requestAnimationFrame)return;
    refreshFrame=requestAnimationFrame(()=>{
      refreshFrame=0;
      for(const host of headers)host.paint();
      SF.waveDeck?.paint();
    });
  }
  function header(group,editor=false){
    const bar=el('div','wb-actions');
    bar.setAttribute('role','toolbar');
    let width=0,key='',watch,active;
    const view={element:bar,
      init(){
        headers.add(view);
        if(window.ResizeObserver){
          watch=new ResizeObserver(([e])=>{
            const n=Math.round(e.contentRect.width);
            if(n!==width){width=n;refresh();}
          });
          const target=editor?document.getElementById('editor-tabstrip'):group.element;
          if(target)watch.observe(target);
        }
        active=group?.api?.onDidActivePanelChange?.(refresh);
        refresh();
      },
      dispose(){watch?.disconnect();active?.dispose?.();headers.delete(view);},
      paint(){
        const id=editor?'editor':group.activePanel?.id;
        if(!bar.isConnected || !id || !SF.dock?.isActive())return;
        const size=width||bar.parentElement?.clientWidth||300;
        const inDesk=!editor&&SF.dock.contentMode?.()&&group?.api?.location?.type!=='floating';
        const cap=inDesk?(id.startsWith('ext-')&&size>=245?2:size<620?0:size<860?1:3):editor?(size<520?1:size<770?2:4):(size<210?1:size<255?2:size<370?3:size<505?4:5);
        const items=actions(id);
        const ids=inDesk&&id==='hdl'?[]:id==='hdl'&&SF.waveDeck?.active()?['wb.lock']:id==='hdl'&&SF.projectDeck?.active()?profileItems(SF.projectDeck.profile(),items).slice(0,cap):preferred(id,items).slice(0,cap);
        const signature=id+'|'+inDesk+'|'+JSON.stringify(ids.map(k=>{const a=items.get(k);return [k,a.label,a.hint,a.reason,a.checked,!!a.disabled,a.glyph];}))+'|'+locks.has(id);
        if(signature===key)return;
        key=signature;bar.dataset.wbPanel=id;
        bar.hidden=!editor&&id==='editor'&&!inDesk;
        bar.setAttribute('aria-label',title(id)+'常用操作');
        SF.panelOptions?.decorate(bar,id);
        const nodes=ids.map(k=>{
          const a=items.get(k);
          const b=btn(a.label,a.glyph,()=>invoke(id,k));
          b.dataset.wbAction=k;
          b.disabled=!!a.disabled;
          if(a.checked!=null)b.setAttribute('aria-pressed',String(a.checked));
          b.title=[a.label,a.hint,a.disabled?a.reason:''].filter(Boolean).join(' · ');
          return b;
        });
        const more=btn('全部操作 · '+title(id),'more',e=>menu(id,more,e.detail===0),'wb-all');
        more.setAttribute('aria-haspopup','menu');
        bar.replaceChildren(...nodes,more);
      }
    };
    for(const type of ['pointerdown','mousedown','dblclick'])bar.addEventListener(type,e=>e.stopPropagation());
    bar.addEventListener('contextmenu',event=>{
      event.preventDefault();event.stopPropagation();
      const id=bar.dataset.wbPanel;
      const action=event.target.closest('[data-wb-action]')?.dataset.wbAction;
      if(id)configure(id,action);
    });
    return view;
  }
  function profileItems(profile,list){
    return (prefs[profile.key]?.order||profile.defaults).filter(k=>list.has(k));
  }
  function configure(id,focusId) {
    if(!id)return;
    const profile=id==='hdl'&&SF.waveDeck?.active()?SF.waveDeck.profile():id==='hdl'&&SF.projectDeck?.active()?SF.projectDeck.profile():null;
    const key=profile?.key||id;
    const dialog=el('dialog','wb-settings');
    dialog.setAttribute('aria-label','自定义常用操作');
    const list=profile?profile.items():actions(id);
    const saved=prefs[key]||{};
    let pinned=profile?profileItems(profile,list):preferred(id,list),hidden=[...(saved.hidden||[])];
    const header=el('header');
    header.append(el('strong','',profile?.title||title(id)+' · 常用操作'),btn('取消','close',()=>dialog.close()));
    const content=el('div','wb-choice-list'),footer=el('footer');
    const reset=btn('恢复默认',null,()=>{
      if(profile){pinned=profile.defaults.filter(k=>list.has(k));hidden=[];filter.value='';render();return;}
      const old=prefs[id];delete prefs[id];
      pinned=preferred(id,list);hidden=[];
      if(old)prefs[id]=old;
      render();
    });
    const apply=btn('应用',null,()=>{
      const values={order:pinned,pinned,hidden};
      const updated={...prefs,[key]:values};
      if(save(registryKey,updated)){prefs=updated;dialog.close();refresh();}
    },'wb-accent');
    const filter=el('input','wb-choice-filter');
    filter.type='search';filter.placeholder='查找命令';filter.setAttribute('aria-label',filter.placeholder);
    filter.oninput=()=>render();
    function render(){
      const fragment=document.createDocumentFragment();
      const order=[...new Set([...pinned,...list.keys()])].filter(k=>list.has(k));
      for(const k of order){
        const item=list.get(k),row=el('div','wb-choice');
        if(filter.value&&!item.label.toLowerCase().includes(filter.value.trim().toLowerCase()))continue;
        row.dataset.key=k;
        const at=pinned.indexOf(k),on=at>=0;
        const field=el('input');field.type='checkbox';field.checked=on;
        field.setAttribute('aria-label','固定 '+item.label);
        field.onchange=()=>{
          pinned=pinned.filter(key=>key!==k);
          hidden=hidden.filter(key=>key!==k);
          if(field.checked)pinned.push(k);else hidden.push(k);
          render();focus(k);
        };
        const label=el('label');label.append(field,SF.glyph.icon(item.glyph),el('span','',item.label));
        row.append(label);
        if(on)for(const delta of [-1,1]){
          const move=btn(delta<0?'上移':'下移',delta<0?'upSmall':'downSmall',()=>{
            const pos=at+delta;
            [pinned[at],pinned[pos]]=[pinned[pos],pinned[at]];
            render();focus(k);
          });
          move.disabled=at+delta<0||at+delta>=pinned.length;
          row.append(move);
        }
        fragment.append(row);
      }
      content.replaceChildren(fragment);
    }
    function focus(key){Array.from(content.children).find(c=>c.dataset.key===key)?.querySelector('input')?.focus();}
    footer.append(reset,btn('取消',null,()=>dialog.close()),apply);
    dialog.append(header,el('p','',profile?'勾选并排序，放不下的操作会收入更多菜单。':'勾选并排序标题栏按钮。空间不足的操作可在更多菜单中找到。'));
    if(list.size>12)dialog.append(filter);
    dialog.append(content,footer);
    (SF.surfaces?.here()||document).body.append(dialog);render();
    const dismiss=()=>dialog.remove();
    dialog.addEventListener('close',dismiss,{once:true});
    if(!dialog.showModal){dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=dismiss;}
    dialog.showModal();
    if(focusId)focus(focusId);
  }
  function palette(){
    const rows=[];
    for(const [id,view] of views){
      const label='打开'+view.title;
      rows.push({id:'workbench.open.'+id,group:'工程',label,path:[],hint:'',hay:(label+' '+id+' '+(view.keywords||'')).toLowerCase(),run:()=>open(id)});
    }
    const names=new Set([...SF.dock.abilityList().map(v=>v.id),...views.keys()]);
    for(const panel of names){
      const name=title(panel);
      for(const item of actions(panel).values()){
        if(item.id.startsWith('wb.')&&panel!==SF.dock.currentPanel())continue;
        rows.push({id:'workbench.'+panel+'.'+item.id,label:item.label,group:'操作',path:[name],
          hint:item.hint,disabled:!!item.disabled,reason:item.reason,
          hay:[name,panel,item.label,item.id,item.hint].join(' ').toLowerCase(),run:()=>invoke(panel,item.id)});
      }
    }
    return rows;
  }
  function topItems(){
    const panels=SF.dock.abilityList();
    const focus=SF.dock.currentPanel();
    function convert(id,items){
      return items.map(a=>{
        const nested=a.childrenGroups||a.children&&[{items:a.children}];
        return {id:'op-'+id+'-'+a.id,label:a.label,glyph:a.glyph,enabled:!a.disabled,run:a.action,
          title:a.disabled?(a.reason||a.title):a.hint,check:a.checked,
          sub:nested?()=>sections(id,nested):null};
      });
    }
    function sections(id,groups){
      return groups.filter(g=>g.items.length).flatMap((g,i)=>[...(i?[{sep:true}]:[]),...convert(id,g.items)]);
    }
    const submenu=id=>id==='hdl'&&SF.waveDeck?.active()?sections(id,SF.waveDeck.combined(true)):id==='hdl'&&SF.projectDeck?.active()?sections(id,SF.projectDeck.combined()):convert(id,menuItems(id));
    const tools=Array.from(views.values(),v=>({id:'open-'+v.id,label:v.title,glyph:v.glyph||'open',run:()=>open(v.id)}));
    return [
      {id:'current',label:title(focus)+' · 当前操作',sub:()=>submenu(focus)},
      {id:'op-all',label:'按面板查找',sub:()=>panels.map(p=>({id:'actions-'+p.id,label:p.title,sub:()=>submenu(p.id)}))},
      {id:'op-custom',label:'自定义常用操作…',run:()=>configure(focus)},
      {id:'op-palette',label:'搜索命令…',title:'Ctrl+Shift+P',run:()=>SF.cmdPalette.open()},
      {sep:true},...tools
    ];
  }
  function retitle(id,name) {
    const view=views.get(id);
    if(!view||view.title===name)return;
    view.title=name;
    if(view.node){
      view.node.setAttribute('aria-label',name);
      SF.dock.registerView(view);
    }
    refresh();
  }
  SF.workbench={commandTarget,define,retitle,materialize,open,closed,provide,extra,context,actions,invoke,preferred,profileItems,configure,menuItems,topItems,palette,
    header,refresh,status,inspect,follow,lock,locked:id=>locks.has(id),selection:()=>selection,
    views:()=>Array.from(views.values(),v=>({id:v.id,title:v.title,glyph:v.glyph,mounted:!!v.mounted})),
    el,btn};
  for(const ev of ['sf:dock-panel-shown','sf:panel-options','sf:panels-changed','sf:workspace-changed',
      'sf:remote-session','sf:terminal-active','sf:view-lock','sf:plugins-changed','sf:workbench-tools']){
    document.addEventListener(ev,e=>{
      if(ev==='sf:dock-panel-shown'&&views.has(e.detail?.id))materialize(e.detail.id);
      refresh();
    });
  }
  document.addEventListener('click',refresh);
  document.addEventListener('DOMContentLoaded',()=>{
    const tabs=document.getElementById('editor-tabstrip');
    if(!tabs)return;
    const bar=header(null,true);
    tabs.insertBefore(bar.element,document.getElementById('btn-tab-close')||null);
    bar.init();
  });
})(window.SF=window.SF||{});
