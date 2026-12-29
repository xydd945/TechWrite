// Build the same UI in an isolated application identity. Never reuse the
// production single-instance mutex or the operator's WebView data directory.
'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {guard}=require('./wave-input.cjs');
const root=path.resolve(__dirname,'../..');
const label=process.argv[2];
if(!/^[a-z][a-z0-9-]{0,35}$/.test(label||''))throw Error('Choose a fresh test label');
guard();
const target=path.join(root,'.tmp-build','dual-target');
if(path.resolve(process.env.CARGO_TARGET_DIR||'')!==target)throw Error('Set CARGO_TARGET_DIR to .tmp-build/dual-target');
const staging=path.join(root,'.tmp-build','dual-'+label);
if(fs.existsSync(staging))throw Error('This test copy already exists');
fs.mkdirSync(staging);
fs.writeFileSync(path.join(staging,'.owner'),'DigWriter dual build '+label,{flag:'wx'});
const copy=name=>fs.cpSync(path.join(root,name),path.join(staging,name),{recursive:true});
for(const dir of ['ui','sdk/hdl','sdk/simulation','vendor/portable-pty','vendor/wry','remote-proto/src','wave-core/src','device-core/src',
  'src-tauri/src','src-tauri/resources','src-tauri/icons','src-tauri/capabilities','src-tauri/build.rs','src-tauri/Cargo.lock','src-tauri/tauri.conf.json'])copy(dir);
for(const lib of ['src-tauri','wave-core','device-core','remote-proto'])copy(lib+'/Cargo.toml');
function patch(file,find,replace){
  const full=path.join(staging,'src-tauri',file),text=fs.readFileSync(full,'utf8');
  const next=text.replace(find,replace);if(next===text)throw Error('Missing isolation anchor '+file);
  fs.writeFileSync(full,next);
}
const fsdbPreview=label.startsWith('fsdbpreview'),markdownPreview=label.startsWith('mdpreview');
const optimized=fsdbPreview||markdownPreview;
const overview=label.startsWith('overview')||label.startsWith('avatarpack350');
const pack=label.startsWith('avatarpack'),catalog=label.startsWith('avatarcatalog'),lumi=label.startsWith('avatarlumi'),avatar=label.startsWith('avatar'),studio=label.startsWith('reportsstudio'),workspace=label.startsWith('reportsremote'),tabs=label.startsWith('tabs'),tiers=label.startsWith('tiers'),reports=label.startsWith('reports');
patch('tauri.conf.json','com.digwriter.desk',markdownPreview?'com.digwriter.markdownpreview':fsdbPreview?'com.digwriter.fsdbpreview':overview?'com.digwriter.overviewpreview':pack?'com.digwriter.packpreview':catalog?'com.digwriter.catalogpreview':lumi?'com.digwriter.lumipreview':avatar?'com.digwriter.avatarpreview':studio?'com.digwriter.studiopreview':workspace?'com.digwriter.workspacepreview':reports?'com.digwriter.reportsdesk':tiers?'com.digwriter.tiersdesk':tabs?'com.digwriter.tabsdesk':'com.digwriter.dualtest');
patch('src/main.rs','DigWriter.SingleInstance',markdownPreview?'DigWriter.MarkdownPreview':fsdbPreview?'DigWriter.FsdbPreview':overview?'DigWriter.OverviewPreview':pack?'DigWriter.PackPreview':catalog?'DigWriter.CatalogPreview':lumi?'DigWriter.LumiPreview':avatar?'DigWriter.AvatarPreview':studio?'DigWriter.StudioPreview':workspace?'DigWriter.WorkspacePreview':reports?'DigWriter.ReportsDesk':tiers?'DigWriter.TiersDesk':tabs?'DigWriter.TabsDesk':'DigWriter.DualTest');
patch('src/main.rs','    migrate_legacy_app_dirs();','    // Preview uses a private profile. Do not migrate production data.');
patch('src/main.rs','home.join("Documents").join("DigWriter");',markdownPreview?'home.join("Documents").join("DigWriter-MarkdownPreview");':fsdbPreview?'home.join("Documents").join("DigWriter-FsdbPreview");':overview?'home.join("Documents").join("DigWriter-OverviewPreview");':pack?'home.join("Documents").join("DigWriter-PackPreview");':catalog?'home.join("Documents").join("DigWriter-CatalogPreview");':lumi?'home.join("Documents").join("DigWriter-LumiPreview");':avatar?'home.join("Documents").join("DigWriter-AvatarPreview");':studio?'home.join("Documents").join("DigWriter-StudioPreview");':workspace?'home.join("Documents").join("DigWriter-WorkspacePreview");':reports?'home.join("Documents").join("DigWriter-ReportPreview");':tiers?'home.join("Documents").join("DigWriter-TiersPreview");':tabs?'home.join("Documents").join("DigWriter-TabsPreview");':'home.join("Documents").join("DigWriter-DualPreview");');
console.log('Snapshot',label,cp.execFileSync('git',['rev-parse','--short','HEAD'],{cwd:root,encoding:'utf8'}).trim());
// Reuse the local test dependencies for UI checks without overwriting
// a development or release executable belonging to the project.
const quick=!optimized&&process.env.DW_VERIFY_DEV==='1';
const binary=markdownPreview?'digwriter-markdown-preview':fsdbPreview?'digwriter-fsdb-preview':quick?'digwriter-ui-test':'dig-writer';
if(quick||optimized){
  const manifest=path.join(staging,'src-tauri','Cargo.toml');
  fs.appendFileSync(manifest,'\n[[bin]]\nname = "'+binary+'"\npath = "src/main.rs"\n');
  process.env.CARGO_TARGET_DIR=path.join(root,'src-tauri','target');
}
const build=cp.spawnSync('cargo',['build','--offline','--locked',...(quick?['--bin',binary]:optimized?['--release','--bin',binary,'--features','tauri/custom-protocol']:['--release']),'--manifest-path',path.join(staging,'src-tauri','Cargo.toml')],{cwd:staging,stdio:'inherit'});
if(build.status!==0)process.exit(build.status||1);
const dest=path.join(staging,'bin');
fs.mkdirSync(dest);
const release=path.join(process.env.CARGO_TARGET_DIR,quick?'debug':'release');
for(const name of ['dig-writer.exe','digwriter-server','xserver','xorg','ai-tools','billion-context']){
  fs.cpSync(path.join(release,name==='dig-writer.exe'?binary+'.exe':name),path.join(dest,name),{recursive:true});
}
if(pack||optimized&&process.env.DW_AVATAR_PACK){
  const {filename}=require('./build-avatars.cjs');
  if(!process.env.DW_AVATAR_PACK)throw Error('Set DW_AVATAR_PACK to a local sidecar file');
  const source=fs.realpathSync(process.env.DW_AVATAR_PACK);
  if(path.basename(source)!==filename||!fs.statSync(source).isFile())throw Error('Invalid collection path');
  fs.copyFileSync(source,path.join(dest,filename),fs.constants.COPYFILE_EXCL);
}
console.log('Ready',dest);
