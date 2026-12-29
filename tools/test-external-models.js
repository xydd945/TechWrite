#!/usr/bin/env node
// Synthetic model fixtures for import only. No user art, SDK or network.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const JSZip=require('../ui/vendor/drawio/js/jszip/jszip.min.js');
const SF={avatarPack:{localRuntime:async v=>[new Uint8Array([v]).buffer]}};
const context={window:{SF,JSZip},Map,Blob,TextEncoder,TextDecoder,Uint8Array,DOMException};
vm.runInNewContext(fs.readFileSync('ui/js/assistant-model.js','utf8'),context);
const lib=SF.assistantModel;
function file(path,content){
  const input=new Blob([typeof content==='string'?content:JSON.stringify(content)]);
  return Object.assign(input,{name:path.split('/').pop(),webkitRelativePath:path});
}
const base={model:'sample.moc',textures:['atlas/page.png']};
const files=[
  file('Set/Outfit/sample.moc','moc-fixture'),file('Set/Outfit/atlas/page.png','texture'),
  file('Set/Outfit/TextAsset/idle.mtn','motion'),file('Set/shared/pose.json',{parts_visible:[]}),
  file('Set/Outfit/tools.js','throw Error("do not load")')
];
const parse=(cfg,extras=[])=>lib.parse([file('Set/Outfit/model.json',cfg),...files,...extras]);
async function main(){
  const legacy=await parse({...base,pose:'../shared/pose.json',physics:'missing.json',
    motions:{idle:[{file:'motions/idle.mtn',sound:'sound.wav'}],bad:[{file:'missing.mtn'}]},
    expressions:[{name:'optional',file:'no.exp.json'}],untrusted:'tools.js'});
  assert.equal(legacy.version,2);
  assert.equal(legacy.assets.size,4);assert.equal(legacy.matched,1);
  assert.equal(legacy.warnings.length,4);assert(legacy.assets.has('../shared/pose.json'));
  assert(!legacy.assets.has('tools.js')&&!legacy.manifest.untrusted);
  assert.equal(legacy.manifest.motions.idle.length,1);
  assert.equal(legacy.manifest.motions.idle[0].sound,undefined);
  assert.equal(legacy.manifest.motions.bad,undefined);
  assert.equal(legacy.manifest.expressions.length,0);
  const packed=lib.renderData(legacy);
  assert.equal(packed.pose,'../shared/pose.json');assert.equal(packed.motions[0].id,'motions/idle.mtn');
  assert(!packed.physics);
  const multi=await lib.scan([...files,
    file('Set/Outfit/model3.json',base),
    file('Set/Outfit/something.settings.json',{editor:{}}),
    file('Set/Outfit/hero.json',{Version:3,FileReferences:{
      Moc:'Rig.moc3',Textures:['atlas/PAGE.png'],Motions:{'':[{File:'idle.motion3.json'}]},
      Expressions:[{Name:'Smile',File:'Smile.exp3.json'}]}}),
    file('Set/Outfit/Rig.moc3','MOC3-fixture'),file('Set/Outfit/idle.motion3.json',{Meta:{Duration:1}}),
    file('Set/Outfit/Smile.exp3.json',{Parameters:[]})]);
  assert.equal(multi.roots.length,2);
  assert.equal((await multi.read('Set/Outfit/model3.json')).version,2,'a legacy filename must not define the SDK');
  const bundle=await lib.prepare(null,null,{pack:multi,root:'Set/Outfit/hero.json'});
  assert.equal(bundle.version,3);assert.equal(bundle.model.moc,'Rig.moc3');
  assert.equal(bundle.resources.size,4);assert.equal(bundle.model.expressions[0].name,'Smile');
  assert.equal(bundle.model.motions[0].group,'');assert.equal(bundle.source.warnings.length,1);
  assert.equal(new Uint8Array(bundle.code[0])[0],3);
  await assert.rejects(multi.read('not-in-selection.json'),/未找到/);
  await assert.rejects(parse({...base,textures:['A.png','B.png'],model:'other.moc'}),/other\.moc[\s\S]*A\.png[\s\S]*B\.png/);
  await assert.rejects(parse({...base,model:'../../../escape.moc'}),/上级目录/);
  for(const value of ['C:\\bad.moc','\\\\outside\\test.moc','https://test.invalid/file.moc','file:///test.moc','//cdn/file.moc']){
    await assert.rejects(parse({...base,model:value}),/相对路径/);
  }
  const ambiguous=await parse({...base,motions:{idle:[{file:'motions/idle.mtn'}]}},
    [file('Set/Outfit/mtn/idle.mtn','alternative')]);
  assert.equal(ambiguous.manifest.motions.idle,undefined);
  assert.equal(ambiguous.warnings.length,1);
  await assert.rejects(parse({...base,textures:['atlas/PaGe.png']},[file('Set/Outfit/atlas/PAGE.png','other')]),/大小写/);
  await assert.rejects(parse({...base,model:'x.moc'},[file('Set/Outfit/x.moc','not a rig')]),/无效/);
  await assert.rejects(lib.parse([file('broken.model.json','{')]),/JSON/);
  await assert.rejects(lib.parse([file('editor.cmo3','no')]),/完整目录/);
  await assert.rejects(lib.scan([file('../outside.json','{}')]),/上级目录/);
  await assert.rejects(lib.scan([file('corrupt.zip','not compressed')]),/无法读取 ZIP/);
  await assert.rejects(lib.scan([{name:'large.zip',size:64*1024*1024+1}]),/64 MiB/);
  const controller=new AbortController();controller.abort();
  await assert.rejects(multi.read('Set/Outfit/model3.json',{signal:controller.signal}),{name:'AbortError'});
  SF.avatarPack.localRuntime=async()=>null;
  await assert.rejects(lib.prepare(null,null,{pack:multi,root:'Set/Outfit/hero.json'}),/DigWriter-Avatars\.dwpack/);
  console.log('PASS local avatar inputs, SDK detection, required and optional assets, offline preparation, paths and invalid inputs');
}
main().catch(e=>{console.error(e);process.exitCode=1});
