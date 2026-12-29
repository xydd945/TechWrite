'use strict';
const assert=require('node:assert/strict');
module.exports=async({page,ev,wait,shot,native=false,port,output})=>{
  page.setDefaultTimeout(8000);
  const current=()=>ev('SF.find.state()');
  const bar=page.locator('.find-widget:visible'),input=bar.locator('.find-input'),replace=bar.locator('.find-replace');
  const ready=()=>page.waitForFunction(()=>!SF.find.state().results.pending);
  const close=async()=>{await page.keyboard.press('Escape');await wait(100)};
  const open=async name=>{
    await page.evaluate(s=>SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/'+s),name);
    await page.waitForFunction(s=>SF.appActions.activeDocument()?.endsWith(s),name);await wait(280);
  };
  try{
    await open('lanes.sv');
    await page.waitForFunction(()=>!!document.getElementById('code-source').editor);
    await page.evaluate(()=>{
      const source=document.getElementById('code-source');
      window.starting=source.value;
      source.focus();source.setSelectionRange(0,0);source.editor.scrollToLine(1540);
    });
    await wait(370);
    await page.keyboard.press('Control+f');await input.fill('adc_data');await ready();
    let hit=await ev('document.getElementById("code-source").editor.lineOf(document.getElementById("code-source").selectionStart)');
    console.log('offscreen caret, first line',hit,(await current()).results);
    assert(hit>=1525&&hit<=1605);
    await input.press('Enter');await ready();
    assert(await ev('document.getElementById("code-source").editor.lineOf(document.getElementById("code-source").selectionStart)')>hit);
    await close();
    const count=await page.evaluate(()=>{
      const source=document.getElementById('code-source');
      const from=starting.indexOf('module lane_49 '),to=starting.indexOf('endmodule',from);
      if(from<0||to<0)throw Error('fixture');
      source.focus();source.editor.reveal(from,to);
      const body=starting.slice(from,to);
      window.changed=starting.slice(0,from)+body.replace(/adc_data/g,'sample_data')+starting.slice(to);
      return (body.match(/adc_data/g)||[]).length;
    });
    await wait(180);await page.keyboard.press('Control+h');
    await input.fill('adc_(data)');await input.press('Alt+r');await ready();
    await input.press('Alt+l');await ready();
    const limited=await current();
    assert(limited.scope.locked);assert.equal(limited.results.count,count);assert(count>=2);
    assert(await page.locator('.dw-search-scope:visible').count()>0);
    await replace.fill('sample_$1');await shot('find-scope');
    await bar.locator('.find-replace-one').click();await ready();
    assert.equal((await current()).results.count,count-1);
    await replace.press('Control+Alt+Enter');await ready();
    assert(await ev('document.getElementById("code-source").value===changed'));
    assert.equal((await current()).results.count,0);
    await input.press('Alt+r');await input.fill('sample_data');await ready();
    assert.equal((await current()).results.count,count);
    await replace.fill('adc_data');await bar.locator('.find-replace-all').click();await ready();
    assert(await ev('document.getElementById("code-source").value===starting'));
    await close();assert.equal(await page.locator('.dw-search-scope').count(),0);
    await page.keyboard.press('Control+z');await wait(120);
    assert(await ev('document.getElementById("code-source").value===changed'),'undo is one atomic scoped action');
    await page.keyboard.press('Control+y');await wait(120);
    assert(await ev('document.getElementById("code-source").value===starting'));
    await page.evaluate(()=>{
      const source=document.getElementById('code-source');
      source.focus();source.editor.reveal(0,300);
    });
    await page.keyboard.press('Control+h');await input.press('Alt+l');await input.fill('input');await ready();
    assert((await current()).scope.locked);
    await page.evaluate(()=>{
      const source=document.getElementById('code-source');
      source.value='// changed\n'+source.value;
      source.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await wait(160);
    assert((await current()).scope.invalid);
    assert(await bar.locator('.find-replace-all').isDisabled());
    await replace.fill('unwanted');await replace.press('Control+Alt+Enter');
    assert(await ev('!document.getElementById("code-source").value.includes("unwanted")'));
    await close();
    await page.evaluate(()=>{
      const source=document.getElementById('code-source');
      source.value=starting;
      source.dispatchEvent(new Event('input',{bubbles:true}));
    });
    console.log('PASS anchored search, locked scope, captures, grow, shrink, undo, redo and stale edits');
    await open('design.md');await ev('SF.appActions.setView("split")');await wait(420);
    const heading=page.locator('#preview h2').nth(35);
    await heading.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await wait(260);
    await heading.click();await page.keyboard.press('Control+f');await input.fill('Lane');await ready();
    const rendered=await current();
    console.log('rendered near Lane 35',rendered.results);
    assert(rendered.results.index>=33&&rendered.results.index<=37);
    await close();
    await heading.evaluate(el=>{
      const r=document.createRange();r.selectNodeContents(el);
      const sel=getSelection();sel.removeAllRanges();sel.addRange(r);
    });
    await page.keyboard.press('Control+h');await wait(150);
    await bar.waitFor();
    await input.fill('Lane');await ready();
    assert.equal(await ev('SF.find.targetInfo().id'),'source');
    assert.equal((await current()).results.count,1);
    assert((await current()).scope.locked);
    await close();
    await page.evaluate(async()=>{
      const root=document.createElement('div');
      root.id='long-search';root.style.cssText='position:fixed;left:30px;top:80px;width:60%;height:420px;overflow:auto;z-index:600;background:white';
      for(let i=0;i<7150;i++){
        const p=document.createElement('p');p.textContent='capture sample '+i+' repeated value';root.append(p);
      }
      document.body.append(root);
      root.children[6400].scrollIntoView({block:'center',behavior:'instant'});
      SF.find.open(SF.find.domTarget(root),'sample');
    });
    await ready();
    const long=await current();
    assert.equal(long.results.count,7150);assert(Math.abs(long.results.index-6400)<9);
    await close();await ev('document.querySelector("#long-search").remove()');
    console.log('PASS rendered preview to source range and 7,150-hit document');
    await page.evaluate(()=>{
      SF.runLog.write({id:'many',target:'test',owner:SF.appActions.getWorkspaceRoot()},'stdout',Array.from({length:9000},(_,n)=>'sample#'+n).join('\n'));
      SF.verification.showResults(2);
      SF.dock._api().getPanel('lab-verification').group.api.setSize({height:325});
    });
    await wait(430);
    const log=page.locator('.run-stream:visible').first();
    await log.evaluate(el=>{el.scrollTop=el.scrollHeight*.78;el.focus()});
    await wait(160);await page.keyboard.press('Control+f');await input.fill('sample#');
    await ready();const l=await current();
    console.log('Log',l.results);
    assert(l.results.index>7000&&l.results.index<7050);await close();
    if(native){
      await ev('SF.dock.closePanel("lab-verification")');
      await page.locator('.tree-row[data-path$="Board.pdf"]').first().click();
      await page.waitForFunction(()=>SF.appActions.mapContext().pdf?.getDocument()?.numPages===4);
      await ev('SF.appActions.mapContext().pdf.goToPage(3)');await wait(500);
      await ev('SF.find.open(SF.appActions.mapContext().pdf,"ADC_CLK")');
      await ready();await wait(240);
      const metadata=await page.evaluate(async()=>{
        const pdf=SF.appActions.mapContext().pdf,doc=pdf.getDocument();
        const pages=[];
        for(let i=0;i<doc.numPages;i++){
          const s=await doc.pageText(i);
          for(const hit of s.matchAll(/ADC_CLK/ig))pages.push(i+1);
        }
        return {pages,page:pdf.getPage(),result:SF.find.state().results};
      });
      const {pages,page:found,result}=metadata;
      assert(pages.length>1);assert.equal(result.count,pages.length);
      assert.equal(found,pages[result.index]);
      assert.equal(Math.abs(found-3),Math.min(...pages.map(n=>Math.abs(n-3))));
      for(let i=0;i<pages.length;i++){
        await input.press('Enter');await wait(160);
        const current=(result.index+i+1)%pages.length;
        const hit=await ev('SF.appActions.mapContext().pdf.getPage()');
        assert.equal(hit,pages[current],'page order after scan '+current);
        await page.waitForFunction(n=>!!document.querySelector('.pdfv-page[data-page="'+n+'"] .pdf-hit.current'),hit,{timeout:1800});
      }
      console.log('PASS PDF nearest page, stable selected offsets and document-order wrap',JSON.stringify(metadata));
      await close();
    }
  }catch(e){
    console.log('State',await current(),await ev('SF.find.targetInfo()'));
    await shot('scope-find-problem');throw e;
  }
};
