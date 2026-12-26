// Isolated repository. No remotes, host config, inherited work tree or hooks.
'use strict';
const fs=require('node:fs');
const p=require('node:path');
const {execFileSync}=require('node:child_process');
const workspace=p.resolve(process.argv[2]),repo=p.dirname(workspace),profile=p.dirname(repo);
const profiles=p.resolve(__dirname,'../../.tmp-workbench/profiles');
if(p.dirname(profile)!==profiles || p.basename(repo)!=='ScopeRepo' || p.basename(workspace)!=='AtlasProject' ||
    fs.readFileSync(p.join(profile,'.bench-owner'),'utf8')!=='DigWriter WebView2 fixture v1 '+p.basename(profile))
  throw Error('Use run.ps1 with a new owned benchmark profile');
if(fs.existsSync(p.join(repo,'.git'))) throw Error('Fresh project needed');
const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0'};
for (const key of Object.keys(env)) if (/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|CONFIG_COUNT)$/i.test(key))delete env[key];
const git=(...args)=>execFileSync('git',['-c','user.name=Atlas Lab','-c','user.email=local@atlas.invalid',
  '-c','core.autocrlf=false','-c','core.hooksPath=NUL','-c','commit.gpgSign=false',...args],
  {cwd:repo,env,windowsHide:true,encoding:'utf8'});
function put(path,body){fs.writeFileSync(p.join(repo,path),body+'\n');}
git('init','--quiet','--template=','-b','atlas');
if (p.resolve(git('rev-parse','--show-toplevel').trim())!==repo)throw Error('Wrong fixture root');
git('config','--local','commit.gpgSign','false');
git('config','--local','core.autocrlf','false');
git('config','--local','core.hooksPath',p.join(repo,'.git/private-test-hooks'));
put('.gitignore','**/.digwriter/\n**/.sf-desk/\n**/.digwriter*/');
put('AtlasProject/data[2].sv','// bracket original');
put('AtlasProject/data2.sv','// neighbor original');
put('AtlasProject/ADC 中文.md','# 校准');
put('outside.md','# review outside');
git('add','--','AtlasProject','.gitignore','outside.md');
git('commit','--quiet','-m','Atlas first capture');
put('outside.md','# untouched channel configuration');
git('add','--','outside.md');
git('commit','--quiet','-m','Sibling-only update');
put('outside.md','# configuration not in subfolder');
put('AtlasProject/data[2].sv','// bracket changed');
put('AtlasProject/data2.sv','// neighbor changed');
put('AtlasProject/ADC 中文.md','# 校准记录');
const sibling=p.join(repo,'sensors');
fs.mkdirSync(sibling);
for(let i=0;i<2000;i++)put('sensors/port-'+i+'.sv','// synthetic fixture '+i);
