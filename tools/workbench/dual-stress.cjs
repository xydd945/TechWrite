'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
module.exports=async function({root,other,output,page,switchTo,pause,large,pid}){
  const minutes=Number(process.env.DW_DUAL_SOAK_MINUTES||0);
  const filename=path.join(output,minutes?'soak.jsonl':'inputs.jsonl');
  const write=data=>fs.appendFileSync(filename,JSON.stringify(data)+'\n');
  const n=Number(process.argv[3]||100);
  const data=await page.evaluate(async ({large,n})=>{
    const samples={zoom:[],pan:[],tab:[]},frames=[],tasks=[];
    const obs=new PerformanceObserver(list=>{for(const task of list.getEntries())tasks.push(task.duration)});
    obs.observe({entryTypes:['longtask']});
    let last,stop=false;
    const frame=()=>new Promise(requestAnimationFrame);
    function clock(t){if(last)frames.push(t-last);last=t;if(!stop)requestAnimationFrame(clock);}
    requestAnimationFrame(clock);
    const t=SF.traceNative,s=await t.open(large);await t.waitComplete(s);
    await t.settled(s);
    for(const kind of ['zoom','pan','tab']){
      for(let i=0;i<n;i++){
        await frame();const start=performance.now();
        if(kind==='zoom')SF.hdl.setWaveView(0,i%2?8192:4096);
        if(kind==='pan')SF.hdl.setWaveView(i*40,i*40+8192);
        if(kind==='tab')SF.dock.revealPanel(i%2?'hdl':'editor');
        await frame();await frame();
        if(t.active()!==s)throw Error('reader lost during '+kind);
        samples[kind].push(performance.now()-start);
      }
    }
    await t.settled(s);stop=true;obs.disconnect();
    const result={samples,frames,tasks,requests:s.requests,reads:s.displays,stale:s.stale};
    await t.close();return result;
  },{large,n});
  write({...data,pid});
  console.log('interaction samples',n,'max gap',Math.round(Math.max(...data.frames)));
  if(!minutes)return;
  const start=performance.now(),make=path.join(root,'Makefile');
  fs.writeFileSync(make,'build:\n\t@echo begin\n\t@for n in 1 2 3 4 5; do echo tick-$$n; sleep 1; done\n\t@echo end\n');
  page.on('dialog',dialog=>dialog.type()==='confirm'&&dialog.message().startsWith('运行 build？')&&
    dialog.message().replaceAll('\\','/').includes(root.replaceAll('\\','/'))?dialog.accept():dialog.dismiss());
  let loops=0;
  while(performance.now()-start<minutes*60000){
    assert(await switchTo(root));
    await page.evaluate(async ({root,make})=>{
      const f=SF.hdlWorkflow;
      for(const name of ['Atlas.md','Timing.md','atlas_top.sv']){
        await SF.appActions.openDocAtLine(root+'\\'+name,0,{kind:'file'});
      }
      const s=await SF.traceNative.open(root+'\\sim.vcd');
      await SF.traceNative.waitComplete(s);
      if(!await f.load(make,'build'))throw Error('Makefile not loaded');
      window.__previous=f.tasks().at(-1)?.id;
      window.__soakRun=f.run('build').catch(e=>String(e));
    },{root,make});
    // Observe the exact ticket, including when WebView frame callbacks are throttled.
    // The script verifies tick-5 and the exit status after the root switches.
    await page.waitForFunction(()=>{
      const task=SF.hdlWorkflow.tasks().at(-1);
      return task&&task.id!==window.__previous&&(task.text.includes('begin')||!task.live);
    },null,{polling:100,timeout:45000}).catch(async error=>{
      console.log('Task state',await page.evaluate(()=>SF.hdlWorkflow.tasks().slice(-2).map(j=>[j.live,j.stage,j.text.slice(-200)])));
      throw error;
    });
    const live=await page.evaluate(()=>SF.hdlWorkflow.tasks().at(-1).live);
    assert(await switchTo(other));
    await page.evaluate(async other=>{
      await SF.appActions.openDocAtLine(other+'\\Atlas.md',0,{kind:'file'});
      SF.dock.useContentDesk();
    },other);
    await pause(350);
    await page.evaluate(()=>SF.dock.useContentDesk());
    const record=await page.evaluate(async ()=>{
      const status=await window.__soakRun;
      const tasks=SF.hdlWorkflow.tasks();
      return {status,finished:tasks.at(-1).text.includes('tick-5'),active:tasks.filter(t=>t.live).length,
        readers:SF.traceNative.recordings().length+Number(!!SF.traceNative.active()),heap:performance.memory?.usedJSHeapSize};
    });
    write({loop:++loops,live,elapsed:(performance.now()-start)/1000,...record});
    assert.equal(record.status,0);assert(record.finished&&!record.active&&!record.readers);
    if(loops%10===0)console.log('soak',loops);
    await pause(1000);
  }
};
