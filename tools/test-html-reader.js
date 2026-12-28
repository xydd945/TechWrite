'use strict';
const assert=require('node:assert/strict');
const reader=require('../ui/js/html-reader');
const from='coverage/modules/detail.htm';
assert.deepEqual(reader.resolve(from,'../assets/pin%20out.svg?v=3'),{file:'coverage/assets/pin out.svg',anchor:''});
assert.deepEqual(reader.resolve(from,'#%E4%BF%A1%E5%8F%B7'),{file:from,anchor:'信号'});
assert.deepEqual(reader.resolve(from,'../'),{file:'coverage/index.html',anchor:''});
for(const href of ['../../../oops.html','https://example.invalid/x.js','//outside/a','file:///outside/a','/etc/xx','x\\a.css','%2e%2e/%2e%2e/%2e%2e/out.css','%2Fprivate','q%00.png','a/.git/b.htm','x%3Afile.css','javascript:alert(1)','broken%FF']){
  assert.equal(reader.resolve(from,href),null,href);
}
assert.equal(reader.decode(Buffer.from('<h1>中文</h1>')),'<h1>中文</h1>');
assert.equal(reader.decode(Buffer.concat([Buffer.from('<meta charset=gbk>'),Buffer.from([0xd6,0xd0,0xce,0xc4])])),'<meta charset=gbk>中文');
console.log('PASS HTML paths, encoded paths, anchors, UTF-8 and GBK');
