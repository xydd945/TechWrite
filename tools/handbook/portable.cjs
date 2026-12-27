#!/usr/bin/env node
'use strict';
// Build from the locked desktop output and the same approved handbook sources
// as the installer. Never stage a user's workspace or recurse over dist/.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {runtime}=require('./resources.cjs');
const JSZip=require('../../ui/vendor/drawio/js/jszip/jszip.min.js');
const {root,version,read,pack}=require('./sources.cjs');
const {build,reserve,writeArtifact,digest}=require('./build.cjs');
const filename='DigWriter_'+version+'_x64-portable.zip';
const displayFilename='DigWriter_'+version+'_x64-portable-x11.zip';
const dist=path.join(root,'dist');
function desktop() {
  const exe=read('src-tauri/target/release/dig-writer.exe');
  assert.equal(exe.toString('ascii',0,2),'MZ','Expected the Windows desktop app');
  for(const marker of ['DW_BENCH_SCRIPT','DigWriter.WorkbenchBenchmark','bench_report'])
    assert.ok(!exe.includes(marker),'Refusing to distribute a test app');
  assert.ok(exe.includes(Buffer.from('DigWriter\0','utf16le'))&&exe.includes(Buffer.from(version+'\0','utf16le')),
    'Desktop product or version mismatch');
  return exe;
}

async function payload(withDisplay=false) {
  const {book,files}=await build();
  const inputs=new Map([['dig-writer.exe',desktop()],['icon.ico',read('src-tauri/icons/icon.ico')],
    ['DigWriter-Guide.html',book],...files]);
  for(const file of runtime(withDisplay))inputs.set(file.slice('src-tauri/'.length),read(file));
  const names=new Set();
  for(const key of inputs.keys()) {
    const folded=key.toLowerCase();
    if(names.has(folded))throw Error('Case collision '+key);
    names.add(folded);
  }
  return inputs;
}

async function verify(bytes,inputs) {
  // Compare every decompressed byte with the requested inputs, including
  // pictures and the nested handbook. Do not extract any executable.
  const archive=await JSZip.loadAsync(bytes);
  assert.deepEqual(Object.keys(archive.files).sort(),[...inputs.keys()].sort());
  for(const [name,expected] of inputs) {
    const entry=archive.file(name);
    assert.ok(entry && entry.unsafeOriginalName===name,name);
    const extracted=await entry.async('nodebuffer');
    assert.equal(digest(extracted),digest(expected),name);
  }
  console.log('Verified',inputs.size,'portable files against build inputs');
}
async function main() {
  const args=process.argv.slice(2);
  const withDisplay=args.includes('--with-display');
  const artifact=withDisplay?displayFilename:filename;
  const flag=args.find(value=>value!=='--with-display');
  if(flag && !['--verify','--verify-binary'].includes(flag))throw Error('Use --verify or --verify-binary and optionally --with-display');
  if(flag==='--verify-binary') {
    const zip=await JSZip.loadAsync(fs.readFileSync(path.join(dist,artifact)));
    const members=Object.keys(zip.files).filter(name=>name.toLowerCase()==='dig-writer.exe');
    assert.deepEqual(members,['dig-writer.exe']);
    const entry=zip.file(members[0]);
    assert.equal(entry.unsafeOriginalName,members[0]);
    assert.equal(digest(await entry.async('nodebuffer')),digest(desktop()),'Portable binary mismatch');
    console.log('Portable desktop binary matches the release executable');
    return;
  }
  reserve(root);
  const inputs=await payload(withDisplay);
  if(flag) return verify(fs.readFileSync(path.join(dist,artifact)),inputs);
  const bytes=await pack(inputs);
  await verify(bytes,inputs);
  writeArtifact(dist,artifact,bytes);
}
module.exports={runtime,desktop,verify,filename,displayFilename,payload};
if(require.main===module)main().catch(err=>{console.error(err);process.exitCode=1;});
