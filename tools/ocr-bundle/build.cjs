#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {createHash} = require('node:crypto');
const src = path.join(__dirname,'node_modules');
const out = path.resolve(__dirname,'../../ui/vendor/ocr');
fs.mkdirSync(out,{recursive:true});
const lang = fs.readFileSync(path.join(src,'@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'));
if(createHash('sha256').update(zlib.gunzipSync(lang)).digest('hex') !== '5dc5d8d640a212c9d6184921ba103b186f50e0fed9ee716c53e6b312b400d747') {
  throw Error('Unexpected English LSTM language package');
}
// .bin keeps this gzip file opaque to servers that transparently handle .gz.
fs.writeFileSync(path.join(out,'eng.bin'),lang);
for(const name of ['tesseract-core-lstm.js','tesseract-core-lstm.wasm']) {
  fs.copyFileSync(path.join(src,'tesseract.js-core',name),path.join(out,name));
}
fs.writeFileSync(path.join(out,'LICENSE'),fs.readFileSync(path.join(src,'tesseract.js-core/LICENSE'),'utf8').trimEnd()+'\n');
