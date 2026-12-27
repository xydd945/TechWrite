/* Shared by the explorer, the editable canvas and both accelerated renderers. */
(function (root, create) {
  'use strict';
  if (typeof module==='object' && module.exports) module.exports=create();
  else root.SF.graphStyle=create();
})(globalThis,function () {
  'use strict';
  // Ray intersection in local screen pixels. t scales the original vector,
  // so the hit does not depend on the length of the link or on the DPI.
  function boundary(shape,hw,hh,r,dx,dy) {
    if (!dx && !dy) dx=1;
    const x=Math.abs(dx), y=Math.abs(dy);
    let t;
    if (shape==='diamond') t=1/(x/hw+y/hh);
    else if (shape==='circle') t=1/Math.sqrt((x/hw)**2+(y/hh)**2);
    else if (shape==='triangle') t=1/Math.max(dy/hh,2*x/hw-dy/hh);
    else {
      t=1/Math.max(x/hw,y/hh);
      const cx=hw-r,cy=hh-r;
      if (r>0 && x*t>cx && y*t>cy) {
        // Far intersection of the ray and the rounded corner's circle.
        const d=x*x+y*y,cross=x*cy-y*cx;
        t=(x*cx+y*cy+Math.sqrt(Math.max(0,r*r*d-cross*cross)))/d;
      }
    }
    return {x:dx*t,y:dy*t};
  }

  function port(ctx,x,y,r,stroke,paper) {
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fillStyle=paper;
    ctx.fill();
    ctx.lineWidth=Math.max(1,r*.53);
    ctx.strokeStyle=stroke;
    ctx.stroke();
  }
  function arrow(ctx,x,y,angle,size) {
    if (ctx.arrow) {ctx.arrow(x,y,angle,size);return;}
    ctx.fillStyle=ctx.strokeStyle;
    const dx=Math.cos(angle)*size,dy=Math.sin(angle)*size;
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.lineTo(x-dx+dy*.42,y-dy-dx*.42);
    ctx.lineTo(x-dx-dy*.42,y-dy+dx*.42);
    ctx.closePath();
    ctx.fill();
  }
  // A mark has a 24-unit square. The document and stack symbols use
  // strokes so there is no dependency on the OS emoji font.
  function mark(ctx,x,y,size,code,tone) {
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(size/24,size/24);
    ctx.fillStyle=tone;
    ctx.beginPath();
    ctx.roundRect(-12,-12,24,24,6.5);
    const alpha=ctx.globalAlpha;
    ctx.globalAlpha=alpha*.15;
    ctx.fill();
    ctx.globalAlpha=alpha;
    ctx.strokeStyle=tone;
    ctx.lineCap='round';
    ctx.lineJoin='round';
    ctx.lineWidth=1.55;
    if (code==='doc' || code==='stack') {
      ctx.beginPath();
      if (code==='doc') {
        ctx.moveTo(-5,-6.5);ctx.lineTo(1,-6.5);ctx.lineTo(5,-2.5);ctx.lineTo(5,6.5);ctx.lineTo(-5,6.5);ctx.closePath();
        ctx.moveTo(1,-6);ctx.lineTo(1,-2.5);ctx.lineTo(4.5,-2.5);
        ctx.moveTo(-2,0);ctx.lineTo(1,0);ctx.moveTo(-2,3);ctx.lineTo(2,3);
      } else {
        ctx.moveTo(-7,-3);ctx.lineTo(0,-6.5);ctx.lineTo(7,-3);ctx.lineTo(0,.5);ctx.closePath();
        for(const y of [.5,4]){ctx.moveTo(-7,y);ctx.lineTo(0,y+3.5);ctx.lineTo(7,y);}
      }
      ctx.stroke();
    } else {
      ctx.font='700 '+(code.length>2?9:11)+'px "Cascadia Mono",Consolas,monospace';
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.fillText(code,0,.4,19);
    }
    ctx.restore();
  }
  return {boundary,port,arrow,mark};
});
