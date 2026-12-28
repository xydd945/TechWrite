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
  await page.evaluate(async()=>{SF.deskPair.close();await SF.traceNative.close()});
  console.log('PASS real comparison VCD, Shift wheel pan and per-bus height');
};
