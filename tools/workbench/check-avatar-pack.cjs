'use strict';
// Offline structure and payload verification. No script from the pack runs.
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict'),vm=require('node:vm');
const path=require('node:path');
const {filename}=require('./build-avatars.cjs');
function verify(root){
  const file=path.join(root,filename),fd=fs.openSync(file,'r');
  const digest=crypto.createHash('sha256');
  function bytes(at,count){
    assert(Number.isSafeInteger(count)&&count>0&&count<64*1024**2);
    const value=Buffer.alloc(count);
    assert.equal(fs.readSync(fd,value,0,count,at),count);
    return value;
  }
  try{
    const header=bytes(0,16),start=header.readUInt32LE(8),length=header.readUInt32LE(12);
    assert.equal(header.toString('ascii',0,8),'DWAV0001');
    assert(length<=8*1024**2&&start+length===fs.fstatSync(fd).size);
    const json=bytes(start,length);
    const SF={};
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../ui/js/assistant-pack.js'),'utf8'),{window:{SF}});
    const data=SF.avatarPack.validate(JSON.parse(json));
    const types=new Map();
    const record=(i,type)=>{
      if(i==null)return;
      assert(Number.isSafeInteger(i)&&i>=0&&i<data.parts.length);
      if(types.has(i))assert.equal(types.get(i),type);
      types.set(i,type);
    };
    if(data.profile==='office-v1'){
      require('./curate-avatars.cjs').validateOffice(data);
      record(data.lumi,'lumi');
    }
    for(const script of data.scripts)record(script,'runtime');
    const folders=new Set(),models=new Set();
    for(const row of data.rows){
      const m=row.model;
      folders.add(row.folder);models.add(m.moc);
      record(m.moc,'moc'+row.version);record(m.uvSource,'moc3');
      record(row.thumb,'thumbnail');
      for(const id of m.textures)record(id,'texture');
      for(const clip of m.motions)record(clip.id,row.version===3?'json':'motion');
      for(const e of m.expressions)record(e.id,'json');
      record(m.physics,'json');record(m.pose,'json');
      const refs=new Set([m.moc,m.uvSource,...m.textures,m.physics,m.pose,...m.motions.map(x=>x.id),
        ...m.expressions.map(x=>x.id)].filter(x=>x!=null));
      assert.deepEqual([...refs].sort((a,b)=>a-b),[...row.ids].sort((a,b)=>a-b));
      assert.equal(row.bytes,row.ids.reduce((sum,i)=>sum+data.parts[i][1],0));
    }
    assert.equal(types.size,data.parts.length);
    let offset=16;
    digest.update(header);
    for(const [id,[at,size,hash]] of data.parts.entries()){
      assert.equal(offset,at);
      const part=bytes(at,size);
      assert.equal(crypto.createHash('sha256').update(part).digest('hex'),hash);
      switch(types.get(id)){
        case 'moc2':assert.equal(part.toString('ascii',0,3),'moc');break;
        case 'moc3':assert.equal(part.toString('ascii',0,4),'MOC3');break;
        case 'thumbnail':
          assert.equal(part.readUInt32BE(16),144);assert.equal(part.readUInt32BE(20),192);
          assert.equal(part.toString('hex',0,8),'89504e470d0a1a0a');break;
        case 'texture':assert(part.toString('hex',0,8)==='89504e470d0a1a0a'||part.readUInt16BE(0)===0xffd8);break;
        case 'lumi': {
          const model=JSON.parse(part.toString('utf8'));
          assert.equal(model.schema,'evolink-live2d/v1');
          assert.equal(model.parts.length,10);
          for(const layer of model.parts){
            assert(layer.src.startsWith('data:image/webp;base64,'));
            const bytes=Buffer.from(layer.src.split(',')[1],'base64');
            assert.equal(bytes.toString('ascii',8,12),'WEBP');
            assert.equal(bytes.readUIntLE(24,3)+1,layer.crop.w);
            assert.equal(bytes.readUIntLE(27,3)+1,layer.crop.h);
          }
          break;
        }
        case 'json':JSON.parse(part.toString().replace(/^\uFEFF/,''));break;
        case 'motion':
          // Some exported .mtn files terminate the text with a NUL.
          assert(part.includes(61)&&!part.subarray(0,part.length-1).includes(0),'Expected motion keyframes');
          break;
        case 'runtime':break;
        default:throw Error('Unexpected payload type');
      }
      digest.update(part);offset+=size;
    }
    assert.equal(offset,start);digest.update(json);
    return {sha256:digest.digest('hex'),bytes:offset+length,resources:data.parts.length,folders:folders.size,
      entries:data.rows.length,mocContents:models.size,thumbnails:data.rows.filter(r=>r.thumb!=null).length,
      cubism2:data.rows.filter(r=>r.version===2).length,cubism3:data.rows.filter(r=>r.version===3).length,
      incomplete:data.rows.filter(r=>r.missing?.length).map(r=>({folder:r.folder,missing:r.missing}))};
  }finally{fs.closeSync(fd)}
}
if(require.main===module)console.log(JSON.stringify(verify(process.argv[2])));
module.exports={verify};
