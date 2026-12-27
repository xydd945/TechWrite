/* An exact bin is read only when a marker is placed. During drag and
   wheel input the existing paths remain visible until a newer frame wins. */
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
  function chart(wrap,state,{inspect,changed,report}){
    const surface=el('canvas','freq-canvas'),indicator=el('div','freq-pointer');
    const select=el('div','freq-select'),hint=el('div','freq-hint');
    surface.tabIndex=0;surface.setAttribute('aria-label','频谱。滚轮缩放，拖动区域放大，Shift 拖动平移。单击添加游标，双击全览。');
    indicator.hidden=hint.hidden=select.hidden=true;wrap.append(surface,indicator,hint,select);
    let revision=0,loading=false,scheduled=0,alive=true,pointer,anchor=null,rendered,click=0;
    const current=()=>state.lines.find(r=>r.id===state.active)||state.lines.at(-1);
    const visible=()=>state.lines.filter(s=>!s.hidden);
    const windowOf=()=>state.zoom?constrain(state.lines,...state.zoom):extent(state.lines);
    function limits(){return {width:wrap.clientWidth,height:wrap.clientHeight};}
    function schedule(){
      ++revision;
      if(!scheduled&&!loading)scheduled=requestAnimationFrame(paint);
    }
    async function paint(){
      scheduled=0;
      const {width,height}=limits();if(!width||!height||!alive)return;
      const view=surface.ownerDocument.defaultView,ratio=view.devicePixelRatio||1;
      const left=width>440?56:42,right=17,top=30,bottom=30;
      const w=Math.max(1,width-left-right),h=Math.max(1,height-bottom-top);
      const [a,b]=windowOf(),typ=state.units,plan=revision;
      const traces=visible();
      loading=true;
      try{
        const data=await Promise.all(traces.map(async s=>{
          const range=SF.sampleData.visible(s.info,s.bins,a,b);
          if(!range)return {s,points:[]};
          return {s,points:await SF.spectralEngine.query(s.id,range[0],range[1],Math.min(65536,Math.ceil(w*ratio)))};
        }));
        if(plan!==revision||!alive)return;
        const get=key=>view.getComputedStyle(surface).getPropertyValue(key).trim();
        surface.width=Math.max(1,Math.round(width*ratio));surface.height=Math.max(1,Math.round(height*ratio));
        const ctx=surface.getContext('2d');ctx.scale(ratio,ratio);
        let maximum=0;
        for(const entry of data)for(let i=1;i<entry.points.length;i+=2)maximum=Math.max(maximum,entry.points[i]);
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
          ctx.strokeStyle=get('--line-soft');ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(left+w,y);ctx.stroke();
        }
        ctx.textAlign='left';ctx.fillText(logarithmic?'dB re 1':'幅值',8,12);
        const fstep=steps(b-a,Math.max(1,Math.floor(w/103)));
        ctx.textAlign='center';
        for(let i=0;i<100;i++){
          const f=(Math.ceil(a/fstep)+i)*fstep;if(f>b)break;
          const x=Math.round(X(f))+.5;
          ctx.strokeStyle=get('--line-soft');ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,h+top);ctx.stroke();
          ctx.fillText(hz(f,5),Math.max(36,Math.min(width-36,x)),height-13);
        }
        ctx.save();ctx.beginPath();ctx.rect(left,top,w,h);ctx.clip();
        for(const {s,points} of data){
          const opacity=s===current()?1:.67;
          ctx.beginPath();
          for(let i=0;i<points.length;i+=2){
            const x=X(bin(s,points[i])),y=Y(value(points[i+1]));
            if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
          }
          ctx.strokeStyle=s.color;ctx.globalAlpha=opacity;
          ctx.lineWidth=s===current()?1.35:1.05;ctx.lineJoin='round';ctx.stroke();
          if(points.length>=4&&s===current()){
            ctx.lineTo(X(bin(s,points.at(-2))),top+h);ctx.lineTo(X(bin(s,points[0])),top+h);ctx.closePath();
            const fill=ctx.createLinearGradient(0,top,0,h+top);
            fill.addColorStop(0,s.color+'45');fill.addColorStop(1,s.color+'03');ctx.fillStyle=fill;ctx.fill();
          }
          ctx.globalAlpha=1;
        }
        ctx.restore();
        const focused=current(),occupied=[];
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
        state.markers.forEach((m,i)=>mark(m.hz,'M'+(i+1),primary,0));
        if(focused&&!focused.hidden){
          if(focused.info.peak!=null)mark(bin(focused,focused.info.peak),'F₀',focused.color,1);
          if(state.harmonics)for(const [n,k] of focused.info.metrics.harmonicBins)mark(bin(focused,k),'H'+n,'#c58738',2);
        }
        rendered={a,b,X,left,w,width,height,focused,points:data.find(d=>d.s===focused)?.points||[]};
        if(pointer!=null)move(pointer);
      }catch(e){if(alive&&plan===revision)report(e);}
      finally{loading=false;if(plan!==revision&&alive)schedule();}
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
      hint.style.left=Math.max(4,Math.min(width-hint.offsetWidth-3,x+9))+'px';
    }
    function hide(){pointer=null;indicator.hidden=hint.hidden=true;}
    function zoom(low,high){
      state.zoom=low==null?null:constrain(state.lines,low,high);
      schedule();changed();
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
        zoom(a+dx,b+dx);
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
        zoom(d.a+delta,d.b+delta);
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
    return {schedule,around,zoom,windowOf,dispose(){alive=false;revision++;resize.disconnect();clearTimeout(click);cancelAnimationFrame(scheduled);}};
  }
  SF.spectralChart={chart,format,hz,db,bin,extent,constrain,colors};
})(window.SF);
