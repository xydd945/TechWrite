/* Personal appearance and pinned actions are local UI preferences.
   No paths, command payloads, labels or document data enter storage. */
(function(SF){
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const key='sf-desk-panel-options-v1';
  const densities={normal:'标准',compact:'紧凑',roomy:'舒展'};
  const tones={theme:'跟随主题',jade:'青碧',blue:'蓝色',violet:'紫色',ochre:'琥珀',rose:'玫红'};
  const ids=/^[a-z][a-z0-9.-]{0,63}$/i;
  const pinPattern=/^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)+$/i;
  const normalized=raw=>({
    density:Object.hasOwn(densities,raw?.density)?raw.density:'normal',
    tone:Object.hasOwn(tones,raw?.tone)?raw.tone:'theme',
    font:Number.isInteger(raw?.font) && raw.font>=11 && raw.font<=18 ? raw.font : 0,
    hidden:Array.isArray(raw?.hidden)?[...new Set(raw.hidden.filter(s=>typeof s==='string'&&pinPattern.test(s)))]:[],
    pins:Array.isArray(raw?.pins)?[...new Set(raw.pins.filter(s=>typeof s==='string'&&s.length<90&&pinPattern.test(s)))]:[]
  });
  const isDefault=v=>v.density==='normal' && v.tone==='theme' && !v.font && !v.pins.length && !v.hidden.length;
  function load(){
    const settings=Object.create(null);
    try{
      const input=JSON.parse(localStorage.getItem(key)||'{}');
      for (const [id,raw] of Object.entries(input)){
        if(!ids.test(id))continue;
        const value=normalized(raw);
        if(!isDefault(value))settings[id]=value;
      }
    }catch{}
    return settings;
  }
  let saved=load(),draft,selected,dialog,origin,items=[];
  const defaults=normalized();
  const config=id=>(draft||saved)[id]||defaults;
  const step=id=>({normal:0,compact:-3,roomy:5})[config(id).density];
  const q=selector=>dialog.querySelector(selector);
  function setVariable(el,key,value) {
    if(value){if(el.style.getPropertyValue(key)!==value)el.style.setProperty(key,value);}
    else if(el.style.getPropertyValue(key))el.style.removeProperty(key);
  }
  function decorate(el,id){
    if(!el)return;
    const c=config(id);
    if(el.dataset.dwTone!==c.tone)el.dataset.dwTone=c.tone;
    if(el.dataset.dwDensity!==c.density)el.dataset.dwDensity=c.density;
    setVariable(el,'--dw-step',step(id)?step(id)+'px':'');
    setVariable(el,'--panel-font-size',c.font?c.font+'px':'');
    setVariable(el,'--panel-scale',c.font?(c.font/13).toFixed(3):'');
  }
  function mount(host){ decorate(host,host.dataset.panelId); }
  function tab(tab){
    const id=tab.dataset.tabPanelId;
    if(!id)return;
    decorate(tab,id);
    // Provide keyboard access to a context menu even when Dockview's caption is a div.
    if(!tab.hasAttribute('tabindex'))tab.tabIndex=0;
    if(!tab.hasAttribute('aria-haspopup'))tab.setAttribute('aria-haspopup','menu');
  }
  function syncTabs(){
    for(const el of document.querySelectorAll('#dock-root .dv-tab[data-tab-panel-id]'))tab(el);
  }
  function apply(id){
    if(!ids.test(id))return;
    for(const el of document.querySelectorAll('.dock-pane[data-panel-id="'+id+'"]'))mount(el);
    for(const el of document.querySelectorAll('.dv-tab[data-tab-panel-id="'+id+'"]'))tab(el);
    document.dispatchEvent(new CustomEvent('sf:panel-options',{detail:{id}}));
    if(id==='git')document.getElementById('git-changes')?.dispatchEvent(new Event('scroll'));
  }
  function canPin(item){
    return item?.id && pinPattern.test(item.id) && !item.danger && !item.children?.length &&
      !/(^|[.-])(close|clear|remove|delete|discard|forget|disconnect|reset)([.-]|$)/.test(item.id);
  }
  function prioritize(id,result){
    const {pins,hidden}=config(id);
    if(hidden.length)for(const name of ['main','more']){
      result[name]=result[name].map(group=>({...group,items:group.items.filter(a=>!hidden.includes(a.id))})).filter(g=>g.items.length);
    }
    if(!pins.length)return;
    const byId=new Map();
    for(const group of [...result.main,...result.more])for(const item of group.items){
      if(!item.disabled && pins.includes(item.id) && canPin(item))byId.set(item.id,item);
    }
    if(!byId.size)return;
    const remaining=groups=>groups.map(g=>({...g,items:g.items.filter(item=>!byId.has(item.id))})).filter(g=>g.items.length);
    result.more=remaining(result.more);
    result.main=[{title:'固定操作',glyph:'pin',items:pins.map(pid=>byId.get(pid)).filter(Boolean)},...remaining(result.main)];
  }
  function commandList(id){
    const pool=new Map();
    for(const group of SF.appActions?.dockPanelGroups(id)||[])for(const action of group.items||[]){
      if(canPin(action) && !pool.has(action.id))pool.set(action.id,action);
    }
    return pool;
  }
  function control(label,glyph,fn){
    const btn=document.createElement('button');
    btn.type='button';
    btn.title=label;
    btn.setAttribute('aria-label',label);
    btn.append(SF.glyph.icon(glyph));
    btn.addEventListener('click',fn);
    return btn;
  }
  function renderPins(focus){
    const container=q('.po-commands'),pins=config(selected).pins;
    container.replaceChildren();
    const list=[...pins,...items.keys()].filter((pid,i,all)=>all.indexOf(pid)===i);
    q('.po-count').textContent=String(pins.length);
    for(const pid of list){
      const item=items.get(pid),index=pins.indexOf(pid),marked=index>=0;
      const row=document.createElement('div');
      row.className='po-command';
      row.dataset.pinned=String(marked);
      const name=item?.label||'当前视图不可用的操作';
      const toggle=control(name,marked?'check':'pin',()=>{
        const order=marked?pins.filter(p=>p!==pid):pins.concat(pid);
        change({pins:order,hidden:config(selected).hidden.filter(p=>p!==pid)});
        renderPins(pid);
      });
      toggle.className='po-toggle';
      toggle.dataset.pin=pid;
      toggle.title=marked?'取消固定 '+name:'固定 '+name;
      toggle.setAttribute('aria-pressed',String(marked));
      toggle.appendChild(document.createTextNode(name));
      row.appendChild(toggle);
      if(marked){
        for(const d of [-1,1]){
          const btn=control((d<0?'上移 ':'下移 ')+name,d<0?'upSmall':'downSmall',()=>{
            const order=pins.slice();
            order.splice(index,1);order.splice(index+d,0,pid);
            change({pins:order});
            renderPins(pid);
          });
          btn.disabled=!pins[index+d];
          btn.dataset.move=String(d);
          row.appendChild(btn);
        }
      }
      const hidden=config(selected).hidden;
      const hide=control((hidden.includes(pid)?'显示 ':'隐藏 ')+name,hidden.includes(pid)?'add':'close',()=>{
        change({hidden:hidden.includes(pid)?hidden.filter(p=>p!==pid):[...hidden,pid],pins:pins.filter(p=>p!==pid)});
        renderPins(pid);
      });
      hide.setAttribute('aria-pressed',String(hidden.includes(pid)));
      row.appendChild(hide);container.appendChild(row);
      if(focus===pid)toggle.focus({preventScroll:true});
    }
    if(!list.length)container.textContent='当前面板没有可固定的操作。';
    if(focus)q('[data-pin="'+focus+'"]')?.scrollIntoView?.({block:'nearest'});
  }
  function loadPanel(id){
    selected=id;
    q('#po-panel').value=selected;
    items=commandList(id);
    q('.po-symbol').replaceChildren(SF.glyph.icon(id));
    q('.po-commands').scrollTop=0;
    renderControls();
    renderPins();
  }
  function renderControls(){
    const c=config(selected);
    q('#po-font').value=String(c.font);
    for(const el of dialog.querySelectorAll('[data-density]'))el.setAttribute('aria-pressed',String(c.density===el.dataset.density));
    for(const el of dialog.querySelectorAll('[data-tone]'))el.setAttribute('aria-pressed',String(c.tone===el.dataset.tone));
    q('.po-tone').textContent=tones[c.tone];
    const preview=q('.po-preview');
    decorate(preview,selected);
    preview.querySelector('strong').textContent=q('#po-panel').selectedOptions[0]?.textContent||'';
    preview.querySelector('span').textContent=densities[c.density]+' · '+(c.font||SF.fontSize?.panel?.()||13)+' px';
    q('.po-reset').disabled=isDefault(c);
  }
  function change(values){
    draft[selected]=normalized({...config(selected),...values});
    apply(selected);
    renderControls();
  }
  function dismiss(save){
    if(!draft)return;
    const edited=Object.keys(draft);
    if(save){
      const next=Object.create(null);
      for(const [id,c] of Object.entries(draft))if(!isDefault(c))next[id]=c;
      try {localStorage.setItem(key,JSON.stringify(next,(k,v)=>k==='hidden'&&!v.length?undefined:v));}
      catch {q('.po-warning').textContent='设置无法写入本机，请检查可用空间。';return;}
      saved=next;
    }
    draft=null;
    if(!save)for(const id of edited)apply(id);
    if(dialog.open && dialog.close)dialog.close();
    else dialog.removeAttribute('open');
    if(origin?.isConnected)origin.focus?.({preventScroll:true});
    items=[];
    origin=null;
  }
  function create(){
    dialog=document.createElement('dialog');
    dialog.id='panel-options';
    dialog.setAttribute('aria-labelledby','po-title');
    dialog.innerHTML=`
      <header><span class="po-symbol"></span><h2 id="po-title">自定义面板</h2><button class="po-close" type="button" aria-label="关闭"></button></header>
      <div class="po-content">
        <div class="po-left">
          <label for="po-panel">面板</label><select id="po-panel" autofocus></select>
          <span id="po-padding">界面密度</span><div class="po-density" role="group" aria-labelledby="po-padding"></div>
          <label for="po-font">面板字号</label><select id="po-font"><option value="0">跟随全局</option></select>
          <div class="po-line"><span id="po-accent">强调色</span><span class="po-tone"></span></div>
          <div class="po-colors" role="group" aria-labelledby="po-accent"></div>
          <div class="po-preview"><strong></strong><span></span></div>
          <p>仅调整此面板的界面。正文、代码和终端内容沿用各自的字体设置。</p>
        </div>
        <div class="po-right">
          <div class="po-line"><span>固定到右键菜单顶部</span><span class="po-count"></span></div>
          <p>选择常用操作，用上下箭头排序。操作仅在适用时出现。</p>
          <div class="po-commands"></div>
        </div>
      </div>
      <div class="po-warning" role="alert"></div>
      <footer><button type="button" class="po-reset">恢复此面板默认值</button>
      <button type="button" class="po-cancel">取消</button><button type="button" class="po-save">保存</button></footer>`;
    document.body.appendChild(dialog);
    for(let i=11;i<=18;i++)q('#po-font').add(new Option(i+' px',i));
    for(const [id,name] of Object.entries(densities)){
      const btn=document.createElement('button');
      btn.type='button';btn.textContent=name;btn.dataset.density=id;
      btn.onclick=()=>change({density:id});
      q('.po-density').append(btn);
    }
    for(const [id,name] of Object.entries(tones)){
      const btn=control(name,'check',()=>change({tone:id}));
      btn.dataset.dwTone=id;btn.dataset.tone=id;
      q('.po-colors').appendChild(btn);
    }
    q('#po-panel').onchange=e=>loadPanel(e.target.value);
    q('#po-font').onchange=e=>change({font:Number(e.target.value)});
    q('.po-close').append(SF.glyph.icon('close'));
    q('.po-cancel').onclick=q('.po-close').onclick=()=>dismiss(false);
    q('.po-save').onclick=()=>dismiss(true);
    q('.po-reset').onclick=()=>{change(defaults);renderPins();};
    dialog.addEventListener('cancel',e=>{e.preventDefault();dismiss(false);});
    dialog.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();dismiss(false);}
      e.stopPropagation();
    });
    dialog.addEventListener('close',()=>{if(!dialog.open && draft)dismiss(false);});
  }
  function open(id){
    const panels=SF.dock?.abilityList?.()||[];
    if(!panels.length)return false;
    if(!dialog)create();
    const choice=q('#po-panel');
    choice.replaceChildren();
    for(const item of panels)choice.add(new Option(item.title,item.id));
    if(!draft){
      origin=document.activeElement;
      draft=Object.assign(Object.create(null),saved);
    }
    q('.po-warning').textContent='';
    loadPanel(panels.some(p=>p.id===id)?id:panels[0].id);
    if(!dialog.open){
      if(dialog.showModal)dialog.showModal();
      else dialog.setAttribute('open','');
    }
    choice.focus();
    return true;
  }
  function pinState(id,item){
    if(!id||draft||!ids.test(id)||!canPin(item)||item.disabled||item.getGroups||item.childrenGroups)return null;
    return config(id).pins.includes(item.id);
  }
  function togglePin(id,item){
    const pinned=pinState(id,item);
    if(pinned===null)return;
    const next=Object.assign(Object.create(null),saved);
    const value=normalized(config(id));
    if(pinned)value.pins=value.pins.filter(p=>p!==item.id);
    else value.pins.push(item.id);
    if(isDefault(value))delete next[id];else next[id]=value;
    try{localStorage.setItem(key,JSON.stringify(next,(k,v)=>k==='hidden'&&!v.length?undefined:v));saved=next;}
    catch{SF.toast?.('无法保存面板操作');return;}
    SF.toast?.(pinned?'已取消固定':'已固定到此面板的右键菜单');
  }
  SF.panelOptions={open,mount,decorate,syncTabs,prioritize,step,pinState,togglePin,pinned:id=>config(id).pins.slice()};
  let pending=0;
  function schedule(){if(!pending)pending=requestAnimationFrame(()=>{pending=0;syncTabs();});}
  document.addEventListener('sf:panels-changed',schedule);
  document.addEventListener('sf:dock-panel-shown',schedule);
  document.addEventListener('DOMContentLoaded',schedule);
})(window.SF=window.SF||{});
