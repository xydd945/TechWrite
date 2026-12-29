'use strict';
// Load each real model through the desktop command and the production
// sandbox. Do not change the operator's selection or keep any model bytes
// in the receipt. This is run with the bench's throwaway Windows profile.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
module.exports=async function({page,output,wait}){
  const requests=[];
  page.on('request',r=>{const url=new URL(r.url());if(/^https?:$/.test(url.protocol)&&!['localhost','tauri.localhost','ipc.localhost','asset.localhost'].includes(url.hostname))requests.push(url.hostname)});
  const checks=await page.evaluate(async()=>{
    const data=await SF.avatarPack.catalog();
    const status={total:data.rows.length,thumbs:0,ids:[],failed:[],ua:navigator.userAgent,dpr:devicePixelRatio};
    for(let i=0;i<data.rows.length;i+=16){
      const batch=data.rows.slice(i,i+16);
      const images=await SF.avatarPack.fetchParts(batch.map(row=>row.thumb));
      for(const row of batch){
        const b=await createImageBitmap(new Blob([images.get(row.thumb)],{type:'image/png'}));
        if(b.width!==144||b.height!==192)throw Error('Invalid thumbnail');
        b.close();status.thumbs++;
      }
    }
    status.ids=data.rows.map(row=>({id:row.id,version:row.version}));
    const stage=document.createElement('div');
    stage.className='av-stage';stage.id='qa-avatar-stage';
    stage.style.cssText='pointer-events:none;position:fixed;width:180px;height:240px;top:60px;left:20px;opacity:0;z-index:10';
    document.body.append(stage);
    window.__avatarSweep=async(id)=>{
      let next,fault=false;
      try{
        const t=performance.now();
        const bundle=await SF.avatarPack.prepare(id);
        const received=performance.now();
        next=SF.liveAssistant.spawn(stage,bundle,()=>{fault=true});
        await next.ready;next.activate();
        const first=performance.now();
        const f=stage.querySelector('iframe');
        if(f.contentDocument||f.getAttribute('sandbox')!=='allow-scripts')throw Error('Bad isolation');
        const get=()=>stage.querySelector('svg path')?.getAttribute('d');
        const before=get();
        if(!before)throw Error('Empty silhouette');
        next.send({type:'mousemove',x:.82,y:.31});
        await new Promise(done=>setTimeout(done,225));
        if(fault||!get())throw Error('Render loop failed');
        return {readMs:Math.round(received-t),firstMs:Math.round(first-t),maskLength:before.length,outlineChange:before!==get()};
      }finally{
        next?.dispose();
        if(stage.childNodes.length)throw Error('Detached renderer leaked');
      }
    };
    return status;
  });
  const expected=process.env.DW_OFFICE_PACK==='1'?5:252;
  assert.equal(checks.total,expected);assert.equal(checks.thumbs,expected);
  for(const [index,row] of checks.ids.entries()){
    try{Object.assign(row,await page.evaluate(id=>window.__avatarSweep(id),row.id))}
    catch(e){checks.failed.push({id:row.id,error:e.message.slice(0,125)});console.log('FAIL',row.id,e.message.slice(0,145))}
    if((index+1)%12===0||index===checks.total-1){
      console.log('Native first frames',index+1,'/',checks.total,'failed',checks.failed.length);
      fs.writeFileSync(path.join(output,'native-models.json'),JSON.stringify(checks,null,2));
    }
  }
  await page.evaluate(()=>{document.getElementById('qa-avatar-stage').remove();delete window.__avatarSweep});
  await wait(800);
  assert.deepEqual(requests,[]);
  assert.deepEqual(checks.failed,[]);
  const times=checks.ids.map(row=>row.firstMs).sort((a,b)=>a-b);
  console.log('PASS native assets and frame cleanup · first ms',times[Math.floor(times.length/2)],times[Math.ceil(.95*times.length)-1],times.at(-1));
};
