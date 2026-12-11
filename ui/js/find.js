/* 统一查找组件（对标 VS Code 的查找面板）。
 *
 * 为什么自建：终端、源码框、渲染区、PDF 四处各自的查找实现五花八门，
 * 而 Ctrl+F 在 WebView 里会被 Chromium 自带的「页面内查找」抢走——那个框
 * 贴在窗口右上角，跟当前编辑面完全脱节，也会漏掉 canvas 里的终端与 iframe 里的 PDF。
 * 这里统一拦下 Ctrl+F，按焦点决定查谁，并把面板钉在**被查区域的右上角**（position:fixed，
 * 用 getBoundingClientRect 定位，避免被 dock 面板的 overflow:hidden 裁掉）。
 *
 * 查找目标（target）契约：
 *   { kind, el, search(query, opts) -> {count,index}|null, next(), prev(), clear(), focus(),
 *     onResults(cb)? }   // onResults 用于终端这种异步结果源的二次刷新
 * opts: { caseSensitive, wholeWord, regex }
 */
window.SF = window.SF || {};

window.SF.find = (function () {
  'use strict';

  var state = {
    widget: null,
    input: null,
    counter: null,
    target: null,
    opts: { caseSensitive: false, wholeWord: false, regex: false },
    results: { count: 0, index: -1 },
    replaceMode: false,
    replaceInput: null,
    replaceRow: null,
    replaceButtons: [],
    surfaces: []      // [{ el, factory }]，PDF 预览这类外部查看器注册进来
  };

  /* ---------------- 正则构造（终端自身实现匹配，这里只给 textarea/dom 用） ---------------- */

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** 把用户输入编译成全局正则；query 为空返回 null。 */
  function buildRegExp(query, opts) {
    if (!query) return null;
    var pattern = opts.regex ? query : escapeRegExp(query);
    if (opts.wholeWord) pattern = '\\b(?:' + pattern + ')\\b';
    try {
      return new RegExp(pattern, opts.caseSensitive ? 'g' : 'gi');
    } catch (err) {
      return null;   // 正则写错时静默当作无匹配，输入框标红提示
    }
  }

  /* ---------------- 目标适配器：textarea ---------------- */

  function textareaTarget(el) {
    var ranges = [];
    var index = -1;
    var lastQuery = '';
    var lastOpts = null;

    /* 写回 textarea 并派发 input：应用靠它标脏、更新大纲与字数 */
    function commit(nextValue, caret) {
      el.value = nextValue;
      try { el.setSelectionRange(caret, caret); } catch (err) { /* ignore */ }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    var target = {
      kind: 'textarea',
      el: el,
      search: function (query, opts) {
        ranges = [];
        index = -1;
        lastQuery = query;
        lastOpts = opts;
        var re = buildRegExp(query, opts);
        if (re) {
          var text = el.value || '';
          var match;
          while ((match = re.exec(text)) !== null) {
            // 零宽匹配要手动前进，否则死循环
            if (match[0] === '') re.lastIndex += 1;
            ranges.push([match.index, match.index + match[0].length]);
            if (ranges.length > 5000) break;
          }
        }
        if (ranges.length) {
          index = 0;
          target.reveal(0);
        }
        return { count: ranges.length, index: index };
      },
      next: function () {
        if (!ranges.length) return { count: 0, index: -1 };
        index = (index + 1) % ranges.length;
        target.reveal(index);
        return { count: ranges.length, index: index };
      },
      prev: function () {
        if (!ranges.length) return { count: 0, index: -1 };
        index = (index - 1 + ranges.length) % ranges.length;
        target.reveal(index);
        return { count: ranges.length, index: index };
      },
      reveal: function (i) {
        var range = ranges[i];
        if (!range) return;
        try {
          el.focus({ preventScroll: true });
          el.setSelectionRange(range[0], range[1]);
          // textarea 的选区不会自动滚到眼前，按行号估算 scrollTop
          var line = (el.value || '').slice(0, range[0]).split('\n').length - 1;
          var lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 18;
          var visible = el.clientHeight / lineHeight;
          var top = (line - visible / 2) * lineHeight;
          el.scrollTop = Math.max(0, top);
        } catch (err) { /* ignore */ }
      },
      clear: function () { ranges = []; index = -1; },
      focus: function () { try { el.focus(); } catch (err) {} },

      /* ---- 替换（VS Code 口径：单次替换 / 全部替换） ---- */
      canReplace: true,
      replaceOne: function (text) {
        if (index < 0 || !ranges.length) return { count: ranges.length, index: index, replaced: 0 };
        var range = ranges[index];
        var caret = range[0] + text.length;
        commit(el.value.slice(0, range[0]) + text + el.value.slice(range[1]), caret);
        target.search(lastQuery, lastOpts);
        return { count: ranges.length, index: index, replaced: 1 };
      },
      replaceAll: function (text) {
        var re = buildRegExp(lastQuery, lastOpts);
        if (!re) return { count: 0, index: -1, replaced: 0 };
        var hits = (el.value.match(re) || []).length;
        if (!hits) return { count: 0, index: -1, replaced: 0 };
        commit(el.value.replace(re, text), 0);
        target.search(lastQuery, lastOpts);
        return { count: ranges.length, index: index, replaced: hits };
      }
    };
    return target;
  }

  /* ---------------- 目标适配器：contenteditable（渲染区） ----------------
   * 用 CSS Custom Highlight API 上色，不改 DOM：contenteditable 一旦被包 <mark>
   * 就会污染源码与光标位置，撤销栈也会乱。
   */

  function domTarget(el) {
    var ranges = [];
    var index = -1;

    function collect() {
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
      var map = [];        // [{ node, start, end }] 字符区间
      var text = '';
      var node;
      while ((node = walker.nextNode())) {
        var value = node.nodeValue || '';
        if (!value) continue;
        map.push({ node: node, start: text.length, end: text.length + value.length });
        text += value;
      }
      return { text: text, map: map };
    }

    function offsetToPoint(map, offset) {
      for (var i = 0; i < map.length; i += 1) {
        if (offset >= map[i].start && offset <= map[i].end) {
          return { node: map[i].node, offset: offset - map[i].start };
        }
      }
      var last = map[map.length - 1];
      return last ? { node: last.node, offset: last.end - last.start } : null;
    }

    function paint() {
      if (!window.CSS || !CSS.highlights || typeof Highlight !== 'function') return;
      var all = [];
      ranges.forEach(function (range) {
        var start = offsetToPoint(range.map, range.start);
        var end = offsetToPoint(range.map, range.end);
        if (!start || !end) return;
        try {
          var domRange = document.createRange();
          domRange.setStart(start.node, start.offset);
          domRange.setEnd(end.node, end.offset);
          all.push(domRange);
        } catch (err) { /* ignore */ }
      });
      CSS.highlights.set('sf-find', new Highlight(...all));
      if (index >= 0 && all[index]) CSS.highlights.set('sf-find-current', new Highlight(all[index]));
      else CSS.highlights.delete('sf-find-current');
    }

    var target = {
      kind: 'dom',
      el: el,
      search: function (query, opts) {
        ranges = [];
        index = -1;
        var re = buildRegExp(query, opts);
        if (re) {
          var snapshot = collect();
          var match;
          while ((match = re.exec(snapshot.text)) !== null) {
            if (match[0] === '') re.lastIndex += 1;
            ranges.push({ start: match.index, end: match.index + match[0].length, map: snapshot.map });
            if (ranges.length > 5000) break;
          }
        }
        if (ranges.length) index = 0;
        paint();
        target.reveal(index);
        return { count: ranges.length, index: index };
      },
      next: function () {
        if (!ranges.length) return { count: 0, index: -1 };
        index = (index + 1) % ranges.length;
        paint();
        target.reveal(index);
        return { count: ranges.length, index: index };
      },
      prev: function () {
        if (!ranges.length) return { count: 0, index: -1 };
        index = (index - 1 + ranges.length) % ranges.length;
        paint();
        target.reveal(index);
        return { count: ranges.length, index: index };
      },
      reveal: function (i) {
        var range = ranges[i];
        if (!range) return;
        var point = offsetToPoint(range.map, range.start);
        if (!point) return;
        var box = point.node.parentElement;
        if (box && box.scrollIntoView) box.scrollIntoView({ block: 'center', behavior: 'smooth' });
      },
      clear: function () {
        ranges = [];
        index = -1;
        if (window.CSS && CSS.highlights) {
          CSS.highlights.delete('sf-find');
          CSS.highlights.delete('sf-find-current');
        }
      },
      focus: function () { try { el.focus(); } catch (err) {} }
    };
    return target;
  }

  /* ---------------- 面板 ---------------- */

  function build() {
    if (state.widget && state.widget.parentNode) return state.widget;
    var bar = document.createElement('div');
    bar.className = 'find-widget hidden';
    bar.setAttribute('role', 'search');
    bar.innerHTML = [
      '<div class="find-row">',
      '<button type="button" class="find-expand" title="切换替换（Ctrl+H）" aria-label="切换替换">▸</button>',
      '<input type="text" class="find-input" spellcheck="false" placeholder="查找" aria-label="查找">',
      '<span class="find-count" aria-live="polite"></span>',
      '<button type="button" class="find-toggle" data-opt="caseSensitive" title="区分大小写（Alt+C）">Aa</button>',
      '<button type="button" class="find-toggle" data-opt="wholeWord" title="全字匹配（Alt+W）">ab</button>',
      '<button type="button" class="find-toggle" data-opt="regex" title="使用正则（Alt+R）">.*</button>',
      '<button type="button" class="find-step" data-step="-1" title="上一个匹配（Shift+Enter）">↑</button>',
      '<button type="button" class="find-step" data-step="1" title="下一个匹配（Enter）">↓</button>',
      '<button type="button" class="find-close" title="关闭（Esc）">×</button>',
      '</div>',
      '<div class="find-row find-replace-row hidden">',
      '<input type="text" class="find-replace" spellcheck="false" placeholder="替换" aria-label="替换">',
      '<button type="button" class="find-replace-one" title="替换当前匹配（Enter）">替换</button>',
      '<button type="button" class="find-replace-all" title="全部替换（Ctrl+Alt+Enter）">全部</button>',
      '</div>'
    ].join('');
    bar.addEventListener('mousedown', function (event) {
      // 输入框要能拿焦点才能输入；其余按钮按下不抢焦点，避免编辑区光标丢失
      if (event.target !== state.input && event.target !== state.replaceInput) event.preventDefault();
    });
    bar.addEventListener('click', function (event) {
      var button = event.target.closest('button');
      if (!button) return;
      event.preventDefault();
      if (button.classList.contains('find-close')) { close(); return; }
      if (button.classList.contains('find-expand')) { setReplaceMode(!state.replaceMode); return; }
      if (button.classList.contains('find-replace-one')) { doReplace(false); return; }
      if (button.classList.contains('find-replace-all')) { doReplace(true); return; }
      if (button.hasAttribute('data-opt')) {
        var opt = button.getAttribute('data-opt');
        state.opts[opt] = !state.opts[opt];
        button.classList.toggle('active', state.opts[opt]);
        run(true);
        return;
      }
      var delta = parseInt(button.getAttribute('data-step'), 10);
      step(delta);
      state.input.focus();
    });
    state.input = bar.querySelector('.find-input');
    state.counter = bar.querySelector('.find-count');
    state.replaceInput = bar.querySelector('.find-replace');
    state.replaceRow = bar.querySelector('.find-replace-row');
    state.replaceButtons = [bar.querySelector('.find-replace-one'), bar.querySelector('.find-replace-all')];
    state.input.addEventListener('input', function () { run(true); });
    state.replaceInput.addEventListener('input', function () { updateReplaceButtons(); });
    state.replaceInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.altKey && !event.ctrlKey) {
        event.preventDefault();
        doReplace(false);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    });
    state.input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (event.ctrlKey && event.altKey) doReplace(true);
        else step(event.shiftKey ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      } else if (event.altKey && (event.key === 'c' || event.key === 'C')) {
        event.preventDefault(); flip('caseSensitive');
      } else if (event.altKey && (event.key === 'w' || event.key === 'W')) {
        event.preventDefault(); flip('wholeWord');
      } else if (event.altKey && (event.key === 'r' || event.key === 'R')) {
        event.preventDefault(); flip('regex');
      }
    });
    document.body.appendChild(bar);
    state.widget = bar;
    return bar;
  }

  function flip(opt) {
    var button = state.widget.querySelector('[data-opt="' + opt + '"]');
    state.opts[opt] = !state.opts[opt];
    if (button) button.classList.toggle('active', state.opts[opt]);
    run(true);
  }

  /* ---------------- 替换（VS Code：单次 / 全部，只对可写目标开放） ---------------- */

  function setReplaceMode(on) {
    state.replaceMode = !!on;
    if (!state.widget) return;
    var expand = state.widget.querySelector('.find-expand');
    var usable = !!(state.target && state.target.canReplace);
    state.replaceRow.classList.toggle('hidden', !(state.replaceMode && usable));
    if (expand) {
      expand.textContent = (state.replaceMode && usable) ? '▾' : '▸';
      expand.classList.toggle('active', state.replaceMode && usable);
      expand.disabled = !usable;
    }
    updateReplaceButtons();
    place();
  }

  function updateReplaceButtons() {
    var usable = !!(state.target && state.target.canReplace);
    var hasMatch = usable && state.results.count > 0 && !!state.input.value;
    state.replaceButtons.forEach(function (button) { if (button) button.disabled = !hasMatch; });
  }

  function doReplace(all) {
    var target = state.target;
    if (!target || !target.canReplace) return;
    var text = state.replaceInput ? state.replaceInput.value : '';
    var result = all ? target.replaceAll(text) : target.replaceOne(text);
    if (result) paintResult(result);
    updateReplaceButtons();
    if (result && result.replaced && !all && state.input.value) run(false);
    if (state.replaceInput) state.replaceInput.focus();
  }

  function step(direction) {
    var target = state.target;
    if (!target) return;
    var result = direction < 0 ? target.prev() : target.next();
    if (result) paintResult(result);
  }

  function paintResult(result) {
    state.results = result || { count: 0, index: -1 };
    var counter = state.counter;
    if (!counter) return;
    if (!state.input.value) {
      counter.textContent = '';
      counter.classList.remove('empty');
    } else if (!state.results.count) {
      counter.textContent = '无结果';
      counter.classList.add('empty');
    } else {
      counter.textContent = (state.results.index + 1) + '/' + state.results.count;
      counter.classList.remove('empty');
    }
    updateReplaceButtons();
  }

  function run(fromStart) {
    var target = state.target;
    if (!target) return;
    var query = state.input.value;
    if (!query) {
      target.clear();
      paintResult({ count: 0, index: -1 });
      return;
    }
    var result = target.search(query, state.opts);
    if (result) paintResult(result);           // 同步源（textarea/dom/pdf）
    /* 异步源（终端 addon-search）在结果的微任务里回调 */
  }

  /** 定位：钉在被查区域右上角内侧，并夹在可视区内。 */
  function place() {
    var widget = state.widget;
    var target = state.target;
    if (!widget || !target || !target.el) return;
    var rect = target.el.getBoundingClientRect();
    var width = widget.offsetWidth || 320;
    /* 先夹到可视区右边，再夹左边，避免窗口还在布局时算出负值 */
    var left = Math.max(8, Math.min(rect.right - width - 12, window.innerWidth - width - 8));
    /* 竖向也要夹住：终端面板只有一两行高时，贴顶会把面板顶到窗口外看不见 */
    var height = widget.offsetHeight || 32;
    var top = Math.max(8, Math.min(rect.top + 8, window.innerHeight - height - 8));
    widget.style.left = Math.round(left) + 'px';
    widget.style.top = Math.round(top) + 'px';
    widget.style.maxWidth = Math.round(Math.max(180, rect.width - 24)) + 'px';
  }

  function onViewportChange() {
    if (!state.widget || state.widget.classList.contains('hidden')) return;
    if (!state.target || !state.target.el || !state.target.el.isConnected) { close(); return; }
    place();
  }

  window.addEventListener('resize', onViewportChange, true);
  window.addEventListener('scroll', onViewportChange, true);

  /* 关闭的兜底：Esc 在任何焦点下都生效（原先只挂在两个输入框上，
     焦点回到编辑区后按 Esc 关不掉面板，这是「取消不了」的主要来源）。 */
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !isOpen()) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }, true);

  /* 目标被换掉/移除时自动关闭：切文档、切视图、关面板都会走到这里 */
  document.addEventListener('sf-find-recheck', function () { onViewportChange(); });

  /* 焦点在哪个窗，搜索就作用哪个窗（用户口径）：面板开着时，点到另一面就换目标，
     查询词与选项保留，只重算高亮/计数；不抢焦点，用户点哪儿焦点留在哪儿。 */
  document.addEventListener('focusin', function (event) {
    if (!isOpen()) return;
    var node = event.target;
    if (state.widget && state.widget.contains(node)) return;
    var next = targetForNode(node);
    if (!next || !next.el) return;
    if (state.target && next.el === state.target.el) return;
    retarget(next);
  }, true);

  function open(target, seed) {
    if (!target) return;
    if (state.target && state.target !== target) state.target.clear();   // 换面时清掉上一面的高亮
    state.target = target;
    var widget = build();
    widget.querySelectorAll('[data-opt]').forEach(function (button) {
      button.classList.toggle('active', !!state.opts[button.getAttribute('data-opt')]);
    });
    widget.classList.remove('hidden');
    if (seed !== undefined && seed !== null) state.input.value = seed;
    if (!target.canReplace) { state.replaceMode = false; }
    setReplaceMode(state.replaceMode);
    if (state.replaceRow && !state.replaceRow.classList.contains('hidden')) state.replaceInput.value = '';
    place();
    /* 首次打开时面板宽度/窗口尺寸可能还没定，下一帧再钉一次（dock 拖动同理） */
    if (window.requestAnimationFrame) window.requestAnimationFrame(place);
    state.input.focus();
    state.input.select();
    if (target.onResults) target.onResults(function (result) { paintResult(result); });
    /* pdf.js 查看器用 onResultsChanged（文本还没提取完时先返回 0，再补发一次） */
    else if (target.onResultsChanged !== undefined) {
      target.onResultsChanged = function (result) { paintResult(result); };
    }
    run(true);
  }

  /** 面板已开着时换目标（焦点跟随）：保留查询词/选项，只重挂结果回调并重算。 */
  function retarget(target) {
    if (!target || !target.el) return;
    var prev = state.target;
    if (prev && prev.clear) { try { prev.clear(); } catch (err) { /* ignore */ } }
    state.target = target;
    if (target.clear) { try { target.clear(); } catch (err) { /* ignore */ } }
    /* 新目标不可替换就把替换行收起，但记住用户的替换意图（切回可写面再展开） */
    setReplaceMode(!!state.replaceMode && !!target.canReplace);
    if (target.onResults) target.onResults(function (result) { paintResult(result); });
    else if (target.onResultsChanged !== undefined) {
      target.onResultsChanged = function (result) { paintResult(result); };
    }
    run(true);
    place();
    if (window.requestAnimationFrame) window.requestAnimationFrame(place);
  }

  function close(opts) {
    opts = opts || {};
    var target = state.target;
    if (target) {
      try { target.clear(); } catch (err) { /* ignore */ }
    }
    state.target = null;
    state.replaceMode = false;
    if (state.widget) {
      state.widget.classList.add('hidden');
      if (state.replaceRow) state.replaceRow.classList.add('hidden');
    }
    if (state.replaceInput) state.replaceInput.value = '';
    if (!opts.silent && target && target.focus && document.activeElement !== target.el) target.focus();
  }

  function isOpen() {
    return !!(state.widget && !state.widget.classList.contains('hidden'));
  }

  /* ---------------- 外部查看器注册（PDF） ---------------- */

  function registerSurface(el, factory) {
    if (!el) return;
    state.surfaces.push({ el: el, factory: factory });
  }

  function surfaceFor(node) {
    for (var i = 0; i < state.surfaces.length; i += 1) {
      var surface = state.surfaces[i];
      if (surface.el && surface.el.isConnected && surface.el.contains(node)) return surface.factory();
    }
    return null;
  }

  /* ---------------- Ctrl+F 路由 ---------------- */

  /** 只按节点解析目标：不做「哪个可见就用哪个」的兜底，用于焦点跟随。 */
  function targetForNode(node) {
    if (!node || node === document || node === document.body) return null;
    var surface = surfaceFor(node);
    if (surface) return surface;
    var terminalHost = node.closest ? node.closest('.terminal-instance') : null;
    if (terminalHost && window.SF.terminal && window.SF.terminal.findTargetFor) {
      var term = window.SF.terminal.findTargetFor(terminalHost);
      if (term) return term;
    }
    /* 只认编辑器本体，避免点侧栏筛选框这种输入框也把搜索目标换走 */
    if (node.tagName === 'TEXTAREA' && (node.id === 'source' || node.id === 'code-source' || node.dataset.findable === '1')) {
      return textareaTarget(node);
    }
    var editor = node.closest ? node.closest('#doc') : null;
    if (editor) return domTarget(editor);
    return null;
  }

  function activeTarget() {
    var active = document.activeElement;
    /* 焦点已经在本面板里时不换目标，否则输入一个字符就会把目标换掉 */
    if (active && state.widget && state.widget.contains(active)) return state.target;
    if (active) {
      var surface = surfaceFor(active);
      if (surface) return surface;
      var terminalHost = active.closest ? active.closest('.terminal-instance') : null;
      if (terminalHost && window.SF.terminal && window.SF.terminal.findTargetFor) {
        return window.SF.terminal.findTargetFor(terminalHost);
      }
      var tag = active.tagName;
      if (tag === 'TEXTAREA' || (tag === 'INPUT' && (!active.type || active.type === 'text'))) {
        return textareaTarget(active);
      }
    }
    // 焦点不在输入控件上时：优先当前可见的 PDF，其次渲染区，再次源码框
    for (var i = 0; i < state.surfaces.length; i += 1) {
      var surface = state.surfaces[i];
      if (surface.el && surface.el.isConnected && surface.el.getClientRects().length) {
        return surface.factory();
      }
    }
    var doc = document.getElementById('doc');
    if (doc && doc.offsetParent) return domTarget(doc);
    var source = document.getElementById('source');
    if (source && source.offsetParent) return textareaTarget(source);
    return null;
  }

  document.addEventListener('keydown', function (event) {
    var mod = event.ctrlKey || event.metaKey;
    if (mod && !event.altKey && (event.key === 'h' || event.key === 'H')) {
      var replaceTarget = activeTarget();
      if (!replaceTarget || !replaceTarget.canReplace) {
        /* 渲染视图没有可写目标：先切源码视图再开替换（VS Code 的替换只作用于文本编辑区） */
        if (window.SF && typeof SF.setView === 'function') {
          event.preventDefault();
          event.stopPropagation();
          Promise.resolve(SF.setView('source')).then(function () {
            setTimeout(function () {
              var next = activeTarget();
              if (!next || !next.canReplace) return;
              state.replaceMode = true;
              open(next);
              if (state.replaceInput && !state.replaceRow.classList.contains('hidden')) state.replaceInput.focus();
            }, 60);
          });
        }
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (isOpen() && state.target && state.target.el === replaceTarget.el) {
        setReplaceMode(true);
        state.replaceInput.focus();
        return;
      }
      state.replaceMode = true;
      open(replaceTarget);
      if (state.replaceInput && !state.replaceRow.classList.contains('hidden')) state.replaceInput.focus();
      return;
    }
    if (mod && !event.altKey && (event.key === 'f' || event.key === 'F')) {
      var target = activeTarget();
      if (!target) return;      // 没有可查的面就交给浏览器默认行为
      event.preventDefault();
      event.stopPropagation();
      if (isOpen() && state.target && state.target.el === target.el) {
        state.input.focus();
        state.input.select();
        return;
      }
      var selected = '';
      var active = document.activeElement;
      if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) {
        try {
          selected = active.value.slice(active.selectionStart, active.selectionEnd);
        } catch (err) { /* ignore */ }
      }
      open(target, selected && selected.indexOf('\n') < 0 ? selected : undefined);
    } else if (event.key === 'F3') {
      if (!isOpen()) return;
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    }
  }, true);

  return {
    open: open,
    close: close,
    isOpen: isOpen,
    registerSurface: registerSurface,
    textareaTarget: textareaTarget,
    domTarget: domTarget,
    /* 诊断用：当前搜索目标是谁（焦点跟随是否生效） */
    targetInfo: function () {
      var t = state.target;
      if (!t || !t.el) return null;
      return { id: t.el.id || '', cls: String(t.el.className || ''), canReplace: !!t.canReplace };
    },
    /* 供各模块复用同一套匹配语义 */
    buildRegExp: buildRegExp
  };
})();
