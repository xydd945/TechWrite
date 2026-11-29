#!/usr/bin/env node
/* 粒子力场：分支归属（同分支/异分支）与矩阵迁移测试。
   用法：
     npm install --no-save jsdom   （或在 .tools 下安装后设 NODE_PATH）
     node tools/test-particle-field.js */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://techwriter.test/doc',
  runScripts: 'outside-only'
});
const window = dom.window;
window.eval(fs.readFileSync(path.join(root, 'ui/js/particle-field.js'), 'utf8'));
const pf = window.SF.particleField;

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + (err && err.message ? err.message : String(err)));
  }
}
function makeMap(list) {
  const map = {};
  list.forEach(function (n) { map[n.id] = n; });
  return function (id) { return map[id] || null; };
}

test('FIELD_RELATIONS：只有同分支 / 异分支两组', function () {
  assert.strictEqual(pf.FIELD_RELATIONS.length, 2);
  assert.strictEqual(pf.FIELD_RELATIONS[0].key, 'same');
  assert.strictEqual(pf.FIELD_RELATIONS[1].key, 'diff');
  assert.strictEqual(pf.FIELD_RELATIONS[0].label, '同分支');
  assert.strictEqual(pf.FIELD_RELATIONS[1].label, '异分支');
});

test('branchKeyOf：一级标题各自一个分支', function () {
  const get = makeMap([
    { id: 'root', type: 'doc', parentId: null },
    { id: 'h1a', type: 'heading', headingLevel: 1, parentId: 'root' },
    { id: 'h1b', type: 'heading', headingLevel: 1, parentId: 'root' }
  ]);
  assert.strictEqual(pf.branchKeyOf({ id: 'h1a', type: 'heading', parentId: 'root' }, get, 'root'), 'h1a');
  assert.strictEqual(pf.branchKeyOf({ id: 'h1b', type: 'heading', parentId: 'root' }, get, 'root'), 'h1b');
});

test('branchKeyOf：子标题与节点上溯到所属一级标题', function () {
  const get = makeMap([
    { id: 'root', type: 'doc', parentId: null },
    { id: 'h1a', type: 'heading', headingLevel: 1, parentId: 'root' },
    { id: 'h2a', type: 'heading', headingLevel: 2, parentId: 'h1a' },
    { id: 'h3a', type: 'heading', headingLevel: 3, parentId: 'h2a' },
    { id: 'note1', type: 'note', parentId: 'h2a' },
    { id: 'anchor1', type: 'anchor', parentId: 'h3a' }
  ]);
  assert.strictEqual(pf.branchKeyOf(get('h2a'), get, 'root'), 'h1a');
  assert.strictEqual(pf.branchKeyOf(get('h3a'), get, 'root'), 'h1a');
  assert.strictEqual(pf.branchKeyOf(get('note1'), get, 'root'), 'h1a');
  assert.strictEqual(pf.branchKeyOf(get('anchor1'), get, 'root'), 'h1a');
});

test('branchKeyOf：文档/文件/URL/直接挂根的子节点跟随文档分支', function () {
  const get = makeMap([
    { id: 'root', type: 'doc', parentId: null },
    { id: 'f1', type: 'file', parentId: 'root' },
    { id: 'u1', type: 'url', parentId: 'root' },
    { id: 'a1', type: 'anchor', parentId: 'root' }
  ]);
  assert.strictEqual(pf.branchKeyOf(get('root'), get, 'root'), 'doc');
  assert.strictEqual(pf.branchKeyOf(get('f1'), get, 'root'), 'doc');
  assert.strictEqual(pf.branchKeyOf(get('u1'), get, 'root'), 'doc');
  assert.strictEqual(pf.branchKeyOf(get('a1'), get, 'root'), 'doc');
  assert.strictEqual(pf.branchKeyOf(null, get, 'root'), 'doc');
});

test('branchKeyOf：缺失父级时回退到当前节点，不抛错', function () {
  const get = function () { return null; };
  assert.strictEqual(pf.branchKeyOf({ id: 'h2x', type: 'heading', parentId: 'missing' }, get, 'root'), 'h2x');
});

test('migrateRelationMatrix：10×10 旧矩阵按对角线/非对角线均值迁移', function () {
  const keys = ['doc', 'h1', 'h2', 'h3', 'anchor', 'note', 'cite', 'file', 'url', 'misc'];
  const values = keys.map(function (_, i) {
    return keys.map(function (__, j) { return i === j ? 0.5 : -0.2; });
  });
  const out = pf.migrateRelationMatrix(keys, values);
  assert.ok(Math.abs(out.same - 0.5) < 1e-9);
  assert.ok(Math.abs(out.diff + 0.2) < 1e-9);
});

test('migrateRelationMatrix：2×2 关系矩阵按对角线读取', function () {
  const out = pf.migrateRelationMatrix(['same', 'diff'], [[0.6, 0], [0, -0.3]]);
  assert.strictEqual(out.same, 0.6);
  assert.strictEqual(out.diff, -0.3);
});

test('migrateRelationMatrix：扁平数组与非法输入', function () {
  const flat = pf.migrateRelationMatrix(['same', 'diff'], [0.4, 0, 0, -0.1]);
  assert.strictEqual(flat.same, 0.4);
  assert.strictEqual(flat.diff, -0.1);
  assert.strictEqual(pf.migrateRelationMatrix(null, null), null);
  assert.strictEqual(pf.migrateRelationMatrix(['same', 'diff'], [[1, 2, 3]]), null);
  assert.strictEqual(pf.migrateRelationMatrix(['same', 'diff'], []), null);
});

test('migrateRelationMatrix：混合非数字值只统计有效值', function () {
  const out = pf.migrateRelationMatrix(['a', 'b'], [[0.2, 'x'], ['y', 0.8]]);
  assert.strictEqual(out.same, 0.5);
  assert.strictEqual(out.diff, null);
});

test('FIELD_BASE_GROUPS：8 组，标题层级合并为「层级」', function () {
  assert.strictEqual(pf.FIELD_BASE_GROUPS.length, 8);
  const keys = pf.FIELD_BASE_GROUPS.map(function (g) { return g.key; }).join(',');
  assert.strictEqual(keys, 'doc,heading,anchor,note,cite,file,url,misc');
  const heading = pf.FIELD_BASE_GROUPS.filter(function (g) { return g.key === 'heading'; })[0];
  assert.strictEqual(heading.label, '层级');
});

test('baseGroupOf：所有标题归入 heading，其他按类型', function () {
  assert.strictEqual(pf.baseGroupOf({ type: 'heading', headingLevel: 1 }), 'heading');
  assert.strictEqual(pf.baseGroupOf({ type: 'heading', headingLevel: 6 }), 'heading');
  assert.strictEqual(pf.baseGroupOf({ type: 'doc' }), 'doc');
  assert.strictEqual(pf.baseGroupOf({ type: 'note' }), 'note');
  assert.strictEqual(pf.baseGroupOf({ type: 'unknown' }), 'misc');
  assert.strictEqual(pf.baseGroupOf(null), 'misc');
});

test('migrateBaseMatrix：旧层级带折叠到 heading 并取平均', function () {
  const oldKeys = ['doc', 'h12', 'h34', 'h56', 'anchor', 'note', 'cite', 'file', 'url', 'misc'];
  const values = oldKeys.map(function (_, i) {
    return oldKeys.map(function (__, j) {
      if (i === j) return 0.4;
      if (i === 1 && j === 2) return 0.2;
      return -0.1;
    });
  });
  const out = pf.migrateBaseMatrix(oldKeys, values, pf.FIELD_BASE_GROUPS.map(function (g) { return g.key; }));
  assert.strictEqual(out.length, 8);
  /* heading 的 3×3 块：3 个 0.4 对角 + 1 个 0.2 + 5 个 -0.1，平均 0.1 */
  assert.ok(Math.abs(out[1][1] - 0.1) < 1e-9);
  /* doc→heading 来自旧 doc→h12/h34/h56 三个 -0.1 */
  assert.ok(Math.abs(out[0][1] + 0.1) < 1e-9);
  assert.ok(Math.abs(out[0][0] - 0.4) < 1e-9);
});

test('migrateBaseMatrix：非法输入返回 null 格', function () {
  const out = pf.migrateBaseMatrix(['doc', 'heading'], [[0.3, 0.1], [0.1, 0.3]], ['doc', 'heading', 'anchor']);
  assert.strictEqual(out.length, 3);
  assert.strictEqual(out[0][0], 0.3);
  assert.strictEqual(out[2][2], null);
  const bad = pf.migrateBaseMatrix(null, null, ['doc']);
  assert.strictEqual(bad[0][0], null);
});

test('branchKeyOf：指定分支层级时按同级标题分岛', function () {
  const get = makeMap([
    { id: 'root', type: 'doc', parentId: null },
    { id: 'h1', type: 'heading', headingLevel: 1, parentId: 'root' },
    { id: 'h2a', type: 'heading', headingLevel: 2, parentId: 'h1' },
    { id: 'h2b', type: 'heading', headingLevel: 2, parentId: 'h1' },
    { id: 'h3a', type: 'heading', headingLevel: 3, parentId: 'h2a' },
    { id: 'note1', type: 'note', parentId: 'h3a' }
  ]);
  assert.strictEqual(pf.branchKeyOf(get('h2a'), get, 'root', 2), 'h2a');
  assert.strictEqual(pf.branchKeyOf(get('h2b'), get, 'root', 2), 'h2b');
  assert.strictEqual(pf.branchKeyOf(get('h3a'), get, 'root', 2), 'h2a');
  assert.strictEqual(pf.branchKeyOf(get('note1'), get, 'root', 2), 'h2a');
  /* H1 本身不在 H2 层级下，归文档分支 */
  assert.strictEqual(pf.branchKeyOf(get('h1'), get, 'root', 2), 'doc');
});

test('clusterRadius：目标盘随节点数与节点大小增长并限幅', function () {
  const one = pf.clusterRadius(1, 50, 12);
  assert.ok(one >= 70 && one <= 420);
  const nine = pf.clusterRadius(9, 50, 0);
  assert.ok(Math.abs(nine - 210) < 1e-9);
  const hundred = pf.clusterRadius(100, 50, 12);
  assert.strictEqual(hundred, 420);
  assert.strictEqual(pf.clusterRadius(0, 0, 0), 70);
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
