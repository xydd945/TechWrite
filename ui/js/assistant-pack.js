/* A local collection is an optional sidecar, not a workspace. Keeping the
   index separate from the assets lets us search without decoding every rig. */
(function(SF){
  'use strict';
  const pins=[
    '2804c53faebaa60fb8f704a891a66b4f8735dd3a6dc66ab694fd1c5444fffbde',
    'a60198686ce8c1feb7c95193dc16cb466c1c7da2f7bcbb777bcfcb3202b1e154',
    '13d7ed014349c102014191a7c11a135e938e1b41d989f1a963360dbb4d90ab19'
  ];
  const isPack=id=>typeof id==='string'&&/^pack:[a-f0-9]{24}$/.test(id);
  const key='assistant.pack.choice.v1';
  const saved=()=>SF.lab.read(key,{})||{};
  let request,library;
  const runtime=new Map();
  function check(value,message='精灵资源包不完整或版本不匹配'){
    if(!value)throw Error(message);
  }
  function validate(toc){
    check(toc.format===1&&Array.isArray(toc.rows)&&Array.isArray(toc.parts)&&Array.isArray(toc.scripts));
    check(toc.scripts.length===pins.length&&toc.rows.length>0);
    const valid=id=>Number.isSafeInteger(id)&&id>=0&&id<toc.parts.length;
    for(const [offset,length,hash] of toc.parts){
      check(Number.isSafeInteger(offset)&&offset>=16&&Number.isSafeInteger(length)&&length>0&&
        length<=64*1024*1024&&typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash));
    }
    for(const [i,id] of toc.scripts.entries())check(valid(id)&&toc.parts[id][2]===pins[i],'模型运行库与本机版本不匹配');
    if(toc.lumi!=null)check(valid(toc.lumi)&&toc.parts[toc.lumi][1]<=1024*1024);
    const byId=new Map();
    for(const row of toc.rows){
      check(isPack(row.id)&&!byId.has(row.id)&&[2,3].includes(row.version));
      for(const k of ['name','config','folder'])check(typeof row[k]==='string'&&row[k].length<=512);
      check(Array.isArray(row.ids)&&row.ids.length<=2048&&row.ids.every(valid)&&row.model&&
        Array.isArray(row.model.textures)&&row.model.textures.length&&row.ids.includes(row.model.moc)&&
        row.model.textures.every(id=>row.ids.includes(id)));
      check(row.thumb==null||valid(row.thumb));
      byId.set(row.id,row);
    }
    return {...toc,byId};
  }
  async function read(parts){
    const raw=await SF.api.invoke('assistant_pack_read',{parts});
    if(raw==null)return new Uint8Array();
    return new Uint8Array(raw);
  }
  async function catalog(){
    if(!SF.api.available)return null;
    if(!request)request=read([]).then(bytes=>{
      // A user may add the optional sidecar while the app is open.
      if(!bytes.length){request=null;return null}
      check(bytes.length<=8*1024*1024);
      library=validate(JSON.parse(new TextDecoder().decode(bytes)));
      return library;
    }).catch(error=>{request=null;throw error});
    return request;
  }
  async function fetchParts(ids){
    const toc=await catalog();
    check(toc&&ids.length>0&&ids.length<=2048);
    const order=[...new Set(ids)].sort((a,b)=>toc.parts[a][0]-toc.parts[b][0]);
    const ranges=order.map(id=>toc.parts[id].slice(0,2));
    const total=ranges.reduce((n,p)=>n+p[1],0);
    check(total<=64*1024*1024);
    const bytes=await read(ranges);
    check(bytes.length===total);
    const result=new Map();
    let start=0;
    await Promise.all(order.map(async id=>{
      const [,length,hash]=toc.parts[id],data=bytes.slice(start,start+length);
      start+=length;
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
      const value=Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('');
      check(value===hash,'精灵资源文件校验失败，已保留原模型');
      result.set(id,data.buffer);
    }));
    return result;
  }
  const scriptsFor=(toc,version)=>version===2?toc.scripts.slice(0,1):toc.scripts.slice(1);
  // External and built-in models share the same pinned runtimes. A local
  // directory or ZIP can only contribute model data, never executable code.
  async function localRuntime(version){
    const toc=await catalog();
    if(!toc)return null;
    const scripts=scriptsFor(toc,version),missing=scripts.filter(id=>!runtime.has(id));
    if(missing.length){
      const data=await fetchParts(missing);
      for(const [id,bytes] of data)runtime.set(id,bytes);
    }
    return scripts.map(id=>runtime.get(id));
  }
  async function prepare(id){
    const toc=await catalog();
    const row=toc?.byId.get(id);
    check(row,'找不到已选择的预载模型，请检查个人模型包或重装以恢复安装版内置资源');
    const scripts=scriptsFor(toc,row.version);
    const data=await fetchParts(row.ids.concat(scripts.filter(i=>!runtime.has(i))));
    for(const i of scripts){
      if(data.has(i)){runtime.set(i,data.get(i));data.delete(i)}
      check(runtime.has(i));
    }
    return {id,pack:true,version:row.version,model:row.model,resources:data,code:scripts.map(i=>runtime.get(i))};
  }
  function remember(id){
    const prefs=saved();
    if(isPack(id)){
      prefs.selected=id;
      prefs.recent=[id,...(prefs.recent||[]).filter(s=>s!==id)].slice(0,8);
    }else delete prefs.selected;
    SF.lab.save(key,prefs);
  }
  function favorite(id){
    const prefs=saved(),set=new Set(prefs.favorites);
    if(set.has(id))set.delete(id);else set.add(id);
    prefs.favorites=Array.from(set);SF.lab.save(key,prefs);
    return set.has(id);
  }
  const lookUp=id=>library?.byId.get(id);
  function quick(){
    const p=saved();
    return Array.from(new Set([p.selected,...p.favorites||[],...p.recent||[]])).map(lookUp).filter(Boolean).slice(0,6);
  }
  // The office pack fits in one menu. Keep its order stable even when a
  // new favorite is selected. Larger collections have their own gallery.
  function switchList(){
    const rows=library?.rows||[];
    if(rows.length<=6)return rows;
    const list=quick(),seen=new Set(list.map(r=>r.folder));
    for(const row of rows){
      if(list.length>=6)break;
      if(row.missing?.length||seen.has(row.folder))continue;
      list.push(row);seen.add(row.folder);
    }
    return list;
  }
  async function nativeLumi(){
    const toc=await catalog();
    if(toc?.lumi==null)return null;
    const bytes=(await fetchParts([toc.lumi])).get(toc.lumi);
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  SF.avatarPack={catalog,hasLumi:()=>library?.lumi!=null,nativeLumi,prepare,localRuntime,fetchParts,isPack,saved,remember,favorite,quick,switchList,lookUp,validate};
})(window.SF);
