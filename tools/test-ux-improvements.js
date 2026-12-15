#!/usr/bin/env node
/* 新建文件弹窗 / 代码同名高亮 / 悬浮提示 Ctrl 门控 回归
 *
 * 需求：
 *   ① 新建文件弹窗使用 app 风格，而不是原生 window.prompt；
 *   ② 文件名默认不补 .md，类型下拉默认「按文件名」，可选常见后缀；
 *   ③ 代码编辑区双击选中标识符时，同词全量高亮（整词匹配，不污染语法高亮）；
 *   ④ 变量悬浮信息只在按住 Ctrl（macOS 为 Meta）时才自动弹出。
 *
 * 用法：NODE_PATH=<jsdom 所在 node_modules> node tools/test-ux-improvements.js
 */
'use strict';

const assert = require('assert');
const boot = require('./lib-ui-boot');

const CODE_PATH = 'C:/fake/ws/counter.sv';
const CODE_SRC = [
  'module wordtest(input logic clk, input logic data_x, output logic data_xyz);',
  '  logic data_x;',
  '  logic data_xyz;',
  '  assign data_xyz = data_x & clk;',
  'endmodule',
  ''
].join('\n');

let pass = 0;
const fails = [];
async function test(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    fails.push(name + ' :: ' + (err && err.message ? err.message : err));
    console.log('  FAIL ' + name + '\n       ' + (err && err.message));
  }
}

(async function main() {
  const app = boot({ dock: false });
  const w = app.window;
  const doc = w.document;
  await app.waitFor(() => w.SF && w.SF.appActions && w.SF.slang && w.SF.input, 8000);
  await app.waitFor(() => w.SF.appActions.getWorkspaceRoot(), 8000);

  const calls = [];
  const core = w.__TAURI__.core;
  const originalInvoke = core.invoke;
  let promptCalls = 0;
  w.prompt = function () { promptCalls += 1; return 'native.md'; };
  core.invoke = function (cmd, args) {
    calls.push({ cmd: cmd, args: args || {} });
    if (cmd === 'create_doc') return Promise.resolve('C:/fake/ws/' + args.name);
    if (cmd === 'read_doc') {
      if (String(args.path || '').slice(-3).toLowerCase() === '.sv') return Promise.resolve(CODE_SRC);
      return originalInvoke(cmd, args);
    }
    if (cmd === 'list_dir') {
      return Promise.resolve([
        { name: 'guide.md', path: 'C:/fake/ws/guide.md', isDir: false, size: 256, mtime: 1700000000 },
        { name: 'counter.sv', path: CODE_PATH, isDir: false, size: CODE_SRC.length, mtime: 1700000001 }
      ]);
    }
    return originalInvoke(cmd, args);
  };

  const modal = doc.getElementById('new-file-editor');
  const nameEl = doc.getElementById('new-file-name');
  const typeEl = doc.getElementById('new-file-type');

  await test('新建文件使用 app 风格弹窗，不调用原生 prompt', async () => {
    assert.ok(modal, '缺少 #new-file-editor');
    assert.ok(modal.classList.contains('reg-modal'), '弹窗未使用 .reg-modal 风格');
    assert.ok(modal.classList.contains('hidden'), '初始状态应隐藏');
    app.click(doc.getElementById('btn-new'));
    await app.sleep(20);
    assert.ok(!modal.classList.contains('hidden'), '点击新建后弹窗未打开');
    assert.strictEqual(promptCalls, 0, '不应调用 window.prompt');
    assert.strictEqual(nameEl.value, '', '新建弹窗不应预填 untitled.md');
    assert.strictEqual(typeEl.value, '', '文件类型默认应为「按文件名（不自动补后缀）」');
  });

  await test('非法文件名：弹窗内报错且不调用 create_doc，Esc 可关闭', async () => {
    const before = calls.filter((c) => c.cmd === 'create_doc').length;
    nameEl.value = 'bad/name.sv';
    app.click(doc.getElementById('new-file-create'));
    await app.sleep(20);
    const error = doc.getElementById('new-file-error');
    assert.ok(error && !error.classList.contains('hidden'), '未显示内联错误');
    assert.ok(/非法字符/.test(error.textContent), '错误提示应说明非法字符');
    assert.strictEqual(calls.filter((c) => c.cmd === 'create_doc').length, before, '非法文件名不应提交');
    assert.ok(!modal.classList.contains('hidden'), '出错后弹窗应保持打开');
    var focusTarget = doc.activeElement || doc.body;
    focusTarget.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await app.sleep(20);
    assert.ok(modal.classList.contains('hidden'), 'Esc 未关闭新建弹窗');
  });

  await test('选择 .sv 时自动补齐/替换后缀，并按新文件名创建与打开', async () => {
    app.click(doc.getElementById('btn-new'));
    await app.sleep(20);
    nameEl.value = 'counter.md';
    typeEl.value = '.sv';
    typeEl.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.strictEqual(nameEl.value, 'counter.sv', '选择 .sv 后应替换原后缀');
    app.click(doc.getElementById('new-file-create'));
    const created = await app.waitFor(() => calls.some((c) => c.cmd === 'create_doc' && c.args.name === 'counter.sv'), 3000);
    assert.ok(created, 'create_doc 未收到 counter.sv');
    assert.ok(modal.classList.contains('hidden') || await app.waitFor(() => modal.classList.contains('hidden'), 3000), '创建后弹窗未关闭');
    const rec = calls.filter((c) => c.cmd === 'create_doc').slice(-1)[0];
    assert.ok(!/\.md$/.test(rec.args.name), '不应被强制补成 .md');
    assert.ok(!/\.md\.sv$/.test(rec.args.name), '后缀替换后不应重复拼接');
    const source = doc.getElementById('code-source');
    const opened = await app.waitFor(() => source && source.value === CODE_SRC, 5000);
    assert.ok(opened, '创建后未打开代码文档');
    assert.ok(doc.getElementById('code-pane') && !doc.getElementById('code-pane').classList.contains('hidden'), '代码编辑区未显示');
  });

  await test('双击选中标识符：全文同名整词高亮，不命中前缀词', async () => {
    await app.waitFor(() => doc.getElementById('code-source').value === CODE_SRC, 3000);
    const source = doc.getElementById('code-source');
    const highlight = doc.getElementById('code-highlight');
    source.focus();
    assert.strictEqual(doc.activeElement, source, '代码 textarea 未获得焦点');
    const at = CODE_SRC.indexOf('data_x');
    source.setSelectionRange(at, at + 'data_x'.length);
    source.dispatchEvent(new w.Event('select', { bubbles: true }));
    await app.sleep(20);
    let marks = highlight.querySelectorAll('mark.code-word-match');
    assert.strictEqual(marks.length, 3, '应高亮 3 处独立 data_x，实际 ' + marks.length);
    for (let i = 0; i < marks.length; i += 1) assert.strictEqual(marks[i].textContent, 'data_x');
    assert.ok(highlight.querySelectorAll('.tok-kw').length > 0, '同名高亮不应破坏语法高亮 span');
    assert.strictEqual(highlight.textContent.replace(/\n$/, ''), CODE_SRC, '高亮后文本应与源码一致');
  });

  await test('选区不是单个标识符 / 收起选区时清除高亮', async () => {
    const source = doc.getElementById('code-source');
    const highlight = doc.getElementById('code-highlight');
    const at = CODE_SRC.indexOf('data_x');
    source.setSelectionRange(at, at + 'data_x,'.length);
    source.dispatchEvent(new w.Event('select', { bubbles: true }));
    assert.strictEqual(highlight.querySelectorAll('mark.code-word-match').length, 0, '非整词选区不应高亮');
    source.setSelectionRange(at, at + 'data_x'.length);
    source.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
    await app.sleep(30);
    assert.strictEqual(highlight.querySelectorAll('mark.code-word-match').length, 3, 'mouseup 后应重新高亮');
    source.setSelectionRange(0, 0);
    source.dispatchEvent(new w.Event('select', { bubbles: true }));
    assert.strictEqual(highlight.querySelectorAll('mark.code-word-match').length, 0, '收起选区应清除高亮');
  });

  await test('变量悬浮窗默认不自动弹出，按住 Ctrl 后才弹出，松开隐藏', async () => {
    const source = doc.getElementById('code-source');
    const hdl = w.SF.slang;
    source.style.lineHeight = '20px';
    source.style.padding = '0';
    hdl.runNow(CODE_PATH, CODE_SRC);
    await app.sleep(150);
    assert.ok(hdl._hoverHtml('data_x'), '测试夹具里缺少 data_x 的悬浮信息');
    const lines = CODE_SRC.split('\n');
    const lineIdx = lines.findIndex((l) => /assign .*data_x/.test(l));
    const m = /\bdata_x\b/.exec(lines[lineIdx]);
    assert.ok(lineIdx >= 0 && m, '找不到 data_x 使用位置');
    const x = m.index * 8 + 2;
    const y = lineIdx * 20 + 10;
    const move = (ctrl) => source.dispatchEvent(new w.MouseEvent('mousemove', {
      bubbles: true, clientX: x, clientY: y, ctrlKey: !!ctrl
    }));
    const hover = () => doc.getElementById('slang-hover');
    const visible = () => { const n = hover(); return !!(n && !n.classList.contains('hidden')); };

    move(false);
    await app.sleep(470);
    assert.ok(!visible(), '未按 Ctrl 时不应自动弹出悬浮窗');

    w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Control', bubbles: true, ctrlKey: true }));
    await app.sleep(470);
    assert.ok(visible(), '鼠标停在词上再按 Ctrl 应弹出悬浮窗');
    assert.ok(/data_x/.test(hover().textContent), '悬浮窗应显示 data_x 信息');

    w.dispatchEvent(new w.KeyboardEvent('keyup', { key: 'Control', bubbles: true }));
    assert.ok(!visible(), '松开 Ctrl 应立即隐藏悬浮窗');

    move(true);
    await app.sleep(470);
    assert.ok(visible(), '按住 Ctrl 移入词语应自动弹出悬浮窗');
    move(false);
    assert.ok(!visible(), '松开 Ctrl 再移动鼠标应隐藏悬浮窗');
  });

  await test('不选类型时按输入文件名原样创建，不自动补 .md', async () => {
    app.click(doc.getElementById('btn-new'));
    await app.sleep(20);
    nameEl.value = 'counter';
    typeEl.value = '';
    app.click(doc.getElementById('new-file-create'));
    const created = await app.waitFor(() => calls.some((c) => c.cmd === 'create_doc' && c.args.name === 'counter'), 3000);
    assert.ok(created, 'create_doc 未收到原样文件名 counter');
    await app.waitFor(() => modal.classList.contains('hidden'), 3000);
  });

  if (app.errors && app.errors.length) {
    console.log('\njsdom errors:');
    app.errors.slice(0, 10).forEach((e) => console.log('  ' + e));
  }
  console.log('\n通过 ' + pass + '，失败 ' + fails.length);
  if (fails.length) {
    fails.forEach((f) => console.log(' - ' + f));
    process.exit(1);
  }
  process.exit(0);
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
