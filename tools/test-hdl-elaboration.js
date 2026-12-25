#!/usr/bin/env node
/* Offline coverage of the parser and the single WASM worker scheduling contract. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

async function scheduling() {
  const instances=[];
  class Worker {
    constructor(url) {
      assert.equal(url,'js/hdl-synth.worker.js');
      this.sent=[];
      instances.push(this);
    }
    postMessage(data){this.sent.push(data);}
    reply(result) {
      const {id}=this.sent.at(-1);
      this.onmessage({data:{id,ok:true,result}});
    }
    terminate(){this.done=true;}
  }
  const window={};
  const timers=new Map();
  const file=path.join(__dirname,'../ui/js/hdl-engine.js');
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{
    window,Worker,DOMException,clearTimeout:id=>timers.delete(id),
    setTimeout:(cb,ms)=>{timers.set(ms,cb);return ms;}
  },{filename:file});
  const engine=window.SF.hdlEngine;
  const check=(text,more=[])=>engine.analyze([{rel:'x.sv',text},...more],'');
  const a=check('a'),abandoned=check('b'),later=check('a',[{rel:'b.sv',text:'b'}]);
  const syn=engine.synthesize({id:15,top:'m'});
  await assert.rejects(abandoned,{name:'AbortError'});
  assert.equal(engine.state().queued,2);
  const original=instances[0];
  assert.equal(original.sent.length,1);
  original.reply('first');
  assert.equal(await a,'first');
  assert.equal(original.sent.at(-1).kind,'synth');
  original.reply('graph');
  assert.equal((await syn).result,'graph');
  assert.equal(original.sent.at(-1).kind,'analyze');
  assert.equal('text' in original.sent.at(-1).sources[0],false);
  assert.equal(original.sent.at(-1).sources[1].text,'b');
  original.reply('new');
  assert.equal(await later,'new');
  assert.equal(engine.state().files,2);
  assert.deepEqual([...timers.keys()],[90000]);
  const aborted=check('c');
  const recovered=check('d');
  assert.equal(timers.size,0);
  engine.cancel('analyze');
  await Promise.all([aborted,recovered].map(p=>assert.rejects(p,{name:'AbortError'})));
  assert.equal(original.done,true);
  const retry=check('a');
  original.reply('late');
  assert.equal(instances[1].sent[0].sources[0].text,'a');
  instances[1].reply('recovered');
  assert.equal(await retry,'recovered');
  timers.get(90000)();
  assert.equal(engine.state().live,false);
  assert.equal(engine.state().files,0);
  const error=check('a');
  instances[2].onerror({preventDefault(){},message:'worker error'});
  await assert.rejects(error,/worker error/);
  const active=engine.synthesize({id:30}),queued=check('b');
  engine.dispose();
  await Promise.all([active,queued].map(p=>assert.rejects(p,{name:'AbortError'})));
  assert.equal(timers.size,0);
  assert.equal(instances.every(i=>i.done),true);
}

async function main() {
  await scheduling();
  const {runYosys}=await import('../ui/vendor/hdl/yosys/bundle.js');
  const {elaborate}=await import('../ui/js/hdl-elaborate.js');
  const {sourcesToTree,slangCommand,safeRelative}=await import('../ui/js/hdl-synth.script.js');
  const {packedBits}=await import('../ui/js/hdl-types.js');
  const cache=new Map();
  const read=(files,top='')=>elaborate(Object.entries(files).map(([rel,text])=>({rel,text})),top,runYosys,cache);
  const pin=(n,name)=>n.signals.find(s=>s.name===name);
  const file='范围/有 空格/span.sv',header='范围/有 空格/span.svh';
  const texts={[file]:'\x60include "span.svh"\nmodule span(input logic [\x60N-1:0] value);endmodule',
    [header]:'\x60define N 24\n'};
  const first=await read(texts);
  assert.equal(first.diagnostics.length,0);
  assert.equal(pin(first.nodes[0],'value').bits,24);
  assert.equal(pin(first.nodes[0],'value').line,2);
  const declaration=cache.get(file),changed=cache.get(header);
  assert.equal(pin((await read({...texts,[header]:'\x60define N 25\n'})).nodes[0],'value').bits,25);
  assert.equal(cache.get(file),declaration);
  assert.notEqual(cache.get(header),changed);
  const pkg=await read({
    'package.sv':'package data_pkg; typedef logic [22:0] v; endpackage',
    'test.sv':'/*module dummy;*/ module top(input data_pkg::v data,output logic [22:0] dout); data_pkg::v v1; assign dout=data; endmodule'
  });
  assert.equal(cache.has(file),false);
  assert.equal(pkg.modules.some(s=>s.name==='dummy'),false);
  assert.equal(pin(pkg.nodes.find(n=>n.name==='top'),'data').bits,23);
  assert.equal(pin(pkg.nodes.find(n=>n.name==='top'),'v1').bits,23);
  const array=await read({'cells.sv':[
    'module a(input logic [0:2][3:0] d,output logic [11:0] b); assign b=d; endmodule',
    'module top(input logic [31:0] dat, output logic [35:0] out);',
    'genvar i; generate for(i=0;i<3;i++) begin : G',
    'a uA(.d(dat[i+:12]),.b(out[i*12+:12])); end endgenerate',
    'endmodule'
  ].join('\n')},'top');
  const groups=array.nodes.filter(n=>n.kind==='group');
  assert.deepEqual(groups.map(n=>n.name),['G[0]','G[1]','G[2]']);
  for (const g of groups) {
    const child=array.nodes[g.children[0]];
    assert.equal(child.name,'uA');
    assert.equal(child.at.line,4);
    assert.equal(child.def.line,1);
    assert.equal(pin(child,'d').bits,12);
    assert.match(pin(child,'d').net,/dat\[.+\+:12\]/);
  }
  const nonansi=await read({'ports.v':'module va(a,b);input [3:0] a;output b; wire b;assign b=^a;endmodule'});
  assert.deepEqual(nonansi.nodes[0].signals.map(s=>[s.dir,s.bits]),[['input',4],['output',1]]);
  for(const prefix of [' /*中文*/ ',' /*中文🧰*/ ']) {
    const diag=await read({'错误.sv':'module bad(input logic x);\n'+prefix+'missing abc(.p(x));wire ;endmodule'});
    const issue=diag.diagnostics.find(d=>d.code==='UnknownModule');
    assert.ok(issue);
    assert.equal(issue.file,0);
    assert.equal(issue.line,2);
    assert.equal(issue.col,prefix.length+1);
    assert.equal(issue.end_col,issue.col+7);
  }
  for (const name of ['../unit.sv','dir/../unit.sv','/unit.sv','C:\\x.sv','a\nb.sv','a"b.sv'])
    assert.throws(()=>safeRelative(name),/无效/);
  assert.throws(()=>slangCommand('bad top',true),/顶层模块/);
  assert.throws(()=>sourcesToTree([{rel:'a.sv'},{rel:'a.sv'}]),/重复/);
  assert.throws(()=>sourcesToTree([{rel:'a.sv'},{rel:'a.sv/b.sv'}]),/目录/);
  assert.equal(packedBits('1 opaque',new Map([['1',{}]])),null);
  assert.equal(packedBits('1 cyclic',new Map([['1','1 cyclic']])),null);
  assert.equal(packedBits('logic signed [7:0][4:-1]'),48);
  console.log('HDL scheduling, incremental source cache, WASM elaboration and diagnostic coordinates passed');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
