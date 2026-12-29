'use strict';
// Read-only stress run against the collection selected by the test operator.
// Keep neither screenshots nor model files. At most one temporary canvas.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {guard}=require('./wave-input.cjs');
module.exports=async({page})=>{
  const base=process.env.DW_EXTERNAL_TEST_ROOT;
  assert(base&&fs.statSync(base).isDirectory());
  const requests=[];
  page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).hostname!=='localhost')requests.push(r.url())});
  const before=await page.evaluate(async()=>{
    const host=document.createElement('div');
    host.style.cssText='position:fixed;width:180px;height:240px;inset:0;pointer-events:none;opacity:0';
    const picker=document.createElement('input');picker.type='file';picker.webkitdirectory=true;picker.id='qa-external';picker.hidden=true;
    document.body.append(host,picker);
    window.tryExternal=async root=>{
      const t0=performance.now();
      let view,failed=false;
      try{
        const bundle=await SF.assistantModel.prepare(null,null,{pack:window.externalFolder,root});
        if(!bundle.pack||!bundle.source)throw Error('non-local renderer');
        const t=performance.now();
        view=SF.liveAssistant.spawn(host,bundle,()=>{failed=true});
        await view.ready;view.activate();
        const t1=performance.now();
        const hit=host.querySelector('.dw-live-hit path');
        if(!hit?.getAttribute('d'))throw Error('invisible');
        view.send({type:'mousemove',x:.84,y:.36});
        await new Promise(r=>setTimeout(r,210));
        if(failed||!hit.isConnected)throw Error('animation stopped');
        return {version:bundle.version,warnings:bundle.source.warnings.length,read:Math.round(t-t0),first:Math.round(t1-t0)};
      }catch(e){return {error:e.message}}
      finally{view?.dispose();if(host.childElementCount)throw Error('renderer leaked')}
    };
    return SF.assistantModel.list();
  });
  const results=[],errors=[];
  const matcher=new RegExp(process.env.DW_MODELS_FILTER||'.','i');
  for(const dir of ['model','live2d_3/model']){
    const source=path.resolve(base,dir);
    assert.equal(fs.realpathSync(source).toLowerCase(),source.toLowerCase());
    await page.locator('#qa-external').setInputFiles(source,{timeout:60000});
    const roots=await page.evaluate(async()=>{
      window.externalFolder=await SF.assistantModel.scan(document.querySelector('#qa-external').files);
      return externalFolder.roots;
    });
    for(const row of roots){
      if(!matcher.test(row.path))continue;
      if(results.length%10===0)guard();
      const item=await page.evaluate(p=>tryExternal(p),row.path);
      if(item.error){console.log('FAILED',row.path,item.error);errors.push(item.error)}
      results.push(item);
      if(results.length%20===0)console.log('Checked',results.length,'failed',errors.length);
    }
  }
  const times=results.map(r=>r.first).filter(Number.isFinite).sort((a,b)=>a-b);
  console.log(JSON.stringify({attempts:results.length,passed:times.length,c2:results.filter(r=>r.version===2).length,
    c3:results.filter(r=>r.version===3).length,withWarnings:results.filter(r=>r.warnings).length,
    firstFrameMs:{p50:times[Math.ceil(times.length*.5)-1],p95:times[Math.ceil(times.length*.95)-1]},errors:errors.length,remoteRequests:requests.length}));
  assert.deepEqual(requests,[]);
  assert.deepEqual(await page.evaluate(()=>SF.assistantModel.list()),before);
  assert(results.length>0);assert.deepEqual(errors,[]);
  if(!process.env.DW_MODELS_FILTER)assert.equal(results.length,252);
};
