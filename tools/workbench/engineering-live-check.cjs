'use strict';
// Optional integration with real, explicitly supplied local CLIs. Never read
// the user's project, send a prompt or open another application on their host.
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
module.exports=async({native,root,page,ev,shot})=>{
  assert(native&&/dw-dual-/.test(root)&&path.basename(root)==='Atlas');
  const env=process.env;
  const app=page.locator('.eng-hub[open]');
  const press=name=>app.getByRole('button',{name,exact:true}).click();
  const run=async(action,program)=>{
    assert(path.isAbsolute(program)&&fs.existsSync(program));
    await ev("SF.engineering.open('tasks');true");
    await app.locator('select[aria-label="操作"]').selectOption(action);
    const choice=app.locator('input[aria-label="可执行文件"]');
    if(env.DW_VERIFY_LOCAL_HELPERS==='1'){
      await press('检测本机');
      await page.waitForFunction(value=>document.querySelector('.eng-hub [aria-label="可执行文件"]')?.value.toLowerCase()===value.toLowerCase(),program);
    }else await choice.fill(program);
    if(action==='rea.tree'){
      if(program.endsWith('.mjs')){
        const runtime=app.locator('input[aria-label="Node.js 程序"]');
        if(env.DW_VERIFY_LOCAL_HELPERS==='1')assert.equal((await runtime.inputValue()).toLowerCase(),process.execPath.toLowerCase());
        else await runtime.fill(process.execPath);
      }
      await app.locator('input[aria-label="设备树"]').fill('board.dtb');
    }
    const confirm=dlg=>{if(dlg.type()==='confirm'&&dlg.message().includes(program)&&dlg.message().includes(root))dlg.accept();else dlg.dismiss();};
    page.on('dialog',confirm);
    try{await press('检查并运行');}finally{page.off('dialog',confirm);}
    await page.waitForFunction(action=>{const q=SF.engineering.state().jobs[0];return q?.action===action&&!q.running;},action,{timeout:70000});
    const status=await ev("(()=>{const q=SF.engineering.state().jobs[0];return {state:q.state,ms:q.ms,error:q.error?.slice(0,190)}})()");
    console.log(action,status);
    assert.equal(status.state,'已完成');
  };
  page.setDefaultTimeout(12000);
  if(env.DW_LIVE_GRAPHIFY){
    fs.writeFileSync(path.join(root,'trace.py'),'def count(words):\n    return sum(valid(word) for word in words)\n\ndef valid(word):\n    return word > 0\n',{flag:'wx'});
    await run('graphify.update',env.DW_LIVE_GRAPHIFY);
    assert(fs.existsSync(path.join(root,'graphify-out','graph.json')));
    await press('在代码关系中打开');
    await app.locator('.eng-list button').first().waitFor();
    const stats=await ev("SF.engineering.state().resources.get('links').summary");
    console.log('Live Graphify',stats);
    assert(stats.nodes>=3&&stats.edges>0);
    await shot('engineering-graphify');
    await ev("document.querySelector('.eng-hub[open]')?.close()");
  }
  if(env.DW_LIVE_REA){
    const word=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
    const v=Buffer.from('Atlas-demo\0');
    const tree=Buffer.concat([word(1),word(0),word(3),word(v.length),word(0),v,Buffer.alloc((4-v.length%4)%4),word(2),word(9)]);
    const names=Buffer.from('model\0');
    const header=[0xd00dfeed,56+tree.length+names.length,56,56+tree.length,40,17,16,0,names.length,tree.length];
    fs.writeFileSync(path.join(root,'board.dtb'),Buffer.concat([...header.map(word),Buffer.alloc(16),tree,names]),{flag:'wx'});
    await run('rea.tree',env.DW_LIVE_REA);
    await press('打开分析证据');
    await app.locator('.eng-list button').first().waitFor();
    const text=await app.locator('.eng-inspect pre').textContent();
    assert(text.includes('Atlas-demo')&&text.includes('observed')&&!text.includes('local_path'));
    await ev("document.querySelector('.eng-hub[open]')?.close()");
  }
  if(env.DW_LIVE_CLAW){
    await run('claw.status',env.DW_LIVE_CLAW);
    assert.match(await app.locator('.eng-output pre').textContent(),/binary_provenance|allowed_tools/);
  }
  console.log('PASS real CLI results (only configured entries)');
};
