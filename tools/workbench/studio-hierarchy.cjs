'use strict';
const assert=require('node:assert/strict');
// Explicit in-memory source, outside the workspace. The same definition
// appears in two places and neither should be resolved by traversal order.
module.exports=async page=>{
  const results=await page.evaluate(async()=>{
    const d=SF.hdlDesign,w=SF.workbench;
    const sample='module cap(input logic [15:0] adc_data); endmodule\n'+
      'module tb_top; logic [15:0] data; cap u_a(data); cap u_b(data); endmodule';
    const model=await d.analyze('Z:/__dw_in_memory__/crossprobe.sv',sample,true);
    const current=()=>[d.reference().title.split(' · ')[1],document.querySelector('.object-scope').textContent];
    const state=[];
    try{
      if(!model)throw Error('No HDL hierarchy');
      w.lock('lab-objects',false);w.lock('lab-design',false);
      const hits=d.matchSignal('adc_data');
      d.matchSignal('tb_top.u_a.adc_data[15:0]');state.push(current());
      w.lock('lab-objects',true);d.matchSignal('tb_top.u_b.adc_data');state.push(current());
      w.lock('lab-design',true);w.lock('lab-objects',false);
      d.matchSignal('tb_top.u_b.adc_data');state.push(current());
      d.matchSignal('tb_top.u_a.adc_data');state.push(current());
      w.lock('editor',true);
      const before=SF.appActions.activeDocument();
      d.matchSignal('tb_top.u_b.adc_data',true);
      return {state,paths:hits.map(x=>x.path).sort(),same:before===SF.appActions.activeDocument()};
    }finally{
      for(const id of ['lab-design','lab-objects','editor'])w.lock(id,false);
    }
  });
  const a='tb_top.u_a',b='tb_top.u_b';
  assert.deepEqual(results,{state:[[a,a],[b,a],[b,b],[b,a]],paths:[a,b],same:true});
  console.log('PASS repeated RTL instances, independent design, objects and source locks');
};
