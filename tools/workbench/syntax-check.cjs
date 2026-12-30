'use strict';
const assert=require('node:assert/strict');
const samples={
  'Counter.sv':'// Clock divider\nmodule Counter(input logic clk, output logic [3:0] count);\n  always_ff @(posedge clk) count <= count + 1;\nendmodule',
  'Counter.py':'# Read a sample\ndef capture(value):\n    if value > 10:\n        return "ready"\n    return "wait"\n',
  'Counter.cpp':'// Counter\nint count(int x) {\n    if (x > 5) return 0;\n    return x+1;\n}\n',
  'Counter.js':'// Counter\nfunction count(x) {\n    if (x > 5) return 0;\n    return x+1;\n}\n',
  'Palette.md':'# Code colors\n\n~~~python\ndef capture(value):\n    return value\n~~~\n\n~~~systemverilog\nmodule Counter(input clk);\nendmodule\n~~~'
};
module.exports=async({page,wait,shot,native=false})=>{
  page.setDefaultTimeout(12000);
  const open=async name=>{
    await page.evaluate(name=>SF.appActions.openDocByPath(SF.appActions.getWorkspaceRoot().replace(/[\\/]+$/,'')+'/'+name),name);
    await wait(380);
  };
  const settings=page.locator('#settings-editor');
  const prefs=async()=>{
    await page.locator('#btn-settings-gear:visible').click();
    await settings.getByRole('button',{name:'语法高亮',exact:true}).click();
    await page.locator('#syntax-schemes:visible').waitFor();
  };
  const choose=id=>settings.locator('#syntax-schemes input[value="'+id+'"]').check();
  async function token(word){
    const matcher=page.locator('#code-source .cm-content span').filter({hasText:new RegExp('^'+word+'$')}).first();
    await matcher.waitFor({state:'attached'});
    return matcher.evaluate(e=>getComputedStyle(e).color);
  }
  const expected=()=>page.evaluate(()=>{
    const probe=document.createElement('span');
    probe.style.color='var(--syntax-keyword)';
    document.body.append(probe);
    const color=getComputedStyle(probe).color;probe.remove();
    return color;
  });
  try{
    await open('Counter.sv');const original=await token('module');
    await page.evaluate(()=>{window.testEditor=document.getElementById('code-source');testEditor.setSelectionRange(2,11)});
    await prefs();
    assert.equal(await settings.locator('#syntax-schemes input').count(),6);
    await choose('iris');assert.notEqual(await token('module'),original);
    for(const lang of ['SystemVerilog','Python','JavaScript','C++','Shell']){
      await page.selectOption('#syntax-sample-lang',lang);
      assert(await page.locator('#syntax-sample span').count()>0);
    }
    await page.selectOption('#syntax-sample-lang','SystemVerilog');
    await shot('syntax-options');
    await page.locator('#settings-cancel').click();assert.equal(await token('module'),original);
    assert(await page.evaluate(()=>document.getElementById('code-source')===testEditor&&testEditor.selectionStart===2&&testEditor.selectionEnd===11));
    await prefs();await choose('ocean');await page.locator('#settings-save').click();
    const color=await expected();
    for(const [name,word] of [['Counter.sv','module'],['Counter.py','def'],['Counter.cpp','return'],['Counter.js','return']]){
      await open(name);assert.equal(await token(word),color,name);
      const source=await page.evaluate(()=>document.getElementById('code-source').value);
      assert.equal(source.trim(),samples[name].trim(),name+' changed');
    }
    assert.equal(await page.evaluate(()=>SF.overviewDraw.palette(document.body).keyword.toLowerCase()),'#87bcff');
    await open('Palette.md');
    const snippets=page.locator('#doc pre :is(.tok-kw,.hljs-keyword)');
    await snippets.first().waitFor();
    const css=await snippets.evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).color));
    assert(css.length>=2&&css.every(v=>v===color),JSON.stringify(css));
    await page.evaluate(()=>SF.applyTheme('workbench-light'));await wait(150);
    const day=await expected();
    assert.notEqual(day,color);assert.equal(await snippets.first().evaluate(el=>getComputedStyle(el).color),day);
    await prefs();await shot('syntax-light');
    await choose('forest');await page.locator('#settings-close').click();
    assert.equal(await expected(),day);
    await page.reload();await page.waitForFunction(()=>window.SF?.dock?.isActive());
    assert.equal(await page.evaluate(()=>SF.syntaxTheme.current()),'ocean');
    await prefs();await choose('auto');await page.locator('#settings-save').click();
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.syntax),undefined);
    console.log('PASS syntax preview, 4 source languages, Markdown code blocks, minimap, theme switch, cancel, persistence and default',native?'desktop':'browser');
  }catch(e){await shot('syntax-error');throw e}
};
module.exports.samples=samples;
