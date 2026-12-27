#!/usr/bin/env node
// Check all product surfaces and optionally the actual distributable binaries.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'..');
const bytes=f=>fs.readFileSync(path.resolve(root,f));
const read=f=>bytes(f).toString('utf8').replaceAll('\r\n','\n');
const config=JSON.parse(read('src-tauri/tauri.conf.json'));
assert.equal(config.productName,'DigWriter');
assert.equal(config.identifier,'com.digwriter.desk');
assert.ok(config.bundle.icon.includes('icons/icon.ico'));
const wizard=read('src-tauri/inno/DigWriter.iss');
assert.match(wizard,/#define MyAppId "\{6E2C8D54-2E6F-4C0B-9B7E-6A4B0D2C7E11\}"/);
assert.match(wizard,/SetupIconFile=\.\.\\icons\\icon\.ico/);
assert.match(wizard,/UninstallDisplayIcon=\{app\}\\\{#MyAppExeName\}/);
const shortcuts=wizard.split('[Icons]')[1].split('#endif')[0].split('\n').filter(line=>line.startsWith('Name:'));
assert.equal(shortcuts.length,3);
assert.equal(shortcuts.filter(line=>line.includes('Filename: "{app}\\{#MyAppExeName}"')).length,2);
assert.equal(shortcuts.filter(line=>line.startsWith('Name: "{group}\\') && line.includes('Filename: "{app}\\DigWriter-Guide.html"')).length,1);
for(const item of shortcuts)assert.ok(item.includes('IconFilename: "{app}\\digwriter-3.ico"'));
for(const item of ['DigWriter-Guide.html','DigWriter-Licenses.zip'])
  assert.ok(wizard.includes('Source: "{#OutputDir}\\'+item+'"; DestDir: "{app}"'));
const resources=read('src-tauri/inno/launcher/build.rs');
assert.ok(resources.includes('.set_icon("../../icons/icon.ico")'));
assert.ok(resources.includes('include_str!("../../../ui/assets/digwriter.svg")'));
assert.match(resources,/engine-smoke\.exe[\s\S]+DigWriter\.CardSmoke[\s\S]+DigWriter\.CardSetup/);
const logo=read('ui/assets/digwriter.svg');
assert.equal(logo,read('site/digwriter.svg'));
assert.doesNotMatch(logo,/<script|<image|foreignObject|\bhref=|\bstyle=|url\(/i);
assert.match(logo,/viewBox="0 0 64 64"/);
assert.match(read('src-tauri/inno/launcher/index.html'),/<img src="\.\.\/\.\.\/\.\.\/ui\/assets\/digwriter.svg"/);
const icon=bytes('src-tauri/icons/icon.ico');
assert.equal(icon.readUInt32LE(),65536);
const sizes=[16,20,24,28,32,40,48,56,64,72,80,96,128,192,256];
assert.equal(icon.readUInt16LE(4),sizes.length);
const png=(blob,w)=>{
  assert.equal(blob.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(blob.readUInt32BE(16),w);
  assert.equal(blob.readUInt32BE(20),w);
  assert.equal(blob[25],6,'PNG must have alpha');
  assert.equal(blob.subarray(-8,-4).toString('ascii'),'IEND');
};
const frames=sizes.map((size,index)=>{
  const n=6+index*16;
  assert.equal(icon[n]||256,size);
  assert.equal(icon[n+1]||256,size);
  const pos=icon.readUInt32LE(n+12);
  const data=icon.subarray(pos,pos+icon.readUInt32LE(n+8));
  png(data,size);
  return data;
});
assert.ok(frames[sizes.indexOf(64)].equals(bytes('src-tauri/icons/window.png')));
assert.ok(read('src-tauri/src/main.rs').includes('tauri::include_image!("./icons/window.png")'));
assert.ok(wizard.includes('DestName: "digwriter-3.ico"'));
assert.match(read('src-tauri/src/main.rs'),/WM_GETICON, ICON_SMALL as usize, 0[\s\S]*WM_SETICON, ICON_BIG as usize, icon/);
const source=bytes('src-tauri/icons/icon-source.png');
png(source,1024);
assert.ok(source.equals(bytes('src-tauri/icons/icon.png')));
const {window:w}=new JSDOM(read('ui/index.html'),{runScripts:'outside-only'});
const $=s=>w.document.querySelector(s);
for(const sel of ['link[rel=icon]','.tb-logo img','#boot-splash img','#help-sec-start img']){
  const el=$(sel);
  assert.equal(el.getAttribute('href')||el.getAttribute('src'),'assets/digwriter.svg',sel);
}
w.eval(read('ui/js/help.js'));
const box=$('#help-editor'),input=$('#help-search'),link=$('.tb-logo');
const search=value=>{input.value=value;input.dispatchEvent(new w.Event('input'));};
link.focus();
box.classList.remove('hidden');
w.SF.help.show();
assert.equal(w.document.activeElement,input);
search('Ｃｔｒｌ + shift + F');
assert.equal($('#help-sec-keys').classList.contains('hidden'),false);
search('HDL 端口');
assert.equal($('#help-sec-workshop').classList.contains('hidden'),false);
assert.equal($('#help-sec-keys').classList.contains('hidden'),true);
search('<b>markup</b>');
assert.match($('#help-status').textContent,/没有找到/);
assert.equal($('details.help-changes').open,true);
input.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
assert.equal(input.value,'');
assert.equal($('details.help-changes').open,false);
w.SF.help.dismiss();
assert.equal(w.document.activeElement,link);
w.close();
console.log('Brand, app IDs, wizard, shortcuts, 15 alpha icon sizes and help passed');
for(const filename of process.argv.slice(2)){
  const executable=bytes(filename);
  assert.equal(executable.subarray(0,2).toString('ascii'),'MZ');
  frames.forEach((frame,i)=>assert.ok(executable.includes(frame),path.basename(filename)+' missing '+sizes[i]+'px'));
  console.log(path.basename(filename)+' contains all 15 matching icon frames');
}
