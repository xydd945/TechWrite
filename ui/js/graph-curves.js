/* Single instanced draw per frame. Each instance is one sub-pixel-accurate
   line segment, regardless of dash count. Only the visible curve hull is split. */
(function(root,factory) {
  'use strict';
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.SF.graphCurves=factory();
})(globalThis,function(){
  'use strict';
  const vertex=`#version 300 es
    precision highp float;
    layout(location=0) in vec4 ends;
    layout(location=1) in vec4 stroke;
    layout(location=2) in vec4 ink;
    uniform vec2 size;
    uniform float pixel;
    out vec2 point;
    flat out vec4 color;
    flat out vec4 params;
    flat out float extent;
    const vec2 corners[6]=vec2[6](
      vec2(0.,-1.),vec2(1.,-1.),vec2(0.,1.),
      vec2(0.,1.),vec2(1.,-1.),vec2(1.,1.)
    );
    void main() {
      vec2 corner=corners[gl_VertexID];
      vec2 line=ends.zw-ends.xy;
      float span=max(length(line),.0001);
      vec2 axis=line/span;
      float pad=abs(stroke.x)+pixel;
      point=vec2(mix(-pad,span+pad,corner.x),corner.y*pad);
      vec2 xy=ends.xy+mat2(axis,vec2(-axis.y,axis.x))*point;
      gl_Position=vec4(xy/size*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
      params=stroke;
      color=ink;
      extent=span;
    }`;
  const fragment=`#version 300 es
    precision highp float;
    uniform float pixel;
    in vec2 point;
    flat in vec4 color;
    flat in vec4 params;
    flat in float extent;
    out vec4 result;
    void main() {
      float sdf;
      float r=params.x;
      if(r<0.) {
        // The start of an arrow instance is the tip.
        float slope=-r/extent;
        sdf=max((abs(point.y)-point.x*slope)*inversesqrt(1.+slope*slope),point.x-extent);
      } else {
        float t=clamp(point.x,0.,extent);
        float endDist=abs(t-point.x);
        if(params.z>0.) {
          float phase=mod(t+params.w,params.y+params.z);
          float gap=min(phase-params.y,params.y+params.z-phase);
          endDist+=max(gap,0.);
        }
        sdf=length(vec2(point.y,endDist))-r;
      }
      float coverage=clamp(.5-sdf/pixel,0.,1.);
      // A narrow stroke cannot cover more than its width in one pixel.
      if(r>0.) coverage=min(coverage,2.*r/pixel);
      float alpha=coverage*color.a;
      result=vec4(color.rgb*alpha,alpha);
    }`;
  const glyphVertex=`#version 300 es
    precision highp float;
    layout(location=0) in vec4 box;
    layout(location=1) in vec4 style;
    layout(location=2) in vec4 edge;
    layout(location=3) in vec4 inside;
    uniform vec2 size;
    uniform float pixel;
    out vec2 pt;
    flat out vec2 halfSize;
    flat out vec4 stroke;
    flat out vec4 ink;
    flat out vec4 bg;
    const vec2 corners[6]=vec2[6](
      vec2(-1.,-1.),vec2(1.,-1.),vec2(-1.,1.),
      vec2(-1.,1.),vec2(1.,-1.),vec2(1.,1.)
    );
    void main(){
      halfSize=box.zw;
      pt=corners[gl_VertexID]*(halfSize+.5*style.y+pixel);
      gl_Position=vec4((box.xy+pt)/size*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
      stroke=style;ink=edge;bg=inside;
    }`;
  const glyphFragment=`#version 300 es
    precision highp float;
    uniform float pixel;
    in vec2 pt;
    flat in vec2 halfSize;
    flat in vec4 stroke;
    flat in vec4 ink;
    flat in vec4 bg;
    out vec4 result;
    float rounded(vec2 p,vec2 halfExtent,float radius){
      vec2 q=abs(p)-halfExtent+radius;
      return length(max(q,0.))+min(max(q.x,q.y),0.)-radius;
    }
    void main(){
      float d;
      if(stroke.w<.5) {
        d=rounded(pt,halfSize,min(stroke.x,min(halfSize.x,halfSize.y)));
      } else if(stroke.w<1.5) {
        d=length(pt)-halfSize.x;
      } else if(stroke.w<2.5) {
        d=(abs(pt.x)+abs(pt.y)-halfSize.x)*.70710678;
      } else {
        vec2 axis=normalize(vec2(2.*halfSize.y,-halfSize.x));
        d=max(pt.y-halfSize.y,dot(vec2(abs(pt.x),pt.y+halfSize.y),axis));
      }
      float border=stroke.y*.5;
      float alpha=clamp(.5+(border-d)/pixel,0.,1.);
      float strength=border>0.?ink.a*clamp(.5+(d+border)/pixel,0.,1.):0.;
      if(stroke.z>0.) {
        float scale=halfSize.y/18.;
        vec2 center=vec2(3.*scale-halfSize.x+.5*stroke.z,0.);
        float bar=rounded(pt-center,vec2(.5*stroke.z,halfSize.y-4.*scale),min(1.5*scale,stroke.z*.5));
        strength=max(strength,clamp(.5-bar/pixel,0.,1.));
      }
      alpha*=bg.a;
      result=vec4(mix(bg.rgb,ink.rgb,strength)*alpha,alpha);
    }`;
  class Glyphs {
    constructor(gl){
      this.gl=gl;
      const p=program(gl,glyphVertex,glyphFragment);
      this.program=p;
      this.size=gl.getUniformLocation(p,'size');this.pixel=gl.getUniformLocation(p,'pixel');
      this.target=gl.createBuffer();
      this.vao=gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.target);
      for(let i=0;i<4;i++){
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i,4,gl.FLOAT,false,64,i*16);
        gl.vertexAttribDivisor(i,1);
      }
      gl.bindVertexArray(null);
      this.data=new Float32Array(1024*16);
    }
    reserve(size) {
      if(size*16>this.data.length) this.data=new Float32Array(size*32);
      this.count=0;
    }
    add(rect,style,shape,s,color,fill,opacity,border,dim){
      const i=this.count++*16,a=this.data;
      a[i]=rect.x;a[i+1]=rect.y;a[i+2]=rect.w*.5;a[i+3]=rect.h*.5;
      a[i+4]=style.radius*s;a[i+5]=border;a[i+6]=shape==='rect'?style.bar*s:0;
      a[i+7]=shape==='rect'?0:shape==='circle'?1:shape==='diamond'?2:3;
      a[i+8]=color[0];a[i+9]=color[1];a[i+10]=color[2];a[i+11]=opacity;
      a[i+12]=fill[0];a[i+13]=fill[1];a[i+14]=fill[2];a[i+15]=dim;
    }
    render(parent,dpr) {
      if(!this.count)return;
      const gl=this.gl;
      gl.useProgram(this.program);
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.target);
      gl.uniform2f(this.size,parent.w,parent.h);gl.uniform1f(this.pixel,1/dpr);
      gl.bufferData(gl.ARRAY_BUFFER,this.data,gl.STREAM_DRAW,0,this.count*16);
      gl.drawArraysInstanced(gl.TRIANGLES,0,6,this.count);
      gl.bindVertexArray(null);
      gl.useProgram(parent.program);
      gl.bindBuffer(gl.ARRAY_BUFFER,parent.target);
    }
  }
  function compile(gl,kind,text) {
    const shader=gl.createShader(kind);
    gl.shaderSource(shader,text);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) {
      const error=gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw Error(error);
    }
    return shader;
  }
  function program(gl,vert=vertex,frag=fragment) {
    const vs=compile(gl,gl.VERTEX_SHADER,vert);
    const fs=compile(gl,gl.FRAGMENT_SHADER,frag);
    const p=gl.createProgram();
    gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);
    gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    return p;
  }
  class Segments {
    constructor(parse) {
      this.parse=parse;
      this.cache=new Map();
      this.data=new Float32Array(4096*12);
      this.count=0;
    }
    color(key) {
      let c=this.cache.get(key);
      if (!c) {
        const {color,alpha}=this.parse(key,0x517490,1);
        c=[(color>>16&255)/255,(color>>8&255)/255,(color&255)/255,alpha];
        if (this.cache.size>512) this.cache.clear();
        this.cache.set(key,c);
      }
      return c;
    }
    reset(width,height,ratio) {
      this.w=width;this.h=height;this.count=0;
      this.errorSq=(.18/ratio)**2;
    }
    segment(ax,ay,bx,by,r,d,g,p,c) {
      const i=this.count++*12;
      if(i===this.data.length) {
        const bigger=new Float32Array(i*2);
        bigger.set(this.data);this.data=bigger;
      }
      const a=this.data;
      a[i]=ax;a[i+1]=ay;a[i+2]=bx;a[i+3]=by;
      a[i+4]=r;a[i+5]=d;a[i+6]=g;a[i+7]=p;
      a[i+8]=c[0];a[i+9]=c[1];a[i+10]=c[2];a[i+11]=c[3]*this.globalAlpha;
    }
    save(){}
    restore(){}
    setLineDash(pattern) { this.dash=pattern[0]||0;this.gap=pattern[1]||0; }
    arrow(x,y,a) {
      if(x< -10 || x>this.w+10 || y< -10 || y>this.h+10) return;
      const length=8*Math.cos(.42);
      this.segment(x,y,x-Math.cos(a)*length,y-Math.sin(a)*length,-8*Math.sin(.42),0,0,0,this.color(this.strokeStyle));
    }
    curve(ax,ay,bx,by,cx,cy,dx,dy) {
      this.phase=0;
      this.ink=this.color(this.strokeStyle);
      const old=this.count;
      this.visit(ax,ay,bx,by,cx,cy,dx,dy,0);
      return this.count!==old;
    }
    visit(ax,ay,bx,by,cx,cy,dx,dy,depth) {
      const x=dx-ax,y=dy-ay;
      const len=x*x+y*y;
      const left=Math.min(ax,bx,cx,dx),right=Math.max(ax,bx,cx,dx);
      const top=Math.min(ay,by,cy,dy),bottom=Math.max(ay,by,cy,dy);
      if(left>this.w+16 || top>this.h+16 || right< -16 || bottom< -16) {
        // Skip offscreen runs without resetting the dash phase.
        if(this.gap) this.phase+=.5*(Math.sqrt(len)+Math.hypot(bx-ax,by-ay)+Math.hypot(cx-bx,cy-by)+Math.hypot(dx-cx,dy-cy));
        return;
      }
      const one=Math.abs((bx-ax)*y-(by-ay)*x);
      const two=Math.abs((cx-ax)*y-(cy-ay)*x);
      const ab=(bx-ax)*x+(by-ay)*y,cd=(dx-cx)*x+(dy-cy)*y;
      const straight=len>0 && ab>=0 && cd>=0 && ab<=len && cd<=len &&
        Math.max(one*one,two*two)<=len*this.errorSq;
      if(depth>24 || (right-left<.01 && bottom-top<.01) ||
          (straight && Math.max(right-left,bottom-top)<4096)) {
        if(len<1e-9) return;
        this.segment(ax,ay,dx,dy,this.lineWidth*.5,this.dash,this.gap,
          this.gap?this.phase%(this.dash+this.gap):0,this.ink);
        this.phase+=Math.sqrt(len);
        return;
      }
      const x0=(ax+bx)*.5,y0=(ay+by)*.5,x1=(bx+cx)*.5,y1=(by+cy)*.5;
      const x2=(cx+dx)*.5,y2=(cy+dy)*.5,x3=(x0+x1)*.5,y3=(y0+y1)*.5;
      const x4=(x1+x2)*.5,y4=(y1+y2)*.5,x5=(x3+x4)*.5,y5=(y3+y4)*.5;
      this.visit(ax,ay,x0,y0,x3,y3,x5,y5,depth+1);
      this.visit(x5,y5,x4,y4,x2,y2,dx,dy,depth+1);
    }
  }
  class Batch extends Segments {
    constructor(canvas,parse,redraw) {
      super(parse);
      this.canvas=canvas;
      this.gl=canvas.getContext('webgl2',{alpha:false,depth:false,stencil:false,antialias:false,preserveDrawingBuffer:false});
      if(!this.gl) throw Error('WebGL2 unavailable');
      this.init();
      canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.lost=true;redraw();});
      canvas.addEventListener('webglcontextrestored',()=>{this.init();this.lost=false;redraw();});
    }
    init() {
      const gl=this.gl, p=program(gl);
      this.glyphs=new Glyphs(gl);
      gl.useProgram(p);
      this.program=p;
      this.size=gl.getUniformLocation(p,'size');this.pixel=gl.getUniformLocation(p,'pixel');
      this.target=gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER,this.target);
      for(let i=0;i<3;i++){
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i,4,gl.FLOAT,false,48,i*16);
        gl.vertexAttribDivisor(i,1);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    }
    begin(w,h,dpr,background) {
      this.reset(w,h,dpr);
      const gl=this.gl, cw=Math.round(w*dpr),ch=Math.round(h*dpr);
      if(this.canvas.width!==cw || this.canvas.height!==ch) {
        this.canvas.width=cw;this.canvas.height=ch;
      }
      gl.viewport(0,0,cw,ch);
      const bg=this.color(background);
      gl.clearColor(bg[0],bg[1],bg[2],1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(this.size,w,h);gl.uniform1f(this.pixel,1/dpr);
    }
    end() {
      if(!this.count) return;
      const gl=this.gl;
      gl.bufferData(gl.ARRAY_BUFFER,this.data,gl.STREAM_DRAW,0,this.count*12);
      gl.drawArraysInstanced(gl.TRIANGLES,0,6,this.count);
    }
    release() {
      if(this.lost) return;
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER,this.glyphs.target);
      this.gl.bufferData(this.gl.ARRAY_BUFFER,64,this.gl.STREAM_DRAW);
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER,this.target);
      this.gl.bufferData(this.gl.ARRAY_BUFFER,48,this.gl.STREAM_DRAW);
      this.glyphs.data=new Float32Array(1024*16);
      this.data=new Float32Array(4096*12);
      this.canvas.width=1;this.canvas.height=1;
      this.count=0;
    }
  }
  return {Batch,Segments};
});
