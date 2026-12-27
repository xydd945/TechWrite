// node tools/studio/pack.mjs <panel-directory> [output.dwpanel] [--watch]
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {buildSync} from 'esbuild';
import panelPackage from '../../ui/js/panel-package.js';

const args=process.argv.slice(2).filter(s=>s!=='--watch');
if(!args[0])throw Error('Specify a package source directory');
const dir=fs.realpathSync(args[0]);
const read=file=>fs.readFileSync(path.join(dir,file),'utf8');
function pack(){
  const manifest=JSON.parse(read('panel.json'));
  const entry=fs.existsSync(path.join(dir,'main.ts'))?'main.ts':'main.js';
  const js=buildSync({absWorkingDir:dir,entryPoints:[entry],bundle:true,format:'iife',platform:'browser',target:'es2022',
    write:false,legalComments:'inline',logLevel:'silent'});
  const data=panelPackage.parse({format:'digwriter.panel/1',manifest,html:read('panel.html'),css:read('panel.css'),main:js.outputFiles[0].text});
  const dest=path.resolve(args[1]||path.join(dir,manifest.id+'.dwpanel'));
  if(!dest.endsWith('.dwpanel'))throw Error('Use a .dwpanel file');
  const temp=dest+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(temp,JSON.stringify(data)+'\n',{flag:'wx'});fs.renameSync(temp,dest);}
  finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
  console.log(manifest.id,manifest.version,dest);
}
pack();
if(process.argv.includes('--watch')){
  let timer;
  fs.watch(dir,{recursive:true},(event,file)=>{
    if(!file||!/\.(?:js|ts|json|css|html)$/.test(file))return;
    clearTimeout(timer);
    timer=setTimeout(()=>{try{pack();}catch(err){console.error(err.message);}},140);
  });
}
