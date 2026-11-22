/* Highlights and notes on the rendered article. */
window.SF = window.SF || {};
window.SF.createAnnotations = function (options) {
  'use strict';

  var SF = window.SF;
  var doc = options.doc;
  var listEl = options.listEl;
  var emptyEl = options.emptyEl;
  var countEl = options.countEl;
  var toolbar = options.toolbar;
  var editorEl = options.editorEl;
  var onChange = options.onChange || function () {};
  var onBeforeJump = options.onBeforeJump || function () {};
  var onTerm = options.onTerm || null;
  var onAnchor = options.onAnchor || null;
  var onLink = options.onLink || null;
  var onCite = options.onCite || null;
  var BLOCK = 'p,li,td,th,h1,h2,h3,h4,h5,h6,figcaption,div.note,div.term,blockquote';

  var list = [];
  var pending = null;
  var editing = null;
  var quoteEl = editorEl.querySelector('.annot-quote');
  var textEl = document.getElementById('annot-text');
  var delBtn = document.getElementById('annot-del');

  function shorten(s, n) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) + '…' : s;
  }
  function blockOf(node) {
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    if (!el || el.nodeType !== 1) el = el ? el.parentNode : null;
    var block = el && el.closest ? el.closest(BLOCK) : null;
    return block && doc.contains(block) ? block : null;
  }
  function pathOf(el) {
    var path = [];
    while (el && el !== doc) {
      var parent = el.parentNode;
      if (!parent) return null;
      path.unshift(Array.prototype.indexOf.call(parent.children, el));
      el = parent;
    }
    return el === doc ? path : null;
  }
  function elAt(path) {
    if (!path) return null;
    var el = doc;
    for (var i = 0; i < path.length; i++) el = el && el.children[path[i]];
    return el || null;
  }
  function offsetIn(block, node, offset) {
    var range = document.createRange();
    range.selectNodeContents(block);
    try { range.setEnd(node, offset); } catch (e) { return 0; }
    return range.toString().length;
  }
  function applyMark(block, start, end, cls, id) {
    var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
    var pos = 0, targets = [], node;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      var s = Math.max(start - pos, 0);
      var e = Math.min(end - pos, len);
      if (e > s) targets.push([node, s, e]);
      pos += len;
      if (pos >= end) break;
    }
    targets.forEach(function (target) {
      var textNode = target[0], ts = target[1], te = target[2];
      if (te < textNode.nodeValue.length) textNode.splitText(te);
      if (ts > 0) textNode = textNode.splitText(ts);
      var mark = document.createElement('mark');
      mark.className = 'annot ' + cls;
      mark.setAttribute('data-annot-id', id);
      textNode.parentNode.insertBefore(mark, textNode);
      mark.appendChild(textNode);
    });
  }
  /* 术语高亮会把一段标注拆成多个 mark；只让同一标注的最后一段显示 ✎，
     避免选一个完整词组却出现一串笔图标。 */
  function refreshNoteIcons() {
    var marks = SF.$$('mark.annot-note[data-annot-id]', doc);
    if (!marks.length) return;
    var last = Object.create(null);
    marks.forEach(function (mark) {
      last[mark.getAttribute('data-annot-id')] = mark;
    });
    marks.forEach(function (mark) {
      if (last[mark.getAttribute('data-annot-id')] === mark) {
        mark.setAttribute('data-annot-icon', '1');
      } else {
        mark.removeAttribute('data-annot-icon');
      }
    });
  }
  function findBlockByQuote(quote) {
    if (!quote) return null;
    var blocks = SF.$$(BLOCK, doc);
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].textContent.indexOf(quote) >= 0) return blocks[i];
    }
    return null;
  }
  function applyAnn(a) {
    var block = elAt(a.path);
    if (!block) block = findBlockByQuote(a.quote);
    if (!block) return false;
    var path = pathOf(block);
    if (!path) return false;
    var text = block.textContent;
    var s = a.start;
    var e = a.end;
    if (text.slice(s, e) !== a.quote) {
      var idx = text.indexOf(a.quote);
      if (idx < 0) {
        var alt = findBlockByQuote(a.quote);
        if (!alt || alt === block) return false;
        block = alt;
        path = pathOf(block);
        text = block.textContent;
        idx = text.indexOf(a.quote);
        if (!path || idx < 0) return false;
      }
      s = idx;
      e = idx + a.quote.length;
      a.start = s;
      a.end = e;
    }
    if (JSON.stringify(path) !== JSON.stringify(a.path)) a.path = path;
    applyMark(block, s, e, a.type === 'note' ? 'annot-note' : 'annot-hl', a.id);
    refreshNoteIcons();
    return true;
  }
  function marksOf(id) {
    return SF.$$('mark.annot[data-annot-id="' + id + '"]', doc);
  }
  function compare(a, b) {
    var pa = a.path || [], pb = b.path || [];
    for (var i = 0; i < Math.min(pa.length, pb.length); i++) {
      if (pa[i] !== pb[i]) return pa[i] - pb[i];
    }
    if (pa.length !== pb.length) return pa.length - pb.length;
    return (a.start || 0) - (b.start || 0);
  }
  function render() {
    if (countEl) countEl.textContent = String(list.length);
    listEl.innerHTML = '';
    if (emptyEl) emptyEl.style.display = list.length ? 'none' : 'block';
    list.slice().sort(compare).forEach(function (a) {
      var li = document.createElement('li');
      li.className = 'annot-item ' + (a.type === 'note' ? 'is-note' : 'is-hl');
      var quote = document.createElement('div');
      quote.className = 'annot-item-quote';
      quote.textContent = '“' + shorten(a.quote, 70) + '”';
      li.appendChild(quote);
      if (a.note) {
        var note = document.createElement('div');
        note.className = 'annot-item-note';
        note.textContent = a.note;
        li.appendChild(note);
      }
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'annot-item-del';
      del.textContent = '×';
      del.title = '删除该标注';
      del.addEventListener('click', function (event) {
        event.stopPropagation();
        removeAnn(a.id);
      });
      li.appendChild(del);
      li.addEventListener('click', function () { jump(a.id); });
      listEl.appendChild(li);
    });
  }
  function add(type, note) {
    if (!pending) return;
    var annotation = {
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      path: pending.path,
      start: pending.start,
      end: pending.end,
      quote: pending.quote,
      type: type,
      note: note || '',
      created: Date.now()
    };
    if (!applyAnn(annotation)) {
      SF.toast('无法定位所选文字，请重新选择');
      return;
    }
    list.push(annotation);
    pending = null;
    hideToolbar();
    render();
    onChange(getList());
    SF.toast(type === 'note' ? '笔记已保存' : '已添加高亮');
  }
  function clearSelection() {
    var sel = window.getSelection();
    if (sel) { try { sel.removeAllRanges(); } catch (e) {} }
  }
  /* 锚点算法：取选区焦点（鼠标松开处）所在的行矩形。全部基于元素矩形计算，
     不与鼠标视觉坐标混用，因此任意缩放比例、CSS zoom 或原生缩放都稳定。 */
  function focusPointRect(range) {
    var sel = window.getSelection();
    if (!sel || !sel.focusNode) return null;
    try {
      if (range.intersectsNode && !range.intersectsNode(sel.focusNode)) return null;
      var node = sel.focusNode;
      var max = node.nodeType === 3
        ? (node.nodeValue || '').length
        : (node.childNodes ? node.childNodes.length : 0);
      var caret = document.createRange();
      caret.setStart(node, Math.min(sel.focusOffset || 0, max));
      caret.collapse(true);
      var rect = caret.getBoundingClientRect();
      if (rect && (rect.width || rect.height)) return rect;
    } catch (e) {}
    return null;
  }
  function anchorRectOf(range) {
    var list = [];
    var rects = range.getClientRects ? range.getClientRects() : null;
    if (rects) {
      for (var i = 0; i < rects.length; i += 1) {
        if (rects[i].width || rects[i].height) list.push(rects[i]);
      }
    }
    var focusRect = focusPointRect(range);
    var best = null;
    if (focusRect && list.length) {
      var bestDist = Infinity;
      for (var j = 0; j < list.length; j += 1) {
        var r = list[j];
        var v = focusRect.top < r.top ? r.top - focusRect.top : (focusRect.top > r.bottom ? focusRect.top - r.bottom : 0);
        var h = focusRect.left < r.left ? r.left - focusRect.left : (focusRect.left > r.right ? focusRect.left - r.right : 0);
        var dist = v * 4 + h;
        if (dist < bestDist) { bestDist = dist; best = r; }
      }
    }
    if (!best && list.length) best = list[list.length - 1];
    if (!best || (!best.width && !best.height)) best = range.getBoundingClientRect();
    return best;
  }
  function showToolbar(range) {
    var rect = anchorRectOf(range);
    toolbar.classList.remove('hidden');
    var tw = toolbar.offsetWidth || 132;
    var th = toolbar.offsetHeight || 34;
    var gap = 6;
    var vp = SF.layoutViewport ? SF.layoutViewport()
      : { width: window.innerWidth, height: window.innerHeight, rectScaleX: 1, rectScaleY: 1 };
    var sx = vp.rectScaleX || 1;
    var sy = vp.rectScaleY || 1;
    var leftEdge = rect.left / sx;
    var rightEdge = rect.right / sx;
    var topEdge = rect.top / sy;
    var bottomEdge = rect.bottom / sy;
    var left = Math.min(vp.width - tw - 8, Math.max(8, (leftEdge + rightEdge) / 2 - tw / 2));
    var top = topEdge - th - gap;
    if (top < 8) top = Math.min(vp.height - th - 8, bottomEdge + gap);
    toolbar.style.left = Math.round(left) + 'px';
    toolbar.style.top = Math.round(top) + 'px';
  }
  /* 界面缩放或窗口尺寸变化后，按选区重新定位工具条（相对正文而不是固定坐标）。 */
  function reposition() {
    if (toolbar.classList.contains('hidden')) return;
    if (!pending || !pending.range) return;
    var range = pending.range;
    if (!range.startContainer || !doc.contains(range.startContainer)) { hideToolbar(); return; }
    var rect = anchorRectOf(range);
    if (!rect || (!rect.width && !rect.height)) { hideToolbar(); return; }
    showToolbar(range);
  }
  function hideToolbar() { toolbar.classList.add('hidden'); }
  function openEditor(annotation) {
    editing = annotation || null;
    if (annotation && annotation.quote) {
      quoteEl.textContent = '“' + shorten(annotation.quote, 120) + '”';
      textEl.value = annotation.note || '';
      delBtn.style.display = '';
    } else if (pending) {
      quoteEl.textContent = '“' + shorten(pending.quote, 120) + '”';
      textEl.value = '';
      delBtn.style.display = 'none';
    } else {
      return;
    }
    editorEl.classList.remove('hidden');
    hideToolbar();
    setTimeout(function () { textEl.focus(); }, 30);
  }
  function closeEditor() {
    editorEl.classList.add('hidden');
    editing = null;
    pending = null;
  }
  async function jump(id) {
    await onBeforeJump();
    var marks = marksOf(id);
    if (!marks.length) {
      var target = null;
      for (var i = 0; i < list.length; i++) if (list[i].id === id) { target = list[i]; break; }
      if (target && applyAnn(target)) marks = marksOf(id);
    }
    if (!marks.length) { SF.toast('未能在正文中定位该标注'); return; }
    marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    marks.forEach(function (mark) {
      mark.classList.remove('annot-flash');
      void mark.offsetWidth;
      mark.classList.add('annot-flash');
    });
  }
  function removeAnn(id) {
    for (var i = list.length - 1; i >= 0; i--) if (list[i].id === id) list.splice(i, 1);
    marksOf(id).forEach(function (mark) {
      var parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    });
    if (editing && editing.id === id) closeEditor();
    refreshNoteIcons();
    render();
    onChange(getList());
    SF.toast('已删除');
  }
  function clearAll() {
    SF.$$('mark.annot', doc).forEach(function (mark) {
      var parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    });
    list = [];
    render();
    onChange(getList());
  }

  document.addEventListener('mouseup', function (event) {
    if (event.target && event.target.closest &&
        event.target.closest('#annot-toolbar,#annot-editor,#term-editor,#link-editor,#cite-editor,#sidebar,#rightbar,#activitybar,#appbar,#format-bar,#slash-menu')) return;
    setTimeout(function () {
      var sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) { hideToolbar(); return; }
      var range = sel.getRangeAt(0);
      if (!doc.contains(range.commonAncestorContainer)) { hideToolbar(); return; }
      var b1 = blockOf(range.startContainer);
      var b2 = blockOf(range.endContainer);
      if (!b1 || !b2) { hideToolbar(); return; }
      var quote = range.toString();
      if (!quote || !quote.trim()) { hideToolbar(); return; }
      var multi = b1 !== b2;
      var start = multi ? 0 : offsetIn(b1, range.startContainer, range.startOffset);
      pending = {
        path: pathOf(b1), start: start, end: start + (multi ? 0 : quote.length),
        quote: quote, multi: multi, blockEl: b1, range: range.cloneRange()
      };
      showToolbar(range);
    }, 10);
  });
  document.addEventListener('mousedown', function (event) {
    if (!toolbar.classList.contains('hidden')) {
      if (!event.target.closest || !event.target.closest('#annot-toolbar')) hideToolbar();
    }
  });
  window.addEventListener('scroll', function () {
    if (!toolbar.classList.contains('hidden')) hideToolbar();
  }, { passive: true });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      hideToolbar();
      if (!editorEl.classList.contains('hidden')) closeEditor();
    }
  });

  toolbar.addEventListener('mousedown', function (event) { event.preventDefault(); });
  toolbar.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('button') : null;
    if (!button) return;
    var act = button.getAttribute('data-act');
    if (act === 'anchor') {
      if (!pending) return;
      var anchorPending = pending;
      pending = null;
      hideToolbar();
      if (onAnchor) onAnchor(anchorPending);
      return;
    }
    if (act === 'link') {
      if (!pending) return;
      if (pending.multi) { SF.toast('链接文字请在同一段落内选择'); return; }
      var linkPending = pending;
      pending = null;
      hideToolbar();
      if (onLink) onLink(linkPending);
      return;
    }
    if (act === 'cite') {
      var citePending = pending;
      pending = null;
      hideToolbar();
      if (onCite) onCite(citePending || null);
      return;
    }
    if (act === 'hl' || act === 'note' || act === 'term') {
      if (!pending) return;
      if (pending.multi) { SF.toast('高亮、笔记与术语请在同一段落内选择'); return; }
    }
    if (act === 'hl') add('hl', '');
    else if (act === 'note') openEditor(null);
    else if (act === 'term') {
      var captured = { path: pending.path, start: pending.start, end: pending.end, quote: pending.quote };
      pending = null;
      hideToolbar();
      if (onTerm) onTerm(captured);
    }
  });
  doc.addEventListener('click', function (event) {
    var mark = event.target.closest ? event.target.closest('mark.annot') : null;
    if (!mark) return;
    var id = mark.getAttribute('data-annot-id');
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) { openEditor(list[i]); return; }
    }
  });

  document.getElementById('annot-save').addEventListener('click', function () {
    var value = textEl.value.trim();
    if (editing) {
      editing.note = value;
      editing.type = value ? 'note' : 'hl';
      marksOf(editing.id).forEach(function (mark) {
        mark.classList.toggle('annot-note', !!value);
        mark.classList.toggle('annot-hl', !value);
      });
      refreshNoteIcons();
      render();
      onChange(getList());
      SF.toast(value ? '笔记已更新' : '已改为高亮');
      closeEditor();
    } else {
      if (value) add('note', value); else add('hl', '');
      closeEditor();
    }
  });
  document.getElementById('annot-cancel').addEventListener('click', closeEditor);
  delBtn.addEventListener('click', function () {
    if (editing) removeAnn(editing.id);
  });
  document.getElementById('annot-clear').addEventListener('click', function () {
    if (!list.length) return;
    if (!confirm('清除全部标注与笔记？')) return;
    clearAll();
    SF.toast('已清除全部标注');
  });

  function getList() {
    return list.map(function (a) {
      return {
        id: a.id, path: a.path, start: a.start, end: a.end,
        quote: a.quote, type: a.type, note: a.note, created: a.created
      };
    });
  }
  function load(items) {
    list = Array.isArray(items) ? items.filter(function (a) {
      return a && a.id && a.quote && Array.isArray(a.path) && typeof a.start === 'number';
    }) : [];
    render();
  }
  function applyAll() {
    var failed = 0;
    list.forEach(function (a) { if (!applyAnn(a)) failed += 1; });
    refreshNoteIcons();
    return failed;
  }
  function unwrapAllMarks() {
    SF.$$('mark.annot', doc).forEach(function (mark) {
      var parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    });
  }

  render();

  return {
    load: load,
    applyAll: applyAll,
    getList: getList,
    render: render,
    jump: jump,
    unwrapAllMarks: unwrapAllMarks,
    openEditor: openEditor,
    hideToolbar: hideToolbar,
    reposition: reposition,
    closeEditor: closeEditor
  };
};
