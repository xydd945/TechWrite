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
    if(SF.layoutStudio||!attached||locked||!expanded)return;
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

  const prefs='studio.hosts.v1';
  let library=[],list,treeFrame=0;
  const treePrefs=SF.lab.read(prefs,{});
  const refreshTree=()=>{if(!treeFrame)treeFrame=requestAnimationFrame(()=>{treeFrame=0;renderTree()})};
  function section(title,id){
    const item=el('details','shell-group');
    item.open=treePrefs[id]!==false;
    item.append(el('summary','',title));
    item.ontoggle=()=>{treePrefs[id]=item.open;SF.lab.save(prefs,treePrefs)};
    return item;
  }
  function preferences(profile){
    const value=treePrefs['host-'+profile.id]||{};
    const group=SF.lab.field('分组',value.group||'');
    const fav=SF.lab.field('收藏主机',value.fav||false,null,{type:'checkbox'});
    const dialog=SF.lab.modal(profile.name||profile.host,{submit(){
      treePrefs['host-'+profile.id]={group:group.value.trim(),fav:fav.checked};SF.lab.save(prefs,treePrefs);refreshTree();
    }});
    dialog.body.append(SF.lab.label(group),SF.lab.label(fav));dialog.show(group);
  }
  function renderTree(){
    if(!list)return;
    const fragment=document.createDocumentFragment(),term=SF.terminal,entries=term?.sessions?.()||[];
    const tool=(name,icon,fn)=>btn(name,icon,SF.lab.handle(fn),'shell-tool');
    function shell(item){
      const main=btn(item.label,null,()=>term.select(item.uid),'shell-label');
      const follow=tool('跟随此终端报告的目录（OSC 7）','files',()=>{term.directoryFollow(item.uid,!item.follow);refreshTree()});
      follow.setAttribute('aria-pressed',String(!!item.follow));
      const line=SF.lab.row(main,follow,tool('与活动 Shell 分屏','split',()=>term.toggleSplit(item.uid)));
      line.dataset.shell=item.uid;line.classList.toggle('current',item.uid===term.activeTerm()?.uid);return line;
    }
    const local=section('本地 Shell','local');
    local.append(SF.lab.row(btn('新建本地终端',null,()=>term.openLocal(term.shellKind()),'shell-label')));
    for(const t of entries.filter(x=>x.kind==='local'))local.append(shell(t));
    fragment.append(local);
    for(const c of SF.remote.listSessions()){
      const host=section(c.label+'  ·  '+(c.connected?'已连接':'离线'),'connection-'+c.sessionId);
      host.append(SF.lab.row(btn('新建 Shell',null,()=>term.openRemote(c.sessionId),'shell-label'),
        tool('打开工程目录','files',()=>SF.remoteWorkspace.browse(c)),
        tool('主机、X11 和端口转发','settings',()=>SF.remote.selectSession(c.sessionId))));
      for(const item of entries.filter(t=>t.session===c.sessionId))host.append(shell(item));
      fragment.append(host);
    }
    const groups=new Map();
    for(const p of library){
      const item=treePrefs['host-'+p.id]||{};
      for(const name of [item.group||'已保存主机',...(item.fav?['★ 收藏']:[])]){
        if(!groups.has(name))groups.set(name,section(name,'group-'+name));
        groups.get(name).append(SF.lab.row(btn(p.name||p.host,null,()=>SF.remote.connectProfile(p),'shell-label'),
          tool('收藏与分组','settings',()=>preferences(p))));
      }
    }
    for(const group of [...groups.values()].sort((a,b)=>Number(b.textContent.startsWith('★'))-Number(a.textContent.startsWith('★'))))fragment.append(group);
    list.replaceChildren(fragment);
  }
  function hosts(){
    list=el('section','shell-tree');rail.append(list);
    function read(){if(SF.api.available)SF.api.sshProfileList().then(data=>{library=Array.isArray(data)?data:[];refreshTree()}).catch(()=>{})}
    read();refreshTree();
    document.addEventListener('sf:profiles-changed',read);
    for(const ev of ['sf:terminal-active','sf:remote-session','sf:shell-list'])document.addEventListener(ev,refreshTree);
    const files=get('remote-files'),stub=el('div','shell-workspace');
    const button=btn('在全局文件树中打开…',null,()=>SF.remoteWorkspace.browse(SF.remote.sessionInfo()),'wb-accent');
    stub.append(button);files.prepend(stub);
    get('remote-files-tab').textContent='工作区';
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
    hosts();term.prepend(rail,divider);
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
    lock.hidden=!!SF.layoutStudio||!enabled;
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
