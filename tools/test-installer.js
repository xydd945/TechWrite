#!/usr/bin/env node
// Exercise the packaged wizard's IPC contract without installing on the test machine.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.join(__dirname, '../src-tauri/inno/launcher');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function test(reduced, preview = false) {
  const {window: w} = new JSDOM(read('index.html'), {runScripts: 'outside-only'});
  const $ = id => w.document.getElementById(id);
  const calls = [];
  const turns = [];
  const clipping = [];
  let frame;

  w.ipc = {postMessage: payload => {
    const message = JSON.parse(payload);
    if (['outline', 'turn'].includes(message.action)) clipping.push(message);
    else calls.push(message);
  }};
  const cards = [...w.document.querySelectorAll('.card')];
  for (const card of cards) {
    Object.defineProperties(card, {offsetWidth: {value: 520}, offsetHeight: {value: 460}});
    card.style.borderTopLeftRadius = '28px';
    card.getBoundingClientRect = () => ({x: 180, y: 103, width: 520, height: 460});
  }
  w.DOMMatrixReadOnly = class { a = 1; b = 0; c = 0; d = 1; };
  w.devicePixelRatio = 1.5;
  function checkSurface(index) {
    for (const part of ['#waves', 'header', 'ol', '#notice']) {
      assert.equal(w.document.querySelector(part).parentElement, cards[index]);
    }
    const mask = clipping.at(-1);
    assert.equal(mask.action, 'outline');
    assert.equal(mask.outlines.length, 3);
    const xs = mask.outlines[index].map(point => point[0]);
    assert.equal(Math.min(...xs), Math.round(179 * 1.5));
    assert.equal(Math.max(...xs), Math.round(701 * 1.5));
  }
  w.matchMedia = () => ({matches: reduced});
  w.requestAnimationFrame = fn => { frame = fn; };
  w.setTimeout = (fn, ms) => { if (ms < 1000) queueMicrotask(fn); };
  w.HTMLCanvasElement.prototype.getContext = function() {
    return new Proxy({canvas: this, createLinearGradient: () => ({addColorStop() {}})},
                      {get: (target, key) => target[key] ?? (() => {})});
  };
  w.Element.prototype.animate = function(frames) {
    if (frames.some(f => f.zIndex === 0)) turns.push(this);
    return {finished: Promise.resolve()};
  };
  const order = () => [...w.document.querySelectorAll('.card')].map(c => Number(c.dataset.depth));
  const active = () => [...w.document.querySelectorAll('.card')].filter(c => !c.inert);
  w.eval(read('wizard.js'));
  assert.equal(calls.pop().action, 'ready');
  checkSurface(0);
  w.setupEvent({type: 'config', version: '3.0.0', path: 'C:\\DigWriter', desktop: false,
                installed: preview ? null : '2.11.0', preview});
  if (preview) {
    assert.equal($('uninstall').hidden, true);
    assert.match($('start').textContent, /预览/);
    let advance;
    w.setInterval = fn => { advance = fn; };
    $('start').click();
    await tick();
    checkSurface(1);
    w.performance.now = () => 20000;
    advance();
    await tick();
    checkSurface(2);
    $('launch').click();
    await tick();
    checkSurface(0);
    assert.equal(calls.length, 0, 'Preview must never request an install or launch');
    w.close();
    return;
  }
  assert.equal($('uninstall').hidden, false);
  assert.match($('start').textContent, /更新/);
  assert.deepEqual(order(), [0, 1, 2]);
  const personalDir = 'C:\\Users\\Test\\AppData\\Local\\DigWriter';
  const systemRoots = ['C:\\Program Files', 'C:\\Program Files (x86)'];
  const old = 'C:\\Program Files (x86)\\DigWriter';
  const info = {type: 'config', version: '3.0.0', systemRoots, personalDir, path: personalDir, desktop: false};
  w.setupEvent(info);
  assert.match($('access-hint').textContent, /仅当前用户/);
  for (const base of systemRoots) {
    w.setupEvent({type: 'path', path: base.toUpperCase() + '\\DigWriter'});
    assert.match($('access-hint').textContent, /所有用户.*管理员授权/);
    assert.equal($('start-icon').getAttribute('href'), '#shield');
    assert.equal($('reset-dir').hidden, false);
    $('reset-dir').click();
    assert.equal($('path').value, personalDir);
    assert.equal($('reset-dir').hidden, true);
  }
  $('path').value = 'C:\\Program Files backup\\DigWriter';
  $('path').dispatchEvent(new w.Event('input'));
  assert.doesNotMatch($('access-hint').textContent, /管理员/);
  $('path').value = systemRoots[1] + '\\';
  $('start').click();
  assert.deepEqual(calls.splice(0), [{action:'install',path:old,desktop:false}]);
  assert.equal($('path').value, old, 'A typed root should be completed exactly like Browse');
  w.setupEvent({type:'error',message:'已取消 Windows 授权'});
  await tick();
  const legacy = {...info, installed: info.version, installedPath: old, path: old, perUser: true};
  w.setupEvent(legacy);
  assert.match($('access-hint').textContent, /仅当前用户安装.*管理员授权/);
  assert.match($('start').textContent, /授权并重新安装/);
  w.setupEvent({type: 'path', path: personalDir});
  $('start').click();
  assert.equal(calls.length, 0, 'A change of installation directory must not orphan the existing registration');
  $('reset-dir').click();
  assert.equal($('path').value, old);
  $('start').click();
  assert.deepEqual(calls.splice(0), [{action:'install',path:old,desktop:false}]);
  assert.match($('start').textContent, /等待 Windows 授权/);
  w.setupEvent({type:'error',message:'已取消 Windows 授权'});
  await tick();
  assert.equal(turns.length, 0, 'Cancellation should not flip the card');
  assert.equal($('close').disabled,false);
  assert.equal($('desktop').disabled,false);
  assert.equal($('desktop').checked,false);
  assert.equal($('path').value, old);
  assert.equal($('notice').textContent,'已取消 Windows 授权');
  w.setupEvent({...legacy,admin:true});
  assert.equal($('start').textContent,'重新安装');
  assert.match($('access-hint').textContent,/已有管理员权限/);
  w.setupEvent(info);
  $('path').value = 'D:\\';
  $('start').click();
  assert.equal(calls.length, 0);
  assert.equal($('notice').hidden, false);
  $('browse').click();
  assert.equal(calls.pop().action, 'browse');
  const dest = 'D:\\工程 文件\\DigWriter';
  w.setupEvent({type: 'path', path: dest});
  assert.equal($('reset-prefs').checked,false);
  $('reset-prefs').click();
  $('start').click();
  assert.equal($('reset-review').hidden,false);
  assert.equal($('location').hidden,true);
  assert.equal(calls.length,0,'the checkbox alone is not confirmation');
  assert.equal(w.document.activeElement.id,'reset-cancel');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}));
  assert.equal($('location').hidden,false);
  assert.equal($('reset-prefs').checked,false);
  assert.equal(calls.length,0,'Escape must cancel the reset without closing setup');
  $('desktop').click();
  $('start').click();
  $('start').click();
  $('close').click();
  assert.deepEqual(order(), [0, 1, 2], 'The path card must stay in place during permission checks');
  assert.equal($('browse').disabled, true);
  w.setupEvent({type: 'started'});
  if (!reduced) {
    assert.equal(clipping.at(-1).action, 'turn');
    w.dispatchEvent(new w.Event('resize'));
    assert.equal(clipping.at(-1).action, 'turn', 'Resize must preserve the moving card bounds');
  }
  assert.deepEqual(calls.splice(0), [{action: 'install', path: dest, desktop: true}]);
  assert.deepEqual(order(), [2, 0, 1]);
  assert.equal(active().length, 1);
  frame(100);
  await tick();
  checkSurface(1);
  w.setupEvent({type: 'progress', percent: 63.4});
  w.setupEvent({type: 'progress', percent: 47});
  frame(2000);
  assert.equal($('meter').getAttribute('aria-valuenow'), '63');
  w.setupEvent({type: 'progress', percent: 99.9});
  frame(4000);
  assert.equal($('percent').textContent, '99');
  assert.deepEqual(order(), [2, 0, 1]);
  w.setupEvent({type: 'error', message: '目录不可写'});
  await tick();
  assert.deepEqual(order(), [0, 1, 2]);
  assert.equal($('path').value, dest);
  assert.equal($('notice').textContent, '目录不可写');
  checkSurface(0);
  $('reset-prefs').click();
  $('start').click();
  $('reset-accept').click();
  $('reset-accept').click();
  assert.deepEqual(calls.splice(0),[{action:'install',path:dest,desktop:true,resetPrefs:true}]);
  w.setupEvent({type: 'started'});
  w.setupEvent({type: 'done', path: dest, resetQueued: !reduced});
  await tick();
  assert.equal($('percent').textContent, '100');
  assert.equal($('destination').textContent, dest);
  assert.equal($('reset-result').hidden,false);
  assert.match($('reset-result').textContent,reduced?/原配置已保留/:/下次启动/);
  assert.deepEqual(order(), [1, 2, 0]);
  assert.equal(active().length, 1);
  assert.equal(turns.length, reduced ? 0 : 4);
  checkSurface(2);
  assert.equal(clipping.filter(m => m.action === 'turn').length, reduced ? 0 : 5);
  $('launch').click();
  await tick();
  assert.equal(calls.pop().action, 'launch');
  assert.equal(clipping.at(-1).action, reduced ? 'outline' : 'turn');
  w.setupEvent({type: 'notice', message: '启动失败'});
  checkSurface(2);
  $('finish').click();
  await tick();
  assert.equal(calls.pop().action, 'close');
  w.close();
}

test(false).then(() => test(true)).then(() => test(false, true))
  .then(() => console.log('Installer wizard tests passed.'));
