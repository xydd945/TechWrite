'use strict';
const assert=require('node:assert/strict');
module.exports=async({page,ev,wait,shot,native=false})=>{
  page.setDefaultTimeout(8000);
  const bar=page.locator('.find-widget:visible'),input=bar.locator('.find-input');
  async function check(selector){
    await bar.waitFor();await wait(210);
    const host=page.locator(selector+':visible').first();
    const rect=await bar.boundingBox(),owner=await host.boundingBox(),field=await input.boundingBox();
    assert(owner&&rect,'missing viewport for '+selector);
    const gap=owner.width<380?6:10;
    assert(Math.abs(rect.y-owner.y-gap)<=2,'top '+selector+JSON.stringify({rect,owner}));
    assert(Math.abs(rect.x+rect.width-owner.x-owner.width+gap)<=2,'right '+selector+JSON.stringify({rect,owner}));
    assert(rect.width<=owner.width&&rect.height<=owner.height,'bound '+selector);
    assert(field.width>Math.min(172,owner.width*.33),'input width '+JSON.stringify(field));
    assert(await bar.evaluate(b=>b.scrollWidth<=b.clientWidth+1),'horizontal overflow');
    return {width:rect.width,input:field.width};
  }
  try{
    await page.locator('.tree-row[data-path$="capture_lane.sv"]').first().click();
    await page.waitForFunction(()=>SF.appActions.activeDocument()?.endsWith('capture_lane.sv'));
    await ev('SF.appActions.codeState().host.focus()');await page.keyboard.press('Control+f');await input.fill('adc');
    console.log('Code',await check('#code-pane'));await shot('find-code');
    await page.keyboard.press('Control+h');
    await bar.locator('.find-replace').waitFor();await bar.locator('.find-replace').fill('adc_valid');
    await check('#code-pane');await shot('find-replace');await page.keyboard.press('Escape');
    assert.equal(await ev('SF.find.isOpen()'),false);
    await page.evaluate(()=>SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/design.md'));
    await ev('SF.appActions.setView("split")');await wait(320);
    await ev('SF.appActions.mapContext().source.focus()');await page.keyboard.press('Control+f');await input.fill('Lane');
    console.log('Split left',await check('#source-pane'));
    assert.equal(await ev('SF.find.targetInfo().id'),'source');
    await shot('find-left');
    await page.locator('#preview h2').first().click();
    await page.waitForFunction(()=>SF.find.targetInfo()?.id==='preview');
    console.log('Split right',await check('#preview-pane'));
    assert.equal(await input.inputValue(),'Lane');
    await shot('find-right');
    if(!native){
      await page.setViewportSize({width:1020,height:780});await wait(370);
      console.log('Narrow',await check('#preview-pane'));
      await shot('find-narrow');
      await page.setViewportSize({width:1500,height:946});await wait(300);
    }
    await page.keyboard.press('Escape');
    await ev('SF.appActions.mapContext().source.focus()');await page.keyboard.press('Control+f');
    await input.fill('[');await bar.locator('[data-opt=regex]').click();
    assert(await input.evaluate(n=>n.getAttribute('aria-invalid')==='true'));
    await bar.locator('[data-opt=regex]').click();await page.keyboard.press('Escape');
    assert.equal(await ev('SF.find.isOpen()'),false);
    await ev('SF.appActions.mapContext().source.focus()');await page.keyboard.press('Control+Shift+f');
    const workspace=page.locator('#ws-search:visible');await workspace.waitFor();await wait(230);
    const global=await workspace.boundingBox(),left=await page.locator('#source-pane').boundingBox();
    assert(global.x>=left.x&&Math.abs(global.x+global.width-left.x-left.width+10)<2);
    await shot('find-workspace');
    await page.keyboard.press('Escape');await wait(100);
    await ev('SF.appActions.setView("source")');await wait(220);
    await ev('SF.deskPair.document(SF.appActions.activeDocument())');await wait(470);
    const pair=page.locator('.pair-source:visible').first();await pair.focus();
    await page.keyboard.press('Control+f');await input.fill('Lane 35');await wait(380);
    await check('.desk-reference');
    assert(await pair.evaluate(el=>el.scrollTop>4000),'pair only searched mounted rows');
    await page.keyboard.press('Escape');await ev('SF.deskPair.close()');
    await page.evaluate(()=>{
      SF.runLog.write({id:'s1',target:'test',owner:SF.appActions.getWorkspaceRoot()},'stdout',Array.from({length:6500},(_,n)=>'entry#'+n).join('\\n'));
      SF.verification.showResults(2);
      SF.dock._api().getPanel('lab-verification').group.api.setSize({height:325});
    });
    await wait(520);await page.locator('.run-stream:visible').first().focus();
    await page.keyboard.press('Control+f');await input.fill('entry#905');await wait(460);
    await check('.run-console');
    assert((await page.locator('.run-chunk.is-active').innerText()).includes('entry#905'));
    await shot('find-log');await page.keyboard.press('Escape');
    console.log('PASS focus, upper-right alignment, resize, replace, regex, Escape, workspace, full comparison and virtual Log');
    if(native){
      await ev('SF.dock.closePanel("lab-verification")');
      await page.locator('.tree-row[data-path$="Board.pdf"]').first().click();
      await page.waitForFunction(()=>SF.appActions.mapContext().pdf?.getDocument()?.numPages===4);
      await wait(300);
      await ev('SF.find.open(SF.appActions.mapContext().pdf,"ADC_CLK")');
      await bar.waitFor();await wait(460);
      const el=await ev('SF.appActions.mapContext().pdf.el.closest(".viewer-pdf-layer")!==null');
      if(el)await check('.viewer-pdf-layer');
      await shot('find-pdf');await page.keyboard.press('Escape');
      await page.locator('.tree-row[data-path$="capture_lane.sv"]').first().click();
      await wait(450);
      assert(await ev('SF.screens.detach("editor")'));
      try{
        await wait(630);
        const result=await page.evaluate(async()=>{
          const doc=SF.surfaces.root('editor'),a=doc.querySelector('#code-source');
          if(doc===document||!a)throw Error('Editor did not detach');
          a.focus();SF.find.open(SF.find.textareaTarget(a),'enable');
          await new Promise(r=>setTimeout(r,350));
          const widget=doc.querySelector('.find-widget');
          const host=doc.querySelector('#code-pane').getBoundingClientRect();
          const box=widget?.getBoundingClientRect();
          const result={main:!!document.querySelector('.find-widget:not(.hidden)'),x:host.right-box?.right,y:box?.top-host.top};
          SF.find.close({silent:true});return result;
        });
        assert(!result.main&&result.x>=5&&result.x<=12&&result.y>=5&&result.y<=12,JSON.stringify(result));
      }finally{await ev('SF.screens.collect("editor")')}
      console.log('PASS PDF and detached editor own the find widget');
    }
  }catch(e){
    console.error('current',await ev('SF.find.targetInfo()'));await shot('find-problem');throw e;
  }
};
