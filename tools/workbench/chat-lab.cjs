// Local fixture only. No upstream connection, captured text or secret logs.
'use strict';
const http = require('node:http');
const { writeFileSync } = require('node:fs');
const { setTimeout: wait } = require('node:timers/promises');

if (process.argv[2] === '--dsh') {
  const input = require('node:readline').createInterface({input:process.stdin});
  const rpc = data=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...data})+'\n');
  input.on('line',async line=>{
    const {id,params={},method}=JSON.parse(line);
    if (method === 'initialize') {
      await wait(280);
      return rpc({id,result:{ok:true}});
    }
    if (method === 'session/resume') return rpc({id,result:{}});
    if (!['session/query','session/prompt'].includes(method)) return;
    const sessionId=params.sessionId;
    const event = (type,data) => rpc({method:'session.event',params:{sessionId,event:{type,data}}});
    const content=params.contentBlocks[0].text;
    event('turn/start',{});
    event('step/start',{step:1});
    if (content.includes('LAB:wait')) await wait(2500);
    const text=(method==='session/query'?'指令响应':'助手响应')+' · '+(content.includes('LAB:wait')?'LATE':'Atlas');
    event('assistant/message',{message:{id:String(id),content:[{type:'text',text}]}});
    event('turn/end',{reason:'completed'});
    rpc({id,result:{ok:true}});
  });
  input.on('close',()=>process.exit(0));
  return;
}

const calls={};
const lab=http.createServer(async(req,res)=>{
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization!=='Bearer workbench-test-only')
    return res.writeHead(400).end();
  let data='';
  for await (const chunk of req.setEncoding('utf8')) data+=chunk;
  const {model,messages,stream,tools}=JSON.parse(data);
  if(model!=='Atlas-Chat'||!Array.isArray(messages)||!stream||tools)return res.writeHead(400).end();
  const prompt=messages.at(-1).content;
  const tag=/LAB:([a-z]+)/.exec(prompt)?.[1]||'demo';
  const n=calls[tag]=(calls[tag]||0)+1;
  if(tag==='limit'&&n===1 || tag==='busy')
    return res.writeHead(tag==='busy'?503:429,{'Retry-After':'0'}).end();
  if(tag==='deny') return res.writeHead(401).end('INTERNAL_MESSAGE_MUST_NOT_LEAK');
  if(tag==='redirect') return res.writeHead(307,{Location:'/v1/chat/completions'}).end();
  if(tag==='bad')return res.writeHead(200,{'Content-Type':'text/event-stream'}).end('data: invalid\n\n');
  if(tag==='json')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
    choices:[{message:{content:'返回整段 JSON'},finish_reason:'stop'}]
  }));
  res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache'});
  res.write(': online\r\n\r\n');
  const emit=(delta,finish_reason)=>res.write('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n');
  emit({reasoning_content:'PRIVATE_THINKING'});
  if(tag==='idle'){
    for(let i=0;i<65&&!res.destroyed;i++){emit({role:'assistant'});await wait(100);}
    return res.end();
  }
  if(tag==='wait')await wait(2500);
  if(res.destroyed) return;
  const observations = {
    turns:(messages.length-2)/2, root:/AtlasProject|[a-z]:[\\/]/i.test(data),
    attached:/高速采集系统|双通道采样|capture_gate\.sv|ADC_DATA_1199/.test(prompt),
    prior:/高速采集系统|双通道采样|capture_gate\.sv|ADC_DATA_1199/.test(JSON.stringify(messages.slice(0,-1))),
    structure:prompt.includes('capture.u_gate')&&/ready(?: 1 bit)? ↔ ready/.test(prompt),
    source:prompt.includes('always_ff'),previousStructure:JSON.stringify(messages.slice(0,-1)).includes('capture.u_gate'),
    count:n
  };
  const answer=tag==='demo' && prompt.includes('固定码采样应怎样验证') ? [
    '### 固定码采样验证\n\n',
    '按联调步骤 [1]，可以先把时钟和控制字分开检查。\n\n',
    '1. **复位**　拉低 `rst_n`，经过一个上升沿后释放。\n',
    '2. **写入**　向 `CAP_CTRL` 写入 `0x03`，让 `csr_wr` 只覆盖一个上升沿。\n',
    '3. **读取**　保持 `adc_valid` 为高，经过三个上升沿。此时 `CAP_COUNT` 应为 3，`CAP_LAST` 应为 `0x55AA`。\n\n',
    '最后停用采样，再给一个有效周期，确认计数仍为 3。'
  ] : tag==='demo' ? [
    '### ADC 采样链路\n\n',
    '根据端口定义 [1]，采样总线为 **16 位**，由 \x60ADC_CLK\x60 驱动。\n\n',
    '跨到系统时钟域时，建议逐项核对以下条件。\n\n',
    '1. FIFO 满时是否暂停写入\n2. 两个时钟域的复位是否分别同步释放\n3. 读写指针是否经过同步器\n\n',
    '目前的引用只包含接口，尚不能确定 FIFO 内部实现。'
  ] : tag==='unsafe'?['外部图片 ![保留说明](https://example.invalid/a.png) [本地](file:///demo) <img src="https://example.invalid/b.png"> [错误](javascript:alert(0))'] :
    tag==='burst'? Array.from({length:2000},(_,i)=>'第'+i+'行。') :
    [tag==='wait'?'LATE':'位宽 🧩','\n\n已接收。','\n\nOBS '+JSON.stringify(observations)];
  for(const piece of answer){
    if(res.destroyed) return;
    const packet=Buffer.from('data: '+JSON.stringify({choices:[{delta:{content:piece}}]})+'\r\n\r\n');
    const at=packet.indexOf(Buffer.from('位宽'))+1;
    if(at>0){ res.write(packet.subarray(0,at)); await wait(2); }
    res.write(packet.subarray(at));
    if(tag!=='burst')await wait(26);
    if(tag==='cut')return res.end();
  }
  emit({},tag==='short'?'length':'stop');
  res.end('data: {"choices":[],"usage":{"prompt_tokens":41,"completion_tokens":22,"total_tokens":63}}\n\ndata: [DONE]\n\n');
});
lab.listen(0,'127.0.0.1',()=>writeFileSync(process.argv[2],String(lab.address().port)));
setInterval(()=>{ try{process.kill(Number(process.argv[3]),0);}catch{process.exit(0);} },3000).unref();
setTimeout(()=>process.exit(0),600000).unref();
