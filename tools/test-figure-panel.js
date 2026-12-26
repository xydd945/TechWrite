#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const html=fs.readFileSync(require.resolve('../ui/index.html'),'utf8');
const section=html.slice(html.indexOf('<div id="figures-panel"'),html.indexOf('<div id="annot-panel"'));
const {window:w}=new JSDOM(section,{runScripts:'outside-only'});
const d=w.document,panel=d.getElementById('figures-panel'),list=d.getElementById('fig-list');
const frames=new Map();
let id=0,resize,focused=-1;
w.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};
w.cancelAnimationFrame=id=>frames.delete(id);
w.ResizeObserver=class{constructor(fn){resize=fn;} observe(){}};
w.HTMLElement.prototype.scrollIntoView=function(){};
Object.defineProperty(panel,'clientHeight',{value:415});
panel.getBoundingClientRect=()=>({top:0,height:415});
list.getBoundingClientRect=()=>({top:125-panel.scrollTop});
w.eval(fs.readFileSync(require.resolve('../ui/js/figure-panel.js'),'utf8'));

function flush(){
  const work=Array.from(frames.values());
  frames.clear();
  for(const fn of work)fn();
}
function make(item){
  const row=d.createElement('div');
  row.className='fig-item';
  row.innerHTML='<button class="fig-item-body">Jump</button><span class="fig-item-actions"><button>Edit</button></span>';
  row.onclick=()=>{focused=item.index;};
  return row;
}
const catalog=w.SF.figurePanel.create(make,()=>{focused=-1;});
const items=Array.from({length:4800},(_,index)=>({index,kind:index%2?'table':'timing',
  caption:'CLK #'+index,line:index*6,displayNumber:'T'+(index+1)}));
const keys=()=>Array.from(list.children,row=>+row.dataset.row);
const press=key=>{
  d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  flush();
};
const scroll=y=>{panel.scrollTop=y;panel.dispatchEvent(new w.Event('scroll'));flush();};
const search=value=>{
  const input=d.getElementById('fig-query');
  input.focus();
  input.value=value;
  input.dispatchEvent(new w.Event('input'));
  flush();
};
catalog.set(items,-1,true);
flush();
assert.equal(keys()[0],0);
assert.ok(keys().length<32);
const preserved=list.children[10];
scroll(760);
assert.ok(list.contains(preserved));
scroll(100);
assert.deepEqual(keys(),keys().sort((a,b)=>a-b));
assert.equal(list.firstChild.getAttribute('aria-setsize'),'4800');
list.querySelector('button').focus();
press('End');
assert.equal(d.activeElement.closest('.fig-item').dataset.row,'4799');
assert.ok(keys().length<35);
resize([{target:d.getElementById('fig-stride'),contentRect:{height:92.5}}]);
flush();
press('Home');
assert.equal(d.activeElement.closest('.fig-item').dataset.row,'0');
press('PageDown');
const page=+d.activeElement.closest('.fig-item').dataset.row;
assert.ok(page>1);
press('ArrowDown');
assert.equal(+d.activeElement.closest('.fig-item').dataset.row,page+1);
search('clk #4771');
assert.equal(keys().length,1);
press('Enter');
assert.equal(focused,4771);
catalog.select(4771);
assert.ok(list.firstChild.classList.contains('current'));
d.querySelector('[data-fig-filter="timing"]').click();flush();
assert.equal(focused,-1);
assert.equal(keys().length,0);
search('T4771');
press('Enter');
assert.equal(focused,4770);
catalog.set([], -1,true);flush();
assert.equal(keys().length,0);
assert.equal(d.getElementById('fig-query').value,'');
assert.equal(frames.size,0);
w.close();
console.log('Figure panel keeps only visible rows, filtered indices, keyboard navigation and caption targets OK');
