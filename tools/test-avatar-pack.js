#!/usr/bin/env node
// No live pack or third-party code is needed for this test.
'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm'),crypto=require('node:crypto');
const reader=fs.readFileSync('ui/js/assistant-pack.js','utf8');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const pins=[...reader.matchAll(/'([a-f0-9]{64})'/g)].map(m=>m[1]);
assert.equal(pins.length,3);
const bytes=Buffer.from('local thumbnail');
const thumb=3,id='pack:0123456789abcdef01234567';
const index={format:1,source:'fixture',scripts:[0,1,2],
  parts:[...pins.map((p,i)=>[16+i,1,p]),[19,bytes.length,sha(bytes)]],
  rows:[{id,version:2,folder:'two',config:'m.json',name:'Fixture',ids:[3],thumb,model:{moc:3,textures:[3]}}]};
const settings=new Map(),calls=[];
let corrupt=false;
const SF={lab:{read:(k,d)=>settings.get(k)||d,save:(k,v)=>settings.set(k,v)},
  api:{available:true,async invoke(command,{parts}){
    assert.equal(command,'assistant_pack_read');calls.push(parts);
    if(!parts.length)return Buffer.from(JSON.stringify(index));
    assert.deepEqual(Array.from(parts,r=>Array.from(r)),[[19,bytes.length]]);
    return corrupt?Buffer.alloc(bytes.length):bytes;
  }}};
vm.runInNewContext(reader,{window:{SF},TextDecoder,crypto:crypto.webcrypto});
(async()=>{
  const lib=SF.avatarPack;
  assert.equal(calls.length,0);
  await Promise.all([lib.catalog(),lib.catalog()]);
  assert.equal(calls.length,1);assert.equal(lib.lookUp(id).name,'Fixture');
  assert.equal(lib.quick().length,0);
  assert.deepEqual(Array.from(lib.switchList(),r=>r.id),[id],'first use lists the installed models');
  lib.remember(id);lib.favorite(id);lib.remember(id);
  assert.equal(lib.quick().length,1);assert.equal(lib.saved().selected,id);
  assert.equal(calls.length,1,'Opening menus read model data');
  assert.deepEqual(Buffer.from((await lib.fetchParts([thumb,thumb])).get(thumb)),bytes);
  corrupt=true;await assert.rejects(()=>lib.fetchParts([thumb]),/校验失败/);
  await assert.rejects(()=>lib.prepare('pack:invalid'),/找不到/);
  for(const change of [
    data=>data.parts[1][2]='0'.repeat(64),
    data=>data.parts[0][0]=15,
    data=>data.rows[0].model.textures=[713],
    data=>data.rows.push(data.rows[0]),
    data=>data.rows[0].version=4,
    data=>data.rows[0].id='../wrong'
  ]){
    const copy=structuredClone(index);change(copy);assert.throws(()=>lib.validate(copy));
  }
  console.log('PASS offline index, deferred activation, per-resource integrity and invalid metadata');
})().catch(e=>{console.error(e);process.exitCode=1});
