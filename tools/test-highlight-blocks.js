'use strict';
// Use the exact highlight.js subset shipped with the app. Unsupported HDL and
// diagram blocks used to retain complete documents through the DevTools console.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const consoleLog=[];
const output=new VirtualConsole();
for (const name of ['log','error','warn','jsdomError']) output.on(name,(...args)=>consoleLog.push([name,...args]));
const dom=new JSDOM('<body></body>',{runScripts:'outside-only',virtualConsole:output});
const w=dom.window,d=w.document;
for(const file of ['vendor/highlight/highlight.min.js','js/core.js'])
  w.eval(fs.readFileSync(path.join(__dirname,'../ui',file),'utf8'));
const body=d.body, SF=w.SF;
function code(name,text,parent) {
  const pre=d.createElement('pre'),el=d.createElement('code');
  if (parent) pre.className=parent;
  if (name) el.className=name;
  el.textContent=text;
  pre.appendChild(el);body.appendChild(pre);
  return el;
}
const src='module m(input logic a); always_ff @(posedge a) data <= 8\'h4F; // <svg>\nendmodule';
const native=['verilog','systemverilog','sv','svh','v','vh','SV'].map(name=>code('language-'+name,src));
const js=code('language-js','const a = "<img src=a onerror=window.x()>";\n');
const py=code('','print("Hello")','lang-python');
const automatic=code('','function square(a) {return a * a;}');
const ignored=['mermaid','wavedrom','wavejson','not-supported','regmap','__proto__'].map(name=>code('language-'+name,'A & B <div>'));
ignored.push(code('no-highlight','module x;'),code('nohighlight','module n;'));
const inline=code('language-html','');
inline.innerHTML='<mark>existing</mark>';
const before=body.textContent;
SF.highlightCodeBlocks(body);
for (const el of native) {
  assert.equal(el.textContent,src);
  assert.equal(el.querySelector('.tok-kw').textContent,'module');
  assert.equal(el.querySelector('.tok-num').textContent,"8'h4F");
  assert.equal(el.querySelector('.tok-com').textContent,'// <svg>');
}
assert.match(js.innerHTML,/hljs-keyword/);
assert.match(py.innerHTML,/hljs-built_in/);
assert.equal(automatic.dataset.highlighted,'yes');
assert(!body.querySelector('img,svg,script'));
for (const el of ignored) assert.equal(el.childElementCount,0);
assert.equal(inline.firstElementChild.tagName,'MARK');
assert.equal(before,body.textContent);
const snapshot=body.innerHTML,token=js.firstElementChild;
SF.highlightCodeBlocks(body);
assert.equal(js.firstElementChild,token);
assert.equal(snapshot,body.innerHTML);
assert.deepEqual(consoleLog,[],'highlighting must not send content or DOM to DevTools');
w.close();
console.log('PASS HDL aliases, common languages, diagram sources, escapes, repeated runs and no console retention');
