#!/usr/bin/env node
/* 寄存器视图回归（v1.31.0 task-3）：
 *  - 地址映射纯函数 buildAddressMap（排序 / gap / overlap / 未知地址 / 表基地址覆盖）
 *  - 文档寄存器块折叠（默认折叠、localStorage 键含文档 path、重新渲染后恢复、幂等）
 *  - 寄存器面板去缩放按钮（font-size.js 无 bindRegZoom / 无 .reg-zoom）+ setReg/bumpReg API
 *  - 面板「列表 / 地址映射」切换、跳转与打印展开的静态接线
 *
 * 用法：node tools/test-registers-view.js（jsdom 通过 NODE_PATH=.tools/node_modules 提供）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const mapSource = fs.readFileSync(path.join(root, 'ui/js/regmap-map.js'), 'utf8');
const fontSizeSource = fs.readFileSync(path.join(root, 'ui/js/font-size.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(root, 'ui/css/app.css'), 'utf8');
const htmlSource = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
const mapApi = require(path.join(root, 'ui/js/regmap-map.js'));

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

/* ---------------- 纯函数：地址解析与区间 ---------------- */

function reg(name, offset, width) {
  const out = { name: name, offset: offset };
  if (width != null) out.width = width;
  return out;
}
function table(name, base, registers) {
  return { name: name, base: base, registers: registers || [] };
}
function group(name, base, size, tables, width) {
  const out = { id: 'g-' + name, name: name, base: base, tables: tables || [] };
  if (size != null) out.size = size;
  if (width != null) out.width = width;
  return out;
}
function oneTableGroup(name, base, registers, size) {
  return group(name, base, size, [table(name + '-T', base, registers)]);
}

test('parseAddressNumber：十六进制 / 下划线 / 十进制 / 正负号 / 非法输入', function () {
  assert.strictEqual(mapApi.parseAddressNumber('0x4000_0000'), 0x40000000);
  assert.strictEqual(mapApi.parseAddressNumber('0X1f'), 31);
  assert.strictEqual(mapApi.parseAddressNumber('1234'), 1234);
  assert.strictEqual(mapApi.parseAddressNumber('0x10-0x20'), NaN);
  assert.strictEqual(mapApi.parseAddressNumber(''), NaN);
  assert.ok(isNaN(mapApi.parseAddressNumber('nope')));
});

test('parseAddressSpan：单地址与区间；非法输入返回 null', function () {
  assert.deepStrictEqual(mapApi.parseAddressSpan('0x10'), { start: 0x10, end: 0x10 });
  assert.deepStrictEqual(mapApi.parseAddressSpan('0x10-0x1f'), { start: 0x10, end: 0x1f });
  assert.deepStrictEqual(mapApi.parseAddressSpan('0x1f–0x10'), { start: 0x10, end: 0x1f });
  assert.strictEqual(mapApi.parseAddressSpan('abc'), null);
});

test('registerInterval：无 range 时按位宽折字节（32 位 = 4 字节）', function () {
  assert.deepStrictEqual(mapApi.registerInterval(reg('A', '0x4', 32), 0x1000),
    { start: 0x1004, end: 0x1007 });
  assert.deepStrictEqual(mapApi.registerInterval(reg('B', '0x0', 8), 0x1000),
    { start: 0x1000, end: 0x1000 });
  assert.deepStrictEqual(mapApi.registerInterval({ name: 'R', offset: '0x0', range: '0x2-0x5' }, 0),
    { start: 0x2, end: 0x5 });
  assert.strictEqual(mapApi.registerInterval({ name: 'X' }, 0), null);
});

test('buildAddressMap：按地址升序排序（输入顺序无关）', function () {
  const data = mapApi.buildAddressMap([
    oneTableGroup('B', '0x2000', [reg('r', '0x0')]),
    oneTableGroup('C', '0x3000', [reg('r', '0x0')]),
    oneTableGroup('A', '0x1000', [reg('r', '0x0')])
  ]);
  assert.deepStrictEqual(data.blocks.map(function (b) { return b.name; }), ['A', 'B', 'C']);
  assert.deepStrictEqual(data.blocks.map(function (b) { return b.start; }), [0x1000, 0x2000, 0x3000]);
  assert.strictEqual(data.hasOverlap, false);
});

test('buildAddressMap：组间空隙（start/end/size/前后索引）', function () {
  const data = mapApi.buildAddressMap([
    oneTableGroup('A', '0x1000', [reg('r', '0x0', 32)]),
    oneTableGroup('B', '0x1010', [reg('r', '0x0', 32)])
  ]);
  assert.strictEqual(data.gaps.length, 1);
  assert.deepStrictEqual(
    { start: data.gaps[0].start, end: data.gaps[0].end, size: data.gaps[0].size,
      afterIndex: data.gaps[0].afterIndex, beforeIndex: data.gaps[0].beforeIndex },
    { start: 0x1004, end: 0x100f, size: 12, afterIndex: 0, beforeIndex: 1 });
});

test('buildAddressMap：地址紧邻时没有 gap', function () {
  const data = mapApi.buildAddressMap([
    oneTableGroup('A', '0x1000', [reg('r', '0x0', 32)]),
    oneTableGroup('B', '0x1004', [reg('r', '0x0', 32)])
  ]);
  assert.deepStrictEqual(data.gaps, []);
});

test('buildAddressMap：地址重叠标记双向 + hasOverlap', function () {
  const data = mapApi.buildAddressMap([
    group('A', '0x1000', '0x10', [table('A-T', '0x1000', [reg('r', '0x0')])]),
    group('B', '0x1008', '0x10', [table('B-T', '0x1008', [reg('r', '0x0')])])
  ]);
  assert.strictEqual(data.hasOverlap, true);
  assert.strictEqual(data.blocks[0].overlap, true);
  assert.strictEqual(data.blocks[1].overlap, true);
  assert.ok(data.blocks[0].overlapWith.indexOf('B') >= 0);
  assert.ok(data.blocks[1].overlapWith.indexOf('A') >= 0);
});

test('buildAddressMap：缺基地址的组进入 unknown，并被排除出地址空间', function () {
  const data = mapApi.buildAddressMap([
    group('OK', '0x1000', null, [table('T', '0x1000', [reg('r', '0x0')])]),
    group('NOBASE', '', null, [table('T', '', [reg('r', '0x0')])])
  ]);
  assert.deepStrictEqual(data.blocks.map(function (b) { return b.name; }), ['OK']);
  assert.strictEqual(data.unknown.length, 1);
  assert.strictEqual(data.unknown[0].name, 'NOBASE');
  assert.ok(/基地址/.test(data.unknown[0].reason), '未知原因应说明缺少基地址: ' + data.unknown[0].reason);
  assert.strictEqual(data.unknown[0].registerCount, 1);
  assert.strictEqual(data.unknownRegisterCount, 1);
});

test('buildAddressMap：表基地址覆盖组基地址', function () {
  const data = mapApi.buildAddressMap([
    group('G', '0x2000', null, [table('T', '0x3000', [reg('r', '0x4', 32)])])
  ]);
  assert.strictEqual(data.blocks.length, 1);
  assert.strictEqual(data.blocks[0].start, 0x3000);
  assert.strictEqual(data.blocks[0].tables[0].start, 0x3000);
  assert.strictEqual(data.blocks[0].tables[0].end, 0x3007);
});

test('buildAddressMap：组 size 扩展块尾地址', function () {
  const data = mapApi.buildAddressMap([
    group('G', '0x1000', '0x100', [table('T', '0x1000', [reg('r', '0x0')])])
  ]);
  assert.strictEqual(data.blocks[0].start, 0x1000);
  assert.strictEqual(data.blocks[0].end, 0x10ff);
  assert.strictEqual(data.blocks[0].span, 0x100);
});

test('buildAddressMap：组 size 的地址范围写法（0x000-0x0FF）也生效', function () {
  const data = mapApi.buildAddressMap([
    group('G', '0x1000', '0x000-0x0FF', [table('T', '0x1000', [reg('r', '0x0')])])
  ]);
  assert.strictEqual(data.blocks[0].start, 0x1000);
  assert.strictEqual(data.blocks[0].end, 0x10ff);
});

test('buildAddressMap：空组（有基地址、无寄存器）保留为零跨度块', function () {
  const data = mapApi.buildAddressMap([group('EMPTY', '0x5000', null, [])]);
  assert.strictEqual(data.blocks.length, 1);
  assert.strictEqual(data.blocks[0].registerCount, 0);
  assert.strictEqual(data.blocks[0].start, 0x5000);
  assert.strictEqual(data.blocks[0].end, 0x5000);
  assert.strictEqual(data.blocks[0].span, 1);
});

test('buildAddressMap：空输入返回空结构（不抛异常）', function () {
  [undefined, null, []].forEach(function (input) {
    const data = mapApi.buildAddressMap(input);
    assert.deepStrictEqual(data.blocks, []);
    assert.deepStrictEqual(data.gaps, []);
    assert.deepStrictEqual(data.unknown, []);
    assert.strictEqual(data.hasOverlap, false);
    assert.strictEqual(data.registerCount, 0);
  });
});

test('buildAddressMap：寄存器的 range 解析进区间（range 相对表基地址）', function () {
  const data = mapApi.buildAddressMap([
    group('G', '0x1000', null, [table('T', '0x1000',
      [{ name: 'R', offset: '0x10', range: '0x0-0x3' }])])
  ]);
  const tableBlock = data.blocks[0].tables[0];
  assert.strictEqual(tableBlock.start, 0x1000);
  assert.strictEqual(tableBlock.end, 0x1003);
});

/* ---------------- 折叠状态的键与存储 ---------------- */

test('collapseKey：包含文档 path + 组 key + 寄存器 key', function () {
  const key = mapApi.collapseKey('/docs/a.md', 'reggroup:GPIO', 'reg:CTRL');
  assert.ok(key.indexOf('/docs/a.md') === 0);
  assert.ok(key.indexOf('reggroup:GPIO') >= 0);
  assert.ok(key.indexOf('reg:CTRL') >= 0);
  assert.notStrictEqual(key, mapApi.collapseKey('/docs/b.md', 'reggroup:GPIO', 'reg:CTRL'));
});

test('默认折叠：折叠存储里没有键即视为折叠，展开才写入 1', function () {
  const key = mapApi.collapseKey('/a.md', 'g', 'r');
  assert.strictEqual(mapApi.isRegisterCollapsed({}, key), true);
  const expanded = mapApi.setRegisterCollapsed({}, key, false);
  assert.strictEqual(expanded[key], 1);
  assert.strictEqual(mapApi.isRegisterCollapsed(expanded, key), false);
  const collapsed = mapApi.setRegisterCollapsed(expanded, key, true);
  assert.ok(!(key in collapsed));
});

test('视图选择持久化：readRegView 只认 map，其它值回落 list', function () {
  const storage = memoryStorage();
  assert.strictEqual(mapApi.readRegView(storage), 'list');
  mapApi.writeRegView(storage, 'map');
  assert.strictEqual(storage.getItem(mapApi.VIEW_KEY), 'map');
  assert.strictEqual(mapApi.readRegView(storage), 'map');
  mapApi.writeRegView(storage, 'weird');
  assert.strictEqual(mapApi.readRegView(storage), 'list');
});

function memoryStorage(seed) {
  const data = Object.assign({}, seed || {});
  return {
    getItem: function (key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem: function (key, value) { data[key] = String(value); },
    removeItem: function (key) { delete data[key]; },
    dump: function () { return data; }
  };
}

/* ---------------- 文档寄存器块折叠（jsdom） ---------------- */

const REGISTER_HTML = '<!doctype html><html><body><article id="doc">' +
  '<figure class="regmap" data-regmap-group-key="reggroup:GPIO">' +
  '<section class="regmap-table" data-regmap-table-key="regtab:GPIO/CTRL">' +
  '<div class="regmap-register" data-regmap-register-key="reg:CTRL">' +
  '<div class="regmap-reg-head">' +
  '<span class="regmap-offset">0x0</span>' +
  '<span class="regmap-reg-name">CTRL</span>' +
  '<span class="regmap-tags"><span class="regmap-tag">范围 0x00-0x03</span>' +
  '<span class="regmap-tag">32 位</span></span>' +
  '</div>' +
  '<p class="regmap-reg-desc">控制寄存器</p>' +
  '<table class="regmap-fields"><tbody>' +
  '<tr><td>31:8</td><td>保留</td></tr>' +
  '<tr><td>7:0</td><td>EN</td></tr>' +
  '</tbody></table>' +
  '<div class="regmap-graphic"><div class="regmap-graphic-head">位域图</div></div>' +
  '</div></section></figure></article></body></html>';

function registerWindow() {
  const dom = new JSDOM(REGISTER_HTML, {
    url: 'https://techwriter.test/doc',
    runScripts: 'outside-only'
  });
  const win = dom.window;
  win.eval(mapSource);
  return win;
}

test('enhanceDocRegisters：默认折叠、aria-expanded=false、摘要显示字段数与位宽', function () {
  const win = registerWindow();
  const storage = memoryStorage();
  const result = win.SF.regmapMap.enhanceDocRegisters(win.document, {
    path: '/docs/a.md', storage: storage
  });
  assert.strictEqual(result.count, 1);
  const block = win.document.querySelector('.regmap-register');
  assert.ok(block.classList.contains('is-collapsed'), '默认应折叠');
  assert.strictEqual(block.getAttribute('data-sf-reg-collapse-key'),
    win.SF.regmapMap.collapseKey('/docs/a.md', 'reggroup:GPIO', 'reg:CTRL'));
  const toggle = block.querySelector('.regmap-reg-toggle');
  assert.ok(toggle, '缺少折叠按钮');
  assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(/展开/.test(toggle.getAttribute('title') || ''), '折叠时 title 应为展开动作');
  const summary = block.querySelector('.regmap-reg-summary');
  assert.ok(summary, '缺少一行摘要');
  assert.strictEqual(summary.textContent, '2 字段 · 32 位',
    '摘要字段数/位宽不对（相邻标签不能粘连）: ' + summary.textContent);
  assert.ok(block.querySelector('.regmap-fields'), '字段表节点应保留（由 CSS 折叠）');
  assert.ok(block.querySelector('.regmap-graphic'), '位域图节点应保留（由 CSS 折叠）');
});

test('enhanceDocRegisters：点击展开写入持久化键，再次点击折叠移除', function () {
  const win = registerWindow();
  const storage = memoryStorage();
  const api = win.SF.regmapMap;
  api.enhanceDocRegisters(win.document, { path: '/docs/a.md', storage: storage });
  const block = win.document.querySelector('.regmap-register');
  const toggle = block.querySelector('.regmap-reg-toggle');
  const key = api.collapseKey('/docs/a.md', 'reggroup:GPIO', 'reg:CTRL');

  toggle.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(!block.classList.contains('is-collapsed'), '点击后应展开');
  assert.strictEqual(toggle.getAttribute('aria-expanded'), 'true');
  const stored = JSON.parse(storage.getItem(api.COLLAPSE_KEY) || '{}');
  assert.strictEqual(stored[key], 1, '展开状态应写入 localStorage');

  toggle.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(block.classList.contains('is-collapsed'), '再点应折叠');
  assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
  const after = JSON.parse(storage.getItem(api.COLLAPSE_KEY) || '{}');
  assert.ok(!(key in after), '折叠后应移除持久化键（默认折叠）');
});

test('默认只折叠字段表：位域图不随折叠收起（无 body.reg-fold-graphic）', function () {
  const win = registerWindow();
  const api = win.SF.regmapMap;
  const storage = memoryStorage();
  api.enhanceDocRegisters(win.document, { path: '/docs/a.md', storage: storage });
  assert.strictEqual(api.isGraphicFolded(storage), false, '默认不应折叠位域图');
  assert.ok(!win.document.body.classList.contains('reg-fold-graphic'), '默认不应给 body 挂 reg-fold-graphic');
  const toggle = win.document.querySelector('.regmap-reg-toggle');
  assert.ok(!/与位域图/.test(toggle.getAttribute('title') || ''), '默认 title 不应声称位域图会收起');
  assert.ok(/设置中可改为一起收起/.test(toggle.getAttribute('title') || ''), '默认 title 应提示可在设置中改');
});

test('setGraphicFold(true) → body.reg-fold-graphic + 持久化；false 恢复', function () {
  const win = registerWindow();
  const api = win.SF.regmapMap;
  const storage = memoryStorage();
  assert.strictEqual(api.setGraphicFold(true, storage), true);
  assert.strictEqual(storage.getItem(api.FOLD_GRAPHIC_KEY), '1');
  assert.ok(win.document.body.classList.contains('reg-fold-graphic'), 'true 时 body 应挂类');
  assert.strictEqual(api.isGraphicFolded(storage), true);
  api.enhanceDocRegisters(win.document, { path: '/docs/a.md', storage: storage });
  const toggle = win.document.querySelector('.regmap-reg-toggle');
  assert.ok(/与位域图/.test(toggle.getAttribute('title') || ''), '开启后 title 应说明位域图一起收起');
  assert.strictEqual(api.setGraphicFold(false, storage), false);
  assert.strictEqual(storage.getItem(api.FOLD_GRAPHIC_KEY), '0');
  assert.ok(!win.document.body.classList.contains('reg-fold-graphic'));
});

test('设置面板：寄存器图形段有「折叠时同时收起位域图」开关并已接线', function () {
  const html = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
  assert.ok(html.indexOf('id="settings-reg-fold-graphic"') >= 0, '缺少设置开关');
  assert.ok(html.indexOf('折叠字段表时同时收起位域图') >= 0, '开关文案缺失');
  const app = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
  assert.ok(/SF\.regmapMap\.isGraphicFolded\(\)/.test(app), 'openSettings 未回填开关');
  assert.ok(/SF\.regmapMap\.setGraphicFold\(!!foldGraphicBox\.checked\)/.test(app), 'saveSettings 未保存开关');
});

test('enhanceDocRegisters：文档重新渲染后按同一 storage 恢复展开状态', function () {
  const storage = memoryStorage();
  const first = registerWindow();
  const api1 = first.SF.regmapMap;
  api1.enhanceDocRegisters(first.document, { path: '/docs/a.md', storage: storage });
  first.document.querySelector('.regmap-reg-toggle')
    .dispatchEvent(new first.MouseEvent('click', { bubbles: true, cancelable: true }));

  const second = registerWindow();
  second.SF.regmapMap.enhanceDocRegisters(second.document, { path: '/docs/a.md', storage: storage });
  const block = second.document.querySelector('.regmap-register');
  assert.ok(!block.classList.contains('is-collapsed'), '重新渲染后应恢复展开');
  assert.strictEqual(block.querySelector('.regmap-reg-toggle').getAttribute('aria-expanded'), 'true');
});

test('enhanceDocRegisters：不同文档 path 不共享折叠状态', function () {
  const storage = memoryStorage();
  const first = registerWindow();
  first.SF.regmapMap.enhanceDocRegisters(first.document, { path: '/docs/a.md', storage: storage });
  first.document.querySelector('.regmap-reg-toggle')
    .dispatchEvent(new first.MouseEvent('click', { bubbles: true, cancelable: true }));

  const second = registerWindow();
  second.SF.regmapMap.enhanceDocRegisters(second.document, { path: '/docs/b.md', storage: storage });
  assert.ok(second.document.querySelector('.regmap-register').classList.contains('is-collapsed'),
    '另一份文档应保持默认折叠');
});

test('enhanceDocRegisters：幂等（重复增强不重复注入按钮/摘要）', function () {
  const win = registerWindow();
  const storage = memoryStorage();
  const api = win.SF.regmapMap;
  api.enhanceDocRegisters(win.document, { path: '/docs/a.md', storage: storage });
  api.enhanceDocRegisters(win.document, { path: '/docs/a.md', storage: storage });
  const block = win.document.querySelector('.regmap-register');
  assert.strictEqual(block.querySelectorAll('.regmap-reg-toggle').length, 1);
  assert.strictEqual(block.querySelectorAll('.regmap-reg-summary').length, 1);
});

/* ---------------- 面板去缩放按钮 + setReg API ---------------- */

test('font-size.js：bindRegZoom/reg-zoom 已彻底移除，保留设置滑块接线', function () {
  assert.ok(fontSizeSource.indexOf('bindRegZoom') < 0, 'font-size.js 仍有 bindRegZoom');
  assert.ok(fontSizeSource.indexOf('watchRegZoom') < 0, 'font-size.js 仍有 watchRegZoom');
  assert.ok(fontSizeSource.indexOf('reg-zoom') < 0, 'font-size.js 仍有 reg-zoom');
  assert.ok(fontSizeSource.indexOf("getElementById('settings-reg-font')") >= 0,
    'font-size.js 应保留设置里的寄存器字号滑块');
  assert.ok(appCss.indexOf('.reg-zoom') < 0, 'app.css 仍残留 .reg-zoom 样式');
  assert.ok(htmlSource.indexOf('reg-zoom') < 0, 'index.html 仍残留 reg-zoom');
});

function fontWindow() {
  const dom = new JSDOM('<!doctype html><html><body>' +
    '<input id="settings-reg-font" type="range" min="10" max="18" step="1" value="12">' +
    '<span id="settings-reg-font-val"></span>' +
    '</body></html>', {
    url: 'https://techwriter.test/',
    runScripts: 'outside-only'
  });
  dom.window.eval(fontSizeSource);
  return dom.window;
}

test('SF.fontSize.setReg/bumpReg：改字号、写 CSS 变量、持久化', function () {
  const win = fontWindow();
  assert.strictEqual(typeof win.SF.fontSize.setReg, 'function', '缺少 setReg');
  assert.strictEqual(typeof win.SF.fontSize.bumpReg, 'function', '缺少 bumpReg');
  assert.strictEqual(win.SF.fontSize.setReg(17), 17);
  assert.strictEqual(win.SF.fontSize.reg(), 17);
  assert.strictEqual(win.document.documentElement.style.getPropertyValue('--reg-font-size'), '17px');
  assert.strictEqual(win.localStorage.getItem('sf-desk-reg-font'), '17');
  assert.strictEqual(win.SF.fontSize.bumpReg(1), 18);
  assert.strictEqual(win.SF.fontSize.bumpReg(-2), 16);
});

test('SF.fontSize.setReg：夹在 10–18 之间（含非法输入回落默认 12）', function () {
  const win = fontWindow();
  assert.strictEqual(win.SF.fontSize.setReg(99), 18);
  assert.strictEqual(win.SF.fontSize.setReg(1), 10);
  assert.strictEqual(win.SF.fontSize.bumpReg(-100), 10);
  assert.strictEqual(win.SF.fontSize.bumpReg(100), 18);
  assert.strictEqual(win.SF.fontSize.setReg('abc'), 12);
  assert.strictEqual(win.SF.fontSize.reg(), 12);
});

/* ---------------- 面板视图 / 打印 / 跳转接线（静态） ---------------- */

test('index.html：列表/地址映射切换、映射容器、脚本顺序、设置滑块保留', function () {
  const dom = new JSDOM(htmlSource);
  const doc = dom.window.document;
  const buttons = doc.querySelectorAll('#registers-panel [data-reg-view]');
  assert.strictEqual(buttons.length, 2, '应有列表/地址映射两个切换按钮');
  const values = Array.prototype.map.call(buttons, function (b) {
    return b.getAttribute('data-reg-view');
  });
  assert.deepStrictEqual(values, ['list', 'map']);
  assert.strictEqual(buttons[0].getAttribute('aria-pressed'), 'true');
  assert.strictEqual(buttons[1].getAttribute('aria-pressed'), 'false');
  assert.ok(doc.getElementById('reg-map'), '缺少 #reg-map 映射容器');
  assert.ok(doc.getElementById('reg-tree'), '缺少 #reg-tree 列表容器');
  assert.ok(doc.getElementById('settings-reg-font'), '设置里的寄存器字号滑块被删了');
  const mapScript = htmlSource.indexOf('js/regmap-map.js');
  assert.ok(mapScript > htmlSource.indexOf('js/regmap.js'), 'regmap-map.js 应在 regmap.js 之后');
  assert.ok(mapScript < htmlSource.indexOf('js/app.js'), 'regmap-map.js 应在 app.js 之前');
  dom.window.close();
});

test('app.js：视图切换 / 映射渲染 / 跳转与 flash / 折叠增强均已接线', function () {
  assert.ok(/var regView = 'list'/.test(appSource), '缺少 regView 状态');
  assert.ok(/function setRegView\(/.test(appSource), '缺少 setRegView');
  assert.ok(/function renderRegMap\(/.test(appSource), '缺少 renderRegMap');
  assert.ok(/data-reg-view/.test(appSource), '视图切换按钮未接线');
  assert.ok(/SF\.regmapMap\.readRegView/.test(appSource) &&
    /\.writeRegView\(/.test(appSource), '视图选择未持久化');
  assert.ok(/\[data-regmap-table-key\]/.test(appSource), '跳转未优先用 data-regmap-table-key');
  assert.ok(/\[data-regmap-group-key\]/.test(appSource), '跳转未优先用 data-regmap-group-key');
  assert.ok(/regmap-flash/.test(appSource), '跳转未加 flash 高亮');
  assert.ok(/function decorateDocRegisters\(/.test(appSource), '缺少文档折叠增强接线');
  assert.ok((appSource.match(/decorateDocRegisters\(\)/g) || []).length >= 3,
    'renderDoc/renderPreview/bindRegisters 都应调用 decorateDocRegisters');
  assert.ok(/SF\.fontSize\.setReg/.test(appSource), 'Ctrl+滚轮路由未调用 SF.fontSize.setReg');
});

test('app.css：地址映射视图、折叠态与打印强制展开规则齐全', function () {
  assert.ok(/\.reg-view-switch\b/.test(appCss), '缺少视图切换样式');
  assert.ok(appCss.indexOf('.reg-map-block') >= 0, '缺少映射块样式');
  assert.ok(appCss.indexOf('.reg-map-gap') >= 0, '缺少 gap 条样式');
  assert.ok(appCss.indexOf('.reg-map-unknown') >= 0, '缺少地址未知分组样式');
  assert.ok(appCss.indexOf('.regmap-reg-toggle') >= 0, '缺少折叠按钮样式');
  assert.ok(appCss.indexOf('.regmap-register.is-collapsed .regmap-reg-summary') >= 0,
    '折叠时摘要应显示');
  assert.ok(appCss.indexOf('.regmap-register.is-collapsed > .regmap-fields') >= 0,
    '折叠时应隐藏字段表');
  assert.ok(appCss.indexOf('body.reg-fold-graphic .regmap-register.is-collapsed > .regmap-graphic') >= 0,
    '开启设置后才应隐藏位域图');
  const graphicHide = appCss.indexOf('.regmap-register.is-collapsed > .regmap-graphic');
  assert.ok(graphicHide > 0, '缺少位域图隐藏规则');
  assert.ok(appCss.slice(Math.max(0, graphicHide - 48), graphicHide).indexOf('body.reg-fold-graphic') >= 0,
    '位域图只在设置开启（body.reg-fold-graphic）后隐藏');
  assert.ok(appCss.indexOf('.regmap-register.is-collapsed > .regmap-fields{display:table!important}') >= 0,
    '打印时应强制展开字段表');
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
