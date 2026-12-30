// Interaction contract in the real file panel. Only the Tauri boundary is mocked.
'use strict';
const assert=require('node:assert/strict');
module.exports=async function({page,ev,shot,wait}){
  page.setDefaultTimeout(5000);
  await ev(async()=>{
    const main={sessionId:'lab',host:'atlas.invalid',user:'qa',port:22,label:'Atlas SSH',connected:true,fingerprint:'mock',cwd:'/lab',home:'/lab'};
    const other={...main,sessionId:'other',label:'Other SSH',fingerprint:'different',host:'other.invalid'};
    window.labTest={main,other,ops:[],busy:false,storage:{
      '/lab/project':null,'/lab/project/rtl':null,'/lab/project/rtl/top.sv':21,'/lab/input':null,
      '/lab/input/out.sv':8,'/lab/main.sv':12,'/other/a':null
    }};
    const {ops,storage}=labTest;
    SF.remote.sessionInfo=id=>id==='lab'?main:id==='other'?other:undefined;
    SF.api.sshListDir=async(id,path)=>Object.entries(storage)
      .filter(([p])=>p.slice(0,p.lastIndexOf('/'))===path)
      .map(([p,size])=>({name:p.split('/').at(-1),size:size||0,isDir:size==null,mtime:1}));
    const invoke=SF.api.invoke;
    let dest='',length=0;
    SF.api.invoke=async(cmd,args,options)=>{
      if(cmd==='ssh_workspace_query')return {isRepo:false};
      if(cmd==='ssh_tree_upload_chunk'){
        if(!(args instanceof ArrayBuffer)||options.headers['x-dw-upload']!=='tx'||+options.headers['x-dw-offset']!==length)
          throw Error('Wrong chunk');
        ops.push([cmd,dest,length,args.byteLength]);length+=args.byteLength;return length;
      }
      if(!cmd.startsWith('ssh_tree_')&&cmd!=='ssh_workspace_edit')return invoke(cmd,args,options);
      ops.push([cmd,args.path||dest,args.dest||args.commit,args.sessionId]);
      const entries=Object.entries(storage).filter(([p])=>p===args.path||p.startsWith(args.path+'/'));
      switch(cmd){
        case 'ssh_tree_plan':return {dirs:entries.filter(([,s])=>s===null).length,files:entries.filter(([,s])=>s!==null).length,bytes:21,revision:'r1',links:0};
        case 'ssh_tree_copy':
          if(args.revision!=='r1'||args.dest in storage||args.targetRoot!=='/lab')throw Error('Wrong destination');
          for(const [p,v] of entries)storage[args.dest+p.slice(args.path.length)]=v;
          return;
        case 'ssh_tree_remove':
          if(args.revision!=='r1')throw Error('Wrong revision');
          for(const [p] of entries)delete storage[p];return;
        case 'ssh_workspace_edit':
          if(args.operation!=='mkdir'||args.path in storage)throw Error('Wrong action');
          storage[args.path]=null;return;
        case 'ssh_tree_upload_start':
          dest=args.path;length=0;if(dest in storage)throw Error('Collision');return 'tx';
        case 'ssh_tree_upload_finish':
          if(args.commit)storage[dest]=length;return length;
        default:throw Error(cmd);
      }
    };
    SF.appActions.remoteBusy=()=>labTest.busy;
    await SF.remoteWorkspace.mount(main,'/lab');
  });
  const row=path=>page.locator('#file-tree .tree-row[data-path="remote://'+path+'"]');
  const menu=id=>page.locator('.ctx-item[data-ctx-id="ssh-tree.'+id+'"]:visible').last();
  const modal=page.locator('dialog.lab-modal[open]').last();
  const format=()=>modal.locator('header strong').textContent();
  const confirm=async()=>{await modal.locator('footer .wb-accent').click();await wait(150)};
  const open=async p=>{await row(p).click({button:'right'});await wait(120)};
  const choose=async id=>{
    if(!await menu(id).isVisible()){
      const more=page.locator('.ctx-item[data-ctx-id="__more"]:visible').last();
      if(await more.isVisible())await more.hover();
    }
    await menu(id).click();await wait(100);
  };
  try{
    const src='lab/lab/project',dest='lab/lab/input';
    await open(src);await choose('copy-item');
    await open(dest);assert.equal(await menu('paste').isDisabled(),false);
    await shot('remote-tree-menu');
    await choose('paste');
    assert.equal(await format(),'粘贴到远端');
    assert.equal(await modal.locator('input').inputValue(),'project');
    await confirm();
    assert.equal(await ev("labTest.storage['/lab/input/project/rtl/top.sv']"),21);
    await open(dest+'/project');await choose('remove');
    assert.equal(await format(),'删除远端文件夹');
    assert.match(await modal.textContent(),/2 个目录，1 个文件/);
    assert.equal(await modal.evaluate(d=>d.ownerDocument.activeElement.textContent),'取消');
    await shot('remote-tree-confirm');
    await page.keyboard.press('Escape');await wait(150);
    assert.equal(await ev("labTest.ops.some(([c])=>c==='ssh_tree_remove')"),false);
    await open(dest+'/project');await choose('remove');
    await ev('labTest.busy=true');await modal.locator('footer .wb-accent').click();
    assert.match(await modal.locator('[role=alert]').textContent(),/关闭/);
    assert.equal(await ev("labTest.ops.some(([c])=>c==='ssh_tree_remove')"),false);
    await ev('labTest.busy=false');await confirm();
    assert.equal(await ev("'/lab/input/project' in labTest.storage"),false);
    // Keyboard commands apply to the tree's virtual cursor, not the active editor.
    await page.locator('#file-tree').focus();
    await page.keyboard.press('Home');
    assert.equal(await row(src).evaluate(r=>r.classList.contains('tree-cursor')),true);
    await page.keyboard.press('Control+c');await page.keyboard.press('Control+v');
    await modal.waitFor();assert.equal(await modal.locator('input').inputValue(),'project - 副本');
    await page.keyboard.press('Enter');await wait(140);
    assert.equal(await ev("labTest.storage['/lab/project - 副本/rtl/top.sv']"),21);
    await page.locator('#file-tree').focus();await page.keyboard.press('Home');
    await page.keyboard.press('Delete');await modal.waitFor();
    assert.equal(await format(),'删除远端文件夹');
    await page.keyboard.press('Escape');await wait(100);
    // A browser DataTransfer must route to this remote folder, not local import.
    const drop=async(name,size)=>row(dest).evaluate((target,{name,size})=>{
      const data=new DataTransfer();data.items.add(new File([new Uint8Array(size)],name));
      for(const type of ['dragenter','dragover'])target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:data}));
      const mark=target.classList.contains('rw-drop-target');
      const title=document.querySelector('.drop-overlay-title').textContent;
      target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));
      return {mark,title};
    },{name,size});
    assert.deepEqual(await drop('capture.bin',1048581),{mark:true,title:'松开以上传到远端'});
    await modal.waitFor();assert.equal(await format(),'上传到远端');
    await confirm();
    await page.waitForFunction(()=>labTest.storage['/lab/input/capture.bin']===1048581);
    assert.deepEqual(await ev("labTest.ops.filter(([cmd])=>cmd==='ssh_tree_upload_chunk').map(r=>r.slice(-2))"),
      [[0,524288],[524288,524288],[1048576,5]]);
    await drop('capture.bin',999);await wait(240);
    assert.equal(await ev("labTest.ops.filter(([cmd])=>cmd==='ssh_tree_upload_start').length"),1);
    await open(dest);
    const picker=page.waitForEvent('filechooser');
    await choose('upload-folder');
    const chooser=await picker;
    assert.equal(await chooser.element().evaluate(i=>i.webkitdirectory),true);
    const fs=require('node:fs'),path=require('node:path');
    const fixture=fs.mkdtempSync(path.resolve('.tmp-workbench/results/dual-ui/fixture-'));
    const folder=path.join(fixture,'sim'),rtl=path.join(folder,'rtl'),srcFile=path.join(rtl,'test.sv');
    fs.mkdirSync(rtl,{recursive:true});fs.writeFileSync(srcFile,'demo');
    try{
      await chooser.setFiles(folder);
      await modal.waitFor();assert.match(await modal.textContent(),/2 个目录/);
      await shot('remote-tree-upload');await confirm();
    }finally{
      fs.unlinkSync(srcFile);fs.rmdirSync(rtl);fs.rmdirSync(folder);fs.rmdirSync(fixture);
    }
    assert.equal(await ev("labTest.storage['/lab/input/sim/rtl/test.sv']"),4);
    await open(src);await choose('copy-item');
    await ev("SF.remoteWorkspace.mount(labTest.other,'/other',{add:true})");
    await open('other/other/a');
    if(!await menu('paste').isVisible())await page.locator('.ctx-item[data-ctx-id="__more"]:visible').last().hover();
    assert.equal(await menu('paste').isDisabled(),true);
    assert.match(await menu('paste').getAttribute('aria-description'),/原 SSH/);
    await page.keyboard.press('Escape');await page.keyboard.press('Escape');
    await drop('stale.sv',15);await modal.waitFor();
    await ev('labTest.main.connected=false');await modal.locator('footer .wb-accent').click();
    assert.match(await modal.locator('[role=alert]').textContent(),/断开/);
    await page.keyboard.press('Escape');
    assert.equal(await ev("'/lab/input/stale.sv' in labTest.storage"),false);
    assert.deepEqual(await ev("labTest.ops.filter(([c])=>c==='ssh_tree_remove').map(r=>r[1])"),['/lab/input/project']);
    console.log('PASS remote file tree · context menu, virtual cursor, recursive delete confirmation, binary drops, folders and session isolation');
  }catch(e){
    console.log(await ev('({ops:labTest.ops.slice(-6),focus:document.activeElement.id,modal:document.querySelector("dialog[open]")?.textContent,menu:Array.from(document.querySelectorAll(".ctx-item")).slice(-20).map(b=>b.dataset.ctxId)})'));
    await shot('remote-tree-error');throw e;
  }
};
