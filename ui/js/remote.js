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
  /* `remote-status` 订阅状态：与 terminal.js 的 `remote-term` 订阅同构（无 __TAURI__ 时静默降级）。
     `quiet` 在主动断开/重连期间置位——那时后端同样会发 disconnected，不能当成「意外断开」。 */
  var statusLink = { bound: false, unlisten: null, quiet: false };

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

  /* ---------- base64 <-> UTF-8 文本（remote_fs_read/write 的 content 为 base64） ---------- */
  function b64ToBytes(b64) {
    var s = str(b64);
    if (!s) return new Uint8Array(0);
    var bin = '';
    try { bin = window.atob(s); } catch (err) { bin = ''; }
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  function decodeText(b64) {
    var bytes = b64ToBytes(b64);
    if (!bytes.length) return '';
    try {
      if (typeof window.TextDecoder === 'function') return new window.TextDecoder('utf-8').decode(bytes);
    } catch (err) {}
    var text = '';
    for (var i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
    try { return decodeURIComponent(escape(text)); } catch (err2) { return text; }
  }
  function encodeText(value) {
    var text = str(value);
    var bytes = null;
    try {
      if (typeof window.TextEncoder === 'function') bytes = new window.TextEncoder().encode(text);
    } catch (err) {}
    if (!bytes) {
      var escaped = unescape(encodeURIComponent(text));
      bytes = new Uint8Array(escaped.length);
      for (var i = 0; i < escaped.length; i += 1) bytes[i] = escaped.charCodeAt(i);
    }
    var bin = '';
    var CHUNK = 0x8000;
    for (var j = 0; j < bytes.length; j += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(j, j + CHUNK));
    }
    return window.btoa(bin);
  }

  /* ---------- 本机 SSH 历史 / 凭据键 / 文件拖拽上传辅助 ---------- */
  function hostSecretKey(spec, kind) {
    var host = str(spec && spec.host).trim().toLowerCase();
    var user = str(spec && spec.user);
    var port = Number(spec && spec.port) || 22;
    return 'ssh:' + user + '@' + host + ':' + port + ':' + (kind === 'passphrase' ? 'passphrase' : 'password');
  }
  function profileSecretKey(profile, kind) {
    return 'profile:' + str(profile && profile.id) + ':' + (kind === 'passphrase' ? 'passphrase' : 'password');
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
    $('remote-cancel').addEventListener('click', function () { $('remote-dialog').classList.add('hidden'); });
    $('remote-connect').addEventListener('click', dialogConnect);
    $('remote-auth-kind').addEventListener('change', syncAuthFields);
    $('remote-key-pick').addEventListener('click', pickKeyFile);
  }

  function bindAuthDialog() {
    $('remote-auth-cancel').addEventListener('click', function () { $('remote-auth-dialog').classList.add('hidden'); });
    $('remote-auth-ok').addEventListener('click', function () {
      var profile = state.authProfile;
      if (!profile) return;
      var isKey = profile.auth === 'key';
      var opts = {
        password: isKey ? '' : $('remote-auth-pass').value,
        passphrase: isKey ? $('remote-auth-passphrase').value : '',
        remember: !els.authRemember || !!els.authRemember.checked
      };
      $('remote-auth-dialog').classList.add('hidden');
      connect(profile, opts);
    });
    $('remote-auth-pass').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); $('remote-auth-ok').click(); }
    });
    $('remote-auth-passphrase').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); $('remote-auth-ok').click(); }
    });
  }

  function bindTrustDialog() {
    $('remote-trust-cancel').addEventListener('click', function () { $('remote-trust').classList.add('hidden'); });
    $('remote-trust-ok').addEventListener('click', function () {
      var profile = state.pendingProfile;
      var opts = state.pendingOpts || {};
      $('remote-trust').classList.add('hidden');
      if (!profile) return;
      connect(profile, Object.assign({}, opts, { acceptUnknown: true }));
    });
  }

  /* ---------- remote-status 事件（设计契约 §4） ---------- */
  function closeSessionTerminals(sessionId) {
    if (!sessionId) return;
    if (!SF.terminal || typeof SF.terminal.closeSession !== 'function') return;
    try {
      var pending = SF.terminal.closeSession(sessionId);
      if (pending && typeof pending.catch === 'function') pending.catch(function () {});
    } catch (err) {}
  }

  /* 后端在远端 server 进程消失 / 连接被回收时发 `{sessionId, state:'disconnected', reason?}`。
     载荷键名 state 与 status 都接受：Rust 侧 serde 重命名后发 state，接口文档里写作 status。 */
  function handleRemoteStatus(event) {
    var payload = event && event.payload !== undefined ? event.payload : event;
    if (!payload || typeof payload !== 'object') return;
    var sessionId = str(payload.sessionId);
    var next = str(payload.state || payload.status);
    if (next !== 'disconnected') return;
    /* 同一个会话可能重复上报：先把该会话的终端标签收干净（closeSession 本身幂等）。 */
    closeSessionTerminals(sessionId);
    var conn = state.conn;
    /* SFTP 降级会话不产生该事件，不能被误判成断开。 */
    if (!conn || conn.mode !== 'agent') return;
    if (conn.status === 'disconnected') return;
    if (statusLink.quiet) return;
    /* 面板同一时间只维护一个远端会话（connect() 先关旧再开新），所以一条 disconnected
       就是「本面板的远端连接没了」，不再按 id 过滤：后端在会话被回收后重连、或事件比
       reconnect 晚到时，id 可能对不上，此时仍应以断线为准（重复事件由上面的状态位挡掉）。 */
    conn.status = 'disconnected';
    conn.disconnectReason = str(payload.reason);
    render();
    SF.toast('远端连接已断开：终端标签已关闭，可在连接列表重新连接');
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
    if (state.conn) await loadDir(state.cwd || state.conn.home);
    else await loadProfiles();
  }

  async function loadProfiles() {
    try {
      var list = await api.sshProfileList();
      state.profiles = Array.isArray(list) ? list : [];
    } catch (err) {
      state.profiles = [];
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

  function render() {
    if (!els.panel) return;
    var connected = !!state.conn;
    /* 断线后会话卡片继续显示「已断开」，同时把连接列表放回来，用户可直接点一条重连。 */
    var live = connected && state.conn.status !== 'disconnected';
    els.session.classList.toggle('hidden', !connected);
    els.list.classList.toggle('hidden', live);
    if (els.history) els.history.classList.toggle('hidden', connected);
    els.empty.classList.toggle('hidden', connected || state.profiles.length > 0);
    if (connected) renderSession();
    else renderProfiles();
    if (els.error) els.error.classList.toggle('hidden', !state.error);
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
    if (state.conn) { els.history.classList.add('hidden'); return; }
    els.history.classList.remove('hidden');
    els.history.innerHTML = '<div class="remote-history-title">SSH 历史 <small>点击自动打开终端并登录</small></div>' +
      state.history.map(function (item) {
        var label = item.user ? item.user + '@' + item.host : item.host;
        var tail = item.user + '@' + item.host + ':' + item.port;
        return '<div class="remote-history-row" data-key="' + esc(item.key) + '">' +
          '<button class="remote-history-main" type="button" title="自动打开终端并连接 ' + esc(label) + '">' +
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
    if (!SF.terminal || typeof SF.terminal.openSsh !== 'function') {
      SF.toast('终端模块未加载，无法自动打开 SSH 终端');
      return;
    }
    SF.terminal.openSsh({
      host: item.host,
      port: Number(item.port) || 22,
      user: item.user || '',
      keyPath: item.keyPath || '',
      cwd: item.cwd || state.cwd || '',
      label: item.user ? item.user + '@' + item.host : item.host,
      secretKey: hostSecretKey(item, 'password'),
      passphraseKey: hostSecretKey(item, 'passphrase')
    }).catch(function (err) {
      SF.toast('自动打开 SSH 终端失败：' + errMsg(err));
    });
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

  /* 终端按钮与端口转发小节只在 Remote-SSH（agent）模式、且连接仍然存活时可用。 */
  function renderSessionExtras() {
    var conn = state.conn;
    if (!conn) return;
    var agent = conn.mode === 'agent' && conn.status !== 'disconnected';
    if (els.terminalBtn) els.terminalBtn.classList.toggle('hidden', !agent);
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
        '，终端标签已关闭；可从下方连接列表重新连接</span>';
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
        else if (x11.state === 'denied') x11Text = ' · X11 被拒';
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
      els.status.className = 'remote-status is-warn';
      els.status.innerHTML =
        '<span class="rs-badge">SFTP</span>' +
        '<span class="rs-text" title="' + esc(conn.degradedReason || '') + '">server 不可用，已降级为 SFTP：' +
        esc(conn.degradedReason || '未知原因') + '</span>';
    }
  }

  function renderTree() {
    if (state.loading) {
      els.tree.innerHTML = '<div class="tree-empty">正在读取远端目录…</div>';
      return;
    }
    if (!state.entries.length) {
      els.tree.innerHTML = '<div class="tree-empty">空目录</div>';
      return;
    }
    els.tree.innerHTML = state.entries.map(function (entry) {
      var icon = entry.isDir ? '▤' : (isText(entry.name) ? '≡' : '·');
      return '<div class="remote-row' + (entry.isDir ? ' is-dir' : '') + '"' +
        ' data-path="' + esc(entry.path) + '" data-name="' + esc(entry.name) + '"' +
        ' data-dir="' + (entry.isDir ? '1' : '0') + '">' +
        '<span class="remote-icon">' + icon + '</span>' +
        '<span class="remote-name" title="' + esc(entry.path) + '">' + esc(entry.name) + '</span>' +
        '<span class="remote-size">' + (entry.isDir ? '目录' : fmtSize(entry.size)) + '</span>' +
        '<button class="remote-dl" type="button" title="下载到本地">⤓</button>' +
      '</div>';
    }).join('');
  }

  function onProfileClick(event) {
    var row = event.target.closest('.remote-profile');
    if (!row) return;
    var profile = state.profiles.find(function (item) { return item.id === row.getAttribute('data-id'); });
    if (!profile) return;
    if (event.target.closest('[data-act="del"]')) {
      if (window.confirm('删除连接「' + (profile.name || profile.host) + '」？')) {
        api.sshProfileDelete(profile.id).then(function () {
          if (api && typeof api.sshSecretDelete === 'function') {
            try { Promise.resolve(api.sshSecretDelete(profileSecretKey(profile, 'password'))).catch(function () {}); } catch (err) {}
            try { Promise.resolve(api.sshSecretDelete(profileSecretKey(profile, 'passphrase'))).catch(function () {}); } catch (err) {}
          }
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

  async function loadDir(path) {
    if (!state.conn) return;
    state.loading = true;
    renderTree();
    try {
      var list;
      if (state.conn.mode === 'sftp') {
        list = await api.sshListDir(state.conn.sessionId, path);
      } else {
        list = await api.remoteFsList(state.conn.sessionId, path);
      }
      state.entries = (Array.isArray(list) ? list : []).map(entryOf);
      state.cwd = path || state.conn.home;
      els.cwd.value = state.cwd;
      if (state.conn.mode === 'agent') clearError();
    } catch (err) {
      state.entries = [];
      var message = '读取远端目录失败：' + errMsg(err);
      showError(message);
      SF.toast(message);
    } finally {
      state.loading = false;
      renderTree();
    }
  }

  async function openRemote(entry) {
    if (!state.conn) return;
    if (!isText(entry.name)) {
      SF.toast('该类型暂不支持在线编辑，可用右侧 ⤓ 下载后本地打开');
      return;
    }
    var conn = state.conn;
    try {
      SF.toast('正在读取 ' + entry.name + '…');
      var content;
      var mtime;
      var size;
      if (conn.mode === 'sftp') {
        var doc = await api.sshReadFile(conn.sessionId, entry.path);
        content = doc.content;
        mtime = doc.mtime;
        size = doc.size;
      } else {
        var read = await api.remoteFsRead(conn.sessionId, entry.path);
        content = decodeText(read.content);
        mtime = read.mtime;
        size = read.size;
      }
      await SF.appActions.openRemoteDoc({
        sessionId: conn.sessionId,
        remotePath: entry.path,
        mode: conn.mode,
        content: content,
        mtime: mtime,
        size: size,
        label: conn.user + '@' + conn.host + ':' + entry.path
      });
    } catch (err) {
      SF.toast('打开失败：' + errMsg(err));
    }
  }

  async function downloadEntry(entry) {
    if (!state.conn) return;
    var dir = null;
    try { dir = await api.pickFolder(); } catch (err) { dir = null; }
    if (!dir) return;
    try {
      SF.toast('正在下载 ' + (entry.name || baseName(entry.path)) + '…');
      var local = await api.sshDownload(state.conn.sessionId, entry.path, dir);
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
    if (!state.conn || !files || !files.length) return;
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
        if (conn.mode === 'sftp') {
          await api.sshUploadBytes(conn.sessionId, file.name, b64, target);
        } else {
          try {
            await api.remoteFsWrite(conn.sessionId, target, b64, 0, 0, true);
          } catch (err) {
            /* agent 上传失败时退回同一连接上的 SFTP 写文件。 */
            await api.sshUploadBytes(conn.sessionId, file.name, b64, target);
          }
        }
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
    if (!state.conn) return;
    var localPath = await pickLocalFile();
    if (!localPath) return;
    var target = joinRemote(state.cwd || state.conn.home, baseName(localPath));
    try {
      SF.toast('正在上传 ' + baseName(localPath) + '…');
      var remote = await api.sshUpload(state.conn.sessionId, localPath, target);
      SF.toast('已上传到 ' + remote);
      await loadDir(state.cwd);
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
    $('remote-save-profile').checked = !!profile;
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
      keyPath: $('remote-key').value.trim()
    };
    if (!profile.host) { SF.toast('请填写主机地址'); return; }
    if (!profile.user) { SF.toast('请填写用户名'); return; }
    if (!profile.name) profile.name = profile.user + '@' + profile.host;
    var opts = {
      password: profile.auth === 'key' ? '' : $('remote-password').value,
      passphrase: profile.auth === 'key' ? $('remote-passphrase').value : '',
      remember: $('remote-save-profile').checked
    };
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
    await connect(profile, opts);
  }

  /* 点击连接：有保存的密码/私钥口令就直接连，没有才弹认证框。 */
  async function connectProfile(profile) {
    var isKey = profile.auth === 'key';
    var saved = '';
    try {
      saved = str(await api.sshSecretGet(profileSecretKey(profile, isKey ? 'passphrase' : 'password')));
    } catch (err) { saved = ''; }
    if (saved) {
      var opts = { password: '', passphrase: '', remember: true };
      if (isKey) opts.passphrase = saved;
      else opts.password = saved;
      await connect(profile, opts);
      return;
    }
    connectViaPrompt(profile);
  }

  function connectViaPrompt(profile) {
    if (profile.auth === 'key') {
      if (!profile.keyPath) { openProfileDialog(profile); return; }
      state.authProfile = profile;
      $('remote-auth-title').textContent = '私钥口令 · ' + profile.user + '@' + profile.host;
      $('remote-auth-pass-row').classList.add('hidden');
      $('remote-auth-passphrase-row').classList.remove('hidden');
      $('remote-auth-passphrase').value = '';
      $('remote-auth-dialog').classList.remove('hidden');
      setTimeout(function () { $('remote-auth-passphrase').focus(); }, 30);
      return;
    }
    state.authProfile = profile;
    $('remote-auth-title').textContent = '密码 · ' + profile.user + '@' + profile.host;
    $('remote-auth-pass-row').classList.remove('hidden');
    $('remote-auth-passphrase-row').classList.add('hidden');
    $('remote-auth-pass').value = '';
    $('remote-auth-dialog').classList.remove('hidden');
    setTimeout(function () { $('remote-auth-pass').focus(); }, 30);
  }

  function requestOf(profile, opts, acceptUnknown) {
    return {
      host: profile.host,
      port: Number(profile.port) || 22,
      user: profile.user,
      auth: profile.auth || 'password',
      keyPath: profile.keyPath || '',
      password: (opts && opts.password) || '',
      keyPassphrase: (opts && opts.passphrase) || '',
      acceptUnknownHostKey: !!acceptUnknown
    };
  }

  /* 主机指纹/密钥变化：返回 true 表示已处理（弹窗或 alert），不再走降级。 */
  function handleHostKeyError(message, profile, opts) {
    var unknown = message.match(/^HOST_KEY_UNKNOWN\|([^|]+)\|/);
    if (unknown) {
      state.pendingProfile = profile;
      state.pendingOpts = opts;
      $('remote-trust-text').textContent = '首次连接 ' + profile.user + '@' + profile.host + ':' + (Number(profile.port) || 22) + '。请核对服务器 SHA256 指纹：';
      $('remote-trust-fp').textContent = unknown[1];
      $('remote-trust').classList.remove('hidden');
      return true;
    }
    var mismatch = message.match(/^HOST_KEY_MISMATCH\|([^|]+)\|([^|]+)\|/);
    if (mismatch) {
      window.alert('已阻止连接：服务器主机密钥与上次记录不一致，可能存在中间人风险。\n\n上次记录：' + mismatch[1] + '\n本次返回：' + mismatch[2]);
      return true;
    }
    return false;
  }

  function connOf(profile, result, mode, reason) {
    return {
      mode: mode,
      status: 'connected',
      disconnectReason: '',
      sessionId: result.sessionId,
      home: result.home,
      serverVersion: result.serverVersion || '',
      platform: result.platform || '',
      arch: result.arch || '',
      host: profile.host,
      port: Number(profile.port) || 22,
      user: profile.user,
      name: profile.name || (profile.user + '@' + profile.host),
      auth: profile.auth || 'password',
      keyPath: profile.keyPath || '',
      fingerprint: result.hostFingerprint || '',
      degradedReason: reason || '',
      x11: result.x11 || null
    };
  }

  async function saveCredential(profile, opts) {
    if (!profile || !opts || !opts.remember) return;
    var isKey = profile.auth === 'key';
    var kind = isKey ? 'passphrase' : 'password';
    var secret = str(isKey ? opts.passphrase : opts.password);
    if (!secret) return;
    try {
      if (profile.id && api && typeof api.sshSecretSave === 'function') {
        await api.sshSecretSave(profileSecretKey(profile, kind), secret);
      }
      if (api && typeof api.sshSecretSave === 'function') {
        await api.sshSecretSave(hostSecretKey(profile, kind), secret);
      }
    } catch (err) {}
  }

  async function openSshTerminal(profile, opts) {
    if (!SF.terminal || typeof SF.terminal.openSsh !== 'function') return;
    try {
      await SF.terminal.openSsh({
        host: profile.host,
        port: Number(profile.port) || 22,
        user: profile.user || '',
        keyPath: profile.keyPath || '',
        password: str(opts && opts.password),
        passphrase: str(opts && opts.passphrase),
        cwd: state.cwd || (state.conn && state.conn.home) || '',
        label: profile.user ? profile.user + '@' + profile.host : profile.host,
        secretKey: hostSecretKey(profile, 'password'),
        passphraseKey: hostSecretKey(profile, 'passphrase')
      });
    } catch (err) {
      SF.toast('自动打开 SSH 终端失败：' + errMsg(err));
    }
  }

  async function afterConnected(profile, opts) {
    recordSshHistory(Object.assign({}, profile, { cwd: state.cwd || (state.conn && state.conn.home) || '' }));
    await saveCredential(profile, opts);
    await openSshTerminal(profile, opts);
  }

  async function connect(profile, opts) {
    opts = opts || {};
    if (state.conn) {
      /* 重连前先关旧会话：这段时间的 disconnected 事件不弹「意外断开」提示。 */
      statusLink.quiet = true;
      try {
        var closed = await SF.appActions.closeRemoteSession(state.conn.sessionId);
        if (!closed) return;
        if (SF.terminal && typeof SF.terminal.closeSession === 'function') {
          try { await SF.terminal.closeSession(state.conn.sessionId); } catch (err) {}
        }
        try {
          if (state.conn.mode === 'sftp') await api.sshDisconnect(state.conn.sessionId);
          else await api.remoteDisconnect(state.conn.sessionId);
        } catch (err) {}
        state.conn = null;
        state.entries = [];
        state.forwards = [];
        state.forwardsSessionId = '';
        clearForwardError();
      } finally {
        statusLink.quiet = false;
      }
    }
    clearError();
    SF.toast('正在连接 ' + profile.user + '@' + profile.host + '…');
    var request = requestOf(profile, opts, opts.acceptUnknown);
    var reason = '';
    try {
      if (typeof api.remoteConnect !== 'function') {
        throw new Error('当前后端未提供 Remote-SSH 命令');
      }
      var result = await api.remoteConnect(request);
      state.conn = connOf(profile, result, 'agent', '');
      state.cwd = result.home || '';
      state.entries = [];
      state.forwards = [];
      state.forwardsSessionId = result.sessionId || '';
      clearForwardError();
      await loadDir(state.cwd);
      render();
      await loadForwards();
      await afterConnected(profile, opts);
      var x11 = result.x11 || null;
      var x11Tail = '';
      if (x11 && x11.state === 'ok') x11Tail = ' · X11 已转发';
      else if (x11 && x11.state === 'denied') x11Tail = ' · X11 被远端拒绝（检查 sshd X11Forwarding）';
      else if (x11 && x11.state === 'off') x11Tail = ' · X11 未启用：本次远端终端没有 DISPLAY，重新连接前先确认 X Server 可启动';
      else if (x11 && x11.state === 'error') x11Tail = ' · X11 异常：' + (x11.detail || '检查本机 6000 端口');
      if (result.hostKeyNew) SF.toast('已记录服务器主机指纹（' + result.hostFingerprint + '）' + x11Tail);
      else SF.toast('已连接 ' + profile.user + '@' + profile.host + ' · server v' + (result.serverVersion || '?') + x11Tail);
      return;
    } catch (err) {
      reason = errMsg(err);
      if (handleHostKeyError(reason, profile, opts)) { render(); return; }
    }
    /* server 上传/启动/握手失败（或后端未提供 remote_* 命令）→ 降级 SFTP。 */
    try {
      var sftp = await api.sshConnect(requestOf(profile, opts, !!opts.acceptUnknown));
      state.conn = connOf(profile, sftp, 'sftp', reason);
      state.cwd = sftp.home || '';
      state.entries = [];
      state.forwards = [];
      state.forwardsSessionId = '';
      clearForwardError();
      await loadDir(state.cwd);
      render();
      showError('Remote-SSH 不可用：' + reason + '。已回退到 SFTP 模式（浏览/编辑/上传下载仍可用）。');
      SF.toast('server 不可用，已回退到 SFTP 模式');
      await afterConnected(profile, opts);
    } catch (err2) {
      var message = errMsg(err2);
      if (handleHostKeyError(message, profile, opts)) { render(); return; }
      state.conn = null;
      state.entries = [];
      state.cwd = '';
      render();
      showError('连接失败：' + message + (reason ? '\nRemote-SSH：' + reason : ''));
      SF.toast('连接失败：' + message);
    }
  }

  async function disconnect() {
    if (!state.conn) return;
    var conn = state.conn;
    /* 主动断开时后端仍会发一次 disconnected，这里置位避免重复提示与重复清理。 */
    statusLink.quiet = true;
    try {
      var closed = await SF.appActions.closeRemoteSession(conn.sessionId);
      if (!closed) return;
      if (SF.terminal && typeof SF.terminal.closeSession === 'function') {
        try { await SF.terminal.closeSession(conn.sessionId); } catch (err) {}
      }
      try {
        if (conn.mode === 'sftp') await api.sshDisconnect(conn.sessionId);
        else await api.remoteDisconnect(conn.sessionId);
      } catch (err) {}
      state.conn = null;
      state.entries = [];
      state.cwd = '';
      state.forwards = [];
      state.forwardsSessionId = '';
      clearForwardError();
      clearError();
      render();
      SF.toast('已断开远端连接');
    } finally {
      statusLink.quiet = false;
    }
  }

  /* 编辑器保存远端文档（app.js saveNow 调用）：
     - agent 模式：content → base64 → remote_fs_write(sessionId,path,content,baseMtime,baseSize,force)
     - SFTP 降级： ssh_write_file 明文
     冲突且未 force 时询问，用户取消返回 {cancelled:true}；覆盖时带 force=true 重试。 */
  async function saveDoc(remote, content, options) {
    options = options || {};
    if (!remote || !remote.sessionId || !remote.path) throw new Error('远端文件信息不完整');
    var mode = remote.mode === 'sftp' ? 'sftp' : 'agent';
    var text = str(content);
    var write = function (force) {
      if (mode === 'sftp') {
        return api.sshWriteFile(remote.sessionId, remote.path, text, remote.mtime, remote.size, !!force);
      }
      return api.remoteFsWrite(remote.sessionId, remote.path, encodeText(text), remote.mtime, remote.size, !!force);
    };
    var written = await write(!!options.force);
    if (written && written.conflict && !options.force) {
      var ask = typeof options.confirm === 'function'
        ? options.confirm
        : function () { return window.confirm('远端文件已被其他人修改。\n仍要用当前内容覆盖吗？'); };
      if (!ask()) return { cancelled: true, written: written };
      written = await write(true);
    }
    return { cancelled: false, written: written || { conflict: false } };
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
    hostSecretKey: hostSecretKey,
    profileSecretKey: profileSecretKey,
    connectProfile: connectProfile,
    uploadFiles: uploadFileObjects,
    currentMode: function () { return state.conn ? state.conn.mode : ''; },
    currentSessionId: function () { return state.conn ? state.conn.sessionId : ''; },
    sessionInfo: function () {
      if (!state.conn) return { connected: false, sessionId: '', mode: '', label: '' };
      return {
        connected: true,
        sessionId: state.conn.sessionId,
        mode: state.conn.mode,
        label: state.conn.user + '@' + state.conn.host
      };
    }
  };
})();
