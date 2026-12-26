'use strict';
// The book contains two small, fixed teaching diagrams. Read their node text
// and every edge from the same Mermaid fences as GitHub. No diagram engine or
// executable Markdown is needed while reading the offline edition.
const diagrams = {
  index:{
    title:'采样检查从图纸、寄存器表走到验证记录',
    box:[784,316],
    nodes:{ A:[129,58], B:[392,58], D:[129,157], C:[392,157], E:[655,157], F:[655,257], G:[392,257] },
    links:{
      AB:'M233 58H283',BC:'M392 91V119',DC:'M233 157H283',
      CE:'M496 157H546',EF:'M655 190V219',FG:'M551 257H501'
    }
  },
  development:{
    title:'桌面应用处理工程内容和本机服务的路径',
    box:[852,494],
    nodes:{
      UI:[426,54],Shell:[426,143],Docs:[218,241],Services:[634,241],
      Workers:[218,337],IPC:[634,337],Disk:[218,439],Processes:[634,439]
    },
    links:{
      UIShell:'M426 84V108',ShellDocs:'M426 173V190H218V206',ShellServices:'M426 173V190H634V206',
      DocsWorkers:'M218 271V302',ServicesIPC:'M634 271V302',
      DocsIPC:'M300 271L540 306',ServicesWorkers:'M552 271L312 306',
      IPCDisk:'M634 367V387H218V404',IPCProcesses:'M634 367V404'
    }
  }
};
const escapeHtml=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function render(id,raw) {
  const d=diagrams[id];
  if(!d)throw Error('Provide a readable offline layout for diagram '+id);
  const names=new Map(),paths=[],edges=new Set();
  const lines=raw.trim().split('\n');
  if(!/^flowchart (TD|LR)$/.test(lines.shift()))throw Error('Unsupported chart');
  for(const line of lines) {
    const m=/^(\w+)(?:\["([^"]+)"\])?\s+-->\s+(\w+)(?:\["([^"]+)"\])?$/.exec(line.trim());
    if(!m || !d.links[m[1]+m[3]])throw Error('Update '+id+' layout for '+line);
    if(m[2])names.set(m[1],m[2]);
    if(m[4])names.set(m[3],m[4]);
    paths.push('<path class="edge" marker-end="url(#arr-'+id+')" d="'+d.links[m[1]+m[3]]+'"/>');
    edges.add(m[1]+m[3]);
  }
  if (edges.size!==Object.keys(d.links).length || names.size!==Object.keys(d.nodes).length)
    throw Error('Chart changed in '+id);
  const [w,h]=d.box, rx=id==='index'?104:163,ry=id==='index'?33:30;
  const nodes=[];
  for(const [key,[x,y]] of Object.entries(d.nodes)) {
    const label=names.get(key).split('<br/>');
    const text=label.map((s,i)=>'<text x="0" y="'+(label.length===1?5:i?20:-5)+'">'+escapeHtml(s)+'</text>').join('');
    nodes.push('<g transform="translate('+x+' '+y+')"><rect x="'+(-rx)+'" y="'+(-ry)+'" width="'+(2*rx)+'" height="'+(2*ry)+'" rx="10"/>'+text+'</g>');
  }
  return '<div class="flow scroll" tabindex="0"><svg role="img" aria-label="'+d.title+'" viewBox="0 0 '+w+' '+h+'">'+
    '<defs><marker id="arr-'+id+'" markerWidth="7" markerHeight="7" refX="4" refY="3" orient="auto">'+
    '<path d="M0 0 6 3 0 6Z"/></marker></defs>'+paths.join('')+nodes.join('')+'</svg></div>';
}
module.exports = render;
