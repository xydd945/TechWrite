/* Message diagrams have no document/editor privileges. Run the two bundled
 * renderers in a temporary opaque sandbox and return only an image. */
(function(SF){
  'use strict';
  const libs={mermaid:['mermaid.min.js'],wave:['wavedrom.js','wavedrom-skin-default.js']};
  const sources=new Map();
  const accepts=name=>/^(?:mermaid|wavedrom|wavejson|wavedrom-json|regmap)$/.test(name);
  function bundle(kind){
    if(!sources.has(kind))sources.set(kind,Promise.all(libs[kind].map(async file=>{
      const res=await fetch(new URL('vendor/'+file,document.baseURI));
      if(!res.ok)throw Error('本地图表组件加载失败');
      return res.arrayBuffer();
    })).catch(e=>{sources.delete(kind);throw e}));
    return sources.get(kind);
  }
  function isolated(){
    'use strict';
    function load(bytes){
      return new Promise((resolve,reject)=>{
        const tag=document.createElement('script');
        const url=URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));
        tag.onload=()=>{URL.revokeObjectURL(url);resolve()};
        tag.onerror=()=>{URL.revokeObjectURL(url);reject(Error())};
        tag.src=url;document.head.append(tag);
      });
    }
    addEventListener('message',async function init(event){
      if(event.source!==parent||event.ports.length!==1)return;
      removeEventListener('message',init);
      const port=event.ports[0],{kind,source,code}=event.data;
      try{
        if(window.__TAURI_INTERNALS__||window.__TAURI__||window.ipc||window.isTauri)throw Error();
        for(const bytes of code)await load(bytes);
        let svg;
        if(kind==='mermaid'){
          window.mermaid.initialize({startOnLoad:false,securityLevel:'strict',suppressErrorRendering:true,
            htmlLabels:false,flowchart:{htmlLabels:false},theme:'neutral',fontFamily:'Segoe UI, Microsoft YaHei, sans-serif'});
          const result=await window.mermaid.render('dwChatChart',source);
          const parsed=new DOMParser().parseFromString(result.svg,'image/svg+xml');
          svg=parsed.documentElement;
        }else{
          const data=window.JSON5.parse(source);
          if(!Array.isArray(data?.signal)&&!Array.isArray(data?.reg))throw Error();
          data.config={...data.config,skin:'default'};
          const target=document.createElement('div');target.id='wave-1';document.body.append(target);
          window.WaveDrom.RenderWaveForm(1,data,'wave-',false,false);
          svg=target.querySelector('svg');
        }
        if(!svg||svg.localName!=='svg'||svg.querySelector('parsererror'))throw Error();
        // No foreign documents, external resources or script handlers.
        for(const n of svg.querySelectorAll('script,foreignObject,image,iframe,object,embed,animate,set'))n.remove();
        for(const n of [svg,...svg.querySelectorAll('*')]){
          for(const a of Array.from(n.attributes)){
            if(/^on/i.test(a.name)||/^(?:xlink:)?href$/i.test(a.name)&&!a.value.startsWith('#')||
              /url\s*\(\s*["']?(?!#)/i.test(a.value)&&!a.value.includes('url(#'))n.removeAttribute(a.name);
          }
          if(n.localName==='style'&&/@import|url\s*\(\s*['"]?(?:https?:|\/\/|data:)/i.test(n.textContent))n.remove();
        }
        svg.setAttribute('xmlns','http://www.w3.org/2000/svg');
        const box=svg.getAttribute('viewBox')?.split(/[ ,]+/).map(Number);
        if(box?.length===4&&box[2]>0&&box[3]>0){
          svg.setAttribute('width',String(Math.ceil(box[2])));svg.setAttribute('height',String(Math.ceil(box[3])));
        }
        port.postMessage({svg:new XMLSerializer().serializeToString(svg)});
      }catch{port.postMessage({failed:true})}
    });
  }
  async function draw(kind,source){
    const code=await bundle(kind);
    return new Promise((resolve,reject)=>{
      const nonce=crypto.randomUUID().replaceAll('-','');
      const frame=document.createElement('iframe'),ports=new MessageChannel();
      const timer=setTimeout(()=>end(),20000);
      function end(svg){
        clearTimeout(timer);ports.port1.close();frame.remove();
        if(svg&&typeof svg==='string'&&svg.startsWith('<svg'))resolve(svg);
        else reject(Error('图表无法解析'));
      }
      ports.port1.onmessage=e=>end(e.data?.svg);
      frame.setAttribute('sandbox','allow-scripts');frame.tabIndex=-1;frame.setAttribute('aria-hidden','true');
      frame.referrerPolicy='no-referrer';
      frame.style.cssText='position:fixed;left:-10000px;top:0;width:960px;height:720px;visibility:hidden;pointer-events:none;border:none';
      frame.addEventListener('load',()=>frame.contentWindow?.postMessage({kind,source,code},'*',[ports.port2]),{once:true});
      frame.srcdoc='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-'+nonce+'\' blob:; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'; connect-src \'none\'"><body><script nonce="'+nonce+'">('+isolated.toString()+')();<\/script>';
      document.body.append(frame);
    });
  }
  // Present the existing register model as a read-only, message-local view.
  function registers(view,source){
    const groups=SF.regmap.load('~~~regmap\n'+source+'\n~~~');
    const doc=view.ownerDocument,fragment=doc.createDocumentFragment();
    for(const group of groups)for(const block of group.tables){
      if(!block.registers.length)continue;
      const table=doc.createElement('table'),head=table.createTHead().insertRow();
      const label=table.createCaption();
      label.textContent=[group.name,block.name,block.base||group.base].filter(Boolean).join(' · ');
      for(const title of ['寄存器 / 位域','偏移 / 位段','权限','复位','说明']){
        const th=doc.createElement('th');th.textContent=title;head.append(th);
      }
      const body=table.createTBody();
      const row=(cells,kind)=>{
        const tr=body.insertRow();tr.className=kind;
        for(const text of cells)tr.insertCell().textContent=text||'—';
      };
      for(const reg of block.registers){
        row([reg.name,reg.offset,reg.access,reg.reset,reg.description],'chat-register');
        for(const field of reg.fields)row([field.name,field.bits,field.access||reg.access,field.reset,field.description],'chat-field');
      }
      fragment.append(table);
    }
    if(!fragment.childElementCount)throw Error('需要有效的寄存器定义');
    view.replaceChildren(fragment);
  }
  let chain=Promise.resolve();
  function queue(view,name,source,fallback){
    const doc=view.ownerDocument,status=doc.createElement('span');
    status.className='chat-chart-status';status.textContent='正在绘制图表…';view.append(status);
    const fail=()=>{status.textContent='图表未能显示，已保留源码。';fallback()};
    if(name==='regmap'){
      try{registers(view,source)}catch{fail()}
      return;
    }
    function start(){
      chain=chain.then(async()=>{
        if(!view.isConnected)return;
        const svg=await draw(name==='mermaid'?'mermaid':'wave',source);
        if(!view.isConnected)return;
        const img=doc.createElement('img');
        img.alt=name+' 图表';img.title='单击切换原始大小';
        img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
        await img.decode();
        if(name==='mermaid'&&SF.diagramZoom){
          view.dataset.diagram='mermaid';view.tabIndex=0;img.draggable=false;
          img.title='Ctrl 加滚轮缩放，拖动平移，单击切换原始大小，双击展开大图';
          view.onclick=e=>SF.diagramZoom.toggleActual(view,e);
        }else img.onclick=()=>img.classList.toggle('expanded');
        const log=view.closest('.agent-log');
        const pinned=log&&log.scrollHeight-log.clientHeight-log.scrollTop<60;
        view.replaceChildren(img);if(pinned)log.scrollTop=log.scrollHeight;
      }).catch(fail);
    }
    if(!doc.defaultView?.IntersectionObserver){setTimeout(start,0);return}
    const observer=new doc.defaultView.IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)){observer.disconnect();start()}
    },{rootMargin:'320px'});
    observer.observe(view);
  }
  SF.chatDiagram={accepts,queue};
})(window.SF=window.SF||{});
