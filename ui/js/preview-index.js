/* Preserve the actual preview DOM between source edits. A replacement is legal only for
   a self-contained leaf under the same heading. Restart global numbering when in doubt. */
window.SF = window.SF || {};
window.SF.previewIndex = (function () {
  'use strict';
  var records = new WeakMap();
  var totals = {built:0, patched:0, parsedChars:0, fullChars:0};
  var headingLine = /^ {0,3}(#{1,6})(?:[ \t]+[^\n]*|\r?)$/gm;
  function crossesSections(s) {
    return /(?:\/ref\{|^\s{0,3}\[[^\]\n]+\]:|\[\^|\[\[[^\n]*?:|!\[|^\s*[\^＾]\s|\$\$|\\\[|\\begin\{|<[/!?a-z]|(?:~{3,}|`{3,})[ \t]*(?:mermaid|wave|regmap|circuit))/im.test(s) ||
      !!(SF.refs && SF.refs.hasCitations && SF.refs.hasCitations(s));
  }
  function balanced(text) {
    var fence = null;
    for (var line of text.split('\n')) {
      var m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (!m) continue;
      if (!fence) {
        if (m[1][0] === '`' && m[2].includes('`')) return false;
        fence = m[1];
      } else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) {
        fence = null;
      }
    }
    return !fence;
  }
  function lowerIndex(rows, pos, key) {
    var l=0,r=rows.length;
    while(l<r) {
      var m=(l+r)>>>1;
      if(rows[m][key]<=pos) l=m+1;
      else r=m;
    }
    return l-1;
  }
  // Split generated HTML only when independent top-level heading boundaries agree with
  // source lines. Reference links, complex HTML, setext and nested headings use the full path.
  function batches(text, html) {
    if (html.length<96000 || crossesSections(text)) return null;
    var headings=Array.from(text.matchAll(/^(#{1,6})(?:[ \t]+[^\n]*|\r?)$/gm));
    var tags=Array.from(html.matchAll(/^<h([1-6])>/gm));
    if (tags.length<2 || tags.length!==headings.length) return null;
    var parts=[], start=0;
    for(var i=0;i<tags.length;i++) {
      if (Number(tags[i][1])!==headings[i][1].length) return null;
      if (tags[i].index-start>=16000) {
        parts.push(html.slice(start,tags[i].index));
        start=tags[i].index;
      }
    }
    if (!start) return null;
    parts.push(html.slice(start));
    return parts;
  }
  function index(root, text, options) {
    records.delete(root);
    totals.built++;
    totals.fullChars+=text.length;
    var sections = root.querySelectorAll('section.sf-collapse');
    if (!sections.length) return;
    var lines = Array.from(text.matchAll(headingLine));
    if (sections.length !== lines.length) return;
    var rows = [];
    for (var i=0;i<lines.length;i++) {
      var section=sections[i], heading=section.firstElementChild;
      var level=lines[i][1].length;
      if (!heading || heading.tagName !== 'H'+level) return;
      var start=lines[i].index;
      var end=i+1 < lines.length ? lines[i+1].index : text.length;
      var bodyStart=Math.min(end,start+lines[i][0].length+1);
      var leaf=i+1===lines.length || lines[i+1][1].length<=level;
      rows.push({start:start,bodyStart:bodyStart,end:end,node:section,leaf:leaf,level:level});
      if (leaf && lines.length>=64) section.classList.add('dw-preview-leaf');
    }
    records.set(root,{rows:rows,text:text,key:options.key,native:options.native,global:crossesSections(text)});
  }
  function span(a,b) {
    var start=0,p=a.length,q=b.length;
    while(start<p && start<q && a.charCodeAt(start)===b.charCodeAt(start)) start++;
    while(start<p && start<q && a.charCodeAt(p-1)===b.charCodeAt(q-1)) { p--; q--; }
    return {start:start,end:p,delta:b.length-a.length};
  }
  async function update(root,text,options) {
    var rec=records.get(root);
    if(!rec || rec.key!==options.key || rec.global || rec.text===text ||
        (rec.text.length>=40000)!==(text.length>=40000)) return false;
    var old=rec.text;
    var edit=span(old,text);
    var i=lowerIndex(rec.rows,edit.start,'start');
    var row=rec.rows[i];
    if (!row || !row.leaf || edit.start<row.bodyStart || edit.end>row.end ||
        !root.contains(row.node) || (row.bodyStart===row.end && old[row.bodyStart-1]!=='\n')) return false;
    var body=row.node.lastElementChild;
    if (!body || !body.classList.contains('sf-collapse-body')) return false;
    var fragment=text.slice(row.bodyStart,row.end+edit.delta);
    // A heading may disappear if the preceding newline is deleted. Fenced blocks can
    // swallow following sections. Neither change can be confined to this subtree.
    if ((row.end<old.length && !fragment.endsWith('\n')) || crossesSections(fragment) ||
        /^ {0,3}#{1,6}(?:[ \t]|$)/m.test(fragment) || !balanced(fragment)) return false;
    var rendered=await SF.markdown.renderRoot(fragment,{native:rec.native});
    if (options.stale() || records.get(root)!==rec || rec.text!==old) return false;
    if (!!rendered.nativeMarkdown!==rec.native || rendered.querySelector('h1,h2,h3,h4,h5,h6,figcaption,.md-footnote-def')) return false;
    // An uncaptioned table still carries a global figure address. Keep it only if
    // every slot is present and of the same kind. New/deleted tables require a renumber.
    var prior=body.querySelectorAll('figure'), fresh=rendered.querySelectorAll('figure');
    if (prior.length!==fresh.length) return false;
    for (var n=0;n<fresh.length;n++) {
      if (prior[n].dataset.figKind!=='table' || fresh[n].dataset.figKind!=='table' || prior[n].querySelector('figcaption')) return false;
      for (var attr of ['id','data-fig-id','data-fig-index','data-fig-no']) {
        if (prior[n].hasAttribute(attr)) fresh[n].setAttribute(attr, prior[n].getAttribute(attr));
      }
    }
    options.patch(body,rendered);
    rec.text=text;
    row.end+=edit.delta;
    if(edit.delta) for(var j=i+1;j<rec.rows.length;j++) {
      var next=rec.rows[j];
      next.start+=edit.delta; next.bodyStart+=edit.delta; next.end+=edit.delta;
    }
    totals.patched++;
    totals.parsedChars+=fragment.length;
    return true;
  }

  // Use document-relative coordinates rather than global scroll percentages when
  // CSS skips layout of distant sections or the two panes wrap at different widths.
  function scroll(root,source,from,text) {
    var rec=records.get(root), editor=source.editor;
    if (!rec || rec.text!==text || !editor || !root.contains(rec.rows[0].node)) return false;
    var pane=root.closest('#preview-pane') || root.parentElement;
    if (source.scrollTop < 2 && from==='source') { pane.scrollTop=0; return true; }
    if (pane.scrollTop < 2 && from==='preview') { source.scrollTop=0; return true; }
    if (from==='source' && source.scrollHeight-(editor.scroll||source).clientHeight-source.scrollTop<2) {
      pane.scrollTop=pane.scrollHeight;return true;
    }
    if (from==='preview' && pane.scrollHeight-pane.clientHeight-pane.scrollTop<2) {
      source.scrollTop=source.scrollHeight;return true;
    }
    var rows=rec.rows;
    const inset=(pane.querySelector('.pane-label')?.getBoundingClientRect().height||0)+8;
    if (from==='source') {
      var top=editor.offsetAtTop();
      var row=rows[lowerIndex(rows,top.pos,'start')];
      if (!row) return false;
      var y=row.node.getBoundingClientRect().top-pane.getBoundingClientRect().top;
      var size=row.leaf?row.node.offsetHeight:row.node.firstElementChild.offsetHeight;
      var ratio=Math.min(1,(top.pos-row.start)/Math.max(1,row.end-row.start));
      pane.scrollTop+=y+size*ratio-inset;
      return true;
    }
    var origin=pane.getBoundingClientRect().top+inset;
    var l=0,r=rows.length;
    while (l<r) {
      var m=(l+r)>>>1;
      if(rows[m].node.getBoundingClientRect().top<=origin) l=m+1;
      else r=m;
    }
    if (!l) return false;
    var here=rows[l-1], rect=here.node.getBoundingClientRect();
    var fraction=here.leaf?Math.min(1,Math.max(0,(origin-rect.top)/Math.max(rect.height,1))):0;
    editor.scrollToOffset(here.start+Math.round(fraction*(here.end-here.start)));
    return true;
  }
  function move(from,to) {
    var rec=records.get(from);
    records.delete(from);
    if (rec) records.set(to,rec);
    else records.delete(to);
  }
  return {index:index, update:update, batches:batches, move:move, reset:function (root) { records.delete(root); },
    scroll:scroll, stats:function () { return Object.assign({},totals); }};
})();
