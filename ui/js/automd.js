/* Typora-style Markdown input rules for the rendered editor.
   Only applies to plain text in paragraphs; never inside code/links/notes. */
window.SF = window.SF || {};
window.SF.createAutoMarkdown = function (options) {
  'use strict';
  var SF = window.SF;
  var doc = options.doc;
  var onChange = options.onChange || function () {};
  var composing = false;
  var BLOCK = 'p,div,h1,h2,h3,h4,h5,h6,li,blockquote,td,th';
  var BLOCK_TAGS = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|TABLE|THEAD|TBODY|TR|TD|TH|FIGURE|FIGCAPTION|HR|SECTION|ARTICLE|DETAILS|SUMMARY|DL|DT|DD|ADDRESS)$/;
  var SKIP = 'pre,code,a,mark.annot,span.term-mark,.md-literal';

  function insideSkipped(node) {
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    return !!(el && el.closest && el.closest(SKIP));
  }
  function blockOf(node) {
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    var block = el && el.closest ? el.closest(BLOCK) : null;
    if (!block || block === doc) return null;
    return doc.contains(block) ? block : null;
  }
  /* contenteditable 在空 article 中会先产生裸文本节点；
     先把它包进段落，块级输入规则才能识别 "- " / "1. "。 */
  function ensureRootBlocks() {
    var sel = window.getSelection();
    var caretRange = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    var caretNode = caretRange && caretRange.startContainer;
    var caretOffset = caretRange && caretRange.startOffset;
    var parent = caretNode && (caretNode.nodeType === 3 ? caretNode.parentNode : caretNode);
    if (!parent || parent !== doc) return;
    var nodes = Array.prototype.slice.call(doc.childNodes);
    var paragraph = null;
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node.nodeType === 1 && BLOCK_TAGS.test(node.tagName)) {
        paragraph = null;
        continue;
      }
      if (node.nodeType === 3 && !node.nodeValue) {
        doc.removeChild(node);
        continue;
      }
      if (!paragraph) {
        paragraph = document.createElement('p');
        doc.insertBefore(paragraph, node);
      }
      paragraph.appendChild(node);
    }
    /* 移动文本节点后浏览器可能把选区收回到 article，显式恢复到原文本节点。 */
    if (caretNode && caretNode.nodeType === 3 && doc.contains(caretNode)) {
      try {
        var restored = document.createRange();
        restored.setStart(caretNode, Math.min(caretOffset, caretNode.nodeValue.length));
        restored.collapse(true);
        sel.removeAllRanges();
        sel.addRange(restored);
      } catch (e) {}
    }
  }
  function caret() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return null;
    var range = sel.getRangeAt(0);
    if (!doc.contains(range.startContainer)) return null;
    return range;
  }
  function placeCaret(node, offset) {
    var range = document.createRange();
    var sel = window.getSelection();
    if (node.nodeType === 3) range.setStart(node, Math.min(offset, node.nodeValue.length));
    else range.selectNodeContents(node);
    /* 新建的空块里通常只有一个占位 <br>；折叠到元素末尾会停在 <br> 之后，
       紧接着的输入会被浏览器吞掉，必须落在块内开头（<br> 之前）。 */
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function selectElement(el) {
    var range = document.createRange();
    range.selectNodeContents(el);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function textBeforeCaret(range) {
    var node = range.startContainer;
    if (!node || node.nodeType !== 3) return null;
    return { node: node, text: node.nodeValue.slice(0, range.startOffset), offset: range.startOffset };
  }
  function escapedAt(text, index) {
    var n = 0;
    for (var i = index - 1; i >= 0 && text.charAt(i) === '\\'; i--) n += 1;
    return n % 2 === 1;
  }
  function replaceTextNodeRange(node, start, end, el) {
    var range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    range.deleteContents();
    range.insertNode(el);
    var after = document.createRange();
    after.setStartAfter(el);
    after.collapse(true);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(after);
  }
  function makeElement(tag, text, attrs) {
    var el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (attrs) Object.keys(attrs).forEach(function (key) { el.setAttribute(key, attrs[key]); });
    return el;
  }

  function inlineRules(text) {
    return [
      { re: /\*\*([^*\n]+)\*\*$/, tag: 'strong', inner: 1 },
      { re: /__([^_\n]+)__$/, tag: 'strong', inner: 1 },
      { re: /~~([^~\n]+)~~$/, tag: 'del', inner: 1 },
      { re: /\|\|([^|\n]+)\|\|$/, tag: 'span', inner: 1, attrs: { 'class': 'md-spoiler', 'role': 'button', 'tabindex': '0', 'aria-expanded': 'false', 'title': '点击显示剧透' } },
      { re: /`([^`\n]+)`$/, tag: 'code', inner: 1 },
      { re: /\[([^\]\n]+)\]\(([^)\s]+)\)$/, tag: 'a', link: true }
    ];
  }

  function convertInline() {
    var range = caret();
    if (!range) return false;
    var info = textBeforeCaret(range);
    if (!info) return false;
    if (insideSkipped(info.node)) return false;
    var text = info.text;
    var rules = inlineRules(text);
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      var match = text.match(rule.re);
      if (!match) continue;
      var start = text.length - match[0].length;
      if (escapedAt(text, start)) continue;
      var el;
      if (rule.link) {
        var href = match[2];
        el = makeElement('a', match[1], { href: href });
      } else {
        el = makeElement(rule.tag, match[rule.inner], rule.attrs);
      }
      replaceTextNodeRange(info.node, start, text.length, el);
      onChange('inline');
      return true;
    }
    /* 强调：必须在 ** 之后判断，避免 **x** 被当成 *x*。 */
    var emMatch = text.match(/(^|[^*_])([*_])([^*_\n]+)\2$/);
    if (emMatch) {
      var emStart = text.length - emMatch[0].length + emMatch[1].length;
      if (!escapedAt(text, emStart)) {
        var em = makeElement('em', emMatch[3]);
        replaceTextNodeRange(info.node, emStart, text.length, em);
        onChange('inline');
        return true;
      }
    }
    return false;
  }

  /* \* \# 等转义字符：显示字面量，序列化时还原为 \*。 */
  function convertEscape() {
    var range = caret();
    if (!range) return false;
    var info = textBeforeCaret(range);
    if (!info) return false;
    if (insideSkipped(info.node)) return false;
    var match = info.text.match(/\\([\\`*_{}\[\]()#+\-.!~>])$/);
    if (!match) return false;
    var start = info.text.length - 2;
    if (escapedAt(info.text, start)) return false;
    var span = makeElement('span', match[1], { 'class': 'md-literal', 'data-md-char': match[1] });
    replaceTextNodeRange(info.node, start, info.text.length, span);
    onChange('escape');
    return true;
  }

  function blockPrefix(block) {
    if (!block || block.querySelector && block.querySelector('.md-literal')) return null;
    /* contenteditable 可能在行尾留下零宽字符或 NBSP；先归一化，否则
       "- " / "1. " 看起来一样却匹配不到。 */
    var text = String(block.textContent || '')
      .replace(/\u200b/g, '')
      .replace(/\u00a0/g, ' ');
    var m;
    if ((m = text.match(/^(#{1,6})\s+$/))) return { type: 'heading', level: m[1].length };
    if (/^>\s+$/.test(text)) return { type: 'quote' };
    if (/^[-*+]\s+$/.test(text)) return { type: 'ul' };
    if (/^\d+\.\s+$/.test(text)) return { type: 'ol' };
    return null;
  }

  function convertBlock() {
    var range = caret();
    if (!range) return false;
    var block = blockOf(range.startContainer);
    if (!block) return false;
    /* 表格单元格/列表项里替换块标签会破坏表格/列表结构，保持行内语法即可。 */
    if (/^(TD|TH|LI)$/.test(block.tagName)) return false;
    var info = blockPrefix(block);
    if (!info) return false;
    var parent = block.parentNode;
    if (!parent) return false;
    if (info.type === 'heading') {
      var heading = document.createElement('h' + info.level);
      heading.innerHTML = '<br>';
      parent.replaceChild(heading, block);
      placeCaret(heading, 0);
    } else if (info.type === 'quote') {
      var bq = document.createElement('blockquote');
      var p = document.createElement('p');
      p.innerHTML = '<br>';
      bq.appendChild(p);
      parent.replaceChild(bq, block);
      placeCaret(p, 0);
    } else {
      var list = document.createElement(info.type === 'ul' ? 'ul' : 'ol');
      var li = document.createElement('li');
      li.innerHTML = '<br>';
      list.appendChild(li);
      parent.replaceChild(list, block);
      placeCaret(li, 0);
    }
    onChange('block');
    return true;
  }

  function handleInput(event) {
    if (composing) return;
    var inputType = event && event.inputType;
    if (inputType && inputType.indexOf('insert') !== 0) return;
    ensureRootBlocks();
    if (convertEscape()) return;
    if (convertInline()) return;
    convertBlock();
  }

  function handleKeyDown(event) {
    if (composing || !event) return false;
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey) return false;
    var range = caret();
    if (!range) return false;
    var block = blockOf(range.startContainer);
    if (!block) return false;
    /* 标题行的回车：行首/行尾都显式拆成普通段落，不再让浏览器分裂标题
       （分裂会生成一条空标题并让后续标题整体重编号，光标还可能落进编号里）。 */
    if (/^H[1-6]$/.test(block.tagName)) {
      var headerPlain = block.cloneNode(true);
      var headerNo = headerPlain.querySelector('.sf-heading-no');
      if (headerNo) headerNo.parentNode.removeChild(headerNo);
      var headerText = String(headerPlain.textContent || '').replace(/[\u200b\u00a0]/g, '').trim();
      var headerEmbedded = headerPlain.querySelector('img,hr,table,pre,figure,video,audio,ul,ol');
      var head = range.cloneRange();
      head.selectNodeContents(block);
      head.setEnd(range.startContainer, range.startOffset);
      var beforeText = String(head.cloneContents().textContent || '').replace(/[\u200b\u00a0]/g, '').trim();
      var tail = range.cloneRange();
      tail.selectNodeContents(block);
      tail.setStart(range.startContainer, range.startOffset);
      var tailText = String(tail.cloneContents().textContent || '').replace(/[\u200b\u00a0]/g, '').trim();
      if (!headerText && !headerEmbedded) {
        var emptyPara = document.createElement('p');
        emptyPara.innerHTML = '<br>';
        block.parentNode.replaceChild(emptyPara, block);
        placeCaret(emptyPara, 0);
        onChange('block');
        event.preventDefault();
        return true;
      }
      if (!beforeText) {
        /* 行首回车：在标题前开一个新段落，标题本身不动（编号也不会跳位）。 */
        var beforePara = document.createElement('p');
        beforePara.innerHTML = '<br>';
        block.parentNode.insertBefore(beforePara, block);
        placeCaret(beforePara, 0);
        onChange('block');
        event.preventDefault();
        return true;
      }
      if (!tailText) {
        /* 行尾回车：退出标题，进入普通段落，后续文字不再沿用标题样式。 */
        var afterPara = document.createElement('p');
        afterPara.innerHTML = '<br>';
        block.parentNode.insertBefore(afterPara, block.nextSibling);
        placeCaret(afterPara, 0);
        onChange('block');
        event.preventDefault();
        return true;
      }
    }
    var text = block.textContent.trim();
    var fence = text.match(/^(```+|~~~+)\s*([A-Za-z0-9_+#.-]*)$/);
    if (!fence) return false;
    var pre = document.createElement('pre');
    var code = document.createElement('code');
    if (fence[2]) code.className = 'language-' + fence[2];
    pre.setAttribute('data-dw-fence',fence[2]);
    code.appendChild(document.createElement('br'));
    pre.appendChild(code);
    var after = document.createElement('p');
    after.innerHTML = '<br>';
    var parent = block.parentNode;
    parent.insertBefore(pre, block);
    parent.insertBefore(after, block);
    parent.removeChild(block);
    placeCaret(code,0);
    onChange('fence');
    event.preventDefault();
    return true;
  }

  doc.addEventListener('compositionstart', function () { composing = true; });
  doc.addEventListener('compositionend', function () { composing = false; });

  return {
    handleInput: handleInput,
    handleKeyDown: handleKeyDown,
    ensureRootBlocks: ensureRootBlocks
  };
};
