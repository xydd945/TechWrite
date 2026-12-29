'use strict';
// Same generated buffers in an isolated Edge workspace before and after.
// Uses the app's real CodeMirror, Markdown and Log surfaces. No file I/O.
const assert=require('node:assert/strict');
async function run({page,shot,wait}){
  const stats=await page.evaluate(async()=>{
    const frame=()=>new Promise(done=>requestAnimationFrame(done));
    const delay=n=>new Promise(done=>setTimeout(done,n));
    const {appActions:app}=SF;
    const read=SF.api.readDoc,reads={};
    const test={
      'large.sv':Array.from({length:100000},(_,i)=>i%1000===0?'module block_'+i+'(input logic clk,output logic valid);':i%1000===999?'endmodule':'  assign count_'+i+' = enable & data['+(i%32)+'];').join('\n'),
      'long.md':Array.from({length:30000},(_,i)=>i%300===0?'## Phase '+i+'\n':'Line '+i+' — sample for the Atlas workbench.\n').join('\n')
    };
    SF.api.readDoc=async path=>{
      const name=path.split('/').pop();if(!test[name])return read(path);
      reads[name]=(reads[name]||0)+1;return test[name];
    };
    const userAgent=navigator.userAgent;
    const report={userAgent,dimensions:[innerWidth,innerHeight,devicePixelRatio],reads};
    let tasks=[];
    const observer=new PerformanceObserver(list=>tasks.push(...list.getEntries().map(e=>e.duration)));
    observer.observe({entryTypes:['longtask']});
    const pct=(a,p)=>+([...a].sort((a,b)=>a-b)[Math.ceil(a.length*p)-1]||0).toFixed(1);
    for(const [name,kind] of [['large.sv','code'],['long.md','split']]){
      tasks=[];
      const start=performance.now();
      if(kind==='split')await app.setView('source');
      await app.openDocByPath('C:/test/Atlas/'+name);
      if(kind==='split')await app.setView('split');
      await frame();await frame();
      const open=+(performance.now()-start).toFixed(1);
      const host=document.getElementById(kind==='code'?'code-source':'source'),editor=host.editor;
      if(!editor||editor.lines<30000||!host.getClientRects().length)throw Error(kind+' missing ('+host.value.length+' chars)');
      await delay(1400);
      const opening=Math.max(0,...tasks),diff=SF.overview?.stats?.()||null;
      tasks=[];
      const times=[];
      for(let i=0;i<50;i++){
        const t=performance.now();editor.scrollToLine(Math.floor((i+1)*editor.lines/53));
        await frame();times.push(performance.now()-t);
      }
      await frame();await frame();
      const scrolled=SF.overview?.stats?.()||null;
      const scrolling=Math.max(0,...tasks);
      const typing=[];
      if(kind==='code'){
        host.focus();host.setSelectionRange(200,200);
        await frame();await frame();
        for(let i=0;i<16;i++){
          const t=performance.now();host.setRangeText('x',201+i,201+i,'end');
          await frame();typing.push(performance.now()-t);
        }
        await delay(650);
      }
      report[kind]={lines:editor.lines,open,opening,scrollP50:pct(times,.50),scrollP95:pct(times,.95),scrollLongest:+Math.max(...times).toFixed(1),scrollLongTask:scrolling,editP50:pct(typing,.5),editP95:pct(typing,.95),before:diff,scrolled,edited:SF.overview?.stats?.()||null};
    }
    observer.disconnect();return report;
  });
  console.log(JSON.stringify(stats));
  assert.equal(stats.code.lines,100000);assert.equal(stats.split.lines,60000);
  assert.deepEqual(stats.reads,{'large.sv':1,'long.md':1});
  await wait(320);await shot('overview-bench');
}
module.exports=run;
