/* Markdown rendering and HTML -> Markdown conversion. */
window.SF = window.SF || {};
window.SF.markdown = (function () {
  'use strict';

  var SF = window.SF;

  function slugify(text) {
    return String(text || '').trim().toLowerCase()
      .replace(/[\s\u3000]+/g, '-')
      .replace(/[^\w\u3400-\u9fff\uf900-\ufaff.\-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  function ensureHeadingIds(root) {
    var used = Object.create(null);
    SF.$$('h1,h2,h3,h4,h5,h6', root).forEach(function (h, index) {
      var id = h.id && h.id.trim();
      var text = h.textContent.replace(/\{no-term\}|\{无术语\}/g, '').replace(/\s+/g, ' ').trim();
      if (!id) id = slugify(text) || ('section-' + (index + 1));
      var base = id, n = 2;
      while (used[id]) { id = base + '-' + n; n += 1; }
      used[id] = true;
      h.id = id;
    });
  }

  /* ---------- 题注（与图片/表格绑定） ---------- */
  function captionOf(node) {
    if (!node || node.nodeName !== 'P') return null;
    var text = (node.textContent || '').trim();
    var m = text.match(/^[\^＾]\s*(.+)$/);
    return m ? m : null;
  }
  function stripCaret(el) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
    var first = walker.nextNode();
    if (first) first.nodeValue = first.nodeValue.replace(/^\s*[\^＾]\s*/, '');
  }
  /* 把「图片段落 / 表格 + 紧随其后的 ^ 题注段落」包成 figure.sf-fig。 */
  function buildFigures(root) {
    var index = 0;
    var counters = { image: 0, table: 0 };
    var nodes = Array.prototype.slice.call(root.children);
    nodes.forEach(function (node) {
      var media = null;
      var kind = 'image';
      if (node.nodeName === 'P') {
        var only = node.children.length === 1 ? node.firstElementChild : null;
        if (only && only.nodeName === 'IMG' && !(node.textContent || '').trim()) media = only;
      } else if (node.nodeName === 'TABLE') {
        media = node;
        kind = 'table';
      }
      if (!media) return;
      var next = node.nextElementSibling;
      var cap = captionOf(next);
      var figure = document.createElement('figure');
      figure.className = 'sf-fig';
      figure.setAttribute('data-fig-index', String(index++));
      figure.setAttribute('data-fig-kind', kind);
      figure.setAttribute('data-fig-no', String(counters[kind] += 1));
      root.insertBefore(figure, node);
      figure.appendChild(media);
      if (node !== media && node.parentNode === root) root.removeChild(node);
      if (cap && next && next.parentNode === root) {
        var caption = document.createElement('figcaption');
        var clone = next.cloneNode(true);
        stripCaret(clone);
        caption.innerHTML = clone.innerHTML;
        figure.appendChild(caption);
        root.removeChild(next);
      }
    });
  }

  /* 扫描 Markdown 中的图片与表格（含可选题注），供管理侧栏使用。 */
  function parseFigures(markdown) {
    var lines = String(markdown || '').split('\n');
    var fence = false;
    var figures = [];
    function captionAfter(start) {
      for (var j = start + 1; j < lines.length; j++) {
        if (!lines[j].trim()) continue;
        var m = lines[j].match(/^\s*[\^＾]\s*(.+?)\s*$/);
        return m ? { line: j, text: m[1] } : null;
      }
      return null;
    }
    for (var i = 0; i < lines.length; i++) {
      if (/^\s*(```+|~~~+)/.test(lines[i])) { fence = !fence; continue; }
      if (fence) continue;
      var img = lines[i].match(/^\s*!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)\s*$/);
      if (img) {
        var cap = captionAfter(i);
        figures.push({
          index: figures.length,
          kind: 'image',
          line: i,
          endLine: i,
          src: img[2],
          alt: img[1],
          captionLine: cap ? cap.line : -1,
          caption: cap ? cap.text : ''
        });
        continue;
      }
      if (!/^\s*\|/.test(lines[i])) continue;
      var j = i;
      while (j < lines.length && /^\s*\|/.test(lines[j])) j++;
      if (j - i >= 2 && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
        var tcap = captionAfter(j - 1);
        figures.push({
          index: figures.length,
          kind: 'table',
          line: i,
          endLine: j - 1,
          src: '',
          alt: '',
          captionLine: tcap ? tcap.line : -1,
          caption: tcap ? tcap.text : ''
        });
        i = j - 1;
      }
    }
    return figures;
  }

  /* ---------- Markdown 表格对齐（参考 VS Code Markdown All in One 的表格格式化） ---------- */
  function splitTableRow(line) {
    var text = String(line == null ? '' : line).trim();
    if (text.charAt(0) === '|') text = text.slice(1);
    if (text.charAt(text.length - 1) === '|') text = text.slice(0, -1);
    var cells = [];
    var current = '';
    var inCode = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '\\' && i + 1 < text.length) {
        current += ch + text.charAt(i + 1);
        i += 1;
        continue;
      }
      if (ch === '`') { inCode = !inCode; current += ch; continue; }
      if (ch === '|' && !inCode) { cells.push(current.trim()); current = ''; continue; }
      current += ch;
    }
    cells.push(current.trim());
    return cells;
  }

  function isTableSeparator(line) {
    if (String(line || '').indexOf('-') < 0) return false;
    var cells = splitTableRow(line);
    if (!cells.length) return false;
    return cells.every(function (cell) { return /^:?-+:?$/.test(cell); });
  }

  /* 中日韩字符按 2 列宽计算，保证等宽字体下管道符对齐。 */
  function displayWidth(text) {
    var width = 0;
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      if (code >= 0x1100 && (
        code <= 0x115f ||
        code === 0x2329 || code === 0x232a ||
        (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
        (code >= 0xac00 && code <= 0xd7a3) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xfe10 && code <= 0xfe19) ||
        (code >= 0xfe30 && code <= 0xfe6f) ||
        (code >= 0xff00 && code <= 0xff60) ||
        (code >= 0xffe0 && code <= 0xffe6) ||
        (code >= 0x20000 && code <= 0x2fffd)
      )) width += 2;
      else width += 1;
    }
    return width;
  }

  function spaces(count) {
    var out = '';
    for (var i = 0; i < count; i++) out += ' ';
    return out;
  }

  function padCell(text, width, align) {
    var gap = Math.max(0, width - displayWidth(text));
    if (align === 'right') return spaces(gap) + text;
    if (align === 'center') {
      var left = Math.floor(gap / 2);
      return spaces(left) + text + spaces(gap - left);
    }
    return text + spaces(gap);
  }

  function alignOf(separatorCell) {
    var left = separatorCell.charAt(0) === ':';
    var right = separatorCell.charAt(separatorCell.length - 1) === ':';
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  }

  /* 把文档中所有 GFM 表格的列宽补齐；返回 { markdown, count, changed }。 */
  function formatTables(markdown) {
    var lines = String(markdown == null ? '' : markdown).split('\n');
    var fence = false;
    var count = 0;
    for (var i = 0; i < lines.length; i++) {
      if (/^\s*(```|~~~)/.test(lines[i])) { fence = !fence; continue; }
      if (fence) continue;
      if (lines[i].indexOf('|') < 0 || i + 1 >= lines.length || !isTableSeparator(lines[i + 1])) continue;
      var header = splitTableRow(lines[i]);
      var sep = splitTableRow(lines[i + 1]);
      var rows = [];
      var j = i + 2;
      while (j < lines.length && lines[j].trim() !== '' && lines[j].indexOf('|') >= 0 &&
             !/^\s*(```|~~~)/.test(lines[j])) {
        rows.push(splitTableRow(lines[j]));
        j += 1;
      }
      var columns = Math.max(header.length, sep.length);
      rows.forEach(function (row) { columns = Math.max(columns, row.length); });
      if (columns < 1) continue;
      while (header.length < columns) header.push('');
      while (sep.length < columns) sep.push('---');
      var aligns = sep.map(alignOf);
      var widths = [];
      for (var c = 0; c < columns; c++) {
        var width = Math.max(3, displayWidth(header[c]));
        rows.forEach(function (row) {
          width = Math.max(width, displayWidth(row[c] || ''));
        });
        widths.push(width);
      }
      var indent = (lines[i].match(/^\s*/) || [''])[0];
      var formatted = [];
      function buildRow(cells) {
        var out = [];
        for (var k = 0; k < columns; k++) out.push(padCell(cells[k] == null ? '' : cells[k], widths[k], aligns[k]));
        return indent + '| ' + out.join(' | ') + ' |';
      }
      formatted.push(buildRow(header));
      var sepCells = [];
      for (var s = 0; s < columns; s++) {
        var width = widths[s];
        if (aligns[s] === 'center') sepCells.push(':' + new Array(Math.max(1, width - 2) + 1).join('-') + ':');
        else if (aligns[s] === 'right') sepCells.push(new Array(Math.max(2, width - 1) + 1).join('-') + ':');
        else sepCells.push(new Array(Math.max(3, width) + 1).join('-'));
      }
      formatted.push(indent + '| ' + sepCells.join(' | ') + ' |');
      rows.forEach(function (row) {
        while (row.length < columns) row.push('');
        formatted.push(buildRow(row));
      });
      lines.splice.apply(lines, [i, j - i].concat(formatted));
      count += 1;
      i += formatted.length - 1;
    }
    var result = lines.join('\n');
    return { markdown: result, count: count, changed: result !== String(markdown == null ? '' : markdown) };
  }

  function render(source) {
    var text = String(source || '').replace(/^\[TOC\]\s*$/gim, '');
    if (SF.notes) text = SF.notes.preprocessMarkdown(text);
    if (SF.links) text = SF.links.preprocessMarkdown(text);
    if (SF.citations) text = SF.citations.preprocessMarkdown(text);
    if (SF.math) text = SF.math.protect(text);
    if (typeof marked === 'undefined') throw new Error('Markdown 解析库未加载');
    var html = marked.parse(text, { gfm: true, breaks: false });
    var holder = document.createElement('div');
    holder.innerHTML = html;
    if (SF.math) SF.math.renderIn(holder);
    ensureHeadingIds(holder);
    buildFigures(holder);
    if (SF.regmap) SF.regmap.renderIn(holder);
    if (SF.wavedrom) SF.wavedrom.renderIn(holder);
    return holder.innerHTML;
  }

  async function renderAsync(source) {
    var text = String(source || '').replace(/^\[TOC\]\s*$/gim, '');
    if (SF.notes) text = SF.notes.preprocessMarkdown(text);
    if (SF.links) text = SF.links.preprocessMarkdown(text);
    if (SF.citations) text = SF.citations.preprocessMarkdown(text);
    if (SF.math) text = SF.math.protect(text);
    var api = window.SF.api;
    if (api && api.available && text.length >= 40000) {
      try {
        var html = await api.renderMarkdown(text);
        var holder = document.createElement('div');
        holder.innerHTML = html;
        if (SF.math) SF.math.renderIn(holder);
        ensureHeadingIds(holder);
        buildFigures(holder);
        if (SF.regmap) SF.regmap.renderIn(holder);
        if (SF.wavedrom) SF.wavedrom.renderIn(holder);
        return holder.innerHTML;
      } catch (e) { /* fall back to marked */ }
    }
    return render(text);
  }

  function unwrapMarks(root) {
    SF.$$('mark.annot', root).forEach(function (mark) {
      if (mark.classList.contains('annot-note') || mark.classList.contains('sf-dynamic')) return;
      var parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    });
  }

  function unwrapTerms(root) {
    SF.$$('span.term-mark', root).forEach(function (span) {
      var parent = span.parentNode;
      if (!parent) return;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
      parent.normalize();
    });
  }

  /* ---------- annexes & references ---------- */
  function scanLines(markdown) {
    var fence = false;
    return String(markdown || '').split('\n').map(function (line) {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      return { text: line, fence: fence };
    });
  }

  function parseAnnexes(markdown) {
    var lines = scanLines(markdown);
    var annexes = [];
    var current = null;
    lines.forEach(function (item, i) {
      var line = item.text;
      if (item.fence) return;
      var head = line.match(/^##\s+(?:附录|Annex)\s*([A-Z])(?:\s*[（(][^）)]*[）)])?\s*(.*)$/i);
      if (head) {
        current = {
          letter: head[1].toUpperCase(),
          title: (head[2] || '').trim(),
          line: i,
          children: []
        };
        annexes.push(current);
        return;
      }
      if (/^#{1,2}\s+/.test(line)) { current = null; return; }
      if (!current) return;
      var sub = line.match(/^(#{3,4})\s+([A-Z])\.(\d+(?:\.\d+)*)\s*[.、]?\s*(.*)$/);
      if (sub && sub[2].toUpperCase() === current.letter) {
        current.children.push({
          level: sub[1].length,
          number: sub[2].toUpperCase() + '.' + sub[3],
          title: (sub[4] || '').trim(),
          line: i
        });
      }
    });
    return annexes;
  }

  function parseReferences(markdown) {
    var lines = scanLines(markdown);
    var start = -1;
    lines.forEach(function (item, i) {
      if (!item.fence && /^##\s+(?:参考文献|References)\s*$/i.test(item.text)) start = i;
    });
    if (start < 0) return { entries: [], start: -1 };
    var entries = [];
    for (var i = start + 1; i < lines.length; i++) {
      if (lines[i].fence) continue;
      if (/^#{1,6}\s+/.test(lines[i].text)) break;
      var item = lines[i].text.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
      if (!item) continue;
      var text = item[1].trim();
      /* 兼容旧版本写出的 `\[编号\]` 形式（turndown 转义残留）。 */
      var keyed = text.match(/^\\?\[([^\]\\]+)\\?\]\s*(.*)$/);
      entries.push({
        key: keyed ? keyed[1] : String(entries.length + 1),
        text: keyed ? keyed[2] : text,
        raw: text,
        line: i
      });
    }
    return { entries: entries, start: start };
  }

  function toMarkdown(source, options) {
    var opts = options || {};
    var holder;
    if (typeof source === 'string') {
      holder = document.createElement('div');
      holder.innerHTML = source;
    } else if (source && source.cloneNode) {
      holder = document.createElement('div');
      holder.appendChild(source.cloneNode(true));
    } else {
      return '';
    }
    /* 参考文献是 citeproc 根据引用动态生成的展示层，不属于 Markdown 正文；
       序列化回 Markdown 前必须丢掉，否则每次保存都会把旧列表固化进正文。 */
    SF.$$('[data-sf-bib]', holder).forEach(function (el) { el.parentNode.removeChild(el); });
    /* 自动标题编号是渲染层装饰，不能写进 Markdown，否则下次渲染会叠加。 */
    SF.$$('.sf-heading-no', holder).forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    SF.$$('.annot-flash', holder).forEach(function (m) { m.classList.remove('annot-flash'); });
    /* 空标题只会写成孤零零的 `#`，一旦落盘就丢了标题文字；序列化前直接丢弃。 */
    SF.$$('h1,h2,h3,h4,h5,h6', holder).forEach(function (heading) {
      if (!heading.textContent.replace(/\u200b/g, '').trim() &&
          !heading.querySelector('img,table,figure')) {
        heading.parentNode.removeChild(heading);
      }
    });
    if (opts.unwrapAnnotations !== false) unwrapMarks(holder);
    unwrapTerms(holder);
    SF.$$('[contenteditable]', holder).forEach(function (el) { el.removeAttribute('contenteditable'); });

    var service = new TurndownService({
      headingStyle: 'atx',
      hr: '---',
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
      strongDelimiter: '**'
    });
    if (window.turndownPluginGfm && turndownPluginGfm.gfm) {
      service.use(turndownPluginGfm.gfm);
    }

    /* GFM 插件的表格规则遇到空单元格/<br> 会输出断行（| / | / ...），
       把一张空表格写成多行伪表格。这里用明确的 GFM 表格规则接管：
       每格先转成行内 Markdown、压成一行、转义竖线，空单元格就是空格。 */
    service.addRule('sfTable', {
      filter: 'table',
      replacement: function (content, node) {
        var trs = node.querySelectorAll('tr');
        var rows = [];
        for (var r = 0; r < trs.length; r++) {
          var cells = trs[r].querySelectorAll('th,td');
          if (!cells.length) continue;
          var vals = [];
          for (var c = 0; c < cells.length; c++) {
            var cellMd = service.turndown(cells[c].innerHTML || '').trim();
            cellMd = cellMd.replace(/\s*\n+\s*/g, ' ').replace(/\|/g, '\\|');
            vals.push(cellMd);
          }
          if (vals.length) rows.push(vals);
        }
        if (!rows.length) return '';
        var cols = rows[0].length;
        function line(vals) {
          var out = '';
          for (var i = 0; i < cols; i++) out += '| ' + (vals[i] || '') + ' ';
          return out + '|';
        }
        var firstCells = trs[0].querySelectorAll('th,td');
        var sep = [];
        for (var k = 0; k < cols; k++) {
          var align = '';
          if (firstCells[k]) {
            align = (firstCells[k].style && firstCells[k].style.textAlign) ||
              firstCells[k].getAttribute('align') || '';
          }
          align = String(align).toLowerCase();
          sep.push(align === 'center' ? ':---:' : (align === 'right' ? '---:' : (align === 'left' ? ':---' : '---')));
        }
        var out = line(rows[0]) + '\n' + line(sep);
        for (var b = 1; b < rows.length; b++) out += '\n' + line(rows[b]);
        return '\n\n' + out + '\n\n';
      }
    });

    service.addRule('mdLiteral', {
      filter: function (node) {
        return node.nodeName === 'SPAN' && node.classList.contains('md-literal');
      },
      replacement: function (content, node) {
        return '\\' + (node.getAttribute('data-md-char') || content);
      }
    });

    service.addRule('underline', {
      filter: ['u'],
      replacement: function (content) {
        return '<u>' + content + '</u>';
      }
    });

    service.addRule('image', {
      filter: 'img',
      replacement: function (content, node) {
        var src = node.getAttribute('data-rel-src') || node.getAttribute('src') || '';
        var alt = (node.getAttribute('alt') || '').replace(/[\r\n]+/g, ' ').replace(/\]/g, '\\]');
        var title = node.getAttribute('title');
        if (!src) return '';
        return '![' + alt + '](' + src + (title ? ' "' + title.replace(/"/g, '\\"') + '"' : '') + ')';
      }
    });
    service.addRule('sfFigure', {
      filter: function (node) {
        return node.nodeName === 'FIGURE' && node.classList.contains('sf-fig');
      },
      replacement: function (content, node) {
        var media = node.querySelector('img, table');
        if (!media) return content;
        var inner = service.turndown(media.outerHTML || '').trim();
        var caption = node.querySelector('figcaption');
        var text = caption ? caption.textContent.replace(/\s+/g, ' ').trim() : '';
        return '\n\n' + inner + (text ? '\n\n^ ' + text : '') + '\n\n';
      }
    });
    service.addRule('figcaption', {
      filter: 'figcaption',
      replacement: function (content) {
        var text = content.trim().replace(/\s+/g, ' ');
        return text ? '\n\n^ ' + text + '\n\n' : '';
      }
    });
    service.addRule('noteBox', {
      filter: function (node) {
        return node.nodeName === 'DIV' && node.classList.contains('note');
      },
      replacement: function (content, node) {
        /* 注释框是文档里的原生 HTML，不是引用：保留 <div class="note"> 结构，
           否则 DOM→Markdown 往返会把它改写成 blockquote，渲染样式随之丢失。 */
        var inner = (node.innerHTML || '').trim();
        if (!inner) return '';
        return '\n\n<div class="note">' + inner + '</div>\n\n';
      }
    });
    service.addRule('regmap', {
      filter: function (node) {
        return node.nodeName === 'FIGURE' && node.classList.contains('regmap');
      },
      replacement: function (content, node) {
        var source = node.getAttribute('data-regmap-src');
        if (!source) return '\n\n';
        return '\n\n~~~regmap\n' + source + '\n~~~\n\n';
      }
    });
    service.addRule('sfListmapToggle', {
      filter: function (node) {
        return node.nodeName === 'BUTTON' && node.classList.contains('sf-mm-toggle');
      },
      replacement: function () { return ''; }
    });
    service.addRule('sfListmap', {
      filter: function (node) {
        return node.nodeName === 'DIV' && node.classList.contains('sf-mindmap');
      },
      replacement: function () { return ''; }
    });
    service.addRule('sfListmapWrap', {
      filter: function (node) {
        return node.nodeName === 'DIV' && node.classList.contains('sf-list-wrap');
      },
      replacement: function (content) { return content; }
    });
    service.addRule('sfWavedrom', {
      filter: function (node) {
        return node.nodeName === 'FIGURE' && node.classList.contains('sf-wavedrom');
      },
      replacement: function (content, node) {
        /* 时序图以源码为准：回写围栏代码块，图形只是渲染层。 */
        var source = node.getAttribute('data-sf-wave-src');
        if (!source) return '';
        return '\n\n~~~wavedrom\n' + source + '\n~~~\n\n';
      }
    });
    service.addRule('sfMath', {
      filter: function (node) {
        return node.nodeName === 'SPAN' && node.classList.contains('sf-math');
      },
      replacement: function (content, node) {
        var tex = SF.math ? SF.math.decodeTex(node.getAttribute('data-tex')) : '';
        if (!tex) return content;
        if (node.getAttribute('data-display') === '1') {
          return '\n\n$$\n' + tex + '\n$$\n\n';
        }
        return '$' + tex + '$';
      }
    });
    service.addRule('sfPandocCite', {
      filter: function (node) {
        /* 浏览器或旧版本可能洗掉 class，只要还留着原始标记就按引用回写。 */
        return node.getAttribute && node.getAttribute('data-cite-raw') !== null;
      },
      replacement: function (content, node) {
        var raw = node.getAttribute('data-cite-raw') || '';
        return raw || content;
      }
    });
    service.addRule('sfCite', {
      filter: function (node) {
        return node.nodeName === 'SUP' && node.classList.contains('sf-cite');
      },
      replacement: function (content, node) {
        var key = node.getAttribute('data-cite-key') || '';
        if (!key) return content;
        return SF.citations ? SF.citations.marker(key) : content;
      }
    });
    service.addRule('sfAnchor', {
      filter: function (node) {
        return (node.nodeName === 'A' || node.nodeName === 'SPAN') &&
          node.classList.contains('sf-anchor');
      },
      replacement: function (content, node) {
        var id = node.getAttribute('data-anchor-id') || node.id || '';
        if (!id) return content;
        var label = node.classList.contains('sf-static') ? (node.textContent || '') :
          (node.getAttribute('data-anchor-label') || '');
        return SF.links ? SF.links.marker(id, label) : content;
      }
    });

    service.addRule('sfDynamic', {
      filter: function (node) {
        return node.nodeName === 'MARK' && node.classList.contains('annot-note') &&
          node.hasAttribute('data-annot-id');
      },
      replacement: function (content, node) {
        var id = node.getAttribute('data-dynamic-id') ||
          String(node.getAttribute('data-annot-id') || '').replace(/^d:/, '');
        if (!id) return content;
        return '[[d:' + id + '|' + String(content || '').replace(/[|\]]/g, ' ').replace(/\s+/g, ' ').trim() + ']]';
      }
    });
    var markdown = service.turndown(holder).trim();
    /* turndown 默认在有序列表标记后留两个空格（1.  ），会让每次 DOM→Markdown
       往返都改写源码；统一回一个空格，代码围栏内部不动。 */
    var fence = false;
    markdown = markdown.split('\n').map(function (line) {
      if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return line; }
      if (fence) return line;
      return line.replace(/^(\s*)(\d+)\.\s{2,}/, '$1$2. ');
    }).join('\n');
    /* 参考文献条目是「- [编号] 正文」，turndown 会把方括号转义成 \[ \]；
       这里还原成未转义形式，保证条目能被 parseReferences 识别，且多次往返不会累积反斜杠。 */
    markdown = markdown.replace(/^([ \t]*)([-*+])[ \t]+\\\[([^\]\\\n]+)\\\][ \t]+/gm, '$1$2 [$3] ');
    markdown = markdown.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
    var noteItems = opts.notes;
    if (noteItems === undefined && SF.notes) noteItems = SF.notes.fromDom(holder);
    if (noteItems && noteItems.length && SF.notes) return SF.notes.appendBlock(markdown, noteItems);
    return markdown ? markdown + '\n' : '';
  }

  return {
    render: render,
    renderAsync: renderAsync,
    ensureHeadingIds: ensureHeadingIds,
    toMarkdown: toMarkdown,
    unwrapMarks: unwrapMarks,
    unwrapTerms: unwrapTerms,
    parseAnnexes: parseAnnexes,
    parseReferences: parseReferences,
    parseFigures: parseFigures,
    buildFigures: buildFigures,
    formatTables: formatTables,
    slugify: slugify
  };
})();
