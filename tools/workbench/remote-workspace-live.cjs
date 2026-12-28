'use strict';
const assert=require('node:assert/strict');
module.exports=async function ({page,ev,pause,host,user,port,folder,keys,password}){
  let id=null,job=null;
  async function login(first){
    await page.evaluate(({host,user,port,folder})=>SF.remote.connectProfile({
      host,user,port,sftpOnly:false,temporaryServer:true,auth:'password',openShell:false,x11:false
    },null,folder),{host,user,port,folder});
    await page.locator('#remote-auth-pass').fill(password);
    assert(!await page.locator('#remote-auth-remember').isChecked());
    await page.locator('#remote-auth-ok').click();
    if(first){
      await page.locator('#remote-trust-ok').waitFor();
      const fp=(await page.locator('#remote-trust-fp').innerText()).trim();
      assert(keys.includes(fp),'Key not pinned in known_hosts');
      await page.locator('#remote-trust-ok').click();
    }
    await page.waitForFunction(()=>SF.remote.sessionInfo().connected,null,{timeout:50000});
    id=await ev('SF.remote.currentSessionId()');
    assert.equal(await ev('SF.remote.currentMode()'),'agent');
    await page.waitForFunction(folder=>SF.remoteWorkspace?.primary()?.root===folder&&SF.hdlWorkflow.state().remote?.sessionId===SF.remote.currentSessionId(),folder,{timeout:14000});
  }
  try{
    await login(true);
    console.log('PASS verified host and temporary agent, auto mount, Makefile discovery');
    if(process.env.DW_CHECK_WINDOW==='1'){
      const child=await page.evaluate(folder=>SF.remoteWorkspace.mount(SF.remote.sessionInfo(),folder,{window:true}),folder);
      assert(Number.isSafeInteger(child)&&child>0);
      const bin=require('node:path').resolve('.tmp-build','dual-'+process.argv[2],'bin','dig-writer.exe');
      // Close only the new, unregistered test instance. No credential is
      // transferred to the other window, so it remains at authentication.
      require('node:child_process').execFileSync('powershell.exe',['-NoProfile','-Command',[
        "$ErrorActionPreference='Stop'",
        "$p=Get-Process -Id "+child,
        "if($p.Path -ne $env:DW_CHECK_WINDOW_BIN){throw 'Unexpected process'}",
        "try{for($i=0;$i -lt 120;$i++){$p.Refresh();if($p.HasExited){throw 'Second instance closed'};if($p.MainWindowHandle -ne 0){break};Start-Sleep -Milliseconds 200};if(!$p.MainWindowHandle){throw 'No independent window'}}",
        "finally{if(!$p.HasExited){[void]$p.CloseMainWindow();if(!$p.WaitForExit(8000)){$p.Kill();$p.WaitForExit()}}}"
      ].join(';').replace('};finally','}finally')],{windowsHide:true,env:{...process.env,DW_CHECK_WINDOW_BIN:bin},stdio:['ignore','ignore','pipe']});
      console.log('PASS second independent workspace window, original session preserved');
    }
    await page.locator('.tree-row[data-path$="/capture.sv"]').click();
    await page.waitForFunction(()=>SF.appActions.activeDocument()?.endsWith('/capture.sv'));
    const edit=await page.evaluate(async()=>{
      const node=document.getElementById('code-source');
      node.value+='\n// DW_SAVED\n';
      node.dispatchEvent(new Event('input',{bubbles:true}));
      return SF.appActions.saveCode();
    });
    assert.equal(edit,true);
    const result=await page.evaluate(async({id,folder})=>{
      const content=(await SF.api.sshReadFile(id,folder+'/capture.sv')).content;
      const res=await SF.workspaceSearch.search('DW_SAVED');
      const paths=await SF.remoteWorkspace.scan();
      return {saved:content.includes('DW_SAVED'),hits:res.total,files:paths.length,error:res.error};
    },{id,folder});
    assert(result.saved&&result.hits>0&&result.files>=3,JSON.stringify(result));
    console.log('PASS tree, edit, save, remote full-text search and HDL enumeration');
    await page.evaluate(async({id,folder})=>{
      const edit=(operation,name,dest)=>SF.api.invoke('ssh_workspace_edit',{sessionId:id,root:folder,path:folder+'/'+name,dest:dest?folder+'/'+dest:null,operation});
      await edit('mkdir','test-dir');await edit('new','test-dir/file.sv');
      await edit('rename','test-dir/file.sv','test-dir/value.sv');
      let blocked=false;
      try{await edit('remove','test-dir')}catch{blocked=true}
      if(!blocked)throw Error('Non-empty directory was not protected');
      await edit('remove','test-dir/value.sv');await edit('remove','test-dir');
    },{id,folder});
    console.log('PASS scoped SFTP mutations and non-empty directory protection');
    if(process.env.DW_CHECK_SYMBOLS==='1'){
      await page.locator('.tree-row[data-path$="/tb.sv"]').click();
      await page.waitForFunction(()=>SF.appActions.codeState()?.path.endsWith('/tb.sv'));
      await page.evaluate(async()=>{
        const n=document.getElementById('code-source'),at=n.value.indexOf('capture #');
        if(at<0)throw Error('missing DUT');
        n.setSelectionRange(at+2,at+2);
        await SF.codeNavigation.find(false,true);
      });
      await page.waitForFunction(()=>SF.appActions.activeDocument()?.endsWith('/capture.sv'));
      console.log('PASS remote RTL cross-file definition lookup');
    }
    const git=await page.evaluate(async()=>{
      const m=SF.remoteWorkspace.primary();
      const info=await SF.remoteWorkspace.query(m,'git_repo_info');
      const list=await SF.remoteWorkspace.query(m,'git_status',{workspace:info.workspace,root:info.root});
      return {repo:info.isRepo,untracked:list.some(item=>item.path==='tb.sv'&&item.untracked)};
    });
    assert(git.repo&&git.untracked);
    await page.locator('.tree-row[data-path$="/Board.pdf"]').click();
    await page.waitForFunction(()=>SF.appActions.activeDocument()?.endsWith('/Board.pdf'));
    assert(await page.evaluate(({id,folder})=>{
       const tab=SF.appActions.liveRemoteTab(id,folder+'/Board.pdf');
       return tab.kind==='pdf'&&tab.blobUrl?.startsWith('blob:');
    },{id,folder}));
    console.log('PASS remote Git status and binary PDF via file sidebar');
    await page.locator('.tree-row[data-path$="/capture.sv"]').click();
    await page.waitForFunction(()=>SF.appActions.activeDocument()?.endsWith('/capture.sv'));
    await ev('SF.dock.selectDesk("hdl")');await pause(250);
    if(process.env.DW_CHECK_FOREGROUND==='1'){
      await ev('SF.hdlWorkflow.pickTarget("attached");SF.hdlWorkflow.configure({},false)');
      await page.locator('#vf-run').click();
      await page.locator('dialog.make-review[open] .wb-accent').click();
      await page.waitForFunction(()=>SF.hdlWorkflow.tasks().some(j=>!j.live&&j.exitCode===0&&j.text.includes('DW_FOREGROUND')),null,{timeout:25000});
      await ev('SF.hdlWorkflow.configure({},true)');
      console.log('PASS foreground Make success');
    }
    await ev('SF.hdlWorkflow.pickTarget("durable")');
    await page.locator('#vf-run').click();
    const dlg=page.locator('dialog.make-review[open]');
    assert((await dlg.locator('.make-location').innerText()).includes(folder));
    await dlg.locator('.wb-accent').click();
    await page.waitForFunction(()=>SF.hdlWorkflow.tasks().at(-1)?.text.includes('DW_START'),null,{timeout:18000});
    job=await ev('SF.hdlWorkflow.tasks().at(-1).id');
    console.log('PASS detached Make started');
    await ev('SF.remote.disconnect()');
    await page.waitForFunction(()=>!SF.remote.currentSessionId()&&SF.hdlWorkflow.tasks().at(-1)?.detached);
    await login(false);
    await page.waitForFunction(()=>SF.hdlWorkflow.tasks().some(j=>j.resumed&&!j.live&&j.status==='ok'),null,{timeout:30000});
    const proof=await page.evaluate(job=>{
      const r=SF.hdlWorkflow.tasks().find(j=>j.id===job);
      return {started:r.text.split('DW_START').length-1,finished:r.text.includes('DW_END'),exit:r.exitCode};
    },job);
    assert.deepEqual(proof,{started:1,finished:true,exit:0});
    console.log('PASS confirmed same job after disconnect with complete transcript');
  }finally{
    if(id&&job){
      try{
        await page.evaluate(async({id,job})=>{
          const call=action=>SF.api.invoke('ssh_workspace_job',{sessionId:id,id:job,offset:0,action});
          if((await call('read')).code==null){await call('stop');await new Promise(r=>setTimeout(r,2000))}
          await call('clear');
        },{id,job});
        console.log('PASS cleaned remote test log');
      }catch(e){console.error('Job cleanup required',job)}
    }
    if(id)await page.evaluate(()=>SF.remote.disconnect()).catch(()=>{});
  }
};
