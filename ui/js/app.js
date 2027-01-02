/* DigWriter application wiring. */
(function () {
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;

  var SF = window.SF;
  var api = SF.api;
  var $ = SF.$;
  var $$ = SF.$$;

  var doc = document.getElementById('doc');
  var preview = document.getElementById('preview');
  const codeBlockInput=SF.codeBlockInput?.create(doc,()=>isEditable()&&view==='wysiwyg'&&!doc.inert&&!composing);
  var source = document.getElementById('source');
  if (SF.sourceEditor) source = SF.sourceEditor.create(source);
  var lineNumbers = document.getElementById('line-numbers');
  var editorScrollbarEl = document.getElementById('editor-scrollbar');
  var editorScrollThumb = document.getElementById('editor-scrollbar-thumb');
  var docTitle = document.getElementById('doc-title');
  var docPath = document.getElementById('doc-path');
  var docAuthor = document.getElementById('doc-author');
  var statusEl = document.getElementById('save-status');
  var wordEl = document.getElementById('word-count');
  var footLeft = document.getElementById('foot-left');
  var themeSelect = document.getElementById('theme-select');
  var imageInput = document.getElementById('image-input');

  SF.info=SF.createHoverInfo({copy:copyText,context:()=>current});
  let hoverContent=null;

  /* 在渲染视图里输入完 /ref{...} 的 } 后立即转成原子引用。
     源码视图不转换；转换前的 Markdown 快照支持 Ctrl+Z 还原 token。 */
  function convertLiveFigureRef() {
    if (view !== 'wysiwyg' || !doc || appUndoSuppress) return;
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    var range = sel.getRangeAt(0);
    var node = range.startContainer;
    if (!node || node.nodeType !== 3) return;
    var host = node.parentNode;
    if (!host || !host.closest || host.closest('pre,code,a,figcaption,script,style')) return;
    var before = node.nodeValue.slice(0, range.startOffset);
    var match = before.match(/\/ref\{([^{}]+)\}$/);
    if (!match) return;
    var key = match[1].trim();
    if (!key) return;
    captureAppUndo('插入图表引用');
    var map = SF.markdown && SF.markdown.figureRefMap ? SF.markdown.figureRefMap(doc) : {};
    var atom = SF.markdown.referenceAtom(key, map);
    var start = range.startOffset - match[0].length;
    var frag = document.createDocumentFragment();
    if (start > 0) frag.appendChild(document.createTextNode(node.nodeValue.slice(0, start)));
    frag.appendChild(atom);
    if (range.startOffset < node.nodeValue.length) {
      frag.appendChild(document.createTextNode(node.nodeValue.slice(range.startOffset)));
    }
    node.parentNode.replaceChild(frag, node);
    var nextRange = document.createRange();
    nextRange.setStartAfter(atom);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    appUndoArmed = true;
    markDirty();
    scheduleSave();
  }

  function refreshLiveFigureRefs(root) {
    if (!root || !SF.markdown || !SF.markdown.figureRefMap) return;
    var map = SF.markdown.figureRefMap(root);
    if (!map) return;
    Array.prototype.forEach.call(root.querySelectorAll('.sf-ref[data-ref-key], .sf-ref-broken[data-ref-key]'), function (atom) {
      var key = atom.getAttribute('data-ref-key') || '';
      SF.markdown.referenceAtom(key, map, atom);
    });
  }

  doc.addEventListener('input', function (event) {
    var ch = event.data;
    /* 敲下闭合符号就地把公式渲染掉：渲染视图是 contenteditable，Markdown 管线不会
       再跑一遍，不这么做用户只会看到一串 $y=a_b$ 字面量。 */
    if (ch === '$' && SF.math && SF.math.liveConvertAtCaret) {
      SF.math.liveConvertAtCaret();
    }
    if (!ch || ch !== '}') return;
    setTimeout(convertLiveFigureRef, 0);
  });

  doc.addEventListener('paste', function () {
    setTimeout(convertLiveFigureRef, 0);
  });

  function toggleSpoiler(el) {
    if (!el) return;
    var revealed = !el.classList.contains('revealed');
    el.classList.toggle('revealed', revealed);
    el.setAttribute('aria-expanded', revealed ? 'true' : 'false');
    el.setAttribute('title', revealed ? '点击隐藏剧透' : '点击显示剧透');
  }

  doc.addEventListener('click', function (event) {
    var spoiler = event.target && event.target.closest ? event.target.closest('.md-spoiler') : null;
    if (spoiler) {
      event.preventDefault();
      event.stopPropagation();
      toggleSpoiler(spoiler);
      return;
    }
    var toggle = event.target && event.target.closest ? event.target.closest('.md-fn-toggle') : null;
    if (toggle) {
      event.preventDefault();
      event.stopPropagation();
      var item = toggle.closest('.md-fn-item, .md-footnote-def');
      if (item) {
        var open = item.classList.toggle('md-fn-open');
        toggle.textContent = open ? '收起' : '展开';
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
      return;
    }
    var edit = event.target && event.target.closest ? event.target.closest('.md-fn-edit') : null;
    if (!edit) return;
    event.preventDefault();
    event.stopPropagation();
    jumpToFootnoteSource(edit.getAttribute('data-fn-id') || '');
  });

  if (preview) {
    preview.addEventListener('click', function (event) {
      var spoiler = event.target && event.target.closest ? event.target.closest('.md-spoiler') : null;
      if (!spoiler) return;
      event.preventDefault();
      event.stopPropagation();
      toggleSpoiler(spoiler);
    });
  }
  document.addEventListener('keydown', function (event) {
      if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
    var target = event.target;
    if (!target || !target.classList || !target.classList.contains('md-spoiler')) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    toggleSpoiler(target);
  });

  doc.addEventListener('dblclick', function (event) {
    var atom = event.target && event.target.closest ? event.target.closest('a.sf-ref, .sf-ref-broken') : null;
    if (!atom) return;
    event.preventDefault();
    var oldKey = atom.getAttribute('data-ref-key') || '';
    var input = window.prompt('修改图表引用 key（如 fig:handshake）', oldKey);
    if (input === null) return;
    var key = String(input).trim();
    if (!key || key === oldKey) return;
    captureAppUndo('修改图表引用');
    var map = SF.markdown && SF.markdown.figureRefMap ? SF.markdown.figureRefMap(doc) : {};
    SF.markdown.referenceAtom(key, map, atom);
    appUndoArmed = true;
    markDirty();
    scheduleSave();
  });

  /* 原子引用被 Backspace/Delete 删除前先压栈，保证删除也能 Ctrl+Z。 */
  doc.addEventListener('keydown', function (event) {
    if (event.key !== 'Backspace' && event.key !== 'Delete') return;
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    var range = sel.getRangeAt(0);
    var node = range.startContainer;
    if (!node || node.nodeType !== 3 || !node.parentNode) return;
    var atom = event.key === 'Backspace' ? node.previousSibling : node.nextSibling;
    if (!atom || !atom.classList || !atom.classList.contains('sf-ref')) return;
    captureAppUndo('删除图表引用');
    setTimeout(function () { markDirty(); scheduleSave(); }, 0);
  }, true);


  function jumpPreviewLink(root,id) {
    captureNavLocation();
    if(!SF.links.jumpToId(root,id))SF.toast('未找到链接目标');
  }
  // A relative project file such as "capture.sv" is not a web host.
  // Resolve only paths inside this workspace and never read them on hover.
  function previewFile(href){
    if(!current.dir || current.remote || !workspace?.getRoot())return null;
    const hash=href.indexOf('#');
    let rel=hash<0?href:href.slice(0,hash);
    try{rel=decodeURIComponent(rel);}catch{return null;}
    if(!rel || /[:?\x00-\x1f]/.test(rel) || /^[\\/]/.test(rel))return null;
    const ext=SF.extname(rel);
    if(!Object.hasOwn(TEXT_EXT,ext)&&!Object.hasOwn(CODE_EXT,ext)&&!Object.hasOwn(IMAGE_EXT,ext)&&
       !['pdf','drawio','dio','cir','htm','html'].includes(ext))return null;
    const path=SF.resolvePath(current.dir,rel);
    const canonical=p=>p.replace(/\\/g,'/').toLowerCase();
    if(!canonical(path).startsWith(canonical(workspace.getRoot()).replace(/\/+$/,'')+'/'))return null;
    return {path,ext,open:()=>withVisibleEditor(async()=>{
      await openFile(path);
      if(hash>=0 && path===current.path && isEditable()){
        const id=href.slice(hash+1);
        if(view==='source')jumpToSourceAnchor(id);else jumpPreviewLink(view==='split'?preview:doc,id);
      }
    })};
  }
  function connectPreviews(){
    return SF.bindHoverContent({
      doc,preview,graph:kbMap,reveal:revealPanel,locate:locateNodeInGraph,
      editable:()=>isEditable() && view==='wysiwyg',
      url:normalizeUrl,external:openExternalUrl,file:previewFile,jumpLink:jumpPreviewLink,
      jumpNode:id=>withVisibleEditor(()=>revealGraphNode(id)),
      term:id=>terms.find(term=>String(term.id)===id),
      usage:id=>termUsage[id]||0,editTerm,
      showTerm:term=>{
        revealPanel('terms');
        requestAnimationFrame(()=>{
          const find=()=>Array.from(document.querySelectorAll('#term-list .term-item')).find(el=>el.dataset.termId===String(term.id));
          let row=find();
          if(!row&&termFilter){
            document.getElementById('term-filter').value=termFilter='';
            renderTerms();row=find();
          }
          if(row){
            row.scrollIntoView({block:'center',behavior:SF.motion.behavior()});
            row.classList.add('term-flash');
            setTimeout(()=>row.classList.remove('term-flash'),1200);
          }
        });
      },
      editReference:openRefItemEditor,
      citeText:key=>{
        const cached=refEntryText(key);
        if(cached)return cached;
        const refs=SF.markdown.parseReferences(isEditable()?markdownNow():'');
        return refs.entries.find(item=>SF.citations.cleanKey(item.key)===key)?.text;
      },
      locateCite:key=>{
        const refs=SF.markdown.parseReferences(isEditable()?markdownNow():'');
        const entry=refs.entries.find(item=>SF.citations.cleanKey(item.key)===key);
        revealPanel('refs');
        if(entry)jumpToHeadingText('参考文献',entry.line);
      },
      annotation:id=>annotations?.getById(id),
      editNote:ann=>annotations.openEditor(ann),anchor:noteAsAnchor,link:noteAsLink
    });
  }

  var VIEWS = ['wysiwyg', 'source', 'split'];
  var VIEW_LABEL = { wysiwyg: '渲染视图', source: 'Markdown 源码', split: '并排视图' };
  var TEXT_EXT = { md: 1, markdown: 1, mdown: 1 };
  var IMAGE_EXT = { png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, bmp: 1, svg: 1 };
  var CODE_EXT = {
    txt: 1, mk: 1, mak: 1, editorconfig: 1,
    v: 1, vh: 1, sv: 1, svh: 1, c: 1, h: 1, cpp: 1, cc: 1, cxx: 1, hpp: 1, hh: 1,
    py: 1, pyw: 1, js: 1, mjs: 1, cjs: 1, jsx: 1, ts: 1, tsx: 1, rs: 1, go: 1,
    java: 1, kt: 1, kts: 1, cs: 1, rb: 1, php: 1, lua: 1, r: 1, m: 1,
    sh: 1, bash: 1, zsh: 1, ps1: 1, bat: 1, cmd: 1,
    sql: 1, json: 1, jsonc: 1, yaml: 1, yml: 1, toml: 1, ini: 1, conf: 1, cfg: 1,
    sdc: 1, xdc: 1, f: 1, qsf: 1, ucf: 1, svt: 1, sva: 1, vho: 1, vqm: 1,
    xml: 1, xsd: 1, css: 1, scss: 1, less: 1, tcl: 1, vhd: 1, vhdl: 1,
    csv: 1, tsv: 1
  };
  var REPORT_EXT = { html: 1, htm: 1 };
  var CODE_LABEL = {
    txt: '纯文本', v: 'Verilog', vh: 'Verilog 头文件', sv: 'SystemVerilog', svh: 'SystemVerilog 头文件',
    c: 'C', h: 'C/C++ 头文件', cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C++ 头文件', hh: 'C++ 头文件',
    py: 'Python', pyw: 'Python', js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'React JSX',
    ts: 'TypeScript', tsx: 'React TSX', rs: 'Rust', go: 'Go', java: 'Java', kt: 'Kotlin', kts: 'Kotlin',
    cs: 'C#', rb: 'Ruby', php: 'PHP', lua: 'Lua', r: 'R', m: 'Objective-C',
    sh: 'Shell', bash: 'Shell', zsh: 'Shell', ps1: 'PowerShell', bat: '批处理', cmd: '批处理',
    sql: 'SQL', json: 'JSON', jsonc: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', ini: 'INI', conf: '配置', cfg: '配置',
    csv: 'CSV', tsv: 'TSV',
    sdc: 'SDC', xdc: 'XDC', f: 'HDL 文件清单', sva: 'SystemVerilog 断言', svt: 'SystemVerilog', vho: 'VHDL', vqm: 'Verilog', qsf: 'QSF', ucf: 'UCF',
    xml: 'XML', xsd: 'XML', css: 'CSS', scss: 'SCSS', less: 'Less', tcl: 'Tcl', vhd: 'VHDL', vhdl: 'VHDL'
  };
  var HEADING_NUMBERING_KEY = 'sf-desk-heading-numbering';
  var HEADING_SKIP_H1_KEY = 'sf-desk-heading-skip-h1';
  var AUTO_ADD_TEMP_KEY = 'sf-desk-auto-add-temp';

  var current = { path: '', dir: '', title: '', md: '', savedMd: '', kind: 'md' };
  var tabs = [];
  // Buffer objects own text, undo, viewers and pending writes. The two strips
  // only own presentation, order and membership.
  const deskMode=()=>SF.dock?.verificationMode?.()?'hdl':SF.dock?.contentMode()?'content':'panels';
  const sharedElsewhere=tab=>[...owners(tab)].some(id=>id!==deskMode());
  const tabModes=new WeakMap();
  function owners(t){
    if(!tabModes.has(t))tabModes.set(t,new Set([deskMode()]));
    return tabModes.get(t);
  }
  const visibleTabs=()=>tabs.filter(t=>owners(t).has(deskMode()));
  const displayFields=['scrollY','sourceScroll','sourceScrollLeft','previewScroll','codeScroll','codeScrollLeft','viewerScroll','sourceSelection','codeSelection','pdfState','htmlState','view','preview'];
  function captureDeskFiles(persist=false){
    captureTabState();
    const root=workspace.getRoot(),store=SF.sessionStore;
    const items=visibleTabs().map(t=>{
      if(persist)return store.capture(root,t);
      return {tab:t,display:Object.fromEntries(displayFields.map(k=>[k,t[k]]))};
    }).filter(Boolean);
    return {items,active:persist?store.relative(root,current.path):findTab(current.path)};
  }
  function restoreDeskFiles(record,options={}){
    if(workspaceChanging)return;
    const root=workspace.getRoot(),store=SF.sessionStore;
    const match=item=>item?.tab||findTab(store.resolve(root,item?.file));
    const entries=record?.items||[];
    const ordering=new Map();
    for(const item of entries){
      const t=match(item);if(!t||!tabs.includes(t))continue;
      ordering.set(t,ordering.size);
      const display=item.display||store.capture(root,{...item,path:t.path,kind:t.kind});
      if(display)for(const k of displayFields)if(k!=='preview'||item.display)t[k]=display[k];
      if(t.kind==='html'&&display?.htmlState)t.viewerLayer?.__report?.restore(display.htmlState);
    }
    const owner=deskMode();
    for(const tab of tabs){
      const set=owners(tab);
      if(options.merge&&!ordering.has(tab))continue;
      if(!record||ordering.has(tab))set.add(owner);
      else if(set.size>1)set.delete(owner);
    }
    if(record&&!options.merge)tabs.sort((a,b)=>(ordering.get(a)??Infinity)-(ordering.get(b)??Infinity));
    const list=visibleTabs(),now=findTab(current.path);
    const chosen=typeof record?.active==='string'?findTab(store.resolve(root,record.active)):record?.active;
    const next=list.includes(chosen)?chosen:list.includes(now)?now:list[0];
    if(now&&(dirty||current.pendingSave||['drawio','circuit'].includes(now.kind))){
      owners(now).add(owner);
      if(now===next)restoreTabScroll(now,view,showTabSeq);
    }else if(next&&next!==now){
      captureCurrent();clearOpen();++openProgressSeq;
      showTab(next).catch(e=>SF.toast(e.message));
    }else if(next)restoreTabScroll(next,view,showTabSeq);
    else if(now){resetDocUI();viewChrome();}
    renderTabs();
  }
  function initDeskFiles(record){
    const root=workspace.getRoot();
    for(const name of ['content','panels','hdl']){
      const state=record?.[name];if(!state)continue;
      const paths=new Set(state.items.map(item=>SF.sessionStore.resolve(root,item.file)));
      for(const t of tabs){
        if(!tabModes.has(t))tabModes.set(t,new Set());
        if(paths.has(t.path))owners(t).add(name);
      }
    }
    for(const t of tabs){if(SF.layoutStudio)owners(t).clear();if(!owners(t).size)owners(t).add(deskMode());}
  }
  var docLoaded = false;
  var view = 'wysiwyg';
  var navHistory = [];
  var navHistoryRestoring = false;
  var navHistoryHideTimer = 0;
  var navScrollTimer = 0;
  var navBaselineTimer = 0;
  var navEditingUntil = 0;
  var navProgrammaticUntil = 0;
  var lastNavPosition = null;
  var NAV_HISTORY_LIMIT = 40;
  var dirty = false;
  var editSerial = 0;
  var writeSerial = 0;
  var tempSeq = 0;
  var lastRange = null;
  var docCss = '';
  var cssStore = { doc: '', themes: '' };
  var lastOutlineSig = '';
  var mdDirty = false;
  var renderedMd = null;
  var previewMd = null;
  var previewCollapsedKeys = new Set();
  var lineNumbersFor = '';
  var lineNumberCount = 0;
  var codeLineCount = 0;
  var stickyHead = document.getElementById('sticky-head');
  var stickyInner = document.getElementById('sticky-inner');
  var stickyHeadings = null;
  var stickyPositions = null;
  var stickySig = '';
  var stickyFitDirty = true;
  var stickyFitRaf = 0;
  // The first navigation may precede the first visible breadcrumb.
  var stickyReserve=32, stickyMeasured=0;
  var mdHtmlCache = Object.create(null);
  var mdHtmlCacheOrder = [];
  var docRenderSeq = 0;
  var previewRenderSeq = 0;
  var viewSeq = 0;
  var headingNumbering = read(HEADING_NUMBERING_KEY) || 'decimal';
  /* H1 是全文标题，默认不编层级号；只有显式存过 0 的用户保持原设置。 */
  var headingSkipH1 = read(HEADING_SKIP_H1_KEY) !== '0';
  var annotations;
  var outline;
  /* PDF 书签大纲：与 Markdown 大纲是两套上下文，共用 #toc 这一个面板壳。 */
  var pdfOutline = null;
  var pdfOutlinePath = '';
  var pdfViewer = null;
  /* 与 pdfViewer 配对的文档路径：只有对得上才把查看器当作这本书签的来源，
     否则切到另一份 PDF 时会先读到上一份的目录。 */
  var pdfViewerPath = '';
  var pdfOutlineToken = 0;
  var slash;
  var workspace;
  var kbMap = null;
  var automd = null;
  var tabsEl = document.getElementById('tabs');
  var viewerPane = document.getElementById('viewer-pane');
  var viewerBody = document.getElementById('viewer-body');
  var viewerLabel = document.getElementById('viewer-label');
  var viewerTools = document.getElementById('viewer-tools');
  var codePane = document.getElementById('code-pane');
  var codeSource = document.getElementById('code-source');
  if (SF.sourceEditor) codeSource=SF.sourceEditor.create(codeSource,{code:true});
  var codeHighlight = document.getElementById('code-highlight');
  var codeLines = document.getElementById('code-lines');
  var codeLabel = document.getElementById('code-label');
  var imageZoom = 1;
  var imageEl = null;
  var terms = [];
  var termTables = [];
  var activeTermTableId = '';
  var termUsage = Object.create(null);
  var termNeedleCache = null;
  var termPending = null;
  var termFilter = '';
  var termStyle = { font: 'sans', weight: 'bold', style: 'italic', size: 'md', color: 'accent', display: 'both' };
  var regGroups = [];
  var regParsedMd = null;
  var regDrag = null;
  var regDrop = null;
  var regDragPoint = null;
  var regDragRaf = 0;
  var regDragEl = null;
  var regJustDragged = false;
  var regGroupPending = null;
  var regTableEdit = null;
  var regRegisterEdit = null;
  var regInsertPending = null;
  var regInsertFinishing = false;
  var composing = false;
  var linkEditing = null;
  var savedDocRange = null;
  var savedDocText = '';

  var SAMPLE = [
    '# DigWriter',
    '',
    '**Rust + Tauri 本地 Markdown 工作区编辑器**',
    '',
    '> 这是 DigWriter 的界面预览。可以从「工程」打开网络调试或 PCIe 调试，查看模拟数据，或从 HDL IDE 的波形图载入 Atlas。',
    '',
    '## 快速开始',
    '',
    '1. 按 Ctrl+Shift+P 搜索面板和命令。桌面版可用「文件 → 打开文件夹」选择工作区。',
    '2. 在左侧文件树中点击 `.md` 文件开始编辑。',
    '3. 在正文中另起一行输入 `/`，用上下键选择标题、表格、图片或代码块。',
    '',
    '## 三种视图',
    '',
    '| 视图 | 用途 |',
    '| --- | --- |',
    '| 渲染 | 所见即所得，支持高亮与笔记 |',
    '| 源码 | 直接编辑 Markdown |',
    '| 并排 | 左侧源码、右侧实时预览 |',
    '',
    '^ 表 1 三种编辑视图对比',
    '',
    '## 插入示例',
    '',
    '```rust',
    'fn main() {',
    '    println!("DigWriter");',
    '}',
    '```',
    '',
    '<div class="note"><span class="notelbl">注</span> 直接粘贴截图，会自动保存到文档同目录的 assets/ 并在光标处插入图片。</div>',
    '',
    '## 标注',
    '',
    '选中同一段落内的文字，可以添加高亮或笔记；左侧「标注」页可以跳回原文。标注保存在本机，不写入 Markdown 文件。',
    '',
    '## 链接与锚点',
    '',
    '[[anchor:tx-arch|发射通道架构]]',
    '',
    '点击 [查看发射通道](#tx-arch) 跳回本节的锚点；[失效示例](#not-exist) 会被归入「失配链接」分组。',
    '',
    '## 参考文献',
    '',
    '卫星链路常用帧格式参考 SpaceFibre 标准[[cite:1]]。',
    '',
    '- [1] ECSS-E-ST-50-11C, SpaceFibre – Very high-speed serial link'
  ].join('\n');

  function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function store(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }
  function setStatus(text, isDirty) {
    statusEl.textContent = text;
    statusEl.classList.toggle('dirty', !!isDirty);
  }
  function markDirty() {
    var owner = current;
    owner.edit = ++editSerial;
    dirty = true;
    if (SF.localDrafts) SF.localDrafts.schedule(owner, function () {
      if (current !== owner || !dirty || composing) return null;
      return owner.kind === 'code' ? codeSource.value : markdownNow();
    });
    if (isEditable() && view === 'wysiwyg') mdDirty = true;
    var tab = findTab(current.path);
    if (tab) {tab.dirty = true;tab.edited=true;retainTab(tab.path);}
    var active = tabsEl.querySelector('.tab.active');
    if (active) active.classList.add('dirty');
    setStatus('未保存…', true);
    /* QF-1：dirty 变化后同源刷新窗口标题（* 前缀由 titleFor 统一处理，同串自动跳过） */
    setCurrentDocTitle();
  }
  function markSaved() {
    dirty = false;
    mdDirty = false;
    var tab = findTab(current.path);
    if (tab) tab.dirty = false;
    var active = tabsEl.querySelector('.tab.active');
    if (active) active.classList.remove('dirty');
    setStatus('已保存', false);
    /* QF-1：保存完成同源刷新窗口标题（去掉 * 前缀），并立即落地原生标题 */
    setCurrentDocTitle();
    flushDocTitle();
  }
  function hasDoc() { return docLoaded; }
  function setDocLoaded(value) {
    docLoaded = !!value;
    syncMarkdownControls();
    if (figurePanel && !isEditable()) renderFiguresPanel(null);
    updateChrome();
  }
  /* 查找面板跟随「当前文档 + 视图」：切文档/切视图时自动收起，避免它继续指着旧目标 */
  var findScopeKey = '';
  function syncFindScope() {
    if (!window.SF || !SF.find || !SF.find.close) return;
    var key = [current.path || '', current.kind || '', typeof view === 'string' ? view : ''].join('|');
    if (findScopeKey && findScopeKey !== key) SF.find.close({ silent: true });
    findScopeKey = key;
  }

  function updateChrome() {
    syncFindScope();
    document.body.classList.toggle('has-doc', docLoaded || tabs.length > 0);
  }

  function cleanPath(path) {
    var value = String(path || '');
    if (/^\\\\\?\\UNC\\/i.test(value)) return '\\\\' + value.slice(8);
    if (/^\\\\\?\\/i.test(value)) return value.slice(4);
    return value;
  }
  function shortenPath(path, max) {
    var value = cleanPath(path);
    if (!value || value.length <= max) return value;
    var tail = Math.floor(max * 0.55);
    return value.slice(0, max - tail - 1) + '…' + value.slice(-tail);
  }
  function displayPath(path) {
    var value = cleanPath(path);
    var root = cleanPath(workspace ? workspace.getRoot() : '');
    if (value && root) {
      var base = root.replace(/[\\/]+$/, '');
      if (value.toLowerCase().indexOf(base.toLowerCase()) === 0) {
        var rel = value.slice(base.length).replace(/^[\\/]/, '').replace(/\\/g, '/');
        value = SF.basename(base) + (rel ? '/' + rel : '');
      }
    }
    return shortenPath(value, 76);
  }
  function kindOf(path) {
    var ext = SF.extname(path);
    if (Object.hasOwn(REPORT_EXT,ext)) return 'html';
    if (Object.hasOwn(TEXT_EXT,ext)) return 'md';
    if (ext === 'drawio' || ext === 'dio') return 'drawio';
    if (ext === 'cir') return 'circuit';
    if (ext === 'pdf') return 'pdf';
    if (Object.hasOwn(IMAGE_EXT,ext)) return 'image';
    // An unknown text file (including an extensionless remote file) must not
    // be rewritten by the Markdown round trip.
    return 'code';
  }
  function isEditable() { return docLoaded && current.kind === 'md'; }
  function canSwitchMarkdownView() {
    return isEditable() && (!SF.dock?.isActive?.() || panelVisible('editor'));
  }
  function syncMarkdownControls() {
    const enabled=isEditable();
    $$('.view-switch').forEach(group=>{
      group.hidden=!enabled;
      group.querySelectorAll('button').forEach(button=>{button.disabled=!enabled;});
    });
    SF.dock?.syncViewButtons?.();
    SF.workbench?.refresh?.();
  }
  function isCodeDoc() { return docLoaded && current.kind === 'code'; }
  function isTempDoc() { return !!current.temp; }
  function autoAddTemp() { return read(AUTO_ADD_TEMP_KEY) === '1'; }
  var CODE_LANG = {
    v: 'verilog', vh: 'verilog', sv: 'systemverilog', svh: 'systemverilog',
    c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
    py: 'python', pyw: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
    ts: 'typescript', tsx: 'tsx', rs: 'rust', go: 'go', java: 'java', kt: 'kotlin', kts: 'kotlin',
    cs: 'csharp', rb: 'ruby', php: 'php', lua: 'lua', r: 'r', m: 'objectivec',
    sh: 'bash', bash: 'bash', zsh: 'bash', ps1: 'powershell', bat: 'batch', cmd: 'batch',
    sql: 'sql', json: 'json', jsonc: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini', conf: 'ini', cfg: 'ini',
    sva: 'systemverilog', svt: 'systemverilog', vho: 'vhdl', vqm: 'verilog',
    sdc: 'tcl', xdc: 'tcl', qsf: 'tcl', ucf: 'tcl', f: 'filelist', csv: 'csv', tsv: 'tsv',
    xml: 'xml', xsd: 'xml', css: 'css', scss: 'scss', less: 'less', tcl: 'tcl', vhd: 'vhdl', vhdl: 'vhdl'
  };
  function codeLangOf(path) {
    var ext = SF.extname(path);
    if (SF.codeStyle?.makefile(path)) return 'makefile';
    if (ext==='editorconfig') return 'ini';
    return CODE_LANG[ext] || '';
  }
  function codeLabelOf(path) {
    if (SF.codeStyle?.makefile(path)) return 'Makefile';
    if (SF.extname(path)==='editorconfig') return 'EditorConfig';
    return CODE_LABEL[SF.extname(path)] || '代码';
  }
  /* 鼠标事件坐标是视觉像素；元素矩形是布局像素，比较前用实测比例换算。 */
  function layoutPointerY(y) {
    return SF.clientToRectY ? SF.clientToRectY(y) : y;
  }

  /* 面板实例由 dock.js 统一管理，标签未激活时 DOM 仍保持连接。 */
  function revealPanel(name) {
    return !!SF.dock?.revealPanel?.(name);
  }
  function panelVisible(name) {
    return !!SF.dock?.isPanelVisible?.(name);
  }
  let editorLayout=null,editorJump=0;
  function revealEditor() {
    if (!panelVisible('editor') && revealPanel('editor') && !editorLayout) {
      // Dockview restores the pane on its next frame. A large document
      // must lay out at that width before we calculate the destination.
      editorLayout=new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
        editorLayout=null;
        resolve();
      })));
    }
    return editorLayout;
  }
  function withVisibleEditor(fn) {
    const owner=current,mode=viewSeq,request=++editorJump;
    const pending=revealEditor();
    if(!pending)return fn();
    return pending.then(()=>{
      if (current===owner && viewSeq===mode && request===editorJump && panelVisible('editor')) return fn();
    });
  }
  function centerEditorTarget(el) {
    return withVisibleEditor(()=>{
      if (!el?.isConnected) return;
      SF.previewCollapse?.reveal?.(el);
      el.scrollIntoView({behavior:SF.motion.behavior(),block:'center'});
    });
  }

  /* ---------- 节点图谱 ---------- */
  var nodeGraphTimer = 0;
  var graphRefreshPending = false;
  // Source tabs do not own a live WYSIWYG tree. Parse only when the graph is
  // requested. A template keeps source HTML, images and custom elements inert.
  var sourceGraph=null;
  function graphDocument() {
    if (view==='split') return preview;
    if (view==='source' && sourceGraph?.owner===current && sourceGraph.md===current.md) return sourceGraph.root;
    return doc;
  }
  function prepareGraph() {
    if (view!=='source' || !isEditable() || !panelVisible('kb') || current.remote || current.temp) {
      sourceGraph=null;
      return null;
    }
    const owner=current,md=current.md;
    if (sourceGraph?.owner===owner && sourceGraph.md===md) return sourceGraph.ready;
    const target={owner,md,root:document.createDocumentFragment()};
    sourceGraph=target;
    target.ready=Promise.resolve().then(async()=>{
      const html=api.available ? await api.renderMarkdown(md) : window.marked.parse(md);
      if (current!==owner || sourceGraph!==target || md!==owner.md) return;
      const template=document.createElement('template');
      template.innerHTML=html;
      SF.markdown.ensureHeadingIds(template.content);
      target.root=template.content;
    }).catch(()=>{ if (target===sourceGraph) sourceGraph=null; });
    return target.ready;
  }
  function openKnowledgeBase() {
    if (!kbMap) return Promise.resolve();
    return kbMap.load(current.path || '').then(function () {
      kbMap.resize();
    });
  }
  function locateNodeInGraph(id) {
    if (!kbMap) return;
    if (!panelVisible('kb')) revealPanel('kb');
    setTimeout(function () {
      if (kbMap && kbMap.focusNode) kbMap.focusNode(id);
    }, 120);
  }
  function openNodeGraph() { openKnowledgeBase(); }
  function scheduleNodeGraph(delay, preserveView) {
    if (!kbMap) return;
    clearTimeout(nodeGraphTimer);
    graphRefreshPending = true;
    if (!panelVisible('kb')) return;
    var owner = current;
    nodeGraphTimer = setTimeout(function () {
      nodeGraphTimer = 0;
      if (owner !== current || !panelVisible('kb')) return;
      graphRefreshPending = false;
      if (isEditable() && !mdDirty) syncGraphCitations(current.md,true);
      kbMap.refresh(false, !!preserveView);
    }, delay || 80);
  }
  function refreshKbAfterSave(path) {
    if (!path || !/\.md$/i.test(path)) return;
    scheduleNodeGraph(60, true);
  }
  /* 从节点图谱的“新建笔记/锚点节点”入口创建内容，并返回新节点 id。 */
  function createGraphNode(type, opts) {
    opts = opts || {};
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return null; }
    var range = opts.range ? opts.range.cloneRange() : null;
    if (!range && savedDocRange && doc.contains(savedDocRange.startContainer)) range = savedDocRange.cloneRange();
    if (!range || range.collapsed) {
      var sel = window.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed && doc.contains(sel.anchorNode)) range = sel.getRangeAt(0).cloneRange();
    }
    if (!range || range.collapsed) { SF.toast('请先在正文中选择一段文字'); return null; }
    if (type === 'note') {
      var note = window.prompt('笔记内容', '');
      if (!note || !note.trim()) return null;
      var id = annotations && annotations.addFromRange ? annotations.addFromRange(range, 'note', note.trim()) : null;
      if (!id) return null;
      scheduleNodeGraph(30, true);
      return 'note:' + id;
    }
    if (type === 'anchor') {
      var label = opts.label != null ? opts.label : window.prompt('节点名称', '');
      if (label === null) return null;
      var info = annotations && annotations.rangeInfo ? annotations.rangeInfo(range) : null;
      if (!info) { SF.toast('节点需要选择同一段落内的文字'); return null; }
      var added = SF.links.insertAnchor(info, label || '锚点');
      if (!added) { SF.toast('无法在此处创建锚点'); return null; }
      if (window.SF.collab && added.el) {
        var author = SF.collab.currentAuthor();
        if (author) {
          added.el.setAttribute('data-author-id', author.id);
          added.el.setAttribute('data-author-name', author.name);
          added.el.setAttribute('data-author-initials', author.initials || '');
          added.el.setAttribute('data-author-color', author.color || '');
          added.el.setAttribute('data-author-created', String(Date.now()));
        }
      }
      markDirty();
      refreshLinksPanel();
      scheduleSave();
      scheduleNodeGraph(30, true);
      setTimeout(function () { if (kbMap && kbMap.saveView) kbMap.saveView(); }, 160);
      return 'anchor:' + added.id;
    }
    return null;
  }

  /* 划词悬浮条里的「链接」：先把选区变成图谱节点，再复用节点连接弹窗。 */
  function openGraphLinkFromSelection(payload) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var range = payload && payload.range ? payload.range : null;
    var text = payload && (payload.text || payload.quote);
    if ((!text || !String(text).trim()) && range) text = range.toString();
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text) { SF.toast('请先选择一段文字'); return; }
    var label = text.length > 60 ? text.slice(0, 59) + '…' : text;
    var nodeId = createGraphNode('anchor', { range: range, label: label });
    if (!nodeId) return;
    setTimeout(function () {
      if (kbMap && kbMap.openLinkEditorById) kbMap.openLinkEditorById(nodeId);
    }, 80);
  }

  /* 选区创建锚点后，把剪贴板中的节点/链接接到它上面：
     'to' = 选中节点 -> 剪贴板目标；'from' = 剪贴板目标 -> 选中节点。 */
  function linkSelectionToClipboard(direction, range) {
    if (!kbMap || !kbMap.inspectLinkText || !kbMap.addLinkFromText) {
      SF.toast('图谱尚未就绪');
      return;
    }
    var quote = range ? range.toString() : '';
    if (!quote || !quote.trim()) { SF.toast('请先选择一段文字'); return; }
    ctxReadClipboard(function (raw) {
      var value = String(raw == null ? '' : raw).trim();
      if (!value) { SF.toast('剪贴板为空'); return; }
      var info = kbMap.inspectLinkText(value);
      if (!info || !info.ok) {
        SF.toast((info && info.reason) || '剪贴板中没有可识别的节点链接路径');
        return;
      }
      var label = quote.replace(/\s+/g, ' ').trim();
      if (label.length > 60) label = label.slice(0, 59) + '…';
      var nodeId = createGraphNode('anchor', { range: range, label: label });
      if (!nodeId) return;
      var anchorId = nodeId.indexOf('anchor:') === 0 ? nodeId.slice(7) : '';
      /* 图谱面板可能没打开；先显式 load 当前文档，保证锚点已进入 nodes 再建边。 */
      Promise.resolve(kbMap.load ? kbMap.load(current.path || '') : null).then(function () {
        var pending = direction === 'to'
          ? kbMap.addLinkFromText(nodeId, value)
          : kbMap.addLinkFromTextToNode(nodeId, value);
        return Promise.resolve(pending).then(function (ok) {
          if (!ok && anchorId) deleteGraphNode({ type: 'anchor', anchorId: anchorId });
        });
      });
    }, true);
  }

  /* 文档级统一撤销：Markdown + 标注 + 图谱 sidecar。
     文字输入仍走原生撤销；应用命令/图谱操作前压栈。 */
  var appUndoStack = [];
  var APP_UNDO_LIMIT = 40;
  var appUndoSuppress = false;
  var appUndoArmed = false;
  var appUndoBusy = false;

  function cloneJson(value) {
    try { return value == null ? value : JSON.parse(JSON.stringify(value)); } catch (e) { return null; }
  }

  function snapshotDocumentState() {
    if (!current.path || !isEditable() || current.kind !== 'md') return null;
    var state = {
      path: current.path,
      md: markdownNow(),
      annotations: annotations ? cloneJson(annotations.getList()) : [],
      terms: typeof termTables !== 'undefined' ? cloneJson(termTables) : null,
      activeTermTableId: typeof activeTermTableId !== 'undefined' ? activeTermTableId : '',
      sidecar: kbMap && kbMap.exportViewState ? kbMap.exportViewState() : null
    };
    return state;
  }

  function sameSnapshot(a, b) {
    if (!a || !b) return false;
    return a.path === b.path && a.md === b.md &&
      JSON.stringify(a.annotations || []) === JSON.stringify(b.annotations || []) &&
      JSON.stringify(a.terms || []) === JSON.stringify(b.terms || []) &&
      JSON.stringify(a.sidecar || {}) === JSON.stringify(b.sidecar || {});
  }

  function captureAppUndo(label) {
    if (appUndoSuppress) return false;
    var state = snapshotDocumentState();
    if (!state) return false;
    var top = appUndoStack[appUndoStack.length - 1];
    if (sameSnapshot(top, state)) {
      if (label) top.label = label;
      appUndoArmed = true;
      return true;
    }
    state.label = label || '编辑';
    state.at = Date.now();
    appUndoStack.push(state);
    if (appUndoStack.length > APP_UNDO_LIMIT) appUndoStack.shift();
    appUndoArmed = true;
    return true;
  }

  // An asset rename and its Markdown reference have one owner. Serialize them
  // with that document's save and close, without locking other workspaces.
  function queueImageChange(owner,run) {
    var previous=owner.imageChange;
    var task=Promise.resolve(previous).then(async function(){
      if (owner.pendingSave && !await owner.pendingSave) return false;
      return await run();
    }).catch(function(error){
      SF.toast('图片改名未完成，'+(error.message||error));
      return false;
    });
    owner.imageChange=task;
    task.then(function(){if (owner.imageChange===task) owner.imageChange=null;});
    return task;
  }
  async function finishImageChanges(owner) {
    while (owner.imageChange) await owner.imageChange;
    return owner===current;
  }

  function updateImageReferences(markdown,from,to) {
    var fence='';
    return markdown.split('\n').map(function(line){
      var delimiter=line.match(/^ {0,3}(```+|~~~+)/);
      if (fence) {
        if (delimiter && delimiter[1][0]===fence[0] && delimiter[1].length>=fence.length &&
            !line.slice(delimiter[0].length).trim()) fence='';
        return line;
      }
      if (delimiter) {fence=delimiter[1];return line;}
      // Preserve literal filenames, alt text, titles and longer filenames.
      return line.replace(/(!\[(?:\\.|[^\]\\])*\]\(\s*<?)([^)>\s]+)(?=>?[\s)])/g,
        function(whole,prefix,src){return src===from ? prefix+to : whole;});
    }).join('\n');
  }

  async function undoImageChanges(entry,owner) {
    var version=owner.edit,completed=[];
    try {
      for (var op of entry.fileOps.slice().reverse()) {
        if (op.stamp!=null && api.docSignature && await api.docSignature(op.to)!==op.stamp)
          throw new Error('图片已在外部更新');
        var restored=await api.renamePath(op.to,SF.basename(op.from));
        completed.push({from:restored,to:op.to});
        if (current!==owner || owner.path!==entry.path || owner.edit!==version ||
            appUndoStack[appUndoStack.length-1]!==entry) throw new Error('文档已更改');
      }
      return true;
    } catch (error) {
      for (var moved of completed.reverse()) {
        try { await api.renamePath(moved.from,SF.basename(moved.to)); }
        catch (_) { SF.toast('请检查图片文件 '+moved.from); }
      }
      SF.toast('未撤销题注，'+(error.message||error));
      return false;
    }
  }

  async function undoAppEdit() {
    if (appUndoBusy || !appUndoStack.length || !current.path || !isEditable()) return false;
    var owner=current;
    var entry=appUndoStack[appUndoStack.length-1];
    if (entry.path!==owner.path) {
      SF.toast('最近的撤销记录不属于当前文档');
      return false;
    }
    appUndoBusy=true;
    try {
      if (owner.imageChange && !await finishImageChanges(owner)) return false;
      if (owner!==current || appUndoStack[appUndoStack.length-1]!==entry) return false;
      if (entry.fileOps?.length && api.available) {
        var restored=await queueImageChange(owner,function(){return undoImageChanges(entry,owner);});
        if (!restored || owner!==current) return false;
      }
      appUndoStack.pop();
      appUndoArmed=false;
      appUndoSuppress=true;
      if (annotations && entry.annotations) annotations.load(cloneJson(entry.annotations));
      if (entry.terms) {
        termTables=cloneJson(entry.terms);
        activeTermTableId=entry.activeTermTableId || (termTables[0] && termTables[0].id) || '';
        saveTermTables();
        renderTermTableSelect();
        renderTerms();
        refreshTermHighlights();
      }
      var changed=replaceMarkdown(entry.md);
      appUndoSuppress=false;
      var restoredContent=await Promise.all([changed,entry.fileOps?.length && SF.localDrafts?.flush()]);
      if (!restoredContent[0] || owner!==current) return false;
      if (kbMap && kbMap.importViewState && entry.sidecar)
        await Promise.resolve(kbMap.importViewState(entry.sidecar));
      if (current===owner) {
        scheduleNodeGraph(40,true);
        SF.toast('已撤销'+(entry.label||'上一步操作'));
      }
      return true;
    } finally {
      appUndoSuppress=false;
      appUndoBusy=false;
      appUndoArmed=appUndoStack.length>0;
    }
  }

  function captureGraphUndo(label) { return captureAppUndo(label || '图谱操作'); }
  function undoGraphEdit() { return undoAppEdit(); }

  if (doc) doc.addEventListener('beforeinput', function () { appUndoArmed = false; });
  if (source) source.addEventListener('beforeinput', function () { appUndoArmed = false; });
  document.addEventListener('beforeinput', function () { appUndoArmed = false; }, true);
  /* 标注/术语/图表面板的操作入口在调用各自模块前统一压栈；
     这些模块的回调只能拿到“已修改”状态，拿不到修改前快照。 */
  document.addEventListener('pointerdown', function (event) {
    var target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('#annot-list, #annot-toolbar, #annot-editor, #term-list, #term-toolbar, #term-editor, #fig-list, #fig-toolbar, #kb-panel, #kb-canvas-wrap')) {
      captureAppUndo('标注/术语/图表/图谱');
    } else if (target.closest('#settings-kb-node-colors, #settings-kb-force, #settings-kb-edge-matrix')) {
      captureAppUndo('图谱设置');
    }
  }, true);
  document.addEventListener('change', function (event) {
    var target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('#settings-kb-node-colors, #settings-kb-force, #settings-kb-edge-matrix')) {
      captureAppUndo('图谱设置');
    }
  }, true);
  function deleteGraphNode(node) {
    if (!node) return false;
    if (node.type === 'note') {
      captureGraphUndo('删除笔记');
      if (annotations && annotations.remove) annotations.remove(node.annotId);
      scheduleNodeGraph(30, true);
      return true;
    }
    if (node.type === 'anchor') {
      captureGraphUndo('删除锚点');
      if (view === 'wysiwyg') {
        if (SF.links.removeAnchorDom(doc, node.anchorId)) markDirty();
        refreshLinksPanel();
        scheduleSave();
      } else {
        replaceMarkdown(SF.links.removeAnchorMarkdown(markdownNow(), node.anchorId));
      }
      scheduleNodeGraph(40, true);
      return true;
    }
    if (node.type === 'heading') {
      var heading = node.el;
      if (!heading || !heading.parentNode) return false;
      captureGraphUndo('删除层级');
      heading.parentNode.removeChild(heading);
      markDirty();
      scheduleSave();
      scheduleNodeGraph(40, true);
      return true;
    }
    if (node.type === 'image') {
      var img = node.el;
      if (!img || !img.parentNode) return false;
      captureGraphUndo('删除图片');
      var fig = img.closest ? img.closest('figure.sf-fig') : null;
      if (fig && fig.querySelectorAll('img').length <= 1) fig.parentNode.removeChild(fig);
      else img.parentNode.removeChild(img);
      markDirty();
      scheduleSave();
      scheduleNodeGraph(40, true);
      return true;
    }
    return false;
  }

  /* ---------- boot ---------- */
  /* 界面缩放（Ctrl+滚轮 / Ctrl+0 / Ctrl+= / Ctrl+-）只缩放「编辑区」：源码与代码视图
     改字号，渲染视图等比缩放正文；顶栏、标签栏、面板等框架始终 100%，与 VS Code 一致。 */
  var uiZoom = 1;
  var zoomToastTimer = 0;

  /* 顶部固定栏（顶栏 + 标签栏）底边：窗口宽度或面板变化后实时测量，避免跳转偏移。 */
  /* getBoundingClientRect 在 CSS zoom 回退时是「渲染后」的坐标；CSS 变量 / sticky
     的 top 用的是布局像素。这里把两种单位分开，避免缩放后粘性标题被二次放大。 */
  function layoutRectScaleY() {
    try {
      if (SF.layoutViewport) {
        var view = SF.layoutViewport();
        if (view && view.rectScaleY > 0.01) return view.rectScaleY;
      }
    } catch (e) { /* ignore */ }
    return 1;
  }
  /* ⑥ 顶部 chrome 高度单一来源：CSS 变量 --chrome-h（40px 单行 titlebar）；
     DOM 实测优先，量不到时回退变量，最后 40。 */
  function chromeHCss() {
    var v = 0;
    try {
      v = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--chrome-h'));
    } catch (err) { v = 0; }
    return isFinite(v) && v > 0 ? v : 40;
  }
  /* ⑥ 窗口标题与 document.title 同源同串：5 种格式（无文档 / 有文档 / 未保存 * / 远程：/ 超 120 字符截断）。
     调用方只传"标签"（文件名或 remoteTitle），格式与 * 前缀在这里统一生成；200ms 去抖 + 同串跳过。 */
  var docTitleTimer = 0;
  var docTitleLast = '';
  function titleFor(label) {
    var text = String(label == null ? '' : label).trim();
    if (!text) return 'DigWriter';
    if (text.length > 120) text = text.slice(0, 119) + '…';
    return (dirty ? '*' : '') + text + ' — DigWriter';
  }
  function flushDocTitle() {
    /* 保存完成后立即同步原生标题（不等待 200ms 去抖），保证窗口标题与 document.title 同帧一致 */
    clearTimeout(docTitleTimer);
    docTitleTimer = 0;
    try {
      if (SF.api && SF.api.setWindowTitle) SF.api.setWindowTitle(docTitleLast || document.title);
    } catch (err) { /* ignore */ }
  }
  function setCurrentDocTitle() {
    if (current.remote) setDocTitle('远程：' + current.title);
    else setDocTitle(current.title);
  }
  function setDocTitle(label) {
    var text = titleFor(label);
    if (text === docTitleLast) return;
    docTitleLast = text;
    document.title = text;
    clearTimeout(docTitleTimer);
    docTitleTimer = setTimeout(function () {
      docTitleTimer = 0;
      try { if (SF.api && SF.api.setWindowTitle) SF.api.setWindowTitle(text); } catch (err) { /* ignore */ }
    }, 200);
  }

  /* 渲染像素：滚动跳转、大纲定位使用（与 getBoundingClientRect / scrollY 同单位）。 */
  function chromeBottom() {
    var tabbar = document.getElementById('tabbar');
    if (tabbar) {
      var rect = tabbar.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > 0) return Math.round(rect.bottom);
    }
    return chromeHCss();
  }
  /* 布局像素：sticky top / CSS 变量使用，不受 CSS zoom 二次缩放影响。 */
  function chromeBottomCss() {
    var tabbar = document.getElementById('tabbar');
    if (tabbar && tabbar.offsetHeight > 0) {
      var top = 0;
      try {
        var computed = parseFloat(window.getComputedStyle(tabbar).top);
        if (isFinite(computed)) top = computed;
      } catch (e) { /* 使用默认值 */ }
      return Math.round(top + tabbar.offsetHeight);
    }
    return chromeHCss();
  }
  function readingInset() {
    return Math.max(32,stickyReserve)+8;
  }
  function jumpOffset() {
    return (dockActive()?0:chromeBottom())+readingInset();
  }
  function syncJumpOffset() {
    // Keep native scrollIntoView and explicit panel jumps in the same
    // coordinate system, including the sticky chapter trail.
    var offset=dockActive()?0:chromeBottomCss();
    const value=(offset+readingInset())+'px';
    const style=document.documentElement.style;
    if(style.getPropertyValue('--sf-jump-offset')!==value)style.setProperty('--sf-jump-offset',value);
    return offset;
  }

  /* 面板就绪后 #workspace 是唯一的正文滚动根，挂载前使用页面的滚动元素。 */
  function dockActive() {
    return !!(window.SF && SF.dock && SF.dock.isActive && SF.dock.isActive());
  }
  function scrollRoot() {
    if (dockActive()) {
      var panel = document.querySelector('body.dock-mode .dock-pane-body>#workspace');
      if (panel) return panel;
    }
    return document.scrollingElement || document.documentElement;
  }
  function isScrollRootEl(el) {
    return el === (document.scrollingElement || document.documentElement);
  }
  function scrollTop() {
    var root = scrollRoot();
    if (isScrollRootEl(root)) return window.scrollY || root.scrollTop || 0;
    return root.scrollTop || 0;
  }
  function scrollMax() {
    var root = scrollRoot();
    if (isScrollRootEl(root)) return Math.max(0, root.scrollHeight - window.innerHeight);
    return Math.max(0, root.scrollHeight - root.clientHeight);
  }
  function scrollToY(y, behavior) {
    var root = scrollRoot();
    var top = Math.max(0, Number(y) || 0);
    if (isScrollRootEl(root)) {
      window.scrollTo({ top: top, behavior: behavior || 'auto' });
    } else if (behavior && behavior !== 'auto' && root.scrollTo) {
      root.scrollTo({ top: top, behavior: behavior });
    } else {
      root.scrollTop = top;
    }
  }
  /* 视口坐标转换为内容坐标时，扣除编辑面板自身的顶部位置。 */
  function scrollOriginY() {
    var root = scrollRoot();
    var y = scrollTop();
    if (isScrollRootEl(root)) return y;
    var rectTop = 0;
    try { rectTop = root.getBoundingClientRect().top || 0; } catch (err) { rectTop = 0; }
    return y - rectTop;
  }
  /* 面板就绪前使用窗口事件。挂载后重新绑定到面板。 */
  function scrollTarget() {
    if (dockActive()) {
      var panel = document.querySelector('body.dock-mode .dock-pane-body>#workspace');
      if (panel) return panel;
    }
    return window;
  }
  /* 面板初次挂载后绑定滚动监听 */
  var scrollRootBindings = [];
  function bindScrollRoot(fn) {
    var entry = null;
    for (var i = 0; i < scrollRootBindings.length; i += 1) {
      if (scrollRootBindings[i].fn === fn) { entry = scrollRootBindings[i]; break; }
    }
    if (!entry) { entry = { fn: fn, target: null }; scrollRootBindings.push(entry); }
    var target = scrollTarget();
    if (entry.target === target) return;
    if (entry.target) {
      try { entry.target.removeEventListener('scroll', fn, { passive: true }); } catch (err) { /* ignore */ }
    }
    entry.target = target;
    try { target.addEventListener('scroll', fn, { passive: true }); } catch (err) { /* ignore */ }
  }
  function rebindDocScroll() {
    for (var i = 0; i < scrollRootBindings.length; i += 1) bindScrollRoot(scrollRootBindings[i].fn);
    /* 换根后跳转偏移（--sf-jump-offset）与粘性标题都要按新根重算 */
    syncJumpOffset();
    if (view === 'wysiwyg') {
      invalidateStickyPositions();
      updateStickyHead();
    }
    scheduleEditorScrollbar();
  }

  function scrollToElement(el) {
    return withVisibleEditor(()=>{
      if(!el?.isConnected)return;
      SF.previewCollapse?.reveal?.(el);
      syncJumpOffset();
      if (/^H[1-6]$/.test(el.tagName)) {
        el.scrollIntoView({behavior:SF.motion.behavior(),block:'start'});
        return;
      }
      var top = scrollOriginY() + el.getBoundingClientRect().top - jumpOffset();
      scrollToY(top, SF.motion.behavior());
    });
  }

  /* 缩放不再动 documentElement：一旦给 html 加 zoom，vh 长度和整个界面都会跟着变，
     那是「整窗缩放」。这里只写一个 CSS 变量，由样式决定缩放哪些编辑元素。 */
  function applyEditorScale(value) {
    uiZoom = Math.max(0.5, Math.min(2, Math.round(value * 100) / 100));
    var root = document.documentElement;
    if (uiZoom === 1) root.style.removeProperty('--editor-scale');
    else root.style.setProperty('--editor-scale', String(uiZoom));
  }
  /* 缩放或窗口变化后，所有浮层按当前选区/输入位置重新定位，而不是保留旧的屏幕坐标。 */
  function relayoutFloatingUi() {
    if (annotations && annotations.reposition) annotations.reposition();
    if (slash && slash.reposition) slash.reposition();
    SF.info.layout();
    if (SF.mermaid && SF.mermaid.refitAll) SF.mermaid.refitAll();
    syncJumpOffset();
    /* 缩放/面板宽度变化后，标题的屏幕坐标缓存和粘性标题尺寸都要重算。 */
    invalidateStickyPositions();
    stickyFitDirty = true;
    if (view === 'wysiwyg') updateStickyHead();
  }
  var floatingRaf = 0;
  var floatingTimer = 0;
  function relayoutFloatingUiSoon() {
    if (floatingRaf) cancelAnimationFrame(floatingRaf);
    floatingRaf = requestAnimationFrame(function () {
      floatingRaf = 0;
      relayoutFloatingUi();
    });
    clearTimeout(floatingTimer);
    /* 原生 setZoom 是异步生效的，稍后再校正一次。 */
    floatingTimer = setTimeout(function () {
      floatingTimer = 0;
      relayoutFloatingUi();
    }, 180);
  }
  function applyUiZoom(value, notify) {
    applyEditorScale(value);
    store('sf-desk-zoom', String(uiZoom));
    invalidateGutterWidth();
    relayoutFloatingUiSoon();
    if (notify) {
      clearTimeout(zoomToastTimer);
      zoomToastTimer = setTimeout(function () {
        SF.toast('编辑区缩放 ' + Math.round(uiZoom * 100) + '%');
      }, 160);
    }
  }
  function bindZoom() {
    uiZoom = parseFloat(read('sf-desk-zoom'));
    if (!isFinite(uiZoom)) uiZoom = 1;
    uiZoom = Math.max(0.5, Math.min(2, uiZoom));
    applyUiZoom(uiZoom, false);
    /* Ctrl+滚轮：悬停在正文表格上只缩放这张表（50%–200%，按文档 + 表序持久化）；
       其余位置按「当前鼠标所在区域」路由（VS Code 口径，v1.31.0）：
         编辑区 / 渲染视图 / 正文 → 编辑区缩放（applyUiZoom）
         终端面板 → 终端字号（terminal.js 自己的 wheel 监听负责，这里不抢）
         寄存器面板 → 寄存器字号（font-size.js 的 SF.fontSize.setReg，未提供则不缩放）
         其他面板（文件/大纲/参考/图谱/Git/工具等）→ 不做任何缩放
       region 之外的旧行为（一律 applyUiZoom）已删除。 */
    function wheelZoomRegion(target) {
      if (!target || !target.closest) return '';
      if (target.closest('#terminal-panel')) return 'terminal';
      if (target.closest('#registers-panel')) return 'registers';
      if (target.closest('#workspace, #viewer-pane, #main, .dock-host-editor')) return 'editor';
      return '';
    }
    function zoomStep(deltaY) {
      return deltaY > 0 ? -0.1 : 0.1;
    }
    function tableZoomStorageKey() {
      return 'digwriter.table-zoom:' + ((current && current.path) || '');
    }
    /* 会话内兜底：localStorage 写入失败/被清理时，表格放大比例仍能在本次会话里保持；
       否则下一次 applyTableZooms（滚动等引起的重绘）会把刚放大的表格恢复成 100%。 */
    var tableZoomMemo = {};
    function readTableZoomMap() {
      var key = tableZoomStorageKey();
      var map = {};
      try { map = JSON.parse(read(key) || '{}') || {}; } catch (e) { map = {}; }
      var memo = tableZoomMemo[key];
      if (memo) {
        for (var k in memo) {
          if (Object.prototype.hasOwnProperty.call(memo, k)) map[k] = memo[k];
        }
      }
      return map;
    }
    function writeTableZoomMap(map) {
      tableZoomMemo[tableZoomStorageKey()] = map;
      try { write(tableZoomStorageKey(), JSON.stringify(map)); } catch (e) {}
    }
    function tableIndexOf(table) {
      return Array.prototype.indexOf.call(doc.querySelectorAll('table'), table);
    }
    function applyTableZooms() {
      if (!doc) return;
      var map = readTableZoomMap();
      Array.prototype.forEach.call(doc.querySelectorAll('table'), function (table, index) {
        var scale = map[index] || map[String(index)];
        /* 只加不减：没有记录时保留元素上已有的 zoom。
           复位由 setTableZoom（用户把比例调回 100%）负责移除，避免一次滚动重绘把放大比例抹掉。 */
        if (scale) table.style.zoom = String(scale);
      });
    }
    function setTableZoom(table, scale) {
      var index = tableIndexOf(table);
      if (index < 0) return;
      var next = Math.max(0.5, Math.min(2, Math.round(scale * 10) / 10));
      if (next === 1) table.style.removeProperty('zoom');
      else table.style.zoom = String(next);
      var map = readTableZoomMap();
      if (next === 1) delete map[index]; else map[index] = next;
      writeTableZoomMap(map);
    }
    window.addEventListener('wheel', function (event) {
      if (!(event.ctrlKey || event.metaKey)) return;
      var table = event.target && event.target.closest ? event.target.closest('#doc table') : null;
      if (table) {
        event.preventDefault();
        setTableZoom(table, (parseFloat(table.style.zoom) || 1) + (event.deltaY > 0 ? -0.1 : 0.1));
        return;
      }
      var region = wheelZoomRegion(event.target);
      if (region === 'editor') {
        event.preventDefault();
        applyUiZoom(uiZoom + zoomStep(event.deltaY), true);
        return;
      }
      if (region === 'registers') {
        /* 寄存器字号走 font-size.js 的 setReg（寄存器任务提供）；未提供时保持原生滚动，不做全局缩放 */
        var setReg = SF.fontSize && SF.fontSize.setReg;
        if (typeof setReg !== 'function' || typeof SF.fontSize.reg !== 'function') return;
        event.preventDefault();
        setReg(SF.fontSize.reg() + (event.deltaY > 0 ? -1 : 1));
        return;
      }
      /* terminal：由 terminal.js 的 wheel 监听调字号；其他面板：不缩放、不 preventDefault */
    }, { passive: false });
    var tableZoomTimer = 0;
    var tableZoomObserver = new MutationObserver(function () {
      clearTimeout(tableZoomTimer);
      tableZoomTimer = setTimeout(applyTableZooms, 80);
    });
    if (doc) tableZoomObserver.observe(doc, { childList: true, subtree: true });
    applyTableZooms();
  }

  var appVersionLabel = 'v3.11.0';

  function loadAppVersion() {
    if (!api.available) return;
    api.appVersion().then(function (version) {
      if (!version) return;
      appVersionLabel = 'v' + version;
      var foot = document.getElementById('app-version');
      if (foot) foot.textContent = appVersionLabel;
      var modal = document.getElementById('help-version');
      if (modal) modal.textContent = appVersionLabel;
    }).catch(function () {});
  }

  function boot() {
    var theme = read('sf-desk-theme') || (SF.DEFAULT_THEME || 'dark-modern');
    SF.applyTheme(theme);
    try { if (window.SF && SF.bgImage) SF.bgImage.refresh(); } catch (err) { console.error('[bg-image] refresh failed', err); }
    try { if (window.SF && SF.panelBg) SF.panelBg.refresh(); } catch (err) { console.error('[panel-bg] refresh failed', err); }
    themeSelect.value = theme;
    applyTermStyle();
    bindZoom();
    var savedView = read('sf-desk-view');
    if (VIEWS.indexOf(savedView) >= 0) view = savedView;

    outline = SF.outline.create({
      nav: document.getElementById('toc'),
      emptyEl: document.getElementById('outline-empty'),
      onJump: jumpToHeading,
      getOffsetTop: jumpOffset,
      getNumbering: function () {
        return { style: headingNumbering, skipH1: headingSkipH1 };
      }
    });
    annotations = SF.createAnnotations({
      doc: doc,
      listEl: document.getElementById('annot-list'),
      emptyEl: document.getElementById('annot-empty'),
      countEl: document.getElementById('annot-count'),
      toolbar: document.getElementById('annot-toolbar'),
      editorEl: document.getElementById('annot-editor'),
      onChange: function () { saveAnnotations(); markDirty(); scheduleSave(); appUndoArmed = true; if (kbMap) scheduleNodeGraph(40, true); },
      onBeforeJump: function () {
        return withVisibleEditor(()=>view!=='wysiwyg' ? setView('wysiwyg') : undefined);
      },
      onTerm: onSelectionTerm,
      onAnchor: createAnchorFromSelection,
      onLink: openGraphLinkFromSelection,
      onCite: onSelectionCite,
      onFormat: function (cmd) { runCommand(cmd); }
    });
    slash = SF.createSlashMenu({
      doc: doc,
      menu: document.getElementById('slash-menu'),
      itemsEl: document.getElementById('slash-items'),
      onCommand: executeSlashCommand,
      ensureBlock: function () { if (automd) automd.ensureRootBlocks(); },
      resolveBlock: function () { return currentBlockEl(); }
    });
    automd = SF.createAutoMarkdown({
      doc: doc,
      onChange: function () {
        markDirty();
        scheduleSave();
        scheduleOutline();
        scheduleCount();
        scheduleSections();
        if (scheduleLiveDecorations) scheduleLiveDecorations();
      }
    });
    workspace = SF.createWorkspace({
      treeEl: document.getElementById('file-tree'),
      emptyEl: document.getElementById('tree-empty'),
      nameEl: document.getElementById('ws-name'),
      pathEl: document.getElementById('ws-path'),
      onOpen: openFile
    });
    if(SF.remoteWorkspace)SF.remoteWorkspace.bind(workspace);
    else document.addEventListener('DOMContentLoaded',()=>SF.remoteWorkspace?.bind(workspace),{once:true});
    kbMap = SF.nodegraph.init({
      panelVisible: () => panelVisible('kb'),
      canvas: document.getElementById('kb-canvas'),
      webglCanvas: document.getElementById('kb-webgl'),
      wrap: document.getElementById('kb-canvas-wrap'),
      statusEl: document.getElementById('kb-status'),
      badgeEl: document.getElementById('kb-count'),
      api: api,
      getDoc: graphDocument,
      getGraphInput: function () { return !dirty && current.kind==='md' ? current.md : null; },
      getRenderedHeadings: function () {
        if (dirty || current.edit || current.kind!=='md' || view!=='wysiwyg' ||
            renderedMd!==current.md || outline?.getMode()!=='root') return null;
        var items=outline.getHeadings();
        if (!items?.length || !doc.contains(items[0].el) || !doc.contains(items[items.length-1].el)) return null;
        return items;
      },
      prepareGraph: prepareGraph,
      getAnnotations: function () { return annotations ? annotations.getList() : []; },
      getCurrentPath: function () { return current.path; },
      getDocMeta: function () { return current.docMeta || null; },
      getRoot: function () { return workspace.getRoot(); },
      openDoc: function (path) { openFile(path); },
      openFile: openFile,
      openExternal: openExternalUrl,
      jumpNote: function (id) {
        if (view !== 'wysiwyg') { jumpToSourceNote(id); return; }
        annotations.jump(id);
      },
      jumpAnchor: function (id) {
        if (view !== 'wysiwyg') { jumpToSourceAnchor(id); return; }
        SF.links.jumpToId(doc, id);
      },
      jumpHeading: function (el) {
        if (!el) return;
        if (view !== 'wysiwyg') { jumpToSourceHeading(el); return; }
        scrollToElement(el);
      },
      jumpImage: function (img) {
        if (!img) return;
        if (view!=='wysiwyg') setView('wysiwyg').then(()=>centerEditorTarget(img));
        else centerEditorTarget(img);
      },
      deleteNode: deleteGraphNode,
      createNode: createGraphNode,
      onEdgeClick: function (edge, event) { showEdgeMenu(edge, event); },
      onNodeHover:(node,spot)=>hoverContent?.graphHover(node,spot)
    });

    bindUI();
    loadAppVersion();
    bindNavHistory();
    if (SF.links) {
      SF.links.bindInteractions({
        roots: [doc, preview],
        onExternal:href=>{
          const file=previewFile(href);
          if(file)file.open();else openExternalUrl(href);
        },
        onInternal:(id,root)=>jumpPreviewLink(root,id)
      });
    }
    for (const input of [source,codeSource]) input.addEventListener('select',()=>SF.sessions?.schedule());
    hoverContent=connectPreviews();
    bindCiteClick();
    applyViewChrome(view);
    syncJumpOffset();
    renderTabs();
    if (api.available) {
      SF.sessions=sessionHost();
      SF.shellReady = new Promise(function (resolve) {
        SF.workspaceReady=bootDesktop(resolve);
        SF.workspaceReady.then(resolve, resolve);
      });
    } else {
      bootDemo();
    }
    var chromeRaf = 0;
    function scheduleChromeUpdate() {
      if (chromeRaf) return;
      chromeRaf = requestAnimationFrame(function () {
        chromeRaf = 0;
        if (view !== 'wysiwyg') return;
        if (resizeBusy()) { resizeDeferrer.request(); return; }   /* 拖拽中只置 dirty */
        outline.updateActive();
        updateStickyHead();
      });
    }
    /* 滚动监听绑「滚动根」而不是写死 window：停靠态 document 不可滚（见 scrollRoot 注释）；
       停靠启停换根时，由 ui/js/dock.js 调 SF.appActions.rebindDocScroll() 重绑。 */
    bindScrollRoot(scheduleChromeUpdate);
    bindScrollRoot(scheduleEditorScrollbar);
      doc.addEventListener('sf:fold-change',function(){
        invalidateStickyHeadings();
        outline.invalidatePositions();
        scheduleChromeUpdate();
        scheduleEditorScrollbar();
      });
    window.addEventListener('resize', scheduleEditorScrollbar);
    window.addEventListener('resize', function () {
      /* 连续拉伸期间打 .window-resizing 标记：重活压到 120ms 空闲后一次做完。 */
      noteWindowResize();
      relayoutFloatingUiSoon();
      if (view === 'wysiwyg') scheduleChromeUpdate();
    });
    /* 拉分隔条结束：dock.js 广播 sf:sash-drag-end（含 8s 兜底恢复路径），
       这里立刻排一次收尾；拖拽期间所有尺寸变化只置 dirty。 */
    document.addEventListener('sf:sash-drag-end', function () {
      resizeDeferrer.request();
    });
    /* dock 模式切到某个面板页签时，按需刷新该面板的内容
       （文档加载时只有当时可见的页签会被 renderSections 渲染到）。 */
    document.addEventListener('sf:dock-panel-shown', function (event) {
      var id = event && event.detail && event.detail.id;
      if (id === 'registers') renderRegisters();
      else if (id === 'terms') renderTerms();
      else if (id === 'figures') renderFiguresPanel(isEditable() ? markdownNow() : null);
      else if (id === 'annex') renderAnnexPanel(isEditable() ? markdownNow() : null);
      else if (id === 'refs') renderRefPanel(isEditable() ? markdownNow() : null);
      else if (id === 'remote') SF.remote?.onShow?.();
      else if (id === 'kb' && kbMap) {
        kbMap.resize();
        // Do not rescan on ordinary focus changes. Replay hidden edits once
        // when the panel gets a measurable viewport, including source mode.
        if (graphRefreshPending && isEditable() && !current.temp && !current.remote && !workspaceChanging)
          scheduleNodeGraph(32,true);
      }
      else if (id === 'links') renderLinks(isEditable() ? markdownNow() : null);
    });
    /* 只用观察顶部栏与正文区域尺寸变化，重算跳转偏移与大纲高亮。 */
    if (window.ResizeObserver) {
      var layoutObserver = new ResizeObserver(function () {
        /* 不再在 RO 回调里逐帧跑重活：置脏后由 resizeDeferrer 在拖拽结束/空闲时收尾。 */
        resizeDeferrer.request();
      });
      ['appbar', 'tabbar', 'workspace'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) layoutObserver.observe(el);
      });
    }
    /* 正文高度变化（输入、标注、术语高亮、窗口缩放）后失效标题偏移缓存。 */
    if (window.ResizeObserver) {
      var contentObserver = new ResizeObserver(function () {
        outline.invalidatePositions();
        invalidateStickyPositions();
        scheduleEditorScrollbar();
      });
      contentObserver.observe(doc);
    }
  }

  /* 导出的独立 HTML 需要两段样式：文档结构（doc-theme.css）+ 全部配色
     （vscode-themes.css，16 套 VS Code 主题逐主题切片，整段内联后导出页也能切主题）。 */
  async function ensureDocCss() {
    await Promise.all([['doc', 'doc-theme'], ['themes','vscode-themes'], ['previews','hover-info']].map(async function (entry) {
      var key = entry[0];
      if (cssStore[key]) return;
      try {
        var res = await fetch('css/' + entry[1] + '.css');
        if (res.ok) cssStore[key] = await res.text();
      } catch (e) {}
    }));
    docCss = [cssStore.doc, cssStore.themes].filter(Boolean).join('\n');
    return docCss;
  }

  function looksLikeSystemDir(path) {
    var value = String(path || '').toLowerCase().replace(/\//g, '\\');
    if (value.indexOf('\\\\?\\') === 0) value = value.slice(4);
    return value.indexOf('c:\\windows') === 0 ||
      value.indexOf('c:\\program files') === 0 ||
      value === 'c:\\';
  }

  async function bootDesktop(shellReady) {
    try {
      var cwd = await api.workspaceRoot();
      var root = cwd;
      var storedWorkspace = SF.sessions.enabled() && read('sf-desk-workspace');
      if (storedWorkspace && !looksLikeSystemDir(storedWorkspace)) {
        try { root = await api.setWorkspace(normalizeFolderPath(storedWorkspace)); }
        catch (e) { root = await api.setWorkspace(cwd); }
      } else {
        root = await api.setWorkspace(cwd);
      }
      SF.refs?.setWorkspace?.(root);
      await Promise.all([workspace.setRoot(root), SF.profile && SF.profile.ready]);
      SF.hdl?.activateWorkspace?.(root);
      if (SF.collab) SF.collab.resetRoot();
      if (SF.profile) SF.profile.publish().catch(function () {});
      if (SF.git) SF.git.onWorkspaceChanged();
      loadTermTables();
      loadTermStyle();
      applyTermStyle();
      syncTermStyleControls();
      renderTerms();
      renderRegisters();
      setStatus('就绪', false);
      footLeft.textContent = VIEW_LABEL[view];

      if (panelVisible('kb')) openKnowledgeBase();
      shellReady();
      await SF.sessions.restore(root,read('sf-desk-last'));
      SF.screens?.restore?.(root);
      return true;
    } catch (err) {
      SF.toast('工作区初始化失败：' + (err && err.message ? err.message : err));
      setStatus('工作区不可用', true);
    }
  }

  function bootDemo() {
    workspace.setUnavailable('浏览器预览模式：文件树与文件读写需要 Tauri 桌面端。');
    current = {
      path: '',
      dir: '',
      title: 'DigWriter 预览',
      md: SAMPLE,
      savedMd: SAMPLE,
      kind: 'md'
    };
    setDocLoaded(true);
    docTitle.textContent = current.title;
    docPath.textContent = '浏览器演示 · 通过 cargo run 启动桌面端';
    setCurrentDocTitle();
    annotations.load(loadAnnotations());
    current.annotationSnapshot=JSON.stringify(annotations.getList());
    loadTermTables();
    loadTermStyle();
    applyTermStyle();
    syncTermStyleControls();
    setView(view, { force: true });
    renderTerms();
    renderSections(true);
    renderRegisters();
    setStatus('演示模式', false);
    footLeft.textContent = VIEW_LABEL[view] + ' · 演示';
    updateCounts();
    SF.toast('浏览器演示模式：文件读写不可用');
  }

  /* ---------- views ---------- */
  function applyViewChrome(mode) {
    codeBlockInput?.reset();
    document.body.classList.remove('view-wysiwyg', 'view-source', 'view-split');
    document.body.classList.add('view-' + mode);
    var ws = document.getElementById('workspace');
    /* H5：不能写 ws.className='mode-'+mode —— 会擦掉 dock/业务代码加的其它类（如 hidden），
       只换 mode-* 四个类。 */
    ws.classList.remove('mode-wysiwyg', 'mode-source', 'mode-split', 'mode-code');
    ws.classList.add('mode-' + mode);
    document.getElementById('wysiwyg-pane').classList.toggle('hidden', mode !== 'wysiwyg');
    document.getElementById('source-pane').classList.toggle('hidden', mode === 'wysiwyg');
    document.getElementById('preview-pane').classList.toggle('hidden', mode !== 'split');
    $$('.view-switch button').forEach(function (button) {
      var active = button.getAttribute('data-view') === mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    footLeft.textContent = VIEW_LABEL[mode];
    if (mode !== 'wysiwyg') hideStickyHead();
    syncMarkdownControls();
  }

  /* 记录当前视图顶部对应的「最近标题 + 标题内比例」，
     切换源码/渲染时按同一标题恢复，而不是保留另一个视图的滚动位置。 */
  function captureViewAnchor() {
    if (!docLoaded || current.kind !== 'md') return null;
    const reading=view==='wysiwyg';
    // Do not map the space above the first heading to the middle of
    // the first section in the other view.
    if (reading && scrollTop()<=1) return {start:true};
    var md = reading ? markdownNow() : current.md;
    var srcHeads = SF.outline.collectMarkdown(md);
    var domHeads = reading ? $$('h1,h2,h3,h4,h5,h6',doc) : null;
    var count = reading ? Math.min(srcHeads.length,domHeads.length) : srcHeads.length;
    if (!count) {
      const extent=reading?scrollMax():source.scrollHeight-source.clientHeight;
      return {relative:true,ratio:extent>0?(reading?scrollTop():source.scrollTop)/extent:0};
    }
    var last = -1, frac = 0, ratio = 0;
    if (!reading) {
      var lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 23;
      /* 用户刚在大纲/正文里定位过时，光标行比「视口顶部行」更能代表意图；
         从大纲跳到 5.2.2 再切渲染，应停在 5.2.2 而不是上一节。 */
      var topLine = source.editor ? source.editor.topLine() : source.scrollTop / lineHeight;
      if (source.contains(document.activeElement) && source.selectionStart!=null) {
        // A cursor left at line 1 must not override a subsequent scroll.
        const caret=source.editor?.coordsAtPos(source.selectionStart);
        const port=source.editor?.scroll.getBoundingClientRect();
        if (source.editor) {
          if(caret && caret.bottom>port.top && caret.top<port.bottom)
            topLine=source.editor.lineOf(source.selectionStart);
        } else {
          const selected=source.value.slice(0,source.selectionStart).split('\n').length-1;
          if (selected>=topLine-1 && selected<=topLine+source.clientHeight/lineHeight) topLine=selected;
        }
      }
      if(topLine<=0.1 && source.scrollTop<2)return {start:true};
      for (var i = 0; i < count; i++) {
        if (srcHeads[i].line <= topLine + 0.5) last = i;
        else break;
      }
      if (last < 0) last = 0;
      var startLine = srcHeads[last].line;
      var endLine = last+1<count ? srcHeads[last+1].line : source.editor?.lines || source.value.split('\n').length;
      frac = endLine > startLine ? Math.max(0, Math.min(1, (topLine - startLine) / (endLine - startLine))) : 0;
      var srcMax = source.scrollHeight - source.clientHeight;
      ratio = srcMax > 0 ? source.scrollTop / srcMax : 0;
    } else {
      var scrollY = scrollTop();
      var originY = scrollOriginY();
      var viewTop = scrollY + jumpOffset();
      last = Math.max(0, SF.outline.headingAt(domHeads, viewTop + 2 - originY, count));
      var start = domHeads[last].getBoundingClientRect().top + originY;
      var end = last + 1 < count ? domHeads[last + 1].getBoundingClientRect().top + originY : doc.getBoundingClientRect().bottom + originY;
      frac = end > start ? Math.max(0, Math.min(1, (viewTop - start) / (end - start))) : 0;
      var max = scrollMax();
      ratio = max > 0 ? scrollY / max : 0;
    }
    return { index: last, frac: frac, ratio: ratio, view: view };
  }

  function restoreViewAnchor(anchor, mode) {
    if (!anchor) return;
    if (anchor.start || anchor.relative) {
      const ratio=anchor.start?0:anchor.ratio;
      if (mode==='wysiwyg') scrollToY(ratio*scrollMax());
      else {
        source.scrollTop=ratio*Math.max(0,source.scrollHeight-source.clientHeight);
        syncGutterScroll();
        if(mode==='split'){
          const pane=document.getElementById('preview-pane');
          pane.scrollTop=ratio*Math.max(0,pane.scrollHeight-pane.clientHeight);
        }
      }
      return;
    }
    if (mode === 'source' || mode === 'split') {
      var srcHeads = SF.outline.collectMarkdown(current.md);
      var lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 23;
      var line;
      if (anchor.index < srcHeads.length) {
        var startLine = srcHeads[anchor.index].line;
        var endLine = anchor.index + 1 < srcHeads.length ? srcHeads[anchor.index + 1].line : source.editor?.lines || current.md.split('\n').length;
        line = startLine + anchor.frac * Math.max(1, endLine - startLine);
      } else {
        line = anchor.ratio * (source.value.split('\n').length || 1);
      }
      if (source.editor) source.editor.scrollToLine(line);
      else source.scrollTop = Math.max(0, line * lineHeight - 8);
      syncGutterScroll();
      if (view === 'split') syncPreviewScroll('source');
    } else if (mode === 'wysiwyg') {
      var domHeads = $$('h1,h2,h3,h4,h5,h6', doc);
      if (!domHeads.length) return;
      var idx = Math.min(anchor.index, domHeads.length - 1);
      SF.previewCollapse?.reveal?.(domHeads[idx]);
      var originY = scrollOriginY();
      var start = domHeads[idx].getBoundingClientRect().top + originY;
      var end = idx + 1 < domHeads.length ? domHeads[idx + 1].getBoundingClientRect().top + originY : doc.getBoundingClientRect().bottom + originY;
      var target = start + anchor.frac * Math.max(0, end - start) - jumpOffset();
      scrollToY(target);
      updateStickyHead();
    }
  }

  var anchorSettleSeq = 0;
  /* 图片/字体在切到渲染后仍可能异步撑高版面；同一锚点补算两次，
     避免「源码里刚跳到 5.2.2，渲染完成后却停在 5.2.1」。 */
  function settleViewAnchor(anchor, mode) {
    if (!anchor || mode !== 'wysiwyg' || anchor.start) return;
    const token=++anchorSettleSeq,owner=current,edit=current.edit,seq=viewSeq;
    let expected=scrollTop(),frame=0;
    const stale=()=>token!==anchorSettleSeq || seq!==viewSeq || current!==owner ||
      view!=='wysiwyg' || owner.edit!==edit || Math.abs(scrollTop()-expected)>1.5;
    function again() {
      if (frame || token!==anchorSettleSeq) return;
      frame=requestAnimationFrame(function(){
        frame=0;
        if (stale()) {
          if(token===anchorSettleSeq)anchorSettleSeq++;
          return;
        }
        restoreViewAnchor(anchor,mode);
        expected=scrollTop();
      });
    }
    $$('img', doc).forEach(function (img) {
      if (!img.complete) img.addEventListener('load',again,{once:true});
    });
    setTimeout(again,120);
    setTimeout(again,420);
  }

  /* Ctrl+E：渲染 ↔ 源码一键互换。并排视图算"正在编辑"，按一次回渲染视图。 */
  function toggleEditRender() {
    if (!isEditable()) { SF.toast('当前文档没有源码 / 渲染视图可切换'); return; }
    setView(view === 'wysiwyg' ? 'source' : 'wysiwyg');
  }

  async function setView(mode, opts) {
    opts = opts || {};
    if (!isEditable()) return false;
    if (VIEWS.indexOf(mode) < 0) mode = 'wysiwyg';
    if (mode === view && !opts.force) {
      applyViewChrome(mode);
      return;
    }
    SF.info.hide();
    var seq = ++viewSeq;
    if (!opts.force && view === 'wysiwyg' && docLoaded && !doc.inert) {
      renderedMd = markdownNow();
      saveAnnotations();
      slash.close();
    }
    var viewAnchor = !opts.force && docLoaded ? captureViewAnchor() : null;
    view = mode;
    SF.sessions?.schedule();
    store('sf-desk-view', view);
    applyViewChrome(mode);
    if ((mode === 'source' || mode === 'split') && source.prepare) {
      await source.prepare();
      if (seq !== viewSeq) return;
    }
    if ((mode === 'source' || mode === 'split') && !source.editor) scheduleGutterMeasure();
    if (docLoaded) await syncViewContent(mode, seq, !!opts.force,opts.reading);
    if (seq !== viewSeq) return;
    if (viewAnchor) {
      restoreViewAnchor(viewAnchor, mode);
      settleViewAnchor(viewAnchor, mode);
    }
    SF.documentIndex?.refresh();
    if (!opts.restoreScroll && panelVisible('figures')) renderFiguresPanel();
    if (!opts.force && kbMap && isEditable()) scheduleNodeGraph(40,true);
  }

  async function syncViewContent(mode, seq, force, ready) {
    if (mode === 'wysiwyg') {
      if (renderedMd !== current.md) {
        doc.inert = true;
        try { ready=await renderDoc(ready?.staged); }
        finally { if (seq === viewSeq) doc.inert = false; }
      } else doc.inert = false;
      if (seq !== viewSeq || view !== 'wysiwyg') return;
      if (force || outline.getMode() !== 'root') {
        outline.buildFromRoot(doc,ready);
        lastOutlineSig = ready?.signature ?? outlineSignature(ready?.elements);
        if (ready?.decorSignature) lastHeadingDecorSig=ready.decorSignature;
      }
      updateCounts(ready?.words);
    } else {
      if (source.editor) source.editor.bind(findTab(current.path) || current, current.md);
      else if (source.value !== current.md) source.value = current.md;
      source.inert = false;
      if (lineNumbersFor !== current.md) updateLineNumbers();
      if (mode === 'split' && previewMd !== current.md) await renderPreview();
      if (seq !== viewSeq || view !== mode) return;
      if (force || outline.getMode() !== 'md') {
        outline.buildFromMarkdown(current.md);
        lastOutlineSig = outlineSignature();
      }
      updateCounts();
    }
  }

  function markdownCacheKey(md) {
    var split = SF.regmap && SF.regmap.getDefaultSplitBytes ? SF.regmap.getDefaultSplitBytes() : '';
    var refs = SF.refs && SF.refs.cacheToken ? SF.refs.cacheToken() : '';
    return md + '\u0000' + split + '\u0000' + refs;
  }
  async function renderMarkdownCached(md, stale) {
    // Large markup is already a DOM. Skip serialization, the HTML string cache and reparsing.
    if (md.length >= 32000 && SF.markdown.renderRoot && !(SF.refs && SF.refs.hasCitations(md))) {
      return SF.markdown.renderRoot(md,{stale:stale,windowed:md.length>=96000 && /regmap/i.test(md)});
    }
    var key = markdownCacheKey(md);
    if (Object.prototype.hasOwnProperty.call(mdHtmlCache, key)) return mdHtmlCache[key];
    var html = '';
    try {
      html = SF.refs ? await SF.refs.renderMarkdown(md) : await SF.markdown.renderAsync(md);
    } catch (err) {
      console.warn('参考文献渲染失败，回退到普通 Markdown', err);
      html = await SF.markdown.renderAsync(md);
    }
    if (md.length <= 2 * 1024 * 1024) {
      mdHtmlCache[key] = html;
      mdHtmlCacheOrder.push(key);
      while (mdHtmlCacheOrder.length > 6) {
        delete mdHtmlCache[mdHtmlCacheOrder.shift()];
      }
    }
    return html;
  }

  /* 引用详情由统一的信息窗呈现，避免原生提示同时弹出。 */
  function attachRendered(root, rendered) {
    SF.regmap?.releaseViewport?.(root);
    if (typeof rendered === 'string') { root.innerHTML = rendered; return; }
    if ((root===doc || root===preview) && rendered.registerGroups) {
      regGroups=rendered.registerGroups;
      regParsedMd=current.md;
    }
    var range = document.createRange();
    range.selectNodeContents(rendered);
    root.replaceChildren(range.extractContents());
  }
  function decorateCitations(root) {
    if (!root) return;
    SF.$$('sup.sf-cite', root).forEach(function (sup) {
      sup.removeAttribute('title');
    });
  }

  /* ---------- 标题层级编号 ---------- */
  var HEADING_NUMBER_STYLES = ['none', 'decimal', 'decimal-dot', 'chinese', 'roman'];
  var lastHeadingDecorSig = null;
  var HEADING_NUMBER_PATTERNS = [
    /^\s*\d+(?:\.\d+)+[.、．)）]?\s*/,
    /^\s*\d+[.、．)）]\s*/,
    /^\s*[（(]\d+[）)]\s*/,
    /^\s*[一二三四五六七八九十百千]+[、.．]\s*/,
    /^\s*[（(][一二三四五六七八九十百千]+[）)]\s*/,
    /^\s*[IVXLCDMivxlcdm]+[.、)）．]\s*(?=\S)/,
    /^\s*[A-Za-z][.、)）．]\s*(?=\S)/
  ];

  function normalizeHeadingNumbering(value) {
    return HEADING_NUMBER_STYLES.indexOf(value) >= 0 ? value : 'none';
  }
  function firstHeadingTextNode(heading) {
    if (!heading) return null;
    var walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT, null, false);
    while (walker.nextNode()) {
      var node = walker.currentNode;
      if (node.nodeValue && node.nodeValue.trim()) return node;
    }
    return null;
  }
  function stripHeadingNumber(heading, expected) {
    var node = firstHeadingTextNode(heading);
    if (!node) return;
    var text = node.nodeValue;
    /* 旧版把自动编号写进了 Markdown（# 1 标题），这里只在与当前编号完全
       匹配时剥掉，避免误伤“2026 年规划”这类真实数字开头的标题。 */
    if (expected) {
      var exp = String(expected);
      if (text.indexOf(exp) === 0) {
        var rest = text.slice(exp.length);
        if (!rest || /^[\s.、．)）:：]/.test(rest)) {
          node.nodeValue = rest.replace(/^\s+/, '');
          return;
        }
      }
    }
    for (var i = 0; i < HEADING_NUMBER_PATTERNS.length; i++) {
      var next = text.replace(HEADING_NUMBER_PATTERNS[i], '');
      if (next !== text) {
        if (!heading._sfManualHeadingPrefix) {
          heading._sfManualHeadingPrefix = text.slice(0, text.length - next.length);
        }
        node.nodeValue = next;
        return;
      }
    }
  }
  function clearHeadingNumbers(root,elements) {
    if (!root) return;
    /* 历史版本把编号写成了 <span class="sf-heading-no">，迁移时一并清掉。 */
    $$('.sf-heading-no', root).forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    $$('[data-sf-heading-no]', root).forEach(function (el) {
      el.removeAttribute('data-sf-heading-no');
    });
    (elements||SF.$$('h1,h2,h3,h4,h5,h6',root)).forEach(function (heading) {
      if (!heading._sfManualHeadingPrefix) return;
      var node = firstHeadingTextNode(heading);
      if (node) node.nodeValue = heading._sfManualHeadingPrefix + node.nodeValue;
      heading._sfManualHeadingPrefix = '';
    });
  }
  function appendixHeadingLetter(heading) {
    if (!heading) return '';
    var text=headingPlainText(heading).replace(/\s+/g,' ');
    var match = text.match(/^\s*(?:附录|Appendix)\s*([A-Z])\b/i);
    return match ? match[1].toUpperCase() : '';
  }
  /* 标题里的可见文字（不含历史编号 span；零宽占位不算内容）。 */
  function headingPlainText(heading) {
    if (heading.firstElementChild) return SF.outline.headingText(heading);
    return String(heading.textContent||'').replace(/[\u200b\u00a0]/g,'').trim();
  }
  function headingHasEmbed(heading) {
    return !!heading.querySelector('img,hr,table,pre,figure,video,audio,ul,ol');
  }
  /* 编号只写到 data-sf-heading-no 属性上，由 CSS ::before 显示；正文 DOM 里
     没有编号节点，回车分裂/选择/复制都碰不到它。stripLegacy 只在从 Markdown
     渲染时开启，用于清理旧版写进正文的编号前缀（编辑过程中绝不改标题文字）。 */
  function numberHeadings(root, style, skipH1, stripLegacy, elements) {
    if (!root) return;
    clearHeadingNumbers(root,elements);
    style = normalizeHeadingNumbering(style);
    if (style === 'none') return;
    var headings=elements||SF.$$('h1,h2,h3,h4,h5,h6',root);
    if (!headings.length) return;
    var entries = headings.map(function (heading) {
      return {
        level: parseInt(heading.tagName.charAt(1), 10) || 1,
        appendix: appendixHeadingLetter(heading),
        empty: !headingPlainText(heading) && !headingHasEmbed(heading)
      };
    });
    var numbers = SF.headingNumber.compute(entries, style, skipH1);
    headings.forEach(function (heading, index) {
      var numberText = numbers[index];
      if (!numberText) return;
      if (stripLegacy) stripHeadingNumber(heading, numberText);
      heading.setAttribute('data-sf-heading-no', numberText);
    });
  }

  function headingDecorSignature(root,elements) {
    var parts = [headingNumbering, headingSkipH1 ? '1' : '0'];
    var headings = elements || (root ? root.querySelectorAll('h1,h2,h3,h4,h5,h6') : []);
    for (var i = 0; i < headings.length; i++) {
      var heading = headings[i];
      var number = heading.getAttribute('data-sf-heading-no') || '';
      /* 空标题不编号；输入文字后指纹变化（…E → …T），触发一次重编号让编号出现。 */
      var hasText = !!headingPlainText(heading) || headingHasEmbed(heading);
      parts.push(SF.headingNumber.decorKey(heading.tagName, number, hasText));
    }
    return parts.join('|');
  }
  function applyDocHeadingNumbers(stripLegacy) {
    numberHeadings(doc, headingNumbering, headingSkipH1, !!stripLegacy);
    lastHeadingDecorSig = headingDecorSignature(doc);
  }
  // This stage only touches a detached element. Keep the active document
  // editable until both the incoming text and its annotations are ready.
  async function prepareReading(owner,md,items,stale) {
    var html = await renderMarkdownCached(md, stale);
    if (stale() || html == null) return;
    // Large documents come from the sanitized native renderer. Keep the
    // existing annotation order when there are stored ranges to reanchor.
    var elements=html?.__dwHeadings;
    var collapseOptions={collapsed:previewCollapsedKeys,keyPrefix:owner.path||''};
    var prepared=!!((elements?.length>=480 || elements?.length>=64 && md.length>=96000) && SF.previewCollapse?.prepare &&
      !items.length && !(SF.notes && SF.notes.hasInline(md)));
    if (prepared) {
      numberHeadings(html,headingNumbering,headingSkipH1,true,elements);
      if (!await SF.previewCollapse.prepare(html,collapseOptions,stale) || stale()) return;
    }
    return {html,elements,collapseOptions,prepared};
  }
  async function renderDoc(staged) {
    var seq = ++docRenderSeq;
    var owner = current;
    var md = current.md;
    var edit = owner.edit;
    var stale = function () { return current !== owner || seq !== docRenderSeq || md !== current.md || edit !== owner.edit; };
    const plan=staged || await prepareReading(owner,md,annotations.getList(),stale);
    if (!plan || stale()) return;
    let {html,elements,collapseOptions,prepared}=plan;
    attachRendered(doc,html);
    if (!elements) elements=SF.markdown.ensureHeadingIds(doc);
    if (prepared) {
      SF.previewCollapse.adopt(doc,collapseOptions);
      lastHeadingDecorSig=headingDecorSignature(doc,elements);
    } else applyDocHeadingNumbers(true);
    if (SF.tableResize) SF.tableResize.enhance(doc);
    rewriteImages(doc);
    applyTermExclusions(doc);
    decorateCitations(doc);
    renderedMd = md;
    previewMd = null;
    // A freshly sanitized, unchanged reading surface can provide a static
    // preview without another renderer pass. This flag belongs to its owner,
    // never to a path or to a tab brought back from a different workspace.
    owner.previewOrigin = !owner.edit && md.length>=96000 ?
      {key:previewConfigKey(),native:!!html.nativeMarkdown} : null;
    var inlineNotes = SF.notes && SF.notes.hasInline(md);
    var failed = 0;
    if (inlineNotes) annotations.loadFromDom();
    else failed = annotations.applyAll();
    annotations.render();
    if (!prepared && SF.previewCollapse) SF.previewCollapse.enhance(doc,collapseOptions);
    /* v1.31.0：寄存器块默认折叠字段表与位域图（状态按文档 + 寄存器键持久化） */
    decorateDocRegisters();
    renderSections(true);
    refreshTermHighlights();
    invalidateStickyHeadings();
    if (md.length>=40000) scheduleStickyRefresh();
    else updateStickyHead();
    scheduleEditorScrollbar();
    if (SF.listmap) SF.listmap.enhance(doc);
    if (kbMap) scheduleNodeGraph(80);
    if (failed) SF.toast(failed + ' 条标注未能重新定位');
    return {elements};
  }

  function patchPreviewBody(body, rendered) {
    if (SF.tableResize) SF.tableResize.enhance(rendered, body);
    rewriteImages(rendered);
    applyTermExclusions(rendered);
    decorateCitations(rendered);
    if (terms.length) {
      SF.$$('span.term-mark',body).forEach(function (mark) {
        var id = mark.getAttribute('data-term-id');
        if (termUsage[id]) termUsage[id]--;
      });
      wrapTermsIn(rendered);
      updateTermUsageLabels();
    }
    attachRendered(body, rendered);
  }
  function previewConfigKey() {
    return [current.path, headingNumbering, headingSkipH1, markdownCacheKey('')].join('\u0000');
  }
  function copyReadingPreview(owner,md,key) {
    if(!owner.previewOrigin||owner.previewOrigin.key!==key||owner.edit||dirty||mdDirty||
       renderedMd!==md||!doc.firstElementChild||annotations?.getList().length||terms.length||
       !SF.previewCollapse?.adopt||!SF.previewIndex?.index)return false;
    // Dynamic nodes own listeners and object URLs. Only block text, headings
    // and their non-interactive inline markup are safe to clone. Any live
    // decoration or plugin output falls back to a new sanitized render.
    if(doc.querySelector(':not(p,h1,h2,h3,h4,h5,h6,section.sf-collapse,div.sf-collapse-body,div.dw-page-block,button.sf-collapse-toggle,em,strong,del,ul,ol,li,br,blockquote,hr,code,pre)'))return false;
    const range=doc.ownerDocument.createRange();
    range.selectNodeContents(doc);
    SF.regmap?.releaseViewport?.(preview);
    preview.replaceChildren(range.cloneContents());
    SF.previewCollapse.adopt(preview,{collapsed:previewCollapsedKeys,keyPrefix:owner.path||''});
    SF.previewIndex.index(preview,md,{key,native:owner.previewOrigin.native});
    previewMd=md;
    scheduleEditorScrollbar();
    return true;
  }
  async function renderPreview() {
    var seq = ++previewRenderSeq;
    var owner = current;
    var md = owner.md;
    var stale = function () { return seq !== previewRenderSeq || current !== owner || md !== current.md; };
    var key = previewConfigKey();
    if(copyReadingPreview(owner,md,key))return;
    if (SF.previewIndex && await SF.previewIndex.update(preview, md, {key:key,stale:stale,patch:patchPreviewBody})) {
      previewMd = md;
      scheduleEditorScrollbar();
      return;
    }
    if (stale()) return;
    var html = await renderMarkdownCached(md, stale);
    if (stale() || html == null) return;
    attachRendered(preview, html);
    SF.markdown.ensureHeadingIds(preview);
    numberHeadings(preview, headingNumbering, headingSkipH1, true);
    if (SF.tableResize) SF.tableResize.enhance(preview);
    rewriteImages(preview);
    decorateCitations(preview);
    if (SF.previewCollapse) {
      SF.previewCollapse.enhance(preview, {
        collapsed: previewCollapsedKeys,
        keyPrefix: current.path || ''
      });
    }
    if (SF.previewIndex) SF.previewIndex.index(preview,md,{key:key,native:!!html.nativeMarkdown});
    decorateDocRegisters();
    previewMd = md;
    if (view === 'split') refreshTermHighlights();
    else applyTermExclusions(preview);
    scheduleEditorScrollbar();
  }

  function assetUrl(rel) {
    if (!rel) return rel;
    if (/^(https?:|data:|blob:|asset:|file:)/i.test(rel)) return rel;
    if (!api.available || !current.dir) return rel;
    return api.convertFileSrc(SF.resolvePath(current.dir, rel));
  }

  function rewriteImages(root) {
    $$('img', root).forEach(function (img) {
      var src = img.getAttribute('src');
      if (!src || /^(https?:|data:|blob:|asset:)/i.test(src)) return;
      if (!img.getAttribute('data-rel-src')) img.setAttribute('data-rel-src', src);
      var circuitFallback = img.closest && img.closest('figure.sf-circuit-fig')
        ? img.getAttribute('data-fallback') : '';
      img.setAttribute('src', assetUrl(img.getAttribute('data-rel-src')));
      if (circuitFallback) {
        img.addEventListener('error', function () {
          if (img.getAttribute('data-circuit-fallback')) return;
          img.setAttribute('data-circuit-fallback', '1');
          img.setAttribute('data-rel-src', circuitFallback);
          img.src = assetUrl(circuitFallback);
        });
      }
      img.addEventListener('error', function () {
        if (img.getAttribute('data-asset-fallback')) return;
        img.setAttribute('data-asset-fallback', '1');
        var rel = img.getAttribute('data-rel-src');
        if (!rel || !api.available || !current.path) return;
        api.readAsset(current.path, rel).then(function (result) {
          if (result && result.data) {
            img.src = 'data:' + result.mime + ';base64,' + result.data;
          }
        }).catch(function () {});
      });
    });
  }

  /* ---------- tabs ---------- */
  function findTab(path) {
    if (!path) return null;
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].path === path) return tabs[i];
    }
    return null;
  }
  function tabIndex(path) {
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].path === path) return i;
    }
    return -1;
  }
  function tabIcon(kind, tab) {
    if (tab && tab.remote) return tab.remote.offline ? '已断开' : 'SSH';
    if (kind === 'html') return 'HTML';
    if (kind === 'pdf') return 'PDF';
    if (kind === 'image') return 'IMG';
    if (kind === 'binary') return 'BIN';
    if (kind === 'code') return 'SRC';
    if (kind === 'drawio') return 'DWG';
    if (kind === 'circuit') return 'CIR';
    return 'MD';
  }
  function captureCurrent() {
    if (!current.path || !docLoaded) return;
    var tab = findTab(current.path);
    if (!tab) return;
    if (current.kind === 'code') {
      tab.md = codeSource.value;
      tab.title = current.title;
      tab.savedMd = current.savedMd;
      tab.dirty = dirty;
      return;
    }
    if (current.kind !== 'md') return;
    tab.md = markdownNow();
    tab.title = current.title;
    tab.savedMd = current.savedMd;
    tab.dirty = dirty;
  }
  /* 记录当前标签的视图和滚动位置，切换回来后原位恢复。 */
  function captureTabState() {
    if (!current.path) return null;
    var tab = findTab(current.path);
    if (!tab) return null;
    tab.view = view;
    if (current.kind === 'md') {
      tab.scrollY = view === 'wysiwyg' ? scrollTop() : 0;
      tab.sourceScroll = source.scrollTop;
      tab.sourceScrollLeft = source.scrollLeft;
      try { tab.sourceSelection = [source.selectionStart, source.selectionEnd]; } catch (e) { tab.sourceSelection = null; }
      var pv = document.getElementById('preview-pane');
      tab.previewScroll = pv ? pv.scrollTop : 0;
    } else if (current.kind === 'code') {
      tab.codeSelection=[codeSource.selectionStart,codeSource.selectionEnd];
      tab.codeScroll = codeSource.scrollTop;
      tab.codeScrollLeft = codeSource.scrollLeft;
    } else {
      if(tab.kind==='html')tab.htmlState=tab.viewerLayer?.__report?.snapshot()||tab.htmlState;
      if (tab.kind==='pdf') tab.pdfState=tab.viewerLayer?.__viewer?.snapshot?.() || tab.pdfState;
      tab.viewerScroll = viewerBody.scrollTop;
    }
    return tab;
  }
  // Keep text, selection, draft and undo history separate from disposable rendered nodes.
  // A single large manual can outweigh dozens of typical documents.
  var cacheSerial = 0;
  function releaseTabDom(tab) {
    tab.domCache = tab.previewCache = null;
    tab.outlineCache=null;
    tab.domCacheMd = tab.previewCacheMd = '';
    tab.cachedElements = 0;
  }
  function takeDom(root) {
    var range = document.createRange();
    range.selectNodeContents(root);
    return range.extractContents();
  }
  function detachTabDom(tab, next) {
    if (!tab || current.kind !== 'md') return;
    releaseTabDom(tab);
    if (view === 'wysiwyg' && doc.firstChild && renderedMd != null) {
      var list=outline?.getMode()==='root' ? outline.getHeadings() : null;
      if (!dirty && !current.edit && current.md===renderedMd && list?.length>=480 &&
          doc.contains(list[0].el) && doc.contains(list[list.length-1].el)) {
      tab.outlineCache={headings:list,words:current.readingWords,signature:lastOutlineSig,decorSignature:lastHeadingDecorSig};
    }
      tab.domCache = takeDom(doc);
      tab.domCacheMd = current.md;
    } else if (view === 'split' && preview.firstChild && previewMd === current.md) {
      tab.previewCache = takeDom(preview);
      tab.previewCacheMd = current.md;
      if (SF.previewIndex) SF.previewIndex.move(preview,tab.previewCache);
    }
    var cache = tab.domCache || tab.previewCache;
    if (!cache) return;
    tab.cachedConfig = previewConfigKey();
    tab.cachedElements = cache.querySelectorAll('*').length;
    tab.lastRendered = ++cacheSerial;
    var budget = 120000, remaining = 8;
    tabs.filter(function (t) { return t !== next && (t.domCache || t.previewCache); })
      .sort(function (a,b) { return b.lastRendered-a.lastRendered; })
      .forEach(function (t) {
        if (!remaining || t.cachedElements > budget) { releaseTabDom(t); return; }
        budget -= t.cachedElements;
        remaining--;
      });
  }
  function cachePreviousTab(nextTab) {
    if (!current.path || current.path === nextTab.path) return;
    var prev = findTab(current.path);
    if (!prev) return;
    captureTabState();
    detachTabDom(prev, nextTab);
  }
  function restoreTabScroll(tab, mode, seq) {
    requestAnimationFrame(function () {
      if (seq!==showTabSeq || (current.kind==='md' && view!==mode)) return;
      if (current.kind === 'code') {
        if (tab.codeSelection) codeSource.setSelectionRange(...tab.codeSelection);
        codeSource.scrollTop = tab.codeScroll || 0;
        codeSource.scrollLeft = tab.codeScrollLeft || 0;
        if (!codeSource.editor) codeLines.scrollTop = codeSource.scrollTop;
      } else if (current.kind !== 'md') {
        viewerBody.scrollTop = tab.viewerScroll || 0;
      } else if (mode === 'wysiwyg') {
        scrollWindowTo(tab.scrollY || 0);
      } else if (mode === 'source' || mode === 'split') {
        /* 先恢复选区再恢复滚动：setSelectionRange 可能把 textarea 自动滚到光标处。 */
        if (tab.sourceSelection) {
          try { source.setSelectionRange(tab.sourceSelection[0], tab.sourceSelection[1]); } catch (e) {}
        }
        source.scrollTop = tab.sourceScroll || 0;
        source.scrollLeft = tab.sourceScrollLeft || 0;
        syncGutterScroll();
        if (mode === 'split') {
          var pv = document.getElementById('preview-pane');
          if (pv) pv.scrollTop = tab.previewScroll || 0;
        }
      }
      syncEditorScrollbar();
    });
  }
  var tabStripFrame = 0;
  var activityCounter=0;
  function retainTab(path) {
    const tab=findTab(path);
    if(!tab?.preview)return;
    tab.preview=false;
    renderTabs();
  }
  function moveTab(path,other,after) {
    const source=findTab(path),target=findTab(other);
    if(workspaceChanging||!source||!target||source===target)return;
    if(!SF.tabOrder.move(tabs,path,other,after,t=>t.path))return;
    source.preview=false;
    renderTabs();
  }
  var drawTabStrip=SF.tabStrip(tabsEl,{path:cleanPath,icon:tabIcon,activate:activateTab,close:closeTab,retain:retainTab,move:moveTab});
  function renderTabs() {
    drawTabStrip(visibleTabs(),current.path);
    SF.contentDesk?.sync();
    if (!tabStripFrame) tabStripFrame=requestAnimationFrame(function () {
      tabStripFrame=0;
      syncTabStrip();
    });
    SF.sessions?.schedule();
    updateChrome();
  }

  function sessionPlaceholder(root,entry) {
    const path=SF.sessionStore.resolve(root,entry.file);
    if (!path) return null;
    return Object.assign({},entry,{
      path,kind:kindOf(path),title:SF.basename(path),file:null,
      md:'',savedMd:'',dirty:false,suspended:true
    });
  }

  async function mountSession(root,entries,selected) {
    if (tabs.length || root!==workspace.getRoot()) return;
    tabs=entries.map(item=>sessionPlaceholder(root,item)).filter(Boolean);
    initDeskFiles(SF.dock?.storedDocuments?.());
    const preferred=SF.sessionStore.resolve(root,selected);
    renderTabs();
    const first=visibleTabs().find(t=>t.path===preferred) || visibleTabs()[0];
    if (first) await activateTab(first.path, {restoring:true});
  }

  function sessionHost() {
    return SF.createSessions({
      tabs:()=>tabs,visibleTabs,current:()=>current.path,root:()=>workspace.getRoot(),
      changing:()=>workspaceChanging,progress:()=>openProgressSeq,
      capture:captureTabState,activate:activateTab,mount:mountSession,
      async open(path,entry) {
        if (workspaceChanging) return false;
        if (!entry || findTab(path)) return openFile(path);
        const tab=sessionPlaceholder(workspace.getRoot(),entry);
        if (!tab || tab.path!==path) return false;
        tabs.push(tab);
        renderTabs();
        return activateTab(path);
      }
    });
  }

  // The user can keep working while a suspended file is read. Never apply a
  // late result over a newer command or leave an edit made during the read.
  async function resumeTab(tab) {
    const path=tab.path, scope=tabScopeSeq;
    const seq=beginOpenProgress(path);
    const pending=()=>!workspaceChanging && scope===tabScopeSeq && seq===openProgressSeq &&
      findTab(path)===tab && tab.path===path;
    try {
      const data={path,kind:tab.kind};
      if (tab.kind==='md' || tab.kind==='code') {
        data.md=data.savedMd=await api.readDoc(path);
        if (!pending()) return false;
        if (SF.localDrafts) await SF.localDrafts.recover(data);
        if (tab.kind==='md') data.title=titleFromMarkdown(data.md,path);
      } else {
        await api.docSignature(path);
      }
      if (!pending()) return false;
      if ((dirty || current.pendingSave) && !await flushBeforeLeave()) return false;
      if (!pending()) return false;
      captureCurrent();
      saveAnnotations();
      Object.assign(tab,data,{suspended:false});
      return true;
    } catch(err) {
      if (pending()) {
        // Keep a retryable placeholder when media are offline. Do not write an
        // empty file or silently replace the last saved document.
        finishOpenProgress(seq,err);
        SF.toast('暂时无法读取「'+tab.title+'」。'+String(err?.message||err));
        if (!current.path) {resetSurfaceForSuspended();renderTabs();}
      }
      return false;
    } finally {finishOpenProgress(seq);}
  }
  function resetSurfaceForSuspended() {
    resetDocUI();
    viewChrome();
    setStatus('文件暂不可用 · 点击标签重试',false);
  }

  function trimTextTabs(active) {
    active.activity=++activityCounter;
    let budget=48*1024*1024;
    const candidates=tabs.filter(t=>!t.suspended && !t.temp && !t.remote && !t.dirty &&
      !t.recovered && !t.pendingSave && !t.edited && (t.kind==='md'||t.kind==='code') && t.md===t.savedMd);
    let bytes=0;
    for (const tab of candidates) bytes+=tab.md.length*2;
    if (bytes<=budget) return;
    candidates.sort((a,b)=>(b.activity||0)-(a.activity||0));
    for (const tab of candidates) {
      const size=tab.md.length*2;
      if (tab===active || size<=budget) {budget-=size;continue;}
      if ((tab.kind==='code'?codeSource:source).editor?.release?.(tab)===false) continue;
      releaseTabDom(tab);
      tab.md=tab.savedMd='';
      tab.suspended=true;
    }
  }

  /* ---------- tab 条交互：滚轮横滑 / 溢出下拉 / 活动项自动可见（VS Code 口径） ----------
     等宽 tab 超出宽度时不出现滚动条：滚轮（含 Shift）都转成横向滚动，
     被裁掉的 tab 走「▾ 全部打开的编辑器」下拉，活动 tab 每次渲染后自动滚进视野。 */
  var tabMenuEl = null;
  function tabMoreButton() { return document.getElementById('tab-more'); }

  function closeTabMenu() {
    if (!tabMenuEl) return;
    tabMenuEl.remove();
    tabMenuEl = null;
  }

  function openTabMenu() {
    if (visibleTabs().length>48 && SF.sessions) return SF.sessions.quick();
    closeTabMenu();
    var button = tabMoreButton();
    if (!button) return;
    var menu = document.createElement('div');
    menu.className = 'tab-menu';
    menu.setAttribute('role', 'menu');
    visibleTabs().forEach(function (tab) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'tab-menu-item' + (tab.path === current.path ? ' active' : '');
      item.setAttribute('role', 'menuitem');
      item.innerHTML =
        '<span class="tab-kind">' + tabIcon(tab.kind, tab) + '</span>' +
        '<span class="tab-menu-title">' + SF.escapeHtml(tab.title || SF.basename(tab.path)) + '</span>' +
        '<span class="tab-menu-path">' + SF.escapeHtml(cleanPath(tab.path)) + '</span>';
      item.title = (tab.title || SF.basename(tab.path)) + '\n' + cleanPath(tab.path);
      item.addEventListener('click', function () { closeTabMenu(); activateTab(tab.path); });
      menu.appendChild(item);
    });
    document.body.appendChild(menu);
    var rect = button.getBoundingClientRect();
    var width = Math.min(420, Math.max(260, menu.offsetWidth || 300));
    menu.style.width = width + 'px';
    var left = Math.min(rect.left, window.innerWidth - width - 8);
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = Math.round(rect.bottom + 2) + 'px';
    tabMenuEl = menu;
  }

  function updateTabMore() {
    var button = tabMoreButton();
    if (!button) return;
    var overflow = tabsEl.scrollWidth - tabsEl.clientWidth > 1;
    button.classList.toggle('hidden', !overflow);
    button.setAttribute('aria-hidden', overflow ? 'false' : 'true');
    if (tabMenuEl) closeTabMenu();
  }

  function syncTabStrip() {
    var active = tabsEl.querySelector('.tab.active');
    if (active) {
      var left = active.offsetLeft;
      var right = left + active.offsetWidth;
      if (left < tabsEl.scrollLeft) tabsEl.scrollLeft = Math.max(0, left - 8);
      else if (right > tabsEl.scrollLeft + tabsEl.clientWidth) {
        tabsEl.scrollLeft = right - tabsEl.clientWidth + 8;
      }
    }
    updateTabMore();
  }

  (function wireTabStrip() {
    if (!tabsEl || tabsEl.getAttribute('data-strip-wired')) return;
    tabsEl.setAttribute('data-strip-wired', '1');
    tabsEl.addEventListener('wheel', function (event) {
      if (tabsEl.scrollWidth <= tabsEl.clientWidth) return;
      var delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      event.preventDefault();
      tabsEl.scrollLeft += delta;
    }, { passive: false });
    tabsEl.addEventListener('scroll', function () { updateTabMore(); }, { passive: true });
    window.addEventListener('resize', function () { updateTabMore(); }, { passive: true });
    var button = tabMoreButton();
    if (button) {
      button.addEventListener('click', function (event) {
        event.stopPropagation();
        if (tabMenuEl) closeTabMenu(); else openTabMenu();
      });
    }
    document.addEventListener('mousedown', function (event) {
      if (!tabMenuEl) return;
      if (event.target.closest('.tab-menu') || event.target.closest('#tab-more')) return;
      closeTabMenu();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && tabMenuEl) { event.stopPropagation(); closeTabMenu(); }
    }, true);
  })();
  function viewChrome() {
    var media = ['html','pdf','image','binary'].includes(current.kind) && !!current.path;
    var drawio = current.kind === 'drawio' && !!current.path;
    var circuit = current.kind === 'circuit' && !!current.path;
    var code = current.kind === 'code' && !!current.path;
    if (!code && SF.slang?.state().path) SF.slang.clear();
    document.body.classList.toggle('kind-media', media);
    document.body.classList.toggle('kind-code', code);
    document.body.classList.toggle('kind-html', current.kind==='html');
    document.body.classList.toggle('kind-pdf', current.kind === 'pdf');
    document.body.classList.toggle('kind-image', current.kind === 'image');
    viewerPane.classList.toggle('hidden', !media);
    document.body.classList.toggle('kind-drawio', drawio);
    var drawioPane = document.getElementById('drawio-pane');
    if (drawioPane) drawioPane.classList.toggle('hidden', !drawio);
    /* drawio / 电路需要整页宽度：右栏隐藏的同时用 inline 样式清零 margin，避免 #main 的 id 规则或过渡覆盖。 */
    var mainEl = document.getElementById('main');
    if (mainEl) mainEl.style.marginRight = (drawio || circuit) ? '0px' : '';
    document.body.classList.toggle('kind-circuit', circuit);
    var circuitPane = document.getElementById('circuit-pane');
    if (circuitPane) circuitPane.classList.toggle('hidden', !circuit);
    var ws = document.getElementById('workspace');
    codePane.classList.toggle('hidden', !code);
    if (code) {
      ws.className = 'mode-code';
      document.getElementById('wysiwyg-pane').classList.add('hidden');
      document.getElementById('source-pane').classList.add('hidden');
      document.getElementById('preview-pane').classList.add('hidden');
    } else {
      ws.classList.toggle('hidden', media || drawio || circuit);
      ws.classList.remove('mode-code');
    }
    refreshTermHighlights();
    if (!isEditable()) hideStickyHead();
    if (!isEditable()) updateRegistersFor(null);
    SF.documentIndex?.refresh();
    scheduleEditorScrollbar();
  }
  var showTabSeq = 0;
  async function showTab(tab) {
    if (workspaceChanging || !tab || tabs.indexOf(tab)<0) return false;
    SF.info.hide();
    if (tab.suspended && !await resumeTab(tab)) return false;
    if (tab && tab.path !== current.path && !navHistoryRestoring) captureNavLocation();
    var previousPath = current.path;
    var tabSeq = ++showTabSeq;
    if (tab.kind==='code' && codeSource.prepare && !codeSource.editor) {
      await codeSource.prepare();
      if (tabSeq!==showTabSeq || workspaceChanging || !tabs.includes(tab)) return false;
    }
    if (previousPath && (current.kind==='drawio' || current.kind==='circuit')) {
      if (!await flushBeforeLeave() || tabSeq!==showTabSeq || workspaceChanging) return false;
      if (!releaseEngineeringEditor()) return false;
    }
    /* 文献库与编号整理放在切换状态之前完成：
       否则文件读取期间标题已更新、正文还是上一标签的内容，出现「标题与正文不一致」的闪现。 */
    var resolved = { md: tab.md, dirty: !!tab.dirty, entries: null, fromFile: false };
    /* P1 文献库已迁移到全局 SQLite；旧 .refs.json 只在显式兼容路径中读取，
       切换标签时不再做 [[cite:]] 重编号或改造正文。 */

    if (tabSeq !== showTabSeq || tabs.indexOf(tab) < 0) return;
    var restoreView = VIEWS.indexOf(tab.view) >= 0 ? tab.view : view;
    let reading = null;
    // Never detach a readable Markdown tab to wait for a large cold render.
    // A second navigation, an IME edit or a view change keeps its priority.
    if (previousPath && previousPath!==tab.path && findTab(previousPath) &&
        current.kind==='md' && view==='wysiwyg' && doc.firstChild && !doc.inert &&
        restoreView==='wysiwyg' && tab.kind==='md' && !tab.temp && !tab.remote &&
        !tab.domCache && resolved.md.length>=32000 && SF.markdown.renderRoot &&
        !(SF.refs && SF.refs.hasCitations(resolved.md))) {
      const prior=current, rev=prior.edit, request=openProgressSeq, modeToken=viewSeq;
      // No citations here. A background bibliography bootstrap cannot
      // change the result or invalidate the navigation.
      const config=()=>[headingNumbering,headingSkipH1,SF.regmap?.getDefaultSplitBytes?.()].join('|');
      const path=tab.path, key=config();
      const stale=()=>tabSeq!==showTabSeq || workspaceChanging || prior!==current ||
        rev!==prior.edit || composing || request!==openProgressSeq || modeToken!==viewSeq ||
        tab.path!==path || tab.md!==resolved.md || !tabs.includes(tab);
      const items=await loadAnnotationsFor(path);
      const staged=!stale() && await prepareReading(tab,resolved.md,items,stale);
      if (!staged || stale()) {
        if (!workspaceChanging && tabs.includes(tab)) renderTabs();
        return false;
      }
      if (key!==config()) return showTab(tab);
      captureCurrent();
      saveAnnotations();
      reading={items,staged};
    }
    ++viewSeq;
    cachePreviousTab(tab);
    sourceGraph=null;
    // A stale surface must not accept user input during awaited metadata and lazy imports.
    doc.inert = source.inert = true;
    view = restoreView;
    current = {
      path: tab.path,
      dir: SF.dirname(tab.path),
      title: tab.title,
      md: resolved.md,
      savedMd: tab.savedMd,
      recovered: !!tab.recovered,
      kind: tab.kind || kindOf(tab.remote?.path || tab.fileName || tab.path),
      temp: !!tab.temp,
      fileName: tab.fileName || '',
      file: tab.file || null,
      remote: tab.remote || null
    };
    dirty = resolved.dirty;
    if (current.kind!=='code') SF.codeDesk?.leave();
    /* 撤销记录只对生成它的文档有效：切换文档时清空，避免旧记录吞掉 Ctrl+Z。 */
    if (previousPath !== current.path) {
      appUndoStack.length = 0;
      appUndoArmed = false;
    }
    docTitle.textContent = current.title;
    var remoteKindPrefix = current.remote && current.remote.mode === 'sftp' ? 'SFTP · ' : 'SSH · ';
    docPath.textContent = current.remote
      ? (remoteKindPrefix + current.remote.label)
      : (current.temp ? ('临时 · ' + (current.fileName || current.title)) : displayPath(current.path));
    docPath.title = current.remote ? current.remote.label : (current.temp ? (current.fileName || current.title) : cleanPath(current.path));
    setCurrentDocTitle();
    if(current.remote)SF.remoteWorkspace?.reveal(current.remote);
    if (!current.temp && !current.remote) {
      SF.remoteWorkspace?.chosen(current.path);
      workspace.reveal(current.path);
      SF.sessions?.opened(tab);
    }
    if (SF.viewerPersist) SF.viewerPersist.hideAll(viewerBody);
    if (current.kind!=='code') codeSource.editor?.bind(null,'');
    if (source.editor && (current.kind !== 'md' || view === 'wysiwyg')) source.editor.bind(null, '');
    if (SF.previewIndex) SF.previewIndex.reset(preview);
    if (previousPath !== current.path) invalidateStickyHeadings();
    var configMatches = tab.cachedConfig === previewConfigKey();
    var useDocCache = configMatches && restoreView === 'wysiwyg' && !!tab.domCache && tab.domCacheMd === tab.md;
    if (useDocCache) reading=tab.outlineCache;
    var usePreviewCache = configMatches && restoreView === 'split' && !!tab.previewCache && tab.previewCacheMd === tab.md;
    SF.regmap?.releaseViewport?.(doc);
    SF.regmap?.releaseViewport?.(preview);
    codeBlockInput?.reset();
    doc.replaceChildren();
    preview.replaceChildren();
    if (useDocCache) doc.appendChild(tab.domCache);
    if (usePreviewCache) {
      preview.appendChild(tab.previewCache);
      if (SF.previewIndex) SF.previewIndex.move(tab.previewCache,preview);
    }
    releaseTabDom(tab);
    imageEl = null;
    if (current.kind === 'md') {
      mdDirty = false;
      renderedMd = useDocCache ? tab.md : null;
      previewMd = usePreviewCache ? tab.md : null;
      lineNumbersFor = '';
      setDocLoaded(true);
      var annotationItems = reading?.items || (current.remote ? [] : await loadAnnotationsFor(current.path));
      if (tabSeq !== showTabSeq) return;
      annotations.load(annotationItems);
      current.annotationSnapshot=JSON.stringify(annotations.getList());
      renderDocMeta(null);
      if (SF.collab && !current.temp && !current.remote) {
        const owner=current;
        // Git history and sidecar creation can finish after first paint.
        SF.collab.ensureDocMeta(owner.path).then(function (meta) {
          if (current!==owner || owner.docMeta) return;
          owner.docMeta=meta;
          renderDocMeta(meta);
        }).catch(function () {});
      }
      /* 文献库已在切换标签前载入，这里只接回结果并决定是否落盘。 */
      if (resolved.entries) refLib.entries = resolved.entries;
      refLib.fromFile = resolved.fromFile;
      if (current.remote) {
        refLib.entries = [];
        refLib.fromFile = false;
        refLib.path = '';
      }
      if (resolved.md !== tab.savedMd) {
        dirty = true;
        tab.dirty = true;
        if (!current.remote) saveRefLibrary();
        scheduleSave();
      } else if (!current.remote && refLib.entries.length && !refLib.fromFile) {
        /* 旧文档首次迁移：把从正文尾部读到的条目落盘成 .refs.json。 */
        saveRefLibrary();
      }
      await setView(restoreView, { force: true, reading, restoreScroll:true });
      if (useDocCache || usePreviewCache) decorateDocRegisters();
      if (tabSeq !== showTabSeq) return;
      sourceGraph=null;
      if (kbMap && !current.temp && !current.remote) {
        // load() already builds from the freshly attached document.
        clearTimeout(nodeGraphTimer);
        nodeGraphTimer = 0;
        graphRefreshPending = view === 'source' && !panelVisible('kb');
        kbMap.load(current.path || '').catch(function (error) { console.warn('图谱加载失败', error); });
      }
      setStatus(dirty ? '未保存…' : '已保存', dirty);
      // A fresh WYSIWYG render already populated the panels.
      if (view !== 'wysiwyg' || useDocCache) renderSections(true, current.md);
      slash.close();
    } else if (current.kind === 'code') {
      setDocLoaded(true);
      annotations.load([]);
      current.docMeta = null;
      renderDocMeta(null);
      outline.clear();
      slash.close();
      codeLabel.textContent = codeLabelOf(current.path);
      clearCodeWordMatch();
      if (codeSource.editor) codeSource.editor.bind(tab,current.md,codeLangOf(current.path));
      else codeSource.value = current.md;
      SF.codeDesk?.bind();
      codeSource.scrollTop = 0;
      codeSource.scrollLeft = 0;
      renderCodeHighlight();
      updateCodeCounts();
      setStatus(dirty ? '未保存…' : '已保存', dirty);
      footLeft.textContent = codeLabelOf(current.path) + ' · ' + SF.basename(current.temp ? current.fileName : current.path);
    } else if (current.kind === 'circuit') {
      setDocLoaded(false);
      annotations.load([]);
      current.docMeta = null;
      renderDocMeta(null);
      outline.clear();
      slash.close();
      dirty = false;
      setStatus('电路仿真', false);
      footLeft.textContent = '电路 · ' + SF.basename(current.path);
      wordEl.textContent = '';
      if (SF.circuitLab) SF.circuitLab.open(current.path);
    } else if (current.kind === 'drawio') {
      setDocLoaded(false);
      annotations.load([]);
      current.docMeta = null;
      renderDocMeta(null);
      outline.clear();
      slash.close();
      dirty = !!tab.dirty;
      setStatus(dirty ? '未保存…' : '已保存', dirty);
      footLeft.textContent = 'drawio · ' + SF.basename(current.path);
      wordEl.textContent = '';
      var dwPath = current.path, drawingOwner=current;
      if (SF.drawio) {
        SF.drawio.onStatus(function (text) { if (current===drawingOwner) setStatus(text,dirty); });
        SF.drawio.onDirty(function (value) { if(current===drawingOwner)engineeringDirty(drawingOwner.path,value); });
        api.readTextFile(dwPath).then(function (xml) {
          if (current.path===dwPath && tabSeq===showTabSeq) SF.drawio.open(dwPath,xml);
        }).catch(function (err) {
          if (current.path!==dwPath || tabSeq!==showTabSeq) return;
          setStatus('读取失败 · 原图表已保留',false);
          SF.toast('图表读取失败。'+String(err.message||err));
        });
      }
    } else {
      setDocLoaded(false);
      annotations.load([]);
      current.docMeta = null;
      renderDocMeta(null);
      renderViewer(tab);
      setStatus(current.kind==='html'?'HTML 报告':current.kind === 'pdf' ? 'PDF 预览' : (current.kind === 'binary' ? '临时文件（不可预览）' : '图片预览'), false);
      footLeft.textContent = (current.kind==='html'?'HTML':current.kind === 'pdf' ? 'PDF' : (current.kind === 'binary' ? '临时文件' : '图片')) + ' · ' + SF.basename(current.temp ? current.fileName : current.path);
      wordEl.textContent = '';
    }
    /* 面板上下文：Markdown 标题 / PDF 书签，按当前文档类型切换，两套互不干扰。 */
    syncOutlineContext(current.kind==='md');
    tab.view = restoreView;
    trimTextTabs(tab);
    viewChrome();
    renderTabs();
    updateSelectionCount();
    restoreTabScroll(tab, restoreView, tabSeq);
    setTimeout(function () {
      if (tabSeq !== showTabSeq || navHistoryRestoring) return;
      lastNavPosition = navSnapshot();
      updateNavHistoryUI();
    }, 260);
  }
  async function activateTab(path, options) {
    if (workspaceChanging) return false;
    clearOpen();
    const request=++openProgressSeq;
    var tab = findTab(path);
    if (!tab) return;
    owners(tab).add(deskMode());
    if (!options?.restoring) revealEditor();
    if (path === current.path) return;
    if ((dirty || current.pendingSave) && !await flushBeforeLeave()) return false;
    if (request!==openProgressSeq || findTab(path)!==tab) return false;
    captureCurrent();
    saveAnnotations();
    return showTab(tab);
  }
  async function openFile(path,options) {
    if (workspaceChanging) return false;
    if(SF.remoteWorkspace?.owns(path))return SF.remoteWorkspace.open(path,options);
    if (!api.available) { SF.toast('请通过桌面端打开文件'); return; }
    if (!path) return;
    if(/\.fsdb$/i.test(path)&&SF.traceAdapter){SF.traceAdapter.convert(path);return true;}
    if(/\.(vcd|fst)$/i.test(path)&&SF.traceNative){
      try{await SF.traceNative.open(path);workspace.setActive(path);return true;}
      catch(e){if(e?.name!=='AbortError')SF.toast(String(e?.message||e));return false;}
    }
    var kind = kindOf(path);
    // The second click can arrive before the first read or draft lookup
    // completes. Promote that request instead of racing two tab creators.
    if(currentOpen?.file===path&&currentOpen.seq===openProgressSeq&&!currentOpen.cancelled){
      if(!options?.preview){currentOpen.retain=true;retainTab(path);}
      return currentOpen.result;
    }
    var existing = findTab(path);
    if (existing) {
      if(!options?.preview)retainTab(path);
      return activateTab(path);
    }
    if (dirty || current.pendingSave) {
      const request=++openProgressSeq;
      if (!await flushBeforeLeave() || workspaceChanging || openProgressSeq!==request) return false;
    }
    captureCurrent();
    if (current.path) saveAnnotations();
    var readScope = tabScopeSeq;
    var openSeq = beginOpenProgress(path);
    const loading=currentOpen;
    loading.file=path;
    loading.result=loadNewTab(path,kind,options,readScope,openSeq,loading);
    return loading.result;
  }
  async function loadNewTab(path,kind,options,readScope,openSeq,loading){
    try {
      var tab = { path: path, title: SF.basename(path), kind: kind, md: '', savedMd: '', dirty: false };
      if (kind === 'md' || kind === 'code') {
        var md = await api.readDoc(path);
        if (loading.cancelled || readScope!==tabScopeSeq || workspaceChanging) {
          finishOpenProgress(openSeq);
          return false;
        }
        updateOpenProgress(openSeq, '解析');
        tab.md = md;
        tab.savedMd = md;
        if (SF.localDrafts) await SF.localDrafts.recover(tab);
        if (kind === 'md') tab.title = titleFromMarkdown(tab.md, path);
      }
      // A slow read finishing after another open may add an inactive tab, but may
      // never overwrite the newer selection or register a duplicate path.
      if (findTab(path) || openSeq !== openProgressSeq) {
        if (!loading.cancelled && tabScopeSeq === readScope && !findTab(path) && current.path && !tab.dirty) { tabs.push(tab); renderTabs(); }
        finishOpenProgress(openSeq);
        return;
      }
      if ((dirty || current.pendingSave) && !await flushBeforeLeave()) {
        finishOpenProgress(openSeq);
        return false;
      }
      if (openSeq !== openProgressSeq || findTab(path)) { finishOpenProgress(openSeq); return; }
      captureCurrent();
      updateOpenProgress(openSeq, '绘制',true);
      const preview=options?.preview && !loading.retain && SF.dock?.contentMode?.() &&
        !tab.temp && !tab.remote && !tab.dirty && !['drawio','circuit','pdf','html'].includes(kind);
      const previous=preview && visibleTabs().find(t=>t.kind===kind&&t.preview&&!t.temp&&!t.remote&&!t.dirty&&!t.edited);
      tab.preview=!!preview;
      tabs.push(tab);
      revealEditor();
      await showTab(tab);
      // Wait for a successful activation. A failed read or a late edit must
      // never evict the previous document or an unsaved import.
      if(previous && current.path===path && tabs.includes(previous) &&
         previous.preview&&!previous.dirty&&!previous.edited)await closeTab(previous.path);
      finishOpenProgress(openSeq);
    } catch (err) {
      if(loading.cancelled)return false;
      finishOpenProgress(openSeq,err);
      SF.toast('打开失败：' + (err && err.message ? err.message : err));
    }
  }
  async function openRemoteDoc(info) {
    if (workspaceChanging) return false;
    if (!info || !info.sessionId || !info.remotePath) return;
    // Keep a tab's virtual key stable across reconnects. Its live transport
    // identifier is held separately, including by pending saves and editors.
    const existing=tabs.find(t=>t.remote?.sessionId===info.sessionId && t.remote.path===info.remotePath);
    if (existing) {
      if (existing.path!==current.path && !existing.dirty && !existing.pendingSave) {
        Object.assign(existing.remote,{mode:info.mode||existing.remote.mode,mtime:info.mtime,size:info.size,
          revision:info.revision, bom:info.bom, eol:info.eol,
          label:info.label,offline:false,reconnected:false});
        existing.md=existing.savedMd=info.content??'';
      }
      await activateTab(existing.path);
      return true;
    }
    const fullPath = 'remote://' + info.sessionId + info.remotePath;
    if ((dirty || current.pendingSave) && !await flushBeforeLeave()) return false;
    captureCurrent();
    if (current.path && !current.temp && !current.remote) saveAnnotations();
    var remoteKind = kindOf(info.remotePath);
    if (!['html','md','code','pdf','image'].includes(remoteKind)) remoteKind = 'code';
    var tab = {
      path: fullPath,
      blobUrl:info.blob?URL.createObjectURL(info.blob):null,
      title: ['html','pdf','image','code'].includes(remoteKind)?SF.basename(info.remotePath):titleFromMarkdown(info.content, info.remotePath),
      kind: remoteKind,
      md: info.content??'',
      savedMd: info.content??'',
      dirty: false,
      remote: {
        sessionId: info.sessionId,
        path: info.remotePath,
        mode: info.mode || 'agent',
        revision:info.revision, bom:info.bom, eol:info.eol,
        mtime: info.mtime,
        size: info.size,
        label: info.label
      }
    };
    tabs.push(tab);
    revealEditor();
    await showTab(tab);
    return true;
  }

  function remoteOffline(sessionId) {
    SF.remoteWorkspace?.offline(sessionId);
    for(const tab of tabs) if(tab.remote?.sessionId===sessionId)tab.remote.offline=true;
    if(current.remote?.sessionId===sessionId)current.remote.offline=true;
    renderTabs();
  }

  function restoreRemoteSession(oldId,sessionId,mode) {
    for(const tab of [...tabs,current]){
      if(tab.remote?.sessionId!==oldId)continue;
      Object.assign(tab.remote,{sessionId,mode,offline:false,reconnected:true});
    }
    renderTabs();
  }

  async function closeRemoteSession(sessionId) {
    var list = tabs.filter(function (tab) {
      return tab.remote && tab.remote.sessionId === sessionId;
    });
    if (!list.length) return true;
    var dirtyCount = 0;
    list.forEach(function (tab) {
      if (tab.dirty || (tab.path === current.path && dirty)) dirtyCount += 1;
    });
    if (dirtyCount && !window.confirm('有 ' + dirtyCount + ' 个远端文件尚未保存，断开后修改会丢失。继续断开？')) {
      return false;
    }
    var removedCurrent = false;
    list.forEach(function (tab) {
      var index = tabIndex(tab.path);
      if (index < 0) return;
      tabs.splice(index, 1);
      if (tab.path === current.path) removedCurrent = true;
      if (SF.viewerPersist) SF.viewerPersist.drop(tab);
      if(tab.blobUrl)URL.revokeObjectURL(tab.blobUrl);
    });
    if (removedCurrent) {
      dirty = false;
      if (visibleTabs().length) {
        await showTab(visibleTabs()[0]);
      } else {
        current = { path: '', dir: '', title: '', md: '', savedMd: '', kind: 'md', temp: false, remote: null };
        resetDocUI();
        viewChrome();
        renderTabs();
      }
    } else {
      renderTabs();
    }
    return true;
  }

  function adjacentAfterClose(tab,index){
    const list=visibleTabs();
    if(SF.dock?.contentMode()){
      const next=tabs.slice(index).find(t=>t.kind===tab.kind&&owners(t).has(deskMode()));
      const sibling=next||list.findLast(t=>t.kind===tab.kind);
      if(sibling)return sibling;
    }
    return list[Math.min(index,list.length-1)];
  }
  async function closeFileViews(paths){
    const scope=deskMode(),root=workspace.getRoot();
    const requested=new Set(paths);
    const targets=visibleTabs().filter(t=>requested.has(t.path))
      .sort((a,b)=>Number(a.path===current.path)-Number(b.path===current.path));
    for(const tab of targets){
      if(scope!==deskMode()||workspaceChanging||root!==workspace.getRoot()||findTab(tab.path)!==tab)return false;
      if(await closeTab(tab.path)===false||visibleTabs().includes(tab))return false;
    }
    return true;
  }
  async function closeTab(path) {
    if (workspaceChanging) return false;
    var index = tabIndex(path);
    if (index < 0) return;
    var tab = tabs[index];
    if(!owners(tab).has(deskMode()))return false;
    if(tab.path!==current.path&&tab.dirty&&!tab.temp&&owners(tab).size===1){
      SF.toast('请先打开并保存“'+SF.basename(tab.path)+'”的未保存修改');return false;
    }
    if(sharedElsewhere(tab)){
      const selected=tab.path===current.path;
      if(selected&&(current.pendingSave||['drawio','circuit'].includes(tab.kind))){
        SF.toast('当前编辑器仍在使用，请先完成保存');return false;
      }
      if(selected){captureCurrent();captureTabState();}
      owners(tab).delete(deskMode());
      if(selected){
        const next=adjacentAfterClose(tab,index);
        if(next){if(await showTab(next)===false)owners(tab).add(deskMode());}
        else {resetDocUI();viewChrome();}
      }
      renderTabs();return true;
    }
    if (tab.path===current.path && ['circuit','drawio'].includes(tab.kind)) {
      if (!await flushBeforeLeave() || tab.path!==current.path || !releaseEngineeringEditor()) return false;
    }
    if (tab.temp) {
      if (tab.path === current.path) captureCurrent();
      var action = await askTempImport(tab);
      if (!tabs.includes(tab) || !tab.temp) return false;
      if (action === 'cancel') return;
      if (action === 'add') {
        try {
          var importedPath = await addTempTabToWorkspace(tab, tab.md);
          if (!importedPath) return;
        } catch (err) {
          SF.toast('添加到工作区失败：' + (err && err.message ? err.message : err));
          return;
        }
      }
      index = tabs.indexOf(tab);
      if (index < 0 || !tab.temp || tab.importing) return false;
      if (tab.blobUrl) { try { URL.revokeObjectURL(tab.blobUrl); } catch (e) {} tab.blobUrl = ''; }
      if (SF.viewerPersist) SF.viewerPersist.drop(tab);
      tabs.splice(index, 1);
      if (tab.path === current.path) {
        current = { path: '', dir: '', title: '', md: '', savedMd: '', kind: 'md', temp: false };
        dirty = false;
        if (visibleTabs().length) {
          await showTab(adjacentAfterClose(tab,index));
        } else {
          resetDocUI();
          viewChrome();
          renderTabs();
        }
      } else {
        renderTabs();
      }
      return;
    }
    if (tab.path === current.path) {
      if ((dirty || current.pendingSave) && !await flushBeforeLeave()) return false;
      if (tab !== findTab(current.path)) return false;
      index = tabs.indexOf(tab);
      captureCurrent();
      captureTabState();
      SF.sessions?.closing(tab);
      saveAnnotations();
      if (SF.viewerPersist) SF.viewerPersist.drop(tab);
      tabs.splice(index, 1);
      if (visibleTabs().length) {
        current = { path: '', dir: '', title: '', md: '', savedMd: '', kind: 'md' };
        dirty = false;
        await showTab(adjacentAfterClose(tab,index));
      } else {
        resetDocUI();
        viewChrome();
        renderTabs();
      }
    } else {
      SF.sessions?.closing(tab);
      if (SF.viewerPersist) SF.viewerPersist.drop(tab);
      tabs.splice(index, 1);
      renderTabs();
    }
  }
  function hasDetachedEdits(){
    const t=tabs.find(t=>t.path!==current.path&&t.dirty&&!t.temp&&!t.suspended);
    if(!t)return false;
    SF.toast('“'+SF.basename(t.path)+'”仍有修改，请先从快速打开切回并保存');
    return true;
  }
  async function prepareCloseAll() {
    if(hasDetachedEdits())return false;
    if (SF.fileImport?.pending()) {
      SF.toast('正在导入文件，请等写入完成或点击取消。');
      return false;
    }
    if ((dirty || current.pendingSave) && !await flushBeforeLeave()) return false;
    var tempTabs = tabs.filter(function (tab) { return tab.temp; });
    for (var i = 0; i < tempTabs.length; i++) {
      var tempTab = tempTabs[i];
      if (tempTab.path === current.path) captureCurrent();
      var tempAction = await askTempImport(tempTab);
      if (tempAction === 'cancel') return false;
      if (tempAction === 'add') {
        try {
          var importedTempPath = await addTempTabToWorkspace(tempTab, tempTab.md);
          if (!importedTempPath) return false;
        } catch (err) {
          SF.toast('添加到工作区失败：' + (err && err.message ? err.message : err));
          return false;
        }
      }
    }
    return flushProjectFiles();
  }
  async function flushProjectFiles() {
    if (!await flushBeforeLeave()) return false;
    saveAnnotations();
    if (SF.collab?.flushAll && !await SF.collab.flushAll()) {
      SF.toast('标注尚未写入，请检查文件后重试。已保留当前工作区。');
      return false;
    }
    if (kbMap?.flush && !await kbMap.flush()) {
      SF.toast('图谱还有未保存的更改。请先在图谱面板保存或另存副本。');
      return false;
    }
    return true;
  }
  async function closeAllTabs() {
    if(workspaceChanging)return false;
    if(tabs.some(sharedElsewhere)){
      const targets=visibleTabs().sort((a,b)=>Number(a.path===current.path)-Number(b.path===current.path));
      for(const t of targets){
        if(await closeTab(t.path)===false||visibleTabs().includes(t))return false;
      }
      return true;
    }
    if (!await prepareCloseAll() || !releaseEngineeringEditor()) return false;
    captureTabState();
    for (const tab of tabs) if (tab.path!==current.path) SF.sessions?.closing(tab);
    SF.sessions?.closing(findTab(current.path));
    clearAllTabs();
    await SF.sessions?.flush();
    return true;
  }
  function clearAllTabs() {
    tabs.forEach(function (tab) {
      if (tab.blobUrl) { try { URL.revokeObjectURL(tab.blobUrl); } catch (e) {} tab.blobUrl = ''; }
    });
    if (SF.viewerPersist) tabs.forEach(function (t) { SF.viewerPersist.drop(t); });
    tabs = [];
    current = { path: '', dir: '', title: '', md: '', savedMd: '', kind: 'md' };
    dirty = false;
    resetDocUI();
    viewChrome();
    renderTabs();
    return true;
  }
  var tabScopeSeq = 0;
  function resetDocUI() {
    SF.info.hide();
    ++tabScopeSeq;
    sourceGraph=null;
    current = { path:'', dir:'', title:'', md:'', savedMd:'', kind:'md' };
    dirty = false;
    ++viewSeq;
    ++showTabSeq;
    ++openProgressSeq;
    clearOpen();
    doc.inert = source.inert = false;
    annotations.unwrapAllMarks();
    annotations.load([]);
    refLib = { path: '', entries: [], loaded: false };
    mdDirty = false;
    renderedMd = null;
    previewMd = null;
    lineNumbersFor = '';
    lineNumberCount = 0;
    codeLineCount = 0;
    setDocLoaded(false);
    SF.regmap?.releaseViewport?.(doc);
    SF.regmap?.releaseViewport?.(preview);
    doc.innerHTML = '';
    if (source.editor) source.editor.bind(null, '');
    else source.value = '';
    preview.innerHTML = '';
    if (SF.previewIndex) SF.previewIndex.reset(preview);
    lineNumbers.textContent = '';
    lnInner = null;
    lnTopsFor = null;
    lnTopsWidth = 0;
    docTitle.textContent = '未打开文档';
    docPath.textContent = '打开文件夹或选择一份文档';
    docPath.title = '';
    setDocTitle('');
    outline.clear();
    hideStickyHead();
    invalidateStickyHeadings();
    updateSelectionCount();
    setStatus('就绪', false);
    footLeft.textContent = VIEW_LABEL[view];
    wordEl.textContent = '';
    viewerBody.innerHTML = '';
    imageEl = null;
    viewerPane.classList.add('hidden');
    document.body.classList.remove('kind-media', 'kind-pdf', 'kind-image', 'kind-code');
    document.getElementById('workspace').classList.remove('mode-code');
    document.getElementById('code-pane').classList.add('hidden');
    SF.codeDesk?.leave();
    if (codeSource.editor) codeSource.editor.bind(null,'');
    else codeSource.value = '';
    if (SF.slang?.state().path) SF.slang.clear();
    codeHighlight.innerHTML = '<code></code>';
    codeLines.textContent = '1';
    applyViewChrome(view);
    renderSections(true);
    if (!workspaceChanging && kbMap && panelVisible('kb')) {
      openKnowledgeBase().catch(err=>console.warn('重置图谱视图失败',err.message));
    }
  }

  function buildPdfLayer(tab) {
    var layer = document.createElement('div');
    if (tab.remote) {
      var remoteNote = document.createElement('div');
      remoteNote.className = 'viewer-note';
      remoteNote.textContent = '远端 PDF 暂不支持内嵌预览：请先用「下载」保存到本地，再打开。';
      layer.appendChild(remoteNote);
      return layer;
    }
    var host = document.createElement('div');
    host.className = 'pdf-host';
    var note = document.createElement('div');
    note.className = 'viewer-note';
    note.textContent = '正在加载 PDF…';
    var actions = document.createElement('div');
    actions.className = 'pdf-actions';
    actions.hidden = true;
    var viewer = null;
    var unregister = null;
    var snapshot = tab.pdfState || null;
    var active = false;
    function release() {
      if (unregister) { unregister(); unregister=null; }
      if (!viewer) return;
      if (pdfViewer === viewer) {
        pdfViewer = null;
        pdfViewerPath = '';
        pdfOutlineToken += 1;
      }
      viewer.onPageChanged = null;
      viewer.onDocumentReady = null;
      viewer.destroy();
      viewer = null;
      layer.__viewer = null;
    }
    function bindViewer() {
      if (!active || current.kind !== 'pdf' || current.path !== tab.path || !viewer) return;
      pdfViewer = viewer;
      pdfViewerPath = tab.path;
      SF.fileOutline?.pdf(viewer,tab.path);
      if (SF.schematicOutline) SF.schematicOutline.setContext(tab.path,viewer);
    }
    layer.__release = release;
    layer.__weight = function () { return viewer && viewer.footprint ? viewer.footprint() : 0; };
    layer.__hibernate = function () {
      if (active || !viewer) return;
      layer.__cold = true;
      release();
    };
    layer.__setActive = function (visible) {
      active = visible;
      if (!viewer && visible && layer.__cold) load();
      if (!viewer) return;
      if (!visible) {
        snapshot = viewer.snapshot ? viewer.snapshot() : null;
        if (snapshot) tab.pdfState = snapshot;
        if (viewer.pause) viewer.pause();
        if (pdfViewer === viewer) {
          pdfViewer = null; pdfViewerPath = ''; pdfOutlineToken++;
        }
      } else {
        bindViewer();
        if (viewer.resume) viewer.resume();
      }
    };
    function openSystem() {
      if (!tab.path || !api.openPath) {
        SF.toast('无法交给系统程序：缺少文件路径');
        return;
      }
      api.openPath(tab.path).catch(function (err) {
        SF.toast('打开失败：' + (err && err.message ? err.message : err));
      });
    }
    // MuPDF reads the asset directly in its worker. Temporary URLs remain owned by the tab.
    function load() {
      release();
      layer.__cold=false;
      actions.hidden = true;
      try {
        host.replaceChildren();
        viewer = SF.pdf.create(host, {
          url: tab.blobUrl || api.convertFileSrc(tab.path),
          filePath: tab.blobUrl ? null : tab.path,
          restore: snapshot,
          title: tab.fileName || SF.basename(tab.path),
          onOpenUrl: openExternalUrl,
          onNeedSystemOpen: openSystem
        });
        /* 大纲书签的跳页与页码高亮都通过这个实例：它只在「当前面板就是这份 PDF」时绑定。 */
        layer.__viewer = viewer;
        bindViewer();
        viewer.onPageChanged = function (page) {
          if (!pdfOutline) return;
          if (!current || current.kind !== 'pdf' || current.path !== tab.path) return;
          pdfOutline.setActivePage(page);
          SF.fileOutline?.pdf(viewer,tab.path);
        };
        /* 实例先建好、文档后解析完：解析完成后再补一次书签读取，
           否则这一轮读到的是空文档（表现为「没有书签」而不是报错）。 */
        viewer.onDocumentReady = function () {
          if (SF.viewerPersist && layer.parentNode) SF.viewerPersist.trim(layer.parentNode);
          if (!viewer || !active || !current || current.kind !== 'pdf' || current.path !== tab.path) return;
          SF.fileOutline?.pdf(viewer,tab.path);
          if (SF.schematicOutline) SF.schematicOutline.setContext(tab.path,viewer);
          if (pdfOutline && pdfOutline.getState() === 'empty') loadPdfOutline(tab.path);
        };
        if (pdfOutline && current && current.kind === 'pdf' && current.path === tab.path) {
          pdfOutline.setActivePage(viewer.getPage());
          /* 激活流程里大纲上下文先于查看器就绪：这里补一次真正的书签读取。 */
          if (!(SF.api && typeof SF.api.pdfOutline === 'function')) {
            pdfOutlinePath = tab.path;
            loadPdfOutline(tab.path);
          }
        }
        /* 交给统一查找面板：PDF 文本层由查看器自己维护，Ctrl+F 时按焦点路由到它 */
        if (SF.find && SF.find.registerSurface) {
          unregister = SF.find.registerSurface(viewer.el, function () { return viewer; });
        }
        note.hidden = true;
      } catch (err) {
        /* 取字节失败：保留可读错误和系统程序兜底，不再假装能内嵌预览。 */
        note.hidden = false;
        note.textContent = 'PDF 预览加载失败（' + (err && err.message ? err.message : err) + '）；可交给系统默认程序打开。';
        actions.hidden = false;
      }
    }
    var reload = document.createElement('button');
    reload.type = 'button';
    reload.textContent = '重新加载预览';
    reload.addEventListener('click', function () { load(); });
    actions.appendChild(reload);
    var external = document.createElement('button');
    external.type = 'button';
    external.textContent = '用系统默认程序打开';
    external.addEventListener('click', openSystem);
    actions.appendChild(external);
    layer.appendChild(host);
    layer.appendChild(note);
    layer.appendChild(actions);
    load();
    return layer;
  }
  function renderViewer(tab) {
    imageEl = null;
    imageZoom = 1;
    viewerTools.classList.add('hidden');
    if(tab.kind==='html'){
      viewerLabel.textContent='HTML · '+(tab.fileName||SF.basename(tab.path));
      SF.viewerPersist.show(viewerBody,tab,()=>SF.htmlReader.create(tab));
      return;
    }
    if (tab.kind === 'pdf') {
      viewerLabel.textContent = 'PDF · ' + (tab.fileName || SF.basename(tab.path));
      /* 每个 PDF 标签保留自己的查看器实例，切换回来时页码/缩放/滚动位置不丢。 */
      if (SF.viewerPersist) {
        SF.viewerPersist.show(viewerBody, tab, function () { return buildPdfLayer(tab); });
      } else {
        viewerBody.innerHTML = '';
        var layer = buildPdfLayer(tab);
        viewerBody.appendChild(layer);
        if (layer.__setActive) layer.__setActive(true);
      }
      return;
    }
    if (SF.viewerPersist) SF.viewerPersist.hideAll(viewerBody);
    else viewerBody.innerHTML = '';
    if (tab.kind === 'binary') {
      viewerLabel.textContent = '临时文件 · ' + (tab.fileName || SF.basename(tab.path));
      var placeholder = document.createElement('div');
      placeholder.className = 'viewer-note';
      placeholder.textContent = '该文件类型暂不支持预览。关闭临时标签时可选择把它复制到工作区。';
      viewerBody.appendChild(placeholder);
      return;
    }
    viewerLabel.textContent = '图片 · ' + (tab.fileName || SF.basename(tab.path));
    viewerTools.classList.remove('hidden');
    var stage = document.createElement('div');
    stage.className = 'image-stage';
    var img = document.createElement('img');
    img.alt = tab.fileName || SF.basename(tab.path);
    img.src = tab.blobUrl || api.convertFileSrc(tab.path);
    stage.appendChild(img);
    viewerBody.appendChild(stage);
    imageEl = img;
    setImageZoom(1);
  }
  function setImageZoom(value) {
    if (!imageEl) return;
    imageZoom = SF.clamp(value, 0.25, 4);
    imageEl.style.width = (imageZoom * 100) + '%';
    document.getElementById('img-zoom-reset').textContent = Math.round(imageZoom * 100) + '%';
  }

  function titleFromMarkdown(md, path) {
    var match=String(md||'').match(/^ {0,3}#[ \t]+(.+)$/m);
    if (match) {
      var title=SF.markdown.headingSourceText(match[1].replace(/\s+#+\s*$/,''));
      if (title) return title;
    }
    return SF.basename(path).replace(/\.[^.]+$/, '');
  }

  function normalizeFolderPath(path) {
    var value = String(path || '');
    if (/^file:\/\//i.test(value)) {
      value = decodeURIComponent(value.replace(/^file:\/\//i, ''));
      value = value.replace(/^\/([a-zA-Z]:)/, '$1');
    }
    return value;
  }

  var workspaceChanging = false;
  var workspaceTask = null;
  function chooseFolder() { return SF.remoteWorkspace?.primary()?SF.remoteWorkspace.browse():switchWorkspace(); }
  function switchWorkspace(target) {
    if (workspaceTask) return workspaceTask;
    if (workspaceChanging) return Promise.resolve(false);
    SF.info.hide();
    workspaceTask=Promise.resolve().then(()=>changeRoot(target)).finally(()=>{workspaceTask=null;});
    return workspaceTask;
  }
  async function changeRoot(target) {
    if (!api.available) { SF.toast('请通过桌面端选择文件夹'); return false; }
    let hold=null;
    const previous=workspace.getRoot();
    try {
      const picked=normalizeFolderPath(target || await api.pickFolder());
      if (!picked) return false;
      if (previous && picked===previous) {
        await workspace.refresh();
        return true;
      }
      if (SF.fileImport?.pending()) {SF.toast('正在导入文件，请等写入完成或点击取消。');return false;}
      workspaceChanging=true;
      ++openProgressSeq;
      clearOpen();
      const surface=document.getElementById('dock-root') || document.getElementById('workspace');
      const wasInert=surface?.inert;
      if (surface) surface.inert=true;
      hold=()=>{if(surface) surface.inert=wasInert;workspaceChanging=false;};
      if (!await prepareCloseAll()) return false;
      if(SF.traceNative&&!await SF.traceNative.protect())return false;
      await SF.sessions?.flush();
      // Keep all live tabs until both the native root and its first listing
      // have succeeded. Nothing below the commit point writes to the old root.
      if(SF.languageTools?.state()?.status==='starting'){
        SF.toast('正在连接调试器，请等待会话就绪后切换工程');return false;
      }
      const opened=await api.setWorkspace(picked,true);
      const root=typeof opened==='string'?opened:opened.root;
      let entries;
      try {
        entries=opened.entries?api.directoryEntries(opened.entries):await api.listDir(root);
        if (!releaseEngineeringEditor()) throw Error('画布仍有未保存的内容');
      } catch(err) {
        if (previous) await api.setWorkspace(previous);
        throw err;
      }
      await SF.screens?.collectAll?.(true);
      SF.agent?.resetWorkspace?.();
      SF.workspaceIndex?.dispose();
      SF.workspaceSearch?.close();
      SF.refs?.setWorkspace?.(root);
      refPanelTab='current';
      clearAllTabs();
      navHistory.length=0;
      lastNavPosition=null;
      updateNavHistoryUI();
      SF.collab?.resetRoot();
      await workspace.setRoot(root,entries);
      SF.hdl?.activateWorkspace?.(root);
      SF.profile?.publish().catch(function () {});
      SF.git?.onWorkspaceChanged();
      loadTermTables();
      loadTermStyle();
      applyTermStyle();
      syncTermStyleControls();
      renderTerms();
      renderRegisters();
      hold();hold=null;
      document.dispatchEvent(new CustomEvent('sf:workspace-changed',{detail:{previous,root}}));
      if (SF.sessions) await SF.sessions.restore(root);
      SF.screens?.restore?.(root);
      if (!current.path && kbMap) openKnowledgeBase();
      SF.toast('工作区：' + displayPath(root));
      return true;
    } catch (err) {
      SF.toast('打开文件夹失败：' + (err && err.message ? err.message : err));
      return false;
    } finally {
      if (hold) hold();
    }
  }

  /* 电路仿真 / drawio 图表没有独立的入口按钮，统一从文件树右键新建实体文件再打开。 */
  var STARTER_FILES = {
    circuit: { label: '电路', ext: '.cir', name: 'untitled.cir', content: '' },
    drawio: { label: 'drawio 图表', ext: '.drawio', name: 'untitled.drawio', getContent: function () { return SF.drawio ? SF.drawio.BLANK : ''; } }
  };
  var newFilePending = null;
  var newFileSubmitting = false;

  function showNewFileError(message) {
    var box = document.getElementById('new-file-error');
    if (!box) return;
    box.textContent = message || '';
    box.classList.toggle('hidden', !message);
  }
  function withNewFileExtension(name, ext) {
    if (!ext) return name;
    var lowerName = name.toLowerCase();
    var lowerExt = ext.toLowerCase();
    if (lowerName.slice(-lowerExt.length) === lowerExt) return name;
    var dot = name.lastIndexOf('.');
    if (dot > 0) name = name.slice(0, dot);
    return name + ext;
  }
  function openNewFileDialog(opts) {
    opts = opts || {};
    var modal = document.getElementById('new-file-editor');
    if (!modal) return;
    newFilePending = opts;
    var titleEl = document.getElementById('new-file-title');
    if (titleEl) titleEl.textContent = opts.title || '新建文件';
    var nameEl = document.getElementById('new-file-name');
    var typeEl = document.getElementById('new-file-type');
    if (nameEl) nameEl.value = opts.name || '';
    if (typeEl) typeEl.value = opts.type || '';
    var loc = document.getElementById('new-file-location');
    if (loc) loc.textContent = '位置：' + displayPath(opts.dir || '');
    showNewFileError('');
    showRegModal('new-file-editor');
    if (nameEl) {
      setTimeout(function () {
        try { nameEl.focus(); nameEl.select(); } catch (err) {}
      }, 0);
    }
  }
  function closeNewFileDialog() {
    hideRegModal('new-file-editor');
    showNewFileError('');
    newFilePending = null;
  }
  function bindNewFileDialog() {
    var modal = document.getElementById('new-file-editor');
    if (!modal) return;
    var nameEl = document.getElementById('new-file-name');
    var typeEl = document.getElementById('new-file-type');
    var createBtn = document.getElementById('new-file-create');
    var cancelBtn = document.getElementById('new-file-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', closeNewFileDialog);
    if (createBtn) createBtn.addEventListener('click', function () { submitNewFileDialog(); });
    if (nameEl) nameEl.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); submitNewFileDialog(); }
    });
    if (typeEl) typeEl.addEventListener('change', function () {
      var ext = String(typeEl.value || '');
      if (!ext || !nameEl) return;
      var currentName = String(nameEl.value || '').trim();
      if (currentName) nameEl.value = withNewFileExtension(currentName, ext);
    });
  }
  async function submitNewFileDialog() {
    if (!newFilePending || newFileSubmitting) return;
    var job = newFilePending;
    var nameEl = document.getElementById('new-file-name');
    var typeEl = document.getElementById('new-file-type');
    var name = String(nameEl && nameEl.value || '').trim();
    var ext = typeEl ? String(typeEl.value || '') : '';
    if (!name) { showNewFileError('请输入文件名'); if (nameEl) nameEl.focus(); return; }
    if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) {
      showNewFileError('文件名包含非法字符（\\ / : * ? " < > |）');
      if (nameEl) nameEl.focus();
      return;
    }
    if (name === '.' || name === '..' || /\.$/.test(name)) {
      showNewFileError('文件名无效');
      if (nameEl) nameEl.focus();
      return;
    }
    if (ext) name = withNewFileExtension(name, ext);
    var createBtn = document.getElementById('new-file-create');
    newFileSubmitting = true;
    if (createBtn) createBtn.disabled = true;
    showNewFileError('');
    try {
      var createdPath;
      if (job.starter) {
        var spec = STARTER_FILES[job.starter];
        if (!spec) throw new Error('未知的新建类型');
        createdPath = await api.createDoc(job.dir, name);
        var content = spec.getContent ? spec.getContent() : spec.content;
        await api.writeTextFile(createdPath, content || '');
      } else {
        createdPath = await api.createDoc(job.dir, name);
      }
      await workspace.refresh();
      await workspace.reveal(createdPath);
      await openFile(createdPath);
      closeNewFileDialog();
      SF.toast('已创建 ' + SF.basename(createdPath));
    } catch (err) {
      var reason = String((err && err.message) || err || '未知错误');
      showNewFileError('新建失败：' + reason);
    } finally {
      newFileSubmitting = false;
      if (createBtn) createBtn.disabled = false;
    }
  }
  async function newFile(dirOverride) {
    if(typeof dirOverride!=='string'&&SF.remoteWorkspace?.primary())return SF.remoteWorkspace.create();
    if (!api.available) { SF.toast('请通过桌面端新建文件'); return; }
    var root = workspace.getRoot();
    if (!root) {
      await chooseFolder();
      root = workspace.getRoot();
      if (!root) return;
    }
    var dir = (typeof dirOverride === 'string' && dirOverride) || workspace.getActiveDir() || root;
    openNewFileDialog({ dir: dir, title: '新建文件' });
  }
  async function newStarterFile(kind, dirOverride) {
    var spec = STARTER_FILES[kind];
    if (!spec) return;
    if (!api.available) { SF.toast('请通过桌面端新建' + spec.label); return; }
    var root = workspace.getRoot();
    if (!root) {
      await chooseFolder();
      root = workspace.getRoot();
      if (!root) return;
    }
    var dir = (typeof dirOverride === 'string' && dirOverride) || workspace.getActiveDir() || root;
    openNewFileDialog({
      dir: dir,
      starter: kind,
      title: '新建' + spec.label,
      name: spec.name,
      type: spec.ext
    });
  }
  function newCircuit(dir) { return newStarterFile('circuit', dir); }
  function newDrawio(dir) { return newStarterFile('drawio', dir); }

  function readDroppedText(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('读取文件失败')); };
      reader.readAsText(file);
    });
  }
  async function createImportedDoc(dir, fileName, text) {
    var base = String(fileName || '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
    if (!base) base = 'untitled.md';
    if (!/\.(md|markdown|txt)$/i.test(base)) base += '.md';
    var dot = base.lastIndexOf('.');
    var stem = dot > 0 ? base.slice(0, dot) : base;
    var ext = dot > 0 ? base.slice(dot) : '.md';
    var attempt = base;
    for (var i = 0; i < 50; i++) {
      try {
        var path = await api.createDoc(dir, attempt);
        await api.writeDoc(path, text);
        return path;
      } catch (err) {
        var reason = String((err && err.message) || err || '');
        if (reason.indexOf('已存在') < 0 && reason.indexOf('exists') < 0) throw err;
        attempt = stem + ' (' + (i + 2) + ')' + ext;
      }
    }
    throw new Error('同名文件太多，无法自动命名');
  }
  var dropDepth = 0;
  function bindDropImport() {
    var overlay = document.getElementById('drop-overlay');
    if (!overlay) return;
    function hasFiles(event) {
      try {
        var types = event.dataTransfer && event.dataTransfer.types;
        return !!(types && Array.prototype.indexOf.call(types, 'Files') >= 0);
      } catch (err) { return false; }
    }
    const heading=overlay.querySelector('.drop-overlay-title'),hint=overlay.querySelector('.drop-overlay-hint');
    let dropMode;
    function showOverlay(event) {
      const editor=!!isEditorDropTarget(event.target);
      if(SF.remoteWorkspace?.acceptsDrop?.(event.target)){
        dropMode='remote';
        heading.textContent='松开以上传到远端';
        hint.textContent=SF.remoteWorkspace.dropHint(event.target);
      }else if (dropMode!==editor) {
        SF.remoteWorkspace?.clearDrop?.();
        dropMode=editor;
        heading.textContent=editor?'临时查看文件或插入图片':'松开以加入当前工作区';
        hint.textContent=editor?'关闭临时标签时可以选择添加到工程，图片会插入正文':'文件将复制到选中的文件夹，同名文件自动编号';
      }
      if (overlay.classList.contains('is-active'))return;
      overlay.classList.add('is-active');
      overlay.setAttribute('aria-hidden', 'false');
    }
    function hideOverlay() {
      SF.remoteWorkspace?.clearDrop?.();
      dropDepth = 0;
      overlay.classList.remove('is-active');
      overlay.setAttribute('aria-hidden', 'true');
    }
    document.addEventListener('dragenter', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dropDepth++;
      showOverlay(event);
    });
    document.addEventListener('dragover', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      try { event.dataTransfer.dropEffect = 'copy'; } catch (err) {}
      showOverlay(event);
    });
    document.addEventListener('dragleave', function (event) {
      if (!hasFiles(event)) return;
      dropDepth--;
      if (dropDepth <= 0) hideOverlay();
    });
    document.addEventListener('drop', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      hideOverlay();
      if(SF.remoteWorkspace?.acceptsDrop?.(event.target)){
        SF.remoteWorkspace.drop(event.dataTransfer,event.target);
        return;
      }
      var files = Array.prototype.slice.call((event.dataTransfer && event.dataTransfer.files) || []);
      if (!files.length) return;
      if (isEditorDropTarget(event.target)) {
        if (imageFiles(event.dataTransfer).length) return;
        openTempFiles(files);
        return;
      }
      importDroppedFiles(files);
    });
    document.addEventListener('paste', function (event) {
      var files = Array.prototype.slice.call((event.clipboardData && event.clipboardData.files) || []);
      if (!files.length) return;
      if (isEditorDropTarget(event.target)) return;
      event.preventDefault();
      if(SF.remoteWorkspace?.acceptsDrop?.(event.target)){SF.remoteWorkspace.drop(event.clipboardData,event.target);return;}
      importDroppedFiles(files);
    });
    window.addEventListener('blur', hideOverlay);
  }
  async function fileLooksText(file) {
    try {
      var head = await file.slice(0, 4096).arrayBuffer();
      var bytes = new Uint8Array(head);
      if (!bytes.length) return true;
      var nul = 0;
      var control = 0;
      for (var i = 0; i < bytes.length; i++) {
        if (bytes[i] === 0) nul++;
        else if (bytes[i] < 9 || (bytes[i] > 13 && bytes[i] < 32)) control++;
      }
      return nul === 0 && control < bytes.length * 0.02;
    } catch (err) {
      return false;
    }
  }
  async function openTempFiles(files) {
    if (workspaceChanging) return false;
    const scope=tabScopeSeq;
    if (!api.available) { SF.toast('浏览器演示模式无法预览临时文件，请用桌面端'); return; }
    if ((dirty || current.pendingSave) && !await flushBeforeLeave()) return false;
    var opened = 0;
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var name = String((file && file.name) || '未命名文件');
      var ext = SF.extname(name);
      var kind = 'code';
      var tab = {
        path: 'temp://' + (++tempSeq) + '/' + encodeURIComponent(name),
        fileName: name,
        title: name,
        kind: kind,
        md: '',
        savedMd: '',
        dirty: false,
        temp: true,
        file: file,
        blobUrl: ''
      };
      try {
        if(Object.hasOwn(REPORT_EXT,ext))tab.kind='html';
        else if (IMAGE_EXT[ext]) {
          tab.kind = 'image';
          tab.blobUrl = URL.createObjectURL(file);
        } else if (ext === 'pdf') {
          tab.kind = 'pdf';
          tab.blobUrl = URL.createObjectURL(file);
        } else if (ext === 'md' || ext === 'markdown' || ext === 'mdown') {
          var mdText = await file.text();
          tab.kind = 'md';
          tab.md = mdText;
          tab.savedMd = mdText;
          tab.title = titleFromMarkdown(mdText, name);
        } else if (await fileLooksText(file)) {
          var text = await file.text();
          tab.kind = 'code';
          tab.md = text;
          tab.savedMd = text;
        } else {
          tab.kind = 'binary';
        }
      } catch (err) {
        tab.kind = 'binary';
      }
      if (scope!==tabScopeSeq || workspaceChanging) {
        if (tab.blobUrl) URL.revokeObjectURL(tab.blobUrl);
        return false;
      }
      tabs.push(tab);
      opened++;
      revealEditor();
      await showTab(tab);
    }
    if (opened) {
      SF.toast(opened === 1
        ? '临时打开 ' + (files[0].name || '文件') + '；关闭时可加入工作区'
        : '临时打开 ' + opened + ' 个文件；关闭时可加入工作区');
    }
  }
  function isEditorDropTarget(node) {
    return !!(node && node.closest && (node.closest('#doc') || node.closest('#source')));
  }
  async function addTempTabToWorkspace(tab,contentOverride) {
    if (!tab?.file || !tab.temp || tab.importing) return '';
    if (!api.available) { SF.toast('浏览器演示模式无法写入工作区'); return ''; }
    if (!workspace.getRoot()) await chooseFolder();
    const root=workspace.getRoot();
    if (!root || !tabs.includes(tab) || tab.importing || !tab.temp) return '';
    const dir=workspace.getActiveDir()||root;
    const scope=tabScopeSeq, duringSwitch=workspaceChanging;
    const editable=tab.kind==='md'||tab.kind==='code';
    const textNow=()=>tab.path!==current.path ? String(tab.md??'') :
      (tab.kind==='code'?codeSource.value:markdownNow());
    const text=editable?String(contentOverride??textNow()):'';
    // If no edit has occurred, preserve the original BOM and newline bytes.
    const file=!editable||(!tab.dirty && text===tab.savedMd) ? tab.file : new Blob([text]);
    const valid=final=>scope===tabScopeSeq && workspace.getRoot()===root &&
      (duringSwitch||!workspaceChanging) && tabs.includes(tab) && tab.temp &&
      (!final||!editable||textNow()===text);
    tab.importing=true;
    try {
      const path=await SF.fileImport.copy({dir,file,name:tab.fileName||tab.title||'imported-file',valid});
      if (valid(false)) {
        try {await workspace.refresh();} catch {}
      }
      if (valid(false) && current.path===tab.path) {
        try {await workspace.reveal(path);} catch {}
      }
      if (!valid(true)) {
        SF.toast('已添加副本，临时文档有新变化，已保留标签');
        return '';
      }
      return path;
    } catch(error) {
      if (error?.name!=='AbortError')throw error;
      SF.toast(error.message);
      return '';
    } finally { delete tab.importing; }
  }
  var pendingImportPrompt=false;
  function askTempImport(tab) {
    if (tab.importing || pendingImportPrompt) return Promise.resolve('cancel');
    if (tab.atlas && !tab.dirty && !tab.edited && tab.md===tab.savedMd) return Promise.resolve('skip');
    if (autoAddTemp()) return Promise.resolve('add');
    return new Promise(function (resolve) {
      var modal = document.getElementById('temp-import-editor');
      var textEl = document.getElementById('temp-import-text');
      var noask = document.getElementById('temp-import-noask');
      var cancelBtn = document.getElementById('temp-import-cancel');
      var skipBtn = document.getElementById('temp-import-skip');
      var addBtn = document.getElementById('temp-import-add');
      if (!modal || !textEl || !noask || !cancelBtn || !skipBtn || !addBtn) {
        resolve(window.confirm('将“' + (tab.fileName || tab.title || '文件') + '”添加到工作区？') ? 'add' : 'skip');
        return;
      }
      textEl.textContent = '将“' + (tab.fileName || tab.title || '文件') + '”添加到工作区？不添加时临时标签会关闭，未保存的修改将丢弃。';
      pendingImportPrompt=true;
      noask.checked = false;
      var finished = false;
      function finish(action) {
        if (finished) return;
        finished = true;
        if (action === 'add' && noask.checked) store(AUTO_ADD_TEMP_KEY, '1');
        pendingImportPrompt=false;
        hideRegModal('temp-import-editor');
        resolve(action);
      }
      cancelBtn.onclick = function () { finish('cancel'); };
      skipBtn.onclick = function () { finish('skip'); };
      addBtn.onclick = function () { finish('add'); };
      modal.onclick = function (event) { if (event.target === modal) finish('cancel'); };
      showRegModal('temp-import-editor');
      cancelBtn.focus();
    });
  }
  async function importDroppedFiles(files) {
    if (!api.available) { SF.toast('浏览器演示模式无法导入文件，请用桌面端'); return; }
    if (!workspace.getRoot())await chooseFolder();
    const root=workspace.getRoot();
    if (!root || workspaceChanging)return;
    const dir=workspace.getActiveDir()||root;
    const scope=tabScopeSeq, owner=current, edit=current.edit, open=openProgressSeq;
    const valid=()=>!workspaceChanging && workspace.getRoot()===root && scope===tabScopeSeq;
    const here=()=>valid() && owner===current && edit===current.edit && open===openProgressSeq;
    const imported=[],failed=[];
    let reason='';
    for (let i=0;i<files.length;i++) {
      const file=files[i];
      const name=String(file?.name||'未命名文件');
      try {
        const path=await SF.fileImport.copy({dir,name,file,number:i+1,total:files.length,valid});
        imported.push(path);
      } catch(error) {
        if (error?.name==='AbortError') {reason=error.message;break;}
        failed.push(name+'：'+(error?.message||error));
      }
    }
    if (imported.length && valid()) {
      try {await workspace.refresh();} catch {}
      if (!reason && here()) {
        try {await workspace.reveal(imported[0]);} catch {}
        if (here() && ['md','code','pdf','image','html'].includes(kindOf(imported[0]))) {
          try {await openFile(imported[0]);}
          catch(error) {SF.toast('文件已导入，打开失败：'+(error?.message||error));return;}
        }
      }
    }
    const messages=[];
    if (reason)messages.push(reason);
    if (imported.length)messages.push(imported.length===1?'已导入 '+SF.basename(imported[0]):'已导入 '+imported.length+' 个文件');
    if (failed.length)messages.push('部分未导入：'+failed.slice(0,3).join('；'));
    if (messages.length)SF.toast(messages.join('\n'));
  }

  async function saveNow(force) {
    if (current.imageChange && !await finishImageChanges(current)) return false;
    if (current.kind === 'drawio') {
      if (SF.drawio) await SF.drawio.flush();
      return;
    }
    if (current.kind === 'circuit') {
      if (SF.circuitLab) await SF.circuitLab.save();
      return;
    }
    if (!isEditable() && !isCodeDoc()) return;
    if (!current.path || !api.available) {
      dirty = false;
      setStatus(api.available ? '就绪' : '演示模式', false);
      return;
    }
    if (current.temp) {
      var tempOwner = current;
      var tempEdit = current.edit;
      var tempTab = findTab(current.path);
      var tempMd = isCodeDoc() ? codeSource.value : markdownNow();
      if (tempTab) { tempTab.md = tempMd; tempTab.dirty = dirty; }
      var importedPath;
      try {
        importedPath = await addTempTabToWorkspace(tempTab, tempMd);
      } catch (err) {
        SF.toast('添加到工作区失败：' + (err && err.message ? err.message : err));
        return;
      }
      if (!importedPath || current !== tempOwner || tempEdit !== current.edit) return false;
      current.path = importedPath;
      current.dir = SF.dirname(importedPath);
      current.savedMd = tempMd;
      current.temp = false;
      current.file = null;
      current.fileName = '';
      if (tempTab) {
        tempTab.path = importedPath;
        tempTab.temp = false;
        tempTab.file = null;
        tempTab.fileName = '';
        tempTab.savedMd = tempMd;
        tempTab.dirty = false;
        tempTab.title = tempTab.kind === 'code' ? SF.basename(importedPath) : titleFromMarkdown(tempMd, importedPath);
        current.title = tempTab.title;
        if (tempTab.blobUrl) { try { URL.revokeObjectURL(tempTab.blobUrl); } catch (e) {} tempTab.blobUrl = ''; }
      }
      dirty = false;
      docTitle.textContent = current.title;
      docPath.textContent = displayPath(importedPath);
      docPath.title = cleanPath(importedPath);
      setCurrentDocTitle();
      SF.sessions?.opened(findTab(importedPath));
      if (!isCodeDoc()) refreshKbAfterSave(importedPath, tempMd);
      setStatus('已保存', false);
      renderTabs();
      return true;
    }
    var owner = current;
    if (owner.recovered && !force) return false;
    if (owner.pendingSave) {
      var ok = await owner.pendingSave;
      if (!ok || current !== owner || !dirty) return ok;
      return saveNow(force);
    }
    // A late write may advance the disk baseline, but must never acknowledge a newer edit.
    var version = owner.edit;
    var code = isCodeDoc();
    var md = code ? codeSource.value : markdownNow();
    owner.md = md;
    ++writeSerial;
    owner.pendingSave = writeSnapshot(owner, version, code, md, force);
    try { return await owner.pendingSave; }
    finally { owner.pendingSave = null; }
  }

  async function writeSnapshot(owner, version, code, md, force) {
    var path = owner.path;
    var tab = findTab(path);
    try {
      if (force || md !== owner.savedMd) {
        if (owner.remote) {
          if (!SF.remote || !SF.remote.saveDoc) throw new Error('远端保存模块未就绪');
          setStatus('保存到远端…', false);
          // Ctrl+S and leaving a tab must still check the remote revision.
          var remoteSaved = await SF.remote.saveDoc(owner.remote, md, { force: false, previous: owner.savedMd });
          if (remoteSaved && remoteSaved.cancelled) {
            if (current === owner) setStatus('未保存：远端已变化', true);
            return false;
          }
          var written = remoteSaved && remoteSaved.written;
          if (written) {
            owner.remote.mtime = written.mtime;
            owner.remote.size = written.size;
          }
        } else {
          setStatus('保存中…', false);
          try {
            await api.writeDoc(path, md, owner.savedMd);
          } catch (err) {
            if (String(err).indexOf('DW_EDIT_CONFLICT') === -1) throw err;
            if (current !== owner) return false;
            setStatus('磁盘版本已变化 · Ctrl+S 处理', true);
            if (!force || owner.edit !== version ||
                !window.confirm('「' + SF.basename(path) + '」在磁盘上已被更改或删除。\n\n确定先将现有文件备份到同目录，再保存当前编辑？取消将保留编辑器和磁盘的各自内容。')) {
              if (SF.localDrafts) await SF.localDrafts.flush();
              return false;
            }
            var copy = await api.writeDoc(path, md, owner.savedMd, true);
            if (copy) SF.toast('外部版本已备份为 ' + copy);
          }
        }
      }
      owner.savedMd = md;
      if (tab) tab.savedMd = md;
      if (current !== owner || owner.path !== path) return false;
      if (version !== owner.edit) {
        setStatus('未保存…', true);
        scheduleSave();
        return true;
      }
      owner.recovered = false;
      if (tab) {
        tab.md = md;
        tab.recovered = false;
      }
      if (!code) {
        var title = titleFromMarkdown(md, owner.remote ? owner.remote.path : path);
        if (title && title !== owner.title) {
          owner.title = title;
          docTitle.textContent = title;
        }
      }
      if (tab) tab.title = owner.title;
      markSaved();
      if(code&&owner.remote){
        SF.hdlWorkflow?.saved(owner.remote.path);SF.hdlDesign?.dirty?.();
        document.dispatchEvent(new CustomEvent('sf:source-committed',{detail:{path}}));
      }
      if (code && !owner.remote) document.dispatchEvent(new CustomEvent('sf:source-saved',{detail:{path}}));
      if (!code) document.dispatchEvent(new CustomEvent('sf:markdown-saved',{detail:{path}}));
      if (SF.localDrafts && !owner.remote) SF.localDrafts.remove(owner);
      if (!code && !owner.remote) {
        refreshKbAfterSave(path, md);
        if (SF.collab) SF.collab.touchDocMeta(path).then(function (meta) {
          if (current !== owner || current.path !== path) return;
          owner.docMeta = meta;
          renderDocMeta(meta);
        }).catch(function () {});
      }
      renderTabs();
      return true;
    } catch (err) {
      if (current === owner) {
        setStatus('保存失败 · 保留编辑内容', true);
        if (SF.localDrafts) await SF.localDrafts.flush();
      }
      SF.toast((owner.remote ? '保存到远端失败：' : '保存失败：') + (err && err.message ? err.message : err));
      return false;
    }
  }

  function engineeringDirty(path,value) {
    if (current.path!==path || !['drawio','circuit'].includes(current.kind)) return;
    const tab=findTab(path);
    dirty=!!value;
    if (tab) tab.dirty=dirty;
    tabsEl.querySelector('.tab.active')?.classList.toggle('dirty',dirty);
    setStatus(dirty?'未保存…':'已保存',dirty);
    setCurrentDocTitle();
  }
  function releaseEngineeringEditor() {
    if (current.kind==='drawio') return SF.drawio?.dispose?.()!==false;
    if (current.kind==='circuit') return SF.circuitLab?.dispose?.()!==false;
    return true;
  }
  async function flushBeforeLeave() {
    var owner = current;
    if (owner.imageChange && !await finishImageChanges(owner)) return false;
    if (owner.kind==='drawio' && SF.drawio) return await SF.drawio.flush() && owner===current;
    if (owner.kind==='circuit' && SF.circuitLab) return await SF.circuitLab.save(true) && owner===current;
    if (!owner.path || owner.temp || (owner.kind !== 'md' && owner.kind !== 'code')) return true;
    if (owner.recovered && dirty && !window.confirm('保存恢复的草稿后继续？取消将留在当前文档。')) return false;
    if (owner.pendingSave && !await owner.pendingSave) return false;
    while (current === owner && dirty) {
      if (!await saveNow(true)) return false;
    }
    return current === owner;
  }

  function renderDocMeta(meta) {
    kbMap?.refreshAuthor?.(current.path,meta);
    if (!docAuthor) return;
    if (!meta || !meta.createdBy) { docAuthor.innerHTML = ''; docAuthor.removeAttribute('title'); return; }
    var created = meta.createdBy || {};
    var last = meta.lastEditor || created;
    var who = window.SF.profile ? window.SF.profile.avatarHtml(created) : '';
    var label = '创建：' + (created.name || '未标注');
    if (last && last.name && last.name !== created.name) {
      who += window.SF.profile ? window.SF.profile.avatarHtml(last) : '';
      label += ' · 最近编辑：' + last.name;
    }
    docAuthor.innerHTML = who + '<span>' + label + '</span>';
    docAuthor.title = label;
  }
  function saveAnnotations() {
    if (!isEditable() || current.temp || current.remote) return;
    // Ignore a late tab switch before the new owner's annotation read returned.
    if (current.annotationSnapshot==null) return;
    var list = annotations.getList();
    const snapshot=JSON.stringify(list);
    if (current.annotationSnapshot===snapshot) return;
    current.annotationSnapshot=snapshot;
    if (window.SF.collab) {
      try { window.SF.collab.saveAnnotations(current.path, list); } catch (e) {}
      return;
    }
    try {
      localStorage.setItem(annKey(current.path), JSON.stringify(list));
    } catch (e) {}
  }
  function annKey(path) { return 'sf-desk-annotations-v1:' + (path || 'demo'); }
  function loadLegacyAnnotations(path) {
    try {
      var raw = localStorage.getItem(annKey(path));
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) { return []; }
  }
  function loadAnnotations() { return loadLegacyAnnotations(current.path); }
  async function loadAnnotationsFor(path) {
    if (window.SF.collab) {
      try { return await window.SF.collab.loadAnnotations(path); } catch (e) {}
    }
    return loadLegacyAnnotations(path);
  }

  /* ---------- glossary (terms) ---------- */
  function termTablesKey() {
    var root = cleanPath(workspace ? workspace.getRoot() : '');
    return 'sf-desk-term-tables-v1:' + (root || 'default');
  }
  function legacyTermKey() {
    var root = cleanPath(workspace ? workspace.getRoot() : '');
    return 'sf-desk-terms-v1:' + (root || 'default');
  }
  function newTermId() {
    return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function hasCjk(value) { return /[\u3400-\u9fff\uf900-\ufaff]/.test(String(value || '')); }
  function normalizeTerm(raw) {
    raw = raw || {};
    var zh = String(raw.zh || raw.cn || raw.chinese || '').trim();
    var en = String(raw.en || raw.english || '').trim();
    var legacy = String(raw.term || raw.name || '').trim();
    if (!zh && !en && legacy) {
      if (hasCjk(legacy)) zh = legacy;
      else en = legacy;
    }
    var aliases = raw.aliases;
    if (typeof aliases === 'string') aliases = aliases.split(/[,，;；、\n]/);
    if (!Array.isArray(aliases)) aliases = [];
    var seen = Object.create(null);
    aliases = aliases.map(function (value) {
      return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    }).filter(function (value) {
      if (!value) return false;
      var key = value.toLowerCase();
      if (key === zh.toLowerCase() || key === en.toLowerCase() || seen[key]) return false;
      seen[key] = true;
      return true;
    });
    return {
      id: raw.id || newTermId(),
      zh: zh,
      en: en,
      aliases: aliases,
      def: String(raw.def || raw.definition || raw.description || raw.desc || '').trim(),
      category: String(raw.category || raw.cat || raw.type || '').trim(),
      source: String(raw.source || raw.src || raw.reference || '').trim(),
      path: raw.path || '',
      quote: raw.quote || '',
      created: raw.created || Date.now()
    };
  }
  function termHasName(term) {
    return !!(term && (term.zh || term.en || (term.aliases && term.aliases.length)));
  }
  function termDisplay(term) {
    if (!term) return '';
    var zh = String(term.zh || '').trim();
    var en = String(term.en || '').trim();
    if (termStyle.display === 'zh') return zh || en;
    if (termStyle.display === 'en') return en || zh;
    if (zh && en) return zh + '（' + en + '）';
    return zh || en;
  }
  function termTitle(term) {
    var lines = [termDisplay(term)];
    if (term.def) lines.push(term.def);
    if (term.category) lines.push('分类：' + term.category);
    if (term.source) lines.push('来源：' + term.source);
    return lines.filter(Boolean).join('\n');
  }
  function termCompact(value) {
    return String(value || '')
      .replace(/[（）()\[\]【】\s]/g, '')
      .toLowerCase();
  }
  function termInlineAlt(term, matched) {
    if (!term || termStyle.display !== 'both') return '';
    var zh = String(term.zh || '').trim();
    var en = String(term.en || '').trim();
    if (!zh || !en || termCompact(zh) === termCompact(en)) return '';
    var isCjk = /[\u3400-\u9fff\uf900-\ufaff]/.test(matched);
    return isCjk ? '（' + en + '）' : '（' + zh + '）';
  }
  function termAltAlreadyAround(text, start, end, alt) {
    var key = termCompact(alt);
    if (!key) return false;
    var tail = termCompact(text.slice(end, end + alt.length + 8));
    if (tail.indexOf(key) === 0) return true;
    var head = termCompact(text.slice(Math.max(0, start - alt.length - 8), start));
    return head.slice(-key.length) === key;
  }
  function activeTermTable() {
    for (var i = 0; i < termTables.length; i++) {
      if (termTables[i].id === activeTermTableId) return termTables[i];
    }
    return termTables[0] || null;
  }
  function syncActiveTerms() {
    var table = activeTermTable();
    terms = table ? table.terms : [];
  }
  function loadTermTables() {
    termTables = [];
    activeTermTableId = '';
    var parsed = null;
    try { parsed = JSON.parse(read(termTablesKey()) || 'null'); } catch (e) {}
    if (parsed && Array.isArray(parsed.tables)) {
      parsed.tables.forEach(function (table) {
        if (!table) return;
        termTables.push({
          id: table.id || newTermId(),
          name: String(table.name || '术语表').trim() || '术语表',
          terms: Array.isArray(table.terms) ? table.terms.map(normalizeTerm) : []
        });
      });
      activeTermTableId = String(parsed.activeId || '');
    }
    if (!termTables.length) {
      var legacy = [];
      try { legacy = JSON.parse(read(legacyTermKey()) || '[]'); } catch (e) {}
      termTables.push({
        id: 'default',
        name: '默认术语表',
        terms: Array.isArray(legacy) ? legacy.map(normalizeTerm) : []
      });
      activeTermTableId = 'default';
    }
    var found = false;
    termTables.forEach(function (table) {
      if (table.id === activeTermTableId) found = true;
    });
    if (!found) activeTermTableId = termTables[0].id;
    syncActiveTerms();
    invalidateTermNeedles();
    saveTermTables();
  }
  function saveTermTables() {
    store(termTablesKey(), JSON.stringify({ activeId: activeTermTableId, tables: termTables }));
  }
  function invalidateTermNeedles() { termNeedleCache = null; }
  function renderTermTableSelect() {
    var select = document.getElementById('term-table-select');
    if (!select) return;
    select.innerHTML = '';
    termTables.forEach(function (table) {
      var option = document.createElement('option');
      option.value = table.id;
      option.textContent = table.name + ' · ' + table.terms.length + ' 条';
      select.appendChild(option);
    });
    select.value = activeTermTableId;
  }
  function setActiveTermTable(id) {
    var found = false;
    termTables.forEach(function (table) { if (table.id === id) found = true; });
    if (!found) return;
    activeTermTableId = id;
    syncActiveTerms();
    invalidateTermNeedles();
    saveTermTables();
    renderTermTableSelect();
    renderTerms();
    refreshTermHighlights();
  }
  function uniqueTableName(base, exceptId) {
    var name = String(base || '术语表').trim() || '术语表';
    var taken = Object.create(null);
    termTables.forEach(function (table) {
      if (table.id !== exceptId) taken[table.name] = true;
    });
    if (!taken[name]) return name;
    var n = 2;
    while (taken[name + ' ' + n]) n += 1;
    return name + ' ' + n;
  }
  function addTermTable(name, tableTerms) {
    captureAppUndo('新建术语表');
    var table = {
      id: newTermId(),
      name: uniqueTableName(name),
      terms: (tableTerms || []).map(normalizeTerm).filter(termHasName)
    };
    termTables.push(table);
    activeTermTableId = table.id;
    syncActiveTerms();
    invalidateTermNeedles();
    saveTermTables();
    renderTermTableSelect();
    renderTerms();
    refreshTermHighlights();
    return table;
  }
  function promptTermTableName(message, value) {
    var name = window.prompt(message, value || '');
    if (name === null) return null;
    name = name.trim();
    return name || null;
  }
  function newTermTable() {
    var name = promptTermTableName('新建术语表名称', '术语表 ' + (termTables.length + 1));
    if (!name) return;
    addTermTable(name, []);
    SF.toast('已新建「' + name + '」');
  }
  function renameTermTable() {
    var table = activeTermTable();
    if (!table) return;
    var name = promptTermTableName('重命名术语表', table.name);
    if (!name || name === table.name) return;
    captureAppUndo('重命名术语表');
    table.name = uniqueTableName(name, table.id);
    saveTermTables();
    renderTermTableSelect();
    SF.toast('已重命名为「' + table.name + '」');
  }
  function duplicateTermTable() {
    var table = activeTermTable();
    if (!table) return;
    var copy = addTermTable(table.name + ' 副本', table.terms);
    SF.toast('已复制为「' + copy.name + '」');
  }
  function deleteTermTable() {
    var table = activeTermTable();
    if (!table) return;
    if (termTables.length === 1) { SF.toast('至少保留一个术语表'); return; }
    if (!window.confirm('删除术语表「' + table.name + '」（' + table.terms.length + ' 条）？')) return;
    captureAppUndo('删除术语表');
    termTables = termTables.filter(function (item) { return item.id !== table.id; });
    activeTermTableId = termTables[0].id;
    syncActiveTerms();
    invalidateTermNeedles();
    saveTermTables();
    renderTermTableSelect();
    renderTerms();
    refreshTermHighlights();
    SF.toast('已删除「' + table.name + '」');
  }
  function termMergeKey(term) {
    return (String(term.zh || '').trim() + '|' + String(term.en || '').trim()).toLowerCase() ||
      (term.aliases && term.aliases.length ? term.aliases[0].toLowerCase() : '') ||
      String(term.def || '').toLowerCase();
  }
  function mergeTermList(target, incoming) {
    var added = 0, updated = 0;
    var index = Object.create(null);
    target.forEach(function (term, i) { index[termMergeKey(term)] = i; });
    incoming.forEach(function (term) {
      var key = termMergeKey(term);
      var at = index[key];
      if (at == null) {
        target.push(term);
        index[key] = target.length - 1;
        added += 1;
        return;
      }
      var current = target[at];
      var changed = false;
      ['zh', 'en', 'def', 'category', 'source'].forEach(function (field) {
        if (term[field] && term[field] !== current[field]) {
          current[field] = term[field];
          changed = true;
        }
      });
      if (term.aliases && term.aliases.length) {
        var merged = current.aliases.slice();
        term.aliases.forEach(function (alias) {
          if (merged.indexOf(alias) < 0) { merged.push(alias); changed = true; }
        });
        current.aliases = merged;
      }
      if (!current.path && term.path) { current.path = term.path; changed = true; }
      if (!current.quote && term.quote) { current.quote = term.quote; changed = true; }
      if (changed) updated += 1;
    });
    return { added: added, updated: updated };
  }
  function splitCsvRows(text) {
    var rows = [], row = [], field = '', quoted = false;
    var source = String(text || '');
    for (var i = 0; i < source.length; i++) {
      var ch = source.charAt(i);
      if (quoted) {
        if (ch === '"') {
          if (source.charAt(i + 1) === '"') { field += '"'; i += 1; }
          else quoted = false;
        } else {
          field += ch;
        }
        continue;
      }
      if (ch === '"') { quoted = true; }
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (ch !== '\r') { field += ch; }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (cells) {
      return cells.some(function (cell) { return String(cell == null ? '' : cell).trim() !== ''; });
    });
  }
  function splitMarkdownRow(line) {
    var text = String(line || '').trim();
    if (text.charAt(0) === '|') text = text.slice(1);
    if (text.charAt(text.length - 1) === '|') text = text.slice(0, -1);
    var cells = [], value = '', escaped = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (escaped) { value += ch; escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '|') { cells.push(value.trim()); value = ''; continue; }
      value += ch;
    }
    cells.push(value.trim());
    return cells;
  }
  function isSeparatorRow(cells) {
    return cells.length > 0 && cells.every(function (cell) {
      return /^:?-{2,}:?$/.test(String(cell || '').replace(/\s+/g, ''));
    });
  }
  function termHeaderKey(cell) {
    return String(cell || '').trim().toLowerCase().replace(/[\s_\-()（）/]/g, '');
  }
  function isTermHeader(cells) {
    var known = {
      '中文名': 1, '中文': 1, '中文术语': 1, '术语名': 1, '词条': 1,
      'zh': 1, 'cn': 1, 'chinese': 1,
      '英文名': 1, '英文': 1, 'english': 1, 'englishname': 1, 'en': 1, 'eng': 1,
      '术语': 1, 'term': 1, 'glossary': 1, 'name': 1,
      '别名': 1, '缩写': 1, '同义词': 1, 'alias': 1, 'aliases': 1, 'abbr': 1, 'abbreviation': 1,
      '释义': 1, '定义': 1, '说明': 1, '描述': 1, 'definition': 1, 'def': 1, 'desc': 1,
      'description': 1,
      '分类': 1, '类别': 1, '类型': 1, 'category': 1, 'type': 1,
      '来源': 1, '出处': 1, 'source': 1
    };
    var hits = 0;
    cells.forEach(function (cell) { if (known[termHeaderKey(cell)]) hits += 1; });
    return hits >= Math.min(2, cells.length);
  }
  function termColumnMap(header) {
    var map = { zh: -1, en: -1, aliases: -1, def: -1, category: -1, source: -1, generic: -1 };
    header.forEach(function (cell, index) {
      var key = termHeaderKey(cell);
      if (key === '中文名' || key === '中文' || key === '中文术语' || key === '术语名' || key === '词条' ||
        key === 'zh' || key === 'cn' || key === 'chinese') map.zh = index;
      else if (key === '英文名' || key === '英文' || key === 'english' || key === 'englishname' ||
        key === 'en' || key === 'eng') map.en = index;
      else if (key === '别名' || key === '缩写' || key === '同义词' || key === 'alias' || key === 'aliases' || key === 'abbr' || key === 'abbreviation') map.aliases = index;
      else if (key === '释义' || key === '定义' || key === '说明' || key === '描述' || key === 'definition' || key === 'def' || key === 'desc' || key === 'description') map.def = index;
      else if (key === '分类' || key === '类别' || key === '类型' || key === 'category' || key === 'type') map.category = index;
      else if (key === '来源' || key === '出处' || key === 'source') map.source = index;
      else if (key === '术语' || key === 'term' || key === 'glossary' || key === 'name') map.generic = index;
      else if (map.zh < 0 && hasCjk(cell)) map.zh = index;
      else if (map.en < 0) map.en = index;
    });
    return map;
  }
  function rowsToTerms(rows, useHeader) {
    if (!rows.length) return [];
    var header = useHeader ? rows[0] : null;
    var data = useHeader ? rows.slice(1) : rows;
    var map = header ? termColumnMap(header) : null;
    var out = [];
    data.forEach(function (cells) {
      if (!cells || !cells.length) return;
      var zh = '', en = '', aliases = '', def = '', category = '', source = '';
      if (map && (map.zh >= 0 || map.en >= 0 || map.generic >= 0 || map.def >= 0 || map.aliases >= 0)) {
        zh = map.zh >= 0 ? cells[map.zh] || '' : '';
        en = map.en >= 0 ? cells[map.en] || '' : '';
        aliases = map.aliases >= 0 ? cells[map.aliases] || '' : '';
        def = map.def >= 0 ? cells[map.def] || '' : '';
        category = map.category >= 0 ? cells[map.category] || '' : '';
        source = map.source >= 0 ? cells[map.source] || '' : '';
        if (map.generic >= 0 && !zh && !en) {
          var generic = String(cells[map.generic] || '').trim();
          if (hasCjk(generic)) zh = generic; else en = generic;
        }
        if (map.generic >= 0 && zh && !en && map.en < 0 && !hasCjk(zh)) {
          en = zh;
          zh = '';
        }
      } else {
        var list = cells.map(function (cell) { return String(cell == null ? '' : cell).trim(); });
        if (list.length <= 2) {
          zh = list[0] || '';
          def = list[1] || '';
        } else {
          zh = list[0] || '';
          en = list[1] || '';
          aliases = list[2] || '';
          def = list[3] || '';
          category = list[4] || '';
          source = list[5] || '';
          if (!hasCjk(zh) && hasCjk(en)) { var swap = zh; zh = en; en = swap; }
        }
      }
      var term = normalizeTerm({
        zh: zh, en: en, aliases: aliases, def: def, category: category, source: source
      });
      if (termHasName(term)) out.push(term);
    });
    return out;
  }
  function parseTermJson(text) {
    var parsed = JSON.parse(text);
    var list = [];
    var name = '';
    if (Array.isArray(parsed)) list = parsed;
    else if (parsed && typeof parsed === 'object') {
      name = String(parsed.name || parsed.table || parsed.title || '').trim();
      if (Array.isArray(parsed.terms)) list = parsed.terms;
      else if (Array.isArray(parsed.glossary)) list = parsed.glossary;
      else if (Array.isArray(parsed.entries)) list = parsed.entries;
    }
    return { name: name, terms: list.map(normalizeTerm).filter(termHasName) };
  }
  function parseTermImport(text, filename) {
    var trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!trimmed) return { name: '', terms: [] };
    var ext = SF.extname(filename || '');
    if (ext === 'json' || trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
      return parseTermJson(trimmed);
    }
    var lines = trimmed.split(/\r?\n/);
    var mdRows = [];
    lines.forEach(function (line) {
      if (/^\s*\|.*\|\s*$/.test(line)) mdRows.push(splitMarkdownRow(line));
    });
    if (mdRows.length >= 2) {
      var header = mdRows[0];
      var body = mdRows.slice(1).filter(function (cells) { return !isSeparatorRow(cells); });
      var useHeader = isTermHeader(header);
      return {
        name: '',
        terms: rowsToTerms(useHeader ? [header].concat(body) : body, useHeader)
      };
    }
    var csvRows = splitCsvRows(trimmed);
    if (!csvRows.length) return { name: '', terms: [] };
    return { name: '', terms: rowsToTerms(csvRows, isTermHeader(csvRows[0])) };
  }
  function applyTermImport(text, filename) {
    var parsed;
    try { parsed = parseTermImport(text, filename); }
    catch (e) { SF.toast('导入失败：' + (e && e.message ? e.message : e)); return; }
    if (!parsed.terms.length) { SF.toast('未在文件中识别到术语条目'); return; }
    var name = String(parsed.name || '').trim() ||
      String(filename || '').replace(/\.[^.]+$/, '').trim() || '导入术语表';
    var existing = null;
    termTables.forEach(function (table) { if (table.name === name) existing = table; });
    if (existing) {
      var stats = mergeTermList(existing.terms, parsed.terms);
      activeTermTableId = existing.id;
      syncActiveTerms();
      invalidateTermNeedles();
      saveTermTables();
      renderTermTableSelect();
      renderTerms();
      refreshTermHighlights();
      SF.toast('已合并到「' + name + '」：新增 ' + stats.added + ' 条，更新 ' + stats.updated + ' 条');
    } else {
      var table = addTermTable(name, parsed.terms);
      SF.toast('已导入术语表「' + table.name + '」：' + table.terms.length + ' 条');
    }
    revealPanel('terms');
  }
  function importTermFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () { applyTermImport(String(reader.result || ''), file.name); };
    reader.onerror = function () { SF.toast('读取文件失败'); };
    reader.readAsText(file, 'utf-8');
  }
  function deleteTerm(term) {
    if (!term) return;
    captureAppUndo('删除术语');
    var table = activeTermTable();
    if (table) table.terms = table.terms.filter(function (t) { return t.id !== term.id; });
    terms = terms.filter(function (t) { return t.id !== term.id; });
    invalidateTermNeedles();
    saveTermTables();
    renderTermTableSelect();
    renderTerms();
    refreshTermHighlights();
    SF.toast('已删除术语');
  }
  function renderTerms() {
    var listEl = document.getElementById('term-list');
    var emptyEl = document.getElementById('terms-empty');
    var countEl = document.getElementById('term-count');
    if (!listEl) return;
    renderTermTableSelect();
    listEl.innerHTML = '';
    if (countEl) countEl.textContent = String(terms.length);
    var query = termFilter.trim().toLowerCase();
    var visible = terms.filter(function (term) {
      if (!query) return true;
      var haystack = [term.zh, term.en, term.def, term.category, term.source]
        .concat(term.aliases || []).join(' ').toLowerCase();
      return haystack.indexOf(query) >= 0;
    }).sort(function (a, b) {
      return termDisplay(a).localeCompare(termDisplay(b), 'zh');
    });
    if (emptyEl) {
      emptyEl.style.display = visible.length ? 'none' : 'block';
      emptyEl.textContent = terms.length ? '没有匹配的术语' : '当前术语表为空，可新增或导入';
    }
    visible.forEach(function (term) {
      var li = document.createElement('li');
      li.className = 'term-item';
      li.setAttribute('data-term-id', term.id);
      var name = document.createElement('div');
      name.className = 'term-name';
      name.textContent = termDisplay(term);
      li.appendChild(name);
      var meta = document.createElement('div');
      meta.className = 'term-meta';
      if (term.category) {
        var cat = document.createElement('span');
        cat.className = 'term-cat';
        cat.textContent = term.category;
        meta.appendChild(cat);
      }
      var use = document.createElement('span');
      use.className = 'term-use';
      use.textContent = '正文 ' + (termUsage[term.id] || 0) + ' 处';
      meta.appendChild(use);
      li.appendChild(meta);
      if (term.aliases && term.aliases.length) {
        var alias = document.createElement('div');
        alias.className = 'term-alias';
        alias.textContent = '别名：' + term.aliases.join('、');
        li.appendChild(alias);
      }
      if (term.def) {
        var def = document.createElement('div');
        def.className = 'term-def';
        def.textContent = term.def;
        li.appendChild(def);
      }
      if (term.source) {
        var src = document.createElement('div');
        src.className = 'term-src';
        src.textContent = '来源：' + term.source;
        src.title = term.source;
        li.appendChild(src);
      }
      if (term.quote) {
        var origin = document.createElement('div');
        origin.className = 'term-src';
        origin.textContent = '出处：' + term.quote;
        origin.title = term.quote;
        li.appendChild(origin);
      }
      var actions = document.createElement('div');
      actions.className = 'term-actions';
      var edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'term-act';
      edit.textContent = '✎';
      edit.title = '编辑该术语';
      edit.addEventListener('click', function (event) {
        event.stopPropagation();
        editTerm(term);
      });
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'term-act';
      del.textContent = '×';
      del.title = '删除该术语';
      del.addEventListener('click', function (event) {
        event.stopPropagation();
        deleteTerm(term);
      });
      actions.appendChild(edit);
      actions.appendChild(del);
      li.appendChild(actions);
      li.addEventListener('click', function () { jumpToTerm(term); });
      listEl.appendChild(li);
    });
  }
  function updateTermUsageLabels() {
    SF.$$('#term-list .term-item', document).forEach(function (item) {
      var id = item.getAttribute('data-term-id');
      var el = item.querySelector('.term-use');
      if (el) el.textContent = '正文 ' + (termUsage[id] || 0) + ' 处';
    });
  }
  function editTerm(term) {
    openTermEditor({
      id: term.id,
      zh: term.zh || '',
      en: term.en || '',
      aliases: term.aliases || [],
      def: term.def || '',
      category: term.category || '',
      source: term.source || '',
      quote: term.quote || '',
      path: term.path || ''
    });
  }
  function openTermEditor(initial) {
    captureAppUndo('编辑术语');
    termPending = initial || {};
    var quoteEl = document.getElementById('term-quote');
    var quote = String(termPending.quote || '');
    quoteEl.textContent = quote
      ? '“' + (quote.length > 110 ? quote.slice(0, 110) + '…' : quote) + '”'
      : '手动添加术语';
    var guess = quote ? quote.replace(/\s+/g, ' ').trim().slice(0, 64) : '';
    var zh = termPending.zh || '';
    var en = termPending.en || '';
    if (!zh && !en && guess) {
      if (hasCjk(guess)) zh = guess;
      else en = guess;
    }
    document.getElementById('term-zh').value = zh;
    document.getElementById('term-en').value = en;
    document.getElementById('term-aliases').value = (termPending.aliases || []).join('，');
    document.getElementById('term-def').value = termPending.def || '';
    document.getElementById('term-category').value = termPending.category || '';
    document.getElementById('term-source').value = termPending.source || '';
    var titleEl = document.querySelector('#term-editor .annot-editor-title');
    if (titleEl) titleEl.textContent = termPending.id ? '编辑术语' : '添加术语';
    document.getElementById('term-editor').classList.remove('hidden');
    var focusEl = zh ? document.getElementById('term-zh') : document.getElementById('term-en');
    focusEl.focus();
    focusEl.select();
  }
  function closeTermEditor() {
    document.getElementById('term-editor').classList.add('hidden');
    termPending = null;
  }
  function splitAliases(value) {
    return String(value || '').split(/[,，;；、\n]/).map(function (item) {
      return item.replace(/\s+/g, ' ').trim();
    }).filter(Boolean);
  }
  function saveTermFromEditor() {
    var zhEl = document.getElementById('term-zh');
    var zh = zhEl.value.replace(/\s+/g, ' ').trim();
    var en = document.getElementById('term-en').value.replace(/\s+/g, ' ').trim();
    var aliases = splitAliases(document.getElementById('term-aliases').value);
    if (!zh && !en && !aliases.length) {
      SF.toast('请至少填写中文名、英文名或别名');
      zhEl.focus();
      return;
    }
    var base = termPending || {};
    var payload = {
      zh: zh,
      en: en,
      aliases: aliases,
      def: document.getElementById('term-def').value.trim(),
      category: document.getElementById('term-category').value.trim(),
      source: document.getElementById('term-source').value.trim()
    };
    var key = (zh || en || aliases[0] || '').toLowerCase();
    var duplicate = null;
    terms.forEach(function (term) {
      if (term.id === base.id) return;
      var other = (term.zh || term.en || (term.aliases && term.aliases[0]) || '').toLowerCase();
      if (other === key) duplicate = term;
    });
    if (duplicate) {
      SF.toast('该术语已存在：' + termDisplay(duplicate));
      return;
    }
    var label = termDisplay(normalizeTerm(payload));
    if (base.id) {
      for (var i = 0; i < terms.length; i++) {
        if (terms[i].id !== base.id) continue;
        terms[i].zh = payload.zh;
        terms[i].en = payload.en;
        terms[i].aliases = payload.aliases;
        terms[i].def = payload.def;
        terms[i].category = payload.category;
        terms[i].source = payload.source;
        break;
      }
      invalidateTermNeedles();
      saveTermTables();
      renderTermTableSelect();
      renderTerms();
      refreshTermHighlights();
      closeTermEditor();
      appUndoArmed = true;
      SF.toast('已更新术语「' + label + '」');
      return;
    }
    terms.push(normalizeTerm({
      id: newTermId(),
      zh: payload.zh,
      en: payload.en,
      aliases: payload.aliases,
      def: payload.def,
      category: payload.category,
      source: payload.source,
      path: base.path || '',
      quote: base.quote || '',
      created: Date.now()
    }));
    invalidateTermNeedles();
    saveTermTables();
    renderTermTableSelect();
    renderTerms();
    refreshTermHighlights();
    closeTermEditor();
    SF.toast('已添加术语「' + label + '」');
    appUndoArmed = true;
  }
  function bindTermEditor() {
    var editor = document.getElementById('term-editor');
    document.getElementById('term-save').addEventListener('click', saveTermFromEditor);
    document.getElementById('term-cancel').addEventListener('click', closeTermEditor);
    editor.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { event.stopPropagation(); closeTermEditor(); }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) saveTermFromEditor();
    });
    document.addEventListener('mousedown', function (event) {
      if (editor.classList.contains('hidden')) return;
      if (event.target.closest && event.target.closest('#term-editor')) return;
      closeTermEditor();
    });
  }
  function bindTermTables() {
    var select = document.getElementById('term-table-select');
    if (select) {
      select.addEventListener('change', function (event) { setActiveTermTable(event.target.value); });
    }
    var addButton = document.getElementById('term-table-new');
    if (addButton) addButton.addEventListener('click', newTermTable);
    var importButton = document.getElementById('term-table-import');
    if (importButton) {
      importButton.addEventListener('click', function () {
        var input = document.getElementById('term-import-file');
        if (!input) return;
        input.value = '';
        input.click();
      });
    }
    var fileInput = document.getElementById('term-import-file');
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        importTermFile(file);
      });
    }
    function closeMenu() {
      var details = document.querySelector('.term-table-more');
      if (details) details.removeAttribute('open');
    }
    [
      ['term-table-rename', renameTermTable],
      ['term-table-dup', duplicateTermTable],
      ['term-table-del', deleteTermTable],
      ['term-table-json', exportTermTableJson],
      ['term-table-template', downloadTermTemplate],
      ['term-glossary-insert', insertGlossaryIntoDoc]
    ].forEach(function (pair) {
      var button = document.getElementById(pair[0]);
      if (!button) return;
      button.addEventListener('click', function () {
        closeMenu();
        pair[1]();
      });
    });
  }

  /* ---------- term typography (font/weight/style/colour) ---------- */
  function termStyleKey() {
    var root = cleanPath(workspace ? workspace.getRoot() : '');
    return 'sf-desk-term-style-v1:' + (root || 'default');
  }
  function loadTermStyle() {
    var defaults = { font: 'sans', weight: 'bold', style: 'italic', size: 'md', color: 'accent', display: 'both' };
    var parsed = null;
    try { parsed = JSON.parse(read(termStyleKey()) || 'null'); } catch (e) {}
    termStyle = {
      font: ['serif', 'sans', 'mono', 'kai'].indexOf(parsed && parsed.font) >= 0 ? parsed.font : defaults.font,
      weight: ['normal', 'medium', 'bold'].indexOf(parsed && parsed.weight) >= 0 ? parsed.weight : defaults.weight,
      style: ['normal', 'italic'].indexOf(parsed && parsed.style) >= 0 ? parsed.style : defaults.style,
      size: ['sm', 'md', 'lg'].indexOf(parsed && parsed.size) >= 0 ? parsed.size : defaults.size,
      color: ['accent', 'red', 'blue', 'green', 'purple', 'ochre', 'slate', 'ink']
        .indexOf(parsed && parsed.color) >= 0 ? parsed.color : defaults.color,
      display: ['both', 'zh', 'en'].indexOf(parsed && parsed.display) >= 0 ? parsed.display : defaults.display
    };
  }
  function saveTermStyle() { store(termStyleKey(), JSON.stringify(termStyle)); }
  function applyTermStyle() {
    var root = document.documentElement;
    root.setAttribute('data-term-font', termStyle.font);
    root.setAttribute('data-term-weight', termStyle.weight);
    root.setAttribute('data-term-style', termStyle.style);
    root.setAttribute('data-term-size', termStyle.size);
    root.setAttribute('data-term-display', termStyle.display);
    if (termStyle.color === 'accent') root.removeAttribute('data-term-color');
    else root.setAttribute('data-term-color', termStyle.color);
  }
  function bindTermStyle() {
    var fontEl = document.getElementById('term-font');
    var weightEl = document.getElementById('term-weight');
    var styleEl = document.getElementById('term-style');
    var sizeEl = document.getElementById('term-size');
    var colorEl = document.getElementById('term-color');
    var displayEl = document.getElementById('term-display');
    if (!fontEl || !weightEl || !styleEl || !sizeEl || !colorEl || !displayEl) return;
    syncTermStyleControls();
    function update() {
      termStyle.font = fontEl.value;
      termStyle.weight = weightEl.value;
      termStyle.style = styleEl.value;
      termStyle.size = sizeEl.value;
      termStyle.color = colorEl.value;
      termStyle.display = displayEl.value;
      saveTermStyle();
      applyTermStyle();
      renderTerms();
      refreshTermHighlights();
    }
    [fontEl, weightEl, styleEl, sizeEl, colorEl, displayEl].forEach(function (el) {
      el.addEventListener('change', update);
    });
  }
  function syncTermStyleControls() {
    var values = {
      'term-font': termStyle.font,
      'term-weight': termStyle.weight,
      'term-style': termStyle.style,
      'term-size': termStyle.size,
      'term-color': termStyle.color,
      'term-display': termStyle.display
    };
    Object.keys(values).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = values[id];
    });
  }

  /* ---------- term marks (real DOM, stripped before save/export) ---------- */
  var termSegmenter = null;
  try {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      termSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
    }
  } catch (e) {}
  function termSegmentBoundaries(text) {
    if (!termSegmenter) return null;
    var bounds = Object.create(null);
    try {
      Array.from(termSegmenter.segment(text)).forEach(function (part) {
        bounds[part.index] = true;
        bounds[part.index + part.segment.length] = true;
      });
    } catch (e) {
      return null;
    }
    return bounds;
  }
  function termBoundaryOk(text, start, length) {
    var before = start > 0 ? text.charAt(start - 1) : '';
    var after = text.charAt(start + length);
    return !/[A-Za-z0-9_]/.test(before) && !/[A-Za-z0-9_]/.test(after);
  }
  function termSingleCjkOk(text, start, end) {
    var before = start > 0 ? text.charAt(start - 1) : '';
    var after = text.charAt(end) || '';
    return !/[\u3400-\u9fff\uf900-\ufaff]/.test(before) &&
      !/[\u3400-\u9fff\uf900-\ufaff]/.test(after);
  }
  function termInsideParens(text, start, end) {
    var open = -1;
    var backLimit = Math.max(0, start - 160);
    for (var i = start - 1; i >= backLimit; i--) {
      var ch = text.charAt(i);
      if (ch === '）' || ch === ')') return false;
      if (ch === '\n') return false;
      if (ch === '（' || ch === '(') { open = i; break; }
    }
    if (open < 0) return false;
    var forwardLimit = Math.min(text.length, end + 160);
    for (var j = end; j < forwardLimit; j++) {
      var after = text.charAt(j);
      if (after === '（' || after === '(') return false;
      if (after === '\n') return false;
      if (after === '）' || after === ')') return true;
    }
    return false;
  }
  var TERM_OFF_MARKERS = ['{no-term}', '{无术语}'];
  function termOffMarkerMatch(text) {
    var value = String(text || '');
    for (var i = 0; i < TERM_OFF_MARKERS.length; i++) {
      var index = value.indexOf(TERM_OFF_MARKERS[i]);
      if (index >= 0) return { marker: TERM_OFF_MARKERS[i], index: index };
    }
    return null;
  }
  function termOffBlockOf(node) {
    var el = node && node.nodeType === 3 ? node.parentElement : node;
    return el && el.closest
      ? el.closest('h1,h2,h3,h4,h5,h6,p,li,td,th,blockquote,pre,figcaption')
      : null;
  }
  function termOffNextBlock(el) {
    var node = el ? el.nextElementSibling : null;
    while (node && node.classList && node.classList.contains('term-off-marker-block')) {
      node = node.nextElementSibling;
    }
    return node;
  }
  function termOffWrapMarker(textNode, marker) {
    if (!textNode || !textNode.parentNode) return;
    if (textNode.parentElement && textNode.parentElement.closest('.term-off-marker')) return;
    var index = textNode.nodeValue.indexOf(marker);
    if (index < 0) return;
    if (index + marker.length < textNode.nodeValue.length) {
      textNode.splitText(index + marker.length);
    }
    var middle = index > 0 ? textNode.splitText(index) : textNode;
    var span = document.createElement('span');
    span.className = 'term-off-marker';
    span.textContent = marker;
    middle.parentNode.insertBefore(span, middle);
    span.appendChild(middle);
  }
  function termOffMark(target, scope) {
    if (!target || target.nodeType !== 1) return;
    target.setAttribute('data-term-off', '1');
    if (scope !== 'section' || !/^H[1-6]$/.test(target.tagName)) return;
    var level = parseInt(target.tagName.charAt(1), 10);
    var node = target.nextElementSibling;
    while (node) {
      if (/^H[1-6]$/.test(node.tagName) && parseInt(node.tagName.charAt(1), 10) <= level) break;
      if (node.nodeType === 1) node.setAttribute('data-term-off', '1');
      node = node.nextElementSibling;
    }
  }
  function applyTermExclusions(root) {
    if (!root) return;
    if (!root.querySelector('[data-term-off]') && !/\{no-term\}|\{无术语\}/.test(root.textContent)) return;
    SF.$$('[data-term-off]', root).forEach(function (el) {
      el.removeAttribute('data-term-off');
    });
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        var parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('script,style,textarea')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var found = [];
    var node;
    while ((node = walker.nextNode())) {
      var hit = termOffMarkerMatch(node.nodeValue);
      if (hit) found.push({ node: node, marker: hit.marker });
    }
    found.forEach(function (item) {
      var block = termOffBlockOf(item.node);
      if (!block) return;
      var target = null;
      var scope = 'block';
      var standalone = false;
      if (block.tagName === 'TD' || block.tagName === 'TH') {
        var row = block.closest('tr');
        target = row || block.closest('table') || block;
        scope = row ? 'row' : 'block';
      } else {
        standalone = block.textContent.replace(/\s+/g, ' ').trim() === item.marker;
        if (standalone) {
          block.classList.add('term-off-marker-block');
          block.setAttribute('data-term-off-marker', '1');
          target = termOffNextBlock(block);
          if (target) {
            if (/^H[1-6]$/.test(target.tagName)) scope = 'section';
            else if (target.tagName === 'TABLE') scope = 'table';
            else if (target.tagName === 'TR') scope = 'row';
            else scope = 'block';
          }
        } else {
          target = block;
          if (/^H[1-6]$/.test(block.tagName)) scope = 'section';
          else if (block.tagName === 'TABLE') scope = 'table';
        }
      }
      if (target) termOffMark(target, scope);
      if (!standalone) termOffWrapMarker(item.node, item.marker);
    });
  }
  function termNormalizeText(text, stripAllWhitespace) {
    var source = String(text || '');
    var norm = '';
    var starts = [];
    var ends = [];
    var i = 0;
    while (i < source.length) {
      var ch = source.charAt(i);
      if (/[\s\u200B\uFEFF]/.test(ch)) {
        var spaceStart = i;
        while (i < source.length && /[\s\u200B\uFEFF]/.test(source.charAt(i))) i += 1;
        if (!stripAllWhitespace && norm && i < source.length) {
          norm += ' ';
          starts.push(spaceStart);
          ends.push(i);
        }
        continue;
      }
      var lower = ch.toLowerCase();
      if (lower.length !== 1) lower = ch;
      norm += lower;
      starts.push(i);
      ends.push(i + 1);
      i += 1;
    }
    return { text: norm, starts: starts, ends: ends };
  }
  function termTrieNode() {
    return { next: Object.create(null), fail: null, out: [] };
  }
  function termBuildFailLinks(root) {
    var queue = [];
    Object.keys(root.next).forEach(function (ch) {
      var child = root.next[ch];
      child.fail = root;
      queue.push(child);
    });
    while (queue.length) {
      var node = queue.shift();
      Object.keys(node.next).forEach(function (ch) {
        var child = node.next[ch];
        var fail = node.fail;
        while (fail && !fail.next[ch]) fail = fail.fail;
        child.fail = fail && fail.next[ch] ? fail.next[ch] : root;
        queue.push(child);
      });
    }
  }
  function buildTermNeedles() {
    var cjkRoot = termTrieNode();
    var latinRoot = termTrieNode();
    var cjkCount = 0;
    var latinCount = 0;
    var needsSegments = false;
    terms.forEach(function (term) {
      var values = [term.zh, term.en].concat(term.aliases || []);
      var seen = Object.create(null);
      values.forEach(function (value) {
        var needle = String(value || '').replace(/\s+/g, ' ').trim();
        if (!needle) return;
        var hasCjk = /[\u3400-\u9fff\uf900-\ufaff]/.test(needle);
        var norm = hasCjk
          ? needle.toLowerCase().replace(/[\s\u200B\uFEFF]/g, '')
          : needle.toLowerCase();
        if (!norm) return;
        var key = (hasCjk ? 'c' : 'l') + ':' + norm;
        if (seen[key]) return;
        seen[key] = true;
        var root = hasCjk ? cjkRoot : latinRoot;
        var node = root;
        for (var i = 0; i < norm.length; i++) {
          var ch = norm.charAt(i);
          if (!node.next[ch]) node.next[ch] = termTrieNode();
          node = node.next[ch];
        }
        var entry = {
          needle: needle,
          norm: norm,
          term: term,
          hasCjk: hasCjk,
          latinOnly: !hasCjk && /^[\x20-\x7e]+$/.test(needle),
          singleCjk: /^[\u3400-\u9fff\uf900-\ufaff]$/.test(needle),
          cjkShort: hasCjk && needle.length === 2
        };
        if (entry.cjkShort) needsSegments = true;
        node.out.push(entry);
        if (hasCjk) cjkCount += 1;
        else latinCount += 1;
      });
    });
    termBuildFailLinks(cjkRoot);
    termBuildFailLinks(latinRoot);
    return {
      cjk: { root: cjkRoot, entries: cjkCount },
      latin: { root: latinRoot, entries: latinCount },
      entries: cjkCount + latinCount,
      needsSegments: needsSegments
    };
  }
  function getTermNeedles() {
    if (!termNeedleCache) termNeedleCache = buildTermNeedles();
    return termNeedleCache;
  }
  function termMatches(text, automaton, boundaries, stripAllWhitespace) {
    var out = [];
    if (!text || !automaton || !automaton.entries) return out;
    var normalized = termNormalizeText(text, stripAllWhitespace);
    var norm = normalized.text;
    var starts = normalized.starts;
    var ends = normalized.ends;
    var root = automaton.root;
    var state = root;
    for (var i = 0; i < norm.length; i++) {
      var ch = norm.charAt(i);
      while (state && state !== root && !state.next[ch]) state = state.fail;
      state = state.next[ch] || root;
      var node = state;
      while (node && node !== root) {
        for (var o = 0; o < node.out.length; o++) {
          var entry = node.out[o];
          var normStart = i - entry.norm.length + 1;
          if (normStart < 0) continue;
          var start = starts[normStart];
          var end = ends[i];
          var ok = true;
          if (entry.latinOnly && !termBoundaryOk(text, start, end - start)) ok = false;
          if (ok && entry.singleCjk && !termSingleCjkOk(text, start, end)) ok = false;
          if (ok && entry.cjkShort && boundaries && (!boundaries[start] || !boundaries[end])) ok = false;
          if (ok) {
            out.push({
              start: start,
              end: end,
              term: entry.term,
              needle: entry.needle,
              hasCjk: entry.hasCjk,
              matched: text.slice(start, end)
            });
          }
        }
        node = node.fail;
      }
    }
    return out;
  }
  function unwrapTermMarksIn(root) {
    SF.$$('span.term-mark', root).forEach(function (span) {
      var parent = span.parentNode;
      if (!parent) return;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
      parent.normalize();
    });
  }
  var TERM_BLOCKS = 'p,li,td,th,caption,dt,dd,h1,h2,h3,h4,h5,h6,figcaption,div.note,div.term,blockquote,pre';
  function nearestTermBlock(node) {
    var el = node && node.parentElement;
    return el && el.closest ? el.closest(TERM_BLOCKS) : null;
  }
  function wrapTermsIn(root) {
    if (!root) return;
    var automaton = getTermNeedles();
    if (!automaton.entries) return;
    SF.$$(TERM_BLOCKS, root).forEach(function (block) {
      if (block.closest('[data-term-off]')) return;
      var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
          var parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (parent.closest('script,style,textarea,.term-off-marker')) return NodeFilter.FILTER_REJECT;
          if (parent.closest('[data-term-off]')) return NodeFilter.FILTER_REJECT;
          if (nearestTermBlock(node) !== block) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var nodes = [];
      var node;
      while ((node = walker.nextNode())) nodes.push(node);
      if (!nodes.length) return;
      var spans = [];
      var text = '';
      nodes.forEach(function (textNode) {
        spans.push({
          node: textNode,
          start: text.length,
          end: text.length + textNode.nodeValue.length
        });
        text += textNode.nodeValue;
      });
      var boundaries = automaton.needsSegments ? termSegmentBoundaries(text) : null;
      var matches = termMatches(text, automaton.cjk, boundaries, true)
        .concat(termMatches(text, automaton.latin, boundaries, false));
      if (!matches.length) return;
      matches.sort(function (a, b) {
        return a.start - b.start || (b.end - b.start) - (a.end - a.start);
      });
      var accepted = [];
      var cursor = 0;
      matches.forEach(function (m) {
        if (m.start < cursor) return;
        m.secondary = !m.hasCjk && termInsideParens(text, m.start, m.end);
        var alt = termInlineAlt(m.term, m.matched || m.needle || '');
        m.alt = !m.secondary && alt && !termAltAlreadyAround(text, m.start, m.end, alt) ? alt : '';
        accepted.push(m);
        cursor = m.end;
      });
      if (!accepted.length) return;
      if (root === doc) {
        accepted.forEach(function (m) {
          termUsage[m.term.id] = (termUsage[m.term.id] || 0) + 1;
        });
      }
      var groups = [];
      accepted.forEach(function (m) {
        spans.forEach(function (span) {
          var start = Math.max(m.start, span.start) - span.start;
          var end = Math.min(m.end, span.end) - span.start;
          if (end <= start) return;
          var group = null;
          for (var i = 0; i < groups.length; i++) {
            if (groups[i].node === span.node) { group = groups[i]; break; }
          }
          if (!group) {
            group = { node: span.node, ops: [] };
            groups.push(group);
          }
          var isLastFragment = Math.min(m.end, span.end) === m.end;
          group.ops.push({
            start: start,
            end: end,
            term: m.term,
            secondary: m.secondary,
            alt: isLastFragment ? m.alt : ''
          });
        });
      });
      groups.forEach(function (group) {
        group.ops.sort(function (a, b) { return b.start - a.start; });
        group.ops.forEach(function (op) {
          var textNode = group.node;
          if (!textNode.parentNode) return;
          if (op.end < textNode.nodeValue.length) textNode.splitText(op.end);
          var middle = op.start > 0 ? textNode.splitText(op.start) : textNode;
          var mark = document.createElement('span');
          mark.className = 'term-mark' + (op.secondary ? ' term-mark-alt' : '');
          mark.setAttribute('data-term-id', op.term.id);
          mark.setAttribute('data-term', termDisplay(op.term));
          if (op.alt) mark.setAttribute('data-term-alt', op.alt);
          var title = termTitle(op.term);
          if (title) mark.setAttribute('data-term-tip', title);
          middle.parentNode.insertBefore(mark, middle);
          mark.appendChild(middle);
        });
      });
    });
  }
  function termBlockOf(node) {
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    if (!el || el.nodeType !== 1) el = el ? el.parentNode : null;
    var block = el && el.closest
      ? el.closest('p,li,td,th,caption,dt,dd,h1,h2,h3,h4,h5,h6,figcaption,div.note,div.term,blockquote,pre') : null;
    return block && doc.contains(block) ? block : null;
  }
  function termOffsetIn(block, node, offset) {
    var range = document.createRange();
    range.selectNodeContents(block);
    try { range.setEnd(node, offset); } catch (e) { return 0; }
    return range.toString().length;
  }
  function termPathOf(el) {
    var path = [];
    while (el && el !== doc) {
      var parent = el.parentNode;
      if (!parent) return null;
      path.unshift(Array.prototype.indexOf.call(parent.children, el));
      el = parent;
    }
    return el === doc ? path : null;
  }
  function termAtPath(path) {
    if (!path) return null;
    var el = doc;
    for (var i = 0; i < path.length; i++) el = el && el.children[path[i]];
    return el || null;
  }
  function saveTextSelection() {
    if (document.activeElement !== doc) return null;
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    if (!doc.contains(range.startContainer) || !doc.contains(range.endContainer)) return null;
    var block = termBlockOf(range.startContainer);
    if (!block || block !== termBlockOf(range.endContainer)) return null;
    return {
      path: termPathOf(block),
      start: termOffsetIn(block, range.startContainer, range.startOffset),
      end: termOffsetIn(block, range.endContainer, range.endOffset)
    };
  }
  function restoreTextSelection(saved) {
    if (!saved) return;
    var block = termAtPath(saved.path);
    if (!block) return;
    var range = rangeFromOffsets(block, saved.start, saved.end);
    if (!range) return;
    var sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function applyTermMarksTo(root, preserve) {
    if (!root) return;
    var saved = preserve && root === doc ? saveTextSelection() : null;
    unwrapTermMarksIn(root);
    if (terms.length) wrapTermsIn(root);
    if (saved) restoreTextSelection(saved);
  }
  function refreshTermHighlights() {
    if (composing) return;
    termUsage = Object.create(null);
    if (!isEditable()) {
      unwrapTermMarksIn(doc);
      unwrapTermMarksIn(preview);
      updateTermUsageLabels();
      return;
    }
    var saved = saveTextSelection();
    applyTermExclusions(doc);
    if (view === 'split') applyTermExclusions(preview);
    if (saved) restoreTextSelection(saved);
    applyTermMarksTo(doc, true);
    if (view === 'split') applyTermMarksTo(preview, false);
    updateTermUsageLabels();
  }


  /* ---------- term export ---------- */
  function termRows() {
    return terms.slice().sort(function (a, b) {
      return termDisplay(a).localeCompare(termDisplay(b), 'zh');
    }).map(function (term) {
      return {
        display: termDisplay(term),
        zh: term.zh || '',
        en: term.en || '',
        aliases: (term.aliases || []).join('、'),
        def: term.def || '',
        category: term.category || '',
        source: term.source || '',
        quote: term.quote || '',
        doc: term.path ? displayPath(term.path) : '',
        created: term.created ? new Date(term.created).toLocaleString('zh-CN') : ''
      };
    });
  }
  function mdCell(value) {
    return String(value == null ? '' : value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  }
  function csvCell(value) {
    var text = String(value == null ? '' : value).replace(/\r?\n/g, ' ');
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function buildTermsMarkdown(rows) {
    var lines = ['# 术语表', '',
      '| 术语 | 中文名 | 英文名 | 别名 | 释义 | 分类 | 来源 | 原文 | 来源文档 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
    rows.forEach(function (row) {
      lines.push('| ' + [row.display, row.zh, row.en, row.aliases, row.def, row.category,
        row.source, row.quote, row.doc].map(mdCell).join(' | ') + ' |');
    });
    return lines.join('\n') + '\n';
  }
  function buildTermsCsv(rows) {
    var lines = ['术语,中文名,英文名,别名,释义,分类,来源,原文,来源文档,创建时间'];
    rows.forEach(function (row) {
      lines.push([row.display, row.zh, row.en, row.aliases, row.def, row.category,
        row.source, row.quote, row.doc, row.created].map(csvCell).join(','));
    });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }
  function buildTermsHtml(rows) {
    var body = rows.map(function (row) {
      return '<tr><td class="term">' + SF.escapeHtml(row.display) + '</td>' +
        '<td>' + SF.escapeHtml(row.zh) + '</td>' +
        '<td>' + SF.escapeHtml(row.en) + '</td>' +
        '<td>' + SF.escapeHtml(row.aliases) + '</td>' +
        '<td>' + SF.escapeHtml(row.def) + '</td>' +
        '<td>' + SF.escapeHtml(row.category) + '</td>' +
        '<td>' + SF.escapeHtml(row.source) + '</td>' +
        '<td>' + SF.escapeHtml(row.quote) + '</td>' +
        '<td>' + SF.escapeHtml(row.doc) + '</td>' +
        '<td>' + SF.escapeHtml(row.created) + '</td></tr>';
    }).join('');
    return '<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>术语表</title><style>' +
      'body{margin:0;padding:48px 40px;background:#ffffff;color:#1f1f1f;' +
      'font:15px/1.8 "Noto Serif SC","Songti SC",serif}' +
      'h1{margin:0 0 .2em;font-size:28px;color:#005fb8}' +
      '.meta{margin:0 0 1.6em;color:#6e6e6e;font-size:12px}' +
      'table{width:100%;border-collapse:collapse;font-size:13px}' +
      'th,td{border:1px solid #d4d4d4;padding:8px 10px;text-align:left;vertical-align:top}' +
      'th{background:#f3f3f3;font-weight:700}' +
      'td.term{font-weight:700;color:#005fb8;white-space:nowrap}' +
      '@media print{body{padding:0;background:#fff}}' +
      '</style></head><body><h1>术语表</h1>' +
      '<p class="meta">共 ' + rows.length + ' 条 · 导出于 ' +
      SF.escapeHtml(new Date().toLocaleString('zh-CN')) + '</p>' +
      '<table><thead><tr><th>术语</th><th>中文名</th><th>英文名</th><th>别名</th>' +
      '<th>释义</th><th>分类</th><th>来源</th><th>原文</th><th>来源文档</th><th>创建时间</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table></body></html>\n';
  }
  function buildTermTableJson() {
    var table = activeTermTable();
    return JSON.stringify({
      format: 'spacefibre-glossary',
      version: 1,
      name: table ? table.name : '术语表',
      exported: new Date().toISOString(),
      terms: terms.map(function (term) {
        return {
          zh: term.zh || '',
          en: term.en || '',
          aliases: term.aliases || [],
          definition: term.def || '',
          category: term.category || '',
          source: term.source || ''
        };
      })
    }, null, 2) + '\n';
  }
  function termTableFileName(extension) {
    var table = activeTermTable();
    var name = (table ? table.name : '术语表').replace(/[\\/:*?"<>|]/g, '_');
    return name + '.' + extension;
  }
  function downloadText(name, content, mime) {
    try {
      var blob = new Blob([content], { type: mime + ';charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
    } catch (e) {
      SF.toast('下载失败：' + (e && e.message ? e.message : e));
    }
  }
  function writeExportFile(name, content, mime) {
    if (api.available) {
      var root = workspace.getRoot();
      if (!root) { SF.toast('请先打开工作区'); return; }
      api.exportFile(root, name, content).then(function (out) {
        SF.toast('已导出：' + displayPath(out));
      }).catch(function (err) {
        SF.toast('导出失败：' + (err && err.message ? err.message : err));
      });
      return;
    }
    downloadText(name, content, mime);
    SF.toast('已下载 ' + name);
  }
  function exportTerms(format) {
    if (!terms.length) { SF.toast('术语表为空，无法导出'); return; }
    var rows = termRows();
    if (format === 'md') {
      writeExportFile(termTableFileName('md'), buildTermsMarkdown(rows), 'text/markdown');
    } else if (format === 'csv') {
      writeExportFile(termTableFileName('csv'), buildTermsCsv(rows), 'text/csv');
    } else if (format === 'html') {
      writeExportFile(termTableFileName('html'), buildTermsHtml(rows), 'text/html');
    } else if (format === 'json') {
      exportTermTableJson();
    }
  }
  function exportTermTableJson() {
    if (!terms.length) { SF.toast('术语表为空，无法导出'); return; }
    writeExportFile(termTableFileName('json'), buildTermTableJson(), 'application/json');
  }
  function downloadTermTemplate() {
    var sample = {
      format: 'spacefibre-glossary',
      version: 1,
      name: '示例术语表',
      terms: [
        {
          zh: '空分复用',
          en: 'Space Division Multiplexing',
          aliases: ['SDM', '空分多址'],
          definition: '把同一物理链路按空间分隔为多条逻辑通道的复用方式。',
          category: '复用技术',
          source: 'ECSS-E-ST-50-11C'
        }
      ]
    };
    writeExportFile('术语表模板.json', JSON.stringify(sample, null, 2) + '\n', 'application/json');
  }
  function buildGlossaryMarkdown() {
    var lines = ['| 术语 | 释义 | 分类 | 来源 |', '| --- | --- | --- | --- |'];
    terms.slice().sort(function (a, b) {
      return termDisplay(a).localeCompare(termDisplay(b), 'zh');
    }).forEach(function (term) {
      lines.push('| ' + [termDisplay(term), term.def || '', term.category || '', term.source || '']
        .map(mdCell).join(' | ') + ' |');
    });
    return lines.join('\n');
  }
  function insertGlossaryIntoDoc() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (!terms.length) { SF.toast('当前术语表为空'); return; }
    var md = markdownNow();
    if (/^##\s+术语表\s*$/m.test(md)) {
      SF.toast('文档中已有「## 术语表」章节，未重复插入');
      return;
    }
    insertMarkdownAtEnd('## 术语表\n\n' + buildGlossaryMarkdown());
    SF.toast('已插入术语表（' + terms.length + ' 条）');
  }

  /* ---------- registers ---------- */
  function regEl(tag, cls, content) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (content != null) node.textContent = content;
    return node;
  }
  var REG_ACCESS_OPTIONS = ['RW', 'RO', 'WO', 'W1C', 'W1S', 'RC', 'RS', 'WS'];
  function setSelectValue(select, value) {
    value = String(value || '').trim();
    var found = false;
    for (var i = 0; i < select.options.length; i++) {
      if (select.options[i].value === value) { found = true; break; }
    }
    if (!found && value) {
      var option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }
    select.value = value || (select.options[0] ? select.options[0].value : 'RW');
  }
  function regAccessSelect(value, key) {
    var select = document.createElement('select');
    select.setAttribute('data-k', key || 'access');
    REG_ACCESS_OPTIONS.forEach(function (item) {
      var option = document.createElement('option');
      option.value = item;
      option.textContent = item;
      select.appendChild(option);
    });
    setSelectValue(select, value || 'RW');
    return select;
  }
  function bitRangeLabel(high, low) {
    return high === low ? String(high) : high + ':' + low;
  }
  function computeFieldRanges(width, fields) {
    var cursor = width - 1;
    var total = 0;
    fields.forEach(function (field) {
      var fieldWidth = parseInt(field.width, 10);
      if (!isFinite(fieldWidth) || fieldWidth < 1) fieldWidth = 1;
      if (fieldWidth > 128) fieldWidth = 128;
      var pinned = field.bits && SF.regmap.bitsRange(field.bits);
      if (pinned) fieldWidth=pinned.high-pinned.low+1;
      field.width = fieldWidth;
      total += fieldWidth;
      var high = pinned ? pinned.high : cursor;
      var low = high - fieldWidth + 1;
      if (!field.bits) field.bits = low < 0 ? '' : bitRangeLabel(high, low);
      cursor = low - 1;
    });
    return {
      width: width,
      fields: fields,
      total: total,
      remaining: Math.max(0, width - total),
      overflow: Math.max(0, total - width)
    };
  }
  function registersVisible() {
    return panelVisible('registers');
  }
  function updateRegBadge() {
    var countEl = document.getElementById('reg-count');
    if (countEl) countEl.textContent = String(SF.regmap.countRegisters(regGroups));
  }
  function updateRegistersFor(md) {
    if (md == null) {
      regGroups = [];
      regParsedMd = '';
      updateRegBadge();
      if (registersVisible()) renderRegTree();
      return;
    }
    if (regParsedMd !== md) {
      regParsedMd = md;
      regGroups = SF.regmap.load(md);
    }
    updateRegBadge();
    if (registersVisible()) renderRegTree();
  }
  function refreshRegisterData() {
    if (!isEditable()) {
      regGroups = [];
      regParsedMd = '';
      updateRegBadge();
      return regGroups;
    }
    var md = markdownNow();
    if (regParsedMd !== md) {
      regParsedMd = md;
      regGroups = SF.regmap.load(md);
    }
    if (regInsertPending && regInsertPending.group && !findRegGroup(regInsertPending.group.id)) {
      regGroups.push(regInsertPending.group);
    }
    updateRegBadge();
    return regGroups;
  }
  function renderRegisters() {
    refreshRegisterData();
    renderRegTree();
  }
  function findRegGroup(groupId) {
    for (var i = 0; i < regGroups.length; i++) {
      if (regGroups[i].id === groupId) return regGroups[i];
    }
    return null;
  }
  function findRegTable(groupId, tableId) {
    var group = findRegGroup(groupId);
    if (!group) return null;
    for (var i = 0; i < group.tables.length; i++) {
      if (group.tables[i].id === tableId) return group.tables[i];
    }
    return null;
  }
  function regAction(label, title, action, groupId, tableId) {
    var button = regEl('button', 'reg-act', label);
    button.type = 'button';
    button.title = title;
    button.setAttribute('data-reg-action', action);
    button.setAttribute('data-group-id', groupId);
    if (tableId) button.setAttribute('data-table-id', tableId);
    return button;
  }
  function regGroupNode(group, overlap) {
    var box = regEl('div', 'reg-group' + (overlap ? ' reg-overlap' : ''));
    box.setAttribute('data-group-id', group.id);
    var head = regEl('div', 'reg-group-head');
    head.draggable = true;
    head.setAttribute('draggable', 'true');
    head.setAttribute('data-group-id', group.id);
    head.appendChild(regEl('span', 'reg-drag', '⋮⋮'));
    head.appendChild(regEl('span', 'reg-group-name', group.name));
    var actions = regEl('div', 'reg-group-actions');
    actions.appendChild(regAction('＋', '新建地址块', 'table-add', group.id, ''));
    actions.appendChild(regAction('✎', '编辑外设', 'group-edit', group.id, ''));
    actions.appendChild(regAction('×', '删除外设', 'group-del', group.id, ''));
    head.appendChild(actions);
    box.appendChild(head);

    var sub = regEl('div', 'reg-group-sub');
    var baseInput = document.createElement('input');
    baseInput.type = 'text';
    baseInput.className = 'reg-group-base';
    baseInput.value = group.base || '';
    baseInput.placeholder = '基地址';
    baseInput.title = '基地址，可直接编辑后按 Enter';
    baseInput.setAttribute('data-reg-group-base', group.id);
    sub.appendChild(baseInput);
    var widthEl = regEl('span', 'reg-group-width', (group.width || 32) + ' 位');
    widthEl.title = '外设默认位宽';
    sub.appendChild(widthEl);
    sub.appendChild(regEl('span', 'reg-group-meta',
      group.tables.length + ' 地址块 · ' + SF.regmap.countRegisters([group]) + ' 寄存器'));
    if (overlap) {
      var overlapEl = regEl('span', 'reg-overlap-badge', '地址重叠');
      overlapEl.title = '这个外设的地址范围与其他外设重叠';
      sub.appendChild(overlapEl);
    }
    box.appendChild(sub);

    var list = regEl('ul', 'reg-tables');
    if (!group.tables.length) {
      list.appendChild(regEl('li', 'reg-empty-group', '暂无地址块，可从其他外设拖入'));
    } else {
      group.tables.forEach(function (table) {
        var item = regEl('li', 'reg-table-item');
        item.draggable = true;
        item.setAttribute('draggable', 'true');
        item.setAttribute('data-group-id', group.id);
        item.setAttribute('data-table-id', table.id);
        item.appendChild(regEl('span', 'reg-drag', '⋮'));
        item.appendChild(regEl('span', 'reg-table-name', table.name));
        var address = SF.regmap.blockBase(group,table);
        var meta = (address ? address + ' · ' : '') + table.registers.length + ' 项';
        var metaEl = regEl('span', 'reg-table-meta', meta);
        metaEl.title = address ? '基地址 ' + address : '';
        item.appendChild(metaEl);
        var acts = regEl('div', 'reg-table-actions');
        acts.appendChild(regAction('✎', '编辑地址块', 'table-edit', group.id, table.id));
        acts.appendChild(regAction('×', '删除地址块', 'table-del', group.id, table.id));
        item.appendChild(acts);
        list.appendChild(item);
      });
    }
    box.appendChild(list);
    return box;
  }
  /* ---------- 寄存器面板视图：列表 / 地址映射（v1.31.0） ---------- */
  var regView = 'list';
  var regMapData = null;
  try {
    if (window.SF && SF.regmapMap) regView = SF.regmapMap.readRegView(window.localStorage);
  } catch (e) { regView = 'list'; }

  function regMapApi() {
    return window.SF && SF.regmapMap ? SF.regmapMap : null;
  }
  function regFormatAddress(value) {
    var api = regMapApi();
    if (api && api.formatAddress) return api.formatAddress(value);
    return isFinite(value) ? '0x' + Number(value).toString(16).toUpperCase() : '—';
  }
  function setRegView(view) {
    regView = view === 'map' ? 'map' : 'list';
    var api = regMapApi();
    if (api && api.writeRegView) {
      try { api.writeRegView(window.localStorage, regView); } catch (e) { /* ignore */ }
    }
    renderRegisters();
  }
  function syncRegView() {
    var mapActive = regView === 'map';
    document.getElementById('registers-panel')?.classList.toggle('has-address-space', mapActive && !!SF.registerSpace);
    var tree = document.getElementById('reg-tree');
    var map = document.getElementById('reg-map');
    if (tree) tree.classList.toggle('hidden', mapActive);
    if (map) map.classList.toggle('hidden', !mapActive);
    SF.$$('#registers-panel [data-reg-view]').forEach(function (button) {
      var pressed = button.getAttribute('data-reg-view') === regView;
      button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      button.classList.toggle('is-active', pressed);
    });
    var empty = document.getElementById('registers-empty');
    if (!empty) return;
    var message = '';
    if (mapActive && SF.registerSpace) message='';
    else if (!isEditable()) message = '请先打开一份 Markdown 文档';
    else if (!regGroups.length) message = '当前文档还没有外设，点击「+ 外设」创建';
    else if (mapActive && regMapData && !regMapData.blocks.length && !regMapData.unknown.length) {
      message = '没有可绘制的寄存器地址：请给外设或地址块填写基地址';
    }
    if (message) {
      if (empty.textContent !== message) empty.textContent = message;
      empty.style.display = 'block';
    } else {
      empty.style.display = 'none';
    }
  }
  /* 块高按「地址跨度 + 寄存器数量」双因素估算（对数压缩，避免大跨度把整页撑开） */
  function regMapBlockHeight(block) {
    var span = Math.max(1, block.end - block.start + 1);
    var bySpan = Math.log(span + 1) / Math.LN2 * 7;
    var byCount = Math.sqrt(Math.max(1, block.registerCount)) * 9;
    return Math.round(Math.max(30, Math.min(180, 18 + bySpan + byCount)));
  }
  function regMapBlockNode(block) {
    var node = regEl('div', 'reg-map-block' + (block.overlap ? ' is-overlap' : ''));
    node.setAttribute('data-group-id', block.id);
    node.setAttribute('data-group-key', block.key);
    var bar = regEl('div', 'reg-map-bar');
    bar.style.height = regMapBlockHeight(block) + 'px';
    node.appendChild(bar);
    var body = regEl('div', 'reg-map-block-body');
    var jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'reg-map-group-jump';
    jump.setAttribute('data-reg-map-jump', 'group');
    jump.setAttribute('data-group-id', block.id);
    jump.setAttribute('data-group-key', block.key);
    var rangeText = regFormatAddress(block.start) + ' – ' + regFormatAddress(block.end);
    jump.title = block.name + '\n基地址 ' + regFormatAddress(block.base) +
      '\n范围 ' + rangeText +
      '\n' + block.tableCount + ' 地址块 · ' + block.registerCount + ' 个寄存器';
    jump.appendChild(regEl('span', 'reg-map-block-name', block.name));
    jump.appendChild(regEl('span', 'reg-map-block-range', rangeText));
    jump.appendChild(regEl('span', 'reg-map-block-count',
      block.tableCount + ' 地址块 · ' + block.registerCount + ' 个'));
    body.appendChild(jump);
    if (block.overlap) {
      var badge = regEl('span', 'reg-map-overlap-badge', '地址重叠');
      badge.title = '与「' + (block.overlapWith || []).join('」「') + '」的地址区间重叠';
      body.appendChild(badge);
    }
    var tables = regEl('div', 'reg-map-tables');
    (block.tables || []).forEach(function (table) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'reg-map-table-jump' + (table.start == null ? ' is-unknown' : '');
      row.setAttribute('data-reg-map-jump', 'table');
      row.setAttribute('data-group-id', block.id);
      row.setAttribute('data-group-key', block.key);
      if (table.id) row.setAttribute('data-table-id', table.id);
      row.setAttribute('data-table-key', table.key);
      var tableRange = table.start == null
        ? '地址未知'
        : regFormatAddress(table.start) + ' – ' + regFormatAddress(table.end);
      row.title = table.name + '\n' + tableRange + '\n' + table.registerCount + ' 个寄存器';
      row.appendChild(regEl('span', 'reg-map-table-name', table.name));
      row.appendChild(regEl('span', 'reg-map-table-range', tableRange));
      row.appendChild(regEl('span', 'reg-map-table-count', table.registerCount + ' 项'));
      tables.appendChild(row);
    });
    if (tables.children.length) body.appendChild(tables);
    node.appendChild(body);
    return node;
  }
  function regMapGapNode(gap) {
    var node = regEl('div', 'reg-map-gap');
    node.title = '地址空隙 ' + regFormatAddress(gap.start) + ' – ' + regFormatAddress(gap.end) +
      '（' + gap.size + ' 字节）';
    node.appendChild(regEl('span', 'reg-map-gap-line'));
    node.appendChild(regEl('span', 'reg-map-gap-label',
      regFormatAddress(gap.start) + ' ↕ ' + regFormatAddress(gap.end) +
      ' · 间隙 ' + gap.size + ' 字节'));
    return node;
  }
  function regMapUnknownNode(groups) {
    var node = regEl('div', 'reg-map-unknown');
    var head = regEl('div', 'reg-map-unknown-head');
    head.appendChild(regEl('span', 'reg-map-unknown-title', '地址未知'));
    head.appendChild(regEl('span', 'reg-map-unknown-count', groups.length + ' 个外设'));
    node.appendChild(head);
    node.appendChild(regEl('div', 'reg-map-unknown-tip',
      '这些组缺少可解析的基地址，未画入地址空间；在组或地址块上填写基地址后会自动出现。'));
    groups.forEach(function (group) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'reg-map-unknown-item';
      row.setAttribute('data-reg-map-jump', 'group');
      row.setAttribute('data-group-id', group.id);
      row.setAttribute('data-group-key', group.key);
      row.title = group.name + '\n' + group.reason + '\n' +
        group.tableCount + ' 地址块 · ' + group.registerCount + ' 个寄存器';
      row.appendChild(regEl('span', 'reg-map-unknown-name', group.name));
      row.appendChild(regEl('span', 'reg-map-unknown-reason', group.reason));
      row.appendChild(regEl('span', 'reg-map-unknown-meta',
        group.tableCount + ' 地址块 · ' + group.registerCount + ' 个'));
      node.appendChild(row);
    });
    return node;
  }
  async function locateRegister(target,edit) {
    captureNavLocation();
    if(target.path && target.path!==current.path) await openFile(target.path);
    if((current.path||'')!==target.path || !isEditable()) throw Error('原文档已关闭或已变更');
    if(view!=='wysiwyg') await setView('wysiwyg');
    // showTab restores its scroll position on the first frame. Let this
    // explicit cross-document jump win, unless the user moved to another tab.
    const seq=showTabSeq;
    await new Promise(requestAnimationFrame);
    if(seq!==showTabSeq || (current.path||'')!==target.path) return;
    const p=refreshRegisterData()[target.peripheral];
    const b=p?.tables[target.block];
    const r=b?.registers[target.register];
    if(!p || p.name!==target.names[0] || b?.name!==target.names[1] || r?.name!==target.names[2] || r?.offset!==target.offset) {
      throw Error('外设定义已改变，请刷新地址空间');
    }
    if(edit && r) {
      openRegTableEditor(p.id,b.id);
      openRegisterEditor(target.register);
      return;
    }
    const fig=doc.querySelectorAll('figure.regmap')[target.peripheral];
    const section=fig?.querySelectorAll('section.regmap-table')[target.block];
    let node=section||fig;
    if(r && section) {
      const slots=section.querySelectorAll('.regmap-slot');
      node=slots.length?slots[target.register]:section.querySelectorAll('.regmap-register')[target.register];
      if(slots.length) SF.regmap.revealSlot(node);
    }
    if(!node) throw Error('未找到正文锚点');
    node.scrollIntoView({block:'center',behavior:doc.querySelector('.regmap-slot')?'instant':SF.motion.behavior()});
    flashRegTarget(node);
  }
  function renderRegMap() {
    var host = document.getElementById('reg-map');
    regMapData = null;
    if (!host) return;
    if (SF.registerSpace) {
      if (regView!=='map'&&!SF.dock?.isPanelOpen?.('lab-address')) SF.registerSpace.dispose();
      else SF.registerSpace.mount(host,{source:isEditable()?regParsedMd||'':'',path:current.path||'',locate:locateRegister});
      return;
    }
    host.innerHTML = '';
    if (!isEditable() || !regGroups.length) return;
    var api = regMapApi();
    if (!api || !api.buildAddressMap) return;
    var data = api.buildAddressMap(regGroups);
    regMapData = data;
    if (!data.blocks.length && !data.unknown.length) return;
    if (data.blocks.length) {
      var head = regEl('div', 'reg-map-head');
      head.appendChild(regEl('span', 'reg-map-range',
        '地址 ' + regFormatAddress(data.min) + ' – ' + regFormatAddress(data.max)));
      head.appendChild(regEl('span', 'reg-map-meta',
        data.blocks.length + ' 外设 · ' + data.registerCount + ' 个寄存器'));
      if (data.hasOverlap) {
        var overlap = regEl('span', 'reg-map-overlap-chip', '地址重叠');
        overlap.title = '有外设的地址区间互相重叠，点击外设标题可定位到正文核对';
        head.appendChild(overlap);
      }
      host.appendChild(head);
    }
    data.blocks.forEach(function (block, index) {
      host.appendChild(regMapBlockNode(block));
      for (var i = 0; i < data.gaps.length; i++) {
        if (data.gaps[i].afterIndex === index) {
          host.appendChild(regMapGapNode(data.gaps[i]));
          break;
        }
      }
    });
    if (data.unknown.length) host.appendChild(regMapUnknownNode(data.unknown));
  }
  function onRegMapClick(event) {
    if (!event.target || !event.target.closest) return;
    var button = event.target.closest('[data-reg-map-jump]');
    if (!button) {
      /* 点块内空白也跳到该外设：块/行的可点击区域不局限于标题与表名 */
      var block = event.target.closest('.reg-map-block');
      if (!block) return;
      event.preventDefault();
      jumpToRegisterTarget({
        groupKey: block.getAttribute('data-group-key') || '',
        groupId: block.getAttribute('data-group-id') || ''
      });
      return;
    }
    event.preventDefault();
    jumpToRegisterTarget({
      tableKey: button.getAttribute('data-table-key') || '',
      groupKey: button.getAttribute('data-group-key') || '',
      groupId: button.getAttribute('data-group-id') || '',
      tableId: button.getAttribute('data-table-id') || ''
    });
  }
  function findRegDocTarget(tableKey, groupKey) {
    if (!doc) return null;
    if (tableKey) {
      var tables = SF.$$('[data-regmap-table-key]', doc);
      for (var i = 0; i < tables.length; i++) {
        if (tables[i].getAttribute('data-regmap-table-key') === tableKey) return tables[i];
      }
    }
    if (groupKey) {
      var groups = SF.$$('[data-regmap-group-key]', doc);
      for (var j = 0; j < groups.length; j++) {
        if (groups[j].getAttribute('data-regmap-group-key') === groupKey) return groups[j];
      }
    }
    return null;
  }
  function flashRegTarget(element) {
    if (!element || !element.classList) return;
    element.classList.remove('regmap-flash');
    void element.offsetWidth;
    element.classList.add('regmap-flash');
    setTimeout(function () { element.classList.remove('regmap-flash'); }, 1400);
  }
  async function jumpToRegisterTarget(target) {
    if (!target) return;
    /* 地址映射：优先按 data-regmap-table-key / data-regmap-group-key 定位（与文档渲染一一对应），
       键失配时退回按数据 id 定位，行为与列表树一致。 */
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    captureNavLocation();
    if (view !== 'wysiwyg') await setView('wysiwyg');
    var element = findRegDocTarget(target.tableKey, target.groupKey);
    if (!element && target.groupId) {
      jumpToRegister(target.groupId, target.tableId || null);
      return;
    }
    if (!element) {
      SF.toast('未在正文中找到该寄存器内容，可能已被删除或尚未渲染');
      return;
    }
    centerEditorTarget(element);
    flashRegTarget(element);
  }
  /* 文档渲染出的寄存器块折叠增强（按钮注入 + localStorage 状态恢复；打印由 CSS 展开） */
  function decorateDocRegisters() {
    var api = regMapApi();
    if (!api || !api.enhanceDocRegisters) return;
    var storage = null;
    try { storage = window.localStorage; } catch (e) { storage = null; }
    var options = { path: (current && current.path) || '', storage: storage };
    [doc, preview].forEach(function (root) {
      if (!root || !root.querySelector) return;
      SF.regmap?.bindViewport?.(root,options);
      if (!root.querySelector('.regmap-register')) return;
      /* 已全部装饰过就跳过：MutationObserver 在输入时也会触发，避免每次按键全量扫描 */
      if (!root.querySelector('.regmap-register:not([data-sf-reg-collapse-key])')) return;
      api.enhanceDocRegisters(root, options);
    });
  }

  function renderRegTree() {
    var tree = document.getElementById('reg-tree');
    if (!tree) return;
    tree.innerHTML = '';
    if ((regView==='map' && SF.registerSpace) || !isEditable() || !regGroups.length) {
      renderRegMap();
      syncRegView();
      return;
    }
    var fragment = document.createDocumentFragment();
    var entries = regGroups.map(function (group, index) {
      return { group: group, index: index, interval: regGroupAddressInterval(group) };
    });
    entries.sort(function (a, b) {
      return compareRegIntervals(a.interval, b.interval) || (a.index - b.index);
    });
    var overlaps = markRegOverlaps(entries);
    entries.forEach(function (entry, index) {
      fragment.appendChild(regGroupNode(entry.group, overlaps[index]));
    });
    tree.appendChild(fragment);
    renderRegMap();
    syncRegView();
  }
  function commitRegisters(message) {
    if (!isEditable()) return;
    var next = SF.regmap.rewrite(markdownNow(), regGroups);
    regParsedMd = next;
    replaceMarkdown(next);
    renderRegTree();
    updateRegBadge();
    if (message) SF.toast(message);
  }
  function captureRegInsertPoint() {
    var sel = window.getSelection();
    var node = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    var block = el && el.closest
      ? el.closest('p,div,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,pre,figure,table')
      : null;
    if (!block || block === doc || !doc.contains(block)) block = doc.lastElementChild;
    if (block && block.closest) {
      var cell = block.closest('li,td,th');
      if (cell) block = cell.closest('ul,ol,table') || cell;
    }
    return { anchor: block || null };
  }

  function regGroupAtSelection() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.anchorNode || !doc.contains(sel.anchorNode)) return null;
    var node = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentNode : sel.anchorNode;
    var figure = node && node.closest ? node.closest('figure.regmap') : null;
    if (!figure) return null;
    refreshRegisterData();
    return findRegGroup(figure.getAttribute('data-regmap-group-id'));
  }

  function regInsertTarget(group) {
    var figure = SF.regmap.renderFigure(group);
    var point = regInsertPending && regInsertPending.point;
    var anchor = point && point.anchor;
    if (anchor && anchor.parentNode && doc.contains(anchor)) {
      anchor.parentNode.insertBefore(figure, anchor.nextSibling);
    } else {
      doc.appendChild(figure);
    }
    return figure;
  }

  function finishRegInsert(group, message) {
    if (!group) return;
    if (!findRegGroup(group.id)) regGroups.push(group);
    regInsertTarget(group);
    mdDirty = true;
    current.md = markdownNow();
    regParsedMd = current.md;
    markDirty();
    scheduleSave();
    renderRegTree();
    updateRegBadge();
    regInsertPending = null;
    if (message) SF.toast(message);
  }

  function cancelRegInsert() {
    var pending = regInsertPending;
    if (!pending) return;
    if (pending.group) {
      regGroups = regGroups.filter(function (item) { return item.id !== pending.group.id; });
    }
    regInsertPending = null;
    renderRegTree();
    updateRegBadge();
  }

  function beginRegInsert(kind) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    refreshRegisterData();
    var groupAtCursor = regGroupAtSelection();
    var point = captureRegInsertPoint();
    if (kind === 'group' || !groupAtCursor) {
      var group = SF.regmap.newGroup('默认外设');
      var table = null;
      if (kind === 'table') {
        table = SF.regmap.newTable('默认地址块');
        group.tables.push(table);
      } else if (kind === 'register') {
        table = SF.regmap.newTable('默认地址块');
        group.tables.push(table);
      }
      regInsertPending = { kind: kind, point: point, group: group, table: table };
      regGroups.push(group);
      if (kind === 'group') {
        openRegGroupEditor(group);
      } else if (kind === 'table') {
        openRegTableEditor(group.id, table.id);
      } else {
        regTableEdit = { groupId: group.id, tableId: table.id, isNew: false, draft: table };
        openRegisterEditor(-1);
      }
      return;
    }
    if (kind === 'table') {
      openRegTableEditor(groupAtCursor.id, '', '默认地址块');
      return;
    }
    var lastTable = groupAtCursor.tables.length
      ? groupAtCursor.tables[groupAtCursor.tables.length - 1] : null;
    var tempTable = false;
    if (!lastTable) {
      lastTable = SF.regmap.newTable('默认地址块');
      groupAtCursor.tables.push(lastTable);
      tempTable = true;
    }
    regInsertPending = {
      kind: 'register', inside: true, point: null,
      group: groupAtCursor, table: lastTable, tempTable: tempTable
    };
    regTableEdit = {
      groupId: groupAtCursor.id, tableId: lastTable.id,
      isNew: false, draft: lastTable
    };
    openRegisterEditor(-1);
  }

  async function jumpToRegister(groupId, tableId) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    captureNavLocation();
    if (view !== 'wysiwyg') await setView('wysiwyg');
    var figures = SF.$$('[data-regmap-group-id]', doc);
    var figure = null;
    for (var i = 0; i < figures.length; i++) {
      if (figures[i].getAttribute('data-regmap-group-id') === groupId) { figure = figures[i]; break; }
    }
    if (!figure) { SF.toast('未在正文中找到该外设'); return; }
    var target = figure;
    if (tableId) {
      var tables = SF.$$('[data-regmap-table-id]', figure);
      for (var j = 0; j < tables.length; j++) {
        if (tables[j].getAttribute('data-regmap-table-id') === tableId) { target = tables[j]; break; }
      }
    }
    centerEditorTarget(target);
    figure.classList.remove('regmap-flash');
    void figure.offsetWidth;
    figure.classList.add('regmap-flash');
    setTimeout(function () { figure.classList.remove('regmap-flash'); }, 1400);
  }

  function deleteRegGroup(group) {
    if (!group) return;
    if (!window.confirm('删除外设「' + group.name + '」及其全部地址块？')) return;
    regGroups = regGroups.filter(function (item) { return item.id !== group.id; });
    commitRegisters('已删除外设');
  }
  function deleteRegTable(group, table) {
    if (!group || !table) return;
    if (!window.confirm('删除地址块「' + table.name + '」（' + table.registers.length + ' 项）？')) return;
    group.tables = group.tables.filter(function (item) { return item.id !== table.id; });
    commitRegisters('已删除地址块');
  }
  function onRegTreeClick(event) {
    if (regJustDragged) return;
    if (event.target.closest && event.target.closest('input,select,textarea')) return;
    var action = event.target.closest ? event.target.closest('[data-reg-action]') : null;
    if (action) {
      event.stopPropagation();
      var kind = action.getAttribute('data-reg-action');
      var groupId = action.getAttribute('data-group-id');
      var tableId = action.getAttribute('data-table-id') || '';
      var group = findRegGroup(groupId);
      if (!group) return;
      if (kind === 'table-add') openRegTableEditor(groupId, null);
      else if (kind === 'group-edit') openRegGroupEditor(group);
      else if (kind === 'group-del') deleteRegGroup(group);
      else if (kind === 'table-edit') openRegTableEditor(groupId, tableId);
      else if (kind === 'table-del') deleteRegTable(group, findRegTable(groupId, tableId));
      return;
    }
    var item = event.target.closest ? event.target.closest('.reg-table-item') : null;
    if (item) {
      jumpToRegister(item.getAttribute('data-group-id'), item.getAttribute('data-table-id'));
      return;
    }
    var head = event.target.closest ? event.target.closest('.reg-group-head') : null;
    if (head) jumpToRegister(head.getAttribute('data-group-id'), null);
  }
  function onRegTreeDblClick(event) {
    if (event.target.closest && event.target.closest('input,select,textarea')) return;
    var item = event.target.closest ? event.target.closest('.reg-table-item') : null;
    if (item) {
      openRegTableEditor(item.getAttribute('data-group-id'), item.getAttribute('data-table-id'));
      return;
    }
    var head = event.target.closest ? event.target.closest('.reg-group-head') : null;
    if (head) {
      var group = findRegGroup(head.getAttribute('data-group-id'));
      if (group) openRegGroupEditor(group);
    }
  }

  function onRegTreeChange(event) {
    var input = event.target.closest ? event.target.closest('[data-reg-group-base]') : null;
    if (!input) return;
    var group = findRegGroup(input.getAttribute('data-reg-group-base'));
    if (!group) return;
    var value = input.value.trim();
    if (value === group.base) return;
    group.base = value;
    commitRegisters('已更新基地址');
  }

  function clearRegDropMarks() {
    SF.$$('#reg-tree .drop-before, #reg-tree .drop-after, #reg-tree .drop-inside').forEach(function (node) {
      node.classList.remove('drop-before', 'drop-after', 'drop-inside');
    });
  }
  function clearRegDrag() {
    if (regDragEl) regDragEl.classList.remove('reg-drag-src');
    document.body.classList.remove('reg-dragging');
    clearRegDropMarks();
    regDrag = null;
    regDrop = null;
    regDragPoint = null;
    regDragEl = null;
    regDragRaf = 0;
  }
  function onRegDragStart(event) {
    if (event.target.closest && event.target.closest('.reg-act,input,select,textarea')) return;
    var item = event.target.closest ? event.target.closest('.reg-table-item') : null;
    var head = event.target.closest ? event.target.closest('.reg-group-head') : null;
    if (item) {
      regDrag = {
        type: 'table',
        groupId: item.getAttribute('data-group-id'),
        tableId: item.getAttribute('data-table-id')
      };
      regDragEl = item;
    } else if (head) {
      regDrag = { type: 'group', groupId: head.getAttribute('data-group-id'), tableId: '' };
      regDragEl = head;
    } else {
      return;
    }
    regJustDragged = false;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      try { event.dataTransfer.setData('text/plain', JSON.stringify(regDrag)); } catch (e) {}
    }
    regDragEl.classList.add('reg-drag-src');
    document.body.classList.add('reg-dragging');
    event.stopPropagation();
  }
  function updateRegDrop() {
    clearRegDropMarks();
    regDrop = null;
    if (!regDrag || !regDragPoint) return;
    var tree = document.getElementById('reg-tree');
    if (!tree || !tree.contains(regDragPoint.target)) return;
    var item = regDragPoint.target.closest ? regDragPoint.target.closest('.reg-table-item') : null;
    var head = regDragPoint.target.closest ? regDragPoint.target.closest('.reg-group-head') : null;
    var groupEl = regDragPoint.target.closest ? regDragPoint.target.closest('.reg-group') : null;
    if (item) {
      if (regDrag.type === 'table' &&
        item.getAttribute('data-group-id') === regDrag.groupId &&
        item.getAttribute('data-table-id') === regDrag.tableId) return;
      var itemRect = item.getBoundingClientRect();
      var before = layoutPointerY(regDragPoint.clientY) < itemRect.top + itemRect.height / 2;
      item.classList.add(before ? 'drop-before' : 'drop-after');
      regDrop = {
        type: 'table',
        groupId: item.getAttribute('data-group-id'),
        tableId: item.getAttribute('data-table-id'),
        position: before ? 'before' : 'after'
      };
      return;
    }
    if (head) {
      var groupId = head.getAttribute('data-group-id');
      if (regDrag.type === 'group') {
        if (groupId === regDrag.groupId) return;
        var headRect = head.getBoundingClientRect();
        var insertBefore = layoutPointerY(regDragPoint.clientY) < headRect.top + headRect.height / 2;
        head.classList.add(insertBefore ? 'drop-before' : 'drop-after');
        regDrop = { type: 'group', groupId: groupId, position: insertBefore ? 'before' : 'after' };
      } else if (groupEl) {
        groupEl.classList.add('drop-inside');
        regDrop = { type: 'table-to-group', groupId: groupId, position: 'end' };
      }
      return;
    }
    if (groupEl && regDrag.type === 'table') {
      groupEl.classList.add('drop-inside');
      regDrop = { type: 'table-to-group', groupId: groupEl.getAttribute('data-group-id'), position: 'end' };
    }
  }
  function onRegDragOver(event) {
    if (!regDrag) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    regDragPoint = { target: event.target, clientY: event.clientY };
    if (regDragRaf) return;
    regDragRaf = requestAnimationFrame(function () {
      regDragRaf = 0;
      updateRegDrop();
    });
  }
  function applyRegDrop() {
    if (!regDrag || !regDrop) return;
    if (regDrag.type === 'group' && regDrop.type === 'group') {
      var sourceGroup = findRegGroup(regDrag.groupId);
      var targetGroup = findRegGroup(regDrop.groupId);
      if (!sourceGroup || !targetGroup || sourceGroup === targetGroup) return;
      regGroups = regGroups.filter(function (item) { return item.id !== sourceGroup.id; });
      var targetIndex = regGroups.indexOf(targetGroup);
      var insertIndex = regDrop.position === 'before' ? targetIndex : targetIndex + 1;
      regGroups.splice(insertIndex, 0, sourceGroup);
      commitRegisters('已调整外设顺序');
      return;
    }
    if (regDrag.type !== 'table') return;
    var fromGroup = findRegGroup(regDrag.groupId);
    if (!fromGroup) return;
    var fromIndex = -1;
    for (var i = 0; i < fromGroup.tables.length; i++) {
      if (fromGroup.tables[i].id === regDrag.tableId) { fromIndex = i; break; }
    }
    if (fromIndex < 0) return;
    var table = fromGroup.tables.splice(fromIndex, 1)[0];
    if (regDrop.type === 'table-to-group') {
      var toGroup = findRegGroup(regDrop.groupId);
      if (!toGroup) { fromGroup.tables.splice(fromIndex, 0, table); return; }
      toGroup.tables.push(table);
      commitRegisters('已移动地址块');
      return;
    }
    var targetGroup = findRegGroup(regDrop.groupId);
    if (!targetGroup) { fromGroup.tables.splice(fromIndex, 0, table); return; }
    var targetIndex2 = -1;
    for (var j = 0; j < targetGroup.tables.length; j++) {
      if (targetGroup.tables[j].id === regDrop.tableId) { targetIndex2 = j; break; }
    }
    if (targetIndex2 < 0) { targetGroup.tables.push(table); }
    else {
      targetGroup.tables.splice(regDrop.position === 'before' ? targetIndex2 : targetIndex2 + 1, 0, table);
    }
    commitRegisters('已移动地址块');
  }
  function onRegDrop(event) {
    if (!regDrag) return;
    event.preventDefault();
    updateRegDrop();
    if (regDrop) applyRegDrop();
    regJustDragged = true;
    clearRegDrag();
    setTimeout(function () { regJustDragged = false; }, 260);
  }

  function cloneJson(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }
  function showRegModal(id) {
    SF.info.hide();
    var modal = document.getElementById(id);
    if (modal) modal.classList.remove('hidden');
  }
  function hideRegModal(id) {
    var modal = document.getElementById(id);
    if (modal) modal.classList.add('hidden');
  }
  function regModalOpen(id) {
    var modal = document.getElementById(id);
    return !!(modal && !modal.classList.contains('hidden'));
  }

  function openRegGroupEditor(group) {
    refreshRegisterData();
    var draft;
    if (group) {
      draft = SF.regmap.serializeGroup(group);
      regGroupPending = { id: group.id, isNew: false };
    } else {
      draft = {
        id: '',
        name: '外设 ' + (regGroups.length + 1),
        base: '',
        size: '',
        width: 32,
        description: ''
      };
      regGroupPending = { id: '', isNew: true };
    }
    document.getElementById('reggroup-title').textContent = group ? '编辑外设' : '新建外设';
    document.getElementById('reggroup-name').value = draft.name || '';
    document.getElementById('reggroup-base').value = draft.base || '';
    document.getElementById('reggroup-size').value = draft.size || '';
    document.getElementById('reggroup-width').value = String(draft.width || 32);
    document.getElementById('reggroup-desc').value = draft.description || '';
    showRegModal('reggroup-editor');
    var nameEl = document.getElementById('reggroup-name');
    nameEl.focus();
    nameEl.select();
  }
  function closeRegGroupEditor() {
    if (regInsertPending && regInsertPending.kind === 'group' && !regInsertFinishing) cancelRegInsert();
    hideRegModal('reggroup-editor');
    regGroupPending = null;
  }
  function saveRegGroupEditor() {
    if (!regGroupPending) return;
    var name = document.getElementById('reggroup-name').value.trim() || '外设';
    var base = document.getElementById('reggroup-base').value.trim();
    var size = document.getElementById('reggroup-size').value.trim();
    var width = parseInt(document.getElementById('reggroup-width').value, 10) || 32;
    var description = document.getElementById('reggroup-desc').value.trim();
    if (regGroupPending.isNew) {
      var created = SF.regmap.newGroup(name);
      created.base = base;
      created.size = size;
      created.width = width;
      created.description = description;
      regGroups.push(created);
      closeRegGroupEditor();
      commitRegisters('已新建外设「' + name + '」');
      return;
    }
    var group = findRegGroup(regGroupPending.id);
    if (!group) { closeRegGroupEditor(); return; }
    group.name = name;
    group.base = base;
    group.size = size;
    group.width = width;
    group.description = description;
    var wasInsert = !!(regInsertPending && regInsertPending.kind === 'group');
    regInsertFinishing = wasInsert;
    closeRegGroupEditor();
    regInsertFinishing = false;
    if (wasInsert) finishRegInsert(group, '已插入外设「' + name + '」');
    else commitRegisters('已更新外设');
  }

  function openRegTableEditor(groupId, tableId, defaultName) {
    refreshRegisterData();
    var group = findRegGroup(groupId);
    if (!group) { SF.toast('外设不存在'); return; }
    var table = tableId ? findRegTable(groupId, tableId) : null;
    var draft = table ? SF.regmap.normalizeTable(cloneJson(table)) :
      SF.regmap.newTable(defaultName || ('地址块 ' + (group.tables.length + 1)));
    if (!table) draft.base = '';
    regTableEdit = {
      groupId: groupId,
      tableId: table ? table.id : '',
      isNew: !table,
      draft: draft
    };
    document.getElementById('regtable-title').textContent = table ? '编辑地址块' : '新建地址块';
    document.getElementById('regtable-name').value = draft.name || '';
    var baseInput = document.getElementById('regtable-base');
    baseInput.value = draft.base || '';
    baseInput.placeholder = group.base ? '默认：' + group.base : '例如：0x40000000';
    document.getElementById('regtable-desc').value = draft.description || '';
    var origin=document.getElementById('regtable-origin');
    origin.value=draft.offsetOrigin||'';
    document.getElementById('regtable-length').value=draft.byteLength??'';
    origin.onchange=baseInput.oninput=function() {
      document.getElementById('regtable-legacy').hidden=!!origin.value || !baseInput.value || !group.base ||
        SF.spaceModel.integer(baseInput.value)===SF.spaceModel.integer(group.base);
    };
    origin.onchange();
    var splitSelect = document.getElementById('regtable-split');
    if (splitSelect) {
      var currentSplit = parseInt(draft.splitBytes, 10) || 0;
      splitSelect.value = String(currentSplit);
    }
    renderRegTableRows();
    showRegModal('regtable-editor');
    var nameEl = document.getElementById('regtable-name');
    nameEl.focus();
    nameEl.select();
  }
  function closeRegTableEditor() {
    if (regInsertPending && regInsertPending.kind === 'table' && !regInsertFinishing) cancelRegInsert();
    hideRegModal('regtable-editor');
    var rows=document.getElementById('regtable-rows');
    rows.onscroll=null;rows.replaceChildren();
    regTableEdit = null;
    regRegisterEdit = null;
  }
  function regAddressNumber(value) {
    var textValue = String(value == null ? '' : value).trim().replace(/_/g, '')
      .replace(/[–—−]/g, '-');
    if (!textValue) return NaN;
    var hex = /^(-?)0x([0-9a-f]+)$/i.exec(textValue);
    if (hex) return (hex[1] ? -1 : 1) * parseInt(hex[2], 16);
    if (/^-?\d+$/.test(textValue)) return parseInt(textValue, 10);
    return NaN;
  }
  function regAddressSpan(value) {
    var textValue = String(value == null ? '' : value).trim().replace(/_/g, '')
      .replace(/[–—−]/g, '-');
    var pair = /^(-?(?:0x[0-9a-f]+|\d+))\s*-\s*(-?(?:0x[0-9a-f]+|\d+))$/i.exec(textValue);
    if (pair) {
      var first = regAddressNumber(pair[1]);
      var second = regAddressNumber(pair[2]);
      if (isFinite(first) && isFinite(second)) {
        return { start: Math.min(first, second), end: Math.max(first, second) };
      }
    }
    var single = regAddressNumber(textValue);
    return isFinite(single) ? { start: single, end: single } : null;
  }
  function registerAddressInterval(register, base) {
    if (!register) return null;
    var offset = regAddressNumber(register.offset);
    if (!isFinite(offset) && register.range) {
      var fallbackRange = regAddressSpan(register.range);
      if (fallbackRange) offset = fallbackRange.start;
    }
    if (!isFinite(offset)) return null;
    var add = isFinite(base) ? base : 0;
    var start = offset, end = offset;
    if (register.range) {
      var range = regAddressSpan(register.range);
      if (range) { start = range.start; end = range.end; }
    }
    if (start === end && !register.range) {
      var bytes = Math.max(1, Math.ceil((parseInt(register.width, 10) || 32) / 8));
      end = offset + bytes - 1;
    }
    return { start: add + Math.min(start, end), end: add + Math.max(start, end) };
  }
  function markRegOverlaps(entries) {
    // Start-sorted intervals. Any new overlap reaches the previous max end.
    var flags = new Array(entries.length).fill(false), far = -1;
    entries.forEach(function (entry,i) {
      if (!entry.interval) return;
      if (far>=0 && regIntervalsOverlap(entries[far].interval,entry.interval)) flags[i]=flags[far]=true;
      if (far<0 || entry.interval.end>entries[far].interval.end) far=i;
    });
    return flags;
  }
  function regIntervalsOverlap(a, b) {
    return !!(a && b && a.start <= b.end && b.start <= a.end);
  }
  function regGroupAddressInterval(group) {
    if (!group) return null;
    var base = regAddressNumber(group.base);
    var start = Infinity, end = -Infinity;
    (group.tables || []).forEach(function (table) {
      var tableBase = regAddressNumber(table.offsetOrigin==='peripheral'?group.base:SF.regmap.blockBase(group,table));
      if (!isFinite(tableBase)) tableBase = isFinite(base) ? base : 0;
      (table.registers || []).forEach(function (register) {
        var interval = registerAddressInterval(register, tableBase);
        if (!interval) return;
        start = Math.min(start, interval.start);
        end = Math.max(end, interval.end);
      });
    });
    if (group.size) {
      var bounds=SF.spaceModel?.windowAt(group,SF.spaceModel.integer(group.base));
      if(bounds) {
        start=Math.min(start,Number(bounds.lo));
        end=Math.max(end,Number(bounds.hi));
      }
    }
    if (!isFinite(start) || !isFinite(end)) {
      return isFinite(base) ? { start: base, end: base } : null;
    }
    if (isFinite(base)) start = Math.min(start, base);
    return { start: start, end: end };
  }
  function compareRegIntervals(a, b) {
    if (a && b) {
      if (a.start !== b.start) return a.start - b.start;
      if (a.end !== b.end) return a.end - b.end;
      return 0;
    }
    if (a) return -1;
    if (b) return 1;
    return 0;
  }
  function renderRegTableRows() {
    var host = document.getElementById('regtable-rows');
    if (!host || !regTableEdit) return;
    var initialTop=host.scrollTop;
    host.onscroll=null;host.replaceChildren();host.classList.remove('windowed');
    var draft = regTableEdit.draft;
    var countEl = document.getElementById('regtable-count');
    if (countEl) countEl.textContent = draft.registers.length + ' 个寄存器';
    if (!draft.registers.length) {
      host.appendChild(regEl('div', 'reg-empty-group', '还没有寄存器，点击「＋ 寄存器」添加。'));
      return;
    }
    var entries = draft.registers.map(function (register, index) {
      return { register: register, index: index, interval: registerAddressInterval(register, 0) };
    });
    entries.sort(function (a, b) {
      return compareRegIntervals(a.interval, b.interval) || (a.index - b.index);
    });
    var overlaps = markRegOverlaps(entries);
    function makeRow(entry, listIndex) {
      var register = entry.register;
      var index = entry.index;
      var row = regEl('div', 'regrow' + (overlaps[listIndex] ? ' reg-overlap' : ''));
      row.appendChild(regEl('span', 'regrow-offset', register.offset || '—'));
      row.appendChild(regEl('span', 'regrow-name', register.name || '未命名寄存器'));
      var meta = [];
      meta.push((register.width || 32) + ' 位');
      if (register.access) meta.push(register.access);
      if (register.reset) meta.push('复位 ' + register.reset);
      if (register.fields && register.fields.length) meta.push(register.fields.length + ' 位域');
      row.appendChild(regEl('span', 'regrow-meta', meta.join(' · ')));
      if (overlaps[listIndex]) {
        var overlap = regEl('span', 'regrow-overlap', '地址重叠');
        overlap.title = '这个寄存器的地址范围与其他寄存器重叠';
        row.appendChild(overlap);
      }
      var actions = regEl('div', 'regrow-actions');
      var edit = regEl('button', 'reg-act', '✎');
      edit.type = 'button';
      edit.title = '编辑寄存器';
      edit.addEventListener('click', function (event) {
        event.stopPropagation();
        openRegisterEditor(index);
      });
      var del = regEl('button', 'reg-act', '×');
      del.type = 'button';
      del.title = '删除寄存器';
      del.addEventListener('click', function (event) {
        event.stopPropagation();
        draft.registers.splice(index, 1);
        renderRegTableRows();
      });
      actions.appendChild(edit);
      actions.appendChild(del);
      row.appendChild(actions);
      row.addEventListener('click', function () { openRegisterEditor(index); });
      return row;
    }
    if(entries.length<=240) {
      entries.forEach(function(entry,i){host.append(makeRow(entry,i));});
      return;
    }
    host.classList.add('windowed');
    var spacer=regEl('div'), slice=regEl('div');
    spacer.style.height=(entries.length*40)+'px';
    host.append(spacer,slice);
    var start=-1;
    function render() {
      var first=Math.max(0,Math.floor(host.scrollTop/40)-8);
      if(first===start) return;
      start=first;
      var end=Math.min(entries.length,first+Math.ceil(innerHeight*.44/40)+18);
      var fragment=document.createDocumentFragment();
      for(var i=first;i<end;i++) {
        var item=makeRow(entries[i],i);
        item.style.top=(i*40)+'px';fragment.append(item);
      }
      slice.replaceChildren(fragment);
    }
    host.onscroll=render;
    host.scrollTop=initialTop;render();
  }
  function saveRegTableEditor() {
    if (!regTableEdit) return;
    var name = document.getElementById('regtable-name').value.trim() || '地址块';
    var length=document.getElementById('regtable-length').value.trim();
    var origin=document.getElementById('regtable-origin').value;
    if(length && !SF.spaceModel.integer(length)) {
      SF.toast('地址块长度应是正整数');document.getElementById('regtable-length').focus();return;
    }
    if(length) regTableEdit.draft.byteLength=length;
    else delete regTableEdit.draft.byteLength;
    if(origin) regTableEdit.draft.offsetOrigin=origin;
    else delete regTableEdit.draft.offsetOrigin;
    regTableEdit.draft.name = name;
    regTableEdit.draft.base = document.getElementById('regtable-base').value.trim();
    regTableEdit.draft.description = document.getElementById('regtable-desc').value.trim();
    var splitSelect = document.getElementById('regtable-split');
    var splitBytes = splitSelect ? parseInt(splitSelect.value, 10) || 0 : 0;
    if ([1, 2, 4, 8].indexOf(splitBytes) < 0) splitBytes = 0;
    regTableEdit.draft.splitBytes = splitBytes;
    regTableEdit.draft.registers.sort(function (a, b) {
      return compareRegIntervals(registerAddressInterval(a, 0), registerAddressInterval(b, 0));
    });
    var group = findRegGroup(regTableEdit.groupId);
    if (!group) { closeRegTableEditor(); return; }
    if (regTableEdit.isNew) {
      group.tables.push(regTableEdit.draft);
    } else {
      for (var i = 0; i < group.tables.length; i++) {
        if (group.tables[i].id !== regTableEdit.tableId) continue;
        group.tables[i] = regTableEdit.draft;
        break;
      }
    }
    var wasInsert = !!(regInsertPending && regInsertPending.kind === 'table');
    regInsertFinishing = wasInsert;
    closeRegTableEditor();
    regInsertFinishing = false;
    if (wasInsert) finishRegInsert(group, '已插入地址块「' + name + '」');
    else commitRegisters('已保存地址块「' + name + '」');
  }

  function fieldInput(key, value, placeholder, type) {
    var input = document.createElement('input');
    input.type = type || 'text';
    input.setAttribute('data-k', key);
    input.placeholder = placeholder || '';
    input.value = value == null ? '' : value;
    if (type === 'number') {
      input.min = '1';
      input.max = '128';
      input.step = '1';
    }
    return input;
  }
  function addRegFieldRow(field, defaultWidth) {
    var host = document.getElementById('regfield-rows');
    if (!host) return;
    field = field || {};
    var row = regEl('div', 'regfield-row');
    row.original=field;
    row.draggable = true;
    row.setAttribute('draggable', 'true');
    var handle = regEl('span', 'regfield-drag', '⋮⋮');
    handle.title = '拖动调整位域顺序（上=高位）';
    row.appendChild(handle);
    row.appendChild(fieldInput('width', field.width || defaultWidth || 1, '位宽', 'number'));
    row.appendChild(fieldInput('name', field.name, '位域名'));
    var access=regAccessSelect(field.access || 'RW');
    if(!field.access && field.bits) {
      access.prepend(new Option('继承',''));
      access.value='';
    }
    row.appendChild(access);
    row.appendChild(fieldInput('reset', field.reset, '复位值'));
    row.appendChild(fieldInput('description', field.description, '描述'));
    var enums=fieldInput('enums',SF.regmap.enumText(field),'0=关闭; 1=开启');
    enums.title='以分号分隔，例 0=关闭; 1=开启 | 同步采样';
    row.appendChild(enums);
    var bits=fieldInput('bits','','自动');
    bits.className='regfield-bits';
    bits.addEventListener('input',function() {
      var pinned=SF.regmap.bitsRange(bits.value);
      if(pinned) row.querySelector('[data-k="width"]').value=pinned.high-pinned.low+1;
    });
    row.querySelector('[data-k="width"]').addEventListener('input',function(){bits.value='';});
    row.appendChild(bits);
    var del = document.createElement('button');
    del.type = 'button';
    del.textContent = '×';
    del.title = '删除该位域';
    del.addEventListener('click', function () {
      if (row.parentNode) row.parentNode.removeChild(row);
      updateRegFieldRanges();
    });
    row.appendChild(del);
    host.appendChild(row);
  }
  function renderRegFieldRows(fields, defaultWidth) {
    var host = document.getElementById('regfield-rows');
    if (!host) return;
    host.innerHTML = '';
    var list = fields && fields.length ? fields : [{ width: defaultWidth || 1 }];
    var cursor=(regRegisterEdit?.draft.width||defaultWidth||32)-1;
    list.forEach(function (field) {
      addRegFieldRow(field, defaultWidth);
      var span=SF.regmap.bitsRange(field.bits);
      if(field.bits && (!span || span.high!==cursor || span.high-span.low+1!==field.width)) {
        host.lastChild.querySelector('[data-k="bits"]').value=field.bits;
      }
      cursor=span?span.low-1:cursor-(+field.width||1);
    });
  }
  function readRegFieldRow(row) {
    function get(key) {
      var input = row.querySelector('[data-k="' + key + '"]');
      return input ? input.value : '';
    }
    var original=row.original||{}, enums=row.querySelector('[data-k="enums"]');
    var result={...original,
      bits:get('bits').trim(),
      width: get('width'),
      name: get('name').trim(),
      access: get('access').trim(),
      reset: get('reset').trim(),
      description: get('description').trim()
    };
    enums.setCustomValidity('');
    if(enums.value!==SF.regmap.enumText(original)) {
      try {
        result.enums=SF.regmap.parseEnums(enums.value);
        delete result.enum;delete result.enumeratedValues;delete result.values;
      } catch(error) {enums.setCustomValidity(error.message);}
    }
    return result;
  }
  function collectRegFields() {
    var fields = [];
    SF.$$('#regfield-rows .regfield-row').forEach(function (row) {
      var field = readRegFieldRow(row);
      if (!field.name && !field.description && !field.bits && !row.original?.bits && !row.querySelector('[data-k="enums"]').value) return;
      fields.push(field);
    });
    return fields;
  }
  function updateRegFieldRanges() {
    var widthEl = document.getElementById('register-width');
    var width = parseInt(widthEl ? widthEl.value : '32', 10);
    if (!isFinite(width) || width < 1) width = 32;
    if (width > 128) width = 128;
    var entries = [];
    SF.$$('#regfield-rows .regfield-row').forEach(function (row) {
      var field = readRegFieldRow(row);
      var bitsEl = row.querySelector('.regfield-bits');
      if (!field.name && !field.description && !field.bits && !row.original?.bits && !row.querySelector('[data-k="enums"]').value) {
        if (bitsEl) bitsEl.placeholder = '自动';
        return;
      }
      entries.push({ row: row, field: field, bitsEl: bitsEl });
    });
    var computed = computeFieldRanges(width, entries.map(function (entry) { return entry.field; }));
    entries.forEach(function (entry, index) {
      var field = computed.fields[index];
      if (!entry.bitsEl) return;
      var range=SF.regmap.bitsRange(field.bits);
      entry.bitsEl.placeholder = field.bits || '—';
      entry.bitsEl.classList.toggle('is-invalid', !range || range.high>=width);
      entry.bitsEl.title = entry.bitsEl.value ? '固定位置，留空恢复自动排列' : '自动计算位号 '+(field.bits||'超出位宽');
    });
    var hint = document.getElementById('register-preview-hint');
    if (hint) {
      var message;
      var issue=SF.regmap.fieldIssues(computed).issues[0];
      if(issue) message=issue.type==='overlap'?'位域相互重叠':'位号超出寄存器范围';
      else if (computed.overflow) {
        message = '位域总宽 ' + computed.total + ' / ' + width + ' 位，超出 ' + computed.overflow + ' 位';
      } else if (computed.remaining) {
        message = '已分配 ' + computed.total + ' / ' + width + ' 位，剩余 ' + computed.remaining + ' 位显示为保留';
      } else {
        message = '已分配 ' + computed.total + ' / ' + width + ' 位';
      }
      hint.textContent = message;
      hint.classList.toggle('warn', !!computed.overflow||!!issue);
    }
    updateRegPreview(width, computed.fields);
  }
  var regPreviewRaf = 0;
  var regFieldDragRow = null;
  var regFieldDrop = null;
  var regFieldPointerOnInput = false;
  function clearRegFieldMarks() {
    SF.$$('#regfield-rows .regfield-row').forEach(function (row) {
      row.classList.remove('drop-before', 'drop-after');
    });
  }
  function bindRegFieldDrag() {
    var host = document.getElementById('regfield-rows');
    if (!host) return;
    host.addEventListener('pointerdown', function (event) {
      regFieldPointerOnInput = !!(event.target.closest &&
        event.target.closest('input,select,textarea,button'));
    });
    host.addEventListener('pointerup', function () {
      setTimeout(function () { regFieldPointerOnInput = false; }, 0);
    });
    host.addEventListener('dragstart', function (event) {
      var row = event.target.closest ? event.target.closest('.regfield-row') : null;
      if (!row) return;
      if (regFieldPointerOnInput) {
        event.preventDefault();
        return;
      }
      regFieldDragRow = row;
      row.classList.add('regfield-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        try { event.dataTransfer.setData('text/plain', 'regfield'); } catch (e) {}
      }
      event.stopPropagation();
    });
    host.addEventListener('dragover', function (event) {
      if (!regFieldDragRow) return;
      event.preventDefault();
      var row = event.target.closest ? event.target.closest('.regfield-row') : null;
      clearRegFieldMarks();
      regFieldDrop = null;
      if (!row || row === regFieldDragRow) return;
      var rect = row.getBoundingClientRect();
      var before = layoutPointerY(event.clientY) < rect.top + rect.height / 2;
      row.classList.add(before ? 'drop-before' : 'drop-after');
      regFieldDrop = { row: row, before: before };
    });
    host.addEventListener('drop', function (event) {
      if (!regFieldDragRow) return;
      event.preventDefault();
      if (regFieldDrop && regFieldDrop.row !== regFieldDragRow) {
        if (regFieldDrop.before) host.insertBefore(regFieldDragRow, regFieldDrop.row);
        else host.insertBefore(regFieldDragRow, regFieldDrop.row.nextSibling);
      }
      if (regFieldDragRow) regFieldDragRow.classList.remove('regfield-dragging');
      clearRegFieldMarks();
      regFieldDragRow = null;
      regFieldDrop = null;
      updateRegFieldRanges();
    });
    host.addEventListener('dragend', function () {
      if (regFieldDragRow) regFieldDragRow.classList.remove('regfield-dragging');
      clearRegFieldMarks();
      regFieldDragRow = null;
      regFieldDrop = null;
      regFieldPointerOnInput = false;
    });
  }
  function scheduleRegPreview() {
    if (regPreviewRaf) return;
    regPreviewRaf = requestAnimationFrame(function () {
      regPreviewRaf = 0;
      updateRegFieldRanges();
    });
  }
  function updateRegPreview(width, fields) {
    var host = document.getElementById('register-preview');
    if (!host) return;
    var register = SF.regmap.normalizeRegister({
      name: document.getElementById('register-name').value.trim() || '新寄存器',
      offset: document.getElementById('register-offset').value.trim(),
      width: width,
      access: document.getElementById('register-access').value,
      reset: document.getElementById('register-reset').value.trim(),
      description: document.getElementById('register-desc').value.trim(),
      fields: fields.map(function (field) {
        return {
          bits: field.bits,
          width: field.width,
          name: field.name,
          access: field.access,
          reset: field.reset,
          description: field.description
        };
      })
    });
    host.innerHTML = '';
    var splitBits = SF.regmap.tableSplitBytes(regTableEdit && regTableEdit.draft) * 8;
    host.appendChild(SF.regmap.renderRegisterGraphic(register, { splitBits: splitBits }));
  }
  function sortRegFields(fields) {
    return (fields || []).slice().sort(function (a, b) {
      var ra = SF.regmap.bitsRange(a.bits);
      var rb = SF.regmap.bitsRange(b.bits);
      if (ra && rb) return rb.high - ra.high || rb.low - ra.low;
      if (ra) return -1;
      if (rb) return 1;
      return 0;
    });
  }
  function openRegisterEditor(index) {
    if (!regTableEdit) return;
    var draft = index >= 0 ?
      SF.regmap.normalizeRegister(cloneJson(regTableEdit.draft.registers[index])) :
      SF.regmap.newRegister();
    var group = findRegGroup(regTableEdit.groupId);
    if (index < 0 && group && group.width) draft.width = group.width;
    draft.fields = sortRegFields(draft.fields);
    draft.fields.forEach(function (field) {
      if (!field.width) {
        var range = SF.regmap.bitsRange(field.bits);
        if (range) field.width = range.high - range.low + 1;
      }
    });
    regRegisterEdit = { index: index, draft: draft };
    document.getElementById('register-title').textContent =
      index >= 0 ? '编辑寄存器' : '新建寄存器';
    document.getElementById('register-name').value = draft.name || '';
    document.getElementById('register-offset').value =
      draft.range || draft.offset || '';
    var widthEl = document.getElementById('register-width');
    widthEl.value = String(draft.width || 32);
    setSelectValue(document.getElementById('register-access'), draft.access || 'RW');
    document.getElementById('register-reset').value = draft.reset || '';
    document.getElementById('register-desc').value = draft.description || '';
    renderRegFieldRows(draft.fields, (group && group.width) || draft.width || 32);
    showRegModal('register-editor');
    updateRegFieldRanges();
    var nameEl = document.getElementById('register-name');
    nameEl.focus();
    nameEl.select();
  }
  function closeRegisterEditor() {
    if (regInsertPending && regInsertPending.kind === 'register' && !regInsertFinishing) {
      if (regInsertPending.inside) {
        if (regInsertPending.tempTable && regInsertPending.group) {
          regInsertPending.group.tables = regInsertPending.group.tables.filter(function (table) {
            return table.id !== regInsertPending.table.id;
          });
        }
        regInsertPending = null;
      } else {
        cancelRegInsert();
      }
    }
    hideRegModal('register-editor');
    regRegisterEdit = null;
  }
  function saveRegisterEditor() {
    if (!regRegisterEdit || !regTableEdit) return;
    var name = document.getElementById('register-name').value.trim();
    var offset = document.getElementById('register-offset').value.trim();
    if (!name && !offset) {
      SF.toast('请填写寄存器名称或偏移地址');
      document.getElementById('register-name').focus();
      return;
    }
    var width = parseInt(document.getElementById('register-width').value, 10) || 32;
    if (width < 1) width = 1;
    if (width > 128) width = 128;
    var fields = collectRegFields();
    var invalid=document.querySelector('#register-editor input:invalid');
    if(invalid) {invalid.reportValidity();return;}
    var computed = computeFieldRanges(width, fields);
    var issue=SF.regmap.fieldIssues(computed).issues[0];
    if(issue || fields.some(field=>!SF.regmap.bitsRange(field.bits))) {
      SF.toast(issue?.type==='overlap'?'位域相互重叠，请调整位号':'请检查位号格式或位宽，例 7:4');
      return;
    }
    if (computed.overflow) {
      SF.toast('位域总宽 ' + computed.total + ' 位，超过寄存器位宽 ' + width + ' 位');
      return;
    }
    var draft = SF.regmap.normalizeRegister({
      ...regRegisterEdit.draft,range:'',
      name: name,
      offset: offset,
      width: width,
      access: document.getElementById('register-access').value,
      reset: document.getElementById('register-reset').value,
      description: document.getElementById('register-desc').value,
      fields: computed.fields
    });
    if (regRegisterEdit.index >= 0) {
      regTableEdit.draft.registers[regRegisterEdit.index] = draft;
    } else {
      regTableEdit.draft.registers.push(draft);
    }
    var pending = regInsertPending && regInsertPending.kind === 'register' ? regInsertPending : null;
    regInsertFinishing = !!pending;
    closeRegisterEditor();
    regInsertFinishing = false;
    if (pending) {
      if (pending.inside) {
        regInsertPending = null;
        commitRegisters('已插入寄存器「' + (draft.name || draft.offset) + '」');
      } else {
        finishRegInsert(pending.group, '已插入寄存器「' + (draft.name || draft.offset) + '」');
      }
      return;
    }
    renderRegTableRows();
  }

  function populateRegImportGroups() {
    var select = document.getElementById('regimport-group');
    if (!select) return;
    select.innerHTML = '';
    regGroups.forEach(function (group) {
      var option = document.createElement('option');
      option.value = group.id;
      option.textContent = group.name;
      select.appendChild(option);
    });
    var option = document.createElement('option');
    option.value = '__new__';
    option.textContent = '＋ 新建外设';
    select.appendChild(option);
    select.value = regGroups.length ? regGroups[0].id : '__new__';
  }
  function openRegImport() {
    refreshRegisterData();
    populateRegImportGroups();
    document.getElementById('regimport-name').value = '导入地址块 ' + (regGroups.length + 1);
    showRegModal('regimport-editor');
    var textEl = document.getElementById('regimport-text');
    textEl.focus();
    textEl.select();
  }
  function closeRegImport() {
    hideRegModal('regimport-editor');
  }
  function runRegImport() {
    var source = document.getElementById('regimport-text').value;
    if (!source.trim()) { SF.toast('请先粘贴地址块或代码'); return; }
    var registers = SF.regmap.parseRegisterText(source);
    if (!registers.length) {
      SF.toast('未识别到寄存器，请检查格式');
      return;
    }
    var groupId = document.getElementById('regimport-group').value;
    var group = findRegGroup(groupId);
    if (!group) {
      group = SF.regmap.newGroup('导入外设');
      regGroups.push(group);
    }
    var tableName = document.getElementById('regimport-name').value.trim() || '导入地址块';
    var used = Object.create(null);
    group.tables.forEach(function (table) { used[table.name] = true; });
    if (used[tableName]) {
      var baseName = tableName;
      var n = 2;
      while (used[baseName + ' ' + n]) n += 1;
      tableName = baseName + ' ' + n;
    }
    var table = SF.regmap.newTable(tableName);
    table.registers = registers;
    group.tables.push(table);
    closeRegImport();
    commitRegisters('已识别 ' + registers.length + ' 个寄存器并插入「' + tableName + '」');
  }

  function exportRegisters(format) {
    var groups = refreshRegisterData();
    if (!groups.length) {
      /* v1.33.0 D.1 失败边界：WaveDrom reg 导出对空文档给更具体的提示（其余格式沿用原文案）。 */
      SF.toast(format === 'wavedrom-reg'
        ? '当前文档没有 regmap 块'
        : '当前文档还没有寄存器定义');
      return;
    }
    var base = String(current.title || '寄存器').replace(/\.[^.]+$/, '');
    var stem = base.replace(/[\\/:*?"<>|]/g, '_') + '-寄存器';
    if (format === 'md') {
      writeExportFile(stem + '.md',
        SF.regmap.toMarkdown(groups, { title: base + ' 寄存器手册' }),
        'text/markdown');
      return;
    }
    if (format === 'html') {
      ensureDocCss().then(function () {
        var html = SF.regmap.toHtml(groups, {
          title: base + ' 寄存器手册',
          css: docCss,
          theme: read('sf-desk-theme') || (SF.DEFAULT_THEME || 'dark-modern')
        });
        writeExportFile(stem + '.html', html, 'text/html');
      });
      return;
    }
    if (format === 'xlsx') {
      if (!api.available) { SF.toast('Excel 导出需要桌面端'); return; }
      var root = workspace.getRoot();
      if (!root) { SF.toast('请先打开工作区'); return; }
      api.exportRegmapXlsx(root, stem + '.xlsx', JSON.stringify({ groups: groups }))
        .then(function (out) { SF.toast('已导出：' + displayPath(out)); })
        .catch(function (err) {
          SF.toast('导出失败：' + (err && err.message ? err.message : err));
        });
      return;
    }
    var codeSpec = {
      'c-struct': { ext: '-C结构体.h', mime: 'text/x-c' },
      'c-macro': { ext: '-C宏.h', mime: 'text/x-c' },
      'v-struct': { ext: '-Verilog结构体.sv', mime: 'text/x-verilog' },
      'v-macro': { ext: '-Verilog宏.vh', mime: 'text/x-verilog' },
      'uvm-ral': { ext: '-UVM_RAL.sv', mime: 'text/x-systemverilog' },
      /* v1.32.0 D.2：SystemRDL 2.0 片段（上游单一来源，PeakRDL 等工具链可直接吃） */
      'systemrdl': { ext: '-系统RDL.rdl', mime: 'text/plain' },
      /* v1.33.0 D.1：WaveDrom `reg` 位域图源码（JSON 数组，可粘进 ~~~wavedrom 围栏） */
      'wavedrom-reg': { ext: '-WaveDrom-reg.json', mime: 'application/json' }
    }[format];
    if (codeSpec) {
      var codeBody;
      try {codeBody=SF.regmap.toCode(groups,format,{stem:stem,version:appVersionLabel});}
      catch(error) {SF.toast('代码导出失败，'+(error.message||error));return;}
      /* v1.33.0 D.1 失败边界：没有可导出的寄存器时不写空数组文件，提示与「没有 regmap 块」同口径。 */
      if (format === 'wavedrom-reg' && codeBody === '[]\n') {
        SF.toast('当前文档没有 regmap 块');
        return;
      }
      writeExportFile(stem + codeSpec.ext, codeBody, codeSpec.mime);
    }
  }

  function bindRegisters() {
    var tree = document.getElementById('reg-tree');
    if (!tree) return;
    tree.addEventListener('click', onRegTreeClick);
    tree.addEventListener('dblclick', onRegTreeDblClick);
    tree.addEventListener('change', onRegTreeChange);
    tree.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      var input = event.target.closest ? event.target.closest('[data-reg-group-base]') : null;
      if (!input) return;
      event.preventDefault();
      input.blur();
    });
    tree.addEventListener('dragstart', onRegDragStart);
    tree.addEventListener('dragend', clearRegDrag);
    tree.addEventListener('dragover', onRegDragOver);
    tree.addEventListener('dragleave', function (event) {
      if (!event.relatedTarget || !tree.contains(event.relatedTarget)) {
        clearRegDropMarks();
        regDrop = null;
      }
    });
    tree.addEventListener('drop', onRegDrop);
    var mapView = document.getElementById('reg-map');
    if (mapView) mapView.addEventListener('click', onRegMapClick);
    var viewSwitch = document.querySelector('#registers-panel .reg-view-switch');
    if (viewSwitch) {
      viewSwitch.addEventListener('click', function (event) {
        var button = event.target.closest ? event.target.closest('[data-reg-view]') : null;
        if (!button) return;
        event.preventDefault();
        setRegView(button.getAttribute('data-reg-view'));
      });
    }
    /* 文档内容变化（regmap 重渲染/编辑）后补注入折叠按钮；enhance 幂等，不产生额外变更 */
    if (window.MutationObserver && doc) {
      var decorateTimer = 0;
      new window.MutationObserver(function () {
        clearTimeout(decorateTimer);
        decorateTimer = setTimeout(decorateDocRegisters, 120);
      }).observe(doc, { childList: true, subtree: true });
    }
    decorateDocRegisters();
    document.getElementById('btn-reg-group-add').addEventListener('click', function () {
      openRegGroupEditor(null);
    });
    document.getElementById('btn-reg-import').addEventListener('click', openRegImport);
    $$('#registers-panel .reg-export button').forEach(function (button) {
      button.addEventListener('click', function () {
        exportRegisters(button.getAttribute('data-format'));
      });
    });
    /* UVM RAL 菜单项由 JS 运行时注入（不改 ui/index.html），必须在下面的
       [data-code-format] 绑定循环之前插入，否则点击没有监听器。 */
    var codeMenu = document.querySelector('#registers-panel .reg-code-menu');
    if (codeMenu && !codeMenu.querySelector('[data-code-format="uvm-ral"]')) {
      var uvmButton = document.createElement('button');
      uvmButton.type = 'button';
      uvmButton.setAttribute('data-code-format', 'uvm-ral');
      uvmButton.setAttribute('title', '导出 UVM RAL 子集（SystemVerilog）');
      uvmButton.textContent = 'UVM · RAL(.sv)';
      codeMenu.appendChild(uvmButton);
    }
    /* v1.32.0 D.2：SystemRDL 2.0 片段导出，同样运行时注入（不改 ui/index.html），
       必须与 UVM 项一起放在下面的 [data-code-format] 绑定循环之前。 */
    if (codeMenu && !codeMenu.querySelector('[data-code-format="systemrdl"]')) {
      var rdlButton = document.createElement('button');
      rdlButton.type = 'button';
      rdlButton.setAttribute('data-code-format', 'systemrdl');
      rdlButton.setAttribute('title', '导出 SystemRDL 2.0 片段（.rdl，可交给 PeakRDL 等工具链）');
      rdlButton.textContent = 'SystemRDL(.rdl)';
      codeMenu.appendChild(rdlButton);
    }
    /* v1.33.0 D.1：WaveDrom `reg` 位域图源码导出，同样运行时注入（不改 ui/index.html），
       必须与 UVM / SystemRDL 项一起放在下面的 [data-code-format] 绑定循环之前。 */
    if (codeMenu && !codeMenu.querySelector('[data-code-format="wavedrom-reg"]')) {
      var waveButton = document.createElement('button');
      waveButton.type = 'button';
      waveButton.setAttribute('data-code-format', 'wavedrom-reg');
      waveButton.setAttribute('title',
        '导出 WaveDrom reg 位域图源码（JSON，可粘进 ~~~wavedrom 围栏）');
      waveButton.textContent = 'WaveDrom · reg';
      codeMenu.appendChild(waveButton);
    }
    $$('#registers-panel [data-code-format]').forEach(function (button) {
      button.addEventListener('click', function () {
        var more = button.closest('.reg-code-more');
        if (more) more.removeAttribute('open');
        exportRegisters(button.getAttribute('data-code-format'));
      });
    });
    document.getElementById('reggroup-save').addEventListener('click', saveRegGroupEditor);
    document.getElementById('reggroup-cancel').addEventListener('click', closeRegGroupEditor);
    document.getElementById('regtable-save').addEventListener('click', saveRegTableEditor);
    document.getElementById('regtable-cancel').addEventListener('click', closeRegTableEditor);
    document.getElementById('regtable-add-reg').addEventListener('click', function () {
      openRegisterEditor(-1);
    });
    document.getElementById('register-save').addEventListener('click', saveRegisterEditor);
    document.getElementById('register-cancel').addEventListener('click', closeRegisterEditor);
    document.getElementById('regfield-add').addEventListener('click', function () {
      addRegFieldRow({ width: 1 }, 1);
      updateRegFieldRanges();
    });
    document.getElementById('regimport-run').addEventListener('click', runRegImport);
    document.getElementById('regimport-cancel').addEventListener('click', closeRegImport);
    var settingsButton = document.getElementById('btn-settings');
    if (settingsButton) settingsButton.addEventListener('click', openSettings);
    /* 顶栏齿轮：与「设置…」同一个入口 */
    var settingsGear = document.getElementById('btn-settings-gear');
    if (settingsGear) {
      settingsGear.addEventListener('click', function (event) {
        event.preventDefault();
        openSettings();
      });
    }
    var helpButton = document.getElementById('btn-help');
    if (helpButton) helpButton.addEventListener('click', openHelp);
    document.querySelector('.tb-logo')?.addEventListener('click',openHelp);
    var donateRepo = document.getElementById('donate-repo');
    if (donateRepo) {
      donateRepo.addEventListener('click', function (event) {
        event.preventDefault();
        api.openUrl('https://gitee.com/wymvelyaten/tech-writer');
      });
    }
    var helpClose = document.getElementById('help-close');
    if (helpClose) helpClose.addEventListener('click', closeHelp);
    var helpCloseTop = document.getElementById('help-close-top');
    if (helpCloseTop) helpCloseTop.addEventListener('click', closeHelp);
    var helpRepo = document.getElementById('help-repo');
    if (helpRepo) {
      helpRepo.addEventListener('click', function (event) {
        event.preventDefault();
        api.openUrl('https://gitee.com/wymvelyaten/tech-writer');
      });
    }
    document.getElementById('settings-save').addEventListener('click', saveSettings);
    document.getElementById('settings-cancel').addEventListener('click', closeSettings);
    var settingsClose = document.getElementById('settings-close');
    if (settingsClose) settingsClose.addEventListener('click', closeSettings);
    var regEditor = document.getElementById('register-editor');
    regEditor.addEventListener('input', scheduleRegPreview);
    regEditor.addEventListener('change', updateRegFieldRanges);
    bindRegFieldDrag();
    if (SF.regmap.bindHover) SF.regmap.bindHover();
    /* 弹窗的 Esc 放在 window 捕获阶段：计算器 / 查找条 / 标签菜单等 document 捕获监听
       会先吞掉 Esc，导致设置、新建文件等 app 弹窗按 Esc 关不掉。弹窗永远在最上层，
       所以这里优先处理并阻断后续监听。 */
    window.addEventListener('keydown', function (event) {
      if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
      if (event.key !== 'Escape') return;
      if (regModalOpen('temp-import-editor')) {
        event.preventDefault(); event.stopPropagation();
        document.getElementById('temp-import-cancel').click();
      } else if (regModalOpen('new-file-editor')) {
        event.stopPropagation();
        closeNewFileDialog();
      } else if (regModalOpen('node-file-editor')) {
        event.stopPropagation();
        if (kbMap && kbMap.closeFilePicker) kbMap.closeFilePicker();
      } else if (regModalOpen('register-editor')) {
        event.stopPropagation();
        closeRegisterEditor();
      } else if (regModalOpen('regtable-editor')) {
        event.stopPropagation();
        closeRegTableEditor();
      } else if (regModalOpen('reggroup-editor')) {
        event.stopPropagation();
        closeRegGroupEditor();
      } else if (regModalOpen('regimport-editor')) {
        event.stopPropagation();
        closeRegImport();
      } else if (regModalOpen('settings-editor')) {
        event.stopPropagation();
        closeSettings();
      } else if (regModalOpen('help-editor')) {
        event.stopPropagation();
        closeHelp();
      } else if (regModalOpen('cite-editor')) {
        event.stopPropagation();
        closeCiteEditor();
      }
    }, true);
  }

  function refreshFieldPresetOptions() {
    var select = document.getElementById('kb-field-preset');
    if (!select) return;
    Array.prototype.slice.call(select.querySelectorAll('option[data-user-preset]')).forEach(function (option) {
      option.parentNode.removeChild(option);
    });
    var list = kbMap && kbMap.userFieldPresets ? kbMap.userFieldPresets() : [];
    var custom = select.querySelector('option[value="custom"]');
    list.forEach(function (preset) {
      var option = document.createElement('option');
      option.value = preset.id;
      option.textContent = '★ ' + preset.name;
      option.setAttribute('data-user-preset', '1');
      if (custom) select.insertBefore(option, custom);
      else select.appendChild(option);
    });
  }
  function syncGraphSettingsControls() {
    if (!kbMap) return;
    var staticBox = document.getElementById('kb-static');
    if (staticBox && kbMap.staticVisible) staticBox.checked = !!kbMap.staticVisible();
    var dynamicBox = document.getElementById('kb-dynamic');
    if (dynamicBox && kbMap.dynamicVisible) dynamicBox.checked = !!kbMap.dynamicVisible();
    var focusBox = document.getElementById('kb-focus-only');
    if (focusBox && kbMap.focusOnly) focusBox.checked = !!kbMap.focusOnly();
    $$('#settings-editor input[data-level]').forEach(function (box) {
      var level = parseInt(box.getAttribute('data-level'), 10);
      if (kbMap.headingLevelVisible) box.checked = !!kbMap.headingLevelVisible(level);
    });
    var fileLayout = document.getElementById('kb-file-layout');
    if (fileLayout && kbMap.fileLayout) fileLayout.value = kbMap.fileLayout();
    var followBox = document.getElementById('settings-graph-children-follow');
    if (followBox && kbMap.childrenFollow) followBox.checked = !!kbMap.childrenFollow();
    var force = kbMap.forceSettings ? kbMap.forceSettings() : null;
    var modeSelect = document.getElementById('kb-motion-mode');
    if (modeSelect && force) modeSelect.value = force.motionMode === 'still' ? 'still' : 'field';
    var edgeStyle = document.getElementById('kb-edge-style');
    if (edgeStyle && force) edgeStyle.value = force.edgeStyle === 'uniform' ? 'uniform' : 'taper';
    var minimapBox = document.getElementById('kb-minimap-enabled');
    if (minimapBox && force) minimapBox.checked = force.minimapEnabled !== false;
    if (force) {
      fillPaletteOptions(force.palettes, force.palette || 'paper');
      var edgeWidth = document.getElementById('kb-edge-width');
      if (edgeWidth && typeof force.edgeWidth === 'number') edgeWidth.value = String(force.edgeWidth);
      var edgeDecay = document.getElementById('kb-edge-decay');
      if (edgeDecay && typeof force.edgeDecay === 'number') edgeDecay.value = String(force.edgeDecay);
      if (force.nodeShapes) {
        ['note', 'cite', 'basic'].forEach(function (kind) {
          var select = document.getElementById('kb-shape-' + kind);
          if (select && force.nodeShapes[kind]) select.value = String(force.nodeShapes[kind]);
        });
      }
      if (force.edgeScheme) fillEdgeSchemeOptions(force.edgeScheme);
      fieldMatrixState.preset = force.fieldMatrixPreset || 'balanced';
      fieldMatrixState.keys = [];
      fieldMatrixState.values = null;
      refreshFieldPresetOptions();
      var fieldPreset = document.getElementById('kb-field-preset');
      if (fieldPreset) {
        var desired = String(force.fieldMatrixPreset || 'clusters');
        var hasOption = Array.prototype.some.call(fieldPreset.options, function (option) {
          return option.value === desired;
        });
        fieldPreset.value = hasOption ? desired : 'custom';
      }
      var fieldNumbers = {
        'kb-field-reach': force.fieldReach,
        'kb-field-friction': force.fieldFriction,
        'kb-field-anchor': force.fieldAnchor,
        'kb-field-breath': force.fieldBreath
      };
      Object.keys(fieldNumbers).forEach(function (id) {
        var input = document.getElementById(id);
        if (input && typeof fieldNumbers[id] === 'number') input.value = String(fieldNumbers[id]);
      });
      syncGraphForceOutputs();
      renderFieldMatrix();
      renderEdgeMatrix();
      renderHeadingColorSettings();
    }
    syncGraphInteractionControls();
  }
  function fillPaletteOptions(palettes, current) {
    var select = document.getElementById('kb-graph-palette');
    if (!select) return;
    var list = Array.isArray(palettes) && palettes.length ? palettes : [{ key: 'paper', label: '纸墨' }];
    select.textContent = '';
    list.forEach(function (item) {
      var option = document.createElement('option');
      option.value = String(item.key);
      option.textContent = String(item.label || item.key);
      select.appendChild(option);
    });
    select.value = current || 'paper';
  }
  function fillEdgeSchemeOptions(info) {
    var select = document.getElementById('kb-edge-matrix-preset');
    if (!select || !info) return;
    var list = Array.isArray(info.list) ? info.list : [];
    select.textContent = '';
    list.forEach(function (item) {
      var option = document.createElement('option');
      option.value = String(item.key);
      option.textContent = String(item.label || item.key);
      select.appendChild(option);
    });
    select.value = String(info.current || 'semantic');
  }
  function syncGraphInteractionControls() {
    var modeSelect = document.getElementById('kb-motion-mode');
    var followBox = document.getElementById('settings-graph-children-follow');
    var followRow = document.getElementById('settings-graph-children-follow-row');
    var fieldBlock = document.getElementById('settings-kb-field-block');
    if (!modeSelect) return;
    var fieldMode = modeSelect.value !== 'still';
    if (followRow) followRow.style.display = fieldMode ? 'none' : '';
    if (followBox) followBox.disabled = fieldMode;
    if (fieldBlock) fieldBlock.style.display = fieldMode ? '' : 'none';
  }
  function syncGraphForceOutputs() {
    ['kb-field-reach', 'kb-field-friction', 'kb-field-anchor', 'kb-field-breath'].forEach(function (id) {
      var input = document.getElementById(id);
      var output = document.getElementById(id + '-value');
      if (input && output) output.textContent = input.value;
    });
    var edgeWidth = document.getElementById('kb-edge-width');
    var edgeWidthValue = document.getElementById('kb-edge-width-value');
    if (edgeWidth && edgeWidthValue) edgeWidthValue.textContent = Number(edgeWidth.value).toFixed(1);
    var edgeDecay = document.getElementById('kb-edge-decay');
    var edgeDecayValue = document.getElementById('kb-edge-decay-value');
    if (edgeDecay && edgeDecayValue) edgeDecayValue.textContent = Number(edgeDecay.value).toFixed(2);
  }
  var fieldMatrixState = { preset: 'balanced', keys: [], values: null, groups: [], relation: false, branch: null };
  var fieldMatrixApplyTimer = 0;
  var fieldMatrixSelection = { row: -1, col: -1 };
  var fieldMatrixDrag = null;
  var fieldMatrixBound = false;
  var FIELD_MATRIX_MAX_GROUPS = 16;
  function matrixNumber(value) {
    var n = Math.round(Number(value) * 100) / 100;
    if (!isFinite(n) || n === 0) return '0';
    return String(n);
  }
  function matrixCellColor(value) {
    var v = Number(value) || 0;
    var t = Math.pow(Math.min(1, Math.abs(v) / 1.2), 0.75);
    /* 参考 RulesMatrix：中性近黑，负值烧红、正值亮青，数值越大颜色越满。 */
    var neutral = [15, 19, 28];
    var target = v < 0 ? [214, 40, 57] : [6, 182, 212];
    var rgb = [0, 0, 0];
    for (var i = 0; i < 3; i += 1) rgb[i] = Math.round(neutral[i] + (target[i] - neutral[i]) * t);
    var fg = t > 0.32 ? 'rgba(255,255,255,.96)' : 'rgba(226,232,240,.72)';
    return { bg: 'rgb(' + rgb.join(',') + ')', fg: fg };
  }
  var MATRIX_GROUP_DOTS = {
    doc: '#7dd3fc', heading: '#d8a25e', anchor: '#2dd4bf', note: '#60a5fa',
    cite: '#c084fc', file: '#94a3b8', url: '#22d3ee', misc: '#a1a1aa'
  };
  function matrixGroupDot(key) {
    /* 优先用图谱配色写入的 CSS 变量，切配色方案时矩阵色点跟着变。 */
    var fallback = MATRIX_GROUP_DOTS[key] || '#94a3b8';
    return 'var(--graph-type-' + (key || 'misc') + ', ' + fallback + ')';
  }
  function matrixHead(group, extraClass) {
    var head = document.createElement('div');
    head.className = 'kb-matrix-head' + (extraClass ? ' ' + extraClass : '');
    if (group.key) head.setAttribute('data-key', group.key);
    var dot = document.createElement('span');
    dot.className = 'kb-matrix-dot';
    dot.style.background = matrixGroupDot(group.key);
    var name = document.createElement('span');
    name.className = 'kb-matrix-name';
    name.textContent = group.label;
    head.appendChild(dot);
    head.appendChild(name);
    head.title = typeof group.count === 'number'
      ? group.label + '（' + group.count + ' 个节点）'
      : group.label;
    return head;
  }
  function markMatrixCustom() {
    fieldMatrixState.preset = 'custom';
    var presetSelect = document.getElementById('kb-field-preset');
    if (presetSelect) presetSelect.value = 'custom';
  }
  function updateMatrixSlider() {
    var slider = document.getElementById('kb-matrix-value');
    var output = document.getElementById('kb-matrix-value-value');
    var label = document.getElementById('kb-matrix-pair');
    var row = fieldMatrixSelection.row;
    var col = fieldMatrixSelection.col;
    var has = row >= 0 && col >= 0 && fieldMatrixState.values && fieldMatrixState.values[row];
    if (fieldMatrixState.relation && row !== col) has = false;
    if (slider) {
      slider.disabled = !has;
      if (has) slider.value = String(fieldMatrixState.values[row][col]);
    }
    if (output) output.textContent = has ? matrixNumber(fieldMatrixState.values[row][col]) : '0';
    if (label) {
      var rowGroup = has ? fieldMatrixState.groups[row] : null;
      var colGroup = has ? fieldMatrixState.groups[col] : null;
      label.textContent = has && rowGroup && colGroup
        ? (rowGroup.label + ' → ' + colGroup.label)
        : (fieldMatrixState.relation ? '点击对角线单元格（同分支 / 异分支）' : '点击矩阵中的单元格');
    }
  }
  function scheduleFieldMatrixApply() {
    clearTimeout(fieldMatrixApplyTimer);
    fieldMatrixApplyTimer = setTimeout(function () {
      applyGraphSettingsFromControls();
      if (kbMap && kbMap.startInteraction) kbMap.startInteraction();
    }, 220);
  }
  function setMatrixCell(row, col, value, apply) {
    if (!fieldMatrixState.values || !fieldMatrixState.values[row]) return;
    if (fieldMatrixState.relation && row !== col) return;
    var v = Math.max(-1.2, Math.min(1.2, Number(value) || 0));
    fieldMatrixState.values[row][col] = v;
    var host = document.getElementById('kb-field-matrix');
    var cell = host ? host.querySelector('.kb-matrix-cell[data-row="' + row + '"][data-col="' + col + '"]') : null;
    if (cell) {
      var tint = matrixCellColor(v);
      cell.style.background = tint.bg;
      cell.style.color = tint.fg;
      cell.textContent = matrixNumber(v);
      var rowGroup = fieldMatrixState.groups[row];
      var colGroup = fieldMatrixState.groups[col];
      if (rowGroup && colGroup) cell.title = rowGroup.label + ' → ' + colGroup.label + '：' + matrixNumber(v);
    }
    updateMatrixSlider();
    markMatrixCustom();
    if (apply) scheduleFieldMatrixApply();
  }
  function bindFieldMatrix() {
    if (fieldMatrixBound) return;
    fieldMatrixBound = true;
    var host = document.getElementById('kb-field-matrix');
    var slider = document.getElementById('kb-matrix-value');
    if (host) {
      host.addEventListener('pointerdown', function (event) {
        var cell = event.target && event.target.closest ? event.target.closest('.kb-matrix-cell') : null;
        if (!cell) return;
        var row = parseInt(cell.getAttribute('data-row'), 10);
        var col = parseInt(cell.getAttribute('data-col'), 10);
        if (!isFinite(row) || !isFinite(col)) return;
        if (cell.classList.contains('kb-matrix-unused')) return;
        fieldMatrixSelection.row = row;
        fieldMatrixSelection.col = col;
        Array.prototype.forEach.call(host.querySelectorAll('.kb-matrix-cell'), function (el) {
          el.classList.remove('kb-matrix-selected');
        });
        cell.classList.add('kb-matrix-selected');
        var value = fieldMatrixState.values && fieldMatrixState.values[row]
          ? fieldMatrixState.values[row][col] : 0;
        fieldMatrixDrag = {
          row: row, col: col, startX: event.clientX,
          startValue: Number(value) || 0, moved: false, pointerId: event.pointerId
        };
        try { host.setPointerCapture(event.pointerId); } catch (e) {}
        updateMatrixSlider();
        event.preventDefault();
      });
      host.addEventListener('pointermove', function (event) {
        if (!fieldMatrixDrag || event.pointerId !== fieldMatrixDrag.pointerId) return;
        var dx = event.clientX - fieldMatrixDrag.startX;
        if (Math.abs(dx) < 2) return;
        fieldMatrixDrag.moved = true;
        setMatrixCell(fieldMatrixDrag.row, fieldMatrixDrag.col,
          fieldMatrixDrag.startValue + dx / 160, false);
      });
      var endDrag = function (event) {
        if (!fieldMatrixDrag || (event && event.pointerId !== fieldMatrixDrag.pointerId)) return;
        var moved = fieldMatrixDrag.moved;
        fieldMatrixDrag = null;
        if (moved) scheduleFieldMatrixApply();
      };
      host.addEventListener('pointerup', endDrag);
      host.addEventListener('pointercancel', endDrag);
    }
    if (slider) {
      slider.addEventListener('input', function () {
        if (fieldMatrixSelection.row < 0 || fieldMatrixSelection.col < 0) return;
        setMatrixCell(fieldMatrixSelection.row, fieldMatrixSelection.col, slider.value, false);
      });
      slider.addEventListener('change', function () {
        if (fieldMatrixSelection.row >= 0 && fieldMatrixSelection.col >= 0) scheduleFieldMatrixApply();
      });
    }
    /* 分支是叠加层：两个滑杆直接写同分支/异分支加成，不覆盖基础矩阵。 */
    [
      { id: 'kb-branch-same', out: 'kb-branch-same-value' },
      { id: 'kb-branch-diff', out: 'kb-branch-diff-value' }
    ].forEach(function (item) {
      var input = document.getElementById(item.id);
      if (!input) return;
      input.addEventListener('input', function () {
        var out = document.getElementById(item.out);
        if (out) out.textContent = matrixNumber(Number(input.value) || 0);
      });
      input.addEventListener('change', function () {
        var same = document.getElementById('kb-branch-same');
        var diff = document.getElementById('kb-branch-diff');
        if (kbMap && kbMap.setFieldBranch) {
          kbMap.setFieldBranch(
            Number(same && same.value) || 0,
            Number(diff && diff.value) || 0
          );
        }
      });
    });
  }
  function renderFieldMatrix() {
    var host = document.getElementById('kb-field-matrix');
    if (!host) return;
    bindFieldMatrix();
    host.textContent = '';
    var info = null;
    try { info = kbMap && kbMap.fieldMatrixInfo ? kbMap.fieldMatrixInfo() : null; } catch (e) { info = null; }
    if (!info || !info.keys || !info.keys.length) {
      var empty = document.createElement('p');
      empty.className = 'kb-matrix-empty';
      empty.textContent = '打开文档并加载图谱后，这里会生成同分支 / 异分支作用矩阵。';
      host.appendChild(empty);
      fieldMatrixState.keys = [];
      fieldMatrixState.values = null;
      fieldMatrixState.groups = [];
      fieldMatrixSelection.row = -1;
      fieldMatrixSelection.col = -1;
      updateMatrixSlider();
      return;
    }
    var groups = (info.groups || []).slice(0, FIELD_MATRIX_MAX_GROUPS);
    fieldMatrixState.preset = info.preset || 'balanced';
    fieldMatrixState.keys = info.keys.slice();
    fieldMatrixState.values = info.values.map(function (row) { return row.slice(); });
    fieldMatrixState.groups = groups;
    fieldMatrixState.relation = !!info.relation;
    fieldMatrixState.branch = info.branch || null;
    if (fieldMatrixSelection.row < 0 || fieldMatrixSelection.row >= groups.length ||
        fieldMatrixSelection.col < 0 || fieldMatrixSelection.col >= groups.length) {
      fieldMatrixSelection.row = 0;
      fieldMatrixSelection.col = 0;
    }
    var grid = document.createElement('div');
    grid.className = 'kb-matrix-grid';
    grid.style.gridTemplateColumns = 'minmax(70px, 92px) repeat(' + groups.length + ', minmax(34px, 1fr))';
    var corner = document.createElement('div');
    corner.className = 'kb-matrix-head kb-matrix-corner';
    corner.textContent = '施\\受';
    corner.title = '行 = 施力分组，列 = 受力分组';
    grid.appendChild(corner);
    groups.forEach(function (group) {
      grid.appendChild(matrixHead(group, 'kb-matrix-colhead'));
    });
    groups.forEach(function (rowGroup, rowIndex) {
      grid.appendChild(matrixHead(rowGroup, 'kb-matrix-rowhead'));
      groups.forEach(function (colGroup, colIndex) {
        var unused = !!info.relation && rowIndex !== colIndex;
        var value = Number(fieldMatrixState.values[rowIndex][colIndex]);
        if (!isFinite(value)) value = 0;
        var tint = matrixCellColor(value);
        var cell = document.createElement('div');
        cell.className = 'kb-matrix-cell' + (rowIndex === colIndex ? ' kb-matrix-self' : '') +
          (unused ? ' kb-matrix-unused' : '') +
          (rowIndex === fieldMatrixSelection.row && colIndex === fieldMatrixSelection.col ? ' kb-matrix-selected' : '');
        cell.setAttribute('data-row', String(rowIndex));
        cell.setAttribute('data-col', String(colIndex));
        if (unused) {
          cell.textContent = '—';
          cell.title = '同分支 / 异分支矩阵只使用对角线';
        } else {
          cell.style.background = tint.bg;
          cell.style.color = tint.fg;
          cell.textContent = matrixNumber(value);
          cell.title = rowGroup.label + ' → ' + colGroup.label + '：' + matrixNumber(value);
        }
        grid.appendChild(cell);
      });
    });
    host.appendChild(grid);
    if (info.branch) {
      var bSame = document.getElementById('kb-branch-same');
      var bDiff = document.getElementById('kb-branch-diff');
      var bSameOut = document.getElementById('kb-branch-same-value');
      var bDiffOut = document.getElementById('kb-branch-diff-value');
      if (bSame) bSame.value = String(info.branch.same);
      if (bDiff) bDiff.value = String(info.branch.diff);
      if (bSameOut) bSameOut.textContent = matrixNumber(Number(info.branch.same) || 0);
      if (bDiffOut) bDiffOut.textContent = matrixNumber(Number(info.branch.diff) || 0);
    }
    if (info.keys.length > groups.length) {
      var more = document.createElement('p');
      more.className = 'kb-matrix-empty';
      more.textContent = '只显示前 ' + FIELD_MATRIX_MAX_GROUPS + ' 个分组（共 ' + info.keys.length + ' 个）。';
      host.appendChild(more);
    }
    updateMatrixSlider();
  }
  function renderHeadingColorSettings() {
    var presetHost = document.getElementById('kb-heading-color-presets');
    var listHost = document.getElementById('kb-heading-color-list');
    if (!presetHost || !listHost) return;
    var schemes = kbMap && kbMap.headingColorSchemes ? kbMap.headingColorSchemes() : [];
    presetHost.textContent = '';
    schemes.forEach(function (scheme) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'mini-btn';
      button.textContent = scheme.label;
      button.addEventListener('click', async function () {
        var message = scheme.id === 'branch'
          ? '清除 H1–H6 的自定义颜色，恢复跟随分支色？'
          : '将「' + scheme.label + '」应用到 H1–H6？';
        if (!(await confirmDangerAction(message, '标题层级配色'))) return;
        if (kbMap && kbMap.applyHeadingColorScheme) kbMap.applyHeadingColorScheme(scheme.id);
        renderHeadingColorSettings();
        SF.toast('已应用标题层级配色：' + scheme.label);
      });
      presetHost.appendChild(button);
    });
    listHost.textContent = '';
    var entries = kbMap && kbMap.headingColorEntries ? kbMap.headingColorEntries() : [];
    entries.forEach(function (entry) {
      var row = document.createElement('div');
      row.className = 'kb-node-color-row';
      var input = document.createElement('input');
      input.type = 'color';
      input.value = entry.color || entry.defaultColor || '#7a5a38';
      input.title = '选择 ' + entry.label + ' 的颜色';
      input.addEventListener('change', function () {
        if (kbMap && kbMap.setHeadingColor) kbMap.setHeadingColor(entry.level, input.value);
        renderHeadingColorSettings();
      });
      var label = document.createElement('span');
      label.className = 'kb-node-color-label';
      label.textContent = entry.label + ' 标题';
      row.appendChild(input);
      row.appendChild(label);
      if (entry.color) {
        var reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'kb-node-color-reset';
        reset.textContent = '默认';
        reset.addEventListener('click', function () {
          if (kbMap && kbMap.setHeadingColor) kbMap.setHeadingColor(entry.level, '');
          renderHeadingColorSettings();
        });
        row.appendChild(reset);
      }
      listHost.appendChild(row);
    });
  }
  function applyFieldPreset(name) {
    if (name && name.indexOf('user:') === 0) {
      if (!kbMap || !kbMap.applyUserFieldPreset || !kbMap.applyUserFieldPreset(name)) {
        SF.toast('自定义预设已失效');
        return;
      }
    } else if (kbMap && kbMap.setFieldPreset) {
      kbMap.setFieldPreset(name);
    }
    fieldMatrixState.preset = name;
    /* 预设同时带四个参数：统一从力场回填，避免滑杆与矩阵两套数值。 */
    syncGraphSettingsControls();
  }
  var edgeMatrixState = { keys: [], colors: null, groups: [], custom: false };
  var edgeMatrixApplyTimer = 0;
  var edgeMatrixSelection = { row: -1, col: -1 };
  var edgeMatrixBound = false;
  var EDGE_MATRIX_MAX_GROUPS = 16;
  var EDGE_MATRIX_SWATCHES = [
    '#0f766e', '#0ea5e9', '#2563eb', '#7c3aed', '#c026d3', '#e11d48',
    '#f97316', '#d97706', '#ca8a04', '#4d7c0f', '#64748b', '#94a3b8'
  ];
  function updateEdgeMatrixSelection() {
    var label = document.getElementById('kb-edge-matrix-pair');
    var row = edgeMatrixSelection.row, col = edgeMatrixSelection.col;
    var rowGroup = row >= 0 ? edgeMatrixState.groups[row] : null;
    var colGroup = col >= 0 ? edgeMatrixState.groups[col] : null;
    if (label) label.textContent = rowGroup && colGroup ? (rowGroup.label + ' → ' + colGroup.label) : '点击矩阵中的单元格';
    var swatches = document.getElementById('kb-edge-matrix-swatches');
    if (swatches) swatches.classList.toggle('is-disabled', !(rowGroup && colGroup));
  }
  function scheduleEdgeMatrixApply() {
    clearTimeout(edgeMatrixApplyTimer);
    edgeMatrixApplyTimer = setTimeout(function () {
      applyGraphSettingsFromControls();
    }, 220);
  }
  function edgeMatrixCellEl(row, col) {
    var host = document.getElementById('kb-edge-matrix');
    return host ? host.querySelector('.kb-matrix-cell[data-row="' + row + '"][data-col="' + col + '"]') : null;
  }
  function paintEdgeMatrixCell(cell, color) {
    if (!cell) return;
    cell.style.background = color;
    cell.setAttribute('data-color', color);
  }
  function setEdgeMatrixColor(row, col, color) {
    if (!edgeMatrixState.colors || !edgeMatrixState.colors[row]) return;
    var next = String(color || '').trim();
    if (!/^#[0-9a-f]{6}$/i.test(next)) return;
    edgeMatrixState.colors[row][col] = next.toLowerCase();
    edgeMatrixState.custom = true;
    paintEdgeMatrixCell(edgeMatrixCellEl(row, col), edgeMatrixState.colors[row][col]);
    scheduleEdgeMatrixApply();
  }
  function buildEdgeMatrixSwatches() {
    var host = document.getElementById('kb-edge-matrix-swatches');
    if (!host || host.getAttribute('data-built') === '1') return;
    host.setAttribute('data-built', '1');
    EDGE_MATRIX_SWATCHES.forEach(function (color) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'kb-matrix-swatch';
      button.style.background = color;
      button.setAttribute('data-color', color);
      button.setAttribute('aria-label', '连线颜色 ' + color);
      host.appendChild(button);
    });
    var picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'kb-matrix-swatch-picker';
    picker.value = '#64748b';
    picker.title = '自定义连线颜色';
    picker.setAttribute('aria-label', '自定义连线颜色');
    host.appendChild(picker);
    host.addEventListener('click', function (event) {
      var swatch = event.target && event.target.closest ? event.target.closest('.kb-matrix-swatch') : null;
      if (!swatch) return;
      if (edgeMatrixSelection.row < 0 || edgeMatrixSelection.col < 0) return;
      setEdgeMatrixColor(edgeMatrixSelection.row, edgeMatrixSelection.col, swatch.getAttribute('data-color'));
    });
    picker.addEventListener('input', function () {
      if (edgeMatrixSelection.row < 0 || edgeMatrixSelection.col < 0) return;
      setEdgeMatrixColor(edgeMatrixSelection.row, edgeMatrixSelection.col, picker.value);
    });
  }
  function bindEdgeMatrix() {
    if (edgeMatrixBound) return;
    edgeMatrixBound = true;
    buildEdgeMatrixSwatches();
    var host = document.getElementById('kb-edge-matrix');
    if (host) {
      host.addEventListener('pointerdown', function (event) {
        var cell = event.target && event.target.closest ? event.target.closest('.kb-matrix-cell') : null;
        if (!cell) return;
        var row = parseInt(cell.getAttribute('data-row'), 10);
        var col = parseInt(cell.getAttribute('data-col'), 10);
        if (!isFinite(row) || !isFinite(col)) return;
        edgeMatrixSelection.row = row;
        edgeMatrixSelection.col = col;
        Array.prototype.forEach.call(host.querySelectorAll('.kb-matrix-cell'), function (el) {
          el.classList.remove('kb-matrix-selected');
        });
        cell.classList.add('kb-matrix-selected');
        var picker = document.querySelector('#kb-edge-matrix-swatches .kb-matrix-swatch-picker');
        if (picker) picker.value = edgeMatrixColorAt(row, col);
        updateEdgeMatrixSelection();
        event.preventDefault();
      });
    }
    var reset = document.getElementById('kb-edge-matrix-reset');
    if (reset) {
      reset.addEventListener('click', function () {
        if (!kbMap || !kbMap.edgeMatrixReset) return;
        kbMap.edgeMatrixReset();
        renderEdgeMatrix();
      });
    }
  }
  function edgeMatrixColorAt(row, col) {
    var colors = edgeMatrixState.colors;
    if (colors && colors[row] && colors[row][col]) return colors[row][col];
    return '#64748b';
  }
  function renderEdgeMatrix() {
    var host = document.getElementById('kb-edge-matrix');
    if (!host) return;
    bindEdgeMatrix();
    host.textContent = '';
    var info = null;
    try { info = kbMap && kbMap.edgeMatrixInfo ? kbMap.edgeMatrixInfo() : null; } catch (e) { info = null; }
    if (!info || !info.keys || !info.keys.length) {
      var empty = document.createElement('p');
      empty.className = 'kb-matrix-empty';
      empty.textContent = '打开文档后，这里会按节点类型生成连线颜色矩阵。';
      host.appendChild(empty);
      edgeMatrixState.keys = [];
      edgeMatrixState.colors = null;
      edgeMatrixState.groups = [];
      edgeMatrixSelection.row = -1;
      edgeMatrixSelection.col = -1;
      updateEdgeMatrixSelection();
      return;
    }
    var groups = (info.groups || []).slice(0, EDGE_MATRIX_MAX_GROUPS);
    edgeMatrixState.keys = info.keys.slice();
    edgeMatrixState.colors = (info.colors || []).map(function (row) { return row.slice(); });
    edgeMatrixState.groups = groups;
    edgeMatrixState.custom = info.custom === true;
    if (edgeMatrixSelection.row < 0 || edgeMatrixSelection.row >= groups.length ||
        edgeMatrixSelection.col < 0 || edgeMatrixSelection.col >= groups.length) {
      edgeMatrixSelection.row = 0;
      edgeMatrixSelection.col = 0;
    }
    var grid = document.createElement('div');
    grid.className = 'kb-matrix-grid';
    grid.style.gridTemplateColumns = 'minmax(70px, 92px) repeat(' + groups.length + ', minmax(34px, 1fr))';
    var corner = document.createElement('div');
    corner.className = 'kb-matrix-head kb-matrix-corner';
    corner.textContent = '起\\终';
    corner.title = '行 = 起点节点类型，列 = 终点节点类型';
    grid.appendChild(corner);
    groups.forEach(function (group) {
      grid.appendChild(matrixHead(group, 'kb-matrix-colhead'));
    });
    groups.forEach(function (rowGroup, rowIndex) {
      grid.appendChild(matrixHead(rowGroup, 'kb-matrix-rowhead'));
      groups.forEach(function (colGroup, colIndex) {
        var color = edgeMatrixColorAt(rowIndex, colIndex);
        var cell = document.createElement('div');
        cell.className = 'kb-matrix-cell kb-matrix-color' + (rowIndex === colIndex ? ' kb-matrix-self' : '') +
          (rowIndex === edgeMatrixSelection.row && colIndex === edgeMatrixSelection.col ? ' kb-matrix-selected' : '');
        cell.setAttribute('data-row', String(rowIndex));
        cell.setAttribute('data-col', String(colIndex));
        cell.setAttribute('data-color', color);
        cell.style.background = color;
        cell.title = rowGroup.label + ' → ' + colGroup.label + '：' + color;
        grid.appendChild(cell);
      });
    });
    host.appendChild(grid);
    if (info.keys.length > groups.length) {
      var more = document.createElement('p');
      more.className = 'kb-matrix-empty';
      more.textContent = '只显示前 ' + EDGE_MATRIX_MAX_GROUPS + ' 个分组（共 ' + info.keys.length + ' 个）。';
      host.appendChild(more);
    }
    updateEdgeMatrixSelection();
  }
  function graphNumberControl(id, fallback) {
    var el = document.getElementById(id);
    var num = el ? parseFloat(el.value) : NaN;
    return isFinite(num) ? num : fallback;
  }
  function applyGraphSettingsFromControls() {
    var staticBox = document.getElementById('kb-static');
    var dynamicBox = document.getElementById('kb-dynamic');
    var focusBox = document.getElementById('kb-focus-only');
    var fileLayout = document.getElementById('kb-file-layout');
    var followBox = document.getElementById('settings-graph-children-follow');
    var modeSelect = document.getElementById('kb-motion-mode');
    var fieldPreset = document.getElementById('kb-field-preset');
    var edgeStyle = document.getElementById('kb-edge-style');
    var minimapBox = document.getElementById('kb-minimap-enabled');
    var paletteSelect = document.getElementById('kb-graph-palette');
    var schemeSelect = document.getElementById('kb-edge-matrix-preset');
    var edgeMatrixColors = edgeMatrixState.custom && edgeMatrixState.keys.length && edgeMatrixState.colors
      ? edgeMatrixState.colors : null;
    var edgeMatrixKeys = edgeMatrixColors ? edgeMatrixState.keys.slice() : null;
    var nodeShapes = {
      note: (document.getElementById('kb-shape-note') || {}).value,
      cite: (document.getElementById('kb-shape-cite') || {}).value,
      basic: (document.getElementById('kb-shape-basic') || {}).value
    };
    var customMatrix = fieldMatrixState.preset === 'custom' && fieldMatrixState.values ? fieldMatrixState.values : null;
    var customKeys = customMatrix ? fieldMatrixState.keys.slice() : null;
    var levels = {};
    $$('#settings-editor input[data-level]').forEach(function (box) {
      levels[parseInt(box.getAttribute('data-level'), 10)] = !!box.checked;
    });
    if (kbMap && kbMap.applySettings) {
      kbMap.applySettings({
        staticVisible: staticBox ? staticBox.checked : true,
        dynamicVisible: dynamicBox ? dynamicBox.checked : true,
        focusOnly: focusBox ? focusBox.checked : false,
        headingLevels: levels,
        fileLayout: fileLayout ? fileLayout.value : 'left',
        childrenFollow: followBox ? followBox.checked : true,
        motionMode: modeSelect && modeSelect.value === 'still' ? 'still' : 'field',
        edgeStyle: edgeStyle ? edgeStyle.value : 'taper',
        edgeWidth: graphNumberControl('kb-edge-width', 3.8),
        edgeDecay: graphNumberControl('kb-edge-decay', 0.6),
        palette: paletteSelect ? paletteSelect.value : 'paper',
        edgeMatrixColors: edgeMatrixColors,
        edgeMatrixKeys: edgeMatrixKeys,
        edgeScheme: edgeMatrixState.custom ? '' : (schemeSelect ? schemeSelect.value : ''),
        nodeShapes: nodeShapes,
        minimapEnabled: minimapBox ? minimapBox.checked : true,
        fieldPreset: customMatrix ? 'custom' : (fieldMatrixState.preset || (fieldPreset ? fieldPreset.value : 'balanced')),
        fieldMatrix: customMatrix,
        fieldMatrixKeys: customKeys,
        fieldReach: graphNumberControl('kb-field-reach', 3.4),
        fieldFriction: graphNumberControl('kb-field-friction', 0.42),
        fieldAnchor: graphNumberControl('kb-field-anchor', 0.014),
        fieldBreath: graphNumberControl('kb-field-breath', 8)
      });
    } else if (followBox) {
      try { localStorage.setItem('sf-nodegraph-children-follow', followBox.checked ? '1' : '0'); } catch (e) {}
      if (modeSelect) {
        try { localStorage.setItem('sf-nodegraph-motion-mode', modeSelect.value === 'still' ? 'still' : 'field'); } catch (e) {}
      }
    }
  }
  // Settings pages share one form. Navigation never recreates controls,
  // so previews and unsaved values survive a search or a category change.
  const preferences = (() => {
    let current='',pages=[],ready=false;
    const root=document.getElementById('settings-editor');
    const host=document.getElementById('prefs-pages');
    const search=document.getElementById('prefs-search');
    const order=['界面','语法高亮','字体大小','工作区背景板','悬浮提示','文件','标题编号','知识图谱','寄存器图形','X Server（终端 X11）','用户与 Git'];
    function select(page,focus=false){
      const previous=root.querySelector('.prefs-hit');
      previous?.classList.remove('prefs-hit');
      for(const p of pages){
        p.section.hidden=p!==page;
        p.button.setAttribute('aria-current',String(p===page));
      }
      document.getElementById('prefs-none').hidden=!!page;
      if(!page)return;
      if(!search.value)current=page.title;
      const body=root.querySelector('.settings-body');
      body.scrollTop=0;
      if(page.hit){
        page.hit.classList.add('prefs-hit');
        page.hit.scrollIntoView?.({block:'nearest'});
      }
      if(focus)page.button.focus({preventScroll:true});
    }
    function filter(){
      const query=search.value.toLowerCase().trim();
      for(const page of pages){
        page.hit=query && page.fields.find(f=>f.text.includes(query))?.el;
        page.button.hidden=!!query && !page.hit && !page.title.toLowerCase().includes(query);
      }
      select(pages.find(p=>!p.button.hidden&&p.title===current)||pages.find(p=>!p.button.hidden));
    }
    function open(target){
      if(!ready){
        search.addEventListener('input',filter);
        root.addEventListener('keydown',e=>{
          if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){
            e.preventDefault();e.stopPropagation();search.focus();search.select();return;
          }
          if(e.target!==search && !host.contains(e.target))return;
          const choices=pages.filter(p=>!p.button.hidden);
          if(!choices.length)return;
          const i=choices.findIndex(p=>!p.section.hidden);
          if(e.key==='ArrowUp'||e.key==='ArrowDown'){
            select(choices[(i+(e.key==='ArrowUp'?-1:1)+choices.length)%choices.length],e.target!==search);
          }else if(e.key==='Enter'){
            const page=choices[i];
            (page?.hit?.querySelector('input,select,button,textarea')||page?.section.querySelector('input,select,button,textarea'))?.focus();
          }else return;
          e.preventDefault();e.stopPropagation();
        });
        ready=true;
      }
      search.value='';host.replaceChildren();
      pages=Array.from(root.querySelectorAll('.settings-body > .settings-section'),section=>{
        const title=section.querySelector('.settings-section-title').textContent.trim();
        const button=document.createElement('button');button.type='button';button.textContent=title;
        const fields=Array.from(section.querySelectorAll('label,legend,.settings-hint,.ability-row'),el=>({
          el,text:(el.textContent+' '+(el.querySelector('[title]')?.title||'')).toLowerCase()}));
        const page={section,button,title,fields};
        button.onclick=()=>select(page);
        return page;
      }).sort((a,b)=>(order.includes(a.title)?order.indexOf(a.title):99)-(order.includes(b.title)?order.indexOf(b.title):99));
      for(const p of pages)host.append(p.button);
      select(pages.find(p=>p.title===(target||current))||pages[0]);
    }
    return {open};
  })();

  function injectSettingsSection(sectionId, title) {
    var root = document.getElementById('settings-editor');
    if (!root) return null;
    var existed = root.querySelector('section.settings-section[data-section="' + sectionId + '"]');
    if (existed) return existed;
    var details = document.createElement('section');
    details.className = 'settings-section';
    details.setAttribute('data-section', sectionId);
    var summary = document.createElement('h2');
    summary.className = 'settings-section-title';
    summary.appendChild(document.createTextNode(title));
    var body = document.createElement('div');
    body.className = 'settings-section-body';
    details.appendChild(summary);
    details.appendChild(body);
    var host = root.querySelector('.settings-body') || root;
    host.appendChild(details);
    return details;
  }

  function dockAbilityList() {
    var list = [];
    try {
      if (window.SF && SF.dock && SF.dock.abilityList) list = SF.dock.abilityList() || [];
    } catch (e) { list = []; }
    return list;
  }

  /* 行 ← 面板：勾选即 SF.dock.openPanel / closePanel；文案带组名，方便对照 §D.1-C 的 6 组 17 面板。 */
  function abilityRowNode(item) {
    var row = document.createElement('div');
    row.className = 'ability-row';
    row.setAttribute('data-panel', item.id);
    var box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'ability-box';
    box.checked = !!item.open;
    box.setAttribute('data-panel', item.id);
    var text = document.createElement('span');
    text.className = 'ability-label';
    text.textContent = (item.groupLabel ? item.groupLabel + ' · ' : '') + (item.title || item.id);
    box.addEventListener('change', function () {
      var want = !!box.checked;
      try {
        if (window.SF && SF.dock) {
          if (want && SF.dock.openPanel) SF.dock.openPanel(item.id);
          else if (!want && SF.dock.closePanel) SF.dock.closePanel(item.id);
        }
      } catch (err) { /* 单行失败不抛，交给 syncAbilityRows 以停靠状态回写 */ }
      syncAbilityRows();
    });
    const label=document.createElement('label');
    label.append(box,text);
    row.appendChild(label);
    const customize=document.createElement('button');
    customize.type='button';
    customize.className='ability-customize';
    customize.textContent='自定义…';
    customize.setAttribute('aria-label','自定义'+item.title+'面板');
    customize.addEventListener('click',e=>{
      e.preventDefault();e.stopPropagation();
      SF.panelOptions.open(item.id);
    });
    row.appendChild(customize);
    return row;
  }

  function syncAbilityRows() {
    var section = document.querySelector('#settings-editor section[data-section="abilities"]');
    if (!section) return 0;
    var list = dockAbilityList();
    var boxes = section.querySelectorAll('.ability-row');
    Array.prototype.forEach.call(boxes, function (row) {
      var id = row.getAttribute('data-panel');
      var box = row.querySelector('input[type="checkbox"]');
      var hit = null;
      for (var i = 0; i < list.length; i += 1) { if (list[i].id === id) { hit = list[i]; break; } }
      if (!box || !hit) return;
      box.checked = !!hit.open;
      if (hit.open) row.classList.remove('is-off'); else row.classList.add('is-off');
    });
    return boxes.length;
  }

  function renderAbilitySection() {
    var section = injectSettingsSection('abilities', '能力清单');
    if (!section) return 0;
    var body = section.querySelector('.settings-section-body');
    if (!body) return 0;
    var list = dockAbilityList();
    body.innerHTML = '';
    var hint = document.createElement('div');
    hint.className = 'settings-hint';
    hint.textContent = '全部面板共 ' + list.length + ' 个（按停靠组声明顺序）；勾选即开关，等价于「视图 → 面板」。';
    body.appendChild(hint);
    list.forEach(function (item) { body.appendChild(abilityRowNode(item)); });
    syncAbilityRows();
    renderPluginBlock();
    return list.length;
  }

  /* ---------- v1.45.0 D.1-C：能力页插件分区 ---------- */
  /* 插件行用 .plugin-row，不复用 .ability-row（abilityAudit 以 .ability-row 计数 17）。
     app.js 先于 dock.js 加载，所有 SF.plugins 访问在运行期取引用并带守卫。 */
  function pluginListSafe() {
    try {
      if (window.SF && SF.plugins && typeof SF.plugins.list === 'function') return SF.plugins.list() || [];
    } catch (e) { /* ignore */ }
    return [];
  }

  function pluginRowNode(item) {
    var row = document.createElement('div');
    row.className = 'plugin-row';
    row.setAttribute('data-plugin-id', item.id);
    var box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'plugin-enabled';
    box.checked = !!item.enabled;
    box.addEventListener('change', function () {
      try {
        if (window.SF && SF.plugins && typeof SF.plugins.setEnabled === 'function') {
          SF.plugins.setEnabled(item.id, !!box.checked);
        }
      } catch (err) { /* 单行失败不抛 */ }
    });
    var title = document.createElement('span');
    title.className = 'plugin-title';
    title.textContent = item.title + ' v' + item.version;
    var meta = document.createElement('span');
    meta.className = 'plugin-meta';
    meta.textContent = item.group + ' · 成本 ' + item.cost + ' · 本地注册';
    var desc = document.createElement('span');
    desc.className = 'plugin-desc';
    desc.textContent = item.desc || '';
    var contrib = document.createElement('span');
    contrib.className = 'plugin-contrib';
    contrib.textContent = '命令 ' + item.commandCount + ' · 面板 ' + item.panelCount;
    var choice = document.createElement('label');
    choice.className = 'choice-line';
    choice.append(box, title);
    row.appendChild(choice);
    row.appendChild(meta);
    row.appendChild(desc);
    row.appendChild(contrib);
    return row;
  }

  function pluginBlockNode() {
    var list = pluginListSafe();
    var enabled = 0;
    for (var i = 0; i < list.length; i += 1) { if (list[i] && list[i].enabled) enabled += 1; }
    var block = document.createElement('div');
    block.className = 'plugin-block';
    var head = document.createElement('div');
    head.className = 'plugin-head';
    var summary = document.createElement('span');
    summary.className = 'plugin-summary';
    summary.textContent = '已注册插件 ' + list.length + ' 个 · 已启用 ' + enabled + ' 个';
    var copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'plugin-copy';
    copy.textContent = '复制插件清单（JSON）';
    copy.addEventListener('click', function () {
      try {
        var json = '';
        if (window.SF && SF.plugins && typeof SF.plugins.manifest === 'function') json = JSON.stringify(SF.plugins.manifest());
        copyText(json || '{}', '已复制插件清单 JSON');
      } catch (err) { /* 剪贴板不可用不抛 */ }
    });
    head.appendChild(summary);
    const manage=document.createElement('button');
    manage.type='button';manage.textContent='管理面板插件';manage.className='plugin-copy';
    manage.onclick=()=>SF.workbench?.open('lab-extensions');
    head.appendChild(manage);
    head.appendChild(copy);
    block.appendChild(head);
    if (!list.length) {
      var empty = document.createElement('div');
      empty.className = 'plugin-empty';
      empty.textContent = '尚未注册插件';
      block.appendChild(empty);
      return block;
    }
    list.forEach(function (item) {
      try { block.appendChild(pluginRowNode(item)); } catch (err) { /* 单行失败不拖垮分区 */ }
    });
    return block;
  }

  /* 全页恰 1 个 .plugin-block：先移除旧块再追加，避免事件重渲染叠加。 */
  function renderPluginBlock() {
    var section = document.querySelector('#settings-editor section[data-section="abilities"]');
    if (!section) return 0;
    var body = section.querySelector('.settings-section-body');
    if (!body) return 0;
    var old = body.querySelectorAll('.plugin-block');
    Array.prototype.forEach.call(old, function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    var block = pluginBlockNode();
    body.appendChild(block);
    return block.querySelectorAll('.plugin-row').length;
  }

  function ensureAbilitySection() {
    var section = injectSettingsSection('abilities', '能力清单');
    if (!section) return null;
    if (!section.querySelector('.ability-row')) renderAbilitySection();
    return section;
  }

  /* 面板显隐变化（含命令面板、菜单、快捷键任一路径）都从这条事件重刷勾选态。 */
  document.addEventListener('sf:panels-changed', function () { syncAbilityRows(); });
  /* v1.45.0 D.1-C：插件启停事件即时刷新能力页插件分区（等价于重建 .plugin-block，不重绘 17 面板行）。 */
  document.addEventListener('sf:plugins-changed', function () { renderPluginBlock(); });

  /* ---------- v1.42.0 D.1-B：性能 HUD ---------- */
  /* v1.45.0 D.1-A：HUD 2.0——7 个渲染调度任务耗时归因（noteTask/tasks）、长帧首因
     （longTop/unattributed）与整 app 会话基线（session/copySession）。只在内存聚合，
     不新增 rAF/定时器调用点，不落盘。设置里的 #settings-perf-hud 开关段保持原样。 */
  var PERF_KEY = 'sf-desk-perf-hud';
  var PERF_SAMPLE_MAX = 240;
  var PERF_PAINT_MS = 250;
  var PERF_TASK_MAX = 32;
  var PERF_FRAME_MAX = 64;
  var PERF_TASK_RE = /^[a-z][A-Za-z0-9]{0,23}$/;
  var perfState = {
    node: null,
    raf: 0,
    running: false,
    paused: false,
    lastTs: 0,
    sincePaint: 0,
    samples: [],
    stats: null,
    startedAt: 0,
    taskAgg: {},
    longTop: {},
    unattributed: 0,
    frameBuf: [],
    hostObserver: null
  };

  function perfHudOn() {
    try {
      if (!window.SF || !SF.settings || !SF.settings.get) return false;
      return SF.settings.get(PERF_KEY) === 'on';
    } catch (e) { return false; }
  }

  /* 纯函数：只吃 samples（[{dt}] 毫秒），不碰 DOM、不读全局状态，node 里可直接断言。
     fps = 1000 / 平均 dt；longFrames = dt>50ms 的帧数；p95/worst 取排序后的 95 分位与最大值。 */
  function summarize(samples) {
    var list = [];
    (samples || []).forEach(function (s) {
      var dt = s && typeof s.dt === 'number' ? s.dt : (typeof s === 'number' ? s : NaN);
      if (isFinite(dt) && dt > 0) list.push(dt);
    });
    var n = list.length;
    if (!n) return { frames: 0, fps: 0, longFrames: 0, p95: 0, worst: 0, mean: 0 };
    var sum = 0;
    var longFrames = 0;
    var worst = 0;
    list.forEach(function (dt) {
      sum += dt;
      if (dt > 50) longFrames += 1;
      if (dt > worst) worst = dt;
    });
    var mean = sum / n;
    var sorted = list.slice().sort(function (a, b) { return a - b; });
    var p95 = sorted[Math.min(n - 1, Math.max(0, Math.ceil(n * 0.95) - 1))];
      return {
        frames: n,
        fps: mean > 0 ? Math.round((1000 / mean) * 10) / 10 : 0,
        longFrames: longFrames,
        p95: Math.round(p95 * 10) / 10,
        worst: Math.round(worst * 10) / 10,
        mean: Math.round(mean * 10) / 10
      };
  }

  function perfNow() {
    try {
      if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') return performance.now();
    } catch (e) { /* ignore */ }
    return Date.now();
  }
  function perfRound1(v) { return Math.round(v * 10) / 10; }

  /* 任务耗时/长帧归因入口（A-2/A-6）：非法输入返回 false 且不改任何状态。
     running===true 时同时记入当前 rAF 帧缓冲（上限 64 条）；标签表上限 32 个。 */
  function noteTask(task, ms) {
    if (typeof task !== 'string' || !PERF_TASK_RE.test(task)) return false;
    if (typeof ms !== 'number' || !isFinite(ms) || ms < 0 || ms > 600000) return false;
    var value = perfRound1(ms);
    var agg = perfState.taskAgg[task];
    if (!agg && Object.keys(perfState.taskAgg).length >= PERF_TASK_MAX) return false;
    if (perfState.running && perfState.frameBuf.length >= PERF_FRAME_MAX) return false;
    if (!agg) {
      agg = { task: task, runs: 0, totalMs: 0, worstMs: 0 };
      perfState.taskAgg[task] = agg;
    }
    agg.runs += 1;
    agg.totalMs = perfRound1(agg.totalMs + value);
    if (value > agg.worstMs) agg.worstMs = value;
    if (perfState.running) perfState.frameBuf.push({ task: task, ms: value });
    return true;
  }

  function perfTaskRows() {
    var out = [];
    Object.keys(perfState.taskAgg).forEach(function (k) {
      var a = perfState.taskAgg[k];
      if (a && a.runs > 0) out.push({ task: a.task, runs: a.runs, totalMs: a.totalMs, worstMs: a.worstMs });
    });
    out.sort(function (x, y) {
      if (y.totalMs !== x.totalMs) return y.totalMs - x.totalMs;
      if (x.task !== y.task) return x.task < y.task ? -1 : 1;
      return y.runs - x.runs;
    });
    return out;
  }

  function perfLongTopRows() {
    var out = [];
    Object.keys(perfState.longTop).forEach(function (k) {
      var a = perfState.longTop[k];
      if (a && a.count > 0) out.push({ task: a.task, count: a.count, worstMs: a.worstMs });
    });
    out.sort(function (x, y) {
      if (y.count !== x.count) return y.count - x.count;
      if (y.worstMs !== x.worstMs) return y.worstMs - x.worstMs;
      if (x.task !== y.task) return x.task < y.task ? -1 : 1;
      return 0;
    });
    return out.slice(0, 3);
  }

  function perfClearFrame() {
    if (perfState.frameBuf.length) perfState.frameBuf = [];
  }

  /* 长帧（dt>50ms）归因：取当前帧缓冲里 ms 最大的一条（并列取后记录者）；
     缓冲为空计入 unattributed。 */
  function perfAttributeLongFrame() {
    var buf = perfState.frameBuf;
    if (!buf.length) { perfState.unattributed += 1; return; }
    var best = buf[0];
    for (var i = 1; i < buf.length; i += 1) {
      if (buf[i].ms >= best.ms) best = buf[i];
    }
    var row = perfState.longTop[best.task];
    if (!row) { row = { task: best.task, count: 0, worstMs: 0 }; perfState.longTop[best.task] = row; }
    row.count += 1;
    if (best.ms > row.worstMs) row.worstMs = best.ms;
  }

  function resetPerfHud() {
    perfState.samples = [];
    perfState.stats = null;
    perfState.sincePaint = 0;
    perfState.taskAgg = {};
    perfState.longTop = {};
    perfState.unattributed = 0;
    perfState.frameBuf = [];
    perfState.startedAt = Date.now();
    perfState.lastTs = 0;
    return true;
  }

  function sessionPerfHud() {
    var stats = summarize(perfState.samples);
    var now = Date.now();
    var startedAt = perfState.startedAt || now;
    var docPath = '';
    var docChars = 0;
    try {
      if (typeof current !== 'undefined' && current) {
        if (typeof current.path === 'string') docPath = current.path;
        if (typeof current.md === 'string') docChars = current.md.length;
      }
    } catch (e) { /* ignore */ }
    return {
      schema: 'sf-perf-session/1',
      generatedAt: now,
      startedAt: startedAt,
      durationMs: Math.max(0, now - startedAt),
      appVersion: typeof appVersionLabel === 'string' ? appVersionLabel : '',
      frames: stats.frames,
      fps: stats.fps,
      longFrames: stats.longFrames,
      p95: stats.p95,
      worst: stats.worst,
      mean: stats.mean,
      longTop: perfLongTopRows(),
      unattributed: perfState.unattributed,
      tasks: perfTaskRows(),
      doc: { path: docPath, chars: docChars }
    };
  }

  function copyPerfSession() {
    var json = JSON.stringify(sessionPerfHud());
    try { copyText(json, '已复制性能会话基线 JSON'); } catch (e) { /* 剪贴板不可用不影响返回 */ }
    return json;
  }

  /* 调度计时 wrapper：只在既有 debounce/idleDebounce 内取 perf.now 差值并记入内存聚合。 */
  function perfTimed(label, fn) {
    return function () {
      var t0 = perfNow();
      try { return fn.apply(this, arguments); }
      finally { noteTask(label, perfNow() - t0); }
    };
  }
  function perfDebounce(label, fn, wait) {
    return SF.debounce(perfTimed(label, fn), wait);
  }
  function perfIdleDebounce(label, fn, wait) {
    return SF.idleDebounce(perfTimed(label, fn), wait);
  }

  function paintPerfHud() {
    var node = perfState.node;
    if (!node) return;
    var stats = perfState.stats || summarize(perfState.samples);
    var graphFps = document.getElementById('kb-fps');
    if (graphFps && kbMap && kbMap.perfStats && kbMap.isVisible()) {
      var graphStats = kbMap.perfStats();
      var ms = graphStats.drawMs || 0;
      var fps = stats.frames ? Math.round(stats.fps) : 0;
      graphFps.textContent = 'FPS ' + (fps || '—') + (ms ? ' · ' + ms.toFixed(1) + 'ms' : '');
      graphFps.classList.toggle('warn', (!!fps && fps < 45) || ms > 16.7);
    }
    var fpsEl = node.querySelector('.perf-fps');
    var longEl = node.querySelector('.perf-long');
    if (fpsEl) fpsEl.textContent = (stats.frames ? stats.fps.toFixed(1) : '—') + ' fps';
    if (longEl) longEl.textContent = '长帧 ' + stats.longFrames;
    var topEl = node.querySelector('.perf-top');
    if (topEl) {
      var tops = perfLongTopRows();
      if (tops.length) {
        topEl.textContent = '· 首因 ' + tops[0].task + ' ' + String(tops[0].worstMs) + 'ms';
        topEl.setAttribute('data-task', tops[0].task);
        topEl.setAttribute('data-ms', String(tops[0].worstMs));
      } else {
        topEl.textContent = '· 首因 —';
        topEl.setAttribute('data-task', '');
        topEl.setAttribute('data-ms', '0');
      }
    }
    if (node.classList) {
      if (stats.longFrames > 0) node.classList.add('is-warn');
      else node.classList.remove('is-warn');
    }
    node.setAttribute('data-fps', String(stats.fps));
    node.setAttribute('data-long-frames', String(stats.longFrames));
  }

  /* 面板挂载后性能提示悬浮在工作区右下角。 */
  function perfHudHost() {
    return document.getElementById('performance-area')||document.querySelector('.doc-foot .foot-right');
  }
  function syncPerfHudHost() {
    var node = perfState.node;
    if (!node) return;
    var host = perfHudHost();
    if (!host) return;
    if (host === document.body) node.classList.add('perf-hud-floating');
    else node.classList.remove('perf-hud-floating');
    if (node.parentNode !== host) host.appendChild(node);
  }
  function mountPerfHud() {
    if (perfState.node && perfState.node.parentNode) return perfState.node;
    var host = perfHudHost();
    if (!host) return null;
    var node = document.createElement('span');
    node.id = 'perf-hud';
    node.className = 'perf-hud';
    if (host === document.body) node.classList.add('perf-hud-floating');
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'off');
    node.title = '帧率 / 长帧（>50ms）· 每 1 秒刷新一次，切到后台自动暂停采样';
    var dot = document.createElement('span');
    dot.className = 'perf-dot';
    var fpsEl = document.createElement('span');
    fpsEl.className = 'perf-fps';
    fpsEl.textContent = '— fps';
    var longEl = document.createElement('span');
    longEl.className = 'perf-long';
    longEl.textContent = '长帧 0';
    var topEl = document.createElement('span');
    topEl.className = 'perf-top';
    topEl.textContent = '· 首因 —';
    topEl.setAttribute('data-task', '');
    topEl.setAttribute('data-ms', '0');
    var sessionBtn = document.createElement('button');
    sessionBtn.type = 'button';
    sessionBtn.className = 'perf-session-btn';
    sessionBtn.title = '复制性能会话基线 JSON';
    sessionBtn.textContent = '基线';
    sessionBtn.addEventListener('click', function () { copyPerfSession(); });
    node.appendChild(dot);
    node.appendChild(fpsEl);
    node.appendChild(longEl);
    node.appendChild(topEl);
    node.appendChild(sessionBtn);
    host.appendChild(node);
    perfState.node = node;
    if (!perfState.hostObserver && typeof MutationObserver === 'function' && document.body) {
      perfState.hostObserver = new MutationObserver(function () { syncPerfHudHost(); });
      perfState.hostObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    return node;
  }

  function unmountPerfHud() {
    stopPerfHud();
    if (perfState.hostObserver) {
      perfState.hostObserver.disconnect();
      perfState.hostObserver = null;
    }
    var node = perfState.node;
    if (node && node.parentNode) node.parentNode.removeChild(node);
    perfState.node = null;
    perfState.samples = [];
    perfState.stats = null;
    perfState.sincePaint = 0;
    perfState.frameBuf = [];
  }

  function perfTick(ts) {
    perfState.raf = 0;
    if (!perfState.running) return;
    /* 后台标签页不发 rAF，但定时器/手动 apply 仍可能进来：显式暂停，恢复时重置基准时间。 */
    if (document.visibilityState !== 'visible') { perfState.paused = true; perfClearFrame(); return; }
    perfState.paused = false;
    if (!perfState.node || !perfState.node.parentNode) mountPerfHud();
    var now = typeof ts === 'number' ? ts : Date.now();
    if (!perfState.lastTs) {
      perfState.lastTs = now;
      perfClearFrame();
      perfState.raf = window.requestAnimationFrame(perfTick);
      return;
    }
    var dt = now - perfState.lastTs;
    perfState.lastTs = now;
    if (dt > 50) perfAttributeLongFrame();
    if (dt > 0) {
      perfState.samples.push({ dt: dt });
      if (perfState.samples.length > PERF_SAMPLE_MAX) perfState.samples.shift();
      perfState.sincePaint += dt;
      if (perfState.sincePaint >= PERF_PAINT_MS) {
        perfState.sincePaint = 0;
        perfState.stats = summarize(perfState.samples);
        paintPerfHud();
      }
    }
    perfClearFrame();
    perfState.raf = window.requestAnimationFrame(perfTick);
  }

  function startPerfHud() {
    perfState.paused = document.visibilityState !== 'visible';
    if (perfState.running) return;
    perfState.running = true;
    perfState.lastTs = 0;
    perfState.sincePaint = 0;
    perfState.samples = [];
    perfState.stats = null;
    perfState.frameBuf = [];
    if (!perfState.startedAt) perfState.startedAt = Date.now();
    perfState.raf = window.requestAnimationFrame(perfTick);
  }

  function stopPerfHud() {
    perfState.running = false;
    perfState.paused = false;
    if (perfState.raf) {
      try { window.cancelAnimationFrame(perfState.raf); } catch (e) { /* ignore */ }
    }
    perfState.raf = 0;
    perfState.lastTs = 0;
  }

  function applyPerfHud() {
    var enabled = perfHudOn();
    var graphFps = document.getElementById('kb-fps');
    if (graphFps) graphFps.classList.toggle('hidden', !enabled);
    if (!enabled) { unmountPerfHud(); return false; }
    var node = mountPerfHud();
    if (!node) return false;
    paintPerfHud();
    startPerfHud();
    return true;
  }

  function perfHudRunning() { return !!perfState.node && perfState.running && !perfState.paused; }

  window.SF.perfHud = {
    key: PERF_KEY,
    summarize: summarize,
    apply: applyPerfHud,
    mount: mountPerfHud,
    unmount: unmountPerfHud,
    isRunning: perfHudRunning,
    stats: function () { return summarize(perfState.samples); },
    samples: function () { return perfState.samples.slice(); },
    noteTask: noteTask,
    tasks: perfTaskRows,
    session: sessionPerfHud,
    reset: resetPerfHud,
    copySession: copyPerfSession
  };

  window.SF.ability = {
    ensureSection: ensureAbilitySection,
    injectSection: injectSettingsSection,
    render: renderAbilitySection,
    sync: syncAbilityRows
  };

  document.addEventListener('visibilitychange', function () {
    if (!perfState.running) return;
    if (document.visibilityState !== 'visible') {
      perfState.paused = true;
      if (perfState.raf) {
        try { window.cancelAnimationFrame(perfState.raf); } catch (e) { /* ignore */ }
        perfState.raf = 0;
      }
      return;
    }
    perfState.paused = false;
    perfState.lastTs = 0;
    if (!perfState.raf) perfState.raf = window.requestAnimationFrame(perfTick);
  });

  /* 设置里的「性能」段：只有开关 + 固定 1 秒刷新说明，不新增调节项、不新增存储键。 */
  function renderPerfSection() {
    var section = injectSettingsSection('perf', '性能');
    if (!section) return 0;
    var body = section.querySelector('.settings-section-body');
    if (!body) return 0;
    body.innerHTML = '';
    var hint = document.createElement('div');
    hint.className = 'settings-hint';
    hint.textContent = '显示帧率、超过 50 毫秒的长帧与图谱绘制耗时。切到后台时自动暂停采样。';
    var row = document.createElement('label');
    row.className = 'settings-check';
    var box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'settings-perf-hud';
    box.checked = perfHudOn();
    box.addEventListener('change', function () {
      try { if (window.SF && SF.settings && SF.settings.set) SF.settings.set(PERF_KEY, box.checked ? 'on' : 'off'); }
      catch (e) { /* ignore */ }
      applyPerfHud();
    });
    var text = document.createElement('span');
    text.textContent = '显示性能 HUD（窗口右下角悬浮）';
    row.appendChild(box);
    row.appendChild(text);
    body.appendChild(row);
    body.appendChild(hint);
    return 1;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { applyPerfHud(); });
  } else {
    applyPerfHud();
  }

  function openSettings(target) {
    SF.syntaxTheme?.prepare();
    SF.displayPreferences?.restore();
    renderAbilitySection();
    renderPerfSection();
    syncGraphSettingsControls();
    syncEdgeSemanticUI();
    if (window.SF && SF.panelBg) SF.panelBg.syncSettings();
    var select = document.getElementById('settings-reg-split');
    if (select) select.value = String(SF.regmap.getDefaultSplitBytes());
    var foldGraphicBox = document.getElementById('settings-reg-fold-graphic');
    if (foldGraphicBox && SF.regmapMap) foldGraphicBox.checked = SF.regmapMap.isGraphicFolded();
    var numberingSelect = document.getElementById('settings-heading-numbering');
    if (numberingSelect) numberingSelect.value = normalizeHeadingNumbering(headingNumbering);
    var skipH1Box = document.getElementById('settings-heading-skip-h1');
    if (skipH1Box) skipH1Box.checked = headingSkipH1;
    SF.tips.kinds.forEach(function (kind) {
      var box = document.getElementById('settings-tip-' + kind);
      if (box) box.checked = SF.tips ? SF.tips.enabled(kind) : true;
    });
    var motionBox = document.getElementById('settings-motion');
    if (motionBox) motionBox.checked = SF.motion ? SF.motion.enabled() : true;
    var smartCtxBox = document.getElementById('settings-smart-ctx');
    if (smartCtxBox && SF.ctxmenu) smartCtxBox.checked = SF.ctxmenu.smartEnabled();
    var autoTempBox = document.getElementById('settings-auto-add-temp');
    if (autoTempBox) autoTempBox.checked = autoAddTemp();
    var toastSelect = document.getElementById('settings-toast-duration');
    if (toastSelect) {
      var toastMs = SF.toastDuration ? SF.toastDuration() : 5000;
      if ([3000, 5000, 10000, 30000, 0].indexOf(toastMs) < 0) toastMs = 5000;
      toastSelect.value = String(toastMs);
    }
    for(const [name,value] of [['delay',SF.info.delay()],['open',SF.info.dwell()]]){
      const select=document.getElementById('settings-hover-'+name);
      if(!Array.from(select.options).some(o=>o.value===String(value)))select.add(new Option(value+' 毫秒',String(value)));
      select.value=String(value);
    }
    if (SF.profile) SF.profile.fillSettings();
    var autoPull = document.getElementById('settings-git-autopull');
    if (autoPull && SF.git) autoPull.checked = SF.git.autoPullEnabled();
    preferences.open(typeof target==='string'?target:'');
    showRegModal('settings-editor');
  }
  function closeSettings() {
    SF.syntaxTheme?.cancel();
    if (window.SF && SF.panelBg) SF.panelBg.cancelDraft();
    hideRegModal('settings-editor');
  }
  function openHelp() {
    var versionEl = document.getElementById('help-version');
    if (versionEl) versionEl.textContent = appVersionLabel;
    showRegModal('help-editor');
    SF.help?.show();
  }
  function closeHelp() {
    hideRegModal('help-editor');
    SF.help?.dismiss();
  }

  /* ---------- 打赏支持 ---------- */
  function openDonate() {
    closeSettings();
    openHelp();
    window.setTimeout(function () {
      var section = document.getElementById('donate-editor');
      if (section) section.scrollIntoView({ block: 'start' });
    }, 30);
  }
  function saveSettings() {
    if(SF.displayPreferences?.dirty()){
      SF.displayPreferences.save().then(ok=>{if(ok&&!SF.displayPreferences.dirty())saveSettings();});
      return;
    }
    var oldHeadingNumbering = headingNumbering;
    var oldHeadingSkipH1 = headingSkipH1;
    var select = document.getElementById('settings-reg-split');
    var applied = SF.regmap.setDefaultSplitBytes(select ? select.value : 4);
    var foldGraphicBox = document.getElementById('settings-reg-fold-graphic');
    var foldGraphic = false;
    if (foldGraphicBox && SF.regmapMap) foldGraphic = SF.regmapMap.setGraphicFold(!!foldGraphicBox.checked);
    var numberingSelect = document.getElementById('settings-heading-numbering');
    headingNumbering = normalizeHeadingNumbering(numberingSelect ? numberingSelect.value : headingNumbering);
    store(HEADING_NUMBERING_KEY, headingNumbering);
    var skipH1Box = document.getElementById('settings-heading-skip-h1');
    headingSkipH1 = !!(skipH1Box && skipH1Box.checked);
    store(HEADING_SKIP_H1_KEY, headingSkipH1 ? '1' : '0');
    SF.tips.kinds.forEach(function (kind) {
      var box = document.getElementById('settings-tip-' + kind);
      if (box && SF.tips) SF.tips.setEnabled(kind, box.checked);
    });
    var motionBox = document.getElementById('settings-motion');
    var motionOn = motionBox ? motionBox.checked : (SF.motion ? SF.motion.enabled() : true);
    if (SF.motion) SF.motion.setEnabled(motionOn);
    var smartCtxBox = document.getElementById('settings-smart-ctx');
    if (smartCtxBox && SF.ctxmenu) SF.ctxmenu.setSmartEnabled(!!smartCtxBox.checked);
    var autoTempBox = document.getElementById('settings-auto-add-temp');
    if (autoTempBox) store(AUTO_ADD_TEMP_KEY, autoTempBox.checked ? '1' : '0');
    var toastSelect = document.getElementById('settings-toast-duration');
    if (toastSelect && SF.setToastDuration) SF.setToastDuration(parseInt(toastSelect.value, 10));
    SF.info.setDelay(document.getElementById('settings-hover-delay').value);
    SF.info.setDwell(document.getElementById('settings-hover-open').value);
    if (SF.profile) SF.profile.saveFromSettings();
    if (window.SF && SF.panelBg) SF.panelBg.saveFromSettings();
    var autoPullBox = document.getElementById('settings-git-autopull');
    if (autoPullBox && SF.git) SF.git.setAutoPull(!!autoPullBox.checked);
    var followBox = document.getElementById('settings-graph-children-follow');
    var childrenFollow = followBox ? followBox.checked : true;
    var modeSelect = document.getElementById('kb-motion-mode');
    var fieldMode = !modeSelect || modeSelect.value !== 'still';
    applyGraphSettingsFromControls();
    SF.syntaxTheme?.commit();
    closeSettings();
    SF.regmap.refreshFigures(doc);
    SF.regmap.refreshFigures(preview);
    if (regModalOpen('register-editor')) updateRegFieldRanges();
    if ((headingNumbering !== oldHeadingNumbering || headingSkipH1 !== oldHeadingSkipH1) && docLoaded) {
      if (view === 'wysiwyg') renderDoc();
      else if (view === 'split') renderPreview();
      scheduleOutline();
    }
    SF.toast('设置已保存：默认拆分单位每 ' + applied + ' 字节' +
      (foldGraphic ? '；折叠字段表时位域图一起收起' : '；位域图保持可见') +
      (motionOn ? '' : '；过渡动画已关闭') +
      (fieldMode ? '；图谱运动：粒子力场' : '；图谱运动：静止，拖动仅移动节点'));
  }

  function onSelectionTerm(pending) {
    if (!pending || !pending.quote) return;
    openTermEditor({
      quote: pending.quote,
      path: current.path
    });
    var sel = window.getSelection();
    if (sel) { try { sel.removeAllRanges(); } catch (e) {} }
  }
  async function jumpToTerm(term) {
    if (!term) return;
    captureNavLocation();
    if (term.path && term.quote) {
      await openFile(term.path);
      if (!isEditable()) return;
      if (view !== 'wysiwyg') await setView('wysiwyg');
      selectQuote(term.quote);
      return;
    }
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (view !== 'wysiwyg') await setView('wysiwyg');
    var marks = SF.$$('span.term-mark', doc);
    for (var i = 0; i < marks.length; i++) {
      if (marks[i].getAttribute('data-term-id') !== term.id) continue;
        centerEditorTarget(marks[i]);
      marks[i].classList.add('term-flash');
      (function (mark) {
        setTimeout(function () { mark.classList.remove('term-flash'); }, 1400);
      })(marks[i]);
      return;
    }
    SF.toast('当前文档中没有找到该术语');
  }
  function rangeFromOffsets(block, start, end) {
    var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
    var pos = 0, startNode = null, startOff = 0, endNode = null, endOff = 0, node;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      if (!startNode && start <= pos + len) {
        startNode = node;
        startOff = Math.max(0, start - pos);
      }
      if (startNode && end <= pos + len) {
        endNode = node;
        endOff = Math.max(0, end - pos);
        break;
      }
      pos += len;
    }
    if (!startNode || !endNode) return null;
    var range = document.createRange();
    range.setStart(startNode, startOff);
    range.setEnd(endNode, endOff);
    return range;
  }
  function selectQuote(quote) {
    if (!quote) return false;
    var selector = 'p,li,td,th,caption,dt,dd,h1,h2,h3,h4,h5,h6,figcaption,div.note,div.term,blockquote,pre';
    var blocks = SF.$$(selector, doc);
    for (var i = 0; i < blocks.length; i++) {
      var index = blocks[i].textContent.indexOf(quote);
      if (index < 0) continue;
      var range = rangeFromOffsets(blocks[i], index, index + quote.length);
      if (!range) continue;
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      doc.focus();
      var host = range.startContainer.nodeType === 3 ? range.startContainer.parentNode : range.startContainer;
      if (host && host.scrollIntoView) centerEditorTarget(host);
      return true;
    }
    SF.toast('未在当前文档中找到该术语的原文');
    return false;
  }

  /* ---------- annexes & references ---------- */
  function markdownNow() {
    if (!isEditable()) return current.md;
    if (view === 'wysiwyg' && mdDirty) {
      var notes = annotations ? annotations.getList().filter(function (a) { return a.type === 'note'; }) : [];
      current.md = SF.markdown.toMarkdown(doc, { notes: notes });
      mdDirty = false;
    }
    return current.md;
  }
  function renderSections(force, sourceMd) {
    var targets = ['annex', 'refs', 'figures', 'registers'];
    var any = !!force;
    for (var i = 0; i < targets.length && !any; i++) any = panelVisible(targets[i]);
    /* 相关面板都未激活时跳过整篇文档转换。 */
    if (!any) return;
    /* 切换文档时正文就是刚读入的源码，直接用它统计各面板数量，省掉一次整页 DOM→Markdown。 */
    var md = isEditable() ? (sourceMd != null ? sourceMd : markdownNow()) : null;
    if (force || panelVisible('annex')) renderAnnexPanel(md);
    if (force || panelVisible('refs')) renderRefPanel(md);
    if (force || panelVisible('links')) renderLinks(md);
    if (force || panelVisible('figures')) renderFiguresPanel(md);
    if (force || panelVisible('registers')) updateRegistersFor(md);
  }
  function renderAnnexPanel(md) {
    var listEl = document.getElementById('annex-list');
    var emptyEl = document.getElementById('annex-empty');
    var countEl = document.getElementById('annex-count');
    if (!listEl) return;
    var annexes = md == null ? [] : SF.markdown.parseAnnexes(md);
    listEl.innerHTML = '';
    if (countEl) countEl.textContent = String(annexes.length);
    if (emptyEl) emptyEl.style.display = annexes.length ? 'none' : 'block';
    annexes.forEach(function (annex) {
      var item = document.createElement('div');
      item.className = 'annex-item';
      item.setAttribute('data-annex-letter', annex.letter);
      var line = document.createElement('div');
      line.className = 'annex-line';
      line.innerHTML =
        '<span class="annex-letter">' + SF.escapeHtml(annex.letter) + '</span>' +
        '<span class="annex-title">' + SF.escapeHtml(annex.title || '（未命名附录）') + '</span>';
      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'annex-add';
      add.textContent = '+ 小节';
      add.title = '在附录 ' + annex.letter + ' 中新增小节';
      add.addEventListener('click', function (event) {
        event.stopPropagation();
        addAnnexSub(annex);
      });
      line.appendChild(add);
      line.addEventListener('click', function () {
        jumpToHeadingText(annex.title || ('附录 ' + annex.letter), annex.line);
      });
      item.appendChild(line);
      annex.children.forEach(function (child) {
        var sub = document.createElement('div');
        sub.className = 'annex-sub';
        sub.setAttribute('data-annex-letter', annex.letter);
        sub.setAttribute('data-annex-number', child.number);
        sub.innerHTML = '<span class="no">' + SF.escapeHtml(child.number) + '</span>' +
          SF.escapeHtml(child.title || '（未命名小节）');
        sub.addEventListener('click', function () {
          jumpToHeadingText(child.title || child.number, child.line);
        });
        item.appendChild(sub);
      });
      listEl.appendChild(item);
    });
  }
  /* P1 参考文献面板：工作区全局库，搜索/样式切换/插入/编辑/删除。 */
  var refPanelTab = 'current';
  function renderRefPanel(md) {
    var listEl = document.getElementById('ref-list');
    var emptyEl = document.getElementById('refs-empty');
    if (!listEl) return;
    if (!SF.refs) {
      if (emptyEl) { emptyEl.style.display = 'block'; emptyEl.textContent = '参考文献模块未加载'; }
      return;
    }
    // The graph only needs citation data for documents that cite something.
    // Do not bootstrap a whole SQLite library just to clear a hidden list.
    if (!panelVisible('refs') && (!md?.includes('@') || !SF.refs.citationsInMarkdown(md).length)) {
      kbMap?.setCitations?.([],true);
      return;
    }
    const owner=current,revision=current.edit;
    SF.refs.ensureLoaded().then(function () {
      if (current!==owner || current.edit!==revision) return;
      if (panelVisible('refs')) {
        renderRefTabs();
        if (refPanelTab === 'current') renderCurrentRefs(md);
        else renderGlobalRefList();
      }
      syncGraphCitations(md);
    });
  }

  function renderRefTabs() {
    var tabsEl = document.getElementById('ref-library-tabs');
    if (!tabsEl || !SF.refs) return;
    tabsEl.innerHTML = '';
    var currentBtn = document.createElement('button');
    currentBtn.type = 'button';
    currentBtn.textContent = '当前引用';
    currentBtn.className = refPanelTab === 'current' ? 'on' : '';
    currentBtn.addEventListener('click', function () {
      refPanelTab = 'current';
      renderRefTabs();
      renderCurrentRefs();
    });
    tabsEl.appendChild(currentBtn);
    SF.refs.libraries().forEach(function (lib) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = (lib.name || lib.id) + (lib.count != null ? ' · ' + lib.count : '');
      btn.title = lib.name || lib.id;
      btn.className = refPanelTab === lib.id ? 'on' : '';
      btn.addEventListener('click', function () {
        SF.refs.setActiveLibrary(lib.id).then(function () {
          refPanelTab = lib.id;
          renderRefTabs();
          renderGlobalRefList();
        });
      });
      btn.setAttribute('data-own-context-menu','1');
      btn.addEventListener('contextmenu', function (event) {
        event.preventDefault();
        if (lib.id === 'default') return;
        openContextMenu([ctxGroup('文献库', [
          ctxItem('重命名文献库…', async function () {
            var name = window.prompt('文献库名称', lib.name || lib.id);
            if (!name || !String(name).trim()) return;
            try {
              await SF.api.refsLibraryRename(lib.id, String(name).trim());
              await SF.refs.ensureLoaded(true);
              renderRefTabs();
              SF.toast('文献库已重命名');
            } catch (err) { SF.toast('重命名失败：' + (err && err.message ? err.message : err)); }
          }),
          ctxItem('删除文献库', async function () {
            if (!window.confirm('删除文献库「' + (lib.name || lib.id) + '」？库必须为空。')) return;
            try {
              await SF.refs.removeLibrary(lib.id);
              refPanelTab = 'current';
              renderRefTabs();
              renderCurrentRefs();
              SF.toast('文献库已删除');
            } catch (err) { SF.toast('删除失败：' + (err && err.message ? err.message : err)); }
          }, { danger: true })
        ])], event.clientX, event.clientY);
      });
      tabsEl.appendChild(btn);
    });
    var addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'ref-tab-new';
    addBtn.textContent = '+ 新建库';
    addBtn.addEventListener('click', async function () {
      var name = window.prompt('新文献库名称', '新文献库');
      if (!name || !String(name).trim()) return;
      try {
        await SF.refs.createLibrary(String(name).trim());
        renderRefTabs();
        renderGlobalRefList();
      } catch (err) {
        SF.toast('新建文献库失败：' + (err && err.message ? err.message : err));
      }
    });
    tabsEl.appendChild(addBtn);
  }

  function currentRefMarkdown() {
    if (isEditable()) {
      try { return markdownNow(); } catch (e) {}
    }
    return current.md || '';
  }

  /* md 已由调用方从同一份文档生成时直接复用，避免重复做整篇 DOM→Markdown。 */
  function refMarkdown(md) {
    return md != null ? md : currentRefMarkdown();
  }

  function syncGraphCitations(md,defer) {
    if (!kbMap || !kbMap.setCitations || !SF.refs) return;
    var cites = SF.refs.citationsInMarkdown(refMarkdown(md));
    var seen = Object.create(null);
    var list = [];
    var sourceByKey = Object.create(null);
    if (cites.length && view === 'wysiwyg' && isEditable()) {
      // Keep the same last-occurrence association in one document-order pass.
      let heading=null;
      doc.querySelectorAll('h1,h2,h3,h4,h5,h6,.sf-pandoc-cite').forEach(function (span) {
        if (/^H[1-6]$/.test(span.tagName)) {heading=span;return;}
        if (!heading || !heading.id) return;
        SF.refs.citationsInMarkdown(citeSpanRaw(span)).forEach(function (cite) {
          sourceByKey[String(cite.key).toLowerCase()] = 'heading:' + heading.id;
        });
      });
    }
    cites.forEach(function (cite) {
      var lower = String(cite.key).toLowerCase();
      if (seen[lower]) return;
      seen[lower] = true;
      var item = SF.refs.itemByKey(cite.key);
      list.push({
        key: cite.key,
        id: item && item.id ? item.id : 'key:' + lower,
        title: item ? (SF.refs.itemTitle(item) || '') : '缺失文献',
        source: sourceByKey[lower] || ''
      });
    });
    kbMap.setCitations(list,defer);
  }

  function renderCurrentRefs(md) {
    var listEl = document.getElementById('ref-list');
    var emptyEl = document.getElementById('refs-empty');
    if (!listEl || !SF.refs) return;
    var citations = SF.refs.citationsInMarkdown(refMarkdown(md));
    listEl.innerHTML = '';
    if (emptyEl) {
      emptyEl.style.display = citations.length ? 'none' : 'block';
      emptyEl.textContent = citations.length ? '' : '当前文档没有 Pandoc 引用。';
    }
    var actions = document.createElement('div');
    actions.className = 'ref-current-actions';
    actions.style.display = 'none';
    listEl.appendChild(actions);
    citations.forEach(function (cite) {
      var item = SF.refs.itemByKey(cite.key);
      var row = document.createElement('div');
      row.className = 'ref-item ref-current-item';
      row.setAttribute('data-cite-key', cite.key);
      row.title = '单击跳到正文中的引用位置；右键可解除引用';
      row.addEventListener('click', function () { jumpToCitation(cite.key); });
      var head = document.createElement('div');
      head.className = 'ref-head';
      var key = document.createElement('span');
      key.className = 'ref-key';
      key.textContent = '[@' + cite.key + ']';
      var title = document.createElement('span');
      title.className = 'ref-title';
      title.textContent = item ? (SF.refs.itemTitle(item) || '（无标题）') : '缺失文献';
      head.appendChild(key);
      head.appendChild(title);
      var meta = document.createElement('div');
      meta.className = 'ref-meta';
      meta.textContent = (item ? (SF.refs.itemMeta(item) || '') : '文献库中找不到此 key') + ' · 引用 ' + cite.count + ' 次';
      row.appendChild(head);
      row.appendChild(meta);
      listEl.appendChild(row);
    });
  }

  function citeSpanRaw(span) {
    return span && span.getAttribute ? (span.getAttribute('data-cite-raw') || span.textContent || '') : '';
  }

  function keyInCitationRaw(raw, key) {
    var re = /-?@([A-Za-z0-9_:.\-\u4e00-\u9fff]+)/g;
    var m;
    while ((m = re.exec(String(raw || '')))) {
      if (m[1].toLowerCase() === String(key || '').toLowerCase()) return true;
    }
    return false;
  }

  function jumpToCitation(key) {
    if (!isEditable()) return;
    captureNavLocation();
    var spans = Array.prototype.slice.call(doc.querySelectorAll('.sf-pandoc-cite'));
    for (var i = 0; i < spans.length; i++) {
      if (keyInCitationRaw(citeSpanRaw(spans[i]), key)) {
        spans[i].scrollIntoView({ block: 'center' });
        var range = document.createRange();
        range.selectNodeContents(spans[i]);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
    }
    SF.toast('当前视图没有找到该引用');
  }

  async function removeCitationKey(key) {
    if (!isEditable()) return;
    if (view === 'wysiwyg') {
      var spans = Array.prototype.slice.call(doc.querySelectorAll('.sf-pandoc-cite'));
      var removed = 0;
      spans.forEach(function (span) {
        if (!keyInCitationRaw(citeSpanRaw(span), key)) return;
        span.remove();
        removed++;
      });
      if (!removed) { SF.toast('当前视图没有找到该引用'); return; }
      current.md = SF.markdown.toMarkdown(doc);
      renderDoc();
      renderPreview();
      markDirty();
    } else {
      var text = current.md || '';
      var re = /\[([^\]\n]*@[^\]\n]*)\]/g;
      var changed = false;
      text = text.replace(re, function (whole, inner) {
        if (!keyInCitationRaw(inner, key)) return whole;
        changed = true;
        return '';
      });
      if (!changed) { SF.toast('当前视图没有找到该引用'); return; }
      current.md = text;
      if (source) source.value = text;
      renderPreview();
      markDirty();
    }
    renderCurrentRefs();
    rerenderReferenceViews();
    syncGraphCitations();
    SF.toast('已解除引用（文献库条目未删除）');
  }

  async function removeAllCurrentCitations() {
    if (!isEditable()) return;
    if (!window.confirm('移除当前文档中的全部 Pandoc 引用？文献库条目不会删除。')) return;
    if (view === 'wysiwyg') {
      doc.querySelectorAll('.sf-pandoc-cite').forEach(function (span) { span.remove(); });
      current.md = SF.markdown.toMarkdown(doc);
      renderDoc();
      renderPreview();
      markDirty();
    } else {
      current.md = String(current.md || '').replace(/\[([^\]\n]*@[^\]\n]*)\]/g, '');
      if (source) source.value = current.md;
      renderPreview();
      markDirty();
    }
    renderCurrentRefs();
    rerenderReferenceViews();
    syncGraphCitations();
    SF.toast('已移除当前文档全部引用');
  }

  function renderGlobalRefList() {
    var listEl = document.getElementById('ref-list');
    var emptyEl = document.getElementById('refs-empty');
    var countEl = document.getElementById('ref-count');
    if (!listEl || !SF.refs) return;
    var search = document.getElementById('ref-search');
    var query = search ? String(search.value || '').trim().toLowerCase() : '';
    var all = SF.refs.items();
    var shown = all.filter(function (item) {
      if (!query) return true;
      var hay = [
        item.citationKey, item.title, SF.refs.authorText(item),
        item['container-title'], item.DOI
      ].join(' ').toLowerCase();
      return hay.indexOf(query) >= 0;
    });
    if (countEl) countEl.textContent = String(all.length);
    if (emptyEl) {
      emptyEl.style.display = all.length ? 'none' : 'block';
      emptyEl.textContent = all.length
        ? '没有匹配的文献'
        : '文献库为空。点击「+ 文献」新建，或从文献库文件导入。';
    }
    listEl.innerHTML = '';
    shown.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'ref-item';
      row.setAttribute('data-ref-id', item.id || '');
      row.title = '双击编辑文献；右键插入引用 / 编辑 / 删除';
      row.addEventListener('dblclick', function () { openRefItemEditor(item.id); });
      var head = document.createElement('div');
      head.className = 'ref-head';
      var key = document.createElement('span');
      key.className = 'ref-key';
      key.textContent = '[' + (item.citationKey || '') + ']';
      var title = document.createElement('span');
      title.className = 'ref-title';
      title.textContent = SF.refs.itemTitle(item) || '（无标题）';
      head.appendChild(key);
      head.appendChild(title);
      var meta = document.createElement('div');
      meta.className = 'ref-meta';
      meta.textContent = SF.refs.itemMeta(item) || '（无作者/年份）';
      row.appendChild(head);
      row.appendChild(meta);
      listEl.appendChild(row);
    });
  }

  function refGroupEl(name, label, entries, isUncited) {
    var group = document.createElement('div');
    group.className = 'ref-group';
    group.setAttribute('data-group', name);
    var open = refGroupOpen(name);
    var head = document.createElement('button');
    head.type = 'button';
    head.className = 'ref-group-head';
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    var arrow = document.createElement('span');
    arrow.className = 'ref-group-arrow';
    arrow.textContent = open ? '▾' : '▸';
    var title = document.createElement('span');
    title.className = 'ref-group-name';
    title.textContent = label;
    var badge = document.createElement('span');
    badge.className = 'ref-group-count';
    badge.textContent = String(entries.length);
    head.appendChild(arrow);
    head.appendChild(title);
    head.appendChild(badge);
    var body = document.createElement('div');
    body.className = 'ref-group-body' + (open ? '' : ' hidden');
    entries.forEach(function (entry) {
      body.appendChild(refItemEl(entry, isUncited));
    });
    if (!entries.length) {
      var none = document.createElement('p');
      none.className = 'ref-group-empty';
      none.textContent = isUncited ? '没有未引用的文献' : '正文中还没有引用任何文献';
      body.appendChild(none);
    }
    head.addEventListener('click', function () {
      var next = !refGroupOpen(name);
      setRefGroupOpen(name, next);
      head.setAttribute('aria-expanded', next ? 'true' : 'false');
      arrow.textContent = next ? '▾' : '▸';
      body.classList.toggle('hidden', !next);
    });
    group.appendChild(head);
    group.appendChild(body);
    return group;
  }

  function refItemEl(entry, isUncited) {
    var li = document.createElement('div');
    li.className = 'ref-item' + (isUncited ? ' is-uncited' : '');
    li.setAttribute('data-ref-key', entry.key);
    li.setAttribute('data-uncited', isUncited ? '1' : '0');
    var head = document.createElement('div');
    head.className = 'ref-head';
    var keyEl = document.createElement('span');
    keyEl.className = 'ref-key';
    keyEl.textContent = isUncited ? '未引用' : '[' + entry.number + ']';
    var textEl = document.createElement('span');
    textEl.className = 'ref-text';
    textEl.textContent = entry.text;
    head.appendChild(keyEl);
    head.appendChild(textEl);

    var ins = document.createElement('button');
    ins.type = 'button';
    ins.className = 'ref-ins';
    ins.textContent = '插入';
    ins.title = '在光标处插入引用';
    ins.addEventListener('click', function (event) {
      event.stopPropagation();
      insertCitation(entry.key);
    });
    head.appendChild(ins);

    var edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'ref-edit';
    edit.textContent = '编辑';
    edit.title = '修改这条文献的条目文本';
    edit.addEventListener('click', function (event) {
      event.stopPropagation();
      editRefEntry(entry.key);
    });
    head.appendChild(edit);

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'ref-del';
    del.textContent = '删除';
    del.title = isUncited ? '从文献库删除该条目' : '删除条目及正文中所有引用';
    del.addEventListener('click', function (event) {
      event.stopPropagation();
      removeRefEntry(entry.key);
    });
    head.appendChild(del);

    head.addEventListener('click', function () {
      if (!isUncited && entry.occurrences.length) jumpToCitation(entry.key, 0, entry.occurrences[0]);
    });
    li.appendChild(head);

    if (!isUncited) {
      var usage = document.createElement('div');
      usage.className = 'ref-usage';
      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'ref-usage-toggle';
      toggle.setAttribute('aria-expanded', refUsageOpen(entry.key) ? 'true' : 'false');
      toggle.textContent = '引用 ' + entry.occurrences.length + ' 处 ▾';
      usage.appendChild(toggle);
      var body = document.createElement('div');
      body.className = 'ref-usage-body' + (refUsageOpen(entry.key) ? '' : ' hidden');
      entry.occurrences.forEach(function (occ, index) {
        var row = document.createElement('div');
        row.className = 'ref-usage-row';
        row.setAttribute('data-ref-key', entry.key);
        row.setAttribute('data-cite-index', String(index));
        row.setAttribute('data-cite-line', String(occ.line));
        var label = document.createElement('button');
        label.type = 'button';
        label.className = 'ref-usage-jump';
        label.textContent = '第 ' + (index + 1) + ' 处 · 第 ' + (occ.line + 1) + ' 行';
        label.title = '跳到正文该处引用';
        label.addEventListener('click', function (event) {
          event.stopPropagation();
          jumpToCitation(entry.key, index, occ);
        });
        var delOne = document.createElement('button');
        delOne.type = 'button';
        delOne.className = 'ref-usage-del';
        delOne.textContent = '删除引用';
        delOne.title = '只删除这一处引用，保留文献条目';
        delOne.addEventListener('click', function (event) {
          event.stopPropagation();
          removeCitation(entry.key, index);
        });
        row.appendChild(label);
        row.appendChild(delOne);
        body.appendChild(row);
      });
      usage.appendChild(body);
      toggle.addEventListener('click', function (event) {
        event.stopPropagation();
        var next = !refUsageOpen(entry.key);
        setRefUsageOpen(entry.key, next);
        toggle.setAttribute('aria-expanded', next ? 'true' : 'false');
        body.classList.toggle('hidden', !next);
      });
      li.appendChild(usage);
    }
    return li;
  }

  /* 分组折叠状态按文档记忆；未引用组默认收起。 */
  var REF_GROUPS_KEY = 'sf-desk-ref-groups';
  var refGroupState = null;
  function refGroupMap() {
    if (!refGroupState) {
      try { refGroupState = JSON.parse(read(REF_GROUPS_KEY) || '{}') || {}; }
      catch (e) { refGroupState = {}; }
    }
    return refGroupState;
  }
  function refGroupOpen(name) {
    var map = refGroupMap();
    var docState = map[current.path || 'demo'] || {};
    if (docState[name] != null) return !!docState[name];
    return name === 'cited';
  }
  function setRefGroupOpen(name, open) {
    var map = refGroupMap();
    var docKey = current.path || 'demo';
    if (!map[docKey]) map[docKey] = {};
    map[docKey][name] = !!open;
    store(REF_GROUPS_KEY, JSON.stringify(map));
  }

  /* 文献引用位置的展开状态按文档记忆，避免每次刷新面板都收起。 */
  var REF_USAGE_KEY = 'sf-desk-ref-usage';
  var refUsageState = null;
  function refUsageMap() {
    if (!refUsageState) {
      try { refUsageState = JSON.parse(read(REF_USAGE_KEY) || '{}') || {}; }
      catch (e) { refUsageState = {}; }
    }
    return refUsageState;
  }
  function refUsageOpen(key) {
    var map = refUsageMap();
    return (map[current.path || 'demo'] || {})[key] !== false;
  }
  function setRefUsageOpen(key, open) {
    var map = refUsageMap();
    var docKey = current.path || 'demo';
    if (!map[docKey]) map[docKey] = {};
    map[docKey][key] = !!open;
    store(REF_USAGE_KEY, JSON.stringify(map));
  }
  async function jumpToCitation(key, index, occ) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    captureNavLocation();
    if (view === 'wysiwyg') {
      var sups = SF.$$('sup.sf-cite', doc).filter(function (sup) {
        return sup.getAttribute('data-cite-key') === SF.citations.cleanKey(key);
      });
      if (sups[index]) {
        centerEditorTarget(sups[index]);
        sups[index].classList.remove('cite-flash');
        void sups[index].offsetWidth;
        sups[index].classList.add('cite-flash');
        return;
      }
    }
    var offset = SF.citations.occurrenceOffset(source.value, key, index);
    if (offset >= 0) jumpToLine(occ.line);
    else if (occ && occ.line != null) jumpToLine(occ.line);
  }
  async function removeCitation(key, index) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var md = markdownNow();
    var next = SF.citations.removeMarker(md, key, index);
    if (next === md) { SF.toast('未找到这处引用'); return; }
    await normalizeCitations(next);
    revealPanel('refs');
    SF.toast('已删除这处引用（文献条目保留在库中）');
  }
  /* ---------- anchors & links ---------- */
  var LINK_GROUPS_KEY = 'sf-desk-link-groups';
  var linkGroupState = null;
  function linkGroups() {
    if (!linkGroupState) {
      try { linkGroupState = JSON.parse(read(LINK_GROUPS_KEY) || '{}') || {}; }
      catch (e) { linkGroupState = {}; }
    }
    return linkGroupState;
  }
  function linkGroupOpen(kind) {
    return linkGroups()[kind] !== false;
  }
  function toggleLinkGroup(kind) {
    var state = linkGroups();
    state[kind] = !linkGroupOpen(kind);
    store(LINK_GROUPS_KEY, JSON.stringify(state));
    refreshLinksPanel();
  }

  function renderLinks(md) {
    var listEl = document.getElementById('link-list');
    var emptyEl = document.getElementById('links-empty');
    var countEl = document.getElementById('link-count');
    var badgeEl = document.getElementById('link-badge');
    if (!listEl) return;
    var markdown = md !== undefined ? md : (isEditable() ? markdownNow() : null);
    var anchors = markdown == null ? [] : SF.links.parseAnchors(markdown);
    var links = markdown == null ? [] : SF.links.parseLinks(markdown);
    var ids = Object.create(null);
    if (markdown != null) {
      SF.links.collectHeadings(markdown).forEach(function (h) { ids[h.id] = true; });
      anchors.forEach(function (a) { ids[a.id] = true; });
      /* 图片/时序图的文内锚点只用于跳转与预览，不进入节点图谱，但不应被判成失配。 */
      SF.markdown.parseFigures(markdown).forEach(function (fig) {
        if (fig && fig.id && (fig.kind === 'image' || fig.kind === 'timing')) ids[fig.id] = true;
      });
    }
    function internalId(link) {
      var id = String(link.target || '').replace(/^#/, '');
      try { id = decodeURIComponent(id); } catch (e) {}
      return id;
    }
    var broken = links.filter(function (link) {
      return link.kind === 'internal' && !ids[internalId(link)];
    });
    var normalLinks = links.filter(function (link) {
      return !(link.kind === 'internal' && !ids[internalId(link)]);
    });
    var total = anchors.length + links.length;
    listEl.innerHTML = '';
    var countText = anchors.length + ' 个锚点 · ' + links.length + ' 个链接';
    if (broken.length) countText += ' · ' + broken.length + ' 个失配';
    if (countEl) countEl.textContent = countText;
    if (badgeEl) badgeEl.textContent = String(total);
    if (emptyEl) emptyEl.style.display = total ? 'none' : 'block';
    if (!total) return;

    function group(kind, title, count) {
      var open = linkGroupOpen(kind);
      var sec = document.createElement('section');
      sec.className = 'link-group' + (open ? '' : ' collapsed');
      sec.setAttribute('data-group', kind);
      var head = document.createElement('button');
      head.type = 'button';
      head.className = 'link-group-title';
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      head.innerHTML = '<span class="caret"></span><span class="gttl">' +
        SF.escapeHtml(title) + '</span><em>' + count + '</em>';
      head.addEventListener('click', function () { toggleLinkGroup(kind); });
      var body = document.createElement('ul');
      body.className = 'link-group-body';
      sec.appendChild(head);
      sec.appendChild(body);
      listEl.appendChild(sec);
      return body;
    }

    if (anchors.length) {
      var anchorBody = group('anchor', '锚点', anchors.length);
      anchors.forEach(function (anchor) {
        var li = document.createElement('li');
        li.className = 'link-item';
        li.title = '跳转到锚点';
        var main = document.createElement('div');
        main.className = 'link-item-main';
        main.innerHTML = '<div class="link-item-label">' + SF.escapeHtml(anchor.label) + '</div>' +
          '<div class="link-item-id">#' + SF.escapeHtml(anchor.id) + '</div>';
        var actions = document.createElement('div');
        actions.className = 'link-item-actions';
        var linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.textContent = '链接';
        linkBtn.title = '创建指向此锚点的引用';
        linkBtn.addEventListener('click', function (event) {
          event.stopPropagation();
          openLinkEditor({ internal: anchor.id, text: savedDocText || anchor.label });
        });
        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.textContent = '删除';
        delBtn.title = '删除此锚点';
        delBtn.addEventListener('click', function (event) {
          event.stopPropagation();
          deleteAnchor(anchor);
        });
        actions.appendChild(linkBtn);
        actions.appendChild(delBtn);
        li.appendChild(main);
        li.appendChild(actions);
        li.addEventListener('click', function () { jumpToAnchor(anchor); });
        anchorBody.appendChild(li);
      });
    }

    function linkItem(link, isBroken) {
      var internal = link.kind === 'internal';
      var li = document.createElement('li');
      li.className = 'link-item' + (isBroken ? ' is-broken' : '');
      li.title = isBroken ? '目标不存在：' + link.target :
        (internal ? '跳转到文内位置' : '在浏览器中打开');
      var main = document.createElement('div');
      main.className = 'link-item-main';
      main.innerHTML = '<div class="link-item-label">' + SF.escapeHtml(link.text) +
        (isBroken ? '<span class="link-broken-tag">失配</span>' : '') + '</div>' +
        '<div class="link-item-id">' + SF.escapeHtml(link.target) + '</div>';
      var actions = document.createElement('div');
      actions.className = 'link-item-actions';
      var openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.textContent = isBroken ? '检查' : (internal ? '定位' : '打开');
      openBtn.addEventListener('click', function (event) {
        event.stopPropagation();
        if (isBroken) SF.toast('目标不存在：' + link.target + '，请检查锚点或标题');
        else followLink(link);
      });
      actions.appendChild(openBtn);
      li.appendChild(main);
      li.appendChild(actions);
      li.addEventListener('click', function () {
        if (isBroken) SF.toast('目标不存在：' + link.target + '，请检查锚点或标题');
        else followLink(link);
      });
      return li;
    }

    if (normalLinks.length) {
      var linkBody = group('link', '链接', normalLinks.length);
      normalLinks.forEach(function (link) { linkBody.appendChild(linkItem(link, false)); });
    }
    if (broken.length) {
      var brokenBody = group('broken', '失配链接', broken.length);
      broken.forEach(function (link) { brokenBody.appendChild(linkItem(link, true)); });
    }
  }

  /* ---------- 图片、电路与表格：题注 ---------- */
  var figFocusIndex = -1;
  var figurePanel=null,figureOwner=null,figureRevision;

  function figureOrdinals(figs) {
    var counters = { image: 0, table: 0, circuit: 0, timing: 0, mermaid: 0 };
    figs.forEach(function (fig) {
      counters[fig.kind] = (counters[fig.kind] || 0) + 1;
      fig.ordinal = counters[fig.kind];
    });
    return figs;
  }

  function figureKindLabel(kind) {
    return kind === 'image' ? '图片' : (kind === 'circuit' ? '电路' : (kind === 'timing' ? '时序图' : (kind === 'mermaid' ? 'Mermaid 图' : '表格')));
  }

  function renderFiguresPanel(md) {
    const markdown=md!==undefined ? md : (isEditable()?markdownNow():null);
    const owner=markdown==null?null:current;
    const reset=figureOwner!==owner;
    if (reset) figFocusIndex=-1;
    figureOwner=owner;
    figureRevision=owner?.edit;
    const figures=markdown==null?[]:figureOrdinals(SF.markdown.parseFigures(markdown));
    document.getElementById('fig-count').textContent=String(figures.length);
    if (!figurePanel) figurePanel=SF.figurePanel.create(figurePanelRow,()=>{figFocusIndex=-1;});
    // Numbered captions come from the real preview, never a second counter.
    const visible=owner && panelVisible('figures');
    const rendered=visible ? collectFigureListItems(figures) : [];
    figurePanel.set(visible ? figures : [],figFocusIndex,reset);
    renderFigureListActions(rendered);
  }

  function figurePanelRow(fig) {
    const owner=figureOwner, revision=figureRevision;
    function run(action) {
      if (!owner || owner!==current || !isEditable()) return;
      if (owner.edit!==revision) {
        renderFiguresPanel();
        SF.toast('正文已修改，图表列表已更新，请重新选择');
        return;
      }
      action(fig);
    }
    var isImage = fig.kind === 'image';
    var isCircuit = fig.kind === 'circuit';
    var isMermaid = fig.kind === 'mermaid';
    var isTiming = fig.kind === 'timing';
    var item = document.createElement('div');
    item.className = 'fig-item' + (fig.index === figFocusIndex ? ' current' : '');
    item.setAttribute('data-fig-index', String(fig.index));
    item.title = isImage ? (fig.src || '图片') : (isCircuit ? (fig.src || '电路') : (isMermaid ? 'Mermaid 图' : (isTiming ? '时序图' : '表格 ' + fig.ordinal)));
    if (fig.caption) item.title+=' · '+fig.caption;

    var media = document.createElement('div');
    media.className = 'fig-thumb' + (isImage ? '' : (isCircuit ? ' is-circuit' : ' is-table'));
    if (isCircuit && fig.src) {
      var cimg = document.createElement('img');
      cimg.alt = '';
      cimg.loading='lazy';
      var cpng = fig.src.replace(/\.cir(?:[?#].*)?$/i, '.png');
      var csvg = fig.src.replace(/\.cir(?:[?#].*)?$/i, '.svg');
      cimg.src = assetUrl(cpng);
      cimg.setAttribute('data-fallback', assetUrl(csvg));
      cimg.addEventListener('error', function () {
        var fallback = cimg.getAttribute('data-fallback');
        if (fallback && cimg.getAttribute('src') !== fallback) {
          cimg.setAttribute('src', fallback);
          return;
        }
        cimg.remove();
      });
      media.appendChild(cimg);
    } else if (isImage && fig.src) {
      var img = document.createElement('img');
      img.loading='lazy';
      img.alt = '';
      img.src = assetUrl(fig.src);
      img.addEventListener('error', function () { img.remove(); });
      media.appendChild(img);
    } else {
      const icon=isTiming?'M2 16h5V7h6v9h5V7h4':isMermaid?'M12 3l9 9-9 9-9-9Z':'M3 4h18v16H3zM3 10h18M3 15h18M10 10v10';
      media.innerHTML='<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" '+
        'stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="'+icon+'"/></svg>';
    }

    var body = document.createElement('button');
    body.type='button';
    body.className = 'fig-item-body';
    body.innerHTML =
      '<span class="fig-item-head"><span class="fig-no">' + SF.escapeHtml(fig.displayNumber||('行 '+(fig.line+1))) +
      '</span><span class="fig-src">' + SF.escapeHtml(isCircuit ? SF.basename(fig.src || '') : (isImage ? SF.basename(fig.src || '') : (isMermaid ? 'Mermaid' : (isTiming ? 'WaveDrom' : 'Markdown 表格')))) +
      '</span></span>' +
      '<span class="fig-item-caption' + (fig.caption ? '' : ' empty') + '">' +
      SF.escapeHtml(fig.displayTitle || fig.caption || '（无题注，点击「题注」添加）') + '</span>';

    var actions = document.createElement('div');
    actions.className = 'fig-item-actions';
    var capBtn = document.createElement('button');
    capBtn.type = 'button';
    capBtn.textContent = fig.caption ? '改题注' : '加题注';
    capBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      run(editFigureCaption);
    });
    actions.appendChild(capBtn);

    item.appendChild(media);
    item.appendChild(body);
    item.appendChild(actions);
    item.addEventListener('click', function () { run(jumpToFigure); });
    return item;
  }

  /* D2（v1.21.0）：图表清单的采集与动作。
     编号一律取自渲染结果（.sf-fig-number，由 markdown.js 在渲染期分配），这里不重算，
     因此清单与正文一定一致；源码视图没有渲染 DOM，取不到图号，动作置灰。 */
  function collectFigureListItems(sourceFigures) {
    var root = view === 'wysiwyg' ? doc : (view === 'split' ? preview : null);
    if (!root) return [];
    var items = [];
    const sources=new Map(),ordinals=new Map();
    if (sourceFigures) for (const fig of sourceFigures) {
      if (!sources.has(fig.kind)) sources.set(fig.kind,[]);
      sources.get(fig.kind).push(fig);
    }
    $$('figure.sf-fig, figure.sf-wavedrom', root).forEach(function (figure) {
      var noEl = figure.querySelector('.sf-fig-number');
      var noText = noEl ? String(noEl.textContent || '').replace(/\s+/g, ' ').trim() : '';
      var titleEl = figure.querySelector('.sf-fig-title');
      if (sourceFigures) {
        const kind=figure.getAttribute('data-fig-kind') || (figure.classList.contains('sf-wavedrom')?'timing':'image');
        const index=ordinals.get(kind)||0, fig=sources.get(kind)?.[index];
        if (fig && noText) {
          fig.displayNumber=noText;
          fig.displayTitle=titleEl?.textContent.trim();
        }
        ordinals.set(kind,index+1);
      }
      var parts = noText.split(' ');
      items.push({
        kind: figure.getAttribute('data-fig-kind') === 'table' ? 'table' : 'figure',
        number: parts.length > 1 ? parts[parts.length - 1] : noText,
        title: titleEl ? String(titleEl.textContent || '').replace(/\s+/g, ' ').trim() : '',
        label: figure.getAttribute('data-sf-fig-label') || ''
      });
    });
    return items;
  }

  /* 面板底部独立一行（不挤进 tab 行），按钮复用既有 toast 与插入出口。 */
  function renderFigureListActions(items) {
    var panel = document.getElementById('figures-panel');
    if (!panel) return;
    var list = Array.isArray(items) ? items : [];
    var row = panel.querySelector('.figures-actions');
    if (!row) {
      row = document.createElement('div');
      row.className = 'figures-actions';
      [['复制清单', 'figures.copy-list', copyFigureList],
        ['插入到文末', 'figures.insert-list', insertFigureList]].forEach(function (spec) {
        var button = document.createElement('button');
        button.type = 'button';
        button.textContent = spec[0];
        button.setAttribute('data-sf-action', spec[1]);
        button.addEventListener('click', function () { spec[2](); });
        row.appendChild(button);
      });
      panel.appendChild(row);
    }
    var rendered = view === 'wysiwyg' || view === 'split';
    var hint = rendered
      ? (list.length ? '共 ' + list.length + ' 条图表' : '当前文档没有图表')
      : '切到渲染视图后生成图表清单';
    Array.prototype.forEach.call(row.querySelectorAll('button'), function (button) {
      button.disabled = !rendered || !list.length;
      button.title = hint;
    });
    row.setAttribute('data-sf-fig-count', String(list.length));
  }

  function copyFigureList() {
    var items = collectFigureListItems();
    var text = SF.markdown.figureListMarkdown(items);
    if (!text) { SF.toast('当前文档没有图表'); return; }
    copyText(text, '已复制图表清单（' + items.length + ' 条）');
  }

  function insertFigureList() {
    var items = collectFigureListItems();
    var text = SF.markdown.figureListMarkdown(items);
    if (!text) { SF.toast('当前文档没有图表'); return; }
    insertMarkdownAtEnd(text);
    SF.toast('已插入图表清单（' + items.length + ' 条）');
  }

  /* ---------- 评审清单（v1.26.0） ----------
     标注 / 笔记 / 提示块 / 剧透 / 断链引用 → 分组 Markdown，复用图表清单的剪贴板出口。 */
  function collectBrokenRefs() {
    var out = [];
    var seen = Object.create(null);
    SF.$$('.sf-ref-broken', doc).forEach(function (el) {
      var key = el.getAttribute('data-ref-key') || '';
      if (!key || seen[key]) return;
      seen[key] = true;
      out.push({ key: key });
    });
    return out;
  }

  /* 标注的 start/end 是正文纯文本偏移，与 Markdown 源码行号对不上，
     章节名只能从渲染视图里取最近的前置标题。 */
  function annotationSection(id) {
    var mark = null;
    try {
      mark = doc.querySelector('mark.annot[data-annot-id="' + String(id || '').replace(/["\\]/g, '') + '"]');
    } catch (err) { mark = null; }
    if (!mark) return '';
    var heading = '';
    SF.$$('h1,h2,h3,h4,h5,h6', doc).forEach(function (node) {
      if (node === mark || node.contains(mark)) return;
      /* DOCUMENT_POSITION_FOLLOWING：mark 位于该标题之后。 */
      if ((node.compareDocumentPosition(mark) & 4) === 0) return;
      var text = String(node.textContent || '').replace(/\s+/g, ' ').trim();
      if (text) heading = text;
    });
    return heading;
  }

  function copyReviewList() {
    if (!current.path) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var list = annotations ? annotations.getList() : [];
    var text = SF.markdown.reviewListMarkdown({
      annotations: list.map(function (item) {
        if (!item) return null;
        return {
          quote: item.quote || '',
          note: item.note || '',
          section: annotationSection(item.id)
        };
      }).filter(function (item) { return !!item; }),
      source: markdownNow(),
      brokenRefs: collectBrokenRefs()
    });
    if (!text) { SF.toast('当前文档没有未决项'); return; }
    var count = text.split('\n').filter(function (line) { return line.indexOf('- [') === 0; }).length;
    copyText(text, '已复制评审清单（' + count + ' 条）');
  }

  /* ---------- 文档体检（v1.27.0 D.2） ----------
     只读：一次 parseFigures + 一次 healthReportGroups（内部复用 scanReviewSource），
     H6 的资源缺失按「目录」缓存 listDir（每个目录只调一次）；目录读取失败 →
     该类整体标「已跳过」，不误报为缺失。与「链接」面板的去重边界写在对话框顶部。 */
  var HEALTH_ASSET_LINK_EXT = /\.(?:cir|drawio)$/i;

  /* 跳过围栏与行内代码，只收相对路径资源：![](x)、[t](x.cir)、[t](x.drawio)。 */
  function healthAssetCandidates(source) {
    var lines = String(source == null ? '' : source).split('\n');
    var items = [];
    var fence = null;
    var i;
    for (i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
      if (fence) {
        if (fenceMatch && fenceMatch[1].charAt(0) === fence.char &&
            fenceMatch[1].length >= fence.size && !String(fenceMatch[2] || '').trim()) {
          fence = null;
        }
        continue;
      }
      if (fenceMatch) {
        fence = { char: fenceMatch[1].charAt(0), size: fenceMatch[1].length };
        continue;
      }
      var body = line.replace(/`[^`\n]*`/g, ' ');
      var linkRe = /(!?)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
      var match = null;
      while ((match = linkRe.exec(body))) {
        var isImage = match[1] === '!';
        var target = String(match[3] || '');
        var pathPart = target.split(/[?#]/)[0];
        if (!pathPart) continue;
        if (/^(?:https?:|data:|mailto:|tel:|file:|#|\/)/i.test(pathPart)) continue;
        if (/^[a-z]:[\\/]/i.test(pathPart)) continue;
        if (!isImage && !HEALTH_ASSET_LINK_EXT.test(pathPart)) continue;
        items.push({ path: pathPart, line: i, alt: match[2] });
      }
    }
    return items;
  }

  function healthDirOf(path) {
    return String(path == null ? '' : path).replace(/[\\/][^\\/]+$/, '');
  }

  function healthDirJoin(dir, rel) {
    var base = String(dir == null ? '' : dir).replace(/[\\/]+$/, '');
    if (!rel) return base;
    return base + '\\' + String(rel).replace(/\//g, '\\');
  }

  async function collectHealthAssets(source) {
    var candidates = healthAssetCandidates(source);
    var result = { items: [], skipReason: '' };
    if (!candidates.length) return result;
    if (!api.available) { result.skipReason = '桌面端不可用（无法读取目录）'; return result; }
    if (!current.path) { result.skipReason = '当前文档没有磁盘路径'; return result; }
    var docDir = healthDirOf(current.path);
    var buckets = Object.create(null);
    candidates.forEach(function (candidate) {
      var rel = candidate.path.replace(/\\/g, '/');
      var slash = rel.lastIndexOf('/');
      var dirRel = slash >= 0 ? rel.slice(0, slash) : '';
      var name = slash >= 0 ? rel.slice(slash + 1) : rel;
      var dirAbs = healthDirJoin(docDir, dirRel);
      var key = dirAbs.toLowerCase();
      if (!buckets[key]) buckets[key] = { dir: dirAbs, names: Object.create(null), assets: [] };
      buckets[key].assets.push({ name: name, rel: rel, line: candidate.line });
    });
    var dirs = Object.keys(buckets);
    var failures = [];
    for (var i = 0; i < dirs.length; i += 1) {
      var bucket = buckets[dirs[i]];
      var entries = [];
      try {
        entries = await api.listDir(bucket.dir);
      } catch (err) {
        failures.push('目录读取失败：' + bucket.dir +
          (err && err.message ? '（' + err.message + '）' : ''));
        continue;
      }
      (Array.isArray(entries) ? entries : []).forEach(function (entry) {
        var entryName = String(entry && entry.name || '').toLowerCase();
        if (entryName) bucket.names[entryName] = true;
      });
      bucket.assets.forEach(function (asset) {
        var decoded = asset.name;
        try { decoded = decodeURIComponent(asset.name); } catch (e) { /* keep raw */ }
        if (bucket.names[decoded.toLowerCase()]) return;
        result.items.push({ path: asset.rel, line: asset.line });
      });
    }
    if (failures.length) {
      result.skipReason = failures.join('；');
      result.items = [];
    }
    return result;
  }

  /* ---------- 文档体检第 8 类（v1.33.0 D.2）：读正文引用的 RTL 源 ----------
     发现规则写死（需求规格 §D.2）：正文里以 .svh/.sv/.vh/.v 结尾的显式路径
     （Markdown 链接目标、行内代码、裸路径三种形态都收），相对当前文档目录解析；
     最多读 8 个文件、单文件 ≤ 2 MB。一个都找不到 → skipReason「未发现 .v/.sv 引用」，不静默；
     只在用户点「文档体检」时读（不预读、不后台读、不联网）。
     端口解析与比对是 SF.markdown 里的纯函数 —— 本函数只负责把文本读进来。 */
  var HEALTH_RTL_PATH_RE = /[\w./\\-]+\.(?:svh|sv|vh|v)\b/g;
  var HEALTH_RTL_MAX_FILES = 8;
  var HEALTH_RTL_MAX_BYTES = 2 * 1024 * 1024;

  function healthRtlCandidates(source) {
    var lines = String(source == null ? '' : source).split('\n');
    var items = [];
    var seen = Object.create(null);
    lines.forEach(function (line, index) {
      var re = new RegExp(HEALTH_RTL_PATH_RE.source, 'g');
      var match = null;
      while ((match = re.exec(line))) {
        var raw = String(match[0] || '').trim();
        if (!raw) continue;
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) continue;   /* URL 不是本机文件 */
        if (/^[\\/]/.test(raw) || /^[a-z]:[\\/]/i.test(raw)) continue;   /* 只收相对路径 */
        var path = raw.replace(/^\.\//, '').replace(/\\/g, '/');
        /* 纯数字 + v（如 1.5v / 3.3v）不是 RTL 路径：扩展名之外必须有字母或斜杠。 */
        if (!/[A-Za-z_/]/.test(path.replace(/\.(?:svh|sv|vh|v)$/i, ''))) continue;
        var key = path.toLowerCase();
        if (seen[key]) continue;
        seen[key] = true;
        items.push({ path: path, line: index });
      }
    });
    return items;
  }

  function healthTextBytes(text) {
    var value = String(text == null ? '' : text);
    if (window.TextEncoder) {
      try { return new window.TextEncoder().encode(value).length; } catch (err) { /* 退回字符数 */ }
    }
    return value.length;
  }

  async function collectRtlSources(source) {
    var candidates = healthRtlCandidates(source);
    var result = { files: [], skipReason: '' };
    if (!candidates.length) { result.skipReason = '未发现 .v/.sv 引用'; return result; }
    if (!api.available) { result.skipReason = '桌面端不可用（无法读取 RTL 文件）'; return result; }
    if (!current.path) { result.skipReason = '当前文档没有磁盘路径'; return result; }
    var docDir = healthDirOf(current.path);
    var picks = candidates.slice(0, HEALTH_RTL_MAX_FILES);
    var failures = [];
    for (var i = 0; i < picks.length; i += 1) {
      var text = '';
      try {
        text = await api.readDoc(healthDirJoin(docDir, picks[i].path));
      } catch (err) {
        failures.push('读取失败：' + picks[i].path +
          (err && err.message ? '（' + err.message + '）' : ''));
        continue;
      }
      if (healthTextBytes(text) > HEALTH_RTL_MAX_BYTES) {
        failures.push('文件超过 2 MB 未读：' + picks[i].path);
        continue;
      }
      result.files.push({ path: picks[i].path, source: String(text == null ? '' : text) });
    }
    if (candidates.length > picks.length) {
      failures.push('只读前 ' + HEALTH_RTL_MAX_FILES + ' 个引用（正文共 ' +
        candidates.length + ' 个）');
    }
    if (!result.files.length && failures.length) result.skipReason = failures.join('；');
    return result;
  }

  var healthReportEl = null;
  var healthReportLast = null;
  var healthReportFigures = null;
  /* v1.44.0 D.1-B：长列表分批铺，每组首批 50 条，点「显示更多」再追加 50 */
  var HEALTH_PAGE_SIZE = 50;

  function closeHealthReport() {
    if (healthReportEl) healthReportEl.classList.add('hidden');
  }

  function ensureHealthReportEl() {
    if (healthReportEl && healthReportEl.parentNode) return healthReportEl;
    healthReportEl = document.createElement('div');
    healthReportEl.className = 'reg-modal wide health-report hidden';
    healthReportEl.id = 'health-report';
    healthReportEl.setAttribute('role', 'dialog');
    healthReportEl.setAttribute('aria-label', '文档体检');
    healthReportEl.innerHTML =
      '<div class="health-head"><strong class="health-title"></strong>' +
      '<button type="button" class="health-close" aria-label="关闭">×</button></div>' +
      '<p class="health-hint">只读报告：断链与「复制评审清单 → 断链」同源；' +
      '内部链接失配（[文字](#id) 指向未定义 / id 重复定义）为第 7 类，与第 1 组不重叠。' +
      '条目可点击定位。</p>' +
      '<div class="health-groups"></div>' +
      '<div class="annot-editor-btns"><button type="button" class="health-copy">复制清单</button>' +
      '<button type="button" class="health-json">复制 JSON</button>' +
      '<button type="button" class="health-csv">复制 CSV</button>' +
      '<button type="button" class="health-close">关闭</button></div>';
    document.body.appendChild(healthReportEl);
    healthReportEl.querySelectorAll('.health-close').forEach(function (button) {
      button.addEventListener('click', closeHealthReport);
    });
    var copyButton = healthReportEl.querySelector('.health-copy');
    if (copyButton) copyButton.addEventListener('click', function () { copyHealthList(); });
    var jsonButton = healthReportEl.querySelector('.health-json');
    if (jsonButton) jsonButton.addEventListener('click', function () { copyHealthJSON(); });
    var csvButton = healthReportEl.querySelector('.health-csv');
    if (csvButton) csvButton.addEventListener('click', function () { copyHealthCSV(); });
    return healthReportEl;
  }

  function healthItemTarget(item) {
    if (!item || item.tag === '资源缺失') return null;
    if (item.figureIndex != null && healthReportFigures) {
      var figure = healthReportFigures[item.figureIndex];
      if (figure) return { kind: 'figure', figure: figure };
    }
    if (item.line != null) return { kind: 'line', line: item.line };
    return null;
  }

  function jumpToHealthItem(item) {
    var target = healthItemTarget(item);
    if (!target) return;
    if (target.kind === 'figure') { jumpToFigure(target.figure); return; }
    jumpToLine(target.line);
  }

  function renderHealthGroups(host, report) {
    host.innerHTML = '';
    var total = 0;
    var skippedAny = false;
    report.groups.forEach(function (group) {
      if (!group.items.length && !group.skipped) return;
      total += group.items.length;
      if (group.skipped) skippedAny = true;
      var section = document.createElement('details');
      section.className = 'health-group';
      section.setAttribute('data-health-group', group.key);
      section.open = true;
      var summary = document.createElement('summary');
      summary.className = 'health-group-title';
      var name = document.createElement('span');
      name.className = 'health-group-name';
      name.textContent = group.title;
      var count = document.createElement('em');
      count.className = 'health-group-count';
      count.textContent = group.skipped ? '已跳过' : String(group.items.length);
      summary.appendChild(name);
      if (group.note) {
        var note = document.createElement('span');
        note.className = 'health-group-note';
        note.textContent = group.note;
        summary.appendChild(note);
      }
      summary.appendChild(count);
      section.appendChild(summary);
      if (group.skipped) {
        var skipped = document.createElement('div');
        skipped.className = 'health-item health-skipped';
        skipped.textContent = '已跳过：' + group.skipped;
        section.appendChild(skipped);
      }
      var items = group.items;
      var makeRow = function (item) {
        var where = item.section ? '§' + item.section
          : (item.line != null ? '第 ' + (item.line + 1) + ' 行' : '');
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'health-item';
        var tag = document.createElement('span');
        tag.className = 'health-tag';
        tag.textContent = item.tag || group.title;
        var loc = document.createElement('span');
        loc.className = 'health-loc';
        loc.textContent = where;
        var text = document.createElement('span');
        text.className = 'health-text';
        text.textContent = item.text;
        button.appendChild(tag);
        button.appendChild(loc);
        button.appendChild(text);
        if (healthItemTarget(item)) {
          button.title = '跳转到对应位置';
          button.addEventListener('click', function () { jumpToHealthItem(item); });
        } else {
          button.disabled = true;
        }
        return button;
      };
      var shown = 0;
      var more = null;
      var appendChunk = function () {
        var end = Math.min(shown + HEALTH_PAGE_SIZE, items.length);
        for (; shown < end; shown += 1) {
          var row = makeRow(items[shown]);
          if (more && more.parentNode === section) section.insertBefore(row, more);
          else section.appendChild(row);
        }
      };
      appendChunk();
      if (items.length > shown) {
        more = document.createElement('button');
        more.type = 'button';
        more.className = 'health-more';
        more.textContent = '显示更多（剩余 ' + (items.length - shown) + ' 条）';
        more.addEventListener('click', function () {
          appendChunk();
          if (shown >= items.length) {
            if (more.parentNode) more.parentNode.removeChild(more);
          } else {
            more.textContent = '显示更多（剩余 ' + (items.length - shown) + ' 条）';
          }
        });
        section.appendChild(more);
      }
      host.appendChild(section);
    });
    if (!total && !skippedAny) {
      var empty = document.createElement('div');
      empty.className = 'health-empty';
      empty.textContent = '没有发现可机械判定的问题。';
      host.appendChild(empty);
    }
  }

  async function collectHealthReport() {
    if (!current.path) { SF.toast('请先打开一份 Markdown 文档'); return null; }
    var source = markdownNow();
    var figures = figureOrdinals(SF.markdown.parseFigures(source));
    var assets = await collectHealthAssets(source);
    var rtlSources = await collectRtlSources(source);
    var termList = (terms || []).map(function (term) {
      if (!term) return null;
      return {
        name: term.zh || term.en || '',
        zh: term.zh || '',
        en: term.en || '',
        aliases: Array.isArray(term.aliases) ? term.aliases.slice() : []
      };
    }).filter(function (term) { return !!term; });
    healthReportFigures = figures;
    healthReportLast = SF.markdown.healthReportGroups({
      source: source,
      figures: figures,
      terms: termList,
      brokenRefs: collectBrokenRefs(),
      missingAssets: assets.items,
      assetSkipReason: assets.skipReason,
      /* v1.33.0 D.2：第 8 类接口表 ⇄ RTL 端口的输入（没有 RTL 时为空数组 → 不产生分组） */
      rtlFiles: rtlSources.files,
      rtlSkipReason: rtlSources.skipReason,
      /* v1.46.0 D.1-C：第 9 类术语/信号名一致性规则（存在 SF.settings 的 sf-desk-term-rules） */
      consistencyRules: termConsistencyRules()
    });
    return healthReportLast;
  }

  async function openHealthReport() {
    if (!current.path) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var modal = ensureHealthReportEl();
    var titleEl = modal.querySelector('.health-title');
    if (titleEl) {
      titleEl.textContent = '文档体检 · ' + (current.title || SF.basename(current.path));
    }
    var host = modal.querySelector('.health-groups');
    host.innerHTML = '';
    var pending = document.createElement('div');
    pending.className = 'health-empty';
    pending.textContent = '正在检查…';
    host.appendChild(pending);
    modal.classList.remove('hidden');
    var report = await collectHealthReport();
    if (!report) { closeHealthReport(); return; }
    renderHealthGroups(host, report);
  }

  async function copyHealthList() {
    var report = healthReportLast;
    if (!report) report = await collectHealthReport();
    if (!report || !report.markdown) { SF.toast('当前文档没有体检项'); return; }
    var total = report.groups.reduce(function (sum, group) {
      return sum + group.items.length;
    }, 0);
    copyText(report.markdown, '已复制文档体检清单（' + total + ' 条）');
  }

  /* v1.44.0 D.1-B：体检报告结构化导出（全量，不受每页 50 条影响） */
  function healthReportTotal(report) {
    if (!report || !Array.isArray(report.groups)) return 0;
    return report.groups.reduce(function (sum, group) {
      if (!group || group.skipped) return sum;
      return sum + (Array.isArray(group.items) ? group.items.length : 0);
    }, 0);
  }

  function healthReportToJSON(report) {
    var groups = report && Array.isArray(report.groups) ? report.groups : [];
    var payload = { version: 1, total: 0, groups: [] };
    groups.forEach(function (group) {
      var items = Array.isArray(group.items) ? group.items : [];
      payload.groups.push({
        key: group.key,
        title: group.title,
        skipped: !!group.skipped,
        items: items.map(function (item) {
          return {
            tag: item.tag || group.title,
            section: item.section || '',
            line: item.line == null ? null : item.line,
            text: item.text == null ? '' : item.text
          };
        })
      });
    });
    payload.total = healthReportTotal(report);
    return JSON.stringify(payload);
  }

  function healthCsvCell(value) {
    var text = value == null ? '' : String(value);
    if (/[",\n\r]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function healthReportToCSV(report) {
    var groups = report && Array.isArray(report.groups) ? report.groups : [];
    var rows = ['组,标签,位置,内容'];
    groups.forEach(function (group) {
      var items = Array.isArray(group.items) ? group.items : [];
      items.forEach(function (item) {
        var where = item.section ? '§' + item.section
          : (item.line != null ? '第 ' + (item.line + 1) + ' 行' : '');
        rows.push([
          healthCsvCell(group.title),
          healthCsvCell(item.tag || group.title),
          healthCsvCell(where),
          healthCsvCell(item.text)
        ].join(','));
      });
    });
    return rows.join('\n');
  }

  function copyHealthJSON(report) {
    var rep = report && Array.isArray(report.groups) ? report : healthReportLast;
    if (!rep) { SF.toast('请先打开一份 Markdown 文档并完成体检'); return false; }
    copyText(healthReportToJSON(rep), '已复制体检报告 JSON（' + healthReportTotal(rep) + ' 条）');
    return true;
  }

  function copyHealthCSV(report) {
    var rep = report && Array.isArray(report.groups) ? report : healthReportLast;
    if (!rep) { SF.toast('请先打开一份 Markdown 文档并完成体检'); return false; }
    copyText(healthReportToCSV(rep), '已复制体检报告 CSV（' + healthReportTotal(rep) + ' 条）');
    return true;
  }

  window.SF.healthReport = {
    ensure: ensureHealthReportEl,
    render: renderHealthGroups,
    open: openHealthReport,
    copy: copyHealthList,
    copyJSON: copyHealthJSON,
    copyCSV: copyHealthCSV,
    toJSON: healthReportToJSON,
    toCSV: healthReportToCSV
  };

  /* ===== v1.46.0 D.1-B：只读文档结构 JSON（sf-doc-structure/1）=====
     不写文件、不改正文；复制走既有 copyText；无文档时 toast「请先打开一份 Markdown 文档」并返回 null。 */
  function docStructureOf() {
    return SF.markdown.documentStructure(markdownNow(), { file: current.path || '' });
  }

  function copyDocStructure() {
    if (!current.path) { SF.toast('请先打开一份 Markdown 文档'); return null; }
    var json = JSON.stringify(docStructureOf(), null, 2);
    copyText(json, '已复制文档结构 JSON');
    return json;
  }

  window.SF.doc = {
    schema: 'sf-doc-structure/1',
    structure: docStructureOf,
    copyStructure: copyDocStructure
  };

  /* ===== v1.46.0 D.1-C：术语 / 信号名一致性规则 =====
     存在 SF.settings 的 sf-desk-term-rules（JSON 字符串）；不新增 localStorage 顶层键；
     坏 JSON / 空串 / 非对象 / schemaVersion 不符 → 空规则（normalizeTermRules 兜底，不抛）。
     只建议、不自动改正文。set 非法 → toast + false 且存储不变；合法 → 写规范对象 JSON 串并返回 true。 */
  var TERM_RULES_SETTING_KEY = 'sf-desk-term-rules';

  function termConsistencyRules() {
    var stored = '';
    try { stored = SF.settings.get(TERM_RULES_SETTING_KEY, ''); } catch (err) { stored = ''; }
    return SF.markdown.normalizeTermRules(stored);
  }

  function setTermConsistencyRules(rules) {
    if (!SF.markdown.isValidTermRules(rules)) {
      SF.toast('规则格式不符（需 schemaVersion:1 与 flagWords / ignoreWords / ignoreRegExpList / ignoreCase）');
      return false;
    }
    var normalized = SF.markdown.normalizeTermRules(rules);
    try {
      SF.settings.set(TERM_RULES_SETTING_KEY, JSON.stringify(normalized));
    } catch (err) {
      SF.toast('保存术语/信号名规则失败');
      return false;
    }
    return true;
  }

  function closeTermRulesEditor() {
    var modal = document.querySelector('.term-rules-dialog');
    if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
  }

  function openTermRulesEditor() {
    closeTermRulesEditor();
    var modal = document.createElement('div');
    modal.className = 'reg-modal term-rules-dialog';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '术语/信号名规则');
    var title = document.createElement('div');
    title.className = 'term-rules-title';
    title.textContent = '术语 / 信号名规则（文档体检 → 术语/信号名一致性）';
    modal.appendChild(title);
    var hint = document.createElement('div');
    hint.className = 'term-rules-hint';
    hint.textContent = 'JSON 规则：flagWords 禁用词（「错:对」或「错」）· ignoreWords 忽略词（精确、区分大小写）· ignoreRegExpList 忽略正则 · ignoreCase 是否忽略大小写。只建议，不自动改正文。';
    modal.appendChild(hint);
    var area = document.createElement('textarea');
    area.className = 'term-rules-text';
    area.setAttribute('spellcheck', 'false');
    area.setAttribute('rows', '10');
    area.value = JSON.stringify(termConsistencyRules(), null, 2);
    modal.appendChild(area);
    var actions = document.createElement('div');
    actions.className = 'term-rules-actions';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'term-rules-cancel';
    cancel.textContent = '取消';
    cancel.addEventListener('click', closeTermRulesEditor);
    var save = document.createElement('button');
    save.type = 'button';
    save.className = 'term-rules-save';
    save.textContent = '保存';
    save.addEventListener('click', function () {
      var parsed;
      try {
        parsed = JSON.parse(String(area.value == null ? '' : area.value));
      } catch (err) {
        SF.toast('规则 JSON 解析失败，请检查后重试');
        return;
      }
      if (!setTermConsistencyRules(parsed)) return;
      closeTermRulesEditor();
      SF.toast('已保存术语/信号名规则（重新打开文档体检生效）');
    });
    actions.appendChild(cancel);
    actions.appendChild(save);
    modal.appendChild(actions);
    document.body.appendChild(modal);
    try { area.focus(); } catch (err) {}
    return modal;
  }

  window.SF.termRules = {
    get: termConsistencyRules,
    set: setTermConsistencyRules,
    edit: openTermRulesEditor
  };

  /* ===== v1.46.0 D.1-A：验证记录解析门面（纯函数在 markdown.js，回归脚本可直调）===== */
  window.SF.validation = {
    parse: function (md) { return SF.markdown.parseValidationRecords(md); }
  };


  /* 在渲染视图中按「同类型序号 / 题注文本」找回对应的 figure 元素。 */
  function findFigureElement(fig) {
    var direct=document.getElementById(fig.id);
    if (direct && doc.contains(direct) && direct.matches('figure.sf-fig') &&
        direct.getAttribute('data-fig-kind')===fig.kind) return direct;
    var all = $$('figure.sf-fig', doc);
    var same = all.filter(function (el) {
      return el.getAttribute('data-fig-kind') === fig.kind;
    });
    if (fig.caption) {
      for (var i = 0; i < same.length; i++) {
        var cap = same[i].querySelector('figcaption');
        if (cap && cap.textContent.trim() === fig.caption.trim()) return same[i];
      }
    }
    return same[fig.ordinal - 1] || null;
  }

  function flashElement(el) {
    if (!el) return;
    el.classList.remove('sf-fig-flash');
    void el.offsetWidth;
    el.classList.add('sf-fig-flash');
    setTimeout(function () { el.classList.remove('sf-fig-flash'); }, 1200);
  }

  async function jumpToFigure(fig) {
    if (!fig) return;
    captureNavLocation();
    figFocusIndex = fig.index;
    figurePanel?.select(fig.index);
    if (view === 'wysiwyg') {
      var el = findFigureElement(fig);
      if (el) { scrollToElement(el); flashElement(el); return; }
    }
    const owner=current;
    revealEditor();
    await setView('source');
    if (current===owner && view==='source') jumpToLine(fig.line);
  }

  function currentFigure() {
    if (!isEditable()) return null;
    var figs = figureOrdinals(SF.markdown.parseFigures(markdownNow()));
    if (!figs.length) return null;
    if (view === 'wysiwyg') {
      var sel = window.getSelection();
      var node = sel && sel.rangeCount ? sel.anchorNode : null;
      var host = node && node.nodeType === 3 ? node.parentNode : node;
      var figure = host && host.closest ? host.closest('figure.sf-fig') : null;
      if (figure) {
        var kind = figure.getAttribute('data-fig-kind') || 'image';
        var sameKind = $$('figure.sf-fig', doc).filter(function (el) {
          return el.getAttribute('data-fig-kind') === kind;
        });
        var ordinal = sameKind.indexOf(figure) + 1;
        for (var i = 0; i < figs.length; i++) {
          if (figs[i].kind === kind && figs[i].ordinal === ordinal) return figs[i];
        }
      }
    } else {
      var pos = source.selectionStart || 0;
      var caretLine = source.value.slice(0, pos).split('\n').length - 1;
      for (var j = 0; j < figs.length; j++) {
        if (caretLine >= figs[j].line && caretLine <= Math.max(figs[j].endLine + 2,figs[j].captionLine)) return figs[j];
      }
    }
    for (var k = 0; k < figs.length; k++) if (figs[k].index === figFocusIndex) return figs[k];
    return figs.length === 1 ? figs[0] : null;
  }

  function renamePastedImageByCaption(fig,caption,entry) {
    var owner=current, path=owner.path, version=owner.edit;
    if (!entry || !api.available || !path || owner.remote || owner.temp || fig?.kind!=='image') return;
    var oldRel=String(fig.src||'');
    var match=/^assets\/image-[^\/\\?#]+\.((?:png|jpe?g|gif|bmp|webp|svg))$/i.exec(oldRel);
    if (!match) return;
    var base=String(caption||'').replace(/\{#(?:fig|tab):[^}]+\}/g,'')
      .replace(/^\s*[图表]\s*(?:[\d.]+(?:[-–—][\d.]+)*\s*)?/,'')
      .replace(/[\\/:*?"<>|()\s%#]+/g,'-').replace(/^-+|-+$/g,'');
    base=Array.from(base).slice(0,40).join('')||'图片';
    var dir=SF.dirname(path);
    var abs=dir+'\\'+oldRel.replace(/\//g,'\\');
    var valid=function(){
      return current===owner && owner.path===path && version===owner.edit && !workspaceChanging &&
        appUndoStack[appUndoStack.length-1]===entry;
    };
    return queueImageChange(owner,async function(){
      if (!valid()) return false;
      if (tabs.some(function(tab){
        return tab.path!==path && tab.kind==='md' && SF.dirname(tab.path)===dir && tab.md?.includes(oldRel);
      })) {
        SF.toast('其他文档也使用了这张图片，已保留原文件名');
        return false;
      }
      var text=markdownNow();
      if (updateImageReferences(text,oldRel,'')===text) return false;
      var stamp=api.docSignature ? await api.docSignature(abs) : null;
      var next;
      for (var n=1;n<=20 && valid();n++) {
        try {
          next=await api.renamePath(abs,base+(n>1?'-'+n:'')+'.'+match[1].toLowerCase());
          break;
        } catch (e) {
          if (!String(e.message||e).includes('已存在')) throw e;
        }
      }
      if (!next) return false;
      var newRel='assets/'+SF.basename(next);
      if (oldRel===newRel) return false;
      if (!valid() || markdownNow()!==text) {
        // Editing continued while the filesystem was busy. Restore the
        // original reference instead of applying a diff to another owner.
        await api.renamePath(next,SF.basename(abs));
        return false;
      }
      entry.fileOps=entry.fileOps||[];
      entry.fileOps.push({from:abs,to:next,stamp:stamp});
      var changed=replaceMarkdown(updateImageReferences(text,oldRel,newRel),entry);
      var results=await Promise.all([changed,SF.localDrafts?.flush()]);
      if (results[0] && owner===current) SF.toast('图片已按题注重命名');
      return true;
    });
  }

  function figureFromDom(el) {
    if (!el) return null;
    var figs = figureOrdinals(SF.markdown.parseFigures(markdownNow()));
    var kind = el.getAttribute('data-fig-kind') || 'image';
    var sameKind = $$('figure.sf-fig, figure.sf-wavedrom', doc).filter(function (item) {
      return (item.getAttribute('data-fig-kind') || 'image') === kind;
    });
    var ordinal = sameKind.indexOf(el) + 1;
    for (var i = 0; i < figs.length; i++) {
      if (figs[i].kind === kind && figs[i].ordinal === ordinal) return figs[i];
    }
    var targetId = el.id || '';
    for (var j = 0; j < figs.length; j++) if (figs[j].id === targetId) return figs[j];
    return null;
  }

  async function jumpToFootnoteSource(id) {
    if (!id || !isEditable()) return;
    var lines = markdownNow().split('\n');
    var needle = '[^' + id + ']';
    var line = -1;
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].replace(/^\s+/, '').indexOf(needle + ':') === 0) { line = i; break; }
    }
    if (line < 0) { SF.toast('未找到脚注定义：' + id); return; }
    if (view !== 'source') await setView('source');
    jumpToLine(line);
  }

  function removeFigureCaption(fig) {
    if (!fig || fig.captionLine == null || fig.captionLine < 0) return;
    captureAppUndo('删除题注');
    var lines = markdownNow().split('\n');
    lines.splice(fig.captionLine, 1);
    replaceMarkdown(lines.join('\n'));
    appUndoArmed = true;
    SF.toast('题注已删除');
  }

  async function openMermaidSource(figure) {
    if (!figure) return;
    var source = figure.getAttribute('data-sf-mermaid-src') || '';
    var figs = SF.markdown.parseFigures(markdownNow());
    var line = 0;
    for (var i = 0; i < figs.length; i++) {
      if (figs[i].kind === 'mermaid' && figs[i].source === source) { line = figs[i].line; break; }
    }
    await setView('source');
    jumpToLine(line);
  }

  function editMermaidSource(figure) {
    var source = figure ? (figure.getAttribute('data-sf-mermaid-src') || '') : '';
    if (!source) return;
    openMermaidSource(figure);
  }

  function editFigureCaption(fig) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (!fig) { SF.toast('请先把光标放在图片、电路或表格上，或在「图表」面板选择一项'); return; }
    var input = window.prompt('题注文字（留空则删除题注）', fig.caption || '');
    if (input === null) return;
    var undo=captureAppUndo('修改题注') ? appUndoStack[appUndoStack.length-1] : null;
    var text = input.replace(/\s+/g, ' ').trim();
    var lines = markdownNow().split('\n');
    if (fig.captionLine >= 0 && fig.captionLine < lines.length) {
      if (text) {
        const previous=lines[fig.captionLine];
        lines[fig.captionLine]=previous.match(/^[ \t]*/)[0]+'^ '+text+(previous.endsWith('\r')?'\r':'');
      } else lines.splice(fig.captionLine,1);
    } else if (text) {
      var at = fig.endLine + 1;
      if (lines[at] !== undefined && !lines[at].trim()) at += 1;
      lines.splice(at, 0, '^ ' + text);
    }
    figFocusIndex = typeof fig.index === 'number' ? fig.index : figFocusIndex;
    replaceMarkdown(lines.join('\n'),undo);
    if (text && fig.kind==='image') renamePastedImageByCaption(fig,text,undo);
    appUndoArmed = true;
    SF.toast(text ? '题注已更新，与' + figureKindLabel(fig.kind) + '绑定' : '题注已删除');
  }

  function insertCaption() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var fig = currentFigure();
    if (!fig) { SF.toast('未找到可绑定的图表：请把光标放在图片、电路或表格上，或先在「图表」面板选择一项'); return; }
    editFigureCaption(fig);
  }

  async function followLink(link) {
    if (!link) return;
    if (link.kind !== 'internal') { openExternalUrl(link.target); return; }
    captureNavLocation();
    var id = link.target.replace(/^#/, '');
    try { id = decodeURIComponent(id); } catch (e) {}
    if (view !== 'wysiwyg') {
      if (link.line != null) jumpToLine(link.line);
      return;
    }
    if (!SF.links.jumpToId(doc, id)) SF.toast('未找到文内位置：' + id);
  }


  /* 单击引用上标：跳到文末对应的参考文献条目。 */
  function bindCiteClick() {
    var roots = [doc, preview];
    document.addEventListener('click', function (event) {
      var sup = event.target.closest ? event.target.closest('sup.sf-cite[data-cite-key]') : null;
      if (!sup) return;
      var inRoot = roots.some(function (root) { return root && root.contains(sup); });
      if (!inRoot) return;
      event.preventDefault();
      var key = SF.citations.cleanKey(sup.getAttribute('data-cite-key'));
      var entry = null;
      SF.markdown.parseReferences(markdownNow()).entries.forEach(function (item) {
        if (SF.citations.cleanKey(item.key) === key) entry = item;
      });
      if (!entry && !refEntryText(key)) { SF.toast('未找到文献条目 [' + key + ']'); return; }
      revealPanel('refs');
      if (entry) jumpToHeadingText('参考文献', entry.line);
    }, true);
  }
  /* 笔记 → 锚点：在笔记所在位置插入不可见锚点标记，链接面板会同步收录。 */
  function noteAsAnchor(mark, ann) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (view !== 'wysiwyg') { SF.toast('请在渲染视图中操作'); return; }
    var host = mark.parentNode;
    if (!host) return;
    if(!doc.contains(mark))return;
    var label = SF.links.cleanLabel(ann.note, 60);
    if(mark.previousSibling?.matches?.('.sf-anchor:not(.sf-static)') && mark.previousSibling.dataset.anchorLabel===label){
      SF.toast('此处已经有同名锚点');return;
    }
    captureAppUndo('从笔记创建锚点');
    var anchor = document.createElement('a');
    anchor.className = 'sf-anchor';
    anchor.setAttribute('contenteditable', 'false');
    var id = SF.links.newAnchorId();
    anchor.id = id;
    anchor.setAttribute('data-anchor-id', id);
    anchor.setAttribute('data-anchor-label', label);
    host.insertBefore(anchor, mark);
    markDirty();
    refreshLinksPanel();
    scheduleSave();
    if(kbMap)scheduleNodeGraph(40,true);
    SF.toast('已把笔记设为锚点「' + label + '」');
  }

  /* 笔记 → 链接：选中笔记文字，复用现有链接编辑器选择文内位置或网址。 */
  function noteAsLink(mark, ann) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (view !== 'wysiwyg') { SF.toast('请在渲染视图中操作'); return; }
    var range = document.createRange();
    range.selectNodeContents(mark);
    var sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    var text = range.toString();
    openLinkFromSelection({
      text: text,
      quote: text || String(ann.note || ''),
      range: range.cloneRange()
    });
  }


  function refreshLinksPanel() {
    renderLinks(isEditable() ? markdownNow() : null);
  }

  function createAnchorFromSelection(payload) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (view !== 'wysiwyg') { SF.toast('请在渲染视图中选择内容后再创建锚点'); return; }
    if (!payload || !payload.quote) { SF.toast('请先选中一段内容'); return; }
    captureAppUndo('创建锚点');
    var label = SF.links.cleanLabel(payload.quote, 60);
    var added = SF.links.insertAnchor(payload, label);
    if (!added) { SF.toast('无法在此处创建锚点'); return; }
    markDirty();
    refreshLinksPanel();
    scheduleSave();
    if (kbMap) scheduleNodeGraph(40, true);
    SF.toast('已创建静态节点「' + label + '」');
  }

  function addAnchorFromPanel() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (view === 'wysiwyg') {
      var payload = SF.links.selectionPayload(doc);
      if (payload) { createAnchorFromSelection(payload); return; }
    }
    var label = window.prompt('新锚点名称', '');
    if (label === null) return;
    captureAppUndo('创建锚点');
    label = SF.links.cleanLabel(label, 60);
    var id = SF.links.newAnchorId();
    insertMarkdownAtEnd(SF.links.marker(id, label));
    SF.toast('已在文末创建锚点「' + label + '」');
  }

  function normalizeUrl(value) {
    var url = String(value || '').trim();
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    if (/^mailto:/i.test(url)) return url;
    if (/^www\./i.test(url)) return 'https://' + url;
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(url)) return 'https://' + url;
    return '';
  }

  function fillLinkTargets(markdown, selectedId) {
    var select = document.getElementById('link-target');
    if (!select) return;
    select.innerHTML = '';
    var none = document.createElement('option');
    none.value = '';
    none.textContent = '（不使用文内位置）';
    select.appendChild(none);
    var anchors = SF.links.parseAnchors(markdown);
    var headings = SF.links.collectHeadings(markdown);
    if (anchors.length) {
      var ag = document.createElement('optgroup');
      ag.label = '锚点';
      anchors.forEach(function (anchor) {
        var opt = document.createElement('option');
        opt.value = '#' + anchor.id;
        opt.textContent = anchor.label + '（#' + anchor.id + '）';
        ag.appendChild(opt);
      });
      select.appendChild(ag);
    }
    if (headings.length) {
      var hg = document.createElement('optgroup');
      hg.label = '标题';
      headings.forEach(function (heading) {
        var opt = document.createElement('option');
        opt.value = '#' + heading.id;
        opt.textContent = new Array(heading.level + 1).join('　') + heading.text;
        hg.appendChild(opt);
      });
      select.appendChild(hg);
    }
    /* 图片和时序图只作为文内跳转目标与悬浮预览，不进入节点图谱。 */
    var figures = SF.markdown.parseFigures(markdown).filter(function (fig) {
      return fig && fig.id && (fig.kind === 'image' || fig.kind === 'timing');
    });
    if (figures.length) {
      var fg = document.createElement('optgroup');
      fg.label = '图表';
      figures.forEach(function (fig) {
        var opt = document.createElement('option');
        var label = fig.caption || fig.alt || (fig.kind === 'timing' ? '时序图' : fig.src) || '图';
        opt.value = '#' + fig.id;
        opt.textContent = (fig.kind === 'timing' ? '时序图' : '图片') + ' · ' + label;
        fg.appendChild(opt);
      });
      select.appendChild(fg);
    }
    if (selectedId) select.value = '#' + selectedId;
  }

  function openLinkFromSelection(payload) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    openLinkEditor({
      text: payload ? (payload.text || payload.quote) : '',
      quote: payload ? payload.quote : '',
      range: payload ? payload.range : null
    });
  }

  /* 光标/选区是否已经落在某个链接里；用于「编辑/移除链接」而不是再套一层 <a>。 */
  function linkAtRange(range) {
    if (!range) return null;
    function elementOf(node) {
      if (!node) return null;
      return node.nodeType === 3 ? node.parentNode : node;
    }
    var startEl = elementOf(range.startContainer);
    var endEl = elementOf(range.endContainer);
    if (!startEl || !startEl.closest || !endEl) return null;
    var link = startEl.closest('a[href]');
    if (link && doc.contains(link) && (endEl === link || link.contains(endEl))) return link;
    if (range.collapsed) return null;
    /* 笔记的 <mark> 里可能刚好只包着一个链接：选中整个 mark 时按「编辑该链接」处理。 */
    var hostEl = elementOf(range.commonAncestorContainer);
    if (hostEl && hostEl.querySelectorAll) {
      var inside = hostEl.querySelectorAll('a[href]');
      if (inside.length === 1 && inside[0].textContent === range.toString()) return inside[0];
    }
    var frag;
    try { frag = range.cloneContents(); } catch (e) { return null; }
    var links = frag.querySelectorAll ? frag.querySelectorAll('a[href]') : [];
    if (links.length !== 1) return null;
    if (frag.textContent !== links[0].textContent) return null;
    var host = startEl.closest('p,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,div');
    if (!host) return null;
    var real = host.querySelectorAll('a[href]');
    return real.length === 1 ? real[0] : null;
  }

  function openLinkEditor(opts) {
    opts = opts || {};
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var modal = document.getElementById('link-editor');
    var textEl = document.getElementById('link-text');
    var urlEl = document.getElementById('link-url');
    var quoteEl = document.getElementById('link-quote');
    var targetEl = document.getElementById('link-target');
    if (!modal || !textEl || !urlEl || !quoteEl || !targetEl) return;
    var markdown = markdownNow();
    var text = opts.text || '';
    var existing = null;
    if (view === 'wysiwyg') {
      var range = opts.range || null;
      if (!range) {
        var sel = window.getSelection();
        if (sel && sel.rangeCount && doc.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          range = sel.getRangeAt(0).cloneRange();
        } else if (savedDocRange && doc.contains(savedDocRange.commonAncestorContainer)) {
          range = savedDocRange.cloneRange();
        }
      }
      if (!text && range && !range.collapsed) text = range.toString();
      if (!text && savedDocText) text = savedDocText;
      existing = linkAtRange(range);
      if (existing) text = existing.textContent;
      linkEditing = { mode: 'wysiwyg', range: range, existing: existing, originalText: text };
    } else {
      var start = source.selectionStart;
      var end = source.selectionEnd;
      if (!text && end > start) text = source.value.slice(start, end);
      linkEditing = { mode: 'source', start: start, end: end, originalText: text };
    }
    var existingHref = existing ? (existing.getAttribute('href') || '') : '';
    textEl.value = text;
    urlEl.value = existingHref && existingHref.charAt(0) !== '#' ? existingHref : '';
    var internalId = existingHref.charAt(0) === '#' ? existingHref.slice(1) : (opts.internal || '');
    quoteEl.textContent = text ? '「' + text + '」' : '（未选择文字，将插入新的链接文字）';
    fillLinkTargets(markdown, internalId);
    var removeBtn = document.getElementById('link-remove');
    if (removeBtn) removeBtn.style.display = existing ? '' : 'none';
    var titleEl = modal.querySelector('.annot-editor-title');
    if (titleEl) titleEl.textContent = existing ? '编辑链接' : '插入链接';
    var saveBtn = document.getElementById('link-save');
    if (saveBtn) saveBtn.textContent = existing ? '更新' : '插入';
    modal.classList.remove('hidden');
    targetEl.focus();
  }

  function closeLinkEditor() {
    var modal = document.getElementById('link-editor');
    if (modal) modal.classList.add('hidden');
    linkEditing = null;
  }

  /* 移除链接时只拆掉 <a>，保留文字和包在里面的笔记 <mark>。 */
  function removeLinkFromEditor() {
    var link = linkEditing && linkEditing.existing;
    if (!link || !doc.contains(link)) { closeLinkEditor(); return; }
    captureAppUndo('移除链接');
    var parent = link.parentNode;
    while (link.firstChild) parent.insertBefore(link.firstChild, link);
    parent.removeChild(link);
    if (parent.normalize) parent.normalize();
    closeLinkEditor();
    markDirty();
    scheduleSave();
    refreshLinksPanel();
    renderSections(true);
    if (kbMap) scheduleNodeGraph(40, true);
    appUndoArmed = true;
    SF.toast('已移除链接');
  }

  function saveLinkEditor() {
    if (!linkEditing) return;
    var textEl = document.getElementById('link-text');
    var urlEl = document.getElementById('link-url');
    var targetEl = document.getElementById('link-target');
    var text = (textEl.value || '').trim() || '链接文字';
    var url = (urlEl.value || '').trim();
    var href = targetEl.value || '';
    if (!href && url) {
      href = normalizeUrl(url);
      if (!href) { SF.toast('网址需以 http://、https:// 或 mailto: 开头'); return; }
    }
    if (!href) { SF.toast('请填写网址或选择文内位置'); return; }
    captureAppUndo('编辑链接');
    if (href.charAt(0) === '#' && textEl.value.trim() === '') text = '链接';
    if (linkEditing.mode === 'wysiwyg') {
      /* 选区已经在链接里：只更新 href/文字，绝不重复套 <a>。 */
      if (linkEditing.existing && doc.contains(linkEditing.existing)) {
        var existing = linkEditing.existing;
        existing.setAttribute('href', href);
        if (textEl.value.trim() && text !== existing.textContent) existing.textContent = text;
        markDirty();
      } else {
        var range = linkEditing.range;
        if (!range || !doc.contains(range.commonAncestorContainer)) {
          range = document.createRange();
          range.selectNodeContents(doc);
          range.collapse(false);
        }
        var link = document.createElement('a');
        link.setAttribute('href', href);
        if (!range.collapsed) {
          var startNode = range.startContainer.nodeType === 3 ? range.startContainer.parentNode : range.startContainer;
          var endNode = range.endContainer.nodeType === 3 ? range.endContainer.parentNode : range.endContainer;
          var blockSel = 'p,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,div.note';
          var sb = startNode.closest ? startNode.closest(blockSel) : null;
          var eb = endNode.closest ? endNode.closest(blockSel) : null;
          var preview = range.cloneContents();
          var hasBlock = preview.querySelector && preview.querySelector(blockSel);
          var hasLink = preview.querySelector && preview.querySelector('a[href]');
          var textChanged = text !== (linkEditing.originalText || '').trim();
          if (hasBlock || hasLink || textChanged) {
            /* 多块/已有链接/用户改写文字：退回纯文本链接，避免嵌套块或 <a>。 */
            range.deleteContents();
            link.textContent = text;
            range.insertNode(link);
          } else {
            /* 保留选区里的 <mark>、<strong>、<em> 等行内格式，只在外层包链接。 */
            link.appendChild(range.extractContents());
            if (!link.textContent) link.textContent = text;
            range.insertNode(link);
          }
        } else {
          link.textContent = text;
          range.insertNode(link);
        }
        var after = document.createRange();
        after.setStartAfter(link);
        after.collapse(true);
        var sel = window.getSelection();
        if (sel) { sel.removeAllRanges(); sel.addRange(after); }
        markDirty();
      }
    } else {
      var start = linkEditing.start;
      var end = linkEditing.end;
      var markdownLink = '[' + text.replace(/\]/g, '\\]') + '](' + href + ')';
      source.setRangeText(markdownLink, start, end, 'end');
      current.md = source.value;
      mdDirty = false;
      markDirty();
      if (view === 'split') renderPreview();
      scheduleSave();
    }
    closeLinkEditor();
    refreshLinksPanel();
    renderSections(true);
    if (kbMap) scheduleNodeGraph(40, true);
    appUndoArmed = true;
    SF.toast('已插入链接');
  }

  async function jumpToAnchor(anchor) {
    if (!isEditable()) return;
    captureNavLocation();
    if (view !== 'wysiwyg') {
      var sourceLine = findSourceAnchorLine(anchor.id);
      if (sourceLine >= 0) jumpToLine(sourceLine);
      else SF.toast('未在源码中找到锚点「' + anchor.label + '」');
      return;
    }
    if (!SF.links.jumpToId(doc, anchor.id)) SF.toast('未找到锚点「' + anchor.label + '」');
  }

  function deleteAnchor(anchor) {
    if (!isEditable()) return;
    if (!window.confirm('删除锚点「' + anchor.label + '」？指向它的链接会变为普通文字。')) return;
    if (view === 'wysiwyg') {
      if (SF.links.removeAnchorDom(doc, anchor.id)) markDirty();
      refreshLinksPanel();
      scheduleSave();
    } else {
      replaceMarkdown(SF.links.removeAnchorMarkdown(markdownNow(), anchor.id));
    }
    if (kbMap) scheduleNodeGraph(40, true);
    SF.toast('已删除锚点');
  }

  function openExternalUrl(url) {
    var raw = String(url || '');
    if (/\.cir(?:[?#].*)?$/i.test(raw) && SF.circuitLab) {
      var target = /^[a-z]+:/i.test(raw) ? raw : SF.resolvePath(current.dir, raw);
      openFile(target);
      return;
    }
    var value = normalizeUrl(url) || url;
    if (api && api.available && api.openUrl) {
      api.openUrl(value).catch(function () { SF.toast('无法打开链接'); });
      return;
    }
    window.open(value, '_blank', 'noopener');
  }

  function docRelativePath(target) {
    var from = String(current.dir || '').replace(/\\/g, '/').replace(/\/+$/, '');
    var to = String(target || '').replace(/\\/g, '/');
    if (!from) return to;
    var f = from.split('/');
    var t = to.split('/');
    var i = 0;
    while (i < f.length && i < t.length && f[i].toLowerCase() === t[i].toLowerCase()) i++;
    var out = [];
    for (var j = i; j < f.length; j++) out.push('..');
    return out.concat(t.slice(i)).join('/');
  }

  function circuitFigureNode(target) {
    var rel = docRelativePath(target);
    var label = SF.basename(target).replace(/\.cir$/i, '');
    var png = rel.replace(/\.cir$/i, '.png');
    var svg = rel.replace(/\.cir$/i, '.svg');
    var figure = document.createElement('figure');
    figure.className = 'sf-fig sf-circuit-fig';
    figure.setAttribute('data-fig-kind', 'circuit');
    figure.setAttribute('data-fig-src', rel);
    figure.setAttribute('data-cir-src', rel);
    figure.setAttribute('data-label', label);
    figure.setAttribute('data-fig-no', String($$('figure.sf-fig[data-fig-kind="circuit"]', doc).length + 1));
    figure.title = '点击打开电路仿真';
    var img = document.createElement('img');
    img.alt = label;
    img.loading = 'lazy';
    img.setAttribute('src', png);
    img.setAttribute('data-rel-src', png);
    img.setAttribute('data-fallback', svg);
    figure.appendChild(img);
    rewriteImages(figure);
    return figure;
  }

  function insertCircuitCard(target) {
    if (!target || !current.path || current.temp || current.kind !== 'md') {
      SF.toast('请先打开一个 Markdown 文档');
      return;
    }
    var rel = docRelativePath(target);
    var label = SF.basename(target).replace(/\.cir$/i, '');
    if (view !== 'wysiwyg') {
      var snippet = '[' + label + '](' + rel + ')\n';
      var start = source.selectionStart || 0;
      var end = source.selectionEnd || 0;
      source.setRangeText(snippet, start, end, 'end');
      source.dispatchEvent(new Event('input', { bubbles: true }));
      source.focus();
      SF.toast('已插入电路图');
      return;
    }
    var range = ctxDocRange();
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(doc);
      range.collapse(false);
    }
    var figure = circuitFigureNode(target);
    var spacer = document.createElement('p');
    spacer.appendChild(document.createElement('br'));
    range.deleteContents();
    range.insertNode(figure);
    range.setStartAfter(figure);
    range.insertNode(spacer);
    range.setStart(spacer, 0);
    range.collapse(true);
    ctxRestoreDocRange(range);
    markDirty();
    scheduleSave();
    if (SF.toast) SF.toast('已插入电路图');
  }

  function refreshCircuitCard(target) {
    if (!current.path || !target) return;
    var rel = docRelativePath(target);
    var png = rel.replace(/\.cir$/i, '.png');
    var svg = rel.replace(/\.cir$/i, '.svg');
    var url = assetUrl(png) + '?t=' + Date.now();
    $$('figure.sf-circuit-fig', doc).forEach(function (figure) {
      var src = figure.getAttribute('data-cir-src') || figure.getAttribute('data-fig-src') || '';
      if (src.replace(/\\/g, '/').toLowerCase() !== rel.toLowerCase()) return;
      figure.classList.remove('no-preview');
      var img = figure.querySelector('img');
      if (!img) {
        img = document.createElement('img');
        img.alt = figure.getAttribute('data-label') || '';
        img.loading = 'lazy';
        figure.appendChild(img);
      }
      img.setAttribute('data-rel-src', png);
      img.setAttribute('data-fallback', svg);
      img.setAttribute('src', url);
    });
  }

  function jumpToHeadingText(text, line) {
    captureNavLocation();
    if (view === 'wysiwyg' && text) {
      var heads = SF.$$('h1,h2,h3,h4,h5,h6', doc);
      for (var i = 0; i < heads.length; i++) {
        if (heads[i].textContent.indexOf(text) >= 0) {
          scrollToElement(heads[i]);
          heads[i].classList.remove('section-flash');
          void heads[i].offsetWidth;
          heads[i].classList.add('section-flash');
          return;
        }
      }
    }
    if (view==='wysiwyg') {
      const owner=current;
      return setView('source').then(()=>{if (owner===current && view==='source') jumpToLine(line);});
    }
    jumpToLine(line);
  }
  function jumpToLine(line) {
    if (line == null || line < 0) return;
    return withVisibleEditor(()=>{
      if (source.editor) { source.editor.atLine(line); return; }
      var lines = source.value.split('\n');
      if (line >= lines.length) return;
      var offset = 0;
      for (var i = 0; i < line; i++) offset += lines[i].length + 1;
      source.focus();
      source.setSelectionRange(offset, offset + lines[line].length);
      var lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 23;
      source.scrollTop = Math.max(0, line * lineHeight - source.clientHeight / 3);
    });
  }

  /* ---------- 浏览跳转回退栈 ---------- */
  function navHeadingText(heading) {
    if (!heading) return '';
    var clone = heading.cloneNode(true);
    Array.prototype.forEach.call(clone.querySelectorAll('.sf-heading-no'), function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    return String(clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function navSourceHeading(line) {
    var lines = source.value.split('\n');
    var start = Math.min(Math.max(0, line || 0), lines.length - 1);
    for (var i = start; i >= 0; i--) {
      var match = String(lines[i] || '').match(/^#{1,6}\s+(.+?)\s*$/);
      if (match) return match[1].replace(/^\s*\d+(?:\.\d+)*[.、．)）]?\s+/, '').trim();
    }
    return '';
  }

  function navSnapshot() {
    if (!current.path || current.kind !== 'md' || navHistoryRestoring) return null;
    var snapshot = {
      path: current.path,
      title: current.title || SF.basename(current.path),
      view: view,
      y: 0,
      line: 0,
      previewScroll: 0,
      section: '',
      at: Date.now()
    };
    if (view === 'wysiwyg') {
      snapshot.y = scrollTop();
      var heads = doc ? doc.querySelectorAll('h1,h2,h3,h4,h5,h6') : [];
      var best = null;
      for (var i = 0; i < heads.length; i++) {
        var top = heads[i].getBoundingClientRect().top;
        if (top <= 130) best = heads[i];
        else break;
      }
      snapshot.section = navHeadingText(best);
    } else {
      var lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 23;
      snapshot.line = source.editor ? Math.floor(source.editor.topLine()) : Math.max(0, Math.round(source.scrollTop / lineHeight));
      snapshot.section = navSourceHeading(snapshot.line);
      snapshot.previewScroll = preview ? preview.scrollTop : 0;
    }
    return snapshot;
  }

  function sameNavPlace(a, b) {
    if (!a || !b || a.path !== b.path || a.view !== b.view) return false;
    if (a.view === 'wysiwyg') return Math.abs((a.y || 0) - (b.y || 0)) < 28;
    return Math.abs((a.line || 0) - (b.line || 0)) <= 1;
  }

  function captureNavLocation() {
    if (navHistoryRestoring || !current.path || current.kind !== 'md') return;
    var snapshot = navSnapshot();
    if (!snapshot) return;
    pushNavPosition(snapshot);
    navProgrammaticUntil = Date.now() + 900;
    scheduleNavBaseline();
  }

  function pushNavPosition(snapshot) {
    if (!snapshot) return;
    if (sameNavPlace(navHistory[0], snapshot)) return;
    navHistory.unshift(snapshot);
    if (navHistory.length > NAV_HISTORY_LIMIT) navHistory.length = NAV_HISTORY_LIMIT;
    updateNavHistoryUI();
  }

  function navMovedEnough(from, to) {
    if (!from || !to) return false;
    if (from.path !== to.path || from.view !== to.view) return false;
    var threshold = Math.max(150, Math.round((window.innerHeight || 800) / 3));
    if (from.section !== to.section && (from.section || to.section)) return true;
    if (to.view === 'wysiwyg') return Math.abs((from.y || 0) - (to.y || 0)) >= threshold;
    var lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 23;
    if (Math.abs((from.line || 0) - (to.line || 0)) * lineHeight >= threshold) return true;
    return to.view === 'split' && Math.abs((from.previewScroll || 0) - (to.previewScroll || 0)) >= threshold;
  }

  function navSyncBaseline() {
    if (navHistoryRestoring) return;
    lastNavPosition = navSnapshot();
  }

  function scheduleNavBaseline() {
    clearTimeout(navBaselineTimer);
    navBaselineTimer = setTimeout(navSyncBaseline, 700);
  }

  function commitNavScrollPosition() {
    if (navHistoryRestoring) return;
    if (Date.now() < navEditingUntil) {
      navSyncBaseline();
      return;
    }
    var snapshot = navSnapshot();
    if (!snapshot) return;
    if (!lastNavPosition || lastNavPosition.path !== snapshot.path || lastNavPosition.view !== snapshot.view) {
      lastNavPosition = snapshot;
      return;
    }
    if (!navMovedEnough(lastNavPosition, snapshot)) return;
    pushNavPosition(lastNavPosition);
    lastNavPosition = snapshot;
  }

  function scheduleNavScrollCapture() {
    if (navHistoryRestoring) return;
    if (Date.now() < navProgrammaticUntil) {
      navSyncBaseline();
      return;
    }
    clearTimeout(navScrollTimer);
    navScrollTimer = setTimeout(commitNavScrollPosition, 450);
  }

  function navEntryMeta(entry) {
    if (entry.section) return entry.section;
    if (entry.view === 'source') return '第 ' + ((entry.line || 0) + 1) + ' 行';
    return '当前位置';
  }

  function navViewLabel(entry) {
    return entry.view === 'source' ? '源码' : (entry.view === 'split' ? '并排' : '渲染');
  }

  function updateNavHistoryUI() {
    var count = document.getElementById('nav-history-count');
    var button = document.getElementById('btn-nav-history');
    if (count) count.textContent = String(navHistory.length);
    if (button) button.classList.toggle('has-history', navHistory.length > 0);
    if (!document.getElementById('nav-history-pop').classList.contains('hidden')) renderNavHistoryPop();
  }

  function renderNavHistoryPop() {
    var pop = document.getElementById('nav-history-pop');
    if (!pop) return;
    pop.innerHTML = '';
    if (!navHistory.length) {
      var empty = document.createElement('div');
      empty.className = 'nav-history-empty';
      empty.textContent = '还没有可回退的跳转';
      pop.appendChild(empty);
      return;
    }
    var hint = document.createElement('div');
    hint.className = 'nav-history-hint';
    hint.textContent = '返回之前的浏览位置；点击较早条目会清掉它上面的记录';
    pop.appendChild(hint);
    navHistory.forEach(function (entry, index) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'nav-history-item';
      item.setAttribute('role', 'menuitem');
      item.title = entry.title + ' · ' + navEntryMeta(entry);
      var title = document.createElement('span');
      title.className = 'nav-history-title';
      title.textContent = entry.title;
      var meta = document.createElement('span');
      meta.className = 'nav-history-meta';
      meta.textContent = navEntryMeta(entry);
      var tag = document.createElement('span');
      tag.className = 'nav-history-view';
      tag.textContent = navViewLabel(entry) + (index === 0 ? ' · 最近' : '');
      item.appendChild(title);
      item.appendChild(meta);
      item.appendChild(tag);
      item.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        goToNavHistory(index);
      });
      pop.appendChild(item);
    });
  }

  var navPinned=false,navPositionFrame=0;
  function placeNavHistory() {
    const pop=$('#nav-history-pop'),button=$('#btn-nav-history');
    if(!pop||pop.classList.contains('hidden')||!button)return;
    const rect=button.getBoundingClientRect();
    if(!rect.width||!rect.height){hideNavHistory();return;}
    const gap=6,edge=8,space=window.innerHeight-rect.bottom-gap-edge;
    pop.style.maxHeight=Math.max(0,Math.min(440,space))+'px';
    pop.style.left=Math.max(edge,Math.min(rect.right-pop.offsetWidth,window.innerWidth-pop.offsetWidth-edge))+'px';
    pop.style.top=(rect.bottom+gap)+'px';
  }
  function queueNavPosition() {
    if(navPositionFrame)return;
    navPositionFrame=requestAnimationFrame(()=>{navPositionFrame=0;placeNavHistory()});
  }
  function showNavHistory() {
    clearTimeout(navHistoryHideTimer);
    const pop=$('#nav-history-pop'),button=$('#btn-nav-history');
    if(!pop||!button)return;
    if(pop.classList.contains('hidden')){
      renderNavHistoryPop();
      pop.classList.remove('hidden');
      if(pop.showPopover)pop.showPopover();
      button.setAttribute('aria-expanded','true');
    }
    placeNavHistory();
  }
  function hideNavHistory(focus=false) {
    clearTimeout(navHistoryHideTimer);
    const pop=$('#nav-history-pop'),button=$('#btn-nav-history');
    navPinned=false;
    if(pop?.hidePopover&&pop.matches(':popover-open'))pop.hidePopover();
    pop?.classList.add('hidden');
    button?.setAttribute('aria-expanded','false');
    if(focus)button?.focus({preventScroll:true});
  }
  function hideNavHistorySoon() {
    clearTimeout(navHistoryHideTimer);
    if(!navPinned)navHistoryHideTimer=setTimeout(()=>hideNavHistory(),250);
  }

  async function restoreNavHistory(entry) {
    if (!entry) return;
    navHistoryRestoring = true;
    try {
      if (!current.path || entry.path !== current.path) await openFile(entry.path);
      if (!current.path || entry.path !== current.path) return;
      if (entry.view === 'source' || entry.view === 'split') {
        await setView(entry.view);
        var lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 23;
        source.scrollTop = Math.max(0, (entry.line || 0) * lineHeight - lineHeight * 2);
        if (entry.view === 'split' && preview) preview.scrollTop = entry.previewScroll || 0;
      } else {
        if (view !== 'wysiwyg') await setView('wysiwyg');
        await new Promise(function (resolve) {
          requestAnimationFrame(function () { requestAnimationFrame(resolve); });
        });
        scrollToY(entry.y || 0);
      }
    } finally {
      navHistoryRestoring = false;
      navProgrammaticUntil = Date.now() + 400;
      lastNavPosition = navSnapshot();
      updateNavHistoryUI();
    }
  }

  async function goToNavHistory(index) {
    var target = navHistory[index];
    if (!target) return;
    var realIndex = navHistory.indexOf(target);
    if (realIndex < 0) return;
    /* 点击较早条目时，清空它上面的所有记录；条目本身也视为已消费。 */
    navHistory.splice(0, realIndex + 1);
    hideNavHistory();
    updateNavHistoryUI();
    await restoreNavHistory(target);
  }

  function bindNavHistory() {
    var wrap = document.getElementById('nav-history');
    var button = document.getElementById('btn-nav-history');
    var pop = document.getElementById('nav-history-pop');
    if (!wrap || !button || !pop || wrap.getAttribute('data-bound') === '1') return;
    wrap.setAttribute('data-bound', '1');
    // The 40px title bar intentionally clips its children. Use the native
    // top layer when available, with a fixed body-level fallback.
    document.body.append(pop);
    if(pop.showPopover)pop.setAttribute('popover','manual');
    button.setAttribute('aria-controls',pop.id);
    button.setAttribute('aria-haspopup','menu');
    wrap.addEventListener('mouseenter',showNavHistory);
    wrap.addEventListener('mouseleave',hideNavHistorySoon);
    pop.addEventListener('mouseenter',()=>clearTimeout(navHistoryHideTimer));
    pop.addEventListener('mouseleave',hideNavHistorySoon);
    button.addEventListener('click',event=>{
      event.preventDefault();event.stopPropagation();
      if(navPinned)hideNavHistory();
      else{navPinned=true;showNavHistory();}
    });
    function menuKey(event){
      const key=event.key;
      if(key==='Escape'&&!pop.classList.contains('hidden')){
        event.preventDefault();event.stopPropagation();hideNavHistory(true);return;
      }
      if(!['ArrowUp','ArrowDown','Home','End'].includes(key))return;
      event.preventDefault();event.stopPropagation();
      navPinned=true;showNavHistory();
      const items=Array.from(pop.querySelectorAll('[role=menuitem]'));
      if(!items.length)return;
      const i=items.indexOf(document.activeElement);
      const next=key==='Home'?0:key==='End'?items.length-1:
        key==='ArrowDown'?(i+1)%items.length:i<=0?items.length-1:i-1;
      items[next].focus({preventScroll:true});items[next].scrollIntoView({block:'nearest'});
    }
    button.addEventListener('keydown',menuKey);
    pop.addEventListener('keydown',menuKey);
    const outside=event=>{
      if(!pop.classList.contains('hidden')&&!wrap.contains(event.target)&&!pop.contains(event.target))hideNavHistory();
    };
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!pop.classList.contains('hidden')&&!pop.contains(e.target)&&e.target!==button)hideNavHistory();
    });
    window.addEventListener('blur',()=>hideNavHistory());
    window.addEventListener('resize',queueNavPosition);
    if(window.ResizeObserver)new ResizeObserver(queueNavPosition).observe(document.getElementById('tabbar'));
    window.addEventListener('keydown', function (event) {
      if (!event.altKey || event.key !== 'ArrowLeft') return;
      if (!navHistory.length) return;
      event.preventDefault();
      goToNavHistory(0);
    });
    window.addEventListener('scroll', scheduleNavScrollCapture, { passive: true });
    if (source) source.addEventListener('scroll', scheduleNavScrollCapture, { passive: true });
    if (preview) preview.addEventListener('scroll', scheduleNavScrollCapture, { passive: true });
    if (doc) doc.addEventListener('input', function () { navEditingUntil = Date.now() + 600; });
    if (source) source.addEventListener('input', function () { navEditingUntil = Date.now() + 600; });
    updateNavHistoryUI();
  }

  /* 源码/并排视图里从节点图谱或面板跳转时，只定位源码行，不把视图切回渲染。 */
  function sourcePlainText(value) {
    return String(value || '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_~`]/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function findSourceHeadingLine(title, level) {
    const target=String(title||'').replace(/\s+/g,' ').trim();
    if (!target) return -1;
    const entry=SF.markdown.sourceHeadings(source.value).find(h=>(!level || h.level===level) && h.text===target);
    return entry ? entry.line : -1;
  }
  function findSourceAnchorLine(id) {
    if (!id) return -1;
    var needles = ['[[anchor:' + id, '[[n:' + id];
    var lines = source.value.split('\n');
    for (var i = 0; i < lines.length; i++) {
      for (var n = 0; n < needles.length; n++) {
        if (lines[i].indexOf(needles[n]) >= 0) return i;
      }
    }
    return -1;
  }
  function findSourceNoteLine(id) {
    var list = annotations ? annotations.getList() : [];
    var quote = '';
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) { quote = list[i].quote || ''; break; }
    }
    if (!quote) return -1;
    var index = source.value.indexOf(quote);
    if (index >= 0) return source.value.slice(0, index).split('\n').length - 1;
    var target = sourcePlainText(quote);
    if (!target) return -1;
    var lines = source.value.split('\n');
    for (var j = 0; j < lines.length; j++) {
      if (sourcePlainText(lines[j]).indexOf(target) >= 0) return j;
    }
    return -1;
  }
  function jumpToSourceHeading(el) {
    captureNavLocation();
    var level = parseInt(String(el.tagName || '').charAt(1), 10) || 0;
    const title=SF.outline.headingText(el);
    const material=graphDocument();
    const elements=material.querySelectorAll('h1,h2,h3,h4,h5,h6');
    const index=Array.prototype.indexOf.call(elements,el);
    const headings=outline.getMode()==='md'?outline.getHeadings():SF.outline.collectMarkdown(source.value);
    const match=index>=0 && headings.length===elements.length && headings[index];
    var line=match && match.level===level && match.text===title
      ? match.line : findSourceHeadingLine(title,level);
    if (line < 0) line = findSourceHeadingLine(title, 0);
    if (line >= 0) jumpToLine(line);
    else SF.toast('未在源码中找到标题「' + String(el.textContent || '').trim() + '」');
  }
  function jumpToSourceAnchor(id) {
    captureNavLocation();
    var line = findSourceAnchorLine(id);
    if (line >= 0) jumpToLine(line);
    else SF.toast('未在源码中找到锚点');
  }
  function jumpToSourceNote(id) {
    captureNavLocation();
    var line = findSourceNoteLine(id);
    if (line >= 0) jumpToLine(line);
    else SF.toast('未在源码中找到笔记引文');
  }
  /* 由节点 id 反查正文位置：层级连接菜单的“到源/目的节点”走这里，
     定位的是编辑器里的实际内容，而不是把图谱视图平移过去。 */
  /* 图谱标题节点可能没有 DOM id（渲染时未生成），按标题文字兜底定位。 */
  function findHeadingByTitle(title) {
    if (!doc || !title) return null;
    var wanted = String(title).replace(/\s+/g, ' ').trim();
    if (!wanted) return null;
    var list = doc.querySelectorAll('h1,h2,h3,h4,h5,h6');
    for (var i = 0; i < list.length; i++) {
      var text = String(list[i].textContent || '').replace(/\s+/g, ' ').replace(/\{no-term\}|\{无术语\}/g, '').trim();
      if (text === wanted) return list[i];
    }
    for (var j = 0; j < list.length; j++) {
      var text2 = String(list[j].textContent || '').replace(/\s+/g, ' ').trim();
      if (text2 && (text2.indexOf(wanted) === 0 || wanted.indexOf(text2) === 0)) return list[j];
    }
    return null;
  }
  function revealGraphNode(id) {
    if (!id) return false;
    var text = String(id);
    var at = text.indexOf(':');
    if (at < 0) return false;
    var kind = text.slice(0, at);
    var key = text.slice(at + 1);
    if (kind === 'heading') {
      var el = key ? document.getElementById(key) : null;
      if (!el) {
        var detail = null;
        try { detail = kbMap && kbMap.getNodeDetails ? kbMap.getNodeDetails(id) : null; } catch (e) { detail = null; }
        el = findHeadingByTitle(detail && (detail.displayTitle || detail.title));
      }
      if (!el) { SF.toast('正文里没有找到这个标题'); return false; }
      if (view === 'wysiwyg') scrollToElement(el);
      else jumpToSourceHeading(el);
      return true;
    }
    if (kind === 'anchor') {
      if (view === 'wysiwyg') SF.links.jumpToId(doc, key);
      else jumpToSourceAnchor(key);
      return true;
    }
    if (kind === 'note') {
      if (view === 'wysiwyg') annotations.jump(key);
      else jumpToSourceNote(key);
      return true;
    }
    /* 跨文档占位节点：先打开目标文档，再定位到目标节点。 */
    if (kind === 'xref') {
      var cut = key.indexOf('#');
      var rawPath = cut >= 0 ? key.slice(0, cut) : key;
      var targetId = cut >= 0 ? key.slice(cut + 1) : '';
      var abs = rawPath;
      if (abs && !/^[a-zA-Z]:[\\/]/.test(abs) && !/^\\\\/.test(abs)) {
        abs = SF.resolvePath((workspace.getRoot && workspace.getRoot()) || '', abs);
      }
      if (!abs) return false;
      if (abs === current.path) return targetId ? revealGraphNode(targetId) : true;
      openFile(abs).then(function () {
        if (targetId) revealGraphNode(targetId);
      });
      return true;
    }
    if (kind === 'ref') {
      revealPanel('refs');
      return true;
    }
    if (kind === 'file') { openFile(key); return true; }
    if (kind === 'doc') {
      if (key && key !== current.path) { openFile(key); return true; }
      if (view === 'wysiwyg') { if (doc) doc.scrollIntoView({ behavior: SF.motion.behavior(), block: 'start' }); }
      else jumpToLine(0);
      return true;
    }
    if (kind === 'cite') {
      revealPanel('refs');
      return true;
    }
    return false;
  }
  async function replaceMarkdown(md, undoOwner) {
    if (!appUndoSuppress && md !== current.md && (!undoOwner || undoOwner!==appUndoStack[appUndoStack.length-1]))
      captureAppUndo('编辑');
    var owner=current,mode=view;
    owner.md=md;
    mdDirty=false;
    if (mode==='wysiwyg') renderedMd=null; // never cache the old DOM under the new snapshot
    else {
      source.value=md;
      updateLineNumbers();
    }
    // Persist the model even if navigation invalidates the pending view.
    markDirty();
    mdDirty=false;
    var version=owner.edit;
    scheduleSave();
    scheduleCount();
    saveAnnotations();
    try {
      if (mode==='wysiwyg') await syncViewContent(mode,++viewSeq,true);
      else if (mode==='split') await renderPreview();
    } catch (error) {
      if (owner!==current || owner.edit!==version || mode!==view) return false;
      console.warn('文档渲染中断',error);
      SF.toast('已保留编辑内容，渲染失败，切回源码');
      await setView('source',{force:true});
      return false;
    }
    if (owner!==current || owner.edit!==version || owner.md!==md || mode!==view) return false;
    if (mode!=='wysiwyg') outline.buildFromMarkdown(md);
    lastOutlineSig=outlineSignature();
    renderSections(true);
    return true;
  }
  function insertMarkdownAtEnd(block) {
    var md = markdownNow().replace(/\s+$/, '');
    replaceMarkdown(md + '\n\n' + block.replace(/\s+$/, '') + '\n');
  }
  /* v1.33.0 D.3：把终端「验证记录」块插进文档。
     落点（写死）：文档已有 `## 验证记录` → 插到该小节最后一个非空行之后、下一个 ^#{1,2} 标题之前；
     没有 → 文末新建 `## 验证记录` 再插入（与 insertMarkdownAtEnd 同语义）。
     走 replaceMarkdown：一次插入 = 一条撤销记录（captureAppUndo 在 replaceMarkdown 内统一压栈）；
     无文档 / 非可编辑态 → toast「请先打开一份 Markdown 文档」，正文 0 改动。 */
  function appendValidationRecord(block) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return false; }
    var body = String(block == null ? '' : block).replace(/\s+$/, '');
    if (!body) { SF.toast('没有可插入的验证记录'); return false; }
    var source = markdownNow();
    var lines = source.split('\n');
    var head = -1;
    for (var i = 0; i < lines.length; i += 1) {
      if (/^##\s+验证记录\s*$/.test(lines[i])) { head = i; break; }
    }
    if (head < 0) {
      var trimmed = source.replace(/\s+$/, '');
      replaceMarkdown((trimmed ? trimmed + '\n\n' : '') + '## 验证记录\n\n' + body + '\n');
      return true;
    }
    /* 小节结束：下一个 ^#{1,2} 标题（不含本节标题自身）。 */
    var end = lines.length;
    for (var j = head + 1; j < lines.length; j += 1) {
      if (/^#{1,2}\s+/.test(lines[j])) { end = j; break; }
    }
    var at = head;
    for (var k = end - 1; k > head; k -= 1) {
      if (String(lines[k]).trim()) { at = k; break; }
    }
    var merged = lines.slice(0, at + 1)
      .concat([''], body.split('\n'), [''])
      .concat(lines.slice(at + 1));
    replaceMarkdown(merged.join('\n').replace(/\s+$/, '') + '\n');
    return true;
  }
  function addAnnex() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var title = window.prompt('附录标题（可留空）', '');
    if (title === null) return;
    var annexes = SF.markdown.parseAnnexes(markdownNow());
    var used = Object.create(null);
    annexes.forEach(function (a) { used[a.letter] = true; });
    var letter = 'A';
    for (var c = 65; c <= 90; c++) {
      var candidate = String.fromCharCode(c);
      if (!used[candidate]) { letter = candidate; break; }
    }
    var heading = '## 附录 ' + letter + (title.trim() ? '　' + title.trim() : '');
    insertMarkdownAtEnd(heading + '\n\n');
    revealPanel('annex');
    SF.toast('已添加附录 ' + letter);
  }
  function addAnnexSub(annex) {
    if (!isEditable()) return;
    var title = window.prompt('附录 ' + annex.letter + ' 的小节标题', '');
    if (title === null) return;
    var lines = markdownNow().split('\n');
    var number = annex.letter + '.' + (annex.children.length + 1);
    var insertAt = annex.line + 1;
    for (var i = annex.line + 1; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i])) { insertAt = i; break; }
      insertAt = i + 1;
    }
    while (insertAt > annex.line + 1 && lines[insertAt - 1].trim() === '') insertAt--;
    var block = ['', '### ' + number + (title.trim() ? '　' + title.trim() : ''), ''];
    lines.splice.apply(lines, [insertAt, 0].concat(block));
    replaceMarkdown(lines.join('\n'));
    revealPanel('annex');
    SF.toast('已添加 ' + number);
  }
  /* ---------- citations (文献引用) ---------- */
  var CITE_BLOCK = 'p,li,td,th,h1,h2,h3,h4,h5,h6,figcaption,div.note,div.term,blockquote';
  var citeScopedRange = null;
  var citeScopedText = '';
  var citeSourceRange = null;

  /* 文献库：随文档存放的 sidecar JSON（同名 .refs.json），正文只保留 [[cite:key]] 标记，
     未引用条目不会被写进正文尾部，因此可以放心保留在库里备用。 */
  var refLib = { path: '', entries: [], loaded: false };

  function refLibSidecar(docPath) {
    if (!docPath) return '';
    return String(docPath).replace(/\.[^.\/\\]+$/, '') + '.refs.json';
  }
  function refEntryIndex(key) {
    var target = SF.citations.cleanKey(key);
    for (var i = 0; i < refLib.entries.length; i++) {
      if (refLib.entries[i].key === target) return i;
    }
    return -1;
  }
  function refEntryText(key) {
    var index = refEntryIndex(key);
    return index >= 0 ? refLib.entries[index].text : '';
  }
  function upsertRefEntry(key, text) {
    var clean = SF.citations.cleanKey(key);
    if (!clean) return '';
    var body = String(text || '').replace(/\s+/g, ' ').trim();
    var index = refEntryIndex(clean);
    if (index >= 0) refLib.entries[index].text = body;
    else refLib.entries.push({ key: clean, text: body });
    return clean;
  }
  function dropRefEntry(key) {
    var index = refEntryIndex(key);
    if (index >= 0) refLib.entries.splice(index, 1);
  }
  /* 读取某篇文档的文献库，返回独立对象（不直接改全局 refLib，避免并发切换标签时互相覆盖）。 */
  async function loadRefLibrary(docPath, md) {
    var lib = { path: refLibSidecar(docPath), entries: [], loaded: true, fromFile: false };
    if (!api.available || !lib.path) return lib;
    function indexOfKey(key) {
      for (var i = 0; i < lib.entries.length; i++) {
        if (lib.entries[i].key === key) return i;
      }
      return -1;
    }
    var raw = '';
    try { raw = await api.readTextFile(lib.path); } catch (e) { raw = ''; }
    lib.fromFile = !!raw;
    if (raw) {
      SF.citations.parseLibrary(raw).forEach(function (entry) {
        var key = SF.citations.cleanKey(entry.key);
        if (!key || indexOfKey(key) >= 0) return;
        lib.entries.push({ key: key, text: entry.text });
      });
    }
    /* 老文档条目只写在正文尾部，这里迁移进库；已引用条目的正文文本优先（用户在源码视图改过的以文件为准）。 */
    SF.markdown.parseReferences(md || '').entries.forEach(function (entry) {
      var key = SF.citations.cleanKey(entry.key);
      if (!key) return;
      var index = indexOfKey(key);
      if (index >= 0) lib.entries[index].text = entry.text;
      else lib.entries.push({ key: key, text: entry.text });
    });
    return lib;
  }
  async function saveRefLibrary() {
    if (!api.available || !refLib.path) return;
    try {
      await api.exportFile(
        SF.dirname(refLib.path),
        SF.basename(refLib.path),
        SF.citations.serializeLibrary(refLib.entries)
      );
    } catch (e) { /* 文献库落盘失败不阻塞编辑 */ }
  }
  /* 规范化引用：正文按首次引用顺序编号、未引用条目移出正文尾部、库同步。
     只在「插入/删除引用」「手动更新」「打开文档」时调用，不在每次输入时执行。 */
  async function normalizeCitations(md, focusKey, occurrence) {
    var result = SF.citations.normalize(md, refLib.entries);
    refLib.entries = result.entries;
    await saveRefLibrary();
    /* 插入流程会先在 DOM 里放一个占位上标，必须重绘一次才能拿到正式编号。 */
    if (result.markdown !== md || focusKey) await replaceMarkdown(result.markdown);
    else renderSections(true);
    if (focusKey) {
      var target = result.keyMap[SF.citations.cleanKey(focusKey)] || SF.citations.cleanKey(focusKey);
      focusCitation(target, occurrence || 0, result.markdown);
    }
    return result;
  }
  function countCiteOccurrences(key) {
    var target = SF.citations.cleanKey(key);
    if (view === 'wysiwyg') {
      return SF.$$('sup.sf-cite', doc).filter(function (sup) {
        return sup.getAttribute('data-cite-key') === target;
      }).length;
    }
    var count = 0;
    SF.citations.parseCitations(markdownNow()).forEach(function (cite) {
      if (cite.key === target) count += 1;
    });
    return count;
  }
  function focusCitation(key, occurrence, md) {
    if (view === 'wysiwyg') { focusCiteSup(key, occurrence); return; }
    var offset = SF.citations.occurrenceOffset(md || markdownNow(), key, occurrence);
    if (offset < 0) return;
    var end = offset + SF.citations.marker(key).length;
    source.focus();
    source.setSelectionRange(end, end);
  }

  /* 重新渲染会替换正文 DOM，因此跨渲染必须先存「块路径 + 块内偏移」书签。 */
  function caretBookmark() {
    if (view !== 'wysiwyg') {
      return { mode: 'source', start: source.selectionStart, end: source.selectionEnd };
    }
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    if (!doc.contains(range.commonAncestorContainer)) return null;
    var node = range.startContainer;
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    var block = el && el.closest ? el.closest(CITE_BLOCK) : null;
    if (!block || !doc.contains(block)) return null;
    var pre = document.createRange();
    pre.selectNodeContents(block);
    try { pre.setEnd(range.startContainer, range.startOffset); } catch (e) { return null; }
    var offset = pre.toString().length;
    var path = [];
    var cursor = block;
    while (cursor && cursor !== doc) {
      var parent = cursor.parentNode;
      if (!parent) return null;
      path.unshift(Array.prototype.indexOf.call(parent.children, cursor));
      cursor = parent;
    }
    return { mode: 'wysiwyg', path: path, offset: offset };
  }
  function restoreBookmark(bookmark) {
    if (!bookmark) return;
    if (bookmark.mode === 'source') {
      source.focus();
      source.setSelectionRange(bookmark.start, bookmark.end);
      return;
    }
    var block = doc;
    for (var i = 0; i < bookmark.path.length; i++) {
      block = block && block.children[bookmark.path[i]];
    }
    if (!block) return;
    var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
    var pos = 0, target = null, targetOffset = 0, node = walker.nextNode();
    while (node) {
      var len = node.nodeValue.length;
      if (pos + len >= bookmark.offset) { target = node; targetOffset = bookmark.offset - pos; break; }
      pos += len;
      node = walker.nextNode();
    }
    if (!target) {
      target = block;
      targetOffset = block.childNodes.length;
    }
    var range = document.createRange();
    range.setStart(target, Math.max(0, Math.min(targetOffset, target.nodeValue ? target.nodeValue.length : target.childNodes.length)));
    range.collapse(true);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    doc.focus();
  }

  function fillCiteTargets() {
    var select = document.getElementById('cite-existing');
    if (!select) return Promise.resolve();
    if (!SF.refs) return Promise.resolve();
    return SF.refs.ensureLoaded().then(function () {
      SF.refs.fillSelect(select);
      select.value = '';
    });
  }
  function onSelectionCite(pending) {
    citeScopedRange = pending && pending.range ? pending.range : null;
    citeScopedText = pending && pending.quote ? pending.quote : '';
    openCiteEditor({ mode: pending ? 'selection' : 'manual' });
  }
  async function openCiteEditor(opts) {
    opts = opts || {};
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (view !== 'wysiwyg') {
      /* 源码视图：始终以当前 textarea 选区为准，弹窗聚焦后选区仍保留。 */
      citeScopedRange = null;
      var s0 = source.selectionStart;
      var e0 = source.selectionEnd;
      citeSourceRange = { start: s0, end: e0 };
      citeScopedText = e0 > s0 ? source.value.slice(s0, e0) : '';
    } else {
      if (opts.mode !== 'selection') {
        citeScopedRange = null;
        citeScopedText = '';
        var sel = window.getSelection();
        if (sel && sel.rangeCount && !sel.isCollapsed &&
            doc.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          citeScopedRange = sel.getRangeAt(0).cloneRange();
          citeScopedText = sel.toString();
        }
      }
      citeSourceRange = null;
      if (citeScopedRange && doc.contains(citeScopedRange.commonAncestorContainer)) {
        var rsel = window.getSelection();
        rsel.removeAllRanges();
        rsel.addRange(citeScopedRange);
      }
    }
    await fillCiteTargets();
    var quoteEl = document.getElementById('cite-quote');
    if (quoteEl) {
      quoteEl.textContent = citeScopedText
        ? '「' + citeScopedText + '」'
        : '（未选择文字，引用将插入到光标处）';
    }
    var locator = document.getElementById('cite-locator');
    if (locator) locator.value = '';
    var select = document.getElementById('cite-existing');
    if (select) select.value = '';
    showRegModal('cite-editor');
    if (select) select.focus();
  }
  function closeCiteEditor() {
    hideRegModal('cite-editor');
    citeScopedRange = null;
    citeScopedText = '';
    citeSourceRange = null;
  }
  /* 把引用落到正文：渲染视图插入真实的 <sup>，源码视图在保存的选区插入标记文本。
     渲染视图在原选区末尾追加（而不是替换选中文字），与「在文字右上角生成上标」的约定一致。 */
  function insertCiteMarker(key, number) {
    if (view === 'wysiwyg') {
      if (citeScopedRange && doc.contains(citeScopedRange.commonAncestorContainer)) {
        var sel = window.getSelection();
        sel.removeAllRanges();
        var range = citeScopedRange.cloneRange();
        range.collapse(false);
        sel.addRange(range);
      }
      doc.focus();
      document.execCommand('insertHTML', false, SF.citations.citeSpan(key, number));
      return;
    }
    var span = citeSourceRange || { start: source.selectionStart, end: source.selectionEnd };
    source.focus();
    source.setRangeText(SF.citations.marker(key), span.start, span.end, 'end');
  }
  /* 重绘后把光标放到刚插入的引用上标之后（key 的第 index 个出现）。 */
  function focusCiteSup(key, index) {
    var target = SF.citations.cleanKey(key);
    var sups = SF.$$('sup.sf-cite', doc).filter(function (sup) {
      return sup.getAttribute('data-cite-key') === target;
    });
    var sup = sups[Math.max(0, Math.min(index, sups.length - 1))];
    if (!sup) { doc.focus(); return; }
    var range = document.createRange();
    range.setStartAfter(sup);
    range.collapse(true);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    if (sup.scrollIntoView) sup.scrollIntoView({ block: 'nearest' });
    doc.focus();
  }
  async function saveCiteEditor() {
    var select = document.getElementById('cite-existing');
    var locator = document.getElementById('cite-locator');
    var key = select ? select.value : '';
    if (!key) { SF.toast('请选择一条文献'); return; }
    var loc = locator ? String(locator.value || '').trim() : '';
    hideRegModal('cite-editor');
    await insertCitation(key, loc);
  }
  function addReference() {
    openRefItemEditor('');
  }
  async function insertCitation(key) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var occurrence = countCiteOccurrences(key);
    citeScopedRange = null;
    citeScopedText = '';
    var nextMd;
    if (view === 'wysiwyg') {
      var beforeCount = (SF.markdown.toMarkdown(doc).match(/\[\[cite:/g) || []).length;
      insertCiteMarker(key, '');
      nextMd = SF.markdown.toMarkdown(doc);
      if ((nextMd.match(/\[\[cite:/g) || []).length <= beforeCount) {
        SF.toast('请先在正文中放置光标');
        return;
      }
    } else {
      var md = markdownNow();
      var start = source.selectionStart;
      var end = source.selectionEnd;
      nextMd = md.slice(0, start) + SF.citations.marker(key) + md.slice(end);
    }
    await normalizeCitations(nextMd, key, occurrence);
    revealPanel('refs');
    markDirty();
    scheduleSave();
    SF.toast('已插入引用');
  }
  /* 手动重排：按正文首次引用顺序重新编号，并把未引用条目移出正文尾部。 */
  async function renumberCitations() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var result = await normalizeCitations(markdownNow());
    revealPanel('refs');
    if (result.citedCount) SF.toast('已按正文顺序重排 ' + result.citedCount + ' 条引用');
    else SF.toast('正文没有引用，已移出未引用的文献条目');
  }
  /* 编辑条目文本（正文尾部与面板同步更新）。 */
  async function editRefEntry(key) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var currentText = refEntryText(key);
    var next = window.prompt('编辑文献条目', currentText);
    if (next == null) return;
    next = String(next).replace(/\s+/g, ' ').trim();
    if (!next) { SF.toast('条目内容不能为空'); return; }
    if (next === currentText) return;
    upsertRefEntry(key, next);
    await saveRefLibrary();
    await normalizeCitations(markdownNow());
    revealPanel('refs');
    SF.toast('已更新文献条目');
  }
  /* 删除整条文献：正文标记 + 文献库条目一起删。 */
  async function removeRefEntry(key) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var label = refEntryText(key) || ('[' + key + ']');
    if (!window.confirm('从文献库删除「' + label + '」？正文中的引用也会一并移除。')) return;
    dropRefEntry(key);
    var next = SF.citations.removeEntry(markdownNow(), key);
    await normalizeCitations(next);
    revealPanel('refs');
    SF.toast('已删除文献条目');
  }
  /* 导出文献库：JSON（可完整还原）+ RIS（EndNote / NoteExpress 可直接导入）。
     写在文档同目录，方便随文档一起备份；如需交付他人，直接复制这两个文件即可。 */
  async function exportRefLibrary() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (!refLib.entries.length) { SF.toast('文献库为空'); return; }
    if (!api.available) { SF.toast('请在桌面端导出'); return; }
    var dir = SF.dirname(current.path);
    var base = SF.basename(current.path).replace(/\.[^.]+$/, '') || 'document';
    try {
      var jsonPath = await api.exportFile(dir, base + '-文献库.json', SF.citations.serializeLibrary(refLib.entries));
      await api.exportFile(dir, base + '-文献库.ris', SF.citations.toRis(refLib.entries));
      SF.toast('已导出文献库：' + displayPath(jsonPath) + '（同时生成 .ris）');
    } catch (err) {
      SF.toast('导出失败：' + (err && err.message ? err.message : err));
    }
  }
  /* 导入文献库：按内容自动识别 JSON / RIS / BibTeX，按正文去重后并入。 */
  async function onRefImport(event) {
    var input = event && event.target ? event.target : null;
    var files = input && input.files ? Array.prototype.slice.call(input.files) : [];
    if (input) input.value = '';
    if (!files.length) return;
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var added = 0;
    for (var i = 0; i < files.length; i++) {
      var raw = '';
      try { raw = await files[i].text(); } catch (e) { continue; }
      SF.citations.parseLibrary(raw).forEach(function (entry) {
        var text = String(entry.text || '').replace(/\s+/g, ' ').trim();
        if (!text) return;
        var exists = refLib.entries.some(function (item) { return item.text === text; });
        if (exists) return;
        refLib.entries.push({ key: SF.citations.nextKeyFrom(refLib.entries), text: text });
        added += 1;
      });
    }
    if (!added) { SF.toast('没有新增文献（重复或格式不支持）'); return; }
    await normalizeCitations(markdownNow());
    revealPanel('refs');
    SF.toast('已导入 ' + added + ' 条文献');
  }

  /* ---------- P1 文献库条目 / Pandoc 引用 ---------- */
  function rerenderReferenceViews() {
    renderedMd = null;
    previewMd = null;
    if (!current.path || current.kind !== 'md') return;
    if (view === 'wysiwyg') { renderDoc(); return; }
    if (view === 'split') { renderDoc(); renderPreview(); }
  }

  function openRefItemEditor(id) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var item = id && SF.refs ? SF.refs.itemById(id) : null;
    document.getElementById('ref-item-id').value = item ? (item.id || '') : '';
    document.getElementById('ref-item-heading').textContent = item ? '编辑文献' : '新建文献';
    document.getElementById('ref-item-type').value = (item && item.type) || 'document';
    document.getElementById('ref-item-title').value = item ? (item.title || '') : '';
    document.getElementById('ref-item-authors').value = item ? SF.refs.authorText(item) : '';
    document.getElementById('ref-item-year').value = item ? (SF.refs.itemYear(item) || '') : '';
    document.getElementById('ref-item-container').value = item ? (item['container-title'] || '') : '';
    document.getElementById('ref-item-publisher').value = item ? (item.publisher || '') : '';
    document.getElementById('ref-item-doi').value = item ? (item.DOI || '') : '';
    document.getElementById('ref-item-url').value = item ? (item.URL || '') : '';
    document.getElementById('ref-item-key').value = item ? (item.citationKey || '') : '';
    document.getElementById('ref-item-tags').value = item && Array.isArray(item.tags) ? item.tags.join(', ') : '';
    showRegModal('ref-item-editor');
    var titleEl = document.getElementById('ref-item-title');
    if (titleEl) titleEl.focus();
  }

  function closeRefItemEditor() {
    hideRegModal('ref-item-editor');
  }

  async function saveRefItemFromEditor() {
    var id = document.getElementById('ref-item-id').value;
    var existing = id && SF.refs ? SF.refs.itemById(id) : null;
    var title = String(document.getElementById('ref-item-title').value || '').trim();
    if (!title) { SF.toast('请填写文献标题'); return; }
    var item = {};
    if (existing) Object.keys(existing).forEach(function (k) { item[k] = existing[k]; });
    item.type = document.getElementById('ref-item-type').value || 'document';
    item.title = title;
    var authors = SF.refs.parseAuthors(document.getElementById('ref-item-authors').value);
    item.author = authors;
    var year = SF.refs.issueYear(document.getElementById('ref-item-year').value);
    if (year) item.issued = year;
    else delete item.issued;
    var container = String(document.getElementById('ref-item-container').value || '').trim();
    if (container) item['container-title'] = container;
    else delete item['container-title'];
    var publisher = String(document.getElementById('ref-item-publisher').value || '').trim();
    if (publisher) item.publisher = publisher;
    else delete item.publisher;
    var doi = String(document.getElementById('ref-item-doi').value || '').trim();
    if (doi) item.DOI = doi;
    else delete item.DOI;
    var url = String(document.getElementById('ref-item-url').value || '').trim();
    if (url) item.URL = url;
    else delete item.URL;
    var tags = SF.refs.splitTags(document.getElementById('ref-item-tags').value);
    if (tags.length) item.tags = tags;
    else delete item.tags;
    var key = String(document.getElementById('ref-item-key').value || '').trim();
    item.citationKey = key || SF.refs.makeKey(item, existing ? existing.id : '');
    try {
      await SF.refs.saveItem(item);
      await SF.refs.ensureLoaded(true);
      closeRefItemEditor();
      refPanelTab = SF.refs.activeLibraryId();
      renderRefTabs();
      renderGlobalRefList();
      syncGraphCitations();
      rerenderReferenceViews();
      SF.toast(existing ? '文献已更新' : '文献已添加');
    } catch (err) {
      SF.toast('保存失败：' + (err && err.message ? err.message : err));
    }
  }

  async function deleteRefItem(item) {
    if (!item) return;
    var key = item.citationKey || '';
    var citations = SF.refs.citationsInMarkdown(currentRefMarkdown());
    var count = 0;
    citations.forEach(function (cite) {
      if (cite.key.toLowerCase() === String(key).toLowerCase()) count += cite.count;
    });
    var message = '从文献库删除「' + (SF.refs.itemTitle(item) || key) + '」？';
    if (count) message += '\n\n当前文档中有 ' + count + ' 处引用。';
    message += '\n\n删除后，将在整个工作区的 Markdown 中解除该文献的全部引用（不可撤销）。';
    if (!window.confirm(message)) return;
    try {
      var removal = await SF.api.refsRemoveCitations(key);
      if (count || (removal && removal.removed)) await reloadCurrentAfterCitationEdit();
      await SF.refs.removeItem(item.id);
      await SF.refs.ensureLoaded(true);
      renderRefTabs();
      renderGlobalRefList();
      rerenderReferenceViews();
      syncGraphCitations();
      SF.toast('文献已删除' + (removal && removal.removed ? '，并解除 ' + removal.removed + ' 处引用' : ''));
    } catch (err) {
      SF.toast('删除失败：' + (err && err.message ? err.message : err));
    }
  }

  async function reloadCurrentAfterCitationEdit() {
    if (!current.path) return;
    try {
      var text = await SF.api.readDoc(current.path);
      var md = Array.isArray(text) ? text[0] : text;
      current.md = String(md || '');
      current.savedMd = current.md;
      if (source) source.value = current.md;
      renderDoc();
      renderPreview();
      markSaved();
    } catch (e) {}
  }

  // A file read can span edits, saves and tab switches. Validate before and after each await.
  function normDocText(text) {
    return String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  }
  var docWatchBusy = false;
  async function pollDocSignature() {
    if (workspaceChanging) return;
    var owner = current;
    if (!api.available || !owner || !owner.path || owner.temp || owner.remote ||
        (!isEditable() && !isCodeDoc()) || dirty || owner.pendingSave || docWatchBusy) return;
    var path = owner.path;
    var edit = owner.edit;
    var serial = writeSerial;
    function stale() {
      return workspaceChanging || owner !== current || current.path !== path || owner.edit !== edit ||
        serial !== writeSerial || dirty || owner.pendingSave || composing;
    }
    docWatchBusy = true;
    try {
      var sig = await api.docSignature(path);
      if (stale() || owner.watchSignature === sig) return;
      if (owner.watchSignature == null) { owner.watchSignature = sig; return; }
      var text = await api.readDoc(path);
      if (stale()) return;
      var disk = normDocText(Array.isArray(text) ? text[0] : text);
      owner.watchSignature = sig;
      if (disk === normDocText(owner.savedMd) || disk === normDocText(owner.md)) return;
      var tab = findTab(path);
      if (tab) tab.md = tab.savedMd = disk;
      owner.md = owner.savedMd = disk;
      mdDirty = false;
      if (owner.kind === 'code') {
        if (codeSource.editor) codeSource.editor.reset(disk);
        else codeSource.value = disk;
        renderCodeHighlight();
        updateCodeLines();
        updateCodeCounts();
      } else {
        if (source.editor) source.editor.reset(disk);
        else if (source) source.value = disk;
        if (view === 'wysiwyg') await renderDoc();
        else if (view === 'split') await renderPreview();
        if (stale()) return;
        refreshOutline();
        updateLineNumbers();
      }
      if (stale()) return;
      markSaved();
      SF.toast('已载入外部改动');
    } catch (err) {
      // The editor retains its version while a file is missing or temporarily locked.
    } finally {
      docWatchBusy = false;
    }
  }
  setInterval(pollDocSignature, 1500);

  function insertPandocMarker(marker) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var nextMd = '';
    if (view === 'wysiwyg') {
      var range = citeScopedRange && doc.contains(citeScopedRange.commonAncestorContainer)
        ? citeScopedRange.cloneRange()
        : (savedDocRange && doc.contains(savedDocRange.commonAncestorContainer) ? savedDocRange.cloneRange() : null);
      if (!range) {
        SF.toast('请先在正文中放置光标');
        return;
      }
      range.collapse(false);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      doc.focus();
      var escaped = SF.escapeHtml(marker);
      var html = '<span class="sf-pandoc-cite" data-cite-raw="' + escaped + '">' + escaped + '</span>';
      var inserted = false;
      try { inserted = document.execCommand('insertHTML', false, html); } catch (e) { inserted = false; }
      if (!inserted) {
        range = window.getSelection().getRangeAt(0);
        range.deleteContents();
        var span = document.createElement('span');
        span.className = 'sf-pandoc-cite';
        span.setAttribute('data-cite-raw', marker);
        span.textContent = marker;
        range.insertNode(span);
        range.setStartAfter(span);
        range.collapse(true);
      }
      nextMd = SF.markdown.toMarkdown(doc);
    } else {
      var span = citeSourceRange || { start: source.selectionStart, end: source.selectionEnd };
      var md = source.value;
      var at = span.end;
      nextMd = md.slice(0, at) + marker + md.slice(at);
      source.value = nextMd;
      source.selectionStart = source.selectionEnd = at + marker.length;
    }
    citeScopedRange = null;
    citeScopedText = '';
    citeSourceRange = null;
    savedDocRange = null;
    current.md = nextMd;
    renderedMd = null;
    previewMd = null;
    if (view === 'wysiwyg' || view === 'split') renderDoc();
    if (view === 'split') renderPreview();
    markDirty();
    scheduleSave();
    refreshOutline();
    revealPanel('refs');
  }

  async function insertCitation(key, locator) {
    if (!key) { SF.toast('请选择一条文献'); return; }
    insertPandocMarker(SF.refs.citationMarker(key, locator));
    SF.toast('已插入引用 [' + key + ']');
  }

  async function exportRefLibraryP1() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    await SF.refs.ensureLoaded();
    var items = SF.refs.items();
    if (!items.length) { SF.toast('文献库为空'); return; }
    if (!api.available) { SF.toast('请在桌面端导出'); return; }
    var dir = SF.dirname(current.path);
    var base = SF.basename(current.path).replace(/\.[^.]+$/, '') || 'document';
    try {
      var jsonPath = await api.exportFile(dir, base + '-文献库.json', SF.refs.exportJson());
      await api.exportFile(dir, base + '-文献库.ris', SF.refs.exportRis());
      await api.exportFile(dir, base + '-文献库.bib', SF.refs.exportBibtex());
      SF.toast('已导出文献库：' + displayPath(jsonPath));
    } catch (err) {
      SF.toast('导出失败：' + (err && err.message ? err.message : err));
    }
  }

  async function onRefImportP1(event) {
    var input = event && event.target ? event.target : null;
    var files = input && input.files ? Array.prototype.slice.call(input.files) : [];
    if (input) input.value = '';
    if (!files.length) return;
    var added = 0;
    var failures = [];
    for (var i = 0; i < files.length; i++) {
      var raw = '';
      try { raw = await files[i].text(); } catch (e) { failures.push(files[i].name); continue; }
      var result = await SF.refs.importText(raw, files[i].name);
      added += result.added || 0;
      if (result.errors && result.errors.length) failures = failures.concat(result.errors);
    }
    renderGlobalRefList();
    rerenderReferenceViews();
    if (added) SF.toast('已导入 ' + added + ' 条文献' + (failures.length ? '，' + failures.length + ' 条失败' : ''));
    else SF.toast('没有新增文献' + (failures.length ? '（格式不支持或 citation key 冲突）' : ''));
  }

  // Tauri awaits this callback before it destroys the window (including Alt+F4).
  var closingWindow = false;
  var nativeWindow = window.__TAURI__ && window.__TAURI__.window;
  if (nativeWindow && nativeWindow.getCurrentWindow) {
    var mainWindow = nativeWindow.getCurrentWindow();
    if (mainWindow && mainWindow.onCloseRequested) mainWindow.onCloseRequested(async function (event) {
      if (closingWindow || workspaceChanging || hasDetachedEdits()) { event.preventDefault(); return; }
      closingWindow = true;
      try {
        if (SF.localDrafts) await SF.localDrafts.flush();
        if (kbMap?.flush && !await kbMap.flush() &&
            !window.confirm('图谱有未保存的更改。可通过图谱面板另存副本，确定放弃更改并退出？')) {
          event.preventDefault();
          return;
        }
        if (current.temp) captureCurrent();
        if (tabs.some(function (tab) { return tab.temp && tab.dirty; }) &&
            !window.confirm('还有未保存的临时文件。确定放弃这些更改并退出？')) {
          event.preventDefault();
          return;
        }
        saveAnnotations();
        if ((SF.traceNative&&!await SF.traceNative.protect()) || !await flushBeforeLeave() || (SF.collab?.flushAll && !await SF.collab.flushAll())) {
          event.preventDefault();
          return;
        }
        await SF.sessions?.flush();
      } catch (err) {
        event.preventDefault();
        SF.toast('保存失败，窗口已保留');
      } finally { closingWindow = false; }
    }).catch(function () { SF.toast('未启用退出前保存，请及时手动保存'); });
  }

  /* ---------- editing / autosave ---------- */
  var scheduleSave = SF.debounce(function () {
    if (!dirty || (current && (current.temp || current.recovered))) return; /* 临时文件不自动落盘，关闭时再询问是否导入工作区。 */
    saveNow(false);
  }, 1400);
  var schedulePreview = perfDebounce('preview', function () { if (view === 'split' && !composing) renderPreview(); }, 72);
  var scheduleOutline = perfDebounce('outline', function () { refreshOutline(); }, 500);
  var scheduleCount = perfDebounce('count', updateCounts, 350);
  var scheduleSections = perfIdleDebounce('sections', function () { renderSections(); }, 900);
  var scheduleTermMarks = perfIdleDebounce('termMarks', refreshTermHighlights, 450);
  var scheduleListmap = perfDebounce('listmap', function () { if (SF.listmap) SF.listmap.enhance(doc); }, 260);
  /* 输入时同步刷新「渲染层装饰」：标题编号、表格列手柄。
     这些装饰不在 Markdown 源里，必须在编辑后即时补齐；listmap 仍单独 debounce。 */
  var scheduleLiveDecorations = SF.debounce(function () {
    if (!isEditable() || view !== 'wysiwyg' || composing) return;
    withDocSelection(function () {
      /* 只在标题层级/数量/已有编号发生变化时重编号，避免用户正在输入标题时
         每一帧都清空并重建编号，导致文字被误判为手动编号或光标跳动。 */
      if (headingDecorSignature(doc) !== lastHeadingDecorSig) applyDocHeadingNumbers();
      if (SF.tableResize) SF.tableResize.enhance(doc);
    });
  }, 160);

  doc.addEventListener('click', function (event) {
    var figure = event.target.closest ? event.target.closest('figure.sf-circuit-fig') : null;
    if (!figure || !isEditable() || !SF.circuitLab) return;
    var src = figure.getAttribute('data-cir-src') || figure.getAttribute('data-fig-src') || '';
    if (!src) return;
    event.preventDefault();
    var target = /^[a-z]+:/i.test(src) ? src : SF.resolvePath(current.dir, src);
    openFile(target);
  });

  doc.addEventListener('input', function (event) {
    if (!isEditable() || doc.inert || view !== 'wysiwyg') return;
    if (automd) automd.handleInput(event);
    outline.invalidatePositions();
    invalidateStickyPositions();
    markDirty();
    scheduleSave();
    scheduleOutline();
    scheduleCount();
    scheduleSections();
    scheduleTermMarks();
    scheduleLiveDecorations();
    scheduleListmap();
    if (view === 'wysiwyg') {
      slash.onInput();
    }
  });

  doc.addEventListener('focusout', function () { scheduleListmap(); });

  source.addEventListener('input', function (event) {
    if (!isEditable() || source.inert || view === 'wysiwyg' || (source.editor && event.target !== source)) return;
    current.md = source.value;
    mdDirty = false;
    markDirty();
    scheduleSave();
    schedulePreview();
    scheduleOutline();
    if (kbMap) scheduleNodeGraph(650,true);
    scheduleCount();
    scheduleSections();
    updateLineNumbers();
  });

  // Dockview briefly detaches the focused editor when it swaps grids.
  // This blur is synthetic. Leave normal debounced autosave and explicit
  // navigation/exit flushes intact.
  function saveOnEditorBlur(){
    if(SF.dock?.rebuilding?.()||SF.deskState?.switching?.())return;
    if(dirty&&!current?.temp)saveNow(false);
  }
  doc.addEventListener('blur',saveOnEditorBlur);
  source.addEventListener('blur',saveOnEditorBlur);
  doc.addEventListener('compositionstart', function () { composing = true; });
  doc.addEventListener('compositionend', function () {
    composing = false;
    scheduleTermMarks();
    /* 中文输入法组合结束后不会再触发一次普通 input：标题从空变有文字，
       编号需要靠这次装饰刷新才会出现。 */
    scheduleLiveDecorations();
  });

  function outlineSignature(elements) {
    var heads = view === 'wysiwyg'
      ? elements || $$('h1,h2,h3,h4,h5,h6', doc)
      : SF.outline.collectMarkdown(current.md);
    return heads.map(function (h) {
      var text = h.text || h.textContent;
      return (h.level || h.tagName) + '|' +
        String(text || '').replace(/\{no-term\}|\{无术语\}/g, '').trim();
    }).join('\n');
  }

  function refreshOutline() {
    /* 面板是 PDF：交给书签上下文，Markdown 大纲让位（两套逻辑互不干扰）。 */
    if (current && current.kind === 'pdf') { syncOutlineContext(); return; }
    if (pdfOutline) pdfOutline.detach();
    if (!isEditable()) { outline.clear(); lastOutlineSig = ''; return; }
    var sig = outlineSignature();
    if (sig === lastOutlineSig) return;
    lastOutlineSig = sig;
    if (view === 'wysiwyg') outline.buildFromRoot(doc);
    else outline.buildFromMarkdown(current.md);
    invalidateStickyHeadings();
    updateStickyHead();
  }

  /* ---------- 大纲面板上下文切换（Markdown 标题 / PDF 书签，两套逻辑互不干扰） ---------- */
  function outlineNavEl() { return document.getElementById('toc'); }

  function ensurePdfOutline() {
    if (pdfOutline) return pdfOutline;
    if (!window.SF.pdfOutline) return null;
    var nav = outlineNavEl();
    if (!nav) return null;
    pdfOutline = SF.pdfOutline.create({
      nav: nav,
      emptyEl: document.getElementById('outline-empty'),
      onActivate: function (item) {
        /* 目标解析不出页码的条目（外链/坏目标）只显示不跳转。 */
        if (!item || (!item.page && !item.dest)) return;
        return withVisibleEditor(()=>{
          if (item.dest && pdfViewer && typeof pdfViewer.goToDestination === 'function') {
            pdfViewer.goToDestination(item.dest, { title: item.text || item.title || '' });
            return;
          }
          if (pdfViewer && typeof pdfViewer.goToPage === 'function') pdfViewer.goToPage(item.page);
        });
      }
    });
    return pdfOutline;
  }

  function loadPdfOutline(path) {
    var inst = ensurePdfOutline();
    if (!inst) return;
    /* 两条数据通道：后端命令（可缓存）或查看器里已解析的 outline。
       两者都还没就绪时保持「正在读取书签…」，等查看器 ready 后由 onDocumentReady 再触发一次。 */
    var hasBackend = !!(SF.api && typeof SF.api.pdfOutline === 'function');
    var viewer = pdfViewerPath === path ? pdfViewer : null;
    var hasViewer = !!(viewer && typeof viewer.getOutline === 'function');
    if (!hasBackend && !hasViewer) { inst.loading(); return; }
    var token = ++pdfOutlineToken;
    inst.loading();
    SF.pdfOutline.load(path, viewer).then(function (res) {
      /* 竞态守卫：已经切走、或切到了另一份 PDF，晚到的结果直接丢弃。 */
      if (token !== pdfOutlineToken) return;
      if (!current || current.kind !== 'pdf' || current.path !== path) return;
      if (res && res.state === 'ok') {
        inst.setItems(res.items, { page: pdfViewer && pdfViewer.getPage ? pdfViewer.getPage() : 1 });
        return;
      }
      /* 空目录不是错误：显示「此 PDF 没有书签」，等 onDocumentReady 再补一次。 */
      if (res && res.state === 'empty') { inst.setItems([], null); return; }
      if (res && res.state === 'unavailable') { inst.fail('unavailable', res.error); return; }
      inst.fail(res && res.state, res && res.error);
    });
  }

  function syncOutlineContext(alreadyBuilt) {
    var nav = outlineNavEl();
    if (SF.schematicOutline) {
      var activePdf = current && current.kind === 'pdf' ? current.path : '';
      SF.schematicOutline.setContext(activePdf, activePdf && pdfViewerPath === activePdf ? pdfViewer : null);
    }
    if (current && current.kind === 'pdf') {
      /* 已经在这份 PDF 的书签上下文里：不重复接管，避免每次刷新都重画 251 个节点。 */
      if (nav && nav.getAttribute('data-outline-ctx') === 'pdf' && pdfOutlinePath === current.path) return;
      /* 先让 Markdown 大纲清空自己（它本来就认为这份文件不可编辑），再交给书签上下文。 */
      if (outline) outline.clear();
      lastOutlineSig = '';
      var inst = ensurePdfOutline();
      if (inst) inst.activate();
      if (nav) nav.setAttribute('data-outline-ctx', 'pdf');
      if (pdfOutlinePath !== current.path) {
        pdfOutlinePath = current.path;
        loadPdfOutline(current.path);
      }
      return;
    }
    if (nav) nav.removeAttribute('data-outline-ctx');
    pdfOutlinePath = '';
    if (pdfOutline) pdfOutline.detach();
    if (!alreadyBuilt) refreshOutline();
  }

  function jumpToHeading(heading, mode) {
    captureNavLocation();
    if (view === 'wysiwyg' && heading.el) {
      scrollToElement(heading.el);
      return;
    }
    if (heading.line == null) return;
    return withVisibleEditor(()=>{
      if (source.editor) source.editor.atLine(heading.line);
      else {
        var lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 23;
        source.scrollTop = Math.max(0, heading.line * lineHeight - lineHeight * 2);
        var offset = 0;
        var lines = source.value.split('\n');
        for (var i = 0; i < heading.line; i++) offset += lines[i].length + 1;
        source.focus();
        source.setSelectionRange(offset, offset + (lines[heading.line] || '').length);
      }
      if (view === 'split') {
        var heads = $$('h1,h2,h3,h4,h5,h6', preview);
        var el = heads[heading.index];
        if (el) {
          SF.previewCollapse?.reveal?.(el);
          el.scrollIntoView({behavior:SF.motion.behavior(),block:'start'});
        }
      }
    });
  }

  /* ---------- 源码行号：软换行感知 ---------- */
  var lnInner = null;
  var lnMirror = null;
  var lnTops = [];
  var lnTopsFor = null;
  var lnTopsWidth = 0;
  var lnRaf = 0;

  function ensureGutterDom() {
    if (!lineNumbers) return;
    if (!lnInner || !lineNumbers.contains(lnInner)) {
      lineNumbers.textContent = '';
      lnInner = document.createElement('div');
      lnInner.className = 'ln-inner';
      lineNumbers.appendChild(lnInner);
    }
  }
  function gutterMirror() {
    if (lnMirror) return lnMirror;
    lnMirror = document.createElement('div');
    lnMirror.className = 'ln-mirror';
    lnMirror.setAttribute('aria-hidden', 'true');
    document.body.appendChild(lnMirror);
    return lnMirror;
  }
  function invalidateGutterWidth() {
    lnTopsWidth = 0;
    scheduleGutterMeasure();
  }
  /* 镜像与 textarea 同宽同字体，量出每个逻辑行折行后的真实 top：续行不再占行号。 */
  function measureGutterTops(lines) {
    var mirror = gutterMirror();
    var cs = window.getComputedStyle(source);
    mirror.style.width = source.clientWidth + 'px';
    mirror.style.padding = cs.paddingTop + ' ' + cs.paddingRight + ' ' + cs.paddingBottom + ' ' + cs.paddingLeft;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < lines.length; i++) {
      var row = document.createElement('div');
      row.textContent = lines[i] || ' ';
      frag.appendChild(row);
    }
    mirror.textContent = '';
    mirror.appendChild(frag);
    var kids = mirror.children;
    var tops = new Array(kids.length);
    for (var j = 0; j < kids.length; j++) tops[j] = kids[j].offsetTop;
    return tops;
  }
  function syncGutterScroll() {
    if (lnInner) lnInner.style.transform = 'translateY(' + (-source.scrollTop) + 'px)';
  }
  function paintGutter() {
    if (source.editor) return;
    ensureGutterDom();
    if (!lnInner) return;
    /* 远程文档可能在源码面板尚未布局时写入：宽为 0 量不到真实行高，
       会让 1~99 行号全部叠在顶部。这里直接放弃本次绘制并置脏，
       等切到源码视图 / ResizeObserver / 滚动时重新量。 */
    if (!source || source.clientWidth < 1 || lineNumbers.offsetParent === null) {
      lnTopsWidth = 0;
      lnTopsFor = '';
      return;
    }
    var lines = source.value.split('\n');
    if (lnInner.childElementCount !== lines.length) {
      var frag = document.createDocumentFragment();
      for (var i = 0; i < lines.length; i++) {
        var num = document.createElement('span');
        num.className = 'ln-num';
        num.textContent = String(i + 1);
        frag.appendChild(num);
      }
      lnInner.textContent = '';
      lnInner.appendChild(frag);
      lnTopsWidth = 0;
    }
    if (lnTopsWidth !== source.clientWidth || lnTopsFor !== source.value) {
      lnTops = measureGutterTops(lines);
      lnTopsFor = source.value;
      lnTopsWidth = source.clientWidth;
      var kids = lnInner.children;
      for (var k = 0; k < kids.length && k < lnTops.length; k++) kids[k].style.top = lnTops[k] + 'px';
    }
    syncGutterScroll();
  }
  function scheduleGutterMeasure() {
    if (lnRaf || source.editor) return;
    lnRaf = requestAnimationFrame(function () {
      lnRaf = 0;
      if (lineNumbers && lineNumbers.offsetParent !== null) paintGutter();
    });
  }
  function updateLineNumbers() {
    if (source.editor) {
      lineNumberCount = source.editor.lines;
      lineNumbersFor = source.value;
      return;
    }
    lineNumberCount = source.value.split('\n').length;
    lineNumbersFor = source.value;
    if (!lineNumbers || lineNumbers.offsetParent === null) return;
    /* 大文档逐键量行号会拖慢输入，交给下一帧；小文档直接同步，避免行号闪一下。 */
    if (lineNumberCount > 1500) scheduleGutterMeasure();
    else paintGutter();
  }
  if (window.ResizeObserver && source) {
    new ResizeObserver(function () { invalidateGutterWidth(); }).observe(source);
  }
  source.addEventListener('scroll', function () {
    syncGutterScroll();
    if (view === 'split') syncPreviewScroll('source');
  });
  document.getElementById('preview-pane').addEventListener('scroll', function () {
    if (view === 'split') syncPreviewScroll('preview');
  });
  let mappedScroll=null,syncScrollRaf=0,scrollRequest=null,scrollRevision=0;
  function syncPreviewScroll(from) {
    const pane=document.getElementById('preview-pane');
    const src=from==='source' ? source : pane;
    // Ignore the specific scroll we just wrote. A timer also discarded real
    // wheel and trackpad input for the next two or three frames.
    if(mappedScroll?.node===src && mappedScroll.seq===viewSeq){
      const own=Math.abs(src.scrollTop-mappedScroll.y)<1;
      mappedScroll=null;
      if(own)return;
    }
    scrollRevision++;
    scrollRequest={from,seq:viewSeq};
    if(syncScrollRaf)return;
    syncScrollRaf=requestAnimationFrame(function(){
      syncScrollRaf=0;
      const request=scrollRequest;
      scrollRequest=null;
      if(view==='split' && request.seq===viewSeq)applyPreviewScroll(request.from);
    });
  }
  function applyPreviewScroll(from) {
    const pane=document.getElementById('preview-pane');
    const src=from==='source' ? source : pane;
    const dst=from==='source' ? pane : source;
    const max=node=>node.scrollHeight-(node.editor?.scroll||node).clientHeight;
    const atEnd=src.scrollTop>1 && max(src)-src.scrollTop<2;
    if(!SF.previewIndex?.scroll(preview,source,from,current.md)) {
      const srcMax=max(src),dstMax=max(dst);
      if(srcMax>0 && dstMax>0)dst.scrollTop=src.scrollTop/srcMax*dstMax;
    }
    mappedScroll={node:dst,seq:viewSeq,y:dst.scrollTop};
    if(atEnd) {
      // The final section may replace its intrinsic size with its measured
      // height after scrolling. Follow it without stealing later input.
      const seq=viewSeq,revision=scrollRevision,edit=current.edit;
      let expected=dst.scrollTop,remaining=2;
      function settleEnd(){
        if (revision!==scrollRevision || seq!==viewSeq || current.edit!==edit ||
            Math.abs(dst.scrollTop-expected)>1 || max(src)-src.scrollTop>=2)return;
        if (max(dst)-dst.scrollTop>=2) {
          dst.scrollTop=dst.scrollHeight;
          expected=dst.scrollTop;
          mappedScroll={node:dst,seq,y:expected};
        }
        if (--remaining)requestAnimationFrame(settleEnd);
      }
      requestAnimationFrame(settleEnd);
    }
  }

  function updateCounts(knownWords) {
    if (!isEditable()) { wordEl.textContent = ''; return; }
    var words=Number.isSafeInteger(knownWords) ? knownWords : SF.countWords(view === 'wysiwyg' ? doc.textContent : source.value);
    if (view==='wysiwyg') current.readingWords=words;
    wordEl.textContent = '约 ' + words.toLocaleString() + ' 字';
    if (current.path) {
      var lines = view === 'wysiwyg' ? null : source.value.split('\n').length;
      footLeft.textContent = VIEW_LABEL[view] + ' · ' + SF.basename(current.path) +
        (lines ? ' · ' + lines + ' 行' : '');
    }
  }

  /* ---------- 选中内容字数（状态栏） ---------- */
  var selCountEl = document.getElementById('sel-count');
  var selCountRaf = 0;
  function updateSelectionCount() {
    if (!selCountEl) return;
    if (!isEditable()) { selCountEl.textContent = ''; return; }
    var text = '';
    var active = document.activeElement;
    if (view === 'wysiwyg') {
      if (active === doc || (active && doc.contains(active))) {
        var sel = window.getSelection();
        if (sel && sel.rangeCount && !sel.isCollapsed && doc.contains(sel.anchorNode)) {
          text = sel.toString();
        }
      }
    } else if (source.contains(active)) {
      var start = source.selectionStart;
      var end = source.selectionEnd;
      if (end > start) text = source.value.slice(start, end);
    }
    var count = text ? SF.countWords(text) : 0;
    selCountEl.textContent = count ? '选中 ' + count.toLocaleString() + ' 字' : '';
  }
  document.addEventListener('selectionchange', function () {
    if (selCountRaf) return;
    selCountRaf = requestAnimationFrame(function () {
      selCountRaf = 0;
      updateSelectionCount();
    });
  });

  /* ---------- 粘性章节标题（Sticky Scroll） ---------- */
  function invalidateStickyHeadings() {
    stickyHeadings = null;
    stickyPositions = null;
    /* 切换文档后标题链的「索引:层级」可能完全一致，清空签名才能强制重建面包屑。 */
    stickySig = '';
  }
  function invalidateStickyPositions() { stickyPositions = null; }
  function getStickyHeadings() {
    if (stickyHeadings) return stickyHeadings;
    const all=$$('h1,h2,h3',doc);
    const shown=all.length<64 ? all.filter(el=>!el.closest('.sf-collapsed > .sf-collapse-body')) : all;
    stickyHeadings=shown.map(function (el,index) {
      return {
        index: index,
        level: parseInt(el.tagName.charAt(1), 10),
        text: SF.outline.headingText(el)
          .replace(/\{no-term\}|\{无术语\}/g, '')
          .replace(/\s+/g, ' ')
          .trim(),
        el: el
      };
    });
    return stickyHeadings;
  }
  function hideStickyHead() {
    stickyHead.classList.add('hidden');
    stickyHead.setAttribute('aria-hidden', 'true');
    stickySig = '';
    stickyInner.classList.remove('is-compact');
    stickyInner.classList.remove('is-mini');
    syncStickyHeadHeight();
  }
  /* 药丸当前占位（含 2px 间隙）写进 CSS 变量，供表格表头吸附点让位：
     停靠态/并排视图的滚动根在窗格内，药丸贴 0，表头必须从药丸下沿开始吸附，
     否则表头会浮在正文中间、药丸又压着上一行。 */
  function syncStickyHeadHeight() {
    var h = 0;
    if (!stickyHead.classList.contains('hidden') && stickyInner.childNodes.length) {
      var rect = stickyInner.getBoundingClientRect();
      h = Math.ceil(rect.height) + 4;
    }
    if (h===stickyMeasured) return;
    stickyMeasured=h;
    if (h && h!==stickyReserve) {
      stickyReserve=h;
      syncJumpOffset();
    }
    var root = document.documentElement;
    if (!root) return;
    if (h) root.style.setProperty('--sticky-head-h', h + 'px');
    else root.style.removeProperty('--sticky-head-h');
  }
  /* 宽度/字号自适应：放不下时收紧字号、间距并隐藏 H1/H2 徽标，
     字符再多则交给 .sticky-text 的 ellipsis。 */
  function fitStickyHead() {
    stickyFitDirty = false;
    stickyInner.classList.remove('is-compact');
    stickyInner.classList.remove('is-mini');
    if (!stickyInner.childNodes.length || stickyHead.classList.contains('hidden')) return;
    var margin = 0;
    try { margin = parseFloat(window.getComputedStyle(stickyInner).marginLeft) || 0; } catch (e) { /* ignore */ }
    /* 可用宽度用布局像素：界面缩放越大，正文列越窄，阈值自动跟着收紧。 */
    var available = Math.max(0, stickyHead.clientWidth - margin * 2);
    if (available < 150) {
      stickyInner.classList.add('is-mini');
      return;
    }
    if (available < 300) {
      stickyInner.classList.add('is-compact');
      return;
    }
    if (stickyInner.scrollWidth > stickyInner.clientWidth + 1) {
      stickyInner.classList.add('is-compact');
      if (stickyInner.scrollWidth > stickyInner.clientWidth + 1) {
        stickyInner.classList.remove('is-compact');
        stickyInner.classList.add('is-mini');
      }
    }
  }
  function scheduleStickyFit() {
    if (!stickyFitDirty) return;
    if (stickyFitRaf) return;
    stickyFitRaf = requestAnimationFrame(function () {
      stickyFitRaf = 0;
      fitStickyHead();
      /* 收紧/极窄模式会改变药丸高度，表头吸附点要跟着重算。 */
      syncStickyHeadHeight();
    });
  }
  var stickyRefreshFrame=0;
  function scheduleStickyRefresh() {
    if (stickyRefreshFrame) return;
    stickyRefreshFrame=requestAnimationFrame(function(){
      stickyRefreshFrame=0;
      updateStickyHead();
    });
  }
  function updateStickyHead() {
    if (view !== 'wysiwyg' || !isEditable() || !doc.firstChild || scrollTop()<=1) { hideStickyHead(); return; }
    var headings = getStickyHeadings();
    if (!headings.length) { hideStickyHead(); return; }
    var offset = jumpOffset();
    var target = scrollTop() + offset + 4;
    var idx = -1;
    if (headings.length >= 64) {
      idx = SF.outline.headingAt(headings,target-scrollOriginY());
    } else {
      if (!stickyPositions || stickyPositions.length !== headings.length) {
        var originY = scrollOriginY();
        stickyPositions = headings.map(function (heading) {
          return heading.el.getBoundingClientRect().top + originY;
        });
      }
      var lo = 0, hi = stickyPositions.length - 1;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (stickyPositions[mid] <= target) { idx = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
    }
    if (idx < 0) { hideStickyHead(); return; }
    var chain = [headings[idx]];
    var want = headings[idx].level - 1;
    for (var j = idx - 1; j >= 0 && want >= 1; j--) {
      if (headings[j].level <= want) {
        chain.unshift(headings[j]);
        want = headings[j].level - 1;
      }
    }
    if (chain.length > 2) chain = chain.slice(-2);
    var sig = chain.map(function (h) { return h.index + ':' + h.level + ':' + h.text; }).join('|');
    if (sig===stickySig && !stickyFitDirty && !stickyHead.classList.contains('hidden')) return;
    if (sig !== stickySig) {
      stickySig = sig;
      stickyInner.innerHTML = '';
      chain.forEach(function (h, k) {
        if (k) {
          var sep = document.createElement('span');
          sep.className = 'sticky-sep';
          sep.textContent = '›';
          stickyInner.appendChild(sep);
        }
        var crumb = document.createElement('button');
        crumb.type = 'button';
        crumb.className = 'sticky-crumb';
        crumb.setAttribute('data-index', String(h.index));
        crumb.title = h.text || '（无标题）';
        var lvl = document.createElement('span');
        lvl.className = 'sticky-lvl';
        lvl.textContent = 'H' + h.level;
        var label = document.createElement('span');
        label.className = 'sticky-text';
        label.textContent = h.text || '（无标题）';
        crumb.appendChild(lvl);
        crumb.appendChild(label);
        stickyInner.appendChild(crumb);
      });
      stickyFitDirty = true;
    }
    stickyHead.classList.remove('hidden');
    stickyHead.removeAttribute('aria-hidden');
    scheduleStickyFit();
    syncStickyHeadHeight();
  }
  stickyInner.addEventListener('click', function (event) {
    var crumb = event.target.closest ? event.target.closest('.sticky-crumb') : null;
    if (!crumb) return;
    var heading = getStickyHeadings()[parseInt(crumb.getAttribute('data-index'), 10)];
    if (heading) scrollToElement(heading.el);
  });

  /* ---------- 代码文件编辑（Verilog / SystemVerilog / C / C++） ---------- */
  var codeWordMatch = '';
  var codeWordMatchPath = '';
  function clearCodeWordMatch() {
    codeWordMatch = '';
    codeWordMatchPath = '';
  }
  function clearCodeWordMarks() {
    var codeEl = codeHighlight.querySelector('code');
    if (!codeEl) return;
    var marks = codeEl.querySelectorAll('mark.code-word-match');
    for (var i = marks.length - 1; i >= 0; i -= 1) {
      var mark = marks[i];
      var parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    }
  }
  function applyCodeWordMarks(word) {
    clearCodeWordMarks();
    if (!word) return;
    var codeEl = codeHighlight.querySelector('code');
    if (!codeEl) return;
    var walker = document.createTreeWalker(codeEl, NodeFilter.SHOW_TEXT, null, false);
    var nodes = [];
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.indexOf(word) !== -1) nodes.push(node);
    }
    function isWordChar(ch) { return !!ch && /[A-Za-z0-9_$]/.test(ch); }
    for (var n = 0; n < nodes.length; n += 1) {
      var textNode = nodes[n];
      var text = textNode.nodeValue;
      var matches = [];
      var search = 0;
      while (true) {
        var idx = text.indexOf(word, search);
        if (idx < 0) break;
        var before = idx > 0 ? text.charAt(idx - 1) : '';
        var after = idx + word.length < text.length ? text.charAt(idx + word.length) : '';
        if (!isWordChar(before) && !isWordChar(after)) matches.push(idx);
        search = idx + word.length;
      }
      if (!matches.length || !textNode.parentNode) continue;
      var frag = document.createDocumentFragment();
      var last = 0;
      for (var k = 0; k < matches.length; k += 1) {
        var at = matches[k];
        if (at > last) frag.appendChild(document.createTextNode(text.slice(last, at)));
        var mark = document.createElement('mark');
        mark.className = 'code-word-match';
        mark.textContent = word;
        frag.appendChild(mark);
        last = at + word.length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      textNode.parentNode.replaceChild(frag, textNode);
    }
  }
  function selectedCodeWord() {
    if (current.kind !== 'code' || document.activeElement !== codeSource) return '';
    var start = codeSource.selectionStart;
    var end = codeSource.selectionEnd;
    if (start == null || end == null || start === end) return '';
    var word = String(codeSource.value || '').slice(start, end);
    return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(word) ? word : '';
  }
  function syncCodeWordMatch() {
    if (codeSource.editor) return;
    if (current.kind !== 'code') {
      clearCodeWordMatch();
      clearCodeWordMarks();
      return;
    }
    var word = selectedCodeWord();
    var path = current.path || '';
    if (word === codeWordMatch && (!word || path === codeWordMatchPath)) return;
    codeWordMatch = word;
    codeWordMatchPath = word ? path : '';
    applyCodeWordMarks(word);
  }
  function renderCodeHighlight() {
    if (current.kind !== 'code') return;
    if (codeSource.editor) {
      SF.slang?.schedule(current.path,codeSource.value);
      return;
    }
    var codeEl = codeHighlight.querySelector('code');
    if (!codeEl) {
      codeEl = document.createElement('code');
      codeHighlight.appendChild(codeEl);
    }
    codeEl.innerHTML = SF.highlightCode(codeSource.value, codeLangOf(current.path)) + '\n';
    if (codeWordMatch && codeWordMatchPath !== (current.path || '')) clearCodeWordMatch();
    if (codeWordMatch) applyCodeWordMarks(codeWordMatch);
    updateCodeLines();
    syncCodeScroll();
    if (SF.slang) SF.slang.schedule(current.path, codeSource.value);
  }
  function updateCodeLines() {
    if (codeSource.editor) return;
    var count = codeSource.value.split('\n').length;
    if (count !== codeLineCount) {
      var text = '';
      for (var i = 1; i <= count; i++) text += i + (i < count ? '\n' : '');
      codeLines.textContent = text;
      codeLineCount = count;
    }
    codeLines.scrollTop = codeSource.scrollTop;
  }
  function syncCodeScroll() {
    if (codeSource.editor) return;
    codeHighlight.scrollTop = codeSource.scrollTop;
    codeHighlight.scrollLeft = codeSource.scrollLeft;
  }
  function updateCodeCounts() {
    if (!isCodeDoc()) return;
    wordEl.textContent = (codeSource.editor?.lines ?? codeSource.value.split('\n').length) + ' 行';
  }
  var scheduleCodeHighlight = perfDebounce('codeHighlight', renderCodeHighlight, 60);

  codeSource.addEventListener('input', function (event) {
    if (!isCodeDoc() || (codeSource.editor && event.target!==codeSource)) return;
    current.md = codeSource.value;
    if (SF.slang?.isHdl(current.path)) SF.hdl?.changed?.(current.path);
    clearCodeWordMatch();
    markDirty();
    scheduleSave();
    if (codeSource.editor) SF.slang?.schedule(current.path,codeSource.value,event.detail?.from);
    else scheduleCodeHighlight();
    updateCodeCounts();
  });
  codeSource.addEventListener('select', syncCodeWordMatch);
  codeSource.addEventListener('mouseup', function () { setTimeout(syncCodeWordMatch, 0); });
  codeSource.addEventListener('keyup', function (event) {
    if (event.shiftKey || event.key === 'Shift') syncCodeWordMatch();
  });
  document.addEventListener('selectionchange', function () {
    if (document.activeElement === codeSource) syncCodeWordMatch();
  });
  codeSource.addEventListener('scroll', function () {
    if (!isCodeDoc() || codeSource.editor) return;
    codeLines.scrollTop = codeSource.scrollTop;
    syncCodeScroll();
  });
  codeSource.addEventListener('blur',saveOnEditorBlur);
  codeSource.addEventListener('keydown', function (event) {
    if (event.defaultPrevented || codeSource.editor || event.key !== 'Tab') return;
    event.preventDefault();
    var start = codeSource.selectionStart;
    var end = codeSource.selectionEnd;
    codeSource.setRangeText(SF.codeDesk?.style()?.unit || (SF.codeStyle?.makefile(current.path)?'\t':'    '), start, end, 'end');
    codeSource.dispatchEvent(new Event('input'));
  });

  /* ---------- open progress ---------- */
  var openProgressSeq = 0;
  let currentOpen=null;
  function clearOpen(reason='操作已切换'){
    const pending=currentOpen;
    currentOpen=null;
    pending?.job?.invalidate(reason);
  }
  function beginOpenProgress(path){
    const seq=++openProgressSeq;
    clearOpen();
    const request=currentOpen={seq,cancelled:false};
    request.job=SF.jobs?.start({title:'打开文档',stage:'读取',file:SF.basename(path),panel:'editor',
      owner:'editor.open',version:seq,retry:()=>openFile(path),
      cancel(reason){
        if(reason==='已取消'&&currentOpen===request){
          request.cancelled=true;currentOpen=null;
          if(openProgressSeq===seq)++openProgressSeq;
        }
      }});
    return seq;
  }
  function updateOpenProgress(seq,stage,committing=false){
    if(currentOpen?.seq===seq)currentOpen.job?.update({stage,cancellable:!committing});
  }
  function finishOpenProgress(seq,err){
    if(currentOpen?.seq!==seq)return;
    if(err)currentOpen.job?.fail(err);else currentOpen.job?.done();
    currentOpen=null;
  }

  /* ---------- editor scrollbar ---------- */
  var editorScrollRaf = 0;
  function scrollWindowTo(y) {
    /* 兼容保留的函数名（调用点较多）；实际滚动根由 scrollToY 决定 */
    scrollToY(y);
  }
  function syncEditorScrollbar() {
    if (!editorScrollbarEl || !editorScrollThumb) return;
    editorScrollbarEl.classList.remove('is-empty');
    var root = scrollRoot();
    var max = scrollMax();
    var trackH = editorScrollbarEl.clientHeight;
    if (!docLoaded || current.kind !== 'md' || view !== 'wysiwyg' || max <= 0 || trackH <= 0) {
      editorScrollbarEl.classList.add('is-empty');
      return;
    }
    var viewH = isScrollRootEl(root) ? window.innerHeight : root.clientHeight;
    var thumbH = Math.max(36, Math.round(trackH * viewH / root.scrollHeight));
    thumbH = Math.min(trackH, thumbH);
    var travel = Math.max(1, trackH - thumbH);
    var y = scrollTop();
    var top = (y / max) * travel;
    editorScrollThumb.style.height = thumbH + 'px';
    editorScrollThumb.style.transform = 'translateY(' + Math.max(0, Math.min(travel, top)) + 'px)';
    editorScrollbarEl.setAttribute('aria-valuenow', String(Math.round((y / max) * 100)));
  }
  function scheduleEditorScrollbar() {
    if (editorScrollRaf) return;
    editorScrollRaf = requestAnimationFrame(function () {
      editorScrollRaf = 0;
      /* 拖拽/连续拉伸中不测量：syncEditorScrollbar 要读 scrollHeight / clientHeight /
         scrollTop，在 337KB 正文上等于每帧一次强制同步布局；留给收尾统一算。 */
      if (resizeBusy()) { resizeDeferrer.request(); return; }
      syncEditorScrollbar();
    });
  }

  /* ---------- resize 热路径降载调度（sash 拖拽 / 窗口连续拉伸） ----------
     dock.js 拉分隔条时给 body 加 .sash-dragging（松手移除），本文件在窗口连续
     resize 时加 .window-resizing（120ms 空闲移除）。这两个阶段里 ResizeObserver 与
     scroll 事件每帧都会来，而 syncJumpOffset / updateStickyHead / outline.updateActive /
     滚动条测量都要读 getBoundingClientRect / scrollHeight —— 在 337KB 正文
     （99 图 / 141 表）上等于每帧一次强制同步布局，这是拉面板卡顿的主因。
     统一收口到一个 deferrer：
       - 拖拽中 request() 只置 dirty + rAF 合帧，不执行重活（rAF 回调检测到忙时
         只挂一个 120ms 空闲兜底，防 pointerup 丢失）；
       - 拖拽结束（dock.js 广播 sf:sash-drag-end）或空闲后跑一次全量收尾；
       - rAF / 计时器 / 收尾函数都可注入，tools/test-resize-perf.js 用假函数计数。
     读写顺序：先让 updateStickyHead / outline.updateActive 读布局，再写
     --sf-jump-offset，最后把滚动条测量排到下一帧，避免「写样式后立刻读布局」。 */
  var resizeCatchUps = 0;
  function createResizeDeferrer(options) {
    var opts = options || {};
    var isBusy = opts.isBusy || function () { return false; };
    var run = opts.run || function () {};
    var raf = opts.requestFrame || function (fn) { return window.requestAnimationFrame(fn); };
    var setT = opts.setTimeout || function (fn, ms) { return window.setTimeout(fn, ms); };
    var clearT = opts.clearTimeout || function (id) { window.clearTimeout(id); };
    var idleMs = opts.idleMs || 120;
    var dirty = false;
    var frame = 0;
    var idle = 0;

    function armIdle() {
      if (idle) return;
      idle = setT(function () {
        idle = 0;
        if (isBusy()) { armIdle(); return; }
        fire();
      }, idleMs);
    }
    function fire() {
      if (idle) { clearT(idle); idle = 0; }
      if (!dirty) return;
      dirty = false;
      run();
    }
    function request() {
      dirty = true;
      if (frame) return;
      frame = raf(function () {
        frame = 0;
        if (isBusy()) { armIdle(); return; }
        fire();
      });
    }
    function flushNow() {
      if (isBusy()) { request(); return; }
      fire();
    }
    return {
      request: request,
      flushNow: flushNow,
      isDirty: function () { return dirty; },
      pending: function () { return !!(frame || idle); }
    };
  }

  /* 拖拽/连续拉伸中：dock.js 的 .sash-dragging + 本文件的 .window-resizing */
  function resizeBusy() {
    var body = document.body;
    if (!body || !body.classList) return false;
    return body.classList.contains('sash-dragging') ||
      body.classList.contains('window-resizing');
  }

  /* 结束后的一次性收尾（原先 ResizeObserver rAF 回调里的全套重活） */
  function runResizeCatchUp() {
    resizeCatchUps += 1;
    invalidateStickyPositions();
    stickyFitDirty = true;
    if (view === 'wysiwyg') {
      updateStickyHead();
      outline.updateActive();
    }
    syncJumpOffset();
    scheduleEditorScrollbar();
  }

  var resizeDeferrer = createResizeDeferrer({
    isBusy: resizeBusy,
    run: runResizeCatchUp
  });

  // Freeze the editor viewport, including its scrollbars and layout observers.
  // Keeping the original box avoids restyling thousands of article children
  // and also covers source, split, PDF and other non-Markdown editors.
  var sashViewport = null;
  function beginSashFreeze() {
    if (sashViewport) return;
    const pane = document.querySelector('#dock-root .dock-host-editor > .dock-pane-body');
    if (!pane) return;
    const rect=pane.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    sashViewport={pane,width:pane.style.width,height:pane.style.height};
    pane.style.width=rect.width+'px';
    pane.style.height=rect.height+'px';
  }
  function endSashFreeze() {
    if (!sashViewport) return;
    const {pane,width,height}=sashViewport;
    sashViewport=null;
    pane.style.width=width;
    pane.style.height=height;
    resizeDeferrer.flushNow();
  }
  document.addEventListener('sf:sash-drag-start', beginSashFreeze);
  document.addEventListener('sf:sash-drag-end', endSashFreeze);

  var windowResizeTimer = 0;
  /* 窗口连续拉伸（非 sash）：打 .window-resizing 标记，让 deferrer 把重活压到拉伸
     结束后的 120ms。这里只切 class、不做布局读写；阴影/过渡降载由 CSS 侧按这个类负责。 */
  function noteWindowResize() {
    var body = document.body;
    if (body && body.classList) body.classList.add('window-resizing');
    if (windowResizeTimer) window.clearTimeout(windowResizeTimer);
    windowResizeTimer = window.setTimeout(function () {
      windowResizeTimer = 0;
      if (body && body.classList) body.classList.remove('window-resizing');
      resizeDeferrer.request();
    }, 120);
  }
  /* 划词不再临时改 content-visibility（v1.32.3）：
     切 visible 会让占位高度变真实高度、松开再变回，表格/图片随之上下来回位移；
     scrollTop 补偿只能稳住视口，稳不住元素在文档流里的绝对位置（用户看到“表格动了又恢复”）。
     现在选择过程完全不改布局/滚动；content-visibility:auto 的离屏降载保持原样。 */
  function bindEditorScrollbar() {
    if (!editorScrollbarEl || !editorScrollThumb || editorScrollbarEl.getAttribute('data-bound')) return;
    editorScrollbarEl.setAttribute('data-bound', '1');
    var dragging = false, startY = 0, startScroll = 0;
    function metrics() {
      var max = scrollMax();
      var trackH = editorScrollbarEl.clientHeight;
      var thumbH = editorScrollThumb.offsetHeight;
      return { max: max, travel: Math.max(1, trackH - thumbH) };
    }
    editorScrollThumb.addEventListener('pointerdown', function (event) {
      event.preventDefault();
      event.stopPropagation();
      dragging = true;
      startY = event.clientY;
      startScroll = scrollTop();
      try { editorScrollThumb.setPointerCapture(event.pointerId); } catch (e) {}
    });
    editorScrollThumb.addEventListener('pointermove', function (event) {
      if (!dragging) return;
      var m = metrics();
      if (m.max <= 0) return;
      scrollWindowTo(startScroll + ((event.clientY - startY) / m.travel) * m.max);
    }, { passive: true });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) {
      editorScrollThumb.addEventListener(type,()=>{dragging=false;},{passive:true});
    }
    editorScrollbarEl.addEventListener('pointerdown', function (event) {
      if (event.target === editorScrollThumb) return;
      var rect = editorScrollbarEl.getBoundingClientRect();
      var m = metrics();
      if (m.max <= 0) return;
      var target = Math.max(0, Math.min(m.travel, event.clientY - rect.top - editorScrollThumb.offsetHeight / 2));
      scrollWindowTo((target / m.travel) * m.max);
    });
    editorScrollbarEl.addEventListener('wheel', function (event) {
      event.preventDefault();
      scrollWindowTo(scrollTop() + event.deltaY);
    }, { passive: false });
  }

  /* ---------- editor context targets ---------- */
  function editorNodeFromTarget(target) {
    if (!target || !target.closest) return null;
    var el = target.closest('a.sf-anchor.sf-static');
    if (el) return { id: 'anchor:' + (el.getAttribute('data-anchor-id') || el.id), el: el };
    var mark = target.closest('mark.annot-note[data-annot-id]');
    if (mark) return { id: 'note:' + mark.getAttribute('data-annot-id'), el: mark };
    return null;
  }


  /* ---------- context menu ---------- */
  var ctxMenuEl = document.getElementById('context-menu');
  var ctxMenuBound = false;
  function ctxItem(label, action, opts) {
    opts = opts || {};
    return {
      label: label,
      action: action,
      icon: opts.icon || '',
      glyph: opts.glyph || '',
      checked: opts.checked,
      hint: opts.hint || '',
      disabled: !!opts.disabled || !!(action?.control && document.getElementById(action.control)?.disabled),
      danger: !!opts.danger,
      children: opts.children || null,
      id: opts.id || '',
      when: typeof opts.when === 'function' ? opts.when : null,
      rank: opts.rank == null ? 1 : opts.rank,
      keep: !!opts.keep
    };
  }
  function ctxGroup(title, items) {
    return { title: title || '', items: (items || []).filter(function (item) { return !!item; }) };
  }
  /* 把整组标记为“更多操作”里的次要项（rank=2）。 */
  function ctxSecondary(group) {
    if (group && group.items) {
      group.items.forEach(function (item) { if (item) item.rank = 2; });
    }
    return group;
  }
  /* 给一组条目统一加 when 条件（条目自身已有 when 时不覆盖）。 */
  function ctxOnlyWhen(items, predicate) {
    (items || []).forEach(function (item) {
      if (item && !item.when) item.when = predicate;
    });
    return items;
  }
  /* 空白面板右键时，面板级操作就是主操作（item 行右键时才降到“更多”）。 */
  function ctxPromote(group) {
    if (group && group.items) {
      group.items.forEach(function (item) { if (item) item.rank = 1; });
    }
    return group;
  }
  function ctxFileKind(path) {
    var p = String(path || '').toLowerCase();
    if (/\.(md|markdown|mdown)$/.test(p)) return 'md';
    if (/\.txt$/.test(p)) return 'text';
    if (/\.cir$/.test(p)) return 'cir';
    if (/\.(drawio|dio)$/.test(p)) return 'drawio';
    if (/\.pdf$/.test(p)) return 'pdf';
    if (/\.html?$/.test(p)) return 'html';
    if (/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(p)) return 'image';
    return 'other';
  }
  function ctxCollectContext(target) {
    var ctx = {
      target: target || null,
      zone: '',
      path: '',
      isDir: false,
      fileKind: 'other',
      tab: null,
      tabActive: false,
      tabDirty: false,
      docLoaded: !!docLoaded,
      editable: false,
      view: view || '',
      inLink: false,
      inCode: false,
      inTable: false,
      inCaption: false,
      inCite: false,
      editorNode: null,
      panel: '',
      panelItem: '',
      node: null,
      edge: null,
      hasSelection: false,
      selectionText: '',
      hasWorkspace: !!(api && api.available)
    };
    try { ctx.editable = !!isEditable(); } catch (e) { ctx.editable = false; }
    if (current && current.path) {
      ctx.path = current.path;
      ctx.fileKind = current.kind === 'md' ? ctxFileKind(current.path) : (current.kind || ctxFileKind(current.path));
      if (ctx.fileKind === 'image' || ctx.fileKind === 'pdf') { /* 保持媒体类型 */ }
    }
    if (!target || !target.closest) return ctx;
    try {
      var sel = window.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed && sel.toString()) {
        ctx.hasSelection = true;
        ctx.selectionText = sel.toString();
      }
    } catch (e) {}
    var row = target.closest('#file-tree .tree-row');
    if (row) {
      ctx.path = row.getAttribute('data-path') || '';
      ctx.isDir = row.getAttribute('data-dir') === '1';
      ctx.fileKind = ctx.isDir ? 'dir' : ctxFileKind(ctx.path);
      ctx.tab = findTab(ctx.path);
      ctx.tabActive = !!(ctx.tab && ctx.path === current.path);
      ctx.tabDirty = !!(ctx.tab && ctx.tab.dirty);
    }
    var tabEl = target.closest('#tabs .tab,.desk-mirror .tab,[data-desk-file]');
    if (tabEl) {
      ctx.path = tabEl.getAttribute('data-path') || '';
      ctx.fileKind = ctxFileKind(ctx.path);
      ctx.tab = findTab(ctx.path);
      ctx.tabActive = ctx.path === current.path;
      ctx.tabDirty = !!(ctx.tab && ctx.tab.dirty);
    }
    ctx.inCite = !!target.closest('#doc .sf-pandoc-cite');
    ctx.inLink = !!target.closest('#doc a[href]');
    ctx.inCode = !!target.closest('#doc pre, #doc code');
    ctx.inTable = !!target.closest('#doc table');
    ctx.inCaption = !!target.closest('#doc figure');
    try { ctx.editorNode = editorNodeFromTarget(target) || null; } catch (e) { ctx.editorNode = null; }
    ctx.panel=ctxPanelName(target)||target.closest('.dock-pane')?.dataset.panelId||'';
    if (ctx.panel === 'outline') ctx.panelItem = target.closest('#toc [data-index]') ? 'heading' : '';
    else if (ctx.panel === 'figures') ctx.panelItem = target.closest('#fig-list .fig-item') ? 'figure' : '';
    else if (ctx.panel === 'annot') ctx.panelItem = target.closest('#annot-list .annot-item') ? 'annotation' : '';
    else if (ctx.panel === 'terms') ctx.panelItem = target.closest('#term-list .term-item') ? 'term' : '';
    else if (ctx.panel === 'registers') {
      if (target.closest('#reg-tree .reg-group-head')) ctx.panelItem = 'group';
      else if (target.closest('#reg-tree .reg-table-item')) ctx.panelItem = 'table';
    } else if (ctx.panel === 'annex') {
      if (target.closest('#annex-list .annex-sub')) ctx.panelItem = 'annex-sub';
      else if (target.closest('#annex-list .annex-item')) ctx.panelItem = 'annex';
    } else if (ctx.panel === 'refs') {
      if (target.closest('#ref-list .ref-usage-row')) ctx.panelItem = 'usage';
      else if (target.closest('#ref-list .ref-current-item')) ctx.panelItem = 'current';
      else if (target.closest('#ref-list .ref-item[data-ref-id]')) ctx.panelItem = 'item';
    }
    return ctx;
  }
  function ctxShorten(text, max) {
    var value = String(text || '').replace(/\s+/g, ' ').trim();
    return value.length > max ? value.slice(0, max - 1) + '…' : value;
  }
  function copyText(text,message,onCopied,owner) {
    const doc=owner||SF.surfaces?.here()||globalThis.document;
    const clipboard=doc.defaultView?.navigator?.clipboard;
    function complete(){
      if (!onCopied || onCopied()!==false) SF.toast(message || '已复制');
    }
    var value = String(text == null ? '' : text);
    if (!value) { SF.toast('没有可复制的内容'); return; }
    function fallback() {
      var previous = doc.activeElement;
      var area = doc.createElement('textarea');
      area.value = value;
      area.setAttribute('aria-hidden', 'true');
      area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      // Only the top modal is interactive. A clipboard fallback outside
      // it cannot acquire a selection when an editor tool is open.
      (doc.activeElement?.closest?.('dialog[open]')||doc.body).appendChild(area);
      area.select();
      var ok = false;
      try { ok = doc.execCommand('copy'); } catch (e) {}
      area.remove();
      if (previous && previous.focus) { try { previous.focus(); } catch (e2) {} }
      if (ok) complete();else SF.toast('复制失败');
    }
    if (clipboard?.writeText) {
      clipboard.writeText(value).then(complete,fallback);
    } else {
      fallback();
    }
  }
  function documentTicket() {
    var owner=current,path=owner.path,edit=owner.edit,mode=view,root=workspace.getRoot();
    return function(){
      return owner===current && owner.path===path && owner.edit===edit && mode===view &&
        !workspaceChanging && workspace.getRoot()===root;
    };
  }
  function inputTicket(el,selection) {
    var original=el.value, binding=el.editor?.binding, valid=documentTicket();
    return function(){
      return valid() && el.isConnected && !el.readOnly && !el.disabled && !el.closest('[inert]') &&
        original===el.value && binding===el.editor?.binding &&
        (!selection || (el.selectionStart===selection.start && el.selectionEnd===selection.end &&
          selection.text===el.value.slice(selection.start,selection.end)));
    };
  }
  function ctxReadClipboard(callback,allowEmpty) {
    if (!navigator.clipboard?.readText) { SF.toast('无法读取剪贴板');return; }
    var valid=documentTicket();
    navigator.clipboard.readText().then(function (text) {
      if (!valid()) {
        SF.toast('目标已更改，已取消粘贴');
        return;
      }
      if (text || allowEmpty) return callback(text || '');
    },function(){ SF.toast('无法读取剪贴板'); })
      .catch(function(){ SF.toast('无法粘贴到当前目标'); });
  }
  function ctxInputSelection(el) {
    if (!el || typeof el.selectionStart !== 'number' || typeof el.selectionEnd !== 'number') return null;
    return {
      start: el.selectionStart,
      end: el.selectionEnd,
      text: el.value.slice(el.selectionStart, el.selectionEnd)
    };
  }
  function replaceInputText(el, selection, text) {
    el.focus();
    var start=selection ? selection.start : el.value.length;
    var end=selection ? selection.end : start;
    if (typeof el.setRangeText==='function') el.setRangeText(text,start,end,'end');
    else el.value=el.value.slice(0,start)+text+el.value.slice(end);
    el.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function ctxPasteInput(el,selection) {
    var valid=inputTicket(el,selection);
    ctxReadClipboard(function(text) {
      if (!valid()) { SF.toast('输入位置已改变，已取消粘贴');return; }
      replaceInputText(el,selection,text);
    });
  }
  function ctxCutInput(el,selection) {
    if (!selection || selection.end<=selection.start) return;
    var valid=inputTicket(el,selection);
    if (!valid()) return;
    copyText(selection.text,'已剪切',function(){
      if (!valid()) { SF.toast('选区已变，仅复制了原内容');return false; }
      replaceInputText(el,selection,'');
      return true;
    });
  }
  function ctxInputContextGroups(target) {
    var tag = target.tagName;
    if (tag === 'SELECT' || /^(checkbox|radio|range|color|file)$/.test(target.type || '')) {
      return ctxAppContextGroups();
    }
    var selection = ctxInputSelection(target);
    var hasSelection = !!(selection && selection.end > selection.start);
    var privateField = target.type==='password';
    var hasText = !privateField && !!(selection?.text || target.value);
    var editable = !target.disabled && !target.readOnly;
    return [
      ctxGroup('编辑', [
      ctxItem('剪切', function () { ctxCutInput(target, selection); }, { id:'input.cut',hint:'Ctrl+X',disabled:!editable,when:()=>hasSelection&&!privateField }),
      ctxItem('复制', function () { copyText(hasSelection ? selection.text : target.value); }, { id:'input.copy',hint:'Ctrl+C',when:()=>hasText }),
      ctxItem('粘贴', function () { ctxPasteInput(target, selection); }, { id:'input.paste',hint:'Ctrl+V',disabled:!editable }),
      ctxItem('全选', function () { target.focus(); target.select?.(); }, { id:'input.select-all',hint:'Ctrl+A',disabled:target.disabled||!target.value })
      ])
    ];
  }

  function ctxAppContextGroups() {
    return [
      ctxGroup('工作区', [
        ctxItem('打开文件夹…', chooseFolder, { id: 'app.open-folder', icon: '▤' }),
        ctxItem('新建文档…', newFile, { id: 'app.new-doc', icon: '+' }),
        ctxItem('刷新文件树', function () { workspace.refresh(); }, { id: 'app.refresh', icon: '⟳', rank: 2 })
      ]),
      ctxSecondary(ctxGroup('视图', [
        ctxItem('定位文件面板', function () { revealPanel('files'); }, { id: 'app.reveal-files', icon: '▤' }),
        ctxItem('定位编辑区', revealEditor, { id: 'app.reveal-editor', icon: '▣' }),
        canSwitchMarkdownView() && ctxItem('切换源码/渲染', toggleEditRender, { id: 'app.toggle-view', icon: '⇄' })
      ])),
      ctxGroup('应用', [
        ctxItem('设置…', openSettings, { id: 'app.settings', icon: '⚙' }),
        ctxItem('帮助与关于…', openHelp, { id: 'app.help', icon: '?', rank: 2 }),
        ctxItem('导出 HTML…', exportHtml, { id: 'app.export', icon: '⇩', rank: 2, disabled: !current.path })
      ])
    ];
  }

  function ctxTabContextGroups(element) {
    const path=element.dataset.path,tab=findTab(path),mode=deskMode();
    if(!tab)return [];
    const here=()=>findTab(path)===tab&&mode===deskMode()&&owners(tab).has(mode)&&!workspaceChanging;
    const action=fn=>()=>here()?fn():SF.toast('文件视图已关闭或切换');
    const active=path===current.path&&panelVisible('editor');
    const local=!tab.temp&&!tab.remote;
    const siblings=visibleTabs().filter(t=>mode!=='content'||t.kind===tab.kind);
    const others=siblings.filter(t=>t!==tab).map(t=>t.path);
    const right=siblings.slice(siblings.indexOf(tab)+1).map(t=>t.path);
    return [
      ctxGroup(tab.title||SF.basename(path),[
        !active&&ctxItem('切换到此标签',action(()=>activateTab(path)),{id:'tab.activate',glyph:'edit'}),
        SF.rtlInstance?.isRtl(path)&&ctxItem('生成 RTL 例化…',action(()=>SF.rtlInstance.open(path)),{id:'tab.rtl-instance',glyph:'code'}),
        tab.preview&&ctxItem('保留标签',action(()=>retainTab(path)),{id:'tab.retain',glyph:'pin'}),
        ['md','code'].includes(tab.kind)&&ctxItem('保存',action(async()=>{
          if(current.path!==path&&await activateTab(path)===false)return;
          if(here()&&current.path===path)return saveNow(true);
        }),{id:'tab.save',glyph:'save',disabled:!tab.temp&&!tab.dirty&&!(path===current.path&&dirty)}),
        mode==='content'&&SF.deskPair?.canCompare(path)&&ctxItem('与另一文档并排查看',action(()=>SF.deskPair.document(path)),{id:'tab.beside',glyph:'split'}),
        local&&SF.sessionStore.relative(workspace.getRoot(),path)&&ctxItem('在文件树中显示',action(()=>{
          SF.dock.revealPanel('files');if(mode==='content')SF.deskNav?.select('files');return workspace.reveal(path);
        }),{id:'tab.reveal',glyph:'files'}),
        !tab.temp&&ctxItem('复制路径',action(()=>copyText(tab.remote?.path||path)),{id:'tab.copy-path',glyph:'copy'})
      ]),
      ctxGroup('标签',[
        ctxItem('关闭标签',action(()=>closeTab(path)),{id:'tab.close',glyph:'close'}),
        others.length>0&&ctxItem(mode==='content'?'关闭同组其他标签':'关闭其他标签',action(()=>closeFileViews(others)),{id:'tab.close-others'}),
        right.length>0&&ctxItem(mode==='content'?'关闭同组右侧标签':'关闭右侧标签',action(()=>closeFileViews(right)),{id:'tab.close-right'}),
        siblings.length>1&&ctxItem(mode==='content'?'关闭此组':'关闭全部标签',action(()=>closeFileViews(siblings.map(t=>t.path))),{id:'tab.close-all'})
      ])
    ];
  }
  function ctxTabbarContextGroups() {
    return [
      ctxGroup('标签栏', [
        ctxItem('打开文件夹…', chooseFolder, { id: 'tabbar.open-folder', icon: '▤' }),
        ctxItem('新建文档…', newFile, { id: 'tabbar.new-doc', icon: '+' }),
        ctxItem('关闭全部标签', closeAllTabs, { id: 'tabbar.close-all', icon: '×', rank: 2 })
      ])
    ];
  }

  function isPathUnder(child, parent, isDir) {
    if (!child || !parent) return false;
    /* Windows paths are case-insensitive; tab paths may differ from the
       file-tree path in drive-letter casing. */
    var c = String(child).replace(/\\/g,'/').toLowerCase();
    var p = String(parent).replace(/\\/g,'/').toLowerCase();
    return c===p || (isDir && c.startsWith(p+'/'));
  }
  function retargetTabPaths(oldPath,newPath,isDir) {
    const matches=path=>isPathUnder(path,oldPath,isDir);
    const move=path=>matches(path) ? newPath+path.slice(oldPath.length) : path;
    const oldBase=SF.basename(oldPath), newBase=SF.basename(newPath);
    let reopen=null;
    for (const tab of tabs) {
      if (tab.temp || tab.remote || !matches(tab.path)) continue;
      if(tab.kind==='html'){SF.viewerPersist?.drop(tab);tab.htmlState=null;}
      if (tab.kind==='pdf') {
        tab.pdfState=tab.viewerLayer?.__viewer?.snapshot?.() || tab.pdfState;
        SF.viewerPersist?.drop(tab);
      }
      releaseTabDom(tab);
      const active=tab.path===current.path;
      tab.path=move(tab.path);
      if (!isDir) {
        if (!tab.title || tab.title===oldBase || tab.kind!=='md') tab.title=newBase;
        if (tab.fileName) tab.fileName=newBase;
        const kind=kindOf(tab.path);
        // Only recreate the content when the actual editor type changed.
        if (kind!==tab.kind) {
          tab.kind=kind;
          tab.title=newBase;
          tab.suspended=true;
          if(active)reopen=tab;
        }
      }
    }
    for (const entry of navHistory) {
      if (matches(entry.path) && !isDir && entry.title===oldBase) entry.title=newBase;
      entry.path=move(entry.path);
    }
    if (lastNavPosition) lastNavPosition.path=move(lastNavPosition.path);
    for (const entry of appUndoStack) {
      entry.path=move(entry.path);
      for (const op of entry.fileOps||[]) {op.from=move(op.from);op.to=move(op.to);}
    }
    SF.sessions?.changedPath(oldPath,newPath);
    SF.collab?.moved?.(oldPath,newPath,isDir);
    if (!current.temp && !current.remote && matches(current.path)) {
      current.path=move(current.path);
      current.dir=SF.dirname(current.path);
      const tab=findTab(current.path);
      current.title=tab?.title||SF.basename(current.path);
      if(current.fileName)current.fileName=SF.basename(current.path);
      if(current.docMeta) current.docMeta.path=SF.collab?.relative?.(current.path);
      docTitle.textContent=current.title;
      setCurrentDocTitle();
      docPath.textContent=displayPath(current.path);
      docPath.title=cleanPath(current.path);
      SF.sessions?.opened(tab);
      syncFindScope();
      if (!reopen) {
        const base=SF.basename(current.path);
        if (current.kind==='pdf'||current.kind==='image'||current.kind==='html') renderViewer(tab);
        if (current.kind==='drawio') footLeft.textContent='drawio · '+base;
        if (current.kind==='circuit') footLeft.textContent='电路 · '+base;
        if (current.kind==='code') {
          footLeft.textContent=codeLabelOf(current.path)+' · '+base;
          codeSource.editor?.bind(tab,codeSource.value,codeLangOf(current.path));
        SF.codeDesk?.bind();
          renderCodeHighlight();
        }
        if (current.kind==='md') {
          rewriteImages(doc);
          rewriteImages(preview);
          scheduleNodeGraph(0,true);
        }
      }
    }
    updateNavHistoryUI();
    renderTabs();
    SF.hdl?.moved?.(oldPath,newPath,isDir);
    SF.workspaceIndex?.invalidate(oldPath);
    SF.workspaceSearch?.refresh?.();
    return reopen;
  }
  async function removeTabsUnder(path, isDir) {
    SF.sessions?.changedPath(path,'');
    var focusIndex = tabIndex(current.path);
    var currentRemoved = isPathUnder(current.path, path, isDir);
    tabs = tabs.filter(function (tab) {
      if (!isPathUnder(tab.path, path, isDir)) return true;
      if (SF.viewerPersist) SF.viewerPersist.drop(tab);
      if (tab.blobUrl) { try { URL.revokeObjectURL(tab.blobUrl); } catch (e) {} tab.blobUrl = ''; }
      return false;
    });
    if (currentRemoved) {
      current = { path: '', dir: '', title: '', md: '', savedMd: '', kind: 'md' };
      dirty = false;
      if (visibleTabs().length) await showTab(visibleTabs()[Math.min(Math.max(focusIndex, 0), visibleTabs().length - 1)]);
      else {
        resetDocUI();
        viewChrome();
        renderTabs();
      }
    } else {
      renderTabs();
    }
  }
  async function renameWorkspaceEntry(path,isDir) {
    if (!api.available) { SF.toast('请通过桌面端重命名');return false; }
    if (workspaceChanging || workspaceTask || appUndoBusy) return false;
    if (SF.fileImport?.pending()) {SF.toast('正在导入文件，请等写入完成或点击取消。');return false;}
    const input=window.prompt(isDir?'重命名文件夹':'重命名文件',SF.basename(path));
    if(input==null)return false;
    const name=String(input).trim();
    if(!name || name===SF.basename(path))return false;
    if(/[\\/]/.test(name) || name==='.' || name==='..') {SF.toast('名称中不能包含路径');return false;}
    const owner=current, old=owner.path, affected=isPathUnder(old,path,isDir);
    const next=path.slice(0,path.length-SF.basename(path).length)+name;
    const surface=document.getElementById('dock-root') || document.getElementById('workspace');
    const initial=surface?.inert;
    let drafts,editor,newPath,reopen,labelMove,resumeLabels,notice='';
    workspaceChanging=true;
    ++tabScopeSeq;
    ++openProgressSeq;
    clearOpen();
    if(surface)surface.inert=true;
    try {
      if (affected && !await flushProjectFiles()) return false;
      if (SF.collab?.prepareMove && !await SF.collab.prepareMove(path,isDir))
        throw Error('标注还有未保存的修改');
      if (affected && (owner.kind==='drawio'||owner.kind==='circuit')) {
        const controller=owner.kind==='drawio'?SF.drawio:SF.circuitLab;
        editor=controller?.beginMove?.(old);
        if (!editor) throw Error('请等编辑器载入和保存完成后再试');
      }
      drafts=await SF.localDrafts?.prepareMove?.(path,next,isDir);
      if (isDir || /\.pdf$/i.test(path) || /\.pdf$/i.test(name)) {
        if (affected && owner.kind==='pdf') resumeLabels=SF.schematicOutline?.suspendForMove?.();
        labelMove=await SF.schematicStore.prepareMove(path,next,isDir);
      }
      if (current!==owner || owner.path!==old || (affected && dirty)) throw Error('文档已变化，请保存后重试');
      newPath=await api.renamePath(path,name,true);
      // The viewer can reopen in retargetTabPaths. Commit its lookup key
      // before it can start a new scan or search under the new filename.
      if (labelMove) {
        try {await labelMove(true);}
        catch (_) {notice='。校对已预留，索引迁移未完成，可能需要重新识别';}
        labelMove=null;
      }
      if (editor) { editor(newPath+old.slice(path.length));editor=null; }
      workspaceChanging=false;
      reopen=retargetTabPaths(path,newPath,isDir);
    } catch(error) {
      SF.toast((newPath?'文件已改名，刷新失败：':'重命名失败：')+String(error.message||error));
      return false;
    } finally {
      if (editor)editor();
      if (labelMove) try {await labelMove(false);} catch(_){SF.toast('校对副本清理失败，原始记录仍在');}
      if (resumeLabels && !newPath) resumeLabels();
      if (drafts) try {await drafts(!!newPath);} catch(_){SF.toast('未能清理旧草稿，已保留恢复副本');}
      workspaceChanging=false;
      if(surface)surface.inert=initial;
    }
    try {
      if (reopen) await showTab(reopen);
      await workspace.refresh();
      workspace.reveal(newPath);
      SF.toast('已重命名为 '+SF.basename(newPath)+notice);
    } catch(error) {SF.toast('文件已改名，请刷新工作区。'+String(error.message||error));}
    return true;
  }
  /* 删除文件/文件夹用原生对话框确认：WebView2 里 window.confirm 可能被静默放行，
     原生 dialog 能保证用户真的看到确认按钮。 */
  async function confirmDangerAction(message, title) {
    try {
      var dlg = window.__TAURI__ && window.__TAURI__.dialog;
      if (dlg && typeof dlg.confirm === 'function') {
        return await dlg.confirm(message, { title: title || '确认删除', kind: 'warning' });
      }
    } catch (e) { /* 权限/插件不可用时不要静默放行 */ }
    if (window.__TAURI__) {
      if (SF.toast) SF.toast('删除确认对话框不可用，已取消删除');
      return false;
    }
    return window.confirm(message);
  }
  async function deleteWorkspaceEntry(path, isDir) {
    if (!api.available) { SF.toast('请通过桌面端删除'); return; }
    var label = isDir ? '文件夹「' + SF.basename(path) + '」及其全部内容' : '文件「' + SF.basename(path) + '」';
    if (!(await confirmDangerAction('确定删除' + label + '？此操作不可撤销，未保存的修改将丢失。'))) return;
    try {
      await api.deletePath(path);
      await removeTabsUnder(path, isDir);
      await workspace.refresh();
      SF.toast('已删除 ' + SF.basename(path));
    } catch (err) {
      SF.toast('删除失败：' + (err && err.message ? err.message : err));
    }
  }
  function ctxFileItemGroup(target) {
    var row = target.closest('#file-tree .tree-row');
    if (!row) return null;
    var path = row.getAttribute('data-path') || '';
    if (!path) return null;
    var isDir = row.getAttribute('data-dir') === '1';
    var tab = findTab(path);
    var items = [];
    function add(label, action, opts) { items.push(ctxItem(label, action, opts)); }
    if (isDir) {
      add('新建文档…', function () { newFile(path); }, { id: 'file.new-doc', icon: '+' });
      add('在此新建电路…', function () { newCircuit(path); }, { id: 'file.new-circuit', icon: '▣' });
      add('在此新建 drawio…', function () { newDrawio(path); }, { id: 'file.new-drawio', icon: '◇' });
      add('设为当前目录', function () { workspace.setActive(path); }, { id: 'file.set-active', icon: '⌖' });
      add('重命名…', function () { renameWorkspaceEntry(path, true); }, { id: 'file.rename', icon: '✎', rank: 2 });
      add('删除…', function () { deleteWorkspaceEntry(path, true); }, { id: 'file.delete', icon: '⌫', rank: 2, danger: true });
      add('复制路径', function () { copyText(path); }, { id: 'file.copy-path', icon: '⧉', rank: 2 });
      return ctxGroup('文件夹', items);
    }
    var kind = ctxFileKind(path);
    if (kind === 'cir') {
      add('打开电路仿真', function () { openFile(path); }, { id: 'file.open-circuit', icon: '▶' });
      add('插入电路图', function () { insertCircuitCard(path); }, { id: 'file.insert-circuit', icon: '▣' });
      add('在文件树中显示', function () { workspace.reveal(path); }, { id: 'file.reveal', icon: '⌖' });
      add('复制路径', function () { copyText(path); }, { id: 'file.copy-path', icon: '⧉', rank: 2 });
      add('重命名…', function () { renameWorkspaceEntry(path, false); }, { id: 'file.rename', icon: '✎', rank: 2 });
      add('删除…', function () { deleteWorkspaceEntry(path, false); }, { id: 'file.delete', icon: '⌫', rank: 2, danger: true });
      return ctxGroup('电路', items);
    }
    if (kind === 'drawio') {
      add(tab ? '切换到 drawio 标签' : '打开 drawio', function () { openFile(path); }, { id: 'file.open-drawio', icon: '◇' });
      add('在文件树中显示', function () { workspace.reveal(path); }, { id: 'file.reveal', icon: '⌖' });
      add('复制路径', function () { copyText(path); }, { id: 'file.copy-path', icon: '⧉', rank: 2 });
      add('重命名…', function () { renameWorkspaceEntry(path, false); }, { id: 'file.rename', icon: '✎', rank: 2 });
      add('删除…', function () { deleteWorkspaceEntry(path, false); }, { id: 'file.delete', icon: '⌫', rank: 2, danger: true });
      return ctxGroup('drawio 图表', items);
    }
    var isMedia = kind === 'image' || kind === 'pdf' || /\.html?$/i.test(path);
    add(tab ? '切换到已打开标签' : (isMedia ? '打开预览' : '打开文档'), function () { openFile(path); }, { id: 'file.open', icon: '↗' });
    add('在文件树中显示', function () { workspace.reveal(path); }, { id: 'file.reveal', icon: '⌖' });
    add('复制路径', function () { copyText(path); }, { id: 'file.copy-path', icon: '⧉' });
    add('重命名…', function () { renameWorkspaceEntry(path, false); }, { id: 'file.rename', icon: '✎', rank: 2 });
    add('删除…', function () { deleteWorkspaceEntry(path, false); }, { id: 'file.delete', icon: '⌫', rank: 2, danger: true });
    if (tab) add('关闭此文档', function () { closeTab(path); }, { id: 'file.close', icon: '×', rank: 2 });
    return ctxGroup(isMedia ? '媒体文件' : (kind === 'md' ? '文档' : '文件'), items);
  }
  function ctxFilePanelGroup() {
    return ctxGroup('文件面板', [
      ctxItem('新建文档…', newFile, { id: 'files.new-doc', icon: '+' }),
      ctxItem('打开文件夹…', chooseFolder, { id: 'files.open-folder', icon: '▤' }),
      ctxItem('刷新文件树', function () { workspace.refresh(); }, { id: 'files.refresh', icon: '⟳' }),
      ctxItem('新建电路…', newCircuit, { id: 'files.new-circuit', icon: '▣', rank: 2 }),
      ctxItem('新建 drawio…', newDrawio, { id: 'files.new-drawio', icon: '◇', rank: 2 })
    ]);
  }
  /* RTL 源文件专用一组：加入／移除 HDL IDE 工程，以及打开流程。
     单独成组是为了不掺进「打开／重命名／删除」那条通用文件链路 —— 对 .v 来说
     右键最想干的事就是把它塞进工程。 */
  function ctxHdlGroup(target) {
    var row = target && target.closest ? target.closest('#file-tree .tree-row') : null;
    if (!row) return null;
    var path = row.getAttribute('data-path') || '';
    if (row.getAttribute('data-dir') === '1') return null;
    if(SF.hdlWorkflow?.isMakefile(path))return ctxGroup('HDL IDE',[
      ctxItem('用作 HDL 工程流程',()=>SF.projectDeck.openFile(path),{id:'hdl.project-flow',glyph:'hdl'})
    ]);
    const instance=SF.rtlInstance?.command(path);
    if (!/\.(v|sv|vh|svh)$/i.test(path)||!SF.hdl) return instance?ctxGroup('HDL IDE',[instance]):null;
    var inProj = false;
    try { inProj = SF.hdl.hasFile(path); } catch (e) { inProj = false; }
    var items = instance?[instance]:[];
    if (inProj) {
      items.push(ctxItem('从 HDL IDE 工程移除', function () {
        var gone = SF.hdl.removeFile(path);
        SF.toast(gone ? ('已从 HDL IDE 工程移除 ' + gone) : '这个文件不在工程里');
      }, { id: 'hdl.project-remove', icon: '⊖' }));
    } else {
      items.push(ctxItem('加入 HDL IDE 工程', function () {
        var r = SF.hdl.addFile(path);
        SF.toast(r && r.added ? ('已加入 HDL IDE 工程：' + r.name) : ('没加入：' + ((r && r.reason) || '未知原因')));
      }, { id: 'hdl.project-add', icon: '⊕' }));
    }
    items.push(ctxItem(inProj?'打开 HDL 流程':'加入工程并打开流程', function () {
      var r0 = SF.hdl.addFile(path);
      if (r0 && !r0.added && r0.reason && r0.reason !== '已经在工程里') { SF.toast('没加入：' + r0.reason); return; }
      SF.hdl.show('project');
    }, { id: 'hdl.open-flow', glyph:'run' }));
    return ctxGroup('HDL IDE 工程', items);
  }

  function ctxFileTreeGroups(target) {
    const remote=SF.remoteWorkspace?.context(target,ctxItem,ctxGroup);
    if(remote)return remote;
    var groups = [];
    var hdlGroup = ctxHdlGroup(target);
    if (hdlGroup) groups.push(hdlGroup);
    var itemGroup = ctxFileItemGroup(target);
    if (itemGroup) {
      groups.push(itemGroup);
      groups.push(ctxSecondary(ctxFilePanelGroup()));
    } else {
      groups.push(ctxFilePanelGroup());
    }
    return groups;
  }
  /* 大纲面板右键：整树展开/折叠。Markdown 与 PDF 两套上下文各走各的实现，
     这里只按当前上下文派发，互不干扰。 */
  function ctxOutlineFoldAll(collapse) {
    var nav = outlineNavEl();
    if (!nav) return;
    var isPdf = nav.getAttribute('data-outline-ctx') === 'pdf';
    if (isPdf) {
      if (!pdfOutline) return;
      if (collapse) pdfOutline.collapseAll();
      else pdfOutline.expandAll();
      return;
    }
    if (!outline) return;
    if (collapse) outline.collapseAll();
    else outline.expandAll();
  }

  function ctxOutlineGroups(target) {
    if(current.kind==='pdf')return ctxSheetGroups(target);
    var link = target.closest('#toc [data-index]');
    var headings = outline.getHeadings();
    var foldable = !!(document.querySelector('#toc .node'));
    var groups = [];
    if (link) {
      var index = parseInt(link.getAttribute('data-index'), 10);
      var heading = headings[index];
      if (heading) {
        groups.push(ctxGroup('标题', [
          ctxItem('跳转到此标题', function () { jumpToHeading(heading, outline.getMode()); }, { icon: '↓' }),
          ctxItem('复制标题', function () { copyText(heading.text || ''); }, { icon: '⧉' })
        ]));
      }
    }
    groups.push(ctxGroup('层级', [
      ctxItem('展开所有层级', function () { ctxOutlineFoldAll(false); }, { id: 'outline.expand-all', icon: '⊞', disabled: !foldable }),
      ctxItem('折叠所有层级', function () { ctxOutlineFoldAll(true); }, { id: 'outline.collapse-all', icon: '⊟', rank: 2, disabled: !foldable })
    ]));
    groups.push(ctxSecondary(ctxGroup('大纲', [
      ctxItem('复制全部大纲', function () {
        copyText(headings.map(function (h) {
          var pad = '';
          for (var i = 1; i < (h.level || 1); i++) pad += '  ';
          return pad + (h.text || '');
        }).join('\n'));
      }, { id: 'outline.copy-all', icon: '⧉', disabled: !headings.length }),
      ctxItem('刷新大纲', function () { scheduleOutline(); }, { id: 'outline.refresh', icon: '⟳' })
    ])));
    return groups;
  }
  function figureReferenceKey(source) {
    if (!source) return '';
    if (typeof source === 'string') return source;
    if (source.nodeType === 1) {
      var explicit = source.getAttribute('data-sf-fig-label') || '';
      if (explicit) return explicit;
      var cap = source.querySelector('figcaption');
      return SF.markdown.captionKey(cap && cap.textContent) || source.id || '';
    }
    return source.label || SF.markdown.captionKey(source.caption) || source.id || '';
  }
  function copyRefItem(key, label) {
    if (!key) return null;
    return ctxItem('复制引用', null, {
      icon: '⧉',
      hint: label || key,
      children: [
        ctxItem('复制 key：' + key, function () { copyText(key, '已复制引用 key'); }, { icon: '⧉' }),
        ctxItem('复制完整引用：/ref{' + key + '}', function () { copyText('/ref{' + key + '}', '已复制完整引用'); }, { icon: '↗' })
      ]
    });
  }
  function ctxTableGroups(target) {
    var table = target.closest && target.closest('#doc table');
    if (!table) return [];
    return [ctxGroup('表格', [
      /* 表格结构编辑（插入/删除行与列）：改 DOM 后交给既有保存管线。 */
      ctxItem('在下方插入行', function () { tableEditOp(target, '插入行', function (info) {
        return SF.tableEdit.insertRow(info.table, info.rowIndex, true);
      }); }, { icon: '＋' }),
      ctxItem('在上方插入行', function () { tableEditOp(target, '插入行', function (info) {
        return SF.tableEdit.insertRow(info.table, info.rowIndex, false);
      }); }, { icon: '＋' }),
      ctxItem('删除行', function () { tableEditOp(target, '删除行', function (info) {
        return SF.tableEdit.deleteRow(info.table, info.rowIndex);
      }, function (info) { return SF.tableEdit.canDeleteRow(info.table, info.rowIndex); }); }, { icon: '－' }),
      ctxItem('在右侧插入列', function () { tableEditOp(target, '插入列', function (info) {
        return SF.tableEdit.insertColumn(info.table, info.colIndex, true);
      }); }, { icon: '＋' }),
      ctxItem('在左侧插入列', function () { tableEditOp(target, '插入列', function (info) {
        return SF.tableEdit.insertColumn(info.table, info.colIndex, false);
      }); }, { icon: '＋' }),
      ctxItem('删除列', function () { tableEditOp(target, '删除列', function (info) {
        return SF.tableEdit.deleteColumn(info.table, info.colIndex);
      }, function (info) { return SF.tableEdit.canDeleteColumn(info.table, info.colIndex); }); }, { icon: '－' }),
      /* D1（v1.21.0）：引脚表/字段表的数据出口与入口，最常用者排最前。 */
      ctxItem('复制为 CSV', function () { copyTableCsv(table); }, { icon: '⧉' }),
      ctxItem('从 CSV 粘贴为新表', function () { pasteTableFromCsv(); }, { icon: '⇩' }),
      ctxItem('添加题注…', function () {
        captureAppUndo('添加表题注');
        var figure = ensureTableFigureCaption(table);
        var fig = figureFromDom(figure);
        appUndoArmed = true;
        if (fig) editFigureCaption(fig);
      }, { icon: '✎' })
    ])];
  }

  /* D1（v1.21.0）：表格 → CSV。取值一律 textContent，<br> 还原成换行；
     序列化走 SF.markdown.tableToCsv（RFC 4180），复制走既有 copyText 出口。 */
  /* 表格结构编辑的统一入口 —— 先判可行性，再取撤销快照，
     改完 DOM 置 mdDirty，交给既有保存管线（markdownNow 序列化）。 */
  function tableEditOp(target, label, action, check) {
    if (!SF.tableEdit) { SF.toast('表格编辑模块未加载'); return; }
    var info = SF.tableEdit.locate(target);
    if (!info) return;
    if (check) {
      var verdict = check(info);
      if (!verdict || !verdict.ok) { SF.toast((verdict && verdict.reason) || '这个表格不能这样改'); return; }
    }
    captureAppUndo(label);
    var result = action(info);
    if (!result || !result.ok) { SF.toast((result && result.reason) || '表格修改失败'); return; }
    appUndoArmed = true;
    mdDirty = true;
    markDirty();
    scheduleSave();
    SF.toast(result.message || label);
  }

  function copyTableCsv(table) {
    if (!table) return;
    var rows = [];
    var trs = table.rows || table.querySelectorAll('tr');
    Array.prototype.forEach.call(trs, function (tr) {
      if (!tr || !tr.children) return;
      var row = [];
      Array.prototype.forEach.call(tr.children, function (cell) {
        if (!cell || !/^(TD|TH)$/.test(String(cell.tagName || ''))) return;
        var clone = cell.cloneNode(true);
        Array.prototype.forEach.call(clone.querySelectorAll('br'), function (br) {
          if (br.parentNode) br.parentNode.replaceChild(document.createTextNode('\n'), br);
        });
        row.push(String(clone.textContent || '').replace(/\u00a0/g, ' ').trim());
      });
      if (row.length) rows.push(row);
    });
    if (!rows.length) { SF.toast('这张表没有可复制的内容'); return; }
    var csv = SF.markdown.tableToCsv(rows);
    copyText(csv, '已复制 CSV（' + rows.length + ' 行 × ' + rows[0].length + ' 列）');
  }

  /* D1（v1.21.0）：CSV → 新表格。读取走既有 ctxReadClipboard，插入走既有
     insertMarkdownAtEnd（内含 replaceMarkdown → 一条撤销记录）；解析失败不改正文。 */
  function pasteTableFromCsv() {
    ctxReadClipboard(function (text) {
      var parsed = SF.markdown.csvToTable(text);
      if (!parsed.ok) { SF.toast(parsed.error); return; }
      var markdown = SF.markdown.rowsToTable(parsed.rows);
      if (!markdown) { SF.toast('没有可解析的内容'); return; }
      insertMarkdownAtEnd(markdown);
      SF.toast('已插入 ' + parsed.rows.length + '×' + parsed.rows[0].length + ' 表格');
    });
  }

  function ctxFigureGroups(target) {
    var item = target.closest('#fig-list .fig-item');
    var figEl = target.closest && target.closest('figure.sf-fig, figure.sf-wavedrom');
    var groups = [];
    if (figEl) {
      var refKey = figureReferenceKey(figEl);
      var docFig = figureFromDom(figEl);
      var hasCaption = !!figEl.querySelector('figcaption');
      var figItems = [];
      var copyItem = copyRefItem(refKey, '当前图表');
      if (copyItem) figItems.push(copyItem);
      if (docFig) {
        figItems.push(ctxItem(hasCaption ? '编辑题注…' : '添加题注…', function () { editFigureCaption(docFig); }, { icon: '✎' }));
        if (hasCaption) figItems.push(ctxItem('删除题注', function () { removeFigureCaption(docFig); }, { icon: '⌫', danger: true }));
      }
      if (figEl.classList && figEl.classList.contains('sf-mermaid')) {
        const viewport=figEl.querySelector('.sf-mermaid-canvas');
        if(viewport?.querySelector('svg'))figItems.push(ctxItem('展开 Mermaid 大图',()=>SF.diagramZoom.open(viewport),
          {id:'mermaid.expand',glyph:'zoom',hint:'双击图表'}));
        figItems.push(ctxItem('复制 Mermaid 源码', function () {
          copyText(figEl.getAttribute('data-sf-mermaid-src') || '', '已复制 Mermaid 源码');
        }, { icon: '⧉' }));
        figItems.push(ctxItem('在源码中查看', function () { editMermaidSource(figEl); }, { icon: '⌨' }));
      }
      if (figItems.length) groups.push(ctxGroup('图表', figItems));
    }
    if (item) {
      var index = parseInt(item.getAttribute('data-fig-index'), 10);
      var figs = figureOrdinals(SF.markdown.parseFigures(markdownNow()));
      var fig = null;
      for (var i = 0; i < figs.length; i++) {
        if (figs[i] && figs[i].index === index) { fig = figs[i]; break; }
      }
      if (!fig && figs[index]) fig = figs[index];
      if (fig) {
        groups.push(ctxGroup('图表', [
          ctxItem('跳转到图表', function () { jumpToFigure(fig); }, { icon: '↓' }),
          ctxItem('编辑题注…', function () { editFigureCaption(fig); }, { icon: '✎' }),
          ctxItem('复制题注', function () { copyText(fig.caption || ''); }, { icon: '⧉', disabled: !fig.caption }),
          copyRefItem(figureReferenceKey(fig), fig.caption || fig.id),
          ctxItem('删除题注', function () { removeFigureCaption(fig); }, { icon: '⌫', danger: true, disabled: !fig.caption })
        ]));
      }
    }
    var listItems = collectFigureListItems();
    groups.push(ctxSecondary(ctxGroup('图表面板', [
      ctxItem('复制清单', copyFigureList, { id: 'figures.copy-list', icon: '⧉', disabled: !listItems.length }),
      ctxItem('插入到文末', insertFigureList, { id: 'figures.insert-list', icon: '⇩', disabled: !listItems.length }),
      ctxItem('插入题注…', insertCaption, { id: 'figures.insert-caption', icon: '+' }),
      ctxItem('刷新图表列表', function () { renderFiguresPanel(markdownNow()); }, { id: 'figures.refresh', icon: '⟳' })
    ])));
    return groups;
  }
  function ctxEditorNodeGroups(found) {
    var id = found.id;
    return [ctxGroup('节点', [
      ctxItem('编辑链接…', function () {
        if (kbMap && kbMap.openLinkEditorById) kbMap.openLinkEditorById(id);
      }, { icon: '✎' }),
      ctxItem('删除链接（置空）', function () {
        if (kbMap && kbMap.clearNodeLinks) {
          kbMap.clearNodeLinks(id).then(()=>SF.info.hide());
        }
      }, { icon: '⌫', danger: true }),
      ctxItem('删除节点…', function () {
        if (kbMap && kbMap.askDeleteNodeById) kbMap.askDeleteNodeById(id);
      }, { icon: '⌫', danger: true }),
      ctxItem('定位到思维导图', function () { locateNodeInGraph(id); }, { icon: '⌖' }),
      ctxItem('插入时序图模板', function () { insertTimingTemplate(); }, {
        id: 'doc.node.timing',
        icon: '⌁',
        hint: '在光标处插入 WaveDrom 时钟/握手时序模板'
      })
    ])];
  }
  function ctxAnnotationGroups(target) {
    var item = target.closest('#annot-list .annot-item');
    if (!item) item = target.closest('#doc mark.annot');
    var id = item ? item.getAttribute('data-annot-id') : '';
    var list = annotations.getList();
    var ann = null;
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].id) === String(id)) { ann = list[i]; break; }
    }
    var groups = [];
    if (ann) {
      groups.push(ctxGroup('标注', [
        ctxItem('跳转到标注', function () { annotations.jump(ann.id); }, { icon: '↓' }),
        ctxItem('编辑标注…', function () { annotations.openEditor(ann); }, { icon: '✎' }),
        ctxItem('复制引文', function () { copyText(ann.quote || ''); }, { icon: '⧉', disabled: !ann.quote }),
        ctxItem('删除标注', function () { annotations.remove(ann.id); }, { icon: '⌫', danger: true })
      ]));
    }
    groups.push(ctxSecondary(ctxGroup('标注面板', [
      ctxItem('刷新标注列表', function () { annotations.render(); }, { id: 'annot.refresh', icon: '⟳' })
    ])));
    return groups;
  }
  function ctxTermGroups(target) {
    var item = target.closest('#term-list .term-item');
    var id = item ? item.getAttribute('data-term-id') : '';
    var term = null;
    for (var i = 0; i < terms.length; i++) {
      if (String(terms[i].id) === String(id)) { term = terms[i]; break; }
    }
    var groups = [];
    if (term) {
      groups.push(ctxGroup('术语', [
        ctxItem('跳转到术语', function () { jumpToTerm(term); }, { icon: '↓' }),
        ctxItem('编辑术语…', function () { editTerm(term); }, { icon: '✎' }),
        ctxItem('复制术语', function () { copyText(termDisplay(term)); }, { icon: '⧉' }),
        ctxItem('删除术语', function () { deleteTerm(term); }, { icon: '⌫', danger: true })
      ]));
    }
    groups.push(ctxSecondary(ctxGroup('术语表', [
      ctxItem('新增术语…', function () { openTermEditor({}); }, { id: 'terms.new', icon: '+' }),
      ctxItem('新建术语表…', newTermTable, { id: 'terms.new-table', icon: '+' })
    ])));
    return groups;
  }
  function ctxRegisterGroups(target) {
    var groups = [];
    var regEl = target.closest ? target.closest('[data-regmap-register-key]') : null;
    var regTableEl = target.closest ? target.closest('[data-regmap-table-key]') : null;
    var regFigEl = target.closest ? target.closest('figure.regmap') : null;
    if (regEl) {
      var regItem = copyRefItem(regEl.getAttribute('data-regmap-register-key'), '当前寄存器');
      if (regItem) groups.push(ctxGroup('寄存器引用', [regItem]));
    } else if (regTableEl) {
      var tableItem = copyRefItem(regTableEl.getAttribute('data-regmap-table-key'), '当前地址块');
      if (tableItem) groups.push(ctxGroup('寄存器表引用', [tableItem]));
    } else if (regFigEl) {
      var groupItem = copyRefItem(regFigEl.getAttribute('data-regmap-group-key'), '当前外设');
      if (groupItem) groups.push(ctxGroup('寄存器组引用', [groupItem]));
    }
    var head = target.closest('#reg-tree .reg-group-head');
    var tableItem = target.closest('#reg-tree .reg-table-item');
    var gid = head ? head.getAttribute('data-group-id') : (tableItem ? tableItem.getAttribute('data-group-id') : '');
    var group = gid ? findRegGroup(gid) : null;
    if (head && group) {
      groups.push(ctxGroup('寄存器组', [
        ctxItem('编辑寄存器组…', function () { openRegGroupEditor(group); }, { icon: '✎' }),
        ctxItem('复制组名', function () { copyText(group.name || ''); }, { icon: '⧉' }),
        copyRefItem('reggroup:' + String(group.name || '').replace(/[{}]/g, ''), group.name),
        ctxItem('删除寄存器组', function () { deleteRegGroup(group); }, { icon: '⌫', danger: true })
      ]));
    }
    if (tableItem && group) {
      var tid = tableItem.getAttribute('data-table-id');
      var table = findRegTable(gid, tid);
      if (table) {
        groups.push(ctxGroup('寄存器表', [
          ctxItem('跳转到寄存器表', function () { jumpToRegister(gid, tid); }, { icon: '↓' }),
          ctxItem('编辑寄存器表…', function () { openRegTableEditor(gid, tid); }, { icon: '✎' }),
          ctxItem('复制表名', function () { copyText(table.name || ''); }, { icon: '⧉' }),
          copyRefItem('regtab:' + String(group.name || '') + '/' + String(table.name || '').replace(/[{}]/g, ''), table.name),
          ctxItem('删除寄存器表', function () { deleteRegTable(group, table); }, { icon: '⌫', danger: true })
        ]));
      }
    }
    groups.push(ctxSecondary(ctxGroup('寄存器面板', [
      ctxItem('导入寄存器…', openRegImport, { id: 'registers.import', icon: '⇩' }),
      ctxItem('导出 CSV…', function () { exportRegisters('csv'); }, { id: 'registers.export-csv', icon: '⇪' }),
      ctxItem('导出 JSON…', function () { exportRegisters('json'); }, { id: 'registers.export-json', icon: '⇪' })
    ])));
    return groups;
  }
  function ctxAnnexGroups(target) {
    var item = target.closest('#annex-list .annex-item, #annex-list .annex-sub');
    var groups = [];
    if (item) {
      var letter = item.getAttribute('data-annex-letter');
      var number = item.getAttribute('data-annex-number');
      var annexes = SF.markdown.parseAnnexes(markdownNow());
      var annex = null;
      var sub = null;
      annexes.forEach(function (a) {
        if (a.letter !== letter) return;
        annex = a;
        if (!number) return;
        a.children.forEach(function (child) { if (String(child.number) === String(number)) sub = child; });
      });
      if (annex) {
        groups.push(ctxGroup(number ? '附录小节' : '附录', [
          ctxItem('跳转到此处', function () {
            if (sub) jumpToHeadingText(sub.title || sub.number, sub.line);
            else jumpToHeadingText(annex.title || ('附录 ' + annex.letter), annex.line);
          }, { icon: '↓' }),
          !number ? ctxItem('新增小节…', function () { addAnnexSub(annex); }, { icon: '+' }) : null,
          ctxItem('复制标题', function () { copyText((sub || annex).title || ''); }, { icon: '⧉', disabled: !(sub || annex).title })
        ]));
      }
    }
    groups.push(ctxSecondary(ctxGroup('附录面板', [
      ctxItem('新增附录…', addAnnex, { id: 'annex.new', icon: '+' })
    ])));
    return groups;
  }
  function ctxRefGroups(target) {
    var groups = [];
    var usage = target.closest('#ref-list .ref-usage-row');
    if (usage) {
      var uKey = usage.getAttribute('data-ref-key');
      var uIndex = parseInt(usage.getAttribute('data-cite-index'), 10) || 0;
      var uLine = parseInt(usage.getAttribute('data-cite-line'), 10) || 0;
      groups.push(ctxGroup('引用', [
        ctxItem('跳转到此引用', function () { jumpToCitation(uKey, uIndex, { line: uLine }); }, { icon: '↓' }),
        ctxItem('删除此引用', function () { removeCitation(uKey, uIndex); }, { icon: '⌫', danger: true })
      ]));
    }
    var currentEl = target.closest('#ref-list .ref-current-item');
    if (currentEl) {
      var cKey = currentEl.getAttribute('data-cite-key');
      groups.push(ctxGroup('当前引用', [
        ctxItem('跳到正文引用', function () { jumpToCitation(cKey); }, { icon: '↓' }),
        ctxItem('解除这条引用', function () { removeCitationKey(cKey); }, { icon: '⌫', danger: true }),
        ctxItem('复制 key', function () { copyText(cKey); }, { icon: '⧉' })
      ]));
    }
    var itemEl = target.closest('#ref-list .ref-item[data-ref-id]');
    var refItem = itemEl && SF.refs ? SF.refs.itemById(itemEl.getAttribute('data-ref-id')) : null;
    if (refItem) {
      groups.push(ctxGroup('文献条目', [
        ctxItem('插入引用', function () { insertCitation(refItem.citationKey); }, { icon: '[ ]' }),
        ctxItem('编辑文献…', function () { openRefItemEditor(refItem.id); }, { icon: '✎' }),
        ctxItem('复制文献 key', function () { copyText(refItem.citationKey); }, { icon: '⧉' }),
        ctxItem('删除文献', function () { deleteRefItem(refItem); }, { icon: '⌫', danger: true })
      ]));
    }
    var hasCitations = false;
    try { hasCitations = SF.refs && SF.refs.citationsInMarkdown(currentRefMarkdown()).length > 0; } catch (e) { hasCitations = false; }
    var panelItems = [
      ctxItem('新增文献…', addReference, { id: 'refs.new', icon: '+' }),
      ctxItem('导出文献库…', exportRefLibraryP1, { id: 'refs.export', icon: '⇪' })
    ];
    if (hasCitations) {
      panelItems.push(ctxItem('移除当前文档全部引用', function () { removeAllCurrentCitations(); }, { id: 'refs.remove-all', icon: '⌫', danger: true }));
    }
    groups.push(ctxSecondary(ctxGroup('参考面板', panelItems)));
    return groups;
  }
  function edgeMenuGroups(edge) {
    if (!edge) return [];
    var info = null;
    try { info = kbMap && kbMap.edgeInfoById ? kbMap.edgeInfoById(edge.id) : null; } catch (e) { info = null; }
    if (!info) {
      info = {
        id: edge.id,
        kind: edge.tree ? 'tree' : (edge.explicit ? 'explicit' : 'auto'),
        explicit: !!edge.explicit,
        tree: !!edge.tree,
        auto: !!edge.auto,
        citation: !!edge.citation,
        from: edge.from,
        to: edge.to && edge.to.id ? edge.to.id : '',
        fromTitle: '',
        toTitle: '',
        deletable: !!edge.explicit
      };
    }
    var items = [];
    items.push(ctxItem('到源节点', function () {
      revealGraphNode(info.from);
    }, { icon: '↤', hint: '在编辑器里定位到这条连接的起点内容' }));
    items.push(ctxItem('到目的节点', function () {
      if (info.to) revealGraphNode(info.to);
    }, { icon: '↦', disabled: !info.to, hint: '在编辑器里定位到这条连接的终点内容' }));
    if (info.explicit) {
      items.push(ctxItem('切换弯曲方向', function () {
        if (kbMap && kbMap.flipEdgeBend) kbMap.flipEdgeBend(edge.id);
      }, { icon: '↶', hint: '同一对节点之间反转弧线的弯曲侧' }));
      items.push(ctxItem('调整曲率…', function () {
        var current = (edge.curvature && isFinite(edge.curvature)) ? edge.curvature : 40;
        var input = window.prompt('曲率（8–240，数值越大弧线越弯）', String(current));
        if (input == null) return;
        var value = parseFloat(input);
        if (!isFinite(value)) { SF.toast('请输入有效数字'); return; }
        if (kbMap && kbMap.setEdgeCurvature) kbMap.setEdgeCurvature(edge.id, value);
      }, { icon: '◠', hint: '调整这条边的弯曲程度' }));
    }
    var deleteLabel = info.kind === 'citation' ? '删除引用连接' : '删除连接';
    items.push(ctxItem(deleteLabel, function () {
      if (kbMap && kbMap.removeEdgeById) kbMap.removeEdgeById(info.id);
    }, {
      id: 'graph-edge.delete',
      icon: '⌫', danger: true, disabled: !info.deletable, rank: 2,
      when: function () { return !!info.deletable; },
      hint: info.deletable
        ? (info.explicit ? '删除这条手动连接' : '只从图谱隐藏这条连接，正文内容不变')
        : '层级连接由文档结构决定，删除标题才会删除这条边'
    }));
    var title = '连接' + (info.fromTitle ? '：' + info.fromTitle : '') +
      (info.toTitle ? ' → ' + info.toTitle : '');
    return [ctxGroup(title, items)];
  }
  function ctxKbEdgeGroups(edge) {
    return edgeMenuGroups(edge);
  }
  function showEdgeMenu(edge, event) {
    if (!edge) return;
    var groups = edgeMenuGroups(edge);
    if (!groups.length) return;
    var x = event && isFinite(event.clientX) ? event.clientX : 0;
    var y = event && isFinite(event.clientY) ? event.clientY : 0;
    openContextMenu(groups, x, y);
  }
  function ctxKbGroups(node) {
    var groups = [];
    if (node) {
      var nodeItems = [];
      var type = node.type;
      var ref = '';
      try { ref = kbMap && kbMap.nodeRef ? kbMap.nodeRef(node.id) : ''; } catch (e) { ref = ''; }
      var canBurst = !!(node.children && node.children.length);
      var headingInfo = null;
      try { headingInfo = (type === 'heading' && kbMap && kbMap.headingExpandInfo) ? kbMap.headingExpandInfo(node.id) : null; } catch (e) { headingInfo = null; }
      var expanded = false;
      try { expanded = !!(kbMap && kbMap.isNodeExpanded && kbMap.isNodeExpanded(node.id)); } catch (e) { expanded = false; }

      if (type === 'heading') {
        if (headingInfo && headingInfo.hasChildren) {
          nodeItems.push(ctxItem(headingInfo.collapsed ? '展开子标题' : '收起子标题', function () {
            if (kbMap && kbMap.toggleHeadingExpanded) kbMap.toggleHeadingExpanded(node.id);
          }, { id: 'graph.toggle-heading', icon: headingInfo.collapsed ? '▸' : '▾' }));
        }
        nodeItems.push(ctxItem('定位到思维导图', function () { locateNodeInGraph(node.id); }, { id: 'graph.locate', icon: '⌖' }));
        if (ref) nodeItems.push(ctxItem('复制链接路径', function () { copyText(ref); }, { id: 'graph.copy-ref', icon: '⧉', rank: 2 }));
        nodeItems.push(ctxItem('建立链接…', function () { kbMap.openLinkEditorById(node.id); }, { id: 'graph.link', icon: '↗', rank: 2 }));
        nodeItems.push(ctxItem('删除节点…', function () {
          if (kbMap && kbMap.askDeleteNodeById) kbMap.askDeleteNodeById(node.id);
        }, { id: 'graph.delete-node', icon: '⌫', danger: true, rank: 2, disabled: !isEditable(), hint: '确认后从正文与图谱中删除该标题节点' }));
      } else if (type === 'file') {
        nodeItems.push(ctxItem('打开文档', function () { openFile(node.path); }, { id: 'graph.open-doc', icon: '↗' }));
        if (ref) nodeItems.push(ctxItem('复制链接路径', function () { copyText(ref); }, { id: 'graph.copy-ref', icon: '⧉', rank: 2 }));
        nodeItems.push(ctxItem('从图谱移除', function () { kbMap.deleteNodeById(node.id); }, { id: 'graph.remove-node', icon: '⌫', danger: true, rank: 2 }));
      } else if (type === 'doc') {
        if (!node.root) nodeItems.push(ctxItem('打开文档', function () { openFile(node.path); }, { id: 'graph.open-doc', icon: '↗' }));
        if (ref) nodeItems.push(ctxItem('复制链接路径', function () { copyText(ref); }, { id: 'graph.copy-ref', icon: '⧉' }));
        nodeItems.push(ctxItem('建立链接…', function () { kbMap.openLinkEditorById(node.id); }, { id: 'graph.link', icon: '↗' }));
        if (!node.root) nodeItems.push(ctxItem('从图谱移除', function () { kbMap.deleteNodeById(node.id); }, { id: 'graph.remove-node', icon: '⌫', danger: true, rank: 2 }));
      } else if (type === 'url') {
        if (ref) nodeItems.push(ctxItem('复制链接路径', function () { copyText(ref); }, { id: 'graph.copy-ref', icon: '⧉' }));
        nodeItems.push(ctxItem('从图谱移除', function () { kbMap.deleteNodeById(node.id); }, { id: 'graph.remove-node', icon: '⌫', danger: true, rank: 2 }));
      } else {
        nodeItems.push(ctxItem('编辑链接…', function () { kbMap.openLinkEditorById(node.id); }, { id: 'graph.edit-link', icon: '✎' }));
        nodeItems.push(ctxItem('定位到思维导图', function () { locateNodeInGraph(node.id); }, { id: 'graph.locate', icon: '⌖' }));
        nodeItems.push(ctxItem('删除节点…', function () {
          if (kbMap && kbMap.askDeleteNodeById) kbMap.askDeleteNodeById(node.id);
        }, { id: 'graph.delete-node', icon: '⌫', danger: true, disabled: !isEditable(), hint: '确认后从正文与图谱中删除该节点' }));
        if (ref) nodeItems.push(ctxItem('复制链接路径', function () { copyText(ref); }, { id: 'graph.copy-ref', icon: '⧉', rank: 2 }));
      }

      nodeItems.push(ctxItem('当前节点指向剪贴板', function () {
        if (!kbMap || !kbMap.addLinkFromText) return;
        ctxReadClipboard(function (text) { kbMap.addLinkFromText(node.id, text); }, true);
      }, { id: 'graph.link-to-clip', icon: '↗', hint: '把当前节点连接到剪贴板中的节点路径或网址', rank: 2 }));
      nodeItems.push(ctxItem('从剪贴板链出', function () {
        if (!kbMap || !kbMap.addLinkFromTextToNode) return;
        ctxReadClipboard(function (text) { kbMap.addLinkFromTextToNode(node.id, text); }, true);
      }, { id: 'graph.link-from-clip', icon: '↙', hint: '把剪贴板中的节点路径或网址连接到当前节点', rank: 2 }));
      nodeItems.push(ctxItem(expanded ? '收起邻居' : '展开邻居', function () {
        if (kbMap && kbMap.toggleNodeExpanded) kbMap.toggleNodeExpanded(node.id);
      }, { id: 'graph.toggle-neighbors', icon: expanded ? '⊟' : '⊞', rank: 2 }));
      var layoutItems = [];
      [
        { mode: 'star', label: '子节点星形散布', icon: '✳', hint: '所有后代按层级径向展开成爆炸图' },
        { mode: 'tree', label: '子节点向右树形', icon: '⇥', hint: '按上下层级向右排成树，适合读层级' },
        { mode: 'treeDown', label: '子节点向下树形', icon: '⇩', hint: '按左右层级向下排成树，适合窄窗口' },
        { mode: 'grid', label: '子节点棋盘展开', icon: '▦', hint: '按正方形方阵铺开，行列等距，适合扁平清单' },
        { mode: 'spiral', label: '子节点螺旋展开', icon: '✺', hint: '按黄金角螺旋铺开，避免环上拥挤' }
      ].forEach(function (item) {
        layoutItems.push(ctxItem(item.label, function () {
          if (kbMap && kbMap.starBurstChildren) kbMap.starBurstChildren(node.id, item.mode);
        }, {
          id: 'graph.layout-' + item.mode,
          icon: item.icon,
          when: function () { return canBurst; },
          hint: item.hint
        }));
      });
      groups.push(ctxGroup('节点', nodeItems));
      /* 散布方式是一级菜单：节点有子节点时直接展示 5 种布局，不埋进「更多操作」。 */
      if (layoutItems.length) groups.push(ctxGroup('散布方式', layoutItems));
    }

    if(!node) {
      const overview=!!kbMap?.explorer?.active;
      const change=mode=>{revealPanel('kb');document.querySelector('.ge-tabs [data-mode="'+mode+'"]')?.click();};
      groups.push(ctxGroup('图谱视图',[
        ctxItem('概览',()=>change('lens'),{id:'graph.overview',checked:overview,glyph:'kb'}),
        ctxItem('画布',()=>change('full'),{id:'graph.canvas',checked:!overview,glyph:'kb'}),
        ctxItem('在图谱中查找',()=>{change('lens');document.querySelector('.ge-controls input')?.focus();},{id:'graph.search'}),
        ctxItem('图谱设置…',ctxClickId('btn-kb-settings'),{id:'graph.settings'})
      ]));
    }
    var graphGroup = ctxGroup('图谱', [
      ctxItem('添加工作区文件/文档节点…', function () { kbMap.openFilePicker(); }, { id: 'graph.add-file', icon: '+' }),
      ctxItem('重新扫描图谱', function () { kbMap.rescan().catch(function () { SF.toast('重新读取图谱失败'); }); }, { id: 'graph.refresh', icon: '⟳' }),
      ctxItem('恢复隐藏连接', function () {
        if (!kbMap || !kbMap.restoreHiddenEdges) return;
        var count = kbMap.restoreHiddenEdges();
        if (count) SF.toast('已恢复 ' + count + ' 条隐藏连接');
      }, {
        id: 'graph.restore-edges',
        icon: '↺',
        rank: 2,
        disabled: !(kbMap && kbMap.hiddenEdgeCount && kbMap.hiddenEdgeCount() > 0),
        hint: '把手动从图谱隐藏的连接重新显示出来'
      }),
      ctxItem('复位视图', function () { kbMap.resetView(); }, { id: 'graph.reset', icon: '⤢' }),
      ctxItem('新建笔记节点…', function () { createGraphNode('note'); }, { id: 'graph.new-note', icon: '◇', disabled: !isEditable() }),
      ctxItem('新建锚点节点…', function () { createGraphNode('anchor'); }, { id: 'graph.new-anchor', icon: '◈', disabled: !isEditable() }),
      ctxItem('打开知识库文件…', openKnowledgeBase, { id: 'graph.open-kb', icon: '↗', rank: 2 })
    ]);
    groups.push(node ? ctxSecondary(graphGroup) : graphGroup);

    var bulk = null;
    try { bulk = kbMap && kbMap.graphBulkStats ? kbMap.graphBulkStats() : null; } catch (e) { bulk = null; }
    bulk = bulk || { notes: 0, cites: 0, links: 0, hiddenNodes: 0, hiddenEdges: 0 };
    var cleanup = [];
    if (bulk.notes) {
      cleanup.push(ctxItem('删除所有笔记', function () {
        if (!bulk.notes) return;
        if (!window.confirm('将从图谱隐藏 ' + bulk.notes + ' 个笔记节点，正文内容不会被修改。继续？')) return;
        var count = kbMap.bulkHideNodes(['note']);
        SF.toast(count ? '已从图谱隐藏 ' + count + ' 个笔记节点' : '没有可隐藏的笔记节点');
      }, { id: 'graph.hide-notes', icon: '✎', danger: true, hint: '只从图谱隐藏，正文里的笔记仍然保留' }));
    }
    if (bulk.links) {
      cleanup.push(ctxItem('删除所有链接', function () {
        if (!bulk.links) return;
        if (!window.confirm('将从图谱隐藏 ' + bulk.links + ' 条链接连接（自动/手动/跨文档），正文和链接文字不会被修改。继续？')) return;
        var count = kbMap.bulkHideEdges(['auto', 'explicit', 'shared']);
        SF.toast(count ? '已从图谱隐藏 ' + count + ' 条链接连接' : '没有可隐藏的链接连接');
      }, { id: 'graph.hide-links', icon: '↗', danger: true, hint: '只从图谱隐藏连接，正文里的链接保持不变' }));
    }
    if (bulk.cites) {
      cleanup.push(ctxItem('删除所有引用', function () {
        if (!bulk.cites) return;
        if (!window.confirm('将从图谱隐藏 ' + bulk.cites + ' 个引用节点及其连接，正文引用不会被移除。继续？')) return;
        var count = kbMap.bulkHideNodes(['cite']);
        SF.toast(count ? '已从图谱隐藏 ' + count + ' 个引用节点' : '没有可隐藏的引用节点');
      }, { id: 'graph.hide-cites', icon: '❝', danger: true, hint: '只从图谱隐藏，正文中的引用标记保持不变' }));
    }
    if (bulk.hiddenNodes || bulk.hiddenEdges) {
      cleanup.push(ctxItem('恢复全部隐藏内容', function () {
        var nodeCount = kbMap.restoreHiddenNodes ? kbMap.restoreHiddenNodes() : 0;
        var edgeCount = kbMap.restoreHiddenEdges ? kbMap.restoreHiddenEdges() : 0;
        SF.toast('已恢复 ' + nodeCount + ' 个节点、' + edgeCount + ' 条连接');
      }, { id: 'graph.restore-all', icon: '↺', hint: '恢复之前从图谱隐藏的节点和连接' }));
    }
    if (cleanup.length) groups.push(ctxSecondary(ctxGroup('图谱清理', cleanup)));
    return groups;
  }
  /* 面板级右键操作跟随面板节点，不依赖位置和浮动状态。 */
  var CTX_PANEL_IDS = [
    ['outline-panel', 'outline'], ['files-panel', 'files'], ['figures-panel', 'figures'],
    ['annot-panel', 'annot'], ['terms-panel', 'terms'], ['registers-panel', 'registers'],
    ['annex-panel', 'annex'], ['refs-panel', 'refs'], ['kb-panel', 'kb'],
    ['remote-panel', 'remote'], ['terminal-panel', 'terminal'],
    ['agent-panel', 'agent'], ['calc-modal', 'calc'],
    ['git-panel', 'git'], ['ziro-panel', 'ziro'], ['hdl-panel', 'hdl']
  ];
  function ctxPanelName(target) {
    for (var i = 0; i < CTX_PANEL_IDS.length; i += 1) {
      var entry = CTX_PANEL_IDS[i];
      if (target.closest && target.closest('#' + entry[0])) return entry[1];
    }
    const id=target.closest?.('.dock-pane[data-panel-id]')?.dataset.panelId;
    return /^(lab|ext)-/.test(id)?id:'';
  }
  function ctxClickId(id) {
    const run=()=>{
      const el=document.getElementById(id);
      if(el && !el.disabled)el.click();
    };
    run.control=id;
    return run;
  }
  function ctxPanelTail(name,tab) {
    if(!name || !SF.dock?.isActive?.())return null;
    const meta=SF.dock.panelState(name);
    if(!meta)return null;
    if(name==='remote'&&SF.dock.contentMode()&&!meta.detached){
      return {...ctxGroup('远程侧栏',[
        ctxItem('收起远程侧栏',()=>SF.terminalRail.hide(),{id:'panel.close',glyph:'deskRail'})
      ]),panelControl:true};
    }
    const items=[];
    if(SF.screens?.can())items.push(ctxItem(meta.detached?'停靠回主窗口':'移到独立窗口',
      ()=>SF.screens.toggle(name),{id:'panel.detach',hint:'Ctrl+Alt+O',rank:1}));
    if(!meta.detached&&!meta.floating)items.push(ctxItem(meta.maximized?'还原布局':'最大化此组',
      ()=>SF.dock.toggleGroupMax(name),{id:'panel.maximize',rank:tab?1:2}));
    if(!meta.detached&&(meta.floatable || meta.floating))items.push(ctxItem(meta.floating?'收回到停靠区':'浮动此面板',
      ()=>SF.dock.togglePanelFloat(name),{id:'panel.float',rank:tab?1:2}));
    items.push(ctxItem('自定义面板…',()=>SF.panelOptions.open(name),{id:'panel.customize'}));
    if(tab&&SF.agent?.panelTask&&SF.layoutStudio?.panels().has(name)){
      items.push(ctxItem('让助手操作此面板…',()=>SF.agent.panelTask(name),{id:'panel.ask-assistant',glyph:'agent',
        disabled:SF.agent.busy(),title:'打开工作区助手，确认权限后填写任务。不会自动发送'}));
    }
    if(!tab)items.push(ctxItem('重置停靠布局',()=>SF.dock.resetLayout(),
      {id:'panel.reset-layout',rank:2}));
    if(meta.closable&&!meta.detached)items.push(ctxItem('关闭面板',function () { SF.dock.closePanel(name); },
      {id:'panel.close',danger:true,rank:2}));
    return {...ctxGroup('布局与外观',items),panelControl:true};
  }
  function ctxTerminalContextGroups() {
    var session = SF.remote && SF.remote.sessionInfo ? SF.remote.sessionInfo() : null;
    var connected = !!(session && session.connected);
    return [ctxGroup('终端', [
      ctxItem(/Linux/i.test(navigator.platform)?'新建本地终端（Bash）':'新建本地终端（PowerShell）', function () {
        if (SF.terminal && SF.terminal.openLocal) SF.terminal.openLocal('powershell');
      }, { id: 'terminal.new-powershell', icon: '+', hint: '在本机新建默认终端' }),
      ctxItem(/Linux/i.test(navigator.platform)?'新建本地终端（sh）':'新建本地终端（cmd）', function () {
        if (SF.terminal && SF.terminal.openLocal) SF.terminal.openLocal('cmd');
      }, { id: 'terminal.new-cmd', icon: '+', rank: 2 }),
      ctxItem('新建 SSH 终端', function () {
        if (SF.terminal && SF.terminal.openRemote) SF.terminal.openRemote();
      }, { id: 'terminal.new-ssh', icon: '↗', rank: 2, disabled: !connected, hint: connected ? '在当前 Remote-SSH 会话里开终端' : '先连接 Remote-SSH' }),
      ctxItem('切换终端分屏',ctxClickId('terminal-split'),{id:'terminal.split',disabled:!!document.getElementById('terminal-split')?.disabled}),
      ctxItem('清空当前终端', function () {
        var entry = SF.terminal && SF.terminal.activeTerm ? SF.terminal.activeTerm() : null;
        if (entry && entry.term && entry.term.clear) entry.term.clear();
        else SF.toast('当前没有活动终端');
      }, { id: 'terminal.clear', icon: '⌫', rank: 3 }),
      ctxItem('复制选中文本', function () {
        var entry = SF.terminal && SF.terminal.activeTerm ? SF.terminal.activeTerm() : null;
        var text = '';
        try { text = entry && entry.term && entry.term.getSelection ? entry.term.getSelection() : ''; } catch (e) { text = ''; }
        if (text) copyText(text); else SF.toast('终端里没有选中文本');
      }, { id: 'terminal.copy', icon: '⧉', rank: 3 })
    ])];
  }
  function ctxRemoteContextGroups(target) {
    const remote=SF.remote;
    const session=remote?.sessionInfo?.();
    const connected=!!session?.connected;
    const add=ctxItem('新建连接…',ctxClickId('remote-new'),{id:'remote.new',glyph:'plus'});
    if(target?.closest?.('#remote-library') || (remote && !document.getElementById('remote-library')?.hidden && !document.getElementById('remote-panel')?.hasAttribute('data-dual'))){
      return [ctxGroup('主机列表',[
        add,
        ctxItem('搜索主机',()=>document.getElementById('remote-search')?.focus(),{id:'remote.find-host',glyph:'search'}),
        ctxItem('刷新主机列表',()=>remote?.refreshHosts?.(),{id:'remote.host-refresh',glyph:'refresh'})
      ])];
    }
    // Switching sessions while a menu is open must not retarget transfers.
    const scoped=fn=>()=>{
      if (!session?.sessionId || session.sessionId!==remote?.currentSessionId?.()) return SF.toast('会话已切换，请重新选择');
      return fn();
    };
    const browser=connected && (remote?.browsing?.()??true);
    return [ctxGroup('远程会话',[
      add,
      ctxItem('刷新目录',scoped(()=>remote.refreshDirectory()),{id:'remote.refresh',glyph:'refresh',disabled:!connected}),
      browser && ctxItem('编辑远程路径',scoped(ctxClickId('remote-edit-path')),{id:'remote.path',glyph:'edit',hint:'Ctrl+L'}),
      ctxItem('上传到远端…',scoped(ctxClickId('remote-upload')),{id:'remote.upload',glyph:'up',rank:2,disabled:!browser}),
      ctxItem('从远端下载…',scoped(ctxClickId('remote-download')),{id:'remote.download',glyph:'down',rank:2,disabled:!browser}),
      ctxItem('在终端打开',scoped(ctxClickId('remote-terminal')),{id:'remote.terminal',glyph:'terminal',rank:3,disabled:!connected}),
      ctxItem('新建 X11 图形终端…',scoped(ctxClickId('remote-x11-terminal')),{id:'remote.x11',glyph:'remote',rank:3,disabled:!connected}),
      !connected && session?.sessionId && ctxItem('重连',scoped(ctxClickId('remote-reconnect')),{id:'remote.reconnect',glyph:'link'}),
      ctxItem(connected||!session?.sessionId?'断开连接':'关闭会话',scoped(ctxClickId('remote-disconnect')),{id:'remote.disconnect',glyph:'power',danger:true,rank:3,disabled:!session?.sessionId})
    ])];
  }
  function ctxAgentContextGroups() {
    return [ctxGroup('AI 助手', [
      ctxItem('新建会话', function () {
        if (SF.agent && SF.agent.newSession) SF.agent.newSession();
      }, { id: 'agent.new-session', icon: '+', hint: '清空当前对话并新开一轮' }),
      ctxItem('会话管理…',ctxClickId('agent-sessions-open'),{id:'agent.sessions',glyph:'annot'}),
      ctxItem('AI 设置…', ctxClickId('agent-settings-open'), { id: 'agent.settings', icon: '⚙', rank: 2 }),
      ctxItem('关闭 AI 面板', function () {
        if (SF.agent && SF.agent.close) SF.agent.close();
      }, { id: 'agent.close', icon: '×', rank: 2 })
    ])];
  }
  function ctxCalcContextGroups() {
    return [ctxGroup('计算器', [
      ctxItem('复制结果', function () {
        if (SF.calc && SF.calc.copyResult) SF.calc.copyResult();
        else SF.toast('计算器未就绪');
      }, { id: 'calc.copy', icon: '⧉', hint: '复制当前结果（当前进制）' }),
      ctxItem('整数模式', function () { if (SF.calc && SF.calc.setMode) SF.calc.setMode('int'); }, { id: 'calc.mode-int', icon: '⌗', rank: 2 }),
      ctxItem('浮点模式', function () { if (SF.calc && SF.calc.setMode) SF.calc.setMode('float'); }, { id: 'calc.mode-float', icon: '≈', rank: 2 }),
      ctxItem('定点模式', function () { if (SF.calc && SF.calc.setMode) SF.calc.setMode('fixed'); }, { id: 'calc.mode-fixed', icon: '⊞', rank: 2 }),
      ctxItem('浮动 / 收回计算器', function () {
        SF.dock?.togglePanelFloat?.('calc');
      }, { id: 'calc.float', icon: '⌖', rank: 3 }),
      ctxItem('关闭计算器', function () { if (SF.calc && SF.calc.close) SF.calc.close(); }, { id: 'calc.close', icon: '×', danger: true, rank: 3 })
    ])];
  }
  function ctxGitContextGroups() {
    var branchEl = document.getElementById('git-branch-name');
    var repoEl = document.getElementById('git-repo-path');
    var branch = branchEl ? String(branchEl.textContent || '').trim() : '';
    var repo = repoEl ? String(repoEl.textContent || '').trim() : '';
    return [ctxGroup('Git', [
      ctxItem('刷新状态', ctxClickId('git-refresh'), { id: 'git.refresh', icon: '⟳' }),
      ctxItem('获取（fetch）', ctxClickId('git-fetch'), { id: 'git.fetch', icon: '⤓', rank: 2 }),
      ctxItem('拉取（pull）', ctxClickId('git-pull'), { id: 'git.pull', icon: '↓', rank: 2 }),
      ctxItem('推送（push）', ctxClickId('git-push'), { id: 'git.push', icon: '↑', rank: 2 }),
      ctxItem('提交…', ctxClickId('git-commit'), { id: 'git.commit', icon: '✓', rank: 2 }),
      ctxItem('复制分支名', function () { if (branch) copyText(branch); else SF.toast('当前没有分支名'); },
        { id: 'git.copy-branch', icon: '⧉', rank: 3, disabled: !branch }),
      ctxItem('复制仓库路径', function () { if (repo) copyText(repo); else SF.toast('当前没有仓库路径'); },
        { id: 'git.copy-repo', icon: '⧉', rank: 3, disabled: !repo })
    ])];
  }

  /* HDL IDE：三个标签各自的常做动作（工程 / 电路图 / 波形图）。 */
  function ctxHdlContextGroups() {
    var h = window.SF && SF.hdl;
    if (!h) return [];
    var st = h._state ? h._state() : null;
    var tab = st && st.tab ? st.tab : 'project';
    var files = h.projectFiles ? h.projectFiles() : [];
    var samples = st && st.wave ? st.wave.samples : 0;
    var groups = [ctxGroup('HDL IDE', [
      ctxItem('打开流程面板', function () { h.show('project'); },
        { id: 'hdl.open-flow', glyph:'run' }),
      ctxItem('清空工程', function () { h.reset(); },
        { id: 'hdl.clear', icon: '⌫', rank: 3, danger: true, disabled: !files.length })
    ])];
    groups.push(ctxGroup('切到', [
      ctxItem('工程', function () { h.show('project'); },
        { id: 'hdl.tab-project', icon: '▤', disabled: tab === 'project' }),
      ctxItem('设计结构', function () { h.show('design'); },
        { id: 'hdl.tab-design', icon: '◇', disabled: tab === 'design' }),
      ctxItem('电路图', function () { h.show('graph'); },
        { id: 'hdl.tab-graph', icon: '◈', rank: 2, disabled: tab === 'graph' }),
      ctxItem('波形图', function () { h.show('wave'); },
        { id: 'hdl.tab-wave', icon: '∿', rank: 2, disabled: tab === 'wave' })
    ]));
    if (tab === 'graph') {
      groups.push(ctxGroup('电路图', [
        ctxItem('运行 / 暂停', function () { h.toggleRun(); }, { id: 'hdl.run', icon: '⏯' }),
        ctxItem('单拍', function () { h.step(); }, { id: 'hdl.step', icon: '⏭', rank: 2 }),
        ctxItem('适应窗口', function () { h.fitView(); }, { id: 'hdl.fit', icon: '⤢', rank: 2 }),
        ctxItem('复制电路图（PNG）', function () { h.copyGraphImage(); },
          { id: 'hdl.copy-graph', icon: '⧉', rank: 3 })
      ]));
    } else if (tab === 'wave') {
      groups.push(ctxGroup('波形图', [
        ctxItem('全览', function () { h.resetWaveView(); },
          { id: 'hdl.wave-fit', icon: '⤢', disabled: !samples }),
        ctxItem('清空波形', function () { h.clearWave(); },
          { id: 'hdl.wave-clear', icon: '⌫', rank: 2, disabled: !samples }),
        ctxItem('复制波形（PNG）', function () { h.copyWaveImage(); },
          { id: 'hdl.copy-wave', icon: '⧉', rank: 3, disabled: !samples })
      ]));
    }
    return groups;
  }

  /* ZiroEDA：iframe 里那套工程的常用动作搬出来，免得每次去点里面。
   * 面板模块没起来时也照样给菜单，点了只提示一句，不弹空白菜单。 */
  /* dock.js 的面板 id 与右键面板名不是一套写法，这里对齐。 */
  var DOCK_CTX_NAME = {
    files: 'files', outline: 'outline', figures: 'figures', annot: 'annot',
    terms: 'terms', registers: 'registers', annex: 'annex', refs: 'refs',
    kb: 'kb', terminal: 'terminal', remote: 'remote', agent: 'agent',
    calc: 'calc', git: 'git', ziro: 'ziro', hdl: 'hdl'
  };
  var DOCK_CTX_PANEL = {
    files: 'files-panel', outline: 'outline-panel', figures: 'figures-panel',
    annot: 'annot-panel', terms: 'terms-panel', registers: 'registers-panel',
    annex: 'annex-panel', refs: 'refs-panel', kb: 'kb-panel',
    terminal: 'terminal-panel', remote: 'remote-panel', agent: 'agent-panel',
    calc: 'calc-modal', git: 'git-panel', ziro: 'ziro-panel', hdl: 'hdl-panel'
  };

  function ctxZiroContextGroups() {
    var z = (window.SF && SF.ziro) || null;
    function call(fn) {
      if (z && typeof z[fn] === 'function') return z[fn]();
      SF.toast('ZiroEDA 面板还没就绪');
      return false;
    }
    /* SF.ziro.state 是对象不是函数（对象里有 url/label），调它只会抛 TypeError */
    var st = null;
    try {
      if (z && typeof z.state === 'function') st = z.state();
      else if (z && z.state) st = z.state;
    } catch (err) { st = null; }
    var url = (st && st.url) || '';
    var label = (st && st.label) || '';
    return [ctxGroup('ZiroEDA', [
      ctxItem('重新加载工程', function () { call('reload'); },
        { id: 'ziro.reload', icon: '⟳', disabled: !!z && !url }),
      ctxItem('打开设计编辑器', function () { call('openEditor'); },
        { id: 'ziro.editor', icon: '✎' }),
      ctxItem('载入示例工程', function () { call('openDemo'); },
        { id: 'ziro.demo', icon: '◱' }),
      ctxItem('复制工程标识', function () {
        if (url) copyText(label || url); else SF.toast('还没有打开工程');
      }, { id: 'ziro.copy-url', icon: '⧉', disabled: !!z && !url })
    ])];
  }

  /* 面板的专属组（不含「重置布局 / 关闭面板」这类面板尾项）。
   * 停靠布局下标签条右键归 dock.js，那条路径要的正是这些专属项，
   * 于是把它单独拎出来，两边共用一份定义，不复制。 */
  function ctxPanelCoreGroups(name, target) {
    var groups;
    if (name === 'terminal') groups = ctxTerminalContextGroups();
    else if (name === 'remote') groups = ctxRemoteContextGroups(target);
    else if (name === 'agent') groups = ctxAgentContextGroups();
    else if (name === 'calc') groups = ctxCalcContextGroups();
    else if (name === 'git') groups = ctxGitContextGroups();
    else if (name === 'hdl') groups = ctxHdlContextGroups();
    else if (name === 'ziro') groups = ctxZiroContextGroups();
    else groups = (name === 'files' ? ctxFileTreeGroups(target)
      : name === 'outline' ? ctxOutlineGroups(target)
        : name === 'figures' ? ctxFigureGroups(target)
          : name === 'annot' ? ctxAnnotationGroups(target)
            : name === 'terms' ? ctxTermGroups(target)
              : name === 'registers' ? ctxRegisterGroups(target)
                : name === 'annex' ? ctxAnnexGroups(target)
                  : name === 'refs' ? ctxRefGroups(target)
      : name === 'kb' ? ctxKbGroups()
      : name === 'editor' ? ctxEditorPanelGroups()
      : []);
    groups = groups.slice();
    if(SF.workbench)groups.push(...SF.workbench.context(name));
    if (name === 'registers') {
      groups.unshift(ctxGroup('寄存器视图', [
        ctxItem('列表视图', function () { setRegView('list'); }, { id: 'registers.view-list', icon: '☰' }),
        ctxItem('地址映射视图', function () { setRegView('map'); }, { id: 'registers.view-map', icon: '▤', rank: 2 })
      ]));
    }
    return groups;
  }

  // Capture the specific row rather than operating on whatever happens to
  // be selected when the popup closes. A virtual row may have been recycled.
  function ctxRowGroup(name,target,event) {
    if(['files','outline','lab-design','hdl'].includes(name)){
      const instance=SF.rtlInstance?.context(target);
      if(instance)return ctxGroup('RTL',[instance]);
    }
    const stale=()=>SF.toast('列表已更新，请重新选择');
    if(name==='kb'){
      const hit=kbMap?.explorer?.target(event);
      if(hit)return ctxGroup(hit.group?'节点组':'关系节点',[
        ctxItem(hit.group?'展开节点组':'查看关联',hit.select,{id:'kb.inspect',glyph:'kb'}),
        !hit.group&&!hit.root && ctxItem('定位到原文',hit.open,{id:'kb.locate'}),
        ctxItem('复制名称',()=>copyText(hit.title),{id:'kb.copy-name'}),
        !hit.group && ctxItem('建立连接…',hit.link,{id:'kb.link'})
      ]);
    }
    if(name==='git'){
      const row=target.closest('.git-row');
      const file=row?.querySelector('.git-check-file')?.dataset.path;
      const toggle=row?.querySelector('.git-stage-toggle');
      if(row && file){
        const use=sel=>()=>row.isConnected&&row.querySelector('.git-check-file')?.dataset.path===file ?
          row.querySelector(sel)?.click():stale();
        return ctxGroup('文件变更',[
          ctxItem('查看差异',use('.git-file'),{id:'git.diff',glyph:'split'}),
          toggle && ctxItem(toggle.title,use('.git-stage-toggle'),{id:'git.stage',glyph:'git',disabled:toggle.disabled}),
          ctxItem('复制相对路径',()=>copyText(file),{id:'git.copy-file'})
        ]);
      }
    }
    if(name==='remote'){
      const host=target.closest('.rm-host,.rm-peer');
      if(host){
        const use=selector=>()=>host.isConnected&&!host.closest('[hidden],.hidden')?host.querySelector(selector)?.click():stale();
        const live=host.matches('.rm-peer'),saved=host.matches('.remote-profile');
        return ctxGroup(live?'已打开的会话':saved?'已保存的主机':'最近连接',[
          ctxItem(live?'切换到此会话':'连接主机',use('.rm-host-main'),{id:'remote.connect-row',glyph:'remote',disabled:host.querySelector('.rm-host-main')?.disabled}),
          saved && ctxItem('编辑连接…',use('[data-act="edit"]'),{id:'remote.edit-row',glyph:'edit'}),
          host.dataset.endpoint && ctxItem('复制连接地址',()=>copyText(host.dataset.endpoint),{id:'remote.copy-host',glyph:'copy'}),
          live && ctxItem(host.dataset.online==='true'?'断开此会话':'关闭此会话',use('[data-act="close"]'),{id:'remote.close-row',glyph:'power',danger:true}),
          !live && ctxItem(saved?'删除连接配置':'从最近连接移除',use(saved?'[data-act="del"]':'[data-act="forget"]'),{id:'remote.remove-host',glyph:'trash',danger:true})
        ]);
      }
      const row=target.closest('.remote-row[data-path]');
      if(row){
        const file=row.dataset.path,session=SF.remote.currentSessionId();
        const use=el=>()=>row.isConnected && row.dataset.path===file && SF.remote.currentSessionId()===session ? el.click():stale();
        const dl=row.querySelector('.remote-dl');
        return ctxGroup('远程文件',[
          ctxItem(row.dataset.dir==='1'?'进入目录':'打开远程文件',use(row),{id:'remote.open-row',glyph:'files'}),
          ctxItem('复制远程路径',()=>copyText(file),{id:'remote.copy-path'}),
          dl && ctxItem('下载到本地…',use(dl),{id:'remote.get-row',disabled:dl.disabled})
        ]);
      }
    }
    if(name==='hdl'){
      const row=target.closest('.hdl-proj-row');
      if(row){
        const path=row.dataset.hdlProjRow,virtual=row.querySelector('.hdl-proj-path')?.textContent==='示例';
        const use=sel=>()=>row.isConnected&&row.dataset.hdlProjRow===path?row.querySelector(sel)?.click():stale();
        return ctxGroup('工程源文件',[
          !virtual && ctxItem('打开源文件',use('.hdl-proj-name'),{id:'hdl.open-row'}),
          ctxItem(virtual?'复制文件名':'复制工程路径',()=>copyText(path),{id:'hdl.copy-path'}),
          ctxItem('从工程移除',use('.hdl-proj-del'),{id:'hdl.remove-row',danger:true,hint:'仅从 HDL 工程清单中移除，保留磁盘文件'})
        ]);
      }
    }
    if(name==='agent'){
      const bubble=target.closest('.agent-bubble');
      if(bubble){
        const selection=window.getSelection();
        const text=selection && !selection.isCollapsed && bubble.contains(selection.anchorNode) && bubble.contains(selection.focusNode)
          ?selection.toString():'';
        const code=target.closest('pre');
        return ctxGroup('消息',[
          text && ctxItem('复制选中文字',()=>copyText(text),{id:'agent.copy-text',hint:'Ctrl+C'}),
          code && ctxItem('复制代码',()=>copyText(code.textContent),{id:'agent.copy-code'}),
          ctxItem('复制这条消息',()=>copyText(bubble.innerText||bubble.textContent),{id:'agent.copy-message'})
        ]);
      }
    }
    return null;
  }

  function ctxPanelContextGroups(name, target) {
    var groups = ctxPanelCoreGroups(name, target).slice();
    var tail = ctxPanelTail(name);
    if (tail) groups.push(tail);
    return groups;
  }
  function ctxDocRange() {
    var sel = window.getSelection();
    var range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (range && doc.contains(range.commonAncestorContainer)) return range.cloneRange();
    if (savedDocRange && doc.contains(savedDocRange.commonAncestorContainer)) return savedDocRange.cloneRange();
    return null;
  }
  function ctxRestoreDocRange(range) {
    doc.focus();
    if (!range) return;
    if (!doc.contains(range.commonAncestorContainer)) return;
    var sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function ctxDocCommand(cmd, range) {
    return function () {
      if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
      ctxRestoreDocRange(range);
      runCommand(cmd);
    };
  }
  function ctxDocAction(action, range) {
    return function () {
      if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
      ctxRestoreDocRange(range);
      action();
    };
  }
  function ctxDocumentGroups(sourceMode) {
    const saveItem=ctxItem('保存', function () { saveNow(true); }, { id: 'doc.save', icon: '⤓', disabled: !current.path });
    if (!isEditable()) return [ctxSecondary(ctxGroup('文档',[saveItem]))];
    return [
      ctxSecondary(ctxGroup('文档', [
        saveItem,
        ctxItem('导出 HTML…', exportHtml, { id: 'doc.export', icon: '⇩', disabled: !current.path }),
        ctxItem('复制评审清单', copyReviewList, { id: 'doc.review-list', icon: '⧉', disabled: !current.path }),
        ctxItem('文档体检', openHealthReport, { id: 'doc.health', icon: '⚕', disabled: !current.path }),
        ctxItem(sourceMode ? '切换到渲染视图' : '切换到源码视图', function () {
          setView(sourceMode ? 'wysiwyg' : 'source');
        }, { id: 'doc.toggle-view', icon: '⇄' }),
        ctxItem('对齐表格', alignTables, { id: 'doc.align-tables', icon: '⇥', disabled: !current.path })
      ]))
    ];
  }
  function ctxDocContextGroups(target) {
    var range = ctxDocRange();
    var text = range ? range.toString() : '';
    var hasSelection = !!(range && !range.collapsed && text);
    var formatRank = hasSelection ? 1 : 2;
    var insertRank = hasSelection ? 2 : 1;
    var selWhen = SF.ctxmenu && SF.ctxmenu.when ? SF.ctxmenu.when.hasSelection : function () { return hasSelection; };
    var groups = [
      ctxGroup('格式', [
        ctxItem('加粗', ctxDocCommand('bold', range), { id: 'doc.bold', disabled: !isEditable(), hint: 'Ctrl+B', rank: formatRank }),
        ctxItem('斜体', ctxDocCommand('italic', range), { id: 'doc.italic', disabled: !isEditable(), hint: 'Ctrl+I', rank: formatRank }),
        ctxItem('下划线', ctxDocCommand('underline', range), { id: 'doc.underline', disabled: !isEditable(), hint: 'Ctrl+U', rank: formatRank }),
        ctxItem('行内代码', ctxDocCommand('code', range), { id: 'doc.inline-code', when: selWhen }),
        ctxItem('高亮', ctxDocCommand('hl', range), { id: 'doc.highlight', when: selWhen })
      ]),
      ctxGroup('选中文字', ctxOnlyWhen([
        ctxItem('笔记…', ctxDocAction(function () { annotations.beginSelection(range, 'note'); }, range), { id: 'doc.note' }),
        ctxItem('加为术语…', ctxDocAction(function () { onSelectionTerm({ quote: text, path: current.path }); }, range), { id: 'doc.term' }),
        ctxItem('引用文献…', ctxDocAction(function () { onSelectionCite({ range: range, quote: text }); }, range), { id: 'doc.cite' }),
        ctxItem('创建锚点', ctxDocAction(function () { createAnchorFromSelection(SF.links.selectionPayload(doc)); }, range), { id: 'doc.anchor' }),
        ctxItem('创建链接…', ctxDocAction(function () {
          var payload = SF.links.selectionPayload(doc);
          if (payload) { openGraphLinkFromSelection(payload); return; }
          openLinkFromSelection({ text: text, quote: text, range: range });
        }, range), { id: 'doc.link' }),
        ctxItem('链接到剪切板', ctxDocAction(function () { linkSelectionToClipboard('to', range); }, range), { id: 'doc.link-to-clip', icon: '↗' }),
        ctxItem('从剪切板链入', ctxDocAction(function () { linkSelectionToClipboard('from', range); }, range), { id: 'doc.link-from-clip', icon: '↙' })
      ], selWhen)),
      ctxGroup('插入', [
        ctxItem('时序图模板', ctxDocCommand('timing', range), { id: 'doc.timing', icon: '⌁', rank: 1, hint: '插入 WaveDrom 时钟/握手时序模板' }),
        ctxItem('表格…', ctxDocCommand('table', range), { id: 'doc.table', rank: insertRank }),
        ctxItem('链接…', ctxDocAction(function () {
          if (!hasSelection) { runCommand('link'); return; }
          var payload = SF.links.selectionPayload(doc);
          if (payload) { openGraphLinkFromSelection(payload); return; }
          openLinkFromSelection({ text: text, quote: text, range: range });
        }, range), { id: 'doc.insert-link', disabled: !isEditable(), rank: insertRank }),
        ctxItem('图片…', ctxDocCommand('image', range), { id: 'doc.image', rank: insertRank }),
        ctxItem('代码块', ctxDocCommand('codeblock', range), { id: 'doc.codeblock', rank: insertRank }),
        ctxItem('题注…', ctxDocCommand('caption', range), { id: 'doc.caption', rank: insertRank }),
        ctxItem('公式…', ctxDocCommand('math', range), { id: 'doc.math', rank: insertRank }),
        ctxItem('水平线', ctxDocCommand('hr', range), { id: 'doc.hr', rank: insertRank }),
        ctxItem('插入寄存器', null, {
          id: 'doc.register',
          icon: '▦',
          rank: insertRank,
          children: [
            ctxItem('寄存器组…', ctxDocAction(function () { beginRegInsert('group'); }, range)),
            ctxItem('寄存器表…', ctxDocAction(function () { beginRegInsert('table'); }, range)),
            ctxItem('寄存器…', ctxDocAction(function () { beginRegInsert('register'); }, range))
          ]
        })
      ]),
      ctxGroup('段落', [
        ctxItem('标题 1', ctxDocCommand('h1', range), { id: 'doc.h1', rank: insertRank }),
        ctxItem('标题 2', ctxDocCommand('h2', range), { id: 'doc.h2', rank: insertRank }),
        ctxItem('引用', ctxDocCommand('quote', range), { id: 'doc.quote', rank: insertRank }),
        ctxItem('无序列表', ctxDocCommand('ul', range), { id: 'doc.ul', rank: insertRank }),
        ctxItem('有序列表', ctxDocCommand('ol', range), { id: 'doc.ol', rank: insertRank })
      ]),
      ctxGroup('剪贴板', [
        ctxItem('剪切', function () {
          if (!hasSelection) return;
          ctxRestoreDocRange(range);
          document.execCommand('cut');
        }, { id: 'doc.cut', icon: '✂', when: selWhen }),
        ctxItem('复制', function () { copyText(text); }, { id: 'doc.copy', icon: '⧉', when: selWhen }),
        ctxItem('粘贴', function () {
          ctxReadClipboard(function (value) {
            if (!isEditable() || (range && !doc.contains(range.commonAncestorContainer))) return;
            ctxRestoreDocRange(range);
            document.execCommand('insertText', false, value);
          });
        }, { id: 'doc.paste', icon: '⇩', disabled: !isEditable() }),
        ctxItem('全选', function () { doc.focus(); selectElementContents(doc); }, { id: 'doc.select-all', icon: '▣' })
      ])
    ];
    if (doc && SF.previewCollapse && doc.querySelector('.sf-collapse')) {
      var heading = target && target.closest ? target.closest('#doc h1, #doc h2, #doc h3, #doc h4, #doc h5, #doc h6') : null;
      var section = heading ? SF.previewCollapse.sectionFor(heading) : null;
      var foldItems = [];
      if (section) {
        var collapsed = SF.previewCollapse.isCollapsed(section);
        foldItems.push(ctxItem(collapsed ? '展开本节' : '折叠本节', function () {
          SF.previewCollapse.toggle(section, !collapsed, { collapsed: previewCollapsedKeys });
        }, { id: 'doc.toggle-section', icon: collapsed ? '▸' : '▾', rank: 1 }));
      }
      foldItems.push(ctxItem('全部折叠', function () {
        SF.previewCollapse.foldAll(doc, { collapsed: previewCollapsedKeys });
      }, { id: 'doc.fold-all', icon: '▾', rank: 1 }));
      foldItems.push(ctxItem('全部展开', function () {
        SF.previewCollapse.unfoldAll(doc, { collapsed: previewCollapsedKeys });
      }, { id: 'doc.unfold-all', icon: '▸', rank: 1 }));
      groups.splice(1, 0, ctxGroup('层级折叠', foldItems));
    }
    return groups.concat(ctxDocumentGroups(false));
  }
  function ctxSourceCommand(cmd, selection) {
    return function () {
      if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
      source.focus();
      if (selection) source.setSelectionRange(selection.start, selection.end);
      runCommand(cmd);
    };
  }
  function ctxSourceContextGroups() {
    var selection = ctxInputSelection(source);
    var hasSelection = !!(selection && selection.end > selection.start);
    var selWhen = function () { return hasSelection; };
    var formatRank = hasSelection ? 1 : 2;
    var insertRank = hasSelection ? 2 : 1;
    var groups = [
      ctxGroup('格式', [
        ctxItem('加粗', ctxSourceCommand('bold', selection), { id: 'source.bold', rank: formatRank }),
        ctxItem('斜体', ctxSourceCommand('italic', selection), { id: 'source.italic', rank: formatRank }),
        ctxItem('下划线', ctxSourceCommand('underline', selection), { id: 'source.underline', rank: formatRank }),
        ctxItem('行内代码', ctxSourceCommand('code', selection), { id: 'source.code', when: selWhen })
      ]),
      ctxGroup('插入', [
        ctxItem('时序图模板', ctxSourceCommand('timing', selection), { id: 'source.timing', icon: '⌁', rank: 1, hint: '插入 WaveDrom 时钟/握手时序模板' }),
        ctxItem('表格…', ctxSourceCommand('table', selection), { id: 'source.table', rank: insertRank }),
        ctxItem('链接…', ctxSourceCommand('link', selection), { id: 'source.link', rank: insertRank }),
        ctxItem('图片…', ctxSourceCommand('image', selection), { id: 'source.image', rank: insertRank }),
        ctxItem('代码块', ctxSourceCommand('codeblock', selection), { id: 'source.codeblock', rank: insertRank }),
        ctxItem('题注…', ctxSourceCommand('caption', selection), { id: 'source.caption', rank: insertRank }),
        ctxItem('公式…', ctxSourceCommand('math', selection), { id: 'source.math', rank: insertRank }),
        ctxItem('水平线', ctxSourceCommand('hr', selection), { id: 'source.hr', rank: insertRank })
      ]),
      ctxGroup('段落', [
        ctxItem('标题 1', ctxSourceCommand('h1', selection), { id: 'source.h1', rank: insertRank }),
        ctxItem('标题 2', ctxSourceCommand('h2', selection), { id: 'source.h2', rank: insertRank }),
        ctxItem('引用', ctxSourceCommand('quote', selection), { id: 'source.quote', rank: insertRank }),
        ctxItem('无序列表', ctxSourceCommand('ul', selection), { id: 'source.ul', rank: insertRank }),
        ctxItem('有序列表', ctxSourceCommand('ol', selection), { id: 'source.ol', rank: insertRank })
      ]),
      ctxGroup('剪贴板', [
        ctxItem('剪切', function () { ctxCutInput(source, selection); }, { id: 'source.cut', icon: '✂', when: selWhen }),
        ctxItem('复制', function () { copyText(hasSelection ? selection.text : source.value); }, { id: 'source.copy', icon: '⧉', when: function () { return hasSelection || !!source.value; } }),
        ctxItem('粘贴', function () { ctxPasteInput(source, selection); }, { id: 'source.paste', icon: '⇩' }),
        ctxItem('全选', function () { source.focus(); source.select(); }, { id: 'source.select-all', icon: '▣' })
      ])
    ];
    return groups.concat(ctxDocumentGroups(true));
  }
  function ctxCodeContextGroups() {
    var codeEl = document.getElementById('code-source');
    const tools=SF.workbench?.extra('editor').filter(item=>item.id.startsWith('code.'))||[];
    return [...(tools.length?[ctxGroup('源码工具',tools)]:[]),...ctxInputContextGroups(codeEl),...ctxDocumentGroups(true)];
  }
  function previewFoldAll() {
    if (!SF.previewCollapse || !preview) return;
    var count = SF.previewCollapse.foldAll(preview, { collapsed: previewCollapsedKeys });
    if (!count) SF.toast('当前渲染没有可折叠的标题');
  }

  function previewUnfoldAll() {
    if (!SF.previewCollapse || !preview) return;
    SF.previewCollapse.unfoldAll(preview, { collapsed: previewCollapsedKeys });
  }

  function ctxPreviewContextGroups(target) {
    var sel = window.getSelection();
    var hasSelection = !!(sel && !sel.isCollapsed && sel.anchorNode && document.getElementById('preview').contains(sel.anchorNode));
    var text = hasSelection ? sel.toString() : '';
    var secondaryRank = hasSelection ? 2 : 1;
    var groups = [];
    var link = target.closest('a[href]');
    if (link) {
      groups.push(ctxGroup('链接', [
        ctxItem('复制链接地址', function () { copyText(link.getAttribute('href') || link.href || ''); }, { id: 'preview.copy-link', icon: '⧉' })
      ]));
    }
    groups.push(ctxGroup('预览', [
      ctxItem('复制选中文字', function () { copyText(text); }, { id: 'preview.copy-selection', icon: '⧉', when: function () { return hasSelection; } }),
      ctxItem('复制全文', function () { copyText(document.getElementById('preview').innerText || ''); }, { id: 'preview.copy-all', icon: '⧉' }),
      ctxItem('全选', function () { selectElementContents(document.getElementById('preview')); }, { id: 'preview.select-all', icon: '▣' }),
      ctxItem('导出 HTML…', exportHtml, { id: 'preview.export', icon: '⇩', disabled: !current.path, rank: secondaryRank }),
      ctxItem('切换到渲染视图', function () { setView('wysiwyg'); }, { id: 'preview.to-wysiwyg', icon: '◉', rank: secondaryRank })
    ]));
    var sections = preview ? preview.querySelectorAll('.sf-collapse') : [];
    if (sections.length && SF.previewCollapse) {
      var heading = target.closest('#preview h1, #preview h2, #preview h3, #preview h4, #preview h5, #preview h6');
      var section = heading ? SF.previewCollapse.sectionFor(heading) : null;
      var foldItems = [];
      if (section) {
        var collapsed = SF.previewCollapse.isCollapsed(section);
        foldItems.push(ctxItem(collapsed ? '展开本节' : '折叠本节', function () {
          SF.previewCollapse.toggle(section, !collapsed, { collapsed: previewCollapsedKeys });
        }, { id: 'preview.toggle-section', icon: collapsed ? '▸' : '▾', rank: 1 }));
      }
      foldItems.push(ctxItem('全部折叠', previewFoldAll, { id: 'preview.fold-all', icon: '▾', rank: 1 }));
      foldItems.push(ctxItem('全部展开', previewUnfoldAll, { id: 'preview.unfold-all', icon: '▸', rank: 1 }));
      groups.splice(1, 0, ctxGroup('层级折叠', foldItems));
    }
    return groups;
  }
  function ctxEditorPanelGroups() {
    if(current.kind==='html'){
      return [ctxGroup('HTML 报告',[
        ctxItem('查找',()=>SF.htmlReader.find(),{id:'editor.find',hint:'Ctrl+F'}),
        ctxItem('刷新报告',()=>findTab(current.path)?.viewerLayer?.__report?.reload(),{id:'report.reload',glyph:'refresh'}),
        !current.temp&&ctxItem('复制路径',()=>copyText(current.remote?.path||current.path),{id:'editor.copy-path',glyph:'copy'})
      ])];
    }
    if(current.kind==='pdf' || current.kind==='image')return ctxMediaContextGroups();
    const groups=ctxTabbarContextGroups();
    if(isEditable()) {
      groups.unshift(ctxGroup('编辑视图',[
        ctxItem('渲染视图',()=>setView('wysiwyg'),{id:'editor.rendered',checked:view==='wysiwyg'}),
        ctxItem('源码视图',()=>setView('source'),{id:'editor.source',checked:view==='source'}),
        ctxItem('并排视图',()=>setView('split'),{id:'editor.split',checked:view==='split'})
      ]));
    }
    if(current.path) {
      const path=current.path;
      groups.unshift(ctxGroup('当前文档',[
        ctxItem('查找',()=>SF.find.openActive(false),{id:'editor.find',hint:'Ctrl+F'}),
        ctxItem('保存',()=>saveNow(true),{id:'editor.save',hint:'Ctrl+S',disabled:!isEditable()&&current.kind!=='code'}),
        ctxItem('复制路径',()=>copyText(path),{id:'editor.copy-path',disabled:!!current.temp})
      ]));
    }
    return groups;
  }
  function ctxSheetGroups(target) {
    const groups=[],row=target.closest('.sheet-row[data-id]');
    const bookmark=target.closest('#toc a[data-bk]');
    const pick=mode=>{ revealPanel('outline');document.querySelector('[data-sheet="'+mode+'"]')?.click(); };
    const label=row?.querySelector('.sheet-jump');
    if(label){
      const text=label.querySelector('em')?.textContent||'';
      const run=fn=>()=>{if(row.isConnected)return fn();SF.toast('结果已刷新，请重新选择标签');};
      groups.push(ctxGroup('电路标签',[
        ctxItem('定位到走线',run(()=>label.click()),{id:'sheet.locate'}),
        ctxItem('放大标签细节',run(()=>label.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))),{id:'sheet.detail'}),
        ctxItem('复制标签名',()=>copyText(text),{id:'sheet.copy'}),
        ctxItem('校对此处…',run(()=>row.querySelector('.sheet-icon')?.click()),{id:'sheet.correct'})
      ]));
    }else if(bookmark){
      const text=bookmark.textContent;
      groups.push(ctxGroup('文档书签',[
        ctxItem('跳转到此书签',()=>bookmark.isConnected&&bookmark.click(),{id:'bookmark.jump'}),
        ctxItem('复制书签名',()=>copyText(text),{id:'bookmark.copy'})
      ]));
    }
    const labels=document.getElementById('sheet-panel')?.hidden===false;
    groups.push(ctxGroup('图纸大纲',[
      ctxItem('文档书签',()=>pick('bookmarks'),{id:'sheet.bookmarks',checked:!labels}),
      ctxItem('电路标签',()=>pick('labels'),{id:'sheet.labels',checked:labels}),
      ctxItem('查找电路标签',()=>{pick('labels');const q=document.getElementById('sheet-search');q?.focus();q?.select();},{id:'sheet.search'})
    ]));
    if(!labels)groups.push(ctxGroup('层级',[
      ctxItem('展开所有层级',()=>ctxOutlineFoldAll(false),{id:'outline.expand-all'}),
      ctxItem('折叠所有层级',()=>ctxOutlineFoldAll(true),{id:'outline.collapse-all',rank:2})
    ]));
    return groups;
  }
  function ctxMediaContextGroups() {
    var groups = [];
    var path = current.path || '';
    var hasImage = current.kind === 'image' && !!imageEl;
    var fileGroup = ctxGroup('文件', [
      ctxItem('复制路径', function () { copyText(path); }, { id: 'media.copy-path', icon: '⧉', disabled: !path }),
      ctxItem('在文件树中显示', function () { workspace.reveal(path); }, { id: 'media.reveal', icon: '⌖', disabled: !path }),
      ctxItem('关闭此文件', function () { closeTab(path); }, { id: 'media.close', icon: '×', disabled: !path })
    ]);
    if (current.kind==='pdf' && pdfViewer) {
      const v=pdfViewer;
      const selected=v.selection?.();
      const act=fn=>()=>{if(pdfViewer===v)return fn();};
      groups.push(ctxGroup('PDF 图纸',[
        selected && ctxItem('复制所选文字',()=>copyText(selected),{id:'pdf.copy',hint:'Ctrl+C'}),
        ctxItem('查找',act(()=>SF.find.open(v,selected||'')),{id:'pdf.find',hint:'Ctrl+F'}),
        ctxItem('电路标签',act(()=>{revealPanel('outline');document.querySelector('[data-sheet="labels"]')?.click();}),{id:'pdf.labels',glyph:'outline'}),
        ctxItem('返回跳转前视图',act(()=>v.goBack()),{id:'pdf.back',disabled:!v.canGoBack(),hint:'Alt+←'}),
        ctxItem('适应宽度',act(()=>v.el.querySelector('.pdfv-fit')?.click()),{id:'pdf.fit'}),
        ctxItem('上一页',act(()=>v.goToPage(v.getPage()-1)),{id:'pdf.prev',disabled:v.getPage()<=1}),
        ctxItem('下一页',act(()=>v.goToPage(v.getPage()+1)),{id:'pdf.next',disabled:v.getPage()>=v.getDocument()?.numPages})
      ]));
      groups.push(ctxSecondary(fileGroup));
    } else if (hasImage) {
      groups.push(ctxGroup('图片', [
        ctxItem('放大', function () { setImageZoom(imageZoom * 1.2); }, { id: 'media.zoom-in', icon: '＋' }),
        ctxItem('缩小', function () { setImageZoom(imageZoom / 1.2); }, { id: 'media.zoom-out', icon: '－' }),
        ctxItem('原始大小', function () { setImageZoom(1); }, { id: 'media.zoom-reset', icon: '◻' })
      ]));
      groups.push(ctxSecondary(fileGroup));
    } else {
      groups.push(fileGroup);
    }
    return groups;
  }

  function openContextMenu(payload,x,y) {
    const state=payload?.groups?payload:{groups:payload||[],zone:'app'};
    const ctx=state.ctx||{};
    const target=ctx.target||state.trigger;
    const panel=state.panel||ctx.panel||target?.closest?.('.dock-pane')?.dataset.panelId||'';
    const zone=state.zone||ctx.zone||'app';
    ctx.zone=zone;
    const root=state.root||ctxMenuEl;
    if(!root || !SF.actionMenu)return false;
    closeContextMenu();
    SF.dock?.closeMenus?.();
    let footer=state.footer||state.groups.find(group=>group?.panelControl);
    const result=SF.ctxmenu.apply(state.groups.filter(group=>!group?.panelControl),ctx);
    // Panel preferences must remain reachable without navigating an unrelated
    // submenu, including the editor group when Dockview hides its single tab.
    if(footer && !state.footer && SF.ctxmenu.smartEnabled()) {
      const secondary=footer.items.filter(item=>item.rank>=2);
      if(secondary.length)result.more.push({...footer,items:secondary});
      footer={...footer,items:footer.items.filter(item=>item.rank<2)};
    }
    SF.panelOptions?.prioritize(panel,result);
    const groups=result.main.slice();
    if(result.more.length){
      const single=result.more.length===1 && result.more[0].items.length===1 && result.more[0].items[0];
      if(!groups.length || (single&&!single.danger&&!single.disabled&&result.stats.main<14)){
        for(const group of result.more){
          const existing=groups.find(g=>g.title===group.title);
          if(existing)existing.items.push(...group.items);
          else groups.push(group);
        }
      }
      else groups.push({items:[{id:'__more',label:'更多操作',glyph:'more',childrenGroups:result.more}]});
    }
    if(footer?.items?.length)groups.push(footer);
    if(!groups.length)return false;
    root.setAttribute('aria-label',state.title||groups[0].title||'操作');
    return SF.actionMenu.show({root,groups,x,y,zone,panel,trigger:target,onClose:state.onClose});
  }
  function closeContextMenu() { SF.actionMenu?.hide(); }
  function ctxCiteGroups(span) {
    return [ctxGroup('引用', [
      ctxItem('删除引用（解除引用）', function () {
        if (!span || !span.parentNode) return;
        var raw = citeSpanRaw(span);
        span.remove();
        current.md = SF.markdown.toMarkdown(doc);
        renderDoc();
        renderPreview();
        markDirty();
        renderCurrentRefs();
        rerenderReferenceViews();
        SF.toast('已解除引用 ' + raw);
      }, { id: 'doc.remove-cite', icon: '×' })
    ])];
  }

  /* 终端：右键菜单复用全局 #context-menu，按 uid 调 SF.terminal 的动作入口。 */
  function ctxTerminalGroups(target) {
    var inst = target && target.closest ? target.closest('.terminal-instance, .terminal-tab') : null;
    var uid = inst && inst.getAttribute ? (inst.getAttribute('data-uid') || '') : '';
    var termApi = window.SF && SF.terminal;
    if(uid&&target.closest('.terminal-tab')){
      const entry=termApi?.terms().find(t=>t.uid===uid);
      if(!entry)return [];
      const run=fn=>()=>termApi.terms().some(t=>t.uid===uid)?fn():SF.toast('终端已关闭');
      const active=termApi.activeTerm()?.uid===uid;
      return [ctxGroup(entry.label,[
        ctxItem('重命名标签',run(()=>termApi.beginRename(uid)),{id:'term.rename',glyph:'edit'}),
        ctxItem('新建同类型终端',run(()=>termApi.duplicate(uid)),{id:'term.duplicate',glyph:'add',disabled:entry.suspended}),
        ctxItem(active&&termApi.splitPanes().length?'合并终端分屏':'并排查看',run(()=>termApi.toggleSplit(active?undefined:uid)),{id:'term.split',glyph:'split',disabled:entry.exited||entry.suspended}),
        ctxItem('关闭终端',run(()=>termApi.closeTerminal(uid)),{id:'term.close',glyph:'close'})
      ])];
    }
    var canCopy = !!(termApi && termApi.hasSelection && termApi.hasSelection(uid));
    function call(name) {
      return function () {
        if (termApi && typeof termApi[name] === 'function') termApi[name](uid);
      };
    }
    return [
      ctxGroup('终端', [
        ctxItem('粘贴', call('pasteClipboard'), { id: 'term.paste', icon: '\u2913' }),
        ctxItem('复制', call('copySelection'), { id: 'term.copy', icon: '\u29c9', disabled: !canCopy }),
        ctxItem('全选', call('selectAllText'), { id: 'term.select-all', icon: '\u25a6' }),
        ctxItem('清空', call('clearTerm'), { id: 'term.clear', icon: '\u232b', rank: 2 })
      ]),
      ctxSecondary(ctxGroup('终端标签', [
        ctxItem('重命名标签', call('beginRename'), { id: 'term.rename', icon: '\u270e' }),
        ctxItem('关闭终端', call('closeTerminal'), { id: 'term.close', icon: '\u00d7', rank: 2 })
      ]))
    ];
  }

  function ctxBuildGroups(target,event) {
    if (!target || !target.closest) return { zone: 'app', groups: ctxAppContextGroups(), ctx: ctxCollectContext(null) };
    if (target.closest('#context-menu') || target.closest('#ctx-submenu')) return null;
    var ctx = ctxCollectContext(target);
    const control=target.closest('textarea,input');
    if(control && !control.closest('.terminal-instance,#source,#code-source,#doc,#preview') &&
        !/^(file|checkbox|radio|range|button|color|submit|reset|hidden)$/.test(control.type||'')) {
      return {zone:'input',groups:ctxInputContextGroups(control),ctx};
    }
    var modal = target.closest('#settings-editor, #annot-editor, #term-editor, #link-editor, #cite-editor');
    if (modal) {
      var modalField = target.closest('input, textarea, select');
      return modalField
        ? { zone: 'input', groups: ctxInputContextGroups(modalField), ctx: ctx }
        : { zone: 'app', groups: ctxAppContextGroups(), ctx: ctx };
    }
    if (target.closest('#tabs .tab,.desk-mirror .tab,[data-desk-file]')) return {zone:'tab',groups:ctxTabContextGroups(target.closest('#tabs .tab,.desk-mirror .tab,[data-desk-file]')),ctx};
    if (target.closest('#editor-tabstrip') || target.id==='workspace')
      return {zone:'panel:editor',groups:ctxPanelContextGroups('editor',target),ctx};
    if (target.closest('#tabbar')) return { zone: 'tabbar', groups: ctxTabbarContextGroups(), ctx: ctx };
    /* 终端必须排在 ctxPanelName 之前：停靠/浮动态下终端都在面板里，否则命中通用面板菜单。 */
    if (target.closest('.terminal-instance') || target.closest('.terminal-tab')) {
      return { zone: 'terminal', groups: ctxTerminalGroups(target), ctx: ctx };
    }
    var panelName = ctxPanelName(target);
    if (panelName) {
      const groups=ctxPanelContextGroups(panelName, target);
      const row=ctxRowGroup(panelName,target,event);
      if(row)groups.unshift(row);
      return {zone:'panel:'+panelName,groups,ctx};
    }
    if (target.closest('#viewer-pane')) return {zone:'media',groups:ctxMediaContextGroups().concat(ctxPanelTail('editor',false)).filter(Boolean),ctx};
    if (target.closest('#code-source')) return { zone: 'code', groups: ctxCodeContextGroups(), ctx: ctx };
    if (target.closest('#source')) {
      ctx.zone = ctx.hasSelection ? 'source:selection' : 'source:caret';
      return { zone: ctx.zone, groups: ctxSourceContextGroups(), ctx: ctx };
    }
    if (target.closest('#preview')) {
      ctx.zone = target.closest('a[href]') ? 'preview:link' : (ctx.hasSelection ? 'preview:selection' : 'preview');
      return { zone: ctx.zone, groups: ctxPreviewContextGroups(target), ctx: ctx };
    }
    var citeSpan = target.closest('#doc .sf-pandoc-cite');
    if (citeSpan) return { zone: 'doc:cite', groups: ctxCiteGroups(citeSpan), ctx: ctx };
    /* 表格优先于图：带题注的表格会被包进 figure.sf-fig，
       以前先命中图分组，导致行/列操作在菜单里根本看不到。 */
    if (target.closest('#doc table')) {
      var tableGroups = ctxTableGroups(target);
      if (target.closest('#doc figure.sf-fig')) {
        tableGroups = tableGroups.concat(ctxFigureGroups(target));
      }
      return { zone: 'doc:table', groups: tableGroups, ctx: ctx };
    }
    if (target.closest('#doc figure.sf-fig, #doc figure.sf-wavedrom')) {
      return { zone: 'doc:figure', groups: ctxFigureGroups(target), ctx: ctx };
    }
    if (target.closest('#doc figure.regmap, #doc .regmap-register')) {
      return { zone: 'doc:register', groups: ctxRegisterGroups(target), ctx: ctx };
    }
    var editorNode = editorNodeFromTarget(target);
    if (editorNode) {
      var nodeGroups = ctxEditorNodeGroups(editorNode);
      if (editorNode.id.indexOf('note:') === 0) nodeGroups = nodeGroups.concat(ctxAnnotationGroups(target));
      return { zone: 'doc:node', groups: nodeGroups, ctx: ctx };
    }
    if (target.closest('#doc mark.annot')) return { zone: 'doc:annotation', groups: ctxAnnotationGroups(target), ctx: ctx };
    if (target.closest('#doc')) {
      ctx.zone = ctx.hasSelection ? 'doc:selection' : 'doc:caret';
      return { zone: ctx.zone, groups: ctxDocContextGroups(target), ctx: ctx };
    }
    var field = target.closest('input, textarea, select');
    if (field) return { zone: 'input', groups: ctxInputContextGroups(field), ctx: ctx };
    if(ctx.panel==='editor')return {zone:'panel:editor',groups:ctxPanelContextGroups('editor',target),ctx};
    return { zone: 'app', groups: ctxAppContextGroups(), ctx: ctx };
  }
  function onContextMenu(event) {
    var target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('.dw-menu')) return;
    if (target.closest('[data-own-context-menu]')) return;
    // xterm has already sent the mouse event to a TUI. Leave Shift+right
    // click and the keyboard menu available for local copy/paste commands.
    if(event.button===2&&!event.shiftKey&&SF.terminal?.reportsMouse?.(target)){
      event.preventDefault();event.stopPropagation();return;
    }
    // Dockview owns only the strip and blank group chrome. A mounted panel
    // routes to the actual field, row, or canvas underneath the pointer.
    if (!target.closest('.desk-mirror .tab,[data-desk-file]')&&
        (target.closest('.dv-tab,.dv-floating-titlebar')||target.closest('.dv-groupview')&&!target.closest('.dock-pane')))return;
    event.preventDefault();
    event.stopPropagation();
    if (target.closest('#kb-canvas')) {
      var graphCtx = ctxCollectContext(target);
      var graphEdge = kbMap && kbMap.edgeContextMenuAt ? kbMap.edgeContextMenuAt(event) : null;
      if (graphEdge) {
        graphCtx.edge = graphEdge;
        graphCtx.zone = 'graph-edge';
        openContextMenu({ zone: 'graph-edge', groups: ctxKbEdgeGroups(graphEdge), ctx: graphCtx }, event.clientX, event.clientY);
        return;
      }
      var graphNode = kbMap && kbMap.contextMenuAt ? kbMap.contextMenuAt(event) : null;
      graphCtx.node = graphNode;
      graphCtx.zone = graphNode ? 'graph-node' : 'graph';
      openContextMenu({ zone: graphCtx.zone, groups: ctxKbGroups(graphNode), ctx: graphCtx }, event.clientX, event.clientY);
      return;
    }
    var built = ctxBuildGroups(target,event);
    if (!built || !built.groups || !built.groups.length) { closeContextMenu(); return; }
    const questions=SF.orb?.group(target);
    if(questions?.length)built.groups.unshift(ctxGroup('AI 助手',questions.map(a=>ctxItem(a.label,a.action,{id:a.id,glyph:'agent',rank:2}))));
    openContextMenu(built, event.clientX, event.clientY);
  }
  function bindContextMenu() {
    if (ctxMenuBound) return;
    ctxMenuBound = true;
    document.addEventListener('contextmenu', onContextMenu, true);
  }

  /* 分级连线开关与图例共用同一状态；图谱未初始化时按默认开启处理。 */
  function syncEdgeSemanticUI() {
    var toggle = document.getElementById('kb-edge-semantic');
    var on = kbMap && kbMap.edgeSemanticEnabled ? kbMap.edgeSemanticEnabled() : true;
    if (toggle) toggle.checked = !!on;
    var legend = document.getElementById('kb-edge-legend');
    if (legend) legend.classList.toggle('hidden', !on);
  }
  function bindUI() {
    bindContextMenu();
    bindEditorScrollbar();
    bindDropImport();
    /* 「体检」按钮由 JS 运行时注入（不改 ui/index.html）：优先链接面板头
       （当前版本已取消「链接」面板，见变更记录），回退到「图表」面板头。
       复用既有 .panel-actions 容器，把「+ 题注」与新按钮一起放进右侧操作区，
       不覆盖 .panel-head 的 space-between 基线，既有按钮位置不变。 */
    (function injectHealthButton() {
      var head = document.querySelector('#links-panel .panel-head') ||
        document.querySelector('#figures-panel .panel-head');
      if (!head || head.querySelector('[data-sf-action="doc.health"]')) return;
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'health-panel-btn';
      button.setAttribute('data-sf-action', 'doc.health');
      button.setAttribute('aria-label', '文档体检');
      button.setAttribute('title', '体检 8 类结构问题（图表 / 断链 / 表格 / 术语 / 资源 / 内部链接 / 端口）');
      button.textContent = '文档体检';
      button.addEventListener('click', function () { openHealthReport(); });
      var actions = head.querySelector('.panel-actions');
      var captionButton = document.getElementById('btn-fig-caption');
      var hasCaption = !!(captionButton && head.contains(captionButton));
      if (!actions && hasCaption) {
        actions = document.createElement('span');
        actions.className = 'panel-actions';
        head.replaceChild(actions, captionButton);
        actions.appendChild(captionButton);
      }
      if (actions) actions.appendChild(button);
      else head.appendChild(button);
    })();
    $$('.view-switch button').forEach(function (button) {
      button.addEventListener('click', function () { setView(button.getAttribute('data-view')); });
    });
    themeSelect.addEventListener('change', function () {
      var theme = SF.applyTheme(themeSelect.value);
      store('sf-desk-theme', theme);
      if (SF.wavedrom && SF.wavedrom.refreshAll) SF.wavedrom.refreshAll();
      if (SF.mermaid && SF.mermaid.refreshAll) SF.mermaid.refreshAll();
      if (SF.regmap && SF.regmap.refreshFigures) SF.regmap.refreshFigures(doc);
      mdHtmlCache = Object.create(null);
      mdHtmlCacheOrder = [];
    });
    /* ---------- 自定义全局背景图 ---------- */
    var bgImageInput = document.getElementById('bg-image-path');
    function applyGlobalBg(raw) {
      var value = String(raw || '').trim();
      var root = document.documentElement;
      if (!value) {
        root.classList.remove('has-bg');
        root.style.removeProperty('--sf-global-bg');
        return '';
      }
      var url = value;
      try {
        if (api.convertFileSrc && !/^(https?:|data:|asset:)/i.test(value)) url = api.convertFileSrc(value);
      } catch (err) {}
      root.style.setProperty('--sf-global-bg', 'url("' + url.replace(/"/g, '\\"') + '")');
      root.classList.add('has-bg');
      return value;
    }
    function refreshGlobalBg() {
      var saved = read('sf-desk-bg-image');
      if (typeof saved !== 'string') saved = '';
      try {
        if (bgImageInput) bgImageInput.value = saved;
        applyGlobalBg(saved);
      } catch (err) {
        console.error('[bg-image] apply failed', err);
      }
    }
    SF.bgImage = { apply: applyGlobalBg, refresh: refreshGlobalBg };
    var bgApply = document.getElementById('btn-bg-image-apply');
    if (bgApply) bgApply.addEventListener('click', function () {
      var value = applyGlobalBg(bgImageInput ? bgImageInput.value : '');
      store('sf-desk-bg-image', value);
      SF.toast(value ? '背景图已应用' : '背景图已清除');
    });
    var bgClear = document.getElementById('btn-bg-image-clear');
    if (bgClear) bgClear.addEventListener('click', function () {
      if (bgImageInput) bgImageInput.value = '';
      applyGlobalBg('');
      store('sf-desk-bg-image', '');
      SF.toast('背景图已清除');
    });
    refreshGlobalBg();
    document.getElementById('btn-open-folder').addEventListener('click', chooseFolder);
    document.getElementById('btn-empty-open').addEventListener('click', chooseFolder);
  document.getElementById('btn-new').addEventListener('click', function () { newFile(); });
  var btnTabNew = document.getElementById('btn-tab-new');
  if (btnTabNew) btnTabNew.addEventListener('click', function () { newFile(); });
    document.getElementById('btn-empty-new').addEventListener('click', function () { newFile(); });
    bindNewFileDialog();
    document.getElementById('btn-refresh').addEventListener('click', async function () {
      await workspace.refresh();
      if (current.path) { await workspace.reveal(current.path); }
    });
    document.getElementById('btn-export-html').addEventListener('click', exportHtml);
    var anchorBtn = document.getElementById('btn-link-anchor');
    if (anchorBtn) anchorBtn.addEventListener('click', addAnchorFromPanel);
    var linkNewBtn = document.getElementById('btn-link-new');
    if (linkNewBtn) linkNewBtn.addEventListener('click', function () { openLinkEditor({}); });
    var linkSave = document.getElementById('link-save');
    if (linkSave) linkSave.addEventListener('click', saveLinkEditor);
    var citeSave = document.getElementById('cite-save');
    if (citeSave) citeSave.addEventListener('click', saveCiteEditor);
    var citeCancel = document.getElementById('cite-cancel');
    if (citeCancel) citeCancel.addEventListener('click', closeCiteEditor);
    var citeExisting = document.getElementById('cite-existing');
    var citeText = document.getElementById('cite-text');
    if (citeExisting && citeText) {
      citeExisting.addEventListener('change', function () {
        if (!citeExisting.value) { citeText.value = ''; return; }
        var md = markdownNow();
        SF.markdown.parseReferences(md).entries.forEach(function (entry) {
          if (SF.citations.cleanKey(entry.key) === citeExisting.value) citeText.value = entry.text;
        });
      });
    }
    var linkCancel = document.getElementById('link-cancel');
    if (linkCancel) linkCancel.addEventListener('click', closeLinkEditor);
    var linkRemove = document.getElementById('link-remove');
    if (linkRemove) linkRemove.addEventListener('click', removeLinkFromEditor);
    var tableSave = document.getElementById('table-save');
    if (tableSave) tableSave.addEventListener('click', saveTableEditor);
    var tableCancel = document.getElementById('table-cancel');
    if (tableCancel) tableCancel.addEventListener('click', closeTableEditor);
    var linkTarget = document.getElementById('link-target');
    var linkUrl = document.getElementById('link-url');
    if (linkTarget && linkUrl) {
      linkTarget.addEventListener('change', function () {
        if (linkTarget.value) linkUrl.value = '';
      });
      linkUrl.addEventListener('input', function () {
        if (linkUrl.value.trim()) linkTarget.value = '';
      });
    }
    document.addEventListener('selectionchange', function () {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var range = sel.getRangeAt(0);
      if (!doc.contains(range.commonAncestorContainer)) return;
      savedDocRange = range.cloneRange();
      savedDocText = sel.isCollapsed ? '' : sel.toString();
    });
    document.addEventListener('keydown', function (event) {
      if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
      var tableModal = document.getElementById('table-editor');
      if (event.key === 'Escape' && tableModal && !tableModal.classList.contains('hidden')) {
        closeTableEditor();
        return;
      }
      if (event.key === 'Enter' && tableModal && !tableModal.classList.contains('hidden') &&
          event.target && (event.target.id === 'table-cols' || event.target.id === 'table-rows')) {
        event.preventDefault();
        saveTableEditor();
        return;
      }
      var modal = document.getElementById('link-editor');
      if (event.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
        closeLinkEditor();
        return;
      }
      if (event.key === 'Enter' && modal && !modal.classList.contains('hidden') &&
          event.target && event.target.id === 'link-url') {
        event.preventDefault();
        saveLinkEditor();
      }
    });
    imageInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(imageInput.files || []);
      imageInput.value = '';
      if (files.length) insertImages(files);
    });


    document.getElementById('img-zoom-in').addEventListener('click', function () {
      setImageZoom(imageZoom + 0.25);
    });
    document.getElementById('img-zoom-out').addEventListener('click', function () {
      setImageZoom(imageZoom - 0.25);
    });
    document.getElementById('img-zoom-reset').addEventListener('click', function () {
      setImageZoom(1);
    });

    document.getElementById('btn-term-add').addEventListener('click', function () {
      openTermEditor({ term: '', def: '', quote: '', path: '' });
    });
    document.getElementById('term-filter').addEventListener('input', function (event) {
      termFilter = event.target.value || '';
      renderTerms();
    });
    $$('#terms-panel .term-export button').forEach(function (button) {
      button.addEventListener('click', function () {
        exportTerms(button.getAttribute('data-format'));
      });
    });
    document.getElementById('btn-annex-add').addEventListener('click', addAnnex);
    var refAddBtn = document.getElementById('btn-ref-add');
    if (refAddBtn) refAddBtn.addEventListener('click', addReference);
    (function () {
      var refImportInput = document.getElementById('ref-import-input');
      var refImportBtn = document.getElementById('btn-ref-import');
      if (refImportBtn && refImportInput) {
        refImportBtn.addEventListener('click', function () { refImportInput.click(); });
        refImportInput.addEventListener('change', onRefImportP1);
      }
      var refExportBtn = document.getElementById('btn-ref-export');
      if (refExportBtn) refExportBtn.addEventListener('click', exportRefLibraryP1);
      var refSearch = document.getElementById('ref-search');
      if (refSearch) refSearch.addEventListener('input', function () {
        if (refPanelTab === 'current') renderCurrentRefs();
        else renderGlobalRefList();
      });
      var refStyle = document.getElementById('ref-style');
      if (refStyle) {
        if (SF.refs) {
          refStyle.innerHTML = '';
          SF.refs.styleOptions().forEach(function (opt) {
            var option = document.createElement('option');
            option.value = opt.id;
            option.textContent = opt.label;
            refStyle.appendChild(option);
          });
          refStyle.value = SF.refs.styleId();
        }
        refStyle.addEventListener('change', function () {
          if (!SF.refs) return;
          SF.refs.setStyle(refStyle.value);
          rerenderReferenceViews();
        });
      }
      var itemSave = document.getElementById('ref-item-save');
      if (itemSave) itemSave.addEventListener('click', saveRefItemFromEditor);
      var itemCancel = document.getElementById('ref-item-cancel');
      if (itemCancel) itemCancel.addEventListener('click', closeRefItemEditor);
      var itemClose = document.getElementById('ref-item-close');
      if (itemClose) itemClose.addEventListener('click', closeRefItemEditor);
    })();
    (function () {
      document.getElementById('btn-kb-settings')?.addEventListener('click',function () {
        openSettings('知识图谱');
      });
      var rescan = document.getElementById('btn-kb-rescan');
      if (rescan) {
        rescan.addEventListener('click', function () {
          if (!kbMap) return;
          kbMap.rescan().catch(function () { SF.toast('重新读取图谱失败'); });
        });
      }
      var fit = document.getElementById('btn-kb-fit');
      if (fit) {
        fit.addEventListener('click', function () {
          if (kbMap) kbMap.resetView();
        });
      }
      var resetLayout = document.getElementById('btn-kb-reset-layout');
      if (resetLayout) {
        resetLayout.addEventListener('click', function () {
          if (kbMap && typeof kbMap.resetLayoutAndSettle === 'function') {
            kbMap.resetLayoutAndSettle();
          }
        });
      }
      var levelBoxes = $$('#settings-editor input[data-level]');
      levelBoxes.forEach(function (box) {
        var level = parseInt(box.getAttribute('data-level'), 10);
        if (kbMap && kbMap.headingLevelVisible) box.checked = kbMap.headingLevelVisible(level);
      });
      var staticBox = document.getElementById('kb-static');
      if (staticBox && kbMap) staticBox.checked = kbMap.staticVisible();
      var dynamicBox = document.getElementById('kb-dynamic');
      if (dynamicBox && kbMap) dynamicBox.checked = kbMap.dynamicVisible();
      var focusBox = document.getElementById('kb-focus-only');
      if (focusBox && kbMap) focusBox.checked = kbMap.focusOnly();
      var fileLayout = document.getElementById('kb-file-layout');
      if (fileLayout && kbMap && kbMap.fileLayout) fileLayout.value = kbMap.fileLayout();
      ['kb-field-reach', 'kb-field-friction', 'kb-field-anchor', 'kb-field-breath'].forEach(function (id) {
        var input = document.getElementById(id);
        if (!input) return;
        input.addEventListener('input', function () {
          var output = document.getElementById(id + '-value');
          if (output) output.textContent = input.value;
          /* 手动改滑杆即进入自定义：否则下一次应用预设会把滑杆值覆盖回去。 */
          markMatrixCustom();
        });
      });
      var graphForceLiveTimer = 0;
      function applyGraphForceLive() {
        clearTimeout(graphForceLiveTimer);
        graphForceLiveTimer = setTimeout(function () {
          applyGraphSettingsFromControls();
          if (kbMap && kbMap.startInteraction) kbMap.startInteraction();
        }, 140);
      }
      ['kb-field-reach', 'kb-field-friction',
       'kb-field-anchor', 'kb-field-breath'].forEach(function (id) {
        var input = document.getElementById(id);
        if (!input) return;
        input.addEventListener('input', applyGraphForceLive);
        input.addEventListener('change', applyGraphForceLive);
      });
      var edgeStyleSelect = document.getElementById('kb-edge-style');
      if (edgeStyleSelect) {
        edgeStyleSelect.addEventListener('change', function () {
          if (kbMap && kbMap.setEdgeStyle) kbMap.setEdgeStyle(edgeStyleSelect.value);
          applyGraphForceLive();
        });
      }
      ['kb-edge-width', 'kb-edge-decay'].forEach(function (id) {
        var input = document.getElementById(id);
        if (!input) return;
        input.addEventListener('input', function () {
          var output = document.getElementById(id + '-value');
          if (output) output.textContent = id === 'kb-edge-width'
            ? Number(input.value).toFixed(1) : Number(input.value).toFixed(2);
          applyGraphForceLive();
        });
        input.addEventListener('change', applyGraphForceLive);
      });
      var paletteSelect = document.getElementById('kb-graph-palette');
      if (paletteSelect) {
        paletteSelect.addEventListener('change', function () {
          if (kbMap && kbMap.setPalette) kbMap.setPalette(paletteSelect.value);
          renderEdgeMatrix();
          applyGraphForceLive();
        });
      }
      ['note', 'cite', 'basic'].forEach(function (kind) {
        var select = document.getElementById('kb-shape-' + kind);
        if (!select) return;
        select.addEventListener('change', function () {
          if (kbMap && kbMap.setNodeShapes) {
            kbMap.setNodeShapes({
              note: (document.getElementById('kb-shape-note') || {}).value,
              cite: (document.getElementById('kb-shape-cite') || {}).value,
              basic: (document.getElementById('kb-shape-basic') || {}).value
            });
          }
          applyGraphForceLive();
        });
      });
      var schemeSelect = document.getElementById('kb-edge-matrix-preset');
      if (schemeSelect) {
        schemeSelect.addEventListener('change', function () {
          if (kbMap && kbMap.setEdgeColorScheme) kbMap.setEdgeColorScheme(schemeSelect.value);
          renderEdgeMatrix();
          applyGraphForceLive();
        });
      }
      var minimapToggle = document.getElementById('kb-minimap-enabled');
      if (minimapToggle) {
        minimapToggle.addEventListener('change', function () {
          if (kbMap && kbMap.setMinimapEnabled) kbMap.setMinimapEnabled(minimapToggle.checked);
          applyGraphForceLive();
        });
      }
      var semanticToggle = document.getElementById('kb-edge-semantic');
      if (semanticToggle) {
        semanticToggle.addEventListener('change', function () {
          if (kbMap && kbMap.setEdgeSemantic) kbMap.setEdgeSemantic(semanticToggle.checked);
          syncEdgeSemanticUI();
          applyGraphForceLive();
        });
      }
      syncEdgeSemanticUI();
      var fieldPresetSelect = document.getElementById('kb-field-preset');
      if (fieldPresetSelect) {
        fieldPresetSelect.addEventListener('change', function () {
          applyFieldPreset(fieldPresetSelect.value);
          applyGraphForceLive();
        });
      }
      var saveFieldPresetBtn = document.getElementById('kb-field-preset-save');
      if (saveFieldPresetBtn) {
        saveFieldPresetBtn.addEventListener('click', async function () {
          if (!kbMap || !kbMap.saveUserFieldPreset) { SF.toast('力场尚未初始化'); return; }
          var nameInput = document.getElementById('kb-field-preset-name');
          var name = nameInput ? String(nameInput.value || '').trim() : '';
          if (!name) {
            SF.toast('先填写预设名称');
            if (nameInput) nameInput.focus();
            return;
          }
          var exists = (kbMap.userFieldPresets ? kbMap.userFieldPresets() : []).some(function (preset) {
            return preset.name === name;
          });
          if (exists && !(await confirmDangerAction('已有同名预设「' + name + '」，覆盖吗？', '覆盖预设'))) return;
          var id = kbMap.saveUserFieldPreset(name);
          if (!id) { SF.toast('保存预设失败'); return; }
          fieldMatrixState.preset = id;
          refreshFieldPresetOptions();
          if (fieldPresetSelect) fieldPresetSelect.value = id;
          if (nameInput) nameInput.value = '';
          syncGraphSettingsControls();
          applyGraphForceLive();
          SF.toast('已保存力场预设「' + name + '」');
        });
      }
      var deleteFieldPresetBtn = document.getElementById('kb-field-preset-delete');
      if (deleteFieldPresetBtn) {
        deleteFieldPresetBtn.addEventListener('click', async function () {
          var current = fieldPresetSelect ? fieldPresetSelect.value : '';
          if (!current || current.indexOf('user:') !== 0) { SF.toast('只有自定义预设可以删除'); return; }
          if (!(await confirmDangerAction('删除这个自定义力场预设？', '删除预设'))) return;
          if (kbMap && kbMap.deleteUserFieldPreset) kbMap.deleteUserFieldPreset(current);
          fieldMatrixState.preset = 'clusters';
          refreshFieldPresetOptions();
          if (fieldPresetSelect) fieldPresetSelect.value = 'clusters';
          syncGraphSettingsControls();
          applyGraphForceLive();
          SF.toast('已删除自定义预设');
        });
      }
      var modeSelect = document.getElementById('kb-motion-mode');
      if (modeSelect) {
        modeSelect.addEventListener('change', function () {
          syncGraphInteractionControls();
          applyGraphForceLive();
        });
      }
      var followBox = document.getElementById('settings-graph-children-follow');
      if (followBox) {
        followBox.addEventListener('change', function () {
          if (kbMap && kbMap.setChildrenFollow) kbMap.setChildrenFollow(followBox.checked);
        });
      }
      syncGraphInteractionControls();
      syncGraphForceOutputs();
      renderFieldMatrix();
      renderEdgeMatrix();
      renderHeadingColorSettings();
    })();
    var figCaptionBtn = document.getElementById('btn-fig-caption');
    if (figCaptionBtn) figCaptionBtn.addEventListener('click', insertCaption);
    bindTermEditor();
    bindTermStyle();
    bindTermTables();
    bindRegisters();

    document.addEventListener('keydown', function (event) {
      if (event.defaultPrevented || event.isComposing || (event.altKey && (event.ctrlKey || event.metaKey))) return;
      if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
        /* 应用撤销只在“刚执行过应用命令”时接管；输入过文字后一律交原生撤销，
           否则点一下面板/工具栏再按 Ctrl+Z 会回退到很早的快照，吞掉中间输入。 */
        var undoState = null;
        var sameAsTop = function (entry) {
          if (undoState === null) undoState = snapshotDocumentState();
          return !!undoState && sameSnapshot(entry, undoState);
        };
        var action = SF.undoPolicy.decide({
          stack: appUndoStack,
          armed: appUndoArmed,
          currentPath: current.path,
          sameAsTop: sameAsTop
        });
        if (action === 'skip') {
          /* 栈顶是面板 pointerdown 留下的空记录：弹出后把这次按键交还原生撤销 */
          SF.undoPolicy.dropNoopEntries(appUndoStack, sameAsTop);
          appUndoArmed = false;
        } else if (action === 'app') {
          event.preventDefault();
          undoAppEdit();
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        var saving = current;
        saveNow(true).then(function (ok) {
          if (ok && current === saving && !dirty && (isEditable() || isCodeDoc())) SF.toast('已保存');
        }).catch(function (err) {
          SF.toast('保存失败：' + (err && err.message ? err.message : err));
        });
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'w') {
        if(event.shiftKey||event.altKey||event.target.closest?.('.xterm,dialog,[role=dialog]'))return;
        if(SF.dock?.contentMode()&&SF.deskTabs?.closeActive()){
          event.preventDefault();return;
        }
        const pane=event.target.closest?.('.dock-pane-body');
        const id=SF.dock?.currentPanel?.();
        if(pane&&id&&id!=='editor'&&!event.target.closest('.dock-host-editor')){
          event.preventDefault();
          if(id==='hdl'&&SF.scope.info().active&&SF.traceNative.active())SF.traceNative.closeCurrent();
          else SF.dock.closePanel(id);
          return;
        }
        if (!current.path) return;
        event.preventDefault();
        closeTab(current.path);
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'e') {
        const pane=event.target.closest?.('.dock-host');
        if ((pane && pane.dataset.panelId!=='editor') || ((current.path || docLoaded) && !canSwitchMarkdownView())) return;
        event.preventDefault();
        toggleEditRender();
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '0') {
        event.preventDefault();
        applyUiZoom(1, true);
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === '=' || event.key === '+')) {
        event.preventDefault();
        applyUiZoom(uiZoom + 0.1, true);
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '-') {
        event.preventDefault();
        applyUiZoom(uiZoom - 0.1, true);
      }
      if ((event.ctrlKey || event.metaKey) && /^(b|i|u)$/.test(event.key.toLowerCase())) {
        /* 渲染视图用浮动工具条；源码/并排视图没有浮动工具条，快捷键仍可加粗/斜体/下划线。 */
        var inDocEditor = view === 'wysiwyg' && doc && doc.contains(document.activeElement);
        var inSourceEditor = (view === 'source' || view === 'split') && source.contains(document.activeElement);
        if (inDocEditor || inSourceEditor) {
          event.preventDefault();
          runCommand({ b: 'bold', i: 'italic', u: 'underline' }[event.key.toLowerCase()]);
        }
      }
      if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        alignTables();
      }
    });
  }

  /* 对齐文档内所有 Markdown 表格的列宽，等价于 VS Code Markdown All in One 的表格格式化。 */
  async function alignTables() {
    if (!isEditable() || current.kind !== 'md') { SF.toast('请先打开一份 Markdown 文档'); return; }
    var md = markdownNow();
    var result = SF.markdown.formatTables(md);
    if (!result.count) { SF.toast('当前文档没有可对齐的表格'); return; }
    if (!result.changed) { SF.toast('表格已对齐，无需调整'); return; }
    var keepScroll = view === 'source' ? source.scrollTop : 0;
    await replaceMarkdown(result.markdown);
    if (view === 'source') source.scrollTop = keepScroll;
    SF.toast('已对齐 ' + result.count + ' 张表格');
  }

  function runCommand(cmd) {
    if (!cmd) return;
    if (cmd === 'fmt-table') { alignTables(); return; }
    if (cmd === 'cite') { openCiteEditor({ mode: 'selection' }); return; }
    if (cmd === 'image') { pickImage(); return; }
    if (cmd === 'slash') { insertSlashTrigger(); return; }
    if (cmd === 'math') { insertMathFormula(); return; }
    if (cmd === 'caption') { insertCaption(); return; }
    if (cmd === 'timing') { insertTimingTemplate(); return; }
    /* 只打开弹窗的命令不能先 markDirty，否则用户还没确认就触发 DOM→Markdown 保存。 */
    if (cmd === 'link') { openLinkEditor({}); return; }
    if (cmd === 'table') { openTableEditor(null, view === 'wysiwyg' ? 'caret' : 'source'); return; }
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    captureAppUndo('编辑');
    if (view === 'wysiwyg') runWysiwygCommand(cmd);
    else runSourceCommand(cmd);
    appUndoArmed = true;
    markDirty();
    scheduleSave();
    scheduleOutline();
    scheduleCount();
  }

  function runWysiwygCommand(cmd) {
    doc.focus();
    if (cmd === 'bold' || cmd === 'italic' || cmd === 'underline') {
      document.execCommand(cmd);
    } else if (cmd === 'hl') {
      if (annotations && annotations.toggleHighlightSelection) annotations.toggleHighlightSelection();
      return;
    } else if (cmd === 'code') {
      var sel = window.getSelection();
      if (!sel || sel.isCollapsed) { SF.toast('请先选中要设为代码的文字'); return; }
      document.execCommand('insertHTML', false, '<code>' + SF.escapeHtml(sel.toString()) + '</code>');
    } else if (cmd === 'h1' || cmd === 'h2' || cmd === 'h3' || cmd === 'h4' || cmd === 'p' || cmd === 'quote') {
      document.execCommand('formatBlock', false, cmd === 'quote' ? 'blockquote' : cmd);
    } else if (cmd === 'ul' || cmd === 'ol') {
      /* 直接对标题执行列表命令会把标题拆成「空标题 + 列表」，标题文字随之丢失；
         先把当前标题块降为正文，再插入列表。 */
      var block = currentBlockEl();
      if (block && /^H[1-6]$/.test(block.tagName)) {
        document.execCommand('formatBlock', false, 'p');
      }
      document.execCommand(cmd === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
    } else if (cmd === 'table') {
      openTableEditor(null, 'caret');
      return;
    } else if (cmd === 'codeblock') {
      insertCodeBlockHtml();
    } else if (cmd === 'link') {
      openLinkEditor({});
    } else if (cmd === 'hr') {
      document.execCommand('insertHTML', false, '<hr><p><br></p>');
    }
  }

  function runSourceCommand(cmd) {
    if (cmd === 'bold') wrapSourceSelection('**');
    else if (cmd === 'italic') wrapSourceSelection('*');
    else if (cmd === 'underline') wrapSourceSelection('<u>', '</u>');
    else if (cmd === 'hl') { SF.toast('高亮请在渲染视图使用'); return; }
    else if (cmd === 'code') wrapSourceSelection('`');
    else if (cmd === 'h1') toggleHeading(1);
    else if (cmd === 'h2') toggleHeading(2);
    else if (cmd === 'h3') toggleHeading(3);
    else if (cmd === 'h4') toggleHeading(4);
    else if (cmd === 'p') stripHeading();
    else if (cmd === 'quote') prefixLines('quote');
    else if (cmd === 'ul') prefixLines('ul');
    else if (cmd === 'ol') prefixLines('ol');
    else if (cmd === 'table') { openTableEditor(null, 'source'); return; }
    else if (cmd === 'codeblock') insertSourceText('\n\n```text\n\n```\n');
    else if (cmd === 'link') openLinkEditor({});
    else if (cmd === 'hr') insertSourceText('\n\n---\n\n');
  }

  function buildTableHtml(cols, rows) {
    var html = '<table><thead><tr>';
    for (var c = 0; c < cols; c++) html += '<th><br></th>';
    html += '</tr></thead><tbody>';
    for (var r = 1; r < rows; r++) {
      html += '<tr>';
      for (var c2 = 0; c2 < cols; c2++) html += '<td><br></td>';
      html += '</tr>';
    }
    html += '</tbody></table><p><br></p>';
    return html;
  }
  function buildTableMarkdown(cols, rows) {
    function cells(value, count) {
      var out = '|';
      for (var i = 0; i < count; i++) out += ' ' + (value == null ? '' : value) + ' |';
      return out;
    }
    var lines = [cells('', cols), cells('---', cols)];
    for (var r = 1; r < rows; r++) lines.push(cells('', cols));
    return '\n\n' + lines.join('\n') + '\n\n';
  }

  var tablePending = null;
  function openTableEditor(block, mode) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    var modal = document.getElementById('table-editor');
    if (!modal) return;
    if (mode === 'caret') rememberCaret();
    tablePending = {
      block: block || null, mode: mode || 'caret',
      after: mode === 'slash' && !!block && block.textContent.trim() !== '',
      start: source.selectionStart, end: source.selectionEnd
    };
    document.getElementById('table-cols').value = '3';
    document.getElementById('table-rows').value = '4';
    modal.classList.remove('hidden');
    var cols = document.getElementById('table-cols');
    if (cols) { cols.focus(); cols.select && cols.select(); }
  }
  function closeTableEditor() {
    var modal = document.getElementById('table-editor');
    if (modal) modal.classList.add('hidden');
    tablePending = null;
  }
  function ensureTableFigureCaption(table) {
    if (!table || table.nodeName !== 'TABLE' || !table.parentNode) return null;
    var parent = table.parentNode;
    if (parent.classList && parent.classList.contains('sf-fig')) return parent;
    var figure = document.createElement('figure');
    figure.className = 'sf-fig';
    figure.setAttribute('data-fig-kind', 'table');
    parent.insertBefore(figure, table);
    figure.appendChild(table);
    var caption = document.createElement('figcaption');
    caption.textContent = '数据表';
    figure.appendChild(caption);
    if (SF.markdown && SF.markdown.numberFigures) SF.markdown.numberFigures(doc);
    return figure;
  }

  function saveTableEditor() {
    if (!tablePending) return;
    captureAppUndo('插入/编辑表格');
    var cols = Math.max(1, Math.min(12, parseInt(document.getElementById('table-cols').value, 10) || 3));
    var rows = Math.max(1, Math.min(30, parseInt(document.getElementById('table-rows').value, 10) || 4));
    var pending = tablePending;
    tablePending = null;
    var modal = document.getElementById('table-editor');
    if (modal) modal.classList.add('hidden');
    if (pending.mode === 'source') {
      source.setRangeText(buildTableMarkdown(cols, rows) + '\n\n^ 表 数据表\n', pending.start, pending.end, 'end');
      current.md = source.value;
      mdDirty = false;
      markDirty();
      scheduleSave();
      scheduleOutline();
      if (view === 'split') renderPreview();
      source.focus();
    } else if (pending.mode === 'slash' && pending.block && pending.block.parentNode) {
      var table = pending.after
        ? insertHtmlAfter(pending.block, buildTableHtml(cols, rows))
        : replaceBlock(pending.block, buildTableHtml(cols, rows));
      ensureTableFigureCaption(table);
      var th = table && table.querySelector('th');
      if (th) selectElementContents(th);
      markDirty();
      scheduleSave();
      scheduleOutline();
      scheduleCount();
    } else {
      restoreCaret();
      var tableCount = doc.querySelectorAll('table').length;
      document.execCommand('insertHTML', false, buildTableHtml(cols, rows));
      var tables = doc.querySelectorAll('table');
      var inserted = tables[Math.min(tableCount, tables.length - 1)];
      ensureTableFigureCaption(inserted);
      var th2 = inserted ? inserted.querySelector('th') : null;
      if (th2) selectElementContents(th2);
      markDirty();
      scheduleSave();
      scheduleOutline();
      scheduleCount();
    }
    SF.toast('已插入 ' + rows + '×' + cols + ' 表格');
    appUndoArmed = true;
    refreshLiveFigureRefs(doc);
  }

  function insertCodeBlockHtml() {
    const marker='dw-fence-'+Date.now();
    doc.ownerDocument.execCommand('insertHTML',false,'<pre id="'+marker+'"><code><br></code></pre><p><br></p>');
    const pre=doc.querySelector('#'+marker);
    if(pre){pre.removeAttribute('id');pre.setAttribute('data-dw-fence','');focusStartOf(pre.querySelector('code')||pre)}
  }

  async function insertTimingTemplate() {
    if (!isEditable() || current.kind !== 'md') { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (view === 'wysiwyg' && !window.WaveDrom && SF.features) {
      var owner = current;
      try { await SF.features.load('wave'); }
      catch (err) { SF.toast(err.message); return; }
      if (current !== owner) return;
    }
    captureAppUndo('插入时序图');
    var body = [
      '{',
      '  "signal": [',
      '    {"name": "clk",  "wave": "p......."},',
      '    {"name": "req",  "wave": "0.1...0."},',
      '    {"name": "ack",  "wave": "0...1.0."},',
      '    {"name": "data", "wave": "x..=.=.x", "data": ["D0", "D1"]}',
      '  ]',
      '}'
    ].join('\n');
    var captionText = '';
    try {
      var figureNo = SF.markdown.parseFigures(markdownNow()).length + 1;
      captionText = '图 ' + figureNo + ' 握手时序';
    } catch (e) { captionText = '图 握手时序'; }
    if (view === 'wysiwyg') {
      /* 直接插入已渲染的 figure：避免 contentEditable 把 code 块的首字符挪到块外。 */
      var sel = window.getSelection();
      var range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      var fig = SF.wavedrom && SF.wavedrom.renderFigure ? SF.wavedrom.renderFigure(body) : null;
      if (fig) {
        fig.classList.add('sf-fig');
        fig.setAttribute('data-fig-kind', 'timing');
        var timingNo = $$('figure.sf-wavedrom', doc).length + 1;
        fig.id = 'fig-timing-' + timingNo;
        fig.setAttribute('data-fig-no', String(timingNo));
        var caption = document.createElement('figcaption');
        caption.textContent = captionText;
        fig.appendChild(caption);
      }
      if (fig && range && doc.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        range.insertNode(fig);
        var spacer = document.createElement('p');
        spacer.innerHTML = '<br>';
        if (fig.parentNode) fig.parentNode.insertBefore(spacer, fig.nextSibling);
        range.setStart(spacer, 0);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else if (fig) {
        doc.appendChild(fig);
        var tail = document.createElement('p');
        tail.innerHTML = '<br>';
        doc.appendChild(tail);
      }
    } else {
      insertSourceText('\n\n~~~wavedrom\n' + body + '\n~~~\n\n^ ' + captionText + '\n\n');
    }
    markDirty();
    scheduleSave();
    appUndoArmed = true;
    refreshLiveFigureRefs(doc);
    SF.toast('已插入时序图模板与题注');
  }

  function insertMathFormula() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    rememberCaret();
    var input = window.prompt('输入 LaTeX 公式（行内）；用 $$…$$ 包裹可插入独立公式', '');
    if (input === null) return;
    var tex = input.trim();
    if (!tex) return;
    var display = false;
    if (/^\$\$[\s\S]*\$\$$/.test(tex)) {
      display = true;
      tex = tex.slice(2, -2).trim();
    }
    if (!tex) return;
    captureAppUndo('插入公式');
    if (view === 'wysiwyg') {
      restoreCaret();
      var html = '<span class="sf-math" contenteditable="false" data-tex="' +
        SF.math.encodeTex(tex) + '" data-display="' + (display ? '1' : '0') + '"></span>';
      document.execCommand('insertHTML', false, html);
      if (SF.math) SF.math.renderIn(doc);
    } else {
      insertSourceText(display ? '\n\n$$\n' + tex + '\n$$\n\n' : '$' + tex + '$');
    }
    markDirty();
    scheduleSave();
    SF.toast(display ? '已插入独立公式' : '已插入行内公式');
  }

  function pickImage() {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    rememberCaret();
    imageInput.value = '';
    imageInput.click();
  }

  function rememberCaret() {
    var sel = window.getSelection();
    if (sel && sel.rangeCount && sel.anchorNode && doc.contains(sel.anchorNode)) {
      lastRange = sel.getRangeAt(0).cloneRange();
    }
  }
  function restoreCaret() {
    doc.focus();
    if (lastRange && doc.contains(lastRange.startContainer)) {
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(lastRange);
    }
  }

  function imageFiles(data) {
    var files = [];
    if (!data) return files;
    if (data.items) {
      for (var i = 0; i < data.items.length; i++) {
        var item = data.items[i];
        if (item.kind === 'file' && /^image\//.test(item.type)) {
          var file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    }
    if (!files.length && data.files) {
      for (var j = 0; j < data.files.length; j++) {
        if (/^image\//.test(data.files[j].type)) files.push(data.files[j]);
      }
    }
    return files;
  }

  function readDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('读取图片失败')); };
      reader.readAsDataURL(file);
    });
  }

  async function persistImage(file,owner,valid) {
    var dataUrl=await readDataUrl(file);
    if (!valid()) return null;
    if (api.available && owner.path) {
      var ext=(file.type.split('/')[1] || 'png').toLowerCase();
      if (ext==='jpeg') ext='jpg';
      if (ext==='svg+xml') ext='svg';
      var base64=dataUrl.slice(dataUrl.indexOf(',')+1);
      return api.saveAsset(owner.path,'image.'+ext,base64);
    }
    return dataUrl;
  }

  async function insertImages(files) {
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档');return; }
    var owner=current,inDoc=view==='wysiwyg';
    var range=inDoc && lastRange && doc.contains(lastRange.startContainer) ? lastRange.cloneRange() : null;
    var valid=inDoc ? documentTicket() : inputTicket(source,ctxInputSelection(source));
    var rels=[];
    for (var i=0;i<files.length && valid();i++) {
      try {
        var rel=await persistImage(files[i],owner,valid);
        if (rel) rels.push(rel);
      } catch (err) { SF.toast('图片保存失败：'+(err && err.message ? err.message : err)); }
    }
    if (!valid() || (range && !doc.contains(range.commonAncestorContainer))) {
      SF.toast('文档或插入位置已改变，未插入图片');
      return;
    }
    if (!rels.length) return;
    captureAppUndo('插入图片');
    if (inDoc) {
      if (range) ctxRestoreDocRange(range);
      else doc.focus();
      var html = rels.map(function (rel) {
        var src = /^data:/.test(rel) ? rel : assetUrl(rel);
        return '<figure class="sf-fig" data-fig-kind="image">' +
          '<img src="' + SF.escapeHtml(src) + '" data-rel-src="' + SF.escapeHtml(rel) + '" alt="图片">' +
          '<figcaption>图片</figcaption></figure>';
      }).join('');
      document.execCommand('insertHTML', false, html + '<p><br></p>');
      if (SF.markdown && SF.markdown.numberFigures) SF.markdown.numberFigures(doc);
      refreshLiveFigureRefs(doc);
      var paragraphs = $$('p', doc);
      var last = paragraphs[paragraphs.length - 1];
      if (last) focusEnd(last);
    } else {
      var text = rels.map(function (rel) { return '![图片](' + rel + ')\n\n^ 图片'; }).join('\n\n');
      insertSourceText('\n\n' + text + '\n\n');
    }
    markDirty();
    scheduleSave();
    scheduleOutline();
    appUndoArmed = true;
    SF.toast(api.available && owner.path ? '图片已保存到 assets/' : '已插入图片');
  }

  doc.addEventListener('paste', function (event) {
    if(codeBlockInput?.paste(event))return;
    var files = imageFiles(event.clipboardData);
    if (files.length) {
      event.preventDefault();
      rememberCaret();
      insertImages(files);
      return;
    }
    var text = event.clipboardData && event.clipboardData.getData('text/plain');
    if (text) {
      event.preventDefault();
      document.execCommand('insertText', false, text);
    }
  });
  source.addEventListener('paste', function (event) {
    var files = imageFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    insertImages(files);
  });
  doc.addEventListener('dragover', function (event) {
    if (event.dataTransfer && imageFiles(event.dataTransfer).length) event.preventDefault();
  });
  doc.addEventListener('drop', function (event) {
    var files = imageFiles(event.dataTransfer);
    if (!files.length) return;
    event.preventDefault();
    if (document.caretRangeFromPoint) {
      var range = document.caretRangeFromPoint(event.clientX, event.clientY);
      if (range) {
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
    rememberCaret();
    insertImages(files);
  });
  source.addEventListener('dragover', function (event) {
    if (event.dataTransfer && imageFiles(event.dataTransfer).length) event.preventDefault();
  });
  source.addEventListener('drop', function (event) {
    var files = imageFiles(event.dataTransfer);
    if (!files.length) return;
    event.preventDefault();
    insertImages(files);
  });

  /* ---------- source helpers ---------- */
  function insertSourceText(text) {
    source.focus();
    var start = source.selectionStart;
    var end = source.selectionEnd;
    source.setRangeText(text, start, end, 'end');
    source.dispatchEvent(new Event('input'));
  }
  function wrapSourceSelection(marker, markerEnd) {
    source.focus();
    var endMark = markerEnd || marker;
    var start = source.selectionStart;
    var end = source.selectionEnd;
    var value = source.value;
    if (start === end) {
      source.setRangeText(marker + endMark, start, end, 'start');
      source.setSelectionRange(start + marker.length, start + marker.length);
    } else {
      var selected = value.slice(start, end);
      source.setRangeText(marker + selected + endMark, start, end, 'select');
      source.setSelectionRange(start + marker.length, end + marker.length);
    }
    source.dispatchEvent(new Event('input'));
  }
  function lineRange() {
    var value = source.value;
    var start = source.selectionStart;
    var end = source.selectionEnd;
    var lineStart = value.lastIndexOf('\n', start - 1) + 1;
    var lineEnd = value.indexOf('\n', end);
    if (lineEnd < 0) lineEnd = value.length;
    return { start: lineStart, end: lineEnd, value: value };
  }
  function applyLines(transform) {
    source.focus();
    var r = lineRange();
    var lines = r.value.slice(r.start, r.end).split('\n');
    var changed = lines.map(function (line, i) { return transform(line, i, lines); }).join('\n');
    source.setRangeText(changed, r.start, r.end, 'select');
    source.dispatchEvent(new Event('input'));
  }
  function toggleHeading(level) {
    var prefix = new Array(level + 1).join('#');
    applyLines(function (line) {
      var match = line.match(/^(#{1,6})\s+/);
      if (match && match[1].length === level) return line.replace(/^#{1,6}\s+/, '');
      return prefix + ' ' + line.replace(/^#{1,6}\s+/, '');
    });
  }
  function stripHeading() {
    applyLines(function (line) { return line.replace(/^#{1,6}\s+/, ''); });
  }
  function prefixLines(kind) {
    applyLines(function (line, index) {
      if (kind === 'quote') {
        return /^>\s?/.test(line) ? line.replace(/^>\s?/, '') : '> ' + line;
      }
      var clean = line.replace(/^([-*+]\s+|\d+\.\s+)/, '');
      if (kind === 'ul') return /^[-*+]\s+/.test(line) ? clean : '- ' + clean;
      return /^\d+\.\s+/.test(line) ? clean : (index + 1) + '. ' + clean;
    });
  }
  function listIndentUnit(value, lineStart) {
    var before = value.slice(0, lineStart).replace(/\s+$/, '');
    var nl = before.lastIndexOf('\n');
    var prev = nl >= 0 ? before.slice(nl + 1) : before;
    var match = prev.match(/^[ \t]*((?:[-*+]|\d+[.)]))[ \t]+/);
    if (!match) return 2;
    return match[1].length + 1;
  }
  function indentSourceListLine(event) {
    var value = source.value;
    var start = source.selectionStart;
    var end = source.selectionEnd;
    var lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    var lineEnd = value.indexOf('\n', end);
    if (lineEnd < 0) lineEnd = value.length;
    var line = value.slice(lineStart, lineEnd);
    if (!/^[ \t]*(?:[-*+]|\d+[.)])\s+/.test(line)) return false;
    var unit = listIndentUnit(value, lineStart);
    if (event.shiftKey) {
      var leading = line.match(/^[ \t]+/);
      if (!leading) return true;
      var remove = leading[0].charAt(0) === '\t' ? 1 : Math.min(unit, leading[0].length);
      source.setRangeText('', lineStart, lineStart + remove, 'preserve');
      start = Math.max(lineStart, start - remove);
      end = Math.max(lineStart, end - remove);
    } else {
      var pad = new Array(unit + 1).join(' ');
      source.setRangeText(pad, lineStart, lineStart, 'preserve');
      start += unit;
      end += unit;
    }
    source.setSelectionRange(start, end);
    source.dispatchEvent(new Event('input'));
    return true;
  }
  source.addEventListener('keydown', function (event) {
    if (event.key === 'Tab') {
      event.preventDefault();
      if (indentSourceListLine(event)) return;
      insertSourceText('  ');
    }
  });

  /* ---------- slash commands ---------- */
  function currentBlockEl() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var node = sel.getRangeAt(0).startContainer;
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    var block = el && el.closest ? el.closest('p,div,h1,h2,h3,h4,li,blockquote,td,th') : null;
    return block && doc.contains(block) ? block : null;
  }
  function focusEnd(el) {
    if (!el) return;
    doc.focus();
    var range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function selectElementContents(el) {
    doc.focus();
    var range = document.createRange();
    range.selectNodeContents(el);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function replaceBlock(block, html) {
    var holder = document.createElement('div');
    holder.innerHTML = html;
    var first = holder.firstElementChild;
    var fragment = document.createDocumentFragment();
    while (holder.firstChild) fragment.appendChild(holder.firstChild);
    block.parentNode.replaceChild(fragment, block);
    return first;
  }
  function setBlockTag(block, tag) {
    doc.focus();
    var sel = window.getSelection();
    var range = document.createRange();
    range.selectNodeContents(block);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('formatBlock', false, tag);
    var now = currentBlockEl();
    if (now) {
      doc.focus();
      if (/^H[1-6]$/.test(now.tagName)) {
        applyDocHeadingNumbers();
        /* 空标题（只有占位 <br>）把光标放到标题内开头：写在 <br> 之前，
           序列化不会留下前导硬换行。非空标题保持原光标位置。 */
        if (!headingPlainText(now) && !headingHasEmbed(now)) focusStartOf(now);
      } else {
        focusEnd(now);
      }
    }
    if (!now || now.tagName.toLowerCase() !== tag) {
      /* 极端情况下 formatBlock 不生效：保留原内容换标签，不能把文字清空。 */
      var el = document.createElement(tag === 'p' ? 'p' : tag);
      while (block.firstChild) el.appendChild(block.firstChild);
      if (!el.firstChild) el.innerHTML = '<br>';
      block.parentNode.replaceChild(el, block);
      focusEnd(el);
    }
  }
  function insertStyled(block, tag, text) {
    block.innerHTML = '';
    var el = document.createElement(tag);
    el.textContent = text;
    block.appendChild(el);
    selectElementContents(el);
  }
  function tableHtml() {
    var rows = '';
    for (var i = 0; i < 2; i++) rows += '<tr><td></td><td></td><td></td></tr>';
    return '<table><thead><tr><th>列 1</th><th>列 2</th><th>列 3</th></tr></thead><tbody>' +
      rows + '</tbody></table><p><br></p>';
  }
  function insertHtmlAfter(el, html) {
    var holder = document.createElement('div');
    holder.innerHTML = html;
    var first = holder.firstElementChild;
    var fragment = document.createDocumentFragment();
    while (holder.firstChild) fragment.appendChild(holder.firstChild);
    el.parentNode.insertBefore(fragment, el.nextSibling);
    return first;
  }
  function blockTextRange(block) {
    var range = document.createRange();
    range.selectNodeContents(block);
    return range;
  }
  function selectedBlockRange(context, block) {
    if (context && context.selection && doc.contains(context.selection.startContainer)) {
      return context.selection.cloneRange();
    }
    return blockTextRange(block);
  }
  function wrapInlineTag(range, tag) {
    if (!range || range.collapsed) return false;
    var fragment = range.extractContents();
    var el = document.createElement(tag);
    el.appendChild(fragment);
    range.insertNode(el);
    var after = document.createRange();
    after.setStartAfter(el);
    after.collapse(true);
    var sel = window.getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(after); }
    return true;
  }

  function wrapInlineCode(range, block) {
    if (range.collapsed) return;
    var fragment = range.extractContents();
    if (fragment.querySelector && fragment.querySelector('p,div,li,ul,ol,table,pre,blockquote,h1,h2,h3,h4,h5,h6')) {
      SF.toast('行内代码不能包住块级内容');
      return;
    }
    var code = document.createElement('code');
    code.appendChild(fragment);
    range.insertNode(code);
    var after = document.createRange();
    after.setStartAfter(code);
    after.collapse(true);
    var sel = window.getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(after); }
  }

  function executeSlashCommand(id, block, context) {
    if (!block || !block.isConnected || block === doc) {
      block = currentBlockEl();
      if (!block) {
        SF.toast('请把光标放在正文段落内再使用 / 命令');
        return;
      }
    }
    var selection = context && context.selection && doc.contains(context.selection.startContainer)
      ? context.selection.cloneRange() : null;
    var hasSelection = !!(selection && !selection.collapsed);
    var targetRange = selection || blockTextRange(block);
    if (id === 'reggroup' || id === 'regtable' || id === 'reg') {
      beginRegInsert(id === 'reggroup' ? 'group' : (id === 'regtable' ? 'table' : 'register'));
      return;
    }
    if (/^h[1-6]$/.test(id)) {
      setBlockTag(block, id);
    } else if (id === 'p' || id === 'quote') {
      setBlockTag(block, id === 'p' ? 'p' : 'blockquote');
    } else if (id === 'ul' || id === 'ol') {
      if (/^H[1-6]$/.test(block.tagName)) setBlockTag(block, 'p');
      focusEnd(block);
      document.execCommand(id === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
    } else if (id === 'bold' || id === 'italic' || id === 'strike' || id === 'underline') {
      doc.focus();
      var tag = id === 'bold' ? 'strong' : (id === 'italic' ? 'em' : (id === 'strike' ? 'del' : 'u'));
      wrapInlineTag(targetRange, tag);
      if (!hasSelection) focusEnd(block);
    } else if (id === 'code') {
      wrapInlineCode(targetRange, block);
    } else if (id === 'hl' || id === 'note') {
      if (!annotations || !annotations.beginSelection) { SF.toast('标注模块未就绪'); return; }
      annotations.beginSelection(targetRange, id === 'note' ? 'note' : 'hl');
      return;
    } else if (id === 'anchor') {
      var info = annotations && annotations.rangeInfo ? annotations.rangeInfo(targetRange) : null;
      if (info) createAnchorFromSelection(info);
      else if (!hasSelection) addAnchorFromPanel();
      else SF.toast('节点需要选择同一段落内的文字');
      return;
    } else if (id === 'codeblock') {
      var codeHtml = '<pre data-dw-fence=""><code><br></code></pre><p><br></p>';
      var codePre = block.textContent.trim() ? insertHtmlAfter(block, codeHtml) : replaceBlock(block, codeHtml);
      var code = codePre && codePre.querySelector('code');
      if (code) focusStartOf(code);
    } else if (id === 'table') {
      openTableEditor(block, 'slash');
      return;
    } else if (id === 'fmt-table') {
      alignTables();
      return;
    } else if (id === 'image') {
      pickImage();
      return;
    } else if (id === 'caption') {
      insertCaption();
      return;
    } else if (id === 'link') {
      if (hasSelection) {
        openLinkEditor({ text: selection.toString(), quote: selection.toString(), range: selection });
      } else {
        openLinkEditor({});
      }
      return;
    } else if (id === 'cite') {
      var citeInfo = annotations && annotations.rangeInfo ? annotations.rangeInfo(targetRange) : null;
      if (citeInfo) savedDocRange = citeInfo.range;
      openCiteEditor({ mode: 'selection' });
      return;
    } else if (id === 'math') {
      insertMathFormula();
      return;
    } else if (id === 'hr') {
      var hrHtml = '<hr><p><br></p>';
      var hr = block.textContent.trim() ? insertHtmlAfter(block, hrHtml) : replaceBlock(block, hrHtml);
      var p = hr && hr.nextElementSibling;
      if (p) focusEnd(p);
    }
    try { refreshDocDecorations(); } catch (e) { console.error('refreshDocDecorations', e); }
    markDirty();
    scheduleSave();
    scheduleOutline();
    scheduleCount();
  }
  function captureDocSelection() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    if (!range || !doc.contains(range.startContainer) || !doc.contains(range.endContainer)) return null;
    /* 使用 live Range 而不是记录 offset：后续插入/删除编号 span、表格手柄时，
       Range 会随 DOM 变化自动调整边界，避免光标跳到标题编号前面。 */
    return range.cloneRange();
  }
  function restoreDocSelection(snapshot) {
    if (!snapshot || !doc) return false;
    if (!doc.contains(snapshot.startContainer) || !doc.contains(snapshot.endContainer)) return false;
    try {
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(snapshot);
      return true;
    } catch (e) {
      return false;
    }
  }
  function withDocSelection(fn) {
    var snapshot = captureDocSelection();
    try { fn(); }
    finally { if (snapshot) restoreDocSelection(snapshot); }
  }

  function refreshDocDecorations() {
    if (!doc) return;
    withDocSelection(function () {
      applyDocHeadingNumbers();
      if (SF.tableResize) SF.tableResize.enhance(doc);
      if (SF.listmap) SF.listmap.enhance(doc);
    });
    if (view === 'split') schedulePreview();
    if (kbMap) scheduleNodeGraph(40, true);
  }
  function insertSlashTrigger() {
    if (view !== 'wysiwyg') { SF.toast('斜杠命令请在渲染视图中使用'); return; }
    if (!isEditable()) { SF.toast('请先打开一份 Markdown 文档'); return; }
    doc.focus();
    var sel = window.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed && doc.contains(sel.anchorNode)) {
      /* 有选区时交给 slash 的选择模式：不破坏选区，弹出菜单。 */
      var keyEvent;
      try {
        keyEvent = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
      } catch (e) { keyEvent = null; }
      if (keyEvent) doc.dispatchEvent(keyEvent);
      return;
    }
    var block = currentBlockEl();
    if (!block) {
      document.execCommand('insertHTML', false, '<p>/</p>');
      block = currentBlockEl();
      if (block) focusEnd(block);
    }
    document.execCommand('insertText', false, '/');
    slash.onInput();
  }

  function focusEndOf(el) {
    if (!el) return;
    doc.focus();
    var range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    var sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function findListItem(event) {
    var li = event.target.closest ? event.target.closest('li') : null;
    if (li) return li;
    var sel = window.getSelection();
    var node = sel && sel.anchorNode;
    var el = node && (node.nodeType === 3 ? node.parentNode : node);
    return el && el.closest ? el.closest('li') : null;
  }
  function contentStartRange(el) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var first = null;
    while (walker.nextNode()) {
      var node = walker.currentNode;
      var holder = node.parentElement;
      var nearestList = holder && holder.closest ? holder.closest('ul,ol') : null;
      if (nearestList && nearestList !== el.parentElement) continue;
      first = node;
      break;
    }
    var range = document.createRange();
    if (first) {
      range.setStart(first, 0);
    } else {
      range.selectNodeContents(el);
    }
    range.collapse(true);
    return range;
  }
  function caretAtListItemStart(li) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    var caret = sel.getRangeAt(0);
    if (!li.contains(caret.startContainer)) return false;
    var start = contentStartRange(li);
    return caret.compareBoundaryPoints(Range.START_TO_START, start) <= 0;
  }
  function focusStartOf(el) {
    doc.focus();
    var range = contentStartRange(el);
    var sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function indentListItem(li, outdent, atStart) {
    if (!li || li.tagName !== 'LI') return false;
    var list = li.parentElement;
    if (!list || (list.tagName !== 'UL' && list.tagName !== 'OL')) return false;
    /* 列表项已经由浏览器自动编号，手写的 “2. ” 只是用户按 Markdown 习惯打进来的；
       缩进前去掉，避免出现“1. xxx / 2. 2. xxx”的重复编号。 */
    var firstText = li.firstChild;
    if (firstText && firstText.nodeType === 3) {
      firstText.nodeValue = firstText.nodeValue.replace(/^\s*\d+[.)]\s+/, '');
    }
    if (outdent) {
      var parentLi = list.parentElement;
      if (!parentLi || parentLi.tagName !== 'LI') return false;
      var grand = parentLi.parentElement;
      if (!grand || (grand.tagName !== 'UL' && grand.tagName !== 'OL')) return false;
      grand.insertBefore(li, parentLi.nextSibling);
      if (!list.querySelector('li')) list.parentNode.removeChild(list);
    } else {
      var prev = li.previousElementSibling;
      if (!prev || prev.tagName !== 'LI') return false;
      var sub = prev.lastElementChild;
      if (!sub || (sub.tagName !== 'UL' && sub.tagName !== 'OL')) {
        sub = document.createElement(list.tagName);
        prev.appendChild(sub);
      }
      sub.appendChild(li);
    }
    markDirty();
    scheduleSave();
    scheduleNodeGraph(40, true);
    if (atStart) focusStartOf(li); else focusEndOf(li);
    return true;
  }
  /* ---------- table / code keyboard ---------- */
  doc.addEventListener('keydown', function (event) {
    if(event.defaultPrevented||composing||event.isComposing||event.keyCode===229)return;
    if(codeBlockInput?.key(event))return;
    if (automd && automd.handleKeyDown(event)) return;
    if (event.key === 'Tab') {
      if(event.ctrlKey||event.metaKey||event.altKey||!isEditable()||doc.inert||view!=='wysiwyg'||
         event.target.closest?.('input,textarea,button,select,[contenteditable=false]'))return;
      // WebView2 sends keydown to the article, not the cell, token or
      // paragraph at the caret. Use the selection in its owning window.
      const sel=doc.ownerDocument.getSelection();
      if(!sel?.rangeCount||!doc.contains(sel.anchorNode)||!doc.contains(sel.focusNode))return;
      const cursor=sel.anchorNode.nodeType===3?sel.anchorNode.parentElement:sel.anchorNode;
      if(cursor.closest?.('[contenteditable=false]'))return;
      const cell=cursor.closest?.('td,th');
      const item=cursor.closest?.('li');
      if(cell){
        event.preventDefault();
        const cells=$$('td,th',cell.closest('table'));
        const next=cells[cells.indexOf(cell)+(event.shiftKey?-1:1)];
        if(next)selectElementContents(next);
      }else if(item){
        event.preventDefault();
        indentListItem(item,event.shiftKey);
      }else if(!event.shiftKey){
        event.preventDefault();
        // insertText in a collapsing paragraph substitutes NBSPs in
        // WebView2. This small editable run retains four actual spaces and
        // is part of the browser's native undo/redo history.
        doc.ownerDocument.execCommand('insertHTML',false,'<span style="white-space:pre-wrap">    </span>');
      }
      return;
    }
    if (event.key === 'Backspace' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.isComposing) {
      var bsItem = findListItem(event);
      if (bsItem && doc.contains(bsItem) && !(event.target.closest && event.target.closest('td,th')) && caretAtListItemStart(bsItem)) {
        var bsList = bsItem.parentElement;
        var parentLi = bsList && bsList.parentElement;
        /* 子列表项开头按 Backspace：提升一级，而不是和上一项合并。 */
        if (parentLi && parentLi.tagName === 'LI') {
          event.preventDefault();
          indentListItem(bsItem, true, true);
          return;
        }
      }
    }
  });

  /* ---------- export ---------- */
  async function exportHtml() {
    if (!isEditable() || !current.path) { SF.toast('请先打开一份 Markdown 文档'); return; }
    if (!api.available) { SF.toast('导出需要桌面端'); return; }
    if (await saveNow(true) === false) return;
    await ensureDocCss();
    var articleHtml;
    var anns = [];
    if (view === 'wysiwyg') {
      refreshTermHighlights();
      articleHtml = SF.regmap?.exportContent ? SF.regmap.exportContent(doc) : doc.innerHTML;
      anns = annotations.getList();
    } else {
      var holder = document.createElement('div');
      holder.innerHTML = await SF.markdown.renderAsync(current.md);
      SF.markdown.ensureHeadingIds(holder);
      numberHeadings(holder, headingNumbering, headingSkipH1, true);
      rewriteImages(holder);
      wrapTermsIn(holder);
      articleHtml = holder.innerHTML;
    }
    var table = activeTermTable();
    var html = await SF.exporter.buildHtml({
      title: current.title,
      html: articleHtml,
      annotations: anns,
      terms: terms,
      termStyle: termStyle,
      termTableName: table ? table.name : '',
      theme: read('sf-desk-theme') || (SF.DEFAULT_THEME || 'dark-modern'),
      docCss: docCss,
      hoverCss: cssStore.previews,
      docPath: current.path
    });
    try {
      var out = await api.exportHtml(current.path, html);
      SF.toast('已导出：' + displayPath(out));
    } catch (err) {
      SF.toast('导出失败：' + (err && err.message ? err.message : err));
    }
  }

  /* 滚动根对其它模块的只读接口（大纲高亮等需要"当前滚到哪"的模块用它，
     避免各自写死 window.scrollY —— 停靠态 window 永远是 0，见 scrollRoot 注释）。 */
  window.SF.scroll = {
    top: scrollTop,
    max: scrollMax,
    originY: scrollOriginY,
    to: scrollToY,
    root: scrollRoot,
    rebind: function () { rebindDocScroll(); }
  };

  /* find.js 需要在「渲染视图」下按 Ctrl+H 时先切到源码视图（替换只对 textarea 生效） */
  window.SF.setView = setView;
  window.SF.ctx = {
    open: openContextMenu,
    hide: closeContextMenu,
    panelTail:ctxPanelTail
  };

  window.SF.appActions = {
    copyText,
    async openAtlasSource(file,token){
      if(workspaceChanging||!['atlas_top.sv','atlas_csr.sv','capture_lane.sv'].includes(file))return;
      const scope=tabScopeSeq,owner=++openProgressSeq;
      const valid=()=>!workspaceChanging&&scope===tabScopeSeq&&owner===openProgressSeq;
      let tab=tabs.find(t=>t.temp&&t.atlas===file);
      if(!tab){
        const response=await fetch('assets/atlas/'+file);
        if(!response.ok)throw Error('内置示例源文件不可用');
        const md=await response.text();
        if(!valid()||!md.includes('module '+file.slice(0,-3)))return;
        if((dirty||current.pendingSave)&&!await flushBeforeLeave())return;
        if(!valid())return;
        tab={path:'temp://'+(++tempSeq)+'/'+file,fileName:file,title:file,kind:'code',temp:true,atlas:file,
          savedMd:md,md,dirty:false,file:new File([md],file,{type:'text/plain'})};
        tabs.push(tab);
      }
      if(await activateTab(tab.path)===false||!token||current.path!==tab.path)return;
      const lines=tab.md.split('\n'),index=lines.findIndex(s=>s.includes(token));
      if(index>=0)await SF.appActions.openDocAtLine(tab.path,index,{kind:'hdl',column:lines[index].indexOf(token),width:token.length});
    },
    activeDocument:()=>current.path,
    agentTabs(){
      return tabs.filter(t=>!t.temp&&!t.remote).map(t=>({
        path:t.path,kind:t.kind,active:t.path===current.path,
        dirty:!!(t.dirty||t.pendingSave||t.recovered||t.path===current.path&&(dirty||current.pendingSave||composing)),
      }));
    },
    async agentCommitted(path,root){
      if(workspaceChanging||workspace.getRoot()!==root)return;
      if(tabs.some(t=>t.path===path))await SF.appActions.reloadAfterGitChange(path);
      if(workspaceChanging||workspace.getRoot()!==root)return;
      SF.hdlDesign?.invalidate();
      document.dispatchEvent(new CustomEvent('sf:source-committed',{detail:{path,paths:[path]}}));
      await workspace.refresh();
    },
    mapContext:()=>({path:current.path||'',kind:current.kind,view,remote:!!current.remote,
      ext:current.path?SF.extname(current.path):'',lang:current.kind==='code'?codeLangOf(current.path):'markdown',
      tab:findTab(current.path)||current,source,codeSource,doc,preview,outline,pdf:pdfViewerPath===current.path?pdfViewer:null,
      jumpPage(page){return withVisibleEditor(()=>pdfViewer?.goToPage(page))},
      jumpElement(node){return withVisibleEditor(()=>scrollToElement(node))},
      withEditor:withVisibleEditor}),
    documentLanguage:path=>codeLangOf(path),
    async comparisonText(path){
      const t=findTab(path);
      if(!t||!['code','md'].includes(t.kind)||workspaceChanging)return null;
      if(t.suspended&&!await resumeTab(t))return null;
      if(!tabs.includes(t)||workspaceChanging)return null;
      if(current.path===path)captureCurrent();
      return t.md;
    },
    captureDeskFiles,restoreDeskFiles,
    mergeDeskFiles(files){
      if(workspaceChanging)return;
      const root=workspace.getRoot();
      for(const file of files){
        const t=sessionPlaceholder(root,{file});
        if(!t||t.kind==='binary')continue;
        const existing=findTab(t.path);
        if(existing)owners(existing).add(deskMode());else tabs.push(t);
      }
      renderTabs();
    },
    documentTabs:()=>visibleTabs().map(t=>({path:t.path,title:t.title||SF.basename(t.path),kind:t.kind,dirty:t.dirty,preview:t.preview,temp:!!t.temp,remote:t.remote?{mode:t.remote.mode,label:t.remote.label}:null,suspended:!!t.suspended,atlas:t.atlas})),
    activateDocument:activateTab,closeDocument:closeTab,closeFileViews,moveDocument:moveTab,retainDocument:retainTab,
    openSettings: openSettings,
    withVisibleEditor: withVisibleEditor,
    engineeringDirty: engineeringDirty,
    showRegisterSpace(){revealPanel('registers');setRegView('map');},
    // Iframes cannot retain browsing contexts across documents. Re-open a
    // saved diagram only after a checked save of the same logical file.
    editorWindowMove(){
      const owner=current,diagram=owner.kind==='drawio',circuit=owner.kind==='circuit';
      if(!diagram&&!circuit)return null;
      return (async()=>{
        const path=owner.path;
        if(!path||owner.remote||owner.temp||!(diagram?SF.drawio:SF.circuitLab)?.ready())
          throw Error('请等待画布加载完成并保存到当前工作区，再移动编辑区');
        if(!await flushBeforeLeave()||owner!==current||owner.path!==path)
          throw Error('画布正在保存或文件已切换，保留原窗口');
        const raw=await api.readTextFile(path);
        if(current!==owner||!releaseEngineeringEditor())throw Error('画布有未保存的改动，保留原窗口');
        return ()=>{
          if(current!==owner)return;
          if(diagram)SF.drawio.open(path,raw);
          else SF.circuitLab.open(path).catch(e=>SF.toast(String(e)));
        };
      })();
    },
    codeState() {
      if(!isCodeDoc()) return null;
      return {path:current.path,root:workspace.getRoot(),language:codeLangOf(current.path),label:codeLabelOf(current.path),
        remote:!!current.remote,temp:!!current.temp,editor:codeSource.editor,host:codeSource,
        value:codeSource.value,offset:codeSource.selectionStart,end:codeSource.selectionEnd,dirty:dirty||!!current.pendingSave};
    },
    saveCode(){if(isCodeDoc())return saveNow(true);},
    async applySourceEdits(root,changes){
      if(workspaceChanging||workspace.getRoot()!==root)throw Error('工程已切换，重构未应用');
      const key=p=>p.replace(/\\/g,'/').replace(/^\/\/\?\//,'').toLowerCase();
      const byPath=new Map(changes.map(f=>[key(f.path),f]));
      const touched=tabs.filter(t=>byPath.has(key(t.path))&&!t.remote&&!t.temp&&!t.suspended);
      for(const tab of touched){
        if(tab.kind!=='code'||tab.dirty||tab.recovered||(tab.path===current.path&&(dirty||current.pendingSave)))
          throw Error('请先保存 '+SF.basename(tab.path)+' 再重新分析');
      }
      const saved=await api.invoke('apply_code_edits',{changes});
      if(workspaceChanging||workspace.getRoot()!==root)return saved;
      ++writeSerial;
      for(const tab of tabs){
        const item=byPath.get(key(tab.path));
        if(!item||tab.remote||tab.temp||tab.suspended||tab.dirty||tab.recovered||tab.kind!=='code')continue;
        if(tab.path===current.path){
          if(dirty||current.pendingSave||normDocText(codeSource.value)!==normDocText(item.expected))continue;
          current.md=current.savedMd=item.content;
          current.watchSignature=null;
          const offset=codeSource.selectionStart;
          const scroll=codeSource.scrollTop;
          if(codeSource.editor)codeSource.editor.reset(item.content);
          else codeSource.value=item.content;
          codeSource.setSelectionRange(offset,offset);
          codeSource.scrollTop=scroll;
          SF.codeDesk?.bind();renderCodeHighlight();updateCodeLines();updateCodeCounts();
        }
        tab.md=tab.savedMd=item.content;
      }
      SF.hdlDesign?.invalidate();
      renderTabs();
      document.dispatchEvent(new CustomEvent('sf:source-committed',{detail:{paths:changes.map(f=>f.path)}}));
      return saved;
    },
    switchWorkspace: switchWorkspace,
    workspaceSettled: function () { return workspaceTask || Promise.resolve(); },
    /* 停靠面板标签/内容区右键（dock.js 的 showTabMenu 调）：返回该面板的专属菜单组。
     * 空白组与面板页签使用面板级操作，正文中的右键操作使用实际命中的内容。 */
    dockPanelGroups: function (id) {
      if (id==='editor') return [...ctxEditorPanelGroups(),...(SF.workbench?.context(id)||[])];
      var name = DOCK_CTX_NAME[id] || '';
      if (!name) return SF.workbench?.context(id)||[];
      var panel = document.getElementById(DOCK_CTX_PANEL[id] || '');
      try {
        return ctxPanelCoreGroups(name, panel || document.body) || [];
      } catch (err) {
        return [];
      }
    },
    /* PKG-3/3B：停靠工具条的分段视图按钮走这里（appActions 原本没有 setView 出口） */
    setView: function (mode) { return setView(mode); },
    getView: function () { return view; },
    canSwitchMarkdownView,
    refreshAddress(){document.getElementById('reg-map')?.classList.remove('hidden');renderRegMap();},
    /* PKG-2/2.9：面板初次挂载后绑定滚动监听 */
    rebindDocScroll: function () { rebindDocScroll(); },
    /* 拖拽/resize 热路径降载：deferrer 工厂 + 收尾计数（tools/test-resize-perf.js 用注入的
       假 rAF/计时器验证「拖拽中不跑重活、结束恰好一次收尾、rAF 合并」）。 */
    resizePerf: {
      createDeferrer: createResizeDeferrer,
      isBusy: function () { return resizeBusy(); },
      stats: function () { return { catchUps: resizeCatchUps, pending: resizeDeferrer.pending() }; }
    },
    revealPanel: revealPanel,
    openRemoteDoc: openRemoteDoc,
    liveRemoteTab:(session,path)=>tabs.find(t=>t.remote?.sessionId===session&&t.remote.path===path),
    remoteBusy:(session,path)=>tabs.some(t=>t.remote?.sessionId===session&&(t.remote.path===path||t.remote.path.startsWith(path+'/'))),
    remoteOverlay:(session,path)=>{
      const t=tabs.find(t=>t.remote?.sessionId===session&&t.remote.path===path);
      if(!t)return null;
      if(t.path===current.path&&dirty)return isCodeDoc()?codeSource.value:markdownNow();
      return t.dirty?t.md:null;
    },
    closeRemoteSession: closeRemoteSession,
    remoteOffline, restoreRemoteSession,
    getWorkspaceRoot: function () { return workspace.getRoot(); },
    revealLocalDirectory:path=>workspace.reveal(path),
    /* 文件树等模块要自己弹右键菜单、按路径打开文件 */
    openContextMenu: function (groups, x, y) { openContextMenu(groups, x, y); },
    ctxItem: ctxItem,
    ctxGroup: ctxGroup,
    openDocByPath: function (path) { return openFile(path); },
    /* v1.44.0 D.1-A：工作区检索结果跳转（line 为 0 基行号） */
    // Read only after an explicit user action. The PDF viewer and editor
    // controls are shared by tabs and can still hold an inactive document.
    assistantSource: async function (what) {
      var path=current.path, kind=current.kind, tab=findTab(path);
      if (!path || !tab) return null;
      var origin={path:path,kind:kind,temporary:!!(tab.temp||tab.remote)};
      if (what==='identity') return origin;
      if (kind==='pdf' && pdfViewerPath===path && pdfViewer) {
        var viewer=pdfViewer, page=viewer.getPage();
        if(what==='selection') return null;
        var file=viewer.getDocument();
        if(!file) return null;
        var data=await (await file.getPage(page)).getTextContent();
        if (viewer!==pdfViewer || current.path!==path) return null;
        origin.hit={kind:'pdf',page:page};
        origin.text=data.items.map(function (item) {return item.str+(item.hasEOL?'\n':' ');}).join('');
        return origin;
      }
      if (kind!=='md' && kind!=='code') return null;
      if (what==='selection') {
        if (kind==='md' && view==='wysiwyg') return null;
        var input=kind==='code'?codeSource:source;
        var start=input.selectionStart, end=input.selectionEnd;
        if (!(end>start)) return null;
        var body=input.value, line=1, offset=0;
        while (offset<start) {
          var pos=body.indexOf('\n',offset);
          if(pos<0 || pos>=start) break;
          line++; offset=pos+1;
        }
        origin.text=body.slice(start,end);
        origin.hit={kind:'code',line:line,column:start-offset,width:end-start};
      } else {
        origin.text=kind==='code'?codeSource.value:markdownNow();
      }
      return origin;
    },
    searchBuffers: function () {
      var overlays=new Map();
      tabs.forEach(function (tab) {
        if (!tab.dirty || tab.temp || tab.remote || (tab.kind!=='md' && tab.kind!=='code')) return;
        var value=tab.path===current.path ? (tab.kind==='code'?codeSource.value:markdownNow()) : tab.md;
        if (typeof value==='string') overlays.set(tab.path,value);
      });
      return overlays;
    },
    openDocAtLine: async function (path, line, match) {
      captureNavLocation();
      await openFile(path);
      path=SF.remoteWorkspace?.tabPath(path)||path;
      if (current.path !== path) return false;
      if (match && match.kind === 'file') return true;
      if (current.kind === 'pdf') {
        var pdf=pdfViewerPath===path && pdfViewer;
        if (!pdf || !match || !match.page) return false;
        if (pdf.ready && !await pdf.ready) return false;
        if (current.path !== path || pdf!==pdfViewer) return false;
        if (!match.box) { pdf.goToPage(match.page);return true; }
        var b=match.box;
        const term=match.text?.slice(match.mark,match.mark+match.width);
        const labelText=match.labelText || (term && SF.pdfLabels?.targetKey(term));
        return pdf.goToDestination([match.page-1,{name:'FitR',left:b[0],top:match.height-b[1],width:b[2],height:b[3]}],
          {schematicLabel:true,labelText,ocr:match.ocr});
      }
      if (current.kind !== 'md' && current.kind !== 'code') return false;
      if (isEditable() && view==='wysiwyg') await setView('source');
      // Let the tab restore its saved selection before applying this explicit jump.
      await new Promise(function (resolve) {requestAnimationFrame(resolve);});
      if (current.path!==path || !(line>=0)) return false;
      var input=isCodeDoc()?codeSource:source;
      var col=match && match.column || 0;
      var len=match && Number.isFinite(match.width)?match.width:null;
      if (input.editor) {
        input.editor.atLine(line);
        var start=input.selectionStart,end=input.selectionEnd;
        if (len!=null) input.editor.reveal(Math.min(end,start+col),Math.min(end,start+col+len));
        return true;
      }
      var body=input.value,offset=0;
      for (var row=0;row<line;row++) {
        offset=body.indexOf('\n',offset)+1;
        if (!offset) return false;
      }
      var stop=body.indexOf('\n',offset);
      if (stop<0) stop=body.length;
      input.focus();
      input.setSelectionRange(Math.min(stop,offset+col),len==null?stop:Math.min(stop,offset+col+len));
      var height=parseFloat(getComputedStyle(input).lineHeight)||22;
      input.scrollTop=Math.max(0,line*height-input.clientHeight/3);
      if (input===codeSource) {codeLines.scrollTop=input.scrollTop;syncCodeScroll();}
      return true;
    },
    refreshWorkspace: function () { return workspace.refresh(); },
    insertCircuitCard: function (path) { insertCircuitCard(path); },
    /* v1.33.0 D.3：终端「插入验证记录」的落库出口（block 由 terminal.js 按模板生成） */
    insertValidationRecord: function (block) { return appendValidationRecord(block); },
    refreshCircuitCard: function (path) { refreshCircuitCard(path); },
    prepareGitSwitch: async function () {
      if (workspaceChanging || !await flushProjectFiles()) throw Error('当前编辑尚未保存，已取消 Git 切换');
    },
    reloadAfterGitChange: async function (changedPath) {
      const scope=tabScopeSeq, owner=current, originalEdit=owner.edit;
      const sameRoot=()=>scope===tabScopeSeq && !workspaceChanging;
      let missed=0, refresh=null;
      for (const tab of tabs.slice()) {
        if (!sameRoot()) return;
        if (typeof changedPath==='string'&&tab.path!==changedPath) continue;
        if (tab.temp || tab.remote || tab.suspended || tab.dirty || tab.pendingSave) continue;
        if (tab.kind!=='md' && tab.kind!=='code') {
          if(tab.kind==='html')SF.viewerPersist?.drop(tab);
          if (tab.kind==='pdf' && tab.viewerLayer) {
            tab.pdfState=tab.viewerLayer.__viewer?.snapshot?.() || tab.pdfState;
            SF.viewerPersist?.drop(tab);
          }
          if (owner.path===tab.path) refresh=tab;
          continue;
        }
        const path=tab.path, saved=tab.savedMd;
        try {
          const md=await api.readDoc(path);
          if (!sameRoot()) return;
          if (tab.dirty || tab.pendingSave || saved!==tab.savedMd || tab.path!==path ||
              findTab(path)!==tab || (current.path===path && (dirty||current.pendingSave))) continue;
          if (tab.savedMd!==md) releaseTabDom(tab);
          tab.md=tab.savedMd=md;
          if (tab.kind==='md') tab.title=titleFromMarkdown(md,path);
          if (current.path===path && current===owner) refresh=tab;
        } catch {
          // Keep a readable copy until the user chooses to close it. A future
          // save still checks against the last bytes read from disk.
          missed++;
        }
      }
      if (!sameRoot()) return;
      if (refresh && owner===current && originalEdit===owner.edit && !dirty && !owner.pendingSave) {
        await showTab(refresh);
      } else renderTabs();
      if (missed) SF.toast(missed+' 个文件暂时无法读取，已保留原标签');
      if (SF.git) SF.git.refresh({ force: true });
    }
  };

  boot();
})();
