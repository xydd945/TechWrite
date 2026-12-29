'use strict';
// Personal edition: derive a small, self-contained pack from verified local
// resources. Never copy the source collection to ui/ or the release stage.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {filename}=require('./build-avatars.cjs'),{guard}=require('./wave-input.cjs');

const picks=[
  ['tororo','tororo.model.json','Tororo'],
  ['chitose','chitose.model.json','Chitose'],
  ['izumi','izumi.model.json','Izumi'],
  ['shizuku','shizuku.model.json','Shizuku'],
  ['Azue Lane(JP)/kelifulan_3','kelifulan_3.model3.json','Cleveland']
];
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function validateOffice(toc){
  assert.equal(toc.profile,'office-v1');
  assert.equal(toc.rows.length,5);
  assert.equal(new Set(toc.rows.map(r=>r.folder)).size,5);
  assert.equal(new Set(toc.rows.map(r=>r.model.moc)).size,5);
  assert.equal(new Set(toc.rows.map(r=>r.thumb)).size,5);
  assert(Number.isSafeInteger(toc.lumi)&&toc.parts[toc.lumi][1]<=1024*1024);
  for(const [folder,config,title] of picks){
    const r=toc.rows.find(r=>r.folder===folder);
    assert(r&&r.config===config&&r.name===title&&r.thumb!=null&&r.bytes>0);
    assert(!r.missing?.length&&!r.note);
    assert(r.model.motions.some(t=>/idle/i.test(t.group+' '+t.file)));
    assert(r.model.motions.every(t=>!/touch|shake|pinch|wedding/i.test(t.group+' '+t.file)));
  }
}
function build(root,lumi,dest){
  guard(32*1024*1024);
  const {verify}=require('./check-avatar-pack.cjs');
  const source=verify(root);assert.equal(source.entries,252);
  assert.equal(source.thumbnails,252);
  const full=path.join(root,filename),fd=fs.openSync(full,'r');
  function get(at,n){
    const bytes=Buffer.alloc(n);
    assert.equal(fs.readSync(fd,bytes,0,n,at),n);
    return bytes;
  }
  const header=get(0,16),contents=[header],parts=[],ids=new Map();
  let cursor=header.length;
  function put(bytes){
    const id=parts.length;
    parts.push([cursor,bytes.length,hash(bytes)]);contents.push(bytes);cursor+=bytes.length;return id;
  }
  try{
    const input=JSON.parse(get(header.readUInt32LE(8),header.readUInt32LE(12)));
    function move(index){
      if(index==null)return null;
      if(!ids.has(index)){
        const [at,size,digest]=input.parts[index],b=get(at,size);
        assert.equal(hash(b),digest);ids.set(index,put(b));
      }
      return ids.get(index);
    }
    const scripts=input.scripts.map(move);
    const rows=picks.map(([folder,config,name])=>{
      const r=input.rows.find(row=>row.folder===folder&&row.config===config);
      assert(r,'Missing '+folder);
      const m=r.model,used=new Set();
      function ref(id){const result=move(id);if(result!=null)used.add(result);return result}
      const model={moc:ref(m.moc),textures:m.textures.map(ref),physics:ref(m.physics),pose:ref(m.pose),
        expressions:m.expressions.map(v=>({...v,id:ref(v.id)})),
        motions:m.motions.filter(v=>/idle|handwave|home|main_\d|login|mail|complete/i.test(v.group+' '+v.file))
          .map(v=>({...v,id:ref(v.id)}))};
      const indices=Array.from(used);
      return {...r,name,model,ids:indices,bytes:indices.reduce((s,i)=>s+parts[i][1],0),thumb:move(r.thumb)};
    });
    const local=fs.readFileSync(lumi);
    assert.equal(JSON.parse(local).schema,'evolink-live2d/v1');
    const native=put(local);
    const toc={format:1,profile:'office-v1',source:input.source,scripts,parts,rows,lumi:native};
    validateOffice(toc);
    const json=Buffer.from(JSON.stringify(toc));header.writeUInt32LE(cursor,8);header.writeUInt32LE(json.length,12);
    contents.push(json);
    fs.mkdirSync(dest,{recursive:true});
    assert.equal(fs.realpathSync(dest),path.resolve(dest));
    const out=path.join(dest,filename);
    fs.writeFileSync(out,Buffer.concat(contents),{flag:'wx'});
    const checked=verify(dest);
    assert.equal(checked.entries,5);assert.equal(checked.folders,5);assert.equal(checked.thumbnails,5);
    console.log(JSON.stringify({previous:source.bytes,...checked}));
  }finally{fs.closeSync(fd)}
}
module.exports={build,validateOffice};
if(require.main===module)build(...process.argv.slice(2));
