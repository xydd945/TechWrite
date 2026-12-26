#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const parse=require('./editor-bundle/patch-index.cjs');
(async()=>{
  const patch=[
    'diff --git a/时序.md b/时序.md','--- a/时序.md','+++ b/时序.md',
    '@@ -1,3 +1,4 @@',' 时钟','--- old','+++ new','+ADC_CLK',' unchanged ',
    '@@ -19 +20,0 @@','-removed','\\ No newline at end of file',
    'diff --git a/board b/board','--- /dev/null','+++ b/board','@@ -0,0 +1 @@','+BUS[31]\t测试',''
  ].join('\n');
  const result=await parse(patch);
  assert.equal(result.rows.join('\n'),patch);
  assert.deepEqual(result.hunks,[4,10,16]);
  assert.equal(result.additions,3);
  assert.equal(result.deletions,2);
  assert.deepEqual(Array.from(result.kind),[4,4,4,3,0,2,1,1,0,3,2,0,4,4,4,3,1,0]);
  assert.deepEqual(Array.from(result.before.slice(4,13)),[1,2,0,0,3,0,19,0,0]);
  assert.deepEqual(Array.from(result.after.slice(4,13)),[1,0,2,3,4,0,0,0,0]);
  assert.equal(result.after[16],1);
  assert.equal((await parse('Binary files a and b differ')).hunks.length,0);
  const large=Array(10000).fill('@@ -1 +1 @@\n-旧值\n+新值').join('\n');
  assert.equal((await parse(large)).hunks.length,10000);
  let steps=0;
  assert.equal(await parse(large,async()=>++steps<3),null);
  assert.equal(steps,3);
  console.log('PASS exact unified diff text, counts, coordinates, large patches and cancellation');
})().catch(error=>{console.error(error);process.exitCode=1;});
