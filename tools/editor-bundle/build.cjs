'use strict';
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname,'../../ui/vendor/editor');
esbuild.build({
  plugins:[require('./idle-budget.cjs')],
  absWorkingDir:__dirname,entryPoints:{source:'editor.js','code-languages':'modes.js'},outdir:root,bundle:true,format:'iife',target:'es2020',
  minify:true,legalComments:'eof',charset:'utf8',metafile:true,write:false,
  banner:{js:'/* DigWriter editor. Idle parser scheduling adapted at build time. Licenses in LICENSES.txt. */'}
}).then(writeBundle).catch(error=>{ console.error(error);process.exitCode=1; });

function writeBundle(result){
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
  for (const output of result.outputFiles) {
    fs.writeFileSync(output.path,output.contents);
    console.log(path.basename(output.path),output.contents.length,'bytes');
  }
  fs.writeFileSync(path.join(root,'LICENSES.txt'),notices.join('\n\n--------------------\n\n')+'\n');
  console.log(packages.size+' notices');

  // The purifier is used in both source and rendered modes. Distribute the upstream files unchanged.
  const purify = path.join(__dirname,'node_modules','dompurify');
  const meta = JSON.parse(fs.readFileSync(path.join(purify,'package.json'),'utf8'));
  if (!meta.license.includes('Apache-2.0')) throw Error('Review DOMPurify license');
  fs.copyFileSync(path.join(purify,'dist','purify.min.js'),path.join(root,'purify.min.js'));
  fs.copyFileSync(path.join(purify,'LICENSE'),path.join(root,'DOMPurify-LICENSE.txt'));
}
