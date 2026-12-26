(() => {
  'use strict';
  const doc = document;
  const byId = id => doc.getElementById(id);
  const all = (selector,root=doc) => Array.from(root.querySelectorAll(selector));
  const contents = byId('assets');
  const assets = JSON.parse(contents.textContent);
  contents.remove();
  const menu = byId('chapters');
  const drawer = byId('drawer');
  const hits = byId('hits');
  const search = byId('search-box');
  const query = byId('query');
  const preview = byId('preview');
  const photo = byId('photo');
  const fileView = byId('source');
  const local = byId('local');
  const shelf = byId('shelf');
  const pages = all('main > article');
  const links = all('a:not(.licence)',menu);
  const handheld = matchMedia('(max-width: 880px)');
  const normalize = value => value.toLowerCase().normalize('NFKC');
  let page, titles, selected, scheduled, noticeTimer;
  const sections = [];

  function message(text) {
    const status=byId('notice');
    clearTimeout(noticeTimer);
    status.textContent=text;
    noticeTimer=setTimeout(()=>status.textContent='',2400);
  }

  // Work entirely from the article text; don't index the encoded attachments.
  for(const article of pages) {
    let section;
    for(const el of article.children) {
      if(!section||el.matches('h2,h3,h4')) {
        const first=!section;
        section={
          name:article.dataset.name, id:first?article.id:el.id,
          title:first?article.querySelector('h1').textContent:el.textContent,
          body:''
        };
        section.heading=normalize(section.name+' '+section.title);
        sections.push(section);
      }
      if(!el.matches('h1,h2,h3,h4,.eyebrow'))
        section.body+=' '+el.textContent.replace(/\s+/g,' ').trim();
    }
    article.hidden=true;
  }
  for(const section of sections) section.folded=normalize(section.body);

  function fillLink(link,article) {
    link.hidden=!article;
    if(article) {
      link.href='#'+article.id;
      link.querySelector('b').textContent=article.dataset.name;
    }
  }

  function keepVisible(list,item) {
    if(!item)return;
    const parent=list.getBoundingClientRect(),child=item.getBoundingClientRect();
    if(child.bottom>parent.bottom-12)list.scrollTop+=child.bottom-parent.bottom+12;
    else if(child.top<parent.top+12)list.scrollTop+=child.top-parent.top-12;
  }

  function highlight() {
    scheduled=false;
    const top=byId('bar').offsetHeight+36;
    let active=-1;
    for(let i=0;i<titles.length;i++) {
      if(titles[i].getBoundingClientRect().top>top)break;
      active=i;
    }
    if(innerHeight+scrollY>=doc.documentElement.scrollHeight-1)active=titles.length-1;
    const current=local.children[active];
    const previous=local.querySelector('[aria-current]');
    if(previous!==current) {
      previous?.removeAttribute('aria-current');
      current?.setAttribute('aria-current','location');
      keepVisible(local,current);
    }
  }
  function update() {
    if(!scheduled) {
      scheduled=true;
      requestAnimationFrame(highlight);
    }
  }
  function currentHash() {
    try {return decodeURIComponent(location.hash.slice(1));} catch {return '';}
  }
  function display(hash,focus=true) {
    const requested=byId(hash);
    const next=requested?.closest('main > article')||pages[0];
    if(page!==next) {
      if(page)page.hidden=true;
      page=next;
      page.hidden=false;
      const i=pages.indexOf(page);
      doc.title=page.dataset.name+' · DigWriter 使用手册';
      for(const image of all('img[data-image]',page)) {
        image.src=assets[image.dataset.image];
        image.removeAttribute('data-image');
      }
      for(const link of links)link.removeAttribute('aria-current');
      links[i].setAttribute('aria-current','page');
      keepVisible(menu,links[i]);
      fillLink(byId('back'),pages[i-1]);
      fillLink(byId('forward'),pages[i+1]);
      titles=all('h2',page);
      const nodes=titles.map(title=>{
        const a=doc.createElement('a');
        a.href='#'+title.id;
        a.textContent=title.textContent;
        return a;
      });
      local.replaceChildren(...nodes);
      byId('contents').hidden=!titles.length;
      local.scrollTop=0;
    }
    if(focus) page.focus({preventScroll:true});
    const target=requested?.closest('article')===next ? requested : page;
    const anchor=target.matches('a[id]')?target.parentElement:target;
    if(target===page)window.scrollTo(0,0);
    else anchor.scrollIntoView({block:'start'});
    update();
  }

  function route(hash) {
    if(currentHash()===hash)display(hash);
    else location.hash=hash;
  }
  addEventListener('hashchange',()=>display(currentHash()));
  addEventListener('scroll',update,{passive:true});
  addEventListener('resize',update,{passive:true});
  for(const [close,dialog] of [['close-menu',drawer],['close-search',search],['close-preview',preview],['close-source',fileView]]) {
    byId(close).addEventListener('click',()=>dialog.close());
    dialog.addEventListener('click',ev=>{
      if(ev.target!==dialog)return;
      const r=dialog.getBoundingClientRect();
      if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)dialog.close();
    });
  }
  byId('toggle-menu').onclick=()=>{
    drawer.append(menu);
    drawer.showModal();
    const active=menu.querySelector('[aria-current]');
    keepVisible(menu,active);
    active?.focus({preventScroll:true});
  };
  drawer.addEventListener('close',()=>shelf.append(menu));
  handheld.addEventListener('change',()=>{if(!handheld.matches)drawer.close();});
  byId('print').onclick=()=>window.print();
  byId('theme').onclick=()=>{
    const root=doc.documentElement;
    const dark=root.dataset.theme?root.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme=dark?'light':'dark';
    message(dark?'已切换为浅色':'已切换为深色');
  };

  function selectHit(i) {
    const n=hits.children.length;
    if(!n) {
      selected=-1;
      query.removeAttribute('aria-activedescendant');
      return;
    }
    hits.children[selected]?.setAttribute('aria-selected','false');
    selected=(n+i)%n;
    const item=hits.children[selected];
    item.setAttribute('aria-selected','true');
    query.setAttribute('aria-activedescendant',item.id);
    keepVisible(hits,item);
  }

  function find() {
    const keys=normalize(query.value.trim()).split(/\s+/).filter(Boolean);
    const choices=[];
    for(const s of sections) {
      let score=0,first=Infinity,match=true;
      for(const key of keys) {
        const at=s.folded.indexOf(key);
        if(at>=0)first=Math.min(at,first);
        if(s.heading.includes(key))score+=5;
        else if(at<0){match=false;break;}
        else score++;
      }
      if(match&&(keys.length||!s.id.includes('/')))choices.push({s,score,first});
    }
    choices.sort((a,b)=>b.score-a.score);
    const nodes=choices.map(({s,first},i)=>{
      const item=doc.createElement('a');
      item.href='#'+s.id;
      item.id='result-'+i;
      item.tabIndex=-1;
      item.setAttribute('role','option');
      item.dataset.target=s.id;
      const title=doc.createElement('strong'),body=doc.createElement('span');
      title.textContent=s.title===s.name?s.name:s.name+'  /  '+s.title;
      const from=Number.isFinite(first)?Math.max(0,first-26):0;
      body.textContent=(from?'…':'')+s.body.slice(from,from+96)+(s.body.length>from+96?'…':'');
      item.append(title,body);
      return item;
    });
    hits.replaceChildren(...nodes);
    byId('hit-info').textContent=!keys.length?'全部章节':nodes.length?
      '找到 '+nodes.length+' 处内容':'没有匹配内容。试试「采样」「面板」或「Ctrl+P」。';
    hits.scrollTop=0;
    selectHit(0);
  }
  function openSearch() {
    if(doc.querySelector('dialog[open]:not(#search-box)'))return;
    if(!search.open)search.showModal();
    find();
    query.focus();
    query.select();
  }
  byId('find').onclick=openSearch;
  query.addEventListener('input',find);
  query.addEventListener('keydown',ev=>{
    if(ev.isComposing || ev.keyCode===229)return;
    if(ev.key==='ArrowDown'||ev.key==='ArrowUp') {
      ev.preventDefault();
      selectHit(selected+(ev.key==='ArrowDown'?1:-1));
    }
    if(ev.key==='Enter'&&hits.children[selected]) {
      ev.preventDefault();
      const hash=hits.children[selected].dataset.target;
      search.close();
      route(hash);
    }
  });
  addEventListener('keydown',ev=>{
    if(ev.isComposing||ev.altKey)return;
    if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='k') {
      ev.preventDefault();
      openSearch();
    }
  });

  function bytes(data) {
    const raw=atob(data.slice(data.indexOf(',')+1));
    const buffer=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)buffer[i]=raw.charCodeAt(i);
    return buffer;
  }
  function download(name) {
    const a=doc.createElement('a');
    a.href=assets[name];
    a.download=name.split('/').pop();
    doc.body.append(a);
    a.click();
    a.remove();
  }

  function inspect(name,label,section) {
    if(!Object.hasOwn(assets,name))return;
    if(/\.(gif|webp)$/i.test(name)||/\/setup-[\w-]+\.png$/i.test(name)) {
      photo.src=assets[name];
      photo.alt=byId('caption').textContent=label;
      preview.classList.remove('original');
      preview.showModal();
      return;
    }
    if(/\.(zip|pdf|ico|png|svg)$/i.test(name))return download(name);
    const excerpt=byId('excerpt');
    const value=new TextDecoder().decode(bytes(assets[name]));
    excerpt.textContent=value;
    byId('filename').textContent=name.split('/').pop();
    byId('download').onclick=()=>download(name);
    fileView.showModal();
    excerpt.scrollTop=0;
    excerpt.scrollLeft=0;
    if(section) {
      const row=value.split('\n').find(line=>line.startsWith('#')&&line.includes(section));
      const i=row?value.indexOf(row):-1;
      if(i>=0) {
        const marker=doc.createElement('mark');
        marker.textContent=row;
        excerpt.replaceChildren(value.slice(0,i),marker,value.slice(i+row.length));
        marker.scrollIntoView({block:'start'});
      }
    }
  }
  byId('magnify').onclick=()=>preview.classList.toggle('original');
  photo.onclick=byId('magnify').onclick;
  preview.addEventListener('close',()=>photo.removeAttribute('src'));
  fileView.addEventListener('close',()=>byId('excerpt').replaceChildren());

  async function copy(el) {
    const code=el.closest('.snippet').querySelector('code');
    try {
      await navigator.clipboard.writeText(code.textContent);
      message('已复制到剪贴板');
    } catch {
      const range=doc.createRange();
      range.selectNodeContents(code);
      const selection=getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      message('内容已选中，按 Ctrl+C 复制');
    }
  }
  doc.addEventListener('click',ev=>{
    const el=ev.target.closest('a,button');
    if(!el)return;
    if(el.matches('.copy'))return copy(el);
    if(el.dataset.file) {
      ev.preventDefault();
      if(drawer.open)drawer.close();
      inspect(el.dataset.file,el.querySelector('img')?.alt||el.textContent,el.dataset.section);
    } else if(el.matches('a[href^="#"]') && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
      ev.preventDefault();
      if(drawer.open)drawer.close();
      if(search.open)search.close();
      const dest=el.getAttribute('href').slice(1);
      route(dest==='main'?page.id:dest);
    }
  });
  display(currentHash(),false);
})();
