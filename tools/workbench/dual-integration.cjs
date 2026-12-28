'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
module.exports=async function({root,other,output,page,switchTo,pause}){
  // All files live in a bench-owned temporary profile. Allow only these
  // specifically generated Make recipes when the app asks for confirmation.
  const file=path.join(root,'sim.vcd');
  const original=fs.readFileSync(file,'utf8');
  const check=await page.evaluate(async file=>{
    const t=SF.traceNative;
    const a=await t.open(file);await t.waitComplete(a);
    const name=a.signals[0].name;
    await t.write(name,0,3,['1']);
    await SF.hdl.traceSource.derive('test_copy',name,{});
    await a.journal.pending;
    if(a.journal.error)throw a.journal.error;
    const value=(await t.values([name],0))[name];
    await t.close();
    const b=await t.open(file);await t.waitComplete(b);
    const read=(await t.values([name],0))[name];
    return {value,read,revision:b.revision,derived:b.byName.has('test_copy'),blocked:b.journal.blocked===true};
  },file);
  console.log('drafts',JSON.stringify(check));
  assert.equal(check.value,'1');assert.equal(check.read,'1');assert(check.derived&&!check.blocked);
  await page.evaluate(()=>SF.traceNative.close());
  assert.equal(fs.readFileSync(file,'utf8'),original);
  fs.writeFileSync(file,original+'\n#2300\n0!\n');
  assert(await page.evaluate(async p=>{
    const t=SF.traceNative,s=await t.open(p);await t.waitComplete(s);
    const clean=!s.revision&&!s.byName.has('test_copy');await t.close();return clean;
  },file));
  console.log('PASS version mismatch isolation');
  const doc=path.join(root,'Atlas.md');
  const enter=async (doc,panel)=>page.evaluate(async({doc,panel})=>{
    if(SF.dock.contentMode()===panel)SF.dock.useContentDesk();
    return SF.appActions.openDocAtLine(doc,0,{kind:'file'});
  },{doc,panel});
  assert(await enter(doc,false));
  await pause(280);
  await page.evaluate(()=>SF.dock.useContentDesk());await pause(220);
  await page.evaluate(()=>SF.appActions.closeDocument(SF.appActions.activeDocument()));
  assert.equal(await page.evaluate(()=>SF.appActions.documentTabs().length),0);
  assert(await switchTo(other));assert(await enter(path.join(other,'Atlas.md'),false));
  await pause(300);
  assert(await switchTo(root));await pause(300);
  const restored=await page.evaluate(()=>({mode:SF.deskState.mode(),files:SF.appActions.documentTabs().length}));
  assert.deepEqual(restored,{mode:'panels',files:0});
  await page.evaluate(()=>SF.dock.useContentDesk());await pause(380);
  await page.waitForFunction(()=>SF.appActions.activeDocument()?.endsWith('Atlas.md'),null,{timeout:5000});
  assert.equal(await page.evaluate(()=>SF.appActions.activeDocument().replaceAll('\\','/')),doc.replaceAll('\\','/'));
  assert(await switchTo(other));await pause(300);
  assert(await page.evaluate(()=>SF.dock.contentMode()));
  console.log('PASS mode-local close, project-specific mode, same-name file isolation');
  const make=(dir,seconds)=>fs.writeFileSync(path.join(dir,'Makefile'),
    'build:\n\t@echo '+path.basename(dir)+'-start\n\t@sleep '+seconds+'\n\t@echo '+path.basename(dir)+'-end\n');
  const submit=async(dir,resources=[],parallel=true)=>{
    const full=path.join(dir,'Makefile');
    await page.evaluate(async ({full,parallel,resources})=>{
      const f=SF.hdlWorkflow;
      if(!await f.load(full,'build'))throw Error('cannot load fixture Makefile');
      const s=f.state(),key='make-resources.v1.'+JSON.stringify([s.root,s.directory,s.file,'build']);
      SF.lab.save(key,{parallel,resources});
      window.__build=f.run('build').then(code=>({code})).catch(e=>({error:String(e)}));
    },{full,parallel,resources});
    await page.waitForFunction(()=>SF.hdlWorkflow.tasks().at(-1)?.live&&SF.hdlWorkflow.tasks().at(-1).owner===SF.lab.project(),null,{timeout:7000});
  };
  page.on('dialog',dialog=>{
    const msg=dialog.message();
    if(dialog.type()==='confirm'&&msg.startsWith('运行 build？')&&[root,other].some(p=>msg.replaceAll('\\','/').includes(p.replaceAll('\\','/'))))
      return dialog.accept();
    return dialog.dismiss();
  });
  const taskLog=()=>page.evaluate(()=>SF.hdlWorkflow.tasks().map(j=>({project:SF.basename(j.owner),stage:j.stage,live:j.live,text:j.text})));
  const waitMessage=word=>page.waitForFunction(word=>SF.hdlWorkflow.tasks().at(-1)?.text.includes(word),word,{timeout:11000});
  const complete=()=>page.waitForFunction(()=>SF.hdlWorkflow.tasks().every(j=>!j.live),null,{timeout:19000});
  const pair=async resources=>{
    assert(await switchTo(root));
    make(root,6);make(other,1);await submit(root,resources);await waitMessage('Atlas-start');
    assert(await switchTo(other));await submit(other,resources);
  };
  await pair([]);await waitMessage('Orion-start');
  let logs=await taskLog();
  assert(logs.at(-2).live,'Atlas must still be running during Orion');
  await complete();logs=await taskLog();
  assert(logs.at(-2).text.includes('Atlas-end')&&!logs.at(-2).text.includes('Orion'));
  assert(logs.at(-1).text.includes('Orion-end'));
  console.log('PASS parallel and continuous background logs');
  await pair(['board-01']);
  const queued=()=>page.waitForFunction(()=>SF.hdlWorkflow.tasks().at(-1).stage.includes('等待'),null,{timeout:4000});
  await queued();
  await page.locator('[aria-controls=app-menu-R]').first().click({timeout:3000});await pause(200);
  await page.screenshot({path:path.join(output,'tasks.png'),scale:'css'});await page.keyboard.press('Escape');
  await page.evaluate(()=>SF.hdlWorkflow.stop());await complete();
  logs=await taskLog();assert(!logs.at(-1).text.includes('Orion-start')&&logs.at(-2).text.includes('Atlas-end'));
  console.log('PASS cancel blocked job without stopping the resource owner');
  await pair(['board-01']);await queued();
  make(other,2);await complete();logs=await taskLog();
  assert(logs.at(-1).stage.includes('重新确认')&&!logs.at(-1).text.includes('Orion-start'));
  console.log('PASS changed Makefile never launched');
  fs.writeFileSync(path.join(output,'verified.json'),JSON.stringify({check,logs},null,2));
};
