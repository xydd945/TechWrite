'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {JSDOM}=require('jsdom');
const marked=require('../ui/vendor/marked.min.js');
const JSZip=require('../ui/vendor/drawio/js/jszip/jszip.min.js');
const {root,guide,demo,media,version,chapters,lessons,notices,read,resolveLink}=require('./handbook/sources.cjs');
const {slug}=require('./handbook/render.cjs');
const {pack}=require('./handbook/sources.cjs');
const portable=require('./handbook/portable.cjs');
const {build,digest}=require('./handbook/build.cjs');
const {verify}=require('./workbench/media/collect.cjs');

function links(files) {
  const docs=chapters.map(r=>r.file).concat(lessons.filter(n=>n.endsWith('.md')));
  const headings=new Map(),refs=[];
  for(const f of docs) {
    const body=files.get(f).toString('utf8');
    const names=new Set();
    const ast=marked.lexer(body);
    marked.walkTokens(ast,token=>{
      if(token.type==='heading')names.add(slug(token.text));
      if(token.type==='html') {
        for(const m of token.text.matchAll(/<a\s+id="([^"]+)"/g))names.add(m[1]);
        for(const m of token.text.matchAll(/(?:href|src)="([^"]+)"/g))refs.push([f,m[1]]);
      }
      if(token.href)refs.push([f,token.href]);
    });
    headings.set(f,names);
  }
  const directories=new Set([demo,demo+'rtl/','licenses/']);
  for(const [file,href] of refs) {
    const target=resolveLink(file,href);
    if(target.url)continue;
    assert.ok(directories.has(target.file)||files.has(target.file),file+' → '+href+' missing from archive');
    if(target.anchor)assert.ok(headings.get(target.file)?.has(target.anchor),file+' → '+href+' unknown heading');
  }
  for(const file of fs.readdirSync(path.join(root,guide)).filter(f=>f.endsWith('.md')))
    assert.ok(docs.includes(guide+file),'Add new chapter '+file);
  for(const link of ['../outside.md','C:/profile/a.md','javascript:void(0)','//example.com','https://user@example.com/'])
    assert.throws(()=>resolveLink('README.md',link));
  console.log(refs.length,'source links checked');
}

// Use a temporary copy, never the developer's README or release manifest.
function releaseCopy() {
  const qa=path.join(root,'.tmp-build','qa');
  fs.mkdirSync(qa,{recursive:true});
  const work=fs.mkdtempSync(path.join(qa,'book-'));
  const script=path.join(work,'tools','release-docs.mjs');
  const md=path.join(work,'README.md');
  const manifest=path.join(work,'input.json');
  try {
    fs.mkdirSync(path.dirname(script));
    fs.writeFileSync(script,read('tools/release-docs.mjs'));
    const original=read('README.md').toString('utf8');
    fs.writeFileSync(md,original);
    const section=/<!-- digwriter-version -->[\s\S]*?<!-- \/digwriter-version -->/g;
    assert.equal(original.match(section)?.length,1);
    fs.writeFileSync(manifest,JSON.stringify({version:'9.98.76',oldVersion:version,date:'2026-12-26',summary:'版本说明 $& 与图纸'}));
    const update=()=>{
      execFileSync(process.execPath,[script,'readme',manifest],{cwd:work,windowsHide:true});
      return fs.readFileSync(md,'utf8');
    };
    const once=update();
    assert.ok(once.includes('**v9.98.76**')&&once.includes('版本说明 $& 与图纸'));
    assert.equal(once.replace(section,''),original.replace(section,''));
    assert.equal(once,update());
  } finally {
    for(const f of [script,md,manifest])if(fs.existsSync(f))fs.unlinkSync(f);
    if(fs.existsSync(path.dirname(script)))fs.rmdirSync(path.dirname(script));
    fs.rmdirSync(work);
  }
}

async function verifyArchive(bytes,names,rebase=f=>f) {
  const zip=await JSZip.loadAsync(bytes,{checkCRC32:true});
  assert.deepEqual(Object.keys(zip.files).sort(),names.map(rebase).sort());
  for(const name of names) {
    const entry=zip.file(rebase(name));
    assert.equal(digest(await entry.async('nodebuffer')),digest(read(name)),name);
  }
}

async function main() {
  const manifest=verify();
  const runtime=require('./handbook/resources.cjs');
  const compact=runtime.runtime(),all=runtime.runtime(true);
  assert.ok(compact.length>0 && compact.length<all.length);
  assert.ok(compact.every(f=>all.includes(f)&&!f.match(/\/(?:xserver|xorg)\//i)));
  for(const path of ['xserver/vcxsrv.exe','xorg/Xming.exe','digwriter-server/digwriter-server-linux-x64'])
    assert.ok(all.includes('src-tauri/resources/'+path),path);
  const setup=runtime.installer();
  assert.deepEqual(JSON.parse(setup.inventory),all.map(f=>f.slice('src-tauri/resources/'.length)));
  assert.equal(setup.source.toString().trim().split(/\r?\n/).length,all.length);
  assert.doesNotMatch(setup.source.toString(),/\*|\.log"|[a-z]:\\Users\\/i);
  const script=read('src-tauri/inno/DigWriter.iss').toString();
  assert.ok(script.includes('#include OutputDir + "\\package-resources.iss"'));
  assert.ok(!script.includes('..\\resources\\*'));
  assert.ok(read('tools/release.ps1').toString().includes('check-publisher.ps1'));
  const {book,atlas,copyright,files}=await build();
  links(files);
  // Scan text before it is stored as a base64 download. Never log matching
  // values in test results. Inspect screenshots separately before collection.
  for(const [file,bytes] of files) {
    if(!/\.(json|md|txt|sv|cir|cjs|drawio)$/i.test(file))continue;
    const local=/(?:[a-z]:[\\/]+Users[\\/]+(?!User[\\/]|Public[\\/])[^\s\\/]+|file:\/\/\/[A-Za-z]:|-----BEGIN (?:OPENSSH |RSA )?PRIVATE KEY-----|authorization:\s*bearer\s+\S{15,})/i;
    assert.ok(!local.test(bytes.toString('utf8')),'Review offline attachment '+file);
  }
  assert.equal(manifest.length,90);
  for(const name of ['assistant-control.png','engineering-links.png','engineering-design.png','wave-appearance.png','network-monitor.png','pcie-monitor.png'])assert(manifest.some(row=>row.name===name));
  for(const name of ['dual-layout.png','dual-narrow.png','wave-box-zoom.png','html-report.png','verification-matrix.png','studio-preview.png','studio-companion.png','studio-quick.png','map-hdl.png','map-markdown.png','map-pair.png','map-log.png','map-pdf.png','fsdb-interactive.png','find-replace.png','assistant-follow.png'])assert(manifest.some(row=>row.name===name));
  assert(chapters.some(c=>c.id==='dual-workbench'));
  assert(chapters.some(c=>c.id==='dual-validation'));
  for(const name of ['code-settings','atlas-rename','workbench-actions','sdk-panel','python-debug','protocol-tracks','protocol-mapping','protocol-error','screen-picker','detached-wave','measurement','spectral-analysis','spectral-setup','atlas-link','signal-expression','memory-map','fsm','interactive-sim','wave-menu','wave-context','wave-tools','groups','network-lab','serial-lab','pcie-lab','project-flow','project-menu','project-targets'])assert.ok(manifest.some(frame=>frame.name===name+'.webp'));
  assert.ok(manifest.some(frame=>frame.name==='x11-menu.webp'));
  assert.ok(manifest.some(frame=>frame.name==='remote-connect.webp'));
  assert.ok(manifest.some(frame=>frame.name==='setup-reinstall.png'));
  for(const name of ['hover-term.webp','hover-note.webp'])assert.ok(manifest.some(frame=>frame.name===name));
  assert.ok(manifest.some(frame=>frame.name==='panel-menu.webp'));
  assert.ok(manifest.some(frame=>frame.name==='graph-canvas.webp'));
  assert.equal(typeof version,'string');
  const text=book.toString();
  assert.doesNotMatch(text,/file:\/\/|[a-z]:[\\/]Users[\\/][^<"\s]+|\.tmp-workbench[\\/]profiles[\\/][a-z][\w-]{12,}/i);
  const {window}=new JSDOM(text);
  const d=window.document;
  try {
    const items=selector=>Array.from(d.querySelectorAll(selector));
    const assets=JSON.parse(d.getElementById('assets').textContent);
    assert.equal(items('script').length,2);
    assert.equal(items('script[src],link[rel=stylesheet],iframe,object,form,embed,[style],[onload],[onclick]').length,0);
    const meta=d.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
    for(const name of ['script','style']) {
      const code=d.querySelector(name+':not([type])').textContent;
      assert.ok(meta.includes(name+"-src 'sha256-"+digest(code)+"'"));
    }
    assert.ok(meta.includes("default-src 'none'") && meta.includes("connect-src 'none'"));
    assert.equal(items('article').length,chapters.length);
    assert.equal(items('.flow svg').length,2);
    assert.equal(items('code.language-mermaid').length,0);
    const ids=items('[id]').map(el=>el.id);
    assert.equal(ids.length,new Set(ids).size,'duplicate id');
    for(const link of items('a[href]')) {
      const href=link.getAttribute('href');
      if(href==='#attachment')assert.ok(Object.hasOwn(assets,link.dataset.file));
      else if(href.startsWith('#'))assert.ok(d.getElementById(href.slice(1)),href);
      else assert.ok(/^https?:\/\//.test(href)&&link.rel.includes('noreferrer')&&link.rel.includes('noopener'),href);
    }
    for(const img of items('img')) {
      if(img.dataset.image)assert.ok(assets[img.dataset.image] && img.alt && img.width && img.height);
      else assert.ok(img.id==='photo'||img.getAttribute('src')?.startsWith('data:image/'));
    }
    for(const {name} of manifest) assert.ok(Object.hasOwn(assets,media+name),name);
    assert.ok(Object.hasOwn(assets,'docs/example/rtl-instance/rtl_instance_demo.sv'),'Offline RTL example');
    for(const [file,data] of Object.entries(assets)) {
      const buf=Buffer.from(data.split(',')[1],'base64');
      const source=file==='Atlas.zip'?atlas:file==='DigWriter-Licenses.zip'?copyright:files.get(file);
      assert.equal(digest(buf),digest(source),file);
    }
    await verifyArchive(atlas,lessons,f=>'Atlas/'+f.slice(demo.length));
    // The portable edition uses text paths for build-only dependencies.
    const legal=await JSZip.loadAsync(copyright,{checkCRC32:true});
    const legalFiles=[...notices,'THIRD_PARTY_NOTICES.md'];
    assert.deepEqual(Object.keys(legal.files).sort(),legalFiles.sort());
    for(const file of notices)
      assert.equal(digest(await legal.file(file).async('nodebuffer')),digest(files.get(file)),file);
    for(const file of legalFiles.filter(n=>n.endsWith('.md'))) {
      const source=await legal.file(file).async('string');
      marked.walkTokens(marked.lexer(source),t=>{
        if(!t.href)return;
        const {file:name,url}=resolveLink(file,t.href);
        assert.ok(url || legalFiles.includes(name),'Missing offline licence '+name);
      });
    }
  } finally {window.close();}
  const fixture=new Map([['DigWriter-Guide.html',Buffer.from('示例')],['路径/文件.md',Buffer.from('Atlas')],['图册.zip',atlas]]);
  const checked=await pack(fixture);
  await portable.verify(checked,fixture);
  await assert.rejects(()=>pack(new Map([['../escaped.md',Buffer.from('x')]])));
  await assert.rejects(()=>portable.verify(checked,new Map([...fixture,['extra.md',Buffer.from('x')]])));
  assert.equal(digest(await pack(fixture)),digest(checked),'stable ZIP timestamps');
  releaseCopy();
  console.log(chapters.length,'offline chapters,',manifest.length,'verified images,',lessons.length,'project files');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
