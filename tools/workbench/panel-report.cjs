#!/usr/bin/env node
// Only publish aggregate geometry, IDs and counts from the isolated desktop.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const [old,prefix,revision,option]=process.argv.slice(2);
assert.ok([old,prefix].every(s=>s&&/^[a-zA-Z0-9_-]+$/.test(s)));
assert.match(revision,/^\d+\.\d+\.\d+$/);
function read(label,scenario){
  const dir=path.join(root,'.tmp-workbench/results',label);
  assert.equal(fs.readFileSync(path.join(dir,'runner.state'),'utf8').trim(),'complete');
  const raw=JSON.parse(fs.readFileSync(path.join(dir,'report.json'),'utf8'));
  assert.ok(raw.complete && raw.scenario===scenario && raw.label===label);
  assert.deepEqual(raw.errors,[]);
  return raw;
}
function dimensions(result){
  const rows=Object.entries(result.offered).filter(([,d])=>d.menu?.includes('dock-menu-tab'));
  assert.equal(rows.length,16);
  assert.ok(result.offered.editor.headerHidden);
  return {
    visibleTabs:rows.length,
    overflows:rows.filter(([,d])=>d.offscreen>0).length,
    maxOverflowCSSpx:Math.max(...rows.map(([,d])=>d.offscreen)),
    byPanel:Object.fromEntries(rows.map(([id,d])=>[id,d.offscreen])),
    input:result.offered.input.labels
  };
}
const baseline=read(old,'panels3before'),current=read(prefix+'-panels','panels3');
assert.deepEqual(baseline.window,current.window);
const before=dimensions(baseline),after=dimensions(current);
assert.equal(after.overflows,0);
assert.deepEqual(after.input,['剪切','复制','粘贴','全选']);
const personal=read(prefix+'-panelpref','panelcustom');
const theme=read(prefix+'-contrast','contrastcheck').contrast;
const checks=Object.values(theme).flatMap(t=>Object.values(t));
const output={version:revision,fixture:'Atlas',viewport:current.window,before,after,
  settings:{panels:Object.keys(personal.choices).length,customization:personal.actions.length,
    restore:read(prefix+'-panelrestore','panelrestore').actions.length,
    trustedMouse:read(prefix+'-native','panelnative').nativeChecks.length,
    contexts:read(prefix+'-layout','panelactions').surfaceChecks.length},
  controls:{themes:Object.keys(theme).length,checks:checks.length,minRatio:Math.min(...checks)}};
assert.equal(output.settings.panels,17);
assert.equal(output.controls.themes,18);
assert.equal(checks.length,18*9);
assert.ok(output.controls.minRatio>=4.5);
const payload=JSON.stringify(output,null,2)+'\n';
if(option==='--write')fs.writeFileSync(path.join(root,'docs/engineering/bench/panel-actions.json'),payload);
console.log(output);
