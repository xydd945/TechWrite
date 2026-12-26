'use strict';
const { JSDOM } = require('jsdom');
const marked = require('../../ui/vendor/marked.min.js');
const purify = require('../../ui/vendor/editor/purify.min.js');
const { version, chapters, demo, media, brand, resolveLink } = require('./sources.cjs');
const diagram = require('./diagrams.cjs');

const escape = value => String(value).replace(/[&"<>]/g,c=>({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'})[c]);
const slug = value => value.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu,'').replaceAll(' ','-');
const fileIds = new Map(chapters.map(row=>[row.file,row.id]));
const directories = new Map([[demo,'Atlas.zip'],[demo+'rtl/','Atlas.zip'],['licenses/','DigWriter-Licenses.zip']]);
const contentTags = 'p h1 h2 h3 h4 h5 h6 blockquote pre code table thead tbody tr th td strong em del hr br a img div span kbd li ol ul sup sub'.split(' ');
const attrs = 'href src alt title id align class width height start'.split(' ');

// Turn the maintained Markdown into local chapters. No paths, scripts, inline
// styles or arbitrary data attributes from the source are passed to the reader.
function render(data) {
  const {window} = new JSDOM('');
  const clean = purify(window);
  const {document} = window;
  const gallery = new Map(data.manifest.map(m=>[media+m.name,m]));
  const assets = new Set(['Atlas.zip','DigWriter-Licenses.zip']);
  const anchors = new Set(), destinations = [];
  function renderArticle({id,name,file}) {
    const src=data.documents.get(file);
    const article=document.createElement('article');
    article.id=id;
    article.dataset.name=name;
    article.tabIndex=-1;
    const cleanHTML=clean.sanitize(marked.parse(src),{
      ALLOWED_TAGS:contentTags,ALLOWED_ATTR:attrs,ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false
    });
    article.innerHTML=cleanHTML;
    for(const a of article.querySelectorAll('a[id]:not([href])')) {
      a.id=id+'/'+a.id;
      anchors.add(a.id);
    }
    const headingCounts=new Map();
    for(const title of article.querySelectorAll('h2,h3,h4,h5,h6')) {
      const base=slug(title.textContent);
      const count=headingCounts.get(base)||0;
      title.id=id+'/'+base+(count?'-'+count:'');
      headingCounts.set(base,count+1);
      anchors.add(title.id);
    }
    anchors.add(id);
    for(const a of article.querySelectorAll('a[href]')) {
      const href=a.getAttribute('href');
      const target=resolveLink(file,href);
      if(target.url) {
        a.href=target.url;
        a.target='_blank';
        a.rel='noopener noreferrer';
        continue;
      }
      if(fileIds.has(target.file)) {
        const addr=fileIds.get(target.file)+(target.anchor?'/'+target.anchor:'');
        destinations.push({file,addr});
        a.setAttribute('href','#'+addr);
        continue;
      }
      const asset=directories.get(target.file)||target.file;
      if(!directories.has(target.file)&&!data.files.has(asset))throw Error('Missing offline target '+href+' in '+file);
      assets.add(asset);
      a.setAttribute('href','#attachment');
      a.dataset.file=asset;
      if (target.anchor) a.dataset.section=target.anchor;
      a.title=gallery.has(asset)?'放大图片':/\.(pdf|zip|png|ico|svg)$/i.test(asset)?'下载 '+asset.split('/').pop():'查看 '+asset.split('/').pop();
    }
    for(const img of article.querySelectorAll('img')) {
      const target=resolveLink(file,img.getAttribute('src')||'').file;
      const outer=img.parentElement;
      if(target===brand) {
        if(outer.matches('p[align="center"]'))outer.remove();
        else {
          assets.add(brand);
          img.removeAttribute('src');
          img.dataset.image=brand;
        }
        continue;
      }
      const m=gallery.get(target);
      if(!m || !img.alt.trim() || !['P','TD'].includes(outer.tagName) || outer.textContent.trim())throw Error('Unreviewed illustration in '+file);
      assets.add(target);
      const figure=document.createElement('figure');
      const caption=document.createElement('figcaption');
      const button=document.createElement('button');
      caption.textContent=img.alt;
      const animated=target.endsWith('.gif');
      button.className=animated?'movie':'photo';
      button.type='button';
      button.dataset.file=target;
      button.setAttribute('aria-label',(animated?'播放演示，':'放大查看，')+img.alt);
      img.removeAttribute('src');
      img.width=m.width;
      img.height=m.height;
      img.decoding='async';
      img.dataset.image=animated ? media+'pdf.webp' : target;
      button.append(img);
      if(animated) {
        const hint=document.createElement('span');
        hint.textContent='播放跨页定位演示';
        button.append(hint);
      }
      figure.append(button,caption);
      if(outer.tagName==='TD') {
        outer.closest('table').classList.add('steps');
        outer.append(figure);
      } else outer.replaceWith(figure);
    }
    for(const table of article.querySelectorAll('table')) {
      const wrap=document.createElement('div');
      wrap.className='scroll data';
      wrap.tabIndex=0;
      wrap.setAttribute('role','region');
      wrap.setAttribute('aria-label',table.querySelector('th')?.textContent||'数据表');
      table.replaceWith(wrap);
      wrap.append(table);
    }
    for(const pre of article.querySelectorAll('pre')) {
      const code=pre.querySelector('code');
      if(!code)continue;
      const lang=code.className.replace(/^language-/,'');
      if(lang==='mermaid') {
        pre.outerHTML=diagram(id,code.textContent);
        continue;
      }
      const panel=document.createElement('div');
      panel.className='snippet';
      panel.innerHTML='<div><span>'+escape(lang||'文本')+'</span><button type="button" class="copy">复制</button></div>';
      pre.replaceWith(panel);
      panel.append(pre);
    }
    if(id==='home') {
      article.querySelectorAll('[align="center"]').forEach(el=>el.remove());
      article.insertAdjacentHTML('afterbegin',
        '<header class="opening">'+
        '<div class="eyebrow">DigWriter　/　Windows x64　/　v'+escape(version)+'</div>'+
        '<h1>从图纸到验证记录</h1>'+
        '<p>在同一个硬件工程工作区阅读图纸、编写规格、分析 RTL 并核对寄存器。</p>'+
        '<div class="actions"><a class="primary" href="#getting-started">安装与入门 <span aria-hidden="true">→</span></a>'+
        '<a href="#home/跟着-atlas-做一次评审">跟着 Atlas 做一次评审</a></div></header>');
    } else {
      const title=article.querySelector('h1');
      if(!title) throw Error('Missing title in '+file);
      if(title.previousElementSibling?.querySelector('a[href="#home"]'))title.previousElementSibling.remove();
      title.insertAdjacentHTML('beforebegin','<div class="eyebrow">DigWriter　/　'+escape(name)+'</div>');
    }
    return article.outerHTML;
  }
  try {
    const html=chapters.map(renderArticle).join('\n');
    for (const {file,addr} of destinations)
      if(!anchors.has(addr))throw Error('Unknown section #'+addr+' in '+file);
    for(const file of gallery.keys()) if(!assets.has(file))throw Error('Unused illustration '+file);
    return {html,assets};
  } finally {window.close();}
}
module.exports={render,escape,slug};
