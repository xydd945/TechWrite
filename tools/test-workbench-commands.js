#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const boot=require('./lib-ui-boot');
(async()=>{
  const app=boot({dock:true}),w=app.window,d=w.document;
  const $=s=>d.querySelector(s);
  try{
    assert.ok(await app.waitFor(()=>w.SF?.dock?.isActive()&&$('.wb-actions[data-wb-panel="files"]'),12000));
    const {workbench:wb,dock,cmdPalette:palette}=w.SF;
    const id='ext-lab-scope';
    let mounted=0,calls=0,disabled=true;
    const unregister=wb.define({id,title:'试验工具',group:'assets',mount(node){mounted++;node.textContent='hello';},
      actions:()=>[{id:'sample.fire',label:'测试计数',disabled,reason:'请先选取通道',core:true,action:()=>{calls++;}}]});
    assert.equal(mounted,0);
    const command='workbench.'+id+'.sample.fire';
    assert.equal(palette.run(command),false);
    assert.equal(calls,0);
    assert.ok(wb.open(id));
    const bar=()=>$('.wb-actions[data-wb-panel="'+id+'"]');
    assert.ok(await app.waitFor(()=>bar()?.querySelector('[data-wb-action="sample.fire"]')?.disabled,5000));
    disabled=false;wb.refresh();
    assert.ok(await app.waitFor(()=>!!bar()&&!bar().querySelector('[data-wb-action="sample.fire"]').disabled,5000));
    bar().querySelector('[data-wb-action="sample.fire"]').click();
    assert.ok(palette.run(command));assert.equal(calls,2);
    wb.inspect({source:id,title:'A',fields:{enabled:true}});
    wb.open('lab-properties',{referencePanel:id,direction:'below'});
    wb.lock('lab-properties',true);
    wb.inspect({source:id,title:'B',fields:{mode:3}});
    assert.equal($('#wb-view-lab-properties h2').textContent,'A');
    wb.lock('lab-properties',false);wb.inspect({source:id,title:'C'});
    assert.equal($('#wb-view-lab-properties h2').textContent,'C');
    wb.configure(id);$('.wb-choice[data-key="sample.fire"] input').click();
    $('.wb-settings .wb-accent').click();
    assert.equal(wb.preferred(id,wb.actions(id)).includes('sample.fire'),false);
    assert.ok(palette.run(command));assert.equal(calls,3);
    const layout=dock.captureWorkspaceLayout();dock.closePanel(id);
    assert.ok(dock.restoreWorkspaceLayout(layout));
    assert.equal(d.querySelectorAll('#wb-view-'+id).length,1);assert.equal(mounted,1);
    assert.ok(dock.abilityAudit().ok);unregister();
    assert.equal(dock.isPanelOpen(id),false);assert.equal(palette.run(command),false);
    assert.ok(!$('#wb-view-'+id));
    assert.equal(palette.audit().duplicates.length,0);
    assert.deepEqual(app.errors,[]);
    console.log('PASS shared actions, availability, overflow preferences, inspector, locking, layout and disposal');
  }finally{w.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
