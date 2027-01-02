
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),cp=require('child_process'),net=require('net');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const label=process.argv[2];assert(/^[a-z][a-z0-9-]{0,35}$/.test(label));
 const base=process.env.DW_UI_TEST_PROFILE, root=path.join(base,'Atlas');
 let bins=path.resolve('.tmp-build/dual-'+label+'/bin');
 const release=process.env.DW_VERIFY_RELEASE_PACKAGE==='1';
 if(release){
   // An actual shipping build must use an isolated workspace and must
   // never take over a user's running window or apply pending migrations.
   assert.equal(process.env.DW_TEST_SECONDARY,'1');
   assert.equal(fs.readFileSync(path.join(base,'.bench-owner'),'utf8'),'DigWriter WebView2 fixture v1 '+path.basename(base));
   const {filename,payload,verify}=require('../handbook/portable.cjs');
   const archive=fs.readFileSync(path.resolve('dist',filename));
   const inputs=await payload();
   await verify(archive,inputs);
   // Only materialize verified archive members named by the release manifest.
   const zip=await require('../../ui/vendor/drawio/js/jszip/jszip.min.js').loadAsync(archive);
   bins=path.join(base,'portable');
   fs.mkdirSync(bins);
   for(const name of inputs.keys()){
     const dest=path.resolve(bins,name);
     assert(dest.startsWith(bins+path.sep));
     fs.mkdirSync(path.dirname(dest),{recursive:true});
     fs.writeFileSync(dest,await zip.file(name).async('nodebuffer'),{flag:'wx'});
   }
   console.log('Production portable',filename);
 }else if(process.env.DW_VERIFY_PREVIEW_PACKAGE==='1'||process.env.DW_VERIFY_MARKDOWN_PACKAGE==='1'){
   const preview=require('./desktop-preview-profile.cjs')(label);
   assert(preview);
   const {version}=require('../handbook/sources.cjs');
   const packed=path.resolve('dist',preview.directory(version));
   const digest=dir=>require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(dir,'dig-writer.exe'))).digest('hex');
   assert.equal(fs.realpathSync(packed).toLowerCase(),packed.toLowerCase());
   assert.equal(digest(packed),digest(bins),'Packaged executable differs from the tested preview');
   bins=packed;
   console.log('Packaged desktop',path.basename(bins));
 }
 const env={...process.env};
 // Exercise the packaged build through its existing secondary-window entry
 // while a different trial is open. Only use a fresh, local, passwordless
 // test fixture. Dismiss the credential prompt without starting a connection.
 const secondary=env.DW_TEST_SECONDARY==='1';
 const testUser='preview'+require('node:crypto').randomBytes(6).toString('hex');
 if(secondary){
   assert(release||env.DW_VERIFY_PREVIEW_PACKAGE==='1');
   assert(['avatar-surface','mermaid-zoom','avatar-pack','motion-policy','markdown-only','avatar-tracking','external-models','hdl-schematic','rtl-instance-check','fsdb-native-check','sftp-loopback','choice-layout-check','packet-check','frame-check'].includes(env.DW_DUAL_CHECK));
   env.DIGWRITER_WINDOW_REQUEST=JSON.stringify({profile:{
     name:'Atlas QA',host:'127.0.0.1',user:testUser,auth:'password',openShell:false,x11:false,x11Explicit:true,sftpOnly:true
   },directory:'/lab'});
 }
 if(['studio','verification','verification-live','integration'].includes(process.env.DW_DUAL_CHECK)||process.env.DW_DUAL_SOAK_MINUTES){
   env.DIGWRITER_HDL_ROOT=path.resolve(process.env.LOCALAPPDATA,'DigWriterTools/msys64');
   assert(fs.existsSync(path.join(env.DIGWRITER_HDL_ROOT,'usr/bin/make.exe')));
 }
 for(const k of ['USERPROFILE','APPDATA','LOCALAPPDATA','DSH_HOME','TEMP','WEBVIEW2_USER_DATA_FOLDER']){
   env[k]=path.join(base,k);fs.mkdirSync(env[k],{recursive:true});
 }
 env.LOCALAPPDATA=path.join(env.USERPROFILE,'AppData','Local');env.APPDATA=path.join(env.USERPROFILE,'AppData','Roaming');
 for (const k of ['APPDATA','LOCALAPPDATA'])fs.mkdirSync(env[k],{recursive:true});
 env.TMP=env.TEMP;env.HOME=env.USERPROFILE;
 if(env.DW_DUAL_CHECK==='frame-check'&&env.DW_TEST_NPCAP_PACKAGE){
   const installer=fs.readFileSync(env.DW_TEST_NPCAP_PACKAGE);
   assert.equal(require('node:crypto').createHash('sha256').update(installer).digest('hex'),'682b57e1c05ef375931975c9d6ded40888f4bfdf9f4b11571e654f962f1199b6');
   const cache=path.join(env.LOCALAPPDATA,'DigWriter-Components','Npcap');
   fs.mkdirSync(cache,{recursive:true});
   fs.writeFileSync(path.join(cache,'npcap-1.90.exe'),installer,{flag:'wx'});
 }
 fs.mkdirSync(root);const atlas=path.resolve('docs/example/Atlas');
 for(const name of ['Atlas.md','Timing.md','Board.pdf'])fs.copyFileSync(path.join(atlas,name),path.join(root,name));
 for(const name of fs.readdirSync(path.join(atlas,'rtl')).filter(n=>n.endsWith('.sv')))fs.copyFileSync(path.join(atlas,'rtl',name),path.join(root,name));
 fs.copyFileSync('sdk/hdl/Makefile',path.join(root,'Makefile'));
 for(const name of ['sim.vcd','comparison.vcd']){
 let text='$timescale 1 ns $end\n$scope module atlas_top $end\n$var wire 1 ! adc_clk $end\n$var wire 1 x enable $end\n$var wire 16 # adc_data $end\n$var wire 1 v adc_valid $end\n$var wire 1 w csr_wr $end\n$var wire 16 a csr_addr $end\n$var wire 8 d csr_wdata $end\n$var wire 1 e sample_valid $end\n$var wire 8 f sample $end\n$var wire 8 c count $end\n$var wire 1 g irq $end\n$upscope $end\n$enddefinitions $end\n';
 const alt=name.startsWith('comp');let count=0;
 for(let i=0;i<=512;i++){
   const t=i*4,valid=(i%13<=7),en=i>(alt?19:25),wr=(i%28)<5;
   if(i%2===1&&en&&valid)count++;
   const vector=(k,n)=>'b'+n.toString(2)+' '+k+'\n';
   text+='#'+t+'\n'+(i%2)+'!\n'+Number(en)+'x\n'+vector('#',((i>>3)*15)%65536);
   text+=+valid+'v\n'+(+wr)+'w\n'+vector('a',Math.floor(t/100)*4)+vector('d',wr?(alt?11:5):0);
   text+=+(valid&&en)+'e\n'+vector('f',alt?count%256:(count*3)%256)+vector('c',count%256)+Number(en&&i%19>12)+'g\n';
 }
 fs.writeFileSync(path.join(root,name),text);
 }
 const other=path.join(base,'Orion');
 fs.mkdirSync(other);fs.writeFileSync(path.join(other,'Atlas.md'),'# Orion');
 fs.writeFileSync(path.join(other,'Makefile'),'build:\n\t@echo Orion\n');
 const large=path.join(root,'board1g.vcd');
 const scripted=['device-soak','assistant-control-check','engineering-live-check','surface-check','instruments-check','engineering-check','wave-style-check','choice-layout-check','packet-check','frame-check','fsdb-native-check','rtl-instance-check','sftp-loopback','load-profile','tui-check','wave-dense','wave-tools','window-check','wave-large','avatar-surface','mermaid-zoom','motion-policy','markdown-only','avatar-tracking','external-models','hdl-schematic'].includes(process.env.DW_DUAL_CHECK);
 if(['assistant-control-check','engineering-live-check'].includes(process.env.DW_DUAL_CHECK)){
   for(const key of Object.keys(env))if(/API_KEY|TOKEN|SECRET|CREDENTIAL|^DSH_(?!HOME$)|^CLAW_|^ANTHROPIC_|^OPENAI_|^AWS_|^GITHUB_|^DEEPSEEK_/i.test(key))delete env[key];
   env.NO_PROXY='localhost,127.0.0.1';env.PYTHONUTF8='1';env.GRAPHIFY_QUERY_LOG_DISABLE='1';
 }
 if(scripted){
   if(process.env.DW_DUAL_CHECK==='rtl-instance-check'){
     for(const [file,source] of Object.entries(require('./rtl-instance-check.cjs').files))
       fs.writeFileSync(path.join(root,file),source,{flag:'wx'});
   }
   if(process.env.DW_DUAL_CHECK==='hdl-schematic'&&process.env.DW_HDL_SAMPLE){
     const file=process.env.DW_HDL_SAMPLE;
     assert(/\.s?v$/i.test(file)&&fs.statSync(file).isFile());
     fs.copyFileSync(file,path.join(root,path.basename(file)),fs.constants.COPYFILE_EXCL);
   }
   if(process.env.DW_DUAL_CHECK==='markdown-only'){
     fs.writeFileSync(path.join(root,'Timing.html'),'<html><h1>Atlas · timing report</h1></html>',{flag:'wx'});
     for(const [file,text] of Object.entries(require('./markdown-only.cjs').files))fs.writeFileSync(path.join(root,file),text,{flag:'wx'});
   }
   if(process.env.DW_DUAL_CHECK==='mermaid-zoom')fs.writeFileSync(path.join(root,'Mermaid.md'),require('./mermaid-zoom.cjs').fixture,{flag:'wx'});
   if(process.env.DW_DUAL_CHECK==='wave-large')fs.linkSync(path.resolve('.tmp-workbench/wave-fixtures-v1/board1g.vcd'),large);
   if(['load-profile','wave-dense','window-check'].includes(process.env.DW_DUAL_CHECK))require('./load-profile.cjs').fixture(root);
 }else if(process.env.DW_DUAL_CHECK==='wave-browser'){
   require('./wave-browser-check.cjs').fixtures(root);
 }else if(['markdown','chat-markdown','interactions','preset-sftp'].includes(process.env.DW_DUAL_CHECK)){
   const {fixture,boundary,longBlock}=require('./markdown-check.cjs');
   fs.writeFileSync(path.join(root,'Blocks.md'),fixture,{flag:'wx'});
   fs.writeFileSync(path.join(root,'Boundary.md'),boundary,{flag:'wx'});
   fs.writeFileSync(path.join(root,'LongBlock.md'),longBlock,{flag:'wx'});
   fs.writeFileSync(path.join(root,'Prose.md'),require('./interaction-check.cjs').prose,{flag:'wx'});
 }else if(['overview','panel-find','scope-find','gaze','follow'].includes(process.env.DW_DUAL_CHECK)){
   const fixtures=require('./overview-fixtures.cjs');
   for(const [file,text] of Object.entries(fixtures))fs.writeFileSync(path.join(root,file),text,{flag:'wx'});
   const buffer=path.join(root,'lanes.sv');
   const git=(...args)=>cp.execFileSync('git',['-c','user.name=Atlas','-c','user.email=atlas@example.invalid','-c','core.autocrlf=false',...args],{cwd:root,windowsHide:true,env});
   git('init','-q','-b','main');
   fs.writeFileSync(buffer,fixtures['lanes.sv'].replace('module lane_0','module old_lane').replace('module lane_9 ','module prior_lane '));
   git('add','--','lanes.sv');git('commit','-qm','Fixture');
   fs.writeFileSync(buffer,fixtures['lanes.sv']);
 }else if(['verification','verification-live','studio'].includes(process.env.DW_DUAL_CHECK)){
   require('./verification-check.cjs').fixtures(root);
   if(process.env.DW_DUAL_CHECK==='studio'&&process.env.DW_STUDIO_STRESS==='1'){
     fs.linkSync(path.resolve('.tmp-workbench/wave-fixtures-v1/board1g.vcd'),large);
     fs.copyFileSync(path.resolve('.tmp-workbench/fixtures/Routing.pdf'),path.join(root,'Routing.pdf'));
     fs.appendFileSync(path.join(root,'Makefile'),'\nmeasure:\n\t@echo stdout_marker\n\t@echo stderr_marker >&2\n\t@sleep 9\n\t@echo output_done\n');
   }
 }else if(process.env.DW_DUAL_CHECK==='concept'){
   fs.copyFileSync('docs/prototypes/hdl-ide.html',path.join(root,'Atlas-IDE.html'));
 }else if(process.env.DW_DUAL_CHECK==='report'){
   require('./report-check.cjs').write(root);
 }else if(process.env.DW_DUAL_CHECK==='tiers'){
   for(const name of ['Power.pdf','Interfaces.pdf'])fs.copyFileSync(path.join(root,'Board.pdf'),path.join(root,name));
 }else if(process.env.DW_DUAL_CHECK==='tabs'){
   for(let i=0;i<900;i++)fs.writeFileSync(path.join(root,'test_'+String(i).padStart(4,'0')+'.md'),'# Test '+i);
 }else if(!['integration','pair','live-avatar','lumi','avatar-index','avatar-pack'].includes(process.env.DW_DUAL_CHECK))fs.linkSync(path.resolve('.tmp-workbench/wave-fixtures-v1/board1g.vcd'),large);
 const output=path.resolve('.tmp-workbench/results/dual-'+label);
 fs.mkdirSync(output,{recursive:true});
 const srv=net.createServer();await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port;await new Promise(r=>srv.close(r));
 env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-timer-throttling';
 if(process.env.DW_DUAL_CHECK==='avatar-surface'&&process.env.DW_SCHEME!=='light'){
   env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS+=' --force-dark-mode';
 }
 const guard=()=>{const v=fs.statfsSync(base);if(v.bavail*v.bsize<20*1024**3)throw Error('Disk reserve');};
 guard();const start=performance.now();
 const run=cp.spawn(path.join(bins,'dig-writer.exe'),[],{env,cwd:root,windowsHide:true,stdio:['ignore','ignore','pipe']});
 const monitor=setInterval(()=>{try{guard()}catch{run.kill();clearInterval(monitor)}},2000);
 if(process.env.DW_DUAL_MONITOR){
   const agent=cp.spawn(path.resolve('.tmp-workbench/interop-venv/Scripts/python.exe'),
     ['tools/workbench/dual-monitor.py',String(run.pid),label],{windowsHide:true,stdio:'inherit'});
   agent.on('error',e=>console.error(e.message));
 }
 let log='';run.stderr.on('data',b=>log=(log+b.toString()).slice(-1800));let browser,page;const errors=[];
 try{
 for(let i=0;i<80&&run.exitCode===null;i++){
   try{const res=await fetch('http://127.0.0.1:'+port+'/json/version');if(res.ok)break}catch{}
   await pause(220);
 }
 if(run.exitCode!=null)throw Error('Exited early '+run.exitCode+' '+log.slice(-480));
 browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:8000});
 for(let i=0;i<75&&!page;i++){page=browser.contexts()[0].pages().find(p=>/tauri\.localhost/.test(p.url()));if(!page)await pause(150)}
 if(!page)throw Error('Missing local app');
 page.on('pageerror',e=>errors.push(e.message));
 await page.waitForFunction('window.SF?.dock?.isActive()',null,{timeout:14000});await page.evaluate(()=>SF.workspaceReady);
 const ev=s=>page.evaluate(s),click=s=>page.locator(s).first().click({timeout:4000});


 if(secondary){
   await page.waitForFunction(user=>document.querySelector('#remote-auth-title')?.textContent.includes(user),testUser,{timeout:9000});
   await page.locator('#remote-auth-cancel').click({timeout:3000});
   assert.equal(await ev('!!SF.remote.sessionInfo()?.connected'),false);
   assert.equal(path.normalize(await ev('SF.appActions.getWorkspaceRoot()')).toLowerCase(),path.normalize(root).toLowerCase());
   console.log('Isolated secondary window, no SSH connection');
 }
 const info=await ev('({viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,ua:navigator.userAgent})');
 const report={label,pid:run.pid,info,startedMs:Math.round(performance.now()-start),errors};
 const switchTo=folder=>page.evaluate(p=>SF.appActions.switchWorkspace(p),folder);
 if(['markdown','chat-markdown','interactions','preset-sftp'].includes(process.env.DW_DUAL_CHECK)){
   const shot=async name=>{await pause(320);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   const run=process.env.DW_DUAL_CHECK==='preset-sftp'?require('./preset-sftp-check.cjs'):
     process.env.DW_DUAL_CHECK==='interactions'?require('./interaction-check.cjs'):
     process.env.DW_DUAL_CHECK==='markdown'?require('./markdown-check.cjs'):require('./chat-markdown-check.cjs');
   await run({page,ev,wait:pause,shot,native:true,root});
   assert.deepEqual(errors,[]);return;
 }
 if(scripted){
   const shot=async name=>{await pause(250);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   const script=require('./'+process.env.DW_DUAL_CHECK+'.cjs');
   await script({page,ev,wait:pause,shot,native:true,root,output,browser,port});
   assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='wave-browser'){
   const shot=async name=>{await pause(300);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./wave-browser-check.cjs')({page,ev,wait:pause,shot,native:true,root});
   assert.deepEqual(errors,[]);return;
 }
 if(['panel-find','scope-find','gaze','follow'].includes(process.env.DW_DUAL_CHECK)){
   const action=process.env.DW_DUAL_CHECK;
   const shot=async name=>{await pause(330);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   const run=action==='scope-find'?require('./scope-find-check.cjs'):action==='gaze'?require('./gaze-check.cjs'):action==='follow'?require('./assistant-follow.cjs'):require('./panel-find-check.cjs');
   await run({page,ev,shot,wait:pause,native:true,output,port});
   assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='overview'){
   const shot=async name=>{await pause(320);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./overview-check.cjs')({page,ev,shot,wait:pause,native:true});
   assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='avatar-pack'){
   const shot=async name=>{await pause(400);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./pack-check.cjs').exercise({page,ev,wait:pause,shot,native:true});
   if(process.env.DW_PACK_SWEEP==='1')await require('./pack-native-sweep.cjs')({page,output,wait:pause});
   assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='avatar-index'){
   const shot=async name=>{await pause(250);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./avatar-index-check.cjs')({page,ev,wait:pause,shot});assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='lumi'){
   const shot=async name=>{await pause(250);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./lumi-check.cjs')({page,ev,wait:pause,shot,native:true});
   await page.locator('#assistant-ball').screenshot({path:path.join(output,'lumi-detail.png'),scale:'css'});
   assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='live-avatar'){
   const shot=async name=>{await pause(250);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./live-avatar-check.cjs')({page,ev,wait:pause,shot,native:true});assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='studio'){
   const shot=async name=>{await pause(250);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./studio-native.cjs')({page,root,ev,wait:pause,shot});assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='verification-live'){
   await require('./verification-live.cjs')({page,ev,pause});assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='verification'){
   const shot=async name=>{await pause(300);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./verification-check.cjs')({page,ev,shot,wait:pause,native:true,root});
   assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='concept'){
   await click('.tree-row[data-path$="Atlas-IDE.html"]');
   const reader=page.locator('.html-reader:visible');
   await reader.locator('[data-report=scripts]').click({timeout:6000});
   await click('dialog[open] .wb-accent');
   await pause(850);
   await page.screenshot({path:path.join(output,'hdl-concept.png'),scale:'css'});
   await reader.locator('[data-report=find]').click({timeout:6000});
   await reader.locator('input').fill('u_capture');
   await pause(500);
   assert.match(await reader.locator('output').textContent(),/^1 \/ [1-9]/);
   assert.deepEqual(errors,[]);
   console.log('PASS: Atlas prototype rendered inside the Windows report reader');
   return;
 }
 if(process.env.DW_DUAL_CHECK==='report'){
   const shot=async name=>{await pause(300);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./report-check.cjs').check({page,ev,shot,wait:(ms=380)=>pause(ms),native:true});
   assert.deepEqual(errors,[]);return;
 }
 if(process.env.DW_DUAL_CHECK==='tiers'){
   const shot=async name=>{await pause(350);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   await require('./tiers-check.cjs')({page,ev,shot,wait:(ms=400)=>pause(ms),native:true});
   await require('./tabs-pair.cjs')({root,page,pause,shot});assert.deepEqual(errors,[]);return;
 }
 if(['tabs','pair'].includes(process.env.DW_DUAL_CHECK)){
   const shot=async name=>{await pause(300);await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})};
   if(process.env.DW_DUAL_CHECK==='tabs')await require('./tabs-check.cjs')({page,ev,shot,wait:(ms=420)=>pause(ms),native:true});
   await require('./tabs-pair.cjs')({root,page,pause,shot});assert.deepEqual(errors,[]);return;
 }
 assert(await switchTo(root));await pause(500);
 await ev('SF.dock.revealPanel("hdl");SF.hdl.show("wave")');
 const check=process.env.DW_DUAL_CHECK;
 if(check==='integration'||process.env.DW_DUAL_SOAK_MINUTES){
   // Exercise the normal submit action, scoped to two generated fixtures.
   // Never acknowledge a project, command or dialog outside this allowlist.
   await page.evaluate(paths=>{
     const approved=new Set(paths.map(p=>p.replaceAll('\\','/')));
     const observer=new MutationObserver(()=>{
       const dlg=document.querySelector('dialog.make-review[open]');
       if(!dlg||dlg.dataset.testReviewed)return;
       const folder=dlg.querySelector('.make-location').textContent.replaceAll('\\','/');
       if(!approved.has(folder)||dlg.querySelector('.make-command').textContent!=='make -f "Makefile" -- build')return;
       dlg.dataset.testReviewed='true';dlg.querySelector('footer .wb-accent').click();
     });
     observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});
   },[root,other]);
 }
 if(check==='integration'){
   await require('./dual-integration.cjs')({root,other,output,page,switchTo,pause});
   assert.deepEqual(errors,[]);return;
 }
 if(check==='stress'){
   await require('./dual-stress.cjs')({root,other,output,page,switchTo,pause,large,pid:run.pid});
   assert.deepEqual(errors,[]);return;
 }
 report.waves=await page.evaluate(async p=>{
   const samples=[],t=SF.traceNative;
   for(let i=0;i<2;i++){
     const start=performance.now(),s=await t.open(p);
     const sig=s.signals[0].name;
     const value=(await t.values([sig],0,s))[sig];
     if(value==null)throw Error('missing readout');
     await new Promise(requestAnimationFrame);
     const first=Math.round(performance.now()-start);
     await t.waitComplete(s);
     samples.push({first,full:Math.round(performance.now()-start),sig,value,cache:s.cached});
     if(!i)await t.close();
   }
   return samples;
 },large);
 report.interactions=await page.evaluate(async count=>{
   const id=SF.traceNative.active()?.id, times=[],frame=()=>new Promise(requestAnimationFrame);
   const run=async fn=>{await frame();const start=performance.now();fn();await frame();await frame();return Math.round(performance.now()-start)};
   for(let i=0;i<count;i++)times.push(await run(()=>{if(!SF.dock.useContentDesk())throw Error('switch failed')}));
   return {times,readerRetained:!!id&&SF.traceNative.active()?.id===id};
 },Number(process.argv[3]||10));
 await page.screenshot({path:path.join(output,'desktop.png'),scale:'css'});
 await ev('SF.traceNative.close()');
 assert(await switchTo(other));
 report.invalidSwitch=await switchTo(path.join(base,'missing'));
 assert.equal(report.invalidSwitch,false);
 fs.appendFileSync(path.join(output,'runs.jsonl'),JSON.stringify(report)+'\n');
 console.log(JSON.stringify(report));assert.deepEqual(errors,[]);
 }catch(e){if(page&&process.env.DW_DUAL_CHECK!=='verification-live')await page.screenshot({path:path.join(output,'debug.png')}).catch(()=>{});throw e}
 finally{
   clearInterval(monitor);
   if(page)await page.locator('#wc-close').click({timeout:700}).catch(()=>{});
   if(browser)await browser.close().catch(()=>{});await pause(1250);
   if(run.exitCode===null)run.kill();
 }
})().catch(e=>{console.error(String(e.stack||e).slice(0,950));process.exitCode=1})
