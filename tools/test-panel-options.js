#!/usr/bin/env node
// Behavioural checks use the real menu and preference renderer in an isolated DOM.
'use strict';
const boot=require('./lib-ui-boot');
const assert=require('node:assert/strict');
async function main(){
  const app=boot({dock:true}),w=app.window,d=w.document,$=s=>d.querySelector(s);
  const key=(key,el=d)=>el.dispatchEvent(new w.KeyboardEvent('keydown',{bubbles:true,cancelable:true,key}));
  const change=(el,value)=>{el.value=value; el.dispatchEvent(new w.Event('change',{bubbles:true}));};
  const state=()=>JSON.parse(w.localStorage.getItem('sf-desk-panel-options-v1')||'{}');
  const host=id=>$('.dock-pane[data-panel-id="'+id+'"]');
  const field=id=>$('#panel-options [data-pin="'+id+'"]');
  try {
    assert.ok(await app.waitFor(()=>w.SF?.dock?.isActive() && host('files'),10000));
    const {panelOptions,actionMenu,dock}=w.SF;
    dock.openPanel('outline');
    const names=dock.abilityList();
    assert.equal(names.length,dock.panelList().length);
    assert(!names.some(p=>p.id==='agent'||p.id==='remote'||p.id==='outline'));
    assert.equal(panelOptions.open('files'),true);
    const choice=$('#po-panel');
    for(const {id} of names){
      change(choice,id);
      assert.equal(choice.value,id);
      assert.ok($('#panel-options .po-preview strong').textContent);
      for(const button of d.querySelectorAll('#panel-options [data-pin]'))
        assert.match(button.dataset.pin,/^[a-z0-9_.-]+$/i);
    }
    change(choice,'files');
    $('[data-density="compact"]').click();
    change($('#po-font'),'15');
    $('#panel-options [data-tone="rose"]').click();
    assert.equal(host('files').dataset.dwDensity,'compact');
    assert.equal(host('files').style.getPropertyValue('--panel-font-size'),'15px');
    assert.equal(host('outline'),null);
    assert.equal($('#outline-panel').closest('[data-panel-id]'),host('files'));
    assert.equal(host('files').dataset.dwTone,'rose');
    assert.equal(host('editor').dataset.dwTone,'theme');
    assert.equal(panelOptions.step('files'),-3);
    assert.deepEqual(state(),{});
    field('files.refresh').click();field('files.new-doc').click();
    field('files.new-doc').parentNode.querySelector('[data-move="-1"]').click();
    $('.po-save').click();
    assert.deepEqual(state(),{files:{font:15,tone:'rose',density:'compact',pins:['files.new-doc','files.refresh']}});
    const fresh=d.createElement('div');
    fresh.dataset.panelId='files';panelOptions.mount(fresh);
    assert.equal(fresh.dataset.dwTone,'rose');
    const normalized=w.SF.ctxmenu.apply([{title:'Files',items:[
      {id:'files.refresh',label:'Refresh',rank:2},
      {id:'files.new-doc',label:'New',disabled:true},
      {id:'files.delete',label:'Delete',danger:true}
    ]}],{zone:'panel:files'});
    panelOptions.prioritize('files',normalized);
    assert.equal(normalized.main[0].items[0].id,'files.refresh');
    assert.equal(normalized.more[0].items.length,2);
    panelOptions.open('files');
    $('.po-reset').click();$('.po-cancel').click();
    assert.equal(fresh.dataset.dwTone,'rose');
    assert.equal(host('files').dataset.dwTone,'rose');
    panelOptions.open('files');
    $('.po-reset').click();$('.po-save').click();
    assert.deepEqual(state(),{});
    assert.equal(host('files').style.getPropertyValue('--panel-scale'),'');
    const called=[];
    w.SF.ctx.open({zone:'test',groups:[{title:'Test',items:[
      {id:'ignore',label:'Disabled',disabled:true},
      {id:'driver',label:'Top',children:[{label:'Next',children:[{label:'Run',action:()=>called.push('leaf')}]}]}
    ]}]},4,5);
    key('ArrowDown');key('ArrowRight');key('ArrowRight');
    assert.equal(d.querySelectorAll('.dw-menu:not(.hidden)').length,3);
    key('Escape');
    assert.equal(d.querySelectorAll('.dw-menu:not(.hidden)').length,2);
    key('ArrowRight');key('Enter');
    assert.deepEqual(called,['leaf']);
    assert.equal(actionMenu.isOpen(),false);
    assert.equal($('.ctx-child'),null);
    console.log('PASS docked panel configurations, preview, save, cancel, reset, priority and nested keyboard menus');
  } finally {w.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
