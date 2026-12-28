'use strict';
// Synthetic, entirely offline Atlas design report. The two engines share
// the same HTML and CSS and differ only in the workspace byte transport.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const fixtures={
  'index.html':"<!doctype html><html lang=\"zh\"><head><meta charset=\"UTF-8\"><title>Atlas • Coverage</title><link rel=\"stylesheet\" href=\"assets/report.css\"></head><body><main>\n<header><img alt=\"\" src=\"assets/logo.svg\"> ATLAS &nbsp; / &nbsp; VERIFICATION</header>\n<h1>采集链路覆盖率报告</h1><p>Atlas · 仿真示例 &nbsp; / &nbsp; capture_top &nbsp; / &nbsp; RUN 0042</p>\n<section><div>代码行覆盖率<strong>96.8%</strong></div><div>分支覆盖率<strong>92.4%</strong></div><div>测试用例<strong class=\"pass\">48 / 48</strong></div></section>\n<table><thead><tr><th>模块</th><th>行覆盖率</th><th>分支覆盖率</th><th>结果</th></tr></thead><tbody>\n<tr><td>capture_lane</td><td><meter value=\".98\"></meter>98.0%</td><td>94.2%</td><td class=\"pass\">通过</td></tr>\n<tr><td>atlas_csr</td><td><meter value=\".95\"></meter>95.0%</td><td>88.6%</td><td class=\"warn\">需复核</td></tr>\n<tr><td>sample_fifo</td><td><meter value=\".974\"></meter>97.4%</td><td>94.4%</td><td class=\"pass\">通过</td></tr></tbody></table>\n<footer><a href=\"sub/detail.htm#timing\">查看时序详情</a><small id=\"dynamic\">只读快照</small></footer>\n<details><summary>未覆盖的分支</summary><code>atlas_csr.sv:36 · illegal address</code></details>\n<small><a href=\"https://blocked.example.invalid/\">外部链接</a></small></main><script src=\"assets/chart.js\"></script></body></html>",
  'other.htm':'<!doctype html><meta charset="UTF-8"><h1>Second page</h1>',
  'assets/report.css':'@import "colors.css";body{background:#f4f7fb;margin:0;color:#172c41;font:15px/1.6 system-ui,sans-serif}main{max-width:960px;margin:0 auto;padding:46px 42px}header{display:flex;align-items:center;gap:13px;color:#006e61;font-weight:600;font-size:13px;letter-spacing:2px}h1{font-size:32px;margin:28px 0 3px;line-height:1.35}p{color:#65748a;margin:0 0 26px}table{border-spacing:0;width:100%;background:#fff;border:1px solid #d6dfeb;border-radius:9px;overflow:hidden}td,th{padding:15px 22px;text-align:left;border-bottom:1px solid #eaf0f6;font-size:14px}th{font-size:12px;color:#546a80;background:#eaf0f6}td:first-child{font-family:Consolas,monospace;font-weight:bold}a{color:#006e61}section{display:flex;gap:18px;margin:18px 0}section>div{flex:1;padding:15px 19px;background:white;border:1px solid #d6dfeb;border-radius:8px;font-size:13px;color:#52647a}strong{display:block;color:#102c40;font-size:23px}meter{width:145px;margin-right:14px;accent-color:#149d85}details{padding:12px 0}small{color:#65748a}footer{padding-top:14px;display:flex;justify-content:space-between}',
  'assets/colors.css':'h1{color:rgb(20, 55, 76)}.pass{color:#04715c}.warn{color:#a45c0d}',
  'assets/logo.svg':'<svg xmlns="http://www.w3.org/2000/svg" width="34" height="32"><rect width="34" height="32" rx="7" fill="#087e72"/><path d="M5 18H11V9H18V23H24V14H29" stroke="white" stroke-width="2.3" fill="none"/></svg>',
  'assets/chart.js':'const text=document.getElementById("dynamic");let blocked=false;try {void parent.document.body}catch{blocked=true} text.textContent=blocked && !window.__TAURI__ && !window.__TAURI_INTERNALS__ && !window.ipc?"Plot loaded":"Unexpected bridge";',
  'sub/detail.htm':'<!doctype html><meta charset="UTF-8"><link rel="stylesheet" href="../assets/report.css"><main><h1>Timing details</h1><a href="../index.html">首页</a><div style="height:1800px"></div><h2 id="timing">Destination</h2></main>'
};
function write(root){
  for(const [key,text] of Object.entries(fixtures)){
    const file=path.join(root,key);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);
  }
}
async function check({page,ev,shot,wait,native}){
  const calls=[];
  page.on('request',r=>{if(r.url().includes('blocked.example.invalid'))calls.push(r.url())});
  await page.evaluate(({data,native})=>{
    const api=SF.api,invoke=api.invoke;
    window.readPaths=[];
    api.invoke=(cmd,args,...rest)=>{
      if(cmd!=='html_report_read')return invoke(cmd,args,...rest);
      window.readPaths.push(args.file);
      if(native&&!args.sessionId)return invoke(cmd,args,...rest);
      if(!Object.hasOwn(data,args.file))throw Error('missing asset');
      return Promise.resolve(new TextEncoder().encode(data[args.file]).buffer);
    };
    api.openPath=()=>{throw Error('No system opener for reports')};
  },{data:fixtures,native});
  const layer=page.locator('.html-reader:visible');
  const file=async name=>{await page.locator('.tree-row[data-path$="'+name+'"]').first().click({timeout:6000});await wait(240);};
  const loaded=async name=>{
    await page.waitForFunction(name=>[...document.querySelectorAll('.html-reader')].some(el=>!el.classList.contains('hidden')&&el.querySelector('.report-status').hidden&&el.querySelector('.report-path').textContent.endsWith(name)),name,{timeout:10000});
    await wait(260);
  };
  const click=async id=>{await layer.locator('[data-report='+id+']').click({timeout:5000});await wait(250);};
  const frame=layer.frameLocator('.report-frame');
  await file('index.html');await loaded('index.html');
  assert.equal(await frame.locator('h1').evaluate(n=>getComputedStyle(n).color),'rgb(20, 55, 76)');
  assert.equal(await frame.locator('img').first().evaluate(n=>n.naturalWidth),34);
  assert(!(await ev('readPaths')).includes('assets/chart.js'));
  assert.equal(await frame.locator('#dynamic').innerText(),'只读快照');
  await shot('html-report');
  await frame.getByText('外部链接').click({timeout:4000});await wait(130);
  assert(await layer.locator('.report-notice').isVisible());assert.deepEqual(calls,[]);
  await frame.getByText('查看时序详情').click({timeout:4000});await loaded('detail.htm');
  assert(await frame.locator('body').evaluate(n=>n.ownerDocument.defaultView.scrollY>0));
  await click('back');await loaded('index.html');
  await click('forward');await loaded('detail.htm');
  await click('back');await loaded('index.html');
  await click('in');assert.equal(await layer.locator('[data-report=zoom]').textContent(),'110%');
  await click('find');await layer.locator('input').fill('capture_lane');await wait(400);
  assert.equal(await layer.locator('output').textContent(),'1 / 1');await click('close');
  await click('scripts');await page.locator('dialog[open] .wb-accent').click({timeout:4000});await loaded('index.html');
  await shot('html-interactive');
  await click('find');await layer.locator('input').fill('Plot loaded');await wait(500);
  assert.equal(await layer.locator('output').textContent(),'1 / 1');await click('close');
  await click('refresh');await loaded('index.html');
  assert.equal(await frame.locator('#dynamic').innerText(),'只读快照');
  await file('other.htm');await loaded('other.htm');
  assert.equal(await page.locator('[data-kind=HTML] .desk-page-count').textContent(),'2');
  await page.locator('.desk-mirror [data-path$="index.html"]').click();await loaded('index.html');
  assert.equal(await layer.locator('[data-report=zoom]').textContent(),'110%');
  assert.deepEqual(calls,[]);
  console.log('PASS HTML, HTM, nested CSS, SVG, navigation, anchor, find, zoom, per-page script permission and two tabs');
  if(!native){
    await page.evaluate(()=>SF.appActions.openRemoteDoc({sessionId:'sample',remotePath:'/lab/index.html',mode:'sftp',label:'Demo'}));
    await loaded('index.html');
    assert(await ev('SF.appActions.activeDocument().startsWith("remote://")'));
    await frame.getByText('查看时序详情').click({timeout:4000});await loaded('detail.htm');
    console.log('PASS remote report links (mock transport)');
  }
}
module.exports={write,check};
