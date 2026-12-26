/* Git-tracked collaboration stores: annotations, document metadata, users. */
window.SF = window.SF || {};
window.SF.collab = (function () {
  'use strict';

  var api = window.SF.api;
  var rootPath = '';
  var rootPromise = null;
  var generation = 0;
  var inflight = new Map();
  const metadata=new Map(),authors=[];
  let runningAuthors=0;
  var annotationTimers = Object.create(null);
  var annotationPending = Object.create(null);
  /* 每篇文档最后读到的远端版本，用于写入前检测他人改动并做标注级合并。 */
  var annotationBase = Object.create(null);

  function available() { return !!(api && api.available && api.readTextFile && api.writeTextFile); }

  function normalize(path) { return String(path || '').replace(/\\/g, '/').replace(/\/+$/, ''); }

  async function root() {
    if (rootPath) return rootPath;
    if (!rootPromise) {
      const epoch = generation;
      rootPromise = api.workspaceRoot().then(function (value) {
        if (epoch !== generation) return '';
        rootPath = normalize(value || '');
        return rootPath;
      }).catch(function () { if (epoch === generation) rootPromise = null; return ''; });
    }
    return rootPromise;
  }

  function resetRoot() {
    ++generation;
    rootPath = '';
    rootPromise = null;
    annotationBase = Object.create(null);
    Object.values(annotationTimers).forEach(clearTimeout);
    annotationTimers = Object.create(null);
    annotationPending = Object.create(null);
    inflight = new Map();
    metadata.clear();
    touches.clear();
    while (authors.length) authors.shift().done(null);
  }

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

  function fileFor(folder, docPath) {
    const name = relative(docPath);
    if (!rootPath || !name || /(^\/|:|(?:^|\/)\.\.?(?:\/|$))/.test(name)) return '';
    return absolute('.digwriter/' + folder + '/' + name + '.json');
  }

  async function readJson(file) {
    if (!available() || !file) throw Error('工作区已改变');
    const raw = await (api.readOptionalText ? api.readOptionalText(file) : api.readTextFile(file));
    if (raw === null) return {file, raw, value: null};
    const value = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error('协作数据格式不正确');
    return {file, raw, value};
  }

  async function writeJson(record, value, epoch) {
    if (epoch !== generation) return false;
    const text = JSON.stringify(value, null, 2) + '\n';
    if (record.raw === null && api.createTextFile) await api.createTextFile(record.file, text);
    else if (typeof record.raw === 'string' && api.writeDoc) await api.writeDoc(record.file, text, record.raw);
    else await api.writeTextFile(record.file, text);
    return epoch === generation;
  }

  function notifyFailure(err) {
    if (window.SF.toast) window.SF.toast('协作数据未写入，已保留原文件。' +
      (String(err).includes('DW_EDIT_CONFLICT') ? '检测到其他修改，请重试。' : String(err.message || err)));
  }

  function legacyKey(docPath) { return 'sf-desk-annotations-v1:' + docPath; }

  function legacyLoad(docPath) {
    try {
      var raw = localStorage.getItem(legacyKey(docPath));
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (err) { return []; }
  }

  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  async function loadAnnotations(docPath) {
    const epoch = generation;
    await root();
    if (epoch !== generation) return [];
    if (annotationPending[docPath]) return clone(annotationPending[docPath]);
    const file = fileFor('annotations', docPath);
    let data;
    try {
      data = (await readJson(file)).value;
      if (data && !Array.isArray(data.annotations)) throw Error('标注格式不正确');
    } catch (err) {
      if (epoch === generation) notifyFailure(err);
      return legacyLoad(docPath);
    }
    if (epoch !== generation) return [];
    if (annotationPending[docPath]) return clone(annotationPending[docPath]);
    if (data) {
      annotationBase[docPath] = {rev: Number(data.updatedAt || 0), list: clone(data.annotations)};
      return data.annotations;
    }
    const legacy = legacyLoad(docPath);
    annotationBase[docPath] = {rev: 0, list: clone(legacy)};
    if (legacy.length) await saveAnnotations(docPath, legacy, {immediate:true});
    return legacy;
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

  async function commitAnnotations(docPath, list, epoch) {
    await root();
    if (epoch !== generation) return false;
    const record = await readJson(fileFor('annotations', docPath));
    if (epoch !== generation) return false;
    const existing = record.value;
    if (existing && !Array.isArray(existing.annotations)) throw Error('标注格式不正确');
    const base = annotationBase[docPath];
    let merged = list;
    if (existing && (!base || Number(existing.updatedAt || 0) !== base.rev ||
        JSON.stringify(existing.annotations) !== JSON.stringify(base.list))) {
      merged = mergeAnnotationLists(base?.list || [], list, existing.annotations);
    }
    const updatedAt = Math.max(Date.now(), (Number(existing?.updatedAt) || 0) + 1);
    const ok = await writeJson(record, Object.assign({}, existing, {
      version: existing?.version || 1, path: relative(docPath), updatedAt, annotations: merged
    }), epoch);
    if (ok) {
      // A disk-only note has not appeared in this editor yet, so a later local
      // change must not treat its absence in the current UI as a deletion.
      annotationBase[docPath] = {rev:updatedAt, list:clone(list)};
      if (merged.length !== list.length && window.SF.toast) window.SF.toast('已合并其他协作者新增的标注');
    }
    return ok;
  }

  function startWrite(docPath) {
    clearTimeout(annotationTimers[docPath]);
    delete annotationTimers[docPath];
    const epoch = generation;
    const list = annotationPending[docPath];
    const writing = inflight.get(docPath);
    if (writing && writing.list === list) return writing.promise;
    if (!list) return Promise.resolve(true);
    const promise = Promise.resolve(writing?.promise).then(async function () {
      if (epoch !== generation) return false;
      if (annotationPending[docPath] !== list) return true;
      try {
        const ok = await commitAnnotations(docPath, list, epoch);
        if (ok && annotationPending[docPath] === list) delete annotationPending[docPath];
        return ok;
      } catch (err) {
        if (epoch === generation) notifyFailure(err);
        return false;
      }
    }).finally(function () {
      if (inflight.get(docPath)?.promise === promise) inflight.delete(docPath);
    });
    inflight.set(docPath, {promise, list});
    return promise;
  }

  function flushAnnotations(docPath, list) {
    annotationPending[docPath] = clone(list);
    return startWrite(docPath);
  }

  async function flushAll() {
    while (Object.keys(annotationPending).length) {
      const results = await Promise.all(Object.keys(annotationPending).map(startWrite));
      if (!results.every(Boolean)) return false;
    }
    return true;
  }

  function saveAnnotations(docPath, list, options) {
    if (!docPath || !Array.isArray(list)) return;
    try { localStorage.setItem(legacyKey(docPath), JSON.stringify(list)); } catch (err) { /* quota */ }
    if (!available()) return;
    if (options?.immediate) return flushAnnotations(docPath, list);
    annotationPending[docPath] = clone(list);
    clearTimeout(annotationTimers[docPath]);
    annotationTimers[docPath] = setTimeout(function () { startWrite(docPath); }, 250);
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

  // Large tab groups should never spawn a Git subprocess per tab in parallel.
  function runAuthors() {
    while (runningAuthors<2 && authors.length) {
      const {path,done,epoch}=authors.shift();
      if (epoch!==generation) {done(null);continue;}
      runningAuthors++;
      Promise.resolve().then(()=>epoch===generation ? api.gitFileAuthor(path) : null)
        .then(done,()=>done(null)).finally(()=>{runningAuthors--;runAuthors();});
    }
  }
  function authorOfFile(path) {
    return new Promise(done=>{authors.push({path,done,epoch:generation});runAuthors();});
  }
  function ensureDocMeta(docPath, options) {
    if (options?.noWrite) return metadata.get(docPath)||loadDocMeta(docPath,options);
    if (metadata.has(docPath)) return metadata.get(docPath);
    const job=loadDocMeta(docPath,options).finally(()=>{
      if (metadata.get(docPath)===job) metadata.delete(docPath);
    });
    metadata.set(docPath,job);
    return job;
  }
  async function loadDocMeta(docPath, options) {
    const epoch=generation;
    await root();
    if (epoch!==generation) return null;
    const record=await readJson(fileFor('docs',docPath));
    if (epoch!==generation) return null;
    const existing=record.value;
    if (existing?.createdBy) return Object.assign({},existing,{path:relative(docPath)});
    var gitAuthor = null;
    if (api.gitFileAuthor) {
      try { gitAuthor = gitAuthorAsUser(await authorOfFile(relative(docPath))); } catch (err) { gitAuthor = null; }
    }
    if (epoch!==generation) return null;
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
    if (!options?.noWrite) await writeJson(record, Object.assign({},existing,meta), epoch);
    return meta;
  }

  const touches=new Map();
  function touchDocMeta(docPath) {
    const epoch=generation;
    const job=Promise.resolve(touches.get(docPath)).catch(()=>null).then(()=>{
      if (generation===epoch) return commitDocMeta(docPath);
    }).finally(()=>{if(touches.get(docPath)===job)touches.delete(docPath);});
    touches.set(docPath,job);
    return job;
  }

  function pathMatch(path,from,directory) {
    const p=normalize(path).toLowerCase(),a=normalize(from).toLowerCase();
    return p===a || (directory && p.startsWith(a+'/'));
  }

  async function prepareMove(from,directory) {
    if (!await flushAll()) return false;
    const pending=[];
    for (const jobs of [metadata,touches]) for (const [path,job] of jobs)
      if (pathMatch(path,from,directory)) pending.push(job);
    await Promise.all(pending);
    return true;
  }

  function moved(from,to,directory) {
    for (const path of Object.keys(annotationBase)) {
      if (!pathMatch(path,from,directory))continue;
      const name=to+path.slice(from.length);
      annotationBase[name]=annotationBase[path];
      if (name!==path) delete annotationBase[path];
    }
    try {
      const namespace=legacyKey(''), keys=[];
      for (let i=0;i<localStorage.length;i++){
        const k=localStorage.key(i);
        if (k?.startsWith(namespace) && pathMatch(k.slice(namespace.length),from,directory)) keys.push(k);
      }
      for (const k of keys) {
        const next=legacyKey(to+k.slice(namespace.length+from.length));
        if(k===next || localStorage.getItem(next)!=null)continue;
        localStorage.setItem(next,localStorage.getItem(k));
        localStorage.removeItem(k);
      }
    } catch (_) {
      SF.toast?.('旧版标注缓存未迁移，已保留原缓存');
    }
  }
  async function commitDocMeta(docPath) {
    const epoch=generation;
    if (metadata.has(docPath)) await metadata.get(docPath);
    await root();
    if (epoch!==generation) return null;
    const record=await readJson(fileFor('docs',docPath));
    if (epoch!==generation) return null;
    const existing = record.value || await ensureDocMeta(docPath,{noWrite:true});
    if (!existing || epoch!==generation) return null;
    const author=currentAuthor();
    existing.path=relative(docPath);
    if (author) existing.lastEditor=author;
    existing.updatedAt=Date.now();
    await writeJson(record,existing,epoch);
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

  window.addEventListener('beforeunload', flushAll);

  return {
    root: root,
    resetRoot: resetRoot,
    flushAll: flushAll,prepareMove:prepareMove,moved:moved,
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
