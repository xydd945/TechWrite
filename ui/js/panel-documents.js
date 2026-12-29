/* Cross-window lookups for workbench controllers. Keep the browser's native
   Document/prototypes intact. Only controllers opting into uiDocument see
   other roots. Never relay keyboard/input events to an iframe or plug-in. */
(function(SF){
  'use strict';
  const roots=new Map(),listeners=new Set(),windowListeners=new Set(),cache=new Map();
  let recent=document;
  const delegated=new Set(['keydown','keyup','contextmenu','pointerdown','pointerup','mousedown','mouseup',
    'mousemove','mouseover','mouseout','pointermove','pointercancel','dragend',
    'selectionchange','cut','paste','copy','click','dblclick','wheel','scroll','focusin','focusout','dragover','drop']);
  function here(){
    if(!roots.size)return document;
    if(document.hasFocus())return document;
    if(recent!==document&&recent.hasFocus())return recent;
    for(const d of roots.values())if(d.hasFocus())return d;
    return recent;
  }
  function id(key){
    const primary=document.getElementById(key);
    if(primary||!roots.size)return primary;
    for(const d of roots.values()){
      const node=d.getElementById(key);if(node)return node;
    }
    return null;
  }
  function one(selector){
    const native=document.querySelector(selector);
    if(native||!roots.size)return native;
    for(const d of roots.values()){
      const node=d.querySelector(selector);if(node)return node;
    }
    return null;
  }
  function all(selector){
    const native=document.querySelectorAll(selector);
    if(!roots.size)return native;
    const list=[...native];
    for(const d of roots.values())list.push(...d.querySelectorAll(selector));
    return list;
  }
  function register(...args){
    const [type,cb,opts]=args;
    document.addEventListener(...args);
    if(!delegated.has(type)||!cb||opts?.once||opts?.signal?.aborted)return;
    const capture=opts===true||!!opts?.capture;
    for(const l of listeners)if(l.cb===cb&&l.type===type&&capture===l.capture)return;
    const item={type,cb,capture,args};
    listeners.add(item);
    opts?.signal?.addEventListener('abort',()=>listeners.delete(item),{once:true});
    for(const d of roots.values())d.addEventListener(...args);
  }
  function remove(type,cb,opts){
    const capture=opts===true||!!opts?.capture;
    document.removeEventListener(type,cb,opts);
    for(const d of roots.values())d.removeEventListener(type,cb,opts);
    for(const l of listeners)if(l.cb===cb&&l.type===type&&capture===l.capture)listeners.delete(l);
  }
  function add(id,doc,signal){
    roots.set(id,doc);
    for(const l of windowListeners)doc.defaultView.addEventListener(...l);
    const mark=()=>{recent=doc;};
    for(const key of ['pointerdown','focusin','contextmenu','keydown','click'])doc.addEventListener(key,mark,{capture:true,signal});
    for(const l of listeners)doc.addEventListener(...l.args);
    signal.addEventListener('abort',()=>{
      if(recent===doc)recent=document;
      roots.delete(id);
      for(const l of windowListeners)doc.defaultView?.removeEventListener(...l);
      for(const l of listeners)doc.removeEventListener(...l.args);
    },{once:true});
  }
  function bind(fn,target){
    if(!cache.has(fn))cache.set(fn,fn.bind(target));
    return cache.get(fn);
  }
  const methods={getElementById:id,querySelector:one,querySelectorAll:all,
    addEventListener:register,removeEventListener:remove,
    getSelection:()=>here().getSelection(),elementFromPoint:(x,y)=>here().elementFromPoint(x,y)};
  const uiDocument=new Proxy(document,{set(target,key,value){return Reflect.set(target,key,value,target);},get(target,key){
    if(Object.hasOwn(methods,key))return methods[key];
    if(key==='activeElement')return here().activeElement;
    const value=Reflect.get(target,key,target);
    return typeof value==='function'?bind(value,target):value;
  }});
  document.addEventListener('focusin',()=>{recent=document;},true);
  document.addEventListener('pointerdown',()=>{recent=document;},true);
  function onWindow(...args){
    windowListeners.add(args);
    for(const doc of roots.values())doc.defaultView.addEventListener(...args);
  }
  function listenWindow(...args){
    window.addEventListener(...args);
    onWindow(...args);
  }
  // xterm accepts a Document at open time. A mouse gesture may only listen
  // on the terminal's own document, not on every open workbench window.
  function terminalDocument(el){
    let owner=el.ownerDocument;
    const handlers=[];
    function sync(){
      if(owner===el.ownerDocument)return false;
      for(const args of handlers)owner.removeEventListener(...args);
      owner=el.ownerDocument;
      for(const args of handlers)owner.addEventListener(...args);
      return true;
    }
    function dispose(){
      for(const args of handlers)owner.removeEventListener(...args);
      handlers.length=0;
    }
    const capture=o=>o===true||!!o?.capture;
    function listen(kind,cb,opts){
      sync();
      if(handlers.some(([event,f,o])=>event===kind&&f===cb&&capture(o)===capture(opts)))return;
      handlers.push([kind,cb,opts]);
      owner.addEventListener(kind,cb,opts);
    }
    function remove(kind,cb,opts){
      const i=handlers.findIndex(([event,f,o])=>event===kind&&f===cb&&capture(o)===capture(opts));
      if(i!==-1)handlers.splice(i,1);
      owner.removeEventListener(kind,cb,opts);
    }
    // Keep the originating realm for the public documentOverride type check.
    const view=new Proxy(document,{get(_,key){
      if(key==='addEventListener')return listen;
      if(key==='removeEventListener')return remove;
      const value=owner[key];
      return typeof value==='function'?value.bind(owner):value;
    }});
    return {view,sync,dispose};
  }
  SF.surfaces={id,one,all,add,here,uiDocument,onWindow,listenWindow,terminalDocument,root:panel=>roots.get(panel)||document};
})(window.SF);
