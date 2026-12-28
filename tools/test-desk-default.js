#!/usr/bin/env node
// Exercise a new profile separately from the saved six-group compatibility suite.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const boot=require('./lib-ui-boot');
(async()=>{
  for(const name of ['atlas_top.sv','atlas_csr.sv','capture_lane.sv']){
    const read=p=>fs.readFileSync(path.resolve(__dirname,'..',p,name),'utf8').replace(/\r/g,'');
    assert.equal(read('ui/assets/atlas'),read('docs/example/Atlas/rtl'));
  }
  const h=boot({dock:true,contentDesk:true}),win=h.window;
  try{
    assert(await h.waitFor(()=>win.SF?.dock?.isActive()&&win.SF?.tracks?.list()[0]?.rows.length===48,12000));
    const {dock,measures,scope,tracks,deskNav}=win.SF;
    assert(dock.contentMode());assert.equal(scope.info().origin,'desk-atlas');
    assert.equal(dock.getLayoutSnapshot().groups.length,2);
    assert(!dock.isPanelOpen('terminal'));
    assert.deepEqual(Array.from(measures.book().points.values(),p=>Number(p.t)),[120,220]);
    assert.equal(tracks.list()[0].rows[0].start,120);
    assert.equal(tracks.list()[0].rows[0].registers[0].name,'CAP_CTRL');
    const view=win.SF.hdl.waveView();
    await tracks.select(tracks.list()[0],1,'preview');
    assert.deepEqual(win.SF.hdl.waveView(),view);
    measures.remove('A');measures.place('A',132n);
    assert.equal(measures.book().points.size,2);
    assert.equal(measures.book().point('A').t,132n);
    deskNav.select('find');deskNav.select('files');
    const original=dock.captureWorkspaceLayout();
    dock.toggleDeskTool('lab-measure');
    dock.pinTool('lab-measure');
    dock.toggleDeskTool('lab-transactions');
    assert(dock.isPanelVisible('lab-transactions')&&dock.isPanelVisible('lab-measure'));
    dock.pinTool('lab-transactions');
    assert.equal(dock.getLayoutSnapshot().groups.length,3);
    assert(dock.useContentDesk());
    assert(!dock.contentMode());assert.equal(dock.getLayoutSnapshot().groups.length,6);
    assert(dock.restoreWorkspaceLayout(original));
    assert(dock.contentMode());assert.equal(dock.getLayoutSnapshot().groups.length,2);
    assert(!h.cmds.some(c=>['write_doc','hdl_run','write_text_file'].includes(c.cmd)));
    const menus=[...win.document.querySelectorAll('#menubar .mb-btn')];
    assert.deepEqual(menus.map(x=>x.textContent),['文件','编辑','视图','工程','运行','工具','窗口','帮助']);
    for(const i of [3,4,5,6]){
      menus[i].click();assert(win.SF.actionMenu.isOpen());win.SF.actionMenu.hide();
    }
    win.document.querySelector('#desk-mode').click();
    assert.match(win.document.querySelector('#desk-mode-list').textContent,/多面板工作台/);
    win.SF.actionMenu.hide();
    win.SF.deskPresets.save('复核',{layout:true,position:true,analysis:true});
    const snapshot=win.SF.deskPresets.list()[0];
    assert.equal(snapshot.analysis.points.length,2);
    assert.equal(snapshot.source.example,'Atlas');
    assert(!JSON.stringify(snapshot).includes('temp://'));
    assert(dock.saveLayoutAs('Atlas'));
    assert(dock.useContentDesk());
    assert.equal(dock.listCustoms().length,0);
    assert(dock.saveLayoutAs('Atlas'));
    assert(dock.useContentDesk());
    assert.equal(dock.listCustoms().length,1);
    assert(dock.applyPreset('debug'));
    assert(dock.contentSplit());assert(dock.undoLayout());
    assert(!dock.contentSplit());
    assert.deepEqual(h.errors,[]);
    console.log('PASS fresh workspace, Atlas, CSR, cursor replacement, shared dock, rollback and restore');
  }finally{win.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
