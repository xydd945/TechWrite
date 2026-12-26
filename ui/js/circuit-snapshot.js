/* CircuitJS exposes probes on elements. A drawing label, for example,
   is still an element even though it has no electrical measurements. */
(function(root,factory){
  'use strict';
  if(typeof module==='object' && module.exports)module.exports=factory();
  else (root.SF=root.SF||{}).circuitSnapshot=factory();
})(globalThis,function(){
  'use strict';
  function probe(element,method,...args) {
    try {return element[method]?.(...args);}
    catch (_) {return undefined;}
  }
  function number(value) {
    return value==null || !Number.isFinite(Number(value)) ? null : Number(value);
  }
  function readElement(item) {
    const type=probe(item,'getType');
    const info=probe(item,'getInfo');
    const posts=number(probe(item,'getPostCount'));
    return {
      type:type==null?null:String(type),
      info:typeof info==='string'?[info]:Array.from(info||[]),
      voltageDiff:posts===0?null:number(probe(item,'getVoltageDiff')),
      current:posts===0?null:number(probe(item,'getCurrent')),
      posts
    };
  }
  return function snapshot(sim,path) {
    const list=sim.getElements();
    if(!list || !Number.isSafeInteger(list.length) || list.length<0)
      throw Error('无法读取仿真电路');
    const nodes=[],seen=new Set(),elements=[];
    let selected=null;
    const modern=typeof sim.isRunning==='function';
    const running=modern?sim.isRunning():sim.isSimRunning();
    for (let i=0;i<list.length;i++) {
      const item=list[i];
      const row=readElement(item);
      elements.push(row);
      if(!selected && item?.selected)selected=row;
      const name=probe(item,'getLabelName');
      if(name && !seen.has(name)){
        seen.add(name);
        nodes.push({name:String(name),voltage:number(probe(sim,'getNodeVoltage',name))});
      }
    }
    // The bundled engine re-enumerates every element to filter on .selected.
    // Retain the separate selection accessor for older host APIs.
    if(!selected && !modern) {
      const active=probe(sim,'getSelectedElement');
      if(active)selected=readElement(active);
    }
    return {path,generatedAt:new Date().toISOString(),running:!!running,elements,nodes,selected};
  };
});
