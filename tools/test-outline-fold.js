/* 大纲右键「展开/折叠所有层级」的行为测试：
   1) pdfoutline.create() 的 expandAll/collapseAll 是否正确翻转 .collapsed 与 aria-expanded，
      并同步内部 collapsed 表（否则下次 render 会把状态吃掉）；
   2) outline.js 同样导出这两个 API（Markdown 上下文）；
   3) app.js 的右键菜单里挂上了两个菜单项、并接到 ctxOutlineFoldAll。
   运行：node tools/test-outline-fold.js */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ok  ' + name); return; }
  failures.push(name + (detail ? ' — ' + detail : ''));
  console.log('  FAIL ' + name + (detail ? ' — ' + detail : ''));
}

function fakeToggle() {
  const attrs = {};
  return {
    tagName: 'BUTTON',
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k]; }
  };
}
function fakeClassList(el) {
  const set = new Set();
  return {
    add(c) { set.add(c); },
    remove(c) { set.delete(c); },
    contains(c) { return set.has(c); },
    toggle(c) { set.has(c) ? set.delete(c) : set.add(c); },
    toString() { return [...set].join(' '); }
  };
}
function fakeNode(key, hasKids) {
  const toggle = hasKids ? fakeToggle() : null;
  const node = {
    classList: fakeClassList(),
    getAttribute() { return key; },
    querySelector(sel) { return sel === '.row>.tg' ? toggle : null; },
    toggleEl: toggle
  };
  return node;
}

// —— pdfoutline ——
const nodes = [fakeNode('0', true), fakeNode('1', true), fakeNode('2', false)];
const nav = {
  attrs: {},
  setAttribute(k, v) { this.attrs[k] = String(v); },
  getAttribute(k) { return this.attrs[k]; },
  querySelector() { return null; },
  getBoundingClientRect() { return { top: 0, bottom: 0, height: 0 }; },
  addEventListener() {}
};
const sandbox = {
  console,
  window: {},
  document: { createElement: () => ({ classList: fakeClassList(), style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} }) },
  SF: {
    $$(sel) { return sel === '.node' ? nodes : []; },
    outline: { renderNodeList: () => '' }
  }
};
sandbox.window.SF = sandbox.SF;
vm.createContext(sandbox);
vm.runInContext(read('ui/js/pdfoutline.js'), sandbox, { filename: 'pdfoutline.js' });

const api = sandbox.SF.pdfOutline.create({ nav, emptyEl: null });
ok('pdfoutline 暴露 expandAll', typeof api.expandAll === 'function');
ok('pdfoutline 暴露 collapseAll', typeof api.collapseAll === 'function');

api.collapseAll();
ok('折叠：有子节点加 .collapsed', nodes[0].classList.contains('collapsed') && nodes[1].classList.contains('collapsed'));
ok('折叠：叶子节点不加 .collapsed', !nodes[2].classList.contains('collapsed'));
ok('折叠：aria-expanded=false', nodes[0].toggleEl.getAttribute('aria-expanded') === 'false');

api.expandAll();
ok('展开：清掉 .collapsed', !nodes[0].classList.contains('collapsed') && !nodes[1].classList.contains('collapsed'));
ok('展开：aria-expanded=true', nodes[0].toggleEl.getAttribute('aria-expanded') === 'true');

// —— outline.js 只要导出两个 API 即可（Markdown 侧用同一套折叠语义）——
const mdSandbox = { console, window: {}, SF: { $$: () => [], outline: {} } };
mdSandbox.window.SF = mdSandbox.SF;
vm.createContext(mdSandbox);
vm.runInContext(read('ui/js/outline.js'), mdSandbox, { filename: 'outline.js' });
const mdSrc = read('ui/js/outline.js');
ok('outline.js 导出 expandAll', mdSrc.includes('expandAll: function () { setAllCollapsed(false); }'));
ok('outline.js 导出 collapseAll', mdSrc.includes('collapseAll: function () { setAllCollapsed(true); }'));

// —— app.js 菜单接线 ——
const appSrc = read('ui/js/app.js');
ok('菜单含「展开所有层级」', appSrc.includes("ctxItem('展开所有层级'"));
ok('菜单含「折叠所有层级」', appSrc.includes("ctxItem('折叠所有层级'"));
ok('菜单接到 ctxOutlineFoldAll', /ctxOutlineFoldAll\((false|true)\)/.test(appSrc) && appSrc.includes('function ctxOutlineFoldAll'));

console.log('\n' + (failures.length ? failures.length + ' 项失败' : '全部通过：' + pass + ' 项'));
process.exitCode = failures.length ? 1 : 0;
