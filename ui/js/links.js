/* Anchors and internal links: markdown markers, DOM helpers, hover/click. */
window.SF = window.SF || {};
window.SF.links = (function () {
  'use strict';

  var SF = window.SF;
  var MARKER_RE = /\[\[(anchor|n):([A-Za-z0-9_-]+)\|([^\]]*)\]\]/g;
  var BLOCK = 'p,li,td,th,h1,h2,h3,h4,h5,h6,figcaption,div.note,div.term,blockquote';

  function cleanLabel(value, max) {
    var text = String(value || '').replace(/\s+/g, ' ').replace(/[|\]]/g, ' ').trim();
    var limit = max || 80;
    if (text.length > limit) text = text.slice(0, limit - 1) + '…';
    return text || '节点';
  }

  function newAnchorId() {
    return 'sf-a-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function anchorSpan(id, label) {
    return '<a class="sf-anchor" id="' + SF.escapeHtml(id) + '"' +
      ' data-anchor-id="' + SF.escapeHtml(id) + '"' +
      ' data-anchor-label="' + SF.escapeHtml(label || '') + '"' +
      ' contenteditable="false"></a>';
  }

  function marker(id, label) {
    return '[[n:' + id + '|' + cleanLabel(label, 120) + ']]';
  }

  /* 锚点（零宽跳转目标）与静态节点是两种标记：锚点必须写回 `[[anchor:…]]`，
     写成 `[[n:…]]` 会在下次渲染时把 label 显示成正文。 */
  function anchorMarker(id, label) {
    return '[[anchor:' + id + '|' + cleanLabel(label, 120) + ']]';
  }

  function staticSpan(id, label) {
    return '<a class="sf-anchor sf-static" id="' + SF.escapeHtml(id) + '"' +
      ' data-anchor-id="' + SF.escapeHtml(id) + '"' +
      ' data-anchor-label="' + SF.escapeHtml(label || '') + '"' +
      ' contenteditable="false">' + SF.escapeHtml(label || id) + '</a>';
  }

  /* ---------- markdown preprocess / parse ---------- */
  function replaceInLine(line) {
    var parts = line.split(/(`+[^`]*`+)/);
    for (var i = 0; i < parts.length; i += 2) {
      parts[i] = parts[i].replace(MARKER_RE, function (match, kind, id, label) {
        return kind === 'n' ? staticSpan(id, label) : anchorSpan(id, label);
      });
    }
    return parts.join('');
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

  function preprocessMarkdown(source) {
    var text = String(source || '');
    if (text.indexOf('[[anchor:') < 0 && text.indexOf('[[n:') < 0) return text;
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
      if (lines[i].indexOf('[[anchor:') >= 0 || lines[i].indexOf('[[n:') >= 0) lines[i] = replaceInLine(lines[i]);
    }
    return lines.join('\n');
  }

  function parseAnchors(source) {
    var anchors = [];
    var seen = Object.create(null);
    eachLine(source, function (line, index) {
      var parts = line.split(/(`+[^`]*`+)/);
      for (var i = 0; i < parts.length; i += 2) {
        MARKER_RE.lastIndex = 0;
        var match;
        while ((match = MARKER_RE.exec(parts[i]))) {
          var kind = match[1];
          var id = match[2];
          if (seen[id]) continue;
          seen[id] = true;
          anchors.push({ id: id, label: cleanLabel(match[3], 120), line: index, static: kind === 'n' });
        }
      }
    });
    return anchors;
  }

  function parseLinks(source) {
    var links = [];
    var seen = Object.create(null);
    var linkRe = /(!?)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
    eachLine(source, function (line, index) {
      var parts = line.split(/(`+[^`]*`+)/);
      for (var i = 0; i < parts.length; i += 2) {
        linkRe.lastIndex = 0;
        var match;
        while ((match = linkRe.exec(parts[i]))) {
          if (match[1] === '!') continue;
          var target = match[3] || '';
          if (!target) continue;
          var text = cleanLabel(match[2], 80);
          var kind = target.charAt(0) === '#' ? 'internal'
            : (/^(https?:|mailto:)/i.test(target) ? 'external' : 'other');
          var key = text + '\u0000' + target;
          if (seen[key]) continue;
          seen[key] = true;
          links.push({ text: text, target: target, kind: kind, line: index });
        }
      }
    });
    return links;
  }

  function plainText(value) {
    return String(value || '')
      .replace(MARKER_RE, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/[*_~`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function collectHeadings(markdown) {
    var headings = [];
    var used = Object.create(null);
    eachLine(markdown, function (line) {
      var match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (!match) return;
      var text = plainText(match[2]);
      if (!text) return;
      var id = SF.markdown.slugify(text) || ('section-' + (headings.length + 1));
      var base = id;
      var n = 2;
      while (used[id]) { id = base + '-' + n; n += 1; }
      used[id] = true;
      headings.push({ id: id, text: text, level: match[1].length });
    });
    return headings;
  }

  /* ---------- DOM helpers ---------- */
  function blockOf(root, node) {
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    if (!el || el.nodeType !== 1) el = el ? el.parentNode : null;
    var block = el && el.closest ? el.closest(BLOCK) : null;
    return block && root.contains(block) ? block : null;
  }

  function selectionPayload(root) {
    var sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    var range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return null;
    if (range.collapsed || !range.toString().trim()) return null;
    var b1 = blockOf(root, range.startContainer);
    var b2 = blockOf(root, range.endContainer);
    if (!b1 || !b2) return null;
    return {
      range: range.cloneRange(),
      blockEl: b1,
      multi: b1 !== b2,
      quote: range.toString()
    };
  }

  function placeholderHost(block) {
    if (!block || !block.parentNode) return null;
    if (/^(TABLE|PRE|FIGURE|HR|UL|OL)$/.test(block.tagName)) {
      return { parent: block.parentNode, before: block };
    }
    return { parent: block, before: block.firstChild };
  }

  function insertAnchor(payload, label) {
    if (!payload) return null;
    var span = document.createElement('a');
    span.className = 'sf-anchor';
    span.setAttribute('contenteditable', 'false');
    var id = newAnchorId();
    span.id = id;
    span.setAttribute('data-anchor-id', id);
    span.setAttribute('data-anchor-label', cleanLabel(label, 120));
    if (!payload.multi && payload.range) {
      var range = payload.range.cloneRange();
      if (range.toString().trim()) {
        span.className = 'sf-anchor sf-static';
        span.setAttribute('data-anchor-label', cleanLabel(range.toString(), 120));
        span.textContent = range.toString();
        try {
          range.deleteContents();
          range.insertNode(span);
        } catch (e) {
          var host0 = placeholderHost(payload.blockEl);
          if (!host0) return null;
          host0.parent.insertBefore(span, host0.before);
        }
      } else {
        range.collapse(true);
        try {
          range.insertNode(span);
        } catch (e) {
          var host = placeholderHost(payload.blockEl);
          if (!host) return null;
          host.parent.insertBefore(span, host.before);
        }
      }
    } else {
      var target = placeholderHost(payload.blockEl);
      if (!target) return null;
      target.parent.insertBefore(span, target.before);
    }
    return { id: id, label: span.getAttribute('data-anchor-label'), el: span };
  }

  function unwrapAnchorLink(link) {
    var parent = link.parentNode;
    if (!parent) return;
    while (link.firstChild) parent.insertBefore(link.firstChild, link);
    parent.removeChild(link);
    parent.normalize();
  }

  function removeAnchorDom(root, id) {
    var removed = false;
    SF.$$('a.sf-anchor', root).forEach(function (span) {
      if (span.getAttribute('data-anchor-id') !== id && span.id !== id) return;
      if (span.parentNode) {
        var parent = span.parentNode;
        if (span.classList.contains('sf-static')) {
          while (span.firstChild) parent.insertBefore(span.firstChild, span);
          parent.removeChild(span);
          parent.normalize();
        } else {
          parent.removeChild(span);
        }
        removed = true;
      }
    });
    SF.$$('a[href="#' + id + '"]', root).forEach(unwrapAnchorLink);
    return removed;
  }

  function removeAnchorMarkdown(markdown, id) {
    var staticRe = new RegExp('\\[\\[n:' + id + '\\|([^\\]]*)\\]\\]', 'g');
    var legacyRe = new RegExp('\\[\\[anchor:' + id + '\\|[^\\]]*\\]\\]', 'g');
    var linkRe = new RegExp('\\[([^\\]]*)\\]\\(#' + id + '\\)', 'g');
    return String(markdown || '')
      .replace(staticRe, '$1')
      .replace(legacyRe, '')
      .replace(linkRe, '$1')
      .replace(/[ \t]+\n/g, '\n');
  }

  function targetOf(root, id) {
    if (!id) return null;
    var nodes = root.querySelectorAll('[id]');
    var i;
    for (i = 0; i < nodes.length; i++) {
      if (nodes[i].id === id) return nodes[i];
    }
    var decoded = id;
    try { decoded = decodeURIComponent(id); } catch (e) {}
    if (decoded !== id) {
      for (i = 0; i < nodes.length; i++) {
        if (nodes[i].id === decoded) return nodes[i];
      }
    }
    return null;
  }

  function targetText(root, id) {
    var target = targetOf(root, id);
    if (!target) return '';
    if (target.classList && target.classList.contains('sf-anchor')) {
      return target.getAttribute('data-anchor-label') || target.textContent || '节点';
    }
    return cleanLabel(target.textContent, 160);
  }

  function flashTarget(target) {
    if (!target) return;
    var el = target;
    if (target.classList && target.classList.contains('sf-anchor') && target.parentNode) {
      el = target.parentNode;
      if (el.nodeType === 1) {
        el.classList.remove('link-flash');
        void el.offsetWidth;
        el.classList.add('link-flash');
        setTimeout(function () { el.classList.remove('link-flash'); }, 1200);
        return;
      }
    }
    if (el.nodeType === 1) {
      el.classList.remove('link-flash');
      void el.offsetWidth;
      el.classList.add('link-flash');
      setTimeout(function () { el.classList.remove('link-flash'); }, 1200);
    }
  }

  function jumpToId(root, id) {
    var target = targetOf(root, id);
    if (!target) return false;
    target.scrollIntoView({ behavior: SF.motion.behavior(), block: 'center' });
    flashTarget(target);
    return true;
  }

  /* ---------- editor hover / click ---------- */
  function bindInteractions(options) {
    var opts = options || {};
    var roots = (opts.roots || []).filter(Boolean);
    var tip = opts.tipEl;
    var onInfo = opts.onInfo;
    var onHide = opts.onInfoHide;
    var timer = 0;

    function linkFrom(node) {
      if (!node || !node.closest) return null;
      var link = node.closest('a[href]');
      if (!link) return null;
      for (var i = 0; i < roots.length; i++) {
        if (roots[i].contains(link)) return link;
      }
      return null;
    }
    function rootOf(link) {
      for (var i = 0; i < roots.length; i++) {
        if (roots[i].contains(link)) return roots[i];
      }
      return null;
    }
    function hideTip() {
      clearTimeout(timer);
      if (onHide && !(SF.info && SF.info.hovered && SF.info.hovered())) onHide();
      if (SF.tips) { SF.tips.hide('link'); return; }
      if (tip) tip.classList.remove('show');
    }
    function placeTip(target) {
      if (!tip) return;
      if (SF.tips) SF.tips.place(tip, target);
    }

    document.addEventListener('mouseover', function (event) {
      if (SF.tips && !SF.tips.enabled('link')) { hideTip(); return; }
      var link = linkFrom(event.target);
      if (!link) { hideTip(); return; }
      if (link.classList.contains('sf-anchor')) { hideTip(); return; }
      var href = link.getAttribute('href') || '';
      if (!href) { hideTip(); return; }
      var internal = href.charAt(0) === '#';
      var root = internal ? rootOf(link) : null;
      if (internal && !root) { hideTip(); return; }
      var text = internal ? targetText(root, href.slice(1)) : (link.textContent || '').trim();
      if (!text && internal) { hideTip(); return; }
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (onInfo) {
          onInfo({ href: href, text: text, target: link, internal: internal });
          return;
        }
        if (!tip || !internal) return;
        tip.textContent = '链接到：' + text;
        tip.classList.add('show');
        placeTip(link);
      }, 30);
    });
    document.addEventListener('mouseout', function (event) {
      var link = linkFrom(event.target);
      if (!link) return;
      var related = event.relatedTarget;
      if (related && link.contains(related)) return;
      hideTip();
    });
    window.addEventListener('scroll', hideTip, true);
    document.addEventListener('mousedown', hideTip, true);

    document.addEventListener('click', function (event) {
      var link = linkFrom(event.target);
      if (!link) return;
      if (event.button && event.button !== 0) return;
      var sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return;
      var href = link.getAttribute('href') || '';
      if (!href) return;
      event.preventDefault();
      if (href.charAt(0) === '#') {
        var root = rootOf(link);
        if (!root) return;
        if (opts.onInternal) opts.onInternal(href.slice(1), root);
        else if (!jumpToId(root, href.slice(1))) SF.toast('未找到链接目标');
        return;
      }
      if (opts.onExternal) opts.onExternal(href);
      else if (window.SF.api && SF.api.available) SF.api.openUrl(href).catch(function () {});
      else window.open(href, '_blank', 'noopener');
    }, true);
  }

  return {
    cleanLabel: cleanLabel,
    newAnchorId: newAnchorId,
    marker: marker,
    anchorMarker: anchorMarker,
    preprocessMarkdown: preprocessMarkdown,
    parseAnchors: parseAnchors,
    parseLinks: parseLinks,
    collectHeadings: collectHeadings,
    selectionPayload: selectionPayload,
    insertAnchor: insertAnchor,
    removeAnchorDom: removeAnchorDom,
    removeAnchorMarkdown: removeAnchorMarkdown,
    targetText: targetText,
    jumpToId: jumpToId,
    bindInteractions: bindInteractions
  };
})();
