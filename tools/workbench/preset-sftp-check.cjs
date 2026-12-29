'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const path=require('node:path');
module.exports=async({page,ev,shot,wait,tui})=>{
  const server=spawn('python',['-I','-B',path.join(__dirname,'preset-sftp-lab.py'),...(tui?['--tui']:[])],{windowsHide:true,stdio:['pipe','pipe','inherit']});
  const lines=createInterface({input:server.stdout});
  const results=lines[Symbol.asyncIterator]();
  const take=async()=>{
    const msg=await results.next();
    assert(!msg.done,'local SSH lab not available; Python with Paramiko is required');
    return JSON.parse(msg.value);
  };
  page.setDefaultTimeout(12000);
  try{
    const {token,key,port}=await take();
    await ev('SF.layoutStudio.apply("terminal")');await wait(280);
    await ev('window.trip=[];document.addEventListener("sf:preset-changed",e=>trip.push(e.detail.to))');
    await page.evaluate(port=>SF.remote.connectProfile({host:'127.0.0.1',port,user:'atlas',
      auth:'password',openShell:true,sftpOnly:true,x11:false,temporaryServer:false},null,'/lab'),port);
    await page.locator('#remote-auth-pass').fill(token);
    assert(!await page.locator('#remote-auth-remember').isChecked());
    await page.locator('#remote-auth-ok').click();
    await page.locator('#remote-trust-ok').waitFor();
    assert.equal((await page.locator('#remote-trust-fp').innerText()).trim(),key,'ephemeral host identity');
    await page.locator('#remote-trust-ok').click();
    await page.waitForFunction(()=>SF.remote.sessionInfo().connected&&SF.remoteWorkspace.primary()?.root==='/lab'&&
      SF.terminal.sessions().some(t=>t.kind==='remote'&&!t.done),null,{timeout:24000});
    if(tui){
      const read=async()=>{server.stdin.write('stats\n');return take()};
      await tui(read);
      await ev('SF.remote.disconnect()');return;
    }
    const report=()=>ev('({preset:SF.layoutStudio.current(),session:SF.remote.currentSessionId(),shells:SF.terminal.sessions().filter(t=>t.kind==="remote"),groups:SF.dock.getLayoutSnapshot().groups.map(g=>g.panels),events:trip})');
    await wait(350);
    const mounted=await report();
    console.log('Initial mount',mounted.preset,JSON.stringify(mounted.events));
    // Also exercise a directory change after an explicit preset selection.
    // Assert both transitions, even when running against a broken baseline.
    if(mounted.preset!=='terminal')await ev('SF.layoutStudio.apply("terminal");trip.length=0');
    const original=await report();
    assert.equal(original.preset,'terminal');
    assert.deepEqual(original.events,[]);
    assert.equal(original.shells.length,1);
    for(const [dir,name] of [['alpha','capture.sv'],['beta','csr.sv'],['alpha','capture.sv']]){
      await ev('SF.remoteWorkspace.browse()');
      const picker=page.locator('dialog[open]').filter({has:page.locator('.rw-picker')});
      await picker.locator('.rw-picker button').first().waitFor();
      await picker.locator('input[aria-label="远端路径"]').fill('/lab/'+dir);
      await picker.getByRole('button',{name:'打开目录',exact:true}).click();
      await picker.waitFor({state:'hidden'});
      await page.locator('#file-tree [data-path$="/'+dir+'/'+name+'"]').first().waitFor();
      await wait(250);assert.deepEqual(await report(),original);
    }
    server.stdin.write('stats\n');
    const stats=await take();
    assert.equal(mounted.preset,'terminal');
    assert.equal(stats.sessions,1);assert.equal(stats.shells,1);
    assert.equal(stats.inputBytes,0,'switching directories wrote terminal bytes');
    assert(stats.readRoots.includes('/lab/alpha')&&stats.readRoots.includes('/lab/beta'));
    await shot('interaction-ssh');
    console.log('PASS pinned loopback SSH/SFTP, alpha → beta → alpha, one session, one shell, zero input bytes, zero preset changes');
    await ev('SF.remote.disconnect()');
  }catch(error){
    console.log('Lab state',await ev('({connected:SF.remote.sessionInfo().connected,preset:SF.layoutStudio.current(),events:window.trip,notice:document.querySelector("#toast .toast-text")?.textContent,open:[...document.querySelectorAll("dialog[open]")].map(n=>n.id)})'));
    throw error;
  }finally{
    const timer=setTimeout(()=>{if(server.exitCode==null)server.kill()},2400);
    try{
      if(server.exitCode==null){
        const stopped=once(server,'close');
        server.stdin.end('quit\n');await stopped;
      }
    }finally{clearTimeout(timer);lines.close()}
  }
};
