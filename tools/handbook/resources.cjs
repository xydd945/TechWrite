'use strict';
const {execFileSync} = require('node:child_process');
const path=require('node:path');
const {root,read}=require('./sources.cjs');
const prefix='src-tauri/resources/';

// Enumerate tracked resource names only. Rebuilt binaries come from the working
// tree. In particular, an X server can leave a local diagnostic log next to its
// executable; an installer must not pick it up via a wildcard.
function runtime(includesDisplays=false) {
  const dirs=['billion-context','ai-tools','digwriter-server'];
  if(includesDisplays)dirs.push('xserver','xorg');
  const paths=dirs.map(dir=>prefix+dir+'/');
  const raw=execFileSync('git',['ls-files','-z','--',...paths],{
    windowsHide:true,encoding:'utf8',cwd:root,maxBuffer:8*1024**2
  });
  const files=raw.split('\0').filter(Boolean);
  for(const dir of paths)
    if(!files.some(f=>f.startsWith(dir)))throw Error('Missing Git resources under '+dir);
  const unique=new Set();
  for(const f of files) {
    if(!paths.some(p=>f.startsWith(p)) || path.posix.normalize(f)!==f ||
        /[\\{}:"<>?*\x00-\x1f|]|(?:^|\/)\.\.(?:\/|$)|\.(?:tmp|log|pyc)$/i.test(f) ||
        unique.has(f.toLowerCase()))throw Error('Invalid package resource name');
    unique.add(f.toLowerCase());
  }
  return files;
}

function installer() {
  const entries=runtime(true);
  const lines=entries.map(f=>{
    read(f); // also rejects missing inputs, symlinks and paths outside the checkout
    const rel=f.slice(prefix.length);
    const dir=path.posix.dirname(rel).replaceAll('/','\\');
    return 'Source: "..\\resources\\'+rel.replaceAll('/','\\')+'"; DestDir: "{app}\\'+dir+'"; Flags: ignoreversion';
  });
  return {
    source:Buffer.from('\uFEFF'+lines.join('\r\n')+'\r\n'),
    inventory:Buffer.from(JSON.stringify(entries.map(file=>file.slice(prefix.length))))
  };
}

module.exports={runtime,installer};
