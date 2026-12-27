'use strict';
const assert=require('node:assert/strict'),boot=require('./lib-ui-boot');
(async()=>{
  const app=boot({dock:true}),w=app.window;
  try{
    await app.waitFor(()=>w.SF?.dock?.isActive(),8000);
    const sf=w.SF,d=w.document,$=s=>d.querySelector(s),$$=s=>[...d.querySelectorAll(s)];
    const m=sf.measures;
    sf.scope.open(sf.samples.atlas());m.show();await app.waitFor(()=>$('.probe-grid'),3000);
    [100,120,150].forEach(t=>m.create(t));
    m.move('B',200);
    m.clock('A','B',{signal:'atlas_top.gated_clk',edge:'rising',hz:1e8});
    m.clock('A','B',{signal:'atlas_top.adc_clk',edge:'falling',hz:1e8});
    await m.interval('A','B');m.spectrum('A','B');
    await app.waitFor(()=>$$('.probe-readout strong').map(n=>n.textContent).join(',')==='6,10,10,10',3000);
    const a=$('[data-lab="a"]'),b=$('[data-lab="b"]');
    const range=a.value+'-'+b.value;
    assert(a.readOnly&&b.readOnly);
    m.move('B',300);await m.ready();assert.equal(m.book().frequency().to,300n);
    assert.equal(range,a.value+'-'+b.value);
    const name='atlas_top.csr_wdata';
    sf.scope.source.selectSignal(name);
    $('[data-lab="values"]').value='7';$('[data-lab="edit"]').click();
    const read=t=>sf.traceData.integer(sf.scope.snapshot([name]).read(name,t));
    assert.equal(read(120),7n);
    assert.equal(read(220),3n);
    $('[data-lab="undo"]').click();assert.equal(read(120),5n);
    m.clearSelection();assert(!a.readOnly&&!b.readOnly);
    console.log('measured domains, protected editing and undo passed');
  }finally{w.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
