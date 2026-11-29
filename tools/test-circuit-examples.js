const fs=require('fs'), path=require('path');
const { JSDOM } = require('jsdom');
const root=process.cwd();
const circuits=path.join(root,'ui/circuitjs/circuitjs117/circuits');
const manifest=JSON.parse(fs.readFileSync(path.join(circuits,'manifest.json'),'utf8'));
let checks=0;
function ok(cond,msg){ checks++; if(!cond){ console.error('FAIL:',msg); process.exitCode=1; } }
ok(manifest.groups.length===22,'22 groups, got '+manifest.groups.length);
const items=manifest.groups.flatMap(g=>g.items.map(i=>({...i,group:g.title})));
ok(items.length===366,'366 items, got '+items.length);
const seen=new Set(); let missing=[];
for(const it of items){ if(seen.has(it.file)) console.error('dup',it.file); seen.add(it.file); if(!fs.existsSync(path.join(circuits,it.file))) missing.push(it.file); }
ok(missing.length===0,'all files exist, missing: '+missing.slice(0,5).join(','));
ok(items.find(i=>i.file==='ohms.txt').label==='欧姆定律','ohms label localized');
ok(items.find(i=>i.file==='555square.txt'),'555 example included');
ok(items.some(i=>i.file==='adder4-sc.txt'),'XML-format example included');
const bundleDir=path.join(root,'ui/circuitjs/circuitjs117');
const chunkRefs=[...new Set([
  ...[...fs.readFileSync(path.join(bundleDir,'circuitjs-DVDxoNUg.js'),'utf8')
    .matchAll(/["'`]\.\/([A-Za-z0-9_$\-]+-[A-Za-z0-9_\-]{8,}\.js)["'`]/g)].map(m=>m[1]),
  ...[...fs.readFileSync(path.join(bundleDir,'circuitjs-Be1vqlxU.js'),'utf8')
    .matchAll(/"\.\/([A-Za-z0-9_$\-]+-[A-Za-z0-9_\-]{8,}\.js)"/g)].map(m=>m[1])
])];
const missingChunks=chunkRefs.filter(n=>!fs.existsSync(path.join(bundleDir,n)));
ok(chunkRefs.length>=140,'lazy chunk refs found: '+chunkRefs.length);
ok(missingChunks.length===0,'element chunks present, missing: '+missingChunks.slice(0,5).join(','));

const dom=new JSDOM(`<!doctype html><body>
<div id="circuit-panel"><div id="circuit-lab-path"></div>
<select id="circuit-lab-example"><option value="">示例电路…</option><option value="ohms.txt">欧姆定律</option></select>
<button id="circuit-lab-save"></button><button id="circuit-lab-saveas"></button>
<button id="circuit-lab-snapshot"></button><button id="circuit-lab-analysis"></button>
<button id="circuit-lab-insert"></button></div>
<section id="circuit-pane" class="pane hidden"><iframe id="circuit-lab-frame" src="about:blank" data-src="circuitjs/circuitjs.html"></iframe></section></body>`, {url:'http://localhost/', runScripts:'outside-only'});
const w=dom.window;
w.SF={ toast(){}, api:{}, appActions:{} };
w.fetch=function(){ return Promise.resolve({ ok:true, json:()=>Promise.resolve(manifest) }); };
const src=fs.readFileSync(path.join(root,'ui/js/circuitlab.js'),'utf8');
w.eval(src);
setTimeout(()=>{
  const sel=w.document.getElementById('circuit-lab-example');
  const groups=sel.querySelectorAll('optgroup');
  const options=sel.querySelectorAll('option');
  ok(groups.length===22,'DOM optgroups 22, got '+groups.length);
  ok(options.length===367,'DOM options 367 (含占位), got '+options.length);
  ok(sel.querySelector('option[value="ohms.txt"]').textContent==='欧姆定律','DOM ohms label');
  ok(sel.options[0].textContent==='示例电路…','placeholder kept');
  console.log(checks+' checks passed');
}, 50);

