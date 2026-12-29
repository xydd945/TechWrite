/* Canvas rendering runs in the schematic worker. Scene coordinates never
   depend on the current viewport, device scale or color theme. */
(function(root){
  'use strict';
  const themes={
    dark:{wire:'#7394ae',bus:'#5dc2c3',clock:'#b49fea',node:'#192d40',edge:'#57809c',text:'#e4eff5',sub:'#a3bdcf',seq:'#1c3653',io:'#113c3e',focus:'#66eed0',logic:'#315874',tag:'#102332'},
    light:{wire:'#587b92',bus:'#087d85',clock:'#7450a8',node:'#f1f7fb',edge:'#58829e',text:'#192f47',sub:'#46627a',seq:'#deedff',io:'#d5f4ef',focus:'#008568',logic:'#8cb0c6',tag:'#f5fcff'}
  };
  const symbol={Addition:'+',Subtraction:'−',Multiplication:'×',Division:'÷',Negation:'−x',
    And:'&',Or:'≥1',Xor:'=1',Nand:'⊼',Nor:'⊽',Not:'¬',Dff:'DFF',Mux:'MUX',Mux1Hot:'MUX',
    BusSlice:'[ : ]',BusGroup:'{ }',Input:'IN',Output:'OUT',Constant:'C',ZeroExtend:'0+',SignExtend:'±'};
  function segment(ctx,e){
    ctx.moveTo(e.x1,e.y1);ctx.lineTo(e.mid,e.y1);
    if(e.adjacent)ctx.lineTo(e.mid,e.y2);
    else{
      ctx.lineTo(e.mid,e.via);ctx.lineTo(e.x2-e.lane,e.via);
      ctx.lineTo(e.x2-e.lane,e.y2);
    }
    ctx.lineTo(e.x2,e.y2);
  }
  function paint(ctx,scene,view,selected,signals){
    const {width,height,pixel,s,tx,ty}=view,colors=themes[view.light?'light':'dark'];
    const left=-tx/s,right=(width-tx)/s,top=-ty/s,bottom=(height-ty)/s;
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);
    ctx.setTransform(s*pixel,0,0,s*pixel,tx*pixel,ty*pixel);
    const groups=[[],[],[],[]],neighbors=new Set();
    for(const e of scene.edges){
      if(e.right<left||e.left>right||e.bottom<top||e.top>bottom)continue;
      const hot=selected&&(e.a===selected||e.b===selected);
      if(hot){neighbors.add(e.a);neighbors.add(e.b)}
      groups[hot?3:e.bus?1:e.input.name==='clk'?2:0].push(e);
    }
    const small=s<.24,readable=s>=.50;
    for(let i=0;i<groups.length;i++){
      if(!groups[i].length)continue;
      ctx.lineWidth=Math.max((i===1?2.6:i===3?2.8:1.1),(.64+(i===3?1.3:0))/s);
      ctx.globalAlpha=i===3?.99:selected?.13:small?.24:.72;
      ctx.strokeStyle=[colors.wire,colors.bus,colors.clock,colors.focus][i];
      // Bounded paths avoid quadratic tessellation work in some GPU drivers.
      let count=0;
      ctx.beginPath();
      for(const e of groups[i]){
        segment(ctx,e);
        if(++count%384===0){ctx.stroke();ctx.beginPath()}
      }
      ctx.stroke();
    }
    ctx.globalAlpha=1;
    const lit=selected?new Set(groups[3].map(e=>e.c.name).filter(Boolean)):null;
    const labelSpots=new Set();
    if(s>=.85){
      ctx.font='11px Consolas, monospace';ctx.textBaseline='bottom';ctx.textAlign='left';
      const names=new Set();
      for(const batch of [groups[3],...groups.slice(0,3)]){
        for(const e of batch){
          const text=e.c.name;
          if(!text||names.has(text)||e.x1+20<left||e.x1>right||e.y1<top||e.y1>bottom)continue;
          const key=Math.floor(e.x1/125)+','+Math.floor(e.y1/16);
          if(labelSpots.has(key))continue;
          labelSpots.add(key);names.add(text);
          ctx.fillStyle=lit?.has(text)?colors.focus:colors.sub;
          ctx.fillText(text,e.x1+4,e.y1-3,85);
        }
      }
    }
    for(const col of scene.columns){
      if(col.x>right)break;
      if(col.x+col.w<left)continue;
      for(const n of col){
        if(n.y>bottom)break;
        if(n.y+n.height<top)continue;
        const {x,y,width:w,height:h,type}=n;
        const target=n===selected,hot=target||neighbors.has(n);
        const io=type==='Input'||type==='Output';
        const seq=root.DWNetGeometry.sequential(type);
        ctx.fillStyle=target?colors.focus:io?colors.io:seq?colors.seq:small?colors.logic:colors.node;
        if(small){
          ctx.fillRect(x,y,w,h);
          if(hot||io||seq){
            ctx.fillStyle=hot?colors.focus:io?colors.bus:colors.edge;
            ctx.fillRect(x,y,Math.min(w,Math.max(6,1.3/s)),h);
          }
          continue;
        }
        ctx.beginPath();
        if(ctx.roundRect)ctx.roundRect(x,y,w,h,8);else ctx.rect(x,y,w,h);
        ctx.fillStyle=io?colors.io:seq?colors.seq:colors.node;
        ctx.fill();ctx.strokeStyle=hot?colors.focus:io?colors.bus:colors.edge;
        ctx.lineWidth=(hot?2.2:1.2)/Math.min(1,s);ctx.stroke();
        const word=symbol[type]||type;
        ctx.textBaseline='middle';ctx.textAlign='center';
        ctx.fillStyle=hot?colors.focus:colors.text;
        ctx.font=readable?'600 13px "Segoe UI",sans-serif':'bold 20px "Segoe UI",sans-serif';
        let title=io?n.label:type==='Constant'?String(n.d.constant||'0'):n.label!==type?n.label:word;
        if(type==='BusSlice'&&n.d.slice){
          const a=n.d.slice;title=a.count>1?'['+(a.first+a.count-1)+':'+a.first+']':'['+a.first+']';
        }
        ctx.fillText(title,x+w/2,readable?y+14:y+h/2,w-14);
        if(!readable)continue;
        ctx.strokeStyle=colors.edge;ctx.lineWidth=.65;
        ctx.beginPath();ctx.moveTo(x+1,y+25);ctx.lineTo(x+w-1,y+25);ctx.stroke();
        ctx.fillStyle=colors.sub;ctx.font='11px Consolas,monospace';
        const bits=root.DWNetGeometry.bitWidth(n.d);
        const value=signals?.(n);
        const second=value!=null?value:io?bits+' bit':type==='Subcircuit'?n.d.celltype:n.id;
        ctx.fillText(second,x+w/2,y+13+h*.40,Math.max(43,w-61));
        function pins(map,side,align,dx){
          ctx.textAlign=align;
          for(const pin of map.values()){
            if(pin.y<top||pin.y>bottom)continue;
            ctx.fillStyle=hot?colors.focus:pin.name==='clk'?colors.clock:colors.bus;
            ctx.fillRect(side-2.1,pin.y-2.1,4.2,4.2);
            ctx.fillStyle=colors.sub;
            ctx.fillText(pin.name,side+dx,pin.y,Math.min(60,w*.23));
          }
        }
        pins(n.inputs,x,'left',6);pins(n.outputs,x+w,'right',-6);
      }
    }
  }
  root.DWNetPaint={paint};
})(globalThis);
