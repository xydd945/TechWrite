#!/usr/bin/env node
/* 文档健康度体检回归（v1.27.0 D.2）。
   用法：
     npm install --no-save jsdom   （或在 .tools 下安装后设 NODE_PATH）
     node tools/test-health-report.js

   断言跑的是真实模块（不重写逻辑）：
     - 纯函数与 6 类口径来自 ui/js/markdown.js（jsdom 载入 vendor + core.js + markdown.js，
       做法同 tools/test-figure-list.js / test-markdown-ext.js）；
     - H6 的「按目录一次 listDir / 读取失败标已跳过」来自 ui/js/app.js 的真实函数体
       （从源码抽出 healthAssetCandidates / healthDirOf / healthDirJoin / collectHealthAssets
       在 jsdom 里装上再调用，与 test-figure-list.js 同一手法）；
     - 真实文档口径：docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md。
   A6 判据：同一夹具下 H1 条数 == reviewListMarkdown 断链条数（同源同集合）。 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body><div id="doc"></div></body></html>', {
  url: 'https://digwriter.test/doc',
  runScripts: 'outside-only'
});
const window = dom.window;
const document = window.document;
window.SF = {
  $$: function (selector, scope) {
    return Array.prototype.slice.call((scope || document).querySelectorAll(selector));
  }
};
function load(rel) {
  window.eval(fs.readFileSync(path.join(root, rel), 'utf8'));
}
load('ui/vendor/marked.min.js');
load('ui/vendor/turndown.js');
load('ui/vendor/turndown-plugin-gfm.js');
load('ui/js/core.js');
load('ui/js/markdown.js');
const md = window.SF.markdown;
window.SF.toast = function (message) { (window.__toasts = window.__toasts || []).push(String(message)); };
assert.ok(md && typeof md.healthReportMarkdown === 'function', 'ui/js/markdown.js 未导出 healthReportMarkdown（D.2 缺失）');
assert.ok(typeof md.healthReportGroups === 'function', 'ui/js/markdown.js 未导出 healthReportGroups');

const appSource = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'ui/css/app.css'), 'utf8');
const spaceFibrePath = path.join(root, 'docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md');
const spaceFibreSource = fs.readFileSync(spaceFibrePath, 'utf8');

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
/* collectHealthAssets 是 async：用 await 包一层（本脚本末尾串行跑完再汇总）。 */
const asyncTests = [];
function testAsync(name, fn) { asyncTests.push({ name: name, fn: fn }); }

/* ---------------- 从 app.js 抽真实函数体（H6 的目录扫描） ---------------- */

function fnText(source, name) {
  let idx = source.indexOf('function ' + name + '(');
  assert.ok(idx >= 0, 'app.js 中找不到 function ' + name);
  /* collectHealthAssets 是 `async function`：必须连 async 一起切出来，否则 await 非法。 */
  if (source.slice(Math.max(0, idx - 6), idx) === 'async ') idx -= 6;
  const start = source.indexOf('{', idx);
  assert.ok(start > 0, name + ' 没有函数体');
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(idx, i + 1);
    }
  }
  throw new Error('未闭合的函数：' + name);
}
const assetExtRe = appSource.match(/var HEALTH_ASSET_LINK_EXT = \/[^\n]*\/[a-z]*;/);
assert.ok(assetExtRe, 'app.js 中找不到 HEALTH_ASSET_LINK_EXT');
window.eval(assetExtRe[0]);
['healthAssetCandidates', 'healthDirOf', 'healthDirJoin', 'collectHealthAssets'].forEach(function (name) {
  window.eval(fnText(appSource, name));
  assert.strictEqual(typeof window[name], 'function', '真实函数体装载失败：' + name);
});

/* ---------------- 夹具：6 类各 1 条 + 4 条围栏反例 + 1 个正常图 ---------------- */

const FIXTURE = [
  '# 体检夹具',
  '',
  '## 1 图与表',
  '',
  '![正常图](ok.png)',
  '^ 图 1 已题注已引用 {#fig:ok}',
  '',
  '![缺题注](nocap.png)',
  '',
  '![未引用](unused.png)',
  '^ 图 2 未被引用 {#fig:unused}',
  '',
  '正文引用：/ref{fig:ok}、/ref{tab:bad}、/ref{nope}、/ref{fig-ghost-9}。',
  '',
  '[框图](block.drawio)',
  '',
  '| 列 A | 列 B |',
  '| --- | --- |',
  '| a | b |',
  '| c |',
  '',
  '^ 表 1 列数不齐 {#tab:bad}',
  '',
  '```text',
  '/ref{infence}',
  '^ 图 9 围栏内 {#fig:dummy}',
  '| 列 A | 列 B |',
  '| --- | --- |',
  '| 1 |',
  '![](missing-in-fence.png)',
  '```',
  ''
].join('\n');

const TERMS = [{ zh: '未使用术语', en: 'unused-term', aliases: [] }];

/* 夹具目录：mock listDir 返回 ok.png/nocap.png/unused.png，缺 block.drawio。 */
function mockApi(names, options) {
  const opts = options || {};
  const calls = [];
  return {
    calls: calls,
    available: opts.available !== false,
    listDir: function (dir) {
      calls.push(dir);
      if (opts.throws) return Promise.reject(new Error(opts.throws));
      return Promise.resolve(names.map(function (name) {
        return { name: name, isDir: false };
      }));
    }
  };
}

const fixtureReport = md.healthReportGroups({
  source: FIXTURE,
  terms: TERMS,
  missingAssets: [{ path: 'block.drawio', line: 14 }]
});
const fixtureMarkdown = md.healthReportMarkdown({
  source: FIXTURE,
  terms: TERMS,
  missingAssets: [{ path: 'block.drawio', line: 14 }]
});

/* ---------------- A5：6 类各 1 条 ---------------- */

test('A5-6 类分组：恰好 6 个 ## 分组，每组恰好 1 条', function () {
  const heads = fixtureMarkdown.split('\n').filter(function (line) { return /^## /.test(line); });
  assert.strictEqual(heads.length, 6, '应有 6 个分组标题，实际：\n' + heads.join('\n'));
  const titles = ['断链引用', '缺题注图表', '未被引用图表', '表格列数不齐', '术语未使用与别名冲突', '资源缺失'];
  titles.forEach(function (title) {
    assert.ok(heads.some(function (head) { return head.indexOf(title) >= 0; }),
      '缺少分组：' + title + '；实际 ' + JSON.stringify(heads));
  });
  fixtureReport.groups.forEach(function (group) {
    assert.strictEqual(group.items.length, 1, group.title + ' 应有 1 条，实际 ' + group.items.length);
  });
});

test('A5-H1 断链 1 条：/ref{nope} 命中，锚点与自动编号不误报', function () {
  const group = fixtureReport.groups.filter(function (g) { return g.key === 'refs'; })[0];
  assert.strictEqual(group.items.length, 1);
  assert.ok(/nope/.test(group.items[0].text), 'H1 应点名 nope：' + group.items[0].text);
  assert.strictEqual(/fig:ok/.test(fixtureMarkdown), false, '/ref{fig:ok} 有锚点，不应算断链');
});

test('A5-H2 缺题注 1 条：只报 nocap.png 那个图', function () {
  const group = fixtureReport.groups.filter(function (g) { return g.key === 'caption'; })[0];
  assert.strictEqual(group.items.length, 1, 'H2 应恰好 1 条，实际 ' + group.items.length);
  assert.strictEqual(group.items[0].line, 7, '缺题注图应在第 8 行（0 基 7）');
});

test('A5-H3 未被引用 1 条：{fig:unused}；已引用的 {fig:ok} 不报', function () {
  const group = fixtureReport.groups.filter(function (g) { return g.key === 'unused'; })[0];
  assert.strictEqual(group.items.length, 1);
  assert.ok(/fig:unused/.test(group.items[0].text), 'H3 应点名 fig:unused：' + group.items[0].text);
});

test('A5-H4 表格列数不齐 1 条：每张表只报首条不符行，分隔行不算数据行', function () {
  const group = fixtureReport.groups.filter(function (g) { return g.key === 'table'; })[0];
  assert.strictEqual(group.items.length, 1, 'H4 应恰好 1 条，实际 ' + group.items.length);
  assert.ok(/期望 2 列，本行 1 列/.test(group.items[0].text), 'H4 文案应含期望/实际列数：' + group.items[0].text);
});

test('A5-H5 术语未使用 1 条（术语表里有、正文没出现）', function () {
  const group = fixtureReport.groups.filter(function (g) { return g.key === 'term'; })[0];
  assert.strictEqual(group.items.length, 1);
  assert.ok(/未使用术语/.test(group.items[0].text), 'H5 应点名未使用术语：' + group.items[0].text);
});

test('A5-H5 别名冲突：两条目共享同一别名时报 1 条冲突', function () {
  const report = md.healthReportGroups({
    source: FIXTURE,
    terms: [{ zh: '术语甲', aliases: ['shared-alias'] }, { zh: '术语乙', aliases: ['shared-alias'] }]
  });
  const group = report.groups.filter(function (g) { return g.key === 'term'; })[0];
  const conflicts = group.items.filter(function (item) { return item.tag === '别名冲突'; });
  assert.strictEqual(conflicts.length, 1, '应报 1 条别名冲突，实际 ' + JSON.stringify(group.items));
  assert.ok(/shared-alias/.test(conflicts[0].text));
});

test('A5-H6 资源缺失 1 条：按目录分组的缺失文件（block.drawio）', function () {
  const group = fixtureReport.groups.filter(function (g) { return g.key === 'asset'; })[0];
  assert.strictEqual(group.items.length, 1);
  assert.ok(/block\.drawio/.test(group.items[0].text), 'H6 应点名 block.drawio：' + group.items[0].text);
});

/* ---------------- A5：4 条围栏反例 0 命中 ---------------- */

test('A5-反例 围栏内的 /ref{infence}、{#fig:dummy}、伪表格、![](missing-in-fence.png) 全部 0 命中', function () {
  assert.strictEqual(fixtureMarkdown.indexOf('infence'), -1, '围栏内 /ref 不应计入 H1');
  assert.strictEqual(fixtureMarkdown.indexOf('fig:dummy'), -1, '围栏内 {#fig:dummy} 不应成为图');
  assert.strictEqual(fixtureMarkdown.indexOf('missing-in-fence'), -1, '围栏内图片不应计入 H6');
  const tableGroup = fixtureReport.groups.filter(function (g) { return g.key === 'table'; })[0];
  assert.strictEqual(tableGroup.items.length, 1, '围栏内伪表格不应产生第 2 条 H4');
  const captionGroup = fixtureReport.groups.filter(function (g) { return g.key === 'caption'; })[0];
  assert.strictEqual(captionGroup.items.length, 1, '围栏内容不应产生额外 H2');
  /* 围栏内的伪题注不能变成 figure：夹具 4 个 figure = 3 张图（正常 / 缺题注 / 未引用）+ 1 张表。 */
  const figures = md.parseFigures(FIXTURE);
  assert.strictEqual(figures.length, 4, '夹具应有 4 个 figure（3 图 + 1 表），实际 ' + figures.length);
  figures.forEach(function (figure) {
    assert.strictEqual(/\{#fig:dummy\}/.test(String(figure.caption || '')), false,
      '围栏内伪题注不得成为 figure 题注：' + figure.caption);
  });
});

test('A5-反例 正常图（有题注且被引用）不进任何分组', function () {
  const text = fixtureMarkdown;
  assert.strictEqual(/fig:ok\}/.test(text), false, '已题注且被引用的图不应出现在报告里');
  assert.strictEqual(text.indexOf('ok.png'), -1, 'ok.png 存在，不应计入资源缺失');
});

/* ---------------- 空分组 / 空输入 ---------------- */

test('A5-空分组 把某类清空后不产生该 ## 标题', function () {
  const onlyCaption = md.healthReportGroups({ source: '# x\n\n![a](a.png)\n' });
  const heads = onlyCaption.markdown.split('\n').filter(function (line) { return /^## /.test(line); });
  assert.strictEqual(heads.length, 1, '只有 H2 有问题时应只出 1 个分组，实际：' + JSON.stringify(heads));
  assert.ok(heads[0].indexOf('缺题注图表') >= 0, heads[0]);
});

test('A5-空输入 healthReportMarkdown({}) 返回空串且不抛', function () {
  assert.strictEqual(md.healthReportMarkdown({}), '');
  assert.strictEqual(md.healthReportMarkdown(), '');
  assert.strictEqual(md.healthReportMarkdown({ source: '' }), '');
});

test('A5-格式 分组 Markdown 与 figureListMarkdown / reviewListMarkdown 同构（末尾恰好一个换行）', function () {
  const text = md.healthReportMarkdown({ source: FIXTURE, terms: TERMS });
  assert.ok(/\n$/.test(text), '末尾应有换行');
  assert.strictEqual(/\n\n$/.test(text), false, '末尾只能有一个换行');
  assert.strictEqual(/^## /.test(text), true, '首行应是 ## 分组标题');
  text.split('\n').filter(function (line) { return /^- /.test(line); }).forEach(function (line) {
    assert.ok(/^- \[[^\]]+\] /.test(line), '条目格式应为 - [类目] …：' + line);
  });
});

/* ---------------- A6：H1 与评审清单断链同源 ---------------- */

function brokenLinesOf(reviewMarkdown) {
  return reviewMarkdown.split('\n').filter(function (line) { return /^- \[断链\] /.test(line); });
}
function h1Of(report) {
  return report.groups.filter(function (g) { return g.key === 'refs'; })[0].items;
}

test('A6-同源 同一夹具：H1 条数 == reviewListMarkdown 断链条数', function () {
  const report = md.healthReportGroups({ source: FIXTURE });
  const review = md.reviewListMarkdown({ source: FIXTURE });
  assert.strictEqual(h1Of(report).length, brokenLinesOf(review).length,
    'H1=' + h1Of(report).length + ' 与评审清单断链=' + brokenLinesOf(review).length + ' 必须相等');
  assert.strictEqual(h1Of(report).length, 1, '夹具应只 1 条断链');
});

test('A6-同源 井号引用不自建锚点，短键与显式键、重复报告一致', function () {
  const source = '# Header\n\n/ref{#tab:nope}\n/ref{tab:nope}\n\n| T |\n| --- |\n| Y |\n\n^ 表 {#tab:good} Good\n\n/ref{good} /ref{#tab:good}';
  const report = md.healthReportGroups({ source, brokenRefs: [{key:'#tab:nope'}] });
  assert.strictEqual(h1Of(report).length, 1);
  assert.strictEqual(h1Of(report)[0].line, 2);
  const ids = md.healthDeclaredIds(source.split('\n'), [], []);
  assert.strictEqual(ids.length, 1);
  assert.equal(ids[0].id, 'tab:good');
  assert.equal(h1Of(md.healthReportGroups({source:'/ref{#tab:miss}'})).length, 1);
  assert.equal(h1Of(md.healthReportGroups({source:'/ref{toString}'})).length, 1);
});

test('A6-同源 并入运行时 .sf-ref-broken（brokenRefs）后两处仍相等', function () {
  const runtime = [{ key: 'dom-only' }, { key: 'nope' }];
  const report = md.healthReportGroups({ source: FIXTURE, brokenRefs: runtime });
  const review = md.reviewListMarkdown({ source: FIXTURE, brokenRefs: runtime });
  assert.strictEqual(h1Of(report).length, brokenLinesOf(review).length,
    '并入 DOM 命中后：H1=' + h1Of(report).length + ' 评审清单=' + brokenLinesOf(review).length);
  assert.strictEqual(h1Of(report).length, 2, 'dom-only 应新增 1 条、nope 去重，共 2 条');
});

test('A6-同源 H1 组标题注明「与『复制评审清单 → 断链』同源」', function () {
  const head = fixtureMarkdown.split('\n').filter(function (line) { return /^## /.test(line); })[0];
  assert.ok(head.indexOf('断链引用') >= 0, head);
  assert.ok(head.indexOf('同源') >= 0, 'H1 组标题须注明同源：' + head);
  assert.ok(/评审清单/.test(head), 'H1 组标题须点名评审清单：' + head);
});

test('A6-同源 regmap 已声明寄存器名 /ref{reg:X} 不算断链（与评审清单同口径）', function () {
  const source = [
    '# x',
    '',
    '~~~regmap',
    '{ "name": "G", "base": "0x0", "tables": [ { "name": "T", "registers": [ { "name": "CTRL", "offset": "0x0", "width": 8 } ] } ] }',
    '~~~',
    '',
    '/ref{reg:CTRL} 与 /ref{reg:NOPE}',
    ''
  ].join('\n');
  const report = md.healthReportGroups({ source: source });
  const review = md.reviewListMarkdown({ source: source });
  assert.strictEqual(h1Of(report).length, brokenLinesOf(review).length);
  const text = h1Of(report).map(function (item) { return item.text; }).join(' ');
  assert.ok(/NOPE/.test(text), '未声明寄存器应报断链：' + text);
  assert.strictEqual(/reg:CTRL/.test(text), false, '已声明寄存器不应报断链');
});

/* ---------------- A7：真实文档（337 KB） ---------------- */

test('A7-真实文档 H2 条数 == 脚本独立算出的 caption===\'\' 图数；H1 == 0', function () {
  const began = Date.now();
  const figures = md.parseFigures(spaceFibreSource);
  const independentMissing = figures.filter(function (figure) {
    return String(figure.caption || '').trim() === '';
  }).length;
  const report = md.healthReportGroups({ source: spaceFibreSource });
  const elapsed = Date.now() - began;
  const captionGroup = report.groups.filter(function (g) { return g.key === 'caption'; })[0];
  assert.strictEqual(captionGroup.items.length, independentMissing,
    'H2=' + captionGroup.items.length + ' 应等于独立算出的无题注图数 ' + independentMissing);
  assert.strictEqual(h1Of(report).length, 0, '真实文档 0 处 /ref{，H1 应为 0');
  console.log('       （SpaceFibre 文档：figure ' + figures.length + ' 个，无题注 ' + independentMissing +
    ' 个，单次采集 ' + elapsed + 'ms）');
});

/* ---------------- A8：面板头注入（CSS 文本断言） ---------------- */

test('A8-CSS 无 #figures-panel .panel-head 覆盖规则；注入用 .panel-actions 包裹', function () {
  const overrides = cssSource.split('\n').map(function (line, index) {
    return { line: index + 1, text: line };
  }).filter(function (item) { return /#figures-panel\s+\.panel-head/.test(item.text); });
  assert.deepStrictEqual(overrides, [],
    'app.css 不得再出现 #figures-panel .panel-head 覆盖规则：' + JSON.stringify(overrides));
  assert.ok(/\.panel-actions/.test(appSource), 'app.js 注入应复用 .panel-actions 包裹');
  assert.ok(/panel-actions/.test(cssSource), 'app.css 应保留既有 .panel-actions 样式');
  /* 既有「+ 题注」按钮必须被一起包进 .panel-actions（位置不变，不是被挪走/删掉）。 */
  const injectAt = appSource.indexOf('injectHealthButton');
  assert.ok(injectAt > 0, 'app.js 应有 injectHealthButton 注入块');
  const injectBlock = appSource.slice(injectAt, injectAt + 2500);
  assert.ok(/panel-actions/.test(injectBlock), '注入块应使用 .panel-actions');
  assert.ok(/btn-fig-caption/.test(injectBlock), '注入块应把既有 #btn-fig-caption 一起包进操作区');
  assert.ok(/actions\.appendChild\(button\)/.test(injectBlock), '新按钮应 append 到 .panel-actions');
  /* 既有 space-between 基线不得被覆盖（.panel-head 只允许一处基线定义）。 */
  const headRules = cssSource.split('\n').filter(function (line) {
    return /^\.panel-head\s*\{/.test(line.trim());
  });
  assert.strictEqual(headRules.length, 1, '基础 .panel-head 规则应只有 1 条：' + JSON.stringify(headRules));
  assert.ok(/justify-content:space-between/.test(headRules[0]), '基线应保持 space-between：' + headRules[0]);
});

/* ---------------- H6：真实 app.js 函数体 + mock listDir ---------------- */

testAsync('A8-H6 mock listDir 返回不含 block.drawio 时报 1 条，且每个目录只调一次', async function () {
  const api = mockApi(['ok.png', 'nocap.png', 'unused.png']);
  window.api = api;
  window.current = { path: 'docs/fixture/doc.md' };
  const result = await window.collectHealthAssets(FIXTURE);
  assert.strictEqual(api.calls.length, 1, '同一目录只允许调一次 listDir，实际 ' + api.calls.length);
  assert.strictEqual(result.items.length, 1, '应报 1 条缺失，实际 ' + JSON.stringify(result.items));
  assert.strictEqual(result.items[0].path, 'block.drawio');
  assert.strictEqual(result.skipReason, '');
  /* 反例：围栏内图片不得进入候选。 */
  const candidates = window.healthAssetCandidates(FIXTURE);
  const paths = candidates.map(function (item) { return item.path; });
  assert.strictEqual(paths.indexOf('missing-in-fence.png'), -1, '围栏内图片不应是候选：' + JSON.stringify(paths));
});

testAsync('A8-H6 listDir 抛错时该类标「已跳过」且不误报缺失', async function () {
  const api = mockApi([], { throws: '拒绝访问' });
  window.api = api;
  window.current = { path: 'docs/fixture/doc.md' };
  const result = await window.collectHealthAssets(FIXTURE);
  assert.strictEqual(result.items.length, 0, '读取失败时不得误报缺失：' + JSON.stringify(result.items));
  assert.ok(/拒绝访问/.test(result.skipReason), 'skipReason 应含原因：' + result.skipReason);
  const report = md.healthReportGroups({
    source: FIXTURE,
    missingAssets: result.items,
    assetSkipReason: result.skipReason
  });
  const group = report.groups.filter(function (g) { return g.key === 'asset'; })[0];
  assert.strictEqual(group.items.length, 0);
  assert.ok(group.skipped && /拒绝访问/.test(group.skipped), 'skipReason 应挂到分组上：' + group.skipped);
  const head = report.markdown.split('\n').filter(function (line) { return /^## /.test(line); })
    .filter(function (line) { return line.indexOf('资源缺失') >= 0; })[0];
  assert.ok(head && /已跳过/.test(head), '标题应写「已跳过」：' + head);
  assert.strictEqual(/block\.drawio/.test(report.markdown), false, '跳过时不得列出缺失文件');
});

testAsync('A8-H6 桌面端不可用时标「已跳过（桌面端不可用）」', async function () {
  const api = mockApi([], { available: false });
  window.api = api;
  window.current = { path: 'docs/fixture/doc.md' };
  const result = await window.collectHealthAssets(FIXTURE);
  assert.strictEqual(result.items.length, 0, '不可用时应返回空缺失：' + JSON.stringify(result.items));
  assert.ok(/不可用/.test(result.skipReason), '应给不可用原因：' + result.skipReason);
  assert.strictEqual(api.calls.length, 0, '不可用时不应调用 listDir');
});

/* ---------------- 汇总 ---------------- */

(async function () {
  for (const item of asyncTests) {
    try {
      await item.fn();
      passed += 1;
      console.log('  ok   ' + item.name);
    } catch (err) {
      failed += 1;
      console.error('  FAIL ' + item.name);
      console.error('       ' + (err && err.message ? err.message : String(err)));
    }
  }
  console.log('');
  console.log('通过 ' + passed + '，失败 ' + failed);
  if (failed) {
    process.exitCode = 1;
  } else {
    console.log('文档体检回归通过：6 类各 1 条 + 4 条围栏反例 + H1 同源 + H6 目录/跳过 + 真实文档口径');
  }
})();
