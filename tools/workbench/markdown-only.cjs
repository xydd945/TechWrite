
'use strict';
const assert=require('node:assert/strict');
const sample=path=>require('node:fs').readFileSync('docs/example/Atlas/'+path,'utf8').replaceAll('\r\n','\n');
const files={
  'View.md':sample('Atlas.md'),
  'Example.mdown':'# 图表',
  'Review.MARKDOWN':'# 审阅',
  'Timing.txt':'# keep this literal\n\n**not markdown**\n\tend',
  'Receiver.sv':sample('rtl/capture_lane.sv').replace('module capture_lane','module receiver'),
  'Script.py':'# setup\nprint("ok")\n'
};
module.exports=async({page,ev,wait,shot,native=false})=>{
  page.setDefaultTimeout(10500);
  const viewMenu=page.locator('.mb-btn:visible').filter({hasText:/^视图$/}).first();
  const opts=page.locator('[data-item="view-wysiwyg"]:visible,[data-item="view-source"]:visible,[data-item="view-split"]:visible');
  const open=async name=>{
    await page.evaluate(n=>SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/'+n),name);
    await wait(340);
    assert((await ev('SF.appActions.activeDocument()')).endsWith(name),'did not open '+name);
  };
  async function check(eligible,menu=false){
    const info=await page.evaluate(()=>({
      can:SF.appActions.canSwitchMarkdownView(),
      kind:SF.appActions.mapContext().kind,
      commands:SF.cmdPalette.list().filter(c=>/\.view-(source|wysiwyg|split)$/.test(c.id)).length,
      actions:SF.appActions.dockPanelGroups('editor').flatMap(g=>g.items).filter(c=>/^editor\.(rendered|source|split)$/.test(c.id)).length,
      toggles:[...document.querySelectorAll('.view-switch,.dock-view-switch')].map(n=>!n.hidden&&n.querySelector('button')?.disabled===false)
    }));
    console.log('View controls',JSON.stringify(info));
    assert.equal(info.can,eligible);
    assert.equal(info.commands,eligible?3:0);
    assert.equal(info.actions,eligible?3:0);
    assert(info.toggles.length>0&&info.toggles.every(v=>v===eligible));
    if(menu){
      await viewMenu.click();await wait(200);
      assert.equal(await opts.count(),eligible?3:0);
      await shot(eligible?'markdown-views':'code-views');
      await page.keyboard.press('Escape');await wait(165);
    }
    return info.kind;
  }
  try{
    await open('View.md');await check(true,true);
    await shot('document-and-avatar');
    await ev("SF.appActions.setView('wysiwyg')");
    await page.locator('#doc').focus();await page.keyboard.press('Control+e');await wait(180);
    assert.equal(await ev('SF.appActions.getView()'),'source');
    for(const name of ['Timing.txt','Receiver.sv','Script.py']){
      await open(name);assert.equal(await check(false,name==='Receiver.sv'),'code');
      const source=page.locator('#code-source');
      await source.waitFor();const before=await source.evaluate(el=>el.value);
      assert.equal(before.trimEnd(),files[name].trimEnd());
      await source.focus();
      assert.equal(await ev("SF.appActions.setView('split')"),false);
      const captured=await source.evaluate(el=>!el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,ctrlKey:true,key:'e'})));
      assert.equal(captured,false,'non-Markdown consumed Ctrl+E');
      assert.equal(await ev('SF.appActions.getView()'),'source');
      assert.equal(await source.evaluate(el=>el.value),before);
      if(name==='Receiver.sv'){
        await source.click({button:'right',position:{x:50,y:18}});
        await wait(260);
        assert.equal(await page.locator('[data-ctx-id="doc.toggle-view"],[data-ctx-id="app.toggle-view"]').count(),0);
        await page.keyboard.press('Escape');
      }
    }
    for(const name of ['Example.mdown','Review.MARKDOWN']){await open(name);await check(true);}
    if(native){
      await open('Board.pdf');assert.equal(await check(false),'pdf');
      await open('Timing.html');assert.equal(await check(false),'html');
    }
    for(const name of ['README','archive.txt','remote.md']){
      // In-memory remote payload, no network connection.
      await page.evaluate(n=>SF.appActions.openRemoteDoc({sessionId:'offline-fixture',remotePath:'/example/'+n,content:'# literal',label:'Fixture'}),name);
      await wait(200);await check(name==='remote.md');
    }
    await open('View.md');await check(true);
    await ev("SF.appActions.setView('split')");await wait(270);
    assert.equal(await ev('SF.appActions.getView()'),'split');
    await page.locator('#source').focus();await page.keyboard.press('Control+e');await wait(300);
    assert.equal(await ev('SF.appActions.getView()'),'wysiwyg');
    console.log('PASS Markdown-only commands, menus, toolbar, Ctrl+E, source preservation, local and remote fixtures');
  }catch(e){await shot('markdown-only-error');throw e;}
};
module.exports.files=files;
