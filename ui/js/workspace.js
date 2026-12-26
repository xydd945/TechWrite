/* Lazy workspace file tree backed by Tauri commands. */
window.SF = window.SF || {};
window.SF.createWorkspace = function (options) {
  'use strict';

  var SF = window.SF;
  var api = SF.api;
  var treeEl = options.treeEl;
  var emptyEl = options.emptyEl;
  var nameEl = options.nameEl;
  var pathEl = options.pathEl;
  var onOpen = options.onOpen || function () {};

  var root = '';
  var activePath = '';
  var loaded = Object.create(null);
  var expanded = Object.create(null);
  var generation = 0, revealSerial = 0;
  var rowsByPath=new Map(), loading=new Map();
  function invalidateTree() {
    ++generation;
    ++revealSerial;
    rowsByPath.clear();
    loading.clear();
    loaded=Object.create(null);
  }
  var supported = {
    md: 1, markdown: 1, mdown: 1, txt: 1, html: 1, htm: 1, csv: 1, tsv: 1,
    v: 1, sv: 1, vh: 1, svh: 1,
    c: 1, h: 1, cpp: 1, cc: 1, cxx: 1, hpp: 1, hh: 1,
    py: 1, pyw: 1, js: 1, mjs: 1, cjs: 1, jsx: 1, ts: 1, tsx: 1,
    rs: 1, go: 1, java: 1, kt: 1, kts: 1, cs: 1, rb: 1, php: 1, lua: 1, r: 1, m: 1,
    sh: 1, bash: 1, zsh: 1, ps1: 1, bat: 1, cmd: 1,
    sql: 1, json: 1, jsonc: 1, yaml: 1, yml: 1, toml: 1, ini: 1, conf: 1, cfg: 1,
    sdc: 1, xdc: 1, f: 1, qsf: 1, ucf: 1, svt: 1, sva: 1, vho: 1, vqm: 1,
    xml: 1, xsd: 1, css: 1, scss: 1, less: 1, tcl: 1, vhd: 1, vhdl: 1,
    cir: 1, drawio: 1, dio: 1,
    pdf: 1, png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, bmp: 1, svg: 1
  };

  function sep() { return root.indexOf('\\') >= 0 ? '\\' : '/'; }
  function join(a, b) { return String(a).replace(/[\\/]+$/, '') + sep() + b; }
  function norm(p) { return String(p || '').replace(/\\/g, '/'); }
  function displayName(path) { return SF.basename(path) || path; }

  function cleanPath(path) {
    var value = String(path || '');
    if (/^\\\\\?\\UNC\\/i.test(value)) return '\\\\' + value.slice(8);
    if (/^\\\\\?\\/i.test(value)) return value.slice(4);
    return value;
  }
  function shorten(path, max) {
    var value = cleanPath(path);
    if (value.length <= max) return value;
    var tail = Math.floor(max * 0.58);
    return value.slice(0, max - tail - 1) + '…' + value.slice(-tail);
  }

  function setHeader() {
    if (nameEl) nameEl.textContent = root ? displayName(cleanPath(root)) : '工作区';
    if (pathEl) {
      // Keep the full path available on hover without exposing the user profile in the tree.
      var clean = cleanPath(root);
      var drive = /^[a-z]:/i.exec(clean);
      pathEl.textContent = root ? (drive ? drive[0] + '  /  …  /  ' + displayName(clean) :
        shorten(clean.replace(/^([\\/]{1,2})(?:home|Users)[\\/][^\\/]+/i, '~'), 46)) : '—';
      pathEl.title = cleanPath(root);
    }
    if (emptyEl) emptyEl.style.display = root ? 'none' : 'block';
  }

  var treeIcons = {
    folder:'M2 6V4h7l2 2h11v13H2ZM2 9h20',
    md:'M6 3h9l4 4v14H6ZM14 3v5h5M9 12h7M9 16h5',
    pdf:'M6 3h9l4 4v14H6ZM14 3v5h5M9 17c5-8 1-9 2-6s3 5 5 4-5-1-7 2',
    hdl:'M6 6h12v12H6ZM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3M9 9h6v6H9Z',
    code:'m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18',
    diagram:'M4 4h6v6H4ZM14 14h6v6h-6ZM7 10v7h7M14 4h6v6h-6Z',
    image:'M3 4h18v16H3ZM3 16l5-6 6 6 3-3 4 4M15 8h.1',
    file:'M6 3h9l4 4v14H6ZM14 3v5h5'
  };
  function iconFor(entry) {
    var ext = (entry.ext || '').toLowerCase();
    var kind = entry.is_dir ? 'folder' : /^(md|markdown|mdown)$/.test(ext) ? 'md' : ext === 'pdf' ? 'pdf' :
      /^(v|sv|svh|vh|vhdl?|xdc|sdc)$/.test(ext) ? 'hdl' :
      /^(c|cpp|h|hpp|js|ts|py|rs|tcl|json)$/.test(ext) ? 'code' :
      /^(cir|drawio|dio)$/.test(ext) ? 'diagram' : /^(png|svg|jpe?g|gif|webp|bmp)$/.test(ext) ? 'image' : 'file';
    return '<svg class="file-glyph glyph-' + kind + '" viewBox="0 0 24 24" aria-hidden="true"><path d="' + treeIcons[kind] + '"/></svg>';
  }

  function makeRow(entry, depth) {
    var row = document.createElement('div');
    var isDir = !!entry.is_dir;
    var isSupported = !isDir && !!supported[(entry.ext || '').toLowerCase()];
    row.className = 'tree-row ' + (isDir ? 'dir' : 'file') + (isSupported || isDir ? '' : ' unsupported');
    rowsByPath.set(entry.path,row);
    row.dataset.path = entry.path;
    row.dataset.dir = isDir ? '1' : '0';
    row.dataset.depth = String(depth);
    row.style.setProperty('--depth', String(depth));
    row.innerHTML =
      '<span class="tree-caret' + (isDir ? '' : ' empty') + '"></span>' +
      '<span class="tree-icon">' + iconFor(entry) + '</span>' +
      '<span class="tree-name">' + SF.escapeHtml(entry.name) + '</span>' +
      (!isDir && entry.ext ? '<span class="tree-ext">' + SF.escapeHtml(entry.ext) + '</span>' : '');
    row.title = entry.path;
    var frag = document.createDocumentFragment();
    frag.appendChild(row);
    if (isDir) {
      var kids = document.createElement('div');
      kids.className = 'tree-children collapsed';
      frag.appendChild(kids);
    }
    return frag;
  }

  function findRow(path) {
    return rowsByPath.get(path) || null;
  }

  function loadChildren(path,container,depth) {
    if (loading.has(path)) return loading.get(path);
    const epoch=generation;
    const task=api.listDir(path).then(entries=>{
      if (epoch!==generation || !treeEl.contains(container)) return;
      const chunk=document.createDocumentFragment();
      entries.forEach(entry=>chunk.appendChild(makeRow(entry,depth)));
      container.replaceChildren(chunk);
      loaded[path]=true;
    }).finally(()=>{if (loading.get(path)===task) loading.delete(path);});
    loading.set(path,task);
    return task;
  }

  async function expandRow(row, force) {
    if (!row || row.dataset.dir !== '1') return;
    var kids = row.nextElementSibling;
    if (!kids || !kids.classList.contains('tree-children')) return;
    var path = row.dataset.path;
    var wasOpen = row.classList.contains('open');
    if (!force && wasOpen) {
      row.classList.remove('open');
      kids.classList.add('collapsed');
      expanded[path] = false;
      return;
    }
    row.classList.add('open');
    kids.classList.remove('collapsed');
    expanded[path] = true;
    if (!loaded[path]) {
      const epoch=generation;
      var depth = (parseInt(row.dataset.depth, 10) || 0) + 1;
      try {
        await loadChildren(path, kids, depth);
      } catch (err) {
        if (generation!==epoch) return;
        SF.toast(err && err.message ? err.message : String(err));
        row.classList.remove('open');
        kids.classList.add('collapsed');
      }
    }
  }

  async function loadRoot(prepared) {
    invalidateTree();
    const epoch=generation;
    if (!root) {
      treeEl.innerHTML = '';
      setHeader();
      return;
    }
    try {
      var entries = Array.isArray(prepared) ? prepared : await api.listDir(root);
      if (epoch!==generation) return;
      rowsByPath.clear();
      treeEl.innerHTML = '';
      loaded[root] = true;
      if (!entries.length) {
        treeEl.innerHTML = '<div class="tree-empty">工作区为空，点击「新建」创建文档。</div>';
        return;
      }
      const chunk=document.createDocumentFragment();
      entries.forEach(entry=>chunk.appendChild(makeRow(entry,0)));
      treeEl.appendChild(chunk);
      var keep = Object.keys(expanded).filter(function (p) { return expanded[p]; })
        .sort(function (a, b) { return a.length - b.length; });
      for (var i = 0; i < keep.length; i++) {
        if (epoch!==generation) return;
        var row = findRow(keep[i]);
        if (row) await expandRow(row, true);
      }
      if (epoch===generation && activePath) setActive(activePath);
    } catch (err) {
      if (epoch!==generation) return;
      treeEl.innerHTML = '<div class="tree-empty">无法读取工作区：' + SF.escapeHtml(err && err.message ? err.message : String(err)) + '</div>';
    }
  }

  async function setRoot(path,prepared) {
    root = path || '';
    activePath = '';
    loaded = Object.create(null);
    expanded = Object.create(null);
    setHeader();
    await loadRoot(prepared);
  }

  async function reveal(path) {
    if (!root || !path) return;
    const serial=++revealSerial;
    var rootNorm = norm(root).replace(/\/+$/, '');
    var pathNorm = norm(path);
    if (!pathNorm.toLowerCase().startsWith(rootNorm.toLowerCase()+'/')) return;
    var rel = pathNorm.slice(rootNorm.length).replace(/^\//, '');
    var parts = rel.split('/');
    parts.pop();
    var current = root;
    for (var i = 0; i < parts.length; i++) {
      current = join(current, parts[i]);
      var row = findRow(current);
      if (!row) break;
      if (!row.classList.contains('open') || !loaded[current]) await expandRow(row,true);
      if (serial!==revealSerial) return;
    }
    setActive(path);
  }

  function setActive(path) {
    activePath = path || '';
    SF.$$('.tree-row.active', treeEl).forEach(function (row) { row.classList.remove('active'); });
    var row = findRow(activePath);
    if (row) {
      row.classList.add('active');
      row.scrollIntoView({ block: 'nearest' });
    }
  }

  /* 右键菜单不在这里做：文件树的菜单由 app.js 统一开（ctxHdlGroup），
     同一个树挂两个 contextmenu 会开出两个菜单。 */

  treeEl.addEventListener('click', function (event) {
    var row = event.target.closest ? event.target.closest('.tree-row') : null;
    if (!row) return;
    if (row.dataset.dir === '1') {
      expandRow(row, false);
      return;
    }
    var ext = SF.extname(row.dataset.path);
    if (!supported[ext]) {
      SF.toast('暂不支持该文件类型');
      return;
    }
    onOpen(row.dataset.path);
  });

  function clear() {
    invalidateTree();
    root = '';
    activePath = '';
    loaded = Object.create(null);
    expanded = Object.create(null);
    treeEl.innerHTML = '';
    setHeader();
  }

  function setUnavailable(message) {
    invalidateTree();
    root = '';
    setHeader();
    if (emptyEl) emptyEl.style.display = 'none';
    treeEl.innerHTML = '<div class="tree-empty">' + SF.escapeHtml(message) + '</div>';
  }

  setHeader();

  return {
    setRoot: setRoot,
    clear: clear,
    refresh: loadRoot,
    reveal: reveal,
    setActive: setActive,
    getRoot: function () { return root; },
    getActiveDir: function () {
      if (!root) return '';
      if (!activePath) return root;
      var dir = SF.dirname(activePath);
      return dir && dir.length >= root.length ? dir : root;
    },
    setUnavailable: setUnavailable
  };
};
