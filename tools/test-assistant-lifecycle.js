#!/usr/bin/env node
// Exercise inverted IPC completion order, stale replies and retry authorization.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const path=require('node:path');
async function main(){
  const {window:w}=new JSDOM('<body><div></div><textarea></textarea></body>',{runScripts:'outside-only',pretendToBeVisual:true});
  const calls=[],errors=[];
  const SF=w.SF={
    api:{invoke(name,args){return new Promise((resolve,reject)=>calls.push({name,args,resolve,reject}));}},
    appActions:{getWorkspaceRoot:()=>'/Atlas'}
  };
  for(const file of ['ai-context','ai-chat']){
    w.eval(fs.readFileSync(path.join(__dirname,'../ui/js/'+file+'.js'),'utf8'));
  }
  const el={input:w.document.querySelector('textarea'),log:w.document.querySelector('div')};
  const state={mode:'chat',config:{baseUrl:'http://localhost:8000/v1',modelId:'Test'},totalTurns:0,totalSteps:0};
  const node=(tag,cls,text)=>{
    const v=w.document.createElement(tag);v.className=cls;if(text!=null)v.textContent=text;return v;
  };
  const refs={history:true,take:()=>[],restore(){},count:0};
  const plain=SF.plainChat.create({el,state,node,attachments:refs,refresh(){},fail:e=>errors.push(e),
    setBusy:b=>state.busy=b,append:(role,text)=>{const v=node('div',role,text);el.log.append(v);return v;},
    render:s=>node('div','markdown',s),reset(){},updateUsage(){}});
  const first=plain.send('hello');
  assert.equal(calls.length,1);
  const firstId=calls[0].args.chat.requestId;
  const stop=plain.stop();
  assert.equal(calls[1].args.requestId,firstId);
  assert.equal(state.busy,false);
  const second=plain.send('hello again');
  assert.equal(calls.length,2,'new prompt must wait behind delayed stop');
  plain.event({type:'delta',sessionId:state.sessionId,requestId:firstId,text:'STALE'});
  calls[0].resolve({saved:true,text:'SUPERSEDED'});
  await first;
  assert.equal(state.busy,true);
  calls[1].resolve();await stop;
  assert.equal(calls.length,3);
  assert.equal(calls[2].args.text,'hello again');
  calls[2].resolve({kind:'partial',saved:false,text:'partial text',warning:'interrupted'});
  await second;
  assert.match(el.log.textContent,/partial text/);
  assert.doesNotMatch(el.log.textContent,/STALE|SUPERSEDED/);
  assert.equal(state.totalTurns,0);
  state.config.modelId='Elsewhere';
  el.log.querySelector('.ai-retry').click();
  assert.equal(el.input.value,'');
  assert.equal(errors.length,1);
  const last=plain.send('final');
  calls[3].resolve({kind:'chat',text:'complete',saved:true,history:0});await last;
  assert.equal(state.busy,false);assert.equal(state.totalTurns,1);
  assert.equal(el.log.querySelector('.markdown').textContent,'complete');
  w.close();
  console.log('assistant lifecycle: cancellation barrier, stale events, partial results and retry OK');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
