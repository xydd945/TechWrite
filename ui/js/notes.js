/* Dynamic nodes: inline [[d:id|selected text]] markers + a hidden note block at EOF.
   Keeping notes in the Markdown source means one file restores the full document. */
window.SF = window.SF || {};
window.SF.notes = (function () {
  'use strict';

  var SF = window.SF;
  var BLOCK_RE = /<!--\s*sf-notes\s*([\s\S]*?)-->/g;
  var MARKER_RE = /\[\[d:([A-Za-z0-9_-]+)\|([^\]]*)\]\]/g;

  function escapeAttr(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function splitNoteBlock(source) {
    var text = String(source || '');
    var notes = {};
    text = text.replace(BLOCK_RE, function (all, body) {
      try {
        var parsed = JSON.parse(String(body || '').trim());
        if (parsed && typeof parsed === 'object') {
          Object.keys(parsed).forEach(function (key) {
            if (typeof parsed[key] === 'string') notes[key] = parsed[key];
          });
        }
      } catch (e) { /* ignore a malformed tail block */ }
      return '';
    });
    return { markdown: text.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim(), notes: notes };
  }

  function eachLine(source, callback) {
    var lines = String(source || '').split('\n');
    var fence = false;
    var fenceChar = '';
    lines.forEach(function (line, index) {
      var head = line.match(/^\s*(```+|~~~+)/);
      if (head) {
        var ch = head[1].charAt(0);
        if (!fence) { fence = true; fenceChar = ch; }
        else if (ch === fenceChar) { fence = false; fenceChar = ''; }
        return;
      }
      if (fence) return;
      callback(line, index);
    });
  }

  function marker(id, text) {
    return '[[d:' + id + '|' + String(text || '').replace(/[|\]]/g, ' ').replace(/\s+/g, ' ').trim() + ']]';
  }

  function preprocessMarkdown(source) {
    var split = splitNoteBlock(source);
    var text = split.markdown;
    if (text.indexOf('[[d:') < 0 && !Object.keys(split.notes).length) return text;
    var lines = text.split('\n');
    var fence = false;
    var fenceChar = '';
    for (var i = 0; i < lines.length; i++) {
      var head = lines[i].match(/^\s*(```+|~~~+)/);
      if (head) {
        var ch = head[1].charAt(0);
        if (!fence) { fence = true; fenceChar = ch; }
        else if (ch === fenceChar) { fence = false; fenceChar = ''; }
        continue;
      }
      if (fence) continue;
      if (lines[i].indexOf('[[d:') < 0) continue;
      lines[i] = lines[i].replace(MARKER_RE, function (all, id, selected) {
        var note = split.notes[id];
        if (typeof note !== 'string') note = split.notes['d:' + id] || '';
        return '<mark class="annot annot-note sf-dynamic" data-annot-id="' + escapeAttr('d:' + id) + '"' +
          ' data-dynamic-id="' + escapeAttr(id) + '" data-dynamic="1" data-note="' + escapeAttr(note) + '">' +
          escapeAttr(selected) + '</mark>';
      });
    }
    return lines.join('\n');
  }

  function appendBlock(markdown, list) {
    var text = String(markdown || '').replace(BLOCK_RE, '').replace(/\n{3,}/g, '\n\n').trim();
    var notes = {};
    (list || []).forEach(function (a) {
      if (!a || a.type !== 'note' || !a.note) return;
      var id = String(a.id || '').replace(/^d:/, '');
      if (id) notes[id] = String(a.note);
    });
    var keys = Object.keys(notes);
    if (!keys.length) return text ? text + '\n' : '';
    var json = JSON.stringify(notes).replace(/--/g, '\\u002d\\u002d');
    return text + '\n\n<!-- sf-notes\n' + json + '\n-->\n';
  }

  function hasInline(source) {
    return String(source || '').indexOf('[[d:') >= 0;
  }

  function fromDom(root) {
    var out = [];
    var seen = Object.create(null);
    if (!root || !root.querySelectorAll) return out;
    Array.prototype.forEach.call(root.querySelectorAll('mark.annot-note[data-annot-id]'), function (mark) {
      var id = mark.getAttribute('data-annot-id');
      if (!id || seen[id]) return;
      seen[id] = true;
      out.push({ id: id, type: 'note', note: mark.getAttribute('data-note') || '' });
    });
    return out;
  }

  return {
    splitNoteBlock: splitNoteBlock,
    preprocessMarkdown: preprocessMarkdown,
    appendBlock: appendBlock,
    marker: marker,
    hasInline: hasInline,
    fromDom: fromDom
  };
})();
