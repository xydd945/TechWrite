/* Typora-style slash command menu. */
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
    { id: 'h1', label: '标题 1', hint: 'H1', icon: 'H1', group: '块', keywords: 'h1 一级标题 heading title 大标题' },
    { id: 'h2', label: '标题 2', hint: 'H2', icon: 'H2', group: '块', keywords: 'h2 二级标题 heading' },
    { id: 'h3', label: '标题 3', hint: 'H3', icon: 'H3', group: '块', keywords: 'h3 三级标题 heading' },
    { id: 'h4', label: '标题 4', hint: 'H4', icon: 'H4', group: '块', keywords: 'h4 四级标题 heading' },
    { id: 'p', label: '正文段落', hint: 'P', icon: '¶', group: '块', keywords: 'p 正文 段落 paragraph body text' },
    { id: 'ul', label: '无序列表', hint: 'UL', icon: '•', group: '块', keywords: 'ul 无序 列表 bullet list' },
    { id: 'ol', label: '有序列表', hint: 'OL', icon: '1.', group: '块', keywords: 'ol 有序 编号 列表 ordered list' },
    { id: 'quote', label: '引用', hint: '❝', icon: '❝', group: '块', keywords: 'quote 引用 blockquote' },
    { id: 'codeblock', label: '代码块', hint: '```', icon: '{ }', group: '块', keywords: 'code 代码 代码块 fence pre' },
    { id: 'table', label: '表格', hint: '3×3', icon: '▦', group: '插入', keywords: 'table 表格 grid' },
    { id: 'fmt-table', label: '对齐表格', hint: 'Alt+Shift+F', icon: '▤', group: '插入', keywords: 'table 表格 对齐 format align 格式化' },
    { id: 'image', label: '图片', hint: 'IMG', icon: '▣', group: '插入', keywords: 'image 图片 照片 picture' },
    { id: 'caption', label: '题注', hint: '^', icon: '题注', group: '插入', keywords: 'caption 题注 图注 表注 figure' },
    { id: 'link', label: '链接', hint: 'URL', icon: '↗', group: '插入', keywords: 'link 链接 url 超链接' },
    { id: 'cite', label: '引用文献', hint: '[n]', icon: '文', group: '插入', keywords: 'cite 引用 文献 参考文献 citation reference' },
    { id: 'hr', label: '分隔线', hint: '---', icon: '—', group: '插入', keywords: 'hr 分隔线 水平线 divider' },
    { id: 'bold', label: '加粗', hint: 'Ctrl+B', icon: 'B', group: '行内', keywords: 'bold 加粗 strong 粗体' },
    { id: 'italic', label: '斜体', hint: 'Ctrl+I', icon: 'I', group: '行内', keywords: 'italic 斜体 em' },
    { id: 'code', label: '行内代码', hint: '` `', icon: '</>', group: '行内', keywords: 'code 行内代码 inline' }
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
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var node = sel.getRangeAt(0).startContainer;
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    var block = el && el.closest ? el.closest(BLOCK) : null;
    return block && doc.contains(block) ? block : null;
  }

  function detect() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed || !doc.contains(sel.anchorNode)) return null;
    var range = sel.getRangeAt(0);
    var block = currentBlock();
    if (!block) return null;
    var offset = offsetIn(block, range.startContainer, range.startOffset);
    var text = block.textContent;
    var before = text.slice(0, offset);
    if (!/^\/[^\s/]*$/.test(before)) return null;
    if (text.slice(offset).trim() !== '') return null;
    return { block: block, query: before.slice(1) };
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
    if (!filtered.length) {
      html = '<div class="slash-group">没有匹配的命令</div>';
    }
    itemsEl.innerHTML = html;
    var active = itemsEl.querySelector('.slash-item.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function position() {
    var sel = window.getSelection();
    var rect = null;
    if (sel && sel.rangeCount) rect = sel.getRangeAt(0).getBoundingClientRect();
    if ((!rect || (!rect.width && !rect.height)) && state) {
      rect = state.block.getBoundingClientRect();
    }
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
    if (top + height > vp.height - 10) {
      top = Math.max(10, rectTop - height - 6);
    }
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  function openMenu(nextState) {
    state = nextState;
    var query = state.query;
    filtered = ITEMS.filter(function (item) { return matches(item, query); });
    activeIndex = 0;
    open = true;
    menu.classList.remove('hidden');
    render();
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

  function choose(index) {
    if (!open || !filtered.length) return;
    var item = filtered[index == null ? activeIndex : index];
    if (!item) return;
    var block = state && state.block;
    close();
    if (!block || !block.isConnected) return;
    doc.focus();
    block.textContent = '';
    var range = document.createRange();
    range.selectNodeContents(block);
    range.collapse(true);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    onCommand(item.id, block);
  }

  function onInput() {
    var detected = detect();
    if (!detected) { close(); return; }
    if (open && state && state.block === detected.block && state.query === detected.query) {
      position();
      return;
    }
    openMenu(detected);
  }

  itemsEl.addEventListener('mousedown', function (event) {
    event.preventDefault();
  });
  itemsEl.addEventListener('click', function (event) {
    var item = event.target.closest ? event.target.closest('.slash-item') : null;
    if (!item) return;
    choose(parseInt(item.getAttribute('data-index'), 10));
  });
  itemsEl.addEventListener('mousemove', function (event) {
    var item = event.target.closest ? event.target.closest('.slash-item') : null;
    if (!item) return;
    var index = parseInt(item.getAttribute('data-index'), 10);
    if (index !== activeIndex) {
      activeIndex = index;
      render();
    }
  });

  document.addEventListener('keydown', function (event) {
    if (!open) return;
    if (event.key === 'Escape') {
      close();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'ArrowDown') {
      move(1);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'ArrowUp') {
      move(-1);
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
