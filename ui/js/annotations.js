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
  var onFormat = options.onFormat || null;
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
  function stampAuthor(item) {
    if (window.SF.collab) window.SF.collab.stamp(item);
    return item;
  }
  function touchEditor(item) {
    if (window.SF.collab) window.SF.collab.touch(item);
    return item;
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
      li.setAttribute('data-annot-id', a.id);
      var quote = document.createElement('div');
      quote.className = 'annot-item-quote';
      quote.textContent = '“' + shorten(a.quote, 70) + '”';
      li.appendChild(quote);
      var author = window.SF.collab ? window.SF.collab.authorOf(a) : null;
      if (author) {
        var authorEl = document.createElement('div');
        authorEl.className = 'annot-item-author';
        if (window.SF.profile) authorEl.innerHTML = window.SF.profile.avatarHtml(author);
        var authorName = document.createElement('span');
        authorName.textContent = author.name;
        authorEl.appendChild(authorName);
        if (a.lastEditorName && a.lastEditorName !== author.name) {
          var edited = document.createElement('span');
          edited.className = 'annot-item-edited';
          edited.textContent = '最近编辑：' + a.lastEditorName;
          authorEl.appendChild(edited);
        }
        li.appendChild(authorEl);
      }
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
    stampAuthor(annotation);
    dropOverlaps(annotation.path, annotation.start, annotation.end, annotation.type === 'note' ? ['hl', 'note'] : ['hl']);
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
  function samePath(a, b) {
    var pa = a || [], pb = b || [];
    if (pa.length !== pb.length) return false;
    for (var i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return false;
    return true;
  }
  function unwrapMarksOfId(id) {
    marksOf(id).forEach(function (mark) {
      var parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    });
  }
  /* 新标注覆盖旧标注时先移除重叠项，避免高亮和笔记叠在一起。 */
  function dropOverlaps(path, start, end, types) {
    var removed = false;
    list = list.filter(function (a) {
      if (!samePath(a.path, path)) return true;
      if (types && types.indexOf(a.type) < 0) return true;
      if (a.end <= start || a.start >= end) return true;
      unwrapMarksOfId(a.id);
      removed = true;
      return false;
    });
    if (removed) refreshNoteIcons();
    return removed;
  }
  function highlightCoverage(path, start, end) {
    var intervals = [];
    list.forEach(function (a) {
      if (a.type !== 'hl' || !samePath(a.path, path)) return;
      if (a.end <= start || a.start >= end) return;
      intervals.push([Math.max(start, a.start), Math.min(end, a.end)]);
    });
    intervals.sort(function (a, b) { return a[0] - b[0]; });
    var cursor = start;
    for (var i = 0; i < intervals.length; i++) {
      if (intervals[i][0] > cursor) return false;
      if (intervals[i][1] > cursor) cursor = intervals[i][1];
      if (cursor >= end) return true;
    }
    return cursor >= end;
  }
  function removeHighlightsIn(path, start, end) {
    var removed = false;
    list = list.filter(function (a) {
      if (a.type !== 'hl' || !samePath(a.path, path)) return true;
      if (a.end <= start || a.start >= end) return true;
      unwrapMarksOfId(a.id);
      removed = true;
      return false;
    });
    if (removed) refreshNoteIcons();
    return removed;
  }
  function toggleHighlightFromInfo(info) {
    if (!info || info.multi) { SF.toast('高亮请在同一段落内选择'); return; }
    if (highlightCoverage(info.path, info.start, info.end)) {
      removeHighlightsIn(info.path, info.start, info.end);
      render();
      onChange(getList());
      SF.toast('已取消高亮');
      return;
    }
    pending = info;
    add('hl', '');
  }
  function toggleHighlightSelection() {
    if (!doc || !doc.contains(window.getSelection().anchorNode)) {
      SF.toast('请先在正文中选中文字');
      return;
    }
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) { SF.toast('请先选中文字'); return; }
    var info = rangeInfo(sel.getRangeAt(0));
    if (!info) { SF.toast('高亮需要选择同一段落内的文字'); return; }
    toggleHighlightFromInfo(info);
  }
  function isHighlightSelection() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed || !doc.contains(sel.anchorNode)) return false;
    var info = rangeInfo(sel.getRangeAt(0));
    return !!(info && !info.multi && highlightCoverage(info.path, info.start, info.end));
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
    SF.previewCollapse?.reveal?.(marks[0]);
    marks[0].scrollIntoView({ behavior: SF.motion.behavior(), block: 'center' });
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
        event.target.closest('#annot-toolbar,#annot-editor,#term-editor,#link-editor,#cite-editor,.dock-host:not(.dock-host-editor),#tabbar,#slash-menu')) return;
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
      if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
    if (event.key === 'Escape') {
      hideToolbar();
      if (!editorEl.classList.contains('hidden')) closeEditor();
    }
  });

  toolbar.addEventListener('mousedown', function (event) {
    /* 颜色输入框要保留自己的默认行为（点开系统取色器），不能被工具栏的防失焦吞掉。 */
    if (event.target && event.target.tagName === 'INPUT') return;
    event.preventDefault();
  });
  /* 只改选中文字的颜色 / 背景：恢复保存的 Range，再走 execCommand（styleWithCSS）。
     序列化由 markdown.js 的 inlineColor 规则保留为内联 span。 */
  function applyInlineColor(kind, color) {
    if (!pending || !color) return;
    var range = pending.range ? pending.range.cloneRange() : null;
    if (range) {
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    doc.focus();
    try {
      document.execCommand('styleWithCSS', false, true);
      document.execCommand(kind === 'bg' ? 'hiliteColor' : 'foreColor', false, color);
    } catch (err) {
      SF.toast('当前环境不支持改颜色');
    }
    pending = null;
    hideToolbar();
    if (onFormat) onFormat(kind === 'bg' ? 'bgcolor' : 'color');
  }
  toolbar.addEventListener('input', function (event) {
    var input = event.target;
    if (!input || input.tagName !== 'INPUT' || input.type !== 'color') return;
    applyInlineColor(input.getAttribute('data-color'), input.value);
  });
  toolbar.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('button') : null;
    if (!button) return;
    var act = button.getAttribute('data-act');
    /* 行内格式：保留选区，交给应用层执行，避免静态格式栏移除后功能丢失。 */
    if (act === 'bold' || act === 'italic' || act === 'underline' || act === 'code') {
      if (!pending) return;
      if (act === 'code' && pending.multi) { SF.toast('行内代码请在同一段落内选择'); return; }
      pending = null;
      hideToolbar();
      if (onFormat) onFormat(act);
      return;
    }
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
    if (act === 'hl') {
      var hlInfo = pending; pending = null; hideToolbar();
      if (hlInfo) toggleHighlightFromInfo(hlInfo);
    }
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
      touchEditor(editing);
      marksOf(editing.id).forEach(function (mark) {
        mark.classList.toggle('annot-note', !!value);
        mark.classList.toggle('annot-hl', !value);
        if (mark.classList.contains('annot-note')) mark.setAttribute('data-note', value);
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

  /* 供斜杠命令等入口复用：把 DOM Range 转成标注所需的位置信息。 */
  function rangeInfo(range) {
    if (!range || range.collapsed) return null;
    var b1 = blockOf(range.startContainer);
    var b2 = blockOf(range.endContainer);
    if (!b1 || !b2 || b1 !== b2) return null;
    var path = pathOf(b1);
    if (!path) return null;
    var start = offsetIn(b1, range.startContainer, range.startOffset);
    var quote = range.toString();
    if (!quote || !quote.trim()) return null;
    return {
      path: path, start: start, end: start + quote.length,
      quote: quote, multi: false, blockEl: b1, range: range.cloneRange()
    };
  }
  function beginSelection(range, kind) {
    var info = rangeInfo(range);
    if (!info) {
      SF.toast('请在同一个段落内选择文字');
      return false;
    }
    if (kind === 'hl') { toggleHighlightFromInfo(info); return true; }
    pending = info;
    openEditor(null);
    return true;
  }
  /* 供节点图谱等入口直接创建一条带内容的笔记，不经过编辑器。 */
  function addFromRange(range, type, note) {
    var info = rangeInfo(range);
    if (!info) {
      SF.toast('请在同一个段落内选择文字');
      return null;
    }
    var annotation = {
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      path: info.path, start: info.start, end: info.end, quote: info.quote,
      type: type === 'note' ? 'note' : 'hl', note: note || '', created: Date.now()
    };
    stampAuthor(annotation);
    dropOverlaps(annotation.path, annotation.start, annotation.end, annotation.type === 'note' ? ['hl', 'note'] : ['hl']);
    if (!applyAnn(annotation)) {
      SF.toast('无法定位所选文字，请重新选择');
      return null;
    }
    list.push(annotation);
    if (annotation.type === 'note') {
      marksOf(annotation.id).forEach(function (mark) { mark.setAttribute('data-note', annotation.note); });
    }
    render();
    refreshNoteIcons();
    onChange(getList());
    return annotation.id;
  }

  function getList() {
    return list.map(function (a) {
      return {
        id: a.id, path: a.path, start: a.start, end: a.end,
        quote: a.quote, type: a.type, note: a.note, created: a.created,
        authorId: a.authorId, authorName: a.authorName,
        authorInitials: a.authorInitials, authorColor: a.authorColor,
        lastEditorId: a.lastEditorId, lastEditorName: a.lastEditorName,
        lastEditorInitials: a.lastEditorInitials, lastEditorColor: a.lastEditorColor,
        updatedAt: a.updatedAt
      };
    });
  }
  function load(items) {
    list = Array.isArray(items) ? items.filter(function (a) {
      return a && a.id && a.quote && Array.isArray(a.path) && typeof a.start === 'number';
    }) : [];
    render();
  }
  function loadFromDom() {
    var seen = Object.create(null);
    list = [];
    SF.$$('mark.annot-note[data-annot-id]', doc).forEach(function (mark) {
      var id = mark.getAttribute('data-annot-id');
      if (!id || seen[id]) return;
      var block = blockOf(mark);
      if (!block) return;
      var path = pathOf(block);
      if (!path) return;
      var before = document.createRange();
      before.selectNodeContents(block);
      try { before.setEndBefore(mark); } catch (e) { return; }
      var start = before.toString().length;
      var quote = mark.textContent || '';
      seen[id] = true;
      list.push({
        id: id, path: path, start: start, end: start + quote.length,
        quote: quote, type: 'note', note: mark.getAttribute('data-note') || '',
        dynamic: mark.classList.contains('sf-dynamic'), created: Date.now()
      });
    });
    render();
    refreshNoteIcons();
  }
  function applyAll() {
    var failed = 0;
    list.forEach(function (a) {
      if (a.dynamic || SF.$$('mark.annot[data-annot-id="' + a.id + '"]', doc).length) return;
      if (!applyAnn(a)) failed += 1;
      else if (a.type === 'note') {
        marksOf(a.id).forEach(function (mark) { mark.setAttribute('data-note', a.note || ''); });
      }
    });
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
    loadFromDom: loadFromDom,
    applyAll: applyAll,
    getList: getList,
    getById: id=>list.find(item=>item.id===id),
    render: render,
    jump: jump,
    unwrapAllMarks: unwrapAllMarks,
    openEditor: openEditor,
    rangeInfo: rangeInfo,
    beginSelection: beginSelection,
    addFromRange: addFromRange,
    toggleHighlightSelection: toggleHighlightSelection,
    isHighlightSelection: isHighlightSelection,
    remove: removeAnn,
    hideToolbar: hideToolbar,
    reposition: reposition,
    closeEditor: closeEditor
  };
};
