'use strict';
const assert=require('node:assert/strict');
module.exports=async({page,ev,wait,shot})=>{
  page.setDefaultTimeout(5500);
  const q=s=>page.locator(s).first();
  const menu=label=>page.locator('.mb-btn').filter({hasText:label}).first().click();
  await ev('SF.workspaceReady');await ev('SF.layoutStudio.apply("wave")');await wait(540);
  const close=async()=>{await page.keyboard.press('Escape');await wait(120)};
  try{
    await menu('工程');
    const project=await q('.mb-pop.open').innerText();
    assert.match(project,/Makefile/);assert.doesNotMatch(project,/按面板|搜索命令|当前操作|自定义常用|工具条/);
    await shot('menu-flow');
    await close();await menu('视图');
    assert.ok(await q('.mb-pop.open [data-item="op-palette"]').isVisible());
    assert.ok(await q('.mb-pop.open [data-item="jobs"]').isVisible());
    await close();await menu('面板');
    await q('[data-panel-commands="op-all"]').click();
    await q('.mb-pop.open [data-item^="actions-"]').waitFor();await close();
    for(const [id,section] of [['help-shortcuts','help-sec-keys'],['help-changes','help-sec-changes'],['help-support','donate-editor']]){
      await menu('帮助');if(id==='help-shortcuts')await shot('menu-help');
      await q('.mb-pop.open [data-item="'+id+'"]').click();
      await page.waitForFunction(section=>document.activeElement?.id===section,section);
      if(id==='help-changes')assert(await ev('document.querySelector(".help-changes").open'));
      await q('#help-close-top').click();await wait(100);
    }
    console.log('PASS separate panel, view, Makefile and help actions');
    await page.evaluate(()=>{
      window.copied=[];
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async v=>copied.push(v)}});
      const s=SF.scope.info().signals;
      const demo=SF.traceData.series([{t:0,clk:0,data:12},{t:10,clk:1,data:34},{t:20,clk:0,data:16},{t:40,clk:1,data:11},{t:80,clk:0,data:134},{t:120,clk:1,data:9},{t:160,clk:0,data:20},{t:200,clk:1,data:42}],
        {clk:1,data:16},{unit:'ns',scope:'tb_top',seconds:1e-9,name:'Atlas · AXI Stream'});
      const base=demo.signals;
      demo.signals=[];
      for(let i=0;i<4096;i++){
        const scope='tb_top.u_dut.lane['+i+']';
        for(let j=0;j<16;j++){
          const reference=['clk','rst_n','tvalid','tready','tdata','enable'][j]||'probe_'+j;
          demo.signals.push({...base[+(j===4||j>10)],scope,reference,name:scope+'.'+reference});
        }
      }
      demo.from=0;demo.to=200;
      SF.scope.open(demo);
    });
    await wait(630);
    const host=q('#hdl-wave');
    const main=q('#hdl-wave .hdl-wave-label');
    const laneName=await main.getAttribute('aria-label');
    await main.click({button:'right',force:true});
    await q('[data-ctx-id="lane.copy-name"]').click();
    assert.equal((await ev('copied')).at(-1),laneName);
    const names=await ev('SF.scope.info().signals.slice(0,2).map(s=>s.name)');
    await page.evaluate(n=>SF.scope.selectMany(n),names);await wait(180);
    await main.click({button:'right',force:true});
    await q('[data-ctx-id="lane.copy-name"]').click();
    assert.equal((await ev('copied')).at(-1),names.join('\n'));
    // The candidate library now opens with its modules collapsed. Exercise
    // that state before using the signal's context menu.
    await ev('SF.waveBrowser.open()');
    const library=q('.wave-library:visible');
    await library.locator('.wl-module').first().waitFor();
    assert.equal(await library.locator('.wl-signal').count(),0);
    await library.getByRole('button',{name:'展开所有模块',exact:true}).click();
    const lib=library.locator('.wl-signal:visible').first();
    const pin=await lib.getAttribute('data-signal');
    await lib.click({button:'right'});await q('[data-ctx-id="lane.copy-name"]').click();
    assert.equal((await ev('copied')).at(-1),pin);
    console.log('PASS clipboard full signal, multi-select and library');
    await ev('SF.scope.selectMany([]);SF.waveFormula.configure();true');
    const search=q('.logic-dialog .wave-picker input'),formula=q('.logic-dialog textarea');
    assert(await search.isVisible());
    assert((await page.locator('.logic-dialog .wave-pick-row').count())<30);
    await formula.fill('3 + REPLACE');await formula.evaluate(n=>n.setSelectionRange(4,11));
    await search.fill('lane[4095] tdATa');
    await page.waitForFunction(()=>document.querySelector('.wave-pick-row')?.title==='tb_top.u_dut.lane[4095].tdata');
    await search.press('Enter');
    const expected='3 + "tb_top.u_dut.lane[4095].tdata"';
    assert.equal(await formula.inputValue(),expected);
    assert(await formula.evaluate(n=>n===document.activeElement));
    await search.fill('lane[4095]');await wait(250);await shot('virtual-signal');
    await search.press('ArrowDown');await search.press('Enter');
    assert((await formula.inputValue()).endsWith('lane[4095].rst_n"'));
    await formula.fill(expected);await wait(280);
    await q('.logic-dialog [aria-label="虚拟信号名"]').fill('capture_plus_3');
    await q('.logic-dialog footer .wb-accent').click();
    await page.waitForFunction(()=>SF.scope.info().signals.some(x=>x.name==='capture_plus_3'));
    assert.equal(await ev('SF.scope.info().signals.find(x=>x.name==="capture_plus_3").expression'),expected);
    console.log('PASS 65,536 signal search, expression insertion, preview and creation');
    await page.evaluate(()=>{
      const token=window.progressTest={stopped:0};
      token.job=SF.jobs.start({title:'波形索引',file:'atlas.capture.vcd',stage:'读取采样',processed:128*1024**2,total:512*1024**2,unit:'bytes',
        cancel:()=>token.stopped++});
    });
    const corner=q('.job-float:visible');
    await corner.waitFor();assert.equal(await q('.job-float .job-meter').getAttribute('aria-valuenow'),'25');
    await main.click({force:true});
    await page.waitForFunction(()=>SF.jobs.list(true).some(x=>x.file==='atlas.capture.vcd'&&x.active()));
    await shot('tasks-floating');
    await q('.job-float-show').click();
    await q('.job-popover:visible').waitFor();await close();
    await corner.waitFor();await q('.job-float-fold').click();
    assert(await ev('progressTest.job.active()'));
    assert.equal(await corner.isVisible(),false);
    await ev('progressTest.job.done();progressTest.job=SF.jobs.start({title:"频谱分析",stage:"计算",cancel:()=>progressTest.stopped++});true');
    await corner.waitFor();assert.equal(await q('.job-float .job-meter').getAttribute('aria-valuenow'),null);
    await q('.job-float-stop').click();assert.equal(await ev('progressTest.stopped'),1);
    assert(await host.isVisible());
    console.log('PASS task corner progress, collapse and cancellation without closing trace');
  }catch(err){
    console.log('state',await ev('({open:[...document.querySelectorAll("dialog[open]")].map(n=>[n.getAttribute("aria-label"),n.querySelector("[role=alert]")?.textContent]),focus:document.activeElement?.id,notice:document.querySelector("#toast")?.textContent})'));
    await shot('wave-tools-problem');throw err;
  }
};
