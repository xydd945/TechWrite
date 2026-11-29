#!/usr/bin/env node
/* 智能右键菜单策略层测试（纯逻辑：场景谓词 / 主菜单预算 / “更多操作” / 使用频次）。
   用法：
     npm install --no-save jsdom   （或在 .tools 下安装后设 NODE_PATH）
     node tools/test-ctx-menu.js */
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
window.eval(fs.readFileSync(path.join(root, 'ui/js/ctxmenu.js'), 'utf8'));
const ctxmenu = window.SF.ctxmenu;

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
function group(title, items) {
  return { title: title, items: items.filter(Boolean) };
}
function item(label, opts) {
  const out = { label: label, action: function () {} };
  if (opts) Object.keys(opts).forEach(function (k) { out[k] = opts[k]; });
  return out;
}
function flat(groups) {
  const out = [];
  (groups || []).forEach(function (g) { (g.items || []).forEach(function (it) { out.push(it); }); });
  return out;
}
function labels(groups) { return flat(groups).map(function (it) { return it.label; }); }
function reset() { ctxmenu.resetUsage(); ctxmenu.setSmartEnabled(true); }

test('when=false 的条目彻底移除（不进更多）', function () {
  reset();
  const out = ctxmenu.apply([
    group('A', [item('保留'), item('隐藏', { when: function () { return false; } })])
  ], { zone: 'z' });
  assert.deepStrictEqual(labels(out.main), ['保留']);
  assert.deepStrictEqual(labels(out.more), []);
});

test('disabled 条目在智能模式下进“更多”', function () {
  reset();
  const out = ctxmenu.apply([
    group('A', [item('可用'), item('置灰', { disabled: true })])
  ], { zone: 'z' });
  assert.deepStrictEqual(labels(out.main), ['可用']);
  assert.deepStrictEqual(labels(out.more), ['置灰']);
});

test('关闭智能模式后保留置灰项、且不产生“更多”', function () {
  reset();
  ctxmenu.setSmartEnabled(false);
  const out = ctxmenu.apply([
    group('A', [item('可用'), item('置灰', { disabled: true })])
  ], { zone: 'z' });
  assert.deepStrictEqual(labels(out.main), ['可用', '置灰']);
  assert.strictEqual(out.more.length, 0);
  assert.strictEqual(out.stats.smart, false);
  ctxmenu.setSmartEnabled(true);
});

test('rank:2 固定进“更多”，并保留原组标题', function () {
  reset();
  const out = ctxmenu.apply([
    group('主组', [item('主操作')]),
    group('次要组', [item('次要操作', { rank: 2 })])
  ], { zone: 'z' });
  assert.deepStrictEqual(labels(out.main), ['主操作']);
  assert.strictEqual(out.more.length, 1);
  assert.strictEqual(out.more[0].title, '次要组');
  assert.deepStrictEqual(labels(out.more), ['次要操作']);
});

test('rank 函数按上下文定级', function () {
  reset();
  const groups = [group('G', [
    item('无选区专用', { rank: function (c) { return c.hasSelection ? 2 : 1; } }),
    item('有选区专用', { rank: function (c) { return c.hasSelection ? 1 : 2; } })
  ])];
  const caret = ctxmenu.apply(groups, { zone: 'z', hasSelection: false });
  assert.deepStrictEqual(labels(caret.main), ['无选区专用']);
  const sel = ctxmenu.apply(groups, { zone: 'z', hasSelection: true });
  assert.deepStrictEqual(labels(sel.main), ['有选区专用']);
});

test('主菜单预算：最多 3 组 / 14 项，其余进“更多”', function () {
  reset();
  const groups = [];
  for (let g = 0; g < 5; g++) {
    const items = [];
    for (let i = 0; i < 5; i++) items.push(item('g' + g + '-i' + i));
    groups.push(group('G' + g, items));
  }
  const out = ctxmenu.apply(groups, { zone: 'z' });
  assert.ok(out.main.length <= 3, '主菜单组数超限');
  assert.ok(flat(out.main).length <= 14, '主菜单条目超限');
  assert.strictEqual(flat(out.main).length + flat(out.more).length, 25);
  assert.ok(out.more.length >= 1);
});

test('空组被丢弃', function () {
  reset();
  const out = ctxmenu.apply([
    group('空组', []),
    group('有内容', [item('x')]),
    group('只有隐藏项', [item('y', { when: function () { return false; } })])
  ], { zone: 'z' });
  assert.strictEqual(out.main.length, 1);
  assert.strictEqual(out.main[0].title, '有内容');
});

test('全部条目不可用时主菜单为空，交由应用菜单兜底', function () {
  reset();
  const out = ctxmenu.apply([
    group('A', [item('a1', { disabled: true }), item('a2', { disabled: true })]),
    group('B', [item('b1', { disabled: true })])
  ], { zone: 'z' });
  assert.strictEqual(flat(out.main).length, 0);
  assert.strictEqual(flat(out.more).length, 3);
});

test('when 助手：fileKind / nodeType / edgeKind', function () {
  reset();
  const groups = [group('F', [
    item('cir', { when: ctxmenu.when.fileKind('cir') }),
    item('drawio', { when: ctxmenu.when.fileKind('drawio') }),
    item('node-doc', { when: ctxmenu.when.nodeType('doc') }),
    item('edge-explicit', { when: ctxmenu.when.edgeKind('explicit') })
  ])];
  const cir = ctxmenu.apply(groups, { zone: 'z', fileKind: 'cir' });
  assert.deepStrictEqual(labels(cir.main), ['cir']);
  const graph = ctxmenu.apply(groups, { zone: 'z', node: { type: 'doc' }, edge: { kind: 'explicit' } });
  assert.deepStrictEqual(labels(graph.main), ['node-doc', 'edge-explicit']);
});

test('重复 id 只保留第一个', function () {
  reset();
  const out = ctxmenu.apply([
    group('A', [item('一', { id: 'same' }), item('二', { id: 'same' })])
  ], { zone: 'z' });
  assert.deepStrictEqual(labels(out.main), ['一']);
});

test('缺少 id 时按 label 生成稳定 id', function () {
  reset();
  const out = ctxmenu.apply([group('A', [item('打开文档')])], { zone: 'z' });
  assert.ok(out.main[0].items[0].id);
  assert.strictEqual(out.main[0].items[0].id, out.main[0].items[0].id);
});

test('使用频次 ≥3 时在组内提前，且不跨组', function () {
  reset();
  const groups = [
    group('A', [item('甲', { id: 'a' }), item('乙', { id: 'b' }), item('丙', { id: 'c' })]),
    group('B', [item('丁', { id: 'd' })])
  ];
  ctxmenu.noteUse('z', 'c');
  ctxmenu.noteUse('z', 'c');
  let out = ctxmenu.apply(groups, { zone: 'z' });
  assert.deepStrictEqual(labels(out.main), ['甲', '乙', '丙', '丁'], '未达阈值不应重排');
  ctxmenu.noteUse('z', 'c');
  out = ctxmenu.apply(groups, { zone: 'z' });
  assert.deepStrictEqual(labels(out.main), ['丙', '甲', '乙', '丁']);
  assert.strictEqual(ctxmenu.usageCount('z', 'c'), 3);
});

test('resetUsage 后恢复声明顺序', function () {
  reset();
  const groups = [group('A', [item('甲', { id: 'a' }), item('乙', { id: 'b' })])];
  for (let i = 0; i < 3; i++) ctxmenu.noteUse('z', 'b');
  assert.deepStrictEqual(labels(ctxmenu.apply(groups, { zone: 'z' }).main), ['乙', '甲']);
  ctxmenu.resetUsage();
  assert.deepStrictEqual(labels(ctxmenu.apply(groups, { zone: 'z' }).main), ['甲', '乙']);
});

test('“更多”条目保留 children 子菜单', function () {
  reset();
  const sub = [item('子1'), item('子2')];
  const out = ctxmenu.apply([
    group('A', [item('主操作'), item('插入寄存器', { rank: 2, children: sub })])
  ], { zone: 'z' });
  assert.deepStrictEqual(labels(out.main), ['主操作']);
  assert.strictEqual(out.more[0].items[0].children.length, 2);
});

test('smartEnabled 默认开启，可持久化关闭', function () {
  reset();
  assert.strictEqual(ctxmenu.smartEnabled(), true);
  ctxmenu.setSmartEnabled(false);
  assert.strictEqual(ctxmenu.smartEnabled(), false);
  ctxmenu.setSmartEnabled(true);
});

test('空输入返回空结果', function () {
  reset();
  const out = ctxmenu.apply([], { zone: 'z' });
  assert.strictEqual(out.main.length, 0);
  assert.strictEqual(out.more.length, 0);
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
