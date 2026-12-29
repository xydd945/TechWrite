'use strict';
// Exercise the same Bash resolver with an empty PATH and inert local fixtures.
// This does not run a licensed executable, connect to a host or change profiles.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const src=fs.readFileSync('src-tauri/src/wave_service/fsdb.rs','utf8').replace(/\r\n/g,'\n');
const script=src.match(/script\.push_str\(r#"([\s\S]*?dw_resolve \|\| exit \$\?)\n"#\);/)?.[1];
assert(script,'missing resolver source');
const bash=process.env.DW_TEST_BASH||(process.platform==='win32'?
  path.join(process.env.LOCALAPPDATA,'DigWriterTools/msys64/usr/bin/bash.exe'):'/bin/bash');
const base=path.resolve('.tmp-build/qa');fs.mkdirSync(base,{recursive:true});
const dir=fs.mkdtempSync(path.join(base,'tool-resolve-'));
const mock=path.join(dir,"Verdi Set's");
const entries=['verdi','fsdb2vcd'];
try{
  fs.mkdirSync(path.join(mock,'bin'),{recursive:true});
  for(const name of entries)fs.writeFileSync(path.join(mock,'bin',name),'#!/bin/sh\nexit 74\n',{mode:0o700,flag:'wx'});
  function check(prefix,status,expected=''){
    const cmd='unset NOVAS_HOME VERDI_HOME VERDI_ROOT SNPS_VERDI_HOME; root="$PWD/Verdi Set\\x27s"; PATH=/empty; dw_requested=""; '.replace('\\x27',"'")+
      prefix+'\n'+script+'\nprintf "%s %s" "$dw_origin" "$dw_tool"';
    const result=spawnSync(bash,['--noprofile','--norc','-c',cmd],{
      windowsHide:true,encoding:'utf8',cwd:dir,env:{...process.env,BASH_ENV:'',ENV:'',CHERE_INVOKING:'1'}
    });
    if(result.error)throw result.error;
    assert.equal(result.status,status,prefix+' '+result.stderr.slice(0,100));
    if(!status){assert(result.stdout.startsWith(expected+' '),prefix+' '+result.stdout);assert(result.stdout.endsWith('/bin/fsdb2vcd'))}
  }
  check(':',69);
  check('PATH=./bin:.',69);
  check('VERDI_HOME="$root"',0,'Verdi');
  check('NOVAS_HOME="$root"',0,'Verdi');
  check('PATH="$root/bin"',0,'PATH');
  check('dw_requested="$root/bin/fsdb2vcd"',0,'manual');
  check('PATH="$root/bin"; dw_requested="$root/typo/fsdb2vcd"',67);
  console.log('PASS isolated Bash lookup with missing/relative PATH, Verdi roots, quoted manual paths and missing executable');
}finally{
  for(const name of entries){const file=path.join(mock,'bin',name);if(fs.existsSync(file))fs.unlinkSync(file)}
  fs.rmdirSync(path.join(mock,'bin'));fs.rmdirSync(mock);fs.rmdirSync(dir);
}
