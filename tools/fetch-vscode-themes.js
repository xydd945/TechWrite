#!/usr/bin/env node
/* 下载 VS Code 官方内置主题 JSON 到 ui/vendor/vscode-themes/。
   VS Code 主题文件是 JSONC（含 // 注释与尾逗号），下载后统一清洗成严格 JSON。
   用法：node tools/fetch-vscode-themes.js [--force]
   来源：https://raw.githubusercontent.com/microsoft/vscode/main/extensions/<dir>（MIT） */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'ui', 'vendor', 'vscode-themes');
const BASE = 'https://raw.githubusercontent.com/microsoft/vscode/main/extensions/';

/* id → 候选源路径（按顺序尝试，取第一个 200） */
const SOURCES = [
  ['dark-modern', ['theme-defaults/themes/dark_modern.json']],
  ['dark-plus', ['theme-defaults/themes/dark_plus.json']],
  ['dark-vs', ['theme-defaults/themes/dark_vs.json']],
  ['light-modern', ['theme-defaults/themes/light_modern.json']],
  ['light-plus', ['theme-defaults/themes/light_plus.json']],
  ['light-vs', ['theme-defaults/themes/light_vs.json']],
  ['hc-black', ['theme-defaults/themes/hc_black.json']],
  ['hc-light', ['theme-defaults/themes/hc_light.json']],
  ['monokai', ['theme-monokai/themes/monokai-color-theme.json']],
  ['monokai-dimmed', [
    'theme-monokai/themes/monokai-dimmed-color-theme.json',
    'theme-monokai/themes/monokai-dimmed.json',
    'theme-monokai-dimmed/themes/monokai-dimmed-color-theme.json'
  ]],
  ['solarized-dark', [
    'theme-solarized/themes/solarized-dark-color-theme.json',
    'theme-solarized/themes/solarized-dark.json',
    'theme-solarized-dark/themes/solarized-dark-color-theme.json',
    'theme-solarized/themes/solarized_dark.json'
  ]],
  ['solarized-light', [
    'theme-solarized/themes/solarized-light-color-theme.json',
    'theme-solarized/themes/solarized-light.json',
    'theme-solarized-light/themes/solarized-light-color-theme.json',
    'theme-solarized/themes/solarized_light.json'
  ]],
  ['abyss', ['theme-abyss/themes/abyss-color-theme.json']],
  ['kimbie-dark', [
    'theme-kimbie/themes/kimbie-dark-color-theme.json',
    'theme-kimbie/themes/kimbie-dark.json',
    'theme-kimbie-dark/themes/kimbie-dark-color-theme.json'
  ]],
  ['red', [
    'theme-red/themes/red-color-theme.json',
    'theme-red/themes/red.json',
    'theme-red/themes/Red-color-theme.json'
  ]],
  ['tomorrow-night-blue', [
    'theme-tomorrow-night-blue/themes/tomorrow-night-blue-color-theme.json',
    'theme-tomorrow-night-blue/themes/tomorrow-night-blue.json'
  ]],
  ['quiet-light', [
    'theme-quietlight/themes/quietlight-color-theme.json',
    'theme-quietlight/themes/quiet-light-color-theme.json'
  ]]
];

function get(url, redirects) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'tech-writer-theme-build' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (redirects || 0) < 5) {
        res.resume();
        resolve(get(res.headers.location, (redirects || 0) + 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
  });
}

/* JSONC → JSON：去掉注释、尾逗号；字符串内的 // 不误伤 */
function stripJsonc(text) {
  let out = '';
  let i = 0;
  const n = text.length;
  let inStr = false, quote = '';
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += d || ''; i += 2; continue; }
      if (c === quote) inStr = false;
      i++;
      continue;
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; out += c; i++; continue; }
    if (c === '/' && d === '/') { while (i < n && text[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { i += 2; while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
    out += c;
    i++;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const force = process.argv.includes('--force');
  const report = [];
  for (const [id, cands] of SOURCES) {
    const dest = path.join(OUT, id + '.json');
    if (!force && fs.existsSync(dest) && fs.statSync(dest).size > 200) {
      report.push(id + '=cached');
      continue;
    }
    let ok = false;
    for (const rel of cands) {
      try {
        const buf = await get(BASE + rel);
        const parsed = JSON.parse(stripJsonc(buf.toString('utf8')));
        fs.writeFileSync(dest, JSON.stringify(parsed, null, 2) + '\n');
        report.push(id + '=' + rel.split('/').pop() + '(' + Object.keys(parsed.colors || {}).length + 'c/' + (parsed.tokenColors || []).length + 't)');
        ok = true;
        break;
      } catch (e) {
        /* try next candidate */
      }
    }
    if (!ok) report.push(id + '=MISSING');
  }
  console.log(report.join('\n'));
})();
