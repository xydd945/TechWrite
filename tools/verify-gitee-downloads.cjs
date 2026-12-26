#!/usr/bin/env node
// Public release URLs only. Hash in memory, in volume order. Never save or
// launch a downloaded program. Only the digest receipt is returned to the caller.
'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const read=path=>JSON.parse(fs.readFileSync(path,'utf8').replace(/^\uFEFF/,''));
async function verify(manifest,parts,get=fetch){
  const {version,assets}=manifest;
  if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid release version');
  const installer=assets.installer;
  const path='https://gitee.com/wymvelyaten/tech-writer/releases/download/v'+version+'/';
  const sha=crypto.createHash('sha256'),records={};
  async function one(fileName,size,expected,join){
    if(!/^[A-Za-z0-9][\w.-]+$/.test(fileName)||!Number.isSafeInteger(size)||size<=0)
      throw Error('Invalid public attachment');
    const r=await get(path+fileName,{signal:AbortSignal.timeout(240000)});
    if(!r.ok||!r.body||r.headers.get('content-type')?.startsWith('text/html'))
      throw Error('Download failed '+fileName+' ('+r.status+')');
    const h=crypto.createHash('sha256');
    let length=0;
    for await(const data of r.body){
      length+=data.length;
      if(length>size)throw Error('Excess bytes '+fileName);
      h.update(data);
      if(join)sha.update(data);
    }
    const value=h.digest('hex');
    if(length!==size || value!==expected)throw Error('Digest mismatch '+fileName);
    records[fileName]=value;
  }
  if(!Array.isArray(parts)||parts.length<2)throw Error('Missing installer parts');
  for(const [i,p] of parts.entries()){
    if(p.name!==installer.fileName+'.'+String(i+1).padStart(3,'0'))throw Error('Wrong volume sequence');
    await one(p.name,p.size,p.sha256,true);
  }
  const merged=sha.digest('hex');
  if(merged!==installer.sha256)throw Error('Wrong full installer digest');
  for(const a of [assets.portable,assets.checksums])await one(a.fileName,a.sizeBytes,a.sha256,false);
  return {records,merged};
}
module.exports={verify};
if(require.main===module){
  const [manifest,volumes]=process.argv.slice(2);
  if(!manifest||!volumes)throw Error('Expected release manifest and volume descriptor');
  verify(read(manifest),read(volumes).parts)
    .then(result=>console.log(JSON.stringify(result)))
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
