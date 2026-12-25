#!/usr/bin/env node
/* 寄存器地址越界（超出组 size）回归（v1.21.0 D3：徽标 + 纯函数 + 真实文档零误报 + 零回归）。
   用法：
     npm install --no-save jsdom   （或在 .tools 下安装后设 NODE_PATH）
     node tools/test-regmap-range.js

   断言跑的是真实模块 ui/js/regmap.js（不重写逻辑）：
     - 真实文档 docs/example/寄存器体系测试.md 的 3 个 ~~~regmap 块（5 表 / 23 寄存器）；
     - 合成用例覆盖 D3-A2 ~ D3-A7；
     - 零回归用「git 历史中最近一个不含 addr-out-of-range 的 regmap.js」作基线，
       对同一份数据双份渲染并逐字节比较 figure.innerHTML，同时比较 C/Verilog/Markdown 生成结果。 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const os = require('os');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const coreSource = fs.readFileSync(path.join(root, 'ui/js/core.js'), 'utf8');
const regmapSource = fs.readFileSync(path.join(root, 'ui/js/regmap.js'), 'utf8');

/* 每个 JS 版本单独一个 jsdom 窗口，避免两次装载互相覆盖。 */
function regmapContext(source) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://digwriter.test/doc',
    runScripts: 'outside-only'
  });
  const window = dom.window;
  window.__toasts = [];
  window.SF = {
    $$: function (selector, scope) {
      return Array.prototype.slice.call((scope || window.document).querySelectorAll(selector));
    }
  };
  window.eval(coreSource);
  window.eval(source);
  window.SF.toast = function (message) { window.__toasts.push(String(message)); };
  return window;
}

const currentWindow = regmapContext(regmapSource);
const reg = currentWindow.SF.regmap;

let passed = 0;
let failed = 0;
let skipped = 0;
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

/* ---------------- 真实文档夹具（3 组 / 5 表 / 23 寄存器） ---------------- */

const exampleDoc = fs.readFileSync(path.join(root, 'docs/example/寄存器体系测试.md'), 'utf8');
const regmapBlocks = [];
const fenceRe = /^~~~regmap[^\n]*\n([\s\S]*?)^~~~\s*$/gm;
let fence;
while ((fence = fenceRe.exec(exampleDoc))) regmapBlocks.push(JSON.parse(fence[1]));

function fixture(groupData) {
  return {
    name: groupData.name || 'GRP',
    base: groupData.base || '0x4000_0000',
    size: groupData.size,
    tables: groupData.tables || [{
      name: 'T',
      base: groupData.base || '0x4000_0000',
      registers: groupData.registers || []
    }]
  };
}
function renderCurrent(groupData) {
  return reg.renderFigure(fixture(groupData));
}
function issuesOf(groupData) {
  return reg.rangeIssues(fixture(groupData));
}
function badgeOf(groupData) {
  const figure = renderCurrent(groupData);
  return figure.querySelector('[data-sf-regmap-warn="addr-out-of-range"]');
}

/* ---------------- D3-A1：真实文档零误报 ---------------- */

test('D3-A1 真实文档：3 组 / 5 表 / 23 寄存器，越界徽标 0 个、任何徽标 0 个', function () {
  assert.strictEqual(regmapBlocks.length, 3, '真实文档应有 3 个 ~~~regmap 块');
  let tables = 0;
  let registers = 0;
  let anyWarn = 0;
  let rangeWarn = 0;
  let issues = 0;
  regmapBlocks.forEach(function (block) {
    const group = reg.normalizeGroup(block);
    tables += group.tables.length;
    group.tables.forEach(function (table) { registers += table.registers.length; });
    const figure = reg.renderFigure(group);
    anyWarn += figure.querySelectorAll('.regmap-warn').length;
    rangeWarn += figure.querySelectorAll('[data-sf-regmap-warn="addr-out-of-range"]').length;
    issues += reg.rangeIssues(group).length;
  });
  assert.strictEqual(tables, 5, '真实文档应有 5 张寄存器表');
  assert.strictEqual(registers, 23, '真实文档应有 23 个寄存器');
  assert.strictEqual(issues, 0, '真实文档不应产生越界问题');
  assert.strictEqual(rangeWarn, 0, '真实文档不应出现「范围警告」徽标');
  assert.strictEqual(anyWarn, 0, '真实文档渲染不得新增任何徽标节点（零 DOM 变化）');
});

/* ---------------- D3-A2 ~ D3-A7：合成用例 ---------------- */

test('D3-A2 整段越界：0x40/宽 32 → 1 条，count=1，文案含寄存器名/区间/声明范围', function () {
  const badge = badgeOf({ size: '0x000-0x03F', registers: [{ name: 'BAD', offset: '0x40', width: 32 }] });
  assert.ok(badge, '应有越界徽标');
  assert.strictEqual(badge.getAttribute('data-sf-regmap-warn-count'), '1');
  assert.strictEqual(badge.querySelector('.regmap-warn-label').textContent, '范围警告');
  const text = badge.querySelector('.regmap-warn-text').textContent;
  assert.ok(text.indexOf('BAD') > 0, '文案应含寄存器名：' + text);
  assert.ok(text.indexOf('(0x40-0x43)') > 0, '文案应含寄存器区间：' + text);
  assert.ok(text.indexOf('0x00-0x3f') > 0, '文案应含声明范围：' + text);
  assert.strictEqual(text, '寄存器 BAD(0x40-0x43) 超出声明范围 0x00-0x3f');
});

test('D3-A3 边界内不报：0x3C/宽 32 = [0x3C,0x3F] 完全落在 0x000-0x03F 内 → 0 条', function () {
  const badge = badgeOf({ size: '0x000-0x03F', registers: [{ name: 'OK', offset: '0x3C', width: 32 }] });
  assert.strictEqual(badge, null, '边界内不得产生徽标（澄清《需求参考》§1.2 的 0x3C 说法）');
  assert.strictEqual(issuesOf({ size: '0x000-0x03F', registers: [{ name: 'OK', offset: '0x3C', width: 32 }] }).length, 0);
});

test('D3-A4 跨界报：0x3E/宽 32 = [0x3E,0x41] → 1 条，文案含 (0x3e-0x41)', function () {
  const badge = badgeOf({ size: '0x000-0x03F', registers: [{ name: 'CROSS', offset: '0x3E', width: 32 }] });
  assert.ok(badge, '跨出高端应报');
  const text = badge.querySelector('.regmap-warn-text').textContent;
  assert.ok(text.indexOf('(0x3e-0x41)') > 0, '文案应含越界区间：' + text);
  assert.ok(text.indexOf('0x00-0x3f') > 0, '文案应含声明范围：' + text);
});

test('D3-A5 单值 size 按末偏移；8 位不越界；无 size 整组跳过', function () {
  /* 单值 0x3F → [0x00,0x3F]；offset 0x40 的 1 字节寄存器越界。 */
  assert.strictEqual(issuesOf({ size: '0x3F', registers: [{ offset: '0x40' }] }).length, 1);
  /* 0x3F 起 8 位 = [0x3F,0x3F]，仍在范围内。 */
  assert.strictEqual(issuesOf({ size: '0x3F', registers: [{ offset: '0x3F', width: 8 }] }).length, 0);
  /* 无 size：即使 offset 明显超范围也不报（整组跳过，零 DOM 变化）。 */
  assert.strictEqual(issuesOf({ registers: [{ offset: '0xFFFF' }] }).length, 0);
  assert.strictEqual(badgeOf({ registers: [{ offset: '0xFFFF' }] }), null);
  /* size 解析失败（占位符/非地址）同样整组跳过。 */
  assert.strictEqual(issuesOf({ size: 'TBD', registers: [{ offset: '0xFFFF' }] }).length, 0);
});

test('D3-A6 并存：重叠 1 条 + 越界 1 条，DOM 顺序 addr-overlap 在前', function () {
  const figure = renderCurrent({
    size: '0x000-0x03F',
    registers: [
      { name: 'CTRL', offset: '0x00', width: 32 },
      { name: 'STATUS', offset: '0x02', width: 32 },
      { name: 'BAD', offset: '0x40', width: 32 }
    ]
  });
  const section = figure.querySelector('section.regmap-table');
  assert.strictEqual(section.querySelectorAll('[data-sf-regmap-warn="addr-overlap"]').length, 1);
  assert.strictEqual(section.querySelectorAll('[data-sf-regmap-warn="addr-out-of-range"]').length, 1);
  const warns = Array.prototype.map.call(section.querySelectorAll('.regmap-warn'), function (node) {
    return node.getAttribute('data-sf-regmap-warn') + ':' + node.getAttribute('data-sf-regmap-warn-count');
  });
  assert.deepStrictEqual(warns, ['addr-overlap:1', 'addr-out-of-range:1']);
  assert.strictEqual(section.querySelector('.regmap-warn-label') ? section.querySelectorAll('.regmap-warn-label')[0].textContent : '', '地址警告');
  assert.strictEqual(section.querySelectorAll('.regmap-warn-label')[1].textContent, '范围警告');
  /* 插入点：地址行之后、第一个寄存器块之前。 */
  const children = Array.prototype.map.call(section.children, function (node) { return node.className; });
  const firstRegister = children.indexOf('regmap-register');
  assert.ok(firstRegister > 2, '寄存器块应排在徽标之后：' + JSON.stringify(children));
  assert.strictEqual(children[1], 'regmap-warn');
  assert.strictEqual(children[2], 'regmap-warn');
});

test('D3-A7 多条收尾：4 个越界 → count=4，展开 3 条 + 「等 1 处」', function () {
  const badge = badgeOf({
    size: '0x000-0x03F',
    registers: [
      { name: 'B1', offset: '0x40' },
      { name: 'B2', offset: '0x44' },
      { name: 'B3', offset: '0x48' },
      { name: 'B4', offset: '0x4C' }
    ]
  });
  assert.ok(badge);
  assert.strictEqual(badge.getAttribute('data-sf-regmap-warn-count'), '4');
  const text = badge.querySelector('.regmap-warn-text').textContent;
  assert.strictEqual(text.split('；').length, 4, '展开 3 条 + 收尾 1 条：' + text);
  assert.ok(text.indexOf('B1') > 0 && text.indexOf('B2') > 0 && text.indexOf('B3') > 0);
  assert.ok(text.indexOf('B4') < 0, '第 4 条不应展开');
  assert.ok(/等 1 处$/.test(text), '应以「等 1 处」收尾：' + text);
});

test('D3 纯函数契约：rangeIssues 类型/字段/顺序，rangeIssueText 十六进制走 addressHex', function () {
  const issues = issuesOf({
    size: '0x000-0x03F',
    registers: [
      { name: 'OK', offset: '0x00', width: 32 },
      { name: 'BAD', offset: '0x40', width: 32 },
      { name: 'LOW', range: '0xFFFF-0xFFF0' }
    ]
  });
  assert.strictEqual(issues.length, 2, '按声明顺序返回 2 条');
  assert.strictEqual(issues[0].type, 'addr-out-of-range');
  assert.strictEqual(issues[0].register.name, 'BAD');
  assert.strictEqual(issues[0].low, 0x40);
  assert.strictEqual(issues[0].high, 0x43);
  assert.strictEqual(issues[0].rangeLow, 0x00);
  assert.strictEqual(issues[0].rangeHigh, 0x3f);
  assert.strictEqual(reg.rangeIssueText(issues[0]), '寄存器 BAD(0x40-0x43) 超出声明范围 0x00-0x3f');
  /* range 两端自动排序：0xFFFF-0xFFF0 视为 [0xFFF0,0xFFFF]，越上界。 */
  assert.strictEqual(issues[1].register.name, 'LOW');
  assert.strictEqual(issues[1].low, 0xfff0);
  assert.strictEqual(issues[1].high, 0xffff);
  assert.strictEqual(reg.rangeIssueText(issues[1]), '寄存器 LOW(0xfff0-0xffff) 超出声明范围 0x00-0x3f');
  /* 每个寄存器最多一条（同表两条越界 → 2 条，不重复计）。 */
  assert.strictEqual(issuesOf({ size: '0x000-0x03F', registers: [{ name: 'X', offset: '0x40' }, { name: 'X', offset: '0x40' }] }).length, 2);
});

test('D3 只读：不改动入参数（size/offset 原样），不写全局状态', function () {
  const data = { size: '0x000-0x03F', registers: [{ name: 'BAD', offset: '0x40', width: 32 }] };
  const snapshot = JSON.stringify(data);
  reg.rangeIssues(data);
  reg.renderFigure(data);
  assert.strictEqual(JSON.stringify(data), snapshot, '渲染与校验不得改写输入数据');
  assert.deepStrictEqual(currentWindow.__toasts, [], '徽标渲染不应弹提示');
});

/* ---------------- 零回归：与 D3 之前的版本逐字节比较 ---------------- */

/* 取「D3 之前」的 regmap.js 作为零回归基线：git 历史里最近一个不含 addr-out-of-range 的版本。
   注意：本机沙箱下 child_process 不能走管道（EPERM），因此把 stdout 直接接到文件描述符。 */
function gitShowToFile(args) {
  const out = path.join(os.tmpdir(), 'tw-regmap-baseline-' + process.pid + '-' + Date.now() + '.js');
  const fd = fs.openSync(out, 'w');
  try {
    execFileSync('git', args, { cwd: root, stdio: ['ignore', fd, 'ignore'] });
  } finally {
    fs.closeSync(fd);
  }
  try {
    return fs.readFileSync(out, 'utf8');
  } finally {
    fs.rmSync(out, { force: true });
  }
}
function baselineSource() {
  try {
    const revs = gitShowToFile(['log', '--format=%H', '--', 'ui/js/regmap.js'])
      .trim().split('\n').filter(Boolean);
    for (let i = 0; i < revs.length; i += 1) {
      const source = gitShowToFile(['show', revs[i] + ':ui/js/regmap.js']);
      if (source.indexOf('addr-out-of-range') < 0) return { rev: revs[i].slice(0, 7), source: source };
    }
  } catch (err) {
    return { error: String(err && err.message ? err.message : err) };
  }
  return null;
}

const baseline = baselineSource();

test('D3-A1/A8 零回归：真实文档仅更新外设称谓，C/Verilog/Markdown 生成逐字节一致', function () {
  if (!baseline || baseline.error || !baseline.source) {
    skipped += 1;
    console.log('       （跳过：未取到 D3 之前的 regmap.js 基线版本 — ' +
      (baseline && baseline.error ? baseline.error : 'git 历史里没有旧版本') + '）');
    return;
  }
  const baseWindow = regmapContext(baseline.source);
  const baseReg = baseWindow.SF.regmap;
  let htmlCompared = 0;
  let codeCompared = 0;
  regmapBlocks.forEach(function (block) {
    /* normalizeGroup 的 id 来自文档自带 id，渲染结果确定，可直接逐字节比较。 */
    const nowFigure = reg.renderFigure(block);
    const oldFigure = baseReg.renderFigure(block);
    // Preserve the full historical DOM contract except the two explicitly
    // migrated UI labels. Do not rewrite names or any source attributes.
    const expected=oldFigure.innerHTML
      .replace('<span class="regmap-badge">寄存器组</span>', '<span class="regmap-badge">外设</span>')
      .replace(/(<span class="regmap-meta-item">\d+) 个表 · /,'$1 个地址块 · ');
    assert.strictEqual(nowFigure.innerHTML, expected,
      '真实文档渲染结果被 D3 改变（' + (block.name || '') + '）');
    htmlCompared += 1;

    const nowGroup = reg.normalizeGroup(block);
    const oldGroup = baseReg.normalizeGroup(block);
    [['toCStruct', [nowGroup]], ['toCMacros', [nowGroup]], ['toVerilogStruct', [nowGroup]],
      ['toVerilogMacros', [nowGroup]], ['toMarkdown', [nowGroup]]].forEach(function (spec) {
      const fn = spec[0];
      const now = reg[fn]([nowGroup]);
      const old = baseReg[fn]([oldGroup]);
      assert.strictEqual(now, old, fn + ' 输出被 D3 改变（' + (block.name || '') + '）');
      codeCompared += 1;
    });
  });
  assert.strictEqual(htmlCompared, 3, '应比较 3 个寄存器组的渲染结果');
  assert.strictEqual(codeCompared, 15, '应比较 3 组 × 5 类生成的输出');
  console.log('       基线版本 ' + baseline.rev + '：3 组渲染仅外设称谓变动，15 项生成逐字节一致');
});

test('D3 增量最小：D3 之前的版本确实没有越界判定（基线自证用例）', function () {
  if (!baseline || baseline.error || !baseline.source) {
    skipped += 1;
    console.log('       （跳过：基线版本不可用）');
    return;
  }
  const baseWindow = regmapContext(baseline.source);
  const baseReg = baseWindow.SF.regmap;
  assert.strictEqual(typeof baseReg.rangeBadge, 'undefined', '基线版本不应有 rangeBadge');
  /* 同一份越界数据：旧版 0 个徽标，新版 1 个 —— 证明这一条确实由本轮新增。 */
  const data = { size: '0x000-0x03F', registers: [{ name: 'BAD', offset: '0x40', width: 32 }] };
  assert.strictEqual(baseReg.renderFigure(data).querySelectorAll('.regmap-warn').length, 0);
  assert.strictEqual(reg.renderFigure(data).querySelectorAll('.regmap-warn').length, 1);
});

/* ---------------- 静态断言（D3-A9） ---------------- */

test('D3-A9 静态：导出三件套、文案与属性名写死、未新增 CSS 文件', function () {
  ['rangeIssues', 'rangeIssueText', 'rangeBadge'].forEach(function (name) {
    assert.strictEqual(typeof reg[name], 'function', 'SF.regmap 缺少导出：' + name);
  });
  assert.ok(regmapSource.indexOf("'addr-out-of-range'") > 0);
  assert.ok(regmapSource.indexOf('范围警告') > 0);
  assert.ok(regmapSource.indexOf('超出声明范围') > 0);
  assert.ok(regmapSource.indexOf('data-sf-regmap-warn-count') > 0);
  /* 既有「地址警告」文案与 addr-overlap 类型未被改动。 */
  assert.ok(regmapSource.indexOf("'地址警告'") > 0);
  assert.ok(regmapSource.indexOf("'addr-overlap'") > 0);
  /* 复用既有 .regmap-warn 类，不新增 CSS 文件。 */
  const cssFiles = fs.readdirSync(path.join(root, 'ui/css'));
  assert.deepStrictEqual(cssFiles.filter(function (name) { return /regmap/i.test(name); }), []);
  const badgeBody = regmapSource.slice(regmapSource.indexOf('function rangeBadge('));
  assert.ok(badgeBody.indexOf("el('div', 'regmap-warn')") > 0, '徽标必须复用既有 .regmap-warn');
});

console.log('\n通过 ' + passed + '，失败 ' + failed + (skipped ? '，跳过 ' + skipped : ''));
process.exit(failed ? 1 : 0);
