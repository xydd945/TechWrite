'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {apply,marker}=require('../ui/js/setup-preferences.js');
const token=randomUUID();
const geometry='dw.lab.studio.geometry.v1.["Atlas","host","/tmp/lab"]';
const item=(data)=>JSON.stringify(data);
const safe={
  'sf-desk-workspace':'Atlas',
  'sf-desk-annotations-v1:Atlas':'notes',
  'sf-desk-dock-layouts':'user saved layout',
  'dw.lab.assistant.history':'chat',
  'dw.lab.studio.hosts.v1':'profile',
  'dw.lab.code.snippets':'snippet',
  'dw.lab.wave.drafts':'changed samples',
  'sf-desk-term-tables-v1:Atlas':'terms',
  'sf-desk-xserver-cmd':'my-x-server',
  'dw.lab.sim.session':'Atlas session',
  'unknown':'retained'
};
const initial={
  ...safe,'sf-desk-theme':'light','sf-desk-motion':'off','sf-desk-dock-layout.dual.1.previous':'old',
  'sf-desk-syntax-theme':'iris','sf-desk-tip-variable':'0',
  'dw.lab.tab-order.v1.["Atlas","content"]':item({categories:['wave','file:pdf']}),
  'dw.lab.document.map.v1':item({map:false}),
  'dw.lab.code.preferences':item({spaces:2}),
  'sf-desk-settings':item({'sf-desk-panel-font':18,'sf-desk-plugins':{custom:true},'sf-desk-xserver-args':'keep'}),
  'dw.lab.studio.presets.v1':item({default:'hdl',shortcuts:{hdl:'Ctrl+9'},mine:[{id:'my'}],fav:['wave']}),
  'dw.lab.assistant.orb.v1':item({opacity:20,style:'custom',image:'local-image',x:0,motion:0}),
  'dw.lab.assistant.pack.choice.v1':item({selected:'example',favorites:['my-model']}),
  [geometry]:item({layouts:{hdl:{}},current:'hdl',default:'code',migrated:true})
};
function fixture(){
  const data=new Map(Object.entries(initial));
  return {
    get length(){return data.size},key:i=>[...data.keys()][i],getItem:k=>data.get(k)??null,
    setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k),snapshot:()=>Object.fromEntries(data)
  };
}
const state=fixture();
for(const invalid of [undefined,'','1234',false,{},null,'0'.repeat(36)])assert.equal(apply(state,invalid),'ignored');
assert.deepEqual(state.snapshot(),initial);
assert.equal(apply(state,token),'reset');
assert.deepEqual(state.snapshot(),{
  ...safe,[marker]:token,
  'sf-desk-settings':item({'sf-desk-plugins':{custom:true},'sf-desk-xserver-args':'keep'}),
  'dw.lab.studio.presets.v1':item({mine:[{id:'my'}],fav:['wave']}),
  'dw.lab.assistant.orb.v1':item({image:'local-image'}),
  'dw.lab.assistant.pack.choice.v1':item({favorites:['my-model']}),
  [geometry]:item({migrated:true})
});
state.setItem('sf-desk-theme','new-choice');
assert.equal(apply(state,token),'applied');
assert.equal(state.getItem('sf-desk-theme'),'new-choice');
assert.equal(apply(state,randomUUID()),'reset');
assert.equal(state.getItem('sf-desk-theme'),null);
const broken=fixture(),set=broken.setItem;
broken.setItem=(k,v)=>{if(k===marker)throw Error('QuotaExceededError');set(k,v);};
assert.throws(()=>apply(broken,token),/QuotaExceededError/);
assert.deepEqual(broken.snapshot(),initial);
const corrupt=fixture();
corrupt.setItem('sf-desk-settings','{truncated');
assert.equal(apply(corrupt,token),'reset');
assert.equal(corrupt.getItem('sf-desk-settings'),'{truncated');
console.log('PASS preference allowlist, mixed records, private data preservation, idempotence and write failure rollback');
