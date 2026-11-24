/* Unified node graph: document root, anchors, notes and H1/H2 headings are nodes.
   Explicit connections are stored in a sidecar JSON next to the Markdown. */
window.SF = window.SF || {};
window.SF.nodegraph = (function () {
  'use strict';
  var SF = window.SF;
  var TYPE_LABEL = { doc: '文档', anchor: '静态节点', note: '动态节点', heading: '标题', url: '网址' };
  var TYPE_COLOR = { doc: '#12333f', anchor: '#0f766e', note: '#1d4ed8', heading: '#415a77', url: '#0e7490' };

  function init(options) {
    var canvas = options.canvas;
    var wrap = options.wrap;
    var statusEl = options.statusEl;
    var badgeEl = options.badgeEl;
    var api = options.api || SF.api;
    var ctx = canvas.getContext('2d');

    var nodes = [];
    var nodeMap = Object.create(null);
    var edges = [];
    var rootId = '';
    var docPath = '';
    var sidecarPath = '';
    var sidecar = { version: 1, links: [] };
    var loadSeq = 0;
    var view = { x: 0, y: 0, scale: 1 };
    var width = 0, height = 0, dpr = 1;
    var hover = null;
    var buttons = [];
    var pressed = null;
    var drag = null;
    var moved = false;
    var lastPointer = { x: 0, y: 0 };
    var docsCache = null;
    var linkNode = null;
    var headingLevels = { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true };
    try {
      var savedLevels = JSON.parse(localStorage.getItem('sf-nodegraph-heading-levels-v2') || 'null');
      if (savedLevels && typeof savedLevels === 'object') {
        for (var lv = 1; lv <= 6; lv++) {
          if (savedLevels[lv] === false) headingLevels[lv] = false;
        }
      }
    } catch (e) {}
    var headingByDomId = Object.create(null);
    var expanded = Object.create(null);
    var showStatic = true;
    var showDynamic = true;
    var focusOnly = false;
    var outAdj = Object.create(null);
    var inAdj = Object.create(null);
    var focusNodes = Object.create(null);
    var focusEdges = Object.create(null);
    var hoverEdge = null;
    var pressedEdge = null;
    var deleteTargetId = '';
    try {
      showStatic = localStorage.getItem('sf-graph-show-static') !== '0';
      showDynamic = localStorage.getItem('sf-graph-show-dynamic') !== '0';
      focusOnly = localStorage.getItem('sf-graph-focus-only') === '1';
    } catch (e) {}
    var docsLoading = false;
    var drawPending = 0;

    function basename(path) {
      return String(path || '').replace(/\\/g, '/').split('/').pop() || '';
    }
    function dirname(path) {
      var p = String(path || '').replace(/\\/g, '/');
      var i = p.lastIndexOf('/');
      return i >= 0 ? p.slice(0, i) : '';
    }
    function hash(str) {
      var h = 2166136261;
      str = String(str || '');
      for (var i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(36);
    }
    function shortText(s, max) {
      s = String(s || '').replace(/\s+/g, ' ').trim();
      return s.length > max ? s.slice(0, max) + '…' : s;
    }
    function nodeById(id) { return nodeMap[id] || null; }
    function currentThemeColor(name, fallback) {
      try {
        var value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return value || fallback;
      } catch (e) { return fallback; }
    }

    /* ---------- document nodes ---------- */

    function addNode(node) {
      if (!node || !node.id || nodeMap[node.id]) return nodeMap[node.id] || null;
      nodeMap[node.id] = node;
      nodes.push(node);
      return node;
    }
    function headingVisible(desc) {
      if (!desc || !desc.visible) return false;
      if (desc.level <= 3) return true;
      var pid = desc.parentId;
      if (!pid || pid === rootId) return false;
      var parent = headingByDomId[pid.indexOf('heading:') === 0 ? pid.slice(8) : pid];
      if (!parent || !headingVisible(parent)) return false;
      return !!expanded[parent.domId];
    }
    function buildContentNodes() {
      var path = options.getCurrentPath();
      docPath = path || '';
      var rootTitle = basename(path) || '未命名文档';
      rootId = 'doc:' + (path || 'untitled');
      addNode({
        id: rootId, type: 'doc', title: rootTitle, path: path || '',
        root: true, passive: true, level: 0, x: 0, y: 0, links: []
      });

      var doc = options.getDoc();
      if (!doc) return;
      headingByDomId = Object.create(null);
      var headStack = [];
      SF.$$('h1,h2,h3,h4,h5,h6', doc).forEach(function (h, index) {
        var id = h.id || ('h-' + hash((h.textContent || '') + ':' + index));
        var title = String(h.textContent || '').replace(/\s+/g, ' ').replace(/\{no-term\}|\{无术语\}/g, '').trim();
        if (!title) return;
        var level = parseInt(h.tagName.charAt(1), 10);
        var desc = {
          id: 'heading:' + id, domId: id, el: h, level: level, title: title,
          visible: headingLevels[level] !== false, parentId: rootId
        };
        while (headStack.length && headStack[headStack.length - 1].level >= level) headStack.pop();
        desc.parentId = headStack.length ? headStack[headStack.length - 1].id : rootId;
        headStack.push(desc);
        headingByDomId[id] = desc;
        if (!headingVisible(desc)) return;
        addNode({
          id: desc.id, type: 'heading', title: title, heading: id, passive: true,
          headingLevel: level, el: h, level: 1, x: 0, y: 0, links: []
        });
      });
      if (showStatic) SF.$$('a.sf-anchor[data-anchor-id]', doc).forEach(function (a) {
        var id = a.getAttribute('data-anchor-id') || a.id;
        if (!id) return;
        addNode({
          id: 'anchor:' + id, type: 'anchor', title: a.getAttribute('data-anchor-label') || id,
          anchorId: id, anchor: id, el: a, active: true, level: 1, x: 0, y: 0, links: []
        });
      });
      var anns = options.getAnnotations ? options.getAnnotations() : [];
      if (showDynamic) (anns || []).forEach(function (a) {
        if (!a || a.type !== 'note' || !a.note || !a.note.trim()) return;
        addNode({
          id: 'note:' + a.id, type: 'note', title: a.quote || a.note, quote: a.quote || '', note: a.note, annotId: a.id, active: true,
          quote: a.quote || '', level: 1, x: 0, y: 0, links: []
        });
      });
    }

    function resolveHref(href) {
      href = String(href || '').trim();
      if (!href) return null;
      if (/^https?:|^mailto:/i.test(href)) return { kind: 'url', url: href };
      if (href.charAt(0) === '#') {
        var id = href.slice(1);
        try { id = decodeURIComponent(id); } catch (e) {}
        if (nodeById('anchor:' + id)) return { kind: 'node', id: 'anchor:' + id };
        if (nodeById('heading:' + id)) return { kind: 'node', id: 'heading:' + id };
        var hidden = headingByDomId[id];
        if (hidden) {
          var visible = nearestVisibleAncestor(hidden);
          return visible ? { kind: 'node', id: visible, promoted: true } : null;
        }
        return null;
      }
      if (/\.md(?:#|$)/i.test(href)) {
        var clean = href.split('#')[0];
        try { clean = decodeURIComponent(clean); } catch (e) {}
        var base = dirname(docPath).replace(/\\/g, '/');
        var parts = (base + '/' + clean).replace(/\\/g, '/').split('/');
        var out = [];
        parts.forEach(function (part) {
          if (!part || part === '.') return;
          if (part === '..') out.pop();
          else out.push(part);
        });
        return { kind: 'doc', path: out.join('/') };
      }
      return null;
    }
    function addEdge(edge) {
      if (!edge || !edge.from || !edge.to) return;
      var key = edge.from + '|' + edge.to.kind + '|' +
        (edge.to.id || edge.to.url || edge.to.path || '');
      for (var i = 0; i < edges.length; i++) {
        var e = edges[i];
        if (e.from + '|' + e.to.kind + '|' + (e.to.id || e.to.url || e.to.path || '') === key) return;
      }
      edges.push(edge);
    }
    function addDocNode(path) {
      path = String(path || '').replace(/\\/g, '/');
      if (!path) return null;
      var id = 'doc:' + path;
      if (nodeMap[id]) return nodeMap[id];
      var missing = false;
      if (docsCache) {
        missing = !docsCache.some(function (d) {
          return String(d.path || '').replace(/\\/g, '/') === path;
        });
      }
      return addNode({
        id: id, type: 'doc', title: basename(path), path: path,
        passive: true, missing: missing, level: 2, x: 0, y: 0, links: []
      });
    }
    function addUrlNode(url) {
      var id = 'url:' + url;
      if (nodeMap[id]) return nodeMap[id];
      var label = url.replace(/^mailto:/i, '').replace(/^https?:\/\//i, '');
      return addNode({ id: id, type: 'url', title: shortText(label, 28), url: url, level: 2, x: 0, y: 0, links: [] });
    }
    function addAutoLinks() {
      var anns = options.getAnnotations ? options.getAnnotations() : [];
      var doc = options.getDoc();
      if (!doc) return;
      (anns || []).forEach(function (a) {
        if (!a || !a.type || a.type !== 'note') return;
        var marks = SF.$$('mark.annot[data-annot-id="' + a.id + '"]', doc);
        marks.forEach(function (mark) {
          var anchors = SF.$$('a[href]', mark);
          var parentLink = mark.closest ? mark.closest('a[href]') : null;
          if (parentLink) anchors.unshift(parentLink);
          anchors.forEach(function (link) {
            var target = resolveHref(link.getAttribute('href'));
            if (!target) return;
            var to = target;
            if (target.kind === 'doc') {
              var dn = addDocNode(target.path);
              if (!dn) return;
              to = { kind: 'node', id: dn.id };
            } else if (target.kind === 'url') {
              var un = addUrlNode(target.url);
              to = { kind: 'node', id: un.id };
            }
            if (to.kind === 'node' && to.id === 'note:' + a.id) return;
            addEdge({ id: 'auto:' + a.id + ':' + hash(JSON.stringify(to)), from: 'note:' + a.id, to: to, auto: true, active: true, promoted: !!target.promoted });
          });
        });
      });
    }
    function addExplicitLinks() {
      (sidecar.links || []).forEach(function (link) {
        if (!link || !link.from || !link.to) return;
        var promoted = false;
        var fromId = link.from;
        if (!nodeById(fromId) && fromId.indexOf('heading:') === 0) {
          var fromDesc = headingByDomId[fromId.slice(8)];
          if (fromDesc) { fromId = nearestVisibleAncestor(fromDesc); promoted = true; }
        }
        if (!nodeById(fromId)) return;
        var to = link.to;
        if (to.kind === 'node' && !nodeById(to.id)) {
          if (to.id && to.id.indexOf('doc:') === 0) addDocNode(to.id.slice(4));
          else if (to.id && to.id.indexOf('heading:') === 0) {
            var toDesc = headingByDomId[to.id.slice(8)];
            if (!toDesc) return;
            to = { kind: 'node', id: nearestVisibleAncestor(toDesc) };
            promoted = true;
          } else return;
        }
        if (to.kind === 'node' && !nodeById(to.id)) return;
        if (to.kind === 'doc') {
          var dn = addDocNode(to.path);
          if (!dn) return;
          to = { kind: 'node', id: dn.id };
        } else if (to.kind === 'url') {
          var un = addUrlNode(to.url);
          to = { kind: 'node', id: un.id };
        }
        addEdge({ id: link.id || ('link:' + hash(JSON.stringify(link))), from: fromId, to: to, auto: false, explicit: true, active: true, promoted: promoted });
      });
    }
    function nearestVisibleAncestor(desc) {
      var pid = desc ? desc.parentId : rootId;
      while (pid && pid !== rootId) {
        var domId = pid.indexOf('heading:') === 0 ? pid.slice(8) : pid;
        var parent = headingByDomId[domId];
        if (!parent) return rootId;
        /* 注意：desc.visible 只表示层级开关；折叠的 H4 可能仍 visible=true 但没有
           画布节点。必须用 headingVisible() 判断实际可见性，否则静态/动态节点
           会挂到一个不存在的父节点上，变成孤立节点。 */
        if (parent.visible && headingVisible(parent)) return parent.id;
        pid = parent.parentId;
      }
      return rootId;
    }
    function assignTreeParents() {
      var root = nodeById(rootId);
      if (!root) return;
      root.parentId = null;
      root.promoted = false;
      var currentDesc = null;
      var doc = options.getDoc();
      if (doc) {
        SF.$$('h1,h2,h3,h4,h5,h6,a.sf-anchor[data-anchor-id],mark.annot-note[data-annot-id]', doc).forEach(function (el) {
          var node = null;
          if (/^H[1-6]$/.test(el.tagName)) {
            var desc = headingByDomId[el.id];
            if (!desc) return;
            currentDesc = desc;
            node = nodeById(desc.id);
            if (!node) return;
            var visibleParent = nearestVisibleAncestor(desc);
            node.parentId = visibleParent;
            node.promoted = desc.parentId !== visibleParent;
            return;
          }
          if (el.classList && el.classList.contains('sf-anchor')) {
            node = nodeById('anchor:' + (el.getAttribute('data-anchor-id') || el.id));
          } else if (el.classList && el.classList.contains('annot-note')) {
            node = nodeById('note:' + el.getAttribute('data-annot-id'));
            if (node && node.parentId) return;
          }
          if (!node) return;
          if (currentDesc) {
            if (currentDesc.visible && headingVisible(currentDesc) && nodeById(currentDesc.id)) {
              node.parentId = currentDesc.id;
              node.promoted = false;
            } else {
              node.parentId = nearestVisibleAncestor(currentDesc);
              node.promoted = true;
            }
          } else {
            node.parentId = rootId;
            node.promoted = false;
          }
        });
      }
      nodes.forEach(function (n) {
        if (n.id === rootId) return;
        if (!n.parentId || !nodeById(n.parentId)) n.parentId = rootId;
        if (typeof n.promoted !== 'boolean') n.promoted = false;
      });
      /* 其他文档根 / 网址节点挂在第一个指向它的节点下面。 */
      nodes.forEach(function (n) {
        if (n.id === rootId) return;
        if (n.type !== 'url' && !(n.type === 'doc' && !n.root)) return;
        var incoming = null;
        for (var i = 0; i < edges.length; i++) {
          var e = edges[i];
          if (e.to && e.to.id === n.id && e.from !== n.id) { incoming = e; break; }
        }
        n.parentId = incoming && nodeById(incoming.from) ? incoming.from : rootId;
        if (n.parentId === n.id) n.parentId = rootId;
        n.promoted = false;
      });
    }
    function buildChildren() {
      nodes.forEach(function (n) { n.children = []; });
      nodes.forEach(function (n) {
        if (n.id === rootId || !n.parentId) return;
        var parent = nodeById(n.parentId);
        if (parent && parent !== n) parent.children.push(n);
      });
    }
    function addTreeEdges() {
      buildChildren();
      nodes.forEach(function (n) {
        if (n.id === rootId || !n.parentId) return;
        if (!nodeById(n.parentId)) return;
        edges.forEach(function (e) {
          if (!e.tree && e.auto && e.from === n.parentId && e.to && e.to.id === n.id) e.treeDuplicate = true;
        });
        edges.push({ id: 'tree:' + n.id, from: n.parentId, to: { kind: 'node', id: n.id }, tree: true, active: false, promoted: !!n.promoted });
      });
    }
    function assignBranches() {
      var palette = ['#0f6b7a', '#1f5f99', '#4b6b8a', '#2f7a6a', '#6a5f9a', '#8a5f2f', '#0e7490', '#3f6f8a'];
      var root = nodeById(rootId);
      if (!root) return;
      root.branchColor = '#12333f';
      root.children.forEach(function (n, i) {
        paint(n, palette[i % palette.length]);
      });
      function paint(n, color) {
        n.branchColor = color;
        n.children.forEach(function (k) { paint(k, color); });
      }
    }
    function build() {
      nodes = []; nodeMap = Object.create(null); edges = [];
      docPath = options.getCurrentPath() || '';
      buildContentNodes();
      addAutoLinks();
      addExplicitLinks();
      assignTreeParents();
      addTreeEdges();
      assignBranches();
      nodes.forEach(function (n) {
        if (n.id !== rootId) n.level = n.level || 1;
        n.links = [];
      });
      outAdj = Object.create(null);
      inAdj = Object.create(null);
      edges.forEach(function (e) {
        var a = nodeById(e.from), b = nodeById(e.to && e.to.id);
        if (a) a.links.push(e);
        if (b && b !== a) b.links.push(e);
        if (a) (outAdj[e.from] = outAdj[e.from] || []).push(e);
        if (b) (inAdj[e.to.id] = inAdj[e.to.id] || []).push(e);
      });
      /* 同一对节点之间的多条边分配车道，避免两条边完全重合。 */
      var lanes = Object.create(null);
      edges.forEach(function (e) {
        if (!e.to || !e.to.id) return;
        var key = [e.from, e.to.id].sort().join('|');
        (lanes[key] = lanes[key] || []).push(e);
      });
      Object.keys(lanes).forEach(function (key) {
        var list = lanes[key];
        list.forEach(function (e, i) { e._lane = i - (list.length - 1) / 2; });
      });
      /* 给非树边一个稳定的弯曲偏移，避免不同端点、同一端口的边局部重合。 */
      edges.forEach(function (e) {
        if (e.tree) return;
        e._bow = ((hash(String(e.id || '')) % 9) - 4) * 5;
      });
      if (badgeEl) badgeEl.textContent = String(nodes.length);
      if (statusEl) {
        var explicit = edges.filter(function (e) { return !e.auto && !e.tree && !e.contain; }).length;
        statusEl.textContent = nodes.length + ' 个节点 · ' + explicit + ' 条连接 · 根：' +
          (nodeById(rootId) ? nodeById(rootId).title : '—');
      }
      layout();
    }

    /* ---------- layout / draw ---------- */

    function nodeIcon(n) {
      if (n.missing) return '⚠ ';
      return n.type === 'note' ? '✎ ' : (n.type === 'anchor' ? '⚓ ' :
        (n.type === 'heading' ? ('H' + (n.headingLevel || 1) + ' ') : (n.type === 'url' ? '↗ ' : '')));
    }
    function nodeStyle(n) {
      if (n.type === 'doc' && n.root) {
        return { font: 14, weight: 700, h: 48, radius: 9, border: 0, bar: 0 };
      }
      if (n.type === 'heading') {
        var level = Math.max(1, Math.min(6, n.headingLevel || 1));
        var fonts = [0, 13.5, 12.5, 11.8, 11.2, 10.8, 10.4];
        var weights = [0, 700, 600, 600, 500, 500, 500];
        var heights = [0, 40, 38, 36, 34, 33, 32];
        return {
          font: fonts[level], weight: weights[level], h: heights[level],
          radius: level <= 2 ? 8 : 6,
          border: level <= 2 ? 1.4 : 1,
          bar: level <= 2 ? 4 : 3,
          level: level
        };
      }
      return { font: 11, weight: 600, h: 34, radius: 7, border: 1, bar: 3 };
    }
    function measureNode(n) {
      n.style = nodeStyle(n);
      n.icon = nodeIcon(n);
      n.label = String(n.title || '').replace(/\s+/g, ' ');
      ctx.save();
      ctx.font = n.style.weight + ' ' + n.style.font + 'px "Segoe UI","Microsoft YaHei",sans-serif';
      n.w = Math.max(74, ctx.measureText(n.icon + n.label).width + 30);
      n.h = n.style.h;
      ctx.restore();
    }
    function layout() {
      width = wrap.clientWidth || canvas.clientWidth || 300;
      height = wrap.clientHeight || canvas.clientHeight || 300;
      var root = nodeById(rootId);
      if (!root) return;
      nodes.forEach(measureNode);
      buildChildren();
      var rowGap = 46;
      var maxW = [];
      function collectDepth(n, depth) {
        n.depth = depth;
        maxW[depth] = Math.max(maxW[depth] || 0, n.w);
        n.children.forEach(function (k) { collectDepth(k, depth + 1); });
      }
      collectDepth(root, 0);
      var xByDepth = [0];
      for (var d = 1; d < maxW.length; d++) {
        xByDepth[d] = xByDepth[d - 1] + (maxW[d - 1] || 100) / 2 + 64 + (maxW[d] || 100) / 2;
      }
      function leafCount(n) {
        if (!n.children || !n.children.length) return 1;
        var sum = 0;
        n.children.forEach(function (k) { sum += leafCount(k); });
        return sum || 1;
      }
      var totalLeaves = 0;
      root.children.forEach(function (k) { totalLeaves += leafCount(k); });
      var cursor = -Math.max(1, totalLeaves) * rowGap / 2;
      function place(n) {
        n.x = xByDepth[Math.min(n.depth, xByDepth.length - 1)] || 0;
        if (!n.children || !n.children.length) {
          n.y = cursor;
          cursor += rowGap;
          return;
        }
        var start = cursor;
        n.children.forEach(place);
        n.y = (start + cursor - rowGap) / 2;
      }
      root.x = 0;
      root.y = 0;
      root.children.forEach(place);
      fit();
    }
    function fit() {
      width = wrap.clientWidth || canvas.clientWidth || 300;
      height = wrap.clientHeight || canvas.clientHeight || 300;
      if (!nodes.length) return;
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      nodes.forEach(function (n) {
        minX = Math.min(minX, n.x - n.w / 2);
        maxX = Math.max(maxX, n.x + n.w / 2);
        minY = Math.min(minY, n.y - n.h / 2);
        maxY = Math.max(maxY, n.y + n.h / 2);
      });
      var pad = 58;
      var bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
      var scale = Math.min((width - pad * 2) / bw, (height - pad * 2) / bh, 1.15) * 0.95;
      scale = Math.max(0.08, Math.min(1.6, scale));
      view.scale = scale;
      view.x = width / 2 - ((minX + maxX) / 2) * scale;
      view.y = height / 2 - ((minY + maxY) / 2) * scale;
      draw();
    }
    function toScreen(n) {
      return {
        x: view.x + n.x * view.scale,
        y: view.y + n.y * view.scale,
        w: n.w * view.scale,
        h: n.h * view.scale
      };
    }
    function roundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
    function sampleCubic(x0, y0, x1, y1, x2, y2, x3, y3, steps) {
      var pts = [];
      for (var i = 0; i <= steps; i++) {
        var t = i / steps, u = 1 - t;
        pts.push({
          x: u*u*u*x0 + 3*u*u*t*x1 + 3*u*t*t*x2 + t*t*t*x3,
          y: u*u*u*y0 + 3*u*u*t*y1 + 3*u*t*t*y2 + t*t*t*y3
        });
      }
      return pts;
    }
    function edgeAt(p) {
      var best = null, bestDist = 6;
      edges.forEach(function (e) {
        if (!e._pts) return;
        for (var i = 1; i < e._pts.length; i++) {
          var a = e._pts[i - 1], b = e._pts[i];
          var dx = b.x - a.x, dy = b.y - a.y;
          var len = dx*dx + dy*dy;
          var t = len ? ((p.x - a.x)*dx + (p.y - a.y)*dy) / len : 0;
          t = Math.max(0, Math.min(1, t));
          var qx = a.x + t*dx, qy = a.y + t*dy;
          var d = Math.sqrt((p.x-qx)*(p.x-qx) + (p.y-qy)*(p.y-qy));
          if (d < bestDist) { bestDist = d; best = e; }
        }
      });
      return best;
    }
    function drawEdge(e) {
      var a = nodeById(e.from), b = nodeById(e.to && e.to.id);
      if (!a || !b) return;
      var sx = view.x + a.x * view.scale, sy = view.y + a.y * view.scale;
      var tx = view.x + b.x * view.scale, ty = view.y + b.y * view.scale;
      var active = focusEdges[e.id] === true;
      var dimmed = hover && !active;
      if (e.tree) {
        /* 树形主干：从父节点右侧到子节点左侧的平滑贝塞尔曲线。 */
        var sx0 = sx + a.w * view.scale / 2;
        var tx0 = tx - b.w * view.scale / 2;
        var mid = (sx0 + tx0) / 2;
        ctx.save();
        ctx.strokeStyle = e.promoted ? '#9a7b4f' : (b.branchColor || TYPE_COLOR[b.type] || '#7a7264');
        ctx.globalAlpha = dimmed ? 0.16 : (e.promoted ? 0.9 : 0.9);
        ctx.lineWidth = active ? 3 : (e.promoted ? 1.4 : Math.max(1.2, 1.9 * Math.min(1, view.scale + 0.35)));
        if (e.promoted) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(sx0, sy);
        ctx.bezierCurveTo(mid, sy, mid, ty, tx0, ty);
        ctx.stroke();
        e._pts = sampleCubic(sx0, sy, mid, sy, mid, ty, tx0, ty, 14);
        ctx.restore();
        return;
      }
      /* 非树连接：主动连接使用独立配色 + 箭头；自动/被动链接保持低调虚线。 */
      var ra = { x: view.x + a.x * view.scale, y: view.y + a.y * view.scale,
        w: a.w * view.scale, h: a.h * view.scale };
      var rb = { x: view.x + b.x * view.scale, y: view.y + b.y * view.scale,
        w: b.w * view.scale, h: b.h * view.scale };
      var dx = rb.x - ra.x, dy = rb.y - ra.y;
      var horizontal = Math.abs(dx) >= Math.abs(dy);
      var sx1, sy1, tx1, ty1, c1x, c1y, c2x, c2y, dir;
      var laneOff = (e._lane || 0) * 11;
      /* 静态/动态节点发出的主动边：两端都固定在节点右侧。被动树边不受影响。 */
      var forceRight = !e.tree && a && a.active;
      if (forceRight) {
        sx1 = ra.x + ra.w / 2;
        sy1 = ra.y + laneOff;
        tx1 = rb.x + rb.w / 2;
        ty1 = rb.y + laneOff;
        var dist = Math.sqrt((tx1 - sx1) * (tx1 - sx1) + (ty1 - sy1) * (ty1 - sy1));
        var kr = Math.max(38, Math.min(260, dist * 0.30)) + Math.abs(laneOff) * 0.35;
        c1x = sx1 + kr;
        c1y = sy1 + (e._bow || 0) + (ty1 - sy1) * 0.08;
        /* 控制点保持在目标右侧，从右侧绕入；节点越远弧度越大。 */
        c2x = tx1 + kr;
        c2y = ty1 - (e._bow || 0) - (ty1 - sy1) * 0.08;
      } else if (horizontal) {
        dir = dx >= 0 ? 1 : -1;
        sx1 = ra.x + dir * ra.w / 2;
        tx1 = rb.x - dir * rb.w / 2;
        sy1 = ra.y + laneOff;
        ty1 = rb.y + laneOff;
        var distH = Math.sqrt((tx1 - sx1) * (tx1 - sx1) + (ty1 - sy1) * (ty1 - sy1));
        var k = Math.max(30, Math.min(280, distH * 0.32)) + Math.abs(laneOff) * 0.35;
        c1x = sx1 + dir * k; c1y = sy1 + (e._bow || 0);
        c2x = tx1 - dir * k; c2y = ty1 - (e._bow || 0);
      } else {
        dir = dy >= 0 ? 1 : -1;
        sx1 = ra.x + laneOff; tx1 = rb.x + laneOff;
        sy1 = ra.y + dir * ra.h / 2;
        ty1 = rb.y - dir * rb.h / 2;
        var distV = Math.sqrt((tx1 - sx1) * (tx1 - sx1) + (ty1 - sy1) * (ty1 - sy1));
        var k2 = Math.max(30, Math.min(280, distV * 0.32)) + Math.abs(laneOff) * 0.35;
        c1x = sx1 + (e._bow || 0); c1y = sy1 + dir * k2;
        c2x = tx1 - (e._bow || 0); c2y = ty1 - dir * k2;
      }
      ctx.save();
      ctx.globalAlpha = dimmed ? 0.14 : 1;
      ctx.strokeStyle = e.explicit ? '#d97706' : (e.auto ? 'rgba(217,119,6,.58)' : 'rgba(94,108,128,.55)');
      ctx.lineWidth = active ? 2.6 : (e.explicit ? 1.9 : 1.1);
      ctx.setLineDash(e.explicit ? [] : [4, 4]);
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, tx1, ty1);
      ctx.stroke();
      e._pts = sampleCubic(sx1, sy1, c1x, c1y, c2x, c2y, tx1, ty1, 14);
      ctx.setLineDash([]);
      if (e.explicit || e.auto) {
        var angle = Math.atan2(ty1 - c2y, tx1 - c2x);
        ctx.fillStyle = e.explicit ? '#d97706' : 'rgba(217,119,6,.65)';
        ctx.beginPath();
        ctx.moveTo(tx1, ty1);
        ctx.lineTo(tx1 - Math.cos(angle - 0.42) * 8, ty1 - Math.sin(angle - 0.42) * 8);
        ctx.lineTo(tx1 - Math.cos(angle + 0.42) * 8, ty1 - Math.sin(angle + 0.42) * 8);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    function drawNode(n) {
      var s = toScreen(n);
      var color = n.missing ? '#9f1239' : (n.branchColor || TYPE_COLOR[n.type] || '#7a7264');
      var isRoot = n.id === rootId;
      var style = n.style || nodeStyle(n);
      var nodeDimmed = hover && !focusNodes[n.id];
      var baseAlpha = nodeDimmed ? 0.18 : 1;
      var fill = n.missing ? '#fbecef' : (isRoot ? '#12333f' :
        (n.type === 'anchor' ? '#e6f4f1' : (n.type === 'note' ? '#e8eefc' :
        (n.type === 'heading' && style.level <= 2 ? '#f1f6f8' : '#fbfcfc'))));
      ctx.save();
      ctx.globalAlpha = baseAlpha;
      ctx.shadowColor = 'rgba(60,45,30,.12)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      roundRect(s.x - s.w / 2, s.y - s.h / 2, s.w, s.h, style.radius);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = isRoot ? 0 : (style.border || 1);
      ctx.strokeStyle = isRoot ? 'transparent' : color;
      ctx.globalAlpha = baseAlpha * (isRoot ? 1 : (n.type === 'heading' && style.level <= 2 ? 0.72 : 0.45));
      if (!isRoot && style.border) {
        if (n.missing) ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = baseAlpha;
      if (!isRoot && style.bar) {
        ctx.fillStyle = color;
        roundRect(s.x - s.w / 2 + 3, s.y - s.h / 2 + 4, style.bar, s.h - 8, 1.5);
        ctx.fill();
      }
      if (hover === n) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        roundRect(s.x - s.w / 2 - 2, s.y - s.h / 2 - 2, s.w + 4, s.h + 4, style.radius + 2);
        ctx.stroke();
      }
      ctx.fillStyle = isRoot ? '#fffaf0' : color;
      /* 文字与节点框使用同一个 view.scale，保证缩放时比例锁定。 */
      var fontSize = Math.max(0.1, style.font * view.scale);
      ctx.font = style.weight + ' ' + fontSize + 'px "Segoe UI","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.icon + n.label, s.x, s.y);
      ctx.restore();
      n._s = s;
    }
    function drawToolbar() {
      buttons = [];
      if (!hover) return;
      var s = hover._s || toScreen(hover);
      var bx = s.x + s.w / 2 - 4;
      var by = s.y - s.h / 2 - 25;
      if (by < 4) by = s.y + s.h / 2 + 5;
      function button(label, x, action, danger) {
        ctx.save();
        roundRect(x, by, 22, 22, 5);
        ctx.fillStyle = danger ? '#9f1239' : '#fbfcfc';
        ctx.fill();
        ctx.strokeStyle = danger ? '#9f1239' : 'rgba(65,90,119,.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = danger ? '#fff' : '#243642';
        ctx.font = '600 14px "Segoe UI",sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + 11, by + 11);
        ctx.restore();
        buttons.push({ x: x, y: by, w: 22, h: 22, action: action });
      }
      var isRoot = hover.id === rootId;
      var canLink = hover.type === 'note' || hover.type === 'anchor';
      var headingDesc = hover.type === 'heading' ? headingByDomId[hover.heading] : null;
      var hasChildHeadings = false;
      if (headingDesc) {
        Object.keys(headingByDomId).forEach(function (key) {
          var child = headingByDomId[key];
          if (child.parentId !== headingDesc.id) return;
          if (expanded[headingDesc.domId] || !headingVisible(child)) hasChildHeadings = true;
        });
      }
      var x = bx - 24;
      if (headingDesc && hasChildHeadings) {
        button(expanded[headingDesc.domId] ? '▾' : '▸', x, 'expand', false);
        x -= 24;
      }
      if (canLink) {
        button('+', x, 'add', false);
        x -= 24;
      }
      if (!isRoot) button('×', bx, 'delete', true);
    }
    function drawTooltip() {
      if (!hover && !hoverEdge) return;
      /* 鼠标已经移到 +/× 上时不要再用浮动层遮住按钮。 */
      if (buttonAt(lastPointer)) return;
      var lines;
      if (hoverEdge) {
        var ea = nodeById(hoverEdge.from);
        var eb = nodeById(hoverEdge.to && hoverEdge.to.id);
        lines = [(hoverEdge.explicit ? '主动连接' : (hoverEdge.tree ? '层级连接' : '被动连接')) + ' · ' +
          (ea ? ea.title : hoverEdge.from) + ' → ' + (eb ? eb.title : '')];
        if (hoverEdge.explicit) lines.push('点击边可删除连接，节点保留');
      } else {
        lines = [TYPE_LABEL[hover.type] + ' · ' + hover.title];
        var seen = Object.create(null);
        edges.forEach(function (e) {
          if (e.from !== hover.id && (!e.to || e.to.id !== hover.id)) return;
          var other = nodeById(e.from === hover.id ? (e.to && e.to.id) : e.from);
          if (!other || other === hover) return;
          var key = other.id;
          if (seen[key]) return;
          seen[key] = true;
          lines.push((e.from === hover.id ? '→ ' : '← ') + other.title);
        });
        if (hover.type === 'doc' && hover.path && !hover.root) lines.push(hover.path);
        if (hover.type === 'url') lines.push(hover.url);
      }
      if (lines.length > 9) {
        var rest = lines.length - 9;
        lines = lines.slice(0, 9);
        lines.push('… 另有 ' + rest + ' 个连接');
      }
      ctx.save();
      ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
      var w = 0;
      lines.forEach(function (line) { w = Math.max(w, ctx.measureText(shortText(line, 64)).width); });
      w = Math.min(width - 16, w + 18);
      var h = lines.length * 18 + 12;
      var x = Math.min(width - w - 8, Math.max(8, lastPointer.x + 14));
      var y = Math.min(height - h - 8, Math.max(8, lastPointer.y + 14));
      roundRect(x, y, w, h, 5);
      ctx.fillStyle = 'rgba(52,45,36,.94)';
      ctx.fill();
      ctx.fillStyle = '#f7f1e4';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach(function (line, i) {
        ctx.fillText(shortText(line, 64), x + 9, y + 7 + i * 18);
      });
      ctx.restore();
    }
    function drawEmpty() {
      if (nodes.length > 1) return;
      ctx.save();
      ctx.fillStyle = 'rgba(112,104,90,.75)';
      ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (!docPath && !(options.getDoc && options.getDoc().textContent.trim())) {
        ctx.fillText('打开一份 Markdown 文档后生成节点图谱', width / 2, height / 2);
      } else {
        ctx.fillText('当前文档还没有节点 / 笔记 / H1–H6 标题', width / 2, height / 2 + 34);
      }
      ctx.restore();
    }
    function computeFocus() {
      focusNodes = Object.create(null);
      focusEdges = Object.create(null);
      if (hoverEdge) {
        focusEdges[hoverEdge.id] = true;
        focusNodes[hoverEdge.from] = true;
        if (hoverEdge.to && hoverEdge.to.id) focusNodes[hoverEdge.to.id] = true;
        if (focusOnly) return;
        if (hoverEdge.to && hoverEdge.to.id) walk(hoverEdge.to.id, outAdj);
        walk(hoverEdge.from, inAdj);
        return;
      }
      if (!hover) return;
      focusNodes[hover.id] = true;
      if (focusOnly) return;
      function walk(start, adj) {
        var seen = Object.create(null);
        var queue = [start];
        seen[start] = true;
        while (queue.length) {
          var id = queue.shift();
          var list = adj[id] || [];
          list.forEach(function (e) {
            focusEdges[e.id] = true;
            var next = e.from === id ? (e.to && e.to.id) : e.from;
            if (!next || seen[next]) return;
            seen[next] = true;
            focusNodes[next] = true;
            queue.push(next);
          });
        }
      }
      walk(hover.id, outAdj);
      walk(hover.id, inAdj);
    }
    function draw() {
      if (!width || !height) return;
      edges.forEach(function (e) { e._pts = null; });
      dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = currentThemeColor('--paper', '#fbf8f1');
      computeFocus();
      ctx.fillRect(0, 0, width, height);
      if (!nodes.length) { drawEmpty(); return; }
      /* 节点先画，边后画；用 even-odd 裁剪把边限制在节点矩形之外，
         既不会被节点遮挡，也不会穿过节点文字。 */
      nodes.forEach(drawNode);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      nodes.forEach(function (n) {
        var s = n._s || toScreen(n);
        ctx.rect(s.x - s.w / 2, s.y - s.h / 2, s.w, s.h);
      });
      ctx.clip('evenodd');
      edges.forEach(function (e) { if (!e.tree && !e.explicit && !e.treeDuplicate) drawEdge(e); });
      edges.forEach(function (e) { if (e.tree) drawEdge(e); });
      edges.forEach(function (e) { if (e.explicit && !e.treeDuplicate) drawEdge(e); });
      ctx.restore();
      drawToolbar();
      drawEmpty();
    }
    function scheduleDraw() {
      if (drawPending) return;
      drawPending = requestAnimationFrame(function () { drawPending = 0; draw(); });
    }

    /* ---------- geometry / events ---------- */

    function localPoint(event) {
      var r = canvas.getBoundingClientRect();
      var sx = r.width / (canvas.clientWidth || r.width || 1);
      var sy = r.height / (canvas.clientHeight || r.height || 1);
      return { x: (event.clientX - r.left) / (sx || 1), y: (event.clientY - r.top) / (sy || 1) };
    }
    function nodeAt(p) {
      for (var i = nodes.length - 1; i >= 0; i--) {
        var s = nodes[i]._s || toScreen(nodes[i]);
        if (p.x >= s.x - s.w / 2 && p.x <= s.x + s.w / 2 &&
            p.y >= s.y - s.h / 2 && p.y <= s.y + s.h / 2) return nodes[i];
      }
      return null;
    }
    function buttonAt(p) {
      for (var i = buttons.length - 1; i >= 0; i--) {
        var b = buttons[i];
        if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return b;
      }
      return null;
    }
    /* 节点与工具按钮之间有一段空隙；鼠标穿过空隙时不能立刻清掉 hover，
       否则 + 刚出现就消失，根本没机会点。 */
    function insideHoverZone(p) {
      if (!hover) return false;
      if (buttonAt(p)) return true;
      var s = hover._s || toScreen(hover);
      var bx = s.x + s.w / 2 - 4;
      var by = s.y - s.h / 2 - 25;
      if (by < 4) by = s.y + s.h / 2 + 5;
      var left = Math.min(s.x - s.w / 2, bx - 76) - 10;
      var right = Math.max(s.x + s.w / 2, bx + 22) + 10;
      var top = Math.min(s.y - s.h / 2, by) - 10;
      var bottom = Math.max(s.y + s.h / 2, by + 22) + 10;
      return p.x >= left && p.x <= right && p.y >= top && p.y <= bottom;
    }
    function nodeLinkCount(n) {
      var count = 0;
      edges.forEach(function (e) {
        if (e.contain) return;
        if (e.from === n.id || (e.to && e.to.id === n.id)) count += 1;
      });
      return count;
    }

    function activate(n) {
      if (!n) return;
      if (n.type === 'note') { if (options.jumpNote) options.jumpNote(n.annotId); return; }
      if (n.type === 'anchor') { if (options.jumpAnchor) options.jumpAnchor(n.anchorId); return; }
      if (n.type === 'heading') { if (options.jumpHeading) options.jumpHeading(n.el); else if (n.el) n.el.scrollIntoView({ behavior: SF.motion.behavior(), block: 'start' }); return; }
      if (n.type === 'url') { if (options.openExternal) options.openExternal(n.url); return; }
      if (n.type === 'doc' && !n.root) {
        if (n.missing) { toast('文档不存在：' + n.path); return; }
        if (options.openDoc) options.openDoc(n.path);
      }
    }
    function removeEdge(edge) {
      if (!edge || !edge.explicit) return;
      (sidecar.links || []).forEach(function (link) {
        if (!link || link.from !== edge.from || !link.to) return;
        if (link.to.kind === 'node' && edge.to.kind === 'node' && link.to.id === edge.to.id) link.__remove = true;
        if (link.to.kind === 'url' && edge.to.id === 'url:' + link.to.url) link.__remove = true;
        if (link.to.kind === 'doc' && edge.to.id === 'doc:' + String(link.to.path || '').replace(/\\/g, '/')) link.__remove = true;
      });
      var before = sidecar.links.length;
      sidecar.links = sidecar.links.filter(function (link) { return !link.__remove; });
      if (sidecar.links.length === before) { toast('没有找到对应的连接记录'); return; }
      saveSidecar();
      toast('连接已删除，节点保留');
      refresh(false, true);
    }
    function askDeleteNode(n) {
      if (!n) return;
      if (n.id === rootId) { toast('不能删除当前文档根节点'); return; }
      deleteTargetId = n.id;
      var text = document.getElementById('node-delete-text');
      if (text) text.textContent = '确定删除「' + (n.title || n.id) + '」？删除后相关链接会一起移除。';
      var modal = document.getElementById('node-delete-editor');
      if (modal) modal.classList.remove('hidden');
    }
    function closeDeleteNode() {
      deleteTargetId = '';
      var modal = document.getElementById('node-delete-editor');
      if (modal) modal.classList.add('hidden');
    }
    function confirmDeleteNode() {
      var n = nodeById(deleteTargetId);
      closeDeleteNode();
      if (n) deleteNode(n);
    }
    function deleteNode(n) {
      if (!n) return;
      if (n.id === rootId) { toast('不能删除当前文档根节点'); return; }
      if (n.type === 'doc' || n.type === 'url') {
        sidecar.links = (sidecar.links || []).filter(function (link) {
          if (n.type === 'url') return !(link.to && link.to.kind === 'url' && link.to.url === n.url);
          return !(link.to && link.to.kind === 'doc' && link.to.path === n.path);
        });
        saveSidecar();
        return refresh(false, true);
      }
      if (options.deleteNode && options.deleteNode(n)) {
        sidecar.links = (sidecar.links || []).filter(function (link) {
          if (link.from === n.id) return false;
          return !(link.to && link.to.kind === 'node' && link.to.id === n.id);
        });
        saveSidecar();
        refresh(false, true);
        return;
      }
      toast('删除节点失败');
    }
    function toast(text) {
      if (SF.toast) SF.toast(text);
    }

    function bindEvents() {
      canvas.addEventListener('mousemove', function (event) {
        var p = localPoint(event);
        lastPointer = p;
        if (drag) {
          var dx = p.x - drag.x, dy = p.y - drag.y;
          if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
          view.x += dx; view.y += dy;
          drag = { x: p.x, y: p.y };
          scheduleDraw();
          return;
        }
        var bh = buttonAt(p);
        var n = nodeAt(p);
        var ed = n ? null : edgeAt(p);
        if (bh || n || ed) canvas.style.cursor = 'pointer';
        else canvas.style.cursor = 'grab';
        if (bh) {
          if (hoverEdge) { hoverEdge = null; draw(); }
          return;
        }
        if (ed) {
          hover = null; hoverEdge = ed; draw();
          return;
        }
        hoverEdge = null;
        var next = n || (insideHoverZone(p) ? hover : null);
        if (next !== hover) { hover = next; draw(); }
        else if (n) { hover = n; draw(); }
      });
      canvas.addEventListener('mousedown', function (event) {
        if (event.button !== 0) return;
        var p = localPoint(event);
        var bh = buttonAt(p);
        if (bh) {
          event.preventDefault();
          if (bh.action === 'add') openLinkEditor(hover);
          else if (bh.action === 'expand') {
            var desc = hover && hover.type === 'heading' ? headingByDomId[hover.heading] : null;
            if (desc) {
              expanded[desc.domId] = !expanded[desc.domId];
              refresh();
            }
          } else if (bh.action === 'delete') {
            askDeleteNode(hover);
          }
          return;
        }
        var n = nodeAt(p);
        pressed = n;
        pressedEdge = n ? null : edgeAt(p);
        moved = false;
        drag = { x: p.x, y: p.y };
        canvas.style.cursor = 'grabbing';
        if (!n) hover = null;
        draw();
      });
      window.addEventListener('mouseup', function (event) {
        if (!drag) return;
        var p = localPoint(event);
        var n = pressed;
        var ed = pressedEdge;
        var wasMoved = moved;
        drag = null; pressed = null; pressedEdge = null; moved = false;
        canvas.style.cursor = n ? 'pointer' : 'grab';
        if (!wasMoved && n) activate(n);
        else if (!wasMoved && ed) {
          if (ed.explicit) {
            if (window.confirm('删除这条连接？只删除边，不删除两端节点。')) removeEdge(ed);
          } else {
            toast(ed.tree ? '层级连接由文档结构决定，删除标题才会删除这条边' : '自动连接请修改正文中的链接');
          }
        } else if (!wasMoved && !n) hover = null;
        draw();
      });
      canvas.addEventListener('mouseleave', function () {
        if (!drag) { hover = null; hoverEdge = null; draw(); }
      });
      canvas.addEventListener('wheel', function (event) {
        event.preventDefault();
        var p = localPoint(event);
        var old = view.scale;
        var factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        var next = Math.max(0.06, Math.min(3, old * factor));
        view.x = p.x - (p.x - view.x) * (next / old);
        view.y = p.y - (p.y - view.y) * (next / old);
        view.scale = next;
        scheduleDraw();
      }, { passive: false });
      canvas.addEventListener('dblclick', function () { fit(); });
    }

    /* ---------- sidecar and link editor ---------- */

    function sidecarPathFor(path) {
      if (!path) return '';
      return String(path).replace(/\.[^./\\]+$/, '') + '.nodes.json';
    }
    function loadSidecar(path) {
      sidecarPath = sidecarPathFor(path);
      sidecar = { version: 1, links: [] };
      if (!sidecarPath || !api || !api.available || !api.readTextFile) return Promise.resolve();
      return api.readTextFile(sidecarPath).then(function (raw) {
        if (!raw) return;
        var data = JSON.parse(raw);
        if (data && Array.isArray(data.links)) {
          sidecar = { version: 1, links: data.links.filter(function (link) {
            return link && link.from && link.to && (link.to.kind === 'node' || link.to.kind === 'url' || link.to.kind === 'doc');
          }) };
        }
      }).catch(function () { sidecar = { version: 1, links: [] }; });
    }
    function saveSidecar() {
      if (!sidecarPath || !api || !api.available || !api.writeDoc) return;
      api.writeDoc(sidecarPath, JSON.stringify(sidecar, null, 2) + '\n').catch(function (err) {
        toast('节点连接保存失败：' + (err && err.message ? err.message : err));
      });
    }
    function addExplicitLink(fromId, target) {
      var link = { id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), from: fromId, to: target };
      sidecar.links.push(link);
      saveSidecar();
      return refresh(false, true);
    }
    function linkTargetText(link) {
      if (!link || !link.to) return '';
      if (link.to.kind === 'url') return link.to.url;
      if (link.to.kind === 'doc') return basename(link.to.path);
      var n = nodeById(link.to.id);
      return n ? n.title : link.to.id;
    }
    function explicitLinksOf(n) {
      return (sidecar.links || []).filter(function (link) {
        if (link.from === n.id) return true;
        if (link.to && link.to.kind === 'node' && link.to.id === n.id) return true;
        return false;
      });
    }
    function refreshLinkList() {
      var listEl = document.getElementById('node-link-list');
      if (!listEl || !linkNode) return;
      listEl.innerHTML = '';
      var links = explicitLinksOf(linkNode);
      if (!links.length) {
        var empty = document.createElement('div');
        empty.className = 'node-link-empty';
        empty.textContent = '还没有连接。用下面的表单添加。';
        listEl.appendChild(empty);
      }
      links.forEach(function (link) {
        var row = document.createElement('div');
        row.className = 'node-link-row';
        var dir = link.from === linkNode.id ? '→ ' : '← ';
        var label = document.createElement('span');
        label.textContent = dir + linkTargetText(link);
        row.appendChild(label);
        var del = document.createElement('button');
        del.type = 'button';
        del.textContent = '×';
        del.title = '删除连接';
        del.addEventListener('click', function () {
          sidecar.links = sidecar.links.filter(function (x) { return x !== link; });
          saveSidecar();
          refresh().then(refreshLinkList);
        });
        row.appendChild(del);
        listEl.appendChild(row);
      });
    }
    function scanDocs() {
      if (docsCache) return Promise.resolve(docsCache);
      var root = options.getRoot ? options.getRoot() : '';
      if (!root || !api || !api.available || !api.listDir) return Promise.resolve([]);
      var out = [];
      var queue = [root];
      function step() {
        if (!queue.length || out.length > 240) {
          docsCache = out;
          return Promise.resolve(out);
        }
        var dir = queue.shift();
        return api.listDir(dir).then(function (entries) {
          (entries || []).forEach(function (entry) {
            if (entry.is_dir) queue.push(entry.path);
            else if (/\.md$/i.test(entry.name)) out.push({ path: entry.path, title: entry.name });
          });
          return step();
        }).catch(function () { docsCache = out; return out; });
      }
      return step();
    }
    function populateTargets() {
      if (!linkNode) return;
      var kindEl = document.getElementById('node-link-kind');
      var targetEl = document.getElementById('node-link-target');
      var urlEl = document.getElementById('node-link-url');
      if (!kindEl || !targetEl || !urlEl) return;
      var kind = kindEl.value;
      targetEl.innerHTML = '';
      var targetWrap = document.getElementById('node-link-target-wrap');
      var urlWrap = document.getElementById('node-link-url-wrap');
      if (targetWrap) targetWrap.classList.toggle('hidden', kind === 'url');
      if (urlWrap) urlWrap.classList.toggle('hidden', kind !== 'url');
      targetEl.classList.remove('hidden');
      urlEl.classList.remove('hidden');
      if (kind === 'url') return;
      if (kind === 'doc') {
        targetEl.innerHTML = '<option value="">加载文档列表…</option>';
        scanDocs().then(function (docs) {
          targetEl.innerHTML = '';
          docs.filter(function (d) { return d.path !== docPath; }).forEach(function (d) {
            var opt = document.createElement('option');
            opt.value = d.path;
            opt.textContent = d.title;
            targetEl.appendChild(opt);
          });
          if (!targetEl.children.length) targetEl.innerHTML = '<option value="">没有其他 Markdown 文档</option>';
        });
        return;
      }
      var has = false;
      nodes.forEach(function (n) {
        if (n.id === linkNode.id || n.type === 'url') return;
        var opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = TYPE_LABEL[n.type] + '：' + n.title;
        targetEl.appendChild(opt);
        has = true;
      });
      if (!has) targetEl.innerHTML = '<option value="">本文档没有其他节点</option>';
    }
    function openLinkEditor(n) {
      if (!n) return;
      linkNode = n;
      var modal = document.getElementById('node-link-editor');
      var source = document.getElementById('node-link-source');
      var title = document.getElementById('node-link-title');
      if (!modal) return;
      if (source) source.textContent = TYPE_LABEL[n.type] + '：' + n.title;
      if (title) title.textContent = '节点连接';
      var kindEl = document.getElementById('node-link-kind');
      if (kindEl) kindEl.value = 'node';
      populateTargets();
      refreshLinkList();
      modal.classList.remove('hidden');
      var targetEl = document.getElementById('node-link-target');
      if (targetEl) targetEl.focus();
    }
    function closeLinkEditor() {
      var modal = document.getElementById('node-link-editor');
      if (modal) modal.classList.add('hidden');
      linkNode = null;
    }
    function createLinkedNode(type) {
      if (!linkNode || !options.createNode) return;
      var targetId = options.createNode(type);
      if (!targetId) return;
      addExplicitLink(linkNode.id, { kind: 'node', id: targetId }).then(function () {
        refreshLinkList();
      });
    }

    function addLinkFromEditor() {
      if (!linkNode) return;
      var kindEl = document.getElementById('node-link-kind');
      var targetEl = document.getElementById('node-link-target');
      var urlEl = document.getElementById('node-link-url');
      var kind = kindEl ? kindEl.value : 'node';
      var target = null;
      if (kind === 'url') {
        var url = (urlEl && urlEl.value || '').trim();
        if (!/^(https?:|mailto:)/i.test(url)) { toast('网址需以 http://、https:// 或 mailto: 开头'); return; }
        target = { kind: 'url', url: url };
      } else if (kind === 'doc') {
        if (!targetEl || !targetEl.value) { toast('请选择其他文档'); return; }
        target = { kind: 'doc', path: targetEl.value };
      } else {
        if (!targetEl || !targetEl.value) { toast('请选择目标节点'); return; }
        target = { kind: 'node', id: targetEl.value };
      }
      if (target.kind === 'node' && target.id === linkNode.id) { toast('不能连接到自身'); return; }
      addExplicitLink(linkNode.id, target).then(function () {
        refreshLinkList();
        if (urlEl) urlEl.value = '';
      });
    }

    function refresh(force, preserveView) {
      if (force) { docsCache = null; }
      var oldView = { scale: view.scale, x: view.x, y: view.y };
      build();
      resize();
      if (preserveView && oldView.scale) {
        view.scale = oldView.scale;
        view.x = oldView.x;
        view.y = oldView.y;
        draw();
      }
      return Promise.resolve();
    }
    function resize() {
      width = wrap.clientWidth || canvas.clientWidth || 0;
      height = wrap.clientHeight || canvas.clientHeight || 0;
      if (!width || !height) return;
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      if (nodes.length) fit();
      else draw();
    }
    function load(path) {
      docPath = path || '';
      var seq = ++loadSeq;
      return loadSidecar(docPath).then(function () {
        if (seq !== loadSeq) return;
        build();
        resize();
        draw();
        /* 工作区扫描只用于标记指向不存在文档的虚边，放到后台，避免阻塞图谱打开。 */
        scanDocs().then(function () {
          if (seq !== loadSeq) return;
          build();
          resize();
          draw();
        });
      });
    }
    function resetView() { fit(); }

    canvas.style.cursor = 'grab';
    bindEvents();
    var ro = window.ResizeObserver ? new ResizeObserver(function () {
      if (canvas.offsetParent === null) return;
      resize();
    }) : null;
    if (ro) ro.observe(wrap);
    window.addEventListener('resize', function () {
      if (canvas.offsetParent !== null) { resize(); fit(); }
    });
    (function bindModal() {
      var deleteCancel = document.getElementById('node-delete-cancel');
      if (deleteCancel) deleteCancel.addEventListener('click', closeDeleteNode);
      var deleteConfirm = document.getElementById('node-delete-confirm');
      if (deleteConfirm) deleteConfirm.addEventListener('click', confirmDeleteNode);
      var close = document.getElementById('node-link-cancel');
      if (close) close.addEventListener('click', closeLinkEditor);
      var add = document.getElementById('node-link-add');
      if (add) add.addEventListener('click', addLinkFromEditor);
      var newNode = document.getElementById('node-new-note');
      if (newNode) newNode.addEventListener('click', function () { createLinkedNode('note'); });
      var newAnchor = document.getElementById('node-new-anchor');
      if (newAnchor) newAnchor.addEventListener('click', function () { createLinkedNode('anchor'); });
      var kind = document.getElementById('node-link-kind');
      if (kind) kind.addEventListener('change', populateTargets);
      var modal = document.getElementById('node-link-editor');
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') {
          var delModal = document.getElementById('node-delete-editor');
          if (delModal && !delModal.classList.contains('hidden')) { closeDeleteNode(); return; }
        }
        if (event.key === 'Escape' && modal && !modal.classList.contains('hidden')) closeLinkEditor();
      });
    })();

    var api = {
      load: load,
      refresh: refresh,
      resize: resize,
      resetView: resetView,
      setHeadingLevel: function (level, value) {
        headingLevels[level] = !!value;
        try { localStorage.setItem('sf-nodegraph-heading-levels-v2', JSON.stringify(headingLevels)); } catch (e) {}
        return refresh();
      },
      headingLevelVisible: function (level) { return headingLevels[level] !== false; },
      staticVisible: function () { return showStatic; },
      dynamicVisible: function () { return showDynamic; },
      focusOnly: function () { return focusOnly; },
      setStaticVisible: function (value) {
        showStatic = !!value;
        try { localStorage.setItem('sf-graph-show-static', showStatic ? '1' : '0'); } catch (e) {}
        return refresh();
      },
      setDynamicVisible: function (value) {
        showDynamic = !!value;
        try { localStorage.setItem('sf-graph-show-dynamic', showDynamic ? '1' : '0'); } catch (e) {}
        return refresh();
      },
      setFocusOnly: function (value) {
        focusOnly = !!value;
        try { localStorage.setItem('sf-graph-focus-only', focusOnly ? '1' : '0'); } catch (e) {}
        draw();
      },
      setShowHeadings: function (value) {
        for (var lv = 1; lv <= 6; lv++) headingLevels[lv] = !!value;
        try { localStorage.setItem('sf-nodegraph-heading-levels-v2', JSON.stringify(headingLevels)); } catch (e) {}
        return refresh();
      },
      showHeadings: function () {
        for (var lv = 1; lv <= 6; lv++) { if (headingLevels[lv] !== false) return true; }
        return false;
      },
      getNodeDetails: function (id) {
        if (docPath !== (options.getCurrentPath() || '')) return null;
        /* 图谱面板没打开时也要拿到最新的入边/出边，供编辑窗悬浮窗使用。 */
        var n = nodeById(id);
        if (!n || !api.isVisible()) build();
        n = nodeById(id);
        if (!n) return null;
        var rows = [];
        edges.forEach(function (e) {
          if (e.from !== id && (!e.to || e.to.id !== id)) return;
          var outgoing = e.from === id;
          var otherId = outgoing ? (e.to && e.to.id) : e.from;
          var other = nodeById(otherId);
          rows.push({
            edgeId: e.id,
            direction: outgoing ? 'out' : 'in',
            otherId: otherId,
            otherTitle: other ? (other.type === 'note' ? (other.quote || other.title) : other.title) : (otherId || ''),
            otherType: other ? other.type : '',
            kind: e.tree ? 'passive' : (e.auto ? 'auto' : 'active'),
            deletable: !!e.explicit
          });
        });
        rows.sort(function (a, b) { return a.direction === b.direction ? 0 : (a.direction === 'out' ? -1 : 1); });
        return {
          id: n.id, type: n.type, title: n.title,
          displayTitle: n.type === 'note' ? (n.quote || n.title) : n.title,
          active: !!n.active, note: n.note || '', edges: rows
        };
      },
      openLinkEditorById: function (id) {
        var n = nodeById(id);
        if (!n) { build(); n = nodeById(id); }
        if (n) openLinkEditor(n);
      },
      removeEdgeById: function (edgeId) {
        var e = null;
        edges.forEach(function (item) { if (item.id === edgeId) e = item; });
        if (!e || !e.explicit) return false;
        removeEdge(e);
        return true;
      },
      deleteNodeById: function (id) {
        var n = nodeById(id);
        if (!n) { build(); n = nodeById(id); }
        if (!n) return false;
        deleteNode(n);
        return true;
      },
      openLinkEditor: openLinkEditor,
      closeLinkEditor: closeLinkEditor,
      scanDocs: scanDocs,
      isVisible: function () { return canvas.offsetParent !== null; },
      debugState: function () {
        return {
          nodes: nodes.map(function (n) {
            return { id: n.id, type: n.type, title: n.title, x: n.x, y: n.y,
              w: n.w, h: n.h, screen: toScreen(n), links: (n.links || []).length };
          }),
          edges: edges.map(function (e) { return { from: e.from, to: e.to, auto: !!e.auto, contain: !!e.contain }; }),
          view: { x: view.x, y: view.y, scale: view.scale }
        };
      }
    };
    SF.nodegraph.current = api;
    return api;
  }

  return { init: init };
})();
