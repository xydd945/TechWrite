/* Keep at most one paint in flight. Pan/zoom the last complete bitmap on
   the compositor while the worker prepares the new device-resolution view. */
(function(SF){
  'use strict';
  function create(host,port,{progress,locate,drive,failed}){
    const doc=host.ownerDocument;
    const el=(tag,css,text)=>{
      const node=doc.createElement(tag);
      node.className=css;
      if(text!=null)node.textContent=text;
      return node;
    };
    const worker=new Worker('js/hdl-scene.worker.js');
    const root=el('div','net-scene'),canvas=el('canvas','net-canvas');
    const bar=el('div','net-nav'),crumbs=el('div','net-crumbs'),switcher=el('select','net-level');
    const stats=el('span','net-stats'),find=el('input','net-find'),detail=el('div','net-detail');
    const summary=el('strong',''),pins=el('div','net-pins'),location=el('button','','定位源码');
    const close=el('button','','×'),scale=el('span','net-scale'),hit=el('span','net-found');
    const preview=el('div','net-stage'),actions=el('div','net-actions');
    const set=el('button','','驱动输入'),driver=el('button','','上游'),load=el('button','','下游');
    driver.title='定位第一个驱动元件';load.title='定位第一个负载元件';
    const cameras=new Map();
    const key=scene=>scene.level+' '+scene.route;
    canvas.tabIndex=0;canvas.setAttribute('aria-label','HDL 原理图，滚轮缩放，拖动平移，双击查看元件');
    switcher.setAttribute('aria-label','原理图层级');switcher.hidden=true;
    switcher.append(new Option('RTL 逻辑图','rtl'),new Option('门级图','gates'));
    find.type='search';find.placeholder='查找元件或信号';find.setAttribute('aria-label','查找元件或信号');
    find.title='Enter 定位下一个，Shift+Enter 定位上一个';
    close.setAttribute('aria-label','关闭元件详情');
    actions.append(driver,load,location,set);
    bar.append(switcher,crumbs,stats,find,hit);detail.append(summary,close,pins,actions);
    detail.hidden=true;preview.append(canvas,detail,scale);root.append(bar,preview);
    const renderer=canvas.getContext('bitmaprenderer')||canvas.getContext('2d');
    let resolve,reject,finish,settled=false,destroyed=false,sending=false,dirty=false,last=null,scene=null,automatic=true;
    let copy=null,raf=0,observer=null,watch=null,commandId=0,sample=null,commands=[],generation=0;
    let s=1,tx=0,ty=0,width=Math.max(1,host.clientWidth||960),height=Math.max(1,(host.clientHeight||560)-39);
    let origin=null,selected=null,screenLight=false;
    const ready=new Promise((yes,no)=>{resolve=yes;reject=no});
    const complete=new Promise(done=>{finish=done});
    const send=msg=>{if(!destroyed)worker.postMessage(msg)};
    function theme(){
      const color=doc.defaultView.getComputedStyle(host).backgroundColor.match(/\d+/g);
      screenLight=color&&Number(color[0])+Number(color[1])+Number(color[2])>390;
    }
    theme();
    const view=()=>({s,tx,ty,width,height,pixel:host.ownerDocument.defaultView.devicePixelRatio||1,light:!!screenLight,generation});
    function transform(){
      if(!last)return;
      const k=s/last.s;
      // The bitmap transform is temporary. A permanently composited identity
      // matrix retained tiles from the old camera on some WebView2 drivers.
      const same=k===1&&last.tx===tx&&last.ty===ty;
      canvas.style.transform=same||last.generation!==generation?'':'matrix('+[k,0,0,k,tx-k*last.tx,ty-k*last.ty].join(',')+')';
    }
    function request(){
      if(destroyed||!scene)return;
      dirty=true;
      if(raf)return;
      raf=requestAnimationFrame(()=>{
        raf=0;
        if(destroyed)return;
        transform();
        scale.textContent=(s*100).toFixed(s<.1?2:0)+'%';
        if(sending||!dirty||settled&&(!root.isConnected||!preview.clientWidth))return;
        sending=true;dirty=false;send({type:'view',view:view()});
      });
    }
    function fit(){
      if(!scene)return false;
      s=Math.max(.000001,Math.min((width-30)/scene.width,(height-32)/scene.height,1.25));
      tx=(width-scene.width*s)/2;ty=(height-scene.height*s)/2;
      automatic=true;request();return true;
    }
    function resize(){
      if(!preview.clientWidth||!preview.clientHeight)return;
      const w=preview.clientWidth,h=preview.clientHeight;
      tx+=(w-width)/2;ty+=(h-height)/2;width=w;height=h;
      if(automatic)fit();else request();
    }
    function zoom(delta,where){
      const value=Math.min(8,Math.max(.000001,s*Math.pow(1.22,delta)));
      const x=where?.x??width*.5,y=where?.y??height*.5;
      tx=x-(x-tx)*value/s;ty=y-(y-ty)*value/s;s=value;
      automatic=false;request();return true;
    }
    function identify(node){
      selected=node;
      detail.hidden=!node;
      if(!node)return;
      summary.textContent=node.label+' · '+node.id;
      summary.title=node.label+' · '+node.type;
      pins.textContent=node.type+'　'+node.inputs+' 入 / '+node.outputs+' 出'+(node.child?'　双击展开':'')+
        (node.pins?.length?'\n'+node.pins.map(p=>p.name+(p.value!=null?'='+p.value:'')).join('  '):'');
      set.hidden=!node.driver;driver.hidden=!node.sources;load.hidden=!node.targets;
      location.hidden=!node.source;location.title=node.source?node.source.file+' · '+node.source.line:'';
    }
    function show(data){
      if(scene)cameras.set(key(scene),{s,tx,ty,automatic,width,height});
      scene=data;generation++;identify(null);
      switcher.hidden=!data.hasRtl;switcher.value=data.level;switcher.disabled=!data.gateReady;
      switcher.title=data.gateReady?'在已生成的两份网表间切换':'RTL 已就绪，门级图正在生成';
      if(data.gateReady)finish(true);
      crumbs.replaceChildren();
      data.breadcrumbs.forEach((name,depth)=>{
        const b=el('button','',name);
        b.title=name;b.disabled=depth===data.breadcrumbs.length-1;
        b.onclick=()=>send({type:'back',depth});
        crumbs.append(b);
      });
      stats.textContent=data.nodes.toLocaleString()+' 元件 · '+data.edges.toLocaleString()+' 连线';
      hit.textContent='';find.value='';
      if(!settled&&data.gateReady)progress(96,'绘制首个视口');
      const prior=cameras.get(key(scene));
      if(!prior||prior.automatic)fit();
      else{
        s=prior.s;tx=prior.tx+(width-prior.width)/2;ty=prior.ty+(height-prior.height)/2;automatic=false;request();
      }
    }
    function paint(data){
      sending=false;
      if(destroyed||data.view.generation!==generation){
        data.bitmap.close();if(dirty)request();return;
      }
      const current=view();
      if(data.view.pixel!==current.pixel||data.view.width!==current.width||
        data.view.height!==current.height||data.view.light!==current.light){
        // A late bitmap for a previous screen, theme or pane size must not
        // resize the surface back to stale bounds, even for one frame.
        data.bitmap.close();request();return;
      }
      const {bitmap}=data;
      if(canvas.width!==bitmap.width)canvas.width=bitmap.width;
      if(canvas.height!==bitmap.height)canvas.height=bitmap.height;
      canvas.style.width=data.view.width+'px';canvas.style.height=data.view.height+'px';
      if(renderer.transferFromImageBitmap)renderer.transferFromImageBitmap(bitmap);
      else{renderer.clearRect(0,0,canvas.width,canvas.height);renderer.drawImage(bitmap,0,0);bitmap.close()}
      last=data.view;
      canvas.dataset.sceneReady=scene.level;
      transform();
      if(!settled){settled=true;resolve()}
      if(dirty)request();
    }
    function error(e){
      const err=e instanceof Error?e:Error(e);
      if(!settled)reject(err);
      else failed(err);
      shutdown();
    }
    worker.onerror=e=>{e.preventDefault();error(e.message||'原理图线程启动失败')};
    worker.onmessageerror=()=>error('原理图消息读取失败');
    worker.onmessage=({data})=>{
      if(destroyed){data.bitmap?.close();return}
      switch(data.type){
        case 'scene':show(data);break;
        case 'complete':
          switcher.disabled=false;switcher.title='在已生成的两份网表间切换';
          scene.gateReady=true;finish(true);break;
        case 'progress':progress(data.processed,data.stage);break;
        case 'error':error(data.error);break;
        case 'frame':paint(data);break;
        case 'copy':
          if(copy){if(data.error)copy.reject(Error(data.error));else copy.resolve(data.blob);copy=null}
          break;
        case 'select':{
          const node=data.node;
          identify(node);hit.textContent=data.total==null?'':data.match+'/'+data.total;
          if(node&&data.navigate){
            s=Math.max(s,Math.min(1.45,(height-70)/node.height));
            tx=width/2-s*(node.x+node.width/2);ty=height/2-s*(node.y+node.height/2);automatic=false;
          }
          request();break;
        }
        case 'sample':{
          const cb=sample;sample=null;
          if(data.error)failed(Error('仿真失败 · '+data.error));
          else if(cb&&cb.id===data.id){
            cb.done(data.values);
            if(selected&&data.selected?.id===selected.id)identify(data.selected);
            if(scene.level==='gates')request();
          }
          break;
        }
      }
    };
    function pos(e){
      const box=preview.getBoundingClientRect();
      return {x:(e.clientX-box.left-tx)/s,y:(e.clientY-box.top-ty)/s};
    }
    canvas.onpointerdown=e=>{
      if(e.button!==0)return;
      canvas.focus({preventScroll:true});
      origin={id:e.pointerId,x:e.clientX,y:e.clientY,tx,ty,moved:false};
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove=e=>{
      if(!origin||origin.id!==e.pointerId)return;
      const dx=e.clientX-origin.x,dy=e.clientY-origin.y;
      if(!origin.moved&&Math.abs(dx)+Math.abs(dy)<3)return;
      origin.moved=true;automatic=false;tx=origin.tx+dx;ty=origin.ty+dy;request();
    };
    canvas.onpointerup=e=>{
      if(origin&&!origin.moved)send({type:'select',...pos(e)});
      origin=null;
    };
    canvas.onlostpointercapture=canvas.onpointercancel=()=>{origin=null};
    canvas.ondblclick=e=>send({type:'select',...pos(e),expand:true});
    canvas.addEventListener('wheel',e=>{
      e.preventDefault();e.stopPropagation();
      const box=preview.getBoundingClientRect();
      zoom(-Math.sign(e.deltaY)*Math.min(3,Math.max(.15,Math.abs(e.deltaY)/90)),{x:e.clientX-box.left,y:e.clientY-box.top});
    },{passive:false});
    switcher.onchange=()=>send({type:'level',level:switcher.value});
    find.onkeydown=e=>{
      if(e.key==='Enter'){
        e.preventDefault();e.stopPropagation();send({type:'find',text:find.value,back:e.shiftKey});
      }
    };
    find.oninput=()=>{if(!find.value)close.click()};
    close.onclick=()=>{identify(null);hit.textContent='';send({type:'select',x:-1,y:-1})};
    location.onclick=()=>{if(selected?.source)locate(selected.source)};
    driver.onclick=()=>send({type:'adjacent',backward:true});
    load.onclick=()=>send({type:'adjacent',backward:false});
    set.onclick=()=>{if(selected?.driver)drive(selected.id)};
    canvas.onkeydown=e=>{
      if(e.key==='0')fit();
      else if(e.key==='+'||e.key==='=')zoom(1);
      else if(e.key==='-')zoom(-1);
      else if(e.key==='Escape')close.click();
      else if(e.key==='Backspace'&&scene.breadcrumbs.length>1)send({type:'back',depth:scene.breadcrumbs.length-2});
      else if(e.key==='Enter'&&selected?.driver)drive(selected.id);
      else if(e.key==='f'&&(e.ctrlKey||e.metaKey)){find.focus();find.select()}
      else return;
      e.preventDefault();e.stopPropagation();
    };
    function shutdown(){
      if(destroyed)return;
      destroyed=true;
      cancelAnimationFrame(raf);worker.terminate();
      observer?.disconnect();watch?.disconnect();root.remove();
      const aborted=new DOMException('已取消原理图生成','AbortError');
      finish(false);
      if(!settled)reject(aborted);
      copy?.reject(aborted);copy=null;sample=null;
    }
    worker.postMessage({type:'open',port},[port]);
    return {
      fast:true,ready,complete,shutdown,zoom,fit,resize,
      paper:{el:root,scale:()=>({sx:s,sy:s}),translate:()=>({tx,ty}),setDimensions:resize,transformToFitContent:fit},
      mount(){
        host.append(root);resize();
        if(observer)return;
        observer=new ResizeObserver(resize);observer.observe(preview);
        watch=new MutationObserver(()=>{theme();request()});
        watch.observe(doc.documentElement,{attributes:true,attributeFilter:['data-theme']});
      },
      copy(){
        if(copy)return Promise.reject(Error('正在准备原理图'));
        return new Promise((resolve,reject)=>{
          copy={resolve,reject};send({type:'copy',view:{...view(),pixel:Math.max(2,view().pixel)}});
        });
      },
      drive(id,bits){commands.push([id,bits.slice().reverse().map(x=>x??'x').join('')])},
      settle(){if(commands.length&&commands.at(-1)!==null)commands.push(null)},
      get sampling(){return !!sample},
      sample(done){
        if(sample||destroyed)return false;
        const id=++commandId;sample={id,done};
        send({type:'step',commands,id});commands=[];return true;
      },
      info:()=>scene&&{level:scene.level,gateReady:scene.gateReady,nodes:scene.nodes,edges:scene.edges,scale:s,tx,ty,selected:selected?.id,painting:sending}
    };
  }
  SF.hdlScene={create};
})(window.SF);
