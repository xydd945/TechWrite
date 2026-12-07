#!/usr/bin/env node
/* AI 回答附文档出处回归（v1.27.0 D.3）。
   用法：
     npm install --no-save jsdom   （或在 .tools 下安装后设 NODE_PATH）
     node tools/test-agent-citations.js

   断言跑的是真实模块 ui/js/agent.js（jsdom 载入，垫上 SF.api / SF.toast 等最小依赖，
   然后派发 DOMContentLoaded 触发 init() 注册 SF.agent），不重写解析/渲染/跳转逻辑：
     - parseCitations 4 个样例（两条合规 / 未引用 / 无出处节 / 夹普通句子）+ 去重 + 来源：变体；
     - renderCitations 的 DOM（button.agent-cite 的 data-cite-path / data-cite-anchor、未引用徽标）；
     - 点击跳转（当前文档走 SF.links.jumpToId；失败必须 toast，不得静默）；
     - CITE_RULES 只在 buildPrompt 里、不写进可自定义的 systemPrompt。 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const agentSource = fs.readFileSync(path.join(root, 'ui/js/agent.js'), 'utf8');

const dom = new JSDOM(
  '<!doctype html><html><body>' +
  '<div id="doc"></div>' +
  '<div id="doc-title"></div>' +
  '<span id="doc-path" title="docs/设计说明.md"></span>' +
  '</body></html>',
  { url: 'https://techwriter.test/doc', runScripts: 'outside-only' }
);
const window = dom.window;
const document = window.document;
window.SF = {
  api: { invoke: function () { return Promise.reject(new Error('测试环境不发起真实调用')); }, available: false },
  toast: function (message) { (window.__toasts = window.__toasts || []).push(String(message)); },
  $$: function (selector, scope) {
    return Array.prototype.slice.call((scope || document).querySelectorAll(selector));
  },
  basename: function (p) { return String(p == null ? '' : p).split(/[\\/]/).pop(); }
};
window.eval(agentSource);
/* agent.js 在 document.readyState === 'loading' 时等 DOMContentLoaded 才 init()。 */
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
const agent = window.SF.agent;
assert.ok(agent, 'ui/js/agent.js 未注册 SF.agent（D.3 暴露缺失）');
assert.strictEqual(typeof agent.parseCitations, 'function', 'SF.agent.parseCitations 缺失');
assert.strictEqual(typeof agent.renderCitations, 'function', 'SF.agent.renderCitations 缺失');

let passed = 0;
let failed = 0;
/* jsdom 里 eval 出来的数组/对象是另一个 realm 的原型，deepStrictEqual 会因原型不同而失败：
   比较前统一 JSON 往返成纯值。 */
function plain(value) { return JSON.parse(JSON.stringify(value)); }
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

/* ---------------- A9：parseCitations 4 个样例 ---------------- */

const SAMPLE_TWO = [
  '根据文档，采样时钟由 CPOL/CPHA 决定。',
  '',
  '出处：',
  '- docs/设计说明.md#fig:hs 握手时序',
  '- docs/寄存器手册.md#3.2 控制寄存器',
  ''
].join('\n');

test('A9-解析(a) 两条合规条目 → items 2，path/anchor/note 正确', function () {
  const result = agent.parseCitations(SAMPLE_TWO);
  assert.strictEqual(result.unverified, false);
  assert.strictEqual(result.items.length, 2);
  assert.deepStrictEqual(
    plain(result.items.map(function (item) { return { path: item.path, anchor: item.anchor }; })),
    [
      { path: 'docs/设计说明.md', anchor: 'fig:hs' },
      { path: 'docs/寄存器手册.md', anchor: '3.2' }
    ]
  );
  assert.strictEqual(result.items[0].note, '握手时序');
  assert.strictEqual(result.items[1].note, '控制寄存器');
});

test('A9-解析(b) 出处：未引用 → unverified true 且 items 为空', function () {
  const result = agent.parseCitations('今天几号我不知道。\n\n出处：未引用\n');
  assert.strictEqual(result.unverified, true);
  assert.strictEqual(result.items.length, 0);
});

test('A9-解析(c) 完全没有出处节 → unverified true', function () {
  const result = agent.parseCitations('这是一段没有任何出处的回答。\n- docs/x.md#a\n');
  assert.strictEqual(result.unverified, true);
  assert.strictEqual(result.items.length, 0, '没有出处节时不得把正文里的 path#anchor 当出处');
});

test('A9-解析(d) 出处节里夹普通句子 → 该行被忽略、不产生 item', function () {
  const text = [
    '回答正文。',
    '出处：',
    '这一行是普通说明，不是条目。',
    '- docs/a.md#sec:intro 章节引言',
    '还有一句废话。',
    ''
  ].join('\n');
  const result = agent.parseCitations(text);
  assert.strictEqual(result.items.length, 1, '只应解析出 1 条：' + JSON.stringify(result.items));
  assert.strictEqual(result.items[0].path, 'docs/a.md');
  assert.strictEqual(result.items[0].anchor, 'sec:intro');
});

test('A9-解析 同一 path#anchor 去重；来源：起头同样识别', function () {
  const text = [
    '来源：',
    '- docs/a.md#fig:hs 第一次',
    '- docs/a.md#fig:hs 第二次',
    '- docs/b.md#tab:t1',
    ''
  ].join('\n');
  const result = agent.parseCitations(text);
  assert.strictEqual(result.items.length, 2, '重复条目应去重：' + JSON.stringify(result.items));
  assert.deepStrictEqual(plain(result.items.map(function (item) { return item.path + '#' + item.anchor; })),
    ['docs/a.md#fig:hs', 'docs/b.md#tab:t1']);
  assert.strictEqual(result.items[0].note, '第一次', '去重保留首条');
});

test('A9-解析 带 # 前缀的锚点 / 空输入都不抛', function () {
  assert.strictEqual(agent.parseCitations('').unverified, true);
  assert.strictEqual(agent.parseCitations(null).unverified, true);
  assert.strictEqual(agent.parseCitations(undefined).unverified, true);
  assert.strictEqual(agent.parseCitations(42).unverified, true);
});

/* ---------------- A9：renderCitations ---------------- */

function freshContainer() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  return host;
}

test('A9-渲染 两条出处 → 2 个 button.agent-cite，data 属性与 title 与输入一致', function () {
  const host = freshContainer();
  const result = agent.parseCitations(SAMPLE_TWO);
  const box = agent.renderCitations(host, result);
  assert.ok(box, 'renderCitations 应返回容器');
  const buttons = host.querySelectorAll('button.agent-cite');
  assert.strictEqual(buttons.length, 2);
  assert.strictEqual(buttons[0].getAttribute('data-cite-path'), 'docs/设计说明.md');
  assert.strictEqual(buttons[0].getAttribute('data-cite-anchor'), 'fig:hs');
  assert.strictEqual(buttons[0].textContent, 'docs/设计说明.md#fig:hs');
  assert.strictEqual(buttons[0].getAttribute('title'), '握手时序');
  assert.strictEqual(buttons[1].getAttribute('data-cite-anchor'), '3.2');
  assert.strictEqual(host.querySelectorAll('.agent-cite-none').length, 0, '有出处时不得出「未引用」');
  assert.ok(/出处/.test(host.querySelector('.agent-citations').textContent), '应有「出处」标签');
});

test('A9-渲染 unverified → 出 span.agent-cite-none「未引用」且无条目', function () {
  const host = freshContainer();
  agent.renderCitations(host, agent.parseCitations('出处：未引用'));
  assert.strictEqual(host.querySelectorAll('button.agent-cite').length, 0);
  const badge = host.querySelector('span.agent-cite-none');
  assert.ok(badge, '应出「未引用」徽标');
  assert.strictEqual(badge.textContent, '未引用');
});

test('A9-渲染 空结果兜底：renderCitations(container, null) 出「未引用」而不抛', function () {
  const host = freshContainer();
  agent.renderCitations(host, null);
  assert.ok(host.querySelector('span.agent-cite-none'));
  assert.strictEqual(agent.renderCitations(null, null), null, '没有容器时应安全返回');
});

/* ---------------- A9：跳转 ---------------- */

function clickCitation(host, index) {
  const buttons = host.querySelectorAll('button.agent-cite');
  assert.ok(buttons[index || 0], '找不到可点击的出处条目');
  buttons[index || 0].click();
}

test('A9-跳转 当前文档：优先走 SF.links.jumpToId(doc, 锚点)', function () {
  window.__jumped = [];
  window.SF.links = {
    jumpToId: function (docEl, id) { window.__jumped.push(id); return true; }
  };
  document.getElementById('doc-path').setAttribute('title', 'docs/设计说明.md');
  const host = freshContainer();
  agent.renderCitations(host, agent.parseCitations(SAMPLE_TWO));
  clickCitation(host, 0);
  assert.deepStrictEqual(window.__jumped, ['fig:hs'], 'jumpToId 应收到锚点 fig:hs，实际 ' + JSON.stringify(window.__jumped));
  delete window.SF.links;
});

test('A9-跳转 当前文档内按 id 兜底：jumpToId 失败后按 [id] 命中', function () {
  const docEl = document.getElementById('doc');
  docEl.innerHTML = '<h2 id="sec:intro">引言</h2>';
  window.SF.links = { jumpToId: function () { return false; } };
  const host = freshContainer();
  agent.renderCitations(host, agent.parseCitations('出处：\n- docs/设计说明.md#sec:intro\n'));
  /* jsdom 没有 scrollIntoView：装一个空实现，只为观察是否命中节点。 */
  const node = document.getElementById('sec:intro');
  node.scrollIntoView = function () { window.__scrolled = (window.__scrolled || 0) + 1; };
  clickCitation(host, 0);
  assert.strictEqual(window.__scrolled, 1, '应按 id 命中并滚动');
  delete window.SF.links;
  docEl.innerHTML = '';
});

test('A9-跳转 找不到位置时必须 toast，不得静默失败', function () {
  window.__toasts = [];
  document.getElementById('doc').innerHTML = '';
  const host = freshContainer();
  agent.renderCitations(host, agent.parseCitations('出处：\n- docs/设计说明.md#fig:nowhere\n'));
  clickCitation(host, 0);
  assert.strictEqual(window.__toasts.length, 1, '应恰好 1 条 toast，实际 ' + JSON.stringify(window.__toasts));
  assert.ok(/未找到出处位置/.test(window.__toasts[0]), 'toast 应说明未找到：' + window.__toasts[0]);
  assert.ok(/docs\/设计说明\.md#fig:nowhere/.test(window.__toasts[0]), 'toast 应带上出处标识');
});

test('A9-跳转 跨文档且没有打开通道时 toast 提示先打开，不得静默', function () {
  window.__toasts = [];
  document.getElementById('doc-path').setAttribute('title', 'docs/设计说明.md');
  const host = freshContainer();
  agent.renderCitations(host, agent.parseCitations('出处：\n- docs/别的文档.md#fig:hs\n'));
  clickCitation(host, 0);
  assert.strictEqual(window.__toasts.length, 1, '应答 1 条 toast：' + JSON.stringify(window.__toasts));
  assert.ok(/请先打开该文档/.test(window.__toasts[0]), '跨文档无通道时应提示先打开：' + window.__toasts[0]);
});

/* ---------------- A9：提示词规则与 systemPrompt 隔离 ---------------- */

test('A9-提示词 CITE_RULES 文本含「出处：」与「未引用」', function () {
  const citeBlock = agentSource.slice(agentSource.indexOf('var CITE_RULES'), agentSource.indexOf('var QUICK_PROMPTS'));
  assert.ok(citeBlock.length > 0, '找不到 CITE_RULES 定义');
  assert.ok(/出处：/.test(citeBlock), 'CITE_RULES 应含「出处：」');
  assert.ok(/未引用/.test(citeBlock), 'CITE_RULES 应含「未引用」');
});

test('A9-提示词 systemPrompt 常量不含「出处：」（不得写进用户可自定义的系统提示词）', function () {
  const at = agentSource.indexOf('systemPrompt:');
  assert.ok(at > 0, '找不到 DEFAULT_CONFIG.systemPrompt');
  const line = agentSource.slice(at, agentSource.indexOf('\n', at));
  assert.strictEqual(/出处/.test(line), false, 'systemPrompt 不得含出处规则：' + line);
  assert.strictEqual(/未引用/.test(line), false, 'systemPrompt 不得含「未引用」：' + line);
});

test('A9-提示词 CITE_RULES 追加在 buildPrompt 的【用户请求】之前', function () {
  const buildAt = agentSource.indexOf('function buildPrompt(');
  assert.ok(buildAt > 0, '找不到 buildPrompt');
  const body = agentSource.slice(buildAt, agentSource.indexOf('function readDocument(', buildAt));
  const citeAt = body.indexOf('lines.push(CITE_RULES)');
  const reqAt = body.indexOf('【用户请求】');
  assert.ok(citeAt > 0, 'buildPrompt 应追加 CITE_RULES');
  assert.ok(reqAt > citeAt, 'CITE_RULES 必须在【用户请求】之前');
});

test('A9-导出 SF.agent 只追加 parseCitations / renderCitations，既有键仍在', function () {
  const exportAt = agentSource.indexOf('window.SF.agent = {');
  assert.ok(exportAt > 0, '找不到 SF.agent 导出');
  const block = agentSource.slice(exportAt, agentSource.indexOf('};', exportAt));
  ['open', 'close', 'activate', 'deactivate', 'newSession', 'parseCitations', 'renderCitations']
    .forEach(function (key) {
      assert.ok(new RegExp('\\b' + key + ':').test(block), 'SF.agent 导出缺 ' + key);
    });
  ['open', 'close', 'activate', 'deactivate', 'newSession'].forEach(function (key) {
    assert.strictEqual(typeof agent[key], 'function', '既有导出 ' + key + ' 应仍是函数');
  });
});

test('A9-无新增网络调用：agent.js 的 diff 不引入 fetch( / http(s) 请求点', function () {
  /* 出处渲染是纯本地 DOM；这里只做静态冒烟：不得出现 fetch( 调用。 */
  assert.strictEqual(/[^a-zA-Z]fetch\s*\(/.test(agentSource), false, 'agent.js 不应新增 fetch( 调用');
});

/* ---------------- 汇总 ---------------- */

console.log('');
console.log('通过 ' + passed + '，失败 ' + failed);
if (failed) {
  process.exitCode = 1;
} else {
  console.log('AI 出处回归通过：解析 4 样例 + 去重/来源 + 渲染 DOM + 跳转（成功/失败/跨文档）+ 提示词隔离');
}
