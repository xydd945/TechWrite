/* DigWriter UI 打磨验收 —— 共用 jsdom 启动器（真实 ui/index.html + 全部脚本 + 假 Tauri 后端）
 * 用法：const boot = require('./lib-ui-boot'); const app = boot({dock:true, invokeLog:[]});
 * 只读 ui/；不修改产品代码。 */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const UI = path.join(ROOT, 'ui');
const WORKSPACE = 'C:/fake/ws';
const DOC = [
  '# 综合验收文档',
  '',
  '段落里包含 **粗体**、`行内代码` 和 [链接](https://example.com)。',
  '',
  '## 第二节',
  '',
  '| 项目 | 值 |',
  '| --- | --- |',
  '| VDD | 1.8 |',
  '',
  '![图](pic.png)',
  ''
].join('\n');
const TREE = [{ name: 'guide.md', path: WORKSPACE + '/guide.md', isDir: false, size: 256, mtime: 1700000000 }];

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
        const file = path.join(UI, decodeURIComponent(parsed.pathname));
        if (fs.existsSync(file)) return Promise.resolve(fs.readFileSync(file));
      }
    } catch (err) { /* ignore */ }
    return Promise.resolve(Buffer.from(''));
  }
}

module.exports = function boot(opts) {
  opts = opts || {};
  const state = { errors: [], cmds: [], setTitleCalls: [], window: null, dom: null };
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  function fakeInvoke(cmd, args) {
    state.cmds.push({ cmd, args });
    switch (cmd) {
      case 'set_workspace': return Promise.resolve(args && args.path);
      case 'workspace_root': return Promise.resolve(WORKSPACE);
      case 'list_dir': return Promise.resolve(TREE);
      case 'read_doc': return Promise.resolve(DOC);
      case 'app_version': return Promise.resolve('1.28.1');
      case 'profile_get': return Promise.resolve({});
      case 'ssh_profile_list': case 'refs_list': case 'refs_libraries': return Promise.resolve([]);
      case 'git_repo_info': return Promise.resolve({ isRepo: false });
      case 'write_doc': return Promise.resolve(args && args.path);
      case 'write_text_file': return Promise.resolve(args && args.path);
      case 'set_window_title': return Promise.resolve(null);
      default: return Promise.resolve(null);
    }
  }
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (err) => state.errors.push('jsdomError: ' + String((err && err.message) || err)));
  virtualConsole.on('error', (...args) => state.errors.push('console.error: ' + args.map(String).join(' ')));
  state.dom = new JSDOM(html, {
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
        dialog: { open: () => Promise.resolve(null), save: () => Promise.resolve(null) },
        window: {
          getCurrentWindow: () => ({
            setTitle: (t) => { state.setTitleCalls.push(String(t)); return Promise.resolve(); },
            isMaximized: () => Promise.resolve(false)
          })
        }
      };
      window.HTMLCanvasElement.prototype.getContext = function () { return fakeCtx(); };
      window.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve('') });
      window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      window.Element.prototype.scrollIntoView = function () {};
      window.addEventListener('error', (e) => state.errors.push('window.onerror: ' + e.message));
      try {
        window.localStorage.setItem('sf-desk-dock-enabled', opts.dock ? '1' : '0');
        // Existing suites target a saved six-group workspace.
        if(!opts.contentDesk)window.localStorage.setItem('sf-desk-workbench-mode','panels');
        window.localStorage.removeItem('sf-desk-dock-layout');
      } catch (err) { /* ignore */ }
    }
  });
  state.window = state.dom.window;
  state.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  state.waitFor = async function (fn, ms) {
    const end = Date.now() + (ms || 8000);
    while (Date.now() < end) {
      try { if (fn()) return true; } catch (e) { /* ignore */ }
      await state.sleep(100);
    }
    return false;
  };
  state.click = function (el) {
    if (!el) return false;
    ['pointerdown', 'pointerup', 'click'].forEach((type) => {
      let ev;
      try {
        ev = type === 'click' ? new state.window.MouseEvent(type, { bubbles: true })
          : new state.window.PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true });
      } catch (err) { ev = new state.window.MouseEvent(type, { bubbles: true }); }
      el.dispatchEvent(ev);
    });
    return true;
  };
  state.byText = function (sel, text) {
    const list = Array.prototype.slice.call(state.window.document.querySelectorAll(sel));
    return list.filter((n) => (n.textContent || '').trim().indexOf(text) >= 0)[0] || null;
  };
  return state;
};
