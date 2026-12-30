/* Runs before theme selection and before individual preference stores load.
   Only a confirmed, successful interactive setup can issue a generation.
   Mixed records are edited field by field. Never clear a storage area. */
(function (host) {
  'use strict';
  const marker = 'dw.setup.preferences.applied.v1';
  const valid = id => typeof id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
  const desk = [
    'theme','syntax-theme','tip-variable','view','zoom','bg-image','panel-bg','motion','hover-delay','hover-open-delay',
    'panel-font','reg-font','ui-font-family','menubar-font','panel-title-font','ui-font',
    'doc-font','term-font','dock-gap','perf-hud','toast-duration','panel-options-v1',
    'toolbar-v1','follow-locks-v1','cmd-aliases','cmd-pins','cmd-recent','ctx-smart',
    'ctx-usage-v1','default-mode','workbench-mode','sb-hidden','rb-hidden','rb-view',
    'side-view','reg-view','reg-fold-graphic','reg-collapsed','regmap-split-v1',
    'heading-numbering','heading-skip-h1'
  ].map(key=>'sf-desk-'+key);
  const remove = new Set([...desk,
    'sf-desk-dock-layout','sf-desk-dock-layout.dual.1','sf-desk-dock-layout.dual.1.previous',
    'dw.lab.document.map.v1','dw.lab.code.preferences','dw.lab.code.keys'
  ]);
  const fields = new Map([
    ['sf-desk-settings',desk],
    ['dw.lab.studio.presets.v1',['default','recent','shortcuts']],
    ['dw.lab.assistant.orb.v1',[
      'style','diameter','opacity','left','top','x','y','width','height','offset','snap',
      'positionLocked','hidden','hotkey','motion','lastMotion','alwaysAnimate','liveDefault'
    ]],
    ['dw.lab.assistant.pack.choice.v1',['selected']]
  ]);
  function apply(storage,token) {
    if (!valid(token)) return 'ignored';
    if (storage.getItem(marker)===token) return 'applied';
    const changes=[];
    for(let i=0;i<storage.length;i++){
      const key=storage.key(i);
      if(!key)continue;
      const names=key.startsWith('dw.lab.studio.geometry.v1.[')
        ? ['layouts','current','default','beforeWrite'] : fields.get(key);
      if(!names&&!remove.has(key)&&!key.startsWith('dw.lab.tab-order.v1.['))continue;
      const before=storage.getItem(key);
      let after=null;
      if(names){
        let data;
        try{data=JSON.parse(before);}catch{continue;}
        if(!data||typeof data!=='object'||Array.isArray(data))continue;
        if(!names.some(name=>Object.hasOwn(data,name)))continue;
        for(const name of names) delete data[name];
        if(Object.keys(data).length)after=JSON.stringify(data);
      }
      changes.push({key,before,after});
    }
    // Keep the rollback copy in memory only. A new run after interruption
    // replays idempotent removals; a reload after success must be a no-op.
    let done=0;
    try {
      for(const {key,after} of changes){
        if(after==null)storage.removeItem(key);
        else storage.setItem(key,after);
        done++;
      }
      storage.setItem(marker,token);
    } catch(error) {
      while(done){
        const {key,before}=changes[--done];
        storage.setItem(key,before);
      }
      throw error;
    }
    return 'reset';
  }
  if(typeof module==='object'&&module.exports){module.exports={apply,marker};return;}
  const token=host.__DW_SETUP_PREFERENCES;
  if(!valid(token)||host!==host.top)return;
  delete host.__DW_SETUP_PREFERENCES;
  const inform=message=>host.addEventListener('load',()=>host.SF?.toast?.(message),{once:true});
  try {
    const result=apply(host.localStorage,token);
    if(result==='reset')inform('已恢复默认偏好，工程和个人资料已保留');
    // A delayed acknowledgement can be retried safely on the next launch.
    host.__TAURI__?.core?.invoke('acknowledge_setup_preferences',{token}).catch(()=>{
      console.warn('Unable to acknowledge the applied setup preferences request.');
    });
  } catch {
    inform('无法重置偏好，已保留原配置。下次启动时会重试。');
  }
})(globalThis);
