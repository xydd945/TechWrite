'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
module.exports=async({page,ev,shot,wait,native=false,root})=>{
  const file=process.env.DW_HDL_SAMPLE;
  const name=file?path.basename(file):'capture_lane.sv';
  const source=fs.readFileSync(file||'docs/example/Atlas/rtl/capture_lane.sv','utf8');
  const top=process.env.DW_HDL_TOP||name.replace(/\.s?v$/i,'');
  page.setDefaultTimeout(10000);
  let guard,guardStarted;
  page.on('console',msg=>{
    if(!msg.text().startsWith('SCHEMATIC '))return;
    console.log(msg.text());
    if(msg.text().startsWith('SCHEMATIC workerReply')&&process.env.DW_HDL_BASELINE==='1'){
      guardStarted=Date.now();
      guard=setTimeout(()=>{
        console.log('ABORT before view creation completed, time after worker reply',Date.now()-guardStarted);
        page.close().catch(()=>{});
      },30000);
    }
    if(msg.text().startsWith('SCHEMATIC viewsCreated'))clearTimeout(guard);
  });
  await page.evaluate(({name,top,source,disk})=>{
    const h=SF.hdl;
    SF.workbench.open('lab-flow');
    h.reset();
    if(disk){if(!h.addFile(disk).added)throw Error('cannot open project fixture')}
    else h.addSource(name,source);
    document.getElementById('hdl-top').value=top;
    h.show('graph');
    document.addEventListener('click',e=>{
      if(e.target.closest?.('#vf-run')&&SF.hdlWorkflow.state().busy)window.cancelClicked=performance.now();
    },true);
    const observe=new MutationObserver(()=>{
      const visible=!document.querySelector('#hdl-scene-progress').hidden;
      if(window.cancelClicked&&!visible&&window.cancelLatency==null)window.cancelLatency=performance.now()-window.cancelClicked;
    });
    observe.observe(document.querySelector('#hdl-scene-progress'),{attributes:true,attributeFilter:['hidden']});
    window.measureCircuit=()=>{
      const t0=performance.now(),frames=[],long=[],marks={};
      let t=t0,stopped=false;
      const loop=now=>{if(stopped)return;if(now>t)frames.push(now-t);t=now;requestAnimationFrame(loop)};
      requestAnimationFrame(loop);
      const obs=new PerformanceObserver(list=>{for(const entry of list.getEntries())long.push([Math.round(entry.startTime-t0),Math.round(entry.duration)])});
      obs.observe({entryTypes:['longtask']});
      const mark=k=>{marks[k]=Math.round(performance.now()-t0);console.log('SCHEMATIC '+k+' '+marks[k]+' ms')};
      window.schematicMark=mark;
      const host=document.getElementById('hdl-paper');
      const first=new MutationObserver(()=>{if(host.querySelector('canvas[data-scene-ready]')){first.disconnect();mark('firstScene')}});
      first.observe(host,{childList:true,subtree:true});
      const synth=SF.hdlEngine.synthesize;
      SF.hdlEngine.synthesize=async(...args)=>{
        mark('post');const r=await synth(...args);mark('workerReply');
        console.log('SCHEMATIC stats '+JSON.stringify(r.stats||{}));return r;
      };
      const ready=SF.hdlLayout.ready;
      SF.hdlLayout.ready=async(...args)=>{mark('viewsCreated');const out=await ready(...args);mark('layout');return out;};
      window.finishCircuit=()=>{
        stopped=true;obs.disconnect();first.disconnect();
        const sorted=frames.sort((a,b)=>a-b),pct=q=>Math.round((sorted[Math.ceil(q*frames.length)-1]||0)*10)/10;
        const state=h._state();
        return {devicePixelRatio,marks,frameMs:{p50:pct(.5),p95:pct(.95),max:pct(1)},frames:frames.length,
          longTasks:long.length,longest:long.sort((a,b)=>b[1]-a[1]).slice(0,8),status:state.status,
          layout:state.layout,stats:state.stats,elements:host.getElementsByTagName('*').length};
      };
    };
  },{name,source:native?'':source,top,disk:native?path.join(root,name):''});
  await wait(460);
  try{
    const fromFlow=process.env.DW_HDL_FLOW==='1';
    if(fromFlow){
      assert(await ev('SF.hdlWorkflow.builtin()'));
      await ev('SF.hdl.show("project")');
      const goal=page.locator('.vf-targets [data-goal=schematic]:visible').first();
      await goal.waitFor();
      await goal.click();
      await page.waitForFunction(()=>SF.hdlWorkflow.state().target==='schematic');
      assert.equal(await page.locator('#hdl-pane-graph').getByText('从工程生成').count(),0);
      const begin=async()=>{
        await page.locator('#vf-run:visible').click();
        const modal=page.locator('dialog[open].make-review');
        await modal.waitFor();assert.match(await modal.innerText(),/Yosys/);
        await modal.locator('footer .wb-accent').click();
        await page.waitForFunction(()=>SF.hdlWorkflow.state().busy&&!document.getElementById('hdl-scene-progress').hidden);
      };
      if(process.env.DW_HDL_CANCEL==='1'){
        await begin();await wait(290);
        if(process.env.DW_CANCEL_AT_RTL==='1'){
          await page.locator('#hdl-paper canvas[data-scene-ready=rtl]').waitFor({state:'attached',timeout:30000});
          await ev('SF.hdl.show("project")');await wait(200);
        }
        const first=await ev('performance.now()');
        await page.locator('#vf-run:visible').click();
        await page.waitForFunction(()=>!SF.hdlWorkflow.state().busy&&SF.hdlEngine.state().active==='');
        console.log('CANCEL click-to-clear ms',await ev('window.cancelLatency'),'incl. driver and target discovery ms',Math.round(await ev('performance.now()')-first));
        assert.equal(await page.locator('#hdl-paper canvas[data-scene-ready]').count(),0);
        assert.equal(await ev('SF.hdlWorkflow.tasks().at(-1).status'),'cancelled');
        assert.equal(await ev('SF.hdl._state().hasCircuit'),false);
        await wait(230);
      }
      await ev('measureCircuit()');
      await begin();
      await wait(320);
      assert(await ev("SF.jobs.list().some(j=>j.active()&&j.title.includes('原理图'))"));
      if(!file||process.env.DW_CAPTURE_SAMPLE==='1')await shot('hdl-progress');
      await ev('SF.hdl.show("wave")');await wait(120);await ev('SF.hdl.show("project")');
      if(top==='cordic_sine'){
        await page.locator('#hdl-paper canvas[data-scene-ready="rtl"]').waitFor({state:'attached',timeout:30000});
        assert(await ev('SF.hdlWorkflow.state().busy'),'RTL must be available before mapping ends');
        await ev('SF.hdl.show("graph")');
        await wait(150);
        await page.locator('#hdl-zoom-in').click();
        const s=await ev('SF.hdl._state().scene');
        await page.evaluate(prev=>{
          // Record the last user view, not the first zoom. The operator
          // may continue to pan and zoom until mapping has finished.
          window.initialSchematicView=prev;
          const host=document.getElementById('hdl-paper');
          const last=()=>{
            const scene=SF.hdl._state().scene;
            if(!scene)return;
            if(!scene.gateReady)window.initialSchematicView=scene;
            else if(!window.completedSchematicView){
              window.completedSchematicView=scene;
              stop.abort();watch.disconnect();
            }
          };
          const stop=new AbortController();
          const watch=new MutationObserver(last);
          watch.observe(host,{attributes:true,subtree:true,attributeFilter:['disabled','data-scene-ready','style']});
          for(const event of ['wheel','pointermove','click','keydown']){
            document.addEventListener(event,e=>{
              if(host.contains(e.target)||e.target.closest?.('#hdl-pane-graph'))queueMicrotask(last);
            },{signal:stop.signal});
          }
          const bounds=host.querySelector('.net-stage').getBoundingClientRect();
          host.querySelector('canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:-90,clientX:bounds.left+bounds.width*.47,
            clientY:bounds.top+bounds.height*.52,bubbles:true,cancelable:true}));
          last();
        },s);
        assert(!s.gateReady&&s.level==='rtl');
        await ev('schematicMark("previewZoom")');
        if(process.env.DW_CAPTURE_SAMPLE==='1')await shot('hdl-rtl-first');
      }
    }else{
      const started=await ev('measureCircuit();SF.hdl.synthNow(true,false)');
      assert(started,'synthesis should start');
    }
    await page.waitForFunction(()=>{
      const h=SF.hdl._state();return h.status==='error'||(h.status==='ok'&&!h.rendering&&h.hasCircuit);
    },null,{timeout:100000,polling:70});
    const error=await ev('SF.hdl._state().status==="error"&&SF.hdl._state().text');
    if(error)throw Error(error.slice(0,220));
    await ev('schematicMark("attached")');
    await page.waitForFunction(()=>{
      const host=document.querySelector('#hdl-paper'),s=SF.hdl._state().stats;
      return host.querySelector('canvas[data-scene-ready]')||host.getElementsByClassName('joint-element').length>=s.devices&&host.getElementsByClassName('joint-link').length>=s.connectors;
    },null,{timeout:60000,polling:110});
    await ev('schematicMark("visible")');
    await wait(650);
    const result=await ev('finishCircuit()');
    console.log('RESULT',JSON.stringify({platform:native?'WebView2':'Edge',bytes:Buffer.byteLength(source),...result}));
    if(!file||process.env.DW_CAPTURE_SAMPLE==='1')await shot('hdl-circuit');
    if(process.env.DW_HDL_ONLY_TIME==='1')return;
    if(fromFlow){
      await page.waitForFunction(()=>!SF.hdlWorkflow.state().busy);
      const last=await ev('(()=>{const j=SF.hdlWorkflow.tasks().at(-1);return {status:j.status,yosys:j.yosys,target:j.target,text:j.text.slice(0,96)}})()');
      const prev=await ev('window.initialSchematicView');
      if(prev){
        const next=await ev('window.completedSchematicView||SF.hdl._state().scene');
        console.log('Last RTL viewport / at completion',JSON.stringify([prev,next].map(({scale,tx,ty})=>[scale,tx,ty])));
        assert(next.gateReady);assert.equal(next.level,prev.level);assert.equal(next.scale,prev.scale);
        assert(Math.abs(next.tx-prev.tx)<2&&Math.abs(next.ty-prev.ty)<2,'the final layout changed the user viewport');
      }
      assert.equal(last.status,'ok');
      assert(last.yosys&&last.target==='schematic'&&last.text.length>30);
      assert(await ev("document.getElementById('hdl-scene-progress').hidden"));
      console.log('PASS local Makefile flow, progress, tab switching, logging and final cleanup');
    }
    if(result.layout==='canvas-worker'){
      const graph=page.locator('.net-scene:visible').first();
      const find=graph.locator('.net-find');
      await graph.waitFor();
      const state=()=>ev('SF.hdl._state().scene');
      const zoom=async()=>{
        const s=await state();
        await page.locator('#hdl-zoom-in').click();
        await wait(110);assert((await state()).scale>s.scale);
      };
      await zoom();
      if((await state()).level!=='gates'){
        await graph.locator('select').selectOption('gates');
        await graph.locator('canvas[data-scene-ready=gates]').waitFor();
      }
      const current=await state();
      assert.equal(current.nodes,result.stats.devices);assert.equal(current.edges,result.stats.connectors);
      await find.fill(top==='cordic_sine'?'o_sin':'dev');await find.press('Enter');
      await graph.locator('.net-detail:visible').waitFor();
      assert((await state()).scale>=.8);
      await wait(450);
      if(!file||process.env.DW_CAPTURE_SAMPLE==='1')await shot('hdl-gate-detail');
      if(await graph.locator('select').isVisible()){
        await graph.locator('select').selectOption('rtl');
        await graph.locator('canvas[data-scene-ready=rtl]').waitFor();
        await find.fill(top==='cordic_sine'?'Addition':'dev');await find.press('Enter');
        await graph.locator('.net-detail:visible').waitFor();await wait(200);
        if(!file||process.env.DW_CAPTURE_SAMPLE==='1')await shot('hdl-rtl-detail');
        await graph.locator('select').selectOption('gates');
        await graph.locator('canvas[data-scene-ready=gates]').waitFor();
      }
      console.log('PASS full view, zoom, find and level change');
      const navigate=await page.evaluate(async()=>{
        const h=SF.hdl,canvas=document.querySelector('#hdl-paper canvas');
        const rect=canvas.parentElement.getBoundingClientRect(),clock=[],begin=performance.now();
        const tick=()=>new Promise(done=>requestAnimationFrame(done));
        let t=await tick();
        for(let i=0;i<100;i++){
          canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:i%20<10?80:-80,clientX:rect.left+rect.width*.53,clientY:rect.top+rect.height*.5,bubbles:true,cancelable:true}));
          const next=await tick();clock.push(next-t);t=next;
        }
        clock.sort((a,b)=>a-b);
        const heap=performance.memory?.usedJSHeapSize;
        return {p50:clock[49],p95:clock[94],max:clock.at(-1),ms:performance.now()-begin,heap,level:h._state().scene?.level};
      });
      console.log('WHEEL frames',JSON.stringify(navigate));
      assert.equal(navigate.level,'gates');
      await page.waitForFunction(()=>!SF.hdl._state().scene.painting);
      if(top==='cordic_sine'&&process.env.DW_HDL_SIM==='1'){
        const sim=await page.evaluate(async()=>{
          const h=SF.hdl,t0=performance.now(),answer=[];
          const tick=async()=>{
            const n=h._state().wave.samples;
            if(!h.step())throw Error('unable to step');
            while(h._state().wave.samples===n){
              const result=h._state();
              if(result.status==='error'||performance.now()-t0>35000)throw Error('step '+n+' '+result.text);
              await new Promise(r=>setTimeout(r,8));
            }
            const {wave}=h._state(),names=h._signalNames();
            if(wave.last[names.indexOf('o_valid')][0]===1&&wave.last[names.indexOf('clk')][0]===1){
              const bits=wave.last[names.indexOf('o_sin')];
              if(bits.some(b=>b==null))throw Error('unknown sampled output');
              answer.push([n,parseInt(bits.slice().reverse().join(''),2)<<16>>16]);
            }
          };
          await tick();
          if(!h._drive('i_en','1')||!h._drive('i_phase_step','0100000000000000'))throw Error('input drive');
          for(let i=0;i<47;i++)await tick();
          return answer;
        });
        console.log('CORDIC outputs',JSON.stringify(sim));
        assert.deepEqual(sim.slice(0,4),[[40,0],[42,32767],[44,0],[46,-32767]]);
      }
    }
  }catch(error){
    if(!page.isClosed())console.log('DIAGNOSTIC',await ev('window.finishCircuit?.()'));
    throw error;
  }finally{clearTimeout(guard)}
};
