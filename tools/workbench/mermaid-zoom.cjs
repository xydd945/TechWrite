'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const flow=[
  'flowchart LR',
  '  A[ADC input] --> B[CDC FIFO] --> C{valid and ready}',
  '  C -->|yes| D[Capture lane] --> E[Packet encoder] --> F[AXI-Stream] --> G[DMA] --> H[Memory]',
  '  C -->|no| I[Backpressure] --> B'
].join('\n');
const long=['flowchart TD',...Array.from({length:14},(_,i)=>'  S'+i+'[Stage '+i+'] --> S'+(i+1))].join('\n');
const block=source=>'~~~mermaid\n'+source+'\n~~~';
const fixture='# Atlas · 数据通路\n\n## 采集与流控\n\n'+block(flow)+'\n\n^ 图 采集通路握手\n\n## 流水线\n\n'+block(long)+'\n\n端口 valid 与 ready 同时有效时传输。\n\n'+('延迟与吞吐量参考\n\n').repeat(25);
module.exports=async({page,ev,wait,shot,native=false,port,output})=>{
  page.setDefaultTimeout(12000);
  const sel='#doc .sf-mermaid-canvas',tools=page.locator('.diagram-float:visible');
  const reader=page.locator('dialog.diagram-reader[open]');
  const original=()=>ev('SF.markdown.toMarkdown(document.getElementById("doc"))');
  const key=(name)=>page.keyboard.press(name);
  const compare=(a,b,t=1.5)=>assert(Math.abs(a-b)<=t,JSON.stringify({a,b,t}));
  const wheel=async(x,y,dy,mod=true)=>{
    await page.mouse.move(x,y);
    if(mod)await page.keyboard.down('Control');
    try{await page.mouse.wheel(0,dy)}finally{if(mod)await page.keyboard.up('Control')}
    await wait(155);
  };
  async function exercise(host,asset,tag){
    await host.scrollIntoViewIfNeeded();await wait(300);
    const b=await asset.boundingBox(),r=await host.boundingBox();
    await host.evaluate(el=>{window.testDiagramBefore={html:el.outerHTML,zoom:getComputedStyle(document.documentElement).getPropertyValue('--editor-scale'),scroll:SF.scroll.top()}});
    const x=b.x+b.width*.36,y=b.y+b.height*.55;
    await wheel(x,y,-280);
    const next=await asset.boundingBox();
    assert(next.width>b.width*1.2,tag+' width did not increase '+JSON.stringify({b,next}));
    compare(x,(x-b.x)/b.width*next.width+next.x);
    compare(y,(y-b.y)/b.height*next.height+next.y);
    const after=await host.boundingBox();compare(r.width,after.width);compare(r.height,after.height);
    assert(await ev('getComputedStyle(document.documentElement).getPropertyValue("--editor-scale")===testDiagramBefore.zoom'));
    compare(await ev('SF.scroll.top()'),await ev('testDiagramBefore.scroll'));
    await tools.waitFor();
    if(tag==='chat'){
      const r=await tools.boundingBox(),toggle=await page.locator('#agent-log .chat-code-head .chat-toggle').last().boundingBox();
      assert(r.x+r.width<=toggle.x||r.y>=toggle.y+toggle.height||r.y+r.height<=toggle.y,'zoom controls obscure source command');
    }
    await shot('mermaid-zoom-'+tag);
    const dx=b.width>r.width*.9?45:0,dy=dx?0:58;
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:5});await page.mouse.up();await wait(140);
    await wait(170);const drag=await asset.boundingBox();
    compare(drag.width,next.width);
    assert(Math.abs(drag.x-next.x)+Math.abs(drag.y-next.y)>8,tag+' drag did not move the vector');
    await tools.locator('[data-diagram-action=fit]').click();
    await wait(90);compare((await asset.boundingBox()).width,b.width);
    await tools.locator('[data-diagram-action=in]').click();
    await wait(80);compare((await asset.boundingBox()).width,b.width*1.25,2.2);
    await tools.locator('[data-diagram-action=out]').click();await wait(70);
    compare((await asset.boundingBox()).width,b.width);
    assert(await host.evaluate(el=>el.outerHTML===testDiagramBefore.html),'Zoom controls leaked into editor markup');
    await tools.locator('[data-diagram-action=expand]').click();await reader.waitFor();
    const img=reader.locator('img');
    await img.evaluate(el=>el.decode());
    const image=await img.boundingBox();assert(image.width>20&&image.height>10);
    await wheel(image.x+image.width*.5,image.y+image.height*.5,-320,false);
    assert((await img.boundingBox()).width>image.width*1.5);
    await shot('mermaid-stage-'+tag);
    await key('0');await wait(80);compare((await img.boundingBox()).width,image.width);
    await key('Escape');await reader.waitFor({state:'hidden'});
    assert(await host.evaluate(el=>el===el.ownerDocument.activeElement),'Focus did not return to '+tag);
    console.log('PASS '+tag+' anchored zoom, drag, fit, toolbar, full view, Esc, no document zoom or markup change');
  }
  try{
    await page.evaluate(()=>SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/Mermaid.md'));
    await ev('SF.appActions.setView("wysiwyg")');
    const wide=page.locator(sel).first(),svg=wide.locator('svg').first();
    await svg.waitFor();await wait(500);
    const start=await original();console.log('Markdown',start.slice(0,190));assert(start.includes('flowchart LR'));assert(start.includes('采集通路握手'));
    await exercise(wide,svg,'rendered');
    await key('+');await wait(90);
    assert.equal(await tools.locator('[data-diagram-action=fit]').innerText(),'125%');
    assert.equal(await original(),start);
    await key('0');
    await svg.dblclick();await reader.waitFor();await key('Escape');
    const tall=page.locator(sel).nth(1);
    await exercise(tall,tall.locator('svg').first(),'tall');
    assert.equal(await original(),start);
    await ev('SF.appActions.setView("split")');await wait(420);
    const preview=page.locator('#preview .sf-mermaid-canvas').first();
    await exercise(preview,preview.locator('svg').first(),'split');
    const area=await preview.boundingBox();
    await wheel(area.x+area.width*.53,area.y+area.height*.63,270,false);
    assert.equal(await preview.locator('svg').first().evaluate(node=>getComputedStyle(node).transform),'none');
    if(native){
      assert(await ev('SF.screens.detach("editor")'));
      try{
        await wait(460);
        const meta=await ev('(()=>{const d=SF.surfaces.root("editor"),host=d.querySelector("#preview .sf-mermaid-canvas");host.scrollIntoView({block:"center",behavior:"instant"});const r=host.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height*.66,w:r.width,url:d.URL}})()');
        await require('./child-input.cjs')(port,meta.url,async mouse=>{
          await mouse.wheel(meta.x,meta.y,-255,2);await wait(340);
          assert(await ev('SF.surfaces.root("editor").querySelector("#preview .sf-mermaid-canvas svg").getBoundingClientRect().width')>meta.w*1.1);
          await mouse.shot(path.join(output,'mermaid-detached.png'));
        });
      }finally{await ev('SF.screens.collect("editor")')}
      console.log('PASS Mermaid zoom inside detached preview');
    }
    await page.evaluate(source=>{
      SF.agent.open();
      const log=document.getElementById('agent-log');
      const msg=document.createElement('div');msg.className='agent-msg assistant';
      const body=document.createElement('div');body.className='agent-bubble';
      body.append(SF.chatMarkdown.render(source));msg.append(body);log.append(msg);log.scrollTop=log.scrollHeight;
    },block(flow));
    const chat=page.locator('#agent-log .chat-diagram').last();
    await chat.locator('img').waitFor({timeout:24000});await wait(320);
    await exercise(chat,chat.locator('img'),'chat');
    assert.equal(await chat.locator('svg').count(),0,'Chat inserted executable SVG into the host');
    const image=chat.locator('img'),base=await image.boundingBox();
    await image.click();await wait(360);
    assert((await image.boundingBox()).width>base.width,'single-click natural size');
    await chat.click();await wait(360);compare((await image.boundingBox()).width,base.width);
    await chat.dblclick();await reader.waitFor();await key('Escape');
    console.log('PASS chat zoom and drag preserve source/copy buttons, original size toggle and double click');
  }catch(e){
    await shot('mermaid-problem');
    console.log('view',await ev('({title:SF.appActions.activeDocument(),doc:document.querySelector("#doc .sf-mermaid-canvas")?.innerText.slice(0,90),status:document.querySelector(".diagram-controls")?.textContent})'));
    throw e;
  }
};
module.exports.fixture=fixture;
