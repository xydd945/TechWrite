'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const boot=require('./lib-ui-boot.js');
const css=file=>fs.readFileSync(path.join(__dirname,'..','ui','css',file+'.css'),'utf8');

async function test(){
  const app=boot({dock:true});
  let reader;
  try{
    const w=app.window;
    assert.ok(await app.waitFor(()=>w.SF?.exporter&&w.SF?.info));
    w.SF.info.show({kind:'笔记',title:'private-content-123',body:'private-body-123',owner:'note'});
    assert.ok(w.document.getElementById('hover-card').textContent.includes('private-content-123'));
    const page=await w.SF.exporter.buildHtml({
      title:'Atlas test',html:'<p>ADC input</p><h2 id="clk">Clock</h2>'+
        '<p><a id="go" href="#clk">See also</a></p>'+
        '<p><span class="term-mark" data-term-tip="LVDS&#10;Test term">LVDS</span></p>',
      annotations:[{id:'a',path:[0],start:0,end:3,quote:'ADC',type:'note',note:'Edge & sample'}],
      docCss:css('doc-theme')+'\n'+css('vscode-themes'),hoverCss:css('hover-info'),inlineImages:false
    });
    assert.ok(!page.includes('private-content-123')&&!page.includes('private-body-123'));
    assert.ok(!page.includes('window.__TAURI__')&&!page.includes('appActions.'));
    const errors=[],log=new VirtualConsole();
    log.on('jsdomError',e=>errors.push(String(e)));
    reader=new JSDOM(page,{url:'https://reader.invalid/guide',pretendToBeVisual:true,runScripts:'dangerously',
      virtualConsole:log,beforeParse(win){
        win.HTMLElement.prototype.scrollIntoView=function(){this.dataset.visited='yes';};
        win.localStorage.setItem('sf-desk-hover-open-delay','0');
      }});
    const view=reader.window,doc=view.document,root=doc.querySelector('#hover-card');
    assert.deepEqual(errors,[]);
    assert.equal(doc.querySelectorAll('#hover-card').length,1);
    async function hover(sel,kind,expected){
      const target=doc.querySelector(sel);
      assert.ok(target,sel);
      target.dispatchEvent(new view.MouseEvent('mouseover',{bubbles:true}));
      await app.sleep(15);
      assert.ok(root.classList.contains('is-open'),sel);
      assert.equal(root.dataset.owner,kind);
      assert.ok(root.textContent.includes(expected),root.textContent);
    }
    await hover('.term-mark','term','Test term');
    doc.getElementById('hover-card-close').click();
    await hover('#go','link','Clock');
    doc.querySelector('#hover-card-actions button').click();
    assert.equal(doc.querySelector('article h2').dataset.visited,'yes');
    await hover('article mark.annot','note','Edge & sample');
    doc.querySelector('#hover-card-actions button').click();
    assert.equal(doc.querySelector('#ann-editor textarea').value,'Edge & sample');
    assert.deepEqual(errors,[]);
    assert.deepEqual(app.errors,[]);
    console.log('Standalone previews: note, internal link, glossary and private-state isolation passed');
  } finally{reader?.window.close();app.window.close();}
}
test().catch(e=>{console.error(e);process.exitCode=1;});
