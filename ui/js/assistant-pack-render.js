/* Runs ONLY in the sandboxed avatar frame. No DOM from the workbench and
   no URL from a model is used here. Both engines share a transparent target,
   input tracking and the same fitted viewport. */
(function(SF){
  'use strict';
  SF.renderAvatarPack=async function renderAvatarPack(bundle,port){
    'use strict';
    const {model,resources,version}=bundle;
    const v3=version===3;
    const canvas=document.createElement('canvas');
    canvas.id='live2dcanvas';canvas.width=432;canvas.height=576;document.body.append(canvas);
    const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:true,preserveDrawingBuffer:true});
    if(!gl)throw Error('WebGL');
    const width=canvas.width,height=canvas.height;
    const decode=id=>JSON.parse(new TextDecoder().decode(resources.get(id)).replace(/^\uFEFF/,''));
    function optional(id,read){
      if(id==null)return null;
      try{return read(decode(id))}catch{return null}
    }
    // No HTML/Image URLs are taken from the manifest. Decode only image bytes
    // already delivered over the private MessagePort.
    async function texture(id){
      const image=new Image(),url=URL.createObjectURL(new Blob([resources.get(id)]));
      try{
        image.src=url;
        const name=typeof id==='string'?id:'第 '+(model.textures.indexOf(id)+1)+' 张';
        try{await image.decode()}catch{throw Error('贴图无法解码 · '+name)}
        const limit=gl.getParameter(gl.MAX_TEXTURE_SIZE);
        if(image.width>limit||image.height>limit)throw Error('贴图尺寸超出设备上限 '+limit+' px · '+name);
        const tex=gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,1);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,1);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
        const mip=!(image.width&(image.width-1))&&!(image.height&(image.height-1));
        if(mip)gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mip?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        return tex;
      }finally{URL.revokeObjectURL(url)}
    }
    const textures=await Promise.all(model.textures.map(texture));
    const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi));
    let time=0,lookX=0,lookY=0,eyeX=0,eyeY=0,x=0,y=0,nod=0,active=false,mode='idle';
    const idle=model.motions.filter(t=>/idle|idling/i.test(t.group+' '+t.file));
    const chosen=idle.find(t=>/^idle\./i.test(t.file))||idle[0];
    function eyes(){
      const cycle=time%4.2;
      return clamp(1-Math.abs(cycle-3.84)/.093,0,1);
    }
    function mouth(){
      return mode==='stream'?clamp(.35+.28*Math.sin(time*24)+.18*Math.sin(time*17),0,1):0;
    }
    function cubism2(){
      const {Live2D,Live2DModelWebGL,Live2DMotion,MotionQueueManager,PhysicsHair}=window;
      Live2D.setGL(gl);
      const rig=Live2DModelWebGL.loadModel(resources.get(model.moc));
      if(!rig||!rig.getCanvasWidth())throw Error('Cubism 2 model');
      textures.forEach((tex,i)=>rig.setTexture(i,tex));
      // The supplied stl mesh also addresses an unused third texture slot.
      // Reserve a transparent texel instead of sampling a missing texture.
      if(model.emptyTextureSlot===2&&textures.length===2){
        const blank=gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D,blank);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        rig.setTexture(2,blank);
      }
      const w=rig.getCanvasWidth(),h=rig.getCanvasHeight();
      const matrix=new Float32Array(16);
      matrix[10]=matrix[15]=1;
      const dynamics=optional(model.physics,json=>json.physics_hair.map(strand=>{
        const hair=new PhysicsHair(),p=strand.setup;
        hair.setup(+p.length,+p.regist,+p.mass);
        const types={x:PhysicsHair.Src.SRC_TO_X,y:PhysicsHair.Src.SRC_TO_Y,angle:PhysicsHair.Src.SRC_TO_G_ANGLE};
        for(const s of strand.src)if(types[s.ptype]!=null)hair.addSrcParam(types[s.ptype],s.id,+s.scale,+s.weight);
        for(const t of strand.targets)hair.addTargetParam(t.ptype==='angle_v'?PhysicsHair.Target.TARGET_FROM_ANGLE_V:PhysicsHair.Target.TARGET_FROM_ANGLE,t.id,+t.scale,+t.weight);
        return hair;
      }))||[];
      const groups=optional(model.pose,json=>json.parts_visible.map(g=>g.group.map(item=>({
        index:rig.getPartsDataIndex(item.id),key:rig.getParamIndex('VISIBLE:'+item.id),
        links:(item.link||[]).map(id=>rig.getPartsDataIndex(id)).filter(i=>i>=0)
      })).filter(v=>v.index>=0)))||[];
      for(const group of groups)group.forEach((p,i)=>{
        rig.setParamFloat(p.key,i?0:1);
        rig.setPartsOpacity(p.index,i?0:1);
      });
      if(Array.isArray(model.initParams))for(const item of model.initParams){
        if(typeof item?.id==='string'&&Number.isFinite(item.val))rig.setParamFloat(item.id,item.val);
      }
      if(Array.isArray(model.initParts))for(const item of model.initParts){
        if(typeof item?.id!=='string'||!Number.isFinite(item.val))continue;
        const index=rig.getPartsDataIndex(item.id);
        if(index>=0)rig.setPartsOpacity(index,clamp(item.val,0,1));
      }
      rig.saveParam();
      const queue=new MotionQueueManager(),motionCache=new Map();
      function play(clip){
        if(!clip)return;
        try{
          if(!motionCache.has(clip.id)){
            const motion=Live2DMotion.loadMotion(resources.get(clip.id));
            motion.setFadeIn(clip===chosen?0:300);motion.setFadeOut(320);
            motionCache.set(clip.id,motion);
          }
          queue.startMotion(motionCache.get(clip.id),false);
        }catch{motionCache.set(clip.id,null)}
      }
      let expression=null,expires=0;
      function express(item){
        expression=optional(item?.id,m=>Array.isArray(m.params||m.parameters)?m.params||m.parameters:null);
        expires=time+3;
      }
      function update(dt){
        rig.loadParam();
        if(chosen&&queue.isFinished()&&motionCache.get(chosen.id)!==null)play(chosen);
        queue.updateParam(rig);rig.saveParam();
        if(expression&&time<expires){
          for(const param of expression){
            const v=Number(param.val);
            if(!Number.isFinite(v))continue;
            if(param.calc==='set')rig.setParamFloat(param.id,v);
            else if(param.calc==='mult')rig.multParamFloat(param.id,v/(param.def||1),1);
            else rig.addToParamFloat(param.id,v-(param.def||0),1);
          }
        }
        for(const g of groups){
          const visible=g.find(p=>rig.getParamFloat(p.key)>.01)||g[0];
          for(const p of g){
            const a=clamp(rig.getPartsOpacity(p.index)+(p===visible?dt:-dt)*6,0,1);
            rig.setPartsOpacity(p.index,a);
            for(const idx of p.links)rig.setPartsOpacity(idx,a);
          }
        }
        const blink=eyes();
        if(blink)for(const eye of ['L','R'])rig.setParamFloat('PARAM_EYE_'+eye+'_OPEN',0,blink);
        rig.addToParamFloat('PARAM_ANGLE_X',x*24,1);
        rig.addToParamFloat('PARAM_ANGLE_Y',y*18-nod,1);
        rig.addToParamFloat('PARAM_BODY_ANGLE_X',x*6,1);
        rig.setParamFloat('PARAM_EYE_BALL_X',eyeX,.94);
        rig.setParamFloat('PARAM_EYE_BALL_Y',eyeY,.94);
        rig.setParamFloat('PARAM_BREATH',.5+.5*Math.sin(time*1.72),.65);
        if(mode==='stream')rig.setParamFloat('PARAM_MOUTH_OPEN_Y',mouth(),.8);
        for(const strand of dynamics)strand.update(rig,time*1000);
        rig.update();
      }
      return {w,h,cx:w/2,cy:h/2,sign:-1,update,play,express,draw(view){
        matrix[0]=view[0];matrix[5]=view[1];matrix[12]=view[2];matrix[13]=view[3];
        rig.setMatrix(matrix);rig.draw();
      }};
    }

    // The Cubism 3 core supplies deformed vertices and draw order. Batch
    // geometry in a single GPU buffer, and keep one reusable alpha-mask target.
    function atlasFor(d,core){
      if(model.uvSource==null)return d.vertexUvs;
      const ref=core.Moc.fromArrayBuffer(resources.get(model.uvSource));
      const target=core.Model.fromMoc(ref);
      try{
        const guide=target.drawables,index=new Map(guide.ids.map((id,i)=>[id,i]));
        return d.ids.map((id,i)=>{
          const j=index.get(id);
          if(j==null||guide.textureIndices[j]!==d.textureIndices[i]||
            guide.vertexCounts[j]!==d.vertexCounts[i]||guide.indexCounts[j]!==d.indexCounts[i]||
            !guide.indices[j].every((value,k)=>value===d.indices[i][k]))return null;
          return guide.vertexUvs[j].slice();
        });
      }finally{target.release();ref._release?.()}
    }
    function meshes(drawables,core){
      const utils=core.Utils,coords=atlasFor(drawables,core);
      const program=gl.createProgram();
      const vertex='attribute vec2 position,uv;uniform vec4 view;varying vec2 tex;void main(){gl_Position=vec4(position*view.xy+view.zw,0.,1.);tex=uv;}';
      const fragment='precision mediump float;uniform sampler2D layer,mask;uniform vec2 resolution;uniform float opacity,clipped;varying vec2 tex;void main(){vec4 c=texture2D(layer,tex)*opacity;if(clipped>0.5)c*=texture2D(mask,gl_FragCoord.xy/resolution).a;gl_FragColor=c;}';
      for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
        const shader=gl.createShader(type);
        gl.shaderSource(shader,code);gl.compileShader(shader);gl.attachShader(program,shader);gl.deleteShader(shader);
      }
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('shader');
      gl.useProgram(program);
      const uniform=k=>gl.getUniformLocation(program,k);
      const view=uniform('view'),opacity=uniform('opacity'),clipped=uniform('clipped');
      gl.uniform2f(uniform('resolution'),width,height);
      gl.uniform1i(uniform('layer'),0);gl.uniform1i(uniform('mask'),1);
      const mask=gl.createTexture(),frame=gl.createFramebuffer();
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,mask);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER,frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,mask,0);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('mask');
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.activeTexture(gl.TEXTURE0);
      const d=drawables,indices=[],order=[],offsets=[],uv=[],vertexStart=[];
      for(let i=0;i<d.count;i++){
        const start=uv.length/2;
        vertexStart.push(uv.length);offsets.push(indices.length);order.push(i);
        for(const v of coords[i]||d.vertexUvs[i])uv.push(v);
        for(const v of d.indices[i])indices.push(start+v);
      }
      const wide=uv.length/2>65535;
      if(wide&&!gl.getExtension('OES_element_index_uint'))throw Error('index support');
      const vertices=new Float32Array(uv.length);
      function attribute(name,buffer,usage){
        const b=gl.createBuffer(),loc=gl.getAttribLocation(program,name);
        gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,buffer,usage);
        gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
      }
      attribute('uv',new Float32Array(uv),gl.STATIC_DRAW);
      attribute('position',vertices,gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,wide?new Uint32Array(indices):new Uint16Array(indices),gl.STATIC_DRAW);
      gl.enable(gl.BLEND);
      const keys=order.map(i=>Array.from(d.masks[i]).join(','));
      // Touch rectangles and scene-wide fog, confetti and water effects
      // are not part of the desktop figure. Some span over ten canvases.
      const scenery=d.ids.map(id=>/^(?:Touch(?:Head|Body|Special)|baiwu\d*|(?:zizhipian|hongzipian|xingxing|shuiweng)\d+)$/i.test(id));
      function paint(i,asMask){
        const tex=textures[d.textureIndices[i]];
        if(!coords[i]||!tex||!d.indices[i].length)return;
        const f=d.constantFlags[i];
        if(!asMask&&utils.hasBlendAdditiveBit(f))gl.blendFuncSeparate(gl.ONE,gl.ONE,gl.ZERO,gl.ONE);
        else if(!asMask&&utils.hasBlendMultiplicativeBit(f))gl.blendFuncSeparate(gl.DST_COLOR,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE);
        else gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1f(opacity,asMask?1:d.opacities[i]);
        gl.uniform1f(clipped,!asMask&&d.maskCounts[i]?1:0);
        gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.drawElements(gl.TRIANGLES,d.indices[i].length,wide?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT,offsets[i]*(wide?4:2));
      }
      return transform=>{
        gl.uniform4fv(view,transform);
        for(let i=0;i<d.count;i++)vertices.set(d.vertexPositions[i],vertexStart[i]);
        gl.bufferSubData(gl.ARRAY_BUFFER,0,vertices);
        order.sort((a,b)=>d.renderOrders[a]-d.renderOrders[b]);
        let cached='';
        for(const i of order){
          if(scenery[i]||d.opacities[i]<=0||!utils.hasIsVisibleBit(d.dynamicFlags[i]))continue;
          if(d.maskCounts[i]&&keys[i]!==cached){
            gl.bindFramebuffer(gl.FRAMEBUFFER,frame);
            gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,textures[0]);gl.activeTexture(gl.TEXTURE0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            for(const part of d.masks[i])paint(part,true);
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);
            gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,mask);gl.activeTexture(gl.TEXTURE0);
            cached=keys[i];
          }
          paint(i,false);
        }
      };
    }

    function cubism3(){
      const core=window.Live2DCubismCore,api=window.LIVE2DCUBISMFRAMEWORK;
      const moc=core.Moc.fromArrayBuffer(resources.get(model.moc));
      if(!moc)throw Error('Cubism 3 data');
      const rig=core.Model.fromMoc(moc);
      if(!rig)throw Error('Cubism 3 model');
      const info=rig.canvasinfo,ppu=info.PixelsPerUnit;
      const animator=new api.AnimatorBuilder().setTarget(rig).setTimeScale(1).build();
      animator.addLayer('base',api.BuiltinAnimationBlenders.OVERRIDE,1);
      const physics=optional(model.physics,data=>new api.PhysicsRigBuilder().setTarget(rig).setTimeScale(1).setPhysics3Json(data).build());
      const layer=animator.getLayer('base');
      const clips=new Map(),p=rig.parameters,parameter=new Map(p.ids.map((id,i)=>[id,i]));
      function adjust(id,value,weight=0){
        const i=parameter.get(id);if(i==null)return;
        const base=p.values[i];
        p.values[i]=clamp(weight?base+weight*(value-base):base+value,p.minimumValues[i],p.maximumValues[i]);
      }
      function play(clip){
        if(!clip)return;
        if(!clips.has(clip.id))clips.set(clip.id,optional(clip.id,json=>{
          if(!(json.Meta?.Duration>0))return null;
          const anim=api.Animation.fromMotion3Json(json);
          if(anim)anim.loop=clip.id===chosen?.id;
          return anim;
        }));
        const motion=clips.get(clip.id);
        if(motion)layer.play(motion);
      }
      let expression=null,expires=0;
      function express(item){
        expression=optional(item?.id,json=>Array.isArray(json.Parameters)?json.Parameters:null);
        expires=time+3;
      }
      const draw=meshes(rig.drawables,core);
      return {
        w:info.CanvasWidth/ppu,h:info.CanvasHeight/ppu,sign:1,
        cx:(info.CanvasWidth*.5-info.CanvasOriginX)/ppu,
        cy:(info.CanvasOriginY-info.CanvasHeight*.5)/ppu,draw,play,express,
        update(dt){
          if(!layer.isPlaying)play(chosen);
          p.values.set(p.defaultValues);
          animator.updateAndEvaluate(dt);
          if(expression&&time<expires)for(const item of expression){
            const i=parameter.get(item?.Id);
            if(i==null||!Number.isFinite(item.Value))continue;
            const value=item.Blend==='Multiply'?p.values[i]*item.Value:
              item.Blend==='Overwrite'?item.Value:p.values[i]+item.Value;
            p.values[i]=clamp(value,p.minimumValues[i],p.maximumValues[i]);
          }
          adjust('ParamAngleX',x*24);adjust('ParamAngleY',y*18-nod);adjust('ParamBodyAngleX',x*6);
          adjust('ParamEyeBallX',eyeX,.94);adjust('ParamEyeBallY',eyeY,.94);
          const blink=eyes();
          if(blink){adjust('ParamEyeLOpen',0,blink);adjust('ParamEyeROpen',0,blink)}
          adjust('ParamBreath',.5+.5*Math.sin(time*1.72),.55);
          if(mode==='stream')adjust('ParamMouthOpenY',mouth(),.8);
          if(physics)physics.updateAndEvaluate(dt);
          rig.update();
        }
      };
    }

    const rig=v3?cubism3():cubism2();
    let scale=Math.min(width/rig.w,height/rig.h)*.93,dx=0,dy=0;
    if(!Number.isFinite(scale)||scale<=0)throw Error('canvas dimensions');
    function draw(){
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,width,height);gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const sx=2*scale/width,sy=2*rig.sign*scale/height;
      rig.draw([sx,sy,dx-sx*rig.cx,dy-sy*rig.cy]);
    }
    const mask=document.createElement('canvas'),w=90,h=120;
    mask.width=w;mask.height=h;
    const ctx=mask.getContext('2d',{willReadFrequently:true});
    function alpha(){
      ctx.clearRect(0,0,w,h);ctx.drawImage(canvas,0,0,w,h);
      const data=ctx.getImageData(0,0,w,h).data,alpha=new Uint8Array(w*h);
      let left=w,right=-1,top=h,bottom=-1,count=0;
      for(let i=0;i<alpha.length;i++)if(data[i*4+3]>22){
        alpha[i]=1;count++;
        const col=i%w,row=Math.floor(i/w);
        left=Math.min(left,col);right=Math.max(right,col);top=Math.min(top,row);bottom=Math.max(bottom,row);
      }
      return {alpha,left,right,top,bottom,count};
    }
    function fit(){
      // Fit the actual silhouette. Models can have large empty margins, or
      // an origin far from their geometric centre. Keep space for idle motion.
      for(let pass=0;pass<5;pass++){
        draw();
        const b=alpha();
        if(!b.count){scale*=.45;continue}
        const clipped=b.top===0||b.bottom===h-1||b.left===0||b.right===w-1;
        const factor=clipped ? .75 : Math.min(w/(b.right-b.left+1),h/(b.bottom-b.top+1))*.88;
        dx=(dx-((b.left+b.right+1)/w-1))*factor;
        dy=(dy-(1-(b.top+b.bottom+1)/h))*factor;
        scale*=factor;
        if(!clipped)break;
      }
    }
    let previous=0,frame=0,lastMask=-Infinity,paused=false,ready=false;
    let adjustments=0;
    function contain(b){
      if(!ready||adjustments>=4||!b.count)return false;
      const left=b.left<2,right=b.right>w-3,top=b.top<2,bottom=b.bottom>h-3;
      if(!(left||right||top||bottom))return false;
      // A few rigs introduce a large translation at the start of the idle
      // motion. Move away from the clipped edge, never oscillate between fits.
      dx=dx*.93+(Number(left)-Number(right))*.07;
      dy=dy*.93+(Number(bottom)-Number(top))*.07;
      scale*=.93;adjustments++;
      return true;
    }
    function fail(){port.postMessage({error:true})}
    function schedule(){
      if(!paused&&!document.hidden&&!frame)frame=requestAnimationFrame(tick);
    }
    function tick(now){
      frame=0;
      if(paused||document.hidden)return;
      const tracking=active&&Math.abs(lookX-x)+Math.abs(lookY-y)>.009;
      if(previous&&now-previous<(tracking||mode==='stream'?15:32)){schedule();return}
      try{
        const dt=previous?Math.min(.05,(now-previous)*.001):1/30;
        previous=now;time+=dt;
        // Eyes lead the head. Exponential damping is independent of frame rate.
        const fast=1-Math.exp(-21*dt),slow=1-Math.exp(-7.5*dt);
        eyeX+=(lookX-eyeX)*fast;eyeY+=(lookY-eyeY)*fast;
        x+=(lookX-x)*slow;y+=(lookY-y)*slow;
        nod*=Math.exp(-8*dt);
        rig.update(dt);
        if(!ready)fit();
        draw();
        if(now-lastMask>=150||!ready){
          let sample=alpha();
          if(contain(sample)){draw();sample=alpha()}
          if(sample.count>10){
            ready=true;lastMask=now;
            port.postMessage({alpha:sample.alpha},[sample.alpha.buffer]);
          }else if(!ready&&time>1){fail();return}
        }
        schedule();
      }catch(e){console.warn('Avatar frame failed',String(e));fail()}
    }
    canvas.addEventListener('webglcontextlost',fail);
    window.addEventListener('pagehide',()=>{
      paused=true;
      cancelAnimationFrame(frame);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },{once:true});
    document.addEventListener('visibilitychange',()=>{previous=0;schedule()});
    port.onmessage=({data})=>{
      if(data.type==='pause'){paused=data.value;previous=0;schedule()}
      if(data.type==='state')mode=data.value;
      if(paused)return;
      if(data.type==='mousemove'){
        active=true;lookX=clamp((data.x-.5)*2,-1,1);lookY=clamp((.36-data.y)*2,-1,1);
      }
      if(data.type==='mouseleave'){active=false;lookX=lookY=0}
      if(data.type==='click')nod=11;
      if(data.type==='motion')rig.play(model.motions[data.index]);
      if(data.type==='expression')rig.express?.(model.expressions[data.index]);
    };
    schedule();
  };
})(window.SF);
