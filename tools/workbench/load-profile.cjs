'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
// Exercise real WebView2 paint paths. Timing includes requestAnimationFrame
// scheduling and compositor load; no assertion on absolute device speed.
module.exports=async({page,ev,wait,shot,root,output})=>{
  page.setDefaultTimeout(30000);
  const report={environment:await page.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
    ua:navigator.userAgent,threads:navigator.hardwareConcurrency}))};
  await ev('SF.layoutStudio.apply("wave")');await wait(370);
  await page.evaluate(()=>{
    window.timing=async (step,n=90)=>{
      const draws=[],cost=[],r=()=>new Promise(done=>requestAnimationFrame(done));
      let last=await r();
      for(let i=0;i<n;i++){
        const start=performance.now();
        step(i);
        cost.push(performance.now()-start);
        const now=await r();draws.push(now-last);last=now;
      }
      function stats(list){
        list.sort((a,b)=>a-b);
        const q=p=>+list[Math.min(list.length-1,Math.floor(list.length*p))].toFixed(2);
        return {p50:q(.5),p95:q(.95),max:q(1),over50:list.filter(t=>t>50).length};
      }
      return {frames:stats(draws),handler:stats(cost)};
    };
    window.gaps=[];window.tasksDuring=[];
    window.observer=new PerformanceObserver(e=>gaps.push(...e.getEntries().map(x=>[x.startTime,x.duration])));
    window.observer.observe({entryTypes:['longtask']});
  });
  report.wave=await page.evaluate(async file=>{
    const every=setInterval(()=>{tasksDuring.push(SF.jobs.list(true).filter(t=>t.active()).map(j=>j.title))},70);
    const t=performance.now(),s=await SF.traceNative.open(file,{policy:{disk:false}});
    const first=performance.now()-t;
    await SF.traceNative.waitComplete(s);clearInterval(every);
    const ready=performance.now()-t,shown=s.visible.size;
    // Do not charge the explicit "show all" gesture to initial loading.
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const reveal=performance.now();
    SF.hdl.traceSource.revealAll();
    const revealSync=performance.now()-reveal;
    await SF.traceNative.settled();
    const all=performance.now()-reveal;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    observer.disconnect();
    const peak=(a,b)=>Math.max(0,...gaps.filter(x=>x[0]>=a&&x[0]<b).map(x=>x[1]));
    return {firstMs:Math.round(first),readyMs:Math.round(ready),id:s.id,total:s.signals.length,shown,
      peakLoadTask:peak(t,reveal),peakRevealTask:peak(reveal,Infinity),
      revealSyncMs:+revealSync.toFixed(2),showAllMs:Math.round(all),jobs:[...new Set(tasksDuring.flat())]};
  },path.join(root,'rows.vcd'));
  console.log('Loaded',JSON.stringify(report.wave));await wait(280);
  report.scroll=await page.evaluate(async()=>{
    const host=document.getElementById('hdl-wave');
    const old=host.scrollTop,start=SF.hdl.waveView();
    const labels=new Set(),log=[],tops=[];
    const count=()=>tops.push(host.scrollTop);
    host.addEventListener('scroll',count,{passive:true});
    const frame=SF.traceNative.frame;
    SF.traceNative.frame=function(...args){
      const before=performance.now(),pending=frame.apply(this,args),item={pos:host.scrollTop,pending,first:args[1][0]?.lane?.name};
      log.push(item);
      queueMicrotask(()=>item.cost=+(performance.now()-before).toFixed(2));
      return pending;
    };
    const result=await timing(i=>{
      host.scrollTop=old+i*41;
      labels.add(host.querySelector('.hdl-wave-label')?.getAttribute('aria-label'));
    });
    await SF.traceNative.settled();
    SF.traceNative.frame=frame;host.removeEventListener('scroll',count);
    if(SF.hdl.waveView().a!==start.a||SF.hdl.waveView().b!==start.b)throw Error('vertical scroll zoomed');
    const costs=log.map(x=>x.cost).filter(Number.isFinite).sort((a,b)=>a-b);
    return {...result,uniquePaintedRows:labels.size,queries:SF.traceNative.stats().roundtrips,
      scrollEvents:tops.length,renderCalls:log.length,deferred:log.filter(x=>x.pending).length,visibleRows:new Set(log.map(x=>x.first)).size,
      renderP95:costs[Math.floor(costs.length*.95)],firstScrolls:tops.slice(0,6),firstRenders:log.slice(0,5).map(x=>x.pos)};
  });
  console.log('Scroll',JSON.stringify(report.scroll));await shot('profile-wave');
  report.spectrum=await page.evaluate(async()=>{
    const n=1<<21, samples=new Float64Array(n);
    for(let i=0;i<n;i++)samples[i]=Math.cos(i*.204)+.15*Math.sin(i*.649)+Math.sin(i*i*.17)*.004;
    const line=await SF.spectrum.fromSamples(samples,100e6,'adc.capture');
    return {points:line.info.points,bins:line.bins,peak:line.info.peak};
  });
  const plot=page.locator('.freq-canvas:visible').first();await plot.waitFor();await wait(450);
  const run=async()=>page.evaluate(async()=>{
    const canvas=document.querySelector('.freq-canvas'),box=canvas.getBoundingClientRect(),ctx=canvas.getContext('2d');
    const send=(y,shift=false)=>canvas.dispatchEvent(new WheelEvent('wheel',{clientX:box.x+box.width*.62,clientY:box.y+90,
      deltaY:y,shiftKey:shift,bubbles:true,cancelable:true}));
    send(-230);await new Promise(r=>setTimeout(r,300));
    let queried=0,painted=0;
    const q=SF.spectralEngine.query,f=ctx.fillText;
    SF.spectralEngine.query=(...args)=>{queried++;return q(...args)};
    ctx.fillText=function(label,...rest){if(label==='dB re 1')painted++;return f.call(this,label,...rest)};
    try{
      const stats=await timing(i=>send((i%12<6?1:-1)*120,true),84);
      const mid=painted;await new Promise(r=>setTimeout(r,410));
      return {...stats,drawsDuringInput:mid,finalDraws:painted,queries:queried,css:[box.width,box.height],dpr:devicePixelRatio};
    }finally{SF.spectralEngine.query=q;ctx.fillText=f}
  });
  report.spectrum.view=await run();
  await shot('profile-spectrum');
  // Deliberately leave the timing window before resizing and verifying raw
  // bins. This second pass measures zoom while displaying a tall chart.
  if(process.env.DW_VERIFY_SPECTRAL_DETAILS==='1'){
    await page.evaluate(async()=>{
      const spectrum=SF.spectrum;
      spectrum.full();
      const group=SF.dock._api().getPanel('lab-spectrum')?.group;
      group?.api.setSize({height:Math.round(innerHeight*.64)});
      const line=spectrum.current();
      await spectrum.mark(line.info.first+line.info.peak*line.info.step);
      await spectrum.mark(10.329e6);
    });
    await wait(520);await shot('spectrum-markers');
    const details=await page.evaluate(async()=>{
      const line=SF.spectrum.current(),m=SF.spectrum.markers();
      const [amp]=await SF.spectralEngine.query(line.id,line.info.peak,line.info.peak+1);
      const canvas=document.querySelector('.freq-canvas'),rect=canvas.getBoundingClientRect();
      const ctx=canvas.getContext('2d'),fillText=ctx.fillText;
      let paints=0;
      ctx.fillText=function(label,...rest){if(label==='dB re 1')paints++;return fillText.call(ctx,label,...rest)};
      try{
        const zoom=await timing(i=>canvas.dispatchEvent(new WheelEvent('wheel',{
          clientX:rect.left+rect.width*.38,clientY:rect.top+80,bubbles:true,cancelable:true,
          deltaY:i%20<10?-75:75
        })),80);
        const mid=paints;
        await new Promise(r=>setTimeout(r,400));
        return {freqHz:m[0].hz,bin:m[0].i,amp:m[0].amplitude,rawAmp:amp,
          markers:m.length,range:SF.spectrum.range(),height:rect.height,paints:mid,zoom:zoom.frames};
      }finally{ctx.fillText=fillText;}
    });
    console.log('Marker and tall zoom',JSON.stringify(details));
    report.spectrum.details=details;
    assert.equal(details.markers,2);
    assert.equal(details.bin,report.spectrum.peak);
    assert.equal(details.amp,details.rawAmp);
    if(await ev('!!document.querySelector(".job-float")'))assert(details.paints>=60,'Continuous zoom starved the live plot');
  }
  console.log('Spectrum',JSON.stringify(report.spectrum));
  assert.equal(report.wave.total,65536);assert.equal(report.spectrum.points,1<<21);
  assert(report.spectrum.view.finalDraws>0);
  fs.writeFileSync(path.join(output,'load-profile.json'),JSON.stringify(report,null,2));
  if(await ev('!!document.querySelector(".job-float")')){
    assert(report.scroll.uniquePaintedRows>=70,'Viewport updates lost during vertical scrolling');
    assert(report.spectrum.view.drawsDuringInput>=70,'Failed to redraw during panning');
  }
  await ev('SF.spectrum.clear();SF.traceNative.close()');
};
module.exports.fixture=root=>{
  const lines=['$timescale 1 ns $end\n$scope module chip $end\n'];
  for(let j=0;j<512;j++){
    lines.push('$scope module lane_'+j+' $end\n');
    for(let i=0;i<128;i++)lines.push('$var wire 1 i'+j+'_'+i+' '+(['clk','rst_n','valid','ready','data','enable'][i]||'out_'+i)+' $end\n');
    lines.push('$upscope $end\n');
  }
  lines.push('$upscope $end\n$enddefinitions $end\n#0\n');
  for(let j=0;j<512;j++)for(let i=0;i<128;i++)lines.push((i%2)+'i'+j+'_'+i+'\n');
  for(let t=1;t<=512;t++){
    lines.push('#'+(t*5)+'\n');
    for(let i=0;i<256;i++)lines.push(((i+t)%2)+'i'+(i>>7)+'_'+(i%128)+'\n');
  }
  fs.writeFileSync(path.join(root,'rows.vcd'),lines.join(''),{flag:'wx'});
};
