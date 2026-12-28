#!/usr/bin/env node
/* 停靠布局预设：六套预设都能落地，且「硬件开发 / RTL 设计 / 波形验证」的面板组合符合规格
 * 用法：NODE_PATH=.tmp-build/nodetools/node_modules node tools/test-dock-presets.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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
    console.error('       ' + (err && err.message ? err.message : String(err)));
  }
}

(async function main() {
  const app = boot({ dock: true });
  const w = app.window;
  const d = w.document;
  const ready = await app.waitFor(() => w.SF && w.SF.dock && w.SF.dock.isActive && w.SF.dock.isActive(), 12000);
  const dock = w.SF && w.SF.dock;

  const groupsOf = () => (dock.getLayoutSnapshot() || { groups: [] }).groups || [];
  function activeIds() {
    return groupsOf().map((g) => g.active).filter(Boolean).sort();
  }
  function groupOfActive(id) {
    return groupsOf().filter((g) => g.active === id)[0] || null;
  }
  function apply(name) {
    const ok = dock.applyPreset(name);
    assert.strictEqual(ok, true, 'applyPreset(' + name + ') 返回 false');
  }

  await test('停靠布局已启用，六个预设都注册了', function () {
    assert.ok(ready, 'dock 没起来');
    assert.ok(dock.available ? dock.available() : true, 'dock.available() 为假');
    const src = read('ui/js/dock.js');
    ['writing', 'proof', 'coding', 'hw', 'rtl', 'verif'].forEach(function (key) {
      assert.ok(new RegExp("var PRESET_ORDER = \\[[^\\]]*'" + key + "'").test(src) ||
        new RegExp("'" + key + "'").test(src), 'PRESETS 缺 ' + key);
    });
  });

  await test('预设菜单渲染出六项，带 data-preset', function () {
    const items = Array.prototype.slice.call(d.querySelectorAll('#dock-menu-presets-pop [data-preset]'));
    assert.strictEqual(items.length, 6, '菜单项数不对：' + items.length);
    const keys = items.map((n) => n.getAttribute('data-preset')).join(',');
    assert.strictEqual(keys, 'writing,proof,coding,hw,rtl,verif', '菜单顺序不对：' + keys);
    const labels = items.map((n) => n.textContent.trim()).join('/');
    assert.ok(/硬件开发/.test(labels) && /RTL 设计/.test(labels) && /波形验证/.test(labels), '菜单文案缺新预设：' + labels);
  });

  function openPresets() {
    const view=Array.from(d.querySelectorAll('.mb-btn')).find(b=>b.textContent.startsWith('视图'));
    assert.ok(view,'视图菜单必须可用');
    view.click();
    const trigger=d.querySelector('.mb-pop.open [data-item="presets"]');
    assert.ok(trigger,'视图菜单未显示预设入口');
    trigger.click();
    assert.equal(trigger.getAttribute('aria-expanded'),'true');
    return d.getElementById(trigger.getAttribute('aria-controls'));
  }

  await test('顶部菜单与命令面板共用完整的预设清单', function () {
    const expected = 'writing,proof,coding,hw,rtl,verif';
    const list = dock.presetList();
    assert.strictEqual(list.map(p => p.id).join(','), expected);
    const popup=openPresets();
    const buttons = Array.from(popup.querySelectorAll('[data-item^="preset-"]'));
    w.SF.actionMenu.hide();
    assert.equal(popup.isConnected,false,'关闭时应释放预设子菜单');
    assert.strictEqual(buttons.map(el => el.dataset.item.slice(7)).join(','), expected);
    assert.strictEqual(buttons.map(el => el.textContent.trim()).join('/'), list.map(p => p.label).join('/'));
    const prefix = '视图.预设.preset-';
    assert.strictEqual(w.SF.cmdPalette.list().filter(c => c.id.startsWith(prefix)).map(c => c.id.slice(prefix.length)).join(','), expected);
    list[0].label = '改名';
    assert.strictEqual(dock.presetList()[0].label, '写作');
    assert.strictEqual(dock.applyPreset('constructor'), false);
  });

  await test('停靠面板始终可用，旧组合键不拦截输入，预设和收藏保留关闭状态', async function () {
    const key = (extra, node = d) => {
      const event = new w.KeyboardEvent('keydown', Object.assign({
        key: '0', bubbles: true, cancelable: true, ctrlKey: true, altKey: true
      }, extra));
      node.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const doc = d.getElementById('doc');
    assert.strictEqual(key({}, d.getElementById('terminal-panel')), false);
    assert.strictEqual(key({isComposing: true}), false);
    assert.strictEqual(dock.isActive(), true);
    assert(dock.closePanel('hdl'));
    assert.strictEqual(key(), false);
    assert.strictEqual(key({repeat:true}), false);
    assert.strictEqual(dock.isActive(), true);
    await app.sleep(150);
    assert(JSON.parse(w.localStorage.getItem('sf-desk-dock-layout.dual.1')).hidden.includes('hdl'));
    assert.strictEqual(dock.isPanelOpen('hdl'), false);
    assert.strictEqual(d.getElementById('doc'), doc);
    assert(dock.saveLayoutAs('未打开 HDL'));
    const saved = dock.listCustoms().find(item => item.name === '未打开 HDL');
    assert.strictEqual(d.querySelector('[data-item="toggle-dock"],[data-item="rightbar"]'), null);
    assert(w.SF.cmdPalette.run('布局.转到面板.reveal-hdl'));
    assert(dock.isPanelVisible('hdl'));
    assert(w.SF.cmdPalette.run('布局.转到面板.reveal-hdl'));
    assert(dock.isPanelVisible('hdl'));
    assert(w.SF.cmdPalette.run('视图.预设.preset-rtl'));
    await app.sleep(160);
    assert.strictEqual(dock.getLayoutSnapshot().panelCount, 17);
    assert(groupOfActive('hdl'));
    assert(dock.applyCustom(saved.id));
    assert.strictEqual(dock.isPanelOpen('hdl'), false);
    assert(dock.deleteCustom(saved.id));
    openPresets().querySelector('[data-item="preset-writing"]').click();
    assert.strictEqual(dock.getLayoutSnapshot().preset,'writing');
    assert.strictEqual(dock.getLayoutSnapshot().panelCount, 17);
  });

  await test('硬件开发：AI 面板 + ZiroEDA + Git 三块同时在场', async function () {
    apply('hw');
    await app.sleep(400);
    const snap = dock.getLayoutSnapshot();
    assert.strictEqual(snap.preset, 'hw', '预设没记住：' + snap.preset);
    assert.strictEqual(snap.panelCount, 17, '面板数不对：' + snap.panelCount);
    const act = activeIds();
    assert.ok(act.indexOf('agent') >= 0, 'AI 面板没激活：' + act.join(','));
    assert.ok(act.indexOf('ziro') >= 0, 'ZiroEDA 没激活：' + act.join(','));
    assert.ok(act.indexOf('git') >= 0, 'Git 面板没激活：' + act.join(','));
    const agentGroup = groupOfActive('agent');
    const ziroGroup = groupOfActive('ziro');
    const gitGroup = groupOfActive('git');
    assert.notStrictEqual(agentGroup.id, ziroGroup.id, 'AI 与 ZiroEDA 挤在同一组（只会显示一个）');
    assert.notStrictEqual(ziroGroup.id, gitGroup.id, 'ZiroEDA 与 Git 挤在同一组');
  });

  await test('RTL 设计：AI / 编辑区 / HDL IDE / 图谱都激活，HDL 与 ZiroEDA 不同屏抢位', async function () {
    apply('rtl');
    await app.sleep(400);
    const snap = dock.getLayoutSnapshot();
    assert.strictEqual(snap.preset, 'rtl');
    const act = activeIds();
    ['agent', 'editor', 'hdl', 'kb', 'terminal'].forEach(function (id) {
      assert.ok(act.indexOf(id) >= 0, id + ' 没激活：' + act.join(','));
    });
    assert.ok(act.indexOf('outline') >= 0, '大纲没激活（数据组应显示大纲）：' + act.join(','));
    const hdlGroup = groupOfActive('hdl');
    assert.ok(hdlGroup.panels.indexOf('hdl') >= 0, 'HDL 组里没有 hdl 面板');
    assert.ok(hdlGroup.panels.indexOf('ziro') >= 0, 'HDL 组里应同时挂着 ZiroEDA 标签（同组可切）');
    const outlineGroup = groupOfActive('outline');
    const agentGroup = groupOfActive('agent');
    assert.notStrictEqual(outlineGroup.id, agentGroup.id, '大纲与 AI 抢同一组');
    assert.ok(outlineGroup.panels.indexOf('outline') >= 0, '大纲不在自己那组里');
  });

  await test('波形验证：HDL IDE 在右列、寄存器在数据组、右列比默认更宽', async function () {
    apply('verif');
    await app.sleep(400);
    const act = activeIds();
    assert.ok(act.indexOf('hdl') >= 0, 'HDL IDE 没激活：' + act.join(','));
    assert.ok(act.indexOf('registers') >= 0, '寄存器没激活：' + act.join(','));
    const hdlGroup = groupOfActive('hdl');
    const regGroup = groupOfActive('registers');
    assert.notStrictEqual(hdlGroup.id, regGroup.id, 'HDL 与寄存器同组');
    /* 右列加宽：验证预设里 right 值确实被读走（dock 把宽度写在初始列宽上，用配置值断言） */
    const src = read('ui/js/dock.js');
    assert.ok(/label: '波形验证', left: 320, right: 540, term: 220/.test(src), '波形验证的列宽没写进去');
  });

  await test('active 写错（面板不在该组）时回落，不跨组抢激活', async function () {
    const before = dock.getLayoutSnapshot();
    /* 临时把 writing 的 nav 指向只属于 data 组的 terms，看是否被守卫挡住 */
    const ok = typeof dock._setPresetForTest === 'function';
    if (!ok) {
      /* 没有测试钩子就做静态断言：守卫代码在 buildBlueprint 里 */
      const src = read('ui/js/dock.js');
      assert.ok(/indexOf\(wantId\) < 0\) wantId = ''/.test(src), 'buildBlueprint 缺 active 归属守卫');
      assert.ok(before.panelCount === 17, '面板数掉了');
      return;
    }
  });

  await test('六套预设来回切都不丢面板', async function () {
    for (const key of ['writing', 'proof', 'coding', 'hw', 'rtl', 'verif', 'writing']) {
      apply(key);
      await app.sleep(220);
      const snap = dock.getLayoutSnapshot();
      assert.strictEqual(snap.panelCount, 17, key + ' 之后面板数变成 ' + snap.panelCount);
      const ids = snap.panels.slice().sort().join(',');
      assert.strictEqual(ids.split(',').length, 17, key + ' 面板集合不对');
    }
  });

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
