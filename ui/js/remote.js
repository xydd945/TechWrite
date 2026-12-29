/* The library, browser and port rules share the selected connection,
   never each other's pending writes or directory responses. */
window.SF = window.SF || {};
window.SF.remote = (function () {
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const api=SF.api;
  const $=id=>document.getElementById(id);
  const str=value=>value==null?'':String(value);
  const esc=value=>SF.escapeHtml(str(value));
  const errMsg=err=>str(err?.message || err);
  const state={profiles:[],history:[],conn:null,ready:false};
  const HISTORY_KEY='digwriter.remote.sshHistory.v1', HISTORY_MAX=12;
  const sessions=new Map(), attempts=new Map(), icons=new Map();
  const statusLink={bound:false,unlisten:null};
  let files,choosing=false,source='saved',profileEpoch=0,promptSeq=0,foregroundSeq=0;
  const active=conn=>!!conn && !conn.closing && conn.status==='connected' && sessions.get(conn.sessionId)===conn;
  const endpoint=p=>(p.user?p.user+'@':'')+(p.host.includes(':')?'['+p.host+']':p.host)+':'+(p.port||22);
  const routeKey=p=>JSON.stringify([str(p.host).trim().toLowerCase(),Number(p.port)||22,
    str(p.user).trim(),p.auth||'password',p.auth==='key'?str(p.keyPath):'',p.id||'',!!p.sftpOnly,!!p.x11]);
  const liveFor=p=>Array.from(sessions.values()).find(c=>routeKey(c.profile)===routeKey(p));
  const isBrowser=()=>!!state.conn && !choosing && state.conn.tab==='files';
  const modeName=conn=>conn.mode==='agent'?'远程工作区':'SSH / SFTP';
  function icon(name) {
    if(!icons.has(name))icons.set(name,SF.glyph?.icon(name)?.outerHTML || '');
    return icons.get(name);
  }
  function button(label,glyph,css,act) {
    return '<button type="button" class="rm-icon-btn '+css+'" data-act="'+act+'" title="'+label+'" aria-label="'+label+'">'+icon(glyph)+'</button>';
  }

  function historyKeyOf(spec) {
    var host = str(spec && spec.host).trim().toLowerCase();
    var user = str(spec && spec.user);
    var port = Number(spec && spec.port) || 22;
    return user + '@' + host + ':' + port;
  }
  function loadHistory() {
    try {
      var raw = window.localStorage.getItem(HISTORY_KEY);
      var list = raw ? JSON.parse(raw) : [];
      state.history = Array.isArray(list) ? list.filter(function (item) {
        return item && typeof item === 'object' && item.host;
      }).slice(0, HISTORY_MAX).map(item=>({
        key:historyKeyOf(item),host:str(item.host),user:str(item.user),port:Number(item.port)||22,
        profileId:str(item.profileId),
        keyPath:str(item.keyPath),cwd:str(item.cwd),lastAt:Number(item.lastAt)||0
      })) : [];
    } catch (err) {
      state.history = [];
    }
  }
  function saveHistory() {
    try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history)); } catch (err) {}
  }
  function recordSshHistory(spec) {
    if (!spec || !spec.host) return;
    var item = {
      key: historyKeyOf(spec),
      profileId: str(spec.id||spec.profileId),
      host: str(spec.host).trim(),
      user: str(spec.user),
      port: Number(spec.port) || 22,
      keyPath: str(spec.keyPath),
      cwd: str(spec.cwd),
      lastAt: Date.now()
    };
    state.history = state.history.filter(function (old) { return old.key !== item.key; });
    state.history.unshift(item);
    state.history = state.history.slice(0, HISTORY_MAX);
    saveHistory();
    renderLibrary();
  }
  function sshHistory() {
    return state.history.map(function (item) {
      return { key: item.key, profileId:item.profileId, host: item.host, user: item.user, port: item.port, keyPath: item.keyPath || '', cwd: item.cwd || '', lastAt: item.lastAt };
    });
  }
  function forgetSshHistory(key) {
    state.history = state.history.filter(function (item) { return item.key !== key; });
    saveHistory();
    renderLibrary();
  }
  function init() {
    if(state.ready || !$('remote-panel'))return;
    state.ready=true;
    document.querySelectorAll('[data-rm-icon]').forEach(el=>{
      el.insertAdjacentHTML('afterbegin',icon(el.dataset.rmIcon));
    });
    files=SF.createRemoteFiles({current:()=>state.conn,active,icon,visible:isBrowser});
    loadHistory();
    bindLibrary();
    bindSessions();
    bindForwards();
    bindDialogs();
    bindStatusEvent();
    let layoutFrame=0;
    if(window.ResizeObserver) new ResizeObserver(entries=>{
      const width=entries[0]?.contentRect.width;
      if(!width)return;
      cancelAnimationFrame(layoutFrame);
      if(!!state.wide===(width>=740))return;
      layoutFrame=requestAnimationFrame(()=>{
        state.wide=width>=740;
        if(state.wide)choosing=false;
        render();
      });
    }).observe($('remote-panel'));
    render();
  }
  function onShow() {
    init();
    if(!statusLink.bound)bindStatusEvent();
    render();
    refreshIfStale(state.conn);
  }
  function refreshIfStale(conn) {
    if(!active(conn)||!conn.loaded||conn.loading||conn.dirError||Date.now()-conn.listedAt<30000)return;
    files.refresh(conn);
    if(conn.mode==='agent')loadForwards(conn);
  }
  async function refresh() {
    const conn=state.conn;
    if(!conn || choosing)return loadProfiles();
    if(!active(conn))return;
    if(conn.tab==='ports')return loadForwards(conn);
    if(conn.tab==='info')return loadProfiles();
    return files.refresh(conn);
  }
  async function loadProfiles() {
    const epoch=++profileEpoch;
    try {
      const list=await api.sshProfileList();
      document.dispatchEvent(new CustomEvent('sf:profiles-changed'));
      if(epoch!==profileEpoch)return;
      state.profiles=Array.isArray(list)?list.map(profileOf):[];
      if(!state.profiles.length && state.history.length)source='recent';
      renderLibrary();
    }catch(err){
      if(epoch===profileEpoch)showError('无法刷新主机列表 · '+errMsg(err));
    }
  }
  function showError(message) {
    const box=$('remote-error');
    box.querySelector('span').textContent=str(message);
    box.classList.toggle('hidden',!message);
  }
  function clearError(){showError('');}

  function bindLibrary() {
    $('remote-new').onclick=$('remote-create').onclick=()=>openProfileDialog(null);
    $('remote-refresh').onclick=refresh;
    $('remote-error').onclick=clearError;
    $('remote-search').oninput=renderLibrary;
    $('remote-search').onkeydown=event=>{
      if(event.isComposing)return;
      if(event.key==='Escape'){
        if(event.target.value){event.target.value='';renderLibrary();}
        else if(state.conn)choose(state.conn);
      } else if(event.key==='Enter' || event.key==='ArrowDown'){
        const match=$('remote-live').querySelector('.rm-host-main') ||
          $(source==='saved'?'remote-list':'remote-history').querySelector('.rm-host-main');
        if(event.key==='Enter')match?.click();else match?.focus();
      }else return;
      event.preventDefault();event.stopPropagation();
    };
    for(const key of ['saved','recent']) $('remote-'+key+'-tab').onclick=()=>{
      source=key;renderLibrary();
    };
    $('remote-list').onclick=onProfileClick;
    $('remote-history').onclick=onHistoryClick;
    $('remote-live').onclick=event=>{
      const row=event.target.closest('[data-session]');
      if(!row)return;
      const conn=sessions.get(row.dataset.session);
      if(!conn)return;
      if(event.target.closest('[data-act="close"]'))disconnect(conn);
      else choose(conn);
    };
    $('remote-library').addEventListener('keydown',event=>{
      if(event.isComposing || !event.target.matches('.rm-host-main'))return;
      const buttons=[...$('remote-library').querySelectorAll('.rm-host-main')].filter(b=>!b.closest('[hidden],.hidden'));
      const index=buttons.indexOf(event.target);
      if(index<0)return;
      const next={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:buttons.length-1}[event.key];
      if(next==null)return;
      event.preventDefault();event.stopPropagation();
      (next<0?$('remote-search'):buttons[Math.min(next,buttons.length-1)])?.focus();
    });
  }
  function hostRow(item,kind) {
    const saved=kind==='saved',recent=kind==='recent';
    const match=saved?liveFor(item):recent?null:item;
    const pending=saved&&attempts.has(routeKey(item));
    const status=pending?'连接中':match?active(match)?'在线':'已断开':'';
    const linked=recent && item.profileId && state.profiles.find(p=>p.id===item.profileId && historyKeyOf(p)===item.key);
    const title=item.name || linked?.name || (item.user?item.user+'@'+item.host:item.host);
    const address=endpoint(item);
    const when=recent&&item.lastAt?new Date(item.lastAt).toLocaleDateString():'';
    const sub=recent?address+(when?' · '+when:''):address;
    const meta=recent?item.cwd:saved?(item.auth==='key'?'私钥':'密码')+' · '+(item.sftpOnly?'SSH / SFTP':'远程工作区'):modeName(item);
    const key='data-endpoint="'+esc(address)+'" '+(saved?'data-id="'+esc(item.id)+'"':recent?'data-key="'+esc(item.key)+'"':'data-session="'+esc(item.sessionId)+'"');
    const role=saved?'remote-profile':'remote-history-row';
    if(kind==='live'){
      return '<div class="rm-peer" '+key+' data-online="'+active(item)+'" data-current="'+(state.conn===item)+'">'+
        '<button type="button" class="rm-host-main" title="'+esc(address+' · '+modeName(item))+'"><i></i><span>'+esc(title)+'</span></button>'+
        button(active(item)?'断开连接':'关闭会话','close','rm-danger','close')+'</div>';
    }
    const actions=saved?button('编辑连接','edit','remote-profile-edit','edit')+button('删除连接','trash','remote-profile-del rm-danger','del'):
      button('移除记录','close','remote-history-del','forget');
    return '<div class="rm-host '+role+'" '+key+'>'+
      '<button type="button" class="rm-host-main '+(recent?'remote-history-main':role+'-main')+'" title="'+esc(title+' · '+address+(meta?' · '+meta:''))+'"'+(pending?' disabled':'')+'>'+
      '<i class="rm-avatar">'+icon(saved?'server':recent?'clock':'remote')+'</i>'+
      '<span class="rm-host-text"><strong class="rp-name">'+esc(title)+'</strong><small>'+esc(sub)+'</small></span>'+
      (status?'<span class="rm-presence" data-live="'+!!active(match)+'">'+status+'</span>':'')+
      '</button><div class="rm-actions">'+actions+'</div></div>';
  }
  function renderLibrary() {
    if(!state.ready)return;
    const empty=!sessions.size&&!state.profiles.length&&!state.history.length;
    $('remote-panel').toggleAttribute('data-empty',empty);
    if(empty){source='saved';$('remote-search').value='';}
    const search=$('remote-search').value.trim().toLowerCase();
    const matches=p=>!search || [p.name,endpoint(p),p.cwd].some(v=>str(v).toLowerCase().includes(search));
    const peers=Array.from(sessions.values()).filter(matches);
    const list=state.profiles.filter(matches), recent=state.history.filter(matches);
    $('remote-live').hidden=!peers.length;
    $('remote-live').innerHTML=peers.length?'<div class="rm-section-title">活动会话 · '+peers.length+'</div><div class="rm-peer-strip">'+peers.map(p=>hostRow(p,'live')).join('')+'</div>':'';
    $('remote-list').innerHTML=list.map(p=>hostRow(p,'saved')).join('');
    $('remote-history').innerHTML=recent.map(p=>hostRow(p,'recent')).join('');
    $('remote-list').hidden=source!=='saved';
    $('remote-history').hidden=source!=='recent';
    $('remote-history').classList.toggle('hidden',!recent.length);
    for(const key of ['saved','recent']){
      const el=$('remote-'+key+'-tab');
      el.setAttribute('aria-pressed',String(key===source));
      el.querySelector('span').textContent=key==='saved'?list.length:recent.length;
    }
    const blank=$('remote-empty'), first=source==='saved';
    blank.hidden=!!(first?list:recent).length;
    blank.querySelector('strong').textContent=search?'没有匹配的主机':first?(empty?'连接第一台主机':'暂无保存的主机'):'暂无连接记录';
    blank.querySelector('p').textContent=search?'可按名称、地址、用户名或端口搜索。':
      first?'通过 SSH 打开终端、浏览文件或使用远程工作区。':'成功连接的主机会显示在这里。';
    $('remote-create').hidden=!!search||!first;
  }
  function onHistoryClick(event) {
    var row = event.target.closest('.remote-history-row');
    if (!row) return;
    var key = row.getAttribute('data-key');
    var item = state.history.find(function (h) { return h.key === key; });
    if (!item) return;
    if (event.target.closest('[data-act="forget"]')) {
      forgetSshHistory(key);
      return;
    }
    connectHistory(item);
  }
  function updateLinkedProfiles(previous,next) {
    if(!previous?.id)return;
    for(const peer of sessions.values()) {
      if(peer.profile.id!==previous.id)continue;
      if(next && routeKey(peer.profile)===routeKey(next)){
        peer.profile=next;peer.name=next.name;
      } else {
        // Don't silently rebind an existing shell to an edited destination.
        peer.auto=peer.saved=false;
        clearTimeout(peer.timer);peer.recovery='';
      }
    }
  }
  async function onProfileClick(event) {
    var row = event.target.closest('.remote-profile');
    if (!row) return;
    var profile = state.profiles.find(function (item) { return item.id === row.getAttribute('data-id'); });
    if (!profile) return;
    if (event.target.closest('[data-act="del"]')) {
      if (await review(profile,'删除连接配置？','将移除本机保存的连接配置和关联凭据。当前会话与远端文件会保留。','删除配置')) {
        api.sshProfileDelete(profile.id).then(function () {
          updateLinkedProfiles(profile,null);
          render();return loadProfiles();
        }).catch(function (err) {
          SF.toast('删除失败：' + errMsg(err));
        });
      }
      return;
    }
    if (event.target.closest('[data-act="edit"]')) {
      openProfileDialog(profile);
      return;
    }
    connectProfile(profile);
  }


  async function openDisplayTerm(id) {
    const conn=id?sessions.get(id):state.conn;
    if(!active(conn)||conn.openingDisplay)return;
    if(!conn.profile.x11){
      const allowed=await review(conn,'允许本次 X11 转发？',
        '此远端主机上的图形程序将能访问本机显示和输入。请仅允许你信任的主机。确认后会打开新终端，原终端保持不变。','打开 X11 终端',null,'display');
      if(!allowed||!active(conn))return;
    }
    if(state.conn!==conn)choose(conn);
    conn.openingDisplay=true;
    $('remote-x11-terminal').disabled=true;
    try{
      const opened=await SF.terminal?.openRemote?.(conn.sessionId,{x11:true});
      if(opened && state.conn===conn)SF.toast('请在带有 SSH · X11 标记的新终端中运行 vivado');
    }catch(err){reportDisplay(conn.sessionId,false,errMsg(err));}
    finally{
      conn.openingDisplay=false;
      if(state.conn===conn)$('remote-x11-terminal').disabled=false;
    }
  }
  function reportDisplay(sessionId,ok,detail) {
    const conn=sessions.get(sessionId);
    if(!active(conn))return;
    conn.directDisplay=ok?{state:'ok',detail:'服务器已接受此终端的转发请求'}:
      {state:'error',detail:detail||'X11 转发失败'};
    if(state.conn===conn)renderStatus();
  }

  function bindSessions() {
    $('remote-sessions').onchange=event=>choose(sessions.get(event.target.value));
    $('remote-browse').onclick=()=>{
      if(choosing){choose(state.conn);return;}
      files.noteScroll();
      choosing=true;foregroundSeq++;promptSeq++;render();
      $('remote-search').focus();
    };
    $('remote-reconnect').onclick=()=>{
      const conn=state.conn;
      if(conn&&!active(conn))connectProfile(conn.profile,conn);
    };
    $('remote-auto').onchange=event=>{
      const conn=state.conn;
      if(!conn)return;
      conn.auto=conn.saved&&event.target.checked;
      clearTimeout(conn.timer);conn.tries=0;conn.recovery='';
      if(!active(conn))scheduleRecovery(conn);
      render();
    };
    $('remote-forget').onclick=async()=>{
      const conn=state.conn;
      if(!conn?.saved || !await review(conn,'忘记本机凭据？','当前会话会保留。下次连接需要重新验证，自动重连将关闭。','忘记凭据'))return;
      if(sessions.get(conn.sessionId)!==conn)return;
      try{
        await api.sshForgetCredential(requestOf(conn.profile));
        for(const peer of sessions.values()){
          if(peer.profile.id!==conn.profile.id || endpoint(peer)!==endpoint(conn) ||
            peer.auth!==conn.auth || peer.keyPath!==conn.keyPath)continue;
          peer.saved=peer.auto=false;peer.recovery='';
          clearTimeout(peer.timer);
        }
        render();SF.toast('已删除 '+conn.name+' 的凭据');
      }catch(err){if(state.conn===conn)showError(errMsg(err));}
    };
    $('remote-terminal').onclick=async()=>{
      const conn=state.conn;
      if(!active(conn))return;
      if(!SF.terminal?.openRemote){SF.toast('终端模块未加载');return;}
      try{ await SF.terminal.openRemote(conn.sessionId); }
      catch(err){ SF.toast('远程终端未打开 · '+errMsg(err)); }
    };
    $('remote-x11-terminal').onclick=()=>openDisplayTerm();
    $('remote-plain-terminal').onclick=()=>{
      const conn=state.conn;
      if(active(conn))SF.terminal?.openRemote?.(conn.sessionId,{x11:false});
    };
    $('remote-disconnect').onclick=()=>disconnect();
    $('remote-stop').onclick=()=>{
      for(const ticket of attempts.values()){
        ticket.cancelled=true;
        if(ticket.target){ticket.target.auto=false;ticket.target.recovery='';clearTimeout(ticket.target.timer);}
      }
      attempts.clear();promptSeq++;updateProgress();render();
      SF.toast('已取消连接');
    };
    const tabs=[...$('remote-session').querySelectorAll('[data-rm-tab]')];
    for(const tab of tabs) {
      tab.onclick=()=>{
        if(!state.conn)return;
        files.noteScroll();
        state.conn.tab=tab.dataset.rmTab;
        renderTabs(state.conn);
        if(state.conn.tab==='ports' && !state.conn.rulesLoaded)loadForwards(state.conn);
      };
      tab.onkeydown=event=>{
        const buttons=tabs.filter(el=>!el.hidden);
        const index=buttons.indexOf(tab),last=buttons.length-1;
        const next={ArrowLeft:index?index-1:last,ArrowRight:index===last?0:index+1,Home:0,End:last}[event.key];
        if(next==null)return;
        event.preventDefault();event.stopPropagation();
        buttons[next].focus();buttons[next].click();
      };
    }
  }

  function choose(conn) {
    if(conn && sessions.get(conn.sessionId)!==conn)return;
    promptSeq++;foregroundSeq++;
    files.noteScroll();
    choosing=false;state.conn=conn||null;
    clearError();
    render();
    refreshIfStale(conn);
  }
  function updateProgress() {
    const latest=Array.from(attempts.values()).at(-1);
    const bar=$('remote-connecting');
    bar.hidden=!latest;
    bar.querySelector('span').textContent=latest?latest.label+(attempts.size>1?' · 共 '+attempts.size+' 个连接':''):'';
    $('remote-stop').textContent=attempts.size>1?'全部取消':'取消';
    const conn=state.conn;
    if(conn&&!active(conn)){
      $('remote-reconnect').disabled=attempts.has(routeKey(conn.profile));
      renderStatus();
    }
    if(!state.conn || choosing || state.wide)renderLibrary();
  }
  function renderTabs(conn) {
    const ports=active(conn) && conn.mode==='agent';
    if(!ports && conn.tab==='ports')conn.tab='files';
    $('remote-ports-tab').hidden=!ports;
    $('remote-forward').classList.toggle('hidden',!ports);
    for(const button of $('remote-session').querySelectorAll('[data-rm-tab]')){
      const chosen=button.dataset.rmTab===conn.tab;
      button.setAttribute('aria-selected',String(chosen));
      button.tabIndex=chosen?0:-1;
      $(button.getAttribute('aria-controls')).hidden=!chosen;
    }
    if(!isBrowser())files.leave();
    toolbar();
  }
  function toolbar() {
    const conn=state.conn,inSession=!!conn&&!choosing;
    const label=!inSession?'刷新主机列表':conn.tab==='ports'?'刷新转发规则':'刷新目录';
    const refresh=$('remote-refresh');
    refresh.title=label;
    refresh.setAttribute('aria-label',label);
    refresh.hidden=inSession&&(!active(conn)||conn.tab==='info');
    $('remote-title').hidden=!!conn&&!state.wide;
    $('remote-panel').toggleAttribute('data-dual',!!conn&&!!state.wide);
    const back=$('remote-browse');
    back.hidden=!conn||!!state.wide;
    back.setAttribute('aria-expanded',String(choosing));
    back.title=choosing?'返回会话':'主机列表';
    back.setAttribute('aria-label',back.title);
    back.querySelector('span').textContent=back.title;
    $('remote-panel').dataset.view=inSession?'session':'hosts';
  }
  function render() {
    if(!state.ready)return;
    const conn=state.conn;
    toolbar();
    document.dispatchEvent(new CustomEvent('sf:remote-session'));
    const inSession=conn&&!choosing;
    $('remote-library').hidden=!!inSession&&!state.wide;
    $('remote-session').classList.toggle('hidden',!inSession);
    if(!inSession||state.wide)renderLibrary();
    if(!conn){
      $('remote-sessions').replaceChildren();
      $('remote-sessions')._options=null;
      $('remote-session-label').textContent='';
      $('remote-status').replaceChildren();
      $('rf-list').replaceChildren();
      files.leave();
      $('remote-facts').replaceChildren();
      files.render(null);
      return;
    }
    const select=$('remote-sessions');
    const choices=Array.from(sessions.values(),peer=>
      '<option value="'+esc(peer.sessionId)+'">'+esc(peer.name)+(active(peer)?'':' · 已断开')+'</option>').join('');
    if(select._options!==choices){select.innerHTML=choices;select._options=choices;}
    select.value=conn.sessionId;
    select.title='切换会话 · '+conn.name;
    $('remote-switch').hidden=false;
    const live=active(conn), agent=conn.mode==='agent';
    $('remote-session').dataset.status=live?'connected':'offline';
    $('remote-sessions').setAttribute('aria-label','切换会话，当前为 '+conn.name);
    $('remote-reconnect').hidden=live;
    $('remote-reconnect').disabled=attempts.has(routeKey(conn.profile));
    $('remote-terminal').classList.toggle('hidden',!live);
    $('remote-x11-terminal').hidden=!live;
    $('remote-x11-terminal').disabled=!!conn.openingDisplay;
    $('remote-plain-terminal').disabled=!live;
    const close=$('remote-disconnect');
    close.title=live?'断开连接':'关闭会话';
    close.setAttribute('aria-label',close.title);
    const label=$('remote-session-label');
    label.textContent=endpoint(conn)+(agent?' · server v'+(conn.serverVersion||'?'):' · SFTP');
    label.title=label.textContent;
    $('remote-auto').checked=!!conn.auto;
    $('remote-auto').disabled=!conn.saved;
    $('remote-auto-note').textContent=conn.saved?'最多尝试三次。恢复后不会重放旧命令。':'需先在此主机完成身份验证并记住凭据。';
    $('remote-forget').hidden=!conn.saved;
    renderStatus();
    renderTabs(conn);
    files.render(conn);
    renderForwards(conn);
  }

  function renderStatus() {
    const conn=state.conn,box=$('remote-status');
    if(!conn)return;
    const x11=conn.directDisplay||conn.x11;
    const forwarded=conn.mode==='agent' && conn.x11?.state==='ok';
    $('remote-x11-note').textContent=forwarded?'此工作区已启用 X11。可在新终端直接启动图形程序。':
      '点击上方 X11 新建图形终端，再在新终端里运行 vivado。旧终端不会自动获得 DISPLAY。';
    let x11Text='未启用';
    if(x11){
      if (x11.state === 'ok') x11Text='X11 已转发';
      else if (x11.state === 'denied') x11Text='X11 被远端拒绝';
      else if (x11.state === 'off') x11Text='X11 未启用';
      else if (x11.state === 'error') x11Text='X11 异常';
    }
    const agent=conn.mode==='agent';
    if(!forwarded && !conn.directDisplay && conn.profile.x11)x11Text='新终端将请求转发';
    const platform=[conn.platform,conn.arch].filter(Boolean).join('/');
    const facts=[['连接方式',modeName(conn)],['地址',endpoint(conn)],['认证方式',conn.auth==='key'?'私钥':'密码'],
      ['主目录',conn.home],['平台',platform],['服务版本',conn.serverVersion],
      ['X11',x11Text.replace(/^X11 /,'')+(x11?.detail&&x11.state!=='off'?' · '+x11.detail:'')],['主机指纹',conn.fingerprint]];
    $('remote-facts').innerHTML=facts.filter(([,v])=>v).map(([k,v])=>'<dt>'+k+'</dt><dd dir="auto">'+esc(v)+'</dd>').join('');
    const note=details=>{
      const open=box.querySelector('details')?.open && box.dataset.owner===conn.sessionId;
      box.innerHTML=details;
      if(open && box.querySelector('details'))box.querySelector('details').open=true;
      box.dataset.owner=conn.sessionId;
    };
    if(!active(conn)){
      box.className='remote-status is-error';
      note('<b>已断开</b><span>'+esc(attempts.has(routeKey(conn.profile))?'正在重新连接…':conn.recovery||conn.disconnectReason||'编辑内容与终端输出已保留')+'</span>');
    }else if(conn.directDisplay?.state==='error'){
      box.className='remote-status is-error';
      note('<b>X11 未连接</b><span>'+esc(conn.directDisplay.detail)+'</span>');
    }else if(agent&&(x11?.state==='denied'||x11?.state==='error')){
      box.className='remote-status is-warn';
      note('<details><summary>'+esc(x11Text)+'，终端与文件仍可用</summary><p>'+esc(x11.detail||'请检查本机显示服务及远端转发设置。')+'</p></details>');
    }else if(conn.degradedReason){
      box.className='remote-status is-warn';
      note('<details><summary>已回退到 SFTP，文件与终端仍可用</summary><p>'+esc(conn.degradedReason)+'</p></details>');
    }else{
      box.className='remote-status is-ok';
      note(agent?'Remote-SSH · '+esc(platform)+' · '+esc(x11Text):'SSH · SFTP 文件访问 · 已验证主机身份');
    }
  }
  function handleRemoteStatus(event) {
    const payload=event?.payload??event;
    if ((payload?.state||payload?.status)!=='disconnected')return;
    const conn=sessions.get(str(payload.sessionId));
    if (!active(conn) || conn.closing)return;
    conn.status='disconnected';SF.traceRemote?.offline(conn.sessionId);
    conn.disconnectReason=str(payload.reason).slice(0,512);
    conn.loadEpoch++;
    conn.loading=false;
    conn.forwards=[];
    SF.terminal?.suspendSession?.(conn.sessionId);
    SF.appActions?.remoteOffline?.(conn.sessionId);
    conn.rulesEpoch++;
    render();
    SF.toast(conn.name+' 已断开，编辑内容与终端输出已保留');
    scheduleRecovery(conn);
  }

  function bindStatusEvent() {
    if (statusLink.bound) return;
    var tauri = window.__TAURI__;
    if (!tauri || !tauri.event || typeof tauri.event.listen !== 'function') return;
    statusLink.bound = true;
    try {
      var pending = tauri.event.listen('remote-status', function (event) { handleRemoteStatus(event); });
      if (pending && typeof pending.then === 'function') {
        pending.then(function (unlisten) {
          statusLink.unlisten = typeof unlisten === 'function' ? unlisten : null;
        }, function () { statusLink.bound = false; });
      } else if (pending && typeof pending.catch === 'function') {
        pending.catch(function () { statusLink.bound = false; });
      }
    } catch (err) {
      statusLink.bound = false;
    }
  }


  // Forward forms, errors and mutations are attached to their own session.
  const portFields=['rf-host','rf-port','rf-local'];
  function readPorts(){
    return portFields.map(id=>$(id).value);
  }
  function bindForwards() {
    $('rf-add').onclick=addForward;
    $('rf-list').onclick=event=>{
      const button=event.target.closest('[data-del]');
      if(button)removeForward(button.dataset.del);
    };
    for (const id of portFields) {
      $(id).oninput=()=>{ if(state.conn)state.conn.ports=readPorts(); };
      $(id).onkeydown=event=>{
        if(event.key==='Enter'&&!event.isComposing){event.preventDefault();addForward();}
      };
    }
  }
  function renderForwards(conn) {
    if(!conn || conn!==state.conn)return;
    const rules=conn.forwards,live=active(conn)&&conn.mode==='agent';
    $('remote-rules-count').textContent=rules.length||'';
    const err=$('rf-error');
    err.classList.toggle('hidden',!conn.ruleError);
    err.textContent=conn.ruleError||'';
    for(const [i,id] of portFields.entries()){
      const next=conn.ports[i];
      if($(id).value!==next)$(id).value=next;
    }
    $('rf-add').disabled=!live||!!conn.rulePending;
    $('rf-list').innerHTML=rules.length?rules.map(rule=>{
      const address='127.0.0.1:'+rule.localPort+' → '+rule.remoteHost+':'+rule.remotePort;
      return '<div class="rf-row" data-rule-id="'+esc(rule.ruleId)+'">'+icon('link')+
        '<span class="rf-path" title="'+esc(address)+'">'+esc(address)+'</span>'+
        '<button class="rf-del rm-icon-btn rm-danger" type="button" data-del="'+esc(rule.ruleId)+'" aria-label="移除转发 '+esc(address)+'" title="移除转发"'+(conn.rulePending?' disabled':'')+'>'+icon('trash')+'</button></div>';
    }).join(''):'<div class="rf-empty">暂无转发规则</div>';
  }
  async function loadForwards(conn=state.conn) {
    if(!active(conn)||conn.mode!=='agent')return;
    const epoch=++conn.rulesEpoch;
    try {
      const list=await api.remoteForwardList(conn.sessionId);
      if(!active(conn)||epoch!==conn.rulesEpoch)return;
      conn.forwards=Array.isArray(list)?list:[];
      conn.rulesLoaded=true;
      conn.ruleError='';
    } catch(err) {
      if(!active(conn)||epoch!==conn.rulesEpoch)return;
      conn.ruleError='读取端口转发失败 · '+errMsg(err);
    }
    renderForwards(conn);
  }
  async function changeRule(conn,run,label){
    if(!active(conn)||conn.mode!=='agent'||conn.rulePending)return;
    conn.rulePending=true;
    conn.ruleError='';
    conn.rulesEpoch++;
    renderForwards(conn);
    try {
      const status=await run();
      if(!active(conn))return;
      await loadForwards(conn);
      if(active(conn))SF.toast(conn.name+' · '+status);
    }catch(err){
      if(!active(conn))return;
      conn.ruleError=label+'失败 · '+errMsg(err);
      if(state.conn!==conn)SF.toast(conn.name+' · '+conn.ruleError);
    }finally{
      conn.rulePending=false;
      renderForwards(conn);
    }
  }
  function addForward() {
    const conn=state.conn;
    if(!active(conn)||conn.mode!=='agent'||conn.rulePending)return;
    const draft=conn.ports=readPorts();
    const [hostInput,remoteInput,localInput]=draft;
    const host=hostInput.trim()||'127.0.0.1';
    const remotePort=Number(remoteInput),localPort=Number(localInput);
    const reject=(id,msg)=>{conn.ruleError=msg;renderForwards(conn);$(id).focus();};
    if(!Number.isInteger(remotePort)||remotePort<1||remotePort>65535)
      return reject('rf-port','远端端口应为 1 至 65535 的整数');
    if($('rf-local').validity.badInput||!Number.isInteger(localPort)||localPort<0||localPort>65535)
      return reject('rf-local','本地端口应为 0 至 65535 的整数，0 表示自动分配');
    if(/\s/.test(host))return reject('rf-host','远端主机不能含空格');
    return changeRule(conn,async()=>{
      const added=await api.remoteForwardAdd(conn.sessionId,localPort,host,remotePort);
      if(conn.ports===draft)conn.ports=[host,'',localInput];
      return '已添加转发 127.0.0.1:'+(added?.localPort||localPort)+' → '+host+':'+remotePort;
    },'添加端口转发');
  }
  function removeForward(id) {
    const conn=state.conn;
    if(!id || !conn?.forwards.some(rule=>str(rule.ruleId)===id))return;
    return changeRule(conn,async()=>{
      await api.remoteForwardRemove(conn.sessionId,id);
      return '已移除端口转发';
    },'删除端口转发');
  }


  // Use a native modal focus scope. All dismissals, including Escape, use
  // the same cleanup as the visible Cancel button.
  let formRevision=0;
  function openDialog(id,focus) {
    const box=$(id);
    box.classList.remove('hidden');
    if(!box.open)box.showModal?.();
    box.scrollTop=0;
    $(focus)?.focus();
  }
  function closeDialog(id) {
    const box=$(id);
    if(box.open)box.close?.();
    box.classList.add('hidden');
  }
  function eraseFields() {
    for (const id of ['remote-auth-pass','remote-auth-passphrase','remote-password','remote-passphrase']) $(id).value='';
  }
  function cancelTrust() {
    if (state.pendingOpts) state.pendingOpts.password=state.pendingOpts.passphrase='';
    state.pendingOpts=state.pendingProfile=null;
    closeDialog('remote-trust');
    $('remote-trust-fp').textContent='';
  }
  function cancelAuth() {
    state.authProfile=null;
    state.authTarget=null;
    eraseFields();
    closeDialog('remote-auth-dialog');
  }
  function cancelForm() {
    formRevision++;
    state.editing=null;
    eraseFields();
    closeDialog('remote-dialog');
    setFormBusy(false);
  }
  function endReview(accept=false) {
    const resolve=state.review;
    state.review=null;
    const ok=accept===true&&!$('remote-review-confirm').hidden;
    closeDialog('remote-review');
    $('remote-old-key').textContent=$('remote-new-key').textContent='';
    $('remote-review-confirm').hidden=true;
    resolve?.(ok);
  }
  function review(profile,title,description,action='',keys=null,kind='warning') {
    $('remote-review').dataset.kind=kind;
    if(state.review)endReview();
    $('remote-review-title').textContent=title;
    $('remote-review-host').textContent=endpoint(profile);
    $('remote-review-text').textContent=description;
    $('remote-review-cancel').textContent=action?'取消':'关闭';
    $('remote-review-confirm').hidden=!action;
    $('remote-review-confirm').textContent=action;
    $('remote-fingerprints').hidden=!keys;
    if(keys){
      $('remote-old-key').textContent=keys[0];
      $('remote-new-key').textContent=keys[1];
    }
    return new Promise(resolve=>{
      state.review=resolve;
      openDialog('remote-review','remote-review-cancel');
    });
  }
  function bindDialogs(){
    for (const [id,cancel] of [['remote-dialog',cancelForm],['remote-auth-dialog',cancelAuth],['remote-trust',cancelTrust],['remote-review',endReview]]){
      const el=$(id);
      el.addEventListener('cancel',event=>{event.preventDefault();cancel();});
      el.addEventListener('keydown',event=>{
        if(event.isComposing)return;
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancel();}
        if(event.key==='Enter' && event.target.matches('input:not([type=radio],[type=checkbox])')){
          event.preventDefault();event.stopPropagation();
          $(id==='remote-dialog'?'remote-connect':'remote-auth-ok').click();
        }
      });
    }
    for(const el of document.querySelectorAll('[data-rm-cancel]'))el.onclick=()=>$(el.dataset.rmCancel).click();
    $('remote-review-cancel').onclick=()=>endReview();
    $('remote-review-confirm').onclick=()=>endReview(true);
    $('remote-cancel').onclick=cancelForm;
    $('remote-connect').onclick=()=>submitProfile(false);
    $('remote-save-only').onclick=()=>submitProfile(true);
    $('remote-host').onpaste=pasteDestination;
    $('remote-host').onchange=()=>applyDestination($('remote-host').value);
    $('remote-key-pick').onclick=pickKeyFile;
    $('remote-auth-kind').onchange=syncAuthFields;
    $('remote-sftp-only').onchange=$('remote-agent').onchange=$('remote-use-x11').onchange=syncMode;
    $('remote-lifetime').onchange=syncMode;
    $('remote-save-profile').onchange=()=>{$('remote-save-only').hidden=!$('remote-save-profile').checked;};
    $('remote-dialog').oninput=event=>{
      event.target.removeAttribute('aria-invalid');
      $('remote-form-error').hidden=true;
    };
    $('remote-auth-cancel').addEventListener('click',cancelAuth);
    $('remote-auth-ok').addEventListener('click',()=>{
      if (!state.authProfile) return;
      const profile={...state.authProfile,x11:$('remote-auth-x11').checked};
      const key=profile.auth==='key';
      const opts={
        password:key?'':$('remote-auth-pass').value,
        passphrase:key?$('remote-auth-passphrase').value:'',
        remember:!!$('remote-auth-remember')?.checked,
        openShell:$('remote-auth-shell')?.checked!==false,
        cwd:state.authDir,target:state.authTarget
      };
      cancelAuth();
      connect(profile,opts);
    });
    $('remote-trust-cancel').addEventListener('click',cancelTrust);
    $('remote-trust-ok').addEventListener('click',()=>{
      const profile=state.pendingProfile;
      const opts={...state.pendingOpts};
      cancelTrust();
      if(profile && opts.approvedHostKey) connect(profile,opts);
    });
  }
  async function pickKeyFile(){
    const epoch=formRevision;
    try {
      const path=await window.__TAURI__?.dialog?.open({multiple:false,directory:false,title:'选择 OpenSSH 私钥文件'});
      if(epoch===formRevision&&path)$('remote-key').value=Array.isArray(path)?path[0]:path;
    } catch(err) {
      if(epoch===formRevision)formError('remote-key',errMsg(err));
    }
  }
  // Parse a destination only. Pasted text never reaches a shell. Options,
  // command suffixes and embedded passwords are not accepted.
  function splitDestination(input) {
    const value=input.trim();
    // Bracketed IPv6 can carry an explicit port. An unbracketed IPv6
    // literal is the whole address, including its last numeric group.
    if(/^[a-f0-9:.]+$/i.test(value) && value.includes(':')){
      try { new URL('http://['+value+']/'); return {host:value}; } catch {}
    }
    const command=value.match(/^ssh\s+(?:-p\s+(\d+)\s+)?(\S+?)(?:\s+-p\s+(\d+))?$/i);
    const address=command?command[2]:value.replace(/^ssh:\/\//i,'');
    const match=address.match(/^(?:([^@\s:\/]+)@)?(\[[^\]\s]+\]|[^\s@\/:\\]+)(?::(\d+))?$/);
    if(!match || match[2].startsWith('-') || /[\x00-\x1f'"`;&|<>$]/.test(address))return null;
    const ports=[command?.[1],command?.[3],match[3]].filter(Boolean);
    if(ports.length>1)return null;
    const host=match[2].replace(/^\[|\]$/g,'');
    if(match[2].startsWith('[')){
      try{ new URL('http://['+host+']/'); }catch{return null;}
    }
    if(!host||/[\s@\/\\]/.test(host))return null;
    return {host,user:match[1],port:ports[0]};
  }
  function applyDestination(value) {
    const item=splitDestination(value);
    if(!item)return false;
    $('remote-host').value=item.host;
    if(item.user)$('remote-user').value=item.user;
    if(item.port)$('remote-port').value=item.port;
    $('remote-form-error').hidden=true;
    $('remote-host').removeAttribute('aria-invalid');
    return true;
  }
  function pasteDestination(event) {
    const text=event.clipboardData?.getData('text/plain')?.trim();
    if(!text || !/^(?:ssh\s|ssh:\/\/)|@|:\d+$/i.test(text))return;
    event.preventDefault();
    if(!applyDestination(text))formError('remote-host','只粘贴 SSH 地址和端口。密码请填在密码框中。');
  }
  function openProfileDialog(profile) {
    promptSeq++;foregroundSeq++;formRevision++;
    cancelAuth();cancelTrust();
    state.editing=profile || null;
    $('remote-dialog-title').textContent=profile?.id?'编辑 SSH 连接':'新建 SSH 连接';
    $('remote-name').value=profile?.name||'';
    $('remote-host').value=profile?.host||'';
    $('remote-port').value=profile?.port||22;
    $('remote-user').value=profile?.user||'';
    $('remote-auth-kind').value=profile?.auth||'password';
    $('remote-key').value=profile?.keyPath||'';
    $('remote-save-profile').checked=true;
    $('remote-save-only').hidden=false;
    $('remote-remember').checked=false;
    $('remote-lifetime').value=profile&&!profile.temporaryServer?'reuse':'temporary';
    $('remote-agent').checked=!profile?.sftpOnly;
    $('remote-sftp-only').checked=!!profile?.sftpOnly;
    $('remote-use-x11').checked=profile?.x11!==false;
    $('remote-shell').checked=profile?.openShell!==false;
    $('remote-form-error').hidden=true;
    $('remote-dialog').querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
    syncAuthFields();syncMode();
    openDialog('remote-dialog','remote-host');
  }
  function syncMode(){
    const limited=$('remote-sftp-only').checked,x11=$('remote-use-x11');
    $('remote-lifetime').disabled=limited;
    const scope=limited?'SSH / SFTP 不部署工作区服务。':$('remote-lifetime').value==='temporary'?'在远端 Linux 临时目录启动 digwriter-server。':'工作区模式在用户目录按版本复用 digwriter-server。';
    $('remote-mode-note').textContent=scope+(x11.checked?'仅向可信主机开启 X11。远端图形程序可访问本机显示和输入。':'需要 Vivado 等图形程序时请勾选 X11。');
  }
  function syncAuthFields(){
    const key=$('remote-auth-kind').value==='key';
    $('remote-password').value=$('remote-passphrase').value='';
    $('remote-key-row').classList.toggle('hidden',!key);
    $('remote-password-row').classList.toggle('hidden',key);
    $('remote-passphrase-row').classList.toggle('hidden',!key);
  }
  function formError(id,message){
    $('remote-form-error').textContent=message;
    $('remote-form-error').hidden=false;
    if(id){$(id).setAttribute('aria-invalid','true');$(id).focus();}
  }
  function setFormBusy(busy) {
    $('remote-save-only').disabled=$('remote-connect').disabled=busy;
    $('remote-dialog').querySelector('.rm-dialog-body').inert=busy;
    $('remote-dialog').setAttribute('aria-busy',String(busy));
  }
  async function submitProfile(saveOnly){
    if($('remote-connect').disabled)return;
    const address=$('remote-host').value.trim();
    if(!applyDestination(address))return formError('remote-host','请填写主机名或 IP 地址，例如 dev@build.local:22。');
    const profile=profileOf({
      id:state.editing?.id,name:$('remote-name').value.trim(),
      host:$('remote-host').value,port:$('remote-port').value,user:$('remote-user').value,
      auth:$('remote-auth-kind').value,keyPath:$('remote-key').value,
      x11:$('remote-use-x11').checked,
      temporaryServer:$('remote-lifetime').value==='temporary',sftpOnly:$('remote-sftp-only').checked,openShell:$('remote-shell').checked
    });
    if(!$('remote-port').value||!$('remote-port').validity.valid||!Number.isInteger(profile.port))
      return formError('remote-port','端口应为 1 至 65535 的整数。');
    if(!profile.user)return formError('remote-user','请填写远端账户的用户名。');
    const key=profile.auth==='key';
    if(key&&!profile.keyPath)return formError('remote-key','请选择本机私钥文件。');
    if(!profile.name)profile.name=profile.user+'@'+profile.host;
    const epoch=++formRevision;
    const editing=state.editing;
    const save=saveOnly||$('remote-save-profile').checked;
    setFormBusy(true);
    let dest=profile;
    if(save) {
      try {
        dest=profileOf(await api.sshProfileSave(profile));
        updateLinkedProfiles(editing,dest);
        if(epoch!==formRevision){await loadProfiles();return;}
        render();
        source='saved';
        $('remote-search').value='';
        await loadProfiles();
      }catch(err){
        if(epoch===formRevision){setFormBusy(false);formError(null,'保存连接失败 · '+errMsg(err));}
        return;
      }
    }
    if(epoch!==formRevision)return;
    const opts={password:key?'':$('remote-password').value,passphrase:key?$('remote-passphrase').value:'',
      remember:$('remote-remember').checked,openShell:profile.openShell};
    cancelForm();
    if(saveOnly){
      SF.toast('已保存连接配置 · '+dest.name);
      return;
    }
    if(!opts.password&&!key)return connectProfile(dest);
    return connect(dest,opts);
  }

  function profileOf(item) {
    // Pick public fields explicitly. Do not allow a prompt secret to
    // hitch a ride in history, reconnect state, logs or UI diagnostics.
    const auth=item.auth==='key'?'key':'password';
    return {id:str(item.id),name:str(item.name),host:str(item.host).trim(),
      user:str(item.user).trim(),port:Number(item.port)||22,auth,
      keyPath:auth==='key'?str(item.keyPath).trim():'',
      temporaryServer:!!item.temporaryServer,x11:item.x11!==false,sftpOnly:!!item.sftpOnly,openShell:item.openShell!==false};
  }

  async function connectHistory(item) {
    // A recent destination may share its endpoint with several saved
    // profiles. Only a unique match or the original id may supply credentials.
    const matches=state.profiles.filter(p=>historyKeyOf(p)===historyKeyOf(item));
    const linked=item.profileId?matches.find(p=>p.id===item.profileId):matches.length===1?matches[0]:null;
    if(!linked&&matches.length){
      source='saved';choosing=!state.wide;$('remote-search').value=endpoint(item);
      render();SF.dock?.revealPanel?.('remote');
      SF.toast('请为此主机选择要使用的连接配置');return;
    }
    const profile=profileOf(linked || {...item,id:'',auth:item.keyPath?'key':'password',sftpOnly:true});
    if(!profile.user){openProfileDialog(profile);return;}
    const conn=liveFor(profile);
    if(active(conn)){
      choose(conn);
      return SF.terminal?.openRemote?.(conn.sessionId);
    }
    return connectProfile(profile,conn,item.cwd);
  }

  async function connectProfile(input,target,dir) {
    const profile=profileOf(input);
    target=target||liveFor(profile);
    if(active(target)) {choose(target);return target;}
    if(attempts.has(routeKey(profile)))return;
    if(target){clearTimeout(target.timer);target.recovery='';}
    const sequence=++promptSeq;
    let info;
    try { info=await api.sshCredentialStatus?.(requestOf(profile)); }
    catch(err) {showError(errMsg(err));return;}
    if(sequence!==promptSeq)return;
    const opts={target,useSaved:!!info?.ready,cwd:dir,openShell:profile.openShell};
    if(info?.ready)return connect(profile,opts);
    connectViaPrompt(profile,target,info,dir);
  }

  function connectViaPrompt(profile,target,info,dir) {
    if(profile.auth==='key' && !profile.keyPath){openProfileDialog(profile);return;}
    const isKey=profile.auth==='key';
    cancelAuth();cancelTrust();
    state.authProfile=profile;
    state.authTarget=target;
    state.authDir=dir;
    $('remote-auth-title').textContent=(isKey?'私钥口令':'密码')+' · '+profile.user+'@'+profile.host+':'+profile.port;
    $('remote-auth-pass-row').classList.toggle('hidden',isKey);
    $('remote-auth-passphrase-row').classList.toggle('hidden',!isKey);
    $('remote-auth-remember').checked=false;
    $('remote-auth-remember').disabled=info?.supported===false;
    $('remote-auth-shell').checked=profile.openShell;
    $('remote-auth-x11').checked=profile.x11!==false;
    const note=$('remote-auth-note');
    note.textContent=info?.message || (info?.legacy?'旧版凭据未绑定主机指纹，请重新输入。勾选记住后将替换旧记录。':info?.supported===false?'当前系统不支持本地凭据保护，认证信息仅用于本次连接。':'');
    note.hidden=!note.textContent;
    openDialog('remote-auth-dialog',isKey?'remote-auth-passphrase':'remote-auth-pass');
  }

  function requestOf(profile,opts={}) {
    return {
      profileId:profile.id||'',host:profile.host,port:Number(profile.port)||22,user:profile.user,
      auth:profile.auth||'password',keyPath:profile.keyPath||'',
      password:opts.password||'',keyPassphrase:opts.passphrase||'',
      remember:!!opts.remember,useSaved:!!opts.useSaved,approvedHostKey:opts.approvedHostKey||'',
      x11:!!profile.x11,sftpOnly:!!profile.sftpOnly,temporaryServer:!!profile.temporaryServer
    };
  }

  function confirmIdentity(message,profile,opts) {
    const unknown=message.match(/^HOST_KEY_UNKNOWN\|([^|]+)\|/);
    if(unknown && !opts.automatic && !opts.useSaved && !opts.approvedHostKey) {
      cancelTrust();
      state.pendingProfile=profile;
      state.pendingOpts={...opts,approvedHostKey:unknown[1]};
      $('remote-trust-text').textContent='首次连接 '+profile.user+'@'+profile.host+':'+profile.port+'，服务器的 SHA256 指纹如下。';
      $('remote-trust-fp').textContent=unknown[1];
      $('remote-trust-display').hidden=!profile.x11;
      openDialog('remote-trust','remote-trust-cancel');
      return true;
    }
    const mismatch=message.match(/^HOST_KEY_MISMATCH\|([^|]+)\|([^|]+)\|/);
    if(mismatch) {
      review(profile,'已阻止连接','服务器主机密钥与已确认的指纹不同。请通过可信渠道向管理员核实。','',[mismatch[1],mismatch[2]]);
      return true;
    }
    return false;
  }

  function scheduleRecovery(conn) {
    clearTimeout(conn.timer);
    if(!conn.auto || !conn.saved || active(conn) || conn.closing || sessions.get(conn.sessionId)!==conn)return;
    const ms=[1500,4000,10000][conn.tries];
    if (!ms) {
      conn.recovery='三次重试均未成功，请检查网络后手动重连';
      if(state.conn===conn)renderStatus();
      return;
    }
    conn.recovery='将在 '+(ms/1000)+' 秒后尝试重连（'+(conn.tries+1)+'/3）';
    if(state.conn===conn)renderStatus();
    conn.timer=setTimeout(()=>{
      if(!conn.auto || conn.closing || sessions.get(conn.sessionId)!==conn || active(conn))return;
      conn.tries++;
      connect(conn.profile,{target:conn,useSaved:true,automatic:true,openShell:false});
    },ms);
  }

  async function release(conn) {
    if(!conn?.sessionId)return;
    try {
      if(conn.mode==='sftp')await api.sshDisconnect(conn.sessionId);
      else await api.remoteDisconnect(conn.sessionId);
    } catch {}
  }

  function sessionInfo(id) {
    const conn=id?sessions.get(id):state.conn;
    if(!conn)return {connected:false,sessionId:'',mode:'',label:''};
    return {connected:active(conn),sessionId:conn.sessionId,mode:conn.mode,host:conn.host,user:conn.user,name:conn.name,
      label:conn.user+'@'+conn.host,status:conn.status,port:conn.port,fingerprint:conn.fingerprint,home:conn.home,cwd:conn.cwd,profile:profileOf(conn.profile),
      x11Default:!!conn.profile.x11,agentDisplay:conn.mode==='agent'&&conn.x11?.state==='ok'};
  }

  async function connect(input,opts={}) {
    const profile=profileOf(input);
    const key=routeKey(profile),target=opts.target||liveFor(profile);
    if(attempts.has(key))return;
    if(active(target)){ choose(target);return target; }
    if(target && (target.closing || sessions.get(target.sessionId)!==target))return;
    clearTimeout(target?.timer);
    if(target)target.recovery='';
    const title=profile.user+'@'+profile.host+':'+profile.port;
    const ticket={target,intent:opts.automatic?0:++foregroundSeq,label:(target?'正在重连 ':'正在验证 ')+title};
    attempts.set(key,ticket);
    updateProgress();
    if(!opts.automatic)clearError();
    const request=requestOf(profile,opts);
    const connectionJob=SF.jobs?.start({title:target?'SSH 重连':'SSH 连接',stage:'验证主机与会话',panel:'terminal'});
    let result,mode='agent',reason='';
    try {
      if(profile.sftpOnly || typeof api.remoteConnect!=='function') {
        mode='sftp';
        result=await api.sshConnect(request);
      } else {
        try {
          result=await api.remoteConnect(request);
          if(result.fallbackReason!=null) {
            mode='sftp';
            reason=result.fallbackReason;
          }
        } catch(err) {
          // Older bundled backends did not reuse the SFTP transport. Only
          // explicit "agent unavailable" errors are eligible for that path.
          reason=errMsg(err);
          if(ticket.cancelled || !/^(SERVER_UNAVAILABLE|REMOTE_CMD_MISSING)\|/.test(reason))throw err;
          mode='sftp';
          result=await api.sshConnect(request);
        }
      }
      if(!result?.sessionId)throw Error('连接没有返回有效的会话编号');
    } catch(err) {
      // Trust and credential prompts are managed by the connection UI.
      // Do not retain authentication details in the task history.
      connectionJob?.invalidate('等待确认或连接未建立');
      if(ticket.cancelled)return;
      const message=errMsg(err);
      const auth=/HOST_KEY_|认证失败|公钥|私钥|凭据|指纹|DPAPI|密码|口令|身份验证/.test(message);
      if(target && auth) {target.auto=false;target.disconnectReason='请核对主机身份和凭据后手动重连';render();}
      if(!opts.automatic && ticket.intent!==foregroundSeq){
        SF.toast(title+' 未连接，请再次选择主机');return;
      }
      if(confirmIdentity(message,profile,opts))return;
      if(opts.automatic && target && !auth) {scheduleRecovery(target);return;}
      if(opts.useSaved && auth && !opts.automatic && !message.includes('HOST_KEY_')) {
        connectViaPrompt(profile,target,{message:'上次凭据不可用，请重新输入。本次成功并勾选记住后才会替换。'},opts.cwd);
      }
      showError('连接失败 · '+title+' · '+message);
      SF.toast('连接失败 · '+message);
      return;
    } finally {
      connectionJob?.done();
      opts.password=opts.passphrase=request.password=request.keyPassphrase='';
      if(attempts.get(key)===ticket)attempts.delete(key);
      updateProgress();
    }

    if(ticket.cancelled || (target && (target.closing || sessions.get(target.sessionId)!==target))){
      await release({mode,sessionId:result.sessionId});return;
    }
    const conn={
      ...profile,profile,sessionId:result.sessionId,status:'connected',mode,home:result.home||'',
      serverVersion:result.serverVersion||'',platform:result.platform||'',arch:result.arch||'',
      fingerprint:result.hostFingerprint||'',x11:result.x11||null,name:profile.name||title,
      saved:!!(opts.useSaved || opts.remember && !result.credentialWarning),
      auto:!!target?.auto,tries:0,forwards:[],loadEpoch:0,
      // Keep the old view while this authenticated replacement fetches a
      // fresh revision. The original transport is no longer actionable.
      entries:target?.entries||[],view:target?.view,folders:target?.folders,
      draftPath:target?.draftPath,editingPath:!!target?.editingPath,
      tab:target?.tab || 'files', filter:target?.filter||'', sort:target?.sort||'name',
      cursor:target?.cursor||0, scroll:target?.scroll||0, nav:target?.nav,
      ports:target?.ports||['127.0.0.1','',''],rulesEpoch:0,
      degradedReason:reason,cwd:target?.cwd||opts.cwd||result.home||''
    };
    const foreground=opts.automatic?state.conn===target&&!choosing:ticket.intent===foregroundSeq;
    if(target){files.release(target);sessions.delete(target.sessionId);}
    sessions.set(conn.sessionId,conn);SF.traceRemote?.online(conn);
    if(target) SF.appActions?.restoreRemoteSession?.(target.sessionId,conn.sessionId,conn.mode);
    if(foreground)choose(conn);
    else {
      if(!state.conn){state.conn=conn;choosing=!state.wide;}
      else if(state.conn===target)state.conn=conn;
      render();
    }
    recordSshHistory({...profile,cwd:conn.cwd});
    await SF.remoteWorkspace?.connected(sessionInfo(conn.sessionId),target?.sessionId,{foreground,automatic:opts.automatic});
    if(result.credentialWarning && foreground)showError('已连接，无法保存凭据 · '+result.credentialWarning);
    const shell=async()=>{
      let restored=0;
      if(target && SF.terminal?.restoreSession)restored=await SF.terminal.restoreSession(target.sessionId,conn.sessionId,mode);
      if(!restored && (opts.openShell??profile.openShell) && active(conn) && foreground && state.conn===conn)await SF.terminal?.openRemote?.(conn.sessionId);
    };
    const results=await Promise.allSettled([SF.layoutStudio?null:files.loadDir(conn.cwd,conn),mode==='agent'?loadForwards(conn):null,shell()]);
    if(!active(conn))return;
    if(results[2].status==='rejected')SF.toast('终端未打开，仍可访问远端文件');
    if(!foreground || !$('remote-session').getClientRects().length)SF.toast((target?'已重连 ':'已连接 ')+title+(mode==='sftp'?' · SFTP':' · Remote-SSH'));
    return conn;
  }

  async function disconnect(conn=state.conn) {
    if(!conn || conn.closing || conn.confirming || sessions.get(conn.sessionId)!==conn)return;
    conn.confirming=true;
    try { if(!(await SF.appActions.closeRemoteSession(conn.sessionId)))return; }
    catch(err){showError('关闭会话失败 · '+errMsg(err));return;}
    finally { conn.confirming=false; }
    if(sessions.get(conn.sessionId)!==conn)return;
    conn.closing=true;SF.traceRemote?.offline(conn.sessionId);
    clearTimeout(conn.timer);
    const attempt=attempts.get(routeKey(conn.profile));
    if(attempt){attempt.cancelled=true;attempts.delete(routeKey(conn.profile));updateProgress();}
    files.release(conn);
    sessions.delete(conn.sessionId);
    SF.remoteWorkspace?.disconnected(conn.sessionId);
    if(state.conn===conn)choose(Array.from(sessions.values()).at(-1));
    else render();
    const closing=SF.terminal?.closeSession?.(conn.sessionId);
    await Promise.allSettled([closing,release(conn)]);
    SF.toast('已关闭 '+conn.name);
  }

  // One explicit conflict decision, including when an older session was lost.
  async function saveDoc(remote, content, options) {
    options = options || {};
    if (!remote || !remote.sessionId || !remote.path) throw new Error('远端文件信息不完整');
    if (remote.offline) throw Error('连接已断开，修改已保留。请重连后再保存');
    const id=remote.sessionId;
    const eol=remote.eol||'\n';
    const text=(remote.bom?'\uFEFF':'')+str(content).replace(/\r\n?|\n/g,eol);
    const write=async force=>{
      if (id!==remote.sessionId || remote.offline) throw Error('连接已变化，请在当前连接上重试');
      const result=await api.sshWriteFile(id,remote.path,text,remote.mtime,remote.size,force,remote.revision);
      if (!result || id!==remote.sessionId || remote.offline) throw Error('保存结果尚未确认，请检查远端版本');
      return result;
    };
    let changed=false;
    if(!remote.revision && remote.reconnected && !options.force && typeof options.previous==='string'){
      const peer=await api.sshReadFile(id,remote.path);
      changed=peer.content!==((remote.bom?'\uFEFF':'')+options.previous.replace(/\r\n?|\n/g,eol));
    }
    let written=changed?{conflict:true}:await write(!!options.force);
    if (written && written.conflict && !options.force) {
      var ask = typeof options.confirm === 'function'
        ? options.confirm
        : function () { return window.confirm('远端文件已被其他人修改。\n仍要用当前内容覆盖吗？'); };
      if (!ask()) return { cancelled: true, written: written };
      written = await write(true);
    }
    if (written.conflict) throw Error('远端目标再次变化，请检查后重试');
    remote.reconnected=false;
    remote.revision=written.revision;
    return { cancelled:false, written };
  }

  document.addEventListener('DOMContentLoaded', function () {
    init();
    loadProfiles();
  });

  return {
    onShow: onShow,
    refresh: refresh,
    disconnect: disconnect,
    saveDoc: saveDoc,
    recordSshHistory: recordSshHistory,
    sshHistory: sshHistory,
    forgetSshHistory: forgetSshHistory,
    connectHistory,
    addProfile:()=>openProfileDialog(),
    showSessions:()=>{SF.workbench.open('terminal');SF.workbench.open('remote');onShow();},
    connectProfile: connectProfile,
    uploadFiles: items=>files.upload(items),
    browsing:isBrowser,
    displayStopped(){
      for(const conn of sessions.values()){
        if(conn.x11?.state==='ok')conn.x11={state:'error',detail:'本机显示服务已变化，请重连工作区。'};
        if(conn.directDisplay?.state==='ok')conn.directDisplay={state:'error',detail:'本机显示服务已变化，请新开 X11 终端。'};
      }
      renderStatus();
    },
    reportDisplay,
    openDisplayTerminal:openDisplayTerm,
    refreshHosts:loadProfiles,
    refreshDirectory:()=>files.refresh(),
    currentMode: function () { return state.conn ? state.conn.mode : ''; },
    currentSessionId: function () { return state.conn ? state.conn.sessionId : ''; },
    sessionInfo,
    listSessions:()=>Array.from(sessions.keys(),sessionInfo),
    selectSession:id=>{ if(sessions.has(id))choose(sessions.get(id)); }
  };
})();
