'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const dir=process.env.DW_EXTERNAL_TEST_ROOT;
if(!dir)throw Error('Set DW_EXTERNAL_TEST_ROOT to a local collection with model/ and live2d_3/model/');
const SF={};
const ctx={SF,window:{SF},crypto:globalThis.crypto,Blob,Uint8Array,TextDecoder,TextEncoder,AbortController,Map,Set};
vm.runInNewContext(fs.readFileSync('ui/js/assistant-model.js','utf8'),ctx);
function entries(folder){
 const result=[];
 for(const entry of fs.readdirSync(path.join(dir,folder),{withFileTypes:true})){
  if(entry.isSymbolicLink()||entry.name.startsWith('.'))continue;
  const name=folder+'/'+entry.name;
  if(entry.isDirectory()){result.push(...entries(name));continue;}
  if(!entry.isFile()||!/\.(moc3?|mtn|png|jpe?g|json)$/i.test(name))continue;
  const full=path.join(dir,name);
  // Resolve bytes on demand; never copy user models to the build tree.
  const b=fs.openAsBlob(full);
  Object.defineProperties(b,{name:{value:entry.name},webkitRelativePath:{value:name}});
  result.push(b);
 }
 return result;
}
(async()=>{
 const files=entries('model').concat(entries('live2d_3/model'));
 const pack=await SF.assistantModel.scan(files);
 const counts={inputs:files.length,entries:pack.roots.length,c2:0,c3:0,rejected:0,warnings:0,matched:0,skipped:0,incomplete:0},issues=new Map();
 for(const row of pack.roots){
  try{
   const model=await pack.read(row.path);
   assert(model.assets.size>1&&model.manifest.textures.length);
   counts['c'+(model.version||row.version)]++;
   if(model.warnings?.length){
     counts.warnings++;
     counts.matched+=model.matched||0;
     counts.skipped+=model.warnings.length-(model.matched||0);
     if(model.warnings.length>(model.matched||0))counts.incomplete++;
     if(process.env.DW_MODEL_DETAILS==='1')console.log('NOTE',row.path,model.warnings.length,model.warnings[0]);
   }
  }catch(e){
   counts.rejected++;
   const why=e.message.split(' · ')[0].split('\n')[0];issues.set(why,(issues.get(why)||0)+1);
   if(process.env.DW_MODEL_DETAILS==='1')console.log(row.path,e.message.slice(0,200));
  }
 }
 console.log(JSON.stringify(counts),JSON.stringify(Object.fromEntries(issues)));
 if(process.env.DW_EXPECT_MODELS)assert.equal(counts.c2+counts.c3,Number(process.env.DW_EXPECT_MODELS));
})().catch(err=>{console.error(err);process.exitCode=1});
