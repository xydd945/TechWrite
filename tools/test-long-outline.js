#!/usr/bin/env node
'use strict';
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const dom=new JSDOM('<div id="panel"><nav></nav></div><article id="doc"></article>',
  {runScripts:'outside-only',url:'https://local.test/',pretendToBeVisual:true});
const w=dom.window,d=w.document,article=d.querySelector('article'),nav=d.querySelector('nav');
w.SF={
  $$:(s,scope)=>Array.from((scope||d).querySelectorAll(s)),
  escapeHtml:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
};
for (const name of ['markdown','heading-number','outline','preview-collapse']) w.eval(fs.readFileSync(require.resolve('../ui/js/'+name+'.js'),'utf8'));
const outline=w.SF.outline.create({nav});
article.innerHTML='<h1>顶层</h1>'+Array.from({length:600},(_,i)=>'<h2 id="test-'+i+'">端口 '+i+'</h2><p>sample</p>').join('');
const collapsed=new Set();
w.SF.previewCollapse.enhance(article,{collapsed,keyPrefix:'test'});
const body=d.getElementById('test-598');
assert.ok(body.closest('.dw-page-block'));
body.firstElementChild.click();
assert.ok(collapsed.has('test::test-598'));
assert.equal(w.SF.previewCollapse.enhance(article,{collapsed}).length,601);
outline.buildFromRoot(article);
assert.equal(outline.getHeadings().length,601);
assert.equal(outline.getHeadings().at(-1).text,'端口 599');
assert.ok(nav.classList.contains('toc-virtual'));
assert.ok(nav.querySelectorAll('.node').length<60);
outline.setQuery('端口 599');
assert.equal(nav.querySelectorAll('.node').length,2);
assert.equal(nav.querySelector('.node:last-child a')?.textContent,'端口 599');
outline.setQuery('');
outline.collapseAll();
assert.equal(nav.querySelectorAll('.node').length,1);
outline.expandAll();
assert.ok(nav.querySelectorAll('.node').length>3);
nav.querySelector('button.tg').click();
assert.equal(nav.querySelectorAll('.node').length,1);
nav.querySelector('button.tg').click();
assert.ok(nav.querySelectorAll('.node').length>3);
outline.buildFromMarkdown('# 模拟\n\n## ADC\n\nline');
assert.ok(!nav.classList.contains('toc-virtual'));
assert.equal(nav.querySelectorAll('.node').length,2);
outline.setQuery('CLK');
assert.equal(nav.querySelector('.node').style.display,'none');
outline.setQuery('');
assert.equal(nav.querySelector('.node').style.display,'');
// Reveal a hidden destination without changing the unrelated branch, then
// verify that a heading does not open its own folded body on navigation.
const first=d.getElementById('test-0'),outer=first.closest('section').parentElement.closest('section');
const untouched=d.getElementById('test-598').closest('section');
first.firstElementChild.click();
outer.firstElementChild.firstElementChild.click();
const hidden=el=>!!el.closest('.sf-collapsed > .sf-collapse-body');
assert.ok(hidden(first));
w.SF.previewCollapse.reveal(first);
assert.ok(!hidden(first));
assert.ok(first.closest('section').classList.contains('sf-collapsed'));
const sample=first.closest('section').querySelector('p');
w.SF.previewCollapse.reveal(sample);
assert.ok(!hidden(sample));
assert.ok(untouched.classList.contains('sf-collapsed'));
assert.ok(collapsed.has('test::test-598'));
assert.ok(!collapsed.has('test::test-0'));
w.close();
console.log('Large outline, groups, filters, fold state and return to short Markdown OK');
