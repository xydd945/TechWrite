/* 知识库：扫描工作区内的 Markdown 笔记，提取 [[双链]] 与 #标签，
   并把当前笔记的关联网络渲染成可缩放、可拖拽的思维导图。

   设计借鉴 Obsidian 的 vault / wikilink / local graph：
   - 笔记即节点，`[[目标]]` 即边，标题取首个 H1，缺省用文件名；
   - 默认以「当前文档」为根，向两侧展开 N 层；双击任意节点可把它设为根；
   - 渲染用 Canvas 2D：节点不是 DOM，布局一次算完，只在缩放/拖拽/悬停时重绘，
     没有物理模拟循环，几百个节点也能稳定在 60fps。

   性能要点：
   - 扫描结果按会话缓存，保存文档时只更新该文件的解析结果；
   - 目录遍历用广度优先、分批读取，每批之后让出主线程，避免卡住输入；
   - 节点上限保护，超出时提示缩小工作区或提高过滤条件。 */
window.SF = window.SF || {};
window.SF.kb = (function () {
  'use strict';

  var SF = window.SF;
  var NOTE_LIMIT = 400;
  var READ_BATCH = 8;
  var DEPTH_MAX = 4;

  var notes = Object.create(null);   // path -> { path, title, links[], tags[], size }
  var scannedRoot = '';
  var scanning = null;
  var bridge = { openFile: function () {}, getRoot: function () { return ''; }, getCurrent: function () { return ''; } };
  var map = null;

  function baseName(path) {
    var name = SF.basename(path || '');
    return name.replace(/\.md$/i, '');
  }

  function cleanTitle(value) {
    return String(value || '')
      .replace(/[*_`~]/g, '')
      .replace(/\{no-term\}|\{无术语\}/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseNote(path, text) {
    var title = '';
    var links = [];
    var tags = [];
    var seenLink = Object.create(null);
    var seenTag = Object.create(null);
    var lines = String(text || '').split('\n');
    var fence = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
      if (fence) continue;
      if (!title) {
        var h1 = line.match(/^#\s+(.+?)\s*#*\s*$/);
        if (h1) title = cleanTitle(h1[1]);
      }
      if (line.indexOf('[[') >= 0) {
        var code = line.split(/(`+[^`]*`+)/);
        for (var c = 0; c < code.length; c += 2) {
          var re = /\[\[([^\]\n]+)\]\]/g;
          var m;
          while ((m = re.exec(code[c]))) {
            var raw = m[1].split('|')[0].split('#')[0].trim().replace(/\.md$/i, '');
            if (!raw) continue;
            var key = raw.toLowerCase();
            if (seenLink[key]) continue;
            seenLink[key] = true;
            links.push(raw);
          }
        }
      }
      var tagRe = /(^|[\s(（])#([A-Za-z0-9_\-\u3400-\u9fff\/]+)/g;
      var tm;
      while ((tm = tagRe.exec(line))) {
        var tag = tm[2];
        if (!tag || /^\d+$/.test(tag)) continue;
        if (seenTag[tag]) continue;
        seenTag[tag] = true;
        tags.push(tag);
      }
    }
    return {
      path: path,
      title: title || baseName(path),
      links: links,
      tags: tags,
      size: String(text || '').length
    };
  }

  async function scan(root, onProgress) {
    if (!SF.api || !SF.api.available || !root) return { notes: 0, links: 0, capped: false };
    var queue = [root];
    var files = [];
    var capped = false;
    while (queue.length) {
      var dir = queue.shift();
      var entries;
      try { entries = await SF.api.listDir(dir); } catch (e) { continue; }
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (entry.is_dir) queue.push(entry.path);
        else if ((entry.ext || '').toLowerCase() === 'md') files.push(entry.path);
      }
      if (files.length > NOTE_LIMIT) { files = files.slice(0, NOTE_LIMIT); capped = true; break; }
      if (onProgress) onProgress('scan', files.length, 0);
    }

    var fresh = Object.create(null);
    var done = 0;
    for (var start = 0; start < files.length; start += READ_BATCH) {
      var batch = files.slice(start, start + READ_BATCH);
      var texts = await Promise.all(batch.map(function (path) {
        return SF.api.readDoc(path).catch(function () { return ''; });
      }));
      for (var b = 0; b < batch.length; b++) {
        var path = batch[b];
        var cached = notes[path];
        var text = texts[b];
        /* 缓存命中且字数一致就复用，避免整库反复解析。 */
        if (cached && cached.size === text.length) fresh[path] = cached;
        else fresh[path] = parseNote(path, text);
      }
      done += batch.length;
      if (onProgress) onProgress('index', done, files.length);
      await new Promise(function (resolve) { setTimeout(resolve, 0); });
    }
    notes = fresh;
    scannedRoot = root;
    var linkCount = 0;
    Object.keys(notes).forEach(function (key) { linkCount += notes[key].links.length; });
    return { notes: Object.keys(notes).length, links: linkCount, capped: capped };
  }

  function noteChanged(path, text) {
    if (!path || !scannedRoot) return;
    if (!/\.md$/i.test(path)) return;
    notes[path] = parseNote(path, text);
    if (map) map.refresh();
  }

  /* ---------- 图模型 ---------- */

  function buildIndex() {
    var byBase = Object.create(null);
    var byTitle = Object.create(null);
    Object.keys(notes).forEach(function (path) {
      var note = notes[path];
      var base = baseName(path).toLowerCase();
      if (!byBase[base]) byBase[base] = path;
      var title = String(note.title || '').toLowerCase();
      if (title && !byTitle[title]) byTitle[title] = path;
    });
    return { byBase: byBase, byTitle: byTitle };
  }

  function resolve(target, index) {
    var key = String(target || '').trim().toLowerCase();
    if (!key) return '';
    return index.byBase[key] || index.byTitle[key] || '';
  }


  /* 以 root 为根，按链接方向展开 depth 层，返回节点与边。 */
  function buildGraph(rootPath, depth, includeBacklinks) {
    var index = buildIndex();
    var nodes = Object.create(null);
    var edges = [];
    var visited = Object.create(null);
    var queued = Object.create(null);

    function addNode(path, level) {
      if (!notes[path]) return null;
      if (nodes[path]) {
        if (nodes[path].level > level) nodes[path].level = level;
        return nodes[path];
      }
      var note = notes[path];
      nodes[path] = { path: path, title: note.title, level: level, links: 0, tags: note.tags };
      return nodes[path];
    }

    var rootNote = notes[rootPath];
    if (!rootNote) {
      /* 当前文档不在库里时，挑链接最多的笔记当根，保证总有图可看。 */
      var best = '';
      var bestCount = -1;
      Object.keys(notes).forEach(function (path) {
        var count = notes[path].links.length;
        if (count > bestCount) { bestCount = count; best = path; }
      });
      rootPath = best;
      rootNote = notes[rootPath];
      if (!rootNote) return { nodes: [], edges: [], root: '' };
    }

    addNode(rootPath, 0);
    queued[rootPath] = true;
    var frontier = [rootPath];
    for (var level = 0; level < depth; level++) {
      var next = [];
      frontier.forEach(function (path) {
        var note = notes[path];
        if (!note) return;
        note.links.forEach(function (target) {
          var to = resolve(target, index);
          if (!to || to === path) return;
          var edgeKey = path + '\u0000' + to;
          if (visited[edgeKey]) return;
          visited[edgeKey] = true;
          edges.push({ from: path, to: to });
          addNode(to, level + 1);
          if (!queued[to]) { queued[to] = true; next.push(to); }
        });
      });
      frontier = next;
    }
    if (includeBacklinks) {
      /* 先建一次反向索引，避免对每个节点全量扫描笔记库（O(N*M)）。 */
      var reverse = Object.create(null);
      Object.keys(notes).forEach(function (from) {
        var note = notes[from];
        note.links.forEach(function (target) {
          var to = resolve(target, index);
          if (!to) return;
          if (!reverse[to]) reverse[to] = [];
          if (reverse[to].indexOf(from) < 0) reverse[to].push(from);
        });
      });
      Object.keys(nodes).forEach(function (path) {
        (reverse[path] || []).forEach(function (from) {
          if (!notes[from]) return;
          var edgeKey = from + '\u0000' + path;
          if (visited[edgeKey]) return;
          visited[edgeKey] = true;
          edges.push({ from: from, to: path });
          addNode(from, depth + 1);
        });
      });
    }
    var list = Object.keys(nodes).map(function (key) {
      var node = nodes[key];
      node.links = notes[key] ? notes[key].links.length : 0;
      return node;
    });
    return { nodes: list, edges: edges, root: rootPath };
  }

  /* ---------- 渲染器 ---------- */

  function createMap(options) {
    var canvas = options.canvas;
    var statusEl = options.statusEl;
    var ctx = canvas.getContext('2d');
    var view = { x: 0, y: 0, scale: 1 };
    var graph = { nodes: [], edges: [], root: '' };
    var placed = Object.create(null);   // path -> {x, y, w, h, depth}
    var hovered = '';
    var dragging = null;
    var depth = 2;
    var includeBacklinks = true;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var raf = 0;
    var animStart = 0;

    function resize() {
      var rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(1);
    }

    /* 径向树布局：按叶子数分配角度，层半径随深度递增。 */
    function layout() {
      placed = Object.create(null);
      if (!graph.nodes.length) return;
      var byPath = Object.create(null);
      graph.nodes.forEach(function (node) { byPath[node.path] = node; });
      var children = Object.create(null);
      graph.nodes.forEach(function (node) { children[node.path] = []; });
      graph.edges.forEach(function (edge) {
        if (children[edge.from] && byPath[edge.to]) children[edge.from].push(edge.to);
      });
      var root = graph.root;
      if (!byPath[root]) return;

      function leafCount(path, seen) {
        if (seen[path]) return 1;
        seen[path] = true;
        var kids = children[path] || [];
        if (!kids.length) return 1;
        var total = 0;
        kids.forEach(function (kid) { total += leafCount(kid, seen); });
        return Math.max(1, total);
      }

      var RING = 150;
      function place(path, angleStart, angleEnd, level, seen) {
        if (placed[path] || !byPath[path]) return;
        var angle = (angleStart + angleEnd) / 2;
        var radius = level * RING;
        var x = Math.cos(angle) * radius;
        var y = Math.sin(angle) * radius;
        placed[path] = { x: x, y: y, depth: level, node: byPath[path] };
        if (seen[path]) return;
        seen[path] = true;
        var kids = (children[path] || []).filter(function (kid) { return !placed[kid]; });
        if (!kids.length) return;
        var weights = kids.map(function (kid) { return leafCount(kid, Object.create(null)); });
        var total = weights.reduce(function (a, b) { return a + b; }, 0) || 1;
        var cursor = angleStart;
        var span = Math.max(0.0001, angleEnd - angleStart);
        kids.forEach(function (kid, i) {
          var share = span * (weights[i] / total);
          place(kid, cursor, cursor + share, level + 1, seen);
          cursor += share;
        });
      }
      place(root, -Math.PI / 2, Math.PI * 3 / 2, 0, Object.create(null));
      /* 未被布局到的节点（反向链接等）排到外圈，避免丢失。 */
      var extra = graph.nodes.filter(function (node) { return !placed[node.path]; });
      extra.forEach(function (node, i) {
        var angle = (i / Math.max(1, extra.length)) * Math.PI * 2;
        var radius = (depth + 1) * RING;
        placed[node.path] = {
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius,
          depth: depth + 1,
          node: node
        };
      });
    }

    function nodeLabel(text) {
      var value = String(text || '');
      return value.length > 18 ? value.slice(0, 18) + '…' : value;
    }

    function draw(progress) {
      var rect = canvas.getBoundingClientRect();
      var w = rect.width;
      var h = rect.height;
      ctx.clearRect(0, 0, w, h);
      if (!graph.nodes.length) return;
      var scale = view.scale;
      ctx.save();
      ctx.translate(w / 2 + view.x, h / 2 + view.y);
      ctx.scale(scale, scale);
      var t = typeof progress === 'number' ? progress : 1;

      /* 边 */
      graph.edges.forEach(function (edge) {
        var a = placed[edge.from];
        var b = placed[edge.to];
        if (!a || !b) return;
        var ax = a.x * t, ay = a.y * t, bx = b.x * t, by = b.y * t;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        var mx = (ax + bx) / 2;
        var my = (ay + by) / 2;
        ctx.quadraticCurveTo(mx, my - 12 * t, bx, by);
        ctx.strokeStyle = 'rgba(120,130,145,' + (hovered && (edge.from === hovered || edge.to === hovered) ? 0.55 : 0.22) + ')';
        ctx.lineWidth = 1 / scale;
        ctx.stroke();
      });

      /* 节点 */
      Object.keys(placed).forEach(function (path) {
        var item = placed[path];
        var x = item.x * t, y = item.y * t;
        var label = nodeLabel(item.node.title);
        ctx.font = '600 11px "Segoe UI","Microsoft YaHei",sans-serif';
        var textWidth = ctx.measureText(label).width;
        var padX = 8, h2 = 11;
        var boxW = textWidth + padX * 2;
        var boxH = 22;
        item.w = boxW;
        item.h = boxH;
        item.sx = x;
        item.sy = y;
        var isRoot = path === graph.root;
        var isHover = path === hovered;
        var radius = 5;
        ctx.beginPath();
        var left = x - boxW / 2, top = y - boxH / 2;
        ctx.moveTo(left + radius, top);
        ctx.arcTo(left + boxW, top, left + boxW, top + boxH, radius);
        ctx.arcTo(left + boxW, top + boxH, left, top + boxH, radius);
        ctx.arcTo(left, top + boxH, left, top, radius);
        ctx.arcTo(left, top, left + boxW, top, radius);
        ctx.closePath();
        ctx.fillStyle = isRoot ? 'rgba(46,110,86,.92)'
          : isHover ? 'rgba(232,238,243,.98)'
            : 'rgba(248,249,250,.92)';
        ctx.fill();
        ctx.lineWidth = 1 / scale;
        ctx.strokeStyle = isRoot ? 'rgba(46,110,86,.9)' : 'rgba(140,150,160,.5)';
        ctx.stroke();
        ctx.fillStyle = isRoot ? '#fff' : '#33404d';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y + 0.5);
      });
      ctx.restore();
    }

    function hitTest(clientX, clientY) {
      var rect = canvas.getBoundingClientRect();
      var w = rect.width, h = rect.height;
      var x = (clientX - rect.left - w / 2 - view.x) / view.scale;
      var y = (clientY - rect.top - h / 2 - view.y) / view.scale;
      var found = '';
      Object.keys(placed).forEach(function (path) {
        var item = placed[path];
        if (x >= item.x - item.w / 2 && x <= item.x + item.w / 2 &&
            y >= item.y - item.h / 2 && y <= item.y + item.h / 2) found = path;
      });
      return found;
    }

    function requestDraw() {
      if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        draw(1);
      });
    }

    function setStatus(text) {
      if (statusEl) statusEl.textContent = text;
    }

    function refresh() {
      if (!graph.nodes.length) {
        setStatus('知识库为空：打开一个含 Markdown 笔记的工作区，或点「刷新」。');
      } else {
        setStatus(graph.nodes.length + ' 个节点 · ' + graph.edges.length + ' 条链接 · 根：' +
          (graph.root ? (notes[graph.root] ? notes[graph.root].title : baseName(graph.root)) : '—'));
      }
      requestDraw();
    }

    function rebuild(resetRoot) {
      var root = resetRoot
        ? ((options.getRoot && options.getRoot()) || graph.root || bridge.getCurrent())
        : (graph.root || (options.getRoot && options.getRoot()) || bridge.getCurrent());
      graph = buildGraph(root, depth, includeBacklinks);
      layout();
      animStart = performance.now();
      refresh();
      draw(0);
      var step = function (now) {
        var p = Math.min(1, (now - animStart) / 260);
        var eased = 1 - Math.pow(1 - p, 3);
        draw(eased);
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    canvas.addEventListener('wheel', function (event) {
      event.preventDefault();
      var factor = event.deltaY > 0 ? 0.9 : 1.1;
      view.scale = Math.max(0.4, Math.min(2.4, view.scale * factor));
      requestDraw();
    }, { passive: false });

    canvas.addEventListener('pointerdown', function (event) {
      dragging = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', function (event) {
      if (dragging) {
        view.x = dragging.vx + (event.clientX - dragging.x);
        view.y = dragging.vy + (event.clientY - dragging.y);
        requestDraw();
        return;
      }
      var path = hitTest(event.clientX, event.clientY);
      if (path !== hovered) {
        hovered = path;
        canvas.style.cursor = path ? 'pointer' : 'grab';
        requestDraw();
      }
    });
    canvas.addEventListener('pointerup', function (event) {
      if (dragging) {
        var moved = Math.abs(event.clientX - dragging.x) + Math.abs(event.clientY - dragging.y);
        dragging = null;
        if (moved < 4) {
          var path = hitTest(event.clientX, event.clientY);
          if (path) bridge.openFile(path);
        }
      }
      try { canvas.releasePointerCapture(event.pointerId); } catch (e) { /* ignore */ }
    });
    canvas.addEventListener('dblclick', function (event) {
      var path = hitTest(event.clientX, event.clientY);
      if (!path) return;
      graph.root = path;
      graph = buildGraph(path, depth, includeBacklinks);
      layout();
      animStart = performance.now();
      refresh();
    });

    if (window.ResizeObserver) {
      var ro = new ResizeObserver(function () { resize(); });
      ro.observe(canvas.parentNode || canvas);
    }
    window.addEventListener('resize', resize);

    return {
      resize: resize,
      rebuild: rebuild,
      refresh: refresh,
      draw: draw,
      setDepth: function (value) {
        depth = Math.max(1, Math.min(DEPTH_MAX, value));
        rebuild();
        return depth;
      },
      resetView: function () {
        view.x = 0;
        view.y = 0;
        view.scale = 1;
        requestDraw();
      },
      getDepth: function () { return depth; },
      setBacklinks: function (value) { includeBacklinks = !!value; rebuild(); },
      getGraph: function () { return graph; },
      getNotes: function () { return notes; },
      setRoot: function (path) {
        graph.root = path;
        rebuild();
      }
    };
  }

  function init(options) {
    if (options) {
      if (options.openFile) bridge.openFile = options.openFile;
      if (options.getRoot) bridge.getRoot = options.getRoot;
      if (options.getCurrent) bridge.getCurrent = options.getCurrent;
    }
    var canvas = document.getElementById('kb-canvas');
    var statusEl = document.getElementById('kb-status');
    if (!canvas) return null;
    map = createMap({ canvas: canvas, statusEl: statusEl, getRoot: bridge.getCurrent });
    map.resize();
    return map;
  }

  /* 首次打开面板时扫描；工作区切换后重新扫描。 */
  async function ensureScan(force) {
    var root = bridge.getRoot();
    if (!root) {
      if (map) { map.rebuild(); }
      return;
    }
    if (!force && scannedRoot === root && Object.keys(notes).length) {
      if (map) map.rebuild();
      return;
    }
    if (scanning) return scanning;
    var statusEl = document.getElementById('kb-status');
    scanning = (async function () {
      if (statusEl) statusEl.textContent = '正在索引工作区…';
      var result = await scan(root, function (phase, done, total) {
        if (!statusEl) return;
        if (phase === 'scan') statusEl.textContent = '正在扫描目录…已发现 ' + done + ' 篇';
        else statusEl.textContent = '正在索引 ' + done + '/' + total + ' 篇…';
      });
      scanning = null;
      if (map) map.rebuild();
      if (statusEl && result.capped) {
        statusEl.textContent = '笔记超过 ' + NOTE_LIMIT + ' 篇，已截断索引；建议缩小工作区范围。';
      }
    })();
    return scanning;
  }

  return {
    init: init,
    ensureScan: ensureScan,
    noteChanged: noteChanged,
    getMap: function () { return map; },
    getNotes: function () { return notes; },
    parseNote: parseNote
  };
})();
