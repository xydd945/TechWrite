/* A private worker owns both graph data and the backing canvas. Only
   bitmap handles, bounded inspection data and I/O samples cross to the UI. */
'use strict';
importScripts('hdl-net-geometry.js','hdl-net-paint.js','hdl-net-simulation.js');
let design,scene,gateScene,logicScene,canvas,selected,sim,initializing;
let level='gates',path=[],matchIndex=-1,query='',matches=[];
const send=(type,values={})=>self.postMessage({type,...values});
const message=e=>String(e?.message||e).slice(0,360);
function describe(){
  const node=DWNetGeometry.describe(selected);
  if(node){
    node.child=!!(level==='gates'?design.netlist:design.rtl).subcircuits?.[selected.d.celltype];
    node.pins=[];
    node.driver=level==='gates'&&!path.length&&selected.type==='Input';
    node.sources=selected.sources.length;node.targets=selected.targets.length;
    for(const [dir,ports] of [['in',selected.inputs],['out',selected.outputs]]){
      for(const pin of ports.values()){
        if(node.pins.length>=32)break;
        const value=level==='gates'?sim?.read(route(),node.id,pin.name,dir):null;
        node.pins.push({name:pin.name,dir,value:value?.slice(0,128)});
      }
    }
  }
  return node;
}
function route(){return path.map(x=>'/'+x.id).join('')}
function current(){
  const block=level==='gates'?design.netlist:design.rtl;
  return path.length?block.subcircuits[path.at(-1).d.celltype]:block;
}
function present(){
  selected=null;matchIndex=-1;query='';matches=[];
  scene=path.length?DWNetGeometry.layout(current()):level==='gates'?gateScene:logicScene;
  send('scene',{level,hasRtl:!!logicScene,width:scene.width,height:scene.height,nodes:scene.nodes.length,
    edges:scene.edges.length,route:route(),gateReady:!!gateScene,breadcrumbs:[design.top||'顶层',...path.map(n=>n.label)]});
}
function load(data){
  if(data.preview){
    design=data;level='rtl';
    logicScene=DWNetGeometry.layout(design.rtl);
    present();return;
  }
  const incremental=!!logicScene;
  if(incremental)design.netlist=data.netlist;
  else design=data;
  if(!design?.netlist)throw Error('没有可绘制的网表');
  const steps=['索引器件','解析引脚与连线','划分信号层级','调整节点顺序','连接端口'];
  gateScene=DWNetGeometry.layout(design.netlist,p=>send('progress',{
    processed:73+Math.round(p*.18),stage:steps[p<=12?0:p<=25?1:p<=43?2:p<=75?3:4]
  }));
  if(incremental){
    send('complete',{nodes:gateScene.nodes.length,edges:gateScene.edges.length});return;
  }
  if(design.rtl){
    send('progress',{processed:93,stage:'布局 RTL 逻辑图'});
    logicScene=DWNetGeometry.layout(design.rtl);
  }
  present();
}
function draw(view,snapshot){
  const w=Math.max(1,Math.ceil(view.width*view.pixel)),h=Math.max(1,Math.ceil(view.height*view.pixel));
  if(!canvas||canvas.width!==w||canvas.height!==h)canvas=new OffscreenCanvas(w,h);
  const ctx=canvas.getContext('2d',{alpha:true});
  if(!ctx)throw Error('无法创建原理图画布');
  const key=route();
  const signal=sim&&level==='gates'?n=>{
    if(n!==selected&&n.type!=='Input'&&n.type!=='Output')return;
    return (n.type==='Output'?sim.read(key,n.id,'in','in'):sim.read(key,n.id,'out'))?.slice(0,24);
  }:null;
  DWNetPaint.paint(ctx,scene,view,selected,signal);
  if(snapshot){
    canvas.convertToBlob({type:'image/png'}).then(blob=>send('copy',{blob}),err=>send('copy',{error:message(err)}));
    return;
  }
  const bitmap=canvas.transferToImageBitmap();
  self.postMessage({type:'frame',view,bitmap},[bitmap]);
}
function inspect(msg){
  if(msg.type==='find'){
    const q=msg.text.toLowerCase().trim();
    if(q!==query){
      query=q;matchIndex=-1;
      matches=q?scene.nodes.filter(n=>[n.id,n.type,n.label,n.d.celltype].some(v=>v&&String(v).toLowerCase().includes(q))||
        n.targets.some(e=>e.c.name?.toLowerCase().includes(q))):[];
    }
    if(matches.length)matchIndex=(matchIndex+(msg.back&&matchIndex>=0?-1:1)+matches.length)%matches.length;
    selected=matches[matchIndex];
    send('select',{node:describe(),navigate:true,match:matchIndex+1,total:matches.length});
    return;
  }
  if(msg.type==='adjacent'){
    const list=msg.backward?selected?.sources:selected?.targets;
    if(!list?.length)return;
    selected=msg.backward?list[0].a:list[0].b;
    send('select',{node:describe(),navigate:true});return;
  }
  selected=DWNetGeometry.at(scene,msg.x,msg.y);
  const node=describe();
  if(msg.expand&&node?.child){path.push(selected);present();return}
  send('select',{node,navigate:!!msg.expand});
}
function simulate(msg){
  // Load the pinned engine on demand. This keeps an idle reader cheap
  // and decouples first paint from simulation initialization.
  if(!initializing)initializing=new Promise((resolve,reject)=>{
    self.dwDigitalReady=api=>{
      try{
        sim=DWNetSimulation.build(design.netlist,api);
        resolve();
      }catch(e){reject(e)}
    };
    try{importScripts('../vendor/hdl/digitaljs/821.main.js')}catch(e){reject(e)}
  });
  initializing.then(()=>{
    const values=sim.step(msg.commands);
    send('sample',{id:msg.id,values,selected:describe()});
  }).catch(e=>send('sample',{id:msg.id,error:message(e)}));
}
self.onmessage=({data:m})=>{
  try{
    switch(m.type){
      case 'open':{
        const port=m.port;
        port.onmessage=({data})=>{
          if(!data.preview)port.close();
          try{load(data)}catch(e){send('error',{error:message(e)})}
        };
        port.onmessageerror=()=>send('error',{error:'网表传输失败'});
        break;
      }
      case 'view':draw(m.view,false);break;
      case 'copy':draw(m.view,true);break;
      case 'level':if(!gateScene)return;level=m.level==='rtl'&&logicScene?'rtl':'gates';path=[];present();break;
      case 'back':path=path.slice(0,Math.max(0,m.depth|0));present();break;
      case 'select':case 'find':case 'adjacent':inspect(m);break;
      case 'step':simulate(m);break;
    }
  }catch(e){send(m.type==='copy'?'copy':'error',{error:message(e)})}
};
self.onunhandledrejection=e=>{
  e.preventDefault();
  send('error',{error:message(e.reason)});
};
