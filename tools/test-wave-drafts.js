'use strict';
const {compact,allowed}=require('../ui/js/wave-drafts');
const assert=require('node:assert/strict');
for(const kind of ['remote','temporary']){
  assert(!allowed(kind,{disk:true,remoteDisk:true}));
  assert(!allowed(kind,{disk:false,[kind+'Drafts']:true}));
  assert(allowed(kind,{disk:true,[kind+'Drafts']:true}));
}
const w=(at,last,values,name='en')=>({name,at,last,values});
assert.deepEqual(compact([w('0','9999999999999999',['0','1']),w('2','4',['x'])]),[
  w('0','1',['0','1']),w('5','9999999999999999',['1','0']),w('2','4',['x'])]);
assert.deepEqual(compact([w('3','7',['0']),w('1','9',['1'])]),[w('1','9',['1'])]);
console.log('PASS sparse patches, overlap phase, big indices and separate permissions');
