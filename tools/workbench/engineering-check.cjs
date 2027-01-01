'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');

module.exports=async function engineeringCheck({page,ev,shot,wait,native=false,root}){
  page.setDefaultTimeout(9500);
  await ev('SF.workspaceReady');
  const app=page.locator('.eng-hub[open]');
  const active=id=>app.locator('[data-view="'+id+'"].eng-page');
  const tab=async id=>{await app.locator('.eng-tabs [data-view="'+id+'"]').click();await active(id).waitFor();};
  const press=(label,parent=app)=>parent.getByRole('button',{name:label,exact:true}).click();
  const file=(name)=>path.resolve('docs/example/Engineering',name);
  const waitFor=fn=>page.waitForFunction(fn,null,{timeout:7500});
  const log=async()=>console.log('Desk status:',await app.locator('.eng-feedback').textContent({timeout:500}).catch(()=>'-'));
  const testPrompt=async (fn,expected)=>{
    const listener=dialog=>{if(dialog.type()==='confirm'&&dialog.message().includes(expected))dialog.accept();else dialog.dismiss();};
    page.on('dialog',listener);
    try{await fn();}finally{page.off('dialog',listener);}
  };
  try{
    await ev('SF.engineering.open();true');
    await app.locator('.eng-text').waitFor();
    assert.equal(await app.locator('.eng-tabs button').count(),6);
    assert.equal(await app.locator('.eng-list .eng-row').count(),10);
    const verified=await ev('SF.engineering.readCatalog().then(x=>Promise.all(x.map(m=>SF.engineering.loadSkill(m.id).then(r=>r.body.length))))');
    assert(verified.every(n=>n>500));
    await shot('engineering-skills');
    const query=app.locator('input[type=search]');
    await query.fill('ponytail');
    await waitFor(()=>document.querySelector('.eng-title')?.textContent.includes('精简'));
    assert.equal(await app.locator('.eng-list .eng-row').count(),2);
    if(native){
      // Only test in the launcher's isolated profile. No model credentials.
      assert(path.basename(root)==='Atlas'&&/dw-dual-/.test(root));
      await testPrompt(()=>press('加入技能库'),'dw-ponytail');
      await waitFor(()=>document.querySelector('.eng-feedback')?.textContent.includes('已添加'));
      assert(await ev("SF.api.invoke('skill_read',{name:'dw-ponytail'}).then(x=>x.body.includes('DietrichGebert/ponytail'))"));
      await tab('memory');
      const title=app.locator('[aria-label="记忆标题"]'),body=app.locator('[aria-label="记忆正文"]');
      await title.fill('Atlas · 采样时钟');await body.fill('ADC 在上升沿采样，复位低有效。');
      await press('保存到本机');
      await waitFor(()=>document.querySelector('.eng-feedback')?.textContent.includes('已保存在本机'));
      assert.equal(await app.locator('.eng-list button').count(),1);
      await tab('skills');await tab('memory');
      await waitFor(()=>document.querySelector('[aria-label="记忆正文"]')?.value.includes('上升沿'));
      await testPrompt(()=>press('删除'),'删除本工程记忆');
      await waitFor(()=>document.querySelector('.eng-feedback')?.textContent.includes('已删除'));
      assert.equal(await app.locator('.eng-list button').count(),0);
    }
    await tab('links');
    await app.locator('input[type=file]').setInputFiles(file('atlas-graph.json'));
    await app.locator('.eng-list button').first().waitFor();
    await app.locator('.eng-list button').filter({hasText:'u_lane'}).click();
    await press('设为起点');
    await app.locator('.eng-list button').filter({hasText:'irq'}).click();
    await press('追踪到此项');
    await app.getByText(/2 跳/).waitFor();
    assert.match(await app.locator('.eng-trail').textContent(),/sample_valid/);
    await shot('engineering-links');
    if(native){
      const location=await ev("SF.api.invoke('engineering_source',{workspace:SF.appActions.getWorkspaceRoot(),relative:'atlas_top.sv'})");
      assert(location.endsWith('atlas_top.sv'));
      await assert.rejects(()=>ev("SF.api.invoke('engineering_source',{workspace:SF.appActions.getWorkspaceRoot(),relative:'../outside.sv'})"));
    }
    await tab('evidence');
    await app.locator('input[type=file]').setInputFiles(file('atlas-evidence.json'));
    await app.locator('.eng-list button').filter({hasText:'CAP_CTRL'}).click();
    await app.getByText(/待对照寄存器文档确认/).waitFor();
    await app.locator('.eng-neighbours button').first().click();
    await waitFor(()=>document.querySelector('.eng-inspect pre')?.textContent.includes('capture@40000000'));
    await tab('design');
    await app.locator('input[type=file]').first().setInputFiles(file('DESIGN.md'));
    const chips=app.locator('.eng-palette button');
    await chips.first().waitFor();
    for(let i=0;i<3;i++)await chips.nth(i).click();
    await shot('engineering-design');
    await press('预览波形配色');
    const appearance=page.locator('dialog[aria-label="波形外观"][open]');
    await appearance.waitFor();
    assert.equal(await appearance.locator('[aria-label="总线 HEX"]').inputValue(),'#b79aff');
    await press('取消',appearance);
    await tab('tasks');
    const imported=app.locator('input[type=file]');
    await imported.setInputFiles({name:'claw.jsonl',mimeType:'application/json',buffer:Buffer.from('{"type":"session_meta","session_id":"example"}\n{"message":"Atlas ready","usage":{"input_tokens":17}}')});
    await app.locator('.eng-output select').selectOption('1');
    assert.match(await app.locator('.eng-output pre').textContent(),/Atlas ready/);
    await app.locator('[aria-label="记录格式"]').selectOption('orca');
    await imported.setInputFiles({name:'orca.json',mimeType:'application/json',buffer:Buffer.from('{"result":{"agents":[{"name":"Atlas reviewer","state":"idle","orcaSessionId":"orca_session_id:sample"}]}}')});
    await press('设为会话目标');
    assert.equal(await app.locator('[aria-label="Orca 会话"]').inputValue(),'orca_session_id:sample');
    await shot('engineering-tasks');
    if(native&&process.env.DW_TEST_ENGINE_FIXTURES){
      const dir=fs.realpathSync(process.env.DW_TEST_ENGINE_FIXTURES);
      assert(fs.readFileSync(path.join(dir,'.owner'),'utf8')==='DigWriter local tool fixture v1');
      const action=app.locator('select[aria-label="操作"]'),program=app.locator('input[aria-label="可执行文件"]');
      for(const [type,op] of [['claw','claw.status'],['orca','orca.agents'],['graphify','graphify.update'],['rea','rea.tree']]){
        await action.selectOption(op);const exe=path.join(dir,type+'.exe');await program.fill(exe);
        if(type==='rea'){
          fs.writeFileSync(path.join(root,'test.dtb'),'simulation',{flag:'wx'});
          await app.locator('[aria-label="设备树"]').fill('test.dtb');
        }
        await testPrompt(()=>press('检查并运行'),exe);
        await waitFor(()=>document.querySelector('.eng-output pre')?.textContent.includes('integration-fixture')||document.querySelector('.eng-output [data-error=true]'));
        assert.match(await app.locator('.eng-output').textContent(),/integration-fixture/);
      }
      console.log('PASS isolated fixture CLI processes, workspace-bound execution and results');
    }
    await tab('skills');
    await app.locator('[aria-label="筛选技能"]').fill('tdd');
    await waitFor(()=>document.querySelector('.eng-title')?.textContent.includes('测试驱动'));
    await press('用于本轮');
    await app.waitFor({state:'detached'});
    assert.match(await page.locator('#agent-input').inputValue(),/测试驱动/);
    assert.match(await page.locator('#ai-add').textContent(),/1/);
    await page.locator('#ai-inspect').click();
    const preview=page.locator('.ai-preview');
    assert.match(await preview.textContent(),/tokens/);
    const excerpt=page.getByRole('button',{name:'按问题摘录',exact:true});
    await excerpt.click();
    assert.match(await preview.textContent(),/已省略部分原文/);
    await page.getByRole('button',{name:'恢复原文',exact:true}).click();
    assert.doesNotMatch(await preview.textContent(),/已省略部分原文/);
    console.log('PASS 10 pinned skills, one-turn draft without sending, paths, evidence, design tokens, Claw/Orca and preview',native?'with native memory':'browser');
  }catch(err){
    await log();await shot('engineering-error');throw err;
  }
};
