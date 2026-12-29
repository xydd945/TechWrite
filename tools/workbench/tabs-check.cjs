'use strict';
const assert=require('node:assert/strict');
module.exports=async function({page,ev,shot,wait,native=false}){
  const click=sel=>page.locator(sel).first().click({timeout:4000});
  const ready=async()=>{await page.waitForFunction('SF.scope.info().origin==="desk-atlas"');await wait(230);};
  await ready();
  const byId=id=>id==='hdl'?'.desk-page[data-desk-type="wave"]':'[data-desk-panel="'+id+'"]';
  const viewport=()=>ev('SF.hdl.waveView()');
  const plot=page.locator('#hdl-wave');
  const shift=async (x,y,delta)=>{
    await page.mouse.move(x,y);
    await page.keyboard.down('Shift');await page.mouse.wheel(0,delta);
    await page.keyboard.up('Shift');await wait(180);
  };
  const signal=async name=>{
    const find=key=>{
      const match=Array.from(document.querySelectorAll('#hdl-wave .hdl-wave-label')).find(n=>n.textContent===key);
      const r=match?.getBoundingClientRect();
      return r?.height>0?{x:r.x,y:r.y,height:r.height}:null;
    };
    const handle=await page.waitForFunction(find,name,{timeout:8000});
    const r=await handle.jsonValue();await handle.dispose();
    const box=await plot.boundingBox();
    return {x:r.x+8,y:r.y+r.height/2,waveX:box.x+box.width*.65};
  };
  const bus=async()=>page.evaluate(()=>{
    const host=document.querySelector('#hdl-wave'),label=[...host.querySelectorAll('.hdl-wave-label')].find(x=>x.textContent==='csr_wdata');
    const y=label.getBoundingClientRect().top+label.getBoundingClientRect().height/2;
    const path=[...host.querySelectorAll('.hdl-wave-bus')].find(x=>{const r=x.getBoundingClientRect();return r.top<y&&r.bottom>y;});
    return path?.getBoundingClientRect().height;
  });
  const r=await signal('csr_wdata'),a=await viewport();
  const pins=()=>ev('SF.measures.book().order().map(p=>String(p.t))');
  const originalPins=await pins();
  const bounds=await plot.evaluate(host=>{
    const rect=host.getBoundingClientRect(),label=SF.hdl.waveLabelWidth();
    return {left:rect.left+label,width:host.clientWidth-label-10};
  });
  const x=f=>bounds.left+f*bounds.width;
  const box=plot.locator('.hdl-wave-sel');
  async function zoom(from,to,cancel=false,screen=false){
    const start=await viewport();
    await page.mouse.move(x(from),r.y);
    await page.mouse.down();
    await page.mouse.move(x(to),r.y+17,{steps:8});
    await box.waitFor({state:'visible',timeout:3000});
    assert.match(await box.getAttribute('data-duration'),/^Δ /);
    assert.deepEqual(await viewport(),start,'no render window change while dragging');
    if(screen)await shot('wave-select');
    if(cancel)await page.keyboard.press('Escape');
    await page.mouse.up();await wait(150);
    assert(!await box.isVisible());
    const after=await viewport();
    if(cancel)assert.deepEqual(after,start);
    else{
      const span=start.b-start.a;
      assert(Math.abs(after.a-start.a-Math.min(from,to)*span)<1);
      assert(Math.abs(after.b-start.a-Math.max(from,to)*span)<1);
    }
    assert.deepEqual(await pins(),originalPins,'box zoom moved a cursor');
    console.log('range',after.a,after.b,cancel?'cancelled':'zoomed');
  }
  await zoom(.25,.75,false,true);
  await zoom(.75,.25);
  await zoom(.15,.85,true);
  await page.mouse.dblclick(x(.4),r.y);await wait(200);
  assert.equal((await viewport()).a,0);
  assert.equal((await viewport()).b,await ev('SF.scope.info().to'));
  await page.evaluate(({a,b})=>SF.hdl.setWaveView(a,b),a);
  await page.mouse.click(x(.2),r.y);await wait(120);
  assert.deepEqual(await viewport(),a);
  assert.equal(await ev("String(SF.measures.book().point('A').t)"),'80');
  await page.keyboard.down('Shift');
  await page.mouse.click(x(.7),r.y);await page.keyboard.up('Shift');await wait(120);
  assert.equal(await ev("String(SF.measures.book().point('B').t)"),'280');
  await ev("SF.measures.place('A',120n);SF.measures.place('B',220n);SF.scope.selectMany([])");
  await wait(200);
  console.log('PASS box zoom, reverse zoom, cancel, full view, single-click A / Shift-click B');
  await shift(r.waveX,r.y,100);const b=await viewport();
  assert(b.a>a.a&&b.b-b.a===a.b-a.a,'Shift wheel should pan with no selection');
  await page.keyboard.down('Shift');await page.mouse.move(r.waveX,r.y);
  await page.mouse.down();await page.mouse.move(r.waveX-95,r.y,{steps:6});await page.mouse.up();
  await page.keyboard.up('Shift');await wait(200);
  const c=await viewport();assert(c.a>b.a&&c.b-c.a===b.b-b.a);
  await page.mouse.click(r.x,r.y);await wait(170);
  const before=await bus();
  for(let i=0;i<4;i++)await shift(r.waveX,r.y,-120);
  const after=await bus();
  console.log('bus geometry',before,after);
  assert(after>before+12);assert.deepEqual(await viewport(),c);
  await shift(r.waveX,r.y,120);assert((await bus())<after);
  await page.keyboard.press('Escape');await wait(120);
  assert.equal(await ev('SF.scope.names().length'),0);
  await shift(r.waveX,r.y,-120);assert((await viewport()).a<c.a);
  const bit=await signal('adc_clk');
  await page.mouse.click(bit.x,bit.y);await wait(150);await shift(bit.waveX,bit.y,-120);
  assert(await ev("SF.hdl.laneOpts('atlas_top.adc_clk').height>20"));
  console.log('PASS Shift pan, selection, bit and bus height, Esc');
  const nav=()=>ev(`['.desk-nav','.ws-head','.desk-flow','.desk-page-header'].map(sel=>document.querySelector(sel).getBoundingClientRect().top)`);
  const positions=await nav();
  const gap=await ev(`document.querySelector('.desk-page-header').getBoundingClientRect().left-document.querySelector('.desk-nav').getBoundingClientRect().right`);
  assert(gap>=4,'navigation gap: '+gap);
  const tree=page.locator('[data-tree-scroll]');await tree.hover();await page.mouse.wheel(0,9000);await wait();
  assert(await tree.evaluate(n=>n.scrollTop>1000));assert.deepEqual(await nav(),positions);
  assert((await page.locator('.tree-row').count())<120);
  await click('#desk-find');await wait();assert.deepEqual((await nav()).slice(2),positions.slice(2));
  await click('#desk-files');await tree.evaluate(n=>n.scrollTop=0);await wait();
  console.log('PASS pinned navigation, virtual rows, gap',gap);
  const open=async id=>{await page.evaluate(id=>SF.workbench.open(id),id);await wait(240);};
  for(const id of ['lab-measure','lab-transactions','lab-spectrum','terminal','lab-make-output','kb'])await open(id);
  assert.equal(await ev('SF.dock.deskGroups().length'),1);
  const groups=await ev(`Array.from(document.querySelectorAll('.desk-page-count'),n=>n.textContent)`);
  assert.deepEqual(groups,['3']);
  await click('.desk-page[data-kind="分析"] .desk-page-title');
  assert.equal(await page.locator('.desk-members .desk-page:visible').count(),3);
  await click('.desk-members '+byId('lab-measure')+' .desk-page-title');
  await wait();assert(await ev('SF.dock.isPanelVisible("lab-measure")'));
  await click('[data-desk-action=split]');await wait();assert.equal(await ev('SF.dock.deskGroups().length'),2);
  await click('[data-desk-action=split]');await wait();assert.equal(await ev('SF.dock.deskGroups().length'),1);
  await click(byId('hdl')+' .desk-page-title');await wait();
  const dragFrom=await page.locator(byId('kb')+' .desk-page-title').boundingBox();
  const area=await plot.boundingBox();
  await page.mouse.move(dragFrom.x+14,dragFrom.y+12);await page.mouse.down();
  await page.mouse.move(area.x+area.width-50,area.y+120,{steps:12});await wait(100);
  await page.mouse.up();await wait();
  assert.equal(await ev('SF.dock.deskGroups().length'),2,'drag to split');
  await click('[data-desk-action=split]');await wait();
  assert.equal(await ev('SF.dock.deskGroups().length'),1);
  await click(byId('hdl')+' .desk-page-title');await wait();
  await ev('document.getElementById("hdl-wave").scrollTop=0');
  await page.mouse.move(20,20);await shot('tabs-desk');
  const pos=()=>ev(`document.querySelector('[data-desk-action=new]').getBoundingClientRect().left`);
  const initial=await pos();
  await click('.tree-row[data-path$="atlas_top.sv"]');await wait();
  assert.equal(await page.locator('#editor-tabstrip:visible').count(),0);
  assert.equal(await pos(),initial);
  await page.evaluate(()=>SF.sessions.cycle(1));await wait();
  assert(await ev('SF.dock.isPanelVisible("hdl")'));
  await page.evaluate(()=>SF.sessions.cycle(-1));await wait();
  assert(await ev('SF.dock.isPanelVisible("editor")'));
  await click(byId('kb')+' .desk-page-title');await wait();
  await page.keyboard.press('Control+w');await wait();
  assert(await ev('!SF.dock.isPanelOpen("kb")&&SF.appActions.activeDocument().endsWith("atlas_top.sv")'));
  await click('[data-desk-file] .desk-page-title');await wait();
  await click('[data-desk-action=new]');await wait(120);
  assert(await page.locator('#new-file-editor').isVisible());await page.keyboard.press('Escape');await wait();
  if(!native)await page.setViewportSize({width:940,height:710});await wait();await shot('tabs-source');
  if(await ev('!!SF.layoutStudio')){
    const visible=await ev('SF.hdl.traceSource.roster().names()');
    await ev('SF.layoutStudio.apply("studio")');await wait();
    assert.equal(await ev('SF.layoutStudio.current()'),'studio');
    assert.equal(await ev('SF.dock.getLayoutSnapshot().groups.length'),4);
    assert(await ev('SF.dock.isPanelOpen("terminal")'));
    await ev('SF.layoutStudio.apply("content")');await wait();
    assert.equal(await ev('SF.layoutStudio.current()'),'content');
    assert.deepEqual(await ev('SF.hdl.traceSource.roster().names()'),visible);
  }else{
    await ev('SF.dock.useContentDesk()');await wait();
    assert.equal(await page.locator('.desk-page-header').count(),0);
    assert.equal(await ev('SF.dock.getLayoutSnapshot().groups.length'),6);
    await ev('SF.dock.useContentDesk()');await wait();
  }
  assert.equal(await ev('SF.dock.deskGroups().length'),1);
  console.log('PASS category and member rows, split/merge, fixed toolbar, create document, mode roundtrip');
  if(!native){
    const items=await page.evaluate(async()=>{
     const test=[];
     const wait=ms=>new Promise(r=>setTimeout(r,ms));
     for(const name of ['figures','refs','annex','terms','git','registers']){
       SF.dock.revealPanel(name);await wait(150);
       const panel=document.getElementById(name+'-panel'),head=panel.querySelector('.panel-commands-fixed,.panel-head,.git-repo-head');
       if(!head)continue;
       const item=document.createElement('div');item.style.cssText='min-height:3000px;flex:none';panel.appendChild(item);
       const before=head.getBoundingClientRect().top;panel.scrollTop=240;await wait(50);
       test.push([name,before,head.getBoundingClientRect().top,panel.scrollTop]);item.remove();panel.scrollTop=0;
     }
     return test;
    });
    assert.equal(items.length,6);
    for(const [id,before,after,top] of items){
      assert(top>0,id+' did not scroll');
      assert(Math.abs(before-after)<2,id+' header moved');
    }
    assert.equal(await ev('SF.dock.deskGroups().length'),1);
    console.log('PASS six additional fixed panel headers');
  }
};
