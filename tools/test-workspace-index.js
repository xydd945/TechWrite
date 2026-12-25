#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const {Engine,makeBlock,matcher,smallMask,mayContain}=require('../ui/js/workspace-index.js');
async function test() {
  for(const line of ['ADC_CLK__RSTD12','自定义网络名_引脚管脚','中文Mixed😀xYz','Hello','🧭🙂⑩']) {
    const folded=line.toLowerCase(),mask=smallMask(folded);
    for(let i=0;i<folded.length;i++) for(let n=i+1;n<=folded.length;n++)
      assert.ok(mayContain(mask,folded.slice(i,n)),'prefilter has no false negatives');
  }
  assert.deepEqual(matcher('data$1','symbol').find(' >data$1;'),[2,6]);
  assert.equal(matcher('data','symbol').find('data_1'),null);
  assert.equal(matcher('data','symbol').find('DATA'),null);
  assert.deepEqual(matcher('a.c','symbol').find('a.c;'),[0,3]);
  const writes=new Map(),ctx={check(){},progress(){}};
  let root='A',serial=1;
  const edit=(path,text)=>writes.set(path,{path,text,bytes:Buffer.byteLength(text),stamp:String(serial++)});
  edit('A/doc.md','# Clock graph\n[[RxIO]]\n~~~regmap\n{"name":"STATUS"}\n~~~\nNo STATUS here\n');
  edit('A/logic.sv','module core;\n  output ADC_CLK;\nendmodule\n');
  edit('A/notes.txt','timer tick\r\nend');
  edit('A/drawing.pdf','');
  edit('A/.fake.js','<?name?>');
  edit('A/fragment.md','large all\n'+'z'.repeat(1100000)+'\nlast annotation');
  let reads=0;
  const source={
    async batch(files) {
      reads+=files.length;
      return new Map(files.map(file=>[file.path,writes.get(file.path).text]));
    },
    async pdf(file,add) {
      const types=new Map([[0,'label']]);
      add(makeBlock('ADC_CLK',1,'pdf',{},{page:1020,height:400,boxes:new Float32Array([11,12,20,4]),types}));
    },
    async stream(file,add) {
      reads++;
      const lines=writes.get(file.path).text.split('\n');
      for(let i=0;i<lines.length;i++) add(makeBlock(lines[i],i+1,file.kind));
    }
  };
  const query=(engine,text,options={})=>engine.query({root,files:[...writes.values()]},{query:text,...options},ctx);
  const engine=new Engine(source);
  const x=await query(engine,'ADC_CLK');
  assert.equal(x.total,2);
  assert.equal(x.categories.hdl,1);assert.equal(x.categories.label,1);
  assert.deepEqual(x.files[1].matches[0].box,[11,12,20,4]);
  assert.equal(x.files[1].matches[0].page,1020);
  assert.equal((await query(engine,'ADC_CLK',{filter:'pdf'})).total,1);
  assert.equal((await query(engine,'adcclk',{mode:'fuzzy'})).total,2);
  assert.equal((await query(engine,'logic.sv',{filter:'file'})).total,1);
  assert.equal((await query(engine,'STATUS',{filter:'register'})).total,1);
  assert.equal((await query(engine,'RxIO',{filter:'graph'})).total,1);
  assert.equal((await query(engine,'large annotation')).total,2);
  assert.equal((await query(engine,'end',{filter:'document'})).files[0].matches[0].line,2);
  assert.equal((await query(engine,'STATUS',{limit:1,offset:1})).files[0].matches[0].line,6);
  assert.equal((await query(engine,'STATUS')).updated,0);
  const initial=reads;
  edit('A/logic.sv','module CORE2; endmodule');
  assert.equal((await query(engine,'ADC_CLK')).updated,1);
  assert.equal(reads,initial+1);
  assert.equal((await query(engine,'ADC_CLK')).total,1);
  writes.delete('A/drawing.pdf');
  assert.equal((await query(engine,'ADC_CLK')).total,0);
  const tight=new Engine(source,460);
  for(let i=0;i<3;i++) {
    const r=await query(tight,'STATUS');
    assert.equal(r.total,2);assert.equal(r.skippedFiles,0);
    const b=await query(tight,'last annotation');
    assert.equal(b.total,1);assert.equal(b.files[0].matches[0].line,3);
    assert.ok(tight.cost<=tight.budget);
  }
  edit('A/logic.sv','module foo; endmodule');
  const shadow=writes.get('A/logic.sv');shadow.overlay='module next; endmodule';shadow.stamp='';
  assert.equal((await query(tight,'module next')).total,1);
  assert.equal((await query(tight,'module foo')).total,0);
  shadow.stamp='replacement';delete shadow.overlay;
  assert.equal((await query(tight,'module foo')).total,1);
  root='B';writes.clear();edit('B/test.txt','Reset root');
  assert.equal((await query(tight,'STATUS')).total,0);
  assert.equal(tight.cache.has('A/doc.md'),false);
  assert.equal(tight.filters.has('A/doc.md'),false);
  const blocks={},fenced=makeBlock('~~~regmap\n{',1,'document',blocks);
  const continuation=makeBlock('field\n}\n~~~\n# Code',3,'document',blocks);
  assert.equal(fenced.types.get(1),'register');
  assert.equal(continuation.types.get(0),'register');
  assert.equal(continuation.types.get(3),'graph');
  console.log('PASS incremental index, eviction, updates, overlays, category filters and UTF-16 ranges');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
