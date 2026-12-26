/* Graph projection is independent of the editable layout, source IDs and sidecar coordinates. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SF.graphIndex = factory();
})(globalThis, function () {
  'use strict';
  const types = { doc:'文档', heading:'标题', anchor:'锚点', note:'批注', file:'文件', url:'网址', cite:'引文', misc:'其他' };
  const kinds = { tree:'层级', cross:'跨文档', explicit:'手动连接', reference:'引用', shared:'共享', link:'文内链接' };
  const title = n => String(n.quote || n.title || n.url || n.path || n.id);
  const norm = s => String(s || '').normalize('NFKC').toLowerCase();
  function relation(e, a, b) {
    if (e.tree || e.structural) return 'tree';
    if (e.citation || a.type === 'cite' || b.type === 'cite') return 'reference';
    if (e.explicit) return 'explicit';
    if (e.shared) return 'shared';
    if (a.xref || b.xref || (!b.root && ['doc','file','url'].includes(b.type))) return 'cross';
    return 'link';
  }
  function layer(n) {
    if (n.root) return 0;
    if (n.type === 'heading') return Math.max(1, Math.min(6, n.headingLevel || n.level || 1));
    if (n.type === 'note' || n.type === 'anchor') return 7;
    return 8;
  }
  function push(map, key, item) {
    let list = map.get(key);
    if (!list) map.set(key, list = []);
    list.push(item);
  }
  function place(columns) {
    // Within a level, retain source order so that new links never reshuffle existing labels.
    const levels = Array.from(columns.keys()).sort((a,b) => a-b);
    let x = 0;
    for (const level of levels) {
      const rows = columns.get(level);
      const width = levels.length > 1 ? 1 : Math.ceil(Math.sqrt(rows.length * .5));
      const height = Math.ceil(rows.length / width);
      rows.forEach((n, i) => {
        n.x = x + Math.floor(i / height) * 218;
        n.y = (i % height - (height-1) / 2) * 74;
      });
      x += (width - 1) * 218 + 287;
    }
  }
  function cell(node, rows, caption) {
    return { node, id:node.id, title:caption || title(node), rows, internal:0, x:0, y:0 };
  }
  function band(group) {
    const a = group[0], b = group.at(-1);
    const rows = group.flatMap(c => c.rows);
    const first = a.title.split(' … ')[0], last = b.title.split(' … ').at(-1);
    return cell(a.node, rows, first === last ? first : first + ' … ' + last);
  }
  function compress(rows, max) {
    if (rows.length <= max) return rows;
    let step = 4;
    while (Math.ceil(rows.length / step) > max) step *= 2;
    const result = [];
    for (let i=0; i<rows.length; i+=step) result.push(band(rows.slice(i, i+step)));
    return result;
  }
  // Reflow tall trees as source-ordered subtrees around a central spine.
  // Coordinates are computed in world units, never from viewport size or frame time.
  function tileTree(root, count) {
    if(count<112 || !root?.children?.length) return false;
    const spine=[root];
    let parent=root;
    while (parent.children.length===1) {
      parent=parent.children[0];
      spine.push(parent);
    }
    const groups=[];
    let group=[];
    function collect(n) {
      group.push(n);
      for(const child of n.children) collect(child);
    }
    for(const branch of parent.children) {
      if(group.length && (group.length>=48 || branch.children.length>0)) {
        groups.push(group);group=[];
      }
      collect(branch);
      if(group.length>24 && branch.children.length) {groups.push(group);group=[];}
    }
    if(group.length) groups.push(group);
    if(groups.length<2) return false;
    let cellWidth=0,cellHeight=0;
    const boxes=groups.map(nodes=>{
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
      for(const n of nodes){
        left=Math.min(left,n.x-n.w/2);top=Math.min(top,n.y-n.h/2);
        right=Math.max(right,n.x+n.w/2);bottom=Math.max(bottom,n.y+n.h/2);
      }
      cellWidth=Math.max(cellWidth,right-left+102);
      cellHeight=Math.max(cellHeight,bottom-top+96);
      return { nodes, x:(left+right)*.5,y:(top+bottom)*.5 };
    });
    const cols=Math.min(groups.length,Math.max(1,Math.ceil(Math.sqrt(groups.length*cellHeight/cellWidth*1.55))));
    const rows=Math.ceil(groups.length/cols);
    let center=0;
    for (const n of spine) center+=n.w+70;
    let cursor=-center/2;
    for(const n of spine) {
      n.x=cursor+n.w*.5+35;n.y=0;cursor+=n.w+70;
    }
    for(let i=0;i<boxes.length;i++) {
      const c=boxes[i],row=Math.floor(i/cols),col=i%cols;
      const rowWidth=Math.min(cols,groups.length-row*cols);
      const rowIndex=row-Math.floor(rows/2);
      const x=(col-(rowWidth-1)*.5)*cellWidth;
      const y=(rowIndex+.5)*cellHeight+(rowIndex<0?-65:65);
      for(const n of c.nodes){ n.x+=x-c.x;n.y+=y-c.y; }
    }
    return true;
  }
  class Network {
    constructor(nodes, edges) {
      this.nodes = nodes;
      this.byId = new Map();
      this.text = new Map();
      this.neighbors = new Map();
      this.arcs = [];
      for (const n of nodes) {
        this.byId.set(n.id, n);
        this.text.set(n.id, norm([title(n), n.path, n.url, n.docLabel, n.note].join(' ')));
        this.neighbors.set(n.id, []);
      }
      for (const edge of edges) {
        const from = edge.from, to = edge.to?.id;
        if (edge.treeDuplicate || !this.byId.has(from) || !this.byId.has(to)) continue;
        const arc = { edge, from, to, kind:relation(edge, this.byId.get(from), this.byId.get(to)) };
        this.arcs.push(arc);
        this.neighbors.get(from).push({ arc, id:to, dir:'out' });
        if (from !== to) this.neighbors.get(to).push({ arc, id:from, dir:'in' });
      }
    }
    search(value, type, kind) {
      const words = norm(value).trim().split(/\s+/).filter(Boolean);
      return this.nodes.filter(n => (!type || n.type === type) &&
        (!kind || this.neighbors.get(n.id).some(item => item.arc.kind === kind)) &&
        words.every(word => this.text.get(n.id).includes(word)));
    }
    adjacent(id, kind, dir) {
      const list = this.neighbors.get(id) || [];
      if (!kind && !dir) return list;
      return list.filter(i => (!kind || i.arc.kind === kind) && (!dir || dir === i.dir));
    }
    around(id, hops, kind, dir) {
      if (!this.byId.has(id)) return new Map();
      const seen = new Map([[id, 0]]);
      for (const [key, depth] of seen) {
        if (depth >= hops) continue;
        for (const i of this.adjacent(key, kind, dir)) if (!seen.has(i.id)) seen.set(i.id, depth + 1);
      }
      return seen;
    }
    trace(a, b, kind, dir) {
      if (!this.byId.has(a) || !this.byId.has(b)) return null;
      const via = new Map([[a, null]]);
      for (const key of via.keys()) {
        if (via.has(b)) break;
        for (const i of this.adjacent(key, kind, dir)) if (!via.has(i.id)) via.set(i.id, { prev:key, arc:i.arc });
      }
      if (!via.has(b)) return null;
      const ids = [b], arcs = [];
      while (b !== a) {
        const link = via.get(b);
        arcs.push(link.arc);
        b = link.prev;
        ids.push(b);
      }
      return { ids:ids.reverse(), arcs:arcs.reverse() };
    }
    project({ members, kind, distances, path, type } = {}) {
      let rows = path ? path.ids.map(id => this.byId.get(id)) :
        distances ? Array.from(distances.keys(), id => this.byId.get(id)) :
        members ? members.map(id => this.byId.get(id)) : this.nodes;
      rows = rows.filter(n => n && (!type || n.type === type || distances?.get(n.id) === 0));
      const columns = new Map(), owner = new Map(), groups = new Map();
      const big = !path && !distances && rows.length > 48;
      if (big) {
        const allow = new Set(rows.map(n => n.id));
        for (const n of rows) {
          let a = n;
          // A branch is represented by its highest visible H2+ heading.
          for (let i=0; i<7 && allow.has(a.parentId); i++) {
            const p = this.byId.get(a.parentId);
            if (p.type !== 'heading' || layer(p) < 2 || layer(p) >= layer(a)) break;
            a = p;
          }
          const folder = !n.root && (n.type === 'file' || n.type === 'doc') &&
            String(n.path || '').replace(/[/\\][^/\\]+$/, '');
          const key = folder && rows.length > 48 ? n.type + '\0' + folder : a.id;
          let group = groups.get(key);
          if (!group) groups.set(key, group = { n:a, rows:[], folder });
          group.rows.push(n);
        }
      }
      const add = (n, list, name) => {
        const level = distances?.get(n.id) ?? layer(n);
        push(columns, level, cell(n, list, name));
      };
      if (big) {
        for (const g of groups.values()) {
          if (g.folder && g.rows.length <= 8) for (const n of g.rows) add(n, [n]);
          else add(g.n, g.rows, g.folder ? g.folder.split(/[/\\]/).at(-1) : '');
        }
      } else if (path) {
        // A route can run against an arrow in bidirectional mode. Keep the real edge direction.
        rows.forEach((n, i) => push(columns, i, cell(n, [n])));
      } else for (const n of rows) add(n, [n]);
      const cells = [];
      for (const [key, column] of columns) {
        const parts = compress(column, columns.size === 1 ? 45 : 12);
        columns.set(key, parts);
        for (const c of parts) {
          cells.push(c);
          for (const n of c.rows) owner.set(n.id, c);
        }
      }
      // Ensure a single large directory or chapter can always be expanded.
      if (cells.length === 1 && cells[0].rows.length > 1) {
        const pieces = compress(rows.map(n => cell(n, [n])), 36);
        cells.length = 0;
        columns.clear();
        columns.set(0, pieces);
        for (const c of pieces) {
          cells.push(c);
          for (const n of c.rows) owner.set(n.id, c);
        }
      }
      if (path) {
        // Walk in reading order, turning at row ends. The next connection
        // is always adjacent even when a path is longer than the viewport.
        // Only projected cells move. Source geometry and arrow direction stay intact.
        const across=rows.length<=3?rows.length:Math.ceil(Math.sqrt(rows.length));
        cells.forEach((cell,step)=>{
          const row=Math.floor(step/across),col=step%across;
          cell.step=step;
          cell.x=(row%2?across-1-col:col)*300;
          cell.y=row*178;
        });
      } else place(columns);
      const merged = new Map(), links = [];
      let count = 0;
      for (const arc of path ? path.arcs : this.arcs) {
        if (kind && kind !== arc.kind) continue;
        const a = owner.get(arc.from), b = owner.get(arc.to);
        if (!a || !b) continue;
        count++;
        if (a === b) { a.internal++; continue; }
        const key = JSON.stringify([a.id,b.id,arc.kind]);
        let link = merged.get(key);
        if (!link) {
          link = { a, b, count:0, kind:arc.kind };
          merged.set(key, link);
          links.push(link);
        }
        link.count++;
      }
      return { cells, links, owner, count, size:rows.length, tracing:!!path };
    }
  }
  return { Network, types, kinds, title, tileTree };
});
