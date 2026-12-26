#!/usr/bin/env node
// Small, read-only consistency checks for the exact Atlas teaching files.
// This is not a general SystemVerilog parser or a simulation.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8');
const tint = (n,text) => process.stdout.isTTY ? '\x1b['+n+'m'+text+'\x1b[0m' : String(text);
const hex = value => '0x'+value.toString(16).toUpperCase().padStart(8,'0');
const title = text => console.log('\n'+tint('1;36','ATLAS')+'  /  '+text+'\n');

function registers() {
  const rtl = read('rtl/atlas_csr.sv');
  const map = new Map();
  for(const [,name,offset] of rtl.matchAll(/localparam logic \[12:0\]\s+(\w+)\s*=\s*13'h([0-9A-F]+)/gi))
    map.set(name,0x40000000 + parseInt(offset,16));
  assert.equal(map.size,9);
  const unused = new Set(map.keys());
  title('Register address check');
  console.log(tint(90,'  Address       Access   Register'));
  for(const [,body] of read('Registers.md').matchAll(/~~~regmap\s+([\s\S]*?)~~~/g)){
    const unit = JSON.parse(body);
    for(const block of unit.tables) for(const reg of block.registers) {
      const address = Number(block.base)+Number(reg.offset);
      assert.equal(map.get(reg.name),address,reg.name+' does not match atlas_csr.sv');
      assert.ok(unused.delete(reg.name),'Duplicate '+reg.name);
      console.log('  '+tint(36,hex(address))+'    '+reg.access.padEnd(9)+reg.name);
    }
  }
  assert.equal(unused.size,0);
  console.log('\n'+tint('1;32','PASS')+'  '+map.size+' addresses match the RTL decoder.');
}
function ports() {
  const pins = [...read('rtl/atlas_top.sv').matchAll(/^\s*(input|output)\s+logic\s+(?:\[(\d+):0\]\s+)?(\w+)/gm)];
  title('Top-level ports');
  console.log(tint(90,'  Signal           Bits   Direction'));
  for (const [,dir,msb,name] of pins) {
    const width = msb===undefined ? 1 : Number(msb)+1;
    console.log('  '+name.padEnd(17)+String(width).padEnd(7)+tint(dir==='input'?36:33,dir));
  }
  const inputs=pins.filter(p=>p[1]==='input').length;
  assert.equal(inputs,7);
  assert.equal(pins.length-inputs,4);
  assert.equal(pins.find(p=>p[3]==='adc_data')[2],'15');
  console.log('\n'+tint('1;32','PASS')+'  '+inputs+' inputs, '+(pins.length-inputs)+' outputs, 16-bit ADC bus.');
}
const mode=process.argv[2]||'all';
if(!['all','ports','regs'].includes(mode)) throw Error('Usage: node check.cjs [ports|regs]');
if(mode!=='regs') ports();
if(mode!=='ports') registers();
