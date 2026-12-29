/* Persist geometry by project and preset. Switching never restores a file
   list, replaces a live buffer, or calls a backend task/connection API. */
(function(SF){
  'use strict';
  const model=SF.layoutModel,d=SF.dock,wb=SF.workbench;
  const {el,btn,field,label,modal,note,row,read,save,project,download,handle}=SF.lab;
  const preferences='studio.presets.v1',pref=read(preferences,{});
  const defaults={content:'Alt+1',hdl:'Alt+2',wave:'Alt+3',joint:'Alt+4',regress:'Alt+5'};
  let current='',last=null,scope='',state={},loaded=false,applying=false,menu=null,opener=null,request=0;
  let workspace='',inherited=null;
  const groups=model.groups,autokey=()=> 'studio.geometry.v1.'+JSON.stringify([project(),SF.remoteWorkspace?.primary()?.identity||'',SF.remoteWorkspace?.primary()?.root||'']);
  const config=()=>save(preferences,pref);
  const catalog=()=>[...model.presets,...(pref.mine||[]).filter(p=>!p.scope||p.scope===scope)];
  const lookup=id=>catalog().find(p=>p.id===id);
  function panels(){
    const list=new Map();
    for(const p of [...d.panelList(),...wb.views()]){
      if(['remote','agent','lab-make-output'].includes(p.id))continue;
      list.set(p.id,model.labels[p.id]||p.title);
    }
    return list;
  }
  const name=id=>panels().get(id)||id;
  const keyFor=id=>pref.shortcuts?.[id]??defaults[id]??'';
  const snapshot=()=>d.capturePreset();
  function persist(layout=snapshot()){
    if(!loaded||!scope||!current||!layout||applying||current==='focus')return;
    // Navigating a virtual file root is not a layout edit. A pending
    // Dockview save must not overwrite that directory's personal layout.
    if(inherited&&inherited.id===current&&
      (!lookup(current)||inherited.shape===JSON.stringify(layout)))return;
    inherited=null;
    state.layouts[current]=layout;state.current=current;save(scope,state);
  }
  function validate(value,strict=false){
    const allowed=new Set(panels().keys());
    const {tree,floats:groups,maximized}=model.normalizeGroups(value,allowed,strict);
    if(!tree)throw Error('布局中没有可用面板');
    const floats=[];
    for(const n of groups){
      const p=n.position||{},width=Math.max(260,Math.min(innerWidth,+p.width||540)),height=Math.max(170,Math.min(innerHeight,+p.height||340));
      floats.push({...n,position:{width,height,left:Math.max(0,Math.min(innerWidth-width,+p.left||0)),top:Math.max(0,Math.min(innerHeight-height,+p.top||0))}});
    }
    return {tree,floats,maximized};
  }
  function migrate(){
    if(state.migrated)return;
    const raw=SF.deskState.legacy?.()||d.captureWorkspaceLayout(),legacy={};
    if(raw){
      const id=raw.verification?'hdl':raw.contentReturn?'content':'studio';
      legacy[id]=raw;
      if(raw.dual?.alternate)legacy[id==='content'?'studio':'content']=raw.dual.alternate;
      for(const [k,item] of Object.entries(raw.dual?.extra||{}))legacy[k==='panels'?'studio':k]=item;
      if(!state.current)state.current=id;
    }
    for(const [id,item] of Object.entries(legacy)){
      if(!item.grid?.grid?.root)continue;
      try{
        const layout=validate(model.capture(item));
        if(id==='hdl'&&!model.ids(layout.tree).includes('lab-flow')){
          pref.mine||=[];pref.mine.push({id:crypto.randomUUID(),name:'旧 HDL IDE 布局',scope,...layout});
        }else state.layouts[id]??=layout;
      }catch{}
    }
    for(const [suffix,tag] of [['content','内容'],['panels','面板'],['hdl','HDL']]){
      try{
        const items=SF.layoutRecords(localStorage,'sf-desk-dock-layouts.2.'+suffix,x=>Array.isArray(x.items)).read()?.items||[];
        for(const entry of items){
          if(!entry.rec)continue;
          const legacyId='old-'+suffix+'-'+entry.id;
          pref.mine||=[];
          if(!pref.mine.some(i=>i.id===legacyId))pref.mine.push({id:legacyId,name:tag+' · '+entry.name,...validate(model.capture(entry.rec))});
        }
      }catch{}
    }
    state.migrated=true;config();save(scope,state);
  }
  function start(force=false){
    if(!d.isActive())return false;
    const next=autokey();if(loaded&&next===scope&&!force)return;
    workspace=project();inherited=null;
    scope=next;last=null;current='';loaded=false;
    state=read(scope,{})||{};state.layouts||={};
    migrate();loaded=true;
    const target=[state.default,pref.default,state.current,'content'].find(id=>lookup(id)&&id!=='focus');
    return apply(target,{initial:true});
  }
  // SSH mounts, reconnects and switching roots inside a mixed file tree
  // keep the same workbench and terminal sessions. Change the save target
  // without restoring defaults, moving panels or resetting the undo stack.
  function locationChanged(){
    if(!loaded||workspace!==project())return ready();
    const next=autokey();
    if(scope===next)return;
    const layout=snapshot();
    persist(layout);
    scope=next;
    state=read(scope,{})||{};state.layouts||={};
    inherited={id:current,shape:JSON.stringify(layout)};
    if(last&&!lookup(last.id))last=null;
  }
  function apply(id,opts={}){
    const alias={proof:'pdf',hardwareDev:'hardware',writing:'write',read:'pdf',debug:'joint',verify:'hdl',trace:'wave',panels:'studio',drawing:'hardware',coding:'code'};
    id=alias[id]||id;
    const item=lookup(id);
    if(!item||applying||!d.isActive())return false;
    if(id==='focus'&&current==='focus'&&!opts.layout)return undo();
    if(id===current&&!opts.layout&&!opts.reset)return true;
    const previous=snapshot(),old=current,focus=document.activeElement;
    if(!opts.initial)persist(previous);
    if(opts.reset)delete state.layouts[id];
    const chosen=opts.layout||state.layouts[id]||item;
    let layout;
    try{
      const anchor=d.currentPanel();
      layout=id==='focus'&&!opts.layout?validate({tree:model.leaf(panels().has(anchor)?anchor:'editor')}):validate(chosen);
      if(!opts.initial&&SF.screens?.beforeDesk?.()===false)return false;
      const started=performance.now();
      const oldFocus=SF.appActions.getView();
      if(old==='write'&&id!=='write'&&oldFocus==='split'&&state.beforeWrite&&SF.appActions.documentTabs().some(t=>t.kind==='md'&&t.path===SF.appActions.activeDocument()))SF.appActions.setView(state.beforeWrite);
      if(id==='write'&&old!=='write')state.beforeWrite=oldFocus;
      applying=true;
      current=id;
      if(!d.arrangePreset(layout))throw Error('当前布局正忙，请结束拖动后重试');
      inherited=null;
      if(!opts.initial&&!opts.undo)last=lookup(old)?{id:old,layout:previous}:null;
      if(id==='write'&&SF.appActions.documentTabs().some(t=>t.kind==='md'&&t.path===SF.appActions.activeDocument()))SF.appActions.setView('split');
      if(!opts.initial&&id!=='focus'){
        pref.recent=[id,...(pref.recent||[]).filter(x=>x!==id)].slice(0,5);
        config();
      }
      document.body.dataset.preset=id;
      document.dispatchEvent(new CustomEvent('sf:preset-changed',{detail:{from:old,to:id,ms:performance.now()-started}}));
      if(id!=='focus'){state.current=id;save(scope,state)}
      if(focus?.isConnected&&focus.getClientRects().length&&!focus.closest('.studio-menu'))focus.focus({preventScroll:true});
      return true;
    }catch(e){
      current=old;SF.toast(e.message);
      if(previous&&applying)try{d.arrangePreset(validate(previous))}catch{}
      return false;
    }finally{
      applying=false;
      if(!opts.initial)SF.screens?.afterDesk?.();
    }
  }
  function undo(){
    if(!last)return false;
    const snap=last;last=null;
    if(!apply(snap.id,{layout:snap.layout,undo:true})){last=snap;return false}
    return true;
  }
  function reset(){return apply(current,{reset:true})}
  function button(title,fn,css=''){return btn(title,null,handle(fn),css)}
  function saveAs(base,clone=false){
    const saved=base?validate(base):validate(snapshot());
    const title=field('预设名称',base?base.name+(clone?' 副本':''):'');
    const local=field('仅当前工程',!!base?.scope,null,{type:'checkbox'});
    const dlg=modal('保存布局',{text:'保留面板、分组、窗口与尺寸。不会保存文件内容或运行参数。',submit(){
      const text=title.value.trim();if(!text)throw Error('请输入名称');
      pref.mine||=[];
      if(catalog().some(r=>r.name===text&&(!base||clone||r.id!==base.id)))throw Error('请使用其他名称');
      const same=base&&!clone;
      const entry={id:same?base.id:crypto.randomUUID(),name:text,scope:local.checked?scope:null,...saved};
      if(same)Object.assign(base,entry);else pref.mine.push(entry);
      config();return true;
    }});
    dlg.body.append(label(title),label(local));dlg.show(title);
  }
  function shortcut(id){
    const fieldName=field('快捷键',keyFor(id),null,{placeholder:'按组合键，Backspace 取消绑定',readOnly:true});
    const dlg=modal('快捷键 · '+lookup(id).name,{text:'使用 Alt + 数字或 Alt + Shift + 数字。输入控件、编辑器组合键及终端优先。',submit(){
      const key=fieldName.value;
      if(key&&catalog().some(item=>keyFor(item.id)===key&&item.id!==id))throw Error('已被其他布局使用，请先解除绑定');
      pref.shortcuts||={};pref.shortcuts[id]=key;config();
    }});
    fieldName.onkeydown=e=>{if(e.key==='Backspace')fieldName.value='';
      if(e.altKey&&/^Digit\d$/.test(e.code))fieldName.value='Alt+'+(e.shiftKey?'Shift+':'')+e.code.slice(-1);
      if(e.key!=='Escape'&&e.key!=='Tab')e.preventDefault()};
    dlg.body.append(label(fieldName));dlg.show(fieldName);
  }
  function manage(){
    const dlg=modal('管理预设',{wide:true});
    const choices=field('布局',current,catalog().map(v=>[v.id,v.name])),list=el('div','studio-management');
    function render(){
      const p=lookup(choices.value);if(!p)return;
      const custom=p.group==null;
      const act=(s,f)=>button(s,()=>{dlg.close();return f()});
      list.replaceChildren(note('全局默认 · '+(lookup(pref.default)?.name||'内容工作台')+'　工程默认 · '+(lookup(state.default)?.name||'跟随全局')),
        row(act('设为工程默认',()=>{state.default=p.id;save(scope,state)}),
          !p.scope&&p.id!=='focus'&&act('设为全局默认',()=>{pref.default=p.id;config()}),
          act('跟随全局',()=>{delete state.default;save(scope,state)})),
        row(act('复制…',()=>saveAs(p,true)),act('快捷键…',()=>shortcut(p.id)),act('导出',()=>download('DigWriter-layout.json',JSON.stringify({format:'digwriter.layout/1',name:p.name,...validate(state.layouts[p.id]||p)},null,2),'application/json')),
          act('导入…',()=>SF.lab.file('.json',handle(async file=>{
            const obj=JSON.parse(await file.text());
            if(obj.format!=='digwriter.layout/1'||typeof obj.name!=='string')throw Error('无效的布局文件');
            saveAs({name:obj.name,...validate(obj,true)},true);
          })))),
        ...(custom?[row(act('重命名…',()=>saveAs(p)),act('用当前布局更新',()=>{
          Object.assign(p,validate(snapshot()));delete state.layouts[p.id];save(scope,state);config();
        }),act('删除',()=>{
          if(!confirm('删除布局「'+p.name+'」？'))return;
          if(current===p.id)apply('content');
          pref.mine=pref.mine.filter(x=>x.id!==p.id);delete state.layouts[p.id];config();save(scope,state);
        }))]:[]));
    }
    choices.onchange=render;dlg.body.append(label(choices),list);render();dlg.show(choices);
  }
  function togglePanel(id){
    if(d.isPanelOpen(id))d.closePanel(id);else wb.open(id);
  }
  function close(){
    if(!menu)return;
    menu.remove();menu=null;opener?.();opener=null;
  }
  function popup(which,trigger,done,keyboard,panelActions){
    close();opener=done;
    const presets=which==='presets',bounds=trigger.getBoundingClientRect();
    const box=menu=el('section','studio-menu '+(presets?'preset-browser':'panel-browser'));
    box.setAttribute('aria-label',presets?'选择布局':'面板');
    const left=el('div','studio-browser-left'),list=el('div','studio-list'),preview=el('div','studio-preview');
    const input=field(presets?'搜索预设':'搜索面板','',null,{type:'search',placeholder:presets?'搜索布局…':'查找面板…'});
    left.append(input,list);box.append(left);if(presets)box.append(preview);
    const collection=panels(),folded=new Set(pref[which+'Folded']||[]);
    function show(p){
      if(!p)return;
      const shape=state.layouts[p.id]||p;
      const fav=pref.fav?.includes(p.id);
      const star=button(fav?'★ 已收藏':'☆ 收藏',()=>{
        pref.fav=fav?pref.fav.filter(k=>k!==p.id):[p.id,...(pref.fav||[])];config();draw();show(p);
      },'studio-star');
      const canvas=el('div','studio-mini');
      const tabNames=[];
      for(const r of model.rects(shape.tree)){
        const title=collection.get(r.active)||r.active;
        const cell=el('div','studio-cell',title);
        cell.title=r.ids.map(name).join(' · ');
        tabNames.push(cell.title);
        Object.assign(cell.style,{left:r.x*100+'%',top:r.y*100+'%',width:r.w*100+'%',height:r.h*100+'%'});
        if(r.ids.length>1)cell.append(el('small','',String(r.ids.length)));
        canvas.append(cell);
      }
      preview.dataset.preview=p.id;
      preview.replaceChildren(row(el('strong','',p.name),star),canvas,note(p.description||'自定义布局'),
        el('div','studio-groups',tabNames.join('　/　')),note(state.layouts[p.id]?'已记住上次调整':'默认排布'));
    }
    function draw(){
      const offset=list.scrollTop;list.replaceChildren();
      const q=input.value.trim().toLowerCase();
      const sections=presets?[
        ['收藏',(pref.fav||[]).map(lookup)],['最近使用',(pref.recent||[]).map(lookup)],
        ...model.families.map((name,i)=>[name,model.presets.filter(p=>p.group===i)]),['我的预设',catalog().filter(p=>p.group==null)]
      ]:groups.map(([title,ids],i)=>{
        const pick=ids.split(' ');
        if(i===groups.length-1)for(const id of collection.keys())if(!groups.some(g=>g[1].split(' ').includes(id)))pick.push(id);
        return [title,pick.filter(id=>collection.has(id)).map(id=>({id,name:collection.get(id)}))];
      });
      let top;
      for(const [title,items] of sections){
        const hits=items.filter(p=>p&&(!q||[title,p.name,p.id].join(' ').toLowerCase().includes(q)));
        if(!hits.length&&q)continue;
        const collapsed=!q&&folded.has(title);
        const heading=button(title,()=>{
          folded.has(title)?folded.delete(title):folded.add(title);
          pref[which+'Folded']=[...folded];config();draw();
        },'studio-section');
        heading.prepend(SF.glyph.icon(collapsed?'forward':'downSmall'));
        heading.append(el('small','',String(hits.length)));heading.setAttribute('aria-expanded',String(!collapsed));
        list.append(heading);
        if(collapsed)continue;
        for(const item of hits){
          const b=button(item.name,()=>{
            if(presets){close();apply(item.id)}
            else{togglePanel(item.id);b.setAttribute('aria-checked',String(d.isPanelOpen(item.id)))}
          },'studio-choice');
          b.dataset.item=item.id;b.setAttribute('role','menuitemcheckbox');
          b.setAttribute('aria-checked',String(presets?current===item.id:d.isPanelOpen(item.id)));
          if(presets){
            b.onmouseenter=b.onfocus=()=>show(item);
            if(keyFor(item.id))b.append(el('kbd','',keyFor(item.id)));
          }
          top??=item;list.append(b);
        }
      }
      list.scrollTop=offset;
      if(presets)show(q?top:lookup(current)||top);
    }
    input.oninput=draw;
    box.onkeydown=e=>{
      if(e.key==='Escape'){e.preventDefault();close();trigger.focus();return}
      if(e.key==='Enter'&&e.target===input){e.preventDefault();list.querySelector('.studio-choice')?.click()}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();
        const items=[...box.querySelectorAll('.studio-list button,.studio-browser-foot button:not(:disabled)')];
        if(items.length)items[(items.indexOf(e.target)+items.length+(e.key==='ArrowDown'?1:-1))%items.length].focus();
      }
    };
    if(presets){
      const foot=el('div','studio-browser-foot');
      for(const [s,fn] of [['保存当前布局',()=>saveAs()],['管理预设',manage],['撤销上次切换',undo],['恢复当前预设默认布局',reset]]){
        const control=button(s,()=>{close();fn()});control.disabled=fn===undo&&!last;foot.append(control);
      }
      box.append(foot);
    }else if(panelActions){
      const foot=el('div','studio-browser-foot studio-panel-actions');
      for(const [id,text] of [['current','当前操作'],['op-all','按面板浏览命令'],['op-custom','自定义工具条…']]){
        const b=button(text,()=>{close();panelActions(id)});
        b.dataset.panelCommands=id;
        if(id!=='op-custom')b.setAttribute('aria-haspopup','menu');
        foot.append(b);
      }
      box.append(foot);
    }
    document.body.append(box);draw();box.style.top=bounds.bottom+4+'px';
    box.style.left=Math.max(5,Math.min(bounds.left,innerWidth-box.offsetWidth-8))+'px';
    box.addEventListener('click',e=>e.stopPropagation());
    if(keyboard)input.focus();
  }
  function commands(){
    return [...catalog().map(p=>({id:'preset-'+p.id,label:p.name,run:()=>apply(p.id)})),
      {id:'preset-save',label:'保存当前布局',run:()=>saveAs()},{id:'preset-manage',label:'管理预设',run:manage},
      {id:'preset-reset',label:'恢复当前预设默认布局',run:reset},{id:'preset-undo',label:'撤销上次切换',run:undo}];
  }
  document.addEventListener('pointerdown',e=>{if(menu&&!menu.contains(e.target)&&!e.target.closest('.mb-btn'))close()},true);
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&menu){e.preventDefault();close();return}
    if(e.defaultPrevented||e.isComposing||e.metaKey||e.ctrlKey||!e.altKey||!/^Digit\d$/.test(e.code)
      ||e.target.closest?.('.xterm,.terminal-panel,dialog,input,textarea,select,[contenteditable=true]'))return;
    const key='Alt+'+(e.shiftKey?'Shift+':'')+e.code.slice(-1);
    const item=catalog().find(x=>keyFor(x.id)===key);if(!item)return;
    e.preventDefault();close();apply(item.id);
  });
  window.addEventListener('beforeunload',()=>persist());
  function ready(){
    const turn=++request;
    Promise.resolve(SF.workspaceReady).then(()=>requestAnimationFrame(()=>{if(turn===request)start()}));
  }
  document.addEventListener('DOMContentLoaded',ready);
  document.addEventListener('sf:workspace-changed',ready);
  document.addEventListener('sf:workspace-location',locationChanged);
  SF.layoutStudio={apply,undo,reset,start,commands,panels,popup,close,current:()=>current,persist,
    saveGeometry(layout){if(loaded&&!applying&&autokey()===scope)persist(model.capture(layout))},
    settings:()=>({current,scope,remembered:Object.keys(state.layouts||{})})};
})(window.SF);
