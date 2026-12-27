/* Native coordinates are physical and may be negative. Saved sizes are
   monitor-independent, positions are ratios of remaining usable travel. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF ||= {}).screenLayout=api;
})(globalThis,function(){
  'use strict';
  const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
  const finite=(x,d)=>Number.isFinite(x)?x:d;
  function monitors(desktop){
    return (desktop.screens||[]).map((m,i)=>{
      const work=m.workArea||m.work_area||m;
      return {id:m.name||'screen-'+i,order:i+1,scale:clamp(finite(m.scaleFactor??m.scale_factor,1),.25,8),
        x:work.position.x,y:work.position.y,width:work.size.width,height:work.size.height,
        primary:m.name===desktop.primary};
    }).filter(s=>s.width>0&&s.height>0);
  }
  function overlap(a,b){
    return Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*
      Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
  }
  function screen(screens,rect){
    let best=screens.find(s=>s.primary)||screens[0],area=0;
    for(const s of screens){
      const n=overlap(s,rect);if(n>area){best=s;area=n;}
    }
    return best;
  }
  function snapshot(rect,s,previous={}){
    if(!s||rect.minimized)return previous;
    if(rect.maximized)return {...previous,display:s.id,maximized:true};
    return {display:s.id,width:rect.width/s.scale,height:rect.height/s.scale,
      left:clamp((rect.x-s.x)/Math.max(1,s.width-rect.width),0,1),
      top:clamp((rect.y-s.y)/Math.max(1,s.height-rect.height),0,1),maximized:false};
  }
  function fit(s,record={},point,stagger=0){
    if(!s)throw Error('未找到可用的显示器');
    const w=Math.min(s.width,Math.round(Math.max(320,finite(record.width,880))*s.scale));
    const h=Math.min(s.height,Math.round(Math.max(255,finite(record.height,640))*s.scale));
    const x=s.x+(s.width-w)*clamp(finite(record.left,.5),0,1);
    const y=s.y+(s.height-h)*clamp(finite(record.top,.4),0,1);
    const delta=stagger*26*s.scale;
    return {x:Math.round(clamp(point?point.x-w/2:x+delta,s.x,s.x+s.width-w)),
      y:Math.round(clamp(point?point.y-24*s.scale:y+delta,s.y,s.y+s.height-h)),width:w,height:h};
  }
  function destination(desktop,record={},point,requested){
    const all=monitors(desktop);
    if(!all.length)throw Error('未找到可用的显示器');
    return all.find(s=>s.id===requested)||(point&&screen(all,{x:point.x,y:point.y,width:1,height:1}))||
      all.find(s=>s.id===record.display)||all.find(s=>s.id===desktop.main?.monitor)||screen(all,desktop.main||all[0]);
  }
  function reachable(rect,screens){
    if(rect.minimized)return true;
    return screens.some(s=>{
      const grab={...rect,y:rect.y+Math.round(9*s.scale),height:Math.round(22*s.scale)};
      return overlap(grab,s)>=Math.min(rect.width,145*s.scale)*Math.min(grab.height,14*s.scale);
    });
  }
  return {monitors,screen,fit,reachable,destination,snapshot,overlap};
});
