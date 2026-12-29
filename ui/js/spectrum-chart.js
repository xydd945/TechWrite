/* Keep the frequency axis responsive while the host refines exact extrema. */
(function(SF){
  'use strict';
  const {el}=SF.lab;
  const format=(v,p=5)=>Number.isFinite(v)?String(+v.toPrecision(p)):'—';
  function hz(v,p=6){
    const unit=Math.abs(v);
    const [scale,suffix]=unit>=1e9?[1e9,'GHz']:unit>=1e6?[1e6,'MHz']:unit>=1e3?[1e3,'kHz']:[1,'Hz'];
    return format(v/scale,p)+' '+suffix;
  }
  function db(v){return v>0?20*Math.log10(v):-Infinity;}
  const bin=(s,k)=>s.info.first+k*s.info.step;
  function extent(list){
    const a=Math.min(...list.map(r=>r.info.first));
    const b=Math.max(...list.map(r=>bin(r,r.bins-1)));
    return b>a?[a,b]:[0,1];
  }
  function constrain(list,from,to){
    const [min,max]=extent(list);
    const limit=Math.min(max-min,Math.min(...list.map(r=>r.info.step))*2);
    const length=Math.max(limit,Math.min(max-min,to-from));
    const start=Math.max(min,Math.min(max-length,from));
    return [start,start+length];
  }
  function steps(span,n){
    const size=span/n,base=10**Math.floor(Math.log10(size));
    return [1,2,2.5,5,10].find(k=>k*base>=size)*base;
  }
  const colors=['#24b69a','#df8c33','#7988ec','#d16c9e','#46a0db','#b3964d'];
  function chart(wrap,state,{inspect,report}){
    const surface=el('canvas','freq-canvas'),indicator=el('div','freq-pointer');
    const select=el('div','freq-select'),hint=el('div','freq-hint');
    surface.tabIndex=0;surface.setAttribute('aria-label','频谱。滚轮缩放，拖动区域放大，Shift 拖动平移。单击添加游标，双击全览。');
    indicator.hidden=hint.hidden=select.hidden=true;wrap.append(surface,indicator,hint,select);
    let scheduled=0,alive=true,pointer,anchor=null,rendered,click=0,settle=0;
    const tiles=new Map();
    let panning=false,strip=null,heldMaximum=0;
    const current=()=>state.lines.find(r=>r.id===state.active)||state.lines.at(-1);
    const visible=()=>state.lines.filter(s=>!s.hidden);
    const windowOf=()=>state.zoom?constrain(state.lines,...state.zoom):extent(state.lines);
    function schedule(){
      if(!alive)return;
      const view=surface.ownerDocument.defaultView;
      if(!view||scheduled?.view===view)return;
      if(scheduled)scheduled.view.cancelAnimationFrame(scheduled.id);
      scheduled={view,id:view.requestAnimationFrame(paint)};
    }
    function lower(points,key){
      let lo=0,hi=points.length/2;
      while(lo<hi){const mid=(lo+hi)>>1;if(points[mid*2]<key)lo=mid+1;else hi=mid;}
      return 2*lo;
    }
    // Keep one whole-record overview, the latest overscanned range and
    // one final exact frame per trace. At most one IPC per trace in flight.
    function fetchTile(s,slot,lo,hi,pixels,kind){
      const key=[lo,hi,pixels].join(':');
      if(slot.pending||slot.failed===key)return;
      slot.pending=true;
      SF.spectralEngine.query(s.id,lo,hi,pixels).then(points=>{
        if(!alive||tiles.get(s)!==slot)return;
        slot.failed=null;
        const tile={lo,hi,pixels,points,density:pixels/(hi-lo)};
        slot[kind]=tile;
        if(!lo&&hi===s.bins)slot.overview=tile;
      },e=>{
        if(alive&&tiles.get(s)===slot){slot.failed=key;report(e);}
      }).finally(()=>{
        slot.pending=false;
        if(alive&&tiles.get(s)===slot)schedule();
      });
    }
    function pointsFor(s,a,b,width){
      const range=SF.sampleData.visible(s.info,s.bins,a,b);
      if(!range)return [];
      let slot=tiles.get(s);
      if(!slot)tiles.set(s,slot={});
      const [lo,hi]=range,size=hi-lo;
      const pixels=Math.min(65536,size,width);
      // During interaction, project an already loaded envelope into the
      // current frequency coordinates. Never label a previous window as new.
      const exact=[slot.exact,slot.pad,slot.overview].find(t=>
        t&&t.lo===lo&&t.hi===hi&&(t.pixels===pixels||t.pixels===size));
      if(exact){slot.display=exact;return exact.points;}
      let best;
      for(const tile of [slot.pad,slot.exact,slot.overview]){
        if(tile&&tile.lo<=lo&&tile.hi>=hi&&(!best||tile.density>best.density))best=tile;
      }
      if(!settle){
        fetchTile(s,slot,lo,hi,pixels,'exact');
      }else if(!best||best.density+1e-10<pixels/size){
        const extra=Math.min(Math.ceil(size*.50),Math.floor(size*(65536/pixels-1)/2));
        const start=Math.max(0,lo-extra),end=Math.min(s.bins,hi+extra);
        const density=Math.min(65536,end-start,Math.ceil(pixels*(end-start)/size));
        fetchTile(s,slot,start,end,density,'pad');
      }
      slot.display=best;
      if(!best)return null;
      const p=best.points;
      return p.subarray(Math.max(0,lower(p,lo)-2),lower(p,hi)+2);
    }
    // At several bins per physical pixel, joining every up/down edge with
    // an opaque stroke turns the noise floor into a solid bar. Retain the
    // true extrema in each device column and plot their range translucently.
    // The crest is drawn at the original frequency (not the bucket center).
    function drawBand(ctx,s,points,X,Y,baseline,ratio,main,offset){
      const columns=[],color=s.color;
      let cell;
      for(let i=0;i<points.length;i+=2){
        const x=X(bin(s,points[i]))-offset,pixel=Math.floor(x*ratio),v=points[i+1];
        if(!cell||cell.pixel!==pixel){
          cell={pixel,x,lo:v,hi:v};
          columns.push(cell);
        }else{
          if(v<cell.lo)cell.lo=v;
          if(v>cell.hi){cell.hi=v;cell.x=x;}
        }
      }
      // Fill whole device columns under the existing frequency clip.
      ctx.save();ctx.setTransform(1,0,0,ratio,0,0);
      ctx.fillStyle=color;ctx.globalAlpha=main ? .30 : .18;
      for(const c of columns){
        c.top=Y(c.hi);c.bottom=Y(c.lo);
        ctx.fillRect(c.pixel,c.top,1,Math.max(0,c.bottom-c.top));
      }
      if(main){
        ctx.globalAlpha=.075;
        for(const c of columns)ctx.fillRect(c.pixel,c.bottom,1,Math.max(0,baseline-c.bottom));
      }
      ctx.restore();
      ctx.strokeStyle=color;ctx.lineJoin='round';
      ctx.globalAlpha=main ? .50 : .32;ctx.lineWidth=.65;ctx.beginPath();
      for(const c of columns)ctx.lineTo((c.pixel+.5)/ratio,c.bottom);
      ctx.stroke();
      ctx.globalAlpha=main?1:.78;ctx.lineWidth=main?1.35:1.05;ctx.beginPath();
      for(const c of columns)ctx.lineTo(c.x,c.top);
      ctx.stroke();ctx.globalAlpha=1;
    }
    function paint(){
      scheduled=0;
      if(!alive)return;
      const traces=visible();
      for(const s of tiles.keys())if(!traces.includes(s))tiles.delete(s);
      const width=wrap.clientWidth,height=wrap.clientHeight;
      if(!width||!height||!state.lines.length)return;
      const view=surface.ownerDocument.defaultView,ratio=view.devicePixelRatio||1;
      const left=width>440?56:42,right=17,top=30,bottom=30;
      const w=Math.max(1,width-left-right),h=Math.max(1,height-bottom-top);
      const [a,b]=windowOf(),typ=state.units;
      try{
        const data=traces.map(s=>({s,points:pointsFor(s,a,b,Math.ceil(w*ratio))}));
        if(data.some(d=>d.points===null))return;
        const style=view.getComputedStyle(surface);
        const get=key=>style.getPropertyValue(key).trim();
        const pw=Math.max(1,Math.round(width*ratio)),ph=Math.max(1,Math.round(height*ratio));
        if(surface.width!==pw)surface.width=pw;
        if(surface.height!==ph)surface.height=ph;
        const ctx=surface.getContext('2d');
        ctx.setTransform(ratio,0,0,ratio,0,0);
        ctx.clearRect(0,0,width,height);
        const grid=get('--line-soft');
        let maximum=0;
        for(const entry of data)for(let i=1;i<entry.points.length;i+=2)maximum=Math.max(maximum,entry.points[i]);
        // Keep the vertical reference steady when a dominant tone leaves
        // and re-enters the plot. A larger peak may always expand the scale.
        if(panning)maximum=Math.max(heldMaximum,maximum);
        heldMaximum=maximum;
        const logarithmic=typ==='db';
        const cap=logarithmic?Math.ceil(db(maximum||1)/10)*10+5:(maximum||1)*1.07;
        const floor=logarithmic?cap-state.span:0;
        const X=f=>left+w*(f-a)/(b-a),Y=v=>top+h*(cap-v)/(cap-floor);
        const value=x=>logarithmic?Math.max(floor,db(x)):x;
        const font=width<440?'10px monospace':'11px monospace',ink=get('--ink-soft'),primary=get('--ink');
        ctx.font=font;ctx.textAlign='right';ctx.textBaseline='middle';
        ctx.lineWidth=1;
        ctx.fillStyle=ink;
        const ticks=Math.max(2,Math.round(h/50));
        for(let i=0;i<=ticks;i++){
          const v=cap-i*(cap-floor)/ticks,y=Math.round(Y(v))+.5;
          ctx.fillText(logarithmic?v.toFixed(0):format(v,3),left-9,y);
          ctx.strokeStyle=grid;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(left+w,y);ctx.stroke();
        }
        ctx.textAlign='left';ctx.fillText(logarithmic?'dB re 1':'幅值',8,12);
        const fstep=steps(b-a,Math.max(1,Math.floor(w/103)));
        ctx.textAlign='center';
        for(let i=0;i<100;i++){
          const f=(Math.ceil(a/fstep)+i)*fstep;if(f>b)break;
          const x=Math.round(X(f))+.5;
          ctx.strokeStyle=grid;ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,h+top);ctx.stroke();
          ctx.fillText(hz(f,5),Math.max(36,Math.min(width-36,x)),height-13);
        }
        ctx.save();ctx.beginPath();ctx.rect(left,top,w,h);ctx.clip();
        const focused=current(),occupied=[];
        function drawLine(ctx,s,points,leftShift=0){
          const main=s===focused;
          if((b-a)/s.info.step>2*w*ratio&&points.length>8){
            drawBand(ctx,s,points,X,v=>Y(value(v)),top+h,ratio,main,leftShift);
            return;
          }
          ctx.strokeStyle=s.color;ctx.globalAlpha=main?1:.67;
          ctx.lineWidth=main?1.35:1.05;ctx.lineJoin='round';
          const baseline=top+h;
          // Very long, self-adjacent gradient edges cause pathological
          // tessellation in WebView2. Split only the area, at whole device
          // pixels, interpolating the exact intersection. The outline stays
          // a single path, with all first/min/max/last points and joins.
          let area=null,start=0,px=0,py=0,count=0;
          if(main&&points.length>=4){
            const fill=ctx.createLinearGradient(0,top,0,baseline);
            fill.addColorStop(0,s.color+'45');fill.addColorStop(1,s.color+'03');ctx.fillStyle=fill;
            area=new Path2D();
          }
          function seal(x){
            area.lineTo(x,baseline);area.lineTo(start,baseline);area.closePath();ctx.fill(area);
          }
          ctx.beginPath();
          for(let i=0;i<points.length;i+=2){
            const x=X(bin(s,points[i]))-leftShift,y=Y(value(points[i+1]));
            if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
            if(!area)continue;
            if(!i){area.moveTo(x,y);start=x;}
            else{
              if(count>=64&&x>px){
                const edge=Math.ceil(px*ratio)/ratio;
                if(edge<=x){
                  const yEdge=py+(y-py)*(edge-px)/(x-px);
                  area.lineTo(edge,yEdge);seal(edge);
                  area=new Path2D();area.moveTo(edge,yEdge);
                  start=edge;count=0;
                }
              }
              area.lineTo(x,y);
            }
            px=x;py=y;count++;
          }
          ctx.stroke();
          if(area)seal(px);
          ctx.globalAlpha=1;
        }
        for(const {s,points} of data){
          if(!points.length)continue;
          const tile=tiles.get(s)?.display;
          // Panning is a translation. Rasterize the overscan once at the
          // display's native DPR. The ruler, cursors and labels remain live
          // vectors. Zoom, scale changes and the final frame use raw points.
          if(!panning||s!==focused||points.length<768||!tile){
            drawLine(ctx,s,points);continue;
          }
          const p=tile.points,start=X(bin(s,p[0]))*ratio;
          const size=Math.ceil(X(bin(s,p.at(-2)))*ratio-start)+6;
          if(size>8192||size*ph>4*1024*1024){
            drawLine(ctx,s,points);continue;
          }
          const key=[width,height,ratio,cap,floor,typ,s.color,(b-a).toPrecision(10)].join(':');
          if(!strip||strip.tile!==tile||strip.key!==key){
            const layer=surface.ownerDocument.createElement('canvas');
            layer.width=size;layer.height=ph;
            const context=layer.getContext('2d');
            if(!context){drawLine(ctx,s,points);continue;}
            const origin=Math.floor(start)-2;
            context.setTransform(ratio,0,0,ratio,0,0);
            drawLine(context,s,p,origin/ratio);
            strip={tile,key,layer,offset:origin-start};
          }
          ctx.save();ctx.setTransform(1,0,0,1,0,0);
          ctx.drawImage(strip.layer,Math.round(start+strip.offset),0);
          ctx.restore();
        }
        ctx.restore();
        function mark(f,label,color,style){
          const x=X(f);if(x<left||x>left+w)return;
          ctx.save();ctx.strokeStyle=color;ctx.lineWidth=style===0?1.35:1;
          if(style!==0)ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(x,top-4);ctx.lineTo(x,top+h);ctx.stroke();
          const size=ctx.measureText(label).width+12,center=Math.min(width-size/2-2,Math.max(left+size/2,x));
          if(style===0||!occupied.some(([lo,hi])=>center-size/2<hi&&center+size/2>lo)){
            occupied.push([center-size/2,center+size/2]);ctx.fillStyle=color;
            ctx.textAlign='center';ctx.fillText(label,center,13);
          }
          ctx.restore();
        }
        state.markers.forEach((m,i)=>{
          mark(m.hz,'M'+(i+1),primary,0);
          const x=X(m.hz),y=Y(value(m.amplitude));
          if(!Number.isFinite(y)||x<left||x>left+w||y<top||y>top+h)return;
          ctx.save();ctx.beginPath();ctx.arc(x,y,3.4,0,Math.PI*2);
          ctx.fillStyle=m.color||primary;ctx.fill();
          ctx.strokeStyle=primary;ctx.lineWidth=1.35;ctx.stroke();ctx.restore();
        });
        if(focused&&!focused.hidden){
          if(focused.info.peak!=null)mark(bin(focused,focused.info.peak),'F₀',focused.color,1);
          if(state.harmonics)for(const [n,k] of focused.info.metrics.harmonicBins)mark(bin(focused,k),'H'+n,'#c58738',2);
        }
        rendered={a,b,X,left,w,width,height,focused,points:data.find(d=>d.s===focused)?.points||[]};
        if(pointer!=null)move(pointer);
      }catch(e){if(alive)report(e);}
    }
    function locate(x,model=rendered){
      const {a,b,left,w}=model;return a+(b-a)*Math.max(0,Math.min(1,(x-left)/w));
    }
    const coordinate=e=>e.clientX-surface.getBoundingClientRect().left;
    function move(x){
      pointer=x;
      if(!rendered)return;
      const {focused,points,width,left,w}=rendered;
      if(x<left||x>left+w||!focused){hide();return;}
      const at=locate(x);
      indicator.style.left=x+'px';indicator.hidden=false;
      hint.hidden=false;hint.textContent=hz(at,7);
      if(points.length){
        const key=(at-focused.info.first)/focused.info.step;
        let lo=0,hi=points.length>>1;
        while(lo<hi){let mid=(lo+hi)>>1;if(points[mid*2]<key)lo=mid+1;else hi=mid;}
        const current=Math.max(0,Math.min((points.length>>1)-1,lo));
        const prev=Math.max(0,current-1);
        const i=Math.abs(points[current*2]-key)<Math.abs(points[prev*2]-key)?current:prev;
        const b=points[2*i],v=points[2*i+1];
        if(Math.abs(b-key)<=.5)hint.textContent=hz(bin(focused,b),7)+' · '+(state.units==='db'?format(db(v),5)+' dB':format(v));
      }
      const flip=x>width*.56;
      hint.style.left=(flip?x-9:x+9)+'px';
      hint.style.transform=flip?'translateX(-100%)':'';
    }
    function hide(){pointer=null;indicator.hidden=hint.hidden=true;}
    function zoom(low,high,pan=false){
      panning=pan;if(!pan)strip=null;
      state.zoom=low==null?null:constrain(state.lines,low,high);
      clearTimeout(settle);
      settle=setTimeout(()=>{settle=0;panning=false;strip=null;schedule();},105);
      schedule();
    }
    function around(factor,x=.5){
      if(!state.lines.length)return;
      const [a,b]=windowOf(),d=b-a;
      zoom(a+d*x*(1-factor),b-d*(1-x)*(1-factor));
    }
    surface.addEventListener('wheel',e=>{
      if(!state.lines.length||!rendered)return;
      e.preventDefault();
      const fraction=Math.max(0,Math.min(1,(coordinate(e)-rendered.left)/rendered.w));
      if(e.shiftKey){
        const [a,b]=windowOf(),dx=(b-a)*.08*Math.sign(e.deltaY||e.deltaX);
        zoom(a+dx,b+dx,true);
      }else around(Math.exp(Math.min(.65,Math.max(-.65,e.deltaY*.002))),fraction);
    },{passive:false});
    surface.onpointerdown=e=>{
      if(!rendered||!state.lines.length||e.button>1)return;
      surface.focus({preventScroll:true});surface.setPointerCapture(e.pointerId);
      anchor={id:e.pointerId,x:coordinate(e),data:rendered,pan:e.shiftKey||e.button===1};hide();
    };
    surface.onpointermove=e=>{
      const x=coordinate(e);
      if(!anchor){move(x);return;}
      if(e.pointerId!==anchor.id)return;
      if(anchor.pan){
        const d=anchor.data,delta=(anchor.x-x)*(d.b-d.a)/d.w;
        zoom(d.a+delta,d.b+delta,true);
      }else{
        select.hidden=false;select.style.left=Math.min(x,anchor.x)+'px';select.style.width=Math.abs(anchor.x-x)+'px';
      }
    };
    function cancel(){anchor=null;select.hidden=true;hide();}
    surface.onpointerleave=hide;surface.onpointercancel=cancel;surface.onlostpointercapture=cancel;
    surface.onpointerup=e=>{
      if(!anchor||anchor.id!==e.pointerId)return;
      const {x,data,pan}=anchor,y=coordinate(e);
      cancel();if(pan)return;
      if(Math.abs(x-y)<4){
        clearTimeout(click);
        click=setTimeout(()=>inspect(locate(y,data)),210);
      }else zoom(locate(Math.min(x,y),data),locate(Math.max(x,y),data));
    };
    surface.ondblclick=()=>{clearTimeout(click);zoom();};
    surface.onkeydown=e=>{
      if(e.key==='Home')zoom();
      else if(e.key==='+'||e.key==='=')around(.6);
      else if(e.key==='-')around(1.6);
      else return;
      e.preventDefault();e.stopPropagation();
    };
    const resize=new ResizeObserver(schedule);resize.observe(wrap);schedule();
    return {schedule,around,zoom,windowOf,dispose(){alive=false;strip=null;tiles.clear();resize.disconnect();clearTimeout(click);clearTimeout(settle);if(scheduled)scheduled.view.cancelAnimationFrame(scheduled.id);}};
  }
  SF.spectralChart={chart,format,hz,db,bin,extent,constrain,colors};
})(window.SF);
