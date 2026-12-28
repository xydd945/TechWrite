// A desk references buffers. Only serialize project-relative presentation
// metadata. Never serialize live DOM objects, native handles or text.
(function(SF){
  'use strict';
  const mode=()=>SF.dock.contentMode()?'content':'panels';
  const other=id=>id==='content'?'panels':'content';
  const names=['content','panels'];
  let views={},stored={},layouts={},focus={},revision=0,selected=false;
  const displays=new WeakMap();
  let pair=null,recordings={};
  function remember(layout){
    const id=mode();
    views[id]=SF.appActions?.captureDeskFiles?.();
    stored[id]=SF.appActions?.captureDeskFiles?.(true);
    layouts[id]=flat(layout);
    if(id==='content')pair=SF.deskPair?.snapshot();
    recordings[id]=SF.traceNative?.active()?.id;
    const node=document.activeElement;
    if(node?.closest('.dock-pane-body'))focus[id]=node;
    const trace=SF.hdl?.traceSource;
    if(trace){
      const info=trace.info(),key=SF.traceNative?.active()||info.signals;
      if(key){
        if(!displays.has(key))displays.set(key,{});
        displays.get(key)[id]=trace.captureDisplay();
      }
    }
  }
  function flat(layout){
    if(!layout?.grid?.grid?.root)return null;
    const {dual,contentReturn,...data}=layout;
    return {...data,...(contentReturn?{contentReturn:{stock:true}}:{})};
  }
  function pack(layout){
    const id=mode();
    const docs=SF.appActions?.captureDeskFiles?.(true);
    return {...flat(layout),dual:{version:1,alternate:layouts[other(id)]||null,documents:{...stored,[id]:docs}}};
  }
  function begin(layout){
    revision++;pair=null;recordings={};views={};stored={};layouts={};focus={};selected=!!layout;
    if(!layout)return;
    const id=layout.contentReturn?'content':'panels';
    layouts[id]=flat(layout);
    const dual=layout.dual;
    layouts[other(id)]=flat(dual?.version===1?dual.alternate:layout.contentReturn);
    if(dual?.version===1)for(const name of names){
      const doc=dual.documents?.[name];
      if(Array.isArray(doc?.items)&&doc.items.every(i=>typeof i?.file==='string'))stored[name]=doc;
    }
  }
  let moving=false;
  function change(layout,apply){
    if(moving)return false;
    moving=true;
    try{return switchDesk(layout,apply);}
    finally{moving=false;}
  }
  function switchDesk(layout,apply){
    const before=mode(),after=other(before);
    remember(layout);
    if(SF.screens?.beforeDesk?.()===false)return false;
    const token=++revision;
    const ok=apply(layouts[after]);
    if(ok&&mode()===after){
      selected=true;
      SF.appActions?.restoreDeskFiles?.(views[after]||stored[after]);
      const id=recordings[after],reader=SF.traceNative;
      if(id&&reader?.recordings().some(r=>r.id===id))reader.activate(id,true);
      const trace=SF.hdl?.traceSource;
      if(trace){
        const key=SF.traceNative?.active()||trace.info().signals;
        const display=displays.get(key)?.[after];
        if(display)trace.restoreDisplay(display);
      }
      document.dispatchEvent(new CustomEvent('sf:desk-changed',{detail:{before,after}}));
      requestAnimationFrame(()=>{
        if(token!==revision)return;
        if(after==='content')SF.deskPair?.resume(pair);
        const target=focus[after];
        if(target?.isConnected&&target.getClientRects().length&&!document.querySelector('dialog[open]'))target.focus({preventScroll:true});
      });
    }
    SF.screens?.afterDesk?.();
    return ok;
  }
  SF.deskState={switching:()=>moving,mode,pack,begin,change,flat,selected:()=>selected,documents:()=>stored};
})(window.SF);
