/* Typora-style slash command menu: works on any line, and on a selection. */
window.SF = window.SF || {};
window.SF.createSlashMenu = function (options) {
  'use strict';

  var SF = window.SF;
  var doc = options.doc;
  var menu = options.menu;
  var itemsEl = options.itemsEl;
  var onCommand = options.onCommand || function () {};
  var BLOCK = 'p,div,h1,h2,h3,h4,h5,h6,li,blockquote,td,th';

  var ITEMS = [
    { id: 'h1', label: '标题 1', hint: 'H1', icon: 'H1', group: '块', keywords: 'h1 一级标题 heading title 大标题 biaoti' },
    { id: 'h2', label: '标题 2', hint: 'H2', icon: 'H2', group: '块', keywords: 'h2 二级标题 heading biaoti' },
    { id: 'h3', label: '标题 3', hint: 'H3', icon: 'H3', group: '块', keywords: 'h3 三级标题 heading biaoti' },
    { id: 'h4', label: '标题 4', hint: 'H4', icon: 'H4', group: '块', keywords: 'h4 四级标题 heading biaoti' },
    { id: 'h5', label: '标题 5', hint: 'H5', icon: 'H5', group: '块', keywords: 'h5 五级标题 heading biaoti' },
    { id: 'h6', label: '标题 6', hint: 'H6', icon: 'H6', group: '块', keywords: 'h6 六级标题 heading biaoti' },
    { id: 'p', label: '正文段落', hint: 'P', icon: '¶', group: '块', keywords: 'p 正文 段落 paragraph body text duanluo' },
    { id: 'ul', label: '无序列表', hint: 'UL', icon: '•', group: '块', keywords: 'ul 无序 列表 bullet list liebiao' },
    { id: 'ol', label: '有序列表', hint: 'OL', icon: '1.', group: '块', keywords: 'ol 有序 编号 列表 ordered list liebiao' },
    { id: 'quote', label: '引用', hint: '❝', icon: '❝', group: '块', keywords: 'quote 引用 blockquote yinyong' },
    { id: 'codeblock', label: '代码块', hint: '```', icon: '{ }', group: '块', keywords: 'code 代码 代码块 fence pre daima' },
    { id: 'table', label: '表格', hint: '行×列', icon: '▦', group: '插入', keywords: 'table 表格 grid biaoge 行 列' },
    { id: 'reggroup', label: '寄存器组…', hint: 'REGMAP', icon: '▦', group: '插入', keywords: '寄存器 寄存器组 regmap register group' },
    { id: 'regtable', label: '寄存器表…', hint: 'REGMAP', icon: '▤', group: '插入', keywords: '寄存器 寄存器表 regmap register table' },
    { id: 'reg', label: '寄存器…', hint: 'REGMAP', icon: '▥', group: '插入', keywords: '寄存器 regmap register' },
    { id: 'fmt-table', label: '对齐表格', hint: 'Alt+Shift+F', icon: '▤', group: '插入', keywords: 'table 表格 对齐 format align 格式化' },
    { id: 'image', label: '图片', hint: 'IMG', icon: '▣', group: '插入', keywords: 'image 图片 照片 picture tupian' },
    { id: 'caption', label: '题注', hint: '^', icon: '题注', group: '插入', keywords: 'caption 题注 图注 表注 figure tizhu' },
    { id: 'link', label: '链接', hint: 'URL', icon: '↗', group: '插入', keywords: 'link 链接 url 超链接 lianjie' },
    { id: 'note', label: '笔记', hint: '✎', icon: '✎', group: '节点', keywords: 'note 笔记 注释 annotation' },
    { id: 'anchor', label: '锚点', hint: '#', icon: '⚓', group: '节点', keywords: 'anchor 锚点 定位 maodian' },
    { id: 'cite', label: '引用文献', hint: '[n]', icon: '文', group: '插入', keywords: 'cite 引用 文献 参考文献 citation reference wenxian' },
    { id: 'hr', label: '分隔线', hint: '---', icon: '—', group: '插入', keywords: 'hr 分隔线 水平线 divider fengexian' },
    { id: 'math', label: '公式', hint: '∑', icon: '∑', group: '插入', keywords: 'math latex 公式 数学 gongshi' },
    { id: 'bold', label: '加粗', hint: 'Ctrl+B', icon: 'B', group: '行内', keywords: 'bold 加粗 strong 粗体' },
    { id: 'italic', label: '斜体', hint: 'Ctrl+I', icon: 'I', group: '行内', keywords: 'italic 斜体 em' },
    { id: 'underline', label: '下划线', hint: 'Ctrl+U', icon: 'U', group: '行内', keywords: 'underline 下划线 u' },
    { id: 'strike', label: '删除线', hint: '~~', icon: 'S', group: '行内', keywords: 'strike 删除线 del' },
    { id: 'code', label: '行内代码', hint: '` `', icon: '</>', group: '行内', keywords: 'code 行内代码 inline daima' }
  ];

  var state = null;
  var filtered = [];
  var activeIndex = 0;
  var open = false;

  function offsetIn(block, node, offset) {
    var range = document.createRange();
    range.selectNodeContents(block);
    try { range.setEnd(node, offset); } catch (e) { return 0; }
    return range.toString().length;
  }

  function currentBlock() {
    function read() {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return null;
      var node = sel.getRangeAt(0).startContainer;
      var el = node && node.nodeType === 3 ? node.parentNode : node;
      var block = el && el.closest ? el.closest(BLOCK) : null;
      return block && block !== doc && doc.contains(block) ? block : null;
    }
    var block = read();
    /* 空 article / 根节点裸文本时先补一个段落，再重新取块。 */
    if (!block && options.ensureBlock) {
      options.ensureBlock();
      block = read();
    }
    return block;
  }

  function isEscaped(text, index) {
    var n = 0;
    for (var i = index - 1; i >= 0 && text.charAt(i) === '\\'; i--) n += 1;
    return n % 2 === 1;
  }

  /* 光标前的 /query；不要求行首，也不要求行尾没有内容。 */
  function detectInline() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed || !doc.contains(sel.anchorNode)) return null;
    var range = sel.getRangeAt(0);
    var block = currentBlock();
    if (!block) return null;
    var offset = offsetIn(block, range.startContainer, range.startOffset);
    var text = block.textContent;
    var slashStart = -1;
    for (var i = offset - 1; i >= 0; i--) {
      var ch = text.charAt(i);
      if (/\s/.test(ch)) break;
      if (ch === '/' && !isEscaped(text, i)) { slashStart = i; break; }
    }
    if (slashStart < 0) return null;
    var query = text.slice(slashStart + 1, offset);
    if (query.length > 24) return null;
    if (/\s/.test(query)) return null;
    /* /ref{...} 是正文交叉引用，不是斜杠命令；输入到 { 时让菜单退出。 */
    if (/^ref\{/i.test(query)) return null;
    /* http:// 里的斜杠不是命令触发。 */
    if (text.charAt(slashStart - 1) === ':' || text.charAt(slashStart + 1) === '/') return null;
    return { mode: 'inline', block: block, slashStart: slashStart, caret: offset, query: query, selection: null };
  }

  function matches(item, query) {
    if (!query) return true;
    var q = query.toLowerCase();
    return (item.label + ' ' + item.keywords + ' ' + item.hint).toLowerCase().indexOf(q) >= 0;
  }

  function render() {
    var html = '';
    var group = '';
    filtered.forEach(function (item, index) {
      if (item.group !== group) {
        group = item.group;
        html += '<div class="slash-group">' + SF.escapeHtml(group) + '</div>';
      }
      html += '<div class="slash-item' + (index === activeIndex ? ' active' : '') +
        '" data-index="' + index + '" role="option">' +
        '<span class="ic">' + SF.escapeHtml(item.icon) + '</span>' +
        '<span class="label">' + SF.escapeHtml(item.label) + '</span>' +
        '<span class="hint">' + SF.escapeHtml(item.hint) + '</span></div>';
    });
    if (!filtered.length) html = '<div class="slash-group">没有匹配的命令</div>';
    itemsEl.innerHTML = html;
    var active = itemsEl.querySelector('.slash-item.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function menuRect() {
    var sel = window.getSelection();
    if (sel && sel.rangeCount) {
      var range = sel.getRangeAt(0);
      var rects = range.getClientRects ? range.getClientRects() : null;
      if (rects && rects.length) {
        var last = rects[rects.length - 1];
        return { left: last.left, top: last.top, bottom: last.bottom };
      }
      var rect = range.getBoundingClientRect();
      if (rect && (rect.width || rect.height)) {
        return { left: rect.left, top: rect.top, bottom: rect.bottom };
      }
    }
    if (state && state.block) {
      var br = state.block.getBoundingClientRect();
      if (br.width || br.height) return { left: br.left, top: br.top, bottom: br.bottom };
    }
    return null;
  }

  function position() {
    var rect = menuRect();
    if (!rect) return;
    var vp = SF.layoutViewport ? SF.layoutViewport()
      : { width: window.innerWidth, height: window.innerHeight, rectScaleX: 1, rectScaleY: 1 };
    var sx = vp.rectScaleX || 1;
    var sy = vp.rectScaleY || 1;
    var rectLeft = rect.left / sx;
    var rectTop = rect.top / sy;
    var rectBottom = rect.bottom / sy;
    var width = 286;
    var height = Math.min(340, menu.offsetHeight || 300);
    var left = Math.min(vp.width - width - 10, Math.max(10, rectLeft));
    var top = rectBottom + 6;
    if (top + height > vp.height - 10) top = Math.max(10, rectTop - height - 6);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  function setFiltered(query) {
    filtered = ITEMS.filter(function (item) { return matches(item, query); });
    activeIndex = 0;
    render();
  }

  function openMenu(nextState) {
    state = nextState;
    open = true;
    menu.classList.remove('hidden');
    setFiltered(state.query || '');
    position();
  }

  function close() {
    if (!open) return;
    open = false;
    menu.classList.add('hidden');
    state = null;
    filtered = [];
  }

  function move(delta) {
    if (!filtered.length) return;
    activeIndex = (activeIndex + delta + filtered.length) % filtered.length;
    render();
  }

  function rangeForOffsets(block, start, end) {
    var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
    var pos = 0, node, startNode = null, startOffset = 0, endNode = null, endOffset = 0;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      if (startNode === null && start >= pos && start <= pos + len) {
        startNode = node;
        startOffset = start - pos;
      }
      if (end <= pos + len) {
        endNode = node;
        endOffset = end - pos;
        break;
      }
      pos += len;
    }
    if (!startNode) return null;
    if (!endNode) { endNode = startNode; endOffset = startOffset; }
    var range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  }

  function choose(index) {
    if (!open || !filtered.length) return;
    var item = filtered[index == null ? activeIndex : index];
    if (!item) return;
    var current = state;
    var block = current && current.block;
    close();
    if ((!block || !block.isConnected) && options.resolveBlock) {
      block = options.resolveBlock();
    }
    if (!block || !block.isConnected) return;
    if (current.mode === 'inline') {
      /* 只删掉 /query，不碰这一行其余文字。 */
      var slashRange = rangeForOffsets(block, current.slashStart, current.caret);
      if (slashRange) slashRange.deleteContents();
      /* 空行只有 /query 时，删掉后必须留一个 <br>，否则块会塌成 0 高。 */
      if (!block.textContent.trim() &&
          !block.querySelector('br,img,hr,table,pre,figure')) {
        block.appendChild(document.createElement('br'));
      }
      var caretRange = rangeForOffsets(block, current.slashStart, current.slashStart);
      if (caretRange) {
        caretRange.collapse(true);
        doc.focus();
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(caretRange);
      }
      onCommand(item.id, block, { selection: null, query: current.query });
    } else {
      doc.focus();
      var selection = window.getSelection();
      if (current.selection && selection) {
        selection.removeAllRanges();
        selection.addRange(current.selection);
      }
      onCommand(item.id, block, { selection: current.selection, query: current.query });
    }
  }

  function onInput() {
    if (state && state.mode === 'selection') return;
    var detected = detectInline();
    if (!detected) { close(); return; }
    if (open && state && state.block === detected.block &&
        state.slashStart === detected.slashStart && state.caret === detected.caret) {
      position();
      return;
    }
    openMenu(detected);
  }

  itemsEl.addEventListener('mousedown', function (event) { event.preventDefault(); });
  itemsEl.addEventListener('click', function (event) {
    var item = event.target.closest ? event.target.closest('.slash-item') : null;
    if (!item) return;
    choose(parseInt(item.getAttribute('data-index'), 10));
  });
  itemsEl.addEventListener('mousemove', function (event) {
    var item = event.target.closest ? event.target.closest('.slash-item') : null;
    if (!item) return;
    var index = parseInt(item.getAttribute('data-index'), 10);
    if (index !== activeIndex) { activeIndex = index; render(); }
  });

  document.addEventListener('keydown', function (event) {
    if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
    /* 有选区时按 /：不删除选区，先把菜单打开；查询词由 keydown 收集。 */
    if (!open && event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      var sel = window.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed && doc.contains(sel.anchorNode)) {
        var range = sel.getRangeAt(0).cloneRange();
        var node = range.startContainer;
        var el = node && node.nodeType === 3 ? node.parentNode : node;
        var block = el && el.closest ? el.closest(BLOCK) : null;
        if (!block && options.ensureBlock) {
          options.ensureBlock();
          var sel2 = window.getSelection();
          if (sel2 && sel2.rangeCount) {
            var n2 = sel2.getRangeAt(0).startContainer;
            var e2 = n2 && n2.nodeType === 3 ? n2.parentNode : n2;
            block = e2 && e2.closest ? e2.closest(BLOCK) : null;
          }
        }
        if (!block || block === doc || !doc.contains(block)) return;
        event.preventDefault();
        event.stopPropagation();
        openMenu({ mode: 'selection', block: block, query: '', selection: range });
        return;
      }
    }
    if (!open) return;
    if (event.key === 'Escape') {
      close();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'ArrowDown') { move(1); event.preventDefault(); event.stopPropagation(); return; }
    if (event.key === 'ArrowUp') { move(-1); event.preventDefault(); event.stopPropagation(); return; }
    if (event.key === 'Backspace' && state && state.mode === 'selection') {
      if (state.query) {
        state.query = state.query.slice(0, -1);
        setFiltered(state.query);
      } else {
        close();
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (filtered.length) {
        choose();
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (state && state.mode === 'selection' && event.key.length === 1 &&
        !event.ctrlKey && !event.metaKey && !event.altKey) {
      state.query += event.key;
      setFiltered(state.query);
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  document.addEventListener('mousedown', function (event) {
    if (!open) return;
    if (event.target.closest && event.target.closest('#slash-menu')) return;
    close();
  });
  window.addEventListener('scroll', close, { passive: true });

  return {
    onInput: onInput,
    close: close,
    reposition: function () { if (open) position(); },
    isOpen: function () { return open; }
  };
};
