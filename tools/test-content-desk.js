#!/usr/bin/env node
// Exercise the real document manager, Dockview and DWV3 reader in the UI
// harness. Only the native channel and the file bytes are fixtures.
'use strict';
const assert=require('node:assert/strict');
const boot=require('./lib-ui-boot');
function reply(q){
  const buf=Buffer.alloc(96);
  buf.write('DWV3');
  buf.writeUInt32LE(q.request,4);buf.writeUInt32LE(1,8);
  buf.writeBigUInt64LE(BigInt(q.from),16);buf.writeBigUInt64LE(BigInt(q.to),24);
  buf.writeUInt32LE(1,52);buf.writeUInt32LE(2,56);buf.writeBigUInt64LE(2n,64);
  buf.writeBigUInt64LE(160n,80);buf[89]=1;
  return Uint8Array.from(buf);
}
(async()=>{
  const host=boot({dock:true}),w=host.window;
  try{
    assert(await host.waitFor(()=>w.SF?.dock?.isActive()));
    const {dock,scope,measures,traceNative:trace,api}=w.SF;
    let count=0;const closed=[],invoke=api.invoke;
    w.__TAURI__.core.Channel=class {};
    api.invoke=async(cmd,args)=>{
      if(cmd==='trace_open'){
        count++;
        args.events.onmessage({kind:'catalog',name:args.path.split('/').at(-1),version:'v1',count:1,unit:'ns',seconds:1e-9});
        args.events.onmessage({kind:'index',progress:{stage:'complete',first:'0',last:'400',ticks:2,events:2}});
        return;
      }
      if(cmd==='trace_catalog')return [{id:0,name:'top.enable',bits:1,net:0}];
      if(cmd==='trace_query')return reply(args.query);
      if(cmd==='trace_close'){closed.push(args.session);return;}
      return invoke(cmd,args);
    };
    const old=dock.getLayoutSnapshot();
    assert(w.SF.layoutStudio.apply('content'));
    await host.sleep(80);
    assert.deepEqual(Array.from(dock.getLayoutSnapshot().panels),['files','editor']);
    const a=await trace.open('C:/fake/ws/first.vcd');
    const clock=measures.create(120n);scope.source.zoom(.5);
    const view=scope.source.checkpoint().record.view;
    const b=await trace.open('C:/fake/ws/second.fst');
    measures.create(250n);
    assert.equal(trace.recordings().length,1);
    const reference=trace.compare(a.id);
    const tiles=await reference.read([0],0,320,480);
    assert.equal(tiles.get(0).at.length,2);
    assert.equal(trace.active().id,b.id);
    assert.equal(measures.cursor(),250n);
    reference.book.place('B',240n);
    assert.equal(trace.activate(a.id),true);
    assert.equal(reference.valid(),false);
    await assert.rejects(reference.read([0],0,300,300),e=>e.name==='AbortError');
    assert.equal(measures.book().point(clock).t,120n);
    assert.equal(measures.book().point('B').t,240n);
    assert.deepEqual(scope.source.checkpoint().record.view,view);
    assert.equal((await trace.open('C:/fake/ws/second.fst')).id,b.id);
    assert.equal(measures.cursor(),250n);
    assert.equal(count,2);
    assert.equal(closed.length,0);
    dock.toggleDeskTool('lab-measure');
    dock.toggleDeskTool('lab-transactions');
    await host.sleep(80);
    const group=dock.getLayoutSnapshot().groups.find(g=>g.panels.includes('lab-measure'));
    assert(group.panels.includes('lab-transactions'));
    assert(dock.arrangeContent('right'));assert(dock.contentSplit());
    assert(dock.arrangeContent('center'));assert(!dock.contentSplit());
    const deskView=w.SF.hdl.waveView();
    assert(w.SF.layoutStudio.apply('hdl'));
    await host.sleep(250);
    assert.equal(trace.active().id,b.id);
    assert.equal((await trace.open('C:/fake/ws/second.fst')).id,b.id);
    w.SF.hdl.setWaveView(72,161);
    measures.place('B',271n);
    const shared=w.SF.hdl.waveView();
    assert(w.SF.layoutStudio.apply('content'));
    assert.deepEqual(w.SF.hdl.waveView(),shared);
    assert.notDeepEqual(shared,deskView);
    assert.equal(measures.book().point('B').t,271n);
    assert.equal(count,2);
    assert.equal(closed.length,0);
    await trace.close();
    assert.deepEqual(closed.sort(),[a.id,b.id].sort());
    assert.equal(trace.recordings().length,0);
    assert(w.SF.layoutStudio.reset());await host.sleep(90);
    assert.equal(dock.getLayoutSnapshot().groups.length,old.groups.length);
    assert.deepEqual(host.errors,[]);
    console.log('PASS content desk, two independent DWV3 sessions, measurements, view, close, split and rollback');
  }finally{w.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
