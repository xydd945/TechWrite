// Fixtures cover each source language advertised by app.js. Positions and
// edits use UTF-16 offsets, as in CodeMirror and the LSP client.
'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const V=require('../ui/js/variable-index.js');
function catalog(text,lang,size=3){
  const lines=text.split('\n'),starts=[];let offset=0;
  for(const line of lines){starts.push(offset);offset+=line.length+1}
  const blocks=[];let prior;
  for(let start=0;start<lines.length;start+=size){
    const {state,data}=V.compile(lines.slice(start,start+size),lang,prior);
    prior=JSON.parse(JSON.stringify(state));blocks.push({start,result:{variables:data}});
  }
  return {blocks,lang,doc:{lines:lines.length,line(i){return {from:starts[i-1],to:starts[i-1]+lines[i-1].length}},
    sliceString(a,b){return text.slice(a,b)}}};
}
const cases={
  verilog:'module demo;\nwire [7:0] sample;\nassign ready = sample[0];\nendmodule',
  systemverilog:'module demo(\n input logic [7:0] sample,\n output logic ready);\n always_comb ready = sample[0];\nendmodule',
  vhdl:'entity demo is\nport (sample : in std_logic_vector(7 downto 0));\nend demo;\nq <= SAMPLE(0);',
  c:'int foo(void) {\n  unsigned short sample = 3;\n  return sample;\n}',
  cpp:'int foo(int n) {\n  const uint32_t sample = n;\n  return sample;\n}',
  objectivec:'void setup() {\n  NSString *sample = @"Data";\n  NSLog(@"%@", sample);\n}',
  csharp:'class Item {\n  private readonly int sample = 3;\n  int Get() { return sample; }\n}',
  python:'def run():\n    sample: int = 42\n    return sample',
  javascript:'function run() {\n  const sample = 7;\n  return sample;\n}',
  jsx:'function Item() {\n const sample = 3;\n return <div>{sample}</div>;\n}',
  typescript:'function run() {\n let sample: number = 3;\n return sample;\n}',
  tsx:'function Item() {\n const sample: number = 3;\n return <div>{sample}</div>;\n}',
  rust:'fn value() -> u16 {\n let mut sample: u16 = 6;\n sample\n}',
  go:'func value() uint {\n sample := read()\n return sample\n}',
  java:'class Item {\n  private int sample = 3;\n  int get() { return sample; }\n}',
  kotlin:'fun value() : Int {\n val sample: Int = 3\n return sample\n}',
  ruby:'def capture\n  sample = 2\n  puts sample\nend',
  php:'<?php\n$sample = 7;\necho $sample;',
  lua:'function run()\n local sample = 2\n print(sample)\nend',
  r:'# Capture\nsample <- 10\nprint(sample)',
  bash:'#!/bin/bash\nexport sample=7\necho "$sample"',
  powershell:'# ps\n[int]$sample = 8\nWrite-Output $Sample',
  batch:'@echo off\nset "sample=adc"\necho %SAMPLE%',
  sql:'begin\ndeclare @sample int;\nselect @sample;',
  json:'{\n "sample": 4\n}',
  yaml:'# YAML\nsample: 4',
  toml:'[adc]\nsample = 5',
  ini:'[adc]\nsample=5',
  tcl:'# constraints\nset sample 20\nputs $sample',
  makefile:'# Toolchain\nsample := rtl\nbuild:\n\tiverilog $(sample)/top.v',
  filelist:'# input macros\n+define+sample=1\n$sample/design.sv',
  csv:'\nsample,channel,clock\n1,2,3',
  tsv:'\nsample\tchannel\tclock\n1\t2\t3',
  xml:'<container>\n  <adc sample="42" />\n</container>',
  css:':root {\n  --sample: red;\n  color: var(--sample);\n}',
  scss:'// Theme\n$sample: red;\np { color: $sample; }',
  less:'// Theme\n@sample: red;\np { color: @sample; }'
};
const app=fs.readFileSync(require.resolve('../ui/js/app.js'),'utf8');
const ids=new Set([...app.match(/var CODE_LANG = \{([\s\S]*?)\};/)[1].matchAll(/:\s*'(\w+)'/g)].map(m=>m[1]).concat('makefile'));
assert.deepEqual(new Set(Object.keys(cases)),ids);
function at(text,lang,word,line,expected,blockSize=3){
  const index=catalog(text,lang,blockSize),lines=text.split('\n');
  const col=lines[line].toLowerCase().lastIndexOf(word.toLowerCase());
  assert(col>=0,lang+' fixture '+word);
  const hit=V.lookup(index,line,col);
  const detail=V.describe(index,hit);
  assert.equal(detail?.line,expected,lang+' '+word+' at '+line+' → '+JSON.stringify(detail));
  if(expected!==undefined){
    assert.equal(text.slice(detail.offset,detail.offset+detail.length).toLowerCase(),hit.name.toLowerCase());
    assert.equal(detail.text.slice(detail.displayCol,detail.displayCol+detail.length).toLowerCase(),hit.name.toLowerCase());
  }
  return detail;
}
for(const [lang,text] of Object.entries(cases)){
  const n=text.slice(0,text.toLowerCase().lastIndexOf('sample')).split('\n').length-1;
  for(const size of [1,3,768])at(text,lang,'sample',n,1,size);
}
const shadow=[
  'int count = 1;', 'int first(int seed) {', '  int count = seed;', '  if (count) {',
  '    int count = 3;', '    consume(count);', '  }', '  return count;', '}',
  'int other() {', '  return count;', '}'
].join('\n');
for(const size of [1,2,3,4,768]){
  for(const [row,expected] of [[3,2],[5,4],[7,2],[10,0]])at(shadow,'cpp','count',row,expected,size);
  at(shadow,'cpp','seed',2,1,size);
}
const py='gain = 1\ndef a(gain: int):\n    return gain\ndef b():\n    return gain\n# gain = 99\ns = "gain"';
at(py,'python','gain',2,1);at(py,'python','gain',4,0);
at(py,'python','gain',5);at(py,'python','gain',6);
const sv='module A;\nlogic ready;\nendmodule\nmodule B;\nassign x = ready;\nendmodule';
at(sv,'systemverilog','ready',4,undefined,2);
const ansi='module ADC #(parameter int WIDTH=8)(input logic clk, input logic [7:0] data, valid, output logic ready);\nassign ready = valid && data[0];\nendmodule';
assert.equal(at(ansi,'systemverilog','data',1,0).width,'8 bit');
assert.equal(at(ansi,'systemverilog','valid',1,0).kind,'输入端口');
assert.equal(at(ansi,'systemverilog','WIDTH',0,0).kind,'参数');
const hidden='// byte count\nint total = 2;\n/* total\nint total = 3;\n*/\nreturn total;';
at(hidden,'cpp','total',3);
assert.equal(at(hidden,'cpp','total',5,1).docs,'byte count');
at('def run(计数: int):\n    return 计数','python','计数',1,0);
at('int Aa = 2;\nint BB = 3;\nreturn Aa;','c','Aa',2,0); // Same bucket key.
at('function demo(arg) {\n  return arg;\n}\nreturn arg;','javascript','arg',3);
at('logic [15:0] data;\n// data\nstring msg="data";','systemverilog','data',1);
at('logic [15:0] data;\n// data\nstring msg="data";','systemverilog','data',2);
at('int count;\nconsume(count);\n','cpp','count',1,0);
assert.equal(at(ansi,'systemverilog','valid',1,0).width,'8 bit');
assert.equal(at('wire [3:0][1:0][15:0] bus;\nassign data = bus;','systemverilog','bus',1,0).width,'128 bit');
assert.equal(at('input logic [WIDTH-1:0] mask;\nassign data = mask;','systemverilog','mask',1,0).width,'[WIDTH-1:0]');
at('def run(input, signal):\n    return input + signal','python','input',1,0);
at('int foo(int input) {\n return input;\n}','cpp','input',1,0);
at('const output = 0;\nreturn output;','javascript','output',1,0);
at('export parameter=1\n# echo $parameter','bash','parameter',1);
at('int count;\n'+(' '.repeat(20000))+'return count;','cpp','count',1,0);
at('int a = 5;'.repeat(3000)+'int after = a;\nreturn after;','cpp','after',1,0);
console.log('PASS '+ids.size+' language IDs, declaration offsets, nested scopes, case folding, comments, strings, role, width and block boundaries');
