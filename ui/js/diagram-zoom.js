/* Zoom only the rendered vector. State, controls and fullscreen artwork
 * are kept out of the Markdown DOM, undo history and HTML export. */
(function(SF){
  'use strict';
  const roots=SF.surfaces?.uiDocument||document;
  const selector='.sf-mermaid-canvas,.chat-diagram[data-diagram="mermaid"],.diagram-stage';
  const views=new WeakMap(),bars=new WeakMap();
  const clamp=(value,lo,hi)=>Math.max(lo,Math.min(hi,value));
  function model(host) {
    const art=host?.firstElementChild;
    if(!art||!['svg','img'].includes(art.localName))return null;
    let state=views.get(host);
    if(!state||state.art!==art){
      state={host,art,z:1,x:0,y:0,full:host.classList.contains('diagram-stage')};
      views.set(host,state);
    }
    return state;
  }
  function hit(e){
    return model(e.target?.closest?.(selector));
  }
  function measure(s){
    const r=s.host.getBoundingClientRect(),img=s.art.getBoundingClientRect();
    if(!r.width||!r.height||!img.width||!img.height)return null;
    return {w:img.width/s.z,h:img.height/s.z,width:r.width,height:r.height,
      cx:r.left+r.width/2,cy:r.top+r.height/2};
  }
  function update(s){
    const bar=s.tools;
    if(!bar)return;
    const fit=bar.querySelector('[data-diagram-action=fit]');
    fit.textContent=Math.round(s.z*100)+'%';
    fit.title=fit.textContent+' · 恢复适配 (0)';
    bar.querySelector('[data-diagram-action=out]').disabled=s.z<=.25;
    bar.querySelector('[data-diagram-action=in]').disabled=s.z>=64;
  }
  function draw(s,m,z,x,y){
    // Preserve the cursor anchor on the short axis of a tall/wide diagram
    // as well. Keep a smaller picture inside its viewport and clamp a
    // larger one so neither edge can be dragged completely out of sight.
    const edgeX=z<=1?0:Math.abs(m.w*z-m.width)/2,edgeY=z<=1?0:Math.abs(m.h*z-m.height)/2;
    s.x=clamp(x,-edgeX,edgeX)/m.w;s.y=clamp(y,-edgeY,edgeY)/m.h;s.z=z;
    if(z===1){
      s.motion?.cancel();s.motion=null;
    }else{
      // Percent offsets remain proportional when a dock or dialog resizes.
      // Web Animations don't alter inline SVG attributes or serialized style.
      const transform='translate('+s.x*100+'%,'+s.y*100+'%) scale('+z+')';
      const keys=[{transform},{transform}];
      if(s.motion)s.motion.effect.setKeyframes(keys);
      else s.motion=s.art.animate(keys,{duration:0,fill:'forwards'});
    }
    update(s);
  }
  function zoom(s,value,pointer){
    clearTimeout(s.click);
    const m=measure(s);if(!m)return;
    const z=clamp(value,.25,64);
    const factor=z/s.z;
    const ax=pointer?pointer.clientX-m.cx:0,ay=pointer?pointer.clientY-m.cy:0;
    draw(s,m,z,s.x*m.w*factor+ax*(1-factor),s.y*m.h*factor+ay*(1-factor));
  }
  function pan(s,dx,dy){
    const m=measure(s);
    if(m)draw(s,m,s.z,s.x*m.w+dx,s.y*m.h+dy);
  }
  function toggleActual(host,event){
    const s=model(host);if(!s)return;
    clearTimeout(s.click);
    if(s.suppress||event.detail>1||event.defaultPrevented)return;
    s.click=setTimeout(()=>{
      if(!host.isConnected||host.hidden||s.art!==host.firstElementChild)return;
      const m=measure(s);if(!m)return;
      const w=s.art.naturalWidth||m.w;
      zoom(s,s.z===1?(Math.abs(w-m.w)<2?2:w/m.w):1);
    },220);
  }
  function tools(s){
    const doc=s.host.ownerDocument,bar=doc.createElement('div');
    bar.className='diagram-controls';bar.setAttribute('role','group');
    bar.setAttribute('aria-label','Mermaid 缩放');
    function button(id,label,glyph,run){
      const b=doc.createElement('button');
      b.type='button';b.dataset.diagramAction=id;b.title=label;
      b.setAttribute('aria-label',label);
      if(glyph)b.append(SF.glyph.icon(glyph));
      b.addEventListener('mousedown',e=>e.preventDefault());
      b.onclick=e=>{e.preventDefault();e.stopPropagation();run()};
      bar.append(b);
    }
    button('out','缩小 (−)','minus',()=>zoom(s,s.z/1.25));
    button('fit','恢复适配 (0)',null,()=>zoom(s,1));
    button('in','放大 (+)','plus',()=>zoom(s,s.z*1.25));
    if(!s.full)button('expand','展开大图 (双击)','zoom',()=>expand(s));
    s.tools=bar;update(s);
    return bar;
  }
  function hide(doc){
    const item=bars.get(doc);if(!item)return;
    item.dispose();bars.delete(doc);
  }
  function show(s){
    if(s.full)return;
    const {host,art}=s,doc=host.ownerDocument,win=doc.defaultView;
    if(bars.get(doc)?.s===s)return;
    hide(doc);
    const bar=tools(s),watch=new AbortController();
    bar.classList.add('diagram-float');
    const chat=host.closest('.chat-code');
    if(chat)bar.classList.add('diagram-chat-tools');
    // Do not append controls to contenteditable, even when the rendered
    // figure is in an editor detached to a different WebView.
    (host.closest('dialog[open]')||doc.body).append(bar);
    let frame=0,timer=0;
    function place(){
      frame=0;
      if(!host.isConnected||host.ownerDocument!==doc||host.firstElementChild!==art||!host.getClientRects().length){hide(doc);return;}
      const r=host.getBoundingClientRect();
      let top=Math.max(0,r.top),bottom=Math.min(win.innerHeight,r.bottom);
      let right=Math.min(win.innerWidth,r.right);
      const area=host.closest('.agent-log,#workspace,#preview-pane,.dock-pane-body');
      if(area){
        const a=area.getBoundingClientRect();
        top=Math.max(top,a.top);right=Math.min(right,a.right);bottom=Math.min(bottom,a.bottom);
      }
      if(bottom<=top||right<=0||r.left>=win.innerWidth){hide(doc);return;}
      let x=right-bar.offsetWidth-6,y=bottom-top<72?top-bar.offsetHeight-3:top+5;
      const toggle=chat?.querySelector('.chat-toggle')?.getBoundingClientRect();
      if(toggle&&toggle.top>=0&&toggle.bottom<=top+1&&bottom-top<90){
        // Short, wide flowcharts share the header with source and copy.
        // Do not put the zoom buttons on top of either existing action.
        const slot=toggle.left-bar.offsetWidth-6;
        if(slot>r.left+65){
          x=slot;y=toggle.top+(toggle.height-bar.offsetHeight)/2;
        }else y=toggle.top-bar.offsetHeight-5;
      }
      bar.style.left=Math.max(4,x)+'px';
      bar.style.top=Math.max(4,y)+'px';
    }
    const schedule=()=>{if(!frame)frame=win.requestAnimationFrame(place)};
    const resize=win.ResizeObserver&&new win.ResizeObserver(schedule);
    resize?.observe(host);resize?.observe(art);
    const signal=watch.signal;
    function leave(){
      win.clearTimeout(timer);
      timer=win.setTimeout(()=>{
        if(!host.matches(':hover,:focus-within')&&!bar.matches(':hover,:focus-within'))hide(doc);
      },160);
    }
    for(const node of [host,bar]){
      node.addEventListener('mouseleave',leave,{signal});
      node.addEventListener('focusout',leave,{signal});
    }
    doc.addEventListener('scroll',schedule,{capture:true,passive:true,signal});
    win.addEventListener('resize',schedule,{signal});
    win.addEventListener('pagehide',()=>hide(doc),{signal});
    bars.set(doc,{s,dispose(){
      watch.abort();resize?.disconnect();win.clearTimeout(timer);win.cancelAnimationFrame(frame);
      bar.remove();s.tools=null;
    }});
    place();
  }

  function expand(s){
    const doc=s.host.ownerDocument,win=doc.defaultView;
    if(!s.art.isConnected||doc.querySelector('.diagram-reader[open]'))return;
    clearTimeout(s.click);
    hide(doc);
    const dialog=doc.createElement('dialog'),head=doc.createElement('header');
    dialog.className='diagram-reader';dialog.setAttribute('aria-label','Mermaid 大图');
    const title=doc.createElement('strong');title.textContent='Mermaid';
    const help=doc.createElement('span');help.textContent='滚轮缩放 · 拖动平移 · 双击适配 · Esc 退出';
    const stage=doc.createElement('div');stage.className='diagram-stage';stage.tabIndex=0;
    stage.setAttribute('aria-label','图表视口');
    const img=doc.createElement('img');img.alt='Mermaid 图';img.draggable=false;
    if(s.art.localName==='svg'){
      // Display the existing vector as an inert image, without duplicate
      // marker IDs, a second Mermaid render or moving the source figure.
      const markup=new win.XMLSerializer().serializeToString(s.art);
      img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(markup);
    }else{
      if(!s.art.src.startsWith('data:image/svg+xml'))return;
      img.src=s.art.src;stage.classList.add('diagram-paper');
    }
    const ratio=s.art.viewBox?.baseVal;
    const aspect=ratio?.width>0&&ratio.height>0?ratio.width/ratio.height:
      s.art.naturalWidth/Math.max(1,s.art.naturalHeight);
    stage.append(img);
    const inner=model(stage);
    const close=doc.createElement('button');
    close.type='button';close.title='关闭 (Esc)';close.setAttribute('aria-label','关闭大图');
    close.append(SF.glyph.icon('close'));close.onclick=()=>dialog.close();
    head.append(title,help,tools(inner),close);dialog.append(head,stage);doc.body.append(dialog);
    const fit=()=>{
      const width=Math.max(1,Math.min(stage.clientWidth-32,(stage.clientHeight-32)*aspect));
      img.style.width=width+'px';img.style.height=width/aspect+'px';
    };
    const resize=win.ResizeObserver&&new win.ResizeObserver(fit);
    resize?.observe(stage);
    dialog.addEventListener('close',()=>{
      resize?.disconnect();inner.motion?.cancel();dialog.remove();
      if(s.host.isConnected)s.host.focus({preventScroll:true});
    },{once:true});
    dialog.showModal();fit();stage.focus({preventScroll:true});
  }

  function wheel(e){
    const s=hit(e);
    if(!s||e.defaultPrevented||(!s.full&&!e.ctrlKey&&!e.metaKey))return;
    e.preventDefault();e.stopPropagation();
    const delta=(e.deltaY||e.deltaX)*(e.deltaMode===1?16:e.deltaMode===2?240:1);
    zoom(s,s.z*Math.exp(-clamp(delta,-360,360)*.002),e);
    show(s);
  }
  function down(e){
    const s=hit(e);
    if(!s||s.z<=1||e.button!==0||e.target.closest('a,button'))return;
    const {host}=s,win=host.ownerDocument.defaultView;
    const m=measure(s);if(!m)return;
    const x=s.x*m.w,y=s.y*m.h;
    e.preventDefault();e.stopPropagation();
    host.focus({preventScroll:true});host.setPointerCapture(e.pointerId);
    const stop=new AbortController();
    function move(event){
      if(event.pointerId!==e.pointerId)return;
      const dx=event.clientX-e.clientX,dy=event.clientY-e.clientY;
      if(Math.abs(dx)+Math.abs(dy)>3)s.suppress=true;
      if(s.suppress)draw(s,m,s.z,x+dx,y+dy);
    }
    function end(event){
      if(event.pointerId!=null&&event.pointerId!==e.pointerId)return;
      stop.abort();
      if(host.hasPointerCapture(e.pointerId))host.releasePointerCapture(e.pointerId);
      win.setTimeout(()=>{s.suppress=false},0);
    }
    host.addEventListener('pointermove',move,{signal:stop.signal});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])host.addEventListener(type,end,{signal:stop.signal});
    win.addEventListener('blur',end,{signal:stop.signal});
  }
  function keys(e){
    if(e.isComposing||e.altKey||e.defaultPrevented)return;
    const reader=e.target?.closest?.('.diagram-reader');
    if(reader&&e.key==='Escape'){e.preventDefault();e.stopPropagation();reader.close();return;}
    const s=hit(e);
    if(!s||e.target!==s.host)return;
    const action={
      '+':()=>zoom(s,s.z*1.25),'=':()=>zoom(s,s.z*1.25),'-':()=>zoom(s,s.z/1.25),
      '0':()=>zoom(s,1),Escape:()=>zoom(s,1),Enter:()=>s.full?zoom(s,1):expand(s),
      ArrowUp:()=>pan(s,0,48),ArrowDown:()=>pan(s,0,-48),
      ArrowLeft:()=>pan(s,48,0),ArrowRight:()=>pan(s,-48,0)
    };
    if(!Object.hasOwn(action,e.key)||s.z<=1&&e.key.startsWith('Arrow'))return;
    e.preventDefault();e.stopPropagation();action[e.key]();
  }
  roots.addEventListener('mouseover',e=>{
    const s=hit(e);
    if(s&&(!e.relatedTarget?.nodeType||!s.host.contains(e.relatedTarget)))show(s);
  },true);
  roots.addEventListener('focusin',e=>{const s=hit(e);if(s)show(s)},true);
  roots.addEventListener('dblclick',e=>{
    const s=hit(e);
    if(!s||e.target.closest('a,button'))return;
    e.preventDefault();e.stopPropagation();
    if(s.full)zoom(s,1);else expand(s);
  },true);
  roots.addEventListener('pointerdown',down,true);
  roots.addEventListener('wheel',wheel,{passive:false,capture:true});
  roots.addEventListener('keydown',keys,true);
  SF.diagramZoom={toggleActual,open(host){const s=model(host);if(s)expand(s)}};
})(window.SF);
