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
  var api = window.SF.api;
  var state = {
    terms: [],
    activeUid: '',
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
    fitPending: false,
    dock: 'bottom',
    floating: null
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
  var SHELL_TITLE = { cmd: 'cmd', powershell: 'PowerShell' };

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

  function sessionOf() {
    if (!SF.remote || typeof SF.remote.sessionInfo !== 'function') return null;
    var session = SF.remote.sessionInfo();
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

  function hostSecretKey(spec, kind) {
    if (!spec || !spec.host) return '';
    var user = str(spec.user);
    var host = str(spec.host).trim().toLowerCase();
    var port = Number(spec.port) || 22;
    return 'ssh:' + user + '@' + host + ':' + port + ':' + (kind === 'passphrase' ? 'passphrase' : 'password');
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

  /* 手敲 ssh 的场景：PTY 回显把按键原样送进 onData，这里攒一行、回车时把标签改成 user@host。
     攒下的 cmdBuf 只在读不到 buffer 时兜底；按上键调历史时以 buffer 为准。 */
  function watchSshCommand(entry) {
    if (!entry || !entry.term || entry.sshWatch) return;
    entry.sshWatch = true;
    entry.cmdBuf = '';
    try {
      entry.term.onData(function (data) {
        if (!data) return;
        if (data === '\r' || data === '\n') {
          var line = inputLineOf(entry) || str(entry.cmdBuf).trim();
          entry.cmdBuf = '';
          if (!line) return;
          var spec = parseSshSpec(line);
          if (spec) {
            applyLabel(entry, spec.label);
            recordSshSpec(spec);
            if (!entry.autoSsh) {
              entry.autoSsh = {
                host: spec.host,
                port: spec.port,
                user: spec.user,
                keyPath: spec.keyPath,
                cwd: '',
                state: 'auth',
                tail: '',
                secret: '',
                passphrase: '',
                secretKey: hostSecretKey(spec, 'password'),
                passphraseKey: hostSecretKey(spec, 'passphrase'),
                sentPw: false,
                inputBuf: ''
              };
            }
          }
          return;
        }
        if (data === '\x7f' || data === '\b') { entry.cmdBuf = entry.cmdBuf.slice(0, -1); return; }
        if (data.length === 1) { if (data >= ' ') entry.cmdBuf += data; return; }
        if (/[\x00-\x1f\x7f]/.test(data)) { entry.cmdBuf = ''; return; }
        entry.cmdBuf += data;
      });
    } catch (err) {}
  }

  /* ---------- SSH 自动终端：打开本地终端 → 输入 ssh → 等提示自动填密码 → 登录后 cd 远端目录 ---------- */
  function stripTermAnsi(text) {
    return str(text)
      .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/\x1b[()][0-9A-Za-z]/g, '');
  }

  function bytesToText(bytes) {
    if (!bytes || !bytes.length) return '';
    try {
      if (typeof window.TextDecoder === 'function') return new window.TextDecoder('utf-8').decode(bytes);
    } catch (err) {}
    var text = '';
    for (var i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
    return text;
  }

  function sendLocalInput(entry, text) {
    if (!entry || !entry.termId) return;
    try {
      api.localTermWrite(entry.termId, encodeText(text)).catch(function () {});
    } catch (err) {}
  }

  async function saveCapturedSecret(entry, a, secret) {
    if (!secret) return;
    var key = a.secretKey || hostSecretKey(a, 'password');
    a.secretKey = key;
    if (api && typeof api.sshSecretSave === 'function') {
      try { await api.sshSecretSave(key, secret); } catch (err) {}
    }
    recordSshSpec(a);
  }

  function capturePasswordInput(entry, data) {
    var a = entry.autoSsh;
    if (!a || !(a.awaitingPassword || a.awaitingPassphrase)) return;
    var text = str(data);
    for (var i = 0; i < text.length; i += 1) {
      var ch = text.charAt(i);
      if (ch === '\r' || ch === '\n') {
        var secret = a.inputBuf || '';
        a.inputBuf = '';
        a.awaitingPassword = false;
        a.awaitingPassphrase = false;
        a.sentPw = true;
        a.state = 'login';
        a.tail = '';
        if (secret) {
          a.secret = secret;
          saveCapturedSecret(entry, a, secret);
        }
        return;
      }
      if (ch === '\x7f' || ch === '\b') { a.inputBuf = a.inputBuf.slice(0, -1); continue; }
      if (ch >= ' ') a.inputBuf += ch;
    }
  }

  async function trySendSecret(entry, kind) {
    var a = entry.autoSsh;
    if (!a) return;
    var isPassphrase = kind === 'passphrase';
    var key = isPassphrase ? (a.passphraseKey || hostSecretKey(a, 'passphrase')) : (a.secretKey || hostSecretKey(a, 'password'));
    var secret = isPassphrase ? str(a.passphrase) : str(a.secret);
    if (!secret && api && typeof api.sshSecretGet === 'function') {
      try { secret = str(await api.sshSecretGet(key)); } catch (err) { secret = ''; }
    }
    if (!entry.autoSsh || entry.autoSsh !== a) return;
    if (!secret) return; /* 没有保存的凭据：等用户手输，capturePasswordInput 会保存 */
    if (isPassphrase) a.passphrase = secret;
    else a.secret = secret;
    a.awaitingPassword = false;
    a.awaitingPassphrase = false;
    a.sentPw = true;
    a.state = 'login';
    a.tail = '';
    sendLocalInput(entry, secret + '\r');
    /* 手输密码的路径不会经过这里，但自动发送后把输入缓冲清掉，避免误捕。 */
    a.inputBuf = '';
  }

  /* 仅在本地终端（kind === 'local'）的输出上跑自动 SSH 状态机。 */
  function feedAutoSsh(entry, text) {
    var a = entry && entry.autoSsh;
    if (!a || a.state === 'done') return;
    var clean = stripTermAnsi(text).replace(/\r\n/g, '\n').replace(/\r/g, '');
    a.tail = (str(a.tail) + clean).slice(-800);
    var tail = a.tail;
    if (a.state === 'boot') {
      if (!/(?:^|\n)[^\n]*[>$#]\s*$/.test(tail)) return;
      var cmd = 'ssh';
      if (Number(a.port) && Number(a.port) !== 22) cmd += ' -p ' + Number(a.port);
      if (a.keyPath) cmd += ' -i "' + String(a.keyPath).replace(/"/g, '\\"') + '"';
      cmd += ' ' + (a.user ? a.user + '@' : '') + a.host + '\r';
      a.state = 'auth';
      a.tail = '';
      sendLocalInput(entry, cmd);
      return;
    }
    if (/(?:yes\/no|continue connecting)[^\n]*\??\s*$/i.test(tail)) {
      if (a.state !== 'yes') {
        a.state = 'yes';
        sendLocalInput(entry, 'yes\r');
      }
      return;
    }
    if (a.state === 'yes') { a.state = 'auth'; a.tail = ''; }
    if (a.state === 'auth') {
      if (/passphrase[^\n]*:\s*$/i.test(tail)) {
        a.awaitingPassphrase = true;
        a.awaitingPassword = false;
        a.state = 'passphrase';
        a.inputBuf = '';
        trySendSecret(entry, 'passphrase');
        return;
      }
      if (/password[^\n]*:\s*$/i.test(tail) || /密码[^\n]*[:：]\s*$/.test(tail)) {
        a.awaitingPassword = true;
        a.awaitingPassphrase = false;
        a.state = 'pw';
        a.inputBuf = '';
        trySendSecret(entry, 'password');
        return;
      }
      return;
    }
    if (a.state === 'pw' || a.state === 'passphrase') return;
    if (a.state === 'login') {
      if (/(?:^|\n)[^\n]*[#$>]\s*$/.test(tail)) {
        if (a.cwd) {
          var dir = str(a.cwd).replace(/'/g, "'\\''");
          a.cwd = '';
          sendLocalInput(entry, "cd '" + dir + "'\r");
        }
        a.state = 'done';
        a.tail = '';
      }
    }
  }

  /* 远程列表点击 / 历史点击：自动开本地终端并执行 ssh（有保存凭据则自动填密码），登录后 cd 到远端目录。 */
  async function openSsh(spec) {
    if (!spec || !spec.host) return null;
    var port = Number(spec.port) || 22;
    var host = str(spec.host);
    var user = str(spec.user);
    var password = str(spec.password);
    var passphrase = str(spec.passphrase);
    var secretKey = str(spec.secretKey) || hostSecretKey({ host: host, user: user, port: port }, 'password');
    var passphraseKey = str(spec.passphraseKey) || hostSecretKey({ host: host, user: user, port: port }, 'passphrase');
    if (!password && api && typeof api.sshSecretGet === 'function') {
      try { password = str(await api.sshSecretGet(secretKey)); } catch (err) { password = ''; }
    }
    if (!passphrase && api && typeof api.sshSecretGet === 'function') {
      try { passphrase = str(await api.sshSecretGet(passphraseKey)); } catch (err) { passphrase = ''; }
    }
    var autoSsh = {
      host: host,
      port: port,
      user: user,
      keyPath: str(spec.keyPath),
      cwd: str(spec.cwd),
      label: str(spec.label) || (user ? user + '@' + host : host),
      secretKey: secretKey,
      passphraseKey: passphraseKey,
      password: password,
      passphrase: passphrase,
      state: 'boot',
      tail: '',
      secret: password,
      sentPw: false,
      inputBuf: ''
    };
    var entry = await openLocal(state.localShell, { autoSsh: autoSsh });
    if (entry) applyLabel(entry, autoSsh.label);
    return entry;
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
        entry.fit.fit();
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
    return !!(cl && (cl.contains('sash-dragging') || cl.contains('dock-dragging')));
  }
  function scheduleFit() {
    if (state.fitTimer) { window.clearTimeout(state.fitTimer); state.fitTimer = 0; }
    if (layoutDragging()) { state.fitPending = true; return; }
    /* 双帧：dockview 先改容器、xterm 再按最终盒模型 fit，避免量到中间态 */
    state.fitTimer = window.setTimeout(function () {
      state.fitTimer = 0;
      state.terms.forEach(fitEntry);
      var raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : function (fn) { window.setTimeout(fn, 0); };
      raf(function () {
        raf(function () {
          state.terms.forEach(fitEntry);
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
      if (item.termId === termId && (!sessionId || item.sessionId === sessionId)) return item;
    }
    return null;
  }

  function renderTabs() {
    if (!els.tabs) return;
    els.tabs.innerHTML = state.terms.map(function (item) {
      var kindText = item.kind === 'local' ? '本地' : 'SSH';
      return '<div class="terminal-tab' + (item.uid === state.activeUid ? ' active' : '') +
        (item.exited ? ' exited' : '') + '" data-uid="' + esc(item.uid) + '" role="tab"' +
        ' aria-selected="' + (item.uid === state.activeUid ? 'true' : 'false') + '"' +
        ' title="' + esc(item.label + (item.shell ? '（' + (SHELL_TITLE[item.shell] || item.shell) + '）' : '')) + '">' +
        '<span class="tt-kind">' + esc(kindText) + '</span>' +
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
    /* 只有切换目标才重建标签条：重建会替换 DOM，双击第二下落在新节点上就认不出 dblclick，
       右键菜单也会在重建中丢掉引用。同一标签重复点击保持 DOM 不动。 */
    var changed = state.activeUid !== uid;
    state.activeUid = uid;
    if (changed) renderTabs();
    if (entry.el) {
      state.terms.forEach(function (item) {
        if (item.el) item.el.classList.toggle('active', item.uid === uid);
      });
    }
    /* 面板从隐藏切到可见后重排一次：xterm 在 display:none 期间量到的滚动条尺寸可能已过期 */
    scheduleFit();
    try { if (entry.term && entry.term.focus) entry.term.focus(); } catch (err) {}
  }

  function disposeEntry(entry) {
    if (!entry) return;
    /* 先卸插件再 dispose 终端：WebGL 上下文与 FitAddon 的 ResizeObserver 都需要显式清理。 */
    try { if (entry.webgl) entry.webgl.dispose(); } catch (err) {}
    try { if (entry.fit) entry.fit.dispose(); } catch (err) {}
    try { if (entry.unicode) entry.unicode.dispose(); } catch (err) {}
    if (entry.term) {
      try { entry.term.dispose(); } catch (err) {}
    }
    if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    entry.term = null;
    entry.el = null;
    entry.fit = null;
    entry.webgl = null;
    entry.unicode = null;
  }

  async function closeEntry(entry) {
    if (!entry) return;
    var index = state.terms.indexOf(entry);
    if (index >= 0) state.terms.splice(index, 1);
    disposeEntry(entry);
    /* 按 kind 路由关闭（本地 → local_term_close；远程 → remote_term_close），两者都幂等 */
    if (entry.termId) {
      try {
        if (entry.kind === 'local') await api.localTermClose(entry.termId);
        else if (entry.sessionId) await api.remoteTermClose(entry.sessionId, entry.termId);
      } catch (err) {}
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
      entry.term = new window.Terminal({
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
  function rebuildWebgl(entry) {
    if (!entry || !entry.term || !window.WebglAddon || !window.WebglAddon.WebglAddon) return;
    try { if (entry.webgl) entry.webgl.dispose(); } catch (err) { /* ignore */ }
    entry.webgl = null;
    try {
      entry.webgl = new window.WebglAddon.WebglAddon();
      entry.webgl.onContextLoss(function () {
        try { if (entry.webgl) entry.webgl.dispose(); } catch (err) { /* ignore */ }
        entry.webgl = null;
      });
      entry.term.loadAddon(entry.webgl);
    } catch (err) {
      entry.webgl = null; /* 无 WebGL2 / 驱动被禁：回退 DOM 渲染 */
    }
  }

  function watchDevicePixelRatio() {
    if (!window.matchMedia) return;
    var query = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
    if (!query || !query.addEventListener) return;
    query.addEventListener('change', function () {
      state.terms.forEach(function (entry) {
        rebuildWebgl(entry);
        try {
          if (entry.term) entry.term.refresh(0, Math.max(0, entry.term.rows - 1));
        } catch (err) { /* ignore */ }
      });
      scheduleFit();
      watchDevicePixelRatio();
    });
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
    binding.listeners = [];
    var last = { query: '', opts: null };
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
      kind: 'terminal',
      el: els.body || els.panel || document.body,
      canReplace: false,      // 终端是输出流，替换按钮应当置灰而不是静默无反应
      search: function (query, opts) {
        last = { query: query || '', opts: opts };
        if (!query) { target.search.clearDecorations(); return { count: 0, index: -1 }; }
        binding.results = { count: 0, index: -1 };
        try { target.search.findNext(query, withOpts(opts)); } catch (err) { /* ignore */ }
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
      if (!state.terms.length) hidePanel();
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
    entry.autoSsh = (opts && opts.autoSsh)
      ? Object.assign({}, opts.autoSsh, { state: 'boot', tail: '', inputBuf: '' })
      : null;
    fitEntry(entry);

    entry.term.onData(function (data) {
      if (!entry.termId) return;
      if (entry.autoSsh && (entry.autoSsh.awaitingPassword || entry.autoSsh.awaitingPassphrase)) {
        capturePasswordInput(entry, data);
      }
      try {
        api.localTermWrite(entry.termId, encodeText(data)).catch(function () {});
      } catch (err) {}
    });
    entry.term.onResize(function (size) {
      if (!size || !entry.termId) return;
      try {
        api.localTermResize(entry.termId, size.cols, size.rows).catch(function () {});
      } catch (err) {}
    });

    var opened = null;
    try {
      opened = await api.localTermOpen(entry.term.cols, entry.term.rows, kind, cwdOf());
    } catch (err) {
      disposeEntry(entry);
      if (!state.terms.length) hidePanel();
      toast('打开本地终端失败：' + errMsg(err));
      return null;
    }
    if (!opened || !opened.termId) {
      disposeEntry(entry);
      if (!state.terms.length) hidePanel();
      toast('打开本地终端失败：后端未返回 termId');
      return null;
    }
    entry.termId = opened.termId;
    entry.pid = opened.pid || 0;
    state.lastKind = 'local';
    rememberShell(kind);
    state.terms.push(entry);
    watchSshCommand(entry);
    state.activeUid = uid;
    renderTabs();
    activate(uid);
    scheduleFit();
    refreshMenu();
    return entry;
  }

  /* 打开远程终端（Remote-SSH）。无连接 / SFTP 降级仍按原行为拦截（B7-3/E.9）。 */
  async function openRemote() {
    if (!state.ready) init();
    bindTermEvents();
    var session = sessionOf();
    if (!session) {
      toast('请先连接 Remote-SSH 再新建远程终端');
      return null;
    }
    if (session.mode !== 'agent') {
      toast('远程终端仅在 Remote-SSH 模式可用；当前为 SFTP 降级模式');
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
      if (!state.terms.length) hidePanel();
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

    entry.term.onData(function (data) {
      if (!entry.termId) return;
      try {
        api.remoteTermWrite(entry.sessionId, entry.termId, encodeText(data)).catch(function () {});
      } catch (err) {}
    });
    entry.term.onResize(function (size) {
      if (!size || !entry.termId) return;
      try {
        api.remoteTermResize(entry.sessionId, entry.termId, size.cols, size.rows).catch(function () {});
      } catch (err) {}
    });

    var opened = null;
    try {
      opened = await api.remoteTermOpen(entry.sessionId, entry.term.cols, entry.term.rows);
    } catch (err) {
      disposeEntry(entry);
      if (!state.terms.length) hidePanel();
      toast('打开远端终端失败：' + errMsg(err));
      return null;
    }
    if (!opened || !opened.termId) {
      disposeEntry(entry);
      if (!state.terms.length) hidePanel();
      toast('打开远端终端失败：服务端未返回 termId');
      return null;
    }
    entry.termId = opened.termId;
    state.lastKind = 'remote';
    state.terms.push(entry);
    watchSshCommand(entry);
    state.activeUid = uid;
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
    if (state.lastKind === 'remote' && session && session.mode === 'agent') return openRemote();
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
    if (!entry || !entry.term) return;
    if (payload.kind === 'data') {
      var bytes = b64ToBytes(payload.data);
      entry.bytes = (entry.bytes || 0) + bytes.length;
      try { entry.term.write(bytes); } catch (err) {}
      if (kind === 'local') {
        try { feedAutoSsh(entry, bytesToText(bytes)); } catch (err) {}
      }
      return;
    }
    if (payload.kind === 'exit') {
      var code = payload.code == null ? '未知' : payload.code;
      var shellName = entry.shell === 'cmd' ? 'cmd' : 'PowerShell';
      var otherName = entry.shell === 'cmd' ? 'PowerShell' : 'cmd';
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
        closeEntry(entry).then(function () { return openLocal(otherName === 'cmd' ? 'cmd' : 'powershell', { noFallback: true }); });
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
    var tauri = window.__TAURI__;
    if (!tauri || !tauri.event || typeof tauri.event.listen !== 'function') return;
    /* 两个事件各自独立绑定/防重：单布尔会让第二个 listen 被跳过（本地或远程永远收不到输出） */
    if (!state.bound.remote) {
      state.bound.remote = true;
      try {
        var remotePending = tauri.event.listen('remote-term', function (event) {
          var payload = event && event.payload !== undefined ? event.payload : event;
          handleTermPayload(payload, 'remote');
        });
        if (remotePending && typeof remotePending.catch === 'function') {
          remotePending.catch(function () { state.bound.remote = false; });
        }
      } catch (err) {
        state.bound.remote = false;
      }
    }
    if (!state.bound.local) {
      state.bound.local = true;
      try {
        var localPending = tauri.event.listen('local-term', function (event) {
          var payload = event && event.payload !== undefined ? event.payload : event;
          handleTermPayload(payload, 'local');
        });
        if (localPending && typeof localPending.catch === 'function') {
          localPending.catch(function () { state.bound.local = false; });
        }
      } catch (err) {
        state.bound.local = false;
      }
    }
  }
  /* 兼容旧调用点（app.js/remote.js 早期用 bindRemoteTermEvent 名字） */
  function bindRemoteTermEvent() { bindTermEvents(); }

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
        try {
          if (list[i].kind === 'local') api.localTermClose(list[i].termId).catch(function () {});
          else api.remoteTermClose(list[i].sessionId, list[i].termId).catch(function () {});
        } catch (err) {}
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
      var canRemote = !!(session && session.mode === 'agent');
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
    var session = sessionOf();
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
    var key = event.key || '';
    if (key !== '`' && key !== '~' && event.code !== 'Backquote') return;
    event.preventDefault();
    if (event.shiftKey) {
      if (els.panel && !els.panel.classList.contains('hidden')) hidePanel();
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
    els.body = $('terminal-body');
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
    var dockBtn = $('terminal-dock');
    if (dockBtn) dockBtn.addEventListener('click', function (event) { event.preventDefault(); toggleDock(); });
    var floatBtn = $('terminal-detach');
    if (floatBtn) floatBtn.addEventListener('click', function (event) { event.preventDefault(); toggleFloating(); });
    var sideDock = $('terminal-view-dock');
    if (sideDock) sideDock.addEventListener('click', function (event) { event.preventDefault(); setDock('bottom'); });
    var sideDetach = $('terminal-view-detach');
    if (sideDetach) sideDetach.addEventListener('click', function (event) { event.preventDefault(); toggleFloating(); });
    /* 内置 X Server（终端 X11）：按需启动（不再随应用启动后台拉起，避免拖慢启动），
       端口冲突自动顺延到 6001..6019；Remote-SSH 连接前自动启动一次，
       并在 SSH 会话通道发 x11-req（x11-req → x11 通道 → 本机端口），
       远端终端里直接跑 xclock/xterm 即可，无需手动 DISPLAY / ssh -R。 */
    var x11Btn = $('terminal-view-x11');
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
      x11Chip.addEventListener('click', function (event) { event.preventDefault(); toggleX11(); });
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
    function updateX11Chip(st) {
      var chip = ensureX11Chip();
      if (!chip) return;
      var on = !!(st && st.running);
      var port = (st && st.port) || 6000;
      chip.setAttribute('data-on', on ? '1' : '0');
      chip.textContent = on ? 'X11 已开' : 'X11 未运行';
      var baseTitle = st && st.detail ? st.detail
        : (on ? 'X Server 运行中（127.0.0.1:' + port + '）'
              : (x11LastError ? 'X Server 启动失败：' + x11LastError : 'X Server 未运行'));
      chip.title = baseTitle + (on ? ' · 点击停止' : ' · 点击启动（会重试）');
    }
    function initXserverSettings() {
      var cmdEl = $('settings-xserver-cmd');
      var argsEl = $('settings-xserver-args');
      var saveBtn = $('xserver-save-restart');
      var diagBtn = $('xserver-diagnose');
      var out = $('xserver-diag-out');
      if (!cmdEl || !api.xserverSetBackend) return;
      var store = (window.SF && SF.settings) ? SF.settings : null;
      cmdEl.value = store ? (store.get('sf-desk-xserver-cmd', '') || '') : '';
      if (argsEl) argsEl.value = store ? (store.get('sf-desk-xserver-args', '') || '') : '';
      function applyBackend() {
        return Promise.resolve(api.xserverSetBackend(
          (cmdEl.value || '').trim(),
          argsEl ? (argsEl.value || '').trim() : ''
        ));
      }
      applyBackend().catch(function () {});
      if (saveBtn) saveBtn.addEventListener('click', function () {
        var cmd = (cmdEl.value || '').trim();
        var args = argsEl ? (argsEl.value || '').trim() : '';
        if (store) { store.set('sf-desk-xserver-cmd', cmd); store.set('sf-desk-xserver-args', args); }
        applyBackend().then(function () {
          return api.xserverStop();
        }).then(function () {
          return api.xserverStart();
        }).then(function (st) {
          x11LastError = '';
          applyX11Status(st);
          toast(st && st.running
            ? 'X Server 已按新后端重启：' + ((st && st.detail) || '')
            : 'X Server 未能启动：' + ((st && st.detail) || ''));
        }).catch(function (err) {
          x11LastError = errMsg(err);
          applyX11Status(null);
          toast('X Server 重启失败：' + x11LastError);
        });
      });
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
      var on = !!(st && st.running);
      var display = (st && st.display) || ':0';
      var port = (st && st.port) || 6000;
      if (x11Btn) {
        x11Btn.setAttribute('data-on', on ? '1' : '0');
        x11Btn.classList.toggle('active', on);
        x11Btn.title = (st && st.detail) ||
          (on ? 'X Server 运行中（DISPLAY=' + display + '，端口 ' + port + '；远端连接自动转发 X11）'
              : 'X Server 已停止');
      }
      updateX11Chip(st);
    }
    function toggleX11() {
      if (!api.xserverStart) { toast('X Server 不可用：前端 API 缺少 xserverStart'); return; }
      var running = x11Chip ? x11Chip.getAttribute('data-on') === '1'
        : !!(x11Btn && x11Btn.getAttribute('data-on') === '1');
      var call = running ? api.xserverStop() : api.xserverStart();
      Promise.resolve(call).then(function (st) {
        x11LastError = '';
        applyX11Status(st);
        var on = !!(st && st.running);
        var display = (st && st.display) || ':0';
        var port = (st && st.port) || 6000;
        toast(on
          ? 'X Server 已启动：DISPLAY=' + display + '（127.0.0.1:' + port + '）。远端会话下次连接起自动转发 X11'
          : 'X Server 已停止：远端 X11 转发会失败（需重新启动后再连接）');
      }).catch(function (err) {
        x11LastError = errMsg(err);
        applyX11Status(null);
        toast('X Server 操作失败：' + x11LastError + '（详见终端 X11 按钮提示；可改用 MobaXterm/X410 的 X Server）');
      });
    }
    if (x11Btn) x11Btn.addEventListener('click', function (event) {
      event.preventDefault();
      toggleX11();
    });
    ensureX11Chip();
    initXserverSettings();
    /* 启动时同步真实状态；之后低频探测（外部 X Server 被关闭 / 端口变化都能反映）。
       仅当页面可见时查询，避免后台空转/无谓的本机端口探测。 */
    if (api.xserverStatus) {
      function refreshX11Status() {
        if (document.hidden) return;
        try { Promise.resolve(api.xserverStatus()).then(applyX11Status).catch(function () {}); }
        catch (err) { /* 状态查询失败不影响终端面板 */ }
      }
      refreshX11Status();
      window.setInterval(function () {
        refreshX11Status();
      }, 15000);
    }
    /* 终端字号缩放：在终端面板上 Ctrl+滚轮（也兼容普通滚轮 + Shift 以外的场景不劫持） */
    (function bindFontZoom() {
      document.addEventListener('wheel', function (event) {
        if (!event.ctrlKey) return;
        var target = event.target;
        if (!target || !target.closest) return;
        if (!target.closest('#terminal-panel, #terminal-view-panel')) return;
        event.preventDefault();
        setTermFont(termFont() + (event.deltaY < 0 ? 1 : -1));
      }, { passive: false });
    })();
    initDockResize();
    initFloatingDrag();
    restoreShell();
    try {
      var savedDock = localStorage.getItem('sf-desk-term-dock');
      if (savedDock === 'left' || savedDock === 'bottom') state.dock = savedDock;
      var savedH = parseInt(localStorage.getItem('sf-desk-term-h') || '', 10);
      if (savedH > 0) applyTermHeight(savedH);
      var savedFloat = JSON.parse(localStorage.getItem('sf-desk-term-float') || 'null');
      if (savedFloat && savedFloat.width) state.floating = savedFloat;
    } catch (err) {}
    syncDock();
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
    syncDock: syncDock,
    ensureSideDock: ensureSideDock,
    setDock: setDock,
    toggleDock: toggleDock,
    toggleFloating: toggleFloating,
    activeTerm: activeTerm,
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
    closeAll: closeAll,
    count: function () { return state.terms.length; },
    terms: function () {
      return state.terms.map(function (item) {
        return {
          uid: item.uid, kind: item.kind || 'remote', shell: item.shell || '',
          label: item.label, pid: item.pid || 0, termId: item.termId, exited: !!item.exited
        };
      });
    },
    isPanelOpen: function () { return !!(els.panel && !els.panel.classList.contains('hidden')); },
    /* v1.33.0 D.3：验证记录摘录（回归脚本可直接调；第二参数可传假 term / entry 做离线验证） */
    /* 统一查找面板的入口：按焦点所在终端返回查找目标（find.js 的 Ctrl+F 路由用） */
    findTargetFor: function () { return findTarget(); },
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
