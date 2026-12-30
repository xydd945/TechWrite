'use strict';
// Exercise the actual modal, task manager, reader and cancellation path.
// No vendor tool, external host or real record is required.
const assert=require('node:assert/strict');
module.exports=async({page,wait,ev,shot})=>{
  page.setDefaultTimeout(4200);
  await ev(()=>{
    const invoke=SF.api.invoke;
    window.fsdbQA={requests:[],closed:[],probes:[],errors:[]};
    window.addEventListener('unhandledrejection',e=>fsdbQA.errors.push(String(e.reason)));
    window.__TAURI__.core.Channel=class{};
    const host=fsdbQA.host={sessionId:'iso',host:'test.invalid',port:22,label:'QA',user:'user',fingerprint:'fixture',connected:true};
    SF.remote.sessionInfo=id=>id===host.sessionId?host:null;
    SF.api.invoke=async(cmd,args)=>{
      if(cmd==='trace_fsdb_probe')return new Promise(resolve=>fsdbQA.probes.push(resolve));
      if(cmd==='trace_open'){fsdbQA.requests.push(args);return}
      if(cmd==='trace_close'){fsdbQA.closed.push(args.session);return}
      return invoke(cmd,args);
    };
    window.popupFSDB=()=>SF.traceAdapter.convert('C:/test/Atlas/slow.fsdb');
    popupFSDB();
  });
  const dialog=page.locator('dialog[open][aria-label^="读取 FSDB"]');
  const local=dialog.locator('[aria-label="授权的 fsdb2vcd 程序"]');
  const button=dialog.locator('footer .wb-accent');
  const cancel=page.locator('.job-float-stop[aria-label^="取消 "]:visible');
  const state=()=>ev('({modal:!!document.querySelector("dialog[open]"),started:fsdbQA.requests.length,closed:fsdbQA.closed.length,jobs:SF.jobs.list(true).filter(j=>j.owner==="native.trace").map(j=>[j.title,j.state,j.stage,j.processed])})');
  try{
    await local.fill('C:/tools/fsdb2vcd.exe');
    await button.click();await wait(360);
    console.log('Before any converter output',await state());
    if(await dialog.count()){
      await page.keyboard.press('Escape');await wait(100);
      console.log('Esc pressed',await state());
      await shot('fsdb-locked');
    }
    assert.equal(await dialog.count(),0,'FSDB extraction must release modal before the first byte arrives');
    await page.locator('#btn-settings-gear:visible').click();
    await page.locator('#settings-editor:visible').waitFor();
    await page.keyboard.press('Escape');
    await ev(()=>fsdbQA.requests[0].events.onmessage({kind:'fsdb',stage:'extract',bytes:16777216}));
    await page.locator('.job-float-phase:visible').filter({hasText:'16.0 MiB'}).waitFor();
    await shot('fsdb-extracting');
    await cancel.click();
    await page.waitForFunction(()=>fsdbQA.closed.length===1);
    await ev(()=>fsdbQA.requests[0].events.onmessage({kind:'error',message:'late failure'}));
    assert.deepEqual(await ev('SF.jobs.list(true).filter(j=>j.owner==="native.trace").map(j=>j.state)'),['cancelled']);
    await ev('SF.traceAdapter.convert("/qa/large.fsdb",fsdbQA.host)');
    await dialog.locator('[aria-label="起始时间"]').fill('12ms');
    await button.click();await wait(300);
    assert.equal(await dialog.count(),0,'slow remote probe must not trap the workbench');
    await cancel.waitFor();
    await page.locator('.job-float-fold:visible').click();
    assert.equal(await cancel.count(),0);
    assert.equal(await ev('fsdbQA.closed.length'),1,'fold must not stop an extraction');
    await ev('SF.jobs.open()');
    await page.locator('.job-card:visible').filter({hasText:'large.fsdb'}).getByRole('button',{name:'取消 large.fsdb',exact:true}).click();
    await page.keyboard.press('Escape');await wait(120);
    await ev('fsdbQA.probes[0]({program:"/qa/fsdb2vcd",origin:"PATH"})');await wait(180);
    assert.equal(await ev('fsdbQA.requests.length'),2);
    assert.equal(await ev('fsdbQA.closed.length'),2);
    await ev('popupFSDB()');await local.fill('C:/tools/fsdb2vcd.exe');
    await dialog.locator('[aria-label="起始时间"]').fill('5 minutes');
    await button.click();await dialog.locator('[role=alert]:visible').waitFor();
    assert.equal(await ev('fsdbQA.requests.length'),2);
    await page.keyboard.press('Escape');await wait(100);
    // Repeated opens must cancel the old request before entering the new
    // one, and its late catalog cannot overwrite the current session.
    const start=async()=>{
      await ev('popupFSDB()');await local.fill('C:/tools/fsdb2vcd.exe');
      await button.click();await wait(260);
    };
    await start();await start();
    assert.equal(await ev('fsdbQA.requests.length'),4);
    assert.equal(await ev('fsdbQA.closed.length'),3);
    await ev('fsdbQA.requests[2].events.onmessage({kind:"catalog",count:1,seconds:1e-9,unit:"1ns"})');
    assert.equal(await ev('SF.jobs.list().filter(j=>j.owner==="native.trace"&&j.active()).length'),1);
    await cancel.click();await page.waitForFunction(()=>fsdbQA.closed.length===4);
    assert.equal(await ev('new Set(fsdbQA.closed).size'),4);
    assert.deepEqual(await ev('fsdbQA.errors'),[]);
    console.log('PASS slow local/remote conversion, pending probe, backstage progress, main UI, cancel, stale response and validation');
  }catch(e){console.log(await state());await shot('fsdb-background-failure');throw e}
};
