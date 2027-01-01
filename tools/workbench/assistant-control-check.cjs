'use strict';
// Real desktop + installed DSH, with an isolated project and an in-process
// OpenAI-compatible loopback responder. Never use a real provider or token.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
module.exports=async function({page,ev,wait,shot,native,root}){
  assert(native&&path.basename(root)==='Atlas'&&/dw-dual-/.test(root));
  const dsh=process.env.DW_LOCAL_DSH;assert(dsh&&path.isAbsolute(dsh)&&fs.existsSync(dsh));
  const secret='digwriter-local-test-only';
  const stages=[
    ['catalog',{}],
    ['panel',{panel:'calc',action:'open'}],
    ['inspect',{panel:'calc'}],
    ['write_file',{path:'review.sv',content:'module review;\nendmodule\n'}],
    ['read_file',{path:'review.sv'}],
    ['replace_text',{path:'review.sv',before:'module review;',after:'module reviewed;'}],
    ['open_file',{path:'review.sv',line:1}],
    ['editor',{}]
  ];
  const logs=[],calls=[],responses=[];
  let error='',tools=[],replyCount=0;
  const srv=http.createServer(async(req,res)=>{
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization!=='Bearer '+secret)return res.writeHead(403).end();
    let raw='';for await(const b of req.setEncoding('utf8'))raw+=b;
    const input=JSON.parse(raw),seq=replyCount++;
    const names=(input.tools||[]).map(row=>row.function?.name||row.name);
    const last=input.messages.filter(m=>m.role==='tool').at(-1);
    if(!seq){
      tools=names.filter(n=>n?.startsWith('mcp__digwriter__'));
      console.log('DSH discovered',tools.length,'DigWriter tools of',names.length);
      if(!tools.length){console.log('MCP metadata',names.filter(n=>/mcp|tool_search/.test(n)).slice(0,10));error='Workbench tools not advertised';}
    }
    if(last)responses.push(JSON.stringify(last.content));
    const step=stages[seq];
    if(step?.[0]==='replace_text'){
      const revision=responses.at(-1)?.match(/\b[a-f0-9]{64}\b/)?.[0];
      if(!revision)error='Missing disk revision';
      else step[1].revision=revision;
    }
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache'});
    const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({
      id:'dw-test-'+seq,object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),model:input.model,
      choices:[{index:0,delta,finish_reason}]} )+'\n\n');
    send({role:'assistant',content:''});
    if(!error&&step){
      const [name,args]=step;
      calls.push(name);
      send({tool_calls:[{index:0,id:'call_'+seq,type:'function',function:{name:'mcp__digwriter__'+name,arguments:JSON.stringify(args)}}]});
      send({},'tool_calls');
    }else{
      send({content:'LOCAL_DSH_DONE'});send({},'stop');
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+srv.address().port+'/v1';
  page.setDefaultTimeout(8000);
  try{
    await ev("SF.workspaceReady");
    await page.evaluate(async({dsh,url,secret})=>{
      const config=await SF.api.invoke('agent_config_get');
      if(config.apiKey)throw Error('Test environment must have a fresh assistant profile');
      await SF.api.invoke('agent_config_set',{config:{...config,dshPath:dsh,baseUrl:url,
        apiKey:secret,modelId:'atlas-offline',modelName:'Atlas Offline',autoApprove:false,mcpServers:[]}});
      SF.agent.open();
    },{dsh,url,secret});
    await page.locator('#ai-mode-tools').click();
    const grant=page.locator('#ai-grant-tools');await grant.waitFor();
    const detail=await page.locator('dialog.ai-dialog[open]').textContent();
    assert(detail.includes(url)&&detail.includes('digwriter')&&detail.includes('Atlas'));
    await grant.click();
    await page.locator('#agent-input').fill('Atlas 测试。打开计算器，新建 review.sv，修改模块名并定位源码。');
    await page.locator('#agent-send').click();
    const deadline=Date.now()+90000;
    let captured=false;
    while(Date.now()<deadline){
      const card=page.locator('#agent-log .agent-card:not([inert])').filter({has:page.locator('button.agent-btn.primary:visible')}).last();
      if(await card.isVisible()){
        const label=await card.textContent();
        // Only our fixture file and explicit DigWriter bridge tools.
        if(!/mcp__digwriter__|review\.sv|工作台接口/.test(label))throw Error('Unexpected approval category');
        if(!captured&&label.includes('修改工程文件')){await shot('assistant-control');captured=true;}
        await card.locator('button.agent-btn.primary').click();
      }
      const status=await page.evaluate(()=>{const el=document.getElementById('agent-log');
        return {done:el.textContent.includes('LOCAL_DSH_DONE'),failure:el.querySelector('.agent-msg.error')?.textContent?.slice(0,260)};});
      if(status.done)break;
      if(status.failure)throw Error(status.failure);
      await wait(110);
    }
    assert.equal(error,'');
    assert.equal(tools.length,13);
    assert.deepEqual(calls,stages.map(t=>t[0]));
    assert(responses[0].includes('lab-pcie')&&responses[0].includes('lab-network'));
    assert(responses[2].includes('controls'));
    assert(responses[7]?.includes('module reviewed;'));
    assert.equal(fs.readFileSync(path.join(root,'review.sv'),'utf8').replaceAll('\r',''),'module reviewed;\nendmodule\n');
    assert((await ev('SF.appActions.activeDocument()')).endsWith('review.sv'));
    await page.locator('#ai-mode-chat').click();await wait(300);
    console.log('PASS live DSH through local test responder:',calls.join(' -> '));
  }catch(e){
    console.log('DSH call names',calls,'response count',responses.length);
    const failures=responses.map(r=>r.includes('Error')||r.includes('失败')||r.includes('拒绝')?r.slice(0,150):'').filter(Boolean);
    if(failures.length)console.log('Errors from local test',failures.slice(0,3));
    await shot('assistant-control-error');throw e;
  }finally{srv.closeAllConnections();srv.close();}
};
