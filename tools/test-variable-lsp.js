// An LSP hover cannot start a service, resynchronize a file, or leak a
// temporary/remote editor. The transport here is a bounded in-memory stub.
'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {uri}=require('../ui/js/stdio-client');
let starts=0,calls=[],log=[],release,blocked=false;
const root='C:/Atlas',path=root+'/lane.py',language='python';
const editor={textDocument:{id:1},diagnostics(){}};
const state={root,path,language,editor,value:'mask = 3'};
const info=()=>({root,path,language,document:editor.textDocument});
const client={
  async request(method,args,options){
    if(method==='initialize'){
      assert(args.capabilities.textDocument.hover.contentFormat.includes('plaintext'));
      return {capabilities:{hoverProvider:true},serverInfo:{name:'Test LSP'}};
    }
    if(method==='shutdown')return null;
    assert.equal(method,'textDocument/hover');
    calls.push({args,options});
    if(blocked)await new Promise(resolve=>release=resolve);
    return {contents:['mask: int',{value:'\u003cimg src=bad onerror=run()\u003e'},'x'.repeat(5000)]};
  },
  async notify(method){log.push(method)},
  async close(){}
};
const SF={lab:{wb:{define(){},provide(){},refresh(){}},project:()=>root,handle:fn=>fn,reason:String},
  codeDesk:{current:()=>state},stdio:{uri,open:async()=>{starts++;return client}},
  basename:p=>p.split('/').at(-1),toast:e=>assert.fail(e)};
const document={addEventListener(){},getElementById(){return this}};
vm.runInNewContext(fs.readFileSync(require.resolve('../ui/js/language-tools.js'),'utf8'),
  {window:{SF},document,clearTimeout,setTimeout,console});
const service=SF.languageTools;
const ask=(values={},signal=new AbortController().signal)=>service.hover({...info(),...values},{line:0,column:2},signal);
(async()=>{
  assert.equal(await ask(),null);assert.equal(starts,0);
  await service.connect({language,program:'virtual'});
  const events=log.slice();assert.equal(starts,1);
  const result=await ask();
  assert.equal(result.title,'Test LSP');assert(result.text.startsWith('mask: int\n<img'));assert(result.text.length<=4096);
  assert.equal(JSON.stringify(calls[0].args),JSON.stringify({textDocument:{uri:uri(path)},position:{line:0,character:2}}));
  assert.equal(calls[0].options.timeout,1200);
  for(const bad of [{remote:true},{temp:true},{language:'tcl'},{path:root+'/other.py'},{document:{}},{root:'D:/Other'}]){
    assert.equal(await ask(bad),null);
  }
  const controller=new AbortController();controller.abort();
  assert.equal(await ask({},controller.signal),null);assert.equal(calls.length,1);assert.deepEqual(log,events);
  blocked=true;
  const pending=ask();
  editor.textDocument={id:2};state.value='mask = 7';service.activate(state);
  await new Promise(resolve=>setImmediate(resolve));release();
  assert.equal(await pending,null);
  const delayed=ask();
  await service.disconnect(language);release();assert.equal(await delayed,null);
  assert.equal(starts,1);assert.equal(await ask(),null);
  console.log('PASS local LSP hover capability, version, cancellation, transport boundaries and stale replies');
})().catch(e=>{console.error(e);process.exitCode=1});
