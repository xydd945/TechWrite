'use strict';
// Synthetic Atlas workspace only. No model connection, user project or API key.
const assert=require('node:assert/strict');
module.exports=async({page,ev,shot,wait,native=false})=>{
  page.setDefaultTimeout(7000);
  async function save(file,needle){
    const root=await ev('SF.appActions.getWorkspaceRoot()');
    const read=native?()=>require('node:fs').readFileSync(require('node:path').join(root,file),'utf8'):
      ()=>page.evaluate(p=>SF.api.readDoc(p),root+'/'+file);
    await page.keyboard.press('Control+s');
    for(let i=0;i<35;i++){
      const saved=await read();
      if(saved.includes(needle))return saved.replace(/\r\n/g,'\n');
      await wait(140);
    }
    throw Error('Save did not reach '+file);
  }
  await ev('SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot()+"/Blocks.md")');
  await ev('SF.appActions.setView("wysiwyg")');
  const blocks=page.locator('#doc pre');
  await blocks.nth(1).waitFor();
  async function caret(index,offset){
    await page.evaluate(([index,offset])=>{
      const doc=document.getElementById('doc'),code=doc.querySelectorAll('pre code')[index];
      doc.focus();
      const walker=document.createTreeWalker(code,NodeFilter.SHOW_TEXT);
      for(let n=walker.nextNode();n;n=walker.nextNode()){
        if(offset<=n.length){getSelection().setBaseAndExtent(n,offset,n,offset);return}
        offset-=n.length;
      }
      throw Error('missing code offset');
    },[index,offset]);
  }
  const state=()=>ev('(()=>{const sel=getSelection(),t=sel.anchorNode,e=t?.nodeType===1?t:t?.parentElement;return {inCode:!!e?.closest("pre"),tag:e?.tagName,doc:!!e?.closest("#doc"),index:[...document.querySelectorAll("#doc pre")].indexOf(e?.closest("pre"))}})()');
  const before=await blocks.allTextContents();
  try{
    await wait(160);
    const rect=await blocks.nth(1).boundingBox();
    await page.mouse.click(rect.x+42,rect.y+rect.height+22);
    assert.equal((await state()).tag,'P','click below a terminal block');
    await caret(1,10);await page.keyboard.press('Control+Enter');await wait(110);
    const outside=await state();console.log('Ctrl+Enter at middle',outside);
    assert(outside.doc&&!outside.inCode&&outside.tag==='P','focus must enter a normal paragraph after final code');
    await page.keyboard.insertText('测试结束，继续输入正文。');await wait(150);
    assert.deepEqual(await blocks.allTextContents(),before);
    assert.equal(await blocks.nth(1).evaluate(p=>p.nextElementSibling?.textContent),'测试结束，继续输入正文。');
    await shot('markdown-exit');
    await page.keyboard.press('Control+z');await wait(170);
    assert(!(await ev('document.getElementById("doc").textContent.includes("测试结束")')));
    await page.keyboard.press('Control+y');await wait(170);
    assert(await ev('document.getElementById("doc").textContent.includes("测试结束")'));
    await caret(0,4);await page.keyboard.press('ArrowDown');
    assert.equal((await state()).tag,'P');
    await caret(1,13);await page.keyboard.press('ArrowDown');
    assert((await state()).inCode,'down from middle of block must stay inside');
    await caret(1,before[1].length-2);await page.keyboard.press('ArrowDown');
    assert.equal((await state()).tag,'P');
    await caret(1,4);await page.keyboard.press('Escape');assert(!(await state()).inCode);
    await caret(1,7);await wait(240);
    await shot('markdown-button');
    await page.locator('.md-code-exit:visible').click();
    assert.equal((await state()).tag,'P');await page.keyboard.insertText('按钮续写');
    assert.deepEqual(await blocks.allTextContents(),before);
    await caret(1,10);await page.keyboard.press('Control+Shift+Enter');
    assert.equal((await state()).tag,'P');
    await page.keyboard.insertText('另一段说明');await wait(130);
    await ev('SF.appActions.setView("source")');await wait(230);
    const source=await ev('SF.appActions.mapContext().source.value');
    assert(source.indexOf('另一段说明')<source.indexOf('always_ff'));
    assert(source.includes(before[1])&&source.indexOf('按钮续写')>source.indexOf('end'));
    assert(!source.includes('md-code-exit')&&!source.includes('续写正文 ↵'));
    await ev('SF.appActions.setView("wysiwyg")');await wait(230);
    await caret(1,before[1].indexOf('sample;')+7);await page.keyboard.press('Enter');
    assert((await state()).inCode,'Enter should stay inside code');
    await page.keyboard.insertText('next <= data;');await page.keyboard.press('Control+Enter');
    await ev('SF.appActions.setView("source")');await wait(150);
    const after=await ev('SF.appActions.mapContext().source.value');
    assert(after.includes('    data <= sample;\n    next <= data;\nend'),JSON.stringify(after));
    console.log('PASS rendered fences, keyboard, exit button, undo/redo, source round trip and indentation');
    await ev('SF.appActions.setView("wysiwyg")');
    await blocks.nth(1).waitFor();
    await caret(1,1);
    const composing=await ev('(()=>{const n=document.getElementById("doc");const e=new KeyboardEvent("keydown",{bubbles:true,cancelable:true,isComposing:true,key:"Enter",ctrlKey:true});return n.dispatchEvent(e)})()');
    assert(composing&&(await state()).inCode,'IME confirmation must never leave code');
    await caret(1,0);
    const pasted='// 保留缩进\n\tif (a < b) y = "<flag>";\n';
    await page.evaluate(s=>{
      const dt=new DataTransfer();dt.setData('text/plain',s);dt.setData('text/html','<i>not pasted</i>');
      document.querySelector('#doc').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));
    },pasted);
    await ev('SF.appActions.setView("source")');await wait(170);
    const withPaste=await ev('SF.appActions.mapContext().source.value');
    assert(withPaste.includes(pasted),JSON.stringify(withPaste));
    assert(!withPaste.includes('not pasted'));
    await ev('SF.appActions.setView("wysiwyg")');await wait(160);
    await page.evaluate(()=>{
      const doc=document.getElementById('doc'),p=[...doc.querySelectorAll('p')].at(-1);
      doc.focus();getSelection().collapse(p,p.childNodes.length);
    });
    await page.keyboard.press('Enter');await page.keyboard.insertText('~~~python');await page.keyboard.press('Enter');
    await wait(130);console.log('New fence',await state());
    assert.equal(await blocks.count(),3);assert((await state()).inCode);
    await page.keyboard.insertText('def check():');await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');await page.keyboard.insertText('return 7');
    await page.keyboard.press('Control+Enter');await page.keyboard.insertText('新的正文');
    await ev('SF.appActions.setView("source")');await wait(160);
    const last=await ev('SF.appActions.mapContext().source.value');
    assert(last.includes('python\ndef check():\n    return 7\n'),JSON.stringify(last));
    assert(last.includes('新的正文')&&last.indexOf('新的正文')>last.lastIndexOf('\x60\x60\x60'));
    assert.equal(await save('Blocks.md','新的正文'),last);
    console.log('PASS '+(native?'on-disk':'in-memory')+' Markdown matches the source editor');
    console.log('PASS composition, pasted plain text, new fenced block and prose');

    await ev('SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot()+"/Boundary.md")');
    await ev('SF.appActions.setView("wysiwyg")');await wait(180);
    await blocks.nth(1).waitFor();
    assert.equal(await blocks.count(),2);
    const inFirst=()=>page.evaluate(()=>{
      const doc=document.getElementById('doc'),pre=doc.querySelector('pre');
      doc.focus();getSelection().collapse(pre.querySelector('code')||pre,0);
    });
    await inFirst();await page.keyboard.press('ArrowUp');
    assert.equal((await state()).tag,'P');
    await page.keyboard.insertText('开头说明');
    await inFirst();await page.keyboard.press('Control+Enter');
    await inFirst();await page.keyboard.press('Control+Enter');
    assert.equal((await state()).tag,'P');
    await page.keyboard.insertText('中间说明');
    assert.equal(await ev('document.querySelectorAll("#doc pre + p").length'),1);
    await caret(1,7);await page.keyboard.press('ArrowRight');
    assert.equal((await state()).tag,'P');
    await page.keyboard.insertText('收尾说明');
    const expected='开头说明\n\n~~~makefile\n\n~~~\n\n中间说明\n\n~~~sh\necho ok\n~~~\n\n收尾说明';
    assert.equal((await save('Boundary.md','收尾说明')).replaceAll('\x60\x60\x60','~~~').trim(),expected);
    await ev('SF.appActions.setView("source")');await wait(160);
    const saved=await ev('SF.appActions.mapContext().source.value');
    assert.equal(saved.replaceAll('\x60\x60\x60','~~~').trim(),expected);
    console.log('PASS first, empty, adjacent and last fenced blocks with text inserted on both sides');

    await ev('SF.appActions.setView("wysiwyg")');
    await blocks.nth(1).waitFor();await wait(180);
    await caret(1,4);await page.keyboard.press('Control+Enter');
    await page.keyboard.type('/code');
    await page.locator('#slash-items .slash-item').filter({hasText:'代码块'}).first().click();
    await blocks.nth(2).waitFor();
    assert.equal((await state()).index,2,'the inserted sample receives focus, not the earliest fence');
    await page.keyboard.insertText('assign ready = 1;');await page.keyboard.press('Control+Enter');
    await page.keyboard.insertText('插入后继续正文');
    const added=await save('Boundary.md','插入后继续正文');
    assert(added.includes('assign ready = 1;')&&added.indexOf('插入后继续正文')>added.lastIndexOf('\x60\x60\x60'));
    assert(added.includes('收尾说明')&&!added.includes('/code'));
    console.log('PASS slash insertion in a document with existing code, focus and continuation');

    await ev('SF.applyTheme("workbench-light")');
    await ev('SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot()+"/LongBlock.md")');
    await ev('SF.appActions.setView("wysiwyg")');
    await blocks.first().waitFor();await wait(240);
    const contents=await blocks.first().textContent();
    assert(contents.includes('assign data_2047'));
    await caret(0,contents.indexOf('data_1024'));
    await page.keyboard.press('ArrowUp');assert((await state()).inCode);
    await page.keyboard.press('ArrowDown');assert((await state()).inCode);
    await page.keyboard.press('Control+Enter');
    assert.equal((await state()).tag,'P');
    await page.keyboard.insertText('长代码块之后的说明');await wait(270);
    const visible=await blocks.first().evaluate(pre=>{
      const p=pre.nextElementSibling.getBoundingClientRect(),v=pre.closest('#workspace').getBoundingClientRect();
      return p.bottom<=v.bottom+1&&p.top>=v.top-1;
    });
    assert(visible,'exit brings the caret into view, even far down a long code sample');
    await shot('markdown-long-light');
    const long=await save('LongBlock.md','长代码块之后的说明');
    assert.equal(long.replaceAll('\x60\x60\x60','~~~').trim(),module.exports.longBlock+'\n\n长代码块之后的说明');
    assert.equal(await page.getByText('协作数据未写入',{exact:false}).count(),0);
    console.log('PASS 2048-line SV block, auto-scroll to new text, exact save and light theme');
  }catch(err){
    console.log('failure context',await state(),(await blocks.allTextContents()).map(s=>s.slice(-140)));
    await shot('markdown-problem');throw err;
  }
};
module.exports.longBlock='~~~sv\n'+Array.from({length:2048},(_,i)=>'assign data_'+i+' = enable & in_'+i+';').join('\n')+'\n~~~';
module.exports.boundary='~~~makefile\n\n~~~\n\n~~~sh\necho ok\n~~~';
module.exports.fixture='# Capture\n\n准备测试。\n\n~~~sv\nwire keep;\n~~~\n\n第一段说明。\n\n~~~sv\nalways_ff @(posedge clk) begin\n    data <= sample;\nend\n~~~';
