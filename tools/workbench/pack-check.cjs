'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
async function mock(page,file){
  const fd=fs.openSync(file,'r');
  function read(at,n){
    const bytes=Buffer.alloc(n);
    assert.equal(fs.readSync(fd,bytes,0,n,at),n);
    return bytes;
  }
  const head=read(0,16);
  assert.equal(head.toString('ascii',0,8),'DWAV0001');
  const index=read(head.readUInt32LE(8),head.readUInt32LE(12));
  await page.route('http://localhost/pack-data',route=>{
    const parts=JSON.parse(route.request().postData());
    return route.fulfill({body:parts.length?Buffer.concat(parts.map(([at,n])=>read(at,n))):index,contentType:'application/octet-stream'});
  });
  page.on('close',()=>fs.closeSync(fd));
}
async function exercise({page,ev,shot,wait,native=false}){
  const net=[],warn=[];
  page.setDefaultTimeout(16000);
  page.on('request',r=>{if(/^https?:\/\//.test(r.url())&&!['localhost','tauri.localhost','ipc.localhost','asset.localhost'].includes(new URL(r.url()).hostname))net.push(new URL(r.url()).hostname)});
  page.on('console',m=>{if(/avatar|cubism/i.test(m.text()))warn.push(m.text().slice(0,150))});
  const ball=page.locator('#assistant-ball'),gallery=page.locator('dialog.avatar-gallery[open]');
  const live=ball.locator('iframe.dw-live-frame.ready'),stage=gallery.locator('.av-stage iframe.ready');
  const search=gallery.getByLabel('搜索预载模型');
  const item=id=>page.locator('.dw-menu[data-zone=assistant] [data-ctx-id="assistant.'+id+'"]').first();
  const right=async()=>{
    const pt=await page.evaluate(()=>{
      const b=document.querySelector('#assistant-ball'),r=b.getBoundingClientRect();
      for(let dx=0;dx<r.width*.5;dx+=5)for(const sign of [1,-1])for(let h=.24;h<.8;h+=.06){
        const x=r.left+r.width/2+sign*dx,y=r.top+r.height*h;
        if(b.contains(document.elementFromPoint(x,y)))return [x,y];
      }
    });
    assert(pt,'Avatar hit area missing');await page.mouse.click(...pt,{button:'right'});await item('catalog').waitFor();
  };
  async function open(){
    await right();await item('catalog').click();
    await gallery.waitFor();await stage.waitFor();
  }
  async function select(q){
    await search.fill(q);
    await page.waitForFunction(q=>document.querySelector('.av-preview .av-name')?.textContent.toLowerCase().includes(q),q);
    await stage.waitFor();
  }
  try{
    const office=process.env.DW_OFFICE_PACK==='1',size=office?5:252;
    await page.locator(office?'#assistant-ball[data-style=lumi]':'#assistant-ball[data-style=character]').waitFor();
    const info=await ev('SF.avatarPack.catalog().then(p=>[p.rows.length,p.rows.filter(t=>t.version===3).length,p.rows.filter(t=>t.thumb!=null).length])');
    assert.deepEqual(info,[size,office?1:41,size]);
    await ev('SF.agent.open()');
    await page.locator('#agent-input').fill('Atlas · private draft');
    await ev('SF.orb.close()');
    await open();assert.equal(await gallery.locator('.av-card').count(),size);
    await page.waitForFunction(n=>Array.from(document.querySelectorAll('.av-card img')).filter(i=>i.naturalWidth>0).length>=n,Math.min(8,size));
    assert(await ev('document.querySelector(".av-stage iframe").contentDocument===null'));
    await shot('pack-library');
    if(!native){
      await page.setViewportSize({width:672,height:648});
      await wait(450);
      assert(await gallery.evaluate(d=>d.scrollWidth<=d.clientWidth+1&&d.clientHeight<=innerHeight));
      await shot('pack-narrow');
      await page.setViewportSize({width:1500,height:946});
    }
    await select('tororo');
    await gallery.getByLabel('收藏模型').click();
    await gallery.getByText('使用此模型',{exact:true}).click();
    await gallery.waitFor({state:'hidden'});await live.waitFor();
    await page.mouse.move(24,20);await wait(550);
    assert.equal(await ev('SF.avatarPack.lookUp(SF.avatarPack.saved().selected).folder'),'tororo');
    assert.equal(await ev('SF.orb.visible()'),false);
    assert.equal(await ev('document.querySelectorAll(".dw-live-frame").length'),1);
    assert.equal(await page.locator('#assistant-ball .dw-live-frame').getAttribute('sandbox'),'allow-scripts');
    const appFrame=await (await live.elementHandle()).contentFrame();
    assert(await appFrame.evaluate(()=>!window.__TAURI__&&!window.__TAURI_INTERNALS__&&self.origin==='null'));
    await shot('pack-applied');
    await right();await item('packActions').click();await item('gesture').click();
    await right();await item('motion').click();
    assert.equal(await ball.getAttribute('data-motion'),'0');
    await right();await item('motion').click();
    assert.equal(await ball.getAttribute('data-motion'),'1');
    await open();
    await gallery.getByText('收藏',{exact:true}).click();
    assert.equal(await gallery.locator('.av-card').count(),1);
    await gallery.getByText('全部',{exact:true}).click();
    await gallery.getByLabel('渲染版本').selectOption('3');await stage.waitFor();
    assert.equal(await gallery.locator('.av-card').count(),office?1:41);
    assert.equal(await ev('SF.avatarPack.lookUp(SF.avatarPack.saved().selected).folder'),'tororo');
    await select(office?'cleveland':'bismarck');
    await gallery.getByLabel('试播动作').selectOption({index:1});
    await wait(390);
    await shot('pack-cubism3');
    if(!office)await gallery.locator('[aria-label="模型配置"]').selectOption({index:1});
    await stage.waitFor();
    await gallery.getByText('使用此模型',{exact:true}).click();
    await gallery.waitFor({state:'hidden'});await live.waitFor();await wait(400);
    const id=await ev('SF.avatarPack.saved().selected');
    assert.equal(await ev('SF.avatarPack.lookUp(SF.avatarPack.saved().selected).version'),3);
    await ev('SF.layoutStudio.apply("hdl");SF.agent.open()');
    assert.equal(await page.locator('#agent-input').inputValue(),'Atlas · private draft');
    if(native){
      await ev('SF.orb.desktop()');await wait(380);
      assert(await ev('SF.screens.has("agent")'));
      await ev('SF.orb.desktop()');await wait(380);
      assert.equal(await page.locator('#agent-input').inputValue(),'Atlas · private draft');
      await live.waitFor();
    }
    await ev('SF.orb.close()');await wait(250);
    await page.reload();await live.waitFor();
    assert.equal(await ev('SF.avatarPack.saved().selected'),id);
    assert.equal(await ev('SF.avatarPack.saved().favorites.length'),1);
    assert.equal(await ev('SF.avatarPack.saved().recent.length'),2);
    await right();await item('switch').click();
    await item(office?'style.lumi':'style.character').click();
    await page.locator(office?'#assistant-ball[data-style=lumi]':'#assistant-ball[data-style=character]').waitFor();
    assert.equal(await page.locator('.dw-live-frame').count(),0);
    assert.deepEqual(net,[]);
    console.log('PASS '+size+' offline model entries, thumbnail lazy load, opaque renderer, favorites, C2/C3, preview, switching, restart, privacy and draft'+(native?', WebView2 detached dialogue':''));
  }catch(e){
    console.error(warn.slice(-5));
    await shot('pack-failure');throw e;
  }
}
module.exports={exercise,mock};
