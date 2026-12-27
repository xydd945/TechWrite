/* Typed card content. All values originating from an open document are
 * rendered as text. Actions close over the current document, never a URL
 * embedded in generated markup. */
(function(SF){
  'use strict';
  const names={doc:'文档',heading:'标题',note:'笔记',anchor:'锚点',cite:'文献',file:'文件',url:'链接',misc:'节点'};
  const glyphs={doc:'editor',heading:'outline',note:'annot',anchor:'pin',cite:'refs',file:'files',url:'link'};
  function el(tag,cls,text){
    const element=document.createElement(tag);
    if(cls)element.className=cls;
    if(text!=null)element.textContent=text;
    return element;
  }
  const action=(id,label,icon,onClick,primary=false)=>({id,label,icon,onClick,primary});
  const prose=text=>el('p','hc-prose',text);
  function details(parent,pairs){
    const list=el('dl','hc-details');
    for(const [key,value] of pairs){
      if(!value)continue;
      list.append(el('dt','',key),el('dd','',value));
    }
    if(list.childElementCount)parent.append(list);
  }
  function author(person){
    if(!person?.authorName && !person?.lastEditorName)return null;
    const line=el('div','hc-byline');
    if(person.authorName){
      const stamp=el('span','sf-avatar',person.authorInitials||Array.from(person.authorName)[0]);
      if(/^#[0-9a-f]{6}$/i.test(person.authorColor))stamp.style.backgroundColor=person.authorColor;
      line.append(stamp,el('span','',person.authorName));
    }
    if(person.lastEditorName && person.lastEditorName!==person.authorName)
      line.append(el('span','','最近编辑 · '+person.lastEditorName));
    return line;
  }
  // Do not build thousands of buttons for a highly connected hub.
  function relations(parent,title,rows,open){
    if(!rows.length)return;
    const group=el('section','hc-section');
    const heading=el('div','hc-section-title',title);
    heading.append(el('span','hc-count',rows.length));
    const body=el('div');
    const limit=5;
    let start=0;
    function display(){
      const buttons=rows.slice(start,start+limit).map(row=>{
        const label=row.otherTitle||row.otherId;
        const type=row.otherType||'misc';
        const b=SF.info.button(action('focus-related','',glyphs[type]||'kb',()=>open(row.otherId)));
        b.className='hc-row';b.title=label;
        b.append(el('span','',label),el('small','',row.kind==='passive'?'层级':names[type]||'节点'),SF.glyph.icon('arrow'));
        return b;
      });
      body.replaceChildren(...buttons);
      if(rows.length>limit){
        const nav=el('div','hc-pages');
        function page(label,change,disabled){
          const b=el('button','hc-next',label);
          b.type='button';b.disabled=disabled;
          b.onclick=()=>{
            start+=change;
            const keyboard=b===document.activeElement;
            display();
            if(keyboard)body.querySelector('button')?.focus();
            SF.info.layout();
          };
          return b;
        }
        nav.append(page('上一页',-limit,start===0),el('span','',(start+1)+'–'+(start+buttons.length)+' / '+rows.length),
          page('下一页',limit,start+limit>=rows.length));
        body.append(nav);
      }
    }
    display();
    group.append(heading,body);parent.append(group);
  }

  SF.bindHoverContent=function(services){
    const {doc,preview,graph}=services;
    const card=SF.info;
    function term(mark){
      const data=services.term(mark.dataset.termId);
      const raw=mark.dataset.termTip||'';
      if(!data&&!raw)return;
      const name=mark.dataset.term||raw.split('\n')[0]||mark.textContent;
      const body=el('div');
      if(data){
        if(data.def)body.append(prose(data.def));
        details(body,[['别名',data.aliases?.join(' · ')],['来源',data.source]]);
      }else if(raw!==name)body.append(prose(raw.startsWith(name+'\n')?raw.slice(name.length+1):raw));
      const number=services.usage(mark.dataset.termId);
      return {kind:'术语',meta:data?.category||'术语表',title:name,body:body.childElementCount?body:null,
        copyText:raw||name,actions:data?[
          action('edit-term','编辑术语','edit',()=>services.editTerm(data)),
          action('terms','查看术语表'+(number?' · '+number+' 处':''),'terms',()=>services.showTerm(data),true)
        ]:[]};
    }

    function register(target,href,jump){
      const table=target.matches('.regmap-table'),group=target.matches('figure.regmap');
      const body=el('div');
      const kind=group?'外设':table?'地址块':'寄存器';
      if(table||group){
        const header=target.querySelector(group?'.regmap-head':'.regmap-table-head');
        const title=header?.querySelector(group?'.regmap-title':'h4')?.textContent||kind;
        const line=target.querySelector(group?':scope > .regmap-desc':':scope > .regmap-table-desc');
        if(line)body.append(prose(line.textContent));
        const labels=group?'.regmap-meta-item':'.regmap-table-head span';
        const meta=Array.from(target.querySelectorAll(labels),item=>item.textContent);
        if(meta.length)body.append(el('div','hc-reg-tags',meta.join('   ·   ')));
        return {kind,title,body,icon:'registers',meta:'地址空间',copyText:href,copyLabel:'复制链接',
          actions:[action('jump','定位原文','open',jump,true)]};
      }
      // Generate just the requested register for virtualized slots. Never
      // materialize the owning address block or change the document viewport.
      const node=target.matches('.regmap-slot')?SF.regmap.previewRegister(target):target.cloneNode(true);
      if(!node)return null;
      const title=node.querySelector('.regmap-reg-name')?.textContent||target.dataset.regmapRegisterName;
      const meta=node.querySelector('.regmap-offset')?.textContent;
      const tags=Array.from(node.querySelectorAll('.regmap-tag'),tag=>tag.textContent);
      if(tags.length)body.append(el('div','hc-reg-tags',tags.join('   ·   ')));
      const desc=node.querySelector('.regmap-reg-desc');
      if(desc)body.append(prose(desc.textContent));
      const box=el('div','hc-preview hc-register');
      for(const part of node.querySelectorAll('.regmap-graphic,.regmap-fields,.regmap-no-fields')){
        part.querySelectorAll('[id]').forEach(child=>child.removeAttribute('id'));
        part.querySelectorAll('button').forEach(child=>child.remove());
        part.removeAttribute('id');part.classList.remove('hidden');part.removeAttribute('hidden');
        box.append(part);
      }
      if(box.childElementCount)body.append(box);
      return {kind,icon:'registers',title,meta,body,copyText:href,copyLabel:'复制链接',size:'media',
        actions:[action('jump','定位寄存器','open',jump,true)]};
    }

    function bitField(segment){
      const data=SF.regmap.fieldDetails(segment);
      if(!data)return;
      const {field,register}=data;
      const title=field.name||'未命名位域';
      const desc=el('div');
      if(field.description)desc.append(prose(field.description));
      const enums=SF.regmap.enumText(field);
      details(desc,[['访问',field.access],['复位值',field.reset],['枚举',enums]]);
      const range=field.bits?'['+field.bits+']':'';
      return {type:'field',icon:'registers',kind:'位域',meta:register,title:title+' '+range,
        body:desc.childElementCount?desc:null,copyText:[register,title].filter(Boolean).join('.')+range,copyLabel:'复制位域名'};
    }
    function link(mark,root){
      const href=(mark.getAttribute('href')||'').trim();
      if(mark.classList.contains('sf-ref-broken')){
        const key=mark.dataset.refKey;
        return {type:'missing',icon:'figures',kind:'引用失效',title:key,body:'未找到引用目标。请核对图表或寄存器名称。',copyText:key,copyLabel:'复制引用键'};
      }
      if(!href)return;
      const internal=href.startsWith('#');
      const target=internal?SF.links.targetOf(root,href.slice(1)):null;
      const label=mark.textContent.trim()||href;
      const jump=()=>services.jumpLink(root,href.slice(1));
      if(internal && !target){
        return {kind:'文内链接',type:'missing',title:label,body:'未找到目标 '+href,copyText:href};
      }
      if(target?.matches('.regmap-register,.regmap-slot,.regmap-table,figure.regmap')){
        return register(target,href,jump);
      }
      const figure=target?.closest('figure');
      if(figure){
        const caption=figure?.querySelector('figcaption')?.textContent?.trim();
        const box=el('div','hc-preview');
        // Preview an already-rendered object without registering duplicate ids,
        // editors, media players or active controls in the reading surface.
        const clone=figure.cloneNode(true);
        clone.removeAttribute('style');clone.removeAttribute('hidden');
        clone.classList.remove('hidden','sf-collapsed');
        clone.querySelectorAll('figcaption,script,style,iframe,object,embed,button,input,textarea,select,audio,video').forEach(n=>n.remove());
        const ids=new Map();
        clone.removeAttribute('id');
        for(const n of clone.querySelectorAll('[id]')){
          if(n.namespaceURI==='http://www.w3.org/2000/svg'){
            ids.set(n.id,'hc-shape-'+ids.size);
            n.id=ids.get(n.id);
          }else n.removeAttribute('id');
        }
        for(const n of [clone,...clone.querySelectorAll('*')]){
          for(const attr of Array.from(n.attributes)){
            if(/^(?:on|contenteditable|tabindex|autofocus)/i.test(attr.name))n.removeAttribute(attr.name);
            else if(attr.name.endsWith('href')){
              const id=ids.get(attr.value.slice(1));
              if(id&&attr.value[0]==='#')n.setAttribute(attr.name,'#'+id);
              else n.removeAttribute(attr.name);
            }else if(attr.value.includes('url(#')){
              n.setAttribute(attr.name,attr.value.replace(/url\(#([^)]+)\)/g,(value,id)=>ids.has(id)?'url(#'+ids.get(id)+')':'none'));
            }
          }
          if(n.tagName==='IMG')n.loading='eager';
        }
        clone.inert=true;
        box.append(clone);
        return {kind:'图表',icon:'figures',meta:'文内预览',size:'media',type:'figure',
          title:caption||label,body:box,copyText:href,copyLabel:'复制链接',
          actions:[action('jump','定位原文','open',jump,true)]};
      }
      if(internal){
        const text=target.dataset.anchorLabel||SF.links.cleanLabel(target.textContent,160);
        const body=el('div');
        if(text&&text!==label)body.append(prose(text));
        if(target.matches('h1,h2,h3,h4,h5,h6')){
          const next=target.nextElementSibling;
          const excerpt=next?.matches('p,blockquote')?next:next?.matches('.sf-collapse-body')?
            next.querySelector(':scope > p,:scope > blockquote'):null;
          if(excerpt)body.append(el('p','hc-secondary',SF.links.cleanLabel(excerpt.textContent,160)));
        }
        return {kind:'文内链接',title:label,body:body.childElementCount?body:el('div','hc-mono hc-address',href),
          copyText:href,copyLabel:'复制链接',actions:[action('jump','跳转到目标','open',jump,true)]};
      }
      const file=services.file(href);
      if(file)return {kind:'工程文件',icon:'files',meta:file.ext.toUpperCase(),title:label,
        body:label===href?null:el('div','hc-mono hc-address',href),copyText:href,copyLabel:'复制路径',
        actions:[action('open-file','打开文件','open',file.open,true)]};
      const relative=!/^[a-z][\w+.-]*:/i.test(href) && !/^www\./i.test(href);
      const url=relative?'':services.url(href);
      return {kind:url?'外部链接':relative?'文件链接':'链接',title:label===href?'':label,body:el('div','hc-mono hc-address',href),
        copyText:href,copyLabel:'复制链接',actions:url?[action('open','打开链接','open',()=>services.external(url),true)]:[]};
    }

    async function citation(mark){
      const pandoc=mark.classList.contains('sf-pandoc-cite');
      if(!pandoc){
        const key=SF.citations.cleanKey(mark.dataset.citeKey);
        const text=services.citeText(key);
        return {kind:'文献',title:'['+key+']',body:text||'未找到对应文献条目',copyText:text||key,
          actions:[action('cite','查看引用','refs',()=>services.locateCite(key),true)]};
      }
      const refs=SF.refs;
      const cites=refs?.citationsInMarkdown(mark.dataset.citeRaw||mark.textContent||'')||[];
      if(!cites.length)return {kind:'文献',body:'未解析出引用条目'};
      try{await refs.ensureLoaded();}catch{return {kind:'文献',body:'文献库读取失败，请在参考文献面板检查。'};}
      const list=el('div');
      const controls=[];
      for(const cite of cites){
        const item=refs.itemByKey(cite.key);
        const row=el('section','hc-reference');
        row.append(el('div','hc-reference-key','@'+cite.key));
        if(!item)row.append(prose('文献库中未找到该条目'));
        else{
          row.append(el('div','hc-reference-title',refs.itemTitle(item)||'无标题'));
          const meta=[refs.authorText(item),refs.itemYear(item),item['container-title']||item.container,item.publisher].filter(Boolean).join(' · ');
          if(meta)row.append(el('div','hc-secondary',meta));
          details(row,[['DOI',item.DOI],['网址',item.URL]]);
          if(cites.length===1&&item.id)controls.push(action('edit-reference','编辑文献','edit',()=>services.editReference(item.id)));
          if(/^https?:\/\//i.test(item.URL||'')){
            const open=card.button(action('open-reference','打开原文','open',()=>services.external(item.URL)));
            open.className='hc-reference-link';row.append(open);
          }
        }
        list.append(row);
      }
      return {kind:'文献',meta:cites.length+' 条引用',body:list,size:'wide',
        actions:[...controls,action('refs','参考文献','refs',()=>services.reveal('refs'),true)]};
    }
    function nodeDetails(data,body){
      const stamp=author(data);
      if(stamp)body.append(stamp);
      const incoming=[],outgoing=[];
      for(const edge of data.edges||[]){
        if(!edge.otherId)continue;
        (edge.direction==='out'?outgoing:incoming).push(edge);
      }
      relations(body,outgoing.every(e=>e.kind==='passive')?'下级节点':'指向',outgoing,services.locate);
      relations(body,incoming.every(e=>e.kind==='passive')?'上级节点':'来自',incoming,services.locate);
    }
    const focus=id=>action('focus','图谱聚焦','kb',()=>services.locate(id));
    const connect=id=>action('connect','建立链接','link',()=>graph.openLinkEditorById(id));
    function nodeCard(data){
      if(!data)return;
      const type=data.displayType||data.type;
      const title=data.displayTitle||data.title||data.id;
      const body=el('div');
      if(data.note&&data.note!==title)body.append(prose(data.note));
      nodeDetails(data,body);
      const meta=[data.headingLevel?'H'+data.headingLevel:'',data.isXref?data.docLabel:'',data.edges?.length?data.edges.length+' 条关系':''].filter(Boolean).join(' · ');
      const controls=[focus(data.id)];
      if(data.type==='note'||data.type==='anchor'||data.type==='heading'||data.type==='doc')controls.push(connect(data.id));
      if(data.type==='url'){
        const url=services.url(data.url||data.title);
        if(url)controls.push(action('open','打开链接','open',()=>services.external(url),true));
      }else{
        controls.push(action('locate',data.type==='file'?'打开文件':type==='cite'?'查看文献':'定位原文','open',()=>services.jumpNode(data.id),true));
      }
      return {kind:names[type]||'节点',type,icon:glyphs[type]||'kb',title,meta,
        body:body.childElementCount?body:null,actions:controls,copyText:[title,data.note!==title?data.note:''].filter(Boolean).join('\n')};
    }
    function note(mark){
      const id=mark.dataset.annotId;
      const ann=services.annotation(id);
      if(!ann?.note)return;
      const body=el('div');
      body.append(prose(ann.note));
      const details=graph?.getNodeDetails('note:'+id,{cached:true});
      nodeDetails({...ann,edges:details?.edges},body);
      const controls=[];
      if(services.editable()){
        controls.push(action('anchor','设为锚点','pin',()=>services.anchor(mark,ann)),
          action('link','设为链接','link',()=>services.link(mark,ann)),
          action('edit-note','编辑笔记','edit',()=>services.editNote(ann),true));
      }else controls.push(focus('note:'+id));
      return {kind:'笔记',title:ann.quote||mark.textContent,meta:ann.type==='anchor'?'锚点笔记':'正文标注',body,
        actions:controls,copyText:ann.note,copyLabel:'复制笔记'};
    }
    function anchor(mark){
      const id='anchor:'+(mark.dataset.anchorId||mark.id);
      const data=graph?.getNodeDetails(id,{cached:true});
      return data?nodeCard(data):{kind:'锚点',type:'anchor',title:mark.dataset.anchorLabel||mark.textContent||mark.id,
        actions:[connect(id),focus(id)]};
    }
    function groupCard(group){
      const body=el('div');
      for(const row of group.rows.slice(0,5)){
        const label=row.displayTitle||row.title||row.id;
        const button=card.button(action('member','',glyphs[row.type]||'kb',()=>services.locate(row.id)));
        button.className='hc-row';
        button.append(el('span','',label),SF.glyph.icon('arrow'));
        body.append(button);
      }
      return {kind:'节点组',icon:'kb',type:'group',meta:group.rows.length+' 个节点',title:group.title,
        body,actions:[action('expand','展开节点组','expand',group.expand,true)]};
    }
    function edgeCard(edge){
      const body=el('div','hc-route');
      for(const [direction,n] of [['起点',edge.from],['终点',edge.to]]){
        const b=card.button(action('focus-'+n.id,'',glyphs[n.type]||'kb',()=>services.locate(n.id)));
        const text=n.quote||n.title||n.id;
        b.className='hc-row';b.title=text;
        b.append(el('small','',direction),el('span','',text),SF.glyph.icon('arrow'));body.append(b);
      }
      return {kind:'连线',icon:'kb',type:'edge',meta:edge.kind,body,
        copyText:edge.from.title+' → '+edge.to.title};
    }
    function graphHover(node,spot){
      if(!node||!spot||!SF.tips.enabled('graph')){
        card.hideSoon(undefined,'graph');return;
      }
      card.preview('graph',spot.rect,()=>{
        if(spot.edge)return edgeCard(spot.edge);
        if(spot.group)return groupCard(spot.group);
        return nodeCard(graph.getNodeDetails(node.id,{cached:true}));
      },{key:node.id,source:spot.source,point:spot.point,preferred:spot.preferred||'side',valid:spot.valid});
    }
    const providers=[
      ['register','.regmap-seg[data-reg-field]',bitField],
      ['cite','sup.sf-cite[data-cite-key],.sf-pandoc-cite[data-cite-raw]',citation],
      ['link','a[href]:not(.sf-anchor),.sf-ref-broken[data-ref-key]',link],
      ['note','mark.annot[data-annot-id]',note],
      ['editor','a.sf-anchor.sf-static',anchor],
      ['term','.term-mark[data-term-id],.term-mark[data-term-tip]',term]
    ];
    const selectors=providers.map(p=>p[1]).join(',');
    function match(node){
      if(!node?.closest || !node.closest(selectors))return;
      for(const [owner,selector,provider] of providers){
        const mark=node.closest(selector);
        if(mark && SF.tips.enabled(owner==='editor'?'note':owner))return {owner,mark,provider};
      }
    }
    function enter(e){
      if(e.buttons || e.pointerType==='touch')return;
      const hit=match(e.target);
      if(!hit || (e.relatedTarget?.nodeType&&hit.mark.contains(e.relatedTarget)))return;
      const {mark,owner,provider}=hit;
      const root=e.currentTarget;
      const options={valid:()=>root.contains(mark)};
      if(owner==='register')options.preferred='above';
      if(e.type==='mouseover')options.point={x:e.clientX,y:e.clientY};
      else if(!mark.matches(':focus-visible'))return;
      let anchor=mark;
      if(owner==='register'){
        options.source=mark;options.key=mark;
        anchor=()=>{
          const cell=mark.getBoundingClientRect();
          const ruler=mark.closest('.regmap-bit-inner')?.getBoundingClientRect();
          return {left:cell.left,right:cell.right,top:ruler?.top??cell.top,bottom:cell.bottom};
        };
      }
      card.preview(owner,anchor,()=>provider(mark,root),options);
    }
    function leave(e){
      if(e.relatedTarget?.closest?.('#hover-card'))return;
      const hit=match(e.target);
      if(hit&&!(e.relatedTarget?.nodeType&&hit.mark.contains(e.relatedTarget)))card.hideSoon(undefined,hit.owner,hit.mark);
    }
    function inspectCaret(e){
      if(e.defaultPrevented || e.isComposing || !e.altKey || e.ctrlKey || e.metaKey || e.key.toLowerCase()!=='i')return;
      const root=e.currentTarget,focus=window.getSelection()?.focusNode;
      const from=focus?.nodeType===3?focus.parentElement:focus;
      const hit=match(e.target)||(root.contains(from)?match(from):null);
      if(!hit)return;
      e.preventDefault();e.stopPropagation();
      const {owner,mark,provider}=hit;
      card.preview(owner,mark,()=>provider(mark,root),{focus:true,delay:0,valid:()=>root.contains(mark)});
    }
    for(const root of [doc,preview,document.getElementById('registers-panel')].filter(Boolean)){
      root.addEventListener('mouseover',enter);
      root.addEventListener('mouseout',leave);
      root.addEventListener('focusin',enter);
      root.addEventListener('focusout',leave);
      root.addEventListener('keydown',inspectCaret);
      root.addEventListener('beforeinput',()=>{if(!card.pinned())card.hide();});
    }
    return {graphHover};
  };
})(window.SF);
