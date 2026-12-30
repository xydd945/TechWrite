'use strict';
const assert=require('node:assert/strict');
const library=[
  '// module fake(input logic bad); endmodule',
  'module ctrl #(parameter integer ID = 2) (input logic ctrl_clk, output logic ctrl_done);',
  '    assign ctrl_done = ctrl_clk;',
  'endmodule',
  '',
  'module stream_lane #(',
  '    parameter int WIDTH = 16,',
  '    parameter int ADDRESS = $clog2(WIDTH)',
  ') (',
  '    input  logic             clk, rst_n,',
  '    input  logic             enable,',
  '    input  logic [WIDTH-1:0] data_i,',
  '    output logic [WIDTH-1:0] data_o,',
  '    output logic             valid_o',
  ');',
  '    localparam int N = 0;',
  '    assign data_o = data_i;',
  '    assign valid_o = enable;',
  'endmodule : stream_lane',
  '',
  'module wrapper;',
  '    logic clk, rst_n, enable, valid_o;',
  '    logic [15:0] data_i, data_o;',
  '    ',
  'endmodule'
].join('\n');
const top='module system_top;\n    logic clk, rst_n, enable, valid_o, ctrl_clk, ctrl_done;\n    logic [11:0] rx_data, data_o;\n    \nendmodule';
const files={'rtl_instance_demo.sv':require('node:fs').readFileSync(require.resolve('../../docs/example/rtl-instance/rtl_instance_demo.sv'),'utf8').replace(/\r\n/g,'\n'),'ip_lib.sv':library,'system_top.sv':top,
  'bus.vhd':'entity bus_adapter is generic (SIZE: positive := 8); port (a, b : in bit; c : out bit); end bus_adapter;',
  'broken.sv':'// module fake;\npackage helpers; endpackage',
  'many.sv':'module big_io (input logic '+Array.from({length:3000},(_,i)=>'io_'+i).join(', ')+'); endmodule'};
module.exports=async({page,wait,shot,ev,native=false})=>{
  page.setDefaultTimeout(6500);
  const dlg=page.locator('.ri-dialog[open]'),preview=dlg.locator('.ri-code'),apply=dlg.locator('footer button').last();
  const file=n=>page.locator('#file-tree .tree-row[data-path$="'+n+'"]').first();
  const open=async(name,line,col=1)=>{
    await page.evaluate(async({name,line,col})=>{
      await SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/'+name);
      SF.appActions.codeState().editor.goto(line,col);
    },{name,line,col});
    await wait(240);
  };
  const editor=()=>ev('SF.appActions.codeState().value');
  const cmd=page.locator('[data-ctx-id="code.rtl-instance"]:visible').first();
  const fromFile=async name=>{
    await file(name).click({button:'right'});
    await cmd.click();await dlg.waitFor();await preview.waitFor();await wait(170);
  };
  const until=async text=>page.waitForFunction(text=>document.querySelector('.ri-dialog[open] .ri-code')?.textContent.includes(text),text,{timeout:5000});
  const at=i=>dlg.locator('.ri-module[data-unit="'+i+'"]');
  const value=name=>dlg.locator('input[data-formal="'+name+'"]');
  const close=async()=>{await page.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});await wait(100)};
  const input=dlg.locator('input[aria-label="实例名"]');
  try{
    await open('system_top.sv',4,5);
    const before=await editor();
    assert.equal(before.trimEnd(),top);
    await fromFile('ip_lib.sv');
    assert.equal(await dlg.locator('.ri-module').count(),3);
    assert.match(await at(1).textContent(),/stream_laneL6/);
    await at(1).click();await until('u_stream_lane');
    assert.equal(await value('WIDTH').inputValue(),'16');
    assert.equal(await value('ADDRESS').inputValue(),'');
    assert.doesNotMatch(await preview.textContent(),/ctrl_clk|\.N\b|ctrl_done/);
    await input.fill('u_rx');await value('WIDTH').fill('12');await value('data_i').fill('rx_data');
    await until('rx_data');
    const prefix=dlg.locator('[aria-label="连接前缀"]');
    await prefix.fill('tb_');await until('tb_rst_n');
    assert.equal(await value('data_i').inputValue(),'rx_data');
    await dlg.locator('[aria-label="参数映射"]').selectOption('inherit');
    assert.equal(await value('WIDTH').inputValue(),'12');
    await prefix.fill('');await wait(160);
    await dlg.locator('[aria-label="参数映射"]').selectOption('literal');await wait(160);
    await shot('rtl-instance');
    assert(await apply.isEnabled());
    await at(0).click();await until('u_ctrl');
    await at(1).click();await until('rx_data');assert.equal(await input.inputValue(),'u_rx');
    await dlg.getByRole('button',{name:'多选',exact:true}).click();
    await at(0).click();await until('u_ctrl');
    assert.match(await preview.textContent(),/u_rx/);
    await shot('rtl-batch');
    const code=await preview.textContent();
    await apply.click();await dlg.waitFor({state:'hidden'});await wait(250);
    const output=await editor();
    assert(output.includes('    '+code.replace(/\n/g,'\n    ')));
    assert.equal(await ev('SF.appActions.activeDocument().endsWith("system_top.sv")'),true);
    await page.keyboard.press('Control+z');await wait(250);assert.equal(await editor(),before);
    console.log('PASS file → three modules, independent overrides, batch insertion into original tab, one-step undo');
    await open('ip_lib.sv',24,5);
    await page.locator('#code-source .cm-content .cm-line').nth(23).click({button:'right',position:{x:24,y:10}});
    await cmd.click();await until('u_wrapper');
    assert(await apply.isDisabled(),'no direct self instantiation');
    await at(1).click();await until('u_stream_lane');
    assert(await apply.isEnabled());
    await input.fill('module');await wait(180);
    assert(await apply.isDisabled());assert(await dlg.locator('.ri-copy').isDisabled());
    await input.fill('u_pipe');await until('u_pipe');await close();
    assert.equal((await editor()).trimEnd(),library);
    console.log('PASS editor context, correct cursor unit, different same-file module, invalid names, cancellation');
    // File outline and per-tab entries resolve the clicked source, keeping
    // the insertion target and caret. In-memory edits must win over disk.
    assert(await ev("SF.workbench.palette().some(item=>item.id==='workbench.editor.code.rtl-instance')"));
    const outline=page.locator('.outline-symbol[data-rtl-unit="stream_lane"]:visible').first();
    if(!await outline.isVisible()){
      const panel=page.locator('#nav-outline-list:visible,#nav-outline .lab-scroll:visible,.outline-symbol:visible').first();
      if(await panel.count())await panel.evaluate(n=>(n.closest('.lab-scroll')||n).scrollTop=10);
    }
    await outline.click({button:'right'});await cmd.click();await until('u_stream_lane');
    assert.equal(await at(1).getAttribute('aria-pressed'),'true');await close();
    await page.evaluate(()=>{
      const state=SF.appActions.codeState(),at=state.value.indexOf('stream_lane');
      state.host.setRangeText('edited_lane',at,at+'stream_lane'.length,'end');
      state.host.dispatchEvent(new CustomEvent('input',{bubbles:true,detail:{from:at}}));
    });
    await wait(200);
    await open('system_top.sv',4,5);
    const members=page.locator('.desk-members .tab[data-path$="ip_lib.sv"]:visible');
    await members.first().click({button:'right'});
    await page.locator('[data-ctx-id="tab.rtl-instance"]:visible').first().click();
    await at(1).click();await until('u_edited_lane');
    await ev("window.savedCopy=SF.appActions.copyText;SF.appActions.copyText=t=>{window.copySample=t}");
    await dlg.locator('.ri-copy').click();
    assert.equal(await ev('window.copySample'),await preview.textContent());
    await ev("SF.appActions.copyText=window.savedCopy");
    await dlg.locator('.ri-file').click();
    const picker=page.locator('dialog.ri-picker[open]');
    await picker.locator('input[type=search]').fill('system_top.sv');
    await wait(120);await picker.locator('.ri-file-entry').first().click();
    await until('u_system_top');assert(await apply.isDisabled());
    await close();
    assert.equal((await editor()).trimEnd(),top);
    console.log('PASS outline selection, inactive RTL tab, latest buffer, copy text and source picker');
    if(!native){
      // A synthetic remote file; no host or operating-system clipboard is used.
      await page.evaluate(async lib=>{
        const r={sessionId:'rtl-test',connected:true,host:'rtl.invalid',label:'Lab',user:'guest',
          port:22,fingerprint:'fixture',cwd:'/rtl',home:'/rtl'};
        window.rtlReads=[];
        SF.remote.sessionInfo=()=>r;
        SF.api.sshListDir=async()=>[{name:'remote_lib.sv',size:lib.length,mtime:3,isDir:false}];
        SF.api.sshReadFile=async(id,path)=>{rtlReads.push([id,path]);return {content:lib}};
        await SF.remoteWorkspace.mount(r,r.cwd);
      },library);
      await fromFile('remote_lib.sv');await at(1).click();await until('u_stream_lane');
      assert.deepEqual(await ev('rtlReads'),[['rtl-test','/rtl/remote_lib.sv']]);
      await ev('document.getElementById("code-source").editor.goto(2,1)');
      await apply.click();await wait(200);
      assert.match(await dlg.locator('[role=alert]').textContent(),/已改变/);
      await close();assert.equal((await editor()).trimEnd(),top);
      await ev('SF.remoteWorkspace.localOnly()');await wait(230);
      console.log('PASS remote menu, single-source read, stale destination guard');
    }
    await fromFile('bus.vhd');await until('entity work.bus_adapter');
    assert(await apply.isDisabled());assert(await dlg.locator('.ri-copy').isEnabled());await close();
    await fromFile('many.sv');await until('io_2999');
    assert(await dlg.locator('.ri-binding').count()<45);
    await dlg.locator('[aria-label="查找端口或参数"]').fill('io_2999');
    await wait(140);
    assert.equal(await dlg.locator('.ri-binding').count(),1);
    await value('io_2999').fill('clk');await until('(clk)');await close();
    console.log('PASS VHDL copy-only in SV target, 3000 ports, virtual rows and filtering');
    const demo=files['rtl_instance_demo.sv'],marker='// INSERT_INSTANCES';
    await open('rtl_instance_demo.sv',demo.slice(0,demo.indexOf(marker)).split('\n').length);
    const handle=await page.evaluate(marker=>{
      const state=SF.appActions.codeState(),from=state.value.indexOf(marker);
      state.editor.focus();state.editor.reveal(from,from+marker.length);return from;
    },marker);
    await wait(200);
    const point=await page.evaluate(at=>{
      const r=SF.appActions.codeState().editor.coordsAtPos(at+5);return {x:r.left,y:(r.top+r.bottom)/2};
    },handle);
    await page.mouse.click(point.x,point.y,{button:'right'});await cmd.click();await until('u_rtl_instance_demo');
    assert.equal(await at(2).getAttribute('aria-pressed'),'true');assert(await apply.isDisabled());
    assert.equal(await apply.textContent(),'替换选区');
    await at(0).click();await until('u_request_stage');
    await dlg.getByRole('button',{name:'多选',exact:true}).click();
    await at(1).click();await until('u_sample_latch');
    await dlg.locator('[aria-label="标注端口类型"]').check();
    await until('// input logic');await shot('rtl-multi-module');
    const demoCode=await preview.textContent();
    assert.doesNotMatch(demoCode,/u_rtl_instance_demo/);
    await apply.click();await dlg.waitFor({state:'hidden'});await wait(200);
    assert.equal((await editor()).trimEnd(),demo.replace(marker,demoCode.replace(/\n/g,'\n    ')).trimEnd());
    await page.keyboard.press('Control+z');await wait(220);
    assert.equal((await editor()).trimEnd(),demo.trimEnd());
    console.log('PASS packaged sample from selected text → two instances in same file → one undo');
    await file('broken.sv').click({button:'right'});await cmd.click();
    await dlg.locator('.ri-status:visible').waitFor();
    await page.waitForFunction(()=>document.querySelector('.ri-status')?.textContent.includes('没有找到'));
    assert(await dlg.locator('.ri-copy').isDisabled());await close();
    if(!native){
      const stats=await page.evaluate(async()=>{
        const ports='input logic clk, input logic [23:0] d, output logic [23:0] q';
        const body=Array.from({length:100},(_,i)=>'    wire [23:0] value_'+i+' = d + '+i+';').join('\n');
        const text=Array.from({length:1200},(_,i)=>'module lane_'+i+'('+ports+');\n'+body+'\nassign q=d;\nendmodule').join('\n');
        const start=performance.now(),intervals=[];let last=start;
        await SF.rtlInstance.open({name:'generated.sv',text});
        while(!document.querySelector('.ri-dialog[open] .ri-code')?.textContent.includes('u_lane_0')){
          if(performance.now()-start>25000)throw Error('Large module list timeout');
          await new Promise(r=>requestAnimationFrame(r));
          const time=performance.now();intervals.push(time-last);last=time;
        }
        return {chars:text.length,ms:Math.round(last-start),frames:intervals.length,
          maxGap:Math.round(Math.max(...intervals)),rows:document.querySelectorAll('.ri-module').length};
      });
      console.log('Large RTL',stats);
      assert(stats.rows<40&&stats.frames>1);
      await dlg.locator('input[aria-label="筛选模块"]').fill('lane_1199');await at(1199).click();await until('u_lane_1199');
      assert.doesNotMatch(await preview.textContent(),/u_lane_0\b/);
      await close();
      await page.evaluate(async text=>{
        SF.hdl.addSource('fixture_ip.sv',text);
        SF.workbench.open('lab-design');
        await SF.hdlDesign.analyze('',undefined,true);
      },library);
      const node=page.locator('#rtl-tree .rtl-node[data-rtl-unit="stream_lane"]').first();
      await node.click({button:'right',timeout:12000});await cmd.click();await until('u_stream_lane');
      assert.equal(await at(1).getAttribute('aria-pressed'),'true');await close();
      console.log('PASS design structure selected the second declaration via its definition, not file order');
    }
  }catch(e){
    console.log(await ev('({current:SF.appActions.activeDocument(),dialog:document.querySelector(".ri-dialog")?.textContent.slice(0,500),menu:[...document.querySelectorAll(".ctx-item")].map(i=>i.dataset.ctxId),jobs:SF.jobs.list(true).slice(-2).map(j=>[j.title,j.state])})'));
    await shot('rtl-instance-failure');throw e;
  }
};
module.exports.files=files;
