'use strict';
// Refresh the bundled file catalogue from a reviewed revision. Read only
// the tree and text labels. Do not execute upstream scripts or fetch assets.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source='imuncle/live2d',revision='b5caf5390c8c226f19c817ea37d5bc4452d85209';
const destination=path.resolve(__dirname,'../../ui/assets/assistant/imuncle-index.json');
async function read(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw Error('Cannot read index: HTTP '+r.status);
  return r.text();
}
async function build(){
  const base='https://raw.githubusercontent.com/'+source+'/'+revision+'/';
  const tree=JSON.parse(await read('https://api.github.com/repos/'+source+'/git/trees/'+revision+'?recursive=1'));
  assert.equal(tree.sha,revision);assert.equal(tree.truncated,false);
  const aliases=new Map();
  const labels=await read(base+'live2d_3/js/charData.js');
  for(const match of labels.matchAll(/"([^"\n]+)"\s*:\s*"([^"\n]+)"/g))aliases.set(match[2],match[1]);
  const names=new Map();
  for(const {type,path:file} of tree.tree){
    if(type!=='blob')continue;
    const match=file.match(/^(live2d_3\/)?model\/(.+)\/([^/]+\.json)$/i);
    if(!match)continue;
    const [,prefix,folder,config]=match;
    const version=prefix?3:2;
    if(version===3?!/\.model3\.json$/i.test(config):
      !/^(?:.*\.model|model(?:[_.\d].*)?|index\d*|.*\.settings|\d+)\.json$/i.test(config))continue;
    if(/(^|\/)(?:expr?|motions?|expressions?|mtn)(\/|$)/i.test(folder))continue;
    const key=version+'/'+folder;
    if(!names.has(key))names.set(key,{version,folder,name:version===3?aliases.get(folder):folder.split('/').slice(folder.split('/').length>2?-2:-1).join(' · '),files:[]});
    names.get(key).files.push(config);
  }
  const entries=[...names.values()].sort((a,b)=>a.version-b.version||a.name.localeCompare(b.name,'en',{numeric:true}));
  assert(entries.every(e=>e.name&&e.files.length));
  const bins=tree.tree.filter(t=>t.type==='blob'&&/\.moc3?$/i.test(t.path));
  const scope=row=>(row.version===3?'live2d_3/':'')+'model/'+row.folder+'/';
  assert(bins.every(t=>entries.some(row=>t.path.startsWith(scope(row)))));
  assert(entries.every(row=>bins.some(t=>t.path.startsWith(scope(row)))));
  fs.writeFileSync(destination,JSON.stringify({source,revision,entries},null,2)+'\n');
  for(const v of [2,3]){
    const part=entries.filter(r=>r.version===v);
    console.log('Cubism',v,part.length,'directories,',part.flatMap(r=>r.files).length,'candidate manifests');
  }
}
build().catch(e=>{console.error(e.message);process.exitCode=1});
