#!/usr/bin/env node
'use strict';
// The only collection authorized for the Windows installer is the published
// office-v1 artifact. Never pick up the test runner's DW_AVATAR_PACK, an
// arbitrary workspace file or a local user's active assistant model.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {root,version}=require('./handbook/sources.cjs');
const {reserve,writeArtifact}=require('./handbook/build.cjs');
const {verify}=require('./workbench/check-avatar-pack.cjs');
const name='DigWriter-Avatars.dwpack';
const bytes=17322499;
const pinned='88dc7bb0130bd9b79b3733dbc440f210789556d1a0adcd125e4ddac0254754e2';
const url='https://github.com/xydd945/TechWrite/releases/download/v3.7.0/'+name;
const dir=path.join(root,'src-tauri/inno/launcher/target/package');
const staged=path.join(dir,name);
const receipt='installer-avatars.json';
const sha=data=>crypto.createHash('sha256').update(data).digest('hex');

function check(data){
  assert.equal(data.length,bytes,'Unexpected offline avatar pack length');
  assert.equal(sha(data),pinned,'Offline avatar pack SHA-256 mismatch');
  return data;
}
function local(file){
  const stat=fs.lstatSync(file);
  assert(stat.isFile()&&stat.size===bytes,'Expected the published office-v1 pack as a regular file');
  return check(fs.readFileSync(file));
}
async function download(get=fetch){
  const response=await get(url,{signal:AbortSignal.timeout(240000)});
  if(!response.ok||!response.body||!response.url.startsWith('https://'))
    throw Error('Cannot obtain the offline avatar pack. Set DW_INSTALLER_AVATAR_PACK to the verified release file.');
  const data=Buffer.alloc(bytes);
  let next=0;
  for await(const chunk of response.body){
    if(next+chunk.length>bytes)throw Error('Oversized avatar response');
    data.set(chunk,next);next+=chunk.length;
  }
  return check(data.subarray(0,next));
}
function validateStage(){
  local(staged);
  const catalog=verify(dir);
  assert.equal(catalog.sha256,pinned);
  assert.equal(catalog.entries,5);assert.equal(catalog.thumbnails,5);
  assert.equal(catalog.incomplete.length,0);
  console.log('Verified offline avatars:',catalog.entries,'Live2D models + Lumi,',catalog.resources,'parts,',catalog.bytes,'bytes');
}
async function stage(){
  reserve(root,22);
  const source=process.env.DW_INSTALLER_AVATAR_PACK||
    [staged,path.join(root,'dist',name),path.join(root,'dist/office-avatars-3.7.0',name)].find(f=>fs.existsSync(f));
  if(source!==staged)writeArtifact(dir,name,source?local(source):await download());
  validateStage();
}
// Tie the prebuilt publish check to this installer, even when a different
// test engine has subsequently been built for the isolated smoke tests.
function verifySetup(file,record=false){
  validateStage();
  const setup=fs.readFileSync(file);
  const expected={version,setup:sha(setup),pack:pinned,bytes};
  if(record){
    const engine=fs.readFileSync(path.join(dir,'engine.exe'));
    assert(engine.length>bytes&&setup.includes(engine),'Missing embedded installation engine');
    writeArtifact(dir,receipt,Buffer.from(JSON.stringify(expected)+'\n'));
  }else{
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,receipt),'utf8')),expected,
      'Rebuild the installer with the verified avatar pack');
  }
}
module.exports={check,download,local,stage,verifySetup,name,bytes,pinned,url};
if(require.main===module){
  const [action,file]=process.argv.slice(2);
  (async()=>{
    if(action==='stage')return stage();
    if(file&&(action==='record'||action==='verify'))return verifySetup(file,action==='record');
    throw Error('Use stage, record <installer>, or verify <installer>');
  })().catch(e=>{console.error(e.message);process.exitCode=1});
}
