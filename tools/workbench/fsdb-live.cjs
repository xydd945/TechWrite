'use strict';
// Run through verification-live.py --fsdb-check using its ephemeral directory.
const assert=require('node:assert/strict');
module.exports=async({page,ev,pause,folder})=>{
  assert(/^\/tmp\/dw-verify-[a-zA-Z0-9]{10}$/.test(folder));
  await page.evaluate(async folder=>{
    const ws=SF.remoteWorkspace;
    if(ws.primary()?.root!==folder)await ws.mount(SF.remote.sessionInfo(),folder);
  },folder);
  const file=page.locator('#file-tree .tree-row[data-path$="/tiny.fsdb"]').first();
  await file.click();
  const dlg=page.locator('dialog[open][aria-label^="读取 FSDB"]'),probe=dlg.locator('.fsdb-probe-status');
  const path=dlg.getByLabel('远端 fsdb2vcd 路径',{exact:true}),environment=dlg.getByLabel('运行环境',{exact:true});
  const apply=dlg.locator('.wb-accent'),test=dlg.getByRole('button',{name:'检测工具',exact:true});
  async function ready(){
    await dlg.locator('.fsdb-probe-status:is([data-state=ready],[data-state=error])').waitFor();
    assert.equal(await probe.getAttribute('data-state'),'ready','The known test host must report an executable');
  }
  async function submit(){
    await dlg.getByLabel('起始时间',{exact:true}).fill('5ns');
    await dlg.getByLabel('结束时间',{exact:true}).fill('25ns');
    await dlg.locator('input[aria-label^="信号或层级"]').fill('/tb/data');
    await apply.click();
    await page.waitForFunction(()=>SF.traceNative.active()?.indexed||
      !!document.querySelector('dialog[open] [role=alert]:not([hidden]),dialog[open] .fsdb-probe-status[data-state=error]'),null,{timeout:40000});
    if(await dlg.isVisible()){
      const message=await dlg.locator('[role=alert]:not([hidden]),.fsdb-probe-status[data-state=error]').first().textContent();
      throw Error(message.slice(0,178));
    }
    const result=await page.evaluate(async()=>{
      const t=SF.traceNative,r=t.active(),s=r.signals[0].name;
      return {n:r.signals.length,values:await Promise.all([5,10,20].map(async tick=>(await t.values([s],BigInt(tick)))[s].toLowerCase()))};
    });
    assert.deepEqual(result,{n:1,values:['00000101','00000111','10xz0101']});
    await ev('SF.traceNative.close()');await pause(210);
    console.log('PASS remote FSDB extraction at 5/10/20 ns',JSON.stringify(result));
  }
  await ready();
  const selected=(await probe.textContent()).match(/  (\/.*\/fsdb2vcd)$/)?.[1];
  assert(selected,'resolved remote tool');
  await submit();
  await ev('SF.dock.revealPanel("files")');await file.click();await ready();
  await path.fill(folder+'/missing/fsdb2vcd');await test.click();
  await probe.filter({hasText:'路径不存在'}).waitFor();
  await path.fill(folder+'/private/fsdb2vcd');await test.click();
  await probe.filter({hasText:'没有执行权限'}).waitFor();
  await path.fill(selected);await environment.selectOption('interactive');await ready();
  await submit();
  await ev('SF.dock.revealPanel("files")');await file.click();await ready();
  assert.equal(await path.inputValue(),selected);assert.equal(await environment.inputValue(),'interactive');
  await dlg.getByText('恢复自动查找',{exact:true}).click();await ready();
  assert.equal(await path.inputValue(),'');assert.equal(await environment.inputValue(),'login');
  console.log('PASS login and interactive Bash, invalid path, permission denied, per-host settings and reset');
};
