'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),readline=require('node:readline');
// Run only from the workbench harness with its fresh, owned profile.
module.exports=async function({page,ev,wait}){
  const fs=require('node:fs');
  const profile=fs.realpathSync(process.env.DW_UI_TEST_PROFILE);
  assert.equal(path.dirname(profile).toLowerCase(),path.resolve('.tmp-workbench/profiles').toLowerCase());
  assert.equal(fs.readFileSync(path.join(profile,'.bench-owner'),'utf8'),'DigWriter WebView2 fixture v1 '+path.basename(profile));
  assert.equal(path.normalize(await ev('SF.appActions.getWorkspaceRoot()')).replace(/^\\\\\?\\/,'').toLowerCase(),path.join(profile,'Atlas').toLowerCase());
  assert.equal(await ev('SF.remote.listSessions().length'),0);
  const host='127.0.0.1';
  const wave=process.env.DW_SFTP_WAVE_FIXTURE==='1';
  const server=cp.spawn(process.env.DW_QA_PY||'python',[path.join(__dirname,'sftp-memory.py'),...(wave?['--wave']:[])],{windowsHide:true,stdio:['pipe','pipe','inherit']});
  const finished=new Promise(resolve=>{server.once('error',resolve);server.once('exit',resolve)});
  server.stdin.on('error',()=>{});
  const reply=readline.createInterface({input:server.stdout})[Symbol.asyncIterator]();
  const receive=async()=>{
    const {done,value}=await reply.next();
    if(done)throw Error('Local fixture unavailable. Use Python with Paramiko.');
    return JSON.parse(value);
  };
  const dump=async()=>{server.stdin.write('dump\n');return receive()};
  const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
  page.setDefaultTimeout(7500);
  const row=p=>page.locator('#file-tree .tree-row[data-path$="/lab/'+p+'"]').first();
  const modal=page.locator('dialog.lab-modal[open]').last();
  const confirm=async()=>{await modal.locator('footer .wb-accent').click();await wait(200)};
  const action=async(p,id)=>{
    await row(p).click({button:'right'});await wait(115);
    const target=page.locator('.ctx-item[data-ctx-id="ssh-tree.'+id+'"]:visible').last();
    if(!await target.isVisible())await page.locator('.ctx-item[data-ctx-id=__more]:visible').last().hover();
    await target.click();await wait(90);
  };
  try{
    const {port,fingerprint,secret}=await receive();
    assert(port>=1024&&port<65536&&fingerprint.startsWith('SHA256:'));
    await page.evaluate(({host,port})=>SF.remote.connectProfile({
      name:'Atlas SFTP',host,user:'atlas',port,sftpOnly:true,auth:'password',openShell:false,x11:false,x11Explicit:true
    },null,'/lab'),{host,port});
    await page.locator('#remote-auth-pass').fill(secret);
    assert(!await page.locator('#remote-auth-remember').isChecked());
    await page.locator('#remote-auth-ok').click();
    await page.locator('#remote-trust-ok').waitFor();
    assert.equal((await page.locator('#remote-trust-fp').innerText()).trim(),fingerprint);
    await page.locator('#remote-trust-ok').click();
    await page.waitForFunction(()=>SF.remote.sessionInfo()?.connected,null,{timeout:18000});
    assert.equal(await ev('SF.remote.currentMode()'),'sftp');
    await page.waitForFunction(()=>SF.remoteWorkspace.primary()?.root==='/lab');
    const session=await ev('SF.remote.currentSessionId()');
    const check=()=>page.evaluate(({session,port,fingerprint})=>{
      const m=SF.remoteWorkspace.primary();
      if(m?.sessionId!==session||m?.port!==port||m?.fingerprint!==fingerprint||m?.root!=='/lab'||
        m?.host!=='127.0.0.1'||SF.remoteWorkspace.roots().length!==1)throw Error('Unexpected SFTP target');
    },{session,port,fingerprint});
    await check();
    const n=1048593;
    const expected=Buffer.alloc(n);
    for(let i=0;i<n;i++)expected[i]=(i*31)%251;
    const drop=async()=>row('upload').evaluate((target,n)=>{
      const x=new Uint8Array(n);for(let i=0;i<n;i++)x[i]=(i*31)%251;
      const dt=new DataTransfer();dt.items.add(new File([x],'采样.bin'));
      for(const type of ['dragenter','dragover','drop'])
        target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt}));
    },n);
    await drop();await modal.waitFor();
    assert.match(await modal.textContent(),/\/lab\/upload/);
    await confirm();
    await row('upload/采样.bin').waitFor({timeout:13000});
    const upload=await dump();
    assert.deepEqual(upload.items['/lab/upload/采样.bin'],[n,hash(expected)]);
    console.log('PASS packaged WebView2 → binary IPC → SFTP, 3 chunks,',n,'bytes, matching SHA-256');
    await drop();await wait(550);assert.equal(await modal.count(),0);
    assert.deepEqual((await dump()).events,upload.events);
    await action('reference','copy-item');await action('upload','paste');await modal.waitFor();
    assert.equal(await modal.locator('input').inputValue(),'reference');await confirm();
    await row('upload/reference').waitFor();
    assert.deepEqual((await dump()).items['/lab/upload/reference/pin.txt'],[12,hash(Buffer.from('do not touch'))]);
    await action('upload/reference','remove');await modal.waitFor();assert.match(await modal.textContent(),/1 个目录，1 个文件/);
    await page.keyboard.press('Escape');await wait(170);
    assert('/lab/upload/reference' in (await dump()).items);
    await check();
    await action('upload/reference','remove');await modal.waitFor();await check();await confirm();
    await row('upload/reference').waitFor({state:'hidden'});
    const final=await dump();
    assert.equal('/lab/upload/reference' in final.items,false);
    assert.deepEqual(final.items['/lab/reference/pin.txt'],[12,hash(Buffer.from('do not touch'))]);
    assert.deepEqual(final.items['/lab/upload/采样.bin'],[n,hash(expected)]);
    assert(!Object.keys(final.items).some(p=>p.includes('.digwriter-')));
    assert.deepEqual(final.events.filter(e=>['rmdir','remove'].includes(e[0])),
      [['remove','/lab/upload/reference/pin.txt'],['rmdir','/lab/upload/reference']]);
    console.log('PASS loopback SFTP: collision, recursive copy, cancel, remove, preserved original and no staging files');
    if(wave){
      await check();
      const dialog=page.locator('dialog[open][aria-label^="读取 FSDB"]');
      const start=async name=>{
        await row(name).click();
        await dialog.locator('.fsdb-probe-status[data-state=ready]').waitFor();
        await dialog.locator('footer .wb-accent').click();
        await dialog.waitFor({state:'hidden',timeout:2000});
      };
      await start('slow.fsdb');
      await page.waitForFunction(()=>SF.jobs.list().some(j=>j.title==='FSDB'&&j.stage.startsWith('接收 VCD')&&j.processed===262144),null,{timeout:8000});
      await page.locator('.job-float-stop[aria-label="取消 slow.fsdb"]:visible').click();
      for(let i=0;i<60;i++){
        if((await dump()).events.some(e=>e[0]==='cancelled'))break;
        await wait(50);
      }
      assert((await dump()).events.some(e=>e[0]==='cancelled'));
      assert.equal(await ev('SF.remote.currentSessionId()'),session);
      assert(await page.evaluate(async id=>(await SF.api.sshListDir(id,'/lab')).some(f=>f.name==='sample.fsdb'),session));
      await start('sample.fsdb');
      await page.waitForFunction(()=>SF.traceNative.active()?.indexed,null,{timeout:12000});
      assert.equal(await ev('(async()=>{const t=SF.traceNative,r=t.active(),name=r.signals[0].name;return (await t.values([name],10n))[name]})()'),'1');
      await ev('SF.traceNative.close()');
      await check();
      console.log('PASS remote synthetic FSDB over SSH · split frame, 256 KiB in flight, cancellation, live SFTP and reopen');
    }
    await page.evaluate(id=>SF.api.sshDisconnect(id),session);
  }catch(e){
    console.log('Lab state',await ev('({connected:!!SF.remote.sessionInfo()?.connected,mode:SF.remote.currentMode(),modal:document.querySelector("dialog[open]")?.getAttribute("aria-label"),errors:SF.jobs.list(true).slice(-4).map(j=>[j.title,j.state,String(j.error||"").slice(0,150)])})'));
    throw e;
  }finally{
    server.stdin.end('stop\n');
    await finished;
  }
};
