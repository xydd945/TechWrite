'use strict';
// Opt-in loopback CDP check in the disposable profile, with a remote test
// folder and host keys prepared by verification-live.py.
const assert=require('node:assert/strict');
async function run({page,ev,pause}){
  process.stdin.setEncoding('utf8');
  let data='';for await(const s of process.stdin)data+=s;
  const {folder,host,user,port,keys,password}=JSON.parse(data);
  assert(/^\/tmp\/dw-verify-[a-zA-Z0-9]{10}$/.test(folder));
  page.setDefaultTimeout(15000);
  if(process.env.DW_VERIFY_TREE==='1')return require('./remote-workspace-live.cjs')({page,ev,pause,host,user,port,folder,keys,password});
  await page.evaluate(({host,user,port,folder})=>SF.remote.connectProfile({host,user,port,sftpOnly:true,auth:'password',openShell:false,x11:false},null,folder),{host,user,port,folder});
  await page.locator('#remote-auth-pass').fill(password);
  assert(!await page.locator('#remote-auth-remember').isChecked());
  await page.locator('#remote-auth-ok').click();
  await page.locator('#remote-trust-ok').waitFor();
  const fp=(await page.locator('#remote-trust-fp').innerText()).trim();
  assert(keys.includes(fp),'SSH key not present in the local known_hosts file');
  await page.locator('#remote-trust-ok').click();
  await page.waitForFunction(()=>SF.remote.sessionInfo().connected,null,{timeout:20000});
  const id=await ev('SF.remote.currentSessionId()');
  try{
    if(process.env.DW_VERIFY_FSDB_CHECK==='1'){
      return await require('./fsdb-live.cjs')({page,ev,pause,folder});
    }
    if(process.env.DW_VERIFY_MAP==='1'){
      await page.evaluate(async folder=>{
        const sf=SF,read=sf.api.sshReadFile,invoke=sf.api.invoke;
        window.counts={reads:0,queries:0};
        sf.api.sshReadFile=(session,path,...rest)=>{
          if(path===folder+'/capture.sv')counts.reads++;
          return read(session,path,...rest);
        };
        sf.api.invoke=async (cmd,opts)=>{
          const result=await invoke(cmd,opts);
          if(cmd==='ssh_workspace_query'&&opts.operation==='git_line_hunks'){
            if(opts.directory!==folder||opts.args.path!=='capture.sv')throw Error('Unexpected Git path');
            counts.queries++;counts.hunks=result;
          }
          return result;
        };
        if(sf.remoteWorkspace.primary()?.root!==folder)await sf.remoteWorkspace.mount(sf.remote.sessionInfo(),folder);
      },folder);
      await page.locator('#file-tree .tree-row[data-path$="/capture.sv"]').first().click();
      await page.waitForFunction(()=>window.counts.queries>0&&SF.overview.visible().some(v=>v.name==='code'&&v.markers.some(m=>m.kind==='modified')),null,{timeout:12500});
      await page.locator('#outline-filter').fill('adc_data');
      await page.locator('#outline-rows [data-symbol=input]').first().click();
      await pause(330);
      const result=await ev('({...counts,selection:(h=>h.value.slice(h.selectionStart,h.selectionEnd))(SF.appActions.codeState().host)})');
      assert.equal(result.reads,1);
      assert.equal(result.selection,'adc_data');
      assert.deepEqual(result.hunks,[[1,1,1],[14,0,1]]);
      console.log('PASS real SSH public-key check, SFTP, HDL symbol & Git hunk navigation',JSON.stringify(result));
      return;
    }
    await ev('SF.dock.selectDesk("hdl")');
    await pause(400);
    await page.evaluate(path=>SF.hdlWorkflow.loadRemote(SF.remote.sessionInfo(),path),folder+'/Makefile');
    const submit=async (target,fail=false)=>{
      const count=await ev('SF.hdlWorkflow.tasks().length');
      await page.evaluate(target=>{SF.hdlWorkflow.pickTarget(target);SF.hdlWorkflow.configure({SEED:'88321'},false)},target);
      await page.locator('#vf-run').click();
      const modal=page.locator('dialog.make-review[open]');
      await modal.waitFor();
      assert((await modal.locator('.make-location').innerText()).includes(folder));
      assert((await modal.locator('.make-command').innerText()).includes(' -- '+target+' SEED=88321'));
      await modal.locator('.wb-accent').click();
      await page.waitForFunction(count=>SF.hdlWorkflow.tasks().length>count&&!SF.hdlWorkflow.tasks().at(-1).live,count,{timeout:130000});
      const result=await ev('SF.hdlWorkflow.tasks().at(-1)');
      const info={target,status:result.status,code:result.exitCode,seconds:result.duration,artifacts:result.artifacts.map(a=>a.name),pass:result.text.includes("DW_VCS_PASS checks=12"),ticks:result.text.split("DW_TICK").length-1};
      console.log('SSH Make',JSON.stringify(info));
      if(fail)assert.equal(result.status,'error');
      else assert.equal(result.status,'ok',target+' did not complete successfully');
      return info;
    };
    await submit('vcs-build');
    const sim=await submit('vcs-sim');
    assert(sim.pass&&sim.ticks===12);
    await submit('vcs-runtime-fail',true);
    const trace=await submit('trace');
    assert(trace.artifacts.includes('tiny.fsdb'));
    if(process.env.DW_VERIFY_FSDB==='1'){
      await page.locator('.vf-tabs button').nth(3).click();
      await page.locator('.vf-product').filter({hasText:'tiny.fsdb'}).click();
      const dlg=page.locator('dialog[open]');
      await dlg.locator('input[aria-label="起始时间"]').fill('5ns');
      await dlg.locator('input[aria-label="结束时间"]').fill('25ns');
      await dlg.locator('input[aria-label^="信号或层级"]').fill('/tb/data');
      await dlg.locator('.wb-accent').click();
      await page.waitForFunction(()=>SF.traceNative.active()?.indexed,null,{timeout:30000});
      const values=await page.evaluate(async()=>{
        const t=SF.traceNative,r=t.active(),s=r.signals[0].name;
        const values=await Promise.all([5,10,20].map(async tick=>(await t.values([s],BigInt(tick)))[s]));
        return {count:r.signals.length,values};
      });
      console.log('FSDB selected signal',JSON.stringify(values));
      assert.equal(values.count,1);
      assert.deepEqual(values.values.map(v=>v.toLowerCase()),['00000101','00000111','10xz0101']);
      await ev('SF.traceNative.close()');
    }
  }finally{
    await page.evaluate(id=>SF.api.sshDisconnect(id),id).catch(()=>{});
  }
}
module.exports=run;
