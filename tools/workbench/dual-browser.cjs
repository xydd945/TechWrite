const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
(async()=>{
fs.mkdirSync('.tmp-workbench/results/dual-ui',{recursive:true});
const browser=await chromium.launch({executablePath:'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',headless:true,args:['--no-first-run','--disable-background-networking']});
try{
 const page=await browser.newPage({viewport:{width:1500,height:946}}),errors=[];
 page.on('pageerror',e=>{console.log(e.stack.slice(0,400));errors.push(e.message)});
 await page.route('**/*',route=>{const u=new URL(route.request().url()),base=path.resolve('ui'),file=path.resolve(base,'.'+decodeURIComponent(u.pathname));
 if(u.host!=='localhost'||!file.startsWith(base+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();return route.fulfill({path:file})});
 await page.addInitScript((files)=>{
 window.__writes=[];
 const root='C:/test/Atlas',names=['atlas_top.sv','atlas_csr.sv','capture_lane.sv','Atlas.md','Makefile'];
 window.__TAURI__={core:{invoke:async (c,args)=>{
 if(c==='write_doc')window.__writes.push({path:args.path,stack:new Error().stack});
 if(c==='list_dir')return names.map(name=>({name,path:root+'/'+name,is_dir:false,mtime:1234,size:471}));
 return ({set_workspace:root,workspace_root:root,choose_workspace:root,open_workspace:root,read_doc:files[args?.path?.split('/').at(-1)]||'# Atlas',read_text_file:'module atlas_top;\nendmodule',app_version:'3.1.0',profile_get:{},ssh_profile_list:[],refs_list:[],refs_libraries:[],git_repo_info:{isRepo:false},write_doc:args?.path})[c]??null;
 }},event:{listen:async()=>()=>{}},convertFileSrc:p=>p,dialog:{open:async()=>null,save:async()=>null},window:{getCurrentWindow:()=>({setTitle:async()=>{},isMaximized:async()=>false})}};
 },Object.fromEntries(['atlas_top.sv','atlas_csr.sv','capture_lane.sv'].map(n=>[n,fs.readFileSync('docs/example/Atlas/rtl/'+n,'utf8')])));
 const wait=(n=430)=>page.waitForTimeout(n),ev=s=>page.evaluate(s),shot=async n=>{await wait();await page.screenshot({path:'.tmp-workbench/results/dual-ui/'+n+'.png'})};
 await page.goto('http://localhost/index.html');await page.waitForFunction('!!window.SF?.dock?.isActive()',{},{timeout:10000});await wait(700);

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

assert.deepEqual(errors,[]);console.log('OK')
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
