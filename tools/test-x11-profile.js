#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const boot = require('./lib-ui-boot');
(async () => {
  const app=boot({dock:true}),win=app.window;
  const get=id=>win.document.getElementById(id);
  const opt=name=>win.document.querySelector('[data-xoption="'+name+'"]');
  try {
    assert(await app.waitFor(()=>win.SF?.dock?.isActive() && app.cmds.some(c=>c.cmd==='xserver_set_backend')));
    assert(!app.cmds.some(c=>c.cmd==='xserver_start'));
    const api=win.SF.api,calls=[];
    const status={running:true,instance:111,display:':36',port:6036};
    api.xserverSetBackend=async(cmd,args,profile)=>{calls.push('set');status.profile=profile};
    api.xserverStatus=async()=>status;
    api.xserverStop=async()=>{calls.push('stop');return {running:false}};
    api.xserverStart=async()=>{calls.push('start');return {...status,instance:222}};
    api.xserverDiagnose=async()=>({checks:[{name:'XInput2',ok:true,detail:'2.4'}]});
    opt('offset').value='36';opt('mode').value='window';opt('graphics').value='software';
    opt('clipboard').value='off';opt('requireXi2').checked=true;
    opt('mode').dispatchEvent(new win.Event('change',{bubbles:true}));
    assert.equal(get('x11-resolution').hidden,false);
    get('x11-size').value='1600x900';
    get('xserver-save').click();
    assert(await app.waitFor(()=>calls.length===1));
    assert.deepEqual(calls,['set']);
    assert.equal(status.profile.width,1600);
    assert.equal(status.profile.offset,36);
    assert.equal(status.profile.clipboard,'off');
    assert.equal(status.profile.requireXi2,true);
    win.confirm=()=>false;
    get('xserver-save-restart').click();await app.sleep(60);
    assert.deepEqual(calls,['set']);
    win.confirm=()=>true;
    get('xserver-save-restart').click();
    assert(await app.waitFor(()=>calls.includes('start')));
    assert.deepEqual(calls,['set','set','stop','start']);
    get('x11-indicator').click();await app.sleep(60);
    assert.match(get('x11-service-info').textContent,/剪贴板隔离/);
    get('x11-settings').click();
    assert(get('x11-popover').hidden);
    assert.deepEqual(app.errors,[]);
    console.log('PASS X11 on-demand startup, optional profile, restart consent, settings shortcut');
  } finally {win.close();}
})().catch(err=>{console.error(err);process.exitCode=1});
