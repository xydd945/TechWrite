#!/usr/bin/env node
/* 停靠布局 + 启动接线的 DOM 集成回归（jsdom 加载真实 ui/，假 Tauri 后端）。
 *
 * 起因（2026-12-06）：
 *   - `applyViews()` 用 `$('.activity[data-view]').forEach`（$ 是 querySelector，返回单元素），
 *     启动时抛 TypeError 并中断 bindUI/后续初始化 —— 表现为 GUI 里后续操作莫名报 null。
 *   - dock 退出时 `remember()` 从未被调用，被搬进 dock 宿主的真实面板节点无法还原，
 *     退出停靠后 side 面板全部消失。
 *
 * 覆盖：
 *   1) 启动无未捕获异常；
 *   2) 非停靠：点「打开文件夹」→ 后端 set_workspace 被调用、工作区树渲染完成；
 *   3) 停靠：自动开启 16 面板、面板节点搬进 dock 宿主、remote-list 仍在文档里；
 *   4) 退出停靠：dock-root / 暂存区移除，被搬走的面板节点全部回到文档。
 *
 * 运行：NODE_PATH=.tmp-build/qa/node_modules node tools/test-dock-dom.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');

const root = path.resolve(__dirname, '..');
const uiDir = path.join(root, 'ui');
const indexHtml = fs.readFileSync(path.join(uiDir, 'index.html'), 'utf8');
const WORKSPACE = 'C:/fake/ws';

let passed = 0;
let failed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed += 1; console.log('  ok   ' + name); })
    .catch((err) => {
      failed += 1;
      console.error('  FAIL ' + name);
      console.error('       ' + (err && err.message ? err.message : String(err)));
    });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* jsdom 没有 canvas：给一个「什么都能调」的 2D 上下文桩，避免图谱模块在 measure 时炸掉。
   只用于 DOM 接线回归，不做像素断言。 */
function fakeCtx() {
  const noop = function () {};
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'measureText') return function () { return { width: 8 }; };
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') {
        return function () { return { addColorStop: noop }; };
      }
      if (prop === 'getImageData' || prop === 'createImageData') {
        return function () { return { data: new Uint8ClampedArray(4), width: 1, height: 1 }; };
      }
      if (prop === 'canvas') return null;
      return noop;
    },
    set() { return true; }
  });
}

class LocalLoader extends ResourceLoader {
  fetch(url) {
    try {
      const parsed = new URL(url);
      if (parsed.host === 'localhost') {
        const file = path.join(uiDir, decodeURIComponent(parsed.pathname));
        if (fs.existsSync(file)) return Promise.resolve(fs.readFileSync(file));
      }
    } catch (err) { /* 外部资源一律空 */ }
    return Promise.resolve(Buffer.from(''));
  }
}

const TREE = [
  { name: 'guide.md', path: WORKSPACE + '/guide.md', isDir: false, size: 128, mtime: 1700000000 },
  { name: 'notes', path: WORKSPACE + '/notes', isDir: true, size: 0, mtime: 1700000000 }
];

function boot(options) {
  const opts = options || {};
  const state = { cmds: [], errors: [], window: null, dom: null };

  function fakeInvoke(cmd, args) {
    state.cmds.push(cmd);
    switch (cmd) {
      case 'set_workspace': return Promise.resolve(args && args.path);
      case 'workspace_root': return Promise.resolve(WORKSPACE);
      case 'list_dir': return Promise.resolve(TREE);
      case 'read_doc': return Promise.resolve('# Hello dock\n\n正文内容。\n');
      case 'app_version': return Promise.resolve('1.26.0');
      case 'profile_get': return Promise.resolve({});
      case 'ssh_profile_list': return Promise.resolve([]);
      case 'refs_list': case 'refs_libraries': return Promise.resolve([]);
      case 'git_repo_info': return Promise.resolve({ isRepo: false });
      default: return Promise.resolve(null);
    }
  }

  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (err) => {
    state.errors.push(String((err && err.message) || err));
  });

  state.dom = new JSDOM(indexHtml, {
    url: 'http://localhost/index.html',
    runScripts: 'dangerously',
    resources: new LocalLoader(),
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.__TAURI__ = {
        core: { invoke: fakeInvoke },
        event: { listen: () => Promise.resolve(() => {}) },
        convertFileSrc: (p) => p,
        dialog: { open: () => Promise.resolve(null), save: () => Promise.resolve(null) }
      };
      window.HTMLCanvasElement.prototype.getContext = function () { return fakeCtx(); };
      window.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve('') });
      window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      /* jsdom 没有布局引擎，scrollIntoView 未实现（真实浏览器有）。 */
      window.Element.prototype.scrollIntoView = function () {};
      try {
        window.localStorage.setItem('sf-desk-dock-enabled', opts.dock ? '1' : '0');
        if (opts.dock) {
          /* 模拟两类脏布局：版本不符（v5）与版本相符但缺面板（v6 只有 14 个，实测浮动组后
             会丢掉 terminal/agent）。两种都必须丢弃并重建默认 16 面板。 */
          var layout = opts.incompleteLayout
            ? { v: 6, json: { panels: { files: {}, outline: {}, figures: {}, annot: {}, terms: {}, registers: {}, annex: {}, kb: {}, refs: {}, git: {}, remote: {}, editor: {}, control: {}, calc: {} } } }
            : { v: 5, json: { panels: { control: {} } } };
          window.localStorage.setItem('sf-desk-dock-layout', JSON.stringify(layout));
        } else {
          window.localStorage.removeItem('sf-desk-dock-layout');
        }
      } catch (err) { /* ignore */ }
    }
  });
  state.window = state.dom.window;
  return state;
}

async function ready(state) {
  /* boot 同步接线 + dock 自动开启有 900ms 延时，留足余量。 */
  await sleep(state.dock2Wait || 2400);
  return state.window;
}

function panelIds() {
  return ['files-panel', 'outline-panel', 'figures-panel', 'annot-panel', 'terms-panel',
    'registers-panel', 'annex-panel', 'kb-panel', 'refs-panel', 'git-panel', 'remote-panel',
    'control-panel', 'agent-panel', 'calc-modal', 'terminal-panel', 'workspace'];
}

async function main() {
  /* ---------- 1) 非停靠：启动接线 + 打开文件夹 ---------- */
  console.log('\n== 启动接线与打开文件夹（非停靠）==');
  const plain = boot({ dock: false });
  await ready(plain);
  await test('启动无未捕获异常（forEach/classList 类）', function () {
    const bad = plain.errors.filter((msg) => /is not a function|classList of null|reading 'classList'/.test(msg));
    assert.deepStrictEqual(bad, [], '启动期未捕获异常：' + bad.join(' | '));
  });
  await test('打开文件夹按钮存在且已绑定', function () {
    const btn = plain.window.document.getElementById('btn-open-folder');
    assert.ok(btn, '缺少 #btn-open-folder');
    assert.ok(btn.isConnected, '#btn-open-folder 不在文档里');
  });
  await test('点「打开文件夹」→ set_workspace 被调用并渲染工作区树', async function () {
    const w = plain.window;
    w.SF.api.pickFolder = () => Promise.resolve(WORKSPACE);
    plain.cmds.length = 0;
    const btn = w.document.getElementById('btn-open-folder');
    btn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await sleep(600);
    assert.ok(plain.cmds.indexOf('set_workspace') >= 0, '没有调用 set_workspace：' + plain.cmds.join(','));
    assert.ok(plain.cmds.indexOf('list_dir') >= 0, '没有调用 list_dir：' + plain.cmds.join(','));
    const tree = w.document.getElementById('file-tree') || w.document.querySelector('.tree-row');
    assert.ok(tree, '工作区树未渲染');
    const bad = plain.errors.filter((msg) => /is not a function|classList/.test(msg));
    assert.deepStrictEqual(bad, [], '打开文件夹期间出现异常：' + bad.join(' | '));
  });
  await test('打开文档：点工作区文件行 → 编辑区渲染内容', async function () {
    const w = plain.window;
    const row = w.document.querySelector('.tree-row.file');
    assert.ok(row, '工作区树没有文件行');
    row.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await sleep(900);
    const doc = w.document.getElementById('doc');
    assert.ok(doc, '缺少编辑区 #doc');
    assert.ok(/Hello dock/.test(doc.textContent), '编辑区没有渲染文档内容：' + String(doc.textContent).slice(0, 60));
    const path = w.document.getElementById('doc-path');
    assert.ok(path && /guide\.md/.test(path.textContent), '标题栏未显示文档名：' + (path && path.textContent));
  });
  plain.window.close();

  /* ---------- 2) 停靠：面板搬运 ---------- */
  console.log('\n== 停靠布局（16 面板 / 节点搬运）==');
  const docked = boot({ dock: true, incompleteLayout: true });
  await ready(docked);
  const dw = docked.window;
  await test('自动开启停靠布局并创建 16 个面板', function () {
    assert.ok(dw.SF.dock.isActive(), '停靠布局未开启');
    const exit = dw.document.getElementById('dock-exit');
    assert.ok(exit, '缺少 dock-exit');
    assert.ok(/\[16\]/.test(exit.textContent), '面板数不是 16：' + exit.textContent);
    assert.ok(!/E: /.test(exit.textContent), '布局构建报错：' + exit.textContent);
    const saved = JSON.parse(dw.localStorage.getItem('sf-desk-dock-layout') || '{}');
    assert.strictEqual(saved.v, 6, '持久化布局版本未升到 6：' + saved.v);
  });
  await test('面板节点搬进 dock 宿主（编辑区/终端/远程）', function () {
    const mapping = { workspace: 'editor', 'terminal-panel': 'terminal', 'remote-panel': 'remote' };
    Object.keys(mapping).forEach(function (id) {
      const node = dw.document.getElementById(id);
      assert.ok(node, '缺少面板节点 ' + id);
      assert.ok(node.isConnected, '面板节点脱离文档：' + id);
      const host = node.closest('.dock-host');
      assert.ok(host, id + ' 未搬进 dock 宿主');
      assert.ok(host.classList.contains('dock-host-' + mapping[id]), id + ' 宿主不对：' + host.className);
    });
    assert.ok(dw.document.getElementById('remote-list'), '远程面板内容丢失');
  });
  await test('停靠模式下 16 个面板节点全部保持 connected', function () {
    const missing = panelIds().filter(function (id) { return !dw.document.getElementById(id); });
    /* 非活动标签的宿主可能被 dockview 移出文档；连通性巡检应把节点放进隐藏暂存区兜住，
       否则产品代码按 id 现查现用会拿到 null（历史「打开文件夹失败」同类根因）。 */
    assert.deepStrictEqual(missing, [], '停靠期间脱离文档的面板：' + missing.join(','));
    panelIds().forEach(function (id) {
      assert.ok(dw.document.getElementById(id).isConnected, id + ' 已脱离文档');
    });
  });

  /* ---------- 3) 退出停靠：完整还原 ---------- */
  console.log('\n== 退出停靠布局（还原）==');
  const captured = {};
  ['workspace', 'terminal-panel', 'remote-panel', 'agent-panel'].forEach(function (id) {
    captured[id] = dw.document.getElementById(id);
  });
  await test('退出后移除 dock 容器与暂存区', function () {
    dw.SF.dock.disable();
    assert.ok(!dw.SF.dock.isActive(), '停靠布局未关闭');
    assert.ok(!dw.document.getElementById('dock-root'), 'dock-root 未移除');
    assert.ok(!dw.document.getElementById('dock-stash'), 'dock-stash 未移除');
    assert.ok(!dw.document.getElementById('dock-exit'), '退出按钮未移除');
  });
  await test('被搬走的面板节点全部回到文档原位置', function () {
    const moved = ['workspace', 'terminal-panel', 'remote-panel', 'agent-panel'];
    const bad = moved.filter(function (id) { return !dw.document.getElementById(id); });
    if (bad.length) {
      const detail = bad.map(function (id) {
        const node = captured[id];
        if (!node) return id + '(无引用)';
        const parent = node.parentElement;
        return id + '(parent=' + (parent ? (parent.id || parent.className) : 'null') +
          ', connected=' + node.isConnected + ')';
      }).join('; ');
      assert.deepStrictEqual(bad, [], '退出后丢失面板：' + detail);
    }
    moved.forEach(function (id) {
      const node = dw.document.getElementById(id);
      assert.ok(node.isConnected, id + ' 退出后仍脱离文档');
      assert.ok(!node.closest('.dock-host'), id + ' 仍在 dock 宿主里');
    });
    assert.ok(dw.document.getElementById('remote-list'), '远程面板内容丢失');
  });
  await test('可以从停靠模式再次回到停靠模式', function () {
    const ok = dw.SF.dock.toggle(true);
    assert.strictEqual(ok, true, '再次开启失败');
    assert.ok(dw.SF.dock.isActive(), '再次开启后未激活');
    dw.SF.dock.disable();
  });
  dw.close();

  console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('FATAL', err && err.stack ? err.stack : err);
  process.exit(1);
});
