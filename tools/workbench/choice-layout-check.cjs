'use strict';
// Measure native checkboxes with the real workbench CSS, including wrapped
// interface names and descriptions. No socket, hardware or SSH access.
const assert=require('node:assert/strict');
const path=require('node:path');
module.exports=async({page,ev,wait,native=false,output})=>{
  page.setDefaultTimeout(18000);
  const width=Number(process.env.DW_CHOICE_WIDTH||1500);
  const folder=output||'.tmp-workbench/results/dual-ui';
  await ev('SF.workspaceReady');
  if(!native){
    const theme=process.env.DW_SCHEME==='light'?'workbench-light':'workbench-dark';
    await page.locator('#theme-select').evaluate((s,theme)=>{
      s.value=theme;s.dispatchEvent(new Event('change',{bubbles:true}));
    },theme);
    assert.equal(await ev('document.documentElement.dataset.theme'),theme);
  }
  await page.evaluate(()=>{
    const hub=SF.deviceHub;
    window.choiceIO={original:hub.request,opened:0};
    hub.request=async(_remote,op)=>{
      if(op==='captureInterfaces')return {driver:'内置 PCAP · IPv4 · 需要管理员权限',filterVersion:2,builtinLayer:'ipv4',interfaces:[
        ['builtin:1:192.0.2.10','内置 · Ethernet0 · 192.0.2.10'],
        ['builtin:2:127.0.0.1','内置 · Loopback Pseudo-Interface 1 · 127.0.0.1']
      ]};
      if(op==='ports'||op==='interfaces'||op==='pcieDevices')return [];
      choiceIO.opened++;throw Error('Unexpected device I/O');
    };
    SF.layoutStudio.apply('links');SF.workbench.open('lab-network');
  });
  await wait(240);
  const dlg=page.locator('dialog.lab-modal[open]').last();
  const close=async()=>{await dlg.evaluate(d=>d.close());await wait(60);};
  const screen=async(name)=>{
    const file=path.resolve(folder,name+'.png');
    await dlg.screenshot({path:file,scale:'css'});
  };
  const fail=[],summary={};
  async function inspect(name,minimum=1,root=dlg){
    await root.waitFor();if(root===dlg)await wait(100);
    const data=await root.evaluate(dialog=>{
      const rect=(el)=>el.getBoundingClientRect();
      const results=[];
      for(const f of dialog.querySelectorAll('label>input:is([type=checkbox],[type=radio])')){
        if(!f.getClientRects().length)continue;
        const label=f.parentElement,b=rect(f),r=rect(label);
        const walker=label.ownerDocument.createTreeWalker(label,NodeFilter.SHOW_TEXT);
        let t;while((t=walker.nextNode())&&!t.textContent.trim()){}
        if(!t)continue;
        const range=label.ownerDocument.createRange();range.selectNodeContents(t);
        const first=[...range.getClientRects()].find(m=>m.width>0);
        if(!first)continue;
        const hint=label.querySelector(':scope.lab-field>small');
        results.push({
          name:f.getAttribute('aria-label')?.slice(0,42)||t.textContent.slice(0,35),
          dx:Math.round(first.left-b.right),dy:Math.round((first.top+first.bottom-b.top-b.bottom)/2),
          width:Math.round(b.width),height:Math.round(b.height),wrap:!!(label.scrollWidth>label.clientWidth+2),
          hint:hint&&Math.round(rect(hint).left-first.left),tipBelow:!hint||rect(hint).top>=first.bottom-1,
          described:!hint||!!hint.id&&f.getAttribute('aria-describedby')?.split(/\s+/).includes(hint.id),
          row:Math.round(r.height)
        });
      }
      const body=dialog.querySelector('.lab-body')||dialog;
      return {results,overflow:body.scrollWidth>body.clientWidth+2};
    });
    summary[name]=data.results.length;
    if(data.results.length<minimum)fail.push({name,expected:minimum,got:data.results.length});
    for(const item of data.results){
      if(item.dx<2||item.dx>16||Math.abs(item.dy)>3||item.width<11||item.width>21||
        item.height<11||item.height>21||item.wrap||!item.tipBelow||!item.described||Math.abs(item.hint)>2)fail.push({name,...item});
    }
    if(data.overflow)fail.push({name,overflow:true});
    if(name==='capture')console.log('Network geometry',JSON.stringify(data));
  }
  const run=async(name,expression,n=1)=>{await ev(expression);await inspect(name,n);await close();};
  try{
    await ev("SF.deviceDialogs.connect('lab-network','capture');true");
    const options=dlg.locator('.device-interfaces input');
    await options.first().waitFor();assert.equal(await options.count(),2);
    await inspect('capture',3);
    const label=dlg.locator('.device-interfaces label').first();
    await label.locator('span').click();
    assert(await options.first().isChecked());
    assert(!(await options.last().isChecked()));
    await options.last().focus();await page.keyboard.press('Space');
    assert(await options.last().isChecked());
    const grant=dlg.locator('input[aria-label^="已获授权"]');
    assert(!(await grant.isChecked()));
    await options.last().blur();await page.mouse.move(0,0);
    await screen('capture-after');
    if(!native){
      await dlg.evaluate(d=>{
        const name='内置 · '+('PCIexpressEthernet_'.repeat(6))+' · 192.0.2.11';
        const extra=SF.lab.label(SF.lab.field(name,false,null,{type:'checkbox',disabled:true}),'设备不可用。检查驱动或板卡连接后再刷新。');
        d.querySelector('.device-interfaces').append(extra);
      });
      await page.setViewportSize({width:420,height:740});await wait(130);
      await inspect('narrow interfaces',4);
      assert(await options.last().isDisabled());
      const disabled=await dlg.locator('.device-interfaces label').last().boundingBox();
      await page.mouse.click(disabled.x+30,disabled.y+12);
      assert(!(await options.last().isChecked()));
      assert(!(await grant.isChecked()));
      await screen('capture-after-small');
      await page.setViewportSize({width,height:width<600?740:946});
    }
    await close();
    await run('serial',"SF.deviceDialogs.connect('lab-serial','serial');true");
    await run('PCIe DMA',"SF.pcie.choose('native');true",3);
    await run('PCIe link','SF.pcie.choose();true',3);
    await run('PCIe stream',"SF.pcie.choose('stream');true");
    await run('adapter',"SF.pcie.choose('external');true",2);
    await run('generator','SF.pcie.generate({});true');
    await run('record','SF.deviceArchive.choose({writer:null});true',2);
    await run('queue','SF.hdlWorkflow.configureQueue();true');
    await ev("SF.devicePanels.demo('lab-network').then(()=>null)");
    await run('decode',"SF.deviceDialogs.decode(SF.devicePanels.active('lab-network'));true",4);
    await ev("SF.deviceDialogs.channels(SF.devicePanels.active('lab-network'));true");
    await inspect('channels',6);
    // Check intermediate wrap points too. A removal button alone on a
    // new line makes it ambiguous which sample channel will be removed.
    const misaligned=await dlg.evaluate(d=>{
      const rows=[...d.querySelectorAll('.device-channels>.lab-row')];
      const initial=d.style.width,bad=[];
      try{
        for(let w=288;w<=740;w+=4){
          d.style.width=w+'px';
          for(const row of rows){
            const controls=[...row.querySelectorAll('input[type=checkbox],button')];
            const centers=controls.map(el=>{const r=el.getBoundingClientRect();return r.top+r.height/2;});
            if(controls.length!==4||Math.max(...centers)-Math.min(...centers)>5||row.scrollWidth>row.clientWidth+1)bad.push(w);
          }
        }
      }finally{d.style.width=initial;}
      return bad;
    });
    assert.deepEqual(misaligned,[]);
    await screen('channels');await close();
    await run('sample FFT',"SF.deviceInspector.analyse(SF.devicePanels.active('lab-network'),'fft');true");
    await ev("SF.layoutStudio.apply('wave');SF.scope.open(SF.samples.atlas());true");
    await page.waitForFunction(()=>SF.scope.info().signals.length>0);await wait(350);
    await run('signals','SF.scope.viaMenu();true',1);
    await run('SPI',"SF.protocolSetup.open(null,'spi');true",3);
    await run('AXI-Stream',"SF.protocolSetup.open(null,'axis');true",3);
    await run('FFT','SF.spectralSetup.setup();true',2);
    await ev('SF.waveFormula.configure();true');
    await dlg.evaluate(d=>d.querySelectorAll('details').forEach(n=>n.open=true));
    await inspect('formula',2);await close();
    await run('measure',"SF.measures.create(10n);SF.measures.create(20n);SF.measures.bindDialog('edit');true");
    await run('cache','SF.traceNative.configure()',3);
    await run('avatar','SF.orb.settings();true');
    await run('preset',"SF.layoutStudio.commands().find(x=>x.id==='preset-save').run();true");
    if(native)await run('monitors','SF.screens.manage()');
    else{
      await checkSkills();
      // Use the actual SSH forms, without starting a connection or requesting a password.
      for(const [id,count] of [['remote-dialog',6],['remote-auth-dialog',3]]){
        const dialog=page.locator('#'+id);
        await dialog.evaluate(d=>{d.classList.remove('hidden');d.showModal();});
        await inspect(id,count,dialog);
        await dialog.evaluate(d=>d.close());
      }
    }
    await checkSettings();
    assert.equal(await ev('choiceIO.opened'),0);
    console.log('DPR',await ev('devicePixelRatio'),'theme',await ev('document.documentElement.dataset.theme'),
      'visible checks',JSON.stringify(summary),'count',Object.values(summary).reduce((n,m)=>n+m,0),'issues',fail.length);
    assert.deepEqual(fail,[]);
  }finally{await ev('SF.deviceHub.request=choiceIO.original;delete window.choiceIO');}

  async function checkSettings(){
    if(!native)await page.setViewportSize({width:1440,height:900});
    await page.locator('#btn-settings-gear:visible').click();
    const prefs=page.locator('#settings-editor');
    const sizes=native?[await ev('innerWidth')]:[1440,380];
    for(const w of sizes){
      if(!native)await page.setViewportSize({width:w,height:790});
      for(const tab of ['界面','语法高亮','文件','悬浮提示','知识图谱','寄存器图形','标题编号','X Server（终端 X11）','用户与 Git','能力清单','性能']){
        await prefs.getByRole('button',{name:tab,exact:true}).click();
        if(!native&&tab==='知识图谱')await prefs.locator('#kb-motion-mode').selectOption('still');
        await inspect(w+' '+tab,1,prefs);
        if(w===380&&tab==='用户与 Git'){
          await prefs.screenshot({path:path.resolve(folder,'settings-git-narrow.png'),scale:'css'});
        }
      }
    }
    await prefs.locator('#settings-cancel').click();
  }
  async function checkSkills(){
    const skills=page.locator('dialog.skill-picker[open]');
    await page.evaluate(()=>{
      const api=SF.api,original=api.invoke;
      choiceIO.restoreSkills=()=>{api.invoke=original;};
      api.invoke=(command,args)=>{
        if(command==='skill_git_scan')return Promise.resolve([{name:'long-skill-name-'.repeat(5),path:'demo/skill/SKILL.md',
          revision:'112233445566',description:'Example',body:'Text'}]);
        if(command==='skill_list')return Promise.resolve([]);
        return original.call(api,command,args);
      };
      [...document.querySelectorAll('button')].find(b=>b.textContent==='从 Git 导入').click();
    });
    try{
      await skills.locator('input').first().fill('layout-fixture');
      await skills.getByRole('button',{name:'扫描',exact:true}).click();
      const item=skills.locator('details');
      await item.waitFor();
      await inspect('skill',1,skills);
      await item.locator('strong').click();
      assert.deepEqual(await item.evaluate(d=>[d.open,d.querySelector('input').checked]),[false,true]);
      await item.locator('small').click();
      assert.deepEqual(await item.evaluate(d=>[d.open,d.querySelector('input').checked]),[true,true]);
    }finally{await ev("choiceIO.restoreSkills();document.querySelector('.skill-picker').close()");}
  }
};
