/* A report tab owns one sandbox and a page history. Only the host resolves
   paths and talks to the workspace/SFTP reader; the page has no file API. */
(function(root){
  'use strict';
  const SF=root.SF;
  const pageName=name=>/\.html?$/i.test(name);
  const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',bmp:'image/bmp',webp:'image/webp',
    avif:'image/avif',svg:'image/svg+xml',ico:'image/x-icon',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',
    otf:'font/otf',js:'text/javascript',mjs:'text/javascript',css:'text/css'};
  const extension=s=>s.split('.').at(-1).toLowerCase();
  function resolve(base,href){
    if(typeof href!=='string')return null;
    const value=href.trim();
    if(!value||/^[\\/]|^[a-z][\w+.-]*:|[\x00-\x1f\\]/i.test(value))return null;
    const hash=value.indexOf('#');
    const path=(hash<0?value:value.slice(0,hash)).split('?')[0];
    let anchor='';
    try{
      if(hash>=0)anchor=decodeURIComponent(value.slice(hash+1));
      if(!path)return {file:base,anchor};
      const parts=base.split('/');parts.pop();
      const route=decodeURIComponent(path);
      if(/^[\\/]|[:\\\x00-\x1f?*|"<>]/.test(route))return null;
      for(const part of route.split('/')){
        if(!part||part==='.')continue;
        if(part==='..'){if(!parts.length)return null;parts.pop();continue;}
        if(part.startsWith('.')||/[. ]$/.test(part))return null;
        parts.push(part);
      }
      if(route.endsWith('/'))parts.push('index.html');
      return {file:parts.join('/'),anchor};
    }catch{return null;}
  }
  function decode(bytes){
    if(typeof bytes==='string')return bytes;
    const data=new Uint8Array(bytes);
    const header=new TextDecoder().decode(data.subarray(0,2048));
    const charset=header.match(/<meta\b[^>]*charset\s*=\s*["']?\s*([\w.-]+)/i)?.[1]||
      header.match(/^\s*@charset\s+["']([\w.-]+)/i)?.[1];
    let encoding=data[0]===255&&data[1]===254?'utf-16le':data[0]===254&&data[1]===255?'utf-16be':charset||'utf-8';
    try{return new TextDecoder(encoding).decode(data);}
    catch{return new TextDecoder().decode(data);}
  }
  if(typeof module==='object'&&module.exports){module.exports={resolve,decode};return;}
  function asData(bytes,type){
    return new Promise((success,fail)=>{
      const reader=new FileReader();
      reader.onload=()=>success(reader.result);reader.onerror=()=>fail(reader.error);
      reader.readAsDataURL(new Blob([bytes],{type}));
    });
  }
  async function replaceAsync(value,pattern,fn){
    const parts=[];let offset=0;
    for(const m of value.matchAll(pattern)){
      parts.push(value.slice(offset,m.index),fn(m));
      offset=m.index+m[0].length;
    }
    parts.push(value.slice(offset));
    return (await Promise.all(parts)).join('');
  }
  function inputs(tab){
    const entry=tab.remote?.path||tab.path;
    const workspace=SF.lab.project();
    const file=tab.temp?tab.fileName:tab.remote?SF.basename(entry):SF.sessionStore.relative(workspace,entry);
    if(!file||!pageName(file))throw Error('请从工作区或远端连接打开 HTML 报告');
    return {file,async read(name){
      if(tab.temp){
        if(name!==file)throw Error('临时文件没有目录权限，请从工作区打开报告');
        return tab.file.arrayBuffer();
      }
      if(tab.remote?.offline)throw Error('连接已断开，请重新连接后刷新');
      if(!tab.remote&&workspace!==SF.lab.project())throw Error('工作区已切换');
      const sessionId=tab.remote?.sessionId||null;
      const bytes=await SF.api.invoke('html_report_read',{entry,file:name,sessionId});
      if(bytes==null)throw Error('没有可读的报告内容');
      if(sessionId&&sessionId!==tab.remote.sessionId)throw Error('远端连接已变化，请刷新');
      return bytes;
    }};
  }
  // Disconnected documents have no active browsing context. Resolve linked
  // resources before serializing, never insert report markup into the app.
  async function prepare(source,file,interactive,valid){
    const cache=new Map(),missing=new Set(),pending=[];
    let count=0,weight=0;
    const abort=()=>new DOMException('报告切换','AbortError');
    function pump(){
      while(count<5&&pending.length){
        const job=pending.shift();
        if(!valid()){job.fail(abort());continue;}
        count++;
        source.read(job.name).then(bytes=>{
          if(!valid())throw abort();
          weight+=bytes.byteLength??bytes.length*2;job.ok(bytes);
        }).catch(job.fail).finally(()=>{count--;pump();});
      }
    }
    function load(name){
      if(!cache.has(name))cache.set(name,new Promise((ok,fail)=>{pending.push({name,ok,fail});pump();}));
      return cache.get(name);
    }
    const packed=new Map();
    async function asset(base,href,kind){
      if(!href||href.startsWith('#'))return href||'';
      if(/^data:(?:image\/|font\/|application\/(?:font|x-font))/i.test(href)&&kind==='media')return href;
      const to=resolve(base,href);
      const ext=to&&extension(to.file);
      const good=Object.hasOwn(mime,ext)&&(kind==='script'?['js','mjs'].includes(ext):/^(image|font)\//.test(mime[ext]));
      if(!good){missing.add(href);return '';}
      try{
        if(!packed.has(to.file))packed.set(to.file,load(to.file).then(b=>asData(b,mime[ext])));
        return await packed.get(to.file)+(to.anchor?'#'+encodeURIComponent(to.anchor):'');
      }catch{missing.add(to.file);return '';}
    }
    async function css(text,base,parents){
      // A CSS import is relative to its own sheet. Avoid following cycles.
      const rule=/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s;)]+))\s*\)?\s*([^;]*);|url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;
      return replaceAsync(text,rule,async m=>{
        if(m[0].startsWith('@')){
          const name=m[1]||m[2]||m[3],to=resolve(base,name);
          if(!to||extension(to.file)!=='css'){missing.add(name);return '';}
          if(parents.includes(to.file))return '';
          try{
            const sheet=await css(decode(await load(to.file)),to.file,parents.concat(to.file));
            return m[4]?.trim()?'@media '+m[4]+'{'+sheet+'}':sheet;
          }catch{missing.add(to.file);return '';}
        }
        const value=await asset(base,m[5]||m[6]||m[7]||'','media');
        return 'url('+JSON.stringify(value)+')';
      });
    }
    const text=decode(await load(file));
    const doc=document.implementation.createHTMLDocument('');
    doc.documentElement.innerHTML=text;
    let scripts=doc.querySelectorAll('script').length;
    const tasks=[];
    for(const el of doc.querySelectorAll('base,meta,iframe,frame,frameset,object,embed,portal,applet,template,link:not([rel~="stylesheet" i])'))el.remove();
    for(const el of doc.querySelectorAll('*')){
      const tag=el.localName.toLowerCase();
      if(tag==='script'&&!interactive){el.remove();continue;}
      for(const key of el.getAttributeNames()){
        if(/^on/i.test(key))scripts++;
        if(/^(?:srcset|imagesrcset|srcdoc|ping|action|formaction|target|download|nonce|integrity|autofocus|autoplay|manifest|crossorigin|formtarget|http-equiv|data-dw-link)$/i.test(key)||
            !interactive&&/^on/i.test(key))el.removeAttribute(key);
      }
      if(tag==='link'){
        const href=el.getAttribute('href'),to=resolve(file,href);
        const style=doc.createElement('style');
        if(el.media)style.media=el.media;
        el.replaceWith(style);
        if(!to||extension(to.file)!=='css'){missing.add(href);continue;}
        tasks.push(load(to.file).then(b=>css(decode(b),to.file,[to.file])).then(s=>style.textContent=s.replace(/<\/style/gi,'<\\/style'))
          .catch(()=>missing.add(to.file)));
        continue;
      }
      if(tag==='style')tasks.push(css(el.textContent,file,[]).then(s=>el.textContent=s.replace(/<\/style/gi,'<\\/style')));
      if(el.hasAttribute('style')&&/url\(/i.test(el.getAttribute('style')))
        tasks.push(css(el.getAttribute('style'),file,[]).then(s=>el.setAttribute('style',s)));
      for(const key of ['src','href','xlink:href','background','poster']){
        if(!el.hasAttribute(key))continue;
        const href=el.getAttribute(key);el.removeAttribute(key);
        if(tag==='a'||tag==='area'){
          if(!/^\s*javascript:/i.test(href)){
            el.setAttribute('data-dw-link',href);el.setAttribute('href','#');
            if(!el.hasAttribute('title'))el.setAttribute('title',href);
          }
        }else if(tag==='script'&&interactive){
          tasks.push(asset(file,href,'script').then(value=>{if(value)el.setAttribute('src',value);else el.remove();}));
        }else if(tag==='img'||tag==='image'||tag==='input'||key==='poster'||key==='background'||tag==='use'){
          tasks.push(asset(file,href,'media').then(value=>{if(value)el.setAttribute(key,value);}));
        }
      }
    }
    await Promise.all(tasks);
    if(!valid())throw abort();
    return {doc,weight,scripts,missing:missing.size};
  }
  // Runs first in the sandbox. The private port carries navigation and
  // presentation only. The report never receives the project's absolute path.
  function bridge(ticket){
    const channel=new MessageChannel(),port=channel.port1;
    const send=(type,fields={})=>port.postMessage({type,...fields});
    const mark=document.currentScript;
    const listen=(type,fn)=>window.addEventListener(type,fn,true);
    let ready=false,frame=0,query='',matches=[],index=-1,origin=null;
    const scroll=()=>{
      if(!ready||frame)return;
      frame=requestAnimationFrame(()=>{frame=0;send('position',{left:scrollX,top:scrollY});});
    };
    function locate(data){
      if(data.anchor){
        const node=document.getElementById(data.anchor)||document.getElementsByName(data.anchor)[0];
        if(node){node.scrollIntoView();return;}
      }
      window.scrollTo(data.left||0,data.top||0);
    }
    function find(text,step){
      if(!step||text!==query){
        query=text;matches=[];index=-1;
        if(!text)origin=null;
        else if(origin==null)origin=scrollY+innerHeight/2;
        const selection=getSelection();selection?.removeAllRanges();
        if(text){
          const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
          const needle=text.toLowerCase();
          for(let node;(node=walker.nextNode());){
            if(node.parentElement?.closest('script,style,noscript,template,[hidden]'))continue;
            const hay=node.data.toLowerCase();
            let i=hay.indexOf(needle);
            if(i===-1||!node.parentElement?.getClientRects().length)continue;
            while(i!==-1){matches.push([node,i]);i=hay.indexOf(needle,i+needle.length);}
          }
        }
      }
      if(matches.length){
        const range=document.createRange();
        if(index===-1){
          let low=0,high=matches.length;
          function y(i){
            const [node,offset]=matches[i];
            range.setStart(node,offset);range.setEnd(node,Math.min(node.length,offset+text.length));
            const rect=range.getBoundingClientRect();
            return rect.top+scrollY+rect.height/2;
          }
          while(low<high){const mid=(low+high)>>1;if(y(mid)<origin)low=mid+1;else high=mid;}
          index=low===matches.length||low&&origin-y(low-1)<y(low)-origin?low-1:low;
        }else index=(index+(step||1)+matches.length)%matches.length;
        const [node,offset]=matches[index];
        if(!node.isConnected||offset+text.length>node.length){find(text,0);return;}
        range.setStart(node,offset);range.setEnd(node,offset+text.length);
        const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
        node.parentElement.scrollIntoView({block:'center',inline:'nearest'});
      }
      send('matches',{count:matches.length,index:index+1});
    }
    port.onmessage=({data})=>{
      if(data.type==='zoom')document.documentElement.style.zoom=data.zoom;
      if(data.type==='position'){
        // Defer the initial anchor until the zoomed viewport is laid out.
        // Tell the host when it is safe to remove the loading indicator.
        if(data.initial)requestAnimationFrame(()=>{locate(data);send('positioned')});
        else locate(data);
      }
      if(data.type==='find')find(data.text,data.step);
    };
    listen('click',ev=>{
      const a=ev.target.closest?.('a,area');
      if(!a)return;
      const href=a.getAttribute('data-dw-link')||a.getAttribute('href');
      if(!href)return;
      ev.preventDefault();
      if(ev.isTrusted&&href!=='#')send('link',{href,newTab:ev.ctrlKey||ev.metaKey});
    });
    listen('submit',ev=>ev.preventDefault());
    listen('keydown',ev=>{
      if(!ev.isTrusted)return;
      if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='f'){
        ev.preventDefault();send('search');
      }else if(ev.altKey&&['ArrowLeft','ArrowRight'].includes(ev.key)){
        ev.preventDefault();send(ev.key==='ArrowLeft'?'back':'forward');
      }
    });
    listen('scroll',scroll);
    listen('load',ev=>{if(ev.target===document){ready=true;send('ready');}});
    parent.postMessage({report:ticket},'*',[channel.port2]);
    mark.remove();
  }
  function frameSource(parsed,ticket,interactive){
    const {doc}=parsed;
    const policy=doc.createElement('meta');
    policy.httpEquiv='Content-Security-Policy';
    policy.content="default-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; "+
      "img-src data: blob:; font-src data:; style-src 'unsafe-inline' data:; script-src "+
      (interactive?"'unsafe-inline' data:":"'nonce-"+ticket+"'")+";";
    const first=doc.createElement('script');first.setAttribute('nonce',ticket);
    first.textContent='('+bridge.toString()+')('+JSON.stringify(ticket)+');';
    doc.head.prepend(policy,first);
    const inner='<!doctype html>'+doc.documentElement.outerHTML;
    if(!interactive)return inner;
    // The extra parent only exists in interactive mode. Restrict even
    // script-initiated frame navigation to the embedded document.
    const wrapper=document.implementation.createHTMLDocument('');
    const guard=wrapper.createElement('meta');
    guard.httpEquiv='Content-Security-Policy';
    guard.content="default-src 'none';frame-src about:;img-src data: blob:;style-src 'unsafe-inline' data:;font-src data:;script-src 'unsafe-inline' data:;base-uri 'none';form-action 'none'";
    const relay=wrapper.createElement('script');
    function mount(content,key){
      // Fail closed on hosts which inject native IPC into untrusted frames.
      if(window.__TAURI_INTERNALS__||window.__TAURI__||window.ipc||window.isTauri){
        parent.postMessage({report:key,blocked:true},'*');return;
      }
      const frame=document.createElement('iframe');
      frame.style.cssText='position:fixed;inset:0;width:100%;height:100%;border:none';
      frame.setAttribute('sandbox','allow-scripts');frame.title='交互报告';
      window.addEventListener('message',function send(e){
        if(e.source!==frame.contentWindow||!e.ports.length)return;
        window.removeEventListener('message',send);parent.postMessage(e.data,'*',[e.ports[0]]);
      });
      frame.srcdoc=content;document.body.append(frame);
    }
    relay.textContent='('+mount.toString()+')('+JSON.stringify(inner).replaceAll('<','\\u003c')+','+JSON.stringify(ticket)+');';
    wrapper.head.append(guard);wrapper.body.append(relay);
    return '<!doctype html>'+wrapper.documentElement.outerHTML;
  }

  let current=null;
  const clampZoom=n=>Math.max(.25,Math.min(4,n||1));
  function create(tab){
    const {el,btn}=SF.workbench;
    const source=inputs(tab);
    const layer=el('section','html-reader');
    const toolbar=el('div','report-tools'),address=el('span','report-path'),badge=el('span','report-mode');
    const view=el('div','report-body'),notice=el('div','report-notice'),status=el('div','report-status');
    const findBar=el('div','report-search'),query=el('input'),matches=el('output');
    const history=[{file:source.file,top:0,left:0,...tab.htmlState}];
    let cursor=0,zoom=clampZoom(tab.htmlState?.zoom),epoch=0,dead=false,active=false;
    let frame,port,cancelConnect,searchTimer,weight=0,interactive=false,ready=false;
    const page=()=>history[cursor];
    const send=data=>port?.postMessage(data);
    function snapshot(){return {...page(),zoom};}
    function remember(){
      if(dead)return;
      tab.htmlState=snapshot();
      if(active&&!tab.temp&&!tab.remote)SF.sessions?.schedule();
    }
    function button(id,label,icon,action){
      const b=btn(label,icon,action,'report-action');b.dataset.report=id;
      return b;
    }
    function alertUser(text){notice.textContent=text;notice.hidden=!text;}
    function refresh(){
      const name=page().file;
      address.textContent=name;address.title=name;
      back.disabled=cursor===0;forward.disabled=cursor===history.length-1;
      smaller.disabled=zoom<=.25;larger.disabled=zoom>=4;
      zoomButton.textContent=Math.round(zoom*100)+'%';
      badge.textContent=interactive?'交互已开启':'只读';
      badge.classList.toggle('trusted',interactive);
      scriptButton.textContent=interactive?'关闭交互':'开启交互';
      scriptButton.setAttribute('aria-pressed',String(interactive));
    }
    function zoomTo(value){
      zoom=clampZoom(Math.round(value*100)/100);
      send({type:'zoom',zoom});refresh();remember();
    }
    function find(step=0){
      if(!ready)return;
      send({type:'find',text:query.value,step});
    }
    function search(){
      findBar.hidden=false;query.focus();query.select();
    }
    function dismiss(){
      findBar.hidden=true;query.value='';matches.textContent='';
      clearTimeout(searchTimer);find();frame?.focus();
    }
    function clear(){
      cancelConnect?.();cancelConnect=null;
      port?.close();port=null;
      frame?.remove();frame=null;ready=false;interactive=false;weight=0;
    }
    function jump(offset){
      const next=cursor+offset;
      if(next>=0&&next<history.length)load(history[next],{index:next});
    }
    function follow(href,newTab){
      const dest=resolve(page().file,href);
      if(!dest||!pageName(dest.file)){alertUser('仅支持报告内的 HTML 链接和页内定位。');return;}
      if(tab.temp&&dest.file!==source.file){alertUser('请从工作区打开报告目录，再浏览关联页面。');return;}
      if(newTab&&!tab.temp&&!tab.remote&&dest.file!==page().file){
        const path=SF.sessionStore.resolve(SF.lab.project(),dest.file);
        if(path)SF.appActions.openDocByPath(path);
        return;
      }
      if(dest.file===page().file){
        history.splice(cursor+1,Infinity,dest);cursor++;
        send({type:'position',...dest});remember();refresh();return;
      }
      load(dest,{push:true});
    }
    async function load(dest,{push=false,index=null,allow=false}={}){
      const token=++epoch,valid=()=>!dead&&token===epoch;
      status.hidden=false;status.textContent='正在读取 '+dest.file+'…';alertUser('');
      scriptButton.disabled=true;
      try{
        const reading=prepare(source,dest.file,allow,valid);
        SF.jobs?.track?.(reading,{title:'HTML 报告',stage:'加载资源',file:dest.file,panel:'editor'});
        const parsed=await reading;
        if(!valid())return;
        if(allow&&!active){status.hidden=true;scriptButton.disabled=false;return;}
        const ticket=crypto.randomUUID().replaceAll('-','');
        const html=frameSource(parsed,ticket,allow);
        const windowOfLayer=layer.ownerDocument.defaultView;
        clear();
        if(push){history.splice(cursor+1,Infinity,dest);cursor++;}
        if(index!==null)cursor=index;
        weight=parsed.weight;interactive=allow;
        frame=layer.ownerDocument.createElement('iframe');
        frame.className='report-frame';frame.setAttribute('sandbox','allow-scripts');
        frame.setAttribute('referrerpolicy','no-referrer');
        frame.title='HTML 报告 · '+dest.file;
        const connect=event=>{
          if(event.source!==frame?.contentWindow||event.data?.report!==ticket)return;
          if(event.data.blocked){
            cancelConnect();
            load(page()).then(()=>alertUser('当前环境无法隔离桌面接口，已恢复只读模式。'));
            return;
          }
          if(event.ports.length!==1)return;
          cancelConnect();port=event.ports[0];
          port.onmessage=({data})=>{
            if(dead||!frame||!data)return;
            if(data.type==='ready'){
              send({type:'zoom',zoom});send({type:'position',...page(),initial:true});
            }else if(data.type==='positioned'){
              ready=true;status.hidden=true;
              if(query.value)find();
              if(active)SF.viewerPersist.trim(layer.parentNode);
            }else if(data.type==='position'&&ready&&Number.isFinite(data.top)&&Number.isFinite(data.left)){
              Object.assign(page(),{top:data.top,left:data.left,anchor:''});remember();
            }else if(data.type==='matches'){
              matches.textContent=query.value?(data.index+' / '+data.count):'';
            }else if(active){
              if(data.type==='link')follow(data.href,data.newTab);
              else if(data.type==='search')search();
              else if(data.type==='back')jump(-1);
              else if(data.type==='forward')jump(1);
            }
          };
        };
        cancelConnect=()=>windowOfLayer.removeEventListener('message',connect);
        windowOfLayer.addEventListener('message',connect);
        frame.srcdoc=html;view.replaceChildren(frame);
        scriptButton.hidden=!parsed.scripts&&!allow;scriptButton.disabled=false;
        if(parsed.missing)alertUser(parsed.missing+' 个资源未加载，请检查相对路径。外部资源已阻止。');
        refresh();remember();
      }catch(e){
        if(!valid())return;
        status.hidden=true;scriptButton.disabled=false;
        alertUser('读取失败 · '+String(e?.message||e)+'。可点击刷新重试。');
      }
    }
    function allowScripts(){
      if(interactive){load(page());return;}
      const token=epoch;
      const prompt=SF.lab.modal('仅为本页开启脚本？',{
        text:'仅对自己生成或已核实来源的报告开启。页面可运行内联脚本和报告目录中的 JavaScript，可能占用较多资源。刷新、切换报告页或重开后需再次确认。',
        apply:'信任并开启',submit(){
          if(token!==epoch||dead||!active)throw Error('报告已切换');
          return load(page(),{allow:true});
        }
      });
      prompt.body.append(el('code','',page().file));
      prompt.show(prompt.foot.querySelector('button'));
    }
    const back=button('back','后退 · Alt+←','back',()=>jump(-1));
    const forward=button('forward','前进 · Alt+→','back',()=>jump(1));
    const reload=button('refresh','刷新报告','refresh',()=>load(page()));
    const smaller=button('out','缩小',null,()=>zoomTo(zoom-.1));smaller.textContent='−';
    const zoomButton=button('zoom','还原缩放',null,()=>zoomTo(1));
    const larger=button('in','放大',null,()=>zoomTo(zoom+.1));larger.textContent='+';
    const scriptButton=button('scripts','仅本页交互',null,allowScripts);scriptButton.hidden=true;
    toolbar.setAttribute('role','toolbar');toolbar.setAttribute('aria-label','HTML 阅读器');
    toolbar.append(back,forward,reload,address,badge,scriptButton,button('find','查找 · Ctrl+F','search',search),smaller,zoomButton,larger);
    query.type='search';query.placeholder='查找报告内容';query.setAttribute('aria-label',query.placeholder);
    query.oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(find,120);};
    query.onkeydown=e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dismiss();}
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();find(e.shiftKey?-1:1);}
    };
    findBar.hidden=true;
    findBar.append(query,matches,button('prev','上一处','upSmall',()=>find(-1)),
      button('next','下一处','downSmall',()=>find(1)),button('close','关闭查找','close',dismiss));
    notice.hidden=true;notice.setAttribute('role','status');
    layer.append(toolbar,findBar,notice,view,status);
    const controller=layer.__report={snapshot,search,reload:()=>load(page()),restore(state){
      if(!state||dead)return;
      zoomTo(state.zoom);
      if(page().file!==state.file)load({...state},{push:true});
      else{Object.assign(page(),state);send({type:'position',...state});}
    }};
    layer.__weight=()=>weight;
    layer.__setActive=value=>{
      active=value;
      if(value){
        current=controller;
        if(!frame||layer.__cold){layer.__cold=false;load(page());}
      }else{
        if(current===controller)current=null;
        remember();
        if(interactive)layer.__hibernate();
      }
    };
    layer.__hibernate=()=>{
      if(active)return;
      epoch++;layer.__cold=true;clear();
    };
    layer.__release=()=>{
      dead=true;epoch++;clearTimeout(searchTimer);clear();
      if(current===controller)current=null;
    };
    refresh();return layer;
  }
  SF.htmlReader={create,find(){
    if(!current||!SF.dock?.isPanelVisible('editor'))return false;
    current.search();return true;
  }};
})(globalThis);
