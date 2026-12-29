#!/usr/bin/env node
'use strict';
// No networking or existing installation is needed to run this test.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {name,bytes,pinned,url,check,local,download}=require('./installer-avatars.cjs');
const base=path.resolve(__dirname,'..');
const read=f=>fs.readFileSync(path.join(base,f),'utf8');
async function main(){
  const iss=read('src-tauri/inno/DigWriter.iss');
  const lines=iss.split(/\r?\n/).filter(line=>line.includes(name));
  assert.deepEqual(lines,['Source: "{#OutputDir}\\DigWriter-Avatars.dwpack"; DestDir: "{app}\\resources\\avatars"; Flags: ignoreversion']);
  assert(!/Type: filesandordirs; Name: "\{app\}\\resources(?:\\avatars)?"/i.test(iss));
  assert(read('tools/build-inno.ps1').includes("'installer-avatars.cjs') stage"));
  assert(read('tools/release.ps1').includes("'installer-avatars.cjs') verify $setupPath"));
  assert(read('tools/workbench/installer-smoke.ps1').includes('resources\\avatars\\'+name));
  assert.equal(require('./handbook/resources.cjs').runtime(true).some(file=>file.endsWith('.dwpack')),false);
  assert.equal(bytes,17322499);
  assert.equal(pinned,'88dc7bb0130bd9b79b3733dbc440f210789556d1a0adcd125e4ddac0254754e2');
  assert.equal(url,'https://github.com/xydd945/TechWrite/releases/download/v3.7.0/DigWriter-Avatars.dwpack');
  assert.throws(()=>check(Buffer.alloc(23)),/length/);
  assert.throws(()=>check(Buffer.alloc(bytes)),/SHA-256/);
  const mock=(body,target=url)=>async requested=>{
    assert.equal(requested,url);
    return {ok:true,url:target,body};
  };
  await assert.rejects(download(mock([Buffer.from('not a pack')])),/length/);
  await assert.rejects(download(mock([Buffer.alloc(bytes),Buffer.from('x')])),/Oversized/);
  await assert.rejects(download(mock([],url.replace('https:','http:'))),/Cannot obtain/);
  const staged=path.join(base,'src-tauri/inno/launcher/target/package',name);
  if(fs.existsSync(staged)){
    const approved=local(staged);
    assert.deepEqual(await download(mock([approved.subarray(0,16),approved.subarray(16)])),approved);
    assert.equal(require('./workbench/check-avatar-pack.cjs').verify(path.dirname(staged)).entries,5);
  }
  console.log('PASS installer model source, digest, streaming length, inventory and separate personal location');
}
main().catch(err=>{console.error(err.stack);process.exitCode=1});
