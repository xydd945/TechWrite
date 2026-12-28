'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
module.exports=async function({page,root,ev,wait,shot}){
  page.setDefaultTimeout(8000);
  const apply=id=>page.evaluate(id=>SF.layoutStudio.apply(id),id);
  const click=s=>page.locator(s).first().click();
  console.log('WebView2',await ev('navigator.userAgent'),await ev('[innerWidth,innerHeight,devicePixelRatio]'));
  const text=await ev('Array.from(document.querySelectorAll("#menubar .mb-btn"),el=>el.textContent)');
  assert.deepEqual(text,['文件','编辑','视图','面板','预设','工程','运行','窗口','帮助']);
  await click('.tree-row[data-path$="capture_lane.sv"]');
  await page.waitForFunction(()=>SF.appActions.activeDocument()?.endsWith('capture_lane.sv'));
  await page.evaluate(async p=>{
    await SF.hdlWorkflow.load(p,'sim');
    window.orig={editor:document.getElementById('code-source'),wave:document.getElementById('hdl-wave'),terminal:document.getElementById('terminal-panel')};
  },path.join(root,'Makefile'));
  assert(await apply('hdl'));
  await wait(450);
  await shot('hdlstudio');
  await page.evaluate(async folder=>{
    const r=SF.traceNative;
    for(const name of ['sim.vcd','comparison.vcd']){
      const s=await r.open(folder+'/'+name);await r.waitComplete(s);
    }
    SF.measures.create(80n);SF.measures.create(160n);
    const cursors=SF.measures.book().order();
    await SF.measures.interval(cursors[0].id,cursors[1].id,true);
    window.capture={locked:SF.measures.book().edit.locked,id:r.active().id,count:r.recordings().length,times:SF.measures.book().order().map(m=>String(m.t))};
    window.SF.deskPair.detached(r.recordings()[0].id);
  },root);
  await wait(400);
  await shot('paired');
  assert(await ev('!!document.querySelector(".wave-independent canvas")'));
  const panel=await ev('SF.dock.getLayoutSnapshot().panels.find(n=>n.startsWith("lab-record-"))');
  if(!process.env.DW_NO_FLOAT){
    assert(await page.evaluate(id=>SF.screens.detach(id),panel));
    await wait(360);assert(await page.evaluate(id=>SF.screens.has(id),panel));
    await page.evaluate(id=>SF.screens.collect(id),panel);await wait(300);
  }
  await apply('regress');
  await page.evaluate(()=>SF.hdlWorkflow.pickTarget('regress'));await wait(160);
  await click('#vf-run');
  await page.locator('dialog.make-review[open]').waitFor();
  const directory=await page.locator('dialog.make-review .make-location').innerText();
  assert(directory.replaceAll('\\','/').includes(root.replaceAll('\\','/')));
  await click('dialog.make-review[open] .wb-accent');
  await page.waitForFunction(()=>SF.hdlWorkflow.tasks().at(-1)?.live);
  const running=await ev('SF.hdlWorkflow.tasks().at(-1).id');
  await apply('hdl');
  await ev('SF.dock.revealPanel("editor")');
  await page.locator('.cm-content:visible,#code-source:visible').first().click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText('/* Atlas pending edit */');
  await page.waitForFunction(()=>SF.appActions.codeState()?.value.startsWith('/* Atlas pending edit */'),null,{timeout:1500});
  const pending=await page.evaluate(()=>{
    const job=SF.hdlWorkflow.tasks().at(-1),value=SF.appActions.codeState().value;
    const dirty=SF.appActions.codeState().dirty,live=job.live;
    SF.dock.closePanel('lab-verification');
    SF.layoutStudio.apply('wave');SF.layoutStudio.apply('hdl');
    return {id:job.id,live,dirty,same:value.startsWith('/* Atlas pending edit */')&&value===SF.appActions.codeState().value,
      log:SF.dock.isPanelOpen('lab-verification'),locked:SF.measures.book().edit.locked};
  });
  assert.deepEqual(pending,{id:running,live:true,dirty:true,same:true,log:false,locked:true});
  console.log('PASS live Make, closed Log, pending source edit and locked measurement');
  await ev('SF.layoutStudio.reset()');
  await apply('wave');await wait(170);await apply('joint');await wait(120);await apply('regress');
  await page.waitForFunction(()=>!SF.hdlWorkflow.state().busy,null,{timeout:38000});
  const job=await ev('SF.hdlWorkflow.tasks().map(j=>[j.id,j.status,j.cases.length,j.artifacts.length])');
  assert.deepEqual(job[0],[running,'error',192,2]);
  await wait(400);await shot('regress');
  assert(await ev('SF.runLog.has(SF.appActions.getWorkspaceRoot())'));
  const events=await page.evaluate(async()=>{
    const durations=[],stalls=[];
    const obs=new PerformanceObserver(list=>stalls.push(...list.getEntries().map(o=>o.duration)));
    obs.observe({entryTypes:['longtask']});
    for(const id of ['content','wave','joint','hdl','regress','pdf','hdl','wave','code','joint']){
      const start=performance.now();
      if(!SF.layoutStudio.apply(id))throw Error('Could not apply '+id);
      durations.push(+(performance.now()-start).toFixed(2));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    }
    obs.disconnect();
    return {durations,stalls,readers:SF.traceNative.recordings().length+1,match:capture.id===SF.traceNative.active().id,
      lock:SF.measures.book().edit?.locked,cursors:JSON.stringify(capture.times)===JSON.stringify(SF.measures.book().order().map(m=>String(m.t))),
      same:orig.editor===document.getElementById('code-source')&&orig.terminal===document.getElementById('terminal-panel')&&orig.wave===document.getElementById('hdl-wave')};
  });
  console.log('studio',JSON.stringify(events));assert(events.match&&events.cursors&&events.lock&&events.same&&events.readers===2);
  await shot('joint');
  await page.evaluate(()=>SF.agent.open());
  await page.locator('#agent-input').fill('Atlas review');
  await shot('overlay');
  if(!process.env.DW_NO_FLOAT){
    await page.evaluate(()=>SF.orb.desktop());
    await wait(350);
    assert(await ev('SF.screens.has("agent")'));
    await apply('research');await wait(260);
    assert(await ev('SF.screens.has("agent")'));
    await page.evaluate(()=>SF.orb.desktop());
    await wait(270);assert.equal(await page.locator('#agent-input').inputValue(),'Atlas review');
  }
  await ev('SF.orb.close()');
  if(process.env.DW_STUDIO_STRESS==='1'){
    await apply('content');
    await page.evaluate(file=>SF.appActions.openDocByPath(file),path.join(root,'Routing.pdf'));
    await wait(1700);
    const start=Date.now();
    await page.evaluate(async p=>{
      const t=SF.traceNative;
      const s=await t.open(p);await t.waitComplete(s);
      window.largeId=s.id;
      window.keptPdf=document.querySelector('.viewer-pdf-layer');
      window.pdfInitial=SF.appActions.documentTabs().filter(t=>t.kind==='pdf').length;
    },path.join(root,'board1g.vcd'));
    console.log('Large VCD full index ms',Date.now()-start);
    await apply('hdl');
    await ev('SF.hdlWorkflow.pickTarget("measure")');await wait(170);
    await click('#vf-run');
    await page.locator('dialog.make-review[open]').waitFor();
    assert((await page.locator('.make-review .make-location').innerText()).replaceAll('\\','/').includes(root.replaceAll('\\','/')));
    await click('dialog.make-review[open] .wb-accent');
    await page.waitForFunction(()=>SF.hdlWorkflow.tasks().some(j=>j.live&&j.text.includes("stdout_marker")));
    const stress=await page.evaluate(async()=>{
      const state=SF.hdlWorkflow.tasks().find(j=>j.live),times=[],long=[],empty=[];
      const obs=new PerformanceObserver(list=>long.push(...list.getEntries().map(e=>e.duration)));
      obs.observe({entryTypes:['longtask']});
      for(const id of ['wave','pdf','hdl','joint','content','hdl','wave','pdf','joint','hdl']){
        const t=performance.now();SF.layoutStudio.apply(id);times.push(+(performance.now()-t).toFixed(1));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if(![...document.querySelectorAll('.dock-pane-body')].some(n=>n.getClientRects().length&&n.firstElementChild))empty.push(id);
      }
      obs.disconnect();
      return {times,long,empty,task:SF.hdlWorkflow.tasks().includes(state),live:state.live,
        pdf:!!keptPdf&&keptPdf.isConnected&&pdfInitial===1&&document.querySelector('.viewer-pdf-layer')===keptPdf,
        wave:SF.traceNative.active().id===largeId};
    });
    console.log('large fixture',JSON.stringify(stress));
    assert(stress.wave&&stress.task&&stress.live&&stress.pdf&&!stress.empty.length);
    await page.waitForFunction(()=>SF.hdlWorkflow.tasks().at(-1).live===false,null,{timeout:30000});
    await ev('SF.verification.showResults(2)');await wait(450);
    assert(await page.locator('.run-chunk[data-source=stderr]').filter({hasText:'stderr_marker'}).count());
    assert(await page.locator('.run-chunk[data-source=stdout]').filter({hasText:'output_done'}).count());
    await shot('large-workspace');
  }
  await apply('hdl');
  await require('./studio-hierarchy.cjs')(page);
  if(!process.env.DW_NO_FLOAT){
    await page.evaluate(()=>SF.orb.desktop());await wait(380);
    await ev('window.__TAURI__.window.getCurrentWindow().minimize()');
    await wait(380);
    const desktop=await ev('SF.screens.desktop()');
    assert(desktop.main.minimized);
    assert(Object.values(desktop.children).some(c=>c.visible&&!c.minimized),'Assistant did not stay visible');
    await ev('SF.orb.close()');await wait(350);
    assert(await ev('SF.screens.desktop().then(d=>Object.values(d.children).every(c=>c.minimized||!c.visible))'));
    await ev('SF.screens.focus("agent")');await wait(360);
    const again=await ev('SF.screens.desktop()');
    assert(again.main.minimized&&Object.values(again.children).some(c=>c.visible&&!c.minimized));
    console.log('PASS desktop assistant minimized and restored while main minimized');
    await ev('SF.orb.desktop()');
  }
  console.log('PASS native layouts, Make transcript, docked/independent recordings, cursor preservation and AI draft');
};
