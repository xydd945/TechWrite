/* Remote-SSH 远端工作区面板。
   连接后优先走远端 digwriter-server（remote_* 命令）；server 不可用时自动降级为
   现有 SFTP（ssh_*）浏览/编辑，下载/上传始终沿用 SFTP。 */
window.SF = window.SF || {};
window.SF.remote = (function () {
  'use strict';
  var api = window.SF.api;
  var state = {
    profiles: [],
    conn: null,
    cwd: '',
    entries: [],
    loading: false,
    authProfile: null,
    pendingProfile: null,
    pendingOpts: null,
    editing: null,
    ready: false,
    error: '',
    forwards: [],
    forwardsSessionId: '',
    history: [],
    uploading: false
  };
  var els = {};
  var HISTORY_KEY = 'digwriter.remote.sshHistory.v1';
  var HISTORY_MAX = 12;
  const sessions = new Map();
  const attempts = new Map();
  const statusLink = {bound:false,unlisten:null};
  let choosing=false, promptSeq=0;
  const active = conn=>!!conn && conn.status==='connected' && sessions.get(conn.sessionId)===conn;
  const routeKey = profile=>JSON.stringify([str(profile.host).trim().toLowerCase(),Number(profile.port)||22,
    str(profile.user).trim(),profile.auth||'password',profile.auth==='key'?str(profile.keyPath):'',profile.id||'']);
  function liveFor(profile) {
    return Array.from(sessions.values()).find(c=>routeKey(c.profile)===routeKey(profile));
  }

  var TEXT_EXT = /\.(md|markdown|mdown|txt|v|sv|vh|svh|c|cpp|cc|h|hpp|rs|py|js|mjs|ts|json|ya?ml|toml|ini|cfg|log|csv|tex|sql|sh|ps1|bat|xml|html|css)$/i;

  function $(id) { return document.getElementById(id); }
  function esc(value) { return SF.escapeHtml(value == null ? '' : String(value)); }
  function str(value) { return value == null ? '' : String(value); }
  function isText(name) { return TEXT_EXT.test(str(name)); }
  function baseName(path) {
    var clean = str(path).replace(/[\\/]+$/, '');
    var idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    return idx >= 0 ? clean.slice(idx + 1) : clean;
  }
  function parentOf(path) {
    var clean = str(path).replace(/[\\/]+$/, '');
    if (!clean) return '/';
    if (/^[A-Za-z]:$/.test(clean)) return clean + '\\';
    var idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    if (idx < 0) return clean;
    if (idx === 0) return '/';
    var parent = clean.slice(0, idx);
    if (/^[A-Za-z]:$/.test(parent)) return parent + '\\';
    return parent;
  }
  function joinRemote(dir, name) {
    var base = str(dir).replace(/[\\/]+$/, '');
    var sep = base.indexOf('\\') >= 0 && base.indexOf('/') < 0 ? '\\' : '/';
    return base + sep + name;
  }
  function fmtSize(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function errMsg(err) {
    if (err && err.message) return err.message;
    return str(err);
  }

  /* ---------- 本机 SSH 历史 / 凭据键 / 文件拖拽上传辅助 ---------- */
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
      }).slice(0, HISTORY_MAX) : [];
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
    renderHistory();
  }
  function sshHistory() {
    return state.history.map(function (item) {
      return { key: item.key, host: item.host, user: item.user, port: item.port, keyPath: item.keyPath || '', cwd: item.cwd || '', lastAt: item.lastAt };
    });
  }
  function forgetSshHistory(key) {
    state.history = state.history.filter(function (item) { return item.key !== key; });
    saveHistory();
    renderHistory();
  }
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      try {
        var reader = new window.FileReader();
        reader.onload = function () {
          var result = str(reader.result);
          var comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = function () { reject(new Error('读取本地文件失败')); };
        reader.readAsDataURL(file);
      } catch (err) { reject(err); }
    });
  }
  function filesFromTransfer(transfer) {
    var files = [];
    if (!transfer) return files;
    try {
      if (transfer.files && transfer.files.length) {
        for (var i = 0; i < transfer.files.length; i += 1) files.push(transfer.files[i]);
      }
    } catch (err) {}
    if (!files.length && transfer.items) {
      try {
        for (var j = 0; j < transfer.items.length; j += 1) {
          var item = transfer.items[j];
          if (item && item.kind === 'file') {
            var f = item.getAsFile();
            if (f) files.push(f);
          }
        }
      } catch (err2) {}
    }
    return files.filter(function (f) { return f && f.name; });
  }

  function entryOf(raw) {
    var item = raw || {};
    var isDir = item.isDir != null ? !!item.isDir : !!item.is_dir;
    var fallbackDir = state.cwd || (state.conn && state.conn.home) || '';
    var name = str(item.name || baseName(item.path));
    return {
      name: name,
      path: str(item.path || joinRemote(fallbackDir, name)),
      isDir: isDir,
      size: Number(item.size) || 0,
      mtime: Number(item.mtime) || 0
    };
  }

  function init() {
    if (state.ready) return;
    state.ready = true;
    els.panel = $('remote-panel');
    if (!els.panel) return;
    els.list = $('remote-list');
    els.empty = $('remote-empty');
    els.session = $('remote-session');
    els.tree = $('remote-tree');
    els.cwd = $('remote-cwd');
    els.label = $('remote-session-label');
    els.status = $('remote-status');
    els.error = $('remote-error');
    els.terminalBtn = $('remote-terminal');
    els.forward = $('remote-forward');
    els.rfLocal = $('rf-local');
    els.rfHost = $('rf-host');
    els.rfPort = $('rf-port');
    els.rfAdd = $('rf-add');
    els.rfList = $('rf-list');
    els.rfError = $('rf-error');
    els.history = $('remote-history');
    els.dropHint = $('remote-drop-hint');
    els.authRemember = $('remote-auth-remember');
    els.switcher=$('remote-switch');
    els.sessions=$('remote-sessions');
    els.browse=$('remote-browse');
    els.automatic=$('remote-auto');
    els.connecting=$('remote-connecting');
    bindSessions();
    loadHistory();

    $('remote-new').addEventListener('click', function () { openProfileDialog(null); });
    $('remote-refresh').addEventListener('click', refresh);
    $('remote-up').addEventListener('click', function () {
      if (!state.conn) return;
      var up = parentOf(state.cwd);
      loadDir(up);
    });
    $('remote-go').addEventListener('click', gotoPath);
    els.cwd.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); gotoPath(); }
    });
    $('remote-disconnect').addEventListener('click', disconnect);
    $('remote-upload').addEventListener('click', uploadFile);
    $('remote-download').addEventListener('click', function () {
      if (!state.conn) return;
      downloadEntry({ path: state.cwd, name: baseName(state.cwd), is_dir: true });
    });

    els.list.addEventListener('click', onProfileClick);
    if (els.history) els.history.addEventListener('click', onHistoryClick);
    els.tree.addEventListener('click', onTreeClick);
    els.filter=$('remote-filter');
    els.tree.addEventListener('keydown',treeKey);
    els.tree.addEventListener('scroll',scheduleRows,{passive:true});
    document.addEventListener('sf:panel-options',e=>{if(e.detail?.id==='remote')scheduleRows();});
    els.filter.addEventListener('input',()=>{
      if(!state.conn)return;
      state.conn.filter=els.filter.value;
      state.conn.scroll=0;
      state.conn.cursor=0;
      renderTree();
    });
    els.filter.addEventListener('keydown',event=>{
      if(!event.isComposing && ['ArrowDown','Enter'].includes(event.key)){
        event.preventDefault();els.tree.focus();
        if(event.key==='Enter')treeKey(event);
      }
    });
    if(window.ResizeObserver) new ResizeObserver(scheduleRows).observe(els.tree);
    try { els.tree.setAttribute('tabindex', '0'); } catch (err) {}
    bindUploadDrop();
    if (els.error) els.error.addEventListener('click', clearError);
    if (els.terminalBtn) els.terminalBtn.addEventListener('click', function () {
      /* 远程面板的「打开终端」明确要远程终端；本地终端走终端面板的 ＋ / ▾ 菜单 */
      if (SF.terminal && typeof SF.terminal.openRemote === 'function') SF.terminal.openRemote();
      else if (SF.terminal && typeof SF.terminal.openTerminal === 'function') SF.terminal.openTerminal();
      else SF.toast('终端模块未加载');
    });
    if (els.rfAdd) els.rfAdd.addEventListener('click', addForward);
    if (els.rfList) els.rfList.addEventListener('click', onForwardListClick);
    [els.rfLocal, els.rfHost, els.rfPort].forEach(function (input) {
      if (!input) return;
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') { event.preventDefault(); addForward(); }
      });
    });

    bindDialog();
    bindAuthDialog();
    bindTrustDialog();
    bindStatusEvent();
  }

  function bindDialog() {
    $('remote-cancel').addEventListener('click', function () { eraseFields(); $('remote-dialog').classList.add('hidden'); });
    $('remote-connect').addEventListener('click', dialogConnect);
    $('remote-auth-kind').addEventListener('change', syncAuthFields);
    $('remote-key-pick').addEventListener('click', pickKeyFile);
  }

  function eraseFields() {
    for (const id of ['remote-auth-pass','remote-auth-passphrase','remote-password','remote-passphrase']) $(id).value='';
  }
  function cancelTrust() {
    if (state.pendingOpts) state.pendingOpts.password=state.pendingOpts.passphrase='';
    state.pendingOpts=state.pendingProfile=null;
    $('remote-trust').classList.add('hidden');
    $('remote-trust-fp').textContent='';
  }
  function cancelAuth() {
    state.authProfile=null;
    state.authTarget=null;
    eraseFields();
    $('remote-auth-dialog').classList.add('hidden');
  }
  function bindAuthDialog() {
    $('remote-auth-cancel').addEventListener('click',cancelAuth);
    $('remote-auth-ok').addEventListener('click',()=>{
      const profile=state.authProfile;
      if (!profile) return;
      const key=profile.auth==='key';
      const opts={
        password:key?'':$('remote-auth-pass').value,
        passphrase:key?$('remote-auth-passphrase').value:'',
        remember:!!els.authRemember?.checked,
        openShell:$('remote-auth-shell')?.checked!==false,
        cwd:state.authDir,target:state.authTarget
      };
      cancelAuth();
      connect(profile,opts);
    });
    for(const id of ['remote-auth-pass','remote-auth-passphrase']) $(id).addEventListener('keydown',event=>{
      if(event.key==='Enter'&&!event.isComposing){event.preventDefault();$('remote-auth-ok').click();}
    });
    document.addEventListener('keydown',event=>{
      if(event.key!=='Escape')return;
      if(state.pendingProfile)cancelTrust();
      else if(state.authProfile)cancelAuth();
      else if(!$('remote-dialog').classList.contains('hidden'))$('remote-cancel').click();
    });
  }
  function bindTrustDialog() {
    $('remote-trust-cancel').addEventListener('click',cancelTrust);
    $('remote-trust-ok').addEventListener('click',()=>{
      const profile=state.pendingProfile;
      const opts={...state.pendingOpts};
      cancelTrust();
      if(profile && opts.approvedHostKey) connect(profile,opts);
    });
  }
  function handleRemoteStatus(event) {
    const payload=event?.payload??event;
    if ((payload?.state||payload?.status)!=='disconnected')return;
    const conn=sessions.get(str(payload.sessionId));
    if (!active(conn) || conn.closing)return;
    conn.status='disconnected';
    conn.disconnectReason=str(payload.reason).slice(0,512);
    conn.loadEpoch++;
    conn.loading=false;
    conn.forwards=[];
    SF.terminal?.suspendSession?.(conn.sessionId);
    SF.appActions?.remoteOffline?.(conn.sessionId);
    if(conn===state.conn) {
      state.loading=false;
      state.forwards=[];
    }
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

  function onShow() {
    if (!state.ready) init();
    render();
  }

  async function refresh() {
    if (active(state.conn)) await loadDir(state.cwd || state.conn.home);
    else await loadProfiles();
  }

  async function loadProfiles() {
    try {
      var list = await api.sshProfileList();
      state.profiles = Array.isArray(list) ? list : [];
    } catch (err) {
      state.profiles = [];
      showError(errMsg(err));
    }
    render();
  }

  function showError(message) {
    state.error = str(message);
    if (els.error) {
      els.error.textContent = state.error;
      els.error.title = state.error;
      els.error.classList.toggle('hidden', !state.error);
    }
  }
  function clearError() { showError(''); }

  function bindSessions() {
    els.sessions.addEventListener('change',()=>choose(sessions.get(els.sessions.value)));
    els.browse.addEventListener('click',()=>{choosing=!choosing;render();});
    $('remote-reconnect').addEventListener('click',()=>{
      const conn=state.conn;
      if(conn && !active(conn)) {clearTimeout(conn.timer);connectProfile(conn.profile,conn);}
    });
    els.automatic.addEventListener('change',()=>{
      const conn=state.conn;
      if(!conn)return;
      conn.auto=conn.saved && els.automatic.checked;
      clearTimeout(conn.timer);
      conn.tries=0;
      if(!active(conn))scheduleRecovery(conn);
      render();
    });
    $('remote-forget').addEventListener('click',async()=>{
      const conn=state.conn;
      if (!conn || !window.confirm('删除此配置的本机凭据？当前连接会保留。'))return;
      try {
        await api.sshForgetCredential(requestOf(conn.profile));
        conn.saved=false;conn.auto=false;
        clearTimeout(conn.timer);
        render();SF.toast('已删除此连接的凭据');
      } catch(err){showError(errMsg(err));}
    });
    $('remote-stop').addEventListener('click',()=>{
      for(const ticket of attempts.values()){
        ticket.cancelled=true;
        if(ticket.target){ticket.target.auto=false;clearTimeout(ticket.target.timer);}
      }
      attempts.clear();
      updateProgress();
      SF.toast('已取消连接');
    });
    $('remote-sftp-only').addEventListener('change',()=>{
      $('remote-use-x11').disabled=$('remote-sftp-only').checked;
    });
  }

  function choose(conn) {
    if(conn && sessions.get(conn.sessionId)!==conn)return;
    if(state.conn && state.conn!==conn) {
      state.conn.entries=state.entries;
      state.conn.forwards=state.forwards;
      state.conn.cwd=state.cwd;
    }
    choosing=false;
    state.conn=conn||null;
    state.cwd=conn?.cwd||conn?.home||'';
    state.entries=conn?.entries||[];
    state.loading=!!conn?.loading;
    state.forwards=conn?.forwards||[];
    state.forwardsSessionId=conn?.mode==='agent'?conn.sessionId:'';
    clearForwardError();
    clearError();
    render();
    if (conn && active(conn) && !conn.loading && conn.loaded) {
      loadDir(state.cwd,conn);
      if(conn.mode==='agent')loadForwards();
    }
  }

  function updateProgress() {
    const latest=Array.from(attempts.values()).at(-1);
    els.connecting.hidden=!latest;
    const msg=els.connecting.querySelector('span');
    msg.textContent=latest ? latest.label+(attempts.size>1?' · 共 '+attempts.size+' 个连接':'') : '';
    $('remote-stop').textContent=attempts.size>1?'全部取消':'取消';
  }

  function render() {
    if (!els.panel) return;
    const conn=state.conn,connected=!!conn,live=active(conn);
    els.switcher.hidden=!connected;
    els.browse.hidden=!connected;
    els.browse.setAttribute('aria-expanded',String(choosing));
    els.sessions.replaceChildren();
    for (const peer of sessions.values()) {
      const option=document.createElement('option');
      option.value=peer.sessionId;
      option.textContent=(active(peer)?'● ':'○ ')+peer.name+' · '+(active(peer)?peer.mode==='agent'?'工作区':'SSH':'已断开');
      option.selected=peer===conn;
      els.sessions.appendChild(option);
    }
    els.session.classList.toggle('hidden',!connected);
    els.list.classList.toggle('hidden',live&&!choosing);
    els.empty.classList.toggle('hidden',connected||state.profiles.length>0);
    if(!live||choosing) renderProfiles();
    else if(els.history)els.history.classList.add('hidden');
    if (connected) {
      $('remote-reconnect').hidden=live;
      $('remote-disconnect').textContent=live?'断开':'关闭';
      els.automatic.disabled=!conn.saved;
      els.automatic.checked=!!conn.auto;
      $('remote-forget').hidden=!conn.saved;
      for(const id of ['remote-cwd','remote-go','remote-upload','remote-up','remote-download']) $(id).disabled=!live;
      els.tree.inert=!live;
      renderSession();
    } else {
      rows=[]; rowOwner=null;els.tree.replaceChildren();
      els.filter.value='';els.cwd.value='';
    }
    if (els.error) els.error.classList.toggle('hidden',!state.error);
  }

  function renderProfiles() {
    els.list.innerHTML = state.profiles.map(function (profile) {
      var label = profile.name || (profile.user + '@' + profile.host);
      var auth = profile.auth === 'key' ? '私钥' : '密码';
      return '<div class="remote-profile" data-id="' + esc(profile.id) + '">' +
        '<button class="remote-profile-main" type="button" title="连接 ' + esc(profile.host) + '">' +
          '<span class="rp-name">' + esc(label) + '</span>' +
          '<small>' + esc(profile.user + '@' + profile.host + ':' + profile.port) + ' · ' + auth + '</small>' +
        '</button>' +
        '<button class="remote-profile-edit" type="button" data-act="edit" title="编辑连接">✎</button>' +
        '<button class="remote-profile-del" type="button" data-act="del" title="删除连接">×</button>' +
        '</div>';
    }).join('');
    renderHistory();
  }

  function renderHistory() {
    if (!els.history) return;
    if (!state.history.length) {
      els.history.innerHTML = '';
      els.history.classList.add('hidden');
      return;
    }
    if (active(state.conn) && !choosing) { els.history.classList.add('hidden'); return; }
    els.history.classList.remove('hidden');
    els.history.innerHTML = '<div class="remote-history-title">SSH 历史 <small>选择记录后验证连接</small></div>' +
      state.history.map(function (item) {
        var label = item.user ? item.user + '@' + item.host : item.host;
        var tail = item.user + '@' + item.host + ':' + item.port;
        return '<div class="remote-history-row" data-key="' + esc(item.key) + '">' +
          '<button class="remote-history-main" type="button" title="连接 ' + esc(label) + '">' +
            '<span class="rph-name">' + esc(label) + '</span>' +
            '<small>' + esc(tail) + ' · 上次 ' + esc(new Date(item.lastAt || Date.now()).toLocaleString()) + '</small>' +
          '</button>' +
          '<button class="remote-history-del" type="button" data-act="forget" title="从历史中移除">×</button>' +
        '</div>';
      }).join('');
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

  function renderSession() {
    if (!state.conn) return;
    var conn = state.conn;
    var head = conn.user + '@' + conn.host + ':' + conn.port;
    els.label.textContent = head + (conn.mode === 'agent'
      ? ' · server v' + str(conn.serverVersion || '?')
      : ' · SFTP');
    els.label.title = (conn.name || '') + ' · ' + (conn.fingerprint || '');
    els.cwd.value = state.cwd || conn.home;
    renderStatus();
    renderTree();
    renderSessionExtras();
  }

  /* 端口转发使用工作区服务。SSH 终端还可使用经过验证的直接通道。 */
  function renderSessionExtras() {
    var conn = state.conn;
    if (!conn) return;
    var agent = conn.mode === 'agent' && conn.status !== 'disconnected';
    if (els.terminalBtn) els.terminalBtn.classList.toggle('hidden', !active(conn));
    if (els.forward) els.forward.classList.toggle('hidden', !agent);
    if (agent) renderForwards();
  }

  function renderStatus() {
    if (!els.status) return;
    var conn = state.conn;
    if (!conn) { els.status.classList.add('hidden'); return; }
    els.status.classList.remove('hidden');
    if (conn.status === 'disconnected') {
      els.status.className = 'remote-status is-error';
      els.status.innerHTML =
        '<span class="rs-badge">已断开</span>' +
        '<span class="rs-text" title="' + esc(conn.disconnectReason || '') + '">远端连接已断开' +
        (conn.disconnectReason ? '：' + esc(conn.disconnectReason) : '') +
        '。已保留编辑内容与终端输出</span>';
      return;
    }
    if (conn.mode === 'agent') {
      els.status.className = 'remote-status';
      var x11 = conn.x11 || null;
      var x11Text = '';
      var x11Title = '';
      if (x11) {
        x11Title = x11.detail || '';
        if (x11.state === 'ok') x11Text = ' · X11 已转发';
        else if (x11.state === 'denied') x11Text = ' · X11 被远端拒绝';
        else if (x11.state === 'off') x11Text = ' · X11 未启用';
        else if (x11.state === 'error') x11Text = ' · X11 异常';
      }
      els.status.innerHTML =
        '<span class="rs-badge">Remote-SSH</span>' +
        '<span class="rs-text" title="远端 digwriter-server">server v' + esc(conn.serverVersion || '?') +
        ' · ' + esc(conn.platform || '?') + '/' + esc(conn.arch || '?') +
        ' · 工作区 ' + esc(conn.home || '') + esc(x11Text) +
        (x11Title ? '（' + esc(x11Title) + '）' : '') + '</span>';
    } else {
      if(!conn.degradedReason){
        els.status.className='remote-status';
        els.status.innerHTML='<span class="rs-badge">SSH</span><span class="rs-text">SFTP 文件访问 · 已验证主机身份</span>';
        return;
      }
      els.status.className = 'remote-status is-warn';
      els.status.innerHTML =
        '<span class="rs-badge">SFTP</span>' +
        '<details><summary>已回退到 SFTP，文件与终端仍可用</summary>' +
        '<div>'+esc(conn.degradedReason)+'</div></details>';
    }
  }

  let rows=[],rowOwner=null,rowHeight=30,rangeKey='',rowFrame=0;
  function scheduleRows(){
    if(rowFrame || rows.length<=200)return;
    rowFrame=requestAnimationFrame(()=>{rowFrame=0;drawRows();});
  }
  function drawRows(){
    const conn=state.conn,tree=els.tree;
    if(!conn || !rows.length || rowOwner!==conn)return;
    const large=rows.length>200;
    if(large){
      const size=Math.max(30,Math.ceil((parseFloat(getComputedStyle(tree).fontSize)||13)*1.45)+10)+(SF.panelOptions?.step('remote')||0);
      if(rowHeight!==size)tree.scrollTop=tree.scrollTop*size/rowHeight;
      rowHeight=size;
      tree.style.setProperty('--remote-row-height',rowHeight+'px');
      conn.scroll=tree.scrollTop;
    }
    const start=large?Math.max(0,Math.floor(tree.scrollTop/rowHeight)-10):0;
    const end=large?Math.min(rows.length,start+Math.ceil((tree.clientHeight||560)/rowHeight)+21):rows.length;
    const key=[start,end,rowHeight,conn.cursor].join('-');
    if(key===rangeKey)return;
    rangeKey=key;
    const spacer=n=>n?'<div role="presentation" style="height:'+(n*rowHeight)+'px"></div>':'';
    tree.innerHTML=spacer(start)+rows.slice(start,end).map((entry,i)=>{
      const index=start+i;
      var icon = entry.isDir ? '▤' : (isText(entry.name) ? '≡' : '·');
      return '<div class="remote-row' + (entry.isDir ? ' is-dir' : '') + '"' +
        ' id="remote-item-'+index+'" role="option" aria-selected="'+(conn.cursor===index)+'"'+
        ' aria-posinset="'+(index+1)+'" aria-setsize="'+rows.length+'"'+
        ' data-path="' + esc(entry.path) + '" data-name="' + esc(entry.name) + '"' +
        ' data-dir="' + (entry.isDir ? '1' : '0') + '">' +
        '<span class="remote-icon">' + icon + '</span>' +
        '<span class="remote-name" title="' + esc(entry.path) + '">' + esc(entry.name) + '</span>' +
        '<span class="remote-size">' + (entry.isDir ? '目录' : fmtSize(entry.size)) + '</span>' +
        '<button class="remote-dl" type="button" title="下载到本地">⤓</button>' +
      '</div>';
    }).join('')+spacer(rows.length-end);
    if(conn.cursor>=start && conn.cursor<end)tree.setAttribute('aria-activedescendant','remote-item-'+conn.cursor);
    else tree.removeAttribute('aria-activedescendant');
  }
  function treeKey(event){
    const conn=state.conn;
    if(!active(conn)||!rows.length||event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return;
    const i=conn.cursor, entry=rows[i], page=Math.max(1,Math.floor(els.tree.clientHeight/rowHeight)-1);
    const moves={ArrowDown:i+1,ArrowUp:i-1,PageUp:i-page,PageDown:i+page,Home:0,End:rows.length-1};
    if(event.key==='Enter'&&entry){
      event.preventDefault();
      if(event.shiftKey)downloadEntry(entry);
      else if(entry.isDir)loadDir(entry.path);
      else openRemote(entry);
      return;
    }
    if(!Object.hasOwn(moves,event.key))return;
    event.preventDefault();
    conn.cursor=Math.max(0,Math.min(rows.length-1,moves[event.key]));
    if(rows.length>200){
      const top=conn.cursor*rowHeight,tree=els.tree;
      if(top<tree.scrollTop)tree.scrollTop=top;
      else if(top+rowHeight+4>tree.scrollTop+tree.clientHeight)tree.scrollTop=top+rowHeight+4-tree.clientHeight;
    }
    drawRows();
    $('remote-item-'+conn.cursor)?.scrollIntoView?.({block:'nearest'});
  }
  function renderTree(){
    const conn=state.conn,tree=els.tree;
    if(!conn)return;
    const query=(conn.filter||'').trim().toLowerCase();
    els.filter.hidden=state.entries.length<20 && !query;
    els.filter.value=conn.filter||'';
    tree.setAttribute('aria-busy',String(!!state.loading));
    tree.removeAttribute('aria-activedescendant');
    rows=query?state.entries.filter(e=>e.name.toLowerCase().includes(query)):state.entries;
    rowOwner=conn;
    rangeKey='';
    tree.classList.toggle('is-large',rows.length>200);
    if(!rows.length){
      tree.innerHTML='<div class="tree-empty">'+(state.loading?'正在读取远端目录…':query?'没有匹配的文件':'空目录')+'</div>';
      return;
    }
    conn.cursor=Math.min(conn.cursor||0,rows.length-1);
    const scroll=conn.scroll||0;
    tree.scrollTop=0;
    drawRows();
    if(scroll && rows.length>200){tree.scrollTop=scroll;drawRows();}
  }

  function onProfileClick(event) {
    var row = event.target.closest('.remote-profile');
    if (!row) return;
    var profile = state.profiles.find(function (item) { return item.id === row.getAttribute('data-id'); });
    if (!profile) return;
    if (event.target.closest('[data-act="del"]')) {
      if (window.confirm('删除连接「' + (profile.name || profile.host) + '」？')) {
        api.sshProfileDelete(profile.id).then(function () {
          const linked=liveFor(profile);
          if(linked) { linked.auto=false; linked.saved=false; clearTimeout(linked.timer); }
          return loadProfiles();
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

  function onTreeClick(event) {
    var row = event.target.closest('.remote-row');
    if (!row) return;
    var entry = {
      path: row.getAttribute('data-path'),
      name: row.getAttribute('data-name'),
      is_dir: row.getAttribute('data-dir') === '1'
    };
    if (event.target.closest('.remote-dl')) {
      downloadEntry(entry);
      return;
    }
    if (entry.is_dir) loadDir(entry.path);
    else openRemote(entry);
  }

  async function gotoPath() {
    if (!state.conn) return;
    var path = els.cwd.value.trim();
    if (!path) return;
    await loadDir(path);
  }

  async function loadDir(path,conn=state.conn) {
    if(!active(conn))return;
    const epoch=++conn.loadEpoch;
    const same=()=>active(conn)&&epoch===conn.loadEpoch;
    conn.loading=true;
    if(conn===state.conn){state.loading=true;renderTree();}
    try {
      const list=conn.mode==='sftp'?await api.sshListDir(conn.sessionId,path):await api.remoteFsList(conn.sessionId,path);
      if(!same())return;
      conn.entries=(Array.isArray(list)?list:[]).map(entryOf);
      if(conn.cwd!==(path||conn.home)){conn.cursor=0;conn.scroll=0;conn.filter='';}
      conn.cwd=path||conn.home;
      conn.loaded=true;
      if(conn===state.conn){
        state.entries=conn.entries;state.cwd=conn.cwd;els.cwd.value=conn.cwd;
        if(state.error.startsWith('读取远端目录失败'))clearError();
      }
    } catch(err){
      if(!same())return;
      if(conn===state.conn){
        showError('读取远端目录失败 · '+errMsg(err));
        els.cwd.value=conn.cwd;
        SF.toast('读取远端目录失败 · '+errMsg(err));
      }
    } finally {
      if(same()){
        conn.loading=false;
        if(conn===state.conn){state.loading=false;renderTree();}
      }
    }
  }

  async function openRemote(entry) {
    if (!active(state.conn)) return;
    if (!isText(entry.name)) {
      SF.toast('该类型暂不支持在线编辑，可用右侧 ⤓ 下载后本地打开');
      return;
    }
    var conn = state.conn;
    try {
      SF.toast('正在读取 ' + entry.name + '…');
      // Both modes retain the authenticated SFTP channel. Editing on that
      // channel keeps the agent line framing limit out of the file path.
      const doc = await api.sshReadFile(conn.sessionId, entry.path);
      const bom=doc.content.startsWith('\uFEFF');
      const eol=doc.content.match(/\r\n|\r|\n/)?.[0]||'\n';
      const content=doc.content.slice(bom?1:0).replace(/\r\n?/g,'\n');
      if (!active(conn) || state.conn!==conn) return;
      await SF.appActions.openRemoteDoc({
        sessionId: conn.sessionId,
        remotePath: entry.path,
        mode: conn.mode,
        content, bom, eol, revision:doc.revision,
        mtime: doc.mtime, size: doc.size,
        label: conn.user + '@' + conn.host + ':' + entry.path
      });
    } catch (err) {
      SF.toast('打开失败：' + errMsg(err));
    }
  }

  async function downloadEntry(entry) {
    const conn=state.conn;
    if(!active(conn))return;
    var dir = null;
    try { dir = await api.pickFolder(); } catch (err) { dir = null; }
    if (!dir || !active(conn) || state.conn!==conn) return;
    try {
      SF.toast('正在下载 ' + (entry.name || baseName(entry.path)) + '…');
      var local = await api.sshDownload(conn.sessionId, entry.path, dir);
      SF.toast('已下载到 ' + local);
    } catch (err) {
      SF.toast('下载失败：' + errMsg(err));
    }
  }

  /* 拖拽 / Ctrl+V 粘贴文件 → 上传到远端当前目录（支持多文件）。 */
  function bindUploadDrop() {
    if (!els.panel) return;
    function hasFiles(event) {
      var dt = event.dataTransfer;
      if (!dt) return false;
      try {
        for (var i = 0; i < (dt.types || []).length; i += 1) {
          if (dt.types[i] === 'Files') return true;
        }
      } catch (err) {}
      return false;
    }
    ['dragenter', 'dragover'].forEach(function (evt) {
      els.panel.addEventListener(evt, function (event) {
        if (!state.conn || !hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        try { event.dataTransfer.dropEffect = 'copy'; } catch (err) {}
        els.panel.classList.add('is-dragging');
        if (els.dropHint) els.dropHint.classList.remove('hidden');
      });
    });
    els.panel.addEventListener('dragleave', function (event) {
      if (!state.conn) return;
      if (event.target === els.panel || !els.panel.contains(event.relatedTarget)) {
        els.panel.classList.remove('is-dragging');
        if (els.dropHint) els.dropHint.classList.add('hidden');
      }
    });
    els.panel.addEventListener('drop', function (event) {
      if (!state.conn) return;
      var files = filesFromTransfer(event.dataTransfer);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      els.panel.classList.remove('is-dragging');
      if (els.dropHint) els.dropHint.classList.add('hidden');
      uploadFileObjects(files);
    });
    els.panel.addEventListener('paste', function (event) {
      if (!state.conn) return;
      var files = [];
      var cd = event.clipboardData;
      if (cd && cd.items) {
        try {
          for (var i = 0; i < cd.items.length; i += 1) {
            var item = cd.items[i];
            if (item && item.kind === 'file') {
              var f = item.getAsFile();
              if (f && f.name) files.push(f);
            }
          }
        } catch (err) {}
      }
      if (!files.length && cd && cd.files && cd.files.length) {
        for (var j = 0; j < cd.files.length; j += 1) {
          if (cd.files[j] && cd.files[j].name) files.push(cd.files[j]);
        }
      }
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      uploadFileObjects(files);
    });
  }

  async function uploadFileObjects(files) {
    if (!active(state.conn) || !files || !files.length) return;
    if (state.uploading) { SF.toast('已有上传任务在进行，请稍候'); return; }
    var conn = state.conn;
    var dir = state.cwd || conn.home || '';
    state.uploading = true;
    var done = 0;
    try {
      for (var i = 0; i < files.length; i += 1) {
        var file = files[i];
        if (!file || !file.name) continue;
        var target = joinRemote(dir, file.name);
        SF.toast('正在上传 ' + file.name + '…');
        var b64 = await fileToBase64(file);
        if(!active(conn)) throw Error('连接已关闭');
        await api.sshUploadBytes(conn.sessionId, file.name, b64, target);
        done += 1;
      }
      SF.toast('已上传 ' + done + ' 个文件到 ' + dir);
      if (state.conn === conn) await loadDir(dir);
    } catch (err) {
      SF.toast('上传失败：' + errMsg(err));
    } finally {
      state.uploading = false;
    }
  }

  async function uploadFile() {
    const conn=state.conn, dir=state.cwd;
    if (!active(conn))return;
    var localPath = await pickLocalFile();
    if (!localPath || !active(conn) || state.conn!==conn || state.cwd!==dir) return;
    var target = joinRemote(dir || conn.home, baseName(localPath));
    try {
      SF.toast('正在上传 ' + baseName(localPath) + '…');
      var remote = await api.sshUpload(conn.sessionId, localPath, target);
      SF.toast('已上传到 ' + remote);
      if(state.conn===conn && state.cwd===dir) await loadDir(dir);
    } catch (err) {
      SF.toast('上传失败：' + errMsg(err));
    }
  }

  function pickLocalFile() {
    return new Promise(function (resolve) {
      try {
        if (window.__TAURI__ && window.__TAURI__.dialog && window.__TAURI__.dialog.open) {
          window.__TAURI__.dialog.open({
            multiple: false,
            directory: false,
            title: '选择要上传到远端的文件'
          }).then(function (picked) {
            if (Array.isArray(picked)) resolve(picked[0] || '');
            else resolve(picked || '');
          }).catch(function () { resolve(''); });
          return;
        }
      } catch (err) {}
      resolve('');
    });
  }

  /* ---------- 端口转发（本地监听在 Rust 侧，这里只做增删查与错误展示） ---------- */
  function clearForwardError() {
    if (!els.rfError) return;
    els.rfError.textContent = '';
    els.rfError.classList.add('hidden');
  }
  function showForwardError(message) {
    if (!els.rfError) return;
    els.rfError.textContent = str(message);
    els.rfError.classList.remove('hidden');
  }

  function renderForwards() {
    if (!els.rfList) return;
    if (!state.conn || state.conn.mode !== 'agent') {
      els.rfList.innerHTML = '';
      return;
    }
    if (!state.forwards.length) {
      els.rfList.innerHTML = '<div class="rf-empty">暂无转发规则</div>';
      return;
    }
    els.rfList.innerHTML = state.forwards.map(function (rule) {
      return '<div class="rf-row" data-rule-id="' + esc(rule.ruleId) + '">' +
        '<span class="rf-path" title="本地 127.0.0.1:' + esc(rule.localPort) + ' → ' + esc(rule.remoteHost) + ':' + esc(rule.remotePort) + '">' +
          '127.0.0.1:' + esc(rule.localPort) + ' → ' + esc(rule.remoteHost) + ':' + esc(rule.remotePort) +
        '</span>' +
        '<button class="rf-del" type="button" data-del="' + esc(rule.ruleId) + '" title="删除转发规则">×</button>' +
      '</div>';
    }).join('');
  }

  async function loadForwards() {
    if (!state.conn || state.conn.mode !== 'agent') {
      state.forwards = [];
      renderForwards();
      return;
    }
    var sessionId = state.conn.sessionId;
    try {
      var list = await api.remoteForwardList(sessionId);
      if (!state.conn || state.conn.sessionId !== sessionId) return;
      state.forwards = Array.isArray(list) ? list : [];
      clearForwardError();
    } catch (err) {
      if (!state.conn || state.conn.sessionId !== sessionId) return;
      state.forwards = [];
      showForwardError('读取端口转发失败：' + errMsg(err));
    }
    renderForwards();
  }

  async function addForward() {
    if (!state.conn || state.conn.mode !== 'agent') {
      showForwardError('端口转发仅在 Remote-SSH 模式下可用');
      return;
    }
    var rawLocal = str(els.rfLocal.value).trim();
    var localPort = rawLocal === '' ? 0 : parseInt(rawLocal, 10);
    if (!(localPort >= 0 && localPort <= 65535)) {
      showForwardError('本地端口需为 0-65535（0 表示由系统分配）');
      return;
    }
    var host = str(els.rfHost.value).trim() || '127.0.0.1';
    var remotePort = parseInt(str(els.rfPort.value), 10);
    if (!(remotePort >= 1 && remotePort <= 65535)) {
      showForwardError('远端端口需为 1-65535');
      return;
    }
    els.rfAdd.disabled = true;
    try {
      var added = await api.remoteForwardAdd(state.conn.sessionId, localPort, host, remotePort);
      clearForwardError();
      els.rfPort.value = '';
      await loadForwards();
      var actualPort = added && added.localPort ? added.localPort : localPort;
      SF.toast('已添加端口转发 127.0.0.1:' + actualPort + ' → ' + host + ':' + remotePort);
    } catch (err) {
      var message = '添加端口转发失败：' + errMsg(err);
      showForwardError(message);
      SF.toast(message);
    } finally {
      els.rfAdd.disabled = false;
    }
  }

  async function removeForward(ruleId) {
    if (!state.conn || state.conn.mode !== 'agent' || !ruleId) return;
    try {
      await api.remoteForwardRemove(state.conn.sessionId, ruleId);
      clearForwardError();
      await loadForwards();
      SF.toast('已删除端口转发');
    } catch (err) {
      var message = '删除端口转发失败：' + errMsg(err);
      showForwardError(message);
      SF.toast(message);
    }
  }

  function onForwardListClick(event) {
    var button = event.target.closest('[data-del]');
    if (!button) return;
    event.preventDefault();
    removeForward(button.getAttribute('data-del'));
  }

  function pickKeyFile() {
    try {
      if (window.__TAURI__ && window.__TAURI__.dialog && window.__TAURI__.dialog.open) {
        window.__TAURI__.dialog.open({
          multiple: false,
          directory: false,
          title: '选择 OpenSSH 私钥文件'
        }).then(function (picked) {
          if (Array.isArray(picked)) picked = picked[0];
          if (picked) $('remote-key').value = picked;
        }).catch(function () {});
      }
    } catch (err) {}
  }

  function openProfileDialog(profile) {
    state.editing = profile || null;
    $('remote-name').value = profile ? (profile.name || '') : '';
    $('remote-host').value = profile ? profile.host : '';
    $('remote-port').value = profile ? profile.port : 22;
    $('remote-user').value = profile ? profile.user : '';
    $('remote-auth-kind').value = profile ? profile.auth : 'password';
    $('remote-key').value = profile ? (profile.keyPath || '') : '';
    $('remote-password').value = '';
    $('remote-passphrase').value = '';
    $('remote-save-profile').checked = true;
    $('remote-remember').checked=false;
    $('remote-sftp-only').checked=!!profile?.sftpOnly;
    $('remote-use-x11').checked=!!profile?.x11;
    $('remote-shell').checked=profile?.openShell!==false;
    $('remote-use-x11').disabled=$('remote-sftp-only').checked;
    syncAuthFields();
    $('remote-dialog').classList.remove('hidden');
    setTimeout(function () { $('remote-host').focus(); }, 30);
  }

  function syncAuthFields() {
    var isKey = $('remote-auth-kind').value === 'key';
    $('remote-key-row').classList.toggle('hidden', !isKey);
    $('remote-password-row').classList.toggle('hidden', isKey);
    $('remote-passphrase-row').classList.toggle('hidden', !isKey);
  }

  async function dialogConnect() {
    var profile = {
      id: state.editing ? state.editing.id : '',
      name: $('remote-name').value.trim(),
      host: $('remote-host').value.trim(),
      port: parseInt($('remote-port').value, 10) || 22,
      user: $('remote-user').value.trim(),
      auth: $('remote-auth-kind').value,
      keyPath: $('remote-key').value.trim(),
      x11: !$('remote-sftp-only').checked && $('remote-use-x11').checked,
      sftpOnly:$('remote-sftp-only').checked,
      openShell:$('remote-shell').checked
    };
    if (!profile.host) { SF.toast('请填写主机地址'); return; }
    if (!profile.user) { SF.toast('请填写用户名'); return; }
    if (!profile.name) profile.name = profile.user + '@' + profile.host;
    var opts = {
      password: profile.auth === 'key' ? '' : $('remote-password').value,
      passphrase: profile.auth === 'key' ? $('remote-passphrase').value : '',
      remember: $('remote-remember').checked,
      openShell:profile.openShell
    };
    eraseFields();
    if ($('remote-save-profile').checked) {
      try {
        profile = await api.sshProfileSave(profile);
        state.editing = profile;
        await loadProfiles();
      } catch (err) {
        SF.toast('保存连接失败：' + errMsg(err));
        return;
      }
    }
    $('remote-dialog').classList.add('hidden');
    if (!opts.password && profile.auth!=='key') return connectProfile(profile);
    await connect(profile, opts);
  }

  function profileOf(item) {
    // Pick public fields explicitly. Do not allow a prompt secret to
    // hitch a ride in history, reconnect state, logs or UI diagnostics.
    const auth=item.auth==='key'?'key':'password';
    return {id:str(item.id),name:str(item.name),host:str(item.host).trim(),
      user:str(item.user).trim(),port:Number(item.port)||22,auth,
      keyPath:auth==='key'?str(item.keyPath).trim():'',
      x11:!!item.x11,sftpOnly:!!item.sftpOnly,openShell:item.openShell!==false};
  }

  async function connectHistory(item) {
    const profile=profileOf(state.profiles.find(p=>historyKeyOf(p)===historyKeyOf(item)) ||
      {...item,auth:item.keyPath?'key':'password',sftpOnly:true});
    if(!profile.user){openProfileDialog(profile);return;}
    const conn=liveFor(profile);
    if(active(conn)){
      choose(conn);
      return SF.terminal?.openRemote(conn.sessionId);
    }
    return connectProfile(profile,conn,item.cwd);
  }

  async function connectProfile(input,target,dir) {
    const profile=profileOf(input);
    target=target||liveFor(profile);
    if(active(target)) {choose(target);return target;}
    if(attempts.has(routeKey(profile)))return;
    if(target)clearTimeout(target.timer);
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
    els.authRemember.checked=false;
    els.authRemember.disabled=info?.supported===false;
    $('remote-auth-shell').checked=profile.openShell;
    const note=$('remote-auth-note');
    note.textContent=info?.message || (info?.legacy?'旧版凭据未绑定主机指纹，请重新输入。勾选记住后将替换旧记录。':info?.supported===false?'当前系统不支持本地凭据保护，认证信息仅用于本次连接。':'');
    note.hidden=!note.textContent;
    $('remote-auth-dialog').classList.remove('hidden');
    $(isKey?'remote-auth-passphrase':'remote-auth-pass').focus();
  }

  function requestOf(profile,opts={}) {
    return {
      profileId:profile.id||'',host:profile.host,port:Number(profile.port)||22,user:profile.user,
      auth:profile.auth||'password',keyPath:profile.keyPath||'',
      password:opts.password||'',keyPassphrase:opts.passphrase||'',
      remember:!!opts.remember,useSaved:!!opts.useSaved,approvedHostKey:opts.approvedHostKey||'',
      x11:!!profile.x11 && !profile.sftpOnly,sftpOnly:!!profile.sftpOnly
    };
  }

  function confirmIdentity(message,profile,opts) {
    const unknown=message.match(/^HOST_KEY_UNKNOWN\|([^|]+)\|/);
    if(unknown && !opts.automatic && !opts.useSaved && !opts.approvedHostKey) {
      cancelTrust();
      state.pendingProfile=profile;
      state.pendingOpts={...opts,approvedHostKey:unknown[1]};
      $('remote-trust-text').textContent='首次连接 '+profile.user+'@'+profile.host+':'+profile.port+'。请通过可信渠道核对服务器 SHA256 指纹，确认一致后再继续。';
      $('remote-trust-fp').textContent=unknown[1];
      $('remote-trust').classList.remove('hidden');
      $('remote-trust-cancel').focus();
      return true;
    }
    const mismatch=message.match(/^HOST_KEY_MISMATCH\|([^|]+)\|([^|]+)\|/);
    if(mismatch) {
      window.alert('已阻止连接，服务器主机密钥与已确认指纹不同。请联系主机管理员核对。\n\n原指纹 '+mismatch[1]+'\n新指纹 '+mismatch[2]);
      return true;
    }
    return false;
  }

  function scheduleRecovery(conn) {
    clearTimeout(conn.timer);
    if(!conn.auto || !conn.saved || active(conn) || conn.closing || sessions.get(conn.sessionId)!==conn)return;
    const ms=[1500,4000,10000][conn.tries];
    if (!ms) {
      conn.disconnectReason='三次重试均未成功，请检查网络后手动重连';
      if(state.conn===conn)renderStatus();
      return;
    }
    conn.disconnectReason='将在 '+(ms/1000)+' 秒后尝试重连（'+(conn.tries+1)+'/3）';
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
    return {connected:active(conn),sessionId:conn.sessionId,mode:conn.mode,host:conn.host,
      label:conn.user+'@'+conn.host,status:conn.status};
  }

  async function connect(input,opts={}) {
    const profile=profileOf(input);
    const key=routeKey(profile),target=opts.target||liveFor(profile);
    if(attempts.has(key))return;
    if(active(target)){ choose(target);return target; }
    if(target && (target.closing || sessions.get(target.sessionId)!==target))return;
    clearTimeout(target?.timer);
    const title=profile.user+'@'+profile.host+':'+profile.port;
    const ticket={target,label:(target?'正在重连 ':'正在验证 ')+title};
    attempts.set(key,ticket);
    updateProgress();
    if(!opts.automatic)clearError();
    const request=requestOf(profile,opts);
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
      if(ticket.cancelled)return;
      const message=errMsg(err);
      const auth=/HOST_KEY_|认证失败|公钥|私钥|凭据|指纹|DPAPI|密码|口令|身份验证/.test(message);
      if(target && auth) {target.auto=false;target.disconnectReason='请核对主机身份和凭据后手动重连';render();}
      if(confirmIdentity(message,profile,opts))return;
      if(opts.automatic && target && !auth) {scheduleRecovery(target);return;}
      if(opts.useSaved && auth && !opts.automatic && !message.includes('HOST_KEY_')) {
        connectViaPrompt(profile,target,{message:'上次凭据不可用，请重新输入。本次成功并勾选记住后才会替换。'},opts.cwd);
      }
      showError('连接失败 · '+title+' · '+message);
      SF.toast('连接失败 · '+message);
      return;
    } finally {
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
      auto:!!target?.auto,tries:0,entries:[],forwards:[],loadEpoch:0,
      degradedReason:reason,cwd:target?.cwd||opts.cwd||result.home||''
    };
    const foreground=!opts.automatic || !state.conn || state.conn===target;
    if(target) sessions.delete(target.sessionId);
    sessions.set(conn.sessionId,conn);
    if(target) SF.appActions?.restoreRemoteSession?.(target.sessionId,conn.sessionId,conn.mode);
    if(foreground)choose(conn); else render();
    recordSshHistory({...profile,cwd:conn.cwd});
    if(result.credentialWarning)showError('已连接，无法保存凭据 · '+result.credentialWarning);
    const shell=async()=>{
      let restored=0;
      if(target && SF.terminal?.restoreSession)restored=await SF.terminal.restoreSession(target.sessionId,conn.sessionId,mode);
      if(!restored && opts.openShell!==false && profile.openShell && active(conn) && foreground)await SF.terminal?.openRemote?.(conn.sessionId);
    };
    const results=await Promise.allSettled([loadDir(conn.cwd,conn),mode==='agent'&&foreground?loadForwards():null,shell()]);
    if(!active(conn))return;
    if(results[2].status==='rejected')SF.toast('终端未打开，仍可访问远端文件');
    if(!foreground || !els.session.getClientRects().length)SF.toast((target?'已重连 ':'已连接 ')+title+(mode==='sftp'?' · SFTP':' · Remote-SSH'));
    return conn;
  }

  async function disconnect() {
    const conn=state.conn;
    if(!conn || conn.closing)return;
    if(!(await SF.appActions.closeRemoteSession(conn.sessionId)))return;
    conn.closing=true;
    clearTimeout(conn.timer);
    const attempt=attempts.get(routeKey(conn.profile));
    if(attempt)attempt.cancelled=true;
    sessions.delete(conn.sessionId);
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
    connectProfile: connectProfile,
    uploadFiles: uploadFileObjects,
    currentMode: function () { return state.conn ? state.conn.mode : ''; },
    currentSessionId: function () { return state.conn ? state.conn.sessionId : ''; },
    sessionInfo,
    listSessions:()=>Array.from(sessions.keys(),sessionInfo),
    selectSession:id=>{ if(sessions.has(id))choose(sessions.get(id)); }
  };
})();
