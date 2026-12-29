/* Markdown rendering and HTML -> Markdown conversion. */
window.SF = window.SF || {};
window.SF.markdown = (function () {
  'use strict';

  var SF = window.SF;

  /* marked 默认把单个 ~ 也当删除线（GFM 标准只认 ~~），会和下标 H~2~O 冲突。
     这里把 del 收紧为双波浪线，单波浪线留给上下标扩展；重复加载时只生效一次。 */
  if (typeof marked !== 'undefined' && marked.use && !marked.__sfDelTightened) {
    marked.__sfDelTightened = true;
    marked.use({
      tokenizer: {
        del: function (src) {
          var match = /^~~(?=\S)([\s\S]*?\S)~~/.exec(src);
          if (!match) return;
          return { type: 'del', raw: match[0], text: match[1], tokens: this.lexer.inlineTokens(match[1]) };
        }
      }
    });
  }
  function slugify(text) {
    return String(text || '').trim().toLowerCase()
      .replace(/[\s\u3000]+/g, '-')
      .replace(/[^\w\u3400-\u9fff\uf900-\ufaff.\-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  // Reserve actual IDs, including literal "-2" suffixes. Retrying each
  // duplicate from 2 made the link chooser quadratic on signal names.
  function headingAllocator() {
    const used=new Set(),next=new Map();
    return function allocate(base) {
      let id=base;
      if (used.has(id)) {
        let suffix=next.get(base)||2;
        do {id=base+'-'+suffix++;}while(used.has(id));
        next.set(base,suffix);
      }
      used.add(id);
      return id;
    };
  }

  function ensureHeadingIds(root) {
    const allocate=headingAllocator();
    const headings=SF.$$('h1,h2,h3,h4,h5,h6',root);
    headings.forEach(function(h,index){
      const original=h.id;
      let base=original && original.trim();
      if (!base) {
        const text=h.textContent.replace(/\{no-term\}|\{无术语\}/g,'').replace(/\s+/g,' ').trim();
        base=slugify(text)||('section-'+(index+1));
      }
      const id=allocate(base);
      if(original!==id) h.id=id;
    });
    return headings;
  }

  // Read inline Markdown as tokens. No document HTML is inserted and no
  // linked resource is loaded while indexing a heading in source mode.
  function headingSourceText(value) {
    let text=String(value||'').replace(/\{no-term\}|\{无术语\}/g,'');
    if (/[*~\x60<\[&\\]|(?:^|\W)_|_(?:\W|$)/.test(text)) {
      if (text.includes('[[') && SF.links?.preprocessMarkdown) text=SF.links.preprocessMarkdown(text);
      const lex=window.marked?.Lexer?.lexInline;
      if (lex) {
        let decoder;
        function decode(entity) {
          if (!decoder) decoder=document.createElement('textarea');
          // Only a single alphanumeric or numeric entity can reach here.
          decoder.innerHTML=entity;
          return decoder.value;
        }
        function read(tokens) {
          let result='';
          for (const token of tokens) {
            if (token.type==='image' || token.type==='html') continue;
            if (token.tokens) result+=read(token.tokens);
            else if (token.type==='text') result+=token.text.replace(/&(?:[a-z][a-z0-9]*|#(?:x[\da-f]+|\d+));/gi,decode);
            else result+=token.text||'';
          }
          return result;
        }
        try {text=read(lex(text));} catch (_) { /* Retain malformed source. */ }
      }
    }
    return text.replace(/\s+/g,' ').trim();
  }

  function sourceHeadings(source,flags) {
    const lines=Array.isArray(source)?source:String(source||'').split('\n');
    flags=flags || healthFenceFlags(lines);
    const allocate=headingAllocator(),result=[];
    let previous=null,text='';
    for (let line=0;line<lines.length;line++) {
      if (flags[line]) continue;
      const match=/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?\r?$/.exec(lines[line]);
      if (!match) continue;
      const raw=(match[2]||'').replace(/(?:^|\s+)#+\s*$/,'');
      if (raw!==previous) {text=headingSourceText(raw);previous=raw;}
      const id=allocate(slugify(text)||('section-'+(result.length+1)));
      result.push({id,text,level:match[1].length,line});
    }
    return result;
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
  /* 全局图号与 /ref{...} 交叉引用：图片、时序图、电路图、表格共用一套序号。
     图号只在渲染层生成，源码题注不被改写；图表命名空间分别为 fig: 和 tab:。 */
  var captionAnchor = /\{#((?:fig|tab):[A-Za-z0-9_:-]+)\}/;
  function captionKey(text) {
    var match = String(text || '').match(captionAnchor);
    return match ? match[1] : '';
  }

  // 兼容旧版 fig: 的短名和图题查找。显式表号不应退回同名图片，反之亦然。
  function referenceAtom(key, map, current) {
    var lookup = key.replace(/^#/, '');
    var entry = map[lookup];
    if (!entry && /^fig:/.test(lookup)) {
      var bare = lookup.slice(4);
      if (!map['tab:' + bare]) entry = map[bare];
    }
    var tag = entry ? 'A' : 'SPAN';
    var atom = current && current.nodeName === tag ? current : document.createElement(tag);
    atom.className = entry ? 'sf-ref' : 'sf-ref sf-ref-broken';
    atom.setAttribute('contenteditable', 'false');
    atom.setAttribute('data-ref-key', key);
    if (entry) {
      atom.setAttribute('href', '#' + entry.id);
      atom.textContent = entry.text || (entry.prefix + ' ' + entry.number);
      atom.removeAttribute('title');
      atom.removeAttribute('aria-label');
    } else {
      atom.removeAttribute('href');
      atom.textContent = /^tab:/.test(lookup) ? '表 ?' : '图 ?';
      atom.setAttribute('aria-label','未找到图表引用：' + key);
    }
    if (current && current !== atom) current.replaceWith(atom);
    return atom;
  }

  function figureCaptionInfo(figure) {
    var label = figure.getAttribute('data-sf-fig-label') || '';
    var raw = '';
    var cap = figure.querySelector('figcaption');
    var serial = cap && cap.firstElementChild;
    var numbered = serial && serial.classList.contains('sf-fig-number');
    if (cap) {
      raw = String(cap.textContent || '');
      // Second pass (e.g. editing a reference) must not consume the generated number as the title.
      if (numbered && raw.startsWith(serial.textContent)) raw = raw.slice(serial.textContent.length);
      raw = raw.replace(/\s+/g, ' ').trim();
    }
    var m = raw.match(captionAnchor);
    if (m) {
      if (!label) label = m[1];
      raw = raw.replace(m[0], ' ');
    }
    if (!numbered) raw = raw.replace(/^\s*[图表]\s+(?:[\d.]+(?:[-–—][\d.]+)*\s+)?/, '');
    return { label: label, title: raw.replace(/\s+/g, ' ').trim(), hasCaption: !!cap };
  }

  function replaceFigureRefs(root, map) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    var nodes = [];
    var node;
    while ((node = walker.nextNode())) {
      if (!/\/ref\{/.test(node.nodeValue || '')) continue;
      var host = node.parentNode;
      if (host && host.closest && host.closest('a,pre,code,script,style,figcaption')) continue;
      nodes.push(node);
    }
    nodes.forEach(function (textNode) {
      var text = textNode.nodeValue || '';
      var frag = document.createDocumentFragment();
      var last = 0;
      var re = /\/ref\{([^{}]+)\}/g;
      var match;
      while ((match = re.exec(text))) {
        if (match.index > last) frag.appendChild(document.createTextNode(text.slice(last, match.index)));
        var key = match[1].trim();
        frag.appendChild(referenceAtom(key, map));
        last = match.index + match[0].length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      if (textNode.parentNode) textNode.parentNode.replaceChild(frag, textNode);
    });
  }

  function collectFigureRefs(root,skipRegisters) {
    if (!root) return {};
    var kinds = Object.create(null);
    var figureCounters = Object.create(null);
    var tableCounters = Object.create(null);
    var map = Object.create(null);
    var chapterNumber = 0;
    var chapterKey = '0';

    function headingText(heading) {
      var clone = heading.cloneNode(true);
      Array.prototype.forEach.call(clone.querySelectorAll('.sf-heading-no'), function (el) {
        if (el.parentNode) el.parentNode.removeChild(el);
      });
      return String(clone.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function processFigure(figure) {
      var kind = figure.getAttribute('data-fig-kind') || 'image';
      kinds[kind] = (kinds[kind] || 0) + 1;
      if (!figure.id) figure.id = 'fig-' + kind + '-' + kinds[kind];
      var info = figureCaptionInfo(figure);
      if (info.title) figure.setAttribute('data-sf-fig-title', info.title);
      if (info.label) figure.setAttribute('data-sf-fig-label', info.label);
      var prefix = kind === 'table' ? '表' : '图';
      var counters = prefix === '表' ? tableCounters : figureCounters;
      var key = chapterKey || '0';
      counters[key] = (counters[key] || 0) + 1;
      var displayNumber = key + '-' + counters[key];
      var caption = figure.querySelector('figcaption');
      if (caption) {
        caption.innerHTML = '';
        var no = document.createElement('span');
        no.className = 'sf-fig-number';
        no.textContent = prefix + ' ' + displayNumber;
        caption.appendChild(no);
        if (info.title) {
          caption.appendChild(document.createTextNode(' '));
          var title = document.createElement('span');
          title.className = 'sf-fig-title';
          title.textContent = info.title;
          caption.appendChild(title);
        }
      }
      var entry = { id: figure.id, number: displayNumber, prefix: prefix, title: info.title };
      map[figure.id] = entry;
      if (info.label) {
        map[info.label] = entry;
        var bare = info.label.replace(/^(?:fig|tab):/, '');
        // 同名时短名保持原来的 fig: 语义，显式键始终精确定位。
        if (/^fig:/.test(info.label) || !map[bare]) map[bare] = entry;
      }
      /* 方便直接写题注名：不在多个图重名时可用；稳定引用仍推荐 {#fig:xxx}。 */
      if (info.title && !map[info.title]) map[info.title] = entry;
    }

    function walk(node) {
      if (!node) return;
      var children = node.children || [];
      for (var i = 0; i < children.length; i++) {
        var child = children[i];
        if (child.tagName === 'H2') {
          var text = headingText(child);
          var letter = text.match(/^\s*(?:附录|Appendix)\s*([A-Z])\b/i);
          if (letter) {
            chapterKey = letter[1].toUpperCase();
          } else {
            chapterNumber += 1;
            chapterKey = String(chapterNumber);
          }
          continue;
        }
        if (child.tagName === 'FIGURE' &&
            (child.classList.contains('sf-fig') || child.classList.contains('sf-wavedrom') ||
             child.classList.contains('sf-circuit-fig'))) {
          processFigure(child);
          continue;
        }
        if (!child.classList.contains('regmap')) walk(child);
      }
    }
    walk(root);

    if(skipRegisters) return map;
    /* 寄存器组/表/寄存器也作为 /ref 目标，但不参与图号编号。 */
    SF.$$('[data-regmap-register-key], [data-regmap-table-key], [data-regmap-group-key]', root).forEach(function (el) {
      var key = el.getAttribute('data-regmap-register-key') ||
        el.getAttribute('data-regmap-table-key') || el.getAttribute('data-regmap-group-key');
      if (!key || map[key]) return;
      var isReg = el.hasAttribute('data-regmap-register-key');
      var isTable = el.hasAttribute('data-regmap-table-key');
      var label = el.getAttribute('data-regmap-register-name') || '';
      if (!label) {
        label = isTable ? String(el.getAttribute('data-regmap-table-key') || '').replace(/^regtab:/, '').split('/').pop()
          : String(key).replace(/^(reggroup|regtab|reg):/, '');
      }
      var prefix = isReg ? '寄存器' : (isTable ? '寄存器表' : '寄存器组');
      map[key] = {
        id: el.id,
        prefix: prefix,
        number: label,
        text: prefix + ' ' + label,
        title: label,
        kind: isReg ? 'register' : (isTable ? 'regtable' : 'reggroup')
      };
    });
    return map;
  }

  function numberFigures(root) {
    var map = collectFigureRefs(root);
    replaceFigureRefs(root, map);
    return map;
  }

  function figureSourceCaption(figure) {
    var label = figure.getAttribute('data-sf-fig-label') || '';
    var title = figure.getAttribute('data-sf-fig-title');
    if (title == null) {
      var cap = figure.querySelector('figcaption');
      title = cap ? String(cap.textContent || '').replace(/\s+/g, ' ').trim() : '';
    }
    title = String(title || '').trim();
    if (!title && !label) return '';
    return (label ? '{#' + label + '} ' : '') + title;
  }

  function buildFigures(root, shared) {
    var counters = shared || { image: 0, table: 0, index: 0 };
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
      var figNo = counters[kind] += 1;
      figure.id = 'fig-' + kind + '-' + figNo;
      figure.setAttribute('data-fig-index', String(counters.index++));
      figure.setAttribute('data-fig-kind', kind);
      figure.setAttribute('data-fig-no', String(figNo));
      figure.setAttribute('data-fig-id', figure.id);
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
    var source=String(markdown || '');
    // Avoid splitting large manuals with only headings, prose and normal links.
    if (!/!\[|\.cir|\||```|~~~/i.test(source)) return [];
    var lines = source.split('\n');
    var figures = [];
    var counters = { image: 0, table: 0, timing: 0, circuit: 0, mermaid: 0 };
    function nextId(kind) { return 'fig-' + kind + '-' + (++counters[kind]); }
    function captionAfter(start) {
      for (var j = start + 1; j < lines.length; j++) {
        if (!lines[j].trim()) continue;
        var m = lines[j].match(/^\s*[\^＾]\s*(.+?)\s*$/);
        return m ? { line: j, text: m[1] } : null;
      }
      return null;
    }
    for (var i = 0; i < lines.length; i++) {
      // Skip ordinary fences as a unit. An example may contain a shorter
      // fence or a different delimiter without ending the outer block.
      const fence=/^ {0,3}(\x60{3,}|~{3,})(.*)\r?$/.exec(lines[i]);
      if (fence) {
        const marker=fence[1];
        if (marker[0]==='\x60' && fence[2].includes('\x60')) continue;
        let close=i+1;
        for (;close<lines.length;close++) {
          const end=/^ {0,3}(\x60{3,}|~{3,})\s*$/.exec(lines[close]);
          if(end && end[1][0]===marker[0] && end[1].length>=marker.length)break;
        }
        if(close>=lines.length)break;
        const lang=fence[2].trim().split(/\s+/,1)[0].toLowerCase();
        const kind=lang==='mermaid'?'mermaid':/^(wavedrom|wavejson|wavedrom-json)$/.test(lang)?'timing':'';
        if(kind) {
          const cap=captionAfter(close);
          figures.push({
            index:figures.length,id:nextId(kind),kind,line:i,endLine:close,src:'',alt:'',
            source:lines.slice(i+1,close).join('\n'),captionLine:cap?cap.line:-1,caption:cap?cap.text:''
          });
        }
        i=close;
        continue;
      }
      var cir = lines[i].match(/^\s*\[([^\]]*)\]\(\s*<?([^)\s>]+\.cir(?:[?#][^)\s>]*)?)>?(?:\s+["'][^"']*["'])?\s*\)\s*$/);
      if (cir) {
        var ccap = captionAfter(i);
        figures.push({
          index: figures.length,
          id: nextId('circuit'),
          kind: 'circuit',
          line: i,
          endLine: i,
          src: cir[2],
          alt: cir[1],
          captionLine: ccap ? ccap.line : -1,
          caption: ccap ? ccap.text : ''
        });
        continue;
      }
      var img = lines[i].match(/^\s*!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)\s*$/);
      if (img) {
        var cap = captionAfter(i);
        figures.push({
          index: figures.length,
          id: nextId('image'),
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
      // Validate the separator before scanning the body. Bus listings
      // starting with "|" otherwise rescan the remaining file on every row.
      const divider=lines[i+1];
      if (!divider || !divider.includes('|') || !isTableSeparator(divider) ||
          !lines[i].trim() || splitTableRow(lines[i]).length!==splitTableRow(divider).length) continue;
      let j=i+2;
      while (j<lines.length && lines[j].includes('|') && !/^ {0,3}(?:#{1,6}\s|\x60{3,}|~{3,}|>)/.test(lines[j])) j++;
      const tcap=captionAfter(j-1);
      figures.push({
        index:figures.length,id:nextId('table'),kind:'table',line:i,endLine:j-1,src:'',alt:'',
        captionLine:tcap?tcap.line:-1,caption:tcap?tcap.text:''
      });
      i=j-1;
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

  /* ---------- 扩展语法：脚注 / 提示块 / 高亮 / 任务列表 ---------- */
  /* 提示块类型（v1.17 D1）：12 个规范类型 + 2 个 1.16 兼容类型。
     important / caution 不入别名表，渲染与 1.16 完全一致（data-alert 保留原值）。 */
  var ALERT_LABELS = {
    note: '注意', abstract: '摘要', info: '信息', tip: '提示', success: '成功',
    question: '问题', warning: '警告', failure: '失败', danger: '危险',
    bug: '缺陷', example: '示例', quote: '引用',
    important: '重要', caution: '小心'
  };
  /* 别名只解析成规范类型：data-alert 写规范名，data-sf-alert-src 记住原写法，
     保存时按原写法回写，保证 `> [!HINT]` 这类文本往返后不被改写。 */
  var ALERT_ALIASES = {
    hint: 'tip', warn: 'warning', error: 'danger',
    summary: 'abstract', tldr: 'abstract',
    todo: 'info', check: 'success', done: 'success',
    help: 'question', faq: 'question',
    fail: 'failure', missing: 'failure', cite: 'quote'
  };
  function resolveAlertType(raw) {
    var key = String(raw == null ? '' : raw).toLowerCase();
    if (Object.prototype.hasOwnProperty.call(ALERT_LABELS, key)) return key;
    return ALERT_ALIASES[key] || '';
  }
  var FN_DEF_RE = /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/;
  var FN_REF_RE = /^\[\^([^\]\s]+)\]/;

  function escapeAttr(text) {
    return String(text == null ? '' : text).replace(/[&<>"']/g, function (ch) {
      if (ch === '&') return '&amp;';
      if (ch === '<') return '&lt;';
      if (ch === '>') return '&gt;';
      if (ch === '"') return '&quot;';
      return '&#39;';
    });
  }

  /* 抽出脚注定义行，正文里只保留引用占位。 */
  function preprocessFootnotes(source) {
    var lines = String(source || '').split('\n');
    var state = { defs: Object.create(null), defOrder: [], numbers: Object.create(null), order: [] };
    var kept = [];
    var fence = '';
    var i;
    for (i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var fm = line.match(/^\s*(`{3,}|~{3,})/);
      if (fm) {
        var ch = fm[1].charAt(0);
        if (!fence) fence = ch;
        else if (fence === ch) fence = '';
        kept.push(line);
        continue;
      }
      if (fence) { kept.push(line); continue; }
      var dm = line.match(FN_DEF_RE);
      if (dm) {
        var id = dm[1];
        var body = dm[2] || '';
        var j = i + 1;
        while (j < lines.length && lines[j].trim() && /^(?: {2,}|\t)/.test(lines[j])) {
          body += (body ? ' ' : '') + lines[j].replace(/^(?: {2,}|\t)+/, '');
          j += 1;
        }
        if (!(id in state.defs)) {
          state.defs[id] = body;
          state.defOrder.push(id);
          /* 定义位置保留占位符，渲染后在这里显示脚注内容。 */
          kept.push('<!--sf-fn-def:' + encodeURIComponent(id) + '-->');
        } else {
          kept.push('');
        }
        i = j - 1;
        continue;
      }
      kept.push(line);
    }
    fence = '';
    for (var k = 0; k < kept.length; k += 1) {
      var ln = kept[k];
      var f2 = ln.match(/^\s*(`{3,}|~{3,})/);
      if (f2) {
        var c2 = f2[1].charAt(0);
        if (!fence) fence = c2;
        else if (fence === c2) fence = '';
        continue;
      }
      if (fence) continue;
      kept[k] = replaceFootnoteRefs(ln, state);
    }
    state.text = kept.join('\n');
    return state;
  }

  /* 行内替换 [^id]；跳过行内代码、原始 HTML 标签与反斜杠转义。 */
  function replaceFootnoteRefs(line, state) {
    var out = '';
    var i = 0;
    while (i < line.length) {
      var ch = line.charAt(i);
      if (ch === '\\') { out += line.substr(i, 2); i += 2; continue; }
      if (ch === '`') {
        var run = 1;
        while (line.charAt(i + run) === '`') run += 1;
        var close = line.indexOf(new Array(run + 1).join('`'), i + run);
        if (close < 0) { out += line.slice(i); break; }
        out += line.slice(i, close + run);
        i = close + run;
        continue;
      }
      if (ch === '<') {
        var tagEnd = line.indexOf('>', i);
        if (tagEnd > i) { out += line.slice(i, tagEnd + 1); i = tagEnd + 1; continue; }
      }
      if (ch === '[' && line.charAt(i + 1) === '^') {
        var m = FN_REF_RE.exec(line.slice(i));
        if (m && (m[1] in state.defs)) {
          var id = m[1];
          var firstRef = !(id in state.numbers);
          if (firstRef) {
            state.numbers[id] = state.order.length + 1;
            state.order.push(id);
          }
          var safe = escapeAttr(id);
          out += '<sup class="md-fn-ref" data-fn-id="' + safe + '"' +
            (firstRef ? ' id="fnref-' + safe + '"' : '') + '>' +
            '<a href="#fn-' + safe + '" role="doc-noteref">' + state.numbers[id] + '</a></sup>';
          i += m[0].length;
          continue;
        }
      }
      out += ch;
      i += 1;
    }
    return out;
  }

  /* 脚注定义写在文档哪里，就渲染在哪里；不再把定义搬到文末。 */
  function footnoteBodyHtml(body) {
    if (typeof marked !== 'undefined' && marked.parseInline) {
      try { return marked.parseInline(body); } catch (e) { return escapeAttr(body); }
    }
    return escapeAttr(body);
  }

  function makeLocalFootnote(id, body, number) {
    var item = document.createElement('div');
    item.className = 'md-footnote-def';
    item.id = 'fn-' + id;
    item.setAttribute('data-fn-id', id);
    item.setAttribute('data-sf-fn-body', body || '');
    item.setAttribute('contenteditable', 'false');
    item.setAttribute('role', 'doc-footnote');
    var no = document.createElement('span');
    no.className = 'md-fn-no';
    no.textContent = number ? String(number) : '注';
    if (!number) no.title = '未被正文引用：' + id;
    var content = document.createElement('div');
    content.className = 'md-fn-body';
    putMarkdownHtml(content, footnoteBodyHtml(body || ''));
    if (String(content.textContent || '').trim().length > 180) item.classList.add('is-long');
    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'md-fn-toggle';
    toggle.textContent = '展开';
    toggle.setAttribute('data-fn-id', id);
    toggle.setAttribute('aria-expanded', 'false');
    var edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'md-fn-edit';
    edit.textContent = '编辑';
    edit.title = '在源码中编辑这条脚注';
    edit.setAttribute('data-fn-id', id);
    item.appendChild(no);
    item.appendChild(content);
    item.appendChild(toggle);
    item.appendChild(edit);
    if (number) {
      var back = document.createElement('a');
      back.className = 'md-fn-back';
      back.setAttribute('href', '#fnref-' + id);
      back.setAttribute('role', 'doc-backlink');
      back.setAttribute('aria-label', '返回正文');
      back.textContent = '↩';
      item.appendChild(back);
    }
    return item;
  }

  function appendFootnotes(root, state) {
    if (!state || !state.defOrder.length) return;
    var comments = [];
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT, null, false);
    var node;
    while ((node = walker.nextNode())) {
      if (/^\s*sf-fn-def:[^\s]+\s*$/.test(node.nodeValue || '')) comments.push(node);
    }
    comments.forEach(function (comment) {
      var match = /^\s*sf-fn-def:([^\s]+)\s*$/.exec(comment.nodeValue || '');
      if (!match) return;
      var id = match[1];
      try { id = decodeURIComponent(id); } catch (e) {}
      if (!(id in state.defs)) return;
      var item = makeLocalFootnote(id, state.defs[id], state.numbers[id]);
      var parent = comment.parentNode;
      if (!parent) return;
      if (parent.nodeName === 'P' && !String(parent.textContent || '').trim()) {
        parent.parentNode.replaceChild(item, parent);
      } else if (parent.nodeName === 'P') {
        parent.parentNode.insertBefore(item, parent.nextSibling);
        parent.removeChild(comment);
      } else {
        parent.replaceChild(item, comment);
      }
    });
    /* 如果占位符被清洗掉，保留原始定义，避免保存时丢脚注。 */
    var placed = root.querySelectorAll('.md-footnote-def').length;
    if (placed < state.defOrder.length) {
      var cache = document.createElement('div');
      cache.className = 'md-footnotes-src';
      cache.setAttribute('hidden', 'hidden');
      cache.setAttribute('data-sf-fn-src', JSON.stringify(state.defOrder.map(function (id) {
        return { id: id, body: state.defs[id] };
      })));
      root.appendChild(cache);
    }
  }

  /* DOM -> Markdown 前收集展示层数据；语法还原交给 turndown 自定义规则，
     避免先把语法替换成文本、再被 turndown 转义成 \[^a\] 之类的形式。 */
  function collectExtensions(holder) {
    var result = { order: [], raw: Object.create(null), edited: Object.create(null) };
    var section = holder.querySelector('section.md-footnotes, .md-footnotes-src');
    if (section) {
      try {
        JSON.parse(section.getAttribute('data-sf-fn-src') || '[]').forEach(function (item) {
          if (!item || !item.id) return;
          result.order.push(item.id);
          result.raw[item.id] = item.body || '';
        });
      } catch (e) { /* ignore malformed cache */ }
    }
    /* 提示块的类型标题是渲染层装饰，不属于 Markdown 正文。 */
    Array.prototype.forEach.call(holder.querySelectorAll('blockquote.md-alert .md-alert-title'), function (title) {
      if (title.parentNode) title.parentNode.removeChild(title);
    });
    if (section) {
      Array.prototype.forEach.call(section.querySelectorAll('li'), function (li) {
        var id = String(li.id || '').replace(/^fn-/, '');
        if (!id) return;
        var back = li.querySelector('.md-fn-back');
        if (back && back.parentNode) back.parentNode.removeChild(back);
        if (result.order.indexOf(id) < 0) result.order.push(id);
        result.edited[id] = li.innerHTML;
      });
    }
    return result;
  }

  function removePrefix(el, count) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
    var node;
    var left = count;
    while (left > 0 && (node = walker.nextNode())) {
      var value = node.nodeValue || '';
      var take = Math.min(left, value.length);
      node.nodeValue = value.slice(take);
      left -= take;
    }
    return left === 0;
  }

  /* 折叠是视图态：只切 class 与 aria-expanded，不动 data-sf-alert-fold（语法态）。
     因此点击折叠不会改变保存结果，也不入应用撤销栈（undo-policy.js 零改动）。 */
  function setAlertCollapsed(title, collapsed) {
    var quote = title.parentNode;
    if (!quote || !quote.classList || !quote.classList.contains('md-alert')) return;
    if (collapsed) quote.classList.add('collapsed');
    else quote.classList.remove('collapsed');
    title.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  }
  function toggleAlertTitle(title) {
    var quote = title.parentNode;
    if (!quote || !quote.classList || !quote.classList.contains('md-alert')) return;
    setAlertCollapsed(title, !quote.classList.contains('collapsed'));
  }
  /* 折叠交互走文档级事件委托：render() 返回的是 HTML 字符串，调用方用 innerHTML
     重新解析后逐节点监听器会全部丢失，委托只注册一次即可长期有效。 */
  function alertTitleFrom(event) {
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return null;
    /* 标题里的链接照常可点：不能让折叠按钮吞掉作者写的跳转。 */
    if (target.closest('a[href]')) return null;
    var title = target.closest('.md-alert-title');
    if (!title || title.getAttribute('role') !== 'button') return null;
    return title;
  }
  function onAlertDelegatedClick(event) {
    var title = alertTitleFrom(event);
    if (!title) return;
    event.preventDefault();
    toggleAlertTitle(title);
  }
  function onAlertDelegatedKey(event) {
    if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
    var key = event.key;
    if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar') return;
    var title = alertTitleFrom(event);
    if (!title) return;
    event.preventDefault();
    toggleAlertTitle(title);
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('click', onAlertDelegatedClick);
    document.addEventListener('keydown', onAlertDelegatedKey);
  }

  /* > [!NOTE] / > [!TIP]- 自定义标题 等 GitHub 风格提示块。
     ① 类型：12 规范 + 2 兼容 + 别名；② 标题：标记之后、同一段落第一个换行之前，
     支持行内 Markdown，原始内联 HTML 存 data-sf-alert-title 供保存回写；
     ③ 折叠：标记后紧跟 `-`（默认收起）或 `+`（默认展开），中间不允许空格。 */
  var ALERT_MARK_RE = /^\[!([A-Za-z][A-Za-z0-9_-]*)\]([+-]?)[ \t]*/;

  function applyAlerts(root) {
    Array.prototype.forEach.call(root.querySelectorAll('blockquote'), function (quote) {
      var first = quote.firstElementChild;
      while (first && first.nodeName !== 'P') first = first.nextElementSibling;
      if (!first) return;
      var raw = first.textContent || '';
      var trimmed = raw.replace(/^\s+/, '');
      var m = trimmed.match(ALERT_MARK_RE);
      if (!m) return;
      /* 未知类型保持普通引用：不改 class、不加属性，渲染与改动前一致。 */
      var type = resolveAlertType(m[1]);
      if (!type) return;
      if (!removePrefix(first, (raw.length - trimmed.length) + m[0].length)) return;
      var fold = m[2];
      /* 标记之后同一段落里第一行是标题，其余仍属提示块正文。 */
      var html = first.innerHTML || '';
      var cut = html.indexOf('\n');
      var titleHtml = (cut < 0 ? html : html.slice(0, cut)).replace(/^\s+/, '').replace(/\s+$/, '');
      first.innerHTML = cut < 0 ? '' : html.slice(cut + 1).replace(/^[ \t]+/, '');
      quote.classList.add('md-alert', 'md-alert-' + type);
      quote.setAttribute('data-alert', type);
      if (fold) quote.setAttribute('data-sf-alert-fold', fold);
      if (String(m[1]).toUpperCase() !== type.toUpperCase()) {
        quote.setAttribute('data-sf-alert-src', String(m[1]).toUpperCase());
      }
      var label = document.createElement('p');
      label.className = 'md-alert-title';
      /* 标题行是渲染层装饰，不能获得正文焦点（避免在 contenteditable 里被编辑）。 */
      label.setAttribute('contenteditable', 'false');
      if (titleHtml) {
        quote.setAttribute('data-sf-alert-title', titleHtml);
        label.innerHTML = titleHtml;
      } else {
        label.textContent = ALERT_LABELS[type] || type.toUpperCase();
      }
      if (fold) {
        label.classList.add('md-alert-toggle');
        label.setAttribute('role', 'button');
        label.setAttribute('tabindex', '0');
        label.setAttribute('aria-expanded', fold === '-' ? 'false' : 'true');
        if (fold === '-') quote.classList.add('collapsed');
      }
      quote.insertBefore(label, first);
      if (!(first.textContent || '').trim() && !first.children.length) quote.removeChild(first);
    });
  }

  /* 打印/导出前把折叠块展开：折叠是纯视图态，交付件必须内容完整。 */
  function expandAlerts(root) {
    var scope = root || document;
    Array.prototype.forEach.call(scope.querySelectorAll('.md-alert'), function (quote) {
      quote.classList.remove('collapsed');
      var title = quote.querySelector('.md-alert-title');
      if (title && title.getAttribute('role') === 'button') title.setAttribute('aria-expanded', 'true');
    });
  }

  /* ==高亮==（不处理行内代码与已有 mark）。 */
  function markTextNode(node) {
    var text = node.nodeValue || '';
    var last = 0;
    var cursor = 0;
    var frag = null;
    while (cursor < text.length) {
      var start = text.indexOf('==', cursor);
      if (start < 0) break;
      var end = text.indexOf('==', start + 2);
      if (end < 0) break;
      var inner = text.slice(start + 2, end);
      /* 无效对（含空格、换行或 =）只跳过起点，避免吞掉后面的有效高亮。 */
      if (!/^[^=\s](?:[^=\n]*[^=\s])?$/.test(inner)) { cursor = start + 2; continue; }
      if (!frag) frag = document.createDocumentFragment();
      if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));
      var mark = document.createElement('mark');
      mark.className = 'md-hl';
      mark.textContent = inner;
      frag.appendChild(mark);
      last = end + 2;
      cursor = last;
    }
    if (!frag) return;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    if (node.parentNode) node.parentNode.replaceChild(frag, node);
  }

  function applyHighlights(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var parent = node.parentNode;
        var value = node.nodeValue || '';
        if (!parent || value.indexOf('==') < 0) return NodeFilter.FILTER_REJECT;
        if (parent.closest && parent.closest('pre,code,kbd,samp,mark,script,style,.md-alert-title')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }, false);
    var nodes = [];
    var node;
    while ((node = walker.nextNode())) nodes.push(node);
    nodes.forEach(markTextNode);
  }

  /* ||剧透||：默认遮挡，点击/Enter/空格揭示；不处理代码与已有剧透。 */
  function spoilerTextNode(node) {
    var text = node.nodeValue || '';
    var last = 0;
    var cursor = 0;
    var frag = null;
    while (cursor < text.length) {
      var start = text.indexOf('||', cursor);
      if (start < 0) break;
      var end = text.indexOf('||', start + 2);
      if (end < 0) break;
      var inner = text.slice(start + 2, end);
      if (!inner.trim() || /[|\n]/.test(inner)) { cursor = start + 2; continue; }
      var escaped = 0;
      for (var e = start - 1; e >= 0 && text.charAt(e) === '\\'; e--) escaped += 1;
      if (escaped % 2 === 1) { cursor = start + 2; continue; }
      if (!frag) frag = document.createDocumentFragment();
      if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));
      var spoiler = document.createElement('span');
      spoiler.className = 'md-spoiler';
      spoiler.setAttribute('role', 'button');
      spoiler.setAttribute('tabindex', '0');
      spoiler.setAttribute('aria-expanded', 'false');
      spoiler.setAttribute('title', '点击显示剧透');
      spoiler.textContent = inner;
      frag.appendChild(spoiler);
      last = end + 2;
      cursor = last;
    }
    if (!frag) return;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    if (node.parentNode) node.parentNode.replaceChild(frag, node);
  }

  function applySpoilers(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var parent = node.parentNode;
        var value = node.nodeValue || '';
        if (!parent || value.indexOf('||') < 0) return NodeFilter.FILTER_REJECT;
        if (parent.closest && parent.closest('pre,code,kbd,samp,mark,script,style,.md-alert-title,.md-spoiler,math,.katex,.math-inline')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }, false);
    var nodes = [];
    var node;
    while ((node = walker.nextNode())) nodes.push(node);
    nodes.forEach(spoilerTextNode);
  }

  /* marked 只输出裸 checkbox，这里补上 GitHub 风格的类名。 */
  function applyTaskLists(root) {
    Array.prototype.forEach.call(root.querySelectorAll('li > input[type="checkbox"]'), function (box) {
      var li = box.parentNode;
      if (!li || li.nodeName !== 'LI') return;
      li.classList.add('task-list-item');
      var list = li.parentNode;
      if (list && (list.nodeName === 'UL' || list.nodeName === 'OL')) list.classList.add('contains-task-list');
    });
  }

  /* Pandoc 风格上下标：H~2~O、x^2^（不跨空白），跳过代码与已有上下标。 */
  function scriptTextNode(node) {
    var text = node.nodeValue || '';
    var frag = null;
    var last = 0;
    var i = 0;
    while (i < text.length) {
      var ch = text.charAt(i);
      if (ch !== '~' && ch !== '^') { i += 1; continue; }
      if (i > 0 && text.charAt(i - 1) === '\\') { i += 1; continue; }
      if (ch === '~' && text.charAt(i + 1) === '~') { i += 2; continue; }
      if (ch === '^' && text.charAt(i + 1) === '^') { i += 2; continue; }
      var end = text.indexOf(ch, i + 1);
      var inner = end > i + 1 ? text.slice(i + 1, end) : '';
      var valid = !!inner && !/\s/.test(inner) && inner.indexOf('~') < 0 && inner.indexOf('^') < 0
        && text.charAt(end - 1) !== '\\';
      if (!valid) { i += 1; continue; }
      if (!frag) frag = document.createDocumentFragment();
      if (i > last) frag.appendChild(document.createTextNode(text.slice(last, i)));
      var el = document.createElement(ch === '~' ? 'sub' : 'sup');
      el.textContent = inner;
      frag.appendChild(el);
      last = end + 1;
      i = last;
    }
    if (!frag) return;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    if (node.parentNode) node.parentNode.replaceChild(frag, node);
  }

  function applyScripts(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var parent = node.parentNode;
        var value = node.nodeValue || '';
        if (!parent || (value.indexOf('~') < 0 && value.indexOf('^') < 0)) return NodeFilter.FILTER_REJECT;
        if (parent.closest && parent.closest('pre,code,kbd,samp,mark,sub,sup,script,style,.md-alert-title,math,.katex,.math-inline')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }, false);
    var nodes = [];
    var node;
    while ((node = walker.nextNode())) nodes.push(node);
    nodes.forEach(scriptTextNode);
  }
  /* 把 [名称](foo.cir) 变成与图片同构的 figure：直接展示电路预览，
     缩略图默认取同名 .png，缺失时回退 .svg；紧随其后的 ^ 段落作为题注。 */
  function applyCircuitFigures(root) {
    var circuitNo = 0;
    Array.prototype.forEach.call(root.querySelectorAll('a[href]'), function (a) {
      var href = a.getAttribute('href') || '';
      if (!/\.cir(?:[?#].*)?$/i.test(href)) return;
      var p = a.closest('p');
      if (!p || p.querySelectorAll('a[href]').length !== 1) return;
      var label = (a.textContent || '').trim() || href.split(/[\\/]/).pop();
      var svg = href.replace(/\.cir(?:[?#].*)?$/i, '.svg');
      var png = href.replace(/\.cir(?:[?#].*)?$/i, '.png');
      var next = p.nextElementSibling;
      var cap = captionOf(next);
      var figure = document.createElement('figure');
      figure.className = 'sf-fig sf-circuit-fig';
      figure.setAttribute('data-fig-kind', 'circuit');
      figure.setAttribute('data-fig-no', String(++circuitNo));
      figure.setAttribute('data-fig-src', href);
      figure.setAttribute('data-cir-src', href);
      figure.setAttribute('data-label', label);
      figure.title = '点击打开电路仿真';
      var img = document.createElement('img');
      img.alt = label;
      img.loading = 'lazy';
      img.setAttribute('src', png);
      img.setAttribute('data-rel-src', png);
      img.setAttribute('data-fallback', svg);
      figure.appendChild(img);
      if (cap) {
        var caption = document.createElement('figcaption');
        var clone = next.cloneNode(true);
        stripCaret(clone);
        caption.innerHTML = clone.innerHTML;
        figure.appendChild(caption);
        next.parentNode.removeChild(next);
      }
      p.parentNode.replaceChild(figure, p);
    });
  }

  /* 图片加载/解码策略（大文档卡片首帧的主要开销之一）：
     - decoding="async"：图片解码不阻塞主线程的首次绘制；
     - loading="lazy"：离屏图片不下载、不解码（SpaceFibre 那份 99 图文档最受益）；
     - draggable="false"：contenteditable 里图片默认可拖，拖动会触发整段 DOM 的
       选择/拖放计算，正文里不需要这个交互。
     只补缺省属性：作者显式写了 loading="eager" / decoding="sync" 就尊重原值。
     不写 width/height —— 图片真实尺寸未知，写死会变形（height:auto 已由样式负责）。 */
  function applyImageHints(root) {
    var imgs = root.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (!img.hasAttribute('decoding')) img.setAttribute('decoding', 'async');
      if (!img.hasAttribute('loading')) img.setAttribute('loading', 'lazy');
      img.setAttribute('draggable', 'false');
    }
    return imgs.length;
  }

  /* Pandoc 风格定义列表：段落里「术语」后跟以「: 」开头的行。
     在 DOM 层转换，marked 与 Rust 两条路径共用；术语/定义里的行内格式原样保留。 */
  function applyDefinitionLists(root) {
    var paragraphs = SF.$$('p', root);
    paragraphs.forEach(function (p) {
      if (p.closest && p.closest('.md-alert-title')) return;
      var html = p.innerHTML;
      if (html.indexOf('\n') < 0) return;
      var parts = html.split('\n');
      var first = -1;
      for (var i = 1; i < parts.length; i += 1) {
        var plain = parts[i].replace(/<[^>]+>/g, '');
        if (/^:[ \t]+\S/.test(plain)) { first = i; break; }
        if (plain.trim()) return;
      }
      if (first < 1) return;
      var terms = parts.slice(0, first).map(function (line) { return line.trim(); }).filter(Boolean);
      if (!terms.length) return;
      var defs = [];
      for (var j = first; j < parts.length; j += 1) {
        var raw = parts[j].replace(/<[^>]+>/g, '');
        if (!/^:[ \t]+\S/.test(raw)) return;
        var defHtml = parts[j].replace(/^\s*:[ \t]+/, '').trim();
        if (!defHtml) return;
        defs.push(defHtml);
      }
      if (!defs.length) return;
      var dl = document.createElement('dl');
      dl.className = 'sf-dl';
      terms.forEach(function (term) {
        var dt = document.createElement('dt');
        dt.innerHTML = term;
        dl.appendChild(dt);
      });
      defs.forEach(function (def) {
        var dd = document.createElement('dd');
        dd.innerHTML = def;
        dl.appendChild(dd);
      });
      p.parentNode.replaceChild(dl, p);
    });
  }

  /* 对 marked 与 Rust 两条渲染路径统一做后处理。 */
  // Prose tabs are groups of ordinary spaces. Keep only the runs
  // non-collapsing so normal Markdown soft line breaks stay soft.
  function showProseSpaces(root){
    for(const block of root.querySelectorAll('p,h1,h2,h3,h4,h5,h6')){
      if(!block.textContent.includes('    '))continue;
      const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
      const parts=[];
      for(let t=walker.nextNode();t;t=walker.nextNode()){
        if(t.data.includes('    ')&&!t.parentElement.closest('pre,code,kbd,samp,math,.sf-math,[contenteditable=false]'))parts.push(t);
      }
      for(const t of parts){
        const fragment=document.createDocumentFragment();
        for(const part of t.data.split(/( {4,})/)){
          if(!part)continue;
          if(!part.startsWith('    ')){fragment.append(part);continue}
          const run=document.createElement('span');
          run.style.whiteSpace='pre-wrap';run.textContent=part;fragment.append(run);
        }
        t.replaceWith(fragment);
      }
    }
  }
  // Turndown collapses spaces before it visits formatting rules. Shield
  // runs on the detached copy, then write ASCII spaces. Protect paragraph
  // boundaries with a standard space entity: a line beginning with four
  // literal spaces would otherwise be reinterpreted as indented code.
  function protectProseSpaces(root){
    const runs=root.querySelectorAll('span[style*="white-space"]');
    if(!runs.length)return text=>text;
    const prefix='\uE005'+Math.random().toString(36).slice(2)+'Z';
    const values=[];
    for(const run of runs){
      if(run.style.whiteSpace!=='pre-wrap'||run.closest('pre,code,kbd,samp,math,.sf-math,[contenteditable=false]'))continue;
      const walker=document.createTreeWalker(run,NodeFilter.SHOW_TEXT);
      for(let n=walker.nextNode();n;n=walker.nextNode()){
        if(n.data.includes('  '))n.data=n.data.replace(/ {2,}/g,s=>prefix+(values.push(s)-1)+'\uE006');
      }
    }
    const token=new RegExp(prefix+'(\\d+)\uE006','g');
    return text=>text.replace(token,(key,index,pos)=>{
      const spaces=values[index];
      if(!spaces)return key;
      const start=!pos||text[pos-1]==='\n',end=pos+key.length===text.length||text[pos+key.length]==='\n';
      return (start?'&#32;':'')+spaces.slice(+start,spaces.length-Number(end))+(end?'&#32;':'');
    });
  }
  function postProcess(root,html) {
    applyAlerts(root);
    applyHighlights(root);
    applySpoilers(root);
    applyTaskLists(root);
    applyDefinitionLists(root);
    applyScripts(root);
    applyCircuitFigures(root);
    applyImageHints(root);
    if(html.includes('    ')||html.includes('&#32;'))showProseSpaces(root);
    if (SF.highlightCodeBlocks) SF.highlightCodeBlocks(root);
  }

  // HTML from either Markdown parser is untrusted. Clean it while detached, before
  // applying our own math, syntax, diagram and document-specific decorations.
  var cleaner = window.DOMPurify && window.DOMPurify.isSupported ? window.DOMPurify : null;
  if (cleaner) cleaner.addHook('uponSanitizeAttribute', function (node, data) {
    if (data.attrName === 'style') {
      // Support document formatting without external CSS resources or UI overlays.
      var safe = [];
      data.attrValue.split(';').forEach(function (pair) {
        var parts = pair.match(/^\s*([a-z-]+)\s*:\s*([^\\@{}]*)$/i);
        if (!parts || !/^(?:color|background-color|font(?:-weight|-style|-size|-family)?|text-(?:decoration|align|indent)|line-height|vertical-align|white-space|(?:min-|max-)?(?:width|height)|border(?:-[a-z-]+)?|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?)$/i.test(parts[1])) return;
        if (!/(?:url|image-set|expression|var)\s*\(|\/\*/i.test(parts[2])) safe.push(pair);
      });
      data.attrValue = safe.join(';');
      if (!safe.length) data.keepAttr = false;
    }
    if (data.attrName === 'contenteditable' && data.attrValue !== 'false') data.keepAttr = false;
  });
  function putMarkdownHtml(holder, html) {
    if (cleaner) {
      var fragment = cleaner.sanitize(html, {
        RETURN_DOM_FRAGMENT:true, ADD_ATTR:['contenteditable'],
        FORBID_TAGS:['style','form','iframe','object','embed','base','link','meta','template'],
        FORBID_ATTR:['srcset','formaction','autofocus','ping']
      });
      holder.replaceChildren(fragment);
      return;
    }
    if (SF.features || window.__TAURI__) {
      // A damaged bundle may still expose editable source, never execute raw markup.
      holder.textContent = html;
      return;
    }
    // Standalone Markdown utility hosts without the desktop bridge.
    var template = document.createElement('template');
    template.innerHTML = html;
    Array.from(template.content.querySelectorAll('*')).forEach(function (el) {
      if (/^(script|style|form|iframe|object|embed|base|link|meta|template)$/i.test(el.tagName)) { el.remove(); return; }
      Array.from(el.attributes).forEach(function (attr) {
        if (/^on|^(?:srcdoc|formaction|autofocus|ping)$/i.test(attr.name) ||
            /^(?:javascript|vbscript):/i.test(attr.value.replace(/\s/g,''))) el.removeAttribute(attr.name);
      });
    });
    holder.replaceChildren(template.content);
  }
  function prepare(source) {
    var text = String(source || '').replace(/^\[TOC\]\s*$/gim, '');
    if (SF.notes) text = SF.notes.preprocessMarkdown(text);
    if (SF.links) text = SF.links.preprocessMarkdown(text);
    if (SF.citations) text = SF.citations.preprocessMarkdown(text);
    if (SF.math) text = SF.math.protect(text);
    return preprocessFootnotes(text);
  }
  function renderMarked(footnotes,windowed,preparedHtml) {
    if (typeof marked === 'undefined') throw new Error('Markdown 解析库未加载');
    var html = preparedHtml ?? marked.parse(footnotes.text, { gfm: true, breaks: false });
    var holder = document.createElement('div');
    putMarkdownHtml(holder, html);
    appendFootnotes(holder, footnotes);
    if (SF.math) SF.math.renderIn(holder);
    ensureHeadingIds(holder);
    buildFigures(holder);
    postProcess(holder,html);
    if (SF.regmap) SF.regmap.renderIn(holder,windowed);
    if (SF.wavedrom) SF.wavedrom.renderIn(holder);
    if (SF.mermaid) SF.mermaid.renderIn(holder);
    numberFigures(holder);
    return holder;
  }
  function render(source) {
    return renderMarked(prepare(source)).innerHTML;
  }
  function takeChildren(holder) {
    var range=document.createRange();
    range.selectNodeContents(holder);
    return range.extractContents();
  }
  function yieldRender() {
    if (window.scheduler && window.scheduler.yield) return window.scheduler.yield();
    return new Promise(function (resolve) { setTimeout(resolve,0); });
  }
  async function decorateParsed(html, source, footnotes, stale,windowed,plan,segments) {
    var parts=segments || (SF.previewIndex && SF.previewIndex.batches(source,html));
    var output=document.createElement('div');
    var counters={image:0,table:0,index:0};
    var slices=parts || [html];
    for (var i=0;i<slices.length;i++) {
      if (stale && stale()) return null;
      var holder=parts ? document.createElement('div') : output;
      putMarkdownHtml(holder,slices[i]);
      if (!parts) appendFootnotes(holder,footnotes);
      if (SF.math) SF.math.renderIn(holder);
      buildFigures(holder,counters);
      postProcess(holder,slices[i]);
      if (windowed && SF.regmap?.renderWindowed) {
        if(!await SF.regmap.renderWindowed(holder,plan,stale,yieldRender)) return null;
      } else if (SF.regmap) SF.regmap.renderIn(holder,windowed);
      if (SF.wavedrom) SF.wavedrom.renderIn(holder);
      if (SF.mermaid) SF.mermaid.renderIn(holder);
      if (parts) {
        output.appendChild(takeChildren(holder));
        await yieldRender();
      }
    }
    output.__dwHeadings=ensureHeadingIds(output);
    if(windowed && source.indexOf('/ref{')<0) collectFigureRefs(output,true);
    else numberFigures(output);
    output.nativeMarkdown=!segments;
    return output;
  }
  async function renderRoot(source, options) {
    var deps = SF.features && SF.features.diagrams(source);
    if (deps) await deps;
    var plan = !options?.unshielded && options?.windowed && SF.regmap?.prepareFences?.(source);
    var footnotes = prepare(plan?plan.text:source);
    var text = footnotes.text;
    var api = SF.api, holder;
    var native = options && options.native != null ? options.native : source.length >= 40000;
    if (api && api.available && native) {
      try {
        var html = await api.renderMarkdown(text);
        holder = await decorateParsed(html, source, footnotes, options && options.stale, options && options.windowed,plan);
        if (!holder) return null;
      } catch (e) { holder = null; }
    }
    if (!holder) {
      if(options?.stale?.()) return null;
      if(plan) {
        // Ambiguous marker placement gets a fresh parse from the real text.
        return renderRoot(source,{...options,unshielded:true});
      }
      // The browser fallback gets the same bounded decoration and
      // sanitization work as the desktop renderer. Parse exactly once:
      // source boundaries must agree with independently parsed headings.
      let html,segments;
      if(source.length>=96000&&SF.previewIndex&&typeof marked!=='undefined'){
        html=marked.parse(footnotes.text,{gfm:true,breaks:false});
        segments=SF.previewIndex.batches(source,html);
      }
      if(segments){
        holder=await decorateParsed(html,source,footnotes,options?.stale,options?.windowed,null,segments);
        if(!holder)return null;
      }else holder=renderMarked(footnotes,options?.windowed,html);
    }
    if (SF.mermaid && SF.mermaid.hydrate) await SF.mermaid.hydrate(holder);
    return holder;
  }
  async function renderAsync(source) {
    return (await renderRoot(source)).innerHTML;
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
      putMarkdownHtml(holder, source);
    } else if (source && source.cloneNode) {
      holder = document.createElement('div');
      holder.appendChild(source.cloneNode(true));
    } else {
      return '';
    }
    // Unused navigation targets must not create blank lines on save.
    for(const p of holder.querySelectorAll('p[data-dw-landing]')){
      if(!p.textContent&&!p.querySelector(':not(br)'))p.remove();
      else p.removeAttribute('data-dw-landing');
    }
    // WebView editing, especially IME and paste, may represent literal
    // line breaks as BR. Convert only the detached serialization copy.
    for(const pre of holder.querySelectorAll('pre')){
      const code=pre.querySelector(':scope > code');
      if(!code&&!pre.hasAttribute('data-dw-fence'))continue;
      for(const br of pre.querySelectorAll('br'))br.replaceWith('\n');
      // An empty inline CODE is not always a caret host in WebView2.
      // Input may have become its sibling. Keep every character, the
      // original block language and the user's native undo history.
      const body=code||holder.ownerDocument.createElement('code');
      const lang=pre.getAttribute('data-dw-fence');
      if(lang&&/^[\w+#.-]+$/.test(lang))body.className='language-'+lang;
      if(pre.childNodes.length!==1||pre.firstChild!==body){
        body.textContent=pre.textContent;
        pre.replaceChildren(body);
      }
      // A void child makes Turndown keep an otherwise blank fenced block.
      // Its textContent remains unchanged and only the clone is touched.
      if(!body.textContent.trim())body.append(holder.ownerDocument.createElement('br'));
    }
    // Resolve live math before Markdown escaping can change literal TeX.
    if (SF.math && SF.math.normalizeIn) SF.math.normalizeIn(holder);
    var footnoteDefs = collectExtensions(holder);
    /* 层级折叠是渲染层装饰：切换按钮和 section/body 包裹不能写回 Markdown。 */
    SF.$$('.sf-collapse-toggle', holder).forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    var collapseWraps = SF.$$('section.sf-collapse, .sf-collapse-body, .dw-page-block', holder);
    for (var ci = collapseWraps.length - 1; ci >= 0; ci--) {
      var wrap = collapseWraps[ci];
      if (!wrap.parentNode) continue;
      while (wrap.firstChild) wrap.parentNode.insertBefore(wrap.firstChild, wrap);
      wrap.parentNode.removeChild(wrap);
    }
    /* 参考文献是 citeproc 根据引用动态生成的展示层，不属于 Markdown 正文；
       序列化回 Markdown 前必须丢掉，否则每次保存都会把旧列表固化进正文。 */
    SF.$$('[data-sf-bib]', holder).forEach(function (el) { el.parentNode.removeChild(el); });
    /* 自动标题编号是渲染层装饰，不能写进 Markdown，否则下次渲染会叠加。 */
    SF.$$('.sf-heading-no', holder).forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    SF.$$('.annot-flash', holder).forEach(function (m) { m.classList.remove('annot-flash'); });
    /* 空标题的占位零宽字符只用于保住可编辑光标，不能写进 Markdown。 */
    SF.$$('h1,h2,h3,h4,h5,h6', holder).forEach(function (heading) {
      var walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT, null);
      var textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      textNodes.forEach(function (node) {
        node.nodeValue = node.nodeValue.replace(/\u200b/g, '');
      });
    });
    /* 空行转标题时浏览器会留一个占位 <br>：它不是正文，去掉，否则标题会
       序列化成带硬换行的两行，重新渲染就多出一个空块。 */
    SF.$$('h1,h2,h3,h4,h5,h6', holder).forEach(function (heading) {
      while (heading.lastChild && heading.lastChild.nodeName === 'BR') {
        heading.removeChild(heading.lastChild);
      }
    });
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
    /* Turndown 把 figure 当行内结构，规则会先落到内部 img 上；先把它还原成
       「链接 + 题注段落」，再走普通 Markdown 规则，避免电路图变成 ![png]。 */
    SF.$$('figure.sf-circuit-fig', holder).forEach(function (figure) {
      var src = figure.getAttribute('data-cir-src') || figure.getAttribute('data-fig-src') || '';
      if (!src) return;
      var label = figure.getAttribute('data-label') || src.split(/[\\/]/).pop().replace(/\.cir$/i, '');
      var p = document.createElement('p');
      var a = document.createElement('a');
      a.setAttribute('href', src);
      a.textContent = label;
      p.appendChild(a);
      var caption = figure.querySelector('figcaption');
      var replacement = [p];
      if (caption && caption.textContent.trim()) {
        var cap = document.createElement('p');
        cap.textContent = '^ ' + caption.textContent.replace(/\s+/g, ' ').trim();
        replacement.push(cap);
      }
      figure.parentNode.insertBefore(p, figure);
      replacement.slice(1).forEach(function (node) { figure.parentNode.insertBefore(node, figure); });
      figure.parentNode.removeChild(figure);
    });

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

    /* 删除线：turndown 自带的 strikethrough 规则输出单波浪（~x~），而本仓库单波浪
       是下标语法，存一次「~~删除~~」再打开就变成 H<sub> 那样的下标。这里显式用双波浪。 */
    service.addRule('sfStrikethrough', {
      filter: ['del', 's', 'strike'],
      replacement: function (content) { return '~~' + content + '~~'; }
    });
    service.addRule('sfSubscript', {
      filter: 'sub',
      replacement: function (content) { return '~' + content + '~'; }
    });
    service.addRule('sfSuperscript', {
      filter: function (node) {
        return node.nodeName === 'SUP' && !node.classList.contains('md-fn-ref');
      },
      replacement: function (content) { return '^' + content + '^'; }
    });
    /* 渲染扩展在 DOM 里是展示结构（sup/mark/blockquote.md-alert），直接交给
       turndown 会输出 \[^a\]、\==x\== 这类转义文本，保存后语法失效。
       这里用显式规则输出原始语法，保证 DOM→Markdown 无损往返。 */
    service.addRule('sfFootnoteRef', {
      filter: function (node) {
        return node.nodeName === 'SUP' && node.classList.contains('md-fn-ref');
      },
      replacement: function (content, node) {
        var id = String(node.getAttribute('data-fn-id') || node.getAttribute('id') || '').replace(/^fnref-/, '');
        return id ? '[^' + id + ']' : content;
      }
    });
    service.addRule('sfMark', {
      filter: function (node) {
        return node.nodeName === 'MARK' && node.classList.contains('md-hl');
      },
      replacement: function (content) { return '==' + content + '=='; }
    });
    service.addRule('sfSpoiler', {
      filter: function (node) {
        return node.nodeName === 'SPAN' && node.classList.contains('md-spoiler');
      },
      replacement: function (content, node) {
        return '||' + String(node.textContent || '') + '||';
      }
    });
    service.addRule('sfAlert', {
      filter: function (node) {
        return node.nodeName === 'BLOCKQUOTE' && node.classList.contains('md-alert');
      },
      replacement: function (content, node) {
        /* 别名沿用原写法（data-sf-alert-src），其余写规范类型名。 */
        var type = node.getAttribute('data-sf-alert-src') ||
          (node.getAttribute('data-alert') || 'note').toUpperCase();
        /* 折叠符号与自定义标题都是语法态，必须原样回写；折叠视图态不在这里。 */
        var fold = node.getAttribute('data-sf-alert-fold') || '';
        var rawTitle = node.getAttribute('data-sf-alert-title') || '';
        var title = '';
        if (rawTitle) {
          try {
            title = service.turndown(rawTitle).replace(/\s*\n+\s*/g, ' ').trim();
          } catch (e) {
            title = rawTitle;
          }
        }
        var head = '> [!' + type + ']' + fold + (title ? ' ' + title : '');
        var body = String(content || '').replace(/^\n+|\n+$/g, '');
        var lines = body ? body.split('\n') : [''];
        return head + '\n' + lines.map(function (line) {
          return line ? '> ' + line : '>';
        }).join('\n') + '\n\n';
      }
    });
    service.addRule('sfFootnotes', {
      filter: function (node) {
        return node.nodeName === 'SECTION' && node.classList.contains('md-footnotes');
      },
      replacement: function () { return ''; }
    });
    service.addRule('sfFootnotesLocal', {
      filter: function (node) {
        return node.nodeName === 'DIV' && node.classList.contains('md-footnotes-local');
      },
      replacement: function () { return ''; }
    });
    service.addRule('sfFootnoteDef', {
      filter: function (node) {
        return node.nodeName === 'DIV' && node.classList.contains('md-footnote-def');
      },
      replacement: function (content, node) {
        var id = node.getAttribute('data-fn-id') || String(node.id || '').replace(/^fn-/, '');
        var body = node.getAttribute('data-sf-fn-body') || '';
        if (!id) return '';
        var rows = String(body).replace(/\r/g, '').split('\n');
        if (!rows.length) rows = [''];
        var out = '[^' + id + ']: ' + rows[0].trim();
        for (var i = 1; i < rows.length; i++) out += '\n  ' + rows[i].replace(/\s+$/, '');
        return '\n\n' + out + '\n\n';
      }
    });
    service.addRule('sfFootnotesCache', {
      filter: function (node) {
        return node.nodeName === 'DIV' && node.classList.contains('md-footnotes-src');
      },
      replacement: function () { return ''; }
    });

    /* GFM 插件的表格规则遇到空单元格/<br> 会输出断行（| / | / ...），
       把一张空表格写成多行伪表格。这里用明确的 GFM 表格规则接管：
       每格先转成行内 Markdown、压成一行、转义竖线，空单元格就是空格。 */
    service.addRule('sfDefinitionList', {
    filter: 'dl',
    replacement: function (content, node) {
      var lines = [];
      Array.prototype.forEach.call(node.children, function (child) {
        var text = service.turndown(child.innerHTML || '').trim();
        if (child.nodeName === 'DT') lines.push(text);
        else lines.push(': ' + text);
      });
      return '\n\n' + lines.join('\n') + '\n\n';
    }
  });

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

    /* 悬浮工具条的「字体颜色 / 背景颜色」：浏览器 execCommand 产出的是
       <span style="color: rgb(...)">，Markdown 没有颜色语法，按内联 HTML 原样保留。 */
    service.addRule('inlineColor', {
      filter: function (node) {
        return node.nodeName === 'SPAN' && /(?:^|;)\s*(color|background-color)\s*:/i.test(node.getAttribute('style') || '');
      },
      replacement: function (content, node) {
        var style = String(node.getAttribute('style') || '');
        var color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style);
        var bg = /(?:^|;)\s*background-color\s*:\s*([^;]+)/i.exec(style);
        var parts = [];
        if (color) parts.push('color: ' + color[1].trim());
        if (bg) parts.push('background-color: ' + bg[1].trim());
        if (!parts.length) return content;
        return '<span style="' + parts.join('; ') + '">' + content + '</span>';
      }
    });

    service.addRule('sfCircuitFigure', {
      filter: function (node) {
        return node.nodeName === 'FIGURE' && node.classList && node.classList.contains('sf-circuit-fig');
      },
      replacement: function (content, node) {
        var href = node.getAttribute('data-cir-src') || node.getAttribute('data-fig-src') || '';
        var label = node.getAttribute('data-label') || href.split(/[\\/]/).pop();
        var cap = node.querySelector('figcaption');
        var out = '[' + String(label).replace(/\]/g, '\\]') + '](' + href + ')';
        if (cap && cap.textContent.trim()) out += '\n\n^ ' + cap.textContent.trim();
        return '\n\n' + out + '\n\n';
      }
    });

    service.addRule('image', {
      filter: 'img',
      replacement: function (content, node) {
        var figure = node.closest ? node.closest('figure.sf-circuit-fig') : null;
        if (figure) {
          var cir = figure.getAttribute('data-cir-src') || figure.getAttribute('data-fig-src') || '';
          var label = figure.getAttribute('data-label') || (node.getAttribute('alt') || '').trim() ||
            cir.split(/[\\/]/).pop().replace(/\.cir$/i, '');
          return '[' + label.replace(/\]/g, '\\]') + '](' + cir + ')';
        }
        var src = node.getAttribute('data-rel-src') || node.getAttribute('src') || '';
        var alt = (node.getAttribute('alt') || '').replace(/[\r\n]+/g, ' ').replace(/\]/g, '\\]');
        var title = node.getAttribute('title');
        if (!src) return '';
        return '![' + alt + '](' + src + (title ? ' "' + title.replace(/"/g, '\\"') + '"' : '') + ')';
      }
    });
    service.addRule('sfRef', {
      filter: function (node) {
        return node.nodeName === 'A' && node.classList.contains('sf-ref');
      },
      replacement: function (content, node) {
        var key = node.getAttribute('data-ref-key') || '';
        return key ? '/ref{' + key + '}' : content;
      }
    });

    service.addRule('sfRefBroken', {
      filter: function (node) {
        return node.nodeName === 'SPAN' && node.classList.contains('sf-ref-broken');
      },
      replacement: function (content, node) {
        var key = node.getAttribute('data-ref-key') || '';
        return key ? '/ref{' + key + '}' : content;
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
        var text = figureSourceCaption(node);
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
        var capText = figureSourceCaption(node);
        return '\n\n~~~wavedrom\n' + source + '\n~~~\n\n' +
          (capText ? '^ ' + capText + '\n\n' : '');
      }
    });
    service.addRule('sfMermaid', {
      filter: function (node) {
        return node.nodeName === 'FIGURE' && node.classList.contains('sf-mermaid');
      },
      replacement: function (content, node) {
        var source = node.getAttribute('data-sf-mermaid-src');
        if (!source) return '';
        var capText = figureSourceCaption(node);
        return '\n\n```mermaid\n' + source + '\n```\n\n' +
          (capText ? '^ ' + capText + '\n\n' : '');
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
        if (!SF.links) return content;
        /* `.sf-static` 是带可见文字的静态节点；其余是零宽锚点，必须写回
           `[[anchor:…]]`，否则下次渲染会把 label 显示成正文（开发文档 §17.1）。 */
        if (node.classList.contains('sf-static')) {
          return SF.links.marker(id, node.textContent || '');
        }
        return SF.links.anchorMarker(id, node.getAttribute('data-anchor-label') || '');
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
    /* 零宽锚点后紧跟的空格会被 turndown 的 collapseWhitespace 当成段落开头裁掉，
       保存后 `[[anchor:…]] 文字` 会粘成 `[[anchor:…]]文字`。只在克隆出的 holder
       里补一个零宽字符让空白折叠看到「前面有内容」，sfAnchor 规则会忽略它。 */
    SF.$$('a.sf-anchor:not(.sf-static)', holder).forEach(function (a) {
      if (!a.firstChild) a.appendChild(document.createTextNode('\u200b'));
    });
    const restoreSpaces=protectProseSpaces(holder);
    var markdown = service.turndown(holder).trim();
    /* turndown 默认在有序列表标记后留两个空格（1.  ），会让每次 DOM→Markdown
       往返都改写源码；统一回一个空格，代码围栏内部不动。 */
    var fence = false;
    markdown = markdown.split('\n').map(function (line) {
      if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return line; }
      if (fence) return line;
      return line.replace(/^(\s*)(\d+)\.\s{2,}/, '$1$2. ')
        /* turndown 会在任务列表复选框前后补空格（-   [x]  完成），统一成一行。 */
        .replace(/^(\s*)([-*+])\s{2,}(\[[ xX]\])\s{2,}/, '$1$2 $3 ');
    }).join('\n');
    /* 参考文献条目是「- [编号] 正文」，turndown 会把方括号转义成 \[ \]；
       这里还原成未转义形式，保证条目能被 parseReferences 识别，且多次往返不会累积反斜杠。 */
    markdown = markdown.replace(/^([ \t]*)([-*+])[ \t]+\\\[([^\]\\\n]+)\\\][ \t]+/gm, '$1$2 [$3] ');
    markdown = markdown.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
    if (footnoteDefs.order.length) {
      var defLines = footnoteDefs.order.map(function (id) {
        var body = footnoteDefs.edited[id] !== undefined ?
          service.turndown(footnoteDefs.edited[id]) : footnoteDefs.raw[id];
        var rows = String(body || '').replace(/\r/g, '').split('\n')
          .map(function (line) { return line.trim(); })
          .filter(function (line) { return line; });
        if (!rows.length) rows = [''];
        return '[^' + id + ']: ' + rows[0] +
          (rows.length > 1 ? '\n' + rows.slice(1).map(function (line) { return '  ' + line; }).join('\n') : '');
      });
      markdown = markdown ? markdown + '\n\n' + defLines.join('\n') : defLines.join('\n');
    }
    markdown=restoreSpaces(markdown);
    var noteItems = opts.notes;
    if (noteItems === undefined && SF.notes) noteItems = SF.notes.fromDom(holder);
    if (noteItems && noteItems.length && SF.notes) return SF.notes.appendBlock(markdown, noteItems);
    return markdown ? markdown + '\n' : '';
  }

  /* ---------- 表格 ⇄ CSV / TSV（v1.21.0） ----------
     RFC 4180：字段分隔符逗号、行分隔符 CRLF、含逗号/双引号/换行的字段用双引号包裹、
     字段内的双引号双写。这里只做「文本框 ↔ 二维数组」的纯转换，不碰剪贴板与 DOM。 */
  function tableToCsv(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var lines = list.map(function (row) {
      var cells = Array.isArray(row) ? row : [row];
      return cells.map(function (cell) {
        var value = String(cell == null ? '' : cell);
        if (/[",\r\n]/.test(value)) return '"' + value.replace(/"/g, '""') + '"';
        return value;
      }).join(',');
    });
    /* 行间与末行之后各一个 CRLF（RFC 4180 允许末行带分隔符，Excel/Quartus 都能吃）。 */
    return lines.map(function (line) { return line + '\r\n'; }).join('');
  }

  /* CSV/TSV 文本 → 二维数组。分隔符：首行含 TAB 且不含逗号时按 TAB，否则按逗号；
     options.delimiter 可强制指定。失败返回 { ok:false, error }，不抛异常。 */
  function csvToTable(input, options) {
    var source = String(input == null ? '' : input)
      .replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!source.trim()) return { ok: false, error: '没有可解析的内容' };
    var delimiter = options && options.delimiter ? String(options.delimiter) : '';
    if (!delimiter) {
      var firstLine = source.split('\n')[0];
      delimiter = (firstLine.indexOf('\t') >= 0 && firstLine.indexOf(',') < 0) ? '\t' : ',';
    }
    var records = [];
    var cells = [];
    var cell = '';
    var quoted = false;
    var line = 1;
    var recordLine = 1;
    var touched = false;
    for (var i = 0; i < source.length; i++) {
      var ch = source.charAt(i);
      if (quoted) {
        if (ch === '"') {
          if (source.charAt(i + 1) === '"') { cell += '"'; i += 1; }
          else quoted = false;
        } else {
          if (ch === '\n') line += 1;
          cell += ch;
        }
        continue;
      }
      if (ch === '"') { quoted = true; touched = true; continue; }
      if (ch === delimiter) { cells.push(cell); cell = ''; touched = true; continue; }
      if (ch === '\n') {
        if (touched || cells.length || cell !== '') {
          cells.push(cell);
          records.push({ line: recordLine, cells: cells });
        }
        cells = [];
        cell = '';
        touched = false;
        line += 1;
        recordLine = line;
        continue;
      }
      cell += ch;
      touched = true;
    }
    if (quoted) return { ok: false, error: '第 ' + recordLine + ' 行引号未闭合' };
    if (touched || cells.length || cell !== '') {
      cells.push(cell);
      records.push({ line: recordLine, cells: cells });
    }
    if (!records.length) return { ok: false, error: '没有可解析的内容' };
    var width = records[0].cells.length;
    for (var r = 1; r < records.length; r++) {
      if (records[r].cells.length !== width) {
        return {
          ok: false,
          error: '列数不一致：第 ' + records[r].line + ' 行 ' + records[r].cells.length +
            ' 列，首行 ' + width + ' 列'
        };
      }
    }
    return { ok: true, rows: records.map(function (record) { return record.cells; }) };
  }

  /* 二维数组 → Markdown 表格文本：`|` 转义成 `\|`、单元格内换行转 `<br>`、
     首行之后插入对齐行，末尾恰好一个换行。 */
  function rowsToTable(rows) {
    var list = Array.isArray(rows) ? rows : [];
    if (!list.length) return '';
    var width = (Array.isArray(list[0]) ? list[0] : [list[0]]).length;
    if (width < 1) width = 1;
    var lines = list.map(function (row) {
      var cells = Array.isArray(row) ? row : [row];
      return '| ' + cells.map(function (cell) {
        return String(cell == null ? '' : cell)
          .replace(/\r\n?/g, '\n')
          .replace(/\|/g, '\\|')
          .replace(/\n/g, '<br>');
      }).join(' | ') + ' |';
    });
    var align = '|' + new Array(width + 1).join(' --- |');
    lines.splice(1, 0, align);
    return lines.join('\n') + '\n';
  }

  /* ---------- 图表清单（v1.21.0） ----------
     编号由调用方从渲染 DOM 读取（markdown.js 的 collectFigureRefs 在渲染期写入
     .sf-fig-number），这里只负责把「已编号的条目」拼成可直接插入正文的清单文本。 */
  function figureListMarkdown(items) {
    var list = Array.isArray(items) ? items : [];
    var figures = [];
    var tables = [];
    list.forEach(function (item) {
      if (!item) return;
      var isTable = item.kind === 'table';
      var number = String(item.number == null ? '' : item.number).trim();
      var title = String(item.title == null ? '' : item.title).trim();
      var label = String(item.label == null ? '' : item.label).trim();
      var line = '- ' + (isTable ? '表' : '图') + ' ' + number +
        (title ? ' ' + title : '（无题注）') +
        (label ? '（/ref{' + label + '}）' : '');
      (isTable ? tables : figures).push(line);
    });
    if (!figures.length && !tables.length) return '';
    var sections = [];
    /* 空分组整节省略（只有图时不出「### 表」），文档末尾恰好一个换行。 */
    if (figures.length) sections.push('### 图\n\n' + figures.join('\n'));
    if (tables.length) sections.push('### 表\n\n' + tables.join('\n'));
    return '## 图表清单\n\n' + sections.join('\n\n') + '\n';
  }

  /* ---------- 评审清单（v1.26.0） ----------
     把散落在正文与运行时状态里的 5 类未决项汇总成分组 Markdown：
     标注 / 笔记（`[[d:id|文字]]`）/ 提示块（`> [!TYPE]`）/ 剧透（`||…||`）/ 断链引用（`/ref{key}`）。
     源码一次性扫完（跳过围栏代码块、行内代码与隐藏笔记块），不按来源各扫一遍全文。 */
  var REVIEW_HEADING_FALLBACK = '（文首）';

  function reviewClip(value, max) {
    var text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    if (!text) return '';
    return text.length > max ? text.slice(0, max) + '…' : text;
  }

  /* 引文按「前 40 字 + …」写死输出，截断符由调用处统一补，这里不再叠一个。 */
  function reviewSlice(value, max) {
    var text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, max) : '';
  }

  /* 标题里的编号 span、链接、强调标记都去掉，只留可读的章节名。 */
  function reviewSection(value) {
    return headingSourceText(String(value||'').replace(/\s+#+\s*$/,'')) || REVIEW_HEADING_FALLBACK;
  }

  function scanReviewSource(source) {
    var text = String(source == null ? '' : source).replace(/<!--\s*sf-notes[\s\S]*?-->/g, '');
    var lines = text.split('\n');
    var out = { alerts: [], spoilers: [], notes: [], refs: [], anchors: Object.create(null) };
    var section = REVIEW_HEADING_FALLBACK;
    var fence = false;
    var fenceChar = '';
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var fenceHead = line.match(/^\s{0,3}(```+|~~~+)/);
      if (fenceHead) {
        var ch = fenceHead[1].charAt(0);
        if (!fence) { fence = true; fenceChar = ch; }
        else if (ch === fenceChar) { fence = false; fenceChar = ''; }
        continue;
      }
      if (fence) continue;
      var heading = line.match(/^\s{0,3}(#{1,6})\s+(.*\S)\s*$/);
      if (heading) { section = reviewSection(heading[2]); continue; }
      /* 行内代码里的示例不算未决项。 */
      var body = line.replace(/`[^`\n]*`/g, ' ');
      var anchorRe = /(?<!\/ref)\{#([^{}\s]+)\}/g;
      var anchor = null;
      while ((anchor = anchorRe.exec(body))) out.anchors[anchor[1].trim()] = true;
      var alert = body.match(/^\s{0,3}>\s*\[!([A-Za-z][A-Za-z0-9_-]*)\][+-]?\s*(.*)$/);
      if (alert) {
        out.alerts.push({ section: section, type: alert[1].toUpperCase(), title: reviewClip(alert[2], 60) });
      }
      var spoilerRe = /(^|[^\\|])\|\|([^|\n]+?)\|\|/g;
      var spoiler = null;
      while ((spoiler = spoilerRe.exec(body))) {
        out.spoilers.push({ section: section, text: reviewClip(spoiler[2], 40) });
      }
      var noteRe = /\[\[d:([A-Za-z0-9_-]+)\|([^\]]*)\]\]/g;
      var note = null;
      while ((note = noteRe.exec(body))) {
        out.notes.push({ section: section, id: note[1], text: reviewClip(note[2], 60) });
      }
      var refRe = /\/ref\{([^{}]+)\}/g;
      var ref = null;
      while ((ref = refRe.exec(body))) out.refs.push({ key: ref[1].trim(), section: section, line: i });
    }
    return out;
  }

  /* 源码里判定不了自动编号 id（`fig-timing-3`）与寄存器 key，这两类交给渲染视图的
     `.sf-ref-broken` 兜底，源码侧只报「既没有 {#key} 锚点、也不是自动编号」的引用。 */
  function reviewRefIsAuto(key) {
    return /^fig-[a-z][a-z0-9]*-\d+$/i.test(String(key || ''));
  }

  /* 断链的唯一同源出口：评审清单与文档体检 H1 都走这里，保证两处数字一致。
     运行时命中的 .sf-ref-broken（DOM 侧，调用方传入）优先，再补源码里
     「既没有 {#key} 锚点、也不是自动编号、也不是 regmap 已声明寄存器」的引用。 */
  function collectBrokenRefKeys(scan, runtimeRefs, regmapNames) {
    var keys = [];
    var seen = Object.create(null);
    function push(key) {
      var clean = String(key == null ? '' : key).trim().replace(/^#/, '');
      if (!clean || seen[clean]) return;
      seen[clean] = true;
      keys.push(clean);
    }
    (Array.isArray(runtimeRefs) ? runtimeRefs : []).forEach(function (item) {
      if (!item) return;
      push(typeof item === 'string' ? item : item.key);
    });
    var refs = scan && Array.isArray(scan.refs) ? scan.refs : [];
    var anchors = scan && scan.anchors ? scan.anchors : Object.create(null);
    refs.forEach(function (item) {
      var key = String(item && item.key || '').trim();
      if (!key) return;
      var clean = key.charAt(0) === '#' ? key.slice(1) : key;
      if (anchors[key] || anchors[clean]) return;
      if (!/^(?:fig|tab):/.test(clean) && (anchors['fig:' + clean] || anchors['tab:' + clean])) return;
      if (reviewRefIsAuto(clean)) return;
      var reg = clean.match(/^reg:(.+)$/i);
      if (reg && regmapNames && regmapNames[String(reg[1]).toUpperCase()]) return;
      push(clean);
    });
    return keys;
  }

  function reviewListMarkdown(data) {
    var input = data || {};
    var scan = scanReviewSource(input.source);

    var annotationLines = [];
    (Array.isArray(input.annotations) ? input.annotations : []).forEach(function (item) {
      if (!item) return;
      var quote = reviewSlice(item.quote, 40);
      var note = reviewClip(item.note, 60);
      var head = quote ? quote + '…' : '（无引文）';
      annotationLines.push('- [标注] ' + reviewSection(item.section) + '：' + head + (note ? ' ' + note : ''));
    });

    var noteLines = [];
    (Array.isArray(input.notes) ? input.notes : []).concat(scan.notes).forEach(function (item) {
      if (!item) return;
      var text = reviewClip(item.text, 60);
      if (!text) return;
      noteLines.push('- [笔记] ' + reviewSection(item.section) + '：' + text);
    });

    var alertLines = [];
    scan.alerts.forEach(function (item) {
      alertLines.push('- [提示块:' + item.type + '] ' + reviewSection(item.section) +
        '：' + (item.title || '（无标题）'));
    });

    var spoilerLines = [];
    scan.spoilers.forEach(function (item) {
      if (!item.text) return;
      spoilerLines.push('- [剧透] ' + reviewSection(item.section) + '：' + item.text);
    });

    /* 断链：运行时命中的 .sf-ref-broken 优先，再补源码里明显没有锚点的引用。
       与文档体检 H1 共用 collectBrokenRefKeys，保证两处数字同源。 */
    var brokenKeys = collectBrokenRefKeys(
      scan,
      input.brokenRefs,
      healthRegmapNames(String(input.source == null ? '' : input.source).split('\n'))
    );
    var brokenLines = brokenKeys.map(function (key) {
      return '- [断链] /ref{' + key + '}（未定义）';
    });

    /* 空分组整节省略，文档末尾恰好一个换行（与 figureListMarkdown 同构）。 */
    var groups = [
      ['标注', annotationLines],
      ['笔记', noteLines],
      ['提示块', alertLines],
      ['剧透', spoilerLines],
      ['断链', brokenLines]
    ];
    var sections = [];
    groups.forEach(function (group) {
      if (!group[1].length) return;
      sections.push('### ' + group[0] + '\n\n' + group[1].join('\n'));
    });
    if (!sections.length) return '';
    return '## 评审清单\n\n' + sections.join('\n\n') + '\n';
  }

  /* ---------- 文档体检（v1.27.0；v1.32.0 增第 7 类） ----------
     7 类可机械判定的文档缺陷，输出分组 Markdown（与 figureListMarkdown /
     reviewListMarkdown 同构，空分组整节省略、末尾恰好一个换行）。
     H1 复用 scanReviewSource（不新写第二套 /ref 正则）；H2/H3 复用 parseFigures；
     H4/H5 共用一次围栏感知的行遍历；H6 的目录读取由 app 层按目录缓存后传入
     missingAssets / assetSkipReason（纯函数不做 IO）；第 7 类（H7 内部链接失配）
     复用 healthFenceFlags + slugify + healthRegmapNames + reviewRefIsAuto。
     去重边界：H1 只统计 /ref{key} 断链；H7 只统计 `[文字](#id)` 的失配与重复定义，
     两者集合不相交，同一处缺陷不会被报两次。 */
  var HEALTH_GROUP_DEFS = [
    { key: 'refs', title: '断链引用', note: '与『复制评审清单 → 断链』同源' },
    { key: 'caption', title: '缺题注图表' },
    { key: 'unused', title: '未被引用图表' },
    { key: 'table', title: '表格列数不齐' },
    { key: 'term', title: '术语未使用与别名冲突' },
    { key: 'asset', title: '资源缺失' }
  ];
  var HEALTH_FIGURE_KIND = {
    image: '图片', table: '表格', timing: '时序图', circuit: '电路图', mermaid: 'Mermaid 图'
  };

  function healthNormalize(value) {
    return String(value == null ? '' : value).replace(/[\s\u200B\uFEFF]/g, '').toLowerCase();
  }

  /* 围栏感知：``` 与 ~~~ 分别闭合，且闭合符长度不小于开启符；未闭合的围栏一直延续。 */
  function healthFenceFlags(lines) {
    var flags = [];
    var open = null;
    lines.forEach(function (line) {
      var match = String(line).match(/^ {0,3}(`{3,}|~{3,})(.*)\r?$/);
      if (!open) {
        if (match) {
          open = { char: match[1].charAt(0), size: match[1].length };
          flags.push(true);
          return;
        }
        flags.push(false);
        return;
      }
      flags.push(true);
      if (match && match[1].charAt(0) === open.char &&
          match[1].length >= open.size && !String(match[2] || '').trim()) {
        open = null;
      }
    });
    return flags;
  }

  /* regmap 围栏里的寄存器名：`reg:NAME` 视为合法引用（H1 不报）。 */
  function healthRegmapNames(lines) {
    var names = Object.create(null);
    for (var i = 0; i < lines.length; i += 1) {
      var open = String(lines[i]).match(/^\s{0,3}(`{3,}|~{3,})\s*regmap(?:\s+.*)?$/i);
      if (!open) continue;
      var char = open[1].charAt(0);
      var size = open[1].length;
      var end = i + 1;
      while (end < lines.length) {
        var close = String(lines[end]).match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
        if (close && close[1].charAt(0) === char && close[1].length >= size) break;
        end += 1;
      }
      var data = null;
      try { data = JSON.parse(lines.slice(i + 1, end).join('\n')); } catch (err) { data = null; }
      if (data) {
        var groups = Array.isArray(data) ? [{ registers: data }] : [data];
        groups.forEach(function (group) {
          var tables = Array.isArray(group && group.tables) ? group.tables : [group || {}];
          tables.forEach(function (table) {
            var registers = Array.isArray(table && table.registers) ? table.registers : [];
            registers.forEach(function (register) {
              var name = String(register && register.name || '').trim();
              if (name) names[name.toUpperCase()] = true;
            });
          });
        });
      }
      i = end;
    }
    return names;
  }

  /* H4：表头列数 vs 数据行列数；分隔行 `---` 不算数据行；每张表只报首条不符行。 */
  function healthTableIssues(lines, flags) {
    var issues = [];
    var i = 0;
    while (i < lines.length) {
      if (flags[i] || !/^\s*\|/.test(lines[i])) { i += 1; continue; }
      var j = i;
      while (j < lines.length && !flags[j] && /^\s*\|/.test(lines[j])) j += 1;
      if (j - i >= 2 && isTableSeparator(lines[i + 1])) {
        var expected = splitTableRow(lines[i]).length;
        for (var k = i + 2; k < j; k += 1) {
          var actual = splitTableRow(lines[k]).length;
          if (actual === expected) continue;
          issues.push({ line: k, headerLine: i, expected: expected, actual: actual });
          break;
        }
      }
      i = j;
    }
    return issues;
  }

  /* H2/H3：缺题注（caption === ''）与「带标签但正文 0 处 /ref」的图表。 */
  function healthFigureIssues(figures, scan) {
    var missing = [];
    var unused = [];
    var refKeys = Object.create(null);
    var refs = scan && Array.isArray(scan.refs) ? scan.refs : [];
    refs.forEach(function (ref) {
      var key = String(ref && ref.key || '').trim();
      if (!key) return;
      var clean = key.charAt(0) === '#' ? key.slice(1) : key;
      refKeys[clean] = true;
      if (!/^(?:fig|tab):/.test(clean)) {
        var kind = scan.anchors && scan.anchors['fig:' + clean] ? 'fig:' : 'tab:';
        refKeys[kind + clean] = true;
      }
    });
    (Array.isArray(figures) ? figures : []).forEach(function (figure, index) {
      if (!figure) return;
      var caption = String(figure.caption || '').trim();
      var kindLabel = HEALTH_FIGURE_KIND[figure.kind] || '图';
      if (!caption) {
        missing.push({
          tag: '缺题注图表',
          line: figure.line == null ? null : figure.line,
          figureIndex: index,
          kind: figure.kind || 'image',
          text: kindLabel + '缺少 ^ 题注'
        });
      }
      var label = captionKey(caption);
      if (!label || refKeys[label]) return;
      unused.push({
        tag: '未被引用图表',
        line: figure.line == null ? null : figure.line,
        figureIndex: index,
        kind: figure.kind || 'image',
        text: '{#' + label + '} 未被 /ref 引用'
      });
    });
    return { missing: missing, unused: unused };
  }

  /* H5：术语表条目在正文 0 命中 / 两个条目共享同一 name 或别名。术语表为空时静默跳过。 */
  function healthTermIssues(lines, flags, terms) {
    var list = Array.isArray(terms) ? terms : [];
    if (!list.length) return [];
    var body = lines.map(function (line, index) {
      return flags[index] ? ' ' : line;
    }).join('\n');
    var haystack = healthNormalize(body);
    var items = [];
    var owners = Object.create(null);
    list.forEach(function (term, index) {
      if (!term) return;
      var names = [];
      [term.zh, term.en, term.name].forEach(function (value) {
        var text = String(value || '').trim();
        if (text) names.push(text);
      });
      (Array.isArray(term.aliases) ? term.aliases : []).forEach(function (alias) {
        var text = String(alias || '').trim();
        if (text) names.push(text);
      });
      var label = String(term.zh || term.name || term.en || '').trim() || ('术语 ' + (index + 1));
      var needles = [];
      names.forEach(function (name) {
        var norm = healthNormalize(name);
        if (!norm) return;
        needles.push(norm);
        if (!owners[norm]) owners[norm] = [];
        if (owners[norm].indexOf(label) < 0) owners[norm].push(label);
      });
      var hit = needles.some(function (needle) { return haystack.indexOf(needle) >= 0; });
      if (!hit) {
        items.push({ tag: '术语未使用', section: '', line: null, text: label + '：术语表有、正文未出现' });
      }
    });
    Object.keys(owners).forEach(function (norm) {
      var labels = owners[norm];
      if (labels.length < 2) return;
      items.push({
        tag: '别名冲突',
        section: '',
        line: null,
        text: norm + '：' + labels.join(' / ') + ' 共用同一名称'
      });
    });
    return items;
  }

  function healthAssetIssues(input) {
    var items = [];
    (Array.isArray(input.missingAssets) ? input.missingAssets : []).forEach(function (asset) {
      if (!asset) return;
      var assetPath = typeof asset === 'string' ? asset : String(asset.path || '');
      if (!assetPath) return;
      var line = typeof asset === 'object' && asset.line != null ? asset.line : null;
      items.push({ tag: '资源缺失', section: '', line: line, text: assetPath + '：文件不存在' });
    });
    return items;
  }

  /* ---------- 第 7 类：内部链接失配（v1.32.0 D.1） ----------
     覆盖两件事，不报「声明了但没人链接」（那是 H3/H5 的既有分工）：
       (a) 失配：正文 `[文字](#id)` 指向的 id 在本文件里没有任何声明 —— 交付件
           「点了没反应／跳回页首」的直接原因；
       (b) 重复定义：同一 id 被声明 ≥2 次 —— 跳转只会落到第一个，评审最容易漏。
     合法 id 集合（本会话在 jsdom 渲染视图里用 getElementById 逐项实测，不靠猜）：
       ① 标题自动 id：slugify(标题文本) + 重名后缀 -2/-3…，空标题回落 section-<N>
          （N = 文档内第几个 h1–h6，从 1 起）—— 与 ensureHeadingIds() 同一实现口径。
          实测 `## 显式锚点标题 {#intro}` 渲染成 id「显式锚点标题-intro」。
       ② 行内锚点 `[[anchor:id|label]]` 与静态节点 `[[n:id|label]]`：渲染成
          `<a class="sf-anchor" id="id">`（ui/js/links.js:21-43），实测 getElementById 命中。
       ③ `{#id}` 显式锚点：实测**不产生** DOM id（`{#…}` 不会被剥离出独立元素），
          但它是本仓库既有的「锚点声明」口径（scanReviewSource().anchors 与 /ref 同源），
          为保证第 1 组（/ref 断链）与第 7 组不互相打脸，仍纳入白名单。
       ④ regmap 寄存器 `#reg:NAME`（大写比较，与 healthRegmapNames() 同源）。
       ⑤ 图表自动编号 `fig-<kind>-<n>`：源码侧判不出实际编号，按 reviewRefIsAuto() 同口径跳过。
     围栏内与行内代码里的 `[x](#id)` 不计：复用 healthFenceFlags() 做围栏感知，
     行内代码按 scanReviewSource 同一手法剥离。 */
  var HEALTH_LINK_GROUP = {
    key: 'links',
    title: '内部链接失配',
    note: '只查 文字→#id 的内部链接，与第 1 组 /ref 断链不重叠'
  };

  /* 行内代码剥离：与 scanReviewSource（:2025）同一手法，避免把示例链接当缺陷。 */
  function healthStripInlineCode(line) {
    return String(line == null ? '' : line).replace(/`[^`\n]*`/g, ' ');
  }

  function healthHeadingIds(lines, flags) {
    return sourceHeadings(lines,flags).map(({id,line})=>({id,line}));
  }

  /* 源码里声明了哪些可跳转 id：标题 id + 行内锚点 + `{#id}` + regmap 寄存器名。 */
  function healthDeclaredIds(lines, flags, headingIds) {
    var list = [];
    (Array.isArray(headingIds) ? headingIds : []).forEach(function (item) {
      if (item && item.id) list.push({ id: item.id, line: item.line, kind: 'heading' });
    });
    var regmapNames = healthRegmapNames(lines);
    Object.keys(regmapNames).forEach(function (name) {
      list.push({ id: 'reg:' + name, line: null, kind: 'regmap' });
    });
    for (var i = 0; i < lines.length; i += 1) {
      if (flags[i]) continue;
      var body = healthStripInlineCode(lines[i]);
      var anchorRe = /(?<!\/ref)\{#([^{}\s]+)\}/g;
      var markerRe = /\[\[(?:anchor|n):([A-Za-z0-9_-]+)\|/g;
      var match = null;
      while ((match = anchorRe.exec(body))) {
        list.push({ id: String(match[1]).trim(), line: i, kind: 'anchor' });
      }
      while ((match = markerRe.exec(body))) {
        list.push({ id: match[1], line: i, kind: 'inline' });
      }
    }
    return list;
  }

  /* 内部链接目标的「同一个 id」候选集合：
     ① 原样（浏览器 hash 也可能已经是裸中文）；
     ② 百分号解码（本仓库示例文档与外部转换器普遍写成 `#%E6%95%B0…`）；
     ③ 去掉尾部 `-<数字>`：GitHub / 多数转换器把第 2 个同名标题写成 `base-1`，
        而本仓库渲染器（ensureHeadingIds）用 `base-2`；只要 base 存在就指向同一标题，
        不当作失配（否则整篇 SpaceFibre 会刷出几十条误报）。 */
  function healthLinkIdCandidates(raw) {
    var out = [raw];
    var decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch (err) { decoded = raw; }
    if (decoded && decoded !== raw) out.push(decoded);
    out.slice().forEach(function (id) {
      var stripped = String(id).replace(/-\d+$/, '');
      if (stripped && stripped !== id && out.indexOf(stripped) < 0) out.push(stripped);
    });
    return out;
  }

  /* 第 7 类的条目（空数组 → 调用方不产生分组，既有 6 分组断言不破）。 */
  function healthLinkIssues(lines, flags, declared) {
    var known = Object.create(null);
    var regKnown = Object.create(null);
    var declaredLines = Object.create(null);
    (Array.isArray(declared) ? declared : []).forEach(function (item) {
      var id = String(item && item.id || '');
      if (!id) return;
      known[id] = true;
      var reg = id.match(/^reg:(.+)$/i);
      if (reg) regKnown[String(reg[1]).toUpperCase()] = true;
      if (item.line == null) return;
      if (!declaredLines[id]) declaredLines[id] = [];
      declaredLines[id].push(item.line);
    });

    var items = [];
    var seen = Object.create(null);
    /* 只认内部链接 `[文字](#id)`；图片 `![alt](#id)` 不是跳转入口。 */
    var linkRe = /\[([^\]]*)\]\(\s*<?#([^)\s>]*)>?(?:\s+["'][^"']*["'])?\s*\)/g;
    for (var i = 0; i < lines.length; i += 1) {
      if (flags[i]) continue;
      var body = healthStripInlineCode(lines[i]);
      var match = null;
      while ((match = linkRe.exec(body))) {
        if (match.index > 0 && body.charAt(match.index - 1) === '!') continue;
        var target = String(match[2] || '').trim();
        if (!target) continue;                       /* `[t](#)` 视为回页首，不报 */
        if (reviewRefIsAuto(target)) continue;       /* 图表自动编号：源码侧判不出 */
        var candidates = healthLinkIdCandidates(target);
        var hit = false;
        for (var c = 0; c < candidates.length; c += 1) {
          if (known[candidates[c]]) { hit = true; break; }
          var reg = candidates[c].match(/^reg:(.+)$/i);
          if (reg && regKnown[String(reg[1]).toUpperCase()]) { hit = true; break; }
        }
        if (hit) continue;
        var key = target + '@' + i;
        if (seen[key]) continue;
        seen[key] = true;
        items.push({
          tag: '内部链接失配',
          section: '',
          line: i,
          text: '[' + String(match[1] || '') + '](#' + target + ') → #' + target +
            ' 在本文件未声明（点击不会跳转）'
        });
      }
    }

    /* 重复定义：同一 id 声明 ≥2 次，报在「第二次定义」那行，并列出全部行号。 */
    Object.keys(declaredLines).forEach(function (id) {
      var list = declaredLines[id];
      if (list.length < 2) return;
      var marks = list.map(function (line) { return '第 ' + (line + 1) + ' 行'; }).join('、');
      items.push({
        tag: '内部链接失配',
        section: '',
        line: list[1],
        text: '#' + id + ' 重复定义 ' + list.length + ' 次（' + marks +
          '），跳转只会落到第一个'
      });
    });
    return items;
  }

  /* ---------- 第 8 类：接口表 ⇄ RTL 端口一致性（v1.33.0 D.2） ----------
     三组差异（tag 固定三选一，判据见需求规格 §D.2 / §E.1-A3）：
       ● 端口缺失：RTL 声明了、文档接口表没记录（= 文档缺端口）；
       ● 端口未记录：文档接口表记录了、RTL 里找不到该端口（= RTL 未记录）；
       ● 方向/位宽不一致：两边都有，但方向归一值或位宽不等。
     口径（写死）：
       ● 只吃 input.rtlFiles（[{ path, source }]）；**没有 RTL 输入就返回空数组**，
         调用方据此不产生分组 —— 保证既有 6 组断言（tools/test-health-report.js:166-177）不破；
       ● 名字归一：小写 + 去反引号/强调符/位宽方括号/首尾空白，不做模糊匹配（宁漏不误报）；
       ● 位宽不可静态求值（参数化 / 宏 / `$clog2` / 含标识符）→ null，只参与方向与存在性比对；
       ● 围栏内的伪表格不计（复用 healthFenceFlags）；line 一律是数字（文档表格行号），
         RTL 侧行号写进 text；
       ● 纯函数：不读文件、不联网 —— RTL 文本由 app 层读完传进来（迁移时随本文件一起复用）。 */
  var RTL_PATH_RE = /[\w./\\-]+\.(?:svh|sv|vh|v)\b/g;
  var RTL_PORT_COMMENT_RE = /^\s*\.([A-Za-z_]\w*)\s*\([^)]*\)\s*,?\s*\/\/\s*(input|output|inout)\b(.*)$/;
  var RTL_PORT_ANSI_RE = /\b(input|output|inout)\b\s*(?:wire|reg|logic)?\s*(?:\[\s*([^\]\s:]+)\s*:\s*([^\]\s:]+)\s*\])?\s*([A-Za-z_]\w*)/g;
  var DOC_TABLE_SIGNAL_RE = /(信号|端口|引脚|signal|port)/i;
  var DOC_TABLE_DIRWIDTH_RE = /(方向|dir|位宽|宽度|width)/i;
  var HEALTH_PORT_GROUP = {
    key: 'ports',
    title: '接口表 ⇄ RTL 端口不一致',
    note: '文档接口表与正文引用的 .v/.sv 端口比对；只在点了体检时读 RTL'
  };
  /* 方向取值归一（大小写不敏感）：输入/in/input/i → in ；输出/out/output/o → out ；双向/inout/io → inout。 */
  var PORT_DIR_ALIASES = {
    '输入': 'in', 'in': 'in', 'input': 'in', 'i': 'in',
    '输出': 'out', 'out': 'out', 'output': 'out', 'o': 'out',
    '双向': 'inout', 'inout': 'inout', 'io': 'inout', '双向口': 'inout'
  };
  var PORT_DIR_TEXT = { in: '输入', out: '输出', inout: '双向' };

  /* 端口名归一：去反引号/强调符、去位宽方括号、只取第一段（括号或空白后的说明不算名字）。
     注意**不去下划线** —— RTL 端口名里 `_` 是有效字符（gtrefclk00_in），去掉就会认错端口。 */
  function healthPortName(value) {
    var text = String(value == null ? '' : value)
      .replace(/[`*]/g, '')
      .replace(/\[[^\]]*\]/g, '')
      .trim();
    text = text.split(/[\s（(,，、;；|]/)[0] || '';
    return text.trim().toLowerCase();
  }

  /* 方向归一（文档侧中文/缩写与 RTL 侧 input/output/inout 走同一张表）→ in / out / inout。 */
  function healthPortDirection(value) {
    var text = healthNormalize(value).replace(/[`*]/g, '');
    if (!text) return '';
    return PORT_DIR_ALIASES[text] || '';
  }

  function healthPortDirText(dir) {
    return PORT_DIR_TEXT[dir] || String(dir == null ? '' : dir);
  }

  /* 文档侧位宽：`[7:0]`→8、`[0:0]`/缺失→1、`8`/`8bit`/`8 位`→8；参数化/宏→null。 */
  function healthPortWidth(value) {
    var text = healthNormalize(value).replace(/[`*_]/g, '');
    if (!text) return null;
    var range = text.match(/^\[([^\[\]]+):([^\[\]]+)\]$/);
    if (range) {
      var high = range[1].replace(/\s/g, '');
      var low = range[2].replace(/\s/g, '');
      if (!/^\d+$/.test(high) || !/^\d+$/.test(low)) return null;
      var width = parseInt(high, 10) - parseInt(low, 10) + 1;
      return width > 0 ? width : null;
    }
    var plain = text.replace(/(?:bit|位)$/, '').replace(/\s/g, '');
    if (!/^\d+$/.test(plain)) return null;
    return parseInt(plain, 10) || null;
  }

  /* RTL 侧位宽：`[hi:lo]` 两端都是十进制才求值；缺省 → 1；含标识符/宏/$clog2 → null。 */
  function healthPortRangeWidth(high, low) {
    if (high == null || low == null) return 1;
    var hi = String(high).trim();
    var lo = String(low).trim();
    if (!/^\d+$/.test(hi) || !/^\d+$/.test(lo)) return null;
    var width = parseInt(hi, 10) - parseInt(lo, 10) + 1;
    return width > 0 ? width : null;
  }

  /* RTL → { <归一端口名>: { dir, width, line } }。
     A 形态（模块头 ANSI 声明）只在 `module …` 到第一处 `);` / `;` 之间认，避免把注释或
     函数体里的 input/output 当端口；B 形态（实例化模板行尾注释）逐行认。
     先收 B 形态（`.port(e), // input wire [0 : 0] port` 是夹具 docs/example/rtl 的形态）。 */
  function healthRtlPorts(source) {
    var text = String(source == null ? '' : source);
    var ports = Object.create(null);
    if (!text) return ports;
    var lines = text.split('\n');
    var i;
    for (i = 0; i < lines.length; i += 1) {
      var comment = lines[i].match(RTL_PORT_COMMENT_RE);
      if (!comment) continue;
      var rest = String(comment[3] || '')
        .match(/^\s*(?:wire|reg|logic)?\s*(?:\[\s*([^\]\s:]+)\s*:\s*([^\]\s:]+)\s*\])?\s*([A-Za-z_]\w*)/);
      var byName = rest && rest[3] ? healthPortName(rest[3]) : healthPortName(comment[1]);
      if (!byName || ports[byName]) continue;
      ports[byName] = {
        dir: String(comment[2]).toLowerCase(),
        width: rest ? healthPortRangeWidth(rest[1], rest[2]) : null,
        line: i
      };
    }
    var collecting = false;
    var buffer = [];
    var headLine = 0;
    for (i = 0; i < lines.length; i += 1) {
      if (!collecting) {
        if (/^\s*module\b/.test(lines[i])) {
          collecting = true;
          buffer = [lines[i]];
          headLine = i;
        }
        continue;
      }
      buffer.push(lines[i]);
      if (!/(?:\bendmodule\b|\)\s*;|;\s*$)/.test(lines[i])) continue;
      var head = buffer.join('\n');
      RTL_PORT_ANSI_RE.lastIndex = 0;
      var match = null;
      while ((match = RTL_PORT_ANSI_RE.exec(head))) {
        var ansiName = healthPortName(match[4]);
        if (!ansiName || ports[ansiName]) continue;
        ports[ansiName] = {
          dir: String(match[1]).toLowerCase(),
          width: healthPortRangeWidth(match[2], match[3]),
          line: headLine
        };
      }
      collecting = false;
      buffer = [];
    }
    return ports;
  }

  /* 文档侧接口表 → [{ name, dir, width, line, headerLine }]。
     表头两条件必须同时成立（需求规格 §D.2「文档侧接口表识别」写死）：
       ① 含 信号/端口/引脚/signal/port；② 含 方向/dir/位宽/宽度/width。
     列位按同一套词定位：名字列取 ①、方向列取「方向/dir」、位宽列取「位宽/宽度/width」。 */
  function healthPortDocRows(lines, flags) {
    var rows = [];
    var i = 0;
    while (i < lines.length) {
      if (flags[i] || !/^\s*\|/.test(lines[i])) { i += 1; continue; }
      var j = i;
      while (j < lines.length && !flags[j] && /^\s*\|/.test(lines[j])) j += 1;
      var header = lines[i];
      if (j - i >= 3 && isTableSeparator(lines[i + 1]) &&
          DOC_TABLE_SIGNAL_RE.test(header) && DOC_TABLE_DIRWIDTH_RE.test(header)) {
        var cells = splitTableRow(header).map(healthNormalize);
        var nameCol = -1;
        var dirCol = -1;
        var widthCol = -1;
        cells.forEach(function (cell, index) {
          if (nameCol < 0 && DOC_TABLE_SIGNAL_RE.test(cell)) nameCol = index;
          if (dirCol < 0 && /(方向|dir)/.test(cell)) dirCol = index;
          if (widthCol < 0 && /(位宽|宽度|width)/.test(cell)) widthCol = index;
        });
        if (nameCol >= 0 && (dirCol >= 0 || widthCol >= 0)) {
          for (var k = i + 2; k < j; k += 1) {
            var rowCells = splitTableRow(lines[k]);
            var name = healthPortName(rowCells[nameCol]);
            if (!name || name === '-' || name === '—') continue;
            rows.push({
              name: name,
              dir: dirCol >= 0 ? healthPortDirection(rowCells[dirCol]) : '',
              width: widthCol >= 0 ? healthPortWidth(rowCells[widthCol]) : null,
              line: k,
              headerLine: i
            });
          }
        }
      }
      i = j;
    }
    return rows;
  }

  /* 文档接口表 ⇄ RTL 端口的三组差异。input = { source, rtlFiles: [{ path, source }] }；
     没有 RTL 文本（或 RTL 里一个端口都没解析出来）→ 返回空数组，调用方不产生分组。 */
  function healthPortIssues(data) {
    var input = data || {};
    var source = String(input.source == null ? '' : input.source);
    if (!source) return [];
    var files = Array.isArray(input.rtlFiles) ? input.rtlFiles : [];
    if (!files.length) return [];
    var rtl = Object.create(null);
    files.forEach(function (file) {
      if (!file) return;
      var ports = healthRtlPorts(file.source);
      Object.keys(ports).forEach(function (name) {
        if (rtl[name]) return;
        ports[name].file = String(file.path == null ? '' : file.path);
        rtl[name] = ports[name];
      });
    });
    var rtlNames = Object.keys(rtl);
    if (!rtlNames.length) return [];
    var lines = Array.isArray(input.lines) ? input.lines : source.split('\n');
    var flags = Array.isArray(input.flags) ? input.flags : healthFenceFlags(lines);
    var docRows = healthPortDocRows(lines, flags);
    if (!docRows.length) return [];

    var items = [];
    var emitted = Object.create(null);
    function push(item) {
      var key = item.tag + '|' + item.text.split('：')[0];
      if (emitted[key]) return;
      emitted[key] = true;
      items.push(item);
    }
    function where(port) {
      var file = port.file || 'RTL';
      return file + ' 第 ' + ((port.line == null ? 0 : port.line) + 1) + ' 行';
    }
    function sizeText(width) {
      return width == null ? '位宽不可静态求值' : width + ' bit';
    }

    var seen = Object.create(null);
    docRows.forEach(function (row) {
      seen[row.name] = true;
      var port = rtl[row.name];
      if (!port) {
        push({
          tag: '端口未记录',
          section: '',
          line: row.line,
          text: row.name + '：文档接口表有，RTL 里找不到该端口声明'
        });
        return;
      }
      var rtlDir = healthPortDirection(port.dir);
      if (row.dir && rtlDir && row.dir !== rtlDir) {
        push({
          tag: '方向/位宽不一致',
          section: '',
          line: row.line,
          text: row.name + '：文档方向 ' + healthPortDirText(row.dir) + '，' +
            where(port) + ' 为 ' + healthPortDirText(rtlDir)
        });
        return;
      }
      if (row.width != null && port.width != null && row.width !== port.width) {
        push({
          tag: '方向/位宽不一致',
          section: '',
          line: row.line,
          text: row.name + '：文档位宽 ' + row.width + ' bit，' + where(port) +
            ' 为 ' + port.width + ' bit'
        });
      }
    });

    /* RTL 有、文档没记录：line 落到第一张接口表的表头（行号必填），RTL 侧行号与位宽写进 text。 */
    var headerLine = docRows[0].headerLine;
    rtlNames.forEach(function (name) {
      if (seen[name]) return;
      var port = rtl[name];
      push({
        tag: '端口缺失',
        section: '',
        line: headerLine,
        text: name + '：' + where(port) + ' 声明 ' +
          healthPortDirText(healthPortDirection(port.dir)) +
          '（' + sizeText(port.width) + '），文档接口表未记录'
      });
    });
    return items;
  }

  /* ===== v1.46.0 D.1-A：验证记录结构化（sf-validation/1）=====
     parseValidationRecords(source) 是纯函数：不访问 DOM / localStorage / 文件，不改输入，不抛异常。
     围栏口径与 healthFenceFlags 一致：0–3 空格 + ≥3 个 ` 或 ~；同字符、长度不小于开启长度、闭合行 info 为空。
     仅顶层 sf-validation 围栏被识别：取围栏内首个非空行 JSON.parse，schema 不符或坏 JSON 的围栏静默忽略。
     结构化记录：标题 `### YYYY-MM-DD HH:MM · 标签` 在围栏之前（向上找最近一个、不越过 ^#{1,2} 标题、跳过围栏内行），
     timestamp/label 以标题为准；找不到则 timestamp=''、label=''、line=metaLine。
     legacy：旧式「标题 + text 围栏」且其后没有相邻 sf-validation 围栏 → schema:'legacy'，metaLine:0。 */
  var VALIDATION_SCHEMA = 'sf-validation/1';
  var VALIDATION_HEADING_RE = /^### (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · (.+)$/;

  /* 一次扫描顶层围栏：flags[i] 标记该行是否位于围栏内/为围栏行；blocks 记录每个顶层围栏。 */
  function scanFenceBlocks(lines) {
    var flags = [];
    var blocks = [];
    var open = null;
    for (var i = 0; i < lines.length; i += 1) {
      var line = String(lines[i]);
      var match = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
      if (!open) {
        if (match) {
          var infoText = String(match[2] || '');
          open = { char: match[1].charAt(0), size: match[1].length, start: i, info: infoText };
          flags.push(true);
          continue;
        }
        flags.push(false);
        continue;
      }
      flags.push(true);
      if (match && match[1].charAt(0) === open.char &&
          match[1].length >= open.size && !String(match[2] || '').trim()) {
        blocks.push({
          line: open.start + 1,
          endLine: i + 1,
          closed: true,
          char: open.char,
          lang: String(open.info || '').trim() ? String(open.info).trim().split(/\s+/)[0] : '',
          openIndex: open.start,
          closeIndex: i
        });
        open = null;
      }
    }
    if (open) {
      blocks.push({
        line: open.start + 1,
        endLine: lines.length,
        closed: false,
        char: open.char,
        lang: String(open.info || '').trim() ? String(open.info).trim().split(/\s+/)[0] : '',
        openIndex: open.start,
        closeIndex: -1
      });
    }
    return { flags: flags, blocks: blocks };
  }

  function validationNormalizeExitCode(value) {
    return (typeof value === 'number' && isFinite(value) && Math.floor(value) === value) ? value : null;
  }

  function validationNormalizeDuration(value) {
    return (typeof value === 'number' && isFinite(value) && value >= 0) ? value : null;
  }

  function validationNormalizeTool(value) {
    if (typeof value !== 'string') return null;
    var text = value.trim();
    if (!text) return null;
    return text.length > 80 ? text.slice(0, 80) : text;
  }

  function validationNormalizeStatus(exitCode) {
    if (exitCode === null) return 'unverified';
    return exitCode === 0 ? 'passed' : 'failed';
  }

  function parseValidationRecords(source) {
    var text = source == null ? '' : String(source);
    var lines = text === '' ? [] : text.split('\n');
    var scanned = lines.length ? scanFenceBlocks(lines) : { flags: [], blocks: [] };
    var flags = scanned.flags;
    var blocks = scanned.blocks;
    var fenceByOpen = Object.create(null);
    blocks.forEach(function (block) { fenceByOpen[block.openIndex] = block; });

    /* 从 index 向上找最近一个 `### 时间 · 标签` 标题；跳过围栏内行，遇 ^#{1,2} 标题即止。 */
    function headingAbove(index) {
      for (var j = index - 1; j >= 0; j -= 1) {
        if (flags[j]) continue;
        var line = String(lines[j]);
        if (/^#{1,2}\s/.test(line)) return null;
        var m = line.match(VALIDATION_HEADING_RE);
        if (m) return { timestamp: m[1], label: String(m[2] || '').trim(), line: j + 1 };
      }
      return null;
    }

    var records = [];
    blocks.forEach(function (block) {
      if (block.lang !== 'sf-validation') return;
      var content = lines.slice(block.openIndex + 1, block.closed ? block.closeIndex : lines.length);
      var firstLine = '';
      for (var c = 0; c < content.length; c += 1) {
        if (String(content[c]).trim()) { firstLine = String(content[c]); break; }
      }
      if (!firstLine) return;
      var data;
      try { data = JSON.parse(firstLine); } catch (err) { return; }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      if (data.schema !== VALIDATION_SCHEMA) return;
      var heading = headingAbove(block.openIndex);
      var exitCode = validationNormalizeExitCode(data.exitCode);
      records.push({
        kind: 'validation',
        schema: VALIDATION_SCHEMA,
        timestamp: heading ? heading.timestamp : '',
        label: heading ? heading.label : '',
        shell: typeof data.shell === 'string' ? data.shell : '',
        lines: (typeof data.lines === 'number' && isFinite(data.lines) && data.lines >= 0) ? Math.floor(data.lines) : 0,
        tool: validationNormalizeTool(data.tool),
        toolVersion: validationNormalizeTool(data.toolVersion),
        exitCode: exitCode,
        durationMs: validationNormalizeDuration(data.durationMs),
        status: validationNormalizeStatus(exitCode),
        line: heading ? heading.line : block.line,
        metaLine: block.line
      });
    });

    /* legacy：旧式「标题 + text 围栏」；其后若紧邻（中间只隔空行）sf-validation 围栏则交给结构化分支，不再重复记。 */
    for (var i = 0; i < lines.length; i += 1) {
      if (flags[i]) continue;
      var m = String(lines[i]).match(VALIDATION_HEADING_RE);
      if (!m) continue;
      var j = i + 1;
      while (j < lines.length && !String(lines[j]).trim()) j += 1;
      if (j >= lines.length) continue;
      var block = fenceByOpen[j];
      if (!block || block.lang !== 'text') continue;
      if (block.closed) {
        var k = block.closeIndex + 1;
        while (k < lines.length && !String(lines[k]).trim()) k += 1;
        if (k < lines.length && fenceByOpen[k] && fenceByOpen[k].lang === 'sf-validation') continue;
      }
      var contentLines = lines.slice(block.openIndex + 1, block.closed ? block.closeIndex : lines.length);
      records.push({
        kind: 'validation',
        schema: 'legacy',
        timestamp: m[1],
        label: String(m[2] || '').trim(),
        shell: '',
        lines: contentLines.length,
        tool: null,
        toolVersion: null,
        exitCode: null,
        durationMs: null,
        status: 'unverified',
        line: i + 1,
        metaLine: 0
      });
    }

    records.sort(function (a, b) {
      return (a.line - b.line) || (a.metaLine - b.metaLine);
    });
    return records;
  }

  /* ===== v1.46.0 D.1-B：只读文档结构 JSON（sf-doc-structure/1）=====
     documentStructure(source, options) 纯函数、只读、每次新对象、不抛；O(n) 单次扫描 + 一次围栏扫描。
     键序：schema, schemaVersion, generatedAt, file, title, stats, headings, codeBlocks, records, images。 */
  function documentStructure(source, options) {
    var raw = source == null ? '' : String(source);
    var opts = (options && typeof options === 'object') ? options : {};
    var lines = raw === '' ? [] : raw.split('\n');
    var scanned = lines.length ? scanFenceBlocks(lines) : { flags: [], blocks: [] };
    var flags = scanned.flags;
    var headings = [];
    var images = [];
    var title = '';
    for (var i = 0; i < lines.length; i += 1) {
      if (flags[i]) continue;
      var line = String(lines[i]);
      var hm = line.match(/^(#{1,6})\s+(.*)$/);
      if (hm) {
        var headingText = String(hm[2] || '').trim();
        if (!title && hm[1].length === 1) title = headingText;
        headings.push({ level: hm[1].length, text: headingText, line: i + 1 });
      }
      var imgRe = /!\[[^\]]*\]\(\s*([^\s)]*)\s*(?:(?:"[^"]*"|'[^']*')\s*)?\)/g;
      var im;
      while ((im = imgRe.exec(line))) {
        if (!im[0].length) { imgRe.lastIndex += 1; continue; }
        images.push({ src: im[1], line: i + 1 });
        if (imgRe.lastIndex <= im.index) imgRe.lastIndex = im.index + 1;
      }
    }
    var codeBlocks = scanned.blocks.map(function (block) {
      return {
        lang: block.lang,
        fence: block.char,
        line: block.line,
        endLine: block.endLine,
        closed: !!block.closed
      };
    });
    var records = parseValidationRecords(raw);
    return {
      schema: 'sf-doc-structure/1',
      schemaVersion: 1,
      generatedAt: opts.generatedAt != null ? String(opts.generatedAt) : new Date().toISOString(),
      file: opts.file ? String(opts.file) : '',
      title: title,
      stats: {
        lines: raw === '' ? 0 : lines.length,
        chars: Array.from(raw).length,
        headings: headings.length,
        codeBlocks: codeBlocks.length,
        records: records.length,
        images: images.length
      },
      headings: headings,
      codeBlocks: codeBlocks,
      records: records,
      images: images
    };
  }

  /* ===== v1.46.0 D.1-C：术语 / 信号名一致性（文档体检第 9 类）=====
     规则存 SF.settings 的 sf-desk-term-rules（JSON 字符串）；纯函数只建议、不自动改正文。
     规范化口径：非对象 / schemaVersion!==1 / 字段类型不符 / 空串 / 坏 JSON → 空规则；不抛。 */
  var HEALTH_CONSISTENCY_GROUP = {
    key: 'consistency',
    title: '术语/信号名一致性',
    note: '规则存 SF.settings 的 sf-desk-term-rules（只建议，不自动改）'
  };
  var HEALTH_CONSISTENCY_MAX = 200;

  function healthStringArray(value) {
    if (!Array.isArray(value)) return false;
    for (var i = 0; i < value.length; i += 1) {
      if (typeof value[i] !== 'string') return false;
    }
    return true;
  }

  function termRulesShape(rules) {
    var obj = rules;
    if (typeof rules === 'string') {
      if (!rules.trim()) return null;
      try { obj = JSON.parse(rules); } catch (err) { return null; }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (obj.schemaVersion !== 1) return null;
    if (!healthStringArray(obj.flagWords) || !healthStringArray(obj.ignoreWords) ||
        !healthStringArray(obj.ignoreRegExpList)) return null;
    if (typeof obj.ignoreCase !== 'boolean') return null;
    return {
      schemaVersion: 1,
      flagWords: obj.flagWords.slice(),
      ignoreWords: obj.ignoreWords.slice(),
      ignoreRegExpList: obj.ignoreRegExpList.slice(),
      ignoreCase: obj.ignoreCase
    };
  }

  function normalizeTermRules(rules) {
    var shaped = termRulesShape(rules);
    if (shaped) return shaped;
    return { schemaVersion: 1, flagWords: [], ignoreWords: [], ignoreRegExpList: [], ignoreCase: false };
  }

  function isValidTermRules(rules) {
    return !!termRulesShape(rules);
  }

  function healthEscapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function healthConsistencyIssues(lines, flags, terms, rules) {
    var list = Array.isArray(lines) ? lines : [];
    var fenced = Array.isArray(flags) ? flags : [];
    var normalized = normalizeTermRules(rules);
    var ignoreCase = normalized.ignoreCase;
    var ignoreWords = Object.create(null);
    normalized.ignoreWords.forEach(function (word) { ignoreWords[word] = true; });
    var ignoreRes = [];
    normalized.ignoreRegExpList.forEach(function (src) {
      try { ignoreRes.push(new RegExp(src, 'g')); } catch (err) { /* 坏正则：忽略该条，其余照常 */ }
    });
    /* flagWords：按第一个 : 或 ： 拆 from / to；from 含 ASCII 字母数字时加词边界，否则按子串。 */
    var flagRes = [];
    normalized.flagWords.forEach(function (entry) {
      var sep = entry.search(/[:：]/);
      var from = (sep >= 0 ? entry.slice(0, sep) : entry).trim();
      var to = sep >= 0 ? entry.slice(sep + 1).trim() : '';
      if (!from) return;
      var pattern = /[A-Za-z0-9]/.test(from)
        ? '(?<![A-Za-z0-9_])' + healthEscapeRegExp(from) + '(?![A-Za-z0-9_])'
        : healthEscapeRegExp(from);
      try {
        flagRes.push({ re: new RegExp(pattern, ignoreCase ? 'gi' : 'g'), from: from, to: to });
      } catch (err) { /* 忽略该条 */ }
    });
    /* 术语大小写：canonical = term.en || term.name；仅 ASCII 标识符形态（首字符字母，长度 ≥2）参与。 */
    var termRes = [];
    (Array.isArray(terms) ? terms : []).forEach(function (term) {
      if (!term) return;
      var canonical = String(term.en || term.name || '').trim();
      if (canonical.length < 2 || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(canonical)) return;
      try {
        termRes.push({
          re: new RegExp('(?<![A-Za-z0-9_])' + healthEscapeRegExp(canonical) + '(?![A-Za-z0-9_])', 'gi'),
          canonical: canonical
        });
      } catch (err) { /* 忽略该条 */ }
    });

    var items = [];
    var seen = Object.create(null);
    var section = '';
    var currentLine = 0;
    var sectionText = '';
    var ignoreRanges = [];

    function isBlocked(start, end, hit) {
      if (ignoreWords[hit]) return true;
      for (var r = 0; r < ignoreRanges.length; r += 1) {
        if (start < ignoreRanges[r][1] && end > ignoreRanges[r][0]) return true;
      }
      return false;
    }

    function pushItem(tag, start, hit, text) {
      if (isBlocked(start, start + hit.length, hit)) return;
      var key = currentLine + '\u0000' + text;
      if (seen[key]) return;
      seen[key] = true;
      items.push({ tag: tag, section: sectionText, line: currentLine, text: text });
    }

    for (var i = 0; i < list.length; i += 1) {
      if (fenced[i]) continue;
      currentLine = i;
      var rawLine = String(list[i] == null ? '' : list[i]);
      var headingMatch = rawLine.match(/^(#{1,6})\s+(.*)$/);
      var body = healthStripInlineCode(rawLine);
      ignoreRanges = [];
      ignoreRes.forEach(function (re) {
        re.lastIndex = 0;
        var m;
        while ((m = re.exec(body))) {
          if (!m[0].length) { re.lastIndex += 1; continue; }
          ignoreRanges.push([m.index, m.index + m[0].length]);
          if (re.lastIndex <= m.index) re.lastIndex = m.index + 1;
        }
      });
      flagRes.forEach(function (rule) {
        rule.re.lastIndex = 0;
        var m;
        while ((m = rule.re.exec(body))) {
          if (!m[0].length) { rule.re.lastIndex += 1; continue; }
          pushItem('禁用词', m.index, m[0], rule.to
            ? '禁用词「' + rule.from + '」（建议：' + rule.to + '）'
            : '禁用词「' + rule.from + '」');
          if (rule.re.lastIndex <= m.index) rule.re.lastIndex = m.index + 1;
        }
      });
      termRes.forEach(function (rule) {
        rule.re.lastIndex = 0;
        var m;
        while ((m = rule.re.exec(body))) {
          if (!m[0].length) { rule.re.lastIndex += 1; continue; }
          if (m[0] !== rule.canonical) {
            pushItem('术语大小写', m.index, m[0],
              '术语写法「' + m[0] + '」→ 规范写法「' + rule.canonical + '」');
          }
          if (rule.re.lastIndex <= m.index) rule.re.lastIndex = m.index + 1;
        }
      });
      if (headingMatch) sectionText = String(headingMatch[2] || '').trim();
    }
    items.sort(function (a, b) { return a.line - b.line; });
    if (items.length > HEALTH_CONSISTENCY_MAX) items = items.slice(0, HEALTH_CONSISTENCY_MAX);
    return items;
  }

  function healthReportGroups(data) {
    var input = data || {};
    var source = String(input.source == null ? '' : input.source);
    var lines = source ? source.split('\n') : [];
    var flags = source ? healthFenceFlags(lines) : [];
    var scan = source ? scanReviewSource(source) : { refs: [], anchors: Object.create(null) };
    var figures = Array.isArray(input.figures) ? input.figures : (source ? parseFigures(source) : []);
    var figureIssues = healthFigureIssues(figures, scan);

    var brokenKeys = collectBrokenRefKeys(scan, input.brokenRefs, healthRegmapNames(lines));
    // 断链很多时，逐项回扫所有引用会形成平方开销。一次记录每个键首次出现的位置。
    var firstRef = new Map();
    if (brokenKeys.length) scan.refs.forEach(function (ref) {
      var key = ref.key.replace(/^#/, '');
      if (!firstRef.has(key)) firstRef.set(key, ref);
    });
    var refs = brokenKeys.map(function (key) {
      var meta = firstRef.get(key.replace(/^#/, ''));
      return {
        tag: '断链引用',
        section: meta && meta.section ? meta.section : '',
        line: meta && meta.line != null ? meta.line : null,
        text: '/ref{' + key + '}（未定义）'
      };
    });

    var tableIssues = [];
    if (Array.isArray(input.tableIssues)) {
      input.tableIssues.forEach(function (item) {
        if (!item) return;
        tableIssues.push({
          tag: '表格列数不齐',
          line: item.line == null ? null : item.line,
          text: '表头第 ' + ((item.headerLine || 0) + 1) + ' 行期望 ' + item.expected +
            ' 列，本行 ' + item.actual + ' 列'
        });
      });
    } else if (source) {
      healthTableIssues(lines, flags).forEach(function (item) {
        tableIssues.push({
          tag: '表格列数不齐',
          line: item.line,
          text: '表头第 ' + (item.headerLine + 1) + ' 行期望 ' + item.expected +
            ' 列，本行 ' + item.actual + ' 列'
        });
      });
    }

    var termIssues = [];
    if (Array.isArray(input.termIssues)) {
      input.termIssues.forEach(function (item) {
        if (!item) return;
        termIssues.push({
          tag: item.tag || (item.kind === 'alias' ? '别名冲突' : '术语未使用'),
          section: item.section || '',
          line: item.line == null ? null : item.line,
          text: String(item.text || item.name || '')
        });
      });
    } else {
      termIssues = healthTermIssues(lines, flags, input.terms);
    }

    /* 第 7 类（v1.32.0）：一次行遍历收集「声明了哪些 id」再比对正文内部链接。 */
    var linkIssues = [];
    if (source) {
      var declaredIds = healthDeclaredIds(lines, flags, healthHeadingIds(lines, flags));
      linkIssues = healthLinkIssues(lines, flags, declaredIds);
    }

    var buckets = {
      refs: refs,
      caption: figureIssues.missing,
      unused: figureIssues.unused,
      table: tableIssues,
      term: termIssues,
      asset: healthAssetIssues(input)
    };
    var groups = HEALTH_GROUP_DEFS.map(function (def) {
      var items = buckets[def.key] || [];
      return {
        key: def.key,
        title: def.title,
        note: def.note || '',
        items: items,
        skipped: def.key === 'asset' && !items.length && input.assetSkipReason ?
          String(input.assetSkipReason) : ''
      };
    });
    /* 第 7 类只在有命中时进 groups：与「空分组整节省略」同一口径，
       保证既有断言（tools/test-health-report.js:174 遍历 groups 要求每组恰好 1 条）
       在无内部链接问题的文档上仍是 6 组、6 个 `##`。 */
    if (linkIssues.length) {
      groups.push({
        key: HEALTH_LINK_GROUP.key,
        title: HEALTH_LINK_GROUP.title,
        note: HEALTH_LINK_GROUP.note,
        items: linkIssues,
        skipped: ''
      });
    }
    /* 第 8 类（v1.33.0 D.2）：接口表 ⇄ RTL 端口。计算完全由 input.rtlFiles 驱动 ——
       没有 RTL 输入时纯函数返回空数组、这里不产生分组，既有 6 组断言不破
       （tools/test-health-report.js:166-177）。正文写了 .v/.sv 却读不到 → 带 skipped 原因，
       与第 6 类「资源缺失」同口径，不静默。 */
    var portIssues = [];
    var portSkipReason = '';
    if (source && healthPortDocRows(lines, flags).length) {
      portIssues = healthPortIssues({
        source: source,
        rtlFiles: input.rtlFiles,
        lines: lines,
        flags: flags
      });
      if (!portIssues.length && input.rtlSkipReason) {
        portSkipReason = String(input.rtlSkipReason);
      }
    }
    if (portIssues.length || portSkipReason) {
      groups.push({
        key: HEALTH_PORT_GROUP.key,
        title: HEALTH_PORT_GROUP.title,
        note: HEALTH_PORT_GROUP.note,
        items: portIssues,
        skipped: portSkipReason
      });
    }

    /* 第 9 类（v1.46.0 D.1-C）：术语/信号名一致性。仅当调用方传入 consistencyRules 时参与；
       有命中才进 groups（与第 7 类同口径），无规则 / 无命中时既有 6 组断言不破。 */
    if (input.consistencyRules !== undefined && input.consistencyRules !== null) {
      var consistencyIssues = healthConsistencyIssues(lines, flags, input.terms, input.consistencyRules);
      if (consistencyIssues.length) {
        groups.push({
          key: HEALTH_CONSISTENCY_GROUP.key,
          title: HEALTH_CONSISTENCY_GROUP.title,
          note: HEALTH_CONSISTENCY_GROUP.note,
          items: consistencyIssues,
          skipped: ''
        });
      }
    }

    var sections = [];
    groups.forEach(function (group) {
      if (!group.items.length && !group.skipped) return;
      var head = '## ' + group.title + '（' +
        (group.skipped ? '已跳过' : group.items.length) + '）' +
        (group.note ? ' · ' + group.note : '');
      var rows = group.items.map(function (item) {
        var where = item.section ? '§' + item.section : '';
        if (!where && item.line != null) where = '第 ' + (item.line + 1) + ' 行';
        return '- [' + (item.tag || group.title) + '] ' +
          (where ? where + '：' : '') + item.text;
      });
      if (group.skipped) rows.push('- [' + group.title + '] 已跳过：' + group.skipped);
      sections.push(rows.length ? head + '\n\n' + rows.join('\n') : head);
    });

    return {
      groups: groups,
      markdown: sections.length ? sections.join('\n\n') + '\n' : ''
    };
  }

  function healthReportMarkdown(data) {
    return healthReportGroups(data).markdown;
  }

  return {
    render: render,
    renderAsync: renderAsync,
    renderRoot: renderRoot,
    ensureHeadingIds: ensureHeadingIds,
    headingSourceText: headingSourceText,
    sourceHeadings: sourceHeadings,
    toMarkdown: toMarkdown,
    expandAlerts: expandAlerts,
    unwrapMarks: unwrapMarks,
    unwrapTerms: unwrapTerms,
    parseAnnexes: parseAnnexes,
    parseReferences: parseReferences,
    parseFigures: parseFigures,
    tableToCsv: tableToCsv,
    csvToTable: csvToTable,
    rowsToTable: rowsToTable,
    figureListMarkdown: figureListMarkdown,
    reviewListMarkdown: reviewListMarkdown,
    healthReportMarkdown: healthReportMarkdown,
    healthReportGroups: healthReportGroups,
    /* v1.32.0 D.1：第 7 类内部链接失配的纯函数（回归脚本可直接调，不重复实现） */
    healthLinkIssues: healthLinkIssues,
    healthHeadingIds: healthHeadingIds,
    healthDeclaredIds: healthDeclaredIds,
    HEALTH_LINK_GROUP: HEALTH_LINK_GROUP,
    /* v1.33.0 D.2：第 8 类接口表 ⇄ RTL 端口的纯函数（回归脚本可直接调，不重复实现） */
    healthRtlPorts: healthRtlPorts,
    healthPortIssues: healthPortIssues,
    HEALTH_PORT_GROUP: HEALTH_PORT_GROUP,
    /* v1.46.0 D.1-A/B/C：验证记录解析、只读文档结构 JSON、术语/信号名一致性 */
    parseValidationRecords: parseValidationRecords,
    documentStructure: documentStructure,
    healthConsistencyIssues: healthConsistencyIssues,
    normalizeTermRules: normalizeTermRules,
    isValidTermRules: isValidTermRules,
    HEALTH_CONSISTENCY_GROUP: HEALTH_CONSISTENCY_GROUP,
    numberFigures: numberFigures,
    figureRefMap: collectFigureRefs,
    referenceAtom: referenceAtom,
    captionKey: captionKey,
    buildFigures: buildFigures,
    formatTables: formatTables,
    slugify: slugify
  };
})();
