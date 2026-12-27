/* Only this trusted bridge runs in the opaque sandbox frame. Extension code
   runs in a dedicated worker, without a Window, a Tauri handle or a file API. */
(function(SF){
  'use strict';
  function workerAPI(){
    const handlers=new Map(),calls=new Map();
    let next=0;
    const send=(type,data)=>postMessage({type,...data});
    const on=(type,key,fn)=>{
      const name=type+':'+key;
      if(typeof fn!=='function'||handlers.has(name))throw Error('Duplicate or invalid handler '+name);
      handlers.set(name,fn);
    };
    const request=(service,method,params)=>new Promise((resolve,reject)=>{
      const id=++next;
      calls.set(id,{resolve,reject});
      send('request',{id,service,method,params});
    });
    self.onmessage=async e=>{
      const p=e.data;
      if(p.type==='result'){
        const promise=calls.get(p.id);calls.delete(p.id);
        if(promise)(p.error?promise.reject:promise.resolve)(p.error?Error(p.error):p.value);
        return;
      }
      const fn=handlers.get(p.type+':'+p.key);
      try{
        if(!fn && !['ready','selection','action'].includes(p.type))throw Error('Handler not registered · '+p.key);
        const value=await fn?.(p.value);
        send('reply',{id:p.id,value});
      }catch(err){send('reply',{id:p.id,error:String(err?.message||err).slice(0,500)});}
    };
    return Object.freeze({
      ready:fn=>on('ready','',fn),
      onAction:(key,fn)=>on('action',key,fn),
      onCommand:(key,fn)=>on('command',key,fn),
      onSelection:fn=>on('selection','',fn),
      decoder:(key,fn)=>on('decode',key,fn),
      view:html=>send('view',{html:String(html)}),
      text:(id,value)=>send('text',{id,text:String(value)}),
      plot:(id,values)=>send('plot',{id,values}),
      status:text=>send('status',{text:String(text)}),
      service:(service,method,params)=>request(service,method,params),
      storage:Object.freeze({get:key=>request('storage','get',{key}),set:(key,value)=>request('storage','set',{key,value})}),
      installed:()=>send('boot',{handlers:[...handlers.keys()]})
    });
  }
  function frameBridge(){
    const root=document.getElementById('view');
    const allowed=new Set('article section header main footer div span h1 h2 h3 h4 p label small strong em b i hr br ul ol li table thead tbody tfoot tr th td input button meter progress select option textarea details summary output canvas pre code svg g path circle line rect polyline polygon text'.split(' '));
    const attribute=/^(?:id|class|tabindex|title|lang|dir|for|name|data-(?:action|field)|aria-[a-z-]+|placeholder|value|checked|selected|disabled|open|readonly|min|max|step|colspan|rowspan|rows|cols|width|height|type|role|viewbox|cx|cy|r|x|y|x[12]|y[12]|d|fill|stroke|stroke-width|points|transform)$/i;
    const plots=new Map();
    let mirror;
    const controls=()=>[...root.querySelectorAll('input,select,textarea,details')];
    const state=()=>controls().map(el=>[el.value,el.checked,el.open]);
    function restore(values){
      controls().forEach((element,i)=>{
        const v=values[i];if(!v)return;
        if(v[0]!==undefined)element.value=v[0];
        if(v[1]!==undefined)element.checked=v[1];
        if(v[2]!==undefined)element.open=v[2];
      });
    }
    function view(html){
      plots.clear();
      const template=document.createElement('template');
      template.innerHTML=html;
      for(const element of template.content.querySelectorAll('*')){
        const tag=element.localName.toLowerCase();
        if(!allowed.has(tag)){element.remove();continue;}
        for(const {name} of [...element.attributes])if(!attribute.test(name))element.removeAttribute(name);
        if(tag==='input'&&!['text','number','range','checkbox','radio','color','search'].includes(element.type))element.type='text';
      }
      root.replaceChildren(template.content);
    }
    function plot(node,v){
      if(!node || node.localName!=='canvas'||!v?.length)return;
      const w=node.width=Math.min(4096,Math.max(1,node.clientWidth||400)*devicePixelRatio);
      const h=node.height=Math.min(2048,Math.max(1,node.clientHeight||100)*devicePixelRatio);
      let low=Infinity,high=-Infinity;
      for(const x of v)if(Number.isFinite(x)){low=Math.min(x,low);high=Math.max(x,high);}
      const c=node.getContext('2d');c.strokeStyle=getComputedStyle(node).color;
      c.lineWidth=1.5*devicePixelRatio;c.beginPath();
      let pen=false;
      for(let i=0;i<v.length;i++){
        if(!Number.isFinite(v[i])){pen=false;continue;}
        c[pen?'lineTo':'moveTo'](w*i/Math.max(1,v.length-1),h-5-(h-10)*(v[i]-low)/(high-low||1));
        pen=true;
      }
      c.stroke();
    }
    function theme(tokens){for(const [key,color] of Object.entries(tokens))document.documentElement.style.setProperty('--'+key,color);}
    function start(e){
      if(e.source!==parent||!e.ports[0]||e.data?.type!=='dw-init')return;
      removeEventListener('message',start);
      const port=e.ports[0],spec=e.data;
      theme(spec.theme);
      const style=document.createElement('style');style.textContent=spec.css;document.head.append(style);
      view(spec.html);

      let userEvent=0;
      function handle(event){
        const button=event.target.closest('[data-action]');
        if(!button)return;
        if(event.type==='click'&&!(button.matches('button,[role=button]')))return;
        if(event.type==='change'&&button.matches('button,[role=button]'))return;
        const fields=Object.create(null);
        for(const field of root.querySelectorAll('[data-field]')){
          fields[field.dataset.field]=field.type==='checkbox'?field.checked:field.value;
        }
        port.postMessage({type:'action',key:button.dataset.action,value:{fields,value:button.value,id:button.id,sequence:++userEvent}});
      }
      root.addEventListener('click',handle);root.addEventListener('change',handle);
      function display(data){
        if(data.type==='view'){view(data.html);return;}
        if(data.type==='theme'){theme(data.theme);return;}
        if(data.type==='text'||data.type==='plot'){
          const target=document.getElementById(String(data.id));
          if(target && root.contains(target)){
            if(data.type==='text')target.textContent=data.text;
            else{plots.set(String(data.id),data.values);plot(target,data.values);}
          }
          return;
        }
      }
      // A pop-out gets only a rendering port. The isolated worker and its
      // pending service requests stay in the original, connected document.
      if(spec.viewer){
        root.addEventListener('input',()=>port.postMessage({type:'controls',values:state()}));
        root.addEventListener('change',()=>port.postMessage({type:'controls',values:state()}));
        port.onmessage=({data})=>{
          if(data.type==='initial'){
            view(data.html);restore(data.controls);
            for(const [id,values] of data.plots)display({type:'plot',id,values});
            port.postMessage({type:'viewer-ready'});
          }else display(data);
        };
        return;
      }
      const url=URL.createObjectURL(new Blob([spec.program],{type:'text/javascript'}));
      let worker;
      const failed=message=>port.postMessage({type:'fatal',message});
      try{worker=new Worker(url);}catch(error){failed(error.message);return;}
      worker.onerror=error=>failed(error.message||'插件运行失败');
      worker.onmessage=({data})=>{
        if(!data||typeof data!=='object')return;
        if(data.type==='boot')URL.revokeObjectURL(url);
        if(['view','text','plot'].includes(data.type)){
          display(data);mirror?.postMessage(data);return;
        }
        if(['boot','reply','request','status'].includes(data.type))port.postMessage(data);
      };
      port.onmessage=({data,ports})=>{
        if(data.type==='dispose'){mirror?.close();worker.terminate();URL.revokeObjectURL(url);port.close();}
        else if(data.type==='viewer'){
          mirror?.close();mirror=ports[0];
          if(!mirror)return;
          mirror.onmessage=({data})=>{
            if(data.type==='viewer-ready')port.postMessage({type:'viewer-ready'});
            if(data.type==='controls')restore(data.values);
            if(data.type==='action')port.postMessage(data);
          };
          mirror.postMessage({type:'initial',html:root.innerHTML,controls:state(),plots:[...plots]});
        }
        else if(data.type==='theme'){theme(data.theme);mirror?.postMessage(data);}
        else worker.postMessage(data);
      };
    }
    addEventListener('message',start);
  }

  const baseCSS=':root{color-scheme:light dark}*{box-sizing:border-box}body{font:13px/1.5 "Segoe UI","Microsoft YaHei UI",sans-serif;color:var(--fg);background:var(--bg);margin:0}button,input,select,textarea{font:inherit;color:inherit;background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:5px 8px}button{cursor:pointer}button:hover{color:var(--accent)}';
  function theme(){
    const styles=getComputedStyle(document.body);
    return Object.fromEntries(Object.entries({bg:'paper',panel:'paper-2',line:'line',fg:'ink',muted:'ink-soft',accent:'accent'}).map(([k,v])=>[k,styles.getPropertyValue('--'+v)]));
  }
  const documentText='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; worker-src blob:; style-src \'unsafe-inline\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'"><style>'+baseCSS+'</style><main id="view"></main><script>('+frameBridge.toString()+')();<\/script>';
  async function create(spec,dispatch) {
    const frame=document.createElement('iframe');
    frame.className='wb-sandbox';frame.title=spec.manifest.title;
    frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='no-referrer';
    const channel=new MessageChannel(),port=channel.port1,pending=new Map();
    let active=false,disposed=false,next=0,resolveBoot,rejectBoot;
    const boot=new Promise((resolve,reject)=>{resolveBoot=resolve;rejectBoot=reject;});
    const timer=setTimeout(()=>fail('插件启动超时'),6000);
    let viewer=null;
    function park(){
      if(viewer){viewer.remove();viewer=null;port.postMessage({type:'viewer'});}
      const hold=document.getElementById('dock-hold');
      if(frame.isConnected&&frame.parentNode!==hold)hold.moveBefore(frame,null);
    }
    function showIn(node){
      if(viewer&&viewer.parentNode===node)return;
      park();
      const doc=node.ownerDocument;
      viewer=doc.createElement('iframe');
      viewer.className=frame.className;viewer.title=frame.title;
      viewer.setAttribute('sandbox','allow-scripts');viewer.referrerPolicy='no-referrer';
      const target=viewer;
      viewer.addEventListener('load',()=>{
        if(disposed||viewer!==target)return;
        const sync=new MessageChannel();
        port.postMessage({type:'viewer'},[sync.port1]);
        doc.defaultView.dwPanelViewer(target,{type:'dw-init',viewer:true,theme:theme(),css:spec.css,html:''},sync.port2);
      },{once:true});
      viewer.srcdoc=documentText;node.replaceChildren(viewer);
    }
    function dispose(){
      if(disposed)return;
      viewer?.remove();viewer=null;
      disposed=true;active=false;clearTimeout(timer);
      port.postMessage({type:'dispose'});port.close();frame.remove();
      for(const item of pending.values()){clearTimeout(item.timer);item.reject(Error('插件已停止'));}
      pending.clear();observer.disconnect();
    }
    function fail(message){
      if(disposed)return;
      rejectBoot(Error(message));if(active)dispatch({type:'fatal',message});dispose();
    }
    async function call(type,key='',value=null) {
      if(!active||disposed)throw Error('插件已停止');
      if(pending.size>=32)throw Error('插件请求过多，请稍后再试');
      const id=++next;
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);reject(Error('插件调用超时'));fail('插件无响应，已停止');},8000);
        pending.set(id,{timer,resolve,reject});
        try{port.postMessage({type,key,value,id});}
        catch(err){clearTimeout(timer);pending.delete(id);reject(err);}
      });
    }
    const observer=new MutationObserver(()=>port.postMessage({type:'theme',theme:theme()}));
    port.onmessage=async({data})=>{
      if(disposed || !data)return;
      if(data.type==='viewer-ready'){if(viewer)viewer.dataset.ready='1';return;}
      if(data.type==='fatal'){fail(String(data.message).slice(0,256));return;}
      if(data.type==='boot'){
        if(active)return;
        const wanted=spec.manifest.commands.map(c=>'command:'+c.id).concat(spec.manifest.decoders.map(d=>'decode:'+d.id));
        if(!Array.isArray(data.handlers)||wanted.some(n=>!data.handlers.includes(n)))return fail('命令或解码器缺少实现');
        clearTimeout(timer);resolveBoot();return;
      }
      if(!active)return;
      if(data.type==='action')return call('action',data.key,data.value).catch(e=>SF.toast(e.message));
      if(data.type==='reply'){
        const entry=pending.get(data.id);
        if(!entry)return;
        clearTimeout(entry.timer);pending.delete(data.id);
        if(data.error)entry.reject(Error(String(data.error).slice(0,512)));else entry.resolve(data.value);
        return;
      }
      if(data.type==='request'){
        try{port.postMessage({type:'result',id:data.id,value:await dispatch(data)});}
        catch(err){port.postMessage({type:'result',id:data.id,error:String(err?.message||err).slice(0,230)});}
      }else if(data.type==='status')dispatch(data);
    };
    frame.addEventListener('load',()=>{
      if(disposed)return;
      const program='"use strict";\nconst DW=('+workerAPI.toString()+')();\n'+spec.main+'\nDW.installed();';
      frame.contentWindow.postMessage({type:'dw-init',theme:theme(),program,html:spec.html,css:spec.css},'*',[channel.port2]);
    },{once:true});
    frame.srcdoc=documentText;
    document.getElementById('dock-hold').append(frame);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    try{await boot;}catch(err){dispose();throw err;}
    return {frame,call,dispose,park,showIn,activate(){active=true;return call('ready');}};
  }
  SF.panelRuntime={create};
})(window.SF);
