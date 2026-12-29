/* Local Evolink v1 rig for the supplied Lumi (New). The HTML is not hosted
   or evaluated. The WebP layers and landmarks live in assets/assistant/lumi.json.
   Transform the static grids in the vertex shader, including the eye mask. */
(function(SF){
  'use strict';
  const vertex=`
    precision highp float;
    attribute vec2 aUV;
    uniform vec2 size, pivot, center, radius, neck;
    uniform vec4 crop,eyeL,eyeR,white,mouth,openMouth;
    uniform vec4 head,body,hair,face;
    uniform vec2 gaze;
    uniform float role,depth,time;
    varying vec2 uv,maskUV,rest;
    varying float alpha;
    float sat(float x){return clamp(x,0.0,1.0);}
    void main(){
      uv=aUV;
      rest=crop.xy+aUV*crop.zw;
      vec2 p=rest;
      alpha=1.0;
      maskUV=(p-white.xy)/white.zw;
      if(role==1.0){
        float f=sat((size.y-p.y)/(size.y-body.w));
        p.x+=size.x*f*(body.x*0.014*f+body.y*0.01);
        p.y+=neck.y+body.z*size.y*0.0045*(1.0-f);
        float dx=p.x-size.x*0.5;
        p.x+=dx*f*(body.z*0.0035+body.y*0.035*sign(dx)*sat(abs(dx)/(size.x*0.12)));
      }else{
        if(role==0.0 || role==9.0){
          float w=pow(sat((p.y-hair.x)/max(1.0,hair.y)),1.4);
          float gust=head.w;
          float wave=sin(time*(1.7+gust*3.2)+p.y*(0.012+gust*0.01)+crop.x*0.1)*(0.03+gust*0.07)*w;
          p.x+=(hair.z+wave)*w*hair.y*(role==0.0?0.16:0.2);
          p.y+=(-abs(hair.z)*0.02+hair.w*0.04)*w*hair.y;
        }else if(role==3.0 || role==4.0){
          vec4 eye=p.x<center.x?eyeL:eyeR;
          if(role==4.0)p+=vec2(gaze.x*eye.z*0.18,-gaze.y*eye.w*0.16);
          float lid=eye.y+eye.w*0.62;
          p.y=lid+(p.y-lid)*(0.06+0.94*face.x);
          alpha=smoothstep(0.06,0.18,face.x);
        }else if(role==5.0){
          alpha=1.0-smoothstep(0.08,0.20,face.x);
        }else if(role==6.0){
          p.y-=face.w*eyeL.w*0.38;
        }else if(role==7.0){
          float u=(p.x-mouth.x-mouth.z*0.5)/(mouth.z*0.5);
          p.y-=face.z*mouth.z*0.07*(u*u-0.35);
          alpha=1.0-smoothstep(0.06,0.25,face.y);
        }else if(role==8.0){
          vec2 anchor=openMouth.xy+openMouth.zw*vec2(0.5,0.25);
          p=anchor+(p-anchor)*vec2(0.82+0.18*face.y,0.25+0.75*face.y);
          alpha=smoothstep(0.04,0.20,face.y);
        }
        vec2 uvHead=(p-center)/radius;
        p+=head.xy*radius*vec2(0.1+0.2*depth,-0.07-0.13*depth)/(1.0+0.45*dot(uvHead,uvHead));
        float hang=(role==0.0||role==9.0)?1.0-0.85*sat((p.y-pivot.y+radius.y*0.6)/(size.y*0.22)):1.0;
        float a=radians(head.z)*hang;
        p=pivot+mat2(cos(a),sin(a),-sin(a),cos(a))*(p-pivot)+neck;
      }
      gl_Position=vec4(2.0*p.x/size.x-1.0,1.0-2.0*p.y/size.y,0.0,1.0);
    }
  `;
  const fragment=`
    precision highp float;
    uniform sampler2D layer,mask;
    uniform vec4 cheeks;
    uniform float isIris,blush,fade;
    varying vec2 uv,maskUV,rest;
    varying float alpha;
    void main(){
      vec4 c=texture2D(layer,uv);
      if(isIris>0.5){
        if(any(lessThan(maskUV,vec2(0.0)))||any(greaterThan(maskUV,vec2(1.0))))discard;
        vec4 m=texture2D(mask,maskUV);
        float l=dot(m.rgb/max(m.a,0.001),vec3(0.299,0.587,0.114));
        c*=clamp((m.a-0.08)/0.28,0.0,1.0)*clamp((l-0.34)/0.24,0.0,1.0);
      }
      if(blush>0.0){
        float d=min(distance(rest,cheeks.xy),distance(rest,cheeks.zw))/65.0;
        c.rgb=mix(c.rgb,vec3(1.0,0.42,0.5)*c.a,exp(-d*d*2.2)*blush*0.42);
      }
      gl_FragColor=c*alpha*fade;
    }
  `;
  const roles=['back_hair','body','head_base','eye_white','iris','eyes_closed','brows','mouth_closed','mouth_open','front_hair'];
  const depths=[-.5,0,0,.55,.62,.55,.58,.5,.5,.35];
  let assets;
  function readLayers(){
    return assets??=fetch('assets/assistant/lumi.json',{credentials:'omit'}).then(async response=>{
      if(!response.ok)throw Error('Lumi 数据不可用');
      const model=await response.json();
      if(model.schema!=='evolink-live2d/v1'||!roles.every(r=>model.parts.some(p=>p.role===r)))throw Error('Lumi 图层不完整');
      const images=await Promise.all(model.parts.sort((a,b)=>a.z-b.z).map(async part=>{
        if(!part.src.startsWith('data:image/webp;base64,'))throw Error('无效的内置贴图');
        const img=new Image();img.src=part.src;await img.decode();
        if(img.naturalWidth!==part.crop.w||img.naturalHeight!==part.crop.h)throw Error('贴图尺寸不匹配');
        return {...part,img,index:roles.indexOf(part.role)};
      }));
      return {...model,parts:images};
    }).catch(error=>{assets=null;throw error});
  }
  function createRenderer(canvas,model){
    const attributes={alpha:true,premultipliedAlpha:true,antialias:true};
    const gl=canvas.getContext('webgl2',attributes)||canvas.getContext('webgl',attributes);
    if(!gl){
      const flat=canvas.getContext('2d');
      if(!flat)throw Error('画布不可用');
      return {still:true,dispose(){},draw(){
        flat.setTransform(canvas.width/model.width,0,0,canvas.height/model.height,0,0);
        flat.clearRect(0,0,model.width,model.height);
        for(const layer of model.parts){
          if(layer.role==='eyes_closed'||layer.role==='mouth_open')continue;
          const {x,y,w,h}=layer.crop;
          flat.drawImage(layer.img,x,y,w,h);
        }
      }};
    }
    const program=gl.createProgram();
    for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    const uni={};
    for(const key of ['size','center','pivot','radius','neck','eyeL','eyeR','mouth','openMouth','white','head','body','gaze','hair','time','face','role','depth','crop','cheeks','isIris','blush','layer','mask','fade'])
      uni[key]=gl.getUniformLocation(program,key);
    const cols=24,rows=32,uv=[],tri=[];
    for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
      uv.push(x/cols,y/rows);
      if(y===rows||x===cols)continue;
      const a=y*(cols+1)+x,b=a+cols+1;
      tri.push(a,b,a+1,a+1,b,b+1);
    }
    const grid=gl.createBuffer(),indices=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,grid);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(uv),gl.STATIC_DRAW);
    const attr=gl.getAttribLocation(program,'aUV');
    gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(tri),gl.STATIC_DRAW);
    const textures=model.parts.map(part=>{
      const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,part.img);
      const mip=!!gl.texStorage2D;
      if(mip)gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mip?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      return tex;
    });
    const L=model.landmarks,W=model.width,H=model.height;
    const rect=(key,r)=>gl.uniform4f(uni[key],r.x,r.y,r.w,r.h);
    gl.uniform2f(uni.size,W,H);gl.uniform2f(uni.pivot,L.headPivot.x,L.headPivot.y);
    gl.uniform2f(uni.center,L.headCenter.x,L.headCenter.y);gl.uniform2f(uni.radius,L.face.rx,L.face.ry);
    gl.uniform4f(uni.cheeks,L.eyeL.x+L.eyeL.w/2,L.eyeL.y+L.eyeL.h*1.75,L.eyeR.x+L.eyeR.w/2,L.eyeR.y+L.eyeR.h*1.75);
    rect('eyeL',L.eyeL);rect('eyeR',L.eyeR);rect('mouth',L.mouth);rect('openMouth',L.mouthOpen);
    const eye=model.parts.findIndex(p=>p.role==='eye_white');
    rect('white',model.parts[eye].crop);
    gl.uniform1i(uni.layer,0);gl.uniform1i(uni.mask,1);
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,textures[eye]);gl.activeTexture(gl.TEXTURE0);
    const roots=[L.headCenter.y-L.face.ry*.2,L.frontHair.y+L.head.h*.32];
    function draw(p){
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uni.time,p.time);
      gl.uniform2f(uni.neck,p.bx*W*.014+p.bz*W*.01,-p.breath*H*.0045+p.hop.x);
      gl.uniform4f(uni.head,p.ax,p.ay,p.az,p.gust);
      gl.uniform4f(uni.body,p.bx,p.bz,p.breath,L.neckY-L.head.h*.06);
      gl.uniform4f(uni.face,p.eye,p.mouth,p.smile,p.brow);
      gl.uniform2f(uni.gaze,p.lookX,p.lookY);
      function paint(part,i,fade=1){
        const role=part.index;
        gl.uniform1f(uni.role,role);gl.uniform1f(uni.depth,depths[role]);
        gl.uniform1f(uni.fade,fade);gl.uniform1f(uni.isIris,role===4?1:0);
        gl.uniform1f(uni.blush,role===2?p.blush:0);
        if(role===0||role===9){
          const root=roots[role===0?0:1];
          gl.uniform4f(uni.hair,root,part.crop.y+part.crop.h-root,role===0?p.back.x:p.front.x,p.vertical.x);
        }
        rect('crop',part.crop);
        gl.bindTexture(gl.TEXTURE_2D,textures[i]);
        gl.drawElements(gl.TRIANGLES,tri.length,gl.UNSIGNED_SHORT,0);
      }
      model.parts.forEach((part,i)=>paint(part,i));
      const brows=model.parts.findIndex(p=>p.role==='brows');
      paint(model.parts[brows],brows,.45);
    }
    return {draw,dispose(){
      gl.deleteProgram(program);gl.deleteBuffer(indices);gl.deleteBuffer(grid);
      for(const texture of textures)gl.deleteTexture(texture);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }};
  }
  const clamp=x=>Math.max(-1,Math.min(1,x));
  const spring=(k,d)=>({x:0,v:0,k,d});
  function advance(s,target,dt,force=0){
    s.v+=(-s.k*(s.x-target)-s.d*s.v+force)*dt;
    s.x+=s.v*dt;
  }
  const durations={nod:1.5,tilt:2.4,breeze:5.5,hop:1.1};
  function pose(){
    return {time:0,eye:1,nextBlink:2,ax:0,ay:0,az:0,bx:0,bz:0,lookX:0,lookY:0,smile:.15,
      mouth:0,brow:0,blush:0,gust:0,breath:0,front:spring(46,5.5),back:spring(30,4.2),
      vertical:spring(60,7),hop:spring(120,9),motion:'',start:0};
  }
  function step(p,dt,look,state,amount){
    p.time+=dt;
    const t=p.time,u=(t-p.start)/(durations[p.motion]||1);
    if(u>=1)p.motion='';
    const strength=p.motion?Math.sin(Math.PI*u):0;
    const nod=p.motion==='nod'?Math.max(0,Math.sin(u*Math.PI*4))*(1-u*.45):0;
    const tilt=p.motion==='tilt'?Math.pow(strength,.7):0;
    p.gust=p.motion==='breeze'?1.35*Math.pow(strength,.8):0;
    const talk=state==='stream'||p.motion==='talk';
    const thoughtful=state==='thinking'||state==='task';
    const x=look?look.x:.3*Math.sin(.45*t),y=look?look.y:thoughtful?.55:.14*Math.sin(.33*t+1);
    const ax=p.ax,ay=p.ay,bx=p.bx;
    function follow(key,value,rate){p[key]+=(value-p[key])*(1-Math.exp(-rate*dt))}
    follow('ax',x*.9*amount,7);follow('ay',(y*.85-.6*nod)*amount,7);
    follow('az',((look?-3*x:3*Math.sin(t*.25))+13*tilt+2.5*p.gust+(thoughtful?-4:0))*amount,6);
    follow('lookX',clamp(1.1*x),16);follow('lookY',y*.9,16);
    follow('bx',x*.4*amount,4);follow('bz',x*.22*amount,4);
    follow('blush',p.motion==='hop'?.4*strength:state==='complete'?.42:0,4);
    follow('smile',p.motion==='hop'?.85:state==='error'?-.4:.2,8);
    follow('mouth',talk?Math.max(0,.36+.38*Math.sin(t*26)+.2*Math.sin(t*17)):0,24);
    follow('brow',thoughtful?.22:state==='error'?-.15:0,8);
    p.breath=(.5+.5*Math.sin(t*Math.PI*2/3.6))*amount;
    const blink=t-p.nextBlink;
    p.eye=blink<0?1:Math.min(1,Math.abs(blink-.08)/.08);
    if(blink>=.16)p.nextBlink=t+2.2+Math.random()*3.2;
    const horizontal=(-2.2*(p.ax-ax)-1.5*(p.bx-bx))/dt;
    const target=-(p.ax*.18+p.bx*.15+p.az/30+p.bz*.12);
    for(let i=0;i<4;i++){
      const h=dt/4;
      advance(p.front,target,h,horizontal+p.gust*10*(.65+.35*Math.sin(t*1.9)));
      advance(p.back,target,h,horizontal+p.gust*6.6*(.65+.35*Math.sin(t*1.9+1)));
      advance(p.vertical,0,h,-(p.ay-ay)*1.2/dt-p.hop.v*.04);
      advance(p.hop,0,h);
    }
  }
  function attach(button,changed){
    const ns='http://www.w3.org/2000/svg';
    const hit=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    hit.setAttribute('class','dw-live-hit lumi-hit');hit.setAttribute('viewBox','0 0 90 120');
    hit.setAttribute('aria-hidden','true');hit.append(path);
    if(!window.CanvasRenderingContext2D)return;
    const mask=document.createElement('canvas');
    mask.width=90;mask.height=120;
    const ctx=mask.getContext('2d',{willReadFrequently:true});
    const pixels=new Uint8Array(90*120);
    let model,canvas,renderer,frame=0,last=0,lastHit=0,look,pointer,enabled=false,pending=false,failed=false;
    let motion=1,width=180,height=240,current=pose();
    function sample(){
      ctx.clearRect(0,0,90,120);
      ctx.drawImage(canvas,0,0,90,120);
      const rgba=ctx.getImageData(0,0,90,120).data;
      for(let i=0;i<pixels.length;i++)pixels[i]=rgba[i*4+3]>20;
      const next=SF.liveAssistant.silhouette(pixels,90,120);
      if(next&&path.getAttribute('d')!==next)path.setAttribute('d',next);
    }
    function cancel(){
      cancelAnimationFrame(frame);frame=0;last=0;
    }
    function release(){
      cancel();look=pointer=null;
      canvas?.remove();hit.remove();
      renderer?.dispose();renderer=canvas=null;
    }
    function play(name){
      if(!enabled||!motion||!renderer)return;
      current.motion=name;current.start=current.time;
      if(name==='hop')current.hop.v=-model.height*.16;
    }
    function schedule(){
      if(!frame&&enabled&&renderer&&!document.hidden)frame=requestAnimationFrame(tick);
    }
    function tick(now){
      frame=0;
      if(!enabled||!renderer||document.hidden)return;
      if(pointer){
        const r=button.getBoundingClientRect();
        look={x:clamp((pointer.x-r.left-r.width*.5)/Math.max(1,r.width*1.6)),
          y:clamp((r.top+r.height*.31-pointer.y)/Math.max(1,r.height*1.2)),until:now+2400};
        pointer=null;
      }
      if(look&&now>look.until)look=null;
      const state=button.dataset.state;
      const busy=look||current.motion||state==='stream'||current.time>current.nextBlink-.1;
      const elapsed=now-last;
      if(last&&motion&&elapsed<(busy?15:31)){schedule();return}
      if(motion)step(current,Math.min(.05,Math.max(.001,elapsed/1000)),look,state,motion===2?1.25:1);
      last=now;
      const dpr=Math.min(2.5,devicePixelRatio||1);
      const w=Math.round(width*dpr),h=Math.round(height*dpr);
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;lastHit=0}
      renderer.draw(current);
      if(!lastHit||now-lastHit>=120||!motion){sample();lastHit=now}
      if(!canvas.isConnected&&path.hasAttribute('d')){
        button.append(canvas,hit);changed();
      }
      if(motion&&!renderer.still)schedule();
    }
    async function start(){
      pending=true;
      try{
        model=await readLayers();
        if(!enabled)return;
        canvas=document.createElement('canvas');
        canvas.className='lumi-model';canvas.setAttribute('aria-hidden','true');
        canvas.addEventListener('webglcontextlost',event=>{
          if(event.target!==canvas||!enabled)return;
          release();failed=true;changed();
        });
        renderer=createRenderer(canvas,model);
        canvas.dataset.renderer=renderer.still?'static':'webgl';
        current=pose();lastHit=0;path.removeAttribute('d');schedule();
      }catch(error){
        release();failed=true;changed();
        console.warn('Lumi unavailable',error);
      }finally{pending=false}
    }
    function update(show,level,w,h){
      if(!show){
        if(enabled)release();
        enabled=failed=false;return;
      }
      enabled=true;width=w;height=h;
      if(!level&&motion)current=pose();
      motion=level;
      if(!renderer&&!pending&&!failed)start();
      else schedule();
    }
    document.addEventListener('visibilitychange',()=>document.hidden?cancel():schedule());
    document.addEventListener('pointermove',event=>{
      if(!enabled||!motion||!canvas?.isConnected||event.buttons||event.pointerType==='touch')return;
      pointer={x:event.clientX,y:event.clientY};
    },{passive:true});
    return {update,play,ready:()=>!!canvas?.isConnected};
  }
  SF.lumi={attach,width:180,height:240};
})(window.SF);
