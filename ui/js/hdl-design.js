// Hardware hierarchy, design explorer and source picker. The slow path
// (elaboration) lives in the worker. Both lists window only the visible rows.
(function (SF) {
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const design=SF.hdlDesign,$=id=>document.getElementById(id);
  const tree=$('rtl-tree'),inspector=$('rtl-inspector'),members=$('rtl-members');
  const field=$('rtl-search'),scope=$('rtl-scope'),issues=$('rtl-issues');
  if (!tree||!design) return;
  const tag=(name,cls,text)=>{
    const el=document.createElement(name);
    if (cls) el.className=cls;
    if (text!=null) el.textContent=text;
    return el;
  };
  const small=(cls,text)=>tag('span',cls,text);
  function button(text,title,action,cls='') {
    const el=tag('button',cls,text);
    el.type='button';el.title=title;
    el.setAttribute('aria-label',title);
    el.onclick=action;
    return el;
  }
  function list(host,height,draw) {
    const content=tag('div','rtl-content');
    host.appendChild(content);
    let rows=[],last=-1,frame=0;
    function refresh() {
      frame=0;
      const first=Math.max(0,Math.floor(host.scrollTop/height)-5);
      const end=Math.min(rows.length,first+Math.ceil((host.clientHeight||240)/height)+10);
      if (last===first+'/'+end) return;
      last=first+'/'+end;
      const block=document.createDocumentFragment();
      for (let i=first;i<end;i++) {
        const row=draw(rows[i],i);
        row.style.top=(i*height)+'px';
        row.style.height=height+'px';
        row.dataset.index=i;
        block.appendChild(row);
      }
      content.replaceChildren(block);
    }
    function schedule(){if (!frame) frame=requestAnimationFrame(refresh);}
    host.addEventListener('scroll',schedule,{passive:true});
    const observer=new ResizeObserver(schedule);
    observer.observe(host);
    return {
      set(items,reset=false){
        rows=items;
        last=-1;
        content.style.height=height*rows.length+'px';
        if (reset) host.scrollTop=0;
        refresh();
      },
      ensure(index) {
        if (index<0) return;
        const top=index*height;
        if (top<host.scrollTop) host.scrollTop=top;
        else if (top+height>host.scrollTop+host.clientHeight) host.scrollTop=top+height-host.clientHeight;
        refresh();
      },
      dispose(){observer.disconnect();cancelAnimationFrame(frame);}
    };
  }

  let model=null,selected=null,inspected=null,open=new Set(),rows=[],paths=[],searchText=[],cursor=0;
  const read=id=>model?.nodes[id];
  const address=p=>model?.files[p?.file];
  const location=p=>address(p)?address(p).rel+':'+(p.line||1):'';
  function jump(point,name) {
    const f=address(point);
    if (!f?.path) {
      SF.toast?.('示例源码保存在工程内，生成文件清单后可从 .hdl-project 打开');
      return;
    }
    const line=Math.max(1,point.line||1),col=Math.max(1,point.col||1);
    const width=point.end_line===line?Math.max(1,point.end_col-col):name?.length||0;
    SF.appActions.openDocAtLine(f.path,line-1,{kind:'hdl',column:col-1,width})
      .then(ok=>{if (!ok) SF.toast?.('无法定位到 '+f.name);},err=>SF.toast?.(err.message||String(err)));
  }

  const kindOf=s=>s.dir?'pin':/Parameter|TypeAlias/.test(s.kind)?'param':'signal';
  function label(s) {
    if (s.dir) return ({input:'IN',output:'OUT',inout:'I/O',ref:'REF',interface:'IF'})[s.dir]||s.dir;
    return s.local?'LOCAL':({Parameter:'PARAM',TypeAlias:'TYPE',TypeParameter:'TYPE',Variable:'VAR',Net:'NET'})[s.kind]||s.kind;
  }
  const phrase=s=>[s.name,s.type,s.net,s.dir].filter(Boolean).join(' ').toLowerCase();
  function adopt(result) {
    const previous=paths[selected],priorObject=paths[inspected],expanded=new Set([...open].map(id=>paths[id]));
    model=result;paths=[];searchText=[];open=new Set();selected=inspected=null;
    if (!model) return;
    model.nodes.forEach((node,id)=>{
      const name=node.parent==null?node.name:paths[node.parent]+'.'+node.name;
      paths.push(name);
      searchText.push((name+' '+node.type+' '+(address(node.def)?.rel||'')).toLowerCase());
      if (name===previous) selected=id;
      if (name===priorObject) inspected=id;
      if (expanded.has(name)||(!previous&&node.parent==null)) open.add(id);
    });
    SF.hdlWorkflow?.roots(result);
    const top=SF.hdlWorkflow?.top() ?? $('hdl-top')?.value.trim();
    selected??=model.roots.find(id=>read(id).type===top)??model.roots.find(id=>read(id).kind==='instance')??model.roots[0]??null;
    inspected??=selected;
  }

  function toggle(id) {
    if (open.has(id)) open.delete(id); else open.add(id);
    renderTree(false);
  }
  // A direct gesture can always navigate its source view. Following a
  // selection in another view respects each destination's independent lock.
  function inspect(id,signal,focus=false,origin='objects') {
    if(origin==='objects'||!SF.workbench?.locked('lab-objects')){
      inspected=id;
      renderInspector(signal);
    }
    if(origin!=='design'&&SF.workbench?.locked('lab-design'))return;
    selected=id;
    if (focus) {
      let p=read(id)?.parent;
      while (p!=null) {open.add(p);p=read(p).parent;}
      scope.value='all';field.value='';
    }
    renderTree(false);
    const index=rows.findIndex(r=>r.id===id && (!signal||r.signal?.name===signal||!r.signal));
    if (index>=0) moveCursor(index);
  }
  function moveCursor(index) {
    const previous=$('rtl-row-'+cursor);
    if (previous) previous.dataset.focus='false';
    cursor=index;
    tree.setAttribute('aria-activedescendant','rtl-row-'+index);
    treeList.ensure(index);
    const row=$('rtl-row-'+index);
    if (row) row.dataset.focus='true';
  }
  function choose(row) {
    if (row.diag) {jump(row.diag);return;}
    if (row.id!=null) inspect(row.id,row.signal?.name,false,'design');
  }

  function treeRow(row,i) {
    const el=tag('div','rtl-row rtl-node');
    el.id='rtl-row-'+i;
    el.setAttribute('role','treeitem');
    el.setAttribute('aria-level',1+(row.depth||0));
    el.dataset.chosen=String(row.id===selected);
    el.setAttribute('aria-selected',el.dataset.chosen);
    el.dataset.focus=String(i===cursor);
    el.style.setProperty('--level',Math.min(row.depth||0,8));
    const copy=tag('span','rtl-title');
    if (row.diag) {
      const d=row.diag;
      el.dataset.type=d.severity;
      el.append(small('rtl-mark',d.severity==='error'?'!':'△'));
      copy.append(small('',d.message),small('rtl-sub',[d.code,location(d)].filter(Boolean).join(' · ')));
      el.title=[d.message,location(d),d.scope].join('\n');
    } else {
      const node=read(row.id),signal=row.signal;
      el.dataset.type=signal?kindOf(signal):node.kind;
      if(!signal&&node.kind==='instance'&&address(node.def)){
        el.dataset.rtlUnit=node.type;el.dataset.rtlFile=String(node.def.file);
        el.dataset.rtlLine=String(node.def.line||1);
      }
      const expandable=!signal&&node.children.length&&!row.match;
      if (expandable) {
        const on=open.has(row.id);
        el.setAttribute('aria-expanded',String(on));
        el.append(button(on?'⌄':'›',on?'收起':'展开',e=>{e.stopPropagation();toggle(row.id);},'rtl-exp'));
      } else el.append(small('rtl-exp',''));
      el.append(small('rtl-mark',signal?'∙':({package:'P',missing:'!',group:'G',instance:'M'})[node.kind]));
      const sub=signal?paths[row.id]:node.kind==='package'?'package':node.type===node.name?
        address(node.def)?.name||'模块':node.type;
      copy.append(small('',signal?.name||node.name),small('rtl-sub',sub));
      el.title=paths[row.id]+'\n'+location(signal||node.def);
      if (!signal&&node.parent==null&&node.kind==='instance') el.dataset.root='1';
    }
    el.append(copy);
    if (row.id!=null) {
      const n=read(row.id);
      if (row.signal?.bits) el.append(small('rtl-count',row.signal.bits+' b'));
      else if (n.children.length) el.append(small('rtl-count',n.children.length));
    }
    el.onclick=()=>{cursor=i;choose(row);};
    el.ondblclick=()=>{if (row.id!=null) jump(row.signal||read(row.id).def,row.signal?.name||read(row.id).type);};
    return el;
  }

  const treeList=list(tree,44,treeRow);
  function renderTree(reset) {
    const query=field.value.trim().toLowerCase(),filter=scope.value;
    rows=[];
    tree.classList.toggle('rtl-diags',filter==='error');
    if (model) {
      if (filter==='error') {
        for (const d of model.diagnostics) {
          if (!query||[d.message,d.code,d.scope,location(d)].join(' ').toLowerCase().includes(query)) rows.push({diag:d});
        }
      } else if (!query && (filter==='all'||filter==='node')) {
        const walk=(id,depth)=>{
          rows.push({id,depth});
          if (open.has(id)) for (const child of read(id).children) walk(child,depth+1);
        };
        for (const root of model.roots) walk(root,0);
      } else {
        model.nodes.forEach((n,id)=>{
          if ((filter==='all'||filter==='node')&&searchText[id].includes(query)) rows.push({id,match:true});
          if (filter==='node') return;
          for (const signal of n.signals) {
            if ((filter==='all'||filter===kindOf(signal)) && (!query||phrase(signal).includes(query))) rows.push({id,signal,match:true});
          }
        });
      }
    }
    cursor=reset?0:Math.max(0,Math.min(cursor,rows.length-1));
    tree.setAttribute('aria-activedescendant',rows.length?'rtl-row-'+cursor:'');
    tree.dataset.empty=rows.length?'':!model?'在工程页选取源文件':filter==='error'?'未发现相关诊断':'没有匹配的实例或信号';
    if (reset && !query && rows.length && (filter==='all'||filter==='node')) {
      const index=rows.findIndex(row=>row.id===selected);
      if (index>=0) cursor=index;
      tree.setAttribute('aria-activedescendant','rtl-row-'+cursor);
    }
    treeList.set(rows,reset);
    if (reset && cursor) treeList.ensure(cursor);
  }
  tree.addEventListener('keydown',ev=>{
    if (!rows.length) return;
    const row=rows[cursor],node=read(row.id);
    if (ev.key==='ArrowUp') moveCursor(Math.max(0,cursor-1));
    else if (ev.key==='ArrowDown') moveCursor(Math.min(rows.length-1,cursor+1));
    else if (ev.key==='Home'||ev.key==='End') moveCursor(ev.key==='Home'?0:rows.length-1);
    else if (ev.key==='Enter') choose(row);
    else if (ev.key==='F12'&&node) jump(row.signal||node.def,row.signal?.name||node.type);
    else if (ev.key==='ArrowLeft'&&node) {
      if (open.has(row.id)) toggle(row.id);
      else if (node.parent!=null) inspect(node.parent,null,true,'design');
    } else if (ev.key==='ArrowRight'&&node?.children.length) {
      if (!open.has(row.id)) toggle(row.id); else moveCursor(Math.min(rows.length-1,cursor+1));
    } else return;
    ev.preventDefault();
  });

  // Follow the elaborated connection to its nearest parent scope. A generate
  // block may introduce its own signals or just forward a module-level net.
  function endpoint(signal) {
    if (!signal.net) return null;
    const name=signal.net.match(/^[a-zA-Z_][\w$]*(?=\[|$)/)?.[0];
    if (!name) return null;
    for (let id=read(inspected).parent;id!=null;id=read(id).parent) {
      const parent=read(id);
      if (parent.signals.some(s=>s.name===name)) return {id,name};
      if (parent.kind!=='group') break;
    }
    return null;
  }

  function pinRow({left,right}) {
    const lane=tag('div','rtl-pin-row');
    function draw(s,side) {
      if (!s) return;
      const pin=button(s.name,'定位 '+s.name+' · '+location(s),()=>jump(s,s.name),'rtl-pin');
      pin.dataset.side=side;
      pin.dataset.pin=s.name;
      pin.title=s.dir+' '+s.type+' '+s.name;
      const at=endpoint(s),caption=s.net||(read(inspected).parent==null?label(s):'未连接');
      const net=at?button(caption,'追踪 '+paths[at.id]+'.'+caption,()=>inspect(at.id,at.name,true),'rtl-wire')
        :small('rtl-wire',caption);
      net.title=at?net.title:caption;
      net.dataset.side=side;
      const anchor=small('rtl-anchor',s.bits>1?s.bits:'');
      anchor.dataset.side=side;
      if (s.dir==='inout'||s.dir==='ref') anchor.dataset.bidir='true';
      lane.append(pin,anchor,net);
    }
    draw(left,'left');draw(right,'right');
    return lane;
  }

  const pinList=list($('rtl-pins'),52,pinRow);
  function connectivity(node) {
    const diagram=$('rtl-diagram'),title=diagram.querySelector('.rtl-block-info'),foot=diagram.querySelector('.rtl-block-foot');
    const left=node.signals.filter(s=>s.dir&&s.dir!=='output'),right=node.signals.filter(s=>s.dir==='output');
    const count=Math.max(left.length,right.length);
    diagram.hidden=!count;
    const rows=Array.from({length:count},(_,i)=>({left:left[i],right:right[i]}));
    title.replaceChildren(small('',node.type),small('rtl-sub',node.name));
    const parameters=node.signals.filter(s=>s.kind==='Parameter'&&!s.local).map(s=>s.name+' = '+s.value);
    foot.textContent=parameters.join(' · ')||node.signals.filter(s=>s.dir).length+' 个端口';
    foot.title=foot.textContent;
    pinList.set(rows,true);
  }

  function signalRow({signal:s,match}) {
    const el=tag('div','rtl-row rtl-signal');
    el.setAttribute('role','listitem');
    el.dataset.chosen=String(match);
    el.dataset.type=s.dir||kindOf(s);
    el.dataset.signal=s.name;
    SF.hdlPanels?.decorate(el,s);
    const name=button(s.name,'定位 '+s.name+' · '+location(s),()=>jump(s,s.name),'rtl-name');
    const copy=tag('div','rtl-title');
    const value=s.value!=null?' = '+s.value:'';
    copy.append(name,small('rtl-sub',(s.type||s.kind)+value));
    el.append(small('rtl-kind',label(s)),copy);
    if (s.net) {
      const at=endpoint(s);
      if (at) el.append(button(s.net,'追踪到 '+paths[at.id]+'.'+s.net,()=>inspect(at.id,at.name,true),'rtl-net'));
      else el.append(small('rtl-net',s.net));
    }
    if (s.bits!=null) el.append(small('rtl-count',s.bits+' b'));
    el.title=[s.name+'  '+s.type+value,s.net?'连接到 '+s.net:'',location(s)].filter(Boolean).join('\n');
    return el;
  }

  const signalList=list(members,48,signalRow);
  function renderInspector(highlight) {
    const node=read(inspected),crumbs=$('rtl-crumbs'),title=$('rtl-module');
    crumbs.replaceChildren();title.replaceChildren();
    inspector.hidden=!node;
    if (!node) {SF.hdlPanels?.instance('',null);signalList.set([]);pinList.set([]);return;}
    connectivity(node);
    const route=[];
    for (let id=inspected;id!=null;id=read(id).parent) route.unshift(id);
    for (const id of route) {
      if (crumbs.childElementCount) crumbs.append(small('','/'));
      crumbs.append(button(read(id).name,paths[id],()=>inspect(id,null,true)));
    }
    crumbs.scrollLeft=crumbs.scrollWidth;
    const pins=node.signals.filter(s=>s.dir).length;
    const summary=tag('div','rtl-summary');
    summary.append(small('rtl-name',node.type),small('rtl-sub',pins+' 个端口 · '+node.children.length+' 个下级'));
    title.append(summary);
    if (address(node.at)) title.append(button('实例',location(node.at),()=>jump(node.at,node.name.split('[')[0]),'hdl-btn'));
    if (address(node.def)&&node.kind!=='missing') title.append(button('定义',location(node.def),()=>jump(node.def,node.type),'hdl-btn'));
    if (node.kind==='instance') {
      title.append(button('设顶层','设为综合顶层模块',()=>{
        if(SF.hdlWorkflow?.selected()){
          const select=$('flow-top');
          if(![...select.options].some(o=>o.value===node.type))select.add(new Option(node.type,node.type));
          select.value=node.type;SF.projectDeck?.changed();return;
        }
        const input=$('hdl-top');
        input.value=node.type;
        input.dispatchEvent(new Event('change'));
        SF.hdl.show('project');
      },'hdl-btn'));
    }
    SF.hdlPanels?.instance(paths[inspected],node);
    const signals=node.signals.map(signal=>({signal,match:signal.name===highlight}));
    signalList.set(signals,true);
    signalList.ensure(signals.findIndex(s=>s.match));
    members.dataset.empty=signals.length?'':node.kind==='missing'?'缺少模块定义，请检查工程清单':'此层级没有端口或信号';
  }

  // Explicitly selected, one-turn reference. Only the resolved interface,
  // local members and direct children. No source file bodies or disk paths.
  design.focusTop=type=>{
    const id=model?.roots.find(i=>read(i).type===type);
    if(id!=null)inspect(id,null,true,'design');
  };
  design.reference=()=>{
    const n=read(selected);
    if (!n || design.status().phase!=='ok') throw Error('先在设计结构面板完成分析，选中要引用的实例');
    const f=address(n.def),lines=['实例 '+paths[selected]+' · 模块 '+n.type];
    for (const sig of n.signals) {
      const pieces=[sig.dir||sig.kind,sig.type,sig.name];
      if (sig.bits!=null) pieces.push(sig.bits+' bit');
      if (sig.value!=null) pieces.push('= '+sig.value);
      if (sig.net) pieces.push('↔ '+sig.net);
      lines.push(pieces.filter(Boolean).join(' '));
    }
    if (n.children.length) {
      lines.push('直属实例');
      for (const id of n.children) lines.push(read(id).type+' '+read(id).name);
    }
    return {title:'HDL · '+paths[selected],text:lines.join('\n'),
      path:f?.path||'',hit:f?.path?{kind:'hdl',line:n.def.line,column:n.def.col-1,width:n.type.length}:null};
  };

  const resetSearch=()=>renderTree(true);
  field.oninput=scope.onchange=resetSearch;
  field.onkeydown=e=>{
    if (e.key==='Enter'&&rows.length) choose(rows[0]);
    if (e.key==='ArrowDown') {e.preventDefault();tree.focus();}
  };
  issues.onclick=()=>{field.value='';scope.value=scope.value==='error'?'all':'error';resetSearch();tree.focus();};
  $('rtl-analyze').onclick=()=>design.status().phase==='running'?design.cancel():design.open(true);
  design.jump=jump;
  // Match hierarchy before the short name. A repeated module is never
  // resolved by file order, even if two instances share one definition.
  design.matchSignal=function(raw,locate=false){
    if(!model||!raw)return [];
    const full=raw.replace(/\s*\[[\d:]+\]$/,''),parts=full.split('.'),name=parts.pop(),scope=parts.join('.');
    let best=0,hits=[];
    model.nodes.forEach((node,i)=>{
      const match=node.signals.find(s=>s.name===name);if(!match)return;
      const p=paths[i],components=p.split('.');
      let common=0;
      while(common<Math.min(parts.length,components.length)&&parts[parts.length-common-1]===components[components.length-common-1])common++;
      const score=scope===p?1e6:common;
      if(score>best){best=score;hits=[]}
      if(score===best)hits.push({path:p,name,signal:match,id:i});
    });
    const select=hit=>{
      inspect(hit.id,hit.name,true,'wave');
      if(locate&&!SF.workbench.locked('editor'))jump(hit.signal,hit.name);
    };
    if(hits.length===1&&(!scope||best>0))select(hits[0]);
    else if(locate&&hits.length){
      const dlg=SF.lab.modal('选择信号实例',{text:full});
      for(const hit of hits)dlg.body.append(SF.lab.btn(hit.path+'.'+name,null,()=>{dlg.close();select(hit)}));
      dlg.show();
    }
    return hits;
  };
  design.listen((status,result)=>{
    SF.deskNav?.changed();
    const phase=status.phase,state=$('rtl-state');
    $('rtl-analyze').textContent=phase==='running'?'取消':'分析';
    state.dataset.phase=phase;
    state.textContent=phase==='ok'?[result.files.length+' 文件',result.nodes.filter(n=>n.kind==='instance').length+' 实例',result.ms+' ms'].join(' · '):status.message;
    state.title=state.textContent;
    if (result===model && phase!=='idle') return;
    adopt(result);
    issues.hidden=!result?.diagnostics.length;
    issues.textContent=(result?.diagnostics.length||0)+' 项诊断';
    if (phase==='idle'||!result) {scope.value='all';field.value='';}
    renderTree(true);
    renderInspector();
  });
})(window.SF);
