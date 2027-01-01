'use strict';
const assert=require('node:assert/strict');
const cp=require('node:child_process');
const path=require('node:path');

module.exports=async function testInstruments({page,ev,shot,wait,native=false}){
  page.setDefaultTimeout(9000);
  await ev('SF.workspaceReady');
  await ev("SF.layoutStudio.apply('links')");
  const panel=async id=>{
    await page.evaluate(id=>SF.workbench.open(id),id);
    await wait(190);
    await page.evaluate(id=>{if(!SF.dock.panelState(id)?.maximized)SF.dock.toggleGroupMax(id);},id);
    await wait(170);
    return page.locator('#wb-view-'+id);
  };
  const cleanup=async id=>{
    await page.evaluate(async id=>{
      for(const s of SF.deviceHub.sessions(id))await s.dispose();
      if(SF.dock.panelState(id)?.maximized)SF.dock.toggleGroupMax(id);
    },id);
  };
  const expect=async fn=>page.waitForFunction(fn,null,{timeout:5000});
  const confirm=()=>page.locator('.lab-modal[open] footer .wb-accent').click();
  const dialog=page.locator('.lab-modal[open]');
  const network=await panel('lab-network');
  const errors=[];
  page.on('console',msg=>{if(msg.type()==='error'&&msg.text().includes('Device view'))errors.push(msg.text());});
  await network.locator('.io-example').click();
  await network.locator('.io-line').first().waitFor();
  assert.deepEqual(await ev("(()=>{const s=SF.devicePanels.active('lab-network');return [s.rxCount,s.metrics.missing,s.txCount]})()"),[64,1,0]);
  await shot('network');
  await network.locator('input[type=search]').fill('does not match');
  await network.locator('.io-blank').waitFor();
  await network.locator('.io-header button').filter({hasText:'清除筛选'}).click();
  await network.locator('.io-line').first().waitFor();
  await ev("SF.devicePanels.active('lab-network').dispose()");
  if(native){
    await network.getByRole('button',{name:'本机收发自检',exact:true}).click();
    await expect(()=>SF.devicePanels.active('lab-network')?.raw.length===4);
    assert.deepEqual(await ev("SF.devicePanels.active('lab-network').raw.map(r=>[r.transport,r.direction])"),
      [['UDP','rx'],['UDP','tx'],['TCP','rx'],['TCP','tx']]);
    await ev("SF.devicePanels.active('lab-network').dispose()");
  }
  await network.locator('.io-choice[data-kind=udp]').click();
  assert.match(await dialog.textContent(),/回环/);
  if(native){
    await dialog.locator('select[aria-label="绑定地址"] option[value="0.0.0.0"]').waitFor({state:'attached'});
    await confirm();
    await dialog.waitFor({state:'detached'});
    const data=await page.evaluate(async()=>{
      const hub=SF.deviceHub,s=SF.devicePanels.active('lab-network');
      const source=window.txSource=new hub.Session('lab-network','Atlas source',{kind:'udp',bind:'127.0.0.1:0',target:s.endpoint.local});
      await source.connect();
      window.rxSink=s;SF.devicePanels.choose(s);
      for(let i=0;i<15;i++)await source.transmit(Uint8Array.of(0,255,i,3));
      return s.endpoint.local;
    });
    assert.match(data,/^127\.0\.0\.1:[1-9]\d*$/);
    await expect(()=>rxSink.rxCount===15);
    assert.deepEqual(await ev('[rxSink.rxBytes,rxSink.matches.length,rxSink.items[14].bytes[2]]'),[60,15,14]);
    await network.getByText('暂停显示',{exact:true}).click();
    await ev('txSource.transmit(Uint8Array.of(127,42,9))');
    await expect(()=>rxSink.rxCount===16);
    await network.locator('.io-notice').getByText('恢复显示').click();
    await expect(()=>document.querySelectorAll('#wb-view-lab-network .io-line').length>=16);
    await network.locator('.io-line').first().click({button:'right'});
    await page.getByText(/将 127\.0\.0\.1:\d+ 设为发送目标/).last().click();
    await network.locator('.io-submit textarea').fill('80 00 FF');
    if(process.env.DW_OFFICE_PACK==='1'){
      await page.waitForFunction(()=>{
        const avatar=document.getElementById('assistant-ball'),input=document.querySelector('#wb-view-lab-network .io-editor');
        return avatar?.dataset.style==='live2d'&&avatar.getBoundingClientRect().bottom<input.getBoundingClientRect().top;
      },null,{timeout:10000});
    }
    await network.locator('.io-submit button').click();
    try{await expect(()=>txSource.rxCount===1);}
    catch(e){
      console.log('Loopback status',await page.evaluate(()=>[txSource,rxSink].map(s=>({
        state:s.state,error:s.error,kind:s.kind,rx:s.rxCount,tx:s.txCount,raw:s.raw.length,
        endpoint:s.endpoint?.local,latest:s.raw.at(-1)?.peer,message:s.message,epoch:s.runId
      }))));
      throw e;
    }
    assert.equal(await ev('SF.wire.hex(txSource.lastRx.bytes)'),'80 00 FF');
    await shot('udp-loop');
    const tcp=await page.evaluate(async()=>{
      const start=async opts=>{const s=new SF.deviceHub.Session('lab-network','TCP '+opts.kind,opts);await s.connect();return s;};
      window.srv=await start({kind:'server',bind:'127.0.0.1:0'});
      window.tx=await start({kind:'client',target:srv.endpoint.local});
      await tx.transmit(Uint8Array.of(0xAB,0,255));
      SF.devicePanels.choose(srv);return srv.endpoint.local;
    });
    assert.match(tcp,/^127\.0\.0\.1:/);
    await expect(()=>srv.rxBytes===3&&srv.peers.length===1);
    await ev('srv.transmit(Uint8Array.of(3,4,5))');
    await expect(()=>tx.rxBytes===3);
    const stream=await page.evaluate(async()=>{
      const hub=SF.deviceHub;
      const interfaces=await hub.request('','captureInterfaces');
      const id=interfaces.interfaces.find(i=>/^(builtin:).+:127\.0\.0\.1$/.test(i[0]))?.[0];
      if(!id)return 'no supported loopback interface';
      const s=new hub.Session('lab-network','isolated capture',{kind:'capture',captureProtocol:'udp',capturePort:Number(rxSink.endpoint.local.split(':')[1]),interfaces:[id],consent:true});
      try{
        await s.connect();
        await txSource.transmit(Uint8Array.of(0xDE,0xCA,0xFB,0xAD));
        for(let n=0;n<30&&!s.raw.length;n++)await new Promise(r=>setTimeout(r,35));
        return s.error||('loopback capture matches '+s.raw.filter(r=>r.bytes.slice(-4).join(',')==='222,202,251,173').length);
      }catch(err){return String(err);}
      finally{await s.dispose();}
    });
    console.log('UDP and TCP RX/TX, pause, reply: pass. Capture status',stream);
  }else await dialog.getByText('取消',{exact:true}).click();
  await cleanup('lab-network');
  const pcie=await panel('lab-pcie');
  await pcie.locator('.io-choice[data-kind=native]').click();
  if(native){
    await dialog.getByText(/个候选通道/).waitFor();
    const inventory=await ev("SF.deviceHub.request('','pcieDevices').then(rows=>[rows.length,rows.filter(e=>e.candidate).length])");
    console.log('PCI devices / DMA candidates',inventory);
    await shot('pcie-discovery');
  }
  await dialog.getByText('取消',{exact:true}).click();
  await pcie.locator('.io-example').click();
  await expect(()=>SF.devicePanels.active('lab-pcie')?.items.length===2);
  await pcie.locator('.io-line').first().click();
  assert.match(await pcie.locator('.io-fields').textContent(),/0x40000008/i);
  await shot('pcie');
  const values=await ev("(()=>{const s=SF.devicePanels.active('lab-pcie');return [s.rxCount,s.txCount,s.writable,!!s.bridge.can('generate')]})()");
  assert.deepEqual(values,[1,1,false,true]);
  await ev("SF.devicePanels.active('lab-pcie').dispose()");
  if(native){
    await pcie.locator('.io-choice[data-kind=external]').click();
    const python=cp.execFileSync('python',['-c','import sys;print(sys.executable)'],{encoding:'utf8'}).trim();
    await dialog.locator('select[aria-label="设备系列"]').selectOption('xdma');
    await dialog.locator('[aria-label="适配器可执行文件"]').fill(python);
    await dialog.locator('[aria-label^="命令行参数"]').fill(JSON.stringify(['-I','-B',path.resolve('sdk/devices/pcie_adapter.py')]));
    await dialog.getByRole('button',{name:'刷新设备',exact:true}).click();
    const select=dialog.locator('[aria-label="接收设备与通道"]');
    await select.selectOption('simulation-xdma');
    await wait(2450);
    assert.equal(await select.inputValue(),'simulation-xdma');
    await confirm();
    await dialog.waitFor({state:'detached'});
  }else await ev("SF.pcie.create(SF.pcie.virtual('xdma'),'DMA').then(()=>null)");
  await pcie.locator('.io-submit textarea').fill('00 ff 01 80');
  await pcie.locator('.io-submit button').click();
  await expect(()=>SF.devicePanels.active('lab-pcie')?.rxBytes===4);
  assert.deepEqual(await ev("(()=>{const s=SF.devicePanels.active('lab-pcie');return [s.txBytes,SF.wire.hex(s.lastRx.bytes),s.bridge.can('tlp')]})()"),[4,'00 FF 01 80',false]);
  assert.equal(await pcie.locator('.io-monitor').getByText('生成报文').isVisible(),false);
  await cleanup('lab-pcie');
  assert.deepEqual(errors,[]);
  console.log('PASS device rendering, filters, PCIe discovery dialog, TLP, DLLP and DMA loop');
};
