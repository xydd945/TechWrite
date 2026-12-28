/* A single remote browser, borrowed by the content desk terminal.
   Moving/collapsing it must never open a channel or terminate a session. */
(function(SF){
  'use strict';
  const d=SF.dock,{btn,el}=SF.workbench;
  const doc=SF.surfaces?.uiDocument||document;
  const get=id=>doc.getElementById(id);
  const key='desk.terminalRail.v1';
  const pref=SF.lab.read(key,{});
  let width=Math.min(620,Math.max(230,Number(pref?.width)||304));
  let expanded=pref?.expanded!==false,locked=false,attached=false,lastTerm='',visible=false;
  let rail,divider,toggle,lock,term,remote;
  function save(){SF.lab.save(key,{width,expanded});}
  function resize(n){
    width=Math.round(Math.min(620,Math.max(230,n)));
    term.style.setProperty('--rail-width',width+'px');
    divider.setAttribute('aria-valuenow',String(width));
  }
  function activeSession(){
    const entry=SF.terminal?.activeTerm();
    return entry?.kind==='remote'?entry.sessionId||'':'';
  }
  function follow(force=false){
    if(!attached||locked||!expanded)return;
    const next=activeSession();
    if(next===lastTerm&&!force)return;
    lastTerm=next;
    if(next&&next!==SF.remote.currentSessionId())SF.remote.selectSession(next);
  }
  function refreshLock(){
    lock.disabled=!SF.remote.currentSessionId();
    if(lock.disabled)locked=false;
    lock.setAttribute('aria-pressed',String(locked));
    lock.title=locked?'取消锁定，跟随活动终端':'锁定当前主机';
    lock.setAttribute('aria-label',lock.title);
  }
  function build(){
    term=get('terminal-panel');remote=get('remote-panel');
    rail=el('aside','terminal-rail');
    rail.id='terminal-rail';rail.setAttribute('aria-label','远程侧栏');
    toggle=btn('远程侧栏','deskRail',()=>set(!expanded),'terminal-rail-toggle');
    toggle.id='terminal-rail-toggle';
    toggle.setAttribute('aria-controls',rail.id);
    term.querySelector('.terminal-head').prepend(toggle);
    lock=btn('锁定当前主机','pin',()=>{
      locked=!locked;refreshLock();if(!locked)follow(true);
    },'rm-icon-btn terminal-rail-lock');
    remote.querySelector('.rm-fill').after(lock);
    divider=el('div','terminal-rail-divider');
    divider.tabIndex=0;
    for(const [k,v] of Object.entries({role:'separator','aria-label':'调整远程侧栏宽度','aria-orientation':'vertical','aria-valuemin':'230','aria-valuemax':'620'}))divider.setAttribute(k,v);
    divider.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      resize(e.key==='Home'?230:e.key==='End'?620:width+(e.key==='ArrowLeft'?-12:12));save();
    };
    divider.onpointerdown=e=>{
      if(e.button!==0)return;
      e.preventDefault();divider.setPointerCapture(e.pointerId);
      const start=e.clientX,size=rail.getBoundingClientRect().width;
      let frame=0,last=size;
      divider.onpointermove=ev=>{
        last=size+ev.clientX-start;
        if(!frame)frame=requestAnimationFrame(()=>{frame=0;resize(last);});
      };
      divider.onlostpointercapture=()=>{
        divider.onpointermove=null;cancelAnimationFrame(frame);resize(last);save();
      };
    };
    divider.ondblclick=()=>{resize(304);save();};
    term.prepend(rail,divider);
    resize(width);
    document.addEventListener('sf:terminal-active',()=>follow());
    document.addEventListener('sf:remote-session',refreshLock);
  }
  function set(value){
    expanded=value;save();sync();
  }
  function sync(){
    const enabled=d.contentMode()&&d.isPanelOpen('terminal')&&!SF.screens?.has('remote');
    if(!enabled&&!attached)return;
    if(!rail)build();
    if(enabled){
      if(remote.parentNode!==rail)rail.append(remote);
      remote.classList.remove('hidden');
    }else if(remote.parentNode===rail){
      get('dock-hold')?.append(remote);remote.classList.add('hidden');
    }
    attached=enabled;
    term.classList.toggle('has-terminal-rail',enabled&&expanded);
    toggle.hidden=!enabled;
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.title=expanded?'收起远程侧栏':'展开远程侧栏';
    toggle.setAttribute('aria-label',toggle.title);
    lock.hidden=!enabled;
    rail.hidden=divider.hidden=!enabled||!expanded;
    const shown=enabled&&expanded&&d.isPanelVisible('terminal');
    if(shown&&!visible){
      visible=true;
      SF.remote.onShow();refreshLock();follow(true);
    }else visible=!!shown;
    if(!enabled){locked=false;lastTerm='';}
  }
  function open(){
    if(SF.screens?.has('remote')){SF.screens.focus('remote');return true;}
    if(!d.revealPanel('terminal'))return false;
    set(true);return true;
  }
  SF.terminalRail={sync,open,shown:()=>attached&&expanded,toggle:()=>set(!expanded),hide:()=>{set(false);return true;}};
})(window.SF);
