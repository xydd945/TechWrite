'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const JSZip=require('../../ui/vendor/drawio/js/jszip/jszip.min.js');
const root=process.env.DW_EXTERNAL_TEST_ROOT;
function folder(name){
  const source=path.resolve(root,name);
  assert.equal(fs.realpathSync(source).toLowerCase(),source.toLowerCase());
  return source;
}
// In-memory ZIP made only from the selected collection. No source assets
// or private storage contents are copied to the project or to the network.
async function fixture(){
  const zip=new JSZip();
  const input=folder('model/tororo');
  const model=JSON.parse(fs.readFileSync(path.join(input,'tororo.model.json'),'utf8').replace(/^\uFEFF/,''));
  const moc=fs.readFileSync(path.resolve(input,model.model));
  const png=fs.readFileSync(path.resolve(input,model.textures[0]));
  const common={model:'../shared/avatar.moc',textures:['../shared/A.PNG']};
  zip.file('Atlas/A/Neko.model.json',JSON.stringify({...common,physics:'missing.json',motions:{idle:[{file:'missing.mtn'}]}}));
  zip.file('Atlas/B/Broken.model3.json',JSON.stringify({Version:3,FileReferences:{Moc:'missing.moc3',Textures:['lost1.png','lost2.png']}}));
  zip.file('Atlas/C/BadTexture.model.json',JSON.stringify({...common,textures:['wrong.png']}));
  zip.file('Atlas/D/Legacy.model.json',JSON.stringify(common));
  zip.file('Atlas/C/wrong.png','broken');
  zip.file('Atlas/shared/avatar.moc',moc);zip.file('Atlas/shared/a.png',png);
  zip.file('Atlas/A/ignored.js','throw Error("must not execute")');
  zip.file('Atlas/Editor.settings.json',JSON.stringify({canvas_window:{width:400}}));
  return {name:'models.zip',mimeType:'application/zip',buffer:await zip.generateAsync({type:'nodebuffer'})};
}
module.exports=async({page,ev,wait,shot,native=false,port,output})=>{
  page.setDefaultTimeout(14000);
  const network=[],ball=page.locator('#assistant-ball'),settings=page.locator('.with-model[open]');
  const directory=settings.locator('input[webkitdirectory]'),zip=settings.locator('input[accept=".zip"]');
  const active=()=>ev('SF.assistantModel.list()');
  const scene=where=>where.locator('.av-local[data-phase="ready"] iframe.ready');
  const original=()=>ev('SF.avatarPack.saved().selected');
  const dialog=page.locator('.av-manager[open]');
  const waitReady=async where=>{
    await where.locator('.av-local:is([data-phase=ready],[data-phase=error])').waitFor();
    if(await where.locator('.av-local[data-phase=error]').count())throw Error(await where.locator('.av-local-alert').innerText());
    await scene(where).waitFor();
    assert.equal(await scene(where).count(),1);
    assert.equal(await scene(where).getAttribute('sandbox'),'allow-scripts');
    assert(await where.locator('.av-stage .dw-live-hit path').getAttribute('d'));
  };
  const menu=async action=>{
    const point=await ball.evaluate(b=>{
      const r=b.getBoundingClientRect();
      for(let i=2;i<9;i++)for(const dx of [.5,.4,.6]){
        const x=r.left+r.width*dx,y=r.top+r.height*i/10;
        if(b.contains(document.elementFromPoint(x,y)))return [x,y];
      }
    });
    assert(point);await page.mouse.click(...point,{button:'right'});
    await page.locator('[data-ctx-id="assistant.'+action+'"]:visible').first().click();
  };
  const close=async where=>{await page.keyboard.press('Escape');await where.waitFor({state:'hidden'});await wait(100)};
  const choose=async name=>{
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),settings.getByRole('button',{name:'选择目录'}).click()]);
    assert(picker.isMultiple());await picker.setFiles(folder(name),{timeout:45000});await waitReady(settings);
  };
  const signal=page.locator('.av-local-alert:visible');
  page.on('request',r=>{const u=new URL(r.url());if(/^https?:$/.test(u.protocol)&&!['localhost','tauri.localhost','ipc.localhost','asset.localhost'].includes(u.hostname))network.push(u.hostname)});
  try{
    await ball.locator('iframe.ready').waitFor();
    const old=await original();assert(old);
    const first=await active();assert.equal(first.items.length,0);
    await menu('live2d');await settings.waitFor();
    assert(await settings.locator('footer .wb-accent').isDisabled());
    assert(await settings.locator('.av-guide').evaluate(el=>el.open));await shot('external-guide');
    await choose('model/izumi');
    assert.match(await settings.locator('.av-local-meta').innerText(),/Cubism 2.*4 张贴图/);
    await shot('external-folder');
    if(!native){
      const screen=page.viewportSize();
      for(const [width,height] of [[940,600],[580,680]]){
        await page.setViewportSize({width,height});await wait(185);
        const fit=await settings.evaluate(d=>{
          const body=d.querySelector('.lab-body');
          return body.scrollWidth<=body.clientWidth+1&&d.getBoundingClientRect().bottom<=innerHeight;
        });
        assert(fit,'import view overflow at '+width);
        await settings.locator('.av-stage').scrollIntoViewIfNeeded();await shot('external-'+width);
      }
      await page.setViewportSize(screen);await wait(155);
    }
    const actions=settings.locator('[aria-label="试播模型动作"]');
    assert((await actions.locator('option').count())>1);
    await actions.selectOption({index:1});
    const motion=settings.locator('.av-local-head button');
    if(await motion.innerText()==='暂停预览')await motion.click();
    assert.equal(await motion.innerText(),'播放预览');await motion.click();
    assert.equal(await motion.innerText(),'暂停预览');
    assert.equal(await original(),old);assert.deepEqual(await active(),first);
    await close(settings);
    assert.deepEqual(await active(),first);assert.equal(await page.locator('.dw-live-frame').count(),1);
    console.log('PASS real C2 directory, actions, pause and cancel without persistence');
    await menu('live2d');
    const input=await fixture();
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),settings.getByRole('button',{name:'选择 ZIP'}).click()]);
    assert(!picker.isMultiple());await picker.setFiles(input);await waitReady(settings);
    const config=settings.locator('[aria-label="模型配置"]');
    assert.equal(await config.locator('option').count(),4);
    await settings.locator('.av-local-info summary').click();
    assert.match(await settings.locator('.av-local-info').innerText(),/missing\.mtn/);
    await shot('external-shared');
    await config.selectOption({index:1});
    await signal.filter({hasText:'lost2.png'}).waitFor();
    assert.match(await signal.innerText(),/missing\.moc3[\s\S]*lost1\.png/);
    assert(await settings.locator('footer .wb-accent').isDisabled());
    assert.equal(await settings.locator('iframe').count(),0);
    await shot('external-missing');
    await config.selectOption({index:2});
    await signal.filter({hasText:'wrong.png'}).waitFor();
    await config.selectOption({index:0});await config.selectOption({index:3});
    await waitReady(settings);assert.equal(await settings.locator('.av-local strong').innerText(),'Legacy');
    await settings.getByRole('button',{name:'仅导入'}).click();
    await settings.getByText('已保存到本地模型库',{exact:false}).waitFor();
    const one=await active();assert.equal(one.items.length,1);assert.equal(one.active,null);
    assert.equal(await original(),old);
    await close(settings);console.log('PASS ZIP selection, shared files, actionable missing names, corrupt texture, rapid selection and import only');
    await menu('live2d');await choose('live2d_3/model/Azue Lane(JP)/kelifulan_3');
    assert.match(await settings.locator('.av-local-meta').innerText(),/Cubism 3/);
    await shot('external-modern');
    await settings.locator('footer .wb-accent').click();await settings.waitFor({state:'hidden'});
    await ball.locator('iframe.ready').waitFor();
    const two=await active();assert.equal(two.items.length,2);assert.equal(two.active,two.items[1].id);
    assert.equal(await original(),undefined);
    assert(await ball.evaluate(b=>b.classList.contains('avatar-packed')));
    await page.reload();await ball.locator('iframe.ready').waitFor({timeout:21000});
    assert.equal((await active()).active,two.active);
    await menu('library');await waitReady(dialog);
    await dialog.locator('button.avatar-info').filter({hasText:'Legacy'}).click();await waitReady(dialog);
    assert.equal((await active()).active,two.active);
    await shot('external-library');
    await dialog.locator('.av-local .wb-accent').click();
    await page.keyboard.press('Escape');
    assert(await dialog.isVisible(),'must not dismiss manager during activation');
    await dialog.locator('.av-local .wb-accent').filter({hasText:'正在使用'}).waitFor();
    assert.equal((await active()).active,one.items[0].id,'must have been committed before restart');
    await close(dialog);
    await page.reload();await ball.locator('iframe.ready').waitFor();
    assert.equal((await active()).active,one.items[0].id);
    assert.equal(await page.locator('.dw-live-frame').count(),1);
    console.log('PASS C3 first frame, activation, offline restore, saved C2 preview and application');
    await menu('library');
    await dialog.getByText('批量导入…',{exact:true}).click();
    const batch=page.locator('dialog.av-batch[open]');
    await batch.locator('input[accept=".zip"]').setInputFiles(input);
    await batch.locator('.avatar-pick-row button').first().click();await waitReady(batch);
    assert.equal(await page.locator('.dw-live-frame').count(),2);
    await close(batch);await waitReady(dialog);await close(dialog);
    assert.deepEqual(await active(),{...two,active:one.items[0].id});
    assert.equal(await page.locator('.dw-live-frame').count(),1);
    if(native){
      await ev('SF.agent.open();SF.orb.desktop()');await wait(600);
      try{
        assert(await ev('SF.screens.has("agent")'));
        const target=await page.evaluate(()=>{
          const d=SF.surfaces.root('agent'),button=d.querySelector('button[aria-label="外观设置"]');
          const r=button.getBoundingClientRect();
          return {url:d.URL,x:r.x+r.width/2,y:r.y+r.height/2};
        });
        await require('./child-input.cjs')(port,target.url,async mouse=>{
          await mouse.click(target.x,target.y);
          await page.waitForFunction(()=>SF.surfaces.root('agent').querySelector('.av-local[data-phase=ready] iframe.ready'),null,{timeout:17000});
          assert(await ev('!!SF.surfaces.root("agent").querySelector(".av-local .dw-live-hit path")?.getAttribute("d")'));
          await mouse.shot(path.join(output,'external-detached.png'));
          await ev('SF.surfaces.root("agent").querySelector("dialog[open]").close()');
        });
      }finally{await ev('SF.orb.desktop()');await wait(350);await ev('SF.orb.close()')}
      await ball.locator('iframe.ready').waitFor();
      console.log('PASS preview in detached desktop assistant and reattachment');
    }else{
      const test=await page.evaluate(async id=>{
        const popup=window.open('about:blank','_blank','width=530,height=600');
        const view=SF.lab.modal('External preview test',{owner:popup.document});
        const live=SF.avatarPreview.create(view);
        view.body.append(live.root);view.show();
        try{
          await live.show({id});
          return !!live.root.querySelector('iframe.ready')&&!!live.root.querySelector('.dw-live-hit path')?.getAttribute('d');
        }finally{view.close();popup.close()}
      },one.items[0].id);
      assert(test,'preview failed outside the originating page');
      console.log('PASS isolated popup renderer');
    }
    assert.deepEqual(network,[]);console.log('PASS batch preview cleanup, no external HTTP requests',native?'WebView2':'Edge');
  }catch(e){
    console.log('Dialog',(await page.locator('dialog[open]').allInnerTexts()).join(' / ').slice(-570));
    await shot('external-error');throw e;
  }
};
