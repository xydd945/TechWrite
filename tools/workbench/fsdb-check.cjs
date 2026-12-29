'use strict';
// Fake hosts exercise path selection, isolation and cancellation only.
// Real conversion is separately checked by fsdb-live.cjs.
const assert=require('node:assert/strict');
module.exports=async({page,ev,wait,shot})=>{
  page.setDefaultTimeout(5400);
  await page.evaluate(()=>{
    const api=SF.api,invoke=api.invoke;
    window.fsdbHost={
      sessionId:'atlas-1',host:'eda-a',user:'engineer',port:22,label:'engineer@eda-a',fingerprint:'testKeyA',connected:true
    };
    window.reads=[];window.probes=[];
    SF.remote.sessionInfo=id=>({...window.fsdbHost,connected:id===window.fsdbHost.sessionId&&window.fsdbHost.connected});
    api.invoke=async(cmd,args)=>{
      if(cmd!=='trace_fsdb_probe')return invoke(cmd,args);
      probes.push(args);
      if(args.program?.includes('delayed'))await new Promise(r=>setTimeout(r,420));
      if(!args.interactive&&!args.program)throw Error('该主机当前环境未找到 fsdb2vcd。可改用交互式 Bash，或填写终端中 type -P fsdb2vcd 返回的绝对路径。也可由授权环境导出 VCD / FST。');
      return {program:args.program||'/eda/verdi/bin/fsdb2vcd',origin:args.program?'manual':'Verdi'};
    };
    SF.traceNative.open=async(file,opts)=>{reads.push({file,opts});return {id:'mock'}};
    window.dialogFor=()=>SF.traceAdapter.convert('/tmp/Atlas/test.fsdb',{...window.fsdbHost});
    dialogFor();
  });
  const dialog=page.locator('dialog[open][aria-label^="读取 FSDB"]');
  const path=dialog.getByLabel('远端 fsdb2vcd 路径',{exact:true});
  const env=dialog.getByLabel('运行环境',{exact:true});
  const check=dialog.getByRole('button',{name:'检测工具',exact:true});
  const status=dialog.locator('.fsdb-probe-status');
  await status.filter({hasText:'未找到'}).waitFor();
  assert.equal(await ev('reads.length'),0);
  await shot('fsdb-missing');
  await path.fill('fsdb2vcd -o output.vcd');await check.click();
  await status.filter({hasText:'绝对路径'}).waitFor();
  assert.equal(await ev('probes.length'),1);
  await path.fill('/opt/delayed/fsdb2vcd');await check.click();
  await path.fill('');await env.selectOption('interactive');
  await status.filter({hasText:'Verdi 安装目录'}).waitFor();await wait(470);
  assert(!(await status.innerText()).includes('delayed'));
  await shot('fsdb-interactive');
  const executable="/opt/EDA Tools/O'Brien/bin/fsdb2vcd";
  await path.fill(executable);await dialog.locator('.wb-accent').click();await dialog.waitFor({state:'hidden'});
  const input=await ev('reads.at(-1).opts.fsdb');
  assert.equal(input.program,executable);assert.equal(input.interactive,true);assert.equal(input.sessionId,'atlas-1');
  await ev('fsdbHost.sessionId="atlas-2";dialogFor()');
  await status.filter({hasText:'指定路径'}).waitFor();
  assert.equal(await path.inputValue(),executable);
  await page.keyboard.press('Escape');
  for(const [key,newValue] of [['host','eda-b'],['port',2222],['user','other'],['fingerprint','testKeyB']]){
    await page.evaluate(([name,value])=>{window.original={...fsdbHost};fsdbHost[name]=value;dialogFor()},[key,newValue]);
    await status.filter({hasText:'未找到'}).waitFor();
    assert.equal(await path.inputValue(),'');assert.equal(await env.inputValue(),'login');
    await page.keyboard.press('Escape');await ev('window.fsdbHost=window.original');
  }
  await ev('dialogFor()');await status.filter({hasText:'指定路径'}).waitFor();
  await ev('fsdbHost.connected=false');await dialog.locator('.wb-accent').click();
  await dialog.locator('[role=alert]').filter({hasText:'断开'}).waitFor();
  assert.equal(await ev('reads.length'),1);
  await page.keyboard.press('Escape');
  await ev('SF.traceAdapter.convert("C:/test/Atlas/local.fsdb")');
  assert.equal(await dialog.locator('.fsdb-probe-status').count(),0);
  assert(await dialog.getByLabel('授权的 fsdb2vcd 程序').isVisible());
  console.log('PASS FSDB remote probes, stale cancellation, command rejection, interactive mode, identity scoping and local fallback');
};
