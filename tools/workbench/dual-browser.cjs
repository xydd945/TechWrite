const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
(async()=>{
fs.mkdirSync('.tmp-workbench/results/dual-ui',{recursive:true});
const surface=process.argv.includes('--avatar-surface');
const choices=process.argv.includes('--choice-layout');
const scale=surface||choices?Number(process.env.DW_SCALE||(surface?2.25:1)):1;
const browser=await chromium.launch({executablePath:'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',headless:true,args:['--no-first-run','--disable-background-networking',...(surface?['--force-device-scale-factor='+scale]:[])]});
try{
 const page=await browser.newPage({viewport:{width:1500,height:946},...(surface||choices?{
   colorScheme:process.env.DW_SCHEME||'dark',deviceScaleFactor:scale
 }:{})}),errors=[];
 if(process.argv.includes('--lumi'))page.on('console',m=>{if(m.text().includes('Lumi unavailable'))console.log(m.text())});
 page.on('pageerror',e=>{console.log(e.stack.slice(0,400));errors.push(e.message)});
 await page.route('**/*',route=>{const u=new URL(route.request().url()),base=path.resolve('ui'),file=path.resolve(base,'.'+decodeURIComponent(u.pathname));
 if(u.host!=='localhost'||!file.startsWith(base+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();return route.fulfill({path:file})});
 if(process.argv.includes('--avatar-pack')||process.env.DW_AVATAR_PACK)await require('./pack-check.cjs').mock(page,process.env.DW_AVATAR_PACK);
 const mdCheck=process.argv.some(s=>['--markdown','--interactions'].includes(s))?require('./markdown-check.cjs'):null;
 await page.addInitScript(({files,many,pack})=>{
 // The test bridge belongs to the desktop page only. Playwright also
 // runs init scripts in every child frame unless explicitly scoped.
 if(window!==window.top)return;
 window.__writes=[];window.__reads=[];
 const sidecars=new Map();
 const root='C:/test/Atlas',names=['atlas_top.sv','atlas_csr.sv','capture_lane.sv','Atlas.md','Makefile'];
 names.push('Board.pdf','Power.pdf','Interfaces.pdf','index.html','other.htm');
 if(files['Stress.cpp'])files['Stress.cpp']+=Array.from({length:120000},(_,n)=>'const int counter_'+n+' = input + '+n+';').join('\n');
 if(files['Timing.sv']||files['ip_lib.sv'])names.push(...Object.keys(files).filter(n=>!names.includes(n)));
 if(files['Mermaid.md'])names.push('Mermaid.md');
 if(files['Timing.md'])names.push('Timing.md');
 if(files['Counter.sv'])names.push('Counter.sv','Counter.cpp','Counter.py','Counter.js','Palette.md');
 if(files['View.md'])names.push('View.md','Example.mdown','Review.MARKDOWN','Timing.txt','Receiver.sv','Script.py');
 if(files['Blocks.md'])names.push('Blocks.md','Boundary.md','LongBlock.md','Prose.md');
 if(many)for(let i=0;i<10000;i++)names.push('test_'+String(i).padStart(5,'0')+'.sv');
 window.__TAURI__={core:{invoke:async (c,args)=>{
 if(c==='trace_cache'&&args?.action==='inspect')return {available:true,path:'C:/test/cache',usage:{files:0,bytes:0,free:20*1024**3},active:0};
 if(c==='acknowledge_setup_preferences'){window.__setupAck=args.token;return null;}
 if(c==='assistant_pack_read'&&pack)return (await fetch('/pack-data',{method:'POST',body:JSON.stringify(args.parts)})).arrayBuffer();
 if(c==='read_text_file'&&(files['design.md']||files['Blocks.md'])&&/\.json$/i.test(args?.path||'')){
   return sidecars.get(args.path)??(args.missingOk?null:'{}');
 }
 if((c==='write_text_file'||c==='write_doc')&&/\.json$/i.test(args?.path||''))sidecars.set(args.path,args.content);
 if(c==='read_doc')window.__reads.push(args.path);
 if(c==='git_line_hunks'&&args.path?.endsWith('lanes.sv'))return [[2,1,1],[200,0,3],[314,1,0]];
 if(c==='write_doc'){
   window.__writes.push({path:args.path,stack:new Error().stack});
   if(files['Blocks.md']&&/\/(?:Blocks|Boundary|LongBlock|Prose)\.md$/.test(args.path))files[args.path.split('/').at(-1)]=args.content;
 }
 if(c==='list_dir')return names.map(name=>({name,path:root+'/'+name,is_dir:false,mtime:1234,size:471}));
 return ({set_workspace:root,workspace_root:root,choose_workspace:root,open_workspace:root,read_doc:files[args?.path?.split('/').at(-1)]||'# Atlas',read_text_file:'module atlas_top;\nendmodule',app_version:'3.1.0',profile_get:{},ssh_profile_list:[],refs_list:[],refs_libraries:[],git_repo_info:{isRepo:false},write_doc:args?.path})[c]??null;
 }},event:{listen:async(name,listener)=>{if(name==='agent-event')window.__mdAgent=listener;return ()=>{}}},convertFileSrc:p=>p,dialog:{open:async()=>null,save:async()=>null},window:{getCurrentWindow:()=>({setTitle:async()=>{},isMaximized:async()=>false})}};
 },{pack:process.argv.includes('--avatar-pack')||!!process.env.DW_AVATAR_PACK,many:process.argv.includes('--tabs'),files:{...(process.argv.includes('--rtl-instance')?require('./rtl-instance-check.cjs').files:{}),...(process.argv.includes('--variable-hover')?require('./variable-hover-check.cjs').files:{}),...(process.argv.includes('--syntax-check')?require('./syntax-check.cjs').samples:{}),...(process.argv.includes('--desk-experience')?{'Timing.md':'# Timing\n\nSignals and timing','Atlas.md':'# Atlas\n\nWelcome to Atlas'}:{}),...(process.argv.includes('--markdown-only')?require('./markdown-only.cjs').files:{}),...(process.argv.includes('--mermaid-zoom')?{'Mermaid.md':require('./mermaid-zoom.cjs').fixture}:{}),...(mdCheck?{'Blocks.md':mdCheck.fixture,'Boundary.md':mdCheck.boundary,'LongBlock.md':mdCheck.longBlock,'Prose.md':require('./interaction-check.cjs').prose}:{}),...(process.argv.some(s=>['--overview','--panel-find','--scope-find'].includes(s))?require('./overview-fixtures.cjs'):{}),...Object.fromEntries(['atlas_top.sv','atlas_csr.sv','capture_lane.sv'].map(n=>[n,fs.readFileSync('docs/example/Atlas/rtl/'+n,'utf8')]))}});
 const wait=(n=430)=>page.waitForTimeout(n),ev=s=>page.evaluate(s),shot=async n=>{await wait();await page.screenshot({path:'.tmp-workbench/results/dual-ui/'+n+'.png'})};
 await page.goto('http://localhost/index.html');await page.waitForFunction('!!window.SF?.dock?.isActive()',{},{timeout:10000});await wait(700);

if(choices){
 await require('./choice-layout-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--frame-check')){
 await require('./frame-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--packet-check')){
 await require('./packet-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--workbench-agent')){
 await require('./workbench-agent-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--surface-check')){
 await require('./surface-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--instruments')||process.argv.includes('--engineering')||process.argv.includes('--wave-style')){
 const test=process.argv.includes('--instruments')?'instruments':process.argv.includes('--engineering')?'engineering':'wave-style';
 await require('./'+test+'-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--rtl-instance')){
 await require('./rtl-instance-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--variable-hover')){
 await require('./variable-hover-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--symbol-bench')){
 await require('./symbol-bench.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--remote-tree')){
 await require('./remote-tree-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--syntax-check')){
 await require('./syntax-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--desk-experience')){
 await require('./desk-experience.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--preferences-startup')){
 await require('./preferences-startup.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--markdown-only')){
 await require('./markdown-only.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--mermaid-zoom')){
 await require('./mermaid-zoom.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--avatar-surface')){
 await require('./avatar-surface.cjs')({page,wait,output:'.tmp-workbench/results/dual-ui'});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--wave-tools')){
 await require('./wave-tools.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--wave-browser')){
 await require('./wave-browser-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--interactions')){
 await require('./interaction-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--chat-markdown')){
 await require('./chat-markdown-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--markdown')){
 await mdCheck({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--scope-find')){
 await require('./scope-find-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--panel-find')){
 await require('./panel-find-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--follow')){
 await require('./assistant-follow.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--hdl-schematic')){
 await require('./hdl-schematic.cjs')({page,ev,wait,shot});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--external-models')){
 await require('./external-models.cjs')({page,ev,wait,shot});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--external-sweep')){
 await require('./external-sweep.cjs')({page});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--avatar-tracking')){
 await require('./avatar-tracking.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--motion-policy')){
 await require('./motion-policy.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--gaze')){
 await require('./gaze-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--fsdb-background')){
 await require('./fsdb-background.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--fsdb-check')){
 await require('./fsdb-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--overview-bench')){
 await require('./overview-bench.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--overview')){
 await require('./overview-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--avatar-pack')){
 await require('./pack-check.cjs').exercise({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--avatar-index')){
 await require('./avatar-index-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--lumi')){
 await require('./lumi-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--live-avatar')){
 await require('./live-avatar-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--studio')){
 await require('./studio-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--remote-workspace')){
 await require('./remote-workspace-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--verification')){
 await require('./verification-check.cjs')({page,ev,shot,wait,native:false});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--report')){
  await require('./report-check.cjs').check({page,ev,shot,wait,native:false});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--tiers')){
  await require('./tiers-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
if(process.argv.includes('--tabs')){
  await require('./tabs-check.cjs')({page,ev,shot,wait});assert.deepEqual(errors,[]);return;
}
const click=sel=>page.locator(sel).first().click({timeout:4400});
const ui=async (title)=>{await page.mouse.move(0,500);await shot(title);};
const f=name=>page.locator('.tree-row[data-path$="'+name+'"]');
const toggle=async()=>{const before=await ev('SF.deskState.mode()');await click('#desk-mode');await page.locator('#desk-mode-list').getByText(before==='content'?'多面板工作台':'内容工作台',{exact:true}).first().click({timeout:5000});await wait(300);assert.notEqual(await ev('SF.deskState.mode()'),before)};
await page.waitForFunction('SF.scope.info().origin==="desk-atlas"',null,{timeout:10000});
await click('#desk-mode');await ui('layout');await page.keyboard.press('Escape');
await click('[aria-controls=app-menu-R]');await ui('run');await page.keyboard.press('Escape');
await f('atlas_top.sv').dblclick({timeout:6500});await wait(490);
const active=()=>ev('SF.appActions.activeDocument()');
const path1=await active();assert(path1.endsWith('atlas_top.sv'));
await toggle();assert.equal(await active(),path1);
await ev('SF.appActions.closeDocument(SF.appActions.activeDocument())');await wait(350);
assert.equal(await active(),'');
await toggle();assert.equal(await active(),path1);
await toggle();assert.equal(await active(),'');
await ev('SF.appActions.openDocByPath("C:/test/Atlas/atlas_top.sv")');await wait(380);assert.equal(await active(),path1);
await toggle();await page.keyboard.press('Control+Shift+P');await wait(320);
assert(await page.locator('#cmd-palette').isVisible());await page.keyboard.press('Escape');
await page.setViewportSize({width:940,height:710});await wait();await ui('narrow');
await page.setViewportSize({width:1440,height:940});await wait(220);
const editor=page.locator('.dock-host-editor .cm-content:visible').first();
await editor.click({timeout:5000});
await page.keyboard.press('Control+Home');await page.keyboard.insertText('// local unsaved edit');
const data=await page.evaluate(()=>{
  const before=window.__writes.length;
  SF.dock.useContentDesk();
  const first=document.querySelector('.dock-host-editor .cm-content')?.textContent;
  SF.dock.useContentDesk();
  return {first,second:document.querySelector('.dock-host-editor .cm-content')?.textContent,writes:window.__writes.slice(before)};
});
assert(data.first?.includes('local unsaved edit'));assert(data.second?.includes('local unsaved edit'));
assert.deepEqual(data.writes,[]);
console.log('PASS mode-local close/reopen, menu and dirty editor without implicit write');
const migration=await page.evaluate(async()=>{
  const store=SF.sessionStore,root='C:/mock/Legacy',id=store.key(root);
  await store.read(root);
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('digwriter-project-views',1);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  const transact=(write,fn)=>new Promise((resolve,reject)=>{
    const tx=db.transaction('sessions',write?'readwrite':'readonly'),request=fn(tx.objectStore('sessions'));
    tx.oncomplete=()=>resolve(request.result);tx.onabort=()=>reject(tx.error);
  });
  const legacy=store.record({root,tabs:[{file:'Legacy.md'}],layout:SF.dock.captureWorkspaceLayout(),time:100});
  delete legacy.layout.dual;
  await transact(true,s=>s.put(legacy,id));
  const loaded=await store.read(root);
  await store.save({...loaded,time:200});
  await store.save({...loaded,time:300});
  await transact(true,s=>s.put({version:1,tabs:'broken'},'dual:'+id));
  const backup=await store.read(root),prior=await transact(false,s=>s.get(id));
  await transact(true,s=>s.put({version:99},'dual:'+id));
  let refused=false;
  try{await store.save(loaded);}catch{refused=true;}
  db.close();return [loaded.time,backup.time,backup.recovered,prior.time,refused];
});
assert.deepEqual(migration,[100,200,true,100,true]);
console.log('PASS IndexedDB legacy, fallback generation, read-only source and future version guard');

const trials=await page.evaluate(async()=>{
  const flow=SF.hdlWorkflow,api=SF.api;
  const original=api.invoke;
  api.readTextFile=async()=>'build:\n\t@echo sample\n';
  let count=0;
  window.__TAURI__.core.Channel=class{};
  api.invoke=async (name,args)=>{
    if(name==='hdl_info')return {make:'make',directory:'C:/test/Atlas',files:['Makefile']};
    if(name==='hdl_limit')return;
    if(name==='hdl_run'){count++;return 0;}
    return original(name,args);
  };
  if(!await flow.load('C:/test/Atlas/Makefile','build'))throw Error('flow');
  for(let i=0;i<26;i++){
    const result=flow.run('build');
    await new Promise(r=>requestAnimationFrame(r));
    const dialog=document.querySelector('dialog.make-review[open]');
    if(!dialog||dialog.querySelector('.make-command').textContent!=='make -f "Makefile" -- build')throw Error('Missing build review');
    if(i===0)dialog.querySelector('footer button').click();
    else dialog.querySelector('footer .wb-accent').click();
    const code=await result;
    if(i===0?code!==false:code!==0)throw Error('build result');
  }
  return count;
});
assert.equal(trials,25);
console.log('PASS 25 async build reviews and explicit cancel (test bridge)');
assert.deepEqual(errors,[]);console.log('OK')
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
