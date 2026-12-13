#!/usr/bin/env node
/* 粘性章节标题与长表格表头的吸附点回归
 *
 * 事故：停靠态下滚动根是编辑区面板本身，顶栏不在滚动区内。表头吸附点写死
 * `top:92px`，于是表头浮在正文中间；粘性章节标题药丸贴 0，正好压在上一行。
 * 用户看到的就是「药丸压字 + 表格里夹一条重复表头」。
 *
 * 修法是一条链：药丸显示时把自己高度写进 `--sticky-head-h`，表头吸附点
 * 变成 `calc(var(--thead-stick,92px) + var(--sticky-head-h,0px))`，停靠态
 * 与并排/源码视图把 `--thead-stick` 归零。这里钉的就是这条链，断一环就红。
 *
 * 用法：node tools/test-sticky-head-offset.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('ui/css/doc-theme.css');
const APP = read('ui/js/app.js');

let pass = 0;
const fails = [];
function test(name, fn) {
  try {
    fn();
    pass += 1;
  } catch (err) {
    fails.push(name + ' :: ' + err.message);
  }
}
function ok(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

/* 取出 thead 吸附那一条规则（跨行，包含 body.* 的基线覆盖） */
function stickyRule() {
  const start = CSS.indexOf('#doc table:not(.regmap-fields) thead th');
  ok(start >= 0, '找不到 thead 吸附规则');
  const end = CSS.indexOf('}', CSS.indexOf('box-shadow', start));
  return CSS.slice(start, end + 1);
}

test('① 表头吸附点叠上了粘性标题占位（--sticky-head-h）', () => {
  const rule = stickyRule();
  ok(/top:calc\(var\(--thead-stick,92px\) \+ var\(--sticky-head-h,0px\)\)/.test(rule.replace(/\s+/g, ' ')),
    '吸附点没有叠加 --sticky-head-h，药丸会压住表头');
});

test('② 吸附点不再写死 92px（停靠态/并排视图会整体偏移一整个顶栏）', () => {
  const rule = stickyRule();
  ok(!/top:92px/.test(rule), 'thead 仍写死 top:92px');
});

test('③ 停靠态把 --thead-stick 归零（顶栏不在滚动区内）', () => {
  ok(/body\.dock-mode\{--thead-stick:0px\}/.test(CSS), '缺 body.dock-mode{--thead-stick:0px}');
});

test('④ 并排视图 / 源码视图的预览表头也归零', () => {
  const block = CSS.slice(CSS.indexOf('body.view-split #preview table'), CSS.indexOf('}', CSS.indexOf('body.view-source #preview table')));
  ok(/--thead-stick:0px/.test(block), '并排/源码视图没有把 --thead-stick 归零');
});

test('⑤ app.js 定义了 syncStickyHeadHeight 并写 --sticky-head-h', () => {
  ok(/function syncStickyHeadHeight\(\)/.test(APP), '缺 syncStickyHeadHeight()');
  const body = APP.slice(APP.indexOf('function syncStickyHeadHeight()'), APP.indexOf('function fitStickyHead'));
  ok(/setProperty\('--sticky-head-h'/.test(body), '没有写 --sticky-head-h');
  ok(/removeProperty\('--sticky-head-h'\)/.test(body), '隐藏时没有清掉 --sticky-head-h');
});

test('⑥ 三条路径都会重算：显示 / 隐藏 / 自适应后', () => {
  const upd = APP.slice(APP.indexOf('function updateStickyHead()'), APP.indexOf("stickyInner.addEventListener('click'"));
  ok(/scheduleStickyFit\(\);\s*\n\s*syncStickyHeadHeight\(\);/.test(upd), 'updateStickyHead 末尾没有重算');
  const hide = APP.slice(APP.indexOf('function hideStickyHead()'), APP.indexOf('function syncStickyHeadHeight()'));
  ok(/syncStickyHeadHeight\(\);/.test(hide), 'hideStickyHead 没有重算（药丸消失后表头仍被推开）');
  const fit = APP.slice(APP.indexOf('function scheduleStickyFit()'), APP.indexOf('function updateStickyHead()'));
  ok(/fitStickyHead\(\);[\s\S]*syncStickyHeadHeight\(\);/.test(fit), '紧凑/极窄模式改高度后没有重算');
});

test('⑦ 高度算的是药丸本身，不是整个 0 高度容器', () => {
  const body = APP.slice(APP.indexOf('function syncStickyHeadHeight()'), APP.indexOf('function fitStickyHead'));
  ok(/stickyInner\.getBoundingClientRect\(\)/.test(body), '没量 .sticky-inner 的高度');
  ok(!/stickyHead\.getBoundingClientRect/.test(body), '量了 #sticky-head（height:0，恒为 0）');
});

if (fails.length) {
  console.log('失败 ' + fails.length + '：');
  fails.forEach((f) => console.log('  ✗ ' + f));
  console.log('通过 ' + pass + '，失败 ' + fails.length);
  process.exit(1);
}
console.log('通过 ' + pass + '，失败 0');
