/* Live2D model data stays in this WebView's private storage. No project
   reads, remote model URLs, or evaluation of scripts from an archive. */
(function(SF){
  'use strict';
  const runtime=[
    ['L2Dwidget.min.js','a8838e32c668e7df9707658387fa9b358fd6616328dd2764fa83a323f997f2b5'],
    ['L2Dwidget.0.min.js','0201a0d80d3fafdbea982fb9ab6bcbddc39ba9e522450c71b0c6aff916085c24']
  ];
  const maxBytes=64*1024*1024;
  const fail=message=>{throw Error(message)};
  function localPath(value){
    if(typeof value!=='string'||!value||/^[\\/]|[:?#\x00-\x1f]/.test(value))fail('模型引用必须使用相对路径');
    const parts=value.replaceAll('\\','/').split('/').filter(s=>s&&s!=='.');
    if(!parts.length||parts.includes('..'))fail('模型不能引用上级目录');
    return parts.join('/');
  }
  let library;
  async function unzip(file){
    if(file.size>maxBytes)fail('Live2D 压缩包不能超过 64 MiB');
    if(!window.JSZip){
      await (library??=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src='vendor/drawio/js/jszip/jszip.min.js';
        script.onload=resolve;
        script.onerror=()=>{library=null;reject(Error('无法载入本地解压组件'))};
        document.head.append(script);
      }));
    }
    let archive;
    try{archive=await window.JSZip.loadAsync(await file.arrayBuffer())}
    catch{fail('无法读取 ZIP，请确认压缩包完整且未加密，或解压后选择模型目录')}
    return Object.values(archive.files).filter(e=>!e.dir).map(e=>({
      path:e.unsafeOriginalName||e.name,size:e._data?.uncompressedSize,
      load(remaining,signal){
        // Stop inflation if the actual output exceeds the budget, regardless
        // of the size declared in the central directory.
        return new Promise((resolve,reject)=>{
          const chunks=[],stream=e.internalStream('uint8array');
          stream.on('data',data=>{
            if(signal?.aborted){stream.pause();reject(new DOMException('已取消加载','AbortError'));return}
            remaining-=data.byteLength;
            if(remaining<0){stream.pause();reject(Error('解压后的模型资源超过限制'));return}
            chunks.push(data);
          }).on('error',reject).on('end',()=>resolve(new Blob(chunks))).resume();
        });
      }
    }));
  }
  function checkStop(signal){
    if(signal?.aborted)throw new DOMException('已取消加载','AbortError');
  }
  const maxConfig=1024*1024;
  const cleanCase=path=>path.normalize('NFC').toLowerCase();
  const manifestName=/^(?:.*\.model3?|model3?(?:[_.\d].*)?|index\d*|\d+)\.json$/i;
  const dataName=/\.(?:physics3?|pose3?|motion3|exp3?|userdata3|cdi3|vtube|vts|cfg)\.json$|^(?:physics3?|pose3?|package(?:-lock)?|tsconfig)\.json$/i;
  const inputHint='请选择包含模型入口 JSON、.moc 或 .moc3 和贴图的完整目录或 ZIP';
  async function readConfig(entry,signal){
    checkStop(signal);
    const file=await entry.load(maxConfig,signal);
    if(file.size>maxConfig)fail('模型配置超过 1 MiB');
    let data;
    try{data=JSON.parse((await file.text()).replace(/^\uFEFF/,''))}
    catch{fail('入口不是有效的 JSON，请检查编码和格式')}
    checkStop(signal);
    return data;
  }
  async function scan(files,{signal}={}){
    checkStop(signal);
    const entries=files.length===1&&/\.zip$/i.test(files[0].name)?await unzip(files[0]):
      Array.from(files,file=>({path:file.webkitRelativePath||file.name,size:file.size,load:()=>file}));
    const index=new Map(),folded=new Map(),roots=[],extra=[];
    for(const e of entries){
      checkStop(signal);
      if(/(^|[\\/])(__MACOSX[\\/]|\.git[\\/]|[.][_])/.test(e.path))continue;
      const path=localPath(e.path);
      if(index.has(path))fail('模型中存在重名资源 · '+path);
      index.set(path,e);
      const lower=cleanCase(path);
      folded.set(lower,folded.has(lower)?null:path);
      const name=path.split('/').pop();
      if(!/\.json$/i.test(name)||dataName.test(name)||
        /(^|\/)(?:expr?|motions?|expressions?|mtn)(\/|$)/i.test(path))continue;
      if(manifestName.test(name)){
        let version=/\.model3\.json$/i.test(name)?3:2;
        // model3.json may mean the third outfit of a Cubism 2 character.
        if(/^model3\.json$/i.test(name)&&e.size!==undefined){
          try{if((await readConfig(e,signal))?.FileReferences)version=3}catch{checkStop(signal)}
        }
        roots.push({path,version});
      }else if(e.size!==undefined&&e.size<=maxConfig)extra.push(path);
    }
    // A settings file may describe an editor window, not a model. Accept
    // unusual entry names only when the JSON actually names a rig.
    for(const path of extra){
      checkStop(signal);
      try{
        const data=await readConfig(index.get(path),signal);
        if(data?.FileReferences?.Moc||data?.model&&Array.isArray(data.textures))
          roots.push({path,version:data.FileReferences?.Moc?3:2});
      }catch(e){checkStop(signal)}
    }
    checkStop(signal);
    const resolve=path=>index.has(path)?path:folded.get(cleanCase(path));
    return {roots,read:(root,options={})=>readModel(index,resolve,root,options.signal)};
  }
  async function parse(files,options){
    const pack=await scan(files,options);
    if(pack.roots.length>1)fail('发现多个模型配置，请在导入界面选择一份。');
    if(!pack.roots.length)fail(inputHint);
    return pack.read(pack.roots[0].path,options);
  }
  // Resolve *only* against the files in this selection. Never form a
  // filesystem or network request. Some outfits share ../general/*.json.
  function reference(dir,value){
    if(typeof value!=='string'||!value||/^([\\]|\/\/)|[:?#\x00-\x1f]/.test(value))fail('模型引用必须使用相对路径');
    const parts=dir?dir.split('/'):[];
    const plain=value.replaceAll('\\','/');
    for(const part of plain.split('/')){
      if(!part||part==='.')continue;
      if(part==='..'){
        if(!parts.length)fail('模型不能引用所选目录以外的上级目录');
        parts.pop();
      }else parts.push(part);
    }
    return parts.join('/');
  }
  async function readModel(index,resolve,root,signal){
    if(!index.has(root))fail('未找到所选模型配置 · '+root);
    const dir=root.substring(0,root.lastIndexOf('/'));
    const data=await readConfig(index.get(root),signal);
    const modern=!!data?.FileReferences||(!data?.model&&(data?.Version===3||/\.model3\.json$/i.test(root)));
    const src=modern?data?.FileReferences:data;
    const version=modern?3:2;
    const keyOf=(v2,v3)=>src?.[modern?v3:v2];
    const warnings=[],missing=[],refs=new Map();
    let matched=0;
    function ref(value,pattern,label,required=false){
      try{
        if(!value)fail(required?'入口缺少必需字段':'配置中没有指定文件');
        const path=reference(dir,value);
        if(!pattern.test(path))fail('文件类型不匹配');
        let exact=resolve(path);
        if(exact===undefined&&label==='动作'&&!value.includes('..')){
          // Several old exports label a TextAsset or montions directory
          // "motions". Only try aliases local to this configuration.
          const filename=path.split('/').pop(),base=dir?dir+'/':'';
          const matches=['motion','motions','mtn','montions','TextAsset']
            .map(alias=>resolve(base+alias+'/'+filename)).filter(x=>x!==undefined);
          if(matches.length===1)exact=matches[0];
        }
        if(exact===null)fail('存在多个仅大小写不同的同名文件');
        if(!exact)fail(typeof value==='string'&&value.includes('../')?'未找到共享文件，请选择包含上级目录的完整模型包':'缺少文件');
        const key=value.replaceAll('\\','/').replace(/^\/|^\.\/+/, '');
        if(exact!==path||value.startsWith('/')){
          matched++;
          warnings.push('已匹配 · '+value+' → '+exact);
        }
        refs.set(key,{entry:index.get(exact),required:required||!!refs.get(key)?.required,label});
        return key;
      }catch(err){
        (required?missing:warnings).push(label+' · '+String(value||'配置未指定')+' · '+err.message);
        return null;
      }
    }
    const moc=ref(keyOf('model','Moc'),modern?/\.moc3$/i:/\.moc$/i,modern?'模型 .moc3':'模型 .moc',true);
    const textures=keyOf('textures','Textures');
    if(!Array.isArray(textures)||!textures.length)missing.push('贴图 · 配置没有列出任何贴图');
    const clean={model:moc,textures:Array.isArray(textures)?textures.map(s=>ref(s,/\.(png|jpe?g)$/i,'贴图',true)):[]};
    if(missing.length)fail('模型资源不完整\n'+missing.join('\n'));
    for(const [key,modernKey] of [['physics','Physics'],['pose','Pose']]){
      const file=keyOf(key,modernKey);
      if(file)clean[key]=ref(file,/\.json$/i,key==='physics'?'物理':'姿态');
    }
    if(!modern)for(const k of ['layout','init_param','init_parts_visible','hit_areas'])if(src[k])clean[k]=src[k];
    const expressions=keyOf('expressions','Expressions');
    clean.expressions=[];
    if(Array.isArray(expressions))for(const item of expressions){
      const file=ref(modern?item?.File:item?.file,/\.json$/i,'表情');
      if(file)clean.expressions.push({name:String((modern?item?.Name:item?.name)||file.split('/').pop()),file});
    }
    clean.motions=Object.create(null);
    for(const [group,items] of Object.entries(keyOf('motions','Motions')||{})){
      if(!Array.isArray(items)||Object.hasOwn(Object.prototype,group))continue;
      const clips=[];
      for(const item of items){
        const file=ref(modern?item?.File:item?.file,modern?/\.motion3\.json$/i:/\.mtn$/i,'动作');
        if(!file)continue;
        const motion={file};
        for(const k of ['fade_in','fade_out'])if(Number.isFinite(item[k]))motion[k]=item[k];
        clips.push(motion);
      }
      if(clips.length)clean.motions[group]=clips;
    }
    const assets=new Map();
    let remaining=maxBytes;
    for(const [key,{entry,required,label}] of refs){
      checkStop(signal);
      try{
        const file=await entry.load(remaining,signal);
        if(!file.size)fail('文件为空');
        if(file.size>remaining)fail('模型资源合计超过 64 MiB');
        remaining-=file.size;
        if(key===moc){
          const magic=await file.slice(0,modern?4:3).text();
          if(magic!==(modern?'MOC3':'moc'))fail('无效的 '+(modern?'.moc3':'.moc')+' 文件，请导出运行用模型');
        }
        const type=/\.png$/i.test(key)?'image/png':/\.jpe?g$/i.test(key)?'image/jpeg':'application/octet-stream';
        if(!required&&/\.json$/i.test(key)){
          try{JSON.parse((await file.text()).replace(/^\uFEFF/,''))}
          catch{fail('JSON 损坏')}
        }
        assets.set(key,new Blob([file],{type}));
      }catch(error){
        checkStop(signal);
        const message=label+' · '+key+' · '+error.message;
        if(required||/超过/.test(error.message))fail(message);
        warnings.push(message);
      }
    }
    for(const k of ['physics','pose'])if(!assets.has(clean[k]))delete clean[k];
    clean.expressions=clean.expressions.filter(x=>assets.has(x.file));
    for(const [group,clips] of Object.entries(clean.motions)){
      const good=clips.filter(x=>assets.has(x.file));
      if(good.length)clean.motions[group]=good;else delete clean.motions[group];
    }
    checkStop(signal);
    const segments=root.split('/'),name=segments.at(-1);
    const folder=/^(normal|destroy)$/i.test(segments.at(-2))?segments.slice(-3,-1).join(' · '):segments.at(-2);
    const simple=/^(model3?|index)([_.\d].*)?\.json$/i.test(name);
    const variant=simple?name.replace(/^(?:model3?|index)[._]?/i,'').replace(/\.?json$/i,''):'';
    const title=simple&&folder?[folder,variant].filter(Boolean).join(' · '):name.replace(/(?:\.model3?|\.settings)?\.json$/i,'');
    return {name,version,manifest:clean,assets,title,origin:segments.slice(-4).join('/'),warnings,matched};
  }
  // Keep v1 readable by the previous preview. Metadata, models and the
  // verified runtime use separate keys so opening a menu never reads textures.
  let database;
  function transaction(db,mode,body){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('avatar',mode),box=tx.objectStore('avatar');
      let result,cause;
      function get(key,fn){
        const request=box.get(key);
        request.onsuccess=()=>{
          try{fn(request.result)}
          catch(e){cause=e;tx.abort()}
        };
      }
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(cause||tx.error||Error('无法保存模型，请检查本机存储空间'));
      body(box,get,value=>{result=value});
    });
  }
  function displayName(input){
    const value=String(input||'').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').trim();
    if(!value||value.length>64)fail('名称需包含 1–64 个字符');
    return value;
  }
  function entry(model,items){
    const title=displayName((model.title||model.name.replace(/\.model\.json$/i,'')).slice(0,56)||'Live2D');
    const names=new Set(items.map(i=>i.name));
    let name=title,n=1;
    while(names.has(name))name=title+' ('+(++n)+')';
    let bytes=0;
    for(const file of model.assets.values())bytes+=file.size;
    return {id:crypto.randomUUID(),name,file:model.name,origin:model.origin,version:model.version||2,bytes};
  }
  function add(box,catalog,bundle,activate=true){
    const record=entry(bundle.model,catalog.items);
    catalog.items.push(record);
    if(activate)catalog.active=record.id;
    box.put(bundle.model,'model:'+record.id);
    if(bundle.code)box.put(bundle.code,'runtime');
    box.put(catalog,'catalog');
    return record.id;
  }
  function connect(){
    if(!window.indexedDB)return Promise.reject(Error('当前窗口不能保存模型'));
    return database??=new Promise((resolve,reject)=>{
      const q=indexedDB.open('digwriter-assistant-avatar',1);
      q.onupgradeneeded=()=>q.result.createObjectStore('avatar');
      q.onerror=()=>reject(q.error);
      q.onsuccess=()=>{
        const db=q.result;
        db.onversionchange=()=>{db.close();database=null};
        // Migrate the single-model record atomically on first access.
        transaction(db,'readwrite',(box,get)=>{
          get('current',prior=>{
            if(!prior?.model)return;
            get('catalog',catalog=>{
              add(box,catalog||{items:[]},prior);
              box.delete('current');
            });
          });
        }).then(()=>resolve(db),reject);
      };
    }).catch(error=>{database=null;throw error});
  }
  async function catalog(fn,mode='readonly'){
    return transaction(await connect(),mode,(box,get,done)=>{
      get('catalog',data=>fn(data||{items:[],active:null},box,get,done));
    });
  }
  const list=()=>catalog((data,box,get,done)=>done(data));
  const readBundle=id=>catalog((data,box,get,done)=>{
    const selected=id||data.active;
    if(!selected)return;
    if(!data.items.some(row=>row.id===selected))fail('此模型已移除');
    get('model:'+selected,model=>get('runtime',code=>done({model,code,id:selected})));
  });
  const storeLocal=(model,code)=>catalog((data,box,get,done)=>done(add(box,data,{model,code},false)),'readwrite');
  const saveBundle=bundle=>catalog((data,box,get,done)=>done(add(box,data,bundle)),'readwrite');
  function change(id,action){
    return catalog((data,box,get,done)=>{
      const record=data.items.find(row=>row.id===id);
      if(!record)fail('此模型已移除');
      action(data,record,box);box.put(data,'catalog');done(data);
    },'readwrite');
  }
  const select=(id,code)=>change(id,(data,record,box)=>{
    data.active=id;
    if(record.pending)record.pending=false;
    if(code)box.put(code,'runtime');
  });
  // Import only the selected local files. Keep the live avatar, active id
  // and runtime intact until the user explicitly opens a saved model.
  async function preload(pack,rows,{signal,progress}={}){
    const report={added:0,skipped:0,errors:[],cancelled:false};
    const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
      b=>b.toString(16).padStart(2,'0')).join('');
    for(const row of rows){
      if(signal?.aborted){report.cancelled=true;break}
      progress?.(row,report);
      try{
        const model=await pack.read(row.path,{signal});
        const content=[];
        for(const [name,file] of model.assets){
          if(signal?.aborted)break;
          content.push([name,await hash(await file.arrayBuffer())]);
        }
        const key=await hash(new TextEncoder().encode(JSON.stringify([model.manifest,content])));
        if(signal?.aborted){report.cancelled=true;break}
        const added=await catalog((data,box,get,done)=>{
          if(data.items.some(r=>r.fingerprint===key)){done(false);return}
          const record={...entry(model,data.items),fingerprint:key,pending:true};
          data.items.push(record);
          box.put(model,'model:'+record.id);
          box.put(data,'catalog');done(true);
        },'readwrite');
        if(added)report.added++;else report.skipped++;
      }catch(e){
        if(signal?.aborted){report.cancelled=true;break}
        report.errors.push({path:row.path,reason:e.message});
        if(e.name==='QuotaExceededError'){report.cancelled=true;break}
      }
    }
    return report;
  }
  const rename=(id,title)=>change(id,(data,row)=>{
    const name=displayName(title);
    if(data.items.some(other=>other.id!==id&&other.name===name))fail('模型名称已存在');
    row.name=name;
  });
  const remove=id=>change(id,(data,row,box)=>{
    box.delete('model:'+id);
    data.items=data.items.filter(r=>r.id!==id);
    if(data.active===id)data.active=data.items[0]?.id||null;
    if(!data.items.length)box.delete('runtime');
  });
  const clear=async()=>transaction(await connect(),'readwrite',box=>box.clear());
  async function scripts(cache,signal){
    return Promise.all(runtime.map(async([file,hash],i)=>{
      let source=cache?.[i];
      if(!source){
        if(cache)fail('Live2D 运行库缓存不完整，请重新导入');
        const url='https://unpkg.com/live2d-widget@3.1.4/lib/'+file;
        const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:signal&&AbortSignal.any?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)})
          .catch(()=>fail('无法连接 unpkg.com，首次加载 Live2D 需要网络'));
        if(!r.ok)fail('无法获取 Live2D 运行库');
        source=await r.arrayBuffer();
      }
      const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',source));
      if(Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')!==hash)fail('Live2D 组件校验失败，已停止加载');
      return source;
    }));
  }
  function renderData(model){
    const m=model.manifest,motions=[];
    for(const [group,clips] of Object.entries(m.motions||{})){
      for(const clip of clips)motions.push({group,id:clip.file,file:clip.file.split('/').pop()});
    }
    return {moc:m.model,textures:m.textures,physics:m.physics,pose:m.pose,motions,
      expressions:(m.expressions||[]).map(e=>({id:e.file,name:e.name})),
      initParams:m.init_param,initParts:m.init_parts_visible};
  }
  async function prepare(files,id,{pack,root,signal,download=false}={}){
    checkStop(signal);
    const imported=pack?await pack.read(root,{signal}):files?.length?await parse(files,{signal}):null;
    const stored=imported?null:await readBundle(id);
    const source=imported||stored?.model;
    if(!source)fail('请先选择本地模型目录或 ZIP');
    const version=source.version||2;
    checkStop(signal);
    const offline=await SF.avatarPack?.localRuntime(version);
    checkStop(signal);
    if(offline){
      const resources=new Map();
      // Read once. The preview and the final renderer use the same bytes,
      // even if the input was a temporary folder on a removable drive.
      for(const [key,file] of source.assets){
        checkStop(signal);
        const bytes=await file.arrayBuffer();
        resources.set(key,bytes);
        if(imported)source.assets.set(key,new Blob([bytes],{type:file.type}));
      }
      checkStop(signal);
      return {id:stored?.id,pack:true,version,source,model:renderData(source),resources,code:offline};
    }
    if(version!==2)fail('此模型需要 Cubism 3 离线运行库。请使用含模型包的安装版，或将 DigWriter-Avatars.dwpack 放在程序旁再重试。');
    // Portable installations without the sidecar retain the old C2 widget.
    // A preview must never cause an unsolicited connection to a CDN.
    const cached=stored?.code||(await transaction(await connect(),'readonly',(box,get,done)=>get('runtime',done)));
    checkStop(signal);
    let code;
    if(cached)try{code=await scripts(cached)}catch{/* An invalid cache is never executed. */}
    if(!code&&!download){
      const error=Error('缺少离线运行库。可安装预载模型包，或从 unpkg.com 下载并校验 Cubism 2 兼容组件。模型文件不会上传。');
      error.code='WIDGET_REQUIRED';throw error;
    }
    if(!code){
      try{code=await scripts(null,signal)}
      catch(error){error.code='WIDGET_REQUIRED';throw error}
    }
    checkStop(signal);
    return {model:source,code,id:stored?.id};
  }
  SF.assistantModel={parse,scan,preload,prepare,renderData,inputHint,list,readBundle,saveBundle,storeLocal,select,rename,remove,clear};
})(window.SF);
