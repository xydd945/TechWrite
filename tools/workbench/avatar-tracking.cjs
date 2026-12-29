'use strict';
const assert=require('node:assert/strict');
// Exercise the five shipped characters in an isolated profile. Read the real
// final Cubism parameters without replacing their animation or draw calls.
module.exports=async({page,wait,shot})=>{
  page.setDefaultTimeout(14000);
  await page.emulateMedia({reducedMotion:'reduce'});
  const ball=page.locator('#assistant-ball');
  const frameEl=ball.locator('iframe.ready');
  try{
    await frameEl.waitFor();
    // Windows may deliver a second hardware pointer stream to the WebView
    // while CDP drives it. Center the avatar with the existing position
    // preferences and isolate just these two test inputs in the QA page.
    await page.addInitScript(()=>{
      if(self!==top)return;
      const key='dw.lab.assistant.orb.v1';
      localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)||'{}'),
        x:.5,y:.5,positionLocked:true,snap:0}));
    });
    await page.reload();await frameEl.waitFor();
    const models=await page.evaluate(()=>SF.avatarPack.switchList().map(({id,name})=>({id,name})));
    assert.equal(models.length,5);
    const [w,h]=await page.evaluate(()=>[innerWidth,innerHeight]);
    const center=await ball.boundingBox();
    assert(Math.abs(center.x+center.width/2-w/2)<3&&Math.abs(center.y+center.height/2-h/2)<30,'assistant center');
    for(const model of models){
      await page.evaluate(()=>SF.orb.settings());
      await page.locator('[aria-label="外观"]:visible').selectOption(model.id);
      await page.locator('[aria-label="精灵动效"]:visible').selectOption('always');
      await page.locator('dialog[open] footer .wb-accent').last().click();
      await page.waitForFunction(id=>SF.avatarPack.saved().selected===id&&!document.querySelector('dialog[open]'),model.id);
      await frameEl.waitFor();
      const frame=await (await frameEl.elementHandle()).contentFrame();
      await frame.evaluate(()=>{
        window.testEyes={x:0,y:0,count:0};
        if(window.Live2DCubismCore){
          const proto=Live2DCubismCore.Model.prototype,update=proto.update;
          proto.update=function(...args){
            const p=this.parameters;
            testEyes.x=p.values[p.ids.indexOf('ParamEyeBallX')];
            testEyes.y=p.values[p.ids.indexOf('ParamEyeBallY')];
            testEyes.count++;
            return update.call(this,...args);
          };
        }else{
          const proto=Live2DModelWebGL.prototype,original=proto.setParamFloat;
          proto.setParamFloat=function(key,...args){
            const result=original.call(this,key,...args);
            if(key==='PARAM_EYE_BALL_X'){testEyes.x=this.getParamFloat(key);testEyes.count++}
            if(key==='PARAM_EYE_BALL_Y')testEyes.y=this.getParamFloat(key);
            return result;
          };
        }
      });
      const gaze=async(x,y)=>{
        await page.evaluate(([x,y])=>{
          const stop=e=>{if(e.isTrusted)e.stopImmediatePropagation();};
          const types=['pointermove','pointerleave','blur'];
          for(const type of types)window.addEventListener(type,stop,true);
          window.endGaze=()=>{for(const type of types)window.removeEventListener(type,stop,true);};
          document.dispatchEvent(new PointerEvent('pointermove',{clientX:x,clientY:y,bubbles:true,pointerType:'mouse'}));
        },[x,y]);
        try{await wait(570);return await frame.evaluate(()=>({...testEyes}));}
        finally{await page.evaluate(()=>window.endGaze())}
      };
      const upperLeft=await gaze(45,65),lowerRight=await gaze(w-40,h-52);
      console.log(model.name,JSON.stringify({upperLeft,lowerRight}));
      assert(upperLeft.count>0&&lowerRight.count>upperLeft.count,model.name+' frames');
      assert(upperLeft.x<-.2&&lowerRight.x>.2&&upperLeft.y>.1&&lowerRight.y<-.1,model.name+' tracking');
      assert.equal(await ball.evaluate(b=>getComputedStyle(b).opacity),'1');
    }
    console.log('PASS all five models, eye parameters and animation under OS reduced motion with explicit override');
  }catch(error){await shot('tracking-error');throw error;}
};
