'use strict';
// Catalogue browsing must be offline. Only synthetic source files are staged;
// they exercise the importer, never a character renderer.
const assert=require('node:assert/strict'),fs=require('node:fs');
const JSZip=require('../../ui/vendor/drawio/js/jszip/jszip.min.js');
module.exports=async({page,ev,shot})=>{
  page.setDefaultTimeout(12000);
  const library=page.locator('dialog[aria-label="精灵模型库"]'),ball=page.locator('#assistant-ball:is([data-style=lumi],[data-style=core])');
  const batch=page.locator('dialog[aria-label="批量导入本地模型"]');
  const search=library.locator('input[type=search]');
  const remote=[];
  page.on('request',request=>{
    if(/github|unpkg|jsdelivr/.test(request.url()))remote.push(request.url());
  });
  const data=JSON.parse(fs.readFileSync('ui/assets/assistant/imuncle-index.json'));
  const all=data.entries.flatMap(e=>e.files.map(f=>({path:e.folder+'/'+f,version:e.version})));
  assert.equal(all.length,253);
  const scanned=await page.evaluate(async rows=>{
    const files=rows.map(r=>({webkitRelativePath:r.path}));
    return (await SF.assistantModel.scan(files)).roots;
  },all);
  assert.deepEqual(scanned,all.filter(r=>!r.path.endsWith('.settings.json')));
  const open=async()=>{
    await ball.click({button:'right'});
    await page.locator('[data-ctx-id="assistant.catalog"]').click();
    await library.locator('.avatar-index-entry').first().waitFor();
  };
  const zip=new JSZip();
  const manifest={model:'model.moc',textures:['tex.png']};
  for(const [name,file] of [['Alpha','model.json'],['Beta','model.costume.json'],['Gamma','index.json'],['AlphaCopy','also.model.json']]){
    zip.file(name+'/'+file,JSON.stringify(manifest));
    zip.file(name+'/model.moc','moc-test-'+name.replace('Copy',''));
    zip.file(name+'/tex.png',fs.readFileSync('src-tauri/icons/icon.png'));
    zip.file(name+'/ignore.js','throw Error("should not run")');
  }
  zip.file('Invalid/model.json',JSON.stringify({...manifest,model:'../other.moc'}));
  zip.file('Next/Other.model3.json',JSON.stringify({Version:3}));
  const input={name:'private-fixtures.zip',mimeType:'application/zip',buffer:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})};
  async function run(expected){
    await library.getByText('批量导入…',{exact:true}).click();
    await batch.locator('input[type=file][accept=".zip"]').setInputFiles(input);
    await batch.locator('.avatar-pick').first().waitFor();
    assert.equal(await batch.locator('.avatar-pick').count(),6);
    assert((await batch.innerText()).includes('1 份 Cubism 3'));
    await batch.getByText('全不选',{exact:true}).click();
    assert(await batch.locator('.wb-accent').isDisabled());
    await batch.getByText('全选',{exact:true}).click();
    await batch.locator('.wb-accent').click();
    await batch.getByText(expected,{exact:false}).waitFor();
    assert((await batch.innerText()).includes('上级目录'));
    await batch.locator('footer button').filter({hasText:'取消'}).click();
  }
  try{
    await open();
    const rows=library.locator('.avatar-index-entry');
    assert.equal(await rows.count(),190);
    assert((await library.innerText()).includes('253 份候选配置'));
    const version=library.locator('select[aria-label="模型版本"]');
    await version.selectOption('2');assert.equal(await rows.count(),150);
    await search.fill('model.2016.xmas.1.json');assert.equal(await rows.count(),2);
    await rows.first().locator('summary').click();
    await library.locator('.avatar-index-details').first().waitFor();
    await search.fill('');
    await version.selectOption('3');assert.equal(await rows.count(),40);
    assert.equal(await rows.getByText('未匹配',{exact:true}).count(),40);
    await version.selectOption('all');
    await shot('avatar-directory');
    await rows.first().locator('summary').click();await shot('avatar-configurations');
    await run('新增 3 · 已存在 1 · 失败 2');
    await run('新增 0 · 已存在 4 · 失败 2');
    const result=await ev('SF.assistantModel.list()');
    assert.equal(result.active,null);
    assert.equal(result.items.length,3);
    assert(result.items.every(item=>item.pending));
    assert.equal(await page.locator('.dw-live-frame').count(),0);
    assert.equal(await ball.count(),1);
    const cancelled=await page.evaluate(async()=>{
      const controller=new AbortController();
      controller.abort();
      return SF.assistantModel.preload({read(){throw Error('aborted import accessed a file')}},[{version:2}],{signal:controller.signal});
    });
    assert.deepEqual(cancelled,{added:0,skipped:0,errors:[],cancelled:true});
    assert.deepEqual(remote,[]);
    await page.reload();await open();
    await library.getByText('本地模型',{exact:true}).click();
    await library.locator('.avatar-entry').first().waitFor();
    assert.equal(await library.locator('.avatar-entry').count(),3);
    assert.equal(await ball.count(),1);
    console.log('PASS 190 folders, 253 configuration names, offline filtering, batch validation, deduplication, failure isolation and restart');
  }catch(e){await shot('avatar-index-error');throw e}
};
