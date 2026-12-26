#!/usr/bin/env node
'use strict';
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {root,brand,content,read,supplement} = require('./sources.cjs');
const {render} = require('./render.cjs');
const template = require('./template.cjs');

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('base64');
}
const types = {'.zip':'application/zip','.pdf':'application/pdf','.gif':'image/gif',
  '.webp':'image/webp','.png':'image/png','.ico':'image/x-icon','.svg':'image/svg+xml',
  '.json':'application/json'};
function encode(file,bytes) {
  if(!bytes?.length)throw Error('Missing asset '+file);
  return 'data:'+(types[path.extname(file)]||'text/plain;charset=utf-8')+';base64,'+bytes.toString('base64');
}
async function build() {
  const data=content();
  const {html,assets}=render(data);
  const {atlas,copyright}=await supplement(data.files);
  const css=read('tools/handbook/reader.css').toString('utf8').replaceAll('\r\n','\n');
  const reader=read('tools/handbook/reader.js').toString('utf8').replaceAll('\r\n','\n');
  if(/<\/(?:script|style)\b/i.test(css+reader))throw Error('Unexpected inline closing tag');
  const resources={};
  for (const key of assets) {
    const bytes=key==='Atlas.zip'?atlas:key==='DigWriter-Licenses.zip'?copyright:data.files.get(key);
    resources[key]=encode(key,bytes);
  }
  const payload=JSON.stringify(resources).replaceAll('<','\\u003c');
  const policy="default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; "+
    "img-src data:; script-src 'sha256-"+digest(reader)+"'; style-src 'sha256-"+digest(css)+"'";
  const book=Buffer.from(template({html,css,reader,policy,assets:payload,logo:encode(brand,data.files.get(brand))}));
  return {book,atlas,copyright,files:data.files};
}

function reserve(dir,minimumGiB=20) {
  const volume=fs.statfsSync(dir);
  if(volume.bavail*volume.bsize<minimumGiB*1024**3) throw Error('Keep '+minimumGiB+' GiB free on the build volume.');
}

// Write a sibling, validate its digest before replacing the previous artifact,
// and discard only the file uniquely created by this invocation.
function writeArtifact(dest,name,bytes) {
  if(!/^[\w.-]+$/.test(name)||name.startsWith('.'))throw Error('Invalid artifact filename');
  reserve(root);
  fs.mkdirSync(dest,{recursive:true});
  if(fs.realpathSync(dest).toLowerCase()!==path.resolve(dest).toLowerCase())throw Error('Refusing linked output '+dest);
  const final=path.join(dest,name);
  const tmp=path.join(dest,'.dw-'+randomUUID()+'.tmp');
  if(fs.existsSync(final)&&!fs.lstatSync(final).isFile())throw Error('Unexpected artifact path '+final);
  let created=false;
  try {
    const fd=fs.openSync(tmp,'wx');
    created=true;
    try {
      fs.writeFileSync(fd,bytes);
      fs.fsyncSync(fd);
    } finally {fs.closeSync(fd);}
    if(digest(fs.readFileSync(tmp))!==digest(bytes))throw Error('Output verification failed for '+name);
    fs.renameSync(tmp,final);
    created=false;
  } finally {
    if(created)fs.unlinkSync(tmp);
  }
  console.log(name,bytes.length,'bytes');
}
async function main() {
  const arg=process.argv[2];
  if(arg && !['--check','--installer'].includes(arg))throw Error('Use --check, --installer or no arguments');
  reserve(root);
  const {book,atlas,copyright}=await build();
  if(arg==='--check') {
    console.log('Built book in memory',book.length,'bytes');
    return;
  }
  const dest=path.join(root,arg==='--installer'?'src-tauri/inno/launcher/target/package':'dist');
  writeArtifact(dest,'DigWriter-Guide.html',book);
  if(arg==='--installer'){
    const {source,inventory}=require('./resources.cjs').installer();
    writeArtifact(dest,'DigWriter-Licenses.zip',copyright);
    writeArtifact(dest,'package-resources.iss',source);
    writeArtifact(dest,'package-resources.json',inventory);
  }
  else writeArtifact(dest,'Atlas.zip',atlas);
}
module.exports={build,reserve,writeArtifact,digest};
if(require.main===module)main().catch(err=>{console.error(err);process.exitCode=1;});
