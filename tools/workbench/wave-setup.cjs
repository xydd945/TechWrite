#!/usr/bin/env node
'use strict';
// Keep the trial installer and its receipt separate from the signed/release
// channel. Only the pinned, complete office pack may enter the engine.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {root,version,read}=require('../handbook/sources.cjs');
const {build,reserve,writeArtifact}=require('../handbook/build.cjs');
const {installer}=require('../handbook/resources.cjs');
const {local,name,pinned}=require('../installer-avatars.cjs');
const {verify}=require('./check-avatar-pack.cjs');
const engineering=process.argv.includes('--engineering');
const edition=engineering?'Engineering':'Wave';
const profile=require('./desktop-preview-profile.cjs')(engineering?'engpreview':'wavepreview');
const folder=profile.directory(version);
const dist=path.join(root,'dist'),trial=path.join(dist,folder);
const target=path.join(root,'.tmp-build',edition.toLowerCase()+'-installer-target');
const staging=path.join(target,'package');
const stem='DigWriter_'+version+'_'+edition+'-Preview'+profile.suffix+'_x64-setup.exe';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const marker='DigWriter-'+edition+'-Preview.id';
function ensureTrial(){
  const sums=read('dist/'+folder+'.sha256.txt').toString('utf8').trim().split(/\r?\n/);
  const expected=sums.find(s=>s.endsWith('  '+folder+'/dig-writer.exe'))?.split('  ')[0];
  const actual=sha(read('dist/'+folder+'/dig-writer.exe'));
  assert.equal(actual,expected,'Unexpected trial executable');
  const appTarget=engineering?'.tmp-build/dual-target':'src-tauri/target';
  assert.equal(actual,sha(read(appTarget+'/release/'+profile.binary+'.exe')),'Trial build and package differ');
  assert.notEqual(actual,sha(read('src-tauri/target/release/dig-writer.exe')),'Refusing a production executable');
  const info=read('src-tauri/inno/'+edition+'Preview.iss').toString('utf8');
  const id=info.match(/^#define MyAppId "(\{[A-F0-9-]{36}\})"/m)?.[1];
  const official=read('src-tauri/inno/DigWriter.iss').toString('utf8');
  assert(id&&!official.includes(id)&&info.includes('#define ISOLATED_PREVIEW')&&info.includes('#define TrialName "'+edition+'"'));
  assert(official.includes('#define MyAppVersion "'+version+'"'));
  return {id,actual};
}
async function prepare(){
  const {id}=ensureTrial();
  reserve(root,28);
  const pack=local(process.env.DW_INSTALLER_AVATAR_PACK||path.join(trial,name));
  const {book,copyright}=await build();
  const {source,inventory}=installer();
  writeArtifact(staging,'DigWriter-Guide.html',book);
  writeArtifact(staging,'DigWriter-Licenses.zip',copyright);
  writeArtifact(staging,'package-resources.iss',source);
  writeArtifact(staging,'package-resources.json',inventory);
  writeArtifact(staging,marker,Buffer.from(id,'ascii'));
  writeArtifact(staging,name,pack);
  validatePack();
}
function validatePack(){
  const pack=verify(staging);
  assert.equal(pack.sha256,pinned);assert.equal(pack.entries,5);assert.equal(pack.thumbnails,5);
  assert.deepEqual(pack.incomplete,[]);
  console.log('Verified',pack.entries,'Live2D models + Lumi,',pack.resources,'assets,',pack.bytes,'bytes');
}
function finish(){
  reserve(root,22);
  const {id,actual}=ensureTrial();
  validatePack();
  assert.equal(fs.readFileSync(path.join(staging,marker),'ascii'),id);
  const engine=fs.readFileSync(path.join(staging,'engine.exe'));
  const setup=fs.readFileSync(path.join(target,'release','digwriter-setup.exe'));
  assert(engine.length>fs.statSync(path.join(trial,'dig-writer.exe')).size/2&&setup.includes(engine),'Embedded preview engine mismatch');
  const result={version,installer:stem,sha256:sha(setup),bytes:setup.length,app:actual,
    modelPack:pinned,destination:'resources/avatars/'+name,registration:id};
  const dest=path.join(dist,stem),hash=dest+'.sha256.txt';
  if(fs.existsSync(dest)||fs.existsSync(hash))throw Error('Trial output already exists, refusing to replace it');
  fs.writeFileSync(dest,setup,{flag:'wx'});
  assert.equal(sha(fs.readFileSync(dest)),result.sha256);
  fs.writeFileSync(hash,result.sha256+'  '+stem+'\n',{flag:'wx'});
  writeArtifact(staging,edition.toLowerCase()+'-setup-receipt.json',Buffer.from(JSON.stringify(result,null,2)+'\n'));
  console.log(JSON.stringify(result));
}
if(require.main===module){
  (async()=>{
    switch(process.argv[2]){
      case 'directory':console.log(trial);return;
      case 'stage':return prepare();
      case 'finish':return finish();
      default:throw Error('Expected directory, stage or finish');
    }
  })().catch(err=>{console.error(err);process.exitCode=1});
}
