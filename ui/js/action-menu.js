/* Shared popup for editor content, dock tabs and floating groups. Keep the
   current selection until an action is invoked. Never execute on hover. */
(function(SF){
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  let current,keyboardOrigin=false,seq=0;
  const margin=7;
  const enabled=entry=>Array.from(entry.menu.querySelectorAll('.ctx-item:not(:disabled)'));
  const contains=node=>current?.stack.some(t=>t.menu.contains(node));
  const clamp=(x,max)=>Math.max(margin,Math.min(x,max-margin));
  function viewport(){
    const vp=SF.layoutViewport?.();
    return {w:vp?.width||innerWidth,h:vp?.height||innerHeight,
      sx:vp?.rectScaleX||1,sy:vp?.rectScaleY||1};
  }
  function position(menu,x,y,parent){
    const doc=menu.ownerDocument,external=doc!==globalThis.document;
    const {w,h,sx,sy}=external?{w:doc.defaultView.innerWidth,h:doc.defaultView.innerHeight,sx:1,sy:1}:viewport();
    Object.assign(menu.style,{position:'fixed',inset:'auto',left:'0',top:'0',
      maxWidth:Math.max(0,w-margin*2)+'px',maxHeight:Math.max(0,h-margin*2)+'px'});
    const width=menu.offsetWidth,height=menu.offsetHeight;
    let left=external?x:(SF.clientToRectX?.(x)??x)/sx,top=external?y:(SF.clientToRectY?.(y)??y)/sy;
    if(parent){
      const rect=parent.getBoundingClientRect();
      top=rect.top/sy-5;
      const a=rect.right/sx+2,b=rect.left/sx-width-2;
      left=a+width<=w-margin || (b<margin && w-rect.right/sx>=rect.left/sx)?a:b;
    } else {
      if(left+width>w-margin && left>=width+margin)left-=width;
      if(top+height>h-margin && top>=height+margin)top-=height;
    }
    menu.style.left=clamp(left,w-width)+'px';
    menu.style.top=clamp(top,h-height)+'px';
  }
  function trim(depth){
    if(!current)return;
    clearTimeout(current.hover);
    while(current.stack.length>depth){
      const {menu,parent}=current.stack.pop();
      parent?.setAttribute('aria-expanded','false');
      if(menu.hidePopover && menu.matches(':popover-open'))menu.hidePopover();
      menu.classList.add('hidden');
      menu.replaceChildren();
      if(parent)menu.remove();
    }
  }
  function hide(restore=false){
    if(!current)return;
    const {root,origin,owner,onClose}=current;
    trim(0);
    if(owner && root.parentElement!==owner)owner.appendChild(root);
    current=null;
    onClose?.();
    if(restore && origin?.isConnected && typeof origin.focus==='function')origin.focus({preventScroll:true});
  }
  function focusItem(entry,button,take=true){
    if(!button || button.disabled) return;
    if(entry.active!==button){
      entry.active?.classList.remove('ctx-active');
      entry.active=button;
      button.classList.add('ctx-active');
      entry.menu.setAttribute('aria-activedescendant',button.id);
    }
    if(take){
      entry.menu.focus({preventScroll:true});
      const box=button.getBoundingClientRect(),rect=entry.menu.getBoundingClientRect();
      if(box.bottom>rect.bottom-4 || box.top<rect.top+4)button.scrollIntoView?.({block:'nearest',inline:'nearest'});
    }
  }
  function submenu(entry,button,item,keyboard){
    if(!current || button.disabled || !entry.menu.contains(button))return;
    clearTimeout(current.hover);
    focusItem(entry,button,false);
    const groups=item.getGroups?.() || item.childrenGroups || [{items:item.children}];
    let next=current.stack[entry.depth+1];
    if(!next || next.parent!==button){
      trim(entry.depth+1);
      const sub=document.createElement('div');
      sub.id=entry.depth?'ctx-submenu-'+entry.depth:'ctx-submenu';
      sub.className='ctx-child hidden';
      sub.setAttribute('aria-label',item.label);
      current.root.parentNode.appendChild(sub);
      button.setAttribute('aria-expanded','true');
      button.setAttribute('aria-controls',sub.id);
      next=render(sub,groups,button);
      if(!next)return;
      position(sub,0,0,button);
    }
    if(keyboard)focusItem(next,enabled(next)[0]);
  }
  function buttonFor(item,entry) {
    const button=document.createElement('button');
    const nested=!!(item.getGroups || item.children?.length || item.childrenGroups?.length);
    button.type='button';
    button.id='dw-menu-item-'+(++seq);
    button.className='ctx-item'+(item.danger?' danger':'')+(nested?' has-sub':'');
    button.tabIndex=-1;
    button.setAttribute('role',item.checked==null?'menuitem':'menuitemcheckbox');
    if(item.checked!=null)button.setAttribute('aria-checked',String(!!item.checked));
    button.disabled=!!item.disabled;
    if(button.disabled)button.setAttribute('aria-disabled','true');
    if(item.id)button.dataset.ctxId=item.id;
    if(item.dataItem)button.dataset.item=item.dataItem;
    if(item.del)current.alternates.set(button,item);
    if(current.zone==='menubar')button.classList.add('mb-item');
    const icon=document.createElement('span');
    icon.className='ctx-ic';
    icon.setAttribute('aria-hidden','true');
    const theme=item.dataItem?.startsWith('theme-') &&
      window.SF_VSCODE_THEMES?.find(entry=>'theme-'+entry.id===item.dataItem);
    const glyph=item.checked?'check':SF.glyph.forAction(item);
    if(theme?.terminal) {
      icon.classList.add('ctx-swatch');
      icon.style.setProperty('--sample-bg',theme.terminal.background);
      icon.style.setProperty('--sample-ink',theme.terminal.cursor);
    }
    else if(glyph)icon.append(SF.glyph.icon(glyph));
    else if(item.icon && /^(B|I|U|T|H[1-6]|<>|<\/>|#|\{ \}|\[ \])$/.test(item.icon))icon.textContent=item.icon;
    const label=document.createElement('span');
    label.className='ctx-text';label.textContent=item.label;
    button.append(icon,label);
    const hint=String(item.hint||'');
    if(hint && hint.length<25 && /^(?:Ctrl|Alt|Shift|Enter|F\d|Esc|Tab|Delete|Del|Space|Backspace|⌘)/i.test(hint)){
      const shortcut=document.createElement('kbd');
      shortcut.className='ctx-hint';shortcut.textContent=hint;
      button.append(shortcut);
    } else if(hint) {
      button.title=hint;
      button.setAttribute('aria-description',hint);
    } else if(item.label?.length>17)button.title=item.label;
    if(theme && item.checked)button.appendChild(SF.glyph.icon('check'));
    if(item.title)button.title=item.title;
    const pin=['menubar','wave','wave-lane','project-flow'].includes(current.zone)?null:SF.panelOptions?.pinState?.(current.panel,item);
    if(pin!=null){
      button.title=[button.title,'Alt + 点击'+(pin?'取消固定':'固定到此面板')].filter(Boolean).join(' · ');
      button.dataset.pin=pin?'on':'off';
    }
    if(item.count>0){
      const badge=document.createElement('span');
      badge.className='mb-panel-count';badge.textContent=String(item.count);
      button.append(badge);
    }
    if(nested){
      button.setAttribute('aria-haspopup','menu');
      button.setAttribute('aria-expanded','false');
      const arrow=SF.glyph.icon('arrow');
      arrow.classList.add('ctx-arrow');button.appendChild(arrow);
    }
    button.addEventListener('pointerenter',e=>{
      if(!current || !entry.menu.isConnected || e.pointerType==='touch')return;
      clearTimeout(current.hover);
      const other=current.stack[entry.depth+1]?.parent;
      if(other===button)return;
      if(!button.disabled)focusItem(entry,button,false);
      current.hover=setTimeout(()=>{
        if(!current || current.stack[entry.depth]!==entry || !button.isConnected)return;
        if(nested&&!button.disabled)submenu(entry,button,item,false);
        else trim(entry.depth+1);
      },other?220:105);
    });
    button.addEventListener('click',event=>{
      event.preventDefault();event.stopPropagation();
      if(button.disabled || current?.stack[entry.depth]!==entry)return;
      if(nested) {submenu(entry,button,item,!event.detail);return;}
      if(event.altKey && pin!=null){
        const panel=current.panel;
        hide(true);
        SF.panelOptions.togglePin(panel,item);return;
      }
      if(current.valid&&!current.valid()){
        hide(true);SF.toast('操作对象已变更，请重新打开菜单');return;
      }
      const {zone}=current;
      if(item.id && zone!=='menubar' && SF.ctxmenu?.smartEnabled()) SF.ctxmenu.noteUse(zone,item.id);
      hide(true);
      try {Promise.resolve(item.action?.()).catch(fail);} catch(error){fail(error);}
    });
    return button;
  }
  function fail(error) {
    console.error('Menu action failed',error);
    SF.toast?.('操作失败，请检查当前面板的状态');
  }
  // Build the query index lazily and only from this invocation's context.
  // Dynamic submenus stay lazy. Static overflow actions are searchable too.
  function finder(entry,groups){
    const menu=entry.menu;
    const input=document.createElement('input');
    input.type='search';input.className='command-filter';
    input.placeholder='查找操作     /';input.autocomplete='off';input.spellcheck=false;
    input.setAttribute('aria-label','查找操作，包含更多操作');
    input.addEventListener('pointerdown',e=>e.stopPropagation());
    const initial=Array.from(menu.childNodes);
    menu.prepend(input);
    entry.filter=input;
    let index;
    function collect(groups,trail='',depth=0) {
      if(depth>8)return;
      for(const group of groups){
        const scope=[trail,group.title].filter(Boolean).join(' › ');
        for(const item of group.items||[]){
          if(!item)continue;
          if(!item.disabled && (item.childrenGroups||item.children)){
            collect(item.childrenGroups||[{items:item.children}],item.id==='__more'?scope:[scope,item.label].filter(Boolean).join(' › '),depth+1);
          } else {
            const caption=[scope,item.label,item.shortcut,item.title].filter(Boolean).join(' ').toLowerCase();
            index.push({scope,item,caption});
          }
        }
      }
    }
    input.oninput=()=>{
      if(!current || current.stack[0]!==entry)return;
      trim(1);entry.active?.classList.remove('ctx-active');entry.active=null;
      menu.removeAttribute('aria-activedescendant');
      const query=input.value.trim().toLowerCase();
      while(menu.lastChild!==input)menu.lastChild.remove();
      if(!query)menu.append(...initial);
      else{
        if(!index){index=[];collect(groups);}
        const words=query.split(/\s+/);
        const hits=index.filter(hit=>words.every(w=>hit.caption.includes(w)));
        if(!hits.length){
          const blank=document.createElement('div');blank.className='ctx-label';blank.textContent='未找到相关操作';menu.append(blank);
        }
        for(const hit of hits){
          const btn=buttonFor(hit.item,entry);
          if(hit.scope){btn.title=[hit.scope,btn.title].filter(Boolean).join(' · ');}
          menu.append(btn);
        }
        focusItem(entry,enabled(entry).find(b=>!b.classList.contains('danger')),false);
      }
      menu.scrollTop=0;
      position(menu,current.x,current.y);
    };
  }
  function render(menu,groups,parent) {
    const entry={menu,parent,depth:current.stack.length,active:null};
    current.stack.push(entry);
    menu.replaceChildren();
    menu.setAttribute('role','menu');menu.tabIndex=-1;
    menu.removeAttribute('aria-activedescendant');
    menu.classList.add('dw-menu');
    menu.dataset.level=entry.depth;
    menu.dataset.zone=current.zone;
    menu.style.zIndex=String(12000+entry.depth);
    menu.dataset.panel=current.panel||'';
    SF.panelOptions?.decorate(menu,current.panel);
    for(const group of groups){
      if(!group?.items?.length)continue;
      if(menu.childElementCount){
        const divider=document.createElement('div');
        divider.className='ctx-separator dock-menu-sep';
        divider.setAttribute('role','separator');
        menu.appendChild(divider);
      }
      const section=document.createElement('div');
      section.className='ctx-group';section.setAttribute('role','group');
      if(group.title){
        section.setAttribute('aria-label',group.title);
        const caption=document.createElement('div');
        caption.className='ctx-label';
        caption.textContent=group.title;
        if(group.glyph)caption.prepend(SF.glyph.icon(group.glyph));
        section.appendChild(caption);
      }
      for(const item of group.items)if(item)section.appendChild(buttonFor(item,entry));
      menu.appendChild(section);
    }
    if(!entry.depth && current.zone!=='menubar' &&
      (menu.querySelectorAll('.ctx-item').length>=7 || menu.querySelector('[data-ctx-id="__more"]')))finder(entry,groups);
    menu.classList.remove('hidden');
    menu.scrollTop=0;
    // The native top layer keeps the popup above an open dialog and outside
    // transformed or clipped panels. Fixed positioning is the fallback.
    if(menu.showPopover){
      menu.setAttribute('popover','manual');
      try {menu.showPopover();} catch {menu.removeAttribute('popover');}
    }
    if(entry.depth){
      menu.addEventListener('pointerenter',()=>{if(current)clearTimeout(current.hover);});
    }
    return entry;
  }
  function show({root,groups,x,y,zone,panel,trigger,onClose,onCycle,keyboard=keyboardOrigin}){
    hide();
    if(!root || !groups?.some(g=>g?.items?.length))return false;
    const doc=trigger?.ownerDocument||SF.surfaces?.here?.()||document;
    const origin=doc.activeElement&&doc.activeElement!==doc.body?doc.activeElement:trigger;
    const valid=SF.workbench?.commandTarget?.(panel);
    const modal=trigger?.closest('dialog[open]');
    const owner=root.parentElement;
    const destination=modal||trigger?.ownerDocument?.body||SF.surfaces?.here().body;
    if(destination && root.ownerDocument!==destination.ownerDocument) destination.appendChild(root);
    if(modal && owner!==modal) modal.appendChild(root);
    current={root,owner,zone,panel,x,y,valid,origin,trigger,onClose,onCycle,alternates:new WeakMap(),stack:[],hover:0,text:'',time:0};
    current.anchor=trigger?.getBoundingClientRect?.();
    const entry=render(root,groups);
    position(root,x,y);
    if(keyboard)focusItem(entry,enabled(entry)[0]);
    return true;
  }
  function keydown(event){
    if(event.isComposing || event.keyCode===229)return;
    const key=event.key;
    if(!current){
      if(key!=='ContextMenu' && !(event.shiftKey && key==='F10'))return;
      const target=event.target?.closest?.('[tabindex],button,input,textarea,select,a,[contenteditable]')||document.activeElement;
      if(!target || target===document.body || target.closest('[data-own-context-menu]'))return;
      const b=target.getBoundingClientRect();
      const synthetic=new MouseEvent('contextmenu',{clientX:Math.max(1,b.left+10),clientY:Math.max(1,b.top+Math.min(26,b.height)),
        button:2,view:window,bubbles:true,cancelable:true});
      keyboardOrigin=true;
      try {target.dispatchEvent(synthetic);} finally {keyboardOrigin=false;}
      if(current) {event.preventDefault();event.stopImmediatePropagation();}
      return;
    }
    const entry=current.stack.at(-1);
    if(entry.filter && key==='/' && event.target!==entry.filter && !event.ctrlKey&&!event.altKey){
      event.preventDefault();event.stopImmediatePropagation();entry.filter.focus();entry.filter.select();return;
    }
    if(event.target===entry.filter && entry.filter){
      if(key==='Escape' && entry.filter.value){
        event.preventDefault();event.stopImmediatePropagation();entry.filter.value='';entry.filter.oninput();return;
      }
      if(key==='Enter'){
        event.preventDefault();event.stopImmediatePropagation();
        if(entry.active && !entry.active.classList.contains('danger'))entry.active.click();
        return;
      }
      if(key!=='ArrowDown' && key!=='ArrowUp' && key!=='Escape' && key!=='Tab'){event.stopPropagation();return;}
      if(key==='ArrowDown' && entry.active) {
        event.preventDefault();event.stopImmediatePropagation();focusItem(entry,entry.active);return;
      }
    }
    const items=enabled(entry);
    const i=items.indexOf(entry.active);
    let target;
    if(key==='Escape'||key==='ArrowLeft'){
      if(entry.parent) {trim(entry.depth);focusItem(current.stack.at(-1),entry.parent);}
      else if(key==='ArrowLeft' && current.onCycle)current.onCycle(-1);
      else hide(true);
    }else if(key==='Tab'){
      hide(true);
      return;
    }else if(key==='ArrowDown')target=items[(i+1)%items.length];
    else if(key==='ArrowUp')target=items[i<=0?items.length-1:i-1];
    else if(key==='Home')target=items[0];
    else if(key==='End')target=items.at(-1);
    else if(key==='Enter'||key===' '||key==='ArrowRight'){
      const b=items[i]||items[0];
      if(b && (key!=='ArrowRight'||b.hasAttribute('aria-haspopup')))b.click();
      else if(key==='ArrowRight')current.onCycle?.(1);
    }else if(!event.altKey&&!event.metaKey&&!event.ctrlKey && key.length===1) {
      const now=performance.now();
      current.text=(now-current.time<650?current.text:'')+key.toLowerCase();
      current.time=now;
      const rotated=items.slice(i+1).concat(items.slice(0,i+1));
      target=rotated.find(b=>b.querySelector('.ctx-text').textContent.toLowerCase().startsWith(current.text));
    }else{
      if(!['Shift','Control','Alt','Meta'].includes(key))hide(true);
      return;
    }
    event.preventDefault();event.stopImmediatePropagation();
    if(target)focusItem(entry,target);
  }
  window.addEventListener('keydown',keydown,true);
  SF.surfaces?.onWindow('keydown',keydown,true);
  SF.surfaces?.onWindow('blur',()=>hide());
  document.addEventListener('pointerdown',e=>{
    if(!current || contains(e.target))return;
    if((current.zone==='menubar'||current.zone==='wave'||current.zone==='project-flow') && current.trigger?.contains(e.target))return;
    hide();
  },true);
  document.addEventListener('mousedown',e=>{if(current && contains(e.target))e.preventDefault();},true);
  document.addEventListener('contextmenu',e=>{
    if(!current||!contains(e.target))return;
    e.preventDefault();e.stopPropagation();
    const alternate=current.alternates.get(e.target.closest('.ctx-item'));
    if(alternate){
      hide(true);
      SF.ctx?.open([{title:'已保存的布局',items:[
        {label:'应用此布局',action:alternate.action,glyph:'split'},
        {label:'删除此布局',action:alternate.del,danger:true}
      ]}],e.clientX,e.clientY);
    }
  },true);
  document.addEventListener('wheel',e=>{if(current && !contains(e.target))hide();},{capture:true,passive:true});
  document.addEventListener('scroll',e=>{
    if(!current)return;
    const i=current.stack.findIndex(t=>t.menu===e.target);
    if(i>=0 && i<current.stack.length-1)trim(i+1);
    else if(i<0&&!contains(e.target)&&e.target?.contains?.(current.trigger)){
      // A reveal scroll may have finished before the right click, while its
      // event is still queued. Only dismiss if the anchor actually moved.
      const before=current.anchor,after=current.trigger?.getBoundingClientRect?.();
      if(!before||!after||after.left!==before.left||after.top!==before.top)hide();
    }
  },true);
  document.addEventListener('sf:sash-drag-start',()=>hide());
  document.addEventListener('sf:dock-panel-shown',()=>{
    if(current&&current.trigger&&(!current.trigger.isConnected||current.trigger.closest?.('[inert], [hidden]')||
      current.trigger.checkVisibility?.({visibilityProperty:true})===false))hide();
  });
  window.addEventListener('resize',()=>hide());
  window.addEventListener('blur',()=>hide());
  SF.actionMenu={show,hide,position,contains,isOpen:()=>!!current};
})(window.SF=window.SF||{});
