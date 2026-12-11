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
    renderIn: renderIn,
    renderOne: renderOne,
    hasMath: hasMath,
    encodeTex: encodeTex,
    decodeTex: decodeTex,
    CLASS: MATH_CLASS
  };
})();
