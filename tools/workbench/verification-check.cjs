'use strict';
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const makefile=[
 'TEST ?= adc_smoke_test','SEED ?= 42','.PHONY: sim check regress','sim:',
 '\t@echo \'DW_CASE {"test":"$(TEST)","seed":"$(SEED)","status":"FAIL","target":"sim","source":"capture_lane.sv","line":2,"wave":"sim.vcd","tick":"120"}\'',
 '\t@echo "DW_ARTIFACT summary.html"','check:','\t@echo "UVM_ERROR : 0"','regress:',
 ...Array.from({length:8},(_,i)=>Array.from({length:24},(_,j)=>'\t@echo \'DW_CASE '+JSON.stringify({
    test:['adc_smoke_test','fifo_wrap_test','dma_burst_test','csr_rw_test','fifo_full_test','irq_mask_test','axi_stall_test','reset_test'][i],
    seed:String(88315+j),status:[30,53,105,164].includes(i*24+j)?'FAIL':'PASS',target:'sim',wave:'sim.vcd',tick:'120',source:'capture_lane.sv',line:2})+'\'').join('\n')),
 '\t@echo "DW_ARTIFACT summary.html"',''].join('\n');
function fixtures(root){
 fs.writeFileSync(path.join(root,'Makefile'),makefile);
 fs.writeFileSync(path.join(root,'summary.html'),'<h1>Atlas regression report</h1><p>Integration fixture</p>');
 fs.writeFileSync(path.join(root,'adapter.fsdb'),'Not a real FSDB. File tree test only.');
}
async function check({page,ev,shot,wait,native,root}){
 page.setDefaultTimeout(6000);
 const click=sel=>page.locator(sel).first().click();
 const mode=async id=>{
   await click('#desk-mode');
   await page.locator('#desk-mode-list').getByText({hdl:'HDL IDE',content:'内容工作台',panels:'多面板工作台'}[id],{exact:true}).first().click();
   await wait(240);
   assert.equal(await ev('SF.deskState.mode()'),id);
 };
 if(!native)await page.evaluate(make=>{
   const invoke=SF.api.invoke;
   SF.api.invoke=async(name,args)=>{
     if(name==='hdl_info')return {directory:'C:/test/Atlas',make:'make',files:['Makefile']};
     return invoke(name,args);
   };
   SF.api.readTextFile=async()=>make;
 },makefile);
 try{
   if(await ev('SF.deskState.mode()')!=='content')await mode('content');
   await click('.tree-row[data-path$="capture_lane.sv"]');
   await wait(400);
   await mode('hdl');
   await page.waitForFunction(()=>!!SF.hdlWorkflow.state().ready);
   await page.evaluate(file=>SF.hdlWorkflow.load(file,'regress'),native?path.join(root,'Makefile'):'C:/test/Atlas/Makefile');
   await wait(350);
   await shot('verification-enter');
   assert(await page.locator('.verify-rail:visible').count());
   assert(await page.locator('.vf-results:visible').count());
   assert.equal(await page.locator('.verify-rail [data-goal]').count(),3);
   await click('.verify-rail [aria-label="运行配置"]');
   await page.locator('dialog[open] input[aria-label="TEST"]').fill('fifo_wrap_test');
   await page.locator('dialog[open] input[aria-label="SEED"]').fill('88321');
   await click('dialog[open] .wb-accent');
   await wait(220);
   assert.equal(await ev('SF.hdlWorkflow.state().variables.SEED'),'88321');
   if(native){
     const start=async()=>{
       await page.locator('dialog.make-review[open]').waitFor();
       assert((await page.locator('dialog.make-review .make-location').innerText()).replaceAll('\\','/').includes(root.replaceAll('\\','/')));
       await click('dialog.make-review[open] .wb-accent');
       await page.waitForFunction(()=>SF.hdlWorkflow.tasks().length&&!SF.hdlWorkflow.state().busy,null,{timeout:18000});
       await wait(320);
     };
     await click('#vf-run');await start();
     const summary=await ev('SF.hdlWorkflow.tasks().map(j=>[j.exitCode,j.status,j.cases.length,j.artifacts.length,j.stage,j.text.slice(-140)])');
     console.log('native regression',JSON.stringify(summary));
     assert.deepEqual(summary[0].slice(0,4),[0,'error',192,2]);
     await click('.vf-actions button');
     await wait(380);
     await shot('verification-matrix');
     await click('.vf-cell[title*="88321"][title^="fifo_wrap"]');
     await click('.vf-info .wb-accent');await start();
     assert.deepEqual(await ev('SF.hdlWorkflow.tasks().map(j=>[j.target,j.variables.SEED,j.cases.length])'),[['regress','88321',192],['sim','88321',1]]);
     await page.locator('.vf-tabs button').nth(3).click();
     await page.locator('.vf-product').filter({hasText:'sim.vcd'}).click();
     await page.waitForFunction(()=>SF.traceNative?.active()?.signals?.length>0,null,{timeout:10000});
     await shot('verification-wave');
     await page.locator('.vf-product').filter({hasText:'summary.html'}).click();
     await page.locator('.html-reader:visible .report-path').waitFor();
     await click('.tree-row[data-path$="adapter.fsdb"]');
     await page.getByText(/读取 FSDB · adapter.fsdb/).first().waitFor();
     await page.keyboard.press('Escape');await wait(300);
   }
   await mode('content');assert.equal(await ev('SF.dock.isPanelOpen("lab-verification")'),false);
   await mode('panels');await mode('hdl');
   assert(await page.locator('.vf-results:visible').count());
   const snapshot=await ev('SF.dock.captureWorkspaceLayout()');
   assert(snapshot.verification&&snapshot.dual.alternate&&snapshot.dual.extra.panels);
   await mode('content');
   console.log('PASS: HDL workspace real grid, navigation, variable configuration and independent layouts');
 }catch(error){
   await shot('verification-error');
   console.error('mode',await ev('SF.deskState.mode()'),await page.locator('dialog[open]').allTextContents());
   throw error;
 }
}
module.exports=Object.assign(check,{fixtures});
