#!/usr/bin/env node
/* No network/credentials. Check the production reference picker and link renderer. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {window}=new JSDOM('<body><div><textarea></textarea></div></body>',{runScripts:'outside-only',url:'https://digwriter.test'});
const opened=[],toasts=[];
let root='C:\\Atlas';
const SF=window.SF={
  toast:message=>toasts.push(message),
  appActions:{getWorkspaceRoot:()=>root,openDocAtLine:(...args)=>{opened.push(args);return true;}}
};
window.TextEncoder=TextEncoder;
window.eval(fs.readFileSync(path.join(__dirname,'../ui/js/ai-context.js'),'utf8'));
const refs=SF.assistantRefs;
assert.equal(refs.nameFor('C:/ATLAS/io/top.sv',root),'io/top.sv');
assert.equal(refs.nameFor('C:/AtlasOther/data/design.md',root),'design.md');
assert.equal(refs.nameFor('C:/Atlas/设计 资料/接口.sv',root),'设计 资料/接口.sv');
assert.equal(refs.nameFor('/outside/project/board.pdf',root),'board.pdf');
assert.equal(refs.nameFor('C:\\Atlas\\a\nb.c',root),'a b.c');
assert.equal(refs.bytes('信号 🛠'),Buffer.byteLength('信号 🛠'));
assert.equal(refs.destination({baseUrl:'https://chat.invalid/v1//',modelId:' test '}),'https://chat.invalid/v1\ntest');
assert.ok(refs.endpoint({baseUrl:'http://127.0.0.1:8800/v1'}).startsWith('本机'));
assert.ok(refs.endpoint({baseUrl:'https://127.0.0.1.example.invalid'}).startsWith('远程'));
const state={mode:'chat',busy:false};
const input=window.document.querySelector('textarea');
const picker=refs.create({state,el:{input},refresh(){},requestText:refs.compose,openWorkspace(){}});
const entry={path:root+'\\rtl\\capture.sv',text:'input logic [15:0] data;',hit:{kind:'hdl',line:7,column:1,width:1}};
picker.stage(entry);
picker.stage(entry);
assert.equal(picker.count,1);
const items=picker.take();
assert.equal(picker.count,0);
const prompt=refs.compose('Check width',items);
assert.ok(prompt.includes('[1] rtl/capture.sv · L7'));
assert.ok(prompt.includes(entry.text));
assert.ok(!prompt.includes('Atlas'));
assert.equal(refs.compose('Next',picker.take()),'Next');
const answer=window.document.createElement('div');
answer.innerHTML='<p>位宽 [1] [20] [2]</p><code>[1]</code><a href="https://example.invalid">[1]</a>';
refs.linkSources(answer,items);
assert.equal(answer.querySelectorAll('button').length,1);
answer.querySelector('button').click();
assert.deepEqual(opened[0],[entry.path,6,entry.hit]);
assert.throws(()=>picker.stage({text:' ',title:'blank'}),/没有可引用/);
picker.restore(items);
root='D:\\Other';
answer.querySelector('button').click();
assert.equal(opened.length,1);
assert.ok(toasts[0].includes('工作区'));
assert.throws(()=>picker.take(),/工作区/);
picker.reset();
picker.restore(items);
assert.equal(picker.count,0);
assert.throws(()=>picker.stage({...entry,root:'C:\\Atlas'}),/工作区/);
window.close();
console.log('assistant context: one-shot consent, UTF-8, workspace boundary and source-only navigation OK');
