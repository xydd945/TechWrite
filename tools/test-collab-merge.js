#!/usr/bin/env node
/* 协作标注合并回归测试（无需真实 Tauri 环境）。
   用法：node tools/test-collab-merge.js  （需要 jsdom，见 test-markdown-ext.js 说明） */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://techwriter.test/',
  runScripts: 'outside-only'
});
const window = dom.window;
const document = window.document;

let written = null;
let remoteText = '';
let toastMsg = '';
window.localStorage.clear();
window.SF = {
  api: {
    available: function () { return true; },
    workspaceRoot: async function () { return 'C:/ws'; },
    readTextFile: async function () { return remoteText; },
    writeTextFile: async function (file, text) { written = { file: file, text: text }; return true; }
  },
  profile: { current: function () { return { id: 'u1', name: '甲', initials: 'J', color: '#111' }; } },
  toast: function (msg) { toastMsg = msg; }
};
window.eval(fs.readFileSync(path.join(root, 'ui/js/collab.js'), 'utf8'));
const collab = window.SF.collab;

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + (err && err.message ? err.message : String(err)));
  }
}
function ann(id, updatedAt, extra) {
  return Object.assign({ id: id, quote: id, updatedAt: updatedAt }, extra || {});
}
function payload(list, updatedAt) {
  return JSON.stringify({ version: 1, path: 'a.md', updatedAt: updatedAt, annotations: list });
}

(async function () {
  await test('合并：双方各自新增取并集，本地顺序在前', async function () {
    const merged = collab.mergeAnnotationLists(
      [ann('a', 1)], [ann('a', 1), ann('b', 2)], [ann('a', 1), ann('c', 3)]
    );
    assert.deepEqual(merged.map(function (x) { return x.id; }), ['a', 'b', 'c']);
  });

  await test('合并：本地删除不被远端旧版本复活', async function () {
    const merged = collab.mergeAnnotationLists([ann('a', 1), ann('b', 2)], [ann('b', 2)], [ann('a', 1), ann('b', 2)]);
    assert.deepEqual(merged.map(function (x) { return x.id; }), ['b']);
  });

  await test('合并：同 id 取 updatedAt 较新者', async function () {
    const localNewer = collab.mergeAnnotationLists([ann('a', 1)], [ann('a', 5, { note: 'local' })], [ann('a', 3, { note: 'remote' })]);
    assert.equal(localNewer[0].note, 'local');
    const remoteNewer = collab.mergeAnnotationLists([ann('a', 1)], [ann('a', 5, { note: 'local' })], [ann('a', 9, { note: 'remote' })]);
    assert.equal(remoteNewer[0].note, 'remote');
  });

  await test('flush：远端已更新时合并后再写入', async function () {
    remoteText = payload([ann('a', 100)], 100);
    await collab.loadAnnotations('C:/ws/a.md');
    const local = [ann('a', 100), ann('b', 200)];
    remoteText = payload([ann('a', 100), ann('c', 300)], 200);
    const ok = await collab.flushAnnotations('C:/ws/a.md', local);
    assert.equal(ok, true);
    const sent = JSON.parse(written.text);
    assert.deepEqual(sent.annotations.map(function (x) { return x.id; }), ['a', 'b', 'c']);
    assert.ok(toastMsg.indexOf('合并') >= 0, '缺少合并提示');
  });

  await test('flush：远端未变时保持本地删除', async function () {
    remoteText = payload([ann('a', 100), ann('b', 120)], 120);
    await collab.loadAnnotations('C:/ws/a.md');
    const ok = await collab.flushAnnotations('C:/ws/a.md', [ann('b', 120)]);
    assert.equal(ok, true);
    const sent = JSON.parse(written.text);
    assert.deepEqual(sent.annotations.map(function (x) { return x.id; }), ['b']);
  });

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  if (failed) process.exitCode = 1;
})();
