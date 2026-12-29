'use strict';
// Use the real chat UI with a synthetic desktop bridge, no model or network.
const assert=require('node:assert/strict');
const sample="# ADC 验证\n## 时序表\n[回到标题](#adc-验证)\n\n> [!NOTE]\n> **采样**有 _时序_ 约束。\n\n- [x] `adc_data[1]` 已确认\n- [ ] 尚未通过\n  - 子项 **bold**\n\n| 信号 | 数学 |\n|:--|--:|\n| EN | $a_1+b^2$ |\n\n令 $a_0=b^2$，并核对 \\(V_{DD} = 3.3\\,V\\)。\n\n$$\n\\frac{x_a}{\\sqrt{2}}\n$$\n\n~~~sv\nalways_ff @(posedge clk) $display(\"$a_1$\");\n~~~\n\n脚注[^clk] 和外部[说明](https://example.org/)\n\n[^clk]: **CLOCK** 在时钟有效时采样。\n\n![采样点](https://img.invalid/example.png)\n",chart="## 数据路径\n\n~~~mermaid\nflowchart LR\n   adc[ADC] --> F[FIFO] --> csr[CSR]\n~~~\n\n~~~wavedrom\n{signal:[{name:'clk', wave:'p....'},{name:'valid', wave:'01.0.'}]}\n~~~\n\n~~~regmap\n{\"name\":\"ADC\",\"base\":\"0x1000\",\"registers\":[{\"name\":\"CAP_CTRL\",\"offset\":\"0x04\",\"access\":\"RW\",\"fields\":[{\"bits\":\"0\",\"name\":\"ENABLE\"}]}]}\n~~~";
module.exports=async({page,ev,wait,shot,native=false})=>{
  page.setDefaultTimeout(7500);
  const log=page.locator('#agent-log'),input=page.locator('#agent-input');
  const assistant=log.locator('.agent-msg.assistant').last();
  const external=[];
  page.on('request',r=>{if(/^https?:/.test(r.url())&&!['localhost','tauri.localhost','ipc.localhost','asset.localhost'].includes(new URL(r.url()).host))external.push(r.url())});
  try{
    await page.evaluate(native=>{
      if(native)window.__mdAgent=event=>window.__TAURI__.event.emit('agent-event',event.payload);
      window.mdCalls=[];window.answers=[];window.mdOpened=[];window.copied=[];
      const invoke=SF.api.invoke;
      SF.api.invoke=async(cmd,params)=>{
        if(cmd==='agent_config_get')return {modelId:'Atlas',baseUrl:'http://localhost:5678/v1'};
        if(!native&&cmd==='agent_tool_scope')return {workspace:SF.appActions.getWorkspaceRoot(),scope:'mock',model:'Test',service:'Offline fixture'};
        if(!native&&cmd==='agent_start')return true;
        if(cmd==='agent_prompt'){
          if(!native&&params.runId){window.mockTools=params;return {kind:'started'}}
          window.request=params;mdCalls.push(params);
          return new Promise(resolve=>{window.answer=resolve});
        }
        if(cmd==='agent_stop')return true;
        if(cmd==='agent_chat_history'){
          if(params.query.op==='page')return {items:answers,canContinue:true};
          return [{id:'test-atlas',title:'Atlas log',turns:answers.length,updatedAt:Date.now()}];
        }
        return invoke(cmd,params);
      };
      SF.api.openUrl=async url=>mdOpened.push(url);
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>copied.push(s)}});
      SF.agent.open();
    },native);
    await input.waitFor();
    const send=async q=>{
      await input.fill(q);await ev('window.request=null');await page.locator('#agent-send').click();
      await page.waitForFunction(()=>window.request?.chat?.requestId);
    };
    const push=async s=>page.evaluate(text=>window.__mdAgent({payload:{type:'delta',text,sessionId:request.sessionId,requestId:request.chat.requestId}}),s);
    const end=async (text,partial=false)=>{
      await page.evaluate(({text,partial})=>{
        if(!partial)answers.push({question:request.chat.question,answer:text});
        answer({kind:partial?'partial':'chat',warning:'测试中断',text,saved:!partial,history:answers.length});
      },{text,partial});
      await page.waitForFunction(()=>!document.querySelector('#agent-log .streaming'));
    };
    await send('请检查 **时序** 和 `sample`。');
    const first='## 数据接口\n\n**时序**与 $$x^2$$\n\n';
    await push(first);await assistant.locator('h2').waitFor();
    await page.evaluate(()=>window.fixedNode=document.querySelector('.chat-stream h2'));
    await push('~~~sv\nassign out = ');await wait(170);await push('a & b;\n~~~\n');
    await assistant.locator('pre code').waitFor();
    assert(await ev('fixedNode.isConnected'));
    assert(await assistant.locator('.katex').count());await shot('chat-stream');
    await end(sample);
    assert.equal(await log.locator('.agent-msg.user strong').first().textContent(),'时序');
    for(const sel of ['.chat-content h1','[data-notice=note]','table th','code.language-sv .tok-kw','.chat-notes strong','.chat-image-load','a[data-chat-link]'])assert(await assistant.locator(sel).count(),sel);
    assert.equal(await assistant.locator('.chat-task:disabled').count(),2);
    assert.equal(await assistant.locator('.chat-math math').count(),4);
    const src=assistant.locator('.chat-content pre code');assert((await src.textContent()).includes('$display'));
    await assistant.locator('.chat-code-head .chat-copy').click();
    assert((await ev('copied.at(-1)')).includes('$a_1$'));
    await assistant.locator('.chat-actions .chat-copy').click();
    assert.equal(await ev('copied.at(-1)'),sample);
    await assistant.locator('.chat-actions .chat-toggle').click();
    assert.equal(await assistant.locator('.chat-raw').textContent(),sample);
    await assistant.locator('.chat-actions .chat-toggle').click();
    await ev('document.querySelector("#agent-log").scrollTop=0');await shot('chat-answer');
    await assistant.locator('table').first().evaluate(n=>n.scrollIntoView({block:'start'}));await wait(240);await shot('chat-formulas');
    await assistant.locator('.chat-note-ref button').click();await shot('chat-notes');
    assert.deepEqual(external,[]);
    await assistant.locator('a[href="#"]').click();
    assert(await assistant.locator('h1').evaluate(h=>h.ownerDocument.activeElement===h),'relative link stays in this answer');
    const confirm=page.locator('dialog.chat-confirm[open]'),link=assistant.locator('a[href^="https:"]').first();
    await link.click();assert.equal(await confirm.locator('code').textContent(),'https://example.org/');
    await confirm.getByText('取消',{exact:true}).click();await wait(95);
    assert.equal(await ev('mdOpened.length'),0);
    await assistant.locator('.chat-image-load').first().click();await confirm.waitFor();await page.keyboard.press('Escape');
    assert.deepEqual(external,[]);
    await link.click();await confirm.locator('.wb-accent').click();await wait(100);
    assert.deepEqual(await ev('mdOpened'),['https://example.org/']);
    await send('显示波形与数据路径');
    await end(chart);
    const charts=assistant.locator('.chat-diagram');
    await charts.first().scrollIntoViewIfNeeded();
    await charts.first().locator('img').waitFor({timeout:20000});
    await charts.nth(1).scrollIntoViewIfNeeded();
    await charts.nth(1).locator('img').waitFor({timeout:20000});
    assert((await charts.nth(2).innerText()).includes('CAP_CTRL'));
    await shot('chat-diagrams');
    await assistant.locator('.chat-code-head .chat-toggle').first().click();
    assert((await assistant.locator('pre:visible').first().innerText()).includes('flowchart'));
    await send('检查无效图表');
    await end('~~~wavedrom\n{signal:INVALID}\n~~~\n\n~~~mermaid\nnot_a_chart\n~~~');
    for(const figure of await assistant.locator('.chat-diagram').all()){
      await figure.scrollIntoViewIfNeeded();
      await figure.locator('.chat-chart-status').filter({hasText:'已保留源码'}).waitFor({timeout:23000});
    }
    assert.equal(await assistant.locator('pre:visible').count(),2);
    await assistant.locator('.chat-copy').first().click();
    assert.equal(await ev('copied.at(-1)'),'{signal:INVALID}');
    console.log('PASS message-local anchor and malformed diagram source recovery');
    await send('部分输出');
    await end('### 未完\n\n~~~python\nprint(42)',true);
    assert(await assistant.locator('h3').count()&&await assistant.locator('code.language-python').count());
    assert(await assistant.locator('.ai-retry').isVisible());
    await send('停止');
    await push('**保留已收到的回答**');await wait(140);
    await page.locator('.agent-stop:visible,#agent-stop:visible').first().click();
    await assistant.locator('.ai-retry').waitFor();
    assert(await assistant.locator('strong').count());
    assert.equal(external.length,0);
    await page.locator('#agent-sessions-open').click();
    await page.locator('.agent-session-item .agent-btn.primary').first().click();
    await log.locator('.ai-saved .chat-math math').first().waitFor({state:'attached'});
    assert.equal(await log.locator('.ai-saved .chat-math math').count(),4);
    assert.equal(await log.locator('.agent-msg.user strong').first().textContent(),'时序');
    assert.equal(await log.locator('.ai-interrupted').count(),0);
    assert.equal(await log.locator('.chat-code .chat-register').count(),1);
    console.log('PASS history uses the same renderer for questions and answers');
    // Browser fixture only. No native tool process, active model or saved grants.
    if(!native){
      assert.equal(await ev('location.origin'),'http://localhost');
      await page.locator('#ai-mode-tools').click();
      await page.locator('#ai-grant-tools').click();
      await page.waitForFunction(()=>document.querySelector('#ai-mode-tools')?.getAttribute('aria-pressed')==='true');
      await input.fill('在离线样例中检查 **时序**。');await page.locator('#agent-send').click();
      await page.waitForFunction(()=>window.mockTools?.runId);
      await page.evaluate(text=>{
        const {runId,sessionId}=mockTools;
        const data={message:{id:'only-once',content:[{type:'text',text}]}};
        for(let i=0;i<2;i++)window.__mdAgent({payload:{type:'event',runId,sessionId,event:{type:'assistant/message',data}}});
        window.__mdAgent({payload:{type:'status',runId,sessionId,status:'idle'}});
      },sample);
      assert.equal(await log.locator('.chat-content h1').count(),1);
      assert.equal(await assistant.locator('.chat-math math').count(),4);
      assert.equal(await assistant.locator('.chat-code-head .chat-copy').count(),1);
      assert.deepEqual(external,[]);
      console.log('PASS synthetic workspace assistant response uses the same Markdown exactly once');
    }
    console.log('PASS real AI chat, streaming, preserved blocks, math, GFM, HDL, clipboard, remote image consent, anchors, diagrams, interrupted and stopped answers');
  }catch(e){
    console.log('debug',await log.evaluate(n=>[n.innerText.slice(-410),[...n.querySelectorAll('.chat-diagram')].map(d=>d.textContent.slice(0,130))]));
    await shot('chat-problem');throw e;
  }
};
