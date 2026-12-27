// Included by the private WebView2 benchmark runner for guidehw* only.
async function engineering({f,arrange,openFiles,shot,area,stable,change,input,pick,profile}) {
  const h=SF.hdl, dock=SF.dock;
  const ok=(value,why)=>{if(!value)throw Error(why);(profile.checks??=[]).push(why);};
  function percentile(list) {
    const a=list.toSorted((a,b)=>a-b);
    return [a.length,...[.5,.95,1].map(q=>+a[Math.ceil(a.length*q)-1].toFixed(2))];
  }
  async function series(n,fn) {
    const sync=[],frame=[];
    for(let i=0;i<n;i++){
      await next();const t=performance.now();
      fn(i);sync.push(performance.now()-t);await next();frame.push(performance.now()-t);
    }
    return {sync:percentile(sync),frame:percentile(frame)};
  }
  // 256 sparse digital lanes, a dense clock, four updates per timestamp.
  function makeRecording(count) {
    const parts=['$timescale 1ns $end\n$scope module capture $end\n'];
    for(let j=0;j<256;j++)parts.push('$var wire 1 s'+j+' '+(j?'lane'+j:'adc_clk')+' $end\n');
    parts.push('$upscope $end\n$enddefinitions $end\n');
    for(let offset=0;offset<count;offset+=8192){
      const lines=[];
      for(let i=offset;i<Math.min(count,offset+8192);i++){
        const a=1+i%85,v=(i/85|0)%2;
        lines.push('#'+i+'\n'+(i%2)+'s0\n'+v+'s'+a+'\n'+(1-v)+'s'+(a+85)+'\n'+v+'s'+(a+170)+'\n');
      }
      parts.push(lines.join(''));
    }
    return new File(parts,['capture.vcd'],{type:'text/plain'});
  }
  if(f==='guidehwcommands'){
    const wb=SF.workbench;
    await arrange([310,'files terms'],[710,'editor'],[420,'hdl kb']);
    await openFiles('Timing.md');await stable();
    const bar=id=>document.querySelector('.wb-actions[data-wb-panel="'+id+'"]:not([hidden])');
    ok(bar('files')?.querySelector('[data-wb-action="files.refresh"]'),'files header refresh');
    const test=wb.define({id:'ext-bench-demo',title:'Atlas 工具',group:'assets',
      mount:node=>node.append(wb.el('h2','wb-object','Atlas')),
      actions:()=>[{id:'atlas.run',label:'核对示例',action:()=>profile.runs=(profile.runs||0)+1,core:true}]});
    wb.open('ext-bench-demo',{referencePanel:'editor',direction:'below'});await stable();
    ok(dock.isPanelOpen('ext-bench-demo')&&$('#wb-view-ext-bench-demo').isConnected,'opened tool panel');
    bar('ext-bench-demo').querySelector('[data-wb-action="atlas.run"]').click();
    ok(SF.cmdPalette.run('workbench.ext-bench-demo.atlas.run')&&profile.runs===2,'palette and toolbar share a handler');
    wb.inspect({source:'ext-bench-demo',kind:'寄存器写入',title:'CAP_CTRL',status:'120 ns · CAP_CTRL ← 0x00000005',
      fields:{'地址':'0x0000','写入值':'0x00000005','enable':1,'source':2}});
    wb.open('lab-properties',{referencePanel:'hdl',direction:'below'});await stable();
    ok($('#wb-view-lab-properties').textContent.includes('CAP_CTRL'),'selected properties');
    wb.lock('lab-properties',true);wb.inspect({source:'one',title:'Other'});
    ok($('#wb-view-lab-properties').textContent.includes('CAP_CTRL'),'locked properties retained');
    const saved=dock.captureWorkspaceLayout();
    await shot('workbench-actions');
    dock.closePanel('ext-bench-demo');
    ok(!dock.isPanelOpen('ext-bench-demo'),'close external panel');
    ok(dock.restoreWorkspaceLayout(saved),'restore recorded layout');await stable();
    ok(dock.isPanelOpen('ext-bench-demo')&&$$('#wb-view-ext-bench-demo').length===1,'restored exactly once');
    test();
    ok(!dock.isPanelOpen('ext-bench-demo'),'removed tool');
    return;
  }
  if(f==='guidehwbase'){
    await arrange([375,'editor'],[1065,'hdl']);
    const begin=performance.now();
    await atlasFlow();await paint();
    profile.atlasMs=+(performance.now()-begin).toFixed(2);
    await checkpoint('atlas-sim');
    const count=350000,trace=makeRecording(count);
    profile.trace={bytes:trace.size,events:count,changes:count*4,signals:256};
    const start=performance.now();
    h.importVcd(trace);
    await wait(()=>!$('#trace-live').hidden&&h._state().wave.samples===count,'large trace ready',80000);
    await paint();profile.firstMs=+(performance.now()-start).toFixed(2);
    ok(h._signalNames().length===256 && h.waveView().b===count-1,'VCD bounds');
    await checkpoint('whole-trace');
    profile.jump=await series(28,i=>{const a=(i*9973)%(count-5200);h.setWaveView(a,a+5000);});
    profile.zoom=await series(24,i=>h.setWaveView(72000,72000+500*2**(i%7)));
    ok(h.waveView().a===72000,'time navigation');
    h.resetWaveView();await paint();await checkpoint('reset-zoom');
    return;
  }
  throw Error('Unknown engineering case '+f);
}
