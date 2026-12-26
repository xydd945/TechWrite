/* Shared helpers, themes and path utilities. */
window.SF = (function () {
  'use strict';

  /* DigWriter 工程配色与 VS Code 官方内置主题（ui/js/vscode-themes.js，
     由 tools/build-vscode-themes.js 从 microsoft/vscode 的 themes/*.json 生成）。 */
  var REGISTRY = (window.SF_VSCODE_THEMES || []).slice();
  var DEFAULT_THEME = window.SF_VSCODE_DEFAULT_THEME || 'dark-modern';
  var THEMES = REGISTRY.map(function (t) {
    return { id: t.id, label: t.labelZh || t.label || t.id, kind: t.kind, hc: !!t.hc };
  });
  if (!THEMES.length) {
    THEMES = [
      { id: 'dark-modern', label: 'Dark Modern', kind: 'dark' },
      { id: 'light-modern', label: 'Light Modern', kind: 'light' }
    ];
  }
  /* 旧主题名 → 最接近的 VS Code 主题：既有 localStorage 与已导出的 HTML 不会掉成默认色。 */
  var LEGACY_THEMES = {
    light: 'light-modern',
    dark: 'dark-modern',
    paper: 'solarized-light',
    sepia: 'solarized-light',
    reading: 'quiet-light'
  };
  function themeInfo(id) {
    var next = LEGACY_THEMES[id] || id;
    for (var i = 0; i < THEMES.length; i += 1) if (THEMES[i].id === next) return THEMES[i];
    return THEMES[0];
  }
  function themeKind(id) { return themeInfo(id).kind || 'dark'; }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function debounce(fn, wait) {
    var timer = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(self, args); }, wait);
    };
  }
  /* 空闲调度防抖：先等待用户停止输入，再在浏览器空闲时执行重活，
     避免整页重排/重建与键入、滚动抢主线程。 */
  function idleDebounce(fn, wait, timeout) {
    var timer = 0;
    var idle = 0;
    var cancelIdle = window.cancelIdleCallback;
    var requestIdle = window.requestIdleCallback;
    return function () {
      var args = arguments, self = this;
      clearTimeout(timer);
      if (idle && cancelIdle) { cancelIdle(idle); idle = 0; }
      timer = setTimeout(function () {
        timer = 0;
        if (requestIdle) {
          idle = requestIdle(function () {
            idle = 0;
            fn.apply(self, args);
          }, { timeout: timeout || 1200 });
        } else {
          fn.apply(self, args);
        }
      }, wait);
    };
  }
  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

  /* ---------- 界面缩放与浮层坐标 ----------
     不同 Chromium/WebView 下，getBoundingClientRect 的坐标可能已乘过 zoom，
     也可能没有；这里用两个隐藏探针实测：
     1) 铺满视口的 fixed 探针 → 视口尺寸；
     2) 已知 left/top/尺寸的 fixed 探针 → 矩形坐标与 style 像素的比例。
     所有浮层定位都先把矩形换算到 style 坐标系，再设置 left/top，因此
     任意缩放比例、CSS zoom 或原生缩放都能正确对位。 */
  var probeEl = null;
  var calibEl = null;
  function probeRect() {
    if (!probeEl) {
      probeEl = document.createElement('div');
      probeEl.setAttribute('aria-hidden', 'true');
      probeEl.style.cssText =
        'position:fixed;left:0;top:0;right:0;bottom:0;visibility:hidden;pointer-events:none;z-index:-1';
      (document.body || document.documentElement).appendChild(probeEl);
    }
    return probeEl.getBoundingClientRect();
  }
  function rectStyleScale() {
    if (!calibEl) {
      calibEl = document.createElement('div');
      calibEl.setAttribute('aria-hidden', 'true');
      calibEl.style.cssText =
        'position:fixed;left:100px;top:100px;width:100px;height:100px;visibility:hidden;pointer-events:none;z-index:-1';
      (document.body || document.documentElement).appendChild(calibEl);
    }
    var r = calibEl.getBoundingClientRect();
    var sx = r.width > 0.01 ? r.width / 100 : (r.left > 0.01 ? r.left / 100 : 1);
    var sy = r.height > 0.01 ? r.height / 100 : (r.top > 0.01 ? r.top / 100 : 1);
    return { x: sx > 0 ? sx : 1, y: sy > 0 ? sy : 1 };
  }
  function layoutViewport() {
    var pr = probeRect();
    var sc = rectStyleScale();
    var width = pr.width / sc.x;
    var height = pr.height / sc.y;
    var clientX = window.innerWidth ? width / window.innerWidth : 1;
    var clientY = window.innerHeight ? height / window.innerHeight : 1;
    return {
      width: width,
      height: height,
      zoom: clientY > 0 ? 1 / clientY : 1,
      rectScaleX: sc.x,
      rectScaleY: sc.y
    };
  }
  function uiZoomFactor() {
    return layoutViewport().zoom;
  }
  /* 鼠标视觉坐标 → 矩形坐标（与 getBoundingClientRect 同一坐标系）。 */
  function clientToRectX(x) {
    var pr = probeRect();
    return window.innerWidth ? x * pr.width / window.innerWidth : x;
  }
  function clientToRectY(y) {
    var pr = probeRect();
    return window.innerHeight ? y * pr.height / window.innerHeight : y;
  }

  var TOAST_DURATION_KEY = 'sf-desk-toast-duration';
  var TOAST_DEFAULT_DURATION = 5000;
  var toastTimer = null;

  function toastDuration() {
    var value = NaN;
    try { value = parseInt(localStorage.getItem(TOAST_DURATION_KEY), 10); } catch (e) {}
    if (!isFinite(value) || value < 0) value = TOAST_DEFAULT_DURATION;
    return value;
  }

  function setToastDuration(ms) {
    var value = parseInt(ms, 10);
    if (!isFinite(value) || value < 0) value = TOAST_DEFAULT_DURATION;
    try { localStorage.setItem(TOAST_DURATION_KEY, String(value)); } catch (e) {}
  }

  function hideToast(el) {
    el = el || document.getElementById('toast');
    if (!el) return;
    clearTimeout(toastTimer);
    toastTimer = null;
    el.classList.remove('show');
  }

  function toast(message) {
    var el = document.getElementById('toast');
    if (!el) return;
    if (!el.querySelector('.toast-text')) {
      el.textContent = '';
      var text = document.createElement('span');
      text.className = 'toast-text';
      var close = document.createElement('button');
      close.type = 'button';
      close.className = 'toast-close';
      close.setAttribute('aria-label', '关闭提示');
      close.title = '关闭提示';
      close.textContent = '×';
      close.addEventListener('click', function () { hideToast(el); });
      el.appendChild(text);
      el.appendChild(close);
    }
    var label = el.querySelector('.toast-text');
    label.textContent = message == null ? '' : String(message);
    el.classList.add('show');
    clearTimeout(toastTimer);
    var duration = toastDuration();
    if (duration > 0) {
      toastTimer = setTimeout(function () { hideToast(el); }, duration);
    }
  }

  function basename(path) {
    var p = String(path || '');
    var i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
    return i < 0 ? p : p.slice(i + 1);
  }
  function dirname(path) {
    var p = String(path || '');
    var i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
    return i <= 0 ? '' : p.slice(0, i);
  }
  function extname(path) {
    var name = basename(path);
    var i = name.lastIndexOf('.');
    return i < 0 ? '' : name.slice(i + 1).toLowerCase();
  }
  function resolvePath(base, rel) {
    var value = String(rel || '').replace(/\\/g, '/');
    var baseRaw = String(base || '');
    var win = /^[a-zA-Z]:/.test(baseRaw) || baseRaw.indexOf('\\') >= 0;
    if (/^[a-zA-Z]:\//.test(value) || value.charAt(0) === '/') {
      return win ? value.replace(/\//g, '\\') : value;
    }
    var combined = baseRaw.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + value;
    var prefix = '';
    if (/^[a-zA-Z]:/.test(combined)) { prefix = combined.slice(0, 2); combined = combined.slice(2); }
    var out = [];
    combined.split('/').forEach(function (seg) {
      if (!seg || seg === '.') return;
      if (seg === '..') { if (out.length) out.pop(); }
      else out.push(seg);
    });
    var resolved = prefix + '/' + out.join('/');
    return win ? resolved.replace(/\//g, '\\') : resolved;
  }

  /* 主题下拉按注册表重建：工程主题与 16 套 VS Code 主题只在 vscode-themes.js 里维护一份。 */
  function fillThemeSelect(select) {
    if (!select) return;
    var mark = THEMES.length + '@' + THEMES[0].id;
    if (select.getAttribute('data-sf-filled') === mark) return;
    select.innerHTML = THEMES.map(function (t) {
      return '<option value="' + escapeHtml(t.id) + '">' + escapeHtml(t.label) + '</option>';
    }).join('');
    select.setAttribute('data-sf-filled', mark);
  }

  function applyTheme(id) {
    var theme = themeInfo(id).id;
    document.documentElement.setAttribute('data-theme', theme);
    var select = document.getElementById('theme-select');
    if (select) { fillThemeSelect(select); select.value = theme; }
    /* 画布类视图（图谱/时序图）不读 CSS 变量就不会自己变，靠这个事件重绘。 */
    try { document.dispatchEvent(new CustomEvent('sf-theme', { detail: { theme: theme } })); } catch (e) {}
    return theme;
  }

  /* ---------- 界面动画开关 ---------- */
  var MOTION_KEY = 'sf-desk-motion';
  var systemMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  function motionEnabled() {
    var saved = null;
    try { saved = localStorage.getItem(MOTION_KEY); } catch (e) { saved = null; }
    return saved !== '0' && (saved === '1' || !systemMotion || !systemMotion.matches);
  }
  function applyMotion(enabled) {
    var on = enabled !== false;
    document.documentElement.classList.toggle('reduce-motion', !on);
    return on;
  }
  function setMotionEnabled(enabled) {
    try { localStorage.setItem(MOTION_KEY, enabled ? '1' : '0'); } catch (e) {}
    return applyMotion(enabled);
  }
  function scrollBehavior() { return motionEnabled() ? 'smooth' : 'auto'; }
  /* 脚本在 index.html 末尾、应用启动前加载，这里先应用一次避免闪烁。 */
  applyMotion(motionEnabled());
  if (systemMotion && systemMotion.addEventListener) systemMotion.addEventListener('change', function () {
    applyMotion(motionEnabled());
  });

  function countWords(text) {
    var s = String(text || '');
    var cjk = (s.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
    var latin = (s.match(/[A-Za-z0-9][A-Za-z0-9'._-]*/g) || []).length;
    return cjk + latin;
  }

  /* ---------- 悬浮提示 ---------- */
  var TIP_KINDS = { term: 'term-tip', link: 'link-tip', note: 'note-tip', cite: 'cite-tip' };
  var tipAnchor = { left: 0, right: 0, top: 0, bottom: 0 };
  var tipOrder = [];

  function tipEnabled(kind) {
    if (!TIP_KINDS[kind]) return false;
    try { return localStorage.getItem('sf-desk-tip-' + kind) !== '0'; } catch (e) { return true; }
  }
  function setTipEnabled(kind, on) {
    if (!TIP_KINDS[kind]) return;
    try { localStorage.setItem('sf-desk-tip-' + kind, on ? '1' : '0'); } catch (e) {}
    if (!on) hideTip(kind);
  }
  function tipKindOf(el) {
    for (var k in TIP_KINDS) if (TIP_KINDS[k] === el.id) return k;
    return '';
  }
  function visibleTipKinds() {
    return Object.keys(TIP_KINDS).filter(function (k) {
      var node = document.getElementById(TIP_KINDS[k]);
      return node && node.classList.contains('show');
    });
  }
  /* 所有可见提示共用同一锚点矩形，紧密堆叠；最后出现的提示离锚点最近。 */
  function layoutTips() {
    var kinds = visibleTipKinds();
    if (!kinds.length) return;
    kinds.sort(function (a, b) {
      return (tipOrder.indexOf(a) + 1 || 0) - (tipOrder.indexOf(b) + 1 || 0);
    });
    var nodes = kinds.map(function (k) { return document.getElementById(TIP_KINDS[k]); });
    var vp = layoutViewport();
    var sx = vp.rectScaleX || 1;
    var sy = vp.rectScaleY || 1;
    var maxWidth = 0;
    var heights = [];
    nodes.forEach(function (node) {
      var r = node.getBoundingClientRect();
      var w = r.width / sx;
      var h = (r.height || 0) / sy;
      if (w > maxWidth) maxWidth = w;
      heights.push(h);
    });
    var center = (tipAnchor.left + tipAnchor.right) / 2 / sx;
    var left = clamp(center - maxWidth / 2, 8, Math.max(8, vp.width - maxWidth - 8));
    var gap = 2;
    var margin = 6;
    var total = heights.reduce(function (sum, h) { return sum + h; }, 0) + gap * (nodes.length - 1);
    var upEdge = tipAnchor.top / sy;
    var downEdge = tipAnchor.bottom / sy;
    var upward = upEdge - margin - total >= 8;
    var edge = upward ? upEdge - margin : downEdge + margin;
    for (var i = nodes.length - 1; i >= 0; i--) {
      var node = nodes[i];
      var top = upward ? edge - heights[i] : edge;
      node.style.left = Math.round(left) + 'px';
      node.style.top = Math.round(top) + 'px';
      edge = upward ? top - gap : top + heights[i] + gap;
    }
  }
  function hideTip(kind) {
    var el = document.getElementById(TIP_KINDS[kind] || kind);
    if (el) el.classList.remove('show');
    var at = tipOrder.indexOf(kind);
    if (at >= 0) tipOrder.splice(at, 1);
    layoutTips();
  }
  function hideAllTips() {
    Object.keys(TIP_KINDS).forEach(function (kind) { hideTip(kind); });
  }
  /* 定位：以被悬停元素（或任意已测量矩形）为锚点，贴在元素上方；
     全程使用元素矩形坐标，不做鼠标坐标换算，任意缩放比例都稳定。 */
  function placeTip(el, target) {
    if (!el || !target) return;
    var rect = null;
    if (target.nodeType === 1 && target.getBoundingClientRect) {
      var r = target.getBoundingClientRect();
      if (r.width || r.height) rect = r;
    } else if (typeof target.left === 'number' && typeof target.top === 'number') {
      rect = target;
    }
    if (!rect) return;
    tipAnchor.left = rect.left;
    tipAnchor.right = typeof rect.right === 'number' ? rect.right : rect.left + (rect.width || 0);
    tipAnchor.top = rect.top;
    tipAnchor.bottom = typeof rect.bottom === 'number' ? rect.bottom : rect.top + (rect.height || 0);
    var kind = tipKindOf(el);
    if (kind) {
      var at = tipOrder.indexOf(kind);
      if (at >= 0) tipOrder.splice(at, 1);
      tipOrder.push(kind);
    }
    layoutTips();
  }

  /* ---------- 代码语法高亮（Verilog / SystemVerilog / C / C++） ---------- */
  var HDL_KEYWORDS = Object.create(null);
  (
    'module endmodule macromodule program endprogram interface endinterface package endpackage ' +
    'class endclass extends implements virtual pure extern local protected static automatic ' +
    'input output inout ref wire wand wor tri tri0 tri1 triand trior trireg supply0 supply1 uwire ' +
    'reg logic bit byte shortint int longint integer time real realtime shortreal string chandle event ' +
    'signed unsigned packed void parameter localparam defparam assign deassign force release ' +
    'always always_comb always_ff always_latch initial final begin end fork join join_any join_none ' +
    'if else case casex casez endcase default unique unique0 priority inside for foreach while repeat forever do ' +
    'function endfunction task endtask return break continue generate endgenerate genvar ' +
    'posedge negedge edge and or not nand nor xor xnor buf bufif0 bufif1 notif0 notif1 ' +
    'nmos pmos cmos rnmos rpmos rcmos tran tranif0 tranif1 rtran rtranif0 rtranif1 pullup pulldown ' +
    'specify endspecify specparam primitive endprimitive table endtable ' +
    'assert assume cover restrict expect property endproperty sequence endsequence ' +
    'rand randc randcase randsequence constraint solve before with dist ' +
    'typedef struct union enum import export new this super null std wait disable ' +
    'modport clocking endclocking config endconfig design instance cell use liblist library incdir timescale'
  ).split(/\s+/).forEach(function (word) { HDL_KEYWORDS[word] = 1; });

  var C_KEYWORDS = Object.create(null);
  (
    'auto break case char const continue default do double else enum extern float for goto if inline int ' +
    'long register restrict return short signed sizeof static struct switch typedef union unsigned void ' +
    'volatile while _Bool _Complex _Imaginary bool true false class namespace template typename using ' +
    'public private protected virtual override final friend explicit mutable operator new delete this ' +
    'nullptr try catch throw noexcept static_cast dynamic_cast reinterpret_cast const_cast constexpr ' +
    'consteval constinit decltype alignas alignof static_assert thread_local char16_t char32_t wchar_t ' +
    'asm concept requires co_await co_return co_yield'
  ).split(/\s+/).forEach(function (word) { C_KEYWORDS[word] = 1; });

  function isDigitChar(ch) { return ch >= '0' && ch <= '9'; }
  function isIdentStart(ch) {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
  }
  function isIdentPart(ch) {
    return isIdentStart(ch) || isDigitChar(ch) || ch === '$';
  }
  function atLineStart(src, index) {
    for (var i = index - 1; i >= 0; i -= 1) {
      var ch = src.charAt(i);
      if (ch === '\n') return true;
      if (ch !== ' ' && ch !== '\t' && ch !== '\r') return false;
    }
    return true;
  }
  function tokSpan(cls, text) {
    return '<span class="' + cls + '">' + escapeHtml(text) + '</span>';
  }
  function readCodeNumber(src, start, hdl) {
    var n = src.length;
    var i = start;
    if (hdl && src.charAt(i) === "'") {
      i += 1;
      if (/[sS]/.test(src.charAt(i))) i += 1;
      if (/[bBoOdDhH]/.test(src.charAt(i))) {
        i += 1;
        while (i < n && /[0-9a-fA-FxXzZ?_]/.test(src.charAt(i))) i += 1;
        return i;
      }
      if (/[01xXzZ]/.test(src.charAt(i))) return i + 1;
      return i;
    }
    if (hdl) {
      while (i < n && /[0-9_]/.test(src.charAt(i))) i += 1;
      if (src.charAt(i) === "'") {
        var k = i + 1;
        if (/[sS]/.test(src.charAt(k))) k += 1;
        if (/[bBoOdDhH]/.test(src.charAt(k))) {
          k += 1;
          while (k < n && /[ \t]/.test(src.charAt(k))) k += 1;
          while (k < n && /[0-9a-fA-FxXzZ?_]/.test(src.charAt(k))) k += 1;
          return k;
        }
        if (/[01xXzZ]/.test(src.charAt(k))) return k + 1;
      }
    }
    if (src.charAt(i) === '0' && /[xXbB]/.test(src.charAt(i + 1))) {
      i += 2;
      while (i < n && /[0-9a-fA-F_]/.test(src.charAt(i))) i += 1;
      return i;
    }
    while (i < n && /[0-9_]/.test(src.charAt(i))) i += 1;
    if (src.charAt(i) === '.') {
      i += 1;
      while (i < n && /[0-9_]/.test(src.charAt(i))) i += 1;
    }
    if (/[eE]/.test(src.charAt(i))) {
      var e = i + 1;
      if (/[+-]/.test(src.charAt(e))) e += 1;
      if (/[0-9]/.test(src.charAt(e))) {
        i = e;
        while (i < n && /[0-9_]/.test(src.charAt(i))) i += 1;
      }
    }
    while (i < n && /[uUlLfF]/.test(src.charAt(i))) i += 1;
    return i;
  }
  /* highlight.js 语言别名：把扩展名归一到 hljs 的语言名。 */
  var HLJS_ALIASES = {
    py: 'python', pyw: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
    ts: 'typescript', tsx: 'typescript', rs: 'rust', go: 'go', kt: 'kotlin', kts: 'kotlin',
    cs: 'csharp', sh: 'bash', zsh: 'bash', shell: 'bash', yml: 'yaml', ps1: 'powershell',
    c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
    sv: 'verilog', svh: 'verilog', v: 'verilog', vh: 'verilog', verilog: 'verilog', systemverilog: 'verilog',
    md: 'markdown', markdown: 'markdown', toml: 'ini', conf: 'ini', cfg: 'ini', htm: 'xml', html: 'xml',
    r: 'r', m: 'objectivec', lua: 'lua', rb: 'ruby', php: 'php', sql: 'sql', jsonc: 'json',
    bat: 'batch', cmd: 'batch', tcl: 'tcl', vhd: 'vhdl', vhdl: 'vhdl'
  };
  function hljsLangName(lang) {
    var key = String(lang == null ? '' : lang).toLowerCase().trim();
    if (!key) return '';
    return Object.prototype.hasOwnProperty.call(HLJS_ALIASES,key) ? HLJS_ALIASES[key] : key;
  }
  /* 返回可直接插入 <code> 的转义 HTML。 */
  function highlightCode(text, lang) {
    var src0 = String(text == null ? '' : text);
    var hdl0 = hljsLangName(lang)==='verilog';
    var lib = window.hljs;
    if (!hdl0 && lib && typeof lib.highlight === 'function') {
      var name = hljsLangName(lang);
      try {
        if (name && lib.getLanguage && lib.getLanguage(name)) {
          return lib.highlight(src0, { language: name, ignoreIllegals: true }).value;
        }
        if (!name && typeof lib.highlightAuto === 'function') {
          return lib.highlightAuto(src0).value;
        }
      } catch (err) { /* 回退到自研高亮 */ }
    }
    var src = String(text == null ? '' : text);
    var hdl = hdl0;
    var keywords = hdl ? HDL_KEYWORDS : C_KEYWORDS;
    var out = '';
    var i = 0;
    var n = src.length;
    while (i < n) {
      var ch = src.charAt(i);
      var next = src.charAt(i + 1);
      if (ch === '/' && next === '/') {
        var lineEnd = src.indexOf('\n', i);
        if (lineEnd < 0) lineEnd = n;
        out += tokSpan('tok-com', src.slice(i, lineEnd));
        i = lineEnd;
        continue;
      }
      if (ch === '/' && next === '*') {
        var blockEnd = src.indexOf('*/', i + 2);
        var stop = blockEnd < 0 ? n : blockEnd + 2;
        out += tokSpan('tok-com', src.slice(i, stop));
        i = stop;
        continue;
      }
      if (ch === '"') {
        var q = i + 1;
        while (q < n) {
          var qc = src.charAt(q);
          if (qc === '\\') { q += 2; continue; }
          if (qc === '"') { q += 1; break; }
          if (qc === '\n') break;
          q += 1;
        }
        out += tokSpan('tok-str', src.slice(i, q));
        i = q;
        continue;
      }
      if (ch === "'" && !hdl) {
        var c = i + 1;
        while (c < n) {
          var cc = src.charAt(c);
          if (cc === '\\') { c += 2; continue; }
          if (cc === "'") { c += 1; break; }
          if (cc === '\n') break;
          c += 1;
        }
        out += tokSpan('tok-str', src.slice(i, c));
        i = c;
        continue;
      }
      if (hdl && ch === '`') {
        var dirEnd = src.indexOf('\n', i);
        if (dirEnd < 0) dirEnd = n;
        out += tokSpan('tok-pre', src.slice(i, dirEnd));
        i = dirEnd;
        continue;
      }
      if (!hdl && ch === '#' && atLineStart(src, i)) {
        var pp = i;
        while (pp < n) {
          var nl = src.indexOf('\n', pp);
          if (nl < 0) { pp = n; break; }
          if (src.charAt(nl - 1) === '\\') { pp = nl + 1; continue; }
          pp = nl;
          break;
        }
        out += tokSpan('tok-pre', src.slice(i, pp));
        i = pp;
        continue;
      }
      if (isDigitChar(ch) || (hdl && ch === "'" && /[01xXzZbBoOdDhH]/.test(next))) {
        var numEnd = readCodeNumber(src, i, hdl);
        out += tokSpan('tok-num', src.slice(i, numEnd));
        i = numEnd;
        continue;
      }
      if (isIdentStart(ch) || (hdl && ch === '$')) {
        var k = i + 1;
        while (k < n && isIdentPart(src.charAt(k))) k += 1;
        var word = src.slice(i, k);
        if (ch === '$') out += tokSpan('tok-sys', word);
        else if (keywords[word]) out += tokSpan('tok-kw', word);
        else out += escapeHtml(word);
        i = k;
        continue;
      }
      out += escapeHtml(ch);
      i += 1;
    }
    return out;
  }

  // highlightElement logs unsupported languages (and the DOM element) to the
  // console. A single retained code element pins its whole detached document.
  // Highlight text only, including the HDL lexer used in the source editor.
  function highlightCodeBlocks(root) {
    if (!root) return;
    const lib=window.hljs;
    for (const el of root.querySelectorAll('pre code')) {
      if (el.dataset.highlighted || el.childElementCount) continue;
      const classes=el.className+' '+el.parentElement.className;
      if (/(?:^|\s)(?:no-?highlight)(?:\s|$)/i.test(classes)) continue;
      const language=classes.match(/(?:^|\s)lang(?:uage)?-([\w-]+)/i)?.[1];
      let name=hljsLangName(language);
      try {
        if (!name && lib?.getLanguage) {
          name=classes.split(/\s+/).find(x=>x && lib.getLanguage(x)) || '';
        }
        let value;
        if (name==='verilog') value=highlightCode(el.textContent,name);
        else if (!name && lib?.highlightAuto) {
          const auto=lib.highlightAuto(el.textContent);
          value=auto.value;
          name=auto.language;
        } else if (name && lib?.getLanguage?.(name)) {
          value=lib.highlight(el.textContent,{language:name,ignoreIllegals:true}).value;
        } else continue; // Preserve extensions such as Mermaid and WaveDrom.
        el.innerHTML=value;
        el.classList.add('hljs');
        if (name && !language) el.classList.add('language-'+name);
        el.dataset.highlighted='yes';
      } catch (err) { /* Preserve source text on a lexer failure. */ }
    }
  }

  return {
    THEMES: THEMES,
    DEFAULT_THEME: DEFAULT_THEME,
    THEME_REGISTRY: REGISTRY,
    themeInfo: themeInfo,
    themeKind: themeKind,
    $: $, $$: $$,
    escapeHtml: escapeHtml,
    highlightCode: highlightCode,
    highlightCodeBlocks: highlightCodeBlocks,
    debounce: debounce,
    idleDebounce: idleDebounce,
    clamp: clamp,
    toast: toast,
    toastDuration: toastDuration,
    setToastDuration: setToastDuration,
    basename: basename,
    dirname: dirname,
    extname: extname,
    resolvePath: resolvePath,
    applyTheme: applyTheme,
    countWords: countWords,
    motion: {
      key: MOTION_KEY,
      enabled: motionEnabled,
      setEnabled: setMotionEnabled,
      apply: applyMotion,
      behavior: scrollBehavior
    },
    uiZoomFactor: uiZoomFactor,
    layoutViewport: layoutViewport,
    clientToRectX: clientToRectX,
    clientToRectY: clientToRectY,
    tips: {
      kinds: TIP_KINDS,
      enabled: tipEnabled,
      setEnabled: setTipEnabled,
      hide: hideTip,
      hideAll: hideAllTips,
      place: placeTip
    }
  };
})();
