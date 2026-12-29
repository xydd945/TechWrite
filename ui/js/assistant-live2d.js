/* The widget has its own opaque origin. The parent owns placement, focus,
   gestures and visibility. Only local asset blobs reach the rendering frame. */
(function(SF){
  'use strict';
  const options={
    model:{scale:1},
    display:{position:'right',width:120,height:300,hOffset:0,vOffset:-20},
    mobile:{show:false,scale:0.3},
    react:{opacityDefault:1,opacityOnHover:1}
  };
  function bridge(renderPack){
    'use strict';
    window.addEventListener('message',async function start(event){
      if(event.source!==parent||!event.ports[0])return;
      window.removeEventListener('message',start);
      const port=event.ports[0],{bundle,config}=event.data;
      const fail=()=>port.postMessage({error:true});
      window.addEventListener('error',fail);
      window.addEventListener('unhandledrejection',fail);
      try{
        async function scripts(){
          for(const source of bundle.code){
            await new Promise((resolve,reject)=>{
              const script=document.createElement('script');
              script.src=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
              script.onload=resolve;script.onerror=reject;document.head.append(script);
            });
          }
        }
        if(bundle.pack){
          await scripts();
          await renderPack(bundle,port);
          return;
        }
        const {assets,manifest}=bundle.model;
        const urls=new Map();
        for(const [name,file] of assets)urls.set(name,URL.createObjectURL(file));
        // Cubism 2 concatenates the directory of jsonPath with each filename.
        // Serve these lookups from this frame's own URLs, never from the network.
        const key='dw-avatar.model.json';
        // This widget decodes JSON as single-byte characters. Escape Unicode
        // so Chinese filenames resolve to their original resource keys.
        const ascii=JSON.stringify(manifest).replace(/[^\x00-\x7F]/g,s=>'\\u'+s.charCodeAt(0).toString(16).padStart(4,'0'));
        urls.set(key,URL.createObjectURL(new Blob([ascii],{type:'application/json'})));
        const lookup=name=>{
          if(!urls.has(name))throw Error('Unknown model resource');
          return urls.get(name);
        };
        const open=XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open=function(method,path,...rest){
          return open.call(this,method,lookup(path),...rest);
        };
        const image=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
        Object.defineProperty(HTMLImageElement.prototype,'src',{...image,set(path){
          image.set.call(this,lookup(path));
        }});
        const mask=document.createElement('canvas');
        mask.width=60;mask.height=150;
        const ctx=mask.getContext('2d',{willReadFrequently:true});
        let ready=false,paused=false,pending=null,last=-Infinity;
        const render=window.requestAnimationFrame.bind(window);
        // Sample immediately after the widget's draw call, before WebGL
        // discards its drawing buffer. Never send image data to the host.
        function sample(now){
          if(now-last<140)return;
          const canvas=document.getElementById('live2dcanvas');
          if(!canvas||!canvas.width||!canvas.height)return;
          last=now;
          ctx.clearRect(0,0,60,150);
          ctx.drawImage(canvas,0,0,60,150);
          const data=ctx.getImageData(0,0,60,150).data,alpha=new Uint8Array(9000);
          let count=0;
          for(let i=0;i<alpha.length;i++)if(data[i*4+3]>20){alpha[i]=1;count++}
          if(!count&&!ready)return;
          ready=true;port.postMessage({alpha},[alpha.buffer]);
        }
        window.requestAnimationFrame=cb=>{
          if(ready&&paused){pending=cb;return 0}
          return render(now=>{cb(now);sample(now)});
        };
        port.onmessage=({data})=>{
          if(data.type==='pause'){
            paused=data.value;
            if(!paused&&pending){const next=pending;pending=null;window.requestAnimationFrame(next)}
          }else if(!paused&&['mousemove','mouseup','mousedown','click','mouseleave'].includes(data.type)){
            const dest=data.type==='mouseleave'?document:window;
            const x=Number.isFinite(data.x)?data.x:.5,y=Number.isFinite(data.y)?data.y:.36;
            dest.dispatchEvent(new MouseEvent(data.type,{clientX:x*innerWidth,clientY:y*innerHeight}));
          }
        };
        await scripts();
        window.L2Dwidget.init({...config,model:{...config.model,jsonPath:key},
          react:{...config.react,opacity:1},dialog:{enable:false,hitokoto:false}});
      }catch(error){console.warn('Avatar initialization failed',String(error));fail()}
    });
  }
  const policy="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src blob:; connect-src blob:; base-uri 'none'; form-action 'none'; object-src 'none'";
  // Chromium can supply an opaque #121212 page behind a transparent
  // cross-origin canvas when the embedder and document use different
  // color schemes. These two surfaces have no browser-styled controls.
  // Pin both to one scheme without changing the workbench theme.
  const frameScheme='only light';
  const doc='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+
    '<style>:root{color-scheme:'+frameScheme+'}html,body{background:transparent!important;margin:0;overflow:hidden}#live2d-widget,#live2dcanvas{opacity:1!important;inset:0!important;width:100%!important;height:100%!important}</style>'+
    '<body><script>('+bridge.toString()+')('+SF.renderAvatarPack.toString()+');<\/script>';
  function silhouette(pixels,width=60,height=150){
    let path='';
    for(let y=0;y<height;y++){
      let x=0;
      while(x<width){
        if(!pixels[y*width+x]){x++;continue}
        const start=x;
        while(x<width&&pixels[y*width+x])x++;
        path+='M'+start+' '+y+'H'+x+'v1H'+start+'Z';
      }
    }
    return path;
  }
  function spawn(node,bundle,onFailure){
    const frame=document.createElement('iframe');
    frame.className='dw-live-frame';
    frame.style.colorScheme=frameScheme;
    frame.tabIndex=-1;
    frame.setAttribute('aria-hidden','true');
    frame.setAttribute('sandbox','allow-scripts');
    frame.referrerPolicy='no-referrer';
    frame.srcdoc=doc;
    const channel=new MessageChannel(),port=channel.port1;
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),shape=document.createElementNS(ns,'path');
    const width=bundle.pack?90:60,height=bundle.pack?120:150;
    svg.setAttribute('class','dw-live-hit');svg.setAttribute('viewBox','0 0 '+width+' '+height);
    svg.setAttribute('aria-hidden','true');svg.append(shape);
    let disposed=false,active=false,done=false,timer,rejectReady;
    const docOwner=node.ownerDocument;
    // A background WebView may not run requestAnimationFrame. Budget only
    // visible time for the first frame and always detach the listener.
    function watch(){
      clearTimeout(timer);
      if(!docOwner.hidden&&!done&&!disposed)timer=setTimeout(fail,15000);
    }
    function finish(){
      clearTimeout(timer);
      docOwner.removeEventListener('visibilitychange',watch);
    }
    function dispose(){
      if(disposed)return;
      disposed=true;finish();port.close();frame.remove();svg.remove();
      if(!done)rejectReady(Error('Live2D 加载已取消'));
    }
    function fail(){
      if(disposed)return;
      const error=Error('Live2D 无法绘制模型，请检查模型文件和 WebGL 支持');
      if(!done)rejectReady(error);
      dispose();if(active)onFailure(error);
    }
    const ready=new Promise((resolve,reject)=>{
      rejectReady=reject;
      docOwner.addEventListener('visibilitychange',watch);watch();
      port.onmessage=({data})=>{
        if(disposed)return;
        if(data.error)return fail();
        if(!(data.alpha instanceof Uint8Array)||data.alpha.length!==width*height)return;
        const path=silhouette(data.alpha,width,height);
        if(path!==shape.getAttribute('d'))shape.setAttribute('d',path);
        if(!done&&path){done=true;finish();resolve()}
      };
      frame.addEventListener('load',()=>{
        if(!disposed)frame.contentWindow.postMessage({bundle,config:options},'*',[channel.port2]);
      },{once:true});
      node.append(frame);
    });
    return {ready,dispose,send:data=>port.postMessage(data),activate(){
      if(disposed)throw Error('模型加载被中断，请重新导入');
      node.append(svg);frame.classList.add('ready');active=true;
    }};
  }
  function attach(button,changed){
    let live=null,loading=null,selected=null,failed=false,version=0,pause=true;
    function stop(){
      rest();++version;live?.dispose();loading?.dispose();
      live=loading=selected=null;
    }
    function fallback(error){
      stop();failed=true;changed();SF.toast(error.message+'，已切回灵核');
    }
    async function load(files,id){
      if(id&&selected===id&&live)return;
      if(loading&&loading!==restoring)throw Error('正在切换模型，请稍候');
      const token=++version;
      if(!files?.length&&!id)id=SF.avatarPack.saved().selected;
      const bundled=SF.avatarPack.isPack(id);
      const bundle=bundled?await SF.avatarPack.prepare(id):await SF.assistantModel.prepare(files,id);
      if(token!==version)throw Error('助手窗口已切换，请重新导入');
      const next=spawn(button,bundle,fallback);
      loading=next;
      try{
        await next.ready;
        if(token!==version)throw Error('助手窗口已切换，请重新导入');
        // Only commit a selection after seeing a nontransparent frame.
        const key=bundle.id||await SF.assistantModel.saveBundle(bundle);
        if(id&&!bundled)await SF.assistantModel.select(id,bundle.code);
        if(token!==version)throw Error('助手窗口已切换，请重新导入');
        next.activate();
        live?.dispose();live=next;selected=key;failed=false;
        if(files?.length||id)SF.avatarPack.remember(key);
        live.send({type:'state',value:button.dataset.state});
      }finally{
        if(next!==live)next.dispose();
        if(loading===next)loading=null;
      }
    }
    const restoring={dispose(){}};
    function update(enabled,motion,preferred){
      if(!enabled){if(live||loading)stop();failed=false;return}
      if(!motion&&!pause)rest();
      pause=!motion;
      if(live){live.send({type:'pause',value:pause});return}
      if(loading||failed)return;
      const token=version+1;
      loading=restoring;
      load(null,preferred).then(()=>{if(version===token)changed()},e=>{if(version===token)fallback(e)});
    }
    // A model should look toward the pointer over the document, not just
    // react while its hit mask is hovered. Only a normalized direction is
    // passed into the opaque frame. Pointer input on the document is passive.
    let pointer=null,gazeFrame=0;
    function aim(){
      gazeFrame=0;
      if(!live||pause||!pointer||button.hidden||document.hidden)return;
      const rect=button.getBoundingClientRect();
      if(!rect.width||!rect.height)return;
      const dx=pointer.x-rect.left-rect.width*.5;
      const dy=pointer.y-rect.top-rect.height*.33;
      const nx=dx/Math.hypot(dx,dy*.52,Math.max(120,rect.width*1.12));
      const ny=dy/Math.hypot(dy,dx*.36,Math.max(110,rect.height*.75));
      live.send({type:'mousemove',x:.5+nx*.5,y:.36+ny*.5});
    }
    function rest(){
      pointer=null;
      if(gazeFrame)cancelAnimationFrame(gazeFrame);
      gazeFrame=0;
      if(live&&!pause)live.send({type:'mouseleave'});
    }
    document.addEventListener('pointermove',e=>{
      if(!live||pause||button.hidden||document.hidden||e.pointerType==='touch')return;
      pointer={x:e.clientX,y:e.clientY};
      if(!gazeFrame)gazeFrame=requestAnimationFrame(aim);
    },{capture:true,passive:true});
    document.documentElement.addEventListener('pointerleave',rest,{passive:true});
    window.addEventListener('blur',rest);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)rest()});
    for(const type of ['pointerdown','pointerup','click']){
      button.addEventListener(type,e=>{
        if(!live||pause)return;
        const rect=button.getBoundingClientRect();
        if(!rect.width||!rect.height)return;
        const x=(e.clientX-rect.x)/rect.width,y=(e.clientY-rect.y)/rect.height;
        live.send({type:type.replace('pointer','mouse'),x,y});
      });
    }
    return {load,update,ready:()=>!!live,current:()=>selected,failed:()=>failed,
      state:value=>live?.send({type:'state',value}),
      play:(type,index)=>live?.send({type,index})};
  }
  SF.liveAssistant={attach,options,silhouette,spawn};
})(window.SF);
