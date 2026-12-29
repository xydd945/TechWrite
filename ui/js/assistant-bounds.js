// Geometry of the assistant in the owning window. Prefer the side that
// already contains the conversation while there is room on that side.
(function(root){
  'use strict';
  const clamp=(v,a,b)=>Math.max(a,Math.min(Math.max(a,b),v));
  const limits=(w,h)=>{
    const margin=Math.min(10,w/10,h/10),top=Math.min(h/6,Math.max(margin,45));
    const right=w-margin,bottom=h-Math.min(h/8,32);
    return {margin,top,right,bottom,minW:Math.min(336,right-margin),minH:Math.min(285,bottom-top)};
  };
  function fit(w,h,rect){
    const b=limits(w,h),width=clamp(rect.width,b.minW,b.right-b.margin),height=clamp(rect.height,b.minH,b.bottom-b.top);
    return {left:clamp(rect.left,b.margin,b.right-width),top:clamp(rect.top,b.top,b.bottom-height),width,height};
  }
  function attach(w,h,orb,size,preference){
    const limitsBox=limits(w,h),gap=9;
    const {width,height}=fit(w,h,{left:0,top:0,...size});
    const leftSpace=orb.left-gap-limitsBox.margin,rightSpace=limitsBox.right-orb.left-orb.width-gap;
    const aboveSpace=orb.top-gap-limitsBox.top,belowSpace=limitsBox.bottom-orb.top-orb.height-gap;
    const free={left:leftSpace-width,right:rightSpace-width,above:aboveSpace-height,below:belowSpace-height};
    const natural=leftSpace>=rightSpace?'left':'right';
    let side=preference?.side;
    if(!side||!(free[side]>=0)){
      const bestVertical=aboveSpace>belowSpace?'above':'below';
      side=free[natural]>=0?natural:free[bestVertical]>=0?bestVertical:
        Math.max(leftSpace,rightSpace)>=limitsBox.minW?natural:bestVertical;
    }
    const onSide=side==='left'||side==='right';
    const cw=onSide?Math.min(width,Math.max(limitsBox.minW,Math.max(leftSpace,rightSpace))):width;
    const ch=onSide?height:Math.min(height,Math.max(limitsBox.minH,Math.max(aboveSpace,belowSpace)));
    const dx=preference?.dx||0,dy=preference?.dy||0;
    // Map the avatar's travel to the free travel of the larger dialog.
    // Centering and clamping leaves a dead zone near either screen edge.
    const along=(position,extent,screen,start,end,size)=>{
      const fraction=clamp(position/Math.max(1,screen-extent),0,1);
      return start+fraction*Math.max(0,end-start-size);
    };
    const x=side==='left'?orb.left-cw-gap:side==='right'?orb.left+orb.width+gap:
      along(orb.left,orb.width,w,limitsBox.margin,limitsBox.right,cw);
    const y=side==='above'?orb.top-ch-gap:side==='below'?orb.top+orb.height+gap:
      along(orb.top,orb.height,h,limitsBox.top,limitsBox.bottom,ch);
    const placed=fit(w,h,{left:x+(preference?.side===side?dx:0),top:y+dy,width:cw,height:ch});
    // Manual header drags may change the gap, but auto placement should
    // not cover the avatar on a monitor where both fit.
    if(placed.left<orb.left+orb.width&&placed.left+cw>orb.left&&
       placed.top<orb.top+orb.height&&placed.top+ch>orb.top){
      return {...fit(w,h,{left:x,top:y,width:cw,height:ch}),side};
    }
    return {...placed,side};
  }
  function resize(w,h,rect,edge,dx,dy){
    const b=limits(w,h);
    let {left,top}=rect,right=left+rect.width,bottom=top+rect.height;
    if(edge.includes('w'))left=clamp(left+dx,b.margin,right-b.minW);
    if(edge.includes('e'))right=clamp(right+dx,left+b.minW,b.right);
    if(edge.includes('n'))top=clamp(top+dy,b.top,bottom-b.minH);
    if(edge.includes('s'))bottom=clamp(bottom+dy,top+b.minH,b.bottom);
    return {left,top,width:right-left,height:bottom-top};
  }
  const api={limits,fit,attach,resize};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SF.assistantBounds=api;
})(globalThis);
