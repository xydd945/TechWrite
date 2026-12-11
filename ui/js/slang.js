/* SystemVerilog 语言服务：slang 诊断 + 符号补全。
   只对代码视图里的 HDL 文件生效（.sv/.svh/.v/.vh），不碰文档正文与预览。 */
(function () {
  'use strict';
  var SF = window.SF || (window.SF = {});
  var HDL_EXT = { sv: 1, svh: 1, v: 1, vh: 1, svi: 1, svp: 1 };
  var DEBOUNCE_MS = 700;

  var KEYWORDS = ('module endmodule program endprogram interface endinterface package endpackage class endclass ' +
    'function endfunction task endtask always always_ff always_comb always_latch initial final ' +
    'assign deassign wire reg logic bit byte int shortint longint integer real time realtime shortreal ' +
    'input output inout ref const var static automatic local protected virtual pure extern ' +
    'begin end fork join join_any join_none if else case casez casex endcase default for foreach while do repeat forever ' +
    'break continue return generate endgenerate genvar parameter localparam defparam typedef typedef class enum struct union ' +
    'signed unsigned packed tagged import export modport clocking endclocking property endproperty sequence endsequence ' +
    'assert assume cover restrict expect disable wait posedge negedge edge unique priority inside dist with ' +
    'string void new super this null type typeof extends implements rand randc constraint solve before ' +
    'supply0 supply1 tri triand trior wand wor trireg pullup pulldown nmos pmos cmos tran tranif0 tranif1 ' +
    'specify endspecify table endtable primitive endprimitive config endconfig ' +
    'and or nand nor xor xnor buf not bufif0 bufif1 notif0 notif1 ' +
    '`define `include `ifdef `ifndef `else `elsif `endif `timescale `default_nettype `undef').split(/\s+/);

  var state = {
    path: '',
    timer: 0,
    seq: 0,
    diags: [],
    symbols: [],
    symbolsPath: '',
    running: false,
    error: '',
    popup: null,
    items: [],
    sel: 0,
  };

  function invoke(cmd, args) {
    var t = window.__TAURI__;
    if (t && t.core && t.core.invoke) return t.core.invoke(cmd, args);
    if (window.api && typeof window.api.invoke === 'function') return window.api.invoke(cmd, args);
    return Promise.reject(new Error('没有可用的 Tauri invoke'));
  }

  function langOf(path) {
    var m = /\.([A-Za-z0-9_]+)$/.exec(String(path || ''));
    return m && HDL_EXT[m[1].toLowerCase()] ? 'hdl' : '';
  }

  /* ---------- 编辑器元素 ---------- */
  function els() {
    return {
      pane: document.getElementById('code-pane'),
      source: document.getElementById('code-source'),
      lines: document.getElementById('code-lines'),
      label: document.getElementById('code-label'),
    };
  }

  function ensureLayers() {
    var e = els();
    if (!e.pane || !e.lines) return null;
    if (!e.gutter) {
      e.gutter = document.getElementById('slang-marks');
      if (!e.gutter) {
        e.gutter = document.createElement('div');
        e.gutter.id = 'slang-marks';
        e.gutter.className = 'slang-marks';
        (e.lines.parentNode || e.pane).appendChild(e.gutter);
      }
    }
    if (!e.panel) {
      e.panel = document.getElementById('slang-panel');
      if (!e.panel) {
        e.panel = document.createElement('div');
        e.panel.id = 'slang-panel';
        e.panel.className = 'slang-panel hidden';
        e.panel.innerHTML = '<div class="slang-head"><span class="slang-title">问题</span>' +
          '<span class="slang-count"></span><button class="slang-close" type="button" aria-label="关闭">×</button></div>' +
          '<div class="slang-list"></div>';
        e.pane.appendChild(e.panel);
        e.panel.querySelector('.slang-close').addEventListener('click', function () { hidePanel(); });
        e.panel.querySelector('.slang-list').addEventListener('click', function (ev) {
          var row = ev.target.closest ? ev.target.closest('.slang-row') : null;
          if (!row) return;
          gotoLine(parseInt(row.getAttribute('data-line'), 10), parseInt(row.getAttribute('data-col'), 10));
        });
      }
    }
    if (!e.badge) {
      e.badge = document.getElementById('slang-badge');
      if (!e.badge) {
        e.badge = document.createElement('span');
        e.badge.id = 'slang-badge';
        e.badge.className = 'slang-badge hidden';
        e.badge.title = '点击查看问题列表';
        e.badge.addEventListener('click', function () {
          if (e.panel && e.panel.classList.contains('hidden')) showPanel(); else hidePanel();
        });
        if (e.label) e.label.appendChild(e.badge);
      }
    }
    return e;
  }

  function hidePanel() {
    var p = document.getElementById('slang-panel');
    if (p) p.classList.add('hidden');
  }
  function showPanel() {
    var p = document.getElementById('slang-panel');
    if (p) p.classList.remove('hidden');
  }

  function gotoLine(line, col) {
    var e = els();
    if (!e.source || !line) return;
    var lines = e.source.value.split('\n');
    var offset = 0;
    for (var i = 0; i < line - 1 && i < lines.length; i += 1) offset += lines[i].length + 1;
    offset += Math.max(0, (col || 1) - 1);
    e.source.focus();
    e.source.setSelectionRange(offset, offset);
    var lh = parseFloat(getComputedStyle(e.source).lineHeight) || 20;
    e.source.scrollTop = Math.max(0, (line - 1) * lh - e.source.clientHeight / 2);
  }

  /* ---------- 渲染 ---------- */
  function render() {
    var e = ensureLayers();
    if (!e) return;
    var hdl = langOf(state.path) === 'hdl';
    if (!hdl) {
      clearUi();
      return;
    }
    var errs = 0, warns = 0;
    for (var i = 0; i < state.diags.length; i += 1) {
      if (state.diags[i].severity === 'error') errs += 1; else warns += 1;
    }
    if (e.badge) {
      e.badge.classList.toggle('hidden', !state.diags.length && !state.error);
      if (state.error) {
        e.badge.className = 'slang-badge is-error hidden';
        e.badge.textContent = 'slang 不可用';
        e.badge.title = state.error;
        e.badge.classList.remove('hidden');
      } else if (errs || warns) {
        e.badge.className = 'slang-badge ' + (errs ? 'is-error' : 'is-warn');
        e.badge.textContent = (errs ? '✕ ' + errs : '') + (errs && warns ? ' · ' : '') + (warns ? '⚠ ' + warns : '');
        e.badge.title = 'SystemVerilog 检查：' + errs + ' 个错误，' + warns + ' 个警告';
      } else {
        e.badge.className = 'slang-badge is-ok';
        e.badge.textContent = '✓';
        e.badge.title = 'SystemVerilog 检查通过';
      }
    }
    drawMarks(e);
    fillPanel(e);
  }

  function drawMarks(e) {
    if (!e.gutter) return;
    e.gutter.textContent = '';
    var lh = parseFloat(getComputedStyle(e.source).lineHeight) || 20;
    var padTop = parseFloat(getComputedStyle(e.source).paddingTop) || 0;
    var seen = {};
    for (var i = 0; i < state.diags.length; i += 1) {
      var d = state.diags[i];
      if (!d.line) continue;
      var key = d.line + ':' + d.severity;
      if (seen[key]) continue;
      seen[key] = 1;
      var mark = document.createElement('i');
      mark.className = 'slang-mark ' + (d.severity === 'error' ? 'is-error' : 'is-warn');
      mark.setAttribute('data-line', d.line);
      mark.style.top = (padTop + (d.line - 1) * lh - e.source.scrollTop + lh * 0.22) + 'px';
      mark.style.height = Math.max(4, lh * 0.5) + 'px';
      mark.title = '第 ' + d.line + ' 行：' + d.message;
      e.gutter.appendChild(mark);
    }
  }

  function fillPanel(e) {
    if (!e.panel) return;
    var list = e.panel.querySelector('.slang-list');
    var count = e.panel.querySelector('.slang-count');
    var errs = 0;
    for (var i = 0; i < state.diags.length; i += 1) if (state.diags[i].severity === 'error') errs += 1;
    count.textContent = state.diags.length ? (state.diags.length + ' 项 · ' + errs + ' 错误') : '无';
    if (!state.diags.length) {
      list.innerHTML = '<div class="slang-empty">' + (state.error ? escapeHtml(state.error) : '没有发现问题') + '</div>';
      return;
    }
    var html = '';
    for (var j = 0; j < state.diags.length; j += 1) {
      var d = state.diags[j];
      html += '<div class="slang-row ' + (d.severity === 'error' ? 'is-error' : 'is-warn') +
        '" data-line="' + d.line + '" data-col="' + d.col + '">' +
        '<span class="slang-pos">' + (d.line ? d.line + ':' + d.col : '—') + '</span>' +
        '<span class="slang-msg">' + escapeHtml(d.message) + '</span>' +
        (d.code ? '<span class="slang-code">' + escapeHtml(d.code) + '</span>' : '') +
        '</div>';
    }
    list.innerHTML = html;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function clearUi() {
    var e = ensureLayers();
    if (!e) return;
    if (e.gutter) e.gutter.textContent = '';
    if (e.badge) e.badge.classList.add('hidden');
    hidePanel();
  }

  /* ---------- 检查 ---------- */
  function schedule(path, text) {
    state.path = path || '';
    if (langOf(path) !== 'hdl') {
      state.diags = [];
      state.error = '';
      clearUi();
      return;
    }
    clearTimeout(state.timer);
    state.timer = setTimeout(function () { run(path, text); }, DEBOUNCE_MS);
  }

  function run(path, text) {
    state.path = path || '';
    if (langOf(state.path) !== 'hdl') {
      state.diags = [];
      state.error = '';
      clearUi();
      return;
    }
    var seq = (state.seq += 1);
    state.running = true;
    invoke('slang_lint', { path: path, content: text }).then(function (diags) {
      if (seq !== state.seq) return;
      state.running = false;
      state.error = '';
      state.diags = diags || [];
      render();
      loadSymbols(path, text);
    }, function (err) {
      if (seq !== state.seq) return;
      state.running = false;
      state.diags = [];
      state.error = '无法运行 slang：' + (err && err.message ? err.message : String(err));
      render();
    });
  }

  function loadSymbols(path, text) {
    if (state.symbolsPath === path && state.symbols.length) return;
    invoke('slang_symbols', { path: path, content: text }).then(function (syms) {
      state.symbols = syms || [];
      state.symbolsPath = path;
    }, function () { state.symbols = []; });
  }

  /* ---------- 补全 ---------- */
  /* 等宽字体下按「行号 × 行高 + 列号 × 字符宽」算光标位置，
     比 mirror 复制整段文本再量 offsetTop 更稳（不折行、不受滚动影响）。 */
  var cwCache = {};
  function charWidth(el) {
    var cs = getComputedStyle(el);
    var key = cs.fontFamily + '|' + cs.fontSize + '|' + cs.fontWeight + '|' + cs.letterSpacing;
    if (cwCache[key]) return cwCache[key];
    var ctx = document.createElement('canvas').getContext('2d');
    ctx.font = (cs.fontWeight || '400') + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    var w = ctx.measureText('M').width + (parseFloat(cs.letterSpacing) || 0);
    cwCache[key] = w;
    return w;
  }

  function caretPos(el) {
    var pos = el.selectionStart;
    var upto = el.value.slice(0, pos);
    var lineIdx = upto.split('\n').length - 1;
    var col = pos - (upto.lastIndexOf('\n') + 1);
    var cs = getComputedStyle(el);
    var lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.75 || 22;
    var padTop = parseFloat(cs.paddingTop) || 0;
    var padLeft = parseFloat(cs.paddingLeft) || 0;
    return {
      top: el.offsetTop + padTop + lineIdx * lh - el.scrollTop,
      left: el.offsetLeft + padLeft + col * charWidth(el),
      height: lh,
    };
  }

  function currentWord(el) {
    var text = el.value;
    var pos = el.selectionStart;
    var start = pos;
    while (start > 0 && /[A-Za-z0-9_$]/.test(text.charAt(start - 1))) start -= 1;
    return { word: text.slice(start, pos), start: start, end: pos };
  }

  function openPopup() {
    var e = els();
    if (!e.source || langOf(state.path) !== 'hdl') return;
    // 只有代码视图可见时才弹（Markdown 视图下 textarea 是隐藏的）。
    if (e.pane && e.pane.classList.contains('hidden')) return;
    var w = currentWord(e.source);
    var pool = [];
    var seen = {};
    function push(name, kind, ty) {
      if (!name || seen[name]) return;
      if (w.word && name.toLowerCase().indexOf(w.word.toLowerCase()) !== 0) return;
      seen[name] = 1;
      pool.push({ name: name, kind: kind, ty: ty || '' });
    }
    for (var i = 0; i < state.symbols.length; i += 1) {
      var s = state.symbols[i];
      push(s.name, s.kind, s.ty);
    }
    for (var k = 0; k < KEYWORDS.length; k += 1) push(KEYWORDS[k], 'keyword', '');
    if (!pool.length) { closePopup(); return; }
    pool.sort(function (a, b) {
      if (a.kind === 'keyword' && b.kind !== 'keyword') return 1;
      if (b.kind === 'keyword' && a.kind !== 'keyword') return -1;
      return a.name.localeCompare(b.name);
    });
    var rect = caretPos(e.source);
    var pop = document.getElementById('slang-complete');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'slang-complete';
      pop.className = 'slang-complete';
      pop.addEventListener('mousedown', function (ev) {
        ev.preventDefault();
        var row = ev.target.closest ? ev.target.closest('.slang-item') : null;
        if (row) acceptItem(parseInt(row.getAttribute('data-idx'), 10));
      });
      document.body.appendChild(pop);
    }
    var html = '';
    for (var n = 0; n < pool.length && n < 120; n += 1) {
      html += '<div class="slang-item' + (n === 0 ? ' is-active' : '') + '" data-idx="' + n + '">' +
        '<span class="slang-kw">' + escapeHtml(pool[n].name) + '</span>' +
        '<span class="slang-kind">' + escapeHtml(pool[n].kind) + '</span>' +
        (pool[n].ty ? '<span class="slang-ty">' + escapeHtml(pool[n].ty) + '</span>' : '') + '</div>';
    }
    pop.innerHTML = html;
    var paneRect = e.source.getBoundingClientRect();
    var caretTop = paneRect.top + rect.top;
    // 光标滚出可视区时别弹，否则浮层会贴到屏幕外。
    if (caretTop < paneRect.top - rect.height || caretTop > paneRect.bottom + rect.height) {
      closePopup();
      return;
    }
    var left = Math.max(8, Math.min(window.innerWidth - 340, paneRect.left + rect.left + 8));
    var top = caretTop + rect.height + 2;
    var maxTop = window.innerHeight - 246;
    if (top > maxTop) top = caretTop - 238;
    top = Math.max(8, Math.min(top, maxTop));
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    pop.classList.remove('hidden');
    state.popup = pop;
    state.items = pool.slice(0, 120);
    state.sel = 0;
    state.word = w;
  }

  function closePopup() {
    var pop = document.getElementById('slang-complete');
    if (pop) pop.classList.add('hidden');
    state.popup = null;
  }

  function moveSel(delta) {
    if (!state.popup || !state.items.length) return;
    state.sel = (state.sel + delta + state.items.length) % state.items.length;
    var rows = state.popup.querySelectorAll('.slang-item');
    for (var i = 0; i < rows.length; i += 1) rows[i].classList.toggle('is-active', i === state.sel);
    if (rows[state.sel] && rows[state.sel].scrollIntoView) rows[state.sel].scrollIntoView({ block: 'nearest' });
  }

  function acceptItem(idx) {
    var e = els();
    if (!e.source || !state.items[idx]) return;
    var w = currentWord(e.source);
    var before = e.source.value.slice(0, w.start);
    var after = e.source.value.slice(w.end);
    e.source.value = before + state.items[idx].name + after;
    var caret = before.length + state.items[idx].name.length;
    e.source.setSelectionRange(caret, caret);
    e.source.dispatchEvent(new Event('input', { bubbles: true }));
    closePopup();
  }

  function popupVisible() {
    var pop = document.getElementById('slang-complete');
    return !!(pop && !pop.classList.contains('hidden'));
  }

  /* ---------- 事件 ---------- */
  function bind() {
    var e = els();
    if (!e.source) return;
    e.source.addEventListener('keydown', function (ev) {
      if (popupVisible()) {
        if (ev.key === 'ArrowDown') { ev.preventDefault(); moveSel(1); return; }
        if (ev.key === 'ArrowUp') { ev.preventDefault(); moveSel(-1); return; }
        if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); acceptItem(state.sel); return; }
        if (ev.key === 'Escape') { ev.preventDefault(); closePopup(); return; }
      }
      if (ev.key === ' ' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        openPopup();
      }
    }, true);
    e.source.addEventListener('input', function () {
      if (popupVisible()) closePopup();
    });
    e.source.addEventListener('scroll', function () {
      var g = document.getElementById('slang-marks');
      if (g) {
        var lh = parseFloat(getComputedStyle(e.source).lineHeight) || 20;
        var padTop = parseFloat(getComputedStyle(e.source).paddingTop) || 0;
        var marks = g.querySelectorAll('.slang-mark');
        for (var i = 0; i < marks.length; i += 1) {
          var line = parseInt(marks[i].getAttribute('data-line'), 10);
          if (line) marks[i].style.top = (padTop + (line - 1) * lh - e.source.scrollTop + lh * 0.22) + 'px';
        }
      }
      closePopup();
    });
    document.addEventListener('mousedown', function (ev) {
      if (state.popup && !state.popup.contains(ev.target)) closePopup();
    });
  }

  /* ---------- 导出 ---------- */
  SF.slang = {
    isHdl: function (path) { return langOf(path) === 'hdl'; },
    schedule: schedule,
    runNow: function (path, text) { clearTimeout(state.timer); run(path, text); },
    clear: function () { state.diags = []; state.error = ''; state.path = ''; clearUi(); },
    complete: openPopup,
    diagnostics: function () { return state.diags.slice(); },
    symbols: function () { return state.symbols.slice(); },
    showProblems: showPanel,
    state: function () {
      return {
        path: state.path, running: state.running, error: state.error,
        diags: state.diags.length, symbols: state.symbols.length,
      };
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
