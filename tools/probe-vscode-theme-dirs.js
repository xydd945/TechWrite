#!/usr/bin/env node
/* 探测 VS Code 仓库里各内置主题扩展的实际目录/文件名（GitHub API，只打印精简结果）。 */
'use strict';
const https = require('https');
function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': 'tech-writer-theme-build', accept: 'application/vnd.github+json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (e) { reject(new Error('parse ' + e.message)); }
      });
    }).on('error', reject);
  });
}
(async () => {
  const API = 'https://api.github.com/repos/microsoft/vscode/contents/extensions?ref=main';
  const dirs = (await getJson(API)).map((x) => x.name).filter((n) => /^theme-/.test(n));
  console.log('DIRS ' + dirs.join(','));
  for (const d of dirs) {
    try {
      const files = await getJson('https://api.github.com/repos/microsoft/vscode/contents/extensions/' + d + '/themes?ref=main');
      console.log(d + ' -> ' + files.map((f) => f.name).join(','));
    } catch (e) {
      console.log(d + ' -> ERR ' + e.message);
    }
  }
})();
