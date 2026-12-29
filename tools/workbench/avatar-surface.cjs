'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {PNG}=require('pngjs');
module.exports=async({page,output,wait})=>{
  const ball=page.locator('#assistant-ball'),frame=ball.locator('iframe.dw-live-frame.ready');
  await frame.waitFor({timeout:20000});
  await page.mouse.move(15,15);await wait(400);
  // A fixed flat test surface behind the unmodified assistant makes any
  // canvas-sized backdrop visible and quantifies alpha compositing.
  await page.evaluate(()=>{
    const b=document.getElementById('assistant-ball');
    const under=document.createElement('div');
    under.id='avatar-pixel-target';
    under.style.cssText='position:fixed;inset:0;pointer-events:auto;z-index:-1';
    b.parentNode.insertBefore(under,b);
  });
  const inner=await (await frame.elementHandle()).contentFrame();
  const model=await page.evaluate(()=>SF.avatarPack.lookUp(SF.avatarPack.saved().selected).folder);
  const css=async()=>ball.evaluate(b=>[b,b.parentElement,b.querySelector('iframe'),b.querySelector('svg.dw-live-hit')].map(n=>{
    const s=getComputedStyle(n);return [n.className?.baseVal||n.className,s.backgroundColor,s.filter,s.boxShadow,s.backdropFilter,s.opacity];
  }));
  const scene=await inner.evaluate(()=>[document.documentElement,document.body,document.querySelector('canvas')].map(n=>{
    const s=getComputedStyle(n);return [n.tagName,s.backgroundColor,s.filter,s.boxShadow,s.colorScheme];
  }));
  console.log('MODEL',model,JSON.stringify(scene));
  const rect=await ball.boundingBox();
  const report=[];
  for(const [mode,color] of [['idle-light','#ebeef5'],['idle-dark','#202833'],['hover','#ebeef5'],['focus','#ebeef5']]){
    await page.evaluate(c=>document.getElementById('avatar-pixel-target').style.background=c,color);
    if(mode==='hover')await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height*.68);
    if(mode==='focus'){
      await page.mouse.move(15,15);
      await page.keyboard.press('Tab');await ball.focus();
    }
    await wait(320);
    const style=await css();
    const data=await page.screenshot({scale:'css'});
    const {width,height,data:raw}=PNG.sync.read(data);
    const rgb=(x,y)=>raw.subarray((Math.round(y)*width+Math.round(x))*4,(Math.round(y)*width+Math.round(x))*4+3).toString('hex');
    const samples=[[.02,.02],[.98,.02],[.02,.8],[.98,.8],[.08,.42],[.92,.42],[.50,.56]].map(([x,y])=>rgb(rect.x+rect.width*x,rect.y+rect.height*y));
    const under=rgb(rect.x-23,rect.y+12);
    const area={x:Math.floor(rect.x-38),y:Math.floor(rect.y-25),width:Math.min(width-Math.floor(rect.x-38),Math.ceil(rect.width+76)),height:Math.min(height-Math.floor(rect.y-25),Math.ceil(rect.height+48))};
    await page.screenshot({path:path.join(output,'surface-'+mode+'.png'),scale:'css',clip:area});
    console.log(mode,under,JSON.stringify(samples),JSON.stringify(mode==='idle-light'?style:style[0]));
    report.push({mode,color,style,samples,under});
  }
  fs.writeFileSync(path.join(output,'surface-check.json'),JSON.stringify({scene,rect,report},null,2));
  assert.equal(model,'izumi');
  for(const layer of scene)assert.deepEqual(layer.slice(1,4),['rgba(0, 0, 0, 0)','none','none']);
  for(const item of report){
    assert.equal(item.under,item.color.slice(1),'uniform backing surface');
    assert(item.samples.slice(0,-1).every(px=>px===item.under),item.mode+' filled a transparent area');
    assert.notEqual(item.samples.at(-1),item.under,'model is visible');
    const [,background,filter,shadow,backdrop]=item.style[0];
    assert.equal(background,'rgba(0, 0, 0, 0)');
    assert.equal(shadow,'none');assert.equal(backdrop,'none');
    if(item.mode!=='focus')assert.equal(filter,'none');
  }
  console.log('PASS transparent model corners and edges, separate keyboard focus indicator');
};
