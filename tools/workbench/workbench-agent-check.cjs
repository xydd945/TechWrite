'use strict';
// Exercise the UI dispatcher with no network, provider, child or project writes.
const assert=require('node:assert/strict');
module.exports=async function({page,ev,wait,shot}){
  await ev('SF.workspaceReady');
  await page.evaluate(()=>{
    const id=crypto.randomUUID(),workspace=SF.appActions.getWorkspaceRoot();
    const state={runId:id,mode:'tools',authorization:{workspace,autoApprove:true}};
    const log=document.createElement('section');document.body.append(log);log.id='qa-controls';
    log.style.cssText='position:fixed;inset:64px auto auto 20px;z-index:8000;background:var(--paper);max-width:380px';
    const node=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls;n.textContent=text||'';return n;};
    const agent=SF.workbenchAgent.create({state,el:{log},node,removeEmpty(){},scrollToBottom(){}});
    const invoke=SF.api.invoke,answers=new Map();
    SF.api.invoke=(method,args)=>{
      if(method==='agent_workbench_reply'){
        answers.set(args.call,args);return Promise.resolve();
      }
      return invoke(method,args);
    };
    const request=async(tool,args={},call=crypto.randomUUID())=>{
      await agent.receive({type:'workbench_call',tool,args,workspace,runId:id,call});
      const got=answers.get(call);answers.delete(call);
      if(got?.error)throw Error(got.error);
      return got?.result;
    };
    window.lab={request,agent,state,id,workspace,log};
  });
  const call=(tool,args)=>page.evaluate(([tool,args])=>lab.request(tool,args),[tool,args]);
  const state=await call('catalog');
  assert.equal(state.presets.length,18);
  assert(state.panels.some(p=>p.id==='editor')&&state.panels.some(p=>p.id==='lab-pcie'));
  const failures=await page.evaluate(async()=>{
    const problems=[];
    for(const id of SF.layoutStudio.panels().keys()){
      try{const {panel}=await lab.request('inspect',{panel:id});if(panel.id!==id)problems.push([id,'invalid ID']);}
      catch(e){problems.push([id,String(e)])}
    }
    return problems;
  });
  console.log('Discovered panels',state.panels.length,'inspection failures',failures);
  assert.deepEqual(failures,[]);
  await assert.rejects(()=>call('panel',{action:'open',panel:'fake.unregistered'}));
  await assert.rejects(()=>call('invoke',{panel:'editor',command:'does.not.exist'}));
  await call('panel',{panel:'calc',action:'open'});await wait(240);
  assert((await call('inspect',{panel:'calc'})).controls.length>0,'calc controls missing');
  await call('panel',{panel:'calc',action:'lock'});
  assert.equal((await call('inspect',{panel:'calc'})).panel.locked,true);
  await call('panel',{panel:'calc',action:'unlock'});
  const handle=await ev("lab.request('inspect',{panel:'calc'}).then(s=>s.controls.find(c=>c.kind==='button').handle)");
  await page.evaluate(handle=>{lab.denied=lab.request('control',{panel:'calc',handle}).catch(e=>e.message);},handle);
  await page.locator('#qa-controls .agent-btn:not(.primary)').click({timeout:4000});assert.match(await ev('lab.denied'),/拒绝/);
  await assert.rejects(()=>call('control',{panel:'calc',handle}));
  await call('layout',{preset:'wave'});await wait(210);
  await ev('SF.scope.open(SF.samples.atlas());true');await wait(230);
  const added=await call('wave',{action:'state'});
  assert(added.names.length>0);
  const chosen=await call('wave',{action:'selectAll'});
  assert.equal(chosen.selected,added.displayed);
  await call('wave',{action:'color',names:[chosen.names[0]],color:'#EE55CC'});
  assert.equal(await page.evaluate(n=>SF.hdl._opts()[n].waveInk,chosen.names[0]),'#ee55cc');
  const pos=await call('wave',{action:'cursor',time:48});assert.equal(pos.time,48);
  const zoomed=await call('wave',{action:'zoom',time:8,end:120});assert(zoomed.view.b<=120);
  await call('invoke',{panel:'hdl',command:'wave.overview'});await wait(160);
  const full=await call('wave',{action:'state'});assert(full.view.b>120);
  await assert.rejects(()=>call('wave',{action:'add',names:['no.such.signal']}));
  await page.evaluate(()=>{lab.cancelled=lab.request('inspect',{panel:'hdl',includeText:true},'cancel-inspection');});
  await page.waitForFunction(()=>document.querySelector('#qa-controls .agent-card-actions'));
  await ev("lab.agent.receive({type:'workbench_cancel',call:'cancel-inspection'});true");
  assert.equal(await ev('lab.cancelled'),undefined);
  await ev('lab.agent.revoke();lab.state.mode="chat"');assert.equal(await call('catalog'),undefined);
  console.log('PASS catalog, presets, panel discovery, control expiry, denial, cancellation, waveform commands and chat isolation');
};
