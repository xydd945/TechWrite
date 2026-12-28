'use strict';
const assert=require('node:assert/strict');
module.exports=async function({page,ev,shot,wait}){
  page.setDefaultTimeout(4400);
  const messages=[];page.on('console',m=>{if(['error','warning'].includes(m.type()))messages.push(m.text().slice(0,180))});
  const open=label=>page.locator('#menubar .mb-btn').getByText(label,{exact:true}).first().click();
  const choose=async id=>{await open('预设');await page.locator('.studio-choice[data-item="'+id+'"]').first().click();await wait(200)};
  const snap=()=>ev('SF.dock.getLayoutSnapshot()');
  try{
    assert.deepEqual(await page.locator('#menubar .mb-btn').allTextContents(),['文件','编辑','视图','面板','预设','工程','运行','窗口','帮助']);
    assert.equal(await page.locator('#desk-mode,.hdl-tabs').count(),0);
    await page.locator('.tree-row[data-path$="capture_lane.sv"]').first().click();await wait(430);
    await ev('window.testEditor=document.getElementById("code-source");window.testBall=document.getElementById("assistant-ball");window.testTerm=document.getElementById("terminal-panel");window.testWave=document.getElementById("hdl-wave")');
    await open('预设');const search=page.locator('[aria-label="搜索预设"]');
    await search.fill('联合调试');
    await page.locator('.studio-choice[data-item=joint]').first().hover();
    assert.equal(await ev('SF.layoutStudio.current()'),'content');
    assert.equal(await ev('document.activeElement===document.querySelector("[aria-label=搜索预设]")'),true);
    await shot('studio-preview');
    await page.keyboard.press('Escape');
    await choose('hdl');
    await shot('studio-hdl');
    const size=await ev('SF.dock._api().getPanel("lab-verification").group.api.setSize({height:250});SF.dock._api().getPanel("lab-verification").group.api.height');
    await choose('pdf');
    const pdf=await ev('JSON.stringify(SF.dock.capturePreset().tree)');
    await choose('hdl');
    const restored=await ev('SF.dock._api().getPanel("lab-verification").group.api.height');
    console.log('Log height',size,restored);
    assert(Math.abs(size-restored)<=4);
    await ev('SF.layoutStudio.reset()');
    await choose('pdf');assert.equal(await ev('JSON.stringify(SF.dock.capturePreset().tree)'),pdf);
    await choose('hdl');
    await open('面板');
    await shot('studio-panels');
    const section=page.locator('.panel-browser .studio-section').filter({hasText:'设计与仿真'});
    await section.click();assert(await ev('SF.dock.isPanelOpen("hdl")'));await section.click();
    await page.keyboard.press('Escape');
    const all=await ev('SF.layoutModel.presets.map(t=>t.id)');
    assert.equal(all.length,18);
    for(const id of all){
      const target=await page.evaluate(id=>{
        const p=SF.layoutModel.presets.find(r=>r.id===id);
        if(!SF.layoutStudio.apply(id))throw Error('Failed '+id);
        return SF.layoutModel.ids(p.tree);
      },id);
      await wait(120);
      const state=await snap();
      if(id!=='content'&&id!=='focus'&&id!=='hdl')
        assert.deepEqual(state.panels.sort(),target.sort(),'panels for '+id);
      if(id==='focus'){assert(await ev('SF.layoutStudio.undo()'))}
      console.log(id,state.groups.length);
    }
    const order=await ev('SF.layoutModel.presets.map(x=>x.id).filter(n=>n!=="focus")');
    for(const id of [...order].reverse()){
      const shape=await page.evaluate(id=>{
        const m=SF.layoutModel,s=SF.layoutStudio;
        const shape=n=>n.ids?[...n.ids].sort().join(','):n.parts.length===1?shape(n.parts[0]):n.axis+'('+n.parts.map(shape).join('|')+')';
        s.apply(id);s.reset();
        return [shape(m.presets.find(r=>r.id===id).tree),shape(SF.dock.capturePreset().tree)];
      },id);
      assert.equal(shape[0],shape[1],id+' geometry: '+shape.join(' / '));
    }
    await choose('joint');
    await shot('studio-joint');
    await open('预设');
    await page.locator('.studio-browser-foot button').first().click();
    await page.locator('dialog[open] input[aria-label="预设名称"]').fill('Atlas 评审');
    await page.locator('dialog[open] .wb-accent').click();
    const mine=await ev('SF.layoutStudio.commands().find(c=>c.label==="Atlas 评审")?.id');
    assert(mine);await choose('content');await choose(mine.slice(7));
    assert(await ev('SF.dock.isPanelOpen("lab-schematic")'));
    await page.locator('#assistant-ball').click();await wait(350);
    await page.locator('#agent-input').fill('草稿 42');
    await shot('studio-orb');
    const rect=()=>ev('JSON.stringify(SF.dock.getLayoutSnapshot().groups)');
    const before=await rect();
    await ev('SF.orb.close()');assert.equal(await rect(),before);
    await choose('wave');
    await choose('hdl');
    await ev('SF.agent.open()');
    assert.equal(await page.locator('#agent-input').inputValue(),'草稿 42');
    assert(await ev('testEditor===document.getElementById("code-source")&&testWave===document.getElementById("hdl-wave")&&testTerm===document.getElementById("terminal-panel")&&testBall===document.getElementById("assistant-ball")'));
    await ev('SF.orb.close()');
    await choose('content');
    await page.evaluate(()=>{const el=document.querySelector('#code-source');el.focus();el.setSelectionRange(1,26)});
    await page.keyboard.press('Control+i');await wait(250);
    await shot('studio-quick');
    assert(await ev('SF.orb.visible()'));
    await page.keyboard.press('Escape');
    assert(await ev('!SF.orb.visible()'));
    await ev('SF.orb.toggleVisible()');
    assert(!await page.locator('#assistant-ball').isVisible());
    await open('视图');await page.locator('[data-item=show-ai]:visible').first().click();
    assert(await page.locator('#assistant-ball').isVisible());
    await ev('window.logJobs=[{id:"X1",owner:SF.appActions.getWorkspaceRoot(),target:"sim"},{id:"X2",owner:SF.appActions.getWorkspaceRoot(),target:"lint"}]');
    await ev('SF.runLog.write(logJobs[0],"stdout","ready");SF.runLog.write(logJobs[1],"stderr","error");SF.runLog.write(logJobs[0],"stdout","done");');
    const ordered=await ev('let testLog=document.createElement("div");SF.runLog.render(testLog,SF.appActions.getWorkspaceRoot(),true);Array.from(testLog.querySelectorAll(".run-chunk"),c=>[c.dataset.task,c.dataset.source,c.lastChild.textContent])');
    assert.deepEqual(ordered,[['X1','stdout','ready'],['X2','stderr','error'],['X1','stdout','done']]);
    console.log('PASS 18 presets, preview, groups, app-owned AI, tab references',messages.slice(0,3));
  }catch(e){
    console.error(messages.slice(-5));await shot('studio-error');throw e;
  }
};
