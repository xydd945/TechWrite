'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const fixture=require('./load-profile.cjs').fixture;
module.exports=async({page,ev,wait,root,shot,output})=>{
  const file=path.join(root,'rows.vcd');
  page.setDefaultTimeout(14000);
  await ev('SF.layoutStudio.apply("wave")');await wait(470);
  const start=await page.evaluate(async file=>{
    const s=await SF.traceNative.open(file,{policy:{disk:false}});
    await SF.traceNative.waitComplete(s);
    SF.hdl.traceSource.revealAll();
    await SF.traceNative.settled();
    SF.hdl.resetWaveView();
    await SF.traceNative.settled();
    const hit=SF.traceNative.readout?.(['chip.lane_0.clk'],10n);
    return {id:s.id,view:SF.hdl.waveView(),rows:s.signals.length,total:s.progress.last,known:hit?.known};
  },file);
  await wait(300);
  const data=await page.evaluate(async()=>{
    const raf=()=>new Promise(r=>requestAnimationFrame(r));
    const x=document.getElementById('hdl-wave');
    const before=SF.traceNative.stats().roundtrips;
    const frames=[],labels=new Set(),draw=[],render=SF.traceNative.frame;
    const cost=ns=>{ns.sort((a,b)=>a-b);const n=ns.length;return {n,median:+ns[n>>1]?.toFixed(2),p95:+ns[Math.floor(n*.95)]?.toFixed(2),max:+ns.at(-1)?.toFixed(2)}};
    SF.traceNative.frame=function(...args){
      const at=performance.now(),r=render.apply(this,args);
      if(!r)queueMicrotask(()=>draw.push(performance.now()-at));
      return r;
    };
    let last=await raf();
    try{
      for(let i=0;i<90;i++){
        x.scrollTop=48*i;labels.add(x.querySelector('.hdl-wave-label')?.getAttribute('aria-label'));
        const now=await raf();frames.push(now-last);last=now;
      }
      // A scroll event can enqueue a read in the NEXT animation frame.
      // Freeze the input sample first, then wait until the last row and
      // the data cache agree before validating the raw cursor value.
      const paint=cost(draw.slice()),queries=SF.traceNative.stats().roundtrips-before;
      await raf();await raf();await SF.traceNative.settled();await raf();
      const reader=SF.traceNative.active();
      const current=x.querySelector('.hdl-wave-label')?.getAttribute('aria-label');
      const target=reader.byName.get(current);
      if(!target)throw Error('Missing visible signal '+current);
      const raw=SF.traceNative.readout?.([current],157n);
      const got=(raw?.pending?await raw.pending:raw?.known)?.[current];
      const exact=(await SF.traceNative.values([current],157n))[current];
      return {frames:cost(frames),draw:paint,unique:labels.size,queries,
        first:current,transitions:target.net.at.length,got,exact,retained:reader.visible.size};
    }finally{SF.traceNative.frame=render}
  });
  console.log('Dense lanes: 256 toggling, 512 transitions per lane',JSON.stringify(data));
  assert.equal(start.rows,65536);assert(data.transitions>=512);
  if(data.got!==undefined)assert.equal(data.exact,data.got);
  fs.writeFileSync(path.join(output,'wave-dense.json'),JSON.stringify({start,data},null,2));
  await shot('wave-dense');
  await ev('SF.traceNative.close()');
};
module.exports.fixture=fixture;
