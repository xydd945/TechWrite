'use strict';
// Run with "node tools/workbench/wave-input.cjs board1g" in a private
// desktop test profile. Uses no user captures or native disk cache.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
module.exports=async({page,ev,wait,root,output})=>{
  const file=path.join(root,'board1g.vcd');
  assert.equal(fs.statSync(file).size,1024**3);
  await ev('SF.layoutStudio.apply("wave")');await wait(520);
  async function start(){
    await page.evaluate(file=>{
      const m=window.largeTest={start:performance.now(),ready:false,done:false,events:[],long:[],frames:[],reads:[]};
      const obs=new PerformanceObserver(list=>m.long.push(...list.getEntries().map(v=>v.duration)));
      obs.observe({entryTypes:['longtask']});
      let last=0;
      const step=now=>{
        if(last)m.frames.push(now-last);
        last=now;
        if(!m.done)requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      const timer=setInterval(()=>{
        const meter=document.querySelector('.job-float:not([hidden]) [role=progressbar]');
        const row=SF.jobs.list(true).find(t=>t.owner==='native.trace'&&t.active());
        if(row){
          const value=meter?.getAttribute('aria-valuenow');
          m.events.push([Math.round(performance.now()-m.start),row.stage,value==null?null:+value]);
        }
      },50);
      m.result=(async()=>{
        try{
          const s=await SF.traceNative.open(file,{policy:{disk:false}});
          const word=(await SF.traceNative.values(['capture.clk'],s.base))['capture.clk'];
          m.firstMs=Math.round(performance.now()-m.start);m.word=word;m.ready=true;
          m.rendered=document.querySelectorAll('#hdl-wave .hdl-wave-label').length;
          await SF.traceNative.waitComplete(s);
          m.count=s.signals.length;m.updates=s.progress.events;
          m.completedMs=Math.round(performance.now()-m.start);
        }catch(e){
          m.error=e.name||String(e);
        }finally{
          m.done=true;obs.disconnect();clearInterval(timer);
        }
      })();
    },file);
  }
  await start();
  const meter=page.locator('.job-float:visible');
  const corner=await ev('!!document.querySelector(".job-float")');
  if(corner)await meter.waitFor({timeout:7000});
  await page.waitForFunction(()=>largeTest.ready||largeTest.done,null,{timeout:12000});
  assert(await ev('largeTest.ready&&!largeTest.done'));
  await page.locator('.mb-btn').filter({hasText:'视图'}).click();
  await page.locator('.mb-pop.open').waitFor();
  const menuDuring=await ev('!largeTest.done');
  await page.keyboard.press('Escape');
  const measured=await page.evaluate(()=>({
    file:document.querySelector('.job-float-file')?.textContent,
    percent:document.querySelector('.job-float [role=progressbar]')?.getAttribute('aria-valuenow'),
    msg:document.querySelector('.job-float-title')?.textContent
  }));
  await page.screenshot({path:path.join(output,'large-progress.png'),scale:'css'});
  await page.waitForFunction(()=>largeTest.done,null,{timeout:120000});
  const report=await page.evaluate(()=>{
    const {firstMs,completedMs,count,word,rendered,events,frames,long,error,updates}=largeTest;
    frames.sort((a,b)=>a-b);
    return {firstMs,completedMs,count,updates,word,rendered,error,
      percentages:[...new Set(events.map(e=>e[2]).filter(Number.isFinite))],
      maxTask:Math.round(Math.max(0,...long)),frames:frames.length,p95:+frames[Math.floor(.95*frames.length)]?.toFixed(1)};
  });
  console.log('1 GiB VCD, menu during indexing:',menuDuring,JSON.stringify(measured),JSON.stringify(report));
  assert(menuDuring);assert.equal(report.error,undefined);assert.equal(report.count,256);
  assert.equal(report.rendered,6);assert.match(report.word,/^[01]$/);
  if(corner){
    assert(report.percentages.length>=2);
    assert(report.percentages.every((v,i,a)=>!i||v>=a[i-1]),'progress must advance without switching denominators');
  }
  assert(!await ev('SF.jobs.list(true).some(j=>j.owner==="native.trace"&&j.active())'));
  await ev('SF.traceNative.close()');await wait(350);
  if(!corner){fs.writeFileSync(path.join(output,'large-progress.json'),JSON.stringify({report,menuDuring,measured},null,2));return;}
  await start();
  await page.waitForFunction(()=>SF.jobs.list().some(j=>j.owner==='native.trace'&&j.cancellable));
  await page.locator('.job-float-stop').click();
  await page.waitForFunction(()=>largeTest.done);
  await wait(400);
  const cancelled=await ev('({error:largeTest.error,active:!!SF.traceNative.active(),leaked:SF.jobs.list(true).some(j=>j.owner==="native.trace"&&j.active())})');
  assert.equal(cancelled.error,'AbortError');assert(!cancelled.active&&!cancelled.leaked);
  console.log('PASS 1 GiB first read, background indexing, measured progress, user action and cancellation');
  fs.writeFileSync(path.join(output,'large-progress.json'),JSON.stringify({report,menuDuring,measured,cancelled},null,2));
};
