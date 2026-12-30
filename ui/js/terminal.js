/* 终端面板（xterm.js）：本地（cmd / PowerShell）与 Remote-SSH 双通道。
   - 本地终端：`local_term_*` 命令 + `local-term` 事件；条目 kind='local'，带 shell / pid；
   - 远程终端：`remote_term_*` 命令 + `remote-term` 事件；条目 kind='remote'，带 sessionId；
   - 两个事件各自独立绑定/防重（state.bound.remote / state.bound.local），互不影响；
   - data 为 base64，写入前解码为 Uint8Array（xterm 按 UTF-8 自行解码）；
   - 进程退出码以后端事件 payload.code 为准（null 才显示「未知」）；
   - 无终端时面板隐藏（不占布局）；主题跟随 <html data-theme>。 */
window.SF = window.SF || {};
window.SF.terminal = (function () {
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  var api = window.SF.api;
  var state = {
    terms: [],
    activeUid: '',
    pair: null,
    share: 50,
    seq: 0,
    seqCmd: 0,
    seqPs: 0,
    seqRemote: 0,
    ready: false,
    bound: { remote: false, local: false },
    localShell: 'powershell',
    lastKind: 'local',
    menuOpen: false,
    themeObserver: null,
    rectObserver: null,
    fitTimer: 0,
    fitPending: false
  };
  var els = {};
  var FONT_FAMILY = "'JetBrains Mono','Cascadia Code',Consolas,'Courier New',monospace";
  var FONT_SIZE = 13;
  var LINE_HEIGHT = 1.2;
  var FONT_KEY = 'sf-desk-term-font';
  var FONT_MIN = 9, FONT_MAX = 22;
  function termFont() {
    try {
      var n = parseInt(localStorage.getItem(FONT_KEY), 10);
      if (isFinite(n)) return Math.max(FONT_MIN, Math.min(FONT_MAX, n));
    } catch (e) { /* ignore */ }
    return FONT_SIZE;
  }
  function setTermFont(next) {
    var n = Math.max(FONT_MIN, Math.min(FONT_MAX, next));
    try { localStorage.setItem(FONT_KEY, String(n)); } catch (e) { /* ignore */ }
    state.terms.forEach(function (item) {
      if (!item || !item.term) return;
      try { item.term.options.fontSize = n; } catch (e) { /* ignore */ }
      try { if (item.webgl) item.webgl.clearTextureAtlas(); } catch (e) { /* ignore */ }
    });
    scheduleFit();
    return n;
  }
  var SHELL_KEY = 'sf-desk-local-shell';
  var SHELLS = ['cmd', 'powershell'];
  var linuxHost=/Linux/i.test(navigator.platform||'');
  var SHELL_TITLE = linuxHost?{cmd:'sh',powershell:'Bash'}:{cmd:'cmd',powershell:'PowerShell'};
  if(linuxHost)for(const btn of document.querySelectorAll('[data-launch="powershell"],[data-launch="cmd"],[data-shell]')){
    const name=SHELL_TITLE[btn.dataset.shell||btn.dataset.launch];
    if(name)btn.textContent=(btn.dataset.shell?'新建 ':'')+name;
  }

  function $(id) { return document.getElementById(id); }
  function esc(value) { return SF.escapeHtml(value == null ? '' : String(value)); }
  function str(value) { return value == null ? '' : String(value); }
  function errMsg(err) {
    if (err == null) return '未知错误';
    if (typeof err === 'string') return err;
    if (err.message) return str(err.message);
    try {
      var text = String(err);
      return text === '[object Object]' ? JSON.stringify(err) : text;
    } catch (e) {
      return '未知错误';
    }
  }
  function toast(message) { if (SF.toast) SF.toast(message); }

  function b64ToBytes(b64) {
    if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(str(b64));
    var binary = '';
    try { binary = window.atob(str(b64)); } catch (err) { binary = ''; }
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function encodeText(value) {
    var text = str(value);
    var bytes = null;
    /* 字节安全：xterm 的 onData 里会夹带 0x80–0xFF 的"单字节码点"——
       X10 鼠标上报（`ESC[M` 后三个坐标字节，坐标大了就 >0x7F）、DECSET 应答、粘贴里的
       高位字节等。TextEncoder 是 UTF-8 编码器，会把这些单字节码点扩成 2 字节，序列被破坏后
       应用（vim/htop/mc）解析失败直接丢弃 → 表现就是"全屏应用里点鼠标没反应"。
       规则：整串码点都 ≤0xFF 时按 latin1 逐字节透传（控制序列与鼠标坐标原样）；
       只有真正含 Unicode（中文、emoji 等键盘输入）时才回退到 UTF-8。 */
    var latin1 = true;
    for (var c = 0; c < text.length; c += 1) {
      if (text.charCodeAt(c) > 0xFF) { latin1 = false; break; }
    }
    if (latin1) {
      bytes = new Uint8Array(text.length);
      for (var b = 0; b < text.length; b += 1) bytes[b] = text.charCodeAt(b) & 0xFF;
    } else {
      try {
        if (typeof window.TextEncoder === 'function') bytes = new window.TextEncoder().encode(text);
      } catch (err) {}
      if (!bytes) {
        var escaped = unescape(encodeURIComponent(text));
        bytes = new Uint8Array(escaped.length);
        for (var i = 0; i < escaped.length; i += 1) bytes[i] = escaped.charCodeAt(i);
      }
    }
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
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

  /* 终端配色直接取 VS Code 主题注册表里的 terminal.ansi*（与编辑器窗口一致），
     主题缺项时回落到 CSS token。 */
  function registryTheme() {
    var id = document.documentElement.getAttribute('data-theme') || '';
    var list = window.SF_VSCODE_THEMES || [];
    for (var i = 0; i < list.length; i += 1) if (list[i].id === id) return list[i];
    for (var j = 0; j < list.length; j += 1) if (list[j].id === window.SF_VSCODE_DEFAULT_THEME) return list[j];
    return null;
  }

  function themeNow() {
    var entry = registryTheme();
    var term = (entry && entry.terminal) || null;
    var ansi = (term && Array.isArray(term.ansi) && term.ansi.length >= 16) ? term.ansi : null;
    if (ansi) {
      return {
        background: term.background || cssVar('--paper', '#1f1f1f'),
        foreground: term.foreground || cssVar('--ink', '#cccccc'),
        cursor: term.cursor || cssVar('--accent', '#0078d4'),
        cursorAccent: term.cursorAccent || term.background || cssVar('--paper', '#1f1f1f'),
        selectionBackground: term.selectionBackground || cssVar('--sel-bg', '#264f78'),
        black: ansi[0], red: ansi[1], green: ansi[2], yellow: ansi[3],
        blue: ansi[4], magenta: ansi[5], cyan: ansi[6], white: ansi[7],
        brightBlack: ansi[8], brightRed: ansi[9], brightGreen: ansi[10], brightYellow: ansi[11],
        brightBlue: ansi[12], brightMagenta: ansi[13], brightCyan: ansi[14], brightWhite: ansi[15]
      };
    }
    return {
      background: cssVar('--paper', '#1f1f1f'),
      foreground: cssVar('--ink', '#cccccc'),
      cursor: cssVar('--accent', '#0078d4'),
      cursorAccent: cssVar('--paper', '#1f1f1f'),
      selectionBackground: cssVar('--sel-bg', '#264f78'),
      black: cssVar('--reg-rsvd', '#666666'),
      red: cssVar('--term-red', '#cd3131'),
      green: cssVar('--term-green', '#0dbc79'),
      yellow: cssVar('--term-ochre', '#e5e510'),
      blue: cssVar('--term-blue', '#2472c8'),
      magenta: cssVar('--term-purple', '#bc3fbc'),
      cyan: cssVar('--term-slate', '#11a8cd'),
      white: cssVar('--ink', '#e5e5e5'),
      brightBlack: cssVar('--ink-faint', '#666666'),
      brightRed: cssVar('--term-red', '#f14c4c'),
      brightGreen: cssVar('--term-green', '#23d18b'),
      brightYellow: cssVar('--term-ochre', '#f5f543'),
      brightBlue: cssVar('--term-blue', '#3b8eea'),
      brightMagenta: cssVar('--term-purple', '#d670d6'),
      brightCyan: cssVar('--term-slate', '#29b8db'),
      brightWhite: cssVar('--ink', '#e5e5e5')
    };
  }

  function sessionOf(id) {
    if (!SF.remote || typeof SF.remote.sessionInfo !== 'function') return null;
    var session = SF.remote.sessionInfo(id);
    if (!session || !session.connected) return null;
    return session;
  }

  /* ---------- 本地终端 shell 选择与记忆（B.2） ---------- */
  function normalizeShell(value) {
    var name = str(value).toLowerCase();
    return SHELLS.indexOf(name) >= 0 ? name : 'powershell';
  }
  function shellLabel(kind, seq) {
    if (kind === 'remote') return '终端 ' + seq;
    return (SHELL_TITLE[kind] || '终端') + ' ' + seq;
  }
  function restoreShell() {
    try {
      var saved = localStorage.getItem(SHELL_KEY);
      if (saved) state.localShell = normalizeShell(saved);
    } catch (err) {}
  }
  function rememberShell(kind) {
    state.localShell = normalizeShell(kind);
    try { localStorage.setItem(SHELL_KEY, state.localShell); } catch (err) {}
  }
  /* 本地终端 cwd = 当前工作区（未打开工作区时留空，由后端回落到用户目录，B2-5）。 */
  function cwdOf() {
    try {
      if (SF.appActions && typeof SF.appActions.getWorkspaceRoot === 'function') {
        return str(SF.appActions.getWorkspaceRoot());
      }
    } catch (err) {}
    return '';
  }
  function nextLabel(kind) {
    if (kind === 'cmd') { state.seqCmd += 1; return shellLabel('cmd', state.seqCmd); }
    if (kind === 'powershell') { state.seqPs += 1; return shellLabel('powershell', state.seqPs); }
    state.seqRemote += 1;
    return shellLabel('remote', state.seqRemote);
  }

  /* 同名标签自动加序号（远程 terminal 都叫 user@host，开第二个就得区分开）。 */
  function uniqueLabel(base, skip) {
    var name = str(base) || '终端';
    var taken = {};
    state.terms.forEach(function (item) {
      if (item && item !== skip && item.label) taken[item.label] = true;
    });
    if (!taken[name]) return name;
    var n = 2;
    while (taken[name + ' (' + n + ')']) n += 1;
    return name + ' (' + n + ')';
  }
  /* 远程终端标签用 `user@host`（SF.remote.sessionInfo().label 就是这个口径）。 */
  function remoteLabel(session) {
    return uniqueLabel(str(session && session.label) || 'remote · SSH');
  }

  /* 自动命名：不置 customLabel，用户手动改过的标签不会被覆盖。 */
  function applyLabel(entry, base) {
    if (!entry || entry.customLabel) return false;
    var name = uniqueLabel(base, entry);
    if (!name || name === entry.label) return false;
    entry.label = name;
    renderTabs();
    return true;
  }

  /* `ssh [选项] [user@]host`：解析 user / host / port / -i 私钥。 */
  function parseSshSpec(line) {
    var head = str(line).replace(/^\s+/, '').match(/^ssh(?:\.exe)?\s+([\s\S]*)$/i);
    if (!head) return null;
    var toks = head[1].split(/\s+/).filter(Boolean);
    var loginUser = '';
    var port = 22;
    var keyPath = '';
    var target = '';
    for (var i = 0; i < toks.length; i += 1) {
      var tk = toks[i];
      if (!tk) continue;
      if (tk.charAt(0) === '-') {
        if (/^-l./i.test(tk)) { loginUser = tk.slice(2); continue; }
        if (/^-l$/i.test(tk)) { loginUser = toks[i + 1] || ''; i += 1; continue; }
        if (/^-p./i.test(tk)) { port = parseInt(tk.slice(2), 10) || 22; continue; }
        if (/^-p$/i.test(tk)) { port = parseInt(toks[i + 1], 10) || 22; i += 1; continue; }
        if (/^-i./i.test(tk)) { keyPath = tk.slice(2); continue; }
        if (/^-i$/i.test(tk)) { keyPath = toks[i + 1] || ''; i += 1; continue; }
        if (/^-(?:o|F|J|L|R|D|b|c|E|e|m|O|Q|S|W|w)$/i.test(tk)) i += 1;
        continue;
      }
      target = tk;
      break;
    }
    if (!target || target.charAt(0) === '-') return null;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) return null;
    var user = loginUser;
    var host = target;
    var at = target.indexOf('@');
    if (at >= 0) {
      user = target.slice(0, at) || loginUser;
      host = target.slice(at + 1);
    }
    if (!host) return null;
    if (!(port >= 1 && port <= 65535)) port = 22;
    return {
      host: host,
      user: user || '',
      port: port,
      keyPath: keyPath,
      label: user ? user + '@' + host : host
    };
  }

  /* 兼容旧调用：`ssh ...` → `user@host`（无 user 时为 host）。 */
  function parseSshTarget(line) {
    var spec = parseSshSpec(line);
    return spec ? spec.label : '';
  }

  function recordSshSpec(spec) {
    if (!spec || !spec.host) return;
    if (window.SF && SF.remote && typeof SF.remote.recordSshHistory === 'function') {
      try {
        SF.remote.recordSshHistory({
          host: spec.host, user: spec.user || '', port: Number(spec.port) || 22, keyPath: spec.keyPath || ''
        });
      } catch (err) {}
    }
  }

  /* 读光标所在行的文本（去掉提示符前缀）。
     按上键从历史里调出命令时，onData 只送来一段 ESC 序列，看不到真实内容；
     但 PSReadLine / readline 已经把整行画在终端里了，直接读 buffer 最准。 */
  function inputLineOf(entry) {
    try {
      var buf = entry && entry.term && entry.term.buffer && entry.term.buffer.active;
      if (!buf) return '';
      var line = buf.getLine(buf.baseY + buf.cursorY);
      if (!line) return '';
      var text = line.translateToString(true);
      /* 提示符以 > $ # % 结尾（PowerShell `PS C:\x>`、bash `u@h:~$`）；取最后一个之后的正文。 */
      var m = text.match(/[>$#%]\s*([\s\S]*)$/);
      return str(m ? m[1] : text).trim();
    } catch (err) {
      return '';
    }
  }

  // History only sees commands already visible in the local terminal buffer.
  // Never retain keystrokes, watch password prompts or synthesize a shell login.
  function watchSshCommand(entry) {
    if (entry.kind!=='local' || !entry.term || entry.sshWatch) return;
    entry.sshWatch=true;
    entry.term.onData(data=>{
      if (entry.exited || (data!=='\r' && data!=='\n')) return;
      const spec=parseSshSpec(inputLineOf(entry));
      if (!spec) return;
      applyLabel(entry,spec.label);
      recordSshSpec(spec);
    });
  }

  async function openSsh(spec) {
    if (!spec?.host || !SF.remote?.connectHistory) return null;
    return SF.remote.connectHistory(spec);
  }

  function showPanel() {
    return SF.dock?.revealPanel?.('terminal');
  }
  function toggleFloating() {
    return SF.dock?.togglePanelFloat?.('terminal');
  }
  function activeTerm() {
    var entry = findTerm(state.activeUid);
    if (!entry && state.terms.length) entry = state.terms[state.terms.length - 1];
    return entry || null;
  }
  /* ---------------- 官方 FitAddon 主路径 + 无插件环境的兜底 ----------------
     主路径：xterm 官方 FitAddon 按容器实际盒模型算 cols/rows，并让 xterm 自己维护
     viewport 高度与滚动条位置。旧实现把 .terminal-instance 高度钉成 rows×cellHeight，
     下一次 fit 量到的容器就变矮，行数逐次缩水；字号缩放/拖拽面板后滚动条与内容错位。
     兜底：v5.5 的 addon-fit 未加载（旧缓存 / 离线包被裁剪）时，沿用纯公共 API 的
     度量与滚动位置恢复，保证终端仍可用。 */
  function measureCell(host, fontSize, lineHeight) {
    var size = fontSize > 0 ? fontSize : FONT_SIZE;
    var line = lineHeight > 0 ? lineHeight : LINE_HEIGHT;
    var width = 8;
    var height = Math.max(6, size * line);
    try {
      var probe = document.createElement('span');
      probe.textContent = 'WWWWWWWWWW';
      probe.style.position = 'absolute';
      probe.style.left = '-9999px';
      probe.style.top = '0';
      probe.style.visibility = 'hidden';
      probe.style.whiteSpace = 'pre';
      probe.style.fontFamily = FONT_FAMILY;
      probe.style.fontSize = size + 'px';
      probe.style.lineHeight = (size * line) + 'px';
      (host || document.body).appendChild(probe);
      var rect = probe.getBoundingClientRect();
      (host || document.body).removeChild(probe);
      if (rect && rect.width > 0) width = rect.width / 10;
      if (rect && rect.height > 0) height = rect.height;
    } catch (err) { /* ignore */ }
    return {
      width: width > 3 ? width : 8,
      height: height > 6 ? height : Math.max(6, size * line)
    };
  }

  function hostPadding(host) {
    var pad = { top: 4, right: 6, bottom: 4, left: 6 };
    try {
      var cs = window.getComputedStyle(host);
      var top = parseFloat(cs.paddingTop);
      var right = parseFloat(cs.paddingRight);
      var bottom = parseFloat(cs.paddingBottom);
      var left = parseFloat(cs.paddingLeft);
      if (isFinite(top)) pad.top = top;
      if (isFinite(right)) pad.right = right;
      if (isFinite(bottom)) pad.bottom = bottom;
      if (isFinite(left)) pad.left = left;
    } catch (err) { /* ignore */ }
    return pad;
  }

  function alignViewportHeight(entry, rows, cell, availH) {
    if (!entry || !entry.el || !cell || !rows || !availH) return;
    var target = Math.round(rows * cell.height);
    if (target <= 0 || target > availH) return;
    var css = target + 'px';
    if (entry.el.style.height === css) return;
    entry.el.style.height = css;
  }

  function fitEntry(entry) {
    if (!entry || !entry.term) return;
    var host = els.body || document.body;
    var width = host && host.clientWidth ? host.clientWidth : 0;
    var height = host && host.clientHeight ? host.clientHeight : 0;
    /* 量不到布局（面板隐藏 / 标签页 display:none）时什么都不做：
       不要在这里退回 80×24，否则会把 pty 改小、也会冲掉用户视口。 */
    if (width <= 0 || height <= 0) return;
    if (entry.fit) {
      /* 主路径：只 fit 当前可见标签页；隐藏实例量不到尺寸，FitAddon 会抛错或缩成 2 列。 */
      if (!entry.el || !entry.el.classList.contains('active')) return;
      try {
        const signature = [entry.el.clientWidth,entry.el.clientHeight,termFont(),entry.el.ownerDocument?.defaultView?.devicePixelRatio||window.devicePixelRatio].join('/');
        if (entry.fitSize === signature && entry.el.clientWidth && entry.el.clientHeight) return;
        entry.fit.fit();
        entry.fitSize = signature;
      } catch (err) {
        /* 面板隐藏 / WebView 尚未布局时忽略，下次 ResizeObserver 会再来 */
      }
      return;
    }
    var term = entry.term;
    var font = term.options && term.options.fontSize ? term.options.fontSize : termFont();
    var lineHeight = term.options && term.options.lineHeight > 0 ? term.options.lineHeight : LINE_HEIGHT;
    var cell = measureCell(host, font, lineHeight);
    var pad = hostPadding(host);
    var availW = width - pad.left - pad.right;
    var availH = height - pad.top - pad.bottom;
    var cols = Math.max(20, Math.floor(availW / cell.width));
    var rows = Math.max(4, Math.floor(availH / cell.height));
    alignViewportHeight(entry, rows, cell, availH);
    var buf = term.buffer && term.buffer.active;
    var atBottom = !buf || buf.viewportY >= buf.baseY;
    var keepY = buf ? buf.viewportY : 0;
    try { term.resize(cols, rows); } catch (err) {}
    try {
      if (atBottom) {
        term.scrollToBottom();
      } else {
        var baseY = term.buffer && term.buffer.active ? term.buffer.active.baseY : 0;
        keepY = Math.max(0, Math.min(baseY, keepY));
        term.scrollToLine(keepY);
      }
      if (term.refresh && rows > 0) term.refresh(0, rows - 1);
    } catch (err) {}
  }

  /* 拖分隔条 / 拖面板标签期间，容器每帧都在变宽高：若照常每 16ms fit 一次，
     xterm 的 resize + WebGL viewport 会跟着高频重排，WebView2 合成器偶发整块黑屏
     （事件日志里是 msedge.dll 的 0x80000003 断言崩溃：壳还在、画面没了）。
     拖动中只记待办，松手后由 sf:sash-drag-end / pointerup 统一补一次。 */
  function layoutDragging() {
    var cl = document.body && document.body.classList;
    return state.dividing || !!(cl && (cl.contains('sash-dragging') || cl.contains('dock-dragging')));
  }
  function scheduleFit() {
    if (state.fitTimer) { window.clearTimeout(state.fitTimer); state.fitTimer = 0; }
    if (layoutDragging()) { state.fitPending = true; return; }
    /* 双帧：dockview 先改容器、xterm 再按最终盒模型 fit，避免量到中间态 */
    state.fitTimer = window.setTimeout(function () {
      state.fitTimer = 0;
      if (layoutDragging()) { state.fitPending = true; return; }
      if (state.pair) sizePair();
      state.terms.forEach(fitEntry);
      var raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : function (fn) { window.setTimeout(fn, 0); };
      raf(function () {
        raf(function () {
          if (!state.dividing && !layoutDragging()) state.terms.forEach(fitEntry);
        });
      });
    }, 16);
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
      if (item.kind === 'remote' && item.termId === termId && sessionId && item.sessionId === sessionId) return item;
    }
    return null;
  }

  function renderTabs() {
    document.dispatchEvent(new CustomEvent('sf:shell-list'));
    if (!els.tabs) return;
    var empty = $('terminal-empty');
    if (empty) empty.hidden = state.terms.length > 0;
    els.tabs.innerHTML = state.terms.map(function (item) {
      var kindText = item.suspended ? '已断开' : item.kind === 'local' ? '本地' : item.x11?(item.displayExpired?'X11 需重开':'SSH · X11'):'SSH';
      return '<div class="terminal-tab' + (item.uid === state.activeUid ? ' active' : '') +
        (item.exited ? ' exited' : item.suspended ? ' suspended' : '') + '" data-uid="' + esc(item.uid) + '" role="tab" draggable="true"' +
        ' aria-selected="' + (item.uid === state.activeUid ? 'true' : 'false') + '"' +
        ' title="' + esc(item.label + (item.shell ? '（' + (SHELL_TITLE[item.shell] || item.shell) + '）' : '')) + '">' +
        '<span class="tt-kind">' + esc(kindText) + '</span>' +
        '<span class="tt-title">' + esc(item.label) + '</span>' +
        '<button class="tt-close" type="button" data-close="' + esc(item.uid) + '" title="关闭终端">×</button>' +
      '</div>';
    }).join('');
    showPanes();
  }

  function showPanes() {
    document.dispatchEvent(new CustomEvent('sf:terminal-active'));
    const active=state.activeUid;
    if (state.pair && state.pair.some(uid=>!findTerm(uid))) state.pair=null;
    for(const item of state.terms) {
      if (!item.el) continue;
      const pane=state.pair ? state.pair.indexOf(item.uid):-1;
      const shown=state.pair ? pane!==-1 : item.uid===active;
      item.el.classList.toggle('active',shown);
      item.el.classList.toggle('term-primary',pane===0);
      item.el.classList.toggle('term-secondary',pane===1);
      item.el.classList.toggle('term-focus',shown && item.uid===active);
      // Preserve the last measured size while hidden. fitEntry compares
      // dimensions, font and DPR again when the pane becomes visible.
      if (shown) {
        if(item.retiring){cancelIdleCallback(item.retiring);item.retiring=0;}
        item.lastShown=++paneClock;
        if(item.parked)rebuildWebgl(item);
      }
    }
    for(const tab of els.tabs.querySelectorAll('.terminal-tab')) {
      const uid=tab.getAttribute('data-uid'), chosen=uid===active;
      tab.classList.toggle('active',chosen);
      tab.classList.toggle('partner',!chosen && !!state.pair?.includes(uid));
      tab.setAttribute('aria-selected',String(chosen));
      tab.tabIndex=chosen?0:-1;
    }
    if (els.divider) els.divider.hidden=!state.pair;
    if (els.split) {
      els.split.setAttribute('aria-pressed',String(!!state.pair));
      els.split.title=state.pair?'合并分屏，保留两个会话':'分屏查看两个终端（Ctrl+Shift+\\）';
    }
    trimRenderers();
    if (!state.pair) els.body.removeAttribute('data-pair');
    else sizePair();
  }

  function sizePair() {
    if (!state.pair) return;
    const stacked=els.body.clientWidth < Math.max(490,els.body.clientHeight);
    const way=stacked?'y':'x';
    if (els.body.dataset.pair!==way) els.body.dataset.pair=way;
    if (els.divider) els.divider.setAttribute('aria-orientation',stacked?'horizontal':'vertical');
    setShare(state.share);
  }

  function setShare(value) {
    state.share=Math.max(20,Math.min(80,Math.round(value)||50));
    els.body.style.setProperty('--term-share',state.share+'%');
    if (els.divider) els.divider.setAttribute('aria-valuenow',String(state.share));
  }

  function selectPane(uid) {
    if (state.pair && !state.pair.includes(uid)) {
      const slot=state.pair.indexOf(state.activeUid);
      state.pair[slot<0?1:slot]=uid;
    }
    state.activeUid=uid;
  }

  function activate(uid, focus=true) {
    const entry=findTerm(uid);
    if (!entry?.term) return;
    selectPane(uid);
    showPanes();
    const tab=els.tabs.querySelector('.terminal-tab.active');
    if (tab && tab.scrollIntoView) tab.scrollIntoView({block:'nearest',inline:'nearest'});
    scheduleFit();
    if(focus) try {entry.term.focus();} catch {}
  }

  async function toggleSplit(otherUid) {
    if (state.splitting) return;
    const active=activeTerm();
    if (!active) return;
    if (state.pair && !otherUid) {
      state.pair=null;
      activate(active.uid);
      return;
    }
    state.splitting=true;
    try {
      let other=findTerm(otherUid) || state.terms.slice().reverse().find(t=>t!==active && !t.exited);
      if (!other) other=active.kind==='local' ? await openLocal(active.shell) : await openRemote(active.sessionId);
      if (!other || other===active || !findTerm(active.uid) || !findTerm(other.uid)) return;
      state.pair=[active.uid,other.uid];
      activate(other.uid);
    } finally {state.splitting=false;}
  }

  function bindPanes() {
    els.divider=$('term-divider');
    els.split=$('terminal-split');
    if (els.split) els.split.addEventListener('click',()=>toggleSplit());
    if (!els.body || !els.divider) return;
    try { setShare(Number(localStorage.getItem('sf-terminal-share'))); } catch {}
    const divider=els.divider;
    const focus=e=>{
      const target=e.target.closest?.('.terminal-instance.active');
      if (state.pair && target && target.dataset.uid!==state.activeUid) activate(target.dataset.uid,false);
    };
    els.body.addEventListener('pointerdown',focus,true);
    els.body.addEventListener('focusin',focus,true);
    function finish() {
      state.dividing=null;
      els.body.classList.remove('term-sizing');
      try {localStorage.setItem('sf-terminal-share',String(state.share));} catch {}
      scheduleFit();
    }
    divider.addEventListener('dblclick',()=>{setShare(50);finish();});
    divider.addEventListener('pointerdown',e=>{
      if (e.button!==0) return;
      state.dividing=els.body.getBoundingClientRect();
      divider.setPointerCapture(e.pointerId);
      els.body.classList.add('term-sizing');
      e.preventDefault();
    });
    divider.addEventListener('pointermove',e=>{
      const r=state.dividing;
      if(!r) return;
      setShare(100*(els.body.dataset.pair==='y'?(e.clientY-r.top)/r.height:(e.clientX-r.left)/r.width));
    });
    for(const name of ['pointerup','pointercancel','lostpointercapture']) {
      divider.addEventListener(name,()=>{if(state.dividing) finish();});
    }
    divider.addEventListener('keydown',e=>{
      const amount={ArrowLeft:-5,ArrowRight:5,ArrowUp:-5,ArrowDown:5,Home:-100,End:100}[e.key];
      if(!amount) return;
      e.preventDefault();
      setShare(state.share+amount);
      finish();
    });
    els.tabs.addEventListener('keydown',e=>{
      if(e.target.tagName==='INPUT' || !e.target.matches('.terminal-tab'))return;
      const row=state.terms, i=row.findIndex(item=>item.uid===e.target.dataset.uid);
      const k=({Home:0,End:row.length-1,ArrowLeft:(i+row.length-1)%row.length,ArrowRight:(i+1)%row.length})[e.key];
      if(k!=null && row[k]){
        e.preventDefault();
        activate(row[k].uid,false);
        els.tabs.querySelector('.terminal-tab.active')?.focus();
      }
      if(e.key==='Enter'){e.preventDefault();activate(e.target.dataset.uid);}
      if(e.key==='Delete' && row[i]){e.preventDefault();closeEntry(row[i]);}
    });
  }

  function disposeEntry(entry) {
    if (!entry) return;
    entry.disposed = true;
    if(entry.retiring)cancelIdleCallback(entry.retiring);
    retireTransport(entry);
    entry.queuedInput = '';
    entry.pendingSize = null;
    /* 先卸插件再 dispose 终端：WebGL 上下文与 FitAddon 的 ResizeObserver 都需要显式清理。 */
    releaseWebgl(entry);
    try { if (entry.fit) entry.fit.dispose(); } catch (err) {}
    try { if (entry.unicode) entry.unicode.dispose(); } catch (err) {}
    if (entry.term) {
      try { entry.term.dispose(); } catch (err) {}
    }
    entry.terminalDoc?.dispose();
    entry.terminalDoc=null;
    if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    entry.term = null;
    entry.el = null;
    entry.fit = null;
    entry.webgl = null;
    entry.unicode = null;
  }

  async function closeEntry(entry) {
    if (!entry || entry.disposed) return;
    const index=state.terms.indexOf(entry);
    const partner=state.pair?.includes(entry.uid) && state.pair.find(uid=>uid!==entry.uid);
    if (index>=0) state.terms.splice(index,1);
    disposeEntry(entry);
    if (state.activeUid===entry.uid) {
      state.activeUid=partner || state.terms[Math.min(index,state.terms.length-1)]?.uid || '';
    }
    if (partner) state.pair=null;
    renderTabs();
    if (state.activeUid) activate(state.activeUid);
    // Don't hold the UI hostage to a slow remote close.
    if (!entry.termId) return;
    try {
      if (entry.kind==='local') await api.localTermClose(entry.termId);
      else if (entry.sessionId) await api.remoteTermClose(entry.sessionId,entry.termId);
    } catch (err) { toast('终端已关闭，远端未确认释放'); }
  }

  /* 建 xterm 实例 + 承载 DOM（本地/远程共用）。失败返回 { entry:null, err }。
     渲染链：官方 FitAddon 负责行列数，Unicode11 负责中文/全角宽字符，WebGL 负责
     字符网格渲染（失败时自动留在 xterm 自带的 DOM 渲染器，不阻塞打开终端）。 */
  function createTermView(uid) {
    var el = document.createElement('div');
    el.className = 'terminal-instance active';
    el.setAttribute('data-uid', uid);
    els.body.appendChild(el);
    var entry = {
      uid: uid, el: el, term: null, fit: null, webgl: null, unicode: null
    };
    try {
      entry.terminalDoc=window.SF.surfaces?.terminalDocument?.(el);
      entry.term = new window.Terminal({
        documentOverride: entry.terminalDoc?.view || null,
        cols: 80,
        rows: 24,
        fontFamily: FONT_FAMILY,
        fontSize: termFont(),
        lineHeight: LINE_HEIGHT,
        letterSpacing: 0,
        cursorBlink: true,
        cursorStyle: 'bar',
        scrollback: 5000,
        scrollOnUserInput: true,
        allowProposedApi: true,
        /* 5.3+：CJK/图标字符宽度落在半格时重绘字符本身而不是裁切，
           否则中文与 emoji 会被切掉右半边（「显示问题」的主因之一）。 */
        rescaleOverlappingGlyphs: true,
        /* 透明会让 WebGL 合成到错误的背景层，出现闪白/重影 */
        allowTransparency: false,
        /* 终端里微软雅黑等字体的合成粗体容易糊，交给浏览器常规加粗 */
        drawBoldTextInBrightColors: true,
        theme: themeNow()
      });
      /* 宽度表优先 v15 graphemes（emoji/组合字符成簇更好），无则回退 unicode11。 */
      if (window.UnicodeGraphemesAddon && window.UnicodeGraphemesAddon.UnicodeGraphemesAddon) {
        try {
          entry.unicodeG = new window.UnicodeGraphemesAddon.UnicodeGraphemesAddon();
          entry.term.loadAddon(entry.unicodeG);
        } catch (err) { entry.unicodeG = null; }
      }
      if (!entry.unicodeG && window.Unicode11Addon && window.Unicode11Addon.Unicode11Addon) {
        entry.unicode = new window.Unicode11Addon.Unicode11Addon();
        entry.term.loadAddon(entry.unicode);
      }
      if (window.FitAddon && window.FitAddon.FitAddon) {
        entry.fit = new window.FitAddon.FitAddon();
        entry.term.loadAddon(entry.fit);
      }
      if (window.SearchAddon && window.SearchAddon.SearchAddon) {
        try {
          entry.search = new window.SearchAddon.SearchAddon();
          entry.term.loadAddon(entry.search);
        } catch (err) { entry.search = null; }
      }
      if (window.SerializeAddon && window.SerializeAddon.SerializeAddon) {
        try {
          entry.serialize = new window.SerializeAddon.SerializeAddon();
          entry.term.loadAddon(entry.serialize);
        } catch (err) { entry.serialize = null; }
      }
      if (window.ClipboardAddon && window.ClipboardAddon.ClipboardAddon) {
        try {
          entry.clipboard = new window.ClipboardAddon.ClipboardAddon({
            readText: function () {
              return navigator.clipboard && navigator.clipboard.readText
                ? navigator.clipboard.readText()
                : Promise.reject(new Error('clipboard unavailable'));
            },
            writeText: function (text) {
              return navigator.clipboard && navigator.clipboard.writeText
                ? navigator.clipboard.writeText(text)
                : Promise.reject(new Error('clipboard unavailable'));
            }
          });
          entry.term.loadAddon(entry.clipboard);
        } catch (err) { entry.clipboard = null; }
      }
      /* sixel / iTerm2 图片协议：远端 `imgcat`、`lsix` 能直接出图 */
      if (window.ImageAddon && window.ImageAddon.ImageAddon) {
        try {
          entry.image = new window.ImageAddon.ImageAddon();
          entry.term.loadAddon(entry.image);
        } catch (err) { entry.image = null; }
      }
      entry.term.open(el);
      /* 宽度表的 provider 必须在 open 之后激活；旧版 xterm 会忽略，不影响基本显示。 */
      try { entry.term.unicode.activeVersion = entry.unicodeG ? '15-graphemes' : '11'; } catch (err) {}
      /* 终端查找走 Ctrl+Shift+F（官方 addon-search，不劫持 shell 的 Ctrl+R 历史搜索）；
         Ctrl+F 留给 shell —— readline 里它是 forward-char，不能和编辑区的查找抢。 */
      try {
        entry.term.attachCustomKeyEventHandler(function (event) {
          if (event.type !== 'keydown') return true;
          if (event.ctrlKey && event.shiftKey && !event.altKey && (event.key === 'f' || event.key === 'F')) {
            openTermSearch(entry);
            return false;
          }
          return true;
        });
      } catch (err) { /* ignore */ }
      /* 链接可点：终端里 ls --color / 编译器报的 URL 直接开系统浏览器（MobaXterm 同款） */
      if (window.WebLinksAddon && window.WebLinksAddon.WebLinksAddon) {
        try {
          entry.links = new window.WebLinksAddon.WebLinksAddon(function (event, uri) {
            if (event && event.preventDefault) event.preventDefault();
            try {
              if (window.SF && window.SF.api && window.SF.api.openUrl) window.SF.api.openUrl(uri);
            } catch (err) { /* ignore */ }
          });
          entry.term.loadAddon(entry.links);
        } catch (err) { entry.links = null; }
      }
      rebuildWebgl(entry);
    } catch (err) {
      disposeEntry(entry);
      return { entry: null, err: err };
    }
    return { entry: entry, err: null };
  }

  /* 系统缩放 / 换显示器会让 devicePixelRatio 变化：WebGL 的字符图集按旧 DPR 烘好，
     不重建整屏就发虚、行列也对不齐 —— 这是「显示问题」的另一主因。 */
  // xterm keeps the parser and scrollback separate from the GPU renderer.
  // Keep two warm neighbours. While the user is rapidly cycling tabs, delay
  // reclamation, with a hard ceiling below the WebView context budget.
  let paneClock=0, trimTimer=0;
  function releaseWebgl(entry) {
    const addon=entry.webgl;
    entry.webgl=null;
    try { addon?.dispose(); } catch {}
  }
  function trimRenderers(idle=false){
    clearTimeout(trimTimer);
    if(state.terms.length<=3)return;
    const hidden=state.terms.filter(t=>t.webgl && !t.el?.classList.contains('active'))
      .sort((a,b)=>(b.lastShown||0)-(a.lastShown||0));
    // Deactivate cold canvases after their final rendered frame. Retiring
    // one synchronously inside the click handler adds driver work to focus.
    const keep=idle?2:7;
    for(const item of hidden.slice(keep)){
      if(!idle && !item.retiring && hidden.length<=9 && window.requestIdleCallback){
        item.retiring=requestIdleCallback(()=>{
          item.retiring=0;
          if(item.disposed || item.el?.classList.contains('active') || !item.webgl)return;
          item.parked=true;
          releaseWebgl(item);
        },{timeout:75});
      } else if(idle || !item.retiring || hidden.length>9){
        item.parked=true;
        releaseWebgl(item);
      }
    }
    if(!idle && hidden.length>2)trimTimer=setTimeout(()=>trimRenderers(true),180);
  }
  function rebuildWebgl(entry) {
    if (!entry?.term || entry.disposed || !window.WebglAddon?.WebglAddon) return;
    entry.parked=false;
    releaseWebgl(entry);
    try {
      const addon = new window.WebglAddon.WebglAddon();
      entry.webgl=addon;
      addon.onContextLoss(()=>{
        if(entry.webgl===addon)releaseWebgl(entry);
      });
      entry.term.loadAddon(addon);
    } catch {
      releaseWebgl(entry); // The standard xterm renderer remains available.
    }
  }

  let stopDprWatch;
  function rehome() {
    // Re-open on the already mounted element to switch xterm's browser
    // services. Neither the parser nor the running PTY is recreated.
    for (const entry of state.terms) {
      if (!entry.term || !entry.terminalDoc?.sync()) continue;
      entry.term.open(entry.el);
      entry.fitSize=null;
      if(entry.el.classList.contains('active'))entry.term.refresh(0, entry.term.rows-1);
    }
    watchDevicePixelRatio();
    scheduleFit();
  }
  function watchDevicePixelRatio() {
    stopDprWatch?.();
    const host=els.body?.ownerDocument?.defaultView||window;
    if (!host.matchMedia) return;
    var query = host.matchMedia('(resolution: ' + (host.devicePixelRatio || 1) + 'dppx)');
    if (!query || !query.addEventListener) return;
    function changed() {
      state.terms.forEach(function (entry) {
        if (entry.parked)return;
        rebuildWebgl(entry);
        try {
          if (entry.term) entry.term.refresh(0, Math.max(0, entry.term.rows - 1));
        } catch (err) { /* ignore */ }
      });
      scheduleFit();
      watchDevicePixelRatio();
    }
    query.addEventListener('change',changed,{once:true});
    stopDprWatch=()=>query.removeEventListener('change',changed);
  }

  /* ---------------- 官方 addon：查找 / 复制全部输出 ---------------- */
  function searchDecorations() {
    return {
      matchBackground: '#fde68a',
      matchOverviewRuler: '#f59e0b',
      activeMatchBackground: '#fbbf24',
      activeMatchColorOverviewRuler: '#f59e0b'
    };
  }

  /** 把 addon-search 包成 SF.find 的目标契约（异步结果走 onResults 回调）。 */
  function findTarget(entry) {
    var target = entry || findTerm(state.activeUid);
    if (!target || !target.search) return null;
    if (!target.findBinding) {
      target.findBinding = { results: { count: 0, index: -1 }, listeners: [] };
      try {
        target.search.onDidChangeResults(function (result) {
          var binding = target.findBinding;
          if (!binding) return;
          binding.results = {
            count: result && result.resultCount ? result.resultCount : 0,
            index: result && typeof result.resultIndex === 'number' ? result.resultIndex : -1
          };
          binding.listeners.forEach(function (cb) { cb(binding.results); });
        });
      } catch (err) { /* ignore */ }
    }
    var binding = target.findBinding;
    var last = { query: '', opts: null };
    let origin;
    function begin(){
      const t=target.term,buffer=t.buffer?.active;
      if(!buffer)return;
      const pos=t.getSelectionPosition?.()?.start;
      const first=buffer.viewportY;
      origin=pos&&pos.y>=first&&pos.y<first+t.rows?pos:
        {x:0,y:Math.min(buffer.length-1,first+Math.floor(t.rows/2))};
    }
    function nearest(query,opts){
      const t=target.term,search=target.search;
      if(!origin||!t.getSelectionPosition||!t.select)return search.findNext(query,opts);
      // Use xterm's own wrapped-line and cell-width semantics, including
      // double-width characters. Probe both directions without scrolling
      // or publishing intermediate result counts.
      const probe={...opts,decorations:undefined,noScroll:true};
      const x=Math.min(t.cols-1,origin.x),y=Math.max(0,Math.min(origin.y,t.buffer.active.length-1));
      search.clearDecorations();
      t.select(x,y,1);
      if(!search.findNext(query,probe))return search.findNext(query,opts);
      const ahead=t.getSelectionPosition();
      t.select(x,y,1);
      const prior=search.findPrevious(query,probe)&&t.getSelectionPosition();
      function distance(pos){
        if(!pos)return Infinity;
        const dy=Math.max(pos.start.y-y,y-pos.end.y,0);
        return dy*t.cols+Math.abs(x-pos.start.x);
      }
      const best=distance(prior)<distance(ahead)?prior:ahead;
      search.clearDecorations();
      if(best)t.select(best.start.x,best.start.y,1);
      return search.findNext(query,opts);
    }
    var withOpts = function (opts) {
      return {
        caseSensitive: !!(opts && opts.caseSensitive),
        wholeWord: !!(opts && opts.wholeWord),
        regex: !!(opts && opts.regex),
        incremental: true,
        decorations: searchDecorations()
      };
    };
    return {
      kind: 'terminal',begin,
      el: target.el || els.body || els.panel || document.body,
      canReplace: false,      // 终端是输出流，替换按钮应当置灰而不是静默无反应
      search: function (query, opts) {
        last = { query: query || '', opts: opts };
        if (!query) { target.search.clearDecorations(); return { count: 0, index: -1 }; }
        binding.results = { count: 0, index: -1 };
        try { nearest(query,withOpts(opts)); } catch (err) { /* terminal was closed */ }
        return binding.results;
      },
      next: function () {
        try { if (last.query) target.search.findNext(last.query, withOpts(last.opts)); } catch (err) { /* ignore */ }
        return binding.results;
      },
      prev: function () {
        try { if (last.query) target.search.findPrevious(last.query, withOpts(last.opts)); } catch (err) { /* ignore */ }
        return binding.results;
      },
      clear: function () { try { target.search.clearDecorations(); } catch (err) { /* ignore */ } binding.results = { count: 0, index: -1 }; },
      focus: function () { try { target.term.focus(); } catch (err) { /* ignore */ } },
      /* Ctrl+Shift+F 带着划词开面板：终端选区在 xterm 里，不在 window.getSelection() 上 */
      selection: function () { try { return target.term.getSelection(); } catch (err) { return ''; } },
      onResults: function (cb) { binding.listeners = [cb]; }
    };
  }

  function closeSearch() {
    if (window.SF.find && window.SF.find.isOpen()) { window.SF.find.close(); return; }
    var entry = state.searchEntry;
    if (entry && entry.search) {
      try { entry.search.clearDecorations(); } catch (err) { /* ignore */ }
    }
    state.searchEntry = null;
    if (entry && entry.term) {
      try { entry.term.focus(); } catch (err) { /* ignore */ }
    }
  }

  function openTermSearch(entry) {
    var target = findTarget(entry);
    if (!target) { toast('查找不可用：addon-search 未加载'); return; }
    state.searchEntry = entry || findTerm(state.activeUid);
    if (window.SF.find) window.SF.find.open(target);
  }

  function writeClipboardText(text) {
    return new Promise(function (resolve, reject) {
      if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext !== false) {
        navigator.clipboard.writeText(text).then(resolve, function () { reject(new Error('clipboard')); });
        return;
      }
      var area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      document.body.removeChild(area);
      if (ok) resolve();
      else reject(new Error('clipboard'));
    });
  }

  function copyActiveBuffer(entry) {
    var target = entry || findTerm(state.activeUid);
    if (!target) { toast('没有活动终端'); return; }
    var text = '';
    try {
      if (target.serialize) text = target.serialize.serialize();
      else if (target.term && target.term.buffer) {
        var buf = target.term.buffer.active;
        var lines = [];
        for (var i = 0; i < buf.length; i += 1) {
          var line = buf.getLine(i);
          if (line) lines.push(line.translateToString(true));
        }
        text = lines.join('\n');
      }
    } catch (err) { text = ''; }
    if (!text) { toast('当前终端没有可复制的输出'); return; }
    writeClipboardText(text).then(function () {
      toast('已复制终端输出（' + text.length + ' 字符）');
    }, function () {
      toast('复制失败：剪贴板不可用');
    });
  }

  /* 打开本地终端（cmd / PowerShell）。shell 走白名单，缺省取记忆值（B2-1/B2-2）。
     `opts.noFallback`：自动换 shell 重开时置位，避免两种 shell 都启动失败时来回重开。 */
  // Serialize writes per PTY. An unresolved network round trip only delays the next
  // batch on that PTY. Never retry input after an ambiguous transport failure.
  function retireTransport(entry) {
    entry.epoch=(entry.epoch||0)+1;
    for(const d of entry.listeners || []) { try{d?.dispose();}catch{} }
    entry.listeners=[];
    entry.writing=entry.resizing=false;
    entry.queuedInput='';
    entry.pendingSize=null;
  }
  function bindInput(entry) {
    retireTransport(entry);
    const epoch=entry.epoch;
    entry.queuedInput = '';
    const local = entry.kind === 'local';
    async function send(data) {
      entry.writing = true;
      try {
        while (entry.epoch===epoch && entry.term && !entry.exited && data) {
          if (local) await api.localTermWrite(entry.termId, data);
          else await api.remoteTermWrite(entry.sessionId, entry.termId, data);
          if(entry.epoch!==epoch)return;
          data = window.btoa(entry.queuedInput.slice(0,32768));
          entry.queuedInput = entry.queuedInput.slice(32768);
        }
      } catch (err) {
        if (entry.epoch===epoch && !entry.disposed && !entry.exited) toast('终端输入未确认，已停止发送。请检查会话状态');
      } finally {
        if(entry.epoch===epoch) {entry.queuedInput = '';entry.writing = false;}
      }
    }
    function input(data) {
      if (!data || entry.epoch!==epoch || entry.disposed || entry.exited) return;
      const encoded = encodeText(data);
      if (entry.writing || !entry.termId) {
        entry.queuedInput += window.atob(encoded);
      } else if (data.length > 32768) {
        const raw = window.atob(encoded);
        entry.queuedInput = raw.slice(32768);
        send(window.btoa(raw.slice(0,32768)));
      } else send(encoded);
    }
    entry.readyInput = function () {
      if (!entry.queuedInput || entry.writing) return;
      const data = window.btoa(entry.queuedInput.slice(0,32768));
      entry.queuedInput = entry.queuedInput.slice(32768);
      send(data);
    };
    entry.listeners.push(entry.term.onData(input));
    // OSC 7 is emitted by the shell. It never causes terminal input.
    if(entry.term.parser?.registerOscHandler)entry.listeners.push(entry.term.parser.registerOscHandler(7,value=>{
      if(entry!==activeTerm()||!entry.followDirectory||entry.exited)return false;
      try{
        const url=new URL(value);
        if(url.protocol!=='file:')return false;
        const path=decodeURIComponent(url.pathname);
        if(entry.kind==='remote')SF.remoteWorkspace?.fromTerminal(entry.sessionId,path);
        else SF.appActions.revealLocalDirectory?.(path.replace(/^\/([A-Za-z]:)/,'$1'));
      }catch{}
      return false;
    }));
    if (entry.term.onBinary) entry.listeners.push(entry.term.onBinary(input));
    entry.listeners.push(entry.term.onResize(async function resize(size) {
      if (!size || entry.epoch!==epoch || !entry.termId || entry.exited || entry.disposed) return;
      entry.pendingSize = size;
      if (entry.resizing) return;
      entry.resizing = true;
      try {
        while (entry.epoch===epoch && entry.pendingSize && !entry.disposed && !entry.exited) {
          const {cols,rows} = entry.pendingSize;
          entry.pendingSize = null;
          if (entry.ptyCols === cols && entry.ptyRows === rows) continue;
          if (local) await api.localTermResize(entry.termId,cols,rows);
          else await api.remoteTermResize(entry.sessionId,entry.termId,cols,rows);
          if(entry.epoch!==epoch)return;
          entry.ptyCols = cols;
          entry.ptyRows = rows;
        }
      } catch (err) {
        if (!entry.disposed && !entry.exited) toast('终端尺寸未同步，请检查会话状态');
      } finally { if(entry.epoch===epoch)entry.resizing = false; }
    }));
  }

  // Tauri can deliver the first notification before resolving the open command.
  // Hold it only for the matching transport and only for the duration of an open.
  const opening = new Map();
  const early = new Map();
  let generation = 0;
  function acknowledge(sessionId, termId, offset) {
    if (!api.termOutputAck) return;
    Promise.resolve(api.termOutputAck(sessionId,termId,offset))
      .catch(()=>api.termOutputAck(sessionId,termId,offset))
      .catch(()=>toast('终端输出同步中断，请重新打开会话'));
  }
  async function register(entry, create) {
    const scope = entry.sessionId;
    const current = generation;
    bindInput(entry);
    opening.set(scope,(opening.get(scope)||0)+1);
    try {
      const ready = await bindTermEvents();
      if (ready && !ready[scope ? 0 : 1]) throw Error('输出通道不可用');
      if (current !== generation) throw Error('已取消');
      const opened = await create();
      if (!opened?.termId) throw Error('未返回 termId');
      if (entry.disposed || current !== generation || entry.sessionId!==scope || (scope && !sessionOf(scope)?.connected)) {
        if (scope) await api.remoteTermClose(scope,opened.termId);
        else await api.localTermClose(opened.termId);
        throw Error('会话已关闭');
      }
      // Select xterm's native Windows resize semantics before playing back
      // queued data. Shells over SSH are independent of the local OS.
      if (!scope && Number.isInteger(opened.conptyBuild) && opened.conptyBuild>0 && entry.term.options) {
        entry.term.options.windowsPty={backend:'conpty',buildNumber:opened.conptyBuild};
      }
      entry.termId=opened.termId;
      if (!state.terms.includes(entry)) state.terms.push(entry);
      entry.readyInput();
      const backlog = early.get(scope);
      const held = backlog?.get(entry.termId);
      if (held) {
        backlog.delete(entry.termId);
        for (const item of held) handleTermPayload(item,entry.kind);
      }
      return opened;
    } finally {
      if (opening.get(scope)>1) opening.set(scope,opening.get(scope)-1);
      else {
        opening.delete(scope);
        const stale = early.get(scope);
        if (stale) for (const [id,items] of stale) {
          if (items[0]?.offset) acknowledge(scope,id,0);
        }
        early.delete(scope);
      }
    }
  }

  async function openLocal(shell, opts) {
    if (!state.ready) init();
    bindTermEvents();
    var kind = normalizeShell(shell || state.localShell);
    if (typeof window.Terminal !== 'function' && SF.features) {
      try { await SF.features.load('terminal'); }
      catch (err) { toast(err.message); return null; }
    }
    if (typeof window.Terminal !== 'function') {
      toast('xterm.js 未加载，无法打开终端');
      return null;
    }
    if (!api || typeof api.localTermOpen !== 'function') {
      toast('本地终端不可用：前端 API 缺少 localTermOpen');
      return null;
    }
    showPanel();
    var uid = 'term-' + (++state.seq);
    var view = createTermView(uid);
    if (!view.entry) {
      toast('终端初始化失败：' + errMsg(view.err));
      return null;
    }
    var entry = view.entry;
    entry.kind = 'local';
    entry.shell = kind;
    entry.sessionId = '';
    entry.termId = '';
    entry.pid = 0;
    entry.label = nextLabel(kind);
    entry.customLabel = false;
    entry.exited = false;
    /* 启动即退出的判定依据：累计输出字节 + 打开时刻 + 是否已经自动换过 shell。 */
    entry.bytes = 0;
    entry.openedAt = Date.now();
    entry.fallbackTried = !!(opts && opts.noFallback);
    fitEntry(entry);

    var opened = null;
    try {
      opened = await register(entry,()=>api.localTermOpen(entry.term.cols, entry.term.rows, kind, cwdOf()));
    } catch (err) {
      disposeEntry(entry);
      toast('打开本地终端失败：' + errMsg(err));
      return null;
    }
    entry.pid = opened.pid || 0;
    state.lastKind = 'local';
    rememberShell(kind);
    watchSshCommand(entry);
    selectPane(uid);
    renderTabs();
    activate(uid);
    scheduleFit();
    refreshMenu();
    return entry;
  }

  /* 远端工作区使用 agent 的 PTY，纯 SFTP 模式复用已验证的 SSH 传输。 */
  // A DISPLAY belongs to the SSH channel that negotiated it. A one-off
  // approval must not silently authorize a replacement SSH connection.
  async function startRemoteChannel(entry, session, preference) {
    const wantX11=preference ?? session.x11Default ?? true;
    const direct=session.mode==='sftp' || preference===false || (wantX11 && !session.agentDisplay);
    const requestX11=direct && wantX11;
    entry.x11Preference=preference;
    entry.displayExpired=false;
    const create=forward=>api.remoteTermOpen(entry.sessionId,entry.term.cols,entry.term.rows,null,direct,forward);
    let fallback='';
    try {
      const result=await register(entry,async()=>{
        try{return await create(requestX11);}
        catch(err){
          const detail=errMsg(err);
          // Only an explicit rejection BEFORE request_shell is safe to retry.
          // No reauthentication, duplicate shell, or command replay.
          if(!requestX11 || preference===true || !detail.startsWith('X11_UNAVAILABLE|') ||
              entry.disposed || !sessionOf(entry.sessionId))throw err;
          fallback=detail.slice('X11_UNAVAILABLE|'.length);
          return create(false);
        }
      });
      entry.x11=!fallback && !!(requestX11 || !direct && session.agentDisplay);
      if(requestX11){
        SF.remote?.reportDisplay?.(entry.sessionId,!fallback,fallback);
        if(fallback)toast('X11 不可用，已打开普通远程终端。'+fallback);
      }
      if(entry.x11)document.dispatchEvent(new CustomEvent('sf:x11-refresh'));
      return result;
    }catch(err){
      if(!requestX11)throw err;
      const detail=errMsg(err).replace(/^X11_UNAVAILABLE\|/,'');
      SF.remote?.reportDisplay?.(entry.sessionId,false,detail);
      throw Error(detail);
    }
  }

  async function openRemote(sessionId, options={}) {
    if (!state.ready) init();
    bindTermEvents();
    var session = sessionOf(sessionId);
    if (!session) {
      toast('请先连接 Remote-SSH 再新建远程终端');
      return null;
    }
    if (typeof window.Terminal !== 'function' && SF.features) {
      try { await SF.features.load('terminal'); }
      catch (err) { toast(err.message); return null; }
    }
    if (typeof window.Terminal !== 'function') {
      toast('xterm.js 未加载，无法打开终端');
      return null;
    }
    showPanel();
    var uid = 'term-' + (++state.seq);
    var view = createTermView(uid);
    if (!view.entry) {
      toast('终端初始化失败：' + errMsg(view.err));
      return null;
    }
    var entry = view.entry;
    entry.kind = 'remote';
    entry.shell = '';
    entry.sessionId = session.sessionId;
    entry.termId = '';
    entry.pid = 0;
    entry.label = remoteLabel(session);
    entry.customLabel = false;
    entry.exited = false;
    fitEntry(entry);

    var opened = null;
    try {
      opened = await startRemoteChannel(entry,session,options?.x11);
    } catch (err) {
      disposeEntry(entry);
      toast('打开远端终端失败：' + errMsg(err));
      return null;
    }
    state.lastKind = 'remote';
    watchSshCommand(entry);
    const where=options.cwd;
    if(where&&where.startsWith('/')&&!/[\0\r\n]/.test(where)){
      const quoted="'"+where.replaceAll("'","'\\''")+"'";
      await api.remoteTermWrite(session.sessionId,entry.termId,encodeText(' cd -- '+quoted+'\r')).catch(e=>toast('切换远端目录失败：'+errMsg(e)));
    }
    selectPane(uid);
    renderTabs();
    activate(uid);
    scheduleFit();
    refreshMenu();
    return entry;
  }

  /* 「＋」/ Ctrl+` 入口：类型取上次使用（首次本地），shell 取记忆值（B1-1/B1-3/B9-1）。
     远程只在「上次是远程且当前连接可用」时才沿用，避免无连接时被 toast 拦住。 */
  async function openTerminal() {
    var session = sessionOf();
    const id=SF.remoteWorkspace?.primary()?.sessionId;
    if(id)return openRemote(id);
    if (state.lastKind === 'remote' && session&&!SF.remoteWorkspace?.explicitLocal()) return openRemote();
    return openLocal(state.localShell);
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

  /* 容器自身尺寸变化（拖停靠分隔条 / 切视图 / 面板显隐）也重排：
     ResizeObserver 不可用时靠既有的 resize / sf:dock-panel-shown 事件。 */
  function watchContainer() {
    if (state.rectObserver || typeof window.ResizeObserver !== 'function' || !els.body) return;
    state.rectObserver = new window.ResizeObserver(function () { scheduleFit(); });
    try {
      state.rectObserver.observe(els.body);
      if (els.panel) state.rectObserver.observe(els.panel);
    } catch (err) { state.rectObserver = null; }
  }

  function findTermByLocal(termId) {
    for (var i = 0; i < state.terms.length; i += 1) {
      var item = state.terms[i];
      if (item.kind === 'local' && item.termId === termId) return item;
    }
    return null;
  }

  /* local-term / remote-term 共用的输出处理：按事件类型找条目，再按 kind 区分来源。
     退出码只认后端 payload.code（B5-4）：null/undefined 才显示「未知」，0 与非 0 原样显示。 */
  function handleTermPayload(payload, kind) {
    if (!payload || !payload.termId) return;
    var entry = kind === 'local' ? findTermByLocal(payload.termId) : findTermByRemote(payload.sessionId, payload.termId);
    const scope=kind==='local'?'':payload.sessionId;
    if (!entry || !entry.term) {
      if (opening.has(scope)) {
        if (!early.has(scope)) early.set(scope,new Map());
        const queue = early.get(scope);
        if (!queue.has(payload.termId)) queue.set(payload.termId,[]);
        queue.get(payload.termId).push(payload);
      } else if (payload.offset) acknowledge(scope,payload.termId,0);
      return;
    }
    if (payload.kind === 'data') {
      try {
        const bytes = b64ToBytes(payload.data);
        entry.bytes = (entry.bytes || 0) + bytes.length;
        if (payload.offset) {
          entry.term.write(bytes,()=>acknowledge(scope,payload.termId,payload.offset));
        } else entry.term.write(bytes);
      } catch (err) {
        if (payload.offset) acknowledge(scope,entry.termId,0);
        toast('终端输出无法解析，已停止接收');
      }
      return;
    }
    if (payload.kind === 'exit') {
      var code = payload.code == null ? '未知' : payload.code;
      var shellName = SHELL_TITLE[entry.shell]||SHELL_TITLE.powershell;
      var alternateShell = entry.shell === 'cmd' ? 'powershell' : 'cmd';
      var otherName = SHELL_TITLE[alternateShell];
      /* 本地 shell「启动即退出、且一个字都没输出」：多半是该机器上这个 shell 被策略/
         组件拦截（或 ComSpec / PowerShell 组件异常）。自动换另一个白名单 shell 重开一次，
         避免用户只看到「进程已退出（退出码 1）」却无从下手；两种都坏时只兜底一次。 */
      var quick = entry.openedAt && (Date.now() - entry.openedAt) < 3000;
      var silent = !(entry.bytes > 0);
      if (kind === 'local' && entry.kind === 'local' && !entry.fallbackTried && quick && silent) {
        entry.fallbackTried = true;
        try {
          entry.term.write('\r\n[本地 ' + shellName + ' 启动即退出（退出码 ' + code + '），自动改用 ' + otherName + ' 重开]\r\n');
        } catch (err) {}
        toast('本地 ' + shellName + ' 启动即退出（退出码 ' + code + '），已自动改用 ' + otherName);
        closeEntry(entry).then(function () { return openLocal(alternateShell, { noFallback: true }); });
        return;
      }
      entry.exited = true;
      try {
        entry.term.write('\r\n[进程已退出，退出码 ' + code + ']' +
          (kind === 'local' ? '（' + shellName + '；可在终端菜单改用 ' + otherName + '）' : '') + '\r\n');
      } catch (err) {}
      renderTabs();
      toast('终端已退出（退出码 ' + code + '）');
    }
  }

  function bindTermEvents() {
    const events=window.__TAURI__?.event;
    if (!events?.listen) return;
    return Promise.all(['remote','local'].map(kind=>{
      if (state.bound[kind]) return state.bound[kind];
      const listener=event=>handleTermPayload(event?.payload ?? event,kind);
      state.bound[kind]=Promise.resolve().then(()=>kind==='remote'
        ? window.__TAURI__.event.listen('remote-term', listener)
        : window.__TAURI__.event.listen('local-term', listener)).then(()=>true,err=>{
          state.bound[kind]=false;
          toast('无法订阅终端输出，重新打开时将重试');
          return false;
        });
      return state.bound[kind];
    }));
  }
  /* 兼容旧调用点（app.js/remote.js 早期用 bindRemoteTermEvent 名字） */
  function bindRemoteTermEvent() { bindTermEvents(); }

  function suspendSession(id) {
    for(const item of state.terms){
      if(item.sessionId!==id || item.exited || item.suspended)continue;
      retireTransport(item);
      item.suspended=true;
      item.termId='';
      try {
        item.term.options.disableStdin=true;
        item.term.write('\x1b[?1049l\x1b[0m\x1b[?25h\r\n[连接已断开，输出已保留]\r\n');
      }catch{}
    }
    renderTabs();
  }
  async function restoreSession(oldId,newId,mode) {
    const orphaned=state.terms.filter(t=>t.sessionId===oldId && !t.disposed);
    const paused=orphaned.filter(t=>t.suspended);
    // Already exited shells keep their transcript and still belong to this
    // connection for cleanup. Do not reopen them or replay previous commands.
    for(const item of orphaned)item.sessionId=newId;
    await Promise.all(paused.map(async item=>{
      if(item.disposed)return;
      try {
        item.ptyCols=item.ptyRows=null;
        item.term.options.disableStdin=false;
        item.term.write('\r\n[重新连接后使用新终端，之前的命令不会重放]\r\n');
        const session=sessionOf(newId);
        if(!session)throw Error('远程连接已关闭');
        if(item.x11Preference===true && !session.x11Default) {
          item.term.write('\r\n[单次 X11 授权已结束，需要图形程序时请重新点击远程面板的 X11。]\r\n');
        }
        await startRemoteChannel(item,session,item.x11Preference===false?false:undefined);
        item.suspended=false;
      }catch(err){
        if(item.disposed || item.sessionId!==newId)return;
        retireTransport(item);
        item.suspended=false;
        item.exited=true;
        item.term.options.disableStdin=true;
        item.term.write('\r\n[无法重新打开远端终端，请手动新建]\r\n');
      }
    }));
    renderTabs();
    scheduleFit();
    return paused.length;
  }

  async function closeSession(sessionId) {
    var list = state.terms.filter(function (item) { return item.sessionId === sessionId; });
    await Promise.all(list.map(closeEntry));
  }

  function closeAll() {
    generation++;
    var list = state.terms.slice();
    for (var i = 0; i < list.length; i += 1) {
      state.terms.splice(state.terms.indexOf(list[i]), 1);
      disposeEntry(list[i]);
      if (list[i].termId) {
        try {
          if (list[i].kind === 'local') api.localTermClose(list[i].termId).catch(function () {});
          else api.remoteTermClose(list[i].sessionId, list[i].termId).catch(function () {});
        } catch (err) {}
      }
    }
    state.activeUid = '';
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
    if (tab && event.shiftKey) toggleSplit(tab.dataset.uid);
    else if (tab) activate(tab.getAttribute('data-uid'));
  }

  /* ---------- 终端标签重命名（仅终端面板内的 tab） ----------
     双击标签进入内联编辑：Enter 提交、Esc 取消、失焦按提交处理。
     提交后写 entry.label + entry.customLabel = true，后续 renderTabs 不再覆盖。 */
  function renameTab(uid, nextName) {
    var entry = findTerm(uid == null ? state.activeUid : uid);
    if (!entry) return false;
    var name = str(nextName).replace(/\s+/g, ' ').trim();
    if (!name) return false;
    entry.label = name.slice(0, 40);
    entry.customLabel = true;
    renderTabs();
    try { if (entry.term && entry.term.focus) entry.term.focus(); } catch (err) {}
    return true;
  }

  function beginRename(uid) {
    var entry = findTerm(uid);
    if (!entry || !els.tabs) return;
    var tab = els.tabs.querySelector('.terminal-tab[data-uid="' + uid + '"]');
    if (!tab) return;
    var running = tab.querySelector('.tt-rename');
    if (running) { running.focus(); running.select(); return; }
    var title = tab.querySelector('.tt-title');
    if (!title) return;
    var input = document.createElement('input');
    input.className = 'tt-rename';
    input.type = 'text';
    input.maxLength = 40;
    input.value = entry.label;
    input.setAttribute('aria-label', '重命名终端标签');
    title.classList.add('hidden');
    tab.insertBefore(input, title.nextSibling);
    input.focus();
    input.select();
    var done = false;
    function finish(commit) {
      if (done) return;
      done = true;
      if (commit) renameTab(uid, input.value);
      else renderTabs();
    }
    input.addEventListener('click', function (event) { event.stopPropagation(); });
    input.addEventListener('dblclick', function (event) { event.stopPropagation(); });
    input.addEventListener('keydown', function (event) {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', function () { finish(true); });
  }

  function onTabDblClick(event) {
    if (event.target.closest && event.target.closest('[data-close]')) return;
    var tab = event.target.closest ? event.target.closest('.terminal-tab') : null;
    if (!tab) return;
    event.preventDefault();
    beginRename(tab.getAttribute('data-uid'));
  }

  /* ---------- 终端右键菜单（粘贴 / 复制 / 全选 / 清空 / 重命名 / 关闭） ----------
     菜单 DOM 动态创建（不改 index.html），挂在 body 上按视口夹取位置。 */
  /* 剪贴板：优先 Tauri 的 clipboardManager，回退 navigator.clipboard（WebView2 支持）。 */
  function readClipboardText() {
    return new Promise(function (resolve) {
      var settled = false;
      function finish(value) { if (!settled) { settled = true; resolve(str(value)); } }
      try {
        var tauri = window.__TAURI__;
        if (tauri && tauri.clipboardManager && typeof tauri.clipboardManager.readText === 'function') {
          tauri.clipboardManager.readText().then(finish, function () { finish(''); });
          return;
        }
      } catch (err) {}
      try {
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
          navigator.clipboard.readText().then(finish, function () { finish(''); });
          return;
        }
      } catch (err) {}
      finish('');
    });
  }

  /* 粘贴走 xterm 的 paste()：触发 onData → 后端写 pty，bracketed paste 由 xterm 处理。 */
  function pasteInto(entry, text) {
    if (!entry || !entry.term) return false;
    var value = str(text);
    if (!value) return false;
    try { entry.term.paste(value); return true; } catch (err) {}
    return false;
  }

  async function pasteClipboard(uid) {
    var entry = findTerm(uid || state.activeUid);
    if (!entry) return false;
    var text = await readClipboardText();
    if (!text) { toast('剪贴板为空或不可读'); return false; }
    var ok = pasteInto(entry, text);
    if (ok) { try { if (entry.term && entry.term.focus) entry.term.focus(); } catch (err) {} }
    return ok;
  }

  /* 供全局右键菜单（app.js 的 ctxTerminalGroups）调用：同一套菜单渲染，避免自绘第二份菜单。 */
  function contextEntry(uid) { return findTerm(uid || state.activeUid); }

  function hasSelection(uid) {
    var entry = contextEntry(uid);
    try { return !!(entry && entry.term && entry.term.hasSelection && entry.term.hasSelection()); } catch (err) { return false; }
  }

  function copySelection(uid) {
    var entry = contextEntry(uid);
    var selection = '';
    try { selection = entry && entry.term ? entry.term.getSelection() : ''; } catch (err) { selection = ''; }
    if (selection) writeClipboardText(selection);
    return !!selection;
  }

  function selectAllText(uid) {
    var entry = contextEntry(uid);
    try { if (entry && entry.term) entry.term.selectAll(); } catch (err) {}
  }

  function clearTerm(uid) {
    var entry = contextEntry(uid);
    try { if (entry && entry.term) entry.term.clear(); } catch (err) {}
  }

  function closeTerminal(uid) {
    var entry = contextEntry(uid);
    if (entry) closeEntry(entry);
  }

  /* ---------- 新建终端菜单（本地 cmd / PowerShell / 远程） ---------- */
  function menuEl() { return $('terminal-shell-menu'); }
  function refreshMenu() {
    var menu = menuEl();
    if (!menu) return;
    /* v1.33.0 D.3：每次刷新菜单都保证「插入验证记录」在场（幂等，已存在只更新 title）。 */
    ensureValidationMenuItem();
    var session = sessionOf();
    var remoteItem = menu.querySelector('[data-action="remote"]');
    if (remoteItem) {
      var canRemote = !!session;
      /* B1-4 取「点击后 toast 且不建标签」这一支：保持可点，仅弱化视觉 + 给出原因提示 */
      remoteItem.disabled = false;
      remoteItem.classList.toggle('is-unavailable', !canRemote);
      remoteItem.title = canRemote ? '新建远程终端（SSH）' : '请先连接 Remote-SSH（SFTP 模式不支持终端）';
    }
    Array.prototype.forEach.call(menu.querySelectorAll('[data-shell]'), function (item) {
      var on = item.getAttribute('data-shell') === state.localShell;
      item.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  /* ---------- 「插入验证记录」（v1.33.0 D.3） ----------
     目标：把当前激活终端最近 N 行按固定模板插进文档的 `## 验证记录` 小节，
     一次操作 = 一条撤销记录（压栈由 app 层 replaceMarkdown 统一做）。
     N：默认 40，可 1–200；本轮不加设置入口（不得改 ui/index.html），
     由 SF.terminal.setValidationLines(n) 供后续设置面板/脚本驱动。
     模板（写死，需求规格 §D.3 + v1.46.0 §D.1-A）：`### <YYYY-MM-DD HH:MM> · <终端标签>` + 空行 +
     ```text 围栏（N 行原文）+ 空行 + 单行 ```sf-validation JSON；退出码未知时显式写
     `unverified`，**不编造**（xterm 缓冲不含退出码；需求规格 §D.1-A）。 */
  var VALIDATION_LINES_DEFAULT = 40;
  var VALIDATION_LINES_MIN = 1;
  var VALIDATION_LINES_MAX = 200;
  var validationLines = VALIDATION_LINES_DEFAULT;

  function pad2(number) { return (number < 10 ? '0' : '') + number; }

  function validationTimestamp(date) {
    /* 鸭子类型而不是 instanceof Date：跨 realm（jsdom/iframe）传入的 Date 过不了 instanceof。 */
    var d = date && typeof date.getFullYear === 'function' ? date : new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* 终端标签：本地用 shell 名（cmd / PowerShell）；远程用 `remote · <host>`。 */
  function validationTermLabel(entry) {
    if (!entry) return '终端';
    if (entry.kind !== 'remote') return SHELL_TITLE[entry.shell] || 'PowerShell';
    var session = sessionOf(entry.sessionId);
    var host = (session && (session.host || session.hostName || session.name)) || '';
    return 'remote · ' + (host || entry.label || 'SSH');
  }

  function validationTermOf(source) {
    if (source && source.buffer && source.buffer.active) return source;   /* 直接给 term */
    if (source && source.term) return source.term;                        /* 给 entry */
    var entry = activeTerm();
    return entry ? entry.term : null;
  }

  /* 取最近 N 行：entry.term.buffer.active + getLine(y).translateToString(true)。
     贴底时 buffer.length === baseY + rows，与「y ∈ [baseY+rows-N, baseY+rows)」等价；
     不足 N 行按实际行数取；末尾全空白行去掉；不做 ANSI 清理（xterm 缓冲已是解析后纯文本）。
     第二参数可传假 term / 假 entry —— 离线回归脚本据此可直接验证模板与截断。 */
  function captureRecentLines(count, source) {
    var term = validationTermOf(source);
    if (!term || !term.buffer || !term.buffer.active) return [];
    var buf = term.buffer.active;
    if (typeof buf.getLine !== 'function') return [];
    var total = Number(buf.length) || 0;
    if (!(total > 0)) return [];
    var rows = Number(term.rows) || 0;
    var baseY = Number(buf.baseY) || 0;
    var end = baseY + rows;
    if (!(end > 0) || end > total) end = total;
    var want = Math.max(VALIDATION_LINES_MIN,
      Math.min(VALIDATION_LINES_MAX, Math.round(Number(count)) || validationLines));
    var start = Math.max(0, end - want);
    var lines = [];
    for (var y = start; y < end; y += 1) {
      var line = buf.getLine(y);
      lines.push(line && typeof line.translateToString === 'function'
        ? line.translateToString(true)
        : '');
    }
    while (lines.length && !String(lines[lines.length - 1]).trim()) lines.pop();
    return lines;
  }

  /* v1.46.0 D.1-A：验证记录结构化（sf-validation/1）。字段规范化写死：
     退出码仅整数（含负整数）有效，否则 null；耗时 ms 有限数且 ≥0；工具/版本 trim、空→null、超 80 截断；
     status 一律由 exitCode 派生（0→passed、非 0 整数→failed、null→unverified），**永不采信 meta.status**。 */
  var VALIDATION_SCHEMA = 'sf-validation/1';

  function validationToolField(value) {
    if (typeof value !== 'string') return null;
    var text = value.trim();
    if (!text) return null;
    return text.length > 80 ? text.slice(0, 80) : text;
  }

  function validationExitCodeField(value) {
    return (typeof value === 'number' && isFinite(value) && Math.floor(value) === value) ? value : null;
  }

  function validationDurationField(value) {
    return (typeof value === 'number' && isFinite(value) && value >= 0) ? value : null;
  }

  function validationStatusField(exitCode) {
    if (exitCode === null) return 'unverified';
    return exitCode === 0 ? 'passed' : 'failed';
  }

  function validationRecordBlock(lines, label, date, meta) {
    var source = Array.isArray(lines) ? lines : [];
    var body = source.map(function (line) { return String(line == null ? '' : line); }).join('\n');
    var ts = validationTimestamp(date);
    var info = (meta && typeof meta === 'object') ? meta : {};
    var exitCode = validationExitCodeField(info.exitCode);
    /* 键按序固定 10 个：schema, timestamp, label, shell, lines, tool, toolVersion, exitCode, durationMs, status */
    var record = {
      schema: VALIDATION_SCHEMA,
      timestamp: ts,
      label: label == null ? '' : String(label),
      shell: typeof info.shell === 'string' ? info.shell : '',
      lines: source.length,
      tool: validationToolField(info.tool),
      toolVersion: validationToolField(info.toolVersion),
      exitCode: exitCode,
      durationMs: validationDurationField(info.durationMs),
      status: validationStatusField(exitCode)
    };
    return '### ' + ts + ' · ' + label + '\n\n' +
      '```text\n' + body + '\n```\n\n' +
      '```sf-validation\n' + JSON.stringify(record) + '\n```\n';
  }

  /* 幂等注入：菜单项挂在既有 #terminal-shell-menu 内（不改 ui/index.html），已存在则只刷新文案。
     v1.46.0 D.1-A：保持既有 [data-action="validation-record"] 不变，幂等追加第二项
     [data-action="validation-record-meta"]（填写退出码/工具/版本/耗时）。 */
  function ensureValidationMenuItem() {
    var menu = menuEl();
    if (!menu) return null;
    var item = menu.querySelector('[data-action="validation-record"]');
    if (!item) {
      item = document.createElement('button');
      item.type = 'button';
      item.className = 'menu-item';
      item.setAttribute('role', 'menuitem');
      item.setAttribute('data-action', 'validation-record');
      menu.appendChild(item);
    }
    item.textContent = '插入验证记录';
    item.title = '把当前终端最近 ' + validationLines + ' 行按模板插入文档的「验证记录」小节';
    var metaItem = menu.querySelector('[data-action="validation-record-meta"]');
    if (!metaItem) {
      metaItem = document.createElement('button');
      metaItem.type = 'button';
      metaItem.className = 'menu-item';
      metaItem.setAttribute('role', 'menuitem');
      metaItem.setAttribute('data-action', 'validation-record-meta');
      if (item.nextSibling) menu.insertBefore(metaItem, item.nextSibling);
      else menu.appendChild(metaItem);
    }
    metaItem.textContent = '插入验证记录（填写退出码）…';
    metaItem.title = '可填写退出码 / 工具 / 版本 / 耗时（ms）；退出码留空则标记为未验证（unverified）';
    return item;
  }

  function setValidationLines(count) {
    var next = Number(count);
    if (!isFinite(next)) return validationLines;
    validationLines = Math.max(VALIDATION_LINES_MIN,
      Math.min(VALIDATION_LINES_MAX, Math.round(next)));
    ensureValidationMenuItem();
    return validationLines;
  }

  /* 三个失败边界（写死）：无终端 → toast 且不注入空条目；取到的行全空白 → toast；
     无文档 / 非可编辑态由 app 层 appendValidationRecord 兜底 toast，正文 0 改动。
     v1.46.0 D.1-A：第二参 meta 可选；默认菜单项不传 → 全 null + unverified；shell 由当前终端派生。 */
  function insertValidationRecord(count, meta) {
    var entry = activeTerm();
    if (!entry) { toast('请先打开终端'); return false; }
    var lines = captureRecentLines(count, entry);
    if (!lines.length) { toast('终端没有可摘录的输出'); return false; }
    var actions = window.SF && SF.appActions;
    if (!actions || typeof actions.insertValidationRecord !== 'function') {
      toast('插入验证记录不可用：缺少 appActions.insertValidationRecord');
      return false;
    }
    var info = {};
    if (meta && typeof meta === 'object') {
      Object.keys(meta).forEach(function (key) { info[key] = meta[key]; });
    }
    info.shell = entry.kind === 'remote' ? 'remote' : (typeof entry.shell === 'string' ? entry.shell : '');
    var block = validationRecordBlock(lines, validationTermLabel(entry), undefined, info);
    return actions.insertValidationRecord(block) !== false;
  }

  /* ---------- v1.46.0 D.1-A：「插入验证记录（填写退出码）」小对话框 ----------
     用 document.createElement 建（不改 ui/index.html），样式类 validation-meta-*；禁止 window.prompt/confirm。
     退出码：文本，仅 /^-?\d+$/ 有效，否则按空（null）；耗时 ms：数字，有限且 ≥0，否则 null。
     「插入」→ insertValidationRecord(count, meta) 后关闭；「取消」→ 关闭、不注入。 */
  var VALIDATION_META_FIELDS = [
    { key: 'exitCode', label: '退出码', type: 'text', placeholder: '如 0（留空 = 未验证）' },
    { key: 'tool', label: '工具', type: 'text', placeholder: '如 Verilator' },
    { key: 'toolVersion', label: '工具版本', type: 'text', placeholder: '如 5.036' },
    { key: 'durationMs', label: '耗时 ms', type: 'number', placeholder: '如 1234.5' }
  ];
  var validationMetaEl = null;

  function closeValidationMetaDialog() {
    if (validationMetaEl && validationMetaEl.parentNode) validationMetaEl.parentNode.removeChild(validationMetaEl);
    validationMetaEl = null;
  }

  function openValidationMetaDialog(count) {
    if (typeof document === 'undefined' || !document.body) return null;
    closeValidationMetaDialog();
    var dialog = document.createElement('div');
    dialog.className = 'validation-meta-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', '插入验证记录（填写退出码）');
    var title = document.createElement('div');
    title.className = 'validation-meta-title';
    title.textContent = '插入验证记录（填写退出码）';
    dialog.appendChild(title);
    var hint = document.createElement('div');
    hint.className = 'validation-meta-hint';
    hint.textContent = '只写确认过的字段；留空或非法值按 null，状态由退出码派生（不编造）。';
    dialog.appendChild(hint);
    var fields = {};
    VALIDATION_META_FIELDS.forEach(function (def) {
      var row = document.createElement('label');
      row.className = 'validation-meta-row';
      var name = document.createElement('span');
      name.className = 'validation-meta-label';
      name.textContent = def.label;
      var input = document.createElement('input');
      input.type = def.type;
      input.className = 'validation-meta-input';
      input.setAttribute('data-field', def.key);
      input.setAttribute('name', 'validation-' + def.key);
      input.setAttribute('aria-label', def.label);
      if (def.placeholder) input.placeholder = def.placeholder;
      if (def.type === 'number') { input.min = '0'; input.step = 'any'; }
      fields[def.key] = input;
      row.appendChild(name);
      row.appendChild(input);
      dialog.appendChild(row);
    });
    var actions = document.createElement('div');
    actions.className = 'validation-meta-actions';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'validation-meta-cancel';
    cancel.textContent = '取消';
    cancel.addEventListener('click', closeValidationMetaDialog);
    var confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'validation-meta-insert';
    confirm.textContent = '插入';
    confirm.addEventListener('click', function () {
      var exitText = String(fields.exitCode.value == null ? '' : fields.exitCode.value).trim();
      var exitCode = /^-?\d+$/.test(exitText) ? parseInt(exitText, 10) : null;
      var durationText = String(fields.durationMs.value == null ? '' : fields.durationMs.value).trim();
      var durationNum = durationText === '' ? NaN : Number(durationText);
      var durationMs = (isFinite(durationNum) && durationNum >= 0) ? durationNum : null;
      var meta = {
        exitCode: exitCode,
        tool: String(fields.tool.value == null ? '' : fields.tool.value),
        toolVersion: String(fields.toolVersion.value == null ? '' : fields.toolVersion.value),
        durationMs: durationMs
      };
      insertValidationRecord(count, meta);
      closeValidationMetaDialog();
    });
    actions.appendChild(cancel);
    actions.appendChild(confirm);
    dialog.appendChild(actions);
    document.body.appendChild(dialog);
    validationMetaEl = dialog;
    try { fields.exitCode.focus(); } catch (err) {}
    return dialog;
  }

  function setMenuOpen(open) {
    var menu = menuEl();
    var button = $('terminal-new-menu');
    if (!menu || !button) return;
    state.menuOpen = !!open;
    menu.classList.toggle('hidden', !state.menuOpen);
    button.setAttribute('aria-expanded', state.menuOpen ? 'true' : 'false');
    if (state.menuOpen) refreshMenu();
  }
  function toggleMenu(event) {
    if (event) event.preventDefault();
    setMenuOpen(!state.menuOpen);
  }
  function onDocumentPointerDown(event) {
    if (!state.menuOpen) return;
    var menu = menuEl();
    var button = $('terminal-new-menu');
    if (menu && menu.contains(event.target)) return;
    if (button && button.contains(event.target)) return;
    setMenuOpen(false);
  }
  function onMenuClick(event) {
    var item = event.target.closest ? event.target.closest('[data-shell],[data-action]') : null;
    if (!item) return;
    event.preventDefault();
    var shell = item.getAttribute('data-shell');
    var action = item.getAttribute('data-action');
    setMenuOpen(false);
    if (shell) openLocal(shell);
    else if (action === 'remote') openRemote();
    else if (action === 'validation-record') insertValidationRecord();
    else if (action === 'validation-record-meta') openValidationMetaDialog();
    else if (action === 'copy-buffer') copyActiveBuffer();
    else if (action === 'search') openTermSearch();
  }

  /* Ctrl+` 新建本地终端；Ctrl+Shift+` 只切换面板显隐（B9-1/B9-2）。Esc 不劫持（B9-3）。 */
  function onKeyDown(event) {
    if (!event || event.altKey || !event.ctrlKey) return;
    if(event.shiftKey && event.code==='Backslash' && els.panel?.contains(event.target)){
      event.preventDefault();event.stopPropagation();toggleSplit();return;
    }
    var key = event.key || '';
    if (key !== '`' && key !== '~' && event.code !== 'Backquote') return;
    event.preventDefault();
    if (event.shiftKey) {
      if (SF.dock?.isPanelVisible?.('terminal')) SF.dock.closePanel('terminal');
      else showPanel();
      scheduleFit();
      return;
    }
    openLocal(state.localShell);
  }

  function init() {
    if (state.ready) return;
    state.ready = true;
    els.panel = $('terminal-panel');
    if (!els.panel) return;
    els.tabs = $('terminal-tabs');
    if(els.tabs)SF.tabOrder?.bind(els.tabs,'.terminal-tab',tab=>tab.dataset.uid,(from,to,after)=>{
      if(SF.tabOrder.move(state.terms,from,to,after,t=>t.uid))renderTabs();
    });
    els.body = $('terminal-body');
    bindPanes();
    var newBtn = $('terminal-new');
    if (newBtn) newBtn.addEventListener('click', function (event) {
      event.preventDefault();
      openTerminal();
    });
    var menuBtn = $('terminal-new-menu');
    if (menuBtn) menuBtn.addEventListener('click', toggleMenu);
    var menu = menuEl();
    if (menu) menu.addEventListener('click', onMenuClick);
    /* v1.33.0 D.3：启动即注入「插入验证记录」（幂等；与 ensureX11Chip 同一范式，
       不依赖菜单先被打开一次）。 */
    ensureValidationMenuItem();
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    if (els.tabs) {
      els.tabs.addEventListener('click', onTabClick);
      els.tabs.addEventListener('dblclick', onTabDblClick);
    }
    /* 右键菜单统一走 app.js 的全局菜单（document 捕获阶段），这里不再自绘。 */
    window.addEventListener('resize', scheduleFit);
    watchDevicePixelRatio();
    var floatBtn = $('terminal-detach');
    if (floatBtn) floatBtn.addEventListener('click', function (event) { event.preventDefault(); toggleFloating(); });
    $('terminal-empty')?.addEventListener('click', function (event) {
      var action = event.target.closest('button')?.dataset.launch;
      if (action === 'remote') SF.dock?.revealPanel?.('remote');
      else if (action === 'powershell' || action === 'cmd') openLocal(action);
    });
    /* 内置 X Server（终端 X11）：按需启动（不再随应用启动后台拉起，避免拖慢启动），
       端口冲突自动顺延到 6001..6019；Remote-SSH 连接前自动启动一次，
       并在 SSH 会话通道发 x11-req（x11-req → x11 通道 → 本机端口），
       远端终端里直接跑 xclock/xterm 即可，无需手动 DISPLAY / ssh -R。 */
    var x11Chip = null;
    var x11LastError = '';
    /* 状态胶囊注入 #tabbar（不改 index.html）：X Server 是否已开 / 探测到外部 X Server 一眼可见 */
    function ensureX11Chip() {
      if (x11Chip || !document.getElementById('tabbar')) return x11Chip;
      x11Chip = document.createElement('button');
      x11Chip.id = 'x11-indicator';
      x11Chip.type = 'button';
      x11Chip.className = 'x11-chip';
      x11Chip.setAttribute('aria-live', 'polite');
      x11Chip.setAttribute('aria-haspopup','dialog');
      x11Chip.setAttribute('aria-expanded','false');
      x11Chip.addEventListener('click', event=>{event.preventDefault();showDisplayMenu();});
      /* 状态胶囊与「浏览跳转历史」同组左对齐：紧跟在 #nav-history 之后 */
      var bar = document.getElementById('tabbar');
      var nav = document.getElementById('nav-history');
      /* 齿轮在左、胶囊在右：有齿轮就插到齿轮之后，否则紧跟历史按钮 */
      var gear = document.getElementById('btn-settings-gear');
      var at = (gear && gear.parentNode === bar) ? gear.nextSibling
        : ((nav && nav.parentNode === bar) ? nav.nextSibling : null);
      if (at) at.parentNode.insertBefore(x11Chip, at);
      else bar.appendChild(x11Chip);
      return x11Chip;
    }
    let displayStatus=null, statusSeq=0, changing=false, view, targetId='';
    function currentDisplay() {
      const entry=activeTerm();
      const terminal=entry?.kind==='remote'&&!entry.exited&&!entry.suspended&&sessionOf(entry.sessionId)?entry:null;
      const session=sessionOf(terminal?.sessionId);
      const on=!!displayStatus?.running;
      const stage=terminal?.x11?(on&&!terminal.displayExpired?'ready':'expired'):
        terminal?'text':on?'local':'off';
      return {terminal,session,on,stage};
    }
    function updateX11Chip() {
      const chip=ensureX11Chip();
      if(!chip)return;
      const {stage,session,terminal,on}=currentDisplay();
      const names={ready:'X11 已转发',text:'X11 未转发',expired:'X11 需重开',local:'X11 仅本机',off:'X11 未运行'};
      chip.dataset.on=on?'1':'0';
      chip.dataset.stage=stage;
      if(chip.textContent!==names[stage])chip.textContent=names[stage];
      const endpoint=session?.connected?session.label+(session.port?':'+session.port:''):'未连接远端主机';
      const message=stage==='ready'?'此终端已协商图形转发，可直接运行 GUI 程序。':
        stage==='expired'?'本机显示服务发生变化。请新开图形终端，原窗口不会自动恢复。':
        stage==='text'?'这个终端没有转发 DISPLAY。请新建图形终端。':
        session?.connected?'打开新终端后才能在远端运行图形程序。':'先从远程面板连接主机。';
      chip.title=names[stage]+' · '+message+'\n请仅在可信主机的连接选项中开启 X11 转发';
      if(!view || view.hidden)return;
      targetId=session?.sessionId||'';
      $('x11-local-state').textContent=on?'运行中 · '+displayStatus.display:changing?'处理中…':'未运行';
      const p=displayStatus?.profile;
      const mode={multi:'多窗口',window:'桌面窗口',fullscreen:'全屏桌面'};
      const clip={off:'剪贴板隔离',explicit:'显式复制',shared:'共享剪贴板'};
      const graphics=p?.graphics==='off'?'GLX 关闭':displayStatus?.software?'软件渲染':p?.graphics==='wgl'?'WGL':'自动渲染';
      $('x11-service-info').textContent=on?(p?[mode[p.mode],clip[p.clipboard],graphics,p.dpi?p.dpi+' DPI':'自动 DPI'].join(' · '):
        (displayStatus.binary?.split(/[\\/]/).pop()||'外部显示服务')):'按需启动 · 仅对授权的新会话转发';
      $('x11-local-action').textContent=on?'停止服务':'启动服务';
      $('x11-local-action').disabled=changing;
      $('x11-inspect').disabled=!on||changing;
      $('x11-session-title').textContent=terminal?'当前远程终端':'当前远程会话';
      $('x11-session-host').textContent=endpoint;
      $('x11-session-note').textContent=x11LastError||message;
      $('x11-session-open').textContent=targetId?'新建 X11 终端':'打开远程面板';
      $('x11-session-open').disabled=changing;
    }
    function hideDisplayMenu(restore=false) {
      if(view)view.hidden=true;
      x11Chip?.setAttribute('aria-expanded','false');
      if(restore)x11Chip?.focus();
    }
    async function inspectDisplay() {
      const label=$('x11-version');
      if(!label || !displayStatus?.running)return;
      const port=displayStatus.port;
      const seq=++inspectSeq;
      label.textContent='正在协商…';
      try{
        const result=await api.xserverDiagnose();
        if(seq!==inspectSeq || !displayStatus?.running || port!==displayStatus.port)return;
        const xi=result?.checks?.find(c=>c.name==='XInput2');
        const ext=result?.checks?.find(c=>c.name==='显示扩展');
        $('x11-caps').textContent=ext?.ok?ext.detail:'';
        label.textContent=xi?.detail||'未取得版本';
        label.dataset.ready=String(!!xi?.ok);
      }catch(err){if(seq===inspectSeq)label.textContent=errMsg(err);}
    }
    let inspectSeq=0;
    function showDisplayMenu(){
      if(view&&!view.hidden){hideDisplayMenu();return;}
      if(!view){
        view=document.createElement('section');
        view.id='x11-popover';
        view.setAttribute('role','dialog');view.setAttribute('aria-label','X11 图形转发');
        view.innerHTML='<header><strong>X11 图形转发</strong><button type="button" id="x11-menu-close" aria-label="关闭">×</button></header>'+
          '<div class="x11-row"><span>本机显示服务</span><span id="x11-local-state"></span><button id="x11-local-action" type="button"></button></div>'+
          '<div id="x11-service-info"></div>'+
          '<div class="x11-row"><span>显示配置</span><span>窗口、剪贴板、OpenGL</span><button id="x11-settings" type="button">设置</button></div>'+
          '<div class="x11-row"><span>XInput2</span><span id="x11-version">尚未检测</span><button id="x11-inspect" type="button">检测</button></div>'+
          '<small id="x11-caps" title="服务声明的扩展，实际应用兼容性还需分别测试"></small>'+
          '<div class="x11-current"><small id="x11-session-title"></small><strong id="x11-session-host"></strong>'+
          '<p id="x11-session-note" role="status"></p><button id="x11-session-open" type="button"></button></div>';
        document.body.append(view);
        $('x11-local-action').onclick=toggleX11;
        $('x11-settings').onclick=()=>{hideDisplayMenu();SF.appActions.openSettings('X Server（终端 X11）');};
        $('x11-inspect').onclick=inspectDisplay;
        $('x11-menu-close').onclick=()=>hideDisplayMenu(true);
        $('x11-session-open').onclick=()=>{
          const session=targetId;
          hideDisplayMenu();
          if(session)SF.remote?.openDisplayTerminal?.(session);
          else SF.dock?.revealPanel?.('remote');
        };
        document.addEventListener('pointerdown',event=>{
          if(!view.hidden&&!view.contains(event.target)&&!x11Chip.contains(event.target))hideDisplayMenu();
        },true);
        document.addEventListener('keydown',event=>{
          if(event.key==='Escape'&&!view.hidden){event.preventDefault();event.stopPropagation();hideDisplayMenu(true);}
        },true);
        window.addEventListener('resize',()=>hideDisplayMenu());
      }
      view.hidden=false;
      x11Chip.setAttribute('aria-expanded','true');
      updateX11Chip();
      const spot=x11Chip.getBoundingClientRect();
      view.style.left=Math.max(6,Math.min(innerWidth-view.offsetWidth-8,spot.left))+'px';
      view.style.top=Math.max(0,spot.bottom+6)+'px';
      $('x11-session-open').focus();
      refreshX11Status(true);
    }
    function refreshX11Status(inspect=false) {
      if(document.hidden||changing||!api.xserverStatus)return;
      const seq=++statusSeq;
      Promise.resolve(api.xserverStatus()).then(st=>{
        if(seq!==statusSeq)return;
        applyX11Status(st);
        if(inspect&&view&&!view.hidden)inspectDisplay();
      }).catch(()=>{});
    }

    function initXserverSettings() {
      var cmdEl = $('settings-xserver-cmd');
      var argsEl = $('settings-xserver-args');
      var saveBtn = $('xserver-save-restart');
      var diagBtn = $('xserver-diagnose');
      const locationOut=$('xserver-location-result');
      if(locationOut&&api.xserverLocation){
        const setDirectory=async action=>{
          try{
            const dir=await api.xserverLocation(action);
            locationOut.textContent=dir?'X11 工作目录 · '+dir:'X11 工作目录 · 自动选择';
          }catch(err){if(action!=='get')toast(errMsg(err));}
        };
        $('xserver-location')?.addEventListener('click',()=>setDirectory('choose'));
        $('xserver-location-reset')?.addEventListener('click',()=>setDirectory('default'));
        setDirectory('get');
      }
      var out = $('xserver-diag-out');
      if (!cmdEl || !api.xserverSetBackend) return;
      var store = (window.SF && SF.settings) ? SF.settings : null;
      cmdEl.value = store ? (store.get('sf-desk-xserver-cmd', '') || '') : '';
      if (argsEl) argsEl.value = store ? (store.get('sf-desk-xserver-args', '') || '') : '';
      const panel=$('x11-profile'),saveOnly=$('xserver-save'),auto=$('x11-autostart'),size=$('x11-size');
      const options=Object.fromEntries(Array.from(panel.querySelectorAll('[data-xoption]'),field=>[field.dataset.xoption,field]));
      const profileKey='sf-desk-xserver-profile',autoKey='sf-desk-xserver-autostart';
      const saved=store?.get(profileKey,{})||{};
      function populateMonitors(screens,current){
        options.monitor.length=1;
        screens.slice(0,16).forEach(s=>options.monitor.add(new Option('显示器 '+s.order+' · '+s.width+' × '+s.height,String(s.order))));
        if(current>0&&current<=16&&!Array.from(options.monitor.options).some(o=>o.value===String(current))){
          options.monitor.add(new Option('显示器 '+current+' · 未检测到',String(current)));
        }
        options.monitor.value=String(current||0);
      }
      populateMonitors([],saved.monitor);
      for(const [key,field] of Object.entries(options)){
        if(field.type==='checkbox')field.checked=saved[key]===true;
        else if(field.tagName==='SELECT'){
          if(Array.from(field.options).some(o=>o.value===String(saved[key])))field.value=saved[key];
        }else if(Number.isInteger(saved[key])&&saved[key]>=0&&saved[key]<=99)field.value=saved[key];
      }
      const res=saved.width+'x'+saved.height;
      if(Array.from(size.options).some(o=>o.value===res))size.value=res;
      auto.checked=store?.get(autoKey,false)===true&&!cmdEl.value.trim();
      function syncPolicy(){
        const custom=!!cmdEl.value.trim(),multi=options.mode.value==='multi';
        auto.disabled=custom;
        if(custom)auto.checked=false;
        $('x11-resolution').hidden=options.mode.value!=='window';
        $('x11-policy-hint').textContent=custom?'自定义程序使用下方参数，不能自动预热。窗口和渲染选项仅作用于内置 VcXsrv。':
          (multi?'图形程序使用独立的 Windows 窗口。':'桌面模式需在远端启动窗口管理器才能完整管理窗口。')+
          ' 端口冲突时从所选显示号向后顺延。共享剪贴板时，仅向可信主机授权。';
      }
      panel.addEventListener('change',syncPolicy);cmdEl.addEventListener('input',syncPolicy);syncPolicy();
      function readConfig(){
        const profile={};
        for(const [key,field] of Object.entries(options)){
          profile[key]=field.type==='checkbox'?field.checked:field.hasAttribute('data-number')?Number(field.value):field.value;
        }
        if(profile.mode==='window')[profile.width,profile.height]=size.value.split('x').map(Number);
        return {cmd:cmdEl.value.trim(),args:argsEl.value.trim(),profile,preheat:auto.checked&&!cmdEl.value.trim()};
      }
      function applyBackend(conf){return api.xserverSetBackend(conf.cmd,conf.args,conf.profile);}
      const initial=readConfig();
      let committed=initial;
      SF.displayPreferences={
        restore(){
          cmdEl.value=committed.cmd;argsEl.value=committed.args;auto.checked=committed.preheat;
          const p=committed.profile;
          for(const [key,field] of Object.entries(options)){
            if(field.type==='checkbox')field.checked=p[key];
            else field.value=String(p[key]);
          }
          size.value=(p.width||0)+'x'+(p.height||0);
          syncPolicy();
          api.invoke('panel_desktop').then(desktop=>{
            if(desktop?.screens&&SF.screenLayout)populateMonitors(SF.screenLayout.monitors(desktop),Number(options.monitor.value));
          }).catch(()=>{});
        },
        dirty:()=>JSON.stringify(committed)!==JSON.stringify(readConfig())||!options.offset.validity.valid,
        save:()=>saveDisplay(false)
      };
      const initialized=Promise.resolve(applyBackend(initial)).then(async()=>{
        if(!initial.preheat||changing)return;
        changing=true;statusSeq++;updateX11Chip();
        try{applyX11Status(await api.xserverStart());}
        finally{changing=false;updateX11Chip();}
      }).catch(err=>{x11LastError=errMsg(err);updateX11Chip();});
      async function saveDisplay(restart){
        if(changing||!options.offset.reportValidity())return;
        const conf=readConfig();
        await initialized;
        if(changing)return;
        changing=true;statusSeq++;saveBtn.disabled=saveOnly.disabled=true;updateX11Chip();
        try{
          const before=restart?await api.xserverStatus():null;
          if(before?.running&&!window.confirm('重启将断开当前 X11 窗口，请先保存远端工作。继续重启吗？'))return;
          await applyBackend(conf);
          store?.set('sf-desk-xserver-cmd',conf.cmd);
          store?.set('sf-desk-xserver-args',conf.args);
          store?.set(profileKey,conf.profile);store?.set(autoKey,conf.preheat);
          committed=conf;
          x11LastError='';
          if(!restart){toast('已保存，下次启动显示服务时生效');return true;}
          if(before?.running){applyX11Status(before);applyX11Status(await api.xserverStop());}
          const st=await api.xserverStart();
          applyX11Status(st);
          toast(st?.running?'显示服务已就绪 · '+st.display+'，请新开 X11 终端':'显示服务未就绪');
        }catch(err){
          x11LastError=errMsg(err);toast('X11 配置未能应用 · '+x11LastError);
        }finally{
          changing=false;saveBtn.disabled=saveOnly.disabled=false;updateX11Chip();refreshX11Status(true);
        }
      }
      saveOnly.onclick=()=>saveDisplay(false);
      saveBtn.onclick=()=>saveDisplay(true);
      if (diagBtn) diagBtn.addEventListener('click', function () {
        if (!api.xserverDiagnose) { toast('当前版本不支持诊断'); return; }
        Promise.resolve(api.xserverDiagnose()).then(function (d) {
          if (!out) { toast('诊断：' + ((d && d.detail) || '')); return; }
          var lines = [];
          lines.push('状态：' + (d.running ? '运行中' : '未运行') + ' · ' + d.detail);
          lines.push('后端：' + d.backend + (d.binary ? '（' + d.binary + '）' : ''));
          lines.push('端口：' + d.port + ' · DISPLAY=' + d.display + ' · 日志：' + d.log_path);
          lines.push('');
          (d.checks || []).forEach(function (item) {
            lines.push((item.ok ? '✓ ' : '✗ ') + item.name + '：' + item.detail);
          });
          lines.push('', '--- 日志尾部 ---', d.log_tail || '(空)');
          out.textContent = lines.join('\n');
          out.style.display = 'block';
        }).catch(function (err) { toast('诊断失败：' + errMsg(err)); });
      });
    }
    function applyX11Status(st) {
      const lost=displayStatus?.running && (!st?.running||st.port!==displayStatus.port||
        (st.instance && st.instance!==displayStatus.instance));
      displayStatus=st;
      if(lost) {
        for(const item of state.terms)if(item.x11)item.displayExpired=true;
        SF.remote?.displayStopped?.();
        renderTabs();
      }
      if((lost||!st?.running) && view){
        inspectSeq++;
        $('x11-version').textContent='尚未检测';
        $('x11-caps').textContent='';
        $('x11-version').dataset.ready='false';
      }
      updateX11Chip();
    }
    async function toggleX11() {
      if(changing || !api.xserverStart || !api.xserverStop)return;
      const running=!!displayStatus?.running;
      if(running && !window.confirm('停止本机 X Server 将中断正在显示的远端图形程序。请先保存工作。仍要停止吗？'))return;
      changing=true;statusSeq++;updateX11Chip();
      try{
        const st=await (running?api.xserverStop():api.xserverStart());
        x11LastError='';applyX11Status(st);
        if(st?.running)inspectDisplay();
      }catch(err){
        x11LastError='本机显示服务操作失败 · '+errMsg(err);
        toast(x11LastError);
      }finally{changing=false;updateX11Chip();}
    }
    ensureX11Chip();
    initXserverSettings();
    document.addEventListener('sf:remote-session',updateX11Chip);
    document.addEventListener('sf:terminal-active',updateX11Chip);
    document.addEventListener('sf:x11-refresh',()=>refreshX11Status(false));
    if(api.xserverStatus) {
      refreshX11Status();
      window.setInterval(()=>refreshX11Status(),15000);
    }
    /* 终端字号缩放：在终端面板上 Ctrl+滚轮（也兼容普通滚轮 + Shift 以外的场景不劫持） */
    (function bindFontZoom() {
      document.addEventListener('wheel', function (event) {
        if (!event.ctrlKey) return;
        var target = event.target;
        if (!target || !target.closest) return;
        if (!target.closest('#terminal-panel')||target.closest('#remote-panel')) return;
        event.preventDefault();
        setTermFont(termFont() + (event.deltaY < 0 ? 1 : -1));
      }, { passive: false });
    })();
    restoreShell();
    bindTermEvents();
    refreshMenu();
    watchTheme();
    watchContainer();
    /* 停靠布局：面板由隐藏转可见时重新 fit（C.9/F-18）。事件驱动，不引入定时器轮询。 */
    document.addEventListener('sf:dock-panel-shown', function (event) {
      var detail = event && event.detail;
      if (!detail) return;
      if (detail.id === 'terminal' || detail.id === 'remote') {
        scheduleFit();
        window.setTimeout(scheduleFit, 180);
      }
    });
    /* 拖完 sash / 窗口重新聚焦 / 面板显隐：都补一次 fit，避免终端停在旧行列数 */
    document.addEventListener('sf:sash-drag-end', function () {
      scheduleFit();
      window.setTimeout(scheduleFit, 150);
    });
    /* 拖标签（dock-dragging）没有专门的结束事件：松手后延 60ms 再补 fit，
       那时 dockview 已把 body 上的类移除，不会又落回「拖动中」分支。 */
    document.addEventListener('pointerup', function () {
      if (!state.fitPending) return;
      state.fitPending = false;
      window.setTimeout(scheduleFit, 60);
    }, true);
    document.addEventListener('sf:panels-changed', function () { scheduleFit(); });
    window.addEventListener('focus', function () { scheduleFit(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) scheduleFit(); });
    /* 自定义终端字体（JetBrains Mono / Cascadia）加载完成后字宽会变，必须再 fit 一次。 */
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(function () { scheduleFit(); }).catch(function () {});
    }
    window.setTimeout(scheduleFit, 400);
  }

  document.addEventListener('DOMContentLoaded', function () { init(); });

  return {
    init: init,
    openTerminal: openTerminal,
    openLocal: openLocal,
    openRemote: openRemote,
    openSsh: openSsh,
    parseSshTarget: parseSshTarget,
    parseSshSpec: parseSshSpec,
    shellKind: function () { return state.localShell; },
    toggleFloating: toggleFloating,
    toggleSplit: toggleSplit,
    splitPanes: () => state.pair?.slice() || [],
    activeTerm: activeTerm,
    reportsMouse(node){
      const pane=node.closest?.('.terminal-instance');
      if(!pane||!node.closest('.xterm'))return false;
      const mode=findTerm(pane.dataset.uid)?.term?.modes?.mouseTrackingMode;
      return !!mode&&mode!=='none';
    },
    rehome,
    select:activate,
    directoryFollow(uid,on){const t=findTerm(uid);if(t)t.followDirectory=!!on;},
    sessions:()=>state.terms.map(t=>({uid:t.uid,label:t.label,kind:t.kind,session:t.sessionId,done:t.exited,follow:!!t.followDirectory})),
    duplicate(uid){
      const t=findTerm(uid);if(!t||t.suspended)return;
      return t.kind==='local'?openLocal(t.shell):openRemote(t.sessionId,{x11:!!t.x11});
    },
    renameTab: renameTab,
    beginRename: beginRename,
    pasteClipboard: pasteClipboard,
    closeTerminal: closeTerminal,
    copySelection: copySelection,
    selectAllText: selectAllText,
    clearTerm: clearTerm,
    hasSelection: hasSelection,
    currentInputLine: function (uid) { return inputLineOf(findTerm(uid || state.activeUid)); },
    closeSession: closeSession,
    suspendSession, restoreSession,
    closeAll: closeAll,
    count: function () { return state.terms.length; },
    terms: function () {
      return state.terms.map(function (item) {
        return {
          uid: item.uid, kind: item.kind || 'remote', shell: item.shell || '',
          label: item.label, pid: item.pid || 0, termId: item.termId, exited: !!item.exited, suspended:!!item.suspended
        };
      });
    },
    isPanelOpen: function () { return !!(els.panel && !els.panel.classList.contains('hidden')); },
    /* v1.33.0 D.3：验证记录摘录（回归脚本可直接调；第二参数可传假 term / entry 做离线验证） */
    /* 统一查找面板的入口：按焦点所在终端返回查找目标（find.js 的 Ctrl+F 路由用） */
    findTargetFor: function (host) { return findTarget(host?.dataset.uid?findTerm(host.dataset.uid):undefined); },
    captureRecentLines: captureRecentLines,
    buildValidationRecord: validationRecordBlock,
    insertValidationRecord: insertValidationRecord,
    openValidationMetaDialog: openValidationMetaDialog,
    setValidationLines: setValidationLines,
    validationLines: function () { return validationLines; },
    /* 输入编码（回归脚本直接用真实实现做字节级断言） */
    encodeInput: encodeText
  };
})();
