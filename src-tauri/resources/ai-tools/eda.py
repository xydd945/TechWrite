#!/usr/bin/env python3
"""TechWriter · KiCad 工程读取器

把 .kicad_sch / .kicad_pcb / .kicad_pro / .kicad_sym / .kicad_mod / .net
解析成模型能直接读的摘要。只用标准库，随应用打包。

用法：
    python eda.py <文件> [--json] [--limit N]

按扩展名自动分派，输出人读文本；--json 给结构化结果（便于二次处理）。
"""

import json
import os
import re
import sys

# ---------------------------------------------------------------- s-expression

_TOKEN = re.compile(r'\(|\)|"(?:[^"\\]|\\.)*"|[^\s()]+')


def parse_sexpr(text):
    """把 KiCad 的 S-表达式解析成嵌套 list。字符串保留引号内的原始转义。"""
    stack = [[]]
    for tok in _TOKEN.findall(text):
        if tok == '(':
            stack.append([])
        elif tok == ')':
            if len(stack) > 1:
                done = stack.pop()
                stack[-1].append(done)
        else:
            if tok.startswith('"'):
                tok = tok[1:-1].replace('\\"', '"').replace('\\\\', '\\')
            stack[-1].append(tok)
    return stack[0][0] if stack and stack[0] else []


def head(node):
    return node[0] if isinstance(node, list) and node else None


def children(node, name):
    return [c for c in node[1:] if isinstance(c, list) and head(c) == name]


def first(node, name):
    for c in node[1:]:
        if isinstance(c, list) and head(c) == name:
            return c
    return None


def atom(node, idx=1, default=''):
    if isinstance(node, list) and len(node) > idx and not isinstance(node[idx], list):
        return node[idx]
    return default


def num(s, default=0.0):
    try:
        return float(s)
    except (TypeError, ValueError):
        return default


# ---------------------------------------------------------------- 通用拼装

def prop(node, key):
    """取 (property "Key" "Value" ...) 的 Value。"""
    for p in children(node, 'property'):
        if atom(p, 1) == key:
            return atom(p, 2)
    return ''


def at_xy(node):
    a = first(node, 'at')
    if not a:
        return None, None
    return num(atom(a, 1)), num(atom(a, 2))


# ---------------------------------------------------------------- 原理图

def read_sch(path):
    root = parse_sexpr(open(path, encoding='utf-8', errors='replace').read())
    if head(root) != 'kicad_sch':
        raise SystemExit('不是 kicad_sch 文件：%s' % path)

    meta = {
        'file': os.path.basename(path),
        'version': atom(root, 1),
        'paper': atom(first(root, 'paper') or [], 1),
        'title': '',
        'rev': '',
        'company': '',
    }
    tb = first(root, 'title_block')
    if tb:
        for key in ('title', 'rev', 'company', 'date'):
            node = first(tb, key)
            if node:
                meta[key] = atom(node, 1)

    symbols = []
    for sym in children(root, 'symbol'):
        lib = atom(first(sym, 'lib_id') or [], 1)
        x, y = at_xy(sym)
        symbols.append({
            'ref': prop(sym, 'Reference'),
            'value': prop(sym, 'Value'),
            'footprint': prop(sym, 'Footprint'),
            'lib_id': lib,
            'unit': atom(first(sym, 'unit') or [], 1),
            'in_bom': atom(first(sym, 'in_bom') or [], 1),
            'on_board': atom(first(sym, 'on_board') or [], 1),
            'dnp': atom(first(sym, 'dnp') or [], 1),
            'x': x,
            'y': y,
        })

    labels = []
    for kind in ('label', 'global_label', 'hierarchical_label'):
        for lb in children(root, kind):
            labels.append({'kind': kind, 'text': atom(lb, 1)})

    wires = children(root, 'wire')
    junctions = children(root, 'junction')
    sheets = children(root, 'sheet')
    no_connects = children(root, 'no_connect')

    return {
        'meta': meta,
        'symbols': symbols,
        'labels': labels,
        'counts': {
            'symbols': len(symbols),
            'wires': len(wires),
            'junctions': len(junctions),
            'sheets': len(sheets),
            'no_connects': len(no_connects),
        },
        'sheets': [
            {'name': prop(s, 'Sheetname'), 'file': prop(s, 'Sheetfile')}
            for s in sheets
        ],
    }


def fmt_sch(d, limit):
    m = d['meta']
    out = ['# 原理图 %s' % m['file']]
    if m.get('title'):
        out.append('标题：%s   版本：%s' % (m['title'], m.get('rev') or '-'))
    if m.get('company'):
        out.append('公司：%s' % m['company'])
    c = d['counts']
    out.append('图纸：%s   器件 %d / 连线 %d / 结点 %d / 层次图 %d / 悬空标记 %d'
               % (m.get('paper') or '-', c['symbols'], c['wires'], c['junctions'],
                  c['sheets'], c['no_connects']))

    if d['symbols']:
        out.append('')
        out.append('## 器件（%d）' % c['symbols'])
        out.append('参考号 | 值 | 封装 | 库符号')
        for s in d['symbols'][:limit]:
            out.append('%s | %s | %s | %s' % (
                s['ref'] or '-', s['value'] or '-',
                s['footprint'] or '-', s['lib_id'] or '-'))
        if c['symbols'] > limit:
            out.append('… 另有 %d 个，加 --limit 查看更多' % (c['symbols'] - limit))

        dnp = [s['ref'] for s in d['symbols'] if s['dnp'] == 'yes']
        nobom = [s['ref'] for s in d['symbols'] if s['in_bom'] == 'no']
        if dnp:
            out.append('DNP（不贴装）：%s' % ', '.join(dnp[:20]))
        if nobom:
            out.append('不进 BOM：%s' % ', '.join(nobom[:20]))

    if d['labels']:
        out.append('')
        out.append('## 网络标签（%d）' % len(d['labels']))
        out.append(', '.join('%s:%s' % (l['kind'][:6], l['text']) for l in d['labels'][:limit]))

    if d['sheets']:
        out.append('')
        out.append('## 层次图')
        for s in d['sheets']:
            out.append('- %s → %s' % (s['name'] or '-', s['file'] or '-'))
    return '\n'.join(out)


# ---------------------------------------------------------------- PCB

def read_pcb(path):
    root = parse_sexpr(open(path, encoding='utf-8', errors='replace').read())
    if head(root) != 'kicad_pcb':
        raise SystemExit('不是 kicad_pcb 文件：%s' % path)

    gen = first(root, 'general') or []
    thickness = atom(first(gen, 'thickness') or [], 1)

    layers = []
    lay = first(root, 'layers')
    if lay:
        for item in lay[1:]:
            if isinstance(item, list) and len(item) >= 3:
                layers.append({'id': atom(item, 0), 'name': atom(item, 1), 'type': atom(item, 2)})

    nets = []
    for n in children(root, 'net'):
        name = atom(n, 2)
        if name:
            nets.append(name)

    footprints = []
    for fp in children(root, 'footprint'):
        ref = value = ''
        for t in children(fp, 'fp_text'):
            if atom(t, 1) == 'reference':
                ref = atom(t, 2)
            elif atom(t, 1) == 'value':
                value = atom(t, 2)
        pads = children(fp, 'pad')
        x, y = at_xy(fp)
        footprints.append({
            'ref': ref, 'value': value,
            'lib': atom(fp, 1), 'layer': atom(first(fp, 'layer') or [], 1),
            'pads': len(pads), 'x': x, 'y': y,
        })

    segments = children(root, 'segment')
    arcs = children(root, 'arc')
    vias = children(root, 'via')
    total = 0.0
    by_layer = {}
    for sgn in segments:
        a = first(sgn, 'start')
        b = first(sgn, 'end')
        if not a or not b:
            continue
        dx = num(atom(b, 1)) - num(atom(a, 1))
        dy = num(atom(b, 2)) - num(atom(a, 2))
        length = (dx * dx + dy * dy) ** 0.5
        total += length
        layer = atom(first(sgn, 'layer') or [], 1)
        by_layer[layer] = by_layer.get(layer, 0.0) + length

    # 板框：Edge.Cuts 上的图形对象（gr_line/gr_rect/gr_arc/gr_poly/gr_circle）
    xs, ys = [], []
    for kind in ('gr_line', 'gr_rect', 'gr_arc', 'gr_poly', 'gr_circle', 'gr_curve'):
        for g in children(root, kind):
            if atom(first(g, 'layer') or [], 1) != 'Edge.Cuts':
                continue
            pts = children(g, 'pts')
            raw = []
            for p in pts:
                raw.extend(children(p, 'xy'))
            if not raw:
                for key in ('start', 'end', 'center', 'mid'):
                    node = first(g, key)
                    if node:
                        raw.append(node)
            for node in raw:
                xs.append(num(atom(node, 1)))
                ys.append(num(atom(node, 2)))
    size = None
    if xs and ys:
        size = (round(max(xs) - min(xs), 2), round(max(ys) - min(ys), 2))

    copper_layers = [l['name'] for l in layers if l['type'] in ('signal', 'power', 'mixed')]
    return {
        'file': os.path.basename(path),
        'version': atom(first(root, 'version') or [], 1),
        'thickness': thickness,
        'layers': layers,
        'copper_layers': copper_layers,
        'nets': nets,
        'footprints': footprints,
        'traces': len(segments),
        'arcs': len(arcs),
        'vias': len(vias),
        'trace_length_mm': round(total, 2),
        'length_by_layer': {k: round(v, 2) for k, v in by_layer.items()},
        'board_size_mm': size,
    }


def fmt_pcb(d, limit):
    out = ['# PCB %s' % d['file']]
    out.append('版本 %s   板厚 %s mm   铜层 %d' % (
        d['version'] or '-', d['thickness'] or '-', len(d['copper_layers'])))
    out.append('层：%s' % ', '.join('%s(%s)' % (l['name'], l['type']) for l in d['layers'][:16]))
    if d['board_size_mm']:
        out.append('板框尺寸：%s × %s mm' % d['board_size_mm'])
    out.append('')
    out.append('封装 %d 个 / 网络 %d 个 / 走线 %d 段（%.2f mm）/ 圆弧 %d / 过孔 %d'
               % (len(d['footprints']), len(d['nets']), d['traces'],
                  d['trace_length_mm'], d['arcs'], d['vias']))
    if d['length_by_layer']:
        out.append('各层走线：%s' % ', '.join(
            '%s %.1f mm' % (k, v) for k, v in sorted(d['length_by_layer'].items())))

    if d['footprints']:
        out.append('')
        out.append('## 封装（%d）' % len(d['footprints']))
        out.append('参考号 | 值 | 封装 | 层 | 焊盘')
        for fp in d['footprints'][:limit]:
            out.append('%s | %s | %s | %s | %d' % (
                fp['ref'] or '-', fp['value'] or '-', fp['lib'] or '-',
                fp['layer'] or '-', fp['pads']))
        if len(d['footprints']) > limit:
            out.append('… 另有 %d 个' % (len(d['footprints']) - limit))

    if d['nets']:
        out.append('')
        out.append('## 网络（%d）' % len(d['nets']))
        out.append(', '.join(d['nets'][:limit]))
    return '\n'.join(out)


# ---------------------------------------------------------------- 工程文件

def read_pro(path):
    data = json.load(open(path, encoding='utf-8', errors='replace'))
    sheets = data.get('sheets') or []
    board = data.get('board') or {}
    meta = data.get('meta') or {}
    return {
        'file': os.path.basename(path),
        'meta': meta,
        'sheets': sheets,
        'net_settings': list((data.get('net_settings') or {}).keys()),
        'board_layer_count': len(((board.get('design_settings') or {})
                                  .get('layers') or {})),
        'has_drc': bool(data.get('board', {}).get('design_settings', {}).get('rule_severities')),
        'raw_top_keys': sorted(data.keys()),
    }


def fmt_pro(d, limit):
    m = d['meta']
    out = ['# KiCad 工程 %s' % d['file']]
    if m.get('filename'):
        out.append('文件名：%s' % m['filename'])
    out.append('子图 %d 个' % len(d['sheets']))
    for s in d['sheets'][:limit]:
        out.append('- %s' % (s if isinstance(s, str) else json.dumps(s, ensure_ascii=False)))
    out.append('顶层字段：%s' % ', '.join(d['raw_top_keys']))
    if d['net_settings']:
        out.append('网络设置项：%s' % ', '.join(d['net_settings'][:12]))
    return '\n'.join(out)


# ---------------------------------------------------------------- 库文件

def read_lib(path):
    root = parse_sexpr(open(path, encoding='utf-8', errors='replace').read())
    kind = head(root)
    items = []
    key = 'symbol' if kind == 'kicad_symbol_lib' else 'footprint' if kind == 'module' else None
    if key:
        for it in children(root, key):
            name = atom(it, 1)
            if kind == 'kicad_symbol_lib':
                pins = sum(len(children(p, 'pin')) for p in children(it, 'symbol'))
                items.append({'name': name, 'pins': pins})
            else:
                items.append({'name': name, 'pads': len(children(it, 'pad'))})
    return {'file': os.path.basename(path), 'kind': kind, 'items': items}


def fmt_lib(d, limit):
    out = ['# 库 %s（%s）' % (d['file'], d['kind'] or '未知')]
    out.append('条目 %d 个' % len(d['items']))
    for it in d['items'][:limit]:
        extra = ''
        if 'pins' in it:
            extra = ' - %d 引脚' % it['pins']
        elif 'pads' in it:
            extra = ' - %d 焊盘' % it['pads']
        out.append('- %s%s' % (it['name'], extra))
    if len(d['items']) > limit:
        out.append('… 另有 %d 个' % (len(d['items']) - limit))
    return '\n'.join(out)


# ---------------------------------------------------------------- 网表

def read_net(path):
    root = parse_sexpr(open(path, encoding='utf-8', errors='replace').read())
    comps = []
    for c in children(root, 'comp'):
        comps.append({'ref': atom(first(c, 'ref') or [], 1),
                      'value': atom(first(c, 'value') or [], 1),
                      'footprint': atom(first(c, 'footprint') or [], 1)})
    nets = []
    for n in children(root, 'net'):
        nets.append({'code': atom(first(n, 'code') or [], 1),
                     'name': atom(first(n, 'name') or [], 1),
                     'nodes': len(children(n, 'node'))})
    return {'file': os.path.basename(path), 'components': comps, 'nets': nets}


def fmt_net(d, limit):
    out = ['# 网表 %s' % d['file']]
    out.append('元件 %d / 网络 %d' % (len(d['components']), len(d['nets'])))
    for n in d['nets'][:limit]:
        out.append('- %s（code %s）%d 个节点' % (n['name'], n['code'], n['nodes']))
    if len(d['nets']) > limit:
        out.append('… 另有 %d 个网络' % (len(d['nets']) - limit))
    return '\n'.join(out)


# ---------------------------------------------------------------- 分派

HANDLERS = {
    '.kicad_sch': (read_sch, fmt_sch),
    '.kicad_pcb': (read_pcb, fmt_pcb),
    '.kicad_pro': (read_pro, fmt_pro),
    '.kicad_sym': (read_lib, fmt_lib),
    '.kicad_mod': (read_lib, fmt_lib),
    '.net': (read_net, fmt_net),
}


def main(argv):
    args = [a for a in argv[1:] if not a.startswith('--')]
    as_json = '--json' in argv
    limit = 40
    for i, a in enumerate(argv):
        if a == '--limit' and i + 1 < len(argv):
            limit = max(1, int(num(argv[i + 1], 40)))

    if not args:
        print(__doc__.strip())
        return 2

    path = args[0]
    if not os.path.exists(path):
        raise SystemExit('文件不存在：%s' % path)

    ext = os.path.splitext(path)[1].lower()
    if ext == '.kicad_prl':
        raise SystemExit('.kicad_prl 是编辑器本地设置，跳过')
    handler = HANDLERS.get(ext)
    if not handler:
        raise SystemExit('不支持的文件类型：%s（支持 %s）' % (ext, ', '.join(sorted(HANDLERS))))

    read, fmt = handler
    data = read(path)
    if as_json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        print(fmt(data, limit))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
