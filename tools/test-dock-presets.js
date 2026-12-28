#!/usr/bin/env node
// Exercise the real Dockview host, schema migration and layout collection.
'use strict';
const assert=require('node:assert/strict');
const boot=require('./lib-ui-boot');
const model=require('../ui/js/layout-model');
const ids=['content','focus','studio','write','pdf','circuit','research','hdl','rtl','wave','joint','regress','hardware','registers','links','signal','code','terminal'];
assert.deepEqual(model.presets.map(x=>x.id),ids);
assert.equal(model.families.length,5);
for(const {tree} of model.presets){
 const cells=model.rects(tree),panels=model.ids(tree);
 assert.equal(new Set(panels).size,panels.length);
 assert(!panels.includes('agent')&&!panels.includes('remote'));
 assert(Math.abs(cells.reduce((s,b)=>s+b.w*b.h,0)-1)<1e-7);
 assert(cells.every(c=>c.ids.includes(c.active)&&c.w>0&&c.h>0));
}
const allowed=new Set(['editor','terminal','hdl','lab-verification']);
const legacy={axis:'x',weights:[1,3],parts:[{ids:['agent']},{ids:['remote','terminal','editor','lab-make-output'],active:'agent'}]};
assert.deepEqual(model.normalize(legacy,allowed).ids,['terminal','editor','lab-verification']);
assert.throws(()=>model.normalize({ids:['not-installed']},allowed,true));
assert.throws(()=>model.normalize({ids:['hdl','hdl']},allowed,true));
assert.throws(()=>model.normalize({axis:'x',parts:[{ids:['editor']}],weights:[-2]},allowed,true));
(async()=>{
 const app=boot({dock:true}),w=app.window,d=w.document;
 try{
  assert(await app.waitFor(()=>w.SF?.layoutStudio?.current()));
  const {dock,layoutStudio:studio}=w.SF;
  const original=d.getElementById('workspace');
  const bar=[...d.querySelectorAll('#menubar .mb-btn')];
  assert.equal(d.getElementById('desk-mode'),null);
  assert(!bar.some(b=>b.textContent==='工具'));
  const popup=s=>bar.find(b=>b.textContent===s).click();
  popup('预设');
  const rows=[...d.querySelectorAll('.preset-browser .studio-choice')];
  assert.equal(new Set(rows.map(n=>n.dataset.item)).size,18);
  const before=JSON.stringify(dock.getLayoutSnapshot().groups);
  rows.find(n=>n.dataset.item==='joint').dispatchEvent(new w.MouseEvent('mouseenter'));
  assert.equal(d.querySelector('.studio-preview').dataset.preview,'joint');
  assert.equal(JSON.stringify(dock.getLayoutSnapshot().groups),before);
  assert.equal(d.querySelectorAll('.studio-mini .studio-cell').length,5);
  studio.close();
  const find=id=>dock.getLayoutSnapshot().groups.find(g=>g.panels.includes(id));
  assert.equal(studio.apply('constructor'),false);
  assert(studio.apply('hdl'));
  assert(find('lab-design').panels.includes('files'));
  assert(find('lab-verification').panels.includes('terminal'));
  assert(find('lab-schematic').panels.includes('hdl'));
  assert(dock.closePanel('lab-verification'));
  assert(studio.apply('pdf'));
  assert(find('annot')&&!find('hdl'));
  assert(studio.apply('hdl'));
  assert(!find('lab-verification'),'per-preset hidden state');
  assert(studio.reset());assert(find('lab-verification'));
  assert(studio.undo());assert(!find('lab-verification'));
  assert(studio.apply('joint'));
  assert.notEqual(find('lab-schematic').id,find('editor').id);
  assert.notEqual(find('hdl').id,find('editor').id);
  assert(studio.apply('regress'));
  assert.notEqual(find('lab-regression').id,find('lab-verification').id);
  assert(find('lab-artifacts'));
  assert(studio.apply('hardware'));assert(find('ziro'));
  assert(studio.apply('code'));assert(find('git')&&find('terminal'));
  assert.strictEqual(original,d.getElementById('workspace'));
  assert(dock.saveLayoutAs('验证快照'));
  const saved=dock.listCustoms().find(c=>c.name==='验证快照');
  assert(saved);dock.closePanel('git');assert(dock.applyCustom(saved.id));assert(find('git'));
  const keys=shortcut=>d.body.dispatchEvent(new w.KeyboardEvent('keydown',{altKey:true,code:'Digit'+shortcut,key:String(shortcut),bubbles:true,cancelable:true}));
  keys(3);assert.equal(studio.current(),'wave');
  assert(!app.cmds.some(c=>['write_doc','hdl_run','hdl_remote_run','write_text_file'].includes(c.cmd)));
  assert.deepEqual(app.errors,[]);
  console.log('PASS 18 geometry presets, migration, split groups, lazy panels, undo and shortcuts');
 }finally{w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
