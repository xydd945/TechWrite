#!/usr/bin/env node
/* 大纲自动编号与标题装饰剥离回归（jsdom）。
   用法：node tools/test-outline-number.js */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body><div id="toc"></div></body></html>', {
  runScripts: 'outside-only',
  url: 'https://local.test/'
});
const win = dom.window;
const doc = win.document;
win.SF = {
  escapeHtml: function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },
  $$: function (sel, scope) {
    return Array.prototype.slice.call((scope || doc).querySelectorAll(sel));
  }
};
for (const script of ['vendor/marked.min','js/links','js/markdown']) win.eval(fs.readFileSync(path.join(root, 'ui',script+'.js'), 'utf8'));
win.eval(fs.readFileSync(path.join(root, 'ui/js/heading-number.js'), 'utf8'));
win.eval(fs.readFileSync(path.join(root, 'ui/js/outline.js'), 'utf8'));
const outline = win.SF.outline;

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
    console.error('       ' + (err && err.message ? err.message : err));
  }
}
function headings(list) {
  return list.map(function (item, i) {
    return {
      index: i,
      level: item.level,
      text: item.text,
      number: item.number || '',
      hasEmbed: false,
      sections: null,
      id: item.id || ('h' + i),
      el: null
    };
  });
}
function titles(nodes) {
  return nodes.map(function (node) {
    return { number: node.number, text: node.text, children: titles(node.children) };
  });
}

test('标题文字剔除折叠按钮与历史编号 span', function () {
  const holder = doc.createElement('div');
  holder.innerHTML = '<h2 id="a"><button type="button" class="sf-collapse-toggle">▾</button>' +
    '<span class="sf-heading-no">1.1 </span>标题甲</h2>';
  const list = outline.collectRoot(holder);
  assert.equal(list.length, 1);
  assert.equal(list[0].text, '标题甲', '不应把 ▾ 或旧编号带进大纲');
});

test('十进制自动编号：章节层级连续', function () {
  const tree = outline.buildTree(headings([
    { level: 1, text: '概述' },
    { level: 2, text: '寄存器' },
    { level: 3, text: '地址表' },
    { level: 2, text: '时序' },
    { level: 1, text: '附录说明' }
  ]), { numberStyle: 'decimal', skipH1: false });
  const actual = JSON.parse(JSON.stringify(titles(tree)));
  const expected = [
    { number: '1', text: '概述', children: [{ number: '1.1', text: '寄存器', children: [{ number: '1.1.1', text: '地址表', children: [] }] }, { number: '1.2', text: '时序', children: [] }] },
    { number: '2', text: '附录说明', children: [] }
  ];
  assert.deepStrictEqual(actual, expected);
});

test('跳过一级标题时 H1 不编号、H2 从 1 开始', function () {
  const tree = outline.buildTree(headings([
    { level: 1, text: '文档标题' },
    { level: 2, text: '第一节' },
    { level: 2, text: '第二节' }
  ]), { numberStyle: 'decimal', skipH1: true });
  assert.equal(tree[0].number, '');
  assert.equal(tree[0].children[0].number, '1');
  assert.equal(tree[0].children[1].number, '2');
});

test('源码手动编号先剥离，避免与自动编号叠加', function () {
  const withNumber = outline.buildTree(headings([{ level: 2, text: '1. 概述' }]), { numberStyle: 'decimal' });
  assert.equal(withNumber[0].text, '概述');
  assert.equal(withNumber[0].number, '1');
  const noNumber = outline.buildTree(headings([{ level: 2, text: '1. 概述' }]), { numberStyle: 'none' });
  assert.equal(noNumber[0].text, '1. 概述', '关闭编号时保留原文');
  assert.equal(noNumber[0].number, '');
});

test('附录标题不重复编号（顶层 H2 附录 A 不显示 A）', function () {
  const tree = outline.buildTree(headings([
    { level: 2, text: '附录 A' },
    { level: 3, text: '寄存器表' }
  ]), { numberStyle: 'decimal' });
  assert.equal(tree[0].number, '');
  assert.equal(tree[0].children[0].number, 'A.1');
});

test('渲染层输出编号 span，且不包含实心箭头文字', function () {
  const tree = outline.buildTree(headings([{ level: 2, text: '标题乙' }]), { numberStyle: 'decimal' });
  const html = outline.renderNodes(tree);
  assert.ok(html.indexOf('<span class="outline-no">1</span>') >= 0, '缺少编号 span');
  assert.ok(html.indexOf('标题乙') >= 0);
  assert.ok(html.indexOf('▾') < 0 && html.indexOf('▸') < 0, '不应出现实心箭头');
});

test('没有编号配置时（导出 TOC）回退标题上的 data-sf-heading-no', function () {
  const holder = doc.createElement('div');
  holder.innerHTML = '<h2 data-sf-heading-no="2.1 ">导出标题</h2>';
  const html = outline.staticHtml(holder, false);
  assert.ok(html.indexOf('<span class="outline-no">2.1</span>') >= 0, '应使用标题自带编号');
  assert.ok(html.indexOf('导出标题') >= 0);
});

test('同名信号、特殊字符、代码示例和格式在正文与三种索引中一致', function () {
  const raw=['# I2C_SDA','## ADC_CLK','## ADC_CLK-2','  ## ADC_CLK',
    '~~~~verilog','### fake','~~~','## not_yet','~~~~','### **ADC_CLK**',
    '#### 端口 &lt;bus&gt; \u0060RST_N\u0060','##### [MUX_IN](a.md)','###### _SYNC_ ##',
    '## B\\_VALID','### [T_READY](#a) *使能*'].join('\r\n');
  const holder=doc.createElement('div');
  holder.innerHTML=win.marked.parse(raw);
  const ids=entries=>Array.from(entries,h=>h.id);
  const expected=['i2c_sda','adc_clk','adc_clk-2','adc_clk-3','adc_clk-4','端口-bus-rst_n','mux_in','sync','b_valid','t_ready-使能'];
  const source=outline.collectMarkdown(raw);
  assert.deepStrictEqual(ids(win.SF.markdown.ensureHeadingIds(holder)),expected);
  assert.deepStrictEqual(ids(win.SF.markdown.healthHeadingIds(raw.split('\n'))),expected);
  assert.deepStrictEqual(ids(win.SF.links.collectHeadings(raw)),expected);
  assert.deepStrictEqual(ids(source),expected);
  assert.deepStrictEqual(Array.from(source,h=>h.line),[0,1,2,3,9,10,11,12,13,14]);
  assert.equal(source[5].text,'端口 <bus> RST_N');
});

test('已有 ID 与保留字严格去重，第二次调用不再改变结果', function () {
  const holder=doc.createElement('div');
  holder.innerHTML=['__proto__','foo','foo-2','foo','foo-2','foo','constructor','constructor'].map(id=>
    '<h2 id="'+id+'">信号</h2>').join('');
  for (let i=0;i<2;i++) assert.deepStrictEqual(Array.from(win.SF.markdown.ensureHeadingIds(holder),h=>h.id),
    ['__proto__','foo','foo-2','foo-3','foo-2-2','foo-4','constructor','constructor-2']);
});

dom.window.close();
console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
