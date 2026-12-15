#!/usr/bin/env node
/* 面板图片背景回归：预设资源、设置界面、配置归一化、预览/保存/取消、图片选择。
   用法：node tools/test-panel-bg.js（jsdom） */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
const apiJs = fs.readFileSync(path.join(root, 'ui/js/api.js'), 'utf8');
const moduleJs = fs.readFileSync(path.join(root, 'ui/js/panel-bg.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ui/css/panel-bg.css'), 'utf8');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
const patternsDir = path.join(root, 'ui/assets/panel-patterns');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + (err && err.stack ? err.stack : err));
  }
}

function makeEnv(options) {
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window;
  const toasts = [];
  w.SF = {
    api: {
      convertFileSrc: function (p) { return 'asset://' + String(p).replace(/\\/g, '/'); }
    },
    toast: function (m) { toasts.push(m); }
  };
  if (options && options.dock) w.SF.dock = options.dock;
  w.eval(moduleJs);
  const doc = w.document;
  const hosts = {};
  ['files', 'editor', 'terminal'].forEach(function (id) {
    const host = doc.createElement('div');
    host.className = 'dock-host dock-pane dock-host-' + id;
    host.setAttribute('data-panel-id', id);
    const body = doc.createElement('div');
    body.className = 'dock-pane-body';
    host.appendChild(body);
    doc.body.appendChild(host);
    hosts[id] = host;
  });
  return { dom, w, doc, toasts, SF: w.SF, hosts };
}

async function main() {
  await test('index 引入面板背景样式和脚本，设置分区与控件齐全', function () {
    assert.ok(html.indexOf('css/panel-bg.css') >= 0, '缺少 panel-bg.css 链接');
    assert.ok(html.indexOf('css/panel-bg.css') < html.indexOf('</head>'), 'panel-bg.css 应在 head 内');
    assert.ok(html.indexOf('js/panel-bg.js') > html.indexOf('js/api.js'), 'panel-bg.js 应在 api.js 之后');
    assert.ok(html.indexOf('js/panel-bg.js') < html.indexOf('js/app.js'), 'panel-bg.js 应在 app.js 之前');
    const ids = ['settings-panel-bg-section', 'panel-bg-scope', 'panel-bg-presets',
      'panel-bg-opacity', 'panel-bg-opacity-val', 'panel-bg-image-path',
      'panel-bg-image-pick', 'panel-bg-image-apply', 'panel-bg-clear'];
    ids.forEach(function (id) { assert.ok(html.indexOf('id="' + id + '"') >= 0, '缺少控件 #' + id); });
    assert.ok(/面板图片背景/.test(html), '缺少设置标题');
  });

  await test('预设目录、SVG 管线与 CSS 规则一一对应（>=8 个高清矢量纹理）', function () {
    const env = makeEnv();
    const presets = env.SF.panelBg.PRESETS;
    assert.ok(Array.isArray(presets) && presets.length >= 8, '预设数量不足：' + presets.length);
    const ids = new Set();
    presets.forEach(function (p) {
      assert.ok(p.id && !ids.has(p.id), '重复/空预设 id：' + p.id);
      ids.add(p.id);
      assert.ok(p.name, '缺少中文名：' + p.id);
      const file = path.join(root, 'ui', p.file);
      assert.ok(fs.existsSync(file), '缺少预设文件：' + p.file);
      const svg = fs.readFileSync(file, 'utf8');
      assert.ok(/viewBox="[^"]+"/.test(svg), p.id + ' 缺少 viewBox');
      assert.ok(/<svg[^>]*width="\d+(\.\d+)?"[^>]*height="\d+(\.\d+)?"/.test(svg), p.id + ' 缺少可缩放尺寸');
      assert.ok(/<(path|circle|rect|ellipse|polygon|polyline)\b/.test(svg), p.id + ' 缺少图形内容');
      assert.ok(css.indexOf('data-sf-preset="' + p.id + '"') >= 0, 'CSS 缺少预设规则：' + p.id);
      assert.ok(css.indexOf('../assets/panel-patterns/' + p.id + '.svg') >= 0, 'CSS 缺少预设路径：' + p.id);
    });
    assert.ok(css.indexOf('mask-image: var(--sf-panel-bg-image)') >= 0, '缺少 mask 纹理实现');
    assert.ok(/@media print/.test(css), '缺少打印隐藏规则');
    assert.ok(css.indexOf('opacity: var(--sf-panel-bg-opacity') >= 0, '缺少透明度变量');
  });

  await test('normalize 处理默认值、范围、互斥与危险 URL', function () {
    const SF = makeEnv().SF;
    const n = SF.panelBg.normalize;
    assert.deepStrictEqual(JSON.parse(JSON.stringify(n(null))), { scope: 'all', preset: '', image: '', opacity: 0.14 });
    assert.strictEqual(n({ opacity: 99 }).opacity, 0.5);
    assert.strictEqual(n({ opacity: 0.01 }).opacity, 0.04);
    assert.strictEqual(n({ opacity: 1 }).opacity, 0.5);
    assert.strictEqual(n({ opacity: 14 }).opacity, 0.14);
    assert.strictEqual(n({ preset: 'grid', image: 'C:/x.png' }).preset, 'grid');
    assert.strictEqual(n({ preset: 'grid', image: 'C:/x.png' }).image, '');
    assert.strictEqual(n({ preset: 'no-such' }).preset, '');
    assert.strictEqual(n({ image: 'javascript:alert(1)' }).image, '');
    assert.strictEqual(n({ image: 'file:///etc/passwd' }).image, '');
    assert.strictEqual(n({ scope: 'bad scope!' }).scope, 'all');
  });

  await test('全局面板预设应用、单面板作用域与清除', function () {
    const env = makeEnv();
    const SF = env.SF;
    SF.panelBg.refresh();
    SF.panelBg.applyConfig({ preset: 'grid', opacity: 0.2 });
    Object.keys(env.hosts).forEach(function (id) {
      const h = env.hosts[id];
      assert.ok(h.classList.contains('sf-panel-bg'), id + ' 缺少 sf-panel-bg');
      assert.strictEqual(h.getAttribute('data-sf-bg-kind'), 'preset');
      assert.strictEqual(h.getAttribute('data-sf-preset'), 'grid');
      assert.strictEqual(h.style.getPropertyValue('--sf-panel-bg-opacity'), '0.2');
    });
    SF.panelBg.applyConfig({ scope: 'editor', preset: 'hex' });
    assert.ok(env.hosts.editor.classList.contains('sf-panel-bg'));
    assert.strictEqual(env.hosts.editor.getAttribute('data-sf-preset'), 'hex');
    assert.ok(!env.hosts.files.classList.contains('sf-panel-bg'), '非作用面板应清除背景');
    assert.ok(!env.hosts.terminal.classList.contains('sf-panel-bg'));
    SF.panelBg.applyConfig({ scope: 'all', image: 'C:\\pics\\bg.png', opacity: 0.3 });
    const h = env.hosts.files;
    assert.strictEqual(h.getAttribute('data-sf-bg-kind'), 'image');
    assert.ok(h.style.getPropertyValue('--sf-panel-bg-image').indexOf('asset://C:/pics/bg.png') >= 0,
      '自定义图片应经过 convertFileSrc：' + h.style.getPropertyValue('--sf-panel-bg-image'));
    assert.strictEqual(h.style.getPropertyValue('--sf-panel-bg-size'), 'cover');
    assert.strictEqual(h.style.getPropertyValue('--sf-panel-bg-repeat'), 'no-repeat');
    assert.ok(!h.hasAttribute('data-sf-preset'));
    SF.panelBg.applyConfig({});
    Object.keys(env.hosts).forEach(function (id) {
      const host = env.hosts[id];
      assert.ok(!host.classList.contains('sf-panel-bg'));
      assert.ok(!host.hasAttribute('data-sf-bg-kind'));
      assert.strictEqual(host.style.getPropertyValue('--sf-panel-bg-image'), '');
    });
  });

  await test('设置预览、保存与取消回滚（localStorage 持久化）', function () {
    const env = makeEnv();
    const SF = env.SF;
    const doc = env.doc;
    SF.panelBg.refresh();
    SF.panelBg.syncSettings();
    const gallery = doc.getElementById('panel-bg-presets');
    const buttons = gallery.querySelectorAll('button[data-preset]');
    assert.strictEqual(buttons.length, SF.panelBg.PRESETS.length + 1, '预设画廊按钮数不对');
    const thumb = gallery.querySelector('button[data-preset="grid"] .panel-bg-thumb');
    assert.ok(thumb && thumb.style.getPropertyValue('--sf-thumb').indexOf('../assets/panel-patterns/grid.svg') >= 0,
      '缩略图路径应相对于 /css/ 解析');
    assert.ok(doc.getElementById('panel-bg-scope').querySelectorAll('option').length >= 18, '面板作用域选项不全');
    assert.strictEqual(SF.panelBg.isSettingsOpen(), true);
    assert.strictEqual(SF.panelBg.saveFromSettings(), true);
    assert.strictEqual(JSON.parse(env.w.localStorage.getItem(SF.panelBg.KEY)).preset, '');
    // 点击预设按钮（预览，不写存储）
    const dotsBtn = gallery.querySelector('button[data-preset="dots"]');
    dotsBtn.click();
    assert.strictEqual(SF.panelBg.getDraft().preset, 'dots');
    assert.strictEqual(env.hosts.files.getAttribute('data-sf-preset'), 'dots');
    assert.strictEqual(JSON.parse(env.w.localStorage.getItem(SF.panelBg.KEY)).preset, '');
    // 更改作用面板与透明度
    const scope = doc.getElementById('panel-bg-scope');
    scope.value = 'editor';
    scope.dispatchEvent(new env.w.Event('change'));
    assert.strictEqual(SF.panelBg.getDraft().scope, 'editor');
    assert.ok(env.hosts.editor.classList.contains('sf-panel-bg'));
    assert.ok(!env.hosts.files.classList.contains('sf-panel-bg'));
    const op = doc.getElementById('panel-bg-opacity');
    op.value = '30';
    op.dispatchEvent(new env.w.Event('input'));
    assert.strictEqual(SF.panelBg.getDraft().opacity, 0.3);
    assert.strictEqual(doc.getElementById('panel-bg-opacity-val').textContent, '30%');
    assert.strictEqual(SF.panelBg.saveFromSettings(), true);
    const stored = JSON.parse(env.w.localStorage.getItem(SF.panelBg.KEY));
    assert.deepStrictEqual(stored, { scope: 'editor', preset: 'dots', image: '', opacity: 0.3 });
    // 再次打开后修改并取消：恢复上次保存值
    SF.panelBg.syncSettings();
    const hexBtn = gallery.querySelector('button[data-preset="hex"]');
    hexBtn.click();
    assert.strictEqual(env.hosts.editor.getAttribute('data-sf-preset'), 'hex');
    SF.panelBg.cancelDraft();
    assert.strictEqual(SF.panelBg.isSettingsOpen(), false);
    assert.strictEqual(env.hosts.editor.getAttribute('data-sf-preset'), 'dots');
    assert.strictEqual(SF.panelBg.getSaved().preset, 'dots');
    assert.strictEqual(SF.panelBg.getSaved().scope, 'editor');
  });

  await test('自定义图片输入、清除按钮与危险路径拒绝', function () {
    const env = makeEnv();
    const SF = env.SF;
    const doc = env.doc;
    SF.panelBg.refresh();
    SF.panelBg.syncSettings();
    const input = doc.getElementById('panel-bg-image-path');
    input.value = 'C:\\wallpapers\\dark-grid.png';
    doc.getElementById('panel-bg-image-apply').click();
    assert.strictEqual(SF.panelBg.getDraft().image, 'C:\\wallpapers\\dark-grid.png');
    assert.strictEqual(SF.panelBg.getDraft().preset, '');
    const h = env.hosts.editor;
    assert.strictEqual(h.getAttribute('data-sf-bg-kind'), 'image');
    assert.ok(h.style.getPropertyValue('--sf-panel-bg-image').indexOf('asset://C:/wallpapers/dark-grid.png') >= 0);
    doc.getElementById('panel-bg-clear').click();
    assert.strictEqual(SF.panelBg.getDraft().image, '');
    assert.ok(!h.classList.contains('sf-panel-bg'));
    input.value = 'javascript:alert(1)';
    doc.getElementById('panel-bg-image-apply').click();
    assert.strictEqual(SF.panelBg.getDraft().image, '');
    assert.ok(env.toasts.some(function (m) { return /请填写图片路径/.test(m); }), '危险路径应提示且不应用');
  });

  await test('选择图片按钮调用 pick_image 命令并应用返回路径', async function () {
    const env = makeEnv();
    const SF = env.SF;
    const doc = env.doc;
    let called = 0;
    SF.api.pickImage = function () {
      called += 1;
      return Promise.resolve('D:\\images\\texture.jpg');
    };
    SF.panelBg.refresh();
    SF.panelBg.syncSettings();
    doc.getElementById('panel-bg-image-pick').click();
    assert.strictEqual(called, 1);
    await Promise.resolve();
    await new Promise(function (resolve) { setTimeout(resolve, 0); });
    assert.strictEqual(doc.getElementById('panel-bg-image-path').value, 'D:\\images\\texture.jpg');
    assert.strictEqual(SF.panelBg.getDraft().image, 'D:\\images\\texture.jpg');
    assert.ok(env.hosts.editor.classList.contains('sf-panel-bg'));
  });

  await test('新建面板宿主后自动套用已保存背景（MutationObserver）', async function () {
    const dom2 = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
    const w2 = dom2.window;
    w2.localStorage.setItem('sf-desk-panel-bg', JSON.stringify({ scope: 'all', preset: 'grid', image: '', opacity: 0.14 }));
    w2.SF = { api: { convertFileSrc: function (p) { return 'asset://' + p; } }, toast: function () {} };
    w2.eval(moduleJs);
    const host = w2.document.createElement('div');
    host.className = 'dock-host dock-pane';
    host.setAttribute('data-panel-id', 'git');
    w2.document.body.appendChild(host);
    await new Promise(function (resolve) { setTimeout(resolve, 60); });
    assert.ok(host.classList.contains('sf-panel-bg'), '新面板宿主应自动获得背景类');
    assert.strictEqual(host.getAttribute('data-sf-preset'), 'grid');
  });

  await test('app.js / api.js / Rust 接线检查', function () {
    assert.ok(app.indexOf('SF.panelBg.refresh()') >= 0, 'boot 缺少 SF.panelBg.refresh()');
    assert.ok(app.indexOf('SF.panelBg.syncSettings()') >= 0, 'openSettings 缺少 SF.panelBg.syncSettings()');
    assert.ok(app.indexOf('SF.panelBg.saveFromSettings()') >= 0, 'saveSettings 缺少 SF.panelBg.saveFromSettings()');
    assert.ok(app.indexOf('SF.panelBg.cancelDraft()') >= 0, 'closeSettings 缺少 SF.panelBg.cancelDraft()');
    assert.ok(/pickImage:\s*function\s*\(\)\s*\{\s*return invoke\('pick_image'\);\s*\}/.test(apiJs), 'api.js 缺少 pickImage');
    assert.ok(/fn pick_image\(app: tauri::AppHandle\) -> Option<String>/.test(rust), 'Rust 缺少 pick_image 命令');
    assert.ok(/\.add_filter\("图片",\s*&\["png", "jpg", "jpeg", "webp", "bmp", "gif", "svg"\]\)/.test(rust), 'Rust 缺少图片过滤器');
    assert.ok(/pick_folder,\s*pick_image,/.test(rust), 'Rust generate_handler 缺少 pick_image 注册');
  });

  console.log('PASS=' + passed + ' FAIL=' + failed);
  process.exit(failed ? 1 : 0);
}

main().catch(function (err) {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
