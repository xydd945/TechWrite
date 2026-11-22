/* 文内引用（citation）：选中文字后挂一条参考文献，正文右上角生成上标编号。
   设计参考 Zotero / Pandoc citeproc 的「文献库 + 引用标记」分离模型：
   - 参考文献条目只存在于文末「参考文献」小节，是全库；
   - 正文里只放轻量标记 [[cite:key]]，渲染成 <sup class="sf-cite">，删除正文标记不会删除条目。 */
window.SF = window.SF || {};
window.SF.citations = (function () {
  'use strict';

  var SF = window.SF;
  var FENCE_RE = /^\s*(```+|~~~+)/;
  var MARKER_RE = /\[\[cite:([^\]\s]+)\]\]/g;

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

  /* 引用编号 = 参考文献条目顺序（新增条目追加在文末，因此编号稳定不回退）。 */
  function numbering(source) {
    var entries = SF.markdown.parseReferences(source).entries;
    var map = Object.create(null);
    entries.forEach(function (entry, i) { map[cleanKey(entry.key)] = i + 1; });
    return map;
  }

  function citeSpan(key, number) {
    var no = number || '';
    return '<sup class="sf-cite" data-cite-key="' + SF.escapeHtml(cleanKey(key)) + '"' +
      ' data-cite-no="' + SF.escapeHtml(String(no)) + '">[' + SF.escapeHtml(String(no || '?')) + ']</sup>';
  }

  /* 渲染前替换标记为 <sup>，编号按参考文献顺序解析。 */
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

  /* 在 Markdown 中追加 / 更新一条参考文献，返回新的 Markdown。 */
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

  function nextKey(markdown) {
    var entries = SF.markdown.parseReferences(markdown).entries;
    var max = 0;
    entries.forEach(function (entry) {
      var n = parseInt(entry.key, 10);
      if (isFinite(n) && n > max) max = n;
    });
    return String(max + 1);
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

  /* 移除整条文献：条目 + 全部引用标记。 */
  function removeEntry(source, key) {
    var target = cleanKey(key);
    var md = String(source || '');
    var parsed = SF.markdown.parseReferences(md);
    var lines = md.split('\n');
    for (var i = parsed.entries.length - 1; i >= 0; i--) {
      if (cleanKey(parsed.entries[i].key) === target) lines.splice(parsed.entries[i].line, 1);
    }
    md = lines.join('\n');
    md = md.replace(MARKER_RE, function (whole, rawKey) {
      return cleanKey(rawKey) === target ? '' : whole;
    });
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

  return {
    cleanKey: cleanKey,
    marker: marker,
    citeSpan: citeSpan,
    parseCitations: parseCitations,
    numbering: numbering,
    preprocessMarkdown: preprocessMarkdown,
    appendEntry: appendEntry,
    nextKey: nextKey,
    removeMarker: removeMarker,
    removeEntry: removeEntry,
    occurrenceOffset: occurrenceOffset
  };
})();
