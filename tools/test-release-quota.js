#!/usr/bin/env node
'use strict';
// Offline contract checks only. Run the uploader with a synthetic server and
// upload data, with no inherited token and no production release id.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {verify}=require('./verify-gitee-downloads.cjs');
const base=path.resolve(__dirname,'../.tmp-build/qa');
fs.mkdirSync(base,{recursive:true});
const dir=fs.mkdtempSync(path.join(base,'mirror-'));
const fileName='SHA256SUMS-v9.8.7.txt',payload=Buffer.from('synthetic checksum file');
const sha256=crypto.createHash('sha256').update(payload).digest('hex');
const manifest={version:'9.8.7',assets:{checksums:{fileName,sizeBytes:payload.length,sha256}}};
const files=[fileName,'setup.exe.001','setup.exe.002'];
const quota='验证失败：文件大小已超出仓库附件配额：1 GB';
function upload({allowed=true,errorAt=1,message=quota,code=400,order=files}={}){
  const fixture='let i=0; globalThis.fetch=async (url,opt)=>{'+
    'if(!url.startsWith("https://gitee.com/api/v5/repos/example/quota/")||opt.method!=="POST")throw Error("unexpected request");'+
    'const name=opt.body.get("file").name;'+
    'if(i++==='+errorAt+')return Response.json({message:'+JSON.stringify(message)+'},{status:'+code+'});'+
    'return Response.json({id:i,name,size:'+payload.length+'},{status:201})}';
  const p=spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(fixture),
    path.join(__dirname,'gitee-release.mjs'),'upload','example/quota','123',
    ...(allowed?['--allow-checksum-mirror']:[]),...order],{cwd:dir,encoding:'utf8',
    env:{GITEE_TOKEN:'mock',SystemRoot:process.env.SystemRoot},windowsHide:true});
  if(p.error)throw p.error;
  if(p.status!==0)return null;
  return JSON.parse(p.stdout);
}
async function main(){
  for(const name of files)fs.writeFileSync(path.join(dir,name),payload,{flag:'wx'});
  const partial=upload();
  assert.equal(partial.limitedByQuota,true);
  assert.deepEqual(partial.uploaded.map(item=>item.name),[fileName]);
  const full=upload({errorAt:-1});
  assert(!full.limitedByQuota);assert.deepEqual(full.uploaded.map(item=>item.name),files);
  for(const options of [{allowed:false},{errorAt:0},{errorAt:2},{code:403},{message:'wrong file'},{order:[files[1],fileName]}]){
    assert.equal(upload(options),null);
  }
  const get=async url=>{assert(url.endsWith('/v9.8.7/'+fileName));return new Response(payload)};
  assert.deepEqual(await verify(manifest,{checksumsOnly:true},get),{records:{[fileName]:sha256}});
  await assert.rejects(()=>verify(manifest,{checksumsOnly:true},async()=>new Response('damaged')),/Digest mismatch/);
  await assert.rejects(()=>verify(manifest,{checksumsOnly:true,installer:[]},get),/Conflicting/);
  console.log('PASS checksum fallback requires explicit opt-in, exact quota, one checksum and a verified public download');
}
main().catch(error=>{console.error(error.stack);process.exitCode=1}).finally(()=>{
  for(const name of files){const file=path.join(dir,name);if(fs.existsSync(file))fs.unlinkSync(file)}
  fs.rmdirSync(dir);
});
