#!/usr/bin/env node
/* Markdown 渲染扩展回归测试（脚注 / 提示块 / 高亮 / 任务列表 / DOM→Markdown 往返）。
   用法：
     npm install --no-save jsdom
     node tools/test-markdown-ext.js
   jsdom 仅测试使用，不随应用发布。 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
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
load('ui/js/links.js');
load('ui/js/markdown.js');

const md = window.SF.markdown;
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

function renderDiv(src) {
  const div = document.createElement('div');
  div.innerHTML = md.render(src);
  return div;
}
function count(div, sel) { return div.querySelectorAll(sel).length; }

test('剧透：||文字|| 渲染为可揭示节点，代码内不处理', function () {
  const div = renderDiv('普通 ||秘密内容|| 与 `||代码||`。\n');
  const spoilers = div.querySelectorAll('.md-spoiler');
  assert.equal(spoilers.length, 1);
  assert.equal(spoilers[0].textContent, '秘密内容');
  assert.equal(spoilers[0].getAttribute('role'), 'button');
  assert.equal(spoilers[0].getAttribute('aria-expanded'), 'false');
  assert.ok(div.querySelector('code'));
  const back = md.toMarkdown(div.innerHTML);
  assert.ok(back.indexOf('||秘密内容||') >= 0, '剧透往返丢失：\n' + back);
  assert.ok(back.indexOf('`||代码||`') >= 0, '代码里的竖线被改坏：\n' + back);
});

test('脚注：定义写在哪里就在哪里显示', function () {
  const div = renderDiv('正文[^a] 与[^b]。\n\n[^a]: 第一条 **加粗**。\n[^b]: 第二条。\n');
  assert.equal(count(div, 'sup.md-fn-ref'), 2);
  assert.equal(count(div, 'section.md-footnotes'), 0, '不应生成文末脚注区');
  assert.equal(count(div, '.md-footnotes-local'), 0, '不应生成引用处卡片');
  const defs = div.querySelectorAll('.md-footnote-def');
  assert.equal(defs.length, 2);
  assert.equal(defs[0].id, 'fn-a');
  assert.equal(defs[0].querySelector('.md-fn-body').textContent.indexOf('加粗') >= 0, true);
  assert.equal(defs[0].getAttribute('contenteditable'), 'false');
  assert.equal(div.querySelector('sup.md-fn-ref a').getAttribute('href'), '#fn-a');
  assert.equal(defs[1].querySelector('.md-fn-back').getAttribute('href'), '#fnref-b');
  const back = md.toMarkdown(div.innerHTML);
  assert.ok(back.indexOf('[^a]: 第一条') >= 0, '定义位置回写丢失：\n' + back);
});

test('脚注：重复引用只显示一张定义卡片', function () {
  const div = renderDiv('第一次[^a]，第二次[^a]。\n\n[^a]: 只显示一次。\n');
  assert.equal(count(div, '.md-footnote-def'), 1);
  const refs = div.querySelectorAll('sup.md-fn-ref');
  assert.equal(refs.length, 2);
  assert.equal(refs[0].id, 'fnref-a');
  assert.equal(refs[1].id, '');
  const back = md.toMarkdown(div.innerHTML);
  assert.equal((back.match(/\[\^a\]/g) || []).length, 3, back);
  assert.equal((back.match(/\[\^a\]:/g) || []).length, 1, back);
});

test('脚注：定义在引用之前也能显示', function () {
  const div = renderDiv('[^a]: 定义在前。\n\n正文[^a]。\n');
  const item = div.querySelector('.md-footnote-def');
  assert.ok(item);
  assert.equal(item.querySelector('.md-fn-no').textContent, '1');
  assert.equal(div.querySelector('sup.md-fn-ref a').getAttribute('href'), '#fn-a');
});

test('脚注：往返保留定义所在位置', function () {
  const src = '第一段[^a]。\n\n[^a]: 中间定义。\n\n第二段。\n';
  const back = md.toMarkdown(md.render(src));
  const first = back.indexOf('第一段');
  const def = back.indexOf('[^a]: 中间定义');
  const second = back.indexOf('第二段');
  assert.ok(first >= 0 && def > first && second > def, '定义被搬到错误位置：\n' + back);
});

test('脚注：围栏代码里的定义与引用不处理', function () {
  const div = renderDiv('```\n[^x]: 代码里的定义\n[^x]\n```\n');
  assert.equal(count(div, 'sup.md-fn-ref'), 0);
  assert.equal(count(div, '.md-footnotes'), 0);
  assert.equal(div.querySelector('code').textContent.indexOf('[^x]: 代码里的定义') >= 0, true);
});

test('脚注：行内代码里的引用不识别，未引用定义也显示并往返保留', function () {
  const div = renderDiv('`[^k]` 文本\n\n[^k]: 定义 K\n');
  assert.equal(count(div, 'sup.md-fn-ref'), 0);
  assert.equal(count(div, 'section.md-footnotes'), 0);
  const def = div.querySelector('.md-footnote-def');
  assert.ok(def, '缺少定义处卡片');
  assert.equal(def.querySelector('.md-fn-no').textContent, '注');
  assert.equal(def.querySelector('.md-fn-back'), null);
  const back = md.toMarkdown(div.innerHTML);
  assert.ok(back.indexOf('[^k]: 定义 K') >= 0, '往返后定义丢失：\n' + back);
});

test('脚注：多行定义合并', function () {
  const div = renderDiv('正文[^m]。\n\n[^m]: 第一行\n  第二行\n');
  const item = div.querySelector('.md-footnote-def');
  assert.ok(item);
  assert.equal(item.querySelector('.md-fn-body').textContent.indexOf('第一行 第二行') >= 0, true);
});

test('提示块：五种类型', function () {
  ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'].forEach(function (type) {
    const div = renderDiv('> [!' + type + ']\n> 内容 ' + type + '\n');
    const quote = div.querySelector('blockquote.md-alert');
    assert.ok(quote, type + ' 未生成 md-alert');
    assert.equal(quote.getAttribute('data-alert'), type.toLowerCase());
    assert.ok(quote.querySelector('.md-alert-title').textContent.length > 0);
    assert.equal(quote.textContent.indexOf('[!' + type + ']'), -1, type + ' 标记未移除');
    assert.equal(quote.textContent.indexOf('内容 ' + type) >= 0, true);
  });
});

test('提示块：普通引用不受影响', function () {
  const div = renderDiv('> 普通引用\n');
  assert.equal(count(div, 'blockquote.md-alert'), 0);
  assert.equal(div.querySelector('blockquote').textContent.indexOf('普通引用') >= 0, true);
});

test('高亮：==x== 生效，代码与比较式不动', function () {
  const div = renderDiv('前 ==重点== 后，`==代码==`，a == b。\n');
  assert.equal(count(div, 'mark.md-hl'), 1);
  assert.equal(div.querySelector('mark.md-hl').textContent, '重点');
  assert.equal(div.querySelector('code').textContent, '==代码==');
  assert.equal(div.textContent.indexOf('a == b') >= 0, true);
});

test('任务列表：类名与勾选状态', function () {
  const div = renderDiv('- [ ] 未完成\n- [x] 已完成\n');
  assert.equal(count(div, 'li.task-list-item'), 2);
  assert.equal(count(div, 'ul.contains-task-list'), 1);
  const boxes = div.querySelectorAll('input[type="checkbox"]');
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].hasAttribute('checked'), false);
  assert.equal(boxes[1].hasAttribute('checked'), true);
});

test('任务列表：有序列表同样补类名', function () {
  const div = renderDiv('1. [ ] 一\n2. [x] 二\n');
  assert.equal(count(div, 'li.task-list-item'), 2);
  assert.equal(count(div, 'ol.contains-task-list'), 1);
});

test('定义列表：术语与多条定义', function () {
  const div = renderDiv('寄存器\n: 保存当前状态的存储单元\n: 复位后清零\n');
  const dl = div.querySelector('dl.sf-dl');
  assert.ok(dl, '未生成 dl');
  assert.equal(dl.querySelectorAll('dt').length, 1);
  assert.equal(dl.querySelectorAll('dd').length, 2);
  assert.equal(dl.querySelector('dt').textContent, '寄存器');
  assert.equal(dl.querySelectorAll('dd')[1].textContent, '复位后清零');
});

test('定义列表：普通段落与冒号句不误伤', function () {
  const div = renderDiv('第一行\n第二行\n\n说明: 这里不是定义列表\n');
  assert.equal(count(div, 'dl.sf-dl'), 0);
  assert.ok(div.textContent.indexOf('第一行') >= 0);
});

test('往返：定义列表', function () {
  const div = renderDiv('术语甲\n: 解释一\n: 解释二\n');
  const back = md.toMarkdown(div.innerHTML);
  assert.ok(back.indexOf('术语甲') >= 0, '术语丢失：' + back);
  assert.ok(/^: 解释一$/m.test(back), '定义一未还原：\n' + back);
  assert.ok(/^: 解释二$/m.test(back), '定义二未还原：\n' + back);
});
test('往返：脚注 / 提示块 / 高亮 / 任务列表', function () {
  const src = '正文[^a]。\n\n> [!TIP]\n> 提示 ==高亮==\n\n- [x] 完成\n\n[^a]: 脚注 **重点**。\n';
  const back = md.toMarkdown(md.render(src));
  assert.ok(back.indexOf('[^a]: 脚注') >= 0, '脚注定义丢失：\n' + back);
  assert.ok(back.indexOf('==高亮==') >= 0, '高亮丢失：\n' + back);
  assert.ok(/\[!TIP\]/.test(back), '提示块标记丢失：\n' + back);
  assert.ok(/- \[x\] 完成/.test(back), '任务列表丢失：\n' + back);
  const again = renderDiv(back);
  assert.equal(count(again, 'sup.md-fn-ref'), 1);
  assert.equal(count(again, 'blockquote.md-alert-tip'), 1);
  assert.equal(count(again, 'mark.md-hl'), 1);
  assert.equal(count(again, 'li.task-list-item'), 1);
});

test('往返：再次序列化不重复脚注定义', function () {
  const src = '正文[^a]。\n\n[^a]: 脚注。\n';
  const once = md.toMarkdown(md.render(src));
  const twice = md.toMarkdown(md.render(once));
  assert.equal((twice.match(/\[\^a\]:/g) || []).length, 1, twice);
  assert.equal(twice.indexOf('正文'), 0, twice);
});

test('基线：标题 slug 仍生效', function () {
  const div = renderDiv('# 标题一\n\n## 标题一\n');
  assert.equal(div.querySelector('h1').id, '标题一');
  assert.equal(div.querySelectorAll('h2')[0].id, '标题一-2');
});

test('高亮：无效对不吞掉后面的有效对', function () {
  const div = renderDiv('公式 $a == b$ 与 ==ok== 。\n');
  assert.equal(count(div, 'mark.md-hl'), 1);
  assert.equal(div.querySelector('mark.md-hl').textContent, 'ok');
});
test('上下标：~sub~ 与 ^sup^ 生效，代码内不动', function () {
  const div = renderDiv('水 H~2~O，能量 E=mc^2^，代码 `a~b~c` 保持原样。\n');
  assert.equal(count(div, 'sub'), 1);
  assert.equal(div.querySelector('sub').textContent, '2');
  assert.equal(count(div, 'sup'), 1);
  assert.equal(div.querySelector('sup').textContent, '2');
  assert.equal(div.querySelector('code').textContent.indexOf('a~b~c') >= 0, true);
  assert.equal(count(div, 'del'), 0);
  assert.equal(count(renderDiv('a ~~删除~~ b\n'), 'del'), 1);
});

test('往返：上下标序列化不丢', function () {
  const src = '水 H~2~O 与 E=mc^2^。\n';
  const back = md.toMarkdown(md.render(src));
  assert.ok(back.indexOf('H~2~O') >= 0, '下标丢失：\n' + back);
  assert.ok(back.indexOf('mc^2^') >= 0, '上标丢失：\n' + back);
  const again = renderDiv(back);
  assert.equal(count(again, 'sub'), 1);
  assert.equal(count(again, 'sup'), 1);
});
test('图表：图片/时序图有稳定锚点，题注可解析', function () {
  const src = '![框图](assets/a.png)\n\n^ 图 1 总体结构\n\n~~~wavedrom\n{"signal":[{"name":"clk","wave":"p..."}]}\n~~~\n\n^ 图 2 握手时序\n';
  const figs = md.parseFigures(src);
  assert.equal(figs.length, 2);
  assert.equal(figs[0].kind, 'image');
  assert.equal(figs[0].id, 'fig-image-1');
  assert.equal(figs[0].caption, '图 1 总体结构');
  assert.equal(figs[1].kind, 'timing');
  assert.equal(figs[1].id, 'fig-timing-1');
  assert.equal(figs[1].caption, '图 2 握手时序');
});

test('图表：时序图围栏里的内容不当作其他围栏吞掉', function () {
  const figs = md.parseFigures('~~~wavedrom\n{"signal":[]}\n~~~\n\n```js\nconst x = 1;\n```\n\n![图](b.png)\n');
  assert.equal(figs.length, 2);
  assert.equal(figs[0].kind, 'timing');
  assert.equal(figs[1].kind, 'image');
});

test('图表索引忽略整段代码示例，兼容 CRLF、可选外边线和转义管道', function () {
  const src=['~~~~markdown','~~~mermaid','A --> B','~~~','![图](skip.png)','~~~~','',
    'Pin \\| Interface | Value',':---|---:','BUS_A | 12','','^ 表 {#tab:bus} IO','','~~~wavejson',
    '{"signal":[]}','~~~','','^ 图 时序','','~~~mermaid','graph LR','~~~',''].join('\r\n');
  const items=md.parseFigures(src);
  assert.deepStrictEqual(Array.from(items,f=>[f.kind,f.line,f.endLine,f.captionLine]),[
    ['table',7,9,11],['timing',13,15,17],['mermaid',19,21,-1]]);
  assert.equal(items[0].caption,'表 {#tab:bus} IO');
  assert.equal(md.parseFigures('a | b\n-- | --- | ---\n1 | 2').length,0);
  assert.equal(md.parseFigures('~~~~log\n~~~~??\n![sample](none.png)\n').length,0);
  assert.equal(md.parseFigures(Array(4000).fill('| CLK | net').join('\n')).length,0);
});

test('图表：带题注的时序图回写围栏和题注', function () {
  const html = '<figure class="sf-wavedrom" data-sf-wave-src="{&quot;signal&quot;:[]}">' +
    '<div class="sf-wavedrom-canvas"></div><figcaption>图 1 握手时序</figcaption></figure>';
  const back = md.toMarkdown(html);
  assert.ok(back.indexOf('~~~wavedrom') >= 0, '缺少 wavedrom 围栏：\n' + back);
  assert.ok(back.indexOf('^ 图 1 握手时序') >= 0, '缺少题注：\n' + back);
});
test('图表：按 H2 章分开编号，图/表分别计数', function () {
  const src = '![A](a.png)\n\n^ 图 章前\n\n## 第一章\n\n![B](b.png)\n\n^ 图 总览\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n^ 表 默认值\n\n## 第二章\n\n![C](c.png)\n\n^ 图 数据流\n\n见 /ref{fig-image-1}、/ref{fig-image-2}、/ref{fig-table-1}。\n';
  const div = renderDiv(src);
  const caps = div.querySelectorAll('figure.sf-fig figcaption');
  assert.equal(caps.length, 4);
  assert.equal(caps[0].textContent.trim(), '图 0-1 章前');
  assert.equal(caps[1].textContent.trim(), '图 1-1 总览');
  assert.equal(caps[2].textContent.trim(), '表 1-1 默认值');
  assert.equal(caps[3].textContent.trim(), '图 2-1 数据流');
  const refs = div.querySelectorAll('a.sf-ref');
  assert.equal(refs[0].textContent, '图 0-1');
  assert.equal(refs[1].textContent, '图 1-1');
  assert.equal(refs[2].textContent, '表 1-1');
});

test('图表：附录按字母编号', function () {
  const src = '# 文档\n\n## 附录 A\n\n![A](a.png)\n\n^ 图 测试拓扑\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n^ 表 测试数据\n';
  const div = renderDiv(src);
  const caps = div.querySelectorAll('figure.sf-fig figcaption');
  assert.equal(caps[0].textContent.trim(), '图 A-1 测试拓扑');
  assert.equal(caps[1].textContent.trim(), '表 A-1 测试数据');
  md.figureRefMap(div);
  md.figureRefMap(div);
  assert.equal(caps[0].textContent.trim(), '图 A-1 测试拓扑');
  assert.equal(caps[1].textContent.trim(), '表 A-1 测试数据');
});

test('图表：Mermaid 围栏可被解析为图', function () {
  const figs = md.parseFigures('```mermaid\ngraph TD\n  A-->B\n```\n\n^ 图 流程\n');
  assert.equal(figs.length, 1);
  assert.equal(figs[0].kind, 'mermaid');
  assert.equal(figs[0].id, 'fig-mermaid-1');
  assert.ok(figs[0].source.indexOf('graph TD') >= 0);
  assert.equal(figs[0].caption, '图 流程');
});

test('图表：Mermaid 回写围栏和题注', function () {
  const html = '<figure class="sf-mermaid sf-fig" data-fig-kind="mermaid" data-sf-mermaid-src="graph TD; A--&gt;B">' +
    '<div class="sf-mermaid-canvas"></div><figcaption>图 1-1 流程</figcaption></figure>';
  const back = md.toMarkdown(html);
  assert.ok(back.indexOf('```mermaid') >= 0, '缺少 mermaid 围栏：\n' + back);
  assert.ok(back.indexOf('graph TD; A-->B') >= 0, '源码被改坏：\n' + back);
  assert.ok(back.indexOf('^ 图 1-1 流程') >= 0, '缺少题注：\n' + back);
});

test('图表：全局自动编号与 /ref 引用', function () {
  const src = '![A](a.png)\n\n^ 图 3-1 总体\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n^ 表 2 数据\n\n见 /ref{fig-image-1} 与 /ref{fig-table-1}。\n';
  const div = renderDiv(src);
  const caps = div.querySelectorAll('figure.sf-fig figcaption');
  assert.equal(caps.length, 2);
  assert.equal(caps[0].textContent.trim(), '图 0-1 总体');
  assert.equal(caps[1].textContent.trim(), '表 0-1 数据');
  const refs = div.querySelectorAll('a.sf-ref');
  assert.equal(refs.length, 2);
  assert.equal(refs[0].textContent, '图 0-1');
  assert.equal(refs[0].getAttribute('href'), '#fig-image-1');
  assert.equal(refs[1].textContent, '表 0-1');
  assert.equal(refs[1].getAttribute('href'), '#fig-table-1');
});

test('图表：标签可被 /ref 使用，往返保留标签', function () {
  const src = '![A](a.png)\n\n^ 图 {#fig:arch} 总体\n\n见 /ref{fig:arch}。\n';
  const div = renderDiv(src);
  assert.equal(div.querySelector('figure.sf-fig figcaption').textContent.trim(), '图 0-1 总体');
  const a = div.querySelector('a.sf-ref');
  assert.ok(a);
  assert.equal(a.textContent, '图 0-1');
  const back = md.toMarkdown(div.innerHTML);
  assert.ok(back.indexOf('{#fig:arch} 总体') >= 0, '标签丢失：\n' + back);
  assert.ok(back.indexOf('/ref{fig:arch}') >= 0, '引用丢失：\n' + back);
});

test('表格键与同名图片共存，显式引用、短名、行内示例和往返不串键', function () {
  const grid = '| A | B |\n| --- | --- |\n| 1 | 2 |\n\n^ 表 {#tab:x} Address\n\n';
  const image = '![Clock](clk.png)\n\n^ 图 {#fig:x} Timing\n\n';
  const refs = '/ref{tab:x} /ref{#tab:x} /ref{fig:x} /ref{x} ' + String.fromCharCode(96) + '/ref{tab:sample}' + String.fromCharCode(96);
  for (const body of [grid + image, image + grid]) {
    const src = body + refs;
    const div = renderDiv(src);
    const ids = Array.from(div.querySelectorAll('a.sf-ref'), el=>el.getAttribute('href'));
    assert.deepStrictEqual(ids, ['#fig-table-1','#fig-table-1','#fig-image-1','#fig-image-1']);
    const table = div.querySelector('#fig-table-1');
    assert.equal(table.dataset.sfFigLabel, 'tab:x');
    assert.equal(table.querySelector('figcaption').textContent, '表 0-1 Address');
    const back = md.toMarkdown(div.innerHTML);
    assert.ok(back.includes('{#tab:x} Address') && back.includes('/ref{#tab:x}'), back);
    assert.equal(renderDiv(back).querySelectorAll('a.sf-ref').length, 4);
    const report = md.healthReportGroups({source:src});
    assert.equal(report.groups.find(g=>g.key==='refs').items.length, 0);
    assert.equal(report.groups.find(g=>g.key==='unused').items.length, 0);
    const unused = md.healthReportGroups({source:body+'/ref{fig:x}'})
      .groups.find(g=>g.key==='unused').items;
    assert.equal(unused.length, 1);
    assert.ok(unused[0].text.includes('tab:x'));
  }
  const div = renderDiv(grid + '/ref{fig:x} /ref{tab:y} /ref{x}');
  assert.equal(div.querySelectorAll('.sf-ref-broken').length, 2);
  const map = md.figureRefMap(div);
  const missing = div.querySelector('[data-ref-key="tab:y"]');
  assert.equal(missing.textContent, '表 ?');
  const fixed = md.referenceAtom('tab:x', map, missing);
  assert.equal(fixed.nodeName, 'A');
  assert.equal(fixed.getAttribute('href'), '#fig-table-1');
  assert.equal(fixed.parentNode.tagName, 'P');
  assert.ok(md.toMarkdown(div.innerHTML).includes('/ref{tab:x}'));
  assert.equal(md.referenceAtom('tab:unknown', map, fixed).nodeName,'SPAN');
});

test('图表：寄存器引用显示寄存器名而不是图号', function () {
  const div = document.createElement('div');
  const reg = document.createElement('div');
  reg.id = 'regmap-reg-rg1-rt1-1';
  reg.className = 'regmap-register';
  reg.setAttribute('data-regmap-register-key', 'reg:CTRL');
  reg.setAttribute('data-regmap-register-name', 'CTRL');
  reg.textContent = 'CTRL';
  div.appendChild(reg);
  div.appendChild(document.createTextNode('见 /ref{reg:CTRL}。'));
  md.numberFigures(div);
  const a = div.querySelector('a.sf-ref');
  assert.ok(a);
  assert.equal(a.textContent, '寄存器 CTRL');
  assert.equal(a.getAttribute('href'), '#regmap-reg-rg1-rt1-1');
});

test('锚点：渲染为零宽节点，保存时还原为 [[anchor:…]] 而不是静态节点', function () {
  const div = renderDiv('前文 [[anchor:sf-a-test|测试锚点]]文字\n');
  const span = div.querySelector('a.sf-anchor');
  assert.ok(span, '锚点未渲染');
  assert.equal(span.classList.contains('sf-static'), false);
  assert.equal(span.textContent, '');
  const back = md.toMarkdown(div.innerHTML);
  assert.ok(back.indexOf('[[anchor:sf-a-test|测试锚点]]文字') >= 0, '锚点往返错误：\n' + back);
  assert.ok(back.indexOf('[[n:sf-a-test') < 0, '锚点被写成静态节点：\n' + back);
});

test('锚点：与后文之间的空格在保存后保留', function () {
  const div = renderDiv('[[anchor:sf-a-test|测试锚点]] 这里是锚点\n');
  const back = md.toMarkdown(div.innerHTML);
  assert.ok(back.indexOf('[[anchor:sf-a-test|测试锚点]] 这里是锚点') >= 0, '空格丢失：\n' + back);
});

test('静态节点：仍写回 [[n:…]] 且保留可见文字', function () {
  const div = renderDiv('[[n:note-1|笔记标题]] 正文\n');
  const span = div.querySelector('a.sf-anchor');
  assert.ok(span && span.classList.contains('sf-static'), '静态节点未渲染');
  assert.equal(span.textContent, '笔记标题');
  const back = md.toMarkdown(div.innerHTML);
  assert.ok(back.indexOf('[[n:note-1|笔记标题]] 正文') >= 0, '静态节点往返错误：\n' + back);
});
test('标题：编号属性不写进正文，占位 <br> 不产生硬换行', function () {
  const back = md.toMarkdown('<h2 data-sf-heading-no="1.2 ">标题乙<br></h2>');
  assert.equal(back.trim(), '## 标题乙');
});

test('标题：历史编号 span 不写进正文', function () {
  const back = md.toMarkdown(
    '<h2><span class="sf-heading-no" contenteditable="false" aria-hidden="true">1 </span>标题乙<br></h2>'
  );
  assert.equal(back.trim(), '## 标题乙');
});

test('层级折叠：section/body 包裹与切换按钮不写回 Markdown', function () {
  const html =
    '<section class="sf-collapse" data-level="1" data-sf-collapse-key="doc::a">' +
      '<h1 id="a"><button type="button" class="sf-collapse-toggle" contenteditable="false">▾</button>甲</h1>' +
      '<div class="sf-collapse-body"><p>正文甲</p>' +
        '<section class="sf-collapse" data-level="2" data-sf-collapse-key="doc::b">' +
          '<h2 id="b"><button type="button" class="sf-collapse-toggle" contenteditable="false">▾</button>乙</h2>' +
          '<div class="sf-collapse-body"><p>正文乙</p></div>' +
        '</section>' +
      '</div>' +
    '</section>';
  const back = md.toMarkdown(html);
  assert.ok(back.indexOf('# 甲') >= 0, '一级标题丢失：\n' + back);
  assert.ok(back.indexOf('## 乙') >= 0, '二级标题丢失：\n' + back);
  assert.ok(back.indexOf('正文甲') >= 0 && back.indexOf('正文乙') >= 0, '正文丢失：\n' + back);
  assert.ok(back.indexOf('sf-collapse') < 0, '折叠包裹写回了 Markdown：\n' + back);
  assert.ok(back.indexOf('▾') < 0, '切换按钮写回了 Markdown：\n' + back);
});
console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
