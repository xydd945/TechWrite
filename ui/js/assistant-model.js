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
    const archive=await window.JSZip.loadAsync(await file.arrayBuffer());
    return Object.values(archive.files).filter(e=>!e.dir).map(e=>({
      path:e.unsafeOriginalName||e.name,
      load(remaining){
        // Stop inflation if the actual output exceeds the budget, regardless
        // of the size declared in the central directory.
        return new Promise((resolve,reject)=>{
          const chunks=[],stream=e.internalStream('uint8array');
          stream.on('data',data=>{
            remaining-=data.byteLength;
            if(remaining<0){stream.pause();reject(Error('解压后的模型资源超过限制'));return}
            chunks.push(data);
          }).on('error',reject).on('end',()=>resolve(new Blob(chunks))).resume();
        });
      }
    }));
  }
  async function scan(files){
    const entries=files.length===1&&/\.zip$/i.test(files[0].name)?await unzip(files[0]):
      Array.from(files,file=>({path:file.webkitRelativePath||file.name,load:()=>file}));
    const index=new Map(),roots=[];
    for(const e of entries){
      if(/(^|\/)(__MACOSX\/|\._)/.test(e.path))continue;
      const path=localPath(e.path);
      if(index.has(path))fail('模型中存在重名资源');
      index.set(path,e);
      const name=path.split('/').pop();
      if(!/^(?:.*\.model3?|model(?:[_.\d].*)?|index\d*|.*\.settings|\d+)\.json$/i.test(name))continue;
      if(/(^|\/)(?:expr?|motions?|expressions?|mtn)(\/|$)/i.test(path))continue;
      roots.push({path,version:/\.model3\.json$/i.test(name)?3:2});
    }
    return {roots,read:root=>readModel(index,root)};
  }
  async function parse(files){
    const pack=await scan(files);
    if(pack.roots.length>1)fail('发现多个模型配置，请从「管理模型 → 批量导入」选择。');
    if(!pack.roots.length)fail('未找到 Cubism 2 模型配置');
    return pack.read(pack.roots[0].path);
  }
  async function readModel(index,root){
    const dir=root.slice(0,root.lastIndexOf('/')+1);
    const manifest=await index.get(root).load(1024*1024);
    if(manifest.size>1024*1024)fail('模型配置文件过大');
    const data=JSON.parse((await manifest.text()).replace(/^\uFEFF/,''));
    if(data?.FileReferences?.Moc||data?.Version===3)fail('当前渲染器不支持 Cubism 3');
    if(!data||!Array.isArray(data.textures)||!data.textures.length||!data.model)fail('模型缺少 .moc 或贴图清单');
    const refs=new Set();
    function ref(path,pattern){
      const key=localPath(path);
      if(!pattern.test(key)||!index.has(dir+key))fail('模型资源缺失或类型不匹配 · '+key);
      refs.add(key);return key;
    }
    // Forward only the widget's supported data fields. Ignore sound, URLs,
    // plugins and any arbitrary program files accompanying the model.
    const clean={model:ref(data.model,/\.moc$/i),textures:data.textures.map(s=>ref(s,/\.(png|jpe?g)$/i))};
    for(const k of ['physics','pose'])if(data[k])clean[k]=ref(data[k],/\.json$/i);
    for(const k of ['layout','init_param','init_parts_visible','hit_areas'])if(data[k])clean[k]=data[k];
    if(data.expressions)clean.expressions=data.expressions.map(x=>({name:x.name,file:ref(x.file,/\.json$/i)}));
    if(data.motions){
      clean.motions=Object.create(null);
      for(const [group,items] of Object.entries(data.motions)){
        if(!/^[\p{L}\p{N}_ .-]+$/u.test(group)||Object.hasOwn(Object.prototype,group))continue;
        clean.motions[group]=items.map(x=>{
          const motion={file:ref(x.file,/\.mtn$/i)};
          for(const k of ['fade_in','fade_out'])if(Number.isFinite(x[k]))motion[k]=x[k];
          return motion;
        });
      }
    }
    let remaining=maxBytes;
    const assets=new Map();
    for(const key of refs){
      const file=await index.get(dir+key).load(remaining);
      remaining-=file.size;
      if(!file.size||remaining<0)fail('模型资源为空或合计超过 64 MiB');
      if(key===clean.model){
        const head=await file.slice(0,3).text();
        if(head!=='moc')fail('无效的 Cubism 2 .moc 文件');
      }
      const type=/\.png$/i.test(key)?'image/png':/\.jpe?g$/i.test(key)?'image/jpeg':'application/octet-stream';
      assets.set(key,new Blob([file],{type}));
    }
    const segments=root.split('/'),name=segments.at(-1);
    const folder=/^(normal|destroy)$/i.test(segments.at(-2))?segments.slice(-3,-1).join(' · '):segments.at(-2);
    const simple=/^(model|index)([_.\d].*)?\.json$/i.test(name);
    const variant=simple?name.replace(/^(?:model|index)[._]?/i,'').replace(/\.?json$/i,''):'';
    const title=simple&&folder?[folder,variant].filter(Boolean).join(' · '):name.replace(/(?:\.model|\.settings)?\.json$/i,'');
    return {name,manifest:clean,assets,title,origin:segments.slice(-4).join('/')};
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
    return {id:crypto.randomUUID(),name,file:model.name,origin:model.origin,bytes};
  }
  function add(box,catalog,bundle){
    const record=entry(bundle.model,catalog.items);
    catalog.items.push(record);
    catalog.active=record.id;
    box.put(bundle.model,'model:'+record.id);
    box.put(bundle.code,'runtime');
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
    if(record.pending){record.pending=false;box.put(code,'runtime')}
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
        if(row.version!==2)fail('当前渲染器不支持 Cubism 3');
        const model=await pack.read(row.path);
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
  async function scripts(cache){
    return Promise.all(runtime.map(async([file,hash],i)=>{
      let source=cache?.[i];
      if(!source){
        if(cache)fail('Live2D 运行库缓存不完整，请重新导入');
        const url='https://unpkg.com/live2d-widget@3.1.4/lib/'+file;
        const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(15000)})
          .catch(()=>fail('无法连接 unpkg.com，首次加载 Live2D 需要网络'));
        if(!r.ok)fail('无法获取 Live2D 运行库');
        source=await r.arrayBuffer();
      }
      const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',source));
      if(Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')!==hash)fail('Live2D 组件校验失败，已停止加载');
      return source;
    }));
  }
  async function prepare(files,id){
    const model=files?.length?await parse(files):null;
    const previous=model?await transaction(await connect(),'readonly',(box,get,done)=>get('runtime',code=>done({code}))):await readBundle(id);
    const selected=model||previous?.model;
    if(!selected)fail('请先导入 Live2D 模型');
    let code;
    try{code=await scripts(previous?.code)}
    catch(error){
      if(!model||!previous?.code)throw error;
      code=await scripts();
    }
    return {model:selected,code,id:previous?.id};
  }
  SF.assistantModel={parse,scan,preload,prepare,list,readBundle,saveBundle,select,rename,remove,clear};
})(window.SF);
