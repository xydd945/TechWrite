'use strict';
// The bundled worker already contains the same cells and discrete-event
// engine as DigitalJS. Give our dedicated worker a local entry point instead
// of sending addGate/addLink postMessages for each cell in a large design.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../ui/vendor/hdl/digitaljs');
const dest=path.join(dir,'821.main.js');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const hook=[
  ['self.onmessage=t=>{const e=t.data;"arg"in e?Ui[e.type](e.arg):"args"in e?Ui[e.type].apply(Ui,e.args):Ui[e.type]()}',
   'clearInterval(Ui._sender);self.dwDigitalReady({engine:Ui,cells:s,Vector:u.Vector3vl})'],
  ['o.p=t})(),(()=>{var t={821:1}', 'o.p=new URL("../vendor/hdl/digitaljs/",self.location.href).href})(),(()=>{var t={821:1}']
];
const archive=process.argv[2];
let source;
if(archive&&archive!=='--check'){
  const get=file=>require('node:child_process').execFileSync('tar',['-xOf',archive,'package/dist/'+file],{maxBuffer:4*1024*1024});
  assert.equal(hash(get('main.js')),'abca664efa46e96e92227806665cdb878d06a4720520c115c8fd37f35f3c2a28');
  assert.equal(hash(get('285.main.js')),hash(fs.readFileSync(path.join(dir,'285.main.js'))));
  source=get('821.main.js').toString('utf8');
}else{
  source=fs.readFileSync(dest,'utf8').replaceAll('\r\n','\n');
  for(const [from,to] of hook)source=source.replace(to,from);
}
assert.equal(hash(source),'e865b3b6c317cbb5881a3d57e1164fc284a6705a26b75248e188b5bae5b14e85');
for(const [from,to] of hook){
  assert.equal(source.split(from).length,2);
  source=source.replace(from,to);
}
if(archive&&archive!=='--check')fs.writeFileSync(dest,source,{flag:'wx'});
else assert.equal(fs.readFileSync(dest,'utf8').replaceAll('\r\n','\n'),source);
console.log('Verified DigitalJS 0.14.2 worker and local adapter',hash(source));
