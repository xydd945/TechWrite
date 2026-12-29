'use strict';
// Verify the real editor, dock and avatar. Only the remote directory listing
// is synthetic. This test never opens a real SSH session or changes a shell.
const assert=require('node:assert/strict');
module.exports=async({page,ev,shot,wait,native=false})=>{
  const packed=!!process.env.DW_OFFICE_PACK;
  page.setDefaultTimeout(10000);
  const ball=page.locator('#assistant-ball'),bar=page.locator('header.orb-bar');
  const panel=page.locator('.orb-dialog:visible');
  const box=async()=>({avatar:await ball.boundingBox(),dialog:await panel.boundingBox()});
  const drag=async(node,dx,dy)=>{
    const rect=await node.boundingBox();
    await page.mouse.move(rect.x+37,rect.y+16);await page.mouse.down();
    await page.mouse.move(rect.x+37+dx,rect.y+16+dy,{steps:11});await page.mouse.up();await wait(130);
  };
  const hit=()=>ball.evaluate(b=>{
    const r=b.getBoundingClientRect();
    for(let h=.2;h<.9;h+=.04)for(const f of [.5,.4,.6,.3,.7]){
      const x=r.left+r.width*f,y=r.top+r.height*h;
      if(b.contains(document.elementFromPoint(x,y)))return [x,y];
    }
  });
  const choice=id=>page.locator('.dw-menu[data-zone=assistant] [data-ctx-id="assistant.'+id+'"]').first();
  const menu=async()=>{
    await page.mouse.click(...await hit(),{button:'right'});
    await choice('switch').click();await wait(220);
  };
  const checks=[];
  const expect=(value,what)=>{if(!value)checks.push(what)};
  const near=(a,b)=>Math.abs(a-b)<2;
  try{
    await ev('SF.workspaceReady');
    if(packed)await ball.locator('iframe.ready').waitFor({timeout:21000});
    await ev('SF.agent.open()');await wait(310);
    await page.locator('#agent-input').fill('Atlas · keep this draft');
    const start=await box();
    await drag(bar,-154,-99);
    const after=await box();
    const delta=(key)=>[after[key].x-start[key].x,after[key].y-start[key].y];
    const avatar=delta('avatar'),dialog=delta('dialog');
    console.log('Header drag',JSON.stringify({avatar,dialog}));
    expect(near(avatar[0],dialog[0])&&near(avatar[1],dialog[1])&&dialog[0]<-100&&dialog[1]<-60,'bidirectional movement');
    await shot('interaction-pair');
    await ev('SF.orb.close();SF.agent.open()');await wait(310);
    const again=await box();
    for(const key of ['dialog','avatar'])for(const dir of ['x','y'])expect(near(after[key][dir],again[key][dir]),key+' geometry on reopen');
    assert.equal(await page.locator('#agent-input').inputValue(),'Atlas · keep this draft');
    await ev('SF.orb.close()');await wait(220);
    await menu();
    const models=page.locator('[data-ctx-id^="assistant.pack.pack:"]:visible');
    const list=await models.allTextContents();console.log('Quick choices',JSON.stringify(list));
    expect(list.length===(packed?5:0),'model count');
    await shot('interaction-choices');
    if(packed){
      assert.deepEqual(list.slice().sort(),['Chitose','Cleveland','Izumi','Shizuku','Tororo']);
      assert.equal((await choice('switch').locator('.mb-panel-count').innerText()).trim(),'5');
      await models.filter({hasText:'Cleveland'}).click();
      const isCurrent=name=>SF.avatarPack.lookUp(SF.avatarPack.saved().selected)?.name===name;
      await page.waitForFunction(isCurrent,'Cleveland',{timeout:26000});
      await ev('SF.orb.settings()');
      const appearance=page.locator('dialog[open] select[aria-label="外观"]');
      await appearance.waitFor();
      assert.equal(await appearance.locator('option[value^="pack:"]').count(),5);
      await appearance.selectOption({label:'预载 · Tororo'});
      await page.locator('dialog[open] .wb-accent').click();
      await page.waitForFunction(isCurrent,'Tororo',{timeout:26000});
      await appearance.waitFor({state:'hidden'});
      await ev('SF.agent.open()');await wait(280);
      assert.equal(await page.locator('#agent-input').inputValue(),'Atlas · keep this draft');
      await ev('SF.orb.close()');await wait(180);
      console.log('PASS direct menu and settings switch between Cubism 2 and 3 without losing draft');
    }else{
      await choice('packHelp').click();
      await page.getByText('把本机的 DigWriter-Avatars.dwpack',{exact:false}).waitFor();
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Escape');await page.keyboard.press('Escape');
    await ev('SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot()+"/Blocks.md")');
    await ev('SF.appActions.setView("wysiwyg")');
    const first=page.locator('#doc p').first();
    await first.waitFor();await wait(230);
    await first.evaluate(p=>{
      p.closest('#doc').focus();
      getSelection().collapse(p.firstChild,2);
    });
    await page.keyboard.press('Tab');await wait(50);
    const tab=await first.evaluate(p=>({focus:document.activeElement.id,html:p.innerHTML,text:p.textContent,
      md:SF.markdown.toMarkdown(document.getElementById('doc')).split('\n')[2]}));
    console.log('Rendered Tab',JSON.stringify(tab));
    assert.equal(tab.focus,'doc');
    assert.equal(tab.text,'准备    测试。');
    assert.equal(tab.md,tab.text);
    await page.keyboard.press('Control+z');await wait(110);
    assert.equal(await first.textContent(),'准备测试。','native undo must remove just the tab');
    await page.keyboard.press('Control+y');await wait(110);
    assert.equal(await first.textContent(),'准备    测试。');
    await first.evaluate(p=>{p.closest('#doc').focus();getSelection().collapse(p.firstChild,0)});
    await page.keyboard.press('Tab');await page.keyboard.insertText('起始');
    assert.equal(await first.textContent(),'    起始准备    测试。');
    await page.keyboard.press('Control+s');await wait(270);
    const persisted=await ev('SF.api.readDoc(SF.appActions.getWorkspaceRoot()+"/Blocks.md")');
    assert(persisted.includes('&#32;   起始准备    测试。'),JSON.stringify(persisted));
    assert(!persisted.includes('\u00a0'));
    await ev('SF.appActions.setView("source")');await wait(220);
    await ev('SF.appActions.setView("wysiwyg")');await wait(220);
    assert.equal(await first.textContent(),'    起始准备    测试。');
    assert.equal(await page.locator('#doc pre').count(),2,'a leading prose tab must not create an extra code block');
    await shot('interaction-tab');
    console.log('PASS four ASCII spaces, focus, undo, redo, save and leading prose indentation');
    await ev('SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot()+"/Prose.md")');
    await ev('SF.appActions.setView("wysiwyg")');await wait(240);
    const put=sel=>page.locator('#doc '+sel).first().evaluate(node=>{
      node.closest('#doc').focus();getSelection().collapse(node,0);
    });
    const where=()=>ev('(()=>{const n=getSelection().anchorNode;return n?.nodeType===3?n.parentElement.tagName:n?.tagName})()');
    await put('td');await page.keyboard.press('Tab');
    assert(await ev('document.querySelectorAll("#doc td")[1].contains(getSelection().anchorNode)'));
    await page.keyboard.press('Shift+Tab');
    assert(await ev('document.querySelector("#doc td").contains(getSelection().anchorNode)'));
    await put('li:nth-child(2)');await page.keyboard.press('Tab');
    assert.equal(await page.locator('#doc li li').count(),1,'list hierarchy is still editable');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.locator('#doc li li').count(),0);
    await put('pre code');await page.keyboard.press('Control+Enter');
    assert.equal(await where(),'P');
    await page.keyboard.press('Tab');await page.keyboard.press('Tab');await page.keyboard.insertText('缩进两级');
    const tail=await page.locator('#doc pre + p').first().textContent();
    assert.equal(tail,'        缩进两级');
    assert.equal(await ev('document.activeElement.id'),'doc');
    await page.keyboard.press('Control+s');await wait(300);
    const text=await ev('SF.api.readDoc(SF.appActions.getWorkspaceRoot()+"/Prose.md")');
    assert(text.includes('&#32;       缩进两级'),JSON.stringify(text));
    console.log('PASS table navigation, nested list and two consecutive Tabs in a fresh paragraph after code');

    await ev('SF.layoutStudio.apply("terminal")');await wait(300);
    const firstLayout=await ev('SF.dock.getLayoutSnapshot().groups.map(g=>g.panels)');
    await page.evaluate(()=>{
      const c={sessionId:'mock-ssh',connected:true,host:'atlas.invalid',label:'Atlas',
        user:'demo',port:22,fingerprint:'simulated',cwd:'/home/demo',home:'/home/demo'};
      window.testHost=c;window.layoutEvents=[];window.shellWrites=[];
      const info=SF.remote.sessionInfo;
      SF.remote.sessionInfo=id=>id===c.sessionId?c:info(id);
      SF.api.sshListDir=async(id,dir)=>[{name:dir.split('/').at(-1)+'.sv',isDir:false,size:120,mtime:1}];
      const invoke=SF.api.invoke;
      SF.api.invoke=async(cmd,args)=>{
        if(cmd==='ssh_workspace_query')return {isRepo:false};
        if(cmd.startsWith('ssh_')){shellWrites.push(cmd);throw Error('Unexpected remote command '+cmd)}
        return invoke(cmd,args);
      };
      document.addEventListener('sf:preset-changed',e=>layoutEvents.push([e.detail.from,e.detail.to]));
    });
    for(const dir of ['alpha','beta']){
      await ev('SF.remoteWorkspace.mount(testHost,"/home/demo/'+dir+'")');await wait(270);
      const status=await ev('({id:SF.layoutStudio.current(),tree:SF.dock.getLayoutSnapshot().groups.map(g=>g.panels),events:layoutEvents,root:SF.remoteWorkspace.primary().root})');
      console.log('Remote root',JSON.stringify(status));
      expect(status.id==='terminal'&&status.events.length===0&&JSON.stringify(firstLayout)===JSON.stringify(status.tree),'remote preset '+dir);
      assert(status.root.endsWith(dir));
    }
    await shot('interaction-terminal');
    assert.deepEqual(await ev('shellWrites'),[]);
    assert.deepEqual(checks,[]);
    console.log('PASS assistant pair, model menu, document Tab and terminal preset across remote mounts');
  }catch(error){await shot('interaction-error');throw error}
};
module.exports.prose='# Atlas\n\n- 一\n- 二\n\n| A | B |\n|---|---|\n| a | b |\n\n~~~sv\nwire clk;\n~~~';
