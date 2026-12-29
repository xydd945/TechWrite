#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const model=require('../ui/js/layout-model');
const analysis=require('../ui/js/map-analysis');
const {analyze,references,K}=analysis;
const symbols=(text,lang)=>analyze(text,lang).symbols.map(s=>[s.kind,s.name]);
const fixture=[
  '/* module hidden; */ module capture #(',
  ' parameter int WIDTH = f(g(1, 2),',
  '    3), DEPTH = 4) (input logic [WIDTH-1:0] adc, sample,',
  ' output logic valid);',
  ' localparam string INFO="module wrong";',
  ' function automatic logic [7:0] f(input byte a);',
  ' endfunction',
  ' task automatic t(input int i);',
  ' endtask',
  ' always_ff @(posedge clk) valid <= adc[0];',
  ' wire flag = valid; // valid',
  ' child u(.start(valid));',
  ' endmodule'
];
assert.deepEqual(symbols(fixture.join('\n'),'systemverilog'),[
  ['module','capture'],['parameter','WIDTH'],['parameter','DEPTH'],['input','adc'],
  ['input','sample'],['output','valid'],['localparam','INFO'],['function','f'],
  ['input','a'],['task','t'],['input','i']
]);
for(const s of analyze(fixture.join('\n'),'sv').symbols)assert.equal(fixture[s.line].slice(s.col,s.col+s.name.length),s.name);
assert.deepEqual(references(fixture.join('\n'),'sv',{},'valid').map(h=>h[2]),['definition','assignment','read','reference']);
assert.deepEqual(references('/* valid */\n"valid"\nvalid_1 = invalid;\nif(valid <= 0) reset();','sv',{},'valid'),[[3,3,'read']]);
assert.deepEqual(symbols('SIM ?= vcs\nsim build: rtl.sv \\\n  tb.sv | out\n\t@echo not:a\n# old: target','makefile'),
  [['variable','SIM'],['target','sim'],['target','build'],['dependency','rtl.sv'],['dependency','tb.sv'],['dependency','out']]);
assert.deepEqual(symbols('class Lane:\n    """\n    def stale():\n    """\n    async def start(self):\n        active = True','python'),
  [['class','Lane'],['def','start'],['variable','active']]);
assert.deepEqual(symbols('namespace Atlas {\nstruct Lane {};\nint Lane::read(int n) {\n return lane(n);\n}\n}','cpp'),
  [['namespace','Atlas'],['struct','Lane'],['function','Lane::read']]);
assert.deepEqual(symbols('int check(int x);\nchar *name(void) {\n return "ok";\n}','c'),[['function','check'],['function','name']]);
const md=['# Title','Body','~~~sv','## masked','~~~','|a|b|','![img](a.png)','$$','x=0','$$','~~~mermaid','graph LR','~~~'];
const mdResult=analyze(md.join('\n'),'markdown');
assert.deepEqual([...mdResult.metrics].filter((_,i)=>i%3===2),[K.heading,K.plain,K.code,K.code,K.code,K.table,K.image,K.math,K.math,K.math,K.diagram,K.diagram,K.diagram]);
assert.equal(mdResult.symbols.length,2);
const allowed=new Set(['files','editor','kb','refs']);
for(const p of model.presets)assert(!model.ids(p.tree).includes('outline'));
const layout={tree:{axis:'x',parts:[model.leaf('outline'),model.leaf('editor')],weights:[30,70]},
  floats:[{...model.leaf('files'),position:{left:30}}],maximized:'outline'};
const migrated=model.normalizeGroups(layout,allowed,true);
assert.deepEqual(migrated.tree,model.leaf('editor'));
assert.equal(migrated.floats[0].position.left,30);
assert.equal(migrated.maximized,'files');
assert.deepEqual(model.normalizeGroups({...layout,floats:[]},allowed,true).tree.parts[0],model.leaf('files'));
assert.deepEqual(model.normalizeGroups({...layout,tree:model.leaf('outline')},allowed,true).tree,model.leaf('files'));
assert.throws(()=>model.normalizeGroups({tree:model.leaf('editor editor')},allowed,true));
const leaf=(id,v)=>({type:'leaf',data:{id,views:[v],activeView:v}});
const old={panels:{files:{id:'files'},editor:{id:'editor'},outline:{id:'outline'}},
  activeGroup:'old',grid:{root:{type:'branch',data:[leaf('old','outline'),leaf('kept','files'),leaf('doc','editor')]}}};
const saved=JSON.stringify(old),fixed=model.mergeLegacyOutline(old);
assert.equal(fixed.activeGroup,'kept');assert.equal(fixed.grid.root.data.length,2);
assert.deepEqual(Object.keys(fixed.panels),['files','editor']);assert.equal(JSON.stringify(old),saved);
assert.equal(model.mergeLegacyOutline(fixed),fixed);
const SF={mapAnalysis:analysis},context={window:{SF},document:{addEventListener(){}},console,clearTimeout,setTimeout};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../ui/js/document-index.js'),'utf8'),context);
const {fallback,Index,stats}=SF.documentIndex;
async function indexTest(){
  const lines=Array.from({length:4200},(_,i)=>i===767?'/*':i===1200?'*/':i%200===0?'module m'+i+'(input logic valid);':'wire test = valid;');
  const index=new Index(fallback(lines.join('\n')),'sv');
  const update=(edit)=>{
    let done;
    const result=new Promise(r=>{done=r});
    const stop=index.subscribe((_,delta)=>done(delta));
    if(edit){index.edit(fallback(lines.join('\n')),edit);clearTimeout(index.timer)}
    index.start();
    return result.then(range=>{
      stop();
      const all=analyze(lines.join('\n'),'sv');
      assert.equal(JSON.stringify(index.symbols),JSON.stringify(all.symbols));
      for(let i=0;i<lines.length;i++)assert.equal(index.at(i).kind,all.metrics[i*3+2]);
      return range;
    });
  };
  await update();const first=stats().blocks;
  lines[12]='logic updated = valid;';
  const patch=await update({from:12,to:13,delta:0});
  assert.equal(patch.to,768);assert.equal(stats().blocks-first,1);
  const refs=await index.references('valid',index.scope(20));
  assert(refs.length>20&&refs.every(m=>m.line<200));
  lines[767]='// opened';
  await update({from:767,to:768,delta:0});
  lines.splice(765,9,'/*','endmodule','*/','module added(input logic c);');
  await update({from:765,to:774,delta:-5});
  lines.splice(999,1,...new Array(850).fill('assign fresh = valid;'));
  await update({from:999,to:1000,delta:849});
  assert.equal(index.doc.lines,lines.length);
  console.log('PASS shared index, state propagation, scoped references, syntax roles, Markdown and layout migration');
}
indexTest().catch(e=>{console.error(e);process.exitCode=1});
