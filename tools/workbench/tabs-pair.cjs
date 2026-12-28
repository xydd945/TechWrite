'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
module.exports=async function({root,page,pause,shot}){
  const pair=await page.evaluate(async paths=>{
    const reader=SF.traceNative;
    for(const p of paths){const s=await reader.open(p);await reader.waitComplete(s);}
    const id=reader.recordings().at(-1).id;
    reader.compare(id).view={a:0,b:400};
    SF.deskPair.wave(id);
    return {id,primary:reader.active().id};
  },['sim.vcd','comparison.vcd'].map(n=>path.join(root,n)));
  const category=page.locator('.desk-pages:not(.desk-members) [data-kind="波形"]');
  assert.equal(await category.count(),1);
  assert.equal(await category.locator('.desk-page-count').textContent(),'2');
  assert.equal(await page.locator('.desk-members .desk-page:visible').count(),2);
  const canvas=page.locator('.pair-canvas');
  await canvas.waitFor({timeout:5500});await pause(700);
  const box=await canvas.boundingBox();
  const pos=async()=>page.evaluate(id=>{
    const other=SF.traceNative.compare(id);
    return {x:other.view.a,primary:SF.traceNative.active().id,h:other.opts[other.signals[2].name]?.height||32};
  },pair.id);
  const scroll=async dy=>{
    await page.keyboard.down('Shift');await page.mouse.wheel(0,dy);await page.keyboard.up('Shift');await pause(300);
  };
  await page.mouse.move(box.x+box.width*.8,box.y+110);await scroll(120);
  const before=await pos();assert(before.x>0);
  await page.mouse.click(box.x+24,box.y+33+2*32+12);
  await scroll(-120);
  const after=await pos();assert.equal(after.primary,pair.primary);
  assert.equal(after.x,before.x);assert.equal(after.h,38);
  await shot('tabs-pair');
  const primary=await page.evaluate(()=>SF.hdl.waveView());
  const label=Math.min(203,box.width*.39);
  const x=f=>box.x+label+(box.width-label)*f;
  await page.mouse.move(x(.8),box.y+112);
  await page.mouse.down();await page.mouse.move(x(.2),box.y+140,{steps:6});
  assert(await page.locator('.desk-reference .hdl-wave-sel').isVisible());
  await page.mouse.up();await pause(350);
  const view=await page.evaluate(id=>SF.traceNative.compare(id).view,pair.id);
  assert(Math.abs(view.a-before.x-80)<2&&Math.abs(view.b-before.x-320)<2);
  assert.deepEqual(await page.evaluate(()=>SF.hdl.waveView()),primary,'the other pane zoomed');
  console.log('PASS independent comparison zoom',view);
  await page.evaluate(()=>SF.deskPair.close());await pause(400);
  const plot=page.locator('#hdl-wave');
  const p=await plot.evaluate(host=>{
    const label=SF.hdl.waveLabelWidth(),r=host.getBoundingClientRect();
    return {left:r.left+label,width:host.clientWidth-label-10,y:r.top+116,view:SF.hdl.waveView()};
  });
  await page.mouse.move(p.left+p.width*.2,p.y);await page.mouse.down();
  await page.mouse.move(p.left+p.width*.6,p.y+32,{steps:7});
  assert(await plot.locator('.hdl-wave-sel').isVisible());
  await page.mouse.up();await pause(450);
  const actual=await page.evaluate(()=>({view:SF.hdl.waveView(),reader:SF.traceNative.active().id}));
  const span=p.view.b-p.view.a;
  assert.equal(actual.reader,pair.primary);
  assert(Math.abs(actual.view.a-p.view.a-.2*span)<3&&Math.abs(actual.view.b-p.view.a-.6*span)<3);
  console.log('PASS native main VCD zoom with same reader',actual.view);
  await page.evaluate(()=>SF.traceNative.close());
  console.log('PASS real comparison VCD, Shift wheel pan and per-bus height');
};
