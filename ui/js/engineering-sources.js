/* A user-selected graph, evidence bundle or design document stays local until
 * the user selects an excerpt in the assistant. Never render imported HTML. */
(function(SF){
  'use strict';
  const E=SF.engineering,{section,panel,item,views,data}=E;
  const {el,row,note,field,reason}=SF.lab;
  class Resource{
    constructor(name){
      this.name=name;this.calls=new Map();this.seq=0;
      this.worker=new Worker('js/engineering.worker.js');
      this.worker.onmessage=e=>{
        const {id,answer,error}=e.data,p=this.calls.get(id);
        if(!p)return;
        this.calls.delete(id);if(error)p.reject(Error(error));else p.resolve(answer);
      };
      this.worker.onerror=e=>this.close(Error(e.message||'导入线程出错'));
      this.worker.onmessageerror=()=>this.close(Error('无法读取索引结果'));
    }
    ask(op,args={}){
      if(this.closed)return Promise.reject(new DOMException('导入已关闭','AbortError'));
      const id=++this.seq;
      return new Promise((resolve,reject)=>{
        this.calls.set(id,{resolve,reject});
        try{this.worker.postMessage({id,op,...args});}catch(err){this.calls.delete(id);reject(err);}
      });
    }
    close(e=new DOMException('导入已取消','AbortError')){
      this.closed=true;this.worker.terminate();
      for(const p of this.calls.values())p.reject(e);
      this.calls.clear();
    }
  }
  function picker(container,accept,action,folder=false){
    const input=el('input');input.type='file';input.hidden=true;
    if(folder)input.webkitdirectory=true;else input.accept=accept;
    input.onchange=()=>{const selected=Array.from(input.files);input.value='';if(selected.length)action(selected);};
    container.append(input);return ()=>input.click();
  }
  function labelPath(v){
    return [v.kind,v.file&&v.file+':'+v.line,v.community&&'组 '+v.community,v.count+' 条关联'].filter(Boolean).join(' · ');
  }
  // Render just the requested neighbourhood. The complete graph and path
  // search stay in the worker, even for projects with many identical names.
  function miniGraph(owner,entry,select){
    const graph=panel('diagram'),ns='http://www.w3.org/2000/svg';
    const svg=owner.createElementNS(ns,'svg');
    const width=560,gap=48;
    const input=entry.links.filter(x=>!x.out),output=entry.links.filter(x=>x.out);
    const h=gap*Math.max(1,Math.min(4,Math.max(input.length,output.length)))+32;
    svg.setAttribute('viewBox','0 0 '+width+' '+h);
    svg.setAttribute('aria-label','当前节点及相邻关系');
    const append=(tag,attrs,parent=svg,value='')=>{
      const node=owner.createElementNS(ns,tag);
      for(const [k,v] of Object.entries(attrs))node.setAttribute(k,''+v);
      node.textContent=value;parent.append(node);return node;
    };
    const render=(d,x,y,edge)=>{
      const g=append('g',{transform:'translate('+x+' '+y+')',class:edge?'eng-peer':'eng-target'});
      append('title',{},g,[d.label,d.file,edge?.label,edge?.confidence].filter(Boolean).join(' · '));
      append('rect',{x:-78,y:-19,width:156,height:38,rx:7},g);
      append('text',{x:0,y:-2},g,d.label.length>20?d.label.slice(0,17)+'…':d.label);
      const sub=edge?.label||d.kind;
      append('text',{x:0,y:11,class:'eng-sub'},g,sub.length>17?sub.slice(0,16)+'…':sub);
      if(edge){
        g.setAttribute('tabindex','0');g.setAttribute('role','button');g.setAttribute('aria-label','查看 '+d.label);
        g.onclick=()=>select(d.index);
        g.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(d.index);}};
      }
    };
    for(const [links,out] of [[input,false],[output,true]]){
      const group=links.slice(0,4),x=out?473:87;
      group.forEach((link,i)=>{
        const y=h/2+gap*(i-(group.length-1)/2);
        const a=out?358:165,b=out?395:202,src=out?h/2:y,dst=out?y:h/2;
        append('path',{class:'eng-edge',d:'M'+a+' '+src+' C'+(a+19)+' '+src+' '+(b-19)+' '+dst+' '+b+' '+dst+' m-6 -3 5 3 -5 3'});
        render(link.target,x,y,link);
      });
    }
    render(entry,280,h/2);graph.append(svg);
    if(input.length>4||output.length>4)graph.append(note('图中每侧显示前四项。完整关系列在下方。'));
    return graph;
  }
  function mapBox(owner,entry,select){
    const canvas=section('div','neighbours');
    if(entry.links.length)canvas.append(miniGraph(owner,entry,select));
    canvas.append(section('div','root-name','相邻关系 · '+entry.count));
    const nodes=panel('neighbour-list');
    for(const r of entry.links){
      const b=item((r.out?'→ ':'← ')+r.target.label,
        [r.label,r.confidence,r.source].filter(Boolean).join(' · '),()=>select(r.target.index));
      b.title=r.target.file||r.target.label;nodes.append(b);
    }
    if(!entry.links.length)nodes.append(note('当前输入没有列出相关记录'));
    canvas.append(nodes);return canvas;
  }
  function dataset(page){
    return async({s,area,split,owner,valid,guard,tell,button,onLeave,attach,dlg,go})=>{
      const isGraph=page==='links',mode=isGraph?'graph':'evidence';
      const {left,right}=split(),list=panel('list');
      let active=s.resources.get(page),pending,anchor,chosen=null,queryId=0,request=0,timer;
      const filter=field(isGraph?'搜索符号、路径或社区':'搜索证据或提供方','',null,{type:'search',placeholder:isGraph?'搜索符号、路径或社区':'搜索证据 ID、操作或置信度'});
      const back=button('上一页',()=>search(offset-80)),next=button('下一页',()=>search(offset+80)),counter=note('');
      const pager=row(back,counter,next);
      let offset=0;
      const summary=note('');
      const clear=button('清除',()=>{
        ++request;++queryId;active?.close();s.resources.delete(page);active=null;chosen=anchor=null;
        list.replaceChildren();show();
      });
      const cancel=button('取消导入',()=>{pending?.close();pending=null;cancel.hidden=true;show();tell('已取消，原索引保持不变');});
      cancel.hidden=true;
      function show(){
        pager.hidden=filter.hidden=clear.hidden=!active;
        summary.textContent=active?active.name+' · '+active.summary.nodes.toLocaleString()+' 项 · '+active.summary.edges.toLocaleString()+' 条关联':'';
        if(active){
          if(active.summary.skipped)tell(active.summary.skipped+' 条关系缺少端点，已单独跳过',true);
          return;
        }
        right.replaceChildren(section('h3','title',isGraph?'Graphify 代码关系':'REA 分析证据'),
          note(isGraph?'打开已有 graphify-out/graph.json，搜索模块、函数、源文件或社区。选择两个节点追踪最短关联路径。':
            '导入已获授权的 Evidence 记录或 records 证据包。检查依据、提供方、限制和置信度。仅投影已有结果，不执行样本。'),
          note(isGraph?'后台读取 nodes 与 links / edges，按需展示相邻关系。点击源码定位时会重新核对工程边界。':
            '原始返回值 raw_result 不进入引用。导入不会验证来源签名或重放分析。设备树检查需要本机已安装的 REA。'),
          row(button(isGraph?'配置 Graphify 更新':'分析本地 DTB',()=>{s.nextTool=isGraph?'graphify.update':'rea.tree';go('tasks');})));
      }
      async function install(input,name){
        pending?.close();
        const reader=pending=new Resource(name);
        cancel.hidden=false;tell('正在后台解析 '+name+' …');
        const job=SF.jobs?.start({title:isGraph?'导入代码关系':'导入证据包',owner:'engineering.'+page,file:name,
          cancel:()=>{if(pending===reader)cancel.click();}});
        try{
          reader.summary=await reader.ask('load',{mode,...input});
          if(!valid()||reader!==pending){reader.close();job?.invalidate();return;}
          ++request;++queryId;active?.close();active=reader;s.resources.set(page,active);pending=null;anchor=chosen=null;
          filter.value='';tell('索引就绪 · '+reader.summary.nodes.toLocaleString()+' 条');show();job?.done();
          await search(0,true);
        }catch(e){
          if(active!==reader)reader.close();
          if(e?.name==='AbortError'){job?.invalidate();return;}
          job?.fail(reason(e));throw e;
        }finally{
          if(pending===reader)pending=null;
          if(!pending)cancel.hidden=true;
        }
      }
      const pick=picker(left,'.json,application/json',guard(([file])=>install({file},file.name)));
      async function loadLocal(){
        if(!E.local())throw Error('请从本地工程或文件选择器读取');
        const path=await SF.api.invoke('engineering_source',{workspace:s.root,relative:'graphify-out/graph.json'});
        if(!valid())return;
        const res=await fetch(SF.api.convertFileSrc(path));
        if(!res.ok)throw Error('无法直接读取，请使用文件选择器导入 graph.json');
        const file=await res.blob();if(valid())await install({file},'graphify-out/graph.json');
      }
      left.append(row(button(isGraph?'导入 graph.json':'导入证据',pick,true),clear,cancel));
      if(isGraph)left.append(button('读取工程中的 graph.json',loadLocal));
      left.append(summary,filter,list,pager);
      const open=guard(async(index,start=0)=>{
        const token=++request;
        const d=await active.ask('detail',{index,offset:start});
        if(!valid()||token!==request)return;
        chosen=d;active.chosen=index;
        for(const b of list.children)b.setAttribute('aria-pressed',String(+b.dataset.index===index));
        const actions=row(),trail=panel('trail'),details=el('details','eng-inspect');
        details.open=!isGraph;
        details.append(el('summary','',isGraph?'节点属性':'规范化结果与限制'),section('pre','text',d.text));
        const where=async()=>SF.api.invoke('engineering_source',{workspace:s.root,relative:d.source});
        if(d.source&&E.local())actions.append(button('定位源码',async()=>{
          const path=await where();if(!valid())return;
          dlg.close();await SF.appActions.openDocAtLine(path,d.line-1,{kind:'code',line:d.line});
        }));
        actions.append(button('引用此项',async()=>{
          const ref={};
          if(d.source&&E.local()){
            try{ref.path=await where();ref.hit={kind:'code',line:d.line};}catch{ref.temporary=true;}
          }
          if(valid())attach((isGraph?'Graphify':'REA')+' · '+active.name+' · '+d.label,d.text,'',ref);
        },true));
        if(isGraph)actions.append(button(anchor?.index===index?'取消起点':'设为起点',()=>{
          anchor=anchor?.index===index?null:d;open(index);
        }));
        if(anchor&&anchor.index!==index){
          trail.append(note('起点 · '+anchor.label),button('追踪到此项',async()=>{
            const {total,rows:path}=await active.ask('path',{from:anchor.index,to:d.index});
            if(!valid()||request!==token)return;
            trail.replaceChildren();
            if(!path.length){trail.append(note('当前图中没有连接路径'));return;}
            const lines=path.map(({node,via,out})=>(via?(out?'→ ':'← ')+via.label+' · ':'')+node.label+(node.file?' ('+node.file+':'+node.line+')':''));
            trail.append(note((total-1)+' 跳 · 按无向最短路径查找，箭头保留原关系方向'));
            for(const [i,step] of path.entries())trail.append(item(lines[i],step.via?.confidence||'起点',()=>open(step.node.index)));
            if(total>path.length)trail.append(note('先显示前 60 个节点。可按节点分段追踪'));
            trail.append(button('引用路径',()=>attach('Graphify · 关系路径',lines.join('\n')+(total>path.length?'\n[路径已截取]':''))));
          }));
        }
        const links=mapBox(owner,d,open);
        if(d.count>40)links.append(row(button('上一组关系',()=>open(index,Math.max(0,start-40))),note((start+1)+'–'+(start+d.links.length)+' / '+d.count),
          button('下一组关系',()=>open(index,start+40<d.count?start+40:0))));
        right.replaceChildren(section('h3','title',d.label),note(labelPath(d)),actions,trail,...(isGraph?[links,details]:[details,links]));
        right.scrollTop=0;
      });
      async function search(start=0,first=false){
        if(!active)return;
        const token=++queryId;
        const result=await active.ask('search',{query:filter.value.trim(),offset:Math.max(0,start)});
        if(token!==queryId||!valid())return;
        offset=result.offset;
        back.disabled=offset<=0;next.disabled=offset+result.rows.length>=result.total;
        counter.textContent=(result.total?Math.floor(offset/80)+1:0)+' / '+Math.ceil(result.total/80)+' 页';
        list.replaceChildren(...result.rows.map(n=>{
          const b=item(n.label,labelPath(n),()=>open(n.index),chosen?.index===n.index);
          b.dataset.index=n.index;return b;
        }));
        list.scrollTop=0;
        if(!result.rows.length)list.append(note('没有匹配的记录'));
        if(result.rows.length&&(first||chosen==null))await open(first&&active.chosen!=null?active.chosen:result.rows[0].index);
      }
      filter.oninput=()=>{clearTimeout(timer);timer=setTimeout(guard(()=>search()),110);};
      filter.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();list.querySelector('button')?.click();}};
      onLeave(()=>{clearTimeout(timer);pending?.close();});
      show();
      if(s.importResult?.page===page){
        const job=s.importResult;s.importResult=null;
        if(job.local)await loadLocal();else await install({text:job.text},job.name);
      }else if(active)await search(0,true);
    };
  }
  views.set('links',dataset('links'));views.set('evidence',dataset('evidence'));
  views.set('design',async({s,split,attach,guard,button,tell,owner,valid})=>{
    const {left,right}=split(),search=field('查找设计规范','',null,{type:'search',placeholder:'品牌或文件夹名'}),list=panel('list');
    let request=0;
    const display=guard(async record=>{
      const token=++request;
      const text=await record.file.text();if(!valid()||token!==request)return;
      const parsed=data.design(text),colors=panel('palette');
      const cite=button('引用设计规范',()=>attach('DESIGN.md · '+record.name,text,
        '请在当前产品中应用这份设计规范的配色、间距和层级原则，保留产品自身品牌。\n'),true);
      const apply=button('预览波形配色',()=>{
        const [bit,bus,analog]=picked;
        SF.waveStyle.appearance(owner,{bit,bus,analog});
      });
      const picked=[],selected=note('选择 1–3 个色块，依次分配给数字信号、总线、模拟曲线。');
      apply.disabled=true;
      for(const c of parsed.colors.slice(0,144)){
        const b=button(c.hex,()=>{
          const i=picked.indexOf(c.hex);
          if(i>=0)picked.splice(i,1);else if(picked.length<3)picked.push(c.hex);else return tell('请先取消一个色块');
          for(const node of colors.children)node.setAttribute('aria-pressed',String(picked.includes(node.dataset.hex)));
          selected.textContent=picked.length?picked.map((x,i)=>['数字','总线','模拟'][i]+' '+x).join('  ·  '):'请选择色块';
          apply.disabled=!picked.length;
        });
        b.title=c.label||c.hex;b.dataset.hex=c.hex;b.style.setProperty('--color',c.hex);colors.append(b);
      }
      const preview=section('pre','text',text.slice(0,32000)+(text.length>32000?'\n[仅预览前 32,000 字符，引用时可审阅全文]':''));
      const head=section('h3','title',record.name);
      right.replaceChildren(head,note(parsed.credit||'请确认此规范的来源及使用许可。'),row(cite,apply),selected,colors,preview);
      s.designRecord=record;render();
      tell(parsed.colors.length+' 种 HEX 颜色 · '+parsed.titles.length+' 个章节 · '+data.estimate(text).bytes.toLocaleString()+' B');
    });
    function render(){
      const listItems=s.designs.filter(r=>r.name.toLowerCase().includes(search.value.toLowerCase()));
      list.replaceChildren(...listItems.map(r=>item(r.name,Math.ceil(r.file.size/1024)+' KiB',()=>display(r),s.designRecord===r)));
    }
    const add=async(files,batch)=>{
      const matches=files.filter(f=>batch?/^design\.md$/i.test(f.name):/\.md$/i.test(f.name));
      if(!matches.length)throw Error('未找到 DESIGN.md');
      s.designs=matches.map(file=>({file,name:file.webkitRelativePath?.split('/').slice(-2,-1)[0]||file.name})).sort((a,b)=>a.name.localeCompare(b.name));
      search.value='';render();await display(s.designs[0]);
    };
    const pick=picker(left,'.md',guard(files=>add(files,false)));
    const folder=picker(left,'',guard(files=>add(files,true)),true);
    left.append(row(button('选择文件',pick,true),button('选择规范目录',folder)),search,list);
    search.oninput=render;
    right.append(section('h3','title','DESIGN.md'),note('可选择 Awesome DESIGN.md 的本地目录，按品牌浏览其中的 DESIGN.md。只按需打开选中的文档。'),
      note('色块来自原文。可先预览波形样式，再决定是否应用。引用时保留文件作者、来源和许可。'),
      button('复制上游仓库地址',async()=>{await owner.defaultView.navigator.clipboard.writeText('https://github.com/VoltAgent/awesome-design-md');tell('已复制仓库地址');}));
    render();
    if(s.designRecord)await display(s.designRecord);
  });
})(window.SF);
