'use strict';
// Exercise the real, pinned widget with an instrumented WebGL context.
// Instead of a character asset, draw a rectangle after the widget clears
// its canvas. Stop before feeding any synthetic data to the Cubism parser.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const JSZip=require('../../ui/vendor/drawio/js/jszip/jszip.min.js');
module.exports=async function({page,ev,shot,wait,native=false}){
  page.setDefaultTimeout(5500);
  const sources=new Map();
  for(const name of ['L2Dwidget.min.js','L2Dwidget.0.min.js']){
    const url='https://unpkg.com/live2d-widget@3.1.4/lib/'+name;
    const file='.tmp-build/inspect-'+name+'.txt';
    const data=fs.existsSync(file)?fs.readFileSync(file):Buffer.from(await (await fetch(url,{signal:AbortSignal.timeout(15000)})).arrayBuffer());
    sources.set(url,data);
  }
  const req=[],log=[];
  let bad=true;
  page.on('console',m=>{if(m.text().includes('fixture:')||m.type()==='error'||m.text().includes('WebGL'))log.push(m.text().slice(0,130))});
  await page.route('https://unpkg.com/**',route=>{
    const url=route.request().url();
    req.push(url);
    assert(sources.has(url));
    if(native&&!bad)return route.continue();
    return route.fulfill({status:200,contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:bad?'wrong':sources.get(url)});
  });
  await page.addInitScript(()=>{
    if(top===window)return;
    const post=XMLHttpRequest.prototype.send;
    let seen=0;
    XMLHttpRequest.prototype.send=function(...a){
      if(++seen===2){
        window.testModelRequest=true;
        console.log('fixture: model requested');
        return;
      }
      return post.apply(this,a);
    };
    for(const name of ['WebGLRenderingContext','WebGL2RenderingContext']){
      if(!window[name])continue;
      const p=window[name].prototype,clear=p.clear;
      p.clear=function(bits){
        clear.call(this,bits);
        if(!window.testModelRequest||this.canvas.id!=='live2dcanvas')return;
        this.enable(this.SCISSOR_TEST);
        this.scissor(60,100,120,400);
        this.clearColor(.4,.9,.75,1);
        clear.call(this,this.COLOR_BUFFER_BIT);
        this.clearColor(0,0,0,0);
        this.disable(this.SCISSOR_TEST);
      };
    }
  });
  async function pack(path='芯片.moc'){
    const zip=new JSZip();
    zip.file('Avatar/test.model.json',JSON.stringify({model:path,textures:['image.png'],motions:{idle:[{file:'idle.mtn',sound:'remote.mp3'}]}}));
    zip.file('Avatar/芯片.moc','moc-fixture');
    zip.file('Avatar/idle.mtn','test');
    zip.file('Avatar/image.png',fs.readFileSync('src-tauri/icons/icon.png'));
    zip.file('Avatar/untrusted.js','throw Error("unexpected JS from archive")');
    return {name:'local.zip',mimeType:'application/zip',buffer:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})};
  }
  const ball=page.locator('#assistant-ball'),dlg=page.locator('dialog[open].with-model');
  const choose=async()=>{
    await ev('SF.orb.settings()');
    await dlg.locator('[aria-label="外观"]').selectOption('live2d');
  };
  const up=dlg.locator('[aria-label="模型 ZIP"]'),save=dlg.locator('footer .wb-accent'),error=dlg.locator('.av-local-alert');
  try{
    await ball.click({button:'right'});
    await page.getByText('导入 Live2D 模型…',{exact:true}).first().click();
    await dlg.waitFor();
    assert.equal(await dlg.getAttribute('aria-label'),'导入 Live2D 模型');
    await shot('studio-live-import');
    await up.setInputFiles(await pack('https://invalid.example/test.moc'));
    await error.waitFor({state:'visible'});
    assert(await save.isDisabled());assert.match(await error.innerText(),/相对路径/);assert.equal(req.length,0);
    await up.setInputFiles(await pack());
    const download=dlg.getByRole('button',{name:'下载兼容组件并预览'});
    await download.waitFor();assert.equal(req.length,0,'preview went online before consent');
    await download.click();
    await error.filter({hasText:'校验失败'}).waitFor();
    assert.equal(await ball.getAttribute('data-style'),'core');
    assert.equal(await ev('SF.assistantModel.readBundle()'),undefined);
    bad=false;await download.click();await dlg.locator('.av-stage iframe.ready').waitFor();await save.click();
    await page.waitForFunction(()=>document.querySelector('#assistant-ball[data-style=live2d]')||document.querySelector('dialog[open] [role=alert]:not([hidden])'),null,{timeout:18500});
    if(await error.isVisible())throw Error(await error.innerText());
    const frame=await (await ball.locator('iframe').elementHandle()).contentFrame();
    assert(frame);
    const cfg=await frame.evaluate(()=>({webgl:!!document.querySelector('#live2dcanvas'),host:!!window.__TAURI__,model:!!window.testModelRequest,origin:self.origin}));
    assert.deepEqual(cfg,{webgl:true,host:false,model:true,origin:'null'});
    assert(await frame.evaluate(async()=>{
      const img=new Image();img.crossOrigin='Anonymous';img.src='image.png';
      await img.decode();return img.width>0&&img.height>0;
    }),'model texture did not decode from its local URL');
    assert.equal(await ev('SF.assistantModel.readBundle().then(b=>b.model.assets.size)'),3);
    const box=await ball.boundingBox();
    assert.equal(box.width,120);assert.equal(box.height,300);
    assert(!await ev('testHit() ;function testHit(){const b=document.querySelector("#assistant-ball"),r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+2,r.y+3))}'));
    assert(!await ev('document.querySelector(".dw-live-frame").contentDocument'));
    await page.mouse.move(55,50);await wait(350);
    const solid=async()=>{
      assert.equal(await ball.evaluate(b=>getComputedStyle(b).opacity),'1');
      assert(await frame.evaluate(()=>['live2d-widget','live2dcanvas'].every(id=>getComputedStyle(document.getElementById(id)).opacity==='1')));
    };
    await solid();
    await shot('studio-live-mask');
    await page.mouse.move(box.x+60,box.y+150);await wait(350);
    await solid();
    await page.mouse.down();await page.mouse.move(box.x-100,box.y+100,{steps:5});await page.mouse.up();await wait(300);
    assert(!await ev('SF.orb.visible()'));
    assert((await ball.boundingBox()).x<box.x-120);
    await ball.click();await wait(350);assert(await ev('SF.orb.visible()'));
    await ev('SF.orb.close()');
    const before=req.length;
    const menuAction=id=>page.locator('.dw-menu[data-zone="assistant"] [data-ctx-id="assistant.'+id+'"]');
    const menu=async()=>{
      await ball.click({button:'right'});
      await menuAction('switch').waitFor();
    };
    const first=await ev('SF.assistantModel.list().then(c=>c.active)');
    await menu();await menuAction('live2d').click();
    await up.setInputFiles(await pack());await save.click();
    await dlg.waitFor({state:'hidden'});
    const catalog=await ev('SF.assistantModel.list()');
    assert.deepEqual(catalog.items.map(x=>x.name),['test','test (2)']);
    assert.notEqual(catalog.active,first);
    await menu();await menuAction('switch').click();
    await shot('studio-avatar-menu');
    assert.equal(await menuAction('model.'+catalog.active).getAttribute('aria-checked'),'true');
    await menuAction('model.'+first).click();
    await page.locator('#assistant-ball[aria-busy=true]').waitFor({state:'detached'});
    assert.equal(await ev('SF.assistantModel.list().then(c=>c.active)'),first);
    assert.equal(await page.locator('.dw-live-frame').count(),1);
    await menu();await menuAction('library').click();
    const manager=page.locator('dialog[aria-label="精灵模型库"]');
    await manager.locator('.avatar-entry.active [aria-label="重命名"]').click();
    const name=page.locator('dialog[aria-label="重命名模型"] input');
    await name.fill('Atlas');
    await page.locator('dialog[aria-label="重命名模型"] .wb-accent').click();
    await manager.locator('.avatar-entry.active').filter({hasText:'Atlas'}).waitFor();
    await shot('studio-avatar-library');
    const find=manager.locator('[aria-label="查找模型"]');
    await find.fill('(2)');assert.equal(await manager.locator('.avatar-entry').count(),1);
    page.once('dialog',d=>d.accept());
    await manager.locator('[aria-label="移除"]').click();
    await manager.locator('.avatar-entry').waitFor({state:'hidden'});
    await page.keyboard.press('Escape');
    await menu();await menuAction('motion').click();
    assert.equal(await ball.getAttribute('data-motion'),'0');
    await menu();await menuAction('motion').click();
    assert.equal(await ball.getAttribute('data-motion'),'1');

    await menu();await menuAction('switch').click();await shot('studio-avatar-switch');
    await menuAction('style.core').click();
    assert.equal(await ball.getAttribute('data-style'),'core');
    await menu();await menuAction('switch').click();await menuAction('model.'+first).click();
    await page.locator('#assistant-ball[data-style=live2d]').waitFor();
    await page.reload();
    await page.locator('#assistant-ball[data-style=live2d]').waitFor({timeout:17000});
    assert.equal(req.length,before);
    const restored=await ev('SF.assistantModel.list()');
    assert.equal(restored.active,first);
    assert.deepEqual(restored.items.map(x=>x.name),['Atlas']);
    console.log('PASS avatar menu, multi-model switching, duplicate names, rename, removal, offline restore');
    await ev('SF.orb.toggleVisible()');
    assert.equal(await page.locator('.dw-live-frame').count(),0);
    await ev('SF.orb.toggleVisible()');
    await page.locator('#assistant-ball[data-style=live2d]').waitFor({timeout:17000});
    assert.equal(req.length,before);
    if(native){
      await ev('SF.agent.open()');
      await page.locator('#agent-input').fill('Local Live2D test');
      await ev('SF.orb.desktop()');await wait(350);
      assert(await ev('SF.screens.has("agent")'));
      await ev('SF.orb.desktop()');await wait(350);
      assert.equal(await page.locator('#agent-input').inputValue(),'Local Live2D test');
      await ev('SF.orb.close()');
      await page.locator('#assistant-ball[data-style=live2d]').waitFor({timeout:17000});
      assert.equal(req.length,before);
      console.log('PASS WebView2 desktop round trip and draft');
    }
    await ev('SF.assistantModel.readBundle().then(({model,code})=>{window.legacyAvatar={model,code}})');
    await choose();
    await up.setInputFiles(await pack('../bad.moc'));
    await error.waitFor({state:'visible'});
    assert(await save.isDisabled());assert.match(await error.innerText(),/上级目录/);
    assert.equal(await ball.getAttribute('data-style'),'live2d');
    page.once('dialog',d=>d.accept());
    await dlg.getByText('清除本地模型和运行库',{exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#assistant-ball:is([data-style=lumi],[data-style=core])'));
    assert.equal(await ev('SF.assistantModel.readBundle()'),undefined);
    assert.equal(await page.locator('.dw-live-frame').count(),0);
    await page.keyboard.press('Escape');
    await menu();await menuAction('lock').click();
    const rect=await ball.boundingBox();
    await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
    await page.mouse.down();await page.mouse.move(rect.x-46,rect.y-47,{steps:4});await page.mouse.up();
    await wait(250);
    assert.equal((await ball.boundingBox()).x,rect.x);
    if(await ev('SF.orb.visible()'))await ev('SF.orb.close()');
    await menu();assert(await menuAction('reset').isDisabled());await menuAction('lock').click();
    await menu();await menuAction('reset').click();
    assert((await ball.boundingBox()).x>rect.x);
    // Repopulate only the legacy single-model slot inside our isolated test
    // profile. The following boot must upgrade it exactly once, offline.
    await page.evaluate(async()=>{
      const db=await new Promise((resolve,reject)=>{
        const rq=indexedDB.open('digwriter-assistant-avatar',1);
        rq.onsuccess=()=>resolve(rq.result);rq.onerror=()=>reject(rq.error);
      });
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('avatar','readwrite'),box=tx.objectStore('avatar');
        box.clear();box.put(window.legacyAvatar,'current');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
      });
      db.close();
      SF.lab.save('assistant.orb.v1',{...SF.lab.read('assistant.orb.v1'),style:'live2d'});
    });
    for(let i=0;i<2;i++){
      await page.reload();
      await page.locator('#assistant-ball[data-style=live2d]').waitFor({timeout:17000});
      const migrated=await ev('SF.assistantModel.list()');
      assert.deepEqual(migrated.items.map(row=>row.file),['test.model.json']);
      assert.equal(migrated.active,migrated.items[0].id);
      assert.equal(req.length,before);
    }
    await menu();await menuAction('library').click();
    page.once('dialog',d=>d.accept());
    await manager.locator('[aria-label="移除"]').click();
    await page.locator('#assistant-ball:is([data-style=lumi],[data-style=core])').waitFor();
    assert.equal(await ev('SF.assistantModel.readBundle()'),undefined);
    console.log('PASS position lock, legacy migration, active removal and fallback');
    console.log('PASS pinned widget initialization, archive validation, opaque rendering, pointer masks, drag, chat and offline restart. Model decoding substituted with a WebGL fixture.');
  }catch(e){
    await shot('studio-live-error');
    console.log(log.slice(-13),req.length);
    throw e;
  }
};
