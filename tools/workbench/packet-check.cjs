'use strict';
// No traffic leaves localhost. A browser fixture exercises the capture
// bridge. With WebView2, the PCIe receiver is a real ephemeral UDP socket.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
module.exports=async({page,ev,wait,native=false,output})=>{
  page.setDefaultTimeout(12000);
  const dir=output||'.tmp-workbench/results/dual-ui';
  const shot=async(node,name)=>{await wait(180);await node.screenshot({path:path.resolve(dir,'packet-'+name+'.png'),scale:'css'});};
  const dlg=page.locator('dialog.lab-modal[open]').last();
  const ok=async()=>{await dlg.locator('footer .wb-accent').click();await dlg.waitFor({state:'hidden'});};
  const expect=fn=>page.waitForFunction(fn,null,{timeout:7500});
  const panel=async id=>{
    await page.evaluate(name=>{SF.workbench.open(name)},id);await wait(200);
    await page.evaluate(name=>{if(!SF.dock.panelState(name)?.maximized)SF.dock.toggleGroupMax(name)},id);
    await wait(180);return page.locator('#wb-view-'+id);
  };
  const cleanup=async id=>page.evaluate(async name=>{
    for(const s of SF.deviceHub.sessions(name))await s.dispose();
    if(SF.dock.panelState(name)?.maximized)SF.dock.toggleGroupMax(name);
  },id);
  await ev("SF.workspaceReady");await ev("SF.layoutStudio.apply('links');true");
  const net=await panel('lab-network');
  if(native){
    const real=await page.evaluate(async()=>{
      const c=await SF.deviceHub.request('','captureInterfaces');
      return {version:c.filterVersion,n:c.interfaces.length,layer:c.builtinLayer,permission:c.builtinError||'no preflight error'};
    });
    assert.equal(real.version,2);console.log('System enumeration only',JSON.stringify(real));
  }

  // Only this private test page sees the fixture. Never open a real NIC.
  const supplied=process.env.DW_LOOPBACK_PCAPNG;
  const fixture=supplied?fs.readFileSync(supplied).toString('base64'):'';
  await page.evaluate(({fixture,native})=>{
    const api=SF.api,invoke=api.invoke,hub=SF.deviceHub;
    const ip=SF.wire.unhex('45 00 00 1E 00 00 00 00 40 11 7C CD 7F000001 7F000001 1234 ABCD 000A 0000 BEEF');
    const packet=SF.captureFile.join([Uint8Array.of(2,0,0,0),ip]);
    const wire=fixture?hub.decode(fixture):SF.captureFile.join([...SF.captureFile.write([
      {time:1500000040n,source:'Fixture loopback',bytes:packet,link:0}
    ])]);
    window.packetFixture={restore(){api.invoke=invoke;},armed:false,filterOnly:false,queue:[],calls:0};
    const state=window.packetFixture;
    api.invoke=async(cmd,args)=>{
      if(cmd!=='device_request')return invoke.call(api,cmd,args);
      const {op,session,options}=args.payload;
      if(op==='captureInterfaces')return {driver:'内置',filterVersion:2,builtinLayer:'ipv4',interfaces:[
        ['builtin:1:192.0.2.12','内置 · Ethernet0 · 192.0.2.12'],
        ['npcap:Loopback','Npcap · 本机回环 · 127.0.0.1 / ::1']
      ]};
      if(op==='open'&&options.kind==='capture'){
        state.calls++;state.capture=session;state.config=options;state.armed=false;
        return {kind:'capture',layer:'loopback',driver:fixture?'Linux 回环记录':'测试数据',filter:options.capturePort?'udp port '+options.capturePort:''};
      }
      if(session===state.capture&&op==='read'){
        if(state.config.capturePort)return {items:[],captureStats:{observed:19,filtered:19}};
        if(state.armed)return {items:[]};state.armed=true;
        return {items:[wire.subarray(0,13),wire.subarray(13)].map(bytes=>({kind:'rx',data:hub.encode(bytes)}))};
      }
      if(session===state.capture&&op==='close'){state.capture='';return;}
      if(!native){
        if(op==='interfaces')return [];
        if(op==='open'&&options.kind==='udp'&&options.bind==='127.0.0.1:0')return {kind:'udp',local:'127.0.0.1:49123'};
        if(op==='read')return {items:state.queue.splice(0)};
        if(op==='close')return;
        throw Error('Unexpected lab operation '+op);
      }
      return invoke.call(api,cmd,args);
    };
  },{fixture,native});
  try{
    const fresh=async()=>{
      await net.locator('.io-choice[data-kind=capture]').click();
      await dlg.locator('.device-interfaces label').first().click();
      const grant=dlg.locator('input[aria-label^="已获授权"]');
      assert(!await grant.isChecked());return grant;
    };
    const grant=await fresh();
    const filter=dlg.locator('[aria-label="采集协议"]'),port=dlg.locator('.io-capture-options input[type=number]');
    assert.equal(await filter.inputValue(),'all');assert.equal(await port.inputValue(),'');
    await dlg.locator('footer .wb-accent').click();assert.equal(await ev('packetFixture.calls'),0);
    await dlg.locator('.io-capture-options summary').click();
    await grant.check();await port.fill('9000');assert(!(await grant.isChecked()));
    await port.fill('');await grant.check();
    await ok();
    await net.locator('.io-line').first().waitFor();
    const config=await ev('packetFixture.config');
    assert.deepEqual(config.interfaces,['npcap:Loopback']);assert.equal(config.capturePort,0);
    assert.equal(config.captureAllPorts,true);assert.equal(config.consent,true);
    if(fixture){
      const packets=await ev("SF.devicePanels.active('lab-network').items.map(i=>[i.label,i.summary,SF.wire.hex(i.bytes)])");
      assert(packets.some(x=>x[0].includes('UDP')&&x[2].endsWith('44 57 2D 54 45 53 54 2D 50 41 43 4B 45 54')));
      assert(packets.some(x=>x[0].includes('TCP')&&x[2].endsWith('44 57 2D 54 43 50 2D 50 41 59 4C 4F 41 44')));
      const counts=await ev("(()=>{const s=SF.devicePanels.active('lab-network');return [s.rxCount,s.txCount,s.unknownCount]})()");
      assert(counts[0]>0&&counts[1]===counts[0]&&!counts[2]&&counts[0]+counts[1]===packets.length);
      const direction=net.locator('select[aria-label="收发方向"]');
      for(const mode of ['rx','tx','']){
        await direction.selectOption(mode);
        await page.waitForFunction(([mode,count])=>{
          const s=SF.devicePanels.active('lab-network');
          return !s.scanning&&s.matches.length===count&&(!mode||s.matches.every(i=>s.items[i].direction===mode));
        },[mode,mode?counts[0]:packets.length]);
      }
      console.log('PASS Linux guest capture → PCAPNG → packet rows',packets.length,'RX/TX',counts[0],counts[1]);
    }else{
      assert.equal(await ev("SF.devicePanels.active('lab-network').unknownCount"),1);
      assert.match(await net.locator('.io-captured').textContent(),/已捕获 1 包/);
      const cells=await net.locator('.io-line').first().locator(':scope > *').allTextContents();
      assert.deepEqual(cells.slice(3,5),['127.0.0.1','127.0.0.1']);
      assert.match(cells[7],/4660.*43981/);
    }
    await shot(net,'network');
    await ev("SF.devicePanels.active('lab-network').dispose()");
    await fresh();await dlg.locator('.io-capture-options summary').click();
    await filter.selectOption('udp');await port.fill('50001');await grant.check();await ok();
    await net.locator('.io-blank').getByText(/已过滤 19 包/).waitFor();
    await net.getByRole('button',{name:'停止抓包'}).click();
    await expect(()=>!SF.devicePanels.active('lab-network')?.streaming);
    console.log('PASS default visible traffic, consent reset, delivered vs filtered, stop');
    await cleanup('lab-network');

    const pcie=await panel('lab-pcie');
    await shot(pcie,'sources');
    const tlp='400000011234560F40000008DEADBEEF',ack='00000ABC';
    await pcie.locator('[data-kind=stream]').click();
    await dlg.locator('[aria-label="监听端口"]').fill('0');
    await dlg.locator('[aria-label^="每个 UDP"]').selectOption('json');
    await dlg.locator('input[type=checkbox]:visible').check();
    await ok();
    const bound=await ev("SF.devicePanels.active('lab-pcie').endpoint.local");assert.match(bound,/^127\.0\.0\.1:\d+$/);
    const payloads=[{protocol:'tlp',channel:'dma',hex:tlp},{protocol:'tlp',direction:'rx',time:'120',hex:tlp},
      {protocol:'dllp',direction:'tx',time:'140',hex:ack}].map(v=>JSON.stringify(v));
    async function deliver(frames){
      if(native){
        const socket=require('node:dgram').createSocket('udp4');
        try{
          for(const data of frames)await new Promise((resolve,reject)=>socket.send(Buffer.from(data),Number(bound.split(':')[1]),'127.0.0.1',err=>err?reject(err):resolve()));
        }finally{socket.close();}
      }else await page.evaluate(rows=>{for(const data of rows)packetFixture.queue.push({kind:'rx',time:'1970',data:btoa(data),peer:'127.0.0.1'});},frames);
    }
    await deliver(payloads.slice(1));
    await expect(()=>SF.devicePanels.active('lab-pcie')?.raw.length===2);
    await pcie.locator('.io-line').first().click();await wait(130);
    assert.match(await pcie.locator('.io-fields').textContent(),/0x40000008/i);
    assert.deepEqual(await pcie.locator('.io-line time').allTextContents(),['0','20']);
    assert.deepEqual(await ev("(()=>{const s=SF.devicePanels.active('lab-pcie');return [s.rxCount,s.txCount,s.writable,s.raw.map(r=>String(r.time)),s.inspect(1).fields.sequence]})()"),[1,1,false,['120','140'],2748]);
    await shot(pcie,'telemetry');
    await deliver(payloads.slice(0,1));
    await expect(()=>SF.devicePanels.active('lab-pcie').message.includes('忽略 1'));
    assert.equal(await ev("SF.devicePanels.active('lab-pcie').raw.length"),2);
    console.log('PASS',native?'Windows localhost UDP':'injected UDP fixture','→ TLP MWr 0x40000008 + DLLP ACK 2748, DMA rejected');
    await ev("SF.devicePanels.active('lab-pcie').dispose()");
    await pcie.locator('[data-kind=link]').click();
    const choice=dlg.locator('[aria-label="连接类型"]');
    assert.equal(await choice.inputValue(),'link');
    if(native){
      const exe=cp.execFileSync('python',['-c','import sys;print(sys.executable)'],{encoding:'utf8'}).trim();
      await dlg.locator('[aria-label="适配器可执行文件"]').fill(exe);
      await dlg.locator('[aria-label^="命令行参数"]').fill(JSON.stringify(['-I','-B',path.resolve('sdk/devices/pcie_adapter.py')]));
      await dlg.getByRole('button',{name:'刷新设备',exact:true}).click();
      await dlg.locator('[aria-label="接收设备与通道"]').selectOption('simulation-analyzer');await ok();
      await expect(()=>SF.devicePanels.active('lab-pcie')?.raw.length===2);
      assert.deepEqual(await ev("SF.devicePanels.active('lab-pcie').endpoint.capabilities"),['tlp','dllp']);
      assert.equal(await ev("SF.devicePanels.active('lab-pcie').writable"),false);
      console.log('PASS vendor IPC contract with virtual SDK analyzer, no DMA or generator privileges');
    }else await dlg.locator('footer').getByText('取消',{exact:true}).click();
    const candidates=await page.evaluate(()=>{
      const sample=SF.pcie.virtual('analyzer').info;
      return SF.pcie.checkedList({protocol:sample.protocol,devices:[
        {...sample,device:'dma',capabilities:['dmaRead']},{...sample,device:'tlp',capabilities:['tlp']}]},'analyzer',true).map(x=>x.candidate);
    });
    assert.deepEqual(candidates,[false,true]);await cleanup('lab-pcie');
  }finally{await page.evaluate(()=>{packetFixture.restore();delete window.packetFixture;});}
};
