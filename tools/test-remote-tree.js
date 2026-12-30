// Browser-side transfer contract. All bytes are synthetic.
'use strict';
const assert=require('node:assert/strict');
const {capture,expand,component,suggest,uploadFile}=require('../ui/js/remote-tree.js');
const local=(name,content,relative='')=>Object.assign(new Blob([content]),{name,webkitRelativePath:relative});
function directory(name,...pages){
  return {name,isDirectory:true,createReader:()=>({readEntries:cb=>queueMicrotask(()=>cb(pages.shift()||[]))})};
}
const entry=file=>({name:file.name,isFile:true,file:cb=>cb(file)});
const scope={sessionId:'loop',root:'/lab',path:'/lab/dst'};
(async()=>{
  for(const name of ['',null,'.','..','a/b','a\\b','x\ny','x\0'])assert.throws(()=>component(name));
  assert.equal(component('  A[1].sv'),'  A[1].sv');
  const names=new Set(['test.sv','test - 副本.sv','.gitignore','dir.d']);
  assert.equal(suggest('test.sv',names,false),'test - 副本 (2).sv');
  assert.equal(suggest('.gitignore',names,false),'.gitignore - 副本');
  assert.equal(suggest('dir.d',names,true),'dir.d - 副本');
  let open=true;
  const event={items:[{kind:'file',webkitGetAsEntry(){
    assert(open);
    return directory('设计',[entry(local('a.sv','sv'))],[directory('empty'),directory('ip',[entry(local('b.v','b'))])]);
  }}]};
  const items=capture(event);open=false;
  const folder=await expand(items);
  assert.deepEqual(folder.roots,['设计']);
  assert.deepEqual(folder.dirs.sort(),['设计','设计/empty','设计/ip']);
  assert.deepEqual(folder.files.map(f=>f.path).sort(),['设计/a.sv','设计/ip/b.v']);
  assert.equal(folder.size,3);
  const picker=await expand(capture({files:[local('a','x','a/b/c/a'),local('b','y','a/b/d/b')]}));
  assert.deepEqual(picker.dirs.slice(0,2),['a','a/b']);
  await assert.rejects(expand([local('n','z','../a/n')]));
  await assert.rejects(expand([local('a',''),local('a','')]));
  await assert.rejects(expand([local('a','x'),directory('a')]));
  await assert.rejects(expand([local('n','z')],{aborted:true}),{name:'AbortError'});
  const bytes=Buffer.alloc(1051222,0xf1);
  const file=local('big.bin',bytes);
  const received=[],actions=[];
  let offset=0,broken=false,stop=false;
  const api={async invoke(cmd,args,opt){
    actions.push(cmd);
    if(cmd==='ssh_tree_upload_start'){
      assert.equal(args.path,'/lab/dst/a/big.bin');assert.equal(args.size,file.size);
      return 'job';
    }
    if(cmd==='ssh_tree_upload_chunk'){
      assert.deepEqual(opt.headers,{'x-dw-upload':'job','x-dw-offset':String(offset)});
      assert(args instanceof ArrayBuffer&&args.byteLength<=524288);
      received.push(Buffer.from(args));
      offset+=args.byteLength;
      return broken?offset-1:offset;
    }
    assert.equal(cmd,'ssh_tree_upload_finish');assert.equal(args.id,'job');
    assert.equal(args.commit,!broken&&!stop);
    return offset;
  }};
  const send=()=>uploadFile(api,scope,{path:'a/big.bin',file},()=>{
    if(stop&&offset)throw Error('disconnected');
  },done=>assert.equal(done,offset));
  await send();
  assert.equal(received.length,3);assert.deepEqual(Buffer.concat(received),bytes);
  broken=true;offset=0;await assert.rejects(send(),/位置/);
  assert.equal(actions.at(-1),'ssh_tree_upload_finish');
  broken=false;stop=true;offset=0;await assert.rejects(send(),/disconnected/);
  assert.equal(actions.at(-1),'ssh_tree_upload_finish');
  console.log('Remote tree paths, paged folder traversal, empty directories, collision naming, streaming and cleanup passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
