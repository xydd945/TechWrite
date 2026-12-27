#!/usr/bin/env node
/* 设置面板结构回归：分区归属、用户与 Git 位置、ID 唯一与控件接线。
   用法：node tools/test-settings-panel.js（jsdom） */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
const profile = fs.readFileSync(path.join(root, 'ui/js/profile.js'), 'utf8');
const dom = new JSDOM(html);
const doc = dom.window.document;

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
    console.error('       ' + (err && err.message ? err.message : err));
  }
}

const settings = doc.getElementById('settings-editor');
const help = doc.getElementById('help-editor');
const PROFILE_IDS = [
  'settings-profile-preview',
  'settings-profile-name',
  'settings-profile-email',
  'settings-profile-initials',
  'settings-profile-color',
  'settings-git-autopull'
];

test('设置弹窗包含全部设置分区（含「用户与 Git」）', function () {
  assert.ok(settings, '缺少 #settings-editor');
  const titles = Array.prototype.map.call(
    settings.querySelectorAll('section.settings-section > h2.settings-section-title'),
    function (el) { return el.textContent.trim(); }
  );
  ['寄存器图形', '字体大小', '知识图谱', '文件', '界面', '标题编号', '悬浮提示', 'X Server（终端 X11）', '用户与 Git'].forEach(function (title) {
    assert.ok(titles.indexOf(title) >= 0, '设置里缺少分区：' + title);
  });
});

test('用户与 Git 控件全部位于设置弹窗内', function () {
  PROFILE_IDS.forEach(function (id) {
    const el = doc.getElementById(id);
    assert.ok(el, '缺少控件 #' + id);
    assert.ok(settings.contains(el), '#' + id + ' 不在设置弹窗内');
  });
});

test('帮助弹窗不再残留设置控件或「用户与 Git」分区', function () {
  assert.ok(help, '缺少 #help-editor');
  PROFILE_IDS.forEach(function (id) {
    assert.ok(!help.querySelector('#' + id), '帮助弹窗仍有 #' + id);
  });
  assert.ok(help.textContent.indexOf('用户与 Git') < 0, '帮助弹窗仍有「用户与 Git」标题');
});

test('设置分区使用独立页面，且不再散落在设置弹窗之外', function () {
  const outside = Array.prototype.filter.call(doc.querySelectorAll('section.settings-section'), function (el) {
    return !settings.contains(el);
  });
  assert.deepStrictEqual(outside.map(function (el) { return el.textContent.trim().slice(0, 20); }), []);
});

test('文档内 ID 唯一，静态 settings-* 引用都能找到宿主', function () {
  const ids = Array.prototype.map.call(doc.querySelectorAll('[id]'), function (el) { return el.id; });
  const dup = ids.filter(function (id, i) { return ids.indexOf(id) !== i; });
  assert.deepStrictEqual([...new Set(dup)], [], '存在重复 ID：' + [...new Set(dup)].join(', '));
  const refs = new Set();
  [app, profile].forEach(function (source) {
    const re = /getElementById\(['"](settings-[a-z0-9-]+)['"]\)/gi;
    let match;
    while ((match = re.exec(source))) refs.add(match[1]);
  });
  refs.forEach(function (id) {
    assert.ok(doc.getElementById(id), 'JS 引用了不存在的 #' + id);
  });
});

test('设置保存/打开仍接到用户与 Git 控件', function () {
  ['settings-profile-name', 'settings-profile-email', 'settings-profile-initials', 'settings-profile-color'].forEach(function (id) {
    assert.ok(profile.indexOf("getElementById('" + id + "')") >= 0, 'profile.js 未读取 #' + id);
  });
  assert.ok(app.indexOf('SF.profile.fillSettings()') >= 0, '打开设置未回填用户资料');
  assert.ok(app.indexOf('SF.profile.saveFromSettings()') >= 0, '保存设置未写回用户资料');
  assert.ok(app.indexOf("getElementById('settings-git-autopull')") >= 0, '未接线自动拉取开关');
});

const appCss = fs.readFileSync(path.join(root, 'ui/css/app.css'), 'utf8');
const agentCss = fs.readFileSync(path.join(root, 'ui/css/agent.css'), 'utf8');
const gitCss = fs.readFileSync(path.join(root, 'ui/css/git.css'), 'utf8');
const remoteCss = fs.readFileSync(path.join(root, 'ui/css/remote.css'),'utf8');
const fontSize = fs.readFileSync(path.join(root, 'ui/js/font-size.js'), 'utf8');

function ruleHasScale(css, selector) {
  const rules = css.match(/[^{}]+\{[^{}]*\}/g) || [];
  return rules.some(function (rule) {
    const cut = rule.indexOf('{');
    return rule.slice(0, cut).indexOf(selector) >= 0 && rule.slice(cut).indexOf('--panel-scale') >= 0;
  });
}

test('面板字号覆盖所有面板文字（编辑区/渲染视图/终端除外）', function () {
  assert.ok(fontSize.indexOf("--panel-scale") >= 0, 'font-size.js 未按面板字号设置 --panel-scale');
  assert.ok(/--panel-scale\s*:\s*1/.test(appCss), 'app.css 缺少 --panel-scale 默认值');
  assert.ok(/\.side-panel\{font-size:var\(--panel-font-size/.test(appCss), '面板根未使用面板字号');
  [appCss, agentCss, gitCss].forEach(function (css) {
    assert.ok(css.indexOf('--panel-scale') >= 0, '存在未接入面板字号的样式表');
  });
  ['#toc', '.tree-icon', '.term-name', '.ref-text', '.annex-title', '.annot-item-note'].forEach(function (sel) {
    assert.ok(ruleHasScale(appCss, sel), sel + ' 未接入面板字号缩放');
  });
  // The remote browser uses the per-panel pixel token and relative file
  // text. Its viewport must use the same computed font for virtual rows.
  assert.ok(doc.querySelector('link[href="css/remote.css"]'));
  assert.match(fontSize,/setProperty\('--panel-font-size'/);
  assert.match(remoteCss,/:is\(#remote-panel,\.rm-modal\)\{[^}]*font:var\(--panel-font-size/);
  assert.match(remoteCss,/#remote-panel \.remote-name\{[^}]*font-size:1em/);
  assert.doesNotMatch(remoteCss,/\.remote-row\s*\{[^}]*font(?:-size)?:\s*\d+(?:\.\d+)?px/);
  assert.ok(!/\.terminal-instance[^{]*\{[^}]*--panel-scale/.test(appCss), '终端字号不应跟随面板字号');
  assert.ok(!/article[^{]*\{[^}]*--panel-scale/.test(appCss), '渲染视图不应跟随面板字号');
  assert.ok(/\.reg-group-name\{font-size:calc\(12\.5px \* var\(--reg-scale/.test(appCss), '寄存器内容未跟随寄存器字号');
  assert.ok(/--reg-scale/.test(fontSize), 'font-size.js 未设置 --reg-scale');
    assert.ok(settings.textContent.indexOf('编辑区、渲染视图、终端与寄存器内容除外') >= 0, '设置提示未写明适用范围');
});

dom.window.close();
console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
