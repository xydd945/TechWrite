# -*- coding: utf-8 -*-
"""重建 ui/symbols/index.json（ZiroEDA 的符号索引）。

用法：python tools/kicad_symbols_index.py <symbols 目录>
索引结构：[{name, count, symbols:[...]}]，name 是文件名去扩展名，
symbols 取 .kicad_sym 里的顶层符号（行首缩进两格的 (symbol "X"），
库内部用 "/" 分隔的单元符号不单独列。
"""
import io
import os
import re
import sys
import json

TOP = re.compile(r'^  \(symbol "([^"]+)"')


def symbols_of(path):
    names, seen = [], set()
    with io.open(path, encoding='utf-8', errors='replace') as fh:
        for line in fh:
            m = TOP.match(line)
            if not m:
                continue
            n = m.group(1)
            if n in seen:
                continue
            seen.add(n)
            names.append(n)
    return names


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else os.path.join('ui', 'symbols')
    index = []
    for name in sorted(os.listdir(root)):
        if not name.endswith('.kicad_sym'):
            continue
        lib = name[:-len('.kicad_sym')]
        syms = symbols_of(os.path.join(root, name))
        if not syms:
            continue
        index.append({'name': lib, 'count': len(syms), 'symbols': syms})
    out = os.path.join(root, 'index.json')
    io.open(out, 'w', encoding='utf-8', newline='\n').write(
        json.dumps(index, ensure_ascii=False, separators=(',', ':')))
    print('index: %d libraries, %d symbols' % (
        len(index), sum(x['count'] for x in index)))


if __name__ == '__main__':
    main()
