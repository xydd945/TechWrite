/* 列宽拖拽回归：手柄生成、拖拽改变列宽、表头边缘兜底入口。 */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const assert = require('assert');

const dom = new JSDOM(
  '<!doctype html><html><body><div id="doc"><table><thead><tr><th>A</th><th>B</th><th>C</th></tr></thead><tbody><tr><td>1</td><td>2</td><td>3</td></tr></tbody></table></div></body></html>',
  { pretendToBeVisual: true }
);
const { window } = dom;
global.window = window;
global.document = window.document;
window.SF = global.SF = {};
eval(fs.readFileSync('ui/js/table-resize.js', 'utf8'));

const doc = window.document.getElementById('doc');
const table = doc.querySelector('table');
const ths = Array.from(table.querySelectorAll('th'));

function stubRects() {
  ths.forEach((th, i) => {
    th.getBoundingClientRect = () => ({ left: i * 100, right: (i + 1) * 100, top: 0, bottom: 30, width: 100, height: 30 });
  });
}

let n = 0;
function check(name, fn) {
  fn();
  n += 1;
  console.log('ok', name);
}

SF.tableResize.enhance(doc);
stubRects();

check('每列生成手柄（末列除外）', () => {
  assert.strictEqual(doc.querySelectorAll('.sf-col-resize').length, 2);
  assert.ok(table.classList.contains('sf-resizable'));
});

check('手柄拖拽改变列宽并写入 colgroup', () => {
  const handle = ths[0].querySelector('.sf-col-resize');
  handle.setPointerCapture = () => {};
  handle.releasePointerCapture = () => {};
  handle.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 100, button: 0 }));
  handle.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, clientX: 140, button: 0 }));
  handle.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, clientX: 140, button: 0 }));
  const cols = table.querySelectorAll('colgroup col');
  assert.strictEqual(cols.length, 3);
  assert.ok(table.classList.contains('sf-colwidths'), '应切到固定布局');
  assert.notStrictEqual(cols[0].style.width, '', '首列应有宽度');
});

check('表头右边界 6px 内按下可进入拖拽（手柄被遮挡时的兜底）', () => {
  const table2 = table.cloneNode(true);
  doc.appendChild(table2);
  SF.tableResize.enhance(doc);
  const th2 = table2.querySelector('th');
  th2.getBoundingClientRect = () => ({ left: 0, right: 100, top: 0, bottom: 30, width: 100, height: 30 });
  table2.querySelectorAll('th').forEach((th, i) => {
    th.getBoundingClientRect = () => ({ left: i * 100, right: (i + 1) * 100, top: 0, bottom: 30, width: 100, height: 30 });
  });
  const body = window.document.body;
  th2.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 99, button: 0 }));
  assert.ok(body.classList.contains('sf-col-resizing'), '应进入拖拽态');
  th2.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, clientX: 99, button: 0 }));
  assert.ok(!body.classList.contains('sf-col-resizing'), '应退出拖拽态');
});

check('多表只遍历一次，局部预览仍使用原表序号', () => {
  const host = document.createElement('article');
  host.id = 'preview';
  host.innerHTML = '<section><table><tr><th>A</th><th>B</th></tr></table></section>'.repeat(70);
  document.body.appendChild(host);
  let scans = 0;
  const query = host.querySelectorAll.bind(host);
  host.querySelectorAll = sel => { if (sel === 'table') scans++; return query(sel); };
  global.localStorage = {getItem:key=>key === 'digwriter.table-widths:untitled#37#A|B' ? '[33,67]' : null};
  SF.tableResize.enhance(host);
  assert.strictEqual(scans,1);
  assert.strictEqual(host.querySelectorAll('colgroup').length,1);
  const old=host.children[37], fresh=host.children[1].cloneNode(true);
  SF.tableResize.enhance(fresh,old);
  assert.strictEqual(fresh.querySelector('col').style.width, '33%');
  assert.strictEqual(scans,2);
  delete global.localStorage;
});

console.log(`全部 ${n} 项检查通过`);
