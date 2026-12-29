'use strict';
const assert=require('node:assert/strict');
module.exports=async({page,shot,ev,wait,native=false})=>{
  page.setDefaultTimeout(9000);
  try{
    const tree=page.locator('#files-panel');
    assert.equal(await ev('SF.dock.panelList().some(p=>p.id==="outline")'),false);
    await page.locator('.tree-row[data-path$="capture_lane.sv"]').first().click();
    await page.waitForFunction(()=>SF.documentIndex?.active()?.index?.done);
    await wait(450);await shot('map-source');
    assert(await tree.locator('#file-outline').isVisible());
    const module=tree.locator('[data-symbol=module]').first();
    assert((await module.innerText()).includes('capture_lane'));
    await tree.locator('#outline-filter').fill('enable');
    await tree.locator('[data-symbol=input]').first().click();
    await wait(120);
    assert.equal(await ev('SF.appActions.codeState().host.selectionStart'), await ev('SF.appActions.codeState().value.indexOf("enable")'));
    await tree.locator('#outline-filter').fill('');
    const outline=tree.locator('#file-outline');
    const prev=(await outline.boundingBox()).height;
    await tree.locator('#nav-outline-grip').press('ArrowUp');
    assert((await outline.boundingBox()).height>prev);
    await tree.locator('#nav-outline-fold').click();
    assert(!await tree.locator('#outline-panel').isVisible());
    assert(await ev('SF.dock.revealPanel("outline")'));
    assert(await tree.locator('#outline-panel').isVisible());
    await tree.locator('#nav-tree-fold').click();
    assert(!await tree.locator('#nav-tree').isVisible());
    await tree.locator('#nav-tree-fold').click();
    assert(await tree.locator('#nav-tree').isVisible());
    console.log('PASS integrated outline, symbol jump, sizing and visibility',await ev('SF.documentIndex.stats()'));
    const rail=name=>page.locator('.dw-overview[data-rail="'+name+'"]:visible').first();
    const state=name=>page.evaluate(n=>SF.overview.visible().find(r=>r.name===n&&r.visible),name);
    const until=(name,expr)=>page.waitForFunction(([n,s])=>{
      const r=SF.overview.visible().find(v=>v.name===n&&v.visible);
      return r&&r.markers.some(m=>m.kind===s);
    },[name,expr]);
    const open=async name=>{
      await page.evaluate(async file=>{
        const a=SF.appActions;
        await a.openDocByPath(a.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/'+file);
      },name);
      await page.waitForFunction(s=>SF.appActions.activeDocument()?.endsWith(s)&&SF.documentIndex.active().ctx.path.endsWith(s),name);
    };
    const width=await page.evaluate(()=>innerWidth);
    const resize=async w=>{if(!native)await page.setViewportSize({width:w,height:946});await wait(190)};
    const ready=async name=>{await open(name);await page.waitForFunction(()=>SF.documentIndex.active()?.index?.done);await wait(120)};
    const seek=async (node,fx,fy,options={})=>{
      const box=await node.boundingBox();assert(box,'missing '+node);
      const x=box.x+box.width*fx,y=box.y+box.height*fy;
      if(options.hover)await page.mouse.move(x,y);else await page.mouse.click(x,y,options);
    };
    const right=await rail('code').boundingBox(),ball=await page.locator('#assistant-ball').boundingBox();
    if(ball&&right)assert(ball.x+ball.width<=right.x||ball.x>=right.x+right.width,'assistant overlaps marker lane');
    await ev('if(SF.orb.enabled())SF.orb.toggleVisible()');
    await ready('lanes.sv');
    assert.equal((await state('code')).count,2112);
    await until('code','modified');
    if(!native)await until('code','removed');
    const map=rail('code').locator('.map-code'),grip=rail('code').locator('.map-grip');
    await ev('(()=>{const h=SF.appActions.codeState().host,i=h.value.indexOf("packet_0");h.editor.reveal(i,i+8);h.focus()})()');
    await until('code','definition');
    const kinds=Array.from(new Set((await state('code')).markers.map(m=>m.kind)));
    for(const role of ['definition','assignment','reference','read'])assert(kinds.includes(role),'HDL '+role);
    await seek(map,.65,.53,{hover:true});await page.locator('.map-peek').waitFor();
    assert.equal(await ev('SF.appActions.codeState().host.selectionEnd-SF.appActions.codeState().host.selectionStart'),8);
    await shot('map-hdl');
    await seek(map,.4,.42);
    await wait(220);
    assert(Math.abs(await ev('SF.appActions.codeState().host.editor.topLine()')-884)<50);
    const pre=await ev('SF.overview.stats()');
    await page.mouse.wheel(0,920);await wait(140);
    assert(await ev('SF.appActions.codeState().host.editor.topLine()')>889);
    const box=await map.boundingBox();
    await page.mouse.move(box.x+9,box.y+box.height*.45);
    await page.mouse.down();await page.mouse.move(box.x+9,box.y+box.height*.79,{steps:14});await page.mouse.up();
    await wait(160);
    assert(await ev('SF.appActions.codeState().host.editor.topLine()')>1500);
    assert.equal((await ev('SF.overview.stats()')).paint,pre.paint,'scroll must not repaint body');
    await seek(map,.45,.42,{button:'right'});
    await page.locator('[data-ctx-id="rail-mark"]:visible').first().click();await until('code','bookmark');
    for(const name of ['structure','chars','blocks']){
      await seek(map,.45,.42,{button:'right'});
      await page.locator('[data-ctx-id="map-'+name+'"]:visible').first().click();
      await wait(120);
      assert.equal(await rail('code').getAttribute('data-style'),name);
      assert(await map.evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x>0)));
    }
    await grip.press('ArrowLeft');
    assert((await state('code')).width>32);
    await grip.dblclick();await wait(100);
    const option=async id=>{
      await page.locator('#menubar .mb-btn').getByText('视图',{exact:true}).first().click();
      await page.locator('[data-item="'+id+'"]:visible').first().click();
      await wait(60);
    };
    await option('map-visible');
    assert.equal((await state('code')).width,0);
    assert((await state('code')).ruler>0);
    await option('map-visible');await option('map-ruler');
    assert.equal((await state('code')).ruler,0);
    await option('map-ruler');
    if(!native){
      const widths=[];
      for(const n of [1500,1100,837,655]){
        await resize(n);widths.push(await rail('code').evaluate(x=>[x.parentNode.clientWidth,parseFloat(x.style.getPropertyValue('--map-code'))]));
      }
      for(const [w,v] of widths)assert.equal(v,w>=1000?100:w>=700?64:w>=450?32:0);
      await resize(width);console.log('Responsive widths',widths);
    }
    await ev('SF.appActions.codeState().host.focus()');
    await page.keyboard.press('Control+f');await page.locator('.find-input:visible').first().fill('adc_data');
    await until('code','search');await page.keyboard.press('Escape');
    console.log('PASS Minimap source, preview, drag, wheel, scale, styles, search, markers',kinds);
    for(const [file,symbol] of [['control.py','def'],['api.cpp','function'],['Check.mk','target']]){
      await ready(file);assert(await tree.locator('[data-symbol='+symbol+']').count(),file);
    }
    await open('design.md');await ev('SF.appActions.setView("split")');
    await page.waitForFunction(()=>SF.overview.visible().filter(r=>r.visible&&r.count>10).length===2);
    await page.waitForFunction(()=>SF.documentIndex.active().index?.done);
    await wait(390);
    await tree.locator('[data-md-outline=blocks]').click();assert(await tree.locator('[data-symbol=fence]').count());
    await tree.locator('[data-md-outline=headings]').click();
    await shot('map-markdown');
    const before=await state('preview');
    await rail('source').locator('.map-grip').press('ArrowLeft');
    assert.equal((await state('preview')).width,before.width);
    await seek(rail('preview').locator('.map-code'),.52,.78);
    await wait(200);
    assert(await ev('document.getElementById("preview-pane").scrollTop')>100);
    const previewTop=await rail('preview').evaluate(x=>x.getBoundingClientRect().top-x.parentNode.parentNode.getBoundingClientRect().top);
    assert(Math.abs(previewTop)<3,'sticky minimap '+previewTop);
    await ev('SF.appActions.setView("wysiwyg")');await wait(350);
    await rail('rendered').waitFor();
    await tree.locator('[data-md-outline=blocks]').click();
    assert(await tree.locator('[data-symbol=fence]').count());
    await seek(rail('rendered').locator('.map-code'),.63,.53);await wait(380);
    assert(await ev('document.getElementById("workspace").scrollTop')>50);
    await shot('map-render');
    await ev('SF.appActions.setView("source")');await wait(160);await rail('source').waitFor();
    console.log('PASS Markdown source, split, rendered editing, blocks / Python / C++ / Make');
    await ready('lanes.sv');
    await ev('SF.deskPair.document(SF.appActions.documentTabs().find(t=>t.path.endsWith("/design.md")).path)');
    await rail('comparison').waitFor();await wait(160);
    const oldLine=await ev('SF.appActions.codeState().host.editor.topLine()');
    const other=rail('comparison');
    await seek(other,.55,.76);await wait(210);
    assert(await ev('document.querySelector(".pair-source").scrollTop')>800);
    assert(Math.abs(await ev('SF.appActions.codeState().host.editor.topLine()')-oldLine)<1.5);
    await shot('map-pair');
    await ev('SF.deskPair.close()');await wait(120);
    assert(!(await ev('SF.overview.visible().find(r=>r.name==="comparison")')));
    console.log('PASS independent comparison, navigation and cleanup');
    const start=Date.now();
    await page.evaluate(()=>{
      const job={id:'task01',owner:SF.appActions.getWorkspaceRoot(),target:'sim'};
      SF.runLog.filter('');
      const records=Array.from({length:50000},(_,i)=>{
        if(i===128)return 'UVM_ERROR lane 3 at 150 ns';
        if(i===19020)return 'Warning: lane 7 delayed';
        if(i===20010)return 'UVM_ERROR : 0';
        if(i%3===1)return 'scoreboard  lane '+i%8+'  data=0x'+i.toString(16).padStart(4,'0')+'  expected=0x'+i.toString(16).padStart(4,'0')+'  PASS';
        if(i%3===2)return '  ACK   @ '+i*10+' ns';
        return 'monitor: accepted transfer #'+i;
      });
      SF.runLog.write(job,'stdout',records.join('\n')+'\n');
      SF.runLog.write({...job,id:'task02',target:'lint'},'stderr','%Error: unexpected value\n');
      SF.verification.showResults(2);
    });
    await page.waitForFunction(()=>SF.overview.visible().find(r=>r.name==='log'&&r.visible&&r.count>=50001));
    const log=rail('log');await until('log','error');await until('log','warning');
    console.log('Log indexing to usable marker',Date.now()-start,'ms for 50k lines');
    const alarms=(await state('log')).markers.filter(m=>m.kind==='error');
    assert.equal(alarms.length,2);
    const target=alarms[0];
    const ruler=await log.locator('.map-ruler').boundingBox();
    await page.mouse.click(ruler.x+ruler.width*.85,ruler.y+target.y+1.5);
    await wait(120);
    assert((await page.locator('.run-stream .is-active').first().innerText()).includes('UVM_ERROR lane'));
    await page.locator('.run-console input[type=search]').fill('accepted transfer #1234');
    await until('log','search');await page.locator('.run-console input[type=search]').press('Enter');
    await wait(140);
    assert((await page.locator('.run-stream .is-active').first().innerText()).includes('#1234'));
    const pos=await page.locator('.run-stream').evaluate(l=>l.scrollTop);
    await ev('SF.runLog.write({id:"task01"},"stdout","added line\\n");SF.verification.changed()');await wait(180);
    assert.equal(await page.locator('.run-stream').evaluate(l=>l.scrollTop),pos);
    assert(await page.locator('.run-stream .run-chunk').count()<150);
    await ev('SF.dock._api().getPanel("lab-verification").group.api.setSize({height:330})');await wait(320);
    await shot('map-log');
    await page.locator('.run-log-filter').selectOption('task02');await wait(100);
    assert.equal((await state('log')).count,1);
    assert(await page.locator('.run-chunk[data-source=stderr]').count());
    console.log('PASS Log virtual list, task filter, navigation, no lost place on append');
    if(!native){
      const reads=await ev('window.__reads');
      for(const name of ['lanes.sv','design.md'])
        assert.equal(reads.filter(f=>f.endsWith('/'+name)).length,1,'extra file read for '+name);
      console.log('PASS single source fetch',reads.length);
    }else{
      await ev('SF.dock.closePanel("lab-verification")');await wait(200);
      await open('Board.pdf');
      await page.waitForFunction(()=>SF.appActions.mapContext().pdf?.getDocument()?.numPages===4);
      await tree.locator('[data-sheet=pages]').click();
      await tree.locator('[data-symbol=page]').nth(2).click();
      await page.waitForFunction(()=>SF.appActions.mapContext().pdf?.getPage()===3);
      assert.equal(await rail('code').count(),0);
      await tree.locator('[data-sheet=labels]').click();
      await page.waitForFunction(()=>!document.querySelector('#sheet-scan').disabled);
      await tree.locator('#sheet-scan').click();
      await tree.locator('.sheet-jump').first().waitFor({timeout:16000});
      await tree.locator('.sheet-jump').first().click();
      await shot('map-pdf');
      await tree.locator('[data-sheet=bookmarks]').click();
      assert(!await tree.locator('#sheet-panel').isVisible());
      await tree.locator('[data-sheet=pages]').click();
      assert.equal(await tree.locator('[data-symbol=page]').count(),4);
      console.log('PASS native PDF page 3, scan, schematic jump and bookmarks');
    }
  }catch(e){
    console.log(await ev('({visible:SF.overview?.visible().map(x=>({...x,markers:x.markers.slice(0,6)})),index:SF.documentIndex?.stats(),type:SF.appActions?.mapContext()?.kind,files:document.getElementById("files-panel")?.innerText?.slice(0,380)})').catch(()=>null));
    await shot('map-error');throw e;
  }
};
