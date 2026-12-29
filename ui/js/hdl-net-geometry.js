/* Deterministic layered layout for the large-netlist worker. No DOM, joint
   cells or recursive graph walks. Every logical link retains its port IDs. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.DWNetGeometry=factory();
})(globalThis,function(){
  'use strict';
  const PAD=32,PORT=17;
  const numeric=(a,b)=>a.order-b.order||a.index-b.index;
  const sequential=t=>/^(Dff|Latch|Memory|FSM)/i.test(t);
  const control=pin=>/^(?:clk|clock|reset|arst|srst|rst|clr|enable|en)$/i.test(pin);
  const title=(id,d)=>d.net||d.label&&!d.hide_label&&d.label||d.celltype||d.type||id;
  const bitWidth=d=>Number.isInteger(d.bits)?d.bits:d.bits?.out||d.slice?.count||1;
  function layout(net,progress=()=>{}){
    const nodes=[],edges=[],byId=new Map(),columns=[];
    for(const id of Object.keys(net.devices)){
      const d=net.devices[id],index=nodes.length;
      const item={id,index,d,type:d.type,label:title(id,d),order:index,rank:0,degree:0,
        sources:[],targets:[],inputs:new Map(),outputs:new Map(),width:122,height:66};
      byId.set(id,item);nodes.push(item);
    }
    progress(12);
    function port(table,name){
      if(!table.has(name))table.set(name,{name,y:0});
      return table.get(name);
    }
    for(const c of net.connectors){
      const a=byId.get(c.from.id),b=byId.get(c.to.id);
      if(!a||!b)throw Error('网表引用了不存在的元件');
      const edge={a,b,out:port(a.outputs,c.from.port),input:port(b.inputs,c.to.port),c,index:edges.length,
        forward:a!==b&&!control(c.to.port)};
      edges.push(edge);a.targets.push(edge);b.sources.push(edge);
      if(edge.forward)b.degree++;
    }
    progress(25);
    // Process signal dependencies, ignoring clocks and control fanout.
    // A feedback loop is cut at a register for placement only. Its wire is
    // still drawn, inspected and simulated.
    const queue=[],registers=[];
    for(const n of nodes){
      if(!n.degree)queue.push(n);
      else if(sequential(n.type))registers.push(n);
      n.width=Math.max(n.type==='Subcircuit'?180:120,Math.min(270,44+String(n.label).length*7));
      n.height=Math.max(58,30+PORT*Math.max(n.inputs.size,n.outputs.size));
    }
    let i=0,j=0,k=0;
    while(i<nodes.length){
      if(i===queue.length){
        while(j<registers.length&&registers[j].placed)j++;
        while(k<nodes.length&&nodes[k].placed)k++;
        const cut=registers[j++]||nodes[k];
        cut.degree=0;queue.push(cut);
      }
      const n=queue[i++];n.placed=true;
      if(!columns[n.rank])columns[n.rank]=[];
      columns[n.rank].push(n);
      for(const edge of n.targets){
        const m=edge.b;
        if(!edge.forward||!m.degree)continue;
        m.rank=Math.max(m.rank,n.rank+1);
        if(!--m.degree)queue.push(m);
      }
    }
    progress(43);
    // Keep the same tie order across builds, including parallel buses.
    for(const col of columns)col.forEach((n,i)=>{n.order=(i+.5)/col.length});
    for(let pass=0;pass<4;pass++){
      const reverse=pass%2;
      for(let level=0;level<columns.length;level++){
        const col=columns[reverse?columns.length-1-level:level];
        for(const n of col){
          let sum=0,weight=0;
          for(const e of reverse?n.targets:n.sources){
            if(e.a.rank>=e.b.rank||!e.forward)continue;
            const w=1/Math.sqrt(e.b.rank-e.a.rank);
            sum+=(reverse?e.b:e.a).order*w;weight+=w;
          }
          if(weight)n.order=(sum+.2*n.order)/(weight+.2);
        }
        col.sort(numeric);
        col.forEach((n,i)=>{n.order=(i+.5)/col.length});
      }
      progress(48+pass*9);
    }
    let x=PAD+18,height=0;
    for(const col of columns){
      col.x=x;col.w=0;col.height=0;
      for(const n of col){
        col.w=Math.max(col.w,n.width);
        col.height+=n.height+34;
      }
      height=Math.max(height,col.height);
      x+=col.w+100;
    }
    const width=Math.max(120,x-100+PAD+18);
    height=Math.max(120,height+2*PAD);
    for(const col of columns){
      let y=(height-col.height)/2;
      for(const n of col){
        n.x=col.x+(col.w-n.width)*.5;n.y=y;
        for(const table of [n.inputs,n.outputs]){
          let p=0;
          for(const pin of table.values())pin.y=y+12+(n.height-12)*(++p)/(table.size+1);
        }
        y+=n.height+34;
      }
    }
    progress(84);
    for(const e of edges){
      e.x1=e.a.x+e.a.width;e.x2=e.b.x;
      e.y1=e.out.y;e.y2=e.input.y;
      e.lane=14+((e.a.index*31+e.index)%13)*2.1;
      e.bus=bitWidth(e.a.d)>1;
      const adjacent=e.b.rank===e.a.rank+1;
      e.mid=adjacent?e.x1+e.lane+12:e.x1+e.lane;
      e.adjacent=adjacent;
      const upper=e.a.y+e.a.height+8+e.index%7*3;
      e.via=e.y1<=e.y2?upper:e.a.y-8-e.index%7*3;
      e.left=Math.min(e.x1,e.x2-e.lane);e.right=Math.max(e.x2,e.mid);
      e.top=Math.min(e.y1,e.y2,adjacent?e.y1:e.via);
      e.bottom=Math.max(e.y1,e.y2,adjacent?e.y1:e.via);
    }
    progress(100);
    return {nodes,edges,byId,columns,width,height};
  }
  function at(scene,x,y){
    let l=0,r=scene.columns.length;
    while(l<r){
      const mid=(l+r)>>1,col=scene.columns[mid];
      if(col.x+col.w<x)l=mid+1;else r=mid;
    }
    const col=scene.columns[l];if(!col||col.x>x)return;
    l=0;r=col.length;
    while(l<r){
      const mid=(l+r)>>1,n=col[mid];
      if(n.y+n.height<y)l=mid+1;else r=mid;
    }
    const n=col[l];
    if(n&&x>=n.x&&x<=n.x+n.width&&y>=n.y&&y<=n.y+n.height)return n;
  }
  function describe(n){
    if(!n)return null;
    const user=ref=>ref?.name&&!ref.name.startsWith('/share/');
    let src=n.d.source_positions?.find(user);
    if(!src&&['Input','Output'].includes(n.type)){
      const pins=n.type==='Input'?n.targets:n.sources;
      for(const e of pins){src=e.c.source_positions?.find(user);if(src)break}
    }
    return {id:n.id,label:n.label,type:n.type,x:n.x,y:n.y,width:n.width,height:n.height,
      inputs:n.inputs.size,outputs:n.outputs.size,source:src?{file:src.name,line:src.from?.line}:null};
  }
  return {layout,at,describe,sequential,bitWidth};
});
