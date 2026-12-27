#!/usr/bin/env node
// Plain sequential volumes for a release host with a per-file size limit.
// The original installer and the SHA256SUMS distributed on GitHub stay intact.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const chunkBytes=64*1024*1024;
function split(file,dest,limit=chunkBytes){
  const name=path.basename(file);
  if(!/^DigWriter_\d+\.\d+\.\d+_x64-(?:setup\.exe|portable\.zip)$/.test(name))throw Error('Unexpected release artifact name');
  if(!fs.lstatSync(file).isFile() || !Number.isSafeInteger(limit) || limit<=0)throw Error('Invalid input');
  const stat=fs.statSync(file);
  if(stat.size<=limit || stat.size>limit*999)throw Error('Volume count must be 2–999');
  if(!fs.existsSync(dest))fs.mkdirSync(dest,{recursive:true});
  if(!fs.lstatSync(dest).isDirectory())throw Error('Unexpected output directory');
  const input=fs.openSync(file,'r');
  const buffer=Buffer.allocUnsafe(limit);
  const parts=[];
  let offset=0;
  const original=crypto.createHash('sha256');
  const reassembled=crypto.createHash('sha256');
  try{
    while(offset<stat.size){
      const count=Math.min(limit,stat.size-offset);
      const bytes=buffer.subarray(0,count);
      if(fs.readSync(input,bytes,0,count,offset)!==count)throw Error('Short read');
      original.update(bytes);
      const part=name+'.'+String(parts.length+1).padStart(3,'0');
      const target=path.join(dest,part);
      if(!fs.existsSync(target))fs.writeFileSync(target,bytes,{flag:'wx'});
      if(!fs.lstatSync(target).isFile() || fs.statSync(target).size!==count)throw Error('Unexpected volume '+part);
      const stored=fs.readFileSync(target);
      if(!stored.equals(bytes))throw Error('Different file already present '+part);
      parts.push({name:part,size:count,sha256:hash(stored)});
      reassembled.update(stored);
      offset+=count;
    }
  }finally{fs.closeSync(input);}
  const sha256=original.digest('hex');
  if(reassembled.digest('hex')!==sha256)throw Error('Volume verification failed');
  return {name,size:stat.size,sha256,parts};
}
module.exports={split};
if(require.main===module){
  const [file,dest]=process.argv.slice(2);
  if(!file||!dest)throw Error('Provide an installer path and a volume directory');
  const volume=fs.statfsSync(path.dirname(path.resolve(file)));
  if(volume.bavail*volume.bsize<22*2**30+fs.statSync(file).size)throw Error('Low disk space on staging drive');
  console.log(JSON.stringify(split(path.resolve(file),path.resolve(dest))));
}
