'use strict';
// Same generated buffers in an isolated Edge workspace before and after.
// Uses the app's real CodeMirror, Markdown and Log surfaces. No file I/O.
const assert=require('node:assert/strict');
async function run({page,shot,wait}){
  if(process.env.DW_PROFILE_MAP)await page.evaluate(()=>{
    window.profile={};
    const wrap=(o,k)=>{
      if(!o||!o[k])return;
      const raw=o[k];o[k]=function(...args){
        const start=performance.now();
        const done=()=>{const ms=performance.now()-start;const p=profile[k]||(profile[k]=[0,0,0]);p[0]++;p[1]+=ms;p[2]=Math.max(ms,p[2]);};
        const val=raw.apply(this,args);if(val?.then)return val.finally(done);done();return val;
      };
    };
    for(const [obj,methods] of [[SF.markdown,'renderRoot ensureHeadingIds'],[SF.previewCollapse,'enhance prepare'],[SF.previewIndex,'scroll index batches'],[SF.api,'renderMarkdown'],[SF.overview,'bind'],[SF.overviewDraw,'paint markers'],[SF.math,'renderIn protect'],[SF.outline,'collectMarkdown'],[window.marked,'parse'],[SF.safeHtml,'set'],[SF.fileOutline,'indexed bind follow']]){
      for(const key of methods.split(' '))wrap(obj,key);
    }
  });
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
    observer.disconnect();report.profile=window.profile;return report;
  });
  console.log(JSON.stringify(stats));
  assert.equal(stats.code.lines,100000);assert.equal(stats.split.lines,60000);
  assert.deepEqual(stats.reads,{'large.sv':1,'long.md':1});
  await wait(320);await shot('overview-bench');
  if(stats.code.before){
    for(const trace of [stats.code,stats.split]){
      assert.equal(trace.scrolled.paint,trace.before.paint,'scroll repainted content');
      assert.equal(trace.scrolled.blocks,trace.before.blocks,'scroll repeated analysis');
      assert(trace.scrolled.viewport>trace.before.viewport,'viewport frozen');
    }
    assert.equal(stats.code.edited.changed-stats.code.scrolled.changed,16);
    assert(stats.code.edited.lines-stats.code.scrolled.lines<=768*16);
    const content=await page.evaluate(async()=>{
      const app=SF.appActions,ctx=app.mapContext(),markup=ctx.source.value;
      const list=r=>[r.querySelectorAll('h2').length,r.querySelectorAll('p').length];
      const split=list(ctx.preview),before=ctx.preview.textContent;
      await app.setView('wysiwyg');
      const read=list(ctx.doc),equal=ctx.doc.textContent===before;
      await app.setView('split');
      return {split,read,equal,stable:markup===app.mapContext().source.value};
    });
    assert.deepEqual(content,{split:[100,29900],read:[100,29900],equal:true,stable:true});
    console.log('PASS rendered/source parity, zero scroll analysis and bounded incremental updates');
  }
}
module.exports=run;
