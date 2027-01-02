#!/usr/bin/env node
// Build and publish a synthetic manifest in a private copy. Never invoke git
// or a hosting provider from this test.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const qa=path.join(root,'.tmp-build/qa');
fs.mkdirSync(qa,{recursive:true});
const work=fs.mkdtempSync(path.join(qa,'release-meta-'));
function copy(file){
  fs.mkdirSync(path.dirname(path.join(work,file)),{recursive:true});
  fs.copyFileSync(path.join(root,file),path.join(work,file));
}
const read=name=>fs.readFileSync(path.join(work,name),'utf8');
const write=(name,data)=>fs.writeFileSync(path.join(work,name),JSON.stringify(data));
const run=(...args)=>execFileSync(process.execPath,args,{cwd:work,stdio:'pipe',encoding:'utf8',windowsHide:true});
try{
  for(const file of ['README.md','CHANGELOG.md','ui/assets/digwriter.svg','tools/release-docs.mjs',
    ...['app.js','index.html','style.css','check-data.js','releases.json','digwriter.svg'].map(name=>'site/'+name)])copy(file);
  const prior=JSON.parse(read('site/releases.json')).releases.filter(r=>r.statusLabel==='已发布');
  for (const item of prior)for(const ref of item.references)copy(ref.path);
  const version='99.42.1',date='2099-01-01',assets={};
  for(const [kind,name] of Object.entries({installer:'DigWriter_'+version+'_x64-setup.exe',
    portable:'DigWriter_'+version+'_x64-portable.zip',checksums:'SHA256SUMS-v'+version+'.txt',binary:'dig-writer.exe'})){
    const data=Buffer.from('test fixture '+kind);
    assets[kind]={fileName:name,sha256:require('node:crypto').createHash('sha256').update(data).digest('hex'),sizeBytes:data.length};
  }
  const manifest={version,date,assets,oldVersion:prior[0].version,keepHistory:true,
    title:'test build',summary:'Isolated metadata fixture for comparing the published state and local draft.',highlights:['This local check never uploads a file or contacts a service.'],verification:[{label:'test',value:'fixture'}],
    knownIssues:['local test']};
  const listing=()=>JSON.parse(read('site/releases.json')).releases;
  const check=()=>run('site/check-data.js');
  const doc='docs/reports/'+date+'-'+version+'-发布说明.md';
  const pre={...manifest,prepareHandbook:true};delete pre.assets;
  write('pre.json',pre);
  run('tools/release-docs.mjs','readme','pre.json');
  const handbook=read('CHANGELOG.md');
  assert.ok(handbook.includes(version)&&handbook.includes(manifest.highlights[0]));
  write('meta.json',manifest);
  run('tools/release-docs.mjs','apply','meta.json');
  assert.equal(read('CHANGELOG.md'),handbook,'Offline handbook inputs must not change after packaging');
  run('tools/release-docs.mjs','apply','meta.json');
  check();
  assert.deepEqual(listing().slice(1),prior);
  const built=listing()[0];
  assert.equal(built.statusLabel,'已构建');
  assert.equal(built.published,null);
  assert.ok(built.assets.every(a=>!a.url&&!a.giteeUrl));
  const files=Object.values(assets).slice(0,3);
  const data={
    github:{url:'https://github.com/xydd945/TechWrite/releases/tag/v'+version,publishedAt:date,
      assets:files.map(f=>({name:f.fileName,size:f.sizeBytes,digest:'sha256:'+f.sha256}))},
    gitee:{id:99,createdAt:date,attachments:files.map((f,i)=>({name:f.fileName,size:f.sizeBytes,id:i+1}))}
  };
  const publish=p=>{write('response.json',p);run('tools/release-docs.mjs','publish','meta.json','response.json');};
  for(const change of [x=>x.github.assets.pop(),x=>x.github.assets[1].digest='invalid',
    x=>x.gitee.attachments[0].size++,x=>x.gitee.attachments[0].id=null]){
    const invalid=structuredClone(data);
    change(invalid);
    assert.throws(()=>publish(invalid));
    assert.deepEqual(listing()[0],built);
    assert.doesNotMatch(read(doc),/两端均已发布/);
  }
  publish(data);check();
  assert.deepEqual(listing().slice(1),prior);
  assert.equal(listing()[0].statusLabel,'已发布');
  assert.ok(listing()[0].assets.every(a=>a.url&&a.giteeUrl));
  assert.ok(read(doc).includes('保留之前的发行版'));
  assert.equal(read(doc),read('dist/RELEASE_NOTES_v'+version+'.md'));
  const limited=structuredClone(data);
  limited.gitee.checksumsOnly=true;
  limited.gitee.attachments=limited.gitee.attachments.filter(a=>a.name===assets.checksums.fileName);
  assert.throws(()=>publish(limited));
  limited.gitee.verified={records:{[assets.checksums.fileName]:assets.checksums.sha256}};
  publish(limited);check();
  assert.equal(listing()[0].assets.filter(a=>a.giteeUrl).length,1);
  assert.ok(listing()[0].assets.every(a=>a.url&&(!a.giteeUrl||a.kind==='checksums')));
  assert(read(doc).includes('仅提供校验清单')&&read(doc).includes('releases/download/v'+version+'/'));
  assert(!read(doc).includes('两端均已发布'));
  const {split}=require('./split-installer.cjs');
  const dir=path.join(work,'parts');
  const installer=path.join(work,assets.installer.fileName);
  fs.writeFileSync(installer,'test fixture installer');
  const splitFile=split(installer,dir,12);
  assert.equal(splitFile.sha256,assets.installer.sha256);
  assert.equal(splitFile.parts.length,2);
  const mirror=structuredClone(data);
  mirror.gitee.installerParts=splitFile.parts;
  mirror.gitee.attachments=mirror.gitee.attachments.slice(1).concat(
    splitFile.parts.map((p,index)=>({name:p.name,size:p.size,id:index+10})));
  assert.throws(()=>publish(mirror));
  mirror.gitee.verified={records:{},merged:splitFile.sha256};
  for(const part of splitFile.parts)mirror.gitee.verified.records[part.name]=part.sha256;
  for(const item of files.slice(1))mirror.gitee.verified.records[item.fileName]=item.sha256;
  const reordered=structuredClone(mirror);
  reordered.gitee.installerParts.reverse();
  assert.throws(()=>publish(reordered));
  const corrupt=structuredClone(mirror);
  corrupt.gitee.verified.records[splitFile.parts[1].name]='0'.repeat(64);
  assert.throws(()=>publish(corrupt));
  publish(mirror);check();
  const setup=listing()[0].assets.find(a=>a.kind==='installer');
  assert.equal(setup.giteeUrl,null);
  assert.equal(setup.giteeParts.length,2);
  assert.ok(read(doc).includes('copy /b '));
  const zip=path.join(work,assets.portable.fileName);
  fs.writeFileSync(zip,'test fixture portable');
  const zipParts=split(zip,dir,12);
  const both=structuredClone(mirror);
  both.gitee.attachments=both.gitee.attachments.filter(a=>a.name!==assets.portable.fileName);
  both.gitee.portableParts=zipParts.parts;
  for(const [i,p] of zipParts.parts.entries()){
    both.gitee.attachments.push({name:p.name,size:p.size,id:30+i});
    both.gitee.verified.records[p.name]=p.sha256;
  }
  assert.throws(()=>publish(both));
  const partial=structuredClone(both);
  partial.gitee.portableIncomplete=partial.gitee.portableParts.slice(0,1);
  delete partial.gitee.portableParts;
  partial.gitee.attachments.pop();
  const broken=structuredClone(partial);
  broken.gitee.portableIncomplete[0].sha256='1'.repeat(64);
  assert.throws(()=>publish(broken));
  publish(partial);check();
  const available=listing()[0].assets.find(a=>a.kind==='portable');
  assert.equal(available.giteeUrl,null);assert(!available.giteeParts);
  assert(available.url.endsWith(assets.portable.fileName));
  assert(read(doc).includes('无法解压'));
  both.gitee.verified.portableMerged=zipParts.sha256;
  publish(both);check();
  assert.equal(listing()[0].assets.find(a=>a.kind==='portable').giteeParts.length,2);
  assert.equal((read(doc).match(/copy \/b /g)||[]).length,2);
  const historical=structuredClone(both);
  historical.gitee.retiredTags=['v'+version];
  assert.throws(()=>publish(historical));
  historical.gitee.retiredTags=prior.map(item=>item.gitTag);
  publish(historical);check();
  for(const [i,old] of listing().slice(1).entries()){
    assert.equal(old.published.gitee,null);
    assert.equal(old.published.github,prior[i].published.github);
    assert.deepEqual(old.assets.map(a=>a.url),prior[i].assets.map(a=>a.url));
    assert(old.assets.every(a=>!a.giteeUrl&&!a.giteeParts&&!a.giteeIncomplete));
  }
  fs.writeFileSync(path.join(dir,splitFile.parts[0].name),'wrong file');
  assert.throws(()=>split(installer,dir,12));
  assert.equal(fs.readFileSync(path.join(dir,splitFile.parts[0].name),'utf8'),'wrong file');
  console.log('Release metadata verified for drafts, rejected responses, full and split publications and retained downloads.');
} finally {
  if(fs.realpathSync(path.dirname(work))===fs.realpathSync(qa) && path.basename(work).startsWith('release-meta-'))
    fs.rmSync(work,{recursive:true,force:true});
}
