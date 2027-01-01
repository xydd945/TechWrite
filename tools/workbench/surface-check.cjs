'use strict';
const assert=require('node:assert/strict');
module.exports=async function({page,ev,wait,shot}){
  await ev('SF.workspaceReady');page.setDefaultTimeout(6000);
  const samples=await page.evaluate(()=>{
    const results=[];
    for(const ratio of [1,1.25,1.5,1.75,2,2.25]){
      const plane=document.createElement('canvas');plane.width=Math.round(101*ratio);plane.height=Math.round(87*ratio);
      const ctx=plane.getContext('2d',{willReadFrequently:true});
      const remain=()=>ctx.getImageData(0,0,plane.width,plane.height).data.filter((x,i)=>i%4===3&&x).length;
      ctx.fillRect(0,0,plane.width,plane.height);
      ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,101,87);
      const original=remain();SF.plotSurface.begin(ctx,ratio);
      results.push([ratio,original,remain()]);
    }
    return results;
  });
  console.log('DPR / legacy alpha pixels / remaining alpha pixels',JSON.stringify(samples));
  assert(samples.every(([,old,n])=>n===0));
  // Revealing a row and opening its menu can happen in the same frame.
  const menuStates=await page.evaluate(async()=>{
    const viewport=document.createElement('div'),row=document.createElement('button');
    viewport.style.cssText='position:fixed;top:100px;left:100px;width:200px;height:150px;overflow:auto';
    row.style.cssText='display:block;margin:160px 0 300px';row.textContent='Target';
    const paint=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
    viewport.append(row);document.body.append(viewport);
    try{
      viewport.scrollTop=100;
      row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:110,clientY:165}));
      await paint();const afterReveal=SF.actionMenu.isOpen();
      viewport.scrollTop+=20;await paint();
      return [afterReveal,SF.actionMenu.isOpen()];
    }finally{SF.actionMenu.hide();viewport.remove();}
  });
  assert.deepEqual(menuStates,[true,false],'keep menus on a queued scroll, close them when the row moves');
  await page.evaluate(()=>{
    SF.layoutStudio.apply('wave');
    const data=SF.samples.atlas(),seed=data.signals[0];
    for(let i=0;i<2000;i++)data.signals.push({...seed,name:'u_dut.out_'+i});
    SF.scope.open(data);SF.scope.source.changeLanes(data.signals.map(x=>x.name),'replace');
  });
  const wave=page.locator('#hdl-wave');
  await wave.locator('.hdl-wave-viewport').waitFor();await wait(280);
  const scroll=await wave.evaluate(async n=>{
    const frame=()=>new Promise(r=>requestAnimationFrame(r)),first=n.querySelector('.hdl-wave-viewport');
    let changed=0,empty=0;
    for(let i=0;i<42;i++){
      n.scrollTop=i%2===1?i*311:Math.round((43-i)*51.5);await frame();await frame();
      if(n.querySelector('.hdl-wave-viewport')!==first)changed++;
      if(n.querySelectorAll('.hdl-wave-svg').length!==1||!n.querySelector('.hdl-wave-label'))empty++;
    }
    return {changed,empty,top:n.scrollTop};
  });
  assert.equal(scroll.changed,0);assert.equal(scroll.empty,0);assert(scroll.top>1000);
  const pane=await wave.boundingBox();
  await page.mouse.click(pane.x+66,pane.y+80,{button:'right'});
  await page.locator('.wave-context:visible').first().waitFor();
  await page.mouse.move(pane.x+pane.width-60,pane.y+75);await page.mouse.wheel(0,210);await wait(150);
  assert.equal(await ev("document.querySelectorAll('.wave-context').length"),0);
  await page.evaluate(async()=>{
    const div=document.createElement('section');
    div.id='scene-fixture';div.style.cssText='position:fixed;inset:60px 30px 90px 40px;background:var(--paper);z-index:500';
    document.body.append(div);
    const channel=new MessageChannel(),netlist={devices:{a:{type:'Input',bits:1}},connectors:[]};
    for(let i=0;i<256;i++){
      const id='q'+i;netlist.devices[id]={type:'Not',bits:1};
      netlist.connectors.push({from:{id:i?'q'+(i-1):'a',port:'out'},to:{id,port:'in'}});
    }
    const plot=window.fixtureScene=SF.hdlScene.create(div,channel.port1,{progress(){},locate(){},drive(){},failed:e=>{throw e;}});
    plot.mount();channel.port2.postMessage({top:'pipeline',netlist});await plot.ready;
  });
  const canvas=page.locator('#scene-fixture .net-canvas');
  await canvas.hover();
  for(let i=0;i<30;i++){
    await page.mouse.wheel(0,i%3?120:-120);
    if(!(i%4))await ev("document.getElementById('scene-fixture').style.right='"+(i*2+102)+"px'");
  }
  await page.waitForFunction(()=>{
    const n=document.querySelector('#scene-fixture .net-canvas');
    return !n.style.transform&&n.clientWidth===n.parentElement.clientWidth&&n.width===Math.ceil(n.clientWidth*devicePixelRatio);
  },null,{timeout:8000});
  await ev("fixtureScene.shutdown();document.getElementById('scene-fixture').remove()");
  await ev("SF.workbench.open('kb');true");await wait(620);
  const full=page.locator('.ge-tabs [data-mode=full]');
  if(await full.isVisible())await full.click();
  const graph=page.locator('#kb-canvas');await graph.waitFor();await wait(350);
  await graph.hover();for(let j=0;j<14;j++)await page.mouse.wheel(0,j%2?120:-120);
  await wait(240);
  const size=await graph.evaluate(n=>({size:n.width,expected:Math.round(n.clientWidth*n.ownerDocument.defaultView.devicePixelRatio)}));
  assert(Math.abs(size.size-size.expected)<3);
  for(let j=0;j<6;j++){await ev("SF.workbench.open('hdl');true");await wait(90);await ev("SF.workbench.open('kb');true");await wait(90);}
  await wait(210);
  assert.equal(await ev("document.querySelectorAll('.wave-context,.net-scene[data-fixture],.dv-drop-target-anchor:not(.hidden)[style*=opacity]').length"),0);
  console.log('PASS 42 viewport scrolls, menu cleanup, schematic pan/resize, graph zoom and panel switch',scroll);
};
