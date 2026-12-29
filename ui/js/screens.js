/* One shared workbench, one actual DOM owner for each panel. No second
   workspace bootstrap, terminal, editor buffer or document writer. */
(function(SF){
  'use strict';
  const {wb,el,btn,row,note,modal,save,read,handle,reason,project}=SF.lab;
  const layout=SF.screenLayout,dock=SF.dock;
  const pending=new Map(),active=new Map();
  const desktop=()=>SF.api.invoke('panel_desktop');
  const legacy=()=> 'screens.'+(project()||'default');
  const key=(mode=SF.layoutStudio?.current()||SF.deskState.mode())=>legacy()+'.mode.'+mode;
  const saved=()=>read(key(),read(legacy(),{}));
  const sharedKey=()=>legacy()+'.resident';
  function beforeDesk(){
    if(pending.size){SF.toast('请等待独立窗口完成加载');return false;}
    const slots=[...active.values()].filter(s=>!s.resident);
    if(slots.some(s=>s.returning||s.id==='ziro'&&SF.ziro?.state.opened||
      s.id==='editor'&&SF.surfaces.id('viewer-pane')?.querySelector('iframe'))){
      SF.toast('独立画布正在使用，请先停靠或设为跨模式常驻');return false;
    }
    ++task;
    for(const s of slots){saveOne(s,s.rect);collect(s.id,false,true);}
    return true;
  }
  function afterDesk(){restore(project(),true).catch(abort);}
  const has=id=>active.has(id);
  const command=(slot,action,options={})=>SF.api.invoke('panel_window_action',{label:slot.label,action,...options});
  const focus=id=>{const child=active.get(id);return child&&command(child,'focus').catch(()=>collect(id));};
  const rawId=document.getElementById.bind(document);
  const can=()=>!!SF.api?.available&&!!window.__TAURI__?.core;
  const abort=e=>SF.toast('窗口操作失败 · '+reason(e));
  function ready(label,win){
    const slot=pending.get(label);
    if(!slot||win.opener!==window||win.location.origin!==location.origin)return false;
    slot.accept(win);
    return true;
  }
  function updateStyle(slot){
    const doc=slot.win.document,html=doc.documentElement;
    for(const [before,after] of [[document.documentElement,html],[document.body,doc.body]]){
      after.className=before.className;
      for(const {name,value} of before.attributes){
        if(name==='style'||name.startsWith('data-')||name==='lang'||name==='dir')after.setAttribute(name,value);
      }
      for(const {name} of Array.from(after.attributes))if((name.startsWith('data-')||name==='style')&&!before.hasAttribute(name))after.removeAttribute(name);
    }
    html.setAttribute('data-popout',slot.id);
  }
  async function styles(slot){
    const doc=slot.win.document;
    updateStyle(slot);
    const ready=[];
    for(const css of document.head.querySelectorAll('link[rel="stylesheet"],style')){
      if(css.id==='boot-splash')continue;
      const clone=css.cloneNode(true);
      if(css.href){
        clone.href=css.href;
        ready.push(new Promise(resolve=>{clone.onload=clone.onerror=resolve;}));
      }
      doc.head.append(clone);
    }
    await Promise.race([Promise.all(ready),new Promise(r=>setTimeout(r,2000))]);
    const observer=new MutationObserver(()=>{if(active.has(slot.id))updateStyle(slot);});
    for(const owner of [document.documentElement,document.body])observer.observe(owner,{attributes:true});
    slot.styles=observer;
  }
  function notify(id){
    if(id==='editor'){
      const owner=active.get(id)?.win.document||document;
      for(const key of ['source','code-source'])owner.getElementById(key)?.editor?.rehome?.();
    }
    document.dispatchEvent(new CustomEvent('sf:dock-panel-shown',{detail:{id}}));
    document.dispatchEvent(new CustomEvent('sf:panels-changed'));
    wb.refresh();
  }
  function saveOne(s,record){
    const previous=read(s.storage,read(legacy(),{}));
    previous[s.id]={...previous[s.id],...record,pin:s.pin,detached:active.has(s.id),placement:s.placement};
    save(s.storage,previous);
  }
  async function measure(s){
    if(active.get(s.id)!==s)return;
    const data=await desktop(),r=data.children[s.label];
    if(active.get(s.id)!==s||!r)return;
    const display=layout.screen(layout.monitors(data),r);
    s.rect=layout.snapshot(r,display,s.rect);
    saveOne(s,s.rect);
  }
  function reschedule(s){
    clearTimeout(s.timer);
    s.timer=setTimeout(()=>{s.timer=0;measure(s).catch(()=>{});},250);
  }
  function nativeEvent(label,event){
    const slot=[...active.values()].find(s=>s.label===label);
    if(!slot)return;
    if(event==='close'||event==='destroyed')collect(slot.id,event==='destroyed',event==='destroyed');
    else reschedule(slot);
  }
  function allowCanvasMove(id,owner=window){
    if(id!=='ziro'||!SF.ziro?.state.opened)return true;
    return owner.confirm('跨窗口移动会重新载入 ZiroEDA。请先从编辑器保存工程。当前内容已保存并可以重新加载吗？');
  }
  function collect(id,destroyed=false,remember=false){
    const s=active.get(id);if(!s)return false;
    if(s.returning)return s.returning;
    if(!destroyed&&!remember&&!allowCanvasMove(id,s.win))return false;
    if(!destroyed&&remember&&id==='ziro'&&SF.ziro?.state.opened)return true;
    if(!destroyed&&!remember&&id==='editor'){
      const prepare=SF.appActions.editorWindowMove();
      if(prepare){
        s.returning=prepare.then(resume=>{
          if(active.get(id)!==s)return false;
          try{return returnNodes(id,false,false);}finally{resume();}
        }).catch(err=>{abort(err);return false;}).finally(()=>{s.returning=null;});
        return s.returning;
      }
    }
    return returnNodes(id,destroyed,remember);
  }
  function returnNodes(id,destroyed,remember){
    const s=active.get(id);if(!s)return false;
    s.styles?.disconnect();clearTimeout(s.timer);
    s.stop?.abort();s.header?.dispose();s.tasks?.();active.delete(id);stopTracking();
    const nodes=s.nodes;
    try{
      const resume=SF.extensions?.parkView(id);
      if(id==='agent')SF.orb.rehome();else dock.parkFromWindow(id,nodes,s.placement);
      resume?.();
      if(!remember)saveOne(s,s.rect);
      if(id==='terminal')SF.terminal?.rehome?.();
      notify(id);
    }catch(e){
      for(const n of nodes)if(n.ownerDocument!==document)rawId('dock-hold')?.append(n);
      abort(e);
    }finally{
      if(!destroyed)command(s,'destroy').catch(()=>{});
    }
    return true;
  }
  function showHeader(s,body){
    const header=el('header','dw-out-head'),title=el('strong','',s.title);
    const pin=btn('置顶',null,handle(async()=>{
      await command(s,'pin',{pin:!s.pin});s.pin=!s.pin;
      pin.setAttribute('aria-pressed',String(s.pin));saveOne(s,s.rect);
    },abort));
    pin.setAttribute('aria-pressed',String(s.pin));
    const stay=btn('跨模式常驻',null,()=>{
      s.resident=!s.resident;
      stay.setAttribute('aria-pressed',String(s.resident));
      const all=read(sharedKey(),{});
      if(s.resident)all[s.id]=s.storage;
      else{delete all[s.id];s.storage=key();}
      save(sharedKey(),all);saveOne(s,s.rect);
    });
    stay.setAttribute('aria-pressed',String(s.resident));
    const home=btn('停靠回来',null,()=>collect(s.id),'dw-out-home');
    const tools=wb.header({element:header,activePanel:{id:s.id}});
    s.header=tools;
    const more=btn('窗口管理','window',()=>manage(s.win.document));
    header.append(title,tools.element,stay,pin,more,home);body.append(header);tools.init();
  }
  async function detach(id,opts={}){
    if(id==='remote'&&dock.contentMode()&&!has('remote')){
      SF.terminalRail.open();id='terminal';
    }
    if(!can())throw Error('需要桌面版独立窗口支持');
    if(has(id)){await focus(id);return true;}
    if([...pending.values()].some(x=>x.id===id))return false;
    const assistant=id==='agent'&&!!SF.orb;
    if(!assistant&&!dock.isPanelOpen(id))wb.open(id);
    const initial=assistant?SF.orb.slot():dock.externalSlot(id);
    if(!initial?.body?.firstElementChild)throw Error('请先打开此面板');
    if(!opts.silent&&!allowCanvasMove(id))return false;
    const idRoot=key(),prior=opts.prior||saved()[id]||{};
    const [label,desk]=await Promise.all([SF.api.invoke('panel_window_reserve'),desktop()]);
    const screen=layout.destination(desk,prior,opts.point,opts.display);
    const rect={...prior,width:prior.width||(id==='editor'||id==='hdl'?1010:680),height:prior.height||680};
    const bounds=layout.fit(screen,rect,opts.point,prior.display?0:active.size);
    const s={id,label,storage:idRoot,resident:!!read(sharedKey(),{})[id],rect,title:initial.title,placement:opts.restore&&prior.placement||initial.placement,pin:!!prior.pin};
    if(assistant){s.resident=true;s.pin=true;}
    let timeout,resumeCanvas;
    try{
      const loaded=new Promise((resolve,reject)=>{
        s.accept=resolve;
        timeout=setTimeout(()=>reject(Error('独立窗口未能连接到工作台')),9500);
      });
      pending.set(label,s);
      const wnd=window.open('panel-window.html?slot='+label,'_blank','popup=yes,width=780,height=580,resizable=yes');
      if(!wnd)throw Error('独立窗口请求未获系统接受');
      s.win=await loaded;
      clearTimeout(timeout);
      const doc=s.win.document;
      await styles(s);
      const slot=assistant?SF.orb.slot():dock.externalSlot(id);
      if(active.has(id)||idRoot!==key()||!slot?.body?.firstElementChild)throw Error('面板或工作区已切换');
      if(id==='editor')resumeCanvas=await SF.appActions.editorWindowMove();
      doc.title=slot.title+' · DigWriter';
      const root=el('main','dw-out-root');
      const clone=assistant?el('div','orb-native'):slot.host.cloneNode(false),body=assistant?el('div','orb-window'):slot.body.cloneNode(false);
      clone.append(body);clone.removeAttribute('inert');clone.removeAttribute('aria-hidden');
      s.host=clone;s.body=body;s.nodes=Array.from(slot.body.childNodes);
      doc.body.replaceChildren(root);
      if(!assistant)showHeader(s,root);root.append(clone);
      const foot=el('footer','studio-foot');
      if(!assistant){root.append(foot);s.tasks=SF.jobs?.mount(foot);}
      s.stop=new AbortController();
      active.set(id,s);
      SF.surfaces.add(id,doc,s.stop.signal);
      const resume=SF.extensions?.parkView(id);
      for(const node of s.nodes)body.appendChild(node);
      if(id==='terminal')SF.terminal?.rehome?.();
      resume?.();
      slot.close();if(assistant)SF.orb.inWindow(s.win,s.stop.signal);
      const restoreCanvas=resumeCanvas;resumeCanvas=null;restoreCanvas?.();
      s.win.addEventListener('keydown',keydown,{capture:true,signal:s.stop.signal});
      s.win.addEventListener('resize',()=>reschedule(s),{signal:s.stop.signal});
      s.win.addEventListener('pagehide',()=>collect(id,true,true),{signal:s.stop.signal,once:true});
      await command(s,'show',{title:doc.title,bounds,pin:s.pin});
      if(prior.maximized)await command(s,'maximize');
      if(!opts.silent)await command(s,'focus');
      s.ready=true;saveOne(s,rect);track();reschedule(s);notify(id);
      return true;
    }catch(err){
      s.styles?.disconnect();
      if(active.get(id)===s)collect(id);
      else command(s,'destroy').catch(()=>{});
      throw err;
    }finally{resumeCanvas?.();pending.delete(label);clearTimeout(timeout);}
  }
  let task=0,tracking=0,checking=false;
  function collectAll(remember=false){
    ++task;
    const jobs=[...active.keys()].reverse().map(id=>collect(id,false,remember===true));
    stopTracking();
    return Promise.all(jobs);
  }
  async function place(id,screenId,rescue=false){
    const s=active.get(id);if(!s)return;
    const context=await desktop(),screen=layout.destination(context,s.rect,null,screenId);
    const bounds=layout.fit(screen,rescue?{...s.rect,left:.24,top:.24}:s.rect,null,
      rescue?Array.from(active.keys()).indexOf(id)%6:0);
    if(active.get(id)!==s)return;
    await command(s,'move',{bounds});
    await command(s,'focus');
    await measure(s);
  }
  const rescue=handle(async()=>{
    const ctx=await desktop();
    for(const id of [...active.keys()])await place(id,ctx.main.monitor||ctx.primary,true);
  },abort);
  function stopTracking(){
    if(!active.size&&tracking){clearInterval(tracking);tracking=0;}
  }
  async function ensureVisible(){
    if(!active.size||checking)return;
    checking=true;
    try{
      const ctx=await desktop(),screens=layout.monitors(ctx);
      for(const s of active.values()){
        const r=ctx.children[s.label];
        if(!r||!s.ready||r.minimized||s.timer)continue;
        if(!layout.reachable(r,screens)){
          const display=layout.destination(ctx,{},null,ctx.main.monitor||ctx.primary);
          await command(s,'move',{bounds:layout.fit(display,s.rect)});
          reschedule(s);continue;
        }
        const next=layout.snapshot(r,layout.screen(screens,r),s.rect);
        if(JSON.stringify(next)!==JSON.stringify(s.rect)){s.rect=next;saveOne(s,next);}
      }
    }finally{checking=false;}
  }
  function track(){
    // Display topology may change while no panel has focus. This low-rate
    // check exists only while independent windows are actually in use.
    if(!tracking)tracking=setInterval(()=>ensureVisible().catch(()=>{}),3500);
  }
  const toggle=handle(id=>has(id)?collect(id):detach(id),abort);
  async function restore(root,switching=false){
    if(!can()||!root||root!==project()||!switching&&!read('screen-restore',true))return;
    const token=++task,items=saved();
    for(const [id,home] of Object.entries(read(sharedKey(),{}))){
      if(home===key('content')||home===key('panels')||home===key('hdl'))items[id]=read(home,{})[id]||items[id];
    }
    if(!dock.isActive())await new Promise(r=>requestAnimationFrame(r));
    for(const [id,config] of Object.entries(items)){
      if(task!==token||root!==project())return;
      if(id==='agent'||id==='remote'||!config?.detached||has(id)||!dock.panelState(id)&&!wb.views().some(v=>v.id===id))continue;
      try{
        if(!dock.isPanelOpen(id))wb.open(id);
        await new Promise(r=>requestAnimationFrame(r));
        if(task!==token||root!==project())return;
        await detach(id,{silent:true,restore:true,prior:config});
      }catch(err){dock.revealPanel(id);abort(err);}
    }
  }
  async function chooseScreen(id){
    const data=await desktop(),screens=layout.monitors(data);
    if(screens.length<2)return toggle(id);
    const list=screens.map(m=>[m.id,screenTitle(m)]);
    const screen=SF.lab.field('显示器',layout.destination(data,saved()[id]).id,list);
    const dlg=modal('选择独立窗口位置',{apply:'移到所选屏幕',submit:async()=>{
      if(has(id))await place(id,screen.value);else await detach(id,{display:screen.value});
    }});
    dlg.body.append(SF.lab.label(screen));dlg.show(screen);
  }
  const screenTitle=s=>'显示器 '+s.order+(s.primary?' · 主屏':'')+' · '+s.width+' × '+s.height+' · '+Math.round(s.scale*100)+'%';
  const manage=handle(async(owner=document)=>{
    const data=await desktop(),displays=layout.monitors(data);
    const dlg=modal('多屏与窗口',{wide:true,owner,text:'拖动面板标签到主窗口外，或用 Ctrl+Alt+O 切换独立窗口。关闭子窗口可停靠回来。'});
    const left=Math.min(...displays.map(s=>s.x)),top=Math.min(...displays.map(s=>s.y));
    const width=Math.max(...displays.map(s=>s.x+s.width))-left,height=Math.max(...displays.map(s=>s.y+s.height))-top;
    const map=el('div','dw-displays');
    map.style.aspectRatio=String(width/height);
    map.style.maxWidth=Math.min(590,184*width/height)+'px';
    const labels=el('div','dw-screen-caption');
    for(const screen of displays){
      const card=el('div','dw-screen'+(screen.primary?' is-primary':''),screen.order);
      Object.assign(card.style,{left:(screen.x-left)*100/width+'%',top:(screen.y-top)*100/height+'%',
        width:screen.width*100/width+'%',height:screen.height*100/height+'%'});
      card.title=screenTitle(screen);map.append(card);labels.append(note(screenTitle(screen)));
    }
    const targets=dock.abilityList().filter(p=>p.open||has(p.id)).map(p=>[p.id,p.title]);
    const others=wb.views().filter(p=>!targets.some(x=>x[0]===p.id));
    for(const p of others)targets.push([p.id,p.title]);
    const select=SF.lab.field('面板',dock.currentPanel(),targets);
    const monitor=SF.lab.field('目标屏幕',data.main.monitor,displays.map(m=>[m.id,screenTitle(m)]));
    const go=btn('移到独立窗口',null,handle(async()=>{
      const id=select.value,target=monitor.value;
      if(!id)return;
      dlg.close();
      if(has(id))await place(id,target);else await detach(id,{display:target});
    },abort),'wb-accent');
    const mode=SF.lab.field('启动时恢复工作区的独立窗口',read('screen-restore',true),null,{type:'checkbox'});
    mode.onchange=()=>save('screen-restore',mode.checked);
    const check=el('label','scope-check');check.append(mode,'启动时恢复工作区的独立窗口');
    dlg.body.append(map,labels,row(SF.lab.label(select),SF.lab.label(monitor),go),check);
    for(const [id,s] of active){
      const r=data.children[s.label];
      const label=r?screenTitle(layout.screen(displays,r)):'正在打开';
      const line=row(el('strong','',s.title),el('small','',label),
        btn('前往',null,()=>{dlg.close();focus(id);}),btn('停靠回来',null,()=>{dlg.close();collect(id);}));
      line.classList.add('dw-screen-line');dlg.body.append(line);
    }
    if(active.size){
      const all=btn('全部收回',null,()=>{dlg.close();collectAll();});
      dlg.foot.prepend(btn('找回窗口',null,()=>{dlg.close();rescue();}),all);
    }
    dlg.show(select);
  },abort);
  function keydown(e){
    if(e.defaultPrevented||e.isComposing||e.repeat||!e.ctrlKey||!e.altKey||e.key.toLowerCase()!=='o')return;
    e.preventDefault();e.stopPropagation();
    const id=e.target?.ownerDocument?.documentElement?.dataset.popout||e.target?.closest?.('.dock-host')?.dataset.panelId||dock.currentPanel();
    if(e.shiftKey)collectAll();else toggle(id);
  }
  let dragged='',cancelled=false;
  async function dragOutside(id,e){
    if(!id||!can()||cancelled||has(id))return;
    const data=await desktop();
    const point=data.cursor,r=data.main;
    if(!point||point.x>=r.x-4&&point.x<=r.x+r.width+4&&point.y>=r.y-4&&point.y<=r.y+r.height+4)return;
    if(dock.isPanelOpen(id))await detach(id,{point});
  }
  if(can()){
    document.addEventListener('dragstart',e=>{
      const tab=e.target.closest?.('.dv-tab[data-tab-panel-id]');
      dragged=tab?.getAttribute('data-tab-panel-id')||'';cancelled=false;
    },true);
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&dragged)cancelled=true;},true);
    window.addEventListener('dragend',e=>{
      const id=dragged;dragged='';
      if(id&&!cancelled)handle(dragOutside,abort)(id,e);
    },true);
    window.addEventListener('keydown',keydown,true);
    window.addEventListener('focus',()=>ensureVisible().catch(()=>{}));
    window.addEventListener('pagehide',()=>{for(const s of active.values())saveOne(s,s.rect);});
  }
  const assistantAction=action=>{const s=active.get('agent');if(s)command(s,action).catch(abort)};
  SF.screens={maxAssistant:()=>assistantAction('maximize'),collapseAssistant:()=>assistantAction('minimize'),beforeDesk,afterDesk,toggle,collectAll,manage,rescue,place,restore,dragOutside:handle(dragOutside,abort),chooseScreen,has,focus,collect,detach,nativeEvent,ready,desktop,can,list:()=>Array.from(active.keys()),
    document:id=>active.get(id)?.win.document,label:id=>active.get(id)?.label};
})(window.SF);
