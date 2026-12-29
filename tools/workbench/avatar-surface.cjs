'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {PNG}=require('pngjs');
module.exports=async({page,output,wait})=>{
  const scheme=process.env.DW_SCHEME||'dark';
  await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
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
  assert.equal(await page.evaluate(()=>matchMedia('(prefers-color-scheme:dark)').matches),scheme==='dark');
  assert.equal(await frame.evaluate(n=>getComputedStyle(n).colorScheme),await inner.evaluate(()=>getComputedStyle(document.documentElement).colorScheme));
  assert.equal(await inner.evaluate(()=>getComputedStyle(document.querySelector('canvas')).opacity),'1');
  const scene=await inner.evaluate(()=>[document.documentElement,document.body,document.querySelector('canvas')].map(n=>{
    const s=getComputedStyle(n);return [n.tagName,s.backgroundColor,s.filter,s.boxShadow,s.colorScheme];
  }));
  console.log('MODEL',model,JSON.stringify(scene));
  const rect=await ball.boundingBox();
  const report=[];
  const dpr=await page.evaluate(()=>devicePixelRatio);
  console.log('DPR',dpr,'rect',rect,'iframe',await frame.boundingBox(),'frame viewport',await inner.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,matchMedia('(prefers-color-scheme:dark)').matches]));
  const backdrop=page.locator('#avatar-pixel-target');
  const clip={x:Math.max(0,rect.x-44),y:Math.max(0,rect.y-22),width:rect.width+44,height:rect.height+42};
  await backdrop.evaluate((el,r)=>{
    const y=r.y+r.height*.84;
    el.style.background='linear-gradient(#0d131c 0 '+y+'px,#293340 '+y+'px '+(y+1)+'px,#111720 '+(y+1)+'px 100%)';
  },rect);
  await wait(160);
  const full=await page.screenshot({scale:'device',clip,path:path.join(output,'surface-repro.png')});
  const img=PNG.sync.read(full);
  console.log('sample',img.width,img.height,'under / edge / model',...[6,52,128].map(x=>img.data.subarray((Math.floor(108*dpr)*img.width+Math.floor(x*dpr))*4,(Math.floor(108*dpr)*img.width+Math.floor(x*dpr))*4+3).toString('hex')));
  // The original defect was an opaque compositor fill despite fully
  // transparent computed CSS. Check both a flat area AND the divider
  // crossing the exact same frame, in real device pixels.
  const at=(x,y)=>{
    const i=4*(Math.floor(y*dpr)*img.width+Math.floor(x*dpr));
    return img.data.subarray(i,i+3).toString('hex');
  };
  const startY=Math.ceil(23*dpr),endY=Math.floor((21+rect.height)*dpr);
  let changed=0;
  for(let y=startY;y<endY;y++){
    const i=img.width*y*4;
    const ref=img.data.readUInt32LE(i+Math.floor(5*dpr)*4);
    for(const x of [48,rect.width+40])if(img.data.readUInt32LE(i+Math.floor(x*dpr)*4)!==ref)changed++;
  }
  assert.equal(changed,0,'opaque avatar rectangle over dark panel or separator line');
  assert.equal(at(52,65),'0d131c');
  assert.notEqual(at(44+rect.width/2,22+rect.height*.56),'0d131c');
  assert(await ball.evaluate(b=>!b.contains(document.elementFromPoint(b.getBoundingClientRect().x+2,b.getBoundingClientRect().y+2))),'transparent corner intercepted a click');
  for(const [mode,color] of [['idle-light','#ebeef5'],['idle-dark','#202833'],['hover','#ebeef5'],['focus','#ebeef5']]){
    await page.evaluate(c=>document.getElementById('avatar-pixel-target').style.background=c,color);
    if(mode==='hover')await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height*.68);
    if(mode==='focus'){
      await page.mouse.move(15,15);
      await page.keyboard.press('Tab');await ball.focus();
    }
    await wait(320);
    const style=await css();
    if(mode==='hover')assert(await ball.evaluate(b=>b.matches(':hover')));
    assert(style.every(layer=>layer[5]==='1'),mode+' unexpected opacity '+JSON.stringify(style));
    const data=await page.screenshot({scale:'device'});
    const {width,height,data:raw}=PNG.sync.read(data);
    const rgb=(x,y)=>raw.subarray((Math.round(y*dpr)*width+Math.round(x*dpr))*4,(Math.round(y*dpr)*width+Math.round(x*dpr))*4+3).toString('hex');
    const samples=[[.02,.02],[.98,.02],[.02,.8],[.98,.8],[.08,.42],[.92,.42],[.50,.56]].map(([x,y])=>rgb(rect.x+rect.width*x,rect.y+rect.height*y));
    const under=rgb(rect.x-23,rect.y+12);
    const area={x:Math.floor(rect.x-38),y:Math.floor(rect.y-25),width:Math.min(Math.floor(width/dpr)-Math.floor(rect.x-38),Math.ceil(rect.width+76)),height:Math.min(Math.floor(height/dpr)-Math.floor(rect.y-25),Math.ceil(rect.height+48))};
    await page.screenshot({path:path.join(output,'surface-'+mode+'.png'),scale:'device',clip:area});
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
  // With motion paused an opaque patch must not change when the surface behind it changes.
  assert.equal(report[0].samples.at(-1),report[1].samples.at(-1),'backdrop visible through model');
  assert.equal(report[0].samples.at(-1),report[2].samples.at(-1),'hover changed model opacity');
  console.log('PASS solid model on both backgrounds and hover, transparent edges, separate keyboard focus indicator');
};
