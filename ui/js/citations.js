/* 文内引用（citation）：选中文字后挂一条参考文献，正文右上角生成上标编号。
   设计参考 Zotero / Pandoc citeproc 的「文献库 + 引用标记」分离模型：
   - 文献库（library）是条目全集，随文档存放在同名 .refs.json 里，可导入导出；
   - 正文里只放轻量标记 [[cite:key]]，渲染成 <sup class="sf-cite">；
   - 正文尾部「参考文献」只列被引用的条目，按正文首次出现顺序编号；
   - 删除正文标记不会删除文献条目（条目仍在库中「未引用」分组）。 */
window.SF = window.SF || {};
window.SF.citations = (function () {
  'use strict';

  var SF = window.SF;
  var FENCE_RE = /^\s*(```+|~~~+)/;
  var MARKER_RE = /\[\[cite:([^\]\s]+)\]\]/g;
  var REF_HEADING_RE = /^##\s+(?:参考文献|References)\s*$/i;

  function cleanKey(value) {
    return String(value || '').replace(/[^A-Za-z0-9_\-\u3400-\u9fff]/g, '').slice(0, 40);
  }

  function marker(key) {
    return '[[cite:' + cleanKey(key) + ']]';
  }

  /* 逐行扫描，跳过围栏代码块；同一行内跳过行内代码。 */
  function eachLine(source, callback) {
    var lines = String(source || '').split('\n');
    var fence = false;
    var fenceChar = '';
    for (var i = 0; i < lines.length; i++) {
      var head = lines[i].match(FENCE_RE);
      if (head) {
        var ch = head[1].charAt(0);
        if (!fence) { fence = true; fenceChar = ch; }
        else if (ch === fenceChar) { fence = false; fenceChar = ''; }
        continue;
      }
      if (fence) continue;
      callback(lines[i], i);
    }
  }

  /* 返回正文中所有引用：{ key, line, index }，index 是同 key 的第几次出现。 */
  function parseCitations(source) {
    var found = [];
    var counters = Object.create(null);
    eachLine(source, function (line, lineNo) {
      var parts = line.split(/(`+[^`]*`+)/);
      for (var p = 0; p < parts.length; p += 2) {
        MARKER_RE.lastIndex = 0;
        var match;
        while ((match = MARKER_RE.exec(parts[p]))) {
          var key = cleanKey(match[1]);
          if (!key) continue;
          found.push({
            key: key,
            line: lineNo,
            index: counters[key] || 0,
            at: match.index
          });
          counters[key] = (counters[key] || 0) + 1;
        }
      }
    });
    return found;
  }

  /* 引用顺序：按正文首次出现排列的 key 列表。 */
  function citationOrder(source) {
    var seen = Object.create(null);
    var order = [];
    parseCitations(source).forEach(function (cite) {
      if (!seen[cite.key]) { seen[cite.key] = true; order.push(cite.key); }
    });
    return order;
  }

  /* 编号 = 正文首次出现的顺序（1 起），未被引用的条目没有编号。
     这是派生值，渲染时实时计算，正文改动后编号自动跟随，无需改写文件。 */
  function numbering(source) {
    var map = Object.create(null);
    citationOrder(source).forEach(function (key, i) { map[key] = i + 1; });
    return map;
  }

  function citeSpan(key, number) {
    var no = number || '';
    return '<sup class="sf-cite" data-cite-key="' + SF.escapeHtml(cleanKey(key)) + '"' +
      ' data-cite-no="' + SF.escapeHtml(String(no)) + '">[' + SF.escapeHtml(String(no || '?')) + ']</sup>';
  }

  /* 渲染前替换标记为 <sup>，编号按正文出现顺序解析。 */
  function preprocessMarkdown(source) {
    var text = String(source || '');
    if (text.indexOf('[[cite:') < 0) return text;
    var numbers = numbering(text);
    var lines = text.split('\n');
    var fence = false;
    var fenceChar = '';
    for (var i = 0; i < lines.length; i++) {
      var head = lines[i].match(FENCE_RE);
      if (head) {
        var ch = head[1].charAt(0);
        if (!fence) { fence = true; fenceChar = ch; }
        else if (ch === fenceChar) { fence = false; fenceChar = ''; }
        continue;
      }
      if (fence || lines[i].indexOf('[[cite:') < 0) continue;
      var parts = lines[i].split(/(`+[^`]*`+)/);
      for (var p = 0; p < parts.length; p += 2) {
        parts[p] = parts[p].replace(MARKER_RE, function (whole, rawKey) {
          var key = cleanKey(rawKey);
          if (!key) return '';
          return citeSpan(key, numbers[key]);
        });
      }
      lines[i] = parts.join('');
    }
    return lines.join('\n');
  }

  /* 把正文里的每个 [[cite:old]] 按 fn 映射为新标记（跳过代码块与行内代码）。 */
  function rewriteMarkers(source, fn) {
    var lines = String(source || '').split('\n');
    var fence = false;
    var fenceChar = '';
    for (var i = 0; i < lines.length; i++) {
      var head = lines[i].match(FENCE_RE);
      if (head) {
        var ch = head[1].charAt(0);
        if (!fence) { fence = true; fenceChar = ch; }
        else if (ch === fenceChar) { fence = false; fenceChar = ''; }
        continue;
      }
      if (fence || lines[i].indexOf('[[cite:') < 0) continue;
      var parts = lines[i].split(/(`+[^`]*`+)/);
      for (var p = 0; p < parts.length; p += 2) {
        parts[p] = parts[p].replace(MARKER_RE, function (whole, rawKey) {
          var key = cleanKey(rawKey);
          if (!key) return '';
          var next = fn(key);
          return next ? marker(next) : '';
        });
      }
      lines[i] = parts.join('');
    }
    return lines.join('\n');
  }

  /* 取出现有「参考文献」小节的完整行（含标题），用于判断是否需要重写，避免无谓改动空白。 */
  function tailBlock(markdown) {
    var lines = String(markdown || '').split('\n');
    var start = -1;
    var fence = false;
    for (var i = 0; i < lines.length; i++) {
      if (FENCE_RE.test(lines[i])) { fence = !fence; continue; }
      if (!fence && REF_HEADING_RE.test(lines[i])) start = i;
    }
    if (start < 0) return [];
    var end = lines.length;
    fence = false;
    for (var j = start + 1; j < lines.length; j++) {
      if (FENCE_RE.test(lines[j])) { fence = !fence; continue; }
      if (!fence && /^#{1,6}\s+/.test(lines[j])) { end = j; break; }
    }
    var block = lines.slice(start, end);
    while (block.length && block[block.length - 1].trim() === '') block.pop();
    return block;
  }

  /* 只有「纯列表」形式的参考文献小节才由程序托管（可以重排、裁剪）。
     含表格或正文段落的小节视为手工维护，程序一律不改写，避免覆盖用户原有内容。 */
  function tailIsManaged(markdown) {
    var block = tailBlock(markdown);
    for (var i = 1; i < block.length; i++) {
      var line = block[i];
      if (!line.trim()) continue;
      if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) continue;
      return false;
    }
    return true;
  }

  /* 生成文末「参考文献」小节的行（只含被引用条目，已按引用顺序编号）。 */
  function buildTail(cited) {
    if (!cited || !cited.length) return [];
    var out = ['## 参考文献', ''];
    cited.forEach(function (entry) {
      out.push('- [' + entry.key + '] ' + String(entry.text || '').replace(/\s+/g, ' ').trim());
    });
    return out;
  }

  /* 用给定小节替换文档末尾的「参考文献」段；小节为空则整段删除。 */
  function replaceTailSection(markdown, block) {
    var lines = String(markdown || '').split('\n');
    var start = -1;
    var fence = false;
    for (var i = 0; i < lines.length; i++) {
      if (FENCE_RE.test(lines[i])) { fence = !fence; continue; }
      if (!fence && REF_HEADING_RE.test(lines[i])) start = i;
    }
    if (start < 0) {
      if (!block.length) return markdown;
      var base = String(markdown || '').replace(/\s+$/, '');
      return (base ? base + '\n\n' : '') + block.join('\n') + '\n';
    }
    var end = lines.length;
    fence = false;
    for (var j = start + 1; j < lines.length; j++) {
      if (FENCE_RE.test(lines[j])) { fence = !fence; continue; }
      if (!fence && /^#{1,6}\s+/.test(lines[j])) { end = j; break; }
    }
    var before = lines.slice(0, start);
    while (before.length && before[before.length - 1].trim() === '') before.pop();
    var after = lines.slice(end);
    while (after.length && after[0].trim() === '') after.shift();
    var out = before.slice();
    if (block.length) {
      if (out.length) out.push('');
      out = out.concat(block);
    }
    if (after.length) {
      if (out.length) out.push('');
      out = out.concat(after);
    }
    var text = out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
    return text ? text + '\n' : '';
  }

  function normalizeEntries(entries) {
    var list = [];
    (entries || []).forEach(function (entry) {
      var key = cleanKey(entry && entry.key);
      var text = String((entry && entry.text) || '').replace(/\s+/g, ' ').trim();
      if (!key) return;
      list.push({ key: key, text: text });
    });
    return list;
  }

  /* 规范化：正文标记与文末条目按引用顺序重排编号，未引用条目从正文尾部移除。
     返回 { markdown, entries, keyMap, citedCount }，entries 含已引用（1..K）与未引用（K+1..）。
     这是唯一会改动 Markdown 的引用操作，只在「插入/删除引用」「手动更新」「打开文档」时调用。
     孤立引用（有标记但没有条目）只保留标记、不编造条目文本，避免把占位内容写进用户文件。 */
  function normalize(source, entries) {
    var md = String(source || '');
    var lib = normalizeEntries(entries);
    var byKey = Object.create(null);
    lib.forEach(function (entry) { byKey[entry.key] = entry.text; });

    /* 旧文档的条目可能还写在正文尾部，作为文本兜底来源。 */
    var tailText = Object.create(null);
    SF.markdown.parseReferences(md).entries.forEach(function (entry) {
      var key = cleanKey(entry.key);
      if (key && tailText[key] == null) tailText[key] = entry.text;
    });

    var order = citationOrder(md);
    var keyMap = Object.create(null);
    order.forEach(function (key, i) { keyMap[key] = String(i + 1); });

    var nextMd = rewriteMarkers(md, function (key) { return keyMap[key] || key; });

    var cited = [];
    order.forEach(function (key) {
      var text = byKey[key];
      if (text == null) text = tailText[key];
      if (text == null) return;
      cited.push({ key: keyMap[key], text: text });
    });

    var used = Object.create(null);
    cited.forEach(function (entry) { used[entry.key] = true; });
    var seq = order.length;
    var uncited = [];
    lib.forEach(function (entry) {
      if (keyMap[entry.key]) return;
      var key = entry.key;
      if (!key || used[key]) {
        do { seq += 1; key = String(seq); } while (used[key]);
      }
      used[key] = true;
      uncited.push({ key: key, text: entry.text });
    });

    /* 手工维护的小节（表格 / 段落）不参与自动重排，保持原样。 */
    if (!tailIsManaged(nextMd)) {
      return {
        markdown: nextMd,
        entries: cited.concat(uncited),
        keyMap: keyMap,
        citedCount: cited.length
      };
    }
    var block = buildTail(cited);
    var existing = tailBlock(nextMd);
    var same = existing.length === block.length && existing.every(function (line, i) {
      return line === block[i];
    });
    return {
      markdown: same ? nextMd : replaceTailSection(nextMd, block),
      entries: cited.concat(uncited),
      keyMap: keyMap,
      citedCount: cited.length
    };
  }

  /* 在 Markdown 中追加 / 更新一条参考文献，返回新的 Markdown（旧接口，保留兼容）。 */
  function appendEntry(source, key, text) {
    var md = String(source || '');
    var parsed = SF.markdown.parseReferences(md);
    var cleanK = cleanKey(key);
    var body = String(text || '').replace(/\s+/g, ' ').trim();
    var line = '- [' + cleanK + '] ' + body;
    if (parsed.start < 0) {
      return md.replace(/\s+$/, '') + '\n\n## 参考文献\n\n' + line + '\n';
    }
    var lines = md.split('\n');
    if (parsed.entries.length) {
      var existing = null;
      parsed.entries.forEach(function (entry) {
        if (cleanKey(entry.key) === cleanK) existing = entry;
      });
      if (existing) {
        lines[existing.line] = line;
        return lines.join('\n');
      }
      var last = parsed.entries[parsed.entries.length - 1];
      lines.splice(last.line + 1, 0, line);
      return lines.join('\n');
    }
    lines.splice(parsed.start + 1, 0, '', line);
    return lines.join('\n');
  }

  /* 文献库中下一个可用编号（用于新建条目时的默认 key）。 */
  function nextKeyFrom(entries) {
    var max = 0;
    (entries || []).forEach(function (entry) {
      var n = parseInt(entry && entry.key, 10);
      if (isFinite(n) && n > max) max = n;
    });
    return String(max + 1);
  }

  function nextKey(markdown) {
    var entries = SF.markdown.parseReferences(markdown).entries;
    return nextKeyFrom(entries.map(function (entry) { return { key: entry.key }; }));
  }

  /* 从 Markdown 中移除第 nth 个指定 key 的引用标记。 */
  function removeMarker(source, key, nth) {
    var md = String(source || '');
    var target = cleanKey(key);
    var seen = -1;
    var lines = md.split('\n');
    var fence = false;
    var fenceChar = '';
    for (var i = 0; i < lines.length; i++) {
      var head = lines[i].match(FENCE_RE);
      if (head) {
        var ch = head[1].charAt(0);
        if (!fence) { fence = true; fenceChar = ch; }
        else if (ch === fenceChar) { fence = false; fenceChar = ''; }
        continue;
      }
      if (fence) continue;
      var parts = lines[i].split(/(`+[^`]*`+)/);
      for (var p = 0; p < parts.length; p += 2) {
        if (parts[p].indexOf('[[cite:') < 0) continue;
        parts[p] = parts[p].replace(MARKER_RE, function (whole, rawKey) {
          if (cleanKey(rawKey) !== target) return whole;
          seen += 1;
          return seen === nth ? '' : whole;
        });
      }
      lines[i] = parts.join('');
    }
    return lines.join('\n');
  }

  /* 移除整条文献的正文标记（跳过代码块；条目本身由文献库管理）。 */
  function removeEntry(source, key) {
    var target = cleanKey(key);
    var md = rewriteMarkers(source, function (k) { return k === target ? '' : k; });
    return md.replace(/\n{3,}/g, '\n\n');
  }

  /* 计算正文中第 nth 个引用在纯文本里的字符偏移，用于源码视图定位。 */
  function occurrenceOffset(source, key, nth) {
    var target = cleanKey(key);
    var md = String(source || '');
    var lines = md.split('\n');
    var fence = false;
    var fenceChar = '';
    var lineStarts = [0];
    for (var s = 1; s < lines.length; s++) lineStarts.push(lineStarts[s - 1] + lines[s - 1].length + 1);
    var seen = -1;
    for (var i = 0; i < lines.length; i++) {
      var head = lines[i].match(FENCE_RE);
      if (head) {
        var ch = head[1].charAt(0);
        if (!fence) { fence = true; fenceChar = ch; }
        else if (ch === fenceChar) { fence = false; fenceChar = ''; }
        continue;
      }
      if (fence) continue;
      MARKER_RE.lastIndex = 0;
      var match;
      while ((match = MARKER_RE.exec(lines[i]))) {
        if (cleanKey(match[1]) !== target) continue;
        seen += 1;
        if (seen === nth) return lineStarts[i] + match.index;
      }
    }
    return -1;
  }

  /* ---------- 文献库导入 / 导出（兼容 EndNote 常用的 RIS / BibTeX / JSON） ---------- */

  function pick(obj, names) {
    for (var i = 0; i < names.length; i++) {
      if (obj[names[i]] != null && String(obj[names[i]]).trim()) return String(obj[names[i]]).trim();
    }
    return '';
  }

  function composeText(parts) {
    var list = parts.filter(Boolean).map(function (part) {
      return String(part).replace(/\.$/, '');
    });
    if (!list.length) return '';
    /* 多字段按「作者. 标题. 来源, 年.」拼接；单字段保持原文，避免导入导出反复加句点。 */
    return list.join('. ') + (list.length > 1 ? '.' : '');
  }

  function risRecords(text) {
    var records = [];
    var current = null;
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var m = line.match(/^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/);
      if (!m) return;
      var tag = m[1];
      var value = m[2].trim();
      if (tag === 'TY') { current = { AU: [] }; records.push(current); return; }
      if (!current) return;
      if (tag === 'ER') { current = null; return; }
      if (tag === 'AU' || tag === 'A1') current.AU.push(value);
      else current[tag] = value;
    });
    return records;
  }

  function parseRis(text) {
    return risRecords(text).map(function (record) {
      var authors = (record.AU || []).join(', ');
      var title = pick(record, ['TI', 'T1']);
      var source = pick(record, ['JO', 'JF', 'T2', 'JA', 'PB']);
      var year = pick(record, ['PY', 'Y1', 'DA']);
      var text2 = composeText([
        authors,
        title,
        source && year ? source + ', ' + year : (source || year)
      ]);
      return { key: '', text: text2 || title };
    }).filter(function (entry) { return entry.text; });
  }

  function toRis(entries) {
    var out = [];
    (entries || []).forEach(function (entry) {
      out.push('TY  - GEN');
      out.push('TI  - ' + String(entry.text || '').replace(/\s+/g, ' ').trim());
      out.push('ER  - ');
      out.push('');
    });
    return out.join('\n');
  }

  function parseBibtex(text) {
    var raw = String(text || '');
    var found = [];
    var index = 0;
    while (index < raw.length) {
      var at = raw.indexOf('@', index);
      if (at < 0) break;
      var open = raw.indexOf('{', at);
      if (open < 0) break;
      var depth = 0;
      var end = -1;
      for (var i = open; i < raw.length; i++) {
        var ch = raw.charAt(i);
        if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) { end = i; break; }
        }
      }
      if (end < 0) break;
      var body = raw.slice(open + 1, end);
      var fields = {};
      var re = /([A-Za-z\-]+)\s*=\s*(\{[^{}]*\}|"[^"]*"|[^,\n]+)/g;
      var m;
      while ((m = re.exec(body))) {
        fields[m[1].toLowerCase()] = m[2].replace(/^[{"']|[}"']$/g, '').replace(/[{}]/g, '').trim();
      }
      var authors = (fields.author || '').replace(/\s+and\s+/gi, ', ');
      var text2 = composeText([
        authors,
        fields.title,
        fields.journal && fields.year ? fields.journal + ', ' + fields.year
          : (fields.journal || fields.booktitle || fields.publisher || fields.year)
      ]);
      if (text2) found.push({ key: '', text: text2 });
      index = end + 1;
    }
    return found;
  }

  function toBibtex(entries) {
    return (entries || []).map(function (entry, i) {
      var suffix = String(entry.key || (i + 1)).replace(/[^\w\-:.]/g, '') || String(i + 1);
      var title = String(entry.text || '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
      return '@misc{ref' + suffix + ',\n  title = {' + title + '}\n}';
    }).join('\n\n') + '\n';
  }

  /* 自动识别 JSON / BibTeX / RIS。 */
  function parseLibrary(text) {
    var raw = String(text || '').trim();
    if (!raw) return [];
    if (raw.charAt(0) === '{' || raw.charAt(0) === '[') {
      try {
        var data = JSON.parse(raw);
        var list = Array.isArray(data) ? data : ((data && data.entries) || []);
        var parsed = list.map(function (entry) {
          return {
            key: entry && entry.key != null ? String(entry.key) : '',
            text: String((entry && entry.text) || '').replace(/\s+/g, ' ').trim()
          };
        }).filter(function (entry) { return entry.text; });
        if (parsed.length || raw.charAt(0) === '[') return parsed;
      } catch (e) { /* 继续按 RIS 解析 */ }
    }
    if (/^@\w+\s*\{/m.test(raw)) return parseBibtex(raw);
    return parseRis(raw);
  }

  function serializeLibrary(entries) {
    return JSON.stringify({
      version: 1,
      entries: (entries || []).map(function (entry) {
        return { key: String(entry.key || ''), text: String(entry.text || '').trim() };
      })
    }, null, 2) + '\n';
  }

  return {
    cleanKey: cleanKey,
    marker: marker,
    citeSpan: citeSpan,
    parseCitations: parseCitations,
    citationOrder: citationOrder,
    numbering: numbering,
    preprocessMarkdown: preprocessMarkdown,
    normalize: normalize,
    appendEntry: appendEntry,
    nextKey: nextKey,
    nextKeyFrom: nextKeyFrom,
    removeMarker: removeMarker,
    removeEntry: removeEntry,
    occurrenceOffset: occurrenceOffset,
    parseLibrary: parseLibrary,
    serializeLibrary: serializeLibrary,
    parseRis: parseRis,
    toRis: toRis,
    parseBibtex: parseBibtex,
    toBibtex: toBibtex
  };
})();
