'use strict';
const assert=require('node:assert/strict');
module.exports=async({page,shot,ev,wait,output='.tmp-workbench/results/dual-ui'})=>{
  page.setDefaultTimeout(18000);
  const ball=page.locator('#assistant-ball');
  try{
    await page.locator('#assistant-ball[data-style=live2d] iframe.ready').waitFor();
    const frame=await (await ball.locator('iframe.ready').elementHandle()).contentFrame();
    assert.equal(await ev('SF.avatarPack.lookUp(SF.avatarPack.saved().selected).name'),'Izumi');
    assert.equal(await ev('document.querySelectorAll(".dw-companion,canvas.lumi-model").length'),0);
    // Observe real parameters after the Cubism call, never replace rendering.
    await frame.evaluate(()=>{
      const proto=window.Live2DModelWebGL.prototype,orig=proto.setParamFloat;
      if(!orig)throw Error('No Cubism parameter instrumentation');
      window.tracked={};
      proto.setParamFloat=function(name,...args){
        const result=orig.call(this,name,...args);
        if(name==='PARAM_EYE_BALL_X'||name==='PARAM_EYE_BALL_Y')tracked[name.at(-1)]=this.getParamFloat(name);
        return result;
      };
    });
    const point=()=>ball.evaluate(b=>{
      const rect=b.getBoundingClientRect();
      for(let f=.2;f<.9;f+=.06)for(const fx of [.5,.4,.6,.3,.7]){
        const x=rect.x+rect.width*fx,y=rect.y+rect.height*f;
        if(b.contains(b.ownerDocument.elementFromPoint(x,y)))return [x,y];
      }
    });
    const hit=await point();assert(hit);
    const [width,height]=await ev('[innerWidth,innerHeight]');
    await page.mouse.move(...hit);await page.mouse.down();
    await page.mouse.move(width*.5,height*.45,{steps:10});await page.mouse.up();await wait(340);
    async function movement(x,y,key){
      await page.mouse.move(x,y,{steps:5});await wait(540);
      const res=await frame.evaluate(()=>({...window.tracked}));
      assert(!(await ball.evaluate((el,[x,y])=>el.contains(el.ownerDocument.elementFromPoint(x,y)),[x,y])),'point must be outside avatar');
      console.log(key,JSON.stringify(res));
      if(key)await ball.screenshot({path:output+'/gaze-'+key+'.png',scale:'css'});
      return res;
    }
    const a=await movement(90,135,'left'),b=await movement(width-80,height-90,'right');
    assert(a.X<-.3&&a.Y>.25&&b.X>.3&&b.Y<-.25,'eyes should follow both axes');
    const menu=id=>page.locator('.dw-menu [data-ctx-id="assistant.'+id+'"]:visible').first();
    const right=async()=>{await page.mouse.click(...await point(),{button:'right'});await menu('switch').waitFor()};
    await right();await menu('motion').click();await wait(260);
    const paused=await frame.evaluate(()=>({...tracked}));
    await page.mouse.move(130,170);await wait(220);
    assert.deepEqual(await frame.evaluate(()=>({...tracked})),paused);
    await right();await menu('motion').click();await wait(200);
    await right();await menu('switch').click();await menu('style.core').waitFor();
    assert.equal(await page.locator('[data-ctx-id^="assistant.style."]:visible').count(),2);
    assert.equal(await page.locator('[data-ctx-id="assistant.style.character"]').count(),0);
    await menu('style.core').click();
    await page.locator('#assistant-ball[data-style=core]').waitFor();
    assert.equal(await ball.locator('iframe').count(),0);
    await page.reload();await page.locator('#assistant-ball[data-style=core]').waitFor();await wait(900);
    assert.equal(await ball.getAttribute('data-style'),'core');
    console.log('PASS real Live2D eye parameters, pointer outside figure, motion pause, single built-in orb and preference restore');
  }catch(e){await shot('gaze-error');throw e}
};
