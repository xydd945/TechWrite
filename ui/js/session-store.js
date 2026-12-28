/* Project-local navigation metadata. Document contents, generated labels,
   terminal identities and temporary file URLs never enter these records. */
(function (scope,create) {
  if (typeof module==='object' && module.exports) module.exports=create();
  else (scope.SF=scope.SF||{}).sessionStore=create();
})(typeof window==='object'?window:null,function () {
  'use strict';
  const clean=s=>String(s||'').replace(/\\/g,'/').replace(/^\/\/\?\/UNC\//i,'//').replace(/^\/\/\?\//,'');
  const insensitive=p=>/^(?:[a-z]:|\/\/)/i.test(p);
  function key(root) {
    const path=clean(root).replace(/\/+$/,'')||'/';
    return insensitive(path)?path.toLowerCase():path;
  }
  function allowed(name) {
    return typeof name==='string' && !!name && !/[:\\\u0000-\u001f]/i.test(name) &&
      name.split('/').every(part=>part && !/^(?:\.{1,2}|\.git|\.digwriter|\.techwriter)$/i.test(part) &&
        !/[ .]$/.test(part));
  }
  function relative(root,path) {
    if (!root || typeof path!=='string') return '';
    const prefix=key(root).replace(/\/?$/,'/'),full=clean(path);
    if (!(insensitive(prefix)?full.toLowerCase():full).startsWith(prefix)) return '';
    const name=full.slice(prefix.length);
    return allowed(name)?name:'';
  }
  function resolve(root,name) {
    if (!root || !allowed(name)) return '';
    const slash=root.includes('\\')?'\\':'/';
    return root.replace(/[\\/]+$/,'')+slash+name.split('/').join(slash);
  }
  const number=value=>typeof value==='number' && isFinite(value) && value>=0 && value<=Number.MAX_SAFE_INTEGER;
  const fields=['scrollY','sourceScroll','sourceScrollLeft','previewScroll','codeScroll','codeScrollLeft','viewerScroll'];
  function view(name,tab) {
    if (!allowed(name) || !tab || typeof tab!=='object') return null;
    const item={file:name};
    if (['source','split','wysiwyg'].includes(tab.view)) item.view=tab.view;
    for (const k of fields) if (number(tab[k]) && tab[k]>0) item[k]=tab[k];
    for (const k of ['sourceSelection','codeSelection']) {
      const pair=tab[k];
      if (Array.isArray(pair) && pair.length===2 && pair.every(x=>number(x)&&Number.isInteger(x)))
        item[k]=[pair[0],pair[1]];
    }
    const report=tab.htmlState;
    if(/\.html?$/i.test(name)&&report&&allowed(report.file)&&/\.html?$/i.test(report.file)){
      const state=item.htmlState={file:report.file};
      for(const k of ['top','left'])if(number(report[k]))state[k]=report[k];
      if(number(report.zoom)&&report.zoom>=.25&&report.zoom<=4)state.zoom=report.zoom;
    }
    const pdf=tab.pdfState;
    if (/\.pdf$/i.test(name) && pdf && number(pdf.page) && number(pdf.scale) && pdf.scale>0) {
      const state=item.pdfState={page:Math.floor(pdf.page),scale:pdf.scale,fitMode:!!pdf.fitMode};
      for (const k of ['top','left','ratio']) if (number(pdf[k])) state[k]=pdf[k];
    }
    return item;
  }
  function capture(root,tab) {
    if (!tab || tab.temp || tab.remote || tab.blobUrl || tab.kind==='binary') return null;
    return view(relative(root,tab.path),tab);
  }
  function unique(root,items,limit=Infinity) {
    const seen=new Set(),result=[];
    if (!Array.isArray(items)) return result;
    for (const item of items) {
      const data=view(item?.file,item);
      if (!data) continue;
      const id=insensitive(root)?data.file.toLowerCase():data.file;
      if (seen.has(id)) continue;
      seen.add(id);result.push(data);
      if (result.length===limit) break;
    }
    return result;
  }
  function recent(root,items,item) {
    if (!item) return items;
    return unique(root,[item,...items],40);
  }
  function record(data) {
    const {root,tabs,active,recent:visited,closed,layout}=data;
    const list=unique(root,tabs);
    return {version:1,root,tabs:list,
      active:list.some(t=>t.file===active)?active:list[0]?.file||'',
      recent:unique(root,visited,40),closed:unique(root,closed,40),
      // Supplied only by the existing Dockview serializer.
      layout:layout?.grid?.grid?.root?layout:null,
      time:number(data.time)?data.time:Date.now()};
  }
  function decode(root,input) {
    if (!input || input.version!==1 || !root || typeof input.root!=='string' ||
        key(input.root)!==key(root) || !Array.isArray(input.tabs)) return null;
    const value=record({...input,root});
    if (value.tabs.length!==input.tabs.length) return null;
    return value;
  }
  let dbPromise;
  function open() {
    if (!dbPromise) dbPromise=new Promise((resolve,reject)=>{
      const req=indexedDB.open('digwriter-project-views',1);
      req.onupgradeneeded=()=>{
        for(const name of ['projects','sessions','previous']) req.result.createObjectStore(name);
      };
      req.onsuccess=()=>{
        const db=req.result;
        db.onversionchange=()=>{db.close();dbPromise=null;};
        resolve(db);
      };
      req.onblocked=req.onerror=()=>reject(req.error||Error('等待本地数据库'));
    }).catch(err=>{dbPromise=null;throw err;});
    return dbPromise;
  }
  async function transaction(names,mode,fn) {
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(names,mode);
      tx.onerror=tx.onabort=()=>reject(tx.error||Error('工作区事务未完成'));
      const request=fn(...names.map(id=>tx.objectStore(id)));
      tx.oncomplete=()=>resolve(request?.result);
    });
  }
  const stores=['sessions','previous','projects'];
  async function read(root) {
    let id='dual:'+key(root);
    let primary=await transaction(['sessions'],'readonly',s=>s.get(id));
    if(primary==null){
      id=key(root);
      primary=await transaction(['sessions'],'readonly',s=>s.get(id));
    }
    if (primary==null) return null;
    if (primary.version>1) throw Error('工作区记录来自更高版本');
    const checked=decode(root,primary);
    if (checked) return checked;
    const backup=decode(root,await transaction(['previous'],'readonly',s=>s.get(id)));
    if (!backup) throw Error('工作区状态不完整');
    return Object.assign(backup,{recovered:true});
  }
  function save(data) {
    const value=record(data), id='dual:'+key(value.root);
    if (!value.root) throw Error('工作区为空');
    return transaction(stores,'readwrite',(main,previous,projects)=>{
      const request=main.get(id);
      request.onsuccess=()=>{
        // A newer process may have committed between our restore and save.
        if (request.result?.version>1) {request.transaction.abort();return;}
        if (decode(value.root,request.result)) previous.put(request.result,id);
        main.put(value,id);
        projects.put({root:value.root,tabs:value.tabs.length,time:value.time},id);
      };
    });
  }
  async function list() {
    const items=await transaction(['projects'],'readonly',s=>s.getAll());
    items.sort((a,b)=>(a?.time||0)-(b?.time||0));
    return [...new Map(items.map(p=>[key(p?.root),p])).values()].filter(item=>typeof item?.root==='string' && item.root).sort((a,b)=>b.time-a.time);
  }
  function forget(root) {
    return transaction(stores,'readwrite',(...all)=>{
      for (const store of all) {
        if (root) {store.delete(key(root));store.delete('dual:'+key(root));}
        else store.clear();
      }
    });
  }
  return {key,relative,resolve,capture,record,decode,recent,read,save,list,forget};
});
