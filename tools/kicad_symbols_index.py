# -*- coding: utf-8 -*-
"""重建 ui/symbols/index.json（ZiroEDA 的符号索引）。

用法：python tools/kicad_symbols_index.py <symbols 目录>
索引结构：[{name, count, symbols:[...]}]，name 是文件名去扩展名。
符号名按 s 表达式结构解析：只收 kicad_symbol_lib 下第一层的 (symbol "X")，
库内部的单元符号（"R_0_1" 之类）不单独列。

同时兼容两种排版：ZiroEDA 转换过的库（制表符缩进 / version 20241209）
与 KiCad 官方 v7 单文件库（两空格缩进 / version 20220914）。早先按
"行首两空格 + (symbol " 匹配，遇到制表符缩进的库会把整库读成 0 个符号。
"""
import io
import os
import sys
import json


def symbols_of(path):
    """返回库里第一层符号名（保持出现顺序、去重）。"""
    with io.open(path, encoding='utf-8', errors='replace') as fh:
        text = fh.read()
    names, seen = [], set()
    depth = 0
    i, n = 0, len(text)
    expect_name = False
    while i < n:
        ch = text[i]
        if ch == '"':
            # 字符串：整段跳过，注意 \" 转义
            j = i + 1
            while j < n:
                if text[j] == '\\':
                    j += 2
                    continue
                if text[j] == '"':
                    break
                j += 1
            if expect_name:
                name = text[i + 1:j]
                if name and name not in seen:
                    seen.add(name)
                    names.append(name)
                expect_name = False
            i = j + 1
            continue
        if ch == '(':
            depth += 1
            # 第一层（kicad_symbol_lib 内）的 (symbol ...) 才收
            if depth == 2 and text.startswith('symbol', i + 1):
                after = text[i + 7:i + 8]
                if after in (' ', '\t', '\n', '\r'):
                    expect_name = True
        elif ch == ')':
            depth -= 1
            expect_name = False
        i += 1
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
