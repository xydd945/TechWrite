/* Current document / workspace address map. Disposing the panel releases
 * its worker, view listeners, projected model and all unsaved overlays. */
window.SF=window.SF||{};
SF.registerSpace=(function(){
  'use strict';
  const {hex,bytes}=SF.spaceModel;
  const titles={peripheral:'外设',block:'地址块',register:'寄存器',gap:'空洞'};
  const labels={all:'全部',used:'有地址',gap:'空洞',overlap:'冲突',window:'范围重叠',misaligned:'未对齐',overflow:'越界',unknown:'待确认'};
  const compactSize=n=>{
    for(const [base,unit] of [[1n<<40n,'TiB'],[1n<<30n,'GiB'],[1n<<20n,'MiB'],[1024n,'KiB']]) {
      if(n>=base) return String(n*10n/base/10n)+(n%base?'.'+(n*10n/base%10n):'')+' '+unit;
    }
    return n+' B';
  };
  function el(tag,cls,text) {
    const element=document.createElement(tag);
    if(cls) element.className=cls;
    if(text!=null) element.textContent=text;
    return element;
  }
  function button(text,title,run,cls='') {
    const b=el('button',cls,text);
    b.type='button';b.title=title;
    b.addEventListener('click',run);
    return b;
  }
  function address(n) {return n.lo===n.hi?hex(n.lo):hex(n.lo)+' – '+hex(n.hi);}
  const fmt=n=>n.toLocaleString('en-US');
  let active;
  function follow(ref){
    if(!ref||(!ref.name&&ref.absolute==null)||SF.workbench?.locked('registers'))return false;
    SF.appActions.showRegisterSpace();
    if(!active)return false;
    active.follow(ref);return true;
  }
  function mount(host,options) {
    if(active && (active.same(host,options)||active.pinned(host,options))) return;
    dispose();
    let source=options.source,path=options.path,bound=null;
    const project=SF.appActions?.getWorkspaceRoot?.();
    const root=el('div','space-shell');
    root.innerHTML=[
      '<header class="space-title"><strong>地址空间</strong><span class="space-stat"></span>',
      '<select aria-label="地址空间范围"><option value="doc">本文档</option><option value="workspace">整个工作区</option></select>',
      '<button type="button" class="space-refresh" title="重新扫描" aria-label="重新扫描">↻</button>',
      '<button type="button" class="space-expand" title="展开地址空间">展开 ↗</button></header>',
      '<div class="space-progress" role="status"></div>',
      '<div class="space-overview"><div class="space-legend"><span>外设范围</span><span>寄存器</span><span>冲突</span><span>空洞</span>',
      '<button type="button" title="恢复完整地址空间" class="space-reset" hidden>全部范围</button></div>',
      '<div class="space-chart"><canvas height="44" aria-label="上排为外设范围，下排为寄存器占用。拖选缩放，点击按地址定位"></canvas>',
      '<div class="space-drag" hidden></div><div class="space-mark" hidden></div></div>',
      '<div class="space-extents"><span></span><span></span></div></div>',
      '<div class="space-filter"><input type="search" spellcheck="false" aria-label="地址空间搜索" placeholder="名称、位域或地址" title="名称、位域、枚举、绝对地址或范围，如 0x4000-0x40ff" />',
      '<select class="space-menu" aria-label="区域筛选"></select><div class="space-kinds" role="group" aria-label="区域筛选"></div></div>',
      '<section class="space-body"><div class="space-list"><div class="space-heading"><span>外设 / 地址块 / 寄存器</span><span>绝对地址</span><span>属性</span></div>',
      '<div class="space-rows" tabindex="0" role="listbox" aria-label="地址空间层级"><div class="space-spacer"></div><div class="space-slice"></div></div>',
      '<div class="space-no-rows" hidden>没有匹配项</div></div><aside class="space-inspector"></aside></section>',
      '<footer class="space-footer"><span role="status"></span><span></span></footer>'
    ].join('');
    host.replaceChildren(root);
    const $=s=>root.querySelector(s);
    const select=$('select'),input=$('input'),canvas=$('canvas'),plot=canvas.parentElement,
      rows=$('.space-rows'),slice=$('.space-slice'),spacer=$('.space-spacer'),detail=$('.space-inspector'),
      expand=$('.space-expand'),progress=$('.space-progress'),stat=$('.space-stat'),footer=$('footer');
    let worker,loading,summary,total=0,selection=null,record,flat=false,expanded=false,closed=false;
    let range=null,filter='all',timer,frame,drawFrame,drag,request=0,drawing=0,pending=0,covered=[0,0];
    const height=36;
    let activeIndex=0, keyFrame=0,stepId=0,awaitingStep=false,enterAfterStep=false;
    function cancelStep(){
      if(keyFrame)cancelAnimationFrame(keyFrame);
      keyFrame=0;stepId++;awaitingStep=false;enterAfterStep=false;
    }
    // Only the selected register owns an observer. Keep the configured split
    // as the widest row, then wrap to smaller byte boundaries in narrow views.
    let graphicSlot,graphicFrame=0;
    const graphicObserver=new ResizeObserver(entries=>{
      for(const entry of entries){
        if(closed || entry.target!==graphicSlot || !record?.register || !entry.contentRect.width)continue;
        const pixels=entry.contentRect.width;
        const maxBits=SF.regmap.tableSplitBytes({splitBytes:record.splitBytes})*8;
        const bits=[64,32,16,8].find(n=>n<=maxBits && n*18<=pixels-4)||8;
        if (+graphicSlot.dataset.bits===bits)continue;
        // Entries are read-only during resize delivery. A different split
        // changes the panel height and can itself trigger a new notification.
        const target=entry.target;
        if (graphicFrame) cancelAnimationFrame(graphicFrame);
        graphicFrame=requestAnimationFrame(()=>{
          graphicFrame=0;
          if(closed || target!==graphicSlot || !target.isConnected || !record?.register)return;
          target.dataset.bits=String(bits);
          target.replaceChildren(SF.regmap.renderRegisterGraphic(record.register,{splitBits:bits}));
        });
      }
    });
    const dialog=el('dialog','space-dialog');
    dialog.setAttribute('aria-label','地址空间');
    const post=(op,props={})=>worker?.postMessage({op,...props});
    const view=()=>({region:range,filter,query:input.value.trim()});
    function closeDialog() {
      if(!expanded) return;
      expanded=false;
      if(dialog.open) dialog.close();
      host.append(root);
      root.classList.remove('is-large');
      dialog.remove();
      expand.textContent='展开 ↗';
      expand.title='展开地址空间';
      expand.focus({preventScroll:true});
    }
    dialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog();});
    dialog.addEventListener('click',e=>{if(e.target===dialog) closeDialog();});
    expand.onclick=()=>{
      if(expanded) return closeDialog();
      document.body.append(dialog);
      dialog.append(root);
      expanded=true;
      root.classList.add('is-large');
      expand.textContent='收起 ×';expand.title='收起地址空间';
      dialog.showModal();
      input.focus();
    };
    function status(str) {progress.hidden=!str;progress.textContent=str;}
    function stop() {
      if(worker) worker.terminate();
      worker=null;
      loading?.reject(Object.assign(Error('任务已取消'),{name:'AbortError'}));
      loading=null;
    }
    function failed(error) {
      if(closed || error?.name==='AbortError') return;
      stop();
      status('读取失败，'+(error.message||String(error))+'。可点击 ↻ 重试。');
    }
    async function start() {
      stop();
      cancelStep();graphicObserver.disconnect();graphicSlot=null;
      summary=range=record=null;selection=null;total=0;
      stat.textContent='';slice.replaceChildren();detail.replaceChildren();spacer.style.height='0px';
      $('.space-menu').replaceChildren();$('.space-kinds').replaceChildren();footer.firstChild.textContent=footer.lastChild.textContent='';
      root.classList.remove('has-map');root.classList.add('is-loading');
      status('正在计算地址区间…');
      const lane=worker=new Worker(new URL('js/register-space-worker.js',document.baseURI),{name:'DigWriter address space'});
      lane.onerror=e=>{
        // Terminating an obsolete WebView2 worker during importScripts can
        // fire a final NetworkError. Active failures stay visible in-panel.
        e.preventDefault();
        if(worker===lane) failed(Error(e.message||'地址空间线程启动失败'));
      };
      lane.onmessageerror=()=>{if(worker===lane) failed(Error('地址空间传输失败'));};
      lane.onmessage=event=>{
        if(lane!==worker) return;
        const data=event.data;
        if(data.op==='ack') {loading?.resolve();loading=null;}
        else if(data.op==='error') failed(Error(data.error));
        else apply(data);
      };
      function feed(op,data,transfer=[]) {
        if(worker!==lane) return Promise.reject(Object.assign(Error(),{name:'AbortError'}));
        return new Promise((resolve,reject)=>{
          loading={resolve,reject};
          lane.postMessage({op,...data,ticket:true},transfer);
        });
      }
      if(source) await feed('document',{path,source});
      if(select.value==='workspace') {
        const {files}=await SF.api.workspaceSnapshot();
        const local=files.filter(file=>file.path!==path && /\.(?:md|mdx|markdown|mdown)$/i.test(file.path));
        const overlays=SF.appActions.searchBuffers();
        let batch=[],size=0;
        async function flush() {
          if(!batch.length) return;
          const buffer=await SF.api.workspaceReadBatch(batch.map(f=>f.path));
          await feed('batch',{files:batch,buffer},[buffer]);
          batch=[];size=0;
        }
        for(let i=0;i<local.length;i++) {
          if(worker!==lane) return;
          const file=local[i];
          if(i%48===0||file.bytes>1048576) status('工作区扫描中 · '+(i+1)+' / '+local.length);
          if(overlays.has(file.path)) await feed('document',{path:file.path,source:overlays.get(file.path)});
          else if(file.bytes>1048576) {
            await feed('large',{file:{path:file.path,url:SF.api.convertFileSrc(file.path)}});
          } else {
            if(batch.length>=128||size+file.bytes>1048576) await flush();
            batch.push(file);size+=file.bytes;
          }
        }
        await flush();
      }
      if(lane===worker) {status('正在整理占用和冲突…');post('finish');}
    }
    function dataWindow() {
      const start=Math.max(0,Math.floor(rows.scrollTop/height)-12);
      return {start,length:Math.ceil(rows.clientHeight/height)+26,request};
    }
    function refresh(op='view',extras={}) {
      if(!summary) return;
      cancelStep();
      clearTimeout(timer);
      request++;
      $('.space-menu').value=filter;
      for(const b of $('.space-kinds').children) b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
      post(op,{...dataWindow(),view:view(),...extras});
    }
    function go(id,reveal=false) {
      if(id==null||!summary) return;
      cancelStep();
      if(reveal) {
        filter='all';input.value='';range=null;
        refresh('go',{id,reveal:true});draw();
      } else {
        const current=slice.querySelector('[data-id="'+Number(id)+'"]');
        if(current) activeIndex=Number(current.getAttribute('aria-posinset'))-1;
        post('go',{id,request});
      }
    }
    function ensureRows() {
      frame=0;
      if(!summary||!total) return;
      const top=Math.max(0,Math.floor(rows.scrollTop/height));
      const end=Math.min(total,top+Math.ceil(rows.clientHeight/height)+1);
      if((covered[0]<=Math.max(0,top-4) && covered[1]>=Math.min(total,end+4))) return;
      const opts=dataWindow();
      if(pending===opts.start) return;
      pending=opts.start;
      post('rows',opts);
    }
    function schedule() {if(!frame) frame=requestAnimationFrame(ensureRows);}
    function renderRows(data) {
      pending=-1;
      covered=[data.start,data.start+data.rows.length];
      slice.style.transform='translateY('+(data.start*height)+'px)';
      const fragment=document.createDocumentFragment();
      data.rows.forEach((n,i)=>{
        const row=el('div','space-node');
        row.dataset.id=n.id;row.dataset.kind=n.kind;
        row.setAttribute('role','option');
        row.id='space-item-'+n.id;
        row.setAttribute('aria-selected',String(n.id===selection));
        row.setAttribute('aria-posinset',String(data.start+i+1));
        row.setAttribute('aria-setsize',String(total));
        const name=el('div','space-name');
        if(!flat && n.expandable) {
          const toggle=button(n.open?'⌄':'›',n.open?'折叠':'展开',e=>{
            e.stopPropagation();refresh('toggle',{id:n.id});
          },'space-toggle');
          toggle.tabIndex=-1;
          row.setAttribute('aria-expanded',String(n.open));
          name.append(toggle);
        }
        const glyph=el('i','space-type',({peripheral:'P',block:'B',register:'R',gap:'–'})[n.kind]);
        name.append(glyph,el('span','',n.name));
        const issues=[n.overlap?'重叠':'',n.misaligned?'未对齐':'',n.overflow?'越界':'',n.invalid?'无效':'',n.ambiguous?'偏移基准待确认':''].filter(Boolean);
        if(issues.length) name.append(el('span','space-alert','!'));
        const addr=el('code','',hex(n.lo));
        row.append(name,addr,el('span','space-meta',n.meta));
        row.title=[titles[n.kind],[...n.parents,n.name].join(' / '),address(n),n.meta,...issues].join(' · ');
        fragment.appendChild(row);
      });
      slice.replaceChildren(fragment);
      if(selection!=null && slice.querySelector('[aria-selected="true"]')) rows.setAttribute('aria-activedescendant','space-item-'+selection);
      else rows.removeAttribute('aria-activedescendant');
      schedule();
    }
    function apply(data) {
      if(data.request!=null && (data.op==='raster'?drawing:request)!==data.request) return;
      switch(data.op) {
        case 'ready': {
          summary=data.summary;
          root.classList.remove('is-loading');
          root.classList.toggle('has-map',summary.lo!=null);
          stat.textContent=fmt(summary.peripherals)+' 个外设 · '+fmt(summary.blocks)+' 个地址块 · '+fmt(summary.counts.all)+' 个寄存器';
          status(data.skipped?'有 '+data.skipped+' 份文档无法读取，结果不完整':summary.documents?'':'未找到外设，请在文档中添加外设或切换到整个工作区。');
          for(const [key,label] of Object.entries(labels)) {
            const b=button(label,label+' · '+summary.counts[key],()=>{filter=key;refresh();});
            b.dataset.filter=key;b.append(el('small','',fmt(summary.counts[key])));
            $('.space-kinds').appendChild(b);
            $('.space-menu').append(new Option(label+' '+fmt(summary.counts[key]),key));
          }
          if(bound)refresh('bound',{ref:bound});else refresh();draw();break;
        }
        case 'results':
          if(data.choices!=null)status(data.choices?'存在 '+fmt(data.choices)+' 处匹配，请确认所属的外设和地址块':'此工程未找到匹配的寄存器');
          total=data.total;flat=!data.tree;
          selection=data.selected;activeIndex=Math.max(0,data.index);pending=-1;
          root.classList.toggle('is-flat',flat);
          spacer.style.height=total*height+'px';
          $('.space-no-rows').hidden=total>0;
          footer.firstChild.textContent=fmt(total)+' 行 · '+summary.documents+' 份文档';
          footer.lastChild.textContent='占用 '+compactSize(summary.used)+'　空洞 '+compactSize(summary.free)+'　冲突 '+compactSize(summary.conflict);
          footer.title='占用 '+summary.used+' B · 空洞 '+summary.free+' B · 冲突 '+summary.conflict+' B';
          if(data.reset) rows.scrollTop=Math.max(0,data.index*height-rows.clientHeight/2);
          break;
        case 'rows':renderRows(data);break;
        case 'detail':
          if (data.step!=null && data.step!==stepId) return;
          if (awaitingStep && data.step==null) return;
          awaitingStep=false;
          selection=data.selected;record=data.detail;
          for(const row of slice.children) row.setAttribute('aria-selected',String(Number(row.dataset.id)===selection));
          if(selection!=null && slice.querySelector('[aria-selected="true"]')) rows.setAttribute('aria-activedescendant','space-item-'+selection);
          else rows.removeAttribute('aria-activedescendant');
          showDetail();mark();
          if(enterAfterStep){enterAfterStep=false;jump();}
          break;
        case 'raster':paint(data);break;
      }
    }

async function jump(edit=false) {
      const target=record?.target;
      if(!target) return;
      closeDialog();
      try {await options.locate(target,edit);}
      catch(error){SF.toast('定位失败，'+(error.message||String(error)));}
    }
    function showDetail() {
      graphicObserver.disconnect();graphicSlot=null;
      detail.replaceChildren();
      const n=record;
      if(!n) {detail.append(el('p','space-muted','选择条目查看地址和位域。'));return;}
      const heading=el('div','space-selected');
      const name=el('strong','',n.name);
      name.title=n.name;
      heading.append(name);
      if(n.target) {
        if(n.kind==='register') heading.append(button('编辑','打开寄存器编辑器',()=>jump(true),'space-edit'));
        heading.append(button('定位正文','在原文中定位',()=>jump(false),'space-open'));
      }
      if(n.lo!=null && n.hi>n.lo) heading.append(button('放大','仅查看该范围',()=>zoom(n),'space-focus'));
      detail.append(heading);
      const section=el('div','space-info');
      const crumbs=el('div','space-trail');
      if(n.target) {
        const doc=el('span','',n.target.path.split(/[\\/]/).pop());
        doc.title=n.target.path;crumbs.append(doc);
      }
      for(const p of n.parents) crumbs.append(el('span','','/'),button(p.name,'查看'+p.name,()=>go(p.id,true)));
      section.append(crumbs);
      const attributes=el('dl','space-details');
      function field(key,value) {
        if(value==null||value==='') return;
        attributes.append(el('dt','',key),el('dd','',value));
      }
      field(titles[n.kind],address(n));
      if(n.kind!=='gap') field(n.offsetOrigin==='peripheral' && n.register?'外设基地址':'基地址',hex(n.base));
      if(n.offset!=null && n.offset!=='') field('偏移',n.offset);
      if(n.kind!=='register' && n.lo!=null) field('跨度',bytes(n)+' B');
      if(n.register) {
        if(SF.debugLink){
          const ref={name:n.name,absolute:n.lo==null?null:hex(n.lo),path:n.target?.path};
          heading.append(button('事务','查看关联传输',()=>SF.debugLink.fromRegister(ref),'space-transactions'));
          if(bound?.data!=null && (!bound.name||bound.name===n.name)
              && (bound.absolute==null||n.lo!=null&&SF.spaceModel.integer(bound.absolute)===n.lo)
              && (!bound.path||n.target?.path===bound.path)
              && (!bound.peripheral||bound.peripheral===n.parents[0]?.name)
              && (!bound.block||bound.block===n.parents[1]?.name)){
            const strip=el('div','space-observed');
            strip.setAttribute('aria-label','总线读数');
            strip.append(el('code','',String(bound.data)));
            field('总线值',String(bound.data));
            for(const [name,value] of Object.entries(bound.decoded||{})){
              field(name,String(value));
              strip.append(el('span','',name+'='+value));
            }
            strip.title=Array.from(strip.children,c=>c.textContent).join(' · ');
            detail.append(strip);
          }
        }
        field('位宽',n.register.width+' bit');field('访问',n.register.access);field('复位值',n.register.reset||'—');
      }
      section.append(attributes);
      if(n.description) section.append(el('p','space-muted',n.description));
      if(n.invalid || n.lo==null) section.append(el('p','space-warning','请核对基地址、偏移、声明长度或对齐值。'));
      if(n.ambiguous) section.append(el('p','space-warning','旧文件未指定偏移基准。地址图、C 和 Verilog 按地址块计算，UVM 和 SystemRDL 按外设计算。可在地址块编辑器中统一。'));
      if(n.misaligned) section.append(el('p','space-warning','未对齐 · 请检查寄存器宽度和起始地址。'));
      if(n.overflow) section.append(el('p','space-warning','超出已声明的外设或地址块范围。'));
      if(n.relatedCount) {
        const conflict=el('div','space-warning','与 '+n.relatedCount+' 项重叠');
        for(const r of n.related) conflict.append(button(r.name,hex(r.lo)+' · '+r.parents.join(' / '),()=>go(r.id,true)));
        if(n.relatedCount>n.related.length) conflict.append(button('查看全部','筛选范围内所有冲突',()=>{
          filter=n.kind==='register'?'overlap':'window';zoom(n);
        }));
        section.append(conflict);
      }
      if(n.prev||n.next) {
        const nav=el('div','space-navigation');
        if(n.prev) nav.append(button('← '+n.prev.name,'上一寄存器 · '+hex(n.prev.lo),()=>go(n.prev.id,true)));
        if(n.next) nav.append(button(n.next.name+' →','下一寄存器 · '+hex(n.next.lo),()=>go(n.next.id,true)));
        section.append(nav);
      }
      if(n.register) {
        const r=n.register;
        graphicSlot=el('div','space-word');
        section.append(graphicSlot);
        graphicObserver.observe(graphicSlot);
        if(r.fields?.length) {
          const table=el('table','space-fields');
          const head=el('tr');
          for(const title of ['位域','名称','访问','复位']) head.append(el('th','',title));
          table.append(head);
          for(const f of r.fields) {
            const row=el('tr');
            for(const value of [f.bits,f.name,f.access||r.access,f.reset]) row.append(el('td','',value||'—'));
            table.append(row);
            const enums=SF.regmap.enumValues(f);
            if(enums.length||f.description) {
              const extra=el('tr'),cell=el('td','space-field-desc',f.description);
              cell.colSpan=4;
              for(const item of enums) {
                const group=el('div','space-enum');
                group.append(el('code','',item.value+' = '+item.name),el('span','',item.description));
                cell.append(group);
              }
              extra.append(cell);table.append(extra);
            }
          }
          section.append(table);
        }
      }
      detail.append(section);detail.scrollTop=0;
    }
    function draw() {
      if(drawFrame) return;
      drawFrame=requestAnimationFrame(()=>{
        drawFrame=0;
        if(summary?.lo==null || !canvas.clientWidth) return;
        const span=range||summary;
        const extent=$('.space-extents');
        extent.firstChild.textContent=hex(span.lo);extent.lastChild.textContent=hex(span.hi);
        $('.space-reset').hidden=!range;
        const width=Math.round(canvas.clientWidth*devicePixelRatio);
        post('raster',{width,span:range,request:++drawing});
        mark();
      });
    }
    function paint({width,data}) {
      const h=canvas.height=Math.round(canvas.clientHeight*devicePixelRatio);
      canvas.width=width;
      const ctx=canvas.getContext('2d'),gap=Math.max(1,Math.round(3*devicePixelRatio));
      const top=Math.floor(h*.34),colors=['','#5187d8','#79aadf','#e65f57','','#10ad98','#00a696','#e65f57'];
      for(let track=0;track<2;track++) {
        const start=width*track;
        for(let i=0,end;i<width;i=end) {
          const type=data[start+i];
          for(end=i+1;end<width && data[start+end]===type;end++) {}
          if(!type) continue;
          ctx.fillStyle=colors[type+track*4];
          ctx.fillRect(i,track?top+gap:0,end-i,track?h-top-gap:top);
        }
      }
    }
    function mark() {
      const tag=$('.space-mark'),span=range||summary;
      if(!record || !SF.spaceModel.hit(record,span)) {tag.hidden=true;return;}
      tag.hidden=false;
      const pct=value=>Number((value-span.lo)*1000000n/bytes(span))/10000;
      const x=Math.max(0,pct(record.lo));
      tag.style.left=x+'%';tag.style.width=(Math.min(100,pct(record.hi+1n))-x)+'%';
    }
    function zoom(span) {
      range=span?{lo:span.lo,hi:span.hi}:null;
      input.value='';
      refresh();draw();
    }
    function pos(e) {
      const rect=canvas.getBoundingClientRect();
      const x=Math.max(0,Math.min(rect.width-0.0001,e.clientX-rect.left));
      const span=range||summary;
      const addr=span.lo+BigInt(Math.floor(x*1e9/rect.width))*bytes(span)/1000000000n;
      return {x,addr};
    }
    canvas.addEventListener('pointerdown',e=>{
      if(!summary || e.button!==0) return;
      drag=pos(e);canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove',e=>{
      if(summary?.lo==null) return;
      const move=pos(e);
      canvas.title=hex(move.addr)+' · 点击定位，拖动选择范围';
      if(!drag) return;
      const rect=$('.space-drag');rect.hidden=false;
      rect.style.left=Math.min(move.x,drag.x)+'px';
      rect.style.width=Math.abs(move.x-drag.x)+'px';
    });
    canvas.addEventListener('pointerup',e=>{
      if(!drag) return;
      const {x,addr}=pos(e);
      if(Math.abs(x-drag.x)<4) {
        input.value=hex(addr);filter='all';refresh();
      } else zoom(addr<drag.addr?{lo:addr,hi:drag.addr}:{lo:drag.addr,hi:addr});
      drag=null;$('.space-drag').hidden=true;
    });
    canvas.addEventListener('pointercancel',()=>{drag=null;$('.space-drag').hidden=true;});
    $('.space-reset').onclick=()=>zoom(null);
    $('.space-refresh').onclick=()=>start().catch(failed);
    $('.space-menu').onchange=e=>{filter=e.currentTarget.value;refresh();};
    select.onchange=()=>{bound=null;filter='all';input.value='';start().catch(failed);};
    input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>refresh(),90);});
    input.addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key==='ArrowDown') {e.preventDefault();refresh();rows.focus();}
      else if(e.key==='Escape'&&input.value) {e.preventDefault();input.value='';refresh();}
    });
    rows.addEventListener('click',e=>{
      const row=e.target.closest('.space-node');
      if(row) {go(+row.dataset.id);rows.focus({preventScroll:true});}
    });
    rows.addEventListener('dblclick',e=>{
      const row=e.target.closest('.space-node');
      if(row && !e.target.closest('button')) {
        if(selection===+row.dataset.id) jump();
        else go(+row.dataset.id);
      }
    });
    rows.addEventListener('keydown',e=>{
      const row=slice.querySelector('[aria-selected="true"]');
      if(e.key==='Enter') {e.preventDefault();if(awaitingStep)enterAfterStep=true;else jump();return;}
      if(!total || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(e.key)) return;
      e.preventDefault();
      if(e.key==='ArrowLeft'||e.key==='ArrowRight') {
        if(row?.hasAttribute('aria-expanded') && (e.key==='ArrowLeft')===(row.getAttribute('aria-expanded')==='true'))
          refresh('toggle',{id:+row.dataset.id});
        return;
      }
      // The selected record can be outside the rendered slice. Step in the
      // worker's filtered order rather than relying on DOM siblings.
      const stride=Math.max(1,Math.floor(rows.clientHeight/height)-1);
      const steps={ArrowUp:-1,ArrowDown:1,Home:-total,End:total,PageUp:-stride,PageDown:stride};
      activeIndex=Math.max(0,Math.min(total-1,activeIndex+steps[e.key]));
      const y=activeIndex*height;
      if(y<rows.scrollTop)rows.scrollTop=y;
      else if(y+height>rows.scrollTop+rows.clientHeight)rows.scrollTop=y+height-rows.clientHeight;
      stepId++;
      awaitingStep=true;
      if(!keyFrame)keyFrame=requestAnimationFrame(()=>{
        keyFrame=0;
        if(!closed && awaitingStep)post('at',{index:activeIndex,request,step:stepId});
      });
      schedule();
    });
    root.addEventListener('keydown',e=>e.stopPropagation());
    rows.addEventListener('scroll',schedule,{passive:true});
    let idle;
    const observer=new ResizeObserver(()=>{
      clearTimeout(idle);
      if(!expanded && !root.getClientRects().length) {
        idle=setTimeout(()=>{if(!expanded && !root.getClientRects().length && !closed) dispose();},15000);
      } else {draw();schedule();}
    });
    observer.observe(rows);observer.observe(canvas);
    start().catch(failed);
    active={same:(node,opts)=>host===node && path===opts.path && source===opts.source,
      pinned:(node,opts)=>node===host&&project===SF.appActions?.getWorkspaceRoot?.()&&
        (SF.workbench?.locked('registers')||!!bound&&select.value==='workspace'&&opts.path!==path),
      follow(ref){
        bound=ref;filter='all';input.value='';range=null;
        if(select.value!=='workspace'){select.value='workspace';start().catch(failed);}
        else if(summary){status('');refresh('bound',{ref});draw();}
      },
      dispose(){
        closed=true;
        cancelStep();stop();observer.disconnect();graphicObserver.disconnect();cancelAnimationFrame(graphicFrame);clearTimeout(timer);clearTimeout(idle);
        cancelAnimationFrame(frame);cancelAnimationFrame(drawFrame);
        closeDialog();dialog.remove();root.remove();source=null;
      }};
  }
  function dispose(){active?.dispose();active=null;}
  return {mount,dispose,follow};
})();
