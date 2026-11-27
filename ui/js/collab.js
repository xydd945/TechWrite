/* Git-tracked collaboration stores: annotations, document metadata, users. */
window.SF = window.SF || {};
window.SF.collab = (function () {
  'use strict';

  var api = window.SF.api;
  var rootPath = '';
  var rootPromise = null;
  var annotationTimers = Object.create(null);
  var annotationPending = Object.create(null);
  /* 每篇文档最后读到的远端版本，用于写入前检测他人改动并做标注级合并。 */
  var annotationBase = Object.create(null);

  function available() { return !!(api && api.available && api.readTextFile && api.writeTextFile); }

  function normalize(path) { return String(path || '').replace(/\\/g, '/').replace(/\/+$/, ''); }

  async function root() {
    if (rootPath) return rootPath;
    if (!rootPromise) {
      rootPromise = api.workspaceRoot().then(function (value) {
        rootPath = normalize(value || '');
        return rootPath;
      }).catch(function () { rootPromise = null; return ''; });
    }
    return rootPromise;
  }

  function resetRoot() { rootPath = ''; rootPromise = null; }

  function relative(path) {
    var p = normalize(path);
    var base = normalize(rootPath);
    if (!p) return '';
    if (base && p.toLowerCase().indexOf(base.toLowerCase() + '/') === 0) return p.slice(base.length + 1);
    return p;
  }

  function absolute(rel) {
    var base = normalize(rootPath);
    if (!base) return '';
    return base + '/' + String(rel || '').replace(/^\/+/, '');
  }

  function annFile(docPath) {
    var rel = relative(docPath);
    if (!rel) return '';
    return '.techwriter/annotations/' + rel + '.json';
  }

  function metaFile(docPath) {
    var rel = relative(docPath);
    if (!rel) return '';
    return '.techwriter/docs/' + rel + '.json';
  }

  async function readJson(rel) {
    if (!available() || !rel) return null;
    try {
      var text = await api.readTextFile(absolute(rel));
      return JSON.parse(text);
    } catch (err) {
      return null;
    }
  }

  async function writeJson(rel, value) {
    if (!available() || !rel) return false;
    try {
      await api.writeTextFile(absolute(rel), JSON.stringify(value, null, 2) + '\n');
      return true;
    } catch (err) {
      if (window.SF.toast) window.SF.toast('保存协作数据失败：' + (err && err.message ? err.message : err));
      return false;
    }
  }

  function legacyKey(docPath) { return 'sf-desk-annotations-v1:' + docPath; }

  function legacyLoad(docPath) {
    try {
      var raw = localStorage.getItem(legacyKey(docPath));
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (err) { return []; }
  }

  async function loadAnnotations(docPath) {
    await root();
    var file = annFile(docPath);
    var data = await readJson(file);
    if (data && Array.isArray(data.annotations)) {
      annotationBase[docPath] = { rev: Number(data.updatedAt || 0), list: data.annotations.slice() };
      return data.annotations;
    }
    var legacy = legacyLoad(docPath);
    if (legacy.length) {
      annotationBase[docPath] = { rev: 0, list: legacy.slice() };
      await saveAnnotations(docPath, legacy, { immediate: true });
      return legacy;
    }
    return [];
  }

  function debounceAnnotationSave(docPath, list) {
    annotationPending[docPath] = list;
    if (annotationTimers[docPath]) clearTimeout(annotationTimers[docPath]);
    annotationTimers[docPath] = setTimeout(function () {
      delete annotationTimers[docPath];
      var pending = annotationPending[docPath];
      delete annotationPending[docPath];
      if (pending) flushAnnotations(docPath, pending);
    }, 250);
  }

  /* 远端文件在本次保存前被其他协作者改过：按 annotation id 做合并，
     而不是整文件覆盖。base 是本端上次读到的列表，local 是本端当前列表，
     remote 是磁盘上的最新列表；本地删除优先，同 id 取 updatedAt 较新者。 */
  function mergeAnnotationLists(base, local, remote) {
    var byId = function (list) {
      var map = Object.create(null);
      (Array.isArray(list) ? list : []).forEach(function (item) {
        if (item && item.id) map[item.id] = item;
      });
      return map;
    };
    var baseMap = byId(base);
    var localMap = byId(local);
    var remoteMap = byId(remote);
    var removed = Object.create(null);
    Object.keys(baseMap).forEach(function (id) {
      if (!(id in localMap)) removed[id] = true;
    });
    var result = [];
    var seen = Object.create(null);
    (Array.isArray(local) ? local : []).forEach(function (item) {
      if (!item || !item.id || seen[item.id]) return;
      seen[item.id] = true;
      var other = remoteMap[item.id];
      if (other && Number(other.updatedAt || 0) > Number(item.updatedAt || 0)) result.push(other);
      else result.push(item);
    });
    (Array.isArray(remote) ? remote : []).forEach(function (item) {
      if (!item || !item.id || seen[item.id] || removed[item.id]) return;
      seen[item.id] = true;
      result.push(item);
    });
    return result;
  }

  async function flushAnnotations(docPath, list) {
    /* Resolve the workspace before deriving the relative path; otherwise an
       immediate save during workspace boot would concatenate an absolute
       path onto the workspace root. */
    await root();
    var rel = annFile(docPath);
    if (!rel) return false;
    var existing = await readJson(rel);
    var base = annotationBase[docPath];
    var merged = list;
    if (existing && Array.isArray(existing.annotations) && base
        && Number(existing.updatedAt || 0) > Number(base.rev || 0)) {
      merged = mergeAnnotationLists(base.list, list, existing.annotations);
      if (merged.length !== list.length && window.SF.toast) {
        window.SF.toast('已合并其他协作者新增的标注');
      }
    }
    var ok = await writeJson(rel, {
      version: 1,
      path: relative(docPath),
      updatedAt: Date.now(),
      annotations: merged
    });
    if (ok) annotationBase[docPath] = { rev: Date.now(), list: merged.slice() };
    return ok;
  }

  function saveAnnotations(docPath, list, options) {
    if (!docPath || !Array.isArray(list)) return;
    try { localStorage.setItem(legacyKey(docPath), JSON.stringify(list)); } catch (err) { /* quota */ }
    if (!available()) return;
    if (options && options.immediate) {
      flushAnnotations(docPath, list);
      return;
    }
    debounceAnnotationSave(docPath, list);
  }

  function currentAuthor() {
    var profile = window.SF.profile ? window.SF.profile.current() : null;
    if (!profile || !profile.id || profile.name === '未标注') return null;
    return {
      id: profile.id,
      name: profile.name,
      initials: profile.initials,
      color: profile.color
    };
  }

  function gitAuthorAsUser(author) {
    if (!author || !author.name) return null;
    var initials = window.SF.profile ? window.SF.profile.initialsOf(author.name) : (author.name.charAt(0) || '?');
    return { id: '', name: author.name, initials: initials, color: '#8b8b8b', source: 'git' };
  }

  async function ensureDocMeta(docPath, options) {
    await root();
    var rel = metaFile(docPath);
    if (!rel) return null;
    var existing = await readJson(rel);
    if (existing && existing.createdBy) return existing;
    var gitAuthor = null;
    if (api.gitFileAuthor) {
      try { gitAuthor = gitAuthorAsUser(await api.gitFileAuthor(relative(docPath))); } catch (err) { gitAuthor = null; }
    }
    var author = gitAuthor || currentAuthor();
    if (!author) {
      author = { id: '', name: '未标注', initials: '?', color: '#8b8b8b' };
    }
    /* 旧文档的创建者来自 Git 历史；仅打开文档不算“最近编辑”，
       否则每个协作者一打开就会把 lastEditor 改成自己。 */
    var editor = gitAuthor ? null : (currentAuthor() || author);
    var meta = {
      version: 1,
      path: relative(docPath),
      createdAt: Date.now(),
      createdBy: author,
      lastEditor: editor,
      updatedAt: Date.now()
    };
    if (!(options && options.noWrite)) await writeJson(rel, meta);
    return meta;
  }

  async function touchDocMeta(docPath) {
    await root();
    var rel = metaFile(docPath);
    if (!rel) return null;
    var existing = await readJson(rel) || await ensureDocMeta(docPath);
    if (!existing) return null;
    var author = currentAuthor();
    if (author) existing.lastEditor = author;
    existing.updatedAt = Date.now();
    await writeJson(rel, existing);
    return existing;
  }

  function stamp(target) {
    if (!target) return target;
    var author = currentAuthor();
    if (!author) return target;
    if (!target.authorId) {
      target.authorId = author.id;
      target.authorName = author.name;
      target.authorInitials = author.initials;
      target.authorColor = author.color;
    }
    if (!target.createdAt) target.createdAt = Date.now();
    return target;
  }

  function touch(target) {
    if (!target) return target;
    var author = currentAuthor();
    if (author) {
      target.lastEditorId = author.id;
      target.lastEditorName = author.name;
      target.lastEditorInitials = author.initials;
      target.lastEditorColor = author.color;
    }
    target.updatedAt = Date.now();
    return target;
  }

  async function users() {
    if (!available() || !api.profileUsers) return {};
    try { return await api.profileUsers(); } catch (err) { return {}; }
  }

  function authorOf(item) {
    if (!item) return null;
    if (item.authorName) {
      return {
        id: item.authorId || '',
        name: item.authorName,
        initials: item.authorInitials || (window.SF.profile ? window.SF.profile.initialsOf(item.authorName) : '?'),
        color: item.authorColor || '#8b8b8b'
      };
    }
    return null;
  }

  function beforeUnload() {
    Object.keys(annotationPending).forEach(function (docPath) {
      if (annotationPending[docPath]) flushAnnotations(docPath, annotationPending[docPath]);
    });
  }
  window.addEventListener('beforeunload', beforeUnload);

  return {
    root: root,
    resetRoot: resetRoot,
    relative: relative,
    loadAnnotations: loadAnnotations,
    saveAnnotations: saveAnnotations,
    mergeAnnotationLists: mergeAnnotationLists,
    flushAnnotations: flushAnnotations,
    ensureDocMeta: ensureDocMeta,
    touchDocMeta: touchDocMeta,
    stamp: stamp,
    touch: touch,
    users: users,
    authorOf: authorOf,
    currentAuthor: currentAuthor
  };
})();
