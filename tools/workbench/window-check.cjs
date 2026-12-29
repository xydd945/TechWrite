'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const childInput=require('./child-input.cjs');
module.exports=async({page,ev,wait,root,output,port})=>{
  const mount=async(id,fn)=>{
    await wait(420);
    assert(await page.evaluate(id=>SF.screens.detach(id),id));
    await wait(390);
    const url=await page.evaluate(id=>SF.surfaces.root(id).URL,id);
    assert(url.includes('panel-window.html'));
    try{
      await childInput(port,url,async mouse=>{
        const rect=selector=>page.evaluate(({id,selector})=>{
          const doc=SF.surfaces.root(id),el=doc.querySelector(selector);
          if(!el)throw Error('No element: '+selector);
          const r=el.getBoundingClientRect();
          if(!r.width||!r.height)throw Error('Not visible: '+selector);
          const x=r.left+r.width/2,y=r.top+r.height/2;
          return {x,y,l:r.left,t:r.top,w:r.width,h:r.height};
        },{id,selector});
        async function click(selector){
          const {x,y}=await rect(selector);await mouse.click(x,y);await wait(160);
        }
        await fn(mouse,rect,click);
        await mouse.shot(path.join(output,'window-'+id+'.png'));
        console.log('PASS detached '+id+' receives browser-level input');
      });
    }finally{
      await page.evaluate(id=>SF.screens.collect(id),id);await wait(300);
    }
  };
  const dir=await ev('SF.appActions.getWorkspaceRoot()');
  await page.evaluate(p=>SF.appActions.openDocByPath(p),path.join(dir,'Atlas.md'));
  await ev('SF.appActions.setView("source")');
  await mount('editor',async(mouse,rect,click)=>{
    const before=await ev('SF.surfaces.id("source").selectionStart');
    await click('#source .cm-line:nth-child(6)');
    assert(await ev('SF.surfaces.id("source").contains(SF.surfaces.root("editor").activeElement)'));
    assert.notEqual(await ev('SF.surfaces.id("source").selectionStart'),before);
    const r=await rect('#source .cm-scroller');
    await mouse.wheel(r.x,r.y,650);await wait(380);
    assert(await ev('SF.surfaces.id("source").scrollTop')>0);
  });
  await ev('SF.workbench.open("calc");true');
  await mount('calc',async(mouse,rect,click)=>{
    await click('[data-calc-mode="float"]');
    assert(await ev('SF.surfaces.root("calc").querySelector("[data-calc-mode=float]").classList.contains("active")'));
    await click('[data-calc-mode="int"]');
    assert(await ev('SF.surfaces.root("calc").querySelector("[data-calc-mode=int]").classList.contains("active")'));
  });
  await ev('SF.workbench.open("kb");true');await wait(820);
  await mount('kb',async(mouse,rect,click)=>{
    const go='.ge-tabs [data-mode="full"]';
    if(await page.evaluate(sel=>!!SF.surfaces.root('kb').querySelector(sel)?.offsetWidth,go))await click(go);
    await wait(640);
    const view=()=>ev('SF.nodegraph.current.debugState().view'),r=await rect('#kb-canvas');
    const from=await view(),x=r.l+42,y=r.t+76;
    await mouse.move(x,y);await mouse.down(x,y);await mouse.move(x+47,y+51,true);await mouse.up(x+47,y+51);
    await wait(390);const panned=await view();
    await mouse.move(x+160,y+102);await wait(210);const after=await view();
    console.log('Graph x/y before, pan, hover',JSON.stringify({from,panned,after}));
    assert(Math.hypot(panned.x-from.x,panned.y-from.y)>20);
    assert(Math.hypot(panned.x-after.x,panned.y-after.y)<3);
  });
  await ev('SF.layoutStudio.apply("wave")');await wait(640);
  await page.evaluate(async file=>{
    const s=await SF.traceNative.open(file,{policy:{disk:false}});
    await SF.traceNative.waitComplete(s);SF.hdl.traceSource.revealAll();await SF.traceNative.settled();
    SF.hdl.resetWaveView();await SF.traceNative.settled();
  },path.join(root,'rows.vcd'));
  await mount('hdl',async(mouse,rect)=>{
    const box=await rect('#hdl-wave'),lane=await rect('#hdl-wave .hdl-wave-label');
    await mouse.click(lane.x,lane.y);await wait(180);
    assert((await ev('SF.scope.names()')).length);
    const before=await ev('SF.hdl.waveView()');
    await mouse.wheel(box.x,box.y,203);
    await wait(410);
    assert(await ev('SF.surfaces.id("hdl-wave").scrollTop')>80);
    assert.deepEqual(await ev('SF.hdl.waveView()'),before);
    await mouse.wheel(box.x,box.y,-120,2);await wait(410);
    const after=await ev('SF.hdl.waveView()');
    assert(after.b-after.a<before.b-before.a);
    await page.evaluate(()=>{
      window.testActivity=SF.jobs.start({title:'分析进度',stage:'读取波形',processed:2,total:5,unit:'页'});
    });
    await wait(350);
    assert(await ev('SF.surfaces.root("hdl").querySelector(".job-float .job-meter").getAttribute("aria-valuenow")==="40"'));
    await ev('testActivity.done()');
  });
  await ev('SF.traceNative.close()');
};
