'use strict';
const assert=require('node:assert/strict');
// No model replacement. Count calls into the actual Cubism runtime and
// compare eye positions before/after switching the OS motion preference.
module.exports=async({page,ev,wait,shot})=>{
  page.setDefaultTimeout(16000);
  const ball=page.locator('#assistant-ball');
  const action=page.locator('[data-ctx-id="assistant.motion"]:visible').first();
  async function menu(){
    const at=await ball.evaluate(b=>{
      const r=b.getBoundingClientRect();
      for(let i=2;i<8;i++){
        const x=r.x+r.width/2,y=r.y+r.height*i/10;
        if(b.contains(b.ownerDocument.elementFromPoint(x,y)))return [x,y];
      }
    });
    assert(at);await page.mouse.click(...at,{button:'right'});await action.waitFor();
  }
  async function observe(){
    const el=ball.locator('iframe.ready');
    await el.waitFor();
    const frame=await (await el.elementHandle()).contentFrame();
    await frame.evaluate(()=>{
      const proto=Live2DModelWebGL.prototype,write=proto.setParamFloat;
      window.testGaze={count:0,x:0,y:0};
      proto.setParamFloat=function(name,...args){
        const result=write.call(this,name,...args);
        if(name==='PARAM_EYE_BALL_X'){testGaze.count++;testGaze.x=this.getParamFloat(name);}
        if(name==='PARAM_EYE_BALL_Y')testGaze.y=this.getParamFloat(name);
        return result;
      };
    });
    return async()=>frame.evaluate(()=>({...testGaze}));
  }
  try{
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>SF.lab.save('assistant.orb.v1',{...SF.lab.read('assistant.orb.v1',{}),opacity:25}));
    await page.reload();await page.waitForFunction(()=>window.SF?.dock?.isActive());
    let read=await observe();await wait(330);
    assert.equal(await ball.evaluate(b=>getComputedStyle(b).opacity),'1','legacy opacity must be ignored');
    const before=await read();
    await page.mouse.move(80,80);await wait(420);
    const stopped=await read();
    assert.equal(before.count,stopped.count,'system preference should be respected by default');
    await menu();console.log('System reduce, context action',await action.innerText());
    await shot('motion-reduced');
    await action.click();await wait(220);
    await page.mouse.move(38,56);await wait(470);
    const active=await read();
    console.log('After explicit resume',JSON.stringify({before,stopped,active}));
    assert(active.count>before.count&&active.x<-.3&&active.y>.1,'explicit resume failed under reduced motion');
    await page.reload();read=await observe();
    await page.mouse.move(30,70);await wait(470);
    assert((await read()).x<-.25,'manual choice did not survive restart');
    await menu();await action.click();await wait(320);
    const manual=await read();
    await page.emulateMedia({reducedMotion:'no-preference'});await wait(310);
    assert.equal((await read()).count,manual.count,'manual pause lost on system change');
    await menu();await action.click();await wait(320);
    assert((await read()).count>manual.count);
    await ev('SF.orb.settings()');
    assert.equal(await page.locator('[aria-label="透明度（%）"]:visible').count(),0);
    const mode=page.locator('[aria-label="精灵动效"]:visible');await mode.selectOption('system');
    await shot('motion-settings');
    await page.locator('dialog[open] footer .wb-accent').last().click();await wait(340);
    await page.emulateMedia({reducedMotion:'reduce'});await wait(260);
    const a=await read();await wait(300);assert.equal((await read()).count,a.count);
    await page.emulateMedia({reducedMotion:'no-preference'});await wait(500);
    assert((await read()).count>a.count,'system setting did not refresh in place');
    console.log('PASS system motion, per-app override, pause, restart, tracking and live system changes');
  }catch(e){await shot('motion-error');throw e}
};
