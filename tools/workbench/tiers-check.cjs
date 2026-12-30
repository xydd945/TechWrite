'use strict';
const assert=require('node:assert/strict');
module.exports=async function({page,ev,shot,wait,native=false}){
  const click=async(sel,options={})=>{await page.locator(sel).first().click({timeout:6000,...options});await wait(200);};
  const file=async name=>{
    const selector='.tree-row[data-path$="'+name+'"]';
    if(name.endsWith('.sv'))await page.locator(selector).first().dblclick({timeout:5000});
    else await click(selector);
    await page.waitForFunction(name=>SF.appActions.activeDocument().endsWith(name),name,{timeout:12000}).catch(async e=>{
      console.log(name,await ev('SF.appActions.activeDocument()'),await ev('SF.appActions.documentTabs().map(t=>t.title)'));
      await shot('tier-timeout');throw e;
    });
    if(native&&name.endsWith('.pdf'))await page.locator('#viewer-pane canvas:visible').first().waitFor({timeout:12000});
    await wait(240);
  };
  const top='.desk-pages:not(.desk-members) ';
  const category=name=>top+'[data-kind="'+name+'"] .desk-page-title';
  const docs=()=>ev('SF.appActions.documentTabs().map(t=>SF.basename(t.path))');
  const active=()=>ev('SF.basename(SF.appActions.activeDocument())');
  const children=()=>page.locator('.desk-members .desk-mirror .tab:visible').count();
  const menu=()=>page.locator('.dw-menu:visible').last();
  const open=async id=>{await page.evaluate(id=>SF.workbench.open(id),id);await wait(280);};
  await file('Board.pdf');
  assert.equal(await children(),0);
  await file('Power.pdf');await file('Atlas.md');await file('Interfaces.pdf');
  assert.equal(await page.locator(category('PDF')).count(),1);
  assert.equal(await children(),3);assert.equal(await docs().then(t=>t.length),4);
  await shot('category-pdf');
  await click('.desk-mirror [data-path$="Power.pdf"]',{button:'right'});
  assert(!/保存|关闭面板|重置停靠|编辑器设置/.test(await menu().innerText()));
  assert.equal(await active(),'Interfaces.pdf');
  await shot('member-menu');
  await menu().getByText('关闭标签',{exact:true}).click({timeout:3000});await wait(350);
  assert.equal(await active(),'Interfaces.pdf');assert(!(await docs()).includes('Power.pdf'));
  assert.equal(await children(),2);
  await click('.desk-mirror [data-path$="Board.pdf"]');await wait();
  assert.equal(await active(),'Board.pdf');
  await click(category('文档'));assert.equal(await children(),0);
  await click(category('PDF'));assert.equal(await active(),'Board.pdf');
  await click(category('PDF'),{button:'right'});
  const groupText=await menu().innerText();assert.match(groupText,/关闭此组的 2 个文件/);
  assert(!groupText.includes('保存'));
  await menu().getByText('关闭此组的 2 个文件',{exact:true}).click({timeout:4000});await wait(450);
  assert.deepEqual(await docs(),['Atlas.md']);assert.equal(await children(),0);
  console.log('PASS PDF merge and activation, background close, scoped group close and context commands');
  await file('atlas_top.sv');await file('atlas_csr.sv');
  assert.equal(await children(),2);
  await click('.desk-mirror [data-path$="atlas_top.sv"]',{button:'right'});
  assert.match(await menu().innerText(),/与另一文档并排查看/);
  assert.equal(await active(),'atlas_csr.sv');
  await page.keyboard.press('Escape');await wait(150);
  await open('lab-measure');await open('lab-spectrum');await open('lab-transactions');await open('remote');
  assert.equal(await page.locator(top+'[data-desk-panel=remote]').count(),0);
  assert.equal(await page.locator('#terminal-panel #remote-panel:visible').count(),1);
  assert.equal(await page.locator('#remote-panel').count(),1);
  assert.equal(await page.locator('.desk-members:visible').count(),0);
  const divider=page.locator('.terminal-rail-divider');
  const width=async()=>(await page.locator('#terminal-rail').boundingBox()).width;
  const initial=await width();await divider.focus();await page.keyboard.press('ArrowRight');await wait();
  assert((await width())>initial);
  await click('#terminal-rail-toggle');assert.equal(await page.locator('#remote-panel:visible').count(),0);
  await open('remote');assert.equal(await page.locator('#remote-panel:visible').count(),1);
  if(!native){
    const sequence=await page.evaluate(()=>{
      const t=SF.terminal,r=SF.remote,original=[t.activeTerm,r.currentSessionId,r.selectSession];
      const selected=[];let session='A';
      const signal=id=>{t.activeTerm=()=>({sessionId:id,kind:'remote'});document.dispatchEvent(new Event('sf:terminal-active'));};
      r.currentSessionId=()=>session;
      r.selectSession=id=>{session=id;selected.push(id)};
      const pin=document.querySelector('.terminal-rail-lock');
      document.dispatchEvent(new Event('sf:remote-session'));
      signal('B');pin.click();signal('C');const pinned=session;pin.click();
      [t.activeTerm,r.currentSessionId,r.selectSession]=original;
      document.dispatchEvent(new Event('sf:remote-session'));
      return {selected,pinned,unified:!!SF.layoutStudio,lockHidden:pin.hidden};
    });
    if(sequence.unified){
      assert(sequence.lockHidden);
      assert.deepEqual(sequence.selected,[]);
      assert.equal(sequence.pinned,'A','switching shells must not navigate the unified workspace');
    }else{
      assert.equal(sequence.lockHidden,false);assert.equal(sequence.pinned,'B');
      assert.deepEqual(sequence.selected,['B','C']);
    }
    console.log('PASS terminal navigation matches the active workspace policy');
  }else{
    await click('#terminal-empty [data-launch=cmd]');
    await page.waitForFunction(()=>SF.terminal.count()===1,null,{timeout:9000});
    await click('.terminal-tab',{button:'right'});
    const text=await menu().innerText();
    assert.match(text,/重命名标签/);assert.doesNotMatch(text,/粘贴|清空|复制路径/);
    await page.keyboard.press('Escape');
  }
  await shot('terminal-rail');
  await click(category('分析'));assert.equal(await page.locator('.desk-members .desk-page:visible').count(),3);
  await click('.desk-members [data-desk-panel="lab-measure"] .desk-page-title');
  assert(await ev('SF.dock.isPanelVisible("lab-measure")'));
  await click(category('源码'));assert.equal(await children(),2);
  await shot('category-code');
  if(await ev('!!SF.layoutStudio')){
    const activeBefore=await active();
    await page.evaluate(()=>SF.layoutStudio.apply('hdl'));await wait();
    assert.equal(await ev('SF.layoutStudio.current()'),'hdl');
    assert.equal(await active(),activeBefore);
    await page.evaluate(()=>SF.layoutStudio.apply('content'));await wait();
    assert.equal(await ev('SF.layoutStudio.current()'),'content');
    assert.equal(await active(),activeBefore);
  }else{
    await page.evaluate(()=>SF.dock.useContentDesk());await wait();
    assert.equal(await page.locator('.desk-page-header').count(),0);
    await page.evaluate(()=>SF.dock.useContentDesk());await wait();
  }
  await open('terminal');
  assert.equal(await page.locator('#terminal-panel #remote-panel:visible').count(),1);
  assert.equal(await page.locator('#remote-panel').count(),1);
  if(native)assert.equal(await ev('SF.terminal.count()'),1);
  console.log('PASS code and analysis members, remote rail sizing, collapse, reveal and mode roundtrip');
  if(!native){
    await ev("SF.appActions.mergeDeskFiles(Array.from({length:1000},(_,i)=>'board-'+i+'.pdf'))");
    await ev("SF.appActions.activateDocument('C:/test/Atlas/board-999.pdf')");await wait();
    assert.equal(await page.locator(category('PDF')+' .desk-page-count').textContent(),'1000');
    const result=await page.locator('.desk-members .desk-mirror').evaluate(strip=>{
      const tab=strip.querySelector('.tab.active').getBoundingClientRect(),box=strip.getBoundingClientRect();
      return {mounted:strip.childElementCount,visible:tab.left>=box.left-1&&tab.right<=box.right+1};
    });
    assert(result.mounted<50&&result.visible);
    console.log('PASS 1000 suspended PDF labels, selected last tab visible',result);
    const bar=page.locator('.desk-members .desk-mirror'),last=bar.locator('.tab.active');
    const [start,frame,edge]=await Promise.all([last.boundingBox(),bar.boundingBox(),bar.evaluate(b=>b.scrollLeft)]);
    const y=start.y+start.height/2;
    await page.mouse.move(start.x+30,y);await page.mouse.down();
    try{
      await page.mouse.move(start.x+12,y,{steps:4});
      await page.mouse.move(frame.x+10,y,{steps:22});
      await page.waitForFunction(edge=>document.querySelector('.desk-members .desk-mirror').scrollLeft<edge-1150,edge,{timeout:6500});
      await page.mouse.move(frame.x+190,y,{steps:4});await wait(90);
    }finally{await page.mouse.up()}
    await wait(250);
    const rank=async()=>last.evaluate(t=>Number(t.getAttribute('aria-posinset')));
    const position=await rank();
    assert(position<994&&position>0,'move beyond the original viewport');
    assert.equal(await ev("SF.appActions.activeDocument().split('/').at(-1)"),'board-999.pdf');
    assert.equal(await bar.locator('[class*="tab-moving"],.tab-after,.tab-before').count(),0);
    await last.focus();
    await page.keyboard.press('Control+Shift+PageDown');await wait(220);
    assert.equal(await rank(),position+1);
    await page.keyboard.press('Control+Shift+PageUp');await wait(220);
    assert.equal(await rank(),position);
    assert.equal(await last.evaluate(t=>t===t.ownerDocument.activeElement),true);
    assert.equal(await ev('SF.dock.deskGroups().length'),1);
    console.log('PASS virtual edge scroll and keyboard reorder',1000,position);
  }
};
