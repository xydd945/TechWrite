'use strict';
const assert=require('node:assert/strict');
module.exports=async function({page,ev,wait,shot}){
 page.setDefaultTimeout(4700);
 const click=s=>page.locator(s).first().click();
 try{
   await page.evaluate(async()=>{
     const sf=SF,api=sf.api;
     const conn=id=>({sessionId:id,user:'tester',host:'linux-'+id,port:22,label:'tester@linux-'+id,name:'Linux '+id,mode:'sftp',connected:true,profile:{host:'linux-'+id,user:'tester',port:22,auth:'password',sftpOnly:true},fingerprint:'sample-'+id,cwd:'/work/Atlas',home:'/home/tester'});
     sf.remote.listSessions=()=>['A','B'].map(conn);
     sf.remote.sessionInfo=id=>conn(id||'A');
     window.remoteActions=[];
     const sample={'/work/Atlas':['rtl/','sim/','verification/','Makefile','README.md','atlas_top.sv','run.log','summary.html','capture.vcd'],
       '/work/Atlas/rtl':['capture_lane.sv','Top.sv','top.sv'],'/work/Atlas/sim':['run.fsdb','Makefile'],'/work/Atlas/verification':['tb.sv']};
     api.sshListDir=async(id,dir)=>{
       if(!sample[dir])throw Error('Unknown '+dir);
       return sample[dir].map(n=>({name:n.replace(/\/$/,''),isDir:n.endsWith('/'),mtime:1000,size:55}));
     };
     api.sshReadFile=async(id,file)=>({content:file.endsWith('Makefile')?'TEST ?= smoke\nsim:\n\techo run\n':'// '+id+'\nmodule atlas_top; endmodule\n',mtime:1000,size:55,revision:'rev1'});
     const read=api.sshReadFile;
     window.mapReads=[];window.mapQueries=[];
     api.sshReadFile=(id,file)=>{window.mapReads.push([id,file]);return read(id,file)};
     const invoke=api.invoke;
     api.invoke=async(cmd,args)=>{
       if(cmd==='ssh_workspace_edit'){
         window.remoteActions.push(args);sample['/work/Atlas'].push(args.path.split('/').at(-1));return;
       }
       if(cmd==='open_workspace_window'){window.remoteActions.push(args);return}
       if(cmd==='ssh_workspace_query'){
         if(args.operation==='files')return ['rtl/Top.sv','rtl/top.sv','README.md'];
         if(args.operation==='search')return {files:[{name:'Top.sv',path:'rtl/Top.sv',matches:[{line:2,text:'module atlas_top;',mark:7,column:7,width:9}]}],total:1,filesScanned:3};
         if(args.operation==='git_line_hunks'){window.mapQueries.push(args);return [[2,1,1]]}
         if(args.operation==='git_repo_info')return {isRepo:false};
       }
       return invoke(cmd,args);
     };
     await SF.remoteWorkspace.mount(conn('A'),'/work/Atlas');
   });
   await wait(280);
   assert.equal(await ev('SF.hdlWorkflow.state().remote.sessionId'),'A');
   await click('#file-tree .tree-row[data-path="remote://A/work/Atlas/rtl"]');
   await click('#file-tree .tree-row[data-path$="/Top.sv"]');
   await wait(220);
   assert.equal(await ev('SF.appActions.activeDocument()'),'remote://A/work/Atlas/rtl/Top.sv');
   await page.waitForFunction(()=>SF.overview.visible().some(r=>r.name==='code'&&r.markers.some(m=>m.kind==='modified')));
   const query=await ev('window.mapQueries.at(-1)');
   assert.equal(query.sessionId,'A');assert.equal(query.directory,'/work/Atlas');assert.deepEqual(query.args,{path:'rtl/Top.sv'});
   assert.equal(await ev('window.mapReads.filter(a=>a[1].endsWith("/Top.sv")).length'),1);
   assert(await page.locator('#file-outline [data-symbol=module]').count());
   console.log('PASS remote file opened once, only hunk ranges requested and remote module outlined');
   await click('#file-tree .tree-row[data-path$="/top.sv"]');
   assert.equal(await ev('SF.appActions.activeDocument()'),'remote://A/work/Atlas/rtl/top.sv');
   await shot('remote-unified');
   await page.keyboard.press('Control+o');
   await page.locator('.rw-picker').waitFor();
   await shot('remote-picker');
   await page.keyboard.press('Escape');
   await page.locator('#file-tree .tree-row[data-path$="/Makefile"]').first().click({button:'right'});
   await wait(240);await shot('remote-ctx');
   await page.keyboard.press('Escape');
   await page.evaluate(()=>SF.remoteWorkspace.mount(SF.remote.sessionInfo('B'),'/work/Atlas',{add:true}));
   await wait(180);await shot('remote-mixed');
   assert.equal(await page.locator('#file-tree [data-mount]').count(),2);
   await click('#file-tree .tree-row[data-path="remote://B/work/Atlas/atlas_top.sv"]');
   await click('#file-tree .tree-row[data-path="remote://A/work/Atlas/atlas_top.sv"]');
   const tabs=await ev('SF.appActions.documentTabs().map(t=>t.path)');
   assert(tabs.includes('remote://A/work/Atlas/atlas_top.sv')&&tabs.includes('remote://B/work/Atlas/atlas_top.sv'));
   await page.evaluate(()=>SF.remoteWorkspace.create());
   await page.locator('dialog[open] input[aria-label="名称"]').fill('sample.sv');
   await click('dialog[open] .wb-accent');await wait(200);
   assert.equal(await ev('window.remoteActions.at(-1).sessionId'),'A');
   const hits=await ev('SF.workspaceSearch.search("atlas_top")');
   assert.equal(hits.total,2);
   await page.evaluate(()=>SF.remoteWorkspace.mount(SF.remote.sessionInfo('A'),'/work/Atlas',{window:true}));
   assert.equal(await ev('window.remoteActions.at(-1).intent.directory'),'/work/Atlas');
   await click('#ws-host');await shot('remote-location');
   await page.keyboard.press('Escape');
   if(await ev('!!SF.layoutStudio')){
     const check=await page.evaluate(async()=>{
       let count=0;const input=[],moves=[],m=SF.remoteWorkspace.primary();
       SF.api.remoteTermOpen=async()=>({termId:'shell-'+(++count)});
       SF.api.remoteTermResize=SF.api.remoteTermClose=async()=>{};
       SF.api.remoteTermWrite=async(session,id,data)=>input.push([session,id,atob(data)]);
       SF.layoutStudio.apply('terminal');
       const a=await SF.terminal.openRemote('A',{x11:false}),b=await SF.terminal.openRemote('B',{x11:false});
       const send=(term,path)=>new Promise(done=>term.term.write('\x1b]7;file://example'+path+'\x07',done));
       const real=SF.remoteWorkspace.fromTerminal;
       SF.remoteWorkspace.fromTerminal=(session,dir)=>{moves.push([session,dir]);real(session,dir)};
       await send(b,'/work/Atlas/sim');
       SF.terminal.directoryFollow(a.uid,true);
       await send(a,'/work/Atlas/sim');
       SF.terminal.select(a.uid);await send(a,'/work/Atlas/rtl');
       SF.terminal.select(b.uid);await send(b,'/work/Atlas/rtl');
       await SF.terminal.toggleSplit(a.uid);SF.layoutStudio.apply('wave');SF.layoutStudio.apply('terminal');
       window.splitTerms=[a,b];
       const original=input.length;
       await SF.terminal.openRemote('B',{x11:false,cwd:'/work/Atlas/rtl'});
       return {unchanged:SF.remoteWorkspace.primary()===m,original,input,moves,total:SF.terminal.count()};
     });
     assert.equal(check.original,0);assert.deepEqual(check.moves,[['A','/work/Atlas/rtl']]);
     assert.equal(check.input.length,1);assert.equal(check.input[0][1],'shell-3');
     assert.equal(check.total,3);assert(check.unchanged);
     await shot('terminal-rail');
     await page.evaluate(async()=>{
       const [first,second]=splitTerms;
       SF.terminal.select(first.uid);await SF.terminal.toggleSplit(second.uid);
       if(!second.el.classList.contains('active'))await SF.terminal.toggleSplit(second.uid);
       for(const [i,t] of splitTerms.entries())await new Promise(done=>t.term.write('Atlas remote '+i+'\\r\\n',done));
     });
     await wait(350);
     for(const i of [0,1]){
       await page.evaluate(i=>{const t=splitTerms[i];t.term.focus()},i);
       await page.keyboard.press('Control+Shift+f');
       await page.locator('.find-widget:visible .find-input').fill('Atlas remote '+i);await wait(220);
       const region=await page.evaluate(i=>{const a=splitTerms[i].el.getBoundingClientRect(),b=document.querySelector('.find-widget').getBoundingClientRect();return {x:a.right-b.right,y:b.top-a.top,w:a.width,query:SF.find.state().results.count}},i);
       assert(Math.abs(region.x-(region.w<380?6:10))<3&&Math.abs(region.y-(region.w<380?6:10))<3&&region.query===1,JSON.stringify(region));
       await page.keyboard.press('Escape');
     }
     console.log('PASS terminal searches stay over their own session');
     console.log('PASS two connections, three live shells, per-shell OSC 7 opt-in and zero input on preset change');
   }
   await ev('SF.remoteWorkspace.localOnly()');
   assert.equal(await ev('SF.remoteWorkspace.primary()'),null);
   assert.equal(await page.locator('#file-tree .tree-row[data-path^="remote://"]').count(),0);
   console.log('PASS: remote roots, case-sensitive editor tabs, host routing, folder picker, search, create, new-window intent, local restore');
 }catch(e){await shot('remote-error');console.error(await ev('[!!SF.remoteWorkspace,!!document.getElementById("rw-host"),SF.appActions.activeDocument(),document.querySelector("dialog[open]")?.innerText.slice(0,260)]'));throw e}
};
