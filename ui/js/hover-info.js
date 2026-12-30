/* One source, one preview. Geometry is in fixed-position CSS pixels, even
 * with editor zoom, document zoom and monitor DPI applied together. */
(function (root, factory) {
  'use strict';
  const api=factory();
  if(typeof module==='object' && module.exports) module.exports=api;
  else {
    root.SF.createHoverInfo=api.create;
    // Snapshot only the empty shell at startup. Never export the live card,
    // which might show a pinned note or a preview from another document.
    const shell=document.getElementById('hover-card').outerHTML;
    root.SF.exportHoverInfo=()=>({shell,controller:'('+factory.toString()+')().create'});
  }
})(globalThis,function(){
  'use strict';
  const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi));
  const margin=10, gap=10;

  function place(view,anchor,size,preferred){
    const {width:w,height:h}=size;
    const x=(anchor.left+anchor.right)/2, y=(anchor.top+anchor.bottom)/2;
    const right=view.width-margin,bottom=view.height-margin;
    const room={below:bottom-anchor.bottom-gap,above:anchor.top-margin-gap,
      right:right-anchor.right-gap,left:anchor.left-margin-gap};
    const order=preferred==='side'?['right','left','below','above']:
      preferred==='above'?['above','below','right','left']:['below','above','right','left'];
    let side=order.find(s=>room[s]>=(s==='below'||s==='above'?h:w));
    if(!side)side=room.below>=room.above?'below':'above';
    const vertical=side==='below'||side==='above';
    const height=vertical?Math.min(h,Math.max(0,room[side])):h;
    const left=clamp(vertical?x-Math.min(58,w*.25):side==='right'?anchor.right+gap:anchor.left-gap-w,margin,right-w);
    const top=clamp(vertical?(side==='below'?anchor.bottom+gap:anchor.top-gap-height):y-Math.min(44,h*.3),margin,bottom-height);
    return {side,left:Math.round(left),top:Math.round(top),height,
      notch:clamp(vertical?x-left:y-top,18,(vertical?w:height)-18)};
  }

  function create({copy,context,services=globalThis.SF,ownerDocument=globalThis.document}){
    const document=ownerDocument,window=document.defaultView;
    const SF=services,card=document.getElementById('hover-card');
    const part=name=>document.getElementById('hover-card-'+name);
    const head=part('head'),title=part('title'),kind=part('kind'),meta=part('meta');
    const body=part('body'),actions=part('actions'),pin=part('pin'),close=part('close'),duplicate=part('copy');
    const icon=name=>SF.glyph.icon(name);
    const delayKey='sf-desk-hover-delay',openKey='sf-desk-hover-open-delay';
    function read(key,fallback){
      try{
        const n=Number.parseInt(localStorage.getItem(key),10);
        if(Number.isFinite(n) && n>=0 && n<=5000)return n;
      }catch{}
      return fallback;
    }
    function save(key,value,fallback){
      const n=Number.parseInt(value,10);
      const ms=Number.isFinite(n)&&n>=0?Math.min(5000,n):fallback;
      try{localStorage.setItem(key,String(ms));}catch{}
      return ms;
    }
    let delay=read(delayKey,300),dwell=read(openKey,160);
    let active=null,pending=null,openTimer=0,closeTimer=0,retireTimer=0,frame=0;
    let pinned=false,drag=null,inside=false,origin=null,returning=false;
    const over=()=>!!active && (inside||card.contains(document.activeElement));
    const owns=owner=>!!active && active.owner===owner;
    const same=(a,b)=>!!a && a.key===b.key && a.owner===b.owner;
    const busy=()=>document.hidden || SF.actionMenu?.isOpen() || document.body.matches('.sash-dragging,.dock-dragging,.window-resizing');
    const glyphs={term:'terms',link:'link',note:'annot',cite:'refs',editor:'pin',graph:'kb',hdl:'hdl'};
    function label(button,text){button.title=text;button.setAttribute('aria-label',text);}
    duplicate.append(icon('copy'));pin.append(icon('pin'));close.append(icon('close'));
    if(card.parentNode!==document.body)document.body.append(card);
    function viewport(){
      const v=SF.layoutViewport?.()||{};
      return {width:v.width||window.innerWidth,height:v.height||window.innerHeight,
        sx:v.rectScaleX||1,sy:v.rectScaleY||1};
    }
    function anchorRect(item,v){
      const el=item.anchor;
      let rect=typeof el==='function'?el():el;
      const point=item.point && {x:item.point.x*v.width/(window.innerWidth||v.width),y:item.point.y*v.height/(window.innerHeight||v.height)};
      if(el?.getBoundingClientRect){
        if(!el.isConnected)return null;
        if(point){
          const boxes=el.getClientRects();
          rect=Array.from(boxes).find(r=>r.top/v.sy-1<=point.y && point.y<=r.bottom/v.sy+1 &&
            r.left/v.sx-1<=point.x && point.x<=r.right/v.sx+1);
        }
        if(!point||!rect)rect=el.getBoundingClientRect();
      }
      if(!rect)return null;
      const left=rect.left/v.sx,top=rect.top/v.sy;
      const right=(rect.right??rect.left+(rect.width||0))/v.sx;
      const bottom=(rect.bottom??rect.top+(rect.height||0))/v.sy;
      if(![left,top,right,bottom].every(Number.isFinite)||right<0||bottom<0||left>v.width||top>v.height)return null;
      if(point && (right-left>v.width*.45 || bottom-top>v.height*.3)){
        return {left:point.x-5,right:point.x+5,top:point.y-9,bottom:point.y+9};
      }
      return {left:Math.max(left,0),right:Math.min(right,v.width),top:Math.max(top,0),bottom:Math.min(bottom,v.height)};
    }
    function move(x,y,v,size){
      const left=Math.round(clamp(x,margin,v.width-size.width-margin));
      const top=Math.round(clamp(y,margin,v.height-size.height-margin));
      card.style.left=left+'px';card.style.top=top+'px';
      active.box={left,top,right:left+size.width,bottom:top+size.height};
    }
    function layout(){
      if(!active || drag)return;
      const v=viewport();
      const a=pinned?null:anchorRect(active,v);
      if(!a && active.anchor && !pinned){hide();return;}
      card.style.maxWidth=Math.max(1,v.width-2*margin)+'px';
      card.style.maxHeight=Math.max(1,Math.min(510,Math.max(230,v.height*.62),v.height-2*margin))+'px';
      const rect=card.getBoundingClientRect();
      const size={width:rect.width/v.sx,height:rect.height/v.sy};
      if(!a){
        const box=pinned&&active.box;
        card.dataset.side='free';
        move(box?box.left:(v.width-size.width)/2,box?box.top:v.height-size.height-16,v,size);
      }else{
        let pos=place(v,a,size,active.preferred);
        if(pos.height<Math.min(size.height,125) && active.point){
          const x=active.point.x*v.width/window.innerWidth,y=active.point.y*v.height/window.innerHeight;
          pos=place(v,{left:x-5,right:x+5,top:y-6,bottom:y+6},size);
        }
        if(pos.height<size.height){
          size.height=Math.min(size.height,Math.max(110,pos.height));
          card.style.maxHeight=size.height+'px';
        }
        card.dataset.side=pos.side;
        card.style.setProperty('--notch',Math.round(pos.notch)+'px');
        move(pos.left,pos.top,v,size);
      }
    }
    function requestLayout(){
      if(frame || !active)return;
      frame=requestAnimationFrame(()=>{frame=0;layout();});
    }
    function trim(){
      if(active)return;
      if(card.hasAttribute('popover') && card.matches(':popover-open'))card.hidePopover();
      card.hidden=true;body.replaceChildren();actions.replaceChildren();
      title.textContent=meta.textContent='';
    }
    function cancelPending(){
      clearTimeout(openTimer);pending=null;
    }
    function hide(owner,restore=false,keepPending=false){
      if(!keepPending && (!owner||pending?.owner===owner))cancelPending();
      if(!active || (owner&&!owns(owner)))return;
      finishDrag(true);
      const previous=active,back=origin,focused=card.contains(document.activeElement);
      active=null;pinned=false;origin=null;inside=false;drag=null;
      if(frame)cancelAnimationFrame(frame);
      frame=0;
      clearTimeout(closeTimer);
      card.classList.remove('is-open','is-dragging','is-pinned');
      if(restore && focused && back?.isConnected){
        returning=true;
        try{back.focus?.({preventScroll:true});}finally{returning=false;}
      }
      if(card.contains(document.activeElement))document.activeElement.blur();
      card.inert=true;card.setAttribute('aria-hidden','true');
      previous.onClose?.();
      clearTimeout(retireTimer);
      if(SF.motion?.enabled?.()===false)trim();
      else retireTimer=setTimeout(trim,115);
    }
    function hideSoon(ms=delay,owner,key){
      if(pending && (!owner||pending.owner===owner) && (!key||pending.key===key))cancelPending();
      if(!active || (owner&&!owns(owner)) || (key&&active.key!==key) || pinned || over())return;
      clearTimeout(closeTimer);
      const previous=active;
      if(!ms){hide(previous.owner,false,true);return;}
      closeTimer=setTimeout(()=>{
        if(active===previous&&!over()&&!pinned)hide(previous.owner,false,true);
      },ms);
    }
    function eligible(item){
      if(busy() || (context&&item.context!==context()))return false;
      if(item.source && !item.source.isConnected)return false;
      if(item.panel && SF.dock?.isPanelVisible && !SF.dock.isPanelVisible(item.panel))return false;
      return !item.valid || item.valid();
    }
    function perform(action){
      if(!active)return;
      if(!eligible(active)){hide();SF.toast?.('目标已变更，请重新查看');return;}
      if(!action.keep)hide(null,true);
      try{Promise.resolve(action.onClick()).catch(()=>SF.toast?.('操作失败，请检查目标是否仍然可用'));}
      catch{SF.toast?.('操作失败，请检查目标是否仍然可用');}
    }
    function button(action){
      const el=document.createElement('button');
      el.type='button';
      if(action.id)el.dataset.action=action.id;
      if(action.primary)el.classList.add('primary');
      if(action.title)el.title=action.title;
      if(action.icon)el.append(icon(action.icon));
      el.append(document.createTextNode(action.label));
      el.onclick=()=>perform(action);
      return el;
    }
    function fill(value){
      body.replaceChildren();
      if(typeof value==='function'){
        const box=document.createElement('div');
        value(box);body.append(box);
      }else if(value?.nodeType)body.append(value);
      else if(value!=null)body.textContent=String(value);
      card.querySelector('.hover-card-scroll').scrollTop=0;
      body.hidden=!body.hasChildNodes();
    }
    function identify(owner,anchor,options={}){
      const source=options.source||(anchor?.nodeType===1?anchor:null);
      return {owner,anchor,source,key:options.key||source||anchor,point:options.point,
        panel:source?.closest?.('.dock-pane')?.dataset.panelId,
        context:context?.(),valid:options.valid,preferred:options.preferred};
    }
    function present(item,payload){
      if(!payload || pinned || !eligible(item))return false;
      const old=active;
      clearTimeout(closeTimer);clearTimeout(retireTimer);
      if(old)old.onClose?.();
      active=Object.assign(item,{onClose:payload.onClose,copyText:payload.copyText,copyLabel:payload.copyLabel});
      origin=payload.returnTo||document.activeElement;
      inside=false;
      pin.setAttribute('aria-pressed','false');
      clearTimeout(duplicate._reset);duplicate.replaceChildren(icon('copy'));
      label(pin,'固定信息窗');label(duplicate,payload.copyLabel||'复制内容');
      card.dataset.owner=item.owner||'info';
      card.dataset.type=payload.type||item.owner||'info';
      card.dataset.size=payload.size||'normal';
      part('icon').replaceChildren(icon(payload.icon||glyphs[item.owner]||'editor'));
      kind.textContent=payload.kind||'信息';
      meta.textContent=payload.meta||'';meta.hidden=!payload.meta;
      title.textContent=payload.title||'';title.hidden=!payload.title;
      fill(payload.body);
      duplicate.hidden=!(payload.copyText||title.textContent||body.textContent);
      actions.replaceChildren(...(payload.actions||[]).filter(Boolean).map(button));
      actions.hidden=!actions.childElementCount;
      card.hidden=false;card.inert=false;card.setAttribute('aria-hidden','false');
      if(card.showPopover && !card.matches(':popover-open')){
        card.setAttribute('popover','manual');
        try{card.showPopover();}catch{card.removeAttribute('popover');}
      }
      layout();
      if(active!==item)return false;
      card.classList.add('is-open');
      if(old && SF.motion?.enabled?.())card.querySelector('.hover-card-scroll').animate?.(
        [{opacity:.55,transform:'translateY(2px)'},{opacity:1,transform:'none'}],
        {duration:110,easing:'ease-out'});
      return true;
    }
    function show(payload){
      if(!payload||returning||pinned||over())return false;
      cancelPending();
      return present(identify(payload.owner||'',payload.anchor,payload),payload);
    }
    // Defer expensive graph lookups and reference reads until the pointer
    // has settled. A resolved promise must still own this exact request.
    function preview(owner,anchor,build,options={}){
      if(returning || pinned || over() || busy())return;
      const item=identify(owner,anchor,options);
      if(same(active,item)){
        cancelPending();clearTimeout(closeTimer);return;
      }
      if(same(pending,item))return;
      cancelPending();pending=item;
      const launch=async()=>{
        if(pending!==item)return;
        if(!eligible(item)){cancelPending();return;}
        try{
          const payload=await build();
          if(pending!==item)return;
          pending=null;
          if(present(item,payload)&&options.focus)pin.focus({preventScroll:true});
        }catch(error){
          if(pending===item)pending=null;
          if(error?.name!=='AbortError')console.warn('Hover preview unavailable',error);
        }
      };
      const wait=options.delay??(active?Math.min(85,dwell):dwell);
      if(wait)openTimer=setTimeout(launch,wait);else launch();
    }
    function setPinned(value){
      if(!active || pinned===value)return;
      pinned=value;
      cancelPending();clearTimeout(closeTimer);
      card.classList.toggle('is-pinned',value);
      pin.setAttribute('aria-pressed',String(value));
      label(pin,value?'取消固定':'固定信息窗');
      if(value)card.dataset.side='free';
      else{
        if(!eligible(active)){hide();return;}
        requestLayout();
        if(!over())hideSoon();
      }
    }
    function enter(){
      inside=true;cancelPending();clearTimeout(closeTimer);
    }
    card.addEventListener('mouseenter',enter);
    card.addEventListener('mouseleave',()=>{inside=false;hideSoon();});
    card.addEventListener('focusin',()=>{cancelPending();clearTimeout(closeTimer);});
    card.addEventListener('focusout',()=>{
      const item=active;
      queueMicrotask(()=>{if(item && item===active)hideSoon(undefined,item.owner,item.key);});
    });
    card.addEventListener('mousedown',e=>{
      if(e.target.closest('button'))e.preventDefault();
      e.stopPropagation();
    });
    card.addEventListener('pointerdown',e=>e.stopPropagation());
    card.addEventListener('click',e=>e.stopPropagation());
    card.addEventListener('load',requestLayout,true);
    pin.onclick=()=>setPinned(!pinned);
    close.onclick=()=>hide(null,true);
    duplicate.onclick=()=>{
      if(!active)return;
      const item=active;
      const selected=window.getSelection();
      const selection=selected&&!selected.isCollapsed && card.contains(selected.anchorNode) && card.contains(selected.focusNode)?selected.toString():'';
      const value=selection||item.copyText||[title.textContent,body.innerText||body.textContent].filter(Boolean).join('\n');
      copy(value,'已复制',()=>{
        if(active!==item)return false;
        duplicate.replaceChildren(icon('check'));
        label(duplicate,'已复制');
        clearTimeout(duplicate._reset);
        duplicate._reset=setTimeout(()=>{duplicate.replaceChildren(icon('copy'));label(duplicate,item.copyLabel||'复制内容');},1250);
        return false;
      });
    };
    function finishDrag(closing=false){
      if(!drag)return;
      const d=drag;drag=null;
      if(d.raf)cancelAnimationFrame(d.raf);
      card.classList.remove('is-dragging');
      card.style.transform='';
      if(head.hasPointerCapture?.(d.id))head.releasePointerCapture(d.id);
      if(active && !closing && d.moved)move(d.nextX,d.nextY,viewport(),d.size);
      if(!closing && !pinned)hideSoon();
    }
    head.addEventListener('pointerdown',e=>{
      if(!active || e.button!==0 || e.target.closest('button') || drag)return;
      const v=viewport(),box=active.box;
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:box.left,top:box.top,v,
        size:{width:box.right-box.left,height:box.bottom-box.top}};
      head.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });
    head.addEventListener('pointermove',e=>{
      if(!active || drag?.id!==e.pointerId)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!drag.moved && Math.abs(dx)+Math.abs(dy)<4)return;
      drag.moved=true;setPinned(true);
      card.classList.add('is-dragging');
      const {v,size}=drag;
      drag.nextX=clamp(drag.left+dx*v.width/window.innerWidth,margin,v.width-size.width-margin);
      drag.nextY=clamp(drag.top+dy*v.height/window.innerHeight,margin,v.height-size.height-margin);
      // Only transform the composited surface during the gesture. Commit
      // left and top once after release, including the final buffered move.
      if(!drag.raf)drag.raf=requestAnimationFrame(()=>{
        drag.raf=0;
        card.style.transform='translate3d('+(drag.nextX-drag.left)+'px,'+(drag.nextY-drag.top)+'px,0)';
      });
    });
    for(const type of ['pointerup','pointercancel','lostpointercapture']){
      head.addEventListener(type,e=>{if(drag?.id===e.pointerId)finishDrag();});
    }
    document.addEventListener('keydown',e=>{
      if((!active && !pending) || e.defaultPrevented || e.isComposing || SF.actionMenu?.isOpen())return;
      if(SF.input && !SF.input.allowGlobal(e))return;
      if(e.key==='Escape'){
        const consume=active && (card.contains(document.activeElement)||pinned||inside);
        hide(null,true);
        if(consume){e.preventDefault();e.stopPropagation();}
      }else if(active && e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase()==='i'){
        e.preventDefault();e.stopPropagation();
        if(!card.contains(document.activeElement))origin=document.activeElement;
        pin.focus({preventScroll:true});
      }else if(active && card.contains(e.target) && pinned && ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key) && e.altKey){
        e.preventDefault();e.stopPropagation();
        const b=active.box,d=e.shiftKey?36:10;
        move(b.left+(e.key==='ArrowRight'?d:e.key==='ArrowLeft'?-d:0),
             b.top+(e.key==='ArrowDown'?d:e.key==='ArrowUp'?-d:0),viewport(),{width:b.right-b.left,height:b.bottom-b.top});
      }
    },true);
    function outside(event){
      if((!active&&!pending) || card.contains(event.target))return;
      if(pinned)return;
      if(event.type==='scroll'){
        const source=pending?.source||active?.source;
        if(source && event.target!==document && !event.target.contains?.(source))return;
      }
      hide();
    }
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('contextmenu',outside,true);
    document.addEventListener('scroll',outside,true);
    document.addEventListener('wheel',outside,{capture:true,passive:true});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();});
    document.addEventListener('sf:sash-drag-start',()=>{if(!pinned)hide();});
    function validateSource(){
      if(active && !eligible(active))hide();
      if(pending && !eligible(pending))cancelPending();
    }
    document.addEventListener('sf:dock-panel-shown',validateSource);
    document.addEventListener('sf:panels-changed',validateSource);
    document.documentElement.addEventListener('mouseleave',()=>{if(!pinned&&!drag)hideSoon();});
    window.addEventListener('blur',()=>{finishDrag();if(!pinned)hide();});
    window.addEventListener('resize',()=>{if(pinned)requestLayout();else hide();});
    if(window.ResizeObserver)new window.ResizeObserver(()=>{
      if(!active || !active.box)return;
      const b=active.box;
      if(Math.abs(card.offsetWidth-(b.right-b.left))>1 || Math.abs(card.offsetHeight-(b.bottom-b.top))>1)requestLayout();
    }).observe(card);
    function render(kind,value,owner,anchor){return show({kind,body:value,owner,anchor});}
    return {
      show,preview,hide,clear:hide,hideSoon,render,nodes:render,ownedBy:owns,hovered:over,
      pinned:()=>pinned,button,perform,layout:requestLayout,
      text:(kind,text,meta,owner,anchor)=>show({kind,body:String(text??''),meta,owner,anchor}),
      html:(kind,html,owner,anchor)=>render(kind,window.DOMPurify?.sanitize(html,{
        RETURN_DOM_FRAGMENT:true,ALLOWED_TAGS:['b','i','em','br','code','pre','p','div','span','strong'],ALLOWED_ATTR:['class']
      })??String(html),owner,anchor),
      delay:()=>delay,setDelay:ms=>{delay=save(delayKey,ms,300);},
      dwell:()=>dwell,setDwell:ms=>{dwell=save(openKey,ms,160);}
    };
  }
  return {create,place};
});
