#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const schema=require('../ui/js/panel-package.js');
const sample=fs.readFileSync(path.join(__dirname,'../sdk/atlas-monitor/atlas-monitor.dwpanel'),'utf8');
const pack=schema.parse(sample);
assert.equal(pack.manifest.id,'atlas-monitor');
assert.equal(pack.manifest.decoders.length,1);
assert.ok(pack.main.includes('DW.onAction'));
for(const patch of [
  {id:'../test'}, {id:'x'.repeat(100)}, {permissions:['fs']}, {permissions:[]},
  {commands:[{id:'x'},{id:'x'}]}, {version:'bad'}, {decoders:[{id:'other',input:'signals'}]}
]){
  assert.throws(()=>schema.parse({...pack,manifest:{...pack.manifest,...patch}}),/插件|解码器|成员|权限|面板包|版本/);
}
assert.throws(()=>schema.parse({...pack,main:''}));
assert.deepEqual(schema.parse(JSON.stringify(pack)),pack);
console.log('Panel manifest, declarations, id, permission and decoder checks passed');
