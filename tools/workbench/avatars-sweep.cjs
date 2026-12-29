'use strict';
// Functional WebGL checks against the local sidecar. The resulting thumbnails
// and load receipts are private outputs and must stay out of source control.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
const {guard}=require('./wave-input.cjs');
const {filename}=require('./build-avatars.cjs');
const file=path.resolve(process.argv[2],filename);
const out=path.resolve(process.argv[3]),filter=new RegExp(process.argv[4]||'.','i');
const base=path.resolve('ui');
assert(out.startsWith(path.resolve('.tmp-build')+path.sep));
guard();
fs.mkdirSync(out,{recursive:true});
assert.equal(fs.realpathSync(out),out);
const fd=fs.openSync(file,'r');
function bytes(offset,size){
  assert(Number.isInteger(offset)&&offset>=0&&Number.isInteger(size)&&size>0&&size<64*1024**2);
  const b=Buffer.alloc(size);
  assert.equal(fs.readSync(fd,b,0,size,offset),size);return b;
}
const header=bytes(0,16);
assert.equal(header.toString('ascii',0,8),'DWAV0001');
const index=bytes(header.readUInt32LE(8),header.readUInt32LE(12));
const records=JSON.parse(index.toString()).rows;
const scripts=['assistant-pack','assistant-pack-render','assistant-live2d'];
const entry='<!doctype html><style>body{margin:0;background:#181d21}iframe{width:216px;height:288px;border:0}svg{display:none}</style>'+
  '<div id="host"></div><script>window.SF={api:{available:true,invoke:async(_,args)=>(await fetch("/parts",{method:"POST",body:JSON.stringify(args.parts)})).arrayBuffer()}}</script>'+
  scripts.map(name=>'<script src="/js/'+name+'.js"></script>').join('');
async function run(){
  const browser=await chromium.launch({executablePath:process.env.DW_TEST_BROWSER||'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',headless:true,
    args:['--no-first-run','--disable-background-networking','--disable-background-timer-throttling']});
  let errors=[],page;
  async function open(){
    if(page)await page.close().catch(()=>{});
    page=await browser.newPage({viewport:{width:480,height:480}});
    page.on('pageerror',e=>errors.push(e.message.slice(0,140)));
    page.on('console',m=>{if(['warning','error'].includes(m.type()))errors.push(m.text().slice(0,200))});
    await page.route('**/*',route=>{
      const q=route.request(),u=new URL(q.url());
      if(u.host!=='localhost')return route.abort();
      if(u.pathname==='/')return route.fulfill({body:entry,contentType:'text/html'});
      if(u.pathname==='/parts'){
        const parts=JSON.parse(q.postData()||'[]');
        const data=parts.length?Buffer.concat(parts.map(([at,n])=>bytes(at,n))):index;
        return route.fulfill({body:data,contentType:'application/octet-stream'});
      }
      if(scripts.some(s=>u.pathname==='/js/'+s+'.js'))return route.fulfill({path:path.join(base,u.pathname)});
      return route.abort();
    });
    await page.goto('http://localhost/');
    assert.equal(await page.evaluate(async()=>(await SF.avatarPack.catalog()).rows.length),records.length);
  }
  const results=[];
  try{
    const selected=records.filter(r=>filter.test(r.folder+'/'+r.config));
    assert(selected.length>0);
    await open();
    for(const [i,row] of selected.entries()){
      if(i&&!(i%30)){guard();await open()}
      errors=[];
      const result={id:row.id,version:row.version,key:row.folder+'/'+row.config};
      const start=Date.now();
      try{
        const first=await page.evaluate(async id=>{
          const b=await SF.avatarPack.prepare(id);
          window.fixture=SF.liveAssistant.spawn(document.querySelector('#host'),b,()=>{window.fault=true});
          await fixture.ready;fixture.activate();
          return document.querySelector('svg path').getAttribute('d').length;
        },row.id);
        result.first=Date.now()-start;
        assert(first>0);
        const sub=await (await page.locator('iframe').elementHandle()).contentFrame();
        await sub.evaluate(ms=>{window.holdMs=ms},row.folder==='z16'?3700:240);
        const data=await sub.evaluate(async()=>{
          const canvas=document.getElementById('live2dcanvas');
          const small=document.createElement('canvas'),w=144,h=192;
          small.width=w;small.height=h;
          const c=small.getContext('2d',{willReadFrequently:true});
          function grab(){
            c.clearRect(0,0,w,h);c.drawImage(canvas,0,0,w,h);
            return c.getImageData(0,0,w,h).data;
          }
          const before=grab();
          // This idle track has a long hold (the first eyelid key is at
          // frame 55, first head movement at frame 91). Sample after it.
          await new Promise(resolve=>setTimeout(resolve,window.holdMs));
          const after=grab();
          let count=0,diff=0,x0=w,x1=0,y0=h,y1=0;
          for(let i=0;i<w*h;i++){
            const k=i*4,x=i%w,y=Math.floor(i/w);
            if(after[k+3]>30){
              count++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
            }
            if(Math.abs(after[k]-before[k])+Math.abs(after[k+1]-before[k+1])+Math.abs(after[k+3]-before[k+3])>10)diff++;
          }
          return {count,diff,bounds:[x0,y0,x1,y1],image:small.toDataURL('image/png').split(',')[1],isolated:!window.__TAURI__&&origin==='null'};
        });
        assert(data.isolated&&data.count>100,'Blank or unexpected drawing surface');
        assert(!await page.evaluate(()=>window.fault),'Render loop failed');
        const {image,...stats}=data;
        Object.assign(result,stats);
        fs.writeFileSync(path.join(out,row.id.slice(5)+'.png'),Buffer.from(image,'base64'));
        if(selected.length<=15)console.log(JSON.stringify(result),errors.slice(-2));
      }catch(e){
        result.error=e.message.slice(0,220);console.log('FAIL',result.key,result.error,errors.slice(-5));
      }finally{
        await page.evaluate(()=>{window.fixture?.dispose();window.fixture=null;window.fault=false}).catch(()=>{});
      }
      result.ms=Date.now()-start;
      if(errors.length)result.log=errors.slice(-5);
      results.push(result);
      if((i+1)%10===0||i===selected.length-1){
        fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
        console.log('Checked',i+1,'of',selected.length,'failed',results.filter(r=>r.error).length);
      }
    }
    assert(!results.some(r=>r.error),'One or more rendering checks failed');
  }finally{await browser.close();fs.closeSync(fd)}
}
run().catch(e=>{console.error(e.stack?.slice(0,675));process.exitCode=1});
