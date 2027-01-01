#!/usr/bin/env node
'use strict';
// Never include local artwork, vendor animation runtimes or a cached profile
// in the transferable program ZIP. Only the unpacked local copy can opt in.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {root,version,read,pack}=require('../handbook/sources.cjs');
const {reserve}=require('../handbook/build.cjs');
const digest=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
const {payload,verify}=require('../handbook/portable.cjs');
const sidecar='DigWriter-Avatars.dwpack';
async function make(label){
  const preview=require('./desktop-preview-profile.cjs')(label);
  assert(preview&&/^[a-z0-9-]{1,24}$/.test(label.slice(preview.prefix.length)));
  const {identity}=preview;
  reserve(root);
  const dir=path.join(root,'.tmp-build','dual-'+label);
  assert.equal(fs.realpathSync(dir).toLowerCase(),dir.toLowerCase());
  const load=name=>fs.readFileSync(path.join(dir,name));
  assert.equal(load('.owner').toString(),'DigWriter dual build '+label);
  const cfg=JSON.parse(load('src-tauri/tauri.conf.json'));
  assert.equal(cfg.identifier,'com.digwriter.'+identity.toLowerCase());assert.equal(cfg.version,version);
  const code=load('src-tauri/src/main.rs').toString();
  assert(code.includes('DigWriter.'+identity)&&code.includes('DigWriter-'+identity)&&!code.includes('    migrate_legacy_app_dirs();'));
  if(['wavepreview','rtlpreview','engpreview'].includes(preview.prefix)){
    // Reproduce just the three identity changes made by dual-build. Reject
    // a stale binary even when the only change is in early WebView startup.
    const expected=read('src-tauri/src/main.rs').toString()
      .replace('DigWriter.SingleInstance','DigWriter.'+identity)
      .replace('    migrate_legacy_app_dirs();','    // Preview uses a private profile. Do not migrate production data.')
      .replace('home.join("Documents").join("DigWriter");','home.join("Documents").join("DigWriter-'+identity+'");');
    const textHash=value=>digest(Buffer.from(value.replaceAll('\r\n','\n')));
    assert.equal(textHash(code),textHash(expected),'Rebuild for src-tauri/src/main.rs');
  }
  const extra=preview.prefix!=='fsdbpreview'?['ui/js/chat-diagram.js','ui/js/chat-markdown.js','ui/css/chat-markdown.css','ui/js/code-block-input.js',
    'ui/js/ai-chat.js','ui/js/ai-context.js','ui/js/agent.js','ui/js/app.js','ui/js/automd.js','ui/js/markdown.js','ui/css/workbench.css']:[];
  if(preview.prefix==='rtlpreview')extra.push('ui/js/rtl-instance-core.js','ui/js/rtl-instance.js',
    'ui/js/trace-native.js','src-tauri/src/wave_service.rs','src-tauri/src/wave_service/fsdb.rs',
    'ui/css/rtl-instance.css','ui/js/hdl.js','ui/js/hdl-design.js','ui/js/file-outline.js','ui/js/remote-workspace.js');
  if(preview.prefix==='engpreview'){
    for(const rel of ['ui/js','ui/css','ui/assets/engineering','device-core/src','src-tauri/src']){
      for(const name of fs.readdirSync(path.join(root,rel),{recursive:true})){
        const file=rel+'/'+name.replaceAll('\\','/');
        if(file!=='src-tauri/src/main.rs'&&fs.statSync(path.join(root,file)).isFile()&&/\.(rs|css|js|json|txt)$/.test(name))extra.push(file);
      }
    }
    for(const file of ['src-tauri/Cargo.toml','src-tauri/Cargo.lock','device-core/Cargo.toml']) {
      const canonical=read(file).toString('utf8').replaceAll('\r\n','\n');
      const staged=load(file).toString('utf8').replaceAll('\r\n','\n');
      assert.equal(staged,canonical+(file==='src-tauri/Cargo.toml'?'\n[[bin]]\nname = "'+preview.binary+'"\npath = "src/main.rs"\n':''),file);
    }
    for(const name of ['digwriter-server-windows-x64.exe','digwriter-server-linux-x64']){
      assert.equal(digest(load('bin/digwriter-server/'+name)),digest(read('src-tauri/resources/digwriter-server/'+name)));
    }
  }
  if(preview.prefix==='wavepreview')extra.push('ui/js/hdl.js','ui/js/hdl-wave.js','ui/js/scope.js',
    'ui/js/wave-browser.js','ui/css/wave-browser.css','ui/js/wave-roster.js','ui/js/trace-native.js',
    'ui/js/desk-wave.js','ui/js/desk-pair.js','ui/js/wave-deck.js','ui/js/wave-picker.js','ui/js/wave-measure.js',
    'ui/js/wave-formula.js','ui/js/wave-lab.js','ui/js/wave-drafts.js','ui/js/logic-plan.js','ui/js/trace-wire.js',
    'ui/js/protocol-tracks.js','ui/js/protocol-setup.js','ui/js/spectrum-chart.js','ui/js/spectrum-panel.js',
    'ui/js/menubar.js','ui/js/help.js','ui/js/glyph.js','ui/js/tasks.js','ui/js/code-navigation.js','ui/js/features.js',
    'ui/js/screens.js','ui/js/regmap.js','ui/js/panel-documents.js','ui/js/nodegraph.js','ui/js/text-query.js',
    'ui/js/pdfview.js','ui/js/hdl-workflow.js','ui/js/remote-workspace.js','ui/js/remote.js','ui/js/workspace.js',
    'ui/css/layout-studio.css','ui/css/tasks.css','ui/css/wave-analytics.css','ui/vendor/editor/source.js',
    'ui/js/mermaid.js','ui/js/diagram-zoom.js','ui/css/diagram-zoom.css',
    'ui/js/dock.js','ui/js/assistant-gallery.js','ui/js/setup-preferences.js','src-tauri/src/setup_preferences.rs',
    'ui/js/assistant-model.js','ui/js/assistant-catalog.js','ui/js/assistant-preview.js','ui/css/assistant-preview.css',
    'ui/js/hdl-engine.js','ui/js/hdl-scene.js','ui/js/hdl-scene.worker.js','ui/css/hdl-scene.css',
    'ui/js/hdl-net-geometry.js','ui/js/hdl-net-paint.js','ui/js/hdl-net-simulation.js','ui/js/hdl-layout.js',
    'ui/js/hdl-synth.script.js','ui/js/hdl-synth.worker.js','ui/js/hdl-panels.js','ui/js/project-deck.js',
    'ui/js/verification.js','ui/js/content-desk.js','ui/js/workbench.js','ui/vendor/hdl/digitaljs/821.main.js',
    'sdk/hdl/Makefile','src-tauri/src/hdl_tasks.rs',
    'src-tauri/src/wave_service.rs','src-tauri/src/wave_service/spectrum.rs',
    'wave-core/src/spectrum.rs','wave-core/src/spectrum/plot.rs');
  for(const file of [...extra,'ui/js/assistant-menu.js','ui/js/assistant-pack.js','ui/js/layout-studio.js','ui/index.html','ui/js/assistant-live2d.js','ui/js/assistant-orb.js','ui/js/assistant-bounds.js',
    'ui/js/assistant-pack-render.js','ui/js/trace-adapter.js','ui/js/find.js','ui/js/terminal.js','ui/js/html-reader.js','ui/js/run-log.js',
    'ui/css/app.css','ui/css/assistant-orb.css','ui/css/assistant-character.css','ui/css/assistant-gallery.css','src-tauri/src/wave_service/fsdb.rs']){
    const normalize=b=>b.toString('utf8').replaceAll('\r\n','\n');
    assert.equal(digest(Buffer.from(normalize(load(file)))),digest(Buffer.from(normalize(read(file)))),'Rebuild for '+file);
  }
  const inputs=await payload(true);
  const exe=load('bin/dig-writer.exe');
  assert.equal(exe.subarray(0,2).toString(),'MZ');
  const target=preview.prefix==='engpreview'?'.tmp-build/dual-target':'src-tauri/target';
  assert.equal(digest(exe),digest(read(target+'/release/'+preview.binary+'.exe')));
  assert.notEqual(digest(exe),digest(inputs.get('dig-writer.exe')));
  inputs.set('dig-writer.exe',exe);
  inputs.set('PREVIEW.md',read(preview.guide));
  if(preview.prefix==='rtlpreview')inputs.set('RTL-Example/rtl_instance_demo.sv',read('docs/example/rtl-instance/rtl_instance_demo.sv'));
  for(const name of inputs.keys()){
    assert(!name.match(/\.dwpack$|\.moc3?$|\.digwriter|lumi\.json$/i));
  }
  const labelDir=preview.directory(version);
  const stage=process.argv.includes('--stage');
  const dist=stage?path.join(dir,'review'):path.join(root,'dist');
  if(stage)fs.mkdirSync(dist);
  const dest=path.join(dist,labelDir),zip=dest+'.zip';
  const sums=dest+'.sha256.txt';
  assert.equal(fs.realpathSync(dist).toLowerCase(),dist.toLowerCase());
  for(const item of [zip,dest,sums])assert(!fs.existsSync(item),'Refusing to replace '+item);
  const bytes=await pack(inputs);
  await verify(bytes,inputs);
  reserve(root);
  fs.mkdirSync(dest);
  for(const [name,b] of inputs){
    const file=path.resolve(dest,name);
    assert(file.startsWith(dest+path.sep));
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,b,{flag:'wx'});
    assert.equal(digest(fs.readFileSync(file)),digest(b),name);
  }
  const local={};
  if(fs.existsSync(path.join(dir,'bin',sidecar))){
    const receipt=require('./check-avatar-pack.cjs').verify(path.join(dir,'bin'));
    assert.equal(receipt.entries,5);assert.equal(receipt.incomplete.length,0);
    fs.copyFileSync(path.join(dir,'bin',sidecar),path.join(dest,sidecar),fs.constants.COPYFILE_EXCL);
    assert.equal(digest(fs.readFileSync(path.join(dest,sidecar))),receipt.sha256);
    local[sidecar]=receipt.sha256;
  }
  fs.writeFileSync(zip,bytes,{flag:'wx'});
  assert.equal(digest(fs.readFileSync(zip)),digest(bytes));
  const report={[path.basename(zip)]:digest(bytes),[labelDir+'/dig-writer.exe']:digest(exe)};
  for(const [name,hash] of Object.entries(local))report[labelDir+'/'+name]=hash;
  fs.writeFileSync(sums,Object.entries(report).map(([name,hash])=>hash+'  '+name).join('\n')+'\n',{flag:'wx'});
  console.log(JSON.stringify({zip:bytes.length,files:inputs.size,...report}));
}
make(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1});
