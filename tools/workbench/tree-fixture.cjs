#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path');
const base=path.resolve(__dirname,'../../.tmp-workbench/profiles');
const root=path.resolve(process.argv[2]||'.');
if (!root.startsWith(base+path.sep) || path.basename(root)!=='AtlasProject') throw Error('Use run.ps1 -Case treesize');
const directory=path.join(root,'Cells');
fs.mkdirSync(directory,{recursive:true});
for(let i=0;i<10000;i++){
  const name='unit_'+String(i).padStart(5,'0');
  fs.writeFileSync(path.join(directory,name+'.sv'),'module '+name+'(input wire clk);\nendmodule\n');
}
