// Same synthetic buffers before and after enabling hover indexing. Timing
// begins after creating the immutable editor document, never includes disk IO.
'use strict';
const assert=require('node:assert/strict');
module.exports=async({page,wait})=>{
  await page.evaluate(()=>SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/atlas_top.sv'));
  await wait(350);
  const result=await page.evaluate(async()=>{
    const Text=SF.appActions.codeState().editor.textDocument.constructor;
    const frame=()=>new Promise(done=>requestAnimationFrame(done));
    const pct=(a,f)=>+a.slice().sort((a,b)=>a-b)[Math.floor(f*(a.length-1))].toFixed(3);
    async function measure(lang,enabled,n){
      const head=lang==='cpp'?'int compute(int seed) {':'module core(input logic seed);';
      const end=lang==='cpp'?'}':'endmodule';
      const prefix=lang==='cpp'?'  const int sample_':'  wire [15:0] sample_';
      const rows=Array.from({length:n},(_,i)=>prefix+i+' = seed + '+i+';');
      rows.unshift(head);rows.push(end);
      const doc=Text.of(rows);
      const baseline=SF.documentIndex.stats(),index=new SF.documentIndex.Index(doc,lang,{variables:enabled});
      let done;
      const ready=new Promise(r=>done=r);
      const stop=index.subscribe(()=>done());
      await frame();await frame();
      const frames=[];
      let last=performance.now();
      const start=last;
      let raf=0;
      function tick(t){frames.push(t-last);last=t;raf=requestAnimationFrame(tick)}
      raf=requestAnimationFrame(tick);
      index.start();
      await ready;
      const time=performance.now()-start;
      await frame();cancelAnimationFrame(raf);
      const built=SF.documentIndex.stats();
      const samples=[];
      let ok=0,retained=0;
      if(enabled&&SF.variableIndex){
        for(const b of index.blocks){
          for(const v of Object.values(b.result?.variables||{}))if(v?.byteLength)retained+=v.byteLength;
        }
        for(let i=1;i<=400;i++){
          const line=(i*1379)%n+1;
          const when=performance.now();
          const hit=SF.variableIndex.lookup(index,line,prefix.length+1);
          samples.push(performance.now()-when);
          if(hit?.definition?.line===line)ok++;
        }
      }
      const changed=doc.replace(doc.line(5000).from,doc.line(5000).to,Text.of([prefix+'changed = seed;']));
      const next=new Promise(r=>done=r);
      index.edit(changed,{from:4999,to:5000,delta:0});
      index.start();await next;
      const edited=SF.documentIndex.stats();
      stop();
      return {lang,n,enabled,worker:built.worker,time:Math.round(time),blocks:built.blocks-baseline.blocks,
        editBlocks:edited.blocks-built.blocks,frameP95:frames.length?pct(frames,.95):null,
        frameMax:frames.length?pct(frames,1):null,bytes:retained,ok,
        p50:samples.length?pct(samples,.5):null,p95:samples.length?pct(samples,.95):null};
    }
    await measure('cpp',false,8000);
    const out=[];
    for(let k=0;k<3;k++)for(const lang of ['cpp','systemverilog']){
      for(const on of (SF.variableIndex?[false,true]:[false]))out.push(await measure(lang,on,120000));
    }
    return out;
  });
  console.log(JSON.stringify(result));
  for(const row of result){
    assert(row.worker);assert.equal(row.editBlocks,1);if(row.enabled)assert.equal(row.ok,400);
  }
};
