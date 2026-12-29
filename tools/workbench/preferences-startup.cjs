
'use strict';
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');

module.exports=async({page,wait,shot})=>{
  const id=randomUUID();
  const boot=()=>page.waitForFunction(()=>window.SF?.dock?.isActive()&&SF.layoutStudio?.current(),null,{timeout:16000});
  const seed=async (token,first)=>page.addInitScript(({token,first})=>{
    if(window!==window.top||location.hostname!=='localhost')return;
    if(first&&!sessionStorage.getItem('seeded')){
      localStorage.setItem('sf-desk-theme','paper');
      localStorage.setItem('sf-desk-view','source');
      localStorage.setItem('sf-desk-settings',JSON.stringify({'sf-desk-ui-font':18,'sf-desk-plugins':{keep:true}}));
      localStorage.setItem('dw.lab.assistant.orb.v1',JSON.stringify({hidden:true,diameter:88,style:'core',image:'fixture-image'}));
      localStorage.setItem('dw.lab.studio.presets.v1',JSON.stringify({default:'hdl',mine:[],fav:['wave']}));
      localStorage.setItem('dw.lab.code.keys',JSON.stringify({selectNextOccurrence:'Mod-1'}));
      localStorage.setItem('dw.lab.document.map.v1',JSON.stringify({map:false,ruler:false}));
      localStorage.setItem('dw.lab.code.snippets',JSON.stringify({verilog:{foo:'sample'}}));
      localStorage.setItem('dw.lab.wave.drafts.sample','unchanged');
      sessionStorage.setItem('seeded','1');
    }
    window.__DW_SETUP_PREFERENCES=token;
  },{token,first});
  try{
    await seed(id,true);await page.reload();await boot();await wait(380);
    const info=await page.evaluate(()=>({
      theme:document.documentElement.dataset.theme, layout:SF.layoutStudio.current(),
      view:SF.appActions.getView(),map:SF.mapRail.prefs.map,assistant:SF.orb.enabled(),
      settings:JSON.parse(localStorage.getItem('sf-desk-settings')),
      favorite:JSON.parse(localStorage.getItem('dw.lab.studio.presets.v1')).fav,
      image:JSON.parse(localStorage.getItem('dw.lab.assistant.orb.v1')).image,
      shortcuts:localStorage.getItem('dw.lab.code.keys'),snippet:JSON.parse(localStorage.getItem('dw.lab.code.snippets')).verilog.foo,
      draft:localStorage.getItem('dw.lab.wave.drafts.sample'),ack:window.__setupAck
    }));
    assert.equal(info.ack,id);
    assert.equal(info.theme,'workbench-dark');assert.equal(info.layout,'content');
    assert.equal(info.view,'wysiwyg');assert(info.map&&info.assistant);
    assert.equal(info.settings['sf-desk-ui-font'],13);assert.equal(info.settings['sf-desk-plugins'].keep,true);
    assert.deepEqual(info.favorite,['wave']);assert.equal(info.image,'fixture-image');
    assert.equal(info.shortcuts,null);assert.equal(info.snippet,'sample');assert.equal(info.draft,'unchanged');
    await shot('preferences-applied');
    await page.evaluate(()=>localStorage.setItem('sf-desk-view','source'));
    await page.reload();await boot();
    assert.equal(await page.evaluate(()=>SF.appActions.getView()),'source','old request must not clear new settings twice');
    console.log('PASS app startup preferences, retained custom data, separate profile, ack and reload');
  }catch(e){await shot('preferences-error');throw e;}
};
