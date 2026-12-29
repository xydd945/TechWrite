#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {window:w}=new JSDOM('<!doctype html><body><div id="workspace"><article id="doc" tabindex="0" contenteditable="true"></article></div></body>',
  {url:'https://digwriter.test',runScripts:'outside-only',pretendToBeVisual:true});
try{
  for(const file of ['vendor/marked.min','vendor/turndown','vendor/turndown-plugin-gfm','js/core','js/markdown','js/code-block-input']){
    w.eval(fs.readFileSync(path.join(__dirname,'..','ui',file+'.js'),'utf8'));
  }
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  const doc=w.document.getElementById('doc'),toText=()=>w.SF.markdown.toMarkdown(doc);
  const controller=w.SF.codeBlockInput.create(doc,()=>true);
  const key=(key,props={})=>controller.key(new w.KeyboardEvent('keydown',{key,...props,cancelable:true}));
  const range=(node,offset)=>w.getSelection().collapse(node,offset);
  doc.innerHTML='<section class="sf-collapse"><h1>doc</h1><div class="sf-collapse-body"><pre><code class="language-sv">first\n<span>last</span>\n</code></pre></div></section>';
  const pre=doc.querySelector('pre'),last=pre.querySelector('span').firstChild;
  const original=pre.innerHTML,before=toText();
  range(last,2);assert.equal(key('Enter',{isComposing:true,ctrlKey:true}),false);
  assert.equal(key('ArrowDown',{shiftKey:true}),false);
  assert.equal(key('ArrowDown'),true);
  const p=pre.nextElementSibling;
  assert.equal(p.nodeName,'P');
  assert.equal(w.getSelection().anchorNode,p);
  assert.equal(pre.innerHTML,original);
  assert.equal(toText(),before,'navigation alone must not alter Markdown');
  range(last,0);assert(key('Escape'));
  assert.equal(doc.querySelectorAll('p').length,1,'reuse empty paragraph');
  p.textContent='正文';
  range(last,1);assert(key('Enter',{ctrlKey:true}));
  assert.equal(pre.nextElementSibling.nextElementSibling,p);
  range(last,2);assert(key('Enter',{ctrlKey:true,shiftKey:true}));
  assert.equal(w.getSelection().anchorNode,pre.previousElementSibling);
  assert.equal(pre.innerHTML,original);
  const first=pre.querySelector('code').firstChild;
  range(first,1);assert(!key('ArrowDown'));
  range(first,0);assert(key('ArrowUp'));
  doc.innerHTML='<pre>module x;<br>  // OK<br>endmodule<code class="language-sv"></code></pre><p>next</p>';
  assert(toText().includes('sv\nmodule x;\n  // OK\nendmodule\n'),'a WebView2 sibling edit retains language and breaks');
  doc.innerHTML='<pre><code class="language-python">x=1<br>  y=2</code></pre>';
  const markup=doc.innerHTML;assert(toText().includes('python\nx=1\n  y=2'));assert.equal(doc.innerHTML,markup);
  doc.innerHTML='<pre><code class="language-c"><br></code></pre><p>下一段</p>';
  assert(toText().includes('```c'),'empty fence retains its language');
  doc.innerHTML='<pre><code class="language-makefile"><span>run:</span><br><span>\t</span><span>echo</span> ok<br></code></pre>';
  const make=doc.querySelector('code'),calls=[];
  w.document.execCommand=(op,_,value)=>calls.push({op,value});
  range(make,3);assert(key('Tab'));
  assert.deepEqual(calls.pop(),{op:'insertText',value:'\t'});
  range(make,4);assert(key('Enter'));assert.equal(calls.pop().value,'\n\t');
  assert(key('Enter',{shiftKey:true}));assert.equal(calls.pop().value,'\n');
  assert(!key('ArrowRight'));assert(!key('ArrowUp'));assert(key('ArrowDown'));
  range(make,1);assert(!key('ArrowDown'));assert(!key('ArrowRight'));
  range(make,0);assert(key('ArrowLeft'));
  range(make,5);assert(key('ArrowRight'));
  assert.equal(make.innerHTML,'<span>run:</span><br><span>\t</span><span>echo</span> ok<br>');
  doc.innerHTML='<p><span style="white-space: pre-wrap">    </span>正文<span style="white-space: pre-wrap">        </span>说明</p>';
  assert.equal(toText(),'&#32;   正文        说明\n');
  doc.innerHTML=w.SF.markdown.render(toText());
  assert(!doc.querySelector('pre'));assert.equal(doc.querySelector('p').textContent,'    正文        说明');
  assert.equal(toText(),'&#32;   正文        说明\n');
  assert(!toText().includes('\u00a0'));
  console.log('PASS prose indentation stays four ordinary spaces without converting into code');
  console.log('PASS highlighted tokens, composition guard, exits, empty/new blocks, exact serialization and no mutation on navigation');
}finally{w.close()}
