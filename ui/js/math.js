/* LaTeX math: protect math before Markdown parsing, render offline with KaTeX. */
window.SF = window.SF || {};
window.SF.math = (function () {
  'use strict';

  var SF = window.SF;
  var MATH_CLASS = 'sf-math';

  /* 先匹配行内代码，再匹配公式；$$ 优先于 $，\[ 优先于 \(。 */
  var CHUNK_RE = /(`+[^`]*`+)|(\$\$[\s\S]+?\$\$)|(\\\[[\s\S]+?\\\])|(\\\([\s\S]+?\\\))|((?<!\\)\$(?!\$)(?:\\.|[^$\\\n])+\$)/g;

  function encodeTex(tex) {
    return encodeURIComponent(String(tex == null ? '' : tex));
  }
  function decodeTex(value) {
    try { return decodeURIComponent(String(value || '')); } catch (e) { return ''; }
  }

  function spanHtml(tex, display) {
    tex = String(tex || '').trim();
    if (!tex) return '';
    return '<span class="' + MATH_CLASS + '" data-tex="' + encodeTex(tex) + '"' +
      ' data-display="' + (display ? '1' : '0') + '"></span>';
  }

  /* 把一段非代码文本中的公式替换为占位 span，避免 Markdown 解析破坏下标等字符。 */
  function protectChunk(chunk) {
    CHUNK_RE.lastIndex = 0;
    return chunk.replace(CHUNK_RE, function (match, code, displayDollar, displayBracket, inlineParen) {
      if (code) return match;
      if (displayDollar) return spanHtml(displayDollar.slice(2, -2), true);
      if (displayBracket) return spanHtml(displayBracket.slice(2, -2), true);
      if (inlineParen) return spanHtml(inlineParen.slice(2, -2), false);
      return spanHtml(match.slice(1, -1), false);
    });
  }

  /* 按围栏代码块切分，只处理正文部分。 */
  function protect(source) {
    var text = String(source || '');
    if (text.indexOf('$') < 0 && text.indexOf('\\(') < 0 && text.indexOf('\\[') < 0) return text;
    var lines = text.split('\n');
    var buffer = [];
    var out = [];
    var fence = false;
    var fenceChar = '';

    function flush() {
      if (!buffer.length) return;
      out.push(protectChunk(buffer.join('\n')));
      buffer = [];
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var head = line.match(/^\s*(```+|~~~+)/);
      if (head) {
        var ch = head[1].charAt(0);
        if (!fence) {
          flush();
          fence = true;
          fenceChar = ch;
        } else if (ch === fenceChar) {
          fence = false;
          fenceChar = '';
        }
        out.push(line);
        continue;
      }
      if (fence) out.push(line);
      else buffer.push(line);
    }
    flush();
    return out.join('\n');
  }

  function renderOne(el) {
    if (!el || el.getAttribute('data-rendered') === '1') return;
    var tex = decodeTex(el.getAttribute('data-tex'));
    var display = el.getAttribute('data-display') === '1';
    if (!tex) { el.setAttribute('data-rendered', '1'); return; }
    el.setAttribute('data-rendered', '1');
    if (typeof katex === 'undefined') {
      el.textContent = display ? '$$' + tex + '$$' : '$' + tex + '$';
      return;
    }
    try {
      katex.render(tex, el, {
        displayMode: display,
        throwOnError: false,
        strict: false,
        output: 'mathml'
      });
    } catch (err) {
      el.textContent = '公式错误：' + tex;
    }
  }

  function renderIn(root) {
    if (!root) return 0;
    var nodes = SF.$$('span.' + MATH_CLASS, root);
    nodes.forEach(renderOne);
    return nodes.length;
  }

  /* 把文本节点里的公式就地换成 <span class="sf-math">：渲染视图（contenteditable）
     里直接敲 $...$ 时不会走 Markdown 解析，只有靠这里补上。 */
  /* 渲染视图里刚敲完一个公式就把它变成已渲染的 span。
     两条硬约束（都是实测踩出来的）：
       1) 只能保留原来的文本节点当尾部，不能 replaceChild —— 换掉节点等于换掉光标落点，
          紧接着输入的字符会全部丢失；
       2) 尾部文本节点不能是空的 —— Chromium 会把空文本节点从可编辑区里清掉，
          选区跟着一起失效。所以 after 为空时留一个空格。 */
  function liveConvertAtCaret() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return null;
    var node = sel.anchorNode;
    var off = sel.anchorOffset;
    if (!node || node.nodeType !== 3) return null;
    var host = node.parentNode;
    while (host && host.nodeType === 1 && !host.isContentEditable &&
      !host.hasAttribute('contenteditable')) host = host.parentNode;
    if (!host || host.nodeType !== 1) return null;
    var text = node.nodeValue || '';
    var head = text.slice(0, off);
    var re = new RegExp(CHUNK_RE.source, 'g');
    var m;
    var hit = null;
    while ((m = re.exec(head))) { if (!m[1]) hit = m; }
    if (!hit) return null;
    var start = hit.index;
    var end = start + hit[0].length;
    if (end !== off) return null;
    var tex;
    var display;
    if (hit[2]) { tex = hit[0].slice(2, -2); display = true; }
    else if (hit[3]) { tex = hit[0].slice(2, -2); display = true; }
    else if (hit[4]) { tex = hit[0].slice(2, -2); display = false; }
    else { tex = hit[0].slice(1, -1); display = false; }
    if (!tex.trim()) return null;
    /* 开头的 $ 被反斜杠转义（\$）时不算公式起始。 */
    if (start > 0 && text.charAt(start - 1) === '\\') return null;
    var parent = node.parentNode;
    if (!parent) return null;
    var span = document.createElement('span');
    span.className = MATH_CLASS;
    span.setAttribute('contenteditable', 'false');
    span.setAttribute('data-tex', encodeTex(tex.trim()));
    if (display) span.setAttribute('data-display', '1');
    var before = text.slice(0, start);
    parent.insertBefore(span, node);
    if (before) parent.insertBefore(document.createTextNode(before), span);
    node.nodeValue = text.slice(end) || ' ';
    renderOne(span);
    function place() {
      try {
        var r = document.createRange();
        r.setStart(node, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      } catch (err) { /* 选区不可设就让浏览器自己收尾 */ }
    }
    place();
    /* 浏览器在 input 事件结束后可能再重置一次选区，下一帧补一次。 */
    if (window.requestAnimationFrame) window.requestAnimationFrame(place);
    return tex.trim();
  }

  function normalizeTextNode(node) {
    var text = node.nodeValue || '';
    if (text.indexOf('$') < 0 && text.indexOf('\\(') < 0 && text.indexOf('\\[') < 0) return 0;
    var re = new RegExp(CHUNK_RE.source, 'g');
    var frag = document.createDocumentFragment();
    var last = 0;
    var made = 0;
    var m;
    while ((m = re.exec(text))) {
      if (m[1]) continue;
      var whole = m[0];
      var tex;
      var display;
      if (m[2]) { tex = whole.slice(2, -2); display = true; }
      else if (m[3]) { tex = whole.slice(2, -2); display = true; }
      else if (m[4]) { tex = whole.slice(2, -2); display = false; }
      else { tex = whole.slice(1, -1); display = false; }
      if (!tex.trim()) continue;
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      var span = document.createElement('span');
      span.className = MATH_CLASS;
      span.setAttribute('contenteditable', 'false');
      span.setAttribute('data-tex', encodeTex(tex.trim()));
      span.setAttribute('data-display', display ? '1' : '0');
      frag.appendChild(span);
      last = m.index + whole.length;
      made += 1;
    }
    if (!made) return 0;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
    return made;
  }

  function normalizeIn(root) {
    if (!root) return 0;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var list = [];
    var n;
    while ((n = walker.nextNode())) {
      var parent = n.parentNode;
      if (!parent || !parent.closest) continue;
      if (parent.closest('pre, code, .' + MATH_CLASS)) continue;
      list.push(n);
    }
    var made = 0;
    list.forEach(function (node) {
      if (!node.parentNode) return;
      made += normalizeTextNode(node);
    });
    if (made) renderIn(root);
    return made;
  }

  function hasMath(source) {
    CHUNK_RE.lastIndex = 0;
    return CHUNK_RE.test(String(source || ''));
  }

  return {
    protect: protect,
    normalizeIn: normalizeIn,
    liveConvertAtCaret: liveConvertAtCaret,
    renderIn: renderIn,
    renderOne: renderOne,
    hasMath: hasMath,
    encodeTex: encodeTex,
    decodeTex: decodeTex,
    CLASS: MATH_CLASS
  };
})();
