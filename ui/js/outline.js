/* Outline tree for rendered headings and Markdown source headings. */
window.SF = window.SF || {};
window.SF.outline = (function () {
  'use strict';

  var SF = window.SF;

  function collectRoot(root) {
    SF.markdown.ensureHeadingIds(root);
    return SF.$$('h1,h2,h3,h4,h5', root).map(function (el, index) {
      return {
        index: index,
        level: parseInt(el.tagName.charAt(1), 10),
        text: el.textContent
          .replace(/\{no-term\}|\{无术语\}/g, '')
          .replace(/\s+/g, ' ')
          .trim(),
        id: el.id,
        el: el
      };
    });
  }

  function collectMarkdown(markdown) {
    var lines = String(markdown || '').split('\n');
    var headings = [];
    var fence = false;
    var index = 0;
    lines.forEach(function (line, i) {
      if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
      if (fence) return;
      var match = line.match(/^(#{1,5})\s+(.+?)\s*#*\s*$/);
      if (!match) return;
      headings.push({
        index: index++,
        level: match[1].length,
        text: match[2]
          .replace(/[*_`~]/g, '')
          .replace(/\{no-term\}|\{无术语\}/g, '')
          .trim(),
        line: i,
        id: null,
        el: null
      });
    });
    return headings;
  }

  function buildTree(headings) {
    var roots = [];
    var stack = [];
    headings.forEach(function (h) {
      var node = {
        index: h.index,
        level: h.level,
        text: h.text,
        line: h.line,
        id: h.id,
        el: h.el,
        children: []
      };
      while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop();
      if (stack.length) stack[stack.length - 1].children.push(node);
      else roots.push(node);
      stack.push(node);
    });
    return roots;
  }

  function renderNodes(nodes, opts) {
    var anchors = !!(opts && opts.anchors);
    return nodes.map(function (node) {
      var hasKids = node.children.length > 0;
      var cls = 'node lvl' + node.level + (hasKids ? '' : ' leaf');
      var toggle = hasKids
        ? '<button class="tg" type="button" aria-label="展开或收起" aria-expanded="true"></button>'
        : '<span class="tg"></span>';
      var kids = hasKids
        ? '<div class="kids"><div class="kids-inner">' + renderNodes(node.children, opts) + '</div></div>'
        : '';
      var href = anchors && node.id ? '#' + SF.escapeHtml(node.id) : '#';
      return '<div class="' + cls + '" data-index="' + node.index + '">' +
        '<div class="row">' + toggle +
        '<a class="lvl' + node.level + '" data-index="' + node.index + '" href="' + href + '">' +
        SF.escapeHtml(node.text) + '</a></div>' + kids + '</div>';
    }).join('');
  }

  function staticHtml(root, anchors) {
    return renderNodes(buildTree(collectRoot(root)), { anchors: !!anchors });
  }

  function create(options) {
    var nav = options.nav;
    var emptyEl = options.emptyEl;
    var onJump = options.onJump || function () {};
    var getOffsetTop = typeof options.getOffsetTop === 'function'
      ? options.getOffsetTop
      : function () { return 130; };
    var headings = [];
    var mode = 'md';
    var collapsed = Object.create(null);
    var activeIndex = -1;
    var positions = null;

    /* 标题的文档绝对偏移只在内容或尺寸变化后重算一次，滚动时用二分查找，
       避免每帧对每个标题调用 getBoundingClientRect。 */
    function invalidatePositions() { positions = null; }
    function scrollTop() {
      return window.scrollY || document.documentElement.scrollTop || 0;
    }
    function computePositions() {
      var y = scrollTop();
      positions = headings.map(function (heading) {
        return heading.el ? heading.el.getBoundingClientRect().top + y : Infinity;
      });
    }

    function render() {
      invalidatePositions();
      var saved = Object.create(null);
      SF.$$('.node.collapsed', nav).forEach(function (node) {
        saved[node.getAttribute('data-index')] = true;
      });
      Object.keys(saved).forEach(function (k) { collapsed[k] = true; });
      nav.innerHTML = headings.length ? renderNodes(buildTree(headings)) : '';
      SF.$$('.node', nav).forEach(function (node) {
        if (collapsed[node.getAttribute('data-index')]) node.classList.add('collapsed');
      });
      if (emptyEl) emptyEl.style.display = headings.length ? 'none' : 'block';
      activeIndex = -1;
    }

    function buildFromRoot(root) {
      mode = 'root';
      headings = collectRoot(root);
      render();
    }

    function buildFromMarkdown(markdown) {
      mode = 'md';
      headings = collectMarkdown(markdown);
      render();
    }

    function clear() {
      headings = [];
      render();
    }

    function expandAncestors(link) {
      var node = link.closest('.node');
      var parent = node ? node.parentNode : null;
      while (parent && parent !== nav) {
        if (parent.classList && parent.classList.contains('node') && parent.classList.contains('collapsed')) {
          parent.classList.remove('collapsed');
          var tg = parent.querySelector('.row>.tg');
          if (tg && tg.tagName === 'BUTTON') tg.setAttribute('aria-expanded', 'true');
        }
        parent = parent.parentNode;
      }
    }

    function setActive(index) {
      if (index === activeIndex) return;
      activeIndex = index;
      SF.$$('a.active', nav).forEach(function (a) { a.classList.remove('active'); });
      var link = nav.querySelector('a[data-index="' + index + '"]');
      if (!link) return;
      link.classList.add('active');
      expandAncestors(link);
      var row = link.getBoundingClientRect();
      var box = nav.getBoundingClientRect();
      if (row.top < box.top || row.bottom > box.bottom) {
        nav.scrollTop += (row.top + row.height / 2) - (box.top + box.height / 2);
      }
    }

    function updateActive() {
      if (mode !== 'root' || !headings.length) return;
      if (!positions || positions.length !== headings.length) computePositions();
      var target = scrollTop() + getOffsetTop();
      var lo = 0, hi = positions.length - 1, found = -1;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (positions[mid] <= target) { found = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      if (found >= 0 && headings[found]) setActive(headings[found].index);
    }

    nav.addEventListener('click', function (event) {
      var toggle = event.target.closest ? event.target.closest('.tg') : null;
      if (toggle && toggle.tagName === 'BUTTON') {
        event.preventDefault();
        var node = toggle.closest('.node');
        node.classList.toggle('collapsed');
        toggle.setAttribute('aria-expanded', node.classList.contains('collapsed') ? 'false' : 'true');
        var idx = node.getAttribute('data-index');
        if (node.classList.contains('collapsed')) collapsed[idx] = true;
        else delete collapsed[idx];
        return;
      }
      var link = event.target.closest ? event.target.closest('a[data-index]') : null;
      if (!link) return;
      event.preventDefault();
      var heading = headings[parseInt(link.getAttribute('data-index'), 10)];
      if (heading) onJump(heading, mode);
    });

    return {
      buildFromRoot: buildFromRoot,
      buildFromMarkdown: buildFromMarkdown,
      clear: clear,
      updateActive: updateActive,
      invalidatePositions: invalidatePositions,
      setActive: setActive,
      getMode: function () { return mode; },
      getHeadings: function () { return headings; }
    };
  }

  return {
    collectRoot: collectRoot,
    collectMarkdown: collectMarkdown,
    buildTree: buildTree,
    staticHtml: staticHtml,
    create: create
  };
})();
