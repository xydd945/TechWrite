'use strict';
// Convert a local, user-supplied collection into one optional, non-executable
// sidecar. The public build never embeds a collection or reads a remote URL.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {guard}=require('./wave-input.cjs');
const {posix}=path;
const magic='DWAV0001',filename='DigWriter-Avatars.dwpack';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const definitions=require('../../ui/assets/assistant/imuncle-index.json');
const runtimes=[
  ['js/live2d.js','2804c53faebaa60fb8f704a891a66b4f8735dd3a6dc66ab694fd1c5444fffbde'],
  ['live2d_3/js/live2dcubismcore.min.js','a60198686ce8c1feb7c95193dc16cb466c1c7da2f7bcbb777bcfcb3202b1e154'],
  ['live2d_3/js/live2dcubismframework.js','13d7ed014349c102014191a7c11a135e938e1b41d989f1a963360dbb4d90ab19']
];
function inventory(root){
  const map=new Map();
  function visit(rel){
    const target=path.join(root,rel);
    if(fs.lstatSync(target).isSymbolicLink()||fs.realpathSync(target)!==target)throw Error('Linked input '+rel);
    for(const ent of fs.readdirSync(target,{withFileTypes:true})){
      const name=posix.join(rel,ent.name);
      if(ent.isSymbolicLink())throw Error('Linked asset '+name);
      if(ent.isDirectory())visit(name);
      else if(ent.isFile()&&/\.(?:moc3?|json|png|jpg|mtn)$/i.test(name)){
        if(map.has(name.toLowerCase()))throw Error('Ambiguous filename '+name);
        map.set(name.toLowerCase(),name);
      }
    }
  }
  visit('model');visit('live2d_3/model');
  return map;
}
function build(source,dest,previewDir){
  const root=fs.realpathSync(source);
  const available=inventory(root);
  const output=path.resolve(dest);
  guard(1024**3);
  fs.mkdirSync(output,{recursive:true});
  if(fs.realpathSync(output)!==output)throw Error('Unexpected output directory');
  const out=path.join(output,filename);
  if(fs.existsSync(out))throw Error('Select a new staging directory');
  const tmp=out+'.'+crypto.randomUUID()+'.partial';
  const fd=fs.openSync(tmp,'wx');
  let cursor=16;
  const parts=[],byContent=new Map(),byName=new Map(),rows=[],report=[];
  function put(bytes){
    if(!bytes.length||bytes.length>64*1024**2)throw Error('Invalid resource size');
    const hash=sha(bytes);
    if(byContent.has(hash))return byContent.get(hash);
    const id=parts.length;
    if(fs.writeSync(fd,bytes,0,bytes.length,cursor)!==bytes.length)throw Error('Short write');
    parts.push([cursor,bytes.length,hash]);cursor+=bytes.length;
    byContent.set(hash,id);return id;
  }
  function part(name,kind){
    if(byName.has(name))return byName.get(name);
    let bytes=fs.readFileSync(path.join(root,name));
    // A legacy export contains a valid motion followed by a NUL delimiter,
    // binary padding and an unrelated second export. Cubism reads the first.
    if(kind==='motion'&&name==='model/shifuku/motions/motion08.mtn'&&bytes.includes(0)){
      const first=bytes.indexOf(0);
      if(first<1||!bytes.subarray(first).includes('# Live2D Animator Motion Data'))throw Error('Invalid motion delimiter');
      bytes=bytes.subarray(0,first);
    }
    if(kind==='moc'&&!['MOC3','moc'].some(prefix=>bytes.toString('ascii',0,prefix.length)===prefix))
      throw Error('Invalid model header: '+name);
    if(kind==='texture'&&bytes.toString('hex',0,8)!=='89504e470d0a1a0a'&&bytes.readUInt16BE(0)!==0xffd8)
      throw Error('Invalid image: '+name);
    const id=put(bytes);byName.set(name,id);return id;
  }
  function model(row,config){
    const folder=(row.version===2?'model/':'live2d_3/model/')+row.folder;
    const key=folder+'/'+config;
    const json=JSON.parse(fs.readFileSync(path.join(root,available.get(key.toLowerCase())),'utf8').replace(/^\uFEFF/,''));
    const data=json.FileReferences||json;
    if(!data.model&&!data.Moc){
      if(config.endsWith('.settings.json'))return;
      throw Error('Missing model in '+key);
    }
    const v3=row.version===3;
    const refs=new Set(),warnings=[],repairs=[];
    const extensions={moc:v3?/\.moc3$/i:/\.moc$/i,texture:/\.(png|jpg)$/i,motion:v3?/\.motion3\.json$/i:/\.mtn$/i,physics:/\.json$/i,pose:/\.json$/i,expression:/\.json$/i};
    function resolve(relative,kind){
      if(typeof relative==='string'&&/^\/[^/]/.test(relative)){
        repairs.push([relative,relative.slice(1)]);relative=relative.slice(1);
      }
      if(typeof relative!=='string'||/[:?\\#\x00-\x1f]|^\//.test(relative)||!extensions[kind].test(relative))throw Error('Invalid reference in '+key+' ('+kind+')');
      const request=posix.join(folder,relative);
      if(!request.startsWith((v3?'live2d_3/model/':'model/')+row.folder.split('/')[0]+'/'))throw Error('Reference outside model family: '+key);
      let name=available.get(request.toLowerCase());
      // Some manifests refer to "motions" but their files live in
      // "montions" or "TextAsset". Never borrow another character's motion.
      if(!name&&kind==='motion'){
        const matches=[...available.values()].filter(p=>p.startsWith(folder+'/')&&posix.basename(p).toLowerCase()===posix.basename(relative).toLowerCase());
        if(matches.length===1)name=matches[0];
      }
      if(!name){
        if(kind==='moc'||kind==='texture')throw Error('Required asset missing: '+request);
        warnings.push(relative);return null;
      }
      if(name!==request)repairs.push([relative,posix.relative(folder,name)]);
      const id=part(name,kind);refs.add(id);return id;
    }
    let mocFile=data.model||data.Moc;
    if(key==='model/live_uu/model_usb.json'&&mocFile==='model.moc'&&available.has('model/live_uu/model_usb.moc')){
      repairs.push([mocFile,'model_usb.moc']);mocFile='model_usb.moc';
    }
    const moc=resolve(mocFile,'moc'),textures=(data.textures||data.Textures).map(t=>resolve(t,'texture'));
    if(!textures.length)throw Error('No textures: '+key);
    const physics=data.physics||data.Physics,pose=data.pose||data.Pose;
    const rig=physics?resolve(physics,'physics'):null;
    const positions=pose?resolve(pose,'pose'):null;
    const motions=[],expressions=[];
    for(const [group,clips] of Object.entries(data.motions||data.Motions||{})){
      for(const clip of clips){
        const target=clip.file||clip.File;
        if(!target)continue;
        const id=resolve(target,'motion');
        if(id!==null)motions.push({group,file:posix.basename(target),id});
      }
    }
    for(const item of data.expressions||data.Expressions||[]){
      const id=resolve(item.file||item.File,'expression');
      if(id!==null)expressions.push({name:item.name||item.Name,id});
    }
    const id='pack:'+sha(key).slice(0,24);
    const alternate=key==='live2d_3/model/Azue Lane(JP)/bisimai_2/3712cc44403f6c247db4d7c0edd16016.model3.json';
    const name=(alternate?'Bismarck · 旧版':row.folder==='Azue Lane(JP)/bisimai_2'?'Bismarck · 新版':row.name)+(row.version===2&&row.files.filter(f=>!f.endsWith('.settings.json')).length>1?
      ' · '+config.replace(/\.model3?\.json$|\.json$/i,'').replace(/^model\./,''):'');
    const model={moc,textures,physics:rig,pose:positions,motions,expressions};
    if(key==='model/stl/stl.model.json')model.emptyTextureSlot=2;
    if(alternate){
      // Both configurations point at the same atlas, but it was repacked
      // for the newer mesh. Retain the old rig and use compatible UVs only.
      model.uvSource=resolve('bisimai_2.moc3','moc');
      repairs.push(['textures/texture_00.png','bisimai_2.moc3: mapped UVs']);
    }
    const ids=[...refs];
    const bytes=ids.reduce((sum,id)=>sum+parts[id][1],0);
    const item={id,version:row.version,folder:row.folder,config,name,bytes,ids,model};
    if(alternate)item.note='旧版骨骼与新版贴图共用，保留 373 个同拓扑网格，略去 6 个不匹配的装饰网格。';
    if(model.emptyTextureSlot)item.note='原文件未提供第三张贴图，该纹理槽按透明处理。';
    if(warnings.length)item.missing=[...new Set(warnings)];
    if(previewDir){
      const thumb=fs.readFileSync(path.join(previewDir,id.slice(5)+'.png'));
      if(thumb.toString('hex',0,8)!=='89504e470d0a1a0a'||thumb.length>500000)throw Error('Invalid thumbnail');
      item.thumb=put(thumb);
    }
    rows.push(item);
    if(warnings.length||repairs.length)report.push({key,repairs,missing:item.missing||[]});
  }
  let closed=false;
  try{
    const scripts=runtimes.map(([name,hash])=>{
      const full=path.join(root,name);
      if(fs.realpathSync(full)!==full)throw Error('Unexpected runtime path');
      const bytes=Buffer.from(fs.readFileSync(full,'utf8').replace(/\r\n/g,'\n'));
      if(sha(bytes)!==hash)throw Error('Unrecognized runtime '+name);
      return put(bytes);
    });
    for(const row of definitions.entries)for(const file of row.files)model(row,file);
    if(rows.length!==252||new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('Unexpected number of models');
    const toc=Buffer.from(JSON.stringify({format:1,source:definitions.source,scripts,parts,rows}));
    if(toc.length>8*1024**2||cursor>0xffffffff)throw Error('Pack too large');
    const header=Buffer.alloc(16);header.write(magic);header.writeUInt32LE(cursor,8);header.writeUInt32LE(toc.length,12);
    if(fs.writeSync(fd,toc,0,toc.length,cursor)!==toc.length||fs.writeSync(fd,header,0,16,0)!==16)throw Error('Short write');
    fs.fsyncSync(fd);fs.closeSync(fd);closed=true;
    fs.renameSync(tmp,out);
    const stats={count:rows.length,versions:[2,3].map(v=>rows.filter(r=>r.version===v).length),
      directories:new Set(rows.map(r=>r.folder)).size,unique:parts.length,mocs:new Set(rows.map(r=>r.model.moc)).size,
      bytes:cursor+toc.length,thumbs:rows.filter(r=>r.thumb!=null).length,
      pathsRepaired:report.reduce((n,r)=>n+r.repairs.length,0),missing:report.filter(r=>r.missing.length).length};
    fs.writeFileSync(path.join(output,'pack-report.json'),JSON.stringify({stats,report},null,2),{flag:'wx'});
    console.log(JSON.stringify(stats));
  }finally{
    if(!closed)fs.closeSync(fd);
    if(fs.existsSync(tmp))fs.unlinkSync(tmp);
  }
}
if(require.main===module){
  const [source,dest,thumbs]=process.argv.slice(2);
  if(!source||!dest)throw Error('Expected a local model root and a new output folder');
  build(source,dest,thumbs);
}
module.exports={build,filename};
