#!/usr/bin/env node
/* 搜索/替换回归：划词种子、正则、$1 分组、只读面、块间换行
 * 用法：node tools/test-find-replace.js（NODE_PATH 指向 .tools/node_modules）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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

(async function main() {
  const app = boot({ dock: false });
  const w = app.window;
  const d = w.document;
  const ready = await app.waitFor(() => w.SF && w.SF.find && d.readyState === 'complete', 10000);
  const SF = w.SF;
  const find = SF && SF.find;

  function textarea(value) {
    const el = d.createElement('textarea');
    el.value = value;
    d.body.appendChild(el);
    return el;
  }

  /* ------------------------------ 静态接线 ------------------------------ */
  test('SF.find 已挂载', function () {
    assert.ok(ready && find, 'SF.find 未挂载（脚本没加载或 find.js 抛错）');
    assert.strictEqual(typeof find.textareaTarget, 'function', '缺 textareaTarget');
    assert.strictEqual(typeof find.domTarget, 'function', '缺 domTarget');
  });

  test('只读面：终端与 PDF 声明 canReplace=false，并给出选区', function () {
    const term = read('ui/js/terminal.js');
    const pdf = read('ui/js/pdfview.js');
    assert.ok(/canReplace:\s*false/.test(term), '终端没标只读');
    assert.ok(/canReplace:\s*false/.test(pdf), 'PDF 没标只读');
    assert.ok(/selection:\s*function/.test(term), '终端没给选区');
    assert.ok(/selection:\s*function/.test(pdf), 'PDF 没给选区');
  });

  test('编辑菜单：有查找…与替换…两项，且走 SF.find', function () {
    const src = read('ui/js/menubar.js');
    assert.ok(/label: '查找…'/.test(src), '菜单缺「查找…」');
    assert.ok(/label: '替换…'/.test(src), '菜单缺「替换…」');
    assert.ok(/SF\.find\.openActive\(true\)/.test(src), '替换项没调 openActive(true)');
  });

  test('帮助：快捷键表里写了 Ctrl+F / Ctrl+H / F3', function () {
    const src = read('ui/index.html');
    assert.ok(/Ctrl \+ F/.test(src), '帮助缺 Ctrl+F');
    assert.ok(/Ctrl \+ H/.test(src), '帮助缺 Ctrl+H');
    assert.ok(/id="help-kbd">F3</.test(src) || /F3<\/kbd>/.test(src), '帮助缺 F3');
  });

  /* ------------------------------ 正则诊断 ------------------------------ */
  test('compilePattern：非法正则给出 error，合法给出 g 标志', function () {
    const bad = find.compilePattern('([a-z]', { regex: true });
    assert.ok(bad.error, '非法正则应当带 error');
    assert.strictEqual(bad.re, null, '非法正则不该给出 re');
    const ok = find.compilePattern('a+', { regex: true });
    assert.strictEqual(ok.error, null, '合法正则不该报错');
    assert.ok(ok.re instanceof w.RegExp, 're 不是 RegExp');
    assert.ok(ok.re.flags.indexOf('g') >= 0, 're 缺 g 标志');
    assert.ok(ok.re.flags.indexOf('i') >= 0, '默认应当忽略大小写');
  });

  /* ------------------------------ textarea ------------------------------ */
  test('textarea：普通搜索计数与上下跳转', function () {
    const el = textarea('foo bar foo baz foo');
    const t = find.textareaTarget(el);
    const r = t.search('foo', {});
    assert.strictEqual(r.count, 3, '命中数不对：' + r.count);
    assert.strictEqual(r.index, 0, '搜完应当停在第一条');
    assert.strictEqual(t.next().index, 1, 'next 没前进');
    assert.strictEqual(t.prev().index, 0, 'prev 没后退');
    assert.strictEqual(t.prev().index, 2, 'prev 没回绕到最后一条');
  });

  test('正则替换：$1 $2 会被展开（全部替换）', function () {
    const el = textarea('a1 b2 c3');
    const t = find.textareaTarget(el);
    t.search('([a-z])([0-9])', { regex: true });
    const r = t.replaceAll('$2$1');
    assert.strictEqual(r.replaced, 3, '替换条数不对：' + r.replaced);
    assert.strictEqual(el.value, '1a 2b 3c', '分组没有展开：' + el.value);
  });

  test('非正则替换：$& 保持字面量，不被当成分组引用', function () {
    const el = textarea('foo');
    const t = find.textareaTarget(el);
    t.search('foo', {});
    t.replaceAll('[$&]');
    assert.strictEqual(el.value, '[$&]', '非正则模式把 $& 展开了：' + el.value);
  });

  test('单次替换：只动当前一条，其余保持原样', function () {
    const el = textarea('x x x');
    const t = find.textareaTarget(el);
    t.search('x', {});                  // 搜完停在第一条
    const r = t.replaceOne('yy');
    assert.strictEqual(r.replaced, 1, '单次替换应当只换一条');
    assert.strictEqual(el.value, 'yy x x', '单次替换结果不对：' + el.value);
  });

  test('正则单次替换：分组同样要展开（不止「全部替换」）', function () {
    const el = textarea('a1 b2');
    const t = find.textareaTarget(el);
    t.search('([a-z])([0-9])', { regex: true });
    t.replaceOne('$2$1');
    assert.strictEqual(el.value, '1a b2', '单次替换没展开分组：' + el.value);
  });

  test('替换后重新搜索：计数跟着文本走', function () {
    const el = textarea('aa aa');
    const t = find.textareaTarget(el);
    t.search('aa', {});
    t.replaceAll('bb');
    assert.strictEqual(t.search('aa', {}).count, 0, '替换后还能搜到旧词');
    assert.strictEqual(t.search('bb', {}).count, 2, '替换后的新词没被计入');
  });

  test('48,000 个结果全部可跳转且替换计数准确', () => {
    const core=w.SF.textQuery;
    const value='adc_data  '.repeat(48000);
    const found=core.execute(value,{source:'adc_data',flags:'gm'});
    assert.strictEqual(found.count,48000);
    for (const n of [0,2047,2048,4095,4096,47999])
      assert.deepStrictEqual(Array.from(core.range(found,n)),[n*10,n*10+8]);
    assert.strictEqual(core.range(found,48000),null);
    const el=textarea(value);
    const t=find.textareaTarget(el);
    assert.strictEqual(t.search('adc_data',{}).count,48000);
    assert.strictEqual(t.prev().index,47999);
    assert.strictEqual(el.selectionStart,value.lastIndexOf('adc_data'));
    assert.strictEqual(t.replaceAll('dac_out').replaced,48000);
    assert.strictEqual(el.value,'dac_out  '.repeat(48000));
  });

  test('单次替换保留前后文、捕获组和行首锚点', () => {
    const el=textarea('段一\nnet1 = clk;\nnet2 = clk;\n');
    const t=find.textareaTarget(el);
    assert.strictEqual(t.search('(?<=^net)(\\d)(?= = clk;)',{regex:true}).count,2);
    t.next();
    const r=t.replaceOne('A$1');
    assert.strictEqual(r.replaced,1);
    assert.strictEqual(el.value,'段一\nnet1 = clk;\nnetA2 = clk;\n');
    assert.strictEqual(r.count,1);
    assert.strictEqual(el.selectionStart,6);
  });

  test('替换包含原词时前进到下一处，不重复替换当前位置',()=>{
    const el=textarea('pin pin');
    const t=find.textareaTarget(el);
    t.search('pin',{});
    assert.strictEqual(t.replaceOne('pin1').index,1);
    assert.strictEqual(el.selectionStart,5);
    assert.strictEqual(t.replaceOne('pin2').index,0);
    assert.strictEqual(el.value,'pin1 pin2');
  });

  test('零宽匹配向前推进，Unicode 模式跳过完整码点',()=>{
    const core=w.SF.textQuery;
    const empty=core.execute('😀A',{source:'(?=.)',flags:'gu'});
    assert.strictEqual(empty.count,2);
    assert.deepStrictEqual(Array.from(core.range(empty,1)),[2,2]);
    assert.throws(()=>core.execute('x',{source:'x',flags:'i'}),/全局/);
  });

  test('旧查询、关闭后回包和编辑后替换都不会重写新文本',()=>{
    const original=w.Worker, workers=[];
    w.Worker=class {
      constructor(){workers.push(this);}
      postMessage({job,value}){this.job=job;if(value!==undefined)this.value=value;}
      terminate(){this.closed=true;}
      finish(){this.onmessage({data:w.SF.textQuery.execute(this.value,this.job)});}
    };
    const el=textarea('abc XYZ abc');
    const t=find.textareaTarget(el), results=[];
    t.onResults(r=>results.push(r));
    try {
      assert.strictEqual(t.search('XYZ',{regex:true}).pending,true);
      assert.strictEqual(t.search('abc',{regex:true}).pending,true);
      assert.ok(workers[0].closed);
      workers[0].finish();
      assert.strictEqual(results.length,0);
      t.prev();
      workers[1].finish();
      assert.strictEqual(results[0].index,1);
      assert.strictEqual(t.replaceAll('CLK').pending,true);
      el.value='abc NEW';
      workers[1].finish();
      assert.strictEqual(el.value,'abc NEW');
      assert.strictEqual(results.at(-1).pending,true);
      workers[1].finish();
      assert.strictEqual(results.at(-1).count,1);
      t.replaceAll('must not commit');
      t.clear();
      workers[1].finish();
      assert.strictEqual(el.value,'abc NEW');
      assert.ok(workers[1].closed);
    } finally {
      t.clear();el.remove();w.Worker=original;
    }
  });

  test('替换开始后目标失效时只取消本次写入',()=>{
    const original=w.Worker;
    let worker;
    w.Worker=class {
      constructor(){worker=this;}
      postMessage({job,value}){this.job=job;if(value!==undefined)this.value=value;}
      terminate(){this.closed=true;}
      finish(){this.onmessage({data:w.SF.textQuery.execute(this.value,this.job)});}
    };
    const el=textarea('adc_data');
    const t=find.textareaTarget(el);
    let last;
    t.onResults(r=>{last=r;});
    try {
      t.search('data',{regex:true});
      worker.finish();
      t.replaceOne('out');
      el.remove();
      worker.finish();
      assert.match(last.error,/切换/);
      assert.strictEqual(el.value,'adc_data');
    } finally {t.clear();w.Worker=original;}
  });

  /* ------------------------------ 渲染区 ------------------------------ */
  test('渲染区：块与块之间有换行，跨块不误命中', function () {
    const box = d.createElement('div');
    box.innerHTML = '<p>foo</p><p>bar</p>';
    d.body.appendChild(box);
    const t = find.domTarget(box);
    assert.strictEqual(t.search('foobar', {}).count, 0, '跨块拼接后误命中（缺换行）');
    assert.strictEqual(t.search('foo', {}).count, 1, '单词命中数不对');
    assert.strictEqual(t.search('bar', {}).count, 1, '第二块命中数不对');
  });

  test('渲染区：行内元素之间不加换行（同一块的文本要连起来）', function () {
    const box = d.createElement('div');
    box.innerHTML = '<p>he<b>ll</b>o</p>';
    d.body.appendChild(box);
    const t = find.domTarget(box);
    assert.strictEqual(t.search('hello', {}).count, 1, '行内切分导致搜不到');
  });

  test('渲染区：正则搜索也能跨行内标签命中整段', function () {
    const box = d.createElement('div');
    box.innerHTML = '<p>VDD = 1.8 V</p>';
    d.body.appendChild(box);
    const t = find.domTarget(box);
    assert.strictEqual(t.search('VDD\\s*=\\s*[0-9.]+', { regex: true }).count, 1, '正则没命中');
  });

  /* ------------------------------ 划词种子 ------------------------------ */
  test('划词：多行选区折成一行，超长截断', function () {
    /* jsdom 的 Selection.toString() 不插块间换行，这里直接喂带换行的选区文本，
       验的是我们自己那层归一化（真机 Chromium 跨 <p> 选区会带 \n） */
    const box = d.createElement('div');
    d.body.appendChild(box);
    const seed = find.selectionSeed({ el: box, selection: function () { return 'alpha\nbeta  '; } });
    assert.strictEqual(seed, 'alpha beta', '多行选区没折成一行：' + JSON.stringify(seed));

    const seed2 = find.selectionSeed({ el: box, selection: function () { return 'x'.repeat(300); } });
    assert.ok(seed2.length <= 200, '长选区没截断：' + seed2.length);
  });

  test('划词：目标自带 selection() 时优先用它（终端/PDF 走这条）', function () {
    const box = d.createElement('div');
    box.textContent = 'panel text';
    d.body.appendChild(box);
    const seed = find.selectionSeed({ el: box, selection: function () { return 'from-panel'; } });
    assert.strictEqual(seed, 'from-panel', '没优先用 target.selection()：' + JSON.stringify(seed));
  });

  test('非法正则：输入框标红并给出 title（而不是只报「无结果」）', function () {
    const el = textarea('abc');
    el.focus();
    find.open(find.textareaTarget(el), 'a');
    const input = d.querySelector('.find-widget .find-input');
    assert.ok(input, '面板没起来');
    /* 打开正则开关，再喂一个写错的正则 */
    const regBtn = d.querySelector('.find-widget [data-opt="regex"]') || d.querySelector('.find-widget .find-regex');
    if (regBtn) regBtn.click();
    input.value = '([a-z]';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.ok(input.classList.contains('invalid'), '非法正则没有标红');
    assert.ok(/正则|pattern|Unterminated|Invalid/i.test(input.getAttribute('title') || ''), '标红但没给原因：' + input.getAttribute('title'));
    find.close();
  });

  test('正则多行：^ 与 $ 按行匹配（不是整段文本的首尾）', function () {
    const el = textarea('module a;\nendmodule\nmodule b;');
    const t = find.textareaTarget(el);
    const r = t.search('^module', { regex: true });
    assert.strictEqual(r.count, 2, '按行匹配应当命中 2 处，实际 ' + r.count);
    assert.strictEqual(t.search('endmodule$', { regex: true }).count, 1, '$ 没按行匹配');
  });

  test('没有可查的面：Ctrl+F 给出提示，而不是静默什么都不做', function () {
    const seen = [];
    const orig = w.SF.toast;
    w.SF.toast = function (text) { seen.push(text); };
    /* 所有面都藏起来：源码框、渲染区、已注册的外部查看器 */
    ['source', 'code-source', 'doc', 'preview'].forEach(function (id) {
      const el = d.getElementById(id);
      if (el && el.style) el.style.display = 'none';
    });
    d.body.classList.remove('view-wysiwyg');
    d.body.classList.remove('dock-mode');
    const active = d.activeElement;
    if (active && active.blur) active.blur();
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    w.SF.toast = orig;
    assert.strictEqual(seen.length, 1, '没有给出提示：' + JSON.stringify(seen));
    assert.ok(/没有可查找/.test(seen[0]), '提示文案不对：' + seen[0]);
    ['source', 'code-source', 'doc', 'preview'].forEach(function (id) {
      const el = d.getElementById(id);
      if (el && el.style) el.style.display = '';
    });
  });

  /* 面板位置：固定贴视口右上。曾经贴在「被查区域右上角」，PDF 里正好压在白页边缘看不见 */
  test('面板定位：大目标下也固定在视口右上（不跟着目标跑）', function () {
    const big = d.createElement('div');
    big.textContent = 'PDF body';
    d.body.appendChild(big);
    big.getBoundingClientRect = function () {
      return { left: 0, top: 0, right: 1024, bottom: 768, width: 1024, height: 768 };
    };
    find.open(find.domTarget(big));
    const widget = d.querySelector('.find-widget');
    assert.ok(widget, '没有建出面板');
    assert.strictEqual(widget.style.top, '48px', '没有让开标题栏（应为 48px）：' + widget.style.top);
    /* 视口 1024 宽、面板按默认 320 估算 → 1024-320-24 */
    assert.strictEqual(widget.style.left, '680px', '没有贴视口右边：' + widget.style.left);
    find.close({ silent: true });
    big.remove();
  });

  test('面板定位：小目标同样固定在视口右上', function () {
    const small = d.createElement('div');
    small.textContent = 'short';
    d.body.appendChild(small);
    small.getBoundingClientRect = function () {
      return { left: 100, top: 400, right: 300, bottom: 500, width: 200, height: 100 };
    };
    find.open(find.domTarget(small));
    const widget = d.querySelector('.find-widget');
    assert.strictEqual(widget.style.top, '48px', '小目标下没有让开标题栏：' + widget.style.top);
    assert.strictEqual(widget.style.left, '680px', '小目标下左边漂了：' + widget.style.left);
    find.close({ silent: true });
    small.remove();
  });


  test('正则多行 + 分组：单次替换用行首锚点也能展开 $1', function () {
    const el = textarea('width: 8\nheight: 16');
    const t = find.textareaTarget(el);
    t.search('^(\\w+): (\\d+)$', { regex: true });
    t.replaceOne('$1 = $2');
    assert.strictEqual(el.value, 'width = 8\nheight: 16', '行首锚点下的分组没展开：' + JSON.stringify(el.value));
  });

  test('Ctrl+F 路由：终端内透传给 shell，编辑区照常开面板', function () {
    const host = d.createElement('div');
    host.className = 'terminal-instance';
    const helper = d.createElement('textarea');
    host.appendChild(helper);
    d.body.appendChild(host);
    helper.focus();
    const ev1 = new w.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true });
    helper.dispatchEvent(ev1);
    assert.strictEqual(ev1.defaultPrevented, false, '终端内 Ctrl+F 被 App 接管了');
    assert.strictEqual(find.isOpen(), false, '终端内 Ctrl+F 打开了查找面板');
    helper.blur();
    host.remove();

    let src = d.getElementById('source');
    if (!src) {
      src = textarea('alpha beta');
      src.id = 'source';
    }
    src.focus();
    const ev2 = new w.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true });
    src.dispatchEvent(ev2);
    assert.strictEqual(ev2.defaultPrevented, true, '编辑区 Ctrl+F 没被接管');
    assert.strictEqual(find.isOpen(), true, '编辑区 Ctrl+F 没打开查找面板');
    find.close({ silent: true });
  });

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})().catch(function (err) {
  console.error('崩溃：' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
