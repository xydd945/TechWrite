'use strict';
const assert=require('node:assert/strict');

module.exports=async({page,ev,wait,shot,native=false})=>{
  page.setDefaultTimeout(9000);
  const open=async name=>{
    await page.evaluate(name=>SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/'+name),name);
    await wait(200);
  };
  const testHistory=async()=>{
    await open('Atlas.md');await open('Timing.md');
    const button=page.locator('#btn-nav-history'),popup=page.locator('#nav-history-pop');
    await button.hover();await wait(200);
    const status=async()=>popup.evaluate(p=>{
      const r=p.getBoundingClientRect(),first=p.querySelector('[role=menuitem]')||p;
      const at=first.getBoundingClientRect(),hit=document.elementFromPoint(at.x+13,at.y+at.height*.5);
      return {items:p.querySelectorAll('[role=menuitem]').length,top:r.y,left:r.x,
        clipped:r.bottom>innerHeight||r.right>innerWidth||r.left<0||r.top<0,clickable:!!hit&&first.contains(hit),
        hit:hit?.id||hit?.className?.toString(),expanded:document.getElementById('btn-nav-history').getAttribute('aria-expanded')};
    });
    const first=await status();console.log('History hit test',first);
    await shot('history-menu');
    assert(first.clickable&&first.items>0&&!first.clipped);
    await button.click();await wait(510);assert.equal(await button.getAttribute('aria-expanded'),'true');
    if(!native){
      await page.setViewportSize({width:948,height:600});await wait(150);
      assert((await status()).clickable&&!(await status()).clipped);
      await page.setViewportSize({width:1500,height:946});await wait(175);
    }
    await page.keyboard.press('Escape');assert.equal(await button.getAttribute('aria-expanded'),'false');
    await button.focus();await page.keyboard.press('ArrowDown');
    await popup.locator('.nav-history-item:focus').first().waitFor();
    await page.keyboard.press('Enter');await wait(500);
    assert((await ev('SF.appActions.activeDocument()')).endsWith('Atlas.md'));
    assert.equal(await button.getAttribute('aria-expanded'),'false');
    await button.click();
    // The tree can grow between fixtures. Click the active file rather
    // than a fixed screen point that could open an unrelated source.
    await page.locator('#file-tree .tree-row[data-path$="Atlas.md"] .tree-name').first().click();
    await wait(100);
    assert.equal(await button.getAttribute('aria-expanded'),'false');
    console.log('PASS history overlay, click, resize, Escape, keyboard activation, outside click');
  };

  async function drag(from,to,after=true){
    const start=await from.boundingBox(),end=await to.boundingBox();
    assert(start&&end,'drag target missing');
    await page.mouse.move(start.x+12,start.y+start.height/2);await page.mouse.down();
    await page.mouse.move(start.x+24,start.y+start.height/2,{steps:4});
    const x=end.x+end.width*(after?.76:.24),y=end.y+end.height/2;
    await page.mouse.move(x,y,{steps:15});await page.mouse.move(x+1,y);
    await wait(70);await page.mouse.up();await wait(290);
  }
  async function order(){
    await open('atlas_top.sv');await open('atlas_csr.sv');await open('capture_lane.sv');
    const docs=page.locator('.desk-members .desk-mirror .tab:visible');
    const keys=async group=>group.evaluateAll(t=>t.map(x=>x.dataset.orderKey||x.dataset.path?.split(/[\\/]/).pop()||x.dataset.uid));
    assert.equal(await docs.count(),3);
    const before=await keys(docs),active=await ev('SF.appActions.activeDocument()');
    await drag(docs.first(),docs.last());
    assert.deepEqual(await keys(docs),[...before.slice(1),before[0]]);
    assert.equal(await ev('SF.appActions.activeDocument()'),active);
    const heads=page.locator('.desk-pages:not(.desk-members) .desk-page:visible');
    const start=await keys(heads);
    console.log('Groups',start);
    await drag(heads.last().locator('.desk-page-title'),heads.first(),false);
    const expected=[start.at(-1),...start.slice(0,-1)];
    assert.deepEqual(await keys(heads),expected);
    assert.equal(await ev('SF.appActions.activeDocument()'),active);
    assert.equal(await ev('SF.dock.deskGroups().length'),1,'drag within strip must not split the editor');
    await page.evaluate(()=>SF.deskTabs.sync());await wait(230);
    assert.deepEqual(await keys(heads),expected);
    await shot('desk-ordered');
    await page.evaluate(()=>SF.workbench.open('lab-measure'));await wait(240);
    await page.evaluate(()=>SF.workbench.open('lab-spectrum'));await wait(320);
    const children=page.locator('.desk-members .desk-page-set .desk-page:visible');
    const members=await keys(children);assert(members.length>=2,'tool category');
    await drag(children.first().locator('.desk-page-title'),children.last());
    assert.deepEqual(await keys(children),[...members.slice(1),members[0]]);
    await page.evaluate(async()=>{
      window.mockShellStarts=0;window.mockShellCloses=0;
      SF.api.localTermOpen=async()=>({termId:'local'+(++mockShellStarts),pid:200+mockShellStarts});
      SF.api.localTermClose=async()=>mockShellCloses++;
      SF.api.localTermResize=async()=>{};
      for(const name of ['cmd','powershell','cmd'])await SF.terminal.openLocal(name);
    });
    await wait(350);
    const shells=page.locator('#terminal-tabs .terminal-tab:visible');
    const prior=await keys(shells);assert.equal(prior.length,3);
    const focus=await ev('document.querySelector(".terminal-tab.active").dataset.uid');
    await drag(shells.last(),shells.first(),false);
    assert.deepEqual(await keys(shells),[prior[2],prior[0],prior[1]]);
    assert.deepEqual(await ev('SF.terminal.sessions().map(s=>s.uid)'),[prior[2],prior[0],prior[1]]);
    assert.deepEqual(await ev('[mockShellStarts,mockShellCloses,document.querySelector(".terminal-tab.active").dataset.uid]'),[3,0,focus]);
    await shot('terminal-ordered');
    console.log('PASS real drags on documents, category headers, grouped tools, terminal order and stable session identity');
  }

  try{
    await testHistory();await order();
  }catch(e){await shot('desk-experience-error');throw e;}
};
