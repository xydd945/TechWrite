#!/usr/bin/env node
/* 大文档渲染层性能回归（SpaceFibre 337KB / 3009 行 / 99 图 / 141 表 / 8 公式块场景）。
 *
 * 覆盖两层：
 *   A. 静态：doc-theme.css 的「离屏不参与 layout/paint」规则与打印回退、
 *      body.sash-dragging 拖动降载规则、markdown.js 图片后处理（marked + Rust 两条路径共用）。
 *   B. jsdom：真实走 SF.markdown.render / renderAsync，断言 <img> 的
 *      decoding=async / loading=lazy / draggable=false；120 图合成用例 + 真实文档 smoke，
 *      耗时只记录不设阈值（CI 机器抖动，且 jsdom 不代表真机帧率）。
 *
 * 用法（仓库根目录）：
 *   NODE_PATH=C:\Users\wymve\Desktop\tech-writer\.tools\node_modules node tools/test-render-perf.js
 * jsdom 仅测试使用，不随应用发布。
 * 重要：本测试只证明「属性与样式规则在位」，不能证明真机 60fps；content-visibility 的实际
 * 跳过效果、滚动条跳动、打印分页、图号跳转必须在 WebView2 真机复验。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const THEME_PATH = path.join(ROOT, 'ui', 'css', 'doc-theme.css');
const MD_PATH = path.join(ROOT, 'ui', 'js', 'markdown.js');
const EXAMPLE_DOC = path.join(ROOT, 'docs', 'example', 'SpaceFibre-ECSS-E-ST-50-11C-中文版.md');

const theCSS = fs.readFileSync(THEME_PATH, 'utf8');
const mdSource = fs.readFileSync(MD_PATH, 'utf8');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
  pending.push({ name, fn });
}

function ck(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log('  ok   ' + name);
  } else {
    failed += 1;
    console.error('  FAIL ' + name);
    if (detail) console.error('       ' + detail);
  }
}

/* ---------- 极简 CSS 解析（注释 + @media 块 + 普通规则） ---------- */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}
function extractAtBlocks(css, atPattern) {
  const re = new RegExp('@' + atPattern + '\\s*([^{]*)\\{', 'g');
  const blocks = [];
  let m;
  while ((m = re.exec(css))) {
    const bodyStart = re.lastIndex;
    let depth = 1;
    let j = bodyStart;
    while (j < css.length && depth > 0) {
      const ch = css.charAt(j);
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      j += 1;
    }
    blocks.push({ prelude: m[1].trim(), body: css.slice(bodyStart, j - 1) });
    re.lastIndex = j;
  }
  return blocks;
}
function plainRules(text) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    const selector = m[1].replace(/\s+/g, ' ').trim();
    if (!selector) continue;
    out.push({ selector, body: m[2] });
  }
  return out;
}
function selectorsOf(rules) {
  const out = [];
  rules.forEach(function (rule) {
    rule.selector.split(',').forEach(function (sel) {
      sel = sel.replace(/\s+/g, ' ').trim();
      if (sel) out.push(sel);
    });
  });
  return out;
}
function mentions(selector, token) {
  return new RegExp('(^|[\\s>+~,.#]|#)' + token + '\\b').test(selector);
}

const cleanCSS = stripComments(theCSS);
const printBlocks = extractAtBlocks(cleanCSS, 'media\\s+print');
/* 去掉所有 @media 块后剩下的顶层规则（.sash-dragging / content-visibility 都在顶层）。 */
function dropAtBlocks(css, atPattern) {
  let out = css;
  let guard = 0;
  while (guard++ < 500) {
    const re = new RegExp('@' + atPattern + '\\s*[^{]*\\{', 'g');
    const m = re.exec(out);
    if (!m) break;
    const start = m.index;
    let depth = 1;
    let j = re.lastIndex;
    while (j < out.length && depth > 0) {
      const ch = out.charAt(j);
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      j += 1;
    }
    out = out.slice(0, start) + out.slice(j);
  }
  return out;
}
const screenCSS = dropAtBlocks(cleanCSS, 'media');
const screenRules = plainRules(screenCSS);

/* ============================ A. 样式层（静态） ============================ */
console.log('\n[样式层] doc-theme.css 离屏渲染 / 打印回退 / 拖动降载');

const cvRules = screenRules.filter(function (rule) {
  return /content-visibility\s*:\s*auto\b/.test(rule.body);
});
const cvSelectors = selectorsOf(cvRules);
ck('存在 content-visibility:auto 规则', cvRules.length > 0, '未找到 content-visibility:auto');

['figure', 'table', 'pre'].forEach(function (token) {
  const docHit = cvSelectors.filter(function (sel) {
    return mentions(sel, token) && sel.indexOf('article#doc') >= 0;
  });
  const previewHit = cvSelectors.filter(function (sel) {
    return mentions(sel, token) && sel.indexOf('article#preview') >= 0;
  });
  ck('content-visibility:auto 覆盖正文 ' + token + '（#doc 与 #preview）',
    docHit.length > 0 && previewHit.length > 0, '已有选择器：' + cvSelectors.join(' | '));
});

const mathCv = cvSelectors.some(function (sel) {
  return sel.indexOf('.sf-math') >= 0 && sel.indexOf('article#doc') >= 0;
});
const regmapCv = cvSelectors.some(function (sel) {
  return sel.indexOf('.regmap') >= 0 && sel.indexOf('article#doc') >= 0;
});
ck('离屏跳过覆盖公式块（.sf-math 显示态）', mathCv, cvSelectors.join(' | '));
ck('离屏跳过覆盖寄存器位域块（.regmap）', regmapCv, cvSelectors.join(' | '));

const scopedOnly = cvSelectors.every(function (sel) {
  return /^article#(doc|preview)\b/.test(sel);
});
ck('离屏规则全部限定在 article#doc / article#preview（导出件是裸 <article>，不受影响）',
  scopedOnly, cvSelectors.join(' | '));

const cisRules = screenRules.filter(function (rule) {
  return /contain-intrinsic-size\s*:/.test(rule.body);
});
const cisSelectors = selectorsOf(cisRules);
['figure', 'table', 'pre'].forEach(function (token) {
  ck('contain-intrinsic-size 覆盖 ' + token,
    cisSelectors.some(function (sel) { return mentions(sel, token) && sel.indexOf('article#doc') >= 0; }),
    '已有选择器：' + cisSelectors.join(' | '));
});
ck('占位尺寸使用 auto（首次按平均高度、之后记住真实尺寸）',
  cisRules.some(function (rule) { return /contain-intrinsic-size\s*:\s*auto\b/.test(rule.body); }),
  cisRules.map(function (r) { return r.body.trim(); }).join(' | '));

const printRules = [];
printBlocks.forEach(function (block) {
  plainRules(block.body).forEach(function (rule) { printRules.push(rule); });
});
const printVisible = printRules.filter(function (rule) {
  return /content-visibility\s*:\s*visible/.test(rule.body);
});
ck('@media print 存在 content-visibility:visible 回退', printVisible.length > 0,
  'print 规则数=' + printRules.length);
const printSel = selectorsOf(printVisible);
['figure', 'table', 'pre'].forEach(function (token) {
  ck('打印回退覆盖 ' + token,
    printSel.some(function (sel) { return mentions(sel, token) && sel.indexOf('article#doc') >= 0; }),
    printSel.join(' | '));
});
ck('打印回退同时覆盖公式块与寄存器块',
  printSel.some(function (sel) { return sel.indexOf('.sf-math') >= 0; }) &&
  printSel.some(function (sel) { return sel.indexOf('.regmap') >= 0; }),
  printSel.join(' | '));

const sashRules = screenRules.filter(function (rule) {
  return /body\.sash-dragging/.test(rule.selector);
});
const sashBody = sashRules.map(function (rule) { return rule.body; }).join('\n');
const sashSelectors = selectorsOf(sashRules);
ck('存在 body.sash-dragging 拖动降载规则', sashRules.length > 0, '未找到 body.sash-dragging');
ck('拖动中关闭 transition / animation（!important）',
  /transition\s*:\s*none\s*!important/.test(sashBody) && /animation\s*:\s*none\s*!important/.test(sashBody),
  sashBody.trim());
ck('拖动中关闭 box-shadow（昂贵绘制）', /box-shadow\s*:\s*none\s*!important/.test(sashBody), sashBody.trim());
ck('降载命中 article 正文与伪元素',
  sashSelectors.some(function (sel) { return /^body\.sash-dragging\s+article\b/.test(sel); }) &&
  sashSelectors.some(function (sel) { return /\*::before/.test(sel); }) &&
  sashSelectors.some(function (sel) { return /\*::after/.test(sel); }),
  sashSelectors.join(' | '));
ck('窗口拉伸 body.window-resizing 同样降载',
  screenRules.some(function (rule) {
    return /body\.window-resizing/.test(rule.selector) && /transition\s*:\s*none\s*!important/.test(rule.body);
  }));

/* ===================== B. 图片后处理（静态源码断言） ===================== */
console.log('\n[图片后处理] markdown.js 两条渲染路径共用 postProcess');

const hintsSrc = (mdSource.match(/function applyImageHints[\s\S]*?\n  \}/) || [''])[0];
ck('markdown.js 定义 applyImageHints', hintsSrc.length > 0);
ck('补 decoding="async"', /setAttribute\('decoding',\s*'async'\)/.test(hintsSrc), hintsSrc.slice(0, 200));
ck('补 loading="lazy"', /setAttribute\('loading',\s*'lazy'\)/.test(hintsSrc), hintsSrc.slice(0, 200));
ck('补 draggable="false"', /setAttribute\('draggable',\s*'false'\)/.test(hintsSrc), hintsSrc.slice(0, 200));
ck('作者已写的 loading / decoding 不覆盖',
  /hasAttribute\('loading'\)/.test(hintsSrc) && /hasAttribute\('decoding'\)/.test(hintsSrc), hintsSrc);
ck('不给图片写死 width / height（避免未知尺寸变形）',
  !/setAttribute\('(?:width|height)'/.test(hintsSrc), hintsSrc);

ck('postProcess 内调用 applyImageHints（marked 与 Rust 路径统一入口）',
  /applyImageHints\(root\)/.test(mdSource), '未在 postProcess 中找到 applyImageHints(root)');
const postCalls = (mdSource.match(/postProcess\(holder\)/g) || []).length;
ck('两处 postProcess(holder)（render / renderAsync Rust 快路径）', postCalls === 2,
  '实际 ' + postCalls + ' 处');

/* ====================== C. jsdom：真实渲染管线图片属性 ====================== */
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://techwriter.test/doc',
  runScripts: 'outside-only'
});
const window = dom.window;
const document = window.document;
window.SF = {
  $$: function (selector, scope) {
    return Array.prototype.slice.call((scope || document).querySelectorAll(selector));
  }
};
['ui/vendor/marked.min.js', 'ui/vendor/turndown.js', 'ui/vendor/turndown-plugin-gfm.js',
  'ui/js/core.js', 'ui/js/links.js', 'ui/js/markdown.js'].forEach(function (rel) {
  window.eval(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
});
const md = window.SF.markdown;

function renderDiv(src) {
  const div = document.createElement('div');
  div.innerHTML = md.render(src);
  return div;
}
function assertImageHints(img, prefix) {
  assert.ok(img, prefix + '：没有渲染出 img');
  assert.equal(img.getAttribute('decoding'), 'async', prefix + '：decoding=' + img.getAttribute('decoding'));
  assert.equal(img.getAttribute('loading'), 'lazy', prefix + '：loading=' + img.getAttribute('loading'));
  assert.equal(img.getAttribute('draggable'), 'false', prefix + '：draggable=' + img.getAttribute('draggable'));
  assert.ok(!img.hasAttribute('width') && !img.hasAttribute('height'),
    prefix + '：不应写死 width/height');
}

test('图片语法：![]() 渲染出的 <img> 补齐异步解码 / 懒加载 / 不可拖', function () {
  const div = renderDiv('![协议帧结构](assets/fcd-frame.png)\n');
  const figures = div.querySelectorAll('figure.sf-fig');
  assert.equal(figures.length, 1, '单图段落应被包装为 figure.sf-fig');
  assertImageHints(div.querySelector('img'), 'Markdown 图片语法');
});

test('原始 HTML <img>：同样经过后处理（Rust/marked 都能产出裸 img）', function () {
  const div = renderDiv('<img src="assets/raw-html.png" alt="原生 HTML">\n');
  assertImageHints(div.querySelector('img'), '原始 HTML img');
});

test('作者显式 loading/decoding 保留原值，draggable 仍被关闭', function () {
  const div = renderDiv('<img src="assets/eager.png" loading="eager" decoding="sync">\n');
  const img = div.querySelector('img');
  assert.equal(img.getAttribute('loading'), 'eager', '不应覆盖作者写的 loading');
  assert.equal(img.getAttribute('decoding'), 'sync', '不应覆盖作者写的 decoding');
  assert.equal(img.getAttribute('draggable'), 'false');
});

test('带题注的 figure：图片在 figure 内部仍补齐属性', function () {
  const div = renderDiv('![寄存器位域](assets/reg-bits.png)\n\n^ 图 5-1 寄存器位域\n');
  const fig = div.querySelector('figure.sf-fig');
  assert.ok(fig, '应生成 figure.sf-fig');
  assert.ok(fig.querySelector('figcaption'), '题注应进入 figcaption');
  assertImageHints(fig.querySelector('img'), '带题注 figure');
});

test('120 张图：属性覆盖率 100%，后处理耗时可记录（不设阈值）', function () {
  const parts = [];
  for (let i = 1; i <= 120; i += 1) {
    parts.push('![图 ' + i + '](assets/fair/frame-' + i + '.png)');
    parts.push('^ 图 6-' + i + ' 第 ' + i + ' 帧说明');
    parts.push('');
  }
  const started = Date.now();
  const div = renderDiv(parts.join('\n'));
  const elapsed = Date.now() - started;
  const imgs = div.querySelectorAll('img');
  assert.equal(imgs.length, 120, '应有 120 张图，实际 ' + imgs.length);
  const bad = [];
  Array.prototype.forEach.call(imgs, function (img, index) {
    if (img.getAttribute('decoding') !== 'async' ||
      img.getAttribute('loading') !== 'lazy' ||
      img.getAttribute('draggable') !== 'false') {
      bad.push(index);
    }
  });
  assert.equal(bad.length, 0, '属性缺失的图片下标：' + bad.slice(0, 10).join(','));
  console.log('       [perf] 120 图后处理：' + elapsed + ' ms（jsdom，仅记录；真机帧率需 WebView2 复验）');
});

test('真实大文档 smoke（存在才跑）：99 张图全部补齐属性', function () {
  if (!fs.existsSync(EXAMPLE_DOC)) {
    console.log('       [skip] 未找到 docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md');
    return;
  }
  const source = fs.readFileSync(EXAMPLE_DOC, 'utf8');
  const started = Date.now();
  const div = renderDiv(source);
  const elapsed = Date.now() - started;
  const imgs = div.querySelectorAll('img');
  assert.ok(imgs.length >= 99, '真实文档应有 ≥99 张图，实际 ' + imgs.length);
  const bad = [];
  Array.prototype.forEach.call(imgs, function (img, index) {
    if (img.getAttribute('decoding') !== 'async' ||
      img.getAttribute('loading') !== 'lazy' ||
      img.getAttribute('draggable') !== 'false') {
      bad.push(index);
    }
  });
  assert.equal(bad.length, 0, '属性缺失的图片下标：' + bad.slice(0, 10).join(','));
  console.log('       [perf] 真实文档：' + source.length + ' 字节 / ' + imgs.length + ' 图 / ' +
    div.querySelectorAll('figure.sf-fig').length + ' figure / ' +
    div.querySelectorAll('table').length + ' 表，render ' + elapsed + ' ms（jsdom）');
});

test('Rust 快路径（renderAsync）：api.renderMarkdown 产出的 img 也被后处理', async function () {
  const original = window.SF.api;
  window.SF.api = {
    available: true,
    renderMarkdown: async function () {
      return '<p><img src="assets/rust-path.png" alt="rust path"></p>';
    }
  };
  try {
    const longSource = ('长文档占位文本，用于触发 >=40000 字符的 Rust 快路径。\n').repeat(1200);
    const html = await md.renderAsync(longSource);
    const div = document.createElement('div');
    div.innerHTML = html;
    assertImageHints(div.querySelector('img'), 'Rust 快路径');
  } finally {
    window.SF.api = original;
  }
});

(async function main() {
  for (const item of pending) {
    try {
      await item.fn();
      passed += 1;
      console.log('  ok   ' + item.name);
    } catch (err) {
      failed += 1;
      console.error('  FAIL ' + item.name);
      console.error('       ' + (err && err.message ? err.message : String(err)));
    }
  }
  console.log('\n通过 ' + passed + '，失败 ' + failed);
  if (failed) process.exitCode = 1;
})();
