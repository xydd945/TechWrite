'use strict';
// Host-bound resume references must not turn into shell recipes, or follow
// a different user, root or server key when another host signs in.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const data=require('../ui/js/verification-data');
const root='C:/Atlas',records=new Map(),db=new Map(),reads=[];
const source=fs.readFileSync(require.resolve('../ui/js/remote-runs.js'),'utf8');
const conn={sessionId:'old',user:'tester',host:'test.invalid',port:22,connected:true,fingerprint:'fp1',label:'tester@test.invalid'};
const job={id:'979f02ae-1329-43b9-9183-62c81d65daba',owner:root,target:'sim',file:'Makefile',directory:'/tmp/example',started:1,remote:conn,variables:{TOKEN:'not-for-storage'},text:'secret output'};
const SF={lab:{read:(k,d)=>db.get(k)||d,save:(k,v)=>{db.set(k,v);return true},handle:fn=>fn},
  verificationData:data,hdlWorkflow:{tasks:()=>[...records.values()],adopt:r=>records.set(r.id,r),
    changed(){},diagnostics:require('../ui/js/hdl-workflow').diagnostics},
  remoteWorkspace:{endpoint:c=>JSON.stringify([c.host,c.port,c.user,c.fingerprint])},
  appActions:{getWorkspaceRoot:()=>root},remote:{sessionInfo:id=>({...conn,sessionId:id})},
  verification:{update(){},products:async()=>[]},
  api:{async invoke(cmd,args){
    assert.equal(cmd,'ssh_workspace_job');reads.push(args);
    if(args.offset===0)return {next:7,data:'DW_CASE',more:true,code:null};
    return {next:61,data:' {"test":"example","seed":"42","status":"FAIL"}\n',more:false,code:0};
  }}
};
function boot(){vm.runInNewContext(source,{window:{SF},setTimeout});return SF.remoteRuns}
(async()=>{
  boot().track(job);
  assert(!/not-for-storage|secret output|TOKEN|sessionId/.test(JSON.stringify([...db.values()])));
  const session=boot();
  for(const bad of [{user:'other'},{host:'unrelated'},{port:2222},{fingerprint:'changed'},{connected:false}])
    session.connected({...conn,...bad});
  assert.equal(reads.length,0);
  const current={...conn,sessionId:'fresh'};
  session.connected(current);session.connected(current);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(reads.map(r=>r.offset),[0,7]);
  assert(reads.every(r=>r.sessionId==='fresh'&&r.id===job.id));
  const restored=records.get(job.id);
  assert(restored.resumed&&!restored.live&&restored.status==='error');
  assert.equal(restored.cases[0].seed,'42');
  boot().connected(current);assert.equal(reads.length,2);
  console.log('PASS remote task recovery, fingerprint/user/port checks, incremental log, duplicate connection and private metadata');
})().catch(e=>{console.error(e);process.exitCode=1});
