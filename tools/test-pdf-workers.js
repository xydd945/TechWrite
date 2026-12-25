'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const path=require('node:path');
const source=name=>fs.readFileSync(path.join(__dirname,'../ui/js/'+name+'.js'),'utf8');

const lanes=[];
class FakeWorker {
  constructor() {this.messages=[];lanes.push(this);}
  postMessage(message) {assert.equal(this.messages.length,0);this.messages.push(message);}
  reply(op,value) {
    const msg=this.messages.shift();
    assert.equal(msg.op,op);
    this.onmessage({data:{id:msg.id,value}});
  }
  terminate() {this.closed=true;}
}
const scope={SF:{},navigator:{hardwareConcurrency:8},URL,Worker:FakeWorker,
  document:{baseURI:'https://fixture.invalid/'},ImageData:class {}};
scope.window=scope;
vm.runInNewContext(source('pdf-pool'),scope);
const pool=scope.SF.pdfWorkers;
const doc={numPages:1,first:{width:800,height:600},bytes:32};
async function checkPool() {
  const open=()=>pool.open({url:'memory'},(width,height,scale)=>({width,height,scale}));
  const left=open(),right=open(),third=open();
  assert.equal(lanes.length,2);
  lanes[0].reply('open',doc);lanes[1].reply('open',doc);lanes[0].reply('open',doc);
  const [a,,c]=await Promise.all([left.promise,right.promise,third.promise]);
  const page=await a.getPage(1),other=await c.getPage(1);
  const one=page.getTextContent({background:true});
  const two=other.getTextContent({background:true});
  const old=other.render({});
  old.cancel();
  await assert.rejects(old.promise,{name:'RenderingCancelledException'});
  const next=page.render({});
  lanes[0].reply('text',23);
  lanes[0].reply('paint',{});
  lanes[0].reply('text',42);
  await next.promise;
  assert.deepEqual(await Promise.all([one,two]),[23,42]);
  const pending=page.getAnnotations();
  left.destroy();
  await assert.rejects(pending,{name:'RenderingCancelledException'});
  lanes[0].reply('links',[]);
  lanes[0].reply('close',null);
  assert.equal(pool.stats().documents,2);
  assert.equal(lanes[0].closed,undefined);
  const failed=other.getAnnotations();
  lanes[0].onerror({message:'fixture stop',preventDefault(){}});
  await assert.rejects(failed,/fixture stop/);
  third.destroy();right.destroy();right.destroy();
  assert.equal(pool.stats().workers,0);
  assert.ok(lanes.every(l=>l.closed));
}

function checkSearch() {
  let reply;
  const self={postMessage:response=>{reply=response;}};
  vm.runInNewContext(source('pdf-search-worker'),{self});
  self.onmessage({data:{source:'clk',flags:'gi',pages:['clk '.repeat(23000),'😊Clk','DATA']}});
  assert.equal(reply.results[0].length,46000);
  assert.deepEqual([...reply.results[1]],[2,5]);
  assert.equal(reply.results[2].length,0);
  self.onmessage({data:{source:'(?=.)',flags:'g',pages:['ABC']}});
  assert.equal(reply.results[0].length,0);
  self.onmessage({data:{source:'[',flags:'g',pages:['abc']}});
  assert.ok(reply.error);
}
checkPool().then(()=>{checkSearch();console.log('PDF worker queue, lifetime, search and offsets passed');})
  .catch(error=>{console.error(error);process.exitCode=1;});
