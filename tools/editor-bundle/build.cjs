'use strict';
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname,'../../ui/vendor/editor');
const result = esbuild.buildSync({
  absWorkingDir:__dirname,entryPoints:['editor.js'],bundle:true,format:'iife',target:'es2020',
  minify:true,legalComments:'eof',charset:'utf8',metafile:true,write:false,
  banner:{js:'/* DigWriter editor, built by tools/editor-bundle. Licenses in LICENSES.txt. */'}
});
const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const match = input.match(/^node_modules\/((?:@[\w-]+\/)?[\w-]+)/);
  if (match) packages.add(match[1]);
}
const notices = [];
for (const pkg of Array.from(packages).sort()) {
  const dir = path.join(__dirname,'node_modules',pkg);
  const data = JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
  if (data.license !== 'MIT') throw Error('Review license of '+pkg);
  notices.push(pkg+' '+data.version+'\n'+fs.readFileSync(path.join(dir,'LICENSE'),'utf8').trim());
}
fs.mkdirSync(root,{recursive:true});
fs.writeFileSync(path.join(root,'source.js'),result.outputFiles[0].contents);
fs.writeFileSync(path.join(root,'LICENSES.txt'),notices.join('\n\n--------------------\n\n')+'\n');
console.log(result.outputFiles[0].contents.length+' bytes, '+packages.size+' notices');

// The purifier is used in both source and rendered modes. Distribute the upstream files unchanged.
const purify = path.join(__dirname,'node_modules','dompurify');
const meta = JSON.parse(fs.readFileSync(path.join(purify,'package.json'),'utf8'));
if (!meta.license.includes('Apache-2.0')) throw Error('Review DOMPurify license');
fs.copyFileSync(path.join(purify,'dist','purify.min.js'),path.join(root,'purify.min.js'));
fs.copyFileSync(path.join(purify,'LICENSE'),path.join(root,'DOMPurify-LICENSE.txt'));
