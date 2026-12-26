/* 图谱配色回归：8 套方案的结构、色相丰富度与浅底可读性（对比度 ≥ 4.5）。 */
const fs = require('fs');
const assert = require('assert');

const src = fs.readFileSync('ui/js/nodegraph.js', 'utf8');
const m = src.match(/var GRAPH_PALETTES = (\{[\s\S]*?\n  \});/);
assert.ok(m, '应能定位 GRAPH_PALETTES');

const palettes = eval('(' + m[1] + ')');
const TYPES = ['doc', 'heading', 'anchor', 'note', 'cite', 'file', 'url', 'list', 'misc'];

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
const contrast = (hex) => 1.05 / (lum(hex) + 0.05);

let n = 0;
function check(name, fn) { fn(); n += 1; console.log('ok', name); }

const keys = Object.keys(palettes);

check('方案数量与命名（6 套基础 + 多彩/极光）', () => {
  assert.ok(keys.length >= 8, `应有至少 8 套，实际 ${keys.length}`);
  for (const k of ['paper', 'ocean', 'neon', 'forest', 'ember', 'graphite', 'candy', 'aurora']) {
    assert.ok(keys.includes(k), `缺少方案 ${k}`);
  }
});

check('每套 9 类语义色齐全且为合法 hex', () => {
  for (const k of keys) {
    for (const t of TYPES) {
      const c = palettes[k].types[t];
      assert.ok(/^#[0-9a-f]{6}$/i.test(c), `${k}.${t} 非法颜色 ${c}`);
    }
  }
});

check('所有语义色/分支色在浅底上对比度 ≥ 4.5', () => {
  const bad = [];
  for (const k of keys) {
    for (const t of TYPES) if (contrast(palettes[k].types[t]) < 4.5) bad.push(`${k}.${t} ${palettes[k].types[t]}`);
    palettes[k].branch.forEach((c, i) => { if (contrast(c) < 4.5) bad.push(`${k}.branch[${i}] ${c}`); });
  }
  assert.deepStrictEqual(bad, [], '对比度不足:\n' + bad.join('\n'));
});

check('每套分支色 ≥ 12 且互不相同（配色更丰富）', () => {
  for (const k of keys) {
    const b = palettes[k].branch;
    assert.ok(b.length >= 12, `${k}.branch 仅 ${b.length} 色`);
    assert.strictEqual(new Set(b).size, b.length, `${k}.branch 有重复色`);
  }
});

check('同类语义色在各方案里不是同一个颜色（换方案有明显变化）', () => {
  for (const t of TYPES) {
    const set = new Set(keys.map((k) => palettes[k].types[t]));
    assert.ok(set.size >= Math.min(6, keys.length), `${t} 只有 ${set.size} 种颜色`);
  }
});

check('实际节点填色与文字对比度，包括跨文档、八套主题和自选标题色', () => {
  const context={window:{}};
  // Export the private functions only in this VM, without creating a WebView.
  require('node:vm').runInNewContext(src.replace('return { init: init };',
    'return {nodeInk,nodeFillColor,nodeColor,palette(value){graphPalette=value},heading(value){headingLevelColors[1]=value}};'),context);
  const graph=context.window.SF.nodegraph;
  let count=0,min=Infinity;
  function verify(fill,preferred) {
    const ink=graph.nodeInk(fill,preferred),a=lum(fill)+.05,b=lum(ink)+.05;
    const ratio=Math.max(a,b)/Math.min(a,b);
    assert.ok(ratio>=4.5,'low contrast '+JSON.stringify({fill,preferred,ink,ratio}));
    min=Math.min(min,ratio);count++;
  }
  for(const name of keys) {
    graph.palette(name);
    for (const type of TYPES) {
      const node={type};
      verify(graph.nodeFillColor(node,type==='doc',false),graph.nodeColor(node));
      if(type==='doc') verify(graph.nodeFillColor(node,true,true),'#fffaf0');
    }
    for(const branchColor of palettes[name].branch) {
      const node={type:'heading',branchColor,headingLevel:1};
      verify(graph.nodeFillColor(node,false,false),graph.nodeColor(node));
    }
  }
  for(const color of ['#ffffff','#000000','#777777','#ffee00','#06e4cd','#123a45','#f70000']) {
    graph.heading(color);
    verify(graph.nodeFillColor({type:'heading',headingLevel:1},false,false),color);
    verify(color,'#ffffff');
  }
  console.log(count+' node colours, minimum '+min.toFixed(3));
});

console.log(`全部 ${n} 项检查通过`);
