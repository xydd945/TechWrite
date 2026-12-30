/* Stable buttons for ordinary tab strips. Above 48 tabs retain a viewport and
   the active button only, while every document remains available to navigation. */
/* Keep a same-row drop separate from Dockview's split gesture. Only the
   stable identity travels with the gesture, never a document or terminal. */
window.SF=window.SF||{};
window.SF.tabOrder=(()=>{
  'use strict';
  function move(items,from,to,after,id=x=>x){
    const a=items.findIndex(x=>id(x)===from),b=items.findIndex(x=>id(x)===to);
    if(a<0||b<0||a===b||a===b+Number(after)-Number(a<b))return false;
    const [source]=items.splice(a,1);
    items.splice(b+Number(after)-Number(a<b),0,source);
    return true;
  }
  function bind(root,selector,id,commit,all){
    const item=e=>e.target.closest?.(selector);
    const ignore='input,textarea,[contenteditable=true],.tab-close,.desk-page-close,.tt-close';
    let skip=false;
    root.addEventListener('pointerdown',e=>{skip=!!e.target.closest?.(ignore)},true);
    root.addEventListener('keydown',e=>{
      if(!e.ctrlKey||!e.shiftKey||e.metaKey||e.altKey||!['PageUp','PageDown'].includes(e.key)||e.target.closest(ignore))return;
      const tab=item(e);if(!tab)return;
      const from=id(tab),keys=all?all():Array.from(root.querySelectorAll(selector),id);
      const i=keys.indexOf(from),after=e.key==='PageDown',to=keys[i+(after?1:-1)];
      if(i<0)return;
      e.preventDefault();e.stopImmediatePropagation();
      if(to==null)return;
      commit(from,to,after);
      root.ownerDocument.defaultView.requestAnimationFrame(()=>{
        const next=Array.from(root.querySelectorAll(selector)).find(n=>id(n)===from);
        const button=next?.querySelector('[role=tab]')||next;
        button?.focus({preventScroll:true});button?.scrollIntoView?.({block:'nearest',inline:'nearest'});
      });
    },true);
    root.addEventListener('dragstart',event=>{
      const src=item(event);
      if(!src||!event.dataTransfer||event.defaultPrevented)return;
      if(skip||event.target.closest(ignore)){event.preventDefault();return;}
      const doc=root.ownerDocument,win=doc.defaultView;
      const from=id(src);if(from==null)return;
      const abort=new AbortController(),opts={signal:abort.signal,capture:true};
      let frame=0,delta=0,x=0,y=0,marked=null,after=false,inside=false;
      function unmark(){
        marked?.classList.remove('tab-before','tab-after');marked=null;
      }
      function marker(target){
        if(!target||!root.contains(target)||id(target)===from){unmark();return;}
        const box=target.getBoundingClientRect(),right=x>box.left+box.width/2;
        if(marked===target&&after===right)return;
        unmark();after=right;marked=target;
        target.classList.add(after?'tab-after':'tab-before');
      }
      function scroll(){
        frame=0;if(!delta||!root.isConnected)return;
        const start=root.scrollLeft;
        root.scrollLeft+=delta;
        if(start===root.scrollLeft)return;
        marker(doc.elementFromPoint(x,y)?.closest(selector));
        frame=win.requestAnimationFrame(scroll);
      }
      function stop(){
        unmark();delta=0;inside=false;
        if(frame)win.cancelAnimationFrame(frame);frame=0;
      }
      function finish(){
        abort.abort();stop();src.classList.remove('tab-moving');delete root.dataset.sortKey;
        window.SF.contentDesk?.clearTabDrag?.();
      }
      function targetAt(e){
        if(!root.contains(e.target))return null;
        const el=item(e);
        if(el)return el;
        const tabs=root.querySelectorAll(selector);
        if(tabs.length&&x>=tabs[tabs.length-1].getBoundingClientRect().right)return tabs[tabs.length-1];
        return null;
      }
      event.dataTransfer.setData('application/x-digwriter-order','move');
      event.dataTransfer.effectAllowed='move';
      root.dataset.sortKey=from;src.classList.add('tab-moving');
      win.addEventListener('dragover',e=>{
        if(!root.isConnected){finish();return;}
        if(!root.contains(e.target)){stop();return;}
        if(!inside)window.SF.contentDesk?.hideTabDrop?.();
        inside=true;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='move';
        x=e.clientX;y=e.clientY;
        const box=root.getBoundingClientRect(),edge=Math.min(40,box.width/5);
        delta=x<box.left+edge?-14:x>box.right-edge?14:0;
        if(delta&&!frame)frame=win.requestAnimationFrame(scroll);
        marker(targetAt(e));
      },opts);
      win.addEventListener('drop',e=>{
        if(!root.contains(e.target)){stop();return;}
        e.preventDefault();e.stopPropagation();x=e.clientX;
        marker(targetAt(e));
        const to=marked&&id(marked),putAfter=after;
        finish();
        if(to!=null)commit(from,to,putAfter);
      },opts);
      win.addEventListener('dragend',finish,opts);
      win.addEventListener('pagehide',finish,opts);
      src.addEventListener('dragend',finish,{signal:abort.signal,once:true});
    });
  }
  return {bind,move};
})();
window.SF.tabStrip=function(root,config) {
  'use strict';
  const width=178, nodes=new Map(), SF=window.SF;
  let view=[], selected='', pending=0, client=0, previous='';
  function button(tab,i) {
    let el=nodes.get(tab);
    if (!el) {
      el=document.createElement('button');
      el.type='button';
      el.setAttribute('role','tab');
      el.innerHTML='<span class="tab-kind"></span><span class="tab-title"></span>'+
        '<span class="tab-temp-badge">临时</span><span class="tab-dot"></span>'+
        '<span class="tab-close" role="button" title="关闭">×</span>';
      nodes.set(tab,el);
    }
    const name=tab.title||tab.fileName||SF.basename(tab.path);
    const active=tab.path===selected;
    const classes='tab'+(active?' active':'')+(tab.dirty?' dirty':'')+(tab.temp?' temp':'')+
      (tab.remote?' remote':'')+(tab.suspended?' suspended':'')+(tab.preview?' desk-preview':'');
    const tip=tab.remote?((tab.remote.mode==='sftp'?'SFTP · ':'SSH · ')+tab.remote.label+'\n'+name):
      tab.temp?'临时文件 · '+name:name+'\n'+config.path(tab.path);
    const icon=config.icon(tab.kind,tab);
    if (el.className!==classes) el.className=classes;
    const movable=!!config.move;
    if(el.draggable!==movable)el.draggable=movable;
    if (el.dataset.path!==tab.path) el.dataset.path=tab.path;
    if (el.title!==tip) el.title=tip;
    if (el.getAttribute('aria-selected')!==String(active)) {
      el.setAttribute('aria-selected',String(active));
      el.tabIndex=active?0:-1;
    }
    const pos=i+1;
    if (el.getAttribute('aria-posinset')!==String(pos)) el.setAttribute('aria-posinset',pos);
    if (el.getAttribute('aria-setsize')!==String(view.length)) el.setAttribute('aria-setsize',view.length);
    if (el.children[0].textContent!==icon) el.children[0].textContent=icon;
    if (el.children[1].textContent!==name) el.children[1].textContent=name;
    if (el.children[2].hidden===!!tab.temp) el.children[2].hidden=!tab.temp;
    return el;
  }
  function draw(force) {
    const n=view.length, virtual=n>48;
    let left=0, right=n;
    if (virtual) {
      const first=Math.floor(root.scrollLeft/width);
      left=Math.max(0,first-4);
      right=Math.min(n,first+Math.ceil((client||root.clientWidth||1280)/width)+5);
    }
    const signature=left+'-'+right;
    if (!force && previous===signature) return;
    previous=signature;
    const active=view.findIndex(t=>t.path===selected);
    const total=n*width+'px';
    root.classList.toggle('many-tabs',virtual);
    if (virtual && root.style.getPropertyValue('--tab-width-total')!==total)
      root.style.setProperty('--tab-width-total',total);
    const dragging=root.dataset.sortKey?view.findIndex(t=>t.path===root.dataset.sortKey):-1;
    const keep=new Set(view.slice(left,right));
    if(dragging>=0)keep.add(view[dragging]);
    if (active>=0) keep.add(view[active]);
    const recycled=[];
    for (const [tab,el] of nodes) if (!keep.has(tab)) {
      nodes.delete(tab);
      if (virtual && !el.matches(':focus,:active')) recycled.push(el);
      else el.remove();
    }
    if (recycled.length>1) recycled.sort((a,b)=>parseFloat(a.style.left)-parseFloat(b.style.left));
    let cursor=root.firstChild;
    function add(index) {
      if (recycled.length && !nodes.has(view[index])) nodes.set(view[index],recycled.shift());
      const el=button(view[index],index);
      const offset=virtual?index*width+'px':'';
      if (el.style.left!==offset) el.style.left=offset;
      if (cursor!==el) root.insertBefore(el,cursor);
      cursor=el.nextSibling;
    }
    if (active>=0 && active<left) add(active);
    for (let i=left;i<right;i++) add(i);
    if (active>=right) add(active);
    for(const el of recycled) el.remove();
  }
  function schedule() {
    if (!pending && view.length>48) pending=requestAnimationFrame(()=>{pending=0;draw(false);});
  }
  if(config.move)SF.tabOrder.bind(root,'.tab',tab=>tab.dataset.path,config.move,()=>view.map(t=>t.path));
  root.addEventListener('scroll',schedule,{passive:true});
  if (window.ResizeObserver) {
    const observer=new ResizeObserver(entries=>{client=entries[0].contentRect.width;schedule();});
    observer.observe(root);
  }
  root.addEventListener('click',event=>{
    const tab=event.target.closest('.tab');
    if (!tab) return;
    if (event.target.closest('.tab-close')) {
      event.stopPropagation();
      config.close(tab.dataset.path);
    } else config.activate(tab.dataset.path);
  });
  root.addEventListener('dblclick',event=>{
    const tab=event.target.closest('.tab');
    if(tab&&!event.target.closest('.tab-close'))config.retain?.(tab.dataset.path);
  });
  root.addEventListener('auxclick',event=>{
    const tab=event.target.closest('.tab');
    if (tab && event.button===1) {event.preventDefault();config.close(tab.dataset.path);}
  });
  root.addEventListener('keydown',event=>{
    const tab=event.target.closest('.tab');
    if (!tab || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key==='Delete') {event.preventDefault();config.close(tab.dataset.path);return;}
    const n=view.length, i=view.findIndex(t=>t.path===tab.dataset.path);
    const index={ArrowLeft:(i-1+n)%n,ArrowRight:(i+1)%n,Home:0,End:n-1}[event.key];
    if (!Number.isInteger(index)||!view[index]) return;
    event.preventDefault();
    const next=view[index];
    Promise.resolve(config.activate(next.path)).then(()=>{
      if (next.path===selected) nodes.get(next)?.focus({preventScroll:true});
    });
  });
  return function render(tabs,path) {
    view=tabs;
    selected=path;
    draw(true);
  };
};
