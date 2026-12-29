'use strict';
const assert=require('node:assert/strict');
module.exports=async function({page,ev,shot,wait,native=false}){
  page.setDefaultTimeout(6500);
  const ball=page.locator('#assistant-ball');
  const canvas=ball.locator('canvas.lumi-model');
  const menu=id=>page.locator('[data-zone=assistant] [data-ctx-id="assistant.'+id+'"]');
  const right=()=>ball.click({button:'right'});
  const hit=(x,y)=>page.evaluate(([x,y])=>!!document.elementFromPoint(x,y)?.closest('#assistant-ball'),[x,y]);
  const screen=()=>ball.screenshot({timeout:4000});
  try{
    await page.mouse.move(12,12);
    await ball.locator('iframe.ready').waitFor({timeout:15000});
    await right();await menu('switch').click();await menu('style.lumi').click();
    await canvas.waitFor();
    assert.equal(await canvas.getAttribute('data-renderer'),'webgl');
    const r=await ball.boundingBox();
    assert.equal(r.width,180);assert.equal(r.height,240);
    assert(!await hit(r.x+2,r.y+4)&&!await hit(r.x+8,r.y+166));
    assert(await hit(r.x+90,r.y+80)&&await hit(r.x+90,r.y+168));
    await shot('lumi-default');
    const start=await screen();await wait(450);
    assert(!start.equals(await screen()),'expected live motion');
    await right();await menu('actions').click();await shot('lumi-menu');
    await menu('lumi.tilt').click();await page.mouse.move(12,12);await wait(640);await shot('lumi-tilt');
    await right();await menu('motion').click();await page.mouse.move(12,12);await wait(500);
    const still=await screen();await wait(320);assert(still.equals(await screen()),'motion was not paused');
    await right();await menu('motion').click();
    await page.mouse.move(r.x+90,r.y+90);await page.mouse.down();
    await page.mouse.move(r.x-10,r.y+20,{steps:6});await page.mouse.up();await wait(330);
    assert(!await ev('SF.orb.visible()'));
    assert(Math.abs((await ball.boundingBox()).x-r.x+100)<3);
    await right();await menu('reset').click();await ball.click();await wait(350);
    await page.mouse.move(8,8);
    await page.locator('#agent-input').fill('Lumi · Atlas');
    await ev('SF.orb.state("stream")');await shot('lumi-conversation');
    await ev('SF.orb.state("idle");SF.orb.close()');
    await right();await menu('switch').click();await menu('style.core').click();
    assert.equal(await canvas.count(),0);
    await right();await menu('switch').click();await menu('style.lumi').click();
    await canvas.waitFor();
    await ev('SF.layoutStudio.apply("hdl");SF.agent.open()');
    assert.equal(await page.locator('#agent-input').inputValue(),'Lumi · Atlas');
    if(native){
      await ev('SF.orb.desktop()');await wait(350);
      assert(await ev('SF.screens.has("agent")'));
      await ev('SF.orb.desktop()');await wait(350);
      assert.equal(await page.locator('#agent-input').inputValue(),'Lumi · Atlas');
    }
    await ev('SF.orb.close()');
    await canvas.waitFor();assert.equal(await canvas.count(),1);
    await page.reload();await canvas.waitFor();
    assert.equal(await canvas.getAttribute('data-renderer'),'webgl');
    assert(!await ev('performance.getEntriesByType("resource").some(e=>e.name.includes("unpkg.com"))'));
    await ev('SF.layoutStudio.apply("content");SF.orb.settings()');
    const dlg=page.locator('dialog[open][aria-label="助手外观和快捷键"]');
    await dlg.locator('input[aria-label^="尺寸基准"]').fill('92');
    await dlg.locator('input[aria-label^="透明度"]').fill('100');
    await dlg.locator('[aria-label="动效强度"]').selectOption('0');
    await dlg.locator('.wb-accent').click();await page.mouse.move(10,12);await wait(520);
    const big=await ball.boundingBox();
    assert.equal(big.width,360);assert.equal(big.height,480);
    await shot('lumi-full');
    if(!native){
      await page.addInitScript(()=>{
        const get=HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext=function(kind,...args){
          if(this.classList.contains('lumi-model')&&kind.startsWith('webgl'))return null;
          return get.call(this,kind,...args);
        };
      });
      await page.reload();await canvas.waitFor();
      assert.equal(await canvas.getAttribute('data-renderer'),'static');
      assert(await hit(big.x+180,big.y+150));
      console.log('PASS static layer fallback without WebGL');
    }
    console.log('PASS Lumi WebGL, silhouette, animation, pause, drag, conversation, model switching, persistence'+(native?', WebView2 desktop return':''));
  }catch(e){await shot('lumi-error');throw e}
};
