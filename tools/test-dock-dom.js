#!/usr/bin/env node
/* 停靠布局 + 启动接线的 DOM 集成回归（jsdom 加载真实 ui/，假 Tauri 后端）。
 *
 * 历史动机（保留，防止回归）：

 *   - 面板统一接管所有视图，兼容旧活动项和工作区快照。
 *   - dock 退出时若不记录原始父节点，被搬进 dock 的口令面板无法还原，退出后侧栏面板全部消失。
 *
 * 1.27 重构后的覆盖（对应 docs/reports/2026-12-07-停靠布局重构需求规格.md E.1/F-20）：
 *   1) 启动无未捕获异常；非停靠：打开文件夹 / 打开文档正常；
 *   2) 停靠自动开启：15 面板 / 6 组骨架 / 每组激活面板 / [16] 计数；
 *   3) 常驻渲染（H1/H5）：16 个产品节点各有常驻宿主，切换标签父链变更 0、无 dispose；
 *   4) 持久化离开拖拽路径（H3）：连续布局变更 0 次写入，防抖结束后恰好 1 次（schema v7）；
 *   5) 无 <1s 巡检（H2）：源码无 setInterval/#dock-stash/sweepDetached；空闲期 DOM 变更 0；
 *   6) 关闭-重开可逆（H8）、重置布局、浮动组、面板/预设菜单、编辑器含 drawio/电路/预览；
 *   7) 退出还原：残留 0、16 节点父节点与顺序还原、enabled=0、布局 JSON 保留；再次开启恢复；
 *   8) 脏数据：v6 旧版被备份重建；v7 缺面板按 hidden 补齐（不整包丢弃）；损坏 JSON 备份 + 默认布局。
 *
 * 运行：NODE_PATH=.tools/node_modules node tools/test-dock-dom.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');

const root = path.resolve(__dirname, '..');
const uiDir = path.join(root, 'ui');
const indexHtml = fs.readFileSync(path.join(uiDir, 'index.html'), 'utf8');
const dockSource = fs.readFileSync(path.join(uiDir, 'js', 'dock.js'), 'utf8');
const WORKSPACE = 'C:/fake/ws';
const LEGACY_KEY = 'sf-desk-dock-layout';
const LAYOUT_KEY = LEGACY_KEY+'.dual.1';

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

/* jsdom 没有 canvas：给一个「什么都能调」的 2D 上下文桩，避免图谱模块在 measure 时炸掉。 */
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
  const state = { cmds: [], errors: [], window: null, dom: null, writes: {} };

  function fakeInvoke(cmd, args) {
    state.cmds.push(cmd);
    switch (cmd) {
      case 'set_workspace': return Promise.resolve(args && args.path);
      case 'workspace_root': return Promise.resolve(opts.initialRoot || WORKSPACE);
      case 'list_dir': return Promise.resolve(TREE);
      case 'read_doc': return Promise.resolve('# Hello dock\n\n正文内容。\n');
      case 'app_version': return Promise.resolve('1.27.0');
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
      /* 计数 localStorage 写入（H3 证据）：按 key 统计，覆盖同页所有模块。 */
      const proto = window.Storage.prototype;
      const rawSet = proto.setItem;
      proto.setItem = function (key, value) {
        state.writes[key] = (state.writes[key] || 0) + 1;
        return rawSet.call(this, key, value);
      };
      try {
        window.localStorage.setItem('sf-desk-dock-enabled', opts.dock ? '1' : '0');
        window.localStorage.setItem('sf-desk-workbench-mode','panels');
        if (opts.legacy) {
          window.localStorage.setItem('sf-desk-side-view','outline');
          window.localStorage.setItem('sf-desk-rb-view','hdl');
        }
        if (opts.dock) {
          if (typeof opts.seedLayout === 'string') window.localStorage.setItem(LEGACY_KEY, opts.seedLayout);
          else window.localStorage.removeItem(LAYOUT_KEY);
        } else {
          window.localStorage.removeItem(LAYOUT_KEY);
        }
      } catch (err) { /* ignore */ }
    }
  });
  state.window = state.dom.window;
  state.dock = opts.dock;
  return state;
}

async function ready(state, ms) {
  /* rAF 一帧后开启 dock（F-15 去掉了 900ms 延时）；防抖保存 300ms 后落盘。 */
  await sleep(ms || 800);
  return state.window;
}

function panelIds() {
  return ['files-panel', 'outline-panel', 'figures-panel', 'annot-panel', 'terms-panel',
    'registers-panel', 'annex-panel', 'kb-panel', 'refs-panel', 'git-panel', 'remote-panel',
    'agent-panel', 'calc-modal', 'terminal-panel', 'ziro-panel', 'hdl-panel', 'workspace'];
}

function panelParents(w) {
  const map = {};
  panelIds().forEach((id) => {
    const node = w.document.getElementById(id);
    const parent = node && node.parentNode;
    if (!parent) { map[id] = 'null'; return; }
    /* body 用标签名（它的 className 会随视图切换变化，不适合做稳定断言） */
    map[id] = parent === w.document.body ? 'BODY' : (parent.id || parent.tagName);
  });
  return map;
}

/* 一次「连续布局变更」：模拟拖拽 sash 过程中的高频 layout change（同步，中间不让出事件循环） */
function rapidLayoutChanges(w, count) {
  const api = w.SF.dock._api();
  const groups = (api && api.groups) || [];
  const group = groups[0];
  if (!group || !group.api || !group.api.setSize) return 0;
  for (let i = 0; i < count; i += 1) group.api.setSize({ width: 240 + (i % 12) });
  return count;
}

async function main() {
  /* ---------- 1) 非停靠：启动接线 + 打开文件夹 + 打开文档 ---------- */
  console.log('\n== 启动接线与打开文件夹（非停靠）==');
  const plain = boot({ dock: false, legacy:true, initialRoot: 'C:/fake/initial' });
  await ready(plain, 600);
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
    const pathEl = w.document.getElementById('doc-path');
    assert.ok(pathEl && /guide\.md/.test(pathEl.textContent), '标题栏未显示文档名：' + (pathEl && pathEl.textContent));
  });
  await test('再选当前工作区只刷新树，已打开的文档仍可编辑', async function () {
    const w = plain.window;
    plain.cmds.length = 0;
    w.document.getElementById('btn-open-folder').click();
    await sleep(180);
    assert.ok(plain.cmds.includes('list_dir'), '未刷新目录');
    assert.ok(!plain.cmds.includes('set_workspace'), '重复启动工作区');
    assert.match(w.document.getElementById('doc').textContent, /Hello dock/);
  });
  await test('v1.29.3 取消经典布局：即使 localStorage enabled=0，启动也强制停靠', function () {
    const w = plain.window;
    assert.ok(w.document.getElementById('dock-root'), '未强制停靠：#dock-root 缺失');
    assert.ok(w.document.body.classList.contains('dock-mode'), 'body 缺 dock-mode');
    assert.strictEqual(w.document.getElementById('dock-exit'), null);
    assert.strictEqual(w.localStorage.getItem('sf-desk-dock-enabled'), '0');
    assert(w.SF.dock.isPanelVisible('outline'));
    assert(w.SF.dock.isPanelVisible('hdl'));
    assert(!w.SF.dock.isPanelVisible('files'));
    assert(w.SF.dock.isPanelOpen('files'));
  });
  plain.window.close();

  /* ---------- 2) 停靠：15 面板 / 6 组 / 常驻宿主 ---------- */
  console.log('\n== 停靠布局（15 面板 / 6 组 / 常驻宿主）==');
  const v6Seed = JSON.stringify({ v: 6, json: { panels: { control: {} } } });
  const docked = boot({ dock: true, seedLayout: v6Seed });
  await ready(docked, 900);
  const dw = docked.window;
  const snap0 = dw.SF.dock.getLayoutSnapshot();

  await test('自动开启停靠布局并创建 17 个面板', function () {
    assert.ok(dw.SF.dock.isActive(), '停靠布局未开启');
    assert.ok(snap0, '缺少布局快照');
    assert.strictEqual(snap0.panelCount, 17, '面板数不是 17：' + snap0.panelCount);
    assert.strictEqual(dw.document.getElementById('dock-exit'), null, 'v1.29.3 取消经典布局后不应再有退出按钮');
  });

  await test('默认骨架 = 6 组 4/4/4/2/2/1（B.2），每组激活面板符合蓝图', function () {
    assert.strictEqual(snap0.groups.length, 6, '组数不是 6：' + snap0.groups.length);
    /* 组成员数按多重集断言（组枚举顺序随 dockview 分栏树变化，不绑定顺序） */
    const sizes = Array.from(snap0.groups).map((g) => g.panels.length).sort((a, b) => b - a);
    assert.strictEqual(JSON.stringify(sizes), JSON.stringify([4, 4, 4, 2, 2, 1]), '组成员数不符：' + JSON.stringify(sizes));
    const groupOf = (id) => snap0.groups.filter((g) => g.panels.indexOf(id) >= 0)[0];
    const expect = {
      files: ['annot', 'figures', 'files', 'outline'],
      terms: ['annex', 'refs', 'registers', 'terms'],
      editor: ['editor'],
      terminal: ['remote', 'terminal'],
      agent: ['agent', 'calc', 'hdl', 'ziro'],
      kb: ['git', 'kb']
    };
    const activeOf = { files: 'files', terms: 'terms', editor: 'editor', terminal: 'terminal', agent: 'agent', kb: 'kb' };
    Object.keys(expect).forEach((probe) => {
      const group = groupOf(probe);
      assert.ok(group, probe + ' 不在任何组里');
      assert.strictEqual(JSON.stringify(group.panels.slice().sort()), JSON.stringify(expect[probe]),
        probe + ' 所在组的成员不符：' + group.panels.join('+'));
      assert.strictEqual(group.active, activeOf[probe], probe + ' 所在组默认激活不对：' + group.active);
    });
  });

  await test('构建护栏（DEF-01）：组序 nav→editor→tools→data→term→assets，首面板带 initialWidth/initialHeight', async function () {
    const api = dw.SF.dock._api();
    const calls = [];
    const originalAdd = api.addPanel;
    api.addPanel = function (opts) {
      const position = (opts && opts.position) || null;
      calls.push({
        id: opts && opts.id,
        direction: position && position.direction,
        initialWidth: opts && opts.initialWidth,
        initialHeight: opts && opts.initialHeight,
        minimumWidth: opts && opts.minimumWidth,
        minimumHeight: opts && opts.minimumHeight,
        legacySize: position && position.size
      });
      return originalAdd.call(this, opts);
    };
    try {
      dw.SF.dock.resetLayout({ silent: true });
      await sleep(250);
    } finally {
      api.addPanel = originalAdd;
    }
    const heads = calls.filter((call) => call.direction !== 'within');
    assert.strictEqual(JSON.stringify(heads.map((c) => c.id)),
      JSON.stringify(['files', 'editor', 'agent', 'terms', 'terminal', 'kb']),
      '组构建顺序不对（应 nav→editor→tools→data→term→assets）：' + heads.map((c) => c.id).join('→'));
    const m = dw.SF.dock._metrics();
    const expect = {
      /* nav 的 initialWidth 只是声明（dockview 首个分组吃满，实际靠 editor 的 editorSpan 切出来） */
      files: { initialWidth: m.left, initialHeight: m.navH },
      editor: { initialWidth: m.editorSpan, initialHeight: undefined },
      agent: { initialWidth: m.right, initialHeight: m.toolsH },
      terms: { initialWidth: undefined, initialHeight: m.dataH },
      terminal: { initialWidth: undefined, initialHeight: m.termH },
      kb: { initialWidth: undefined, initialHeight: m.assetsH }
    };
    heads.forEach((call) => {
      const want = expect[call.id];
      assert.ok(want, '意外的组首面板：' + call.id);
      assert.strictEqual(call.initialWidth, want.initialWidth,
        call.id + ' initialWidth=' + call.initialWidth + '，应为 ' + want.initialWidth);
      assert.strictEqual(call.initialHeight, want.initialHeight,
        call.id + ' initialHeight=' + call.initialHeight + '，应为 ' + want.initialHeight);
      assert.strictEqual(call.legacySize, undefined, call.id + ' 仍在使用 position.size（dockview 8.11.1 不识别）');
    });
    /* R13：编辑区最小宽/高走断点与窗高降级公式，而不是写死 320 */
    const editorHead = heads.filter((c) => c.id === 'editor')[0];
    assert.strictEqual(editorHead.minimumWidth, m.editorMin, '编辑区 minimumWidth 应为 ' + m.editorMin + '：' + editorHead.minimumWidth);
    assert.strictEqual(editorHead.minimumHeight, m.editorMinH, '编辑区 minimumHeight 应为 ' + m.editorMinH + '：' + editorHead.minimumHeight);
    /* 几何口径：dockview 的 sash 是覆盖层不占布局 → 编辑区最终宽 = vw-left-right（比规格里减 2×4px 的旧口径宽 8px） */
    assert.strictEqual(m.editorW, m.vw - m.left - m.right, '编辑区最终宽应为 vw-left-right：' + m.editorW);
    assert.strictEqual(m.editorSpan, m.vw - m.left, 'editorSpan 应为 vw-left：' + m.editorSpan);
    const snap = dw.SF.dock.getLayoutSnapshot();
    assert.strictEqual(snap.groups.length, 6, '重建后组数不是 6：' + snap.groups.length);
    assert.strictEqual(snap.panelCount, 17, '重建后面板数不是 17：' + snap.panelCount);
  });

  await test('断点尺寸（B.3/实现走查）：1440/1280/1024/940 的列宽与编辑区宽度（±2）', function () {
    const rows = [
      { vw: 1440, left: 320, right: 340, editorSpec: 772, editorW: 780, compact: false, editorMin: 520 },
      { vw: 1280, left: 296, right: 300, editorSpec: 676, editorW: 684, compact: false, editorMin: 520 },
      { vw: 1024, left: 264, right: 268, editorSpec: 484, editorW: 492, compact: true, editorMin: 420 },
      { vw: 940, left: 240, right: 260, editorSpec: 432, editorW: 440, compact: true, editorMin: 420 }
    ];
    const original = dw.innerWidth;
    try {
      rows.forEach((row) => {
        Object.defineProperty(dw, 'innerWidth', { configurable: true, value: row.vw });
        const m = dw.SF.dock._metrics();
        assert.strictEqual(m.compact, row.compact, row.vw + ' compact 标记不对：' + m.compact);
        assert.ok(Math.abs(m.left - row.left) <= 2, row.vw + ' 左列宽 ' + m.left + ' ≠ ' + row.left);
        assert.ok(Math.abs(m.right - row.right) <= 2, row.vw + ' 右列宽 ' + m.right + ' ≠ ' + row.right);
        assert.strictEqual(m.editorMin, row.editorMin, row.vw + ' 编辑区最小宽不对：' + m.editorMin);
        /* dockview 8.11.1 的 sash 是覆盖层（不占布局），编辑区实际宽 = vw-left-right；
           规格 B.3/E.4 的 editor 值沿用「减 2×4px」的旧口径，实测恒宽 8px。 */
        assert.strictEqual(m.editorW, row.editorW, row.vw + ' 编辑区宽应为 vw-left-right=' + row.editorW + '：' + m.editorW);
        assert.strictEqual(m.editorW - row.editorSpec, 8, row.vw + ' 与规格旧口径差值应为 8px（sash 覆盖层），实际 ' + (m.editorW - row.editorSpec));
        assert.ok(m.editorW >= row.editorMin, row.vw + ' 编辑区低于最小宽：' + m.editorW);
      });
      /* R13：编辑区最小高随窗高降级 min(320, round(H×0.58)) —— 940×600 → 295，1440×835 → 320 */
      const originalH = dw.innerHeight;
      try {
        Object.defineProperty(dw, 'innerWidth', { configurable: true, value: 940 });
        Object.defineProperty(dw, 'innerHeight', { configurable: true, value: 600 });
        let mh = dw.SF.dock._metrics();
        assert.strictEqual(mh.vh, 560, '940×600 的 H 应为 560（chrome 40：DOCK_TOP=40）：' + mh.vh);
        assert.strictEqual(mh.editorMinH, 320, '940×600 编辑区最小高应为 320：' + mh.editorMinH);
        Object.defineProperty(dw, 'innerWidth', { configurable: true, value: 1440 });
        Object.defineProperty(dw, 'innerHeight', { configurable: true, value: 835 });
        mh = dw.SF.dock._metrics();
        assert.strictEqual(mh.vh, 795, '1440×835 的 H 应为 795（chrome 40：DOCK_TOP=40）：' + mh.vh);
        assert.strictEqual(mh.editorMinH, 320, '1440×835 编辑区最小高应为 320：' + mh.editorMinH);
      } finally {
        Object.defineProperty(dw, 'innerHeight', { configurable: true, value: originalH });
      }
      /* 940×600 可达性（pm 走查口径）：每个标签至少 44px，按 44×个数 核算必须整组放得下，
         不依赖溢出 ▾ / 横向滚动 —— compact 断点下列宽已按此收敛。列归属按成员判定（不绑组序）。 */
      Object.defineProperty(dw, 'innerWidth', { configurable: true, value: 940 });
      const m940 = dw.SF.dock._metrics();
      const center = m940.vw - m940.left - m940.right;   /* sash 是覆盖层，不占布局 */
      const groups940 = dw.SF.dock.getLayoutSnapshot().groups;
      assert.ok(center >= 420, '940 编辑区可用宽不足：' + center);
      const leftIds = ['files', 'outline', 'figures', 'annot', 'terms', 'registers', 'annex', 'refs'];
      const rightIds = ['agent', 'calc', 'kb', 'git'];
      groups940.forEach((group) => {
        const inLeft = group.panels.some((id) => leftIds.indexOf(id) >= 0);
        const inRight = group.panels.some((id) => rightIds.indexOf(id) >= 0);
        const column = inLeft ? m940.left : (inRight ? m940.right : center);
        const needed = group.panels.length * 44 + 8;
        assert.ok(needed <= column, '940 组 [' + group.panels.join('+') + '] ' + group.panels.length + ' 个标签需要 ' + needed +
          'px，列宽只有 ' + column + 'px（会出现「在但点不到」）');
      });
    } finally {
      Object.defineProperty(dw, 'innerWidth', { configurable: true, value: original });
    }
  });

  await test('实时缩放只切 density：0 节点搬迁 / 0 写入 / 不重建（H1/H3）', async function () {
    const movesBefore = dw.SF.dock.stats().moves;
    const groupsBefore = JSON.stringify(dw.SF.dock.getLayoutSnapshot().groups);
    const original = dw.innerWidth;
    let baseline = docked.writes[LAYOUT_KEY] || 0;
    const resizeTo = async (vw, expected) => {
      Object.defineProperty(dw, 'innerWidth', { configurable: true, value: vw });
      dw.dispatchEvent(new dw.Event('resize'));
      await sleep(150);
      assert.strictEqual(dw.document.body.getAttribute('data-dock-density'), expected,
        vw + ' 密度标记应为 ' + expected + '，实际 ' + dw.document.body.getAttribute('data-dock-density'));
      const during = (docked.writes[LAYOUT_KEY] || 0) - baseline;
      assert.strictEqual(during, 0, vw + ' 缩放路径内发生 ' + during + ' 次 localStorage 写入');
      await sleep(400);                      /* 让真实浏览器里 C.8 允许的那 1 次防抖写入落地，重置基线 */
      baseline = docked.writes[LAYOUT_KEY] || 0;
    };
    try {
      await resizeTo(1440, 'normal');
      await resizeTo(1024, 'compact');
      await resizeTo(940, 'compact');
    } finally {
      Object.defineProperty(dw, 'innerWidth', { configurable: true, value: original });
      dw.dispatchEvent(new dw.Event('resize'));
      await sleep(150);
    }
    assert.strictEqual(dw.SF.dock.stats().moves, movesBefore, '缩放期间发生面板搬迁');
    assert.strictEqual(JSON.stringify(dw.SF.dock.getLayoutSnapshot().groups), groupsBefore, '缩放重建了布局/改变了分组');
    assert.strictEqual(dw.SF.dock.getLayoutSnapshot().panelCount, 17, '缩放后面板数变化');
    assert.strictEqual(dw.document.querySelectorAll('.dock-host[data-panel-id]').length, 17, '缩放后宿主数变化');
  });

  await test('17 个面板各有常驻宿主 .dock-host[data-panel-id]，节点全在 .dock-pane-body 内且 connected', function () {
    const hosts = dw.document.querySelectorAll('.dock-host[data-panel-id]');
    assert.strictEqual(hosts.length, 17, '常驻宿主数不是 17：' + hosts.length);
    const ids = panelIds();
    const missing = ids.filter((id) => !dw.document.getElementById(id));
    assert.deepStrictEqual(missing, [], '停靠期间脱离文档的面板：' + missing.join(','));
    ids.forEach((id) => {
      const node = dw.document.getElementById(id);
      assert.ok(node.isConnected, id + ' 已脱离文档');
      const host = node.closest('.dock-host');
      assert.ok(host, id + ' 未搬进 dock 宿主');
      assert.ok(node.closest('.dock-pane-body'), id + ' 不在面板内容层里');
    });
    assert.ok(dw.document.getElementById('remote-list'), '远程面板内容丢失');
  });

  await test('编辑区宿主包含 #viewer-pane / #drawio-pane / #circuit-pane（L6/F-07）', function () {
    ['viewer-pane', 'drawio-pane', 'circuit-pane'].forEach((id) => {
      const node = dw.document.getElementById(id);
      assert.ok(node && node.isConnected, id + ' 未连通');
      const host = node.closest('.dock-host');
      assert.ok(host && host.getAttribute('data-panel-id') === 'editor', id + ' 不在编辑区宿主：' + (host && host.getAttribute('data-panel-id')));
    });
  });

  await test('常驻渲染（H1/H5）：切标签父链变更 0、无 dispose（moves 不增）', async function () {
    const before = panelParents(dw);
    const movesBefore = dw.SF.dock.stats().moves;
    const ids = panelIds();
    const nodes = ids.map((id) => dw.document.getElementById(id));
    /* 只统计 16 个产品节点自身的 childList 变更（标签条/工具条的 DOM 更新不算，见 D.2 测法） */
    let panelNodeMoves = 0;
    const mo = new dw.MutationObserver((list) => {
      list.forEach((m) => {
        if (m.type !== 'childList') return;
        Array.prototype.forEach.call(m.addedNodes, (n) => { if (nodes.indexOf(n) >= 0) panelNodeMoves += 1; });
        Array.prototype.forEach.call(m.removedNodes, (n) => { if (nodes.indexOf(n) >= 0) panelNodeMoves += 1; });
      });
    });
    mo.observe(dw.document.body, { childList: true, subtree: true });
    const api = dw.SF.dock._api();
    ['terminal', 'kb', 'calc', 'editor', 'files'].forEach((id) => {
      const panel = api.panels.filter((p) => p.id === id)[0];
      if (panel) panel.api.setActive();
    });
    await sleep(150);
    mo.disconnect();
    const after = panelParents(dw);
    assert.strictEqual(JSON.stringify(after), JSON.stringify(before), '切换标签后父节点发生变化：' + JSON.stringify(after));
    assert.strictEqual(dw.SF.dock.stats().moves, movesBefore, '切换标签期间发生了面板搬迁（moves 增加）');
    assert.strictEqual(panelNodeMoves, 0, '切换标签期间 15 个面板节点被移动 ' + panelNodeMoves + ' 次');
  });

  await test('空闲期无 DOM 巡检（H2）：源码无 setInterval / #dock-stash / sweepDetached', function () {
    assert.ok(!/setInterval\s*\(/.test(dockSource), 'dock.js 仍含 setInterval');
    assert.ok(!/#dock-stash/.test(dockSource), 'dock.js 仍含 #dock-stash');
    assert.ok(!/sweepDetached/.test(dockSource), 'dock.js 仍含 sweepDetached');
    assert.ok(/defaultRenderer:\s*'always'/.test(dockSource), '未启用 defaultRenderer:always');
  });

  await test('持久化离开拖拽路径（H3）：连续布局变更 0 写入，防抖后恰好 1 次（schema v7）', async function () {
    const baseline = docked.writes[LAYOUT_KEY] || 0;
    const changed = rapidLayoutChanges(dw, 20);
    assert.strictEqual(changed, 20, '布局变更未成功触发');
    const during = (docked.writes[LAYOUT_KEY] || 0) - baseline;
    assert.strictEqual(during, 0, '连续布局变更期间发生 ' + during + ' 次 localStorage 写入');
    await sleep(450);
    const after = (docked.writes[LAYOUT_KEY] || 0) - baseline;
    assert.strictEqual(after, 1, '防抖结束后写入次数不是 1：' + after);
    const saved = JSON.parse(dw.localStorage.getItem(LAYOUT_KEY) || '{}');
    assert.strictEqual(saved.v, 7, '持久化 schema 不是 v7：' + saved.v);
    assert.ok(saved.grid && saved.grid.grid && saved.grid.panels, '缺少 dockview grid');
    assert.ok(Array.isArray(saved.hidden), '缺少 hidden 数组');
    assert.ok('preset' in saved, '缺少 preset 字段');
  });

  await test('拖拽期零写入（DEF-02）：拖拽前已排队的保存被取消，drop 后恰好 1 次', async function () {
    const api = dw.SF.dock._api();
    const baseline = docked.writes[LAYOUT_KEY] || 0;
    const movesBefore = dw.SF.dock.stats().moves;
    /* ① 先制造一个「已排队的 300ms 保存」（等价 qa 场景：drop 前 mousedown/激活触发的 layout change） */
    rapidLayoutChanges(dw, 3);
    /* ② 立刻进入拖拽：beginDrag 必须取消上一步排下的定时器 */
    api.component.fireWillDragPanel({ panel: api.panels[0] });
    assert.strictEqual(dw.SF.dock.stats().dragging, true, '拖拽状态未置位');
    assert.ok(dw.document.body.classList.contains('dock-dragging'), 'body 未加 dock-dragging');
    await sleep(450);                                 /* 若不取消，这里会落盘 */
    assert.strictEqual((docked.writes[LAYOUT_KEY] || 0) - baseline, 0, 'drop 前发生了 localStorage 写入');
    /* ③ 拖拽中继续改布局（真实拖拽会持续产生 layout change） */
    rapidLayoutChanges(dw, 5);
    await sleep(400);
    assert.strictEqual((docked.writes[LAYOUT_KEY] || 0) - baseline, 0, '拖拽过程中发生了 localStorage 写入');
    /* ④ 松手：endDrag 排 1 次保存 */
    dw.document.dispatchEvent(new dw.Event('pointerup'));
    assert.strictEqual(dw.SF.dock.stats().dragging, false, '松手后拖拽状态未清除');
    assert.ok(!dw.document.body.classList.contains('dock-dragging'), 'body 仍带 dock-dragging');
    await sleep(450);
    assert.strictEqual((docked.writes[LAYOUT_KEY] || 0) - baseline, 1, 'drop 后写入次数不是 1：' + ((docked.writes[LAYOUT_KEY] || 0) - baseline));
    assert.strictEqual(dw.SF.dock.stats().moves, movesBefore, '模拟拖拽期间发生了面板搬迁');
  });

  await test('v6 旧布局被丢弃并备份（.bak），重建默认 17 面板', function () {
    assert.strictEqual(dw.localStorage.getItem('sf-desk-dock-layout.bak'), v6Seed, '旧版布局未备份到 .bak');
    assert.strictEqual(snap0.panelCount, 17, '旧版布局未触发默认重建');
  });

  await test('关闭-重开可逆（H8）：节点仍 connected、hidden 记录、重开恢复 17', async function () {
    assert.strictEqual(dw.SF.dock.closePanel('registers'), true, '关闭寄存器失败');
    await sleep(120);
    let snap = dw.SF.dock.getLayoutSnapshot();
    assert.strictEqual(snap.panelCount, 16, '关闭后面板数不对：' + snap.panelCount);
    assert.strictEqual(JSON.stringify(snap.hidden), JSON.stringify(['registers']), 'hidden 记录不对：' + JSON.stringify(snap.hidden));
    const node = dw.document.getElementById('registers-panel');
    assert.ok(node && node.isConnected, '关闭后的面板节点被销毁/脱离文档（应留在 #dock-hold）');
    assert.strictEqual(dw.SF.dock.openPanel('registers'), true, '重开寄存器失败');
    await sleep(120);
    snap = dw.SF.dock.getLayoutSnapshot();
    assert.strictEqual(snap.panelCount, 17, '重开后面板数不是 17：' + snap.panelCount);
    assert.strictEqual(JSON.stringify(snap.hidden), '[]', 'hidden 未清空：' + JSON.stringify(snap.hidden));
    assert.ok(dw.document.getElementById('registers-panel').closest('.dock-host'), '重开后面板未回到 dock 宿主');
  });

  await test('工具条在 #tabbar 槽位内，含面板/预设/重置/最大化/浮动/退出（F-09）', function () {
    const tools = dw.document.getElementById('dock-tools');
    assert.ok(tools, '缺少 #dock-tools');
    assert.ok(!tools.classList.contains('hidden'), '#dock-tools 在停靠态被隐藏');
    assert.strictEqual(tools.parentNode.id, 'tabbar', '#dock-tools 不在 #tabbar 内');
    ['dock-menu-panels', 'dock-menu-presets', 'dock-tools-reset', 'dock-tools-max', 'dock-float'].forEach((id) => {
      assert.ok(tools.querySelector('#' + id), '工具条缺少 ' + id);
    });
    /* v1.29.3 取消经典布局：退出停靠布局按钮必须不存在 */
    assert.strictEqual(tools.querySelector('#dock-exit'), null, '仍有退出停靠布局按钮');
    assert.ok(!dw.document.querySelector('#dock-root > .dock-exit'), '仍有 fixed 覆盖式退出按钮');
  });

  await test('面板菜单 17 项（含编辑区）、预设菜单 6 项（当前项勾选）', async function () {
    /* 先重置，确保预设回到 writing（关闭/重开面板会把预设标记为 custom，这是 B.4 的预期行为） */
    dw.SF.dock.resetLayout({ silent: true });
    await sleep(250);
    const panelsBtn = dw.document.getElementById('dock-menu-panels');
    panelsBtn.dispatchEvent(new dw.MouseEvent('click', { bubbles: true }));
    const items = dw.document.querySelectorAll('#dock-menu-panels-pop [role="menuitemcheckbox"]');
    assert.strictEqual(items.length, 17, '面板菜单项不是 17：' + items.length);
    const editorItem = dw.document.querySelector('#dock-menu-panels-pop [data-panel-id="editor"]');
    assert.ok(editorItem && !editorItem.disabled, '编辑区菜单项应可开关（可关闭）');
    const checked = dw.document.querySelectorAll('#dock-menu-panels-pop [aria-checked="true"]');
    assert.strictEqual(checked.length, 17, '菜单勾选态不对：' + checked.length);
    const presetsBtn = dw.document.getElementById('dock-menu-presets');
    presetsBtn.dispatchEvent(new dw.MouseEvent('click', { bubbles: true }));
    const presets = dw.document.querySelectorAll('#dock-menu-presets-pop [role="menuitemradio"]');
    assert.strictEqual(presets.length, 6, '预设菜单项不是 6：' + presets.length);
    const active = dw.document.querySelectorAll('#dock-menu-presets-pop [aria-checked="true"]');
    assert.strictEqual(active.length, 1, '预设当前项标记不对：' + active.length);
    assert.strictEqual(active[0].getAttribute('data-preset'), 'writing', '当前预设不是 writing：' + active[0].getAttribute('data-preset'));
    dw.document.dispatchEvent(new dw.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  await test('预设切换（校对/编码）保持 17 面板且移动指定面板（B.4）', async function () {
    assert.strictEqual(dw.SF.dock.applyPreset('proof'), true, '切换到校对失败');
    await sleep(150);
    let snap = dw.SF.dock.getLayoutSnapshot();
    assert.strictEqual(snap.preset, 'proof', '预设未记录');
    assert.strictEqual(snap.panelCount, 17, '校对预设丢了面板：' + snap.panelCount);
    const flat = snap.groups.map((g) => g.panels.join('+')).join('|');
    assert.ok(/annot/.test(flat), '校对预设丢标注');
    const annotGroup = snap.groups.filter((g) => g.panels.indexOf('annot') >= 0)[0];
    assert.ok(annotGroup && annotGroup.panels.indexOf('terms') >= 0, '标注未移动到数据组：' + flat);
    assert.strictEqual(dw.SF.dock.applyPreset('coding'), true, '切换到编码失败');
    await sleep(150);
    snap = dw.SF.dock.getLayoutSnapshot();
    assert.strictEqual(snap.panelCount, 17, '编码预设丢了面板：' + snap.panelCount);
    const gitGroup = snap.groups.filter((g) => g.panels.indexOf('git') >= 0)[0];
    assert.ok(gitGroup && gitGroup.panels.indexOf('calc') >= 0, 'Git 未移动到工具组：' + snap.groups.map((g) => g.panels.join('+')).join('|'));
    assert.strictEqual(dw.SF.dock.resetLayout({ silent: true }), true, '重置布局失败');
    await sleep(150);
  });

  await test('媒体态下切换/重建预设布局不抹掉 #workspace 的 hidden，#viewer-pane 保持可见', async function () {
    const ws = dw.document.getElementById('workspace');
    const vp = dw.document.getElementById('viewer-pane');
    assert.ok(ws && vp, '缺少 #workspace / #viewer-pane');
    /* 模拟打开 PDF 后 app.js viewChrome() 的媒体态：#workspace 隐藏、#viewer-pane 显示 */
    ws.classList.add('hidden');
    vp.classList.remove('hidden');
    try {
      assert.strictEqual(dw.SF.dock.applyPreset('coding'), true, '切换到编码预设失败');
      await sleep(150);
      assert.ok(ws.classList.contains('hidden'), '布局重建后 #workspace 的 hidden 被抹掉（Markdown 编辑区会与 PDF 叠挤）');
      assert.ok(!vp.classList.contains('hidden'), '布局重建后 #viewer-pane 被隐藏');
      assert.strictEqual(dw.SF.dock.getLayoutSnapshot().panelCount, 17, '预设重建后丢了面板');
    } finally {
      ws.classList.remove('hidden');
      vp.classList.add('hidden');
      dw.SF.dock.applyPreset('writing');
      await sleep(150);
    }
  });

  await test('面板移入编辑区组后标签条出现（黑屏根因），移出后单编辑区恢复隐藏', async function () {
    const api = dw.SF.dock._api();
    const editorPanel = api.panels.filter((p) => p.id === 'editor')[0];
    assert.ok(editorPanel, '找不到编辑区面板');
    const editorGroup = editorPanel.group || (editorPanel.api && editorPanel.api.group);
    assert.ok(editorGroup && editorGroup.header, '编辑区组缺少 header');
    assert.strictEqual(JSON.stringify(Array.from(editorGroup.panels, (p) => p.id)), JSON.stringify(['editor']), '初始编辑区组应只含编辑区');
    assert.strictEqual(editorGroup.header.hidden, true, '单编辑区时标签条应隐藏');
    let term = api.panels.filter((p) => p.id === 'terminal')[0];
    if (!term) {
      assert.strictEqual(dw.SF.dock.openPanel('terminal'), true, '打开终端面板失败');
      await sleep(120);
      term = api.panels.filter((p) => p.id === 'terminal')[0];
    }
    assert.ok(term, '找不到终端面板');
    const termGroup = term.group || (term.api && term.api.group);
    if (termGroup === editorGroup) {
      /* 终端若和编辑区分在同一组，先移到别的组，保证初始态是「编辑区组只有编辑区」 */
      const target = api.groups.filter((g) => g.id !== editorGroup.id)[0];
      assert.ok(target, '找不到可用于安放终端的其它组');
      term.api.moveTo({ group: target, position: 'center' });
      await sleep(120);
    }
    term.api.moveTo({ group: editorGroup, position: 'center' });
    await sleep(150);
    assert.strictEqual(editorGroup.panels.length, 2, '终端未并入编辑区组');
    assert.strictEqual(editorGroup.header.hidden, false, '拖入其他面板后编辑区标签条仍隐藏（会整块黑屏且无法切回）');
    const otherGroup = api.groups.filter((g) => g.id !== editorGroup.id)[0];
    assert.ok(otherGroup, '找不到终端移出目标组');
    term.api.moveTo({ group: otherGroup, position: 'center' });
    await sleep(150);
    assert.strictEqual(JSON.stringify(Array.from(editorGroup.panels, (p) => p.id)), JSON.stringify(['editor']), '终端未移出编辑区组');
    assert.strictEqual(editorGroup.header.hidden, true, '恢复单编辑区后标签条未重新隐藏');
  });

  await test('浮动当前面板 → 有浮动组；重置布局后浮动组清空、17 面板回到 6 组', async function () {
    const api = dw.SF.dock._api();
    const kb = api.panels.filter((p) => p.id === 'kb')[0];
    kb.api.setActive();
    await sleep(60);
    const floatBtn = dw.document.getElementById('dock-float');
    floatBtn.dispatchEvent(new dw.MouseEvent('click', { bubbles: true }));
    await sleep(150);
    let snap = dw.SF.dock.getLayoutSnapshot();
    assert.strictEqual(snap.floats.length, 1, '浮动组未创建：' + JSON.stringify(snap.floats));
    assert.ok(dw.document.querySelector('.dv-resize-container'), '缺少浮动容器 .dv-resize-container');
    assert.strictEqual(dw.SF.dock.resetLayout({ silent: true }), true, '重置布局失败');
    await sleep(200);
    snap = dw.SF.dock.getLayoutSnapshot();
    assert.strictEqual(snap.floats.length, 0, '重置后仍有浮动组：' + snap.floats.length);
    assert.strictEqual(snap.groups.length, 6, '重置后组数不是 6：' + snap.groups.length);
    assert.strictEqual(snap.panelCount, 17, '重置后面板数不是 17：' + snap.panelCount);
    assert.strictEqual(JSON.stringify(snap.hidden), '[]', '重置后仍有隐藏面板：' + JSON.stringify(snap.hidden));
  });

  /* ---------- 3) 退出停靠：完整还原 ---------- */
  console.log('\n== 仅面板布局 ==');
  await test('旧入口彻底移除，旧快捷键不再切换布局或修改视图', function () {
    const dock = dw.SF.dock;
    assert.strictEqual(dock.disable, undefined);
    assert.strictEqual(dock.toggle, undefined);
    assert.strictEqual(dw.document.querySelector('#sidebar,#rightbar,#activitybar,#classic-actions,#rb-panel-host,#side-body,#sb-toggle,#rb-toggle,#dock-toggle,#sb-resize,#rb-resize'), null);
    const before = dw.document.getElementById('dock-root');
    dw.document.dispatchEvent(new dw.KeyboardEvent('keydown', {key:'0',ctrlKey:true,altKey:true,bubbles:true}));
    assert.strictEqual(dw.document.getElementById('dock-root'), before);
    assert.strictEqual(dw.document.querySelectorAll('#dock-root').length, 1);
    assert.strictEqual(dw.document.querySelectorAll('#dock-hold').length, 1);
    assert.ok(dock.isActive());
    assert.strictEqual(dock.revealPanel('__proto__'), false);
    assert.strictEqual(dock.revealPanel('constructor'), false);
  });

  await test('关闭后重新定位复用原节点，编辑区连同标签、PDF 和画布一起移动', async function () {
    const d = dw.document, dock = dw.SF.dock;
    const before = panelIds().map(id=>d.getElementById(id));
    for (const [id,node] of [['editor','workspace'],['remote','remote-panel'],['agent','agent-panel'],['terminal','terminal-panel']]) {
      const el=d.getElementById(node);
      assert(dock.closePanel(id),id);
      assert(!dock.isPanelOpen(id));
      assert(!dock.isPanelVisible(id));
      assert(el.isConnected && el.closest('#dock-hold'),id);
      assert(dock.revealPanel(id),id);
      assert(dock.isPanelOpen(id));
      assert(dock.isPanelVisible(id),id);
      assert(el.closest('.dock-host-'+id));
      assert.strictEqual(d.getElementById(node),el);
    }
    const group = d.querySelector('.dock-host-editor .dock-pane-body');
    for (const id of ['editor-tabstrip','workspace','viewer-pane','drawio-pane','circuit-pane']) {
      assert.strictEqual(d.getElementById(id).parentNode,group,id);
    }
    assert.strictEqual(group.firstElementChild.id,'editor-tabstrip');
    panelIds().forEach((id,i)=>assert.strictEqual(d.getElementById(id),before[i],id));
    assert.strictEqual(d.querySelectorAll('.dock-host').length,17);
    assert.ok(d.getElementById('remote-list'));
  });

  await test('只剩一个面板也能恢复，工作区快照优先于旧活动项', async function () {
    const dock=dw.SF.dock;
    for (const panel of dock.panelList()) if (panel.id!=='editor') dock.closePanel(panel.id);
    assert.strictEqual(dock.getLayoutSnapshot().panelCount,1);
    dw.dispatchEvent(new dw.Event('beforeunload'));
    const seedLayout=dw.localStorage.getItem(LAYOUT_KEY);
    assert.strictEqual(JSON.parse(seedLayout).hidden.length,16);
    const restore=boot({dock:true,legacy:true,seedLayout});
    try {
      const one=await ready(restore);
      assert.strictEqual(one.SF.dock.getLayoutSnapshot().panelCount,1);
      assert(one.SF.dock.isPanelVisible('editor'));
      assert(!one.SF.dock.isPanelOpen('hdl'));
      assert(one.SF.dock.revealPanel('hdl'));
      assert(one.SF.dock.isPanelVisible('hdl'));
      assert.strictEqual(one.SF.dock.getLayoutSnapshot().panelCount,2);
    } finally { restore.window.close(); }
    dock.resetLayout({silent:true});
  });
  dw.close();

  /* ---------- 4) 脏数据：v7 缺面板 / 损坏 JSON ---------- */
  console.log('\n== 脏数据恢复 ==');
  const captured = boot({ dock: true });
  await ready(captured, 900);
  const cw = captured.window;
  cw.SF.dock.closePanel('registers');
  cw.SF.dock.closePanel('refs');
  await sleep(120);
  const savedWithHidden = cw.localStorage.getItem(LAYOUT_KEY);
  const savedRec = JSON.parse(savedWithHidden);
  assert.deepStrictEqual(savedRec.hidden.slice().sort(), ['refs', 'registers'], '关闭态未写入 hidden：' + JSON.stringify(savedRec.hidden));
  const missingSeed = JSON.stringify(Object.assign({}, savedRec, { hidden: [] }));
  cw.close();

  const repaired = boot({ dock: true, seedLayout: missingSeed });
  await ready(repaired, 900);
  const rw = repaired.window;
  await test('v7 缺 2 面板但 hidden 为空 → 补齐面板，保留其余布局（不整包丢弃）', function () {
    const snap = rw.SF.dock.getLayoutSnapshot();
    assert.strictEqual(snap.panelCount, 17, '缺面板未补齐：' + snap.panelCount);
    ['registers', 'refs'].forEach((id) => {
      assert.ok(snap.panels.indexOf(id) >= 0, '缺面板未补回：' + id);
      const node = rw.document.getElementById(id === 'registers' ? 'registers-panel' : 'refs-panel');
      assert.ok(node && node.closest('.dock-host'), id + ' 未回到 dock 宿主');
    });
    assert.strictEqual(JSON.stringify(snap.hidden), '[]', '补齐后面板不应仍记为关闭：' + JSON.stringify(snap.hidden));
  });

  await test('v7 关闭态持久化：重载后保持关闭（hidden 生效）', async function () {
    assert.strictEqual(rw.SF.dock.closePanel('annex'), true, '关闭附录失败');
    await sleep(150);
    assert.strictEqual(rw.localStorage.getItem(LEGACY_KEY),missingSeed,'升级时覆盖了 v7 原始记录');
    const rec = JSON.parse(rw.localStorage.getItem(LAYOUT_KEY));
    assert.ok(rec.hidden.indexOf('annex') >= 0, '关闭态未持久化：' + JSON.stringify(rec.hidden));
    assert.strictEqual(rw.SF.dock.resetLayout({ silent: true }), true, '重置失败');
    await sleep(120);
  });
  rw.close();

  const corrupt = boot({ dock: true, seedLayout: '{broken json' });
  await ready(corrupt, 900);
  await test('损坏 JSON：备份到 .bak 并载入默认布局', function () {
    const w = corrupt.window;
    assert.ok(w.SF.dock.isActive(), '损坏布局后未开启');
    assert.strictEqual(w.SF.dock.getLayoutSnapshot().panelCount, 17, '未载入默认布局');
    assert.strictEqual(w.localStorage.getItem('sf-desk-dock-layout.bak'), '{broken json', '损坏数据未备份');
  });
  corrupt.window.close();

  console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('FATAL', err && err.stack ? err.stack : err);
  process.exit(1);
});
