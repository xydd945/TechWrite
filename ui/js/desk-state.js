// A desk references buffers. Only serialize project-relative presentation
// metadata. Never serialize live DOM objects, native handles or text.
(function(SF){
  'use strict';
  const mode=()=>SF.dock.verificationMode?.()?'hdl':SF.dock.contentMode()?'content':'panels';
  const other=id=>id==='content'?'panels':'content';
  const names=['content','panels','hdl'];
  let views={},stored={},layouts={},focus={},revision=0,selected=false;
  const displays=new WeakMap();
  let legacy=null,pair=null,recordings={},navigation={};
  const captureNav=()=>({hdl:SF.hdl?.currentTab?.(),files:SF.deskNav?.current?.()});
  function remember(layout){
    const id=mode();
    navigation[id]=captureNav();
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
    return {...flat(layout),dual:{version:1,navigation:{...navigation,[id]:captureNav()},alternate:layouts[other(id)]||null,extra:Object.fromEntries(names.filter(name=>name!==id&&name!==other(id)&&layouts[name]).map(name=>[name,layouts[name]])),documents:{...stored,[id]:docs}}};
  }
  function begin(layout){
    legacy=layout;
    revision++;pair=null;recordings={};navigation={};views={};stored={};layouts={};focus={};selected=!!layout;
    if(!layout)return;
    const id=layout.verification?'hdl':layout.contentReturn?'content':'panels';
    layouts[id]=flat(layout);
    const dual=layout.dual;
    layouts[other(id)]=flat(dual?.version===1?dual.alternate:layout.contentReturn);
    if(dual?.version===1)for(const name of names){
      if(name!==id&&name!==other(id))layouts[name]=flat(dual.extra?.[name]);
      if(dual.navigation?.[name])navigation[name]=dual.navigation[name];
      const doc=dual.documents?.[name];
      if(Array.isArray(doc?.items)&&doc.items.every(i=>typeof i?.file==='string'))stored[name]=doc;
    }
  }
  let moving=false;
  function change(layout,apply,after=other(mode())){
    if(!names.includes(after)||after===mode())return false;
    if(moving)return false;
    moving=true;
    try{return switchDesk(layout,apply,after);}
    finally{moving=false;}
  }
  function switchDesk(layout,apply,after){
    const before=mode();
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
      restoreNavigation(after);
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
  function restoreNavigation(id=mode()){
    if(SF.layoutStudio)return;
    const nav=navigation[id],files=nav?.files;
    if(id!=='panels'&&document.getElementById('files-panel')?.dataset.deskNav){
      SF.deskNav?.select(['files','hierarchy','find'].includes(files)?files:'files');
    }
    const tab=['project','design','graph','wave'].includes(nav?.hdl)?nav.hdl:id==='hdl'?'wave':'';
    if(tab&&SF.dock.isPanelOpen('hdl'))SF.hdl?.show(tab,{transient:true});
  }
  SF.deskState={legacy:()=>legacy,restoreNavigation,switching:()=>moving,mode,pack,begin,change,flat,selected:()=>selected,documents:()=>stored};
})(window.SF);
