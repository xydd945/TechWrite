/* Stable buttons for ordinary tab strips. Above 48 tabs retain a viewport and
   the active button only, while every document remains available to navigation. */
window.SF=window.SF||{};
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
    const movable=!!config.move && !!SF.dock?.contentMode?.();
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
    const keep=new Set(view.slice(left,right));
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
