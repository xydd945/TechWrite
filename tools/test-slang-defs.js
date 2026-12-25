#!/usr/bin/env node
/* SystemVerilog 悬停 / 跳转定义回归
 *
 * 需求：悬停在例化的模块上要看到模块信息并能跳过去；信号也能跳到声明处。
 *
 * 钉住的东西：
 *   ① 模块索引 —— 跨文件找 module 头，行号/端口数算对，同名取先出现的；
 *   ② 定义位置 —— 模块跨文件、实例名落到模块、信号就地、信号在别的文件里也能找到；
 *   ③ 提示卡 —— 有跳转按钮且带 path/line，卡片必须可点（pointer-events 不能还是 none）；
 *   ④ 跳转 —— 同文件走 gotoLine，跨文件先 openDocByPath 再定位。
 *
 * 用法：NODE_PATH=<jsdom 所在 node_modules> node tools/test-slang-defs.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('ui/css/app.css');

const WS = 'C:/fake/ws/hdl';
const TOP = `${WS}/top.sv`;
const SUB = `${WS}/sub.sv`;
const PKG = `${WS}/defs.svh`;

const TOP_SRC = [
  'module top(input logic clk, input logic a, output logic y);',
  '  logic mid;',
  '  sub u_sub(.a(a), .y(mid));',
  '  assign y = mid;',
  'endmodule',
  '',
].join('\n');

const SUB_SRC = [
  '// 取反',
  'module sub(input logic a, output logic y);',
  '  assign y = ~a;',
  'endmodule',
  '',
].join('\n');

const PKG_SRC = '`define WIDTH 8\ntypedef logic [7:0] byte_t;\n';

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
  await app.waitFor(() => w.SF && w.SF.slang, 8000);

  const source = w.document.getElementById('code-source');
  const pane = w.document.getElementById('code-pane');
  assert.ok(source, '找不到 #code-source');
  if (pane) pane.classList.remove('hidden');
  source.value = TOP_SRC;
  const hdl = w.SF.slang;

  hdl.runNow(TOP, TOP_SRC);
  await app.sleep(120);
  /* 把「打开着的文件 + 工程里其它文件」喂给索引。
     放在 runNow 之后：run() 会用工程源文件重建 state.files，先喂会被冲掉。 */
  hdl._setFiles([
    { path: TOP, text: TOP_SRC },
    { path: SUB, text: SUB_SRC },
    { path: PKG, text: PKG_SRC },
  ]);

  await test('模块索引：三个文件里的 module 都在，行号对得上', () => {
    const names = hdl.modules().sort();
    /* jsdom 里的数组是另一个 realm 的，deepStrictEqual 会因原型不同而失败，比字符串 */
    assert.strictEqual(names.join(','), 'sub,top', '索引到的模块：' + names.join(','));
    const sub = hdl.definition('sub');
    assert.ok(sub, 'sub 没定位到');
    assert.strictEqual(sub.path, SUB, 'sub 的文件不对：' + sub.path);
    assert.strictEqual(sub.line, 2, 'sub 的行号应为 2（前面有一行注释），实际 ' + sub.line);
  });

  await test('端口解析：direction + 名字都拿到，类型关键字不算端口', () => {
    const html = hdl._hoverHtml('sub');
    assert.ok(/2 个端口/.test(html), '端口数不对：' + html);
    assert.ok(/input a/.test(html) && /output y/.test(html), '端口名/方向没渲染出来');
    assert.ok(!/logic/.test(html), 'logic 被当成端口名了');
  });

  await test('信号：就地跳到声明行', () => {
    const def = hdl.definition('mid');
    assert.ok(def, 'mid 没定位到');
    assert.strictEqual(def.path, TOP, 'mid 应在当前文件');
    assert.strictEqual(def.line, 2, 'mid 声明在第 2 行，实际 ' + def.line);
  });

  await test('实例名：跳转落到模块定义，并标明是实例', () => {
    const def = hdl.definition('u_sub');
    assert.ok(def, 'u_sub 没定位到');
    assert.strictEqual(def.path, SUB, '实例应跳到模块所在文件，实际 ' + def.path);
    const html = hdl._hoverHtml('u_sub');
    assert.ok(/实例/.test(html) && /sub/.test(html), '实例信息没渲染：' + html);
  });

  await test('信号定义在别的文件里：也能找到（跨文件兜底）', () => {
    hdl._setFiles([
      { path: TOP, text: TOP_SRC },
      { path: `${WS}/other.sv`, text: 'module other;\n  logic far_sig;\nendmodule\n' },
    ]);
    const def = hdl.definition('far_sig');
    assert.ok(def, 'far_sig 没定位到');
    assert.strictEqual(def.path, `${WS}/other.sv`, '应跳到 other.sv，实际 ' + def.path);
    assert.strictEqual(def.line, 2, 'far_sig 在第 2 行，实际 ' + def.line);
  });

  await test('提示卡：带跳转按钮，且卡片可点（pointer-events 不是 none）', () => {
    hdl._setFiles([{ path: TOP, text: TOP_SRC }, { path: SUB, text: SUB_SRC }]);
    const html = hdl._hoverHtml('sub');
    assert.ok(/slang-hover-go/.test(html), '没有跳转按钮：' + html);
    assert.ok(/data-path="[^"]*sub\.sv"/.test(html.replace(/\\/g, '/')), '按钮没带目标路径：' + html);
    const rule = (CSS.match(/\.slang-hover\{[^}]*\}/) || [''])[0];
    assert.ok(rule, '找不到 .slang-hover 规则');
    assert.ok(/pointer-events:auto/.test(rule), '卡片仍是 pointer-events:none，按钮点不到');
    assert.ok(/\.slang-hover-go\{/.test(CSS), '没有 .slang-hover-go 样式');
  });

  await test('跳转：同文件走光标定位', async () => {
    const calls = [];
    w.SF.appActions = w.SF.appActions || {};
    const prev = w.SF.appActions.openDocByPath;
    w.SF.appActions.openDocByPath = (p) => { calls.push(p); return Promise.resolve(); };
    source.value = TOP_SRC;
    hdl._setFiles([{ path: TOP, text: TOP_SRC }]);
    await hdl.reveal(TOP, 3, 3);
    const before = source.selectionStart;
    assert.strictEqual(calls.length, 0, '同文件不该去开新文档');
    assert.ok(before > 0, '光标没落在第 3 行：offset=' + before);
    const upto = source.value.slice(0, before).split('\n');
    assert.strictEqual(upto.length, 3, '光标行号不对：' + upto.length);
    w.SF.appActions.openDocByPath = prev;
  });

  await test('跨文件直接定位行列，使用零基偏移',async () => {
    const calls=[];
    const original=w.SF.appActions.openDocAtLine;
    w.SF.appActions.openDocAtLine=async (path,line,hit)=>{calls.push([path,line,hit.column,hit.width]);return true;};
    await hdl.reveal(SUB,2,3);
    assert.deepStrictEqual(calls,[[SUB,1,2,0]]);
    w.SF.appActions.openDocAtLine=original;
  });

  await test('回退接口跨文件先 openDocByPath 再定位', async () => {
    w.SF.appActions.openDocAtLine=undefined;
    const calls = [];
    w.SF.appActions.openDocByPath = (p) => { calls.push(p); return Promise.resolve(); };
    await hdl.reveal(SUB, 2, 1);
    await app.sleep(120);
    assert.deepStrictEqual(calls, [SUB], '没打开目标文件：' + JSON.stringify(calls));
  });

  await test('没有这段代码时不出卡片（不误报）', () => {
    assert.strictEqual(hdl._hoverHtml('no_such_thing_here'), '', '不存在的标识符也出了卡片');
  });

  console.log('\n通过 ' + pass + '，失败 ' + fails.length);
  if (fails.length) {
    fails.forEach((f) => console.log(' - ' + f));
    process.exit(1);
  }
  process.exit(0);
})().catch((err) => {
  console.error('启动失败：', err && err.stack ? err.stack : err);
  process.exit(1);
});
