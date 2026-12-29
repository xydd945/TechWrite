#!/usr/bin/env node
// Scalable layout, isolated DigitalJS engine and the worker hand-off.
// Self-contained synthetic circuits. No compiler or user project required.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {layout,at,describe}=require('../ui/js/hdl-net-geometry');
const code=name=>fs.readFileSync(path.resolve(__dirname,'../ui',name),'utf8');
function runtime(){
  let finish,fail;
  const wait=new Promise((resolve,reject)=>{finish=resolve;fail=reject});
  const env={URL,location:new URL('https://tauri.localhost/js/hdl-scene.worker.js'),setTimeout,clearTimeout,
    console,performance,queueMicrotask,setInterval,clearInterval,TextEncoder,TextDecoder,structuredClone,
    postMessage(){},navigator:{userAgent:'test'},crypto:globalThis.crypto,dwDigitalReady:finish};
  env.self=env;
  const context=vm.createContext(env);
  const run=file=>vm.runInContext(code(file),context,{filename:file});
  env.importScripts=url=>{
    assert.equal(url,'https://tauri.localhost/vendor/hdl/digitaljs/285.main.js');
    run('vendor/hdl/digitaljs/285.main.js');
  };
  try{run('js/hdl-net-simulation.js');run('vendor/hdl/digitaljs/821.main.js')}catch(e){fail(e)}
  return wait.then(api=>net=>env.DWNetSimulation.build(net,api));
}
const wire=(a,b,to='in',from='out')=>({from:{id:a,port:from},to:{id:b,port:to}});
function pipeline(n){
  const block={devices:{clk:{type:'Input',bits:1,net:'clk'},data:{type:'Input',bits:1,net:'data'}},connectors:[]};
  for(let i=0;i<n;i++){
    const id='q'+i;
    block.devices[id]={type:'Dff',bits:1,polarity:{clock:true}};
    block.connectors.push(wire('clk',id,'clk'),wire(i?'q'+(i-1):'data',id));
  }
  block.devices.output={type:'Output',bits:1,net:'test_out'};
  block.connectors.push(wire('q'+(n-1),'output'));
  return block;
}
async function main(){
  const tests=pipeline(12000);
  const phases=[];
  const g=layout(tests,p=>phases.push(p));
  assert.equal(g.nodes.length,12003);assert.equal(g.edges.length,24001);
  assert.equal(phases.at(-1),100);
  assert(phases.every((p,i)=>i===0||p>phases[i-1]));
  for(const n of g.nodes){
    assert.equal(at(g,n.x+n.width/2,n.y+n.height/2),n);
    assert(n.x>=0&&n.y>=0&&n.x+n.width<=g.width&&n.y+n.height<=g.height);
  }
  assert.equal(at(g,-1,-1),undefined);
  assert.equal(g.byId.get('clk').targets.length,12000);
  const loop={devices:{a:{type:'Dff'},b:{type:'Not'},c:{type:'Not'}},connectors:[wire('a','b'),wire('b','a'),wire('c','c')]};
  const feedback=layout(loop);
  assert.equal(feedback.edges.length,3);
  assert.deepEqual(feedback.nodes.map(describe),layout(loop).nodes.map(describe));
  assert.throws(()=>layout({devices:{},connectors:[wire('a','b')]}),/网表/);
  const stage=(await runtime())(pipeline(17));
  const tick=clk=>stage.step([['data','1'],['clk',String(clk)],null]).output[0];
  tick(0);
  for(let i=0;i<16;i++){assert.notEqual(tick(1),1);tick(0)}
  assert.equal(tick(1),1);
  const nested={devices:{x:{type:'Input',bits:1,net:'in'},n:{type:'Not'},y:{type:'Output',bits:1,net:'out'}},
    connectors:[wire('x','n'),wire('n','y')]};
  const parent={devices:{src:{type:'Input',net:'start',bits:1},gate:{type:'Subcircuit',celltype:'gate'},
    dst:{type:'Output',net:'result',bits:1}},connectors:[wire('src','gate'),wire('gate','dst')],subcircuits:{gate:nested}};
  const sim=(await runtime())(parent);
  assert.equal(sim.step([['src','1'],null]).dst[0],0);
  assert.equal(sim.step([['src','0'],null]).dst[0],1);
  assert.equal(sim.read('/gate','n','out'),'1');
  const recipe=await import('../ui/js/hdl-synth.script.js');
  const makefile=fs.readFileSync(path.resolve(__dirname,'../sdk/hdl/Makefile'),'utf8');
  const steps=makefile.match(/^YOSYS_STEPS := (.*)$/m)[1].split('; ');
  const generated=recipe.buildScript('example',['top.sv'],{steps,captureRtl:true});
  assert(generated.includes('write_json rtl.json\ntechmap'));
  assert.throws(()=>recipe.buildScript('example',['top.sv'],{steps:['unknown']}),/步骤/);
  assert(!code('js/hdl-layout.js').includes('new Original().layout('),'no blocking ELK fallback');
  assert(!code('js/hdl-panels.js').includes('从工程生成'));
  console.log('PASS 12,003 cells / 24,001 wires, feedback, hit tests, nested simulation, 17 clock edges and Yosys recipe');
}
main().catch(e=>{console.error(e.stack?.slice(-850)||e);process.exitCode=1});
