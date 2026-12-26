'use strict';
const {chapters,version} = require('./sources.cjs');
const {escape} = require('./render.cjs');
const shapes = {
  menu:'M3 5h18M3 12h18M3 19h18',
  close:'M5 5l14 14M19 5 5 19',
  search:'M17 17l4 4M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
  contrast:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 3v18M12 7h5m-5 5h8m-8 5h5',
  print:'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6ZM17 11h1',
  save:'M4 17v4h16v-4M12 3v13m-5-5 5 5 5-5',
  expand:'M4 10V4h6M14 4h6v6M4 14v6h6m10-6v6h-6',
  home:'M3 12 12 4l9 8M5 11v9h5v-6h4v6h5v-9',
  index:'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  'getting-started':'M13 2 4 14h7l-1 8 10-13h-8Z',
  workspace:'M3 4h18v16H3ZM9 4v16M9 14h12',
  pdf:'M5 3h9l5 5v13H5ZM13 3v6h6M8 13h5m-5 4h8',
  writing:'M4 20h4L21 7l-4-4L4 16ZM14 6l4 4M13 20h8',
  registers:'M5 5h14v14H5ZM9 9h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  hdl:'M2 15h5V6h6v9h5V6h4M2 20h20',
  graph:'M14 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM7 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm15 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM10.5 7 6 16m7-9 5 9M7 18h10',
  tools:'M4 3h16v18H4ZM4 9h16M8 13h2m4 0h2m-8 4h2m4 0h2',
  terminals:'M3 4h18v16H3ZM7 9l3 3-3 3m6 0h4',
  assistant:'M10 4c1 6 2 7 8 8-6 1-7 2-8 8-1-6-2-7-8-8 6-1 7-2 8-8ZM19 2v6m-3-3h6m-3 11v5m-2.5-2.5h5',
  collaboration:'M8 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM20 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM6 7v10M18 7q0 7-6 7t-6 3',
  extensions:'M4 4h6v6H4Zm10 10h6v6h-6ZM4 14h6v6H4ZM17 4v6m-3-3h6',
  shortcuts:'M2 5h20v14H2ZM6 9h.3m3.7 0h.3m3.7 0h.3m3.7 0h.3M7 14h10',
  troubleshooting:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3h.2',
  development:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  validation:'M3 4v16h18M6 15l5-6 4 3 6-8',
  book:'M4 19V6q0-3 3-3h13v14H7a2 2 0 0 0 0 4h13M8 7h8'
};
function icon(name) {
  return '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(shapes[name]||shapes.book)+'"/></svg>';
}
function button(id,shape,title) {
  return '<button type="button" class="icon" id="'+id+'" aria-label="'+title+'" title="'+title+'">'+icon(shape)+'</button>';
}
function documentHTML({logo,policy,css,reader,html,assets}) {
  const menu=chapters.map(({id,name,group})=>
    (group?'<div class="group">'+escape(group)+'</div>':'')+
    '<a href="#'+id+'">'+icon(id)+'<span>'+escape(name)+'</span></a>').join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="${logo}" type="image/svg+xml">
<title>DigWriter 使用手册 · v${version}</title>
<style>${css}</style>
</head>
<body>
<a id="skip" href="#main">跳到正文</a>
<header id="bar">
  <div class="bar-inner">
    ${button('toggle-menu','menu','章节目录')}
    <a class="product" href="#home"><img src="${logo}" width="33" height="33" alt="">
      <strong>DigWriter</strong><span>使用手册</span>
    </a>
    <button id="find" type="button" aria-label="在手册中搜索" aria-keyshortcuts="Control+k Meta+k">
      ${icon('search')}<span>搜索手册</span><kbd>Ctrl K</kbd>
    </button>
    <div class="tools">
      ${button('theme','contrast','切换明暗主题')}
      ${button('print','print','打印本章')}
      <a class="sample" href="#attachment" data-file="Atlas.zip" title="提取完整的示例工程 Atlas.zip">
        ${icon('save')}<span>Atlas 示例</span>
      </a>
    </div>
  </div>
</header>
<noscript>当前浏览器未开启脚本。可连续阅读正文，搜索、插图和内嵌资料需要打开本地脚本。</noscript>
<div class="book">
  <div id="shelf">
    <nav id="chapters" aria-label="章节目录">${menu}
      <a class="licence" href="#attachment" data-file="DigWriter-Licenses.zip">${icon('save')}<span>随附许可证</span></a>
    </nav>
  </div>
  <main id="main" tabindex="-1">
    ${html}
    <nav id="pager" aria-label="前后章节">
      <a id="back"><small>← 上一章</small><b></b></a>
      <a id="forward"><small>下一章 →</small><b></b></a>
    </nav>
    <footer>DigWriter · v${version}　/　离线使用手册</footer>
  </main>
  <aside id="contents">
    <div class="group">本页目录</div>
    <nav id="local" aria-label="本页目录"></nav>
    <a href="#main" id="up">回到顶部 ↑</a>
  </aside>
</div>
<dialog id="drawer" aria-label="全部章节">
  <div class="dialog-bar"><strong>使用手册</strong>${button('close-menu','close','收起目录')}</div>
</dialog>
<dialog id="search-box" aria-label="查找手册">
  <div class="search-field">
    ${icon('search')}<input type="search" id="query" aria-label="输入关键词" autocomplete="off" spellcheck="false"
         placeholder="搜索章节、命令、快捷键…" role="combobox" aria-controls="hits" aria-expanded="true" aria-autocomplete="list">
    ${button('close-search','close','关闭搜索')}
  </div>
  <p id="hit-info" role="status"></p>
  <div id="hits" role="listbox" aria-label="搜索结果"></div>
  <div class="dialog-footer">↑ ↓ 选择　　Enter 打开　　Esc 关闭</div>
</dialog>
<dialog id="preview" aria-labelledby="caption">
  <div class="dialog-bar">
    <strong id="caption"></strong>
    ${button('magnify','expand','切换原始尺寸与适应窗口')}
    ${button('close-preview','close','关闭图片')}
  </div>
  <div class="image-wrap"><img alt="" id="photo"></div>
</dialog>
<dialog id="source" aria-labelledby="filename">
  <div class="dialog-bar">
    <strong id="filename"></strong>
    <button class="text-button" id="download">${icon('save')}保存文件</button>
    ${button('close-source','close','关闭文件')}
  </div>
  <pre id="excerpt" tabindex="0"></pre>
</dialog>
<div id="notice" role="status"></div>
<script id="assets" type="application/json">${assets}</script>
<script>${reader}</script>
</body>
</html>
`;
}
module.exports=documentHTML;
