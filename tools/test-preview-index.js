#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');

async function main() {
  const dom=new JSDOM('<!doctype html><body></body>',{url:'https://local.test/',runScripts:'outside-only'});
  const w=dom.window;
  try {
    for (const script of ['vendor/marked.min','vendor/editor/purify.min','js/core','js/links','js/markdown','js/preview-collapse','js/preview-index']) {
      w.eval(fs.readFileSync(path.join(__dirname,'..','ui',script+'.js'),'utf8'));
    }
    const {markdown,previewIndex,previewCollapse}=w.SF;
    async function full(text) {
      const root=await markdown.renderRoot(text);
      previewCollapse.enhance(root,{keyPrefix:'test.md'});
      return root;
    }
    let md='# Design\n\n## Port A\n\n码 A\n\n|Port|Width|\n|---|---|\n|R|16|\n\n## Port B\n\n~~~sv\nlogic b;\n~~~\n\nEnd\n';
    let root=await full(md);
    previewIndex.index(root,md,{key:'test',native:false});
    const opts={key:'test',stale:()=>false,patch:(body,rendered)=>body.replaceChildren(...rendered.childNodes)};
    const table=root.querySelector('table');
    const code=root.querySelector('pre');
    const normalize=r=>r.innerHTML.replace(/>\s+</g,'><').trim();
    for (const [before,next] of [['码 A','**多字节字符** 😀'],['16','32'],['logic b;','logic [7:0] b;'],['End','End\n\nAnother paragraph.']]) {
      const changed=md.replace(before,next);
      assert.ok(await previewIndex.update(root,changed,opts),'incremental '+before);
      assert.equal(normalize(root),normalize(await full(changed)),'full render agreement');
      if (before==='码 A') assert.equal(root.querySelector('pre'),code,'other leaf was reused');
      if (before==='16') assert.notEqual(root.querySelector('table'),table);
      md=changed;
    }
    assert.equal(previewIndex.stats().patched,4);
    for (const change of [
      md.replace('Port A','changed heading'),
      md.replace('32','\n## Extra\n'),
      md.replace('~~~sv','~~~mermaid'),
      md.replace('~~~sv',''),
      md.replace('\n\n## Port B','## Port B'),
      md+'[ref]: ./dest.md\n',
      md+'\nFootnote[^b]\n',
      md+'\nTitle\n---\n'
    ]) {
      assert.equal(await previewIndex.update(root,change,opts),false,'recompute cross-section semantics');
    }
    assert.equal(await previewIndex.update(root,md+'next',{...opts,stale:()=>true}),false);
    assert.equal(await previewIndex.update(root,md+'next',{...opts,key:'different doc'}),false);
    assert.equal(normalize(root),normalize(await full(md)));
    // The sticky preview label is part of the viewport, not the document.
    const splitText='# Document\n\n## ADC_CLK\n\nBody\n\n## Other\n\nNext\n';
    const pane=w.document.createElement('div'),header=w.document.createElement('div');
    pane.id='preview-pane';header.className='pane-label';
    const content=await full(splitText);
    pane.append(header,content);w.document.body.appendChild(pane);
    previewIndex.index(content,splitText,{key:'split',native:false});
    Object.defineProperty(pane,'clientHeight',{value:400});
    Object.defineProperty(pane,'scrollHeight',{value:1900});
    pane.getBoundingClientRect=()=>({top:100});
    header.getBoundingClientRect=()=>({height:30});
    const chapters=content.querySelectorAll('section');
    chapters.forEach((chapter,i)=>{
      chapter.getBoundingClientRect=()=>({top:[100,300,700][i]-pane.scrollTop,height:300});
      Object.defineProperty(chapter,'offsetHeight',{value:300});
    });
    const line=splitText.indexOf('## ADC_CLK');
    let landed=null;
    const source={scrollTop:200,scrollHeight:1000,clientHeight:200,editor:{
      offsetAtTop:()=>({pos:line}),scrollToOffset:at=>{landed=at;}
    }};
    assert.ok(previewIndex.scroll(content,source,'source',splitText));
    assert.equal(pane.scrollTop,162);
    assert.ok(previewIndex.scroll(content,source,'preview',splitText));
    assert.equal(landed,line);
    source.scrollTop=1;
    assert.ok(previewIndex.scroll(content,source,'source',splitText));
    assert.equal(pane.scrollTop,0);
    source.scrollTop=800;
    assert.ok(previewIndex.scroll(content,source,'source',splitText));
    assert.equal(pane.scrollTop,pane.scrollHeight);
    pane.remove();
    // Attributes used by trusted renderers remain intact while active markup is excluded.
    const markup='<p style="text-align:center" onclick="return false">本文 <strong>强调</strong></p>\n\n<script>0</script>\n\n<iframe></iframe>\n';
    const verify=r=>{
      assert.ok(r.querySelector('strong'));
      assert.ok(r.querySelector('p').getAttribute('style').includes('text-align'));
      assert.equal(r.querySelector('script,iframe,[onclick]'),null);
    };
    verify(await markdown.renderRoot(markup));
    const sections=Array.from({length:100},(_,k)=>'## Lane '+k+'\n\n'+'Here **rtl** is sampled. '.repeat(47)+'\n\n').join('');
    const large=await markdown.renderRoot(sections,{native:false});
    assert.equal(large.querySelectorAll('h2').length,100);
    assert(!large.nativeMarkdown);
    assert.equal(normalize(large),markdown.render(sections).replace(/>\s+</g,'><').trim());
    let checked=0;
    assert.equal(await markdown.renderRoot(sections,{native:false,stale:()=>++checked>2}),null);
    assert(checked>2,'stale batch stopped before attachment');
    w.SF.api={available:true,renderMarkdown:async()=>markup};
    const native=await markdown.renderRoot('native',{native:true});
    assert.equal(native.nativeMarkdown,true);
    verify(native);
    console.log('PASS preview index, equivalent markup, stale work, safe native and browser parsing');
  } finally {w.close();}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
