#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const calls=[];
const context=vm.createContext({window:{__TAURI__:{core:{invoke:(command,args)=>{calls.push({command,args});return Promise.resolve({});}}}}});
for(const file of ['api.js','refs.js']){
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui/js',file),'utf8'),context,{filename:file});
}
const {api,refs}=context.window.SF;
const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function test(){
  refs.setWorkspace('A');
  assert.equal(calls.length,0);
  const original=api.refsBootstrap;
  await original();
  assert.equal(calls[0].args.root,'A');
  let finish;
  api.refsBootstrap=()=>new Promise(resolve=>finish=resolve);
  const first=refs.ensureLoaded();
  assert.equal(first,refs.ensureLoaded());
  await settle();
  refs.setWorkspace('B');
  assert.equal(refs.items().length,0);
  const second=refs.ensureLoaded();
  const prior=finish;
  await settle();
  prior();
  await first;
  assert.equal(calls.length,1,'retired workspace must not query the next library');
  assert.equal(refs.ensureLoaded(),second,'old completion cannot clear the new request');
  finish();await second;
  assert.deepEqual(calls.slice(1).map(c=>[c.command,c.args.root]),[['refs_libraries','B'],['refs_list','B']]);
  api.refsBootstrap=original;
  let reject;
  api.refsList=()=>new Promise((_,fail)=>{reject=fail;});
  const late=refs.ensureLoaded(true);
  await settle();
  refs.setWorkspace('C');
  api.refsList=async()=>({items:[{id:'hardware',citationKey:'DGTEST123'}]});
  await refs.ensureLoaded();
  reject(Error('old workspace closed'));await late;
  assert.equal(refs.lastError(),'');
  assert.equal(refs.itemByKey('dgtest123').id,'hardware');
  let save;
  api.refsUpsert=()=>new Promise(resolve=>save=resolve);
  const saving=refs.saveItem({id:'test',title:'test',citationKey:'abc'});
  refs.setWorkspace('D');
  save({});
  await assert.rejects(saving,/工作区/);
  assert.equal(refs.items().length,0);
  api.refsBootstrap=async()=>{throw Error('busy');};
  await refs.ensureLoaded();assert.equal(refs.lastError(),'busy');
  api.refsBootstrap=original;
  await refs.ensureLoaded();assert.equal(refs.lastError(),'');
  assert.equal(refs.itemByKey('DGTEST123').id,'hardware');
  console.log('reference workspace isolation verified');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
