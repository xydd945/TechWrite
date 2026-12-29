#!/usr/bin/env node
/* 工作区背景板回归：背景板根层、芯片版图/纹理预设、虚化、每面板透明度、设置界面存取、预览/保存/取消、自定义图片。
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
  const doc = w.document;
  const toasts = [];
  w.SF = {
    api: {
      convertFileSrc: function (p) { return 'asset://' + String(p).replace(/\\/g, '/'); }
    },
    toast: function (m) { toasts.push(m); }
  };
  if (options && options.dock) w.SF.dock = options.dock;
  const rootEl = doc.createElement('div');
  rootEl.id = 'dock-root';
  rootEl.className = 'dock-root';
  doc.body.appendChild(rootEl);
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
  w.eval(moduleJs);
  return { dom, w, doc, toasts, SF: w.SF, hosts, root: rootEl };
}

async function main() {
  await test('反复激活宿主不重置背景或触发相同属性写入', async function () {
    const {dom, w, doc, SF, hosts, root} = makeEnv();
    await new Promise(resolve=>setTimeout(resolve,10));
    const cfg = {preset:'graph', opacity:0.45, panels:{editor:0.2}};
    SF.panelBg.applyConfig(cfg);
    const records = new w.MutationObserver(()=>{});
    [doc.body,root,...Object.values(hosts)].forEach(node=>records.observe(node,{attributes:true}));
    for(let i=0;i<40;i++) {
      doc.dispatchEvent(new w.CustomEvent('sf:dock-panel-shown',{detail:{id:'editor'}}));
      SF.panelBg.mount(hosts.editor);
      SF.panelBg.applyConfig(cfg);
    }
    assert.strictEqual(records.takeRecords().length,0,'重复写回会导致背景闪烁');
    const host = doc.createElement('div');
    host.className='dock-host dock-pane';
    host.dataset.panelId='editor';
    SF.panelBg.mount(host);
    assert.strictEqual(host.style.getPropertyValue('--sf-panel-surface-pct'),'80%','插入文档前已具有正确面板透明度');
    SF.panelBg.applyConfig({image:'test.jpg'});
    assert.ok(!root.hasAttribute('data-sf-preset'));
    SF.panelBg.applyConfig(cfg);
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-image'),'');
    records.disconnect();
    dom.window.close();
  });
  await test('index 引入背景板样式和脚本，设置分区与控件齐全', function () {
    assert.ok(html.indexOf('css/panel-bg.css') >= 0, '缺少 panel-bg.css 链接');
    assert.ok(html.indexOf('css/panel-bg.css') < html.indexOf('</head>'), 'panel-bg.css 应在 head 内');
    assert.ok(html.indexOf('js/panel-bg.js') > html.indexOf('js/api.js'), 'panel-bg.js 应在 api.js 之后');
    assert.ok(html.indexOf('js/panel-bg.js') < html.indexOf('js/app.js'), 'panel-bg.js 应在 app.js 之前');
    const ids = ['settings-panel-bg-section', 'panel-bg-presets',
      'panel-bg-opacity', 'panel-bg-opacity-val', 'panel-bg-blur', 'panel-bg-blur-val',
      'panel-bg-image-path', 'panel-bg-image-pick', 'panel-bg-image-apply', 'panel-bg-clear',
      'panel-bg-panels', 'panel-bg-reset-panels'];
    ids.forEach(function (id) { assert.ok(html.indexOf('id="' + id + '"') >= 0, '缺少控件 #' + id); });
    assert.ok(html.indexOf('panel-bg-scope') < 0, '旧的作用面板下拉应移除');
    assert.ok(/工作区背景板/.test(html), '缺少设置标题');
    assert.ok(/id="panel-bg-opacity"[^>]*min="4"[^>]*max="85"[^>]*value="50"/.test(html), '背景浓度范围应为 4–85、默认 50');
    assert.ok(/id="panel-bg-blur"[^>]*min="0"[^>]*max="40"[^>]*value="6"/.test(html), '虚化范围应为 0–40、默认 6');
  });

  await test('预设清单：20 套 SVG 纹理 + 1 张芯片版图 + 对应 CSS 规则', function () {
    const env = makeEnv();
    const presets = env.SF.panelBg.PRESETS;
    assert.ok(Array.isArray(presets) && presets.length >= 21, '预设数量不足：' + presets.length);
    const ids = new Set();
    const patterns = presets.filter(function (p) { return p.kind === 'pattern'; });
    const photos = presets.filter(function (p) { return p.kind === 'photo'; });
    assert.ok(patterns.length >= 20, '纹理预设应至少 20 套：' + patterns.length);
    assert.ok(photos.length >= 1 && photos.some(function (p) { return p.id === 'fpga-die'; }), '缺少芯片版图图片预设');
    presets.forEach(function (p) {
      assert.ok(p.id && !ids.has(p.id), '重复/空预设 id：' + p.id);
      ids.add(p.id);
      assert.ok(p.name, '缺少中文名：' + p.id);
      const file = path.join(root, 'ui', p.file);
      assert.ok(fs.existsSync(file), '缺少预设文件：' + p.file);
      assert.ok(css.indexOf('data-sf-preset="' + p.id + '"') >= 0, 'CSS 缺少预设规则：' + p.id);
      if (p.kind === 'pattern') {
        assert.ok(p.file.indexOf('assets/panel-patterns/') === 0, '纹理路径应在 assets/panel-patterns：' + p.file);
        const svg = fs.readFileSync(file, 'utf8');
        assert.ok(/viewBox="[^"]+"/.test(svg), p.id + ' 缺少 viewBox');
        assert.ok(/<svg[^>]*width="\d+(\.\d+)?"[^>]*height="\d+(\.\d+)?"/.test(svg), p.id + ' 缺少可缩放尺寸');
        assert.ok(/<(path|circle|rect|ellipse|polygon|polyline|line)\b/.test(svg), p.id + ' 缺少图形内容');
        assert.ok(css.indexOf('../' + p.file) >= 0, 'CSS 缺少预设路径：' + p.file);
      } else {
        assert.ok(p.kind === 'photo', '未知预设类型：' + p.kind);
        const stat = fs.statSync(file);
        assert.ok(stat.size > 50000, '图片预设过小，疑似占位：' + p.file);
        assert.ok(css.indexOf('../' + p.file) >= 0, 'CSS 缺少图片预设路径：' + p.file);
      }
    });
    assert.ok(css.indexOf('#dock-root.sf-dock-bg::before') >= 0, '缺少背景板根层 ::before');
    assert.ok(css.indexOf('mask-image: var(--sf-bg-image)') >= 0, '缺少纹理 mask 实现');
    assert.ok(css.indexOf('filter: blur(var(--sf-bg-blur') >= 0, '缺少背景虚化');
    assert.ok(css.indexOf('color-mix(in srgb, var(--paper) var(--sf-panel-surface-pct') >= 0, '缺少面板半透明表面');
    assert.ok(css.indexOf('--sf-bg-opacity') >= 0, '缺少背景浓度变量');
    assert.ok(/@media print/.test(css), '缺少打印隐藏规则');
    assert.ok(/\n\s*background-image:\s*url\("\.\.\/assets\/panel-bg\/fpga-die\.jpg"\)/.test(css), 'CSS 缺少芯片版图背景图');
  });

  await test('normalize 处理默认值、范围、互斥、面板映射与危险 URL', function () {
    const SF = makeEnv().SF;
    const n = SF.panelBg.normalize;
    assert.deepStrictEqual(JSON.parse(JSON.stringify(n(null))), {
      preset: '', image: '', opacity: 0.5, blur: 6, panelTransparency: 0.2, panels: {}
    });
    assert.strictEqual(n({ opacity: 99 }).opacity, 0.85);
    assert.strictEqual(n({ opacity: 0.01 }).opacity, 0.04);
    assert.strictEqual(n({ opacity: 1 }).opacity, 0.85);
    assert.strictEqual(n({ opacity: 14 }).opacity, 0.14);
    assert.strictEqual(n({ blur: -5 }).blur, 0);
    assert.strictEqual(n({ blur: 99 }).blur, 40);
    assert.strictEqual(n({ blur: 7.6 }).blur, 8);
    assert.strictEqual(n({ panelTransparency: 150 }).panelTransparency, 1);
    assert.strictEqual(n({ panelTransparency: -3 }).panelTransparency, 0);
    assert.strictEqual(n({ panelTransparency: 0.35 }).panelTransparency, 0.35);
    assert.strictEqual(n({ preset: 'grid', image: 'C:/x.png' }).preset, 'grid');
    assert.strictEqual(n({ preset: 'grid', image: 'C:/x.png' }).image, '');
    assert.strictEqual(n({ preset: 'no-such' }).preset, '');
    assert.strictEqual(n({ image: 'javascript:alert(1)' }).image, '');
    assert.strictEqual(n({ image: 'file:///etc/passwd' }).image, '');
    const old = n({ scope: 'editor', preset: 'grid', opacity: 0.14 });
    assert.ok(!('scope' in old), '旧的 scope 字段应被丢弃');
    assert.strictEqual(old.preset, 'grid');
    const panels = n({ panels: { files: 0.25, editor: 0.6, terminal: null, 'bad key!': 0.5, outline: 'oops' } });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(panels.panels)), { files: 0.25, editor: 0.6 });
  });

  await test('背景板根层、纹理/图片/芯片版图虚化与每面板透明度', function () {
    const env = makeEnv();
    const SF = env.SF;
    const root = env.root;
    SF.panelBg.refresh();

    SF.panelBg.applyConfig({ preset: 'grid', opacity: 0.4, blur: 20, panelTransparency: 0.2, panels: { editor: 0.6 } });
    assert.ok(root.classList.contains('sf-dock-bg'));
    assert.strictEqual(root.getAttribute('data-sf-bg-kind'), 'preset');
    assert.strictEqual(root.getAttribute('data-sf-preset'), 'grid');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-opacity'), '0.4');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-blur'), '0px', '纹理预设保持清晰');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-scale'), '1');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-image'), '');
    assert.ok(env.doc.body.classList.contains('sf-dock-bg-on'));
    assert.ok(!env.hosts.files.classList.contains('sf-panel-bg'), '面板宿主不再挂逐面板背景');
    Object.keys(env.hosts).forEach(function (id) {
      assert.ok(env.hosts[id].classList.contains('sf-panel-surface'), id + ' 缺少 sf-panel-surface');
    });
    assert.strictEqual(env.hosts.files.getAttribute('data-sf-panel-transparency'), '0.2');
    assert.strictEqual(env.hosts.files.style.getPropertyValue('--sf-panel-surface-pct'), '80%');
    assert.strictEqual(env.hosts.editor.getAttribute('data-sf-panel-transparency'), '0.6');
    assert.strictEqual(env.hosts.editor.style.getPropertyValue('--sf-panel-surface-pct'), '40%');
    assert.strictEqual(env.hosts.terminal.style.getPropertyValue('--sf-panel-surface-pct'), '80%');

    SF.panelBg.applyConfig({ preset: 'fpga-die', opacity: 0.6, blur: 10 });
    assert.strictEqual(root.getAttribute('data-sf-bg-kind'), 'photo');
    assert.strictEqual(root.getAttribute('data-sf-preset'), 'fpga-die');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-opacity'), '0.6');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-blur'), '10px');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-scale'), '1.08');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-image'), '', '图片由 CSS 规则提供，不写 inline');

    SF.panelBg.applyConfig({ image: 'C:\\pics\\bg.png', opacity: 0.3, blur: 8, panelTransparency: 0.5 });
    assert.strictEqual(root.getAttribute('data-sf-bg-kind'), 'image');
    assert.ok(!root.hasAttribute('data-sf-preset'));
    assert.ok(root.style.getPropertyValue('--sf-bg-image').indexOf('asset://C:/pics/bg.png') >= 0,
      '自定义图片应经过 convertFileSrc：' + root.style.getPropertyValue('--sf-bg-image'));
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-blur'), '8px');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-scale'), '1.064');
    assert.strictEqual(env.hosts.files.style.getPropertyValue('--sf-panel-surface-pct'), '50%');

    SF.panelBg.applyConfig({ preset: 'dots', image: 'C:\\ignored.png' });
    assert.strictEqual(root.getAttribute('data-sf-preset'), 'dots');
    assert.strictEqual(root.getAttribute('data-sf-bg-kind'), 'preset');

    SF.panelBg.applyConfig({});
    assert.ok(!root.classList.contains('sf-dock-bg'));
    assert.ok(!root.hasAttribute('data-sf-bg-kind'));
    assert.ok(!root.hasAttribute('data-sf-preset'));
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-opacity'), '');
    assert.strictEqual(root.style.getPropertyValue('--sf-bg-blur'), '');
    assert.ok(!env.doc.body.classList.contains('sf-dock-bg-on'));
    Object.keys(env.hosts).forEach(function (id) {
      const host = env.hosts[id];
      assert.ok(!host.classList.contains('sf-panel-surface'));
      assert.ok(!host.hasAttribute('data-sf-panel-transparency'));
      assert.strictEqual(host.style.getPropertyValue('--sf-panel-surface-pct'), '');
    });
  });

  await test('设置预览、保存、取消回滚与每面板透明度滑杆', function () {
    const env = makeEnv();
    const SF = env.SF;
    const doc = env.doc;
    SF.panelBg.refresh();
    SF.panelBg.syncSettings();
    assert.strictEqual(SF.panelBg.isSettingsOpen(), true);
    assert.strictEqual(SF.panelBg.saveFromSettings(), true);

    let gallery = doc.getElementById('panel-bg-presets');
    let buttons = gallery.querySelectorAll('button[data-preset]');
    assert.strictEqual(buttons.length, SF.panelBg.PRESETS.length + 1, '预设画廊按钮数不对');
    const photoImg = gallery.querySelector('button[data-preset="fpga-die"] .panel-bg-thumb-photo img');
    assert.ok(photoImg && photoImg.getAttribute('src').indexOf('assets/panel-bg/fpga-die.jpg') >= 0, '芯片版图缩略图缺失');
    const gridThumb = gallery.querySelector('button[data-preset="grid"] .panel-bg-thumb');
    assert.ok(gridThumb && gridThumb.style.getPropertyValue('--sf-thumb').indexOf('../assets/panel-patterns/grid.svg') >= 0,
      '纹理缩略图路径应相对于 /css/ 解析');
    const rows = doc.querySelectorAll('#panel-bg-panels .panel-bg-panel-row');
    assert.ok(rows.length >= 16, '面板透明度行不全：' + rows.length);
    assert.ok(doc.querySelector('#panel-bg-panels input[data-panel="files"]'));
    assert.equal(doc.querySelector('#panel-bg-panels input[data-panel="outline"]'),null);
    assert.strictEqual(doc.querySelector('#panel-bg-panels input[data-panel="editor"]').value, '20');

    gallery.querySelector('button[data-preset="fpga-die"]').click();
    assert.strictEqual(SF.panelBg.getDraft().preset, 'fpga-die');
    assert.strictEqual(env.root.getAttribute('data-sf-bg-kind'), 'photo');
    assert.strictEqual(env.root.style.getPropertyValue('--sf-bg-opacity'), '0.5');
    assert.strictEqual(env.root.style.getPropertyValue('--sf-bg-blur'), '6px');
    assert.strictEqual(JSON.parse(env.w.localStorage.getItem(SF.panelBg.KEY)).preset, '', '预览不应直接写存储');

    const op = doc.getElementById('panel-bg-opacity');
    op.value = '30';
    op.dispatchEvent(new env.w.Event('input', { bubbles: true }));
    assert.strictEqual(SF.panelBg.getDraft().opacity, 0.3);
    assert.strictEqual(doc.getElementById('panel-bg-opacity-val').textContent, '30%');
    assert.strictEqual(env.root.style.getPropertyValue('--sf-bg-opacity'), '0.3');

    const bl = doc.getElementById('panel-bg-blur');
    bl.value = '18';
    bl.dispatchEvent(new env.w.Event('input', { bubbles: true }));
    assert.strictEqual(SF.panelBg.getDraft().blur, 18);
    assert.strictEqual(doc.getElementById('panel-bg-blur-val').textContent, '18px');
    assert.strictEqual(env.root.style.getPropertyValue('--sf-bg-blur'), '18px');
    assert.strictEqual(env.root.style.getPropertyValue('--sf-bg-scale'), '1.144');

    const editorSlider = doc.querySelector('#panel-bg-panels input[data-panel="editor"]');
    editorSlider.value = '65';
    editorSlider.dispatchEvent(new env.w.Event('input', { bubbles: true }));
    assert.strictEqual(SF.panelBg.getDraft().panels.editor, 0.65);
    assert.strictEqual(env.hosts.editor.getAttribute('data-sf-panel-transparency'), '0.65');
    assert.strictEqual(env.hosts.editor.style.getPropertyValue('--sf-panel-surface-pct'), '35%');
    assert.strictEqual(doc.querySelector('#panel-bg-panels output[data-panel="editor"]').textContent, '65%');
    assert.strictEqual(env.hosts.files.style.getPropertyValue('--sf-panel-surface-pct'), '80%', '未单独设置的面板保持默认');

    assert.strictEqual(SF.panelBg.saveFromSettings(), true);
    const stored = JSON.parse(env.w.localStorage.getItem(SF.panelBg.KEY));
    assert.deepStrictEqual(stored, {
      preset: 'fpga-die', image: '', opacity: 0.3, blur: 18,
      panelTransparency: 0.2, panels: { editor: 0.65 }
    });

    SF.panelBg.syncSettings();
    gallery = doc.getElementById('panel-bg-presets');
    gallery.querySelector('button[data-preset="dots"]').click();
    assert.strictEqual(SF.panelBg.getDraft().preset, 'dots');
    assert.strictEqual(env.root.getAttribute('data-sf-preset'), 'dots');
    SF.panelBg.cancelDraft();
    assert.strictEqual(SF.panelBg.isSettingsOpen(), false);
    assert.strictEqual(SF.panelBg.getSaved().preset, 'fpga-die');
    assert.strictEqual(SF.panelBg.getSaved().panels.editor, 0.65);
    assert.strictEqual(env.root.getAttribute('data-sf-preset'), 'fpga-die');
    assert.strictEqual(env.root.style.getPropertyValue('--sf-bg-blur'), '18px');
    assert.strictEqual(env.hosts.editor.style.getPropertyValue('--sf-panel-surface-pct'), '35%');

    SF.panelBg.syncSettings();
    doc.getElementById('panel-bg-reset-panels').click();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(SF.panelBg.getDraft().panels)), {});
    const resetSlider = doc.querySelector('#panel-bg-panels input[data-panel="editor"]');
    assert.strictEqual(resetSlider.value, '20');
    assert.strictEqual(doc.querySelector('#panel-bg-panels output[data-panel="editor"]').textContent, '20%');
    assert.strictEqual(env.hosts.editor.style.getPropertyValue('--sf-panel-surface-pct'), '80%');
    SF.panelBg.cancelDraft();
  });

  await test('面板透明度滑杆名单优先取 SF.dock.abilityList()', function () {
    const env = makeEnv({
      dock: {
        abilityList: function () {
          return [{ id: 'files', title: '文件' }, { id: 'custom-panel', title: '自定义面板' }];
        }
      }
    });
    const SF = env.SF;
    SF.panelBg.syncSettings();
    const rows = env.doc.querySelectorAll('#panel-bg-panels .panel-bg-panel-row');
    assert.strictEqual(rows.length, 2, '应按能力清单生成 2 行');
    assert.strictEqual(rows[0].querySelector('.panel-bg-panel-name').textContent, '文件');
    assert.strictEqual(rows[1].querySelector('.panel-bg-panel-name').textContent, '自定义面板');
    const slider = rows[1].querySelector('input.panel-bg-panel-slider');
    assert.strictEqual(slider.getAttribute('data-panel'), 'custom-panel');
    slider.value = '70';
    slider.dispatchEvent(new env.w.Event('input', { bubbles: true }));
    assert.strictEqual(SF.panelBg.getDraft().panels['custom-panel'], 0.7);
    assert.strictEqual(rows[1].querySelector('output.panel-bg-panel-val').textContent, '70%');
    SF.panelBg.cancelDraft();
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
    assert.strictEqual(env.root.getAttribute('data-sf-bg-kind'), 'image');
    assert.ok(env.root.style.getPropertyValue('--sf-bg-image').indexOf('asset://C:/wallpapers/dark-grid.png') >= 0,
      '图片路径应经过 convertFileSrc：' + env.root.style.getPropertyValue('--sf-bg-image'));
    doc.querySelector('#panel-bg-presets button[data-preset=""]').click();
    assert.strictEqual(SF.panelBg.getDraft().preset, '');
    assert.strictEqual(SF.panelBg.getDraft().image, '', '点「无背景」应同时清除自定义图片');
    assert.ok(!env.root.classList.contains('sf-dock-bg'), '点「无背景」应彻底关闭背景板');
    doc.getElementById('panel-bg-clear').click();
    assert.strictEqual(SF.panelBg.getDraft().image, '');
    assert.ok(!env.root.classList.contains('sf-dock-bg'));
    assert.strictEqual(input.value, '');
    input.value = 'javascript:alert(1)';
    doc.getElementById('panel-bg-image-apply').click();
    assert.strictEqual(SF.panelBg.getDraft().image, '');
    assert.ok(!env.root.classList.contains('sf-dock-bg'));
    assert.ok(env.toasts.some(function (m) { return /请填写图片路径/.test(m); }), '危险路径应提示且不应用');
    SF.panelBg.cancelDraft();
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
    assert.strictEqual(env.root.getAttribute('data-sf-bg-kind'), 'image');
    assert.ok(env.root.style.getPropertyValue('--sf-bg-image').indexOf('asset://D:/images/texture.jpg') >= 0);
    assert.strictEqual(env.root.style.getPropertyValue('--sf-bg-blur'), '6px');
    SF.panelBg.cancelDraft();
  });

  await test('新建面板宿主后自动套用已保存背景板与面板透明度（MutationObserver）', async function () {
    const dom2 = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
    const w2 = dom2.window;
    const doc2 = w2.document;
    w2.localStorage.setItem('sf-desk-panel-bg', JSON.stringify({
      preset: 'grid', image: '', opacity: 0.25, blur: 6, panelTransparency: 0.2, panels: { git: 0.5 }
    }));
    w2.SF = { api: { convertFileSrc: function (p) { return 'asset://' + p; } }, toast: function () {} };
    w2.eval(moduleJs);
    const rootEl = doc2.createElement('div');
    rootEl.id = 'dock-root';
    rootEl.className = 'dock-root';
    doc2.body.appendChild(rootEl);
    const host = doc2.createElement('div');
    host.className = 'dock-host dock-pane';
    host.setAttribute('data-panel-id', 'git');
    doc2.body.appendChild(host);
    await new Promise(function (resolve) { setTimeout(resolve, 80); });
    assert.ok(rootEl.classList.contains('sf-dock-bg'), '根层应自动获得背景板类');
    assert.strictEqual(rootEl.getAttribute('data-sf-preset'), 'grid');
    assert.strictEqual(rootEl.style.getPropertyValue('--sf-bg-opacity'), '0.25');
    assert.ok(host.classList.contains('sf-panel-surface'), '新面板宿主应自动获得半透明面板类');
    assert.strictEqual(host.getAttribute('data-sf-panel-transparency'), '0.5');
    assert.strictEqual(host.style.getPropertyValue('--sf-panel-surface-pct'), '50%');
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
