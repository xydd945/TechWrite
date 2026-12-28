#!/usr/bin/env node
// Materialize a private copy of the app for real Windows WebView2 measurements.
// This script never modifies product sources, profiles or the default workspace.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const onlyUi = process.argv[2] === '--ui';
const volume = fs.statfsSync(root);
const required = onlyUi ? 20 : 28;
if (volume.bavail * volume.bsize < required * 1024 ** 3)
  throw Error('Benchmark preparation requires '+required+' GiB of free space on the build volume.');
const source = !onlyUi && process.argv[2] ? path.resolve(process.argv[2]) : root;
const work = path.join(root, '.tmp-workbench');
// A previous UI may have removed whole subtrees. Keep the reference build
// separate from the in-place edited UI used by -LiveUi.
const app = path.join(work, source===root?'app':'reference');
const rust = path.join(app, 'src-tauri');
function mirror(dir) {
  fs.cpSync(path.join(source, dir), path.join(app, dir), {
    recursive: true, filter: (src, dest) => {
      if (fs.statSync(src).isDirectory()) return true;
      return !fs.existsSync(dest) || !fs.readFileSync(dest).equals(fs.readFileSync(src));
    }
  });
}
function patch(relative, changes) {
  const file = path.join(rust, relative);
  let s = fs.readFileSync(file, 'utf8');
  for (const [pattern, replacement] of changes) {
    const next = s.replace(pattern, replacement);
    if (s === next) throw new Error(relative + ' injection failed: ' + pattern);
    s = next;
  }
  fs.writeFileSync(file, s);
}
mirror('ui');
// Private accessors exist only in the throwaway app. Leave boot and module code intact.
const appProbes=[
  'attachRendered','numberHeadings','rewriteImages','refreshTermHighlights','applyTermExclusions',
  'updateRegistersFor','renderFiguresPanel','renderSections','outline.buildFromMarkdown','outline.buildFromRoot',
  'decorateDocRegisters','updateCounts','viewChrome','syncOutlineContext','renderTabs',
  'updateSelectionCount','captureCurrent','setDocLoaded','syncGraphCitations',
  'updateNavHistoryUI','navSnapshot','updateTabMore','refreshOutline','setStatus',
  'syncEditorScrollbar','updateStickyHead','markdownNow','outline.updateActive','saveAnnotations',
  'captureViewAnchor','SF.listmap.enhance','SF.markdown.ensureHeadingIds','SF.tableResize.enhance','SF.previewCollapse.enhance',
  'SF.previewIndex.index'
];
const bridge=[
  '  SF.bench = { openFile, showTab, findTab, closeTab, closeAllTabs, saveNow, pollDocSignature,',
  '    setView, renderPreview, renderDoc, get current(){return current}, get tabs(){return tabs}, get kb(){return kbMap}, get viewer(){return pdfViewer} };',
  '  if (window.__benchConfig.scenario.startsWith("hover") || window.__benchConfig.scenario==="guidehover") SF.bench.hover={annotations:()=>annotations,addTerm(t){terms.push(t);invalidateTermNeedles();refreshTermHighlights();}};',
  '  if (window.__benchConfig.scenario.startsWith("ownership")) SF.bench.docs={ctxPasteInput,ctxInputSelection,ctxCutInput,insertImages,pasteTableFromCsv,editFigureCaption,undoAppEdit,replaceMarkdown,renameWorkspaceEntry,get dirty(){return dirty;}};',
  '  if (["mdprofile","regprofile","graphtrace"].includes(window.__benchConfig.scenario)) SF.bench.profile = function (wrap) {',
  ...appProbes.map(key=>'    if (typeof '+key.replaceAll('.','?.')+'==="function") '+key+'=wrap("'+key+'",'+key+');'),
  '  };',
  '  boot();',
  '})();'
].join('\n');
patch('../ui/js/app.js', [[/\n  boot\(\);\s*\}\)\(\);/, '\n'+bridge]]);
const graphProbes=['build','buildFileNodes','buildContentNodes','addAutoLinks','addExplicitLinks','addCitationNodes',
  'assignTreeParents','addTreeEdges','assignBranches','layout','layoutFileNodes','layoutTargetNodes','fieldRebuild',
  'startField','draw','drawCanvas','drawPixi','drawMinimap','resize','fieldStep','pixiSpatialBuild','paintCurveLayer','paintBatchedNodes','initialSettleStep'];
patch('../ui/js/nodegraph.js', [['    bindMinimap();', [
  '    if (window.__graphBench) {',
  ...graphProbes.map(key=>'      if (typeof '+key+'==="function") '+key+'=window.__graphBench("graph.'+key+'",'+key+');'),
  '    }','    bindMinimap();'].join('\n')]]);
if (fs.readFileSync(path.join(rust,'../ui/js/hdl.js'),'utf8').includes('function render(netlist, requestId)')) {
  patch('../ui/js/hdl.js',[
    ['      var nextCircuit = new dj.Circuit(displayNetlist(netlist));',
     '      var nextCircuit = window.__rtlTime ? __rtlTime("circuit",()=>new dj.Circuit(displayNetlist(netlist))) : new dj.Circuit(displayNetlist(netlist));'],
    ['      paper = circuit.displayOn(surface);',
     '      paper = window.__rtlTime ? __rtlTime("display",()=>circuit.displayOn(surface)) : circuit.displayOn(surface); if(window.__rtlCaptureGraph) __rtlCaptureGraph(circuit,paper,state.layout);']
  ]);
}
// Test-only timestamps are on a shared absolute clock so worker startup,
// parsing, packing and UI hand-off do not collapse into one measurement.
function instrumentWave() {
  const hdl=path.join(rust,'../ui/js/hdl.js');
  if(!fs.readFileSync(hdl,'utf8').includes('function setRecording(data)'))return;
  function change(name,before,after){
    const p=path.join(rust,'../ui/js/',name);
    const src=fs.readFileSync(p,'utf8');
    if(src.includes(before))fs.writeFileSync(p,src.replace(before,()=>after));
  }
  const stamp='performance.timeOrigin+performance.now()';
  change('hdl-vcd.js','const p=parser(),reader=e.data.stream()', 'const _parseStart='+stamp+';const p=parser(),reader=e.data.stream()');
  change('hdl-vcd.js','const trace=p.finish(),buffers=transfer(trace);',
    'const trace=p.finish(),_parsed='+stamp+',buffers=transfer(trace);trace.probe={start:_parseStart,parsed:_parsed,packed:'+stamp+',bufferBytes:buffers.reduce((a,b)=>a+b.byteLength,0)};');
  change('hdl.js','try{setRecording(data);}', 'if(data.probe){window.__recordingStats={...data.probe,received:'+stamp+'};}try{setRecording(data);}');
  change('hdl.js','    Object.assign(wave,{signals:data.',
    '    const _bench=window.__recordingStats;if(_bench)_bench.createdAt='+stamp+';\n    Object.assign(wave,{signals:data.');
  if(!fs.readFileSync(hdl,'utf8').includes('const _bench=window.__recordingStats'))throw Error('Missing waveform startup probe');
  change('hdl.js','    lab?.reset();\n    if(el.waveFilter)', '    if(_bench)_bench.rowsAt='+stamp+';\n    lab?.reset();\n    if(el.waveFilter)');
  change('hdl.js','    return traceSerial;', '    if(_bench)_bench.paintedAt='+stamp+';\n    return traceSerial;');
  change('hdl.js','    var model=wave.model=measureLanes();', '    const _timing=window.__benchWavePaint,_before=_timing?performance.now():0;\n    var model=wave.model=measureLanes();');
  change('hdl.js','    track.replaceChildren(svg);','    const _swap=_timing?performance.now():0;\n    track.replaceChildren(svg);if(_timing)_timing.push([_swap-_before,performance.now()-_swap]);');
}
instrumentWave();
if (onlyUi) process.exit(0);
for (const dir of ['src-tauri/src','src-tauri/capabilities','src-tauri/icons','src-tauri/resources',
  'src-tauri/Cargo.toml','src-tauri/Cargo.lock','src-tauri/build.rs','src-tauri/tauri.conf.json',
  'remote-proto/src','remote-proto/Cargo.toml']) mirror(dir);
if(fs.existsSync(path.join(source,'sdk/simulation/session.py')))mirror('sdk/simulation');
if(fs.existsSync(path.join(source,'sdk/hdl/Makefile')))mirror('sdk/hdl');
if (fs.existsSync(path.join(source,'device-core/Cargo.toml'))) {
  for (const file of ['src','Cargo.toml']) mirror('device-core/'+file);
}
if (fs.existsSync(path.join(source,'wave-core/Cargo.toml'))) {
  for (const file of ['src','Cargo.toml']) mirror('wave-core/'+file);
}
if (fs.existsSync(path.join(source,'vendor/wry/Cargo.toml'))) mirror('vendor/wry');
if (fs.existsSync(path.join(source,'vendor/portable-pty/Cargo.toml'))) {
  for (const file of ['src','Cargo.toml','LICENSE.md']) mirror('vendor/portable-pty/'+file);
}
// Only new trees have a loopback SSH lab. The historical reference must
// compile with its own dependencies and with no test server.
if(fs.existsSync(path.join(rust,'src/wave_service.rs'))){
  patch('src/wave_service.rs',[[/app\s*\.path\(\)\s*\.app_local_data_dir\(\)/,'Ok::<_, String>(crate::bench::data().join("traceCache"))']]);
}
const lab=fs.existsSync(path.join(source,'src-tauri/src/ssh_lab.rs'));
if (lab) patch('Cargo.toml', [[/^rand = .*$/m, ''], ['[dependencies]', '[dependencies]\nrand = { version = "0.10", features = ["thread_rng"] }']]);
patch('Cargo.toml', [['name = "dig-writer"', 'name = "dig-writer-bench"']]);
patch('Cargo.lock', [['name = "dig-writer"', 'name = "dig-writer-bench"']]);
patch('tauri.conf.json', [['com.digwriter.desk','com.digwriter.workbenchtest']]);
for (const file of ['src/agent.rs','src/profile.rs','src/ssh.rs']) {
  patch(file, [[/app\s*\.path\(\)\s*\.app_data_dir\(\)/, 'Ok::<_, String>(crate::bench::data().join("config"))']]);
}
if (lab) patch('src/ssh.rs', [[/#\[cfg\(test\)\]\s*#\[path\s*=\s*"ssh_lab.rs"\]/, '#[path="ssh_lab.rs"]']]);
fs.copyFileSync(path.join(__dirname,'instrument.rs'), path.join(rust,'src/bench.rs'));
if (!fs.readFileSync(path.join(rust,'src/main.rs'),'utf8').includes('enum DirectoryListing')) {
  // Older comparison builds expose the same list_dir call without compact.
  patch('src/bench.rs', [[/let crate::DirectoryListing::Entries\(list\)=[\s\S]*?\n    \};/,
    'let list=crate::list_dir(dir.to_string_lossy().into_owned(),state)?;']]);
}
if (!lab) patch('src/bench.rs', [[/    if name\.starts_with\("lab-"\) \{[\s\S]*?\n    \}\r?\n(?=    let \(method, params\))/, '']]);
patch('src/main.rs', [
  ['mod agent;', 'mod bench;\nmod agent;'],
  ['DigWriter.SingleInstance', 'DigWriter.WorkbenchBenchmark'],
  ['fn main() {', 'fn main() {\n    let _ = (bench::out(), bench::data());'],
  ['app.path().app_local_data_dir()', 'Ok::<_, String>(bench::data())'],
  ['.title("DigWriter")', '.title("DigWriter")\n                .visible(false).focused(false)\n                .on_web_resource_request(bench::live_resource)\n                .initialization_script(bench::init_script())'],
  ['.invoke_handler(tauri::generate_handler![', '.invoke_handler(tauri::generate_handler![\n            bench::bench_report, bench::bench_measure, bench::bench_directory,'],
]);
if (fs.existsSync(path.join(rust,'src/panel_windows.rs'))) {
  patch('src/panel_windows.rs', [['.disable_drag_drop_handler()', '.disable_drag_drop_handler()\n        .on_web_resource_request(crate::bench::live_resource)']]);
}
if(fs.readFileSync(path.join(rust,'src/xserver.rs'),'utf8').includes('fn xserver_location(')){
  patch('src/xserver.rs',[
    ['app.path().app_local_data_dir().map(|p|p.join("x11-preferences.json"))','Ok::<_,String>(crate::bench::data().join("x11-preferences.json"))'],
    ['app.dialog().file().blocking_pick_folder()', 'Some(tauri_plugin_dialog::FilePath::Path(crate::bench::data()))']
  ]);
}
if(fs.existsSync(path.join(rust,'src/device_archive.rs'))){
  patch('src/device_archive.rs', [['let Some(path) = select(&window)', 'let Some(path) = Some(crate::bench::data().join("AtlasProject").join("wire-log.pcapng"))']]);
}
if(fs.existsSync(path.join(rust,'src/remote/traces.rs'))){
  const hasDevices=fs.existsSync(path.join(rust,'src/remote/devices.rs'));
  const fixture=fs.readFileSync(path.join(root,'tools/workbench/trace-transport.rs'),'utf8');
  const test=hasDevices?fixture:fixture.split('pub(super) async fn device_transport_fixture')[0];
  if(hasDevices)patch('src/remote/devices.rs',[['    if let Some(id) = session_id {',
    '    if session_id.as_deref()==Some("bench-device"){return super::traces::device_transport_fixture(payload).await;}\n    if let Some(id) = session_id {']]);
  const sig='async fn transport(state: &RemoteState, id: &str) -> Result<Transport, String> {';
  patch('src/remote/traces.rs',[[sig,test+'\n'+sig+'\n    if matches!(id,"bench-wave"|"bench-wave-next"){return trace_transport_fixture(id).await;}']]);
}
const args = ['build','--release','--locked','--offline','--manifest-path',path.join(rust,'Cargo.toml'),
              '--target-dir',path.join(root,'src-tauri/target')];
const result = spawnSync('cargo', args, {cwd:app, stdio:'inherit'});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
const bin = path.join(work, 'bin');
fs.mkdirSync(bin, {recursive:true});
fs.copyFileSync(path.join(root, 'src-tauri/target/release/dig-writer-bench.exe'), path.join(bin,'dig-writer-bench.exe'));
console.log('Built isolated benchmark app in', bin);
