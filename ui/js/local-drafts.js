/* Local recovery journal. Never persist remote sessions, temporary imports or credentials. */
window.SF = window.SF || {};
window.SF.localDrafts = (function () {
  'use strict';
  var database, warned = false, pending = null, timer = 0, first = 0;
  function unavailable() {
    if (warned) return;
    warned = true;
    if (SF.toast) SF.toast('本地草稿暂不可用，请及时保存到磁盘');
  }
  function open() {
    if (database) return database;
    database = new Promise(function (resolve, reject) {
      var request = indexedDB.open('digwriter-editor-recovery', 1);
      request.onupgradeneeded = function () { request.result.createObjectStore('edits'); };
      request.onsuccess = function () {
        var db = request.result;
        db.onversionchange = function () { db.close(); database = null; };
        resolve(db);
      };
      request.onblocked = request.onerror = function () { reject(request.error); };
    });
    return database;
  }
  function eligible(doc) {
    return !!(doc && doc.path && !doc.remote && !doc.temp &&
      (doc.kind === 'md' || doc.kind === 'code') && window.indexedDB && SF.api && SF.api.available);
  }
  function key(doc) {
    var path = doc.path.replace(/\\/g,'/');
    return /^(?:[a-z]:|\/\/)/i.test(path) ? path.toLowerCase() : path;
  }
  async function run(doc, mode, action) {
    if (!eligible(doc)) return;
    var id = key(doc);
    try {
      var db = await open();
      return await new Promise(function (resolve, reject) {
        var tx = db.transaction('edits', mode);
        var req = action(tx.objectStore('edits'), id);
        tx.oncomplete = function () { resolve(req.result); };
        tx.onerror = tx.onabort = function () { reject(tx.error); };
      });
    } catch (_) { unavailable(); }
  }
  function cancel() {
    clearTimeout(timer);
    first = timer = 0;
    pending = null;
  }
  function flush() {
    var work = pending;
    cancel();
    if (!work) return Promise.resolve();
    var text;
    try { text = work.snapshot(); } catch (_) { unavailable(); }
    if (typeof text !== 'string') return Promise.resolve();
    if (text === work.doc.savedMd) return remove(work.doc);
    var value = {text: text, base: work.doc.savedMd, time: Date.now()};
    return run(work.doc, 'readwrite', function (s,k) { return s.put(value,k); });
  }
  function schedule(doc, snapshot) {
    if (!eligible(doc)) return;
    if (pending && pending.doc !== doc) flush();
    if (!first) first = Date.now();
    pending = {doc: doc, snapshot: snapshot};
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(650, first + 3000 - Date.now())));
  }
  function remove(doc) {
    if (pending && pending.doc === doc) cancel();
    return run(doc,'readwrite', function (s,k) { return s.delete(k); });
  }
  async function recover(tab) {
    var draft = await run(tab,'readonly',function (s,k) { return s.get(k); });
    if (!draft || typeof draft.text !== 'string' || typeof draft.base !== 'string') return;
    if (draft.text === tab.md) { await remove(tab); return; }
    var msg = '发现「' + SF.basename(tab.path) + '」未保存的本地草稿。\n' +
      new Date(draft.time).toLocaleString() + ' · ' + draft.text.length + ' 字符\n\n' +
      (tab.md !== draft.base ? '磁盘内容也有变化。' : '') +
      '确定将草稿恢复到编辑器，保存前不会改动原文件。取消将打开磁盘版本并保留草稿。';
    if (!window.confirm(msg)) return;
    tab.md = draft.text;
    tab.savedMd = draft.base;
    tab.dirty = tab.recovered = true;
  }
  return {schedule: schedule, flush: flush, recover: recover, remove: remove};
})();
