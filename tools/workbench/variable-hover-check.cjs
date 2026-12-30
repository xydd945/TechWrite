'use strict';
const assert=require('node:assert/strict');
const files={
  'Timing.sv':['module capture (','  input logic clk,','  input logic [15:0] adc_data,','  output logic [15:0] sample',');',
    '  // Channel enabled by firmware','  logic enable;','  always_ff @(posedge clk) begin','    if (enable) sample <= adc_data;','  end','endmodule'].join('\n'),
  'scale.py':'gain = 12\ndef scale(gain: int):\n    return gain * 2\n\ndef offset():\n    return gain + 1\n# gain = 99\nlabel = "gain"',
  'gain.cpp':'// Initial gain <em>hardware</em>\nint gain = 3;\nint level() {\n  int gain = 5;\n  return gain;\n}\nint read_gain() {\n  return gain;\n}',
  'flow.mk':'RTL := src/rtl\nsim:\n\tiverilog $(RTL)/top.sv',
  'clock.xdc':'set period 10\ncreate_clock -period $period [get_ports clk]',
  'System.ts':'const limit: number = 9;\nfunction sample(rate: number) {\n  return rate + limit;\n}',
  'Stress.cpp':'int input = 9;\nint output = input;\n'
};
module.exports=async({page,ev,wait,shot})=>{
  page.setDefaultTimeout(4500);
  page.on('console',msg=>{if(/Variable hover|Document map/.test(msg.text()))console.log(msg.text())});
  const open=async name=>{
    await page.evaluate(name=>SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/'+name),name);
    await page.waitForFunction(name=>{
      const active=SF.documentIndex.active();
      return active?.ctx?.path?.endsWith(name)&&active?.index?.done&&active.index.variables;
    },name,{timeout:12000});
    await wait(180);
  };
  const coords=(row,word)=>page.evaluate(({row,word})=>{
    const ed=document.getElementById('code-source').editor;
    const line=ed.textDocument.line(row+1),start=line.text.lastIndexOf(word);
    if(start<0)throw Error('Missing '+word+' on '+row);
    const at=line.from+start;
    const r=ed.coordsAtPos(at+1);
    return {x:r.left+1,y:(r.top+r.bottom)/2,at};
  },{row,word});
  const card=page.locator('#hover-card[data-owner=variable].is-open'),meta=card.locator('#hover-card-meta');
  async function hover(row,name,decl){
    const {x,y}=await coords(row,name);
    await page.mouse.move(x,y);
    await card.waitFor();
    await page.waitForFunction(({name,decl})=>{
      const get=id=>document.getElementById('hover-card-'+id).textContent;
      return get('title')===name&&get('meta').includes('· '+(decl+1)+' 行');
    },{name,decl},{timeout:3200});
    assert.equal(await card.locator('.vi-code mark').textContent(),name);
    assert.equal(await card.evaluate(c=>{
      const r=c.getBoundingClientRect();
      return c.matches(':popover-open')&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.left>=0&&r.top>=0;
    }),true);
  }
  async function close(){await page.keyboard.press('Escape');await wait(145);assert.equal(await card.count(),0)}
  try{
    await open('Timing.sv');
    const position=()=>ev('document.getElementById("code-source").selectionStart');
    const pos=await position();
    await hover(8,'adc_data',2);
    assert.equal(await card.locator('#hover-card-kind').textContent(),'输入端口');
    assert.match(await meta.textContent(),/16 bit/);assert.equal(await position(),pos);
    await shot('hover-signal');
    await card.locator('#hover-card-pin').click();
    await page.mouse.move(23,204);await wait(385);
    assert(await ev("SF.info.pinned()"));
    await card.locator('[data-action=variable-go]').click();
    await wait(200);assert.equal(await position(),(await coords(2,'adc_data')).at);
    await hover(8,'enable',6);assert.match(await card.textContent(),/Channel enabled by firmware/);
    await close();
    const port=await coords(8,'adc_data');
    await page.keyboard.down('Control');
    try{
      await page.mouse.move(port.x,port.y,{steps:6});
      await page.locator('#hover-card.is-open[data-owner=hdl]').waitFor();
      assert.equal(await page.locator('#hover-card-title').textContent(),'adc_data');
    }finally{await page.keyboard.up('Control')}
    await wait(170);
    await open('scale.py');
    await hover(2,'gain',1);await hover(5,'gain',0);
    await close();
    for(const row of [6,7]){
      const {x,y}=await coords(row,'gain');await page.mouse.move(x,y);await wait(280);assert.equal(await card.count(),0);
    }
    await open('gain.cpp');await hover(4,'gain',3);await hover(7,'gain',1);
    assert.equal(await card.locator('em').count(),0);await shot('hover-cpp');
    await close();
    await open('flow.mk');await hover(2,'RTL',0);await close();
    await open('clock.xdc');await hover(1,'period',0);await close();
    await open('System.ts');await hover(2,'rate',1);await close();
    await page.evaluate(()=>{
      const el=document.getElementById('code-source');
      el.editor.goto(3,19);
    });
    await page.keyboard.press('Alt+i');await card.waitFor();assert.equal(await card.locator('#hover-card-title').textContent(),'limit');
    await close();assert.equal(await ev('!!document.activeElement.closest(".cm-content")'),true);
    await hover(2,'limit',0);
    await page.evaluate(()=>{
      const ed=document.getElementById('code-source').editor;ed.replace('21',22,23,'end');
    });
    await wait(350);assert.equal(await card.count(),0);
    await page.mouse.move(0,0);await hover(2,'limit',0);
    assert.match(await card.locator('.vi-code').textContent(),/21/);
    await close();
    const settings=page.locator('#settings-editor');
    async function toggle(wanted){
      await page.locator('#btn-settings-gear:visible').click();
      await settings.getByRole('button',{name:'悬浮提示',exact:true}).click();
      await page.locator('#settings-tip-variable').setChecked(wanted);
      await settings.locator('#settings-save').click();
      await wait(320);
    }
    await toggle(false);
    const skipped=await coords(2,'limit');await page.mouse.move(skipped.x,skipped.y);
    await wait(280);assert.equal(await card.count(),0);
    assert.equal(await ev('SF.documentIndex.active().index.variables'),false);
    await toggle(true);
    await hover(2,'limit',0);await close();
    await page.evaluate(()=>SF.deskPair.document(SF.appActions.documentTabs().find(t=>t.path.endsWith('gain.cpp')).path));
    await wait(400);
    const compare=page.locator('.pair-line code').filter({hasText:'return gain;'}).first();
    const loc=await compare.evaluate(el=>{
      const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      for(let n;(n=walk.nextNode());){
        const start=n.data.indexOf('gain');if(start<0)continue;
        const r=document.createRange();r.setStart(n,start);r.setEnd(n,start+4);
        const box=r.getBoundingClientRect();return {x:box.left+4,y:box.top+box.height*.5};
      }
    });
    const active=await ev('SF.appActions.activeDocument()');
    await page.mouse.move(loc.x,loc.y);await card.waitFor();assert.match(await meta.textContent(),/gain.cpp · 4 行/);
    await shot('hover-comparison');
    await card.locator('[data-action=variable-go]').click();await wait(140);
    assert.equal(await ev('SF.appActions.activeDocument()'),active);
    await ev('SF.deskPair.close()');
    console.log('PASS read-only comparison hover uses its own declarations and keeps main editor active');
    // Stress real rendered source with many pointer events. Watch every
    // full-text conversion and Tauri read during inspection, not document load.
    await page.mouse.move(0,0);await open('Stress.cpp');
    const locs=await Promise.all([coords(1,'input'),coords(1,'output')]);
    const metrics=await page.evaluate(async positions=>{
      const host=document.getElementById('code-source');
      const source=host.editor.textDocument;
      const full=source.toString,orig=source.sliceString;
      let serialized=0,largestSlice=0;
      const baseline=SF.variableHover.stats();
      const reads=window.__reads.length;
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const sleep=t=>new Promise(resolve=>setTimeout(resolve,t));
      const samples=[],frames=[];
      try{
        source.toString=function(){serialized++;return full.call(this)};
        source.sliceString=function(from,to,...rest){
          largestSlice=Math.max(largestSlice,(to??this.length)-(from??0));
          return orig.call(this,from,to,...rest);
        };
        const fire=pt=>host.dispatchEvent(new PointerEvent('pointermove',{clientX:Math.round(pt.x),clientY:Math.round(pt.y),bubbles:true}));
        const [input,output]=positions;
        const dwell=SF.info.dwell();
        let previous=await frame();
        for(let i=0;i<60;i++){
          for(let j=0;j<20;j++)fire({x:input.x+(j%5),y:input.y});
          const now=await frame();frames.push(now-previous);previous=now;
        }
        const during=SF.variableHover.stats().probes-baseline.probes;
        await sleep(dwell+140);
        const after=SF.variableHover.stats().probes-baseline.probes;
        for(let i=0;i<12;i++){
          const pos=i%2?input:output,name=i%2?'input':'output';
          const t=performance.now();fire(pos);
          while(document.getElementById('hover-card-title').textContent!==name||!SF.info.ownedBy('variable')){
            if(performance.now()-t>1400)throw Error('Missing hover for '+name);
            await frame();
          }
          samples.push(performance.now()-t);
        }
        const pct=(a,f)=>+a.slice().sort((a,b)=>a-b)[Math.ceil(f*a.length)-1].toFixed(1);
        return {lines:source.lines,dwell,reads:window.__reads.length-reads,serialized,largestSlice,
          moves:SF.variableHover.stats().moves-baseline.moves,probesDuring:during,probesAfter:after,
          hovers:samples.length,p50:pct(samples,.5),p95:pct(samples,.95),frameP95:pct(frames,.95),frameMax:pct(frames,1)};
      }finally{delete source.toString;delete source.sliceString}
    },locs);
    console.log('STRESS',JSON.stringify(metrics));
    assert(metrics.lines>=120000&&metrics.moves>=1200);
    assert.equal(metrics.reads,0);assert.equal(metrics.serialized,0);
    assert.equal(metrics.probesDuring,0);assert.equal(metrics.probesAfter,1);
    assert(metrics.largestSlice<16385);
    await close();
    console.log('PASS variable cards · HDL, C++, TypeScript, Python, Makefile, XDC, comments, pin, jump, Alt+I, invalidation, settings');
  }catch(e){
    console.log(await ev('({stats:SF.variableHover.stats(),path:SF.appActions.activeDocument(),card:document.getElementById("hover-card").textContent.slice(0,250),selected:document.activeElement?.className})'));
    await shot('hover-failure');throw e;
  }
};
module.exports.files=files;
