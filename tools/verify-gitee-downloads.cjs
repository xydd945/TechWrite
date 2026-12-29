#!/usr/bin/env node
// Public release URLs only. Hash in memory, in volume order. Never save or
// launch a downloaded program. Only the digest receipt is returned to the caller.
'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const read=path=>JSON.parse(fs.readFileSync(path,'utf8').replace(/^\uFEFF/,''));
async function verify(manifest,parts,get=fetch){
  const {version,assets}=manifest;
  if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid release version');
  const path='https://gitee.com/wymvelyaten/tech-writer/releases/download/v'+version+'/';
  const records={};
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
      if(join)join.update(data);
    }
    const value=h.digest('hex');
    if(length!==size || value!==expected)throw Error('Digest mismatch '+fileName);
    records[fileName]=value;
  }
  const out={records};
  if(parts?.checksumsOnly===true){
    if(Object.keys(parts).length!==1)throw Error('Conflicting mirror declaration');
    await one(assets.checksums.fileName,assets.checksums.sizeBytes,assets.checksums.sha256,null);
    return out;
  }
  for(const [kind,field] of [['installer','merged'],['portable','portableMerged']]){
    const rows=Array.isArray(parts)?(kind==='installer'?parts:null):parts[kind];
    const file=assets[kind];
    if(!rows){await one(file.fileName,file.sizeBytes,file.sha256,null);continue;}
    if(!Array.isArray(rows)||rows.length<2)throw Error('Missing volume list');
    const sha=crypto.createHash('sha256');
    for(const [index,p] of rows.entries()){
      if(p.name!==file.fileName+'.'+String(index+1).padStart(3,'0'))throw Error('Wrong volume sequence');
      await one(p.name,p.size,p.sha256,sha);
    }
    out[field]=sha.digest('hex');
    if(out[field]!==file.sha256)throw Error('Wrong combined digest '+kind);
  }
  await one(assets.checksums.fileName,assets.checksums.sizeBytes,assets.checksums.sha256,null);
  return out;
}
module.exports={verify};
if(require.main===module){
  const [manifest,volumes]=process.argv.slice(2);
  if(!manifest||!volumes)throw Error('Expected release manifest and volume descriptor');
  const v=read(volumes);
  verify(read(manifest),v.parts||v)
    .then(result=>console.log(JSON.stringify(result)))
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
