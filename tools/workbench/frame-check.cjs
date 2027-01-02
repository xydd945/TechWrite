'use strict';
// The fixture replaces only driver setup and packet delivery. Never launch a
// driver installer or activate a NIC, even when running in packaged WebView2.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const generate=require('../test-network-frames.js');
module.exports=async({page,ev,wait,native=false,output})=>{
  const dst=output||'.tmp-workbench/results/dual-ui';
  const frames=generate();
  fs.writeFileSync(path.join(dst,'network-frames.pcapng'),frames);
  const net=page.locator('#wb-view-lab-network');
  const dlg=page.locator('dialog.lab-modal[open]').last();
  const shot=async (node,name)=>{await wait(170);await node.screenshot({path:path.join(dst,'frames-'+name+'.png'),scale:'css'});};
  page.setDefaultTimeout(11000);
  await ev('SF.workspaceReady');
  await ev("SF.layoutStudio.apply('links');SF.workbench.open('lab-network');true");await wait(220);
  await ev("if(!SF.dock.panelState('lab-network')?.maximized)SF.dock.toggleGroupMax('lab-network');true");
  if(native){
    const status=await ev("SF.api.invoke('npcap_component',{action:'status'})");
    assert.equal(status.busy,false);
    if(process.env.DW_TEST_NPCAP_PACKAGE&&!status.installed)assert.equal(status.source,'cache');
    console.log('Packaged component status',JSON.stringify(status));
  }
  await page.evaluate(file=>{
    const original=SF.api.invoke,state=window.framesTest={installed:false,attempts:0,start:0,restore(){SF.api.invoke=original;}};
    SF.api.invoke=async(cmd,args)=>{
      if(cmd==='npcap_component'){
        if(args.action==='status')return {source:'cache',busy:false,installed:state.installed};
        if(args.action!=='install')throw Error('Unexpected action');
        state.attempts++;
        if(state.attempts===1)return {result:'cancelled'};
        state.installed=true;return {result:'installed'};
      }
      if(cmd!=='device_request')return original.call(SF.api,cmd,args);
      const {op,options}=args.payload;
      if(op==='captureInterfaces')return {driver:'Windows · 仅 IPv4',builtinLayer:'ipv4',filterVersion:2,
        interfaces:[['builtin:1:192.0.2.1','内置 · Ethernet0 · 192.0.2.1'],
        ...(state.installed?[['npcap:Atlas','Npcap · Atlas FPGA · 未配置 IP'],['npcap:Loopback','Npcap · 本机回环']]:[])]};
      if(op==='open'){
        state.start++;state.config=options;return {kind:'capture',driver:'模拟输入',layer:'ethernet'};
      }
      if(op==='read'){
        if(state.sent)return {items:[]};state.sent=true;
        return {items:[{kind:'rx',data:file}]};
      }
      if(op==='close')return;
      throw Error('Unexpected I/O '+op);
    };
  },Buffer.from(frames).toString('base64'));
  try{
    await net.locator('.io-choice[data-kind=capture]').click();
    const install=dlg.getByRole('button',{name:'安装 Npcap',exact:true});
    await install.waitFor();assert.equal(await ev('framesTest.attempts'),0);
    await shot(dlg,'driver');
    await install.click();await dlg.locator('.io-npcap small').filter({hasText:'已取消'}).waitFor();
    assert.equal(await ev('framesTest.start'),0);await install.click();
    await dlg.locator('.device-interfaces label').filter({hasText:'未配置 IP'}).click();
    assert.equal(await dlg.locator('[aria-label="采集来源"]').inputValue(),'npcap');
    assert(!await install.isVisible());
    assert(!await dlg.locator('details.io-capture-options').evaluate(el=>el.open));
    await shot(dlg,'source');
    await dlg.locator('[aria-label^="已获授权"]').check();
    await dlg.locator('footer .wb-accent').click();await dlg.waitFor({state:'detached'});
    const config=await ev('framesTest.config');
    assert.deepEqual(config.interfaces,['npcap:Atlas']);assert.equal(config.captureProtocol,'all');assert(config.captureAllPorts);
    const session="SF.devicePanels.active('lab-network')";
    await page.waitForFunction(()=>SF.devicePanels.active('lab-network')?.matches.length===11);
    const rows=net.locator('.io-network-table .io-line');
    await rows.first().click();assert.match(await rows.first().innerText(),/0x88b5/i);
    await shot(net,'table');
    const filter=net.locator('input[type=search]');
    const apply=async (text,count)=>{
      await filter.fill(text);await filter.press('Enter');
      await page.waitForFunction(n=>SF.devicePanels.active('lab-network')?.matches.length===n,count);
      await wait(140);
      assert.equal(await ev(session+'.raw.length'),11);
    };
    await apply('vlan.id == 10 && vlan.etype == 0x88b5',1);
    await rows.first().click();assert.equal(await ev(session+'.active'),3);
    await shot(net,'filtered');
    await apply('frame contains de:ad:be:ef',1);assert.deepEqual(await ev(session+'.matches'),[0]);
    await apply('arp || ipv6',2);
    await filter.fill('udp.port ==');await filter.press('Enter');
    assert.equal(await filter.getAttribute('aria-invalid'),'true');assert.equal(await ev(session+'.matches.length'),2);
    await net.getByRole('button',{name:'清除筛选',exact:true}).click();await wait(180);
    assert.equal(await ev(session+'.matches.length'),11);
    await rows.first().click({button:'right'});await page.getByText('只显示 0x88b5',{exact:true}).last().click();
    await page.waitForFunction(()=>SF.devicePanels.active('lab-network').matches.length===1);
    const bytes=await page.evaluate(async()=>SF.deviceHub.encode(new Uint8Array(await (await SF.devicePanels.active('lab-network').exportFile()).arrayBuffer())));
    assert.deepEqual(Buffer.from(bytes,'base64'),Buffer.from(frames));
    if(!native){
      for(const [width,height] of [[1080,770],[760,700],[510,700],[350,700]]){
        await page.setViewportSize({width,height});await wait(160);
        const visible=await rows.first().evaluate(row=>{
          const head=row.closest('.io-main').querySelector('.io-net-head');
          return [...row.children].map((el,i)=>[el.offsetWidth,Math.abs(el.offsetLeft-head.children[i].offsetLeft)]);
        });
        assert(visible[5][0]>10);assert(visible.filter(r=>r[0]>0).every(v=>v[1]<4),JSON.stringify(visible));
      }
    }
    console.log('PASS install UI cancellation/retry (simulated), driver selection, all 11 records, display filters, menu action, PCAPNG byte equivalence');
  }finally{
    await ev("SF.devicePanels.active('lab-network')?.dispose()");
    await ev('framesTest.restore();delete window.framesTest');
  }
};
