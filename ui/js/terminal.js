/* Remote-SSH 底部终端面板（xterm.js）。
   - 每个终端对应 Rust 侧一个远端 PTY（remote_term_* 命令）；
   - 输出通过 `remote-term` 事件送达：{sessionId, termId, kind:"data"|"exit", data?|code?}；
   - data 为 base64，写入前解码为 Uint8Array（xterm 按 UTF-8 自行解码）；
   - 无终端时面板隐藏（不占布局）；主题跟随 <html data-theme>。 */
window.SF = window.SF || {};
window.SF.terminal = (function () {
  'use strict';
  var api = window.SF.api;
  var state = {
    terms: [],
    activeUid: '',
    seq: 0,
    ready: false,
    bound: false,
    themeObserver: null,
    fitTimer: 0,
    dock: 'bottom',
    floating: null
  };
  var els = {};
  var FONT_FAMILY = "'JetBrains Mono','Cascadia Code',Consolas,'Courier New',monospace";
  var FONT_SIZE = 13;

  function $(id) { return document.getElementById(id); }
  function esc(value) { return SF.escapeHtml(value == null ? '' : String(value)); }
  function str(value) { return value == null ? '' : String(value); }
  function errMsg(err) {
    if (err && err.message) return err.message;
    return str(err);
  }
  function toast(message) { if (SF.toast) SF.toast(message); }

  function b64ToBytes(b64) {
    var binary = '';
    try { binary = window.atob(str(b64)); } catch (err) { binary = ''; }
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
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
    var binary = '';
    var CHUNK = 0x8000;
    for (var j = 0; j < bytes.length; j += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(j, j + CHUNK));
    }
    return window.btoa(binary);
  }

  function cssVar(name, fallback) {
    try {
      var value = window.getComputedStyle(document.documentElement).getPropertyValue(name);
      value = str(value).trim();
      return value || fallback;
    } catch (err) {
      return fallback;
    }
  }

  function themeNow() {
    var name = document.documentElement.getAttribute('data-theme') || 'paper';
    var dark = name === 'dark';
    var paper = cssVar('--paper', dark ? '#141414' : '#fbf9f4');
    var ink = cssVar('--ink', dark ? '#ddd8ce' : '#1d1c19');
    return {
      background: paper,
      foreground: ink,
      cursor: cssVar('--accent', dark ? '#d08a5e' : '#6f1d1b'),
      cursorAccent: paper,
      selectionBackground: cssVar('--sel-bg', dark ? '#5b4626' : '#f1d39a'),
      black: dark ? '#2a2e35' : '#3a3630',
      red: cssVar('--term-red', dark ? '#e0a274' : '#8a3b26'),
      green: cssVar('--term-green', dark ? '#84c7a3' : '#2f6b4f'),
      yellow: cssVar('--term-ochre', dark ? '#d9b76a' : '#8a6a1f'),
      blue: cssVar('--term-blue', dark ? '#8fb8e8' : '#2f5d8a'),
      magenta: cssVar('--term-purple', dark ? '#c4a0e8' : '#6b3e8a'),
      cyan: cssVar('--term-slate', dark ? '#a8b4c2' : '#4f5f6e'),
      white: ink,
      brightBlack: cssVar('--ink-faint', dark ? '#7f7a71' : '#837d72'),
      brightRed: cssVar('--term-red', dark ? '#e0a274' : '#8a3b26'),
      brightGreen: cssVar('--term-green', dark ? '#84c7a3' : '#2f6b4f'),
      brightYellow: cssVar('--term-ochre', dark ? '#d9b76a' : '#8a6a1f'),
      brightBlue: cssVar('--term-blue', dark ? '#8fb8e8' : '#2f5d8a'),
      brightMagenta: cssVar('--term-purple', dark ? '#c4a0e8' : '#6b3e8a'),
      brightCyan: cssVar('--term-slate', dark ? '#a8b4c2' : '#4f5f6e'),
      brightWhite: ink
    };
  }

  function sessionOf() {
    if (!SF.remote || typeof SF.remote.sessionInfo !== 'function') return null;
    var session = SF.remote.sessionInfo();
    if (!session || !session.connected) return null;
    return session;
  }

  function showPanel() {
    if (!els.panel) return;
    els.panel.classList.remove('hidden');
    /* 停靠布局下终端是 dock 面板的一部分，不能再用 body.term-open 给 #main 加底部内边距（F-18）。 */
    var dockActive = !!(window.SF && SF.dock && SF.dock.isActive && SF.dock.isActive());
    if (document.body && state.dock === 'bottom' && !state.floating && !dockActive) {
      document.body.classList.add('term-open');
    }
  }

  function hidePanel() {
    if (!els.panel) return;
    els.panel.classList.add('hidden');
    if (document.body) document.body.classList.remove('term-open');
  }

  /* ---------- 停靠 / 浮动 / 高度拖拽 ---------- */
  function termHost() { return $('terminal-view-host'); }
  function applyTermHeight(px) {
    var h = Math.max(120, Math.min(window.innerHeight * 0.72, px));
    document.documentElement.style.setProperty('--term-h', Math.round(h) + 'px');
    return Math.round(h);
  }
  function syncDock() {
    if (window.SF && SF.dock && SF.dock.isActive && SF.dock.isActive()) return;
    var panel = els.panel || $('terminal-panel');
    if (!panel) return;
    var host = termHost();
    if (state.dock === 'left' && host) {
      if (panel.parentNode !== host) host.appendChild(panel);
      panel.classList.add('in-sidebar');
      panel.classList.toggle('hidden', !state.terms.length);
    } else {
      if (panel.parentNode !== document.body) document.body.appendChild(panel);
      panel.classList.remove('in-sidebar');
      if (!state.terms.length) panel.classList.add('hidden');
    }
    var empty = $('terminal-view-empty');
    if (empty) empty.classList.toggle('hidden', state.terms.length > 0);
    scheduleFit();
  }
  function setDock(mode) {
    state.dock = mode === 'left' ? 'left' : 'bottom';
    try { localStorage.setItem('sf-desk-term-dock', state.dock); } catch (err) {}
    syncDock();
  }
  function toggleDock() { setDock(state.dock === 'left' ? 'bottom' : 'left'); }
  /* 首次切到「终端」侧栏视图时自动停靠到侧栏；用户手动选过底部则尊重记忆。 */
  function ensureSideDock() {
    try { if (localStorage.getItem('sf-desk-term-dock')) return; } catch (err) { return; }
    setDock('left');
  }
  function activeTerm() {
    var entry = findTerm(state.activeUid);
    if (!entry && state.terms.length) entry = state.terms[state.terms.length - 1];
    return entry || null;
  }
  /* 浮动窗口：脱离 dock，可拖动标题、拉伸右下角；再次点击按钮收回 dock。 */
  function setFloating(on, rect) {
    var panel = els.panel;
    if (!panel) return;
    if (on) {
      panel.classList.add('floating');
      if (panel.parentNode !== document.body) document.body.appendChild(panel);
      panel.classList.remove('hidden');
      if (document.body) document.body.classList.remove('term-open');
      var r = rect || state.floating || { left: 120, top: 120, width: 760, height: 360 };
      panel.style.left = r.left + 'px';
      panel.style.top = r.top + 'px';
      panel.style.width = r.width + 'px';
      panel.style.height = r.height + 'px';
      state.floating = r;
      try { localStorage.setItem('sf-desk-term-float', JSON.stringify(r)); } catch (err) {}
    } else {
      panel.classList.remove('floating');
      panel.style.left = panel.style.top = panel.style.width = panel.style.height = '';
      state.floating = null;
      syncDock();
      showPanel();
    }
    scheduleFit();
  }
  function toggleFloating() { setFloating(!state.floating); }
  function initFloatingDrag() {
    var panel = els.panel;
    var head = panel && panel.querySelector('.terminal-head');
    if (!panel || !head) return;
    var drag = null;
    head.addEventListener('pointerdown', function (event) {
      if (!state.floating) return;
      if (event.target.closest('button')) return;
      var rect = panel.getBoundingClientRect();
      drag = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
      panel.classList.add('dragging');
      try { head.setPointerCapture(event.pointerId); } catch (err) {}
      event.preventDefault();
    });
    head.addEventListener('pointermove', function (event) {
      if (!drag) return;
      var left = Math.max(0, Math.min(window.innerWidth - 120, drag.left + event.clientX - drag.x));
      var top = Math.max(0, Math.min(window.innerHeight - 80, drag.top + event.clientY - drag.y));
      panel.style.left = Math.round(left) + 'px';
      panel.style.top = Math.round(top) + 'px';
      event.preventDefault();
    });
    var endDrag = function () {
      if (!drag) return;
      drag = null;
      panel.classList.remove('dragging');
      var rect = panel.getBoundingClientRect();
      state.floating = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      try { localStorage.setItem('sf-desk-term-float', JSON.stringify(state.floating)); } catch (err) {}
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    var grip = panel.querySelector('.terminal-resize-grip');
    var resizing = null;
    if (grip) {
      grip.addEventListener('pointerdown', function (event) {
        if (!state.floating) return;
        var rect = panel.getBoundingClientRect();
        resizing = { x: event.clientX, y: event.clientY, width: rect.width, height: rect.height };
        try { grip.setPointerCapture(event.pointerId); } catch (err) {}
        event.preventDefault();
        event.stopPropagation();
      });
      grip.addEventListener('pointermove', function (event) {
        if (!resizing) return;
        var width = Math.max(320, resizing.width + event.clientX - resizing.x);
        var height = Math.max(160, resizing.height + event.clientY - resizing.y);
        panel.style.width = Math.round(width) + 'px';
        panel.style.height = Math.round(height) + 'px';
        scheduleFit();
        event.preventDefault();
      });
      var endResize = function () {
        if (!resizing) return;
        resizing = null;
        var rect = panel.getBoundingClientRect();
        state.floating = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        try { localStorage.setItem('sf-desk-term-float', JSON.stringify(state.floating)); } catch (err) {}
        scheduleFit();
      };
      grip.addEventListener('pointerup', endResize);
      grip.addEventListener('pointercancel', endResize);
    }
  }
  function initDockResize() {
    var handle = $('terminal-resize');
    if (!handle || !els.panel) return;
    var drag = null;
    handle.addEventListener('pointerdown', function (event) {
      if (state.floating || state.dock === 'left') return;
      var rect = els.panel.getBoundingClientRect();
      drag = { y: event.clientY, height: rect.height || 220 };
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add('term-resizing');
      event.preventDefault();
    });
    handle.addEventListener('pointermove', function (event) {
      if (!drag) return;
      applyTermHeight(drag.height + (drag.y - event.clientY));
      scheduleFit();
      event.preventDefault();
    });
    var stop = function () {
      if (!drag) return;
      drag = null;
      document.body.classList.remove('term-resizing');
      var cur = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--term-h')) || 220;
      try { localStorage.setItem('sf-desk-term-h', String(Math.round(cur))); } catch (err) {}
      scheduleFit();
    };
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  /* 用等宽字体测量一个字符单元；容器不可见 / 无布局（测试环境）时退回默认 80×24。 */
  function measureCell(host) {
    var width = 8;
    var height = FONT_SIZE * 1.35;
    try {
      var probe = document.createElement('span');
      probe.textContent = 'WWWWWWWWWW';
      probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;' +
        'font:' + FONT_SIZE + 'px ' + FONT_FAMILY;
      (host || document.body).appendChild(probe);
      var rect = probe.getBoundingClientRect();
      (host || document.body).removeChild(probe);
      if (rect && rect.width > 0) width = rect.width / 10;
      if (rect && rect.height > 0) height = rect.height;
    } catch (err) {}
    return {
      width: width > 3 ? width : 8,
      height: height > 6 ? height : FONT_SIZE * 1.35
    };
  }

  function fitEntry(entry) {
    if (!entry || !entry.term) return;
    var host = els.body || document.body;
    var width = host && host.clientWidth ? host.clientWidth : 0;
    var height = host && host.clientHeight ? host.clientHeight : 0;
    var cell = measureCell(host);
    var cols = width > 0 ? Math.max(20, Math.floor((width - 12) / cell.width)) : 80;
    var rows = height > 0 ? Math.max(4, Math.floor((height - 8) / cell.height)) : 24;
    try { entry.term.resize(cols, rows); } catch (err) {}
  }

  function scheduleFit() {
    if (state.fitTimer) { window.clearTimeout(state.fitTimer); }
    state.fitTimer = window.setTimeout(function () {
      state.fitTimer = 0;
      state.terms.forEach(fitEntry);
    }, 60);
  }

  function findTerm(uid) {
    for (var i = 0; i < state.terms.length; i += 1) {
      if (state.terms[i].uid === uid) return state.terms[i];
    }
    return null;
  }
  function findTermByRemote(sessionId, termId) {
    for (var i = 0; i < state.terms.length; i += 1) {
      var item = state.terms[i];
      if (item.termId === termId && (!sessionId || item.sessionId === sessionId)) return item;
    }
    return null;
  }

  function renderTabs() {
    if (!els.tabs) return;
    els.tabs.innerHTML = state.terms.map(function (item) {
      return '<div class="terminal-tab' + (item.uid === state.activeUid ? ' active' : '') +
        (item.exited ? ' exited' : '') + '" data-uid="' + esc(item.uid) + '" role="tab"' +
        ' aria-selected="' + (item.uid === state.activeUid ? 'true' : 'false') + '"' +
        ' title="' + esc(item.label) + '">' +
        '<span class="tt-title">' + esc(item.label) + '</span>' +
        '<button class="tt-close" type="button" data-close="' + esc(item.uid) + '" title="关闭终端">×</button>' +
      '</div>';
    }).join('');
    state.terms.forEach(function (item) {
      if (!item.el) return;
      item.el.classList.toggle('active', item.uid === state.activeUid);
    });
  }

  function activate(uid) {
    var entry = findTerm(uid);
    if (!entry) return;
    state.activeUid = uid;
    renderTabs();
    try { if (entry.term && entry.term.focus) entry.term.focus(); } catch (err) {}
  }

  function disposeEntry(entry) {
    if (!entry) return;
    if (entry.term) {
      try { entry.term.dispose(); } catch (err) {}
    }
    if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    entry.term = null;
    entry.el = null;
  }

  async function closeEntry(entry) {
    if (!entry) return;
    var index = state.terms.indexOf(entry);
    if (index >= 0) state.terms.splice(index, 1);
    disposeEntry(entry);
    if (entry.termId && entry.sessionId) {
      try { await api.remoteTermClose(entry.sessionId, entry.termId); } catch (err) {}
    }
    if (state.activeUid === entry.uid) {
      state.activeUid = state.terms.length ? state.terms[state.terms.length - 1].uid : '';
    }
    if (!state.terms.length) {
      hidePanel();
      renderTabs();
      return;
    }
    renderTabs();
    if (state.activeUid) activate(state.activeUid);
  }

  async function openTerminal() {
    if (!state.ready) init();
    bindRemoteTermEvent();
    var session = sessionOf();
    if (!session) {
      toast('请先连接 Remote-SSH 后再打开终端');
      return;
    }
    if (session.mode !== 'agent') {
      toast('终端仅在 Remote-SSH 模式可用；当前为 SFTP 降级模式');
      return;
    }
    if (typeof window.Terminal !== 'function') {
      toast('xterm.js 未加载，无法打开终端');
      return;
    }
    showPanel();
    var uid = 'term-' + (++state.seq);
    var entry = {
      uid: uid,
      sessionId: session.sessionId,
      termId: '',
      label: '终端 ' + state.seq,
      exited: false,
      term: null,
      el: null
    };
    entry.el = document.createElement('div');
    entry.el.className = 'terminal-instance active';
    entry.el.setAttribute('data-uid', uid);
    els.body.appendChild(entry.el);

    var term;
    try {
      term = new window.Terminal({
        cols: 80,
        rows: 24,
        fontFamily: FONT_FAMILY,
        fontSize: FONT_SIZE,
        lineHeight: 1.2,
        cursorBlink: true,
        scrollback: 5000,
        theme: themeNow()
      });
      entry.term = term;
      term.open(entry.el);
    } catch (err) {
      disposeEntry(entry);
      if (!state.terms.length) hidePanel();
      toast('终端初始化失败：' + errMsg(err));
      return;
    }

    fitEntry(entry);

    term.onData(function (data) {
      if (!entry.termId) return;
      try {
        api.remoteTermWrite(entry.sessionId, entry.termId, encodeText(data)).catch(function () {});
      } catch (err) {}
    });
    term.onResize(function (size) {
      if (!size || !entry.termId) return;
      try {
        api.remoteTermResize(entry.sessionId, entry.termId, size.cols, size.rows).catch(function () {});
      } catch (err) {}
    });

    var opened;
    try {
      opened = await api.remoteTermOpen(session.sessionId, term.cols, term.rows);
    } catch (err) {
      disposeEntry(entry);
      if (!state.terms.length) hidePanel();
      toast('打开远端终端失败：' + errMsg(err));
      return;
    }
    if (!opened || !opened.termId) {
      disposeEntry(entry);
      if (!state.terms.length) hidePanel();
      toast('打开远端终端失败：服务端未返回 termId');
      return;
    }
    entry.termId = opened.termId;
    state.terms.push(entry);
    state.activeUid = uid;
    renderTabs();
    activate(uid);
    scheduleFit();
  }

  function applyTheme() {
    var theme = themeNow();
    state.terms.forEach(function (entry) {
      if (!entry.term) return;
      try {
        if (entry.term.options) entry.term.options.theme = theme;
      } catch (err) {}
      try {
        if (entry.term.refresh) entry.term.refresh(0, Math.max(0, (entry.term.rows || 24) - 1));
      } catch (err) {}
    });
  }

  function watchTheme() {
    if (state.themeObserver || typeof window.MutationObserver !== 'function') return;
    state.themeObserver = new window.MutationObserver(function () { applyTheme(); });
    state.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  function handleRemoteTerm(event) {
    var payload = event && event.payload !== undefined ? event.payload : event;
    if (!payload || !payload.termId) return;
    var entry = findTermByRemote(payload.sessionId, payload.termId);
    if (!entry) return;
    if (payload.kind === 'data') {
      var bytes = b64ToBytes(payload.data);
      try { entry.term.write(bytes); } catch (err) {}
    } else if (payload.kind === 'exit') {
      entry.exited = true;
      var code = payload.code == null ? '未知' : payload.code;
      try {
        entry.term.write('\r\n[进程已退出，退出码 ' + code + ']\r\n');
      } catch (err) {}
      renderTabs();
      toast('终端已退出（退出码 ' + code + '）');
    }
  }

  function bindRemoteTermEvent() {
    if (state.bound) return;
    var tauri = window.__TAURI__;
    if (!tauri || !tauri.event || typeof tauri.event.listen !== 'function') return;
    state.bound = true;
    try {
      var pending = tauri.event.listen('remote-term', function (event) { handleRemoteTerm(event); });
      if (pending && typeof pending.catch === 'function') {
        pending.catch(function () { state.bound = false; });
      }
    } catch (err) {
      state.bound = false;
    }
  }

  async function closeSession(sessionId) {
    var list = state.terms.filter(function (item) { return item.sessionId === sessionId; });
    for (var i = 0; i < list.length; i += 1) {
      await closeEntry(list[i]);
    }
  }

  function closeAll() {
    var list = state.terms.slice();
    for (var i = 0; i < list.length; i += 1) {
      state.terms.splice(state.terms.indexOf(list[i]), 1);
      disposeEntry(list[i]);
      if (list[i].termId) {
        try { api.remoteTermClose(list[i].sessionId, list[i].termId).catch(function () {}); } catch (err) {}
      }
    }
    state.activeUid = '';
    hidePanel();
    renderTabs();
  }

  function onTabClick(event) {
    var close = event.target.closest('[data-close]');
    if (close) {
      event.preventDefault();
      var entry = findTerm(close.getAttribute('data-close'));
      if (entry) closeEntry(entry);
      return;
    }
    var tab = event.target.closest('.terminal-tab');
    if (tab) activate(tab.getAttribute('data-uid'));
  }

  function init() {
    if (state.ready) return;
    state.ready = true;
    els.panel = $('terminal-panel');
    if (!els.panel) return;
    els.tabs = $('terminal-tabs');
    els.body = $('terminal-body');
    var newBtn = $('terminal-new');
    if (newBtn) newBtn.addEventListener('click', function (event) {
      event.preventDefault();
      openTerminal();
    });
    if (els.tabs) els.tabs.addEventListener('click', onTabClick);
    window.addEventListener('resize', scheduleFit);
    var dockBtn = $('terminal-dock');
    if (dockBtn) dockBtn.addEventListener('click', function (event) { event.preventDefault(); toggleDock(); });
    var floatBtn = $('terminal-detach');
    if (floatBtn) floatBtn.addEventListener('click', function (event) { event.preventDefault(); toggleFloating(); });
    var sideDock = $('terminal-view-dock');
    if (sideDock) sideDock.addEventListener('click', function (event) { event.preventDefault(); setDock('bottom'); });
    var sideDetach = $('terminal-view-detach');
    if (sideDetach) sideDetach.addEventListener('click', function (event) { event.preventDefault(); toggleFloating(); });
    initDockResize();
    initFloatingDrag();
    try {
      var savedDock = localStorage.getItem('sf-desk-term-dock');
      if (savedDock === 'left' || savedDock === 'bottom') state.dock = savedDock;
      var savedH = parseInt(localStorage.getItem('sf-desk-term-h') || '', 10);
      if (savedH > 0) applyTermHeight(savedH);
      var savedFloat = JSON.parse(localStorage.getItem('sf-desk-term-float') || 'null');
      if (savedFloat && savedFloat.width) state.floating = savedFloat;
    } catch (err) {}
    syncDock();
    bindRemoteTermEvent();
    watchTheme();
    /* 停靠布局：面板由隐藏转可见时重新 fit（C.9/F-18）。事件驱动，不引入定时器轮询。 */
    document.addEventListener('sf:dock-panel-shown', function (event) {
      var detail = event && event.detail;
      if (!detail) return;
      if (detail.id === 'terminal' || detail.id === 'remote') scheduleFit();
    });
  }

  document.addEventListener('DOMContentLoaded', function () { init(); });

  return {
    init: init,
    openTerminal: openTerminal,
    syncDock: syncDock,
    ensureSideDock: ensureSideDock,
    setDock: setDock,
    toggleDock: toggleDock,
    toggleFloating: toggleFloating,
    activeTerm: activeTerm,
    closeSession: closeSession,
    closeAll: closeAll,
    count: function () { return state.terms.length; },
    isPanelOpen: function () { return !!(els.panel && !els.panel.classList.contains('hidden')); }
  };
})();
