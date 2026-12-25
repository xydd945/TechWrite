// Apply only to the pinned DigitalJS artifact. Small adapter hooks expose
// its own bundled ELK class to a classic Worker and route the layout call.
// The graph exporter, ELK library and DigitalJS geometry importer stay intact.
const path=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const filename=path.resolve(__dirname,'../ui/vendor/hdl/digitaljs/main.js');
const changes=[
  ['},{},[3])(3)},3041(t,n,e){','},{},[3])(typeof document==="undefined"&&typeof importScripts==="function"?2:3)},3041(t,n,e){'],
  ['e.m=t,e.n=t=>', 'if(typeof document==="undefined"&&typeof importScripts==="function")return{ELK:e(2954)};e.m=t,e.n=t=>'],
  ['(new bp).layout(n).then(n=>{!function(t,n){t.startBatch("layout")',
   '(window.SF?.hdlLayout?.route(t,n,bp)??(new bp).layout(n)).then(n=>{!function(t,n){t.startBatch("layout")']
];
const file=fs.readFileSync(filename,'utf8').replace(/\r\n/g,'\n');
const hash=s=>createHash('sha256').update(s).digest('hex');
const original=changes.reduce((s,[from,to])=>s.replace(to,from),file);
if(hash(original)!=='abca664efa46e96e92227806665cdb878d06a4720520c115c8fd37f35f3c2a28')
  throw Error('DigitalJS bundle changed. Review the worker entry and graph interchange first.');
const patched=changes.reduce((s,[from,to])=>{
  if (s.split(from).length!==2) throw Error('DigitalJS hook mismatch');
  return s.replace(from,to);
},original);
if (file!==patched) {
  if (process.argv.includes('--check')) throw Error('Missing DigitalJS worker hooks');
  fs.writeFileSync(filename,patched);
}
console.log('DigitalJS 0.14.2 + Worker bridge '+hash(patched));
