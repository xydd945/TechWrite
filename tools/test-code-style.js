'use strict';
const assert=require('node:assert/strict');
const style=require('../ui/js/code-style.js');
(async()=>{
  const tabbed='build:\n\t$(CC) app.c\n';
  for(const path of ['Makefile','d/MAKEFILE','GNUmakefile','rtl\\config.mk','nested/settings.mak']){
    assert.equal(style.resolve({path,config:{style:'space'}}).unit,'\t');
  }
  assert.equal(style.resolve({text:''}).unit,'    ');
  assert.equal(style.resolve({text:tabbed}).unit,'\t');
  assert.equal(style.resolve({text:'x\n  y\n    z\n  a'}).unit,'  ');
  assert.equal(style.resolve({detected:{size:2},language:{size:4},workspace:{size:3},file:{size:5,tab:7}}).tab,7);
  assert.equal(style.resolve({file:{tab:4},text:tabbed}).unit,'\t');
  assert(style.matches('*.{v,sv,vhd}','a/b/top.sv'));
  assert(style.matches('**/rtl/**/core[12].v','rtl/core1.v'));
  assert(!style.matches('rtl/*.v','rtl/sub/one.v'));
  assert(style.matches('rtl/**/lane{0..16}.sv','rtl/sub/lane16.sv'));
  assert(!style.matches('core[!ab].sv','coreb.sv'));
  assert(!style.matches('/top.v','rtl/top.v'));
  const files={
    'C:/atlas/.editorconfig':'[*.sv]\nindent_size=10',
    'C:/atlas/sub/.editorconfig':'root = true\n[*]\nindent_size = 3\nindent_style=space\ntab_width=5',
    'C:/atlas/sub/rtl/.editorconfig':'[*.sv]\nindent_style=TAB\ntab_width=unset\n[*.v]\nindent_size=6'
  };
  const reads=[];
  const read=p=>{reads.push(p);return files[p];};
  assert.deepEqual(await style.editorconfig('C:\\atlas','C:\\atlas\\sub\\rtl\\top.sv',read),{style:'tab',size:3});
  assert.equal(reads.length,2);
  assert.deepEqual(await style.editorconfig('C:/atlas','C:/atlas/sub/rtl/top.v',read),{style:'space',size:6,tab:5});
  const unexpected=()=>{throw Error('out of workspace');};
  assert.deepEqual(await style.editorconfig('C:/a','C:/ab/test.v',unexpected),{});
  assert.deepEqual(await style.editorconfig('C:/a','C:/a/../b/test.v',unexpected),{});
  console.log('EditorConfig hierarchy, widths, real tabs and workspace boundaries passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
