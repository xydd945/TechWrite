// Build the revision shown in the manual only in a newly allocated, local
// Atlas worktree. Do not use configuration or identity from the host.
'use strict';
const fs=require('node:fs'),p=require('node:path'),{execFileSync}=require('node:child_process');
const dir=fs.realpathSync(process.argv[2]);
const user=p.dirname(dir),base=p.resolve(__dirname,'../../.tmp-workbench/profiles');
if(p.dirname(user)!==base || p.basename(dir)!=='AtlasProject' ||
    fs.readFileSync(p.join(user,'.bench-owner'),'utf8')!=='DigWriter WebView2 fixture v1 '+p.basename(user))
  throw Error('Only a new guide fixture may be used');
const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0'};
for(const key of Object.keys(env)){
  if(/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|CONFIG_COUNT|AUTHOR_.*|COMMITTER_.*)$/i.test(key))delete env[key];
}
const git=(...args)=>execFileSync('git',['-c','user.name=Atlas Lab','-c','user.email=lab@atlas.invalid',
  '-c','core.autocrlf=false','-c','core.hooksPath=NUL','-c','commit.gpgSign=false',...args],
  {cwd:dir,env,windowsHide:true,encoding:'utf8'});
if(p.resolve(git('rev-parse','--show-toplevel').trim())!==dir || git('remote').trim())throw Error('Wrong guide repository');
fs.writeFileSync(p.join(dir,'.gitignore'),'.digwriter/\n.sf-desk/\n');
if(process.argv.includes('--patch')){
  const path=p.join(dir,'bus[31].tsv');
  function revision(tag){
    const items=Array.from({length:48000},(_,i)=>{
      const number=i+1;
      return '数据通道\tBUS_'+String(number).padStart(5,'0')+'\t'+(number%12===0?tag:'base')+'\tADC_CLK';
    });
    fs.writeFileSync(path,items.join('\n')+'\n');
  }
  revision('R0');
  git('add','--','.');
  git('commit','--quiet','-m','Atlas • 初始通道表');
  revision('R1');
  git('-c','core.quotePath=false','--literal-pathspecs','add','--','bus[31].tsv');
  git('commit','--quiet','-m','Atlas • 复核第 12 通道');
  revision('R2');
  process.exit(0);
}
const target=p.join(dir,'rtl','capture_lane.sv'),source=fs.readFileSync(target,'utf8');
const prior=source.replaceAll('enable && adc_valid','enable');
if(prior===source)throw Error('Atlas fixture changed');
fs.writeFileSync(target,prior);
git('add','--','.');
git('commit','--quiet','-m','Atlas • 采样通道初稿');
fs.writeFileSync(target,source);
