// Exercise graph hydration with the checked-in manual, its images and sibling documents.
// Never traverse the current workspace, its user graph or build folders.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const dest = fs.realpathSync(process.argv[2]);
const parent = fs.realpathSync(path.join(root,'.tmp-workbench/profiles'));
if (!dest.startsWith(parent+path.sep) || path.basename(dest)!=='AtlasProject')
  throw Error('A new isolated test project is required');
const files = require('node:child_process').execFileSync('git',['ls-files','-z'],{cwd:root, encoding:'utf8'}).split('\0');
for (const file of files) {
  if (!file.endsWith('.md') && !file.startsWith('docs/example/images/')) continue;
  const src=path.join(root,file);
  const target=path.join(dest,file);
  if(!target.startsWith(dest+path.sep) || !fs.lstatSync(src).isFile()) throw Error('Unexpected workbench input');
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(src,target,fs.constants.COPYFILE_EXCL);
}

if(process.argv[3].startsWith('graphswitchcold')) {
  // Many small files, no bulk payload. Deliberately mimic a repository's
  // ignored WebView profiles without touching the user's profile or settings.
  const groups=process.argv[3].includes('large')?384:48;
  for (let n=0; n<groups; n++) {
    const dir=path.join(dest,'.tmp-workbench','profiles','temporary-'+n,'Default','Cache');
    fs.mkdirSync(dir,{recursive:true});
    const first=path.join(dir,'blob-0');
    fs.writeFileSync(first,'',{flag:'wx'});
    for(let i=1;i<256;i++) fs.linkSync(first,path.join(dir,'blob-'+i));
  }
}
const legacy=path.join(dest,'docs','example','Legacy.refs.json');
fs.writeFileSync(legacy,JSON.stringify({entries:[{key:'DGTEST123',text:'Project reference for a graph latency test.'}]}),{flag:'wx'});
