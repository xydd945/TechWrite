'use strict';
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs');
const path=require('node:path');
const {PNG}=require('pngjs');
const {version,brand,read}=require('../../handbook/sources.cjs');

// This page is the unmodified single-file preview emitted by launcher/build.rs.
// It deliberately uses sample directories and animated demonstration progress.
module.exports=async function capture(browser,output,temp) {
  const {cmd,evaluate,network,fail}=browser;
  const base='src-tauri/inno/launcher/';
  const source=path.join(temp,'preview.html');
  const html=fs.readFileSync(source,'utf8').replaceAll('\r\n','\n');
  for(const f of [base+'wizard.css',base+'wizard.js',brand])
    assert.ok(html.includes(read(f).toString('utf8').replaceAll('\r\n','\n')),f+' mismatch. Rebuild the launcher.');
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async expr=>{
    for(let i=0;i<120;i++) {
      if(await evaluate(expr))return;
      await pause(100);
    }
    throw Error('Installer did not reach '+expr);
  };
  const report={label:path.basename(output),scenario:'wizard-preview',frames:[],errors:[],complete:false};
  for(const name of ['Page','Runtime','Network','Log'])await cmd(name+'.enable');
  await cmd('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await cmd('Emulation.setDefaultBackgroundColorOverride',{color:{r:0,g:0,b:0,a:0}});
  await cmd('Emulation.setDeviceMetricsOverride',{width:880,height:626,deviceScaleFactor:1.5,mobile:false});
  await cmd('Page.navigate',{url:pathToFileURL(source).href});
  await wait("document.querySelectorAll('.card').length===3 && document.getElementById('path').value");
  assert.equal(await evaluate("document.body.dataset.version"),version);
  assert.equal(await evaluate("!!window.ipc"),false);
  assert.equal(await evaluate("document.getElementById('path').value"),'C:\\Users\\User\\AppData\\Local\\DigWriter');
  const box=await evaluate("(()=>{const a=[...document.querySelectorAll('.card')].map(x=>x.getBoundingClientRect());"+
    "const left=Math.floor(Math.min(...a.map(b=>b.left)))-16,top=Math.floor(Math.min(...a.map(b=>b.top)))-16;"+
    "return [left,top,Math.ceil(Math.max(...a.map(b=>b.right)))-left+16,Math.ceil(Math.max(...a.map(b=>b.bottom)))-top+16]})()");
  async function transparent() {
    const page=await cmd('Page.captureScreenshot',{format:'png'});
    const {data,width,height}=PNG.sync.read(Buffer.from(page.data,'base64'));
    const alpha=(x,y)=>data[(x+y*width)*4+3];
    // Check every outermost pixel, including those between animation states.
    for(let x=0;x<width;x++)assert.equal(alpha(x,0)+alpha(x,height-1),0);
    for(let y=0;y<height;y++)assert.equal(alpha(0,y)+alpha(width-1,y),0);
    assert.equal(alpha(width>>1,height>>1),255);
    report.transparent=(report.transparent||0)+1;
  }
  async function take(name,step) {
    await pause(900);
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.card'),x=>x.dataset.depth).join('')"),
      ['012','201','120'][step]);
    assert.equal(await evaluate("document.querySelector('.card[data-depth=\"0\"] #waves')!==null"),true);
    await transparent();
    const [x,y,width,height]=box;
    const screenshot=await cmd('Page.captureScreenshot',{format:'png',clip:{x,y,width,height,scale:1}});
    const bytes=Buffer.from(screenshot.data,'base64');
    const {data,width:w,height:h}=PNG.sync.read(bytes);
    assert.equal(data[3],0);
    assert.equal(data[(Math.floor(w/2)+Math.floor(h/2)*w)*4+3],255);
    fs.writeFileSync(path.join(output,'shot-'+name+'.png'),bytes);
    report.frames.push([name,box,Math.round(width*1.5)]);
  }
  await take('setup-location',0);
  const point=await evaluate("(()=>{const b=document.getElementById('start').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()");
  for(const type of ['mousePressed','mouseReleased'])
    await cmd('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
  await pause(200);
  await transparent();
  await wait("+document.getElementById('percent').textContent>=37");
  await take('setup-progress',1);
  await wait("document.querySelector('.card[data-depth=\"0\"] #destination')!==null");
  await transparent();
  await take('setup-done',2);
  // Render the actual page with an isolated IPC fixture. The fake host
  // only records submissions and cannot launch a real installer or UAC.
  const previous = 'C:\\Program Files (x86)\\DigWriter';
  const config = {type:'config',version,installed:version,path:previous,installedPath:previous,
    desktop:true,perUser:true,systemRoots:['C:\\Program Files','C:\\Program Files (x86)'],
    personalDir:'C:\\Users\\User\\AppData\\Local\\DigWriter'};
  await cmd('Page.addScriptToEvaluateOnNewDocument',{source:
    "window.requests=[];window.ipc={postMessage(text){const m=JSON.parse(text);"+
    "if(m.action==='ready')window.setupEvent("+JSON.stringify(config)+");"+
    "else if(m.action==='install')window.requests.push(m)}};"});
  await cmd('Page.reload',{ignoreCache:true});
  await wait("document.getElementById('start')?.textContent==='授权并重新安装'");
  assert.equal(await evaluate("document.getElementById('path').value"),previous);
  const layout=await evaluate("(()=>{const rows=['path-title','path','access','desktop','start','steps'].map(id=>"+
    "(id==='steps'?document.querySelector('ol'):document.getElementById(id)).getBoundingClientRect());"+
    "return rows.every((r,i)=>!i||r.top>=rows[i-1].bottom)})()");
  assert.equal(layout,true,'Installation controls must not overlap');
  await take('setup-reinstall',0);
  await evaluate("document.getElementById('start').click();document.getElementById('start').click()");
  assert.deepEqual(await evaluate("window.requests"),[{action:'install',path:previous,desktop:true}]);
  assert.equal(await evaluate("document.getElementById('start').disabled"),true);
  await evaluate("window.setupEvent({type:'error',message:'已取消 Windows 授权，安装位置和选项已保留。'})");
  await wait("document.activeElement.id==='path'&&!document.getElementById('start').disabled");
  assert.equal(await evaluate("document.getElementById('path').value"),previous);
  assert.equal(await evaluate("document.getElementById('desktop').checked"),true);
  assert.equal(await evaluate("document.querySelector('.card[data-depth=\"0\"]').getAttribute('aria-labelledby')"),'path-title');
  await transparent();
  report.checkedConsentCancellation=true;
  assert.deepEqual(network,[]);
  assert.deepEqual(fail,[]);
  report.complete=true;
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
  console.log('Interactive setup preview verified',report.frames);
};
