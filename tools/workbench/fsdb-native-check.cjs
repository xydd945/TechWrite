// Exercise a desktop build with an intentionally delayed, synthetic process.
// No actual FSDB, network, licensed software or existing workspace is used.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
module.exports=async({page,ev,root,shot,wait} )=>{
  const profile=fs.realpathSync(process.env.DW_UI_TEST_PROFILE);
  assert.equal(path.dirname(profile).toLowerCase(),path.resolve('.tmp-workbench/profiles').toLowerCase());
  assert.equal(fs.readFileSync(path.join(profile,'.bench-owner'),'utf8'),'DigWriter WebView2 fixture v1 '+path.basename(profile));
  assert.equal(fs.realpathSync(root).toLowerCase(),path.join(profile,'Atlas').toLowerCase());
  assert.equal(path.normalize(await ev('SF.appActions.getWorkspaceRoot()')).replace(/^\\\\\?\\/,'').toLowerCase(),root.toLowerCase());
  const dir=path.join(profile,'qa-vcd'),file=path.join(root,'digwriter-fixture.fsdb'),program=path.join(dir,'fsdb2vcd.exe');
  fs.mkdirSync(dir);fs.writeFileSync(file,'DigWriter extraction test v1',{flag:'wx'});
  const cc=cp.spawnSync('rustc',['--edition=2021',path.join(__dirname,'fsdb-delayed-fixture.rs'),'-o',program],{
    windowsHide:true,cwd:dir,encoding:'utf8',timeout:45000
  });
  assert.equal(cc.status,0,cc.stderr);
  const temps=()=>{
    const result=[];
    function inspect(folder){
      for(const item of fs.readdirSync(folder,{withFileTypes:true})){
        if(!item.isDirectory()||item.isSymbolicLink())continue;
        if(/^fsdb-[0-9a-f]{32}$/.test(item.name))result.push(item.name);
        else inspect(path.join(folder,item.name));
      }
    }
    const local=path.join(profile,'USERPROFILE','AppData','Local');
    for(const item of fs.readdirSync(local,{withFileTypes:true})){
      if(!item.isDirectory()||item.isSymbolicLink()||!item.name.startsWith('com.digwriter.'))continue;
      const cache=path.join(local,item.name,'cache','DigWriterWaves');
      if(fs.existsSync(cache))inspect(cache);
    }
    return result;
  };
  const cleaned=async()=>{
    for(let i=0;i<80;i++){if(!temps().length)return;await wait(45)}
    assert.deepEqual(temps(),[]);
  };
  page.setDefaultTimeout(8000);
  await page.evaluate(async root=>{
    await SF.appActions.openDocByPath(root+'/atlas_top.sv');
    window.fsdbErrors=[];
    window.addEventListener('unhandledrejection',e=>fsdbErrors.push(String(e.reason)));
    window.lastFSDB=()=>SF.jobs.list(true).filter(j=>j.owner==='native.trace'&&j.title==='FSDB').sort((a,b)=>b.id-a.id)[0];
  },root.replace(/\\/g,'/'));
  const dialog=page.locator('dialog[open][aria-label^="读取 FSDB"]');
  const scope=dialog.locator('[aria-label^="信号或层级"]');
  async function submit(value){
    await page.evaluate(file=>SF.traceAdapter.convert(file),file);
    await dialog.locator('[aria-label="授权的 fsdb2vcd 程序"]').fill(program);
    await scope.fill(value);
    await dialog.locator('footer .wb-accent').click();
    await dialog.waitFor({state:'hidden',timeout:2000});
  }
  try{
    await submit('/slow');
    await page.waitForFunction(()=>lastFSDB()?.processed===4194304,null,{timeout:10000});
    assert.equal(temps().length,1);
    await page.locator('#btn-settings-gear:visible').click();
    await page.locator('#settings-editor:visible').waitFor();await page.keyboard.press('Escape');
    await shot('fsdb-cancellable');
    const stamp=Date.now();
    await page.locator('.job-float-stop[aria-label="取消 digwriter-fixture.fsdb"]:visible').click();
    await page.waitForFunction(()=>lastFSDB()?.state==='cancelled'&&!lastFSDB().stopping,null,{timeout:4500});
    await cleaned();assert.equal(await ev('!!SF.traceNative.active()'),false);
    console.log('PASS native process cancellation and converted directory cleanup in',Date.now()-stamp,'ms');
    await submit('/failed');
    await page.waitForFunction(()=>lastFSDB()?.state==='failed');
    await cleaned();await ev('lastFSDB().retry()');
    await dialog.waitFor();
    assert.equal(await scope.inputValue(),'/failed');
    await page.keyboard.press('Escape');
    await submit('/ok');
    await ev('document.getElementById("code-source").editor.goto(1,1)');
    await page.keyboard.insertText('// captured during extraction ');
    await page.waitForFunction(()=>SF.traceNative.active()?.indexed&&lastFSDB()?.state==='done',null,{timeout:12000});
    const state=await ev('({editor:SF.dock.isPanelVisible("editor"),focused:!!document.activeElement.closest("#code-source"),edited:SF.appActions.codeState().value.startsWith("// captured during extraction ")})');
    assert.deepEqual(state,{editor:true,focused:true,edited:true});
    await ev('SF.dock.revealPanel("hdl");SF.hdl.show("wave")');await wait(350);
    const value=await page.evaluate(async()=>{
      const t=SF.traceNative,r=t.active(),s=r.signals.find(s=>s.name.endsWith('data')).name;
      return (await t.values([s],10n))[s];
    });
    assert.equal(value,'00000101');
    await ev('SF.traceNative.close()');await cleaned();
    await submit('/immediate');
    await page.waitForFunction(()=>SF.traceNative.active()?.indexed&&lastFSDB()?.state==='done');
    assert(await ev('SF.dock.isPanelVisible("hdl")'));
    await ev('SF.traceNative.close()');await cleaned();
    assert.deepEqual(await ev('fsdbErrors'),[]);
    console.log('PASS native failure/retry, concurrent source editing, retained focus, exact sample and normal foreground opening');
  }catch(e){
    console.log('Last FSDB job',await ev('(()=>{const j=lastFSDB();return j&&[j.stage,j.state,j.processed,j.message,fsdbErrors]})()'));
    await shot('fsdb-native-failure');throw e;
  }
};
