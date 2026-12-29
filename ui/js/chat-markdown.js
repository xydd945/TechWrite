/* All chat surfaces use a separate Marked instance. Never attach HTML
 * from a message, ask the document editor to rewrite it, or auto-load URLs. */
(function(SF){
  'use strict';
  const allowed=new Set(('p br hr strong b em i del s ins u sub sup kbd mark small samp var abbr q cite time '+
    'code pre ul ol li blockquote h1 h2 h3 h4 h5 h6 table thead tbody tfoot caption tr th td '+
    'a dl dt dd details summary div span figure figcaption ruby rt rp wbr bdi bdo').split(' '));
  const skip=new Set(('script style link iframe frame frameset object embed base meta template noscript '+
    'form textarea select option button svg math audio video source canvas portal applet').split(' '));
  const labels={note:'备注',tip:'提示',important:'重要',warning:'警告',caution:'注意',danger:'危险',info:'信息',
    example:'示例',question:'问题',success:'成功',error:'错误',hint:'提示',summary:'摘要'};
  const el=(doc,name,cls,text)=>{
    const node=doc.createElement(name);
    if(cls)node.className=cls;
    if(text!=null)node.textContent=text;
    return node;
  };
  function button(doc,cls,label,action){
    const b=el(doc,'button',cls,label);b.type='button';
    b.addEventListener('click',action);
    return b;
  }
  function copyButton(doc,label,text){
    let timer;
    const b=button(doc,'chat-copy',label,async()=>{
      try{
        const clip=b.ownerDocument.defaultView.navigator.clipboard;
        if(!clip?.writeText)throw Error();
        await clip.writeText(text);
        b.textContent='已复制';
      }catch{b.textContent='复制失败';SF.toast?.('未能写入剪贴板，请选中内容后复制。')}
      clearTimeout(timer);timer=setTimeout(()=>{b.textContent=label},1650);
    });
    b.title=label;
    return b;
  }
  function urlFor(value,image=false){
    const raw=String(value||'').trim();
    if(!raw||/[\x00-\x1f\x7f]/.test(raw))return '';
    try{
      const url=new URL(raw);
      if(url.username||url.password)return '';
      if(url.protocol==='https:'||url.protocol==='http:'||!image&&url.protocol==='mailto:')return url.href;
    }catch{}
    return '';
  }
  // Keep TeX out of Markdown's emphasis, escaping and hyperlink grammar.
  // Extensions only run where Marked permits inline/block Markdown, never
  // inside code spans, indented code, link destinations or fenced code.
  function parser(context){
    const slots=[];
    const marker=(kind,value,display=false)=>{
      const i=slots.push({kind,value,display})-1;
      return '<span data-dw-slot="'+context.key+'-'+i+'"></span>';
    };
    function math(src,block){
      const spaces=block?/^ {0,3}/.exec(src)[0].length:0;
      const s=src.slice(spaces);
      const open=/^(?:\$\$|\\\[|\\\(|\$|\\begin\{(?:align\*?|equation\*?|gather\*?|multline\*?|displaymath)\})/.exec(s)?.[0];
      if(!open)return;
      const env=open.startsWith('\\begin');
      const display=env||open==='$$'||open==='\\[';
      if(block&&!display)return;
      if(open==='$'&&(!s[1]||/\s/.test(s[1])))return;
      const end=env?open.replace('begin','end'):open==='\\('? '\\)':open==='\\['?'\\]':open;
      let pos=open.length;
      for(;pos<s.length;pos++){
        if(s[pos]==='\n'&&!display)return;
        if(s.startsWith(end,pos)){
          if(open==='$'&&(/\s/.test(s[pos-1])||/\d/.test(s[pos+1]||'')))return;
          const raw=s.slice(0,pos+end.length);
          if(block&&!/^[ \t]*(?:\n|$)/.test(s.slice(raw.length)))return;
          const value=env?raw:s.slice(open.length,pos);
          if(!value.trim())return;
          return {raw:src.slice(0,spaces+raw.length),value,display};
        }
        if(s[pos]==='\\')pos++;
      }
    }
    const extensions=['block','inline'].map(level=>({
      name:'dwMath'+level,level,
      start(src){
        const i=level==='block'?src.search(/\n {0,3}(?:\$\$|\\\[|\\begin\{)/):src.search(/\$|\\[([]|\\begin\{/);
        return i<0?undefined:i;
      },
      tokenizer(src){const token=math(src,level==='block');if(token)return {type:'dwMath'+level,...token}},
      renderer(t){return marker('math',t.value,t.display)}
    }));
    extensions.push({
      name:'dwFootnote',level:'block',
      start(src){const i=src.search(/\n {0,3}\[\^[^\]\s]+\]:/);return i<0?undefined:i},
      tokenizer(src){
        const m=/^ {0,3}\[\^([^\]\s]+)\]:[ \t]*([^\n]*)(?:\n|$)/.exec(src);
        if(!m)return;
        let top=m[0].length,body=m[2];
        while(top<src.length){
          const more=/^((?:[ \t]*\n)*)(?: {2,}|\t)([^\n]*)(?:\n|$)/.exec(src.slice(top));
          if(!more)break;
          body+='\n'+more[1]+more[2];top+=more[0].length;
        }
        if(!context.notes.has(m[1]))context.notes.set(m[1],body);
        return {type:'dwFootnote',raw:src.slice(0,top)};
      },
      renderer(){return ''}
    },{
      name:'dwReference',level:'inline',
      start(src){const i=src.indexOf('[^');return i<0?undefined:i},
      tokenizer(src){
        const m=/^\[\^([^\]\s]+)\](?!\()/.exec(src);
        if(m)return {type:'dwReference',raw:m[0],id:m[1]};
      },
      renderer(t){return marker('footnote',t.id)}
    });
    // Keep the editor's inline markup conventions in the chat dialect.
    extensions.push({
      name:'dwEmphasis',level:'inline',
      start(src){const i=src.search(/==|\^|~|\|\|/);return i<0?undefined:i},
      tokenizer(src){
        const match=/^(?:==([^=\s](?:[^=\n]*?[^=\s])?)==|\^([^\s^]+)\^|~([^\s~]+)~(?!~)|\|\|([^|\n]+)\|\|)/.exec(src);
        if(!match)return;
        const kind=match[1]?'mark':match[2]?'sup':match[3]?'sub':'spoiler';
        return {type:'dwEmphasis',raw:match[0],value:match.slice(1).find(Boolean),kind};
      },
      renderer(t){return marker(t.kind,t.value)}
    });
    const engine=new window.marked.Marked({gfm:true,breaks:true,async:false,extensions});
    return {engine,slots};
  }
  function formula(ctx,tex,display){
    const box=el(ctx.doc,'span','sf-math chat-math');
    box.dataset.display=display?'1':'0';box.title=tex;
    try{
      if(!window.katex?.render)throw Error();
      window.katex.render(tex,box,{displayMode:display,output:'mathml',strict:false,trust:false,
        throwOnError:true,maxExpand:1000,maxSize:50});
    }catch{
      const mark=display?'$$':'$';
      box.classList.add('chat-math-source');box.textContent=mark+tex+mark;
    }
    return box;
  }
  function footnote(ctx,id){
    if(!ctx.notes.has(id))return ctx.doc.createTextNode('[^'+id+']');
    if(!ctx.references.has(id))ctx.references.set(id,{number:ctx.references.size+1,refs:[]});
    const note=ctx.references.get(id),sup=el(ctx.doc,'sup','chat-note-ref');
    const b=button(ctx.doc,'chat-foot-link',String(note.number),()=>locate(note.element));
    b.title='查看脚注 '+note.number;
    b.setAttribute('aria-label',b.title);sup.append(b);note.refs.push(b);
    return sup;
  }
  function locate(target){
    if(!target?.isConnected)return;
    target.scrollIntoView?.({block:'nearest',inline:'nearest'});
    target.setAttribute('tabindex','-1');target.focus({preventScroll:true});
  }
  // Some desktop dialog bridges return a Promise from confirm(). Only
  // affirmative application UI may initiate navigation or an image read.
  async function approve(control,label,target,detail){
    const doc=control.ownerDocument;
    if(!SF.lab?.modal)return (await doc.defaultView.confirm(detail+'\n\n'+target))===true;
    if(!control.isConnected)return false;
    return new Promise(resolve=>{
      let accepted=false;
      const prompt=SF.lab.modal(label,{owner:doc,apply:label,text:detail,submit(){accepted=true}});
      prompt.dialog.classList.add('chat-confirm');
      prompt.body.append(el(doc,'code','chat-destination',target));
      prompt.dialog.addEventListener('close',()=>{
        resolve(accepted&&control.isConnected&&control.ownerDocument===doc);
      },{once:true});
      prompt.show(prompt.foot.querySelector('button'));
    });
  }
  function asset(doc,alt){
    const img=el(doc,'img','chat-image');img.alt=alt;img.decoding='async';
    img.referrerPolicy='no-referrer';img.loading='lazy';
    return img;
  }
  function image(ctx,source){
    const alt=source.getAttribute('alt')||source.title||'图片',raw=source.getAttribute('src')||'';
    const holder=el(ctx.doc,'span','chat-image-box');
    if(/^data:image\/(?:png|gif|jpeg|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(raw)){
      const img=asset(ctx.doc,alt);
      img.onerror=()=>{holder.textContent='无法显示图片 · '+alt};
      img.src=raw;holder.append(img);return holder;
    }
    const url=urlFor(raw,true),rel=relativePath(raw);
    if(!url&&(!rel||!/\.(?:gif|jpe?g|png|webp|bmp)$/i.test(rel)||!ctx.workspace)){
      holder.textContent='[图片 · '+alt+']';return holder;
    }
    const b=button(ctx.doc,'chat-image-load','加载图片 · '+alt,async()=>{
      if(!await approve(b,'加载图片',url||rel,url?'这是外部图片。加载后，图片所在的网站将收到请求。':'从当前工作区读取这张图片并在本地显示。'))return;
      b.disabled=true;
      const img=asset(b.ownerDocument,alt);
      function failed(){
        b.disabled=false;b.textContent='重新加载 · '+alt;
        holder.replaceChildren(b);
      }
      img.onerror=failed;
      try{
        if(url){
          img.crossOrigin='anonymous';img.src=url;
        }else{
          if(ctx.workspace!==SF.appActions?.getWorkspaceRoot?.())throw Error('工作区已切换');
          const file=await SF.api.readAsset(ctx.workspace+'/.chat.md',rel);
          if(!/^image\/(?:png|gif|jpeg|webp|bmp)$/.test(file?.mime))throw Error('图片格式不支持');
          img.src='data:'+file.mime+';base64,'+file.data;
        }
        holder.replaceChildren(img);
      }catch(e){failed();SF.toast?.(String(e?.message||e))}
    });
    b.title=url||rel;holder.append(b);return holder;
  }
  function relativePath(raw){
    let path;
    try{path=decodeURIComponent(raw)}catch{return ''}
    if(!path||/^[\\/]|[\x00-\x1f\x7f\\:?#]/.test(path)||path.split('/').includes('..'))return '';
    return path.replace(/^\.\//,'');
  }
  function link(ctx,source){
    const raw=source.getAttribute('href')||'',url=urlFor(raw);
    let id='';
    if(raw.startsWith('#'))try{id=decodeURIComponent(raw.slice(1))}catch{}
    if(!url&&!id)return el(ctx.doc,'span');
    const a=el(ctx.doc,'a','chat-link');a.dataset.chatLink='1';
    a.href=url||'#';a.title=source.title||url||id;
    a.rel='noreferrer noopener';
    a.addEventListener('auxclick',e=>e.preventDefault());
    a.addEventListener('click',async event=>{
      event.preventDefault();event.stopPropagation();
      if(id){
        const dest=ctx.anchors.get(id)||ctx.anchors.get(id.toLowerCase());
        if(dest)locate(dest);else SF.toast?.('此消息中找不到该位置');
        return;
      }
      if(!await approve(a,'打开链接',url,'即将在外部应用中打开聊天里的链接，请核对目标地址。'))return;
      try{await SF.api.openUrl(url)}catch(e){SF.toast?.('打开链接失败 · '+String(e?.message||e))}
    });
    return a;
  }
  function safe(source,parent,ctx){
    if(source.nodeType===3){parent.append(ctx.doc.createTextNode(source.nodeValue));return}
    if(source.nodeType!==1||source.namespaceURI!=='http://www.w3.org/1999/xhtml')return;
    const tag=source.localName;
    if(skip.has(tag))return;
    if(tag==='img'){parent.append(image(ctx,source));return}
    if(tag==='input'){
      if(source.getAttribute('type')!=='checkbox')return;
      const box=el(ctx.doc,'input','chat-task');
      box.type='checkbox';box.checked=source.hasAttribute('checked');box.disabled=true;
      box.setAttribute('aria-label',box.checked?'已完成':'未完成');
      parent.append(box);return;
    }
    if(tag==='span'&&source.dataset.dwSlot?.startsWith(ctx.key+'-')){
      const slot=ctx.slots[Number(source.dataset.dwSlot.slice(ctx.key.length+1))];
      if(slot){
        if(slot.kind==='math')parent.append(formula(ctx,slot.value,slot.display));
        else if(slot.kind==='footnote')parent.append(footnote(ctx,slot.value));
        else if(slot.kind==='spoiler'){
          const toggle=button(ctx.doc,'chat-spoiler','点击显示',()=>{
            const visible=toggle.getAttribute('aria-expanded')==='true';
            toggle.textContent=visible?'点击显示':slot.value;toggle.setAttribute('aria-expanded',String(!visible));
          });
          toggle.setAttribute('aria-expanded','false');parent.append(toggle);
        }else parent.append(el(ctx.doc,slot.kind,'',slot.value));
        return;
      }
    }
    let dest=parent;
    if(allowed.has(tag)){
      dest=tag==='a'?link(ctx,source):el(ctx.doc,tag);
      if(tag==='code'&&/^language-[\w+#.-]+$/.test(source.className))dest.className=source.className;
      if(tag==='ol'&&/^-?\d{1,9}$/.test(source.getAttribute('start')||''))dest.start=source.start;
      if(tag==='details')dest.open=source.hasAttribute('open');
      if(tag==='td'||tag==='th'){
        if(/^(left|right|center)$/i.test(source.align))dest.align=source.align;
        if(source.colSpan>1)dest.colSpan=source.colSpan;
        if(source.rowSpan>1)dest.rowSpan=source.rowSpan;
      }
      if(tag==='abbr'&&source.title)dest.title=source.title;
      parent.append(dest);
    }
    for(const child of source.childNodes)safe(child,dest,ctx);
  }
  function sanitize(html,ctx){
    // Inert template: disallowed attributes and URLs never reach an active
    // document. All retained elements are reconstructed, never adopted.
    const tpl=ctx.doc.createElement('template'),fragment=ctx.doc.createDocumentFragment();
    tpl.innerHTML=html;
    for(const child of tpl.content.childNodes)safe(child,fragment,ctx);
    return fragment;
  }
  function decorateCode(host,ctx){
    for(const code of host.querySelectorAll('pre > code:only-child')){
      const pre=code.parentNode,doc=ctx.doc,lang=code.className.slice(9).toLowerCase();
      const source=code.textContent.replace(/\n$/,'');
      if(lang==='math'||lang==='latex'||lang==='tex'){
        pre.replaceWith(formula(ctx,source,true));continue;
      }
      // The open stream tail is cheap to replace. No diagrams or expensive
      // language detection while it is still growing.
      if(ctx.preview)continue;
      const section=el(doc,'div','chat-code'),head=el(doc,'div','chat-code-head');
      const tag=el(doc,'span','chat-language',lang||'text');
      head.append(tag);
      const chart=SF.chatDiagram?.accepts(lang);
      if(chart){
        const view=el(doc,'div','chat-diagram');
        view.setAttribute('aria-label',lang+' 图表');
        const toggle=button(doc,'chat-toggle','源码',()=>{
          pre.hidden=!pre.hidden;view.hidden=!pre.hidden;
          toggle.textContent=pre.hidden?'源码':'图表';
        });
        head.append(toggle);
        section.append(head,view);pre.hidden=true;
        SF.chatDiagram.queue(view,lang,source,()=>{
          pre.hidden=false;toggle.remove();
        });
      }else section.append(head);
      head.append(copyButton(doc,'复制代码',source));
      pre.replaceWith(section);section.append(pre);
      if(!chart&&lang&&!/^(txt|text|plain|plaintext|nohighlight)$/.test(lang)){
        try{
          const html=SF.highlightCode(source,lang);
          const tokens=doc.createElement('template');tokens.innerHTML=html;
          // A lexer may only add token spans, never active elements or
          // attributes. A failed check leaves the literal code untouched.
          const valid=tokens.content.textContent===source&&
            Array.from(tokens.content.querySelectorAll('*')).every(n=>
              n.localName==='span'&&n.attributes.length===1&&n.hasAttribute('class')&&
              /^(?:hljs-|tok-)[\w -]+$/.test(n.className));
          if(valid)code.replaceChildren(tokens.content);
          code.classList.add('hljs');
        }catch{/* Preserve literal code for unrecognized lexers. */}
      }
    }
  }
  function decorate(host,ctx){
    for(const heading of host.querySelectorAll('h1,h2,h3,h4,h5,h6')){
      const name=SF.markdown?.slugify?.(heading.textContent)||heading.textContent.trim().toLowerCase().replace(/\s+/g,'-');
      let id=name,i=2;while(ctx.anchors.has(id))id=name+'-'+i++;
      ctx.anchors.set(id,heading);
    }
    for(const checkbox of host.querySelectorAll('li input.chat-task'))checkbox.closest('li').classList.add('chat-task-item');
    for(const table of host.querySelectorAll('table')){
      const wrap=el(ctx.doc,'div','agent-table-wrap');
      wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','表格');
      table.replaceWith(wrap);wrap.append(table);
    }
    for(const block of host.querySelectorAll('blockquote')){
      const first=block.firstElementChild?.firstChild;
      if(first?.nodeType!==3)continue;
      const tag=/^\s*\[!([a-z]+)\][ \t]*/i.exec(first.data);
      const kind=tag?.[1].toLowerCase();
      if(!tag||!Object.hasOwn(labels,kind))continue;
      first.deleteData(0,tag[0].length);
      if(!first.data&&first.nextSibling?.nodeName==='BR')first.nextSibling.remove();
      block.dataset.notice=kind;block.prepend(el(ctx.doc,'b','chat-notice-title',labels[kind]));
    }
    decorateCode(host,ctx);
  }
  function appendNotes(host,ctx){
    const list=el(ctx.doc,'ol','chat-notes');
    for(const [id,item] of ctx.references){
      const row=el(ctx.doc,'li');
      item.element=row;
      const body=ctx.notes.get(id);
      row.append(sanitize(ctx.engine.parseInline(body),ctx));
      for(const [i,ref] of item.refs.entries()){
        const back=button(ctx.doc,'chat-foot-link','↩',()=>locate(ref));
        back.title='返回脚注 '+item.number+' 的引用 '+(i+1);
        back.setAttribute('aria-label',back.title);
        row.append(back);
      }
      list.append(row);
    }
    if(list.childElementCount)host.append(list);
  }
  function context(doc,preview){
    const ctx={doc,preview,workspace:SF.appActions?.getWorkspaceRoot?.()||'',
      key:Math.random().toString(36).slice(2),notes:new Map(),references:new Map(),anchors:new Map()};
    return Object.assign(ctx,parser(ctx));
  }
  function parse(raw,ctx,tokens){
    const html=tokens?ctx.engine.parser(tokens):ctx.engine.parse(raw);
    const fragment=sanitize(html,ctx);
    appendNotes(fragment,ctx);
    decorate(fragment,ctx);
    return fragment;
  }
  function render(message,options={}){
    const raw=String(message??''),doc=options.document||document;
    const host=el(doc,'div','agent-text agent-markdown');
    if(!raw)return host;
    try{
      const ctx=context(doc,false);
      const body=el(doc,'div','chat-content');
      body.append(parse(raw,ctx));host.append(body);
      // A literal HDL placeholder such as <enable> can look like a raw HTML
      // element to Markdown. Never leave an apparently empty message.
      if(!body.textContent.trim()&&!body.querySelector('img,hr,input')){
        body.replaceChildren(el(doc,'pre','chat-raw',raw));
      }
      if(!options.compact||body.textContent.trim()!==raw.trim()){
        let plain;
        const tools=el(doc,'div','chat-actions');
        const toggle=button(doc,'chat-toggle','原文',()=>{
          if(!plain){
            plain=el(doc,'pre','chat-raw',raw);plain.hidden=true;body.after(plain);
          }
          body.hidden=!body.hidden;plain.hidden=!body.hidden;
          toggle.textContent=body.hidden?'渲染':'原文';
          toggle.setAttribute('aria-pressed',String(body.hidden));
        });
        toggle.title='切换 Markdown 原文和渲染结果';
        tools.append(toggle);
        if(!options.compact)tools.append(copyButton(doc,'复制 Markdown',raw));
        host.append(tools);
      }
    }catch{host.className='agent-text';host.textContent=raw}
    return host;
  }
  function stream(doc=document){
    const host=el(doc,'div','agent-text agent-markdown chat-stream');
    const tail=el(doc,'div','chat-tail');host.append(tail);
    let pending='',frozen=0,passes=0,fence=null;
    // Preserve complete blocks across deltas. The last block and adjacent
    // whitespace can still turn into a list, a setext heading or a table.
    // The final response is parsed as one document to resolve references.
    function append(delta){
      pending+=delta;
      if(fence&&!delta.includes(fence.marker)&&!delta.includes('\r')){
        // Preserve the existing text node, horizontal scroll and selection
        // throughout a long open code fence. The final parse handles highlighting.
        fence.node.appendData(delta);
        return;
      }
      fence=null;
      const raw=pending.replace(/\r\n?/g,'\n');
      if(!raw)return;
      passes++;
      try{
        const ctx=context(doc,true),tokens=ctx.engine.lexer(raw);
        let last=tokens.length-1;
        while(last>0&&tokens[last].type==='space')last--;
        if(last>0&&tokens.map(t=>t.raw).join('')===raw&&!ctx.notes.size){
          const prefix=tokens.slice(0,last),offset=prefix.reduce((n,t)=>n+t.raw.length,0);
          const first=parse(null,ctx,prefix);
          const rest=parse(null,ctx,tokens.slice(last));
          tail.before(first);tail.replaceChildren(rest);
          pending=raw.slice(offset);frozen+=offset;
        }else tail.replaceChildren(parse(null,ctx,tokens));
        const match=/^([\x60]{3,}|~{3,})[^\n]*\n/.exec(pending);
        const code=match&&tail.querySelector(':scope>pre:only-child>code');
        if(code&&!pending.includes('\r')){
          const body=pending.slice(match[0].length);
          // Only permit this fast path when no closing delimiter is present.
          if(!body.includes(match[1])){
            const node=doc.createTextNode(body);
            code.replaceChildren(node);
            fence={node,marker:match[1][0]};
          }
        }
      }catch{tail.textContent=raw}
    }
    return {host,append,stats:()=>({frozen,passes,pending:pending.length})};
  }
  SF.chatMarkdown={render,stream,urlFor};
})(window.SF=window.SF||{});
