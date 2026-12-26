#!/usr/bin/env node
// Assemble a silent guide from native capture frames. Durations give the
// reader time to follow each action and are not a performance measurement.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {GIFEncoder,quantize,applyPalette}=require('gifenc');
const {PNG}=require('pngjs');
const delays=[1100,900,1350,1350,1600,1400];
module.exports=function sequence(dir) {
  const gif=GIFEncoder();
  let width=0,height=0;
  const frames=new Set();
  for(const [index,delay] of delays.entries()) {
    const bytes=fs.readFileSync(path.join(dir,'shot-scene-'+index+'.png'));
    const image=PNG.sync.read(bytes);
    if(index===0){width=image.width;height=image.height;}
    if(image.width!==width || image.height!==height || width<900 || height<540)throw Error('Mismatched frame '+index);
    const rgba=new Uint8Array(image.data.buffer,image.data.byteOffset,image.data.byteLength);
    const palette=quantize(rgba,256);
    const colors=applyPalette(rgba,palette);
    gif.writeFrame(colors,width,height,{palette,delay,repeat:0});
    frames.add(require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
  }
  if(frames.size!==delays.length)throw Error('Duplicate or missing guide action');
  gif.finish();
  return Buffer.from(gif.bytes());
};
