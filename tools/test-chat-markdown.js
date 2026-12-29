#!/usr/bin/env node
'use strict';
const {JSDOM}=require('jsdom'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..','ui');
async function main(){
  const {window:w}=new JSDOM('<!doctype html><body></body>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://digwriter.test'});
  w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;
  try{
    for(const name of ['vendor/marked.min','vendor/katex.min','js/core','js/markdown','js/regmap','js/ai-context','js/chat-diagram','js/chat-markdown'])
      w.eval(fs.readFileSync(path.join(root,name+'.js'),'utf8'));
    const {SF}=w,read=[],opened=[],copied=[];
    let confirm=false;
    w.confirm=()=>confirm;
    SF.api={openUrl:async url=>opened.push(url),readAsset:async(_,file)=>{read.push(file);return {mime:'image/png',data:'AAAA'}}};
    SF.appActions={getWorkspaceRoot:()=>'/Atlas'};
    Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async s=>copied.push(s)}});
    const {render,stream}=SF.chatMarkdown;
    const untouched=w.marked.parse('line 1\nline 2\n');
    const ticks=String.fromCharCode(96);
    const text=[
      '# 设计说明','', '第一行','第二行 **粗体**、_斜体_、~~删除~~、==关注==、H~2~O、x^2^','',
      '1. A','   - [x] first','   - [ ] second','', '5. not a new list','',
      '> [!TIP]','> Check **enable** [1].','',
      '|clk|sample|','|:--|--:|','|1|$x_0+y_1$|','',
      '公式 \\(\\frac{1}{2}\\) 和 \\$5、\\$10，脚注[^sample]、[^sample]。','',
      '$$','V_{in}=3.3\\,\\mathrm{V}','$$','','\\[\\sqrt{4}\\]','',
      '~~~systemverilog','module test; // [1]','  initial $display("$a$ <b>");','endmodule','~~~','',
      '[文档][link] '+ticks+'$display("abc")'+ticks,'',
      '[^sample]: 时钟 **上升沿**。','','[link]: https://example.org/rtl'
    ].join('\n');
    const body=render(text);w.document.body.append(body);
    const count=s=>body.querySelectorAll(s).length;
    assert.equal(count('h1'),1);
    assert.equal(count('blockquote[data-notice=tip]'),1);
    assert.equal(count('li input[type=checkbox]:disabled'),2);
    assert.equal(count('li input:checked'),1);
    assert.equal(count('del'),1);assert.equal(count('mark'),1);assert.equal(count('sub'),1);
    assert.equal(count('.agent-table-wrap table td[align=right]'),1);
    assert.equal(count('.chat-math math'),4);
    assert.equal(count('.chat-code pre .tok-kw')>0,true);
    assert.equal(count('.chat-code math'),0);
    assert.equal(count('code b'),0);
    assert.equal(count('.chat-note-ref'),2);assert.equal(count('.chat-notes>li'),1);
    assert.equal(count('.chat-notes strong'),1);
    assert.equal(w.marked.parse('line 1\nline 2\n'),untouched,'chat options cannot change document parsing');
    SF.assistantRefs.linkSources(body,[{path:'/Atlas/test.sv',root:'/Atlas',label:'test.sv'}]);
    assert.equal(count('.ai-ref-number'),1,'only plain references link');
    body.querySelector('.chat-copy').click();
    assert.equal(copied[0],'module test; // [1]\n  initial $display("$a$ <b>");\nendmodule');
    body.querySelector('.chat-actions .chat-toggle').click();
    assert.equal(body.querySelector('.chat-raw').textContent,text);
    const anchor=body.querySelector('a');
    anchor.click();await Promise.resolve();await Promise.resolve();assert.equal(opened.length,0);
    w.confirm=()=>Promise.resolve(false);anchor.click();await Promise.resolve();await Promise.resolve();assert.equal(opened.length,0);
    w.confirm=()=>confirm;confirm=true;anchor.click();await Promise.resolve();await Promise.resolve();
    assert.deepEqual(opened,['https://example.org/rtl']);
    confirm=false;
    const unsafe=render([
      '<style>body{display:none}</style><script>throw Error("active")</script>', '',
      '<form><input type=password name=secret></form>','',
      '<iframe src="https://untrusted.invalid"></iframe><svg onload="foo()"></svg>','',
      '<a href="javascript:prompt(1)" data-item="panel" onclick="alert(1)">bad</a>','',
      '<div style="position:fixed" id="workspace" contenteditable>hi</div>','',
      '![网络](https://untrusted.invalid/image.png) ![相对](rtl/pic.png) ![禁止](../private.png)',
      '![危险](data:image/svg+xml;base64,AAAA) [危险](file:///tmp/file) [无效](https://x:y@host.com)',
      '', '<img src="data:image/png;base64,AAAA" onerror="alert(1)">',
      '', '$\\href{javascript:invalid}{x}$'
    ].join('\n'));
    assert.equal(unsafe.querySelectorAll('iframe,svg,script,style,form,input,[onclick],[onerror],[contenteditable],#workspace,a[href]').length,0);
    assert.equal(unsafe.querySelectorAll('img').length,1);
    assert.equal(unsafe.querySelectorAll('button.chat-image-load').length,2);
    for(const b of unsafe.querySelectorAll('button.chat-image-load'))b.click();
    assert.equal(unsafe.querySelectorAll('img[src^=http]').length,0);
    assert.deepEqual(read,[]);
    confirm=true;unsafe.querySelector('button[title="rtl/pic.png"]').click();await Promise.resolve();await Promise.resolve();await Promise.resolve();
    assert.deepEqual(read,['rtl/pic.png']);
    const sample=render('~~~regmap\n{"name":"CTL","registers":[{"name":"STATUS","width":16,"offset":"0x20","fields":[{"name":"READY","bits":"3"}]}]}\n~~~');
    assert.equal(sample.querySelector('.chat-register td').textContent,'STATUS');
    assert.equal(sample.querySelector('.chat-field td').textContent,'READY');
    const placeholder=render('<enable>',{compact:true});
    assert.equal(placeholder.textContent,'<enable>');
    assert.equal(placeholder.querySelector('enable'),null);
    const question=render('检查 **标志**：<enable>',{compact:true});
    question.querySelector('.chat-actions .chat-toggle').click();
    assert.equal(question.querySelector('.chat-raw').textContent,'检查 **标志**：<enable>');
    const lexer=SF.highlightCode;
    SF.highlightCode=text=>'<img src="https://untrusted.invalid/leak">'+text;
    const fallback=render('~~~sv\nwire clk;\n~~~');
    assert(!fallback.querySelector('img'));
    assert.equal(fallback.querySelector('code').textContent.trim(),'wire clk;');
    SF.highlightCode=lexer;
    const streamed=stream();
    streamed.append('# Interface\n\nFirst\n\n~~~sv\n');
    const first=streamed.host.querySelector('h1');
    const rows=Array.from({length:2000},(_,i)=>'assign word_'+i+' = valid;\n');
    for(const line of rows)streamed.append(line);
    assert(streamed.host.contains(first));
    assert.equal(streamed.host.querySelector('code').textContent,rows.join(''));
    assert(streamed.stats().passes<8,'a long fence must not get re-lexed per chunk');
    streamed.append('~~~\n\n**Done**');
    assert.equal(streamed.host.querySelector('strong').textContent,'Done');
    console.log('PASS chat Markdown, GFM, LaTeX, register tables, references, clipboard, inert HTML, images, 2000 incremental deltas');
  }finally{w.close()}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1});
