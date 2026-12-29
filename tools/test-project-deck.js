'use strict';
const assert=require('node:assert/strict'),boot=require('./lib-ui-boot');
(async()=>{
  const app=boot({dock:true}),win=app.window,d=win.document;
  const $=s=>d.querySelector(s);
  try{
    await app.waitFor(()=>win.SF?.dock?.isActive(),10000);
    const {workbench:wb,hdlWorkflow:flow,api,hdl}=win.SF;
    const root=win.SF.appActions.getWorkspaceRoot().replace(/\\/g,'/'),calls=[];
    const files=new Map([
      ['Makefile.fpga','.DEFAULT_GOAL := vcs\ninclude opts.mk\n.PHONY: vcs build\nbuild: ## assemble\nvcs: build ## test\n\t@echo "vcs"'],
      ['opts.mk','aux: ## compile helpers\n\t@echo test\n']
    ]);
    const invoke=api.invoke;
    api.invoke=async(name,args)=>{
      if(name==='hdl_info')return {directory:root,files:[...files.keys()],make:'make',verilator:'verilator'};
      if(name==='plugin:dialog|open')return root+'/Makefile.fpga';
      if(name==='hdl_run'){calls.push(args);return 0;}
      if(name==='hdl_limit')return null;
      return invoke(name,args);
    };
    api.readTextFile=async path=>{
      const key=path.replace(/\\/g,'/').split('/').at(-1);
      if(!files.has(key))throw Error('missing fixture');
      return files.get(key);
    };
    wb.open('hdl');hdl.show('project');await flow.builtin();
    assert.ok(!$('#flow-build')&&!$('#flow-bar'));
    assert.ok(flow.state().builtin);
    assert.equal(flow.state().target,'lint');
    assert.ok(wb.invoke('hdl','flow.load'));
    await app.waitFor(()=>flow.state().file==='Makefile.fpga',2500);
    const current=flow.state();
    assert.equal(current.file,'Makefile.fpga');
    assert.equal(current.target,'vcs');
    assert.deepEqual(Array.from(current.rules,v=>v.name),['build','vcs','aux']);
    assert.equal(calls.length,0);
    flow.pickTarget('aux');assert.equal(flow.stored().target,'aux');
    assert.throws(()=>flow.pickTarget('--eval'),/有效/);
    win.HTMLDialogElement.prototype.showModal??=function(){this.open=true;};
    win.HTMLDialogElement.prototype.close??=function(){this.open=false;this.dispatchEvent(new win.Event('close'));};
    const cancel=flow.run();
    assert(await app.waitFor(()=>win.document.querySelector('.make-review[open]')));
    assert.match(win.document.querySelector('.make-command').textContent,/-- aux$/);
    win.document.querySelector('.make-review footer button').click();
    assert.equal(await cancel,false);assert.equal(calls.length,0);
    files.set('opts.mk','changed: ## new\n');
    await assert.rejects(flow.run(),/变更/);
    assert.ok(flow.state().rules.some(r=>r.name==='changed'));
    assert.equal(calls.length,0);
    flow.reset();await flow.ensure();
    assert.equal(flow.state().file,'Makefile.fpga');
    await flow.builtin();assert.equal(flow.stored().file,'');
    assert.equal(flow.state().rules.length,5);
    assert(flow.state().rules.some(rule=>rule.name==='schematic'));
    assert(!flow.localYosys({builtin:false,target:'schematic'}));
    win.__TAURI__.core.Channel=class{};
    files.set('custom.mk','schematic: ## custom HDL job\n\t@echo external\n');
    await flow.load(root+'/custom.mk','schematic');
    assert.equal(flow.localYosys(flow.state()),false);
    const confirm=async operation=>{
      assert(await app.waitFor(()=>$('dialog.make-review[open] footer .wb-accent'),2500));
      $('dialog.make-review[open] footer .wb-accent').click();
      return operation;
    };
    win.SF.verification.snapshot=async()=>[];
    win.SF.verification.products=async()=>[];
    assert.equal(await confirm(flow.run('schematic')),0);
    assert.equal(calls.at(-1).file,'custom.mk');
    assert.equal(calls.at(-1).target,'schematic');
    assert.equal(calls.at(-1).preset,null);
    await flow.builtin();
    hdl.reset();hdl.addSource('tiny.v','module tiny(input a,output b); assign b=a; endmodule');
    let request;
    hdl.generate=async opts=>{
      request=opts;opts.progress({stage:'RTL',processed:40,total:100});
      return {stats:{devices:2,connectors:1},log:'fixture'};
    };
    const invocationCount=calls.length;
    flow.state().config.make=flow.state().config.verilator=null;
    assert.equal(await confirm(flow.run('schematic',{variables:{TOP:'tiny'}})),0);
    assert.equal(calls.length,invocationCount,'no host make command for the embedded target');
    assert.equal(request.top,'tiny');assert(request.steps.includes('techmap'));
    assert.equal(flow.tasks().at(-1).status,'ok');
    assert.equal(flow.state().busy,false);
    assert.deepEqual(app.errors,[]);
    console.log('PASS project menu, default flow, file selection, target restore, read-only discovery and changed include protection');
  }finally{win.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
