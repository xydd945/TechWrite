/* Adapter for DigitalJS's own worker gate operations and event queue.
   This module never constructs a JointJS graph, paper or SVG. */
(function(root){
  'use strict';
  function build(net,api,progress=()=>{}){
    const {engine,cells,Vector}=api;
    const templates=new Map(),instances=new Map(),pins=[],visiting=new Set();
    let graphCount=0,work=0;
    const vector=(bits,w)=>Vector.fromBin(bits,w);
    function template(d){
      // Technology-mapped gates of the same shape share port declarations
      // and immutable initial vectors. Each gate gets its own mutable state.
      const {source_positions,label,hide_label,position,...shape}=d;
      const key=JSON.stringify(shape);
      if(templates.has(key))return templates.get(key);
      const Kind=cells[d.type];
      if(!Kind||!Object.hasOwn(cells,d.type))throw Error('仿真器未识别元件 '+d.type);
      const cell=new Kind(shape);
      const params=cell.getGateParams();
      const ports=cell.getPorts().map(({id,dir,bits})=>({id,dir,bits}));
      const t={params,ports,input:cell.get('inputSignals'),output:cell.get('outputSignals')};
      templates.set(key,t);
      return t;
    }
    function graph(block,route){
      if(visiting.has(block))throw Error('检测到递归实例');
      visiting.add(block);
      const id='g'+graphCount++;
      engine.addGraph(id);
      const obj=engine._graphs[id];
      instances.set(route,obj);
      for(const [key,d] of Object.entries(block.devices)){
        const sub=net.subcircuits?.[d.celltype];
        if(sub){
          const nested=graph(sub,route+'/'+key),ports=[],io=Object.create(null);
          const input=Object.create(null),output=Object.create(null);
          for(const [pin,def] of Object.entries(sub.devices)){
            if(def.type!=='Input'&&def.type!=='Output')continue;
            const dir=def.type==='Input'?'in':'out';
            const bits=def.bits||1;
            io[def.net]=pin;
            ports.push({id:def.net,dir,bits});
            (dir==='in'?input:output)[def.net]=vector('x'.repeat(bits),bits);
          }
          engine.addGate(id,key,{type:'Subcircuit',propagation:0},ports,input,output);
          engine.addSubcircuit(id,key,nested,io);
        }else{
          const t=template(d);
          engine.addGate(id,key,{...t.params},t.ports,t.input,t.output);
          if(route===''&&['Input','Output'].includes(d.type))pins.push({key,in:d.type==='Input'});
        }
        if(!(++work%2048))progress(work);
      }
      let seq=0;
      for(const edge of block.connectors)engine.addLink(id,++seq,edge.from,edge.to);
      visiting.delete(block);return id;
    }
    const primary=graph(net,'');
    function settle(){
      let events=0;
      while(engine._hasPendingEvents()){
        if(++events>10000)throw Error('逻辑未稳定，请检查组合环路或振荡时钟');
        engine._updateGatesNext();
      }
    }
    function step(commands){
      for(const command of commands){
        if(command===null){settle();continue}
        const [key,bits]=command;
        engine.changeInput(primary,key,vector(bits,bits.length));
      }
      settle();
      const values=Object.create(null);
      for(const pin of pins){
        const gate=engine._graphs[primary].getGate(pin.key);
        const sig=pin.in?gate.get('outputSignals').out:gate.get('inputSignals').in;
        if(sig)values[pin.key]=sig.toArray().map(v=>v===1?1:v===-1?0:null);
      }
      return values;
    }
    function read(route,key,port,dir='out'){
      const gate=instances.get(route)?.getGate(key);
      const value=gate?.get(dir==='out'?'outputSignals':'inputSignals')?.[port];
      return value?.toBin?.()??null;
    }
    return {step,read};
  }
  root.DWNetSimulation={build};
})(globalThis);
